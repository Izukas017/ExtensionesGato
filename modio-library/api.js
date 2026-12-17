// Cliente de la API de mod.io. Todas las funciones reciben { baseUrl, token }.

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanBase(baseUrl) {
  return (baseUrl || 'https://api.mod.io/v1').replace(/\/+$/, '');
}

export function retryDelayMs(res) {
  const s = parseInt(res.headers.get('retry-after') || '0', 10);
  return (s > 0 ? s : 60) * 1000;
}

async function request(config, path, { method = 'GET', headers = {}, signal, onWait, maxRetries = 5 } = {}) {
  const url = cleanBase(config.baseUrl) + path;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        method,
        signal,
        headers: { Authorization: 'Bearer ' + config.token, Accept: 'application/json', ...headers },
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
    if (res.status === 401) throw new ApiError('Token inválido o caducado.', 401);
    return res;
  }
}

async function errorFrom(res) {
  let msg = 'HTTP ' + res.status;
  try {
    const j = await res.json();
    if (j && j.error && j.error.message) msg += ': ' + j.error.message;
  } catch { /* sin cuerpo */ }
  return new ApiError(msg, res.status);
}

export async function getSubscribed(config, { onProgress, signal, onWait } = {}) {
  const limit = 100;
  const all = [];
  let offset = 0;
  let total = Infinity;
  while (offset < total) {
    const res = await request(config, `/me/subscribed?_limit=${limit}&_offset=${offset}`, { signal, onWait });
    if (!res.ok) throw await errorFrom(res);
    const json = await res.json();
    const data = json.data || [];
    total = typeof json.result_total === 'number' ? json.result_total : all.length + data.length;
    all.push(...data);
    if (onProgress) onProgress(all.length, total);
    if (!data.length) break;
    offset += data.length;
  }
  return all;
}

export async function getGame(config, gameId, opts = {}) {
  const res = await request(config, `/games/${gameId}`, opts);
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

// Devuelve true si se desuscribió (o ya no estaba suscrito: 400).
export async function unsubscribe(config, gameId, modId, opts = {}) {
  const res = await request(config, `/games/${gameId}/mods/${modId}/subscribe`, {
    ...opts,
    method: 'DELETE',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  if (res.status === 204 || res.status === 400) return true;
  throw await errorFrom(res);
}
