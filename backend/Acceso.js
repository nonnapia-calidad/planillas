/**
 * Control de acceso:
 *  1) La tablet (o el administrador) inicia sesión con Google. Se verifica el comprobante
 *     de Google y que la cuenta esté habilitada (hoja Dispositivos o administrador en Usuarios).
 *  2) Cada operario se identifica con su nombre y su PIN personal.
 * Los PIN nunca se guardan tal cual: se guarda una "huella" (HMAC-SHA256 con sal y una clave
 * secreta que está en las Propiedades del script, no en el Sheet).
 */

/* ---------- Sesión de la tablet / administrador ---------- */

function accIniciarSesion_(p) {
  var info = verificarTokenGoogle_(p.idToken);
  var email = String(info.email).toLowerCase();
  var datos = permisoDeCuenta_(email);
  if (!datos) {
    throw errorUsuario_('Acceso denegado: la cuenta ' + email + ' no está autorizada para usar la app. ' +
      'Pedile a un administrador que la habilite.', 'DENEGADO');
  }
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var duracion = datos.tipo === 'admin'
    ? AJUSTES.HORAS_SESION_ADMIN * 3600 * 1000
    : AJUSTES.DIAS_SESION_TABLET * 24 * 3600 * 1000;
  var sesion = { email: email, tipo: datos.tipo, vence: Date.now() + duracion };
  var clave = 'ses_' + huella_(token);
  PropertiesService.getScriptProperties().setProperty(clave, JSON.stringify(sesion));
  limpiarSesionesVencidas_();
  return { sesion: token };
}

/** Devuelve {tipo, nombre, sector, usuarioId} si la cuenta puede entrar, o null. */
function permisoDeCuenta_(email) {
  var admin = usuarios_().filter(function (u) {
    return u.activo && u.rol === 'Administrador' && u.email === email;
  })[0];
  if (admin) return { tipo: 'admin', nombre: admin.nombre, sector: 'Todos', usuarioId: admin.id };
  var disp = dispositivos_().filter(function (d) { return d.activo && d.email === email; })[0];
  if (disp) return { tipo: 'tablet', nombre: disp.descripcion || disp.sector, sector: disp.sector || 'Todos' };
  return null;
}

function verificarTokenGoogle_(idToken) {
  if (!idToken) throw errorUsuario_('Falta el inicio de sesión de Google.', 'GOOGLE');
  var resp = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
    { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) {
    throw errorUsuario_('Google no confirmó el inicio de sesión. Probá de nuevo.', 'GOOGLE');
  }
  var t = JSON.parse(resp.getContentText());
  var emisorOk = t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com';
  if (t.aud !== AJUSTES.GOOGLE_CLIENT_ID || !emisorOk) {
    throw errorUsuario_('El inicio de sesión no corresponde a esta app.', 'GOOGLE');
  }
  if (String(t.email_verified) !== 'true') {
    throw errorUsuario_('La cuenta de Google no tiene el email verificado.', 'GOOGLE');
  }
  if (Number(t.exp) * 1000 < Date.now()) {
    throw errorUsuario_('El inicio de sesión venció. Probá de nuevo.', 'GOOGLE');
  }
  return t;
}

/** Controla la sesión en cada pedido, y que la cuenta siga habilitada. */
function sesionValida_(token) {
  if (!token) throw errorUsuario_('Hay que iniciar sesión.', 'SESION');
  var clave = 'ses_' + huella_(token);
  var cache = CacheService.getScriptCache();
  var texto = cache.get(clave);
  if (!texto) {
    texto = PropertiesService.getScriptProperties().getProperty(clave);
    if (texto) cache.put(clave, texto, 600);
  }
  if (!texto) throw errorUsuario_('La sesión terminó. Iniciá sesión de nuevo.', 'SESION');
  var s = JSON.parse(texto);
  if (s.vence < Date.now()) {
    borrarSesion_(clave);
    throw errorUsuario_('La sesión venció. Iniciá sesión de nuevo.', 'SESION');
  }
  var datos = permisoDeCuenta_(s.email);
  if (!datos) {
    borrarSesion_(clave);
    throw errorUsuario_('Acceso denegado: la cuenta ' + s.email + ' ya no está autorizada.', 'DENEGADO');
  }
  return {
    clave: clave, email: s.email, tipo: datos.tipo, nombre: datos.nombre,
    sector: datos.sector, usuarioId: datos.usuarioId || ''
  };
}

function accCerrarSesion_(p, ses) {
  borrarSesion_(ses.clave);
  return { cerrada: true };
}

function borrarSesion_(clave) {
  PropertiesService.getScriptProperties().deleteProperty(clave);
  CacheService.getScriptCache().remove(clave);
}

function limpiarSesionesVencidas_() {
  var props = PropertiesService.getScriptProperties();
  var todas = props.getProperties();
  Object.keys(todas).forEach(function (k) {
    if (k.indexOf('ses_') !== 0) return;
    try {
      if (JSON.parse(todas[k]).vence < Date.now()) props.deleteProperty(k);
    } catch (e) { props.deleteProperty(k); }
  });
}

/* ---------- Identificación del operario con PIN ---------- */

function accIdentificar_(p, ses) {
  if (ses.tipo === 'tablet') {
    var u = usuarios_().filter(function (x) { return x.id === String(p.usuarioId); })[0];
    if (u && !enSector_(u.sectores, ses.sector)) throw errorUsuario_(u.nombre + ' no trabaja en ' + ses.sector + '. Pedile a un administrador que le agregue el sector.', 'PERMISO');
  }
  var usuario = verificarPin_(p.usuarioId, p.pin);
  var token = Utilities.getUuid().replace(/-/g, '');
  var datos = { usuarioId: usuario.id, sesion: ses.clave };
  CacheService.getScriptCache().put('op_' + huella_(token), JSON.stringify(datos), AJUSTES.MINUTOS_OPERARIO * 60);
  return { operador: token, id: usuario.id, nombre: usuario.nombre, rol: usuario.rol, minutos: AJUSTES.MINUTOS_OPERARIO };
}

/** Quién está cargando: el administrador conectado, o el operario identificado con PIN. */
function operador_(p, ses) {
  if (ses.tipo === 'admin' && !p.operador) {
    return { id: ses.usuarioId, nombre: ses.nombre, rol: 'Administrador' };
  }
  if (!p.operador) throw errorUsuario_('Identificate con tu PIN para continuar.', 'OPERADOR');
  var cache = CacheService.getScriptCache();
  var clave = 'op_' + huella_(p.operador);
  var texto = cache.get(clave);
  if (!texto) throw errorUsuario_('Pasó mucho tiempo sin actividad: volvé a poner tu PIN.', 'OPERADOR');
  var datos = JSON.parse(texto);
  if (datos.sesion !== ses.clave) throw errorUsuario_('Volvé a poner tu PIN.', 'OPERADOR');
  var u = usuarios_().filter(function (x) { return x.id === datos.usuarioId; })[0];
  if (!u || !u.activo) throw errorUsuario_('Esa persona ya no está habilitada para cargar.', 'OPERADOR');
  if (ses.tipo === 'tablet' && !enSector_(u.sectores, ses.sector)) throw errorUsuario_(u.nombre + ' ya no trabaja en ' + ses.sector + '.', 'OPERADOR');
  cache.put(clave, texto, AJUSTES.MINUTOS_OPERARIO * 60); // renueva el tiempo
  return { id: u.id, nombre: u.nombre, rol: u.rol };
}

/** Controla el PIN con bloqueo por intentos fallidos. Devuelve el usuario. */
function verificarPin_(usuarioId, pin) {
  var cache = CacheService.getScriptCache();
  var claveIntentos = 'intentos_' + usuarioId;
  var intentos = Number(cache.get(claveIntentos) || 0);
  if (intentos >= AJUSTES.INTENTOS_PIN) {
    throw errorUsuario_('Demasiados intentos con PIN equivocado. Esperá ' + AJUSTES.MINUTOS_BLOQUEO +
      ' minutos o pedile a un administrador que te cambie el PIN.', 'BLOQUEADO');
  }
  var fila = leerTabla_(HOJAS.USUARIOS).filter(function (u) { return texto_(u['ID']) === String(usuarioId); })[0];
  if (!fila || !esSi_(fila['Activo'])) throw errorUsuario_('Esa persona no está habilitada.', 'PIN');
  if (!pinCorrecto_(pin, texto_(fila['PIN (protegido)']))) {
    intentos++;
    cache.put(claveIntentos, String(intentos), AJUSTES.MINUTOS_BLOQUEO * 60);
    var quedan = AJUSTES.INTENTOS_PIN - intentos;
    throw errorUsuario_(quedan > 0
      ? 'PIN incorrecto. Te quedan ' + quedan + ' intento' + (quedan === 1 ? '' : 's') + '.'
      : 'PIN incorrecto. Quedó bloqueado por ' + AJUSTES.MINUTOS_BLOQUEO + ' minutos.', 'PIN');
  }
  cache.remove(claveIntentos);
  return { id: texto_(fila['ID']), nombre: texto_(fila['Nombre']), rol: texto_(fila['Rol']) || 'Operario' };
}

function accCambiarMiPin_(p, ses) {
  var u = verificarPin_(p.usuarioId, p.pinActual);
  guardarPin_(u.id, p.pinNuevo);
  return { cambiado: true };
}

/* ---------- PIN protegido ---------- */

function validarFormatoPin_(pin) {
  if (!/^\d{4,6}$/.test(String(pin || ''))) throw errorUsuario_('El PIN tiene que tener entre 4 y 6 números.');
}

function huellaPin_(pin, sal) {
  var secreto = PropertiesService.getScriptProperties().getProperty('PIMIENTA');
  if (!secreto) throw new Error('Falta la clave secreta de los PIN: ejecutá "instalar".');
  var firma = Utilities.computeHmacSha256Signature(sal + ':' + String(pin), secreto);
  return Utilities.base64Encode(firma);
}

function protegerPin_(pin) {
  validarFormatoPin_(pin);
  var sal = Utilities.getUuid().replace(/-/g, '');
  return sal + '$' + huellaPin_(pin, sal);
}

function pinCorrecto_(pin, guardado) {
  var partes = String(guardado || '').split('$');
  if (partes.length !== 2 || !/^\d{4,6}$/.test(String(pin || ''))) return false;
  return huellaPin_(pin, partes[0]) === partes[1];
}

function guardarPin_(usuarioId, pinNuevo) {
  var protegido = protegerPin_(pinNuevo);
  var sh = hoja_(HOJAS.USUARIOS);
  var mc = mapaColumnas_(sh);
  var fila = leerTabla_(HOJAS.USUARIOS).filter(function (u) { return texto_(u['ID']) === String(usuarioId); })[0];
  if (!fila) throw errorUsuario_('No se encontró a esa persona.');
  sh.getRange(fila._fila, mc.mapa['PIN (protegido)'] + 1).setValue(protegido);
  sh.getRange(fila._fila, mc.mapa['Modificado el'] + 1).setValue(new Date());
  CacheService.getScriptCache().remove('intentos_' + usuarioId);
  borrarCache_();
}

/** Huella de un texto (para no guardar tokens tal cual). */
function huella_(s) {
  return Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)).replace(/=+$/, '');
}
