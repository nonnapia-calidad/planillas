/**
 * Producción semanal (lunes a domingo), para ver e imprimir desde Administración. No se carga: se calcula con
 *  - los litros por tambo de la R-001 (o de la R-002, si ese tambo no está en la R-001 de ese día);
 *  - las hormas por producto, las tinas y las ventas de leche de "Producción general" (PG001);
 *  - los pesos de la lista "Kilos por horma" ("SARDO = 3.3") y "LITROS POR TINA = 3000" de esa misma lista.
 * Lo único que se escribe es la leche sobrante al cierre de la semana (hoja "Produccion_semanal").
 *   Litros elaborados = sobrante anterior + leche que entró − ventas − sobrante.
 * Litros elaborados de un día = tinas × litros por tina, salvo que se haya escrito el total real (tinas de otra medida).
 * Stock de leche de cada día = stock del día anterior + lo que entró − salidas − litros elaborados.
 *   Si ese día se midió el stock real (o se cargó el sobrante de la semana), al otro día se arranca de ese número.
 */

var PLANILLA_PRODUCCION = 'PG001';
var LISTA_KILOS = 'Kilos por horma';
var HOJA_SEMANAL = 'Produccion_semanal';
var DIAS_SALIDA = 60; // una salida de leche se puede anotar hasta 60 días después
// Rendimiento por tipo (como en la hoja "c/picado" del Excel). Lo que no es de ninguno de estos es queso duro.
// El tipo sale del nombre del producto; los litros de cada tipo se escriben una vez por semana.
var TIPOS_RINDE = [
  { id: 'picado', nombre: 'Muzzarella c/ picado', es: /^MUZZA.*PICADO/i },
  { id: 'muzzarella', nombre: 'Muzzarella', es: /^MUZZA/i },
  { id: 'campo', nombre: 'Queso de campo', es: /^QUESO DE CAMPO/i },
  { id: 'lisos', nombre: 'Lisos cazuela', es: /^LISO CAZUELA/i }
];
var CAB_SEMANAL = ['Semana (lunes)', 'Sobrante anterior', 'Sobrante', 'Cargado por', 'Cargado el']
  .concat(TIPOS_RINDE.map(function (t) { return 'Litros ' + t.nombre; }));

function accAdminProduccionSemanal_(p) {
  return produccionSemanal_(config_(), lunesDe_(p.fecha ? validarFecha_(p.fecha) : hoyClave_()));
}

/** Guarda la leche sobrante de la semana (y la anterior, solo si no hay una semana previa cargada). */
function accAdminGuardarSobrante_(p, ses) {
  var lunes = lunesDe_(validarFecha_(p.semana));
  var leer = function (v, nombre) {
    var s = texto_(v);
    if (s === '') return '';
    var n = leerNumero_(s, 0);
    if (n === null || n < 0) throw errorUsuario_('"' + nombre + '" tiene que ser un número entero de litros.');
    return n;
  };
  var candado = LockService.getScriptLock();
  if (!candado.tryLock(30000)) throw errorUsuario_('Hay otra persona guardando. Probá de nuevo en unos segundos.');
  try {
    var libro = libro_();
    var sh = libro.getSheetByName(HOJA_SEMANAL);
    if (!sh) {
      sh = libro.insertSheet(HOJA_SEMANAL);
      sh.getRange(1, 1, 1, CAB_SEMANAL.length).setValues([CAB_SEMANAL]).setFontWeight('bold').setBackground('#DDF1FB');
      sh.setFrozenRows(1);
    }
    var mc = asegurarColumnas_(sh, CAB_SEMANAL);
    var previas = semanasGuardadas_();
    var antes = previas[lunes] || { anterior: '', sobrante: '' };
    var hayAnterior = sobranteDe_(config_(), previas, sumarDias_(lunes, -7)) !== '';
    var nuevo = { anterior: hayAnterior ? antes.anterior : leer(p.anterior, 'Sobrante anterior'), sobrante: leer(p.sobrante, 'Sobrante') };
    var ahora = new Date();
    var fila = antes.fila || sh.getLastRow() + 1;
    var valores = antes.fila ? sh.getRange(fila, 1, 1, mc.ancho).getValues()[0] : new Array(mc.ancho).fill('');
    valores[mc.mapa['Semana (lunes)']] = claveADate_(lunes);
    valores[mc.mapa['Sobrante anterior']] = nuevo.anterior;
    valores[mc.mapa['Sobrante']] = nuevo.sobrante;
    var cambiosTipo = TIPOS_RINDE.map(function (t) {
      var col = 'Litros ' + t.nombre, previo = valores[mc.mapa[col]];
      valores[mc.mapa[col]] = leer((p.litrosTipo || {})[t.id], col);
      return [col, previo, valores[mc.mapa[col]]];
    });
    valores[mc.mapa['Cargado por']] = ses.nombre;
    valores[mc.mapa['Cargado el']] = ahora;
    sh.getRange(fila, 1, 1, mc.ancho).setValues([valores]);
    [['Sobrante anterior', antes.anterior, nuevo.anterior], ['Sobrante', antes.sobrante, nuevo.sobrante]].concat(cambiosTipo).forEach(function (c) {
      if (String(c[1]) === String(c[2])) return;
      hoja_(HOJAS.HISTORIAL).appendRow([ahora, ses.nombre + ' (' + ses.email + ')', 'Producción semanal', '',
        c[0] + ' – semana del ' + fechaCortaTexto_(lunes), c[1], c[2], '']);
    });
    SpreadsheetApp.flush();
  } finally {
    candado.releaseLock();
  }
  return produccionSemanal_(config_(), lunes);
}

/** { 'aaaa-mm-dd' (lunes): { fila, anterior, sobrante } } */
function semanasGuardadas_() {
  var sh = libro_().getSheetByName(HOJA_SEMANAL);
  var res = {};
  if (!sh || sh.getLastRow() < 2) return res;
  var mc = mapaColumnas_(sh);
  sh.getRange(2, 1, sh.getLastRow() - 1, mc.ancho).getValues().forEach(function (f, i) {
    var k = fechaClave_(f[mc.mapa['Semana (lunes)']]);
    if (!k) return;
    res[k] = { fila: i + 2, anterior: f[mc.mapa['Sobrante anterior']], sobrante: f[mc.mapa['Sobrante']], tipos: {} };
    TIPOS_RINDE.forEach(function (t) { var j = mc.mapa['Litros ' + t.nombre]; res[k].tipos[t.id] = j === undefined ? '' : f[j]; });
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

/** Litros elaborados de un día: el total escrito o, si está vacío, tinas × litros por tina. */
function litrosElaborados_(valores, litrosTina) {
  return typeof valores.litros_reales === 'number' ? valores.litros_reales : (Number(valores.tinas) || 0) * litrosTina;
}

/** Stock real medido por día, según "Producción general": { fecha: litros }. */
function stockMedido_(encabezados) {
  var res = {};
  encabezados.forEach(function (e) { if (e.estado !== 'Anulado' && typeof e.valores.stock_medido === 'number') res[e.clave] = e.valores.stock_medido; });
  return res;
}

function encabezadosProduccion_(cfg, desde, hasta) {
  var pl = cfg.planillas.filter(function (x) { return x.id === PLANILLA_PRODUCCION; })[0];
  return pl ? leerEntre_(pl.hoja + '_Encabezado', desde, hasta, null, camposDe_(cfg, pl.id, 'encabezado')) : [];
}

/** Sobrante al cierre de una semana: el escrito en Producción semanal o, si no, el stock real medido ese domingo. '' si no hay. */
function sobranteDe_(cfg, guardadas, lunes) {
  var escrito = (guardadas[lunes] || {}).sobrante;
  if (escrito !== undefined && escrito !== '') return escrito;
  var domingo = sumarDias_(lunes, 6), medido = stockMedido_(encabezadosProduccion_(cfg, domingo, domingo))[domingo];
  return medido === undefined ? '' : medido;
}

/**
 * Stock de leche de cada día: { dias: { fecha: { inicial, entro, salio, elaborado, calculado, medido, final } }, leche, salidas }.
 * Arranca del último cierre conocido (medido o sobrante de la semana). Si no hay ninguno, el stock queda en null.
 */
function stockDeLeche_(cfg, desde, hasta) {
  var enc = encabezadosProduccion_(cfg, '2000-01-01', hasta);
  var litrosTina = kilosPorHorma_(cfg)['litros por tina'] || 3000;
  var elaborado = {}, cierres = stockMedido_(enc), guardadas = semanasGuardadas_();
  enc.forEach(function (e) { if (e.estado !== 'Anulado') elaborado[e.clave] = litrosElaborados_(e.valores, litrosTina); });
  Object.keys(guardadas).forEach(function (l) {
    if (guardadas[l].sobrante !== '') cierres[sumarDias_(l, 6)] = Number(guardadas[l].sobrante);
  });
  Object.keys(guardadas).forEach(function (l) {
    var k = sumarDias_(l, -1);
    if (guardadas[l].anterior !== '' && cierres[k] === undefined) cierres[k] = Number(guardadas[l].anterior);
  });
  var previo = Object.keys(cierres).filter(function (k) { return k < desde; }).sort().pop();
  var arranque = previo ? sumarDias_(previo, 1) : desde;
  var leche = litrosPorTambo_(cfg, arranque, hasta), salidas = salidasDeLeche_(cfg, arranque, hasta);
  var stock = previo ? cierres[previo] : null, dias = {};
  for (var k = arranque; k <= hasta; k = sumarDias_(k, 1)) {
    var d = { inicial: stock, entro: 0, salio: 0, elaborado: elaborado[k] || 0, calculado: null, medido: cierres[k] === undefined ? null : cierres[k] };
    Object.keys(leche).forEach(function (t) { d.entro += leche[t][k] || 0; });
    salidas.forEach(function (s) { if (s.fecha === k) d.salio += s.litros; });
    if (stock !== null) d.calculado = stock + d.entro - d.salio - d.elaborado;
    stock = d.final = d.medido !== null ? d.medido : d.calculado;
    if (k >= desde) dias[k] = d;
  }
  return { dias: dias, leche: leche, salidas: salidas };
}

/** Lo de un día para mostrar en "Producción general": leche por tambo (automática), kilos, litros elaborados y rendimiento. */
function resumenDelDia_(cfg, clave, filas, encabezado, stock) {
  stock = stock || stockDeLeche_(cfg, clave, clave);
  var litros = stock.leche;
  var orden = (cfg.listas['Tambos'] || []).map(function (x) { return x.nombre; });
  var tambos = Object.keys(litros).map(function (t) { return { nombre: t, litros: litros[t][clave] || 0 }; }).filter(function (t) { return t.litros; });
  tambos.sort(function (a, b) { return lugarEn_(a.nombre, orden) - lugarEn_(b.nombre, orden) || a.nombre.localeCompare(b.nombre, 'es'); });
  var kilos = kilosPorHorma_(cfg);
  var kg = filas.reduce(function (s, f) { return f.estado === 'Anulado' ? s : s + (Number(f.valores.hormas) || 0) * (kilos[f.item.toLowerCase()] || 0); }, 0);
  var elaborados = encabezado ? litrosElaborados_(encabezado.valores, kilos['litros por tina'] || 3000) : 0;
  return { stock: stock.dias[clave], tambos: tambos, leche: tambos.reduce(function (s, t) { return s + t.litros; }, 0), kilos: kg, litros: elaborados, rinde: kg && elaborados ? kg / elaborados : null };
}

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
  var pl = cfg.planillas.filter(function (x) { return x.id === PLANILLA_PRODUCCION; })[0];
  var kilos = kilosPorHorma_(cfg), litrosTina = kilos['litros por tina'] || 3000;
  var hormas = {}, tinas = {}, elaboradoDia = {}, ventas = salidasDeLeche_(cfg, lunes, domingo);
  if (pl) {
    leerEntre_(pl.hoja, lunes, domingo, pl, camposDe_(cfg, pl.id, 'fila')).forEach(function (f) {
      if (f.estado === 'Anulado') return;
      (hormas[f.item] = hormas[f.item] || {})[f.clave] = Number(f.valores.hormas) || 0;
    });
    leerEntre_(pl.hoja + '_Encabezado', lunes, domingo, null, camposDe_(cfg, pl.id, 'encabezado')).forEach(function (e) {
      if (e.estado === 'Anulado') return;
      tinas[e.clave] = Number(e.valores.tinas) || 0;
      elaboradoDia[e.clave] = litrosElaborados_(e.valores, litrosTina);
    });
  }
  var sinPeso = [];
  var ordenProd = (cfg.listas['Productos'] || []).map(function (x) { return x.nombre; });
  var productos = Object.keys(hormas).map(function (n) {
    var d = porDia(hormas[n]), peso = kilos[n.toLowerCase()], t = total(d);
    if (peso === undefined && t) sinPeso.push(n);
    return { nombre: n, dias: d, total: t, peso: peso === undefined ? null : peso, kilos: t * (peso || 0) };
  }).filter(function (x) { return x.total; });
  productos.sort(function (a, b) { return lugar(a.nombre, ordenProd) - lugar(b.nombre, ordenProd); });

  var kilosDia = dias.map(function (k, j) { return productos.reduce(function (a, x) { return a + x.dias[j] * (x.peso || 0); }, 0); });
  var tinasDia = porDia(tinas);
  var litrosDia = porDia(elaboradoDia);

  // Balance de leche
  var guardadas = semanasGuardadas_();
  var esta = guardadas[lunes] || { anterior: '', sobrante: '' };
  var trae = sobranteDe_(cfg, guardadas, sumarDias_(lunes, -7));
  var automatico = trae !== '';
  var sobrante = sobranteDe_(cfg, guardadas, lunes);
  var hoy = hoyClave_(), stock = stockDeLeche_(cfg, lunes, domingo).dias;
  var anterior = automatico ? trae : esta.anterior;
  var vendido = ventas.reduce(function (a, v) { return a + v.litros; }, 0);
  var completo = anterior !== '' && sobrante !== '';
  var elaborados = completo ? Number(anterior) + entrada - vendido - Number(sobrante) : null;
  var kilosTotal = total(kilosDia);

  // Rendimiento por tipo; duro = todo lo demás
  var hormasTotal = productos.reduce(function (a, x) { return a + x.total; }, 0);
  var duro = { id: 'duro', nombre: 'Duro', litros: elaborados, hormas: hormasTotal, kilos: kilosTotal };
  var tipos = TIPOS_RINDE.map(function (t) { return { id: t.id, nombre: t.nombre, hormas: 0, kilos: 0 }; });
  productos.forEach(function (x) {
    for (var i = 0; i < TIPOS_RINDE.length; i++) if (TIPOS_RINDE[i].es.test(x.nombre)) { tipos[i].hormas += x.total; tipos[i].kilos += x.kilos; return; }
  });
  tipos.forEach(function (t) {
    var escrito = (esta.tipos || {})[t.id];
    t.litros = escrito === undefined || escrito === '' ? null : Number(escrito);
    t.falta = t.litros === null && t.hormas > 0;
    duro.hormas -= t.hormas; duro.kilos -= t.kilos;
    // si falta un tipo que se produjo, no se puede saber cuántos litros fueron de duro
    if (t.falta) duro.litros = null;
    if (duro.litros !== null) duro.litros -= t.litros || 0;
  });
  [duro].concat(tipos).forEach(function (t) { t.rinde = t.litros > 0 && t.kilos ? t.kilos / t.litros : null; });
  return {
    desde: lunes, hasta: domingo, hoy: hoyClave_(), dias: dias,
    tambos: tambos, lechePorDia: lechePorDia, entrada: entrada,
    productos: productos, hormasPorDia: sumaDias(productos), hormasTotal: hormasTotal,
    kilosPorDia: kilosDia, kilosTotal: kilosTotal, sinPeso: sinPeso,
    tinasPorDia: tinasDia, litrosTina: litrosTina, litrosPorDia: litrosDia,
    rindePorDia: kilosDia.map(function (k, j) { return k && litrosDia[j] ? k / litrosDia[j] : null; }),
    tipos: [duro].concat(tipos), diasConLeche: diasConLeche,
    ventas: ventas, vendido: vendido,
    anterior: anterior, anteriorAutomatico: automatico, sobrante: esta.sobrante,
    sobranteMedido: esta.sobrante === '' ? sobrante : '',
    stock: dias.map(function (k) { return k > hoy ? null : stock[k]; }),
    elaborados: elaborados, rinde: elaborados > 0 ? kilosTotal / elaborados : null
  };
}
