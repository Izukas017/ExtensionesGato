import { getSubscribed, getGame, unsubscribe, ApiError } from './api.js';

const DEFAULT_BASE = 'https://api.mod.io/v1';
const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;

const state = {
  config: { baseUrl: DEFAULT_BASE, token: '' },
  mods: [],            // todos los mods
  games: new Map(),    // id -> {id,name,icon}
  gameFilter: 'all',
  search: '',
  sort: 'name',
  selected: new Set(), // "gameId:modId"
  lastClicked: null,
  visible: [],
  busy: false,
};

const key = (m) => m.game_id + ':' + m.id;

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else e[k] = v;
  }
  for (const c of children) if (c) e.append(c);
  return e;
}

const fmtSize = (b) => {
  if (!b) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return b.toFixed(i > 1 ? 1 : 0) + ' ' + u[i];
};
const fmtDate = (s) => (s ? new Date(s * 1000).toLocaleDateString('es-ES') : '—');
const sizeOf = (m) => (m.modfile && m.modfile.filesize) || 0;

// ---------- Vistas ----------
function showSettings(msg = '', canGoBack = false) {
  $('app').classList.add('hidden');
  $('settings').classList.remove('hidden');
  $('settings-msg').textContent = msg;
  $('token').value = state.config.token;
  $('baseurl').value = state.config.baseUrl || DEFAULT_BASE;
  $('cancel-settings').classList.toggle('hidden', !canGoBack);
}
function showApp() {
  $('settings').classList.add('hidden');
  $('app').classList.remove('hidden');
}
function setStatus(text, isError = false) {
  const s = $('status');
  if (!text) { s.classList.add('hidden'); return; }
  s.textContent = text;
  s.classList.toggle('error', isError);
  s.classList.remove('hidden');
}

// ---------- Carga ----------
async function loadGames(ids, signal) {
  const cache = (await store.get('gamesCache')).gamesCache || {};
  const missing = [];
  for (const id of ids) {
    const c = cache[id];
    if (c && Date.now() - (c.cachedAt || 0) < 7 * 864e5) state.games.set(id, c);
    else missing.push(id);
  }
  const queue = [...missing];
  const worker = async () => {
    while (queue.length) {
      const id = queue.shift();
      try {
        const g = await getGame(state.config, id, { signal });
        const info = {
          id,
          name: g.name || 'Juego ' + id,
          icon: (g.icon && (g.icon.thumb_64x64 || g.icon.original)) || (g.logo && g.logo.thumb_320x180) || '',
          cachedAt: Date.now(),
        };
        cache[id] = info;
        state.games.set(id, info);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) throw e;
        state.games.set(id, { id, name: 'Juego ' + id, icon: '' });
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (missing.length) await store.set({ gamesCache: cache });
}

async function load() {
  state.busy = true;
  setStatus('Cargando…');
  $('grid').replaceChildren();
  try {
    state.mods = await getSubscribed(state.config, {
      onProgress: (n, t) => setStatus(`Cargando ${n} / ${t}…`),
      onWait: (s) => setStatus(`Límite de peticiones alcanzado, esperando ${s} s…`),
    });
    const ids = [...new Set(state.mods.map((m) => m.game_id))];
    setStatus(`Cargando información de ${ids.length} juegos…`);
    await loadGames(ids);
    const alive = new Set(state.mods.map(key));
    for (const k of [...state.selected]) if (!alive.has(k)) state.selected.delete(k);
    setStatus('');
    render();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      showSettings('El token no es válido o ha caducado. Introduce uno nuevo.');
    } else {
      setStatus('Error: ' + e.message, true);
    }
  } finally {
    state.busy = false;
  }
}

// ---------- Render ----------
function computeVisible() {
  const q = state.search.trim().toLowerCase();
  let list = state.mods.filter(
    (m) => (state.gameFilter === 'all' || m.game_id === state.gameFilter) && (!q || (m.name || '').toLowerCase().includes(q)),
  );
  const s = state.sort;
  list.sort((a, b) =>
    s === 'updated' ? (b.date_updated || 0) - (a.date_updated || 0)
    : s === 'size' ? sizeOf(b) - sizeOf(a)
    : (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' }));
  state.visible = list;
}

function renderSidebar() {
  const counts = new Map();
  for (const m of state.mods) counts.set(m.game_id, (counts.get(m.game_id) || 0) + 1);
  const nav = $('games');
  nav.replaceChildren();
  const mk = (id, name, icon, count) => {
    const row = el('div', { class: 'game' + (state.gameFilter === id ? ' active' : '') });
    row.dataset.game = String(id);
    const ic = icon ? el('img', { src: icon, alt: '', loading: 'lazy' }) : el('div', { class: 'ph' });
    if (icon) ic.addEventListener('error', () => ic.replaceWith(el('div', { class: 'ph' })));
    row.append(ic);
    row.append(el('span', { class: 'gname', text: name }), el('span', { class: 'gcount', text: String(count) }));
    row.addEventListener('click', () => { state.gameFilter = id; render(); });
    return row;
  };
  nav.append(mk('all', 'Todos', '', state.mods.length));
  const games = [...counts.keys()].map((id) => state.games.get(id) || { id, name: 'Juego ' + id, icon: '' });
  games.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  for (const g of games) nav.append(mk(g.id, g.name, g.icon, counts.get(g.id)));
  // si el juego filtrado ya no existe, volver a Todos
  if (state.gameFilter !== 'all' && !counts.has(state.gameFilter)) { state.gameFilter = 'all'; render(); }
}

function renderGrid() {
  computeVisible();
  const grid = $('grid');
  grid.replaceChildren();
  if (!state.visible.length && !state.busy) {
    setStatus(state.mods.length ? 'Ningún mod coincide con el filtro.' : 'No tienes mods suscritos.');
  } else if ($('status').textContent.startsWith('No tienes') || $('status').textContent.startsWith('Ningún')) {
    setStatus('');
  }
  const frag = document.createDocumentFragment();
  for (const m of state.visible) {
    const k = key(m);
    const sel = state.selected.has(k);
    const card = el('div', { class: 'card' + (sel ? ' selected' : '') });
    card.dataset.key = k;
    const cb = el('input', { type: 'checkbox', class: 'cb', checked: sel });
    const thumbSrc = (m.logo && (m.logo.thumb_320x180 || m.logo.original)) || '';
    const thumb = thumbSrc ? el('img', { class: 'thumb', alt: '', loading: 'lazy', src: thumbSrc }) : el('div', { class: 'thumb' });
    thumb.addEventListener('error', () => thumb.replaceWith(el('div', { class: 'thumb' })));
    const name = el('a', { class: 'name', text: m.name || '(sin nombre)', href: m.profile_url || '#', target: '_blank', rel: 'noopener noreferrer' });
    const meta = el('div', { class: 'meta' },
      el('span', { text: fmtSize(sizeOf(m)) }),
      el('span', { text: 'v' + ((m.modfile && m.modfile.version) || '—') }),
      el('span', { text: 'Act. ' + fmtDate(m.date_updated) }));
    card.append(cb, thumb, el('div', { class: 'body' }, name, el('div', { class: 'summary', text: m.summary || '' }), meta));
    name.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('click', (e) => { e.stopPropagation(); toggle(m, e.shiftKey, cb.checked); });
    card.addEventListener('click', (e) => toggle(m, e.shiftKey));
    frag.append(card);
  }
  grid.append(frag);
}

function renderBar() {
  const n = state.selected.size;
  $('actionbar').classList.toggle('hidden', n === 0);
  $('sel-count').textContent = `${n} seleccionado${n === 1 ? '' : 's'}`;
  $('unsub').textContent = `Desuscribir (${n})`;
}

function render() {
  renderSidebar();
  renderGrid();
  renderBar();
}

function toggle(m, shift, forced) {
  const k = key(m);
  const want = forced !== undefined ? forced : !state.selected.has(k);
  if (shift && state.lastClicked) {
    const a = state.visible.findIndex((x) => key(x) === state.lastClicked);
    const b = state.visible.findIndex((x) => key(x) === k);
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) {
        const kk = key(state.visible[i]);
        if (want) state.selected.add(kk); else state.selected.delete(kk);
      }
    }
  } else if (want) state.selected.add(k);
  else state.selected.delete(k);
  state.lastClicked = k;
  renderGrid();
  renderBar();
}

// ---------- Modal ----------
function openModal(...nodes) {
  const m = $('modal');
  m.replaceChildren(...nodes);
  $('modal-root').classList.remove('hidden');
}
function closeModal() { $('modal-root').classList.add('hidden'); $('modal').replaceChildren(); }

function confirmUnsub(count, games) {
  return new Promise((resolve) => {
    const ok = el('button', { class: 'danger', text: `Desuscribir (${count})` });
    const cancel = el('button', { text: 'Cancelar' });
    ok.id = 'confirm-ok';
    openModal(
      el('h2', { text: 'Confirmar desuscripción' }),
      el('p', { text: `Vas a desuscribirte de ${count} mod${count === 1 ? '' : 's'} de ${games} juego${games === 1 ? '' : 's'}. Se dejarán de descargar y actualizar en tus juegos.` }),
      el('div', { class: 'actions' }, cancel, ok));
    ok.addEventListener('click', () => { resolve(true); });
    cancel.addEventListener('click', () => { closeModal(); resolve(false); });
  });
}

async function doUnsubscribe() {
  const items = state.mods.filter((m) => state.selected.has(key(m)));
  if (!items.length || state.busy) return;
  const nGames = new Set(items.map((m) => m.game_id)).size;
  if (!(await confirmUnsub(items.length, nGames))) return;

  state.busy = true;
  const ac = new AbortController();
  const bar = el('div');
  const label = el('p', { text: `0 / ${items.length}` });
  const note = el('p', { class: 'help', text: '' });
  const cancel = el('button', { text: 'Cancelar' });
  bar.className = '';
  const prog = el('div', { class: 'progress' }, bar);
  openModal(el('h2', { text: 'Desuscribiendo…' }), label, prog, note, el('div', { class: 'actions' }, cancel));
  cancel.addEventListener('click', () => { ac.abort(); cancel.disabled = true; cancel.textContent = 'Cancelando…'; });

  const fails = [];
  let done = 0;
  let aborted = false;
  let authFail = false;
  for (let i = 0; i < items.length; i++) {
    const m = items[i];
    if (ac.signal.aborted) { aborted = true; break; }
    try {
      await unsubscribe(state.config, m.game_id, m.id, {
        signal: ac.signal,
        onWait: (s) => { note.textContent = `Límite de peticiones alcanzado, reintentando en ${s} s…`; },
      });
      note.textContent = '';
      state.mods = state.mods.filter((x) => x !== m);
      state.selected.delete(key(m));
      renderSidebar(); renderGrid(); renderBar();
    } catch (e) {
      if (e.name === 'AbortError') { aborted = true; break; }
      if (e instanceof ApiError && e.status === 401) { authFail = true; break; }
      fails.push({ m, reason: e.message });
    }
    done++;
    label.textContent = `${done} / ${items.length}`;
    bar.style.width = (done / items.length) * 100 + '%';
    if (i < items.length - 1 && !ac.signal.aborted) await new Promise((r) => setTimeout(r, state.delay ?? 1100));
  }
  state.busy = false;
  if (authFail) { closeModal(); showSettings('El token no es válido o ha caducado. Introduce uno nuevo.', false); return; }

  const ok = done - fails.length;
  const close = el('button', { class: 'primary', text: 'Cerrar' });
  close.addEventListener('click', closeModal);
  const nodes = [
    el('h2', { text: aborted ? 'Cancelado' : 'Terminado' }),
    el('p', { id: 'result', text: `${ok} desuscrito${ok === 1 ? '' : 's'} correctamente${fails.length ? `, ${fails.length} con error` : ''}${aborted ? `, ${items.length - done} sin procesar` : ''}.` }),
  ];
  if (fails.length) {
    const ul = el('ul', { class: 'fails' });
    for (const f of fails) ul.append(el('li', { text: `${f.m.name}: ${f.reason}` }));
    nodes.push(ul);
  }
  nodes.push(el('div', { class: 'actions' }, close));
  openModal(...nodes);
}

// ---------- Ajustes / arranque ----------
async function saveSettings() {
  const token = $('token').value.trim();
  const baseUrl = $('baseurl').value.trim() || DEFAULT_BASE;
  if (!token) { $('settings-msg').textContent = 'Introduce un token.'; return; }
  state.config = { token, baseUrl };
  await store.set({ config: state.config });
  showApp();
  load();
}

function wire() {
  $('save').addEventListener('click', saveSettings);
  $('clear-token').addEventListener('click', async () => {
    await store.remove('config');
    state.config = { baseUrl: DEFAULT_BASE, token: '' };
    state.mods = []; state.selected.clear();
    showSettings('Token borrado.');
  });
  $('cancel-settings').addEventListener('click', showApp);
  $('open-settings').addEventListener('click', () => showSettings('', true));
  $('reload').addEventListener('click', () => { if (!state.busy) load(); });
  $('search').addEventListener('input', (e) => { state.search = e.target.value; renderGrid(); });
  $('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderGrid(); });
  const selAll = () => { state.visible.forEach((m) => state.selected.add(key(m))); renderGrid(); renderBar(); };
  $('sel-all').addEventListener('click', selAll);
  $('sel-visible').addEventListener('click', selAll);
  $('sel-none').addEventListener('click', () => { state.selected.clear(); renderGrid(); renderBar(); });
  $('unsub').addEventListener('click', doUnsubscribe);
  $('modal-root').addEventListener('click', (e) => {
    if (e.target === $('modal-root') && !state.busy && !$('modal').querySelector('.progress')) closeModal();
  });
}

async function init() {
  wire();
  const { config } = await store.get('config');
  if (config) state.config = { baseUrl: config.baseUrl || DEFAULT_BASE, token: config.token || '' };
  if (!state.config.token) { showSettings(); return; }
  showApp();
  load();
}
init();
