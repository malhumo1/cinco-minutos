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
