/**
 * Acceso al Google Sheet: nombres de hojas, lectura de tablas y caché de la configuración.
 */
var HOJAS = {
  PLANILLAS: 'Config_Planillas',
  CAMPOS: 'Config_Campos',
  LISTAS: 'Listas',
  USUARIOS: 'Usuarios',
  DISPOSITIVOS: 'Dispositivos',
  HISTORIAL: 'Historial',
  REAPERTURAS: 'Reaperturas'
};

var CABECERAS = {
  Config_Planillas: ['ID', 'Código', 'Nombre', 'Sector', 'Forma', 'Lista base', 'Etiqueta ítem',
    'Hoja de registros', 'Revisión', 'FR', 'FV', 'Elaboró', 'Revisó', 'Aprobó', 'Estado', 'Orden',
    'Edición compartida', 'Nombre del detalle', 'Nombre de la lista', 'Imprimir como ficha', 'Firmas al imprimir', 'Grupo', 'Pestaña', 'Vista', 'Completar después'],
  Config_Campos: ['ID planilla', 'ID campo', 'Etiqueta', 'Tipo', 'Lista o valores', 'Obligatorio',
    'Suma total', 'Mínimo', 'Máximo', 'Decimales', 'Alerta si', 'Valor inicial', 'Nivel', 'Orden', 'Activo',
    'Mostrar si', 'Firma posterior', 'Viene de', 'Sección', 'Varios', 'Hora con botón', 'Avisar fuera de rango', 'Medir desde', 'Completar después'],
  Listas: ['Lista', 'ID', 'Nombre', 'Activo', 'Orden'],
  Usuarios: ['ID', 'Nombre', 'Rol', 'Email', 'Activo', 'PIN (protegido)', 'Creado el', 'Modificado el', 'Sectores', 'Justifica desvíos'],
  Dispositivos: ['Email', 'Sector', 'Descripción', 'Activo', 'Creado el'],
  Historial: ['Fecha y hora', 'Usuario', 'Planilla', 'ID registro', 'Campo', 'Valor anterior', 'Valor nuevo', 'Motivo'],
  Reaperturas: ['ID planilla', 'Planilla', 'Fecha', 'Reabierto por', 'Reabierto el', 'Motivo']
};

// Columnas automáticas que llevan todas las hojas de registros, al final.
var COLS_AUDITORIA = ['Creado por', 'Creado el', 'Modificado por', 'Modificado el', 'Cargado desde', 'Estado'];

var TIPOS_OPCIONES = {
  si_no: ['Sí', 'No'],
  cumple: ['Cumple', 'No cumple'],
  neg_pos: ['Negativo', 'Positivo']
};

function libro_() {
  if (libro_.abierto) return libro_.abierto;
  var id = PropertiesService.getScriptProperties().getProperty('ID_SHEET');
  if (!id) throw errorUsuario_('La app todavía no está instalada: falta ejecutar "instalar".');
  libro_.abierto = SpreadsheetApp.openById(id);
  return libro_.abierto;
}

function hoja_(nombre) {
  var h = libro_().getSheetByName(nombre);
  if (!h) throw new Error('No existe la hoja "' + nombre + '" en el Google Sheet.');
  return h;
}

/** Lee una hoja con encabezados y devuelve una lista de objetos { encabezado: valor }. */
function leerTabla_(nombre) {
  var valores = hoja_(nombre).getDataRange().getValues();
  var cab = valores[0].map(function (c) { return texto_(c); });
  var filas = [];
  for (var i = 1; i < valores.length; i++) {
    var fila = valores[i];
    var vacia = fila.every(function (v) { return v === '' || v === null; });
    if (vacia) continue;
    var o = { _fila: i + 1 };
    cab.forEach(function (c, j) { if (c) o[c] = fila[j]; });
    filas.push(o);
  }
  return filas;
}

function texto_(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Utilities.formatDate(v, zona_(), 'dd/MM/yyyy');
  return String(v).trim();
}

function esSi_(v) {
  if (v === true) return true;
  var s = texto_(v).toUpperCase();
  return ['SÍ', 'SI', 'S', 'TRUE', 'VERDADERO', 'X', 'ACTIVA', 'ACTIVO'].indexOf(s) >= 0;
}

/**
 * "Obligatorio" puede decir "Uno de: <grupo>" (por ej. "Uno de: análisis"):
 * en cada fila hay que completar al menos uno de los campos que tienen el mismo grupo.
 * Devuelve el nombre del grupo en minúscula, o '' si no es de grupo.
 */
function grupoObligatorio_(v) {
  var m = /^\s*uno\s+de\s*:?\s*(.+?)\s*$/i.exec(texto_(v));
  return m ? m[1].toLowerCase() : '';
}

/**
 * "Mostrar si" de un campo: "<ID de otro campo> = <valor>" (ej. "liofilizado = Sí").
 * El campo solo se completa (y solo es obligatorio) cuando el otro campo tiene ese valor.
 */
function condicion_(v) {
  var m = /^\s*([^=]+?)\s*=\s*(.+?)\s*$/.exec(texto_(v));
  return m ? { campo: m[1], valor: m[2] } : null;
}

/**
 * Dónde va un campo:
 *  - fila: en cada fila de la planilla.
 *  - encabezado: una vez por día (ej. Observaciones).
 *  - detalle: en una lista dentro de cada fila (ej. R-001, los tambos que trae cada camión).
 *  - lista: en una lista del día, aparte de las filas (ej. R-008, los insumos del día).
 */
function nivelCampo_(v) {
  var n = texto_(v).toLowerCase();
  return n === 'encabezado' || n === 'detalle' || n === 'lista' ? n : 'fila';
}

function numeroONull_(v) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(String(v).replace(',', '.'));
  return isNaN(n) ? null : n;
}

/* ---------- Fechas ---------- */

function zona_() { return Session.getScriptTimeZone(); }

function hoyClave_() { return Utilities.formatDate(new Date(), zona_(), 'yyyy-MM-dd'); }

/** Convierte un valor de celda o texto a 'aaaa-mm-dd' (o '' si no es una fecha). */
function fechaClave_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, zona_(), 'yyyy-MM-dd');
  var s = texto_(v);
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return s;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}

function claveADate_(clave) {
  var p = clave.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function momentoTexto_(v) {
  return v instanceof Date ? Utilities.formatDate(v, zona_(), 'dd/MM/yyyy HH:mm') : texto_(v);
}

/* ---------- Configuración (con caché) ---------- */

function config_() {
  var cache = CacheService.getScriptCache();
  var guardado = leerCacheGrande_(cache, 'config');
  if (guardado) return conectarReloj_(JSON.parse(guardado));
  cambiosPasteurizador_();

  var planillas = leerTabla_(HOJAS.PLANILLAS).map(function (p) {
    return {
      id: texto_(p['ID']), codigo: texto_(p['Código']), nombre: texto_(p['Nombre']),
      sector: texto_(p['Sector']), forma: texto_(p['Forma']), listaBase: texto_(p['Lista base']),
      etiquetaItem: texto_(p['Etiqueta ítem']) || 'Ítem', hoja: texto_(p['Hoja de registros']),
      revision: texto_(p['Revisión']), fr: texto_(p['FR']), fv: texto_(p['FV']),
      elaboro: texto_(p['Elaboró']), reviso: texto_(p['Revisó']), aprobo: texto_(p['Aprobó']),
      activa: esSi_(p['Estado']), orden: Number(p['Orden']) || 999,
      // Edición compartida: cualquiera del sector sigue completando las filas abiertas del día (ej. R-008, cada tina).
      compartida: esSi_(p['Edición compartida']),
      nombreDetalle: texto_(p['Nombre del detalle']) || 'Detalle', nombreLista: texto_(p['Nombre de la lista']) || 'Lista del día',
      // Impresión como ficha (ej. CA-001): cada registro en un bloque, el detalle con columna "Firma" y líneas de firma al pie.
      ficha: esSi_(p['Imprimir como ficha']),
      firmasImprimir: texto_(p['Firmas al imprimir']).split(',').map(function (s) { return s.trim(); }).filter(String),
      // Grupo: varias planillas que se muestran en una sola tarjeta, cada una en su pestaña (ej. POES: Pre-op, Op y Post-op).
      grupo: texto_(p['Grupo']), pestana: texto_(p['Pestaña']),
      // Vista especial de la pantalla (ej. "mapa_salado": mapa de las piletas de la R-010)
      vista: texto_(p['Vista']),
      // Se puede cargar también en los días siguientes (ej. Ekomilk): agregar registros y completar lo vacío, hasta DIAS_COMPLETAR días.
      completaDespues: esSi_(p['Completar después']) && texto_(p['Forma']) === 'filas'
    };
  }).filter(function (p) { return p.id; });
  planillas.sort(function (a, b) { return a.orden - b.orden; });

  var campos = leerTabla_(HOJAS.CAMPOS).map(function (c) {
    return {
      planilla: texto_(c['ID planilla']), id: texto_(c['ID campo']), etiqueta: texto_(c['Etiqueta']),
      tipo: texto_(c['Tipo']).toLowerCase(), lista: texto_(c['Lista o valores']),
      obligatorio: esSi_(c['Obligatorio']), grupo: grupoObligatorio_(c['Obligatorio']), suma: esSi_(c['Suma total']),
      min: numeroONull_(c['Mínimo']), max: numeroONull_(c['Máximo']), decimales: numeroONull_(c['Decimales']),
      alertaSi: texto_(c['Alerta si']), valorInicial: texto_(c['Valor inicial']),
      nivel: nivelCampo_(c['Nivel']),
      orden: Number(c['Orden']) || 999, activo: esSi_(c['Activo']),
      mostrarSi: condicion_(c['Mostrar si']), firmaPosterior: esSi_(c['Firma posterior']),
      completaDespues: esSi_(c['Completar después']) && nivelCampo_(c['Nivel']) === 'fila', // si quedó vacío, se puede completar en los días siguientes (DIAS_COMPLETAR)
      vieneDe: texto_(c['Viene de']),
      horaBoton: esSi_(c['Hora con botón']) && texto_(c['Tipo']).toLowerCase() === 'hora' && nivelCampo_(c['Nivel']) === 'fila', // la hora no se escribe: se marca con un botón
      avisaRango: esSi_(c['Avisar fuera de rango']) && /^(numero|hora)$/i.test(texto_(c['Tipo'])), // fuera de mínimo/máximo: avisa, pero deja guardar
      medirDesde: texto_(c['Tipo']).toLowerCase() === 'hora' ? texto_(c['Medir desde']) : '', // hora desde la que se cuentan los minutos de la etapa (mínimo y máximo van en minutos)
      varios: esSi_(c['Varios']) && texto_(c['Tipo']).toLowerCase() === 'lista', // se puede elegir más de uno (se guardan separados por coma)
      seccion: texto_(c['Sección']) // título que agrupa campos en las listas de control (ej. "Equipo", "Infraestructura")
    };
  }).filter(function (c) { return c.planilla && c.id; });
  campos.sort(function (a, b) { return a.orden - b.orden; });

  var listas = {};
  leerTabla_(HOJAS.LISTAS).forEach(function (l) {
    var nombre = texto_(l['Lista']);
    if (!nombre) return;
    (listas[nombre] = listas[nombre] || []).push({
      id: texto_(l['ID']), nombre: texto_(l['Nombre']), activo: esSi_(l['Activo']), orden: Number(l['Orden']) || 999
    });
  });
  Object.keys(listas).forEach(function (k) { listas[k].sort(function (a, b) { return a.orden - b.orden; }); });

  var quesos = leerQuesos_(listas, campos);
  listas[LISTA_SUBGRUPOS] = listaSubgrupos_(quesos);

  var cfg = { planillas: planillas, campos: campos, listas: listas, reloj: leerReloj_(campos), quesos: quesos, subgrupoOculto: subgrupoOculto_() };
  guardarCacheGrande_(cache, 'config', JSON.stringify(cfg), AJUSTES.MINUTOS_CACHE_CONFIG * 60);
  return conectarReloj_(cfg);
}

/** Sectores de la planta, en el orden del proceso. Se pueden sumar otros escribiéndolos en una planilla o tablet. */
var SECTORES_BASE = ['Recibo', 'Pasteurizador', 'Tinas', 'Laboratorio', 'Saladero', 'Maduración', 'Mantenimiento'];

/** "Pasteurizador, Tinas" → ['Pasteurizador', 'Tinas']. Vacío o "Todos" → ['Todos'] (las personas viejas no tienen sector). */
function sectoresDe_(v) {
  var lista = texto_(v).split(',').map(function (s) { return s.trim(); }).filter(String);
  if (!lista.length || lista.some(function (s) { return s.toLowerCase() === 'todos'; })) return ['Todos'];
  return lista;
}

/** ¿La persona trabaja en ese sector? Un sector "Todos" (tablet o persona) abarca a todos. */
/** ¿La persona trabaja en ese sector? "sector" puede ser uno o varios (una tablet de "Tinas, Pasteurizador"). */
function enSector_(sectoresPersona, sector) {
  var buscados = sectoresDe_(sector).map(function (s) { return s.toLowerCase(); });
  if (buscados.indexOf('todos') >= 0) return true;
  return (sectoresPersona || ['Todos']).some(function (x) { x = x.toLowerCase(); return x === 'todos' || buscados.indexOf(x) >= 0; });
}

function usuarios_() {
  var cache = CacheService.getScriptCache();
  var guardado = cache.get('usuarios');
  if (guardado) return JSON.parse(guardado);
  var lista = leerTabla_(HOJAS.USUARIOS).map(function (u) {
    return {
      id: texto_(u['ID']), nombre: texto_(u['Nombre']), rol: texto_(u['Rol']) || 'Operario',
      email: texto_(u['Email']).toLowerCase(), activo: esSi_(u['Activo']),
      tienePin: !!texto_(u['PIN (protegido)']), sectores: sectoresDe_(u['Sectores']),
      justifica: esSi_(u['Justifica desvíos']) || texto_(u['Rol']) === 'Administrador' // puede poner el motivo de algo fuera de rango
    };
  }).filter(function (u) { return u.id; });
  cache.put('usuarios', JSON.stringify(lista), AJUSTES.MINUTOS_CACHE_CONFIG * 60);
  return lista;
}

function dispositivos_() {
  var cache = CacheService.getScriptCache();
  var guardado = cache.get('dispositivos');
  if (guardado) return JSON.parse(guardado);
  var lista = leerTabla_(HOJAS.DISPOSITIVOS).map(function (d) {
    return {
      email: texto_(d['Email']).toLowerCase(), sector: texto_(d['Sector']),
      descripcion: texto_(d['Descripción']), activo: esSi_(d['Activo'])
    };
  }).filter(function (d) { return d.email; });
  cache.put('dispositivos', JSON.stringify(lista), AJUSTES.MINUTOS_CACHE_CONFIG * 60);
  return lista;
}

/** Hay que llamarla cada vez que la app cambia la configuración, usuarios o tablets. */
function borrarCache_() {
  CacheService.getScriptCache().removeAll(['config', 'config_partes', 'usuarios', 'dispositivos']);
}

/*
 * La memoria rápida de Google guarda hasta 100 KB por dato. La configuración (con todos los POES) es más grande,
 * así que se guarda en partes: "config_partes" dice cuántas hay y cada una va en "config_0", "config_1", …
 */
var TAMANO_PARTE_CACHE = 90000;

function guardarCacheGrande_(cache, clave, texto, segundos) {
  try {
    var partes = {};
    var n = Math.ceil(texto.length / TAMANO_PARTE_CACHE);
    for (var i = 0; i < n; i++) partes[clave + '_' + i] = texto.slice(i * TAMANO_PARTE_CACHE, (i + 1) * TAMANO_PARTE_CACHE);
    cache.putAll(partes, segundos);
    cache.put(clave + '_partes', String(n), segundos); // al final: si algo falló antes, no queda a medias
  } catch (e) {
    // si no se puede guardar en la memoria rápida, la app sigue funcionando (solo lee el Sheet cada vez)
  }
}

function leerCacheGrande_(cache, clave) {
  var n = Number(cache.get(clave + '_partes') || 0);
  if (!n) return null;
  var claves = [];
  for (var i = 0; i < n; i++) claves.push(clave + '_' + i);
  var partes = cache.getAll(claves);
  var texto = '';
  for (var j = 0; j < n; j++) {
    if (partes[claves[j]] === undefined || partes[claves[j]] === null) return null; // se venció una parte: se vuelve a leer
    texto += partes[claves[j]];
  }
  return texto;
}

/** Por si un administrador edita el Sheet a mano y quiere ver el cambio enseguida. */
function refrescarConfiguracion() {
  borrarCache_();
  Logger.log('Listo: la app va a leer la configuración actualizada.');
}

/* ---------- Hojas de registros ---------- */

/** Devuelve { mapa: {encabezado: índice}, ancho } leyendo la fila 1. */
function mapaColumnas_(sh) {
  var ancho = Math.max(sh.getLastColumn(), 1);
  var cab = sh.getRange(1, 1, 1, ancho).getValues()[0];
  var mapa = {};
  cab.forEach(function (c, i) { c = texto_(c); if (c && !(c in mapa)) mapa[c] = i; });
  return { mapa: mapa, ancho: ancho };
}

/** Asegura que existan las columnas pedidas; si falta alguna, la agrega al final. */
function asegurarColumnas_(sh, nombres) {
  var mc = mapaColumnas_(sh);
  var faltan = nombres.filter(function (n) { return !(n in mc.mapa); });
  if (faltan.length) {
    var desde = sh.getLastColumn() + 1;
    if (sh.getMaxColumns() < desde + faltan.length - 1) {
      sh.insertColumnsAfter(sh.getMaxColumns(), desde + faltan.length - 1 - sh.getMaxColumns());
    }
    sh.getRange(1, desde, 1, faltan.length).setValues([faltan]).setFontWeight('bold');
    mc = mapaColumnas_(sh);
  }
  return mc;
}

/** Crea una hoja de registros si no existe. */
function hojaRegistros_(nombre, columnasCampos) {
  var libro = libro_();
  var sh = libro.getSheetByName(nombre);
  if (!sh) {
    sh = libro.insertSheet(nombre);
    var cab = ['ID', 'Fecha'].concat(columnasCampos, COLS_AUDITORIA);
    sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#DDF1FB');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Filas de una hoja de registros que tienen la fecha pedida. */
function filasDeFecha_(sh, mapa, clave) {
  var ultima = sh.getLastRow();
  if (ultima < 2) return [];
  var fechas = sh.getRange(2, mapa['Fecha'] + 1, ultima - 1, 1).getValues();
  var nums = [];
  fechas.forEach(function (f, i) { if (fechaClave_(f[0]) === clave) nums.push(i + 2); });
  if (!nums.length) return [];
  var desde = nums[0], hasta = nums[nums.length - 1];
  var bloque = sh.getRange(desde, 1, hasta - desde + 1, sh.getLastColumn()).getValues();
  return nums.map(function (n) { return { fila: n, valores: bloque[n - desde] }; });
}

function contarFecha_(nombreHoja, clave) {
  var sh = libro_().getSheetByName(nombreHoja);
  if (!sh || sh.getLastRow() < 2) return 0;
  var mc = mapaColumnas_(sh);
  if (!('Fecha' in mc.mapa)) return 0;
  var filas = sh.getRange(2, 1, sh.getLastRow() - 1, mc.ancho).getValues();
  var iEstado = 'Estado' in mc.mapa ? mc.mapa['Estado'] : -1;
  return filas.filter(function (f) {
    return fechaClave_(f[mc.mapa['Fecha']]) === clave && (iEstado < 0 || texto_(f[iEstado]) !== 'Anulado');
  }).length;
}

function generarId_() {
  return Utilities.formatDate(new Date(), zona_(), 'yyMMddHHmmss') + '-' +
    Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
}

/** Borra las filas pedidas (números de fila, en orden), de abajo hacia arriba y por bloques seguidos. */
function borrarFilas_(sh, filas) {
  for (var i = filas.length - 1; i >= 0;) {
    var hasta = filas[i], desde = hasta;
    while (i > 0 && filas[i - 1] === desde - 1) { desde--; i--; }
    i--;
    // una hoja no puede quedar sin filas libres debajo de los títulos
    if (desde === 2 && hasta === sh.getMaxRows()) {
      sh.insertRowAfter(hasta);
    }
    sh.deleteRows(desde, hasta - desde + 1);
  }
}
