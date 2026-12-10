import { describe, it, expect } from 'vitest';
import * as node from '../server/src/mobs';
import * as cf from '../server/cloudflare/src/mobs';
import { VILLAGE_SAFE_RADIUS, ZONES } from '../server/src/gameplay';
import { pointInPolygon } from '../server/src/zones';

// IA des mobs : passifs tant qu'on ne les attaque pas, riposte bornée (leash),
// jamais dans le village, mort/respawn, butin déterministe.

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const NOW = 10_000;
const SQUARE: Array<[number, number]> = [[10, 10], [30, 10], [30, 30], [10, 30]];

describe('apparition des mobs', () => {
  it('répartis dans le polygone, jamais dans le village', () => {
    const pos = node.spawnPositions(18, seeded(42), SQUARE);
    expect(pos).toHaveLength(18);
    for (const p of pos) {
      expect(pointInPolygon(p.x, p.z, SQUARE), JSON.stringify(p)).toBe(true);
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(VILLAGE_SAFE_RADIUS);
    }
  });

  it('déterministe avec le même rng, différent avec un autre', () => {
    expect(node.spawnPositions(6, seeded(7), SQUARE)).toEqual(node.spawnPositions(6, seeded(7), SQUARE));
    expect(node.spawnPositions(6, seeded(7), SQUARE)).not.toEqual(node.spawnPositions(6, seeded(8), SQUARE));
    expect(node.spawnPositions(0, seeded(1), SQUARE)).toEqual([]);
  });

  it('harde initiale : chaque zone a son effectif, dans son contour, hors avant-postes', () => {
    const world = node.spawnWorldMobs(seeded(11));
    expect(new Set(world.map((m) => m.id)).size).toBe(world.length);
    for (const z of ZONES) {
      const expected = z.spawns.reduce((n, s) => n + s.count, 0);
      const inZone = world.filter((m) => pointInPolygon(m.x, m.z, z.poly));
      expect(inZone.length, z.id).toBe(expected);
      for (const s of z.spawns) expect(inZone.filter((m) => m.type === s.type).length, s.type).toBe(s.count);
    }
    for (const m of world) {
      expect(Math.hypot(m.x, m.z)).toBeGreaterThan(VILLAGE_SAFE_RADIUS);
      expect(Math.hypot(m.x, m.z)).toBeLessThanOrEqual(node.MOB_WORLD_RADIUS);
      expect(ZONES.some((z) => pointInPolygon(m.x, m.z, z.poly)), m.id).toBe(true);
    }
  });

  it('Node / Cloudflare identiques', () => {
    expect(cf.spawnPositions(10, seeded(3), SQUARE)).toEqual(node.spawnPositions(10, seeded(3), SQUARE));
    expect(cf.spawnWorldMobs(seeded(4))).toEqual(node.spawnWorldMobs(seeded(4)));
    expect(cf.MOB_TYPES).toEqual(node.MOB_TYPES);
    expect(cf.MOB_WORLD_RADIUS).toBe(node.MOB_WORLD_RADIUS);
  });
});

describe('IA des mobs', () => {
  const mob = (over: Partial<node.Mob> = {}): node.Mob => ({ ...node.makeMob('m1', 'sanglier', 20, 0), wanderAt: NOW + 60_000, ...over });
  const player = (over: Partial<node.MobTarget> = {}): node.MobTarget => ({ id: 'p1', x: 21, z: 0, dead: false, ...over });

  it('PASSIF au repos : ne poursuit ni n\'attaque un joueur proche', () => {
    const r = node.stepMob(mob(), [player({ x: 20.5 })], NOW, 0.05, seeded(1));
    expect(r.attack).toBeNull();
    expect(r.mob.targetId).toBeNull();
    expect(r.mob.state).toBe('idle');
  });

  it('aggro SEULEMENT après avoir été frappé, puis poursuite et attaque à portée', () => {
    let m = mob();
    const hit = node.damageMob(m, 10, 'p1', NOW);
    m = hit.mob;
    expect(m.targetId).toBe('p1');
    expect(m.state).toBe('chase');
    expect(m.hp).toBe(m.maxHp - 10);

    // loin : avance vers la cible
    const far = node.stepMob(m, [player({ x: 30, z: 0 })], NOW, 0.1, seeded(1));
    expect(far.mob.x).toBeGreaterThan(m.x);
    expect(far.attack).toBeNull();

    // à portée : attaque, puis cooldown
    const near = node.stepMob({ ...m, x: 20, z: 0 }, [player({ x: 21 })], NOW, 0.05, seeded(1));
    expect(near.attack).toEqual({ targetId: 'p1', damage: node.mobType('sanglier').damage });
    const cd = node.stepMob({ ...near.mob, x: 20 }, [player({ x: 21 })], NOW + 100, 0.05, seeded(1));
    expect(cd.attack).toBeNull(); // cooldown pas écoulé
    const again = node.stepMob({ ...near.mob, x: 20 }, [player({ x: 21 })], NOW + node.mobType('sanglier').attackCooldownMs, 0.05, seeded(1));
    expect(again.attack).not.toBeNull();
  });

  it('leash : une cible trop loin fait rentrer le mob, qui se soigne chez lui', () => {
    let m = mob({ x: 30, z: 0, hp: 10 });
    m = node.damageMob(m, 1, 'p1', NOW).mob;
    // cible à 30 du point d'apparition (20,0) : au-delà du leash*1.4
    const r = node.stepMob(m, [player({ x: 60, z: 0 })], NOW, 0.1, seeded(1));
    expect(r.mob.targetId).toBeNull();
    expect(r.mob.state).toBe('return');
    let cur = r.mob;
    for (let i = 0; i < 200 && cur.state === 'return'; i += 1) cur = node.stepMob(cur, [], NOW, 0.1, seeded(i)).mob;
    expect(cur.x).toBeCloseTo(20, 5);
    expect(cur.state).toBe('idle');
    expect(cur.hp).toBe(cur.maxHp); // soigné au bercail
  });

  it('n\'entre JAMAIS dans la zone sûre du village', () => {
    const m = mob({ x: VILLAGE_SAFE_RADIUS + 1, z: 0 });
    const aggro = node.damageMob(m, 1, 'p1', NOW).mob;
    const r = node.stepMob(aggro, [player({ x: 0, z: 0 })], NOW, 0.5, seeded(1));
    expect(r.mob.targetId).toBeNull(); // la cible dans le village est ignorée
    expect(Math.hypot(r.mob.x, r.mob.z)).toBeGreaterThanOrEqual(VILLAGE_SAFE_RADIUS - 0.001);
  });

  it('mort -> cadavre hors state -> respawn complet à la maison', () => {
    const m = mob();
    const r = node.damageMob(m, 999, 'p1', NOW);
    expect(r.killed).toBe(true);
    expect(r.mob.state).toBe('dead');
    expect(r.mob.hp).toBe(0);
    expect(r.mob.deadUntil).toBe(NOW + node.mobType('sanglier').respawnMs);
    const still = node.stepMob(r.mob, [], NOW + 1000, 0.05, seeded(1));
    expect(still.mob.state).toBe('dead');
    const back = node.stepMob(r.mob, [], NOW + node.mobType('sanglier').respawnMs, 0.05, seeded(1));
    expect(back.mob.state).toBe('idle');
    expect(back.mob.hp).toBe(back.mob.maxHp);
    expect(back.mob.x).toBe(back.mob.homeX);
    expect(back.mob.contributors).toEqual({});
  });

  it('contribution cumulée et butin déterministe', () => {
    let m = mob();
    m = node.damageMob(m, 5, 'p1', NOW).mob;
    m = node.damageMob(m, 7, 'p2', NOW).mob;
    expect(m.contributors).toEqual({ p1: 5, p2: 7 });
    const lootA = node.rollMobLoot('sanglier', seeded(5));
    expect(node.rollMobLoot('sanglier', seeded(5))).toEqual(lootA);
    for (const l of lootA) expect(l.count).toBeGreaterThan(0);
    const gold = node.mobGold('sanglier', seeded(2));
    expect(gold).toBeGreaterThanOrEqual(node.mobType('sanglier').goldMin);
    expect(gold).toBeLessThanOrEqual(node.mobType('sanglier').goldMax);
  });

  it('Node / Cloudflare : mêmes décisions à rng égal', () => {
    const fresh = () => node.makeMob('m1', 'sanglier', 20, 0);
    const a = node.stepMob(node.damageMob(fresh(), 4, 'p1', NOW).mob, [player()], NOW, 0.05, seeded(9));
    const b = cf.stepMob(cf.damageMob(cf.makeMob('m1', 'sanglier', 20, 0), 4, 'p1', NOW).mob, [player()], NOW, 0.05, seeded(9));
    expect(b.mob).toEqual(a.mob);
    expect(b.attack).toEqual(a.attack);
  });
});
