// Smoke test NAVIGATEUR (optionnel, hors gate CI) : Chrome headless + WebGL logiciel.
// Démarre le serveur de jeu + `vite preview`, charge le client, entre dans le monde,
// vérifie le HUD, ouvre le journal, déplace le joueur vers le maire et accepte une quête.
// Échoue si une exception JS non attrapée est levée pendant le parcours.
//
// Prérequis : `npm run build` (client + serveur) et Chrome/Chromium installé.
// Usage : node scripts/smoke-browser.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const GAME_PORT = Number(process.env.PORT ?? 2567);
const WEB_PORT = Number(process.env.WEB_PORT ?? 4173);
const CDP_PORT = Number(process.env.CDP_PORT ?? 9222);
const CHROME = process.env.CHROME ?? 'google-chrome';
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
const errors = [];
const steps = [];

function cleanup() {
  for (const c of children) { try { c.kill('SIGTERM'); } catch { /* noop */ } }
}
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });

function step(name) { steps.push(name); console.log(`• ${name}`); }

async function httpOk(url, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return r; } catch { /* pas encore prêt */ }
    await delay(300);
  }
  throw new Error(`injoignable : ${url}`);
}

// --- 1) serveur de jeu (bots habitants activés) ---
step('démarrage du serveur de jeu');
const server = spawn('node', ['server/dist/index.js'], {
  env: { ...process.env, PORT: String(GAME_PORT), BOTS_IN_GAME: '2' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
children.push(server);
server.stderr.on('data', (d) => process.stderr.write(`[srv] ${d}`));
await httpOk(`http://127.0.0.1:${GAME_PORT}/health`);

// --- 2) client statique ---
step('démarrage de vite preview');
const preview = spawn('npm', ['run', 'preview', '-w', 'client', '--', '--port', String(WEB_PORT), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
children.push(preview);
preview.stdout.on('data', () => {});
preview.stderr.on('data', () => {});
await httpOk(`http://127.0.0.1:${WEB_PORT}/`);

// --- 3) Chrome headless + CDP ---
step('lancement de Chrome headless (WebGL logiciel)');
const profile = mkdtempSync(join(tmpdir(), 'mmorpg-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
children.push(chrome);
chrome.stderr.on('data', () => {});
await httpOk(`http://127.0.0.1:${CDP_PORT}/json/version`);

const page = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(`http://localhost:${WEB_PORT}/`)}`, { method: 'PUT' })).json();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });

let nextId = 1;
const pending = new Map();
const listeners = new Map();
ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
    else resolve(msg.result);
  } else if (msg.method) {
    for (const cb of listeners.get(msg.method) ?? []) cb(msg.params);
  }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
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
const report = await (await fetch(`http://127.0.0.1:${GAME_PORT}/bots/report`)).json();
console.log(`\nBots habitants visibles côté serveur : ${report.bots?.length ?? 0} (${(report.bots ?? []).map((b) => b.name).join(', ')})`);
if ((report.bots ?? []).length === 0) errors.push('aucun bot habitant dans le rapport serveur');
if (errors.length > 0) {
  console.error(`\nSMOKE NAVIGATEUR ÉCHEC (${errors.length} erreur(s)) :`);
  for (const e of errors.slice(0, 20)) console.error(`  - ${e}`);
  process.exitCode = 1;
} else {
  console.log(`\nOK smoke navigateur : ${steps.length} étapes, HUD + connexion + journal + déplacement + dialogue + quête.`);
}
ws.close();
cleanup();
