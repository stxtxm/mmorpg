import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  anomalyFingerprint,
  buildTriageDigest,
  computeSnapshotDelta,
  evaluateTriageNeed,
  normalizeAnomalies,
} from '../scripts/bots/triage-helper.mjs';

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

  it('un rapport en pause ne déclenche aucun triage ni fausse alerte de gel', () => {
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
        world: { players: 3, bots: 3, mobs: 12, bossEnabled: false },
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
        world: { players: 3, bots: 3, mobs: 12, bossEnabled: false },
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
    expect(md).toContain('pos_nan');
  });
});

describe('intégrité pipeline & scripts AI', () => {
  const root = resolve(import.meta.dirname, '..');

  it('conserve exactement les noms de checks requis par master dans ci.yml', () => {
    const ciYml = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8');
    expect(ciYml).toContain('name: typecheck + build + tests');
    expect(ciYml).toContain('name: typecheck Cloudflare worker');
    expect(ciYml).toContain('smoke-browser:');
  });

  it('scripts bash AI syntaxiquement valides (bash -n)', () => {
    execFileSync('bash', ['-n', 'scripts/ai/run-opencode.sh', 'scripts/ai/install-opencode.sh'], { cwd: root });
  });

  it('boucle fermée review REQUEST_CHANGES -> dev -> push -> review présente', () => {
    const revYml = readFileSync(resolve(root, '.github/workflows/ai-review.yml'), 'utf8');
    const devYml = readFileSync(resolve(root, '.github/workflows/ai-dev.yml'), 'utf8');
    expect(revYml).toContain('<!-- ai-fix-cycle -->');
    expect(revYml).toContain('gh workflow run ai-dev.yml -f pr="$PR_NUMBER"');
    expect(devYml).toContain('pr:');
    expect(devYml).toContain('gh workflow run ai-review.yml -f pr="$TARGET_PR"');
  });

  it('server/src/bots.ts et server/cloudflare/src/bots.ts gardent la même logique', () => {
    const nodeBots = readFileSync(resolve(root, 'server/src/bots.ts'), 'utf8').split('\n').slice(6).join('\n');
    const cfBots = readFileSync(resolve(root, 'server/cloudflare/src/bots.ts'), 'utf8').split('\n').slice(6).join('\n');
    expect(cfBots).toBe(nodeBots);
  });
});
