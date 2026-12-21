(() => {
  const S = window.GSEL;
  const P = 'gsx-';
  const KEY = 'gsx';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = P + cls; if (html != null) e.innerHTML = html; return e; };

  // ---------- avisos ----------
  const warned = new Set();
  let toastBox;
  function toast(msg, ms = 7000) {
    if (!toastBox) { toastBox = el('div', 'toasts'); document.body.append(toastBox); }
    const t = el('div', 'toast'); t.textContent = msg; toastBox.append(t);
    setTimeout(() => t.remove(), ms);
  }
  S.onMissing = name => {
    if (warned.has(name)) return;
    warned.add(name);
    toast(`IA Tools: no encuentro el selector "${name}". Google habrá cambiado la página; actualiza selectors.js (ver README).`);
    console.info('[IA Tools] selector sin resultados:', name);
  };

  // ---------- utilidades de chats ----------
  const chatId = a => new URL(a.href, location.origin).pathname;
  const links = () => S.all(S.chatLink);
  const linkById = id => links().find(a => chatId(a) === id);

  // Sube desde el enlace hasta encontrar un contenedor que tenga el botón de menú y un solo chat.
  function rowButton(a, list) {
    const ls = links();
    for (let n = a, i = 0; n && i < 5; n = n.parentElement, i++) {
      const b = S.first(list, n);
      if (b) return [...n.querySelectorAll('a')].filter(x => ls.includes(x)).length <= 1 ? b : null;
    }
    return null;
  }
  async function waitFor(fn, ms = 4000) {
    for (let t = 0; t < ms; t += 100) { const v = fn(); if (v) return v; await sleep(100); }
    return null;
  }
  const escape = () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));

  const findDelete = () => S.first(S.deleteItem) || S.byText(S.menuItem, S.deleteText);
  const lastDialogButton = () => {
    const root = S.first(S.dialogRoot);
    const bs = root ? [...root.querySelectorAll('button')].filter(b => b.offsetParent && !S.cancelText.test(b.textContent)) : [];
    return bs[bs.length - 1];
  };
  const findConfirm = () => S.first(S.confirmButton) || S.byText(S.dialogButton, S.deleteText) || lastDialogButton();

  async function deleteChat(id) {
    const a = linkById(id);
    if (!a) throw new Error('chat no encontrado en la lista');
    a.scrollIntoView({ block: 'center' });
    ['mouseover', 'mouseenter'].forEach(t => a.dispatchEvent(new MouseEvent(t, { bubbles: true })));
    const direct = S.deleteDirect.length && rowButton(a, S.deleteDirect); // webs con botón «eliminar» propio en cada tarjeta (Flow)
    if (direct) direct.click();
    else {
      const btn = rowButton(a, S.menuButton);
      if (!btn) { S.onMissing('menuButton'); throw new Error('no hay botón de menú'); }
      btn.click();
      const del = await waitFor(findDelete);
      if (!del) { S.onMissing('deleteItem'); escape(); throw new Error('no aparece "Eliminar" en el menú'); }
      del.click();
    }
    const ok = await waitFor(() => findConfirm() || (direct && !linkById(id)));
    if (direct && !linkById(id)) return; // borrado sin diálogo de confirmación
    if (!ok) { S.onMissing('confirmButton'); escape(); throw new Error('no aparece el diálogo de confirmación'); }
    ok.click();
    if (!(await waitFor(() => !linkById(id), 5000))) throw new Error('el chat sigue en la lista tras confirmar');
  }

  // ---------- modo selección ----------
  const selected = new Set();
  let selMode = false, busy = false;
  const dock = el('div', 'dock');
  const bSel = el('button', 'btn', '☑ Seleccionar');
  const bCfg = el('button', 'btn', '🎨');
  bCfg.title = 'Personalizar';
  const bar = el('div', 'bar');
  const count = el('span', 'count', '0');
  const bAll = el('button', 'btn', 'Todos');
  const bNone = el('button', 'btn', 'Ninguno');
  const bDel = el('button', 'btn gsx-danger', 'Borrar seleccionados');
  bar.append(count, bAll, bNone, bDel);
  dock.append(bSel, bCfg, bar);

  function mountDock() {
    // Siempre flotante: montarlo dentro de la barra lateral de Gemini descuadraba su layout.
    dock.classList.add(P + 'floating');
    if (dock.parentElement !== document.body) document.body.append(dock);
    if (typeof bg !== 'undefined' && !bg.isConnected) document.body.prepend(bg, dim); // algunas SPA vacían el <body> al hidratar
  }

  function decorate() {
    mountDock();
    bSel.hidden = !S.chats;
    if (!S.chats) { bar.hidden = true; return; }
    document.documentElement.classList.toggle(P + 'selmode', selMode);
    document.documentElement.classList.toggle(P + 'cards', !!S.cards);
    bar.hidden = !selMode;
    bSel.classList.toggle(P + 'on', selMode);
    if (!selMode) return;
    const ls = S.need('chatLink', links());
    for (const a of ls) {
      let cb = a.querySelector('.' + P + 'cb');
      if (!cb) { cb = el('span', 'cb'); a.prepend(cb); }
      const on = selected.has(chatId(a));
      cb.classList.toggle(P + 'checked', on);
      a.classList.toggle(P + 'sel', on);
    }
    count.textContent = selected.size;
  }

  function setSelMode(on) { selMode = on; if (!on) { selected.clear(); document.querySelectorAll('.' + P + 'cb').forEach(c => c.remove()); document.querySelectorAll('.' + P + 'sel').forEach(a => a.classList.remove(P + 'sel')); } decorate(); }
  bSel.onclick = () => !busy && setSelMode(!selMode);
  bAll.onclick = () => { links().forEach(a => selected.add(chatId(a))); decorate(); };
  bNone.onclick = () => { selected.clear(); decorate(); };

  // En modo selección, pulsar un chat lo marca en lugar de abrirlo.
  document.addEventListener('click', e => {
    if (!selMode || busy) return;
    const a = e.target.closest?.('a');
    if (!a || !links().includes(a)) return;
    e.preventDefault(); e.stopPropagation();
    const id = chatId(a);
    selected.has(id) ? selected.delete(id) : selected.add(id);
    decorate();
  }, true);

  bDel.onclick = async () => {
    if (busy || !selected.size) return;
    if (!confirm(`¿Borrar ${selected.size} chat(s)? Esta acción no se puede deshacer.`)) return;
    busy = true;
    const ids = [...selected], failed = [];
    let cancelled = false, done = 0;
    const ov = el('div', 'overlay');
    const box = el('div', 'modal', `<div class="gsx-title">Borrando chats…</div><div class="gsx-prog"><i></i></div><div class="gsx-msg"></div>`);
    const bCancel = el('button', 'btn', 'Cancelar');
    bCancel.onclick = () => { cancelled = true; bCancel.disabled = true; };
    box.append(bCancel); ov.append(box); document.body.append(ov);
    const fill = box.querySelector('.gsx-prog i'), msg = box.querySelector('.gsx-msg');

    for (const id of ids) {
      if (cancelled) break;
      msg.textContent = `${done + failed.length + 1} de ${ids.length}`;
      try { await deleteChat(id); done++; selected.delete(id); }
      catch (err) { failed.push({ id, why: err.message }); escape(); }
      fill.style.width = ((done + failed.length) / ids.length * 100) + '%';
      await sleep(500 + Math.random() * 300);
    }
    const skipped = ids.length - done - failed.length;
    box.querySelector('.gsx-title').textContent = cancelled ? 'Cancelado' : 'Terminado';
    msg.innerHTML = `Borrados: <b>${done}</b> · Fallidos: <b>${failed.length}</b>` + (skipped ? ` · Sin procesar: <b>${skipped}</b>` : '');
    if (failed.length) {
      const ul = el('ul', 'fails');
      failed.forEach(f => { const li = document.createElement('li'); li.textContent = `${f.id} — ${f.why}`; ul.append(li); });
      box.insertBefore(ul, bCancel);
    }
    bCancel.textContent = 'Cerrar'; bCancel.disabled = false; bCancel.onclick = () => { ov.remove(); busy = false; decorate(); };
  };

  // ---------- personalización ----------
  let cfg = {};
  const bg = el('div', 'bg'), dim = el('div', 'dim');
  bg.id = P + 'bg'; dim.id = P + 'dim';
  document.body.prepend(bg, dim);
  const sheet = new CSSStyleSheet(); // adoptedStyleSheets: no depende de la CSP de la página
  sheet.replaceSync(S.surfaces.map(s => `html.gsx-skin ${s}`).join(',') + '{background:transparent!important}');
  if (S.panels.length) sheet.insertRule(S.panels.map(p => `html.gsx-skin ${p}`).join(',') + '{background:rgba(var(--gsx-bar-rgb),var(--gsx-bar-a))!important;backdrop-filter:blur(12px);border-right:1px solid rgba(var(--gsx-line-rgb),var(--gsx-line,.16))!important;box-shadow:0 0 14px rgba(var(--gsx-line-rgb),calc(var(--gsx-line,.16)*.5))}');
  if (S.activeChat.length) sheet.insertRule(S.activeChat.map(a => `html.gsx-skin ${a}`).join(',') + '{background:var(--gsx-active-bg)!important;border-radius:20px}');
  const veil = 'background:rgba(var(--gsx-bar-rgb),var(--gsx-bar-a))!important;backdrop-filter:blur(12px);';
  const ln = 'rgba(var(--gsx-line-rgb),var(--gsx-line,.16))';
  sheet.insertRule('html.gsx-skin .gsx-clear{background:transparent!important}');
  sheet.insertRule(`html.gsx-skin .gsx-side{${veil}border-right:1px solid ${ln}!important;box-shadow:0 0 14px rgba(var(--gsx-line-rgb),calc(var(--gsx-line,.16)*.5))}`);
  sheet.insertRule(`html.gsx-skin .gsx-top{${veil}border-bottom:1px solid ${ln}!important}`);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

  // Detección genérica (claude.ai): bloques grandes, opacos y de esquinas rectas -> transparentes; los de borde izquierdo/superior pasan a "velo + línea".
  // Chrome devuelve el color computado como rgb(), rgba(), color(), oklch()…: se lee el alfa de cualquiera.
  const alphaOf = col => {
    if (!col || col === 'transparent') return 0;
    const slash = col.match(/\/\s*([\d.]+)(%?)\s*\)$/);
    if (slash) return slash[2] ? slash[1] / 100 : +slash[1];
    const rgba = col.match(/^rgba\(([^)]+)\)$/);
    return rgba ? +(rgba[1].split(',')[3] ?? 1) : 1;
  };
  const seen = new WeakSet();
  // Oculta (solo con CSS) pie de página, aviso de cookies y redes sociales en las webs que lo piden.
  const SOCIAL = 'a[href*="twitter.com"],a[href*="x.com/"],a[href*="youtube.com"],a[href*="discord"],a[href*="instagram.com"],a[href*="tiktok.com"],a[href*="facebook.com"]';
  function hideNoise() {
    if (!S.hideNoise) return;
    const noInput = n => !n.querySelector('input,textarea,[contenteditable="true"]');
    for (const n of document.querySelectorAll('footer,[class*="footer" i],[class*="cookie" i]')) {
      if (n.closest('.' + P + 'dock,.' + P + 'overlay') || n.classList.contains(P + 'hide') || !noInput(n)) continue;
      if (/cookie/i.test(n.className) || S.hideNoise.text.test(n.textContent) || n.querySelector(SOCIAL)) n.classList.add(P + 'hide');
    }
    if (S.hideNoise.leaf) for (const n of document.body.querySelectorAll('div,span,p,small')) // avisos sueltos de una línea
      if (!n.firstElementChild && n.textContent.length < 120 && S.hideNoise.leaf.test(n.textContent) && !n.closest('.' + P + 'dock,.' + P + 'overlay')) n.classList.add(P + 'hide');
    for (const a of document.querySelectorAll(SOCIAL)) { // iconos sociales fuera de un pie
      if (a.closest('.' + P + 'hide,.' + P + 'dock')) continue;
      const p = a.parentElement;
      (p && p.querySelectorAll(SOCIAL).length > 1 && noInput(p) ? p : a).classList.add(P + 'hide');
    }
  }
  // Diálogos, ajustes y menús flotantes: deben conservar su fondo opaco; si se vuelven transparentes se mezclan con la página de detrás.
  const MODAL = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[aria-modal="true"],dialog,mat-dialog-container,.cdk-overlay-pane,[data-radix-popper-content-wrapper]';
  function inOverlay(e) {
    if (e.closest(MODAL)) return true;
    for (let n = e; n && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if ((cs.position === 'fixed' || cs.position === 'absolute') && cs.zIndex !== 'auto' && +cs.zIndex >= 10) {
        const r = n.getBoundingClientRect(); // barras laterales/superiores pegadas al borde no cuentan (esas sí se aclaran); capas a pantalla completa (fondo de un modal) sí
        const side = r.left <= 12 && r.width < 450 && r.height > innerHeight * .5, top = r.top <= 12 && r.height < 90 && r.width > innerWidth * .5;
        if (!side && !top) return true;
      }
    }
    return false;
  }
  // Gemini: busca el contenedor redondeado del campo de escritura y le pone el aspecto del cuadro de Claude (velo translúcido, borde fino, esquinas redondas).
  function markComposer() {
    if (!S.composer) return;
    const skin = document.documentElement.classList.contains(P + 'skin');
    const input = S.first(S.composer);
    if (!input) return;
    const marked = input.closest('.' + P + 'composer');
    if (!skin) { marked?.classList.remove(P + 'composer'); return; }
    if (marked) return;
    const box = S.composerBox && input.closest(S.composerBox); // Gemini: el cuadro real es .text-input-field (comprobado en su HTML)
    if (box) { box.classList.add(P + 'composer'); return; }
    let best = null, bestRad = 0;
    for (let n = input.parentElement, i = 0; n && n !== document.body && i < 8; n = n.parentElement, i++) {
      const rad = parseFloat(getComputedStyle(n).borderTopLeftRadius) || 0, w = n.getBoundingClientRect().width;
      if (w > 300 && rad >= 14 && rad > bestRad && w < innerWidth) { best = n; bestRad = rad; }
      if (best && rad < bestRad) break; // ya salimos del cuadro redondeado
    }
    if (best) best.classList.add(P + 'composer');
  }
  let lastScan = 0, scanTimer = 0;
  function autoClear() {
    const wait = 700 - (Date.now() - lastScan);
    if (wait > 0) { // no descartar el aviso: reprogramar un último escaneo para que los cambios recientes no se pierdan
      if (!scanTimer) scanTimer = setTimeout(() => { scanTimer = 0; autoClear(); }, wait + 20);
      return;
    }
    lastScan = Date.now();
    try { hideNoise(); } catch (err) { console.info('[IA Tools] hideNoise', err); } // que un fallo aquí no detenga la detección de fondos
    try { markComposer(); } catch (err) { console.info('[IA Tools] composer', err); }
    if (!S.autoClear || !document.documentElement.classList.contains(P + 'skin')) return;
    for (const e of document.body.querySelectorAll('*')) {
      if (seen.has(e) || /^(IMG|VIDEO|CANVAS|SVG|PATH|SCRIPT|STYLE)$/i.test(e.tagName) || e.closest('.' + P + 'dock,.' + P + 'overlay,code-block,pre')) continue; // los bloques de código conservan su fondo
      const r = e.getBoundingClientRect();
      if (r.width < 100 || r.height < 24) continue; // sin marcar como visto: puede estar animándose o aún sin tamaño
      const cs = getComputedStyle(e);
      const huge = r.width * r.height > 0.5 * innerWidth * innerHeight;
      if (huge && /gradient\(/.test(cs.backgroundImage)) { e.classList.add(P + 'clear'); seen.add(e); continue; } // degradados de fondo a pantalla casi completa
      const big = r.width * r.height > 0.2 * innerWidth * innerHeight; // paneles grandes con esquinas redondeadas también se aclaran
      if (alphaOf(cs.backgroundColor) >= 0.5 && (big || (parseFloat(cs.borderTopLeftRadius) === 0 && parseFloat(cs.borderBottomRightRadius) === 0)) && inOverlay(e)) { seen.add(e); continue; }
      if (alphaOf(cs.backgroundColor) >= 0.5 && (big || (parseFloat(cs.borderTopLeftRadius) === 0 && parseFloat(cs.borderBottomRightRadius) === 0))) {
        e.classList.add(P + 'clear');
        const parentVeil = e.parentElement?.closest('.' + P + 'side,.' + P + 'top');
        if (!parentVeil && r.left <= 12 && r.width < 450 && r.height > innerHeight * .5) e.classList.add(P + 'side');
        else if (!parentVeil && r.top <= 12 && r.height < 90 && r.width > innerWidth * .5) e.classList.add(P + 'top');
        seen.add(e);
      }
    }
  }

  const isDark = () => S.isDark();
  const hexToHsl = hex => { // '#rrggbb' -> 'h s% l%' (formato de las variables de claude.ai)
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return `${Math.round(h * 60)} ${Math.round(sat * 100)}% ${Math.round(l * 100)}%`;
  };

  const hexToRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',');
  function apply() {
    const r = document.documentElement, st = r.style;
    const skin = !!(cfg.bgColor || cfg.image);
    r.classList.toggle(P + 'skin', skin);
    r.classList.toggle(P + 'dark', isDark());
    st.setProperty('--gsx-bg', cfg.bgColor || 'transparent');
    r.classList.toggle(P + 'hasbgc', !!cfg.bgColor);
    bg.style.backgroundImage = cfg.image ? `url("${cfg.image.replace(/"/g, '%22')}")` : 'none';
    st.setProperty('--gsx-blur', (cfg.blur || 0) + 'px');
    st.setProperty('--gsx-dim', skin ? (cfg.dim ?? (cfg.image ? 30 : 0)) / 100 : 0); // oscurecimiento también sin imagen (solo color de fondo)
    st.setProperty('--gsx-bright', 1 - parseFloat(st.getPropertyValue('--gsx-dim')));
    st.setProperty('--gsx-dim-rgb', isDark() ? '0,0,0' : '255,255,255'); // velo claro en modo claro para mantener legibilidad
    const dimIn = panel.querySelector('[data-k=dim]'); if (cfg.dim == null) dimIn.value = cfg.image ? 30 : 0;
    st.setProperty('--gsx-line', (cfg.line ?? 16) / 100); // intensidad de las líneas/separadores
    st.setProperty('--gsx-active', isDark() ? .5 : .15);
    st.setProperty('--gsx-dock-right', S.dockRight + 'px');
    st.setProperty('--gsx-fg', isDark() ? '255,255,255' : '0,0,0');
    st.setProperty('--gsx-bar-rgb', cfg.barColor ? hexToRgb(cfg.barColor) : isDark() ? '0,0,0' : '255,255,255'); // color de las barras (por defecto, velo negro/blanco)
    st.setProperty('--gsx-bar-a', (cfg.barA ?? 40) / 100);
    st.setProperty('--gsx-line-rgb', cfg.accent ? hexToRgb(cfg.accent) : isDark() ? '255,255,255' : '0,0,0'); // líneas de las barras con el color de acento
    st.setProperty('--gsx-active-bg', cfg.accent ? `rgba(${hexToRgb(cfg.accent)},.28)` : `rgba(0,0,0,${isDark() ? .5 : .15})`); // chat abierto
    const acc = cfg.accent;
    for (const v of ['--gsx-accent', ...S.accentVars]) acc ? st.setProperty(v, S.accentHsl && v !== '--gsx-accent' ? hexToHsl(acc) : acc) : st.removeProperty(v);
    for (const v of S.accentTintVars || []) acc ? st.setProperty(v, `color-mix(in srgb, ${acc} 32%, transparent)`) : st.removeProperty(v);
    r.classList.toggle(P + 'accent', !!acc);
  }
  const save = () => chrome.storage.local.set({ [KEY]: cfg });

  // Reduce la foto para no agotar el almacenamiento.
  function shrink(file) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 2200 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => rej(new Error('imagen no válida'));
      img.src = url;
    });
  }

  const panel = el('div', 'panel', `
    <h3>Personalizar ${S.siteName}</h3>
    <label>Color de acento <input type="color" data-k="accent" value="#8ab4f8"></label>
    <label>Color de fondo <input type="color" data-k="bgColor" value="#202124"></label>
    <label>Color de barras <input type="color" data-k="barColor" value="#000000"></label>
    <label>Opacidad barras <input type="range" min="0" max="95" data-k="barA" value="40"></label>
    <label>Imagen de fondo <input type="file" accept="image/*" data-file></label>
    <label>…o URL <input type="url" placeholder="https://…" data-url></label>
    <label>Desenfoque <input type="range" min="0" max="30" data-k="blur" value="0"></label>
    <label>Oscurecimiento <input type="range" min="0" max="90" data-k="dim" value="30"></label>
    <label>Líneas <input type="range" min="0" max="60" data-k="line" value="16"></label>
    <div class="gsx-row"><button class="gsx-btn" data-quitimg>Quitar imagen</button><button class="gsx-btn gsx-danger" data-reset>Restablecer</button></div>`);
  panel.hidden = true;
  dock.append(panel); // dentro del dock: el panel siempre queda encima de los botones, sin solaparse
  bCfg.onclick = () => { panel.hidden = !panel.hidden; };

  panel.addEventListener('input', e => {
    const k = e.target.dataset.k;
    if (!k) return;
    cfg[k] = e.target.type === 'range' ? +e.target.value : e.target.value;
    apply(); save();
  });
  panel.querySelector('[data-file]').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { cfg.image = await shrink(f); apply(); save(); } catch (err) { toast('No se pudo cargar la imagen: ' + err.message); }
  };
  panel.querySelector('[data-url]').onchange = e => {
    const u = e.target.value.trim();
    if (u && !/^https?:\/\//i.test(u)) return toast('La URL debe empezar por http:// o https://');
    cfg.image = u || undefined; apply(); save();
  };
  panel.querySelector('[data-quitimg]').onclick = () => { delete cfg.image; apply(); save(); };
  panel.querySelector('[data-reset]').onclick = () => {
    cfg = {}; apply(); chrome.storage.local.remove(KEY);
    panel.querySelectorAll('input').forEach(i => { if (i.type === 'range') i.value = { line: 16, barA: 40 }[i.dataset.k] ?? 0; else if (i.dataset.k) i.value = { accent: '#8ab4f8', barColor: '#000000' }[i.dataset.k] || '#202124'; else i.value = ''; });
  };

  // Diagnóstico oculto (Alt+Shift+D): lista los elementos pulsables grandes (tarjetas, filas) para localizar selectores.
  const diag = () => {
    const rows = [];
    for (const n of document.body.querySelectorAll('a[href],[role=button],[role=link],[role=listitem],[tabindex="0"],button')) {
      if (n.closest('.' + P + 'dock')) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 100 || r.height < 50) continue;
      rows.push({ area: r.width * r.height, t: `${n.tagName.toLowerCase()}.${[...n.classList].slice(0, 3).join('.').slice(0, 50)} | href=${(n.getAttribute('href') || '').slice(0, 50)} role=${n.getAttribute('role') || ''} testid=${n.dataset.testId || n.dataset.testid || ''} aria=${(n.getAttribute('aria-label') || '').slice(0, 30)} | ${[r.left, r.top, r.width, r.height].map(Math.round)} | menubtn=${!!S.first(S.menuButton, n)}` });
    }
    const ov = el('div', 'overlay'), box = el('div', 'modal'), pre = document.createElement('pre');
    pre.style.cssText = 'max-height:70vh;overflow:auto;font:11px/1.3 monospace;white-space:pre-wrap;margin:0 0 12px';
    // Botones alrededor del primer elemento de la lista (para localizar su menú ⋮).
    const ctx = [];
    const first = links()[0];
    for (let n = first, i = 0; n && i < 4; n = n.parentElement, i++) for (const b of n.querySelectorAll('button,[role=button]')) {
      const r = b.getBoundingClientRect();
      ctx.push(`NIVEL${i} ${b.tagName.toLowerCase()}.${[...b.classList].slice(0, 3).join('.').slice(0, 40)} aria=${(b.getAttribute('aria-label') || '').slice(0, 30)} txt=${(b.textContent || '').trim().slice(0, 20)} haspopup=${b.getAttribute('aria-haspopup') || ''} ${[r.left, r.top, r.width, r.height].map(Math.round)}`);
    }
    const bgs = [];
    for (const n of document.body.querySelectorAll('*')) {
      const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
      if (r.width < 100 || r.height < 100 || n.closest('.' + P + 'dock,.' + P + 'overlay')) continue;
      if (alphaOf(cs.backgroundColor) < 0.3 && cs.backgroundImage === 'none') continue;
      bgs.push({ area: r.width * r.height, t: `${n.tagName.toLowerCase()}.${[...n.classList].slice(0, 4).join('.').slice(0, 60)} | bg=${cs.backgroundColor}${cs.backgroundImage !== 'none' ? ' +img' : ''} | rad=${cs.borderTopLeftRadius} | ${[r.left, r.top, r.width, r.height].map(Math.round)} | ${n.className.toString().includes(P + 'clear') ? 'CLEAR' : 'sin-aclarar'}` });
    }
    ctx.push('--- fondos opacos grandes ---', ...bgs.sort((x, y) => y.area - x.area).slice(0, 12).map(b => b.t));
    pre.textContent = (ctx.length ? '--- botones junto al primer item ---\n' + [...new Set(ctx)].filter(l => l.startsWith('NIVEL')).slice(0, 10).concat(ctx.filter(l => !l.startsWith('NIVEL'))).join('\n') + '\n--- elementos grandes ---\n' : '') + rows.sort((x, y) => y.area - x.area).slice(0, 25).map(r => r.t).join('\n') || 'Sin elementos pulsables grandes';
    const close = el('button', 'btn', 'Cerrar'); close.onclick = () => ov.remove();
    box.style.width = 'min(1000px,95vw)'; box.append(pre, close); ov.append(box); document.body.append(ov);
  };
  // Dos formas de abrirlo: pulsar el título del panel, o Alt+Shift+D (en fase de captura, por si la página frena el evento).
  panel.querySelector('h3').onclick = diag;
  document.addEventListener('keydown', e => { if (e.altKey && e.shiftKey && e.code === 'KeyD') diag(); }, true);

  function syncPanel() {
    panel.querySelectorAll('[data-k]').forEach(i => { if (cfg[i.dataset.k] != null) i.value = cfg[i.dataset.k]; });
    if (cfg.image && /^https?:/.test(cfg.image)) panel.querySelector('[data-url]').value = cfg.image;
  }

  // ---------- arranque y observación (scroll infinito, SPA, cambio de tema) ----------
  let t;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { decorate(); apply(); autoClear(); }, 150); })
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });

  chrome.storage.local.get(KEY, r => { cfg = r[KEY] || {}; syncPanel(); apply(); autoClear(); [800, 2500].forEach(ms => setTimeout(autoClear, ms)); });
  decorate();
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-mode'] });
})();
