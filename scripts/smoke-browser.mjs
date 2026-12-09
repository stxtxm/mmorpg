// Smoke test NAVIGATEUR (optionnel, hors gate CI) : Chrome headless + WebGL logiciel.
// Démarre le serveur de jeu + `vite preview`, charge le client, entre dans le monde,
// vérifie le HUD, ouvre le journal, déplace le joueur vers le maire et accepte une quête.
// Échoue si une exception JS non attrapée est levée pendant le parcours.
// Borné de partout (watchdog global, timeouts CDP/fetch, `process.exit` explicite) :
// un smoke qui pend ne doit jamais retenir le job CI — cf. run #179 bloqué > 2 h.
//
// Prérequis : `npm run build` (client + serveur) et Chrome/Chromium installé.
// Usage : node scripts/smoke-browser.mjs   (env: SMOKE_TIMEOUT_MS, défaut 180000)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const GAME_PORT = Number(process.env.PORT ?? 2567);
const WEB_PORT = Number(process.env.WEB_PORT ?? 4173);
const CDP_PORT = Number(process.env.CDP_PORT ?? 9222);
const CHROME = process.env.CHROME ?? 'google-chrome';
const SMOKE_TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS ?? 180_000);
const CDP_TIMEOUT_MS = 15_000;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
const errors = [];
const steps = [];

let profile = '';
function cleanup(signal = 'SIGTERM') {
  for (const c of children) {
    if (!c.pid || c.exitCode !== null) continue;
    // Enfants lancés en `detached` : tuer le groupe entier, sinon le petit-fils
    // (vite derrière `npm`, processus fils de Chrome) survit et garde ce process en vie.
    try { process.kill(-c.pid, signal); } catch { try { c.kill(signal); } catch { /* noop */ } }
  }
}
function abortSpawn(label, e) {
  console.error(`[${label}] échec de lancement : ${e.message}`);
  cleanup('SIGKILL');
  if (profile) { try { rmSync(profile, { recursive: true, force: true }); } catch { /* noop */ } }
  process.exit(1);
}
process.on('exit', () => {
  cleanup('SIGKILL');
  if (profile) { try { rmSync(profile, { recursive: true, force: true }); } catch { /* noop */ } }
});
process.on('SIGINT', () => { cleanup('SIGKILL'); process.exit(130); });
process.on('SIGTERM', () => { cleanup('SIGKILL'); process.exit(143); });

// Filet de sécurité : quoi qu'il arrive (CDP muet, enfant qui refuse de mourir),
// le smoke se termine tout seul, après SMOKE_TIMEOUT_MS au plus.
const watchdog = setTimeout(() => {
  console.error(`\nSMOKE NAVIGATEUR TIMEOUT : ${SMOKE_TIMEOUT_MS} ms écoulées, arrêt forcé.`);
  cleanup('SIGKILL');
  process.exit(124);
}, SMOKE_TIMEOUT_MS);

function step(name) { steps.push(name); console.log(`• ${name}`); }

async function httpOk(url, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(2_000) }); if (r.ok) return r; } catch { /* pas encore prêt */ }
    await delay(300);
  }
  throw new Error(`injoignable : ${url}`);
}

// --- 1) serveur de jeu (bots habitants activés) ---
step('démarrage du serveur de jeu');
const server = spawn('node', ['server/dist/index.js'], {
  env: { ...process.env, PORT: String(GAME_PORT), BOTS_IN_GAME: '2' },
  stdio: ['ignore', 'ignore', 'pipe'],
  detached: true,
});
children.push(server);
server.on('error', (e) => abortSpawn('srv', e));
server.stderr.on('data', (d) => process.stderr.write(`[srv] ${d}`));
await httpOk(`http://127.0.0.1:${GAME_PORT}/health`);

// --- 2) client statique ---
step('démarrage de vite preview');
const preview = spawn('npm', ['run', 'preview', '-w', 'client', '--', '--port', String(WEB_PORT), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
children.push(preview);
preview.on('error', (e) => abortSpawn('preview', e));
preview.stdout.on('data', () => {});
preview.stderr.on('data', () => {});
await httpOk(`http://127.0.0.1:${WEB_PORT}/`);

// --- 3) Chrome headless + CDP ---
step('lancement de Chrome headless (WebGL logiciel)');
profile = mkdtempSync(join(tmpdir(), 'mmorpg-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
children.push(chrome);
chrome.on('error', (e) => abortSpawn(`chrome (${CHROME})`, e));
chrome.stderr.on('data', () => {});
await httpOk(`http://127.0.0.1:${CDP_PORT}/json/version`);

const page = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(`http://localhost:${WEB_PORT}/`)}`, { method: 'PUT', signal: AbortSignal.timeout(CDP_TIMEOUT_MS) })).json();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(`connexion CDP WS > ${CDP_TIMEOUT_MS} ms`)), CDP_TIMEOUT_MS);
  ws.on('open', () => { clearTimeout(t); res(); });
  ws.on('error', (e) => { clearTimeout(t); rej(e); });
});

let nextId = 1;
const pending = new Map();
const listeners = new Map();
ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject, timer } = pending.get(msg.id);
    pending.delete(msg.id);
    clearTimeout(timer);
    if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
    else resolve(msg.result);
  } else if (msg.method) {
    for (const cb of listeners.get(msg.method) ?? []) cb(msg.params);
  }
});
// Si le WS casse, aucun `send` en attente ne doit rester sans réponse pour toujours.
const rejectPending = (e) => {
  for (const [id, p] of pending) { clearTimeout(p.timer); pending.delete(id); p.reject(e); }
};
ws.on('close', () => rejectPending(new Error('CDP WS fermé')));
ws.on('error', (e) => rejectPending(e));
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP ${method} > ${CDP_TIMEOUT_MS} ms`)); }, CDP_TIMEOUT_MS);
  pending.set(id, { resolve, reject, timer });
  ws.send(JSON.stringify({ id, method, params }), (e) => {
    if (e) { clearTimeout(timer); pending.delete(id); reject(e); }
  });
});
const on = (event, cb) => { const list = listeners.get(event) ?? []; list.push(cb); listeners.set(event, list); };

on('Runtime.exceptionThrown', (p) => errors.push(`exception : ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? '?'}`));
on('Runtime.consoleAPICalled', (p) => {
  if (p.type !== 'error') return;
  errors.push(`console.error : ${(p.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')}`);
});
on('Log.entryAdded', (p) => { if (p.entry?.level === 'error') errors.push(`log : ${p.entry.text}`); });
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

/** Termine vraiment le process. Sans `process.exit`, les enfants et handles ouverts
 *  gardent la boucle d'événements en vie : le smoke affichait « OK » puis ne
 *  rendait jamais la main (run #179). On laisse 1,5 s au SIGTERM, puis SIGKILL. */
async function finish(code) {
  clearTimeout(watchdog);
  try { ws.close(); } catch { /* noop */ }
  cleanup();
  await delay(1_500);
  cleanup('SIGKILL');
  process.exit(code);
}

async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`évaluation : ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ''}`);
  return r.result?.value;
}
async function waitFor(expression, timeoutMs, label) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if (await evalJs(expression)) return; } catch { /* document pas prêt */ }
    await delay(200);
  }
  throw new Error(`timeout (${label}) : ${expression}`);
}

// --- 4) parcours joueur ---
step('écran de lancement');
await waitFor(`!!document.querySelector('#play')`, 20000, 'bouton Jouer');
await evalJs(`document.querySelector('#play').click(), true`);

step('entrée dans le monde + connexion');
await waitFor(`!!document.querySelector('#hud') && !!document.querySelector('#hud-status')`, 30000, 'HUD');
await waitFor(`/En ligne/.test(document.querySelector('#hud-status')?.textContent ?? '')`, 30000, 'connexion WS');

step('journal de quêtes');
await evalJs(`document.querySelector('#btn-quests').click(), true`);
await waitFor(`(() => { const m = document.querySelector('#hud-modal'); return m && !m.hidden && /Journal/.test(m.textContent); })()`, 5000, 'journal ouvert');
await evalJs(`document.querySelector('#hud-modal .close')?.click(), true`);
await waitFor(`document.querySelector('#hud-modal')?.hidden === true`, 5000, 'journal fermé');

step('déplacement vers le maire');
await evalJs(`(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', bubbles: true }));
  setTimeout(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'z', code: 'KeyZ', bubbles: true })), 750);
  return true;
})()`);
await delay(1100);

step('dialogue PNJ + acceptation de quête');
await waitFor(`document.querySelector('#hud-interact')?.dataset.on === 'true'`, 8000, 'bouton Parler');
await evalJs(`document.querySelector('#hud-interact').click(), true`);
await waitFor(`(() => { const m = document.querySelector('#hud-modal'); return m && !m.hidden && /Maire Aldric/.test(m.textContent); })()`, 5000, 'dialogue du maire');
await waitFor(`!!document.querySelector('#hud-modal [data-accept]')`, 5000, 'bouton accepter');
await evalJs(`document.querySelector('#hud-modal [data-accept]').click(), true`);
await waitFor(`document.querySelectorAll('#hud-tracker .tq').length >= 1`, 8000, 'quête suivie dans le tracker');
await evalJs(`document.querySelector('#hud-modal .close')?.click(), true`);

// --- 5) verdict ---
const report = await (await fetch(`http://127.0.0.1:${GAME_PORT}/bots/report`, { signal: AbortSignal.timeout(10_000) })).json();
console.log(`\nBots habitants visibles côté serveur : ${report.bots?.length ?? 0} (${(report.bots ?? []).map((b) => b.name).join(', ')})`);
if ((report.bots ?? []).length === 0) errors.push('aucun bot habitant dans le rapport serveur');
if (errors.length > 0) {
  console.error(`\nSMOKE NAVIGATEUR ÉCHEC (${errors.length} erreur(s)) :`);
  for (const e of errors.slice(0, 20)) console.error(`  - ${e}`);
  await finish(1);
} else {
  console.log(`\nOK smoke navigateur : ${steps.length} étapes, HUD + connexion + journal + déplacement + dialogue + quête.`);
  await finish(0);
}
