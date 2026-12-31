/*
 * Planillas Nonna Pía — pantalla de la app.
 * Toda la seguridad la controla el servidor; esta pantalla solo muestra y envía datos.
 * Desarrollado por M. Cattani.
 */
'use strict';

var $app = document.getElementById('app');
var $enc = document.getElementById('encabezado');
var $modal = document.getElementById('modal');
var $aviso = document.getElementById('aviso');

var E = {
  sesion: localStorage.getItem('np_sesion') || '',
  info: null,          // datos de la sesión y lista de planillas
  operador: null,      // persona identificada con PIN { token, id, nombre, minutos, vence }
  planilla: null,      // planilla abierta
  admin: null,         // datos de administración
  fotos: {},           // fotos ya vistas o sacadas (link → imagen); se olvidan al volver al inicio
  estadoFotos: {},     // link → si se conserva o hasta cuándo queda
  sucio: false         // hay cambios sin guardar
};

document.title = CONFIG.APP_NOMBRE;

/* ================= Utilidades ================= */

function esc(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function fechaLarga(clave) {
  var p = clave.split('-').map(Number);
  var t = new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function cargando(texto) {
  $app.innerHTML = '<div class="cargando"><div class="ruedita"></div>' + esc(texto || 'Cargando…') + '</div>';
}

var temporizadorAviso = null;
function aviso(texto, tipo) {
  $aviso.textContent = texto;
  $aviso.className = 'aviso ' + (tipo || '');
  $aviso.hidden = false;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(function () { $aviso.hidden = true; }, tipo === 'error' ? 8000 : 3500);
}
$aviso.addEventListener('click', function () { $aviso.hidden = true; });

function modal(html, alMontar) {
  $modal.innerHTML = '<div class="modal" role="dialog" aria-modal="true">' + html + '</div>';
  $modal.hidden = false;
  var cancelar = $modal.querySelector('[data-m="cancelar"]');
  if (cancelar) cancelar.onclick = cerrarModal;
  if (alMontar) alMontar($modal.firstChild);
}
function cerrarModal() { $modal.hidden = true; $modal.innerHTML = ''; }

/** Final de los formularios: lugar para el error y los botones. */
function pieFormulario(textoGuardar) {
  return '<p class="msj-error form-error"></p>' +
    '<div class="fila-botones"><button type="button" class="boton secundario" data-m="cancelar">Cancelar</button>' +
    '<button type="submit" class="boton principal">' + textoGuardar + '</button></div></form>';
}

function confirmar(texto, textoSi, alAceptar, peligro) {
  modal('<p class="modal-texto">' + esc(texto) + '</p><div class="fila-botones">' +
    '<button class="boton secundario" data-m="no">Cancelar</button>' +
    '<button class="boton ' + (peligro ? 'peligro' : 'principal') + '" data-m="si">' + esc(textoSi) + '</button></div>',
    function (m) {
      m.querySelector('[data-m="no"]').onclick = cerrarModal;
      m.querySelector('[data-m="si"]').onclick = function () { cerrarModal(); alAceptar(); };
    });
}

function mensajeModal(titulo, texto, clase) {
  modal('<h2 class="' + (clase || '') + '">' + esc(titulo) + '</h2><p class="modal-texto pre">' + esc(texto) + '</p>' +
    '<div class="fila-botones"><button class="boton principal" data-m="ok">Entendido</button></div>',
    function (m) { m.querySelector('[data-m="ok"]').onclick = cerrarModal; });
}

/* ================= Comunicación con el servidor ================= */

function api(accion, datos) {
  if (!CONFIG.API_URL || CONFIG.API_URL.indexOf('PEGAR') >= 0) {
    return Promise.reject(new Error('Falta configurar la dirección del servidor (API_URL en config.js).'));
  }
  var cuerpo = Object.assign({ accion: accion, sesion: E.sesion, operador: E.operador ? E.operador.token : '' }, datos || {});
  // Se envía como texto simple para que el navegador no haga un pedido previo (CORS).
  return fetch(CONFIG.API_URL, { method: 'POST', body: JSON.stringify(cuerpo) })
    .catch(function () { throw new Error('No hay conexión con el servidor. Revisá el wifi y probá de nuevo.'); })
    .then(function (resp) {
      return resp.json().catch(function () { throw new Error('El servidor respondió algo inesperado. Probá de nuevo en un momento.'); });
    })
    .then(function (r) {
      if (!r.ok) {
        var err = new Error(r.error || 'Error desconocido.');
        err.codigo = r.codigo || '';
        if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') olvidarSesion();
        if (err.codigo === 'OPERADOR') { E.operador = null; pintarEncabezado(); }
        throw err;
      }
      if (E.operador) E.operador.vence = Date.now() + E.operador.minutos * 60000;
      return r.datos;
    });
}

function olvidarSesion() {
  E.sesion = ''; E.operador = null; E.info = null;
  localStorage.removeItem('np_sesion');
}

/** Muestra un error de la forma que corresponda. */
function manejarError(err) {
  if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return mostrarIngreso(err.message, true);
  aviso(err.message, 'error');
}

/* ================= Ingreso con Google ================= */

function mostrarIngreso(mensaje, esError) {
  $enc.hidden = true;
  E.planilla = null;
  var falta = !CONFIG.GOOGLE_CLIENT_ID || CONFIG.GOOGLE_CLIENT_ID.indexOf('PEGAR') >= 0;
  $app.innerHTML =
    '<section class="ingreso">' +
    '<img src="img/logo.png" alt="Nonna Pía" class="logo-grande">' +
    '<h1>' + esc(CONFIG.APP_NOMBRE) + '</h1>' +
    (mensaje ? '<p class="' + (esError ? 'msj-error' : 'msj') + '">' + esc(mensaje) + '</p>' : '') +
    (falta
      ? '<p class="msj-error">Falta configurar el inicio de sesión con Google (GOOGLE_CLIENT_ID en config.js).</p>'
      : '<p>Iniciá sesión con la cuenta de Google autorizada de esta tablet, o con tu cuenta de administrador.</p>' +
        '<div id="boton-google" class="boton-google"></div>') +
    '<p class="chico">¿No podés entrar? Avisale a un administrador.</p>' +
    '<p class="credito">Desarrollado por M. Cattani</p>' +
    '</section>';
  if (!falta) prepararGoogle(0);
}

function prepararGoogle(intentos) {
  if (!window.google || !google.accounts || !google.accounts.id) {
    if (intentos > 60) { aviso('No se pudo cargar el inicio de sesión de Google. Revisá la conexión y recargá la página.', 'error'); return; }
    setTimeout(function () { prepararGoogle(intentos + 1); }, 250);
    return;
  }
  google.accounts.id.initialize({ client_id: CONFIG.GOOGLE_CLIENT_ID, callback: alIniciarConGoogle, auto_select: false });
  var lugar = document.getElementById('boton-google');
  if (lugar) {
    google.accounts.id.renderButton(lugar, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', locale: 'es-419', width: 300 });
  }
}

function alIniciarConGoogle(respuesta) {
  cargando('Verificando la cuenta…');
  api('iniciarSesion', { idToken: respuesta.credential })
    .then(function (d) {
      E.sesion = d.sesion;
      localStorage.setItem('np_sesion', d.sesion);
      cargarInicio();
    })
    .catch(function (err) {
      if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
      mostrarIngreso(err.message, true);
    });
}

/* ================= Encabezado y menú ================= */

function pintarEncabezado() {
  if (!E.info) { $enc.hidden = true; return; }
  var i = E.info;
  var quien = i.tipo === 'admin' ? 'Administración · ' + i.nombre : (i.nombre || 'Sector ' + i.sector);
  $enc.hidden = false;
  $enc.innerHTML =
    '<button class="enc-logo" data-accion="inicio" aria-label="Ir al inicio"><img src="img/logo.png" alt=""><span>' + esc(CONFIG.APP_NOMBRE) + '</span></button>' +
    '<div class="enc-info"><div>' + esc(quien) + '</div>' +
    (E.operador ? '<div class="enc-operador">👤 ' + esc(E.operador.nombre) + '</div>' : '') + '</div>' +
    '<button class="enc-ayuda" data-accion="ayuda">❓ <span>Ayuda</span></button>' +
    '<button class="enc-menu" data-accion="menu" aria-label="Menú">☰</button>';
}

function abrirMenu() {
  var i = E.info;
  var opciones = '<button class="boton grande" data-m="inicio">🏠 Inicio</button>';
  if (i.tipo === 'tablet') {
    if (E.operador) opciones += '<button class="boton grande" data-m="otra">👤 Cambiar de persona</button>';
    opciones += '<button class="boton grande" data-m="pin">🔑 Cambiar mi PIN</button>';
  }
  if (i.tipo === 'admin') opciones += '<button class="boton grande" data-m="admin">⚙ Administración</button>';
  opciones += '<button class="boton grande" data-m="recargar">🔄 Actualizar</button>';
  opciones += '<button class="boton grande secundario" data-m="salir">' +
    (i.tipo === 'admin' ? '🚪 Cerrar sesión' : '🚪 Desconectar esta tablet') + '</button>';
  modal('<h2>Menú</h2><div class="menu-opciones">' + opciones + '</div>' +
    '<div class="fila-botones"><button class="boton secundario" data-m="cerrar">Cerrar</button></div>',
    function (m) {
      m.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-m]');
        if (!b) return;
        var que = b.getAttribute('data-m');
        cerrarModal();
        if (que === 'inicio') salirDePlanilla(pintarInicio);
        if (que === 'otra') { E.operador = null; pintarEncabezado(); salirDePlanilla(pintarInicio); }
        if (que === 'pin') cambiarMiPin();
        if (que === 'admin') salirDePlanilla(function () { abrirAdmin('personas'); });
        if (que === 'recargar') location.reload();
        if (que === 'salir') {
          confirmar(i.tipo === 'admin' ? '¿Cerrar la sesión?' :
            '¿Desconectar esta tablet? Para volver a usarla, un administrador tiene que iniciar sesión de nuevo con la cuenta de Google de la tablet.',
            i.tipo === 'admin' ? 'Cerrar sesión' : 'Desconectar', cerrarSesion, true);
        }
      });
    });
}

/* ================= Ayuda (los textos están en ayuda.js) ================= */

/** Si hay una planilla abierta, primero explica esa; abajo, las preguntas comunes con un buscador. */
function abrirAyuda() {
  var d = $app.querySelector('.planilla') ? E.planilla : null;
  var id = d && d.planilla.id;
  var preguntas = AYUDA_PREGUNTAS.filter(function (x) { return !x.solo || x.solo.indexOf(id) >= 0; });
  modal('<h2>❓ Ayuda</h2>' + (d ? ayudaDePlanilla(d) : '<p>Para ver cómo se completa una planilla, abrila y tocá Ayuda ahí.</p>') +
    '<h3>Preguntas comunes</h3>' +
    '<input type="search" class="ctl" data-m="buscar" placeholder="🔎 Buscar: guardar, PIN, imprimir…" aria-label="Buscar en las preguntas">' +
    preguntas.map(function (x) {
      return '<details class="ayuda-item"><summary>' + esc(x.p) + '</summary>' + parrafos(x.r) + '</details>';
    }).join('') +
    '<p class="ayuda-nada" hidden>No encontré esa pregunta. Probá con otra palabra o consultá a un administrador.</p>' +
    '<div class="fila-botones ayuda-pie"><button class="boton principal" data-m="cancelar">Cerrar</button></div>',
    function (m) {
      m.querySelector('[data-m="buscar"]').addEventListener('input', function (ev) {
        var palabras = paraBuscar(ev.target.value).split(/\s+/).filter(String), quedan = 0;
        m.querySelectorAll('.ayuda-item').forEach(function (x) {
          var texto = paraBuscar(x.textContent);
          x.hidden = !palabras.every(function (p) { return texto.indexOf(p) >= 0; });
          if (!x.hidden) quedan++;
        });
        m.querySelector('.ayuda-nada').hidden = quedan > 0;
      });
    });
}

function parrafos(lista) { return lista.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join(''); }

function ayudaDePlanilla(d) {
  var pasos = (AYUDA_PLANILLAS[d.planilla.id] || AYUDA_FORMAS[d.planilla.forma] || []).concat('Al terminar tocá 💾 Guardar y esperá que diga "Guardado ✓".');
  var casilleros = d.campos.filter(function (c) { return !(d.planilla.forma === 'control' && c.tipo === 'si_no'); });
  return '<h3>Cómo completar ' + esc(d.planilla.nombre) + '</h3>' +
    '<ol class="ayuda-pasos">' + pasos.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>' +
    '<details class="ayuda-campos"><summary>Qué va en cada casillero</summary><ul>' + casilleros.map(function (c) {
      return '<li><b>' + esc(c.etiqueta) + '</b>: ' + esc(ayudaDeCampo(c, d.campos)) + '</li>';
    }).join('') + '</ul></details>';
}

/** Explicación de un casillero, armada con su configuración: si un administrador la cambia, la ayuda cambia sola. */
function ayudaDeCampo(c, campos) {
  if (c.vieneDe) return c.vieneDe === 'quesos.rnpa' ? 'lo completa la app según el queso.' : 'lo completa la app.';
  if (c.subgrupo) return 'primero elegí el queso; acá aparecen solo sus subgrupos. Si ese queso no tiene, no se completa.';
  if (c.firmaPosterior) return 'es una firma. Se puede poner después.';
  if (c.horaBoton) return 'tocá el botón ⏱ en el momento en que pasa.';
  var que = {
    numero: 'un número', hora: 'la hora', fecha: 'la fecha', foto: 'una foto', si_no: 'tocá Sí o No',
    cumple: 'tocá Cumple o No cumple', neg_pos: 'tocá Negativo o Positivo',
    lista: c.varios ? 'elegí a una o más personas' : c.libre ? 'escribilo, o elegilo de los que aparecen' : c.fijas ? 'elegí ' + c.opciones.join(' / ') : 'elegí de la lista'
  }[c.tipo] || 'escribilo';
  var notas = [];
  var otros = c.grupo ? campos.filter(function (o) { return o.grupo === c.grupo && o.id !== c.id; }).map(tituloColumna) : [];
  if (otros.length) notas.push('Se puede completar junto con ' + otros.join(' y ') + '. Al menos uno es obligatorio.');
  else if (!c.obligatorio) notas.push('Es opcional.');
  if (c.valorInicial === 'operador') notas.push('Ya viene tu nombre; si no corresponde, cambialo.');
  if (c.mostrarSi) notas.push('Solo se completa en algunos casos: si está gris, no va.');
  if (c.completaDespues) notas.push('Se puede completar después.');
  return que + '.' + (notas.length ? ' ' + notas.join(' ') : '');
}

function cerrarSesion() {
  api('cerrarSesion').catch(function () {}).then(function () {
    olvidarSesion();
    if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
    mostrarIngreso('Sesión cerrada.');
  });
}

/* ================= Inicio: lista de planillas ================= */

function cargarInicio() {
  if (!E.sesion) return mostrarIngreso();
  cargando('Cargando planillas…');
  api('estado')
    .then(function (d) { E.info = d; E.infoVieja = false; pintarInicio(); })
    .catch(manejarError);
}

function pintarInicio() {
  if (!E.info || E.infoVieja) return cargarInicio(); // cambió la configuración: se vuelve a pedir
  E.planilla = null; E.sucio = false; E.fotos = {}; E.estadoFotos = {};
  pintarEncabezado();
  var grupos = {}, orden = [];
  var yaGrupo = {};
  E.info.planillas.forEach(function (p) {
    if (!grupos[p.sector]) { grupos[p.sector] = []; orden.push(p.sector); }
    // Las planillas de un grupo (ej. POES: Pre-op, Op y Post-op) van en una sola tarjeta.
    if (p.grupo) {
      if (yaGrupo[p.grupo]) return;
      yaGrupo[p.grupo] = true;
      p = { grupo: p.grupo, partes: hermanas(p) };
    }
    grupos[p.sector || p.partes[0].sector].push(p);
  });
  var html = orden.map(function (s) {
    return '<h3 class="sector">' + esc(s) + '</h3><div class="lista-planillas">' + grupos[s].map(tarjetaPlanilla).join('') + '</div>';
  }).join('');
  $app.innerHTML = '<section class="inicio">' +
    '<h2>' + esc(fechaLarga(E.info.hoy)) + '</h2>' +
    (html || '<p class="msj">No hay planillas habilitadas para esta tablet.</p>') +
    (E.info.tipo === 'admin' ? '<button class="boton secundario grande" data-accion="admin">⚙ Administración: personas, tablets, planillas y listas</button>' : '') +
    '</section>';
}

/** Las planillas del mismo grupo (las pestañas de un POES), en orden. */
function hermanas(p) {
  return E.info.planillas.filter(function (x) { return p.grupo && x.grupo === p.grupo; });
}

function tarjetaGrupo(g) {
  var partes = g.partes;
  var pendientes = partes.filter(function (p) { return p.hoy.pendiente; }).length;
  // naranja si falta cualquier parte que se hace todos los días; verde cuando están todas (las de registros libres no cuentan)
  var diarias = partes.filter(function (p) { return p.forma !== 'filas'; }).length;
  var clase = pendientes ? 'pendiente' : (diarias ? 'completa' : 'en-curso');
  return '<button class="tarjeta-planilla ' + clase + '" data-accion="abrir" data-id="' + esc(partes[0].id) + '">' +
    '<span class="codigo">' + esc(partes[0].codigo) + '</span>' +
    '<span class="nombre">' + esc(g.grupo) + '</span>' +
    '<span class="estado estado-partes">' + partes.map(function (p) {
      var h = p.hoy;
      return '<span class="' + (h.pendiente ? 'parte-pendiente' : (h.cargados ? 'parte-ok' : 'parte-nada')) + '">' + esc(p.pestana || p.nombre) + ': ' +
        (h.pendiente ? '● pendiente' : (p.forma === 'control' ? '✓' : esc(h.texto.replace(' hoy', '')))) + '</span>';
    }).join('') + '</span></button>';
}

function tarjetaPlanilla(p) {
  if (p.partes) return tarjetaGrupo(p);
  var h = p.hoy;
  var clase = h.pendiente ? 'pendiente' : (h.completa ? 'completa' : (h.cargados ? 'en-curso' : 'sin-registros'));
  return '<button class="tarjeta-planilla ' + clase + '" data-accion="abrir" data-id="' + esc(p.id) + '">' +
    '<span class="codigo">' + esc(p.codigo) + '</span>' +
    '<span class="nombre">' + esc(p.nombre) + '</span>' +
    '<span class="estado">' + (h.pendiente ? '● ' : '') + esc(h.texto) + '</span></button>';
}

/* ================= Identificación del operario (nombre + PIN) ================= */

function operadorVigente() {
  return E.info && (E.info.tipo === 'admin' || (E.operador && E.operador.vence > Date.now()));
}

/** Muestra los nombres para tocar el propio; después ejecuta luego(persona). */
function elegirPersona(titulo, luego, personas) {
  personas = personas || E.info.personas || [];
  modal('<h2>' + titulo + '</h2><p>Tocá tu nombre.</p>' +
    '<div class="grilla-personas">' + (personas.map(function (p) {
      return '<button class="boton-persona" data-id="' + esc(p.id) + '">' + esc(p.nombre) + '</button>';
    }).join('') || '<p class="msj-error">No hay personas cargadas. Pedile a un administrador que dé de alta al personal.</p>') + '</div>' +
    '<div class="fila-botones"><button class="boton secundario" data-m="cancelar">Cancelar</button></div>',
    function (m) {
      m.addEventListener('click', function (ev) {
        var b = ev.target.closest('.boton-persona');
        if (b) luego(personas.filter(function (p) { return p.id === b.getAttribute('data-id'); })[0]);
      });
    });
}

/** Pide nombre y PIN; al terminar ejecuta "luego". */
function identificar(luego) {
  elegirPersona('¿Quién está cargando?', function (persona) {
    tecladoPin(persona.nombre, 'Ingresá tu PIN', function (pin) {
      return api('identificar', { usuarioId: persona.id, pin: pin }).then(function (d) {
        E.operador = { token: d.operador, id: d.id, nombre: d.nombre, minutos: d.minutos, vence: Date.now() + d.minutos * 60000 };
        cerrarModal();
        pintarEncabezado();
        aviso('Hola, ' + d.nombre + '.', 'ok');
        if (luego) luego();
      });
    });
  });
}

/** Teclado numérico grande. alConfirmar(pin) devuelve una promesa; si falla, se muestra el error. */
function tecladoPin(titulo, subtitulo, alConfirmar) {
  var pin = '';
  var teclas = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return '<button data-t="' + n + '">' + n + '</button>'; }).join('') +
    '<button data-t="borrar" aria-label="Borrar">⌫</button><button data-t="0">0</button><button data-t="ok" class="ok">OK</button>';
  modal('<h2>' + esc(titulo) + '</h2><p>' + esc(subtitulo) + '</p>' +
    '<div class="pin-puntos" aria-live="polite"></div><p class="msj-error pin-error"></p>' +
    '<div class="teclado">' + teclas + '</div>' +
    '<div class="fila-botones"><button class="boton secundario" data-t="cancelar">Cancelar</button></div>',
    function (m) {
      var puntos = m.querySelector('.pin-puntos'), error = m.querySelector('.pin-error');
      var pintar = function () { puntos.textContent = pin.length ? '●'.repeat(pin.length) : '—'; };
      pintar();
      var ocupado = false;
      var tecla = function (t) {
        if (ocupado) return;
        if (t === 'cancelar') return cerrarModal();
        if (t === 'borrar') pin = pin.slice(0, -1);
        else if (t === 'ok') {
          if (pin.length < 4) { error.textContent = 'El PIN tiene entre 4 y 6 números.'; return; }
          ocupado = true; error.textContent = ''; puntos.textContent = 'Verificando…';
          Promise.resolve(alConfirmar(pin)).catch(function (err) {
            error.textContent = err.message; pin = ''; pintar();
          }).then(function () { ocupado = false; });
          return;
        } else if (pin.length < 6) pin += t;
        error.textContent = '';
        pintar();
      };
      m.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-t]');
        if (b) tecla(b.getAttribute('data-t'));
      });
      m.tabIndex = -1; m.focus();
      m.addEventListener('keydown', function (ev) {
        if (/^\d$/.test(ev.key)) tecla(ev.key);
        else if (ev.key === 'Backspace') tecla('borrar');
        else if (ev.key === 'Enter') tecla('ok');
        else if (ev.key === 'Escape') tecla('cancelar');
      });
    });
}

function cambiarMiPin() {
  elegirPersona('Cambiar mi PIN', function (persona) {
    tecladoPin(persona.nombre, 'Ingresá tu PIN ACTUAL', function (actual) {
      tecladoPin('PIN nuevo', 'Elegí un PIN nuevo (4 a 6 números)', function (nuevo) {
        tecladoPin('Repetí el PIN nuevo', 'Escribilo otra vez para confirmar', function (repetido) {
          if (repetido !== nuevo) return Promise.reject(new Error('No coincide con el PIN nuevo. Probá de nuevo.'));
          return api('cambiarMiPin', { usuarioId: persona.id, pinActual: actual, pinNuevo: nuevo }).then(function () {
            cerrarModal(); aviso('PIN cambiado ✓', 'ok');
          }).catch(function (err) {
            cerrarModal(); mensajeModal('No se pudo cambiar el PIN', err.message, 'texto-error');
          });
        });
      });
    });
  });
}

/* ================= Planilla ================= */

function abrirPlanilla(id, fecha) {
  var seguir = function () {
    cargando('Abriendo planilla…');
    api('abrirPlanilla', { planillaId: id, fecha: fecha })
      .then(function (d) { E.planilla = d; E.sucio = false; pintarPlanilla(); })
      .catch(function (err) {
        if (err.codigo === 'OPERADOR') { pintarInicio(); return identificar(function () { abrirPlanilla(id, fecha); }); }
        if (E.info) pintarInicio();
        manejarError(err);
      });
  };
  if (operadorVigente()) seguir(); else identificar(seguir);
}

function salirDePlanilla(luego) {
  if (E.planilla && E.sucio) {
    confirmar('Tenés cambios sin guardar en la planilla. Si salís, se pierden.', 'Salir sin guardar', function () { E.sucio = false; luego(); }, true);
  } else luego();
}

function camposDe(nivel) {
  return E.planilla.campos.filter(function (c) { return c.nivel === nivel; });
}

function pintarPlanilla() {
  var d = E.planilla, pl = d.planilla;
  if (!d.enHora) { ponerEnHora(d.ahora); d.enHora = true; } // una sola vez: al volver a dibujar, esa hora ya es vieja
  pintarEncabezado();
  var camposFila = camposDe('fila'), camposEnc = camposDe('encabezado');
  var cols = columnas();
  var esControl = pl.forma === 'control';
  var esLibre = pl.forma === 'filas' || esControl;
  E.seccionPrevia = null;
  var porItem = {};
  d.filas.forEach(function (f) { porItem[f.item.toLowerCase()] = f; });
  var hayTotales = camposFila.some(function (c) { return c.suma; });
  var hayParaCompletar = d.filas.some(function (f) { return f.completables.length; });
  var filasHtml;
  if (esLibre) {
    E.numNuevas = 0;
    filasHtml = d.filas.map(function (f, i) { return filaHtml({ nombre: 'Registro ' + (i + 1), corto: String(i + 1), activo: true }, f); }).join('');
    // Si no hay nada cargado hoy, ya aparece una fila vacía para empezar.
    if (d.puedeCargar && !esMapa() && !d.filas.some(function (f) { return f.estado !== 'Anulado'; })) filasHtml += filaNuevaHtml();
    else if (esControl && !d.filas.length) filasHtml = '<tr><td class="sin-registro">No se completó ese día.</td></tr>';
  } else {
    filasHtml = d.items.map(function (it) { return filaHtml(it, porItem[it.nombre.toLowerCase()]); }).join('');
  }

  $app.innerHTML = '<section class="planilla' + (esControl ? ' es-control' : '') + '">' +
    cabeceraPapel(pl) +
    pestanasHtml(pl, d.fecha) +
    '<div class="barra-fecha"><label>Fecha <input type="date" id="fecha" value="' + esc(d.fecha) + '" max="' + esc(d.hoy) + '"></label>' +
    (d.fecha !== d.hoy ? '<span class="etiqueta-aviso">Estás viendo otro día' + (d.puedeCargar ? '' : ' (solo lectura)') + '</span>' : '') +
    '<span class="chico">Cargando como <b>' + esc(d.operador) + '</b></span>' +
    '<button class="boton secundario chico-b" data-accion="imprimir">🖨 Ver / imprimir</button>' +
    '</div>' +
    cierreHtml() +
    '<div id="banner-alerta"></div>' +
    mapaPiletasHtml() +
    lecheDelDiaHtml(d.produccion) +
    (hayReloj() ? '<div id="relojes">' + relojesHtml() + '</div>' : '') +
    (d.motivos ? '<div id="desvios">' + desviosHtml() + '</div>' : '') +
    '<div class="tabla-envoltorio"><table class="tabla-planilla"><thead><tr><th class="col-item">' + esc(esLibre ? 'N°' : pl.etiquetaItem) + '</th>' +
    cols.map(function (c) {
      if (c === 'detalle') return '<th class="col-detalle">' + esc(pl.nombreDetalle) + '</th>';
      return '<th>' + esc(tituloColumna(c)) + (c.vieneDe ? ' <span class="opcional">(automático)</span>' : notaObligatorio(c, camposFila)) + '</th>';
    }).join('') +
    '<th class="col-estado">Cargó</th></tr></thead><tbody>' +
    filasHtml +
    '</tbody>' +
    (hayTotales ? '<tfoot><tr><th class="col-item">Totales</th>' + cols.map(function (c) {
      return c === 'detalle' ? '<td></td>' : '<td class="total" data-total="' + esc(c.id) + '"></td>';
    }).join('') + '<td></td></tr></tfoot>' : '') +
    '</table></div>' +
    (esLibre && !esControl && !esMapa() && d.puedeCargar ? '<button class="boton secundario agregar-registro" data-accion="agregar-registro">+ Agregar registro</button>' : '') +
    listaDelDiaHtml() +
    camposEnc.filter(function (c) { return !esCampoStock(c); }).map(campoEncabezado).join('') +
    '<div class="barra-guardar"><button class="boton secundario" data-accion="volver">← Volver</button>' +
    '<span id="estado-cambios" class="estado-cambios"></span>' +
    (d.puedeCargar || hayParaCompletar ? '<button class="boton principal" data-accion="guardar">💾 Guardar</button>' : '') + '</div>' +
    '</section>';

  var sec = $app.querySelector('.planilla');
  conectarCombos(sec);
  sec.addEventListener('input', alCambiarControl);
  sec.addEventListener('change', alCambiarControl);
  sec.addEventListener('focusin', function (ev) {
    if (ev.target.classList.contains('buscar')) filtrarVarios(ev.target.closest('.varios'));
  });
  sec.addEventListener('focusout', function (ev) {
    var caja = ev.target.closest('.varios'), lista = caja && caja.querySelector('.opciones-varios');
    if (lista && !caja.contains(ev.relatedTarget)) lista.hidden = true;
  });
  sec.addEventListener('mousedown', function (ev) { // que tocar la lista (o moverla) no la cierre
    if (ev.target.closest('.varios .opciones-varios')) ev.preventDefault();
  });
  sec.addEventListener('keydown', function (ev) { // Enter elige si quedó un solo nombre
    if (ev.key !== 'Enter' || !ev.target.classList.contains('buscar')) return;
    var caja = ev.target.closest('.varios'), quedan = caja.querySelectorAll('[data-elegir]:not([hidden])');
    ev.preventDefault();
    if (quedan.length === 1) elegirEnVarios(caja, quedan[0].getAttribute('data-elegir'));
  });
  sec.addEventListener('click', function (ev) {
    var elegido = ev.target.closest('[data-elegir]');
    if (elegido) { elegirEnVarios(elegido.closest('.varios'), elegido.getAttribute('data-elegir')); return; }
    var sacar = ev.target.closest('.varios [data-quitar]');
    if (sacar && !sacar.disabled) {
      var caja = sacar.closest('.varios');
      ponerVarios(caja, partesVarios(leerValor(caja)).filter(function (x) { return x !== sacar.getAttribute('data-quitar'); }));
      alCambiarControl({ target: caja });
      return;
    }
    var b = ev.target.closest('.segmentado button');
    if (!b || b.disabled) return;
    var grupo = b.parentNode;
    var valor = b.getAttribute('data-opcion');
    grupo.setAttribute('data-valor', grupo.getAttribute('data-valor') === valor ? '' : valor);
    pintarSegmentado(grupo);
    alCambiarControl({ target: grupo });
  });
  document.getElementById('fecha').addEventListener('change', function (ev) {
    var nueva = ev.target.value;
    if (!nueva) return;
    ev.stopPropagation();
    salirDePlanilla(function () { abrirPlanilla(pl.id, nueva); });
    ev.target.value = d.fecha;
  });
  $app.querySelectorAll('.segmentado').forEach(pintarSegmentado);
  $app.querySelectorAll('.ctl').forEach(function (el) { validarControl(el); });
  $app.querySelectorAll('tbody tr[data-item]').forEach(aplicarCondiciones);
  moverAgujas();
  recalcular();
}

/** Producción general: la leche que entró ese día (sale sola de lo que carga Recibo) y el rendimiento del día. */
function lecheDelDiaHtml(p) {
  if (!p) return '';
  return '<div class="leche-dia"><h3>Ingreso de leche del día <span class="opcional">(se completa solo con lo que carga Recibo)</span></h3>' +
    (p.tambos.length
      ? '<div class="leche-tambos">' + p.tambos.map(function (t) { return '<div><span>' + esc(t.nombre) + '</span><b>' + miles(t.litros) + '</b></div>'; }).join('') + '</div>' +
        '<p class="leche-total">Total: <b>' + miles(p.leche) + ' litros</b></p>'
      : '<p class="chico">Recibo todavía no cargó leche para este día.</p>') +
    stockHtml(p) + '</div>';
}

function litrosTexto(v) { return v === null || v === undefined ? '—' : Math.round(v).toLocaleString('es-AR'); }

// Los casilleros de stock de "Producción general" van dentro de la cuenta de la leche, no abajo con los otros datos del día.
var CAMPOS_STOCK = ['stock_inicio', 'stock_medido'];
function esCampoStock(c) { return E.planilla.produccion && CAMPOS_STOCK.indexOf(c.id) >= 0; }

/** Litros elaborados = stock con que arrancó + lo que entró − salidas − stock real que quedó. */
function stockHtml(p) {
  var s = p.stock, hoy = E.planilla.fecha === E.planilla.hoy;
  var fila = function (txt, v, clase) { return '<div' + (clase ? ' class="' + clase + '"' : '') + '><span>' + txt + '</span><b>' + v + '</b></div>'; };
  var campo = function (id) { var c = camposDe('encabezado').filter(function (x) { return x.id === id; })[0]; return c ? campoEncabezado(c) : ''; };
  var enc = E.planilla.encabezado;
  var conInicio = s.pideInicio || (enc && enc.valores.stock_inicio !== '' && enc.valores.stock_inicio !== undefined);
  return '<h3>Stock de leche y litros elaborados</h3>' +
    (conInicio ? (s.inicial === null ? '<p class="aviso-inf"><b>¿Cuánta leche quedó ' + (hoy ? 'ayer' : 'el día anterior') + '?</b> No se cargó el stock real. Hay que medirlo antes de que entre leche o arranquen las tinas.</p>' : '') + campo('stock_inicio') : '') +
    '<div class="stock-leche">' + fila('Stock con el que arrancó el día', litrosTexto(s.inicial)) + fila('+ Leche que entró', litrosTexto(s.entro)) + fila('− Salidas de leche', litrosTexto(s.salio)) +
    fila('− Stock real que quedó', litrosTexto(s.final)) + fila('= Litros elaborados', litrosTexto(s.elaborado), 'fuerte') +
    fila('Kilos producidos', conDecimal(p.kilos) || '—') + fila('Rendimiento', porciento(p.rinde), 'fuerte') + '</div>' +
    (s.final === null ? '<p class="aviso-inf"><b>Falta el stock real.</b> ' + (hoy ? 'Al terminar el día, medí la leche que quedó y escribila acá abajo. Si no llegan, se puede cargar mañana al empezar.' : 'Sin ese número no se pueden calcular los litros elaborados ni el rendimiento de este día.') + '</p>' : '') +
    (s.elaborado < 0 ? '<p class="msj-error">Los litros elaborados dan negativo: revisá el stock real, la leche que entró y las salidas.</p>' : '') +
    campo('stock_medido') + '<p class="chico">La cuenta se actualiza al guardar.</p>';
}

/** Fila vacía para un registro libre nuevo. */
function filaNuevaHtml() {
  E.numNuevas = (E.numNuevas || 0) + 1;
  var n = E.planilla.filas.length + E.numNuevas;
  return filaHtml({ nombre: 'Registro ' + n, corto: String(n), activo: true, nueva: true }, null);
}

function agregarRegistro() {
  var tbody = $app.querySelector('.tabla-planilla tbody');
  tbody.insertAdjacentHTML('beforeend', filaNuevaHtml());
  var tr = tbody.lastElementChild;
  tr.querySelectorAll('.segmentado').forEach(pintarSegmentado);
  aplicarCondiciones(tr);
  var primero = tr.querySelector('.ctl:not([disabled])');
  if (primero && primero.focus) primero.focus();
  tr.scrollIntoView({ block: 'nearest' });
}

/** "Mostrar si": deshabilita y vacía los campos que no corresponden según otro campo de la misma fila. */
function aplicarCondiciones(tr) {
  if (!tr.classList.contains('bloqueada')) ponerQueso(tr);
  camposDe('fila').forEach(function (c) {
    if (!c.mostrarSi) return;
    var el = tr.querySelector('[data-campo="' + c.id + '"]');
    if (!el) return;
    var origen = leerValor(tr.querySelector('[data-campo="' + c.mostrarSi.campo + '"]'));
    var aplica = origen.toLowerCase() === c.mostrarSi.valor.toLowerCase();
    var td = el.closest('td');
    td.classList.toggle('no-aplica', !aplica);
    if (tr.classList.contains('bloqueada')) return;
    var grupo = el.classList.contains('segmentado') || el.classList.contains('varios');
    var controles = grupo ? el.querySelectorAll('button, input') : [el];
    Array.prototype.forEach.call(controles, function (x) { x.disabled = !aplica; });
    if (!aplica && leerValor(el) !== '') {
      if (el.classList.contains('segmentado')) { el.setAttribute('data-valor', ''); pintarSegmentado(el); }
      else if (el.classList.contains('varios')) ponerVarios(el, []);
      else el.value = '';
    }
  });
}

/** El queso elegido en una fila (o ventana), con sus subgrupos y su RNPA; undefined si no está en la lista. */
function quesoDe(zona) {
  var q = E.planilla.quesos, el = q && zona.querySelector('[data-campo="' + q.campo + '"]');
  if (!el) return undefined;
  var nombre = paraBuscar(leerValor(el)).replace(/\s+/g, ' ');
  return q.tipos.filter(function (t) { return paraBuscar(t.nombre).replace(/\s+/g, ' ') === nombre; })[0];
}

/** ¿Es un registro ya guardado al que no se le cambió el queso (ni el subgrupo)? Queda con lo que tenía. */
function quesoSinCambios(zona, cSub) {
  var id = zona.getAttribute('data-id'), fila = id && E.planilla.filas.filter(function (f) { return f.id === id; })[0];
  if (!fila) return null;
  var q = E.planilla.quesos.campo, igual = function (campo) {
    var el = zona.querySelector('[data-campo="' + campo + '"]');
    return !el || leerValor(el).toLowerCase() === String(fila.valores[campo] || '').toLowerCase();
  };
  return igual(q) && (!cSub || igual(cSub.id)) ? fila : null;
}

/** Al elegir el queso: deja para elegir solo sus subgrupos y completa el RNPA (el servidor hace lo mismo al guardar). */
function ponerQueso(zona) {
  if (!E.planilla.quesos) return;
  var tipo = quesoDe(zona), campos = camposDe('fila');
  var cSub = campos.filter(function (c) { return c.subgrupo; })[0], cRnpa = campos.filter(function (c) { return c.vieneDe === 'quesos.rnpa'; })[0];
  var sub = cSub && zona.querySelector('[data-campo="' + cSub.id + '"]'), rnpa = cRnpa && zona.querySelector('[data-campo="' + cRnpa.id + '"]');
  if (sub) {
    var fila = quesoSinCambios(zona, null), antes = fila ? String(fila.valores[cSub.id] || '') : '';
    var nombres = tipo ? tipo.subgrupos.map(function (s) { return s.nombre; }) : [];
    if (antes && nombres.indexOf(antes) < 0) nombres.push(antes); // subgrupo viejo de un registro ya guardado
    var elegido = nombres.indexOf(sub.value) >= 0 ? sub.value : antes || (nombres.length === 1 && !fila ? nombres[0] : '');
    var html = '<option value="">' + (nombres.length ? 'Elegí el subgrupo' : tipo ? 'No tiene' : '—') + '</option>' +
      nombres.map(function (n) { return '<option' + (n === elegido ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('');
    if (sub.getAttribute('data-opciones') !== nombres.join('|') + (tipo ? '+' : '') || sub.value !== elegido) sub.innerHTML = html;
    sub.setAttribute('data-opciones', nombres.join('|') + (tipo ? '+' : ''));
    sub.disabled = !nombres.length;
  }
  if (rnpa) {
    var igual = quesoSinCambios(zona, cSub), viejo = igual ? String(igual.valores[cRnpa.id] || '') : '';
    var depende = tipo && (tipo.despues || tipo.subgrupos.some(function (x) { return x.rnpa && x.rnpa !== tipo.rnpa; }));
    var espera = !!cSub && faltaSubgrupo(cSub, zona); // el RNPA puede depender del subgrupo
    var s = tipo && sub ? tipo.subgrupos.filter(function (x) { return x.nombre === sub.value; })[0] : null;
    rnpa.value = viejo || (igual && !zona.classList.contains('modificada')) ? viejo : espera || (depende && !s) ? '' : (s && s.rnpa) || (tipo && tipo.rnpa) || '';
    rnpa.placeholder = espera ? 'Elegí el subgrupo' : depende && !rnpa.value ? 'Se completa después' : tipo && !rnpa.value ? 'Falta cargarlo' : '';
  }
}

/** ¿Hay que elegir el subgrupo y no se eligió? */
function faltaSubgrupo(c, zona) {
  var el = zona.querySelector('[data-campo="' + c.id + '"]');
  return !!el && !el.disabled && !el.value && !quesoSinCambios(zona, c);
}

/** "SARDO (Mini)": el queso con su subgrupo. */
function quesoConSubgrupo(valores, campo) {
  var c = camposDe('fila').filter(function (x) { return x.subgrupo; })[0], s = c && valores[c.id];
  return valores[campo] + (s ? ' (' + s + ')' : '');
}

function campoAplica(c, tr) {
  if (!c.mostrarSi) return true;
  return leerValor(tr.querySelector('[data-campo="' + c.mostrarSi.campo + '"]')).toLowerCase() === c.mostrarSi.valor.toLowerCase();
}

/** Anular un registro libre (no se borra: queda marcado y en el historial). */
function anularRegistro(b) {
  var tina = b.getAttribute('data-tina'); // desde el reloj; si no, desde la fila de la tabla
  var tr = tina ? $app.querySelector('tr[data-id="' + b.getAttribute('data-id') + '"]') : b.closest('tr');
  if (E.sucio) { aviso('Primero guardá (o descartá) los cambios de la planilla.', 'error'); return; }
  confirmar('¿Anular ' + (tina ? 'la ' + tina.charAt(0).toLowerCase() + tina.slice(1) : 'el ' + tr.getAttribute('data-item').toLowerCase()) + '? No se borra: queda marcado como anulado y en el historial.', 'Anular', function () {
    var d = E.planilla;
    api('guardarPlanilla', { planillaId: d.planilla.id, fecha: d.fecha,
      filas: [{ id: tr.getAttribute('data-id'), marca: tr.getAttribute('data-marca'), item: tr.getAttribute('data-item'), anular: true }] })
      .then(function (r) { E.planilla = r; E.sucio = false; pintarPlanilla(); aviso('Registro anulado', 'ok'); })
      .catch(function (err) {
        if (err.codigo === 'OPERADOR') return identificar(function () { anularRegistro(b); });
        mensajeModal('No se pudo anular', err.message, 'texto-error');
      });
  }, true);
}

/** Firma posterior (ej. Jefe de planta): firma quien está identificado con su PIN. */
function firmar(b) {
  var td = b.closest('td');
  var input = td.querySelector('.ctl');
  input.value = E.planilla.operador;
  b.outerHTML = '<span class="firma">✍ ' + esc(E.planilla.operador) + '</span>';
  alCambiarControl({ target: input });
}

/** Después de guardar una lista de control de hoy, la tarjeta y la pestaña pasan a "hecho" sin recargar. */
function marcarHecha(r) {
  if (!E.info || r.fecha !== E.info.hoy || r.planilla.forma !== 'control') return;
  var hecha = r.filas.some(function (f) { return f.estado !== 'Anulado'; });
  E.info.planillas.forEach(function (p) {
    if (p.id === r.planilla.id) { p.hoy.pendiente = !hecha; p.hoy.completa = hecha; p.hoy.cargados = hecha ? 1 : 0; p.hoy.texto = hecha ? 'Hecho hoy' : 'Pendiente hoy'; }
  });
}

/** Pestañas de las planillas del mismo grupo (ej. Pre-operacional | Operacional | Post-operacional). */
function pestanasHtml(pl, fecha) {
  if (!pl.grupo || !E.info) return '';
  var partes = hermanas(pl);
  if (partes.length < 2) return '';
  return '<div class="pestanas pestanas-grupo">' + partes.map(function (p) {
    var actual = p.id === pl.id;
    return '<button class="' + (actual ? 'activa' : '') + '" data-accion="pestana-grupo" data-id="' + esc(p.id) + '" data-fecha="' + esc(fecha) + '">' +
      esc(p.pestana || p.nombre) + (fecha === E.info.hoy ? (p.hoy.pendiente ? ' <span class="punto">●</span>' : (p.hoy.cargados ? ' ✓' : '')) : '') + '</button>';
  }).join('') + '</div>';
}

/* ================= R-010: mapa de las piletas de salado ================= */

var PILETAS = [{ nombre: 'Chica', casilleros: 8, porFila: 4 }, { nombre: 'Grande', casilleros: 10, porFila: 5 }];

function esMapa() {
  return E.planilla && E.planilla.planilla.vista === 'mapa_salado' && !!E.planilla.enSalmuera;
}

function quesoEn(pileta, casillero, lugar) {
  return (E.planilla.enSalmuera || []).filter(function (q) {
    return String(q.valores.pileta) === pileta && String(q.valores.casillero) === String(casillero) && String(q.valores.lugar) === String(lugar);
  })[0];
}

function mapaPiletasHtml() {
  if (!esMapa() || E.planilla.fecha !== E.planilla.hoy) return '';
  var hoy = E.planilla.hoy;
  var cuenta = { sale: 0, tarde: 0, total: 0 };
  var piletas = PILETAS.map(function (p) {
    var cas = [];
    for (var c = 1; c <= p.casilleros; c++) {
      var lugares = [1, 2, 3, 4].map(function (l) {
        var q = quesoEn(p.nombre, c, l);
        var clase = 'libre', texto = '<span class="libre-txt">libre</span>';
        if (q) {
          var sale = String(q.valores.salida || '');
          clase = sale && sale < hoy ? 'tarde' : (sale === hoy ? 'sale-hoy' : 'ocupado');
          cuenta.total++;
          if (clase === 'tarde') cuenta.tarde++;
          if (clase === 'sale-hoy') cuenta.sale++;
          texto = '<b>' + esc(quesoConSubgrupo(q.valores, 'queso')) + '</b><small>' + (clase === 'tarde' ? '¡salía ' : 'sale ') + esc(fechaCorta(sale).slice(0, 5)) + '</small>';
        }
        return '<button type="button" class="lugar ' + clase + '" data-accion="lugar-salado" data-pileta="' + p.nombre + '" data-casillero="' + c + '" data-lugar="' + l + '">' + texto + '</button>';
      }).join('');
      cas.push('<div class="casillero"><div class="casillero-num">' + c + '</div><div class="casillero-lugares">' + lugares + '</div></div>');
    }
    return '<div class="pileta"><h3>Pileta ' + p.nombre.toLowerCase() + '</h3><div class="pileta-grilla" style="grid-template-columns: repeat(' + p.porFila + ', 1fr)">' + cas.join('') + '</div></div>';
  }).join('');
  var resumen = cuenta.total + ' queso' + (cuenta.total === 1 ? '' : 's') + ' en salmuera' +
    (cuenta.sale ? ' · <span class="r-sale">' + cuenta.sale + ' sale' + (cuenta.sale === 1 ? '' : 'n') + ' hoy</span>' : '') +
    (cuenta.tarde ? ' · <span class="r-tarde">' + cuenta.tarde + ' ya tendría' + (cuenta.tarde === 1 ? '' : 'n') + ' que haber salido</span>' : '');
  return '<section class="mapa-piletas">' +
    '<p class="mapa-resumen">' + resumen + '</p>' +
    '<p class="mapa-ayuda chico">Tocá un lugar libre para cargar el queso que entra, o uno ocupado para marcar que salió. ' +
    '<span class="ref libre">libre</span> <span class="ref ocupado">en salmuera</span> <span class="ref sale-hoy">sale hoy</span> <span class="ref tarde">atrasado</span></p>' +
    piletas + '<h3 class="mapa-hoy">Entraron hoy</h3></section>';
}

function tocarLugar(b) {
  if (E.sucio) { aviso('Primero guardá (o descartá) los cambios de la planilla.', 'error'); return; }
  var pileta = b.getAttribute('data-pileta'), cas = b.getAttribute('data-casillero'), lugar = b.getAttribute('data-lugar');
  var q = quesoEn(pileta, cas, lugar);
  var donde = 'Pileta ' + pileta.toLowerCase() + ' · casillero ' + cas + ' · lugar ' + lugar;
  if (q) return lugarOcupado(q, donde);
  if (!E.planilla.puedeCargar) { aviso('Hoy no se puede cargar en esta planilla.', 'error'); return; }
  var cQueso = campoPorId('queso'), cResp = campoPorId('responsable'), cSub = camposDe('fila').filter(function (c) { return c.subgrupo; })[0];
  modal('<h2>Entra a salmuera</h2><p class="modal-texto">' + esc(donde) + '</p><form class="formulario">' +
    '<label>' + esc(cQueso.etiqueta) + '<span class="combo"><input class="ctl" name="queso" data-campo="queso" data-combo required autocomplete="off" placeholder="Escribí o elegí"><span class="opciones-varios" hidden></span></span></label>' +
    (cSub ? '<label>' + esc(cSub.etiqueta) + control(cSub, '', false) + '</label>' : '') +
    '<label>Fecha de salida de salmuera<input type="date" name="salida" required min="' + esc(E.planilla.hoy) + '"></label>' +
    '<label>Responsable<select name="responsable" required><option value="">—</option>' + cResp.opciones.map(function (o) {
      return '<option' + (o === valorInicial(cResp) ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></label>' +
    pieFormulario('Guardar'),
    function (m) {
      var f = m.querySelector('form');
      conectarCombos(f);
      f.addEventListener('change', function () { ponerQueso(f); });
      ponerQueso(f);
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var c = campoCombo(f.queso), queso = opcionIgual(c, f.queso.value) || f.queso.value.trim();
        if (!queso || (!c.libre && !opcionIgual(c, queso))) { m.querySelector('.form-error').textContent = queso ? 'Ese queso no está en la lista: elegí uno.' : 'Falta el queso.'; return; }
        if (cSub && faltaSubgrupo(cSub, f)) { m.querySelector('.form-error').textContent = 'Falta el subgrupo.'; return; }
        var boton = f.querySelector('[type="submit"]');
        boton.disabled = true; boton.textContent = 'Guardando…';
        var valores = { pileta: pileta, casillero: cas, lugar: lugar, queso: queso, salida: f.salida.value, responsable: f.responsable.value };
        if (cSub) valores[cSub.id] = leerValor(f.querySelector('[data-campo="' + cSub.id + '"]'));
        guardarDesdeMapa(E.planilla.hoy, [{ valores: valores }], 'Guardado ✓', function (err) {
          boton.disabled = false; boton.textContent = 'Guardar';
          m.querySelector('.form-error').textContent = err.message;
        });
      };
    });
}

function lugarOcupado(q, donde) {
  var hoy = E.planilla.hoy, sale = String(q.valores.salida || '');
  modal('<h2>' + esc(quesoConSubgrupo(q.valores, 'queso')) + '</h2><p class="modal-texto">' + esc(donde) + '</p>' +
    '<p>Entró el <b>' + esc(fechaCorta(q.fecha)) + '</b> (cargó ' + esc(q.creadoPor) + ')<br>' +
    'Sale de salmuera el <b>' + esc(fechaCorta(sale)) + '</b>' + (sale && sale < hoy ? ' <span class="r-tarde">(atrasado)</span>' : (sale === hoy ? ' <span class="r-sale">(hoy)</span>' : '')) + '</p>' +
    '<p class="msj-error form-error"></p>' +
    '<div class="fila-botones"><button type="button" class="boton secundario" data-m="cancelar">Cerrar</button>' +
    '<button type="button" class="boton principal" data-m="salio">✔ Salió de salmuera</button></div>',
    function (m) {
      m.querySelector('[data-m="salio"]').onclick = function (ev) {
        var boton = ev.target;
        boton.disabled = true; boton.textContent = 'Guardando…';
        var valores = {};
        Object.keys(q.valores).forEach(function (k) { valores[k] = q.valores[k]; });
        valores.salio = E.planilla.operador;
        // se firma en el día en que entró (aunque ese día ya esté cerrado)
        guardarDesdeMapa(q.fecha, [{ id: q.id, marca: q.marca, item: '', valores: valores }], 'Salida registrada ✓', function (err) {
          boton.disabled = false; boton.textContent = '✔ Salió de salmuera';
          m.querySelector('.form-error').textContent = err.message;
        });
      };
    });
}

function guardarDesdeMapa(fecha, filas, mensaje, alFallar) {
  var d = E.planilla;
  api('guardarPlanilla', { planillaId: d.planilla.id, fecha: fecha, filas: filas })
    .then(function (r) {
      cerrarModal();
      aviso(mensaje, 'ok');
      if (fecha === d.hoy) { E.planilla = r; E.sucio = false; pintarPlanilla(); } else abrirPlanilla(d.planilla.id, d.hoy);
    })
    .catch(function (err) {
      if (err.codigo === 'OPERADOR') { cerrarModal(); return identificar(function () { abrirPlanilla(d.planilla.id, d.hoy); }); }
      if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return manejarError(err);
      alFallar(err);
    });
}

function cabeceraPapel(pl) {
  return '<div class="papel">' +
    '<div class="papel-logo"><img src="img/logo.png" alt="Nonna Pía"></div>' +
    '<div class="papel-centro"><div class="chico">Sistema de Gestión de ' + (/POES/i.test(pl.codigo) ? 'Inocuidad' : 'Calidad') + '</div><div class="papel-nombre">' + esc(pl.grupo || pl.nombre) + '</div>' +
    (pl.pestana ? '<div class="papel-pestana">' + esc(pl.pestana) + '</div>' : '') + '</div>' +
    '<div class="papel-codigo"><div><b>' + esc(pl.codigo) + '</b></div><div>Revisión ' + esc(pl.revision) + '</div></div>' +
    '<div class="papel-fechas"><div>FR ' + esc(pl.fr) + '</div><div>FV ' + esc(pl.fv) + '</div></div>' +
    '</div>';
}

function filaHtml(item, fila) {
  var d = E.planilla;
  var anulada = fila && fila.estado === 'Anulado';
  var editable = d.puedeCargar && (fila ? fila.puedeEditar : item.activo);
  var completable = function (c) { return !!fila && fila.completables.indexOf(c.id) >= 0; };
  var estado = fila
    ? (anulada ? '<span class="anulado">ANULADO</span><br><small>por ' + esc(fila.modificadoPor) + '</small>'
      : '<span class="ok-guardado">✓ ' + esc(fila.creadoPor) + '</span><br><small>' + esc(fila.creadoEl.slice(-5)) +
        (fila.modificadoPor ? ' · corregido por ' + esc(fila.modificadoPor) : '') + '</small>' +
        (fila.puedeAnular ? '<br><button class="boton chico-b peligro" data-accion="anular">Anular</button>' : ''))
    : '';
  return '<tr data-item="' + esc(item.nombre) + '" data-id="' + esc(fila ? fila.id : '') + '" data-marca="' + esc(fila ? fila.marca : '') + '"' +
    ' class="' + (fila ? 'guardada' : '') + (editable ? '' : ' bloqueada') + (anulada ? ' anulada' : '') + '">' +
    '<th class="col-item">' + esc(item.corto || item.nombre) + (item.activo ? '' : ' <small>(de baja)</small>') + '</th>' +
    columnas().map(function (c) {
      return celdaControl(c) + celda(c);
    }).join('') +
    '<td class="col-estado">' + estado + '</td></tr>';
  function celda(c) {
      if (c === 'detalle') return '<td class="col-detalle">' + detalleHtml(fila, editable && !anulada) + '</td>';
      if (c.vieneDe) return '<td>' + controlCalculado(c, fila ? fila.valores[c.id] : valorCalculado(c, item)) + '</td>';
      var valor = fila ? fila.valores[c.id] : valorInicial(c);
      if (c.horaBoton && !d.corrigeHoras) return '<td>' + controlHora(c, valor, fila, editable && !anulada) + '</td>';
      if (c.firmaPosterior) return '<td>' + controlFirma(c, valor, !anulada && (editable || completable(c))) + '</td>';
      return '<td>' + control(c, valor, !editable && !completable(c), !fila && valor !== '') + minutosHtml(c, fila) + '</td>';
  }
}

/** En una lista de control (POES), antes de cada celda va el título de su sección (si cambia) y el nombre del campo. */
function celdaControl(c) {
  if (E.planilla.planilla.forma !== 'control') return '';
  var html = '';
  var seccion = c === 'detalle' ? E.seccionPrevia : (c.seccion || '');
  if (seccion !== E.seccionPrevia) {
    E.seccionPrevia = seccion;
    if (seccion) html += '<td class="seccion-titulo">' + esc(seccion) + '</td>';
  }
  var etiqueta = c === 'detalle' ? E.planilla.planilla.nombreDetalle : c.etiqueta + (c.obligatorio || c.vieneDe ? '' : ' (opcional)');
  return html + '<td class="ctl-etiqueta">' + esc(etiqueta) + '</td>';
}

/** Campo de firma: muestra quién firmó, o un botón para firmar con el nombre de quien puso su PIN. */
function controlFirma(c, valor, puede) {
  var oculto = '<input type="hidden" class="ctl" data-campo="' + esc(c.id) + '" value="' + esc(valor) + '">';
  if (valor) return oculto + '<span class="firma">✍ ' + esc(valor) + '</span>';
  return oculto + (puede ? '<button type="button" class="boton chico-b" data-accion="firmar">✍ Firmar</button>' : '<span class="chico">Sin firmar</span>');
}

/** Lo que se compara con el rango: el número, o en una hora los minutos desde la etapa anterior (igual que el servidor). */
function valorParaRango(c, valores) {
  c = conReloj(c, valores);
  if (c.tipo === 'numero') return typeof valores[c.id] === 'number' ? valores[c.id] : null;
  if (c.tipo !== 'hora' || !c.medirDesde) return null;
  var min = function (h) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(h || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  var a = min(valores[c.medirDesde]), b = min(valores[c.id]);
  return a === null || b === null ? null : b - a;
}
function fueraDeRango(c, valores) {
  c = conReloj(c, valores);
  var v = c.avisaRango ? valorParaRango(c, valores) : null;
  return v !== null && ((c.min !== null && v < c.min) || (c.max !== null && v > c.max));
}
/** "12 min" debajo de la hora: lo que tardó la etapa; en rojo si está fuera de rango. */
function minutosHtml(c, fila) {
  var v = fila ? valorParaRango(c, fila.valores) : null;
  return c.tipo !== 'hora' || v === null ? '' : '<div class="minutos' + (fueraDeRango(c, fila.valores) ? (motivoDe(fila, c.id) ? ' justificado' : ' fuera') : '') + '">' + v + ' min</div>';
}

/* ---------- Desvíos: lo que está fuera de rango y su motivo (lo pone un responsable con su PIN) ---------- */

/** El motivo guardado de un dato fuera de rango, o ''. */
function motivoDe(fila, campoId) {
  return (fila && fila.desvios || []).filter(function (d) { return d.campo === campoId; }).map(function (d) { return d.motivo; })[0] || '';
}

/** "Tina 3 · Sardo" (los dos primeros datos de la fila). */
function nombreDeFila(f) {
  return camposDe('fila').slice(0, 2).map(function (c, i) { return i ? quesoConSubgrupo(f.valores, c.id) : 'Tina ' + f.valores[c.id]; }).join(' · ');
}

function desviosHtml() {
  var lista = [];
  E.planilla.filas.forEach(function (f) { (f.desvios || []).forEach(function (d) { lista.push({ f: f, d: d }); }); });
  if (!lista.length) return '';
  var sin = lista.filter(function (x) { return !x.d.motivo; }).length;
  return '<div class="desvios"><h3>Fuera de rango' + (sin ? ' <span class="sin-justificar">' + sin + ' sin justificar</span>' : '') + '</h3>' + lista.map(function (x) {
    return '<div class="desvio' + (x.d.motivo ? ' justificado' : '') + '"><div><b>' + esc(nombreDeFila(x.f)) + '</b><br>' + esc(x.d.texto) + '<br>' +
      (x.d.motivo ? 'Motivo: <b>' + esc(x.d.motivo) + '</b> <span class="chico">(' + esc(x.d.por) + ', ' + esc(x.d.el) + ')</span>' : '<b class="sin-justificar">Sin justificar</b>') + '</div>' +
      '<button class="boton secundario" data-accion="poner-motivo" data-id="' + esc(x.f.id) + '" data-campo="' + esc(x.d.campo) + '">' + (x.d.motivo ? 'Cambiar motivo' : 'Poner motivo') + '</button></div>';
  }).join('') + '</div>';
}

/** Vuelve a mostrar los desvíos y sus colores, sin tocar lo que esté escrito sin guardar. */
function pintarDesvios() {
  var caja = document.getElementById('desvios');
  if (!caja) return;
  caja.innerHTML = desviosHtml();
  E.planilla.filas.forEach(function (f) {
    var tr = $app.querySelector('tr[data-id="' + f.id + '"]');
    if (!tr) return;
    (f.desvios || []).forEach(function (d) {
      var el = tr.querySelector('[data-campo="' + d.campo + '"]'), min = el && el.closest('td').querySelector('.minutos');
      if (min) min.outerHTML = minutosHtml(campoPorId(d.campo), f);
      else if (el) validarControl(el);
    });
  });
  pintarRelojes();
}

/** Motivo de la lista (o escrito) y después el responsable pone su PIN. No cambia quién está cargando en la tablet. */
function ponerMotivo(b) {
  var d = E.planilla, m0 = d.motivos, id = b.getAttribute('data-id'), campo = b.getAttribute('data-campo');
  var fila = d.filas.filter(function (f) { return f.id === id; })[0], desvio = fila.desvios.filter(function (x) { return x.campo === campo; })[0];
  if (!m0.sinPin && !m0.personas.length) {
    mensajeModal('Todavía no hay responsables', 'Un administrador tiene que marcar quién puede justificar desvíos: Administración → Personas → Editar.');
    return;
  }
  var mandar = function (motivo, quien) {
    return api('ponerMotivo', { planillaId: d.planilla.id, fecha: d.fecha, id: id, campo: campo, motivo: motivo, usuarioId: quien ? quien.id : '', pin: quien ? quien.pin : '' }).then(function (r) {
      cerrarModal();
      if (E.planilla !== d) return;
      fila.desvios = r.desvios;
      pintarDesvios();
      aviso('Motivo guardado ✓', 'ok');
    });
  };
  modal('<h2>¿Por qué quedó fuera de rango?</h2><p>' + esc(nombreDeFila(fila)) + '<br><b>' + esc(desvio.texto) + '</b></p><form class="formulario">' +
    '<div class="causas">' + m0.causas.map(function (c) { return '<label class="check"><input type="radio" name="causa" value="' + esc(c) + '"' + (c === desvio.motivo ? ' checked' : '') + '> ' + esc(c) + '</label>'; }).join('') + '</div>' +
    (m0.libre ? '<label>' + (m0.causas.length ? 'U otro motivo' : 'Motivo') + '<input name="otro" maxlength="200" autocomplete="off" value="' + esc(m0.causas.indexOf(desvio.motivo) < 0 ? desvio.motivo : '') + '"></label>' :
      m0.causas.length ? '' : '<p>La lista "Causas de variación" está vacía. La carga un administrador en Listas.</p>') +
    pieFormulario(m0.sinPin ? 'Guardar motivo' : 'Seguir'), function (m) {
    var f = m.querySelector('form'), error = m.querySelector('.form-error'), boton = f.querySelector('[type="submit"]');
    // una cosa o la otra
    if (f.otro) f.otro.oninput = function () { if (f.otro.value.trim()) f.querySelectorAll('[name="causa"]').forEach(function (r) { r.checked = false; }); };
    f.onchange = function (ev) { if (ev.target.name === 'causa' && f.otro) f.otro.value = ''; };
    f.onsubmit = function (ev) {
      ev.preventDefault();
      var elegida = f.querySelector('[name="causa"]:checked');
      var motivo = elegida ? elegida.value : f.otro ? f.otro.value.trim() : '';
      if (motivo.length < 3) { error.textContent = m0.libre ? 'Elegí o escribí el motivo.' : 'Elegí un motivo.'; return; }
      if (m0.sinPin) {
        boton.disabled = true; error.textContent = '';
        mandar(motivo).catch(function (err) {
          if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') { cerrarModal(); return manejarError(err); }
          boton.disabled = false; error.textContent = err.message;
        });
        return;
      }
      elegirPersona('¿Quién justifica?', function (persona) {
        tecladoPin(persona.nombre, 'Poné tu PIN para guardar el motivo', function (pin) { return mandar(motivo, { id: persona.id, pin: pin }); });
      }, m0.personas);
    };
  });
}

/** Hora que no se escribe: se marca con un botón y la pone el servidor. Una vez marcada solo la corrige un administrador. */
function controlHora(c, valor, fila, puede) {
  return '<input type="hidden" class="ctl" data-campo="' + esc(c.id) + '" value="' + esc(valor) + '">' +
    (valor ? '<span class="hora-marcada">' + esc(valor) + '</span>' + minutosHtml(c, fila)
      : !puede || noLleva(c, fila) ? '<span class="chico">—</span>'
      : '<button type="button" class="boton chico-b marcar-hora" data-accion="marcar-hora">⏱ ' + esc(c.etiqueta) + '</button>');
}

/** Guarda la hora de este momento; si la fila es nueva, con el mismo toque guarda también la fila. */
function marcarHora(b) {
  var td = b.closest('td'), tr = b.closest('tr[data-item]'), d = E.planilla;
  var c = campoPorId(td.querySelector('.ctl').getAttribute('data-campo'));
  var id = tr.getAttribute('data-id');
  var campos = camposDe('fila'), primero = campos[0], valores = {}, faltan = [];
  campos.forEach(function (x) {
    var el = tr.querySelector('[data-campo="' + x.id + '"]');
    valores[x.id] = leerValor(el);
    if (!id && (x.obligatorio && !valores[x.id] || el && el.classList.contains('invalido'))) faltan.push(x.etiqueta);
  });
  if (faltan.length) { mensajeModal('Antes de marcar la hora', 'Completá en esa fila:\n• ' + faltan.join('\n• ') + '\n\nDespués tocá de nuevo el botón.'); return; }
  confirmar('¿Guardar ahora "' + c.etiqueta + '" (' + primero.etiqueta + ' ' + valores[primero.id] + ')?', '⏱ Sí, guardar la hora', function () {
    b.disabled = true; b.textContent = 'Guardando…';
    var pedido = { planillaId: d.planilla.id, fecha: d.fecha, id: id, campo: c.id };
    var frenados = [];
    if (!id) {
      // tina nueva: se guarda con el mismo toque; mientras tanto no se escribe en lo que se está guardando
      pedido.nueva = valores; pedido.encabezado = encabezadoInicial();
      frenados = Array.prototype.filter.call($app.querySelectorAll('[data-enc] input, [data-enc] select, [data-enc] textarea, [data-enc] button'), function (x) { return pedido.encabezado && !x.disabled; })
        .concat(Array.prototype.filter.call(tr.querySelectorAll('input, select, textarea, button'), function (x) { return !x.disabled; }));
      frenados.forEach(function (x) { x.disabled = true; });
    }
    var soltar = function () { frenados.forEach(function (x) { x.disabled = false; }); };
    api('marcarHora', pedido).then(function (r) {
      if (E.planilla !== d) return; // ya salió de esta planilla
      soltar();
      if (pedido.encabezado) $app.querySelectorAll('[data-enc].modificada').forEach(function (x) { x.classList.remove('modificada'); });
      var nueva = r.filas.filter(function (f) { return f.id === r.marcada.id; })[0];
      var otros = Array.prototype.some.call($app.querySelectorAll('.modificada'), function (x) { return x !== tr || id; });
      if (!otros) {
        repintarEnElLugar(r);
      } else if (id) {
        // hay cosas escritas sin guardar: se actualiza solo esta hora, sin perderlas
        var fila = d.filas.filter(function (f) { return f.id === id; })[0];
        if (nueva && String(tr.getAttribute('data-marca')) === String(r.marcada.marcaAnterior)) { tr.setAttribute('data-marca', nueva.marca); fila.marca = nueva.marca; }
        fila.valores[c.id] = r.marcada.hora; fila.desvios = nueva ? nueva.desvios : [];
        td.innerHTML = controlHora(c, r.marcada.hora, fila, false);
        pintarDesvios(); pintarRelojes();
      } else {
        // tina nueva recién guardada; lo demás que esté sin guardar queda como estaba
        d.filas.push(nueva); d.encabezado = r.encabezado; E.numNuevas = Math.max(0, (E.numNuevas || 0) - 1);
        cambiarPorGuardada(tr, nueva);
        pintarDesvios(); pintarRelojes();
      }
      aviso(c.etiqueta + ': ' + r.marcada.hora + ' ✓', 'ok');
      mostrarAlertas(r);
    }).catch(function (err) {
      soltar(); b.disabled = false; b.textContent = '⏱ ' + c.etiqueta;
      falloHora(err, function () { marcarHora(b); });
    });
  });
}

/** No se pudo guardar una hora. deNuevo: qué repetir si solo faltaba identificarse. */
function falloHora(err, deNuevo) {
  if (err.codigo === 'OPERADOR') return identificar(deNuevo);
  if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return manejarError(err);
  mensajeModal('No se pudo guardar la hora', err.message, 'texto-error');
}

/** Muestra la planilla actualizada sin moverse del lugar de la tabla en el que se estaba. */
function repintarEnElLugar(datos) {
  var envoltorio = function () { var t = $app.querySelector('.tabla-planilla'); return t && t.closest('.tabla-envoltorio'); };
  var y = window.scrollY, antes = envoltorio(), x = antes ? antes.scrollLeft : 0;
  E.planilla = datos; E.sucio = false; pintarPlanilla();
  window.scrollTo(0, y);
  if (envoltorio()) envoltorio().scrollLeft = x;
}

/* ---------- Reloj de tina: cuánto va y cuánto falta para la próxima etapa ---------- */

function hayReloj() { return !!(E.planilla.reloj && E.planilla.reloj.length); }

function minutosDe(h) { var m = /^(\d{1,2}):(\d{2})/.exec(String(h || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }

/** La hora la da el servidor (la de la tablet puede estar mal); desde ahí se cuenta lo que va pasando. */
function ponerEnHora(ahora) {
  var p = String(ahora || '').split(':');
  if (p.length === 3) E.relojBase = { minutos: Number(p[0]) * 60 + Number(p[1]) + Number(p[2]) / 60, en: Date.now() };
}
function minutosAhora() { return E.relojBase ? E.relojBase.minutos + (Date.now() - E.relojBase.en) / 60000 : 0; }

/** Minutos (con decimales) que pasaron desde esa hora. */
function minutosDesde(hora) {
  var van = minutosAhora() - hora;
  return van >= 0 ? van : van > -2 ? 0 : van + 1440; // la tablet puede ir un segundo atrás del servidor; si no, pasó la medianoche
}

/** Las etapas de ese queso: las propias o, si no tiene, las de todos (igual que el servidor). */
function etapasDe(reloj, queso) {
  queso = String(queso || '').trim().toLowerCase();
  var r = reloj.filter(function (x) { return x.queso && x.queso.toLowerCase() === queso; })[0] || reloj.filter(function (x) { return !x.queso; })[0];
  return r ? r.etapas : [];
}

/** Lugar de la etapa desde la que se cuenta la etapa i; -1 si es "la anterior" (igual que baseEtapa_ en el servidor). */
function baseEtapa(etapas, i) {
  var desde = etapas[i].desde;
  if (!i || !desde) return -1;
  return desde === 'INICIO' ? 0 : etapas.map(function (e) { return e.id; }).indexOf(desde);
}

/** El campo con el tiempo que le toca en esa fila (igual que conReloj_ en el servidor). */
function conReloj(c, valores, reloj) {
  if (c.conReloj || c.tipo !== 'hora') return c;
  reloj = reloj || (E.planilla && E.planilla.reloj) || [];
  if (!reloj.some(function (r) { return r.etapas.some(function (e) { return e.id === c.id; }); })) return c;
  var x = {};
  Object.keys(c).forEach(function (k) { x[k] = c[k]; });
  x.conReloj = true; x.medirDesde = ''; x.min = null; x.max = null; x.avisaRango = false;
  var etapas = etapasDe(reloj, valores.tipo_queso), i = etapas.map(function (e) { return e.id; }).indexOf(c.id), falta = false;
  var base = i > 0 ? baseEtapa(etapas, i) : -1;
  if (base >= 0) {
    if (valores[etapas[base].id]) x.medirDesde = etapas[base].id;
  } else for (var j = i - 1; j >= 0; j--) {
    if (valores[etapas[j].id]) { x.medirDesde = etapas[j].id; break; }
    if (!etapas[j].opcional) falta = true;
  }
  if (x.medirDesde && !falta) { x.min = etapas[i].min; x.max = etapas[i].max; x.avisaRango = x.min !== null || x.max !== null; }
  return x;
}

/** Esa etapa es de otro queso: en esta tina no va. */
function noLleva(c, fila) {
  if (!fila || !hayReloj()) return false;
  var esta = function (etapas) { return etapas.some(function (e) { return e.id === c.id; }); };
  return E.planilla.reloj.some(function (r) { return esta(r.etapas); }) && !esta(etapasDe(E.planilla.reloj, fila.valores.tipo_queso));
}

/** Cómo viene una tina: etapas con su hora, lo que va, el total ideal y la próxima. */
function estadoTina(fila) {
  var ultima = -1, ideal = 0;
  var etapas = etapasDe(E.planilla.reloj, fila.valores.tipo_queso).map(function (e, i) {
    var hora = minutosDe(fila.valores[e.id]);
    if (hora !== null) ultima = i;
    return { id: e.id, nombre: e.nombre, ideal: e.ideal, min: e.min, max: e.max, opcional: e.opcional, desde: e.desde, hora: hora };
  });
  var inicio = etapas.length ? etapas[0].hora : null, fin = etapas.length ? etapas[etapas.length - 1].hora : null;
  var desde = function (a, b) { return b < a ? b + 1440 - a : b - a; };
  // plan: en qué minuto de la tina iría cada etapa si todo sale justo.
  // lugar: en qué minuto va de verdad: las marcadas, el real; las que faltan, el ideal contado desde donde se cuenta esa etapa.
  var lugar = 0, total = 0;
  etapas.forEach(function (e, i) {
    e.salteada = e.hora === null && i < ultima;
    var b = baseEtapa(etapas, i);
    e.plan = (b < 0 ? ideal : etapas[b].plan) + e.ideal;
    if (!(e.salteada && e.opcional)) ideal = e.plan; // lo que no llevó no cuenta
    e.lugar = e.hora !== null && inicio !== null ? desde(inicio, e.hora) : (b < 0 ? lugar : etapas[b].lugar) + e.ideal;
    if (!e.salteada) { lugar = e.lugar; total = Math.max(total, lugar); }
  });
  return {
    etapas: etapas, ideal: ideal, total: total, inicio: inicio, terminada: fin !== null, proxima: fin === null ? ultima + 1 : -1,
    van: inicio === null ? null : fin !== null ? desde(inicio, fin) : Math.floor(minutosDesde(inicio)) // minutos desde el inicio
  };
}

function relojesHtml() {
  var d = E.planilla, vivas = d.filas.filter(function (f) { return f.estado !== 'Anulado'; });
  var nombre = nombreDeFila;
  var hoy = d.fecha === d.hoy, corriendo = [], listas = [], sin = [];
  E.relojMinuto = Math.floor(minutosAhora());
  vivas.forEach(function (f) {
    var t = estadoTina(f);
    (t.inicio === null ? sin : t.terminada ? listas : corriendo).push({ f: f, t: t });
  });
  var puede = function (f) { return hoy && d.puedeCargar && f.puedeEditar; };
  return (hoy && d.puedeCargar ? '<button class="boton principal grande" data-accion="reloj-arrancar">▶ Arrancar una tina</button>' : '') +
    '<div class="relojes">' + corriendo.map(function (x) { return hoy ? relojHtml(x.f, x.t, nombre(x.f), puede(x.f)) : tarjetaTina(nombre(x.f), 'No se marcó la última etapa.', botonAnularTina(x.f, nombre(x.f))); }).join('') + '</div>' +
    '<div class="tinas-chicas">' + sin.map(function (x) {
      var primera = x.t.etapas[0];
      return primera ? tarjetaTina(nombre(x.f), 'Todavía no arrancó.', (puede(x.f) ? botonEtapa(x.f, primera, 'secundario') : '') + botonAnularTina(x.f, nombre(x.f))) : '';
    }).join('') + listas.map(function (x) {
      var dif = x.t.van - x.t.ideal;
      return tarjetaTina('✓ ' + nombre(x.f), 'Tiempo total: <b>' + duracion(x.t.van) + '</b><br><span class="chico">Ideal: ' + duracion(x.t.ideal) +
        (dif ? ' · ' + duracion(Math.abs(dif)) + (dif > 0 ? ' de más' : ' de menos') : ' · justo') + '</span>', botonAnularTina(x.f, nombre(x.f)));
    }).join('') + '</div>';
}

/** Para frenar una tina que no va (de prueba o arrancada por error). */
function botonAnularTina(f, nombre) {
  return f.puedeAnular ? '<button class="boton peligro anular-tina" data-accion="anular" data-id="' + esc(f.id) + '" data-tina="' + esc(nombre) + '">✕ Anular esta tina</button>' : '';
}

function duracion(min) { return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + min % 60 + ' min' : ''); }

function tarjetaTina(titulo, texto, boton) {
  return '<div class="tina-chica"><b>' + esc(titulo) + '</b><p>' + texto + '</p>' + boton + '</div>';
}

function botonEtapa(f, e, clase, antes) {
  return '<button class="boton ' + clase + '" data-accion="reloj-marcar" data-id="' + esc(f.id) + '" data-etapa="' + esc(e.id) + '">' + (antes || '') + '⏱ ' + esc(e.nombre) + '</button>';
}

/** " desde el inicio" o " desde <etapa>"; nada si se cuenta desde la anterior. */
function desdeDonde(etapas, i) {
  var b = baseEtapa(etapas, i);
  return b < 0 ? '' : b === 0 ? ' desde el inicio' : ' desde ' + etapas[b].nombre;
}

function etapaTarde(t, e) { return t.van > e.lugar && t.van > e.lugar - e.ideal + (e.max === null ? e.ideal : e.max); }

/** Recuadro con lo que falta para una etapa (la cuenta la corre moverAgujas). */
function cuentaEtapa(t, e, titulo) {
  var tarde = etapaTarde(t, e), i = t.etapas.indexOf(e);
  var rango = e.min !== null && e.max !== null ? 'Aceptable: de ' + e.min + ' a ' + e.max + ' min' : e.max !== null ? 'Aceptable: hasta ' + e.max + ' min' : e.min !== null ? 'Aceptable: ' + e.min + ' min o más' : '';
  return '<div class="reloj-proxima' + (tarde ? ' tarde' : t.van >= e.lugar ? ' pasada' : '') + '"><span>' + titulo + ': ' + esc(e.nombre) + '</span>' +
    '<b class="r-cuenta" data-desde="' + t.inicio + '" data-ideal="' + e.lugar + '"' + (tarde ? ' data-tarde="1"' : '') + '></b>' +
    (rango ? '<small>' + rango + esc(desdeDonde(t.etapas, i)) + '</small>' : '') + '</div>';
}

function relojHtml(f, t, nombre, puede) {
  var p = t.etapas[t.proxima], tarde = etapaTarde(t, p);
  // si la próxima no siempre va, se muestra también la que sigue sí o sí cuando tiene su propia cuenta (ej. el cuajo, desde el inicio)
  var fija = t.etapas.slice(t.proxima).filter(function (e) { return !e.opcional; })[0];
  if (fija === p || !fija.desde) fija = null;
  else tarde = tarde || etapaTarde(t, fija);
  var botones = '';
  if (puede) {
    botones = botonEtapa(f, p, 'principal grande');
    // si esa etapa no siempre va, se puede pasar a la que sigue
    var sin = [];
    for (var i = t.proxima; t.etapas[i].opcional && i + 1 < t.etapas.length; i++) {
      sin.push(t.etapas[i].nombre.replace(/^(adici[oó]n|agregado) de(l| la)? /i, '').toLowerCase());
      botones += botonEtapa(f, t.etapas[i + 1], 'secundario', 'No lleva ' + esc(sin.join(' ni ')) + ' → ');
    }
  }
  return '<div class="reloj-tina' + (tarde ? ' atrasada' : '') + '"><div class="reloj-titulo"><b>' + esc(nombre) + '</b><span class="chico">Empezó ' + esc(f.valores[t.etapas[0].id]) + '</span></div>' +
    relojDibujo(t) +
    (fija ? cuentaEtapa(t, fija, 'Próxima') + cuentaEtapa(t, p, 'Si lleva') : cuentaEtapa(t, p, 'Próxima')) +
    botones +
    '<ol class="reloj-etapas">' + t.etapas.map(function (e, i) {
      var c = campoPorId(e.id), mal = e.hora !== null && c && fueraDeRango(c, f.valores), min = e.hora !== null && c ? valorParaRango(c, f.valores) : null;
      return '<li class="' + (e.hora !== null ? 'hecha' : i === t.proxima ? 'sigue' : '') + '"><span>' + esc(e.nombre) + '</span><span' + (mal ? ' class="mal' + (motivoDe(f, e.id) ? ' justificado' : '') + '"' : '') + '>' +
        (e.hora !== null ? esc(f.valores[e.id]) + (min !== null ? ' (' + min + ' min' + esc(desdeDonde(t.etapas, i)) + ')' : '') : e.salteada ? (e.opcional ? 'no llevó' : 'sin marcar') : e.ideal + ' min' + esc(desdeDonde(t.etapas, i))) + '</span></li>';
    }).join('') + '</ol>' + botonAnularTina(f, nombre) + '</div>';
}

/** Como una pizza: entera es lo que va a durar la tina según cómo viene, cada etapa es una porción y se va pintando con el tiempo. */
function relojDibujo(t) {
  var R = 90, total = t.total || 1;
  var punto = function (min) { var a = Math.min(min / total, 1) * 2 * Math.PI; return [(110 + R * Math.sin(a)).toFixed(1), (110 - R * Math.cos(a)).toFixed(1)]; };
  // una que no siempre va y todavía no se hizo no se dibuja si ya no entra antes de la que sigue sí o sí
  var noEntra = function (e, i) { return e.hora === null && e.opcional && t.etapas.slice(i).some(function (x) { return !x.opcional && x.lugar <= e.lugar; }); };
  // la última cae en el mismo lugar que la primera
  var marcas = t.etapas.map(function (e, i) { return { e: e, i: i, p: punto(e.lugar) }; }).filter(function (m) { return !m.e.salteada && m.i < t.etapas.length - 1 && !noEntra(m.e, m.i); });
  var pasado = t.van > total ? ' pasado' : '';
  // lo pintado es un círculo de la mitad del radio con un borde tan ancho que llega del centro a la orilla
  return '<svg class="reloj-dibujo" viewBox="0 0 220 224" role="img" aria-label="Van ' + t.van + ' minutos de ' + t.ideal + '">' +
    '<circle class="r-fondo" cx="110" cy="110" r="' + R + '"/>' +
    '<circle class="r-va' + pasado + '" cx="110" cy="110" r="' + R / 2 + '" stroke-width="' + R + '" transform="rotate(-90 110 110)" data-inicio="' + t.inicio + '" data-total="' + total + '" stroke-dasharray="0 999"/>' +
    marcas.map(function (m) { return '<line class="r-corte" x1="110" y1="110" x2="' + m.p[0] + '" y2="' + m.p[1] + '"/>'; }).join('') +
    '<circle class="r-borde" cx="110" cy="110" r="' + R + '"/>' +
    '<line class="r-aguja' + pasado + '" x1="110" y1="110" x2="110" y2="' + (110 - R) + '"/><circle class="r-centro' + pasado + '" cx="110" cy="110" r="5"/>' +
    marcas.map(function (m) {
      var hecha = m.e.hora !== null ? ' hecha' : '';
      return '<circle class="r-punto' + (hecha || (m.i === t.proxima ? ' sigue' : '')) + '" cx="' + m.p[0] + '" cy="' + m.p[1] + '" r="12"/><text class="r-num' + hecha + '" x="' + m.p[0] + '" y="' + (Number(m.p[1]) + 4) + '">' + (m.i + 1) + '</text>';
    }).join('') +
    '</svg><p class="reloj-van"><b>' + duracion(t.van) + '</b> de ' + duracion(t.ideal) + ' ideal' +
    (t.total !== t.ideal && t.van <= t.total ? '<br><small>Así como viene, termina en ' + duracion(t.total) + '</small>' : '') + '</p>';
}

/** Lo que falta para la próxima etapa (o lo que ya se pasó), con segundos. */
function textoCuenta(falta, tarde) {
  var s = Math.abs(falta), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  var tiempo = (h ? h + ' h ' : '') + (h || m ? m + ' min ' : '') + (s % 60) + ' s';
  return falta > 0 ? 'Faltan ' + tiempo : falta === 0 ? 'Es ahora' : (tarde ? '⚠ Atrasada ' : 'Pasaron ') + tiempo;
}

/** Cada segundo: la aguja avanza un poquito, pinta el círculo hasta donde va, y corre la cuenta de la próxima etapa. */
function moverAgujas() {
  $app.querySelectorAll('.r-cuenta').forEach(function (b) {
    b.textContent = textoCuenta(Number(b.getAttribute('data-ideal')) * 60 - Math.floor(minutosDesde(Number(b.getAttribute('data-desde'))) * 60), b.hasAttribute('data-tarde'));
  });
  $app.querySelectorAll('.r-va').forEach(function (va) {
    var van = minutosDesde(Number(va.getAttribute('data-inicio'))), largo = 2 * Math.PI * Number(va.getAttribute('r'));
    var parte = Math.min(van / Number(va.getAttribute('data-total')), 1);
    va.setAttribute('stroke-dasharray', (largo * parte).toFixed(2) + ' ' + largo.toFixed(2));
    va.parentNode.querySelector('.r-aguja').setAttribute('transform', 'rotate(' + (360 * parte).toFixed(2) + ' 110 110)');
  });
}

function pintarRelojes() {
  var caja = document.getElementById('relojes');
  if (!caja) return;
  caja.innerHTML = relojesHtml();
  moverAgujas();
}

/** Marca una etapa desde el reloj. */
function marcarEtapa(b) {
  var id = b.getAttribute('data-id'), etapa = b.getAttribute('data-etapa'), d = E.planilla;
  if (E.sucio) {
    // hay cosas escritas sin guardar: el botón de la tabla guarda solo la hora, sin perderlas
    var enTabla = $app.querySelector('tr[data-id="' + id + '"] [data-campo="' + etapa + '"]');
    enTabla = enTabla && enTabla.closest('td').querySelector('.marcar-hora');
    if (enTabla) return marcarHora(enTabla);
    aviso('Primero guardá los cambios de la planilla.', 'error');
    return;
  }
  var fila = d.filas.filter(function (f) { return f.id === id; })[0], c = campoPorId(etapa), primero = camposDe('fila')[0];
  confirmar('¿Guardar ahora "' + c.etiqueta + '" (' + primero.etiqueta + ' ' + fila.valores[primero.id] + ')?', '⏱ Sí, guardar la hora', function () {
    $app.querySelectorAll('#relojes button').forEach(function (x) { x.disabled = true; });
    api('marcarHora', { planillaId: d.planilla.id, fecha: d.fecha, id: id, campo: etapa }).then(function (r) {
      if (E.planilla !== d) return;
      if (!E.sucio) repintarEnElLugar(r); // si mientras tanto escribieron algo, no se pierde
      else {
        fila.valores[etapa] = r.marcada.hora;
        var tr = $app.querySelector('tr[data-id="' + id + '"]'), nueva = r.filas.filter(function (f) { return f.id === id; })[0];
        if (String(tr.getAttribute('data-marca')) === String(r.marcada.marcaAnterior)) { tr.setAttribute('data-marca', nueva.marca); fila.marca = nueva.marca; }
        var celda = tr.querySelector('[data-campo="' + etapa + '"]');
        if (celda) celda.closest('td').innerHTML = d.corrigeHoras ? control(c, r.marcada.hora, false) : controlHora(c, r.marcada.hora, fila, false);
        fila.desvios = nueva.desvios;
        pintarDesvios(); pintarRelojes();
      }
      aviso(c.etiqueta + ': ' + r.marcada.hora + ' ✓', 'ok');
      mostrarAlertas(r);
    }).catch(function (err) {
      pintarRelojes();
      falloHora(err, function () { marcarEtapa(b); });
    });
  });
}

/** Tina nueva: se piden los datos obligatorios y, al tocar el botón, se guarda junto con la hora de la primera etapa. */
function arrancarTina() {
  var d = E.planilla, primera = etapasDe(d.reloj, '')[0];
  if (E.sucio) { aviso('Primero guardá (o descartá) los cambios de la planilla.', 'error'); return; }
  var campos = camposDe('fila').filter(function (c) { return (c.obligatorio || c.subgrupo) && !c.vieneDe; });
  // algo que no entra en la ventana (una foto, Sí / No…): se carga en la tabla
  if (campos.some(function (c) { return c.mostrarSi || c.varios || c.firmaPosterior || ['texto', 'numero', 'lista', 'fecha'].indexOf(c.tipo) < 0 || (c.fijas && !c.libre); })) {
    agregarRegistro();
    aviso('Completá la tina en la tabla y tocá ' + primera.nombre + '.', 'ok');
    return;
  }
  modal('<h2>Arrancar una tina</h2><form class="formulario">' + campos.map(function (c) {
    return '<label>' + esc(c.etiqueta) + control(c, valorInicial(c), false) + '</label>';
  }).join('') + pieFormulario('⏱ ' + esc(primera.nombre)), function (m) {
    var f = m.querySelector('form'), boton = f.querySelector('[type="submit"]'), error = m.querySelector('.form-error');
    conectarCombos(f);
    f.addEventListener('change', function () { ponerQueso(f); });
    ponerQueso(f);
    var mandar = function () {
      var valores = {}, faltan = [];
      campos.forEach(function (c) {
        valores[c.id] = leerValor(f.querySelector('[data-campo="' + c.id + '"]'));
        if (c.subgrupo ? faltaSubgrupo(c, f) : !valores[c.id]) faltan.push(c.etiqueta);
      });
      if (faltan.length) { error.textContent = 'Falta ' + faltan.join(', ') + '.'; return; }
      var etapas = etapasDe(d.reloj, valores.tipo_queso);
      boton.disabled = true; boton.textContent = 'Guardando…'; error.textContent = '';
      api('marcarHora', { planillaId: d.planilla.id, fecha: d.fecha, id: '', campo: etapas[0].id, nueva: valores, encabezado: encabezadoInicial() }).then(function (r) {
        cerrarModal();
        if (E.planilla !== d) return;
        repintarEnElLugar(r);
        aviso(etapas[0].nombre + ': ' + r.marcada.hora + ' ✓', 'ok');
        mostrarAlertas(r);
      }).catch(function (err) {
        if (err.codigo === 'OPERADOR') { cerrarModal(); return identificar(arrancarTina); }
        if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') { cerrarModal(); return manejarError(err); }
        boton.disabled = false; boton.textContent = '⏱ ' + primera.nombre;
        error.textContent = err.message;
      });
    };
    f.onsubmit = function (ev) { ev.preventDefault(); mandar(); };
  });
}


/** Cambia en pantalla una fila nueva por el registro que se acaba de guardar. */
function cambiarPorGuardada(tr, guardada) {
  var n = tr.getAttribute('data-item');
  tr.insertAdjacentHTML('afterend', filaHtml({ nombre: n, corto: n.replace('Registro ', ''), activo: true }, guardada));
  var puesta = tr.nextElementSibling;
  tr.remove();
  puesta.querySelectorAll('.segmentado').forEach(pintarSegmentado);
  puesta.querySelectorAll('.ctl').forEach(function (el) { validarControl(el); });
  aplicarCondiciones(puesta);
  recalcular();
}

/** Datos del día para guardar junto con la primera tina (ej. Responsable 1), si están completos. null si ya se guardaron o falta alguno. */
function encabezadoInicial() {
  var campos = camposDe('encabezado'), valores = {};
  if (E.planilla.encabezado || !campos.length) return null;
  var ok = campos.every(function (c) {
    var el = $app.querySelector('[data-enc] [data-campo="' + c.id + '"]');
    valores[c.id] = leerValor(el);
    return !(c.obligatorio && !valores[c.id]) && !(el && el.classList.contains('invalido'));
  });
  return ok ? { marca: '', valores: valores } : null;
}

function valorInicial(c) {
  if (c.valorInicial !== 'operador') return '';
  // en Empleados la misma persona puede estar escrita distinto ("PEREZ JUAN" y "Juan Pérez")
  var clave = function (n) { return paraBuscar(n).split(/\s+/).sort().join(' '); };
  return c.opciones.filter(function (o) { return clave(o) === clave(E.planilla.operador || ''); })[0] || '';
}

function control(c, valor, deshabilitado, esInicial) {
  var dis = deshabilitado ? ' disabled' : '';
  var base = ' class="ctl" data-campo="' + esc(c.id) + '"' + (esInicial ? ' data-inicial="1"' : '') + dis;
  if (valor === null || valor === undefined) valor = '';
  switch (c.tipo) {
    case 'numero':
      return '<input' + base + ' inputmode="decimal" autocomplete="off" value="' + esc(mostrarNumero(valor)) + '"' +
        ' aria-label="' + esc(c.etiqueta) + '">';
    case 'lista':
      if (c.varios) return variosHtml(c, valor, deshabilitado, esInicial);
      if (c.subgrupo) return '<select' + base + ' aria-label="' + esc(c.etiqueta) + '"><option value="">—</option>' + (valor ? '<option selected>' + esc(valor) + '</option>' : '') + '</select>'; // sus opciones las pone ponerQueso
      if (c.fijas && c.opciones.length && c.opciones.length <= 4 && c.opciones.join('').length <= 48) return segmentadoHtml(c, valor, dis, esInicial);
      if (esCombo(c)) {
        return '<div class="combo"><input' + base + ' data-combo autocomplete="off" value="' + esc(valor) + '" aria-label="' + esc(c.etiqueta) + '"' +
          (deshabilitado ? '' : ' placeholder="Escribí o elegí"') + '><div class="opciones-varios" hidden></div></div>';
      }
      return '<select' + base + ' aria-label="' + esc(c.etiqueta) + '"><option value="">—</option>' + ofrecidas(c, valor).map(function (o) {
        return '<option' + (String(o) === String(valor) ? ' selected' : '') + '>' + esc(o) + '</option>';
      }).join('') + '</select>';
    case 'si_no': case 'cumple': case 'neg_pos':
      return segmentadoHtml(c, valor, dis, esInicial);
    case 'fecha':
      return '<input type="date"' + base + ' value="' + esc(valor) + '">';
    case 'hora':
      return '<input type="time"' + base + ' value="' + esc(valor) + '">';
    case 'foto':
      return '<div class="foto">' + fotoDentro(c.id, valor, deshabilitado) + '</div>';
    case 'texto_largo':
      return '<textarea' + base + ' rows="3">' + esc(valor) + '</textarea>';
    default:
      return '<input' + base + ' value="' + esc(valor) + '">';
  }
}

/* ---------- Listas donde se escribe: al escribir quedan a la vista las opciones que coinciden ---------- */

var LISTA_CORTA = 8; // si solo se puede elegir y son pocas, alcanza con el desplegable
/** c.libre: se puede escribir algo que no está en la lista. Si no, lo escrito solo sirve para buscar. */
function esCombo(c) { return c.tipo === 'lista' && !c.varios && (c.libre || (!c.fijas && c.opciones.length > LISTA_CORTA)); }

/** Lo que se ofrece para elegir: sin los quesos viejos escritos a mano, que solo se ven en el registro que ya los tiene. */
function ofrecidas(c, valor) {
  return c.opciones.filter(function (o) { return !c.viejas || c.viejas.indexOf(o) < 0 || String(o) === String(valor); });
}

/** Lo que ya tenía guardado ese casillero en su registro ('' si es nuevo). */
function loGuardado(el) {
  var tr = el.closest('tr[data-id]'), id = tr && tr.getAttribute('data-id');
  var fila = id && E.planilla.filas.filter(function (f) { return f.id === id; })[0];
  return fila ? String(fila.valores[el.getAttribute('data-campo')] || '') : '';
}

/** La opción que es igual a lo escrito, sin mirar mayúsculas ni acentos. guardado: lo que ya tenía el registro, que también vale. */
function opcionIgual(c, texto, guardado) {
  var t = paraBuscar(texto).replace(/\s+/g, ' ');
  return ofrecidas(c, guardado).filter(function (o) { return paraBuscar(o).replace(/\s+/g, ' ') === t; })[0];
}

/** ¿El nombre tiene todo lo escrito, en cualquier orden? ("per ju" → Juan Pérez) */
function coincide(nombre, escrito) {
  var palabras = paraBuscar(nombre).split(/\s+/);
  return paraBuscar(escrito).split(/\s+/).every(function (p) { return palabras.some(function (x) { return x.indexOf(p) === 0; }); });
}

/** Hace andar los casilleros de lista de una parte de la pantalla (la planilla o una ventana). */
function conectarCombos(zona) {
  var esDe = function (ev) { return ev.target.hasAttribute('data-combo'); };
  zona.addEventListener('focusin', function (ev) { if (esDe(ev)) { ev.target.select(); abrirCombo(ev.target, true); } });
  zona.addEventListener('focusout', function (ev) { if (esDe(ev)) cerrarCombo(ev.target); });
  zona.addEventListener('input', function (ev) { if (esDe(ev)) abrirCombo(ev.target); });
  zona.addEventListener('mousedown', function (ev) { if (ev.target.closest('.combo .opciones-varios')) ev.preventDefault(); }); // que tocar la lista no la cierre
  zona.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-poner]');
    if (b) ponerEnCombo(b.closest('.combo').querySelector('[data-combo]'), b.getAttribute('data-poner'));
  });
  zona.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' || !esDe(ev)) return;
    var unica = ev.target.closest('.combo').querySelectorAll('[data-poner]');
    ev.preventDefault();
    if (unica.length === 1 && !campoCombo(ev.target).libre) ponerEnCombo(ev.target, unica[0].getAttribute('data-poner'));
    else cerrarCombo(ev.target);
  });
}

/** El queso del mapa de Salado puede ser un campo de texto: ahí las opciones son los tipos de queso. */
function campoCombo(el) {
  var c = campoPorId(el.getAttribute('data-campo'));
  return c.tipo === 'lista' ? c : { libre: true, opciones: E.planilla.quesosSugeridos || [] };
}

/** Avisa el cambio como si se hubiera escrito a mano. */
function avisarCambio(el) { el.dispatchEvent(new Event('change', { bubbles: true })); }

/** Muestra las opciones que coinciden (o todas, al entrar al casillero). */
function abrirCombo(el, todas) {
  var c = campoCombo(el), caja = el.closest('.combo').querySelector('.opciones-varios');
  var quedan = ofrecidas(c, loGuardado(el)).filter(function (o) { return todas || coincide(o, el.value); });
  var nota = quedan.length ? '' : !c.libre ? 'No está en la lista. Borrá y elegí uno.' : c.opciones.length ? 'No está en la lista: queda como lo escribiste.' : '';
  caja.innerHTML = quedan.map(function (o) { return '<button type="button" data-poner="' + esc(o) + '">' + esc(o) + '</button>'; }).join('') + (nota ? '<p class="chico">' + nota + '</p>' : '');
  caja.hidden = !caja.innerHTML;
}

/** Al salir del casillero: si lo escrito es una opción ("sardo"), queda como está en la lista ("SARDO"). */
function cerrarCombo(el) {
  var igual = el.value.trim() && opcionIgual(campoCombo(el), el.value, loGuardado(el));
  el.closest('.combo').querySelector('.opciones-varios').hidden = true;
  if (igual && igual !== el.value) { el.value = igual; avisarCambio(el); }
}

function ponerEnCombo(el, valor) {
  el.value = valor;
  avisarCambio(el);
  cerrarCombo(el);
}

/* ---------- Fotos: se suben apenas se sacan; en el registro queda el link ---------- */

var FOTO_LADO = 1600; // alcanza para leer un ticket y pesa unos 300 KB

function fotoDentro(id, link, deshabilitado) {
  var vista = E.fotos[link]; // las que ya se vieron o se sacaron en esta tablet se muestran en chiquito
  return '<input type="hidden" class="ctl" data-campo="' + esc(id) + '" value="' + esc(link) + '">' +
    (link ? (vista ? '<button type="button" class="foto-mini" data-accion="ver-foto" aria-label="Ver la foto"><img src="' + vista + '" alt=""></button>'
      : '<button type="button" class="boton chico-b" data-accion="ver-foto">🖼 Ver foto</button>') : '') +
    (deshabilitado ? (link ? '' : '<span class="chico">Sin foto</span>')
      : '<label class="boton chico-b">📷 ' + (link ? 'Sacar otra' : 'Sacar foto') + '<input type="file" accept="image/*" capture="environment" data-foto hidden></label>' + // capture: abre la cámara directo
        '<label class="boton chico-b">🖼 Elegir<input type="file" accept="image/*" data-foto hidden></label>' +
        (link ? '<button type="button" class="boton chico-b quitar" data-accion="quitar-foto" aria-label="Quitar la foto">✕</button>' : ''));
}

function ponerFoto(caja, link) {
  var id = caja.querySelector('.ctl').getAttribute('data-campo');
  caja.innerHTML = fotoDentro(id, link, false);
  alCambiarControl({ target: caja.querySelector('.ctl') });
}

/** Achica la foto y la pasa a JPG. */
function achicarFoto(archivo) {
  return new Promise(function (ok, mal) {
    var img = new Image(), url = URL.createObjectURL(archivo);
    img.onload = function () {
      var k = Math.min(1, FOTO_LADO / Math.max(img.naturalWidth, img.naturalHeight));
      var lienzo = document.createElement('canvas');
      lienzo.width = Math.round(img.naturalWidth * k); lienzo.height = Math.round(img.naturalHeight * k);
      lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
      URL.revokeObjectURL(url);
      ok(lienzo.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = function () { URL.revokeObjectURL(url); mal(new Error('Ese archivo no es una foto.')); };
    img.src = url;
  });
}

function subirFoto(caja, archivo) {
  var anterior = leerValor(caja.querySelector('.ctl')), tr = caja.closest('tr[data-item]');
  var primero = camposDe('fila')[0], planillaId = E.planilla.planilla.id;
  var de = E.planilla.planilla.forma === 'por_item' ? tr.getAttribute('data-item') : leerValor(tr.querySelector('[data-campo="' + primero.id + '"]'));
  caja.classList.add('subiendo');
  E.sucio = true;
  achicarFoto(archivo).then(function (foto) {
    var mandar = function () {
      return api('subirFoto', { planillaId: planillaId, foto: foto, detalle: de }).then(function (r) {
        if (!caja.isConnected) return; // ya salió de esta planilla
        E.fotos[r.link] = foto;
        caja.classList.remove('subiendo');
        ponerFoto(caja, r.link);
      }).catch(function (err) {
        if (err.codigo === 'OPERADOR' && caja.isConnected) { caja.classList.remove('subiendo'); return identificar(function () { caja.classList.add('subiendo'); mandar(); }); }
        throw err;
      });
    };
    return mandar();
  }).catch(function (err) {
    caja.classList.remove('subiendo');
    if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return manejarError(err);
    if (caja.isConnected) caja.querySelectorAll('[data-foto]').forEach(function (x) { x.value = ''; });
    mensajeModal('No se pudo subir la foto', err.message + (anterior ? '\n\nQueda la foto que estaba.' : ''), 'texto-error');
  });
}

function verFoto(b) {
  var link = leerValor(b.closest('.foto').querySelector('.ctl')), planillaId = E.planilla.planilla.id;
  var admin = E.info.tipo === 'admin', estado = E.estadoFotos[link];
  var mostrar = function (cuerpo, conEstado) {
    modal('<div class="foto-grande">' + cuerpo + '</div>' + (conEstado ? '<p class="modal-texto foto-estado">' + estadoFotoTexto(estado) + '</p>' : '') +
      '<div class="fila-botones">' + (conEstado && admin ? '<button class="boton secundario" data-m="conservar">' + (estado.conservar ? 'Dejar de conservar' : '📌 Conservar') + '</button>' : '') +
      '<button class="boton principal" data-m="cancelar">Cerrar</button></div><p class="form-error"></p>',
      function (m) {
        var c = m.querySelector('[data-m="conservar"]');
        if (c) c.onclick = function () {
          c.disabled = true; c.textContent = 'Guardando…';
          api('conservarFoto', { planillaId: planillaId, link: link, conservar: !estado.conservar }).then(function (r) {
            E.estadoFotos[link] = r;
            if (m.contains(c)) verFoto(b);
          }).catch(function (err) {
            if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return manejarError(err);
            c.disabled = false; c.textContent = estado.conservar ? 'Dejar de conservar' : '📌 Conservar';
            m.querySelector('.form-error').textContent = err.message;
          });
        };
      });
  };
  // al administrador se le muestra siempre hasta cuándo queda, para que pueda conservarla
  if (E.fotos[link] && (estado || !admin)) return mostrar('<img src="' + E.fotos[link] + '" alt="Foto del registro">', !!estado);
  mostrar('<div class="cargando"><div class="ruedita"></div>Abriendo la foto…</div>');
  var espera = $modal.firstChild;
  api('verFoto', { planillaId: planillaId, link: link }).then(function (r) {
    E.fotos[link] = r.foto; E.estadoFotos[link] = r.estado;
    if ($modal.firstChild === espera) verFoto(b); // si no la cerró mientras cargaba
  }).catch(function (err) {
    cerrarModal();
    if (err.codigo === 'OPERADOR') return identificar(function () { verFoto(b); });
    if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return manejarError(err);
    mensajeModal('No se pudo ver la foto', err.message, 'texto-error');
  });
}

function estadoFotoTexto(e) {
  return e.conservar ? '📌 Marcada para <b>conservar</b>: no se borra.'
    : e.papelera ? 'Ya pasó su plazo: está en la papelera del Drive y en unos días se borra del todo.'
    : 'Se guarda hasta el <b>' + esc(fechaCorta(e.vence)) + '</b>. Después se borra sola; los datos del registro quedan.';
}

/* Lista donde se puede elegir a más de uno: cada elegido es una etiqueta con ✕; se guardan separados por coma. */
function partesVarios(v) {
  return String(v === null || v === undefined ? '' : v).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
}

function variosHtml(c, valor, deshabilitado, esInicial) {
  var elegidos = partesVarios(valor);
  return '<div class="varios ctl" data-campo="' + esc(c.id) + '" data-valor="' + esc(elegidos.join(', ')) + '"' +
    (esInicial ? ' data-inicial="1"' : '') + (deshabilitado ? ' data-fijo="1"' : '') + '>' + variosDentro(c, elegidos, deshabilitado) + '</div>';
}

function variosDentro(c, elegidos, deshabilitado) {
  return elegidos.map(function (x) {
    return '<span class="etiqueta-persona">' + esc(x) + (deshabilitado ? '' :
      ' <button type="button" data-quitar="' + esc(x) + '" aria-label="Quitar a ' + esc(x) + '">✕</button>') + '</span>';
  }).join('') + (deshabilitado ? '' : '<input class="buscar" autocomplete="off" autocapitalize="words" aria-label="' + esc(c.etiqueta) + '" placeholder="' +
    (elegidos.length ? '+ Agregar otro…' : 'Escribí o elegí un nombre') + '"><div class="opciones-varios" hidden>' +
    c.opciones.filter(function (o) { return elegidos.indexOf(String(o)) < 0; })
      .map(function (o) { return '<button type="button" data-elegir="' + esc(o) + '">' + esc(o) + '</button>'; }).join('') +
    '<p class="chico" hidden>No hay ningún nombre así.</p></div>');
}

/** Sin acentos ni mayúsculas, para buscar. */
function paraBuscar(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }

/** Deja a la vista los nombres que tienen todo lo escrito. */
function filtrarVarios(el) {
  var escrito = el.querySelector('.buscar').value, hay = false;
  el.querySelectorAll('[data-elegir]').forEach(function (b) {
    b.hidden = !coincide(b.getAttribute('data-elegir'), escrito);
    if (!b.hidden) hay = true;
  });
  el.querySelector('.opciones-varios p').hidden = hay;
  el.querySelector('.opciones-varios').hidden = false;
}

function elegirEnVarios(el, nombre) {
  ponerVarios(el, partesVarios(leerValor(el)).concat(nombre));
  alCambiarControl({ target: el });
}

function ponerVarios(el, elegidos) {
  el.setAttribute('data-valor', elegidos.join(', '));
  el.innerHTML = variosDentro(campoPorId(el.getAttribute('data-campo')), elegidos, el.hasAttribute('data-fijo'));
}

function segmentadoHtml(c, valor, dis, esInicial) {
  return '<div class="segmentado ctl" data-campo="' + esc(c.id) + '" data-valor="' + esc(valor) + '"' + (esInicial ? ' data-inicial="1"' : '') + '>' +
    c.opciones.map(function (o) {
      return '<button type="button" data-opcion="' + esc(o) + '"' + dis + '>' + esc(textoOpcion(c, o)) + '</button>';
    }).join('') + '</div>';
}

/** Un Sí/No llamado "Válvula diversora: funciona" se muestra con el nombre arriba y "Funciona / No funciona" abajo. Se guarda Sí o No, como siempre. */
function esFunciona(c) { return c.tipo === 'si_no' && c.nivel === 'fila' && /: *funciona$/i.test(c.etiqueta); }
function tituloColumna(c) { return esFunciona(c) ? c.etiqueta.replace(/: *funciona$/i, '') : c.etiqueta; }
function textoOpcion(c, o) { return !esFunciona(c) ? o : o === 'Sí' ? 'Funciona' : 'No funciona'; }

function campoEncabezado(c) {
  var enc = E.planilla.encabezado;
  var editable = E.planilla.puedeCargar && (!enc || enc.puedeEditar);
  var valor = enc ? enc.valores[c.id] : valorInicial(c);
  return '<div class="campo-encabezado" data-enc="1"><label>' + esc(c.etiqueta) + (c.obligatorio || esCampoStock(c) ? '' : ' <span class="opcional">(opcional)</span>') + '</label>' +
    control(c, valor, !editable, !enc && valor !== '') +
    (enc ? '<div class="chico">Escrito por ' + esc(enc.modificadoPor || enc.creadoPor) + '</div>' : '') + '</div>';
}

function pintarSegmentado(grupo) {
  var v = grupo.getAttribute('data-valor');
  grupo.querySelectorAll('button').forEach(function (b) {
    var o = b.getAttribute('data-opcion');
    b.className = (o === v ? 'elegido' : '') + (o === v && (o === 'Positivo' || o === 'No cumple' || o === 'No') ? ' malo' : '');
  });
}

function leerValor(el) {
  if (!el) return '';
  return el.classList.contains('segmentado') || el.classList.contains('varios') ? (el.getAttribute('data-valor') || '') : el.value.trim();
}

function mostrarNumero(v) {
  if (v === '' || v === null || v === undefined) return '';
  return typeof v === 'number' ? String(v).replace('.', ',') : String(v);
}

/** Mismas reglas que el servidor: coma o punto decimal; en enteros "1.500" = 1500. */
function leerNumero(s, decimales) {
  s = String(s).trim().replace(/\s/g, '');
  if (s === '') return { vacio: true };
  if (decimales === 0) {
    s = s.replace(/[.,](?=\d{3}(?!\d))/g, '');
    return /^-?\d+$/.test(s) ? { valor: Number(s) } : { error: 'Número entero, sin decimales' };
  }
  if (!/^-?\d+([.,]\d+)?$/.test(s)) return { error: 'Número mal escrito' };
  return { valor: Number(s.replace(',', '.')) };
}

function campoPorId(id) {
  var nivel = id.indexOf('det:') === 0 ? 'detalle' : (id.indexOf('lis:') === 0 ? 'lista' : null);
  if (nivel) id = id.slice(4);
  return E.planilla.campos.filter(function (c) { return c.id === id && (!nivel || c.nivel === nivel); })[0];
}

function validarControl(el) {
  var c = campoPorId(el.getAttribute('data-campo'));
  if (!c) return;
  el.classList.remove('invalido', 'fuera-rango', 'avisa', 'justificado');
  el.removeAttribute('title');
  if (el.hasAttribute('data-combo') && !c.libre && !el.disabled && el.value.trim() && !opcionIgual(c, el.value, loGuardado(el))) {
    el.classList.add('invalido'); el.title = 'Elegí uno de la lista';
  }
  if (c.tipo === 'numero') {
    var n = leerNumero(el.value, c.decimales);
    if (n.error) { el.classList.add('invalido'); el.title = n.error; }
    else if (!n.vacio && ((c.min !== null && n.valor < c.min) || (c.max !== null && n.valor > c.max))) {
      el.classList.add('fuera-rango');
      if (c.avisaRango) el.classList.add('avisa');
      var tr = el.closest('tr[data-id]'), fila = tr && E.planilla.motivos && E.planilla.filas.filter(function (f) { return f.id === tr.getAttribute('data-id'); })[0];
      if (fila && fila.valores[c.id] === n.valor && motivoDe(fila, c.id)) el.classList.add('justificado');
      el.title = 'Fuera del rango esperado (' + (c.min !== null ? 'mín. ' + mostrarNumero(c.min) : '') +
        (c.min !== null && c.max !== null ? ' – ' : '') + (c.max !== null ? 'máx. ' + mostrarNumero(c.max) : '') + ')';
    }
  }
}

function alCambiarControl(ev) {
  var el = ev.target.closest ? ev.target.closest('.ctl') : null;
  if (ev.target.hasAttribute && ev.target.hasAttribute('data-foto')) {
    if (ev.type === 'change' && ev.target.files[0]) subirFoto(ev.target.closest('.foto'), ev.target.files[0]);
    return;
  }
  if (!el || el.id === 'fecha') return;
  if (ev.target.classList.contains('buscar')) { // lo escrito solo filtra: el dato es el nombre que se elige
    if (ev.type === 'input') filtrarVarios(el);
    return;
  }
  el.removeAttribute('data-inicial');
  validarControl(el);
  var tr = el.closest('tr[data-item]');
  if (tr) { tr.classList.add('modificada'); aplicarCondiciones(tr); }
  var enc = el.closest('[data-enc]');
  if (enc) enc.classList.add('modificada');
  var lis = el.closest('[data-lista]');
  if (lis) lis.classList.add('modificada');
  E.sucio = true;
  document.getElementById('estado-cambios').textContent = 'Hay cambios sin guardar';
  recalcular();
}

/** Totales y alertas en pantalla. */
function recalcular() {
  var camposFila = camposDe('fila');
  // Ej. R-001: "Litros totales" = suma de los litros de los tambos de ese camión
  camposFila.forEach(function (c) {
    if (!c.vieneDe || c.vieneDe.indexOf('detalle.') !== 0) return;
    var origen = campoPorId('det:' + c.vieneDe.slice(8));
    $app.querySelectorAll('tbody tr[data-item]').forEach(function (tr) {
      var el = tr.querySelector('[data-campo="' + c.id + '"]');
      if (!el || !tr.querySelector('.det-lineas')) return;
      var total = 0, hay = false;
      tr.querySelectorAll('[data-campo="det:' + c.vieneDe.slice(8) + '"]').forEach(function (x) {
        var n = leerNumero(x.value, origen ? origen.decimales : null);
        if (n.valor !== undefined) { total += n.valor; hay = true; }
      });
      el.value = hay ? mostrarNumero(total) : '';
    });
  });
  camposFila.forEach(function (c) {
    if (!c.suma) return;
    var total = 0;
    $app.querySelectorAll('tbody [data-campo="' + c.id + '"]').forEach(function (el) {
      var n = leerNumero(el.value, c.decimales);
      if (n.valor !== undefined) total += n.valor;
    });
    var celda = $app.querySelector('[data-total="' + c.id + '"]');
    if (celda) celda.textContent = total.toLocaleString('es-AR');
  });
  var alertas = [];
  $app.querySelectorAll('tbody tr[data-item]').forEach(function (tr) {
    var hay = false;
    camposFila.forEach(function (c) {
      if (!c.alertaSi) return;
      var v = leerValor(tr.querySelector('[data-campo="' + c.id + '"]'));
      if (v && v.toLowerCase() === c.alertaSi.toLowerCase()) {
        hay = true;
        alertas.push(c.etiqueta + ' ' + v.toUpperCase() + ' en ' + tr.getAttribute('data-item'));
      }
    });
    tr.classList.toggle('fila-alerta', hay);
  });
  document.getElementById('banner-alerta').innerHTML = alertas.length
    ? '<div class="banner-alerta">⚠ ' + alertas.map(esc).join('<br>⚠ ') + '</div>' : '';
}

function malEscrito(el) { return el.hasAttribute('data-combo') ? 'no está en la lista: elegí uno' : 'está mal escrito'; }

function filaTieneDatos(tr, campos) {
  return campos.some(function (c) {
    var el = tr.querySelector('[data-campo="' + c.id + '"]');
    return el && !el.hasAttribute('data-inicial') && leerValor(el) !== '';
  });
}

/** Texto chico bajo el título de la columna: "(opcional)" o, si es de un grupo "Uno de", que hace falta al menos uno. */
function notaObligatorio(c, campos) {
  if (c.grupo) {
    var n = campos.filter(function (o) { return o.grupo === c.grupo; }).length;
    return n > 1 ? ' <span class="opcional">(al menos uno de los ' + (n === 2 ? 'dos' : n) + ')</span>' : '';
  }
  return c.obligatorio ? '' : ' <span class="opcional">(' + (c.subgrupo ? 'si tiene' : 'opcional') + ')</span>';
}

/** Grupos "Uno de" sin ningún campo completo en la fila: devuelve las etiquetas de cada grupo. */
function faltanGrupos(campos, valores) {
  var grupos = {}, orden = [];
  campos.forEach(function (c) {
    if (!c.grupo) return;
    if (!grupos[c.grupo]) { grupos[c.grupo] = { etiquetas: [], alguno: false }; orden.push(c.grupo); }
    grupos[c.grupo].etiquetas.push(tituloColumna(c));
    if (valores[c.id]) grupos[c.grupo].alguno = true;
  });
  return orden.filter(function (g) { return !grupos[g].alguno; }).map(function (g) { return grupos[g].etiquetas; });
}

/** Cartel con las alertas que devolvió el servidor al guardar o marcar una hora. */
function mostrarAlertas(r) {
  if (!r.alertas || !r.alertas.length) return;
  mensajeModal('⚠ ALERTA', r.alertas.map(function (a) { return a.texto; }).join('\n') + '\n\n' +
    (r.emailAlertaEnviado ? 'Se avisó por email a los administradores.' : 'ATENCIÓN: no se pudo enviar el email. Avisá a un administrador personalmente.'),
    'texto-error');
}

function guardar() {
  var d = E.planilla;
  var camposFila = camposDe('fila'), camposEnc = camposDe('encabezado'), camposDet = camposDe('detalle');
  var filas = [], errores = [];
  $app.querySelectorAll('.tabla-planilla > tbody > tr.modificada').forEach(function (tr) {
    var id = tr.getAttribute('data-id');
    var detalle = camposDet.length ? leerLineas(tr.querySelectorAll('.det-linea'), camposDet, 'det:', tr.getAttribute('data-item'), errores) : null;
    if (!id && !filaTieneDatos(tr, camposFila) && !(detalle && detalle.length)) return; // fila nueva vacía: no se guarda
    var item = tr.getAttribute('data-item');
    var valores = {}, faltan = [];
    camposFila.forEach(function (c) {
      var el = tr.querySelector('[data-campo="' + c.id + '"]');
      valores[c.id] = leerValor(el);
      if (c.vieneDe) return; // se calcula solo
      if (!campoAplica(c, tr)) { valores[c.id] = ''; return; }
      if ((c.obligatorio && !valores[c.id]) || (c.subgrupo && faltaSubgrupo(c, tr))) faltan.push(c.etiqueta);
      if (el && el.classList.contains('invalido')) errores.push(item + ': "' + c.etiqueta + '" ' + malEscrito(el));
    });
    faltanGrupos(camposFila, valores).forEach(function (et) { faltan.push(et.join(' o ')); });
    if (detalle && !detalle.length && camposDet.some(function (c) { return c.obligatorio; })) {
      faltan.push('al menos un ' + camposDet[0].etiqueta.toLowerCase() + ' en "' + d.planilla.nombreDetalle + '"');
    }
    if (faltan.length) errores.push(item + ': falta ' + faltan.join(', '));
    var f = { id: id, marca: tr.getAttribute('data-marca'), item: item, valores: valores };
    if (detalle) f.detalle = detalle;
    filas.push(f);
  });
  var lista = null;
  var bloqueLista = $app.querySelector('[data-lista].modificada');
  if (bloqueLista) {
    lista = { marca: d.lista.marca, lineas: leerLineas(bloqueLista.querySelectorAll('.lis-linea'), camposDe('lista'), 'lis:', d.lista.nombre, errores) };
  }
  var encabezado = null;
  var bloqueEnc = $app.querySelectorAll('[data-enc].modificada');
  // Primera carga del día: los datos del día obligatorios (ej. Temperatura en R-011) se piden junto con las filas.
  var encPendiente = d.puedeCargar && !d.encabezado && filas.length && camposEnc.some(function (c) { return c.obligatorio; });
  if (bloqueEnc.length || encPendiente) {
    encabezado = { marca: d.encabezado ? d.encabezado.marca : '', valores: {} };
    var faltanEnc = [];
    camposEnc.forEach(function (c) {
      var el = $app.querySelector('[data-enc] [data-campo="' + c.id + '"]');
      encabezado.valores[c.id] = leerValor(el);
      if (c.obligatorio && !encabezado.valores[c.id]) faltanEnc.push(c.etiqueta);
      if (el && el.classList.contains('invalido')) errores.push('Datos del día: "' + c.etiqueta + '" ' + malEscrito(el));
    });
    if (faltanEnc.length) errores.push('Datos del día: falta ' + faltanEnc.join(', '));
  }
  if ($app.querySelector('.foto.subiendo')) { mensajeModal('Esperá un momento', 'Se está subiendo una foto. Cuando termine, tocá Guardar de nuevo.'); return; }
  $app.querySelectorAll('.varios .buscar').forEach(function (b) {
    if (b.value.trim()) errores.push('Escribiste "' + b.value.trim() + '" en "' + b.getAttribute('aria-label') + '" pero no lo elegiste: tocá el nombre en la lista, o borrá lo escrito');
  });
  if (!filas.length && !encabezado && !lista && !errores.length) { aviso('No hay cambios para guardar.'); return; }
  if (errores.length) { mensajeModal('Falta completar', '• ' + errores.join('\n• '), 'texto-error'); return; }

  var boton = $app.querySelector('[data-accion="guardar"]');
  boton.disabled = true; boton.textContent = 'Guardando…';
  api('guardarPlanilla', { planillaId: d.planilla.id, fecha: d.fecha, filas: filas, encabezado: encabezado, lista: lista })
    .then(function (r) {
      E.planilla = r; E.sucio = false;
      marcarHecha(r);
      pintarPlanilla();
      aviso('Guardado ✓', 'ok');
      mostrarAlertas(r);
    })
    .catch(function (err) {
      boton.disabled = false; boton.textContent = '💾 Guardar';
      if (err.codigo === 'OPERADOR') return identificar(guardar); // sigue con lo cargado
      if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return manejarError(err);
      mensajeModal('No se pudo guardar', err.message, 'texto-error');
    });
}

/* ================= Detalle, lista del día, valores automáticos y cierre ================= */

/** Columnas de la tabla: los campos de la fila y, si hay, la columna del detalle (ej. "Tambos que trae"). */
function columnas() {
  var campos = camposDe('fila');
  if (!camposDe('detalle').length) return campos;
  // va justo antes del total que se calcula con él (ej. antes de "Litros totales"), o al final
  var pos = campos.map(function (c) { return (c.vieneDe || '').indexOf('detalle.') === 0; }).indexOf(true);
  // en una lista de control (ej. vehículos lavados del POES de recibo), antes de las observaciones
  if (E.planilla.planilla.forma === 'control') pos = campos.map(function (c) { return c.tipo === 'texto_largo'; }).indexOf(true);
  if (pos < 0) pos = campos.length;
  return campos.slice(0, pos).concat(['detalle'], campos.slice(pos));
}

function conPrefijo(c, prefijo) {
  var x = {};
  Object.keys(c).forEach(function (k) { x[k] = c[k]; });
  x.id = prefijo + c.id;
  return x;
}

/** Control chico para una línea de detalle o de la lista: el nombre del campo va como texto de ayuda. */
function controlLinea(c, prefijo, valor, deshabilitado) {
  // "hoy": la fecha viene puesta con el día de la planilla y se puede cambiar (ej. salidas de leche)
  var inicial = c.valorInicial === 'hoy' && !valor && !deshabilitado;
  return control(conPrefijo(c, prefijo), inicial ? E.planilla.fecha : valor, deshabilitado, inicial)
    .replace('<option value="">—</option>', '<option value="">' + esc(c.etiqueta) + '</option>')
    .replace('<input', '<input placeholder="' + esc(c.etiqueta) + '"');
}

function lineaDetalleHtml(l, editable) {
  return '<div class="det-linea" data-id="' + esc(l ? l.id : '') + '">' +
    camposDe('detalle').map(function (c) { return controlLinea(c, 'det:', l ? l.valores[c.id] : '', !editable); }).join('') +
    (editable ? '<button type="button" class="boton chico-b quitar" data-accion="quitar-linea" title="Quitar" aria-label="Quitar">✕</button>' : '') +
    '</div>';
}

function detalleHtml(fila, editable) {
  var lineas = fila ? (fila.detalle || []) : [];
  var html = lineas.map(function (l) { return lineaDetalleHtml(l, editable); }).join('');
  if (editable && !lineas.length) html += lineaDetalleHtml(null, true);
  if (!editable && !lineas.length) html = '<span class="chico">—</span>';
  var primero = camposDe('detalle')[0];
  return '<div class="det-lineas">' + html + '</div>' +
    (editable ? '<button type="button" class="boton chico-b" data-accion="agregar-linea">+ ' + esc(primero.etiqueta.toLowerCase()) + '</button>' : '');
}

/** Valor que llega de otra planilla (ej. en la R-002, los litros de ese tambo cargados en la R-001). */
function valorCalculado(c, item) {
  if (c.vieneDe.indexOf('detalle.') === 0) return '';
  var v = ((E.planilla.calculados || {})[c.id] || {})[String(item.nombre).toLowerCase()];
  return v === undefined ? '' : v;
}

function controlCalculado(c, valor) {
  var origen = c.vieneDe === 'quesos.rnpa' ? 'Se completa solo según el queso' : c.vieneDe.indexOf('detalle.') === 0 ? 'Se suma solo' : 'Viene de la ' + c.vieneDe.split('.')[0].replace(/^R/, 'R-');
  return '<input class="ctl calc' + (c.vieneDe === 'quesos.rnpa' ? ' rnpa' : '') + '" data-campo="' + esc(c.id) + '" disabled title="' + esc(origen) + '" value="' +
    esc(c.tipo === 'numero' ? mostrarNumero(valor) : (valor === null || valor === undefined ? '' : valor)) + '">';
}

function lineaListaHtml(l, editable) {
  return '<tr class="lis-linea" data-id="' + esc(l ? l.id : '') + '">' +
    camposDe('lista').map(function (c) { return '<td>' + controlLinea(c, 'lis:', l ? l.valores[c.id] : '', !editable) + '</td>'; }).join('') +
    (editable ? '<td><button type="button" class="boton chico-b quitar" data-accion="quitar-linea" title="Quitar" aria-label="Quitar">✕</button></td>' : '') +
    '</tr>';
}

/** Lista del día (ej. R-008: insumos, lote y consumo). */
function listaDelDiaHtml() {
  var L = E.planilla.lista;
  if (!L) return '';
  var editable = L.puedeEditar;
  var campos = camposDe('lista');
  var filas = L.lineas.map(function (l) { return lineaListaHtml(l, editable); }).join('');
  if (editable && !L.lineas.length) filas += lineaListaHtml(null, true);
  if (!editable && !L.lineas.length) filas = '<tr><td colspan="' + campos.length + '" class="chico">Sin datos</td></tr>';
  return '<div class="lista-dia" data-lista="1"><h3>' + esc(L.nombre) + '</h3>' +
    '<div class="tabla-envoltorio"><table class="tabla-lista"><thead><tr>' +
    campos.map(function (c) { return '<th>' + esc(c.etiqueta) + (c.obligatorio ? '' : ' <span class="opcional">(opcional)</span>') + '</th>'; }).join('') +
    (editable ? '<th></th>' : '') + '</tr></thead><tbody>' + filas + '</tbody></table></div>' +
    (editable ? '<button type="button" class="boton secundario" data-accion="agregar-lista">+ Agregar ' + esc(campos[0].etiqueta.toLowerCase()) + '</button>' : '') +
    '</div>';
}

/** Lee las líneas de un detalle o de la lista. Las vacías no se mandan. */
function leerLineas(nodos, campos, prefijo, nombre, errores) {
  var lineas = [];
  Array.prototype.forEach.call(nodos, function (n) {
    var valores = {}, hay = false, faltan = [];
    campos.forEach(function (c) {
      var el = n.querySelector('[data-campo="' + prefijo + c.id + '"]');
      valores[c.id] = leerValor(el);
      if (valores[c.id] !== '' && !(el && el.hasAttribute('data-inicial'))) hay = true;
      if (el && el.classList.contains('invalido')) errores.push(nombre + ': "' + c.etiqueta + '" ' + malEscrito(el));
    });
    if (!hay) return;
    campos.forEach(function (c) { if (c.obligatorio && !valores[c.id]) faltan.push(c.etiqueta); });
    if (faltan.length) errores.push(nombre + ': falta ' + faltan.join(', ') + ' en una línea');
    lineas.push({ id: n.getAttribute('data-id'), valores: valores });
  });
  return lineas;
}

function marcarCambio(cont) {
  if (cont) cont.classList.add('modificada');
  E.sucio = true;
  document.getElementById('estado-cambios').textContent = 'Hay cambios sin guardar';
  recalcular();
}

/** Agrega un renglón vacío al final y deja listo su primer casillero. */
function agregarRenglon(cont, html) {
  cont.insertAdjacentHTML('beforeend', html);
  var nueva = cont.lastElementChild;
  nueva.querySelectorAll('.segmentado').forEach(pintarSegmentado);
  var primero = nueva.querySelector('.ctl');
  if (primero && primero.focus) primero.focus();
}

function agregarLinea(b) { agregarRenglon(b.parentNode.querySelector('.det-lineas'), lineaDetalleHtml(null, true)); }
function agregarALista() { agregarRenglon($app.querySelector('.tabla-lista tbody'), lineaListaHtml(null, true)); }

function quitarLinea(b) {
  var linea = b.closest('.det-linea, .lis-linea');
  var cont = linea.closest('tr[data-item]') || linea.closest('[data-lista]');
  linea.parentNode.removeChild(linea);
  marcarCambio(cont);
}

/** Aviso de día cerrado (con el botón para reabrir, si es administrador) o de día reabierto. */
function cierreHtml() {
  var d = E.planilla;
  if (d.sigueAbierta) {
    return '<div class="banner-reabierto">✏ Estás cargando el <b>' + esc(fechaLarga(d.fecha)) + '</b>. Podés agregar los registros que falten y completar lo que quedó vacío. Lo que ya estaba cargado no se cambia.' +
      (d.puedeReabrir ? ' <button class="boton chico-b" data-accion="reabrir">🔓 Reabrir para corregir</button>' : '') +
      ' <button class="boton chico-b" data-accion="ver-fecha" data-fecha="' + esc(d.hoy) + '">Ir a hoy</button></div>';
  }
  if (d.cerrado) {
    var faltan = camposDe('fila').filter(function (c) { return c.completaDespues && d.filas.some(function (f) { return f.completables.indexOf(c.id) >= 0; }); });
    return (faltan.length ? '<div class="banner-reabierto">✏ Todavía se puede completar <b>' + esc(faltan.map(function (c) { return c.etiqueta; }).join(' · ')) + '</b> donde quedó vacío. Elegí el valor y tocá Guardar.</div>' : '') +
      '<div class="banner-cerrado">🔒 Este día está cerrado: ' + (faltan.length ? 'lo demás ya no se puede cambiar.' : 'ya no se puede cambiar.') +
      (d.puedeReabrir ? ' <button class="boton chico-b" data-accion="reabrir">🔓 Reabrir para corregir</button>'
        : ' Si hay que corregir algo, pedíselo a un administrador.') + '</div>';
  }
  if (d.reapertura) {
    return '<div class="banner-reabierto">🔓 Día reabierto hoy por ' + esc(d.reapertura.por) + '. Motivo: <b>' + esc(d.reapertura.motivo) +
      '</b>. Se puede corregir hasta las 24 h; cada cambio queda en el historial con este motivo.</div>';
  }
  var dias = (d.diasAbiertos || []).length ? '<div class="banner-reabierto">📅 ¿Falta cargar un día anterior? ' + d.diasAbiertos.map(function (x) {
    return '<button class="boton chico-b" data-accion="ver-fecha" data-fecha="' + esc(x.fecha) + '">' + esc(fechaCorta(x.fecha)) + ' (' + (x.cantidad || 'sin') + (x.cantidad === 1 ? ' registro' : ' registros') + ')</button>';
  }).join(' ') + '</div>' : '';
  return dias + (d.sinCompletar || []).map(function (s) {
    return '<div class="banner-reabierto">✏ Del ' + esc(fechaCorta(s.fecha)) + ' quedó sin completar <b>' + esc(s.campo) + '</b> (' + s.cantidad + '). ' +
      '<button class="boton chico-b" data-accion="ver-fecha" data-fecha="' + esc(s.fecha) + '">Completar</button></div>';
  }).join('');
}

function reabrirDia() {
  var d = E.planilla;
  modal('<h2>Reabrir ' + esc(d.planilla.codigo) + ' del ' + esc(fechaLarga(d.fecha)) + '</h2><form class="formulario">' +
    '<p class="modal-texto">Vas a poder corregir ese día hasta las 24 h de hoy. El motivo queda en el historial junto a cada cambio.</p>' +
    '<label>Motivo de la corrección<textarea name="motivo" rows="3" required minlength="5" placeholder="Ej.: litros mal cargados en un tambo"></textarea></label>' +
    pieFormulario('Reabrir'),
    function (m) {
      var f = m.querySelector('form');
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var boton = f.querySelector('[type="submit"]');
        boton.disabled = true;
        api('reabrirDia', { planillaId: d.planilla.id, fecha: d.fecha, motivo: f.motivo.value })
          .then(function (r) { cerrarModal(); E.planilla = r; E.sucio = false; pintarPlanilla(); aviso('Día reabierto ✓', 'ok'); })
          .catch(function (err) { boton.disabled = false; m.querySelector('.form-error').textContent = err.message; });
      };
    });
}

/* ================= Vista para imprimir (auditorías) ================= */

function dialogoImprimir() {
  var d = E.planilla;
  if (E.sucio) { aviso('Primero guardá (o descartá) los cambios de la planilla.', 'error'); return; }
  var primeroDelMes = d.fecha.slice(0, 8) + '01';
  modal('<h2>Ver / imprimir ' + esc(d.planilla.codigo) + '</h2><form class="formulario">' +
    '<p class="modal-texto">Se arma con el formato de la planilla en papel, para imprimir o guardar como PDF.</p>' +
    '<div class="dos-columnas"><label>Desde<input type="date" name="desde" required value="' + esc(d.fecha) + '" max="' + esc(d.hoy) + '"></label>' +
    '<label>Hasta<input type="date" name="hasta" required value="' + esc(d.fecha) + '" max="' + esc(d.hoy) + '"></label></div>' +
    '<p><button type="button" class="boton chico-b" data-m="mes">Todo este mes</button></p>' +
    (partesGrupo(d.planilla).length > 1 ? '<label class="check"><input type="checkbox" name="todo" checked> Incluir todas las partes (' +
      esc(partesGrupo(d.planilla).map(function (p) { return p.pestana || p.nombre; }).join(', ')) + ')</label>' : '') +
    (d.campos.some(function (c) { return c.tipo === 'foto'; }) ? '<label class="check"><input type="checkbox" name="fotos"> Incluir las fotos (al final, en hojas aparte)</label>' : '') +
    (E.info.tipo === 'admin' && d.campos.some(function (c) { return c.subgrupo; }) ? '<label class="check"><input type="checkbox" name="internos"> Incluir datos internos (el subgrupo del queso)</label>' : '') +
    pieFormulario('Ver'),
    function (m) {
      var f = m.querySelector('form');
      m.querySelector('[data-m="mes"]').onclick = function () { f.desde.value = primeroDelMes; f.hasta.value = d.fecha; };
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var boton = f.querySelector('[type="submit"]');
        boton.disabled = true; boton.textContent = 'Armando…';
        var ids = f.todo && f.todo.checked ? partesGrupo(d.planilla).map(function (p) { return p.id; }) : [d.planilla.id];
        var resultados = [];
        // una parte por vez (cada una es una planilla con su hoja)
        ids.reduce(function (cadena, id) {
          return cadena.then(function () {
            return api('verParaImprimir', { planillaId: id, desde: f.desde.value, hasta: f.hasta.value, internos: !!(f.internos && f.internos.checked) }).then(function (r) { resultados.push(r); });
          });
        }, Promise.resolve())
          .then(function () {
            return f.fotos && f.fotos.checked ? traerFotos(fotosDe(resultados), function (texto) { boton.textContent = texto; }) : null;
          })
          .then(function (fotos) {
            if (!m.isConnected) return; // la cerró mientras se armaba
            cerrarModal(); pintarImpresion(resultados, fotos);
          })
          .catch(function (err) {
            if (err.codigo === 'OPERADOR') return identificar(dialogoImprimir);
            boton.disabled = false; boton.textContent = 'Ver'; m.querySelector('.form-error').textContent = err.message;
          });
      };
    });
}

var MAX_FOTOS_IMPRESION = 40; // unas 10 hojas

/** Fotos de los registros que se van a imprimir (sin los anulados), con el texto que va debajo de cada una. */
function fotosDe(rs) {
  var fotos = [];
  rs.forEach(function (r) {
    var campos = r.campos.filter(function (c) { return c.nivel === 'fila'; });
    var deFoto = campos.filter(function (c) { return c.tipo === 'foto'; });
    r.dias.forEach(function (dia) {
      dia.filas.forEach(function (f, i) {
        if (f.estado === 'Anulado') return;
        deFoto.forEach(function (c) {
          if (!f.valores[c.id]) return;
          var de = r.planilla.forma === 'por_item' ? f.item : 'N° ' + (i + 1) + ' · ' + valorImpreso(campos[0], f.valores[campos[0].id]);
          fotos.push({ planillaId: r.planilla.id, link: f.valores[c.id], texto: fechaCorta(dia.fecha) + ' · ' + de });
        });
      });
    });
  });
  return fotos;
}

/** Trae las fotos del servidor, de a 3 a la vez. Si alguna no se puede abrir, en la hoja se avisa cuál. */
function traerFotos(fotos, avance) {
  if (fotos.length > MAX_FOTOS_IMPRESION) {
    return Promise.reject(new Error('En esos días hay ' + fotos.length + ' fotos y se pueden imprimir hasta ' + MAX_FOTOS_IMPRESION + ' por vez. Elegí menos días, o destildá "Incluir las fotos".'));
  }
  var siguiente = 0, listas = 0;
  var traer = function () {
    var x = fotos[siguiente++];
    if (!x) return Promise.resolve();
    return (E.fotos[x.link] ? Promise.resolve() : api('verFoto', { planillaId: x.planillaId, link: x.link }).then(function (r) { E.fotos[x.link] = r.foto; }))
      .catch(function (err) { if (err.codigo === 'OPERADOR' || err.codigo === 'SESION' || err.codigo === 'DENEGADO') throw err; })
      .then(function () { listas++; avance('Fotos: ' + listas + ' de ' + fotos.length + '…'); return traer(); });
  };
  return Promise.all([traer(), traer(), traer()]).then(function () { return fotos; });
}

/** Hojas de fotos, de a 4. */
function fotosImpresas(fotos) {
  var html = '';
  for (var i = 0; i < fotos.length; i += 4) {
    html += '<section class="imp-fotos"><h3>Fotos</h3><div>' + fotos.slice(i, i + 4).map(function (x) {
      return '<figure>' + (E.fotos[x.link] ? '<img src="' + E.fotos[x.link] + '" alt="">' : '<p class="imp-sin-foto">No se pudo abrir esta foto. Puede que ya se haya borrado (se guardan 30 días).</p>') +
        '<figcaption>' + esc(x.texto) + '</figcaption></figure>';
    }).join('') + '</div></section>';
  }
  return html;
}

/** Partes del grupo de una planilla (ej. Pre-op, Op y Post-op de un POES); vacío si no está en un grupo. */
function partesGrupo(pl) {
  return pl.grupo && E.info ? hermanas(pl) : [];
}

function fechaCorta(clave) {
  var p = String(clave || '').split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(clave || '');
}

function valorImpreso(c, v) {
  if (v === null || v === undefined || v === '') return '';
  if (c.tipo === 'numero') return mostrarNumero(v);
  if (c.tipo === 'fecha') return fechaCorta(v);
  if (c.tipo === 'foto') return 'Sí';
  return textoOpcion(c, String(v));
}

function lecheImpresa(p) {
  if (!p) return '';
  return '<div class="imp-subtitulo">Ingreso de leche del día (litros)</div><div class="leche-tambos imp-leche">' +
    p.tambos.map(function (t) { return '<div><span>' + esc(t.nombre) + '</span><b>' + miles(t.litros) + '</b></div>'; }).join('') +
    '</div><div class="imp-datos"><span><b>Total leche:</b> ' + (miles(p.leche) || '0') + '</span><span><b>Kilos producidos:</b> ' + (conDecimal(p.kilos) || '0') +
    '</span><span><b>Litros elaborados:</b> ' + litrosTexto(p.litros) + '</span><span><b>Rendimiento:</b> ' + porciento(p.rinde) + '</span></div>' +
    '<div class="imp-datos"><span><b>Stock con el que arrancó el día:</b> ' + litrosTexto(p.stock.inicial) + '</span><span><b>+ Entró:</b> ' + litrosTexto(p.stock.entro) + '</span><span><b>− Salidas:</b> ' + litrosTexto(p.stock.salio) +
    '</span><span><b>− Stock real que quedó:</b> ' + litrosTexto(p.stock.final) + '</span></div>';
}

/** Arma el contenido de cada día de una planilla: { 'aaaa-mm-dd': html }. */
function cuerposPorDia(r) {
  var pl = r.planilla;
  var campos = function (nivel) { return r.campos.filter(function (c) { return c.nivel === nivel; }); };
  var cFila = campos('fila'), cDet = campos('detalle'), cLis = campos('lista');
  // los stocks de leche ya salen en la cuenta de la leche (lecheImpresa)
  var cEnc = campos('encabezado').filter(function (c) { return pl.id !== 'PG001' || CAMPOS_STOCK.indexOf(c.id) < 0; });
  var porItem = pl.forma === 'por_item';
  // columna del detalle: antes del total que se calcula con él (ej. "Litros totales"), o al final
  var cols = cFila.slice();
  if (cDet.length) {
    var pos = cFila.map(function (c) { return (c.vieneDe || '').indexOf('detalle.') === 0; }).indexOf(true);
    cols.splice(pos < 0 ? cols.length : pos, 0, 'detalle');
  }
  var hayTotales = cFila.some(function (c) { return c.suma; });
  // datos del día: los cortos van arriba (ej. control pre operacional, leche de los silos), los textos largos abajo
  var encArriba = cEnc.filter(function (c) { return c.tipo !== 'texto_largo'; });
  var encAbajo = cEnc.filter(function (c) { return c.tipo === 'texto_largo'; });
  var datosDia = function (lista, enc) {
    if (!lista.length) return '';
    return '<div class="imp-datos">' + lista.map(function (c) {
      return '<span><b>' + esc(c.etiqueta) + ':</b> ' + (enc ? esc(valorImpreso(c, enc.valores[c.id])) : '') + '</span>';
    }).join('') + '</div>';
  };

  var dias = r.dias.map(function (dia) {
    var totales = {};
    var filas = dia.filas.map(function (f, i) {
      var anulada = f.estado === 'Anulado';
      return '<tr' + (anulada ? ' class="anulada"' : '') + '><td>' + esc(porItem ? f.item : String(i + 1)) + '</td>' +
        cols.map(function (c) {
          if (c === 'detalle') {
            return '<td>' + f.detalle.map(function (l) {
              return esc(cDet.map(function (x) { return valorImpreso(x, l[x.id]); }).filter(String).join(': '));
            }).join('<br>') + '</td>';
          }
          var v = f.valores[c.id];
          c = conReloj(c, f.valores, r.reloj);
          if (c.suma && !anulada && typeof v === 'number') totales[c.id] = (totales[c.id] || 0) + v;
          return '<td' + (!anulada && fueraDeRango(c, f.valores) ? ' class="imp-fuera"' : '') + '>' + esc(valorImpreso(c, v)) + (c.medirDesde && valorParaRango(c, f.valores) !== null ? ' (' + valorParaRango(c, f.valores) + ' min)' : '') + '</td>';
        }).join('') +
        '<td class="imp-cargo">' + (anulada ? '<b>ANULADO</b> ' : '') + esc(f.creadoPor) + ' ' + esc(String(f.creadoEl || '').slice(-5)) +
        (f.modificadoPor ? '<br><small>corrigió ' + esc(f.modificadoPor) + '</small>' : '') + '</td></tr>';
    }).join('');
    var tabla = dia.filas.length
      ? '<table class="imp-tabla"><thead><tr><th>' + esc(porItem ? pl.etiquetaItem : 'N°') + '</th>' +
        cols.map(function (c) { return '<th>' + esc(c === 'detalle' ? pl.nombreDetalle : tituloColumna(c)) + '</th>'; }).join('') +
        '<th>Cargó</th></tr></thead><tbody>' + filas + '</tbody>' +
        (hayTotales ? '<tfoot><tr><th>Total</th>' + cols.map(function (c) {
          return '<td>' + (c !== 'detalle' && c.suma ? esc(mostrarNumero(totales[c.id] || 0)) : '') + '</td>';
        }).join('') + '<td></td></tr></tfoot>' : '') + '</table>'
      : '<p class="chico">Sin registros.</p>';
    var desvios = [];
    dia.filas.forEach(function (f, i) {
      (f.desvios || []).forEach(function (x) {
        desvios.push('<tr><td>' + (i + 1) + '</td><td>' + esc(x.texto) + '</td><td>' + (x.motivo ? esc(x.motivo) + ' <small>(' + esc(x.por) + ', ' + esc(x.el) + ')</small>' : '<b class="sin-justificar">Sin justificar</b>') + '</td></tr>');
      });
    });
    if (desvios.length) tabla += '<div class="imp-subtitulo">Fuera de rango</div><table class="imp-tabla"><thead><tr><th>N°</th><th>Etapa o medición</th><th>Motivo</th></tr></thead><tbody>' + desvios.join('') + '</tbody></table>';
    // Impresión como ficha (ej. CA-001): cada registro en un bloque, el detalle con columna "Firma" y líneas de firma al pie
    if (pl.ficha) {
      tabla = dia.filas.filter(function (f) { return f.estado !== 'Anulado'; }).map(function (f) {
        var seccion = '';
        return '<div class="imp-ficha">' +
          '<div class="imp-ficha-datos">' + cFila.map(function (c) {
            var titulo = '';
            if ((c.seccion || '') !== seccion) { seccion = c.seccion || ''; if (seccion) titulo = '<div class="ancho imp-seccion">' + esc(seccion) + '</div>'; }
            return titulo + '<div' + (c.tipo === 'texto_largo' ? ' class="ancho"' : '') + '><b>' + esc(c.etiqueta) + ':</b> ' + esc(valorImpreso(c, f.valores[c.id])) + '</div>';
          }).join('') + '</div>' +
          (cDet.length ? '<div class="imp-subtitulo">' + esc(pl.nombreDetalle) + '</div><table class="imp-tabla"><thead><tr><th>N°</th>' +
            cDet.map(function (c) { return '<th>' + esc(c.etiqueta) + '</th>'; }).join('') + (pl.forma === 'control' ? '' : '<th class="imp-firma">Firma</th>') + '</tr></thead><tbody>' +
            f.detalle.map(function (l, j) {
              return '<tr><td>' + (j + 1) + '</td>' + cDet.map(function (c) { return '<td>' + esc(valorImpreso(c, l[c.id])) + '</td>'; }).join('') + (pl.forma === 'control' ? '' : '<td></td>') + '</tr>';
            }).join('') + '</tbody></table>' : '') +
          ((pl.firmasImprimir || []).length ? '<div class="imp-firmas">' + pl.firmasImprimir.map(function (t) {
            return '<div><div class="imp-linea"></div>' + esc(t) + '</div>';
          }).join('') + '</div>' : '') +
          '<div class="imp-generado">Cargó ' + esc(f.creadoPor) + ' ' + esc(f.creadoEl) + (f.modificadoPor ? ' · corrigió ' + esc(f.modificadoPor) : '') + '</div>' +
          '</div>';
      }).join('') || '<p class="chico">Sin registros.</p>';
    }
    var lista = cLis.length && dia.lista.length
      ? '<table class="imp-tabla imp-lista"><thead><tr>' + cLis.map(function (c) { return '<th>' + esc(c.etiqueta) + '</th>'; }).join('') +
        '</tr></thead><tbody>' + dia.lista.map(function (l) {
          return '<tr>' + cLis.map(function (c) { return '<td>' + esc(valorImpreso(c, l[c.id])) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody></table>'
      : '';
    return lecheImpresa(dia.produccion) + datosDia(encArriba, dia.encabezado) +
      (lista ? '<div class="imp-subtitulo">' + esc(pl.nombreLista) + '</div>' + lista : '') +
      tabla + datosDia(encAbajo, dia.encabezado);
  });
  var porDia = {};
  r.dias.forEach(function (dia, i) { porDia[dia.fecha] = dias[i]; });
  return porDia;
}

/** Vista para imprimir: una planilla, o varias partes de un grupo (POES) juntas día por día. */
function pintarImpresion(rs, fotos) {
  if (!Array.isArray(rs)) rs = [rs];
  var r = rs[0], pl = r.planilla;
  var hayFecha = {};
  rs.forEach(function (x) { x.cuerpos = cuerposPorDia(x); Object.keys(x.cuerpos).forEach(function (k) { hayFecha[k] = true; }); });
  var fechas = Object.keys(hayFecha).sort();
  var dias = fechas.map(function (fecha) {
    return '<section class="imp-dia"><h3>Fecha: ' + esc(fechaLarga(fecha)) + '</h3>' + rs.map(function (x) {
      if (rs.length === 1) return x.cuerpos[fecha];
      return '<div class="imp-parte">' + esc(x.planilla.pestana || x.planilla.nombre) + '</div>' + (x.cuerpos[fecha] || '<p class="chico">No se completó.</p>');
    }).join('') + '</section>';
  }).join('');
  var papel = rs.length > 1 ? { codigo: pl.codigo, revision: pl.revision, fr: pl.fr, fv: pl.fv, grupo: pl.grupo, nombre: pl.nombre } : pl;

  var rango = r.desde === r.hasta ? fechaCorta(r.desde) : 'del ' + fechaCorta(r.desde) + ' al ' + fechaCorta(r.hasta);
  $app.innerHTML = '<div class="barra-impresion no-imprimir">' +
    '<button class="boton secundario" data-accion="volver-planilla">← Volver a la planilla</button>' +
    '<span>' + esc(pl.codigo) + ' · ' + esc(rango) + ' · ' + fechas.length + ' día' + (fechas.length === 1 ? '' : 's') + ' con registros</span>' +
    '<button class="boton principal" data-accion="imprimir-ya">🖨 Imprimir / Guardar PDF</button></div>' +
    '<table class="hoja-impresion con-margen"><thead><tr><td>' + cabeceraPapel(papel) + '</td></tr></thead>' +
    '<tfoot><tr><td><div class="imp-pie"><span>Redactó: ' + esc(pl.elaboro) + '</span><span>Revisó: ' + esc(pl.reviso) + '</span><span>Aprobó: ' + esc(pl.aprobo) + '</span></div>' +
    '<div class="imp-generado">Impreso desde la app el ' + esc(r.generado) + ' · ' + esc(rango) + '</div></td></tr></tfoot>' +
    '<tbody><tr><td>' + (dias || '<p class="imp-vacio">No hay registros cargados ' + esc(rango) + '.</p>') + fotosImpresas(fotos || []) + '</td></tr></tbody></table>';
  window.scrollTo(0, 0);
}

/* ================= Administración ================= */

function abrirAdmin(pestana) {
  cargando('Cargando administración…');
  api('adminDatos').then(function (d) { E.admin = d; pintarAdmin(pestana); }).catch(manejarError);
}

function pintarAdmin(pestana) {
  pintarEncabezado();
  var a = E.admin;
  var tabs = '<div class="pestanas">' + [['personas', '👥 Personas'], ['tablets', '📱 Tablets'], ['planillas', '📋 Planillas'], ['listas', '📝 Listas'], ['quesos', '🧀 Quesos'], ['reloj', '⏱ Reloj de tina'], ['informes', '📄 Informe a tamberos'], ['semanal', '🧀 Producción semanal'], ['copias', '📁 Copias en PDF']]
    .map(function (t) { return '<button class="' + (pestana === t[0] ? 'activa' : '') + '" data-accion="admin-tab" data-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
  // trae los datos de la pestaña y la vuelve a dibujar
  var traer = function (accion, datos, guardar) {
    $app.innerHTML = '<section class="admin"><h2>Administración</h2>' + tabs + '<div class="cargando"><div class="ruedita"></div>Cargando…</div></section>';
    E.adminTab = pestana;
    api(accion, datos).then(function (d) { guardar(d); pintarAdmin(pestana); }).catch(manejarError);
  };
  var cuerpo;
  if (pestana === 'planillas' || pestana === 'listas' || pestana === 'reloj' || pestana === 'quesos') {
    if (!E.config) return traer('adminConfig', {}, function (c) { E.config = c; });
    cuerpo = pestana === 'planillas' ? (E.editCampos ? htmlCampos(E.editCampos) : htmlPlanillas()) : pestana === 'reloj' ? htmlEditorReloj() : pestana === 'quesos' ? htmlQuesos() : htmlListas();
  } else if (pestana === 'informes') {
    if (!E.inf) return traer('adminInformeTamberos', {}, function (d) { E.inf = { datos: d, archivo: '', filas: null, resultado: null }; });
    cuerpo = htmlInformes();
  } else if (pestana === 'semanal') {
    if (!E.sem) return traer('adminProduccionSemanal', { fecha: E.semFecha || '' }, function (d) { E.sem = d; });
    cuerpo = htmlSemanal(E.sem);
  } else if (pestana === 'copias') {
    if (!E.copias) return traer('adminCopiasPdf', {}, function (d) { E.copias = d; esperarCopias(); });
    cuerpo = htmlCopias(E.copias);
  } else if (pestana === 'personas') {
    cuerpo = '<p>Cada persona se identifica en las tablets con su nombre y su PIN. Los administradores además entran con su email de Google desde su PC o celular.</p>' +
      '<button class="boton principal" data-accion="persona-nueva">+ Nueva persona</button>' +
      '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Nombre</th><th>Rol</th><th>Sectores</th><th>Email</th><th>PIN</th><th>Estado</th><th></th></tr></thead><tbody>' +
      a.usuarios.map(function (u) {
        return '<tr class="' + (u.activo ? '' : 'inactivo') + '"><td>' + esc(u.nombre) + '</td><td>' + esc(u.rol) + (u.justifica ? '<br><small>Justifica desvíos</small>' : '') + '</td>' +
          '<td>' + esc((u.sectores || ['Todos']).join(', ')) + '</td><td>' + esc(u.email) + '</td>' +
          '<td>' + (u.tienePin ? '✓' : '—') + '</td><td>' + (u.activo ? 'Activo' : 'De baja') + '</td><td class="acciones">' +
          '<button class="boton chico-b" data-accion="persona-editar" data-id="' + esc(u.id) + '">Editar</button>' +
          '<button class="boton chico-b" data-accion="persona-pin" data-id="' + esc(u.id) + '">Cambiar PIN</button>' +
          '<button class="boton chico-b ' + (u.activo ? 'peligro' : '') + '" data-accion="persona-activar" data-id="' + esc(u.id) + '">' + (u.activo ? 'Dar de baja' : 'Reactivar') + '</button>' +
          '</td></tr>';
      }).join('') + '</tbody></table></div>';
  } else {
    cuerpo = '<p>Cuentas de Google de las tablets. Cada una muestra las planillas de sus sectores (puede tener más de uno). Una tablet dada de baja deja de funcionar en su próximo uso.</p>' +
      '<button class="boton principal" data-accion="tablet-nueva">+ Agregar tablet</button>' +
      '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Email de la tablet</th><th>Sectores</th><th>Descripción</th><th>Estado</th><th></th></tr></thead><tbody>' +
      (a.dispositivos.map(function (t) {
        return '<tr class="' + (t.activo ? '' : 'inactivo') + '"><td>' + esc(t.email) + '</td><td>' + esc(t.sector) + '</td><td>' + esc(t.descripcion) + '</td>' +
          '<td>' + (t.activo ? 'Activa' : 'De baja') + '</td><td class="acciones">' +
          '<button class="boton chico-b" data-accion="tablet-editar" data-email="' + esc(t.email) + '">Editar</button>' +
          '<button class="boton chico-b ' + (t.activo ? 'peligro' : '') + '" data-accion="tablet-activar" data-email="' + esc(t.email) + '">' + (t.activo ? 'Dar de baja' : 'Reactivar') + '</button>' +
          '</td></tr>';
      }).join('') || '<tr><td colspan="5">Todavía no hay tablets cargadas.</td></tr>') + '</tbody></table></div>';
  }
  $app.innerHTML = '<section class="admin"><h2>Administración</h2>' + tabs + cuerpo +
    '<div class="fila-botones"><button class="boton secundario" data-accion="inicio">← Volver al inicio</button></div></section>';
  E.adminTab = pestana;
}

/* ================= Copias en PDF ================= */

function nombreMes(mes) {
  return ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'][Number(mes.slice(5)) - 1] + ' de ' + mes.slice(0, 4);
}

function htmlCopias(d) {
  var a = Number(d.hoy.slice(0, 4)), m = Number(d.hoy.slice(5, 7)), meses = [];
  for (var i = 0; i < 12; i++) { meses.push(a + '-' + ('0' + m).slice(-2)); if (!--m) { m = 12; a--; } }
  var u = d.ultima;
  return '<p>El día 1 de cada mes, la app guarda sola en el Drive un PDF de cada planilla con todo el mes anterior.</p>' +
    '<p>Si los necesitás antes, por ejemplo por una auditoría, pedilos acá. Salen con lo cargado hasta hoy y, cuando termina el mes, <b>se reemplazan solos por los completos</b>.</p>' +
    '<div class="inf-paso"><label>Mes<select id="copias-mes"' + (d.enCurso ? ' disabled' : '') + '>' + meses.map(function (x, i) {
      return '<option value="' + x + '"' + ((d.enCurso ? d.enCurso.mes === x : !i) ? ' selected' : '') + '>' + nombreMes(x) + (i ? '' : ' (hasta hoy)') + '</option>';
    }).join('') + '</select></label>' +
    (d.enCurso
      ? '<div class="cargando"><div class="ruedita"></div>Armando los PDF de ' + nombreMes(d.enCurso.mes) + '… Puede tardar varios minutos. Podés salir de esta pantalla: siguen solos.</div>'
      : '<p class="msj-error" id="copias-error"></p><button class="boton principal" data-accion="copias-armar">📁 Guardar los PDF ahora</button>') + '</div>' +
    (u && !d.enCurso ? (u.url
      ? '<p class="mensaje-ok">✓ Última vez: <b>' + nombreMes(u.mes) + '</b>, con lo cargado hasta el ' + fechaCorta(u.hasta) + '. Se guardó el ' + esc(u.cuando) + '.</p>' +
        '<p><a class="boton secundario" href="' + esc(u.url) + '" target="_blank" rel="noopener">📂 Abrir la carpeta</a></p>' +
        '<p class="chico">La carpeta es de la cuenta de Google de la app: si dice que no tenés acceso, entrá al Drive con esa cuenta.</p>'
      : '<p>En ' + nombreMes(u.mes) + ' no había nada cargado, así que no se armó ningún PDF.</p>') : '');
}

function armarCopias(b) {
  b.disabled = true;
  api('adminCopiasPdf', { mes: document.getElementById('copias-mes').value }).then(function (d) {
    E.copias = d;
    if (E.adminTab === 'copias' && document.getElementById('copias-mes')) pintarAdmin('copias');
    esperarCopias();
  }).catch(function (err) {
    b.disabled = false;
    var e = document.getElementById('copias-error');
    if (e) e.textContent = err.message;
  });
}

/** Mientras se arman, pregunta cada 15 segundos (solo con esa pantalla a la vista). */
var relojCopias = null;
function esperarCopias() { clearTimeout(relojCopias); relojCopias = setTimeout(seguirCopias, 15000); }

function seguirCopias() {
  if (!E.copias || !E.copias.enCurso || !document.getElementById('copias-mes')) return;
  api('adminCopiasPdf').then(function (d) {
    if (!document.getElementById('copias-mes')) return;
    E.copias = d;
    if (d.enCurso) esperarCopias(); else pintarAdmin('copias');
  }).catch(esperarCopias);
}

/* ================= Producción semanal ================= */

function miles(n) { return n ? Math.round(n).toLocaleString('es-AR') : ''; }
function conDecimal(n) { return n ? n.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : ''; }
function porciento(n) { return n ? (n * 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%' : '—'; }

function htmlSemanal(s) {
  var DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  var titulos = s.dias.map(function (k, j) { return '<th>' + DIAS[j] + ' ' + esc(k.slice(8) + '/' + k.slice(5, 7)) + '</th>'; }).join('');
  var celdas = function (arr, f) { return arr.map(function (v) { return '<td>' + (f || miles)(v) + '</td>'; }).join(''); };
  var sig = s.hasta < s.hoy;
  var vacia = function (cols, txt) { return '<tr><td colspan="' + cols + '" class="chico">' + txt + '</td></tr>'; };
  // hoy no se reclama: el stock se mide al terminar el día
  var faltan = s.dias.map(function (k, j) { return s.stock[j] && k < s.hoy && s.stock[j].final === null ? DIAS[j] + ' ' + k.slice(8) + '/' + k.slice(5, 7) : ''; }).filter(Boolean);
  return '<div class="barra-fecha no-imprimir"><button class="boton secundario chico-b" data-accion="sem-mover" data-dias="-7">← Semana anterior</button>' +
    '<label>Ir a la semana del <input type="date" id="sem-fecha" value="' + esc(s.desde) + '" max="' + esc(s.hoy) + '"></label>' +
    (sig ? '<button class="boton secundario chico-b" data-accion="sem-mover" data-dias="7">Semana siguiente →</button>' : '') +
    '<button class="boton principal chico-b" data-accion="imprimir-ya">🖨 Imprimir / Guardar PDF</button></div>' +
    (s.sinPeso.length ? '<p class="aviso-inf no-imprimir">Falta el peso por horma de: <b>' + esc(s.sinPeso.join(' · ')) + '</b>. Sus kilos no se están sumando. Agregalo en 📝 Listas → Kilos por horma, escrito como "PRODUCTO = 3,5".</p>' : '') +
    '<table class="semanal con-margen"><thead><tr><td></td></tr></thead><tfoot><tr><td></td></tr></tfoot><tbody><tr><td><h3 class="sem-titulo">Producción semanal: del ' + esc(fechaCorta(s.desde)) + ' al ' + esc(fechaCorta(s.hasta)) + '</h3>' +

    '<h4>Ingreso de leche (litros)</h4><div class="tabla-envoltorio"><table class="sem-tabla"><thead><tr><th>Tambo</th>' + titulos + '<th>Total</th><th>Días</th><th>Promedio</th></tr></thead><tbody>' +
    (s.tambos.map(function (t) { return '<tr><td>' + esc(t.nombre) + '</td>' + celdas(t.dias) + '<td><b>' + miles(t.total) + '</b></td><td>' + s.diasConLeche + '</td><td>' + miles(t.promedio) + '</td></tr>'; }).join('') || vacia(11, 'Sin leche cargada en la R-001 / R-002 esta semana.')) +
    '</tbody><tfoot><tr><td>TOTAL</td>' + celdas(s.lechePorDia) + '<td>' + miles(s.entrada) + '</td><td></td><td></td></tr></tfoot></table></div>' +

    '<h4>Producción (hormas)</h4><div class="tabla-envoltorio"><table class="sem-tabla"><thead><tr><th>Producto</th>' + titulos + '<th>Total</th><th>Kg por horma</th><th>Kilos</th></tr></thead><tbody>' +
    (s.productos.map(function (x) { return '<tr><td>' + esc(x.nombre) + '</td>' + celdas(x.dias) + '<td><b>' + miles(x.total) + '</b></td><td>' + (x.peso === null ? '⚠ falta' : esc(String(x.peso).replace('.', ','))) + '</td><td>' + conDecimal(x.kilos) + '</td></tr>'; }).join('') || vacia(11, 'Sin producción cargada esta semana.')) +
    '</tbody><tfoot><tr><td>TOTAL</td>' + celdas(s.hormasPorDia) + '<td>' + miles(s.hormasTotal) + '</td><td></td><td>' + conDecimal(s.kilosTotal) + '</td></tr></tfoot></table></div>' +

    '<h4>Litros elaborados y rendimiento por día</h4><div class="tabla-envoltorio"><table class="sem-tabla"><thead><tr><th></th>' + titulos + '</tr></thead><tbody>' +
    [['Stock con el que arrancó', 'inicial'], ['+ Leche que entró', 'entro'], ['− Salidas de leche', 'salio'], ['− Stock real que quedó', 'final'], ['= Litros elaborados', 'elaborado']].map(function (f) {
      return '<tr' + (f[1] === 'elaborado' ? ' class="sem-fuerte"' : '') + '><td>' + f[0] + '</td>' + s.stock.map(function (d) { return '<td>' + (d ? litrosTexto(d[f[1]]) : '') + '</td>'; }).join('') + '</tr>';
    }).join('') +
    '<tr><td>Kilos producidos</td>' + celdas(s.kilosPorDia, conDecimal) + '</tr><tr class="sem-fuerte"><td>Rendimiento (%)</td>' + s.rindePorDia.map(function (r, j) { return '<td>' + (s.stock[j] ? porciento(r) : '') + '</td>'; }).join('') + '</tr>' +
    '<tr><td>Tinas elaboradas (dato)</td>' + celdas(s.tinasPorDia) + '</tr></tbody></table></div>' +
    (faltan.length ? '<p class="aviso-inf no-imprimir">Falta el stock real de leche de: <b>' + esc(faltan.join(' · ')) + '</b>. Sin ese número no se pueden calcular los litros elaborados ni el rendimiento de ese día y del siguiente. Se carga en Producción general: ese mismo día al cierre, o al empezar el día siguiente.</p>' : '') +

    '<h4>Balance de la semana</h4><table class="sem-tabla sem-balance"><tbody>' +
    '<tr><td>Stock al empezar la semana</td><td>' + litrosTexto(s.anterior) + '</td></tr>' +
    '<tr><td>+ Leche que entró</td><td>' + litrosTexto(s.entrada) + '</td></tr>' +
    s.ventas.map(function (v) { return '<tr><td>− Salida de leche ' + esc(v.fecha.slice(8) + '/' + v.fecha.slice(5, 7)) + ' · ' + esc(v.comprador) + '</td><td>' + miles(v.litros) + '</td></tr>'; }).join('') +
    '<tr><td>− Stock real al cierre del domingo</td><td>' + litrosTexto(s.sobrante) + '</td></tr>' +
    '<tr class="sem-fuerte"><td>= Litros elaborados</td><td>' + litrosTexto(s.elaborados) + '</td></tr>' +
    '<tr><td>Kilos producidos</td><td>' + (conDecimal(s.kilosTotal) || '0') + '</td></tr>' +
    '<tr class="sem-fuerte"><td>Rendimiento de la semana (%)</td><td>' + porciento(s.rinde) + '</td></tr></tbody></table>' +
    (s.elaborados === null ? '<p class="chico no-imprimir">El total de la semana se completa solo cuando están el stock con el que arrancó el lunes y el que quedó el domingo.</p>' : '') +
    (s.elaborados !== null && s.elaborados < 0 ? '<p class="msj-error">Los litros elaborados dan negativo: revisá los stocks y las salidas.</p>' : '') + '</td></tr></tbody></table>';
}

/* ================= Informe semanal a los tamberos ================= */

function htmlInformes() {
  var i = E.inf, d = i.datos;
  var val = function (k, def) { return esc(i[k] !== undefined ? i[k] : def); };
  if (i.resultado) return htmlResultadoInformes(i.resultado);
  var avisos = '';
  if (!d.tambos.length) avisos += '<p class="msj-error">En la lista Tambos no hay ninguno escrito como "N° - NOMBRE - PROPIETARIO" (ej. "1 - SAN LUIS - PÉREZ JUAN"). Corregilo en 📝 Listas.</p>';
  if (d.sinNumero.length) avisos += '<p class="aviso-inf">Estos tambos no tienen número al principio y <b>no van a tener informe</b>: ' + esc(d.sinNumero.join(' · ')) + '. Se corrige en 📝 Listas → Tambos.</p>';
  var eq = Object.keys(d.equivalencias);
  var tablaFun = '';
  if (i.filas) {
    tablaFun = '<div class="tabla-envoltorio"><table class="tabla-admin tabla-fun"><thead><tr><th>N° en Funesil</th><th>Tambo</th><th>Grasa</th><th>Prot.</th><th>SNG</th>' +
      '<th>Aguado</th><th>Inhib.</th><th>RCS</th><th>UFC</th></tr></thead><tbody>' + i.filas.map(function (f) {
        return '<tr class="' + (f.tambo ? '' : 'inactivo') + '"><td>' + esc(f.numero) + (f.equivalencia ? ' → ' + esc(f.numeroTambo) : '') + '</td>' +
          '<td>' + (f.tambo ? esc(f.tambo) : '⚠ No está en la lista de tambos: no lleva informe') + '</td>' +
          [f.grasa, f.proteina, f.sng, f.aguado, f.inhibidores, f.rcs, f.ufc].map(function (v) { return '<td>' + esc(v) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }
  return '<p>Arma <b>un PDF por tambo</b> con los análisis del Ekomilk (R-014) de cada día, los inhibidores de la R-002 y los resultados de Funesil.</p>' + avisos +
    '<div class="inf-paso"><h3>1. Resultados de Funesil</h3>' +
    (i.archivo
      ? '<p>📎 <b>' + esc(i.nombreArchivo) + '</b> <button class="boton chico-b" data-accion="inf-quitar">Quitar</button></p>' +
        '<label>Fecha de muestreo <span class="chico">(la dice el PDF de Funesil)</span><input type="date" id="inf-muestreo" value="' + val('muestreo', '') + '" max="' + esc(d.fechaInforme) + '"></label>' + tablaFun
      : '<label>Excel de Funesil (.xlsx)<input type="file" id="inf-excel" accept=".xlsx"></label>' +
        '<p class="chico">Si esta semana no llegó Funesil, se puede armar igual: se usa el último resultado guardado (si es de la semana anterior o de esta).</p>') +
    (eq.length ? '<p class="chico">Equivalencias (📝 Listas → Equivalencias Funesil): ' + eq.map(function (k) { return 'el ' + esc(k) + ' de Funesil es el ' + esc(d.equivalencias[k]); }).join(' · ') + '.</p>' : '') +
    '</div>' +
    '<div class="inf-paso"><h3>2. Fechas</h3><div class="inf-fechas">' +
    '<label>Fecha del informe<input type="date" id="inf-fecha" value="' + val('fecha', d.fechaInforme) + '" max="' + esc(d.fechaInforme) + '"></label>' +
    '<label>Desde<input type="date" id="inf-desde" value="' + val('desde', d.desde) + '" max="' + esc(d.fechaInforme) + '"></label>' +
    '<label>Hasta<input type="date" id="inf-hasta" value="' + val('hasta', d.hasta) + '" max="' + esc(d.fechaInforme) + '"></label></div>' +
    '<p class="chico">' + (d.ultimoInforme ? 'El último informe se armó con fecha ' + esc(fechaCorta(d.ultimoInforme)) + '. ' : '') +
    'Entran los días del Ekomilk entre "Desde" y "Hasta".</p></div>' +
    '<p class="msj-error" id="inf-error"></p>' +
    '<button class="boton principal" data-accion="inf-armar">📄 Armar informes</button>';
}

function htmlResultadoInformes(r) {
  return '<p class="mensaje-ok">✓ Se armaron <b>' + r.hechos.length + '</b> informes en la carpeta del Drive ' +
    '<a href="' + esc(r.carpeta.url) + '" target="_blank" rel="noopener">' + esc(r.carpeta.nombre) + '</a>.</p>' +
    '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Tambo</th><th>Días con Ekomilk</th><th>Funesil</th><th></th></tr></thead><tbody>' +
    r.hechos.map(function (h) {
      return '<tr><td>' + esc(h.tambo) + '</td><td>' + h.dias + '</td><td>' + (h.funesil ? '✓' : '— sin resultado') + '</td>' +
        '<td><a class="boton chico-b" href="' + esc(h.url) + '" target="_blank" rel="noopener">Ver PDF</a></td></tr>';
    }).join('') + '</tbody></table></div>' +
    (r.sinDatos.length ? '<p class="chico">Sin datos en esas fechas (no se armó informe): ' + esc(r.sinDatos.join(' · ')) + '.</p>' : '') +
    '<button class="boton secundario" data-accion="inf-nuevo">Armar otro</button>';
}

function leerExcelFunesil(input) {
  var archivo = input.files && input.files[0];
  if (!archivo) return;
  var lector = new FileReader();
  lector.onload = function () {
    var base64 = String(lector.result).split(',')[1] || '';
    cargando('Leyendo el Excel…');
    api('adminLeerFunesil', { archivo: base64 }).then(function (r) {
      E.inf.archivo = base64; E.inf.nombreArchivo = archivo.name; E.inf.filas = r.filas;
      pintarAdmin('informes');
    }).catch(function (err) {
      if (err.codigo === 'SESION' || err.codigo === 'DENEGADO' || err.codigo === 'PERMISO') return manejarError(err);
      pintarAdmin('informes');
      document.getElementById('inf-error').textContent = err.message;
    });
  };
  lector.readAsDataURL(archivo);
}

function armarInformes(b) {
  var i = E.inf, d = i.datos;
  var datos = { fechaInforme: i.fecha || d.fechaInforme, desde: i.desde || d.desde, hasta: i.hasta || d.hasta };
  var error = document.getElementById('inf-error');
  if (i.archivo) {
    if (!i.muestreo) { error.textContent = 'Poné la fecha de muestreo que dice el PDF de Funesil.'; return; }
    datos.archivo = i.archivo; datos.fechaMuestreo = i.muestreo;
  }
  b.disabled = true; b.textContent = 'Armando los PDF… (puede tardar un minuto)';
  api('adminArmarInformes', datos).then(function (r) {
    i.resultado = r; pintarAdmin('informes'); aviso('Informes listos ✓', 'ok');
  }).catch(function (err) {
    if (err.codigo === 'SESION' || err.codigo === 'DENEGADO' || err.codigo === 'PERMISO') return manejarError(err);
    b.disabled = false; b.textContent = '📄 Armar informes';
    error.textContent = err.message;
  });
}

/** Casillas "Todos" y una por sector. elegidos: nombres en minúscula. */
function casillasSectores(titulo, textoTodos, elegidos) {
  var todos = elegidos.indexOf('todos') >= 0;
  return '<fieldset class="sectores"><legend>' + titulo + '</legend>' +
    '<label class="check"><input type="checkbox" name="sectorTodos"' + (todos ? ' checked' : '') + '> ' + textoTodos + '</label>' +
    '<div class="opciones-sector">' + E.admin.sectores.filter(function (s) { return s !== 'Todos'; }).map(function (s) {
      return '<label class="check"><input type="checkbox" name="sector" value="' + esc(s) + '"' + (!todos && elegidos.indexOf(s.toLowerCase()) >= 0 ? ' checked' : '') + '> ' + esc(s) + '</label>';
    }).join('') + '</div></fieldset>';
}

/** "Todos" y los sectores se excluyen: marcar uno desmarca el otro. Devuelve la función que lee lo elegido. */
function conectarSectores(f) {
  var cajas = Array.prototype.slice.call(f.querySelectorAll('[name="sector"]'));
  f.sectorTodos.onchange = function () {
    if (f.sectorTodos.checked) cajas.forEach(function (c) { c.checked = false; });
  };
  cajas.forEach(function (c) {
    c.onchange = function () { if (c.checked) f.sectorTodos.checked = false; };
  });
  return function () {
    return f.sectorTodos.checked ? ['Todos'] : cajas.filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
  };
}

function formularioPersona(u) {
  var nuevo = !u;
  u = u || { nombre: '', rol: 'Operario', email: '', sectores: [] };
  var elegidos = (u.sectores || []).map(function (s) { return s.toLowerCase(); });
  modal('<h2>' + (nuevo ? 'Nueva persona' : 'Editar persona') + '</h2><form class="formulario">' +
    '<label>Nombre y apellido<input name="nombre" required value="' + esc(u.nombre) + '" autocomplete="off"></label>' +
    casillasSectores('Sectores donde trabaja <span class="chico">(en las tablets de esos sectores aparece para cargar y como responsable)</span>', '<b>Todos</b> (ej. jefe de planta)', elegidos) +
    '<label>Rol<select name="rol"><option' + (u.rol === 'Operario' ? ' selected' : '') + '>Operario</option>' +
    '<option' + (u.rol === 'Administrador' ? ' selected' : '') + '>Administrador</option></select></label>' +
    '<label class="check"><input type="checkbox" name="justifica"' + (u.justifica ? ' checked' : '') + '> Puede justificar desvíos: pone, con su PIN, el motivo de lo que quedó fuera de rango (los administradores siempre pueden)</label>' +
    '<label>Email de Google <span class="chico">(obligatorio para administradores: con ese email entra a administrar y recibe las alertas)</span>' +
    '<input name="email" type="email" value="' + esc(u.email) + '" autocomplete="off"></label>' +
    (nuevo ? '<label>PIN inicial (4 a 6 números) <span class="chico">(se lo das en persona; después lo puede cambiar)</span>' +
      '<input name="pin" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off"></label>' +
      '<label>Repetir PIN<input name="pin2" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off"></label>' : '') +
    pieFormulario('Guardar'),
    function (m) {
      var f = m.querySelector('form');
      var sectoresElegidos = conectarSectores(f);
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var sect = sectoresElegidos();
        if (!sect.length) { m.querySelector('.form-error').textContent = 'Elegí al menos un sector, o "Todos".'; return; }
        var datos = { id: nuevo ? '' : u.id, nombre: f.nombre.value, rol: f.rol.value, email: f.email.value, sectores: sect, justifica: f.justifica.checked };
        if (nuevo) {
          if (f.pin.value !== f.pin2.value) { m.querySelector('.form-error').textContent = 'Los dos PIN no coinciden.'; return; }
          datos.pin = f.pin.value;
        }
        enviarAdmin('adminGuardarUsuario', datos, m, 'personas');
      };
    });
}

function formularioPin(u) {
  modal('<h2>Cambiar PIN de ' + esc(u.nombre) + '</h2><form class="formulario">' +
    '<label>PIN nuevo (4 a 6 números)<input name="pin" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" required></label>' +
    '<label>Repetir PIN<input name="pin2" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" required></label>' +
    pieFormulario('Guardar PIN'),
    function (m) {
      var f = m.querySelector('form');
      f.onsubmit = function (ev) {
        ev.preventDefault();
        if (f.pin.value !== f.pin2.value) { m.querySelector('.form-error').textContent = 'Los dos PIN no coinciden.'; return; }
        enviarAdmin('adminCambiarPin', { id: u.id, pin: f.pin.value }, m, 'personas', 'PIN cambiado ✓');
      };
    });
}

function formularioTablet(t) {
  var nuevo = !t;
  t = t || { email: '', sector: '', descripcion: '' };
  var elegidos = String(t.sector || '').split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(String);
  modal('<h2>' + (nuevo ? 'Agregar tablet' : 'Editar tablet') + '</h2><form class="formulario">' +
    '<label>Email de Google de la tablet<input name="email" type="email" required value="' + esc(t.email) + '"' + (nuevo ? '' : ' readonly') + '></label>' +
    casillasSectores('Sectores <span class="chico">(la tablet muestra las planillas y las personas de esos sectores; ej. una tablet para Tinas y Pasteurizador)</span>', '<b>Todos</b> (ve todas las planillas)', elegidos) +
    '<label>Descripción <span class="chico">(ej. "Tablet recibo de leche")</span><input name="descripcion" value="' + esc(t.descripcion) + '"></label>' +
    pieFormulario('Guardar'),
    function (m) {
      var f = m.querySelector('form');
      var sectoresElegidos = conectarSectores(f);
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var sect = sectoresElegidos();
        if (!sect.length) { m.querySelector('.form-error').textContent = 'Elegí al menos un sector, o "Todos".'; return; }
        enviarAdmin('adminGuardarDispositivo', { email: f.email.value, sectores: sect, descripcion: f.descripcion.value }, m, 'tablets');
      };
    });
}

/* ---------- Editor: planillas ---------- */

var SI = function (v) { return /^s[ií]$/i.test(String(v || '').trim()) || /^activ/i.test(String(v || '')); };

function htmlPlanillas() {
  var c = E.config;
  return '<p>Planillas que ven las tablets, según su sector. Una planilla dada de baja deja de aparecer, pero sus registros se conservan.</p>' +
    '<button class="boton principal" data-accion="planilla-nueva">+ Nueva planilla</button>' +
    '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Orden</th><th>Código</th><th>Nombre</th><th>Sector</th><th>Forma</th><th>Estado</th><th></th></tr></thead><tbody>' +
    c.planillas.slice().sort(porOrden).map(function (p, i, todas) {
      var activa = SI(p['Estado']);
      return '<tr class="' + (activa ? '' : 'inactivo') + '"><td class="acciones">' + flechas('planilla-mover', p['ID'], i, todas.length) + '</td>' +
        '<td>' + esc(p['Código']) + '</td><td>' + esc(p['Nombre']) + '</td><td>' + esc(p['Sector']) + '</td>' +
        '<td>' + esc(nombreForma(p['Forma'])) + '</td><td>' + (activa ? 'Activa' : 'De baja') + '</td><td class="acciones">' +
        '<button class="boton chico-b" data-accion="planilla-campos" data-id="' + esc(p['ID']) + '">Campos</button>' +
        '<button class="boton chico-b" data-accion="planilla-editar" data-id="' + esc(p['ID']) + '">Datos</button>' +
        '<button class="boton chico-b ' + (activa ? 'peligro' : '') + '" data-accion="planilla-activar" data-id="' + esc(p['ID']) + '">' + (activa ? 'Dar de baja' : 'Reactivar') + '</button>' +
        '</td></tr>';
    }).join('') + '</tbody></table></div>';
}

function porOrden(a, b) { return (Number(a['Orden']) || 999) - (Number(b['Orden']) || 999); }
function nombreForma(f) { var x = E.config.formas.filter(function (o) { return o.id === f; })[0]; return x ? x.nombre : f; }
function flechas(accion, id, i, total) {
  return '<button class="boton chico-b" data-accion="' + accion + '" data-id="' + esc(id) + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + ' aria-label="Subir">▲</button>' +
    '<button class="boton chico-b" data-accion="' + accion + '" data-id="' + esc(id) + '" data-dir="1"' + (i === total - 1 ? ' disabled' : '') + ' aria-label="Bajar">▼</button>';
}
function buscarPlanillaCfg(id) { return E.config.planillas.filter(function (p) { return p['ID'] === id; })[0]; }

function formularioPlanilla(p) {
  var nuevo = !p;
  p = p || { 'Forma': 'filas', 'Revisión': '01' };
  var c = E.config;
  modal('<h2>' + (nuevo ? 'Nueva planilla' : 'Datos de la planilla') + '</h2><form class="formulario">' +
    '<label>Código <span class="chico">(ej. R-PA-PR-013)</span><input name="codigo" required value="' + esc(p['Código']) + '"></label>' +
    '<label>Nombre <span class="chico">(como figura en el papel)</span><input name="nombre" required value="' + esc(p['Nombre']) + '"></label>' +
    '<label>Sector <span class="chico">(las tablets de ese sector la ven; podés escribir uno nuevo)</span><input name="sector" list="lista-sectores" required value="' + esc(p['Sector']) + '">' +
    '<datalist id="lista-sectores">' + c.sectores.map(function (s) { return '<option value="' + esc(s) + '">'; }).join('') + '</datalist></label>' +
    '<label>Forma' + (nuevo ? '' : ' <span class="chico">(no se puede cambiar después de creada)</span>') + '<select name="forma"' + (nuevo ? '' : ' disabled') + '>' +
    c.formas.map(function (f) { return '<option value="' + esc(f.id) + '"' + (f.id === p['Forma'] ? ' selected' : '') + '>' + esc(f.nombre) + '</option>'; }).join('') + '</select></label>' +
    '<div class="si-por-item"><label>Lista que da una fila por ítem<select name="listaBase">' + c.listas.map(function (l) {
      return '<option' + (l.nombre === p['Lista base'] ? ' selected' : '') + '>' + esc(l.nombre) + '</option>'; }).join('') + '</select></label>' +
    '<label>Título de la primera columna <span class="chico">(ej. Tambo)</span><input name="etiquetaItem" value="' + esc(p['Etiqueta ítem']) + '"></label></div>' +
    '<div class="dos-columnas"><label>Revisión<input name="revision" value="' + esc(p['Revisión']) + '"></label>' +
    '<label>FR<input name="fr" value="' + esc(p['FR']) + '"></label><label>FV<input name="fv" value="' + esc(p['FV']) + '"></label></div>' +
    '<label>Redactó / Elaboró<input name="elaboro" value="' + esc(p['Elaboró']) + '"></label>' +
    '<label>Revisó<input name="reviso" value="' + esc(p['Revisó']) + '"></label>' +
    '<label>Aprobó<input name="aprobo" value="' + esc(p['Aprobó']) + '"></label>' +
    '<label class="check si-filas"><input type="checkbox" name="completaDespues"' + (SI(p['Completar después']) ? ' checked' : '') + '> Se puede cargar hasta 3 días después (agregar registros y completar lo vacío)</label>' +
    pieFormulario('Guardar'),
    function (m) {
      var f = m.querySelector('form');
      var ver = function () { m.querySelector('.si-por-item').hidden = f.forma.value !== 'por_item'; m.querySelector('.si-filas').hidden = f.forma.value !== 'filas'; };
      f.forma.onchange = ver; ver();
      f.onsubmit = function (ev) {
        ev.preventDefault();
        enviarConfig('adminGuardarPlanilla', {
          id: nuevo ? '' : p['ID'], codigo: f.codigo.value, nombre: f.nombre.value, sector: f.sector.value, forma: f.forma.value,
          listaBase: f.listaBase.value, etiquetaItem: f.etiquetaItem.value, revision: f.revision.value, fr: f.fr.value, fv: f.fv.value,
          elaboro: f.elaboro.value, reviso: f.reviso.value, aprobo: f.aprobo.value, completaDespues: f.completaDespues.checked
        }, m, nuevo ? 'Planilla creada ✓. Ahora agregale los campos.' : null);
      };
    });
}

/* ---------- Editor: campos de una planilla ---------- */

function camposCfg(planillaId) {
  return E.config.campos.filter(function (c) { return c['ID planilla'] === planillaId; }).sort(porOrden);
}

/** ¿Esa planilla tiene el reloj funcionando? / ¿ese campo es una de sus etapas? */
function conRelojCfg(planillaId) { return planillaId === E.config.planillaReloj && E.config.reloj.length > 0; }
function esEtapaCfg(planillaId, id) {
  return conRelojCfg(planillaId) && E.config.reloj.some(function (r) { return r.etapas.some(function (e) { return e.id === id; }); });
}

function htmlCampos(planillaId) {
  var p = buscarPlanillaCfg(planillaId);
  var campos = camposCfg(planillaId);
  var tipos = {}; E.config.tipos.forEach(function (t) { tipos[t.id] = t.nombre; });
  return '<div class="fila-botones izquierda"><button class="boton secundario" data-accion="campos-volver">← Todas las planillas</button></div>' +
    '<h3>' + esc(p['Código']) + ' – ' + esc(p['Nombre']) + '</h3>' +
    '<p>Los campos aparecen en este orden en la tablet. Un campo dado de baja deja de pedirse, pero lo ya cargado se conserva. ' +
    'Si cambiás el nombre de un campo, se cambia también el título de la columna en el Sheet.</p>' +
    (conRelojCfg(planillaId) ? '<p class="aviso-inf">Acá van los rangos de las <b>mediciones</b> (pH, acidez…). Los <b>tiempos</b> de cada etapa se cargan en ⏱ Reloj de tina.</p>' : '') +
    '<button class="boton principal" data-accion="campo-nuevo">+ Nuevo campo</button>' +
    '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Orden</th><th>Campo</th><th>Tipo</th><th>Obligatorio</th><th>Detalles</th><th>Estado</th><th></th></tr></thead><tbody>' +
    campos.map(function (c, i) {
      var activo = SI(c['Activo']), etapa = esEtapaCfg(planillaId, c['ID campo']);
      var det = etapa ? ['⏱ Etapa del reloj'] : [];
      if (c['Nivel'] === 'Encabezado') det.push('Dato del día');
      if (c['Nivel'] === 'Detalle') det.push('Dentro de cada fila');
      if (c['Nivel'] === 'Lista') det.push('Lista del día');
      if (c['Viene de']) det.push('Automático: ' + c['Viene de']);
      if (c['Lista o valores']) det.push('Opciones: ' + c['Lista o valores']);
      if (!etapa && (c['Mínimo'] || c['Máximo'])) det.push('Rango: ' + (c['Mínimo'] || '…') + ' a ' + (c['Máximo'] || '…') + (c['Tipo'] === 'hora' ? ' minutos' : ''));
      if (!etapa && c['Medir desde']) det.push('Tiempo desde: ' + (campos.filter(function (x) { return x['ID campo'] === c['Medir desde']; }).map(function (x) { return x['Etiqueta']; })[0] || c['Medir desde']));
      if (c['Decimales'] === '0') det.push('Entero');
      if (SI(c['Suma total'])) det.push('Suma total');
      if (c['Alerta si']) det.push('Alerta si: ' + c['Alerta si']);
      if (c['Valor inicial'] === 'operador') det.push('Preselecciona a quien carga');
      if (c['Mostrar si']) det.push('Solo si ' + c['Mostrar si']);
      if (SI(c['Firma posterior'])) det.push('Firma posterior');
      if (SI(c['Completar después'])) det.push('Se puede completar hasta 3 días después');
      if (SI(c['Varios'])) det.push('Se puede elegir más de uno');
      if (SI(c['Hora con botón'])) det.push('Se marca con botón');
      if (!etapa && SI(c['Avisar fuera de rango'])) det.push(c['Mínimo'] || c['Máximo'] ? 'Avisa fuera de rango' : '⚠ Falta poner el mínimo y el máximo');
      return '<tr class="' + (activo ? '' : 'inactivo') + '"><td class="acciones">' + flechas('campo-mover', c['ID campo'], i, campos.length) + '</td>' +
        '<td><b>' + esc(c['Etiqueta']) + '</b><br><small>ID: ' + esc(c['ID campo']) + '</small></td>' +
        '<td>' + esc(tipos[c['Tipo']] || c['Tipo']) + '</td><td>' + esc(c['Obligatorio'] || 'NO') + '</td>' +
        '<td><small>' + esc(det.join(' · ')) + '</small></td><td>' + (activo ? 'Activo' : 'De baja') + '</td><td class="acciones">' +
        '<button class="boton chico-b" data-accion="campo-editar" data-id="' + esc(c['ID campo']) + '">Editar</button>' +
        (etapa ? '<button class="boton chico-b" data-accion="admin-tab" data-tab="reloj">⏱ Tiempos</button>'
          : '<button class="boton chico-b ' + (activo ? 'peligro' : '') + '" data-accion="campo-activar" data-id="' + esc(c['ID campo']) + '">' + (activo ? 'Dar de baja' : 'Reactivar') + '</button>') +
        '</td></tr>';
    }).join('') + '</tbody></table></div>';
}

function formularioCampo(c) {
  var nuevo = !c;
  var planillaId = E.editCampos;
  c = c || { 'Tipo': 'texto', 'Obligatorio': 'SÍ', 'Nivel': 'Fila' };
  var otros = camposCfg(planillaId).filter(function (x) { return x['ID campo'] !== c['ID campo']; });
  var etapa = !nuevo && esEtapaCfg(planillaId, c['ID campo']);
  var sinTiempos = etapa || (conRelojCfg(planillaId) && !c['Medir desde']); // en esa planilla los tiempos van en el reloj
  var ob = String(c['Obligatorio'] || 'NO');
  var grupo = /^uno de/i.test(ob) ? ob.replace(/^uno de\s*:?\s*/i, '') : '';
  var cond = /^\s*([^=]+?)\s*=\s*(.+?)\s*$/.exec(c['Mostrar si'] || '') || [];
  modal('<h2>' + (nuevo ? 'Nuevo campo' : 'Editar campo') + '</h2><form class="formulario">' +
    '<label>Nombre <span class="chico">(como figura en la planilla de papel)</span><input name="etiqueta" required value="' + esc(c['Etiqueta']) + '"></label>' +
    '<label>Tipo<select name="tipo"' + (etapa ? ' disabled' : '') + '>' + E.config.tipos.map(function (t) {
      return '<option value="' + t.id + '"' + (t.id === c['Tipo'] ? ' selected' : '') + '>' + esc(t.nombre) + '</option>'; }).join('') + '</select></label>' +
    '<div data-si="lista"><label>Opciones <span class="chico">(elegí una lista, o escribí opciones fijas separadas por coma: "Bueno, Malo")</span>' +
    '<input name="lista" list="lista-listas" value="' + esc(c['Lista o valores']) + '"><datalist id="lista-listas">' +
    E.config.listas.map(function (l) { return '<option value="' + esc(l.nombre) + '">'; }).join('') + '</datalist></label>' +
    '<label class="check"><input type="checkbox" name="valorInicial"' + (c['Valor inicial'] === 'operador' ? ' checked' : '') + '> Preseleccionar a la persona que está cargando (para listas de personas)</label>' +
    '<label class="check"><input type="checkbox" name="varios"' + (SI(c['Varios']) ? ' checked' : '') + '> Se puede elegir más de uno</label>' +
    '<label class="check"><input type="checkbox" name="firmaPosterior"' + (SI(c['Firma posterior']) ? ' checked' : '') + '> Es una firma que se puede completar después (ej. Jefe de planta): firma quien pone su PIN</label></div>' +
    (buscarPlanillaCfg(planillaId) && buscarPlanillaCfg(planillaId)['Forma'] === 'control'
      ? '<label>Sección <span class="chico">(título que agrupa los ítems, ej. "Equipo", "Infraestructura", "Utensilios")</span><input name="seccion" value="' + esc(c['Sección']) + '"></label>' : '') +
    '<label>Obligatorio<select name="obligatorio"><option value="SÍ">Sí</option><option value="NO">No (opcional)</option><option value="UNO">Al menos uno de un grupo</option></select></label>' +
    '<label data-si-ob="UNO">Nombre del grupo <span class="chico">(poné el mismo nombre en los campos que se alternan, ej. "análisis" en pH y Acidez)</span><input name="grupo" value="' + esc(grupo) + '"></label>' +
    '<div data-si="numero"><div class="dos-columnas"><label>Mínimo<input name="min" inputmode="decimal" value="' + esc(c['Mínimo']) + '"></label>' +
    '<label>Máximo<input name="max" inputmode="decimal" value="' + esc(c['Máximo']) + '"></label>' +
    '<label>Decimales <span class="chico">(0 = entero)</span><input name="decimales" inputmode="numeric" value="' + esc(c['Decimales']) + '"></label></div>' +
    '<label class="check"><input type="checkbox" name="suma"' + (SI(c['Suma total']) ? ' checked' : '') + '> Mostrar el total abajo</label>' +
    '<label class="check"><input type="checkbox" name="avisaRango"' + (SI(c['Avisar fuera de rango']) ? ' checked' : '') + '> Avisar si está fuera del mínimo o máximo: se ve en rojo y manda email a los administradores (se puede guardar igual)</label></div>' +
    '<div data-si="hora">' + (sinTiempos ? '<p class="aviso-inf">' + (etapa ? 'Es una etapa del reloj: los minutos, el mínimo y el máximo se cargan en ⏱ Reloj de tina.' : 'Si esta hora tiene que llevar tiempos, agregala como etapa en ⏱ Reloj de tina.') + '</p>' : '') +
    '<label class="check"' + (etapa ? ' hidden' : '') + '><input type="checkbox" name="horaBoton"' + (SI(c['Hora con botón']) ? ' checked' : '') + '> La hora se marca con un botón y no se puede escribir (solo la corrige un administrador)</label>' +
    '<div' + (sinTiempos ? ' hidden' : '') + '><label>Tiempo de la etapa: contar desde <span class="chico">(opcional)</span><select name="medirDesde"><option value="">— no medir el tiempo —</option>' +
    otros.filter(function (o) { return o['Tipo'] === 'hora' && o['Nivel'] === c['Nivel']; }).map(function (o) {
      return '<option value="' + esc(o['ID campo']) + '"' + (o['ID campo'] === c['Medir desde'] ? ' selected' : '') + '>' + esc(o['Etiqueta']) + '</option>'; }).join('') + '</select></label>' +
    '<div class="dos-columnas"><label>Mínimo <span class="chico">(minutos)</span><input name="minH" inputmode="numeric" value="' + esc(c['Mínimo']) + '"></label>' +
    '<label>Máximo <span class="chico">(minutos)</span><input name="maxH" inputmode="numeric" value="' + esc(c['Máximo']) + '"></label></div>' +
    '<label class="check"><input type="checkbox" name="avisaH"' + (SI(c['Avisar fuera de rango']) ? ' checked' : '') + '> Avisar si tardó menos o más: se ve en rojo y manda email a los administradores</label></div></div>' +
    (c['Nivel'] === 'Fila' ? '<label class="check"><input type="checkbox" name="completaDespues"' + (SI(c['Completar después']) ? ' checked' : '') + '> Si quedó vacío, se puede completar hasta 3 días después (ej. un análisis que se lee al otro día)</label>' : '') +
    '<label>Alerta si el valor es <span class="chico">(ej. Positivo; manda email a los administradores)</span><input name="alertaSi" value="' + esc(c['Alerta si']) + '"></label>' +
    '<label>Mostrar solo si <span class="chico">(opcional: el campo se completa solo cuando otro tiene cierto valor)</span><div class="dos-columnas">' +
    '<select name="condCampo"><option value="">— siempre —</option>' + otros.map(function (o) {
      return '<option value="' + esc(o['ID campo']) + '"' + (o['ID campo'] === cond[1] ? ' selected' : '') + '>' + esc(o['Etiqueta']) + '</option>'; }).join('') + '</select>' +
    '<input name="condValor" placeholder="valor, ej. Sí" value="' + esc(cond[2] || '') + '"></div></label>' +
    (nuevo ? '<label>Dónde va<select name="nivel"><option value="Fila">En cada fila</option><option value="Encabezado">Una vez por día (ej. Observaciones)</option>' +
      (camposCfg(planillaId).some(function (x) { return x['Nivel'] === 'Detalle'; }) ? '<option value="Detalle">Dentro de cada fila (ej. tambos del camión)</option>' : '') +
      (camposCfg(planillaId).some(function (x) { return x['Nivel'] === 'Lista'; }) ? '<option value="Lista">En la lista del día (ej. insumos)</option>' : '') + '</select></label>' : '') +
    pieFormulario('Guardar'),
    function (m) {
      var f = m.querySelector('form');
      f.obligatorio.value = grupo ? 'UNO' : (/^s[ií]$/i.test(ob) ? 'SÍ' : 'NO');
      var ver = function () {
        m.querySelector('[data-si="lista"]').hidden = f.tipo.value !== 'lista';
        m.querySelector('[data-si="numero"]').hidden = f.tipo.value !== 'numero';
        m.querySelector('[data-si="hora"]').hidden = f.tipo.value !== 'hora';
        m.querySelector('[data-si-ob="UNO"]').hidden = f.obligatorio.value !== 'UNO';
      };
      f.tipo.onchange = ver; f.obligatorio.onchange = ver; ver();
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var err = m.querySelector('.form-error');
        if (f.obligatorio.value === 'UNO' && !f.grupo.value.trim()) { err.textContent = 'Escribí el nombre del grupo.'; return; }
        if (f.condCampo.value && !f.condValor.value.trim()) { err.textContent = 'Escribí el valor que tiene que tener el otro campo.'; return; }
        enviarConfig('adminGuardarCampo', {
          planilla: planillaId, id: nuevo ? '' : c['ID campo'], etiqueta: f.etiqueta.value, tipo: f.tipo.value, lista: f.lista.value,
          obligatorio: f.obligatorio.value === 'UNO' ? 'Uno de: ' + f.grupo.value.trim() : f.obligatorio.value,
          min: f.tipo.value === 'hora' ? f.minH.value : f.min.value, max: f.tipo.value === 'hora' ? f.maxH.value : f.max.value, medirDesde: f.medirDesde.value, decimales: f.decimales.value, suma: f.suma.checked, alertaSi: f.alertaSi.value,
          valorInicial: f.valorInicial.checked ? 'operador' : '', firmaPosterior: f.firmaPosterior.checked, varios: f.varios.checked, horaBoton: f.horaBoton.checked, completaDespues: !!(f.completaDespues && f.completaDespues.checked), avisaRango: f.tipo.value === 'hora' ? f.avisaH.checked : f.avisaRango.checked,
          mostrarSi: f.condCampo.value ? f.condCampo.value + ' = ' + f.condValor.value.trim() : '',
          nivel: f.nivel ? f.nivel.value : '', seccion: f.seccion ? f.seccion.value : ''
        }, m);
      };
    });
}

/* ---------- Editor: reloj de tina ---------- */

// La primera vez se proponen estas etapas (las del dibujo de Producción) y las horas que ya tiene la planilla.
var ETAPAS_SUGERIDAS = ['Inicio de llenado', 'Control de acidez', 'Adición de calcio', 'Adición de colorante', 'Adición de humo', 'Adición de cuajo'];

function relojGuardado(queso) { return E.config.reloj.filter(function (r) { return r.queso === queso; })[0]; }

/** Copia para editar: el reloj de ese queso ('' = todos) o, si todavía no hay ninguno, las etapas sugeridas. */
function abrirEditorReloj(queso) {
  var texto = function (n) { return n === null ? '' : String(n); }, r = relojGuardado(queso);
  if (r) return { queso: queso, etapas: r.etapas.map(function (e) { return { id: e.id, clave: e.id, nombre: e.nombre, desde: e.desde, ideal: texto(e.ideal || null), min: texto(e.min), max: texto(e.max), opcional: e.opcional }; }) };
  var vacia = function (nombre, id) { return { id: id || '', clave: id || nombre, nombre: nombre, desde: '', ideal: '', min: '', max: '', opcional: /colorante|humo/i.test(nombre) }; };
  var horas = camposCfg(E.config.planillaReloj).filter(function (c) { return c['Tipo'] === 'hora' && c['Nivel'] === 'Fila' && SI(c['Activo']) && !/hilado/i.test(c['Etiqueta']); });
  return { queso: '', nuevo: true, etapas: ETAPAS_SUGERIDAS.filter(function (n) { return !horas.some(function (c) { return c['Etiqueta'].toLowerCase() === n.toLowerCase(); }); }).map(function (n) { return vacia(n); })
    .concat(horas.map(function (c) { var e = vacia(c['Etiqueta'], c['ID campo']); e.min = c['Mínimo']; e.max = c['Máximo']; return e; })) };
}

function htmlEditorReloj() {
  if (!E.er) E.er = abrirEditorReloj('');
  var er = E.er, propios = E.config.reloj.filter(function (r) { return r.queso; }), n = er.etapas.length;
  var minutos = minutosEditorReloj(NaN);
  var numero = function (e, k, que, abajo) { return '<td><input class="er-num" data-k="' + k + '" inputmode="numeric" value="' + esc(e[k]) + '" aria-label="' + que + '">' + (abajo || '') + '</td>'; };
  return '<p>Las etapas del reloj de cada tina, en orden. La primera lo <b>arranca</b> y la última lo <b>frena</b>. Cada etapa es una columna de la planilla: si agregás una, la columna se crea sola.</p>' +
    '<p>En <b>Se cuenta desde</b> elegís cómo se miden los minutos de cada etapa. <b>El inicio de la tina</b>: va siempre a ese minuto, aunque lo anterior se haya atrasado. <b>Otra etapa</b>: si esa se atrasa, esta se corre con ella.</p>' +
    (er.nuevo ? '<p class="aviso-inf">El reloj todavía no está funcionando. Te dejé unas etapas para empezar: cambiá, agregá o quitá las que quieras, poné los minutos y tocá Guardar.</p>' : '') +
    '<div class="barra-lista">' + (er.nuevo ? '' : '<label>Tiempos para <select id="er-queso"><option value="">Todos los quesos</option>' + propios.map(function (r) {
      return '<option value="' + esc(r.queso) + '"' + (r.queso === er.queso ? ' selected' : '') + '>Solo ' + esc(r.queso) + '</option>'; }).join('') + '</select></label>' +
      '<button class="boton secundario" data-accion="er-propio">+ Tiempos propios para un queso</button>') +
    (er.queso ? '<button class="boton secundario" data-accion="er-quitar-propio">Quitar los tiempos de ' + esc(er.queso) + '</button>' : '') + '</div>' +
    '<div class="tabla-envoltorio"><table class="tabla-admin tabla-reloj"><thead><tr><th>Orden</th><th>Etapa</th><th>Se cuenta desde</th><th>Minutos ideales</th><th>Mínimo</th><th>Máximo</th><th>No siempre va</th><th></th></tr></thead><tbody>' +
    er.etapas.map(function (e, i) {
      return '<tr data-i="' + i + '"><td class="acciones">' + flechas('er-mover', i, i, n) + '</td>' +
        '<td><input class="er-nombre" data-k="nombre" maxlength="60" value="' + esc(e.nombre) + '" aria-label="Etapa ' + (i + 1) + '"></td>' +
        (i ? '<td class="er-desde">' + desdeEditorReloj(i) + '</td>' + numero(e, 'ideal', 'Minutos ideales', '<small class="er-minuto">' + minutoEditorReloj(minutos, i) + '</small>') + numero(e, 'min', 'Mínimo') + numero(e, 'max', 'Máximo') : '<td colspan="4"><b>▶ Arranca el reloj</b></td>') +
        '<td>' + (!i ? '' : i === n - 1 ? '<b>■ Frena el reloj</b>' : '<input type="checkbox" class="er-opcional"' + (e.opcional ? ' checked' : '') + ' aria-label="No siempre va">') + '</td>' +
        '<td><button class="boton chico-b quitar" data-accion="er-quitar" data-i="' + i + '" aria-label="Quitar la etapa">✕</button></td></tr>';
    }).join('') + '</tbody></table></div>' +
    '<button class="boton secundario" data-accion="er-agregar">+ Agregar etapa</button>' +
    '<p class="er-total">Tiempo total ideal: <b id="er-total">' + esc(totalEditorReloj()) + '</b></p>' +
    '<p class="chico">Mínimo y máximo son opcionales: si una etapa se marca antes o después, se ve en rojo y llega un email a los administradores (se guarda igual). "No siempre va" es para etapas que se pueden saltear, como el colorante.</p>' +
    '<p class="chico">Acá van solo los tiempos. Los rangos de las mediciones (pH, acidez…) se cargan en 📋 Planillas → ' + esc(buscarPlanillaCfg(E.config.planillaReloj)['Nombre']) + ' → Campos.</p>' +
    '<p class="msj-error" id="er-error"></p><button class="boton principal grande" data-accion="er-guardar">Guardar el reloj</button>';
}

/** Desde dónde se puede contar la etapa i: la anterior, el inicio o una de antes que vaya siempre. */
function desdeEditorReloj(i) {
  var x = E.er.etapas, desde = x[i].desde === x[0].clave ? 'INICIO' : x[i].desde;
  if (i === 1 && (!desde || desde === 'INICIO')) return 'El inicio de la tina';
  var opciones = [['', 'La etapa anterior'], ['INICIO', 'El inicio de la tina']].concat(x.slice(1, i).filter(function (e) { return !e.opcional; }).map(function (e) { return [e.clave, e.nombre || '(sin nombre)']; }));
  if (!opciones.some(function (o) { return o[0] === desde; })) opciones.unshift([desde, '⚠ Elegí de nuevo']); // esa etapa se quitó, se movió o ya no va siempre
  return '<select data-k="desde" aria-label="Se cuenta desde">' + opciones.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === desde ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
}

/** En qué minuto de la tina cae cada etapa si todo sale justo. vacio: cuánto vale una etapa sin minutos. */
function minutosEditorReloj(vacio) {
  var x = E.er.etapas, claves = x.map(function (e) { return e.clave; }), r = [];
  x.forEach(function (e, i) {
    var b = !e.desde ? i - 1 : e.desde === 'INICIO' ? 0 : claves.indexOf(e.desde);
    r.push(!i ? 0 : (b >= 0 && b < i ? r[b] : vacio) + (/^\d+$/.test(e.ideal) ? Number(e.ideal) : vacio));
  });
  return r;
}

function minutoEditorReloj(minutos, i) {
  if (isNaN(minutos[i])) return '';
  return minutos[i] < minutos[i - 1] ? '<span class="mal">⚠ minuto ' + minutos[i] + ': queda antes que la anterior</span>' : 'minuto ' + minutos[i] + ' de la tina';
}

function totalEditorReloj() {
  var suma = minutosEditorReloj(0).pop() || 0;
  var faltan = E.er.etapas.filter(function (e, i) { return i && !/^\d+$/.test(e.ideal); }).length;
  return duracion(suma) + (faltan ? ' (falta' + (faltan > 1 ? 'n' : '') + ' los minutos de ' + faltan + (faltan > 1 ? ' etapas)' : ' etapa)') : '');
}

/** Pasa lo escrito en la pantalla a E.er. */
function leerEditorReloj() {
  $app.querySelectorAll('.tabla-reloj tr[data-i]').forEach(function (tr) {
    var e = E.er.etapas[Number(tr.getAttribute('data-i'))], op = tr.querySelector('.er-opcional');
    tr.querySelectorAll('[data-k]').forEach(function (x) { e[x.getAttribute('data-k')] = x.value.trim(); });
    if (op) e.opcional = op.checked;
  });
}

document.addEventListener('input', function (ev) {
  if (!E.er || !ev.target.closest || !ev.target.closest('.tabla-reloj')) return;
  E.er.sucio = true;
  leerEditorReloj();
  document.getElementById('er-total').textContent = totalEditorReloj();
  var minutos = minutosEditorReloj(NaN);
  $app.querySelectorAll('.tabla-reloj tr[data-i]').forEach(function (tr) {
    var i = Number(tr.getAttribute('data-i')), donde = tr.querySelector('.er-desde');
    if (!i) return;
    tr.querySelector('.er-minuto').innerHTML = minutoEditorReloj(minutos, i);
    if (!donde.contains(ev.target)) donde.innerHTML = desdeEditorReloj(i); // por si cambió un nombre o un "no siempre va"
  });
});

function enfocarUltimaEtapa() {
  var x = $app.querySelectorAll('.er-nombre');
  if (x.length) x[x.length - 1].focus();
}

function siNoHayCambiosReloj(seguir) {
  if (!E.er || !E.er.sucio) return seguir();
  confirmar('Hay cambios en el reloj sin guardar. ¿Descartarlos?', 'Descartar', seguir, true);
}

function guardarEditorReloj(b) {
  leerEditorReloj();
  var er = E.er, error = document.getElementById('er-error');
  b.disabled = true; b.textContent = 'Guardando…'; error.textContent = '';
  api('adminGuardarReloj', { queso: er.queso, etapas: er.etapas }).then(function (c) {
    E.config = c; E.infoVieja = true;
    E.er = abrirEditorReloj(er.queso);
    pintarAdmin('reloj');
    aviso('Reloj guardado ✓', 'ok');
  }).catch(function (err) {
    if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return manejarError(err);
    b.disabled = false; b.textContent = 'Guardar el reloj';
    error.textContent = err.message;
  });
}

/** Arranca con una copia de las etapas de todos los quesos; se guarda recién con el botón Guardar. */
function relojPropio() {
  siNoHayCambiosReloj(function () {
    var quesos = E.config.quesosReloj.filter(function (q) { return !relojGuardado(q); });
    modal('<h2>Tiempos propios para un queso</h2><form class="formulario"><label>Queso<input name="queso" list="er-quesos" required autocomplete="off" maxlength="60" placeholder="Escribí o elegí"><datalist id="er-quesos">' +
      quesos.map(function (q) { return '<option value="' + esc(q) + '">'; }).join('') + '</datalist></label>' +
      '<p class="modal-texto">Empieza con las mismas etapas que los demás. Cambiá lo que sea distinto y tocá Guardar el reloj.</p>' + pieFormulario('Seguir'), function (m) {
      var f = m.querySelector('form');
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var q = f.queso.value.trim().replace(/\s+/g, ' ');
        q = E.config.quesosReloj.filter(function (x) { return x.toLowerCase() === q.toLowerCase(); })[0] || q;
        if (!q) return;
        cerrarModal();
        var ya = E.config.reloj.filter(function (r) { return r.queso.toLowerCase() === q.toLowerCase(); })[0];
        E.er = abrirEditorReloj(ya ? ya.queso : '');
        if (!ya) { E.er.queso = q; E.er.sucio = true; E.er.sinGuardar = true; }
        pintarAdmin('reloj');
      };
    });
  });
}

function quitarRelojPropio() {
  var q = E.er.queso;
  if (!relojGuardado(q)) { E.er = null; pintarAdmin('reloj'); return; }
  confirmar('¿Quitar los tiempos propios de ' + q + '? Va a usar los de todos los quesos.', 'Quitar', function () {
    api('adminGuardarReloj', { queso: q, etapas: [] }).then(function (c) {
      E.config = c; E.infoVieja = true; E.er = null; pintarAdmin('reloj'); aviso('Listo ✓', 'ok');
    }).catch(manejarError);
  }, true);
}


/* ---------- Editor: listas ---------- */

function htmlListas() {
  var c = E.config;
  var visibles = c.listas.filter(function (l) { return !l.enQuesos; }); // las de quesos van en su pestaña
  if (!visibles.some(function (l) { return l.nombre === E.listaSel; })) E.listaSel = visibles.length ? visibles[0].nombre : '';
  var lista = c.listas.filter(function (l) { return l.nombre === E.listaSel; })[0];
  var items = lista ? lista.items : [];
  return '<p>Listas de opciones que usan las planillas (tambos, silos, tratamientos…). Un ítem dado de baja deja de aparecer en los registros nuevos; los viejos conservan su nombre. Los tipos de queso se cargan en la pestaña 🧀 Quesos.</p>' +
    '<div class="barra-lista"><label>Lista <select id="lista-sel">' + visibles.map(function (l) {
      return '<option' + (l.nombre === E.listaSel ? ' selected' : '') + '>' + esc(l.nombre) + '</option>'; }).join('') + '</select></label>' +
    '<button class="boton secundario" data-accion="lista-nueva">+ Nueva lista</button>' +
    (lista && !lista.fija ? '<button class="boton secundario" data-accion="lista-renombrar">✏ Cambiar nombre</button>' : '') +
    (lista && listaSeElimina(lista) ? '<button class="boton peligro" data-accion="lista-eliminar">🗑 Eliminar lista</button>' : '') + '</div>' +
    (lista && !lista.fija ? '<p class="chico">' + (lista.usadaEn.length ? 'La usan: ' + esc(lista.usadaEn.join(' · ')) + '. Por eso no se puede eliminar.' : lista.nombre === 'Causas de variación' ? 'La usa la app para los motivos de los desvíos.' : 'No la usa ninguna planilla.') + '</p>' : '') +
    (E.listaSel === 'Responsables' ? '<p class="msj">Las personas que das de alta en "Personas" se suman solas a esta lista.</p>' : '') +
    (lista && !lista.siempreCerrada && !/^(Kilos por horma|Equivalencias Funesil)$/.test(lista.nombre) ? '<label class="lista-se-escribe"><input type="checkbox" id="lista-se-escribe"' + (lista.seEscribe ? ' checked' : '') + '> En las planillas también se puede escribir algo que no está en esta lista</label>' : '') +
    (lista ? '<button class="boton principal" data-accion="item-nuevo">+ Agregar a ' + esc(lista.nombre) + '</button>' : '') +
    '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Orden</th><th>Nombre</th><th>Estado</th><th></th></tr></thead><tbody>' +
    (items.map(function (it, i) {
      return '<tr class="' + (it.activo ? '' : 'inactivo') + '"><td class="acciones">' + flechas('item-mover', it.id, i, items.length) + '</td>' +
        '<td>' + esc(it.nombre) + '</td><td>' + (it.activo ? 'Activo' : 'De baja') + '</td><td class="acciones">' +
        '<button class="boton chico-b" data-accion="item-editar" data-id="' + esc(it.id) + '">Editar</button>' +
        '<button class="boton chico-b ' + (it.activo ? 'peligro' : '') + '" data-accion="item-activar" data-id="' + esc(it.id) + '">' + (it.activo ? 'Dar de baja' : 'Reactivar') + '</button>' +
        '</td></tr>';
    }).join('') || '<tr><td colspan="4">La lista está vacía.</td></tr>') + '</tbody></table></div>';
}

function listaSeElimina(l) { return !l.fija && !l.usadaEn.length && l.nombre !== 'Causas de variación' && l.items.length > 0; }

function eliminarLista() {
  var l = E.config.listas.filter(function (x) { return x.nombre === E.listaSel; })[0];
  var nombres = l.items.map(function (i) { return i.nombre; }), n = nombres.length;
  confirmar('¿Eliminar la lista "' + l.nombre + '"? Tiene ' + n + (n === 1 ? ' ítem: ' : ' ítems: ') + nombres.slice(0, 8).join(', ') + (n > 8 ? '…' : '') + '. No se puede deshacer. Los registros ya cargados no cambian.', 'Sí, eliminar', function () {
    enviarConfig('adminEliminarLista', { lista: l.nombre }, null, 'Lista eliminada ✓');
  }, true);
}

/* ---------- Editor: quesos (tipo, RNPA y subgrupos) ---------- */

function htmlQuesos() {
  var q = E.config.quesos, lista = E.config.listas.filter(function (l) { return l.nombre === q.lista; })[0], n = q.tipos.length;
  E.listaSel = q.lista; // las flechas, dar de baja y "se puede escribir" son los mismos botones que en Listas
  var activos = q.tipos.filter(function (t) { return t.activo; }), sinRnpa = activos.filter(function (t) { return !t.rnpa && !(t.subgrupos.length && t.subgrupos.every(function (s) { return s.rnpa; })); });
  var sueltos = E.config.reloj.filter(function (r) { return r.queso && !activos.some(function (t) { return t.nombre.toLowerCase() === r.queso.toLowerCase(); }); });
  return '<p>Cada tipo de queso con su RNPA y sus subgrupos. Se carga una sola vez acá y lo usan todas las planillas donde se elige un queso.</p>' +
    (q.enUso.length ? '<p class="msj">Ya se usa en: ' + esc(q.enUso.join(', ')) + '.</p>'
      : '<div class="aviso-inf"><p><b>Todavía no está en las planillas.</b> Cargá los quesos con tranquilidad y, cuando estén todos, tocá este botón: aparece el subgrupo al lado del tipo de queso y el RNPA se completa solo.</p>' +
        '<button class="boton principal" data-accion="quesos-usar"' + (activos.length ? '' : ' disabled') + '>Poner en las planillas</button></div>') +
    (sinRnpa.length ? '<p class="aviso-inf">⚠ Falta el RNPA de: ' + esc(sinRnpa.map(function (t) { return t.nombre; }).join(', ')) + '.</p>' : '') +
    (sueltos.length ? '<p class="aviso-inf">⚠ En ⏱ Reloj de tina hay tiempos propios para ' + esc(sueltos.map(function (r) { return r.queso; }).join(', ')) + ', que no está en esta lista: esos tiempos no se usan.</p>' : '') +
    (q.enUso.length ? '<div class="' + (q.oculto ? 'aviso-inf' : '') + '"><label class="lista-se-escribe"><input type="checkbox" id="ocultar-subgrupo"' + (q.oculto ? ' checked' : '') + '> Ocultar el subgrupo en las pantallas (para una auditoría)</label>' +
      (q.oculto ? '<p><b>Ahora está oculto.</b> Lo que se cargue así queda sin subgrupo: cuando termine la auditoría, destildalo y completen los que faltan ese mismo día.</p>' : '') +
      '<p class="chico">El subgrupo es un dato interno: no sale al imprimir (salvo que un administrador tilde “Incluir datos internos”) ni en las copias en PDF.</p></div>' : '') +
    '<button class="boton principal" data-accion="queso-nuevo">+ Agregar un queso</button>' +
    (lista && q.enUso.length ? '<label class="lista-se-escribe"><input type="checkbox" id="lista-se-escribe"' + (lista.seEscribe ? ' checked' : '') + '> En las planillas también se puede escribir un queso que no está en esta lista</label>' : '') +
    '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Orden</th><th>Tipo de queso</th><th>RNPA</th><th>Subgrupos</th><th>Estado</th><th></th></tr></thead><tbody>' +
    (q.tipos.map(function (t, i) {
      return '<tr class="' + (t.activo ? '' : 'inactivo') + '"><td class="acciones">' + flechas('item-mover', t.id, i, n) + '</td>' +
        '<td><b>' + esc(t.nombre) + '</b></td><td>' + (esc(t.rnpa) || '—') + '</td>' +
        '<td>' + (t.subgrupos.map(function (s) { return esc(s.nombre) + (s.rnpa ? ' <small>(RNPA ' + esc(s.rnpa) + ')</small>' : ''); }).join('<br>') || '—') + '</td>' +
        '<td>' + (t.activo ? 'Activo' : 'De baja') + '</td><td class="acciones">' +
        '<button class="boton chico-b" data-accion="queso-editar" data-id="' + esc(t.id) + '">Editar</button>' +
        '<button class="boton chico-b ' + (t.activo ? 'peligro' : '') + '" data-accion="item-activar" data-id="' + esc(t.id) + '">' + (t.activo ? 'Dar de baja' : 'Reactivar') + '</button></td></tr>';
    }).join('') || '<tr><td colspan="6">Todavía no hay quesos cargados.</td></tr>') + '</tbody></table></div>';
}

function formularioQueso(t) {
  var renglon = function (s) {
    return '<div class="sub-queso"><input data-s="nombre" maxlength="60" placeholder="Subgrupo" aria-label="Subgrupo" value="' + esc(s.nombre) + '">' +
      '<input data-s="rnpa" maxlength="40" placeholder="RNPA, si es distinto" aria-label="RNPA del subgrupo" value="' + esc(s.rnpa) + '">' +
      '<button type="button" class="boton chico-b quitar" data-s="quitar" aria-label="Quitar el subgrupo">✕</button></div>';
  };
  var subs = t && t.subgrupos.length ? t.subgrupos : [{ nombre: '', rnpa: '' }];
  modal('<h2>' + (t ? 'Editar queso' : 'Agregar un queso') + '</h2><form class="formulario" autocomplete="off">' +
    '<label>Tipo de queso<input name="nombre" required maxlength="60" value="' + esc(t ? t.nombre : '') + '"></label>' +
    '<label>RNPA<input name="rnpa" maxlength="40" value="' + esc(t ? t.rnpa : '') + '"></label>' +
    '<p><b>Subgrupos</b> <span class="chico">(si no tiene, dejalo vacío). El RNPA del subgrupo va solo si es distinto al del queso.</span></p>' +
    '<div id="subs-queso">' + subs.map(renglon).join('') + '</div>' +
    '<button type="button" class="boton secundario" data-s="mas">+ Otro subgrupo</button>' +
    (t ? '<p class="chico">Los registros ya cargados quedan como están.</p>' : '') + pieFormulario('Guardar'),
    function (m) {
      var f = m.querySelector('form'), caja = m.querySelector('#subs-queso');
      f.addEventListener('click', function (ev) {
        var b = ev.target.closest('button[data-s]');
        if (!b) return;
        if (b.getAttribute('data-s') === 'quitar') { b.closest('.sub-queso').remove(); return; }
        caja.insertAdjacentHTML('beforeend', renglon({ nombre: '', rnpa: '' }));
        caja.lastElementChild.querySelector('input').focus();
      });
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var subgrupos = Array.prototype.map.call(caja.querySelectorAll('.sub-queso'), function (d) {
          return { nombre: d.querySelector('[data-s="nombre"]').value, rnpa: d.querySelector('[data-s="rnpa"]').value };
        });
        enviarConfig('adminGuardarQueso', { id: t ? t.id : '', nombre: f.nombre.value, rnpa: f.rnpa.value, subgrupos: subgrupos }, m);
      };
    });
}

function usarQuesos() {
  confirmar('¿Ya están todos los quesos? En Tinas, Salado, Maduración, Liberación y Salida de producto el queso se va a elegir de esta lista, con su subgrupo al lado, y el RNPA se va a completar solo. Lo ya cargado no cambia.', 'Sí, poner en las planillas', function () {
    enviarConfig('adminUsarQuesos', {}, null, 'Listo: ya está en las planillas ✓');
  });
}

function formularioRenombrarLista() {
  var viejo = E.listaSel;
  var usan = E.config.campos.filter(function (c) { return c['Tipo'] === 'lista' && c['Lista o valores'] === viejo; }).map(function (c) {
    var p = E.config.planillas.filter(function (x) { return x['ID'] === c['ID planilla']; })[0];
    return (p ? p['Nombre'] : c['ID planilla']) + ' – ' + c['Etiqueta'];
  });
  modal('<h2>Cambiar nombre de la lista</h2><form class="formulario">' +
    '<label>Nombre<input name="nombre" required maxlength="60" value="' + esc(viejo) + '"></label>' +
    (usan.length ? '<p class="chico">La usan: ' + esc(usan.join(', ')) + '. Siguen conectadas con el nombre nuevo.</p>' : '') +
    '<p class="chico">Este nombre se ve solo acá. El título que se ve en la tablet se cambia en Planillas → Campos → Editar.</p>' +
    pieFormulario('Guardar'),
    function (m) {
      var f = m.querySelector('form');
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var nuevo = f.nombre.value.trim().replace(/\s+/g, ' ');
        enviarConfig('adminRenombrarLista', { lista: viejo, nombre: nuevo }, m, null, function () { E.listaSel = nuevo; });
      };
    });
}

function itemsDeLista() {
  var l = E.config.listas.filter(function (x) { return x.nombre === E.listaSel; })[0];
  return l ? l.items : [];
}

function formularioItem(it, listaNueva) {
  var lista = listaNueva ? '' : E.listaSel;
  modal('<h2>' + (listaNueva ? 'Nueva lista' : (it ? 'Editar' : 'Agregar a ' + esc(lista))) + '</h2><form class="formulario">' +
    (listaNueva ? '<label>Nombre de la lista <span class="chico">(ej. Proveedores)</span><input name="lista" required></label>' : '') +
    '<label>' + (listaNueva ? 'Primer ítem' : 'Nombre') + '<input name="nombre" required value="' + esc(it ? it.nombre : '') + '"></label>' +
    pieFormulario('Guardar'),
    function (m) {
      var f = m.querySelector('form');
      f.onsubmit = function (ev) {
        ev.preventDefault();
        if (listaNueva) E.listaSel = f.lista.value.trim();
        enviarConfig('adminGuardarItemLista', { lista: listaNueva ? f.lista.value : lista, id: it ? it.id : '', nombre: f.nombre.value }, m);
      };
    });
}

/** Mueve un elemento una posición y manda el orden nuevo. */
function mover(lista, id, dir, accion, datos) {
  var ids = lista.slice();
  var i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  ids[i] = ids[j]; ids[j] = id;
  enviarConfig(accion, Object.assign({ ids: ids }, datos || {}), null);
}

function enviarConfig(accion, datos, m, mensajeOk, antesDePintar) {
  return enviarCambio(accion, datos, m, mensajeOk, function (c) {
    E.config = c; E.infoVieja = true; // el inicio pide los datos de nuevo al volver
    if (antesDePintar) antesDePintar();
    return E.adminTab;
  });
}

function enviarAdmin(accion, datos, m, pestana, mensajeOk) {
  return enviarCambio(accion, datos, m, mensajeOk, function (d) {
    E.admin = d; E.config = null; // las listas (ej. Responsables) pueden haber cambiado
    return pestana;
  });
}

/** Guarda un cambio de Administración. alGuardar recibe la respuesta y devuelve la pestaña a mostrar. */
function enviarCambio(accion, datos, m, mensajeOk, alGuardar) {
  var boton = m ? m.querySelector('[type="submit"]') : null;
  if (boton) { boton.disabled = true; boton.textContent = 'Guardando…'; }
  return api(accion, datos).then(function (r) {
    cerrarModal();
    pintarAdmin(alGuardar(r));
    aviso(mensajeOk || 'Guardado ✓', 'ok');
  }).catch(function (err) {
    if (boton) { boton.disabled = false; boton.textContent = 'Guardar'; }
    if (m) m.querySelector('.form-error').textContent = err.message; else manejarError(err);
  });
}

/* ================= Botones (un solo "escuchador" para toda la app) ================= */

var ACCIONES = {
  inicio: function () { salirDePlanilla(pintarInicio); },
  volver: function () { salirDePlanilla(pintarInicio); },
  menu: abrirMenu,
  ayuda: abrirAyuda,
  abrir: function (b) { abrirPlanilla(b.getAttribute('data-id'), E.info.hoy); },
  'lugar-salado': tocarLugar,
  'pestana-grupo': function (b) {
    if (b.classList.contains('activa')) return;
    salirDePlanilla(function () { abrirPlanilla(b.getAttribute('data-id'), b.getAttribute('data-fecha')); });
  },
  guardar: guardar,
  'agregar-registro': agregarRegistro,
  imprimir: dialogoImprimir,
  'imprimir-ya': function () { window.print(); },
  'ver-fecha': function (b) { var id = E.planilla.planilla.id, f = b.getAttribute('data-fecha'); salirDePlanilla(function () { abrirPlanilla(id, f); }); },
  'volver-planilla': function () { pintarPlanilla(); },
  'agregar-linea': agregarLinea,
  'agregar-lista': agregarALista,
  'quitar-linea': quitarLinea,
  reabrir: reabrirDia,
  anular: anularRegistro,
  firmar: firmar,
  'ver-foto': verFoto,
  'quitar-foto': function (b) { ponerFoto(b.closest('.foto'), ''); },
  'marcar-hora': marcarHora,
  'poner-motivo': ponerMotivo,
  'reloj-arrancar': arrancarTina,
  'reloj-marcar': marcarEtapa,
  'er-agregar': function () { leerEditorReloj(); E.er.etapas.push({ id: '', clave: 'nueva-' + Date.now(), nombre: '', desde: '', ideal: '', min: '', max: '', opcional: false }); pintarAdmin('reloj'); enfocarUltimaEtapa(); },
  'er-quitar': function (b) { leerEditorReloj(); E.er.etapas.splice(Number(b.getAttribute('data-i')), 1); E.er.sucio = true; pintarAdmin('reloj'); },
  'er-mover': function (b) {
    leerEditorReloj();
    var i = Number(b.getAttribute('data-id')), j = i + Number(b.getAttribute('data-dir')), x = E.er.etapas;
    x.splice(j, 0, x.splice(i, 1)[0]); E.er.sucio = true; pintarAdmin('reloj');
  },
  'queso-nuevo': function () { formularioQueso(null); },
  'queso-editar': function (b) { formularioQueso(E.config.quesos.tipos.filter(function (t) { return t.id === b.getAttribute('data-id'); })[0]); },
  'quesos-usar': usarQuesos,
  'er-guardar': guardarEditorReloj,
  'er-propio': relojPropio,
  'er-quitar-propio': quitarRelojPropio,
  admin: function () { E.er = null; E.config = null; E.editCampos = null; E.inf = null; E.sem = null; E.semFecha = ''; abrirAdmin('personas'); },
  'sem-mover': function (b) {
    var d = new Date(E.sem.desde + 'T12:00:00');
    d.setDate(d.getDate() + Number(b.getAttribute('data-dias')));
    E.semFecha = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    E.sem = null; pintarAdmin('semanal');
  },
  'copias-armar': armarCopias,
  'inf-armar': armarInformes,
  'inf-nuevo': function () { E.inf = null; pintarAdmin('informes'); },
  'inf-quitar': function () { E.inf.archivo = ''; E.inf.filas = null; E.inf.nombreArchivo = ''; pintarAdmin('informes'); },
  'admin-tab': function (b) { E.editCampos = null; siNoHayCambiosReloj(function () { E.er = null; E.copias = null; pintarAdmin(b.getAttribute('data-tab')); }); },
  'planilla-nueva': function () { formularioPlanilla(null); },
  'planilla-editar': function (b) { formularioPlanilla(buscarPlanillaCfg(b.getAttribute('data-id'))); },
  'planilla-campos': function (b) { E.editCampos = b.getAttribute('data-id'); pintarAdmin('planillas'); },
  'planilla-activar': function (b) {
    var p = buscarPlanillaCfg(b.getAttribute('data-id'));
    if (SI(p['Estado'])) {
      confirmar('¿Dar de baja la planilla ' + p['Código'] + '? Deja de aparecer en las tablets. Sus registros se conservan.', 'Dar de baja',
        function () { enviarConfig('adminActivarPlanilla', { id: p['ID'], activo: false }, null); }, true);
    } else enviarConfig('adminActivarPlanilla', { id: p['ID'], activo: true }, null);
  },
  'planilla-mover': function (b) {
    mover(E.config.planillas.slice().sort(porOrden).map(function (p) { return p['ID']; }), b.getAttribute('data-id'),
      Number(b.getAttribute('data-dir')), 'adminOrdenarPlanillas');
  },
  'campos-volver': function () { E.editCampos = null; pintarAdmin('planillas'); },
  'campo-nuevo': function () { formularioCampo(null); },
  'campo-editar': function (b) {
    formularioCampo(camposCfg(E.editCampos).filter(function (c) { return c['ID campo'] === b.getAttribute('data-id'); })[0]);
  },
  'campo-activar': function (b) {
    var c = camposCfg(E.editCampos).filter(function (x) { return x['ID campo'] === b.getAttribute('data-id'); })[0];
    enviarConfig('adminActivarCampo', { planilla: E.editCampos, id: c['ID campo'], activo: !SI(c['Activo']) }, null);
  },
  'campo-mover': function (b) {
    mover(camposCfg(E.editCampos).map(function (c) { return c['ID campo']; }), b.getAttribute('data-id'),
      Number(b.getAttribute('data-dir')), 'adminOrdenarCampos', { planilla: E.editCampos });
  },
  'lista-nueva': function () { formularioItem(null, true); },
  'lista-renombrar': function () { formularioRenombrarLista(); },
  'lista-eliminar': function () { eliminarLista(); },
  'item-nuevo': function () { formularioItem(null, false); },
  'item-editar': function (b) { formularioItem(itemsDeLista().filter(function (i) { return i.id === b.getAttribute('data-id'); })[0], false); },
  'item-activar': function (b) {
    var it = itemsDeLista().filter(function (i) { return i.id === b.getAttribute('data-id'); })[0];
    enviarConfig('adminActivarItemLista', { lista: E.listaSel, id: it.id, activo: !it.activo }, null);
  },
  'item-mover': function (b) {
    mover(itemsDeLista().map(function (i) { return i.id; }), b.getAttribute('data-id'), Number(b.getAttribute('data-dir')),
      'adminOrdenarLista', { lista: E.listaSel });
  },
  'persona-nueva': function () { formularioPersona(null); },
  'persona-editar': function (b) { formularioPersona(buscarPersona(b)); },
  'persona-pin': function (b) { formularioPin(buscarPersona(b)); },
  'persona-activar': function (b) {
    var u = buscarPersona(b);
    if (u.activo) {
      confirmar('¿Dar de baja a ' + u.nombre + '? No va a poder cargar más planillas. Sus registros anteriores se conservan con su nombre.',
        'Dar de baja', function () { enviarAdmin('adminActivarUsuario', { id: u.id, activo: false }, null, 'personas'); }, true);
    } else enviarAdmin('adminActivarUsuario', { id: u.id, activo: true }, null, 'personas');
  },
  'tablet-nueva': function () { formularioTablet(null); },
  'tablet-editar': function (b) { formularioTablet(buscarTablet(b)); },
  'tablet-activar': function (b) {
    var t = buscarTablet(b);
    if (t.activo) {
      confirmar('¿Dar de baja la tablet ' + t.email + '? Deja de funcionar en su próximo uso.', 'Dar de baja',
        function () { enviarAdmin('adminActivarDispositivo', { email: t.email, activo: false }, null, 'tablets'); }, true);
    } else enviarAdmin('adminActivarDispositivo', { email: t.email, activo: true }, null, 'tablets');
  }
};

function buscarPersona(b) { return E.admin.usuarios.filter(function (u) { return u.id === b.getAttribute('data-id'); })[0]; }
function buscarTablet(b) { return E.admin.dispositivos.filter(function (t) { return t.email === b.getAttribute('data-email'); })[0]; }

document.addEventListener('change', function (ev) {
  if (ev.target.id === 'lista-se-escribe') { enviarConfig('adminListaSeEscribe', { lista: E.listaSel, seEscribe: ev.target.checked }, null); return; }
  if (ev.target.id === 'ocultar-subgrupo') { enviarConfig('adminOcultarSubgrupo', { ocultar: ev.target.checked }, null, ev.target.checked ? 'El subgrupo ya no se ve ✓' : 'El subgrupo se ve de nuevo ✓'); return; }
  if (ev.target.id === 'er-queso') { var otro = ev.target.value; ev.target.value = E.er.queso; siNoHayCambiosReloj(function () { E.er = abrirEditorReloj(otro); pintarAdmin('reloj'); }); return; }
  if (ev.target.id === 'lista-sel') { E.listaSel = ev.target.value; pintarAdmin('listas'); }
  if (ev.target.id === 'sem-fecha' && ev.target.value) { E.semFecha = ev.target.value; E.sem = null; pintarAdmin('semanal'); }
  if (ev.target.id === 'inf-excel') leerExcelFunesil(ev.target);
  if (/^inf-(desde|hasta|fecha|muestreo)$/.test(ev.target.id) && E.inf) E.inf[ev.target.id.slice(4)] = ev.target.value;
});

document.addEventListener('click', function (ev) {
  var b = ev.target.closest('[data-accion]');
  if (!b || b.disabled) return;
  var fn = ACCIONES[b.getAttribute('data-accion')];
  if (fn) { ev.preventDefault(); fn(b, ev); }
});

window.addEventListener('beforeunload', function (ev) {
  if (E.planilla && E.sucio) { ev.preventDefault(); ev.returnValue = ''; }
});

// El reloj de tina avanza solo (la aguja, cada segundo; lo demás, cuando cambia el minuto).
setInterval(function () {
  if (!document.getElementById('relojes')) return;
  if (E.relojMinuto !== Math.floor(minutosAhora())) pintarRelojes(); else moverAgujas();
}, 1000);

// Si el operario dejó de usar la tablet, se "olvida" quién era (el servidor también lo controla).
setInterval(function () {
  if (E.operador && E.operador.vence < Date.now() && !E.sucio) {
    E.operador = null;
    pintarEncabezado();
  }
}, 30000);

/* ================= Arranque ================= */

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(function () { /* no es imprescindible */ });
}

if (E.sesion) cargarInicio(); else mostrarIngreso();
