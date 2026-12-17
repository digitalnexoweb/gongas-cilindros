import { describe, expect, it } from 'vitest';

import { armarEstado, type Filas } from '../datos/filas';
import { evaluarVenta } from '../ui/escaneo/venta';
import { conteoDeHoy, stockPorGasYPeso } from '../ui/panel/panel';
import { filtrarCilindros } from '../ui/pantallas/filtroCilindros';
import { calcularArriendo, type FechaISO } from './arriendo';
import {
  comprasDe,
  estaEnStock,
  sePuedeBorrarCilindro,
  sePuedeBorrarCliente,
  sePuedeDeshacer,
  ubicacionDe,
  ventaVigenteDe,
  ventasDelCilindro,
  vistaCilindros,
} from './consultas';
import { csvDeVentas, diasFacturablesEnMes, resumenDelMes, ventasDelMes } from './resumen';
import type { Cilindro, EstadoApp, Venta } from './tipos';

/**
 * Las ventas (migración 0020), del lado de la app. Hoy es el 17/12/2026 y
 * todas las tarifas son de $ 300 por mes: $ 10 por día.
 *
 * - V1: entregado al taller el 01/09, cobra desde el 01/11. El taller lo compró
 *   el 10/12: se cobra noviembre entero y se perdona diciembre.
 * - V2: estaba en stock; lo compró la armada el 05/12.
 * - V3: se vendió y se deshizo la venta. Está en stock.
 * - S: en stock.
 * - T: en el taller, sin vender.
 */

const HOY: FechaISO = '2026-12-17';

function cilindro(id: string, kg = 7, tipoGas = 'CO2'): Cilindro {
  return { id, serie: id, tipoGas, kg, tarifaMensual: 300, activo: true };
}

function venta(id: string, cilindroId: string, clienteId: string, fecha: FechaISO, precio: number | null, extra: Partial<Venta> = {}): Venta {
  return {
    id,
    cilindroId,
    clienteId,
    fecha,
    loteId: `lote-${id}`,
    operador: 'Joaquín',
    creadoEn: `${fecha}T15:00:00+00:00`,
    precio,
    arriendoId: null,
    ...extra,
  };
}

function estado(precios = true): EstadoApp {
  const p = (n: number) => (precios ? n : null);
  return {
    version: 1,
    operador: 'Joaquín',
    clientes: [
      { id: 'taller', nombre: 'Taller', tipo: 'empresa', documento: '1', telefono: '' },
      { id: 'armada', nombre: 'Armada', tipo: 'empresa', documento: '2', telefono: '' },
    ],
    cilindros: [cilindro('V1'), cilindro('V2', 4, 'Acetileno'), cilindro('V3'), cilindro('S'), cilindro('T')],
    arriendos: [
      {
        id: 'arr-V1',
        cilindroId: 'V1',
        clienteId: 'taller',
        fechaEntrega: '2026-09-01',
        fechaDevolucion: '2026-12-10',
        abiertoPor: 'm-V1',
        perdonadoDesde: '2026-12-01',
      },
      { id: 'arr-T', cilindroId: 'T', clienteId: 'taller', fechaEntrega: '2026-12-01', fechaDevolucion: null },
    ],
    movimientos: [
      { id: 'm-V1', tipo: 'entrega', cilindroId: 'V1', clienteId: 'taller', fecha: '2026-09-01', loteId: 'l1', operador: 'Ana' },
      { id: 'm-T', tipo: 'entrega', cilindroId: 'T', clienteId: 'taller', fecha: '2026-12-01', loteId: 'l2', operador: 'Ana' },
    ],
    ventas: [
      venta('v3', 'V3', 'armada', '2026-12-02', p(999), {
        deshecha: { operador: 'Joaquín', creadoEn: '2026-12-02T16:00:00+00:00' },
      }),
      venta('v2', 'V2', 'armada', '2026-12-05', p(2000)),
      venta('v1', 'V1', 'taller', '2026-12-10', p(3500), { arriendoId: 'arr-V1' }),
    ],
  };
}

describe('el perdón del mes de la venta', () => {
  it('se cobra hasta el último día del mes anterior a la venta', () => {
    const calculo = calcularArriendo(estado().arriendos[0]!, 300, HOY);
    // Del 01/09 al 10/12 son 100 días; se cobran los de noviembre: 30.
    expect(calculo.dias).toBe(100);
    expect(calculo.diasFacturables).toBe(30);
    expect(calculo.importe).toBe(300);
  });

  it('sin el perdón, el mismo arriendo daría 40 días', () => {
    const { perdonadoDesde: _p, ...sinPerdon } = estado().arriendos[0]!;
    expect(calcularArriendo(sinPerdon, 300, HOY).importe).toBe(400);
  });

  it('vendido antes del día 61, no hay nada que cobrar', () => {
    const arriendo = { fechaEntrega: '2026-11-20', fechaDevolucion: '2026-12-15', perdonadoDesde: '2026-12-01' };
    expect(calcularArriendo(arriendo, 300, HOY).importe).toBe(0);
  });

  it('una entrega dentro del mes de la venta tampoco cobra', () => {
    const arriendo = { fechaEntrega: '2026-12-03', fechaDevolucion: '2026-12-15', perdonadoDesde: '2026-12-01' };
    const calculo = calcularArriendo(arriendo, 300, HOY);
    expect(calculo.dias).toBe(12);
    expect(calculo.diasFacturables).toBe(0);
  });

  it('el resumen: noviembre queda como estaba, diciembre en cero', () => {
    const arriendo = estado().arriendos[0]!;
    expect(diasFacturablesEnMes(arriendo, '2026-11', HOY)).toBe(30);
    expect(diasFacturablesEnMes(arriendo, '2026-12', HOY)).toBe(0);

    expect(resumenDelMes(estado(), '2026-11', HOY)?.total).toBe(300);
    expect(resumenDelMes(estado(), '2026-12', HOY)?.filas).toEqual([]);
  });
});

describe('dónde está un vendido', () => {
  it('se deduce de la venta vigente', () => {
    const e = estado();
    expect(ubicacionDe(e, 'V1')).toMatchObject({ lugar: 'vendido', cliente: { nombre: 'Taller' } });
    expect(ubicacionDe(e, 'V2')).toMatchObject({ lugar: 'vendido', cliente: { nombre: 'Armada' } });
    expect(estaEnStock(e, 'V2')).toBe(false);
  });

  it('una venta deshecha no cuenta: vuelve a estar en stock', () => {
    const e = estado();
    expect(ventaVigenteDe(e, 'V3')).toBeNull();
    expect(ubicacionDe(e, 'V3')).toEqual({ lugar: 'stock' });
    expect(estaEnStock(e, 'V3')).toBe(true);
    // En su historial, la venta deshecha sigue estando.
    expect(ventasDelCilindro(e, 'V3').map((v) => v.id)).toEqual(['v3']);
  });

  it('las compras de un cliente, sin las deshechas', () => {
    expect(comprasDe(estado(), 'armada').map((v) => v.id)).toEqual(['v2']);
  });

  it('no se borra ni se deshace su entrega', () => {
    const e = estado();
    expect(sePuedeBorrarCilindro(e, 'V2')).toMatch(/vendido/);
    expect(sePuedeBorrarCliente(e, 'armada')).toMatch(/Compró/);
    expect(sePuedeDeshacer(e, 'm-V1')).toMatch(/deshacer la venta/);
  });
});

describe('los vendidos no son stock', () => {
  it('no cuentan en Hoy ni en el stock por gas y peso', () => {
    const vistas = vistaCilindros(estado(), HOY);
    const conteo = conteoDeHoy(vistas);
    expect(conteo.total).toBe(3);
    expect(conteo.stock).toBe(2);
    expect(stockPorGasYPeso(vistas)).toEqual([{ gas: 'CO2', kg: 7, enStock: 2, enClientes: 1 }]);
  });

  it('en Cilindros solo aparecen con su filtro', () => {
    const vistas = vistaCilindros(estado(), HOY);
    const filtro = { gas: null, kg: null, texto: '' };
    const series = (estado: Parameters<typeof filtrarCilindros>[1]['estado']) =>
      filtrarCilindros(vistas, { ...filtro, estado }).map((v) => v.cilindro.serie);

    expect(series('todos')).toEqual(['V3', 'S', 'T']);
    expect(series('stock')).toEqual(['V3', 'S']);
    expect(series('vendido')).toEqual(['V1', 'V2']);
  });
});

describe('ventasDelMes', () => {
  it('las vigentes del mes, por fecha, con el total', () => {
    const ventas = ventasDelMes(estado(), '2026-12');
    expect(ventas.filas.map((f) => f.venta.id)).toEqual(['v2', 'v1']);
    expect(ventas.filas.map((f) => f.cliente.nombre)).toEqual(['Armada', 'Taller']);
    expect(ventas.total).toBe(5500);
  });

  it('otro mes, vacío', () => {
    expect(ventasDelMes(estado(), '2026-11')).toEqual({ mes: '2026-11', filas: [], total: 0 });
  });

  it('sin precios, el total es null y no cero', () => {
    expect(ventasDelMes(estado(false), '2026-12').total).toBeNull();
  });

  it('el CSV, con punto y coma y la fecha a la uruguaya', () => {
    const ventas = ventasDelMes(estado(), '2026-12');
    expect(csvDeVentas({ ...ventas, total: 5500 }).split('\r\n')).toEqual([
      'Fecha;Serie;Peso;Gas;Cliente;Precio',
      '05/12/2026;V2;4 kg;Acetileno;Armada;2000',
      '10/12/2026;V1;7 kg;CO2;Taller;3500',
      'TOTAL;;;;;5500',
    ]);
  });
});

describe('evaluarVenta', () => {
  it('en stock: se puede', () => {
    expect(evaluarVenta(estado(), 'S', 'armada')).toMatchObject({ problema: null, nota: null });
  });

  it('en el mismo cliente: se puede, y avisa que cierra el arriendo', () => {
    expect(evaluarVenta(estado(), 'T', 'taller')).toMatchObject({ problema: null, nota: expect.stringMatching(/arriendo/) });
  });

  it('en otro cliente, ya vendido, dado de baja o desconocido: no', () => {
    const e = estado();
    expect(evaluarVenta(e, 'T', 'armada').problema).toMatch(/Está en Taller/);
    expect(evaluarVenta(e, 'V2', 'armada').problema).toMatch(/Ya está vendido a Armada/);
    expect(evaluarVenta({ ...e, cilindros: [{ ...cilindro('S'), activo: false }] }, 'S', 'armada').problema).toMatch(
      /dado de baja/,
    );
    expect(evaluarVenta(e, 'NO', 'armada').problema).toMatch(/no está en el sistema/i);
  });
});

describe('armarEstado con ventas', () => {
  const filas: Filas = {
    clientes: [{ id: 'k', nombre: 'ANCAP', tipo: 'empresa', documento: '1', telefono: '' }],
    cilindros: [{ id: 'c', serie: 'C', tipo_gas: 'CO2', kg: 7, activo: true }],
    tarifas: [],
    arriendos: [
      {
        id: 'a',
        cilindro_id: 'c',
        cliente_id: 'k',
        fecha_entrega: '2026-09-01',
        fecha_devolucion: '2026-12-10',
        perdonado_desde: '2026-12-01',
      },
    ],
    movimientos: [],
    ventas: [
      {
        id: 'v',
        cilindro_id: 'c',
        cliente_id: 'k',
        fecha: '2026-12-10',
        lote_id: 'l',
        operador: 'Joaquín',
        creado_en: '2026-12-10T15:00:00+00:00',
        arriendo_id: 'a',
        deshecha_operador: null,
        deshecha_en: null,
      },
    ],
    preciosVenta: [{ venta_id: 'v', precio: '3500.00' }],
  };

  it('pasa la venta, el precio y el perdón al dominio', () => {
    const e = armarEstado(filas, 'Joaquín');
    expect(e.arriendos[0]?.perdonadoDesde).toBe('2026-12-01');
    expect(e.ventas).toEqual([
      {
        id: 'v',
        cilindroId: 'c',
        clienteId: 'k',
        fecha: '2026-12-10',
        loteId: 'l',
        operador: 'Joaquín',
        creadoEn: '2026-12-10T15:00:00+00:00',
        precio: 3500,
        arriendoId: 'a',
      },
    ]);
  });

  it('sin la fila de precio, el precio es null: el empleado no lo ve', () => {
    const e = armarEstado({ ...filas, preciosVenta: [] }, 'Ana');
    expect(e.ventas?.[0]?.precio).toBeNull();
  });

  it('una venta deshecha queda marcada', () => {
    const e = armarEstado(
      {
        ...filas,
        ventas: filas.ventas?.map((v) => ({ ...v, deshecha_operador: 'Joaquín', deshecha_en: '2026-12-11T10:00:00+00:00' })),
      },
      'Joaquín',
    );
    expect(e.ventas?.[0]?.deshecha).toEqual({ operador: 'Joaquín', creadoEn: '2026-12-11T10:00:00+00:00' });
  });
});
