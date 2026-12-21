# IA Tools (Vivaldi / Chrome, Manifest V3)

Extensión sin build que actúa sobre el DOM de https://gemini.google.com:
- **Selección múltiple y borrado de chats**: botón «☑ Seleccionar» → casillas, Todos / Ninguno, contador, «Borrar seleccionados» (con confirmación, barra de progreso, cancelar y resumen de fallos).
- **Personalización**: botón 🎨 → color de acento y de fondo, imagen (archivo o URL), desenfoque y oscurecimiento, restablecer. Se guarda en `chrome.storage.local`.

**Notebook, ChatGPT y Flow**: también tienen selección y borrado múltiple. **claude.ai y Antigravity**: solo personalización (🎨). Los ajustes se comparten con Gemini. Se detectan solos los bloques opacos (`autoClear`); si alguno falla, añade su selector a `SITES` en `selectors.js`.

## Cargarla
1. Abre `vivaldi://extensions` (o `chrome://extensions`).
2. Activa **Modo desarrollador**.
3. **Cargar descomprimida** → elige esta carpeta.
4. Recarga gemini.google.com.

## Notas
- «Todos» marca solo los chats ya cargados; haz scroll en la lista para cargar más y vuelve a pulsarlo.
- Los botones (☑ y 🎨) son flotantes, abajo a la derecha.
- Borrar es irreversible. Prueba primero con 1–2 chats.

## Si algo se rompe
Todo el DOM de Gemini está en **`selectors.js`**. La extensión muestra un aviso rojo («no encuentro el selector "X"») y lo escribe en la consola (F12).

| Aviso | Qué tocar |
|---|---|
| `chatLink` | enlaces de la lista de chats (casillas no aparecen) |
| `menuButton` | botón «⋮» de cada chat |
| `deleteItem` / `menuItem` + `deleteText` | opción «Eliminar» del menú |
| `confirmButton` / `dialogButton` | botón de confirmar del diálogo |
| `surfaces` | si el fondo no se ve: añade los elementos que lo tapan (inspecciona y busca el que tenga fondo opaco) |
| `accentVars` | variables CSS de Gemini que cambian con el acento |

Cada lista se prueba en orden; añade el selector nuevo (mejor `aria-label`, `role` o `data-test-id` que clases ofuscadas) al principio.
