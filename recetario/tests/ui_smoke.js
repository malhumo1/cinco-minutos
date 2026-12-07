// Prueba del visor en Chromium real, conectado al código de servidor REAL (con Drive/Sheets simulados).
//   node tests/ui_smoke.js [carpeta-para-capturas]
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { crearEntorno } = require('./gas_mock');

const SALIDA = process.argv[2] || path.join(__dirname, 'capturas');
fs.mkdirSync(SALIDA, { recursive: true });

// ------------------------------------------------------------------ datos de prueba
const BASE = [
  ['Pollo al limón', 'c-carne-pollo-y-aves', 'Fácil', 35, ['pollo', 'limon', 'ajo', 'perejil'], ['rápida']],
  ['Lentejas estofadas', 'c-legumbres', 'Fácil', 55, ['lentejas', 'zanahoria', 'cebolla', 'chorizo'], ['invierno', 'cuchara']],
  ['Tarta de queso', 'c-postres-tartas-y-bizcochos', 'Media', 90, ['queso crema', 'huevos', 'azucar', 'nata'], ['navidad']],
  ['Arroz con verduras', 'c-arroces', 'Fácil', 40, ['arroz', 'pimiento', 'cebolla', 'guisantes'], ['vegano']],
  ['Merluza en salsa verde', 'c-pescado-y-marisco-pescado-blanco', 'Media', 30, ['merluza', 'ajo', 'perejil', 'almejas'], []],
  ['Espaguetis carbonara', 'c-pasta', 'Fácil', 20, ['espaguetis', 'huevos', 'panceta', 'queso'], ['rápida']],
  ['Cocido madrileño', 'c-legumbres', 'Difícil', 180, ['garbanzos', 'ternera', 'chorizo', 'repollo'], ['invierno']],
  ['Ensalada de tomate y atún', 'c-ensaladas', 'Fácil', 10, ['tomate', 'atun', 'cebolla'], ['rápida', 'verano']],
  ['Costillas al horno', 'c-carne-cerdo', 'Media', 120, ['costillas', 'miel', 'ajo', 'limon'], []],
  ['Crema de calabaza', 'c-sopas-y-cremas', 'Fácil', 35, ['calabaza', 'cebolla', 'nata'], ['invierno']]
];

function generarRecetas(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const b = BASE[i % BASE.length];
    const variante = i >= BASE.length ? ' ' + (Math.floor(i / BASE.length) + 1) : '';
    out.push({
      id: 'rt' + String(i).padStart(3, '0'), titulo: b[0] + variante, categoria_ids: [b[1]], etiquetas: b[5], fuente: i % 3 ? 'Libro de la abuela' : '',
      raciones: 4, t_prep: Math.round(b[3] / 3), t_coc: b[3] - Math.round(b[3] / 3), dificultad: b[2],
      ingredientes: b[4].map((nombre, k) => ({ seccion: i === 0 && k > 1 ? 'Para la salsa' : '', cantidad_texto: k === 0 ? '300' : String(k + 1), cantidad_num: k === 0 ? 300 : k + 1, unidad: k === 0 ? 'g' : '', nombre, nota: '' })),
      pasos: ['Preparar los ingredientes y lavarlos bien.', 'Cocinar a fuego medio durante el tiempo indicado.', 'Servir caliente.'],
      notas_ia: i === 0 ? 'Mejor con limones de temporada.' : '', idioma: 'es', confianza: 0.9,
      estado: i === 3 ? 'Por revisar' : 'Publicada', motivo_revision: i === 3 ? 'Confianza baja (0.55) · Dudoso: cantidad de arroz' : '',
      fotos: i % 4 === 0 ? [] : ['foto' + i + 'a', 'foto' + i + 'b'], huellas: ['h' + i], valoracion: i % 5 === 0 ? 4 : 0, favorita: i % 7 === 0, quiero_hacer: i % 11 === 0,
      ultima_cocinada: i % 6 === 0 ? '2026-10-0' + (1 + (i % 8)) : '', notas_personales: '', cambios_que_haria: '', creada: Date.now() - i * 3600000
    });
  }
  return out;
}

const svg = (texto, tono) => '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + tono + ',55%,62%)"/><stop offset="1" stop-color="hsl(' + ((tono + 40) % 360) + ',60%,45%)"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><text x="400" y="320" font-size="54" fill="#fff" text-anchor="middle" font-family="Georgia">' + texto + '</text></svg>';

(async () => {
  const e = crearEntorno();
  e.run('setup()');
  e.ctx.__rs = generarRecetas(80);
  e.run('agregarRecetas_(__rs)');
  const filas = () => e.filasRecetas();
  const fila = (id) => filas().find((f) => f.id === id);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'es-ES' });
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (x) => errores.push('pageerror: ' + x.message));
  page.on('console', (m) => { if (m.type() === 'error') errores.push('console: ' + m.text()); });
  await page.route('https://drive.google.com/thumbnail**', (route) => {
    const id = new URL(route.request().url()).searchParams.get('id') || '?';
    route.fulfill({ contentType: 'image/svg+xml', body: svg(id, (id.length * 47 + id.charCodeAt(id.length - 2) * 13) % 360) });
  });
  await page.exposeFunction('__srv', async (fn, args) => { e.ctx.__a = args; return e.plano(e.run(fn + '(...__a)')); });
  await page.addInitScript(() => {
    const mk = (ok, ko) => new Proxy({}, {
      get: (_, name) => {
        if (name === 'withSuccessHandler') return (f) => mk(f, ko);
        if (name === 'withFailureHandler') return (f) => mk(ok, f);
        return (...args) => window.__srv(name, args).then((r) => ok && ok(r)).catch((x) => ko && ko(x));
      }
    });
    window.google = { script: { run: mk(null, null) } };
  });

  const texto = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
  const cuentaTarjetas = () => page.locator('#app .tarjeta').count();
  const shot = (n) => page.screenshot({ path: path.join(SALIDA, n + '.png') });
  const paso = (m) => console.log('  ✔ ' + m);

  await page.goto('file://' + path.join(__dirname, '..', 'Index.html'));
  await page.waitForSelector('.hero');

  // ---- inicio
  assert.match(await texto('.hero'), /80 recetas guardadas/);
  assert.equal(await page.locator('#l-rec .tarjeta').count(), 12, 'recién añadidas = 12');
  assert.equal(await page.locator('#l-q .tarjeta').count(), 6, 'quiero hacer = 6 (tope)');
  assert.match(await texto('.fila'), /80\s*recetas/);
  assert.match(await texto('#nav'), /Por revisar\s*\d+/);
  paso('inicio: estadísticas y recién añadidas');
  await shot('01-inicio');

  // ---- categorías
  await page.click('#nav [data-v=categorias]');
  await page.waitForSelector('.arbol');
  const cuentaCarne = +(await page.locator('.nodo:has(.nodo-nombre:text-is("Carne")) .cuenta').first().innerText());
  const esperadoCarne = filas().filter((f) => /c-carne/.test(f.categoria_ids)).length;
  assert.equal(cuentaCarne, esperadoCarne, 'el contador de Carne suma sus subcategorías');
  paso('categorías: árbol con contadores de subcategorías (' + cuentaCarne + ' en Carne)');
  await shot('02-categorias');
  await page.click('.nodo-nombre:text-is("Legumbres")');
  await page.waitForSelector('.cabecera h1');
  assert.equal(await texto('.cabecera h1'), 'Legumbres');
  assert.equal(await cuentaTarjetas(), filas().filter((f) => /c-legumbres/.test(f.categoria_ids)).length);
  paso('categorías: abrir una categoría lista sus recetas');

  // ---- gestionar categorías
  await page.click('#nav [data-v=categorias]');
  await page.click('#b-gest');
  await page.click('#b-nueva');
  await page.fill('#d-in', 'Cocina japonesa');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.nodo-nombre:text-is("Cocina japonesa")');
  assert.ok(e.plano(e.run('leerCategorias_()')).some((c) => c.nombre === 'Cocina japonesa'));
  await page.click('.nodo:has(.nodo-nombre:text-is("Cocina japonesa")) [data-act=sub]');
  await page.fill('#d-in', 'Ramen');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.nodo-nombre:text-is("Ramen")');
  await page.click('.nodo:has(.nodo-nombre:text-is("Ramen")) [data-act=ren]');
  await page.fill('#d-in', 'Ramen y fideos');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.nodo-nombre:text-is("Ramen y fideos")');
  await page.click('.nodo:has(.nodo-nombre:text-is("Ramen y fideos")) [data-act=del]');
  await page.click('dialog button.peligro');
  await page.waitForSelector('.nodo-nombre:text-is("Ramen y fideos")', { state: 'detached' });
  paso('categorías: crear, subcategoría, renombrar y borrar (Intro acepta el diálogo)');
  // cancelar un diálogo no hace nada
  await page.click('#b-nueva');
  await page.fill('#d-in', 'No debe crearse');
  await page.click('dialog button:text-is("Cancelar")');
  assert.ok(!e.plano(e.run('leerCategorias_()')).some((c) => c.nombre === 'No debe crearse'));
  paso('categorías: «Cancelar» no crea nada');
  await shot('03-categorias-edicion');

  // ---- búsqueda básica y avanzada
  await page.click('#nav [data-v=buscar]');
  const esperaPollo = filas().filter((f) => /pollo/.test(f.texto_busqueda)).length;
  await page.fill('#f-q', 'pollo');
  await page.waitForFunction((n) => document.querySelector('#info').textContent.startsWith(n + ' de'), String(esperaPollo));
  assert.match(await texto('#info'), new RegExp('^' + esperaPollo + ' de 80'));
  paso('buscar «pollo»: ' + esperaPollo + ' resultados (coincide con el Sheet)');

  await page.fill('#f-q', 'LIMÓN');
  await page.waitForFunction((n) => document.querySelector('#info').textContent.startsWith(n), String(filas().filter((f) => /limon/.test(f.texto_busqueda)).length));
  paso('buscar «LIMÓN»: ignora mayúsculas y tildes');

  await page.fill('#f-q', '');
  await page.click('#avz summary');
  await page.selectOption('#f-tmax', '30');
  await page.fill('#f-inc', 'ajo');
  await page.fill('#f-exc', 'limon');
  const esperaAv = filas().filter((f) => f.t_total > 0 && f.t_total <= 30 && /(^|\||\s)ajo/.test(f.ingredientes_norm) && !/(^|\||\s)limon/.test(f.ingredientes_norm)).length;
  await page.waitForFunction((n) => document.querySelector('#info').textContent.startsWith(n + ' de'), String(esperaAv));
  assert.match(await texto('#info'), new RegExp('^' + esperaAv + ' de 80'));
  assert.ok(esperaAv > 0);
  paso('avanzada: ≤30 min, con «ajo», sin «limón» → ' + esperaAv + ' (coincide con el Sheet)');
  const esperaDif = filas().filter((f) => f.t_total > 0 && f.t_total <= 30 && /(^|\||\s)ajo/.test(f.ingredientes_norm) && !/(^|\||\s)limon/.test(f.ingredientes_norm) && f.dificultad === 'Fácil').length;
  await page.check('.f-dif[value="Fácil"]');
  await page.waitForFunction((n) => document.querySelector('#info').textContent.startsWith(n + ' de'), String(esperaDif));
  assert.match(await texto('#info'), new RegExp('^' + esperaDif + ' de 80'));
  paso('avanzada: añadir dificultad «Fácil»');
  await shot('04-busqueda-avanzada');
  await page.click('#f-limpiar');
  const esperaAb = filas().filter((f) => /abuela/.test(f.texto_busqueda)).length;
  await page.fill('#f-q', 'abuela');
  await page.waitForFunction((n) => document.querySelector('#info').textContent.startsWith(n + ' de'), String(esperaAb));
  paso('buscar por fuente («abuela»)');

  // búsqueda en pasos (servidor)
  await page.fill('#f-q', 'fuego medio');
  await page.waitForFunction(() => document.querySelector('#info').textContent.startsWith('0 de'));
  assert.match(await texto('#info'), /^0 de 80/);
  await page.click('#avz summary');
  await page.check('#f-pasos');
  await page.waitForFunction(() => /^80 de 80/.test(document.querySelector('#info').textContent));
  paso('buscar «fuego medio» solo en pasos: 0 sin marcar la casilla, 80 con ella');

  // ---- receta
  await page.click('#nav [data-v=inicio]');
  await page.click('#f-inicio button.prim', { trial: true }).catch(() => {});
  await page.fill('#q-inicio', 'pollo al limon');
  await page.press('#q-inicio', 'Enter');
  await page.waitForSelector('#res .tarjeta');
  await page.click('#res .tarjeta >> nth=0');
  await page.waitForSelector('.receta h1');
  assert.equal(await texto('.receta h1'), 'Pollo al limón');
  assert.match(await texto('#ings'), /300 g\s*pollo/);
  assert.match(await texto('.ing-sec'), /para la salsa/i);
  await page.click('#r-mas');
  assert.match(await texto('#ings'), /375 g\s*pollo/, '4→5 raciones escala 300 g a 375 g');
  assert.equal(await texto('#r-n'), '5');
  await page.click('#r-menos'); await page.click('#r-menos');
  assert.match(await texto('#ings'), /225 g\s*pollo/);
  paso('receta: ingredientes con secciones y escalado de raciones (300 g → 375 g → 225 g)');
  await shot('05-receta');

  assert.equal(await page.locator('#est button.on').count(), 4, 'rt000 parte con 4 estrellas');
  await page.click('#est button[data-v="4"]');
  await page.waitForFunction(() => document.querySelectorAll('#est button.on').length === 0);
  assert.equal(fila('rt000').valoracion, 0, 'pulsar la misma estrella la quita');
  await page.click('#est button[data-v="3"]');
  await page.waitForFunction(() => document.querySelectorAll('#est button.on').length === 3);
  assert.equal(fila('rt000').valoracion, 3);
  await page.click('#b-fav');
  await page.waitForSelector('#b-fav.on', { state: 'detached' }).catch(() => {});
  await page.waitForTimeout(300);
  assert.equal(fila('rt000').favorita, false, 'rt000 era favorita y se desmarca');
  assert.equal(await page.locator('#b-quiero.on').count(), 1, 'rt000 parte con "quiero hacer" activo');
  await page.click('#b-quiero');
  await page.waitForSelector('#b-quiero.on', { state: 'detached' });
  assert.equal(fila('rt000').quiero_hacer, false);
  await page.click('#b-quiero');
  await page.waitForSelector('#b-quiero.on');
  assert.equal(fila('rt000').quiero_hacer, true);
  await page.click('#b-coc');
  await page.waitForFunction(() => /última vez/i.test(document.body.innerText));
  assert.match(fila('rt000').ultima_cocinada.toString(), /^\d{4}-\d{2}-\d{2}/);
  assert.equal(fila('rt000').quiero_hacer, false, 'cocinada quita "quiero hacer"');
  paso('receta: valoración, favorita, quiero hacer y «la he cocinado» se guardan en el Sheet');

  await page.fill('#n-per', 'Le puse menos sal y quedó mejor');
  await page.fill('#n-cam', 'Probar con pollo de corral');
  await page.click('h1');
  await page.waitForTimeout(500);
  assert.equal(fila('rt000').notas_personales, 'Le puse menos sal y quedó mejor');
  assert.equal(fila('rt000').cambios_que_haria, 'Probar con pollo de corral');
  paso('receta: las notas personales se guardan al salir del campo');

  // ---- editar
  await page.click('#b-edit');
  await page.waitForSelector('#form');
  assert.match(await page.inputValue('#e-ing'), /# Para la salsa/);
  await page.fill('#e-titulo', 'Pollo al limón de la abuela');
  await page.fill('#e-ing', '# Base\n400 g pollo troceado\n1/2 limón\n2 dientes de ajo');
  await page.fill('#e-pasos', 'Dorar el pollo\nAñadir el limón\nServir');
  await page.fill('#e-tags', 'Rápida, familiar');
  await page.click('#e-guardar');
  await page.waitForSelector('.receta h1');
  assert.equal(await texto('.receta h1'), 'Pollo al limón de la abuela');
  assert.match(await texto('#ings'), /400 g\s*pollo troceado/);
  assert.match(await texto('.pasos'), /Dorar el pollo Añadir el limón Servir/);
  assert.equal(await page.locator('.pasos li').count(), 3);
  const f0 = fila('rt000');
  assert.equal(f0.ingredientes_norm, 'pollo troceado|limon|ajo');
  assert.equal(f0.etiquetas, 'rápida|familiar');
  assert.equal(JSON.parse(f0.ingredientes_json)[1].cantidad_num, 0.5);
  paso('editar: título, ingredientes (con sección y fracciones), pasos y etiquetas');

  // ---- por revisar
  await page.click('#nav [data-v=revisar]');
  await page.waitForSelector('#res .tarjeta');
  assert.equal(await cuentaTarjetas(), filas().filter((f) => f.estado === 'Por revisar').length);
  await page.click('#res .tarjeta >> nth=0');
  await page.waitForSelector('.aviso');
  assert.match(await texto('.aviso'), /Confianza baja/);
  await shot('06-por-revisar');
  await page.click('#b-ok');
  await page.waitForSelector('.aviso', { state: 'detached' });
  assert.equal(fila('rt003').estado, 'Publicada');
  assert.equal(fila('rt003').motivo_revision, '');
  paso('por revisar: aviso con el motivo y «Marcar como revisada»');

  // ---- en casa
  await page.click('#nav [data-v=casa]');
  await page.fill('#c-in', 'pollo, arroz');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#res .tarjeta');
  assert.equal(await page.locator('#c-chips .chip').count(), 2);
  assert.match(await texto('#c-chips'), /pollo arroz/);
  assert.match(await texto('#res .tarjeta >> nth=0'), /Tienes \d\/\d|Tienes todo/);
  assert.equal(await page.locator('#res .tarjeta:has-text("Cocido")').count(), 0, '«repollo» no cuenta como «pollo»');
  paso('en casa: recetas ordenadas por ingredientes disponibles (y «repollo» no cuenta como «pollo»)');
  await shot('07-en-casa');

  // ---- papelera
  await page.click('#nav [data-v=favoritas]');
  await page.waitForSelector('#res .tarjeta');
  const antes = await cuentaTarjetas();
  await page.click('#res .tarjeta >> nth=0');
  const idAbierto = await page.evaluate(() => S.p.id);
  await page.click('#b-edit');
  await page.click('#e-borrar');
  await page.click('dialog button.peligro');
  await page.waitForSelector('.hero');
  assert.equal(fila(idAbierto).estado, 'Papelera');
  assert.match(await texto('.hero'), /79 recetas guardadas/);
  paso('papelera: sale del visor pero sigue en el Sheet (' + idAbierto + ')');

  // ---- tema oscuro, vista lista y móvil
  await page.click('#b-tema');
  await page.click('#b-vista');
  await page.click('#nav [data-v=buscar]');
  await page.fill('#f-q', 'arroz');
  await page.waitForTimeout(300);
  await shot('08-oscuro-lista');
  await page.click('#b-tema'); await page.click('#b-vista');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#marca');
  await page.waitForSelector('.hero');
  await shot('09-movil-inicio');
  await page.click('#res .tarjeta, #l-rec .tarjeta >> nth=0');
  await page.waitForSelector('.receta h1');
  await shot('10-movil-receta');
  const desborda = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(desborda, false, 'en móvil no hay scroll horizontal');
  paso('tema oscuro, vista lista y móvil sin desbordes');

  // impresión
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('.acciones').isVisible(), false);
  assert.equal(await page.locator('.barra').isVisible(), false);
  await shot('11-impresion');
  await page.emulateMedia({ media: 'screen' });
  paso('impresión: se ocultan menús y botones');

  // ---- error de servidor: mensaje legible con botón de reintento
  e.estado.props.SHEET_ID = 'roto';
  await page.click('#b-recargar');
  await page.waitForTimeout(500);
  assert.match(await texto('.toast, #toast'), /acceso|No tienes/i);
  paso('error de servidor: aviso legible, no pantalla en blanco');
  e.estado.props.SHEET_ID = Object.keys(e.estado.libros)[0];

  assert.deepEqual(errores, [], 'sin errores de consola:\n' + errores.join('\n'));
  paso('sin errores de JavaScript ni de consola');
  await browser.close();
  console.log('\nUI OK. Capturas en ' + SALIDA);
})().catch((err) => { console.error('\nFALLÓ:', err.message); process.exit(1); });
