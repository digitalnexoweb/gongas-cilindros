/**
 * Las reglas de `vender` (migración 0020), para mostrarlas antes de confirmar.
 * La base las vuelve a aplicar al grabar: esto solo evita el viaje de ida y
 * vuelta para enterarse de que un cilindro no se puede vender.
 */

import { cilindroPorSerie, ubicacionDe } from '../../dominio/consultas';
import type { EstadoApp } from '../../dominio/tipos';

export type ItemVenta = {
  serie: string;
  kg: number | null;
  tipoGas: string | null;
  /** Por qué no se puede vender. Con alguno así, no se puede confirmar. */
  problema: string | null;
  /** Algo para saber, que no impide vender. */
  nota: string | null;
};

export function evaluarVenta(estado: EstadoApp, serie: string, clienteId: string): ItemVenta {
  const cilindro = cilindroPorSerie(estado, serie);
  if (cilindro === null) return { serie, kg: null, tipoGas: null, problema: 'No está en el sistema', nota: null };

  const base = { serie, kg: cilindro.kg, tipoGas: cilindro.tipoGas };
  const ubicacion = ubicacionDe(estado, cilindro.id);

  if (ubicacion.lugar === 'vendido') {
    const a = ubicacion.cliente?.nombre;
    return { ...base, problema: a === undefined ? 'Ya está vendido' : `Ya está vendido a ${a}`, nota: null };
  }
  if (!cilindro.activo) return { ...base, problema: 'Está dado de baja', nota: null };

  if (ubicacion.lugar === 'cliente') {
    return ubicacion.cliente.id === clienteId
      ? { ...base, problema: null, nota: 'Lo tenía arrendado: el arriendo se cierra' }
      : { ...base, problema: `Está en ${ubicacion.cliente.nombre}: primero hay que recibirlo`, nota: null };
  }

  return { ...base, problema: null, nota: null };
}
