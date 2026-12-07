/**
 * WEB APP (el visor) y funciones que llama el HTML con google.script.run.
 * Todas las funciones api_* devuelven { ok:true, datos } o { ok:false, error }.
 *
 * Despliegue: "Ejecutar como: el usuario que accede a la aplicación web".
 * Así cada persona lee y escribe en el Sheet con SUS permisos: quien no tenga el recetario
 * compartido no ve nada aunque tenga el enlace.
 */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Recetario')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function envolver_(fn) {
  try {
    return { ok: true, datos: fn() };
  } catch (e) {
    const msg = String(e && e.message || e);
    if (/permission|permiso|access|acceso|authoriz|autoriz/i.test(msg) && !e.tipo) {
      return { ok: false, error: 'No tienes acceso al recetario. Pide que lo compartan con tu cuenta de Google. (' + msg + ')' };
    }
    return { ok: false, error: msg };
  }
}

function emailUsuario_() {
  try { return Session.getActiveUser().getEmail() || ''; } catch (e) { return ''; }
}

// ---------------------------------------------------------------- lectura

function api_cargar() {
  return envolver_(function () {
    const indice = leerRecetas_()
      .filter(function (o) { return o.estado !== 'Papelera'; })
      .map(recetaIndice_);
    return { indice: indice, categorias: leerCategorias_(), usuario: emailUsuario_() };
  });
}

function api_receta(id) {
  return envolver_(function () { return leerReceta_(id).receta; });
}

/** Búsqueda en el texto de los pasos y las notas (no va en el índice para que cargue rápido). */
function api_buscarEnPasos(consulta) {
  return envolver_(function () {
    const tokens = normalizar(consulta).split(' ').filter(Boolean);
    if (!tokens.length) return [];
    const ids = [];
    leerRecetas_().forEach(function (o) {
      if (o.estado === 'Papelera') return;
      const t = normalizar(String(o.pasos || '') + ' ' + String(o.notas_ia || '') + ' ' + String(o.notas_personales || ''));
      if (tokens.every(function (x) { return t.indexOf(x) >= 0; })) ids.push(String(o.id));
    });
    return ids;
  });
}

// ---------------------------------------------------------------- edición de recetas

const ESTADOS_VALIDOS = ['Publicada', 'Por revisar', 'Papelera'];

function aplicarCambios_(r, c) {
  if ('titulo' in c) { const t = aTexto(c.titulo); if (!t) throw crearError_('datos', 'El título no puede estar vacío'); r.titulo = t; }
  if ('categoria_ids' in c) {
    const validas = {};
    leerCategorias_().forEach(function (x) { validas[x.id] = true; });
    r.categoria_ids = (c.categoria_ids || []).filter(function (id) { return validas[id]; });
    if (!r.categoria_ids.length) r.categoria_ids = ['sin-clasificar'];
  }
  if ('etiquetas' in c) {
    const arr = Array.isArray(c.etiquetas) ? c.etiquetas : String(c.etiquetas || '').split(',');
    r.etiquetas = arr.map(function (e) { return sinBarras(e).toLowerCase(); }).filter(function (e, i, a) { return e && a.indexOf(e) === i; });
  }
  if ('fuente' in c) r.fuente = aTexto(c.fuente);
  if ('raciones' in c) r.raciones = aEntero(c.raciones);
  if ('t_prep' in c) r.t_prep = aEntero(c.t_prep);
  if ('t_coc' in c) r.t_coc = aEntero(c.t_coc);
  if ('dificultad' in c) r.dificultad = normalizarDificultad(c.dificultad);
  if ('ingredientes_texto' in c) r.ingredientes = lineasAIngredientes(c.ingredientes_texto);
  if ('pasos_texto' in c) r.pasos = String(c.pasos_texto || '').split(/\r?\n/).map(aTexto).filter(Boolean);
  if ('valoracion' in c) r.valoracion = Math.max(0, Math.min(5, Math.round(Number(c.valoracion) || 0)));
  if ('favorita' in c) r.favorita = !!c.favorita;
  if ('quiero_hacer' in c) r.quiero_hacer = !!c.quiero_hacer;
  if ('ultima_cocinada' in c) r.ultima_cocinada = String(c.ultima_cocinada || '');
  if ('notas_personales' in c) r.notas_personales = String(c.notas_personales || '').slice(0, 5000);
  if ('cambios_que_haria' in c) r.cambios_que_haria = String(c.cambios_que_haria || '').slice(0, 5000);
  if ('estado' in c) {
    if (ESTADOS_VALIDOS.indexOf(c.estado) < 0) throw crearError_('datos', 'Estado no válido');
    r.estado = c.estado;
    if (c.estado === 'Publicada') r.motivo_revision = '';
  }
  return r;
}

function api_guardarReceta(id, cambios) {
  return envolver_(function () {
    return conLock_(function () {
      const x = leerReceta_(id);
      const r = aplicarCambios_(x.receta, cambios || {});
      escribirReceta_(x.fila, r);
      return leerReceta_(id).receta;
    });
  });
}

function api_marcarCocinada(id) {
  return envolver_(function () {
    return conLock_(function () {
      const x = leerReceta_(id);
      x.receta.ultima_cocinada = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
      x.receta.quiero_hacer = false;
      escribirReceta_(x.fila, x.receta);
      return leerReceta_(id).receta;
    });
  });
}

// ---------------------------------------------------------------- categorías

function nombreRepetido_(cats, nombre, padre, ignorarId) {
  const n = normalizar(nombre);
  return cats.some(function (c) { return c.id !== ignorarId && (c.padre || '') === (padre || '') && normalizar(c.nombre) === n; });
}

function api_catCrear(nombre, padreId) {
  return envolver_(function () {
    return conLock_(function () {
      const nom = aTexto(nombre);
      if (!nom) throw crearError_('datos', 'Escribe un nombre');
      const cats = leerCategorias_();
      if (padreId && !cats.some(function (c) { return c.id === padreId; })) throw crearError_('datos', 'La categoría padre no existe');
      if (nombreRepetido_(cats, nom, padreId || '', null)) throw crearError_('datos', 'Ya existe una categoría con ese nombre ahí');
      const orden = cats.reduce(function (m, c) { return Math.max(m, c.orden); }, 0) + 1;
      cats.push({ id: 'c' + idCorto_(), nombre: nom, padre: padreId || '', orden: orden });
      escribirCategorias_(cats);
      return cats;
    });
  });
}

function api_catRenombrar(id, nombre) {
  return envolver_(function () {
    return conLock_(function () {
      const nom = aTexto(nombre);
      if (!nom) throw crearError_('datos', 'Escribe un nombre');
      if (id === 'sin-clasificar') throw crearError_('datos', '"Sin clasificar" no se puede renombrar');
      const cats = leerCategorias_();
      const c = cats.filter(function (x) { return x.id === id; })[0];
      if (!c) throw crearError_('datos', 'La categoría no existe');
      if (nombreRepetido_(cats, nom, c.padre, id)) throw crearError_('datos', 'Ya existe una categoría con ese nombre ahí');
      c.nombre = nom;
      escribirCategorias_(cats);
      return cats;
    });
  });
}

function esDescendiente_(cats, id, posibleAncestro) {
  let c = cats.filter(function (x) { return x.id === id; })[0];
  let guarda = 0;
  while (c && c.padre && guarda++ < 50) {
    if (c.padre === posibleAncestro) return true;
    c = cats.filter(function (x) { return x.id === c.padre; })[0];
  }
  return false;
}

function api_catMover(id, nuevoPadreId) {
  return envolver_(function () {
    return conLock_(function () {
      if (id === 'sin-clasificar') throw crearError_('datos', '"Sin clasificar" no se puede mover');
      const cats = leerCategorias_();
      const c = cats.filter(function (x) { return x.id === id; })[0];
      if (!c) throw crearError_('datos', 'La categoría no existe');
      const padre = nuevoPadreId || '';
      if (padre === id || (padre && esDescendiente_(cats, padre, id))) throw crearError_('datos', 'No se puede mover una categoría dentro de sí misma');
      if (padre && padre === 'sin-clasificar') throw crearError_('datos', 'No se puede colgar nada de "Sin clasificar"');
      if (nombreRepetido_(cats, c.nombre, padre, id)) throw crearError_('datos', 'Ya existe una categoría con ese nombre en el destino');
      c.padre = padre;
      escribirCategorias_(cats);
      return cats;
    });
  });
}

/** Borra una categoría sin subcategorías; sus recetas pasan a "Sin clasificar" si se quedan sin ninguna. */
function api_catBorrar(id) {
  return envolver_(function () {
    return conLock_(function () {
      if (id === 'sin-clasificar') throw crearError_('datos', '"Sin clasificar" no se puede borrar');
      const cats = leerCategorias_();
      if (!cats.some(function (x) { return x.id === id; })) throw crearError_('datos', 'La categoría no existe');
      if (cats.some(function (x) { return x.padre === id; })) throw crearError_('datos', 'Tiene subcategorías: bórralas o muévelas antes');

      const h = hoja_(HOJAS.RECETAS);
      const n = h.getLastRow() - 1;
      if (n > 0) {
        const col = COLUMNAS.indexOf('categoria_ids') + 1;
        const rango = h.getRange(2, col, n, 1);
        const nuevos = rango.getValues().map(function (f) {
          const ids = lista_(f[0]).filter(function (x) { return x !== id; });
          return [(ids.length ? ids : ['sin-clasificar']).join('|')];
        });
        rango.setValues(nuevos);
      }
      const resto = cats.filter(function (x) { return x.id !== id; });
      escribirCategorias_(resto);
      return resto;
    });
  });
}
