/**
 * RELOJ DE TINA (R-008): las etapas de la elaboración, en orden, con sus minutos ideales y el mínimo y máximo aceptables.
 * Las carga el administrador en Administración → Reloj de tina (hoja "Config_Reloj"): unas generales y, si hace falta,
 * otras propias para un queso. Cada etapa es una hora con botón de la planilla: al agregar una etapa se crea su columna.
 * Los minutos de una etapa se cuentan desde la última marcada antes que ella (una que "no siempre va" se puede saltear).
 */

var PLANILLA_RELOJ = 'R008';
var CAMPO_QUESO_RELOJ = 'tipo_queso';
var HOJA_RELOJ = 'Config_Reloj';
var CAB_RELOJ = ['Queso', 'ID campo', 'Etapa', 'Orden', 'Minutos ideales', 'Mínimo', 'Máximo', 'No siempre va'];

/** [{ queso: '' (todos) o el nombre, etapas: [{ id, nombre, ideal, min, max, opcional }] }]; primero el general. */
function leerReloj_(campos) {
  if (!libro_().getSheetByName(HOJA_RELOJ)) return [];
  var porId = {}, relojes = [];
  campos.forEach(function (c) { if (c.planilla === PLANILLA_RELOJ && c.activo && c.horaBoton) porId[c.id] = c; });
  leerTabla_(HOJA_RELOJ).forEach(function (f) {
    var campo = porId[texto_(f['ID campo'])], queso = texto_(f['Queso']);
    if (!campo) return; // la columna se dio de baja desde Campos
    var r = relojes.filter(function (x) { return x.queso === queso; })[0];
    if (!r) relojes.push(r = { queso: queso, etapas: [] });
    r.etapas.push({
      id: campo.id, nombre: campo.etiqueta, orden: Number(f['Orden']) || 999, ideal: numeroONull_(f['Minutos ideales']) || 0,
      min: numeroONull_(f['Mínimo']), max: numeroONull_(f['Máximo']), opcional: esSi_(f['No siempre va'])
    });
  });
  relojes.forEach(function (r) { r.etapas.sort(function (a, b) { return a.orden - b.orden; }); });
  return relojes.sort(function (a, b) { return a.queso === '' ? -1 : b.queso === '' ? 1 : a.queso.localeCompare(b.queso, 'es'); });
}

/** Cada campo que es una etapa sabe cuál es su reloj (así los rangos y los avisos lo usan solos). */
function conectarReloj_(cfg) {
  cfg.campos.forEach(function (c) { if (c.planilla === PLANILLA_RELOJ && cfg.reloj.length) c.reloj = cfg.reloj; });
  return cfg;
}

/** ¿Ese campo es una etapa del reloj? (sus tiempos se cargan en Reloj de tina, no en Campos) */
function esEtapaReloj_(cfg, planilla, id) {
  return planilla === PLANILLA_RELOJ && cfg.reloj.some(function (r) { return r.etapas.some(function (e) { return e.id === id; }); });
}

/** Las etapas para ese queso: las propias o, si no tiene, las generales. */
function etapasDe_(reloj, queso) {
  queso = texto_(queso).toLowerCase();
  var r = reloj.filter(function (x) { return x.queso && x.queso.toLowerCase() === queso; })[0] || reloj.filter(function (x) { return !x.queso; })[0];
  return r ? r.etapas : [];
}

/** El campo con el tiempo que le toca en esa fila: desde qué hora se cuenta y entre qué minutos tiene que estar. */
function conReloj_(c, valores, reloj) {
  reloj = reloj || c.reloj;
  if (c.tipo !== 'hora' || !reloj || !reloj.some(function (r) { return r.etapas.some(function (e) { return e.id === c.id; }); })) return c;
  var x = {};
  Object.keys(c).forEach(function (k) { x[k] = c[k]; });
  x.reloj = null; x.medirDesde = ''; x.min = null; x.max = null; x.avisaRango = false;
  var etapas = etapasDe_(reloj, valores[CAMPO_QUESO_RELOJ]);
  var i = etapas.map(function (e) { return e.id; }).indexOf(c.id), falta = false;
  for (var j = i - 1; j >= 0; j--) {
    if (comparable_(valores[etapas[j].id]) !== '') { x.medirDesde = etapas[j].id; break; }
    if (!etapas[j].opcional) falta = true; // se olvidaron de marcar una: los minutos no se pueden comparar
  }
  if (x.medirDesde && !falta) {
    x.min = etapas[i].min; x.max = etapas[i].max;
    x.avisaRango = x.min !== null || x.max !== null;
  }
  return x;
}

/* ---------- Administración ---------- */

/** Guarda las etapas de un reloj (p.queso vacío = para todos). Sin etapas, quita ese reloj. */
function accAdminGuardarReloj_(p) {
  borrarCache_();
  var cfg = config_();
  if (!cfg.planillas.some(function (x) { return x.id === PLANILLA_RELOJ; })) throw errorUsuario_('No está la planilla de producción (' + PLANILLA_RELOJ + ').');
  var queso = texto_(p.queso).replace(/\s+/g, ' ');
  var antes = cfg.reloj;
  if (queso && !antes.some(function (r) { return !r.queso; })) throw errorUsuario_('Cargá primero las etapas para todos los quesos.');
  var igual = antes.filter(function (r) { return r.queso.toLowerCase() === queso.toLowerCase(); })[0];
  if (igual) queso = igual.queso;
  var etapas = revisarEtapas_(Array.isArray(p.etapas) ? p.etapas : []);
  if (!etapas.length && !queso && antes.length > 1) throw errorUsuario_('Hay quesos con tiempos propios: quitalos primero.');

  // Primero se revisa todo; recién después se escribe.
  var sh = hoja_(HOJAS.CAMPOS), mc = asegurarColumnas_(sh, CABECERAS[HOJAS.CAMPOS]);
  var campos = leerTabla_(HOJAS.CAMPOS).filter(function (f) { return texto_(f['ID planilla']) === PLANILLA_RELOJ; });
  var ids = campos.map(function (f) { return texto_(f['ID campo']); });
  var reservados = ['id', 'fecha'].concat(COLS_AUDITORIA.map(function (x) { return x.toLowerCase(); }));
  etapas.forEach(function (e) {
    if (reservados.indexOf(e.nombre.toLowerCase()) >= 0) throw errorUsuario_('"' + e.nombre + '" es un nombre reservado de la app. Elegí otro.');
    var mismoNombre = campos.filter(function (f) { return texto_(f['Etiqueta']).toLowerCase() === e.nombre.toLowerCase(); })[0];
    e.campo = e.id ? campos.filter(function (f) { return texto_(f['ID campo']) === e.id; })[0] : mismoNombre;
    if (e.id && !e.campo) throw errorUsuario_('No se encontró la etapa "' + e.nombre + '". Recargá la página.');
    if (mismoNombre && mismoNombre !== e.campo) throw errorUsuario_('La planilla ya tiene un campo llamado "' + e.nombre + '". Poné otro nombre.');
    if (e.campo && (texto_(e.campo['Tipo']).toLowerCase() !== 'hora' || nivelCampo_(e.campo['Nivel']) !== 'fila')) {
      throw errorUsuario_('La planilla ya tiene un campo llamado "' + e.nombre + '" que no es una hora. Poné otro nombre, por ejemplo "Hora de ' + e.nombre.toLowerCase() + '".');
    }
  });

  var pl = cfg.planillas.filter(function (x) { return x.id === PLANILLA_RELOJ; })[0];
  etapas.forEach(function (e) {
    var datos = { 'Etiqueta': e.nombre, 'Hora con botón': 'SÍ', 'Obligatorio': 'NO', 'Activo': 'SÍ' };
    if (!e.campo) {
      e.id = idUnico_(slug_(e.nombre) || 'etapa', ids);
      ids.push(e.id);
      Object.assign(datos, { 'ID planilla': PLANILLA_RELOJ, 'ID campo': e.id, 'Tipo': 'hora', 'Nivel': 'Fila', 'Orden': 900, 'Suma total': 'NO', 'Firma posterior': 'NO' });
      agregarFila_(sh, mc, datos);
      return;
    }
    e.id = texto_(e.campo['ID campo']);
    renombrarColumna_(pl.hoja, texto_(e.campo['Etiqueta']), e.nombre);
    if (Object.keys(datos).some(function (k) { return texto_(e.campo[k]) !== datos[k]; })) escribirCampos_(sh, mc, e.campo._fila, datos);
  });

  var nuevo = antes.filter(function (r) { return r !== igual; });
  if (etapas.length) nuevo.push({ queso: queso, etapas: etapas });
  nuevo.sort(function (a, b) { return a.queso === '' ? -1 : b.queso === '' ? 1 : a.queso.localeCompare(b.queso, 'es'); });
  escribirReloj_(nuevo);

  // Una etapa que ya no está en ningún reloj deja de pedirse (lo cargado se conserva).
  var enUso = ordenDeEtapas_(nuevo);
  ordenDeEtapas_(antes).forEach(function (id) {
    if (enUso.indexOf(id) >= 0) return;
    var f = campos.filter(function (x) { return texto_(x['ID campo']) === id; })[0];
    if (f) escribirCampos_(sh, mc, f._fila, { 'Activo': 'NO' });
  });
  if (enUso.length) ordenarColumnasReloj_(enUso);
  borrarCache_();
  return accAdminConfig_();
}

function revisarEtapas_(etapas) {
  var vistos = {};
  var entero = function (v, que, nombre) {
    v = texto_(v);
    if (v === '') return null;
    if (!/^\d{1,4}$/.test(v)) throw errorUsuario_('"' + nombre + '": ' + que + ' tiene que ser un número entero de minutos.');
    return Number(v);
  };
  var limpias = etapas.map(function (e, i) {
    var nombre = texto_(e.nombre).replace(/\s+/g, ' ');
    if (!nombre) throw errorUsuario_('Falta el nombre de la etapa ' + (i + 1) + '.');
    if (nombre.length > 60) throw errorUsuario_('El nombre "' + nombre + '" es muy largo.');
    if (vistos[nombre.toLowerCase()]) throw errorUsuario_('La etapa "' + nombre + '" está repetida.');
    vistos[nombre.toLowerCase()] = true;
    var r = { id: texto_(e.id), nombre: nombre, ideal: 0, min: null, max: null, opcional: false };
    if (!i) return r; // la primera arranca el reloj
    r.ideal = entero(e.ideal, 'el tiempo ideal', nombre);
    if (!r.ideal) throw errorUsuario_('"' + nombre + '": faltan los minutos ideales.');
    r.min = entero(e.min, 'el mínimo', nombre); r.max = entero(e.max, 'el máximo', nombre);
    if (r.min !== null && r.min > r.ideal) throw errorUsuario_('"' + nombre + '": el mínimo no puede ser mayor que el ideal.');
    if (r.max !== null && r.max < r.ideal) throw errorUsuario_('"' + nombre + '": el máximo no puede ser menor que el ideal.');
    r.opcional = !!e.opcional && i < etapas.length - 1; // la última frena el reloj: va siempre
    return r;
  });
  if (limpias.length === 1) throw errorUsuario_('Hacen falta al menos dos etapas: la que arranca el reloj y la que lo frena.');
  return limpias;
}

function escribirReloj_(relojes) {
  var sh = libro_().getSheetByName(HOJA_RELOJ) || libro_().insertSheet(HOJA_RELOJ);
  var filas = [CAB_RELOJ];
  relojes.forEach(function (r) {
    r.etapas.forEach(function (e, i) {
      filas.push([r.queso, e.id, e.nombre, i + 1, e.ideal, e.min, e.max, e.opcional ? 'SÍ' : 'NO'].map(function (v) { return v === null ? '' : String(v); }));
    });
  });
  while (filas.length < sh.getLastRow()) filas.push(CAB_RELOJ.map(function () { return ''; }));
  sh.getRange(1, 1, filas.length, CAB_RELOJ.length).setNumberFormat('@').setValues(filas);
  sh.getRange(1, 1, 1, CAB_RELOJ.length).setFontWeight('bold');
}

/** Todas las etapas en orden: las generales y, después de la que va antes, las que tiene solo algún queso. */
function ordenDeEtapas_(relojes) {
  var orden = [];
  relojes.forEach(function (r) {
    r.etapas.forEach(function (e, i) {
      if (orden.indexOf(e.id) < 0) orden.splice(i ? orden.indexOf(r.etapas[i - 1].id) + 1 : 0, 0, e.id);
    });
  });
  return orden;
}

/** En la planilla, las columnas de las etapas van juntas y en el orden del reloj, donde estaba la primera hora. */
function ordenarColumnasReloj_(etapas) {
  var todos = leerTabla_(HOJAS.CAMPOS).filter(function (f) { return texto_(f['ID planilla']) === PLANILLA_RELOJ; })
    .sort(function (a, b) { return (Number(a['Orden']) || 999) - (Number(b['Orden']) || 999); }).map(function (f) { return texto_(f['ID campo']); });
  var es = function (id) { return etapas.indexOf(id) >= 0; };
  var lugar = todos.map(es).indexOf(true);
  var orden = todos.slice(0, lugar).concat(etapas, todos.slice(lugar).filter(function (id) { return !es(id); }));
  if (orden.join('|') === todos.join('|')) return;
  ordenarFilas_(HOJAS.CAMPOS, orden, function (f) { return texto_(f['ID planilla']) === PLANILLA_RELOJ ? texto_(f['ID campo']) : null; });
}

/** Si se corrige el nombre de un queso en Listas, sus tiempos propios lo siguen. */
function renombrarQuesoReloj_(viejo, nuevo) {
  if (!viejo || viejo === nuevo || !libro_().getSheetByName(HOJA_RELOJ)) return;
  var sh = hoja_(HOJA_RELOJ), mc = mapaColumnas_(sh);
  leerTabla_(HOJA_RELOJ).forEach(function (f) {
    if (texto_(f['Queso']).toLowerCase() === viejo.toLowerCase()) escribirCampos_(sh, mc, f._fila, { 'Queso': nuevo });
  });
}

/** La lista de la que sale el tipo de queso de la planilla, y sus quesos. */
function cfgListaDeQuesos_() {
  var c = config_().campos.filter(function (x) { return x.planilla === PLANILLA_RELOJ && x.id === CAMPO_QUESO_RELOJ; })[0];
  return c && c.tipo === 'lista' ? c.lista : '';
}

function quesosReloj_(cfg) {
  return (cfg.listas[cfgListaDeQuesos_()] || []).filter(function (i) { return i.activo; }).map(function (i) { return i.nombre; });
}
