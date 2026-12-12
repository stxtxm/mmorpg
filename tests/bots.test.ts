import { describe, it, expect } from 'vitest';
import * as node from '../server/src/bots';
import * as cf from '../server/cloudflare/src/bots';

// IA des bots habitants + audit du monde (QA vivant) : pure, déterministe avec un rng injecté.

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const NOW = 50_000;

const baseView = (over: Partial<node.BotWorldView> = {}): node.BotWorldView => ({
  self: { id: 'b1', x: 0, z: 0, hp: 100, maxHp: 100, level: 1, dead: false },
  mobs: [], npcs: [], quests: [], items: {}, safeRadius: 16,
  ...over,
});

const mem = () => node.createBotMemory();

describe('bots habitants', () => {
  it('mort : aucune action (le serveur gère la réapparition)', () => {
    const r = node.botTick(baseView({ self: { id: 'b1', x: 0, z: 0, hp: 0, maxHp: 100, level: 1, dead: true } }), mem(), NOW, seeded(1));
    expect(r.action).toEqual({ move: { dx: 0, dz: 0 } });
    expect(r.memory.targetId).toBeNull();
  });

  it('survie : boit une potion si blessé et qu\'il en a une', () => {
    const r = node.botTick(baseView({ self: { id: 'b1', x: 0, z: 0, hp: 10, maxHp: 100, level: 1, dead: false }, items: { 'potion-soin': 1 } }), mem(), NOW, seeded(1));
    expect(r.action.usePotion).toBe(true);
  });

  it('survie : fuit vers le village sans potion', () => {
    const r = node.botTick(baseView({ self: { id: 'b1', x: 30, z: 0, hp: 10, maxHp: 100, level: 1, dead: false } }), mem(), NOW, seeded(1));
    expect(r.action.move.dx).toBeLessThan(0);
    expect(r.action.usePotion).toBeUndefined();
  });

  it('quête prête : marche vers le rendeur puis rend la quête', () => {
    const quests = [{ id: 'q1', giver: 'npc-a', turnIn: 'npc-b', title: 'Q1', accepted: true, completed: false, ready: true, available: false }];
    const far = node.botTick(baseView({ quests, npcs: [{ id: 'npc-b', x: 10, z: 0 }] }), mem(), NOW, seeded(1));
    expect(far.action.move.dx).toBeGreaterThan(0);
    const near = node.botTick(baseView({ quests, npcs: [{ id: 'npc-b', x: 2, z: 0 }] }), mem(), NOW, seeded(1));
    expect(near.action.turnIn).toBe('q1');
    expect(near.action.talk).toBe('npc-b');
  });

  it('quête disponible : va voir le donneur et l\'accepte', () => {
    const quests = [{ id: 'q1', giver: 'npc-a', turnIn: 'npc-a', title: 'Q1', accepted: false, completed: false, ready: false, available: true }];
    const r = node.botTick(baseView({ quests, npcs: [{ id: 'npc-a', x: 1, z: 0 }] }), mem(), NOW, seeded(1));
    expect(r.action.accept).toBe('q1');
  });

  it('chasse : se rapproche du mob le plus proche puis attaque à portée', () => {
    const view = baseView({ mobs: [{ id: 'm1', x: 10, z: 0, hp: 30, state: 'idle' }] });
    const approach = node.botTick(view, mem(), NOW, seeded(1));
    expect(approach.action.move.dx).toBeGreaterThan(0);
    expect(approach.action.attack).toBeUndefined();
    const inRange = node.botTick(baseView({ mobs: [{ id: 'm1', x: 1, z: 0, hp: 30, state: 'idle' }] }), mem(), NOW, seeded(1));
    expect(inRange.action.attack).toBeDefined();
  });

  it('distance parcourue suivie', () => {
    let memory = { ...mem(), lastX: 0, lastZ: 0 };
    const r = node.botTick(baseView({ self: { id: 'b1', x: 3, z: 4, hp: 100, maxHp: 100, level: 1, dead: false } }), memory, NOW, seeded(1));
    memory = r.memory;
    expect(memory.distance).toBeCloseTo(5, 5);
  });

  it('Node / Cloudflare : mêmes décisions à rng égal', () => {
    const view = baseView({ mobs: [{ id: 'm1', x: 6, z: 2, hp: 20, state: 'idle' }], quests: [{ id: 'q1', giver: 'npc-a', turnIn: 'npc-a', title: 'Q1', accepted: false, completed: false, ready: false, available: true }], npcs: [{ id: 'npc-a', x: -2, z: 0 }] });
    const a = node.botTick(view, mem(), NOW, seeded(11));
    const b = cf.botTick(view, cf.createBotMemory(), NOW, seeded(11));
    expect(b.action).toEqual(a.action);
    expect(b.memory).toEqual(a.memory);
  });

  it('boutique : achète une potion si stock < 3 et or suffisant', () => {
    const view = baseView({
      items: { 'potion-soin': 1 },
      gold: 30,
      shops: [{ npc: 'npc-marchande', items: [{ item: 'potion-soin', price: 12 }] }],
      npcs: [{ id: 'npc-marchande', x: 1.5, z: 0 }],
    });
    const r = node.botTick(view, mem(), NOW, seeded(2));
    expect(r.action.buy).toEqual({ item: 'potion-soin', npc: 'npc-marchande' });
    expect(r.action.talk).toBe('npc-marchande');
  });

  it('boss : esquive pendant le windup imminent puis attaque', () => {
    const boss = { id: 'boss-t1', x: 2, z: 0, hp: 300, maxHp: 400, state: 'windup', windupIn: 400 };
    const rDodge = node.botTick(baseView({ self: { id: 'b1', x: 0, z: 0, hp: 100, maxHp: 100, level: 3, dead: false }, boss }), mem(), NOW, seeded(3));
    expect(rDodge.action.attack).toBe('dodge');
    const rHit = node.botTick(baseView({ self: { id: 'b1', x: 0, z: 0, hp: 100, maxHp: 100, level: 3, dead: false }, boss: { ...boss, windupIn: 0, state: 'aggro' } }), mem(), NOW, seeded(3));
    expect(rHit.action.attack).toBeDefined();
  });

  it('boss prioritaire sur les mobs (niveau >= 2, bonne santé), ignoré en dessous', () => {
    const boss = { id: 'boss-t1', x: 30, z: 0, hp: 300, maxHp: 400, state: 'aggro', windupIn: 0 };
    const mobFar = { id: 'm1', x: -10, z: 0, hp: 30, state: 'idle' as const };
    // Niveau 3 en pleine santé : marche vers le boss, pas vers le mob.
    const rBoss = node.botTick(baseView({ self: { id: 'b1', x: 0, z: 0, hp: 100, maxHp: 100, level: 3, dead: false }, boss, mobs: [mobFar] }), mem(), NOW, seeded(3));
    expect(rBoss.action.move.dx).toBeGreaterThan(0);
    expect(rBoss.memory.targetId).toBeNull();
    // À portée du boss avec un mob ailleurs dans le monde : attaque le boss.
    const rHit = node.botTick(baseView({ self: { id: 'b1', x: 28, z: 0, hp: 100, maxHp: 100, level: 3, dead: false }, boss, mobs: [mobFar] }), mem(), NOW, seeded(3));
    expect(rHit.action.attack).toBeDefined();
    // Niveau 1 : le boss est ignoré, le mob reste la cible.
    const rLow = node.botTick(baseView({ self: { id: 'b1', x: 0, z: 0, hp: 100, maxHp: 100, level: 1, dead: false }, boss, mobs: [mobFar] }), mem(), NOW, seeded(3));
    expect(rLow.action.move.dx).toBeLessThan(0);
    expect(rLow.memory.targetId).toBe('m1');
    // PV à 45 % (équilibre sous les frappes du boss) : le boss est engagé dès 40 %.
    const rHurt = node.botTick(baseView({ self: { id: 'b1', x: 28, z: 0, hp: 45, maxHp: 100, level: 3, dead: false }, boss, mobs: [mobFar] }), mem(), NOW, seeded(3));
    expect(rHurt.action.attack).toBeDefined();
  });

  it('cible collante abandonnée si un mob est nettement plus proche', () => {
    const far = { id: 'far', x: -80, z: 0, hp: 30, state: 'idle' as const };
    const near = { id: 'near', x: 5, z: 0, hp: 30, state: 'idle' as const };
    const memory = { ...mem(), targetId: 'far' };
    const r = node.botTick(baseView({ mobs: [far, near] }), memory, NOW, seeded(1));
    expect(r.memory.targetId).toBe('near');
    expect(r.action.move.dx).toBeGreaterThan(0);
    // Écart faible (< 15 u) : la cible mémorisée est conservée.
    const proche = { id: 'proche', x: 25, z: 0, hp: 30, state: 'idle' as const };
    const loin = { id: 'loin', x: 30, z: 0, hp: 30, state: 'idle' as const };
    const r2 = node.botTick(baseView({ mobs: [loin, proche] }), { ...mem(), targetId: 'loin' }, NOW, seeded(1));
    expect(r2.memory.targetId).toBe('loin');
  });
});

describe('audit du monde (QA des bots)', () => {
  const cleanPlayer = { id: 'p1', name: 'Joueur', x: 0, z: 0, hp: 100, maxHp: 100, level: 1, dead: false, respawnIn: 0, quests: [] };
  const cleanMob = { id: 'm1', type: 'sanglier', x: 20, z: 0, hp: 30, maxHp: 36, state: 'idle' };

  it('monde sain : aucun constat', () => {
    expect(node.auditWorld([cleanPlayer], [cleanMob], 50, 16)).toEqual([]);
  });

  it('détecte mob dans le village, PV invalides, positions non finies', () => {
    const types = node.auditWorld(
      [
        { ...cleanPlayer, hp: 120 },
        { ...cleanPlayer, id: 'p2', x: Number.NaN },
      ],
      [
        { ...cleanMob, x: 3, z: 0 },
        { ...cleanMob, id: 'm2', hp: -1 },
        { ...cleanMob, id: 'm3', z: Number.POSITIVE_INFINITY },
      ],
      50,
      16,
    ).map((f) => f.type);
    expect(types).toContain('player_hp_out_of_range');
    expect(types).toContain('player_pos_nan');
    expect(types).toContain('mob_in_village');
    expect(types).toContain('mob_hp_invalid');
    expect(types).toContain('mob_pos_nan');
  });

  it('détecte mort/vivant incohérent et progression de quête hors bornes', () => {
    const types = node.auditWorld(
      [
        { ...cleanPlayer, dead: true, hp: 50 },
        { ...cleanPlayer, id: 'p2', dead: false, respawnIn: 4000 },
        { ...cleanPlayer, id: 'p3', quests: [{ id: 'q-sangliers', progress: [999] }] },
        { ...cleanPlayer, id: 'p4', quests: [{ id: 'q-inconnue', progress: [] }] },
      ],
      [],
      50,
      16,
    ).map((f) => f.type);
    expect(types).toContain('dead_with_hp');
    expect(types).toContain('alive_with_respawn');
    expect(types).toContain('quest_progress_invalid');
    expect(types).toContain('quest_unknown');
  });

  it('Node / Cloudflare identiques', () => {
    const players = [{ ...cleanPlayer, hp: 300 }];
    const mobs = [{ ...cleanMob, x: 1 }];
    expect(cf.auditWorld(players, mobs, 50, 16)).toEqual(node.auditWorld(players, mobs, 50, 16));
  });

  it('détecte doublons, mort bloquée, boss invalide et accepte les quêtes journalières', () => {
    const types = node.auditWorld(
      [
        cleanPlayer,
        { ...cleanPlayer },
        { ...cleanPlayer, id: 'p2', dead: true, hp: 0, respawnIn: 0, xp: -5, gold: -2, quests: [{ id: 'daily-kill-3-sanglier', progress: [1] }] },
      ],
      [cleanMob, { ...cleanMob }],
      50,
      16,
      { id: 'boss-t1', x: 60, z: 0, hp: -1, maxHp: 400, tier: 0, state: 'aggro' },
    ).map((f) => f.type);
    expect(types).toContain('duplicate_player_id');
    expect(types).toContain('duplicate_mob_id');
    expect(types).toContain('dead_stuck');
    expect(types).toContain('player_xp_invalid');
    expect(types).toContain('player_gold_invalid');
    expect(types).toContain('boss_out_of_bounds');
    expect(types).toContain('boss_hp_invalid');
    expect(types).toContain('boss_tier_invalid');
    expect(types).not.toContain('quest_unknown');
  });

  it('télémétrie buildBotsTelemetry identique Node / Cloudflare et signaux actionnables', () => {
    const sampleBots: node.BotReportBotInput[] = [
      {
        name: 'Bot-Aria', level: 10, xp: 500, gold: 400, hp: 200, maxHp: 200, dead: false,
        kills: 80, deaths: 0, questsDone: 4, potions: 2, skills: 15, dodges: 5, shopBuys: 3, bossHits: 0,
        damageDealt: 1200, damageTaken: 300, distance: 900, items: { 'defense-sanglier': 65, 'potion-soin': 4 },
      },
    ];
    const perf = { tickAvgMs: 4.5, tickMaxMs: 52, slowTicks: 6, wsPeakPlayers: 4, wsInvalidMsgs: 1, wsRateLimited: 0 };
    const tNode = node.buildBotsTelemetry(sampleBots, 240_000, true, perf);
    const tCf = cf.buildBotsTelemetry(sampleBots, 240_000, true, perf);
    expect(tCf).toEqual(tNode);
    expect(tNode.coverage.shopUsed).toBe(true);
    expect(tNode.coverage.skillsUsed).toBe(true);
    expect(tNode.coverage.dodgeUsed).toBe(true);
    const codes = tNode.signals.map((s) => s.code);
    expect(codes).toContain('server_tick_slow');
    expect(codes).toContain('economy_item_hoarding');
    expect(codes).toContain('combat_zero_deaths');
    expect(codes).toContain('boss_never_engaged');
  });
});
