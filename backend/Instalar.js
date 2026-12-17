/**
 * INSTALACIÓN (se ejecuta una sola vez desde el editor de Apps Script: elegir "instalar" y tocar "Ejecutar").
 * - Crea el Google Sheet de la base de datos (o completa el existente).
 * - Crea las hojas de configuración y carga los datos iniciales (DatosIniciales.js).
 * - Genera la clave secreta para proteger los PIN.
 * - Da de alta como primer administrador a la cuenta dueña del script.
 * Se puede volver a ejecutar sin riesgo: no borra ni duplica nada que ya exista.
 */
function instalar() {
  var props = PropertiesService.getScriptProperties();
  var libro;
  var id = props.getProperty('ID_SHEET');
  if (id) {
    libro = SpreadsheetApp.openById(id);
  } else {
    libro = SpreadsheetApp.create(AJUSTES.APP_NOMBRE + ' - Base de datos');
    props.setProperty('ID_SHEET', libro.getId());
  }
  libro_.abierto = libro;
  libro.setSpreadsheetTimeZone(Session.getScriptTimeZone());
  if (!props.getProperty('PIMIENTA')) {
    props.setProperty('PIMIENTA', Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid());
  }

  var datos = typeof DATOS_INICIALES !== 'undefined' ? DATOS_INICIALES : { planillas: [], campos: [], listas: {} };

  if (crearHojaConfig_(libro, HOJAS.PLANILLAS)) {
    escribirObjetos_(libro.getSheetByName(HOJAS.PLANILLAS), datos.planillas);
  }
  if (crearHojaConfig_(libro, HOJAS.CAMPOS)) {
    escribirObjetos_(libro.getSheetByName(HOJAS.CAMPOS), datos.campos);
  }
  if (crearHojaConfig_(libro, HOJAS.LISTAS)) {
    var filas = [];
    Object.keys(datos.listas).forEach(function (lista) {
      datos.listas[lista].forEach(function (item, i) {
        filas.push({ 'Lista': lista, 'ID': item.id, 'Nombre': item.nombre, 'Activo': 'SÍ', 'Orden': i + 1 });
      });
    });
    escribirObjetos_(libro.getSheetByName(HOJAS.LISTAS), filas);
  }
  if (crearHojaConfig_(libro, HOJAS.USUARIOS)) {
    var email = Session.getEffectiveUser().getEmail().toLowerCase();
    escribirObjetos_(libro.getSheetByName(HOJAS.USUARIOS), [{
      'ID': 'U0001', 'Nombre': 'Administración (cuenta de la empresa)', 'Rol': 'Administrador',
      'Email': email, 'Activo': 'SÍ', 'PIN (protegido)': '', 'Creado el': new Date()
    }]);
  }
  crearHojaConfig_(libro, HOJAS.DISPOSITIVOS);
  crearHojaConfig_(libro, HOJAS.HISTORIAL);

  // Hojas de registros de cada planilla
  borrarCache_();
  var cfg = config_();
  cfg.planillas.forEach(function (pl) {
    var camposFila = cfg.campos.filter(function (c) { return c.planilla === pl.id && c.nivel === 'fila'; });
    var camposEnc = cfg.campos.filter(function (c) { return c.planilla === pl.id && c.nivel === 'encabezado'; });
    var shR = hojaRegistros_(pl.hoja, etiquetasDe_(pl, camposFila));
    shR.getRange('B:B').setNumberFormat('dd/MM/yyyy');
    if (camposEnc.length) {
      hojaRegistros_(pl.hoja + '_Encabezado', camposEnc.map(function (c) { return c.etiqueta; }))
        .getRange('B:B').setNumberFormat('dd/MM/yyyy');
    }
  });

  // Borrar la hoja vacía que Google crea por defecto
  ['Hoja 1', 'Hoja1', 'Sheet1'].forEach(function (n) {
    var h = libro.getSheetByName(n);
    if (h && h.getLastRow() === 0 && libro.getSheets().length > 1) libro.deleteSheet(h);
  });

  borrarCache_();
  Logger.log('✅ Instalación lista. Base de datos: ' + libro.getUrl());
}

/** Crea una hoja de configuración con sus encabezados. Devuelve true si la creó recién. */
function crearHojaConfig_(libro, nombre) {
  if (libro.getSheetByName(nombre)) return false;
  var sh = libro.insertSheet(nombre);
  var cab = CABECERAS[nombre];
  sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#FFF4D6');
  sh.setFrozenRows(1);
  if (nombre !== HOJAS.HISTORIAL) {
    // texto: que no convierta "01" o "21-10-26" en otra cosa
    sh.getRange(2, 1, sh.getMaxRows() - 1, cab.length).setNumberFormat('@');
  }
  ['Creado el', 'Modificado el', 'Fecha y hora'].forEach(function (n) {
    var i = cab.indexOf(n);
    if (i >= 0) sh.getRange(2, i + 1, sh.getMaxRows() - 1, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  });
  if (nombre !== HOJAS.HISTORIAL) {
    sh.protect().setDescription('Configuración de la app: modificar con cuidado').setWarningOnly(true);
  } else {
    sh.protect().setDescription('Historial: no modificar ni borrar').setWarningOnly(true);
  }
  return true;
}

function escribirObjetos_(sh, objetos) {
  if (!objetos || !objetos.length) return;
  var cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var filas = objetos.map(function (o) {
    return cab.map(function (c) { return o[c] === undefined ? '' : o[c]; });
  });
  sh.getRange(2, 1, filas.length, cab.length).setValues(filas);
}
