/**
 * Acceso al Google Sheet (la "base de datos") y conversión fila <-> receta.
 */

function conLock_(fn, esperaMs) {
  const lock = LockService.getScriptLock();
  lock.waitLock(esperaMs || 20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function libro_() {
  const id = prop_('SHEET_ID');
  if (!id) throw crearError_('config', 'Falta ejecutar setup() en el editor de Apps Script.');
  return SpreadsheetApp.openById(id);
}

function hoja_(nombre) {
  const h = libro_().getSheetByName(nombre);
  if (!h) throw crearError_('config', 'No existe la hoja "' + nombre + '". Ejecuta setup().');
  return h;
}

// ---------------------------------------------------------------- conversiones

function lista_(v) {
  return String(v == null ? '' : v).split('|').map(function (s) { return s.trim(); }).filter(Boolean);
}

function jsonSeguro_(v, def) {
  try { return v ? JSON.parse(v) : def; } catch (e) { return def; }
}

function ts_(v) {
  if (v instanceof Date) return v.getTime();
  if (!v) return 0;
  const t = Date.parse(v);
  return isFinite(t) ? t : 0;
}

function fechaIso_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return v ? String(v) : '';
}

function fechaDesdeIso_(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : '';
}

function filaAObjeto_(fila) {
  const o = {};
  COLUMNAS.forEach(function (c, i) { o[c] = fila[i]; });
  return o;
}

function objetoAFila_(o) {
  return COLUMNAS.map(function (c) { return o[c] === undefined || o[c] === null ? '' : o[c]; });
}

/** Receta completa para el visor y para editar. */
function recetaCompleta_(o) {
  return {
    id: String(o.id),
    titulo: String(o.titulo || ''),
    categoria_ids: lista_(o.categoria_ids),
    categorias_sugeridas: lista_(o.categorias_sugeridas),
    etiquetas: lista_(o.etiquetas),
    fuente: String(o.fuente || ''),
    raciones: o.raciones === '' ? '' : Number(o.raciones),
    t_prep: o.t_prep === '' ? '' : Number(o.t_prep),
    t_coc: o.t_coc === '' ? '' : Number(o.t_coc),
    t_total: o.t_total === '' ? '' : Number(o.t_total),
    dificultad: String(o.dificultad || ''),
    ingredientes: jsonSeguro_(o.ingredientes_json, []),
    pasos: String(o.pasos || '').split('\n').filter(Boolean),
    notas_ia: String(o.notas_ia || ''),
    idioma: String(o.idioma || ''),
    confianza: o.confianza === '' ? '' : Number(o.confianza),
    estado: String(o.estado || 'Publicada'),
    motivo_revision: String(o.motivo_revision || ''),
    fotos: lista_(o.fotos_ids),
    huellas: lista_(o.huellas),
    valoracion: Number(o.valoracion) || 0,
    favorita: o.favorita === true || o.favorita === 'TRUE',
    quiero_hacer: o.quiero_hacer === true || o.quiero_hacer === 'TRUE',
    ultima_cocinada: fechaIso_(o.ultima_cocinada),
    notas_personales: String(o.notas_personales || ''),
    cambios_que_haria: String(o.cambios_que_haria || ''),
    creada: ts_(o.creada)
  };
}

/** Versión ligera para el índice de búsqueda del visor. */
function recetaIndice_(o) {
  const fotos = lista_(o.fotos_ids);
  return {
    id: String(o.id),
    t: String(o.titulo || ''),
    c: lista_(o.categoria_ids),
    tg: lista_(o.etiquetas),
    fu: String(o.fuente || ''),
    ing: lista_(o.ingredientes_norm),
    tt: Number(o.t_total) || 0,
    d: String(o.dificultad || ''),
    v: Number(o.valoracion) || 0,
    f: o.favorita === true || o.favorita === 'TRUE',
    q: o.quiero_hacer === true || o.quiero_hacer === 'TRUE',
    e: String(o.estado || 'Publicada'),
    fo: fotos[0] || '',
    u: ts_(o.ultima_cocinada),
    cr: ts_(o.creada)
  };
}

/** Receta (estructura del visor) → objeto con las columnas de la hoja, recalculando las derivadas. */
function objetoDesdeReceta_(r) {
  const prep = r.t_prep === '' || r.t_prep == null ? '' : Number(r.t_prep);
  const coc = r.t_coc === '' || r.t_coc == null ? '' : Number(r.t_coc);
  return {
    id: r.id,
    titulo: r.titulo,
    categoria_ids: (r.categoria_ids || []).join('|'),
    etiquetas: (r.etiquetas || []).join('|'),
    fuente: r.fuente || '',
    raciones: r.raciones === undefined ? '' : r.raciones,
    t_prep: prep,
    t_coc: coc,
    t_total: tiempoTotal(prep, coc),
    dificultad: r.dificultad || '',
    ingredientes_json: JSON.stringify(r.ingredientes || []),
    pasos: (r.pasos || []).join('\n'),
    notas_ia: r.notas_ia || '',
    idioma: r.idioma || '',
    confianza: r.confianza === undefined ? '' : r.confianza,
    estado: r.estado || 'Publicada',
    motivo_revision: r.motivo_revision || '',
    fotos_ids: (r.fotos || []).join('|'),
    huellas: (r.huellas || []).join('|'),
    valoracion: r.valoracion || 0,
    favorita: !!r.favorita,
    quiero_hacer: !!r.quiero_hacer,
    ultima_cocinada: r.ultima_cocinada ? fechaDesdeIso_(r.ultima_cocinada) : '',
    notas_personales: r.notas_personales || '',
    cambios_que_haria: r.cambios_que_haria || '',
    creada: r.creada ? new Date(r.creada) : new Date(),
    actualizada: new Date(),
    texto_busqueda: textoBusqueda(r),
    ingredientes_norm: ingredientesNorm(r.ingredientes).join('|'),
    categorias_sugeridas: (r.categorias_sugeridas || []).join('|')
  };
}

// ---------------------------------------------------------------- recetas

function comprobarCabecera_(hoja) {
  const cab = hoja.getRange(1, 1, 1, COLUMNAS.length).getValues()[0];
  for (let i = 0; i < COLUMNAS.length; i++) {
    if (cab[i] !== COLUMNAS[i]) {
      throw crearError_('config', 'La hoja Recetas tiene la cabecera alterada en la columna ' + (i + 1) +
        ' (esperaba "' + COLUMNAS[i] + '"). No insertes ni muevas columnas.');
    }
  }
}

/** Todas las filas de Recetas como objetos. */
function leerRecetas_() {
  const h = hoja_(HOJAS.RECETAS);
  comprobarCabecera_(h);
  const n = h.getLastRow() - 1;
  if (n < 1) return [];
  return h.getRange(2, 1, n, COLUMNAS.length).getValues().map(filaAObjeto_).filter(function (o) { return o.id; });
}

function numFilaReceta_(id) {
  const h = hoja_(HOJAS.RECETAS);
  const n = h.getLastRow() - 1;
  if (n < 1) return 0;
  const ids = h.getRange(2, 1, n, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return 0;
}

function leerReceta_(id) {
  const fila = numFilaReceta_(id);
  if (!fila) throw crearError_('datos', 'No existe la receta ' + id);
  const h = hoja_(HOJAS.RECETAS);
  return { fila: fila, receta: recetaCompleta_(filaAObjeto_(h.getRange(fila, 1, 1, COLUMNAS.length).getValues()[0])) };
}

function escribirReceta_(fila, receta) {
  const h = hoja_(HOJAS.RECETAS);
  h.getRange(fila, 1, 1, COLUMNAS.length).setValues([objetoAFila_(objetoDesdeReceta_(receta))]);
}

function agregarRecetas_(recetas) {
  if (!recetas.length) return;
  const h = hoja_(HOJAS.RECETAS);
  const filas = recetas.map(function (r) { return objetoAFila_(objetoDesdeReceta_(r)); });
  const inicio = h.getLastRow() + 1;
  h.getRange(inicio, 1, filas.length, COLUMNAS.length).setValues(filas);
}

/** Ids de foto y huellas ya registrados (para no duplicar ni reprocesar). */
function conocidos_() {
  const h = hoja_(HOJAS.RECETAS);
  const n = h.getLastRow() - 1;
  const ids = {}, huellas = {};
  if (n < 1) return { ids: ids, huellas: huellas };
  const ci = COLUMNAS.indexOf('fotos_ids') + 1;
  const ch = COLUMNAS.indexOf('huellas') + 1;
  h.getRange(2, ci, n, 1).getValues().forEach(function (f) { lista_(f[0]).forEach(function (x) { ids[x] = true; }); });
  h.getRange(2, ch, n, 1).getValues().forEach(function (f) { lista_(f[0]).forEach(function (x) { huellas[x] = true; }); });
  return { ids: ids, huellas: huellas };
}

// ---------------------------------------------------------------- categorías

function leerCategorias_() {
  const h = hoja_(HOJAS.CATEGORIAS);
  const n = h.getLastRow() - 1;
  if (n < 1) return [];
  return h.getRange(2, 1, n, COLUMNAS_CATEGORIAS.length).getValues()
    .filter(function (f) { return f[0]; })
    .map(function (f) { return { id: String(f[0]), nombre: String(f[1]), padre: String(f[2] || ''), orden: Number(f[3]) || 0 }; });
}

function escribirCategorias_(cats) {
  const h = hoja_(HOJAS.CATEGORIAS);
  const n = h.getLastRow() - 1;
  if (n > 0) h.getRange(2, 1, n, COLUMNAS_CATEGORIAS.length).clearContent();
  if (cats.length) {
    h.getRange(2, 1, cats.length, COLUMNAS_CATEGORIAS.length)
      .setValues(cats.map(function (c) { return [c.id, c.nombre, c.padre || '', c.orden || 0]; }));
  }
}

// ---------------------------------------------------------------- registro

function registrar_(nivel, mensaje, detalle) {
  try { Logger.log('[' + nivel + '] ' + mensaje + (detalle ? ' · ' + String(detalle).slice(0, 300) : '')); } catch (e) { /* nada */ }
  try {
    const h = hoja_(HOJAS.REGISTRO);
    h.appendRow([new Date(), nivel, String(mensaje).slice(0, 500), detalle ? String(detalle).slice(0, 800) : '']);
    const total = h.getLastRow();
    if (total > 2500) h.deleteRows(2, 500);
  } catch (e) {
    Logger.log('No se pudo escribir en el Registro: ' + e.message);
  }
}
