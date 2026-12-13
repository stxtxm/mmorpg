// Mouvement pur & testable — IDENTIQUE au client (client/src/net/sync.ts) et au Worker CF.
// Ne pas diverger : un test de parité vérifie les sorties.

export interface Vec2 { x: number; z: number; }

export const SPEED = 6;
export const WORLD_RADIUS = 100;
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
  const x = clampWorld(pos.x + nx * mag * speed * dt, radius);
  const z = clampWorld(pos.z + nz * mag * speed * dt, radius);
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
