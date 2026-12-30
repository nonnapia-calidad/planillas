/**
 * DESVÍOS (R-008): lo que se guardó fuera de rango queda "Sin justificar" hasta que un responsable pone el motivo con su PIN.
 * Puede justificar quien tiene la marca "Justifica desvíos" (Administración → Personas) y los administradores.
 * Las causas se editan en Administración → Listas ("Causas de variación"). Los motivos se guardan en la hoja "Desvios".
 * El motivo vale para ese valor: si después se corrige el dato, el desvío vuelve a quedar sin justificar.
 */

var HOJA_DESVIOS = 'Desvios';
var CAB_DESVIOS = ['ID planilla', 'Fecha', 'ID registro', 'ID campo', 'Etapa o medición', 'Valor', 'Motivo', 'Puesto por', 'Puesto el', 'Cargado desde'];
var LISTA_CAUSAS = 'Causas de variación';

function llevaMotivos_(pl) { return pl.id === PLANILLA_RELOJ; }

/** Los motivos guardados entre dos fechas: { 'registro|campo': { valor, motivo, por, el, fila } }. */
function leerMotivos_(planillaId, desde, hasta) {
  var motivos = {};
  if (!libro_().getSheetByName(HOJA_DESVIOS)) return motivos;
  leerTabla_(HOJA_DESVIOS).forEach(function (f) {
    var clave = fechaClave_(f['Fecha']);
    if (texto_(f['ID planilla']) !== planillaId || clave < desde || clave > hasta) return;
    motivos[texto_(f['ID registro']) + '|' + texto_(f['ID campo'])] = {
      valor: texto_(f['Valor']), motivo: texto_(f['Motivo']), por: texto_(f['Puesto por']), el: texto_(f['Puesto el']), fila: f._fila
    };
  });
  return motivos;
}

/** Lo que está fuera de rango en un registro, con su motivo si lo tiene. */
function desviosDe_(campos, f, motivos) {
  if (f.estado === 'Anulado') return [];
  return campos.filter(function (c) { return fueraDeRango_(c, f.valores); }).map(function (c) {
    var r = conReloj_(c, f.valores), valor = String(valorParaRango_(c, f.valores)), m = motivos[f.id + '|' + c.id];
    if (m && m.valor !== valor) m = null; // se corrigió el dato: ese motivo ya no vale
    var u = c.tipo === 'hora' ? ' min' : '';
    // si no se cuenta desde la etapa anterior, se aclara desde cuál
    var etapas = c.reloj ? etapasDe_(c.reloj, f.valores[CAMPO_QUESO_RELOJ]) : [];
    var elegida = etapas.some(function (e) { return e.id === c.id && e.desde; });
    var base = elegida ? etapas.filter(function (e) { return e.id === r.medirDesde; })[0] : null;
    return {
      campo: c.id, texto: c.etiqueta + ': ' + valor.replace('.', ',') + u + (base ? ' desde "' + base.nombre + '"' : '') + ' (aceptable: ' + rangoTexto_(r) + u + ')',
      motivo: m ? m.motivo : '', por: m ? m.por : '', el: m ? m.el : ''
    };
  });
}

/** Quiénes pueden poner motivos en esa planilla (los que aparecen para tocar en la tablet). */
function quienesJustifican_(pl) {
  return usuarios_().filter(function (u) { return u.activo && u.justifica && enSector_(u.sectores, pl.sector); });
}

/** Lo que necesita la pantalla para poner motivos (null si la planilla no los lleva). */
function datosMotivos_(cfg, pl, ses) {
  if (!llevaMotivos_(pl)) return null;
  return {
    sinPin: esAdmin_(ses), // con su propio Gmail ya está identificado
    personas: quienesJustifican_(pl).filter(function (u) { return u.tienePin; }).map(function (u) { return { id: u.id, nombre: u.nombre }; })
      .sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); }),
    causas: (cfg.listas[LISTA_CAUSAS] || []).filter(function (i) { return i.activo; }).map(function (i) { return i.nombre; }),
    libre: !listaCerrada_(cfg, LISTA_CAUSAS)
  };
}

/** Pone (o cambia) el motivo de un desvío. En una tablet pide siempre el PIN del responsable, sin cambiar quién está cargando. */
function accPonerMotivo_(p, ses) {
  var cfg = config_();
  var pl = planillaPermitida_(cfg, p.planillaId, ses);
  if (!llevaMotivos_(pl)) throw errorUsuario_('Esta planilla no lleva motivos.');
  var clave = validarFecha_(p.fecha);
  var quien;
  if (esAdmin_(ses)) quien = { id: ses.usuarioId, nombre: ses.nombre };
  else {
    if (!quienesJustifican_(pl).some(function (u) { return u.id === String(p.usuarioId); })) {
      throw errorUsuario_('Esa persona no puede poner el motivo de un desvío. Lo habilita un administrador en Personas.', 'PERMISO');
    }
    quien = verificarPin_(p.usuarioId, p.pin);
  }
  var motivo = texto_(p.motivo).replace(/\s+/g, ' ');
  if (motivo.length < 3) throw errorUsuario_('Elegí o escribí el motivo.');
  if (motivo.length > 200) throw errorUsuario_('El motivo es muy largo (hasta 200 letras).');
  var causa = (cfg.listas[LISTA_CAUSAS] || []).filter(function (i) { return i.activo && i.nombre.toLowerCase() === motivo.toLowerCase(); })[0];
  if (causa) motivo = causa.nombre;
  else if (listaCerrada_(cfg, LISTA_CAUSAS)) throw errorUsuario_('Elegí un motivo de la lista.');

  var campos = camposDe_(cfg, pl.id, 'fila');
  var candado = tomarCandado_();
  try {
    var sh = hojaRegistros_(pl.hoja, etiquetasDe_(pl, campos));
    var mc = mapaColumnas_(sh);
    var previa = filasDeFecha_(sh, mc.mapa, clave).filter(function (e) { return texto_(e.valores[mc.mapa['ID']]) === String(p.id); })[0];
    if (!previa) throw errorUsuario_('Ese registro ya no está. Recargá la planilla.');
    var f = filaParaCliente_(previa, mc.mapa, pl, campos);
    var motivos = leerMotivos_(pl.id, clave, clave);
    var d = desviosDe_(campos, f, motivos).filter(function (x) { return x.campo === String(p.campo); })[0];
    if (!d) throw errorUsuario_('Ese dato ya no está fuera de rango. Recargá la planilla.');
    var c = campos.filter(function (x) { return x.id === d.campo; })[0];
    var ahora = new Date(), anterior = motivos[f.id + '|' + c.id];
    var datos = {
      'ID planilla': pl.id, 'Fecha': clave, 'ID registro': f.id, 'ID campo': c.id, 'Etapa o medición': c.etiqueta,
      'Valor': String(valorParaRango_(c, f.valores)), 'Motivo': motivo, 'Puesto por': quien.nombre,
      'Puesto el': Utilities.formatDate(ahora, zona_(), 'dd/MM/yyyy HH:mm'), 'Cargado desde': ses.email
    };
    var shD = libro_().getSheetByName(HOJA_DESVIOS);
    if (!shD) {
      shD = libro_().insertSheet(HOJA_DESVIOS);
      shD.getRange(1, 1, 1, CAB_DESVIOS.length).setValues([CAB_DESVIOS]).setFontWeight('bold');
    }
    var mcD = asegurarColumnas_(shD, CAB_DESVIOS);
    if (anterior) escribirCampos_(shD, mcD, anterior.fila, datos); else agregarFila_(shD, mcD, datos);
    anotarHistorial_([[ahora, quien.nombre + ' (' + ses.email + ')', pl.codigo, f.id, c.etiqueta, d.motivo, motivo, 'Motivo del desvío']]);
    SpreadsheetApp.flush();
    return { id: f.id, desvios: desviosDe_(campos, f, leerMotivos_(pl.id, clave, clave)) };
  } finally {
    candado.releaseLock();
  }
}
