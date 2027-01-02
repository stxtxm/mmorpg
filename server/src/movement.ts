// Mouvement pur & testable — même `applyMove` que le client (client/src/net/sync.ts) ; fichier IDENTIQUE dans
// server/src et server/cloudflare/src. Un test de parité vérifie les sorties.

import { WORLD_RADIUS } from './geography.js';
import { pushOut } from './solids.js';

export interface Vec2 { x: number; z: number; }

export const SPEED = 6;
export { WORLD_RADIUS };
export const TICK_HZ = 20;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
export function clampWorld(v: number, radius = WORLD_RADIUS): number {
  return clamp(v, -radius, radius);
}

/**
 * Plus long pas d'un seul tenant. Plus long, on franchirait une clôture sans la toucher, et surtout le serveur (0,3 u par
 * tick) buterait dans un coin où l'écran (0,1 u par image) glisse : les deux positions s'écarteraient.
 */
const STRIDE = 0.1;

/** Un déplacement : on glisse le long des obstacles, de la côte et des zones fermées. (miroir client) */
export function applyMove(
  pos: Vec2,
  dx: number,
  dz: number,
  dt: number,
  speed = SPEED,
  radius = WORLD_RADIUS,
  blocked?: (x: number, z: number) => boolean,
): Vec2 {
  const len = Math.hypot(dx, dz);
  let { x, z } = pos;
  if (len <= 0.0001 || dt <= 0) return { x, z };
  const far = Math.min(len, 1) * speed * dt, n = Math.ceil(far / STRIDE - 1e-9), step = far / n / len;
  for (let i = 0; i < n; i += 1) {
    let to = pushOut(x + dx * step, z + dz * step);
    if (to.stuck) to = pushOut(x, z); // coincé entre deux obstacles : on n'avance pas
    // Le monde est une île ronde : on longe la côte au lieu d'entrer dans la mer.
    const r = Math.hypot(to.x, to.z);
    if (r > radius) { to.x *= radius / r; to.z *= radius / r; }
    // Cible verrouillée : glissement le long de la frontière, axe X seul, puis axe Z seul, sinon sur place.
    if (!blocked || !blocked(to.x, to.z)) { x = to.x; z = to.z; }
    else if (!blocked(to.x, z)) x = to.x;
    else if (!blocked(x, to.z)) z = to.z;
    else break;
  }
  return { x, z };
}

/**
 * Un pas de bot ou de monstre : droit vers (dx, dz) ; s'il bute, il longe l'obstacle jusqu'à pouvoir reprendre son
 * cap. `go` fait le pas, long de `step` si la voie est libre. `turn` = écart au cap (radians), à rendre au pas
 * suivant ; son signe reste une fois la voie libre : changer de côté à chaque mur ferait tourner en rond.
 */
export function skirt(pos: Vec2, dx: number, dz: number, step: number, turn: number, go: (dx: number, dz: number) => Vec2): Vec2 & { turn: number } {
  for (let a = Math.max(0, Math.abs(turn) - 0.6); a < 6.4; a += 0.3) {
    for (const side of turn ? [Math.sign(turn)] : [1, -1]) {
      const c = Math.cos(a * side), s = Math.sin(a * side), to = go(dx * c - dz * s, dx * s + dz * c);
      if (Math.hypot(to.x - pos.x, to.z - pos.z) >= step * 0.7) return { ...to, turn: a ? a * side : turn && side * 1e-6 };
    }
  }
  return { x: pos.x, z: pos.z, turn: turn && -Math.sign(turn) * 1e-6 };
}

export function facingRot(dx: number, dz: number): number {
  const len = Math.hypot(dx, dz);
  if (len <= 0.0001) return NaN;
  return Math.atan2(dx / len, dz / len);
}

export function finite(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
