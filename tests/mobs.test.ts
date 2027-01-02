import { describe, it, expect } from 'vitest';
import * as node from '../server/src/mobs';
import * as cf from '../server/cloudflare/src/mobs';
import { VILLAGE_SAFE_RADIUS, ZONES } from '../server/src/gameplay';
import { CAMPS } from '../server/src/geography';
import { SLAM_WINDUP_MS } from '../server/src/protocol';
import { applyMove, skirt } from '../server/src/movement';
import { isFree } from '../server/src/solids';
import { PLANTS } from '../server/src/solids-data';
import { pointInPolygon } from '../server/src/zones';

// IA des mobs : passifs tant qu'on ne les attaque pas, riposte bornée (leash),
// jamais dans le village, mort/respawn, butin déterministe ; choix de cible, meute, attaque à vue.

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const NOW = 10_000;
const CAMP = { x: 40, z: 40, r: 14 };
const ELITE_LAIRS = CAMPS.filter((c) => c.spawns.some((s) => node.MOB_TYPES[s.type].elite));

describe('apparition des mobs', () => {
  it('répartis dans le disque du camp, espacés les uns des autres', () => {
    const pos = node.campPositions(CAMP, 8, seeded(42));
    expect(pos).toHaveLength(8);
    for (const p of pos) {
      expect(Math.hypot(p.x - CAMP.x, p.z - CAMP.z), JSON.stringify(p)).toBeLessThanOrEqual(CAMP.r);
      for (const o of pos) if (o !== p) expect(Math.hypot(p.x - o.x, p.z - o.z)).toBeGreaterThan(3);
    }
  });

  it('déterministe avec le même rng, différent avec un autre', () => {
    expect(node.campPositions(CAMP, 6, seeded(7))).toEqual(node.campPositions(CAMP, 6, seeded(7)));
    expect(node.campPositions(CAMP, 6, seeded(7))).not.toEqual(node.campPositions(CAMP, 6, seeded(8)));
    expect(node.campPositions(CAMP, 0, seeded(1))).toEqual([]);
  });

  it('harde initiale : chaque zone a son effectif, dans ses camps', () => {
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
      expect(CAMPS.some((c) => c.spawns.some((s) => s.type === m.type) && Math.hypot(m.x - c.x, m.z - c.z) <= c.r), m.id).toBe(true);
    }
  });

  it('Node / Cloudflare identiques', () => {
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

  it('poursuite : la bête et un joueur qui la cherche ne tournent pas sans fin autour du même rocher', () => {
    // Relevé en simulation : tous deux longent ce rocher isolé dans le même sens, à 2,5 u l'un de l'autre.
    let lynx = { ...node.makeMob('m', 'lynx-des-neiges', 120.66, -110.71), state: 'chase', targetId: 'p1', turn: -1.2 } as node.Mob;
    let hunter = { x: 118.14, z: -110.83, turn: -0.6 }, t = 0;
    const rng = seeded(2), gap = (): number => Math.hypot(lynx.x - hunter.x, lynx.z - hunter.z);
    for (; gap() > node.mobType(lynx.type).attackRange && t < 30_000; t += 50) {
      const dx = (lynx.x - hunter.x) / gap(), dz = (lynx.z - hunter.z) / gap();
      hunter = skirt(hunter, dx, dz, 0.3, hunter.turn, (x, z) => applyMove(hunter, x, z, 0.05));
      lynx = node.stepMob(lynx, [player(hunter)], NOW + t, 0.05, rng).mob;
    }
    expect(t).toBeLessThan(30_000);
  });

  it('poursuite : contourne un arbre, et la meute entoure sa proie au lieu de s’empiler', () => {
    // Un chêne isolé, hors du village : la meute d'un côté, la proie de l'autre.
    const [x, z] = PLANTS.chene.find(([tx, tz]) => Math.hypot(tx, tz) > 40 && [-3, 0, 3].every((dz) => isFree(tx - 6, tz + dz, 0.5) && isFree(tx + 4, tz + dz, 0.5)))!;
    let wolves = [-3, -1, 1, 3].map((dz, i) => ({ ...node.makeMob(`m${i}`, 'loup-gris', x - 6, z + dz), state: 'chase' as const, targetId: 'p1' }) as node.Mob);
    const prey = player({ x: x + 4, z });
    for (let t = 0; t < 8000; t += 50) {
      wolves = wolves.map((m) => node.stepMob(m, [prey], NOW + t, 0.05, seeded(1), undefined, [...wolves, prey]).mob);
      for (const m of wolves) expect(isFree(m.x, m.z, 0.49), `loup dans l'arbre en ${m.x}, ${m.z}`).toBe(true);
    }
    for (const m of wolves) {
      expect(Math.hypot(m.x - prey.x, m.z - prey.z)).toBeLessThanOrEqual(node.mobType('loup-gris').attackRange);
      for (const o of wolves) if (o !== m) expect(Math.hypot(m.x - o.x, m.z - o.z)).toBeGreaterThan(0.9);
    }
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

  it('équilibrage : dégâts et rayons de meute réglés par la simulation (docs/GAMEPLAY.md)', () => {
    const tuned = Object.fromEntries(Object.values(node.MOB_TYPES).map((t) => [t.type, [t.damage, t.assistRange ?? 0]]));
    expect(tuned).toEqual({
      sanglier: [2, 0], 'vieux-solitaire': [12, 0],
      'loup-gris': [11, 0], 'ours-brun': [16, 0], 'croc-noir': [13, 5],
      'loup-de-brume': [13, 8], 'oeil-pale': [17, 0],
      harfang: [12, 8], 'ours-des-falaises': [16, 0], patriarche: [14, 0],
      'vipere-des-roseaux': [16, 0], 'tortue-des-vases': [22, 0], 'vieille-ecaille': [25, 0],
      'lynx-des-neiges': [18, 9], 'cerf-de-givre': [24, 0], 'griffe-blanche': [24, 0],
      revenant: [28, 0], spectre: [20, 7], 'roi-dechu': [27, 0],
    });
  });

  it('élites : au moins une par zone, chacune seule dans son repaire, passives, endurantes, lentes à revenir ; les potions ne tombent que sur elles', () => {
    for (const c of ELITE_LAIRS) expect(c.spawns.map((s) => s.count), c.id).toEqual([1]);
    for (const z of ZONES) {
      const types = z.spawns.map((s) => node.MOB_TYPES[s.type]);
      const ordinary = types.filter((t) => !t.elite);
      expect(types.length, z.id).toBeGreaterThan(ordinary.length);
      for (const elite of types.filter((t) => t.elite)) {
        expect(elite.aggroRange, elite.type).toBe(0);
        expect(elite.maxHp, elite.type).toBeGreaterThanOrEqual(2 * Math.max(...ordinary.map((t) => t.maxHp)));
        expect(elite.xp, elite.type).toBeGreaterThanOrEqual(2 * Math.max(...ordinary.map((t) => t.xp)));
        expect(elite.respawnMs, elite.type).toBeGreaterThanOrEqual(90_000);
        expect(elite.drops.every((d) => d.chance === 1), elite.type).toBe(true);
      }
    }
    for (const t of Object.values(node.MOB_TYPES)) {
      if (!t.elite) expect(t.drops.some((d) => d.item.startsWith('potion')), t.type).toBe(false);
    }
  });

  it('frappe lourde : toute élite en a une, elle seule ; annoncée, immobile, puis tout le rayon ; une toutes les 9 s', () => {
    for (const t of Object.values(node.MOB_TYPES)) expect((t.slam ?? 0) > t.attackRange, t.type).toBe(t.elite === true);
    const def = node.mobType('croc-noir');
    let m = node.damageMob(node.makeMob('e', 'croc-noir', 60, 0), 1, 'p1', NOW).mob;
    const slams: number[] = [], windups: number[] = [];
    for (let t = 0; t <= 20_000; t += 50) {
      const before = m.state;
      const r = node.stepMob(m, [player({ x: 61, z: 0 })], NOW + t, 0.05, seeded(1));
      m = r.mob;
      if (m.state === 'windup' && before !== 'windup') windups.push(t);
      if (m.state === 'windup') expect([r.attack, m.x, m.z]).toEqual([null, 60, 0]);
      if (r.attack?.radius) { slams.push(t); expect(r.attack).toEqual({ targetId: 'p1', damage: Math.round(def.damage * node.SLAM_POWER), radius: def.slam }); }
      else if (r.attack) expect(r.attack.damage).toBe(def.damage);
    }
    // La première à mi-temps du combat, puis à intervalle régulier ; chacune tombe SLAM_WINDUP_MS après son annonce.
    expect(windups[0]).toBe(node.SLAM_EVERY_MS / 2);
    expect(slams).toEqual(windups.map((t) => t + SLAM_WINDUP_MS).filter((t) => t <= 20_000));
    expect(slams.length).toBe(2);
    expect(windups[1]).toBe(slams[0] + node.SLAM_EVERY_MS);
  });

  it('frappe lourde : la cible partie, elle tombe quand même ; un coup reçu ne l’interrompt pas ; la mort, si', () => {
    const wound = (over: Partial<node.Mob> = {}): node.Mob => ({ ...node.makeMob('e', 'croc-noir', 60, 0), state: 'windup', targetId: 'p1', slamAt: NOW + 500, ...over });
    expect(node.stepMob(wound(), [], NOW + 500, 0.05, seeded(1)).attack?.radius).toBe(node.mobType('croc-noir').slam);
    const hit = node.damageMob(wound(), 5, 'p2', NOW).mob;
    expect(hit).toMatchObject({ state: 'windup', slamAt: NOW + 500 });
    const dead = node.damageMob(wound(), 9999, 'p1', NOW).mob;
    for (let t = 0; t <= 2000; t += 50) expect(node.stepMob(dead, [player({ x: 60.5, z: 0 })], NOW + t, 0.05, seeded(1))).toEqual({ mob: dead, attack: null });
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

  it('splashTargets : la cible et TOUS les monstres vivants dans le rayon, au repos comme en combat', () => {
    const target = mob({ id: 't', x: 0, z: 0 }); // même au repos, la cible est frappée
    const fighting = mob({ id: 'f', x: 2, z: 0, targetId: 'p2', state: 'chase' });
    const idle = mob({ id: 'i', x: 1, z: 0 }); // au repos : touché aussi (attaque de zone)
    const far = mob({ id: 'far', x: 3.2, z: 0, targetId: 'p1', state: 'chase' });
    const dead = mob({ id: 'd', x: 1, z: 1, state: 'dead', hp: 0, targetId: 'p1' });
    const all = [idle, fighting, target, far, dead];
    expect(node.splashTargets(all, 2, 3.1).map((i) => all[i].id)).toEqual(['i', 'f', 't']);
  });

  it('meute : seuls les congénères au repos dans le rayon du monstre frappé répondent', () => {
    const wolf = (id: string, x: number, over: Partial<node.Mob> = {}): node.Mob => ({ ...node.makeMob(id, 'loup-gris', x, 0), ...over });
    const hit = wolf('hit', 0, { targetId: 'p1', state: 'chase' });
    const pack = [hit, wolf('a', 0.9), wolf('b', 1.1), wolf('busy', 1, { targetId: 'p2', state: 'chase' }), wolf('back', 1, { state: 'return' }), mob({ id: 'boar', x: 1, z: 0 })];
    // Le loup gris n'a plus d'appel de meute (équilibrage Bois des Ombres) : frapper un loup n'attire personne.
    expect(node.packAssist(pack, hit)).toEqual([]);
    // Un sanglier frappé n'appelle personne ; un loup de brume, ceux de son rayon.
    expect(node.packAssist([mob({ id: 'boar' }), wolf('a', 20.5)], mob({ id: 'boar' }))).toEqual([]);
    const mist = node.makeMob('mist', 'loup-de-brume', 0, 0);
    const call = node.mobType('loup-de-brume').assistRange!;
    const mistMate = (id: string, x: number): node.Mob => node.makeMob(id, 'loup-de-brume', x, 0);
    expect(node.packAssist([mist, mistMate('a', call - 0.1), mistMate('b', call + 0.1)], mist)).toEqual([1]);
    expect(node.engageMob(wolf('a', 2), 'p1')).toMatchObject({ targetId: 'p1', state: 'chase' });
  });

  it('attaque à vue : le plus proche qui bouge, sans 3 niveaux d’avance, hors du village', () => {
    const m = node.makeMob('v1', 'vipere-des-roseaux', 40, 50); // niveau 11
    const p = (over: Partial<node.Prey> = {}): node.Prey => ({ id: 'p1', x: 43, z: 50, level: 11, dx: 1, dz: 0, ...over });
    expect(node.aggroTarget(m, [p()])).toBe('p1');
    expect(node.aggroTarget(m, [p({ dx: 0, dz: 0 })])).toBeNull();   // immobile (repos, chat) : ignoré
    expect(node.aggroTarget(m, [p({ level: 14 })])).toBeNull();      // 3 niveaux d'avance : ignoré
    expect(node.aggroTarget(m, [p({ level: 13 })])).toBe('p1');
    expect(node.aggroTarget(m, [p({ x: 40.1 + node.mobType(m.type).aggroRange })])).toBeNull(); // hors du rayon
    expect(node.aggroTarget(m, [p(), p({ id: 'p2', x: 41 })])).toBe('p2'); // le plus proche
    expect(node.aggroTarget({ ...m, targetId: 'p9', state: 'chase' }, [p()])).toBeNull(); // déjà occupé
    expect(node.aggroTarget({ ...m, state: 'return' }, [p()])).toBeNull();                // en train de rentrer
    // Joueur dans le village : jamais attaqué, même à portée.
    const edge = { ...m, x: VILLAGE_SAFE_RADIUS + 1, z: 0 };
    expect(node.aggroTarget(edge, [p({ x: VILLAGE_SAFE_RADIUS - 1, z: 0 })])).toBeNull();
    expect(cf.aggroTarget(m, [p()])).toBe('p1');
  });

  it('densité : 2,5 monstres par chasseur, entre la harde de base et un monstre pour 25 u² ; réapparition jusqu’à 3 fois plus courte', () => {
    expect(node.zoneMobTarget(18, 608, 0)).toBe(18);
    expect(node.zoneMobTarget(18, 608, 8)).toBe(20);
    expect(node.zoneMobTarget(18, 608, 50)).toBe(24);   // plafond : 608 u² / 25
    expect(node.zoneMobTarget(20, 1765, 12)).toBe(30);
    expect(node.zoneMobTarget(18, 100, 50)).toBe(18);   // zone minuscule : jamais sous la harde de base
    expect(node.respawnFactor(24, 0)).toBe(1);
    expect(node.respawnFactor(24, 8)).toBe(1);          // 24 monstres pour 8 chasseurs : assez
    expect(node.respawnFactor(24, 20)).toBeCloseTo(0.48);
    expect(node.respawnFactor(24, 500)).toBeCloseTo(1 / 3);
    // Capacité du monde (docs/GAMEPLAY.md) : aire des camps ordinaires de chaque zone et plafond de monstres.
    expect(ZONES.map((z) => Math.round(node.campArea(z.id)))).toEqual([1363, 3340, 2620, 2579, 3327, 3431, 2121]);
    expect(ZONES.reduce((n, z) => n + Math.floor(node.campArea(z.id) / node.MIN_AREA_PER_MOB), 0)).toBe(748);
    // Un monstre tué en zone saturée revient plus vite.
    const dead = node.damageMob(mob(), 999, 'p1', NOW, 0.5).mob;
    expect(dead.deadUntil).toBe(NOW + node.mobType('sanglier').respawnMs / 2);
    expect(cf.zoneMobTarget(20, 1765, 12)).toBe(30);
    expect(cf.respawnFactor(24, 20)).toBeCloseTo(0.48);
  });

  it('passe de densité : +6 au plus par zone, par déficit de type, jamais d’élite ; −4 au plus, seulement des ajoutés au repos, à pleine vie, loin des joueurs', () => {
    const world = node.spawnWorldMobs(seeded(11));
    const bois = ZONES.find((z) => z.id === 'bois-sombres')!;
    const inBois = (list: readonly node.Mob[]): node.Mob[] => list.filter((m) => pointInPolygon(m.homeX, m.homeZ, bois.poly) && !node.mobType(m.type).elite);
    // Sans joueur : la harde de base ne bouge pas.
    const calm = node.rebalanceMobs(world, [], world.length + 1, seeded(1));
    expect(calm.mobs).toEqual(world);
    expect(calm.nextId).toBe(world.length + 1);
    expect(Object.values(calm.respawn)).toEqual(ZONES.map(() => 1));
    // 16 chasseurs dans le Bois (base : 16 loups, 10 ours) : cible 40, six de plus par passe.
    const hunters = Array.from({ length: 16 }, () => ({ x: -150, z: -144 })); // devant Tomas
    let state = { mobs: world, nextId: world.length + 1, respawn: {} as Record<string, number> };
    const sizes: number[] = [];
    const factors: number[] = [];
    for (let pass = 0; pass < 5; pass += 1) {
      state = node.rebalanceMobs(state.mobs, hunters, state.nextId, seeded(pass));
      sizes.push(inBois(state.mobs).length);
      factors.push(state.respawn['bois-sombres']);
    }
    expect(sizes).toEqual([32, 38, 40, 40, 40]);
    expect(factors).toEqual([0.65, 0.8, 0.95, 1, 1]); // mesuré avant l'ajout de la passe
    const added = state.mobs.filter((m) => m.added);
    expect(added.map((m) => m.id)).toEqual(Array.from({ length: 14 }, (_, i) => `m${world.length + 1 + i}`));
    expect(added.every((m) => pointInPolygon(m.homeX, m.homeZ, bois.poly) && Math.hypot(m.x + 150, m.z + 144) >= 8)).toBe(true);
    const count = (type: string): number => inBois(state.mobs).filter((m) => m.type === type).length;
    expect([count('loup-gris'), count('ours-brun')]).toEqual([25, 15]); // proportions de la harde de base
    expect(state.mobs.filter((m) => node.mobType(m.type).elite).length).toBe(ELITE_LAIRS.length);
    expect(state.mobs.length).toBe(world.length + 14); // les autres zones n'ont pas bougé
    // Les chasseurs partent : quatre retirés par passe, jamais un monstre de base, blessé, en combat ou près d'un joueur.
    const [hurt, busy, watched] = added;
    let mobs = state.mobs.map((m): node.Mob => (m.id === hurt.id ? { ...m, hp: m.hp - 1 } : m.id === busy.id ? { ...m, state: 'chase', targetId: 'p1' } : m));
    const watcher = [{ x: watched.x, z: watched.z }];
    const left: number[] = [];
    for (let pass = 0; pass < 8; pass += 1) {
      mobs = node.rebalanceMobs(mobs, watcher, state.nextId, seeded(pass)).mobs;
      left.push(mobs.filter((m) => m.added).length);
    }
    expect(left.slice(0, 2)).toEqual([10, 6]);
    expect(left.at(-1)).toBe(left.at(-2)); // stable
    const kept = mobs.filter((m) => m.added);
    expect(kept.map((m) => m.id)).toEqual(expect.arrayContaining([hurt.id, busy.id, watched.id]));
    expect(kept.every((m) => m.id === hurt.id || m.id === busy.id || Math.hypot(m.x - watched.x, m.z - watched.z) < 15)).toBe(true);
    expect(mobs.filter((m) => !m.added)).toEqual(world);
    expect(cf.rebalanceMobs(world, hunters, world.length + 1, seeded(3))).toEqual(node.rebalanceMobs(world, hunters, world.length + 1, seeded(3)));
  });

  it('Node / Cloudflare : mêmes décisions à rng égal', () => {
    const fresh = () => node.makeMob('m1', 'sanglier', 20, 0);
    const a = node.stepMob(node.damageMob(fresh(), 4, 'p1', NOW).mob, [player()], NOW, 0.05, seeded(9));
    const b = cf.stepMob(cf.damageMob(cf.makeMob('m1', 'sanglier', 20, 0), 4, 'p1', NOW).mob, [player()], NOW, 0.05, seeded(9));
    expect(b.mob).toEqual(a.mob);
    expect(b.attack).toEqual(a.attack);
  });
});
