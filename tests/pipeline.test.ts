import { describe, it, expect } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  DAILY_SESSION_MS,
  PLAYTEST_RUN_TITLE,
  TRIAGE_RETRY_MS,
  anomalyFingerprint,
  balanceFindings,
  buildTriageDigest,
  computeSnapshotDelta,
  decideCollectTrigger,
  evaluateTriageNeed,
  judgeTickSignal,
  normalizeAnomalies,
  SLOW_TICK_CPU_MS,
} from '../scripts/bots/triage-helper.mjs';

// Workflows AI découpés en trois jobs (prepare en lecture seule → llm sans jeton → publish par code).
const TOKENLESS = ['ai-review.yml', 'ai-triage.yml', 'ai-dev.yml', 'ai-research.yml'];

describe('triage-helper bots & télémétrie', () => {
  it('regroupe les anomalies variables sous une même empreinte (fingerprint)', () => {
    const list = normalizeAnomalies([
      { type: 'ingame:mob_in_village', detail: 'm3 à 11.8 u du centre', at: '2026-12-09T10:00:00Z' },
      { type: 'ingame:mob_in_village', detail: 'm3 à 11.4 u du centre', at: '2026-12-09T10:00:05Z' },
    ]);
    expect(list).toHaveLength(1);
    expect(list[0].count).toBe(2);
    expect(list[0].severity).toBe('critical');
    expect(list[0].suggestedFiles).toContain('server/src/mobs.ts');
    expect(anomalyFingerprint({ type: 'out_of_bounds', detail: 'p1 x=51.2', bot: 'Bot-1' })).toBe('out_of_bounds@bot-1:p# x=#');
  });

  it('calcule les deltas et détecte gel de tick ou bots figés', () => {
    const prev = {
      name: 'prev-collect',
      summary: {
        startedAt: '2026-12-09T10:00:00Z',
        anomalies: [{ type: 'endpoint_slow', detail: '3500 ms' }],
        inGame: {
          at: 100_000,
          uptimeMs: 60_000,
          tick: 200,
          bots: [{ kills: 10, xp: 100, gold: 20, deaths: 0, distance: 500 }],
        },
      },
    };
    const frozenInGame = {
      at: 190_000,
      uptimeMs: 150_000,
      tick: 200,
      bots: [{ kills: 10, xp: 100, gold: 20, deaths: 0, distance: 500 }],
    };
    const delta = computeSnapshotDelta(prev, frozenInGame, normalizeAnomalies([{ type: 'ingame_tick_frozen', detail: 'tick=200' }]));
    expect(delta).not.toBeNull();
    expect(delta!.stalled).toBe(true);
    expect(delta!.tickFrozen).toBe(true);
    expect(delta!.newAnomalyCount).toBe(1);
  });

  it('un rapport en pause ne signale aucune anomalie ni fausse alerte de gel', () => {
    const paused = {
      startedAt: '2026-12-10T08:00:00Z',
      mode: 'collect',
      status: 'paused',
      paused: true,
      fatal: null,
      coverage: { inGameBots: true },
      anomalies: [],
      inGame: {
        server: 'cloudflare',
        uptimeMs: 600_000,
        tick: 42,
        live: false,
        paused: true,
        simulation: { botsUntil: 0, humanSockets: 0, tickHz: 0 },
        world: { players: 3, bots: 3, mobs: 12, bossEnabled: true },
        bots: [{ name: 'Bot-Aria' }],
        signals: [],
      },
    };
    expect(evaluateTriageNeed(paused)).toEqual({ needsAiTriage: false, reasons: [] });
    const md = buildTriageDigest(paused, 'paused-report');
    expect(md).toContain('Monde en pause');
    expect(md).toContain('Besoin triage IA: **NON**');
  });

  it('quota DO épuisé : pause explicite, aucun triage ni doublon d’issue', () => {
    const quota = {
      startedAt: '2026-12-10T10:00:00Z',
      mode: 'collect',
      status: 'quota',
      paused: true,
      quotaExhausted: true,
      fatal: null,
      anomalies: [],
      inGame: null,
    };
    expect(evaluateTriageNeed(quota)).toEqual({ needsAiTriage: false, reasons: [] });
    const md = buildTriageDigest(quota, 'quota-report');
    expect(md).toContain('Quota gratuit Durable Objects épuisé');
    expect(md).toContain('00:00 UTC');
  });

  it('évalue needsAiTriage et génère un digest markdown concis', () => {
    const healthy = {
      startedAt: '2026-12-09T10:00:00Z',
      mode: 'collect',
      status: 'collected',
      fatal: null,
      latencyMs: 120,
      coverage: { inGameBots: true, combatActive: true },
      anomalies: [],
      inGame: {
        server: 'cloudflare',
        uptimeMs: 120_000,
        tick: 500,
        world: { players: 3, bots: 3, mobs: 12, bossEnabled: true },
        bots: [{ name: 'Bot-Aria' }],
        signals: [],
      },
    };
    expect(evaluateTriageNeed(healthy)).toEqual({ needsAiTriage: false, reasons: [] });

    const broken = {
      ...healthy,
      mode: 'playtest',
      status: 'ok',
      anomalies: normalizeAnomalies([{ type: 'pos_nan', detail: 'p1 NaN' }]),
    };
    const decision = evaluateTriageNeed(broken);
    expect(decision.needsAiTriage).toBe(true);
    expect(decision.reasons).toContain('mode=playtest');

    const md = buildTriageDigest(broken, 'test-report');
    expect(md).toContain('# Digest Triage — test-report');
    expect(md).toContain('Besoin triage IA: **OUI**');
    // Boss désactivé volontairement : le digest le dit pour que le triage ne repropose pas l'activation.
    const mdBossOff = buildTriageDigest({ ...broken, inGame: { ...broken.inGame, world: { ...broken.inGame.world, bossEnabled: false } } }, 'boss-off');
    expect(mdBossOff).toContain('Boss **volontairement désactivé**');
    expect(md).toContain('pos_nan');
  });

  it('server_tick_slow jugé en temps CPU : la charge de la machine ne déclenche plus le triage', () => {
    const wall = { code: 'server_tick_slow', severity: 'warn', category: 'perf', summary: 'max 152 ms', evidence: 'tickMaxMs=152.48' };
    const other = { code: 'economy_item_hoarding', severity: 'info', category: 'economy', summary: '', evidence: '' };
    // Serveur sobre (0,4 ms de CPU par tick) mais ticks lents en temps mur : signal retiré.
    expect(judgeTickSignal([wall, other], 0.4)).toEqual([other]);
    expect(judgeTickSignal([wall, other], SLOW_TICK_CPU_MS)).toEqual([other]);
    // CPU inconnu (serveur distant) : signal retiré, faute de pouvoir le juger.
    expect(judgeTickSignal([wall], null)).toEqual([]);
    // Au-delà du seuil en CPU : le signal est levé, avec sa preuve en temps CPU.
    const slow = judgeTickSignal([other], 12.5);
    expect(slow).toHaveLength(2);
    expect(slow[1]).toMatchObject({ code: 'server_tick_slow', severity: 'warn', evidence: 'serverCpuMsPerTick=12.5' });

    const summary = (signals: object[]) => ({ mode: 'collect', status: 'collected', fatal: null, anomalies: [], inGame: { signals } });
    expect(evaluateTriageNeed(summary(judgeTickSignal([wall], 0.4))).needsAiTriage).toBe(false);
    expect(evaluateTriageNeed(summary(judgeTickSignal([wall], 12.5))).reasons).toEqual(['warn_signals:server_tick_slow']);
  });

  it('digest : télémétrie d’équilibrage (indicative) et CPU par tick', () => {
    const balance = { bots: 3, hours: 0.75, xpPerHour: 9800, killsPerHour: 140, deathsPerHour: 1.3, level10H: null, lives: 0, stuck: 0 };
    const md = buildTriageDigest({
      mode: 'playtest', status: 'ok', fatal: null, anomalies: [], coverage: {},
      inGame: {
        server: 'node', uptimeMs: 900_000, tick: 18_000, world: { players: 7, mobs: 140, bossEnabled: false }, bots: [], signals: [],
        perf: { tickAvgMs: 3.5, tickMaxMs: 152, slowTicks: 69, wsPeakPlayers: 7, wsInvalidMsgs: 0 }, serverCpuMsPerTick: 0.41, balance,
      },
    }, 'playtest');
    expect(md).toContain('CPU 0.41 ms/tick');
    expect(md).toContain('Équilibrage, indicatif (3 bot(s) de référence, 0.75 h-bot ; seule la simulation juge, docs/GAMEPLAY.md): 9800 XP/h, 140 kills/h, 1.3 morts/h, niveau 10 en — h');
  });

  describe('constats d’équilibrage tirés de la simulation (balanceFindings)', () => {
    const root = resolve(import.meta.dirname, '..');
    const targets = JSON.parse(readFileSync(resolve(root, 'scripts/bots/balance-targets.json'), 'utf8'));
    // Extrait d'un balance.json écrit par `npm run sim` (server/src/sim.ts, champ `checks`).
    const sim = (checks: object[]) => ({ scenario: 'solo', options: { worlds: 12, bots: 1, hours: 9, seed: 1, stagger: 0 }, checks });
    const checks = [
      { id: 'morts', path: 'deathsPerHour', value: 1.5, min: 0.5, max: 3, ok: true },
      { id: 'morts-cretes', path: 'zones.cretes.deathsPerHour', value: 4.6, max: 4, ok: false },
      { id: 'duel-ordinaire', path: 'mobs.loup-gris.ttkS', value: 4.7, min: 5, max: 10, ok: false },
      { id: 'duel-elite', path: 'mobs.oeil-pale.ttkS', value: null, min: 10, max: 25, ok: null },
      { id: 'kills', path: 'killsPerHour', value: 340, min: 180, max: 320, ok: false },
    ];

    it('un constat par indicateur hors fourchette : valeur, fourchette, constante, pas, commande', () => {
      const found = balanceFindings(sim(checks), targets);
      expect(found.map((f: { path: string }) => f.path)).toEqual(['zones.cretes.deathsPerHour', 'mobs.loup-gris.ttkS', 'killsPerHour']);
      expect(found[0]).toEqual({
        id: 'morts-cretes', path: 'zones.cretes.deathsPerHour', value: 4.6, range: '≤ 4', scenario: 'solo',
        label: 'Morts par heure passée aux Crêtes de Givre',
        constant: 'assistRange du lynx des neiges, sinon damage du type le plus meurtrier de la zone (server/src/mobs.ts)', step: '−1 u, sinon −10 %',
        command: 'npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1',
      });
      expect(found[1]).toMatchObject({ range: '5 à 10', constant: 'maxHp du type (server/src/mobs.ts)', step: '±10 %' });
      expect(balanceFindings({ ...sim([]), options: { worlds: 1, bots: 100, hours: 4, seed: 1, stagger: 60 } }, targets)).toEqual([]);
      expect(balanceFindings({ scenario: 'foule', options: { worlds: 1, bots: 100, hours: 4, seed: 1, stagger: 60 }, checks: [{ id: 'foule-xp', path: 'xpPerHour', value: 38_100, min: 21_600, max: 37_800, ok: false }] }, targets)[0])
        .toMatchObject({ scenario: 'foule', range: '21600 à 37800', command: 'npm run sim -- --worlds 1 --bots 100 --hours 4 --seed 1 --stagger 60' });
      // Fichier illisible ou sans comparaison : aucun constat.
      for (const bad of [null, {}, { checks: 'non' }]) expect(balanceFindings(bad as never, targets)).toEqual([]);
    });

    it('digest : constats par scénario, scénario sans résultat signalé', () => {
      const md = buildTriageDigest({
        mode: 'local', status: 'ok', fatal: null, anomalies: [], coverage: {},
        balanceFindings: { solo: balanceFindings(sim(checks), targets), foule: null },
      }, 'r1');
      expect(md).toContain('## Équilibrage : simulation du vrai moteur (seule elle juge)');
      expect(md).toContain('- Scénario `solo` : `morts-cretes` · `zones.cretes.deathsPerHour` = 4.6 (fourchette ≤ 4) → constante : assistRange du lynx des neiges');
      expect(md).toContain('; pas : −1 u, sinon −10 % ; `npm run sim -- --worlds 12 --bots 1 --hours 9 --seed 1`');
      expect(md).toContain('- Scénario `foule` : aucun résultat (simulation en échec ou trop longue).');
      expect(buildTriageDigest({ mode: 'local', status: 'ok', anomalies: [], balanceFindings: { solo: [] } }, 'r2')).toContain('- Scénario `solo` : tous les indicateurs mesurés sont dans leur fourchette.');
      // Collecte ou ancien rapport : pas de section.
      expect(buildTriageDigest({ mode: 'collect', status: 'collected', anomalies: [] }, 'r3')).not.toContain('Équilibrage :');
    });

    it('bots.yml joint au rapport chaque simulation posée à côté (attach-balance)', () => {
      const dir = mkdtempSync(join(tmpdir(), 'rapport-'));
      writeFileSync(join(dir, 'summary.json'), JSON.stringify({ mode: 'local', status: 'ok', anomalies: [], coverage: {} }));
      writeFileSync(join(dir, 'balance-solo.json'), JSON.stringify(sim(checks)));
      const out = execFileSync(process.execPath, [resolve(root, 'scripts/bots/triage-helper.mjs'), 'attach-balance', dir], { encoding: 'utf8' });
      expect(out.trim()).toBe('solo : 3 constat(s) · foule : aucun résultat');
      const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
      expect(Object.keys(summary.balanceFindings)).toEqual(Object.keys(targets.scenarios));
      expect(summary.balanceFindings.solo).toHaveLength(3);
      expect(summary.balanceFindings.foule).toBeNull();
      expect(readFileSync(join(dir, 'triage-digest.md'), 'utf8')).toContain('`mobs.loup-gris.ttkS` = 4.7 (fourchette 5 à 10)');
    });
  });

  it('collecte : forçage ou anomalie → triage ; sinon une session quotidienne dès 12 h sans triage', () => {
    const now = Date.parse('2026-12-11T06:00:00Z');
    const run = (hoursAgo: number, conclusion?: string, report = '2026-12-11T03-00-00-12345') => ({
      createdAt: new Date(now - hoursAgo * 3_600_000).toISOString(),
      status: conclusion ? 'completed' : 'in_progress',
      conclusion,
      displayTitle: `AI triage (${report})`,
    });
    // La collecte ne connaît le rapport qu'à travers la décision d'anomalie du helper.
    const gate = (summary: object, runs: object[], force = false) => decideCollectTrigger({
      ...evaluateTriageNeed(summary),
      force,
      runs,
      nowMs: now,
    });
    const paused = {
      mode: 'collect', status: 'paused', paused: true, fatal: null, anomalies: [],
      inGame: { signals: [] },
    };

    expect(DAILY_SESSION_MS).toBeLessThanOrEqual(12 * 3_600_000);
    expect(gate(paused, [], true)).toMatchObject({ trigger: 'triage', force: true });
    expect(gate({ ...paused, paused: false, fatal: 'HTTP 500' }, [])).toMatchObject({ trigger: 'triage', force: false });

    // Monde en pause : pas une anomalie, mais ça ne doit pas éteindre le pipeline.
    expect(gate(paused, [run(5, 'success')]).trigger).toBe('none');
    expect(gate(paused, [run(11, 'success')]).trigger).toBe('none');
    // Au-delà de 12 h sans triage de playtest réussi : session quotidienne relancée.
    expect(gate(paused, [run(13, 'success')]).trigger).toBe('playtest');
    expect(gate(paused, [
      run(21, 'success'),
      run(5, 'success', '2026-12-11T03-00-00-12345-collect'),
      run(2, 'success', 'latest'),
    ])).toMatchObject({ trigger: 'playtest' });
    expect(gate(paused, [])).toMatchObject({ trigger: 'playtest' });

    // Pas de tempête : un triage en cours ou qui vient d'échouer retient la prochaine tentative.
    expect(gate(paused, [run(30, 'success'), run(2, 'failure')]).trigger).toBe('none');
    expect(gate(paused, [run(30, 'success'), run(2, undefined)]).trigger).toBe('none');
    expect(gate(paused, [run(30, 'success'), run(TRIAGE_RETRY_MS / 3_600_000, 'failure')]).trigger).toBe('playtest');
    expect(gate(paused, [run(30, 'success'), run(1, 'cancelled')]).trigger).toBe('playtest');
  });

  it('collecte : une session plantée n\'est pas une session faite, une session en cours n\'est pas doublée', () => {
    const now = Date.parse('2026-12-11T06:00:00Z');
    const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
    const triage = (hoursAgo: number, runId: number) => ({
      createdAt: at(hoursAgo), status: 'completed', conclusion: 'success', displayTitle: `AI triage (2026-12-11T03-00-00-${runId})`,
    });
    const session = (hoursAgo: number, databaseId: number, conclusion?: string) => ({
      databaseId, createdAt: at(hoursAgo), status: conclusion ? 'completed' : 'in_progress', conclusion, displayTitle: PLAYTEST_RUN_TITLE,
    });
    const gate = (runs: object[], playtests: object[]) => decideCollectTrigger({ force: false, needsAiTriage: false, runs, playtests, nowMs: now }).trigger;

    // Le triage du rapport synthétique d'une session plantée réussit (run 48988401204) : la session, rouge, ne compte pas.
    expect(gate([triage(5, 777)], [session(5, 777, 'failure')])).toBe('playtest');
    // ... mais elle n'est retentée qu'après 4 h (pas de tempête de sessions).
    expect(gate([triage(2, 777)], [session(2, 777, 'failure')])).toBe('none');
    // Session saine : comptée pendant 12 h.
    expect(gate([triage(5, 778)], [session(5, 778, 'success')])).toBe('none');
    // Session en cours : jamais doublée, même sans triage récent.
    expect(gate([triage(30, 1)], [session(0.1, 779)])).toBe('none');
    // Session finie il y a moins de 4 h dont le triage n'a pas encore tourné.
    expect(gate([triage(30, 1)], [session(1, 780, 'success')])).toBe('none');
    // Les collectes de bots.yml portent un autre titre : elles ne comptent pas.
    expect(gate([triage(30, 1)], [{ ...session(1, 781, 'success'), displayTitle: 'Bots (collect)' }])).toBe('playtest');
    // Un triage en dry-run n'a rien publié : il ne repousse pas la session quotidienne.
    expect(gate([{ ...triage(5, 782), displayTitle: 'AI triage (2026-12-11T03-00-00-782) [dry-run]' }], [session(5, 782, 'success')])).toBe('playtest');
    expect(readFileSync(resolve(import.meta.dirname, '../.github/workflows/ai-triage.yml'), 'utf8')).toContain("${{ inputs.dry_run && ' [dry-run]' || '' }}");

    // Le titre des runs de playtest vient du `run-name` de bots.yml, et une session en cours n'y est jamais annulée.
    const botsYml = readFileSync(resolve(import.meta.dirname, '../.github/workflows/bots.yml'), 'utf8');
    expect(botsYml).toContain(`run-name: "Bots (\${{ inputs.mode || 'collect' }})"`);
    expect(PLAYTEST_RUN_TITLE).toBe('Bots (playtest)');
    expect(botsYml).toContain("cancel-in-progress: ${{ inputs.mode != 'playtest' }}");
  });
});

describe('intégrité pipeline & scripts AI', () => {
  const root = resolve(import.meta.dirname, '..');
  /** Bloc YAML d'un job (de sa clé à la clé du job suivant), sans bibliothèque YAML. */
  const job = (yml: string, name: string) => {
    const body = yml.slice(yml.indexOf('\njobs:\n'));
    const start = body.indexOf(`\n  ${name}:\n`);
    expect(start, `job ${name}`).toBeGreaterThan(-1);
    const next = body.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
    return next === -1 ? body.slice(start) : body.slice(start, start + 1 + next);
  };

  it('agents sans jeton : prepare en lecture seule, llm sans jeton ni secret, publish par code', () => {
    for (const f of TOKENLESS) {
      const yml = readFileSync(resolve(root, '.github/workflows', f), 'utf8');
      // Par défaut, lecture seule : chaque job déclare ses droits.
      expect(yml, f).toMatch(/\npermissions:\n {2}contents: read\n\n/);
      const [prepare, llm, publish] = ['prepare', 'llm', 'publish'].map((name) => job(yml, name));
      expect(prepare, f).not.toMatch(/: write/);
      expect(prepare, f).toContain('persist-credentials: false');
      // Le job du modèle : ni jeton, ni secret, ni identifiants git, lecture du dépôt seulement.
      expect(llm, f).not.toMatch(/secrets\.|GH_TOKEN|GITHUB_TOKEN|github\.token/);
      expect(llm, f).toMatch(/\n {4}permissions:\n {6}contents: read\n {4}[a-z]/);
      expect(llm.match(/uses: actions\/checkout@v4\n {8}with:\n {10}persist-credentials: false/g), f).toHaveLength(llm.match(/uses: actions\/checkout@/g)?.length ?? 0);
      expect(llm, f).toContain('needs: prepare');
      // Seul publish écrit ; il tourne même quand le modèle a échoué, et sait ne rien écrire.
      expect(publish, f).toMatch(/needs: \[prepare, llm(, sim)?\]/);
      expect(publish, f).toContain('if: always() && needs.prepare.result == \'success\'');
      expect(publish, f).toContain("DRY_RUN: ${{ inputs.dry_run || 'false' }}");
      expect(yml, f).toMatch(/\n {6}dry_run:\n(.*\n){1,3} {8}type: boolean\n {8}default: false\n/);
      // Le watchdog repère les runs par `#N` ou `PR #N` dans leur titre : un dry-run n'en porte pas, il n'est pas compté.
      const runName = /^run-name: (.*)$/m.exec(yml)?.[1] ?? '';
      expect(runName, f).toMatch(/dry-run/);
      if (f !== 'ai-triage.yml') expect(runName.replace(/!inputs\.dry_run && '#'/g, '').replace(/format\('AI review PR #\{0\}'/, ''), f).not.toContain('#');
      // opencode n'est installé que là où il n'y a pas de jeton.
      for (const other of [prepare, publish]) expect(other, f).not.toContain('setup-opencode');
    }
  });

  it('le job du modèle dure plus longtemps que ses budgets, seconde passe comprise : tué, il ne publierait rien', () => {
    for (const f of TOKENLESS) {
      const llm = job(readFileSync(resolve(root, '.github/workflows', f), 'utf8'), 'llm');
      // Valeur simple, ou `… == 'extension' && A || B` : [extension, ordinaire].
      const pair = (key: string) => {
        const n = new RegExp(`^ +${key}: (.*)$`, 'm').exec(llm)?.[1].match(/\d+/g)?.map(Number) ?? [];
        return [n[0], n[n.length - 1]];
      };
      const second = [2, 1].map((pass) => Number(new RegExp(`DEV_RETRY=${pass} .*?OPENCODE_BUDGET_S=(\\d+)`).exec(llm)?.[1] ?? 0));
      const [minutes, budget] = [pair('timeout-minutes'), pair('OPENCODE_BUDGET_S')];
      for (const i of [0, 1]) expect(minutes[i] * 60, `${f} ${i}`).toBeGreaterThanOrEqual(budget[i] + second[i] + 300);
    }
  });

  // Job de simulation : ni jeton ni secret, et la commande du scénario lue dans balance-targets.json (même graine partout).
  const expectSimJob = (sim: string, f: string) => {
    expect(sim, f).toMatch(/\n {4}permissions:\n {6}contents: read\n {4}[a-z]/);
    expect(sim, f).not.toMatch(/secrets\.|GH_TOKEN|GITHUB_TOKEN|github\.token/);
    expect(sim, f).toContain('persist-credentials: false');
    expect(sim, f).toContain('require("./scripts/bots/balance-targets.json").scenarios[process.env.SCENARIO]');
  };

  it('bots.yml : la simulation d’équilibrage du jour tourne à côté de la session, un seul job écrit', () => {
    const bots = readFileSync(resolve(root, '.github/workflows/bots.yml'), 'utf8');
    const scenarios = Object.keys(JSON.parse(readFileSync(resolve(root, 'scripts/bots/balance-targets.json'), 'utf8')).scenarios);
    expectSimJob(job(bots, 'sim'), 'bots.yml');
    expect(job(bots, 'sim')).toContain(`scenario: [${scenarios.join(', ')}]`);
    expect(job(bots, 'sim')).not.toContain('needs:');
    expect(job(bots, 'playtest')).toMatch(/\n {4}permissions:\n {6}contents: read\n/);
    expect(job(bots, 'playtest')).not.toMatch(/GH_TOKEN|gh workflow run/);
    expect(job(bots, 'report')).toContain('needs: [playtest, sim]');
    expect(job(bots, 'report')).toContain('triage-helper.mjs attach-balance "$REPORT_DIR"');
  });

  it('ai-review.yml : PR d’équilibrage ou gros contenu, base et tête simulées en parallèle du modèle', () => {
    const review = readFileSync(resolve(root, '.github/workflows/ai-review.yml'), 'utf8');
    const sim = job(review, 'sim');
    expectSimJob(sim, 'ai-review.yml');
    expect(sim).toContain('needs: prepare');
    expect(sim).toContain("if: needs.prepare.outputs.skip == 'false' && needs.prepare.outputs.balance == 'true'");
    expect(sim).toContain('side: [base, head]');
    // Le code de la PR tourne ici : pas de cache partagé.
    expect(sim).not.toContain('cache:');
    expect(job(review, 'publish')).toContain('needs: [prepare, llm, sim]');
    expect(job(review, 'publish')).toContain('if [ "$BALANCE" = "true" ]; then export BALANCE_AB="$RUNNER_TEMP/ab"; fi');
    // Gros contenu : décidé par le garde-fou de master, avant que le code de la PR ne soit dans l'arbre.
    const prepare = job(review, 'prepare');
    expect(prepare).toContain('node scripts/ai/merge-guard.mjs content "$PR_NUMBER"');
    expect(prepare.indexOf('merge-guard.mjs content')).toBeLessThan(prepare.indexOf('git checkout -q --detach origin/pr-head'));
    expect(prepare).toContain('TARGET=regression');
  });

  it('conserve exactement les noms de checks requis par master dans ci.yml', () => {
    const ciYml = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8');
    expect(ciYml).toContain('name: typecheck + build + tests');
    expect(ciYml).toContain('name: typecheck Cloudflare worker');
    expect(ciYml).toContain('smoke-browser:');
  });

  it('aucun workflow qui déploie le Worker de production ne se déclenche sur une PR (code non relu)', () => {
    const dir = resolve(root, '.github/workflows');
    const deployers = readdirSync(dir).filter((f) => /wrangler deploy(?! --dry-run)/.test(readFileSync(join(dir, f), 'utf8').replace(/#.*$/gm, '')));
    expect(deployers).toContain('deploy-cloudflare.yml');
    for (const f of deployers) {
      const triggers = readFileSync(join(dir, f), 'utf8').replace(/#.*$/gm, '').match(/^on:[\s\S]*?(?=^[a-z])/m)?.[0] ?? '';
      expect(triggers, f).toMatch(/^on:/);
      expect(triggers, f).not.toMatch(/pull_request/);
    }
  });

  it('aucun workflow ne confie un jeton personnel aux agents (GITHUB_TOKEN seul)', () => {
    const dir = resolve(root, '.github/workflows');
    for (const f of readdirSync(dir)) {
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/secrets\.[A-Z_]*PAT\b/);
    }
  });

  it('scripts bash AI syntaxiquement valides (bash -n)', () => {
    execFileSync('bash', ['-n', 'scripts/ai/run-opencode.sh', 'scripts/ai/install-opencode.sh', 'scripts/ai/dev-patch.sh', 'scripts/ai/act.sh', 'scripts/ai/parity-check.sh'], { cwd: root });
  });

  it('chaînes par défaut : modèles Kilo déclarés dans opencode.json, aucun modèle Zen en review', () => {
    const declared = Object.keys(JSON.parse(readFileSync(resolve(root, 'opencode.json'), 'utf8')).provider['kilo-free'].models);
    // kilo-auto/free a quitté le catalogue Kilo (issue #156) : ni déclaré, ni dans une chaîne.
    expect(declared).not.toContain('kilo-auto/free');
    for (const role of ['dev', 'triage', 'review', 'research']) {
      const chain = execFileSync('bash', ['scripts/ai/run-opencode.sh', '--list-models'], {
        cwd: root, encoding: 'utf8', env: { ...process.env, OPENCODE_ROLE: role, OPENCODE_MODELS: '', OPENCODE_MODEL: '' },
      }).trim().split('\n');
      expect(chain.length, role).toBeGreaterThanOrEqual(4);
      expect(chain, role).not.toContain('kilo-free/kilo-auto/free');
      for (const id of chain.filter((m) => m.startsWith('kilo-free/'))) expect(declared).toContain(id.slice('kilo-free/'.length));
      if (role === 'review') expect(chain.some((m) => m.startsWith('opencode/'))).toBe(false);
    }
  });

  it('aucune clé de fournisseur de modèles, et opencode ne lit que la configuration figée de master', () => {
    const dir = resolve(root, '.github/workflows');
    for (const f of readdirSync(dir)) {
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/[A-Z]+_API_KEY/);
    }
    expect(readFileSync(resolve(root, 'opencode.json'), 'utf8')).not.toContain('{env:');
    // Sans ces deux variables, une PR remplace le prompt système ou fait exécuter son code (.opencode/).
    for (const f of TOKENLESS) {
      const yml = readFileSync(join(dir, f), 'utf8');
      expect(yml, f).toContain('OPENCODE_CONFIG: /tmp/opencode.json');
      expect(yml, f).toContain("OPENCODE_DISABLE_PROJECT_CONFIG: '1'");
    }
  });

  it('aucune expression ${{ }} développée dans un script (injection par nom de branche ou titre)', () => {
    const files = [
      ...readdirSync(resolve(root, '.github/workflows')).map((f) => `.github/workflows/${f}`),
      ...readdirSync(resolve(root, '.github/actions')).map((d) => `.github/actions/${d}/action.yml`),
    ];
    expect(files.length).toBeGreaterThan(8);
    for (const f of files) {
      for (const line of readFileSync(resolve(root, f), 'utf8').split('\n')) {
        if (!line.includes('${{') || /^\s*#/.test(line)) continue;
        // Une expression n'est permise que comme valeur d'une clé YAML (env, with, if, name…), jamais dans `run:`.
        expect(line, f).toMatch(/^\s*(- )?(?!run:)[A-Za-z_][\w-]*:\s/);
      }
    }
  });

  it('review : merge du commit relu, ni auto-approbation ni PR de fork ou brouillon', () => {
    const reviewYml = readFileSync(resolve(root, '.github/workflows/ai-review.yml'), 'utf8');
    const devYml = readFileSync(resolve(root, '.github/workflows/ai-dev.yml'), 'utf8');
    const watchdog = readFileSync(resolve(root, '.github/workflows/ai-watchdog.yml'), 'utf8');
    // Le SHA mergé est celui qui a été relu, jamais le head relu à l'instant du merge (run 48961528162).
    expect(reviewYml).toContain('--match-head-commit "$EXPECTED"');
    expect(reviewYml).not.toContain('--match-head-commit "$HEAD_SHA"');
    expect(reviewYml).not.toContain('--approve');
    expect(reviewYml).not.toMatch(/actions\/runs\/[^\s"]+\/approve/);
    for (const yml of [reviewYml, devYml, watchdog]) expect(yml).toContain('isCrossRepository');
    for (const yml of [reviewYml, watchdog]) expect(yml).toContain('isDraft');
    // Texte d'auteurs de confiance uniquement dans les contextes des agents.
    for (const yml of [reviewYml, devYml]) {
      expect(yml).toMatch(/trust\.mjs"? issue /);
      expect(yml).not.toMatch(/gh (issue|pr) view [^\n]*--comments/);
    }
    expect(devYml).toContain('trust.mjs dev-gate');
    expect(readFileSync(resolve(root, '.github/workflows/ai-triage.yml'), 'utf8')).toContain('trust.mjs open-issues');
  });

  it('garde-fous : le merge dépend de la décision par code, une PR inachevée reste en brouillon', () => {
    const read = (f: string) => readFileSync(resolve(root, '.github/workflows', f), 'utf8');
    const reviewYml = read('ai-review.yml');
    const devYml = read('ai-dev.yml');
    const watchdog = read('ai-watchdog.yml');
    // Le garde tourne dans le job publish, qui n'a que le code de master : jamais celui de la PR.
    const publish = job(reviewYml, 'publish');
    expect(publish).toContain('node scripts/ai/merge-guard.mjs decide "$PR_NUMBER"');
    expect(publish).not.toMatch(/refs\/pull\/|pr checkout|git (fetch|checkout|merge)/);
    // Le verdict vient du fichier écrit par le modèle, lu par code ; jamais du journal d'opencode.
    expect(publish).toContain('node scripts/ai/merge-guard.mjs verdict');
    expect(reviewYml).not.toContain('opencode-run.ok.log');
    // Un seul chemin mène au merge.
    expect(reviewYml.match(/gh pr merge /g)).toHaveLength(1);
    expect(reviewYml).toContain("if: steps.guard.outputs.action == 'merge'");
    expect(reviewYml).toContain('labels[]=ai:revue-humaine');
    // Une PR confiée à un humain n'est plus relancée ; un brouillon est un travail à reprendre.
    expect(watchdog).toContain('index("ai:revue-humaine")');
    expect(watchdog).toContain("--json number,isDraft -q '[.[] | select(.isDraft | not)] | length'");
    expect(devYml).toContain('gh pr create --draft="$DRAFT"');
    expect(devYml).toContain('gh pr ready "$PR" --undo');
    // Un travail absent ou refusé (marqueurs de conflit…) ne fait jamais passer en review le brouillon déjà poussé.
    expect(job(devYml, 'publish')).toContain('if [ "$PUSHED" = "false" ]; then FINISHED=false; fi');
    // Borne de la reprise des brouillons (sinon boucle sans fin tant que l'agent ne finit pas).
    expect(devYml).toContain('<!-- ai-unfinished -->');
  });

  it('PR prête mais retenue par GitHub (runs `pull_request` à approuver) : un clic demandé une fois, puis le merge suit', () => {
    const read = (f: string) => readFileSync(resolve(root, '.github/workflows', f), 'utf8');
    const publish = job(read('ai-review.yml'), 'publish');
    expect(publish).toContain('status=action_required&head_sha=$EXPECTED');
    expect(publish).toContain('MARK="<!-- ai-approve:$EXPECTED -->"');
    expect(publish).toContain('result=needs_approval');
    // Le clic fait, la CI réveille le watchdog : il n'attend pas le cooldown ordinaire d'une review.
    expect(read('ai-watchdog.yml')).toContain('<!-- ai-approve:$HEAD_SHA -->');
  });

  it('extension : temps et passes en plus, plan repris d\'un run à l\'autre, bible et recettes jointes au prompt', () => {
    const devYml = readFileSync(resolve(root, '.github/workflows/ai-dev.yml'), 'utf8');
    const [prepare, llm, publish] = ['prepare', 'llm', 'publish'].map((name) => job(devYml, name));
    expect(prepare).toContain('trust.mjs plan "$TARGET_PR"');
    expect(llm).toContain('DEV_RETRY=2');
    // Une case vide = travail inachevé : la PR reste en brouillon, et le plan part avec elle.
    expect(llm).toMatch(/if grep -qE '\^ \*- \\\[ \\\] ' \.git\/ai-plan\.md [^\n]*then\n[^\n]*\n\s+FINISHED=false/);
    expect(publish).toContain('trust.mjs clean "$RUNNER_TEMP/dev/ai-plan.md"');
    for (const f of ['ai-dev.yml', 'ai-review.yml', 'ai-research.yml']) {
      expect(job(readFileSync(resolve(root, '.github/workflows', f), 'utf8'), 'llm'), f).toMatch(/docs\/CONTENU\.md docs\/UNIVERS\.md|docs\/UNIVERS\.md docs\/CONTENU\.md/);
    }
    // Un argument de ligne de commande ne dépasse pas 128 Kio sous Linux : le prompt le plus long doit y tenir.
    const size = (...files: string[]) => files.reduce((n, f) => n + readFileSync(resolve(root, f)).length, 0);
    for (const prompt of ['dev', 'review', 'research']) expect(size(`scripts/ai/${prompt}.md`, 'AGENTS.md', 'docs/CONTENU.md', 'docs/UNIVERS.md'), prompt).toBeLessThan(120 * 1024);
  });

  it('un `bug` ouvert par le propriétaire ou un collaborateur part sans `ai:dev` à poser ; celui d\'un inconnu, non', () => {
    const devYml = readFileSync(resolve(root, '.github/workflows/ai-dev.yml'), 'utf8');
    const prepare = job(devYml, 'prepare');
    expect(prepare).toContain("github.event.label.name == 'bug' && github.event.issue.state == 'open'");
    expect(prepare).toContain(`contains(fromJSON('["OWNER", "MEMBER", "COLLABORATOR"]'), github.event.issue.author_association)`);
    // La porte d'entrée par code reste la même pour toutes les demandes.
    expect(prepare).toContain('trust.mjs dev-gate "$ISSUE_NUMBER"');
    expect(job(devYml, 'publish')).toContain('gh issue edit "$ISSUE_NUMBER" --add-label ai:dev');
  });

  it('atelier quotidien : conception et audit dans deux jobs, relancé par le watchdog quand le cron est abandonné', () => {
    const research = readFileSync(resolve(root, '.github/workflows/ai-research.yml'), 'utf8');
    const [prepare, llm, publish] = ['prepare', 'llm', 'publish'].map((name) => job(research, name));
    expect(prepare).toContain('scripts/ai/directive.mjs conception');
    expect(prepare).toContain('scripts/ai/directive.mjs audit');
    // Rotation et commits récents : tout l'historique, pas le clone d'un seul commit.
    expect(prepare).toContain('fetch-depth: 0');
    expect(llm).toContain('subject: ${{ fromJSON(needs.prepare.outputs.subjects) }}');
    expect(llm).toContain('fail-fast: false');
    expect(publish).toContain('triage-publish.mjs publish');
    expect(publish).toContain('gh label create extension ');
    // Les modules TypeScript du jeu sont lus tels quels : Node 22 au moins, partout où directive.mjs est chargé.
    const triage = readFileSync(resolve(root, '.github/workflows/ai-triage.yml'), 'utf8');
    for (const block of [prepare, llm, publish, job(triage, 'prepare'), job(triage, 'publish')]) expect(block).toMatch(/setup-node@v4\n {8}with:\n {10}node-version: '22'/);
    expect(readFileSync(resolve(root, '.github/workflows/ai-watchdog.yml'), 'utf8')).toContain('gh workflow run ai-research.yml');
  });

  it('watchdog : bugs d\'abord, et une PR en conflit repart chez ai-dev même confiée à un humain', () => {
    const watchdog = readFileSync(resolve(root, '.github/workflows/ai-watchdog.yml'), 'utf8');
    expect(watchdog).toContain(`sort_by([.labels[].name] | index("bug") == null)`);
    const conflict = watchdog.slice(watchdog.indexOf('# ---------- 2b)'), watchdog.indexOf('# ---------- 3)'));
    expect(conflict).toContain('select(.mergeStateStatus == "DIRTY")');
    expect(conflict).toContain('index("ai:blocked")');
    expect(conflict).not.toContain('index("ai:revue-humaine")');
    expect(conflict).toContain('gh workflow run ai-dev.yml -f pr="$PR"');
  });

  it('triage en deux temps : le modèle propose dans un fichier, le programme publie', () => {
    const triageYml = readFileSync(resolve(root, '.github/workflows/ai-triage.yml'), 'utf8');
    const prompt = readFileSync(resolve(root, 'scripts/ai/triage.md'), 'utf8');
    // Le modèle n'écrit plus sur GitHub : aucune commande `gh` à exécuter dans son prompt.
    expect(prompt).not.toMatch(/gh (issue|label|pr|api|workflow) /);
    expect(prompt).toContain('triage-output.json');
    // Les constats calculés sont annoncés au modèle, puis tout passe par le publieur.
    expect(triageYml).toContain('triage-publish.mjs findings');
    expect(triageYml).toContain('triage-publish.mjs publish');
    expect(triageYml).not.toMatch(/gh issue (create|edit)/);
    // Labels de la taxonomie créés par le workflow lui-même.
    for (const label of ['ai:candidate', 'ai:dev', 'ai:amelioration', 'equilibrage', 'contenu', 'extension', 'bug']) {
      expect(triageYml, label).toContain(`gh label create ${label} `);
    }
    // Une issue majeure n'est développée qu'après un `ai:dev` humain : vérifié par code à l'entrée d'ai-dev.
    expect(readFileSync(resolve(root, 'scripts/ai/trust.mjs'), 'utf8')).toContain("includes('ai:amelioration')");
  });

  it('CI, Pages, Cloudflare et watchdog : réglages verrouillés', () => {
    const read = (f: string) => readFileSync(resolve(root, '.github', f), 'utf8');
    const ciYml = read('workflows/ci.yml');
    expect(ciYml).toContain('releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz');
    expect(ciYml).toContain('8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8');
    expect(ciYml).not.toContain('pyyaml');
    expect(ciYml).toContain('name: workflows YAML valides');
    expect(ciYml).toContain('npx tsc -p tsconfig.scripts.json');
    expect(ciYml).toContain('wrangler deploy --dry-run');
    expect(ciYml).toContain("MOBILE: '1'");
    expect(JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).scripts.typecheck).toContain('tsconfig.scripts.json');
    const pagesYml = read('workflows/pages.yml');
    expect(pagesYml).toContain("paths: ['client/**'");
    expect(pagesYml).not.toContain('gh-pages');
    const cfYml = read('workflows/deploy-cloudflare.yml');
    expect(cfYml).toContain('group: deploy-cloudflare');
    // Le secret n'est visible que de l'étape de déploiement (pas de `npm ci`).
    expect(cfYml.match(/secrets\.CLOUDFLARE_API_TOKEN/g)).toHaveLength(1);
    const watchdog = read('workflows/ai-watchdog.yml');
    expect(watchdog).toContain('20[0-9][0-9]-*)');
    expect(watchdog).not.toContain('2026-*)');
    expect(watchdog).toContain('Pipeline AI muet');
    expect(watchdog).toContain('gh workflow run ai-models-probe.yml');
    expect(read('actions/publish-bot-report/action.yml')).toContain('head -n -200');
  });

  it('ai-dev : travail publié même inachevé, retry après une passe vide, reprise de branche, concurrence par issue', () => {
    const devYml = readFileSync(resolve(root, '.github/workflows/ai-dev.yml'), 'utf8');
    const runner = readFileSync(resolve(root, 'scripts/ai/run-opencode.sh'), 'utf8');
    const watchdog = readFileSync(resolve(root, '.github/workflows/ai-watchdog.yml'), 'utf8');
    const reviewYml = readFileSync(resolve(root, '.github/workflows/ai-review.yml'), 'utf8');
    // Le mur Kilo anonyme (« Sign up for free… », run #128 du 2026-12-12) est détecté
    // comme quota, et le budget global empêche la chaîne de dépasser le timeout du job.
    expect(runner).toContain('Sign up for free to continue');
    expect(runner).toContain('OPENCODE_BUDGET_S');
    expect(devYml).toContain('OPENCODE_BUDGET_S');
    // Un modèle tué par timeout ou quota ne perd pas son travail (run #128) : l'arbre est figé en patch
    // quoi qu'il arrive, et publish le pousse (PR en brouillon) même quand le job llm a échoué.
    const [prepare, llm, publish] = ['prepare', 'llm', 'publish'].map((name) => job(devYml, name));
    expect(llm).toMatch(/name: figer le travail en patch\n\s+if: always\(\)\n/);
    expect(llm).toContain('/tmp/dev-patch.sh make');
    expect(publish).toContain('scripts/ai/dev-patch.sh push');
    // Une passe terminée sans rien modifier a droit à une seconde passe, plus courte.
    expect(llm).toContain('DEV_RETRY=1');
    // Une branche existante est reprise, jamais supprimée.
    expect(prepare).toContain('git ls-remote origin "refs/heads/$BRANCH"');
    expect(llm).toContain('/tmp/dev-patch.sh start');
    expect(devYml).not.toContain('push origin --delete');
    // Le job qui tient le jeton en écriture n'exécute aucun script du projet (npm), seulement ceux de master.
    expect(publish.replace(/^\s*#.*$/gm, '')).not.toMatch(/\bnpm\b|\bnpx\b/);
    // Concurrence par issue/PR (plus de file globale qui annulait les runs pending).
    expect(devYml).toContain('ai-dev-${{');
    // Le corps de la PR ouverte par ai-dev ne doit pas contenir de $'\n' littéral
    // (ANSI-C quoting à l'intérieur de guillemets doubles = aucun effet, PR #130).
    expect(devYml).not.toContain("place.$'");
    expect(devYml).toContain("Closes #'");
    // Review LLM indisponible ≠ REQUEST_CHANGES : pas de boucle ai-dev aveugle. L'échec d'opencode
    // ne tue pas le step (review PR #141 morte au lieu d'unavailable).
    expect(reviewYml).toContain('verdict=unavailable');
    expect(reviewYml).toContain('/tmp/run-opencode.sh /tmp/review.md || echo');
    // Sous pipefail, `| head` non gardé tue le producteur par SIGPIPE (exit 141)
    // dès que le diff dépasse la troncature — la review de la PR #129 est morte là-dessus.
    expect(reviewYml).toContain('| head -c 60000 || true');
    expect(readFileSync(resolve(root, 'scripts/ai/parity-check.sh'), 'utf8')).toContain('echo "$DIFF_LINES" | head -n 40 || true');
    // Watchdog : retry différé des ai:blocked (quota transitoire) borné à 3 tentatives.
    expect(watchdog).toContain('<!-- ai-retry -->');
    expect(watchdog).toContain('cooldown');
  });

  it('scripts .mjs syntaxiquement valides (node --check)', () => {
    // run.mjs tourne tel quel en Node : une annotation TypeScript y fait échouer
    // TOUTE session de playtest (et donc le triage quotidien) à l'import.
    const files = ['scripts', 'tests'].flatMap((dir) =>
      readdirSync(resolve(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.mjs'))
        .map((file) => resolve(root, dir, file)));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }, 15_000); // un `node --check` par script : le timeout par défaut (5 s) flake sous charge parallèle

  it('boucle fermée review REQUEST_CHANGES -> dev -> push -> review présente', () => {
    const revYml = readFileSync(resolve(root, '.github/workflows/ai-review.yml'), 'utf8');
    const devYml = readFileSync(resolve(root, '.github/workflows/ai-dev.yml'), 'utf8');
    expect(revYml).toContain('<!-- ai-fix-cycle -->');
    expect(revYml).toContain('gh workflow run ai-dev.yml -f pr="$PR_NUMBER"');
    expect(devYml).toContain('pr:');
    expect(devYml).toContain('gh workflow run ai-review.yml -f pr="$PR"');
  });

  it('la collecte branche sur la session quotidienne et le triage force toujours le modèle', () => {
    const botsYml = readFileSync(resolve(root, '.github/workflows/bots.yml'), 'utf8');
    const triageYml = readFileSync(resolve(root, '.github/workflows/ai-triage.yml'), 'utf8');
    expect(botsYml).toContain('decideCollectTrigger');
    expect(botsYml).toContain('gh workflow run bots.yml -f mode=playtest');
    expect(botsYml).toContain("- cron: '47 * * * *'");
    expect(botsYml).not.toContain('monde en pause (aucun joueur) — inutile de trier');
    // Le plafond « 2 améliorations ouvertes » éteignait le pipeline dès qu'on attendait une décision.
    expect(triageYml).not.toContain('-ge 2');
  });

  it('server/src/bots.ts et server/cloudflare/src/bots.ts gardent la même logique', () => {
    const nodeBots = readFileSync(resolve(root, 'server/src/bots.ts'), 'utf8').split('\n').slice(6).join('\n');
    const cfBots = readFileSync(resolve(root, 'server/cloudflare/src/bots.ts'), 'utf8').split('\n').slice(6).join('\n');
    expect(cfBots).toBe(nodeBots);
  });
});

describe('run-opencode.sh avec un faux opencode (stub PATH)', () => {
  const root = resolve(import.meta.dirname, '..');

  function makeStub() {
    const dir = mkdtempSync(join(tmpdir(), 'opencode-stub-'));
    const stubLog = join(dir, 'invocations.log');
    writeFileSync(stubLog, '');
    const stub = join(dir, 'opencode');
    writeFileSync(stub, [
      '#!/usr/bin/env bash',
      'MODEL=""; prev=""',
      'for a in "$@"; do if [ "$prev" = "-m" ]; then MODEL="$a"; fi; prev="$a"; done',
      'echo "$MODEL" >> "$STUB_LOG"',
      'case "$MODEL" in',
      '  *quota-model*) echo "Error: Sign up for free to continue and explore 500 other models."; exit 1 ;;',
      '  *slow-model*) echo "thinking slowly"; sleep 30; exit 0 ;;',
      '  *slow-*) echo "thinking slowly"; sleep 30; exit 0 ;;',
      '  *writer-model*) echo "VERDICT: APPROVE" > "$STUB_OUT"; echo "sortie écrite"; exit 0 ;;',
      '  *chatty-model*) echo "> build · chatty"; echo "Relu : rien à redire."; echo "VERDICT: APPROVE"; exit 0 ;;',
      '  *shell-model*) echo "> build · shell"; echo -e "\\033[0m\\$ \\033[0mcat diff.patch"; echo "VERDICT: APPROVE"; exit 0 ;;',
      '  *) echo "stub OK"; exit 0 ;;',
      'esac',
      '',
    ].join('\n'));
    chmodSync(stub, 0o755);
    const prompt = join(dir, 'prompt.md');
    writeFileSync(prompt, 'faux prompt de test');
    return { dir, stubLog, prompt };
  }

  const envFor = (s: ReturnType<typeof makeStub>, extra: Record<string, string>) => ({
    ...process.env,
    PATH: `${s.dir}:${process.env.PATH ?? ''}`,
    STUB_LOG: s.stubLog,
    // Journaux privés : deux suites lancées en même temps sur la machine se lisaient l'une l'autre dans /tmp.
    OPENCODE_LOG_DIR: s.dir,
    OPENCODE_IDLE_S: '60',
    ...extra,
  });

  it('mur de quota Kilo : les autres modèles du provider saturé sont sautés', () => {
    const s = makeStub();
    execFileSync('bash', [resolve(root, 'scripts/ai/run-opencode.sh'), s.prompt], {
      cwd: s.dir,
      env: envFor(s, {
        OPENCODE_MODELS: 'kilo-free/quota-model:free kilo-free/other-quota:free other/fast-model:free',
        OPENCODE_LIMIT_RETRIES: '0',
      }),
      stdio: 'pipe',
    });
    const invoked = readFileSync(s.stubLog, 'utf8').trim().split('\n');
    // other-quota (même provider kilo-free saturé) ne doit jamais être lancé.
    expect(invoked).toEqual(['kilo-free/quota-model:free', 'other/fast-model:free']);
  }, 60_000);

  it('sortie attendue : un modèle qui termine sans l\'écrire n\'a pas abouti, la chaîne continue', () => {
    const s = makeStub();
    const out = join(s.dir, 'review-output.md');
    const run = (models: string, role = '') => execFileSync('bash', [resolve(root, 'scripts/ai/run-opencode.sh'), s.prompt], {
      cwd: s.dir,
      env: envFor(s, { OPENCODE_MODELS: models, OPENCODE_ROLE: role, STUB_OUT: out, OPENCODE_EXPECT_FILE: out, OPENCODE_EXPECT_RE: '^VERDICT[[:space:]]*:' }),
      encoding: 'utf8',
      stdio: 'pipe',
    });
    const invoked = () => readFileSync(s.stubLog, 'utf8').trim().split('\n');
    // Review : la dernière réponse affichée, terminée par le verdict, est reprise (run 49061526993).
    expect(run('a/chatty-model b/writer-model')).toContain('dernière réponse reprise');
    expect(invoked()).toEqual(['a/chatty-model']);
    expect(readFileSync(out, 'utf8')).toBe('Relu : rien à redire.\nVERDICT: APPROVE\n');
    // Jamais si cette réponse contient une commande shell : sa sortie peut recopier une ligne VERDICT du diff.
    writeFileSync(s.stubLog, '');
    rmSync(out);
    expect(run('a/shell-model b/writer-model')).toContain('a terminé sans écrire la sortie attendue');
    expect(invoked()).toEqual(['a/shell-model', 'b/writer-model']);
    expect(JSON.parse(readFileSync(join(s.dir, 'opencode-meta.json'), 'utf8')).model).toBe('b/writer-model');
    // Ni hors de la review : seul le fichier fait foi.
    writeFileSync(s.stubLog, '');
    rmSync(out);
    expect(run('a/chatty-model b/writer-model', 'triage')).toContain('a terminé sans écrire la sortie attendue');
    expect(invoked()).toEqual(['a/chatty-model', 'b/writer-model']);
    // Fichier présent mais sans la ligne attendue : pas mieux qu'absent.
    writeFileSync(out, 'une review sans verdict\n');
    expect(() => run('a/plain-model')).toThrow();
  }, 60_000);

  it('recherche : valide les propositions et conserve une sortie exploitable malgré un arrêt du modèle', () => {
    const s = makeStub();
    const out = join(s.dir, 'research-output.json');
    const proposal = ['# La farine du Gué', 'Identifiants : aucun', ...['Intention', 'Histoire', 'Déroulé', 'Données', 'Textes', 'Étapes', "Critères d'acceptation"].map((t) => `## ${t}\n${'x'.repeat(500)}`)].join('\n');
    const stub = join(s.dir, 'opencode');
    writeFileSync(stub, [
      '#!/usr/bin/env bash',
      'mkdir -p propositions',
      'case "$*" in',
      '  *forged*) echo \'{"issues":[{"kind":"innovation"}]}\' > "$STUB_OUT" ;;',
      '  *draft*) echo "# Une ébauche de fiche" > propositions/extension.md ;;',
      '  *valid-output*) printf "%s\\n" "$STUB_PROPOSAL" > propositions/extension.md; echo "Error: Cancelled a request for input this run cannot answer: Web Search"; exit 1 ;;',
      '  *empty-output*) rm -f propositions/*; echo "cherché, rien trouvé" > propositions/rien.md ;;',
      'esac',
    ].join('\n'));
    const run = (models: string) => execFileSync('bash', [resolve(root, 'scripts/ai/run-opencode.sh'), s.prompt], {
      cwd: s.dir,
      env: envFor(s, { OPENCODE_MODELS: models, OPENCODE_ROLE: 'research', OPENCODE_EXPECT_FILE: out, STUB_OUT: out, STUB_PROPOSAL: proposal }),
      encoding: 'utf8',
      stdio: 'pipe',
    });
    const meta = () => JSON.parse(readFileSync(join(s.dir, 'opencode-meta.json'), 'utf8'));
    expect(run('a/forged a/draft b/valid-output a/plain')).toContain('sortie conservée');
    expect(meta()).toMatchObject({ model: 'b/valid-output', attempt: 3 });
    expect(JSON.parse(readFileSync(out, 'utf8')).issues).toMatchObject([{ kind: 'extension', title: 'La farine du Gué' }]);
    // La sortie vient toujours des fichiers relus par le programme : sans eux, rien, même si le JSON d'avant est encore là.
    rmSync(join(s.dir, 'propositions'), { recursive: true });
    expect(() => run('a/plain')).toThrow();
    run('a/empty-output'); // Le repli explicite « aucune proposition » reste autorisé.
    expect(meta().model).toBe('a/empty-output');
  }, 60_000);

  it('chaque modèle de la chaîne garde une part du budget : aucun modèle expédié en quelques secondes', () => {
    const s = makeStub();
    // Trois modèles lents, budget de 40 s, part plancher de 10 s : les trois doivent être tentés
    // avec au moins leur part. Sans réserve (avant le correctif du run 53174788864), le premier
    // prenait tout le budget et la chaîne s'arrêtait après lui.
    let out = '';
    try {
      out = execFileSync('bash', [resolve(root, 'scripts/ai/run-opencode.sh'), s.prompt], {
        cwd: s.dir,
        env: envFor(s, {
          OPENCODE_MODELS: 'other/slow-a:free other/slow-b:free other/slow-c:free',
          OPENCODE_TIMEOUT_MIN: '2',
          OPENCODE_MIN_SHARE_S: '10',
          OPENCODE_BUDGET_S: '40',
        }),
        encoding: 'utf8',
      });
    } catch (e) {
      out = String((e as { stdout?: string }).stdout ?? '');
    }
    const timeouts = [...out.matchAll(/modèle (\d)\/(\d), timeout (\d+)s/g)].map((m) => Number(m[3]));
    // Les trois modèles ont été tentés et chacun a eu au moins sa part (10 s), pas 3 s.
    expect(timeouts).toHaveLength(3);
    for (const t of timeouts) expect(t).toBeGreaterThanOrEqual(10);
    expect(readFileSync(s.stubLog, 'utf8').trim().split('\n')).toEqual([
      'other/slow-a:free', 'other/slow-b:free', 'other/slow-c:free',
    ]);
  }, 120_000);

  it('budget global : la tentative en cours est tuée au budget, pas au timeout du job', () => {
    const s = makeStub();
    const t0 = Date.now();
    expect(() => execFileSync('bash', [resolve(root, 'scripts/ai/run-opencode.sh'), s.prompt], {
      cwd: s.dir,
      env: envFor(s, {
        OPENCODE_MODELS: 'other/slow-model:free',
        OPENCODE_TIMEOUT_MIN: '2',
        OPENCODE_BUDGET_S: '12',
      }),
      stdio: 'pipe',
    })).toThrow();
    // Le modèle a bien démarré, puis a été tué vers ~12-14 s (budget, polling 2 s),
    // très loin du timeout nominal de 120 s comme du sleep stub de 30 s.
    expect(readFileSync(s.stubLog, 'utf8').trim()).toBe('other/slow-model:free');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(10_000);
    expect(Date.now() - t0).toBeLessThan(25_000);
  }, 60_000);
});
