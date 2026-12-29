/**
 * Horas que se marcan con un botón, rangos (mínimo y máximo) y avisos por email a los administradores.
 */

/* ---------- Horas con botón ---------- */

/** Horas con botón: al guardar no se pueden escribir, cambiar ni borrar (solo un administrador). Se marcan con accMarcarHora_. */
function controlarHoras_(campos, limpio, anteriores, op, ses, nombreFila) {
  if (esAdmin_(ses)) return;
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
  var hora = Utilities.formatDate(ahora, zona_(), 'HH:mm');
  if (!p.id) {
    if (pl.forma !== 'filas' || !p.nueva) throw errorUsuario_('Guardá primero el registro para marcar la hora.');
    if (!campoVisible_(c, p.nueva)) throw errorUsuario_('"' + c.etiqueta + '" no corresponde en este registro.');
    var marcar = { campo: c, hora: hora };
    var guardado = accGuardarPlanilla_({ planillaId: pl.id, fecha: clave, operador: p.operador, filas: [{ valores: p.nueva }], encabezado: p.encabezado || null }, ses, marcar);
    guardado.marcada = { id: marcar.id, campo: c.id, hora: marcar.hora };
    return guardado;
  }
  var marcada, alertas = [];
  var candado = tomarCandado_();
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
    limpio[c.id] = hora;
    var historial = [];
    escribirCambios_(sh, mc, previa, ant, limpio, campos, op, ahora, historial, pl, op.nombre + ' (' + ses.email + ')', 'Marcada con el botón');
    anotarHistorial_(historial);
    SpreadsheetApp.flush();
    juntarAlertas_(campos, limpio, ant.valores, 'Registro 1', alertas);
    marcada = { id: ant.id, campo: c.id, hora: hora, marcaAnterior: ant.marca };
  } finally {
    candado.releaseLock();
  }
  var datos = accAbrirPlanilla_({ planillaId: pl.id, fecha: clave, operador: p.operador }, ses);
  datos.marcada = marcada;
  datos.alertas = alertas;
  datos.emailAlertaEnviado = enviarAlertas_(pl, clave, alertas, op, ses);
  return datos;
}

/* ---------- Rangos ---------- */

/** Texto del rango de un campo: "entre 5,1 y 5,4", "mínimo 5,1" o "máximo 5,4". */
function rangoTexto_(c) {
  var n = function (x) { return String(x).replace('.', ','); };
  return c.min !== null && c.max !== null ? 'entre ' + n(c.min) + ' y ' + n(c.max) : (c.min !== null ? 'mínimo ' + n(c.min) : 'máximo ' + n(c.max));
}

/** Lo que se compara con el rango: el número, o en una hora los minutos desde la etapa anterior. null si no se puede calcular. */
function valorParaRango_(c, valores) {
  c = conReloj_(c, valores);
  if (c.tipo === 'numero') return typeof valores[c.id] === 'number' ? valores[c.id] : null;
  if (c.tipo !== 'hora' || !c.medirDesde) return null;
  var min = function (h) { var m = /^(\d{1,2}):(\d{2})$/.exec(comparable_(h)); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  var a = min(valores[c.medirDesde]), b = min(valores[c.id]);
  return a === null || b === null ? null : b - a;
}

function fueraDeRango_(c, valores) {
  c = conReloj_(c, valores);
  var v = c.avisaRango ? valorParaRango_(c, valores) : null;
  return v !== null && ((c.min !== null && v < c.min) || (c.max !== null && v > c.max));
}

/* ---------- Alertas ---------- */

function juntarAlertas_(campos, nuevos, anteriores, nombreFila, alertas) {
  campos.forEach(function (c) {
    c = conReloj_(c, nuevos);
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
