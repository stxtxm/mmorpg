import { describe, it, expect } from 'vitest';
import * as node from '../server/src/mobs';
import * as cf from '../server/cloudflare/src/mobs';
import { VILLAGE_SAFE_RADIUS, ZONES } from '../server/src/gameplay';
import { pointInPolygon } from '../server/src/zones';

// IA des mobs : passifs tant qu'on ne les attaque pas, riposte bornée (leash),
// jamais dans le village, mort/respawn, butin déterministe ; choix de cible, meute, attaque à vue.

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

  it('exigence du propriétaire : tout monstre est passif, sauf la vipère des roseaux et le lynx des neiges', () => {
    const atSight = Object.values(node.MOB_TYPES).filter((t) => t.aggroRange > 0).map((t) => t.type);
    expect(atSight).toEqual(['vipere-des-roseaux', 'lynx-des-neiges']);
    for (const t of Object.values(node.MOB_TYPES)) {
      const prey = [{ id: 'p1', x: 60.5, z: 0, level: 1, dx: 1, dz: 0 }];
      expect(node.aggroTarget(node.makeMob('m1', t.type, 60, 0), prey), t.type).toBe(t.aggroRange > 0 ? 'p1' : null);
    }
  });

  it('élites : un par zone, passifs, endurants, lents à revenir ; les potions ne tombent que sur eux', () => {
    for (const z of ZONES) {
      const elites = z.spawns.filter((s) => node.MOB_TYPES[s.type].elite);
      expect(elites.map((s) => s.count), z.id).toEqual([1]);
      const elite = node.MOB_TYPES[elites[0].type];
      const ordinary = z.spawns.map((s) => node.MOB_TYPES[s.type]).filter((t) => !t.elite);
      expect(elite.aggroRange, elite.type).toBe(0);
      expect(elite.maxHp, elite.type).toBeGreaterThanOrEqual(2 * Math.max(...ordinary.map((t) => t.maxHp)));
      expect(elite.xp, elite.type).toBeGreaterThanOrEqual(2 * Math.max(...ordinary.map((t) => t.xp)));
      expect(elite.respawnMs, elite.type).toBeGreaterThanOrEqual(90_000);
      expect(elite.drops.every((d) => d.chance === 1), elite.type).toBe(true);
    }
    for (const t of Object.values(node.MOB_TYPES)) {
      if (!t.elite) expect(t.drops.some((d) => d.item.startsWith('potion')), t.type).toBe(false);
    }
  });

  it('pickTarget : cible demandée, sinon en combat avec moi, sinon la plus proche ; vivante et à portée', () => {
    const near = mob({ id: 'near', x: 1, z: 0 });
    const mine = mob({ id: 'mine', x: 3, z: 0, targetId: 'p1', state: 'chase' });
    const other = mob({ id: 'other', x: 2, z: 0, targetId: 'p2', state: 'chase' });
    const dead = mob({ id: 'dead', x: 0.5, z: 0, state: 'dead', hp: 0 });
    const all = [dead, near, other, mine, mob({ id: 'loin', x: 9, z: 0 })];
    const pick = (wanted?: unknown, reach = 3.7, list = all): string | undefined => list[node.pickTarget(list, 0, 0, reach, 'p1', wanted)]?.id;
    expect(pick()).toBe('mine');           // déjà en combat avec moi, bien que plus loin
    expect(pick('other')).toBe('other');   // cible explicite
    expect(pick('loin')).toBe('mine');     // hors de portée : ignorée
    expect(pick('dead')).toBe('mine');     // morte : ignorée
    expect(pick({ id: 'near' })).toBe('mine'); // entrée hostile : ignorée
    expect(pick(undefined, 3.7, [dead, near, other])).toBe('near'); // personne sur moi : le plus proche
    expect(pick(undefined, 0.4)).toBeUndefined();
  });

  it('splashTargets : la cible et les monstres déjà en combat dans le rayon, jamais ceux au repos', () => {
    const target = mob({ id: 't', x: 0, z: 0 }); // même au repos, la cible est frappée
    const fighting = mob({ id: 'f', x: 2, z: 0, targetId: 'p2', state: 'chase' });
    const idle = mob({ id: 'i', x: 1, z: 0 });
    const far = mob({ id: 'far', x: 3.2, z: 0, targetId: 'p1', state: 'chase' });
    const dead = mob({ id: 'd', x: 1, z: 1, state: 'dead', hp: 0, targetId: 'p1' });
    const all = [idle, fighting, target, far, dead];
    expect(node.splashTargets(all, 2, 3.1).map((i) => all[i].id)).toEqual(['f', 't']);
  });

  it('meute : seuls les congénères au repos dans le rayon du monstre frappé répondent', () => {
    const wolf = (id: string, x: number, over: Partial<node.Mob> = {}): node.Mob => ({ ...node.makeMob(id, 'loup-gris', x, 0), ...over });
    const hit = wolf('hit', 0, { targetId: 'p1', state: 'chase' });
    const pack = [hit, wolf('a', 2.9), wolf('b', 3.1), wolf('busy', 1, { targetId: 'p2', state: 'chase' }), wolf('back', 1, { state: 'return' }), mob({ id: 'boar', x: 1, z: 0 })];
    expect(node.packAssist(pack, hit).map((i) => pack[i].id)).toEqual(['a']);
    // Un sanglier frappé n'appelle personne ; un loup de brume appelle à 4 u.
    expect(node.packAssist([mob({ id: 'boar' }), wolf('a', 20.5)], mob({ id: 'boar' }))).toEqual([]);
    const mist = node.makeMob('mist', 'loup-de-brume', 0, 0);
    expect(node.packAssist([mist, wolf('a', 3.9), wolf('b', 4.1)], mist)).toEqual([1]);
    expect(node.engageMob(wolf('a', 2), 'p1')).toMatchObject({ targetId: 'p1', state: 'chase' });
  });

  it('attaque à vue : le plus proche qui bouge, sans 3 niveaux d’avance, hors du village', () => {
    const m = node.makeMob('v1', 'vipere-des-roseaux', 40, 50); // niveau 11, vue 4,5 u
    const p = (over: Partial<node.Prey> = {}): node.Prey => ({ id: 'p1', x: 43, z: 50, level: 11, dx: 1, dz: 0, ...over });
    expect(node.aggroTarget(m, [p()])).toBe('p1');
    expect(node.aggroTarget(m, [p({ dx: 0, dz: 0 })])).toBeNull();   // immobile (repos, chat) : ignoré
    expect(node.aggroTarget(m, [p({ level: 14 })])).toBeNull();      // 3 niveaux d'avance : ignoré
    expect(node.aggroTarget(m, [p({ level: 13 })])).toBe('p1');
    expect(node.aggroTarget(m, [p({ x: 44.6 })])).toBeNull();        // hors du rayon
    expect(node.aggroTarget(m, [p(), p({ id: 'p2', x: 41 })])).toBe('p2'); // le plus proche
    expect(node.aggroTarget({ ...m, targetId: 'p9', state: 'chase' }, [p()])).toBeNull(); // déjà occupé
    expect(node.aggroTarget({ ...m, state: 'return' }, [p()])).toBeNull();                // en train de rentrer
    // Joueur dans le village : jamais attaqué, même à portée.
    const edge = { ...m, x: VILLAGE_SAFE_RADIUS + 1, z: 0 };
    expect(node.aggroTarget(edge, [p({ x: VILLAGE_SAFE_RADIUS - 1, z: 0 })])).toBeNull();
    expect(cf.aggroTarget(m, [p()])).toBe('p1');
  });

  it('Node / Cloudflare : mêmes décisions à rng égal', () => {
    const fresh = () => node.makeMob('m1', 'sanglier', 20, 0);
    const a = node.stepMob(node.damageMob(fresh(), 4, 'p1', NOW).mob, [player()], NOW, 0.05, seeded(9));
    const b = cf.stepMob(cf.damageMob(cf.makeMob('m1', 'sanglier', 20, 0), 4, 'p1', NOW).mob, [player()], NOW, 0.05, seeded(9));
    expect(b.mob).toEqual(a.mob);
    expect(b.attack).toEqual(a.attack);
  });
});
