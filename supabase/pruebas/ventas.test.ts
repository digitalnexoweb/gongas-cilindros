import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { crearBase, type Base } from './base';

/** Migración 0020: vender cilindros. */

let base: Base;
let joaquin: string;
let operario: string;
let ancap: string;
let armada: string;

beforeAll(async () => {
  base = await crearBase();
  joaquin = await base.crearUsuario('Joaquín', 'admin');
  operario = await base.crearUsuario('Ana');
  ancap = await base.crearCliente('ANCAP');
  armada = await base.crearCliente('Armada');
}, 60_000);

afterAll(async () => {
  await base.cerrar();
});

type Venta = { id: string; serie: string; precio: number | string; cerro_arriendo: boolean };
type Resultado = { lote_id: string; fecha: string; ventas: Venta[]; total: number | string };

async function vender(
  cliente: string,
  series: string[],
  precios: number[],
  fecha: string | null = null,
  usuario: string = joaquin,
): Promise<Resultado> {
  const [fila] = await base.como(usuario, (s) =>
    s.filas<{ r: Resultado }>('select public.vender($1, $2, $3, $4) as r', [cliente, series, precios, fecha]),
  );
  if (fila === undefined) throw new Error('Sin resultado');
  return fila.r;
}

async function deshacerVenta(id: string, usuario: string = joaquin): Promise<void> {
  await base.como(usuario, (s) => s.filas('select public.deshacer_venta($1)', [id]));
}

type Lote = { movimientos: { id: string; serie: string }[]; avisos: { serie: string; tipo: string }[] };

async function lote(tipo: 'entrega' | 'devolucion', series: string[], cliente: string | null = null): Promise<Lote> {
  const [fila] = await base.como(operario, (s) =>
    s.filas<{ lote: Lote }>('select public.confirmar_lote($1, $2, $3) as lote', [tipo, series, cliente]),
  );
  if (fila === undefined) throw new Error('Sin lote');
  return fila.lote;
}

async function arriendoDe(serie: string) {
  return base.duenio.filas<{ fecha_devolucion: string | null; perdonado_desde: string | null; fecha_entrega: string }>(
    `select a.fecha_entrega, a.fecha_devolucion, a.perdonado_desde
     from public.arriendos a join public.cilindros c on c.id = a.cilindro_id
     where c.serie = $1 order by a.fecha_entrega desc`,
    [serie],
  );
}

async function vigentes(serie: string): Promise<number> {
  const filas = await base.duenio.filas(
    `select 1 from public.ventas v join public.cilindros c on c.id = v.cilindro_id
     where c.serie = $1 and v.deshecha_en is null`,
    [serie],
  );
  return filas.length;
}

function primerDiaDelMes(fecha: string): string {
  return `${fecha.slice(0, 7)}-01`;
}

describe('vender', () => {
  it('vende un cilindro que está en stock, con su precio', async () => {
    await base.crearCilindro('VEN-1');
    const r = await vender(ancap, ['ven-1 '], [3500]);

    expect(r.ventas).toHaveLength(1);
    expect(r.ventas[0]?.serie).toBe('VEN-1');
    expect(Number(r.ventas[0]?.precio)).toBe(3500);
    expect(r.ventas[0]?.cerro_arriendo).toBe(false);
    expect(Number(r.total)).toBe(3500);
    expect(r.fecha).toBe(await base.hoy());
    expect(await vigentes('VEN-1')).toBe(1);
  });

  it('si el cliente ya lo tenía, cierra el arriendo y perdona desde el mes de la venta', async () => {
    await base.crearCilindro('VEN-2');
    await base.entregarHace('VEN-2', ancap, 100, operario);
    const hoy = await base.hoy();

    const r = await vender(ancap, ['VEN-2'], [4000]);

    expect(r.ventas[0]?.cerro_arriendo).toBe(true);
    const [arriendo] = await arriendoDe('VEN-2');
    expect(arriendo?.fecha_devolucion).toBe(hoy);
    expect(arriendo?.perdonado_desde).toBe(primerDiaDelMes(hoy));
  });

  it('un lote entero, todo junto', async () => {
    await base.crearCilindro('VEN-3');
    await base.crearCilindro('VEN-4');
    const r = await vender(armada, ['VEN-3', 'VEN-4'], [1000, 1500]);

    expect(r.ventas.map((v) => v.serie)).toEqual(['VEN-3', 'VEN-4']);
    expect(Number(r.total)).toBe(2500);
    const lotes = await base.duenio.filas<{ lote_id: string }>(
      `select distinct v.lote_id from public.ventas v join public.cilindros c on c.id = v.cilindro_id
       where c.serie in ('VEN-3', 'VEN-4')`,
    );
    expect(lotes).toHaveLength(1);
  });

  it('todo o nada: si uno no se puede, no se vende ninguno', async () => {
    await base.crearCilindro('VEN-5');
    await base.crearCilindro('VEN-6');
    await base.entregarHace('VEN-6', armada, 10, operario);

    await expect(vender(ancap, ['VEN-5', 'VEN-6'], [1000, 1000])).rejects.toThrow(
      'El VEN-6 está en Armada: primero hay que recibirlo',
    );
    expect(await vigentes('VEN-5')).toBe(0);
    const [arriendo] = await arriendoDe('VEN-6');
    expect(arriendo?.fecha_devolucion).toBeNull();
  });

  it('no vende uno ya vendido, dado de baja, desconocido, repetido o sin precio', async () => {
    await base.crearCilindro('VEN-7');
    await vender(ancap, ['VEN-7'], [100]);
    await expect(vender(ancap, ['VEN-7'], [100])).rejects.toThrow('ya está vendido');

    await base.crearCilindro('VEN-8');
    await base.duenio.afectadas("update public.cilindros set activo = false where serie = 'VEN-8'");
    await expect(vender(ancap, ['VEN-8'], [100])).rejects.toThrow('dado de baja');

    await expect(vender(ancap, ['NO-EXISTE'], [100])).rejects.toThrow('no está en el sistema');

    await base.crearCilindro('VEN-9');
    await expect(vender(ancap, ['VEN-9', 'VEN-9'], [100, 100])).rejects.toThrow('está dos veces');
    await expect(vender(ancap, ['VEN-9'], [0])).rejects.toThrow('mayor que cero');
    await expect(vender(ancap, ['VEN-9'], [])).rejects.toThrow('Falta el precio');
    expect(await vigentes('VEN-9')).toBe(0);
  });

  it('la fecha no puede ser futura ni anterior a la entrega', async () => {
    await base.crearCilindro('VEN-10');
    await base.entregarHace('VEN-10', ancap, 5, operario);
    const hoy = await base.hoy();
    const [manana] = await base.duenio.filas<{ f: string }>('select ($1::date + 1) as f', [hoy]);
    const [haceDiez] = await base.duenio.filas<{ f: string }>('select ($1::date - 10) as f', [hoy]);

    await expect(vender(ancap, ['VEN-10'], [100], manana?.f ?? null)).rejects.toThrow('posterior a hoy');
    await expect(vender(ancap, ['VEN-10'], [100], haceDiez?.f ?? null)).rejects.toThrow('no puede ser de antes');
  });

  it('una venta con fecha pasada perdona desde el mes de esa fecha', async () => {
    await base.crearCilindro('VEN-11');
    await base.entregarHace('VEN-11', ancap, 200, operario);
    const hoy = await base.hoy();
    const [antes] = await base.duenio.filas<{ f: string }>('select ($1::date - 60) as f', [hoy]);
    const fecha = antes?.f ?? '';

    await vender(ancap, ['VEN-11'], [500], fecha);

    const [arriendo] = await arriendoDe('VEN-11');
    expect(arriendo?.fecha_devolucion).toBe(fecha);
    expect(arriendo?.perdonado_desde).toBe(primerDiaDelMes(fecha));
  });
});

describe('quién puede', () => {
  it('el operario no puede vender', async () => {
    await base.crearCilindro('PER-1');
    await expect(vender(ancap, ['PER-1'], [100], null, operario)).rejects.toThrow('Solo el administrador');
  });

  it('el operario ve que está vendido, pero no el precio', async () => {
    await base.crearCilindro('PER-2');
    await vender(ancap, ['PER-2'], [2500]);

    const ventas = await base.como(operario, (s) =>
      s.filas(
        `select v.id from public.ventas v join public.cilindros c on c.id = v.cilindro_id where c.serie = 'PER-2'`,
      ),
    );
    expect(ventas).toHaveLength(1);

    const precios = await base.como(operario, (s) => s.filas('select * from public.precios_venta'));
    expect(precios).toEqual([]);

    const preciosAdmin = await base.como(joaquin, (s) => s.filas('select * from public.precios_venta'));
    expect(preciosAdmin.length).toBeGreaterThan(0);
  });

  it('nadie escribe a mano en las ventas ni en los precios', async () => {
    await expect(
      base.como(joaquin, (s) => s.afectadas("update public.ventas set operador = 'x'")),
    ).rejects.toThrow();
    await expect(
      base.como(joaquin, (s) => s.afectadas('update public.precios_venta set precio = 1')),
    ).rejects.toThrow();
  });

  it('el operario no puede deshacer una venta', async () => {
    await base.crearCilindro('PER-3');
    const r = await vender(ancap, ['PER-3'], [100]);
    await expect(deshacerVenta(r.ventas[0]?.id ?? '', operario)).rejects.toThrow('Solo el administrador');
  });

  it('las funciones de adentro no se pueden llamar desde la app', async () => {
    const funciones = await base.duenio.filas<{ funcion: string }>(
      `select p.proname as funcion
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like '%sin_ventas'
         and has_function_privilege('authenticated', p.oid, 'execute')`,
    );
    expect(funciones).toEqual([]);
  });
});

describe('deshacer una venta', () => {
  it('de stock: vuelve al stock', async () => {
    await base.crearCilindro('DES-1');
    const r = await vender(ancap, ['DES-1'], [100]);

    await deshacerVenta(r.ventas[0]?.id ?? '');

    expect(await vigentes('DES-1')).toBe(0);
    const [venta] = await base.duenio.filas<{ deshecha_operador: string }>(
      'select deshecha_operador from public.ventas where id = $1',
      [r.ventas[0]?.id],
    );
    expect(venta?.deshecha_operador).toBe('Joaquín');
  });

  it('de un cliente: el arriendo se reabre, sin perdón', async () => {
    await base.crearCilindro('DES-2');
    await base.entregarHace('DES-2', ancap, 80, operario);
    const r = await vender(ancap, ['DES-2'], [100]);

    await deshacerVenta(r.ventas[0]?.id ?? '');

    const [arriendo] = await arriendoDe('DES-2');
    expect(arriendo?.fecha_devolucion).toBeNull();
    expect(arriendo?.perdonado_desde).toBeNull();
  });

  it('no se deshace dos veces', async () => {
    await base.crearCilindro('DES-3');
    const r = await vender(ancap, ['DES-3'], [100]);
    await deshacerVenta(r.ventas[0]?.id ?? '');
    await expect(deshacerVenta(r.ventas[0]?.id ?? '')).rejects.toThrow('ya estaba deshecha');
  });

  it('deshecha, se puede volver a vender', async () => {
    await base.crearCilindro('DES-4');
    const r = await vender(ancap, ['DES-4'], [100]);
    await deshacerVenta(r.ventas[0]?.id ?? '');
    await vender(armada, ['DES-4'], [200]);
    expect(await vigentes('DES-4')).toBe(1);
  });
});

describe('un cilindro vendido', () => {
  it('no entra a un lote de entrega: se saltea con un aviso', async () => {
    await base.crearCilindro('LOT-1');
    await base.crearCilindro('LOT-2');
    await vender(ancap, ['LOT-1'], [100]);

    const l = await lote('entrega', ['LOT-1', 'LOT-2', 'lot-1'], armada);

    expect(l.movimientos.map((m) => m.serie)).toEqual(['LOT-2']);
    expect(l.avisos).toContainEqual({ serie: 'LOT-1', tipo: 'vendido' });
    expect(l.avisos.filter((a) => a.tipo === 'vendido')).toHaveLength(1);
  });

  it('no entra a un lote de devolución', async () => {
    await base.crearCilindro('LOT-3');
    await base.entregarHace('LOT-3', ancap, 10, operario);
    await vender(ancap, ['LOT-3'], [100]);

    const l = await lote('devolucion', ['LOT-3']);

    expect(l.movimientos).toEqual([]);
    expect(l.avisos).toEqual([{ serie: 'LOT-3', tipo: 'vendido' }]);
  });

  it('no se puede deshacer su entrega: primero la venta', async () => {
    const cliente = await base.crearCliente('Deshacer');
    await base.crearCilindro('LOT-4');
    const l = await lote('entrega', ['LOT-4'], cliente);
    const r = await vender(cliente, ['LOT-4'], [100]);

    await expect(
      base.como(operario, (s) => s.filas('select public.deshacer_movimientos($1)', [l.movimientos.map((m) => m.id)])),
    ).rejects.toThrow('primero hay que deshacer la venta');

    await deshacerVenta(r.ventas[0]?.id ?? '');
    await base.como(operario, (s) => s.filas('select public.deshacer_movimientos($1)', [l.movimientos.map((m) => m.id)]));
    expect(await arriendoDe('LOT-4')).toEqual([]);
  });

  it('no se borra, ni se borra a quien lo compró', async () => {
    const comprador = await base.crearCliente('Comprador');
    const id = await base.crearCilindro('LOT-5');
    const r = await vender(comprador, ['LOT-5'], [100]);

    await expect(base.como(joaquin, (s) => s.filas('select public.borrar_cilindro($1)', [id]))).rejects.toThrow(
      'Está vendido',
    );
    await expect(base.como(joaquin, (s) => s.filas('select public.borrar_cliente($1)', [comprador]))).rejects.toThrow(
      'Compró cilindros',
    );

    // Con la venta deshecha, los dos quedan sin historia y se pueden borrar.
    await deshacerVenta(r.ventas[0]?.id ?? '');
    await base.como(joaquin, (s) => s.filas('select public.borrar_cilindro($1)', [id]));
    await base.como(joaquin, (s) => s.filas('select public.borrar_cliente($1)', [comprador]));
    expect(await base.duenio.filas('select 1 from public.clientes where id = $1', [comprador])).toEqual([]);
  });

  it('no se da de baja, pero se le corrige el resto', async () => {
    const id = await base.crearCilindro('LOT-6');
    await vender(ancap, ['LOT-6'], [100]);

    await expect(
      base.como(joaquin, (s) =>
        s.filas('select public.editar_cilindro($1, $2, $3, $4, $5)', [id, 4, 'acetileno', 380, false]),
      ),
    ).rejects.toThrow('Está vendido');

    await base.como(joaquin, (s) =>
      s.filas('select public.editar_cilindro($1, $2, $3, $4, $5)', [id, 7, 'acetileno', 440, true]),
    );
    const [c] = await base.duenio.filas<{ kg: number | string }>('select kg from public.cilindros where id = $1', [id]);
    expect(Number(c?.kg)).toBe(7);
  });
});
