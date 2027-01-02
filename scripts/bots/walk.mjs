// Marche des clients de test : ils contournent le décor comme un bot du serveur (`skirt`), au lieu de pousser sans fin
// contre le premier mur. Serveur non compilé (session sur un serveur distant) : tout droit.
const rules = await import(new URL('../../server/dist/movement.js', import.meta.url).href).catch(() => null);
const STEP = 0.6; // regard porté deux ticks devant : la position reçue a déjà un tick de retard

/** Intention à envoyer depuis `at` pour aller vers (dx, dz) ; `walker.turn` garde, d'un appel à l'autre, le côté choisi. */
export function around(walker, at, { dx, dz }) {
  if (!rules || (!dx && !dz)) return { dx, dz };
  const to = rules.skirt(at, dx, dz, STEP, walker.turn ?? 0, (x, z) => rules.applyMove(at, x, z, STEP / rules.SPEED));
  walker.turn = to.turn;
  return { dx: (to.x - at.x) / STEP, dz: (to.z - at.z) / STEP };
}
