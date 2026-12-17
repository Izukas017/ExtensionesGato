# mod.io Biblioteca

Extensión (Manifest V3, Chrome y Firefox 128+) que mejora la propia web de [mod.io](https://mod.io). No abre pestañas ni ventanas: actúa sobre las páginas de mod.io con content scripts. JS vanilla, sin dependencias ni build.

## Qué hace

- **/library, pestaña Subscriptions**: añade un conmutador "Tabla de mod.io | Por juegos". En "Por juegos" ves tus suscritos agrupados por juego (icono, nombre y contador), con buscador, orden (nombre, actualizado, tamaño), selección por clic o rango con Mayús+clic, "Seleccionar visibles", "Ninguno" y "Recargar". La elección se recuerda.
- **Listas de mods** (por ejemplo `/g/<juego>/m`): las tarjetas de mods a los que estás suscrito muestran la insignia "✓ Suscrito" y un checkbox para seleccionarlas sin abrirlas.
- **Desuscripción en lote** desde ambos sitios: barra flotante "Desuscribir (N)", confirmación, progreso X/N, cancelación y resumen de fallos. Se hace de uno en uno (1,1 s entre peticiones) y respeta el límite de la API (429 / `retry-after`).
- Si no hay sesión iniciada, en /library solo aparece el aviso "Inicia sesión en mod.io".

## Instalación

Chrome / Edge: `chrome://extensions` → modo desarrollador → "Cargar descomprimida" → carpeta `modio-library`.

Firefox: `about:debugging` → Este Firefox → "Cargar complemento temporal" → `manifest.json`.

## Cómo obtiene el token

Usa la sesión de la propia web: lee `access-token` de `localStorage`/`sessionStorage` (JSON con comillas incluido). Como plan B, `page-hook.js` (mundo MAIN) captura la cabecera `Authorization` de las peticiones de la web a `/v1` y se la pasa al content script. Nada sale de mod.io.

## Privacidad

Permisos: `storage` y `https://mod.io/*`. Solo se guardan localmente la preferencia de vista y una caché de 7 días con nombre/icono de tus juegos.

## Pruebas

`node test/smoke.mjs` (Playwright con Chromium). Carga la extensión real, mockea la API y comprueba /library (fixture del DOM guardado, variable `LIBRARY_FIXTURE`) y `/g/baldursgate3/m` en la web real.
