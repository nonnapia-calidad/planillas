/**
 * Limpieza de los registros de prueba, para empezar a usar la app en serio.
 * Se corren a mano desde el editor de Apps Script:
 *   1) verRegistrosDePrueba    → solo muestra cuántos registros hay ANTES DE HOY en cada planilla (no borra nada).
 *   2) borrarRegistrosDePrueba → hace una copia de seguridad y después borra esos registros.
 * Los registros de HOY no se tocan, ni la configuración (personas, tablets, planillas, campos, listas)
 * ni el Historial.
 */

function verRegistrosDePrueba() {
  var res = registrosAnterioresAHoy_(false);
  Logger.log(res.texto + '\n\nNo se borró nada. Para borrarlos, ejecutá "borrarRegistrosDePrueba".');
}

function borrarRegistrosDePrueba() {
  var candado = LockService.getScriptLock();
  candado.waitLock(30000); // que nadie esté guardando mientras se borra
  try {
    var copia = copiaDeSeguridad_();
    var res = registrosAnterioresAHoy_(true);
    Logger.log(res.texto + '\n\nListo: se borraron ' + res.total + ' registros. Antes se guardó todo en "' +
      copia.getName() + '" (en el Drive), por si hace falta recuperar algo.');
  } finally {
    candado.releaseLock();
  }
}

/** Recorre las hojas de registros de todas las planillas; si borrar es true, saca las filas con fecha anterior a hoy. */
function registrosAnterioresAHoy_(borrar) {
  var hoy = hoyClave_();
  var libro = libro_();
  var lineas = [];
  var total = 0;
  var vistas = {};
  config_().planillas.forEach(function (pl) {
    var cuenta = 0;
    ['', '_Encabezado', SUFIJO.detalle, SUFIJO.lista].forEach(function (sufijo) {
      var nombre = pl.hoja + sufijo;
      if (!pl.hoja || vistas[nombre]) return;
      vistas[nombre] = true;
      var sh = libro.getSheetByName(nombre);
      if (!sh || sh.getLastRow() < 2) return;
      var mc = mapaColumnas_(sh);
      if (!('Fecha' in mc.mapa)) return;
      var fechas = sh.getRange(2, mc.mapa['Fecha'] + 1, sh.getLastRow() - 1, 1).getValues();
      var filas = [];
      fechas.forEach(function (f, i) {
        var clave = fechaClave_(f[0]);
        if (clave && clave < hoy) filas.push(i + 2);
      });
      if (sufijo === '' || sufijo === '_Encabezado') cuenta += filas.length;
      if (borrar && filas.length) borrarFilas_(sh, filas);
    });
    if (cuenta) {
      lineas.push('• ' + pl.codigo + (pl.pestana ? ' (' + pl.pestana + ')' : '') + ' – ' + pl.nombre + ': ' + cuenta);
      total += cuenta;
    }
  });
  var titulo = 'Registros con fecha anterior a hoy (' + hoy.split('-').reverse().join('/') + '): ' + total;
  return { total: total, texto: titulo + (lineas.length ? '\n' + lineas.join('\n') : '') };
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
