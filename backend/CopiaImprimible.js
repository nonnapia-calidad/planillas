/**
 * COPIA IMPRIMIBLE MENSUAL (por si algún día la app no abre).
 * El día 1 de cada mes, a la madrugada, guarda en el Drive un PDF por planilla con lo cargado el mes anterior,
 * con el formato de la planilla de papel (encabezado, días y firmas al pie). Los POES van en un solo PDF
 * con todas sus partes (Pre-op, Op y Post-op).
 * Carpeta: "Planillas Nonna Pía - Copias imprimibles" > "2026-12" > "R-PA-PR-002 Recibo de leche por tambos - 2026-12.pdf"
 * Antes de fin de mes (ej. por una auditoría): Administración → Copias en PDF. El día 1 se rehacen solas con el mes completo.
 * Desde el editor: copiaImprimibleAhora() (arma el mes en curso hasta hoy).
 * Los registros siguen estando siempre en el Google Sheet: esto es solo una copia lista para imprimir.
 */

var LOGO_URL = 'https://nonnapia-calidad.github.io/planillas/img/logo.png';
var MINUTOS_MAXIMOS_COPIA = 5; // Google corta las tareas a los 6 minutos

/** La ejecuta sola el día 1 de cada mes: arma el mes anterior completo. */
function copiasImprimiblesMensuales() {
  var hoy = claveADate_(hoyClave_());
  var anterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
  var ultimo = new Date(hoy.getFullYear(), hoy.getMonth(), 0);
  var props = PropertiesService.getScriptProperties();
  // el tercer dato es la hora de inicio: los PDF hechos antes (ej. una prueba a mitad de mes) se rehacen con el mes completo
  props.setProperty('COPIA_PDF_PENDIENTE', fechaClave_(anterior) + '|' + fechaClave_(ultimo) + '|' + new Date().toISOString());
  seguirCopiasImprimibles();
}

/**
 * Arma lo que falte del mes pendiente. Si se le acaba el tiempo, se vuelve a programar sola un minuto después
 * y sigue con las planillas que no llegó a hacer (no rehace las que ya armó en esta misma tanda).
 */
function seguirCopiasImprimibles() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'seguirCopiasImprimibles') ScriptApp.deleteTrigger(t);
  });
  var props = PropertiesService.getScriptProperties();
  var pendiente = props.getProperty('COPIA_PDF_PENDIENTE');
  if (!pendiente) return;
  var rango = pendiente.split('|');
  var r = copiasImprimiblesDe_(rango[0], rango[1], rango[2] || new Date().toISOString());
  if (props.getProperty('COPIA_PDF_PENDIENTE') !== pendiente) return; // mientras tanto arrancó otra tanda (la del día 1): sigue esa
  if (r.salteadas.length) {
    ScriptApp.newTrigger('seguirCopiasImprimibles').timeBased().after(60 * 1000).create();
  } else {
    props.setProperty('COPIA_PDF_ULTIMA', JSON.stringify({ desde: rango[0], hasta: rango[1], cuando: new Date().toISOString(), carpeta: r.carpeta }));
    props.deleteProperty('COPIA_PDF_PENDIENTE');
  }
}

var COPIA_ESPERA_MINUTOS = 30; // si en este tiempo no terminó, se considera que falló y se puede volver a pedir

/**
 * Administración → Copias en PDF. Sin mes: cómo está. Con mes ('aaaa-mm'): pide que se armen ya, hasta hoy.
 * Se arman aparte, en el servidor, porque pueden tardar varios minutos: no hace falta dejar la pantalla abierta.
 */
function accAdminCopiasPdf_(p, ses) {
  var props = PropertiesService.getScriptProperties(), hoy = hoyClave_();
  var enCurso = function () {
    var x = (props.getProperty('COPIA_PDF_PENDIENTE') || '').split('|');
    return x[2] && Date.now() - new Date(x[2]).getTime() < COPIA_ESPERA_MINUTOS * 60000 ? { mes: x[0].slice(0, 7), hasta: x[1] } : null;
  };
  if (p.mes) {
    var mes = texto_(p.mes);
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(mes) || mes > hoy.slice(0, 7)) throw errorUsuario_('Elegí un mes de la lista.');
    var candado = tomarCandado_();
    try {
      if (enCurso()) throw errorUsuario_('Ya se están armando los PDF. Esperá a que terminen.');
      var fin = finDeMes_(mes), hasta = fin < hoy ? fin : hoy;
      ScriptApp.newTrigger('seguirCopiasImprimibles').timeBased().after(1000).create();
      props.setProperty('COPIA_PDF_PENDIENTE', mes + '-01|' + hasta + '|' + new Date().toISOString());
    } finally { candado.releaseLock(); }
    hoja_(HOJAS.HISTORIAL).appendRow([new Date(), ses.nombre + ' (' + ses.email + ')', '', '', 'Copias en PDF', '', mes, 'Pedido desde Administración']);
  }
  var u = JSON.parse(props.getProperty('COPIA_PDF_ULTIMA') || 'null');
  return {
    hoy: hoy, enCurso: enCurso(),
    ultima: u && { mes: u.desde.slice(0, 7), hasta: u.hasta, cuando: Utilities.formatDate(new Date(u.cuando), zona_(), 'dd/MM/yyyy HH:mm'),
      url: u.carpeta ? 'https://drive.google.com/drive/folders/' + u.carpeta : '' }
  };
}

function finDeMes_(mes) {
  var d = claveADate_(mes + '-01');
  return fechaClave_(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** Para ejecutar a mano desde el editor: arma el mes en curso, desde el día 1 hasta hoy. */
function copiaImprimibleAhora() {
  var hoy = hoyClave_();
  return copiasImprimiblesDe_(hoy.slice(0, 8) + '01', hoy);
}

/** hechosDesde (opcional): no rehace los PDF creados a partir de ese momento (son de esta misma tanda). */
function copiasImprimiblesDe_(desde, hasta, hechosDesde) {
  var inicio = Date.now();
  var cfg = config_();
  var mes = desde.slice(0, 7);
  var carpeta = carpetaDelMes_(mes, false); // la carpeta del mes se crea recién con el primer PDF
  var logo = logoEnLinea_();
  var hechas = 0, salteadas = [];

  // Una copia por planilla; las de un grupo (POES) van juntas.
  var tandas = [], yaGrupo = {};
  cfg.planillas.filter(function (pl) { return pl.activa && FORMAS.indexOf(pl.forma) >= 0; }).forEach(function (pl) {
    if (!pl.grupo) { tandas.push([pl]); return; }
    if (yaGrupo[pl.grupo]) return;
    yaGrupo[pl.grupo] = true;
    tandas.push(cfg.planillas.filter(function (x) { return x.activa && x.grupo === pl.grupo; }));
  });

  for (var i = 0; i < tandas.length; i++) {
    var partes = tandas[i];
    var nombre = partes[0].codigo + ' ' + (partes[0].grupo || partes[0].nombre) + ' - ' + mes;
    if (hechosDesde && carpeta && driveBuscar_(nombre + '.pdf', carpeta.id, null, hechosDesde).length) continue; // ya se hizo en una vuelta anterior
    if ((Date.now() - inicio) / 60000 > MINUTOS_MAXIMOS_COPIA) { salteadas.push(nombre); continue; }
    var rs = partes.map(function (pl) { return datosImpresion_(cfg, pl, desde, hasta); });
    if (!rs.some(function (r) { return r.dias.length; })) continue; // sin nada cargado en el mes
    var html = documentoImprimible_(rs, logo);
    var pdf = Utilities.newBlob(html, 'text/html', nombre + '.html').getAs('application/pdf').setName(nombre + '.pdf');
    carpeta = carpeta || carpetaDelMes_(mes, true);
    // si ya estaba (se volvió a armar el mes), se reemplaza
    driveBuscar_(nombre + '.pdf', carpeta.id).forEach(function (f) { Drive.Files.update({ trashed: true }, f.id); });
    Drive.Files.create({ name: nombre + '.pdf', parents: [carpeta.id], mimeType: 'application/pdf' }, pdf);
    hechas++;
  }
  Logger.log('Copias imprimibles de ' + mes + ': ' + (hechas ? hechas + ' PDF en la carpeta "' + carpeta.name + '".' : (carpeta ? 'no faltaba ningún PDF.' : 'no hubo registros, no se armó ningún PDF.')) +
    (salteadas.length ? ' Faltan ' + salteadas.length + ': se siguen armando solas en un minuto.' : ''));
  return { mes: mes, hechas: hechas, salteadas: salteadas, carpeta: carpeta ? carpeta.id : '' };
}

/*
 * Carpetas y archivos con el servicio "Drive" (API de Google Drive): funciona con el permiso chico
 * "solo los archivos que crea esta app" (DriveApp pediría acceso a todo el Drive).
 */
var TIPO_CARPETA = 'application/vnd.google-apps.folder';

/** Carpeta "Planillas Nonna Pía - <nombre>". Se recuerda por su id: se puede mover a otra carpeta del Drive. Si no existe: la crea (crear = true) o devuelve null. */
function carpetaRaiz_(propiedad, nombre, crear) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(propiedad);
  if (id) {
    try {
      var c = Drive.Files.get(id, { fields: 'id,name,trashed' });
      if (!c.trashed) return c;
    } catch (e) { /* ya no está: se crea de nuevo */ }
  }
  if (!crear) return null;
  var nueva = Drive.Files.create({ name: AJUSTES.APP_NOMBRE + ' - ' + nombre, mimeType: TIPO_CARPETA }, null, { fields: 'id,name' });
  props.setProperty(propiedad, nueva.id);
  return nueva;
}

/** Carpeta "Planillas Nonna Pía - <nombre>/<sub>"; si faltan, las crea (crear = true) o devuelve null. */
function subcarpeta_(propiedad, nombre, sub, crear) {
  var raiz = carpetaRaiz_(propiedad, nombre, crear);
  if (!raiz) return null;
  return driveBuscar_(sub, raiz.id, TIPO_CARPETA)[0] ||
    (crear ? Drive.Files.create({ name: sub, mimeType: TIPO_CARPETA, parents: [raiz.id] }, null, { fields: 'id,name' }) : null);
}

function carpetaDelMes_(mes, crear) { return subcarpeta_('CARPETA_COPIAS_PDF', 'Copias imprimibles', mes, crear); }

/** Archivos (o carpetas) con ese nombre dentro de una carpeta, sin los de la papelera. */
function driveBuscar_(nombre, carpetaId, tipo, creadoDesde) {
  var q = "name = '" + nombre.replace(/'/g, "\\'") + "' and '" + carpetaId + "' in parents and trashed = false" +
    (tipo ? " and mimeType = '" + tipo + "'" : '') + (creadoDesde ? " and createdTime >= '" + creadoDesde + "'" : '');
  return Drive.Files.list({ q: q, fields: 'files(id,name)', pageSize: 100 }).files || [];
}

/** El logo como imagen dentro del PDF (si no se puede bajar, el PDF sale igual, sin logo). */
function logoEnLinea_() {
  try {
    var r = UrlFetchApp.fetch(LOGO_URL, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return '';
    return 'data:image/png;base64,' + Utilities.base64Encode(r.getContent());
  } catch (e) {
    return '';
  }
}

/* ---------- Armado del HTML (con tablas, que es lo que mejor convierte Google a PDF) ---------- */

function escHtml_(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var DIAS_SEMANA_ = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
var MESES_ = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function fechaLargaTexto_(clave) {
  var d = claveADate_(clave);
  return DIAS_SEMANA_[d.getDay()] + ', ' + d.getDate() + ' de ' + MESES_[d.getMonth()] + ' de ' + d.getFullYear();
}

function fechaCortaTexto_(clave) {
  var p = String(clave || '').split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(clave || '');
}

function valorParaPapel_(c, v) {
  if (v === null || v === undefined || v === '') return '';
  if (c.tipo === 'numero') return typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  if (c.tipo === 'fecha') return fechaCortaTexto_(v);
  if (c.tipo === 'foto') return 'Sí';
  if (esFunciona_(c)) return v === 'Sí' ? 'Funciona' : 'No funciona';
  return String(v);
}

/** Un Sí/No llamado "Válvula diversora: funciona" sale con el nombre arriba y Funciona / No funciona abajo (igual que en la pantalla). */
function esFunciona_(c) { return c.tipo === 'si_no' && c.nivel === 'fila' && /: *funciona$/i.test(c.etiqueta); }

var ESTILO_PDF_ =
  'body{font-family:Arial,sans-serif;font-size:9pt;color:#1C1C1B;margin:0}' +
  'table{border-collapse:collapse}' +
  '.papel{width:100%;border:1px solid #1C1C1B;margin-bottom:8px}' +
  '.papel td{border:1px solid #1C1C1B;padding:4px 8px;vertical-align:middle}' +
  '.papel .centro{text-align:center}.papel .nombre{font-size:13pt;font-weight:bold}.papel .chico{font-size:8pt}' +
  '.dia{margin-bottom:12px;page-break-inside:avoid}.dia h3{font-size:10pt;margin:8px 0 4px}' +
  '.parte{font-weight:bold;background:#DDF1FB;border-left:4px solid #009EE3;padding:3px 6px;margin:8px 0 4px}' +
  '.sub{font-weight:bold;margin:6px 0 3px}' +
  '.t{width:100%;margin-bottom:6px}.t th,.t td{border:1px solid #1C1C1B;padding:2px 4px;text-align:left;vertical-align:top;font-size:8pt}' +
  '.t thead th{background:#DDF1FB}.anulada td{text-decoration:line-through;color:#6B6B6B}' +
  '.datos td{padding:1px 12px 1px 0;font-size:8.5pt;vertical-align:top}' +
  '.ficha{border:1px solid #1C1C1B;padding:6px 8px;margin-bottom:8px;page-break-inside:avoid}' +
  '.seccion{font-weight:bold;border-bottom:1px solid #CFCFCF;padding-top:4px}' +
  '.firmas{width:100%;margin-top:24px}.firmas td{text-align:center;font-size:8.5pt;padding:0 20px}' +
  '.linea{border-top:1px solid #1C1C1B;padding-top:3px}' +
  '.pie{width:100%;border:1px solid #1C1C1B;margin-top:10px}.pie td{padding:4px 8px;font-size:8.5pt}' +
  '.gen{font-size:7.5pt;color:#6B6B6B;margin-top:3px}.nada{color:#6B6B6B;font-size:8.5pt}';

/** Documento completo: encabezado del papel, cada día (con todas las partes si es un POES) y el pie con las firmas. */
function documentoImprimible_(rs, logo) {
  var pl = rs[0].planilla;
  var hayFecha = {};
  var cuerpos = rs.map(function (r) {
    var c = cuerposDelDia_(r);
    Object.keys(c).forEach(function (k) { hayFecha[k] = true; });
    return c;
  });
  var fechas = Object.keys(hayFecha).sort();
  var dias = fechas.map(function (fecha) {
    return '<div class="dia"><h3>Fecha: ' + escHtml_(fechaLargaTexto_(fecha)) + '</h3>' + rs.map(function (r, i) {
      if (rs.length === 1) return cuerpos[i][fecha];
      return '<div class="parte">' + escHtml_(r.planilla.pestana || r.planilla.nombre) + '</div>' +
        (cuerpos[i][fecha] || '<div class="nada">No se completó.</div>');
    }).join('') + '</div>';
  }).join('');
  var r0 = rs[0];
  var rango = 'del ' + fechaCortaTexto_(r0.desde) + ' al ' + fechaCortaTexto_(r0.hasta);
  var sistema = /POES/i.test(pl.codigo) ? 'Inocuidad' : 'Calidad';
  var nombre = rs.length > 1 ? (pl.grupo || pl.nombre) : (pl.grupo || pl.nombre);
  var pestana = rs.length === 1 && pl.pestana ? '<div>' + escHtml_(pl.pestana) + '</div>' : '';
  return '<html><head><meta charset="utf-8"><style>' + ESTILO_PDF_ + '</style></head><body>' +
    '<table class="papel"><tr>' +
    '<td style="width:110px">' + (logo ? '<img src="' + logo + '" style="width:100px">' : '<b>Nonna Pía</b>') + '</td>' +
    '<td class="centro"><div class="chico">Sistema de Gestión de ' + sistema + '</div><div class="nombre">' + escHtml_(nombre) + '</div>' + pestana + '</td>' +
    '<td style="width:130px;white-space:nowrap"><b>' + escHtml_(pl.codigo) + '</b><br>Revisión ' + escHtml_(pl.revision) + '</td>' +
    '<td style="width:110px;white-space:nowrap">FR ' + escHtml_(pl.fr) + '<br>FV ' + escHtml_(pl.fv) + '</td></tr></table>' +
    (dias || '<p class="nada">No hay registros cargados ' + escHtml_(rango) + '.</p>') +
    '<table class="pie"><tr><td>Redactó: ' + escHtml_(pl.elaboro) + '</td><td>Revisó: ' + escHtml_(pl.reviso) + '</td><td>Aprobó: ' + escHtml_(pl.aprobo) + '</td></tr></table>' +
    '<div class="gen">' + (r0.hasta < finDeMes_(r0.hasta.slice(0, 7)) ? 'Copia parcial (el mes no había terminado)' : 'Copia mensual') + ' generada automáticamente por la app el ' + escHtml_(r0.generado) + ' · ' + escHtml_(rango) +
    ' · Los registros originales están en el Google Sheet de la app.</div>' +
    '</body></html>';
}

function stockPdf_(s, n) {
  var v = function (x) { return x === null ? '—' : (x < 0 ? '-' : '') + n(Math.abs(x)); };
  return '<div class="sub">Stock de leche (litros)</div><table class="t"><thead><tr><th>Stock inicial</th><th>+ Entró</th><th>− Salidas</th><th>− Elaborados</th><th>= Calculado</th><th>Real medido</th></tr></thead><tbody><tr>' +
    [s.inicial, s.entro, s.salio, s.elaborado, s.calculado, s.medido].map(function (x) { return '<td>' + v(x) + '</td>'; }).join('') + '</tr></tbody></table>';
}

/** Producción general: leche que entró ese día (automática) y rendimiento. */
function lechePdf_(p) {
  if (!p) return '';
  var n = function (x) { return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
  return '<div class="sub">Ingreso de leche del día (litros)</div><table class="t"><thead><tr><th>Tambo</th><th>Litros</th></tr></thead><tbody>' +
    p.tambos.map(function (t) { return '<tr><td>' + escHtml_(t.nombre) + '</td><td>' + n(t.litros) + '</td></tr>'; }).join('') +
    '</tbody><tfoot><tr><th>Total</th><td>' + n(p.leche) + '</td></tr></tfoot></table>' +
    '<div class="sub">Kilos producidos: ' + n(p.kilos) + ' · Litros elaborados: ' + n(p.litros) +
    ' · Rendimiento: ' + (p.rinde === null ? '—' : (p.rinde * 100).toFixed(2).replace('.', ',') + '%') + '</div>' + stockPdf_(p.stock, n);
}

/** { 'aaaa-mm-dd': html } con lo cargado cada día en una planilla. */
function cuerposDelDia_(r) {
  var pl = r.planilla;
  var campos = function (nivel) { return r.campos.filter(function (c) { return c.nivel === nivel; }); };
  var cFila = campos('fila'), cEnc = campos('encabezado'), cDet = campos('detalle'), cLis = campos('lista');
  var porItem = pl.forma === 'por_item';
  var cols = cFila.slice();
  if (cDet.length) {
    var pos = cFila.map(function (c) { return (c.vieneDe || '').indexOf('detalle.') === 0; }).indexOf(true);
    cols.splice(pos < 0 ? cols.length : pos, 0, 'detalle');
  }
  var hayTotales = cFila.some(function (c) { return c.suma; });
  var datosDia = function (lista, enc) {
    if (!lista.length) return '';
    return '<table class="datos"><tr>' + lista.map(function (c) {
      return '<td><b>' + escHtml_(c.etiqueta) + ':</b> ' + (enc ? escHtml_(valorParaPapel_(c, enc.valores[c.id])) : '') + '</td>';
    }).join('') + '</tr></table>';
  };
  var encArriba = cEnc.filter(function (c) { return c.tipo !== 'texto_largo'; });
  var encAbajo = cEnc.filter(function (c) { return c.tipo === 'texto_largo'; });
  var cargo = function (f) {
    return escHtml_(f.creadoPor) + ' ' + escHtml_(String(f.creadoEl || '').slice(-5)) +
      (f.modificadoPor ? '<br>corrigió ' + escHtml_(f.modificadoPor) : '');
  };

  var resultado = {};
  r.dias.forEach(function (dia) {
    var cuerpo;
    if (pl.ficha) {
      // Una ficha por registro (ej. capacitación o lista de control del POES)
      cuerpo = dia.filas.filter(function (f) { return f.estado !== 'Anulado'; }).map(function (f) {
        var filas = [], fila = [], seccion = '';
        var cerrarFila = function () { if (fila.length) { filas.push('<tr>' + fila.join('') + '</tr>'); fila = []; } };
        cFila.forEach(function (c) {
          if ((c.seccion || '') !== seccion) {
            seccion = c.seccion || '';
            cerrarFila();
            if (seccion) filas.push('<tr><td colspan="3" class="seccion">' + escHtml_(seccion) + '</td></tr>');
          }
          var celda = '<td><b>' + escHtml_(c.etiqueta) + ':</b> ' + escHtml_(valorParaPapel_(c, f.valores[c.id])) + '</td>';
          if (c.tipo === 'texto_largo') { cerrarFila(); filas.push('<tr><td colspan="3"><b>' + escHtml_(c.etiqueta) + ':</b> ' + escHtml_(valorParaPapel_(c, f.valores[c.id])) + '</td></tr>'); return; }
          fila.push(celda);
          if (fila.length === 3) cerrarFila();
        });
        cerrarFila();
        var conFirma = pl.forma !== 'control';
        return '<div class="ficha"><table class="datos" style="width:100%">' + filas.join('') + '</table>' +
          (cDet.length ? '<div class="sub">' + escHtml_(pl.nombreDetalle) + '</div><table class="t"><thead><tr><th>N°</th>' +
            cDet.map(function (c) { return '<th>' + escHtml_(c.etiqueta) + '</th>'; }).join('') + (conFirma ? '<th style="width:30%">Firma</th>' : '') + '</tr></thead><tbody>' +
            f.detalle.map(function (l, j) {
              return '<tr><td>' + (j + 1) + '</td>' + cDet.map(function (c) { return '<td>' + escHtml_(valorParaPapel_(c, l[c.id])) + '</td>'; }).join('') +
                (conFirma ? '<td style="height:22px"></td>' : '') + '</tr>';
            }).join('') + '</tbody></table>' : '') +
          ((pl.firmasImprimir || []).length ? '<table class="firmas"><tr>' + pl.firmasImprimir.map(function (t) {
            return '<td><div class="linea">' + escHtml_(t) + '</div></td>';
          }).join('') + '</tr></table>' : '') +
          '<div class="gen">Cargó ' + escHtml_(f.creadoPor) + ' ' + escHtml_(f.creadoEl) + (f.modificadoPor ? ' · corrigió ' + escHtml_(f.modificadoPor) : '') + '</div></div>';
      }).join('') || '<div class="nada">Sin registros.</div>';
    } else {
      var totales = {};
      var filasHtml = dia.filas.map(function (f, i) {
        var anulada = f.estado === 'Anulado';
        return '<tr' + (anulada ? ' class="anulada"' : '') + '><td>' + escHtml_(porItem ? f.item : String(i + 1)) + '</td>' +
          cols.map(function (c) {
            if (c === 'detalle') {
              return '<td>' + f.detalle.map(function (l) {
                return escHtml_(cDet.map(function (x) { return valorParaPapel_(x, l[x.id]); }).filter(String).join(': '));
              }).join('<br>') + '</td>';
            }
            var v = f.valores[c.id];
            c = conReloj_(c, f.valores, r.reloj);
            if (c.suma && !anulada && typeof v === 'number') totales[c.id] = (totales[c.id] || 0) + v;
            return '<td' + (!anulada && fueraDeRango_(c, f.valores) ? ' style="color:#C62828;font-weight:bold"' : '') + '>' + escHtml_(valorParaPapel_(c, v)) + (c.medirDesde && valorParaRango_(c, f.valores) !== null ? ' (' + valorParaRango_(c, f.valores) + ' min)' : '') + '</td>';
          }).join('') +
          '<td>' + (anulada ? '<b>ANULADO</b> ' : '') + cargo(f) + '</td></tr>';
      }).join('');
      cuerpo = dia.filas.length
        ? '<table class="t"><thead><tr><th>' + escHtml_(porItem ? pl.etiquetaItem : 'N°') + '</th>' +
          cols.map(function (c) { return '<th>' + escHtml_(c === 'detalle' ? pl.nombreDetalle : esFunciona_(c) ? c.etiqueta.replace(/: *funciona$/i, '') : c.etiqueta) + '</th>'; }).join('') +
          '<th>Cargó</th></tr></thead><tbody>' + filasHtml + '</tbody>' +
          (hayTotales ? '<tfoot><tr><th>Total</th>' + cols.map(function (c) {
            return '<td>' + (c !== 'detalle' && c.suma ? escHtml_(String(totales[c.id] || 0).replace('.', ',')) : '') + '</td>';
          }).join('') + '<td></td></tr></tfoot>' : '') + '</table>'
        : '<div class="nada">Sin registros.</div>';
    }
    var lista = cLis.length && dia.lista.length
      ? '<div class="sub">' + escHtml_(pl.nombreLista) + '</div><table class="t"><thead><tr>' + cLis.map(function (c) { return '<th>' + escHtml_(c.etiqueta) + '</th>'; }).join('') +
        '</tr></thead><tbody>' + dia.lista.map(function (l) {
          return '<tr>' + cLis.map(function (c) { return '<td>' + escHtml_(valorParaPapel_(c, l[c.id])) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody></table>'
      : '';
    // fuera de rango (R-008): cada desvío con su motivo, o "Sin justificar"
    var desvios = [];
    dia.filas.forEach(function (f, i) {
      f.desvios.forEach(function (d) {
        desvios.push('<tr><td>' + (i + 1) + '</td><td>' + escHtml_(d.texto) + '</td><td>' + (d.motivo ? escHtml_(d.motivo) + ' <span class="gen">(' + escHtml_(d.por) + ', ' + escHtml_(d.el) + ')</span>' : '<b style="color:#C62828">Sin justificar</b>') + '</td></tr>');
      });
    });
    if (desvios.length) cuerpo += '<div class="sub">Fuera de rango</div><table class="t"><thead><tr><th>N°</th><th>Etapa o medición</th><th>Motivo</th></tr></thead><tbody>' + desvios.join('') + '</tbody></table>';
    resultado[dia.fecha] = lechePdf_(dia.produccion) + datosDia(encArriba, dia.encabezado) + lista + cuerpo + datosDia(encAbajo, dia.encabezado);
  });
  return resultado;
}
