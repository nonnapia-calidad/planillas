/**
 * Administración de personas (Usuarios) y tablets (Dispositivos).
 * Solo para administradores conectados con su propio Gmail (lo controla despachar_).
 * Nunca se borra a nadie: se da de baja (Activo = NO) y los registros viejos conservan el nombre.
 */

function accAdminDatos_() {
  return {
    usuarios: usuarios_().slice().sort(function (a, b) {
      return (b.activo - a.activo) || a.nombre.localeCompare(b.nombre, 'es');
    }),
    dispositivos: dispositivos_(),
    sectores: ['Todos'].concat(sectoresConocidos_())
  };
}

function accAdminGuardarUsuario_(p, ses) {
  var nombre = texto_(p.nombre).replace(/\s+/g, ' ');
  var rol = p.rol === 'Administrador' ? 'Administrador' : 'Operario';
  var email = texto_(p.email).toLowerCase();
  if (nombre.length < 3) throw errorUsuario_('Escribí nombre y apellido.');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw errorUsuario_('El email no parece válido.');
  if (rol === 'Administrador' && !email) {
    throw errorUsuario_('Un administrador necesita su email de Google (para entrar a administrar y recibir alertas).');
  }
  var lista = usuarios_();
  var repetido = lista.filter(function (u) {
    return u.activo && u.id !== p.id && u.nombre.toLowerCase() === nombre.toLowerCase();
  })[0];
  if (repetido) throw errorUsuario_('Ya hay una persona activa con ese nombre. Agregá el segundo apellido o una inicial.');
  // Si no llegan sectores (pantalla vieja guardada en el navegador) se conservan los que tenía, o "Todos" si es nueva.
  var sinSectores = p.sectores === undefined || p.sectores === null;
  var sectores = sinSectores ? null : limpiarSectores_(p.sectores);

  var sh = hoja_(HOJAS.USUARIOS);
  var mc = asegurarColumnas_(sh, CABECERAS[HOJAS.USUARIOS]);
  var ahora = new Date();
  if (p.id) {
    var fila = leerTabla_(HOJAS.USUARIOS).filter(function (u) { return texto_(u['ID']) === String(p.id); })[0];
    if (!fila) throw errorUsuario_('No se encontró a esa persona.');
    if (texto_(fila['Rol']) === 'Administrador' && rol !== 'Administrador') controlarUltimoAdmin_(p.id);
    var nombreViejo = texto_(fila['Nombre']);
    sh.getRange(fila._fila, mc.mapa['Nombre'] + 1).setValue(nombre);
    sh.getRange(fila._fila, mc.mapa['Rol'] + 1).setValue(rol);
    sh.getRange(fila._fila, mc.mapa['Email'] + 1).setValue(email);
    if (!sinSectores) sh.getRange(fila._fila, mc.mapa['Sectores'] + 1).setValue(sectores);
    if (p.justifica !== undefined) sh.getRange(fila._fila, mc.mapa['Justifica desvíos'] + 1).setValue(p.justifica ? 'SÍ' : 'NO');
    sh.getRange(fila._fila, mc.mapa['Modificado el'] + 1).setValue(ahora);
    if (nombreViejo !== nombre) renombrarResponsable_(nombreViejo, nombre);
  } else {
    if (rol === 'Operario' || p.pin) validarFormatoPin_(p.pin);
    var nuevo = new Array(mc.ancho).fill('');
    nuevo[mc.mapa['ID']] = 'U' + generarId_();
    nuevo[mc.mapa['Nombre']] = nombre;
    nuevo[mc.mapa['Rol']] = rol;
    nuevo[mc.mapa['Email']] = email;
    nuevo[mc.mapa['Activo']] = 'SÍ';
    nuevo[mc.mapa['PIN (protegido)']] = p.pin ? protegerPin_(p.pin) : '';
    nuevo[mc.mapa['Creado el']] = ahora;
    nuevo[mc.mapa['Sectores']] = sectores || 'Todos';
    nuevo[mc.mapa['Justifica desvíos']] = p.justifica ? 'SÍ' : 'NO';
    sh.appendRow(nuevo);
    asegurarResponsable_(nombre);
  }
  borrarCache_();
  return accAdminDatos_();
}

/** Sectores elegidos para una persona: uno o varios, o "Todos". */
function limpiarSectores_(v) {
  var lista = (Array.isArray(v) ? v : texto_(v).split(',')).map(function (s) { return texto_(s).replace(/\s+/g, ' '); }).filter(String);
  if (!lista.length) throw errorUsuario_('Elegí al menos un sector (o "Todos").');
  if (lista.some(function (s) { return s.indexOf(',') >= 0; })) throw errorUsuario_('El nombre de un sector no puede tener comas.');
  if (lista.some(function (s) { return s.toLowerCase() === 'todos'; })) return 'Todos';
  var unicos = [];
  lista.forEach(function (s) { if (!unicos.some(function (x) { return x.toLowerCase() === s.toLowerCase(); })) unicos.push(s); });
  return unicos.join(', ');
}

function accAdminCambiarPin_(p) {
  guardarPin_(p.id, p.pin);
  return accAdminDatos_();
}

function accAdminActivarUsuario_(p, ses) {
  var fila = leerTabla_(HOJAS.USUARIOS).filter(function (u) { return texto_(u['ID']) === String(p.id); })[0];
  if (!fila) throw errorUsuario_('No se encontró a esa persona.');
  if (!p.activo) {
    if (String(p.id) === String(ses.usuarioId)) throw errorUsuario_('No podés darte de baja a vos misma/o.');
    if (texto_(fila['Rol']) === 'Administrador') controlarUltimoAdmin_(p.id);
  }
  var sh = hoja_(HOJAS.USUARIOS);
  var mc = mapaColumnas_(sh);
  sh.getRange(fila._fila, mc.mapa['Activo'] + 1).setValue(p.activo ? 'SÍ' : 'NO');
  sh.getRange(fila._fila, mc.mapa['Modificado el'] + 1).setValue(new Date());
  borrarCache_();
  return accAdminDatos_();
}

function controlarUltimoAdmin_(idQueCambia) {
  var otros = usuarios_().filter(function (u) {
    return u.activo && u.rol === 'Administrador' && u.email && u.id !== String(idQueCambia);
  });
  if (!otros.length) throw errorUsuario_('Tiene que quedar al menos un administrador activo con email.');
}

/** Toda persona dada de alta aparece también en la lista "Responsables" (para elegir Recibidor, etc.). */
function asegurarResponsable_(nombre) {
  var sh = hoja_(HOJAS.LISTAS);
  var filas = leerTabla_(HOJAS.LISTAS).filter(function (l) { return texto_(l['Lista']) === 'Responsables'; });
  var existe = filas.filter(function (l) { return texto_(l['Nombre']).toLowerCase() === nombre.toLowerCase(); })[0];
  var mc = mapaColumnas_(sh);
  if (existe) {
    if (!esSi_(existe['Activo'])) sh.getRange(existe._fila, mc.mapa['Activo'] + 1).setValue('SÍ');
    return;
  }
  var fila = new Array(mc.ancho).fill('');
  fila[mc.mapa['Lista']] = 'Responsables';
  fila[mc.mapa['ID']] = 'RESP' + generarId_();
  fila[mc.mapa['Nombre']] = nombre;
  fila[mc.mapa['Activo']] = 'SÍ';
  fila[mc.mapa['Orden']] = 999;
  sh.appendRow(fila);
}

/** Si se le cambia el nombre a una persona, su nombre viejo no queda como otro responsable más. */
function renombrarResponsable_(viejo, nombre) {
  var sh = hoja_(HOJAS.LISTAS), mc = mapaColumnas_(sh);
  var sigueEnUso = leerTabla_(HOJAS.USUARIOS).some(function (u) { return texto_(u['Nombre']).toLowerCase() === viejo.toLowerCase(); });
  var filas = leerTabla_(HOJAS.LISTAS).filter(function (l) { return texto_(l['Lista']) === 'Responsables'; });
  var conNombre = function (n) { return filas.filter(function (l) { return texto_(l['Nombre']).toLowerCase() === n.toLowerCase(); }); };
  var viejas = sigueEnUso ? [] : conNombre(viejo);
  if (viejas.length && !conNombre(nombre).length) sh.getRange(viejas.shift()._fila, mc.mapa['Nombre'] + 1).setValue(nombre);
  viejas.forEach(function (l) { sh.getRange(l._fila, mc.mapa['Activo'] + 1).setValue('NO'); });
  asegurarResponsable_(nombre);
}

function accAdminGuardarDispositivo_(p) {
  var email = texto_(p.email).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw errorUsuario_('El email de la tablet no parece válido.');
  // Uno o varios sectores (ej. una tablet compartida por Tinas y Pasteurizador), o "Todos".
  var sector = p.sectores !== undefined && p.sectores !== null ? limpiarSectores_(p.sectores) : (texto_(p.sector) || 'Todos');
  var sh = hoja_(HOJAS.DISPOSITIVOS);
  var mc = mapaColumnas_(sh);
  var fila = leerTabla_(HOJAS.DISPOSITIVOS).filter(function (d) { return texto_(d['Email']).toLowerCase() === email; })[0];
  if (fila) {
    sh.getRange(fila._fila, mc.mapa['Sector'] + 1).setValue(sector);
    sh.getRange(fila._fila, mc.mapa['Descripción'] + 1).setValue(texto_(p.descripcion));
  } else {
    var nueva = new Array(mc.ancho).fill('');
    nueva[mc.mapa['Email']] = email;
    nueva[mc.mapa['Sector']] = sector;
    nueva[mc.mapa['Descripción']] = texto_(p.descripcion);
    nueva[mc.mapa['Activo']] = 'SÍ';
    nueva[mc.mapa['Creado el']] = new Date();
    sh.appendRow(nueva);
  }
  borrarCache_();
  return accAdminDatos_();
}

function accAdminActivarDispositivo_(p) {
  var email = texto_(p.email).toLowerCase();
  var fila = leerTabla_(HOJAS.DISPOSITIVOS).filter(function (d) { return texto_(d['Email']).toLowerCase() === email; })[0];
  if (!fila) throw errorUsuario_('No se encontró esa tablet.');
  var sh = hoja_(HOJAS.DISPOSITIVOS);
  var mc = mapaColumnas_(sh);
  sh.getRange(fila._fila, mc.mapa['Activo'] + 1).setValue(p.activo ? 'SÍ' : 'NO');
  borrarCache_();
  return accAdminDatos_();
}
