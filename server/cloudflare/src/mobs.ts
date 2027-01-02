// Mobs du monde ouvert : contenu, apparition autour du village, IA (errance, riposte,
// poursuite bornée, retour, respawn), choix de cible d'un coup, meute et butin. Module PUR et testable.
// IMPORTANT : server/cloudflare/src/mobs.ts doit rester IDENTIQUE (test de parité).
// Les monstres sont PASSIFS tant qu'on ne les attaque pas (exigence de gameplay) : `aggroRange: 0`,
// élites compris. Seules exceptions, les deux prédateurs des zones de fin, qui attaquent à vue :
// la vipère des roseaux (Marais du Couchant) et le lynx des neiges (Crêtes de Givre).
// La meute (`assistRange`) ne répond qu'à une attaque du joueur.

import { VILLAGE_SAFE_RADIUS, ZONES } from './gameplay.js';
import { CAMPS, WORLD_RADIUS, type Camp } from './geography.js';
import { skirt, type Vec2 } from './movement.js';
import { SLAM_WINDUP_MS } from './protocol.js';
import { freeSpot, pushOut } from './solids.js';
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
  /** Élite : rayon (u) de sa frappe lourde. Annoncée, elle s'évite en s'écartant ou en esquivant. */
  slam?: number;
  drops: MobDrop[];
}

// Réglage (docs/GAMEPLAY.md) : un monstre de son niveau tombe en 4 à 10 s et coûte 15 à 35 % des PV ;
// un élite, 10 à 25 s et 40 à 95 %. Potions en butin sur les élites seulement : le soin se paie
// en repos ou en or. Dans l'ordre des zones.
export const MOB_TYPES: Record<string, MobTypeDef> = {
  sanglier: {
    type: 'sanglier', name: 'Sanglier des bois', level: 2, maxHp: 120, damage: 2, speed: 3.1, aggroRange: 0,
    attackRange: 1.9, attackCooldownMs: 1300, leashRange: 14, xp: 26, goldMin: 1, goldMax: 3, respawnMs: 12000, wanderRadius: 5,
    drops: [{ item: 'defense-sanglier', chance: 0.75, count: 1 }],
  },
  'vieux-solitaire': {
    type: 'vieux-solitaire', name: 'Vieux Solitaire', level: 3, maxHp: 380, damage: 12, speed: 3.0, aggroRange: 0,
    attackRange: 2.1, attackCooldownMs: 1500, leashRange: 12, xp: 90, goldMin: 8, goldMax: 14, respawnMs: 90000, wanderRadius: 3, elite: true, slam: 4.5,
    drops: [{ item: 'defense-sanglier', chance: 1, count: 3 }, { item: 'potion-soin', chance: 1, count: 1 }],
  },
  'loup-gris': {
    type: 'loup-gris', name: 'Loup gris', level: 4, maxHp: 187, damage: 11, speed: 4.2, aggroRange: 0, assistRange: 0,
    attackRange: 2.0, attackCooldownMs: 1200, leashRange: 12, xp: 56, goldMin: 2, goldMax: 5, respawnMs: 14000, wanderRadius: 4,
    drops: [{ item: 'croc-de-loup', chance: 0.81, count: 1 }],
  },
  'ours-brun': {
    type: 'ours-brun', name: 'Ours brun', level: 6, maxHp: 260, damage: 16, speed: 2.9, aggroRange: 0,
    attackRange: 2.3, attackCooldownMs: 1600, leashRange: 10, xp: 86, goldMin: 4, goldMax: 8, respawnMs: 22000, wanderRadius: 3,
    drops: [{ item: 'croc-de-loup', chance: 0.3, count: 1 }],
  },
  'croc-noir': {
    type: 'croc-noir', name: 'Croc-Noir, alpha de la meute', level: 7, maxHp: 520, damage: 13, speed: 4.4, aggroRange: 0, assistRange: 5,
    attackRange: 2.1, attackCooldownMs: 1300, leashRange: 13, xp: 190, goldMin: 16, goldMax: 26, respawnMs: 120000, wanderRadius: 4, elite: true, slam: 4.5,
    drops: [{ item: 'croc-de-loup', chance: 1, count: 4 }, { item: 'potion-soin', chance: 1, count: 2 }],
  },
  'loup-de-brume': {
    type: 'loup-de-brume', name: 'Loup de brume', level: 7, maxHp: 230, damage: 13, speed: 6.2, aggroRange: 0, assistRange: 8,
    attackRange: 2.0, attackCooldownMs: 1150, leashRange: 12, xp: 66, goldMin: 3, goldMax: 6, respawnMs: 15000, wanderRadius: 5,
    drops: [{ item: 'essence-de-brume', chance: 0.55, count: 1 }, { item: 'croc-de-loup', chance: 0.25, count: 1 }],
  },
  'oeil-pale': {
    type: 'oeil-pale', name: 'Œil-Pâle', level: 9, maxHp: 700, damage: 17, speed: 6.2, aggroRange: 0,
    attackRange: 2.1, attackCooldownMs: 1200, leashRange: 12, xp: 230, goldMin: 20, goldMax: 32, respawnMs: 150000, wanderRadius: 5, elite: true, slam: 5,
    drops: [{ item: 'essence-de-brume', chance: 1, count: 4 }, { item: 'potion-majeure', chance: 1, count: 1 }],
  },
  harfang: {
    type: 'harfang', name: 'Harfang des falaises', level: 8, maxHp: 250, damage: 12, speed: 6.2, aggroRange: 0, assistRange: 8,
    attackRange: 2.1, attackCooldownMs: 1100, leashRange: 13, xp: 76, goldMin: 3, goldMax: 7, respawnMs: 16000, wanderRadius: 6,
    drops: [{ item: 'plume-de-harfang', chance: 0.7, count: 1 }],
  },
  'ours-des-falaises': {
    type: 'ours-des-falaises', name: 'Ours des falaises', level: 9, maxHp: 350, damage: 16, speed: 3.0, aggroRange: 0,
    attackRange: 2.4, attackCooldownMs: 1700, leashRange: 11, xp: 104, goldMin: 5, goldMax: 9, respawnMs: 24000, wanderRadius: 3,
    drops: [{ item: 'griffe-d-ours', chance: 0.75, count: 1 }],
  },
  patriarche: {
    type: 'patriarche', name: 'Patriarche des falaises', level: 10, maxHp: 900, damage: 14, speed: 3.1, aggroRange: 0,
    attackRange: 2.5, attackCooldownMs: 1700, leashRange: 12, xp: 300, goldMin: 26, goldMax: 40, respawnMs: 150000, wanderRadius: 3, elite: true, slam: 5,
    drops: [{ item: 'griffe-d-ours', chance: 1, count: 4 }, { item: 'potion-majeure', chance: 1, count: 1 }],
  },
  // --- Marais du Couchant (10-13)
  'vipere-des-roseaux': {
    type: 'vipere-des-roseaux', name: 'Vipère des roseaux', level: 11, maxHp: 330, damage: 16, speed: 6.2, aggroRange: 6,
    attackRange: 2.0, attackCooldownMs: 1000, leashRange: 12, xp: 100, goldMin: 6, goldMax: 10, respawnMs: 16000, wanderRadius: 4,
    drops: [{ item: 'ecaille-de-vipere', chance: 0.65, count: 1 }],
  },
  'tortue-des-vases': {
    type: 'tortue-des-vases', name: 'Tortue des vases', level: 12, maxHp: 480, damage: 22, speed: 2.4, aggroRange: 0,
    attackRange: 2.3, attackCooldownMs: 1800, leashRange: 9, xp: 140, goldMin: 8, goldMax: 13, respawnMs: 24000, wanderRadius: 2,
    drops: [{ item: 'plaque-de-carapace', chance: 0.6, count: 1 }],
  },
  'vieille-ecaille': {
    type: 'vieille-ecaille', name: 'La Vieille Écaille', level: 13, maxHp: 1200, damage: 25, speed: 2.6, aggroRange: 0,
    attackRange: 2.5, attackCooldownMs: 1800, leashRange: 11, xp: 380, goldMin: 36, goldMax: 54, respawnMs: 180000, wanderRadius: 2, elite: true, slam: 5.5,
    drops: [{ item: 'plaque-de-carapace', chance: 1, count: 4 }, { item: 'ecaille-de-vipere', chance: 1, count: 2 }, { item: 'potion-majeure', chance: 1, count: 2 }],
  },
  // --- Crêtes de Givre (13-16)
  'lynx-des-neiges': {
    type: 'lynx-des-neiges', name: 'Lynx des neiges', level: 14, maxHp: 420, damage: 18, speed: 6.4, aggroRange: 7, assistRange: 9,
    attackRange: 2.0, attackCooldownMs: 1100, leashRange: 12, xp: 120, goldMin: 8, goldMax: 13, respawnMs: 16000, wanderRadius: 6,
    drops: [{ item: 'fourrure-de-givre', chance: 0.65, count: 1 }],
  },
  'cerf-de-givre': {
    type: 'cerf-de-givre', name: 'Cerf de givre', level: 15, maxHp: 525, damage: 24, speed: 5.0, aggroRange: 0,
    attackRange: 2.4, attackCooldownMs: 1700, leashRange: 11, xp: 152, goldMin: 10, goldMax: 16, respawnMs: 24000, wanderRadius: 4,
    drops: [{ item: 'bois-de-cerf', chance: 0.6, count: 1 }],
  },
  'griffe-blanche': {
    type: 'griffe-blanche', name: 'Griffe-Blanche', level: 16, maxHp: 1300, damage: 24, speed: 6.4, aggroRange: 0,
    attackRange: 2.2, attackCooldownMs: 1300, leashRange: 12, xp: 440, goldMin: 44, goldMax: 66, respawnMs: 180000, wanderRadius: 5, elite: true, slam: 5,
    drops: [{ item: 'fourrure-de-givre', chance: 1, count: 4 }, { item: 'bois-de-cerf', chance: 1, count: 2 }, { item: 'potion-majeure', chance: 1, count: 2 }],
  },
  // --- Ruines de Valombre (15-17)
  revenant: {
    type: 'revenant', name: 'Revenant de Valombre', level: 15, maxHp: 520, damage: 28, speed: 3.4, aggroRange: 0,
    attackRange: 2.2, attackCooldownMs: 1500, leashRange: 11, xp: 146, goldMin: 11, goldMax: 17, respawnMs: 20000, wanderRadius: 4,
    drops: [{ item: 'os-grave', chance: 0.62, count: 1 }],
  },
  spectre: {
    type: 'spectre', name: 'Spectre de Valombre', level: 16, maxHp: 460, damage: 20, speed: 6.4, aggroRange: 0, assistRange: 7,
    attackRange: 2.1, attackCooldownMs: 1150, leashRange: 12, xp: 138, goldMin: 11, goldMax: 17, respawnMs: 18000, wanderRadius: 6,
    drops: [{ item: 'voile-spectral', chance: 0.62, count: 1 }],
  },
  'roi-dechu': {
    type: 'roi-dechu', name: 'Le Roi déchu', level: 17, maxHp: 1400, damage: 27, speed: 4.6, aggroRange: 0,
    attackRange: 2.6, attackCooldownMs: 1500, leashRange: 12, xp: 540, goldMin: 60, goldMax: 90, respawnMs: 240000, wanderRadius: 3, elite: true, slam: 6,
    drops: [{ item: 'os-grave', chance: 1, count: 4 }, { item: 'voile-spectral', chance: 1, count: 3 }, { item: 'potion-majeure', chance: 1, count: 3 }],
  },
};

export function mobType(type: string): MobTypeDef {
  return MOB_TYPES[type] ?? MOB_TYPES.sanglier;
}

/** Les mobs restent dans le disque jouable (marge pour les poursuites). */
export const MOB_WORLD_RADIUS = WORLD_RADIUS - 6;
/** Marge de portée quand un joueur frappe un mob (rayon du corps). */
export const MOB_HIT_RADIUS = 0.9;
/** Rayon au sol d'une bête face aux obstacles, et distance qu'elle garde avec les autres corps. */
const BULK = 0.5, SPACING = 1.1;

/** Frappe lourde : une toutes les 9 s (la première à mi-temps), SLAM_POWER fois un coup normal, à tous les joueurs du rayon. */
export const SLAM_EVERY_MS = 9000;
export const SLAM_POWER = 1.8;

/** `windup` : l'élite, immobile, prépare sa frappe lourde. */
export type MobState = 'idle' | 'chase' | 'return' | 'dead' | 'windup';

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
  /** Impact de la frappe lourde en préparation, sinon de la dernière. */
  slamAt: number;
  deadUntil: number;
  wanderX: number;
  wanderZ: number;
  wanderAt: number;
  contributors: Record<string, number>;
  /** Ajouté par la passe de densité (`rebalanceMobs`) : seul un tel monstre peut être retiré. */
  added?: true;
  /** Écart au cap pendant qu'il contourne un obstacle (`skirt`). */
  turn?: number;
}

export interface MobTarget { id: string; x: number; z: number; dead: boolean; }

export function makeMob(id: string, type: string, x: number, z: number): Mob {
  const def = mobType(type);
  return {
    id, type, x, z, homeX: x, homeZ: z,
    hp: def.maxHp, maxHp: def.maxHp, level: def.level,
    state: 'idle', targetId: null, lastAttack: 0, slamAt: 0, deadUntil: 0,
    wanderX: x, wanderZ: z, wanderAt: 0, contributors: {},
  };
}

/**
 * Points d'apparition d'un camp : tirés dans son disque, chacun au plus loin des autres (`taken` compris) parmi
 * six essais, pour une harde étalée et non en tas.
 */
export function campPositions(camp: Pick<Camp, 'x' | 'z' | 'r'>, count: number, rng: () => number, taken: ReadonlyArray<{ x: number; z: number }> = []): Array<{ x: number; z: number }> {
  const out: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < count; i += 1) {
    let best = freeSpot(camp.x, camp.z, BULK);
    let bestD = -1;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * camp.r;
      const c = freeSpot(camp.x + Math.cos(a) * r, camp.z + Math.sin(a) * r, BULK);
      if (Math.hypot(c.x - camp.x, c.z - camp.z) > camp.r) continue;
      let d = Infinity;
      for (const t of [...taken, ...out]) d = Math.min(d, Math.hypot(t.x - c.x, t.z - c.z));
      if (d > bestD) { bestD = d; best = c; }
    }
    out.push(best);
  }
  return out;
}

/**
 * Harde initiale du monde : chaque camp reçoit ses monstres. Ids `m1…mN` stables (même ordre Node / Cloudflare).
 */
export function spawnWorldMobs(rng: () => number): Mob[] {
  const mobs: Mob[] = [];
  for (const camp of CAMPS) {
    const types = camp.spawns.flatMap((s) => Array<string>(s.count).fill(s.type));
    campPositions(camp, types.length, rng).forEach((pos, i) => mobs.push(makeMob(`m${mobs.length + 1}`, types[i], pos.x, pos.z)));
  }
  return mobs;
}

// --- Densité selon la population ---------------------------------------------
// Une harde fixe nourrit 10 à 15 chasseurs par zone. La harde suit donc le nombre de joueurs
// présents : 2,5 monstres par chasseur, jamais moins que la harde de base, jamais plus d'un
// monstre pour 25 u² de camp ; au plafond, la réapparition accélère jusqu'à 3 fois.
/** Monstres ordinaires visés par chasseur présent dans la zone. */
export const MOBS_PER_HUNTER = 2.5;
/** Surface minimale par monstre (u²) : plafond de densité des camps d'une zone. */
export const MIN_AREA_PER_MOB = 25;

/** Camps ordinaires d'une zone (sans les repaires d'élite), et leur surface totale. */
export function herdCamps(zoneId: string): Camp[] { return CAMPS.filter((c) => c.zone === zoneId && !mobType(c.spawns[0].type).elite); }
export function campArea(zoneId: string): number { return herdCamps(zoneId).reduce((n, c) => n + Math.PI * c.r * c.r, 0); }

/** Effectif visé d'une zone : `base` = harde de base (monstres ordinaires), `hunters` = joueurs vivants présents. */
export function zoneMobTarget(base: number, area: number, hunters: number): number {
  const cap = Math.max(base, Math.floor(area / MIN_AREA_PER_MOB));
  return Math.max(base, Math.min(cap, Math.ceil(MOBS_PER_HUNTER * hunters)));
}

/** Facteur du délai de réapparition (1 = normal, 1/3 au plus court) quand `slots` monstres ne suffisent plus. */
export function respawnFactor(slots: number, hunters: number): number {
  return hunters <= 0 ? 1 : Math.max(1 / 3, Math.min(1, slots / (MOBS_PER_HUNTER * hunters)));
}

/**
 * Passe de densité (le moteur l'appelle toutes les 10 s). Par zone : ajoute au plus 6 monstres
 * ordinaires (dans le camp le plus en déficit par rapport à sa harde de base), ou
 * retire au plus 4 monstres AJOUTÉS, au repos, à pleine vie, sans joueur à moins de 15 u. Jamais
 * d'élite ajouté ni de monstre de base retiré. Un monstre appartient à la zone de son point
 * d'attache. `hunters` = joueurs vivants. Rend aussi, par zone, le facteur de réapparition et le
 * relevé de la passe (chasseurs, monstres ordinaires, dont vivants) pour la télémétrie.
 */
export function rebalanceMobs(
  mobs: readonly Mob[],
  hunters: ReadonlyArray<{ x: number; z: number }>,
  nextId: number,
  rng: () => number,
): { mobs: Mob[]; nextId: number; respawn: Record<string, number>; census: Record<string, { hunters: number; slots: number; alive: number }> } {
  const drop = new Set<string>();
  const added: Mob[] = [];
  const respawn: Record<string, number> = {};
  const census: Record<string, { hunters: number; slots: number; alive: number }> = {};
  for (const zone of ZONES) {
    const camps = herdCamps(zone.id);
    const base = camps.reduce((n, c) => n + c.spawns.reduce((k, s) => k + s.count, 0), 0);
    const present = hunters.filter((h) => pointInPolygon(h.x, h.z, zone.poly)).length;
    const herd = mobs.filter((m) => !mobType(m.type).elite && pointInPolygon(m.homeX, m.homeZ, zone.poly));
    const want = zoneMobTarget(base, campArea(zone.id), present);
    respawn[zone.id] = respawnFactor(herd.length, present);
    census[zone.id] = { hunters: present, slots: herd.length, alive: herd.filter((m) => m.state !== 'dead').length };
    if (herd.length < want) {
      const homes = herd.map((m) => ({ type: m.type, x: m.homeX, z: m.homeZ }));
      // Remplissage d'un type dans un camp, rapporté à sa harde de base.
      const slots = camps.flatMap((camp) => camp.spawns.map((s) => ({
        camp, type: s.type, base: s.count,
        n: homes.filter((h) => h.type === s.type && Math.hypot(h.x - camp.x, h.z - camp.z) <= camp.r + 0.01).length,
      })));
      for (let k = Math.min(want - herd.length, 6); k > 0; k -= 1) {
        const slot = slots.reduce((best, t) => ((t.n + 1) / t.base < (best.n + 1) / best.base ? t : best));
        const [pos] = campPositions(slot.camp, 1, rng, homes);
        slot.n += 1;
        homes.push({ type: slot.type, ...pos });
        added.push({ ...makeMob(`m${nextId}`, slot.type, pos.x, pos.z), added: true });
        nextId += 1;
      }
    } else {
      let extra = Math.min(herd.length - want, 4);
      for (let k = herd.length - 1; k >= 0 && extra > 0; k -= 1) {
        const m = herd[k];
        if (!m.added || m.state !== 'idle' || m.hp < m.maxHp || hunters.some((h) => Math.hypot(h.x - m.x, h.z - m.z) < 15)) continue;
        drop.add(m.id);
        extra -= 1;
      }
    }
  }
  return { mobs: mobs.filter((m) => !drop.has(m.id)).concat(added), nextId, respawn, census };
}

/**
 * Coup porté à un mob : réveille l'aggro sur l'attaquant, suit la contribution, gère la mort.
 * `respawnScale` raccourcit la réapparition en zone saturée (`respawnFactor`).
 */
export function damageMob(
  mob: Mob,
  amount: number,
  attackerId: string,
  now: number,
  respawnScale = 1,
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
    state: killed ? 'dead' : mob.state === 'windup' ? 'windup' : 'chase',
    slamAt: mob.targetId === null ? now - SLAM_EVERY_MS / 2 : mob.slamAt,
    deadUntil: killed ? now + mobType(mob.type).respawnMs * respawnScale : mob.deadUntil,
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
 * Attaque de zone : la cible et, dans `radius` autour D'ELLE, TOUS les monstres vivants,
 * au repos comme en combat — frapper une harde, c'est le but. La meute est réveillée par
 * `packAssist` dans `hitMob`, pas par le choix des cibles.
 */
export function splashTargets(mobs: readonly Mob[], index: number, radius: number): number[] {
  const t = mobs[index];
  const out: number[] = [];
  for (let i = 0; i < mobs.length; i += 1) {
    const m = mobs[i];
    if (i === index) out.push(i);
    else if (m.state !== 'dead' && m.hp > 0 && Math.hypot(m.x - t.x, m.z - t.z) <= radius) out.push(i);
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

/** Résultat d'un pas : `radius` présent = frappe lourde, qui touche tout joueur à cette distance du monstre. */
export interface MobStep { mob: Mob; attack: { targetId: string; damage: number; radius?: number } | null }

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
  crowd: readonly Vec2[] = [],
): MobStep {
  const res = stepMobAi(mob, targets, now, dt, rng, safeRadius, crowd);
  const r = Math.hypot(res.mob.x, res.mob.z);
  if (r <= MOB_WORLD_RADIUS) return res;
  const k = MOB_WORLD_RADIUS / r;
  return { ...res, mob: { ...res.mob, x: res.mob.x * k, z: res.mob.z * k } };
}

/** Une foulée vers (tx, tz) : la bête contourne les obstacles, ses congénères, les joueurs et la zone sûre du village. */
function tread(mob: Mob, tx: number, tz: number, step: number, safeRadius: number, crowd: readonly Vec2[], turn = mob.turn ?? 0): Mob {
  const d = Math.hypot(tx - mob.x, tz - mob.z) || 1;
  const near = crowd.filter((o) => o !== mob && Math.abs(o.x - mob.x) < 2 && Math.abs(o.z - mob.z) < 2);
  const next = skirt(mob, (tx - mob.x) / d, (tz - mob.z) / d, step, turn, (dx, dz) => {
    let x = mob.x + dx * step, z = mob.z + dz * step;
    for (const o of near) {
      const gap = Math.hypot(x - o.x, z - o.z) || 1;
      if (gap < SPACING) { x = o.x + ((x - o.x) / gap) * SPACING; z = o.z + ((z - o.z) / gap) * SPACING; }
    }
    const to = pushOut(x, z, BULK), r = Math.hypot(to.x, to.z) || 1;
    return r < safeRadius ? { x: (to.x / r) * safeRadius, z: (to.z / r) * safeRadius } : to;
  });
  return { ...mob, ...next };
}

function stepMobAi(
  mob: Mob,
  targets: readonly MobTarget[],
  now: number,
  dt: number,
  rng: () => number,
  safeRadius: number,
  crowd: readonly Vec2[],
): MobStep {
  const def = mobType(mob.type);
  if (mob.state === 'dead') {
    return now >= mob.deadUntil ? { mob: respawnMob(mob), attack: null } : { mob, attack: null };
  }
  // Une frappe annoncée tombe, même si la cible est morte ou partie : d'autres peuvent être dans le cercle.
  if (mob.state === 'windup' && mob.targetId) {
    if (now < mob.slamAt) return { mob, attack: null };
    return { mob: { ...mob, state: 'chase', lastAttack: now }, attack: { targetId: mob.targetId, damage: Math.round(def.damage * SLAM_POWER), radius: def.slam } };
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
      if (def.slam && now >= mob.slamAt + SLAM_EVERY_MS) return { mob: { ...mob, state: 'windup', slamAt: now + SLAM_WINDUP_MS }, attack: null };
      if (now >= mob.lastAttack + def.attackCooldownMs) {
        return { mob: { ...mob, state: 'chase', lastAttack: now }, attack: { targetId: target.id, damage: def.damage } };
      }
      return { mob, attack: null };
    }
    // De temps en temps il change de côté : sinon, lui et un joueur qui le cherche tourneraient sans fin autour du même rocher.
    const turn = (rng() < dt / 2 ? -1 : 1) * (mob.turn ?? 0);
    return { mob: { ...tread(mob, target.x, target.z, def.speed * dt, safeRadius, crowd, turn), state: 'chase' }, attack: null };
  }

  // Retour au bercail (déclenché par le leash, une cible disparue, ou un coup subi suivi d'une fuite).
  const homeDx = mob.homeX - mob.x;
  const homeDz = mob.homeZ - mob.z;
  const homeDist = Math.hypot(homeDx, homeDz);
  if (mob.state === 'return' || homeDist > def.wanderRadius + 0.5) {
    if (homeDist < 0.4) {
      return { mob: { ...mob, x: mob.homeX, z: mob.homeZ, hp: mob.maxHp, state: 'idle', targetId: null }, attack: null };
    }
    // Sans égard pour la foule : une bête arrêtée sur son gîte l'empêcherait d'y rentrer.
    return { mob: { ...tread(mob, mob.homeX, mob.homeZ, def.speed * 0.8 * dt, safeRadius, []), state: 'return' }, attack: null };
  }

  // Errance paisible autour du point d'apparition.
  if (now >= mob.wanderAt) {
    const a = rng() * Math.PI * 2;
    const r = rng() * def.wanderRadius;
    let wx = mob.homeX + Math.cos(a) * r;
    let wz = mob.homeZ + Math.sin(a) * r;
    const wr = Math.hypot(wx, wz);
    if (wr < safeRadius) { const k = safeRadius / (wr || 1); wx *= k; wz *= k; }
    const to = freeSpot(wx, wz, BULK);
    return { mob: { ...mob, wanderX: to.x, wanderZ: to.z, wanderAt: now + 3000 + rng() * 4000 }, attack: null };
  }
  if (Math.hypot(mob.wanderX - mob.x, mob.wanderZ - mob.z) > 0.3) return { mob: tread(mob, mob.wanderX, mob.wanderZ, 1.1 * dt, safeRadius, crowd), attack: null };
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
