// ÚNICO sitio con selectores del DOM de Gemini. Si Google cambia la página, toca solo este archivo.
// Cada lista se prueba en orden: gana la primera que devuelva resultados.
(() => {
  const first = (list, root = document) => {
    for (const s of list) { try { const e = root.querySelector(s); if (e) return e; } catch {} }
    return null;
  };
  const all = (list, root = document) => {
    for (const s of list) { try { const e = [...root.querySelectorAll(s)]; if (e.length) return e; } catch {} }
    return [];
  };
  // Búsqueda por texto visible (respaldo para menús/diálogos, que no tienen clases estables).
  const byText = (list, re, root = document) => all(list, root).find(e => re.test(e.textContent || e.ariaLabel || ''));

  const S = {
    first, all, byText,
    onMissing: () => {}, // lo asigna content.js para avisar al usuario

    // Enlaces a chats de la barra lateral.
    chatLink: ['a[data-test-id="conversation"]', 'conversations-list a[href*="/app/"]', 'nav a[href*="/app/"]', 'a[href^="/app/"]'],
    // Botón de "más opciones" de cada chat (se busca subiendo desde el enlace).
    menuButton: ['button[data-test-id="actions-menu-button"]', 'button[data-testid$="-options"]', 'button[aria-label*="opciones" i]', 'button[aria-label*="options" i]', 'button[aria-label*="menu" i]', 'button[aria-label*="menú" i]', 'button[aria-haspopup="menu"]'],
    // Entradas del menú desplegable.
    menuItem: ['[role="menuitem"]', 'button.mat-mdc-menu-item', '.mat-mdc-menu-panel button'],
    deleteItem: ['[data-test-id="delete-button"]', '[data-testid="delete-chat-menu-item"]'],
    // Botones del diálogo de confirmación.
    dialogButton: ['mat-dialog-container button', '[role="dialog"] button', '[role="alertdialog"] button'],
    // Raíz de cualquier diálogo modal: si el botón de confirmar no se reconoce por texto, se pulsa el último que no sea «cancelar».
    dialogRoot: ['mat-dialog-container', '[role="alertdialog"]', '[role="dialog"]', '[aria-modal="true"]'],
    cancelText: /^\s*(?:\w+\s)?(cancelar|cancel|no|cerrar|close|volver|atrás)\b/i,
    confirmButton: ['[data-test-id="confirm-button"]', '[data-testid="delete-conversation-confirm-button"]'],
    // Texto de los botones "eliminar" (varios idiomas).
    deleteText: /^\s*(eliminar|borrar|delete|remove|supprimer|löschen|elimina|excluir)/i,

    // Contenedor de la barra lateral (donde se monta el botón; si no existe, queda flotante).
    sidebar: ['bard-sidenav', 'side-navigation-content', 'mat-sidenav', '[role="navigation"]'],

    // Clases con las que Gemini marca su tema (para elegir velo claro/oscuro).
    darkClass: 'dark-theme',
    lightClass: 'light-theme',

    // Superficies que se vuelven transparentes para que se vea el fondo propio.
    surfaces: ['body', 'main', '[role="main"]', 'bard-sidenav-container', 'bard-sidenav-content', 'bard-sidenav [class*="bottom"]', 'bard-sidenav [class*="footer"]', 'bard-sidenav [class*="container"]', 'chat-window', 'chat-window-content', '.chat-container', 'infinite-scroller', 'mat-sidenav-container', 'mat-sidenav-content'],
    // Paneles que conservan su separación (velo translúcido + línea) aunque haya fondo propio.
    panels: ['bard-sidenav', 'mat-sidenav'],
    // Chat abierto en la lista (se pinta translúcido y más oscuro que la barra).
    activeChat: ['a[data-test-id="conversation"].selected', 'a[data-test-id="conversation"][aria-current="page"]', 'conversations-list a[aria-current="page"]', 'nav a[aria-current="page"]'],
    // Variables CSS de Gemini que se pisan con el color de acento.
    accentVars: ['--gem-sys-color--primary', '--gem-sys-color--primary-container', '--gem-sys-color--on-primary-container', '--mdc-theme-primary'],
    // Variables de Gemini que se tiñen con el acento (translúcido): elemento seleccionado de la barra, selector de modelo, chips y menús.
    accentTintVars: ['--gem-sys-color--secondary-container', '--gem-sys-color--tertiary-container', '--gem-sys-color--surface-container-highest', '--mat-sys-secondary-container'],
  };

  // Detección de tema (claro/oscuro) y si la página tiene lista de chats con borrado múltiple.
  S.chats = true;
  S.composerBox = '.text-input-field';
  S.composer = ['rich-textarea', '.ql-editor[contenteditable="true"]']; // campo de escritura de Gemini: su contenedor redondeado se restilla como el de Claude (solo Gemini)
  S.autoClear = true; // Gemini también: páginas como /usage tienen un contenedor opaco que tapaba el fondo (se detecta por tamaño)
  S.siteName = 'Gemini';
  S.dockRight = 18; // distancia (px) de los botones flotantes al borde derecho
  S.hideNoise = null; // {text: RegExp} -> oculta pie de página, cookies y redes sociales
  S.deleteDirect = []; // botón «eliminar» propio de cada elemento (sin menú ⋮)
  S.isDark = () => document.body.classList.contains(S.darkClass) ||
    (!document.body.classList.contains(S.lightClass) && matchMedia('(prefers-color-scheme: dark)').matches);

  // Resto de webs: solo personalización. Sin selectores propios: autoClear detecta por tamaño/posición los bloques opacos.
  const hsl = { accentHsl: true }; // claude.ai: sus variables de color son componentes HSL
  const darkAttr = () => { const h = document.documentElement, v = (h.dataset.mode || h.dataset.theme || '') + ' ' + h.className;
    return /\bdark\b/i.test(v) || (!/\blight\b/i.test(v) && (getComputedStyle(h).colorScheme.includes('dark') || matchMedia('(prefers-color-scheme: dark)').matches)); };
  const SITES = {
    'claude.ai': { siteName: 'Claude', panels: ['nav.dframe-sidebar-body'], activeChat: ['nav a[aria-current="page"]', 'nav a[data-active="true"]'],
      accentVars: ['--accent-brand', '--accent-main-000', '--accent-main-100', '--accent-main-200'], ...hsl },
    'notebook.google.com': { siteName: 'Notebook LM', chats: true, cards: true, chatLink: ['a[href*="/notebook/"]'] },
    'antigravity.google.com': { siteName: 'Antigravity' },
    'chatgpt.com': { siteName: 'ChatGPT', chats: true, chatLink: ['nav a[href^="/c/"]', 'a[href^="/c/"]'] },
    'flow.google.com': { siteName: 'Flow', dockRight: 133, // para no tapar los botones del cuadro de texto de Flow
      panels: ['mat-sidenav.project-sidenav'], // barra lateral de proyecto (detectada con el diagnóstico)
      hideNoise: { text: /cookies?|privacidad|privacy|ayuda|help|t[eé]rminos|terms/i, leaf: /puede cometer errores|can make mistakes|may make mistakes/i }, chats: true, cards: true, chatLink: ['a[href*="/project/"]'], deleteDirect: ['button[aria-label*="Eliminar proyecto" i]', 'button[aria-label*="Delete project" i]'] },
    'labs.google': { siteName: 'Flow' },
  };
  if (SITES[location.hostname]) Object.assign(S, {
    chats: false, cards: false, autoClear: true, isDark: darkAttr,
    composer: null, composerBox: null, surfaces: ['body', '#root', '#__next', 'main'], panels: [], activeChat: [], accentVars: [], accentTintVars: [],
  }, SITES[location.hostname]);

  // Atajo con aviso claro cuando un selector no encuentra nada.
  S.need = (name, el) => { if (!el || (Array.isArray(el) && !el.length)) S.onMissing(name); return el; };
  window.GSEL = S;
})();
