// Simulation d'équilibrage : le VRAI moteur (`GameEngine`) joué par ses bots de référence, à pas
// FIXE de 50 ms, horloge et hasard semés, sans réseau. Aucune règle de jeu ici : la simulation
// n'appelle que le moteur, puis compare ses indicateurs aux fourchettes versionnées.
//   npm run sim -- --worlds 12 --bots 1 --hours 9                               scénario A (solo), écrit balance.json
//   npm run sim -- --bots 100 --hours 4 --stagger 60 --out balance-foule.json   scénario B (foule)
// Méthode et lecture des indicateurs : docs/TESTING.md et docs/GAMEPLAY.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { GameEngine, type Anomaly } from './engine.js';
import { buildBalance, type BalanceInput, type BalanceReport } from './bots.js';

export interface SimOptions {
  /** Mondes indépendants (graine du monde k : seed × 1000 + k), bots par monde, heures simulées par monde. */
  worlds: number;
  bots: number;
  hours: number;
  seed: number;
  /** Arrivée échelonnée : un bot toutes les `stagger` secondes (0 = tous présents au départ). */
  stagger: number;
}

export interface SimResult {
  options: SimOptions;
  balance: BalanceReport;
  anomalies: Anomaly[];
  /**
   * Coût du moteur, seule partie non déterministe : temps CPU du processus pendant un pas (ms), sur toute
   * la simulation et sur sa dernière heure (le temps mur d'un pas compterait la charge de la machine).
   */
  perf: { steps: number; stepAvgMs: number; stepMaxMs: number; lastHourAvgMs: number; lastHourMaxMs: number; mobs: number; cpuS: number; wallS: number };
}

/** Une ligne de scripts/bots/balance-targets.json. */
export interface BalanceTarget {
  id: string;
  label: string;
  /** `solo` : un bot par monde (juge le jeu) ; `foule` : plusieurs (juge la densité et le partage). */
  scenario: 'solo' | 'foule';
  /** Chemins dans `balance` (ex. `zones.landes.deathsPerHour`) soumis à la même fourchette. */
  paths: string[];
  min?: number;
  max?: number;
  /** Le chemin n'est jugé que si cette autre valeur atteint `min` (ex. zone d'au moins 5 chasseurs). */
  when?: { path: string; min: number };
  /** La seule constante à bouger si l'indicateur sort, et de combien. */
  constant: string;
  step: string;
}

export interface TargetCheck { id: string; path: string; value: number | null; min?: number; max?: number; ok: boolean | null; }

const STEP_MS = 50;
/** Départ fixe (1er janvier 2026, midi UTC) : la simulation ne lit jamais l'horloge pour jouer. */
const T0 = Date.UTC(2026, 0, 1, 12);

/** Générateur à graine (mulberry32) : même graine, même partie. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function simulate(o: SimOptions): SimResult {
  const started = performance.now();
  const cpu0 = process.cpuUsage();
  const inputs: BalanceInput[] = [];
  const anomalies: Anomaly[] = [];
  const perf = { steps: 0, sum: 0, max: 0, lastSteps: 0, lastSum: 0, lastMax: 0, mobs: 0 };
  const end = T0 + Math.round(o.hours * 3_600_000);
  for (let k = 0; k < o.worlds; k += 1) {
    const engine = new GameEngine({ send() {} }, {
      server: 'node', bots: o.stagger > 0 ? Math.min(1, o.bots) : o.bots, bossEnabled: false, rng: seeded(o.seed * 1000 + k), now: T0,
      // Décision à chaque pas : en jeu (une tous les 4 ticks), une attaque attend jusqu'à 200 ms après la recharge.
      botDecideTicks: 1,
    });
    let present = o.stagger > 0 ? Math.min(1, o.bots) : o.bots;
    for (let now = T0 + STEP_MS; now <= end; now += STEP_MS) {
      if (present < o.bots && now - T0 >= present * o.stagger * 1000) {
        engine.addBot(now);
        present += 1;
      }
      const c0 = process.cpuUsage();
      engine.step(now, STEP_MS / 1000);
      const c = process.cpuUsage(c0);
      const ms = (c.user + c.system) / 1000;
      perf.steps += 1;
      perf.sum += ms;
      if (ms > perf.max) perf.max = ms;
      if (end - now < 3_600_000) {
        perf.lastSteps += 1;
        perf.lastSum += ms;
        if (ms > perf.lastMax) perf.lastMax = ms;
      }
    }
    const report = engine.report(end);
    inputs.push(engine.balance());
    anomalies.push(...report.anomalies);
    perf.mobs = Math.max(perf.mobs, report.world.mobs);
  }
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  const cpu = process.cpuUsage(cpu0);
  return {
    options: o,
    balance: buildBalance(inputs),
    anomalies,
    perf: {
      steps: perf.steps, stepAvgMs: r3(perf.sum / Math.max(1, perf.steps)), stepMaxMs: r3(perf.max),
      lastHourAvgMs: r3(perf.lastSum / Math.max(1, perf.lastSteps)), lastHourMaxMs: r3(perf.lastMax),
      mobs: perf.mobs, cpuS: Math.round((cpu.user + cpu.system) / 1e5) / 10,
      wallS: Math.round((performance.now() - started) / 100) / 10,
    },
  };
}

function valueAt(root: unknown, path: string): number | null {
  let v: unknown = root;
  for (const key of path.split('.')) v = v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Compare les indicateurs aux fourchettes du scénario. `ok: null` = non mesuré (jamais observé, ou condition `when` non remplie). */
export function checkTargets(balance: BalanceReport, targets: readonly BalanceTarget[], scenario: BalanceTarget['scenario']): TargetCheck[] {
  const out: TargetCheck[] = [];
  for (const t of targets) {
    if (t.scenario !== scenario) continue;
    for (const path of t.paths) {
      const value = valueAt(balance, path);
      const judged = value !== null && (!t.when || (valueAt(balance, t.when.path) ?? -Infinity) >= t.when.min);
      out.push({ id: t.id, path, value, min: t.min, max: t.max, ok: judged ? value >= (t.min ?? -Infinity) && value <= (t.max ?? Infinity) : null });
    }
  }
  return out;
}

function main(): void {
  const { values } = parseArgs({
    options: {
      worlds: { type: 'string', default: '1' }, bots: { type: 'string', default: '1' }, hours: { type: 'string', default: '1' },
      seed: { type: 'string', default: '1' }, stagger: { type: 'string', default: '0' }, out: { type: 'string', default: 'balance.json' }, targets: { type: 'string' },
    },
  });
  const num = (name: 'worlds' | 'bots' | 'hours' | 'seed' | 'stagger', min: number): number => {
    const v = Number(values[name]);
    if (!Number.isFinite(v) || v < min) throw new Error(`--${name} : nombre ≥ ${min} attendu, reçu « ${values[name]} »`);
    return v;
  };
  const options: SimOptions = { worlds: Math.floor(num('worlds', 1)), bots: Math.floor(num('bots', 1)), hours: num('hours', 0.01), seed: Math.floor(num('seed', 0)), stagger: num('stagger', 0) };
  const result = simulate(options);
  const b = result.balance;
  const scenario = options.bots === 1 ? 'solo' : 'foule';
  const checks = values.targets
    ? checkTargets(b, (JSON.parse(readFileSync(values.targets, 'utf8')) as { targets: BalanceTarget[] }).targets, scenario)
    : [];
  writeFileSync(values.out, `${JSON.stringify({ ...result, scenario, checks }, null, 1)}\n`);

  const pct = (v: number): string => `${Math.round(v * 100)} %`;
  console.log(`# ${options.worlds} monde(s) × ${options.bots} bot(s) × ${options.hours} h, graine ${options.seed} (${scenario}) — ${result.perf.cpuS} s CPU, ${result.perf.wallS} s réelles`);
  console.log(`pas moteur (CPU) : ${result.perf.stepAvgMs} ms en moyenne, ${result.perf.stepMaxMs} ms au pire ; dernière heure ${result.perf.lastHourAvgMs} / ${result.perf.lastHourMaxMs} ms ; ${result.perf.mobs} monstres vivants`);
  console.log(`par bot et par heure : ${b.killsPerHour} kills · ${b.xpPerHour} XP (quêtes ${pct(b.questXpShare)}) · ${b.deathsPerHour} morts · potions bues ${b.potionsUsedPerHour}, achetées ${b.potionsBoughtPerHour}, trouvées ${b.potionsLootedPerHour}`);
  console.log(`temps : repos ${pct(b.restShare)} · combat ${pct(b.fightShare)} · blocages ${b.stuck} · pile max ${b.maxStack}`);
  console.log(`or/h : monstres ${b.gold.mob} + quêtes ${b.gold.quest} + ventes ${b.gold.sale} ; potions ${b.gold.potion} + équipement ${b.gold.gear} + morts ${b.gold.death} ; dépensé/gagné ${pct(b.gold.spentRatio)}`);
  console.log(`niveau 10 : ${b.level10H ?? '–'} h · niveau max : ${b.capH ?? '–'} h · contenu épuisé : ${b.doneH ?? '–'} h (${b.lives} vies terminées)`);
  console.log(`niveaux (min) : ${Object.entries(b.levels).map(([l, v]) => `${l}:${v.minutes}`).join(' ')}`);
  console.log(`équipement (h) : ${Object.entries(b.gear).map(([k, v]) => `${k}:${v}`).join(' ')}`);
  for (const [id, z] of Object.entries(b.zones)) {
    console.log(`zone ${id} : ${z.hours} h, ${z.deaths} morts (${z.deathsPerHour}/h) · ${z.alive}/${z.slots} vivants (${pct(z.aliveRatio)}), +${z.added} ajoutés, ${z.hunters} chasseurs`);
  }
  for (const [type, m] of Object.entries(b.mobs)) {
    console.log(`${m.elite ? 'élite' : 'monstre'} ${type} (niv. ${m.level}) : ${m.kills} kills, ${m.deaths} morts infligées · duel ${m.ttkS ?? '–'} s, ${m.hpLost === null ? '–' : pct(m.hpLost)} des PV (${m.duels} duels)`);
  }
  if (result.anomalies.length > 0) console.log(`ANOMALIES : ${[...new Set(result.anomalies.map((a) => a.type))].join(', ')}`);
  const out = checks.filter((c) => c.ok === false);
  if (checks.length > 0) console.log(`fourchettes : ${checks.filter((c) => c.ok).length} dans la cible, ${out.length} hors cible, ${checks.filter((c) => c.ok === null).length} non mesurées`);
  for (const c of out) console.log(`HORS CIBLE ${c.id} · ${c.path} = ${c.value} (attendu ${c.min ?? '−∞'} à ${c.max ?? '+∞'})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
