// Bornes du monde pour la détection d'anomalies des bots clients
// (scripts/bots/run.mjs). Module pur, sans effet de bord, pour être testable
// unitairement (tests/bots-bounds.test.ts) : run.mjs s'exécute en session
// dès l'import, sa logique de détection y est donc in-testable telle quelle.
//
// Vérité serveur (miroirs à garder alignés, vérifié par test de parité) :
// - joueurs : clampWorld borne chaque axe à ±WORLD_RADIUS
//   (server/src/movement.ts, envoyé dans welcome.worldRadius) ;
// - mobs : stepMob ramène le rayon euclidien à MOB_WORLD_RADIUS
//   (server/src/mobs.ts).

/** Repli avant réception du `welcome` : miroir de WORLD_RADIUS (server/src/movement.ts). */
export const DEFAULT_WORLD_RADIUS = 100;

/** Limite euclidienne des mobs : miroir de MOB_WORLD_RADIUS (server/src/mobs.ts). */
export const MOB_WORLD_RADIUS = 97;

/**
 * Rayon monde effectif : `welcome.worldRadius` (source de vérité serveur)
 * s'il est valide, sinon le repli (100 par défaut, ou le rayon courant du bot).
 * Toute valeur non finie ou ≤ 0 est rejetée.
 */
export function resolveWorldRadius(value, fallback = DEFAULT_WORLD_RADIUS) {
  const fb = typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0
    ? fallback
    : DEFAULT_WORLD_RADIUS;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fb;
}

/**
 * Axes hors bornes pour un joueur : contrôle par axe `|x| > R + 1` /
 * `|z| > R + 1`, conforme à clampWorld (+ 1 de tolérance). Un axe non fini
 * n'est pas signalé ici : il relève de l'anomalie `pos_nan` chez l'appelant.
 * @returns {('x'|'z')[]} les axes en violation (vide si sain)
 */
export function playerOutOfBoundsAxes(pos, worldRadius = DEFAULT_WORLD_RADIUS) {
  const radius = resolveWorldRadius(worldRadius);
  /** @type {('x'|'z')[]} */
  const axes = [];
  if (Number.isFinite(pos?.x) && Math.abs(pos.x) > radius + 1) axes.push('x');
  if (Number.isFinite(pos?.z) && Math.abs(pos.z) > radius + 1) axes.push('z');
  return axes;
}

/**
 * Un mob est hors bornes si son rayon euclidien dépasse MOB_WORLD_RADIUS (+ 1
 * de tolérance, symétrique du contrôle joueur). Contrôle radial (et non par
 * axe) : un mob à (95, 55) est hors du disque alors que chaque axe reste
 * sous 100. Une position non finie n'est pas signalée ici : elle relève de
 * `mob_pos_nan` chez l'appelant.
 */
export function isMobOutOfBounds(mob) {
  if (!Number.isFinite(mob?.x) || !Number.isFinite(mob?.z)) return false;
  return Math.hypot(mob.x, mob.z) > MOB_WORLD_RADIUS + 1;
}

/**
 * Id de la zone dont le polygone contient (x, z), sinon null (village, plaine) : même règle que
 * `zoneIdAt` (server/src/zones.ts). Les bots clients s'en servent pour ne viser ni monstre ni PNJ
 * d'une zone verrouillée (le serveur les arrêterait à la frontière).
 * @param {ReadonlyArray<{ id: string, poly: ReadonlyArray<[number, number]> }>} zones
 * @param {number} x
 * @param {number} z
 * @returns {string | null}
 */
export function zoneAt(zones, x, z) {
  for (const { id, poly } of zones ?? []) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const [xi, zi] = poly[i];
      const [xj, zj] = poly[j];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    if (inside) return id;
  }
  return null;
}

/**
 * Invariant de l'XP : `xpToNext` vaut 0 au niveau maximal (`catalog.maxLevel`), et seulement là.
 * Serveur sans `maxLevel` (d'avant la refonte) ou champ absent : rien à vérifier.
 * @param {{ level?: number, xpToNext?: number }} p
 * @param {number | undefined} maxLevel
 */
export function xpToNextMismatch(p, maxLevel) {
  if (typeof maxLevel !== 'number' || typeof p?.level !== 'number' || typeof p?.xpToNext !== 'number') return false;
  return (p.xpToNext === 0) !== (p.level >= maxLevel);
}
