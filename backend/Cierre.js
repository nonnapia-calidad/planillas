/**
 * Cierre de registros.
 *  - Todo lo de un día queda cerrado al terminar ese día. Nadie lo puede cambiar
 *    (salvo completar firmas pendientes, como la del Jefe de planta).
 *  - Para corregir un día cerrado, un administrador lo "reabre" escribiendo el motivo.
 *    La reapertura vale hasta el final del día en que se hizo, y el motivo queda en el historial
 *    junto a cada corrección.
 *  - Todas las noches, cerrarDiasAnteriores() pone "Cerrado" en la columna Estado del Sheet,
 *    para que se vea también ahí. La regla no depende de eso: un día anterior está cerrado igual.
 */

/** Reaperturas de hoy para esa planilla y fecha (la última primero), o null. */
function reaperturaDeHoy_(pl, clave) {
  var sh = libro_().getSheetByName(HOJAS.REAPERTURAS);
  if (!sh || sh.getLastRow() < 2) return null;
  var hoy = hoyClave_();
  var filas = leerTabla_(HOJAS.REAPERTURAS).filter(function (r) {
    return texto_(r['ID planilla']) === pl.id && fechaClave_(r['Fecha']) === clave && fechaClave_(r['Reabierto el']) === hoy;
  });
  if (!filas.length) return null;
  var r = filas[filas.length - 1];
  return { por: texto_(r['Reabierto por']), motivo: texto_(r['Motivo']) };
}

/** ¿Se puede cargar o corregir ese día? Hoy siempre; un día anterior, solo si se reabrió hoy. */
function diaAbierto_(pl, clave) {
  return clave === hoyClave_() || !!reaperturaDeHoy_(pl, clave);
}

function accReabrirDia_(p, ses) {
  var cfg = config_();
  var pl = planillaPermitida_(cfg, p.planillaId, ses);
  var clave = validarFecha_(p.fecha);
  if (clave === hoyClave_()) throw errorUsuario_('El día de hoy está abierto: no hace falta reabrirlo.');
  var motivo = texto_(p.motivo).replace(/\s+/g, ' ');
  if (motivo.length < 5) throw errorUsuario_('Escribí el motivo de la corrección (por ejemplo: "litros mal cargados en un tambo").');
  var sh = hoja_(HOJAS.REAPERTURAS);
  var mc = asegurarColumnas_(sh, CABECERAS[HOJAS.REAPERTURAS]);
  var ahora = new Date();
  var fila = new Array(mc.ancho).fill('');
  fila[mc.mapa['ID planilla']] = pl.id;
  fila[mc.mapa['Planilla']] = pl.codigo;
  fila[mc.mapa['Fecha']] = claveADate_(clave);
  fila[mc.mapa['Reabierto por']] = ses.nombre; // el email queda en el historial
  fila[mc.mapa['Reabierto el']] = ahora;
  fila[mc.mapa['Motivo']] = motivo.slice(0, 500);
  sh.appendRow(fila);
  var shH = hoja_(HOJAS.HISTORIAL);
  shH.appendRow([ahora, ses.nombre + ' (' + ses.email + ')', pl.codigo, '',
    'Día ' + Utilities.formatDate(claveADate_(clave), zona_(), 'dd/MM/yyyy'), 'Cerrado', 'Reabierto', motivo.slice(0, 500)]);
  SpreadsheetApp.flush();
  return accAbrirPlanilla_({ planillaId: pl.id, fecha: clave, operador: p.operador }, ses);
}

/** Lo ejecuta Google todas las noches (lo programa "instalar"): cierra los días anteriores y hace la copia de seguridad. */
function cerrarDiasAnteriores() {
  cerrarDias_();
  try {
    copiaDeSeguridad_();
  } catch (err) {
    console.error('No se pudo hacer la copia de seguridad: ' + err);
  }
}

/**
 * Para probar a mano desde el editor: hace ahora la copia de seguridad del día.
 * Las copias son archivos de Google Sheets en tu Drive, uno por cada día del mes
 * ("… Copia de seguridad (día 05)"): cada noche se reescribe la del día, así quedan las últimas ~30.
 */
function copiaDeSeguridadAhora() {
  var copia = copiaDeSeguridad_();
  Logger.log('Copia de seguridad hecha: ' + copia.getUrl());
}

function copiaDeSeguridad_() {
  var props = PropertiesService.getScriptProperties();
  var dia = Utilities.formatDate(new Date(), zona_(), 'dd');
  var clave = 'COPIA_DIA_' + dia;
  var libro = libro_();
  var copia = null;
  var id = props.getProperty(clave);
  if (id) {
    try { copia = SpreadsheetApp.openById(id); } catch (err) { copia = null; } // la borraron: se crea de nuevo
  }
  if (!copia) {
    copia = SpreadsheetApp.create(AJUSTES.APP_NOMBRE + ' - Copia de seguridad (día ' + dia + ')');
    props.setProperty(clave, copia.getId());
  }
  var info = copia.getSheetByName('Copia') || copia.insertSheet('Copia', 0);
  info.clear();
  info.getRange(1, 1, 3, 2).setValues([
    ['Copia de seguridad de', libro.getName()],
    ['Hecha el', Utilities.formatDate(new Date(), zona_(), 'dd/MM/yyyy HH:mm')],
    ['Para recuperar', 'Copiá las filas que necesites de esta copia al Sheet original (o avisale a quien administra la app).']
  ]);
  var nombres = { Copia: true };
  libro.getSheets().forEach(function (sh) {
    var nombre = sh.getName();
    nombres[nombre] = true;
    var destino = copia.getSheetByName(nombre) || copia.insertSheet(nombre);
    destino.clear();
    var filas = sh.getLastRow(), cols = sh.getLastColumn();
    if (!filas || !cols) return;
    if (destino.getMaxRows() < filas) destino.insertRowsAfter(destino.getMaxRows(), filas - destino.getMaxRows());
    if (destino.getMaxColumns() < cols) destino.insertColumnsAfter(destino.getMaxColumns(), cols - destino.getMaxColumns());
    destino.getRange(1, 1, filas, cols).setValues(sh.getRange(1, 1, filas, cols).getValues());
  });
  // hojas que ya no existen en el original (o la "Hoja 1" vacía de un archivo nuevo)
  copia.getSheets().forEach(function (sh) { if (!nombres[sh.getName()]) copia.deleteSheet(sh); });
  SpreadsheetApp.flush();
  return copia;
}

function cerrarDias_() {
  var hoy = hoyClave_();
  var libro = libro_();
  config_().planillas.forEach(function (pl) {
    ['', '_Encabezado', SUFIJO.detalle, SUFIJO.lista].forEach(function (sufijo) {
      var sh = libro.getSheetByName(pl.hoja + sufijo);
      if (!sh || sh.getLastRow() < 2) return;
      var mc = mapaColumnas_(sh);
      if (!('Estado' in mc.mapa) || !('Fecha' in mc.mapa)) return;
      var n = sh.getLastRow() - 1;
      var fechas = sh.getRange(2, mc.mapa['Fecha'] + 1, n, 1).getValues();
      var rango = sh.getRange(2, mc.mapa['Estado'] + 1, n, 1);
      var estados = rango.getValues();
      var cambio = false;
      estados.forEach(function (e, i) {
        var clave = fechaClave_(fechas[i][0]);
        if (clave && clave < hoy && (texto_(e[0]) === 'Abierto' || texto_(e[0]) === '')) { e[0] = 'Cerrado'; cambio = true; }
      });
      if (cambio) rango.setValues(estados);
    });
  });
}

/** Programa el cierre de todas las noches (una sola vez). */
function programarCierre_() {
  var hay = function (f) { return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === f; }); };
  if (!hay('cerrarDiasAnteriores')) {
    ScriptApp.newTrigger('cerrarDiasAnteriores').timeBased().everyDays(1).atHour(0).nearMinute(15).create();
    Logger.log('Cierre automático programado: todas las noches después de las 0 h.');
  }
  // Copia imprimible en PDF: el día 1 de cada mes, de madrugada (después del cierre y la copia de seguridad)
  if (!hay('copiasImprimiblesMensuales')) {
    ScriptApp.newTrigger('copiasImprimiblesMensuales').timeBased().onMonthDay(1).atHour(3).create();
    Logger.log('Copia imprimible mensual programada: el día 1 de cada mes.');
  }
}
