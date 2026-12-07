/**
 * LÓGICA PURA (sin servicios de Google).
 * Todo lo de este archivo se prueba fuera de Apps Script con `node tests/logica.test.js`.
 */

// ---------------------------------------------------------------- texto

function normalizar(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

function aTexto(v) {
  return v == null ? '' : String(v).replace(/\s+/g, ' ').trim();
}

function aEntero(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  return (!isFinite(n) || n < 0) ? '' : Math.round(n);
}

function sinBarras(s) {
  return aTexto(s).replace(/\|/g, ' ');
}

function compararNatural(a, b) {
  const ta = String(a).toLowerCase().match(/\d+|\D+/g) || [];
  const tb = String(b).toLowerCase().match(/\d+|\D+/g) || [];
  const n = Math.min(ta.length, tb.length);
  for (let i = 0; i < n; i++) {
    const x = ta[i], y = tb[i];
    if (/^\d/.test(x) && /^\d/.test(y)) {
      const d = Number(x) - Number(y);
      if (d) return d;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return ta.length - tb.length;
}

function extraerJson(texto) {
  const t = String(texto || '').trim();
  try { return JSON.parse(t); } catch (e) { /* sigue */ }
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (m) { try { return JSON.parse(m[1]); } catch (e) { /* sigue */ } }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* sigue */ } }
  return null;
}

/** 'dia' si el 429 es por cuota diaria; 'minuto' en cualquier otro caso. */
function tipoError429(cuerpo) {
  return /PerDay|per day|daily/i.test(String(cuerpo || '')) ? 'dia' : 'minuto';
}

// ---------------------------------------------------------------- lotes de fotos

/**
 * Agrupa archivos subidos "seguidos" en lotes. Un hueco mayor que huecoMs entre dos
 * subidas consecutivas abre un lote nuevo; un lote nunca supera maxPorLote fotos.
 * Dentro de cada lote las fotos se ordenan por nombre (el móvil las numera en orden).
 * Un lote puede contener varias recetas: Gemini las separa después.
 */
function agruparPorHueco(archivos, huecoMs, maxPorLote) {
  const orden = archivos.slice().sort(function (a, b) {
    return (a.creado - b.creado) || compararNatural(a.nombre, b.nombre);
  });
  const grupos = [];
  let actual = [];
  let ultimo = null;
  orden.forEach(function (f) {
    if (actual.length && (f.creado - ultimo > huecoMs || actual.length >= maxPorLote)) {
      grupos.push(actual);
      actual = [];
    }
    actual.push(f);
    ultimo = f.creado;
  });
  if (actual.length) grupos.push(actual);
  return grupos.map(function (g) {
    return g.slice().sort(function (a, b) { return compararNatural(a.nombre, b.nombre); });
  });
}

/** Un lote está "estable" cuando han pasado esperaMs desde la última subida (ya no entran más fotos). */
function loteEstable(grupo, ahora, esperaMs) {
  const ultimo = Math.max.apply(null, grupo.map(function (f) { return f.creado; }));
  return ahora - ultimo >= esperaMs;
}

// ---------------------------------------------------------------- ingredientes

const UNIDADES = ['g', 'gr', 'gramo', 'gramos', 'kg', 'mg', 'l', 'litro', 'litros', 'ml', 'cl', 'dl',
  'cucharada', 'cucharadas', 'cda', 'cdas', 'cucharadita', 'cucharaditas', 'cdta', 'cdtas',
  'taza', 'tazas', 'vaso', 'vasos', 'copa', 'copas', 'pizca', 'pizcas', 'diente', 'dientes',
  'rama', 'ramas', 'ramita', 'ramitas', 'hoja', 'hojas', 'lata', 'latas', 'bote', 'botes', 'sobre', 'sobres',
  'paquete', 'paquetes', 'rodaja', 'rodajas', 'loncha', 'lonchas', 'puñado', 'puñados', 'manojo', 'manojos',
  'ud', 'uds', 'unidad', 'unidades', 'cabeza', 'cabezas', 'filete', 'filetes', 'trozo', 'trozos',
  'chorrito', 'chorritos', 'oz', 'lb', 'tsp', 'tbsp', 'cup', 'cups'];

const UNIDADES_SET = Object.create(null);
UNIDADES.forEach(function (u) { UNIDADES_SET[normalizar(u)] = true; });

const FRACCIONES = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

/** "1/2" → 0.5, "1 1/2" → 1.5, "0,5" → 0.5, "al gusto" → null, "2-3" → null. */
function cantidadANumero(txt) {
  const t = String(txt == null ? '' : txt).trim().replace(/\s+/g, ' ');
  if (!t) return null;
  let m;
  if ((m = t.match(/^(\d+)?\s*([½¼¾⅓⅔⅛])$/))) return (m[1] ? Number(m[1]) : 0) + FRACCIONES[m[2]];
  if ((m = t.match(/^(\d+) (\d+)\/(\d+)$/))) return Number(m[3]) ? Number(m[1]) + Number(m[2]) / Number(m[3]) : null;
  if ((m = t.match(/^(\d+)\/(\d+)$/))) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : null;
  if (/^\d+(?:[.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  return null;
}

/** "200 g harina" → {cantidad_texto:'200', cantidad_num:200, unidad:'g', nombre:'harina'}.  "# Masa" → {seccion:'Masa'}. */
function parsearLineaIngrediente(linea) {
  const t = String(linea == null ? '' : linea).trim();
  if (!t) return null;
  if (/^#/.test(t)) return { seccion: t.replace(/^#+\s*/, '').trim() };
  const re = /^(\d+(?:[.,]\d+)?\s*[-–]\s*\d+(?:[.,]\d+)?|\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?\s*[½¼¾⅓⅔⅛]?|[½¼¾⅓⅔⅛])\s*(.*)$/;
  const m = t.match(re);
  let cantidad = '';
  let resto = t;
  if (m) { cantidad = m[1].replace(/\s+/g, ' ').trim(); resto = m[2]; }
  let unidad = '';
  const partes = resto.split(/\s+/);
  if (cantidad && partes.length > 1 && UNIDADES_SET[normalizar(partes[0].replace(/\.$/, ''))]) {
    unidad = partes.shift().replace(/\.$/, '');
    resto = partes.join(' ');
  }
  if (cantidad || unidad) resto = resto.replace(/^de\s+/i, '');
  return { cantidad_texto: cantidad, cantidad_num: cantidadANumero(cantidad), unidad: unidad, nombre: resto.trim(), nota: '' };
}

function ingredienteALinea(i) {
  let cant = i.cantidad_texto;
  if (!cant && i.cantidad_num !== null && i.cantidad_num !== undefined && i.cantidad_num !== '') {
    cant = String(i.cantidad_num).replace('.', ',');
  }
  let s = [cant, i.unidad, i.nombre]
    .filter(function (x) { return x !== undefined && x !== null && String(x).trim() !== ''; })
    .join(' ');
  if (i.nota) s += ' (' + i.nota + ')';
  return s;
}

function ingredientesALineas(lista) {
  const out = [];
  let sec = '';
  (lista || []).forEach(function (i) {
    const s = i.seccion || '';
    if (s !== sec) { out.push(s ? '# ' + s : '#'); sec = s; }
    out.push(ingredienteALinea(i));
  });
  return out.join('\n');
}

function lineasAIngredientes(texto) {
  const out = [];
  let sec = '';
  String(texto || '').split(/\r?\n/).forEach(function (l) {
    const p = parsearLineaIngrediente(l);
    if (!p) return;
    if ('seccion' in p) { sec = p.seccion; return; }
    if (!p.nombre) return;
    p.seccion = sec;
    out.push(p);
  });
  return out;
}

/** Limpia los ingredientes que devuelve Gemini. */
function normalizarIngredientes(lista) {
  return (Array.isArray(lista) ? lista : []).map(function (i) {
    i = i || {};
    const texto = aTexto(i.cantidad_texto);
    let num = i.cantidad_num;
    num = (num === null || num === undefined || num === '' || !isFinite(Number(num))) ? cantidadANumero(texto) : Number(num);
    return {
      seccion: aTexto(i.seccion),
      cantidad_texto: texto,
      cantidad_num: num,
      unidad: aTexto(i.unidad),
      nombre: aTexto(i.nombre),
      nota: aTexto(i.nota)
    };
  }).filter(function (i) { return i.nombre; });
}

function ingredientesNorm(ings) {
  const vistos = Object.create(null);
  const out = [];
  (ings || []).forEach(function (i) {
    const n = normalizar(i.nombre);
    if (n && !vistos[n]) { vistos[n] = true; out.push(n); }
  });
  return out;
}

function textoBusqueda(r) {
  return normalizar([
    r.titulo,
    (r.etiquetas || []).join(' '),
    r.fuente,
    (r.ingredientes || []).map(function (i) { return i.nombre; }).join(' ')
  ].join(' '));
}

function tiempoTotal(prep, coc) {
  const t = (Number(prep) || 0) + (Number(coc) || 0);
  return t > 0 ? t : '';
}

// ---------------------------------------------------------------- categorías

/** Árbol inicial. Los ids son deterministas a partir de la ruta. */
function categoriasIniciales() {
  const arbol = [
    ['Carne', ['Ternera', 'Cerdo', 'Pollo y aves', 'Cordero', 'Caza']],
    ['Pescado y marisco', ['Pescado blanco', 'Pescado azul', 'Marisco']],
    ['Verduras y hortalizas', []],
    ['Pasta', []],
    ['Arroces', []],
    ['Legumbres', []],
    ['Huevos', []],
    ['Sopas y cremas', []],
    ['Ensaladas', []],
    ['Salsas y aderezos', []],
    ['Postres', ['Tartas y bizcochos', 'Galletas y dulces', 'Cremas y flanes']],
    ['Panes y masas', []],
    ['Bebidas', []]
  ];
  const out = [];
  let orden = 1;
  const id = function (ruta) { return 'c-' + normalizar(ruta).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); };
  arbol.forEach(function (n) {
    const idPadre = id(n[0]);
    out.push({ id: idPadre, nombre: n[0], padre: '', orden: orden++ });
    n[1].forEach(function (h) { out.push({ id: id(n[0] + ' ' + h), nombre: h, padre: idPadre, orden: orden++ }); });
  });
  out.push({ id: 'sin-clasificar', nombre: 'Sin clasificar', padre: '', orden: orden++ });
  return out;
}

/** Dos nombres coinciden si son iguales o solo difieren en el plural ("carne"/"carnes", "postre"/"postres", "ensalada"/"ensaladas"). */
function mismoNombre_(a, b) {
  const x = normalizar(a), y = normalizar(b);
  if (!x || !y) return false;
  return x === y || x + 's' === y || y + 's' === x || x + 'es' === y || y + 'es' === x;
}

/** "Carne > Cerdo" → id de la categoría 'Cerdo' (hija de 'Carne'). Devuelve ids únicos. */
function resolverCategorias(sugeridas, categorias) {
  const reales = (categorias || []).filter(function (c) { return c.id !== 'sin-clasificar'; });
  const porId = Object.create(null);
  reales.forEach(function (c) { porId[c.id] = c; });
  const ids = [];
  (sugeridas || []).forEach(function (s) {
    const trozos = String(s || '').split(/>|›|»|\//).map(aTexto).filter(Boolean);
    if (!trozos.length) return;
    const ultimo = trozos[trozos.length - 1];
    let cand = reales.filter(function (c) { return mismoNombre_(c.nombre, ultimo); });
    if (cand.length > 1 && trozos.length > 1) {
      const padre = trozos[trozos.length - 2];
      const f = cand.filter(function (c) { return c.padre && porId[c.padre] && mismoNombre_(porId[c.padre].nombre, padre); });
      if (f.length) cand = f;
    }
    if (cand.length === 1 && ids.indexOf(cand[0].id) < 0) ids.push(cand[0].id);
  });
  return ids;
}

// ---------------------------------------------------------------- validación de lo que devuelve Gemini

function normalizarDificultad(v) {
  const n = normalizar(v);
  if (n === 'facil') return 'Fácil';
  if (n === 'media' || n === 'medio') return 'Media';
  if (n === 'dificil') return 'Difícil';
  return '';
}

/**
 * Convierte la respuesta JSON de Gemini en recetas listas para guardar.
 * opc = { umbral, categorias, numImagenes }
 * Devuelve { recetas:[...], descartes:[motivos] }. Marca "Por revisar" todo lo dudoso.
 */
function validarRecetas(resp, opc) {
  opc = opc || {};
  const umbral = opc.umbral != null ? opc.umbral : 0.75;
  const n = opc.numImagenes || 0;
  const lista = resp && Array.isArray(resp.recetas) ? resp.recetas : [];
  const recetas = [];
  const descartes = [];

  lista.forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    const dudosos = (Array.isArray(r.campos_dudosos) ? r.campos_dudosos : []).map(aTexto).filter(Boolean);
    let paginas = (Array.isArray(r.paginas) ? r.paginas : [])
      .map(function (p) { return Math.round(Number(p)); })
      .filter(function (p) { return p >= 1 && (!n || p <= n); });
    paginas = paginas.filter(function (p, i) { return paginas.indexOf(p) === i; });

    if (r.es_receta === false) {
      descartes.push('Imagen(es) ' + (paginas.join(', ') || '?') + ': no parece una receta' + (dudosos.length ? ' (' + dudosos.join('; ') + ')' : ''));
      return;
    }

    const ingredientes = normalizarIngredientes(r.ingredientes);
    const pasos = (Array.isArray(r.pasos) ? r.pasos : []).map(aTexto).filter(Boolean);
    let titulo = aTexto(r.titulo);
    if (!titulo && !ingredientes.length && !pasos.length) {
      descartes.push('Imagen(es) ' + (paginas.join(', ') || '?') + ': sin contenido legible');
      return;
    }

    const motivos = [];
    if (!titulo) { titulo = 'Receta sin título'; motivos.push('Sin título legible'); }

    let confianza = Number(r.confianza);
    if (!isFinite(confianza)) confianza = 0.5;
    confianza = Math.max(0, Math.min(1, confianza));
    if (confianza < umbral) motivos.push('Confianza baja (' + confianza.toFixed(2) + ')');
    if (dudosos.length) motivos.push('Dudoso: ' + dudosos.join('; '));
    if (!ingredientes.length) motivos.push('Sin ingredientes detectados');
    if (!pasos.length) motivos.push('Sin pasos detectados');

    const sugeridas = (Array.isArray(r.categorias_sugeridas) ? r.categorias_sugeridas : []).map(aTexto).filter(Boolean);
    const categoriaIds = resolverCategorias(sugeridas, opc.categorias || []);
    if (!categoriaIds.length) {
      motivos.push('Categoría sin clasificar' + (sugeridas.length ? ' (sugerida: ' + sugeridas.join(', ') + ')' : ''));
    }

    const etiquetas = [];
    (Array.isArray(r.etiquetas) ? r.etiquetas : []).forEach(function (e) {
      const t = sinBarras(e).toLowerCase();
      if (t && etiquetas.indexOf(t) < 0 && etiquetas.length < 8) etiquetas.push(t);
    });

    const prep = aEntero(r.tiempo_preparacion_min);
    const coc = aEntero(r.tiempo_coccion_min);
    recetas.push({
      titulo: titulo,
      categoria_ids: categoriaIds.length ? categoriaIds : ['sin-clasificar'],
      categorias_sugeridas: sugeridas.map(sinBarras),
      etiquetas: etiquetas,
      fuente: aTexto(r.fuente),
      raciones: aEntero(r.raciones),
      t_prep: prep,
      t_coc: coc,
      t_total: tiempoTotal(prep, coc),
      dificultad: normalizarDificultad(r.dificultad),
      ingredientes: ingredientes,
      pasos: pasos,
      notas_ia: aTexto(r.notas),
      idioma: aTexto(r.idioma),
      confianza: confianza,
      estado: motivos.length ? 'Por revisar' : 'Publicada',
      motivo_revision: motivos.join(' · '),
      paginas: paginas
    });
  });

  return { recetas: recetas, descartes: descartes };
}

/**
 * Reparte las fotos de un lote entre las recetas detectadas, según "paginas".
 * Las fotos que ninguna receta reclama se asignan a la primera (así no se pierde ninguna).
 * Devuelve un array paralelo a recetas con los índices (0-based) de las fotos de cada una.
 */
function repartirFotos(recetas, numFotos) {
  const asignadas = recetas.map(function (r) {
    return (r.paginas || []).map(function (p) { return p - 1; });
  });
  const usadas = Object.create(null);
  asignadas.forEach(function (a) { a.forEach(function (i) { usadas[i] = true; }); });
  if (recetas.length === 1 && !asignadas[0].length) {
    asignadas[0] = Array.from({ length: numFotos }, function (_, i) { return i; });
  } else if (recetas.length) {
    for (let i = 0; i < numFotos; i++) if (!usadas[i]) asignadas[0].push(i);
    asignadas[0].sort(function (a, b) { return a - b; });
  }
  return asignadas;
}

// ---------------------------------------------------------------- elección automática de modelo

/** De la lista de modelos de la cuenta, los de texto tipo "flash" ordenados de mejor a peor candidato. */
function ordenarModelosFlash(nombres) {
  const malos = /(lite|image|tts|live|audio|embed|exp|thinking|8b|vision|robotics|computer|gemma|learnlm|aqa|imagen|veo)/;
  const puntos = function (n) {
    const m = n.match(/(\d+(?:\.\d+)?)/);
    return (/-latest$/.test(n) ? 1000 : 0) + (m ? Number(m[1]) * 10 : 0) - (/preview/.test(n) ? 50 : 0);
  };
  return (nombres || [])
    .filter(function (n) { return /^gemini-.*flash/.test(n) && !malos.test(n); })
    .sort(function (a, b) { return puntos(b) - puntos(a) || (a < b ? -1 : 1); });
}
