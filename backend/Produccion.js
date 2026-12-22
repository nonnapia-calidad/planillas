/**
 * Producción semanal (lunes a domingo), para ver e imprimir desde Administración. No se carga: se calcula con
 *  - los litros por tambo de la R-001 (o de la R-002, si ese tambo no está en la R-001 de ese día);
 *  - las hormas por producto, las tinas y las ventas de leche de "Producción general" (PG001);
 *  - los pesos de la lista "Kilos por horma" ("SARDO = 3.3") y "LITROS POR TINA = 3000" de esa misma lista.
 * Lo único que se escribe es la leche sobrante al cierre de la semana (hoja "Produccion_semanal").
 *   Litros elaborados = sobrante anterior + leche que entró − ventas − sobrante.
 */

var PLANILLA_PRODUCCION = 'PG001';
var LISTA_KILOS = 'Kilos por horma';
var HOJA_SEMANAL = 'Produccion_semanal';
// Rendimiento por tipo (como en la hoja "c/picado" del Excel). Lo que no es de ninguno de estos es queso duro.
// El tipo sale del nombre del producto; los litros, de las tinas de cada tipo (se pueden corregir en la semana).
var TIPOS_RINDE = [
  { id: 'picado', nombre: 'Muzzarella c/ picado', campo: 'tinas_picado', es: /^MUZZA.*PICADO/i },
  { id: 'muzzarella', nombre: 'Muzzarella', campo: 'tinas_muzzarella', es: /^MUZZA/i },
  { id: 'campo', nombre: 'Queso de campo', campo: 'tinas_campo', es: /^QUESO DE CAMPO/i },
  { id: 'lisos', nombre: 'Lisos cazuela', campo: 'tinas_lisos', es: /^LISO CAZUELA/i }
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
    var trae = (previas[sumarDias_(lunes, -7)] || {}).sobrante;
    var hayAnterior = trae !== undefined && trae !== '';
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

/** Lo de un día para mostrar en "Producción general": leche por tambo (automática), kilos, litros elaborados y rendimiento. */
function resumenDelDia_(cfg, clave, filas, encabezado, leche) {
  var litros = leche || litrosPorTambo_(cfg, clave, clave);
  var orden = (cfg.listas['Tambos'] || []).map(function (x) { return x.nombre; });
  var tambos = Object.keys(litros).map(function (t) { return { nombre: t, litros: litros[t][clave] || 0 }; }).filter(function (t) { return t.litros; });
  tambos.sort(function (a, b) { return lugarEn_(a.nombre, orden) - lugarEn_(b.nombre, orden) || a.nombre.localeCompare(b.nombre, 'es'); });
  var kilos = kilosPorHorma_(cfg);
  var kg = filas.reduce(function (s, f) { return f.estado === 'Anulado' ? s : s + (Number(f.valores.hormas) || 0) * (kilos[f.item.toLowerCase()] || 0); }, 0);
  var elaborados = (encabezado ? Number(encabezado.valores.tinas) || 0 : 0) * (kilos['litros por tina'] || 3000);
  return { tambos: tambos, leche: tambos.reduce(function (s, t) { return s + t.litros; }, 0), kilos: kg, litros: elaborados, rinde: kg && elaborados ? kg / elaborados : null };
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
  var hormas = {}, tinas = {}, ventas = [], tinasTipo = {};
  if (pl) {
    leerEntre_(pl.hoja, lunes, domingo, pl, camposDe_(cfg, pl.id, 'fila')).forEach(function (f) {
      if (f.estado === 'Anulado') return;
      (hormas[f.item] = hormas[f.item] || {})[f.clave] = Number(f.valores.hormas) || 0;
    });
    leerEntre_(pl.hoja + '_Encabezado', lunes, domingo, null, camposDe_(cfg, pl.id, 'encabezado')).forEach(function (e) {
      if (e.estado === 'Anulado') return;
      tinas[e.clave] = Number(e.valores.tinas) || 0;
      TIPOS_RINDE.forEach(function (t) { tinasTipo[t.id] = (tinasTipo[t.id] || 0) + (Number(e.valores[t.campo]) || 0); });
    });
    leerEntre_(pl.hoja + SUFIJO.lista, lunes, domingo, null, camposDe_(cfg, pl.id, 'lista')).forEach(function (l) {
      if (l.estado !== 'Anulado') ventas.push({ fecha: l.clave, comprador: texto_(l.valores.comprador), litros: Number(l.valores.litros) || 0 });
    });
  }
  var kilos = kilosPorHorma_(cfg), sinPeso = [];
  var ordenProd = (cfg.listas['Productos'] || []).map(function (x) { return x.nombre; });
  var productos = Object.keys(hormas).map(function (n) {
    var d = porDia(hormas[n]), peso = kilos[n.toLowerCase()], t = total(d);
    if (peso === undefined && t) sinPeso.push(n);
    return { nombre: n, dias: d, total: t, peso: peso === undefined ? null : peso, kilos: t * (peso || 0) };
  }).filter(function (x) { return x.total; });
  productos.sort(function (a, b) { return lugar(a.nombre, ordenProd) - lugar(b.nombre, ordenProd); });

  var litrosTina = kilos['litros por tina'] || 3000;
  var kilosDia = dias.map(function (k, j) { return productos.reduce(function (a, x) { return a + x.dias[j] * (x.peso || 0); }, 0); });
  var tinasDia = porDia(tinas);
  var litrosDia = tinasDia.map(function (t) { return t * litrosTina; });

  // Balance de leche
  var guardadas = semanasGuardadas_();
  var esta = guardadas[lunes] || { anterior: '', sobrante: '' };
  var trae = (guardadas[sumarDias_(lunes, -7)] || {}).sobrante;
  var automatico = trae !== undefined && trae !== '';
  var anterior = automatico ? trae : esta.anterior;
  var vendido = ventas.reduce(function (a, v) { return a + v.litros; }, 0);
  var completo = anterior !== '' && esta.sobrante !== '';
  var elaborados = completo ? Number(anterior) + entrada - vendido - Number(esta.sobrante) : null;
  var kilosTotal = total(kilosDia);

  // Rendimiento por tipo; duro = todo lo demás
  var hormasTotal = productos.reduce(function (a, x) { return a + x.total; }, 0);
  var duro = { id: 'duro', nombre: 'Duro', tinas: total(tinasDia), litros: elaborados, hormas: hormasTotal, kilos: kilosTotal };
  var tipos = TIPOS_RINDE.map(function (t) { return { id: t.id, nombre: t.nombre, tinas: tinasTipo[t.id] || 0, hormas: 0, kilos: 0 }; });
  productos.forEach(function (x) {
    for (var i = 0; i < TIPOS_RINDE.length; i++) if (TIPOS_RINDE[i].es.test(x.nombre)) { tipos[i].hormas += x.total; tipos[i].kilos += x.kilos; return; }
  });
  tipos.forEach(function (t) {
    var corregido = (esta.tipos || {})[t.id];
    t.automatico = t.tinas * litrosTina;
    t.corregido = corregido === undefined ? '' : corregido;
    t.litros = t.corregido === '' ? t.automatico : Number(t.corregido);
    duro.tinas -= t.tinas; duro.hormas -= t.hormas; duro.kilos -= t.kilos;
    if (duro.litros !== null) duro.litros -= t.litros;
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
    elaborados: elaborados, rinde: elaborados > 0 ? kilosTotal / elaborados : null
  };
}
