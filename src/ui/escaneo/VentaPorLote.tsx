import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { VentaConfirmada } from '../../datos/repositorio';
import { formatearFecha, formatearPesos } from '../../dominio/arriendo';
import { serieDesdeQR, serieTipeada } from '../../dominio/qr';
import { nombreKilos } from '../../dominio/tipos';
import { senalDeLectura } from '../../escaneo/senales';
import { useEscaner } from '../../escaneo/useEscaner';
import { useEstado } from '../../estado/ProveedorEstado';
import { leerMonto } from '../Formulario';
import { Alerta, Atras, Cruz, Tilde } from '../iconos';
import { ElegirCliente } from './ElegirCliente';
import { evaluarVenta } from './venta';
import { Visor } from './Visor';

type Paso =
  | { nombre: 'cliente' }
  | { nombre: 'escaneando'; clienteId: string }
  | { nombre: 'comprobante'; clienteId: string; venta: VentaConfirmada };

/**
 * Vender varios cilindros de una vez al mismo cliente: se escanean como en una
 * entrega, y cada uno lleva su precio. Solo el administrador llega acá.
 *
 * A diferencia de entregar y recibir, acá un problema sí bloquea: vender es
 * para siempre, y la base no vende la mitad de un lote.
 */
export function VentaPorLote({
  alTerminar,
  alCambiarFlujo,
}: {
  alTerminar(): void;
  alCambiarFlujo(enFlujo: boolean): void;
}) {
  const { estado, hoy, vender } = useEstado();
  const [paso, setPaso] = useState<Paso>({ nombre: 'cliente' });
  const [series, setSeries] = useState<string[]>([]);
  const [precios, setPrecios] = useState<Record<string, string>>({});
  const [mismoPrecio, setMismoPrecio] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [serieManual, setSerieManual] = useState('');
  const [grabando, setGrabando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const seriesRef = useRef<string[]>([]);
  seriesRef.current = series;
  const mismoRef = useRef('');
  mismoRef.current = mismoPrecio;

  const enFlujo = paso.nombre !== 'cliente';
  useEffect(() => {
    alCambiarFlujo(enFlujo);
  }, [enFlujo, alCambiarFlujo]);
  // Al salir, la barra de navegación vuelve.
  useEffect(() => () => alCambiarFlujo(false), [alCambiarFlujo]);

  const agregarSerie = useCallback((serie: string) => {
    if (seriesRef.current.includes(serie)) {
      setAviso(`${serie} ya estaba en la venta`);
      return;
    }
    senalDeLectura();
    setAviso(null);
    setSeries((actuales) => (actuales.includes(serie) ? actuales : [...actuales, serie]));
    // Con "mismo precio para todos" puesto, el nuevo llega con ese precio.
    if (mismoRef.current.trim() !== '') setPrecios((ps) => ({ ...ps, [serie]: mismoRef.current }));
  }, []);

  const alLeer = useCallback(
    (texto: string) => {
      const serie = serieDesdeQR(texto);
      if (serie === null) return;
      agregarSerie(serie);
    },
    [agregarSerie],
  );

  const escaner = useEscaner({ activo: paso.nombre === 'escaneando', alLeer });

  const items = useMemo(() => {
    if (paso.nombre !== 'escaneando') return [];
    return series.map((serie) => evaluarVenta(estado, serie, paso.clienteId));
  }, [series, estado, paso]);

  if (paso.nombre === 'cliente') {
    return (
      <ElegirCliente
        titulo="¿Quién compra?"
        alVolver={alTerminar}
        alElegir={(clienteId) => setPaso({ nombre: 'escaneando', clienteId })}
      />
    );
  }

  const cliente = estado.clientes.find((c) => c.id === paso.clienteId) ?? null;

  if (paso.nombre === 'comprobante') {
    return <ComprobanteVenta venta={paso.venta} cliente={cliente?.nombre ?? '—'} alTerminar={alTerminar} />;
  }

  const montos = items.map((i) => leerMonto(precios[i.serie] ?? ''));
  const conProblema = items.filter((i) => i.problema !== null).length;
  const sinPrecio = montos.filter((m) => m === null || m <= 0).length;
  const total = montos.reduce<number>((suma, m) => suma + (m ?? 0), 0);
  const n = items.length;
  const listo = n > 0 && conProblema === 0 && sinPrecio === 0 && !grabando;

  function cancelar() {
    if (grabando) return;
    if (series.length > 0 && !window.confirm('¿Descartar la venta? Se pierden los cilindros cargados.')) return;
    alTerminar();
  }

  async function confirmar() {
    if (!listo || paso.nombre !== 'escaneando') return;
    setGrabando(true);
    setError(null);
    try {
      const venta = await vender(
        paso.clienteId,
        items.map((i, k) => ({ serie: i.serie, precio: montos[k] ?? 0 })),
        hoy,
      );
      setPaso({ nombre: 'comprobante', clienteId: paso.clienteId, venta });
    } catch (falla) {
      setError(falla instanceof Error ? falla.message : 'No se pudo registrar la venta.');
    } finally {
      setGrabando(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-tinta px-2 pt-3 pb-4 text-white">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPaso({ nombre: 'cliente' })}
            aria-label="Cambiar de cliente"
            className="flex size-11 shrink-0 items-center justify-center rounded-xl active:bg-white/10"
          >
            <Atras className="size-6" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold tracking-wider text-white/70 uppercase">Venta</p>
            <p className="truncate font-titulo text-xl leading-tight font-bold">{cliente?.nombre ?? 'Cliente'}</p>
          </div>
          <button
            type="button"
            onClick={cancelar}
            className="h-11 shrink-0 rounded-xl px-3 text-sm font-semibold active:bg-white/10"
          >
            Cancelar
          </button>
        </div>
      </header>

      <div className="flex-1 px-4 pt-4 pb-4">
        <Visor
          estado={escaner.estado}
          videoRef={escaner.videoRef}
          mensaje={escaner.mensaje}
          reintentar={escaner.reintentar}
          alCargarAMano={() => document.getElementById('serie-manual-venta')?.focus()}
        />

        <p className="mt-4 flex items-baseline gap-2">
          <span className="font-titulo text-[52px] leading-none font-bold tabular-nums">{n}</span>
          <span className="text-base text-tinta-2">{n === 1 ? 'cilindro' : 'cilindros'} para vender</span>
        </p>

        {aviso !== null && (
          <p
            role="status"
            className="mt-3 flex gap-2 rounded-2xl border border-vencer-borde bg-vencer-suave p-3 text-sm font-medium text-vencer"
          >
            <Alerta className="mt-px size-5 shrink-0" />
            <span>{aviso}</span>
          </p>
        )}

        {/* Para no escribir el mismo precio diez veces. */}
        <div className="mt-4 flex items-end gap-2">
          <label className="block min-w-0 flex-1">
            <span className="block text-sm font-medium text-tinta-2">Mismo precio para todos</span>
            <span className="relative mt-1.5 block">
              <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-base text-tinta-2">
                $
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={mismoPrecio}
                onChange={(e) => setMismoPrecio(e.target.value)}
                className="h-12 w-full rounded-[15px] border-[1.5px] border-linea-fuerte bg-white pr-4 pl-9 text-base focus:border-marca focus:outline-none"
              />
            </span>
          </label>
          <button
            type="button"
            disabled={mismoPrecio.trim() === '' || n === 0}
            onClick={() => setPrecios(Object.fromEntries(series.map((s) => [s, mismoPrecio])))}
            className="h-12 shrink-0 rounded-[15px] border-[1.5px] border-linea-fuerte bg-white px-4 text-base font-semibold active:bg-fondo disabled:text-tinta-3"
          >
            Aplicar
          </button>
        </div>

        {n > 0 && (
          <ul className="mt-3 divide-y divide-linea rounded-2xl border border-linea bg-white">
            {[...items].reverse().map((item) => (
              <li key={item.serie} className={`py-2.5 pr-1 pl-4 ${item.problema === null ? '' : 'bg-cargo-suave'}`}>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-[17px] font-bold">{item.serie}</span>
                    {item.kg !== null && (
                      <span className="block truncate text-sm text-tinta-2">
                        {nombreKilos(item.kg)}
                        {item.tipoGas !== null && ` · ${item.tipoGas}`}
                      </span>
                    )}
                  </span>
                  {item.problema === null && (
                    <span className="relative w-32 shrink-0">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base text-tinta-2">
                        $
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Precio de ${item.serie}`}
                        value={precios[item.serie] ?? ''}
                        onChange={(e) => setPrecios((ps) => ({ ...ps, [item.serie]: e.target.value }))}
                        className="h-11 w-full rounded-[12px] border-[1.5px] border-linea-fuerte bg-white pr-3 pl-7 text-base tabular-nums focus:border-marca focus:outline-none"
                      />
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setSeries((xs) => xs.filter((s) => s !== item.serie))}
                    aria-label={`Sacar ${item.serie} de la venta`}
                    className="flex size-11 shrink-0 items-center justify-center rounded-xl text-tinta-3 active:bg-fondo"
                  >
                    <Cruz className="size-5" />
                  </button>
                </div>
                {item.problema !== null && (
                  <span className="flex items-center gap-1 text-sm font-semibold text-cargo">
                    <Alerta className="size-3.5 shrink-0" trazo={2.6} />
                    {item.problema}. Sacalo para seguir.
                  </span>
                )}
                {item.nota !== null && <span className="block text-sm text-tinta-2">{item.nota}. Se perdona el cargo de este mes.</span>}
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (serieManual.trim() === '') return;
            const serie = serieTipeada(serieManual);
            if (serie === null) {
              setAviso('Eso no parece una serie de cilindro');
              return;
            }
            agregarSerie(serie);
            setSerieManual('');
          }}
          className="mt-4 flex gap-2"
        >
          <input
            id="serie-manual-venta"
            type="text"
            value={serieManual}
            onChange={(e) => setSerieManual(e.target.value)}
            placeholder="Cargar a mano, ej. 729026"
            autoCapitalize="characters"
            className="h-12 min-w-0 flex-1 rounded-[15px] border-[1.5px] border-linea-fuerte bg-white px-4 font-mono text-base placeholder:font-sans placeholder:text-tinta-3 focus:border-marca focus:outline-none"
          />
          <button
            type="submit"
            className="h-12 shrink-0 rounded-[15px] border-[1.5px] border-linea-fuerte bg-white px-4 text-base font-semibold active:bg-fondo"
          >
            Agregar
          </button>
        </form>
      </div>

      <div className="sticky bottom-0 border-t border-linea bg-fondo/95 px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] backdrop-blur">
        {error !== null && (
          <p role="alert" className="mb-3 rounded-xl border border-cargo-borde bg-cargo-suave p-3 text-sm text-cargo">
            {error}
          </p>
        )}
        {n > 0 && conProblema === 0 && sinPrecio > 0 && (
          <p className="mb-2 text-center text-sm text-tinta-2">
            {sinPrecio === 1 ? 'Falta el precio de 1 cilindro' : `Falta el precio de ${sinPrecio} cilindros`}
          </p>
        )}
        <button
          type="button"
          onClick={() => void confirmar()}
          disabled={!listo}
          className="h-[58px] w-full rounded-[15px] bg-tinta font-titulo text-[17px] font-bold text-white active:bg-marca-tinta disabled:bg-linea-fuerte disabled:text-tinta-2"
        >
          {grabando
            ? 'Registrando…'
            : n === 0
              ? 'Confirmar venta'
              : conProblema > 0
                ? 'Sacá los que no se pueden vender'
                : `Vender ${n === 1 ? '1 cilindro' : `${n} cilindros`} por ${formatearPesos(total)}`}
        </button>
      </div>
    </div>
  );
}

function ComprobanteVenta({
  venta,
  cliente,
  alTerminar,
}: {
  venta: VentaConfirmada;
  cliente: string;
  alTerminar(): void;
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="flex-1 px-4 pt-8 pb-4">
        <span className="flex size-14 items-center justify-center rounded-full bg-gracia text-white">
          <Tilde className="size-8" trazo={3} />
        </span>
        <h1 className="mt-4 font-titulo text-[29px] leading-tight font-bold">Venta registrada</h1>
        <p className="mt-1 text-base text-tinta-2">
          A {cliente} · {formatearFecha(venta.fecha)}
        </p>

        <ul className="mt-5 divide-y divide-linea rounded-2xl border border-linea bg-white">
          {venta.ventas.map((v) => (
            <li key={v.id} className="flex items-baseline justify-between gap-3 px-4 py-3">
              <span className="font-mono text-base font-bold">{v.serie}</span>
              <span className="text-base tabular-nums">{formatearPesos(v.precio)}</span>
            </li>
          ))}
          <li className="flex items-baseline justify-between gap-3 px-4 py-3">
            <span className="text-base font-bold">Total</span>
            <span className="text-base font-bold tabular-nums">{formatearPesos(venta.total)}</span>
          </li>
        </ul>

        {venta.ventas.some((v) => v.cerroArriendo) && (
          <p className="mt-3 text-sm text-tinta-2">
            Los que tenía arrendados cerraron su arriendo, sin cargo este mes.
          </p>
        )}
      </div>

      <div className="sticky bottom-0 border-t border-linea bg-fondo/95 px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={alTerminar}
          className="h-[58px] w-full rounded-[15px] bg-tinta font-titulo text-[17px] font-bold text-white active:bg-marca-tinta"
        >
          Listo
        </button>
      </div>
    </div>
  );
}
