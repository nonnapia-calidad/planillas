/**
 * Motor de planillas: arma cada planilla según la configuración del Sheet
 * (Config_Planillas, Config_Campos y Listas) y guarda los registros.
 * Formas disponibles:
 *  - "por_item": una fila por cada ítem de una lista (ej. R-002, una fila por tambo).
 *  - "filas": registros libres; se agrega una fila cada vez que pasa algo (ej. R-003, cada insumo recibido).
 */

/** Formas de planilla que la app sabe mostrar. */
var FORMAS = ['por_item', 'filas'];

/* ---------- Lista de planillas con su estado del día ---------- */

function accEstado_(p, ses) {
  var cfg = config_();
  var hoy = hoyClave_();
  var planillas = planillasVisibles_(cfg, ses).map(function (pl) {
    return { id: pl.id, codigo: pl.codigo, nombre: pl.nombre, sector: pl.sector, forma: pl.forma, hoy: estadoDelDia_(cfg, pl, hoy) };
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
    var s = String(ses.sector || '').toLowerCase();
    return s === 'todos' || s === pl.sector.toLowerCase();
  });
}

function estadoDelDia_(cfg, pl, clave) {
  var cargados = contarFecha_(pl.hoja, clave);
  if (pl.forma === 'por_item') {
    var total = itemsActivos_(cfg, pl).length;
    return {
      cargados: cargados, total: total, pendiente: cargados === 0, completa: total > 0 && cargados >= total,
      texto: cargados === 0 ? 'Pendiente hoy' : cargados + ' de ' + total + ' cargados hoy'
    };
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
  var clave = validarFecha_(p.fecha);
  var esHoy = clave === hoyClave_();
  var camposFila = camposDe_(cfg, pl.id, 'fila');
  var camposEnc = camposDe_(cfg, pl.id, 'encabezado');

  var sh = hojaRegistros_(pl.hoja, etiquetasDe_(pl, camposFila));
  var mc = mapaColumnas_(sh);
  var filas = filasDeFecha_(sh, mc.mapa, clave).map(function (e) {
    var f = filaParaCliente_(e, mc.mapa, pl, camposFila);
    f.puedeEditar = puedeEditar_(f, op, ses, esHoy);
    f.puedeAnular = f.puedeEditar && pl.forma === 'filas';
    // Firma posterior (ej. Jefe de planta): cualquiera identificado puede firmar lo que falte, aunque no lo haya cargado.
    f.puedeFirmar = !f.puedeEditar && f.estado === 'Abierto' && camposFila.some(function (c) {
      return c.firmaPosterior && f.valores[c.id] === '';
    });
    return f;
  });

  var encabezado = null;
  if (camposEnc.length) {
    var shE = hojaRegistros_(pl.hoja + '_Encabezado', camposEnc.map(function (c) { return c.etiqueta; }));
    var mcE = mapaColumnas_(shE);
    var enc = filasDeFecha_(shE, mcE.mapa, clave)[0];
    if (enc) {
      encabezado = filaParaCliente_(enc, mcE.mapa, null, camposEnc);
      encabezado.puedeEditar = encabezado.estado !== 'Cerrado' && (esAdmin_(op, ses) || esHoy);
    }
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
  });

  return {
    planilla: {
      id: pl.id, codigo: pl.codigo, nombre: pl.nombre, sector: pl.sector, forma: pl.forma,
      etiquetaItem: pl.etiquetaItem, revision: pl.revision, fr: pl.fr, fv: pl.fv,
      elaboro: pl.elaboro, reviso: pl.reviso, aprobo: pl.aprobo
    },
    fecha: clave, hoy: hoyClave_(), operador: op.nombre,
    campos: todosLosCampos, items: items, filas: filas,
    encabezado: encabezado, puedeCargar: esHoy || esAdmin_(op, ses)
  };
}

/* ---------- Guardar ---------- */

function accGuardarPlanilla_(p, ses) {
  var cfg = config_();
  var pl = planillaPermitida_(cfg, p.planillaId, ses);
  var op = operador_(p, ses);
  var clave = validarFecha_(p.fecha);
  var esHoy = clave === hoyClave_();
  var puedeCargar = esHoy || esAdmin_(op, ses);
  // En otro día, un operario solo puede completar firmas pendientes (ej. Jefe de planta).
  if (!puedeCargar && (p.encabezado || (p.filas || []).some(function (f) { return !f.id || f.anular; }))) {
    throw errorUsuario_('Solo se puede cargar en la fecha de hoy. Para corregir otro día, pedíselo a un administrador.');
  }
  var camposFila = camposDe_(cfg, pl.id, 'fila');
  var camposEnc = camposDe_(cfg, pl.id, 'encabezado');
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
          if (!previa || pl.forma !== 'filas' || !puedeEditar_(anteriores, op, ses, esHoy)) {
            throw errorUsuario_(nombreFila + ': no podés anular este registro.');
          }
          anulaciones.push({ previa: previa, anteriores: anteriores, nombreFila: nombreFila });
          return;
        }
        var limpio = normalizarValores_(cfg, camposFila, f.valores || {}, nombreFila, anteriores ? anteriores.valores : {});
        controlarFirmas_(camposFila, limpio, anteriores ? anteriores.valores : {}, op, ses, nombreFila);
        if (previa) {
          if (!puedeEditar_(anteriores, op, ses, esHoy) && !soloFirma_(camposFila, anteriores, limpio)) {
            throw errorUsuario_(nombreFila + ': no podés modificar este registro (lo cargó ' + anteriores.creadoPor + ').');
          }
          cambios.push({ previa: previa, anteriores: anteriores, limpio: limpio, nombreFila: nombreFila });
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
          nuevas.push({ item: item, limpio: limpio, nombreFila: nombreFila });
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
        if (antE) {
          if (antE.estado === 'Cerrado') throw errorUsuario_('Los datos de ese día están cerrados.');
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

    if (errores.length) {
      throw errorUsuario_('No se guardó nada. Revisá:\n• ' + errores.join('\n• '),
        errores.some(function (m) { return m.indexOf('Recargá') >= 0; }) ? 'CONFLICTO' : 'VALIDACION');
    }

    /* --- escribir filas nuevas (todas juntas) --- */
    if (nuevas.length) {
      var filasNuevas = nuevas.map(function (n) {
        var fila = new Array(mc.ancho).fill('');
        var id = generarId_();
        fila[mc.mapa['ID']] = id;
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
    }

    /* --- registros anulados (no se borran: quedan marcados y en el historial) --- */
    anulaciones.forEach(function (a) {
      var fila = a.previa.valores.slice();
      while (fila.length < mc.ancho) fila.push('');
      fila[mc.mapa['Estado']] = 'Anulado';
      fila[mc.mapa['Modificado por']] = op.nombre;
      fila[mc.mapa['Modificado el']] = ahora;
      sh.getRange(a.previa.fila, 1, 1, mc.ancho).setValues([fila]);
      historial.push([ahora, usuarioTexto, pl.codigo, a.anteriores.id, 'Estado', a.anteriores.estado, 'Anulado', texto_(p.motivo)]);
      guardadas++;
    });

    /* --- correcciones de filas existentes (con historial) --- */
    cambios.forEach(function (c) {
      if (escribirCambios_(sh, mc, c.previa, c.anteriores, c.limpio, camposFila, op, ahora,
        historial, pl, usuarioTexto, p.motivo)) {
        juntarAlertas_(camposFila, c.limpio, c.anteriores.valores, c.nombreFila, alertas);
        guardadas++;
      }
    });

    /* --- encabezado --- */
    if (enc) {
      var hayDatos = camposEnc.some(function (c) { return enc.limpio[c.id] !== ''; });
      if (enc.previa) {
        if (escribirCambios_(enc.sh, enc.mc, enc.previa, enc.anteriores, enc.limpio, camposEnc, op, ahora,
          historial, pl, usuarioTexto, p.motivo)) guardadas++;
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
      }
    }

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
  if (anteriores.estado !== 'Abierto') return false;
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

function juntarAlertas_(campos, nuevos, anteriores, nombreFila, alertas) {
  campos.forEach(function (c) {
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
    return c.lista === 'Responsables' ? responsablesDelSector_(cfg, c, nombres) : nombres;
  }
  // Valores fijos separados por coma ("Bueno, Malo"); si no tiene comas es una lista todavía vacía.
  if (c.lista.indexOf(',') < 0) return [];
  return c.lista.split(',').map(function (x) { return x.trim(); }).filter(String);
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
    usados.forEach(function (u) {
      if (u && opciones.indexOf(String(u)) < 0) opciones.push(String(u)); // valor viejo dado de baja
    });
  }
  return {
    id: c.id, etiqueta: c.etiqueta, tipo: c.tipo, opciones: opciones, obligatorio: c.obligatorio, grupo: c.grupo,
    suma: c.suma, min: c.min, max: c.max, decimales: c.decimales, alertaSi: c.alertaSi,
    valorInicial: c.valorInicial, nivel: c.nivel, mostrarSi: c.mostrarSi, firmaPosterior: c.firmaPosterior,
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

/** Reglas para corregir: el administrador siempre; el operario, lo suyo y del mismo día. */
function puedeEditar_(f, op, ses, esHoy) {
  if (f.estado === 'Cerrado' || f.estado === 'Anulado') return false;
  if (esAdmin_(op, ses)) return true;
  return esHoy && f.creadoPor === op.nombre;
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
