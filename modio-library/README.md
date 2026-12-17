# mod.io Biblioteca

Extensión de navegador (Manifest V3) que muestra tus mods suscritos de [mod.io](https://mod.io) agrupados por juego y te permite desuscribirte de varios a la vez.

- Sidebar con tus juegos (icono y número de mods), buscador, ordenación y tarjetas con miniatura, tamaño, versión y fecha.
- Selección por clic, checkbox o rango con Mayús+clic; la selección se mantiene al cambiar de juego o buscar.
- Desuscripción en lote con confirmación, barra de progreso, cancelación y resumen de errores. Respeta los límites de la API (429 / `retry-after`).

## Cargarla

1. Abre `chrome://extensions` (o `edge://extensions`).
2. Activa el **modo desarrollador**.
3. Pulsa **Cargar descomprimida** y elige esta carpeta (`modio-library`).
4. Pulsa el icono de la extensión: se abre la biblioteca en una pestaña.

En Firefox: `about:debugging` → Este Firefox → Cargar complemento temporal → `manifest.json`.

## Obtener el token

1. Entra en <https://mod.io/me/access>.
2. En "OAuth 2 Management" crea un cliente (si no tienes) y genera un token con permisos **read + write**.
3. Pégalo en la pantalla de configuración de la extensión.

## Privacidad

El token se guarda solo en `chrome.storage.local` de tu navegador. La extensión únicamente se comunica con la API de mod.io (`api.mod.io` / `*.modapi.io`); no hay servidores intermedios ni analíticas.

## Pruebas

`node test/smoke.mjs` (necesita Playwright con Chromium) ejecuta un test de humo con la API simulada.
