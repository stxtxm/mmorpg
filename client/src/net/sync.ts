// Sync réseau PUR & testable (aucune dépendance Babylon/DOM).
// Utilisé par le client (prédiction + réconciliation + interpolation distante).
// La logique de mouvement est IDENTIQUE au serveur (Node + Cloudflare) pour que la réconciliation converge.

import { WORLD_RADIUS } from '../geography';
import { pushOut } from '../solids';

export type Vec2 = { x: number; z: number };

export const SPEED = 6; // unités/sec (miroir serveur)
export { WORLD_RADIUS };
export const TICK_HZ = 20; // (miroir serveur)
export const INTERP_DELAY_MS = 100; // retard d'interpolation distante (~2 ticks)
export const SNAPSHOT_BUFFER = 32;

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

/** Un déplacement : on glisse le long des obstacles, de la côte et des zones fermées. (miroir serveur) */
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
 * `out` : objet réécrit et rendu, pour ne rien allouer par entité et par image.
 */
export function sampleSnapshot(buf: Snapshot[], renderTime: number, maxExtrapolateMs = 150, out: Snapshot = { time: 0, x: 0, z: 0, rot: 0 }): Snapshot | null {
  if (buf.length === 0) return null;
  const put = (time: number, x: number, z: number, rot: number): Snapshot => { out.time = time; out.x = x; out.z = z; out.rot = rot; return out; };
  const first = buf[0], last = buf[buf.length - 1];
  if (buf.length === 1 || renderTime <= first.time) return put(first.time, first.x, first.z, first.rot);

  // entre deux snapshots, en partant du plus récent (le cas courant)
  for (let i = buf.length - 2; i >= 0 && renderTime <= last.time; i--) {
    const a = buf[i];
    const b = buf[i + 1];
    if (renderTime >= a.time) {
      const t = (renderTime - a.time) / (b.time - a.time || 1);
      return put(renderTime, lerp(a.x, b.x, t), lerp(a.z, b.z, t), lerpAngle(a.rot, b.rot, t));
    }
  }

  // après le dernier : extrapolation bornée (ou clamp)
  const prev = buf[buf.length - 2];
  const span = last.time - prev.time || 1;
  const over = Math.min(renderTime - last.time, maxExtrapolateMs);
  if (over <= 0) return put(last.time, last.x, last.z, last.rot);
  return put(renderTime, last.x + ((last.x - prev.x) / span) * over, last.z + ((last.z - prev.z) / span) * over, last.rot);
}

/** Part du chemin à parcourir en `dt` secondes au rythme `rate` : même lissage à 30, 60 ou 144 images par seconde. */
export function damp(rate: number, dt: number): number { return 1 - Math.exp(-rate * dt); }

/** renderTime recommandé pour l'interpolation distante. */
export function interpRenderTime(nowMs: number, delayMs = INTERP_DELAY_MS): number {
  return nowMs - delayMs;
}

// ===========================================================================
// Protocole v2 : entrées envoyées au changement, mouvement intégré sur l'horloge des deux
// côtés, snapshots à 10 Hz horodatés par le serveur (cf. docs/PERF_SYNC.md).
// ===========================================================================
export const MOVE_STEP_MS = 50; // pas d'intégration du mouvement (miroir serveur)
export const INTENT_MIN_GAP_MS = 100; // au plus 10 `input` par seconde
export const SNAPSHOT_INTERVAL_MS = 100; // snapshots v2 à 10 Hz
export const INTERP_DELAY_V2_MS = 150; // un intervalle + 50 ms de marge de gigue
export const CLOCK_WINDOW_MS = 5000;
/** Au-delà de cet écart entre la position recalculée et la position prédite (réapparition), on recale d'un coup. */
export const SNAP_DISTANCE = 2;
/** Une entrée jamais accusée n'est rejouée que ce temps-là : si le serveur ne l'a pas reçue, la prédiction ne s'emballe pas. */
export const MAX_UNACKED_MS = 1000;

/**
 * Intention de déplacement quantifiée : angle sur 32 secteurs, magnitude sur 4 niveaux
 * (< 0,25 : arrêt ; 0,5 ; 0,75 ; 1). Client et serveur intègrent exactement ces valeurs, et une
 * direction tenue ne change pas : aucun message tant que l'intention quantifiée reste la même.
 */
export function quantizeIntent(dx: number, dz: number): Vec2 {
  const len = Math.hypot(dx, dz);
  if (!(len >= 0.25)) return { x: 0, z: 0 };
  const mag = len >= 0.875 ? 1 : len >= 0.625 ? 0.75 : 0.5;
  const step = Math.PI / 16;
  const a = Math.round(Math.atan2(dz, dx) / step) * step;
  // `|| 0` : pas de zéro négatif (il se comparerait bien, mais autant envoyer et rejouer la même valeur).
  return { x: Math.round(Math.cos(a) * mag * 1000) / 1000 || 0, z: Math.round(Math.sin(a) * mag * 1000) / 1000 || 0 };
}

/**
 * Faut-il envoyer l'intention `want` maintenant ? Seulement si elle diffère de la dernière
 * envoyée ; un arrêt part tout de suite ; sinon au plus un envoi par `minGapMs` (appelée à
 * chaque image, l'intention en attente part donc au créneau suivant).
 */
export function shouldSendIntent(sent: Vec2, want: Vec2, now: number, lastSentAt: number, minGapMs = INTENT_MIN_GAP_MS): boolean {
  if (want.x === sent.x && want.z === sent.z) return false;
  if (want.x === 0 && want.z === 0) return true;
  return now - lastSentAt >= minGapMs;
}

/** Corps en mouvement à contourner, tel qu'affiché ; `r` : distance de contact entre centres. */
export interface Body { x: number; z: number; r: number }
/** Chemin parcouru à pleine vitesse pendant `INTENT_MIN_GAP_MS` : on ralentit à cette distance du contact. */
const STEER_AHEAD = (SPEED * INTENT_MIN_GAP_MS) / 1000;

/**
 * Monstres et autres joueurs : l'intention est déviée le long de ceux qu'elle heurterait. De face on bute, de biais on
 * glisse ; cerné par trois corps, on passe : rien ne doit pouvoir enfermer un joueur. Décidé ici, avant l'envoi : le serveur et la
 * prédiction appliquent la même intention déviée, sans correction à rattraper.
 */
export function steer(pos: Vec2, dx: number, dz: number, bodies: readonly Body[]): Vec2 {
  let x = dx, z = dz, near = 0;
  for (const b of bodies) {
    const bx = b.x - pos.x, bz = b.z - pos.z, dist = Math.hypot(bx, bz) || 1, gap = (dist - b.r) / STEER_AHEAD;
    if (gap > 1) continue;
    near += 1;
    const excess = (x * bx + z * bz) / dist - Math.max(0, gap);
    if (excess > 0) { x -= (bx / dist) * excess; z -= (bz / dist) * excess; }
  }
  return near > 2 && Math.hypot(x, z) < 0.25 ? { x: dx, z: dz } : { x, z };
}

/** Zone verrouillée vue depuis une position de départ (même règle que le serveur, réévaluée à chaque pas). */
export type BlockedFrom = (fromX: number, fromZ: number, x: number, z: number) => boolean;

/** Intègre une direction pendant `ms`, par pas de 50 ms au plus (glissement aux frontières comme le serveur). */
export function integrateMove(pos: Vec2, dx: number, dz: number, ms: number, speed = SPEED, radius = WORLD_RADIUS, blockedFrom?: BlockedFrom): Vec2 {
  let p = pos;
  for (let left = ms; left > 0; left -= MOVE_STEP_MS) {
    const from = p;
    p = applyMove(from, dx, dz, Math.min(left, MOVE_STEP_MS) / 1000, speed, radius, blockedFrom ? (x, z) => blockedFrom(from.x, from.z, x, z) : undefined);
  }
  return p;
}

/** Intention envoyée au serveur : `t0` = instant d'envoi (horloge client, ms). */
export interface IntentEntry { seq: number; dx: number; dz: number; t0: number }

/**
 * Réconciliation v2 : repart de la position autoritaire `serverPos`, pour laquelle le serveur a
 * déjà appliqué l'entrée `ackSeq` pendant `ackMs`, et rejoue le reste de l'historique jusqu'à
 * `now`. Exacte sous latence constante ; la gigue donne une erreur bornée (gigue × vitesse).
 * Rend aussi l'historique élagué : l'entrée accusée et les suivantes (la dernière est toujours
 * gardée : elle est encore tenue).
 */
export function reconcileIntents(
  serverPos: Vec2,
  ackSeq: number,
  ackMs: number,
  history: IntentEntry[],
  now: number,
  speed = SPEED,
  radius = WORLD_RADIUS,
  blockedFrom?: BlockedFrom,
): { pos: Vec2; history: IntentEntry[] } {
  const rest = history.filter((e, i) => e.seq >= ackSeq || i === history.length - 1);
  let pos: Vec2 = { x: serverPos.x, z: serverPos.z };
  for (let i = 0; i < rest.length; i += 1) {
    const e = rest[i];
    const held = (i + 1 < rest.length ? rest[i + 1].t0 : now) - e.t0;
    // Accusée : le serveur en a déjà appliqué `ackMs`. Pas encore accusée : rejouée en entier, mais bornée.
    const ms = e.seq <= ackSeq ? held - ackMs : Math.min(held, MAX_UNACKED_MS);
    pos = integrateMove(pos, e.dx, e.dz, ms, speed, radius, blockedFrom);
  }
  return { pos, history: rest };
}

/** Échantillon du décalage d'horloge : `d` = horloge client − horodatage serveur, observé à `at`. */
export interface ClockSample { at: number; d: number }

/**
 * Décalage d'horloge client − serveur : minimum glissant (~5 s) de `now − ts`, soit le trajet
 * le plus rapide observé (la gigue ne fait que retarder). `samples` est une file tenue triée.
 */
export function clockOffset(samples: ClockSample[], now: number, ts: number, windowMs = CLOCK_WINDOW_MS): number {
  const d = now - ts;
  while (samples.length > 0 && samples[samples.length - 1].d >= d) samples.pop();
  samples.push({ at: now, d });
  while (samples[0].at < now - windowMs) samples.shift();
  return samples[0].d;
}

/** Retard d'affichage des entités distantes, réglé sur la gigue du réseau : `peak` = pire retard récent d'un snapshot. */
export interface RenderDelay { peak: number; delay: number }
/** À chaque snapshot : `lateMs` = son retard sur le trajet le plus rapide. Un pic s'oublie de moitié en 2 s environ. */
export function noteLate(d: RenderDelay, lateMs: number): void { d.peak = Math.max(lateMs, d.peak * 0.97); }
/**
 * À chaque image : un intervalle plus la gigue, entre 120 et 400 ms. Le retard glisse au lieu de sauter — les autres
 * joueurs ralentissent de 20 % au plus le temps de l'absorber — et revient plus lentement encore.
 */
export function glideDelay(d: RenderDelay, dt: number): number {
  const want = clamp(SNAPSHOT_INTERVAL_MS + 20 + d.peak, 120, 400);
  d.delay += clamp(want - d.delay, -60 * dt, 200 * dt);
  return d.delay;
}

/**
 * Ajoute un échantillon horodaté par le serveur. « Maintien » : une entité absente d'un
 * snapshot n'a pas bougé ; si son dernier échantillon date de plus de 1,5 intervalle, on en
 * insère d'abord une copie un intervalle avant le nouveau (sinon elle glisserait lentement
 * depuis son ancienne position).
 */
export function pushSample(buf: Snapshot[], snap: Snapshot, intervalMs = SNAPSHOT_INTERVAL_MS): Snapshot[] {
  const last = buf[buf.length - 1];
  if (last && snap.time - last.time > 1.5 * intervalMs) pushSnapshot(buf, { ...last, time: snap.time - intervalMs });
  return pushSnapshot(buf, snap);
}
