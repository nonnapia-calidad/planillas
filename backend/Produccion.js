/**
 * Producción semanal (lunes a domingo), para ver e imprimir desde Administración. No se carga nada ahí: se calcula con
 *  - los litros por tambo de la R-001 (o de la R-002, si ese tambo no está en la R-001 de ese día);
 *  - las hormas por producto, las salidas de leche y el stock real de leche de "Producción general" (PG001);
 *  - los pesos de la lista "Kilos por horma" ("SARDO = 3.3").
 * Litros elaborados de un día = stock real con que arrancó + lo que entró − salidas − stock real que quedó.
 *   El stock que quedó se escribe al cierre de ese día o al empezar el siguiente. Si falta, ese día no se calcula (no se inventa).
 *   Las tinas se anotan solo como dato: los litros por tina varían.
 */

var PLANILLA_PRODUCCION = 'PG001';
var LISTA_KILOS = 'Kilos por horma';
var HOJA_SEMANAL = 'Produccion_semanal';
var DIAS_QUIETOS = 3; // días seguidos sin ningún movimiento en los que se da por hecho que el stock no cambió
var DIAS_SALIDA = 60; // una salida de leche se puede anotar hasta 60 días después

function accAdminProduccionSemanal_(p) {
  return produccionSemanal_(config_(), lunesDe_(p.fecha ? validarFecha_(p.fecha) : hoyClave_()));
}

/** Sobrantes que se escribían a mano en Producción semanal (ya no se cargan ahí): { 'aaaa-mm-dd' (lunes): { anterior, sobrante } } */
function semanasGuardadas_() {
  var sh = libro_().getSheetByName(HOJA_SEMANAL);
  var res = {};
  if (!sh || sh.getLastRow() < 2) return res;
  var mc = mapaColumnas_(sh);
  sh.getRange(2, 1, sh.getLastRow() - 1, mc.ancho).getValues().forEach(function (f) {
    var k = fechaClave_(f[mc.mapa['Semana (lunes)']]);
    if (k) res[k] = { anterior: f[mc.mapa['Sobrante anterior']], sobrante: f[mc.mapa['Sobrante']] };
  });
  return res;
}

function lunesDe_(clave) {
  return sumarDias_(clave, -((claveADate_(clave).getDay() + 6) % 7));
}

/** { 'sardo': 3.3 } según la lista "Kilos por horma" (acepta coma o punto). */
function kilosPorHorma_(cfg) {
  var kilos = {};
  (cfg.listas[LISTA_KILOS] || []).filter(function (i) { return i.activo; }).forEach(function (i) {
    var m = i.nombre.match(/^\s*(.+?)\s*=\s*(\d+(?:[.,]\d+)?)\s*(?:kg)?\s*$/i);
    if (m) kilos[m[1].toLowerCase()] = Number(m[2].replace(',', '.'));
  });
  return kilos;
}

/** Litros por tambo y día: { tambo: { fecha: litros } }. */
function litrosPorTambo_(cfg, desde, hasta) {
  var res = {};
  var de = function (id) { return cfg.planillas.filter(function (x) { return x.id === id; })[0]; };
  var sumar = function (tambo, clave, litros) {
    if (!tambo) return;
    var t = res[tambo] = res[tambo] || {};
    t[clave] = (t[clave] || 0) + (Number(litros) || 0);
  };
  var r1 = de('R001'), r2 = de('R002');
  if (r1) {
    var anulados = {};
    leerEntre_(r1.hoja, desde, hasta, r1, camposDe_(cfg, 'R001', 'fila')).forEach(function (f) { if (f.estado === 'Anulado') anulados[f.id] = true; });
    leerEntre_(r1.hoja + SUFIJO.detalle, desde, hasta, null, camposDe_(cfg, 'R001', 'detalle')).forEach(function (l) {
      if (l.estado !== 'Anulado' && !anulados[l.padre]) sumar(texto_(l.valores.tambo), l.clave, l.valores.litros);
    });
  }
  if (r2) {
    var deR1 = {};
    Object.keys(res).forEach(function (t) { Object.keys(res[t]).forEach(function (k) { deR1[t.toLowerCase() + '|' + k] = true; }); });
    leerEntre_(r2.hoja, desde, hasta, r2, camposDe_(cfg, 'R002', 'fila')).forEach(function (f) {
      if (f.estado !== 'Anulado' && Number(f.valores.litros) && !deR1[f.item.toLowerCase() + '|' + f.clave]) sumar(f.item, f.clave, f.valores.litros);
    });
  }
  return res;
}

/** Salidas de leche (ventas, rechazos, decomisos) por la fecha en que salió, aunque se haya anotado otro día. */
function salidasDeLeche_(cfg, desde, hasta) {
  var pl = cfg.planillas.filter(function (x) { return x.id === PLANILLA_PRODUCCION; })[0];
  if (!pl) return [];
  return leerEntre_(pl.hoja + SUFIJO.lista, sumarDias_(desde, -DIAS_SALIDA), sumarDias_(hasta, DIAS_SALIDA), null, camposDe_(cfg, pl.id, 'lista'))
    .filter(function (l) { return l.estado !== 'Anulado'; })
    .map(function (l) { return { fecha: fechaClave_(l.valores.fecha_salida) || l.clave, comprador: texto_(l.valores.comprador), litros: Number(l.valores.litros) || 0 }; })
    .filter(function (s) { return s.fecha >= desde && s.fecha <= hasta; })
    .sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0; });
}

/** La salida puede ser de hoy o de días anteriores (hasta DIAS_SALIDA), nunca del futuro. */
function revisarFechasSalida_(lineas) {
  var hoy = hoyClave_();
  lineas.forEach(function (l) {
    var f = fechaClave_(l.limpio.fecha_salida);
    if (!f || (l.anterior && fechaClave_(l.anterior.valores.fecha_salida) === f)) return;
    if (f > hoy) throw errorUsuario_('Salidas de leche: la fecha ' + fechaCortaTexto_(f) + ' todavía no llegó.');
    if (f < sumarDias_(hoy, -DIAS_SALIDA)) throw errorUsuario_('Salidas de leche: la fecha ' + fechaCortaTexto_(f) + ' es de hace más de ' + DIAS_SALIDA + ' días. Revisala.');
  });
}

function encabezadosProduccion_(cfg, desde, hasta) {
  var pl = cfg.planillas.filter(function (x) { return x.id === PLANILLA_PRODUCCION; })[0];
  return pl ? leerEntre_(pl.hoja + '_Encabezado', desde, hasta, null, camposDe_(cfg, pl.id, 'encabezado')) : [];
}

/** Filas de "Producción general" (hormas por producto), sin las anuladas. */
function filasProduccion_(cfg, desde, hasta) {
  var pl = cfg.planillas.filter(function (x) { return x.id === PLANILLA_PRODUCCION; })[0];
  return pl ? leerEntre_(pl.hoja, desde, hasta, pl, camposDe_(cfg, pl.id, 'fila')).filter(function (f) { return f.estado !== 'Anulado'; }) : [];
}

/**
 * Leche de cada día: { dias: { fecha: { inicial, entro, salio, medido, elaborado, final, pideInicio } }, leche, salidas }.
 * medido = stock real que quedó ese día: el escrito al cierre o, si no, el escrito al empezar el día siguiente.
 * Un día pasado sin ningún movimiento (ej. un feriado) deja el stock como estaba, hasta DIAS_QUIETOS seguidos. Lo que no se sabe queda en null.
 */
function stockDeLeche_(cfg, desde, hasta) {
  var hoy = hoyClave_(), cierres = {}, alEmpezar = {}, tinas = {}, hormas = {};
  encabezadosProduccion_(cfg, '2000-01-01', sumarDias_(hasta, 1)).forEach(function (e) {
    if (e.estado === 'Anulado') return;
    tinas[e.clave] = Number(e.valores.tinas) || 0;
    if (typeof e.valores.stock_medido === 'number') cierres[e.clave] = e.valores.stock_medido;
    if (typeof e.valores.stock_inicio === 'number') alEmpezar[sumarDias_(e.clave, -1)] = e.valores.stock_inicio;
  });
  var guardadas = semanasGuardadas_();
  var completar = function (k, v) { if (v !== '' && v !== undefined && cierres[k] === undefined) cierres[k] = Number(v); };
  Object.keys(guardadas).forEach(function (l) { completar(sumarDias_(l, 6), guardadas[l].sobrante); });
  var alCierre = {}; // los que ya no hace falta pedir al otro día
  Object.keys(cierres).forEach(function (k) { alCierre[k] = true; });
  Object.keys(alEmpezar).forEach(function (k) { completar(k, alEmpezar[k]); });
  Object.keys(guardadas).forEach(function (l) { completar(sumarDias_(l, -1), guardadas[l].anterior); });

  var previo = Object.keys(cierres).filter(function (k) { return k < desde; }).sort().pop();
  var arranque = previo ? sumarDias_(previo, 1) : desde;
  var leche = litrosPorTambo_(cfg, arranque, hasta), salidas = salidasDeLeche_(cfg, arranque, hasta);
  filasProduccion_(cfg, arranque, hasta).forEach(function (f) { hormas[f.clave] = (hormas[f.clave] || 0) + (Number(f.valores.hormas) || 0); });
  var stock = previo ? cierres[previo] : null, dias = {}, quietos = 0;
  for (var k = arranque; k <= hasta; k = sumarDias_(k, 1)) {
    var d = { inicial: stock, entro: 0, salio: 0, medido: cierres[k] === undefined ? null : cierres[k], elaborado: null, final: null, pideInicio: !alCierre[sumarDias_(k, -1)] };
    Object.keys(leche).forEach(function (t) { d.entro += leche[t][k] || 0; });
    salidas.forEach(function (s) { if (s.fecha === k) d.salio += s.litros; });
    var quieto = k < hoy && !d.entro && !d.salio && !tinas[k] && !hormas[k];
    quietos = quieto && d.medido === null ? quietos + 1 : 0;
    if (d.medido !== null) {
      d.final = d.medido;
      if (stock !== null) d.elaborado = stock + d.entro - d.salio - d.medido;
    } else if (quieto && stock !== null && quietos <= DIAS_QUIETOS) {
      d.final = stock;
      d.elaborado = 0;
    }
    stock = d.final;
    if (k >= desde) dias[k] = d;
  }
  return { dias: dias, leche: leche, salidas: salidas };
}

/** Lo de un día para mostrar en "Producción general": leche por tambo (automática), kilos, litros elaborados y rendimiento. */
function resumenDelDia_(cfg, clave, filas, stock) {
  stock = stock || stockDeLeche_(cfg, clave, clave);
  var litros = stock.leche;
  var orden = (cfg.listas['Tambos'] || []).map(function (x) { return x.nombre; });
  var tambos = Object.keys(litros).map(function (t) { return { nombre: t, litros: litros[t][clave] || 0 }; }).filter(function (t) { return t.litros; });
  tambos.sort(function (a, b) { return lugarEn_(a.nombre, orden) - lugarEn_(b.nombre, orden) || a.nombre.localeCompare(b.nombre, 'es'); });
  var kilos = kilosPorHorma_(cfg);
  var kg = filas.reduce(function (s, f) { return f.estado === 'Anulado' ? s : s + (Number(f.valores.hormas) || 0) * (kilos[f.item.toLowerCase()] || 0); }, 0);
  var elaborados = stock.dias[clave].elaborado;
  return { stock: stock.dias[clave], tambos: tambos, leche: tambos.reduce(function (s, t) { return s + t.litros; }, 0), kilos: kg, litros: elaborados, rinde: rinde_(kg, elaborados) };
}

/** Kilos por litro, o null si falta alguno de los dos. */
function rinde_(kilos, litros) { return kilos && litros > 0 ? kilos / litros : null; }

function lugarEn_(n, lista) { var x = lista.indexOf(n); return x < 0 ? 9999 : x; }

function produccionSemanal_(cfg, lunes) {
  var dias = [];
  for (var i = 0; i < 7; i++) dias.push(sumarDias_(lunes, i));
  var domingo = dias[6];
  var porDia = function (mapa) { return dias.map(function (k) { return (mapa || {})[k] || 0; }); };
  var total = function (arr) { return arr.reduce(function (a, b) { return a + b; }, 0); };
  var sumaDias = function (filas) { return dias.map(function (k, j) { return filas.reduce(function (a, f) { return a + f.dias[j]; }, 0); }); };

  // Leche
  var litros = litrosPorTambo_(cfg, lunes, domingo);
  var orden = (cfg.listas['Tambos'] || []).map(function (x) { return x.nombre; });
  var tambos = Object.keys(litros).map(function (t) { return { nombre: t, dias: porDia(litros[t]) }; }).filter(function (t) { return total(t.dias); });
  var lugar = lugarEn_;
  tambos.sort(function (a, b) { return lugar(a.nombre, orden) - lugar(b.nombre, orden) || a.nombre.localeCompare(b.nombre, 'es'); });
  var lechePorDia = sumaDias(tambos);
  var diasConLeche = lechePorDia.filter(Boolean).length;
  tambos.forEach(function (t) { t.total = total(t.dias); t.promedio = diasConLeche ? t.total / diasConLeche : 0; });
  var entrada = total(lechePorDia);

  // Producción
  var hormas = {}, tinas = {}, ventas = salidasDeLeche_(cfg, lunes, domingo);
  filasProduccion_(cfg, lunes, domingo).forEach(function (f) { (hormas[f.item] = hormas[f.item] || {})[f.clave] = Number(f.valores.hormas) || 0; });
  encabezadosProduccion_(cfg, lunes, domingo).forEach(function (e) { if (e.estado !== 'Anulado') tinas[e.clave] = Number(e.valores.tinas) || 0; });
  var kilos = kilosPorHorma_(cfg), sinPeso = [];
  var ordenProd = (cfg.listas['Productos'] || []).map(function (x) { return x.nombre; });
  var productos = Object.keys(hormas).map(function (n) {
    var d = porDia(hormas[n]), peso = kilos[n.toLowerCase()], t = total(d);
    if (peso === undefined && t) sinPeso.push(n);
    return { nombre: n, dias: d, total: t, peso: peso === undefined ? null : peso, kilos: t * (peso || 0) };
  }).filter(function (x) { return x.total; });
  productos.sort(function (a, b) { return lugar(a.nombre, ordenProd) - lugar(b.nombre, ordenProd); });

  var kilosDia = dias.map(function (k, j) { return productos.reduce(function (a, x) { return a + x.dias[j] * (x.peso || 0); }, 0); });
  var kilosTotal = total(kilosDia);

  // Leche elaborada: por día y de toda la semana (del stock con que arrancó el lunes al que quedó el domingo)
  var hoy = hoyClave_(), stock = stockDeLeche_(cfg, lunes, domingo).dias;
  var anterior = stock[lunes].inicial, sobrante = stock[domingo].final;
  var vendido = ventas.reduce(function (a, v) { return a + v.litros; }, 0);
  var elaborados = anterior !== null && sobrante !== null ? anterior + entrada - vendido - sobrante : null;
  return {
    desde: lunes, hasta: domingo, hoy: hoy, dias: dias,
    tambos: tambos, lechePorDia: lechePorDia, entrada: entrada, diasConLeche: diasConLeche,
    productos: productos, hormasPorDia: sumaDias(productos), hormasTotal: productos.reduce(function (a, x) { return a + x.total; }, 0),
    kilosPorDia: kilosDia, kilosTotal: kilosTotal, sinPeso: sinPeso, tinasPorDia: porDia(tinas),
    stock: dias.map(function (k) { return k > hoy ? null : stock[k]; }),
    rindePorDia: dias.map(function (k, j) { return rinde_(kilosDia[j], stock[k].elaborado); }),
    ventas: ventas, vendido: vendido, anterior: anterior, sobrante: sobrante,
    elaborados: elaborados, rinde: rinde_(kilosTotal, elaborados)
  };
}
