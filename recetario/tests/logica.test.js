// Pruebas de la lógica pura. Ejecutar:  node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Logica.gs'), 'utf8'), ctx, { filename: 'Logica.gs' });
// Los arrays creados dentro del contexto vm tienen otro prototipo: se clonan a objetos "planos" para comparar.
const plano = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const f = (name) => {
  const fn = vm.runInContext(name, ctx);
  return (...args) => plano(fn(...args));
};

test('normalizar quita tildes, mayúsculas y espacios', () => {
  assert.equal(f('normalizar')('  Pimiento   ROJO Ásado '), 'pimiento rojo asado');
  assert.equal(f('normalizar')(null), '');
});

test('compararNatural ordena IMG_2 antes que IMG_10', () => {
  const nombres = ['IMG_10.jpg', 'IMG_2.jpg', 'IMG_1.jpg'];
  nombres.sort(f('compararNatural'));
  assert.deepEqual(nombres, ['IMG_1.jpg', 'IMG_2.jpg', 'IMG_10.jpg']);
});

test('agruparPorHueco: subidas seguidas = un lote; hueco grande = lote nuevo', () => {
  const min = 60000;
  const a = (id, nombre, m) => ({ id, nombre, creado: m * min });
  const grupos = f('agruparPorHueco')([
    a('3', 'IMG_0103.jpg', 31), a('1', 'IMG_0101.jpg', 0), a('2', 'IMG_0102.jpg', 1), a('4', 'IMG_0104.jpg', 32)
  ], 5 * min, 6);
  assert.equal(grupos.length, 2);
  assert.deepEqual(grupos[0].map((x) => x.id), ['1', '2']);
  assert.deepEqual(grupos[1].map((x) => x.id), ['3', '4']);
});

test('agruparPorHueco: respeta el máximo por lote y ordena por nombre dentro del lote', () => {
  const min = 60000;
  const archivos = [];
  for (let i = 10; i >= 1; i--) archivos.push({ id: 'f' + i, nombre: 'IMG_' + i + '.jpg', creado: (10 - i) * 1000 });
  const grupos = f('agruparPorHueco')(archivos, 5 * min, 4);
  assert.deepEqual(grupos.map((g) => g.length), [4, 4, 2]);
  grupos.forEach((g) => {
    const nombres = g.map((x) => x.nombre);
    assert.deepEqual(nombres, nombres.slice().sort(f('compararNatural')));
  });
});

test('loteEstable espera a que dejen de llegar fotos', () => {
  const g = [{ creado: 1000 }, { creado: 5000 }];
  assert.equal(f('loteEstable')(g, 5000 + 179999, 180000), false);
  assert.equal(f('loteEstable')(g, 5000 + 180000, 180000), true);
});

test('cantidadANumero', () => {
  const c = f('cantidadANumero');
  assert.equal(c('200'), 200);
  assert.equal(c('0,5'), 0.5);
  assert.equal(c('1/2'), 0.5);
  assert.equal(c('1 1/2'), 1.5);
  assert.equal(c('1½'), 1.5);
  assert.equal(c('½'), 0.5);
  assert.equal(c('al gusto'), null);
  assert.equal(c('2-3'), null);
  assert.equal(c('1/0'), null);
  assert.equal(c(''), null);
});

test('parsearLineaIngrediente', () => {
  const p = f('parsearLineaIngrediente');
  const quita = (o) => JSON.parse(JSON.stringify(o));
  assert.deepEqual(quita(p('200 g harina')), { cantidad_texto: '200', cantidad_num: 200, unidad: 'g', nombre: 'harina', nota: '' });
  assert.deepEqual(quita(p('200g de harina de trigo')), { cantidad_texto: '200', cantidad_num: 200, unidad: 'g', nombre: 'harina de trigo', nota: '' });
  assert.deepEqual(quita(p('2 dientes de ajo')), { cantidad_texto: '2', cantidad_num: 2, unidad: 'dientes', nombre: 'ajo', nota: '' });
  assert.deepEqual(quita(p('3 huevos')), { cantidad_texto: '3', cantidad_num: 3, unidad: '', nombre: 'huevos', nota: '' });
  assert.deepEqual(quita(p('1 1/2 tazas de leche')), { cantidad_texto: '1 1/2', cantidad_num: 1.5, unidad: 'tazas', nombre: 'leche', nota: '' });
  assert.deepEqual(quita(p('1/2 cebolla')), { cantidad_texto: '1/2', cantidad_num: 0.5, unidad: '', nombre: 'cebolla', nota: '' });
  assert.deepEqual(quita(p('sal al gusto')), { cantidad_texto: '', cantidad_num: null, unidad: '', nombre: 'sal al gusto', nota: '' });
  assert.deepEqual(quita(p('2-3 ramas de apio')), { cantidad_texto: '2-3', cantidad_num: null, unidad: 'ramas', nombre: 'apio', nota: '' });
  assert.deepEqual(quita(p('# Para la masa')), { seccion: 'Para la masa' });
  assert.equal(p('   '), null);
});

test('ingredientes: ida y vuelta texto <-> estructura con secciones', () => {
  const texto = '# Masa\n200 g harina\n2 huevos\n# Relleno\n1/2 cebolla\nsal al gusto';
  const ings = f('lineasAIngredientes')(texto);
  assert.equal(ings.length, 4);
  assert.equal(ings[0].seccion, 'Masa');
  assert.equal(ings[2].seccion, 'Relleno');
  assert.equal(f('ingredientesALineas')(ings), texto);
});

test('resolverCategorias entiende rutas, plurales y desambigua por padre', () => {
  const cats = f('categoriasIniciales')();
  const r = f('resolverCategorias');
  const nombre = (id) => cats.find((c) => c.id === id).nombre;
  assert.deepEqual(r(['Carne > Cerdo'], cats).map(nombre), ['Cerdo']);
  assert.deepEqual(r(['Carnes'], cats).map(nombre), ['Carne']);
  assert.deepEqual(r(['postre', 'Pasta'], cats).map(nombre), ['Postres', 'Pasta']);
  assert.deepEqual(r(['Cocina japonesa'], cats), []);
  assert.deepEqual(r(['Sin clasificar'], cats), []);
  // nombre repetido bajo dos padres: decide el padre indicado
  const dup = cats.concat([{ id: 'x1', nombre: 'Caldos', padre: 'c-sopas-y-cremas', orden: 99 }, { id: 'x2', nombre: 'Caldos', padre: 'c-carne', orden: 100 }]);
  assert.deepEqual(r(['Carne > Caldos'], dup), ['x2']);
});

test('categoriasIniciales: ids únicos, padres válidos y "Sin clasificar" presente', () => {
  const cats = f('categoriasIniciales')();
  const ids = cats.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  cats.filter((c) => c.padre).forEach((c) => assert.ok(ids.includes(c.padre), c.id));
  assert.ok(ids.includes('sin-clasificar'));
});

const RESP_OK = {
  recetas: [{
    es_receta: true, paginas: [1, 2], titulo: ' Tarta de queso ', categorias_sugeridas: ['Postres > Tartas y bizcochos'],
    etiquetas: ['Navidad', 'navidad', 'con|barra'], fuente: 'Libro X p. 12', raciones: 8, tiempo_preparacion_min: 20, tiempo_coccion_min: 45,
    dificultad: 'facil',
    ingredientes: [{ nombre: 'queso crema', cantidad_texto: '500', unidad: 'g', cantidad_num: null }, { nombre: '' }],
    pasos: ['Mezclar.', ' ', 'Hornear.'], notas: 'Mejor al día siguiente', idioma: 'es', confianza: 0.92, campos_dudosos: []
  }]
};

test('validarRecetas: receta limpia → Publicada, con datos normalizados', () => {
  const cats = f('categoriasIniciales')();
  const v = f('validarRecetas')(RESP_OK, { umbral: 0.75, categorias: cats, numImagenes: 2 });
  assert.equal(v.recetas.length, 1);
  const r = v.recetas[0];
  assert.equal(r.titulo, 'Tarta de queso');
  assert.equal(r.estado, 'Publicada');
  assert.equal(r.motivo_revision, '');
  assert.deepEqual(Array.from(r.etiquetas), ['navidad', 'con barra']);
  assert.equal(r.t_total, 65);
  assert.equal(r.dificultad, 'Fácil');
  assert.equal(r.ingredientes.length, 1);
  assert.equal(r.ingredientes[0].cantidad_num, 500); // se deduce del texto
  assert.deepEqual(Array.from(r.pasos), ['Mezclar.', 'Hornear.']);
  assert.deepEqual(Array.from(r.categoria_ids), ['c-postres-tartas-y-bizcochos']);
});

test('validarRecetas: confianza baja, dudas y categoría desconocida → Por revisar con motivos', () => {
  const cats = f('categoriasIniciales')();
  const resp = JSON.parse(JSON.stringify(RESP_OK));
  resp.recetas[0].confianza = 0.5;
  resp.recetas[0].campos_dudosos = ['cantidad de azúcar'];
  resp.recetas[0].categorias_sugeridas = ['Cocina japonesa'];
  const r = f('validarRecetas')(resp, { umbral: 0.75, categorias: cats, numImagenes: 2 }).recetas[0];
  assert.equal(r.estado, 'Por revisar');
  assert.match(r.motivo_revision, /Confianza baja \(0\.50\)/);
  assert.match(r.motivo_revision, /cantidad de azúcar/);
  assert.match(r.motivo_revision, /Cocina japonesa/);
  assert.deepEqual(Array.from(r.categoria_ids), ['sin-clasificar']);
});

test('validarRecetas: no-recetas y respuestas vacías o rotas se descartan sin romper', () => {
  const v = f('validarRecetas');
  const a = v({ recetas: [{ es_receta: false, paginas: [1], campos_dudosos: ['es una factura'] }] }, { numImagenes: 1 });
  assert.equal(a.recetas.length, 0);
  assert.match(a.descartes[0], /no parece una receta/);
  assert.equal(v(null, {}).recetas.length, 0);
  assert.equal(v({ recetas: 'x' }, {}).recetas.length, 0);
  assert.equal(v({ recetas: [{ es_receta: true, paginas: [1] }] }, {}).recetas.length, 0);
});

test('validarRecetas: confianza inválida se acota y páginas fuera de rango se ignoran', () => {
  const cats = f('categoriasIniciales')();
  const resp = { recetas: [{ es_receta: true, paginas: [1, 9, 1], titulo: 'X', pasos: ['a'], ingredientes: [{ nombre: 'y' }], confianza: 7, categorias_sugeridas: ['Pasta'] }] };
  const r = f('validarRecetas')(resp, { categorias: cats, numImagenes: 2 }).recetas[0];
  assert.equal(r.confianza, 1);
  assert.deepEqual(Array.from(r.paginas), [1]);
});

test('repartirFotos: ninguna foto se pierde y varias recetas se separan', () => {
  const rep = f('repartirFotos');
  assert.deepEqual(JSON.parse(JSON.stringify(rep([{ paginas: [] }], 3))), [[0, 1, 2]]);
  assert.deepEqual(JSON.parse(JSON.stringify(rep([{ paginas: [1] }, { paginas: [2, 3] }], 3))), [[0], [1, 2]]);
  // la foto 3 no la reclama nadie → va a la primera receta
  assert.deepEqual(JSON.parse(JSON.stringify(rep([{ paginas: [1] }, { paginas: [2] }], 3))), [[0, 2], [1]]);
});

test('extraerJson tolera ```json y texto alrededor', () => {
  const e = f('extraerJson');
  assert.deepEqual(JSON.parse(JSON.stringify(e('{"a":1}'))), { a: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(e('```json\n{"a":1}\n```'))), { a: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(e('Aquí va: {"a":1} fin'))), { a: 1 });
  assert.equal(e('no es json'), null);
});

test('tipoError429 distingue cuota diaria de la de por minuto', () => {
  const t = f('tipoError429');
  assert.equal(t('{"error":{"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}]}}'), 'dia');
  assert.equal(t('{"error":{"details":[{"violations":[{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}]}]}}'), 'minuto');
});

test('ingredientesNorm y textoBusqueda', () => {
  const ings = [{ nombre: 'Pimiento Rojo' }, { nombre: 'pimiento rojo' }, { nombre: 'Ajo' }];
  assert.deepEqual(Array.from(f('ingredientesNorm')(ings)), ['pimiento rojo', 'ajo']);
  const t = f('textoBusqueda')({ titulo: 'Tortilla', etiquetas: ['rápida'], fuente: 'Abuela', ingredientes: ings });
  assert.ok(t.includes('tortilla') && t.includes('rapida') && t.includes('abuela') && t.includes('ajo'));
});

test('ordenarModelosFlash prefiere alias -latest y estables antes que preview, y descarta lite/imagen/audio/experimentales', () => {
  const r = f('ordenarModelosFlash')([
    'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-image',
    'gemini-flash-latest', 'gemini-3.0-flash-preview', 'gemini-2.0-flash-exp', 'gemini-live-2.5-flash', 'embedding-001', 'gemma-3-27b'
  ]);
  assert.deepEqual(r, ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-3.0-flash-preview'], 'estables primero; los preview, último recurso');
  assert.deepEqual(f('ordenarModelosFlash')([]), []);
  assert.deepEqual(f('ordenarModelosFlash')(null), []);
});
