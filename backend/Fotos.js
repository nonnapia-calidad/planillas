/**
 * Campos de tipo "Foto" (ej. Ekomilk): la foto se guarda en el Drive de la cuenta de la empresa y en el Sheet queda el link.
 * El archivo no se comparte con nadie: las tablets lo ven a través del servidor, que controla el permiso en cada pedido.
 */

var FOTO_MAX = 4000000; // letras en base64 (unos 3 MB); la pantalla ya la manda achicada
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
    var carpeta = subcarpeta_('CARPETA_FOTOS', 'Fotos', Utilities.formatDate(ahora, zona_(), 'yyyy-MM'));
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

/** Devuelve la foto para verla en la pantalla, solo si es de un registro de esa planilla. */
function accVerFoto_(p, ses) {
  var ctx = contextoFoto_(p, ses);
  var id = idFoto_(p.link);
  var esDeLaPlanilla = id && (CacheService.getScriptCache().get('foto_' + id) === ctx.pl.id || fotoEnRegistros_(ctx, linkFoto_(id)));
  if (!esDeLaPlanilla) throw errorUsuario_('No se encontró esa foto.');
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '?alt=media',
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw errorUsuario_('No se pudo abrir la foto. Puede que la hayan borrado del Drive.');
  return { foto: 'data:image/jpeg;base64,' + Utilities.base64Encode(r.getContent()) };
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
