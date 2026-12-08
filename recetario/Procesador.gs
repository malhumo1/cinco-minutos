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
