// Combat pur minimal serveur (miroir client/src/combat.ts). Serveur autoritaire.
export type AbilityId = 'basic' | 'skill' | 'dodge';

export const ABILITY: Record<AbilityId, { range: number; cooldownMs: number; damage: number; aoe?: number; iframesMs?: number; knockback?: number }> = {
  basic: { range: 2.8, cooldownMs: 450, damage: 10, knockback: 0.4 },
  skill: { range: 4.5, cooldownMs: 4000, damage: 22, aoe: 2.2, knockback: 0.8 },
  dodge: { range: 0, cooldownMs: 1500, damage: 1, iframesMs: 450 },
};

/**
 * Attaque de base en balayage : la cible principale prend plein dégât, les monstres vivants
 * dans `CLEAVE_RADIUS` autour D'ELLE en prennent `CLEAVE_RATIO`. Un duel reste inchangé
 * (personne d'autre dans le rayon) : le temps de tuer en duel ne bouge pas.
 */
export const CLEAVE_RADIUS = 1.8;
export const CLEAVE_RATIO = 0.5;

// Coups critiques : décidés SERVEUR (le client ne fait que les afficher).
export const CRIT_CHANCE = 0.15;
export const CRIT_MULT = 1.6;

export interface HitResult { amount: number; crit: boolean; }

/**
 * Dégâts d'une capacité (monstre ou boss) : scaling de niveau, bonus d'arme, mitigation par niveau de la cible, coup critique.
 * `critRoll` ∈ [0,1) est injecté pour rester PUR et testable.
 */
export function rollHit(ability: AbilityId, attackerLevel: number, bossLevel: number, critRoll: number, weaponTier = 0): HitResult {
  const ab = ABILITY[ability];
  // Mitigation BASÉE SUR L'ÉCART de niveau : un joueur qui progresse au même
  // rythme que le boss ne voit pas ses dégâts fondre. Pas d'écart = pas de malus.
  const levelGap = Math.max(0, bossLevel - attackerLevel);
  const mitigation = 1 / (1 + levelGap * 0.005);
  const base = ab.damage * (1 + Math.max(0, attackerLevel - 1) * 0.04) * mitigation * (1 + (WEAPON_BONUS[weaponTier] ?? 0));
  const crit = critRoll < CRIT_CHANCE;
  return { amount: Math.max(1, Math.round(base * (crit ? CRIT_MULT : 1))), crit };
}

// --- progression joueur (autorité serveur) ---------------------------------
// Le boss doit rester tombable : chaque boss vaincu rapporte de l'XP, et le
// niveau du joueur suit l'escalade. Node et Cloudflare DOIVENT être identiques.
export const XP_PER_TIER = 160;

/** Équipement : PV max ajoutés par palier d'armure, bonus de dégâts par palier d'arme (palier 0 = rien). */
export const ARMOR_HP = [0, 20, 45, 75, 110, 150, 200];
export const WEAPON_BONUS = [0, 0.10, 0.20, 0.30, 0.40, 0.50, 0.60];

/** PV maximum pour un niveau et un palier d'armure : la progression augmente vraiment la survie. */
export function maxHpForLevel(level: number, armorTier = 0): number {
  return 100 + (Math.max(1, Math.floor(level)) - 1) * 20 + (ARMOR_HP[armorTier] ?? 0);
}

/** Frais de réapparition : 10 % de l'or porté, plafonné à 10 × niveau. Jamais d'XP ni d'objet perdu. */
export function deathFee(gold: number, level: number): number {
  return Math.max(0, Math.min(Math.floor(gold * 0.10), 10 * level));
}

/** Régénération hors combat : part des PV max rendue par seconde (utile à tout niveau)… */
export const REGEN_RATIO = 0.06;
/** …après ce délai sans dégât subi NI monstre à ses trousses (on ne se soigne pas en promenant un ours). */
export const REGEN_DELAY_MS = 5000;

/** XP gagnée par un participant à la mort d'un boss du tier donné. */
export function xpReward(tier: number): number {
  return Math.round(XP_PER_TIER * Math.max(1, Math.floor(tier)));
}

/** Niveau maximal : dernier palier du contenu (Crêtes de Givre, puis Ruines de Valombre). */
export const MAX_LEVEL = 16;

/** XP nécessaire pour passer du niveau `level` au suivant : 160 × niveau². */
export function xpToNext(level: number): number {
  const l = Math.max(1, Math.floor(level));
  return 160 * l * l;
}

/**
 * Part de l'XP d'un monstre selon l'écart (joueur − monstre) : 100 % jusqu'à +2, puis −25 % par
 * niveau, 0 à partir de +6 (monstre « gris »). Pas de bonus pour un monstre plus fort.
 */
export function xpFactor(playerLevel: number, mobLevel: number): number {
  return Math.max(0, Math.min(1, 1 - 0.25 * (playerLevel - mobLevel - 2)));
}

/** Bonus d'XP à plusieurs sur un même monstre : +10 % par contributeur supplémentaire, +30 % au plus. */
export function groupXpBonus(n: number): number {
  return 1 + 0.1 * Math.min(3, Math.max(0, n - 1));
}

/** Part minimale des dégâts pour être récompensé : 10 %, moins quand on est très nombreux (0,5 / n). */
export function minShare(n: number): number {
  return Math.min(0.10, 0.5 / Math.max(1, n));
}

/**
 * Partage d'un monstre vaincu entre ses contributeurs (dégâts par joueur). Sont récompensés ceux
 * dont la part des dégâts atteint `minShare` : un coup isolé ne rapporte rien. Pour chacun :
 * `xp` = part de l'XP du monstre (part des dégâts × bonus de groupe), or au prorata (somme
 * conservée : la foule ne crée pas d'or), butin à UN seul, tiré au sort pondéré par les dégâts.
 * Seul, on reçoit tout, sans tirage.
 */
export function killShares(
  contributors: Readonly<Record<string, number>>,
  gold: number,
  rng: () => number,
): Array<{ id: string; xp: number; gold: number; loot: boolean }> {
  const all = Object.entries(contributors).filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1]);
  const total = all.reduce((s, [, d]) => s + d, 0);
  const rewarded = all.filter(([, d]) => d / total >= minShare(all.length));
  const sum = rewarded.reduce((s, [, d]) => s + d, 0);
  let roll = rewarded.length > 1 ? rng() * sum : 0;
  const looter = rewarded.find(([, d]) => (roll -= d) <= 0)?.[0];
  let left = gold;
  return rewarded.map(([id, d], k) => {
    const g = k === rewarded.length - 1 ? left : Math.floor((gold * d) / sum);
    left -= g;
    return { id, xp: (d / sum) * groupXpBonus(rewarded.length), gold: g, loot: id === looter };
  });
}

/** Ajoute de l'XP et résout les montées de niveau, jusqu'à MAX_LEVEL (l'XP y reste à 0). */
export function awardXp(level: number, xp: number, gain: number): { level: number; xp: number } {
  let nextLevel = Math.min(MAX_LEVEL, Math.max(1, Math.floor(level)));
  let nextXp = Math.max(0, Math.floor(xp)) + Math.max(0, Math.floor(gain));
  while (nextLevel < MAX_LEVEL && nextXp >= xpToNext(nextLevel)) {
    nextXp -= xpToNext(nextLevel);
    nextLevel += 1;
  }
  return { level: nextLevel, xp: nextLevel >= MAX_LEVEL ? 0 : nextXp };
}

// --- mort / réapparition (autorité serveur) --------------------------------
export const RESPAWN_MS = 5000;

/** Temps restant avant réapparition (0 = vivant ou réapparition imminente). */
export function deadRemaining(deadUntil: number, now: number): number { return Math.max(0, deadUntil - now); }

/** Faut-il faire réapparaître ce joueur maintenant ? */
export function canRespawn(deadUntil: number, now: number): boolean { return deadUntil > 0 && now >= deadUntil; }

// --- attaque TÉLÉGRAPHIÉE du boss ------------------------------------------
// Le boss prévient (zone au sol + délai), puis frappe. Mourir doit s'éviter au
// timing (esquive = i-frames) ou en sortant de la zone, pas seulement en fuyant.
export const BOSS_WINDUP_MS = 400;
// Cadence d'attaque : doit rester nettement au-dessus du cooldown d'esquive
// (ABILITY.dodge.cooldownMs = 1500) pour qu'un joueur puisse esquiver CHAQUE
// attaque même avec un RTT élevé (l'esquive doit partir avant l'impact).
export const BOSS_STRIKE_COOLDOWN_MS = 2200;

/** Coup préparé : zone figée au moment du télégraphe (on peut en sortir). */
export interface BossStrike {
  at: number;      // timestamp serveur de l'impact
  x: number; z: number;
  radius: number;
  damage: number;
}

export interface Boss {
  id: string; name: string; x: number; z: number; hp: number; maxHp: number; level: number; tier: number;
  marker: string; range: number; damage: number; state: 'idle' | 'aggro' | 'windup' | 'attacking' | 'dead'; contributors: Record<string, number>;
  lastAttack: number;
  strike: BossStrike | null;
}

/** Le boss peut-il commencer un nouveau coup (cooldown écoulé) ? */
export function canStartStrike(now: number, lastAttack: number, cooldownMs = BOSS_STRIKE_COOLDOWN_MS): boolean {
  return now >= lastAttack + cooldownMs;
}

/**
 * Ce joueur est-il touché à l'impact ? Il faut être dans la zone ET ne pas être
 * en esquive (i-frames) au moment exact de l'impact.
 */
export function hitsAtImpact(
  target: { x: number; z: number; iframesUntil: number; hp: number },
  strike: BossStrike,
  now: number,
): boolean {
  if (target.hp <= 0 || target.iframesUntil > now) return false;
  return dist(target.x, target.z, strike.x, strike.z) <= strike.radius;
}

export const BOSS_MARKER = '☠';

// Escalade TEMPÉRÉE : la croissance est moins agressive que l'ancien ×1,6 par
// tier (qui rendait le boss increvable) et le tier est plafonné. Le joueur, lui,
// monte en niveau à chaque boss vaincu (cf. awardXp).
export const BOSS_HP_BASE = 400;
export const BOSS_HP_GROWTH = 1.2;
export const BOSS_MAX_TIER = 15;
export const BOSS_LEVEL_BASE = 5;
export const BOSS_LEVEL_PER_TIER = 2;
export const BOSS_DAMAGE_BASE = 12;
export const BOSS_DAMAGE_PER_TIER = 3;

export function makeBoss(tier = 1, worldRadius = 50, spawnAngle = Math.PI * 0.25): Boss {
  const t = Math.min(BOSS_MAX_TIER, Math.max(1, Math.floor(tier)));
  const level = BOSS_LEVEL_BASE + (t - 1) * BOSS_LEVEL_PER_TIER;
  const maxHp = Math.round(BOSS_HP_BASE * Math.pow(BOSS_HP_GROWTH, t - 1));
  const r = worldRadius * 0.45;
  return { id: `boss-t${t}`, name: t === 1 ? 'Boss — Titan de la clairière' : `Boss — Titan tier ${t}`, x: Math.cos(spawnAngle) * r, z: Math.sin(spawnAngle) * r, hp: maxHp, maxHp, level, tier: t, marker: BOSS_MARKER, range: 3.5, damage: BOSS_DAMAGE_BASE + (t - 1) * BOSS_DAMAGE_PER_TIER, state: 'idle', contributors: {}, lastAttack: 0, strike: null };
}

export function dist(ax: number, az: number, bx: number, bz: number): number { return Math.hypot(ax - bx, az - bz); }
export function leaderboard(b: Boss): Array<{ id: string; damage: number }> { return Object.entries(b.contributors).map(([id, damage]) => ({ id, damage })).sort((a, b) => b.damage - a.damage); }
