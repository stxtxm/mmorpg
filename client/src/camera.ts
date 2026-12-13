// Placement de la caméra de jeu (pur, testé) : la plongée suit le zoom pour que l'horizon reste dans le
// haut de l'écran aux distances proches, et qu'on voie plus de sol en reculant.

/** Distances de zoom extrêmes (réglage `cameraDistance`). */
export const CAMERA_NEAR = 10;
export const CAMERA_FAR = 26;

/**
 * Décalage caméra → pieds du joueur (vers +Z, la caméra regarde vers −Z) : élévation de 25° à distance 10
 * jusqu'à 35° à distance 26, longueur = distance. En portrait (champ horizontal étroit), on recule un peu
 * pour garder le village et les ennemis dans le cadre.
 */
export function cameraOffsetFor(distance: number, aspect: number): { y: number; z: number } {
  const t = Math.min(1, Math.max(0, (distance - CAMERA_NEAR) / (CAMERA_FAR - CAMERA_NEAR)));
  const pitch = ((25 + 10 * t) * Math.PI) / 180;
  const portrait = aspect < 0.85 ? 1 + Math.min(0.35, (0.85 - aspect) * 0.6) : 1;
  const len = distance * portrait;
  return { y: len * Math.sin(pitch), z: len * Math.cos(pitch) };
}
