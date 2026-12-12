// Mobs du monde ouvert : contenu, apparition autour du village, IA (errance, riposte,
// poursuite bornée, retour, respawn), choix de cible d'un coup, meute et butin. Module PUR et testable.
// IMPORTANT : server/cloudflare/src/mobs.ts doit rester IDENTIQUE (test de parité).
// Les monstres sont PASSIFS tant qu'on ne les attaque pas (exigence de gameplay) : `aggroRange: 0`,
// élites compris. Seules exceptions, les deux prédateurs des zones de fin, qui attaquent à vue :
// la vipère des roseaux (Marais du Couchant) et le lynx des neiges (Crêtes de Givre).
// La meute (`assistRange`) ne répond qu'à une attaque du joueur.

import { NPCS, VILLAGE_SAFE_RADIUS, ZONES, type ZoneDef } from './gameplay.js';
import { pointInPolygon } from './zones.js';

export interface MobDrop { item: string; chance: number; count: number; }

export interface MobTypeDef {
  type: string;
  name: string;
  level: number;
  maxHp: number;
  damage: number;
  speed: number;            // unités/s en poursuite (le joueur court à 6 : au-delà, on ne le sème pas)
  aggroRange: number;       // 0 = passif (ne riposte que frappé) ; > 0 = attaque à vue à cette distance
  assistRange?: number;     // meute : rayon dans lequel les congénères au repos rejoignent un membre frappé
  attackRange: number;
  attackCooldownMs: number;
  leashRange: number;       // distance max à son point d'apparition avant de rentrer
  xp: number;
  goldMin: number;
  goldMax: number;
  respawnMs: number;
  wanderRadius: number;
  /** Monstre rare, un par zone : au moins deux fois les PV du plus gros monstre ordinaire de sa zone, butin garanti, réapparition longue. */
  elite?: true;
  drops: MobDrop[];
}

// Réglage (docs/GAMEPLAY.md) : un monstre de son niveau tombe en 4 à 10 s et coûte 15 à 35 % des PV ;
// un élite, 10 à 25 s et 40 à 95 %. Potions en butin sur les élites seulement : le soin se paie
// en repos ou en or. Dans l'ordre des zones.
export const MOB_TYPES: Record<string, MobTypeDef> = {
  sanglier: {
    type: 'sanglier', name: 'Sanglier des bois', level: 2, maxHp: 120, damage: 7, speed: 3.1, aggroRange: 0,
    attackRange: 1.9, attackCooldownMs: 1300, leashRange: 14, xp: 20, goldMin: 1, goldMax: 3, respawnMs: 12000, wanderRadius: 5,
    drops: [{ item: 'defense-sanglier', chance: 0.65, count: 1 }],
  },
  'vieux-solitaire': {
    type: 'vieux-solitaire', name: 'Vieux Solitaire', level: 3, maxHp: 330, damage: 11, speed: 3.0, aggroRange: 0,
    attackRange: 2.1, attackCooldownMs: 1500, leashRange: 12, xp: 70, goldMin: 8, goldMax: 14, respawnMs: 90000, wanderRadius: 3, elite: true,
    drops: [{ item: 'defense-sanglier', chance: 1, count: 3 }, { item: 'potion-soin', chance: 1, count: 1 }],
  },
  'loup-gris': {
    type: 'loup-gris', name: 'Loup gris', level: 4, maxHp: 170, damage: 9, speed: 4.2, aggroRange: 0, assistRange: 3,
    attackRange: 2.0, attackCooldownMs: 1200, leashRange: 12, xp: 34, goldMin: 2, goldMax: 5, respawnMs: 14000, wanderRadius: 4,
    drops: [{ item: 'croc-de-loup', chance: 0.7, count: 1 }],
  },
  'ours-brun': {
    type: 'ours-brun', name: 'Ours brun', level: 6, maxHp: 260, damage: 13, speed: 2.9, aggroRange: 0,
    attackRange: 2.3, attackCooldownMs: 1600, leashRange: 10, xp: 58, goldMin: 4, goldMax: 8, respawnMs: 22000, wanderRadius: 3,
    drops: [{ item: 'croc-de-loup', chance: 0.3, count: 1 }],
  },
  'croc-noir': {
    type: 'croc-noir', name: 'Croc-Noir, alpha de la meute', level: 7, maxHp: 520, damage: 14, speed: 4.4, aggroRange: 0, assistRange: 5,
    attackRange: 2.1, attackCooldownMs: 1300, leashRange: 13, xp: 140, goldMin: 16, goldMax: 26, respawnMs: 120000, wanderRadius: 4, elite: true,
    drops: [{ item: 'croc-de-loup', chance: 1, count: 4 }, { item: 'potion-soin', chance: 1, count: 2 }],
  },
  'loup-de-brume': {
    type: 'loup-de-brume', name: 'Loup de brume', level: 7, maxHp: 230, damage: 11, speed: 6.2, aggroRange: 0, assistRange: 4,
    attackRange: 2.0, attackCooldownMs: 1150, leashRange: 12, xp: 46, goldMin: 3, goldMax: 6, respawnMs: 15000, wanderRadius: 5,
    drops: [{ item: 'essence-de-brume', chance: 0.55, count: 1 }, { item: 'croc-de-loup', chance: 0.25, count: 1 }],
  },
  'oeil-pale': {
    type: 'oeil-pale', name: 'Œil-Pâle', level: 9, maxHp: 700, damage: 17, speed: 6.2, aggroRange: 0,
    attackRange: 2.1, attackCooldownMs: 1200, leashRange: 12, xp: 170, goldMin: 20, goldMax: 32, respawnMs: 150000, wanderRadius: 5, elite: true,
    drops: [{ item: 'essence-de-brume', chance: 1, count: 4 }, { item: 'potion-majeure', chance: 1, count: 1 }],
  },
  harfang: {
    type: 'harfang', name: 'Harfang des falaises', level: 8, maxHp: 250, damage: 12, speed: 6.2, aggroRange: 0,
    attackRange: 2.1, attackCooldownMs: 1100, leashRange: 13, xp: 54, goldMin: 3, goldMax: 7, respawnMs: 16000, wanderRadius: 6,
    drops: [{ item: 'plume-de-harfang', chance: 0.7, count: 1 }],
  },
  'ours-des-falaises': {
    type: 'ours-des-falaises', name: 'Ours des falaises', level: 9, maxHp: 350, damage: 17, speed: 3.0, aggroRange: 0,
    attackRange: 2.4, attackCooldownMs: 1700, leashRange: 11, xp: 76, goldMin: 5, goldMax: 9, respawnMs: 24000, wanderRadius: 3,
    drops: [{ item: 'griffe-d-ours', chance: 0.6, count: 1 }],
  },
  patriarche: {
    type: 'patriarche', name: 'Patriarche des falaises', level: 10, maxHp: 900, damage: 22, speed: 3.1, aggroRange: 0,
    attackRange: 2.5, attackCooldownMs: 1700, leashRange: 12, xp: 230, goldMin: 26, goldMax: 40, respawnMs: 150000, wanderRadius: 3, elite: true,
    drops: [{ item: 'griffe-d-ours', chance: 1, count: 4 }, { item: 'potion-majeure', chance: 1, count: 1 }],
  },
  // --- Marais du Couchant (10-13)
  'vipere-des-roseaux': {
    type: 'vipere-des-roseaux', name: 'Vipère des roseaux', level: 11, maxHp: 330, damage: 14, speed: 6.2, aggroRange: 4.5,
    attackRange: 2.0, attackCooldownMs: 1000, leashRange: 12, xp: 68, goldMin: 6, goldMax: 10, respawnMs: 16000, wanderRadius: 4,
    drops: [{ item: 'ecaille-de-vipere', chance: 0.65, count: 1 }],
  },
  'tortue-des-vases': {
    type: 'tortue-des-vases', name: 'Tortue des vases', level: 12, maxHp: 480, damage: 22, speed: 2.4, aggroRange: 0,
    attackRange: 2.3, attackCooldownMs: 1800, leashRange: 9, xp: 96, goldMin: 8, goldMax: 13, respawnMs: 24000, wanderRadius: 2,
    drops: [{ item: 'plaque-de-carapace', chance: 0.6, count: 1 }],
  },
  'vieille-ecaille': {
    type: 'vieille-ecaille', name: 'La Vieille Écaille', level: 13, maxHp: 1200, damage: 28, speed: 2.6, aggroRange: 0,
    attackRange: 2.5, attackCooldownMs: 1800, leashRange: 11, xp: 290, goldMin: 36, goldMax: 54, respawnMs: 180000, wanderRadius: 2, elite: true,
    drops: [{ item: 'plaque-de-carapace', chance: 1, count: 4 }, { item: 'ecaille-de-vipere', chance: 1, count: 2 }, { item: 'potion-majeure', chance: 1, count: 2 }],
  },
  // --- Crêtes de Givre (13-16)
  'lynx-des-neiges': {
    type: 'lynx-des-neiges', name: 'Lynx des neiges', level: 14, maxHp: 420, damage: 17, speed: 6.4, aggroRange: 4.5, assistRange: 5,
    attackRange: 2.0, attackCooldownMs: 1100, leashRange: 12, xp: 84, goldMin: 8, goldMax: 13, respawnMs: 16000, wanderRadius: 6,
    drops: [{ item: 'fourrure-de-givre', chance: 0.65, count: 1 }],
  },
  'cerf-de-givre': {
    type: 'cerf-de-givre', name: 'Cerf de givre', level: 15, maxHp: 540, damage: 25, speed: 5.0, aggroRange: 0,
    attackRange: 2.4, attackCooldownMs: 1700, leashRange: 11, xp: 112, goldMin: 10, goldMax: 16, respawnMs: 24000, wanderRadius: 4,
    drops: [{ item: 'bois-de-cerf', chance: 0.6, count: 1 }],
  },
  'griffe-blanche': {
    type: 'griffe-blanche', name: 'Griffe-Blanche', level: 16, maxHp: 1300, damage: 26, speed: 6.4, aggroRange: 0,
    attackRange: 2.2, attackCooldownMs: 1300, leashRange: 12, xp: 340, goldMin: 44, goldMax: 66, respawnMs: 180000, wanderRadius: 5, elite: true,
    drops: [{ item: 'fourrure-de-givre', chance: 1, count: 4 }, { item: 'bois-de-cerf', chance: 1, count: 2 }, { item: 'potion-majeure', chance: 1, count: 2 }],
  },
};

export function mobType(type: string): MobTypeDef {
  return MOB_TYPES[type] ?? MOB_TYPES.sanglier;
}

/** Les mobs restent dans le disque jouable (le monde est de rayon 100 ; marge pour les poursuites). */
export const MOB_WORLD_RADIUS = 97;
/** Marge de portée quand un joueur frappe un mob (rayon du corps). */
export const MOB_HIT_RADIUS = 0.9;

export type MobState = 'idle' | 'chase' | 'return' | 'dead';

export interface Mob {
  id: string;
  type: string;
  x: number;
  z: number;
  homeX: number;
  homeZ: number;
  hp: number;
  maxHp: number;
  level: number;
  state: MobState;
  targetId: string | null;
  lastAttack: number;
  deadUntil: number;
  wanderX: number;
  wanderZ: number;
  wanderAt: number;
  contributors: Record<string, number>;
}

export interface MobTarget { id: string; x: number; z: number; dead: boolean; }

export function makeMob(id: string, type: string, x: number, z: number): Mob {
  const def = mobType(type);
  return {
    id, type, x, z, homeX: x, homeZ: z,
    hp: def.maxHp, maxHp: def.maxHp, level: def.level,
    state: 'idle', targetId: null, lastAttack: 0, deadUntil: 0,
    wanderX: x, wanderZ: z, wanderAt: 0, contributors: {},
  };
}

/**
 * Points d'apparition dans un contour polygonal (rejet dans la boîte englobante, rng injecté).
 * `avoid` = disques où l'on ne fait pas apparaître de mob (avant-postes), essais bornés.
 */
export function spawnPositions(
  count: number,
  rng: () => number,
  poly: ReadonlyArray<readonly [number, number]>,
  avoid: ReadonlyArray<{ x: number; z: number; r: number }> = [],
): Array<{ x: number; z: number }> {
  const n = Math.max(0, Math.floor(count));
  const xs = poly.map((p) => p[0]);
  const zs = poly.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const cx = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const cz = zs.reduce((a, b) => a + b, 0) / Math.max(1, zs.length);
  const out: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < n; i += 1) {
    // Rejet dans la boîte englobante ; repli sur le centroïde si le polygone est trop fin.
    let pos = { x: cx, z: cz };
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const c = { x: x0 + rng() * (x1 - x0), z: z0 + rng() * (z1 - z0) };
      if (!pointInPolygon(c.x, c.z, poly)) continue;
      pos = c;
      if (!avoid.some((a) => Math.hypot(pos.x - a.x, pos.z - a.z) < a.r)) break;
    }
    out.push(pos);
  }
  return out;
}

/** Répartit les types d'une zone en alternance (sangliers / loups / ours mélangés, pas par paquets). */
function interleaveSpawns(spawns: ZoneDef['spawns']): string[] {
  const left = spawns.map((s) => ({ type: s.type, n: Math.max(0, Math.floor(s.count)) }));
  const out: string[] = [];
  let more = true;
  while (more) {
    more = false;
    for (const s of left) {
      if (s.n > 0) { out.push(s.type); s.n -= 1; more = true; }
    }
  }
  return out;
}

/**
 * Harde initiale du monde : chaque zone apparaît dans son contour, avec ses mobs
 * (niveau dans la fourchette de la zone), en évitant les avant-postes.
 * Ids `m1…mN` stables (même ordre Node / Cloudflare).
 */
export function spawnWorldMobs(rng: () => number): Mob[] {
  const mobs: Mob[] = [];
  for (const zone of ZONES) {
    const types = interleaveSpawns(zone.spawns);
    const avoid = NPCS.filter((n) => n.zone === zone.id).map((n) => ({ x: n.x, z: n.z, r: 7 }));
    const pos = spawnPositions(types.length, rng, zone.poly, avoid);
    types.forEach((type, i) => {
      mobs.push(makeMob(`m${mobs.length + 1}`, type, pos[i].x, pos[i].z));
    });
  }
  return mobs;
}

/** Coup porté à un mob : réveille l'aggro sur l'attaquant, suit la contribution, gère la mort. */
export function damageMob(
  mob: Mob,
  amount: number,
  attackerId: string,
  now: number,
): { mob: Mob; killed: boolean } {
  if (mob.state === 'dead' || amount <= 0) return { mob, killed: false };
  const hp = Math.max(0, mob.hp - Math.round(amount));
  const contributors = { ...mob.contributors, [attackerId]: (mob.contributors[attackerId] ?? 0) + Math.round(amount) };
  const killed = hp === 0 && mob.hp > 0;
  const next: Mob = {
    ...mob,
    hp,
    contributors,
    // Un mob attaqué riposte (les prédateurs attaquent aussi à vue : aggroTarget).
    targetId: killed ? null : attackerId,
    state: killed ? 'dead' : 'chase',
    deadUntil: killed ? now + mobType(mob.type).respawnMs : mob.deadUntil,
  };
  return { mob: next, killed };
}

/** Un monstre au repos prend ce joueur pour cible (meute, attaque à vue). */
export function engageMob(mob: Mob, targetId: string): Mob {
  return { ...mob, targetId, state: 'chase' };
}

/**
 * Cible d'un coup de joueur parmi les monstres vivants à `reach` : `wanted` (id demandé par le
 * client) s'il y est ; sinon le monstre déjà en combat avec l'attaquant ; sinon le plus proche.
 * Retourne son index, -1 si rien n'est à portée.
 */
export function pickTarget(mobs: readonly Mob[], x: number, z: number, reach: number, attackerId: string, wanted?: unknown): number {
  let best = -1;
  let bestRank = Infinity;
  for (let i = 0; i < mobs.length; i += 1) {
    const m = mobs[i];
    if (m.state === 'dead' || m.hp <= 0) continue;
    const d = Math.hypot(m.x - x, m.z - z);
    if (d > reach) continue;
    const rank = m.id === wanted ? -Infinity : m.targetId === attackerId ? d - 1000 : d;
    if (rank < bestRank) { bestRank = rank; best = i; }
  }
  return best;
}

/**
 * Compétence de zone : la cible et, dans `radius` autour d'ELLE, les monstres DÉJÀ en combat.
 * Un monstre au repos n'est jamais touché : pas de réveil accidentel de la harde.
 */
export function splashTargets(mobs: readonly Mob[], index: number, radius: number): number[] {
  const t = mobs[index];
  const out: number[] = [];
  for (let i = 0; i < mobs.length; i += 1) {
    const m = mobs[i];
    if (i === index) out.push(i);
    else if (m.state !== 'dead' && m.hp > 0 && m.targetId !== null && Math.hypot(m.x - t.x, m.z - t.z) <= radius) out.push(i);
  }
  return out;
}

/**
 * Meute : quand `hit` (au repos jusque-là) est frappé, les congénères AU REPOS dotés d'un
 * `assistRange` et situés dans celui de `hit` rejoignent le combat. Retourne leurs index.
 */
export function packAssist(mobs: readonly Mob[], hit: Mob): number[] {
  const r = mobType(hit.type).assistRange;
  const out: number[] = [];
  if (!r) return out;
  for (let i = 0; i < mobs.length; i += 1) {
    const o = mobs[i];
    if (o.id === hit.id || o.state !== 'idle' || o.targetId || !mobType(o.type).assistRange) continue;
    if (Math.hypot(o.x - hit.x, o.z - hit.z) <= r) out.push(i);
  }
  return out;
}

export interface Prey { id: string; x: number; z: number; level: number; dx: number; dz: number; }

/**
 * Attaque à vue d'un prédateur au repos (`aggroRange` > 0) : le joueur le plus proche dans ce
 * rayon, s'il SE DÉPLACE (« ils chassent ce qui bouge » : on peut se reposer ou écrire sans être
 * attaqué), s'il a moins de 3 niveaux d'avance et s'il est hors du village. `players` = vivants.
 */
export function aggroTarget(mob: Mob, players: readonly Prey[], safeRadius = VILLAGE_SAFE_RADIUS): string | null {
  const range = mobType(mob.type).aggroRange;
  if (range <= 0 || mob.state !== 'idle' || mob.targetId) return null;
  let best: string | null = null;
  let bestD = range;
  for (const p of players) {
    if ((p.dx === 0 && p.dz === 0) || p.level >= mob.level + 3) continue;
    const d = Math.hypot(p.x - mob.x, p.z - mob.z);
    if (d < bestD && Math.hypot(p.x, p.z) >= safeRadius) { bestD = d; best = p.id; }
  }
  return best;
}

/** Réapparition à son point d'origine, PV pleins, passive. */
export function respawnMob(mob: Mob): Mob {
  return {
    ...mob,
    x: mob.homeX, z: mob.homeZ,
    hp: mob.maxHp,
    state: 'idle', targetId: null, lastAttack: 0, deadUntil: 0,
    wanderX: mob.homeX, wanderZ: mob.homeZ, wanderAt: 0, contributors: {},
  };
}

/**
 * Un pas d'IA. `targets` = joueurs vivants (réels + bots).
 * Règles : au repos il ne choisit pas de cible ici (riposte : damageMob ; meute : packAssist ;
 * attaque à vue : aggroTarget) ; poursuit sa cible sans dépasser le leash ;
 * n'entre JAMAIS dans la zone sûre du village ; revient chez lui (et se soigne)
 * quand la cible est morte, partie, ou trop loin.
 */
export function stepMob(
  mob: Mob,
  targets: readonly MobTarget[],
  now: number,
  dt: number,
  rng: () => number,
  safeRadius = VILLAGE_SAFE_RADIUS,
): { mob: Mob; attack: { targetId: string; damage: number } | null } {
  const res = stepMobAi(mob, targets, now, dt, rng, safeRadius);
  const r = Math.hypot(res.mob.x, res.mob.z);
  if (r <= MOB_WORLD_RADIUS) return res;
  const k = MOB_WORLD_RADIUS / r;
  return { ...res, mob: { ...res.mob, x: res.mob.x * k, z: res.mob.z * k } };
}

function stepMobAi(
  mob: Mob,
  targets: readonly MobTarget[],
  now: number,
  dt: number,
  rng: () => number,
  safeRadius: number,
): { mob: Mob; attack: { targetId: string; damage: number } | null } {
  const def = mobType(mob.type);
  if (mob.state === 'dead') {
    return now >= mob.deadUntil ? { mob: respawnMob(mob), attack: null } : { mob, attack: null };
  }

  const target = mob.targetId ? targets.find((t) => t.id === mob.targetId && !t.dead) : undefined;
  if (mob.targetId && !target) {
    mob = { ...mob, targetId: null, state: 'return' };
  }

  if (mob.targetId && target) {
    const homeDist = Math.hypot(mob.x - mob.homeX, mob.z - mob.homeZ);
    const targetHomeDist = Math.hypot(target.x - mob.homeX, target.z - mob.homeZ);
    const targetInSafe = Math.hypot(target.x, target.z) < safeRadius;
    if (targetInSafe || homeDist > def.leashRange || targetHomeDist > def.leashRange * 1.4) {
      return { mob: { ...mob, targetId: null, state: 'return' }, attack: null };
    }
    const dx = target.x - mob.x;
    const dz = target.z - mob.z;
    const d = Math.hypot(dx, dz) || 1;
    if (d <= def.attackRange) {
      if (now >= mob.lastAttack + def.attackCooldownMs) {
        return { mob: { ...mob, state: 'chase', lastAttack: now }, attack: { targetId: target.id, damage: def.damage } };
      }
      return { mob, attack: null };
    }
    const step = def.speed * dt;
    let nx = mob.x + (dx / d) * step;
    let nz = mob.z + (dz / d) * step;
    // Zone sûre du village : on longe la limite au lieu d'y entrer.
    const nr = Math.hypot(nx, nz);
    if (nr < safeRadius) {
      const k = safeRadius / (nr || 1);
      nx *= k; nz *= k;
    }
    return { mob: { ...mob, x: nx, z: nz, state: 'chase' }, attack: null };
  }

  // Retour au bercail (déclenché par le leash, une cible disparue, ou un coup subi suivi d'une fuite).
  const homeDx = mob.homeX - mob.x;
  const homeDz = mob.homeZ - mob.z;
  const homeDist = Math.hypot(homeDx, homeDz);
  if (mob.state === 'return' || homeDist > 0.5) {
    if (homeDist < 0.4) {
      return { mob: { ...mob, x: mob.homeX, z: mob.homeZ, hp: mob.maxHp, state: 'idle', targetId: null }, attack: null };
    }
    const step = def.speed * 0.8 * dt;
    return {
      mob: { ...mob, x: mob.x + (homeDx / homeDist) * step, z: mob.z + (homeDz / homeDist) * step, state: 'return' },
      attack: null,
    };
  }

  // Errance paisible autour du point d'apparition.
  if (now >= mob.wanderAt) {
    const a = rng() * Math.PI * 2;
    const r = rng() * def.wanderRadius;
    let wx = mob.homeX + Math.cos(a) * r;
    let wz = mob.homeZ + Math.sin(a) * r;
    const wr = Math.hypot(wx, wz);
    if (wr < safeRadius) { const k = safeRadius / (wr || 1); wx *= k; wz *= k; }
    return { mob: { ...mob, wanderX: wx, wanderZ: wz, wanderAt: now + 3000 + rng() * 4000 }, attack: null };
  }
  const dx = mob.wanderX - mob.x;
  const dz = mob.wanderZ - mob.z;
  const d = Math.hypot(dx, dz);
  if (d > 0.3) {
    const step = 1.1 * dt;
    return { mob: { ...mob, x: mob.x + (dx / d) * step, z: mob.z + (dz / d) * step }, attack: null };
  }
  return { mob, attack: null };
}

/** Butin d'un mob vaincu (rng injecté -> testable). */
export function rollMobLoot(type: string, rng: () => number): Array<{ item: string; count: number }> {
  const out: Array<{ item: string; count: number }> = [];
  for (const drop of mobType(type).drops) {
    if (rng() < drop.chance) out.push({ item: drop.item, count: drop.count });
  }
  return out;
}

/** Or lâché par un mob (inclusif). */
export function mobGold(type: string, rng: () => number): number {
  const def = mobType(type);
  const span = Math.max(0, def.goldMax - def.goldMin);
  return def.goldMin + Math.floor(rng() * (span + 1));
}
