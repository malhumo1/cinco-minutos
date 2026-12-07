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

function listarModelos() {
  const clave = prop_('GEMINI_API_KEY');
  if (!clave) { Logger.log('Falta GEMINI_API_KEY en Propiedades del script.'); return; }
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
    { headers: { 'x-goog-api-key': clave }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) { Logger.log('Error ' + r.getResponseCode() + ': ' + resumenError_(r.getContentText())); return; }
  const modelos = (JSON.parse(r.getContentText()).models || [])
    .filter(function (m) { return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0; })
    .map(function (m) { return String(m.name).replace(/^models\//, ''); });
  Logger.log('Modelos que aceptan generateContent con tu clave:\n' + modelos.join('\n') +
    '\n\nModelo en uso: ' + ajuste_('MODELO_GEMINI') + '  (cámbialo con la propiedad MODELO_GEMINI)');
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
