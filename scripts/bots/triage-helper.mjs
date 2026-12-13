// Helpers purs de télémétrie, déduplication et préparation du triage AI
// pour scripts/bots/collect.mjs et scripts/bots/run.mjs (CLI en fin de fichier : bots.yml).

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** @type {[RegExp, string[]][]} */
const SUGGESTED_FILES_BY_TYPE = [
  [/mob|sanglier/, ['server/src/mobs.ts', 'server/cloudflare/src/mobs.ts']],
  [/boss/, ['server/src/combat.ts', 'server/src/engine.ts', 'server/cloudflare/src/engine.ts']],
  [/quest/, ['server/src/gameplay.ts', 'server/cloudflare/src/gameplay.ts', 'server/src/bots.ts']],
  [/ack|server_time|ping|spawn|duplicate|pos_nan|out_of_bounds/, ['server/src/engine.ts', 'server/cloudflare/src/engine.ts', 'server/src/movement.ts']],
  [/hp|dead|respawn|damage|xp_to_next/, ['server/src/combat.ts', 'server/src/engine.ts', 'server/cloudflare/src/engine.ts']],
  [/ingame_bots_stalled|ingame_tick_frozen|ingame_bots_absent/, ['server/src/bots.ts', 'server/cloudflare/src/index.ts']],
  [/endpoint_|coverage_gap/, ['scripts/bots/run.mjs', 'scripts/bots/collect.mjs']],
];

const CRITICAL_TYPES = new Set([
  'player_pos_nan', 'pos_nan', 'player_out_of_bounds', 'out_of_bounds',
  'player_hp_invalid', 'player_hp_out_of_range', 'hp_above_max', 'hp_negative',
  'dead_with_hp', 'alive_with_respawn', 'dead_mob_with_hp', 'mob_in_village',
  'mob_pos_nan', 'mob_out_of_bounds', 'mob_hp_invalid',
  'boss_pos_nan', 'boss_out_of_bounds', 'boss_hp_invalid',
  'duplicate_player_id', 'duplicate_mob_id', 'server_time_regression',
  'ack_seq_regression', 'self_missing', 'endpoint_unreachable', 'ingame_tick_frozen',
  'ingame_bots_stalled', 'ingame_report_missing',
  'bot_handler_crash',
]);

export function inferSuggestedFiles(type) {
  const normalized = String(type ?? '').replace(/^ingame:/, '').toLowerCase();
  for (const [re, files] of SUGGESTED_FILES_BY_TYPE) {
    if (re.test(normalized)) return files;
  }
  return ['server/src/bots.ts', 'scripts/bots/run.mjs'];
}

export function inferSeverity(a) {
  if (a?.severity) return a.severity;
  const normalized = String(a?.type ?? '').replace(/^ingame:/, '');
  return CRITICAL_TYPES.has(normalized) ? 'critical' : 'warn';
}

export function anomalyFingerprint(a) {
  const baseType = String(a?.type ?? 'unknown').trim();
  const detailNorm = String(a?.detail ?? '')
    .toLowerCase()
    .replace(/-?\d+(\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  const scope = a?.bot ? `@${String(a.bot).toLowerCase()}` : '';
  return `${baseType}${scope}:${detailNorm}`;
}

export function normalizeAnomalies(rawAnomalies = []) {
  const grouped = new Map();
  for (const raw of rawAnomalies) {
    const fingerprint = anomalyFingerprint(raw);
    const prev = grouped.get(fingerprint);
    if (prev) {
      prev.count += 1;
      if (raw.at && (!prev.lastAt || raw.at > prev.lastAt)) prev.lastAt = raw.at;
    } else {
      grouped.set(fingerprint, {
        ...raw,
        severity: inferSeverity(raw),
        fingerprint,
        count: raw.count ?? 1,
        lastAt: raw.at ?? null,
        suggestedFiles: raw.suggestedFiles ?? inferSuggestedFiles(raw.type),
      });
    }
  }
  return [...grouped.values()];
}

export function findPreviousSummary(botReportsRoot, currentDirName) {
  if (!existsSync(botReportsRoot)) return null;
  const dirs = readdirSync(botReportsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== currentDirName)
    .map((d) => d.name)
    .sort();
  for (let i = dirs.length - 1; i >= 0; i -= 1) {
    const file = join(botReportsRoot, dirs[i], 'summary.json');
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') return { name: dirs[i], summary: parsed };
    } catch { /* ignore rapport corrompu */ }
  }
  return null;
}

function sumBotsMetric(bots, selector) {
  let total = 0;
  for (const b of bots ?? []) total += Number(selector(b) ?? 0);
  return total;
}

export function computeSnapshotDelta(prevEntry, currInGame, currAnomalies = []) {
  const prevSummary = prevEntry?.summary;
  const prevInGame = prevSummary?.inGame;
  if (!prevInGame || !currInGame) return null;

  const currAt = Number(currInGame.at ?? 0);
  const prevAt = Number(prevInGame.at ?? 0);
  const prevTimestamp = prevAt > 0 ? prevAt : Date.parse(prevSummary.startedAt ?? '');
  const dtMs = currAt > 0 && Number.isFinite(prevTimestamp) ? Math.max(0, currAt - prevTimestamp) : 0;

  const prevTick = Number(prevInGame.tick ?? 0);
  const currTick = Number(currInGame.tick ?? 0);
  const deltaTicks = currTick - prevTick;
  const uptimeDeltaMs = Number(currInGame.uptimeMs ?? 0) - Number(prevInGame.uptimeMs ?? 0);

  const deltaKills = sumBotsMetric(currInGame.bots, (b) => b.kills) - sumBotsMetric(prevInGame.bots, (b) => b.kills);
  const deltaXp = sumBotsMetric(currInGame.bots, (b) => b.xp) - sumBotsMetric(prevInGame.bots, (b) => b.xp);
  const deltaGold = sumBotsMetric(currInGame.bots, (b) => b.gold) - sumBotsMetric(prevInGame.bots, (b) => b.gold);
  const deltaDeaths = sumBotsMetric(currInGame.bots, (b) => b.deaths) - sumBotsMetric(prevInGame.bots, (b) => b.deaths);
  const deltaDistance = sumBotsMetric(currInGame.bots, (b) => b.distance) - sumBotsMetric(prevInGame.bots, (b) => b.distance);

  const prevPrints = new Set((prevSummary.anomalies ?? []).map((a) => a.fingerprint ?? anomalyFingerprint(a)));
  const newAnomalies = currAnomalies.filter((a) => !prevPrints.has(a.fingerprint));

  const ticksPerSec = dtMs > 0 && deltaTicks >= 0 ? Math.round((deltaTicks / (dtMs / 1000)) * 100) / 100 : null;
  const stalled = uptimeDeltaMs >= 60_000
    && (currInGame.bots?.length ?? 0) > 0
    && deltaDistance === 0
    && deltaKills === 0
    && deltaXp === 0;
  const tickFrozen = uptimeDeltaMs >= 15_000 && Number(currInGame.uptimeMs ?? 0) > 15_000 && currTick > 0 && prevTick > 0 && deltaTicks === 0;

  return {
    against: prevEntry.name,
    dtMs,
    uptimeDeltaMs,
    deltaTicks,
    ticksPerSec,
    deltaKills,
    deltaXp,
    deltaGold,
    deltaDeaths,
    deltaDistance,
    newAnomalyCount: newAnomalies.length,
    newAnomalies: newAnomalies.map((a) => a.fingerprint),
    stalled,
    tickFrozen,
  };
}

/** Serveur de playtest jugé lent au-delà de ce temps CPU moyen par tick : 20 % du budget de 50 ms. */
export const SLOW_TICK_CPU_MS = 10;

/**
 * `server_tick_slow` jugé en temps CPU. Le moteur le lève en temps mur, que la charge de la
 * machine (runner partagé, autres travaux) gonfle sans que le serveur y soit pour rien.
 * `cpuMsPerTick` : temps CPU du processus serveur divisé par ses ticks ; inconnu (serveur
 * distant, pas de /proc) : le signal est retiré, faute de pouvoir le juger.
 */
export function judgeTickSignal(signals = [], cpuMsPerTick = null) {
  const kept = signals.filter((s) => s.code !== 'server_tick_slow');
  if (typeof cpuMsPerTick === 'number' && cpuMsPerTick > SLOW_TICK_CPU_MS) {
    kept.push({
      code: 'server_tick_slow',
      severity: 'warn',
      category: 'perf',
      summary: `Serveur lent : ${cpuMsPerTick} ms de CPU par tick en moyenne (seuil ${SLOW_TICK_CPU_MS} ms)`,
      evidence: `serverCpuMsPerTick=${cpuMsPerTick}`,
      suggestedFiles: ['server/src/engine.ts', 'server/cloudflare/src/engine.ts'],
    });
  }
  return kept;
}

export function evaluateTriageNeed(summary) {
  // Monde en pause volontaire (aucun joueur, hors fenêtre cron) : rien à trier.
  // Le rapport reste publié pour garder la télémétrie, mais aucune alarme ne tourne.
  if (summary.paused === true) return { needsAiTriage: false, reasons: [] };

  const reasons = [];
  if (summary.mode !== 'collect') reasons.push(`mode=${summary.mode}`);
  if (summary.fatal) reasons.push('fatal_error');
  if (summary.status !== 'ok' && summary.status !== 'collected' && summary.status !== 'paused') reasons.push(`status=${summary.status}`);

  const anomalies = summary.anomalies ?? [];
  const newAnomalies = summary.delta?.newAnomalyCount ?? anomalies.length;
  if (anomalies.length > 0 && newAnomalies > 0) reasons.push(`new_anomalies:${newAnomalies}`);
  else if (anomalies.some((a) => a.severity === 'critical')) reasons.push('critical_anomalies_present');

  const warnSignals = (summary.inGame?.signals ?? []).filter((s) => s.severity === 'warn');
  if (warnSignals.length > 0) reasons.push(`warn_signals:${warnSignals.map((s) => s.code).join(',')}`);
  if (summary.delta?.stalled) reasons.push('bots_stalled');
  if (summary.delta?.tickFrozen) reasons.push('tick_frozen');

  return {
    needsAiTriage: reasons.length > 0,
    reasons,
  };
}

/**
 * Délai maximum entre deux sessions de playtest quotidiennes : 12 h.
 * Le monde CF tourne en continu (bots à 0,5 Hz), mais seuls les bots clients
 * d'une session playtest jouent comme de vrais joueurs (parcours complet) —
 * deux sessions par jour donnent un rapport riche et un triage par demi-journée
 * (les propositions restent bornées par le prompt : jamais deux à moins de 12 h).
 */
export const DAILY_SESSION_MS = 12 * 3600_000;
/** Attente minimum avant de retenter un triage qui vient d'échouer (pas de tempête de sessions). */
export const TRIAGE_RETRY_MS = 4 * 3600_000;
/** Titre d'un run de bots.yml en mode playtest (`run-name` du workflow). */
export const PLAYTEST_RUN_TITLE = 'Bots (playtest)';

/** Âge du plus récent run de triage validant `match` ; `Infinity` s'il n'y en a aucun. */
function ageOfLastRun(runs, match, nowMs) {
  const times = runs.filter(match).map((r) => Date.parse(r.createdAt)).filter(Number.isFinite);
  return times.length === 0 ? Infinity : nowMs - Math.max(...times);
}

/**
 * Décide ce que la collecte (bots.yml) déclenche. Un monde en pause (`paused`) n'est
 * pas une anomalie, mais il ne doit pas éteindre le pipeline : les crons GitHub sont
 * souvent abandonnés : seul un triage sur un rapport de playtest (toujours forcé)
 * repousse la session quotidienne. Un triage de collecte peut être court-circuité.
 * `playtests` = runs de bots.yml : une session plantée (run rouge) n'est pas une session
 * faite, même si le triage de son rapport a réussi, et une session en cours n'est pas doublée.
 */
export function decideCollectTrigger({ force, needsAiTriage, reasons = [], runs = [], playtests = [], nowMs = Date.now() }) {
  if (force) return { trigger: 'triage', force: true, reason: 'forçage manuel' };
  if (needsAiTriage) {
    return { trigger: 'triage', force: false, reason: reasons.length ? `signal détecté (${reasons.join(', ')})` : 'signal détecté' };
  }

  const sessions = playtests.filter((p) => p.displayTitle === PLAYTEST_RUN_TITLE);
  const crashed = new Set(sessions.filter((p) => p.conclusion === 'failure').map((p) => String(p.databaseId)));
  // Les rapports de playtest portent l’horodatage et le numéro du run, sans suffixe -collect.
  const playtestRuns = runs.filter((r) => {
    const runId = /^AI triage \(\d{4}(-\d{2}){2}T\d{2}(-\d{2}){2}-(\d+)\)$/.exec(r.displayTitle ?? '')?.[3];
    return runId !== undefined && !crashed.has(runId);
  });
  const sinceOk = ageOfLastRun(playtestRuns, (r) => r.conclusion === 'success', nowMs);
  if (sinceOk < DAILY_SESSION_MS) {
    return { trigger: 'none', reason: `rapport sain, dernier triage de playtest réussi il y a ${Math.floor(sinceOk / 3_600_000)} h` };
  }
  if (runs.some((r) => r.status !== 'completed')) {
    return { trigger: 'none', reason: 'triage déjà en cours' };
  }
  if (sessions.some((p) => p.status !== 'completed')) {
    return { trigger: 'none', reason: 'session de playtest déjà en cours' };
  }
  const sinceAttempt = Math.min(
    ageOfLastRun(playtestRuns, (r) => r.conclusion !== 'cancelled', nowMs),
    ageOfLastRun(sessions, (p) => p.conclusion !== 'cancelled', nowMs),
  );
  if (sinceAttempt < TRIAGE_RETRY_MS) {
    return { trigger: 'none', reason: `rapport sain, dernier essai de session de playtest il y a ${Math.floor(sinceAttempt / 3_600_000)} h` };
  }
  return {
    trigger: 'playtest',
    reason: Number.isFinite(sinceOk) ? `session quotidienne : ${Math.floor(sinceOk / 3_600_000)} h sans triage de playtest réussi` : 'session quotidienne : aucun triage de playtest réussi',
  };
}

/**
 * Constats d'équilibrage : un par indicateur hors de sa fourchette dans le `balance.json` de la simulation
 * (`checks`, écrits par server/src/sim.ts), avec la constante à bouger et son pas
 * (scripts/bots/balance-targets.json) et la commande qui reproduit la mesure. Seule la simulation juge :
 * la télémétrie `inGame.balance` d'un rapport n'en produit jamais.
 * @param {{ scenario?: string, options?: { worlds: number, bots: number, hours: number, seed: number, stagger?: number }, checks?: { id: string, path: string, value: number | null, min?: number, max?: number, ok: boolean | null }[] }} sim
 * @param {{ targets?: { id: string, label: string, constant: string, step: string }[] }} targets
 */
export function balanceFindings(sim, targets) {
  const byId = new Map((targets?.targets ?? []).map((t) => [t.id, t]));
  const o = sim?.options;
  const command = o ? `npm run sim -- --worlds ${o.worlds} --bots ${o.bots} --hours ${o.hours} --seed ${o.seed}${o.stagger ? ` --stagger ${o.stagger}` : ''}` : 'npm run sim';
  return (Array.isArray(sim?.checks) ? sim.checks : []).filter((c) => c?.ok === false).map((c) => {
    const t = byId.get(c.id);
    const range = c.min != null && c.max != null ? `${c.min} à ${c.max}` : c.min != null ? `≥ ${c.min}` : `≤ ${c.max}`;
    return {
      id: c.id, path: c.path, value: c.value, range,
      label: t?.label ?? c.id, constant: t?.constant ?? 'inconnue', step: t?.step ?? '—', scenario: sim?.scenario ?? 'solo', command,
    };
  });
}

export function buildTriageDigest(summary, reportName = '') {
  const { needsAiTriage, reasons } = evaluateTriageNeed(summary);
  const lines = [];
  lines.push(`# Digest Triage — ${reportName || summary.startedAt}`);
  lines.push(`- Mode: \`${summary.mode}\` | Statut: \`${summary.status}\` | Besoin triage IA: **${needsAiTriage ? 'OUI' : 'NON'}** (${reasons.join(', ') || 'système sain'})`);
  if (summary.paused) lines.push('- Monde en pause : aucun joueur connecté, hors fenêtre de simulation cron. Aucune alarme DO ne tourne.');
  if (summary.quotaExhausted) lines.push('- **Quota gratuit Durable Objects épuisé** : l’endpoint répond 503 jusqu’à la réinitialisation Cloudflare (00:00 UTC). Aucun triage pour éviter les doublons.');
  if (summary.inGame?.simulation) {
    const sim = summary.inGame.simulation;
    lines.push(`- Simulation: tick ${sim.tickHz ?? 0} Hz, humains ${sim.humanSockets ?? 0}, fenêtre jusqu'à ${sim.botsUntil ? new Date(sim.botsUntil).toISOString() : '—'}`);
  }
  if (summary.latencyMs != null) lines.push(`- Latence endpoint: **${summary.latencyMs} ms**`);
  if (summary.fatal) lines.push(`- Erreur fatale: \`${summary.fatal.slice(0, 200)}\``);

  const cov = summary.coverage ?? {};
  const trueCov = Object.entries(cov).filter(([, v]) => v === true).map(([k]) => k);
  const falseCov = Object.entries(cov).filter(([, v]) => v === false).map(([k]) => k);
  lines.push(`- Couverture OK: ${trueCov.join(', ') || 'aucune'}${falseCov.length ? ` | Manquante: ${falseCov.join(', ')}` : ''}`);

  if (summary.inGame) {
    const ig = summary.inGame;
    lines.push(`- Serveur \`${ig.server}\`: uptime ${Math.round((ig.uptimeMs ?? 0) / 1000)}s, tick ${ig.tick ?? '?'}, joueurs ${ig.world?.players ?? '?'}, bots ${ig.bots?.length ?? 0}, mobs ${ig.world?.mobs ?? '?'}, boss ${ig.world?.bossEnabled ? 'actif' : 'désactivé'}`);
    if (ig.world?.bossEnabled === false) lines.push("- Boss **volontairement désactivé** (décision propriétaire) : couverture `boss*` manquante attendue, ne pas reproposer l'activation.");
    if (ig.perf) {
      const cpu = typeof ig.serverCpuMsPerTick === 'number' ? `, CPU ${ig.serverCpuMsPerTick} ms/tick` : '';
      lines.push(`- Perf tick (temps mur, charge de la machine comprise): avg ${ig.perf.tickAvgMs}ms, max ${ig.perf.tickMaxMs}ms, lents ${ig.perf.slowTicks}${cpu}, pic joueurs ${ig.perf.wsPeakPlayers}, WS invalides ${ig.perf.wsInvalidMsgs}`);
    }
    if (ig.balance) {
      // Télémétrie des bots de référence (bots.ts) : en production elle ne juge rien, la simulation seule juge (docs/GAMEPLAY.md).
      const b = ig.balance;
      lines.push(`- Équilibrage, indicatif (${b.bots} bot(s) de référence, ${b.hours} h-bot ; seule la simulation juge, docs/GAMEPLAY.md): ${b.xpPerHour} XP/h, ${b.killsPerHour} kills/h, ${b.deathsPerHour} morts/h, niveau 10 en ${b.level10H ?? '—'} h, ${b.lives} renaissance(s), ${b.stuck} blocage(s)`);
    }
    if (ig.economy) {
      const hoarded = ig.economy.topHoardedItem ? `${ig.economy.topHoardedItem.id} max ×${ig.economy.topHoardedItem.maxStack}` : 'aucun';
      lines.push(`- Économie/Combat: ${ig.combat?.kills ?? 0} kills, ${ig.combat?.deaths ?? 0} morts, ${ig.combat?.skills ?? 0} compétences, ${ig.combat?.dodges ?? 0} esquives, ${ig.economy.shopBuys ?? 0} achats, ${ig.economy.totalGold ?? 0} or (${hoarded})`);
    }
  }

  if (summary.delta) {
    const d = summary.delta;
    lines.push(`- Delta vs \`${d.against}\` (+${Math.round(d.uptimeDeltaMs / 1000)}s): Δticks=${d.deltaTicks}, Δkills=${d.deltaKills}, Δxp=${d.deltaXp}, Δgold=${d.deltaGold}, Δmorts=${d.deltaDeaths}, Δdist=${d.deltaDistance}`);
  }

  if ((summary.anomalies ?? []).length > 0) {
    lines.push('', '## Anomalies dédupliquées');
    for (const a of summary.anomalies.slice(0, 12)) {
      lines.push(`- [${a.severity ?? 'warn'}] \`${a.type}\` (×${a.count ?? 1}, fp=\`${a.fingerprint}\`): ${a.detail} → fichiers: ${(a.suggestedFiles ?? []).join(', ')}`);
    }
  } else {
    lines.push('', '## Anomalies: aucune (0)');
  }

  const signals = summary.inGame?.signals ?? [];
  if (signals.length > 0) {
    lines.push('', '## Signaux système');
    for (const s of signals.slice(0, 8)) {
      lines.push(`- [${s.severity}] \`${s.code}\`: ${s.summary} (${s.evidence}) → ${(s.suggestedFiles ?? []).join(', ')}`);
    }
  }

  // Simulations du jour (jobs parallèles de la session), par scénario : constats, ou null sans résultat.
  if (summary.balanceFindings && typeof summary.balanceFindings === 'object') {
    lines.push('', '## Équilibrage : simulation du vrai moteur (seule elle juge)');
    for (const [scenario, found] of Object.entries(summary.balanceFindings)) {
      if (!Array.isArray(found)) lines.push(`- Scénario \`${scenario}\` : aucun résultat (simulation en échec ou trop longue).`);
      else if (found.length === 0) lines.push(`- Scénario \`${scenario}\` : tous les indicateurs mesurés sont dans leur fourchette.`);
      for (const f of Array.isArray(found) ? found : []) {
        lines.push(`- Scénario \`${scenario}\` : \`${f.id}\` · \`${f.path}\` = ${f.value} (fourchette ${f.range}) → constante : ${f.constant} ; pas : ${f.step} ; \`${f.command}\``);
      }
    }
  }

  return lines.join('\n') + '\n';
}

// --- CLI ---
// triage-helper.mjs attach-balance <dossier du rapport>
//   Joint à un rapport de session les simulations du jour posées à côté (`balance-<scénario>.json`) :
//   `summary.balanceFindings` (par scénario de balance-targets.json : constats, ou null sans résultat), digest réécrit.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, dir] = process.argv.slice(2);
  if (cmd !== 'attach-balance' || !dir) {
    console.error('usage : triage-helper.mjs attach-balance <dossier du rapport>');
    process.exit(2);
  }
  const read = (/** @type {string | URL} */ file) => JSON.parse(readFileSync(file, 'utf8'));
  const targets = read(new URL('balance-targets.json', import.meta.url));
  const summary = read(join(dir, 'summary.json'));
  summary.balanceFindings = Object.fromEntries(Object.keys(targets.scenarios).map((s) => {
    const file = join(dir, `balance-${s}.json`);
    return [s, existsSync(file) ? balanceFindings(read(file), targets) : null];
  }));
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  writeFileSync(join(dir, 'triage-digest.md'), buildTriageDigest(summary, basename(dir)));
  console.log(Object.entries(summary.balanceFindings).map(([s, f]) => `${s} : ${f ? `${f.length} constat(s)` : 'aucun résultat'}`).join(' · '));
}
