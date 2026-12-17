/*
 * Planillas Nonna Pía — pantalla de la app.
 * Toda la seguridad la controla el servidor; esta pantalla solo muestra y envía datos.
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
  sucio: false         // hay cambios sin guardar
};

document.title = CONFIG.APP_NOMBRE;

/* ================= Utilidades ================= */

function esc(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function hoyClave() {
  var d = new Date();
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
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
  if (alMontar) alMontar($modal.firstChild);
}
function cerrarModal() { $modal.hidden = true; $modal.innerHTML = ''; }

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
    .then(function (d) { E.info = d; pintarInicio(); })
    .catch(manejarError);
}

function pintarInicio() {
  E.planilla = null; E.sucio = false;
  pintarEncabezado();
  var grupos = {}, orden = [];
  E.info.planillas.forEach(function (p) {
    if (!grupos[p.sector]) { grupos[p.sector] = []; orden.push(p.sector); }
    grupos[p.sector].push(p);
  });
  var html = orden.map(function (s) {
    return '<h3 class="sector">' + esc(s) + '</h3><div class="lista-planillas">' + grupos[s].map(tarjetaPlanilla).join('') + '</div>';
  }).join('');
  $app.innerHTML = '<section class="inicio">' +
    '<h2>' + esc(fechaLarga(E.info.hoy)) + '</h2>' +
    (html || '<p class="msj">No hay planillas habilitadas para esta tablet.</p>') +
    (E.info.tipo === 'admin' ? '<button class="boton secundario grande" data-accion="admin">⚙ Administración: personas y tablets</button>' : '') +
    '</section>';
}

function tarjetaPlanilla(p) {
  var h = p.hoy;
  var clase = h.pendiente ? 'pendiente' : (h.completa ? 'completa' : 'en-curso');
  return '<button class="tarjeta-planilla ' + clase + '" data-accion="abrir" data-id="' + esc(p.id) + '">' +
    '<span class="codigo">' + esc(p.codigo) + '</span>' +
    '<span class="nombre">' + esc(p.nombre) + '</span>' +
    '<span class="estado">' + (h.pendiente ? '● ' : '') + esc(h.texto) + '</span></button>';
}

/* ================= Identificación del operario (nombre + PIN) ================= */

function operadorVigente() {
  return E.info && (E.info.tipo === 'admin' || (E.operador && E.operador.vence > Date.now()));
}

/** Pide nombre y PIN; al terminar ejecuta "luego". */
function identificar(luego) {
  var personas = E.info.personas || [];
  modal('<h2>¿Quién está cargando?</h2><p>Tocá tu nombre.</p>' +
    '<div class="grilla-personas">' + (personas.map(function (p) {
      return '<button class="boton-persona" data-id="' + esc(p.id) + '">' + esc(p.nombre) + '</button>';
    }).join('') || '<p class="msj-error">No hay personas cargadas. Pedile a un administrador que dé de alta al personal.</p>') + '</div>' +
    '<div class="fila-botones"><button class="boton secundario" data-m="cancelar">Cancelar</button></div>',
    function (m) {
      m.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-m="cancelar"]')) return cerrarModal();
        var b = ev.target.closest('.boton-persona');
        if (!b) return;
        var persona = personas.filter(function (p) { return p.id === b.getAttribute('data-id'); })[0];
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
  var personas = E.info.personas || [];
  modal('<h2>Cambiar mi PIN</h2><p>Tocá tu nombre.</p><div class="grilla-personas">' + personas.map(function (p) {
    return '<button class="boton-persona" data-id="' + esc(p.id) + '">' + esc(p.nombre) + '</button>';
  }).join('') + '</div><div class="fila-botones"><button class="boton secundario" data-m="cancelar">Cancelar</button></div>',
  function (m) {
    m.addEventListener('click', function (ev) {
      if (ev.target.closest('[data-m="cancelar"]')) return cerrarModal();
      var b = ev.target.closest('.boton-persona');
      if (!b) return;
      var persona = personas.filter(function (p) { return p.id === b.getAttribute('data-id'); })[0];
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
  pintarEncabezado();
  var camposFila = camposDe('fila'), camposEnc = camposDe('encabezado');
  var porItem = {};
  d.filas.forEach(function (f) { porItem[f.item.toLowerCase()] = f; });
  var hayTotales = camposFila.some(function (c) { return c.suma; });

  $app.innerHTML = '<section class="planilla">' +
    cabeceraPapel(pl) +
    '<div class="barra-fecha"><label>Fecha <input type="date" id="fecha" value="' + esc(d.fecha) + '" max="' + esc(d.hoy) + '"></label>' +
    (d.fecha !== d.hoy ? '<span class="etiqueta-aviso">Estás viendo otro día' + (d.puedeCargar ? '' : ' (solo lectura)') + '</span>' : '') +
    '<span class="chico">Cargando como <b>' + esc(d.operador) + '</b></span></div>' +
    '<div id="banner-alerta"></div>' +
    '<div class="tabla-envoltorio"><table class="tabla-planilla"><thead><tr><th class="col-item">' + esc(pl.etiquetaItem) + '</th>' +
    camposFila.map(function (c) { return '<th>' + esc(c.etiqueta) + notaObligatorio(c, camposFila) + '</th>'; }).join('') +
    '<th class="col-estado">Cargó</th></tr></thead><tbody>' +
    d.items.map(function (it) { return filaHtml(it, porItem[it.nombre.toLowerCase()], camposFila); }).join('') +
    '</tbody>' +
    (hayTotales ? '<tfoot><tr><th class="col-item">Totales</th>' + camposFila.map(function (c) {
      return '<td class="total" data-total="' + esc(c.id) + '"></td>';
    }).join('') + '<td></td></tr></tfoot>' : '') +
    '</table></div>' +
    camposEnc.map(function (c) { return campoEncabezado(c); }).join('') +
    '<div class="barra-guardar"><button class="boton secundario" data-accion="volver">← Volver</button>' +
    '<span id="estado-cambios" class="estado-cambios"></span>' +
    (d.puedeCargar ? '<button class="boton principal" data-accion="guardar">💾 Guardar</button>' : '') + '</div>' +
    '</section>';

  var sec = $app.querySelector('.planilla');
  sec.addEventListener('input', alCambiarControl);
  sec.addEventListener('change', alCambiarControl);
  sec.addEventListener('click', function (ev) {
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
  recalcular();
}

function cabeceraPapel(pl) {
  return '<div class="papel">' +
    '<div class="papel-logo"><img src="img/logo.png" alt="Nonna Pía"></div>' +
    '<div class="papel-centro"><div class="chico">Sistema de Gestión de Calidad</div><div class="papel-nombre">' + esc(pl.nombre) + '</div></div>' +
    '<div class="papel-codigo"><div><b>' + esc(pl.codigo) + '</b></div><div>Revisión ' + esc(pl.revision) + '</div></div>' +
    '<div class="papel-fechas"><div>FR ' + esc(pl.fr) + '</div><div>FV ' + esc(pl.fv) + '</div></div>' +
    '</div>';
}

function filaHtml(item, fila, campos) {
  var d = E.planilla;
  var editable = d.puedeCargar && (fila ? fila.puedeEditar : item.activo);
  var estado = fila
    ? '<span class="ok-guardado">✓ ' + esc(fila.creadoPor) + '</span><br><small>' + esc(fila.creadoEl.slice(-5)) +
      (fila.modificadoPor ? ' · corregido por ' + esc(fila.modificadoPor) : '') + '</small>'
    : '';
  return '<tr data-item="' + esc(item.nombre) + '" data-id="' + esc(fila ? fila.id : '') + '" data-marca="' + esc(fila ? fila.marca : '') + '"' +
    ' class="' + (fila ? 'guardada' : '') + (editable ? '' : ' bloqueada') + '">' +
    '<th class="col-item">' + esc(item.nombre) + (item.activo ? '' : ' <small>(de baja)</small>') + '</th>' +
    campos.map(function (c) {
      var valor = fila ? fila.valores[c.id] : valorInicial(c);
      return '<td>' + control(c, valor, !editable, !fila && valor !== '') + '</td>';
    }).join('') +
    '<td class="col-estado">' + estado + '</td></tr>';
}

function valorInicial(c) {
  if (c.valorInicial === 'operador' && c.opciones.indexOf(E.planilla.operador) >= 0) return E.planilla.operador;
  return '';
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
      return '<select' + base + ' aria-label="' + esc(c.etiqueta) + '"><option value="">—</option>' + c.opciones.map(function (o) {
        return '<option' + (String(o) === String(valor) ? ' selected' : '') + '>' + esc(o) + '</option>';
      }).join('') + '</select>';
    case 'si_no': case 'cumple': case 'neg_pos':
      return '<div class="segmentado ctl" data-campo="' + esc(c.id) + '" data-valor="' + esc(valor) + '"' + (esInicial ? ' data-inicial="1"' : '') + '>' +
        c.opciones.map(function (o) {
          return '<button type="button" data-opcion="' + esc(o) + '"' + dis + '>' + esc(o) + '</button>';
        }).join('') + '</div>';
    case 'fecha':
      return '<input type="date"' + base + ' value="' + esc(valor) + '">';
    case 'hora':
      return '<input type="time"' + base + ' value="' + esc(valor) + '">';
    case 'texto_largo':
      return '<textarea' + base + ' rows="3">' + esc(valor) + '</textarea>';
    default:
      return '<input' + base + ' value="' + esc(valor) + '">';
  }
}

function campoEncabezado(c) {
  var enc = E.planilla.encabezado;
  var editable = E.planilla.puedeCargar && (!enc || enc.puedeEditar);
  var valor = enc ? enc.valores[c.id] : '';
  return '<div class="campo-encabezado" data-enc="1"><label>' + esc(c.etiqueta) + '</label>' +
    control(c, valor, !editable, false) +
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
  return el.classList.contains('segmentado') ? (el.getAttribute('data-valor') || '') : el.value.trim();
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
  return E.planilla.campos.filter(function (c) { return c.id === id; })[0];
}

function validarControl(el) {
  var c = campoPorId(el.getAttribute('data-campo'));
  if (!c) return;
  el.classList.remove('invalido', 'fuera-rango');
  el.removeAttribute('title');
  if (c.tipo === 'numero') {
    var n = leerNumero(el.value, c.decimales);
    if (n.error) { el.classList.add('invalido'); el.title = n.error; }
    else if (!n.vacio && ((c.min !== null && n.valor < c.min) || (c.max !== null && n.valor > c.max))) {
      el.classList.add('fuera-rango');
      el.title = 'Fuera del rango esperado (' + (c.min !== null ? 'mín. ' + mostrarNumero(c.min) : '') +
        (c.min !== null && c.max !== null ? ' – ' : '') + (c.max !== null ? 'máx. ' + mostrarNumero(c.max) : '') + ')';
    }
  }
}

function alCambiarControl(ev) {
  var el = ev.target.closest ? ev.target.closest('.ctl') : null;
  if (!el || el.id === 'fecha') return;
  el.removeAttribute('data-inicial');
  validarControl(el);
  var tr = el.closest('tr[data-item]');
  if (tr) tr.classList.add('modificada');
  var enc = el.closest('[data-enc]');
  if (enc) enc.classList.add('modificada');
  E.sucio = true;
  document.getElementById('estado-cambios').textContent = 'Hay cambios sin guardar';
  recalcular();
}

/** Totales y alertas en pantalla. */
function recalcular() {
  var camposFila = camposDe('fila');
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

function filaTieneDatos(tr, campos) {
  return campos.some(function (c) {
    var el = tr.querySelector('[data-campo="' + c.id + '"]');
    return el && !el.hasAttribute('data-inicial') && leerValor(el) !== '';
  });
}

/** Texto chico bajo el título de la columna: "(opcional)" o, si es de un grupo "Uno de", con qué otros campos se alterna. */
function notaObligatorio(c, campos) {
  if (c.grupo) {
    var otros = campos.filter(function (o) { return o.grupo === c.grupo && o.id !== c.id; })
      .map(function (o) { return o.etiqueta; });
    return otros.length ? ' <span class="opcional">(o ' + esc(otros.join(' o ')) + ')</span>' : '';
  }
  return c.obligatorio ? '' : ' <span class="opcional">(opcional)</span>';
}

/** Grupos "Uno de" sin ningún campo completo en la fila: devuelve las etiquetas de cada grupo. */
function faltanGrupos(campos, valores) {
  var grupos = {}, orden = [];
  campos.forEach(function (c) {
    if (!c.grupo) return;
    if (!grupos[c.grupo]) { grupos[c.grupo] = { etiquetas: [], alguno: false }; orden.push(c.grupo); }
    grupos[c.grupo].etiquetas.push(c.etiqueta);
    if (valores[c.id]) grupos[c.grupo].alguno = true;
  });
  return orden.filter(function (g) { return !grupos[g].alguno; }).map(function (g) { return grupos[g].etiquetas; });
}

function guardar() {
  var d = E.planilla;
  var camposFila = camposDe('fila'), camposEnc = camposDe('encabezado');
  var filas = [], errores = [];
  $app.querySelectorAll('tbody tr.modificada').forEach(function (tr) {
    var id = tr.getAttribute('data-id');
    if (!id && !filaTieneDatos(tr, camposFila)) return; // fila nueva vacía: no se guarda
    var item = tr.getAttribute('data-item');
    var valores = {}, faltan = [];
    camposFila.forEach(function (c) {
      var el = tr.querySelector('[data-campo="' + c.id + '"]');
      valores[c.id] = leerValor(el);
      if (c.obligatorio && !valores[c.id]) faltan.push(c.etiqueta);
      if (el && el.classList.contains('invalido')) errores.push(item + ': "' + c.etiqueta + '" está mal escrito');
    });
    faltanGrupos(camposFila, valores).forEach(function (et) { faltan.push(et.join(' o ')); });
    if (faltan.length) errores.push(item + ': falta ' + faltan.join(', '));
    filas.push({ id: id, marca: tr.getAttribute('data-marca'), item: item, valores: valores });
  });
  var encabezado = null;
  var bloqueEnc = $app.querySelectorAll('[data-enc].modificada');
  if (bloqueEnc.length) {
    encabezado = { marca: d.encabezado ? d.encabezado.marca : '', valores: {} };
    camposEnc.forEach(function (c) {
      encabezado.valores[c.id] = leerValor($app.querySelector('[data-enc] [data-campo="' + c.id + '"]'));
    });
  }
  if (!filas.length && !encabezado) { aviso('No hay cambios para guardar.'); return; }
  if (errores.length) { mensajeModal('Falta completar', '• ' + errores.join('\n• '), 'texto-error'); return; }

  var boton = $app.querySelector('[data-accion="guardar"]');
  boton.disabled = true; boton.textContent = 'Guardando…';
  api('guardarPlanilla', { planillaId: d.planilla.id, fecha: d.fecha, filas: filas, encabezado: encabezado })
    .then(function (r) {
      E.planilla = r; E.sucio = false;
      pintarPlanilla();
      aviso('Guardado ✓', 'ok');
      if (r.alertas && r.alertas.length) {
        mensajeModal('⚠ ALERTA', r.alertas.map(function (a) { return a.texto; }).join('\n') + '\n\n' +
          (r.emailAlertaEnviado ? 'Se avisó por email a los administradores.' : 'ATENCIÓN: no se pudo enviar el email. Avisá a un administrador personalmente.'),
          'texto-error');
      }
    })
    .catch(function (err) {
      boton.disabled = false; boton.textContent = '💾 Guardar';
      if (err.codigo === 'OPERADOR') return identificar(guardar); // sigue con lo cargado
      if (err.codigo === 'SESION' || err.codigo === 'DENEGADO') return manejarError(err);
      mensajeModal('No se pudo guardar', err.message, 'texto-error');
    });
}

/* ================= Administración ================= */

function abrirAdmin(pestana) {
  cargando('Cargando administración…');
  api('adminDatos').then(function (d) { E.admin = d; pintarAdmin(pestana); }).catch(manejarError);
}

function pintarAdmin(pestana) {
  pintarEncabezado();
  var a = E.admin;
  var tabs = '<div class="pestanas"><button class="' + (pestana === 'personas' ? 'activa' : '') + '" data-accion="admin-tab" data-tab="personas">👥 Personas</button>' +
    '<button class="' + (pestana === 'tablets' ? 'activa' : '') + '" data-accion="admin-tab" data-tab="tablets">📱 Tablets</button></div>';
  var cuerpo;
  if (pestana === 'personas') {
    cuerpo = '<p>Cada persona se identifica en las tablets con su nombre y su PIN. Los administradores además entran con su email de Google desde su PC o celular.</p>' +
      '<button class="boton principal" data-accion="persona-nueva">+ Nueva persona</button>' +
      '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Nombre</th><th>Rol</th><th>Email</th><th>PIN</th><th>Estado</th><th></th></tr></thead><tbody>' +
      a.usuarios.map(function (u) {
        return '<tr class="' + (u.activo ? '' : 'inactivo') + '"><td>' + esc(u.nombre) + '</td><td>' + esc(u.rol) + '</td><td>' + esc(u.email) + '</td>' +
          '<td>' + (u.tienePin ? '✓' : '—') + '</td><td>' + (u.activo ? 'Activo' : 'De baja') + '</td><td class="acciones">' +
          '<button class="boton chico-b" data-accion="persona-editar" data-id="' + esc(u.id) + '">Editar</button>' +
          '<button class="boton chico-b" data-accion="persona-pin" data-id="' + esc(u.id) + '">Cambiar PIN</button>' +
          '<button class="boton chico-b ' + (u.activo ? 'peligro' : '') + '" data-accion="persona-activar" data-id="' + esc(u.id) + '">' + (u.activo ? 'Dar de baja' : 'Reactivar') + '</button>' +
          '</td></tr>';
      }).join('') + '</tbody></table></div>';
  } else {
    cuerpo = '<p>Cuentas de Google de las tablets de cada sector. Una tablet dada de baja deja de funcionar en su próximo uso.</p>' +
      '<button class="boton principal" data-accion="tablet-nueva">+ Agregar tablet</button>' +
      '<div class="tabla-envoltorio"><table class="tabla-admin"><thead><tr><th>Email de la tablet</th><th>Sector</th><th>Descripción</th><th>Estado</th><th></th></tr></thead><tbody>' +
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

function formularioPersona(u) {
  var nuevo = !u;
  u = u || { nombre: '', rol: 'Operario', email: '' };
  modal('<h2>' + (nuevo ? 'Nueva persona' : 'Editar persona') + '</h2><form class="formulario">' +
    '<label>Nombre y apellido<input name="nombre" required value="' + esc(u.nombre) + '" autocomplete="off"></label>' +
    '<label>Rol<select name="rol"><option' + (u.rol === 'Operario' ? ' selected' : '') + '>Operario</option>' +
    '<option' + (u.rol === 'Administrador' ? ' selected' : '') + '>Administrador</option></select></label>' +
    '<label>Email de Google <span class="chico">(obligatorio para administradores: con ese email entra a administrar y recibe las alertas)</span>' +
    '<input name="email" type="email" value="' + esc(u.email) + '" autocomplete="off"></label>' +
    (nuevo ? '<label>PIN inicial (4 a 6 números) <span class="chico">(se lo das en persona; después lo puede cambiar)</span>' +
      '<input name="pin" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off"></label>' +
      '<label>Repetir PIN<input name="pin2" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off"></label>' : '') +
    '<p class="msj-error form-error"></p>' +
    '<div class="fila-botones"><button type="button" class="boton secundario" data-m="cancelar">Cancelar</button>' +
    '<button type="submit" class="boton principal">Guardar</button></div></form>',
    function (m) {
      var f = m.querySelector('form');
      m.querySelector('[data-m="cancelar"]').onclick = cerrarModal;
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var datos = { id: nuevo ? '' : u.id, nombre: f.nombre.value, rol: f.rol.value, email: f.email.value };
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
    '<p class="msj-error form-error"></p>' +
    '<div class="fila-botones"><button type="button" class="boton secundario" data-m="cancelar">Cancelar</button>' +
    '<button type="submit" class="boton principal">Guardar PIN</button></div></form>',
    function (m) {
      var f = m.querySelector('form');
      m.querySelector('[data-m="cancelar"]').onclick = cerrarModal;
      f.onsubmit = function (ev) {
        ev.preventDefault();
        if (f.pin.value !== f.pin2.value) { m.querySelector('.form-error').textContent = 'Los dos PIN no coinciden.'; return; }
        enviarAdmin('adminCambiarPin', { id: u.id, pin: f.pin.value }, m, 'personas', 'PIN cambiado ✓');
      };
    });
}

function formularioTablet(t) {
  var nuevo = !t;
  t = t || { email: '', sector: 'Todos', descripcion: '' };
  modal('<h2>' + (nuevo ? 'Agregar tablet' : 'Editar tablet') + '</h2><form class="formulario">' +
    '<label>Email de Google de la tablet<input name="email" type="email" required value="' + esc(t.email) + '"' + (nuevo ? '' : ' readonly') + '></label>' +
    '<label>Sector <span class="chico">(ve solo las planillas de ese sector; "Todos" ve todas)</span><select name="sector">' +
    E.admin.sectores.map(function (s) { return '<option' + (s === t.sector ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select></label>' +
    '<label>Descripción <span class="chico">(ej. "Tablet recibo de leche")</span><input name="descripcion" value="' + esc(t.descripcion) + '"></label>' +
    '<p class="msj-error form-error"></p>' +
    '<div class="fila-botones"><button type="button" class="boton secundario" data-m="cancelar">Cancelar</button>' +
    '<button type="submit" class="boton principal">Guardar</button></div></form>',
    function (m) {
      var f = m.querySelector('form');
      m.querySelector('[data-m="cancelar"]').onclick = cerrarModal;
      f.onsubmit = function (ev) {
        ev.preventDefault();
        enviarAdmin('adminGuardarDispositivo', { email: f.email.value, sector: f.sector.value, descripcion: f.descripcion.value }, m, 'tablets');
      };
    });
}

function enviarAdmin(accion, datos, m, pestana, mensajeOk) {
  var boton = m ? m.querySelector('[type="submit"]') : null;
  if (boton) { boton.disabled = true; boton.textContent = 'Guardando…'; }
  return api(accion, datos).then(function (d) {
    E.admin = d; cerrarModal(); pintarAdmin(pestana); aviso(mensajeOk || 'Guardado ✓', 'ok');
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
  abrir: function (b) { abrirPlanilla(b.getAttribute('data-id'), E.info.hoy); },
  guardar: guardar,
  admin: function () { abrirAdmin('personas'); },
  'admin-tab': function (b) { pintarAdmin(b.getAttribute('data-tab')); },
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

document.addEventListener('click', function (ev) {
  var b = ev.target.closest('[data-accion]');
  if (!b || b.disabled) return;
  var fn = ACCIONES[b.getAttribute('data-accion')];
  if (fn) { ev.preventDefault(); fn(b, ev); }
});

window.addEventListener('beforeunload', function (ev) {
  if (E.planilla && E.sucio) { ev.preventDefault(); ev.returnValue = ''; }
});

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
