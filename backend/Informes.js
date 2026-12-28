/**
 * Informe semanal de calidad de leche para cada tambo (PDF).
 * Junta, por tambo:
 *   - una fila por día con el análisis del Ekomilk (R-014) y los inhibidores (antibióticos) de la R-002;
 *   - la fila de FUNESIL (laboratorio externo), que se carga subiendo el Excel que manda el laboratorio.
 * Los tambos se toman de la lista "Tambos", escritos como "N° - NOMBRE DEL TAMBO - PROPIETARIO".
 * Si Funesil todavía usa un número viejo para algún tambo, se anota en la lista "Equivalencias Funesil" ("17 = 22").
 */

var HOJA_FUNESIL = 'Funesil';
var CAB_FUNESIL = ['ID', 'Fecha de muestreo', 'N° Funesil', 'Tambo', 'Grasa', 'Proteína', 'Lactosa', 'Sólidos totales',
  'Punto de congelación', 'RCS (x1000/ml)', 'UFC (x1000/ml)', 'Inhibidores', 'SNG', 'Aguado', 'Cargado por', 'Cargado el'];
var LISTA_EQUIVALENCIAS = 'Equivalencias Funesil';
var PLANILLA_EKOMILK = 'R014';
var PLANILLA_RECIBO_TAMBOS = 'R002';

/* ---------- Pantalla: lo que se necesita para empezar ---------- */

function accAdminInformeTamberos_() {
  var cfg = config_();
  var hoy = hoyClave_();
  var ultimo = PropertiesService.getScriptProperties().getProperty('INFORME_TAMBEROS_ULTIMO') || '';
  return {
    fechaInforme: hoy,
    desde: ultimo && ultimo < hoy ? ultimo : sumarDias_(hoy, -7),
    hasta: sumarDias_(hoy, -1),
    ultimoInforme: ultimo,
    tambos: tambosInforme_(cfg).map(function (t) { return { numero: t.numero, nombre: t.nombre, propietario: t.propietario }; }),
    sinNumero: tambosSinNumero_(cfg),
    equivalencias: equivalenciasFunesil_(cfg)
  };
}

/** Lee el Excel de Funesil y muestra a qué tambo va cada fila (no guarda nada). */
function accAdminLeerFunesil_(p) {
  var cfg = config_();
  var filas = funesilDesdeExcel_(p.archivo);
  return { filas: asignarTambos_(cfg, filas) };
}

/** Guarda los resultados de Funesil (si se subió el Excel) y arma un PDF por tambo. */
function accAdminArmarInformes_(p, ses) {
  var cfg = config_();
  if (!p.desde || !p.hasta || !p.fechaInforme) throw errorUsuario_('Completá las fechas Desde, Hasta y la fecha del informe.');
  var desde = validarFecha_(p.desde), hasta = validarFecha_(p.hasta), fechaInforme = validarFecha_(p.fechaInforme);
  if (desde > hasta) throw errorUsuario_('La fecha "Desde" tiene que ser anterior a "Hasta".');
  if (p.archivo) {
    if (!p.fechaMuestreo) throw errorUsuario_('Poné la fecha de muestreo que dice el PDF de Funesil.');
    var muestreo = validarFecha_(p.fechaMuestreo);
    var filas = asignarTambos_(cfg, funesilDesdeExcel_(p.archivo));
    guardarFunesil_(muestreo, filas, ses);
  }
  var tambos = tambosInforme_(cfg);
  if (!tambos.length) throw errorUsuario_('En la lista "Tambos" no hay ninguno escrito como "N° - NOMBRE - PROPIETARIO".');

  var ekomilk = porTamboYDia_(cfg, PLANILLA_EKOMILK, desde, hasta, function (f) { return f.valores.tambo; });
  var recibo = porTamboYDia_(cfg, PLANILLA_RECIBO_TAMBOS, desde, hasta, function (f) { return f.item; });
  var funesil = funesilPorTambo_(sumarDias_(desde, -7), hasta);
  var logo = logoEnLinea_();
  var carpeta = carpetaInformes_(fechaInforme);
  var hechos = [], sinDatos = [];
  tambos.forEach(function (t) {
    var dias = Object.keys(ekomilk[t.numero] || {}).sort();
    var fun = funesil[t.numero] || null;
    if (!dias.length && !fun) { sinDatos.push(t.numero + ' - ' + t.nombre); return; }
    var filasDia = dias.map(function (k) {
      var e = ekomilk[t.numero][k].valores;
      var r = (recibo[t.numero] || {})[k];
      return { fecha: k, lacto: texto_(e.lactofermentacion) || '1-B', grasa: e.fat, prot: e.prot, sng: e.snf, aguado: e.awm,
        inhibidores: r ? texto_(r.valores.antibioticos).toLowerCase() : '' };
    });
    var nombre = 'Informe calidad de leche - ' + t.numero + ' - ' + t.nombre + ' - ' + fechaCortaTexto_(fechaInforme).replace(/\//g, '-');
    var html = informeTamboHtml_(t, fechaInforme, filasDia, fun, logo);
    var pdf = Utilities.newBlob(html, 'text/html', nombre + '.html').getAs('application/pdf').setName(nombre + '.pdf');
    driveBuscar_(nombre + '.pdf', carpeta.id).forEach(function (f) { Drive.Files.update({ trashed: true }, f.id); });
    var archivo = Drive.Files.create({ name: nombre + '.pdf', parents: [carpeta.id], mimeType: 'application/pdf' }, pdf, { fields: 'id' });
    hechos.push({ tambo: t.numero + ' - ' + t.nombre, dias: dias.length, funesil: !!fun, url: 'https://drive.google.com/file/d/' + archivo.id + '/view' });
  });
  PropertiesService.getScriptProperties().setProperty('INFORME_TAMBEROS_ULTIMO', fechaInforme);
  return { carpeta: { nombre: carpeta.name, url: 'https://drive.google.com/drive/folders/' + carpeta.id }, hechos: hechos, sinDatos: sinDatos };
}

/* ---------- Tambos y equivalencias ---------- */

/** Tambos activos de la lista, con número, nombre y propietario ("1 - SAN LUIS - PEREZ JUAN"). */
function tambosInforme_(cfg) {
  return (cfg.listas['Tambos'] || []).filter(function (i) { return i.activo; }).map(function (i) {
    var m = i.nombre.match(/^\s*(\d+)\s*-\s*(.+?)\s*(?:-\s*(.+?)\s*)?$/);
    return m ? { numero: String(Number(m[1])), nombre: m[2], propietario: m[3] || '', item: i.nombre } : null;
  }).filter(Boolean);
}

function tambosSinNumero_(cfg) {
  return (cfg.listas['Tambos'] || []).filter(function (i) { return i.activo && !/^\s*\d+\s*-/.test(i.nombre); })
    .map(function (i) { return i.nombre; });
}

/** { '17': '22' }: número que usa Funesil → número del tambo hoy. */
function equivalenciasFunesil_(cfg) {
  var eq = {};
  (cfg.listas[LISTA_EQUIVALENCIAS] || []).filter(function (i) { return i.activo; }).forEach(function (i) {
    var m = i.nombre.match(/^\s*(\d+)\s*=\s*(\d+)\s*$/);
    if (m) eq[String(Number(m[1]))] = String(Number(m[2]));
  });
  return eq;
}

/** Número del tambo de un registro: por el nombre exacto de la lista o por el número del principio ("1 - ..."). */
function numeroDeTambo_(tambos, texto) {
  texto = texto_(texto);
  for (var i = 0; i < tambos.length; i++) if (tambos[i].item === texto) return tambos[i].numero;
  var m = texto.match(/^\s*(\d+)\s*-/);
  return m ? String(Number(m[1])) : '';
}

/** A cada fila del Excel le pone el tambo que le corresponde (aplicando las equivalencias). */
function asignarTambos_(cfg, filas) {
  var tambos = tambosInforme_(cfg), eq = equivalenciasFunesil_(cfg);
  return filas.map(function (f) {
    var num = eq[f.numero] || f.numero;
    var t = tambos.filter(function (x) { return x.numero === num; })[0];
    f.numeroTambo = num;
    f.tambo = t ? t.numero + ' - ' + t.nombre : '';
    f.equivalencia = num !== f.numero;
    return f;
  });
}

/* ---------- Registros de la app ---------- */

/** { numeroTambo: { 'aaaa-mm-dd': fila } } con el último registro (no anulado) de cada tambo por día. */
function porTamboYDia_(cfg, planillaId, desde, hasta, tamboDe) {
  var pl = cfg.planillas.filter(function (x) { return x.id === planillaId; })[0];
  var res = {};
  if (!pl) return res;
  var campos = cfg.campos.filter(function (c) { return c.planilla === planillaId; });
  var tambos = tambosInforme_(cfg);
  leerEntre_(pl.hoja, desde, hasta, pl, campos).forEach(function (f) {
    if (f.estado === 'Anulado') return;
    var num = numeroDeTambo_(tambos, tamboDe(f));
    if (!num) return;
    (res[num] = res[num] || {})[f.clave] = f; // vienen en orden de carga: queda el último
  });
  return res;
}

/* ---------- Funesil ---------- */

/**
 * Lee el Excel (.xlsx) de Funesil: busca la fila de títulos ("Identificador", "GRASA", ...) y
 * devuelve [{ numero, grasa, proteina, lactosa, solidos, congelacion, rcs, ufc, inhibidores, sng, aguado }].
 */
function funesilDesdeExcel_(base64) {
  if (!base64) throw errorUsuario_('Falta el Excel de Funesil.');
  var archivos;
  try {
    archivos = Utilities.unzip(Utilities.newBlob(Utilities.base64Decode(base64), 'application/zip', 'funesil.xlsx'));
  } catch (e) {
    throw errorUsuario_('No se pudo abrir el archivo. Tiene que ser el Excel (.xlsx) que manda Funesil.');
  }
  var xml = {};
  archivos.forEach(function (b) { xml[b.getName()] = b.getDataAsString('UTF-8'); });
  var hojas = Object.keys(xml).filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); }).sort();
  if (!hojas.length) throw errorUsuario_('No se pudo abrir el archivo. Tiene que ser el Excel (.xlsx) que manda Funesil.');
  var filas = celdasXlsx_(xml['xl/sharedStrings.xml'] || '', xml[hojas[0]]);

  var COLUMNAS = [
    ['grasa', /^GRASA/], ['proteina', /PROTEINA/], ['lactosa', /^LACTOSA/], ['solidos', /SOLIDOS TOTALES/],
    ['congelacion', /CONGELACI/], ['rcs', /SOMATICAS/], ['ufc', /MESOFILOS|UFC/], ['inhibidores', /INHIBIDORA/],
    ['sng', /SOLIDOS NO GRASOS/], ['aguado', /AGUADO/]
  ];
  var iTitulos = -1, cols = {};
  filas.forEach(function (f, i) {
    if (iTitulos >= 0 || normalizarTitulo_(f[0]) !== 'IDENTIFICADOR') return;
    iTitulos = i;
    f.forEach(function (t, j) {
      var n = normalizarTitulo_(t);
      COLUMNAS.forEach(function (c) { if (!(c[0] in cols) && c[1].test(n)) cols[c[0]] = j; });
    });
  });
  if (iTitulos < 0) throw errorUsuario_('El Excel no tiene la columna "Identificador": ¿es el de Funesil?');
  var res = [];
  filas.slice(iTitulos + 1).forEach(function (f) {
    var id = texto_(f[0]);
    if (!id) return;
    var r = { numero: numeroFunesil_(id) || id }; // si no se entiende queda como vino: la pantalla avisa que no lleva informe
    COLUMNAS.forEach(function (c) { r[c[0]] = c[0] in cols ? texto_(f[cols[c[0]]]) : ''; });
    if (COLUMNAS.every(function (c) { return !r[c[0]]; })) return; // una nota al pie, sin resultados
    res.push(r);
  });
  if (!res.length) throw errorUsuario_('El Excel de Funesil no tiene resultados de tambos.');
  return res;
}

/** Número de tambo como lo escriba Funesil: "1", "01", "Nº1", "n° 1", "N 1", "Nro. 1", "Tambo Nº 1"… Vacío si no se entiende. */
function numeroFunesil_(v) {
  var m = texto_(v).match(/^(?:tambo\s*)?(?:n(?:ro|[uú]m(?:ero)?)?\s*\.?\s*[º°ªo]?\s*\.?)?\s*[:\-]?\s*(\d+)$/i);
  return m ? String(Number(m[1])) : '';
}

function normalizarTitulo_(v) {
  return texto_(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
}

/** Filas (arrays de texto) de una hoja de un .xlsx, a partir de su XML. */
function celdasXlsx_(sharedXml, hojaXml) {
  var compartidos = [];
  (sharedXml.match(/<si>[\s\S]*?<\/si>/g) || []).forEach(function (si) {
    compartidos.push((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(function (t) { return xmlTexto_(t.replace(/<[^>]+>/g, '')); }).join(''));
  });
  var filas = [];
  var reCelda = /<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, m;
  while ((m = reCelda.exec(hojaXml))) {
    var col = 0;
    for (var k = 0; k < m[1].length; k++) col = col * 26 + (m[1].charCodeAt(k) - 64);
    var fila = Number(m[2]) - 1, tipo = (m[3].match(/t="([^"]+)"/) || [])[1] || '', cuerpo = m[4] || '';
    var v = (cuerpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
    var valor;
    if (tipo === 's') valor = compartidos[Number(v)] || '';
    else if (tipo === 'inlineStr') valor = xmlTexto_(((cuerpo.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1]) || '');
    else valor = v === undefined ? '' : xmlTexto_(v);
    (filas[fila] = filas[fila] || [])[col - 1] = valor;
  }
  for (var i = 0; i < filas.length; i++) filas[i] = filas[i] || [];
  return filas;
}

function xmlTexto_(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** Guarda los resultados en la hoja "Funesil" (si se vuelve a subir el mismo muestreo, se reemplaza). */
function guardarFunesil_(muestreo, filas, ses) {
  var libro = libro_();
  var sh = libro.getSheetByName(HOJA_FUNESIL);
  if (!sh) {
    sh = libro.insertSheet(HOJA_FUNESIL);
    sh.getRange(1, 1, 1, CAB_FUNESIL.length).setValues([CAB_FUNESIL]).setFontWeight('bold').setBackground('#DDF1FB');
    sh.setFrozenRows(1);
  }
  var mc = asegurarColumnas_(sh, CAB_FUNESIL);
  if (sh.getLastRow() >= 2) {
    var fechas = sh.getRange(2, mc.mapa['Fecha de muestreo'] + 1, sh.getLastRow() - 1, 1).getValues();
    var viejas = [];
    fechas.forEach(function (f, i) { if (fechaClave_(f[0]) === muestreo) viejas.push(i + 2); });
    if (viejas.length) borrarFilas_(sh, viejas);
  }
  var ahora = new Date(), quien = ses.nombre || ses.email || '';
  var nuevas = filas.map(function (f) {
    var fila = new Array(mc.ancho);
    for (var j = 0; j < mc.ancho; j++) fila[j] = '';
    var poner = function (col, v) { fila[mc.mapa[col]] = v; };
    poner('ID', generarId_()); poner('Fecha de muestreo', claveADate_(muestreo)); poner('N° Funesil', f.numero);
    poner('Tambo', f.tambo); poner('Grasa', f.grasa); poner('Proteína', f.proteina); poner('Lactosa', f.lactosa);
    poner('Sólidos totales', f.solidos); poner('Punto de congelación', f.congelacion); poner('RCS (x1000/ml)', f.rcs);
    poner('UFC (x1000/ml)', f.ufc); poner('Inhibidores', f.inhibidores); poner('SNG', f.sng); poner('Aguado', f.aguado);
    poner('Cargado por', quien); poner('Cargado el', ahora);
    return fila;
  });
  if (nuevas.length) sh.getRange(sh.getLastRow() + 1, 1, nuevas.length, mc.ancho).setValues(nuevas);
}

/** { numeroTambo: resultado } con el muestreo más reciente entre las dos fechas. */
function funesilPorTambo_(desde, hasta) {
  var sh = libro_().getSheetByName(HOJA_FUNESIL);
  var res = {};
  if (!sh || sh.getLastRow() < 2) return res;
  var mc = mapaColumnas_(sh);
  var datos = sh.getRange(2, 1, sh.getLastRow() - 1, mc.ancho).getValues();
  var leer = function (f, col) { return col in mc.mapa ? f[mc.mapa[col]] : ''; };
  datos.forEach(function (f) {
    var k = fechaClave_(leer(f, 'Fecha de muestreo'));
    var m = texto_(leer(f, 'Tambo')).match(/^\s*(\d+)\s*-/);
    if (!k || k < desde || k > hasta || !m) return;
    var num = String(Number(m[1]));
    if (res[num] && res[num].fecha > k) return;
    res[num] = {
      fecha: k, grasa: leer(f, 'Grasa'), prot: leer(f, 'Proteína'), sng: leer(f, 'SNG'), aguado: leer(f, 'Aguado'),
      inhibidores: texto_(leer(f, 'Inhibidores')).toLowerCase(), rcs: leer(f, 'RCS (x1000/ml)'), ufc: leer(f, 'UFC (x1000/ml)')
    };
  });
  return res;
}

/* ---------- Carpeta y PDF ---------- */

/** Carpeta "Planillas Nonna Pía - Informes a tamberos/aaaa-mm-dd". */
function carpetaInformes_(fecha) { return subcarpeta_('CARPETA_INFORMES_TAMBEROS', 'Informes a tamberos', fecha); }

/** Carpeta "Planillas Nonna Pía - <nombre>/<sub>"; las crea si faltan. Se recuerda por su id: se puede mover a otra carpeta del Drive. */
function subcarpeta_(propiedad, nombre, sub) {
  var props = PropertiesService.getScriptProperties();
  var raiz = null;
  var id = props.getProperty(propiedad);
  if (id) {
    try {
      raiz = Drive.Files.get(id, { fields: 'id,name,trashed' });
      if (raiz.trashed) raiz = null;
    } catch (e) { raiz = null; }
  }
  if (!raiz) {
    raiz = Drive.Files.create({ name: AJUSTES.APP_NOMBRE + ' - ' + nombre, mimeType: TIPO_CARPETA }, null, { fields: 'id,name' });
    props.setProperty(propiedad, raiz.id);
  }
  var hay = driveBuscar_(sub, raiz.id, TIPO_CARPETA);
  return hay[0] || Drive.Files.create({ name: sub, mimeType: TIPO_CARPETA, parents: [raiz.id] }, null, { fields: 'id,name' });
}

function sumarDias_(clave, n) {
  var d = claveADate_(clave);
  d.setDate(d.getDate() + n);
  return Utilities.formatDate(d, zona_(), 'yyyy-MM-dd');
}

/** Número con 2 decimales y punto (como el informe en papel); vacío si no hay dato. */
function dosDecimales_(v) {
  var s = texto_(v).replace(',', '.');
  if (s === '' || isNaN(Number(s))) return texto_(v);
  return Number(s).toFixed(2);
}

function aguadoTexto_(v) {
  var s = texto_(v).replace(',', '.');
  if (s === '' || isNaN(Number(s))) return texto_(v);
  return Number(s).toFixed(2).replace('.', ',') + '%';
}

var COLOR_LACTO_ = { '1': '#C6EFCE', '2': '#FFEB9C', '3': '#FFC7CE' };

var ESTILO_INFORME_ =
  'body{font-family:Arial,sans-serif;font-size:10px;color:#1C1C1B;margin:0}' +
  'table{border-collapse:collapse;width:100%}' +
  '.cab td{padding:6px 8px;font-size:12px}.cab .et{font-weight:bold;text-align:right;width:120px}' +
  '.marco{border:2px solid #1C1C1B}' +
  '.titulo{background:#FCEBC0;text-align:center;font-weight:bold;font-size:13px;padding:12px;border:2px solid #1C1C1B;border-top:0;' +
  'font-family:"Times New Roman",serif}' +
  '.datos{margin-top:14px}.datos th{background:#DCE3EC;border:1px solid #888;padding:5px 3px;font-size:10px}' +
  '.datos td{border:1px solid #888;padding:4px 3px;text-align:center;font-size:11px}' +
  '.gris{background:#A6A6A6}.sep td{background:#BFBFBF;height:10px}.fun td{text-align:left}' +
  '.ref{margin-top:14px;font-size:9.5px;line-height:1.5;padding-left:120px}';

function informeTamboHtml_(t, fechaInforme, dias, fun, logo) {
  var celdas = function (arr) { return arr.map(function (x) { return '<td>' + escHtml_(x) + '</td>'; }).join(''); };
  var filas = dias.map(function (d) {
    var color = COLOR_LACTO_[d.lacto.charAt(0)] || '';
    return '<tr><td style="border:0"></td><td>' + escHtml_(fechaCortaTexto_(d.fecha)) + '</td>' +
      '<td style="' + (color ? 'background:' + color : '') + '">' + escHtml_(d.lacto) + '</td>' +
      celdas([dosDecimales_(d.grasa), dosDecimales_(d.prot), dosDecimales_(d.sng), aguadoTexto_(d.aguado), d.inhibidores]) +
      '<td class="gris"></td><td class="gris"></td></tr>';
  }).join('');
  var filaFun = fun
    ? '<tr class="fun"><td><b>FUNESIL</b></td><td>' + escHtml_(fechaCortaTexto_(fun.fecha)) + '</td><td>...</td>' +
      celdas([dosDecimales_(fun.grasa), dosDecimales_(fun.prot), dosDecimales_(fun.sng), aguadoTexto_(fun.aguado), fun.inhibidores, texto_(fun.rcs), texto_(fun.ufc)]) + '</tr>'
    : '<tr class="fun"><td><b>FUNESIL</b></td><td colspan="9">Sin resultados de Funesil para este período.</td></tr>';
  return '<html><head><meta charset="utf-8"><style>' + ESTILO_INFORME_ + '</style></head><body>' +
    '<table class="cab marco"><tr>' +
    '<td class="et">Tambo Nº:</td><td><b>' + escHtml_(t.numero) + '</b></td>' +
    '<td class="et">Propietario:</td><td>' + escHtml_(t.propietario) + '</td>' +
    '<td rowspan="2" style="width:120px;text-align:center">' + (logo ? '<img src="' + logo + '" style="width:105px">' : '<b>Nonna Pía</b>') + '</td></tr>' +
    '<tr><td class="et">Nombre del tambo:</td><td>' + escHtml_(t.nombre) + '</td>' +
    '<td class="et">Fecha:</td><td>' + escHtml_(fechaCortaTexto_(fechaInforme)) + '</td></tr></table>' +
    '<div class="titulo">INFORME SEMANAL DE LA CALIDAD DE LECHE REMITIDA</div>' +
    '<table class="datos"><tr><th style="background:none;border:0;width:60px"></th><th>Fecha</th><th>Prueba de lactofermentación /higiene</th>' +
    '<th>Grasa (%)</th><th>Proteínas (%)</th><th>SNG</th><th>% Aguado</th><th>Inhibidores +/-</th><th>RCS 10<sup>3</sup>/ml</th><th>UFC 10<sup>3</sup>/ml</th></tr>' +
    (filas || '<tr><td style="border:0"></td><td colspan="9">Sin análisis del Ekomilk en el período.</td></tr>') +
    '<tr class="sep"><td colspan="10"></td></tr>' + filaFun + '</table>' +
    '<div class="ref">%: gramos/100 ml<br>SNG: Sólidos no grasos (Proteínas, lactosa, sales)<br>Inhibidores: Antibióticos<br>' +
    'UFC: Recuento de bacterias mesófilas &lt;= 100.000/ ml<br>Células somáticas &lt;= 250.000 /ml<br>' +
    'Prueba de fermentación:<br>*1-B: Buena<br>*2-R: Regular<br>*3-M: Mala</div>' +
    '</body></html>';
}
