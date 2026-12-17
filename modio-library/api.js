// Cliente de la API de mod.io para content scripts (script clásico, global ModioAPI).
(function (root) {
  'use strict';

  const BASE = 'https://mod.io/v1';
  const GAME_TTL = 7 * 24 * 3600 * 1000;
  const GAME_CACHE_KEY = 'mxl-games-cache';

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- Token ----
  let memToken = null;
  let started = false;
  function startListening() {
    if (started) return;
    started = true;
    window.addEventListener('message', (e) => {
      if (e.source !== window) return;
      const d = e.data;
      if (d && d.source === 'modio-ext' && typeof d.token === 'string' && d.token) memToken = d.token;
    });
  }
  startListening();

  function readStore(store, key) {
    try {
      let v = store.getItem(key);
      if (!v) return null;
      v = v.trim();
      if (v[0] === '"') { try { v = JSON.parse(v); } catch (e) { /* tal cual */ } }
      if (typeof v !== 'string') return null;
      v = v.replace(/^Bearer\s+/i, '');
      return v || null;
    } catch (e) { return null; }
  }
  function storageToken() {
    return readStore(window.localStorage, 'access-token') || readStore(window.sessionStorage, 'access-token');
  }
  function getToken() { return storageToken() || memToken; }

  // ---- Almacenamiento de la extensión ----
  const store = {
    async get(key, def) {
      try {
        const r = await chrome.storage.local.get(key);
        return r && key in r ? r[key] : def;
      } catch (e) { return def; }
    },
    async set(key, value) {
      try { await chrome.storage.local.set({ [key]: value }); } catch (e) { /* nada */ }
    },
  };

  // ---- Peticiones ----
  function retryDelayMs(res) {
    const s = parseInt(res.headers.get('retry-after') || '0', 10);
    return (s > 0 ? s : 60) * 1000;
  }

  async function request(path, { method = 'GET', headers = {}, signal, onWait, maxRetries = 5 } = {}) {
    let triedMem = false;
    let token = getToken();
    for (let attempt = 0; ; attempt++) {
      if (!token) throw new ApiError('Inicia sesión en mod.io.', 401);
      let res;
      try {
        res = await fetch(BASE + path, {
          method,
          signal,
          headers: Object.assign({
            Authorization: 'Bearer ' + token,
            'X-Modio-Origin': 'web',
            Accept: 'application/json',
          }, headers),
        });
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        throw new ApiError('Error de red: ' + e.message, 0);
      }
      if (res.status === 429 && attempt < maxRetries) {
        const ms = retryDelayMs(res);
        if (onWait) onWait(Math.ceil(ms / 1000));
        await sleep(ms);
        if (signal && signal.aborted) throw new DOMException('Cancelado', 'AbortError');
        continue;
      }
      if (res.status === 401) {
        if (!triedMem && memToken && memToken !== token) { triedMem = true; token = memToken; continue; }
        throw new ApiError('La sesión ha caducado. Recarga la página e inicia sesión de nuevo.', 401);
      }
      return res;
    }
  }

  async function errorFrom(res) {
    let msg = 'HTTP ' + res.status;
    try {
      const j = await res.json();
      if (j && j.error && j.error.message) msg += ': ' + j.error.message;
    } catch (e) { /* sin cuerpo */ }
    return new ApiError(msg, res.status);
  }

  async function getMe(opts) {
    const res = await request('/me', opts);
    if (!res.ok) throw await errorFrom(res);
    return res.json();
  }

  async function getSubscribed({ onProgress, signal, onWait } = {}) {
    const limit = 100;
    const all = [];
    let offset = 0;
    let total = Infinity;
    while (offset < total) {
      const res = await request('/me/subscribed?_limit=' + limit + '&_offset=' + offset, { signal, onWait });
      if (!res.ok) throw await errorFrom(res);
      const json = await res.json();
      const data = json.data || [];
      total = typeof json.result_total === 'number' ? json.result_total : all.length + data.length;
      all.push.apply(all, data);
      if (onProgress) onProgress(all.length, total);
      if (!data.length) break;
      offset += data.length;
    }
    return all;
  }

  async function getGame(gameId, opts) {
    const res = await request('/games/' + encodeURIComponent(gameId), opts);
    if (!res.ok) throw await errorFrom(res);
    return res.json();
  }

  // Resuelve { id: {name, name_id, icon} } con caché de 7 días y concurrencia 4.
  async function resolveGames(ids, { signal } = {}) {
    const cache = (await store.get(GAME_CACHE_KEY, {})) || {};
    const now = Date.now();
    const out = {};
    const pending = [];
    for (const id of ids) {
      const c = cache[id];
      if (c && now - c.ts < GAME_TTL) out[id] = c; else pending.push(id);
    }
    let idx = 0;
    async function worker() {
      while (idx < pending.length) {
        const id = pending[idx++];
        try {
          const g = await getGame(id, { signal });
          const entry = {
            name: g.name || ('Juego ' + id),
            name_id: g.name_id || '',
            icon: (g.icon && (g.icon.thumb_64x64 || g.icon.thumb_100x100 || g.icon.original)) || '',
            ts: Date.now(),
          };
          cache[id] = entry;
          out[id] = entry;
        } catch (e) {
          if (e.status === 401 || e.name === 'AbortError') throw e;
          out[id] = { name: 'Juego ' + id, name_id: '', icon: '', ts: 0 };
        }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (pending.length) await store.set(GAME_CACHE_KEY, cache);
    return out;
  }

  // true si se desuscribió (o ya no estaba suscrito: 400).
  async function unsubscribe(gameId, modId, opts = {}) {
    const res = await request('/games/' + encodeURIComponent(gameId) + '/mods/' + encodeURIComponent(modId) + '/subscribe', Object.assign({}, opts, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    if (res.status === 204 || res.status === 400) return true;
    throw await errorFrom(res);
  }

  root.ModioAPI = { ApiError, getToken, store, getMe, getSubscribed, getGame, resolveGames, unsubscribe, sleep };
})(typeof globalThis !== 'undefined' ? globalThis : window);
