// Mobs du monde ouvert : contenu, apparition autour du village, IA (errance, aggro à
// l'attaque, poursuite bornée, retour, respawn) et butin. Module PUR et testable.
// IMPORTANT : server/cloudflare/src/mobs.ts doit rester IDENTIQUE (test de parité).
// Les mobs sont PASSIFS tant qu'on ne les attaque pas (exigence de gameplay).

import { NPCS, VILLAGE_SAFE_RADIUS, ZONES, type ZoneDef } from './gameplay.js';
import { pointInPolygon } from './zones.js';

export interface MobDrop { item: string; chance: number; count: number; }

export interface MobTypeDef {
  type: string;
  name: string;
  level: number;
  maxHp: number;
  damage: number;
  speed: number;            // unités/s en poursuite
  aggroRange: number;       // (informatif : l'aggro vient d'un coup reçu)
  attackRange: number;
  attackCooldownMs: number;
  leashRange: number;       // distance max à son point d'apparition avant de rentrer
  xp: number;
  goldMin: number;
  goldMax: number;
  respawnMs: number;
  wanderRadius: number;
  drops: MobDrop[];
}

export const MOB_TYPES: Record<string, MobTypeDef> = {
  sanglier: {
    type: 'sanglier',
    name: 'Sanglier des bois',
    level: 2,
    maxHp: 36,
    damage: 7,
    speed: 3.1,
    aggroRange: 7,
    attackRange: 1.9,
    attackCooldownMs: 1300,
    leashRange: 14,
    xp: 20,
    goldMin: 1,
    goldMax: 3,
    respawnMs: 12000,
    wanderRadius: 5,
    drops: [
      { item: 'defense-sanglier', chance: 0.65, count: 1 },
      { item: 'potion-soin', chance: 0.08, count: 1 },
    ],
  },
  'loup-gris': {
    type: 'loup-gris',
    name: 'Loup gris',
    level: 4,
    maxHp: 52,
    damage: 9,
    speed: 3.6,
    aggroRange: 8,
    attackRange: 2.0,
    attackCooldownMs: 1200,
    leashRange: 12,
    xp: 34,
    goldMin: 2,
    goldMax: 5,
    respawnMs: 14000,
    wanderRadius: 4,
    drops: [
      { item: 'croc-de-loup', chance: 0.7, count: 1 },
      { item: 'potion-soin', chance: 0.06, count: 1 },
    ],
  },
  'ours-brun': {
    type: 'ours-brun',
    name: 'Ours brun',
    level: 6,
    maxHp: 84,
    damage: 13,
    speed: 2.9,
    aggroRange: 7,
    attackRange: 2.3,
    attackCooldownMs: 1600,
    leashRange: 10,
    xp: 58,
    goldMin: 4,
    goldMax: 8,
    respawnMs: 22000,
    wanderRadius: 3,
    drops: [
      { item: 'croc-de-loup', chance: 0.3, count: 1 },
      { item: 'potion-soin', chance: 0.25, count: 1 },
    ],
  },
  'loup-de-brume': {
    type: 'loup-de-brume',
    name: 'Loup de brume',
    level: 7,
    maxHp: 64,
    damage: 11,
    speed: 3.7,
    aggroRange: 9,
    attackRange: 2.0,
    attackCooldownMs: 1150,
    leashRange: 13,
    xp: 46,
    goldMin: 3,
    goldMax: 6,
    respawnMs: 15000,
    wanderRadius: 5,
    drops: [
      { item: 'essence-de-brume', chance: 0.55, count: 1 },
      { item: 'croc-de-loup', chance: 0.5, count: 1 },
      { item: 'potion-soin', chance: 0.08, count: 1 },
    ],
  },
  harfang: {
    type: 'harfang',
    name: 'Harfang des falaises',
    level: 8,
    maxHp: 74,
    damage: 12,
    speed: 4.4,
    aggroRange: 9,
    attackRange: 2.1,
    attackCooldownMs: 1100,
    leashRange: 14,
    xp: 54,
    goldMin: 3,
    goldMax: 7,
    respawnMs: 16000,
    wanderRadius: 6,
    drops: [
      { item: 'plume-de-harfang', chance: 0.7, count: 1 },
      { item: 'potion-soin', chance: 0.1, count: 1 },
    ],
  },
  'ours-des-falaises': {
    type: 'ours-des-falaises',
    name: 'Ours des falaises',
    level: 9,
    maxHp: 120,
    damage: 17,
    speed: 3.0,
    aggroRange: 8,
    attackRange: 2.4,
    attackCooldownMs: 1700,
    leashRange: 11,
    xp: 76,
    goldMin: 5,
    goldMax: 9,
    respawnMs: 24000,
    wanderRadius: 3,
    drops: [
      { item: 'griffe-d-ours', chance: 0.6, count: 1 },
      { item: 'potion-soin', chance: 0.3, count: 1 },
    ],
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
    // Un mob attaqué riposte : c'est le SEUL déclencheur d'agressivité.
    targetId: killed ? null : attackerId,
    state: killed ? 'dead' : 'chase',
    deadUntil: killed ? now + mobType(mob.type).respawnMs : mob.deadUntil,
  };
  return { mob: next, killed };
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
 * Règles : passif au repos ; poursuit son attaquant sans dépasser le leash ;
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
