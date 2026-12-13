// Collecte rapide du rapport des bots HABITANTS (simulation continue 0,5 Hz côté CF,
// cf. server/cloudflare/src/lifecycle.ts) SANS lancer de session de jeu : calcule le
// delta vs le dernier rapport connu, détecte les gels/lenteurs, normalise les
// anomalies (empreintes + fichiers suspects) et écrit summary.json + triage-digest.md
// pour alimenter bots.yml / ai-triage.yml.
//
// En pause quota éventuelle (503) ou monde arrêté, le rapport le dit
// (`paused: true` / quota) et la collecte NE fabrique PAS de fausses anomalies
// « tick gelé / bots immobiles ». Hors pause, les deltas sont réels (tick, kills…).
//
// Usage : node scripts/bots/collect.mjs
// Env : REPORT_URL, WS_URL, REPORT_DIR, PREV_REPORT_DIR (optionnel).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildTriageDigest, computeSnapshotDelta, evaluateTriageNeed,
  findPreviousSummary, normalizeAnomalies,
} from './triage-helper.mjs';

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
const reportName = basename(reportDir);
mkdirSync(reportDir, { recursive: true });

let collected = null;
let error = null;
let latencyMs = null;
let quotaPause = false;
for (let attempt = 1; attempt <= 3; attempt += 1) {
  const t0 = Date.now();
  try {
    const res = await fetch(REPORT_URL, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // Quota gratuit DO épuisé : état d'attente connu, pas une régression.
      // Cloudflare réinitialise à 00:00 UTC ; inutile de recréer une issue.
      if (res.status === 503 && /Exceeded allowed volume of requests|Durable Objects free tier/i.test(body)) {
        quotaPause = true;
        latencyMs = Date.now() - t0;
        try { collected = JSON.parse(body); } catch { collected = { ok: false, error: 'durable_object_unavailable', detail: body }; }
        error = null;
        break;
      }
      throw new Error(`HTTP ${res.status}${body ? ` — ${body.slice(0, 300)}` : ''}`);
    }
    collected = await res.json();
    latencyMs = Date.now() - t0;
    error = null;
    break;
  } catch (e) {
    latencyMs = Date.now() - t0;
    error = String(e?.message ?? e);
    if (attempt < 3) await delay(1500 * attempt);
  }
}

let prevEntry = null;
if (process.env.PREV_REPORT_DIR && existsSync(resolve(process.env.PREV_REPORT_DIR, 'summary.json'))) {
  try {
    prevEntry = {
      name: basename(process.env.PREV_REPORT_DIR),
      summary: JSON.parse(readFileSync(resolve(process.env.PREV_REPORT_DIR, 'summary.json'), 'utf8')),
    };
  } catch { /* ignore */ }
} else {
  prevEntry = findPreviousSummary(resolve(root, 'bot-reports'), reportName);
}

const rawAnomalies = [];
if (error) {
  rawAnomalies.push({ at: new Date().toISOString(), type: 'endpoint_unreachable', detail: `${REPORT_URL} (${error})`, severity: 'critical' });
} else if (latencyMs !== null && latencyMs > 3000) {
  rawAnomalies.push({ at: new Date().toISOString(), type: 'endpoint_slow', detail: `${REPORT_URL} a répondu en ${latencyMs} ms`, severity: 'warn' });
}
for (const a of collected?.anomalies ?? []) {
  rawAnomalies.push({ ...a, type: `ingame:${a.type}` });
}

const bots = Array.isArray(collected?.bots) ? collected.bots : [];
const paused = quotaPause || collected?.paused === true;
if (!error && !quotaPause && bots.length === 0) {
  rawAnomalies.push({ at: new Date().toISOString(), type: 'ingame_bots_absent', detail: `aucun bot habitant dans ${REPORT_URL}`, severity: 'critical' });
}

const normalizedBase = normalizeAnomalies(rawAnomalies);
const inGame = collected && !quotaPause
  ? {
      at: collected.at,
      server: collected.server,
      uptimeMs: collected.uptimeMs,
      tick: collected.tick,
      live: collected.live !== false,
      paused,
      simulation: { botsUntil: collected.botsUntil ?? 0, humanSockets: collected.humanSockets ?? 0, tickHz: collected.tickHz ?? null },
      world: collected.world,
      perf: collected.perf,
      combat: collected.combat,
      economy: collected.economy,
      coverage: collected.coverage,
      signals: collected.signals ?? [],
      balance: collected.balance,
      bots,
      anomalies: collected.anomalies ?? [],
    }
  : null;

// En pause (aucun joueur, hors fenêtre cron), l'uptime avance mais pas le tick :
// ce n'est PAS un gel. On ne calcule donc pas de delta ni d'alerte de stagnation.
const delta = paused ? null : computeSnapshotDelta(prevEntry, inGame, normalizedBase);
if (delta?.tickFrozen) {
  rawAnomalies.push({ at: new Date().toISOString(), type: 'ingame_tick_frozen', detail: `tick bloqué à ${collected?.tick} après +${Math.round(delta.uptimeDeltaMs / 1000)}s`, severity: 'critical' });
}
if (delta?.stalled) {
  rawAnomalies.push({ at: new Date().toISOString(), type: 'ingame_bots_stalled', detail: `bots immobiles/sans progression sur +${Math.round(delta.uptimeDeltaMs / 1000)}s`, severity: 'critical' });
}

const anomalies = normalizeAnomalies(rawAnomalies);
if (delta) {
  const prevPrints = new Set((prevEntry?.summary?.anomalies ?? []).map((a) => a.fingerprint ?? ''));
  const newlyDetected = anomalies.filter((a) => !prevPrints.has(a.fingerprint));
  delta.newAnomalyCount = newlyDetected.length;
  delta.newAnomalies = newlyDetected.map((a) => a.fingerprint);
}

const summary = {
  startedAt: stamp,
  durationMs: latencyMs ?? 0,
  latencyMs,
  status: error ? 'error' : quotaPause ? 'quota' : paused ? 'paused' : 'collected',
  paused,
  quotaExhausted: quotaPause,
  fatal: error,
  mode: 'collect',
  source: REPORT_URL,
  botsPlanned: 0,
  botsConnected: 0,
  inGameBotsCount: bots.length,
  coverage: {
    ...(collected?.coverage ?? {}),
    inGameBots: bots.length > 0,
    // En pause, l'absence de combat/progression récente est normale : seule la
    // présence des bots persistés est exigée.
    ok: !error && bots.length > 0,
  },
  anomalyCount: anomalies.length,
  anomalies,
  delta,
  inGame,
  bots: [],
};

const triageDecision = evaluateTriageNeed(summary);
summary.needsAiTriage = triageDecision.needsAiTriage;
summary.triageReasons = triageDecision.reasons;

writeFileSync(resolve(reportDir, 'summary.json'), JSON.stringify(summary, null, 2));
writeFileSync(resolve(reportDir, 'triage-digest.md'), buildTriageDigest(summary, reportName));

console.log(`Rapport collecté : ${bots.length} bot(s) habitant(s), ${latencyMs ?? '?'} ms depuis ${REPORT_URL}${error ? ` (ERREUR : ${error})` : ''}${quotaPause ? ' (quota DO gratuit épuisé, pause jusqu’à 00:00 UTC)' : ''} -> ${reportDir}`);
console.log(`Triage IA requis : ${triageDecision.needsAiTriage ? `OUI (${triageDecision.reasons.join(', ')})` : 'NON (système sain)'}`);
for (const a of anomalies.slice(0, 10)) console.log(`  [${a.severity ?? 'warn'}] [${a.type}] ${a.detail}`);
process.exitCode = error ? 1 : 0;
