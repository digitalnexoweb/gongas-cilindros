import { useState } from 'react';

import { formatearFecha, formatearPesos, tarifaDiaria } from '../../dominio/arriendo';
import {
  arriendosDe,
  calcularVisible,
  cilindroPorId,
  clientePorId,
  historialDe,
  ventasDelCilindro,
  vistaCilindro,
} from '../../dominio/consultas';
import { useEstado } from '../../estado/ProveedorEstado';
import type { EstadoApp, Venta } from '../../dominio/tipos';
import { ChipEstado, estadoDe } from '../ChipEstado';
import { claseBotonSecundario } from '../Formulario';
import { VenderCilindro } from '../VenderCilindro';
import { BotonEditar } from '../BotonEditar';
import { Bloque, Dato } from '../Dato';
import { EditarCilindro } from '../EditarCilindro';
import { Encabezado } from '../Encabezado';
import { cuandoEnFrase, enMontevideo } from '../hora';
import { Importe } from '../Importe';
import { nombreKilos } from '../../dominio/tipos';

/** La sección 6.2: la ficha, con el historial completo de movimientos. */
export function FichaCilindro({
  cilindroId,
  alVolver,
}: {
  cilindroId: string;
  alVolver(): void;
}) {
  const { estado, hoy, perfil } = useEstado();
  const [editando, setEditando] = useState(false);
  const [vendiendo, setVendiendo] = useState(false);
  const cilindro = cilindroPorId(estado, cilindroId);

  if (cilindro === null) {
    return (
      <>
        <Encabezado titulo="Cilindro" alVolver={alVolver} />
        <p className="px-8 pt-16 text-center text-sm text-slate-500">Ese cilindro no existe.</p>
      </>
    );
  }

  const vista = vistaCilindro(estado, cilindro, hoy);
  const historial = historialDe(estado, cilindro.id);
  const ventas = ventasDelCilindro(estado, cilindro.id);
  const esAdmin = perfil.rol === 'admin';
  const vendido = vista.ubicacion.lugar === 'vendido' ? vista.ubicacion : null;
  // Del más nuevo al más viejo, como el historial.
  const avisos = (estado.avisos ?? []).filter((a) => a.cilindroId === cilindro.id).reverse();

  if (editando) {
    return (
      <EditarCilindro
        cilindro={cilindro}
        enUnCliente={vista.ubicacion.lugar === 'cliente'}
        vendido={vendido !== null}
        alVolver={() => setEditando(false)}
        alBorrar={alVolver}
      />
    );
  }

  if (vendiendo) return <VenderCilindro cilindro={cilindro} alVolver={() => setVendiendo(false)} />;

  // En stock, el último arriendo cerrado es lo que muestra el reloj detenido.
  const ultimoCerrado =
    vista.arriendo === null
      ? (arriendosDe(estado, cilindro.id).find((a) => a.fechaDevolucion !== null) ?? null)
      : null;

  return (
    <>
      <Encabezado
        titulo={cilindro.serie}
        bajada={cilindro.tipoGas}
        alVolver={alVolver}
        accion={esAdmin ? <BotonEditar alTocar={() => setEditando(true)} /> : undefined}
      />

      <div className="pb-4">
        {vendido !== null && (
          <CartelVendido venta={vendido.venta} comprador={vendido.cliente?.nombre ?? '—'} puedeDeshacer={esAdmin} />
        )}

        {!cilindro.activo && (
          <p className="mx-4 mt-4 rounded-xl border border-vencer-borde bg-vencer-suave p-3 text-sm font-semibold text-vencer">
            Dado de baja. Queda con su historial, pero no debería volver a entregarse.
          </p>
        )}

        <Bloque titulo="Dónde está">
          <Dato etiqueta="Ubicación">
            {vista.ubicacion.lugar === 'cliente'
              ? vista.ubicacion.cliente.nombre
              : vista.ubicacion.lugar === 'vendido'
                ? `Vendido a ${vista.ubicacion.cliente?.nombre ?? '—'}`
                : 'En stock'}
          </Dato>
          {vista.arriendo !== null && vista.arriendo.tipoGas != null && (
            <Dato etiqueta="Salió con">{vista.arriendo.tipoGas}</Dato>
          )}

          <Dato etiqueta="Estado">
            <ChipEstado estado={estadoDe(vista)} />
          </Dato>

          {vista.arriendo !== null && vista.calculo !== null && (
            <>
              <Dato etiqueta="Desde">{formatearFecha(vista.arriendo.fechaEntrega)}</Dato>
              <Dato etiqueta="Días transcurridos">{vista.calculo.dias}</Dato>
              <Dato etiqueta="Días facturables">{vista.calculo.diasFacturables}</Dato>
              {vista.calculo.importe !== null && (
                <Dato etiqueta="Acumulado">
                  <Importe valor={vista.calculo.importe} />
                </Dato>
              )}
            </>
          )}
        </Bloque>

        {esAdmin && vendido === null && cilindro.activo && (
          <div className="px-4 pt-4">
            <button type="button" onClick={() => setVendiendo(true)} className={claseBotonSecundario}>
              {vista.ubicacion.lugar === 'cliente' ? `Vender a ${vista.ubicacion.cliente.nombre}` : 'Vender este cilindro'}
            </button>
          </div>
        )}

        <Bloque titulo="El cilindro">
          <Dato etiqueta="Serie">
            <span className="font-mono">{cilindro.serie}</span>
          </Dato>
          <Dato etiqueta="Último gas">{cilindro.tipoGas}</Dato>
          <Dato etiqueta="Peso">{nombreKilos(cilindro.kg)}</Dato>
          {/*
            La diaria va con decimales a propósito: el SPEC dice que no se
            redondea. Mostrar "$ 13" invitaría a la cuenta equivocada, porque
            32 × 13 da 416 y el importe correcto es 405.
            Sin tarifa —un operario— no se muestra ninguna de las dos.
          */}
          {cilindro.tarifaMensual !== null && (
            <>
              <Dato etiqueta="Tarifa mensual">{formatearPesos(cilindro.tarifaMensual)}</Dato>
              <Dato etiqueta="Tarifa diaria">
                $ {tarifaDiaria(cilindro.tarifaMensual).toFixed(2).replace('.', ',')} por día
              </Dato>
            </>
          )}
        </Bloque>

        {ultimoCerrado !== null && ultimoCerrado.fechaDevolucion !== null && (
          <Bloque titulo="Último arriendo, ya cerrado">
            <Dato etiqueta="Cliente">
              {clientePorId(estado, ultimoCerrado.clienteId)?.nombre ?? '—'}
            </Dato>
            <Dato etiqueta="Entregado">{formatearFecha(ultimoCerrado.fechaEntrega)}</Dato>
            <Dato etiqueta={ultimoCerrado.perdonadoDesde == null ? 'Devuelto' : 'Cerrado por la venta'}>
              {formatearFecha(ultimoCerrado.fechaDevolucion)}
            </Dato>
            <Dato etiqueta="Días">
              {calcularVisible(ultimoCerrado, cilindro.tarifaMensual, hoy).dias}
            </Dato>
            {cilindro.tarifaMensual !== null && (
              <Dato etiqueta="Quedó en">
                {formatearPesos(
                  calcularVisible(ultimoCerrado, cilindro.tarifaMensual, hoy).importe ?? 0,
                )}
              </Dato>
            )}
          </Bloque>
        )}

        {avisos.length > 0 && (
          <Bloque titulo={`Avisos · ${avisos.length}`}>
            {avisos.map((aviso) => (
              <div key={aviso.id} className="flex items-baseline justify-between gap-3 px-4 py-3">
                <span className="min-w-0 truncate text-sm">
                  <span className="font-semibold">
                    {aviso.canal === 'mail' ? 'Mail automático' : `WhatsApp · ${aviso.operador}`}
                  </span>
                  <span className="text-tinta-2">
                    {' '}
                    · {aviso.canal === 'mail' ? aviso.destino : (clientePorId(estado, aviso.clienteId)?.nombre ?? '—')} · a
                    los {aviso.dias} días
                  </span>
                </span>
                <span className="shrink-0 text-sm text-tinta-2">{cuandoEnFrase(aviso.creadoEn, hoy)}</span>
              </div>
            ))}
          </Bloque>
        )}

        <Bloque titulo={`Historial · ${historial.length + ventas.length} movimientos`}>
          {historial.length + ventas.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-500">Todavía sin movimientos.</p>
          ) : (
            conVentas(historial, ventas).map((fila) =>
              fila.tipo === 'venta' ? (
                <FilaVentaHistorial key={fila.venta.id} venta={fila.venta} estado={estado} />
              ) : (
                <Movimiento key={fila.movimiento.id} movimiento={fila.movimiento} estado={estado} />
              ),
            )
          )}
        </Bloque>
      </div>
    </>
  );
}

type FilaHistorial =
  | { tipo: 'movimiento'; movimiento: ReturnType<typeof historialDe>[number] }
  | { tipo: 'venta'; venta: Venta };

/**
 * Las ventas entran al historial en su fecha, del más nuevo al más viejo. El
 * mismo día, la venta va arriba: siempre es lo último que le pasó al cilindro.
 */
function conVentas(historial: ReturnType<typeof historialDe>, ventas: Venta[]): FilaHistorial[] {
  const filas: FilaHistorial[] = [];
  let i = 0;
  for (const movimiento of historial) {
    while (i < ventas.length && (ventas[i]?.fecha ?? '') >= movimiento.fecha) {
      const venta = ventas[i];
      if (venta !== undefined) filas.push({ tipo: 'venta', venta });
      i += 1;
    }
    filas.push({ tipo: 'movimiento', movimiento });
  }
  for (; i < ventas.length; i += 1) {
    const venta = ventas[i];
    if (venta !== undefined) filas.push({ tipo: 'venta', venta });
  }
  return filas;
}

function FilaVentaHistorial({ venta, estado }: { venta: Venta; estado: EstadoApp }) {
  const deshecha = venta.deshecha;
  const cuandoDeshecha = deshecha === undefined ? null : enMontevideo(deshecha.creadoEn);

  return (
    <div className={`px-4 py-3 ${deshecha === undefined ? '' : 'bg-fondo'}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`text-sm font-semibold ${deshecha === undefined ? 'text-tinta' : 'text-tinta-2 line-through'}`}>
          Venta{venta.precio !== null && ` · ${formatearPesos(venta.precio)}`}
        </span>
        <span className="shrink-0 text-sm tabular-nums text-slate-500">{formatearFecha(venta.fecha)}</span>
      </div>
      <p className="mt-0.5 truncate text-sm text-slate-500">
        A {clientePorId(estado, venta.clienteId)?.nombre ?? '—'} · {venta.operador}
      </p>
      {deshecha !== undefined && (
        <p className="mt-0.5 text-sm font-semibold text-tinta-2">
          Deshecha por {deshecha.operador}
          {cuandoDeshecha !== null && ` · ${formatearFecha(cuandoDeshecha.fecha)} ${cuandoDeshecha.hora}`}
        </p>
      )}
    </div>
  );
}

/** Arriba de la ficha de un vendido: a quién, cuándo, por cuánto, y deshacer. */
function CartelVendido({
  venta,
  comprador,
  puedeDeshacer,
}: {
  venta: Venta;
  comprador: string;
  puedeDeshacer: boolean;
}) {
  const { deshacerVenta } = useEstado();
  const [confirmando, setConfirmando] = useState(false);
  const [deshaciendo, setDeshaciendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function deshacer() {
    if (deshaciendo) return;
    setDeshaciendo(true);
    setError(null);
    deshacerVenta(venta.id)
      .catch((falla: unknown) => setError(falla instanceof Error ? falla.message : 'No se pudo deshacer la venta.'))
      .finally(() => {
        setDeshaciendo(false);
        setConfirmando(false);
      });
  }

  return (
    <div className="mx-4 mt-4 rounded-xl border border-linea-fuerte bg-white p-3">
      <p className="text-sm font-semibold">
        Vendido a {comprador} el {formatearFecha(venta.fecha)}
        {venta.precio !== null && ` por ${formatearPesos(venta.precio)}`}.
      </p>
      <p className="mt-0.5 text-sm text-tinta-2">Ya no es de GONGAS: no se entrega ni se recibe.</p>

      {puedeDeshacer &&
        (confirmando ? (
          <div className="mt-3 space-y-2">
            <p className="text-sm font-semibold">
              {venta.arriendoId === null
                ? '¿Deshacer la venta? Vuelve al stock.'
                : `¿Deshacer la venta? Vuelve a ${comprador} con su arriendo abierto.`}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirmando(false)} className={claseBotonSecundario}>
                No
              </button>
              <button
                type="button"
                onClick={deshacer}
                disabled={deshaciendo}
                className="h-[50px] w-full rounded-[15px] bg-tinta text-base font-bold text-white disabled:opacity-60"
              >
                {deshaciendo ? 'Deshaciendo…' : 'Sí, deshacer'}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmando(true)}
            className="mt-2 h-11 rounded-xl px-1 text-sm font-semibold text-marca active:bg-fondo"
          >
            Deshacer venta
          </button>
        ))}

      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-cargo">
          {error}
        </p>
      )}
    </div>
  );
}

function Movimiento({
  movimiento,
  estado,
}: {
  movimiento: ReturnType<typeof historialDe>[number];
  estado: EstadoApp;
}) {
  const esEntrega = movimiento.tipo === 'entrega';
  const cliente =
    movimiento.clienteId === null ? null : clientePorId(estado, movimiento.clienteId);
  // Un movimiento deshecho no se borra: queda tachado, con quién y cuándo lo deshizo.
  const deshecho = movimiento.deshecho;
  const cuandoDeshecho = deshecho === undefined ? null : enMontevideo(deshecho.creadoEn);

  return (
    <div className={`px-4 py-3 ${deshecho === undefined ? '' : 'bg-fondo'}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span
          className={`text-sm font-semibold ${
            deshecho !== undefined ? 'text-tinta-2 line-through' : esEntrega ? 'text-cargo' : 'text-gracia'
          }`}
        >
          {esEntrega ? 'Entrega' : 'Devolución'}
        </span>
        <span className="shrink-0 text-sm tabular-nums text-slate-500">
          {formatearFecha(movimiento.fecha)}
        </span>
      </div>

      <p className="mt-0.5 truncate text-sm text-slate-500">
        {cliente === null ? 'A stock' : cliente.nombre}
        {movimiento.tipoGas != null && ` · ${movimiento.tipoGas.toLowerCase()}`} · {movimiento.operador}
      </p>

      {deshecho !== undefined && (
        <p className="mt-0.5 text-sm font-semibold text-tinta-2">
          Deshecho por {deshecho.operador}
          {cuandoDeshecho !== null && ` · ${formatearFecha(cuandoDeshecho.fecha)} ${cuandoDeshecho.hora}`}
        </p>
      )}
    </div>
  );
}
