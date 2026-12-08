// Prueba de extremo a extremo con Drive/Sheets/Gemini simulados:  node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearEntorno, RECETA_BASE } = require('./gas_mock');

function nuevo(propiedades) {
  const e = crearEntorno();
  e.run('setup()');
  e.estado.props.GEMINI_API_KEY = 'clave-falsa';
  Object.assign(e.estado.props, propiedades || {});
  return e;
}
const err429Dia = { codigo: 429, cuerpo: { error: { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } } };
const err429Min = { codigo: 429, cuerpo: { error: { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }] } } };
const tresFotos = (e) => { e.subirFoto('IMG_001.jpg', 'uno', 10); e.subirFoto('IMG_002.jpg', 'dos', 10); e.subirFoto('IMG_003.jpg', 'tres', 9); };

test('setup crea carpetas, hojas y categorías, y es repetible', () => {
  const e = crearEntorno();
  e.run('setup()');
  const p = Object.assign({}, e.estado.props);
  for (const k of ['RAIZ_ID', 'ENTRADA_ID', 'FOTOS_ID', 'ERRORES_ID', 'DUPLICADAS_ID', 'SHEET_ID']) assert.ok(p[k], k);
  const libro = e.estado.libros[p.SHEET_ID];
  assert.deepEqual(libro.hojas.map((h) => h.n).sort(), ['Categorias', 'Recetas', 'Registro']);
  assert.deepEqual(libro.getSheetByName('Recetas').g[0], e.plano(e.run('COLUMNAS')));
  const cats = e.plano(e.run('leerCategorias_()'));
  assert.equal(cats.length, e.plano(e.run('categoriasIniciales()')).length);
  e.run('setup()');
  assert.deepEqual(e.estado.props.ENTRADA_ID, p.ENTRADA_ID);
  assert.equal(e.plano(e.run('leerCategorias_()')).length, cats.length);
  assert.equal(Object.keys(e.estado.libros).length, 1);
});

test('compartir da acceso de edición a los emails indicados', () => {
  const e = crearEntorno();
  e.estado.props.COMPARTIR_CON = 'hijo@example.com, otra@example.com';
  e.run('setup()');
  assert.deepEqual(e.estado.carpetas[e.estado.props.RAIZ_ID].editores, ['hijo@example.com', 'otra@example.com']);
  assert.deepEqual(e.estado.libros[e.estado.props.SHEET_ID].editores, ['hijo@example.com', 'otra@example.com']);
});

test('flujo feliz: 3 fotos seguidas → 1 receta publicada, fotos movidas y renombradas', () => {
  const e = nuevo();
  tresFotos(e);
  e.estado.gemini = () => e.respuestaOk([Object.assign({}, RECETA_BASE, { paginas: [1, 2, 3] })]);
  e.run('procesarEntrada()');

  const filas = e.filasRecetas();
  assert.equal(filas.length, 1);
  assert.equal(filas[0].titulo, 'Lentejas estofadas');
  assert.equal(filas[0].estado, 'Publicada');
  assert.equal(filas[0].categoria_ids, 'c-legumbres');
  assert.equal(filas[0].t_total, 55);
  assert.equal(filas[0].fotos_ids.split('|').length, 3);
  assert.equal(filas[0].huellas.split('|').length, 3);

  assert.equal(e.archivosEn('ENTRADA_ID').length, 0);
  const fotos = e.archivosEn('FOTOS_ID');
  assert.equal(fotos.length, 3);
  fotos.forEach((f) => assert.match(f.nombre, new RegExp('^' + filas[0].id + '_[123]\\.jpg$')));

  assert.equal(e.estado.fetches.length, 1);
  const { url, opts, cuerpo } = e.estado.fetches[0];
  assert.match(url, /:generateContent$/);
  assert.equal(opts.headers['x-goog-api-key'], 'clave-falsa'); // la clave va en cabecera, no en la URL
  assert.ok(!url.includes('clave-falsa'));
  const partes = cuerpo.contents[0].parts;
  assert.equal(partes.filter((p) => p.inlineData).length, 3);
  assert.ok(partes[0].text.includes('Legumbres'), 'el prompt incluye las categorías existentes');
  assert.equal(cuerpo.generationConfig.responseMimeType, 'application/json');
  assert.ok(cuerpo.generationConfig.responseSchema.properties.recetas);
  assert.equal(e.run('usadasHoy_()'), 1);
});

test('lote aún "caliente" (subiendo): no se procesa ni se gasta cuota', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'uno', 1);
  e.estado.gemini = () => { throw new Error('no debería llamarse'); };
  e.run('procesarEntrada()');
  assert.equal(e.estado.fetches.length, 0);
  assert.equal(e.archivosEn('ENTRADA_ID').length, 1);
  assert.equal(e.run('usadasHoy_()'), 0);
});

test('un lote con dos recetas distintas se separa y reparte las fotos', () => {
  const e = nuevo();
  tresFotos(e);
  e.estado.gemini = () => e.respuestaOk([
    Object.assign({}, RECETA_BASE, { paginas: [1], titulo: 'Receta A' }),
    Object.assign({}, RECETA_BASE, { paginas: [2, 3], titulo: 'Receta B' })
  ]);
  e.run('procesarEntrada()');
  const filas = e.filasRecetas();
  assert.deepEqual(filas.map((f) => f.titulo), ['Receta A', 'Receta B']);
  assert.deepEqual(filas.map((f) => f.fotos_ids.split('|').length), [1, 2]);
  assert.equal(e.estado.fetches.length, 1, 'una sola petición para todo el lote');
});

test('foto duplicada (mismo contenido) va a Duplicadas sin gastar petición', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'contenido-igual', 10);
  e.estado.gemini = () => e.respuestaOk([RECETA_BASE]);
  e.run('procesarEntrada()');
  assert.equal(e.estado.fetches.length, 1);
  e.subirFoto('IMG_999.jpg', 'contenido-igual', 10);
  e.run('procesarEntrada()');
  assert.equal(e.estado.fetches.length, 1);
  assert.equal(e.archivosEn('DUPLICADAS_ID').length, 1);
  assert.equal(e.filasRecetas().length, 1);
});

test('recuperación: foto ya registrada que quedó en ENTRADA solo se mueve (sin Gemini ni duplicar)', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'uno', 10);
  e.estado.gemini = () => e.respuestaOk([RECETA_BASE]);
  e.run('procesarEntrada()');
  const foto = e.archivosEn('FOTOS_ID')[0];
  foto.carpeta = e.estado.props.ENTRADA_ID; // simula un fallo al mover
  e.run('procesarEntrada()');
  assert.equal(e.estado.fetches.length, 1);
  assert.equal(e.filasRecetas().length, 1);
  assert.equal(e.archivosEn('FOTOS_ID').length, 1);
  assert.equal(e.archivosEn('ENTRADA_ID').length, 0);
});

test('cuota DIARIA agotada: se para, no cuenta intentos y no vuelve a llamar hasta que se renueve', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'uno', 10);
  e.estado.gemini = () => err429Dia;
  e.run('procesarEntrada()');
  assert.equal(e.estado.fetches.length, 1);
  assert.equal(e.archivosEn('ENTRADA_ID').length, 1);
  assert.equal(e.archivosEn('ENTRADA_ID')[0].desc, '', 'no es culpa de la foto');
  assert.equal(e.run('cuotaRestante_()'), 0);
  e.run('procesarEntrada()');
  e.run('procesarEntrada()');
  assert.equal(e.estado.fetches.length, 1, 'no insiste');
  assert.equal(e.registro().filter((r) => /Límite diario/.test(r.mensaje)).length, 1, 'avisa una sola vez al día');
  // al día siguiente (otra fecha de cuota) vuelve a intentarlo
  e.estado.props.CUOTA_DIA = '2000-01-01';
  e.estado.gemini = () => e.respuestaOk([RECETA_BASE]);
  e.run('procesarEntrada()');
  assert.equal(e.filasRecetas().length, 1);
});

test('límite por MINUTO: reintenta una vez tras esperar y, si sigue, deja la foto para después', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'uno', 10);
  e.estado.gemini = () => err429Min;
  e.run('procesarEntrada()');
  assert.equal(e.estado.fetches.length, 2);
  assert.equal(e.estado.sleeps, 1);
  assert.equal(e.archivosEn('ENTRADA_ID')[0].desc, '');
  assert.ok(e.run('cuotaRestante_()') > 0, 'la cuota diaria no se da por agotada');
});

test('error 500 persistente: 3 ejecuciones y la foto se aparta a Errores sin bloquear la cola', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'uno', 10);
  e.estado.gemini = () => ({ codigo: 500, cuerpo: { error: { message: 'boom' } } });
  e.run('procesarEntrada()');
  assert.match(e.archivosEn('ENTRADA_ID')[0].desc, /^intentos=1/);
  e.run('procesarEntrada()');
  assert.match(e.archivosEn('ENTRADA_ID')[0].desc, /^intentos=2/);
  e.run('procesarEntrada()');
  assert.equal(e.archivosEn('ENTRADA_ID').length, 0);
  assert.equal(e.archivosEn('ERRORES_ID').length, 1);
  assert.match(e.archivosEn('ERRORES_ID')[0].desc, /Falló 3 veces/);
});

test('Gemini saturado (503): espera, no cuenta intentos, no gasta cuota y se recupera solo', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'uno', 10);
  e.estado.gemini = () => ({ codigo: 503, cuerpo: { error: { message: 'high demand' } } });
  for (let i = 0; i < 6; i++) e.run('procesarEntrada()');
  assert.equal(e.archivosEn('ENTRADA_ID').length, 1, 'la foto sigue en ENTRADA');
  assert.equal(e.archivosEn('ERRORES_ID').length, 0, 'nunca va a Errores por esto');
  assert.equal(e.archivosEn('ENTRADA_ID')[0].desc, '', 'sin intentos anotados');
  assert.equal(e.run('usadasHoy_()'), 0, 'las peticiones fallidas no gastan cuota diaria');
  assert.ok(e.registro().some((r) => r.nivel === 'WARN' && /saturado/.test(r.mensaje)));
  e.estado.gemini = () => e.respuestaOk([RECETA_BASE]);
  e.run('procesarEntrada()');
  assert.equal(e.filasRecetas().length, 1, 'cuando Gemini vuelve, se procesa');
  assert.equal(e.archivosEn('ENTRADA_ID').length, 0);
});

test('clave o modelo incorrectos (403): se detiene y NO cuenta intentos contra las fotos', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'uno', 10);
  e.estado.gemini = () => ({ codigo: 403, cuerpo: { error: { message: 'API key not valid' } } });
  for (let i = 0; i < 5; i++) e.run('procesarEntrada()');
  assert.equal(e.archivosEn('ENTRADA_ID').length, 1);
  assert.equal(e.archivosEn('ENTRADA_ID')[0].desc, '');
  assert.ok(e.registro().some((r) => r.nivel === 'ERROR' && /Configuración/.test(r.mensaje)));
});

test('falta la clave de Gemini: error de configuración claro', () => {
  const e = nuevo();
  delete e.estado.props.GEMINI_API_KEY;
  e.subirFoto('IMG_001.jpg', 'uno', 10);
  e.run('procesarEntrada()');
  assert.equal(e.estado.fetches.length, 0);
  assert.ok(e.registro().some((r) => /Falta GEMINI_API_KEY/.test(r.mensaje)));
});

test('imagen que no es una receta → Errores con motivo, sin crear filas', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'ticket', 10);
  e.estado.gemini = () => e.respuestaOk([{ es_receta: false, paginas: [1], confianza: 0.9, campos_dudosos: ['es un ticket de compra'] }]);
  e.run('procesarEntrada()');
  assert.equal(e.filasRecetas().length, 0);
  assert.equal(e.archivosEn('ERRORES_ID').length, 1);
  assert.match(e.archivosEn('ERRORES_ID')[0].desc, /ticket de compra/);
});

test('respuesta que no es JSON: cuenta como intento fallido', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'uno', 10);
  e.estado.gemini = () => ({ codigo: 200, cuerpo: { candidates: [{ content: { parts: [{ text: 'lo siento, no puedo' }] } }] } });
  e.run('procesarEntrada()');
  assert.match(e.archivosEn('ENTRADA_ID')[0].desc, /^intentos=1/);
  assert.equal(e.filasRecetas().length, 0);
});

test('LIMITE_DIARIO se respeta: el segundo lote espera al día siguiente', () => {
  const e = nuevo({ LIMITE_DIARIO: '1' });
  e.subirFoto('IMG_001.jpg', 'uno', 120);
  e.subirFoto('IMG_002.jpg', 'dos', 10); // hueco grande: es otro lote
  e.estado.gemini = () => e.respuestaOk([RECETA_BASE]);
  e.run('procesarEntrada()');
  assert.equal(e.filasRecetas().length, 1);
  assert.equal(e.estado.fetches.length, 1);
  assert.equal(e.archivosEn('ENTRADA_ID').length, 1);
});

test('archivos que no son imagen/PDF y archivos demasiado pesados van a Errores', () => {
  const e = nuevo({ MAX_MB_LOTE: '0.000001' });
  e.subirFoto('notas.txt', 'hola', 10, 'text/plain');
  e.subirFoto('IMG_001.jpg', 'x'.repeat(100), 10);
  e.estado.gemini = () => { throw new Error('no debería llamarse'); };
  e.run('procesarEntrada()');
  assert.equal(e.archivosEn('ERRORES_ID').length, 2);
  assert.equal(e.archivosEn('ENTRADA_ID').length, 0);
});

test('PDF y HEIC se aceptan y viajan con su tipo MIME', () => {
  const e = nuevo();
  e.subirFoto('receta.pdf', 'pdf', 10, 'application/pdf');
  e.estado.gemini = () => e.respuestaOk([RECETA_BASE]);
  e.run('procesarEntrada()');
  const partes = e.estado.fetches[0].cuerpo.contents[0].parts.filter((p) => p.inlineData);
  assert.equal(partes[0].inlineData.mimeType, 'application/pdf');
  assert.equal(e.filasRecetas().length, 1);
  assert.match(e.archivosEn('FOTOS_ID')[0].nombre, /\.pdf$/);
});

test('receta dudosa se publica pero queda "Por revisar" con el motivo', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'manuscrito', 10);
  e.estado.gemini = () => e.respuestaOk([Object.assign({}, RECETA_BASE, { confianza: 0.4, campos_dudosos: ['cantidad de harina'] })]);
  e.run('procesarEntrada()');
  const f = e.filasRecetas()[0];
  assert.equal(f.estado, 'Por revisar');
  assert.match(f.motivo_revision, /Confianza baja/);
  assert.match(f.motivo_revision, /harina/);
});

test('trigger: se instala una sola vez y se puede quitar', () => {
  const e = nuevo();
  e.run('instalarTrigger()');
  e.run('instalarTrigger()');
  assert.equal(e.estado.triggers.length, 1);
  assert.equal(e.estado.triggers[0].min, 5);
  e.run('quitarTrigger()');
  assert.equal(e.estado.triggers.length, 0);
});

test('diagnostico y listarModelos no fallan', () => {
  const e = nuevo();
  e.estado.gemini = (url) => (/\/models\?/.test(url)
    ? { codigo: 200, cuerpo: { models: [{ name: 'models/gemini-x-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] } }
    : e.respuestaOk([]));
  e.run('diagnostico()');
  e.run('listarModelos()');
  e.run('probarGemini()');
  const texto = e.estado.log.join('\n');
  assert.match(texto, /Fotos pendientes en ENTRADA: 0/);
  assert.match(texto, /gemini-x-flash/);
  assert.ok(!/embed/.test(texto.split('Modelos que aceptan')[1] || ''));
  assert.match(texto, /OK con el modelo/);
});

// ----------------------------------------------------------------------------- visor (api_*)

function conUnaReceta() {
  const e = nuevo();
  tresFotos(e);
  e.estado.gemini = () => e.respuestaOk([Object.assign({}, RECETA_BASE, { paginas: [1, 2, 3] })]);
  e.run('procesarEntrada()');
  e.id = e.filasRecetas()[0].id;
  return e;
}

test('api_cargar devuelve índice ligero y categorías', () => {
  const e = conUnaReceta();
  const r = e.plano(e.run('api_cargar()'));
  assert.equal(r.ok, true);
  assert.equal(r.datos.indice.length, 1);
  const i = r.datos.indice[0];
  assert.equal(i.t, 'Lentejas estofadas');
  assert.deepEqual(i.c, ['c-legumbres']);
  assert.deepEqual(i.ing, ['lentejas', 'ajo']);
  assert.equal(i.tt, 55);
  assert.ok(i.fo && i.cr > 0);
  assert.ok(r.datos.categorias.length > 10);
  assert.equal(r.datos.usuario, 'padre@example.com');
});

test('api_cargar con la hoja inaccesible devuelve un error legible, no una excepción', () => {
  const e = conUnaReceta();
  e.estado.props.SHEET_ID = 'sheet_que_no_existe';
  const r = e.plano(e.run('api_cargar()'));
  assert.equal(r.ok, false);
  assert.match(r.error, /acceso|No tienes/i);
});

test('api_guardarReceta edita y recalcula campos derivados; rechaza datos inválidos', () => {
  const e = conUnaReceta();
  e.ctx.__id = e.id;
  const g = (cambios) => { e.ctx.__c = cambios; return e.plano(e.run('api_guardarReceta(__id, __c)')); };
  const r = g({
    titulo: 'Lentejas de la abuela', valoracion: 9, favorita: true, t_prep: 10, etiquetas: 'Invierno, cuchara, invierno',
    ingredientes_texto: '# Base\n250 g lentejas pardinas\n1 cebolla', pasos_texto: 'Uno\n\nDos\nTres',
    categoria_ids: ['c-legumbres', 'c-sopas-y-cremas', 'no-existe'], dificultad: 'media'
  });
  assert.equal(r.ok, true);
  assert.equal(r.datos.titulo, 'Lentejas de la abuela');
  assert.equal(r.datos.valoracion, 5, 'se acota a 5');
  assert.equal(r.datos.favorita, true);
  assert.equal(r.datos.t_total, 50);
  assert.deepEqual(r.datos.etiquetas, ['invierno', 'cuchara']);
  assert.deepEqual(r.datos.categoria_ids, ['c-legumbres', 'c-sopas-y-cremas']);
  assert.equal(r.datos.dificultad, 'Media');
  assert.equal(r.datos.ingredientes[0].seccion, 'Base');
  assert.equal(r.datos.ingredientes[0].cantidad_num, 250);
  assert.deepEqual(r.datos.pasos, ['Uno', 'Dos', 'Tres']);
  assert.equal(r.datos.fotos.length, 3, 'las fotos no se pierden al editar');
  assert.equal(r.datos.huellas.length, 3, 'las huellas tampoco');

  const fila = e.filasRecetas()[0];
  assert.equal(fila.ingredientes_norm, 'lentejas pardinas|cebolla');
  assert.ok(fila.texto_busqueda.includes('abuela'));

  assert.equal(g({ titulo: '   ' }).ok, false);
  assert.equal(g({ estado: 'Inventado' }).ok, false);
  e.ctx.__id = 'no-existe';
  assert.equal(g({ titulo: 'x' }).ok, false);
});

test('aprobar una receta "Por revisar" limpia el motivo', () => {
  const e = nuevo();
  e.subirFoto('IMG_001.jpg', 'a', 10);
  e.estado.gemini = () => e.respuestaOk([Object.assign({}, RECETA_BASE, { confianza: 0.3 })]);
  e.run('procesarEntrada()');
  e.ctx.__id = e.filasRecetas()[0].id;
  const r = e.plano(e.run("api_guardarReceta(__id, { estado: 'Publicada' })"));
  assert.equal(r.datos.estado, 'Publicada');
  assert.equal(r.datos.motivo_revision, '');
});

test('api_marcarCocinada fija la fecha y quita "quiero hacer"', () => {
  const e = conUnaReceta();
  e.ctx.__id = e.id;
  e.run('api_guardarReceta(__id, { quiero_hacer: true })');
  const r = e.plano(e.run('api_marcarCocinada(__id)'));
  assert.match(r.datos.ultima_cocinada, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(r.datos.quiero_hacer, false);
  const idx = e.plano(e.run('api_cargar()')).datos.indice[0];
  assert.ok(idx.u > 0);
});

test('api_buscarEnPasos encuentra por texto de los pasos (sin tildes)', () => {
  const e = conUnaReceta();
  e.ctx.__id = e.id;
  e.run("api_guardarReceta(__id, { pasos_texto: 'Sofreír la cebolla\\nAñadir el pimentón' })");
  assert.deepEqual(e.plano(e.run("api_buscarEnPasos('sofreir pimenton')")).datos, [e.id]);
  assert.deepEqual(e.plano(e.run("api_buscarEnPasos('nada')")).datos, []);
  assert.deepEqual(e.plano(e.run("api_buscarEnPasos('')")).datos, []);
});

test('papelera: la receta desaparece del visor pero sigue en el Sheet', () => {
  const e = conUnaReceta();
  e.ctx.__id = e.id;
  e.run("api_guardarReceta(__id, { estado: 'Papelera' })");
  assert.equal(e.plano(e.run('api_cargar()')).datos.indice.length, 0);
  assert.equal(e.filasRecetas().length, 1);
});

test('categorías: crear, renombrar, mover y borrar con reasignación de recetas', () => {
  const e = conUnaReceta();
  const c = (codigo) => e.plano(e.run(codigo));

  let r = c("api_catCrear('Cocina japonesa', '')");
  assert.equal(r.ok, true);
  const jap = r.datos.find((x) => x.nombre === 'Cocina japonesa');
  assert.ok(jap && jap.id);
  assert.equal(c("api_catCrear('cocina JAPONESA', '')").ok, false, 'nombre repetido');
  assert.equal(c("api_catCrear('', '')").ok, false);
  assert.equal(c("api_catCrear('X', 'no-existe')").ok, false);

  e.ctx.__jap = jap.id;
  r = c("api_catCrear('Ramen', __jap)");
  const ramen = r.datos.find((x) => x.nombre === 'Ramen');
  assert.equal(ramen.padre, jap.id);
  e.ctx.__ramen = ramen.id;

  assert.equal(c("api_catRenombrar(__ramen, 'Ramen y fideos')").ok, true);
  assert.equal(c("api_catRenombrar('sin-clasificar', 'Otra')").ok, false);
  assert.equal(c('api_catMover(__jap, __ramen)').ok, false, 'no se puede mover un padre dentro de su hijo');
  assert.equal(c('api_catMover(__ramen, "c-pasta")').ok, true);
  assert.equal(c('api_catBorrar(__jap)').ok, true);
  assert.equal(c("api_catBorrar('c-pasta')").ok, false, 'tiene subcategorías (Ramen)');

  // receta en dos categorías: al borrar una queda la otra; al borrar la última → sin clasificar
  e.ctx.__id = e.id;
  e.run("api_guardarReceta(__id, { categoria_ids: ['c-legumbres', 'c-huevos'] })");
  assert.equal(c("api_catBorrar('c-legumbres')").ok, true);
  assert.deepEqual(c('api_receta(__id)').datos.categoria_ids, ['c-huevos']);
  assert.equal(c("api_catBorrar('c-huevos')").ok, true);
  assert.deepEqual(c('api_receta(__id)').datos.categoria_ids, ['sin-clasificar']);
  assert.equal(c("api_catBorrar('sin-clasificar')").ok, false);
});

test('la cabecera alterada del Sheet se detecta con un mensaje claro', () => {
  const e = conUnaReceta();
  e.estado.libros[e.estado.props.SHEET_ID].getSheetByName('Recetas').g[0][3] = 'columna_rara';
  const r = e.plano(e.run('api_cargar()'));
  assert.equal(r.ok, false);
  assert.match(r.error, /cabecera alterada/);
});

// ----------------------------------------------------------------------------- instalarTodo

const veredicto = (e) => e.estado.log.filter((l) => /TODO LISTO|NO ESTÁ LISTO/.test(l)).pop() || '';
const geminiInstalacion = (modelosValidos, listado) => (url) => {
  if (/\/models\?/.test(url)) return { codigo: 200, cuerpo: { models: listado.map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) } };
  const m = url.match(/models\/([^:]+):generateContent/)[1];
  if (!modelosValidos.includes(decodeURIComponent(m))) return { codigo: 404, cuerpo: { error: { message: 'models/' + m + ' is not found for API version v1beta' } } };
  return { codigo: 200, cuerpo: { candidates: [{ content: { parts: [{ text: '{"recetas":[]}' }] } }] } };
};

test('instalarTodo: todo bien → carpetas, hoja, trigger y veredicto "TODO LISTO"', () => {
  const e = crearEntorno();
  e.estado.props.GEMINI_API_KEY = 'clave-falsa';
  e.estado.gemini = geminiInstalacion(['gemini-flash-latest'], ['gemini-flash-latest']);
  e.run('instalarTodo()');
  const v = veredicto(e);
  assert.match(v, /TODO LISTO/);
  assert.match(v, /gemini-flash-latest/);
  assert.match(v, /drive\.example\//, 'enseña el enlace de la carpeta de entrada');
  assert.equal(e.estado.triggers.length, 1);
  assert.ok(e.estado.props.ENTRADA_ID && e.estado.props.SHEET_ID);
  // repetirla no duplica nada
  e.run('instalarTodo()');
  assert.equal(e.estado.triggers.length, 1);
  assert.equal(Object.keys(e.estado.libros).length, 1);
});

test('instalarTodo: si el modelo por defecto no existe, elige otro que funcione y lo guarda', () => {
  const e = crearEntorno();
  e.estado.props.GEMINI_API_KEY = 'clave-falsa';
  e.estado.gemini = geminiInstalacion(['gemini-9-flash'], ['gemini-2.0-flash-lite', 'gemini-9-flash', 'gemini-pro']);
  e.run('instalarTodo()');
  assert.match(veredicto(e), /TODO LISTO/);
  assert.equal(e.estado.props.MODELO_GEMINI, 'gemini-9-flash');
  assert.match(veredicto(e), /elegido automáticamente/);
});

test('instalarTodo: clave inválida → "NO ESTÁ LISTO" con un mensaje que se entiende', () => {
  const e = crearEntorno();
  e.estado.props.GEMINI_API_KEY = 'mal';
  e.estado.gemini = () => ({ codigo: 400, cuerpo: { error: { message: 'API key not valid. Please pass a valid API key.' } } });
  e.run('instalarTodo()');
  assert.match(veredicto(e), /NO ESTÁ LISTO/);
  assert.match(veredicto(e), /no acepta la clave/);
});

test('instalarTodo: sin clave → explica qué falta y no crea nada', () => {
  const e = crearEntorno();
  e.run('instalarTodo()');
  assert.match(veredicto(e), /NO ESTÁ LISTO/);
  assert.match(veredicto(e), /GEMINI_API_KEY/);
  assert.equal(Object.keys(e.estado.libros).length, 0);
  assert.equal(e.estado.triggers.length, 0);
});

test('instalarTodo: ningún modelo sirve → lo dice y no deja el trigger a medias sin avisar', () => {
  const e = crearEntorno();
  e.estado.props.GEMINI_API_KEY = 'clave-falsa';
  e.estado.gemini = geminiInstalacion([], ['gemini-a-flash', 'gemini-b-flash']);
  e.run('instalarTodo()');
  assert.match(veredicto(e), /NO ESTÁ LISTO/);
  assert.match(veredicto(e), /Ningún modelo/);
});
