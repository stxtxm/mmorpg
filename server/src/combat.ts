// Combat pur minimal serveur (miroir client/src/combat.ts). Serveur autoritaire.
export type AbilityId = 'basic' | 'skill' | 'dodge';

export const ABILITY: Record<AbilityId, { range: number; cooldownMs: number; damage: number; aoe?: number; iframesMs?: number; knockback?: number }> = {
  basic: { range: 2.8, cooldownMs: 450, damage: 10, knockback: 0.4 },
  skill: { range: 4.5, cooldownMs: 4000, damage: 22, aoe: 2.2, knockback: 0.8 },
  dodge: { range: 0, cooldownMs: 1500, damage: 0, iframesMs: 450 },
};

// Coups critiques : décidés SERVEUR (le client ne fait que les afficher).
export const CRIT_CHANCE = 0.15;
export const CRIT_MULT = 1.6;

export interface HitResult { amount: number; crit: boolean; }

/**
 * Dégâts d'une capacité sur le boss : scaling de niveau, mitigation par niveau du boss, coup critique.
 * `critRoll` ∈ [0,1) est injecté pour rester PUR et testable.
 */
export function rollHit(ability: AbilityId, attackerLevel: number, bossLevel: number, critRoll: number): HitResult {
  const ab = ABILITY[ability];
  const mitigation = 1 / (1 + Math.max(0, bossLevel - 1) * 0.02);
  const base = ab.damage * (1 + Math.max(0, attackerLevel - 1) * 0.04) * mitigation;
  const crit = critRoll < CRIT_CHANCE;
  return { amount: Math.max(1, Math.round(base * (crit ? CRIT_MULT : 1))), crit };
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
export const BOSS_WINDUP_MS = 750;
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

export function makeBoss(tier = 1, worldRadius = 50, spawnAngle = Math.PI * 0.25): Boss {
  const t = Math.max(1, tier); const level = 5 + (t - 1) * 3; const maxHp = Math.round(400 * Math.pow(1.6, t - 1)); const r = worldRadius * 0.45;
  return { id: `boss-t${t}`, name: t === 1 ? 'Boss — Titan de la clairière' : `Boss — Titan tier ${t}`, x: Math.cos(spawnAngle) * r, z: Math.sin(spawnAngle) * r, hp: maxHp, maxHp, level, tier: t, marker: BOSS_MARKER, range: 3.5, damage: 12 + (t - 1) * 5, state: 'idle', contributors: {}, lastAttack: 0, strike: null };
}

export function dist(ax: number, az: number, bx: number, bz: number): number { return Math.hypot(ax - bx, az - bz); }
export function leaderboard(b: Boss): Array<{ id: string; damage: number }> { return Object.entries(b.contributors).map(([id, damage]) => ({ id, damage })).sort((a, b) => b.damage - a.damage); }
