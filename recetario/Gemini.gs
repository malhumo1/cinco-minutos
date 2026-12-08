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
