/**
 * Puerta de entrada del servidor. La app manda pedidos (POST) con una "acción"
 * y el servidor controla, en cada pedido, quién es y qué puede hacer.
 */

// publica: no necesita sesión. admin: solo administradores conectados con su propio Gmail.
var ACCIONES = {
  iniciarSesion: { publica: true, fn: function (p) { return accIniciarSesion_(p); } },
  estado: { fn: function (p, s) { return accEstado_(p, s); } },
  cerrarSesion: { fn: function (p, s) { return accCerrarSesion_(p, s); } },
  identificar: { fn: function (p, s) { return accIdentificar_(p, s); } },
  cambiarMiPin: { fn: function (p, s) { return accCambiarMiPin_(p, s); } },
  abrirPlanilla: { fn: function (p, s) { return accAbrirPlanilla_(p, s); } },
  guardarPlanilla: { fn: function (p, s) { return accGuardarPlanilla_(p, s); } },
  marcarHora: { fn: function (p, s) { return accMarcarHora_(p, s); } },
  ponerMotivo: { fn: function (p, s) { return accPonerMotivo_(p, s); } },
  // Fotos de los registros (ej. Ekomilk)
  subirFoto: { fn: function (p, s) { return accSubirFoto_(p, s); } },
  verFoto: { fn: function (p, s) { return accVerFoto_(p, s); } },
  conservarFoto: { admin: true, fn: function (p, s) { return accConservarFoto_(p, s); } },
  adminDatos: { admin: true, fn: function (p, s) { return accAdminDatos_(p, s); } },
  adminGuardarUsuario: { admin: true, fn: function (p, s) { return accAdminGuardarUsuario_(p, s); } },
  adminCambiarPin: { admin: true, fn: function (p, s) { return accAdminCambiarPin_(p, s); } },
  adminActivarUsuario: { admin: true, fn: function (p, s) { return accAdminActivarUsuario_(p, s); } },
  adminGuardarDispositivo: { admin: true, fn: function (p, s) { return accAdminGuardarDispositivo_(p, s); } },
  adminActivarDispositivo: { admin: true, fn: function (p, s) { return accAdminActivarDispositivo_(p, s); } },
  // Editor de planillas y listas
  adminConfig: { admin: true, fn: function (p) { return accAdminConfig_(p); } },
  adminGuardarPlanilla: { admin: true, fn: function (p) { return accAdminGuardarPlanilla_(p); } },
  adminActivarPlanilla: { admin: true, fn: function (p) { return accAdminActivarPlanilla_(p); } },
  adminOrdenarPlanillas: { admin: true, fn: function (p) { return accAdminOrdenarPlanillas_(p); } },
  adminGuardarCampo: { admin: true, fn: function (p) { return accAdminGuardarCampo_(p); } },
  adminActivarCampo: { admin: true, fn: function (p) { return accAdminActivarCampo_(p); } },
  adminOrdenarCampos: { admin: true, fn: function (p) { return accAdminOrdenarCampos_(p); } },
  adminGuardarItemLista: { admin: true, fn: function (p) { return accAdminGuardarItemLista_(p); } },
  adminEliminarLista: { admin: true, fn: function (p) { return accAdminEliminarLista_(p); } },
  adminRenombrarLista: { admin: true, fn: function (p) { return accAdminRenombrarLista_(p); } },
  adminListaSeEscribe: { admin: true, fn: function (p) { return accAdminListaSeEscribe_(p); } },
  adminActivarItemLista: { admin: true, fn: function (p) { return accAdminActivarItemLista_(p); } },
  adminOrdenarLista: { admin: true, fn: function (p) { return accAdminOrdenarLista_(p); } },
  reabrirDia: { admin: true, fn: function (p, s) { return accReabrirDia_(p, s); } },
  verParaImprimir: { fn: function (p, s) { return accVerParaImprimir_(p, s); } },
  // Informe semanal a los tamberos (Ekomilk + R-002 + Funesil)
  adminInformeTamberos: { admin: true, fn: function (p) { return accAdminInformeTamberos_(p); } },
  adminLeerFunesil: { admin: true, fn: function (p) { return accAdminLeerFunesil_(p); } },
  adminArmarInformes: { admin: true, fn: function (p, s) { return accAdminArmarInformes_(p, s); } },
  adminGuardarQueso: { admin: true, fn: function (p) { return accAdminGuardarQueso_(p); } },
  adminOcultarSubgrupo: { admin: true, fn: function (p) { return accAdminOcultarSubgrupo_(p); } },
  adminUsarQuesos: { admin: true, fn: function (p) { return accAdminUsarQuesos_(p); } },
  adminGuardarReloj: { admin: true, fn: function (p) { return accAdminGuardarReloj_(p); } },
  adminCopiasPdf: { admin: true, fn: function (p, s) { return accAdminCopiasPdf_(p, s); } }, // PDF del mes antes de fin de mes
  // Producción semanal (leche, hormas, kilos y rinde)
  adminProduccionSemanal: { admin: true, fn: function (p) { return accAdminProduccionSemanal_(p); } }
};

/** Al abrir la dirección del servidor en el navegador muestra si está funcionando (sin datos privados). */
function doGet() {
  var props = PropertiesService.getScriptProperties();
  var instalada = !!props.getProperty('ID_SHEET') && !!props.getProperty('PIMIENTA');
  var googleListo = AJUSTES.GOOGLE_CLIENT_ID.indexOf('PEGAR') < 0;
  return ContentService.createTextOutput(
    'Servidor de ' + AJUSTES.APP_NOMBRE + ' funcionando.\n' +
    'Base de datos instalada: ' + (instalada ? 'SÍ' : 'NO') + '\n' +
    'Inicio de sesión con Google configurado: ' + (googleListo ? 'SÍ' : 'NO'));
}

function doPost(e) {
  var respuesta;
  try {
    var pedido = JSON.parse(e.postData.contents);
    respuesta = { ok: true, datos: despachar_(pedido) };
  } catch (err) {
    if (err && err.esUsuario) {
      respuesta = { ok: false, error: err.message, codigo: err.codigo || '' };
    } else {
      console.error(err && err.stack ? err.stack : err);
      respuesta = {
        ok: false,
        error: 'Ocurrió un error en el servidor. Probá de nuevo; si se repite, avisá a un administrador.',
        detalle: String(err && err.message ? err.message : err)
      };
    }
  }
  return ContentService.createTextOutput(JSON.stringify(respuesta)).setMimeType(ContentService.MimeType.JSON);
}

function despachar_(p) {
  var accion = ACCIONES[p && p.accion];
  if (!accion) throw errorUsuario_('Pedido desconocido.');
  if (accion.publica) return accion.fn(p);
  var sesion = sesionValida_(p.sesion);
  if (accion.admin && sesion.tipo !== 'admin') {
    throw errorUsuario_('Solo un administrador, entrando con su propio Gmail, puede hacer esto.', 'PERMISO');
  }
  return accion.fn(p, sesion);
}

/** Error con un mensaje pensado para mostrarle al usuario. */
function errorUsuario_(mensaje, codigo) {
  var e = new Error(mensaje);
  e.esUsuario = true;
  e.codigo = codigo || '';
  return e;
}
