// Sync réseau PUR & testable (aucune dépendance Babylon/DOM).
// Utilisé par le client (prédiction + réconciliation + interpolation distante).
// La logique de mouvement est IDENTIQUE au serveur (Node + Cloudflare) pour que la réconciliation converge.

export type Vec2 = { x: number; z: number };

export const SPEED = 6; // unités/sec (miroir serveur)
export const WORLD_RADIUS = 100; // (miroir serveur)
export const TICK_HZ = 20; // (miroir serveur)
export const INTERP_DELAY_MS = 100; // retard d'interpolation distante (~2 ticks)
export const SNAPSHOT_BUFFER = 32;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clampWorld(v: number, radius = WORLD_RADIUS): number {
  return clamp(v, -radius, radius);
}

/** Un pas de déplacement : dx/dz normalisés, magnitude plafonnée à 1, bornes monde. (miroir serveur) */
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

/** Rotation Y pour qu'un nose +Z regarde le sens de déplacement. */
export function facingRot(dx: number, dz: number): number {
  const len = Math.hypot(dx, dz);
  if (len <= 0.0001) return NaN;
  return Math.atan2(dx / len, dz / len);
}

// --- Prédiction client + réconciliation serveur ---------------------------
export interface PendingInput {
  seq: number;
  dx: number;
  dz: number;
  dt: number; // secondes réellement écoulées avant d'appliquer cet input
}

export interface ReconcileResult {
  pos: Vec2;
  pending: PendingInput[];
}

/**
 * Réconciliation : reparte de l'état AUTORITAIRE serveur, jette les inputs accusés (seq <= serverAckSeq),
 * rejoue les inputs non accusés pour retrouver la position prédite. 
 */
export function reconcile(
  serverPos: Vec2,
  serverAckSeq: number,
  pending: PendingInput[],
  speed = SPEED,
  radius = WORLD_RADIUS,
  blocked?: (x: number, z: number) => boolean,
): ReconcileResult {
  const rest = pending.filter((p) => p.seq > serverAckSeq);
  let pos: Vec2 = { x: serverPos.x, z: serverPos.z };
  for (const p of rest) pos = applyMove(pos, p.dx, p.dz, p.dt, speed, radius, blocked);
  return { pos, pending: rest };
}

// --- Interpolation distante ----------------------------------------------
export interface Snapshot {
  time: number; // ms (horloge client au moment de réception)
  x: number;
  z: number;
  rot: number;
}

export function pushSnapshot(buf: Snapshot[], snap: Snapshot, max = SNAPSHOT_BUFFER): Snapshot[] {
  const last = buf[buf.length - 1];
  if (!last || snap.time >= last.time) {
    buf.push(snap);
  } else {
    // Les messages réseau arrivent normalement dans l'ordre; garde le cas de
    // timestamps atypiques sans trier tout le buffer à chaque snapshot.
    let lo = 0;
    let hi = buf.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (buf[mid].time <= snap.time) lo = mid + 1;
      else hi = mid;
    }
    buf.splice(lo, 0, snap);
  }
  while (buf.length > max) buf.shift();
  return buf;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Interpolation angulaire courte (radians). */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Échantillonne une entité distante à `renderTime`, en interpolant entre deux snapshots encadrant le temps.
 * Robuste : extrapole légèrement (borné) ou clamp aux extrêmes si pas assez d'historique.
 */
export function sampleSnapshot(buf: Snapshot[], renderTime: number, maxExtrapolateMs = 150): Snapshot | null {
  if (buf.length === 0) return null;
  if (buf.length === 1) return { ...buf[0] };

  // clamp au premier
  if (renderTime <= buf[0].time) return { ...buf[0] };

  // entre deux snapshots
  for (let i = 0; i < buf.length - 1; i++) {
    const a = buf[i];
    const b = buf[i + 1];
    if (renderTime >= a.time && renderTime <= b.time) {
      const span = b.time - a.time || 1;
      const t = (renderTime - a.time) / span;
      return { time: renderTime, x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), rot: lerpAngle(a.rot, b.rot, t) };
    }
  }

  // après le dernier : extrapolation bornée (ou clamp)
  const last = buf[buf.length - 1];
  const prev = buf[buf.length - 2];
  const span = last.time - prev.time || 1;
  const over = Math.min(renderTime - last.time, maxExtrapolateMs);
  if (over <= 0) return { ...last };
  const vx = (last.x - prev.x) / span;
  const vz = (last.z - prev.z) / span;
  return { ...last, time: renderTime, x: last.x + vx * over, z: last.z + vz * over };
}

/** renderTime recommandé pour l'interpolation distante. */
export function interpRenderTime(nowMs: number, delayMs = INTERP_DELAY_MS): number {
  return nowMs - delayMs;
}
