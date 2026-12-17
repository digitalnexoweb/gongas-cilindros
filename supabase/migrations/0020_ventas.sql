-- ═══════════════════════════════════════════════════════════════════════════
-- 0020 — Vender cilindros
--
-- A veces GONGAS vende un cilindro en vez de arrendarlo. Vendido, deja de ser
-- suyo: sale del stock, no genera arriendo y no se vuelve a entregar.
--
--   · ventas: quién compró qué y cuándo. La ven todos, así el operario también
--     sabe que ese cilindro ya no está en el depósito.
--   · precios_venta: el precio de cada venta. Es plata: solo el administrador,
--     igual que las tarifas.
--   · arriendos.perdonado_desde: si el cliente compra el cilindro que tenía
--     arrendado, el arriendo se cierra el día de la venta y se perdona el cargo
--     del mes de la venta. Los meses anteriores quedan como estaban.
--
-- La ubicación sigue sin guardarse como campo: "vendido" se deduce de que
-- haya una venta vigente, igual que "en un cliente" se deduce del arriendo.
--
-- Una venta registrada por error se deshace (solo el administrador). No se
-- borra: queda marcada, como los movimientos deshechos.
-- ═══════════════════════════════════════════════════════════════════════════

-- ───────────────────────────────────────────────────── Las tablas

create table public.ventas (
  id uuid primary key default gen_random_uuid(),
  cilindro_id uuid not null references public.cilindros (id),
  cliente_id uuid not null references public.clientes (id),
  fecha date not null,
  -- Las que se registraron juntas, en un mismo lote desde Escanear.
  lote_id uuid not null,
  operador_id uuid not null references public.perfiles (id),
  operador text not null,
  creado_en timestamptz not null default now(),
  -- El arriendo que cerró, si el cilindro estaba en ese mismo cliente.
  arriendo_id uuid references public.arriendos (id) on delete set null,
  -- Si se deshizo: quién y cuándo.
  deshecha_operador text,
  deshecha_en timestamptz,
  check ((deshecha_operador is null) = (deshecha_en is null))
);

-- Un cilindro se vende una sola vez a la vez.
create unique index ventas_una_vigente on public.ventas (cilindro_id) where deshecha_en is null;
create index ventas_cliente on public.ventas (cliente_id);

create table public.precios_venta (
  venta_id uuid primary key references public.ventas (id) on delete cascade,
  precio numeric(12, 2) not null check (precio > 0)
);

alter table public.arriendos add column perdonado_desde date;

-- Nadie escribe a mano: solo las funciones de abajo.
revoke all on public.ventas, public.precios_venta from anon, authenticated;
grant select on public.ventas, public.precios_venta to authenticated;

alter table public.ventas enable row level security;
alter table public.precios_venta enable row level security;

create policy ventas_ver on public.ventas
  for select to authenticated
  using (public.usuario_activo());

create policy precios_venta_admin_ve on public.precios_venta
  for select to authenticated
  using (public.es_admin());

-- ───────────────────────────────────────────────────── vender

-- Uno o varios cilindros al mismo cliente, todo o nada: si alguno no se puede
-- vender, no se graba ninguno y el error dice cuál y por qué.
create function public.vender(
  p_cliente_id uuid,
  p_series text[],
  p_precios numeric[],
  p_fecha date default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_usuario uuid := auth.uid();
  v_operador text;
  v_hoy date := public.hoy_montevideo();
  v_fecha date := coalesce(p_fecha, public.hoy_montevideo());
  v_lote uuid := gen_random_uuid();
  v_i integer;
  v_serie text;
  v_precio numeric;
  v_vistas text[] := '{}';
  v_cilindro public.cilindros;
  v_abierto public.arriendos;
  v_hay_abierto boolean;
  v_otro text;
  v_ultima date;
  v_venta uuid;
  v_ventas jsonb := '[]'::jsonb;
  v_total numeric := 0;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede vender cilindros.' using errcode = 'insufficient_privilege';
  end if;

  select p.nombre into v_operador from public.perfiles p where p.id = v_usuario;

  if p_cliente_id is null or not exists (select 1 from public.clientes c where c.id = p_cliente_id) then
    raise exception 'El cliente no existe.' using errcode = 'foreign_key_violation';
  end if;

  if coalesce(array_length(p_series, 1), 0) = 0 then
    raise exception 'No hay cilindros para vender.' using errcode = 'check_violation';
  end if;

  if coalesce(array_length(p_precios, 1), 0) <> array_length(p_series, 1) then
    raise exception 'Falta el precio de algún cilindro. No se vendió nada.' using errcode = 'check_violation';
  end if;

  if v_fecha > v_hoy then
    raise exception 'La fecha de venta no puede ser posterior a hoy.' using errcode = 'check_violation';
  end if;

  for v_i in 1 .. array_length(p_series, 1) loop
    v_serie := upper(btrim(coalesce(p_series[v_i], '')));
    v_precio := p_precios[v_i];

    if v_serie = any (v_vistas) then
      raise exception 'El % está dos veces. No se vendió nada.', v_serie using errcode = 'check_violation';
    end if;
    v_vistas := v_vistas || v_serie;

    select c.* into v_cilindro from public.cilindros c where c.serie = v_serie for update;

    if not found then
      raise exception 'El % no está en el sistema. No se vendió nada.', v_serie using errcode = 'no_data_found';
    end if;

    if exists (select 1 from public.ventas v where v.cilindro_id = v_cilindro.id and v.deshecha_en is null) then
      raise exception 'El % ya está vendido. No se vendió nada.', v_serie using errcode = 'check_violation';
    end if;

    if not v_cilindro.activo then
      raise exception 'El % está dado de baja. No se vendió nada.', v_serie using errcode = 'check_violation';
    end if;

    if v_precio is null or v_precio <= 0 then
      raise exception 'El precio del % tiene que ser mayor que cero. No se vendió nada.', v_serie
        using errcode = 'check_violation';
    end if;

    select a.* into v_abierto
    from public.arriendos a
    where a.cilindro_id = v_cilindro.id and a.fecha_devolucion is null;
    v_hay_abierto := found;

    if v_hay_abierto and v_abierto.cliente_id <> p_cliente_id then
      select c.nombre into v_otro from public.clientes c where c.id = v_abierto.cliente_id;
      raise exception 'El % está en %: primero hay que recibirlo. No se vendió nada.', v_serie, v_otro
        using errcode = 'check_violation';
    end if;

    -- La venta no puede quedar antes de lo último que le pasó al cilindro.
    if v_hay_abierto then
      v_ultima := v_abierto.fecha_entrega;
    else
      select max(m.fecha) into v_ultima
      from public.movimientos m
      where m.cilindro_id = v_cilindro.id
        and not exists (select 1 from public.anulaciones a where a.movimiento_id = m.id);
    end if;

    if v_ultima is not null and v_fecha < v_ultima then
      raise exception 'El % tuvo un movimiento el %: la venta no puede ser de antes. No se vendió nada.',
        v_serie, to_char(v_ultima, 'DD/MM/YYYY')
        using errcode = 'check_violation';
    end if;

    -- Lo compra el mismo cliente que lo tenía: el arriendo se cierra y el
    -- cargo del mes de la venta se perdona.
    if v_hay_abierto then
      update public.arriendos
      set fecha_devolucion = v_fecha,
          perdonado_desde = date_trunc('month', v_fecha)::date
      where id = v_abierto.id;
    end if;

    insert into public.ventas (cilindro_id, cliente_id, fecha, lote_id, operador_id, operador, arriendo_id)
    values (
      v_cilindro.id, p_cliente_id, v_fecha, v_lote, v_usuario, v_operador,
      case when v_hay_abierto then v_abierto.id end
    )
    returning id into v_venta;

    insert into public.precios_venta (venta_id, precio) values (v_venta, v_precio);

    v_total := v_total + v_precio;
    v_ventas := v_ventas || jsonb_build_object(
      'id', v_venta,
      'serie', v_serie,
      'cilindro_id', v_cilindro.id,
      'precio', v_precio,
      'cerro_arriendo', v_hay_abierto
    );
  end loop;

  return jsonb_build_object(
    'lote_id', v_lote,
    'fecha', v_fecha,
    'ventas', v_ventas,
    'total', v_total
  );
end
$$;

revoke execute on function public.vender(uuid, text[], numeric[], date) from public, anon;
grant execute on function public.vender(uuid, text[], numeric[], date) to authenticated;

-- ───────────────────────────────────────────────────── deshacer_venta

-- El cilindro vuelve a donde estaba: al stock, o al cliente con su arriendo
-- abierto otra vez y sin perdón.
create function public.deshacer_venta(p_venta_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_operador text;
  v_venta public.ventas;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede deshacer una venta.' using errcode = 'insufficient_privilege';
  end if;

  select p.nombre into v_operador from public.perfiles p where p.id = auth.uid();

  select v.* into v_venta from public.ventas v where v.id = p_venta_id for update;

  if not found then
    raise exception 'La venta no existe.' using errcode = 'no_data_found';
  end if;

  if v_venta.deshecha_en is not null then
    raise exception 'Esa venta ya estaba deshecha.' using errcode = 'check_violation';
  end if;

  if v_venta.arriendo_id is not null then
    if exists (
      select 1 from public.arriendos a
      where a.cilindro_id = v_venta.cilindro_id and a.fecha_devolucion is null
    ) then
      raise exception 'El cilindro ya tiene otro arriendo abierto: no se puede deshacer la venta.'
        using errcode = 'check_violation';
    end if;

    update public.arriendos
    set fecha_devolucion = null, perdonado_desde = null
    where id = v_venta.arriendo_id;
  end if;

  update public.ventas
  set deshecha_operador = v_operador, deshecha_en = now()
  where id = v_venta.id;
end
$$;

revoke execute on function public.deshacer_venta(uuid) from public, anon;
grant execute on function public.deshacer_venta(uuid) to authenticated;

-- ───────────────────────────────────────────── Las funciones que ya existían

-- Cada una queda igual por dentro, con otro nombre, y la nueva le agrega la
-- regla de las ventas antes de llamarla. Las de adentro ya no se pueden
-- llamar desde la app.

create function public.venta_vigente_de(p_cilindro_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.ventas v where v.cilindro_id = p_cilindro_id and v.deshecha_en is null
  )
$$;

revoke execute on function public.venta_vigente_de(uuid) from public, anon, authenticated;

-- confirmar_lote: un cilindro vendido no entra al lote, ni en una entrega ni
-- en una devolución. Se saltea con un aviso, como una serie desconocida.
alter function public.confirmar_lote(text, text[], uuid, text[]) rename to confirmar_lote_sin_ventas;
revoke execute on function public.confirmar_lote_sin_ventas(text, text[], uuid, text[]) from public, anon, authenticated;

create function public.confirmar_lote(
  p_tipo text,
  p_series text[],
  p_cliente_id uuid default null,
  p_gases text[] default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_i integer;
  v_serie text;
  v_series text[] := '{}';
  v_gases text[] := '{}';
  v_vendidas text[] := '{}';
  v_avisos jsonb := '[]'::jsonb;
  v_resultado jsonb;
begin
  for v_i in 1 .. coalesce(array_length(p_series, 1), 0) loop
    v_serie := upper(btrim(coalesce(p_series[v_i], '')));

    if exists (
      select 1 from public.cilindros c
      where c.serie = v_serie and public.venta_vigente_de(c.id)
    ) then
      if not v_serie = any (v_vendidas) then
        v_vendidas := v_vendidas || v_serie;
        v_avisos := v_avisos || jsonb_build_object('serie', v_serie, 'tipo', 'vendido');
      end if;
      continue;
    end if;

    v_series := array_append(v_series, p_series[v_i]);
    v_gases := array_append(v_gases, case when p_gases is null then null else p_gases[v_i] end);
  end loop;

  v_resultado := public.confirmar_lote_sin_ventas(
    p_tipo,
    v_series,
    p_cliente_id,
    case when p_gases is null then null else v_gases end
  );

  return jsonb_set(v_resultado, '{avisos}', v_avisos || coalesce(v_resultado -> 'avisos', '[]'::jsonb));
end
$$;

revoke execute on function public.confirmar_lote(text, text[], uuid, text[]) from public, anon;
grant execute on function public.confirmar_lote(text, text[], uuid, text[]) to authenticated;

-- deshacer_movimientos: con una venta vigente, primero se deshace la venta.
-- Si no, deshacer la entrega borraría el arriendo al que apunta la venta.
alter function public.deshacer_movimientos(uuid[]) rename to deshacer_movimientos_sin_ventas;
revoke execute on function public.deshacer_movimientos_sin_ventas(uuid[]) from public, anon, authenticated;

create function public.deshacer_movimientos(p_movimientos uuid[]) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_serie text;
begin
  select c.serie into v_serie
  from public.movimientos m
  join public.cilindros c on c.id = m.cilindro_id
  where m.id = any (coalesce(p_movimientos, '{}'::uuid[]))
    and public.venta_vigente_de(c.id)
  order by c.serie
  limit 1;

  if found then
    raise exception 'El % está vendido: primero hay que deshacer la venta. No se deshizo nada.', v_serie
      using errcode = 'check_violation';
  end if;

  return public.deshacer_movimientos_sin_ventas(p_movimientos);
end
$$;

revoke execute on function public.deshacer_movimientos(uuid[]) from public, anon;
grant execute on function public.deshacer_movimientos(uuid[]) to authenticated;

-- borrar_cliente: quien compró un cilindro tiene historia. Las ventas
-- deshechas no cuentan y se van con el cliente.
alter function public.borrar_cliente(uuid) rename to borrar_cliente_sin_ventas;
revoke execute on function public.borrar_cliente_sin_ventas(uuid) from public, anon, authenticated;

create function public.borrar_cliente(p_cliente_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede borrar clientes.' using errcode = 'insufficient_privilege';
  end if;

  if exists (select 1 from public.ventas v where v.cliente_id = p_cliente_id and v.deshecha_en is null) then
    raise exception 'Compró cilindros: no se puede borrar sin perder su historia.' using errcode = 'check_violation';
  end if;

  delete from public.ventas where cliente_id = p_cliente_id;

  perform public.borrar_cliente_sin_ventas(p_cliente_id);
end
$$;

revoke execute on function public.borrar_cliente(uuid) from public, anon;
grant execute on function public.borrar_cliente(uuid) to authenticated;

-- borrar_cilindro: uno vendido tiene historia.
alter function public.borrar_cilindro(uuid) rename to borrar_cilindro_sin_ventas;
revoke execute on function public.borrar_cilindro_sin_ventas(uuid) from public, anon, authenticated;

create function public.borrar_cilindro(p_cilindro_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede borrar cilindros.' using errcode = 'insufficient_privilege';
  end if;

  if public.venta_vigente_de(p_cilindro_id) then
    raise exception 'Está vendido: no se puede borrar sin perder su historia.' using errcode = 'check_violation';
  end if;

  delete from public.ventas where cilindro_id = p_cilindro_id;

  perform public.borrar_cilindro_sin_ventas(p_cilindro_id);
end
$$;

revoke execute on function public.borrar_cilindro(uuid) from public, anon;
grant execute on function public.borrar_cilindro(uuid) to authenticated;

-- editar_cilindro: uno vendido no se da de baja ni se reactiva.
alter function public.editar_cilindro(uuid, numeric, text, numeric, boolean) rename to editar_cilindro_sin_ventas;
revoke execute on function public.editar_cilindro_sin_ventas(uuid, numeric, text, numeric, boolean) from public, anon, authenticated;

create function public.editar_cilindro(
  p_id uuid,
  p_kg numeric,
  p_tipo_gas text,
  p_tarifa numeric,
  p_activo boolean
) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if public.venta_vigente_de(p_id)
     and p_activo is distinct from (select c.activo from public.cilindros c where c.id = p_id)
  then
    raise exception 'Está vendido: no se da de baja ni se reactiva.' using errcode = 'check_violation';
  end if;

  perform public.editar_cilindro_sin_ventas(p_id, p_kg, p_tipo_gas, p_tarifa, p_activo);
end
$$;

revoke execute on function public.editar_cilindro(uuid, numeric, text, numeric, boolean) from public, anon;
grant execute on function public.editar_cilindro(uuid, numeric, text, numeric, boolean) to authenticated;

-- ───────────────────────────────────────────────────── En vivo

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.ventas, public.precios_venta;
  end if;
end
$$;
