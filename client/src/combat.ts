// Combat PUR & testable : hack'n'slash / Monster Hunter simplifié + accessible + BOSS co-op + escalade.
// La vérité est SERVEUR (dégâts/HP appliqués serveur) ; ce module = règles partagées + tests.

export type AbilityId = 'basic' | 'skill' | 'dodge';

export interface Ability {
  id: AbilityId;
  label: string;
  range: number;       // portée
  cooldownMs: number;  // pas de timing serré obligatoire
  damage: number;
  aoe?: number;        // rayon AoE (skill)
  iframesMs?: number;  // dodge : invulnérabilité
  knockback?: number;  // recul léger
  clearTelegraph?: boolean;
}

// Peu de compétences (accessible) : mêlée + 1 compétence + esquive.
export const ABILITIES: Record<AbilityId, Ability> = {
  basic: { id: 'basic', label: 'Attaque', range: 2.8, cooldownMs: 450, damage: 10, knockback: 0.4 },
  skill: { id: 'skill', label: 'Compétence', range: 4.5, cooldownMs: 4000, damage: 22, aoe: 2.2, knockback: 0.8, clearTelegraph: true },
  dodge: { id: 'dodge', label: 'Esquive', range: 0, cooldownMs: 1500, damage: 0, iframesMs: 450 },
};

export interface Combatant {
  id: string;
  x: number; z: number;
  hp: number; maxHp: number;
  level: number;
  iframesUntil?: number; // ms timestamp
  // cooldowns par capacité (ms timestamp readyAt)
  cooldowns?: Partial<Record<AbilityId, number>>;
}

export function dist(ax: number, az: number, bx: number, bz: number): number { return Math.hypot(ax - bx, az - bz); }
export function inRange(ax: number, az: number, bx: number, bz: number, range: number): boolean { return dist(ax, az, bx, bz) <= range; }

export function canUse(a: Combatant, ability: AbilityId, nowMs: number): boolean {
  const ready = a.cooldowns?.[ability] ?? 0;
  return nowMs >= ready;
}

export function damageFor(ability: Ability, attackerLevel: number): number {
  // scaling doux + accessible (pas d'one-shot). base * (1 + niveau*0.04)
  return Math.round(ability.damage * (1 + Math.max(0, attackerLevel - 1) * 0.04));
}

export function isInvulnerable(t: Combatant, nowMs: number): boolean { return (t.iframesUntil ?? 0) > nowMs; }

export interface DamageResult { target: Combatant; dealt: number; died: boolean; }

export function applyDamage(target: Combatant, rawAmount: number, nowMs: number, source?: Combatant): DamageResult {
  if (rawAmount <= 0 || isInvulnerable(target, nowMs)) return { target, dealt: 0, died: false };
  // mitigation douce par niveau de la cible + (boss résiste un peu)
  const mitigation = 1 / (1 + Math.max(0, target.level - 1) * 0.02);
  const amount = Math.max(1, Math.round(rawAmount * mitigation));
  const hp = Math.max(0, target.hp - amount);
  const died = hp === 0 && target.hp > 0;
  void source;
  return { target: { ...target, hp }, dealt: amount, died };
}

// --- BOSS co-op ------------------------------------------------------------
export interface Boss {
  id: string;
  name: string;
  x: number; z: number;
  hp: number; maxHp: number;
  level: number;        // niveau moyen (accessible à tous)
  tier: number;         // escalade
  marker: string;       // marqueur clair (nom + symbole), lisible sans couleur seule
  range: number;        // portée d'attaque
  damage: number;       // dégâts sur joueurs
  state: 'idle' | 'aggro' | 'attacking' | 'dead';
  contributors: Record<string, number>; // id joueur -> dégâts infligés
}

export const BOSS_MARKER = '☠'; // symbole + texte + barre HP + lumière au sol

/** Durée du télégraphe du boss (miroir des modules combat du serveur) : le temps de réagir. */
export const BOSS_TELEGRAPH_MS = 650;

// Escalade tempérée + plafond de tier : miroir EXACT de server/src/combat.ts et
// server/cloudflare/src/combat.ts (le boss doit rester tombable).
export const BOSS_HP_BASE = 400;
export const BOSS_HP_GROWTH = 1.2;
export const BOSS_MAX_TIER = 15;
export const BOSS_LEVEL_BASE = 5;
export const BOSS_LEVEL_PER_TIER = 2;
export const BOSS_DAMAGE_BASE = 12;
export const BOSS_DAMAGE_PER_TIER = 3;

export function makeBoss(tier = 1, worldRadius = 50, spawnAngle = Math.PI * 0.25): Boss {
  const t = Math.min(BOSS_MAX_TIER, Math.max(1, Math.floor(tier)));
  // niveau MOYEN, lisible par tous ; monstre plus fort quand tier monte
  const level = BOSS_LEVEL_BASE + (t - 1) * BOSS_LEVEL_PER_TIER;
  const maxHp = Math.round(BOSS_HP_BASE * Math.pow(BOSS_HP_GROWTH, t - 1)); // escalade
  const r = worldRadius * 0.45; // spawn connu + visible par tous
  return {
    id: `boss-t${t}`, name: t === 1 ? 'Boss — Titan de la clairière' : `Boss — Titan tier ${t}`, 
    x: Math.cos(spawnAngle) * r, z: Math.sin(spawnAngle) * r,
    hp: maxHp, maxHp, level, tier: t, marker: BOSS_MARKER, range: 3.5,
    damage: BOSS_DAMAGE_BASE + (t - 1) * BOSS_DAMAGE_PER_TIER, state: 'idle', contributors: {},
  };
}

// --- progression joueur (miroir serveur) -----------------------------------
export const XP_PER_TIER = 100;

export function xpReward(tier: number): number {
  return Math.round(XP_PER_TIER * Math.max(1, Math.floor(tier)));
}

export function xpToNext(level: number): number {
  return Math.round(100 * Math.max(1, Math.floor(level)));
}

export function awardXp(level: number, xp: number, gain: number): { level: number; xp: number } {
  let nextLevel = Math.max(1, Math.floor(level));
  let nextXp = Math.max(0, Math.floor(xp)) + Math.max(0, Math.floor(gain));
  while (nextXp >= xpToNext(nextLevel)) {
    nextXp -= xpToNext(nextLevel);
    nextLevel += 1;
  }
  return { level: nextLevel, xp: nextXp };
}

/** Dégâts au boss + suivi contribution (tous les joueurs connectés). */
export function damageBoss(boss: Boss, amount: number, sourceId: string): Boss {
  if (boss.state === 'dead' || amount <= 0) return boss;
  const hp = Math.max(0, boss.hp - amount);
  const contributors = { ...boss.contributors, [sourceId]: (boss.contributors[sourceId] ?? 0) + amount };
  return { ...boss, hp, contributors, state: hp === 0 ? 'dead' : 'aggro' };
}

/** Sur victoire : monstre PLUS FORT apparaît. */
export function escalateBoss(defeated: Boss, worldRadius = 50): Boss {
  return makeBoss(defeated.tier + 1, worldRadius);
}

export function bossDefeated(boss: Boss): boolean { return boss.hp <= 0 || boss.state === 'dead'; }

/** Contribution triée (dégâts). */
export function contributionLeaderboard(boss: Boss): Array<{ id: string; damage: number }> {
  return Object.entries(boss.contributors).map(([id, damage]) => ({ id, damage })).sort((a, b) => b.damage - a.damage);
}
