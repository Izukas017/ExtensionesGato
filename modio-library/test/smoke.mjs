// Test de humo: carga la extensión real en Chromium y la prueba contra mod.io
// (API mockeada). Uso: node test/smoke.mjs
// /library usa un fixture local (LIBRARY_FIXTURE = HTML guardado de /library, no incluido en el repo).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = '/tmp/claude-0/s/635669238475/scratchpad';
const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const gameDefs = { 1: ['Alpha Racing', 'alpha-racing', 100], 2: ['Zeta Craft', 'zeta-craft', 80], 3: ['Beta Quest', 'beta-quest', 50] };
const baseMods = [];
let nid = 1;
for (const g of [1, 2, 3]) for (let i = 0; i < gameDefs[g][2]; i++, nid++) {
  baseMods.push({
    id: nid, game_id: g, name: `${gameDefs[g][0].split(' ')[0]} Mod ${String(i).padStart(3, '0')}`, name_id: `mod-${nid}`,
    summary: 'Resumen', profile_url: `https://mod.io/g/${gameDefs[g][1]}/m/mod-${nid}`, date_updated: 1700000000 + nid * 1000,
    logo: { thumb_320x180: 'https://thumb.modcdn.io/x.png' }, modfile: { filesize: nid * 1_000_000, version: '1.' + (nid % 5) },
  });
}

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  OK   ', name);
  else { failed++; console.log('  FALLO', name, extra ?? ''); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mxl-'));
const ctx = await chromium.launchPersistentContext(tmp, {
  headless: false, // con --headless=new: Chromium completo sin ventana (el headless-shell no carga extensiones)
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 1,
  args: ['--headless=new', `--disable-extensions-except=${root}`, `--load-extension=${root}`],
});
await ctx.addInitScript(() => { try { localStorage.setItem('access-token', JSON.stringify('test-token')); } catch (e) {} });

let deletes = [], first429 = false, bg3Mods = null;
let subscribedMock = () => baseMods;

await ctx.route('https://thumb.modcdn.io/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png1 }));
await ctx.route('https://mod.io/v1/**', async (route) => {
  const req = route.request();
  const u = new URL(req.url());
  const json = (o, status = 200, headers = {}) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', ...headers }, body: JSON.stringify(o) });
  if (req.method() === 'DELETE' && /\/subscribe$/.test(u.pathname)) {
    const m = /\/games\/(\d+)\/mods\/(\d+)\/subscribe/.exec(u.pathname);
    if (!first429) { first429 = true; return json({ error: { message: 'rate' } }, 429, { 'retry-after': '1' }); }
    deletes.push(Number(m[2]));
    return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
  }
  if (u.pathname === '/v1/me') return json({ id: 7, name_id: 'tester', username: 'Tester' });
  if (u.pathname === '/v1/me/subscribed') {
    const all = subscribedMock().filter((m) => !deletes.includes(m.id));
    const off = Number(u.searchParams.get('_offset') || 0), lim = Number(u.searchParams.get('_limit') || 100);
    return json({ data: all.slice(off, off + lim), result_count: Math.min(lim, all.length - off), result_total: all.length, result_limit: lim, result_offset: off });
  }
  const g = /^\/v1\/games\/(\d+)$/.exec(u.pathname);
  if (g && gameDefs[g[1]]) return json({ id: Number(g[1]), name: gameDefs[g[1]][0], name_id: gameDefs[g[1]][1], icon: { thumb_64x64: 'https://thumb.modcdn.io/i.png' } });
  // petición real a mod.io, sin el token falso (si no, la API real responde 401)
  const hd = { ...req.headers() }; delete hd.authorization;
  return route.continue({ headers: hd });
});

ctx.on('response', async (resp) => {
  try {
    const u = new URL(resp.url());
    if (resp.request().method() === 'GET' && /^\/v1\/games\/@baldursgate3\/mods/.test(u.pathname) && u.host === 'mod.io' && !bg3Mods) {
      const j = await resp.json();
      if (j.data && j.data.length) bg3Mods = j.data;
    }
  } catch {}
});
const errors = [];

// ================= Prueba 1: /library (fixture) =================
console.log('Prueba 1: /library (fixture del DOM real guardado)');
const FIXTURE = process.env.LIBRARY_FIXTURE || '/root/.claude/uploads/376d385b-8a12-5293-a774-69f765e202f9/ad3be01a-My_library_-_mod.io.html';
const haveFixture = fs.existsSync(FIXTURE);
const html = haveFixture
  ? fs.readFileSync(FIXTURE, 'utf8').replace(/<script[\s\S]*?<\/script>/gi, '')
  : '<!doctype html><html><body style="background:#0f171e;color:#fff"><div id="app"><main><div><button>Unsubscribe all</button><table class="tw-w-full tw-border-separate"><thead><tr><th></th><th>Name</th><th>Game</th></tr></thead><tbody><tr><td></td><td>x</td><td>y</td></tr></tbody></table><button>Unsubscribe selected</button></div></main></div></body></html>';
console.log('  fixture real encontrado:', haveFixture);
let page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
await page.route('https://mod.io/library', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: html }));
await page.goto('https://mod.io/library', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.mxl-libbar', { timeout: 15000 });
check('aparece el conmutador', await page.locator('.mxl-toggle button').count() === 2);
await page.click('.mxl-toggle button[data-mode="games"]');
await page.waitForSelector('.mxl-game[data-game="3"]', { timeout: 15000 });
const counts = async () => page.$$eval('.mxl-game', (els) => Object.fromEntries(els.map((e) => [e.dataset.game, e.querySelector('.mxl-game-count').textContent])));
let c = await counts();
check('3 juegos con contadores 230/100/80/50', c.all === '230' && c['1'] === '100' && c['2'] === '80' && c['3'] === '50', JSON.stringify(c));
check('vista de mod.io oculta', await page.$eval('table', (t) => !t.offsetParent));
await page.click('.mxl-game[data-game="1"]');
await page.waitForSelector('.mxl-row');
const rows = page.locator('.mxl-row');
await rows.nth(0).click();
await rows.nth(2).click({ modifiers: ['Shift'] });
check('clic + shift selecciona rango de 3', (await page.locator('.mxl-row.mxl-selected').count()) === 3);
check('barra "3 seleccionados"', (await page.textContent('.mxl-fab-count')).startsWith('3'));
await page.screenshot({ path: path.join(SHOTS, 'modio-v2-library.png') });
await page.click('.mxl-fab [data-act="unsub"]');
await page.waitForSelector('.mxl-modal');
check('confirmación 3 mods de 1 juego', /3 mods de 1 juego/.test(await page.textContent('.mxl-modal')));
await page.click('.mxl-modal [data-act="confirm"]');
await page.waitForSelector('.mxl-modal h3:has-text("Hecho")', { timeout: 30000 });
await page.click('.mxl-modal .mxl-btn-primary');
c = await counts();
check('contadores bajan (227/97)', c.all === '227' && c['1'] === '97', JSON.stringify(c));
check('3 DELETE tras un 429', deletes.length === 3 && first429, JSON.stringify(deletes));
await page.click('.mxl-toggle button[data-mode="table"]');
check('tabla visible de nuevo', await page.$eval('table', (t) => !!t.offsetParent));
check('aviso de recarga en modo tabla', await page.locator('text=Recarga la página para ver los cambios').isVisible());
await page.close();

// ================= Prueba 2: /g/baldursgate3/m (web real) =================
console.log('Prueba 2: /g/baldursgate3/m (web real)');
deletes = []; first429 = false;
const p2 = await ctx.newPage();
p2.on('pageerror', (e) => errors.push(e.message));
subscribedMock = () => (bg3Mods || []).slice(0, 2).map((m, i) => ({
  ...m, id: 900000 + i, game_id: m.game_id || 369, game_name_id: 'baldursgate3',
  modfile: m.modfile || { filesize: 1, version: '1' },
}));
await p2.goto('https://mod.io/g/baldursgate3/m', { waitUntil: 'domcontentloaded' });
let realCards = true;
try { await p2.waitForSelector('a[href^="/g/baldursgate3/m/"], a[href^="https://mod.io/g/baldursgate3/m/"]', { timeout: 30000 }); } catch { realCards = false; }
console.log('  tarjetas reales:', realCards, '| mods reales capturados:', bg3Mods ? bg3Mods.length : 0);
if (realCards && bg3Mods) {
  await p2.waitForSelector('.mxl-badge', { timeout: 20000 }).catch(() => {});
  const nBadges = await p2.locator('.mxl-badge').count();
  const nCbs = await p2.locator('.mxl-cardcb').count();
  check('2 tarjetas con insignia y checkbox', nBadges === 2 && nCbs === 2, `${nBadges}/${nCbs}`);
  await p2.locator('.mxl-cardcb').first().click();
  check('seleccionar no navega', new URL(p2.url()).pathname === '/g/baldursgate3/m');
  check('aparece la barra con 1', await p2.locator('.mxl-fab:not([hidden])').count() === 1 && /\(1\)/.test(await p2.textContent('.mxl-fab [data-act="unsub"]')));
  await p2.screenshot({ path: path.join(SHOTS, 'modio-v2-mods.png') });
  await p2.click('.mxl-fab [data-act="unsub"]');
  await p2.click('.mxl-modal [data-act="confirm"]');
  await p2.waitForSelector('.mxl-modal h3:has-text("Hecho")', { timeout: 30000 });
  await p2.click('.mxl-modal .mxl-btn-primary');
  check('la insignia desaparece de esa tarjeta', await p2.locator('.mxl-badge').count() === 1);
} else {
  check('web real accesible con tarjetas', false, 'sin tarjetas reales o sin respuesta de mods');
}
check('sin errores de página', errors.length === 0, errors.join('|'));
await ctx.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} comprobaciones fallidas` : '\nTodo OK');
process.exit(failed ? 1 : 0);
