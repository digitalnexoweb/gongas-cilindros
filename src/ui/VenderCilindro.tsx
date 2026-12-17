import { useState } from 'react';

import { formatearFecha, formatearPesos, type FechaISO } from '../dominio/arriendo';
import { arriendoAbiertoDe, clientePorId, ultimoMovimientoDe } from '../dominio/consultas';
import { importeEnMes, mesDe, nombreDelMes } from '../dominio/resumen';
import type { Cilindro } from '../dominio/tipos';
import { useEstado } from '../estado/ProveedorEstado';
import { Encabezado } from './Encabezado';
import { ElegirCliente } from './escaneo/ElegirCliente';
import { Campo, ErrorDeFormulario, claseBotonPrincipal, claseBotonSecundario, leerMonto } from './Formulario';

/**
 * Vender un cilindro desde su ficha. Solo el administrador llega acá.
 *
 * Si está en un cliente, el que compra es ese cliente: para vendérselo a otro,
 * primero hay que recibirlo. Si está en stock, se elige a quién.
 */
export function VenderCilindro({ cilindro, alVolver }: { cilindro: Cilindro; alVolver(): void }) {
  const { estado, hoy, vender } = useEstado();
  const abierto = arriendoAbiertoDe(estado, cilindro.id);

  const [clienteId, setClienteId] = useState<string | null>(abierto?.clienteId ?? null);
  const [eligiendo, setEligiendo] = useState(abierto === null);
  const [precio, setPrecio] = useState('');
  const [fecha, setFecha] = useState<FechaISO>(hoy);
  const [grabando, setGrabando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (eligiendo) {
    return (
      <ElegirCliente
        titulo="¿Quién lo compra?"
        alVolver={() => (clienteId === null ? alVolver() : setEligiendo(false))}
        alElegir={(id) => {
          setClienteId(id);
          setEligiendo(false);
        }}
      />
    );
  }

  const cliente = clienteId === null ? null : clientePorId(estado, clienteId);

  // La venta no puede quedar antes de lo último que le pasó al cilindro.
  const minima = abierto?.fechaEntrega ?? ultimoMovimientoDe(estado, cilindro.id)?.fecha ?? null;
  const fechaValida = /^\d{4}-\d{2}-\d{2}$/.test(fecha) && fecha <= hoy && (minima === null || fecha >= minima);

  const monto = leerMonto(precio);
  const listo = cliente !== null && monto !== null && monto > 0 && fechaValida && !grabando;

  // Lo que se perdona: el cargo del mes de la venta. Los meses anteriores se cobran igual.
  const mes = fechaValida ? mesDe(fecha) : mesDe(hoy);
  const perdonado =
    abierto !== null && cilindro.tarifaMensual !== null && fechaValida
      ? importeEnMes({ ...abierto, fechaDevolucion: fecha }, cilindro.tarifaMensual, mes, fecha)
      : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!listo || monto === null || clienteId === null) return;

        setGrabando(true);
        setError(null);
        vender(clienteId, [{ serie: cilindro.serie, precio: monto }], fecha)
          .then(alVolver)
          .catch((falla: unknown) => {
            setError(falla instanceof Error ? falla.message : 'No se pudo registrar la venta.');
            setGrabando(false);
          });
      }}
    >
      <Encabezado titulo={`Vender ${cilindro.serie}`} bajada={cilindro.tipoGas} alVolver={alVolver} />

      <div className="space-y-5 px-4 pt-4 pb-6">
        <div>
          <span className="block text-sm font-medium text-tinta-2">Lo compra</span>
          <div className="mt-1.5 flex items-center gap-2 rounded-[15px] border-[1.5px] border-linea-fuerte bg-white px-4 py-3">
            <span className="min-w-0 flex-1 truncate text-base font-semibold">{cliente?.nombre ?? '—'}</span>
            {abierto === null && (
              <button
                type="button"
                onClick={() => setEligiendo(true)}
                className="h-9 shrink-0 rounded-xl px-2 text-sm font-semibold text-marca active:bg-fondo"
              >
                Cambiar
              </button>
            )}
          </div>
          {abierto !== null && (
            <span className="mt-1 block text-sm text-tinta-2">
              Lo tiene arrendado. Para vendérselo a otro, primero hay que recibirlo.
            </span>
          )}
        </div>

        <Campo
          etiqueta="Precio de venta"
          valor={precio}
          alCambiar={setPrecio}
          modo="decimal"
          prefijo="$"
          autoFoco
          ayuda={precio.trim() !== '' && (monto === null || monto <= 0) ? 'Escribí solo el número, por ejemplo 3500.' : undefined}
        />

        <label className="block">
          <span className="block text-sm font-medium text-tinta-2">Fecha de la venta</span>
          <input
            type="date"
            value={fecha}
            max={hoy}
            min={minima ?? undefined}
            onChange={(e) => setFecha(e.target.value)}
            className="mt-1.5 h-12 w-full rounded-[15px] border-[1.5px] border-linea-fuerte bg-white px-4 text-base focus:border-marca focus:outline-none"
          />
          {!fechaValida && (
            <span className="mt-1 block text-sm text-cargo">
              {fecha > hoy
                ? 'No puede ser posterior a hoy.'
                : minima !== null
                  ? `No puede ser antes del ${formatearFecha(minima)}, su último movimiento.`
                  : 'Elegí una fecha.'}
            </span>
          )}
        </label>

        {abierto !== null && (
          <p className="rounded-xl border border-stock-borde bg-stock-suave p-3 text-sm text-stock">
            El arriendo se cierra el día de la venta.{' '}
            {perdonado === null
              ? `Se perdona el cargo de ${nombreDelMes(mes)}.`
              : perdonado > 0
                ? `Se perdona el cargo de ${nombreDelMes(mes)}: ${formatearPesos(perdonado)}.`
                : `En ${nombreDelMes(mes)} no tenía cargo.`}{' '}
            Lo de los meses anteriores se cobra igual.
          </p>
        )}

        <p className="text-sm text-tinta-2">
          Vendido, deja de ser de GONGAS: sale del stock y si alguien lo escanea la app avisa que está vendido.
        </p>

        <ErrorDeFormulario mensaje={error} />

        <div className="space-y-2">
          <button type="submit" disabled={!listo} className={claseBotonPrincipal}>
            {grabando ? 'Registrando…' : monto !== null && monto > 0 ? `Vender por ${formatearPesos(monto)}` : 'Vender'}
          </button>
          <button type="button" onClick={alVolver} className={claseBotonSecundario}>
            Cancelar
          </button>
        </div>
      </div>
    </form>
  );
}
