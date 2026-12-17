/**
 * Listas dentro de una planilla y valores que se calculan solos.
 *  - Detalle: una lista dentro de cada fila (ej. R-001: los tambos que trae cada camión, con sus litros).
 *    Se guarda en la hoja "<hoja>_Detalle", con la columna "ID registro" que apunta a la fila.
 *  - Lista del día: una lista aparte de las filas (ej. R-008: los insumos del día). Hoja "<hoja>_Lista".
 *  - "Viene de": el valor no se escribe, se calcula:
 *      "detalle.litros"  → suma de los litros del detalle de esa fila (ej. Litros totales del camión).
 *      "R001.litros"     → desde otra planilla del mismo día, por ítem (ej. litros de cada tambo en la R-002).
 * Nada se borra: una línea quitada queda con Estado "Anulado" y en el historial.
 */

var SUFIJO = { detalle: '_Detalle', lista: '_Lista' };

function hojaSublista_(pl, nivel, campos) {
  var extra = nivel === 'detalle' ? ['ID registro'] : [];
  var sh = hojaRegistros_(pl.hoja + SUFIJO[nivel], extra.concat(campos.map(function (c) { return c.etiqueta; })));
  var mc = asegurarColumnas_(sh, ['ID', 'Fecha'].concat(extra, campos.map(function (c) { return c.etiqueta; }), COLS_AUDITORIA));
  return { sh: sh, mc: mc };
}

/** Líneas de una sublista en una fecha (incluye las anuladas, con su estado). */
function leerSublista_(pl, nivel, campos, clave) {
  var h = hojaSublista_(pl, nivel, campos);
  var lineas = filasDeFecha_(h.sh, h.mc.mapa, clave).map(function (e) {
    var l = filaParaCliente_(e, h.mc.mapa, null, campos);
    l.padre = 'ID registro' in h.mc.mapa ? texto_(e.valores[h.mc.mapa['ID registro']]) : '';
    l.previa = e;
    return l;
  });
  return { sh: h.sh, mc: h.mc, lineas: lineas };
}

/** Marca de una lista del día: cambia si alguien agregó, corrigió o quitó una línea. */
function marcaLista_(lineas) {
  return lineas.reduce(function (m, l) { return Math.max(m, Number(l.marca) || 0); }, 0) + ':' + lineas.length;
}

function lineaParaCliente_(l) {
  return { id: l.id, valores: l.valores, creadoPor: l.creadoPor, modificadoPor: l.modificadoPor };
}

/** Revisa las líneas que mandó la pantalla. Ignora las vacías. */
function normalizarLineas_(cfg, campos, lineas, prefijo, existentes) {
  var porId = {};
  existentes.forEach(function (l) { porId[l.id] = l; });
  var errores = [], limpias = [];
  (lineas || []).forEach(function (l, j) {
    var vacia = campos.every(function (c) { return texto_((l.valores || {})[c.id]) === ''; });
    if (vacia) return;
    var nombre = prefijo + ' (línea ' + (j + 1) + ')';
    try {
      var ant = l.id ? porId[String(l.id)] : null;
      if (l.id && !ant) throw errorUsuario_(nombre + ': esa línea ya no está. Recargá la planilla.');
      var limpio = normalizarValores_(cfg, campos, l.valores || {}, nombre, ant ? ant.valores : {});
      limpias.push({ id: ant ? ant.id : '', anterior: ant, limpio: limpio });
    } catch (err) {
      if (!err.esUsuario) throw err;
      errores.push(err.message);
    }
  });
  return { limpias: limpias, errores: errores };
}

/** ¿Las líneas nuevas son distintas de las que había? */
function lineasCambian_(campos, existentes, limpias) {
  if (existentes.length !== limpias.length) return true;
  return limpias.some(function (l) {
    if (!l.anterior) return true;
    return campos.some(function (c) { return comparable_(l.anterior.valores[c.id]) !== comparable_(l.limpio[c.id]); });
  });
}

/**
 * Escribe una sublista: agrega las líneas nuevas, corrige las que cambiaron y anula las que se quitaron.
 * Todo cambio sobre algo ya guardado queda en el historial.
 */
function escribirSublista_(h, pl, campos, clave, padreId, existentes, limpias, op, ses, ahora, historial, usuarioTexto, motivo, registrar) {
  var quedan = {};
  limpias.forEach(function (l) { if (l.anterior) quedan[l.anterior.id] = true; });
  var resumen = function (vals) {
    return campos.map(function (c) { return comparable_(vals[c.id]); }).filter(String).join(' · ');
  };
  existentes.forEach(function (ant) {
    if (quedan[ant.id]) return;
    var fila = ant.previa.valores.slice();
    while (fila.length < h.mc.ancho) fila.push('');
    fila[h.mc.mapa['Estado']] = 'Anulado';
    fila[h.mc.mapa['Modificado por']] = op.nombre;
    fila[h.mc.mapa['Modificado el']] = ahora;
    h.sh.getRange(ant.previa.fila, 1, 1, h.mc.ancho).setValues([fila]);
    historial.push([ahora, usuarioTexto, pl.codigo, ant.id, 'Línea quitada', resumen(ant.valores), 'Anulado', texto_(motivo)]);
  });
  var nuevas = [];
  limpias.forEach(function (l) {
    if (l.anterior) {
      escribirCambios_(h.sh, h.mc, l.anterior.previa, l.anterior, l.limpio, campos, op, ahora, historial, pl, usuarioTexto, motivo);
      return;
    }
    var fila = new Array(h.mc.ancho).fill('');
    var id = generarId_();
    fila[h.mc.mapa['ID']] = id;
    fila[h.mc.mapa['Fecha']] = claveADate_(clave);
    if ('ID registro' in h.mc.mapa) fila[h.mc.mapa['ID registro']] = padreId;
    campos.forEach(function (c) { fila[h.mc.mapa[c.etiqueta]] = l.limpio[c.id]; });
    fila[h.mc.mapa['Creado por']] = op.nombre;
    fila[h.mc.mapa['Creado el']] = ahora;
    fila[h.mc.mapa['Cargado desde']] = ses.email;
    fila[h.mc.mapa['Estado']] = 'Abierto';
    nuevas.push(fila);
    // Si se agrega a algo que ya estaba guardado, queda en el historial (es una corrección).
    if (registrar) historial.push([ahora, usuarioTexto, pl.codigo, id, 'Línea agregada', '', resumen(l.limpio), texto_(motivo)]);
  });
  if (nuevas.length) {
    var desde = h.sh.getLastRow() + 1;
    h.sh.getRange(desde, 1, nuevas.length, h.mc.ancho).setValues(nuevas);
    h.sh.getRange(desde, h.mc.mapa['Fecha'] + 1, nuevas.length, 1).setNumberFormat('dd/MM/yyyy');
    h.sh.getRange(desde, h.mc.mapa['Creado el'] + 1, nuevas.length, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  }
}

/* ---------- Valores que se calculan solos ("Viene de") ---------- */

function sumarOJuntar_(valores) {
  valores = valores.filter(function (v) { return v !== '' && v !== null && v !== undefined; });
  if (!valores.length) return '';
  if (valores.every(function (v) { return typeof v === 'number'; })) {
    return Math.round(valores.reduce(function (a, b) { return a + b; }, 0) * 1000) / 1000;
  }
  var unicos = [];
  valores.forEach(function (v) { v = comparable_(v); if (unicos.indexOf(v) < 0) unicos.push(v); });
  return unicos.join(', ');
}

/** "detalle.litros": suma de ese campo en las líneas del detalle de una fila. */
function calcularDesdeDetalle_(c, lineas) {
  var id = c.vieneDe.split('.')[1];
  return sumarOJuntar_(lineas.map(function (l) { return (l.limpio || l.valores)[id]; }));
}

/**
 * "R001.litros" para una planilla por ítem (ej. R-002 por tambo): devuelve { 'tambo a': 1500, ... }.
 * Busca en la planilla de origen, el mismo día, las líneas del detalle cuyo ítem (ej. Tambo) coincide.
 * Si el campo de origen es de la fila (ej. Silo del camión), toma el de la fila de cada línea.
 */
function valoresDesdeOtra_(cfg, pl, c, clave) {
  var partes = c.vieneDe.split('.');
  var origen = cfg.planillas.filter(function (x) { return x.id === partes[0]; })[0];
  var resultado = {};
  if (!origen) return resultado;
  var campoOrigen = cfg.campos.filter(function (x) { return x.planilla === origen.id && x.id === partes[1]; })[0];
  var camposDet = camposDe_(cfg, origen.id, 'detalle');
  var campoItem = camposDet.filter(function (x) { return x.tipo === 'lista' && x.lista === pl.listaBase; })[0];
  if (!campoOrigen || !campoItem) return resultado;

  var camposFilaO = camposDe_(cfg, origen.id, 'fila');
  var shO = libro_().getSheetByName(origen.hoja);
  var filasO = {};
  if (shO) {
    var mcO = mapaColumnas_(shO);
    filasDeFecha_(shO, mcO.mapa, clave).forEach(function (e) {
      var f = filaParaCliente_(e, mcO.mapa, origen, camposFilaO);
      if (f.estado !== 'Anulado') filasO[f.id] = f;
    });
  }
  if (!libro_().getSheetByName(origen.hoja + SUFIJO.detalle)) return resultado;
  var juntos = {};
  leerSublista_(origen, 'detalle', camposDet, clave).lineas.forEach(function (l) {
    var padre = filasO[l.padre];
    if (l.estado === 'Anulado' || !padre) return;
    var item = comparable_(l.valores[campoItem.id]).toLowerCase();
    if (!item) return;
    var v = campoOrigen.nivel === 'detalle' ? l.valores[campoOrigen.id] : padre.valores[campoOrigen.id];
    (juntos[item] = juntos[item] || []).push(v);
  });
  Object.keys(juntos).forEach(function (k) { resultado[k] = sumarOJuntar_(juntos[k]); });
  return resultado;
}

/** Valores calculados desde otras planillas, por ítem: { campoId: { 'tambo a': 1500 } }. */
function calculadosPorItem_(cfg, pl, campos, clave) {
  var r = {};
  campos.forEach(function (c) {
    if (c.vieneDe && c.vieneDe.indexOf('detalle.') !== 0) r[c.id] = valoresDesdeOtra_(cfg, pl, c, clave);
  });
  return r;
}

/**
 * Después de guardar una planilla de origen (ej. R-001), actualiza los valores calculados
 * de las filas ya guardadas en las planillas que dependen de ella (ej. R-002 del mismo día).
 */
function actualizarDependientes_(cfg, origen, clave, ahora, historial, usuarioTexto) {
  cfg.planillas.forEach(function (pl) {
    if (pl.forma !== 'por_item') return;
    var camposFila = camposDe_(cfg, pl.id, 'fila');
    var dependientes = camposFila.filter(function (c) { return c.vieneDe.indexOf(origen.id + '.') === 0; });
    if (!dependientes.length) return;
    var sh = libro_().getSheetByName(pl.hoja);
    if (!sh) return;
    var mc = mapaColumnas_(sh);
    var calc = calculadosPorItem_(cfg, pl, dependientes, clave);
    var quien = 'Automático (por ' + origen.codigo + ') – ' + usuarioTexto;
    filasDeFecha_(sh, mc.mapa, clave).forEach(function (e) {
      var f = filaParaCliente_(e, mc.mapa, pl, camposFila);
      if (f.estado === 'Anulado') return;
      var fila = e.valores.slice(), hubo = false;
      while (fila.length < mc.ancho) fila.push('');
      dependientes.forEach(function (c) {
        var nuevo = calc[c.id][f.item.toLowerCase()];
        if (nuevo === undefined) nuevo = '';
        if (comparable_(nuevo) === comparable_(f.valores[c.id])) return;
        fila[mc.mapa[c.etiqueta]] = nuevo;
        historial.push([ahora, quien, pl.codigo, f.id, c.etiqueta, comparable_(f.valores[c.id]), comparable_(nuevo), '']);
        hubo = true;
      });
      if (hubo) sh.getRange(e.fila, 1, 1, mc.ancho).setValues([fila]);
    });
  });
}
