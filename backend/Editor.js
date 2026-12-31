/**
 * Editor de planillas y listas (solo administradores con su propio Gmail; lo controla despachar_).
 * Nunca se borra nada: planillas, campos e ítems de listas se dan de baja y los registros viejos se conservan.
 */

var TIPOS_CAMPO = [
  { id: 'texto', nombre: 'Texto corto' },
  { id: 'texto_largo', nombre: 'Texto largo' },
  { id: 'numero', nombre: 'Número' },
  { id: 'fecha', nombre: 'Fecha' },
  { id: 'hora', nombre: 'Hora' },
  { id: 'lista', nombre: 'Lista de opciones' },
  { id: 'si_no', nombre: 'Sí / No' },
  { id: 'cumple', nombre: 'Cumple / No cumple' },
  { id: 'neg_pos', nombre: 'Negativo / Positivo' },
  { id: 'foto', nombre: 'Foto' }
];

var NOMBRES_FORMA = { por_item: 'Una fila por ítem de una lista', filas: 'Registros libres', control: 'Lista de control del día (un registro por día)' };

/* ---------- Leer todo para el editor ---------- */

/** Listas que la app busca por su nombre: no se pueden renombrar. */
function listaFija_(nombre) {
  return ['Responsables', 'Empleados', 'Tambos', 'Productos', LISTA_KILOS, LISTA_EQUIVALENCIAS, LISTA_CERRADAS].indexOf(nombre) >= 0;
}

/**
 * Cambio de v50 en Pasteurización, una sola vez y sola (la llama config_): la válvula y la fosfatasa se pueden completar
 * en la misma fila, al menos una de las dos. "Control" se da de baja. No borra columnas ni datos.
 */
function cambiosPasteurizador_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('CAMBIO_PASTEURIZADOR_V50')) return;
  var de = {};
  leerTabla_(HOJAS.CAMPOS).forEach(function (f) { if (texto_(f['ID planilla']) === 'R006') de[texto_(f['ID campo'])] = f; });
  if (!de.control || !de.funciona || !de.fosfatasa) return;
  var sh = hoja_(HOJAS.CAMPOS), mc = asegurarColumnas_(sh, CABECERAS[HOJAS.CAMPOS]);
  // primero las dos columnas y al final "Control": así nunca queda una columna que dependa de algo dado de baja
  ['funciona', 'fosfatasa'].forEach(function (id) { escribirCampos_(sh, mc, de[id]._fila, { 'Obligatorio': 'Uno de: control', 'Mostrar si': '' }); });
  escribirCampos_(sh, mc, de.control._fila, { 'Activo': 'NO' });
  props.setProperty('CAMBIO_PASTEURIZADOR_V50', 'hecho');
}

function accAdminConfig_() {
  borrarCache_();
  var cfg = config_();
  // también las listas que ya usa algún campo pero todavía están vacías
  cfg.campos.forEach(function (c) {
    if (c.tipo === 'lista' && c.lista && c.lista.indexOf(',') < 0 && !cfg.listas[c.lista]) cfg.listas[c.lista] = [];
  });
  if (!cfg.listas[LISTA_CAUSAS]) cfg.listas[LISTA_CAUSAS] = []; // para poder cargarla desde Listas
  var crudo = function (hoja) {
    return leerTabla_(hoja).map(function (o) {
      var r = {};
      Object.keys(o).forEach(function (k) { if (k !== '_fila') r[k] = texto_(o[k]); });
      return r;
    });
  };
  return {
    planillas: crudo(HOJAS.PLANILLAS).filter(function (p) { return p['ID']; }),
    campos: crudo(HOJAS.CAMPOS).filter(function (c) { return c['ID planilla'] && c['ID campo']; }),
    listas: Object.keys(cfg.listas).filter(function (n) { return n !== LISTA_CERRADAS; }).sort(function (a, b) { return a.localeCompare(b, 'es'); })
      .map(function (n) { return { nombre: n, items: cfg.listas[n], fija: listaFija_(n), seEscribe: !listaCerrada_(cfg, n), siempreCerrada: LISTAS_SOLO_ELEGIR.indexOf(n) >= 0,
        usadaEn: quienUsaLista_(cfg, n), enQuesos: n === LISTA_SUBGRUPOS || n === listaDeQuesos_(cfg.campos) }; }), // esas dos se cargan en la pestaña Quesos
    quesos: quesosParaAdmin_(cfg),
    sectores: sectoresConocidos_(),
    reloj: cfg.reloj, planillaReloj: PLANILLA_RELOJ, quesosReloj: quesosReloj_(cfg),
    tipos: TIPOS_CAMPO,
    formas: FORMAS.map(function (f) { return { id: f, nombre: NOMBRES_FORMA[f] || f }; })
  };
}

/** Sectores de la planta: los de siempre (en orden de proceso) y cualquier otro usado en planillas, tablets o personas. */
function sectoresConocidos_() {
  var lista = SECTORES_BASE.slice();
  var agregar = function (s) {
    s = texto_(s);
    if (s && s.toLowerCase() !== 'todos' && !lista.some(function (x) { return x.toLowerCase() === s.toLowerCase(); })) lista.push(s);
  };
  config_().planillas.forEach(function (p) { agregar(p.sector); });
  dispositivos_().forEach(function (d) { agregar(d.sector); });
  usuarios_().forEach(function (u) { u.sectores.forEach(agregar); });
  return lista;
}

/* ---------- Planillas ---------- */

function accAdminGuardarPlanilla_(p) {
  var sh = hoja_(HOJAS.PLANILLAS);
  var mc = asegurarColumnas_(sh, CABECERAS[HOJAS.PLANILLAS]);
  var filas = leerTabla_(HOJAS.PLANILLAS);
  var codigo = texto_(p.codigo), nombre = texto_(p.nombre).replace(/\s+/g, ' ');
  var sector = texto_(p.sector).replace(/\s+/g, ' ');
  if (!codigo) throw errorUsuario_('Escribí el código de la planilla (ej. R-PA-PR-013).');
  if (nombre.length < 3) throw errorUsuario_('Escribí el nombre de la planilla.');
  if (!sector) throw errorUsuario_('Elegí o escribí el sector.');
  var actual = p.id ? filas.filter(function (f) { return texto_(f['ID']) === String(p.id); })[0] : null;
  if (p.id && !actual) throw errorUsuario_('No se encontró esa planilla.');
  // Las planillas de un mismo grupo (ej. las pestañas de un POES) comparten el código.
  var grupo = actual ? texto_(actual['Grupo']) : '';
  var repetida = filas.filter(function (f) {
    return texto_(f['Código']).toLowerCase() === codigo.toLowerCase() && (!actual || f._fila !== actual._fila) &&
      !(grupo && texto_(f['Grupo']) === grupo);
  })[0];
  if (repetida) throw errorUsuario_('Ya hay una planilla con el código ' + codigo + '.');

  var forma = actual ? texto_(actual['Forma']) : texto_(p.forma);
  if (FORMAS.indexOf(forma) < 0) throw errorUsuario_('Elegí la forma de la planilla.');
  var listaBase = texto_(p.listaBase);
  if (forma === 'por_item') {
    if (!config_().listas[listaBase]) throw errorUsuario_('Elegí la lista que da una fila por ítem (ej. Tambos).');
  } else listaBase = '';

  var datos = {
    'Código': codigo, 'Nombre': nombre, 'Sector': sector, 'Lista base': listaBase,
    'Etiqueta ítem': texto_(p.etiquetaItem) || (forma === 'por_item' ? 'Ítem' : ''),
    'Revisión': texto_(p.revision), 'FR': texto_(p.fr), 'FV': texto_(p.fv),
    'Elaboró': texto_(p.elaboro), 'Revisó': texto_(p.reviso), 'Aprobó': texto_(p.aprobo)
  };
  if (p.completaDespues !== undefined) {
    if (p.completaDespues && actual && !sigueAbierta_(config_(), { id: texto_(actual['ID']), completaDespues: forma === 'filas', vista: texto_(actual['Vista']) })) {
      throw errorUsuario_('Cargar en los días siguientes solo se puede en planillas de registros sueltos, sin datos del día ni listas aparte.');
    }
    datos['Completar después'] = p.completaDespues && forma === 'filas' ? 'SÍ' : 'NO';
  }
  if (actual) {
    if (forma === 'por_item' && datos['Etiqueta ítem'] !== texto_(actual['Etiqueta ítem'])) {
      renombrarColumna_(texto_(actual['Hoja de registros']), texto_(actual['Etiqueta ítem']), datos['Etiqueta ítem']);
    }
    escribirCampos_(sh, mc, actual._fila, datos);
    // El encabezado del papel (código, revisión, fechas y firmas) y el sector son los mismos para todas las pestañas del grupo.
    if (grupo) {
      var comun = {};
      ['Código', 'Sector', 'Revisión', 'FR', 'FV', 'Elaboró', 'Revisó', 'Aprobó'].forEach(function (k) { comun[k] = datos[k]; });
      filas.forEach(function (f) {
        if (f._fila !== actual._fila && texto_(f['Grupo']) === grupo) escribirCampos_(sh, mc, f._fila, comun);
      });
    }
  } else {
    var id = idUnico_(slug_(codigo).toUpperCase() || 'P', filas.map(function (f) { return texto_(f['ID']); }));
    datos['ID'] = id;
    datos['Forma'] = forma;
    datos['Hoja de registros'] = nombreHojaNueva_(id + '_' + slug_(nombre).slice(0, 24));
    datos['Estado'] = 'Activa';
    datos['Orden'] = filas.reduce(function (m, f) { return Math.max(m, Number(f['Orden']) || 0); }, 0) + 1;
    agregarFila_(sh, mc, datos);
  }
  borrarCache_();
  return accAdminConfig_();
}

function accAdminActivarPlanilla_(p) {
  var fila = leerTabla_(HOJAS.PLANILLAS).filter(function (f) { return texto_(f['ID']) === String(p.id); })[0];
  if (!fila) throw errorUsuario_('No se encontró esa planilla.');
  var sh = hoja_(HOJAS.PLANILLAS);
  escribirCampos_(sh, mapaColumnas_(sh), fila._fila, { 'Estado': p.activo ? 'Activa' : 'Baja' });
  borrarCache_();
  return accAdminConfig_();
}

function accAdminOrdenarPlanillas_(p) {
  ordenarFilas_(HOJAS.PLANILLAS, p.ids, function (f) { return texto_(f['ID']); });
  return accAdminConfig_();
}

/* ---------- Campos ---------- */

function accAdminGuardarCampo_(p) {
  var cfg = config_();
  var pl = cfg.planillas.filter(function (x) { return x.id === String(p.planilla); })[0];
  if (!pl) throw errorUsuario_('No se encontró esa planilla.');
  var sh = hoja_(HOJAS.CAMPOS);
  var mc = asegurarColumnas_(sh, CABECERAS[HOJAS.CAMPOS]);
  var todas = leerTabla_(HOJAS.CAMPOS);
  var deLaPlanilla = todas.filter(function (f) { return texto_(f['ID planilla']) === pl.id; });
  var actual = p.id ? deLaPlanilla.filter(function (f) { return texto_(f['ID campo']) === String(p.id); })[0] : null;
  if (p.id && !actual) throw errorUsuario_('No se encontró ese campo.');
  if (actual && esEtapaReloj_(cfg, pl.id, String(p.id))) { // los tiempos de una etapa están en un solo lugar: el reloj
    if (texto_(p.tipo) !== 'hora') throw errorUsuario_('Es una etapa del reloj: tiene que ser una hora. Para sacarla, andá a Reloj de tina.');
    p.horaBoton = true; p.min = ''; p.max = ''; p.medirDesde = ''; p.avisaRango = false;
  }

  var etiqueta = texto_(p.etiqueta).replace(/\s+/g, ' ');
  if (!etiqueta) throw errorUsuario_('Escribí el nombre del campo (como figura en la planilla de papel).');
  if (etiqueta.length > 80) throw errorUsuario_('El nombre del campo es muy largo.');
  var reservados = ['id', 'fecha'].concat(COLS_AUDITORIA.map(function (x) { return x.toLowerCase(); }));
  if (pl.forma === 'por_item') reservados.push(pl.etiquetaItem.toLowerCase());
  if (reservados.indexOf(etiqueta.toLowerCase()) >= 0) throw errorUsuario_('"' + etiqueta + '" es un nombre reservado de la app. Elegí otro.');
  var repetido = deLaPlanilla.filter(function (f) {
    return texto_(f['Etiqueta']).toLowerCase() === etiqueta.toLowerCase() && (!actual || f._fila !== actual._fila);
  })[0];
  if (repetido) throw errorUsuario_('Esta planilla ya tiene un campo llamado "' + etiqueta + '".');

  var tipo = texto_(p.tipo);
  if (!TIPOS_CAMPO.some(function (t) { return t.id === tipo; })) throw errorUsuario_('Elegí el tipo de campo.');
  var lista = tipo === 'lista' ? texto_(p.lista) : '';
  if (tipo === 'lista' && !lista) throw errorUsuario_('Elegí la lista o escribí las opciones separadas por coma.');
  if (tipo === 'lista' && !cfg.listas[lista] && lista.indexOf(',') < 0 && !(actual && texto_(actual['Lista o valores']) === lista)) {
    throw errorUsuario_('"' + lista + '" no es una lista. Elegí una lista o escribí al menos dos opciones separadas por coma.');
  }

  var obligatorio = texto_(p.obligatorio);
  if (/^s[ií]$/i.test(obligatorio)) obligatorio = 'SÍ';
  else if (!obligatorio || /^no$/i.test(obligatorio)) obligatorio = 'NO';
  else if (!grupoObligatorio_(obligatorio)) throw errorUsuario_('En "Obligatorio" poné SÍ, NO o "Uno de: <nombre del grupo>".');

  var numeros = {};
  [['min', 'Mínimo'], ['max', 'Máximo'], ['decimales', 'Decimales']].forEach(function (par) {
    var v = texto_(p[par[0]]);
    if (v !== '' && numeroONull_(v) === null) throw errorUsuario_('"' + par[1] + '" tiene que ser un número.');
    numeros[par[1]] = v === '' ? '' : String(numeroONull_(v)).replace('.', ',');
  });

  var mostrarSi = texto_(p.mostrarSi);
  if (mostrarSi) {
    var cond = condicion_(mostrarSi);
    var otro = cond && deLaPlanilla.filter(function (f) { return texto_(f['ID campo']) === cond.campo; })[0];
    if (!otro) throw errorUsuario_('"Mostrar si" tiene que ser "<ID de otro campo> = <valor>", por ejemplo "liofilizado = Sí".');
    if (actual && cond.campo === texto_(actual['ID campo'])) throw errorUsuario_('Un campo no puede depender de sí mismo.');
  }

  var NOMBRE_NIVEL = { fila: 'Fila', encabezado: 'Encabezado', detalle: 'Detalle', lista: 'Lista' };
  var nivel = NOMBRE_NIVEL[nivelCampo_(actual ? actual['Nivel'] : p.nivel)];
  if (tipo === 'foto' && nivel !== 'Fila') throw errorUsuario_('Una foto solo puede ir en cada fila.');
  var datos = {
    'Etiqueta': etiqueta, 'Tipo': tipo, 'Lista o valores': lista, 'Obligatorio': obligatorio,
    'Suma total': p.suma && tipo === 'numero' ? 'SÍ' : 'NO',
    'Mínimo': numeros['Mínimo'], 'Máximo': numeros['Máximo'], 'Decimales': numeros['Decimales'],
    'Alerta si': texto_(p.alertaSi), 'Valor inicial': p.valorInicial === 'operador' ? 'operador' : (actual && texto_(actual['Valor inicial']) === 'hoy' ? 'hoy' : ''),
    'Mostrar si': mostrarSi, 'Firma posterior': p.firmaPosterior ? 'SÍ' : 'NO',
    'Sección': texto_(p.seccion).replace(/\s+/g, ' ').slice(0, 60)
  };
  if (p.horaBoton !== undefined) {
    datos['Hora con botón'] = p.horaBoton && tipo === 'hora' && nivel === 'Fila' ? 'SÍ' : 'NO';
    if (datos['Hora con botón'] === 'SÍ') datos['Obligatorio'] = 'NO'; // se va marcando a medida que pasa cada etapa
  }
  if (p.completaDespues !== undefined) {
    datos['Completar después'] = p.completaDespues && nivel === 'Fila' ? 'SÍ' : 'NO';
    if (datos['Completar después'] === 'SÍ' && datos['Obligatorio'] === 'SÍ') datos['Obligatorio'] = 'NO'; // si no, no dejaría guardar el resto
  }
  if (p.avisaRango !== undefined) {
    datos['Avisar fuera de rango'] = p.avisaRango && (tipo === 'numero' || tipo === 'hora') ? 'SÍ' : 'NO';
  }
  if (p.medirDesde !== undefined) {
    var desdeHora = tipo === 'hora' ? texto_(p.medirDesde) : '';
    if (desdeHora && !deLaPlanilla.some(function (f) {
      return texto_(f['ID campo']) === desdeHora && texto_(f['Tipo']).toLowerCase() === 'hora' && (!actual || f._fila !== actual._fila) && nivelCampo_(f['Nivel']) === nivelCampo_(nivel);
    })) throw errorUsuario_('El tiempo se tiene que contar desde otra hora de esta planilla.');
    if (tipo === 'hora' && !desdeHora && (numeros['Mínimo'] || numeros['Máximo'])) throw errorUsuario_('Elegí desde qué hora se cuenta el tiempo.');
    datos['Medir desde'] = desdeHora;
  }
  var minimo = numeroONull_(numeros['Mínimo']), maximo = numeroONull_(numeros['Máximo']);
  if (minimo !== null && maximo !== null && minimo > maximo) throw errorUsuario_('El mínimo no puede ser mayor que el máximo.');
  if (p.varios !== undefined) datos['Varios'] = p.varios && tipo === 'lista' ? 'SÍ' : 'NO';
  if (actual) {
    var viejo = texto_(actual['Etiqueta']);
    if (viejo !== etiqueta) {
      var sufijo = { Fila: '', Encabezado: '_Encabezado', Detalle: SUFIJO.detalle, Lista: SUFIJO.lista }[nivel];
      renombrarColumna_(pl.hoja + sufijo, viejo, etiqueta);
    }
    escribirCampos_(sh, mc, actual._fila, datos);
  } else {
    datos['ID planilla'] = pl.id;
    datos['ID campo'] = idUnico_(slug_(etiqueta) || 'campo', deLaPlanilla.map(function (f) { return texto_(f['ID campo']); }));
    datos['Nivel'] = nivel;
    datos['Activo'] = 'SÍ';
    datos['Orden'] = deLaPlanilla.reduce(function (m, f) { return Math.max(m, Number(f['Orden']) || 0); }, 0) + 1;
    agregarFila_(sh, mc, datos);
  }
  borrarCache_();
  return accAdminConfig_();
}

function accAdminActivarCampo_(p) {
  var fila = leerTabla_(HOJAS.CAMPOS).filter(function (f) {
    return texto_(f['ID planilla']) === String(p.planilla) && texto_(f['ID campo']) === String(p.id);
  })[0];
  if (!fila) throw errorUsuario_('No se encontró ese campo.');
  if (!p.activo && esEtapaReloj_(config_(), String(p.planilla), String(p.id))) throw errorUsuario_('Es una etapa del reloj: quitala desde Administración → Reloj de tina.');
  var sh = hoja_(HOJAS.CAMPOS);
  escribirCampos_(sh, mapaColumnas_(sh), fila._fila, { 'Activo': p.activo ? 'SÍ' : 'NO' });
  borrarCache_();
  return accAdminConfig_();
}

function accAdminOrdenarCampos_(p) {
  ordenarFilas_(HOJAS.CAMPOS, p.ids, function (f) {
    return texto_(f['ID planilla']) === String(p.planilla) ? texto_(f['ID campo']) : null;
  });
  return accAdminConfig_();
}

/* ---------- Listas ---------- */

/** Cambia el nombre de una lista y lo actualiza en los campos y planillas que la usan. */
function accAdminRenombrarLista_(p) {
  var viejo = texto_(p.lista), nuevo = texto_(p.nombre).replace(/\s+/g, ' ');
  if (!nuevo) throw errorUsuario_('Escribí el nombre de la lista.');
  if (viejo === LISTA_CAUSAS && nuevo !== viejo) throw errorUsuario_('Esta lista la usa la app para los motivos de los desvíos: no se le puede cambiar el nombre.');
  if (nuevo.indexOf(',') >= 0) throw errorUsuario_('El nombre de la lista no puede tener comas.');
  if (nuevo.length > 60) throw errorUsuario_('El nombre de la lista es muy largo.');
  if (listaFija_(viejo)) throw errorUsuario_('La lista "' + viejo + '" la usa la app por dentro: no se le puede cambiar el nombre.');
  var nombres = accAdminConfig_().listas.map(function (l) { return l.nombre; });
  if (nombres.indexOf(viejo) < 0) throw errorUsuario_('No se encontró esa lista.');
  if (nombres.some(function (n) { return n !== viejo && n.toLowerCase() === nuevo.toLowerCase(); })) throw errorUsuario_('Ya hay una lista llamada "' + nuevo + '".');
  if (nuevo !== viejo) {
    [[HOJAS.CAMPOS, 'Lista o valores'], [HOJAS.PLANILLAS, 'Lista base'], [HOJAS.LISTAS, 'Lista']].forEach(function (par) {
      var sh = hoja_(par[0]), col = mapaColumnas_(sh).mapa[par[1]];
      leerTabla_(par[0]).forEach(function (f) {
        if (texto_(f[par[1]]) === viejo) sh.getRange(f._fila, col + 1).setValue(nuevo);
      });
    });
    var cerradas = hoja_(HOJAS.LISTAS), mc = mapaColumnas_(cerradas);
    leerTabla_(HOJAS.LISTAS).forEach(function (f) {
      if (texto_(f['Lista']) === LISTA_CERRADAS && texto_(f['Nombre']) === viejo) escribirCampos_(cerradas, mc, f._fila, { 'Nombre': nuevo });
    });
  }
  return accAdminConfig_();
}

/** Dónde se usa una lista: ['R-PA-PR-010 Control de salado: Queso', …]. También cuenta lo dado de baja: si se reactiva, la necesita. */
function quienUsaLista_(cfg, lista) {
  var r = [];
  cfg.planillas.forEach(function (pl) {
    if (pl.listaBase === lista) r.push(pl.codigo + ' ' + pl.nombre + ': ' + pl.etiquetaItem);
    cfg.campos.forEach(function (c) {
      if (c.planilla === pl.id && c.lista === lista) r.push(pl.codigo + ' ' + pl.nombre + ': ' + c.etiqueta + (c.activo ? '' : ' (columna de baja)'));
    });
  });
  return r;
}

/** Elimina una lista con sus ítems, solo si no la usa ninguna planilla. Lo ya cargado conserva su texto. */
function accAdminEliminarLista_(p) {
  var candado = tomarCandado_();
  try {
    borrarCache_();
    var lista = texto_(p.lista), cfg = config_();
    if (listaFija_(lista) || lista === LISTA_CAUSAS || lista === LISTA_SUBGRUPOS || lista === listaDeQuesos_(cfg.campos)) {
      throw errorUsuario_('La lista "' + lista + '" la usa la app por dentro: no se puede eliminar.');
    }
    var usan = quienUsaLista_(cfg, lista);
    if (usan.length) throw errorUsuario_('No se puede eliminar "' + lista + '" porque la usan: ' + usan.join('; ') + '.');
    var filas = leerTabla_(HOJAS.LISTAS).filter(function (f) {
      return texto_(f['Lista']) === lista || (texto_(f['Lista']) === LISTA_CERRADAS && texto_(f['Nombre']) === lista);
    }).map(function (f) { return f._fila; });
    if (!filas.length) throw errorUsuario_('No se encontró esa lista.');
    var sh = hoja_(HOJAS.LISTAS);
    filas.sort(function (a, b) { return b - a; }).forEach(function (n) { sh.deleteRows(n, 1); }); // de abajo hacia arriba
    SpreadsheetApp.flush();
  } finally {
    candado.releaseLock();
  }
  return accAdminConfig_();
}

/** Elige si en las planillas se puede escribir algo que no está en esa lista, o solo elegir. */
function accAdminListaSeEscribe_(p) {
  var lista = texto_(p.lista);
  if (LISTAS_SOLO_ELEGIR.indexOf(lista) >= 0) throw errorUsuario_('De la lista "' + lista + '" solo se puede elegir.');
  if (!accAdminConfig_().listas.some(function (l) { return l.nombre === lista; })) throw errorUsuario_('No se encontró esa lista.');
  var sh = hoja_(HOJAS.LISTAS), mc = asegurarColumnas_(sh, CABECERAS[HOJAS.LISTAS]);
  var fila = leerTabla_(HOJAS.LISTAS).filter(function (f) { return texto_(f['Lista']) === LISTA_CERRADAS && texto_(f['Nombre']) === lista; })[0];
  if (fila) escribirCampos_(sh, mc, fila._fila, { 'Activo': p.seEscribe ? 'NO' : 'SÍ' });
  else if (!p.seEscribe) agregarFila_(sh, mc, { 'Lista': LISTA_CERRADAS, 'ID': 'L' + generarId_(), 'Nombre': lista, 'Activo': 'SÍ' });
  borrarCache_();
  return accAdminConfig_();
}

function accAdminGuardarItemLista_(p) {
  var lista = texto_(p.lista).replace(/\s+/g, ' ');
  var nombre = texto_(p.nombre).replace(/\s+/g, ' ');
  if (lista === LISTA_KILOS) {
    nombre = nombre.replace(/(\d),(\d+)(\s*(?:kg)?)$/i, '$1.$2$3'); // "SARDO = 3,3" → 3.3 (los ítems no llevan comas)
    if (!/=\s*\d+(\.\d+)?\s*(kg)?$/i.test(nombre)) throw errorUsuario_('Escribilo como "PRODUCTO = kilos", por ejemplo "SARDO = 3,3".');
  }
  if (!lista) throw errorUsuario_('Falta el nombre de la lista.');
  if (lista.indexOf(',') >= 0) throw errorUsuario_('El nombre de la lista no puede tener comas.');
  if (lista === LISTA_CERRADAS || lista === LISTA_SUBGRUPOS) throw errorUsuario_('Ese nombre lo usa la app por dentro. Poné otro.');
  if (!nombre) throw errorUsuario_('Escribí el nombre del ítem.');
  if (nombre.indexOf(',') >= 0) throw errorUsuario_('El nombre del ítem no puede tener comas.');
  var sh = hoja_(HOJAS.LISTAS);
  var mc = asegurarColumnas_(sh, CABECERAS[HOJAS.LISTAS]);
  var items = leerTabla_(HOJAS.LISTAS).filter(function (f) { return texto_(f['Lista']) === lista; });
  var actual = p.id ? items.filter(function (f) { return texto_(f['ID']) === String(p.id); })[0] : null;
  if (p.id && !actual) throw errorUsuario_('No se encontró ese ítem.');
  var repetido = items.filter(function (f) {
    return esSi_(f['Activo']) && texto_(f['Nombre']).toLowerCase() === nombre.toLowerCase() && (!actual || f._fila !== actual._fila);
  })[0];
  if (repetido) throw errorUsuario_('Ya hay un ítem activo llamado "' + nombre + '" en ' + lista + '.');
  if (actual) {
    escribirCampos_(sh, mc, actual._fila, { 'Nombre': nombre });
    if (cfgListaDeQuesos_() === lista) renombrarQuesoReloj_(texto_(actual['Nombre']), nombre);
  } else {
    agregarFila_(sh, mc, {
      'Lista': lista, 'ID': 'L' + generarId_(), 'Nombre': nombre, 'Activo': 'SÍ',
      'Orden': items.reduce(function (m, f) { return Math.max(m, Number(f['Orden']) || 0); }, 0) + 1
    });
  }
  borrarCache_();
  return accAdminConfig_();
}

function accAdminActivarItemLista_(p) {
  var fila = leerTabla_(HOJAS.LISTAS).filter(function (f) {
    return texto_(f['Lista']) === String(p.lista) && texto_(f['ID']) === String(p.id);
  })[0];
  if (!fila) throw errorUsuario_('No se encontró ese ítem.');
  var sh = hoja_(HOJAS.LISTAS);
  escribirCampos_(sh, mapaColumnas_(sh), fila._fila, { 'Activo': p.activo ? 'SÍ' : 'NO' });
  borrarCache_();
  return accAdminConfig_();
}

function accAdminOrdenarLista_(p) {
  ordenarFilas_(HOJAS.LISTAS, p.ids, function (f) {
    return texto_(f['Lista']) === String(p.lista) ? texto_(f['ID']) : null;
  });
  return accAdminConfig_();
}

/* ---------- Ayudas del editor ---------- */

/** Escribe solo las columnas indicadas de una fila (en una sola operación). */
function escribirCampos_(sh, mc, numFila, datos) {
  var fila = sh.getRange(numFila, 1, 1, mc.ancho).getValues()[0];
  Object.keys(datos).forEach(function (k) { if (k in mc.mapa) fila[mc.mapa[k]] = datos[k]; });
  sh.getRange(numFila, 1, 1, mc.ancho).setValues([fila]);
}

function agregarFila_(sh, mc, datos) {
  var fila = new Array(mc.ancho).fill('');
  Object.keys(datos).forEach(function (k) { if (k in mc.mapa) fila[mc.mapa[k]] = datos[k]; });
  var n = sh.getLastRow() + 1;
  sh.getRange(n, 1, 1, mc.ancho).setNumberFormat('@').setValues([fila.map(function (v) { return String(v); })]);
}

/** Pone Orden 1, 2, 3… según la lista de IDs recibida (los que no están en la lista no cambian). */
function ordenarFilas_(hoja, ids, idDe) {
  if (!Array.isArray(ids) || !ids.length) throw errorUsuario_('No llegó el orden nuevo.');
  var sh = hoja_(hoja);
  var mc = mapaColumnas_(sh);
  leerTabla_(hoja).forEach(function (f) {
    var id = idDe(f);
    var i = id === null ? -1 : ids.indexOf(id);
    if (i >= 0) sh.getRange(f._fila, mc.mapa['Orden'] + 1).setValue(String(i + 1));
  });
  borrarCache_();
}

/** Cambia el título de una columna en una hoja de registros (así no se pierden los datos al renombrar un campo). */
function renombrarColumna_(nombreHoja, viejo, nuevo) {
  var sh = libro_().getSheetByName(nombreHoja);
  if (!sh || !viejo || viejo === nuevo) return;
  var mc = mapaColumnas_(sh);
  if (!(viejo in mc.mapa)) return;
  if (nuevo in mc.mapa) throw errorUsuario_('La hoja ' + nombreHoja + ' ya tiene una columna "' + nuevo + '".');
  sh.getRange(1, mc.mapa[viejo] + 1).setValue(nuevo);
}

/** "Temp. (°C)" → "temp_c" */
function slug_(s) {
  return texto_(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
}

function idUnico_(base, usados) {
  var bajos = usados.map(function (u) { return String(u).toLowerCase(); });
  var id = base, n = 2;
  while (bajos.indexOf(id.toLowerCase()) >= 0) id = base + '_' + (n++);
  return id;
}

function nombreHojaNueva_(base) {
  var nombre = base, n = 2;
  while (libro_().getSheetByName(nombre) || libro_().getSheetByName(nombre + '_Encabezado')) nombre = base + '_' + (n++);
  return nombre;
}
