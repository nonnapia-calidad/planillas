/**
 * MAPA DE LAS PILETAS DE SALADO (R-010, Config_Planillas "Vista" = "mapa_salado").
 * Cada queso que entra a la salmuera es un registro con pileta, casillero, lugar, queso y fecha de salida.
 * El mapa muestra todos los quesos que siguen en salmuera (aunque hayan entrado otro día) hasta que alguien
 * marca "Salió" (es una firma posterior: se puede completar aunque el día de entrada ya esté cerrado).
 */

var VISTA_MAPA_SALADO = 'mapa_salado';
var DIAS_BUSCAR_SALMUERA = 60; // un queso no pasa más de esto en salmuera
var PILETAS_SALADO = { 'Chica': 8, 'Grande': 10 }; // casilleros de cada pileta (cada uno con 4 lugares)

/** El campo que se firma cuando el queso sale de la salmuera. */
function campoSalida_(camposFila) {
  return camposFila.filter(function (c) { return c.firmaPosterior; })[0] || null;
}

/** Quesos que siguen en salmuera: registros de los últimos días, sin anular y sin "Salió". */
function quesosEnSalmuera_(pl, camposFila, hasta) {
  var salio = campoSalida_(camposFila);
  var d = claveADate_(hasta);
  var desde = fechaClave_(new Date(d.getFullYear(), d.getMonth(), d.getDate() - DIAS_BUSCAR_SALMUERA));
  return leerEntre_(pl.hoja, desde, hasta, pl, camposFila).filter(function (f) {
    return f.estado !== 'Anulado' && (!salio || texto_(f.valores[salio.id]) === '');
  }).map(function (f) {
    return { id: f.id, marca: f.marca, fecha: f.clave, valores: f.valores, creadoPor: f.creadoPor, creadoEl: f.creadoEl };
  });
}

function lugarDe_(v) {
  return [texto_(v.pileta), texto_(v.casillero), texto_(v.lugar)].join('|').toLowerCase();
}

/** Si el campo Queso es de texto, los tipos de queso para elegir igual: la lista "Tipos de queso" (o la que diga "queso", si le cambiaron el nombre). */
function quesosSugeridos_(cfg, camposFila) {
  if (!camposFila.some(function (c) { return c.id === 'queso' && c.tipo === 'texto'; })) return [];
  var lista = cfg.listas['Tipos de queso'] || cfg.listas[Object.keys(cfg.listas).filter(function (l) { return /queso/i.test(l); })[0]] || [];
  return lista.filter(function (i) { return i.activo; }).map(function (i) { return i.nombre; });
}

/** Al cargar quesos nuevos: que el casillero exista en esa pileta y que el lugar no esté ocupado. */
function controlarPiletas_(pl, camposFila, nuevas, errores) {
  var ocupados = {};
  quesosEnSalmuera_(pl, camposFila, hoyClave_()).forEach(function (q) { ocupados[lugarDe_(q.valores)] = q; });
  nuevas.forEach(function (n) {
    var v = n.limpio;
    var max = PILETAS_SALADO[texto_(v.pileta)];
    var donde = 'Pileta ' + texto_(v.pileta).toLowerCase() + ', casillero ' + texto_(v.casillero) + ', lugar ' + texto_(v.lugar);
    if (max && Number(v.casillero) > max) {
      errores.push(donde + ': la pileta ' + texto_(v.pileta).toLowerCase() + ' tiene ' + max + ' casilleros.');
      return;
    }
    var ya = ocupados[lugarDe_(v)];
    if (ya && ya.mismoGuardado) {
      errores.push(donde + ': cargaste dos quesos en el mismo lugar.');
      return;
    }
    if (ya) {
      errores.push(donde + ': ese lugar ya tiene ' + texto_(ya.valores.queso) + ' (cargado por ' + ya.creadoPor + '). Recargá la planilla.');
      return;
    }
    ocupados[lugarDe_(v)] = { valores: v, mismoGuardado: true };
  });
}
