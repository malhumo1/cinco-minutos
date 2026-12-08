#!/usr/bin/env python3
"""Genera GUIA-INSTALACION.html: guía paso a paso con botones de copiar para los 3 archivos.
Uso:  python3 empaquetar.py && python3 crear_guia.py"""
import json, pathlib

RAIZ = pathlib.Path(__file__).parent
INST = RAIZ / 'INSTALAR'


def js(texto):
    # JSON seguro para incrustar dentro de <script>: sin "</script>" ni separadores de línea raros
    return json.dumps(texto, ensure_ascii=False).replace('<', '\\u003c').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')


ARCHIVOS = {
    'a1': (INST / '1-appsscript.json').read_text(encoding='utf-8'),
    'a2': (INST / '2-Codigo.gs').read_text(encoding='utf-8'),
    'a3': (INST / '3-Index.html').read_text(encoding='utf-8'),
}

HTML = r'''<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Guía para instalar el Recetario</title>
<style>
:root{--bg:#fbf7f0;--panel:#fff;--tinta:#2a2118;--suave:#6f6256;--linea:#e6d9c6;--acento:#b8512a;--ok:#2f7a3d;--okbg:#e6f4e8;--aviso:#8a5a00;--avisobg:#fff3d6;--mal:#a3261c;--malbg:#fdecea}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tinta);font:19px/1.6 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif}
.pag{max-width:860px;margin:0 auto;padding:22px 16px 90px}
h1{font:700 2.1rem/1.2 Georgia,serif;margin:6px 0 10px}
h2{font:700 1.5rem/1.25 Georgia,serif;margin:44px 0 6px;padding-top:10px;border-top:3px solid var(--acento)}
h2 small{display:block;font:500 1rem "Segoe UI",sans-serif;color:var(--suave);margin-top:4px}
a{color:var(--acento);font-weight:600}
.caja{background:var(--panel);border:1px solid var(--linea);border-radius:16px;padding:16px 18px;margin:14px 0}
.caja.ok{background:var(--okbg);border-color:#b9dcbe}
.caja.aviso{background:var(--avisobg);border-color:#ecd292}
.caja.mal{background:var(--malbg);border-color:#f0b9b3}
.caja h3{margin:0 0 6px;font-size:1.1rem}
ul.lista{margin:6px 0;padding-left:24px}
ul.lista li{margin:3px 0}
.paso{background:var(--panel);border:2px solid var(--linea);border-radius:18px;padding:16px 18px 14px;margin:16px 0;display:grid;grid-template-columns:auto 1fr;gap:6px 14px;transition:background .2s,border-color .2s}
.paso.hecho{background:var(--okbg);border-color:#9fd1a6}
.paso .n{width:44px;height:44px;border-radius:50%;background:var(--acento);color:#fff;font:700 1.35rem Georgia,serif;display:flex;align-items:center;justify-content:center;grid-row:1/3}
.paso.hecho .n{background:var(--ok)}
.paso h3{margin:2px 0 2px;font-size:1.2rem}
.cuerpo{grid-column:2}
.cuerpo p{margin:7px 0}
.cuerpo ol,.cuerpo ul{margin:6px 0;padding-left:26px}
.cuerpo li{margin:5px 0}
.ver{background:#f0f7ff;border-left:5px solid #4a90d9;border-radius:8px;padding:8px 12px;margin:10px 0}
.ver b:first-child,.nada b:first-child{display:block;font-size:.85rem;text-transform:uppercase;letter-spacing:.04em;color:#2c5f95}
.nada{background:var(--avisobg);border-left:5px solid #d6a21c;border-radius:8px;padding:8px 12px;margin:10px 0}
.nada b:first-child{color:var(--aviso)}
.hecho-fila{margin-top:10px;padding-top:10px;border-top:1px dashed var(--linea)}
.hecho-fila label{display:flex;gap:12px;align-items:center;font-weight:700;cursor:pointer;font-size:1.05rem}
.hecho-fila input{width:28px;height:28px;accent-color:var(--ok);cursor:pointer}
kbd{background:#efe6d8;border:1px solid #cdbda5;border-bottom-width:3px;border-radius:7px;padding:1px 8px;font:600 .9em ui-monospace,Consolas,monospace;white-space:nowrap}
.btxt{background:#efe6d8;border-radius:8px;padding:0 8px;font-weight:700;white-space:nowrap}
code{background:#efe6d8;border-radius:6px;padding:1px 7px;font:600 .92em ui-monospace,Consolas,monospace;word-break:break-all}
.copiar{display:block;width:100%;margin:12px 0 4px;padding:18px 16px;border:0;border-radius:16px;background:var(--acento);color:#fff;font:700 1.25rem "Segoe UI",sans-serif;cursor:pointer;box-shadow:0 4px 0 #8c3b1c}
.copiar:active{transform:translateY(3px);box-shadow:0 1px 0 #8c3b1c}
.copiar.copiado{background:var(--ok);box-shadow:0 4px 0 #1f5a2b}
.msg{min-height:1.6em;font-weight:700;color:var(--ok);margin:2px 2px 4px}
.msg.mal{color:var(--mal)}
details.alt{margin:6px 0 4px}
details.alt summary{cursor:pointer;color:var(--suave);font-size:.95rem}
details.alt textarea{width:100%;height:150px;margin-top:8px;font:12px/1.4 ui-monospace,Consolas,monospace;border:1px solid var(--linea);border-radius:10px;padding:8px}
.prog{position:sticky;top:0;z-index:5;background:var(--bg);padding:10px 0 8px;margin:0 -2px}
.barra{height:16px;background:#eadfcd;border-radius:99px;overflow:hidden}
.barra div{height:100%;width:0;background:var(--ok);transition:width .3s}
.prog p{margin:4px 0 0;font-size:.95rem;color:var(--suave);font-weight:600}
table{width:100%;border-collapse:collapse;font-size:.98rem}
td,th{border-bottom:1px solid var(--linea);padding:9px 8px;text-align:left;vertical-align:top}
th{font-size:.8rem;text-transform:uppercase;color:var(--suave)}
@media (max-width:620px){body{font-size:17.5px}.paso{grid-template-columns:1fr}.paso .n{grid-row:auto}.cuerpo{grid-column:1}}
</style>
</head>
<body>
<div class="pag">

<h1>🍲 Instalar el Recetario<br>paso a paso</h1>
<p>Al terminar, papá solo tendrá que <b>arrastrar fotos de recetas a una carpeta</b> y, unos minutos después, aparecerán solas, ordenadas y bonitas en una página web.</p>

<div class="caja">
<h3>Antes de empezar, ten a mano:</h3>
<ul class="lista">
<li>Un <b>ordenador</b> (no vale el móvil para esto) con <b>Google Chrome</b>.</li>
<li>La <b>cuenta de Google (Gmail) de papá</b> con su contraseña. El recetario vivirá en <i>su</i> Drive.</li>
<li>El <b>correo de Gmail del hijo</b> (para darle acceso).</li>
<li>Unos <b>30 minutos</b> tranquilos. No hay prisa: puedes parar y seguir otro día, la guía recuerda lo que ya marcaste en este mismo ordenador.</li>
</ul>
</div>

<div class="caja aviso">
<h3>🧭 Tres reglas para no liarse</h3>
<ul class="lista">
<li><b>Solo hay que copiar y pegar.</b> No hace falta entender el código. Tres copias en total.</li>
<li><b>Si lo que ves no se parece a lo que pone aquí, para.</b> Google cambia los nombres de los botones de vez en cuando. Si ves algo casi igual, es ese. Si no, haz una foto de la pantalla y pregúntalo antes de pulsar nada.</li>
<li>Saldrán pantallas con <b>avisos que dan miedo</b> («Google no ha verificado esta aplicación»). <b>Aquí son normales</b>: el programa lo hemos hecho nosotros. Los pasos te dicen cuándo.</li>
</ul>
</div>

<div class="prog"><div class="barra"><div id="bar"></div></div><p id="progtxt">Llevas 0 de 16 pasos</p></div>

<!-- ===================== PARTE 1 ===================== -->
<h2>Parte 1 · Abrir el sitio donde vive el programa<small>≈ 3 minutos</small></h2>

<div class="paso" data-p="1"><div class="n">1</div><h3>Entra en «Apps Script» con la cuenta de papá</h3>
<div class="cuerpo">
<ol>
<li>Abre Chrome y entra en <a href="https://script.google.com" target="_blank" rel="noopener">script.google.com</a>.</li>
<li>Mira arriba a la derecha: hay un círculo con la <b>foto o la inicial</b> de la cuenta. <b>Tiene que ser la de papá.</b> Si es otra, pulsa en el círculo y elige o añade la de papá.</li>
<li>Pulsa el botón <span class="btxt">+ Nuevo proyecto</span>.</li>
</ol>
<div class="ver"><b>Qué deberías ver</b>Una pantalla con un cuadro grande de texto y, a la izquierda, un archivo que se llama <code>Código.gs</code>.</div>
<div class="nada"><b>Si no</b>Si te pide iniciar sesión, hazlo con el correo de papá. Si dice «Apps Script no está habilitado», pulsa el enlace que te ofrezca para activarlo.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<div class="paso" data-p="2"><div class="n">2</div><h3>Ponle nombre al proyecto</h3>
<div class="cuerpo">
<ol>
<li>Arriba a la izquierda pone <b>«Proyecto sin título»</b>. Púlsalo.</li>
<li>Borra lo que haya, escribe <code>Recetario</code> y pulsa <span class="btxt">Cambiar nombre</span> (o <kbd>Intro</kbd>).</li>
</ol>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<!-- ===================== PARTE 2 ===================== -->
<h2>Parte 2 · Copiar el programa<small>Son 3 copias. Cada una: <b>pulsar el botón naranja</b> → <b>borrar lo que hay</b> → <b>pegar</b>. ≈ 8 minutos</small></h2>

<div class="caja">
<h3>📋 Cómo se copia y se pega (por si acaso)</h3>
<ul class="lista">
<li><b>Copiar:</b> pulsa el botón naranja grande de esta página. Se pone <b style="color:var(--ok)">verde</b> y dice «Copiado».</li>
<li><b>Borrar lo que hay:</b> haz clic dentro del cuadro de texto de Apps Script, pulsa <kbd>Ctrl</kbd>+<kbd>A</kbd> (selecciona todo) y luego <kbd>Supr</kbd> (o <kbd>Borrar</kbd>).</li>
<li><b>Pegar:</b> con el cuadro vacío, pulsa <kbd>Ctrl</kbd>+<kbd>V</kbd>. (En Mac: <kbd>⌘</kbd> en vez de <kbd>Ctrl</kbd>.)</li>
<li><b>Guardar:</b> pulsa <kbd>Ctrl</kbd>+<kbd>S</kbd> o el icono del disquete 💾 de arriba.</li>
</ul>
</div>

<div class="paso" data-p="3"><div class="n">3</div><h3>Haz visible el archivo de configuración</h3>
<div class="cuerpo">
<ol>
<li>En la barra gris de la <b>izquierda</b> hay unos iconos. Pulsa el último, el del <b>engranaje ⚙</b> (<i>Configuración del proyecto</i>).</li>
<li>Busca la casilla <b>«Mostrar el archivo de manifiesto "appsscript.json" en el editor»</b> y <b>márcala</b>.</li>
<li>Vuelve al editor pulsando el icono <b>&lt;/&gt;</b> (<i>Editor</i>) de la misma barra izquierda.</li>
</ol>
<div class="ver"><b>Qué deberías ver</b>En la lista de archivos de la izquierda ahora hay dos: <code>Código.gs</code> y <code>appsscript.json</code>.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<div class="paso" data-p="4"><div class="n">4</div><h3>Copia nº 1 de 3 — la configuración</h3>
<div class="cuerpo">
<ol>
<li>Pulsa el botón naranja:</li>
</ol>
<button class="copiar" data-a="a1">📋 COPIAR archivo 1 (configuración)</button>
<div class="msg" id="m-a1"></div>
<details class="alt"><summary>El botón no funciona / no se pone verde</summary><p>Pulsa «Seleccionar todo» aquí abajo y luego <kbd>Ctrl</kbd>+<kbd>C</kbd>.</p><button class="btxt" data-sel="a1">Seleccionar todo</button><textarea id="t-a1" readonly></textarea></details>
<ol start="2">
<li>En Apps Script, en la lista de la izquierda, pulsa <code>appsscript.json</code>.</li>
<li>Haz clic dentro del cuadro de texto → <kbd>Ctrl</kbd>+<kbd>A</kbd> → <kbd>Supr</kbd> → <kbd>Ctrl</kbd>+<kbd>V</kbd> → <kbd>Ctrl</kbd>+<kbd>S</kbd>.</li>
</ol>
<div class="ver"><b>Qué deberías ver</b>Un texto corto (unas 15 líneas) que empieza por <code>{ "timeZone": "Europe/Madrid"</code>.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<div class="paso" data-p="5"><div class="n">5</div><h3>Copia nº 2 de 3 — el programa principal</h3>
<div class="cuerpo">
<ol>
<li>Pulsa el botón naranja (<b>tarda un segundo</b>, es un texto muy largo):</li>
</ol>
<button class="copiar" data-a="a2">📋 COPIAR archivo 2 (programa principal)</button>
<div class="msg" id="m-a2"></div>
<details class="alt"><summary>El botón no funciona / no se pone verde</summary><p>Pulsa «Seleccionar todo» aquí abajo y luego <kbd>Ctrl</kbd>+<kbd>C</kbd>.</p><button class="btxt" data-sel="a2">Seleccionar todo</button><textarea id="t-a2" readonly></textarea></details>
<ol start="2">
<li>En Apps Script, en la lista de la izquierda, pulsa <code>Código.gs</code>.</li>
<li>Clic dentro del cuadro → <kbd>Ctrl</kbd>+<kbd>A</kbd> → <kbd>Supr</kbd> → <kbd>Ctrl</kbd>+<kbd>V</kbd> → <kbd>Ctrl</kbd>+<kbd>S</kbd>.</li>
</ol>
<div class="ver"><b>Qué deberías ver</b>Muchísimas líneas de texto (más de 1.500). Arriba del todo pone <code>// ===== Config.gs =====</code>.</div>
<div class="nada"><b>Importante</b>Antes de pegar tiene que quedar el cuadro <b>totalmente vacío</b>. Si queda algo de lo anterior, dará error después.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<div class="paso" data-p="6"><div class="n">6</div><h3>Copia nº 3 de 3 — la página del recetario</h3>
<div class="cuerpo">
<ol>
<li>En Apps Script, junto a la palabra <b>«Archivos»</b> (arriba a la izquierda) pulsa el <b>+</b> y elige <span class="btxt">HTML</span>.</li>
<li>Te pide un nombre. Escribe exactamente <code>Index</code> (con la I mayúscula, <b>sin</b> escribir «.html») y pulsa <kbd>Intro</kbd>.</li>
<li>Pulsa el botón naranja:</li>
</ol>
<button class="copiar" data-a="a3">📋 COPIAR archivo 3 (página del recetario)</button>
<div class="msg" id="m-a3"></div>
<details class="alt"><summary>El botón no funciona / no se pone verde</summary><p>Pulsa «Seleccionar todo» aquí abajo y luego <kbd>Ctrl</kbd>+<kbd>C</kbd>.</p><button class="btxt" data-sel="a3">Seleccionar todo</button><textarea id="t-a3" readonly></textarea></details>
<ol start="4">
<li>En el archivo <code>Index.html</code> que se acaba de crear: clic dentro → <kbd>Ctrl</kbd>+<kbd>A</kbd> → <kbd>Supr</kbd> → <kbd>Ctrl</kbd>+<kbd>V</kbd> → <kbd>Ctrl</kbd>+<kbd>S</kbd>.</li>
</ol>
<div class="ver"><b>Qué deberías ver</b>En la lista de la izquierda, <b>tres archivos</b>: <code>Código.gs</code>, <code>Index.html</code> y <code>appsscript.json</code>.</div>
<div class="nada"><b>Si no</b>Si el archivo se llama <code>Index.html.html</code>, pulsa los tres puntitos ⋮ a su lado → <i>Cambiar nombre</i> y déjalo como <code>Index</code>.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<!-- ===================== PARTE 3 ===================== -->
<h2>Parte 3 · La «llave» de la inteligencia artificial<small>Gemini es la IA de Google que lee las fotos. Su llave es gratis. ≈ 5 minutos</small></h2>

<div class="paso" data-p="7"><div class="n">7</div><h3>Consigue la llave (la «clave de API»)</h3>
<div class="cuerpo">
<ol>
<li>En otra pestaña, entra en <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> con <b>la misma cuenta de papá</b>.</li>
<li>Si te pide aceptar unas condiciones, léelas y acéptalas.</li>
<li>Pulsa <span class="btxt">Crear clave de API</span> (o «Create API key»). Si te pregunta por un proyecto, elige crear uno <b>nuevo</b>.</li>
<li>Aparece una clave: un texto largo que suele empezar por <code>AIza</code>. Pulsa el icono de <b>copiar</b> que hay a su lado.</li>
</ol>
<div class="caja aviso" style="margin:8px 0"><b>🔒 Esa clave es como una contraseña.</b> No la pegues en chats, correos ni redes. Solo irá en el siguiente paso.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho (y tengo la clave copiada)</label></div>
</div></div>

<div class="paso" data-p="8"><div class="n">8</div><h3>Guarda la llave en el proyecto</h3>
<div class="cuerpo">
<ol>
<li>Vuelve a la pestaña de Apps Script. En la barra de la izquierda pulsa el <b>engranaje ⚙</b> otra vez.</li>
<li>Baja hasta <b>«Propiedades de la secuencia de comandos»</b> y pulsa <span class="btxt">Añadir propiedad de la secuencia de comandos</span>.</li>
<li>En el campo <b>«Propiedad»</b> escribe exactamente (en mayúsculas, con las barras bajas): <code>GEMINI_API_KEY</code></li>
<li>En el campo <b>«Valor»</b> pega la clave (<kbd>Ctrl</kbd>+<kbd>V</kbd>). Sin espacios antes ni después.</li>
<li>Pulsa otra vez <span class="btxt">Añadir propiedad de la secuencia de comandos</span> y crea una segunda: en «Propiedad» escribe <code>COMPARTIR_CON</code> y en «Valor» el <b>correo de Gmail del hijo</b> (con la @gmail.com). Así el programa le da acceso solo.</li>
<li>Pulsa <span class="btxt">Guardar propiedades de la secuencia de comandos</span>.</li>
</ol>
<div class="ver"><b>Qué deberías ver</b>Dos filas: <code>GEMINI_API_KEY</code> (con la clave, quizá oculta con puntitos) y <code>COMPARTIR_CON</code> (con el correo del hijo).</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<!-- ===================== PARTE 4 ===================== -->
<h2>Parte 4 · Encender el programa<small>≈ 4 minutos</small></h2>

<div class="paso" data-p="9"><div class="n">9</div><h3>Elige «instalarTodo» y pulsa Ejecutar</h3>
<div class="cuerpo">
<ol>
<li>Vuelve al editor con el icono <b>&lt;/&gt;</b> de la izquierda.</li>
<li><b>MUY IMPORTANTE:</b> en la lista de archivos de la izquierda, pulsa <code>Código.gs</code>. <b>Si tienes marcado <code>Index.html</code> o <code>appsscript.json</code>, el botón Ejecutar NO aparece.</b></li>
<li>Ahora arriba hay una barra con los botones <span class="btxt">Ejecutar</span> y <span class="btxt">Depurar</span> y, justo al lado, <b>un desplegable con el nombre de una función</b>. Ábrelo y elige <code>instalarTodo</code>.</li>
<li>Pulsa <span class="btxt">▶ Ejecutar</span>.</li>
</ol>
<div class="nada"><b>Si no ves el botón «Ejecutar» ni el desplegable</b>Es que tienes abierto <code>Index.html</code> o <code>appsscript.json</code>. Pulsa <code>Código.gs</code> en la lista de la izquierda y aparecerán.</div>
<div class="nada"><b>Si no encuentras <code>instalarTodo</code> en la lista</b>Comprueba que guardaste el archivo 2 (<kbd>Ctrl</kbd>+<kbd>S</kbd>) y recarga la página (<kbd>F5</kbd>).</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<div class="paso" data-p="10"><div class="n">10</div><h3>Da los permisos (solo la primera vez)</h3>
<div class="cuerpo">
<p>Saldrá un cuadro que dice <b>«Se necesita autorización»</b>. Sigue en este orden:</p>
<ol>
<li>Pulsa <span class="btxt">Revisar permisos</span>.</li>
<li>Elige <b>la cuenta de papá</b>.</li>
<li>Saldrá una pantalla de miedo: <b>«Google no ha verificado esta aplicación»</b>. <b>Es normal</b>: el programa es nuestro. Pulsa <span class="btxt">Configuración avanzada</span> (letra pequeña, abajo a la izquierda).</li>
<li>Pulsa el enlace de abajo: <span class="btxt">Ir a Recetario (no seguro)</span>.</li>
<li>Pulsa <span class="btxt">Permitir</span> (o <i>Continuar</i>). Si hay casillas de permisos, <b>márcalas todas</b>.</li>
</ol>
<div class="ver"><b>Qué deberías ver</b>Vuelves al editor y el programa empieza a funcionar solo (abajo aparece «Ejecución iniciada»).</div>
<div class="nada"><b>Si no ejecutó nada tras dar permisos</b>Vuelve a pulsar <span class="btxt">▶ Ejecutar</span> con <code>instalarTodo</code> seleccionado.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<div class="paso" data-p="11"><div class="n">11</div><h3>Mira el resultado</h3>
<div class="cuerpo">
<p>Espera <b>entre 20 segundos y 1 minuto</b>. Abajo, en el panel <b>«Registro de ejecución»</b>, aparecerá un mensaje.</p>
<div class="caja ok" style="margin:8px 0"><b>✅ Si pone «TODO LISTO»</b> y varias líneas con ✔: perfecto. <b>Copia (o anota) el enlace</b> que sale en «Carpeta donde soltar las fotos»: es la carpeta ENTRADA.</div>
<div class="caja mal" style="margin:8px 0"><b>❌ Si pone «NO ESTÁ LISTO»</b>: lee la línea con ✘, te dice qué falta. Mira la sección <a href="#ayuda">«Si algo sale mal»</a> al final.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho (pone TODO LISTO)</label></div>
</div></div>

<!-- ===================== PARTE 5 ===================== -->
<h2>Parte 5 · Publicar la página web del recetario<small>≈ 4 minutos</small></h2>

<div class="paso" data-p="12"><div class="n">12</div><h3>Crea la «aplicación web»</h3>
<div class="cuerpo">
<ol>
<li>Arriba a la derecha, pulsa el botón azul <span class="btxt">Implementar</span> → <span class="btxt">Nueva implementación</span>.</li>
<li>Junto a «Seleccionar tipo» hay un <b>engranaje ⚙</b>. Púlsalo y elige <span class="btxt">Aplicación web</span>.</li>
<li>En «Descripción» escribe <code>Recetario</code>.</li>
<li><b>«Ejecutar como»</b> → elige <b>«Usuario que accede a la aplicación web»</b>.</li>
<li><b>«Quién tiene acceso»</b> → elige <b>«Cualquier usuario con una cuenta de Google»</b>.</li>
<li>Pulsa <span class="btxt">Implementar</span>. Si vuelve a pedir autorización, repite lo del paso 10.</li>
<li>Al final aparece una <b>«URL de la aplicación web»</b> que termina en <code>/exec</code>. Pulsa <span class="btxt">Copiar</span>.</li>
</ol>
<div class="caja mal" style="margin:8px 0"><b>⚠️ Ojo con «Ejecutar como».</b> Tiene que ser <b>«Usuario que accede…»</b>, <b>no</b> «Yo». Si eliges «Yo», cualquiera con el enlace podría ver las recetas.</div>
<div class="caja ok" style="margin:8px 0"><b>📌 Esa URL es el recetario.</b> Guárdala en favoritos, envíasela al hijo y, en el móvil, puedes «Añadir a pantalla de inicio».</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho (tengo la URL guardada)</label></div>
</div></div>

<!-- ===================== PARTE 6 ===================== -->
<h2>Parte 6 · Dar acceso al hijo<small>≈ 3 minutos</small></h2>

<div class="paso" data-p="13"><div class="n">13</div><h3>Comparte la carpeta «Recetario»</h3>
<div class="cuerpo">
<ol>
<li>Con la cuenta de papá, entra en <a href="https://drive.google.com" target="_blank" rel="noopener">drive.google.com</a>.</li>
<li>En «Mi unidad» hay <b>dos cosas llamadas «Recetario»</b>: una <b>carpeta</b> (icono de carpeta) y el <b>proyecto de Apps Script</b> (icono azul con &lt;/&gt;). <b>Comparte solo la CARPETA</b>, nunca el proyecto de Apps Script (dentro está la clave de Gemini). Haz clic derecho sobre la carpeta → <span class="btxt">Compartir</span>.</li>
<li>Escribe el <b>correo de Gmail del hijo</b>, elige el permiso <b>«Editor»</b> y pulsa <span class="btxt">Enviar</span>.</li>
<li><b>Importante, repítelo con la hoja:</b> abre la carpeta Recetario, haz clic derecho sobre <b>«Recetario - base de datos»</b> → <span class="btxt">Compartir</span> → escribe el mismo correo → <b>Editor</b> → <span class="btxt">Enviar</span>. (Compartir la carpeta a veces no basta y sale «No tienes permiso».)</li>
<li>Comprueba que el correo está <b>exactamente igual</b> que el de la cuenta con la que el hijo abrirá la web (círculo de arriba a la derecha en Google).</li>
</ol>
<div class="nada"><b>Atajo si ya pusiste COMPARTIR_CON (paso 8)</b>Si instalaste con esa propiedad, el programa ya lo compartió solo. Si no (o si el hijo sigue sin acceso): en Apps Script añade <code>COMPARTIR_CON</code>, abre <code>Código.gs</code>, elige la función <code>compartir</code> en el desplegable y pulsa ▶ Ejecutar. Después, en el Registro de ejecución debe poner «Compartido con…».</div>
<div class="ver"><b>Qué deberías ver</b>Dentro de la carpeta Recetario: <i>ENTRADA - suelta aquí las fotos</i>, <i>Fotos de recetas</i>, <i>Errores</i>, <i>Duplicadas</i> y la hoja <i>Recetario - base de datos</i>.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<div class="paso" data-p="14"><div class="n">14</div><h3>El hijo abre el recetario</h3>
<div class="cuerpo">
<ol>
<li>El hijo abre la URL del paso 12 con <b>su</b> cuenta de Google.</li>
<li>La primera vez le pedirá permisos: <b>lo mismo que en el paso 10</b> (Revisar permisos → Configuración avanzada → Ir a Recetario → Permitir).</li>
</ol>
<div class="ver"><b>Qué deberías ver</b>Una página que dice «Tu recetario está vacío» con un mensaje para soltar fotos. ¡Es lo correcto: aún no hay recetas!</div>
<div class="nada"><b>Si sale un error rojo de «No tienes acceso»</b>El hijo está entrando con otra cuenta o falta el paso 13. Que lo compruebe en el círculo de arriba a la derecha.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<!-- ===================== PARTE 7 ===================== -->
<h2>Parte 7 · La prueba final 🎉<small>≈ 10 minutos, casi todo esperando</small></h2>

<div class="paso" data-p="15"><div class="n">15</div><h3>Sube las fotos de una receta</h3>
<div class="cuerpo">
<ol>
<li>Abre en Drive la carpeta <b>«ENTRADA - suelta aquí las fotos»</b>.</li>
<li>Elige <b>una receta</b> con 2 o 3 fotos y <b>arrastra todas a la vez</b> a esa carpeta (sin carpetas dentro).</li>
</ol>
<div class="hecho-fila"><label><input type="checkbox"> Hecho</label></div>
</div></div>

<div class="paso" data-p="16"><div class="n">16</div><h3>Espera y mira</h3>
<div class="cuerpo">
<ol>
<li><b>No toques nada durante unos 10 minutos.</b> (El programa espera 3 minutos para asegurarse de que has terminado de subir y revisa la carpeta cada 5.)</li>
<li>Abre la URL del recetario y pulsa el botón <b>⟳</b> de arriba a la derecha.</li>
</ol>
<div class="caja ok" style="margin:8px 0"><b>✅ Si aparece la receta:</b> ¡ya está! Si trae una etiqueta «Revisar», ábrela, comprueba los datos y pulsa <i>Marcar como revisada</i>. Es normal en las primeras, sobre todo con letra a mano.</div>
<div class="caja aviso" style="margin:8px 0"><b>Si a los 15 minutos no aparece:</b> mira la sección «Si algo sale mal» más abajo.</div>
<div class="hecho-fila"><label><input type="checkbox"> Hecho — ¡funciona!</label></div>
</div></div>

<!-- ===================== USO DIARIO ===================== -->
<h2>Uso diario <small>Lo único que papá tiene que recordar</small></h2>
<div class="caja ok">
<ol style="margin:4px 0;padding-left:24px">
<li><b>Todas las fotos de UNA receta, juntas</b>, a la carpeta ENTRADA.</li>
<li>Si va a subir <b>otra receta distinta</b>, que deje unos <b>5 minutos</b> entre una y otra.</li>
<li><b>No crear carpetas</b> dentro de ENTRADA.</li>
<li>Esperar unos <b>10 minutos</b> y mirar la web.</li>
<li>Si una foto acaba en la carpeta <b>Errores</b>, es que no se pudo leer (foto borrosa, no era una receta…). Hacer otra foto y subirla de nuevo.</li>
<li>Límite: unas <b>15 recetas al día</b> (es el límite gratuito de la IA; lo que sobre se procesa al día siguiente solo).</li>
</ol>
</div>

<!-- ===================== AYUDA ===================== -->
<h2 id="ayuda">Si algo sale mal <small>Casi todo tiene arreglo sencillo</small></h2>
<div class="caja">
<table>
<tr><th>Qué ves</th><th>Qué hacer</th></tr>
<tr><td>«NO ESTÁ LISTO … Falta la clave de Gemini»</td><td>Repite el paso 8. El nombre tiene que ser exactamente <code>GEMINI_API_KEY</code> y hay que pulsar <i>Guardar</i>. Luego vuelve a ejecutar <code>instalarTodo</code>.</td></tr>
<tr><td>«Gemini no acepta la clave»</td><td>La clave está mal copiada. Vuelve a crearla (paso 7) y pégala de nuevo sin espacios.</td></tr>
<tr><td>Un error en rojo con palabras como «Syntax», «ReferenceError» o «is not defined»</td><td>Se pegó incompleto o quedó texto viejo. Repite la copia nº 2 (paso 5): <kbd>Ctrl</kbd>+<kbd>A</kbd>, <kbd>Supr</kbd>, pegar, guardar.</td></tr>
<tr><td>La web dice «No se pudo cargar. You do not have permission to access the requested document»</td><td>La cuenta con la que abres la web <b>no tiene la carpeta compartida</b>. (1) Mira la inicial/foto del círculo de arriba a la derecha de la web: ¿es la cuenta que compartiste en el paso 13? (2) Si tienes varias cuentas de Google abiertas, abre la web en una ventana de incógnito e inicia sesión solo con esa cuenta. (3) Comprueba en Drive que esa cuenta ve la carpeta «Recetario» (en «Compartido conmigo»). Dar permisos a la aplicación (paso 10) <b>no es lo mismo</b> que compartir la carpeta (paso 13).</td></tr>
<tr><td>Las fotos desaparecieron de ENTRADA y están en <b>Errores</b>; en el Registro pone «Gemini 503 … high demand»</td><td>Gemini estaba saturado (pasa a ratos, no es culpa de las fotos). <b>Con la versión actual del programa esto ya no ocurre</b> (espera y reintenta sin apartar las fotos). Si te pasó con una versión anterior: (1) repite la copia nº 2 (paso 5) para tener el programa nuevo, <kbd>Ctrl</kbd>+<kbd>S</kbd>; (2) arrastra las fotos desde <b>Errores</b> de vuelta a <b>ENTRADA</b>; (3) espera unos 10 minutos.</td></tr>
<tr><td>La web sale vacía pasados 15 minutos</td><td>En Apps Script elige la función <code>diagnostico</code>, pulsa ▶ Ejecutar y <b>copia lo que sale</b> en «Registro de ejecución». Pásaselo a Claude: dirá qué pasa.</td></tr>
<tr><td>Las fotos de las recetas salen como una cacerola 🍲 en vez de la foto</td><td>Es un fallo conocido posible de las miniaturas; las recetas funcionan igual. Avisa a Claude para arreglarlo.</td></tr>
<tr><td>Cambié algo del código y la web no lo recoge</td><td>Hay que volver a publicar: <i>Implementar → Gestionar implementaciones → ✎ (lápiz) → Versión: Nueva versión → Implementar</i>.</td></tr>
</table>
</div>
<div class="caja">
<h3>🆘 Para pedir ayuda a Claude</h3>
<p>Haz una <b>foto o captura de pantalla</b> de lo que ves y copia el texto del «Registro de ejecución» (abajo en Apps Script). Con eso se arregla casi todo.</p>
</div>
<p style="color:var(--suave);font-size:.9rem">Importante: esta guía describe los botones de Google tal como suelen aparecer, pero no he podido probarla con vuestra cuenta. Si algún nombre es distinto, busca el más parecido y, ante la duda, para y pregunta.</p>

</div>

<script>
var CODIGO = {"a1": __A1__, "a2": __A2__, "a3": __A3__};
var TOTAL = 16, CLAVE = 'recetario-guia-v1';

function estado() { try { return JSON.parse(localStorage.getItem(CLAVE) || '{}'); } catch (e) { return {}; } }
function guardarEstado(s) { try { localStorage.setItem(CLAVE, JSON.stringify(s)); } catch (e) { /* sin almacenamiento: no pasa nada */ } }

function pintar() {
  var s = estado(), hechos = 0;
  document.querySelectorAll('.paso').forEach(function (p) {
    var ok = !!s[p.dataset.p];
    p.classList.toggle('hecho', ok);
    p.querySelector('input[type=checkbox]').checked = ok;
    if (ok) hechos++;
  });
  document.getElementById('bar').style.width = (hechos * 100 / TOTAL) + '%';
  document.getElementById('progtxt').textContent = hechos === TOTAL ? '🎉 ¡Los 16 pasos hechos!' : 'Llevas ' + hechos + ' de ' + TOTAL + ' pasos';
}
document.querySelectorAll('.paso input[type=checkbox]').forEach(function (c) {
  c.addEventListener('change', function () {
    var s = estado(), n = c.closest('.paso').dataset.p;
    if (c.checked) s[n] = 1; else delete s[n];
    guardarEstado(s); pintar();
  });
});

Object.keys(CODIGO).forEach(function (k) { document.getElementById('t-' + k).value = CODIGO[k]; });

function marcar(k, bien, texto) {
  var b = document.querySelector('button[data-a=' + k + ']'), m = document.getElementById('m-' + k);
  b.classList.toggle('copiado', bien);
  m.className = 'msg' + (bien ? '' : ' mal');
  m.textContent = texto;
}
function copiarRespaldo(k) {
  var t = document.getElementById('t-' + k);
  t.parentNode.open = true;
  t.focus(); t.select();
  try { return document.execCommand('copy'); } catch (e) { return false; }
}
document.querySelectorAll('button[data-a]').forEach(function (b) {
  b.addEventListener('click', function () {
    var k = b.dataset.a;
    var fin = function () { marcar(k, true, '✔ Copiado. Ya puedes pegarlo en Apps Script (Ctrl+V).'); };
    var fallo = function () {
      if (copiarRespaldo(k)) fin();
      else marcar(k, false, 'No se pudo copiar solo. Se ha abierto «El botón no funciona» aquí debajo: pulsa Ctrl+C con el texto seleccionado.');
    };
    try { navigator.clipboard.writeText(CODIGO[k]).then(fin, fallo); } catch (e) { fallo(); }
  });
});
document.querySelectorAll('button[data-sel]').forEach(function (b) {
  b.addEventListener('click', function () { var t = document.getElementById('t-' + b.dataset.sel); t.focus(); t.select(); });
});
pintar();
</script>
</body>
</html>
'''

salida = HTML.replace('__A1__', js(ARCHIVOS['a1'])).replace('__A2__', js(ARCHIVOS['a2'])).replace('__A3__', js(ARCHIVOS['a3']))
(RAIZ / 'GUIA-INSTALACION.html').write_text(salida, encoding='utf-8')
print('GUIA-INSTALACION.html', round(len(salida.encode('utf-8')) / 1024), 'KB')
