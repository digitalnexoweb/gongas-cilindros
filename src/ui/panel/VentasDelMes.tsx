import { formatearFecha, formatearPesos } from '../../dominio/arriendo';
import { csvDeVentas, nombreArchivoVentasCSV, nombreDelMes, type VentasDelMes as Ventas } from '../../dominio/resumen';
import { nombreKilos } from '../../dominio/tipos';
import { descargarTexto } from '../descargar';

/** Lo que se vendió en el mes: cuántos, por cuánto, a quién. Solo el administrador. */
export function VentasDelMes({ ventas, alAbrir }: { ventas: Ventas; alAbrir(cilindroId: string): void }) {
  const { mes, filas, total } = ventas;

  return (
    <section className="mt-6">
      <h2 className="mx-4 mb-2 text-xs font-bold tracking-wider text-tinta-2 uppercase">
        Ventas de {nombreDelMes(mes)}
      </h2>

      {filas.length === 0 ? (
        <p className="mx-4 text-sm text-tinta-2">En {nombreDelMes(mes)} no se vendió ningún cilindro.</p>
      ) : (
        <>
          <ul className="divide-y divide-linea border-y border-linea bg-white">
            {filas.map(({ venta, cilindro, cliente }) => (
              <li key={venta.id}>
                <button
                  type="button"
                  onClick={() => alAbrir(cilindro.id)}
                  className="block w-full px-4 py-3.5 text-left active:bg-fondo"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-base font-semibold">{cliente.nombre}</span>
                    {venta.precio !== null && (
                      <span className="shrink-0 text-base font-semibold tabular-nums">{formatearPesos(venta.precio)}</span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-sm text-tinta-2">
                    <span className="font-mono">{cilindro.serie}</span> · {nombreKilos(cilindro.kg)} · {cilindro.tipoGas}{' '}
                    · {formatearFecha(venta.fecha)}
                  </p>
                </button>
              </li>
            ))}
          </ul>

          <div className="flex items-baseline justify-between gap-4 border-b border-linea bg-white px-4 py-4">
            <span className="text-base font-semibold">
              {filas.length === 1 ? '1 cilindro vendido' : `${filas.length} cilindros vendidos`}
            </span>
            {total !== null && <span className="text-xl font-bold tabular-nums">{formatearPesos(total)}</span>}
          </div>

          {total !== null && (
            <div className="px-4 pt-4">
              <button
                type="button"
                onClick={() => descargarTexto(nombreArchivoVentasCSV(mes), csvDeVentas({ ...ventas, total }))}
                className="h-13 w-full rounded-[15px] border-2 border-tinta py-3 text-base font-semibold active:bg-fondo"
              >
                Exportar ventas a CSV
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
