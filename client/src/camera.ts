// Placement de la caméra de jeu (pur, testé) : la plongée suit le zoom pour que l'horizon reste dans le
// haut de l'écran — on voit où l'on va —, et qu'on voie plus de sol en reculant.

/** Champ vertical (radians). */
export const CAMERA_FOV = 0.9;

/** Distances de zoom extrêmes (réglage `cameraDistance`). */
export const CAMERA_NEAR = 10;
export const CAMERA_FAR = 26;

/**
 * Décalage caméra → pieds du joueur (vers +Z, la caméra regarde vers −Z) : élévation de 13° à distance 10
 * jusqu'à 30° à distance 26, longueur = distance. En portrait (champ horizontal étroit), on recule un peu
 * pour garder le village et les ennemis dans le cadre.
 */
export function cameraOffsetFor(distance: number, aspect: number): { y: number; z: number } {
  const t = Math.min(1, Math.max(0, (distance - CAMERA_NEAR) / (CAMERA_FAR - CAMERA_NEAR)));
  const pitch = ((13 + 17 * t) * Math.PI) / 180;
  const portrait = aspect < 0.85 ? 1 + Math.min(0.35, (0.85 - aspect) * 0.6) : 1;
  const len = distance * portrait;
  return { y: len * Math.sin(pitch), z: len * Math.cos(pitch) };
}

/**
 * Hauteur de caméra qui garde le joueur en vue : si une butte monte derrière lui, la plongée s'accentue.
 * `aimY` = point visé ; `groundAt(f)` = sol à la fraction f du trajet joueur → caméra.
 */
export function clearView(aimY: number, camY: number, groundAt: (f: number) => number): number {
  for (let f = 0.125; f <= 1; f += 0.125) camY = Math.max(camY, aimY + (groundAt(f) + 0.5 + 0.9 * f - aimY) / f);
  return camY;
}
