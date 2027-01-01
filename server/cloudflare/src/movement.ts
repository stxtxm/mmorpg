// Mouvement pur & testable — même `applyMove` que le client (client/src/net/sync.ts) ; fichier IDENTIQUE dans
// server/src et server/cloudflare/src. Un test de parité vérifie les sorties.

import { pushOut, WORLD_RADIUS } from './geography.js';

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
  if (len <= 0.0001 || dt <= 0) return { x: pos.x, z: pos.z };
  const mag = Math.min(len, 1);
  const nx = dx / len;
  const nz = dz / len;
  let { x, z } = pushOut(pos.x + nx * mag * speed * dt, pos.z + nz * mag * speed * dt);
  // Le monde est une île ronde : on longe la côte au lieu d'entrer dans la mer.
  const r = Math.hypot(x, z);
  if (r > radius) { x *= radius / r; z *= radius / r; }
  if (!blocked || !blocked(x, z)) return { x, z };
  // Cible verrouillée : glissement le long de la frontière, axe X seul, puis axe Z seul, sinon sur place.
  if (!blocked(x, pos.z)) return { x, z: pos.z };
  if (!blocked(pos.x, z)) return { x: pos.x, z };
  return { x: pos.x, z: pos.z };
}

export function facingRot(dx: number, dz: number): number {
  const len = Math.hypot(dx, dz);
  if (len <= 0.0001) return NaN;
  return Math.atan2(dx / len, dz / len);
}

export function finite(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
