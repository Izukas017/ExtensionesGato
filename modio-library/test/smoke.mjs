import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

// Datos simulados: 3 juegos, 230 mods
const games = { 1: 'Alpha Racing', 2: 'Zeta Craft', 3: 'Beta Quest' };
const counts = { 1: 100, 2: 80, 3: 50 };
const mods = [];
let id = 1;
for (const g of [1, 2, 3]) for (let i = 0; i < counts[g]; i++, id++) {
  mods.push({ id, game_id: g, name: `${games[g].split(' ')[0]} Mod ${String(i).padStart(3, '0')}${i === 7 ? ' Especial' : ''}`,
    summary: 'Resumen del mod ' + id, profile_url: `https://mod.io/g/x/m/${id}`, date_updated: 1700000000 + id * 1000,
    logo: { thumb_320x180: '' }, modfile: id % 10 === 0 ? null : { filesize: id * 1_000_000, version: '1.' + (id % 5) } });
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.addInitScript(() => {
  const data = { config: { token: 'TESTTOKEN', baseUrl: 'https://api.mod.io/v1' } };
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const pick = (keys) => {
    const out = {};
    const ks = keys == null ? Object.keys(data) : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    for (const k of ks) if (k in data) out[k] = clone(data[k]);
    return out;
  };
  const wrap = (fn) => (...args) => {
    const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
    const r = fn(...args);
    if (cb) { cb(r); return undefined; }
    return Promise.resolve(r);
  };
  window.chrome = { storage: { local: {
    get: wrap((k) => pick(k)),
    set: wrap((o) => { for (const k in o) data[k] = clone(o[k]); }),
    remove: wrap((k) => { for (const x of [].concat(k)) delete data[x]; }),
  } } };
});

let deletes = 0, first429 = false;
const deleted = [];
await page.route('https://api.mod.io/v1/**', async (route) => {
  const req = route.request();
  const u = new URL(req.url());
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  assert.equal(req.headers()['authorization'], 'Bearer TESTTOKEN');
  if (req.method() === 'DELETE') {
    assert.match(req.headers()['content-type'] || '', /x-www-form-urlencoded/);
    if (!first429) { first429 = true; return route.fulfill({ status: 429, headers: { ...cors, 'retry-after': '1' }, body: '{}' }); }
    deletes++;
    deleted.push(u.pathname);
    return route.fulfill({ status: 204, headers: cors });
  }
  const json = (o) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(o) });
  if (u.pathname === '/v1/me/subscribed') {
    const off = +u.searchParams.get('_offset'), lim = +u.searchParams.get('_limit');
    const data = mods.slice(off, off + lim);
    return json({ data, result_count: data.length, result_offset: off, result_limit: lim, result_total: mods.length });
  }
  const m = u.pathname.match(/^\/v1\/games\/(\d+)$/);
  if (m) return json({ id: +m[1], name: games[m[1]], icon: { thumb_64x64: `http://localhost:${port}/icons/icon32.png` } });
  return route.fulfill({ status: 404, headers: cors, body: '{}' });
});

await page.goto(`http://localhost:${port}/library.html`);
await page.waitForSelector('.game');
await page.waitForSelector('.card');

const gameRows = async () => page.$$eval('.game', (r) => r.map((x) => [x.querySelector('.gname').textContent, x.querySelector('.gcount').textContent]));
assert.deepEqual(await gameRows(), [['Todos', '230'], ['Alpha Racing', '100'], ['Beta Quest', '50'], ['Zeta Craft', '80']]);
console.log('ok: sidebar y paginación (230 mods)');

await page.click('.game[data-game="3"]');
assert.equal(await page.$$eval('.card', (c) => c.length), 50);
console.log('ok: filtro por juego');

// buscador
await page.fill('#search', 'especial');
assert.equal(await page.$$eval('.card', (c) => c.length), 1);
await page.fill('#search', '');
await page.click('.game[data-game="all"]');

// seleccionar 3 (clic en tarjeta, checkbox, shift-clic)
const cards = page.locator('.card');
await cards.nth(0).click({ position: { x: 20, y: 60 } });
await cards.nth(2).locator('.cb').click();
await cards.nth(1).click({ position: { x: 20, y: 60 }, modifiers: ['Shift'] });
assert.match(await page.textContent('#sel-count'), /^3 seleccionados/);
assert.equal(await page.textContent('#unsub'), 'Desuscribir (3)');
const names = await page.$$eval('.card.selected .name', (a) => a.map((x) => x.textContent));
await page.click('#unsub');
assert.match(await page.textContent('#modal'), /3 mods de 1 juego/);
await page.click('#confirm-ok');
await page.waitForSelector('#result', { timeout: 20000 });
assert.match(await page.textContent('#result'), /^3 desuscritos correctamente/);
await page.click('#modal .primary');
assert.equal(deletes, 3);
assert.equal(first429, true);
const rows = await gameRows();
assert.equal(rows[0][1], '227');
assert.equal(rows[1][1], '97');
for (const n of names) assert.equal(await page.locator('.card .name', { hasText: new RegExp(`^${n}$`) }).count(), 0);
console.log('ok: desuscripción con 429, contadores 230 -> 227');

// seleccion persistente + seleccionar visibles
await page.click('.game[data-game="3"]');
await page.click('#sel-visible');
assert.match(await page.textContent('#sel-count'), /^50 seleccionados/);
await page.click('#sel-none');
assert.equal(await page.isVisible('#actionbar'), false);

await page.click('.game[data-game="all"]');
await page.screenshot({ path: '/tmp/claude-0/s/635669238475/scratchpad/modio-shot.png' });
assert.deepEqual(errors, []);
console.log('TODO OK');
await browser.close();
server.close();
