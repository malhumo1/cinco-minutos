// Simula los servicios de Google (Drive, Sheets, Properties, Lock, UrlFetch...) para ejecutar
// los .gs reales en Node. No sustituye a probar con tu cuenta, pero cubre toda la lógica de flujo.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const ARCHIVOS = ['Config.gs', 'Logica.gs', 'Gemini.gs', 'Datos.gs', 'Procesador.gs', 'Web.gs', 'Setup.gs'];

function crearEntorno() {
  const estado = {
    props: {}, log: [], fetches: [], sleeps: 0,
    carpetas: {}, archivos: {}, libros: {}, triggers: [], contador: 0,
    gemini: () => { throw new Error('Gemini no configurado en esta prueba'); },
    email: 'padre@example.com'
  };
  const sig = (p) => p + '_' + (++estado.contador);
  const ctx = vm.createContext({ console });
  const D = vm.runInContext('Date', ctx);

  // ---- Drive
  class Archivo {
    constructor(nombre, mime, bytes, carpeta, creadoMs) {
      this.id = sig('file'); this.nombre = nombre; this.mime = mime; this.bytes = Array.from(bytes);
      this.carpeta = carpeta; this.creado = creadoMs; this.desc = '';
      estado.archivos[this.id] = this;
    }
    getId() { return this.id; }
    getName() { return this.nombre; }
    setName(n) { this.nombre = n; return this; }
    getMimeType() { return this.mime; }
    getSize() { return this.bytes.length; }
    getDateCreated() { return new D(this.creado); }
    getBlob() { return { getBytes: () => this.bytes.slice() }; }
    moveTo(c) { this.carpeta = c.id; return this; }
    setDescription(d) { this.desc = d; return this; }
    getDescription() { return this.desc; }
    addEditor(email) { (this.editores = this.editores || []).push(email); return this; }
  }
  class Carpeta {
    constructor(nombre, padre) { this.id = sig('folder'); this.nombre = nombre; this.padre = padre; estado.carpetas[this.id] = this; }
    getId() { return this.id; }
    getName() { return this.nombre; }
    getUrl() { return 'https://drive.example/' + this.id; }
    isTrashed() { return false; }
    createFolder(n) { return new Carpeta(n, this.id); }
    addEditor(email) { (this.editores = this.editores || []).push(email); return this; }
    getFiles() {
      const lista = Object.values(estado.archivos).filter((a) => a.carpeta === this.id);
      let i = 0;
      return { hasNext: () => i < lista.length, next: () => lista[i++] };
    }
  }
  const DriveApp = {
    createFolder: (n) => new Carpeta(n, null),
    getFolderById: (id) => { if (!estado.carpetas[id]) throw new Error('No existe la carpeta ' + id); return estado.carpetas[id]; },
    getFileById: (id) => {
      if (estado.archivos[id]) return estado.archivos[id];
      if (estado.libros[id]) {
        const l = estado.libros[id];
        return { moveTo: (c) => { l.carpeta = c.id; }, addEditor: (e) => { (l.editores = l.editores || []).push(e); } };
      }
      throw new Error('No existe el archivo ' + id);
    }
  };

  // ---- Sheets
  class Rango {
    constructor(h, r, c, nr, nc) { Object.assign(this, { h, r, c, nr, nc }); }
    getValues() {
      const out = [];
      for (let i = 0; i < this.nr; i++) {
        const fila = [];
        for (let j = 0; j < this.nc; j++) {
          const v = (this.h.g[this.r - 1 + i] || [])[this.c - 1 + j];
          fila.push(v === undefined ? '' : v);
        }
        out.push(fila);
      }
      return out;
    }
    setValues(vals) {
      if (vals.length !== this.nr || (vals[0] && vals[0].length !== this.nc)) throw new Error('setValues: dimensiones incorrectas');
      vals.forEach((fila, i) => fila.forEach((v, j) => {
        const R = this.r - 1 + i;
        (this.h.g[R] = this.h.g[R] || [])[this.c - 1 + j] = v;
      }));
      return this;
    }
    clearContent() {
      for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) {
        const fila = this.h.g[this.r - 1 + i]; if (fila) fila[this.c - 1 + j] = '';
      }
      return this;
    }
    setFontWeight() { return this; }
    setBackground() { return this; }
  }
  class Hoja {
    constructor(n) { this.n = n; this.g = []; }
    getName() { return this.n; }
    getLastRow() {
      for (let i = this.g.length - 1; i >= 0; i--) if ((this.g[i] || []).some((v) => v !== '' && v !== undefined)) return i + 1;
      return 0;
    }
    getRange(r, c, nr, nc) {
      nr = nr === undefined ? 1 : nr; nc = nc === undefined ? 1 : nc;
      if (nr < 1 || nc < 1) throw new Error('El rango debe tener al menos 1 fila y 1 columna');
      return new Rango(this, r, c, nr, nc);
    }
    appendRow(fila) { this.g[this.getLastRow()] = fila.slice(); }
    deleteRows(desde, n) { this.g.splice(desde - 1, n); }
    setFrozenRows() {}
  }
  class Libro {
    constructor(n) { this.id = sig('sheet'); this.n = n; this.hojas = [new Hoja('Hoja 1')]; estado.libros[this.id] = this; }
    getId() { return this.id; }
    getUrl() { return 'https://sheets.example/' + this.id; }
    getSheetByName(n) { return this.hojas.find((h) => h.n === n) || null; }
    insertSheet(n) { const h = new Hoja(n); this.hojas.push(h); return h; }
    getSheets() { return this.hojas; }
    deleteSheet(h) { this.hojas = this.hojas.filter((x) => x !== h); }
  }
  const SpreadsheetApp = {
    create: (n) => new Libro(n),
    openById: (id) => { if (!estado.libros[id]) throw new Error('No tienes acceso a la hoja ' + id); return estado.libros[id]; }
  };

  // ---- resto de servicios
  const props = {
    getProperty: (k) => (k in estado.props ? estado.props[k] : null),
    setProperty: (k, v) => { estado.props[k] = String(v); }
  };
  const lock = { tryLock: () => true, waitLock: () => {}, releaseLock: () => {} };
  const formateaDia = (fecha, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(fecha);

  Object.assign(ctx, {
    DriveApp, SpreadsheetApp,
    PropertiesService: { getScriptProperties: () => props },
    LockService: { getScriptLock: () => lock, getUserLock: () => lock },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      computeDigest: (alg, bytes) => Array.from(crypto.createHash('md5').update(Buffer.from(bytes)).digest()).map((b) => (b > 127 ? b - 256 : b)),
      DigestAlgorithm: { MD5: 'MD5' },
      formatDate: (fecha, tz, fmt) => {
        if (fmt !== 'yyyy-MM-dd') throw new Error('formato no simulado: ' + fmt);
        return formateaDia(fecha, tz);
      },
      sleep: () => { estado.sleeps++; }
    },
    Session: { getScriptTimeZone: () => 'Europe/Madrid', getActiveUser: () => ({ getEmail: () => estado.email }) },
    Logger: { log: (m) => estado.log.push(String(m)) },
    UrlFetchApp: {
      fetch: (url, opts) => {
        const cuerpo = opts && opts.payload ? JSON.parse(opts.payload) : null;
        estado.fetches.push({ url, opts, cuerpo });
        const r = estado.gemini(url, cuerpo, opts);
        return { getResponseCode: () => r.codigo, getContentText: () => (typeof r.cuerpo === 'string' ? r.cuerpo : JSON.stringify(r.cuerpo)) };
      }
    },
    HtmlService: {
      createHtmlOutputFromFile: (n) => {
        const o = { nombre: n, setTitle() { return o; }, addMetaTag() { return o; }, setXFrameOptionsMode() { return o; } };
        return o;
      },
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' }
    },
    ScriptApp: {
      getProjectTriggers: () => estado.triggers.slice(),
      deleteTrigger: (t) => { estado.triggers = estado.triggers.filter((x) => x !== t); },
      newTrigger: (fn) => ({
        timeBased() { return this; }, everyMinutes(n) { this.min = n; return this; },
        create() { const t = { getHandlerFunction: () => fn, min: this.min }; estado.triggers.push(t); return t; }
      })
    }
  });

  // MERGED=1 ejecuta las pruebas contra el archivo único que se pega en Google (INSTALAR/2-Codigo.gs)
  const cargar = process.env.MERGED ? [path.join('INSTALAR', '2-Codigo.gs')] : ARCHIVOS;
  cargar.forEach((a) => vm.runInContext(fs.readFileSync(path.join(RAIZ, a), 'utf8'), ctx, { filename: a }));

  const run = (codigo) => vm.runInContext(codigo, ctx);
  const plano = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

  const api = {
    ctx, estado, run, plano,
    /** Sube una foto simulada a ENTRADA, creada hace `haceMin` minutos. */
    subirFoto(nombre, contenido, haceMin, mime) {
      const bytes = Buffer.isBuffer(contenido) ? contenido : Buffer.from(String(contenido));
      return new Archivo(nombre, mime || 'image/jpeg', bytes, estado.props.ENTRADA_ID, Date.now() - (haceMin || 10) * 60000);
    },
    archivosEn(clave) { return Object.values(estado.archivos).filter((a) => a.carpeta === estado.props[clave]); },
    filasRecetas() { return plano(run('leerRecetas_()')); },
    /** Respuesta de Gemini correcta con estas recetas. */
    respuestaOk(recetas) {
      return { codigo: 200, cuerpo: { candidates: [{ content: { parts: [{ text: JSON.stringify({ recetas }) }] }, finishReason: 'STOP' }] } };
    },
    registro() {
      const h = estado.libros[estado.props.SHEET_ID].getSheetByName('Registro');
      return h.g.slice(1).map((f) => ({ nivel: f[1], mensaje: f[2], detalle: f[3] }));
    }
  };
  return api;
}

const RECETA_BASE = {
  es_receta: true, paginas: [1], titulo: 'Lentejas estofadas', categorias_sugeridas: ['Legumbres'], etiquetas: ['invierno'],
  fuente: null, raciones: 4, tiempo_preparacion_min: 15, tiempo_coccion_min: 40, dificultad: 'Fácil',
  ingredientes: [
    { seccion: null, cantidad_texto: '300', cantidad_num: 300, unidad: 'g', nombre: 'lentejas', nota: null },
    { seccion: null, cantidad_texto: '2', cantidad_num: 2, unidad: 'dientes', nombre: 'ajo', nota: 'picados' }
  ],
  pasos: ['Remojar las lentejas.', 'Cocer 40 minutos.'], notas: null, idioma: 'es', confianza: 0.95, campos_dudosos: []
};

module.exports = { crearEntorno, RECETA_BASE };
