// Smoke test NAVIGATEUR (optionnel, hors gate CI) : Chrome headless + WebGL logiciel.
// Démarre le serveur de jeu + `vite preview`, charge le client, entre dans le monde,
// vérifie le HUD, ouvre le journal, la carte, le chat, chaque onglet du menu et le foyer, déplace le joueur vers le maire et accepte une quête.
// Échoue si une exception JS non attrapée est levée pendant le parcours, ou si la mise en page
// est fautive à une étape : deux blocs du HUD (boutons d'action comptés un par un) qui se recouvrent,
// une cible interactive de moins de 44 px, un texte de bouton coupé (bureau, MOBILE=1 et MOBILE=landscape).
// Borné de partout (watchdog global, timeouts CDP/fetch, `process.exit` explicite) :
// un smoke qui pend ne doit jamais retenir le job CI — cf. run #179 bloqué > 2 h.
//
// Prérequis : `npm run build` (client + serveur) et Chrome/Chromium installé.
// Usage : node scripts/smoke-browser.mjs   (env: SMOKE_TIMEOUT_MS, défaut 180000 ;
//   SMOKE_WAIT_SCALE, défaut 1 : multiplie chaque attente, appels CDP compris, sur une machine lente ou chargée ;
//   CDP_PORT : port de débogage imposé à Chrome, défaut 0 = port libre choisi par Chrome)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';

const GAME_PORT = Number(process.env.PORT ?? 2567);
const WEB_PORT = Number(process.env.WEB_PORT ?? 4173);
const CDP_PORT = Number(process.env.CDP_PORT ?? 0);
const CHROME = process.env.CHROME ?? 'google-chrome';
// WEB_URL : teste un site DÉJÀ déployé (ex. GitHub Pages) au lieu du build local.
const WEB_URL = process.env.WEB_URL ?? '';
// REPORT_URL : endpoint /bots/report du serveur visé (facultatif en mode WEB_URL).
const REPORT_URL = process.env.REPORT_URL ?? '';
// MOBILE=1 : émulation d'un téléphone (Pixel 9a : 412×915 CSS, DPR 2.625, tactile).
const MOBILE = process.env.MOBILE === '1' || process.env.MOBILE === 'landscape';
const LANDSCAPE = process.env.MOBILE === 'landscape';
// VIEWPORT=360x740 pour tester un autre téléphone (défaut : 412x915 / paysage 915x412).
const [VW, VH] = (process.env.VIEWPORT ?? '').split('x').map(Number);
const SHOTS_DIR = process.env.SHOTS_DIR ?? '';
const SMOKE_TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS ?? 180_000);
const WAIT_SCALE = Number(process.env.SMOKE_WAIT_SCALE ?? 1);
const CDP_TIMEOUT_MS = 15_000 * WAIT_SCALE; // une capture attend une image : plus de 15 s sous forte charge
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
if (!WEB_URL) {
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
} else {
  step(`test du site déployé : ${WEB_URL}`);
  await httpOk(WEB_URL, 30000);
}
const SITE_URL = WEB_URL || `http://localhost:${WEB_PORT}/`;

// --- 3) Chrome headless + CDP ---
// Lancement résilient : un runner chargé peut mettre bien plus que les anciennes
// 20 s à démarrer Chrome (constaté sur le push master 882b100 : « Chrome n'a pas
// annoncé son port CDP » alors que le smoke passait sur tous les autres runs).
// 45 s par tentative, et une relance complète (profil frais) avant d'échouer —
// le tout reste borné par le watchdog global (SMOKE_TIMEOUT_MS).
step('lancement de Chrome headless (WebGL logiciel)');
let cdpPort = 0;
let chromeStderr = '';
for (let attempt = 1; attempt <= 2 && !cdpPort; attempt++) {
  profile = mkdtempSync(join(tmpdir(), 'mmorpg-chrome-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
    '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    // Sans lui, sur une machine à trousseau système, Chrome attend ~25 s avant sa première requête.
    '--password-store=basic',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  children.push(chrome);
  chrome.on('error', (e) => abortSpawn(`chrome (${CHROME})`, e));
  chrome.stderr.on('data', (d) => { chromeStderr = (chromeStderr + d).slice(-4000); });

  // Port imposé (CDP_PORT) : rien à lire, on attend seulement que Chrome réponde.
  cdpPort = CDP_PORT;
  if (!cdpPort) {
    const portFile = join(profile, 'DevToolsActivePort');
    const deadline = Date.now() + 45_000;
    while (!cdpPort && chrome.exitCode === null && chrome.signalCode === null && Date.now() < deadline) {
      if (existsSync(portFile)) {
        try { cdpPort = Number(readFileSync(portFile, 'utf8').split('\n')[0]); } catch { cdpPort = 0; }
      }
      if (!cdpPort) await delay(100);
    }
  }
  if (cdpPort) {
    try {
      await httpOk(`http://127.0.0.1:${cdpPort}/json/version`, CDP_PORT ? 45_000 : 10_000);
      break; // Chrome répond : on garde ce lancement.
    } catch { cdpPort = 0; }
  }
  const status = chrome.signalCode ?? chrome.exitCode ?? 'en cours';
  console.error(`Chrome pas prêt après la tentative ${attempt} (état : ${status})${attempt < 2 ? ' — nouvelle tentative avec un profil frais…' : ''}`);
  try { process.kill(-chrome.pid, 'SIGKILL'); } catch { try { chrome.kill('SIGKILL'); } catch { /* noop */ } }
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* noop */ }
  if (attempt === 2) {
    throw new Error(`Chrome n'a pas annoncé son port CDP après 2 tentatives (Chrome : ${status})${chromeStderr ? `\n${chromeStderr.trim()}` : ''}`);
  }
  await delay(500);
}

const page = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(SITE_URL)}`, { method: 'PUT', signal: AbortSignal.timeout(CDP_TIMEOUT_MS) })).json();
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
if (MOBILE) {
  await send('Emulation.setDeviceMetricsOverride', { width: VW > 0 ? VW : LANDSCAPE ? 915 : 412, height: VH > 0 ? VH : LANDSCAPE ? 412 : 915, deviceScaleFactor: 2.625, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36' });
}
await send('Page.reload', { ignoreCache: false });
await delay(800);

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
  const end = Date.now() + timeoutMs * WAIT_SCALE;
  while (Date.now() < end) {
    try { if (await evalJs(expression)) return; } catch { /* document pas prêt */ }
    await delay(200);
  }
  throw new Error(`timeout (${label}) : ${expression}`);
}

/** Capture d'écran optionnelle pour l'inspection visuelle (SHOTS_DIR=…). */
async function shot(name) {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const file = join(SHOTS_DIR, `${name}.png`);
  writeFileSync(file, Buffer.from(r.data, 'base64'));
  console.log(`  📸 ${file}`);
}

/**
 * Audit de mise en page, AFFIRMATIF : le parcours échoue si
 *  - deux blocs du HUD se recouvrent (statut sous les boutons, chat sur le joystick, « Parler » sur les vitaux…) ;
 *  - une cible interactive fait moins de 44 px (la zone cliquable : le label qui enveloppe une case compte) ;
 *  - le texte d'un bouton est coupé.
 * Débordement horizontal, texte minuscule et éléments hors écran restent imprimés pour information.
 */
async function auditLayout(name) {
  const r = await evalJs(`(() => {
    const vw = innerWidth, vh = innerHeight;
    const out = { vw, vh, scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, horizontalOverflow: document.documentElement.scrollWidth > vw + 1, overlaps: [], smallTargets: [], cutText: [], offscreen: [], tinyText: [] };
    const visible = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
    const nameOf = (el) => el.id || (typeof el.className === 'string' && el.className) || el.tagName;
    // 1) Blocs du HUD : chaque enfant direct (sauf les couches plein écran), le joystick et chaque bouton
    //    d'action (au doigt, ils s'ouvrent en éventail hors de leur barre). La mini-carte ronde, son nom de zone et
    //    ses boutons comptent un par un : le rectangle qui les contient est surtout vide.
    const blocks = [...document.querySelectorAll('#hud > :not(.floats):not(.hurt):not(.modal):not(.touch):not(.npc-labels):not(.mapbox), #hud .joystick, #hud .ability, #hud .advice, #btn-map, #hud-zone, #hud .corner button')].filter(visible);
    for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
      if (blocks[i].contains(blocks[j])) continue; // un bouton dans sa propre barre
      if (blocks[i].id === 'btn-map' && blocks[j].closest('.corner')) continue; // boutons posés sur le cercle de la carte, dans les coins vides de son carré
      const a = blocks[i].getBoundingClientRect(), b = blocks[j].getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 1 && h > 1) out.overlaps.push(nameOf(blocks[i]) + ' × ' + nameOf(blocks[j]) + ' ' + Math.round(w) + 'x' + Math.round(h));
    }
    // Étiquettes de PNJ (couche sous le HUD) : aucune ne doit en couvrir une autre.
    const tags = [...document.querySelectorAll('#hud .npc-label:not([data-off="true"])')].map((el) => [el.textContent, el.getBoundingClientRect()]);
    tags.forEach(([name, a], i) => tags.slice(0, i).forEach(([other, b]) => { if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) out.overlaps.push(name + ' × ' + other); }));
    // 2) Cibles interactives : au moins 44 px dans les deux sens.
    for (const el of document.querySelectorAll('button, input, select, summary, [role=button], .ability, .interact')) {
      if (!visible(el)) continue;
      const r = (el.closest('label') ?? el).getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) out.smallTargets.push(nameOf(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
    // 3) Texte de bouton coupé : le bouton, ou un élément qu'il contient, rogne son contenu.
    for (const el of document.querySelectorAll('button, button *, [role=button], [role=button] *')) {
      if (!visible(el) || !(el.textContent ?? '').trim() || el.matches('.sr')) continue; // .sr : texte réservé aux lecteurs d'écran
      const s = getComputedStyle(el);
      if ((s.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) || (s.overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 1)) {
        out.cutText.push(nameOf(el) + ' « ' + el.textContent.trim().slice(0, 30) + ' » ' + el.clientWidth + 'x' + el.clientHeight + ' pour ' + el.scrollWidth + 'x' + el.scrollHeight);
      }
    }
    for (const el of document.querySelectorAll('#launch *, #hud *')) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > vw + 2 || r.left < -2) out.offscreen.push(nameOf(el) + ' [' + Math.round(r.left) + ',' + Math.round(r.right) + ']');
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs > 0 && fs < 11 && (el.textContent ?? '').trim()) out.tinyText.push(nameOf(el) + ' ' + fs.toFixed(1) + 'px');
    }
    for (const k of ['overlaps','smallTargets','cutText','offscreen','tinyText']) out[k] = [...new Set(out[k])].slice(0, 15);
    out.boxes = {};
    for (const sel of ['#launch .wrap', '#launch .roster', '#launch .preview-stage', '#launch .editor', '#launch .playbar', '#hud .self', '#hud-target', '#btn-map', '#hud-zone', '#hud-tracker', '#hud-status', '#hud-place', '#hud-toasts', '#hud .abilities', '#hud .joystick', '#hud-chat', '#hud-interact', '#hud-modal .sheet', '#game-menu .panel']) {
      const el = document.querySelector(sel);
      if (!el || !visible(el)) continue;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      out.boxes[sel] = Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' ' + s.display + ' ' + (s.flexDirection || '');
    }
    return out;
  })()`);
  console.log(`  audit ${name} : ${JSON.stringify(r)}`);
  const before = errors.length;
  for (const o of r.overlaps) errors.push(`mise en page (${name}) : blocs du HUD qui se recouvrent : ${o}`);
  for (const t of r.smallTargets) errors.push(`mise en page (${name}) : cible de moins de 44 px : ${t}`);
  for (const c of r.cutText) errors.push(`mise en page (${name}) : texte de bouton coupé : ${c}`);
  for (const e of errors.slice(before)) console.error(`  ✗ ${e}`); // tout de suite : une étape suivante qui casse ne doit pas les taire
}

// --- 4) parcours joueur ---
step('écran de lancement');
await waitFor(`!!document.querySelector('#play')`, 20000, 'bouton Jouer');
if (MOBILE) {
  const m = await send('Runtime.evaluate', { expression: `({ coarse: matchMedia('(pointer:coarse)').matches, touch: 'ontouchstart' in window, w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`, returnByValue: true });
  console.log(`  émulation : ${JSON.stringify(m.result?.value)}`);
}
await shot('01-launch');
// Toutes les sections repliables ouvertes AVANT l'audit : sinon les contrôles de
// l'éditeur (interrupteurs Cape/Arme, listes) restent en display:none et échappent
// au contrôle des cibles tactiles — ce sont justement les plus petits.
await evalJs(`document.querySelectorAll('#launch details').forEach((d) => { d.open = true }), true`);
await delay(150);
await auditLayout('launch');
await evalJs(`document.querySelector('#play').click(), true`);

step('entrée dans le monde + connexion');
await waitFor(`!!document.querySelector('#hud') && !!document.querySelector('#hud-status')`, 30000, 'HUD');
// L'état, pas le texte : un message passager (qualité graphique…) peut remplacer « En ligne » avant la lecture.
await waitFor(`document.querySelector('#hud-status')?.dataset.state === 'online'`, 30000, 'connexion WS');
await delay(1200);
// Régression #82 : le canvas restait en display:none -> écran gris sans jeu.
{
  const c = await evalJs(`(() => { const el = document.querySelector('#renderCanvas'); if (!el) return null; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return { display: s.display, w: Math.round(r.width), h: Math.round(r.height), bufW: el.width, bufH: el.height }; })()`);
  console.log(`  canvas 3D : ${JSON.stringify(c)}`);
  if (!c || c.display === 'none' || c.w < 50 || c.h < 50 || c.bufW < 50 || c.bufH < 50) errors.push(`canvas 3D non visible : ${JSON.stringify(c)}`);
}

step('prologue, puis premier conseil');
await waitFor(`!!document.querySelector('#hud-modal:not([hidden]) .prologue')`, 5000, 'prologue d’un nouveau personnage');
await delay(3500); // ses phrases arrivent une à une
await shot('02-prologue');
await auditLayout('prologue');
await evalJs(`document.querySelector('#hud-modal .close').click(), true`);
await waitFor(`!!document.querySelector('#hud-advice .advice')`, 15000, 'vue descendue au village, conseil affiché');

/** Un canvas 2D porte-t-il un dessin ? (nombre de couleurs distinctes sur une grille de points) */
const inks = (sel) => evalJs(`(() => { const c = document.querySelector('${sel}'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, seen = new Set(); for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) { const i = (Math.floor(((y + 0.5) * c.height) / 24) * c.width + Math.floor(((x + 0.5) * c.width) / 24)) * 4; seen.add(d[i] * 65536 + d[i + 1] * 256 + d[i + 2]); } return seen.size; })()`);
{
  const n = await inks('#btn-map canvas');
  console.log(`  mini-carte : ${n} couleurs`);
  if (n < 5) errors.push(`mini-carte vide (${n} couleurs)`);
}
await shot('02b-hud');
await auditLayout('hud');
if (await evalJs(`(() => { const [a, b] = [document.querySelector('#hud .advice'), [...document.querySelectorAll('.npc-label')].find((e) => /Aldric/.test(e.textContent))].map((e) => e.getBoundingClientRect()); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; })()`)) errors.push('le premier conseil cache l’étiquette du maire, dont il parle');
{
  // Potion rapide : quatrième bouton d'action, nommé, avec sa touche ; grisé sans potion (nouveau personnage).
  const p = await evalJs(`(() => { const b = document.querySelector('#hud .ability[data-ability="potion"]'); return b && { label: b.getAttribute('aria-label'), keys: b.getAttribute('aria-keyshortcuts'), disabled: b.getAttribute('aria-disabled') }; })()`);
  console.log(`  potion rapide : ${JSON.stringify(p)}`);
  if (!p?.label || !p.keys) errors.push(`bouton de potion absent, sans nom ou sans touche : ${JSON.stringify(p)}`);
}

step('journal de quêtes');
await evalJs(`document.querySelector('#btn-quests').click(), true`);
await waitFor(`(() => { const m = document.querySelector('#hud-modal'); return m && !m.hidden && /Journal/.test(m.textContent); })()`, 5000, 'journal ouvert');
await shot('03-journal');
await auditLayout('journal');
await evalJs(`document.querySelector('#hud-modal .close')?.click(), true`);
await waitFor(`document.querySelector('#hud-modal')?.hidden === true`, 5000, 'journal fermé');

step('carte du monde');
await evalJs(`document.querySelector('#btn-map').click(), true`);
await waitFor(`(() => { const m = document.querySelector('#hud-modal'); return m && !m.hidden && !!m.querySelector('.map-view canvas') && m.querySelectorAll('.map-zone').length > 0; })()`, 5000, 'carte ouverte');
{
  // Île déjà coloriée à grands traits : elle se peint par tranches, une fois le jeu affiché
  let n = 0;
  for (const end = Date.now() + 15_000 * WAIT_SCALE; n < 20 && Date.now() < end; await delay(300)) n = await inks('#hud-modal .map-view canvas');
  const m = await evalJs(`(() => { const el = document.querySelector('#hud-modal'), view = el.querySelector('.map-view'), side = el.querySelector('.map-side'); return { zones: el.querySelectorAll('.map-zone').length, locked: el.querySelectorAll('.map-zone[data-locked="true"]').length, cards: el.querySelectorAll('[data-zone-card]').length, where: el.querySelector('[data-map-where]')?.textContent ?? '', viewW: view.clientWidth, viewH: view.clientHeight, scrollW: side.scrollWidth, clientW: side.clientWidth }; })()`);
  m.inks = n;
  console.log(`  carte : ${JSON.stringify(m)}`);
  // Sept zones au moins (docs/GAMEPLAY.md), chacune avec sa fiche ; un nouveau personnage n'a que la Lisière d'ouverte.
  if (m.zones < 7 || m.cards !== m.zones) errors.push(`carte incomplète : ${JSON.stringify(m)}`);
  if (m.locked !== m.zones - 1) errors.push(`verrouillage initial inattendu : ${m.locked} zones verrouillées sur ${m.zones}`);
  if (!m.where) errors.push('la carte ne dit pas où est le joueur');
  if (m.viewW < 200 || m.viewH < 200) errors.push(`carte trop petite : ${m.viewW} × ${m.viewH} px`);
  if (m.inks < 20) errors.push(`carte vide (${m.inks} couleurs)`);
  if (m.scrollW > m.clientW + 1) errors.push(`carte : débordement horizontal ${m.scrollW} > ${m.clientW}`);
  const place = `document.querySelector('.map-zone').style.transform`, before = await evalJs(place);
  await evalJs(`document.querySelector('.map-tools [data-zoom]').click(), true`);
  if ((await evalJs(place)) === before) errors.push('carte : le bouton de zoom ne fait rien');
}
await shot('03b-carte');
await auditLayout('carte');
const escape = () => evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
await escape(); // Échap ferme ce qui est ouvert, ici la carte puis le menu
await waitFor(`document.querySelector('#hud-modal')?.hidden === true`, 5000, 'carte fermée');

step('chat ouvert');
await evalJs(`document.querySelector('#btn-chat').click(), true`);
await waitFor(`document.querySelector('#hud-chat')?.dataset.open === 'true'`, 5000, 'chat ouvert');
await shot('03c-chat');
await auditLayout('chat'); // panneau du chat contre joystick et capacités (téléphone), fil contre statut (bureau)
await evalJs(`document.querySelector('#btn-chat').click(), true`);
await waitFor(`document.querySelector('#hud-chat')?.dataset.open !== 'true'`, 5000, 'chat fermé');

step('menu du jeu');
await evalJs(`document.querySelector('#btn-menu').click(), true`);
await waitFor(`!!document.querySelector('#menu-body')`, 5000, 'menu ouvert');
for (const tab of await evalJs(`[...document.querySelectorAll('#game-menu [data-tab]')].map((b) => b.dataset.tab)`)) {
  await evalJs(`document.querySelector('#game-menu [data-tab="${tab}"]').click(), true`);
  await waitFor(`document.querySelector('#menu-body').clientHeight > 120 && document.querySelector('#menu-body').innerText.trim().length > 40`, 5000, `onglet ${tab} du menu`);
  if (tab === 'honor') await waitFor(`!!document.querySelector('#menu-body .board-row.me')`, 5000, 'tableau d’honneur reçu du serveur');
  await shot(`03d-menu-${tab}`);
  await auditLayout(`menu ${tab}`);
}
await escape();
await waitFor(`!document.querySelector('#menu-body')`, 5000, 'menu fermé');

step('foyer depuis le menu');
await evalJs(`document.querySelector('#btn-menu').click(), document.querySelector('#game-menu [data-tab]').click(), document.querySelector('#m-home').click(), true`);
await waitFor(`(() => { const m = document.querySelector('#hud-modal'); return !document.querySelector('#menu-body') && m && !m.hidden && m.querySelectorAll('[data-build]').length === 4; })()`, 5000, 'foyer ouvert, quatre pièces à construire');
await shot('03e-foyer');
await auditLayout('foyer');
await escape();
await waitFor(`document.querySelector('#hud-modal')?.hidden === true`, 5000, 'foyer fermé');

step('déplacement vers le maire');
// Indépendant du débit d'images. Le serveur fait marcher le joueur jusqu'à l'image qui suit le
// relâchement (6 unités par seconde) et le maire n'est à portée que sur 8 unités. Donc :
// - la page relâche Z à l'image près (décidé d'ici, ce serait un aller-retour CDP plus tard) dès que le
//   jeu propose « Parler », 120 ms plus tard quand les images sont rapides pour entrer franchement ;
// - après l'arrêt, le verdict (« Parler » ou non) doit tenir 3 images et 1 s : sur une page qui rame, la
//   position du serveur peut arriver plusieurs images après l'arrêt ;
// - sinon (le maire est dépassé), un appui d'une seule image en arrière, au plus 3 fois.
// shortcut: au-delà de 1,3 s par image, une seule image de marche dépasse les 8 unités et l'étape échoue,
// y revenir si le smoke doit passer sur une machine plus chargée (PNJ de test à portée dès l'apparition).
{
  const walk = `window.__walk`;
  await evalJs(`(() => {
    const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k, code: 'Key' + k.toUpperCase(), bubbles: true }));
    const near = () => { const b = document.querySelector('#hud-interact'); return b?.dataset.on === 'true' && /Aldric/.test(b.textContent); }; // d'autres habitants sont à portée en chemin
    const w = ${walk} = { state: 'aller', frames: 0, back: 0, ms: 0, walk: '', longest: 0 };
    const t0 = performance.now();
    let last = t0, seenAt = 0, stopAt = 0, stopFrames = 0, lastNear = null;
    key('keydown', 'z');
    const tick = (now) => {
      if (w.state === 'fin' || w.state === 'échec') return;
      const frameMs = now - last;
      last = now;
      w.frames++;
      w.ms = Math.round(now - t0);
      if (w.state === 'aller') w.longest = Math.max(w.longest, Math.round(frameMs));
      if (w.state === 'aller' && near() && !seenAt) seenAt = now;
      const release = w.state === 'recul' || (w.state === 'aller' && seenAt && (frameMs >= 120 || now - seenAt >= 120));
      if (release) {
        if (w.state === 'aller') w.walk = w.frames + ' images / ' + w.ms + ' ms';
        key('keyup', w.state === 'aller' ? 'z' : 's'); w.state = 'pose'; lastNear = null;
      }
      else if (w.state === 'pose') {
        const n = near();
        if (n !== lastNear) { lastNear = n; stopFrames = 0; stopAt = now; } // la position a encore changé : on repart
        else if (++stopFrames >= 3 && now - stopAt >= 1000) { // même verdict depuis 3 images et 1 s : position du serveur reçue
          if (n) { w.state = 'fin'; return; }
          if (w.back === 3) { w.state = 'échec'; return; }
          w.back++;
          key('keydown', 's'); w.state = 'recul'; // relâchée à l'image suivante : une image de marche
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;
  })()`);
  const late = await waitFor(`['fin', 'échec'].includes(${walk}.state)`, 30000, 'arrivée à portée du maire').then(() => '', () => ', délai dépassé');
  // Jamais de touche restée enfoncée
  await evalJs(`(() => { const w = ${walk}; if (w.state !== 'fin') w.state = 'échec'; for (const k of ['z', 's']) window.dispatchEvent(new KeyboardEvent('keyup', { key: k, code: 'Key' + k.toUpperCase(), bubbles: true })); return true; })()`);
  const w = await evalJs(walk);
  console.log(`  marche : Z relâchée après ${w.walk || '—'} (image la plus longue : ${w.longest} ms), à portée après ${w.frames} images / ${w.ms} ms, ${w.back} appui(s) en arrière`);
  if (w.state !== 'fin') {
    await shot('04-perdu');
    throw new Error(`le maire reste hors de portée après ${w.back} appuis en arrière (${w.frames} images${late})`);
  }
}
{
  // Son étiquette flotte au-dessus de lui, donc non loin du centre de l'écran où se tient le joueur
  const tag = await evalJs(`(() => { const r = [...document.querySelectorAll('.npc-label')].find((e) => /Aldric/.test(e.textContent))?.getBoundingClientRect(); return r ? [(r.left + r.width / 2) / innerWidth, r.bottom / innerHeight] : null; })()`);
  console.log(`  étiquette du maire : ${JSON.stringify(tag)}`);
  if (!tag || tag.some((v) => v < 0.15 || v > 0.85)) errors.push(`étiquette du maire absente ou loin de lui : ${JSON.stringify(tag)}`);
}
await shot('04-near-npc');
await auditLayout('near-npc');

step('dialogue PNJ + acceptation de quête');
await waitFor(`document.querySelector('#hud-interact')?.dataset.on === 'true'`, 8000, 'bouton Parler');
await evalJs(`document.querySelector('#hud-interact').click(), true`);
await waitFor(`(() => { const m = document.querySelector('#hud-modal'); return m && !m.hidden && /Maire Aldric/.test(m.textContent); })()`, 5000, 'dialogue du maire');
await shot('05-dialogue');
await auditLayout('dialogue');
await waitFor(`!!document.querySelector('#hud-modal [data-accept]')`, 5000, 'bouton accepter');
await evalJs(`document.querySelector('#hud-modal [data-accept]').click(), true`);
await waitFor(`!!document.querySelector('#hud-tracker .tq') && !/On a besoin de toi/.test(document.querySelector('#hud-tracker').textContent)`, 8000, 'quête suivie à la place de la piste').catch(async (e) => {
  console.error(`  notifications : ${JSON.stringify(await evalJs(`[...document.querySelectorAll('#hud-toasts .toast')].map((t) => t.textContent)`).catch(() => null))}`); // le refus du serveur, s'il y en a un
  throw e;
});
await shot('06-quest-accepted');
await auditLayout('quest-accepted');
await evalJs(`document.querySelector('#hud-modal .close')?.click(), true`);

// --- 5) verdict ---
const reportUrl = REPORT_URL || (!WEB_URL ? `http://127.0.0.1:${GAME_PORT}/bots/report` : '');
if (reportUrl) {
  const report = await (await fetch(reportUrl, { signal: AbortSignal.timeout(10_000) })).json();
  console.log(`\nBots habitants visibles côté serveur : ${report.bots?.length ?? 0} (${(report.bots ?? []).map((b) => b.name).join(', ')})`);
  if ((report.bots ?? []).length === 0) errors.push('aucun bot habitant dans le rapport serveur');
} else {
  console.log('\n(rapport des bots non vérifié : REPORT_URL non fourni)');
}
if (errors.length > 0) {
  console.error(`\nSMOKE NAVIGATEUR ÉCHEC (${errors.length} erreur(s)) :`);
  for (const e of errors.slice(0, 20)) console.error(`  - ${e}`);
  await finish(1);
} else {
  console.log(`\nOK smoke navigateur : ${steps.length} étapes, HUD + connexion + prologue + journal + carte + chat + menu + foyer + déplacement + dialogue + quête, mise en page vérifiée à chaque étape.`);
  await finish(0);
}
