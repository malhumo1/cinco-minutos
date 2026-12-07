# Recetario automático (Google Drive + Apps Script + Gemini)

Sueltas fotos de recetas en una carpeta de Drive y, en unos minutos, aparecen solas en un visor web
con buscador, categorías, favoritas, escalado de raciones e impresión. No necesita ningún servidor ni
a Claude una vez instalado: solo tu cuenta de Google y una clave gratuita de Gemini.

```
 Drive: ENTRADA ──► (cada 5 min) Apps Script ──► Gemini lee las fotos ──► Google Sheet (base de datos)
                                   │                                            │
                       fotos → "Fotos de recetas"                      Visor web (Web App)
                       fallos → "Errores"                              lee el Sheet en cada visita
                       repetidas → "Duplicadas"
```

![Inicio](docs/01-inicio.png)

| Receta | Modo oscuro y lista | Móvil |
|---|---|---|
| ![](docs/05-receta.png) | ![](docs/08-oscuro-lista.png) | ![](docs/09-movil-inicio.png) |

*(Capturas con datos y fotos de prueba.)*

---

## 1. Qué hace (y qué no)

**Hace:** lee varias fotos de una misma receta (libro, revista, folio a mano, captura, PDF), extrae título,
ingredientes con cantidades, pasos, tiempos, raciones y categoría, y la guarda. Lo que la IA ve dudoso
(letra difícil, foto borrosa, categoría que no existe) se publica igualmente pero marcado **«Por revisar»**
con el motivo, para que lo corrijas con un clic. Nunca se borra una foto.

**No hace:** no recorta la foto del plato (se guardan las fotos originales y la primera hace de portada),
no traduce, y no estima calorías.

---

## 2. Antes de empezar: dos límites que conviene conocer

1. **Cuota de Gemini.** Cada lote de fotos = 1 petición. Con el valor por defecto (`LIMITE_DIARIO = 15`)
   entran **15 recetas al día**. Para 1.000 recetas son ~67 días; para 5.000, casi un año.
   Los límites del plan gratuito **cambian a menudo**: míralos en <https://ai.google.dev/gemini-api/docs/rate-limits>
   y ajusta `LIMITE_DIARIO`. Para el volcado inicial puede compensar activar facturación unos días
   (consulta precios actuales en <https://ai.google.dev/pricing>) y luego volver al plan gratuito.
2. **Privacidad.** Las fotos viajan a Google (Gemini). Revisa en los términos de la API si el plan gratuito
   permite usar el contenido para mejorar sus productos; yo no lo he verificado.

Apps Script (cuenta personal de Gmail) permite 6 min por ejecución, 90 min/día de triggers y 20.000 llamadas
externas/día ([fuente](https://developers.google.com/apps-script/quotas)). Para este uso sobra.

---

## 3. Instalación (≈15 minutos, con la cuenta de Google de tu padre)

1. Entra en <https://script.google.com> → **Nuevo proyecto** → ponle de nombre «Recetario».
2. **⚙ Configuración del proyecto** → marca *«Mostrar el archivo de manifiesto appsscript.json en el editor»*.
   Vuelve al editor, abre `appsscript.json` y pega el contenido de este repositorio.
3. Crea un archivo de **Script** por cada `.gs` (`Config`, `Logica`, `Gemini`, `Datos`, `Procesador`, `Web`, `Setup`)
   y pega su contenido (borra el `Código.gs` vacío). Crea un archivo **HTML** llamado exactamente `Index` y pega `Index.html`.
   *(Alternativa para quien use `clasp`: `clasp push` desde esta carpeta; el `.claspignore` ya excluye tests y capturas.)*
4. **Clave de Gemini:** entra en <https://aistudio.google.com/apikey>, crea una clave. En
   **⚙ Configuración del proyecto → Propiedades del script → Añadir propiedad**:

   | Propiedad | Valor |
   |---|---|
   | `GEMINI_API_KEY` | tu clave |
   | `COMPARTIR_CON` | tu email (y los de quien más deba ver el recetario), separados por comas |

   > La clave solo vive ahí. No compartas el *proyecto* de Apps Script con nadie; comparte únicamente la carpeta (el paso `COMPARTIR_CON` ya lo hace).
5. En el editor elige la función **`setup`** → ▶ **Ejecutar**. Google pedirá permisos: *Revisar permisos →
   Configuración avanzada → Ir a Recetario (no seguro) → Permitir*. Es normal en scripts propios sin verificar.
   Se crea en «Mi unidad» la carpeta **Recetario** con `ENTRADA`, `Fotos de recetas`, `Errores`, `Duplicadas` y el Sheet.
6. Ejecuta **`listarModelos`** y mira el registro de ejecución: lista los modelos que acepta tu clave. Si el modelo
   por defecto no aparece, añade la propiedad `MODELO_GEMINI` con uno de la lista. Luego ejecuta **`probarGemini`**;
   debe decir «OK con el modelo…».
7. Ejecuta **`instalarTrigger`** (activa el procesado automático cada 5 minutos).
8. **Desplegar → Nueva implementación → ⚙ Aplicación web**:
   - *Ejecutar como:* **Usuario que accede a la aplicación web**
   - *Quién tiene acceso:* **Cualquier usuario con una cuenta de Google**

   Copia la URL: es tu recetario. Ábrela, autoriza una vez y añádela a favoritos (en el móvil: «Añadir a pantalla de inicio»).

   > Con esta configuración cada persona lee y escribe en el Sheet con *sus* permisos: quien tenga el enlace pero no tenga
   > la carpeta compartida no ve nada. **Comprueba esto** abriendo el enlace con una cuenta de Google a la que NO hayas compartido nada.
   > Cuando cambies el código tendrás que hacer **Desplegar → Gestionar implementaciones → ✎ → Nueva versión** para que el visor lo recoja.
9. **Prueba:** sube 2-3 fotos de una receta a `ENTRADA`. Espera ~8 minutos (3 de margen para detectar que has terminado de subir + hasta 5 del trigger) y recarga el visor.

---

## 4. Uso diario

- **Una receta = sus fotos subidas juntas.** Arrastra las 2-3 fotos a la vez. El sistema agrupa lo subido seguido y espera
  3 minutos sin novedades antes de procesar. Si subes dos recetas distintas seguidas, Gemini intenta separarlas, pero es más fiable dejar
  unos 5 minutos entre una y otra. Máximo 6 fotos por lote.
- **No crees subcarpetas** dentro de `ENTRADA`: se ignoran.
- **`Errores`:** fotos que no eran una receta, ilegibles o que fallaron 3 veces. El motivo está en la descripción del archivo
  (clic derecho → *Ver detalles*). Arrástrala de vuelta a `ENTRADA` para reintentar.
- **`Duplicadas`:** la misma foto subida dos veces (se detecta por contenido). No gasta petición.
- **Por revisar:** pestaña del visor. Abre la receta, corrige (✎ Editar) y pulsa *Marcar como revisada*.
- **Papelera:** «Mover a la papelera» la quita del visor pero sigue en el Sheet (`estado = Papelera`).
- Si algo no aparece: ejecuta **`diagnostico`** (resumen del estado) o mira la hoja **Registro** del Sheet.

---

## 5. Ajustes opcionales (Propiedades del script)

| Propiedad | Defecto | Para qué |
|---|---|---|
| `MODELO_GEMINI` | `gemini-flash-latest` | modelo a usar (mira `listarModelos`) |
| `LIMITE_DIARIO` | 15 | peticiones a Gemini al día |
| `UMBRAL_CONFIANZA` | 0.75 | por debajo, la receta queda «Por revisar» |
| `ESPERA_MIN` | 3 | minutos sin subidas nuevas antes de procesar |
| `HUECO_LOTE_MIN` | 5 | separación entre subidas para considerarlas recetas distintas |
| `MAX_FOTOS_LOTE` | 6 | fotos máximas por petición |
| `MAX_MB_LOTE` | 30 | peso máximo por lote |

---

## 6. Qué está probado y qué NO

**Probado aquí** (`node --test tests/*.test.js` → 47 pruebas; `node tests/ui_smoke.js` → recorrido completo en Chromium):
agrupación de fotos, validación de lo que devuelve la IA, categorías, duplicados, reintentos, cuota diaria y por minuto,
errores de clave/modelo, recuperación tras fallos a medias, edición, categorías, búsquedas básica y avanzada, escalado de raciones,
tema oscuro, móvil e impresión. Todo contra **servicios de Google simulados**.

**NO verificado contra Google de verdad** (no tengo acceso a vuestra cuenta ni a la clave; compruébalo en el paso 9 y avísame):
- Que el modelo por defecto exista para tu clave y que acepte el esquema de respuesta tal cual (`probarGemini` lo comprueba).
- La **calidad de lectura** con vuestras fotos reales, sobre todo letra manuscrita.
- Que las **miniaturas** (`drive.google.com/thumbnail`) se vean dentro de la Web App. Si salen en blanco, dímelo: hay alternativa
  (servir las imágenes desde el script).
- El comportamiento exacto de «Ejecutar como el usuario que accede» con cuentas personales de Gmail (permisos y primera autorización).
- El tiempo de respuesta de Gemini con 4-6 fotos pesadas dentro del límite de `UrlFetch` de Apps Script.

---

## 7. Estructura

| Archivo | Contenido |
|---|---|
| `Config.gs` | nombres, columnas, valores por defecto |
| `Logica.gs` | lógica pura: agrupar fotos, validar, categorías, ingredientes (probada fuera de Google) |
| `Gemini.gs` | prompt, esquema JSON, llamada a la API, cuota diaria |
| `Datos.gs` | lectura/escritura del Sheet |
| `Procesador.gs` | el trigger: ENTRADA → Gemini → Sheet |
| `Web.gs` | `doGet` y funciones `api_*` del visor |
| `Setup.gs` | `setup`, `instalarTrigger`, `listarModelos`, `probarGemini`, `diagnostico`, `compartir` |
| `Index.html` | el visor |
| `tests/` | pruebas y simuladores de Google |

**No insertes ni muevas columnas** de la hoja `Recetas`: el código las lee por posición (si lo haces, el visor te avisa).
