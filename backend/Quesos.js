/**
 * QUESOS: cada tipo de queso con su RNPA y sus subgrupos, cargados en un solo lugar (Administración → Quesos).
 * Los tipos son los ítems de la lista de quesos (hoja Listas); el RNPA y los subgrupos van en la hoja "Config_Quesos":
 * una fila sin subgrupo (el RNPA del queso) y una por subgrupo (con RNPA solo si tiene uno propio).
 * En las planillas: el subgrupo es una lista con los del queso elegido, y el RNPA ("Viene de" = quesos.rnpa) se completa solo.
 */

var HOJA_QUESOS = 'Config_Quesos';
var CAB_QUESOS = ['ID queso', 'Queso', 'Subgrupo', 'RNPA', 'Orden'];
var LISTA_SUBGRUPOS = 'Subgrupos de queso'; // no está en la hoja Listas: se arma sola con los subgrupos cargados
var VIENE_RNPA = 'quesos.rnpa';
// Planillas con tipo de queso: el campo donde se elige.
var QUESO_EN = { R008: 'tipo_queso', R010: 'queso', R011: 'tipo_queso', R012: 'tipo_queso', R013: 'producto' };

function igualTexto_(a, b) { return texto_(a).toLowerCase() === texto_(b).toLowerCase(); }

/** La lista de la que salen los tipos de queso (la que usa la planilla de Tinas). */
function listaDeQuesos_(campos) {
  var c = campos.filter(function (x) { return x.planilla === PLANILLA_RELOJ && x.id === CAMPO_QUESO_RELOJ; })[0];
  return c && c.tipo === 'lista' && c.lista ? c.lista : 'Tipos de queso';
}

/** [{ id, nombre, activo, rnpa, subgrupos: [{ nombre, rnpa }] }], en el orden de la lista. */
function leerQuesos_(listas, campos) {
  var datos = {};
  if (libro_().getSheetByName(HOJA_QUESOS)) {
    leerTabla_(HOJA_QUESOS).forEach(function (f) {
      var id = texto_(f['ID queso']), d = datos[id] = datos[id] || { rnpa: '', subgrupos: [] };
      if (texto_(f['Subgrupo'])) d.subgrupos.push({ nombre: texto_(f['Subgrupo']), rnpa: texto_(f['RNPA']) });
      else d.rnpa = texto_(f['RNPA']);
    });
  }
  return (listas[listaDeQuesos_(campos)] || []).map(function (i) {
    var d = datos[i.id] || { rnpa: '', subgrupos: [] };
    return { id: i.id, nombre: i.nombre, activo: i.activo, rnpa: d.rnpa, subgrupos: d.subgrupos };
  });
}

/** Los subgrupos de todos los quesos activos, como una lista más. */
function listaSubgrupos_(quesos) {
  var vistos = {}, r = [];
  quesos.forEach(function (q) {
    if (!q.activo) return;
    q.subgrupos.forEach(function (s) {
      var k = s.nombre.toLowerCase();
      if (!vistos[k]) { vistos[k] = true; r.push({ id: 'SUB' + (r.length + 1), nombre: s.nombre, activo: true, orden: r.length + 1 }); }
    });
  });
  return r;
}

/** Los campos de una planilla que tienen que ver con el queso; null si no usa subgrupo ni RNPA automático. */
function camposQueso_(cfg, campos) {
  var lista = listaDeQuesos_(cfg.campos);
  var r = {
    queso: campos.filter(function (c) { return c.tipo === 'lista' && c.lista === lista; })[0],
    subgrupo: campos.filter(function (c) { return c.tipo === 'lista' && c.lista === LISTA_SUBGRUPOS; })[0],
    rnpa: campos.filter(function (c) { return c.vieneDe === VIENE_RNPA; })[0]
  };
  return r.queso && (r.subgrupo || r.rnpa) ? r : null;
}

/** Para la pantalla: en qué campo se elige el queso y los quesos con sus subgrupos y RNPA. */
function quesosParaCliente_(cfg, campos) {
  var q = camposQueso_(cfg, campos);
  if (!q) return null;
  return { campo: q.queso.id, tipos: cfg.quesos.filter(function (x) { return x.activo; }).map(function (x) {
    // con el subgrupo oculto, a la pantalla no le llega ninguno
    return cfg.subgrupoOculto ? { id: x.id, nombre: x.nombre, activo: true, rnpa: rnpaSinSubgrupo_(x), subgrupos: [], despues: dependeDelSubgrupo_(x) } : x;
  }) };
}

/** ¿El RNPA de este queso cambia según el subgrupo? */
function dependeDelSubgrupo_(queso) {
  return queso.subgrupos.some(function (s) { return s.rnpa && s.rnpa !== queso.rnpa; });
}

/** El RNPA cuando todavía no se sabe el subgrupo: vacío si depende de él (mejor sin completar que equivocado). */
function rnpaSinSubgrupo_(queso) { return dependeDelSubgrupo_(queso) ? '' : queso.rnpa; }

/* ---------- Subgrupo oculto (es un dato interno) ---------- */

function subgrupoOculto_() { return PropertiesService.getScriptProperties().getProperty('SUBGRUPO_OCULTO') === 'SI'; }

/** Los campos sin el subgrupo del queso, si hay que ocultarlo. */
function sinSubgrupo_(campos, ocultar) {
  return ocultar ? campos.filter(function (c) { return !(c.tipo === 'lista' && c.lista === LISTA_SUBGRUPOS); }) : campos;
}

/** Oculta o vuelve a mostrar el subgrupo en las pantallas de carga. Lo guardado no se toca. */
function accAdminOcultarSubgrupo_(p) {
  PropertiesService.getScriptProperties().setProperty('SUBGRUPO_OCULTO', p.ocultar ? 'SI' : 'NO');
  borrarCache_();
  return accAdminConfig_();
}

/**
 * Controla el subgrupo y completa el RNPA de una fila. Si el queso no cambió, un registro viejo queda como estaba:
 * no se le exige subgrupo ni se le cambia el RNPA que ya tenía. editable: si está vacío, se puede completar.
 * crudo: lo que mandó la pantalla. Si no trae el subgrupo (estaba oculto), se conserva el guardado o queda para completar después.
 */
function completarQueso_(cfg, campos, limpio, anteriores, editable, nombreFila, crudo) {
  var c = camposQueso_(cfg, campos);
  if (!c) return;
  var igual = function (campo) { return !!anteriores && igualTexto_(anteriores[campo.id], limpio[campo.id]); };
  var mismo = igual(c.queso);
  var queso = cfg.quesos.filter(function (q) { return q.activo && igualTexto_(q.nombre, limpio[c.queso.id]); })[0];
  var sub = null;
  if (c.subgrupo) {
    var noVino = !!crudo && !(c.subgrupo.id in crudo);
    if (noVino) limpio[c.subgrupo.id] = mismo ? anteriores[c.subgrupo.id] : '';
    var elegido = texto_(limpio[c.subgrupo.id]);
    sub = queso && queso.subgrupos.filter(function (s) { return igualTexto_(s.nombre, elegido); })[0];
    mismo = mismo && igual(c.subgrupo);
    if (!mismo) {
      if (!queso || !queso.subgrupos.length) limpio[c.subgrupo.id] = '';
      else if (noVino) limpio[c.subgrupo.id] = '';
      else if (!elegido) throw errorUsuario_(nombreFila + ': falta "' + c.subgrupo.etiqueta + '" de ' + queso.nombre);
      else if (!sub) throw errorUsuario_(nombreFila + ': "' + elegido + '" no es un subgrupo de ' + queso.nombre);
    }
  }
  if (!c.rnpa) return;
  var antes = anteriores ? anteriores[c.rnpa.id] : '';
  limpio[c.rnpa.id] = mismo && (texto_(antes) !== '' || !editable) ? antes : (sub ? sub.rnpa || queso.rnpa : queso ? rnpaSinSubgrupo_(queso) : '');
}

/* ---------- Administración ---------- */

/** Lo que muestra la pestaña Quesos. enUso: planillas que ya tienen el subgrupo. */
function quesosParaAdmin_(cfg) {
  var enUso = cfg.planillas.filter(function (pl) {
    return cfg.campos.some(function (c) { return c.planilla === pl.id && c.activo && c.lista === LISTA_SUBGRUPOS; });
  });
  return { lista: listaDeQuesos_(cfg.campos), tipos: cfg.quesos, oculto: cfg.subgrupoOculto, enUso: enUso.map(function (pl) { return pl.nombre; }) };
}

/** Guarda un queso con su RNPA y sus subgrupos (p.id vacío = nuevo). */
function accAdminGuardarQueso_(p) {
  borrarCache_();
  var cfg = config_(), lista = listaDeQuesos_(cfg.campos), vistos = {};
  var rnpa = function (v, de) {
    v = texto_(v).replace(/\s+/g, ' ');
    if (v.length > 40) throw errorUsuario_('El RNPA de "' + de + '" es muy largo.');
    return v;
  };
  var nombre = texto_(p.nombre).replace(/\s+/g, ' '), propio = rnpa(p.rnpa, nombre);
  var subgrupos = (Array.isArray(p.subgrupos) ? p.subgrupos : []).map(function (s) {
    var n = texto_(s.nombre).replace(/\s+/g, ' ');
    if (!n && texto_(s.rnpa)) throw errorUsuario_('Hay un RNPA sin el nombre del subgrupo.');
    if (n.indexOf(',') >= 0) throw errorUsuario_('El nombre del subgrupo no puede tener comas.');
    if (n.length > 60) throw errorUsuario_('El nombre "' + n + '" es muy largo.');
    if (n && vistos[n.toLowerCase()]) throw errorUsuario_('El subgrupo "' + n + '" está repetido.');
    vistos[n.toLowerCase()] = true;
    return { nombre: n, rnpa: rnpa(s.rnpa, n) };
  }).filter(function (s) { return s.nombre; });

  accAdminGuardarItemLista_({ lista: lista, id: p.id, nombre: nombre }); // también controla el nombre y lo corrige en el reloj de tina
  var item = config_().listas[lista].filter(function (i) { return p.id ? i.id === String(p.id) : i.activo && igualTexto_(i.nombre, nombre); })[0];
  var filas = libro_().getSheetByName(HOJA_QUESOS) ? leerTabla_(HOJA_QUESOS).filter(function (f) { return texto_(f['ID queso']) !== item.id; })
    .map(function (f) { return CAB_QUESOS.map(function (k) { return texto_(f[k]); }); }) : [];
  filas.push([item.id, nombre, '', propio, '0']);
  subgrupos.forEach(function (s, i) { filas.push([item.id, nombre, s.nombre, s.rnpa, String(i + 1)]); });
  escribirQuesos_(filas);
  borrarCache_();
  return accAdminConfig_();
}

function escribirQuesos_(filas) {
  var sh = libro_().getSheetByName(HOJA_QUESOS) || libro_().insertSheet(HOJA_QUESOS);
  filas.unshift(CAB_QUESOS);
  while (filas.length < sh.getLastRow()) filas.push(CAB_QUESOS.map(function () { return ''; }));
  sh.getRange(1, 1, filas.length, CAB_QUESOS.length).setNumberFormat('@').setValues(filas);
  sh.getRange(1, 1, 1, CAB_QUESOS.length).setFontWeight('bold');
}

/**
 * Pone los quesos en las planillas: el tipo se elige de la lista (no se escribe), al lado va el subgrupo y el RNPA se completa solo.
 * Se puede repetir sin problema. No toca lo que ya está cargado.
 */
function accAdminUsarQuesos_() {
  borrarCache_();
  var cfg = config_(), lista = listaDeQuesos_(cfg.campos);
  if (!cfg.quesos.some(function (q) { return q.activo; })) throw errorUsuario_('Cargá primero los quesos.');
  var sh = hoja_(HOJAS.CAMPOS), mc = asegurarColumnas_(sh, CABECERAS[HOJAS.CAMPOS]);
  Object.keys(QUESO_EN).forEach(function (planilla) {
    var campos = leerTabla_(HOJAS.CAMPOS).filter(function (f) { return texto_(f['ID planilla']) === planilla; }).sort(function (a, b) {
      return (Number(a['Orden']) || 999) - (Number(b['Orden']) || 999);
    });
    var de = function (id) { return campos.filter(function (f) { return texto_(f['ID campo']) === id; })[0]; };
    var queso = de(QUESO_EN[planilla]), rnpa = de('rnpa');
    if (!queso || !esSi_(queso['Activo'])) return;
    escribirCampos_(sh, mc, queso._fila, { 'Tipo': 'lista', 'Lista o valores': lista, 'Varios': 'NO' });
    if (rnpa) escribirCampos_(sh, mc, rnpa._fila, { 'Tipo': 'texto', 'Viene de': VIENE_RNPA, 'Obligatorio': 'NO', 'Mostrar si': '' });
    var sub = campos.filter(function (f) { return texto_(f['Lista o valores']) === LISTA_SUBGRUPOS; })[0];
    if (sub) { escribirCampos_(sh, mc, sub._fila, { 'Activo': 'SÍ' }); return; }
    var ids = campos.map(function (f) { return texto_(f['ID campo']); });
    var ocupado = campos.some(function (f) { return igualTexto_(f['Etiqueta'], 'Subgrupo'); });
    var id = idUnico_('subgrupo', ids);
    agregarFila_(sh, mc, {
      'ID planilla': planilla, 'ID campo': id, 'Etiqueta': ocupado ? 'Subgrupo de queso' : 'Subgrupo', 'Tipo': 'lista', 'Lista o valores': LISTA_SUBGRUPOS,
      'Obligatorio': 'NO', 'Nivel': 'Fila', 'Activo': 'SÍ', 'Orden': 900, 'Suma total': 'NO', 'Firma posterior': 'NO'
    });
    ids.splice(ids.indexOf(QUESO_EN[planilla]) + 1, 0, id);
    ordenarFilas_(HOJAS.CAMPOS, ids, function (f) { return texto_(f['ID planilla']) === planilla ? texto_(f['ID campo']) : null; });
  });
  borrarCache_();
  return accAdminListaSeEscribe_({ lista: lista, seEscribe: false });
}
