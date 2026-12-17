// mod.io Biblioteca: mejoras sobre la propia web de mod.io (content script, mundo aislado).
(function () {
  'use strict';
  if (window.__mxlLoaded) return;
  window.__mxlLoaded = true;

  const API = window.ModioAPI;
  const CARD_RE = /^\/g\/([^/]+)\/m\/([^/?#]+)$/;
  const UNSUB_GAP_MS = 1100;

  // ---------- utilidades ----------
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'style') el.style.cssText = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }
  const $ = (sel, root) => (root || document).querySelector(sel);
  function fmtSize(n) {
    if (!n) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(n >= 100 ? 0 : 1) : n) + ' ' + u[i];
  }
  function fmtDate(ts) {
    return ts ? new Date(ts * 1000).toLocaleDateString('es-ES') : '—';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // ---------- estado ----------
  const state = {
    subs: null,            // array normalizado
    subsPromise: null,
    subsError: null,
    games: {},             // id -> {name,name_id,icon}
    selection: new Set(),  // ids de mod
    unsubscribedAny: false,
    mode: 'table',
    modeLoaded: false,
    gameFilter: 'all',
    query: '',
    sort: 'name',
    lastClicked: null,
    visibleIds: [],
    busy: false,
  };
  const subKeyMap = new Map(); // "game/mod" -> sub
  let subById = new Map();

  function normalize(m) {
    const mm = /\/g\/([^/]+)\/m\/([^/?#]+)/.exec(m.profile_url || '');
    const gameNid = m.game_name_id || (mm && mm[1]) || '';
    const modNid = m.name_id || (mm && mm[2]) || '';
    return {
      id: m.id,
      game_id: m.game_id,
      name: m.name || modNid || ('Mod ' + m.id),
      gameNid, modNid,
      gameName: m.game_name || '',
      key: (gameNid + '/' + modNid).toLowerCase(),
      url: gameNid && modNid ? '/g/' + gameNid + '/m/' + modNid : (m.profile_url || '#'),
      thumb: (m.logo && (m.logo.thumb_320x180 || m.logo.thumb_640x360)) || '',
      size: (m.modfile && m.modfile.filesize) || 0,
      version: (m.modfile && m.modfile.version) || '',
      date: m.date_updated || 0,
    };
  }
  function reindex() {
    subKeyMap.clear();
    subById = new Map();
    for (const s of state.subs || []) { subKeyMap.set(s.key, s); subById.set(s.id, s); }
  }
  function loadSubs(force) {
    if (force) { state.subsPromise = null; state.subs = null; }
    if (state.subsPromise) return state.subsPromise;
    state.subsError = null;
    state.subsPromise = API.getSubscribed().then((list) => {
      state.subs = list.map(normalize);
      reindex();
      return state.subs;
    }).catch((e) => {
      state.subsError = e;
      state.subsPromise = null;
      throw e;
    });
    return state.subsPromise;
  }
  async function loadGames() {
    const ids = [...new Set((state.subs || []).map((s) => s.game_id))];
    const need = ids.filter((id) => !state.games[id]);
    if (!need.length) return;
    const res = await API.resolveGames(need);
    Object.assign(state.games, res);
    for (const s of state.subs) {
      const g = state.games[s.game_id];
      if (g && (!s.gameName || g.name)) s.gameName = g.name || s.gameName;
    }
  }

  // ---------- selección y barra inferior ----------
  let fab = null;
  function ensureFab() {
    if (fab && fab.isConnected) return fab;
    fab = h('div', { class: 'mxl-root mxl-fab', hidden: true },
      h('span', { class: 'mxl-fab-count' }),
      h('button', { class: 'mxl-btn', type: 'button', 'data-act': 'clear', text: 'Ninguno' }),
      h('button', { class: 'mxl-btn mxl-btn-danger', type: 'button', 'data-act': 'unsub' }));
    fab.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'clear') { state.selection.clear(); selectionChanged(); }
      else if (act.dataset.act === 'unsub') startUnsub([...state.selection].map((id) => subById.get(id)).filter(Boolean));
    });
    document.body.appendChild(fab);
    return fab;
  }
  function selectionChanged() {
    const n = state.selection.size;
    const f = ensureFab();
    const show = n > 0 && !state.busy && !(isLibrary() && state.mode === 'table');
    f.hidden = !show;
    $('.mxl-fab-count', f).textContent = plural(n, 'seleccionado', 'seleccionados');
    $('[data-act="unsub"]', f).textContent = 'Desuscribir (' + n + ')';
    updatePanelSelection();
    updateCardSelection();
  }

  // ---------- modales y desuscripción ----------
  function modal(content) {
    const overlay = h('div', { class: 'mxl-root mxl-overlay' }, h('div', { class: 'mxl-modal', role: 'dialog' }, content));
    document.body.appendChild(overlay);
    return overlay;
  }

  async function startUnsub(mods) {
    if (!mods.length || state.busy) return;
    const nGames = new Set(mods.map((m) => m.game_id)).size;
    const ok = await new Promise((resolve) => {
      const ov = modal([
        h('h3', { text: 'Desuscribir mods' }),
        h('p', { text: 'Vas a desuscribirte de ' + plural(mods.length, 'mod', 'mods') + ' de ' + plural(nGames, 'juego', 'juegos') + '.' }),
        h('p', { class: 'mxl-muted', text: 'Se hará de uno en uno para respetar los límites de mod.io.' }),
        h('div', { class: 'mxl-modal-actions' },
          h('button', { class: 'mxl-btn', type: 'button', text: 'Cancelar', onclick: () => { ov.remove(); resolve(false); } }),
          h('button', { class: 'mxl-btn mxl-btn-danger', type: 'button', 'data-act': 'confirm', text: 'Desuscribir (' + mods.length + ')', onclick: () => { ov.remove(); resolve(true); } })),
      ]);
    });
    if (!ok) return;

    state.busy = true;
    selectionChanged();
    const ctrl = new AbortController();
    const total = mods.length;
    const failures = [];
    let done = 0, okCount = 0, fatal = null;
    const bar = h('div', { class: 'mxl-progress-fill' });
    const label = h('p', { class: 'mxl-progress-label', text: '0/' + total });
    const note = h('p', { class: 'mxl-muted', text: '' });
    const cancelBtn = h('button', { class: 'mxl-btn', type: 'button', text: 'Cancelar', onclick: () => { ctrl.abort(); cancelBtn.disabled = true; note.textContent = 'Cancelando…'; } });
    const ov = modal([
      h('h3', { text: 'Desuscribiendo…' }),
      h('div', { class: 'mxl-progress' }, bar), label, note,
      h('div', { class: 'mxl-modal-actions' }, cancelBtn),
    ]);
    const update = () => { label.textContent = done + '/' + total; bar.style.width = (done / total * 100) + '%'; };

    for (const m of mods) {
      if (ctrl.signal.aborted) break;
      try {
        await API.unsubscribe(m.game_id, m.id, {
          signal: ctrl.signal,
          onWait: (s) => { note.textContent = 'Límite de mod.io alcanzado: esperando ' + s + ' s…'; },
        });
        note.textContent = '';
        okCount++;
        removeSub(m.id);
        state.unsubscribedAny = true;
        renderPanel();
        cleanCards();
      } catch (e) {
        if (e.name === 'AbortError') break;
        failures.push({ mod: m, msg: e.message });
        if (e.status === 401) { fatal = e.message; break; }
      }
      done++;
      update();
      try { await sleepAbortable(UNSUB_GAP_MS, ctrl.signal); } catch (e) { break; }
    }
    ov.remove();
    state.busy = false;
    selectionChanged();
    const cancelled = ctrl.signal.aborted;
    const items = failures.slice(0, 20).map((f) => h('li', { text: f.mod.name + ': ' + f.msg }));
    const o2 = modal([
      h('h3', { text: cancelled ? 'Cancelado' : (fatal || failures.length ? 'Terminado con avisos' : 'Hecho') }),
      h('p', { text: 'Desuscritos: ' + okCount + ' de ' + total + '.' }),
      fatal ? h('p', { class: 'mxl-error', text: fatal }) : null,
      failures.length ? h('p', { class: 'mxl-error', text: 'Fallos: ' + failures.length }) : null,
      items.length ? h('ul', { class: 'mxl-fail-list' }, items) : null,
      h('div', { class: 'mxl-modal-actions' }, h('button', { class: 'mxl-btn mxl-btn-primary', type: 'button', text: 'Cerrar', onclick: () => o2.remove() })),
    ]);
  }
  function sleepAbortable(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Error('abort'));
      const t = setTimeout(resolve, ms);
      signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('abort')); }, { once: true });
    });
  }
  function removeSub(id) {
    if (!state.subs) return;
    state.subs = state.subs.filter((s) => s.id !== id);
    state.selection.delete(id);
    reindex();
  }

  // ---------- rutas ----------
  const isLibrary = () => /^\/library(\/|$)/.test(location.pathname);

  // ---------- biblioteca ----------
  let libBar = null, panel = null, notice = null, staleNote = null;
  let libEnteredAt = 0;
  let rowEls = new Map();
  let panelBuilt = false;
  let panelEls = {};

  // Localiza la tabla de suscritos (th "Name" y "Game") y el contenedor que
  // incluye "Unsubscribe all", la tabla y la paginación ("Unsubscribe selected").
  function findLibTable() {
    const byId = document.getElementById('subscribed-mods-table');
    const tables = byId ? [byId] : Array.from(document.querySelectorAll('table'));
    for (const t of tables) {
      const ths = Array.from(t.querySelectorAll('thead th')).map((x) => x.textContent.trim());
      if (byId || (ths.includes('Name') && ths.includes('Game'))) return t;
    }
    return null;
  }
  function libTarget() {
    const table = findLibTable();
    if (!table) return null;
    let c = table.parentElement;
    while (c && c.parentElement && c !== document.body && !/Unsubscribe selected/.test(c.textContent)) c = c.parentElement;
    if (!c || c === document.body || !c.parentNode) c = table;
    return { parent: c.parentNode, before: c, table: c };
  }

  function setMode(mode, persist) {
    state.mode = mode;
    if (persist) API.store.set('mxl-mode', mode);
    state.selection.clear();
    applyMode();
    selectionChanged();
  }
  function applyMode() {
    if (!libBar) return;
    const t = libTarget();
    const table = t && t.table;
    libBar.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('mxl-active', b.dataset.mode === state.mode));
    if (table) {
      if (state.mode === 'games') { table.style.display = 'none'; table.dataset.mxlHidden = '1'; }
      else if (table.dataset.mxlHidden) { table.style.display = ''; delete table.dataset.mxlHidden; }
    }
    if (panel) panel.hidden = state.mode !== 'games';
    if (staleNote) staleNote.hidden = !(state.mode === 'table' && state.unsubscribedAny);
    if (state.mode === 'games') ensurePanelData();
  }

  function ensureLibraryUI() {
    const token = API.getToken();
    if (!token) {
      removeLibraryUI(true);
      if (!notice || !notice.isConnected) {
        const parent = $('main') || document.getElementById('app');
        if (parent) {
          notice = h('div', { class: 'mxl-root mxl-notice', text: 'Inicia sesión en mod.io' });
          parent.insertBefore(notice, parent.firstChild);
        }
      }
      return;
    }
    if (notice) { notice.remove(); notice = null; }
    const t = libTarget();
    if (!t) { if (libBar) removeLibraryUI(true); return; }
    if (!libBar) buildLibraryUI();
    // (re)colocar si Vue ha sustituido nodos
    if (libBar.parentNode !== t.parent || panel.nextSibling !== t.table) {
      t.parent.insertBefore(libBar, t.before);
      t.parent.insertBefore(staleNote, t.before);
      t.parent.insertBefore(panel, t.before);
    }
    applyMode();
  }

  function buildLibraryUI() {
    libBar = h('div', { class: 'mxl-root mxl-libbar' },
      h('span', { class: 'mxl-libbar-title', text: 'Vista de suscritos' }),
      h('div', { class: 'mxl-toggle' },
        h('button', { type: 'button', 'data-mode': 'table', text: 'Tabla de mod.io', onclick: () => setMode('table', true) }),
        h('button', { type: 'button', 'data-mode': 'games', text: 'Por juegos', onclick: () => setMode('games', true) })));
    staleNote = h('div', { class: 'mxl-root mxl-notice', hidden: true, text: 'Recarga la página para ver los cambios' });
    panel = h('div', { class: 'mxl-root mxl-panel', hidden: true });
    panelBuilt = false;
  }
  function removeLibraryUI(keepState) {
    for (const el of [libBar, staleNote, panel]) if (el) el.remove();
    libBar = staleNote = panel = null;
    panelBuilt = false;
    rowEls = new Map();
    document.querySelectorAll('[data-mxl-hidden]').forEach((el) => { el.style.display = ''; delete el.dataset.mxlHidden; });
    if (!keepState && notice) { notice.remove(); notice = null; }
  }

  let panelLoading = false;
  async function ensurePanelData() {
    if (!panel || panelLoading) return;
    if (!panelBuilt) buildPanel();
    if (panelEls.ready) return;
    panelLoading = true;
    setPanelStatus('Cargando tus mods suscritos…');
    try {
      await loadSubs();
      setPanelStatus('Cargando juegos…');
      await loadGames();
      setPanelStatus('');
      panelEls.ready = true;
      renderPanel();
    } catch (e) {
      setPanelStatus(e.message || 'No se pudieron cargar los suscritos.', true);
    } finally { panelLoading = false; }
  }
  function setPanelStatus(msg, isErr) {
    if (!panelEls.status) return;
    panelEls.status.textContent = msg;
    panelEls.status.classList.toggle('mxl-error', !!isErr);
    panelEls.status.hidden = !msg;
  }

  function buildPanel() {
    panel.textContent = '';
    panelEls = {};
    panelEls.side = h('div', { class: 'mxl-side' });
    panelEls.search = h('input', { class: 'mxl-input', type: 'search', placeholder: 'Buscar mods…', oninput: (e) => { state.query = e.target.value; renderList(); } });
    panelEls.sort = h('select', { class: 'mxl-input', onchange: (e) => { state.sort = e.target.value; renderList(); } },
      h('option', { value: 'name', text: 'Orden: nombre' }),
      h('option', { value: 'updated', text: 'Orden: actualizado' }),
      h('option', { value: 'size', text: 'Orden: tamaño' }));
    panelEls.sort.value = state.sort;
    panelEls.count = h('span', { class: 'mxl-muted' });
    panelEls.list = h('div', { class: 'mxl-list' });
    panelEls.status = h('div', { class: 'mxl-status', hidden: true });
    panelEls.list.addEventListener('click', onListClick);
    panel.append(
      panelEls.side,
      h('div', { class: 'mxl-main' },
        h('div', { class: 'mxl-toolbar' }, panelEls.search, panelEls.sort,
          h('button', { class: 'mxl-btn', type: 'button', 'data-act': 'all', text: 'Seleccionar visibles', onclick: () => { state.visibleIds.forEach((id) => state.selection.add(id)); selectionChanged(); } }),
          h('button', { class: 'mxl-btn', type: 'button', 'data-act': 'none', text: 'Ninguno', onclick: () => { state.selection.clear(); selectionChanged(); } }),
          h('button', { class: 'mxl-btn', type: 'button', 'data-act': 'reload', text: 'Recargar', onclick: reloadAll }),
          panelEls.count),
        panelEls.status, panelEls.list));
    panelBuilt = true;
  }
  async function reloadAll() {
    state.selection.clear();
    state.subs = null; state.subsPromise = null;
    panelEls.ready = false;
    if (panelEls.list) panelEls.list.textContent = '';
    await ensurePanelData();
  }

  function renderPanel() {
    if (!panelBuilt) return;
    renderSide();
    renderList();
  }
  function gameOf(s) { return state.games[s.game_id] || { name: s.gameName || ('Juego ' + s.game_id), icon: '' }; }
  function renderSide() {
    const subs = state.subs || [];
    const counts = new Map();
    for (const s of subs) counts.set(s.game_id, (counts.get(s.game_id) || 0) + 1);
    if (state.gameFilter !== 'all' && !counts.has(state.gameFilter)) state.gameFilter = 'all';
    const ids = [...counts.keys()].sort((a, b) => gameOf({ game_id: a }).name.localeCompare(gameOf({ game_id: b }).name, 'es'));
    const item = (id, name, icon, n) => h('button', {
      type: 'button',
      class: 'mxl-game' + (state.gameFilter === id ? ' mxl-active' : ''),
      'data-game': String(id),
      onclick: () => { state.gameFilter = id; renderSide(); renderList(); },
    }, icon ? h('img', { src: icon, alt: '', loading: 'lazy' }) : h('span', { class: 'mxl-icon-ph' }),
      h('span', { class: 'mxl-game-name', text: name }), h('span', { class: 'mxl-game-count', text: String(n) }));
    panelEls.side.textContent = '';
    panelEls.side.appendChild(item('all', 'Todos', '', subs.length));
    for (const id of ids) {
      const g = state.games[id] || { name: 'Juego ' + id, icon: '' };
      panelEls.side.appendChild(item(id, g.name, g.icon, counts.get(id)));
    }
  }
  function visibleSubs() {
    const q = state.query.trim().toLowerCase();
    let list = (state.subs || []).filter((s) =>
      (state.gameFilter === 'all' || s.game_id === state.gameFilter) &&
      (!q || s.name.toLowerCase().includes(q) || gameOf(s).name.toLowerCase().includes(q)));
    const cmp = {
      name: (a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }),
      updated: (a, b) => b.date - a.date,
      size: (a, b) => b.size - a.size,
    }[state.sort];
    return list.sort(cmp);
  }
  function renderList() {
    if (!panelBuilt) return;
    const list = visibleSubs();
    state.visibleIds = list.map((s) => s.id);
    rowEls = new Map();
    const frag = document.createDocumentFragment();
    for (const s of list) {
      const cb = h('input', { type: 'checkbox', class: 'mxl-cb', tabindex: '-1' });
      const row = h('div', { class: 'mxl-row', 'data-id': String(s.id) },
        cb,
        s.thumb ? h('img', { class: 'mxl-thumb', src: s.thumb, alt: '', loading: 'lazy' }) : h('span', { class: 'mxl-thumb' }),
        h('div', { class: 'mxl-row-main' },
          h('a', { class: 'mxl-link', href: s.url, text: s.name }),
          h('span', { class: 'mxl-muted', text: gameOf(s).name })),
        h('span', { class: 'mxl-cell', text: fmtSize(s.size) }),
        h('span', { class: 'mxl-cell', text: s.version || '—' }),
        h('span', { class: 'mxl-cell', text: fmtDate(s.date) }));
      rowEls.set(s.id, { row, cb });
      frag.appendChild(row);
    }
    panelEls.list.textContent = '';
    if (!list.length && state.subs) panelEls.list.appendChild(h('div', { class: 'mxl-empty', text: 'No hay mods que mostrar.' }));
    panelEls.list.appendChild(frag);
    panelEls.count.textContent = plural(list.length, 'mod', 'mods');
    updatePanelSelection();
  }
  function updatePanelSelection() {
    for (const [id, { row, cb }] of rowEls) {
      const sel = state.selection.has(id);
      cb.checked = sel;
      row.classList.toggle('mxl-selected', sel);
    }
  }
  function onListClick(e) {
    if (e.target.closest('a')) return;
    const row = e.target.closest('.mxl-row');
    if (!row) return;
    e.preventDefault();
    const id = Number(row.dataset.id);
    const ids = state.visibleIds;
    if (e.shiftKey && state.lastClicked != null && ids.includes(state.lastClicked)) {
      const a = ids.indexOf(state.lastClicked), b = ids.indexOf(id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      const on = !state.selection.has(id);
      for (let i = lo; i <= hi; i++) on ? state.selection.add(ids[i]) : state.selection.delete(ids[i]);
    } else {
      state.selection.has(id) ? state.selection.delete(id) : state.selection.add(id);
    }
    state.lastClicked = id;
    selectionChanged();
  }

  // ---------- tarjetas en listas de mods ----------
  function cardMatch(a) {
    let p = a.getAttribute('href') || '';
    if (p.startsWith('https://mod.io')) p = p.slice('https://mod.io'.length);
    return CARD_RE.exec(p);
  }
  function cardContainer(a) { return a.closest('.tw-group') || a.parentElement; }
  function enhanceCards() {
    if (!API.getToken()) return;
    const found = [];
    for (const a of document.querySelectorAll('a[href^="/g/"], a[href^="https://mod.io/g/"]')) {
      if (a.closest('.mxl-root') || a.closest('table')) continue;
      const m = cardMatch(a);
      if (!m) continue;
      const c = cardContainer(a);
      if (!c || found.some((f) => f.c === c)) continue;
      found.push({ c, key: (m[1] + '/' + m[2]).toLowerCase() });
    }
    if (!found.length) return;
    if (!state.subs) {
      if (!state.subsPromise && !state.subsError) loadSubs().then(tick, () => {});
      return;
    }
    for (const { c, key } of found) {
      const sub = subKeyMap.get(key);
      const have = c.dataset.mxlKey;
      if (!sub) { if (have) stripCard(c); continue; }
      if (have === key && c.querySelector(':scope > .mxl-cardcb')) continue;
      stripCard(c);
      c.dataset.mxlKey = key;
      c.classList.add('mxl-card');
      const cb = h('input', { type: 'checkbox', class: 'mxl-root mxl-cardcb', title: 'Seleccionar para desuscribir' });
      cb.checked = state.selection.has(sub.id);
      cb.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        state.selection.has(sub.id) ? state.selection.delete(sub.id) : state.selection.add(sub.id);
        selectionChanged();
      });
      c.append(cb, h('span', { class: 'mxl-root mxl-badge', text: '✓ Suscrito' }));
    }
  }
  function stripCard(c) {
    c.querySelectorAll(':scope > .mxl-cardcb, :scope > .mxl-badge').forEach((n) => n.remove());
    delete c.dataset.mxlKey;
    c.classList.remove('mxl-card');
  }
  function cleanCards() {
    document.querySelectorAll('[data-mxl-key]').forEach((c) => { if (!subKeyMap.has(c.dataset.mxlKey)) stripCard(c); });
  }
  function updateCardSelection() {
    document.querySelectorAll('[data-mxl-key]').forEach((c) => {
      const sub = subKeyMap.get(c.dataset.mxlKey);
      const cb = c.querySelector(':scope > .mxl-cardcb');
      if (sub && cb) cb.checked = state.selection.has(sub.id);
    });
  }

  // ---------- bucle principal ----------
  let lastPath = null;
  async function tick() {
    if (!API.getToken() && !isLibrary()) return;
    if (location.pathname !== lastPath) {
      const wasLib = lastPath != null && /^\/library(\/|$)/.test(lastPath);
      lastPath = location.pathname;
      state.selection.clear();
      if (isLibrary()) libEnteredAt = Date.now();
      else if (wasLib || libBar) removeLibraryUI();
      if (fab) selectionChanged();
    }
    if (isLibrary()) {
      if (!state.modeLoaded) {
        state.modeLoaded = true;
        state.mode = await API.store.get('mxl-mode', 'table');
      }
      ensureLibraryUI();
    } else if (notice) { notice.remove(); notice = null; }
    enhanceCards();
  }
  let timer = null;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { tick().catch(() => {}); }, 150);
  }
  new MutationObserver((muts) => {
    // Ignorar cambios provocados solo por nuestra propia UI
    for (const m of muts) {
      const t = m.target;
      if (t.nodeType === 1 && t.closest && t.closest('.mxl-root') && !m.addedNodes.length) continue;
      return schedule();
    }
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('popstate', schedule);
  window.addEventListener('message', (e) => { if (e.source === window && e.data && e.data.source === 'modio-ext') schedule(); });
  tick().catch(() => {});
  // por si el router navega sin tocar el DOM de inmediato
  setInterval(() => { if (location.pathname !== lastPath) schedule(); }, 500);
})();
