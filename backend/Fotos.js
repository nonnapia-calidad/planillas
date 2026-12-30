/**
 * Campos de tipo "Foto" (ej. Ekomilk): la foto se guarda en el Drive de la cuenta de la empresa y en el Sheet queda el link.
 * El archivo no se comparte con nadie: las tablets lo ven a través del servidor, que controla el permiso en cada pedido.
 * A los 30 días (AJUSTES.DIAS_FOTOS) la foto va sola a la papelera del Drive, salvo que un administrador la marque "Conservar".
 * La marca es la estrella de Drive ("Destacados"): también se puede poner o sacar desde ahí. El registro no se borra nunca.
 */

var FOTO_MAX = 4000000; // letras en base64 (unos 3 MB); la pantalla ya la manda achicada
var FOTOS_POR_NOCHE = 200; // para no pasar el tiempo que da Google
var FOTO_MINUTOS = 360; // tiempo para guardar el registro después de sacar la foto

function linkFoto_(id) { return 'https://drive.google.com/file/d/' + id + '/view'; }
function idFoto_(link) { return (/^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view$/.exec(texto_(link)) || [])[1] || ''; }

/** Quién pide y en qué planilla. Corta con un error si no tiene permiso o la planilla no lleva fotos. */
function contextoFoto_(p, ses) {
  var cfg = config_();
  var pl = planillaPermitida_(cfg, p.planillaId, ses);
  var op = operador_(p, ses);
  operarioDelSector_(pl, op, ses);
  var campos = camposDe_(cfg, pl.id, 'fila').filter(function (c) { return c.tipo === 'foto'; });
  if (!campos.length) throw errorUsuario_('Esta planilla no lleva fotos.');
  return { pl: pl, op: op, campos: campos };
}

/** Recibe la foto recién sacada y devuelve su link, que después se guarda con el registro. */
function accSubirFoto_(p, ses) {
  var ctx = contextoFoto_(p, ses);
  var b64 = String(p.foto || '').replace(/^data:image\/jpeg;base64,/, '');
  if (b64.length > FOTO_MAX) throw errorUsuario_('La foto es demasiado grande.');
  if (b64.indexOf('/9j/') !== 0 || !/^[A-Za-z0-9+\/]+=*$/.test(b64)) throw errorUsuario_('Ese archivo no es una foto. Probá de nuevo.'); // así empiezan los JPG
  var ahora = new Date();
  var candado = tomarCandado_(); // que dos tablets no creen la misma carpeta a la vez
  try {
    var carpeta = subcarpeta_('CARPETA_FOTOS', 'Fotos', Utilities.formatDate(ahora, zona_(), 'yyyy-MM'), true);
  } finally { candado.releaseLock(); }
  var nombre = [Utilities.formatDate(ahora, zona_(), 'yyyy-MM-dd HH.mm.ss'), ctx.pl.nombre, texto_(p.detalle).replace(/[\\\/\r\n]/g, ' ').slice(0, 60), ctx.op.nombre]
    .filter(String).join(' - ') + '.jpg';
  var archivo = Drive.Files.create({ name: nombre, parents: [carpeta.id], mimeType: 'image/jpeg' },
    Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', nombre), { fields: 'id' });
  CacheService.getScriptCache().put('foto_' + archivo.id, ctx.pl.id, FOTO_MINUTOS * 60);
  return { link: linkFoto_(archivo.id) };
}

/** En un registro solo entra la foto que ya tenía o una que se acaba de subir para esa planilla. */
function convertirFoto_(c, s, anterior) {
  if (s === texto_(anterior)) return s;
  var id = idFoto_(s);
  if (!id || CacheService.getScriptCache().get('foto_' + id) !== c.planilla) {
    throw errorUsuario_('"' + c.etiqueta + '": hay que volver a sacar la foto');
  }
  return s;
}

/** El id de la foto, solo si es de un registro de esa planilla (o recién sacada para ella). */
function fotoPedida_(ctx, p) {
  var id = idFoto_(p.link);
  var esDeLaPlanilla = id && (CacheService.getScriptCache().get('foto_' + id) === ctx.pl.id || fotoEnRegistros_(ctx, linkFoto_(id)));
  if (!esDeLaPlanilla) throw errorUsuario_('No se encontró esa foto.');
  return id;
}

/** { conservar, papelera, vence: último día que se guarda } */
function estadoFoto_(id) {
  var a;
  try {
    a = Drive.Files.get(id, { fields: 'id,starred,trashed,createdTime' });
  } catch (e) {
    throw errorUsuario_('Esta foto ya no está: las fotos se borran a los ' + AJUSTES.DIAS_FOTOS + ' días si no se marcan "Conservar". Los datos del registro siguen guardados.');
  }
  return {
    conservar: !!a.starred, papelera: !!a.trashed,
    vence: sumarDias_(Utilities.formatDate(new Date(a.createdTime), zona_(), 'yyyy-MM-dd'), AJUSTES.DIAS_FOTOS)
  };
}

/** Un administrador marca una foto para que no se borre (si ya estaba en la papelera, la recupera) o le saca la marca. */
function accConservarFoto_(p, ses) {
  var ctx = contextoFoto_(p, ses);
  var id = fotoPedida_(ctx, p);
  estadoFoto_(id); // corta si ya no existe
  Drive.Files.update(p.conservar ? { starred: true, trashed: false } : { starred: false }, id);
  hoja_(HOJAS.HISTORIAL).appendRow([new Date(), ses.nombre + ' (' + ses.email + ')', ctx.pl.codigo, '', 'Foto',
    p.conservar ? 'Se borra sola' : 'Conservar', p.conservar ? 'Conservar' : 'Se borra sola', linkFoto_(id)]);
  return estadoFoto_(id);
}

/** Todas las noches: manda a la papelera las fotos vencidas sin marcar. Solo mira dentro de la carpeta de fotos de la app. */
function borrarFotosViejas_() {
  var raiz = PropertiesService.getScriptProperties().getProperty('CARPETA_FOTOS');
  if (!raiz) return 0;
  var limite = claveADate_(sumarDias_(hoyClave_(), -AJUSTES.DIAS_FOTOS)).toISOString();
  var borradas = 0;
  var meses = Drive.Files.list({ q: "'" + raiz + "' in parents and trashed = false and mimeType = '" + TIPO_CARPETA + "'", fields: 'files(id,name)', pageSize: 1000 }).files || [];
  meses.forEach(function (mes) {
    if (borradas >= FOTOS_POR_NOCHE) return; // las que falten, la noche siguiente
    var fotos = Drive.Files.list({
      q: "'" + mes.id + "' in parents and trashed = false and mimeType = 'image/jpeg' and starred = false and createdTime < '" + limite + "'",
      fields: 'files(id)', pageSize: FOTOS_POR_NOCHE - borradas
    }).files || [];
    fotos.forEach(function (f) { Drive.Files.update({ trashed: true }, f.id); borradas++; });
  });
  if (borradas) {
    hoja_(HOJAS.HISTORIAL).appendRow([new Date(), 'Automático', '', '', 'Fotos', '', borradas + ' a la papelera', 'Pasaron ' + AJUSTES.DIAS_FOTOS + ' días y no estaban marcadas "Conservar"']);
  }
  return borradas;
}

/** Devuelve la foto para verla en la pantalla. */
function accVerFoto_(p, ses) {
  var id = fotoPedida_(contextoFoto_(p, ses), p);
  var estado = estadoFoto_(id);
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '?alt=media',
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw errorUsuario_('No se pudo abrir la foto. Puede que la hayan borrado del Drive.');
  return { foto: 'data:image/jpeg;base64,' + Utilities.base64Encode(r.getContent()), estado: estado };
}

function fotoEnRegistros_(ctx, link) {
  var sh = libro_().getSheetByName(ctx.pl.hoja);
  if (!sh || sh.getLastRow() < 2) return false;
  var mapa = mapaColumnas_(sh).mapa;
  return ctx.campos.some(function (c) {
    return c.etiqueta in mapa && sh.getRange(2, mapa[c.etiqueta] + 1, sh.getLastRow() - 1, 1).getValues()
      .some(function (f) { return texto_(f[0]) === link; });
  });
}
