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

/** Lo ejecuta Google todas las noches (lo programa "instalar"). */
function cerrarDiasAnteriores() {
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
  var ya = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'cerrarDiasAnteriores'; });
  if (ya) return;
  ScriptApp.newTrigger('cerrarDiasAnteriores').timeBased().everyDays(1).atHour(0).nearMinute(15).create();
  Logger.log('Cierre automático programado: todas las noches después de las 0 h.');
}
