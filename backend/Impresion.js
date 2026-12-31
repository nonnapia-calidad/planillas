/**
 * Vista para imprimir (auditorías): junta lo cargado en una planilla entre dos fechas,
 * día por día, con las filas, su detalle, los datos del día y la lista del día.
 * Solo lee el Sheet: no cambia nada. La pueden usar todos: cada tablet, con las planillas de su sector y con el PIN puesto.
 */

var MAX_DIAS_IMPRESION = 93; // hasta unos 3 meses por vez

function accVerParaImprimir_(p, ses) {
  var cfg = config_();
  var pl = planillaPermitida_(cfg, p.planillaId, ses);
  operarioDelSector_(pl, operador_(p, ses), ses);
  var desde = validarFecha_(p.desde), hasta = validarFecha_(p.hasta || p.desde);
  if (desde > hasta) { var x = desde; desde = hasta; hasta = x; }
  var dias = Math.round((claveADate_(hasta) - claveADate_(desde)) / 86400000) + 1;
  if (dias > MAX_DIAS_IMPRESION) throw errorUsuario_('Elegí como máximo ' + MAX_DIAS_IMPRESION + ' días por vez.');
  return datosImpresion_(cfg, pl, desde, hasta, !!p.internos && esAdmin_(ses));
}

/** Lo cargado en una planilla entre dos fechas, día por día (lo usan la vista para imprimir y la copia mensual en PDF).
 * El subgrupo del queso es un dato interno: sale solo si se pide (internos), y eso lo puede pedir un administrador. */
function datosImpresion_(cfg, pl, desde, hasta, internos) {
  var camposFila = sinSubgrupo_(camposDe_(cfg, pl.id, 'fila'), !internos);
  var camposEnc = camposDe_(cfg, pl.id, 'encabezado');
  var camposDet = camposDe_(cfg, pl.id, 'detalle');
  var camposLis = camposDe_(cfg, pl.id, 'lista');
  var porDia = {};
  var dia = function (clave) {
    return porDia[clave] = porDia[clave] || { fecha: clave, filas: [], encabezado: null, lista: [] };
  };

  // Detalle de cada fila (ej. tambos de cada camión)
  var detalles = {};
  leerEntre_(pl.hoja + SUFIJO.detalle, desde, hasta, null, camposDet).forEach(function (l) {
    if (l.estado !== 'Anulado') (detalles[l.padre] = detalles[l.padre] || []).push(l.valores);
  });

  var motivos = llevaMotivos_(pl) ? leerMotivos_(pl.id, desde, hasta) : null;
  leerEntre_(pl.hoja, desde, hasta, pl, camposFila).forEach(function (f) {
    dia(f.clave).filas.push({
      desvios: motivos ? desviosDe_(camposFila, f, motivos) : [],
      item: f.item, valores: f.valores, estado: f.estado, detalle: detalles[f.id] || [],
      creadoPor: f.creadoPor, creadoEl: f.creadoEl, modificadoPor: f.modificadoPor, modificadoEl: f.modificadoEl
    });
  });
  if (camposEnc.length) {
    leerEntre_(pl.hoja + '_Encabezado', desde, hasta, null, camposEnc).forEach(function (e) {
      if (e.estado !== 'Anulado') dia(e.clave).encabezado = { valores: e.valores, por: e.modificadoPor || e.creadoPor };
    });
  }
  if (camposLis.length) {
    leerEntre_(pl.hoja + SUFIJO.lista, desde, hasta, null, camposLis).forEach(function (l) {
      if (l.estado !== 'Anulado') dia(l.clave).lista.push(l.valores);
    });
  }

  if (pl.id === PLANILLA_PRODUCCION) {
    var stock = stockDeLeche_(cfg, desde, hasta);
    Object.keys(porDia).forEach(function (k) { porDia[k].produccion = resumenDelDia_(cfg, k, porDia[k].filas, stock); });
  }

  return {
    planilla: {
      id: pl.id, codigo: pl.codigo, nombre: pl.nombre, sector: pl.sector, forma: pl.forma,
      etiquetaItem: pl.etiquetaItem, revision: pl.revision, fr: pl.fr, fv: pl.fv,
      elaboro: pl.elaboro, reviso: pl.reviso, aprobo: pl.aprobo,
      nombreDetalle: pl.nombreDetalle, nombreLista: pl.nombreLista, ficha: pl.ficha || pl.forma === 'control', firmasImprimir: pl.firmasImprimir,
      grupo: pl.grupo, pestana: pl.pestana
    },
    desde: desde, hasta: hasta, reloj: pl.id === PLANILLA_RELOJ ? cfg.reloj : [],
    campos: camposFila.concat(camposEnc, camposDet, camposLis).map(function (c) { return campoParaCliente_(cfg, c, []); }),
    dias: Object.keys(porDia).sort().map(function (k) { return porDia[k]; }),
    generado: Utilities.formatDate(new Date(), zona_(), 'dd/MM/yyyy HH:mm')
  };
}

/** Filas de una hoja de registros entre dos fechas (sin crear la hoja si no existe). */
function leerEntre_(nombreHoja, desde, hasta, pl, campos) {
  var sh = libro_().getSheetByName(nombreHoja);
  if (!sh || sh.getLastRow() < 2) return [];
  var mc = mapaColumnas_(sh);
  if (!('Fecha' in mc.mapa)) return [];
  var n = sh.getLastRow() - 1;
  var fechas = sh.getRange(2, mc.mapa['Fecha'] + 1, n, 1).getValues();
  var nums = [];
  fechas.forEach(function (f, i) {
    var k = fechaClave_(f[0]);
    if (k && k >= desde && k <= hasta) nums.push({ fila: i + 2, clave: k });
  });
  if (!nums.length) return [];
  var primera = nums[0].fila, ultima = nums[nums.length - 1].fila;
  var bloque = sh.getRange(primera, 1, ultima - primera + 1, sh.getLastColumn()).getValues();
  var resultado = nums.map(function (x) {
    var e = { fila: x.fila, valores: bloque[x.fila - primera] };
    var f = filaParaCliente_(e, mc.mapa, pl, campos);
    f.clave = x.clave;
    f.padre = 'ID registro' in mc.mapa ? texto_(e.valores[mc.mapa['ID registro']]) : '';
    return f;
  });
  // en orden de fecha y, dentro del día, de carga
  resultado.sort(function (a, b) { return a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : a.fila - b.fila; });
  return resultado;
}
