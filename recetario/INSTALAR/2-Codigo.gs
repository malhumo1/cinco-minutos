// ======================================================================
// Config.gs
// ======================================================================
/**
 * CONFIGURACIÓN. Lo ajustable se cambia en
 * Configuración del proyecto ⚙ → Propiedades del script (no hace falta tocar el código).
 *
 *   GEMINI_API_KEY    (obligatoria) clave de Google AI Studio
 *   COMPARTIR_CON     (opcional)    emails con acceso al recetario, separados por comas
 *   MODELO_GEMINI     (opcional)    por defecto el de DEFECTOS; usa listarModelos() para ver los válidos
 *   LIMITE_DIARIO     (opcional)    peticiones a Gemini al día (cada lote de fotos = 1 petición)
 *   UMBRAL_CONFIANZA  (opcional)    por debajo de este valor (0-1) la receta queda "Por revisar"
 *   ESPERA_MIN        (opcional)    minutos sin subidas nuevas antes de procesar un lote
 *   HUECO_LOTE_MIN    (opcional)    minutos entre subidas para considerarlas recetas distintas
 *   MAX_FOTOS_LOTE    (opcional)    fotos máximas por petición
 */

const NOMBRES = {
  RAIZ: 'Recetario',
  ENTRADA: 'ENTRADA - suelta aquí las fotos',
  FOTOS: 'Fotos de recetas',
  ERRORES: 'Errores',
  DUPLICADAS: 'Duplicadas',
  LIBRO: 'Recetario - base de datos'
};

const HOJAS = { RECETAS: 'Recetas', CATEGORIAS: 'Categorias', REGISTRO: 'Registro' };

/** Orden de columnas de la hoja Recetas. No insertes columnas a mano en medio. */
const COLUMNAS = [
  'id', 'titulo', 'categoria_ids', 'etiquetas', 'fuente',
  'raciones', 't_prep', 't_coc', 't_total', 'dificultad',
  'ingredientes_json', 'pasos', 'notas_ia', 'idioma', 'confianza',
  'estado', 'motivo_revision', 'fotos_ids', 'huellas',
  'valoracion', 'favorita', 'quiero_hacer', 'ultima_cocinada',
  'notas_personales', 'cambios_que_haria',
  'creada', 'actualizada', 'texto_busqueda', 'ingredientes_norm', 'categorias_sugeridas'
];

const COLUMNAS_CATEGORIAS = ['id', 'nombre', 'padre', 'orden'];
const COLUMNAS_REGISTRO = ['fecha', 'nivel', 'mensaje', 'detalle'];

const DEFECTOS = {
  MODELO_GEMINI: 'gemini-flash-latest',
  LIMITE_DIARIO: 15,
  UMBRAL_CONFIANZA: 0.75,
  ESPERA_MIN: 3,
  HUECO_LOTE_MIN: 5,
  MAX_FOTOS_LOTE: 6,
  MAX_INTENTOS: 3,
  MAX_MB_LOTE: 30,
  CADA_MIN: 5
};

const MIMES_ACEPTADOS = {
  'image/jpeg': true, 'image/jpg': true, 'image/png': true, 'image/webp': true,
  'image/heic': true, 'image/heif': true, 'application/pdf': true
};

function prop_(clave) {
  return PropertiesService.getScriptProperties().getProperty(clave);
}

function setProp_(clave, valor) {
  PropertiesService.getScriptProperties().setProperty(clave, String(valor));
}

/** Valor ajustable: propiedad del script si existe, si no el defecto (con el mismo tipo). */
function ajuste_(clave) {
  const v = prop_(clave);
  const d = DEFECTOS[clave];
  if (v === null || v === undefined || String(v).trim() === '') return d;
  if (typeof d === 'number') {
    const n = Number(String(v).replace(',', '.'));
    return isFinite(n) ? n : d;
  }
  return String(v).trim();
}

function crearError_(tipo, mensaje) {
  const e = new Error(mensaje);
  e.tipo = tipo;
  return e;
}

function idCorto_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

// ======================================================================
// Logica.gs
// ======================================================================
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

// ======================================================================
// Gemini.gs
// ======================================================================
/**
 * Llamadas a la API de Gemini y control de la cuota diaria.
 * La clave se guarda solo en Propiedades del script (GEMINI_API_KEY), nunca en el código.
 */

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';

// ---------------------------------------------------------------- cuota diaria
// La cuota de Google se renueva a medianoche de California, así que contamos por ese día.

function diaCuota_() {
  return Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
}

function usadasHoy_() {
  return prop_('CUOTA_DIA') === diaCuota_() ? Number(prop_('CUOTA_USADAS') || 0) : 0;
}

function cuotaRestante_() {
  return Math.max(0, ajuste_('LIMITE_DIARIO') - usadasHoy_());
}

function contarPeticion_() {
  setProp_('CUOTA_DIA', diaCuota_());
  setProp_('CUOTA_USADAS', usadasHoy_() + 1);
}

function devolverPeticion_() {
  if (prop_('CUOTA_DIA') === diaCuota_()) setProp_('CUOTA_USADAS', Math.max(0, usadasHoy_() - 1));
}

function agotarCuotaHoy_() {
  setProp_('CUOTA_DIA', diaCuota_());
  setProp_('CUOTA_USADAS', ajuste_('LIMITE_DIARIO'));
}

// ---------------------------------------------------------------- prompt y esquema

function listaRutasCategorias_(categorias) {
  const porId = {};
  categorias.forEach(function (c) { porId[c.id] = c; });
  return categorias
    .filter(function (c) { return c.id !== 'sin-clasificar'; })
    .map(function (c) {
      const ruta = [c.nombre];
      let p = c.padre && porId[c.padre];
      let guarda = 0;
      while (p && guarda++ < 10) { ruta.unshift(p.nombre); p = p.padre && porId[p.padre]; }
      return ruta.join(' > ');
    });
}

function promptReceta_(numImagenes, categorias) {
  return [
    'Eres un transcriptor de recetas de cocina. Recibes ' + numImagenes + ' imagen(es) o PDF, en orden, numeradas desde 1.',
    'Pueden ser páginas de libros o revistas, folios escritos a mano o capturas de pantalla.',
    'Las imágenes pueden pertenecer a UNA sola receta (varias páginas) o a VARIAS recetas distintas:',
    'agrúpalas con criterio y devuelve un elemento por receta, indicando en "paginas" qué imágenes la componen.',
    '',
    'Reglas:',
    '- Transcribe fielmente lo que se lee. No inventes ingredientes, cantidades ni pasos.',
    '- Si algo es ilegible o dudoso, déjalo vacío (null) y descríbelo en campos_dudosos.',
    '- Conserva el idioma original de la receta; no traduzcas.',
    '- Ingredientes: cantidad_texto tal como está escrita (por ejemplo "1/2", "200", "al gusto"),',
    '  cantidad_num como número decimal solo si es una cantidad exacta (null si es "al gusto" o un rango),',
    '  unidad, nombre (sin la cantidad ni la unidad), nota (por ejemplo "picada") y seccion',
    '  (por ejemplo "Para la masa"; null si la receta no divide los ingredientes por secciones).',
    '- Pasos: un elemento por paso, sin numerar, en orden.',
    '- categorias_sugeridas: de 1 a 3 rutas del estilo "Carne > Cerdo", eligiendo de esta lista de categorías existentes:',
    '  ' + listaRutasCategorias_(categorias).join(' | '),
    '  Solo propón una categoría nueva si ninguna encaja.',
    '- etiquetas: de 0 a 6 palabras clave cortas en minúsculas (por ejemplo "navidad", "rápida", "sin gluten"), solo si se deducen del texto.',
    '- Tiempos en minutos solo si aparecen escritos; no los estimes. Igual con raciones y dificultad ("Fácil", "Media" o "Difícil").',
    '- fuente: libro, revista, autor o web si aparece; si no, null.',
    '- confianza: de 0 a 1, tu seguridad global en la transcripción (baja si la letra es difícil, la foto está borrosa o el texto está cortado).',
    '- Si una imagen no contiene ninguna receta, devuelve un elemento con es_receta=false.'
  ].join('\n');
}

function esquemaReceta_() {
  const texto = { type: 'STRING', nullable: true };
  const entero = { type: 'INTEGER', nullable: true };
  return {
    type: 'OBJECT',
    properties: {
      recetas: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            es_receta: { type: 'BOOLEAN' },
            paginas: { type: 'ARRAY', items: { type: 'INTEGER' } },
            titulo: texto,
            categorias_sugeridas: { type: 'ARRAY', items: { type: 'STRING' } },
            etiquetas: { type: 'ARRAY', items: { type: 'STRING' } },
            fuente: texto,
            raciones: entero,
            tiempo_preparacion_min: entero,
            tiempo_coccion_min: entero,
            dificultad: { type: 'STRING', nullable: true, enum: ['Fácil', 'Media', 'Difícil'] },
            ingredientes: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  seccion: texto,
                  cantidad_texto: texto,
                  cantidad_num: { type: 'NUMBER', nullable: true },
                  unidad: texto,
                  nombre: { type: 'STRING' },
                  nota: texto
                },
                required: ['nombre']
              }
            },
            pasos: { type: 'ARRAY', items: { type: 'STRING' } },
            notas: texto,
            idioma: texto,
            confianza: { type: 'NUMBER' },
            campos_dudosos: { type: 'ARRAY', items: { type: 'STRING' } }
          },
          required: ['es_receta', 'paginas', 'confianza']
        }
      }
    },
    required: ['recetas']
  };
}

// ---------------------------------------------------------------- llamada

function resumenError_(cuerpo) {
  try {
    const d = JSON.parse(cuerpo);
    if (d.error && d.error.message) return String(d.error.message).slice(0, 300);
  } catch (e) { /* no era JSON */ }
  return String(cuerpo).slice(0, 300);
}

function textoDeRespuesta_(cuerpo) {
  const d = JSON.parse(cuerpo);
  if (d.promptFeedback && d.promptFeedback.blockReason) {
    throw crearError_('gemini', 'Gemini bloqueó la petición: ' + d.promptFeedback.blockReason);
  }
  const c = d.candidates && d.candidates[0];
  if (!c) throw crearError_('gemini', 'Respuesta de Gemini sin candidatos');
  const texto = ((c.content && c.content.parts) || []).map(function (p) { return p.text || ''; }).join('');
  if (!texto) throw crearError_('gemini', 'Respuesta vacía de Gemini (finishReason=' + c.finishReason + ')');
  return texto;
}

/**
 * Envía el prompt y las imágenes. Devuelve el texto (JSON) de la respuesta.
 * Errores con e.tipo: 'cuota' y 'temporal' (parar y reintentar luego, sin culpar a las fotos), 'config' (clave/modelo mal: parar),
 * 'gemini' o 'formato' (fallo de este lote: reintentar y, si persiste, a Errores).
 */
function generarContenido_(modelo, partes, esquema) {
  const clave = prop_('GEMINI_API_KEY');
  if (!clave) throw crearError_('config', 'Falta GEMINI_API_KEY en las Propiedades del script.');
  const url = GEMINI_URL + encodeURIComponent(modelo) + ':generateContent';
  const opciones = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': clave },
    muteHttpExceptions: true,
    payload: JSON.stringify({
      contents: [{ role: 'user', parts: partes }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 16384,
        responseMimeType: 'application/json',
        responseSchema: esquema
      }
    })
  };

  for (let intento = 1; intento <= 3; intento++) {
    const r = UrlFetchApp.fetch(url, opciones);
    const codigo = r.getResponseCode();
    const cuerpo = r.getContentText();
    if (codigo === 200) return textoDeRespuesta_(cuerpo);

    if (codigo === 429) {
      if (tipoError429(cuerpo) === 'dia') {
        agotarCuotaHoy_();
        throw crearError_('cuota', 'Cuota diaria de Gemini agotada. Se reanuda cuando se renueve.');
      }
      if (intento === 1) { Utilities.sleep(30000); continue; }
      throw crearError_('cuota', 'Límite por minuto de Gemini. Se reintentará en la siguiente ejecución.');
    }
    // 502/503/504 = Gemini saturado o caído un rato: no es culpa de la foto. Se espera y, si sigue,
    // se devuelve un error 'temporal' (se para la tanda y se reintenta luego sin gastar intentos).
    if (codigo === 502 || codigo === 503 || codigo === 504) {
      if (intento < 3) { Utilities.sleep(intento === 1 ? 8000 : 20000); continue; }
      throw crearError_('temporal', 'Gemini saturado (' + codigo + '). Se reintentará solo en la siguiente ejecución.');
    }
    if (codigo >= 500 && intento === 1) { Utilities.sleep(8000); continue; }
    if (codigo === 401 || codigo === 403 || codigo === 404 || (codigo === 400 && /API key/i.test(cuerpo))) {
      throw crearError_('config', 'Gemini ' + codigo + ': ' + resumenError_(cuerpo));
    }
    throw crearError_('gemini', 'Gemini ' + codigo + ': ' + resumenError_(cuerpo));
  }
  throw crearError_('gemini', 'Gemini no respondió tras reintentar');
}

// ======================================================================
// Datos.gs
// ======================================================================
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

// ======================================================================
// Procesador.gs
// ======================================================================
/**
 * PROCESADOR AUTOMÁTICO.
 * Un trigger temporal llama a procesarEntrada() cada pocos minutos:
 *   1. mira la carpeta ENTRADA,
 *   2. agrupa las fotos subidas seguidas en lotes y espera a que dejen de llegar más,
 *   3. manda cada lote a Gemini (1 petición por lote),
 *   4. guarda las recetas en el Sheet y mueve las fotos a "Fotos de recetas".
 */

const PRESUPUESTO_MS = 200000; // no empieza lotes nuevos pasados ~3,3 min (el límite de Apps Script es 6 min)

function procesarEntrada() {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return; // ya hay una ejecución en marcha
  try {
    procesarEntrada_();
  } catch (e) {
    registrar_('ERROR', 'Fallo en procesarEntrada: ' + e.message, e.stack);
  } finally {
    lock.releaseLock();
  }
}

function carpetas_() {
  const f = function (clave) {
    const id = prop_(clave);
    if (!id) throw crearError_('config', 'Falta ejecutar setup() (no existe ' + clave + ').');
    return DriveApp.getFolderById(id);
  };
  return { entrada: f('ENTRADA_ID'), fotos: f('FOTOS_ID'), errores: f('ERRORES_ID'), duplicadas: f('DUPLICADAS_ID') };
}

function moverA_(archivo, carpeta, motivo) {
  archivo.moveTo(carpeta);
  if (motivo) archivo.setDescription(String(motivo).slice(0, 400));
}

function listarEntrada_(c) {
  const out = [];
  const it = c.entrada.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const mime = f.getMimeType();
    if (!MIMES_ACEPTADOS[mime]) {
      moverA_(f, c.errores, 'Tipo de archivo no soportado: ' + mime);
      registrar_('WARN', 'Archivo no soportado movido a Errores: ' + f.getName(), mime);
      continue;
    }
    out.push({ id: f.getId(), nombre: f.getName(), creado: f.getDateCreated().getTime(), mime: mime, tam: f.getSize(), file: f });
  }
  return out;
}

function intentosDe_(archivo) {
  const m = String(archivo.getDescription() || '').match(/intentos=(\d+)/);
  return m ? Number(m[1]) : 0;
}

/** Anota un fallo en la foto; tras MAX_INTENTOS la aparta a Errores para no bloquear la cola. */
function anotarFallo_(lote, c, error) {
  lote.forEach(function (f) {
    if (f.movida) return; // ya salió de ENTRADA (duplicada, ya registrada...): no tocarla
    const n = intentosDe_(f.file) + 1;
    if (n >= ajuste_('MAX_INTENTOS')) {
      moverA_(f.file, c.errores, 'Falló ' + n + ' veces. Último error: ' + error.message);
      registrar_('ERROR', 'Foto movida a Errores tras ' + n + ' intentos: ' + f.nombre, error.message);
    } else {
      f.file.setDescription('intentos=' + n + ' · ' + String(error.message).slice(0, 300));
    }
  });
}

function huellaMd5_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function extension_(nombre) {
  const m = String(nombre).match(/\.[A-Za-z0-9]{2,5}$/);
  return m ? m[0].toLowerCase() : '';
}

function procesarEntrada_() {
  const t0 = Date.now();
  const c = carpetas_();
  const archivos = listarEntrada_(c);
  if (!archivos.length) return;

  const ctx = {
    carpetas: c,
    conocidos: conocidos_(),
    categorias: leerCategorias_(),
    modelo: ajuste_('MODELO_GEMINI')
  };
  const grupos = agruparPorHueco(archivos, ajuste_('HUECO_LOTE_MIN') * 60000, ajuste_('MAX_FOTOS_LOTE'));

  for (let i = 0; i < grupos.length; i++) {
    if (Date.now() - t0 > PRESUPUESTO_MS) break;
    const grupo = grupos[i];
    if (!loteEstable(grupo, Date.now(), ajuste_('ESPERA_MIN') * 60000)) continue; // aún están subiendo fotos

    if (cuotaRestante_() <= 0) {
      if (prop_('AVISO_CUOTA') !== diaCuota_()) {
        setProp_('AVISO_CUOTA', diaCuota_());
        registrar_('INFO', 'Límite diario de Gemini alcanzado (' + ajuste_('LIMITE_DIARIO') + '). Las fotos siguen en ENTRADA y se procesarán al renovarse la cuota.');
      }
      break;
    }

    try {
      procesarGrupo_(grupo, ctx);
    } catch (e) {
      if (e.tipo === 'cuota') { registrar_('INFO', e.message); break; }
      if (e.tipo === 'temporal') { devolverPeticion_(); registrar_('WARN', e.message); break; }
      if (e.tipo === 'config') { registrar_('ERROR', 'Configuración: ' + e.message); break; }
      registrar_('ERROR', 'Lote fallido (' + grupo.map(function (f) { return f.nombre; }).join(', ') + '): ' + e.message, e.stack);
      anotarFallo_(grupo, c, e);
    }
  }
}

function procesarGrupo_(grupo, ctx) {
  const c = ctx.carpetas;

  // 1) Fotos ya registradas en una receta (quedaron sin mover por un fallo anterior): solo se mueven.
  let lote = [];
  grupo.forEach(function (f) {
    if (ctx.conocidos.ids[f.id]) { moverA_(f.file, c.fotos); f.movida = true; } else { lote.push(f); }
  });

  // 2) Leer bytes, calcular huella y apartar duplicados exactos.
  const vistas = {};
  lote = lote.filter(function (f) {
    if (f.tam > ajuste_('MAX_MB_LOTE') * 1048576) {
      moverA_(f.file, c.errores, 'Archivo demasiado pesado (' + Math.round(f.tam / 1048576) + ' MB)');
      f.movida = true;
      registrar_('WARN', 'Archivo demasiado pesado movido a Errores: ' + f.nombre);
      return false;
    }
    f.bytes = f.file.getBlob().getBytes();
    f.huella = huellaMd5_(f.bytes);
    if (ctx.conocidos.huellas[f.huella] || vistas[f.huella]) {
      moverA_(f.file, c.duplicadas, 'Duplicada de una foto ya procesada');
      f.movida = true;
      registrar_('INFO', 'Foto duplicada movida a Duplicadas: ' + f.nombre);
      return false;
    }
    vistas[f.huella] = true;
    return true;
  });
  if (!lote.length) return;

  const total = lote.reduce(function (s, f) { return s + f.bytes.length; }, 0);
  if (total > ajuste_('MAX_MB_LOTE') * 1048576) {
    lote.forEach(function (f) { moverA_(f.file, c.errores, 'Lote demasiado pesado (' + Math.round(total / 1048576) + ' MB): sube menos fotos juntas'); f.movida = true; });
    registrar_('WARN', 'Lote demasiado pesado movido a Errores (' + Math.round(total / 1048576) + ' MB)');
    return;
  }

  // 3) Gemini
  const partes = [{ text: promptReceta_(lote.length, ctx.categorias) }];
  lote.forEach(function (f, i) {
    partes.push({ text: 'Imagen ' + (i + 1) + ' (archivo ' + f.nombre + '):' });
    partes.push({ inlineData: { mimeType: f.mime === 'image/jpg' ? 'image/jpeg' : f.mime, data: Utilities.base64Encode(f.bytes) } });
  });
  contarPeticion_();
  const texto = generarContenido_(ctx.modelo, partes, esquemaReceta_());
  const json = extraerJson(texto);
  if (!json) throw crearError_('formato', 'Gemini no devolvió un JSON válido: ' + String(texto).slice(0, 200));

  // 4) Validar
  const val = validarRecetas(json, {
    umbral: ajuste_('UMBRAL_CONFIANZA'),
    categorias: ctx.categorias,
    numImagenes: lote.length
  });
  if (!val.recetas.length) {
    const motivo = val.descartes.join(' | ') || 'Gemini no encontró ninguna receta';
    lote.forEach(function (f) { moverA_(f.file, c.errores, 'No se detectó receta: ' + motivo); f.movida = true; });
    registrar_('WARN', 'Sin recetas en el lote; fotos movidas a Errores', motivo);
    return;
  }

  // 5) Guardar
  const reparto = repartirFotos(val.recetas, lote.length);
  const ahora = Date.now();
  const nuevas = val.recetas.map(function (r, k) {
    const fotos = reparto[k].map(function (i) { return lote[i]; }).filter(Boolean);
    r.id = 'r' + idCorto_();
    r.fotos = fotos.map(function (f) { return f.id; });
    r.huellas = fotos.map(function (f) { return f.huella; });
    r.creada = ahora;
    r._fotos = fotos;
    return r;
  });
  conLock_(function () { agregarRecetas_(nuevas); });

  // 6) Mover y renombrar las fotos (si algo falla aquí, el id ya registrado evita duplicar en la siguiente pasada)
  nuevas.forEach(function (r) {
    r._fotos.forEach(function (f, n) {
      ctx.conocidos.ids[f.id] = true;
      ctx.conocidos.huellas[f.huella] = true;
      try {
        f.file.moveTo(c.fotos);
        f.file.setName(r.id + '_' + (n + 1) + extension_(f.nombre));
        f.file.setDescription('');
      } catch (e) {
        registrar_('WARN', 'No se pudo mover la foto ' + f.nombre, e.message);
      }
    });
    registrar_('INFO', 'Receta añadida: ' + r.titulo + ' (' + r._fotos.length + ' foto/s, confianza ' + r.confianza.toFixed(2) + ', ' + r.estado + ')',
      r.motivo_revision);
  });
}

// ======================================================================
// Web.gs
// ======================================================================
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

// ======================================================================
// Setup.gs
// ======================================================================
/**
 * INSTALACIÓN Y DIAGNÓSTICO. Se ejecutan a mano desde el editor de Apps Script
 * (menú desplegable de funciones → ▶ Ejecutar). Es seguro repetirlas.
 *
 *   setup()             crea carpetas, hojas y categorías
 *   compartir()         da acceso de edición a COMPARTIR_CON
 *   listarModelos()     muestra los modelos de Gemini que acepta tu clave
 *   probarGemini()      comprueba que la clave y el modelo funcionan
 *   instalarTrigger()   activa el procesado automático
 *   diagnostico()       resumen del estado
 */

function obtenerOCrearCarpeta_(clave, padre, nombre) {
  const id = prop_(clave);
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) { /* se recrea */ }
  }
  const f = padre ? padre.createFolder(nombre) : DriveApp.createFolder(nombre);
  setProp_(clave, f.getId());
  return f;
}

function preparaHoja_(libro, nombre, cabecera) {
  let h = libro.getSheetByName(nombre);
  if (!h) h = libro.insertSheet(nombre);
  h.getRange(1, 1, 1, cabecera.length).setValues([cabecera]).setFontWeight('bold');
  h.setFrozenRows(1);
  return h;
}

function setup() {
  const raiz = obtenerOCrearCarpeta_('RAIZ_ID', null, NOMBRES.RAIZ);
  obtenerOCrearCarpeta_('ENTRADA_ID', raiz, NOMBRES.ENTRADA);
  obtenerOCrearCarpeta_('FOTOS_ID', raiz, NOMBRES.FOTOS);
  obtenerOCrearCarpeta_('ERRORES_ID', raiz, NOMBRES.ERRORES);
  obtenerOCrearCarpeta_('DUPLICADAS_ID', raiz, NOMBRES.DUPLICADAS);

  let libro = null;
  if (prop_('SHEET_ID')) { try { libro = SpreadsheetApp.openById(prop_('SHEET_ID')); } catch (e) { libro = null; } }
  if (!libro) {
    libro = SpreadsheetApp.create(NOMBRES.LIBRO);
    DriveApp.getFileById(libro.getId()).moveTo(raiz);
    setProp_('SHEET_ID', libro.getId());
  }

  const hojaRecetas = preparaHoja_(libro, HOJAS.RECETAS, COLUMNAS);
  const hojaCats = preparaHoja_(libro, HOJAS.CATEGORIAS, COLUMNAS_CATEGORIAS);
  preparaHoja_(libro, HOJAS.REGISTRO, COLUMNAS_REGISTRO);
  const sobrante = libro.getSheetByName('Hoja 1') || libro.getSheetByName('Sheet1');
  if (sobrante && libro.getSheets().length > 1) libro.deleteSheet(sobrante);

  if (hojaCats.getLastRow() < 2) {
    const filas = categoriasIniciales().map(function (c) { return [c.id, c.nombre, c.padre, c.orden]; });
    hojaCats.getRange(2, 1, filas.length, COLUMNAS_CATEGORIAS.length).setValues(filas);
  }
  hojaRecetas.getRange(1, 1, 1, COLUMNAS.length).setBackground('#f3e9dc');

  compartir();
  registrar_('INFO', 'setup() completado');
  Logger.log('Listo.\nCarpeta raíz: ' + raiz.getUrl() + '\nHoja: ' + libro.getUrl() +
    '\nSiguiente paso: guarda GEMINI_API_KEY en Propiedades del script y ejecuta probarGemini().');
}

function compartir() {
  const lista = String(prop_('COMPARTIR_CON') || '').split(/[,;\s]+/).filter(Boolean);
  if (!lista.length) { Logger.log('COMPARTIR_CON está vacío: no se comparte con nadie.'); return; }
  const raiz = DriveApp.getFolderById(prop_('RAIZ_ID'));
  const libro = DriveApp.getFileById(prop_('SHEET_ID'));
  lista.forEach(function (email) {
    try {
      raiz.addEditor(email);
      libro.addEditor(email);
      Logger.log('Compartido con ' + email);
    } catch (e) {
      Logger.log('No se pudo compartir con ' + email + ': ' + e.message);
    }
  });
}

/** Nombres de los modelos que acepta la clave para generateContent. */
function listarModelosApi_() {
  const clave = prop_('GEMINI_API_KEY');
  if (!clave) throw crearError_('config', 'Falta GEMINI_API_KEY en las Propiedades del script.');
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
    { headers: { 'x-goog-api-key': clave }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw crearError_('config', 'Gemini ' + r.getResponseCode() + ': ' + resumenError_(r.getContentText()));
  return (JSON.parse(r.getContentText()).models || [])
    .filter(function (m) { return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0; })
    .map(function (m) { return String(m.name).replace(/^models\//, ''); });
}

function listarModelos() {
  try {
    Logger.log('Modelos que aceptan generateContent con tu clave:\n' + listarModelosApi_().join('\n') +
      '\n\nModelo en uso: ' + ajuste_('MODELO_GEMINI') + '  (cámbialo con la propiedad MODELO_GEMINI)');
  } catch (e) { Logger.log(e.message); }
}

function probarGemini() {
  const modelo = ajuste_('MODELO_GEMINI');
  try {
    const texto = generarContenido_(modelo, [{ text: 'Devuelve el JSON {"recetas":[]} y nada más.' }], esquemaReceta_());
    Logger.log('OK con el modelo "' + modelo + '". Respuesta: ' + texto);
  } catch (e) {
    Logger.log('FALLÓ con el modelo "' + modelo + '": ' + e.message + '\nEjecuta listarModelos() y ajusta MODELO_GEMINI.');
  }
}

function instalarTrigger() {
  quitarTrigger();
  ScriptApp.newTrigger('procesarEntrada').timeBased().everyMinutes(ajuste_('CADA_MIN')).create();
  Logger.log('Trigger instalado: procesarEntrada cada ' + ajuste_('CADA_MIN') + ' minutos.');
}

function quitarTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'procesarEntrada') ScriptApp.deleteTrigger(t);
  });
}

function diagnostico() {
  const out = [];
  out.push('Modelo: ' + ajuste_('MODELO_GEMINI'));
  out.push('Clave de Gemini: ' + (prop_('GEMINI_API_KEY') ? 'guardada' : 'FALTA'));
  out.push('Peticiones hoy: ' + usadasHoy_() + ' de ' + ajuste_('LIMITE_DIARIO') + ' (día de cuota ' + diaCuota_() + ')');
  const triggers = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'procesarEntrada'; });
  out.push('Trigger automático: ' + (triggers.length ? 'activo' : 'NO instalado (ejecuta instalarTrigger)'));
  try {
    const entrada = DriveApp.getFolderById(prop_('ENTRADA_ID'));
    let n = 0;
    const it = entrada.getFiles();
    while (it.hasNext()) { it.next(); n++; }
    out.push('Fotos pendientes en ENTRADA: ' + n);
    out.push('Recetas guardadas: ' + leerRecetas_().length);
    const h = hoja_(HOJAS.REGISTRO);
    const total = h.getLastRow() - 1;
    if (total > 0) {
      const desde = Math.max(2, h.getLastRow() - 4);
      out.push('Últimas entradas del Registro:');
      h.getRange(desde, 1, h.getLastRow() - desde + 1, 4).getValues().forEach(function (f) {
        out.push('  ' + fechaIso_(f[0]) + ' [' + f[1] + '] ' + f[2]);
      });
    }
  } catch (e) {
    out.push('Aún no está instalado: ' + e.message);
  }
  Logger.log(out.join('\n'));
}

// ---------------------------------------------------------------- instalación en un solo paso

function probarModelo_(modelo) {
  try {
    generarContenido_(modelo, [{ text: 'Devuelve el JSON {"recetas":[]} y nada más.' }], esquemaReceta_());
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e };
  }
}

/** Comprueba la clave y el modelo; si el modelo no sirve, busca y guarda uno que funcione. */
function asegurarModelo_() {
  const actual = ajuste_('MODELO_GEMINI');
  let r = probarModelo_(actual);
  if (r.ok) return { ok: true, modelo: actual };
  if (r.error.tipo === 'cuota') return { ok: true, modelo: actual, aviso: 'No pude comprobarlo ahora (límite de uso de Gemini), pero la clave parece válida.' };
  if (/API key|API_KEY|not valid|invalid/i.test(r.error.message) && !/model/i.test(r.error.message)) {
    return { ok: false, motivo: 'Gemini no acepta la clave. Revisa que la hayas copiado entera y sin espacios. (' + r.error.message + ')' };
  }
  let nombres;
  try { nombres = listarModelosApi_(); } catch (e) { return { ok: false, motivo: e.message }; }
  const candidatos = ordenarModelosFlash(nombres).filter(function (n) { return n !== actual; }).slice(0, 4);
  for (let i = 0; i < candidatos.length; i++) {
    r = probarModelo_(candidatos[i]);
    if (r.ok) { setProp_('MODELO_GEMINI', candidatos[i]); return { ok: true, modelo: candidatos[i], cambiado: true }; }
  }
  return { ok: false, motivo: 'Ningún modelo de Gemini funcionó con esta clave. Último error: ' + (r.error ? r.error.message : 'desconocido') };
}

/**
 * LA ÚNICA FUNCIÓN QUE HAY QUE EJECUTAR: crea carpetas y hoja, comprueba la clave de Gemini
 * (y elige un modelo que funcione) y activa el procesado automático. Es seguro repetirla.
 * Al final escribe un veredicto claro: "TODO LISTO" o qué falta.
 */
function instalarTodo() {
  const lineas = [];
  let bien = true;
  const ok = function (m) { lineas.push('  ✔ ' + m); };
  const mal = function (m) { lineas.push('  ✘ ' + m); bien = false; };
  try {
    if (!prop_('GEMINI_API_KEY')) {
      mal('Falta la clave de Gemini. Guárdala en Propiedades de la secuencia de comandos con el nombre GEMINI_API_KEY (paso 8 de la guía) y vuelve a ejecutar instalarTodo.');
    } else {
      setup();
      ok('Carpeta "Recetario" y hoja de cálculo creadas en tu Drive');
      const m = asegurarModelo_();
      if (m.ok) {
        ok('Gemini funciona (modelo ' + m.modelo + (m.cambiado ? ', elegido automáticamente' : '') + ')');
        if (m.aviso) lineas.push('    · ' + m.aviso);
      } else {
        mal(m.motivo);
      }
      instalarTrigger();
      ok('Procesado automático activado (cada ' + ajuste_('CADA_MIN') + ' minutos)');
      lineas.push('');
      lineas.push('  Carpeta donde soltar las fotos: ' + DriveApp.getFolderById(prop_('ENTRADA_ID')).getUrl());
    }
  } catch (e) {
    mal('Error inesperado: ' + e.message);
  }
  Logger.log('\n' + (bien ? '✅ TODO LISTO' : '❌ NO ESTÁ LISTO') + '\n' + lineas.join('\n') + '\n');
}
