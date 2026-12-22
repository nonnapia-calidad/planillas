/**
 * INSTALACIÓN (se ejecuta una sola vez desde el editor de Apps Script: elegir "instalar" y tocar "Ejecutar").
 * - Crea el Google Sheet de la base de datos (o completa el existente).
 * - Crea las hojas de configuración y carga los datos iniciales (DatosIniciales.js).
 * - Genera la clave secreta para proteger los PIN.
 * - Da de alta como primer administrador a la cuenta dueña del script.
 * Se puede volver a ejecutar sin riesgo: no borra ni duplica nada que ya exista.
 * Al ejecutarla de nuevo agrega lo que falte de DatosIniciales.js (planillas, campos e ítems
 * de listas nuevos) sin tocar lo que ya está, y aplica los cambios de nombre de sector indicados ahí.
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

  // Configuración: se crea la hoja si falta y se agrega solo lo que no existe todavía.
  [HOJAS.PLANILLAS, HOJAS.CAMPOS, HOJAS.LISTAS].forEach(function (n) {
    crearHojaConfig_(libro, n);
    asegurarColumnas_(libro.getSheetByName(n), CABECERAS[n]);
  });
  agregarFaltantes_(HOJAS.PLANILLAS, datos.planillas, function (o) { return texto_(o['ID']); });
  agregarFaltantes_(HOJAS.CAMPOS, datos.campos, function (o) { return texto_(o['ID planilla']) + '|' + texto_(o['ID campo']); });
  var items = [];
  Object.keys(datos.listas).forEach(function (lista) {
    datos.listas[lista].forEach(function (item, i) {
      items.push({ 'Lista': lista, 'ID': item.id, 'Nombre': item.nombre, 'Activo': 'SÍ', 'Orden': i + 1 });
    });
  });
  agregarFaltantes_(HOJAS.LISTAS, items, function (o) { return texto_(o['ID']); }); // por ID: si se le cambió el nombre a la lista, no la vuelve a crear
  if (crearHojaConfig_(libro, HOJAS.USUARIOS)) {
    var email = Session.getEffectiveUser().getEmail().toLowerCase();
    escribirObjetos_(libro.getSheetByName(HOJAS.USUARIOS), [{
      'ID': 'U0001', 'Nombre': 'Administración (cuenta de la empresa)', 'Rol': 'Administrador',
      'Email': email, 'Activo': 'SÍ', 'PIN (protegido)': '', 'Creado el': new Date()
    }]);
  }
  crearHojaConfig_(libro, HOJAS.DISPOSITIVOS);
  crearHojaConfig_(libro, HOJAS.HISTORIAL);
  crearHojaConfig_(libro, HOJAS.REAPERTURAS);
  renombrarSectores_(datos.renombrarSectores || {});
  actualizarCampos_(datos.actualizarCampos || []);
  actualizarPlanillas_(datos.actualizarPlanillas || []);
  corregirItems_(datos.corregirItems || []);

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
    ['detalle', 'lista'].forEach(function (nivel) {
      var campos = cfg.campos.filter(function (c) { return c.planilla === pl.id && c.nivel === nivel; });
      if (campos.length) hojaSublista_(pl, nivel, campos).sh.getRange('B:B').setNumberFormat('dd/MM/yyyy');
    });
  });

  // Cierre automático de todas las noches
  programarCierre_();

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

/** Agrega al final de la hoja las filas cuyo identificador no esté todavía. */
function agregarFaltantes_(nombreHoja, objetos, clave) {
  if (!objetos || !objetos.length) return;
  var existentes = {};
  leerTabla_(nombreHoja).forEach(function (o) { existentes[clave(o)] = true; });
  var nuevos = objetos.filter(function (o) { return !existentes[clave(o)]; });
  escribirObjetos_(libro_().getSheetByName(nombreHoja), nuevos);
  if (nuevos.length) Logger.log(nombreHoja + ': ' + nuevos.length + ' fila(s) nueva(s).');
}

/**
 * Cambios puntuales en campos que ya existen, indicados en DatosIniciales.js
 * (ej. que los litros de la R-002 vengan de la R-001). Solo cambia si el valor es distinto.
 */
function actualizarCampos_(cambios) {
  if (!cambios.length) return;
  var sh = libro_().getSheetByName(HOJAS.CAMPOS);
  var mc = mapaColumnas_(sh);
  var filas = leerTabla_(HOJAS.CAMPOS);
  cambios.forEach(function (cambio) {
    var f = filas.filter(function (x) { return texto_(x['ID planilla']) === cambio.planilla && texto_(x['ID campo']) === cambio.campo; })[0];
    if (!f) return;
    Object.keys(cambio.datos).forEach(function (col) {
      if (!(col in mc.mapa) || texto_(f[col]) === String(cambio.datos[col])) return;
      if (cambio.soloSiVacio && texto_(f[col]) !== '') return; // ya lo definió un administrador
      if (col === 'Etiqueta') { // la columna de la hoja de registros se llama igual que el campo
        var pl = leerTabla_(HOJAS.PLANILLAS).filter(function (x) { return texto_(x['ID']) === cambio.planilla; })[0];
        var sufijo = { fila: '', encabezado: '_Encabezado', detalle: SUFIJO.detalle, lista: SUFIJO.lista }[nivelCampo_(f['Nivel'])];
        if (pl) renombrarColumna_(texto_(pl['Hoja de registros']) + sufijo, texto_(f[col]), cambio.datos[col]);
      }
      sh.getRange(f._fila, mc.mapa[col] + 1).setValue(cambio.datos[col]);
      Logger.log(cambio.planilla + ' – ' + cambio.campo + ': "' + col + '" = ' + cambio.datos[col]);
    });
  });
}

/** Corrige nombres mal escritos en listas ya instaladas (solo si todavía tienen el nombre viejo). */
function corregirItems_(cambios) {
  if (!cambios.length) return;
  var sh = libro_().getSheetByName(HOJAS.LISTAS);
  var mc = mapaColumnas_(sh);
  var filas = leerTabla_(HOJAS.LISTAS);
  cambios.forEach(function (cambio) {
    filas.forEach(function (f) {
      if (texto_(f['Lista']) !== cambio.lista || texto_(f['Nombre']) !== cambio.de) return;
      sh.getRange(f._fila, mc.mapa['Nombre'] + 1).setValue(cambio.a);
      Logger.log(cambio.lista + ': "' + cambio.de + '" → "' + cambio.a + '"');
    });
  });
}

/** Cambia columnas de planillas ya instaladas (ej. la R-010 pasa a mostrarse como mapa de piletas). */
function actualizarPlanillas_(cambios) {
  if (!cambios.length) return;
  var sh = libro_().getSheetByName(HOJAS.PLANILLAS);
  var mc = mapaColumnas_(sh);
  var filas = leerTabla_(HOJAS.PLANILLAS);
  cambios.forEach(function (cambio) {
    var f = filas.filter(function (x) { return texto_(x['ID']) === cambio.id; })[0];
    if (!f) return;
    Object.keys(cambio.datos).forEach(function (col) {
      if (!(col in mc.mapa) || texto_(f[col]) === String(cambio.datos[col])) return;
      sh.getRange(f._fila, mc.mapa[col] + 1).setValue(cambio.datos[col]);
      Logger.log(cambio.id + ': "' + col + '" = ' + cambio.datos[col]);
    });
  });
}

/** Cambia el nombre de un sector en las planillas y en las tablets (ej. "Recibo de leche" → "Recibo"). */
function renombrarSectores_(cambios) {
  Object.keys(cambios).forEach(function (viejo) {
    [HOJAS.PLANILLAS, HOJAS.DISPOSITIVOS].forEach(function (n) {
      var sh = libro_().getSheetByName(n);
      if (!sh) return;
      var mc = mapaColumnas_(sh);
      leerTabla_(n).forEach(function (o) {
        if (texto_(o['Sector']) === viejo) {
          sh.getRange(o._fila, mc.mapa['Sector'] + 1).setValue(cambios[viejo]);
          Logger.log(n + ': sector "' + viejo + '" → "' + cambios[viejo] + '".');
        }
      });
    });
  });
}

function escribirObjetos_(sh, objetos) {
  if (!objetos || !objetos.length) return;
  var cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var filas = objetos.map(function (o) {
    return cab.map(function (c) { return o[c] === undefined ? '' : o[c]; });
  });
  sh.getRange(sh.getLastRow() + 1, 1, filas.length, cab.length).setValues(filas);
}
