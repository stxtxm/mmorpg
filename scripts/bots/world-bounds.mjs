// Bornes du monde pour la détection d'anomalies des bots clients
// (scripts/bots/run.mjs). Module pur, sans effet de bord, pour être testable
// unitairement (tests/bots-bounds.test.ts) : run.mjs s'exécute en session
// dès l'import, sa logique de détection y est donc in-testable telle quelle.
//
// Vérité serveur (miroirs à garder alignés, vérifié par test de parité) :
// - joueurs : applyMove ramène sur l'île ronde, rayon WORLD_RADIUS
//   (server/src/geography.ts, envoyé dans welcome.worldRadius) ;
// - mobs : même disque, rayon MOB_WORLD_RADIUS (server/src/mobs.ts).

/** Repli avant réception du `welcome` : miroir de WORLD_RADIUS (server/src/geography.ts). */
export const DEFAULT_WORLD_RADIUS = 300;

/** Limite euclidienne des mobs : miroir de MOB_WORLD_RADIUS (server/src/mobs.ts). */
export const MOB_WORLD_RADIUS = 294;

/**
 * Rayon monde effectif : `welcome.worldRadius` (source de vérité serveur)
 * s'il est valide, sinon le repli (300 par défaut, ou le rayon courant du bot).
 * Toute valeur non finie ou ≤ 0 est rejetée.
 */
export function resolveWorldRadius(value, fallback = DEFAULT_WORLD_RADIUS) {
  const fb = typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0
    ? fallback
    : DEFAULT_WORLD_RADIUS;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fb;
}

/**
 * Hors de l'île ronde : rayon euclidien au-delà de `radius` (+ 1 de tolérance), et non axe par axe,
 * car un joueur à (250, 250) est en pleine mer. Une position non finie n'est pas signalée ici : elle
 * relève de `pos_nan` ou `mob_pos_nan` chez l'appelant.
 */
export function isOutOfBounds(pos, radius) {
  return Math.hypot(pos?.x, pos?.z) > radius + 1;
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
