/**
 * Motor de planillas: arma cada planilla según la configuración del Sheet
 * (Config_Planillas, Config_Campos y Listas) y guarda los registros.
 * Formas disponibles:
 *  - "por_item": una fila por cada ítem de una lista (ej. R-002, una fila por tambo).
 *  - "filas": registros libres; se agrega una fila cada vez que pasa algo (ej. R-003, cada insumo recibido).
 *  - "control": lista de control del día; un solo registro por día con los ítems uno debajo del otro (ej. POES pre-operacional).
 */

/** Formas de planilla que la app sabe mostrar. */
var FORMAS = ['por_item', 'filas', 'control'];

/* ---------- Lista de planillas con su estado del día ---------- */

function accEstado_(p, ses) {
  var cfg = config_();
  var hoy = hoyClave_();
  var planillas = planillasVisibles_(cfg, ses).map(function (pl) {
    return { id: pl.id, codigo: pl.codigo, nombre: pl.nombre, sector: pl.sector, forma: pl.forma, grupo: pl.grupo, pestana: pl.pestana, hoy: estadoDelDia_(cfg, pl, hoy) };
  });
  var personas = [];
  if (ses.tipo === 'tablet') {
    // Solo las personas del sector de la tablet (o con sector "Todos").
    personas = usuarios_().filter(function (u) { return u.activo && u.tienePin && enSector_(u.sectores, ses.sector); })
      .map(function (u) { return { id: u.id, nombre: u.nombre }; })
      .sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
  }
  return {
    tipo: ses.tipo, nombre: ses.nombre, sector: ses.sector, email: ses.email,
    hoy: hoy, planillas: planillas, personas: personas
  };
}

function planillasVisibles_(cfg, ses) {
  return cfg.planillas.filter(function (pl) {
    if (!pl.activa) return false;
    if (ses.tipo === 'admin') return true;
    return enSector_([pl.sector], ses.sector); // la tablet puede tener uno o varios sectores
  });
}

function estadoDelDia_(cfg, pl, clave) {
  var cargados = contarFecha_(pl.hoja, clave);
  // "parcial": no hace falta completar todos los ítems (ej. producción: solo los productos que se hicieron ese día)
  if (pl.vista === 'parcial') {
    return { cargados: cargados, total: 0, pendiente: cargados === 0, completa: cargados > 0,
      texto: cargados === 0 ? 'Pendiente hoy' : cargados + ' cargado' + (cargados === 1 ? '' : 's') + ' hoy' };
  }
  if (pl.forma === 'por_item') {
    var total = itemsActivos_(cfg, pl).length;
    return {
      cargados: cargados, total: total, pendiente: cargados === 0, completa: total > 0 && cargados >= total,
      texto: cargados === 0 ? 'Pendiente hoy' : cargados + ' de ' + total + ' cargados hoy'
    };
  }
  if (pl.forma === 'control') {
    return { cargados: cargados, total: 1, pendiente: cargados === 0, completa: cargados > 0, texto: cargados === 0 ? 'Pendiente hoy' : 'Hecho hoy' };
  }
  // Registros libres: no hay un "pendiente", solo se informa cuántos hay.
  return {
    cargados: cargados, total: 0, pendiente: false, completa: false,
    texto: cargados === 0 ? 'Sin registros hoy' : cargados + ' registro' + (cargados === 1 ? '' : 's') + ' hoy'
  };
}

/* ---------- Abrir una planilla en una fecha ---------- */

function accAbrirPlanilla_(p, ses) {
  var cfg = config_();
  var pl = planillaPermitida_(cfg, p.planillaId, ses);
  var op = operador_(p, ses);
  operarioDelSector_(pl, op, ses);
  var clave = validarFecha_(p.fecha);
  var esHoy = clave === hoyClave_();
  var reapertura = esHoy ? null : reaperturaDeHoy_(pl, clave);
  var abierto = esHoy || !!reapertura;
  var ctx = { op: op, ses: ses, esHoy: esHoy, abierto: abierto, pl: pl };
  var camposFila = camposDe_(cfg, pl.id, 'fila');
  var camposEnc = camposDe_(cfg, pl.id, 'encabezado');
  var camposDet = camposDe_(cfg, pl.id, 'detalle');
  var camposLis = camposDe_(cfg, pl.id, 'lista');

  var detalles = {};
  if (camposDet.length) {
    leerSublista_(pl, 'detalle', camposDet, clave).lineas.forEach(function (l) {
      if (l.estado !== 'Anulado') (detalles[l.padre] = detalles[l.padre] || []).push(l);
    });
  }
  var calculados = pl.forma === 'por_item' ? calculadosPorItem_(cfg, pl, camposFila, clave) : {};

  var sh = hojaRegistros_(pl.hoja, etiquetasDe_(pl, camposFila));
  var mc = mapaColumnas_(sh);
  var filas = filasDeFecha_(sh, mc.mapa, clave).map(function (e) {
    var f = filaParaCliente_(e, mc.mapa, pl, camposFila);
    f.puedeEditar = puedeEditar_(f, ctx);
    f.puedeAnular = puedeAnular_(f, ctx);
    // Firma posterior (ej. Jefe de planta): cualquiera identificado puede firmar lo que falte, aunque no lo haya cargado.
    f.puedeFirmar = !f.puedeEditar && f.estado !== 'Anulado' && camposFila.some(function (c) {
      return c.firmaPosterior && f.valores[c.id] === '';
    });
    if (camposDet.length) f.detalle = (detalles[f.id] || []).map(lineaParaCliente_);
    return f;
  });

  var encabezado = null;
  if (camposEnc.length) {
    var shE = hojaRegistros_(pl.hoja + '_Encabezado', camposEnc.map(function (c) { return c.etiqueta; }));
    var mcE = mapaColumnas_(shE);
    var enc = filasDeFecha_(shE, mcE.mapa, clave)[0];
    if (enc) {
      encabezado = filaParaCliente_(enc, mcE.mapa, null, camposEnc);
      encabezado.puedeEditar = esHoy || (esAdmin_(op, ses) && abierto);
    }
  }

  var lista = null;
  if (camposLis.length) {
    var lineasLista = leerSublista_(pl, 'lista', camposLis, clave).lineas;
    var vivas = lineasLista.filter(function (l) { return l.estado !== 'Anulado'; });
    lista = { nombre: pl.nombreLista, marca: marcaLista_(lineasLista), puedeEditar: esHoy || (esAdmin_(op, ses) && abierto), lineas: vivas.map(lineaParaCliente_) };
  }

  // Ítems: los activos de la lista, más los dados de baja que ya tengan registro ese día.
  var items = [];
  if (pl.forma === 'por_item') {
    items = itemsActivos_(cfg, pl).map(function (i) { return { nombre: i.nombre, activo: true }; });
    filas.forEach(function (f) {
      var ya = items.some(function (i) { return i.nombre.toLowerCase() === f.item.toLowerCase(); });
      if (!ya) items.push({ nombre: f.item, activo: false });
    });
  }

  var todosLosCampos = camposFila.concat(camposEnc).map(function (c) {
    var usados = filas.map(function (f) { return f.valores[c.id]; });
    if (encabezado) usados.push(encabezado.valores[c.id]);
    return campoParaCliente_(cfg, c, usados);
  }).concat(camposDet.map(function (c) {
    var usados = [];
    Object.keys(detalles).forEach(function (k) { detalles[k].forEach(function (l) { usados.push(l.valores[c.id]); }); });
    return campoParaCliente_(cfg, c, usados);
  })).concat(camposLis.map(function (c) {
    return campoParaCliente_(cfg, c, lista ? lista.lineas.map(function (l) { return l.valores[c.id]; }) : []);
  }));

  return {
    planilla: {
      id: pl.id, codigo: pl.codigo, nombre: pl.nombre, sector: pl.sector, forma: pl.forma,
      etiquetaItem: pl.etiquetaItem, revision: pl.revision, fr: pl.fr, fv: pl.fv,
      elaboro: pl.elaboro, reviso: pl.reviso, aprobo: pl.aprobo, compartida: pl.compartida,
      nombreDetalle: pl.nombreDetalle, grupo: pl.grupo, pestana: pl.pestana, vista: pl.vista
    },
    fecha: clave, hoy: hoyClave_(), operador: op.nombre,
    campos: todosLosCampos, items: items, filas: filas, calculados: calculados,
    encabezado: encabezado, lista: lista,
    // R-010: lo que sigue en las piletas (de cualquier día), para el mapa
    enSalmuera: pl.vista === VISTA_MAPA_SALADO ? quesosEnSalmuera_(pl, camposFila, hoyClave_()) : null,
    // Producción general: la leche que entró ese día (sale sola de la R-001 / R-002) y el rendimiento del día
    produccion: pl.id === PLANILLA_PRODUCCION ? resumenDelDia_(cfg, clave, filas, encabezado) : null,
    corrigeHoras: esAdmin_(op, ses), // las horas con botón solo las puede escribir un administrador
    puedeCargar: esHoy || (esAdmin_(op, ses) && abierto),
    cerrado: !abierto, reapertura: reapertura, puedeReabrir: !abierto && esAdmin_(op, ses)
  };
}

/* ---------- Guardar ---------- */

/** marcar (uso interno, lo manda accMarcarHora_): { campo, hora } que se agrega al registro nuevo. */
function accGuardarPlanilla_(p, ses, marcar) {
  var cfg = config_();
  var pl = planillaPermitida_(cfg, p.planillaId, ses);
  var op = operador_(p, ses);
  operarioDelSector_(pl, op, ses);
  var clave = validarFecha_(p.fecha);
  var esHoy = clave === hoyClave_();
  var reapertura = esHoy ? null : reaperturaDeHoy_(pl, clave);
  var abierto = esHoy || !!reapertura;
  var ctx = { op: op, ses: ses, esHoy: esHoy, abierto: abierto, pl: pl };
  var puedeCargar = esHoy || (esAdmin_(op, ses) && abierto);
  // Un día cerrado solo admite completar firmas pendientes (ej. Jefe de planta).
  var soloFirmas = !(p.encabezado || p.lista || (p.filas || []).some(function (f) { return !f.id || f.anular || f.detalle; }));
  if (!puedeCargar && !soloFirmas) {
    throw errorUsuario_(esAdmin_(op, ses)
      ? 'Ese día está cerrado. Para corregirlo, tocá "Reabrir" y escribí el motivo.'
      : 'Solo se puede cargar en la fecha de hoy. Para corregir otro día, pedíselo a un administrador.');
  }
  // Las correcciones de un día reabierto llevan el motivo de la reapertura.
  var motivo = texto_(p.motivo) || (reapertura ? reapertura.motivo : '');
  var camposFila = camposDe_(cfg, pl.id, 'fila');
  var camposEnc = camposDe_(cfg, pl.id, 'encabezado');
  var camposDet = camposDe_(cfg, pl.id, 'detalle');
  var camposLis = camposDe_(cfg, pl.id, 'lista');
  var calculados = pl.forma === 'por_item' ? calculadosPorItem_(cfg, pl, camposFila, clave) : {};
  var cambioDependientes = false;
  var alertas = [];
  var errores = [];
  var historial = [];
  var guardadas = 0;
  var ahora = new Date();
  var usuarioTexto = op.nombre + ' (' + ses.email + ')';

  var candado = LockService.getScriptLock();
  if (!candado.tryLock(30000)) {
    throw errorUsuario_('El sistema está ocupado guardando otra planilla. Esperá unos segundos y probá de nuevo.');
  }
  try {
    /* --- filas --- */
    var sh = hojaRegistros_(pl.hoja, etiquetasDe_(pl, camposFila));
    var mc = asegurarColumnas_(sh, ['ID', 'Fecha'].concat(etiquetasDe_(pl, camposFila), COLS_AUDITORIA));
    var existentes = filasDeFecha_(sh, mc.mapa, clave);
    var porId = {}, porItem = {};
    existentes.forEach(function (e) {
      porId[texto_(e.valores[mc.mapa['ID']])] = e;
      if (pl.forma === 'por_item') porItem[texto_(e.valores[mc.mapa[pl.etiquetaItem]]).toLowerCase()] = e;
    });
    var activos = pl.forma === 'por_item' ? itemsActivos_(cfg, pl).map(function (i) { return i.nombre; }) : [];
    var hD = null, detPorPadre = {};
    if (camposDet.length) {
      var sd = leerSublista_(pl, 'detalle', camposDet, clave);
      hD = { sh: sd.sh, mc: sd.mc };
      sd.lineas.forEach(function (l) { if (l.estado !== 'Anulado') (detPorPadre[l.padre] = detPorPadre[l.padre] || []).push(l); });
    }
    var campoItemDet = camposDet.filter(function (c) { return c.tipo === 'lista'; })[0] || camposDet[0];

    var nuevas = [], cambios = [], anulaciones = [];
    (p.filas || []).forEach(function (f, i) {
      var nombreFila = texto_(f.item) || 'Registro ' + (i + 1);
      try {
        var previa = f.id ? porId[String(f.id)] : null;
        if (f.id && !previa) throw errorUsuario_(nombreFila + ': ese registro ya no está en esta fecha. Recargá la planilla.');
        var anteriores = previa ? filaParaCliente_(previa, mc.mapa, pl, camposFila) : null;
        if (previa && String(f.marca) !== String(anteriores.marca)) {
          throw errorUsuario_(nombreFila + ': otra persona lo modificó recién. Recargá la planilla para ver el cambio.', 'CONFLICTO');
        }
        if (f.anular) {
          if (!previa || !puedeAnular_(anteriores, ctx)) {
            throw errorUsuario_(nombreFila + ': no podés anular este registro.');
          }
          anulaciones.push({ previa: previa, anteriores: anteriores, nombreFila: nombreFila });
          return;
        }
        var limpio = normalizarValores_(cfg, camposFila, f.valores || {}, nombreFila, anteriores ? anteriores.valores : {});
        // Detalle de la fila (ej. los tambos del camión)
        var det = null;
        if (camposDet.length && (f.detalle || !previa)) {
          var existentesDet = previa ? (detPorPadre[anteriores.id] || []) : [];
          var nd = normalizarLineas_(cfg, camposDet, f.detalle || [], nombreFila + ', ' + pl.nombreDetalle.toLowerCase(), existentesDet);
          if (nd.errores.length) throw errorUsuario_(nd.errores.join('; '));
          if (!nd.limpias.length && camposDet.some(function (c) { return c.obligatorio; })) {
            throw errorUsuario_(nombreFila + ': cargá al menos un ' + campoItemDet.etiqueta.toLowerCase() + ' en "' + pl.nombreDetalle + '".');
          }
          det = { existentes: existentesDet, limpias: nd.limpias, cambia: lineasCambian_(camposDet, existentesDet, nd.limpias) };
        }
        // Valores calculados: no se escriben, se calculan
        camposFila.forEach(function (c) {
          if (!c.vieneDe) return;
          if (c.vieneDe.indexOf('detalle.') === 0) {
            limpio[c.id] = det ? calcularDesdeDetalle_(c, det.limpias) : (anteriores ? anteriores.valores[c.id] : '');
          } else {
            var v = (calculados[c.id] || {})[nombreFila.toLowerCase()];
            limpio[c.id] = v === undefined ? '' : v;
          }
        });
        controlarHoras_(camposFila, limpio, anteriores ? anteriores.valores : {}, op, ses, nombreFila);
        controlarFirmas_(camposFila, limpio, anteriores ? anteriores.valores : {}, op, ses, nombreFila);
        if (previa) {
          var puede = puedeEditar_(anteriores, ctx);
          if (!puede && ((det && det.cambia) || !soloFirma_(camposFila, anteriores, limpio))) {
            throw errorUsuario_(nombreFila + ': ' + (!abierto ? 'ese día está cerrado.' : 'no podés modificar este registro (lo cargó ' + anteriores.creadoPor + ').'));
          }
          cambios.push({ previa: previa, anteriores: anteriores, limpio: limpio, nombreFila: nombreFila, det: det });
        } else {
          var item = '';
          if (pl.forma === 'por_item') {
            item = activos.filter(function (a) { return a.toLowerCase() === nombreFila.toLowerCase(); })[0];
            if (!item) throw errorUsuario_(nombreFila + ': no está en la lista de ' + pl.listaBase + ' (o fue dado de baja).');
            var ya = porItem[item.toLowerCase()];
            if (ya) {
              throw errorUsuario_(item + ': ya fue cargado ese día por ' + texto_(ya.valores[mc.mapa['Creado por']]) +
                '. Recargá la planilla para verlo.', 'CONFLICTO');
            }
            porItem[item.toLowerCase()] = { valores: [] };
          }
          if (pl.forma === 'control') {
            // Lista de control: un solo registro por día (si dos tablets la completan a la vez, el segundo tiene que recargar).
            var hecha = existentes.filter(function (e) { return texto_(e.valores[mc.mapa['Estado']]) !== 'Anulado'; })[0];
            if (hecha || nuevas.length) {
              throw errorUsuario_('Esta lista ya fue completada ese día' + (hecha ? ' por ' + texto_(hecha.valores[mc.mapa['Creado por']]) : '') +
                '. Recargá la planilla para verla.', 'CONFLICTO');
            }
          }
          if (marcar) limpio[marcar.campo.id] = marcar.hora; // hora con botón en un registro nuevo
          nuevas.push({ item: item, limpio: limpio, nombreFila: nombreFila, det: det, id: generarId_() });
        }
      } catch (err) {
        if (!err.esUsuario) throw err;
        errores.push(err.message);
      }
    });

    /* --- encabezado (ej. Observaciones del día) --- */
    var enc = null;
    if (camposEnc.length && p.encabezado) {
      var shE = hojaRegistros_(pl.hoja + '_Encabezado', camposEnc.map(function (c) { return c.etiqueta; }));
      var mcE = asegurarColumnas_(shE, ['ID', 'Fecha'].concat(camposEnc.map(function (c) { return c.etiqueta; }), COLS_AUDITORIA));
      var previaE = filasDeFecha_(shE, mcE.mapa, clave)[0] || null;
      try {
        var antE = previaE ? filaParaCliente_(previaE, mcE.mapa, null, camposEnc) : null;
        var limpioE = normalizarValores_(cfg, camposEnc, p.encabezado.valores || {}, 'Datos del día', antE ? antE.valores : {});
        if (!abierto) throw errorUsuario_('Los datos de ese día están cerrados.');
        if (antE) {
          if (String(p.encabezado.marca) !== String(antE.marca)) {
            throw errorUsuario_('Otra persona modificó los datos del día recién. Recargá la planilla.', 'CONFLICTO');
          }
        }
        enc = { sh: shE, mc: mcE, previa: previaE, anteriores: antE, limpio: limpioE };
      } catch (err) {
        if (!err.esUsuario) throw err;
        errores.push(err.message);
      }
    }

    /* --- lista del día (ej. insumos de la R-008) --- */
    var lis = null;
    if (camposLis.length && p.lista) {
      try {
        if (!abierto) throw errorUsuario_('Ese día está cerrado.');
        var sl = leerSublista_(pl, 'lista', camposLis, clave);
        if (String(p.lista.marca) !== String(marcaLista_(sl.lineas))) {
          throw errorUsuario_('Otra persona cambió "' + pl.nombreLista + '" recién. Recargá la planilla.', 'CONFLICTO');
        }
        var vivasL = sl.lineas.filter(function (l) { return l.estado !== 'Anulado'; });
        var nl = normalizarLineas_(cfg, camposLis, p.lista.lineas || [], pl.nombreLista, vivasL);
        if (nl.errores.length) throw errorUsuario_(nl.errores.join('; '));
        if (pl.id === PLANILLA_PRODUCCION) revisarFechasSalida_(nl.limpias);
        lis = { h: { sh: sl.sh, mc: sl.mc }, existentes: vivasL, limpias: nl.limpias };
      } catch (err) {
        if (!err.esUsuario) throw err;
        errores.push(err.message);
      }
    }

    if (pl.vista === VISTA_MAPA_SALADO && nuevas.length) controlarPiletas_(pl, camposFila, clave, nuevas, errores);

    if (errores.length) {
      throw errorUsuario_('No se guardó nada. Revisá:\n• ' + errores.join('\n• '),
        errores.some(function (m) { return m.indexOf('Recargá') >= 0; }) ? 'CONFLICTO' : 'VALIDACION');
    }

    /* --- escribir filas nuevas (todas juntas) --- */
    if (nuevas.length) {
      var filasNuevas = nuevas.map(function (n) {
        var fila = new Array(mc.ancho).fill('');
        fila[mc.mapa['ID']] = n.id;
        fila[mc.mapa['Fecha']] = claveADate_(clave);
        if (pl.forma === 'por_item') fila[mc.mapa[pl.etiquetaItem]] = n.item;
        camposFila.forEach(function (c) { fila[mc.mapa[c.etiqueta]] = n.limpio[c.id]; });
        fila[mc.mapa['Creado por']] = op.nombre;
        fila[mc.mapa['Creado el']] = ahora;
        fila[mc.mapa['Cargado desde']] = ses.email;
        fila[mc.mapa['Estado']] = 'Abierto';
        juntarAlertas_(camposFila, n.limpio, {}, n.nombreFila, alertas);
        return fila;
      });
      var desde = sh.getLastRow() + 1;
      sh.getRange(desde, 1, filasNuevas.length, mc.ancho).setValues(filasNuevas);
      sh.getRange(desde, mc.mapa['Fecha'] + 1, filasNuevas.length, 1).setNumberFormat('dd/MM/yyyy');
      sh.getRange(desde, mc.mapa['Creado el'] + 1, filasNuevas.length, 1).setNumberFormat('dd/MM/yyyy HH:mm');
      guardadas += filasNuevas.length;
      if (marcar) {
        marcar.id = nuevas[0].id;
        historial.push([ahora, usuarioTexto, pl.codigo, marcar.id, marcar.campo.etiqueta, '', marcar.hora, 'Marcada con el botón']);
      }
      nuevas.forEach(function (n) {
        if (n.det && n.det.limpias.length) {
          escribirSublista_(hD, pl, camposDet, clave, n.id, [], n.det.limpias, op, ses, ahora, historial, usuarioTexto, motivo, false);
        }
      });
      cambioDependientes = cambioDependientes || nuevas.some(function (n) { return n.det; });
    }

    /* --- registros anulados (no se borran: quedan marcados y en el historial) --- */
    anulaciones.forEach(function (a) {
      var fila = a.previa.valores.slice();
      while (fila.length < mc.ancho) fila.push('');
      fila[mc.mapa['Estado']] = 'Anulado';
      fila[mc.mapa['Modificado por']] = op.nombre;
      fila[mc.mapa['Modificado el']] = ahora;
      sh.getRange(a.previa.fila, 1, 1, mc.ancho).setValues([fila]);
      historial.push([ahora, usuarioTexto, pl.codigo, a.anteriores.id, 'Estado', a.anteriores.estado, 'Anulado', motivo]);
      guardadas++;
      cambioDependientes = cambioDependientes || camposDet.length > 0;
    });

    /* --- correcciones de filas existentes (con historial) --- */
    cambios.forEach(function (c) {
      var hubo = escribirCambios_(sh, mc, c.previa, c.anteriores, c.limpio, camposFila, op, ahora,
        historial, pl, usuarioTexto, motivo);
      if (c.det && c.det.cambia) {
        escribirSublista_(hD, pl, camposDet, clave, c.anteriores.id, c.det.existentes, c.det.limpias, op, ses, ahora, historial, usuarioTexto, motivo, true);
        if (!hubo) tocarFila_(sh, mc, c.previa, op, ahora); // así otra tablet sabe que cambió
        hubo = true;
        cambioDependientes = true;
      }
      if (hubo) {
        juntarAlertas_(camposFila, c.limpio, c.anteriores.valores, c.nombreFila, alertas);
        guardadas++;
      }
    });
    if (camposDet.length && cambios.some(function (c) {
      return camposFila.some(function (x) { return comparable_(c.anteriores.valores[x.id]) !== comparable_(c.limpio[x.id]); });
    })) cambioDependientes = true;

    /* --- encabezado --- */
    if (enc) {
      var hayDatos = camposEnc.some(function (c) { return enc.limpio[c.id] !== ''; });
      if (enc.previa) {
        if (escribirCambios_(enc.sh, enc.mc, enc.previa, enc.anteriores, enc.limpio, camposEnc, op, ahora,
          historial, pl, usuarioTexto, motivo)) {
          guardadas++;
          juntarAlertas_(camposEnc, enc.limpio, enc.anteriores.valores, 'Datos del día', alertas);
        }
      } else if (hayDatos) {
        var filaE = new Array(enc.mc.ancho).fill('');
        filaE[enc.mc.mapa['ID']] = generarId_();
        filaE[enc.mc.mapa['Fecha']] = claveADate_(clave);
        camposEnc.forEach(function (c) { filaE[enc.mc.mapa[c.etiqueta]] = enc.limpio[c.id]; });
        filaE[enc.mc.mapa['Creado por']] = op.nombre;
        filaE[enc.mc.mapa['Creado el']] = ahora;
        filaE[enc.mc.mapa['Cargado desde']] = ses.email;
        filaE[enc.mc.mapa['Estado']] = 'Abierto';
        var fE = enc.sh.getLastRow() + 1;
        enc.sh.getRange(fE, 1, 1, enc.mc.ancho).setValues([filaE]);
        enc.sh.getRange(fE, enc.mc.mapa['Fecha'] + 1).setNumberFormat('dd/MM/yyyy');
        guardadas++;
        juntarAlertas_(camposEnc, enc.limpio, {}, 'Datos del día', alertas);
      }
    }

    if (lis && lineasCambian_(camposLis, lis.existentes, lis.limpias)) {
      escribirSublista_(lis.h, pl, camposLis, clave, '', lis.existentes, lis.limpias, op, ses, ahora, historial, usuarioTexto, motivo,
        lis.existentes.length > 0);
      guardadas++;
    }

    // Planillas que toman datos de esta (ej. la R-002 toma litros y silo de la R-001)
    if (cambioDependientes) actualizarDependientes_(cfg, pl, clave, ahora, historial, usuarioTexto);

    if (historial.length) {
      var shH = hoja_(HOJAS.HISTORIAL);
      shH.getRange(shH.getLastRow() + 1, 1, historial.length, historial[0].length).setValues(historial);
    }
    SpreadsheetApp.flush();
  } finally {
    candado.releaseLock();
  }

  var emailEnviado = enviarAlertas_(pl, clave, alertas, op, ses);
  var datos = accAbrirPlanilla_({ planillaId: pl.id, fecha: clave, operador: p.operador }, ses);
  datos.guardadas = guardadas;
  datos.alertas = alertas;
  datos.emailAlertaEnviado = emailEnviado;
  return datos;
}

/** Escribe los valores que cambiaron en una fila y anota cada cambio en el historial. */
function escribirCambios_(sh, mc, previa, anteriores, limpio, campos, op, ahora, historial, pl, usuarioTexto, motivo) {
  var fila = previa.valores.slice();
  while (fila.length < mc.ancho) fila.push('');
  var hubo = false;
  campos.forEach(function (c) {
    var antes = comparable_(anteriores.valores[c.id]);
    var despues = comparable_(limpio[c.id]);
    if (antes === despues) return;
    hubo = true;
    fila[mc.mapa[c.etiqueta]] = limpio[c.id];
    historial.push([ahora, usuarioTexto, pl.codigo, anteriores.id, c.etiqueta, antes, despues, texto_(motivo)]);
  });
  if (!hubo) return false;
  fila[mc.mapa['Modificado por']] = op.nombre;
  fila[mc.mapa['Modificado el']] = ahora;
  sh.getRange(previa.fila, 1, 1, mc.ancho).setValues([fila]);
  return true;
}

function comparable_(v) {
  if (v instanceof Date) return fechaClave_(v);
  if (v === null || v === undefined) return '';
  return String(v);
}

/* ---------- Firmas posteriores ---------- */

/** Horas con botón: al guardar no se pueden escribir, cambiar ni borrar (solo un administrador). Se marcan con accMarcarHora_. */
function controlarHoras_(campos, limpio, anteriores, op, ses, nombreFila) {
  if (esAdmin_(op, ses)) return;
  campos.forEach(function (c) {
    if (c.horaBoton && comparable_(limpio[c.id]) !== comparable_(anteriores[c.id])) {
      throw errorUsuario_(nombreFila + ': "' + c.etiqueta + '" se marca con el botón, no se puede escribir ni cambiar. Si está mal, avisale a un administrador.');
    }
  });
}

/** Marca una hora con el reloj del servidor en un registro de hoy; si es nuevo (p.nueva), con el mismo toque lo guarda. Una vez marcada, solo la corrige un administrador. */
function accMarcarHora_(p, ses) {
  var cfg = config_();
  var pl = planillaPermitida_(cfg, p.planillaId, ses);
  var op = operador_(p, ses);
  operarioDelSector_(pl, op, ses);
  var clave = hoyClave_();
  if (p.fecha && String(p.fecha) !== clave) throw errorUsuario_('Ya cambió el día: esa planilla está cerrada. Avisale a un administrador para completar la hora.');
  var campos = camposDe_(cfg, pl.id, 'fila');
  var c = campos.filter(function (x) { return x.id === String(p.campo) && x.horaBoton; })[0];
  if (!c) throw errorUsuario_('Esa hora no se marca con botón. Recargá la planilla.');
  var ahora = new Date(); // la hora la pone el servidor, no la tablet
  if (!p.id) {
    if (pl.forma !== 'filas' || !p.nueva) throw errorUsuario_('Guardá primero el registro para marcar la hora.');
    if (!campoVisible_(c, p.nueva)) throw errorUsuario_('"' + c.etiqueta + '" no corresponde en este registro.');
    var marcar = { campo: c, hora: Utilities.formatDate(ahora, zona_(), 'HH:mm') };
    var guardado = accGuardarPlanilla_({ planillaId: pl.id, fecha: clave, operador: p.operador, filas: [{ valores: p.nueva }], encabezado: p.encabezado || null }, ses, marcar);
    guardado.marcada = { id: marcar.id, campo: c.id, hora: marcar.hora };
    return guardado;
  }
  var marcada, alertas = [];
  var candado = LockService.getScriptLock();
  if (!candado.tryLock(30000)) throw errorUsuario_('El sistema está ocupado guardando otra planilla. Esperá unos segundos y probá de nuevo.');
  try {
    var sh = hojaRegistros_(pl.hoja, etiquetasDe_(pl, campos));
    var mc = asegurarColumnas_(sh, ['ID', 'Fecha'].concat(etiquetasDe_(pl, campos), COLS_AUDITORIA));
    var previa = filasDeFecha_(sh, mc.mapa, clave).filter(function (e) { return texto_(e.valores[mc.mapa['ID']]) === String(p.id); })[0];
    if (!previa) throw errorUsuario_('Ese registro ya no está en la planilla de hoy. Recargala.');
    var ant = filaParaCliente_(previa, mc.mapa, pl, campos);
    if (!puedeEditar_(ant, { op: op, ses: ses, esHoy: true, abierto: true, pl: pl })) throw errorUsuario_('No podés marcar la hora en este registro.');
    if (!campoVisible_(c, ant.valores)) throw errorUsuario_('"' + c.etiqueta + '" no corresponde en este registro.');
    if (comparable_(ant.valores[c.id]) !== '') throw errorUsuario_('"' + c.etiqueta + '" ya estaba marcada: ' + comparable_(ant.valores[c.id]) + '. Recargá la planilla para verla.', 'CONFLICTO');
    var limpio = {};
    campos.forEach(function (x) { limpio[x.id] = ant.valores[x.id]; });
    limpio[c.id] = Utilities.formatDate(ahora, zona_(), 'HH:mm');
    var historial = [];
    escribirCambios_(sh, mc, previa, ant, limpio, campos, op, ahora, historial, pl, op.nombre + ' (' + ses.email + ')', 'Marcada con el botón');
    var shH = hoja_(HOJAS.HISTORIAL);
    shH.getRange(shH.getLastRow() + 1, 1, historial.length, historial[0].length).setValues(historial);
    SpreadsheetApp.flush();
    juntarAlertas_(campos, limpio, ant.valores, 'Registro 1', alertas);
    marcada = { id: ant.id, campo: c.id, hora: limpio[c.id], marcaAnterior: ant.marca };
  } finally {
    candado.releaseLock();
  }
  var datos = accAbrirPlanilla_({ planillaId: pl.id, fecha: clave, operador: p.operador }, ses);
  datos.marcada = marcada;
  datos.alertas = alertas;
  datos.emailAlertaEnviado = enviarAlertas_(pl, clave, alertas, op, ses);
  return datos;
}

/** Un operario solo puede firmar con su propio nombre (el que se identificó con PIN). */
function controlarFirmas_(campos, limpio, anteriores, op, ses, nombreFila) {
  if (esAdmin_(op, ses)) return;
  campos.forEach(function (c) {
    if (!c.firmaPosterior) return;
    var v = comparable_(limpio[c.id]), antes = comparable_(anteriores[c.id]);
    if (v === antes) return;
    if (antes !== '') throw errorUsuario_(nombreFila + ': "' + c.etiqueta + '" ya está firmado por ' + antes + '. Solo un administrador puede cambiarlo.');
    if (v !== op.nombre) {
      throw errorUsuario_(nombreFila + ': "' + c.etiqueta + '" solo lo puede firmar ' + v + ' con su propio PIN.');
    }
  });
}

/** True si lo único que cambia son firmas posteriores que estaban vacías. */
function soloFirma_(campos, anteriores, limpio) {
  if (anteriores.estado === 'Anulado') return false;
  var hubo = false;
  var otros = campos.some(function (c) {
    var antes = comparable_(anteriores.valores[c.id]), despues = comparable_(limpio[c.id]);
    if (antes === despues) return false;
    if (c.firmaPosterior && antes === '') { hubo = true; return false; }
    return true;
  });
  return hubo && !otros;
}

/* ---------- Validación de valores ---------- */

/** "Mostrar si": el campo se usa solo cuando otro campo de la fila tiene cierto valor. */
function campoVisible_(c, valores) {
  if (!c.mostrarSi) return true;
  var v = valores[c.mostrarSi.campo];
  return String(v === null || v === undefined ? '' : v).trim().toLowerCase() === c.mostrarSi.valor.toLowerCase();
}

/** Revisa y convierte los valores de una fila según el tipo de cada campo. */
function normalizarValores_(cfg, campos, valores, nombreFila, anteriores) {
  var limpio = {};
  var errores = [];
  campos.forEach(function (c) {
    var crudo = valores[c.id];
    var s = crudo === null || crudo === undefined ? '' : String(crudo).trim();
    if (c.vieneDe) { limpio[c.id] = ''; return; } // se calcula solo (ver Sublistas.js)
    if (!campoVisible_(c, valores)) { limpio[c.id] = ''; return; } // no corresponde: queda vacío
    if (s === '') {
      if (c.obligatorio) errores.push('falta "' + c.etiqueta + '"');
      limpio[c.id] = '';
      return;
    }
    try {
      limpio[c.id] = convertirValor_(cfg, c, s, anteriores[c.id]);
    } catch (err) {
      if (!err.esUsuario) throw err;
      errores.push(err.message);
    }
  });
  faltanGrupos_(campos, limpio).forEach(function (etiquetas) {
    errores.push('completá ' + etiquetas.map(function (e) { return '"' + e + '"'; }).join(' o '));
  });
  if (errores.length) throw errorUsuario_(nombreFila + ': ' + errores.join('; '));
  return limpio;
}

/** Grupos "Uno de" sin ningún campo completo: devuelve, por grupo, las etiquetas de sus campos. */
function faltanGrupos_(campos, valores) {
  var grupos = {}, orden = [];
  campos.forEach(function (c) {
    if (!c.grupo || !campoVisible_(c, valores)) return;
    if (!grupos[c.grupo]) { grupos[c.grupo] = { etiquetas: [], alguno: false }; orden.push(c.grupo); }
    grupos[c.grupo].etiquetas.push(c.etiqueta);
    var v = valores[c.id];
    if (v !== '' && v !== null && v !== undefined) grupos[c.grupo].alguno = true;
  });
  return orden.filter(function (g) { return !grupos[g].alguno; }).map(function (g) { return grupos[g].etiquetas; });
}

function convertirValor_(cfg, c, s, anterior) {
  switch (c.tipo) {
    case 'numero':
      var n = leerNumero_(s, c.decimales);
      if (n === null) {
        throw errorUsuario_('"' + c.etiqueta + '" tiene que ser un número' + (c.decimales === 0 ? ' entero' : ''));
      }
      return n;
    case 'fecha':
      var f = fechaClave_(s);
      if (!f) throw errorUsuario_('"' + c.etiqueta + '" no es una fecha válida');
      return claveADate_(f);
    case 'hora':
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(s)) throw errorUsuario_('"' + c.etiqueta + '" no es una hora válida');
      return s;
    case 'lista':
      if (c.varios) return convertirVarios_(cfg, c, s, anterior);
      var permitidas = opcionesActivas_(cfg, c);
      var ok = permitidas.filter(function (o) { return o.toLowerCase() === s.toLowerCase(); })[0];
      if (ok) return ok;
      if (anterior && String(anterior).toLowerCase() === s.toLowerCase()) return String(anterior);
      throw errorUsuario_('"' + s + '" no es una opción válida de "' + c.etiqueta + '"');
    case 'si_no':
    case 'cumple':
    case 'neg_pos':
      var op = TIPOS_OPCIONES[c.tipo].filter(function (o) { return o.toLowerCase() === s.toLowerCase(); })[0];
      if (!op) throw errorUsuario_('"' + c.etiqueta + '" tiene que ser ' + TIPOS_OPCIONES[c.tipo].join(' o '));
      return op;
    default: // texto y texto_largo
      return s.slice(0, 2000);
  }
}

/** "Juan, Ana": cada uno tiene que ser una opción válida (o haber estado ya en el registro); sin repetidos. */
function convertirVarios_(cfg, c, s, anterior) {
  var permitidas = opcionesActivas_(cfg, c).concat(partesVarios_(anterior));
  var elegidos = [];
  partesVarios_(s).forEach(function (x) {
    var ok = permitidas.filter(function (o) { return o.toLowerCase() === x.toLowerCase(); })[0];
    if (!ok) throw errorUsuario_('"' + x + '" no es una opción válida de "' + c.etiqueta + '"');
    if (elegidos.indexOf(ok) < 0) elegidos.push(ok);
  });
  if (!elegidos.length && c.obligatorio) throw errorUsuario_('falta "' + c.etiqueta + '"');
  return elegidos.join(', ');
}

function partesVarios_(v) {
  return texto_(v).split(',').map(function (x) { return x.trim(); }).filter(String);
}

/**
 * Lee números con coma o punto decimal. Si el campo es entero (Decimales = 0),
 * "1.500" o "1,500" se leen como mil quinientos.
 */
function leerNumero_(s, decimales) {
  s = String(s).trim().replace(/\s/g, '');
  if (decimales === 0) {
    s = s.replace(/[.,](?=\d{3}(?!\d))/g, '');
    return /^-?\d+$/.test(s) ? Number(s) : null;
  }
  if (!/^-?\d+([.,]\d+)?$/.test(s)) return null;
  return Number(s.replace(',', '.'));
}

/** Texto del rango de un campo: "entre 5,1 y 5,4", "mínimo 5,1" o "máximo 5,4". */
function rangoTexto_(c) {
  var n = function (x) { return String(x).replace('.', ','); };
  return c.min !== null && c.max !== null ? 'entre ' + n(c.min) + ' y ' + n(c.max) : (c.min !== null ? 'mínimo ' + n(c.min) : 'máximo ' + n(c.max));
}

/** Lo que se compara con el rango: el número, o en una hora los minutos desde la etapa anterior. null si no se puede calcular. */
function valorParaRango_(c, valores) {
  if (c.tipo === 'numero') return typeof valores[c.id] === 'number' ? valores[c.id] : null;
  if (c.tipo !== 'hora' || !c.medirDesde) return null;
  var min = function (h) { var m = /^(\d{1,2}):(\d{2})$/.exec(comparable_(h)); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  var a = min(valores[c.medirDesde]), b = min(valores[c.id]);
  return a === null || b === null ? null : b - a;
}

function fueraDeRango_(c, valores) {
  var v = c.avisaRango ? valorParaRango_(c, valores) : null;
  return v !== null && ((c.min !== null && v < c.min) || (c.max !== null && v > c.max));
}

function juntarAlertas_(campos, nuevos, anteriores, nombreFila, alertas) {
  campos.forEach(function (c) {
    if (fueraDeRango_(c, nuevos) && valorParaRango_(c, anteriores) !== valorParaRango_(c, nuevos)) {
      // en registros sin nombre propio (ej. R-008) se aclara cuál es con los dos primeros datos: "N° de tina 3, Tipo de queso Sardo"
      var cual = !/^Registro \d+$/.test(nombreFila) ? nombreFila : campos.slice(0, 2).map(function (x) { return x.etiqueta + ' ' + comparable_(nuevos[x.id]); }).join(', ');
      var valor = comparable_(nuevos[c.id]).replace('.', ',');
      var texto = c.etiqueta + ' ' + valor + ' fuera de rango (' + rangoTexto_(c) + ')';
      if (c.tipo === 'hora') {
        var desde = campos.filter(function (x) { return x.id === c.medirDesde; })[0];
        texto = c.etiqueta + ' ' + valor + ': ' + valorParaRango_(c, nuevos) + ' min desde "' + (desde ? desde.etiqueta : c.medirDesde) + '", fuera de rango (' + rangoTexto_(c) + ' min)';
      }
      alertas.push({ item: nombreFila, campo: c.etiqueta, valor: valor, texto: texto + ' – ' + cual });
    }
    if (!c.alertaSi) return;
    var v = comparable_(nuevos[c.id]);
    if (v.toLowerCase() !== c.alertaSi.toLowerCase()) return;
    if (comparable_(anteriores[c.id]).toLowerCase() === v.toLowerCase()) return; // ya estaba avisado
    alertas.push({ item: nombreFila, campo: c.etiqueta, valor: v, texto: c.etiqueta + ' ' + v.toUpperCase() + ' en ' + nombreFila });
  });
}

function enviarAlertas_(pl, clave, alertas, op, ses) {
  if (!alertas.length) return false;
  var emails = usuarios_().filter(function (u) { return u.activo && u.rol === 'Administrador' && u.email; })
    .map(function (u) { return u.email; });
  if (!emails.length) return false;
  try {
    var fecha = Utilities.formatDate(claveADate_(clave), zona_(), 'dd/MM/yyyy');
    var cuerpo = 'Se registró una alerta en la planilla ' + pl.codigo + ' – ' + pl.nombre + '.\n\n' +
      'Fecha de la planilla: ' + fecha + '\n' +
      'Cargó: ' + op.nombre + ' (desde la cuenta ' + ses.email + ')\n' +
      'Hora del aviso: ' + Utilities.formatDate(new Date(), zona_(), 'dd/MM/yyyy HH:mm') + '\n\n' +
      alertas.map(function (a) { return '⚠ ' + a.texto; }).join('\n') +
      '\n\nEste aviso lo envía automáticamente la app ' + AJUSTES.APP_NOMBRE + '.';
    MailApp.sendEmail(emails.join(','), '⚠ Alerta ' + pl.codigo + ': ' + alertas[0].texto, cuerpo);
    return true;
  } catch (err) {
    console.error('No se pudo enviar el email de alerta: ' + err);
    return false;
  }
}

/* ---------- Ayudas ---------- */

function planillaPermitida_(cfg, id, ses) {
  var pl = planillasVisibles_(cfg, ses).filter(function (x) { return x.id === id; })[0];
  if (!pl) throw errorUsuario_('Esa planilla no existe, está dada de baja o no corresponde a esta tablet.', 'PERMISO');
  if (FORMAS.indexOf(pl.forma) < 0) throw errorUsuario_('Esta forma de planilla todavía no está disponible en la app.');
  return pl;
}

function camposDe_(cfg, planillaId, nivel) {
  return cfg.campos.filter(function (c) { return c.planilla === planillaId && c.activo && c.nivel === nivel; });
}

function etiquetasDe_(pl, campos) {
  var e = campos.map(function (c) { return c.etiqueta; });
  return pl.forma === 'por_item' ? [pl.etiquetaItem].concat(e) : e;
}

function itemsActivos_(cfg, pl) {
  return (cfg.listas[pl.listaBase] || []).filter(function (i) { return i.activo; });
}

function opcionesActivas_(cfg, c) {
  if (c.tipo !== 'lista') return TIPOS_OPCIONES[c.tipo] || [];
  if (cfg.listas[c.lista]) {
    var nombres = cfg.listas[c.lista].filter(function (i) { return i.activo; }).map(function (i) { return i.nombre; });
    if (c.lista === 'Responsables') return responsablesDelSector_(cfg, c, nombres);
    if (c.lista === 'Empleados') return empleadosYResponsables_(cfg, c, nombres);
    return nombres;
  }
  // Valores fijos separados por coma ("Bueno, Malo"); si no tiene comas es una lista todavía vacía.
  if (c.lista.indexOf(',') < 0) return [];
  return c.lista.split(',').map(function (x) { return x.trim(); }).filter(String);
}

/** Empleados (no usan la app, no tienen PIN) más los responsables del sector, en orden alfabético.
 *  Si alguien está en las dos listas aparece una sola vez, aunque el nombre esté escrito en otro orden o con minúsculas. */
function empleadosYResponsables_(cfg, c, empleados) {
  var clave = function (n) {
    return n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/).filter(String).sort().join(' ');
  };
  var responsables = (cfg.listas['Responsables'] || []).filter(function (i) { return i.activo; }).map(function (i) { return i.nombre; });
  var vistos = {};
  return empleados.concat(responsablesDelSector_(cfg, c, responsables)).filter(function (n) {
    var k = clave(n);
    if (vistos[k]) return false;
    return (vistos[k] = true);
  }).sort(function (a, b) { return a.localeCompare(b, 'es'); });
}

/** Responsables: solo las personas activas del sector de la planilla (o con "Todos").
 *  Un nombre agregado a mano en Listas que no es una persona de la app se muestra siempre. */
function responsablesDelSector_(cfg, c, nombres) {
  var pl = cfg.planillas.filter(function (p) { return p.id === c.planilla; })[0];
  var porNombre = {};
  usuarios_().forEach(function (u) { porNombre[u.nombre.toLowerCase()] = u; });
  return nombres.filter(function (n) {
    var u = porNombre[n.toLowerCase()];
    return !u || (u.activo && (!pl || enSector_(u.sectores, pl.sector)));
  });
}

function campoParaCliente_(cfg, c, usados) {
  var opciones = opcionesActivas_(cfg, c).slice();
  if (c.tipo === 'lista') {
    if (c.varios) usados = usados.reduce(function (todos, u) { return todos.concat(partesVarios_(u)); }, []);
    usados.forEach(function (u) {
      if (u && opciones.indexOf(String(u)) < 0) opciones.push(String(u)); // valor viejo dado de baja
    });
  }
  return {
    id: c.id, etiqueta: c.etiqueta, tipo: c.tipo, opciones: opciones, obligatorio: c.obligatorio, grupo: c.grupo,
    suma: c.suma, min: c.min, max: c.max, decimales: c.decimales, alertaSi: c.alertaSi,
    valorInicial: c.valorInicial, nivel: c.nivel, mostrarSi: c.mostrarSi, firmaPosterior: c.firmaPosterior, vieneDe: c.vieneDe, seccion: c.seccion, varios: c.varios, horaBoton: c.horaBoton, avisaRango: c.avisaRango, medirDesde: c.medirDesde,
    fijas: c.tipo === 'lista' && !cfg.listas[c.lista] // opciones escritas en el campo (ej. "Bueno, Malo"), no una lista
  };
}

function filaParaCliente_(e, mapa, pl, campos) {
  var v = e.valores;
  var leer = function (nombre) { return nombre in mapa ? v[mapa[nombre]] : ''; };
  var valores = {};
  campos.forEach(function (c) {
    var x = leer(c.etiqueta);
    if (x instanceof Date) x = c.tipo === 'hora' ? Utilities.formatDate(x, zona_(), 'HH:mm') : fechaClave_(x);
    valores[c.id] = x === null || x === undefined ? '' : x;
  });
  var creadoEl = leer('Creado el'), modificadoEl = leer('Modificado el');
  var marca = modificadoEl instanceof Date ? modificadoEl.getTime() : (creadoEl instanceof Date ? creadoEl.getTime() : 0);
  return {
    id: texto_(leer('ID')),
    item: pl && pl.forma === 'por_item' ? texto_(leer(pl.etiquetaItem)) : '',
    valores: valores,
    creadoPor: texto_(leer('Creado por')), creadoEl: momentoTexto_(creadoEl),
    modificadoPor: texto_(leer('Modificado por')), modificadoEl: momentoTexto_(modificadoEl),
    estado: texto_(leer('Estado')) || 'Abierto', marca: marca
  };
}

/**
 * Reglas para corregir:
 *  - nada anulado, y nada de un día cerrado (salvo que un administrador lo haya reabierto hoy);
 *  - el administrador, todo lo abierto;
 *  - el operario, lo suyo del mismo día; o cualquier fila del día si la planilla es de edición compartida (ej. R-008).
 */
function puedeEditar_(f, ctx) {
  if (f.estado === 'Anulado' || !ctx.abierto) return false;
  if (esAdmin_(ctx.op, ctx.ses)) return true;
  if (!ctx.esHoy) return false;
  return ctx.pl.compartida || f.creadoPor === ctx.op.nombre;
}

/** Anular un registro libre: quien lo cargó (el mismo día) o un administrador, con el día abierto. */
function puedeAnular_(f, ctx) {
  if (ctx.pl.forma === 'por_item' || f.estado === 'Anulado' || !ctx.abierto) return false;
  if (esAdmin_(ctx.op, ctx.ses)) return true;
  return ctx.esHoy && f.creadoPor === ctx.op.nombre;
}

/** Marca una fila como modificada (sin cambiar sus valores). */
function tocarFila_(sh, mc, previa, op, ahora) {
  sh.getRange(previa.fila, mc.mapa['Modificado por'] + 1).setValue(op.nombre);
  sh.getRange(previa.fila, mc.mapa['Modificado el'] + 1).setValue(ahora);
}

/** En una tablet con varios sectores (ej. Tinas y Pasteurizador), cada persona carga solo las planillas de sus sectores. */
function operarioDelSector_(pl, op, ses) {
  if (ses.tipo !== 'tablet') return;
  var u = usuarios_().filter(function (x) { return x.id === op.id; })[0];
  if (u && !enSector_(u.sectores, pl.sector)) {
    throw errorUsuario_(u.nombre + ' no trabaja en ' + pl.sector + ', así que no puede cargar la ' + pl.codigo +
      '. Si tiene que hacerlo, pedile a un administrador que le agregue el sector.', 'PERMISO');
  }
}

/** Solo cuenta como administrador quien entró con su propio Gmail (no con PIN en una tablet). */
function esAdmin_(op, ses) {
  return ses.tipo === 'admin';
}

function validarFecha_(fecha) {
  var clave = fechaClave_(fecha || hoyClave_());
  if (!clave) throw errorUsuario_('La fecha no es válida.');
  if (clave > hoyClave_()) throw errorUsuario_('No se puede cargar una fecha futura.');
  return clave;
}
