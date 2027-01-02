// Test de charge : N clients WebSocket simulés contre le serveur Node, en protocole v1 ou v2.
// Usage : npm run build -w server && npm run loadtest -- --proto 2 --clients 300 --bots 200 --seconds 20
// Options : --proto 1|2 (2) · --clients N (100) · --bots N (0) · --seconds S (12) · --spread
//   (les clients marchent d'abord chacun dans sa direction pour se disperser) · --mobs N (harde
//   gonflée jusqu'à N monstres) · --port P (2967) · --server chemin (server/dist/index.js)
//   Seuils, code de sortie 1 s'ils sont dépassés ou si un client a été déconnecté :
//   --max-kb-per-client X · --max-tick-avg-ms Y
// Sortie : une ligne JSON. Mesures sur la fenêtre `--seconds` : Ko/s et messages/s descendants par
// client, messages montants, durée de tick (/bots/report), temps CPU du processus serveur.
// Hors `npm run ci` : les chiffres dépendent de la machine (cf. docs/TESTING.md).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import WebSocket from 'ws';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes(`--${k}`);
const PROTO = Number(arg('proto', '2'));
const N = Number(arg('clients', '100'));
const SEC = Number(arg('seconds', '12'));
const PORT = arg('port', '2967');
const BOTS = arg('bots', '0');
const MOBS = arg('mobs', '');
const SPREAD = flag('spread');
const MAX_KB = Number(arg('max-kb-per-client', 'NaN'));
const MAX_TICK = Number(arg('max-tick-avg-ms', 'NaN'));
const V1_SEND_HZ = 30; // le client v1 renvoie son entrée 30 fois par seconde tant qu'il bouge
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round1 = (v) => Math.round(v * 10) / 10;

const srv = spawn('node', [resolve(root, arg('server', 'server/dist/index.js'))], {
  env: { ...process.env, PORT, BOTS_IN_GAME: BOTS, LOADTEST_MOBS: MOBS, DATA_DIR: '' },
  stdio: 'ignore',
});
const stop = () => { try { srv.kill('SIGTERM'); } catch { /* noop */ } };
process.on('exit', stop);
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));
await sleep(1500);

/** Secondes CPU (utilisateur + système) consommées par le processus serveur. */
const cpuSec = () => {
  const f = readFileSync(`/proc/${srv.pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(f[11]) + Number(f[12])) / 100;
};
const rssMb = () => Number(readFileSync(`/proc/${srv.pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)?.[1] ?? 0) / 1024;
const report = async () => (await fetch(`http://127.0.0.1:${PORT}/bots/report`)).json();

const clients = [];
let bytes = 0, msgs = 0, closed = 0, sentInputs = 0, sentAll = 0;
const byType = new Map(); // client 0 seulement : répartition par type de message
const byPart = new Map(); // client 0, v2 : octets par champ des snapshots `s` (me, p, pn, m, d…)
for (let i = 0; i < N; i += 1) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { perMessageDeflate: false, skipUTF8Validation: true });
  // `players`/`mobs` : entités suivies (v2, un client sur dix) pour chiffrer le voisinage.
  const c = { ws, seq: 0, dx: 0, dz: 0, turnAt: 0, attackAt: 0, pingAt: 0, moving: false, players: new Set(), mobs: new Set() };
  ws.on('open', () => ws.send(JSON.stringify(PROTO === 2 ? { t: 'hello', name: `Charge${i}`, v: 2 } : { t: 'hello', name: `Charge${i}` })));
  ws.on('message', (raw) => {
    const data = /** @type {Buffer} */ (raw); // binaryType par défaut ('nodebuffer') : toujours un Buffer
    bytes += data.length; msgs += 1;
    if (i === 0) {
      const t = /"t":"(\w+)"/.exec(data.toString('latin1', 0, 40))?.[1] ?? '?';
      const e = byType.get(t) ?? { n: 0, bytes: 0 };
      e.n += 1; e.bytes += data.length; byType.set(t, e);
    }
    if (PROTO === 2 && i % 10 === 0) {
      const m = JSON.parse(data.toString());
      if (m.t !== 's') return;
      if (i === 0) for (const [k, v] of Object.entries(m)) byPart.set(k, (byPart.get(k) ?? 0) + JSON.stringify(v).length + k.length + 4);
      for (const e of m.pn ?? []) c.players.add(e[0]);
      for (const id of m.pg ?? []) c.players.delete(id);
      for (const e of m.mn ?? []) c.mobs.add(e[0]);
      for (const id of m.mg ?? []) c.mobs.delete(id);
    }
  });
  ws.on('close', () => { closed += 1; });
  ws.on('error', () => { /* close suit */ });
  clients.push(c);
  if (i % 25 === 24) await sleep(60); // connexions étalées
}
// Machine chargée : certaines sockets s'ouvrent plusieurs secondes plus tard (30 s au plus).
for (let t = 0; t < 300 && clients.some((c) => c.ws.readyState === WebSocket.CONNECTING); t += 1) await sleep(100);
await sleep(2000);

const send = (c, msg, isInput) => {
  if (c.ws.readyState !== WebSocket.OPEN) return; // jamais ouverte ou déjà fermée : absente de `connected`, seuils en échec
  c.ws.send(msg); sentAll += 1; if (isInput) sentInputs += 1;
};
const input = (c) => send(c, JSON.stringify({ t: 'input', dx: c.dx, dz: c.dz, seq: ++c.seq }), true);

if (SPREAD) {
  // Dispersion : chaque client sort par l'une des quatre portes (tout droit, les maisons l'arrêteraient), puis s'écarte,
  // d'autant plus longtemps que son rang est élevé, pour couvrir un disque de ~90 u. Les zones verrouillées en arrêtent certains.
  const head = (c, a) => { c.dx = Math.cos(a); c.dz = Math.sin(a); input(c); };
  const outMs = 3200, walkMs = (i) => Math.max(outMs, Math.sqrt((i + 0.5) / N) * 15_000);
  clients.forEach((c, i) => {
    const gate = (i % 4) * Math.PI / 2;
    head(c, gate + 0.04); // d'un cheveu de biais : le maire se tient dans l'axe de la porte nord
    setTimeout(() => head(c, gate + (((i * 0.618) % 1) - 0.5) * 2.1), outMs);
    setTimeout(() => { c.dx = 0; c.dz = 0; input(c); }, walkMs(i));
  });
  await sleep(15_500);
}

// Jeu : 80 % des clients bougent (changement de direction toutes les 1 à 3 s), attaque toutes les ~700 ms.
// v1 : entrée renvoyée 30 fois par seconde en mouvement. v2 : entrée seulement au changement, ping toutes les secondes.
const drive = setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (c.ws.readyState !== WebSocket.OPEN) continue;
    if (now >= c.turnAt) {
      c.turnAt = now + 1000 + Math.random() * 2000;
      c.moving = Math.random() < 0.8;
      const a = Math.random() * Math.PI * 2;
      c.dx = c.moving ? Math.cos(a) : 0; c.dz = c.moving ? Math.sin(a) : 0;
      input(c);
    } else if (PROTO !== 2 && c.moving) input(c);
    if (now >= c.attackAt) { c.attackAt = now + 600 + Math.random() * 200; send(c, '{"t":"attack","ability":"basic"}', false); }
    if (PROTO === 2 && now >= c.pingAt) { c.pingAt = now + 1000; send(c, `{"t":"ping","ts":${now}}`, false); }
  }
}, 1000 / V1_SEND_HZ);

await sleep(2500); // montée en régime (le rapport du serveur est gardé 1 s)
const rep0 = await report();
const b0 = bytes, m0 = msgs, i0 = sentInputs, a0 = sentAll, cpu0 = cpuSec(), t0 = Date.now();
for (const e of byType.values()) { e.n = 0; e.bytes = 0; }
byPart.clear();
await sleep(SEC * 1000);
const wall = (Date.now() - t0) / 1000;
const cpu = cpuSec() - cpu0;
const down = { bytes: bytes - b0, msgs: msgs - m0, inputs: sentInputs - i0, all: sentAll - a0 };
const connected = clients.filter((c) => c.ws.readyState === WebSocket.OPEN).length;
clearInterval(drive);
await sleep(1100);
const rep1 = await report();
const ticks = Math.max(1, rep1.tick - rep0.tick);
const sample = clients.filter((_, i) => PROTO === 2 && i % 10 === 0);
const avg = (list, f) => (list.length ? round1(list.reduce((sum, c) => sum + f(c), 0) / list.length) : null);
const per = (v) => round1(v / wall / Math.max(1, connected));

const res = {
  proto: PROTO, clients: N, bots: Number(BOTS), mobs: rep1.world.mobs, spread: SPREAD,
  connected, closed, seconds: round1(wall),
  kbPerClientPerSec: Math.round(down.bytes / wall / Math.max(1, connected) / 10.24) / 100,
  totalMbPerSec: Math.round(down.bytes / wall / 10485.76) / 100,
  msgsPerClientPerSec: per(down.msgs),
  inputsPerClientPerSec: per(down.inputs),
  upMsgsPerClientPerSec: per(down.all),
  // Fenêtre de mesure (les ticks de la fenêtre incluent ~1 s après l'arrêt des entrées).
  tickAvgMs: Math.round((rep1.perf.tickAvgMs * rep1.tick - rep0.perf.tickAvgMs * rep0.tick) / ticks * 100) / 100,
  slowTicks: rep1.perf.slowTicks - rep0.perf.slowTicks,
  // Depuis le démarrage du serveur (connexions et dispersion comprises).
  tickMaxMsSinceStart: rep1.perf.tickMaxMs,
  serverCpuPct: round1(cpu / wall * 100),
  serverCpuMsPerTick: Math.round(cpu / (wall * 20) * 100000) / 100,
  serverRssMb: Math.round(rssMb()),
  nearbyPlayersAvg: avg(sample, (c) => c.players.size),
  nearbyMobsAvg: avg(sample, (c) => c.mobs.size),
  byType: Object.fromEntries([...byType].map(([t, e]) => [t, { perSec: round1(e.n / wall), avgBytes: e.n ? Math.round(e.bytes / e.n) : 0 }])),
  // Client 0, v2 : octets par seconde de chaque champ des snapshots.
  bytesPerSecByPart: PROTO === 2 ? Object.fromEntries([...byPart].map(([k, v]) => [k, Math.round(v / wall)])) : undefined,
  wsRateLimited: rep1.perf.wsRateLimited,
};
const failed = [];
if (res.kbPerClientPerSec > MAX_KB) failed.push(`kbPerClientPerSec ${res.kbPerClientPerSec} > ${MAX_KB}`);
if (res.tickAvgMs > MAX_TICK) failed.push(`tickAvgMs ${res.tickAvgMs} > ${MAX_TICK}`);
if (failed.length > 0 || !Number.isNaN(MAX_KB) || !Number.isNaN(MAX_TICK)) {
  if (closed > 0 || connected < N) failed.push(`${N - connected} client(s) déconnecté(s)`);
  res.failed = failed;
}
for (const c of clients) { try { c.ws.terminate(); } catch { /* noop */ } }
stop();
console.log(JSON.stringify(res));
process.exit(failed.length > 0 ? 1 : 0);
