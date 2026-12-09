// Collecte du rapport des bots HABITANTS (ils jouent 24/7 dans le serveur) SANS
// lancer de session de jeu : job court (~20 s), parallèle aux autres workflows.
// Le rapport est écrit dans bot-reports/<stamp>-collect/summary.json au format
// attendu par le triage AI (anomalies, bots, inGame…).
//
// Usage : node scripts/bots/collect.mjs
// Env : REPORT_URL (défaut : dérivé de WS_URL, sinon le socket de prod), REPORT_DIR.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** URL du rapport : REPORT_URL explicite, sinon dérivée de WS_URL, sinon prod. */
function resolveReportUrl() {
  if (process.env.REPORT_URL) return process.env.REPORT_URL;
  const wsUrl = process.env.WS_URL;
  if (wsUrl) {
    try {
      const u = new URL(wsUrl);
      return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}/bots/report`;
    } catch { /* retombe sur la prod */ }
  }
  return 'https://mmorpg-socket.sitizstorm.workers.dev/bots/report';
}

const REPORT_URL = resolveReportUrl();
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const reportDir = resolve(root, process.env.REPORT_DIR ?? `bot-reports/${stamp}-collect`);
mkdirSync(reportDir, { recursive: true });

let collected = null;
let error = null;
for (let attempt = 1; attempt <= 3; attempt += 1) {
  try {
    const res = await fetch(REPORT_URL, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    collected = await res.json();
    error = null;
    break;
  } catch (e) {
    error = String(e?.message ?? e);
    if (attempt < 3) await delay(2000 * attempt);
  }
}

// Les anomalies du serveur deviennent des anomalies de session (préfixées).
const anomalies = (collected?.anomalies ?? []).map((a) => ({ ...a, type: `ingame:${a.type}` }));
const bots = Array.isArray(collected?.bots) ? collected.bots : [];

const summary = {
  startedAt: stamp,
  durationMs: 0,
  status: error ? 'error' : 'collected',
  fatal: error,
  mode: 'collect',
  source: REPORT_URL,
  botsPlanned: 0,
  botsConnected: 0,
  coverage: {
    inGameBots: bots.length > 0,
    ok: !error && bots.length > 0,
  },
  anomalyCount: anomalies.length,
  anomalies,
  inGame: collected
    ? { server: collected.server, uptimeMs: collected.uptimeMs, world: collected.world, bots, anomalies: collected.anomalies ?? [] }
    : null,
  bots: [],
};

writeFileSync(resolve(reportDir, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`Rapport collecté : ${bots.length} bot(s) habitant(s) depuis ${REPORT_URL}${error ? ` (ERREUR : ${error})` : ''} -> ${reportDir}`);
for (const a of anomalies.slice(0, 10)) console.log(`  [${a.type}] ${a.detail}`);
// Un endpoint injoignable est un échec visible (le rapport d'erreur est quand même publié par le workflow).
process.exitCode = error ? 1 : 0;
