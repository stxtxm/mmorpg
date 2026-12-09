// Mobs du monde ouvert : contenu, apparition autour du village, IA (errance, aggro à
// l'attaque, poursuite bornée, retour, respawn) et butin. Module PUR et testable.
// IMPORTANT : server/cloudflare/src/mobs.ts doit rester IDENTIQUE (test de parité).
// Les mobs sont PASSIFS tant qu'on ne les attaque pas (exigence de gameplay).

import { VILLAGE_SAFE_RADIUS } from './gameplay.js';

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
};

export function mobType(type: string): MobTypeDef {
  return MOB_TYPES[type] ?? MOB_TYPES.sanglier;
}

/** Nombre de mobs présents dans le monde (dense autour du village). */
export const MOB_SPAWN_COUNT = 18;
/** Anneau d'apparition : au-delà de l'enceinte du village, dans le monde jouable. */
export const MOB_SPAWN_MIN = 18;
export const MOB_SPAWN_MAX = 32;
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
 * Positions d'apparition réparties en anneau autour du village.
 * `rng` est injecté pour rester déterministe en test. Les angles sont stratifiés
 * pour éviter les paquets de mobs.
 */
export function spawnPositions(
  count: number,
  rng: () => number,
  minRadius = MOB_SPAWN_MIN,
  maxRadius = MOB_SPAWN_MAX,
): Array<{ x: number; z: number }> {
  const n = Math.max(0, Math.floor(count));
  const out: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < n; i += 1) {
    const angle = ((i + rng()) / Math.max(1, n)) * Math.PI * 2;
    const r = minRadius + rng() * Math.max(0, maxRadius - minRadius);
    out.push({ x: Math.cos(angle) * r, z: Math.sin(angle) * r });
  }
  return out;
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
