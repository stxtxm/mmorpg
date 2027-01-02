// Lieux-dits, avant-postes, camps et planchers : chaque lieu est taillé avec l'atelier de decor.ts, en un seul mesh.
// Repère d'un lieu : origine = sol au centre, +X à l'ouest (gauche de l'écran), +Z au sud (vers la caméra).
// Ce qui est taillé ici arrête le joueur, arbres de `trees` compris : relancer « npx vitest run tests/solids.test.ts -u ».

import { pathDistance, type Rgb } from './biomes';
import type { Mason, Matter, V3 } from './decor';
import type { SpeciesId } from './flora';
import { CAMPS, DECKS, OUTPOSTS, POIS, WATER_LEVEL, type Camp, type Deck, type PoiKind, type ZoneId } from './geography';
import { SHORTCUTS, type ShortcutEnd, type ShortcutMark } from './shortcuts';
import { IRON, OAK, PLANK, STONE, bale, barrel, bench, cart, crate, fence, lampPost, lantern, wheel } from './village';

/** Hauteur du sol en (dx, dz), relative au centre du lieu. */
type Ground = (dx: number, dz: number) => number;
type Carve = (m: Mason, g: Ground) => void;
interface Decor {
  carve: Carve;
  /** Arbres remarquables plantés dans la flore, taille × `scale`. */
  trees?: ReadonlyArray<{ species: SpeciesId; dx: number; dz: number; scale: number }>;
  /** Partie mobile : mesh à part, centré en (x, y, z) du lieu, qui tourne autour de son axe Z à `speed` rad/s. */
  spin?: { x: number; y: number; z: number; ry: number; speed: number; carve(m: Mason): void };
}
export interface Site extends Decor { id: string; x: number; z: number }

const TAU = Math.PI * 2, RIGHT = Math.PI / 2;
const OLD: Rgb = [0.67, 0.65, 0.6], PALE: Rgb = [0.82, 0.79, 0.72], DARK: Rgb = [0.38, 0.4, 0.46], BLACK: Rgb = [0.05, 0.045, 0.05];
const EARTH: Rgb = [0.34, 0.25, 0.17], MUD: Rgb = [0.25, 0.18, 0.12], BARK: Rgb = [0.4, 0.31, 0.23], THATCH: Rgb = [0.74, 0.6, 0.33], REED: Rgb = [0.66, 0.6, 0.38];
const BONE: Rgb = [0.88, 0.84, 0.72], ROPE: Rgb = [0.72, 0.62, 0.42], WAX: Rgb = [0.93, 0.89, 0.78], GOLD: Rgb = [0.92, 0.7, 0.26], STEEL: Rgb = [0.62, 0.66, 0.72];
const ICE: Rgb = [0.62, 0.82, 0.95], RUNE: Rgb = [0.3, 0.9, 1], PAPER: Rgb = [0.93, 0.89, 0.76], LIME: Rgb = [0.86, 0.8, 0.68];
/** Couleur des tentures par région. */
const CLOTH: Record<ZoneId, Rgb> = {
  lisiere: [0.36, 0.52, 0.24], 'bois-sombres': [0.17, 0.34, 0.33], landes: [0.5, 0.33, 0.56], falaises: [0.82, 0.48, 0.18],
  marais: [0.2, 0.48, 0.46], cretes: [0.3, 0.45, 0.72], ruines: [0.52, 0.15, 0.18],
};

// ── Pièces communes ─────────────────────────────────────────────────────────────────────────────────────────────

/** Taille dans un repère posé au sol en (x, z). */
const on = (m: Mason, g: Ground, x: number, z: number, ry: number, work: () => void, rx = 0, rz = 0, s = 1): void => m.at(x, g(x, z), z, ry, work, rx, rz, s);
/** `n` pièces en cercle ou en arc : la pièce `i` est en (cos a, sin a) × r. */
const ring = (n: number, r: number, piece: (x: number, z: number, a: number, i: number) => void, from = 0, span = TAU): void => {
  for (let i = 0; i < n; i++) { const a = from + (i / n) * span; piece(Math.cos(a) * r, Math.sin(a) * r, a, i); }
};
/** Rotation qui tourne la façade (+Z) vers le centre du lieu. */
const inward = (x: number, z: number): number => Math.atan2(-x, -z);
/** Pièces jointives à travers des points : toile qui pend, voussoirs, lanières. */
const strip = (m: Mason, pts: readonly V3[], w: number, t: number, tint: Rgb, matter: Matter = 'uni'): void => {
  for (let i = 1; i < pts.length; i++) m.beam(pts[i - 1], pts[i], w, t, tint, matter);
};
interface ArchOptions { pointed?: boolean; n?: number; from?: number; to?: number; matter?: Matter }
/** Arc dans le plan XY, naissances à la hauteur `y` ; `from`-`to` (0 à 1) ne garde qu'un morceau d'un arc tombé. */
function arch(m: Mason, span: number, rise: number, x: number, y: number, z: number, depth: number, thick: number, tint: Rgb, o: ArchOptions = {}): void {
  const n = o.n ?? 10, sweep = o.pointed ? Math.PI / 3 : RIGHT;
  const p = (i: number): V3 => {
    const t = (i / n) * 2 - 1, a = (1 - Math.abs(t)) * sweep;
    return [x + Math.sign(t) * (o.pointed ? span * Math.cos(a) - span / 2 : (span / 2) * Math.cos(a)), y + (Math.sin(a) / Math.sin(sweep)) * rise, z];
  };
  for (let i = Math.round((o.from ?? 0) * n); i < Math.round((o.to ?? 1) * n); i++) m.beam(p(i), p(i + 1), depth, thick, tint, o.matter ?? 'moellon');
}
/** Pierre levée, un peu de guingois. */
const menhir = (m: Mason, g: Ground, x: number, z: number, h: number, w: number, tint: Rgb = OLD, ry = m.rnd() * 3): void =>
  on(m, g, x, z, ry, () => m.rock(w, h * 0.62, w * 0.62, 0, h * 0.4, 0, tint, 'enduit', 0.26, 5, 0.42), (m.rnd() - 0.5) * 0.16, (m.rnd() - 0.5) * 0.16);
/** Rocher et son éclat. */
const crag = (m: Mason, x: number, y: number, z: number, r: number, h: number, tint: Rgb = OLD): void => {
  const a = m.rnd() * TAU;
  m.rock(r, h * 0.62, r * 0.85, x, y + h * 0.36, z, tint, 'enduit', 0.36, 4, 0.72);
  m.rock(r * 0.5, h * 0.3, r * 0.44, x + Math.cos(a) * r * 1.1, y + h * 0.1, z + Math.sin(a) * r * 1.1, tint, 'enduit', 0.4, 3, 0.72);
};
/** Pan de mur en ruine de (x0, z0) à (x1, z1), à la crête donnée par `tops` ; 0 = brèche. */
const ruin = (m: Mason, g: Ground, x0: number, z0: number, x1: number, z1: number, tops: readonly number[], t = 0.5, tint: Rgb = OLD, matter: Matter = 'moellon'): void => {
  const n = tops.length, dx = (x1 - x0) / n, dz = (z1 - z0) / n, len = Math.hypot(dx, dz), ry = Math.atan2(-dz, dx);
  tops.forEach((h, i) => {
    if (h > 0) on(m, g, x0 + dx * (i + 0.5), z0 + dz * (i + 0.5), ry, () => { m.box(len + 0.03, h + 0.3, t + (i % 2) * 0.04, 0, -0.3, 0, tint, matter); if (i % 2) m.box(len * 0.45, 0.24, t * 0.9, len * 0.2, h, 0, tint, matter); });
  });
};
/** Colonne ; `whole` : avec son chapiteau, sinon rompue. */
const column = (m: Mason, x: number, y: number, z: number, h: number, r: number, whole = true, tint: Rgb = PALE): void => {
  m.box(r * 2.9, 0.4, r * 2.9, x, y - 0.12, z, tint, 'enduit', 0, 0.92);
  m.tube([[x, y + 0.2, z, r * 1.2], [x, y + 0.45, z, r], [x, y + h, z, r * 0.88]], tint, 'enduit', 9);
  if (whole) m.box(r * 2.1, 0.34, r * 2.1, x, y + h - 0.05, z, tint, 'enduit', 0, 1.35); else m.rock(r * 0.9, 0.3, r * 0.86, x, y + h, z, tint, 'enduit', 0.5, 3, 0.7);
};
/** Statue drapée, haute de `h`, mains jointes. */
const figure = (m: Mason, x: number, y: number, z: number, ry: number, h: number, tint: Rgb = PALE): void => m.at(x, y, z, ry, () => {
  const s = h / 1.9;
  m.tube([[0, 0, 0, 0.38 * s], [0, 0.5 * s, 0, 0.28 * s], [0, 1.05 * s, 0, 0.22 * s], [0, 1.36 * s, 0, 0.29 * s], [0, 1.56 * s, 0, 0.1 * s]], tint, 'enduit', 8);
  for (const e of [-1, 1]) m.tube([[e * 0.26 * s, 1.4 * s, 0, 0.09 * s], [e * 0.31 * s, 1.08 * s, 0.1 * s, 0.09 * s], [e * 0.03 * s, 1.14 * s, 0.3 * s, 0.06 * s]], tint, 'enduit', 5);
  m.rock(0.15 * s, 0.19 * s, 0.16 * s, 0, 1.72 * s, 0.02 * s, tint, 'enduit', 0.06, 4, 0.9);
});
const torch = (m: Mason, x: number, y: number, z: number, h = 1.8, cold = false): void => {
  m.beam([x, y - 0.2, z], [x + 0.05, y + h, z], 0.1, 0.1, OAK);
  m.cyl(0.22, 0.06, 0.15, x + 0.05, y + h - 0.06, z, IRON, 'uni', 6);
  m.flame(x + 0.05, y + h + 0.08, z, 0.6, cold); m.lamp(x + 0.05, y + h + 0.35, z, 1.5, cold ? 0 : 3.6, cold);
};
/** Vasque de fer sur pied ; `cold` : flamme bleue des morts. */
const brazier = (m: Mason, x: number, y: number, z: number, h = 1, cold = false): void => {
  for (let i = 0; i < 3; i++) m.beam([x + Math.cos(i * 2.1) * 0.36, y, z + Math.sin(i * 2.1) * 0.36], [x, y + h, z], 0.06, 0.06, IRON, 'uni');
  m.tube([[x, y + h - 0.12, z, 0.14], [x, y + h + 0.16, z, 0.38], [x, y + h + 0.2, z, 0.3]], IRON, 'uni', 8);
  m.flame(x, y + h + 0.1, z, 0.95, cold); m.lamp(x, y + h + 0.5, z, 1.9, cold ? 0 : 4.4, cold);
};
/** Feu follet au ras du sol. */
const wisp = (m: Mason, x: number, y: number, z: number, s = 0.5): void => { m.flame(x, y, z, s, true); m.lamp(x, y + 0.3 * s, z, 2.6 * s, 0, true); };
const candle = (m: Mason, x: number, y: number, z: number, h = 0.2): void => {
  m.cyl(h, 0.055, 0.05, x, y, z, WAX, 'uni', 5);
  m.tube([[x, y + h, z, 0.028], [x, y + h + 0.06, z, 0.036], [x, y + h + 0.16, z, 0.004]], [1, 0.72, 0.3], 'feu', 4);
  m.lamp(x, y + h + 0.1, z, 0.42, 0);
};
/** Étendard sur hampe : toile à deux pointes, écusson doré. */
const banner = (m: Mason, x: number, y: number, z: number, ry: number, tint: Rgb, h = 3.4): void => m.at(x, y, z, ry, () => {
  m.box(0.12, h + 0.2, 0.12, 0, -0.2, 0, OAK, 'bois', 0, 0.7); m.rock(0.09, 0.15, 0.09, 0, h + 0.1, 0, GOLD, 'uni', 0.1, 2);
  m.beam([-0.12, h - 0.28, 0], [1, h - 0.28, 0], 0.07, 0.07, OAK);
  strip(m, [[0.52, h - 0.32, 0], [0.52, h - 0.95, 0.07], [0.52, h - 1.65, -0.02]], 0.82, 0.03, tint);
  for (const s of [-1, 1]) m.beam([0.52 + s * 0.21, h - 1.64, -0.02], [0.52 + s * 0.27, h - 2.05, 0.05], 0.36, 0.03, tint, 'uni');
  m.at(0.52, h - 1.12, 0.045, 0, () => m.box(0.27, 0.27, 0.07, 0, -0.13, 0, GOLD), 0, Math.PI / 4);
});
/** Tente à deux pans creusés, ouverte vers +Z, une couche dessous. */
const tent = (m: Mason, x: number, y: number, z: number, ry: number, tint: Rgb, w = 2.7, d = 2.9, h = 2): void => m.at(x, y, z, ry, () => {
  for (const s of [-1, 1]) {
    strip(m, [[s * (w / 2 + 0.2), 0, 0], [s * w * 0.26, h * 0.46, 0], [0, h, 0]], d, 0.05, tint);
    m.beam([s * 0.6, 0, d / 2 + 0.04], [-s * 0.12, h + 0.32, d / 2 + 0.04], 0.08, 0.08, OAK);
    m.tube([[s * w * 0.27, h * 0.45, d / 2, 0.014], [s * w * 0.8, 0, d / 2 + 0.6, 0.014]], ROPE, 'uni', 3);
  }
  m.gable(w * 0.98, h * 0.97, 0.04, 0, 0, -d / 2 + 0.08, [tint[0] * 0.62, tint[1] * 0.62, tint[2] * 0.62], 'uni');
  m.beam([0, h + 0.03, -d / 2 - 0.12], [0, h + 0.03, d / 2 + 0.14], 0.07, 0.07, OAK);
  m.rock(0.5, 0.17, 1, 0.1, 0.12, -0.1, [0.56, 0.42, 0.28], 'enduit', 0.2, 3, 0.6);
});
/** Petit toit à deux pans (faîte selon X), bien plus léger que `Mason.roof` : abris, chapelles, cabanes. */
const lid = (m: Mason, w: number, d: number, y: number, h: number, tint: Rgb, matter: Matter = 'chaume', over = 0.35): void => {
  for (const s of [-1, 1]) strip(m, [[0, y - over * 0.5, s * (d / 2 + over)], [0, y + h * 0.42, s * d * 0.27], [0, y + h, 0]], w + over * 2, 0.16, tint, matter);
  m.beam([-w / 2 - over - 0.05, y + h + 0.05, 0], [w / 2 + over + 0.05, y + h + 0.05, 0], 0.3, 0.16, [tint[0] * 0.72, tint[1] * 0.68, tint[2] * 0.6], matter);
};
const log = (m: Mason, x: number, y: number, z: number, ry: number, len: number, r: number, tint: Rgb = BARK): void => m.at(x, y + r * 0.8, z, ry, () => {
  m.tube([[-len / 2, 0, 0, r], [len / 2, 0, 0, r * 0.88]], tint, 'bois', 7);
  for (const e of [-1, 1]) m.tube([[(e * len) / 2, 0, 0, e > 0 ? r * 0.88 : r], [e * (len / 2 + 0.01), 0, 0, 0.01]], [0.8, 0.62, 0.4], 'enduit', 7);
});
const bone = (m: Mason, a: V3, b: V3, r = 0.06): void => {
  const p = (t: number, k: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, r * k] as const;
  m.tube([p(0, 0.8), p(0.08, 1.6), p(0.22, 1), p(0.78, 1), p(0.92, 1.6), p(1, 0.8)], BONE, 'uni', 5);
};
type Horn = ReadonlyArray<readonly [number, number, number, number]>;
const TUSK: Horn = [[0.1, 0.08, 0.46, 0.045], [0.22, 0.14, 0.54, 0.035], [0.24, 0.34, 0.5, 0.006]], HORN: Horn = [[0.15, 0.3, -0.05, 0.06], [0.42, 0.44, -0.1, 0.05], [0.52, 0.78, 0, 0.008]];
/** Crâne de bête, museau vers +Z ; `horn` : défenses ou cornes. */
const skull = (m: Mason, x: number, y: number, z: number, ry: number, s = 1, horn?: Horn): void => m.at(x, y, z, ry, () => {
  m.rock(0.24 * s, 0.2 * s, 0.26 * s, 0, 0.2 * s, 0, BONE, 'enduit', 0.12, 3, 0.8);
  m.box(0.25 * s, 0.17 * s, 0.36 * s, 0, 0.04 * s, 0.33 * s, BONE, 'enduit', 0, 0.72);
  for (const e of [-1, 1]) {
    m.rock(0.07 * s, 0.08 * s, 0.06 * s, e * 0.12 * s, 0.22 * s, 0.2 * s, BLACK, 'uni', 0, 2);
    if (horn) m.tube(horn.map(([a, b, c, r]) => [e * a * s, b * s, c * s, r * s] as const), BONE, 'uni', 4);
  }
});
/** Crâne fiché sur un pieu, tourné vers +Z. */
const totem = (m: Mason, x: number, y: number, z: number, ry: number, h: number, horn?: Horn): void => m.at(x, y, z, ry, () => {
  m.box(0.15, h + 0.3, 0.15, 0, -0.3, 0, BARK, 'bois', 0.4, 0.6); skull(m, 0, h - 0.08, 0.05, 0, 1.1, horn);
  m.tube([[0.1, h - 0.1, 0.08, 0.02], [0.16, h - 0.75, 0.1, 0.02]], [0.62, 0.2, 0.16], 'uni', 3);
});
/** Carcasse blanchie : échine, côtes, crâne. */
const carcass = (m: Mason, s = 1): void => {
  m.tube([[-1 * s, 0.34 * s, 0, 0.03], [-0.3 * s, 0.62 * s, 0, 0.07 * s], [0.6 * s, 0.56 * s, 0, 0.07 * s], [1.15 * s, 0.24 * s, 0.1, 0.04]], BONE, 'uni', 5);
  for (let i = 0; i < 4; i++) for (const e of [-1, 1]) m.tube([[(i * 0.28 - 0.4) * s, 0.6 * s, 0, 0.04 * s], [(i * 0.28 - 0.4) * s, 0.46 * s, e * 0.42 * s, 0.035 * s], [(i * 0.28 - 0.36) * s, -0.02, e * 0.34 * s, 0.015]], BONE, 'uni', 3);
  skull(m, 1.45 * s, 0, 0.25, 1.9, s * 0.9);
};
const antlers = (m: Mason, x: number, y: number, z: number, ry: number, s = 1): void => m.at(x, y, z, ry, () => {
  for (const e of [-1, 1]) {
    m.tube([[e * 0.06 * s, 0, 0, 0.05 * s], [e * 0.4 * s, 0.42 * s, -0.1, 0.045 * s], [e * 0.5 * s, 0.95 * s, 0, 0.03 * s], [e * 0.34 * s, 1.35 * s, 0.14, 0.006]], BONE, 'uni', 4);
    for (const [a, b] of [[0.42, 0.35], [0.5, 0.72], [0.47, 1.02]]) m.tube([[e * a * s, b * s, -0.02, 0.03 * s], [e * (a + 0.28) * s, (b + 0.3) * s, 0.2 * s, 0.005]], BONE, 'uni', 3);
  }
});
/** Nid de branches, œufs au fond. */
const nest = (m: Mason, x: number, y: number, z: number, r: number, eggs = 3): void => {
  m.tube([[x, y, z, r * 0.5], [x, y + 0.22 * r, z, r], [x, y + 0.34 * r, z, r * 0.82], [x, y + 0.16 * r, z, 0.05]], [0.5, 0.4, 0.27], 'chaume', 10);
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4, b = a + 0.8 + m.rnd() * 0.6, q = r * (0.86 + m.rnd() * 0.3), h = y + (0.12 + (i % 4) * 0.08) * r;
    m.tube([[x + Math.cos(a) * q, h, z + Math.sin(a) * q, 0.045], [x + Math.cos(b) * q * 1.08, h + (m.rnd() - 0.2) * 0.3 * r, z + Math.sin(b) * q * 1.08, 0.025]], BARK, 'bois', 3);
  }
  for (let e = 0; e < eggs; e++) m.rock(0.17, 0.23, 0.17, x + Math.cos(e * 2.1) * r * 0.3, y + 0.28 * r, z + Math.sin(e * 2.1) * r * 0.3, [0.86, 0.87, 0.82], 'enduit', 0.06, 2, 0.8);
};
/** Stèle (0 arrondie, 1 à pans, 2 croix), façade vers +Z. */
const stele = (m: Mason, kind: number, tint: Rgb = OLD): void => {
  m.box(1, 0.2, 0.42, 0, -0.1, 0, tint, 'enduit');
  if (kind === 2) { m.box(0.22, 1.35, 0.19, 0, 0, 0, tint, 'enduit'); m.box(0.82, 0.21, 0.17, 0, 0.8, 0, tint, 'enduit'); return; }
  m.box(0.72, 0.9, 0.19, 0, 0, 0, tint, 'enduit');
  if (kind === 1) m.box(0.72, 0.28, 0.19, 0, 0.9, 0, tint, 'enduit', 0, 0.45); else m.at(0, 0.9, -0.09, 0, () => m.cyl(0.18, 0.36, 0.36, 0, 0, 0, tint, 'enduit', 10), RIGHT);
};
/** Fosse ouverte de l'intérieur, au sud de sa stèle : trou noir, terre rejetée, couvercle brisé. */
const pit = (m: Mason): void => {
  m.box(1.15, 0.1, 2.1, 0, -0.02, 1.45, BLACK);
  for (const s of [-1, 1]) m.beam([s * 0.6, 0.06, 0.4], [s * 0.6, 0.06, 2.5], 0.12, 0.1, [0.3, 0.2, 0.13]);
  for (const [x, z, r] of [[-0.95, 0.8, 0.36], [-1.05, 1.6, 0.46], [-0.85, 2.4, 0.34], [0.2, 2.85, 0.4]]) m.rock(r, r * 0.6, r * 1.2, x, 0.06, z, [0.42, 0.29, 0.19], 'enduit', 0.5, 3);
  m.at(1, 0.12, 1.3, 0.35, () => m.box(0.95, 0.09, 1.7, 0, 0, 0, [0.46, 0.31, 0.2], 'bois'), 0.05, -0.42);
};
/** Outil ou arme planté : manche de `len`, fer au bout. */
const tool = (m: Mason, x: number, y: number, z: number, ry: number, lean: number, len: number, head: 'hache' | 'pioche' | 'lance' | 'pelle'): void => m.at(x, y, z, ry, () => {
  m.box(0.06, len, 0.06, 0, 0, 0, PLANK, 'bois');
  if (head === 'hache') m.box(0.34, 0.24, 0.06, 0.14, len - 0.26, 0, STEEL, 'uni', 0, 0.8);
  else if (head === 'pioche') strip(m, [[-0.38, len - 0.2, 0], [0, len - 0.04, 0], [0.38, len - 0.2, 0]], 0.07, 0.08, STEEL);
  else if (head === 'lance') m.cyl(0.36, 0.07, 0.005, 0, len, 0, STEEL, 'uni', 4);
  else m.box(0.24, 0.32, 0.04, 0, len - 0.04, 0, STEEL);
}, lean);
const sack = (m: Mason, x: number, y: number, z: number, s = 1): void => { m.rock(0.3 * s, 0.38 * s, 0.25 * s, x, y + 0.3 * s, z, [0.78, 0.68, 0.48], 'enduit', 0.14, 3, 0.7); m.cyl(0.12 * s, 0.05 * s, 0.11 * s, x, y + 0.62 * s, z, [0.7, 0.58, 0.38], 'uni', 5); };
/** Marmite pendue à son trépied, sur le feu. */
const cauldron = (m: Mason, x: number, y: number, z: number): void => m.at(x, y, z, 0.4, () => {
  m.fire(0, 0, 0, 0.8);
  for (let i = 0; i < 3; i++) m.beam([Math.cos(i * 2.1) * 0.8, 0, Math.sin(i * 2.1) * 0.8], [0, 1.85, 0], 0.07, 0.07, OAK);
  m.tube([[0, 1.75, 0, 0.018], [0, 1.1, 0, 0.018]], IRON, 'uni', 3); m.tube([[0, 0.66, 0, 0.14], [0, 0.8, 0, 0.33], [0, 1.08, 0, 0.27], [0, 1.1, 0, 0.33]], IRON, 'uni', 8);
});
const table = (m: Mason, x: number, y: number, z: number, ry: number, w: number, d: number, top: () => void): void => m.at(x, y, z, ry, () => {
  m.box(w, 0.09, d, 0, 0.72, 0, PLANK, 'bois');
  for (const a of [-1, 1]) for (const b of [-1, 1]) m.box(0.1, 0.74, 0.1, a * (w / 2 - 0.12), 0, b * (d / 2 - 0.1), OAK, 'bois');
  m.at(0, 0.81, 0, 0, top);
});
const book = (m: Mason, x: number, y: number, z: number, ry: number, tint: Rgb, open = false): void => { if (open) { m.box(0.52, 0.05, 0.36, x, y, z, tint, 'uni', ry); m.box(0.47, 0.03, 0.31, x, y + 0.05, z, PAPER, 'uni', ry); } else m.box(0.3, 0.09, 0.4, x, y, z, tint, 'uni', ry); };
/** Cristal de glace ou de roche, qui luit la nuit si `glow`. */
const shard = (m: Mason, x: number, y: number, z: number, h: number, tint: Rgb = ICE, glow = false): void =>
  m.at(x, y, z, m.rnd() * 6, () => m.rock(h * 0.17, h * 0.62, h * 0.15, 0, h * 0.42, 0, tint, glow ? 'vitre' : 'enduit', 0.3, 3, 0.45), (m.rnd() - 0.5) * 0.7, (m.rnd() - 0.5) * 0.7);
/** Filet tendu entre deux points hauts. */
const net = (m: Mason, a: V3, b: V3, drop: number, tint: Rgb = [0.55, 0.52, 0.4]): void => {
  const at = (t: number, k: number): readonly [number, number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * 0.25 - k * drop, a[2] + (b[2] - a[2]) * t, 0.014];
  for (let i = 0; i <= 9; i++) m.tube([at(i / 9, 0), at(i / 9, 1)], tint, 'uni', 3);
  for (let k = 0; k <= 4; k++) m.tube([at(0, k / 4), at(0.33, k / 4), at(0.67, k / 4), at(1, k / 4)], tint, 'uni', 3);
};
/** Poissons mis à sécher sous une perche. */
const fishes = (m: Mason, n: number, x0: number, x1: number, y: number, z: number): void => {
  for (let i = 0; i < n; i++) { const x = x0 + ((x1 - x0) * (i + 0.5)) / n; m.rock(0.05, 0.24, 0.1, x, y - 0.3, z, i % 3 ? [0.66, 0.6, 0.5] : [0.7, 0.45, 0.3], 'uni', 0.1, 2); m.face([x, y - 0.68, z - 0.09], [x, y - 0.68, z + 0.09], [x, y - 0.5, z + 0.02], [x, y - 0.5, z - 0.02], [0.55, 0.48, 0.4], 'uni'); }
};
/** Nasse d'osier. */
const creel = (m: Mason, x: number, y: number, z: number, ry: number): void => m.at(x, y + 0.27, z, ry, () => {
  m.tube([[-0.55, 0, 0, 0.27], [0.2, 0, 0, 0.27], [0.5, 0, 0, 0.12]], [0.6, 0.45, 0.28], 'chaume', 8);
  for (const e of [-0.52, -0.1, 0.24]) m.tube([[e - 0.03, 0, 0, 0.29], [e + 0.03, 0, 0, 0.29]], OAK, 'uni', 8);
});
interface HullOptions { skip?: number; from?: number; to?: number; ribs?: boolean }
/** Coque à clins, étrave vers +Z ; `skip` : part de virures arrachées, `from`-`to` : tronçon gardé, `ribs` : membrures. */
function hull(m: Mason, len: number, w: number, h: number, tint: Rgb, o: HullOptions = {}): void {
  const n = 10, rows = 4, a = Math.round((o.from ?? 0) * n), b = Math.round((o.to ?? 1) * n);
  const p = (i: number, k: number, e: number, out = 0): V3 => {
    const u = (i / n) * 2 - 1, q = (k / rows) * RIGHT, fine = 1 - Math.abs(u) ** (u > 0 ? 2.4 : 5);
    return [e * ((w / 2) * Math.max(0.03, fine) * Math.sin(q) ** 0.8 + out), h * (1 - Math.cos(q)) * (1 + 0.32 * u * u) + (u > 0 ? 0.12 * h * u ** 3 : 0), (u * len) / 2 + (u > 0 ? u * u * (k / rows) * len * 0.07 : 0)];
  };
  for (const e of [-1, 1]) {
    for (let i = a; i < b; i++) for (let k = 0; k < rows; k++) if (m.rnd() >= (o.skip ?? 0)) m.face(p(i, k, e, k * 0.02), p(i + 1, k, e, k * 0.02), p(i + 1, k + 1, e), p(i, k + 1, e), tint, 'bois', 0.86 + m.rnd() * 0.24);
    const edge: Array<readonly [number, number, number, number]> = [];
    for (let i = a; i <= b; i++) { const q = p(i, rows, e); edge.push([q[0], q[1], q[2], h * 0.03 + 0.025]); }
    m.tube(edge, [tint[0] * 0.7, tint[1] * 0.68, tint[2] * 0.66], 'uni', 4);
    if (o.ribs) for (let i = a; i <= b; i++) m.tube([0, 1, 2, 3, 4].map((k) => { const q = p(i, k, e, -0.07); return [q[0], q[1] * (k === 4 ? 1.08 : 1) + 0.05, q[2], 0.1] as const; }), [tint[0] * 0.72, tint[1] * 0.7, tint[2] * 0.68], 'bois', 4);
  }
  const keel: Array<readonly [number, number, number, number]> = [];
  for (let i = a; i <= b; i++) { const q = p(i, 0, 1); keel.push([0, q[1], q[2], h * 0.05 + 0.03]); }
  m.tube(keel, tint, 'bois', 4);
}
/** Barque de pêche, avirons à bord. */
const boat = (m: Mason, x: number, y: number, z: number, ry: number, tint: Rgb = [0.5, 0.38, 0.27], rx = 0, rz = 0): void => m.at(x, y, z, ry, () => {
  hull(m, 3.6, 1.35, 0.55, tint);
  for (const s of [-0.7, 0.5]) m.box(1.1, 0.06, 0.28, 0, 0.36, s, PLANK, 'bois');
  for (const e of [-1, 1]) { m.beam([e * 0.3, 0.45, -1.2], [e * 0.45, 0.62, 1.3], 0.05, 0.05, PLANK); m.beam([e * 0.45, 0.62, 1.3], [e * 0.48, 0.66, 1.7], 0.16, 0.03, PLANK); }
}, rx, rz);
/** Pieu planté, un peu penché. */
const stake = (m: Mason, x: number, y: number, z: number, h: number, w = 0.17, tint: Rgb = BARK): void => m.at(x, y - 0.4, z, m.rnd() * 3, () => m.box(w, h + 0.4, w, 0, 0, 0, tint, 'bois', 0, 0.55), (m.rnd() - 0.5) * 0.22, (m.rnd() - 0.5) * 0.22);
/** Lanterne au bout d'une corde. */
const hang = (m: Mason, [x, y, z]: V3, drop: number, pool = 2.8): void => { m.tube([[x, y, z, 0.026], [x, y - drop, z, 0.026]], ROPE, 'uni', 3); lantern(m, x, y - drop - 0.36, z, 1.25, pool); };
/** Fanions de couleur sur une corde. */
const pennants = (m: Mason, a: V3, b: V3, tints: readonly Rgb[], n = 8, sag = 0.5): void => {
  const p = (t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * sag, a[2] + (b[2] - a[2]) * t];
  m.tube([0, 0.25, 0.5, 0.75, 1].map((t) => [...p(t), 0.014] as const), ROPE, 'uni', 3);
  for (let i = 0; i < n; i++) { const q = p((i + 0.5) / n), r = p((i + 0.9) / n); m.face(q, r, [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2 - 0.42, (q[2] + r[2]) / 2], [(q[0] * 3 + r[0]) / 4, (q[1] * 3 + r[1]) / 4 - 0.24, (q[2] * 3 + r[2]) / 4], tints[i % tints.length], 'uni'); }
};
/** Gerbe de fleurs déposée. */
const posy = (m: Mason, x: number, y: number, z: number, tints: readonly Rgb[]): void => {
  for (let i = 0; i < 6; i++) { const a = i * 1.05, r = 0.12 + (i % 2) * 0.05; m.tube([[x, y, z - 0.2, 0.012], [x + Math.cos(a) * r, y + 0.22, z + Math.sin(a) * r, 0.012]], [0.34, 0.5, 0.22], 'uni', 3); m.rock(0.075, 0.06, 0.075, x + Math.cos(a) * r, y + 0.25, z + Math.sin(a) * r, tints[i % tints.length], 'uni', 0.3, 2); }
};
const BLOOMS: readonly Rgb[] = [[0.95, 0.35, 0.35], [0.98, 0.86, 0.4], [0.92, 0.9, 0.96], [0.68, 0.5, 0.86]];

// ── Planchers : ponts et pontons, au millimètre de `deckHeight` (biomes.ts) ─────────────────────────────────────────

/** Pilotis enfoncés sous le plancher, de part et d'autre. */
const piles = (m: Mason, d: Deck, zs: readonly number[], up: number): void => {
  for (const z of zs) for (const e of [-1, 1]) m.cyl(2.6 + up, 0.13, 0.11, e * (d.width / 2 + 0.02), d.top - 2.6, z, BARK, 'bois', 6);
};
const DECK_WORK: readonly Carve[] = [
  // Pont des Saules : trois arches de pierre sous un dos d'âne
  (m) => {
    const d = DECKS[0], half = d.len / 2, top = (z: number): number => d.top - d.rise * (z / half) ** 2, n = 12, out = d.width / 2;
    const at = (i: number): number => -half + (i / n) * d.len;
    m.covered(0.6, () => {
      for (let i = 0; i < n; i++) {
        const a = at(i), b = at(i + 1);
        m.covered(0.1, () => m.beam([0, top(a) - 0.11, a], [0, top(b) - 0.11, b], d.width, 0.22, [0.5, 0.48, 0.44], 'moellon'));
        for (const e of [-1, 1]) {
          if (m.rnd() < 0.7) { const w = 0.24 + m.rnd() * 0.4; m.beam([e * (out - w / 2), top(a) - 0.1, a], [e * (out - w / 2), top(b) - 0.1, b], w, 0.22, OLD, 'moellon'); } // mousse là où l'on ne marche pas
          m.beam([e * (out + 0.12), top(a) + 0.24, a], [e * (out + 0.12), top(b) + 0.24, b], 0.34, 0.66, OLD, 'moellon');
          m.beam([e * (out + 0.12), top(a) + 0.62, a], [e * (out + 0.12), top(b) + 0.62, b], 0.46, 0.13, PALE, 'enduit');
        }
      }
      for (const [z, w, rise] of [[0, 3, 0.66], [-3.15, 2.2, 0.42], [3.15, 2.2, 0.42]]) {
        for (let i = 0; i < 6; i++) { // tympan : la maçonnerie entre l'arc et le tablier
          const u = z - w / 2 + ((i + 0.5) / 6) * w, y = -0.62 + rise * Math.sqrt(1 - ((u - z) / (w / 2)) ** 2);
          m.box(d.width + 0.2, top(u) - 0.1 - y, w / 6 + 0.01, 0, y, u, OLD, 'moellon');
        }
        for (const e of [-1, 1]) m.at(e * (out + 0.14), 0, z, RIGHT, () => arch(m, w, rise, 0, -0.62, 0, 0.12, 0.24, PALE, { n: 8, matter: 'enduit' }));
      }
      for (const z of [-1.78, 1.78]) { m.box(d.width + 0.2, top(z) + 1.7, 0.56, 0, -1.8, z, OLD, 'moellon'); for (const e of [-1, 1]) m.box(0.62, 1.55, 0.62, e * (out + 0.1), -1.8, z, OLD, 'moellon', Math.PI / 4, 0.86); }
      for (const z of [-4.9, 4.9]) m.box(d.width + 0.3, 1.95, 1.3, 0, -1.8, z, OLD, 'moellon');
      for (const z of [-half, half]) for (const e of [-1, 1]) { m.box(0.62, 1.4, 0.62, e * (out + 0.12), -0.3, z, OLD, 'moellon', 0, 0.94); m.box(0.78, 0.16, 0.78, e * (out + 0.12), 1.08, z, PALE, 'enduit'); m.box(0.6, 0.26, 0.6, e * (out + 0.12), 1.24, z, PALE, 'enduit', 0, 0.1); }
    });
    // La sébile aux pièces, sur le parapet du milieu
    m.cyl(0.14, 0.13, 0.2, -out - 0.12, top(0) + 0.68, 0.2, DARK, 'enduit', 8);
    for (let i = 0; i < 6; i++) m.cyl(0.025, 0.055, 0.055, -out - 0.12 + Math.cos(i * 2) * 0.08, top(0) + 0.8 + i * 0.01, 0.2 + Math.sin(i * 2) * 0.08, GOLD, 'uni', 6);
    for (const e of [-1, 1]) lantern(m, e * (out + 0.12), 1.5, e * half, 1.2, 3.4);
  },
  // Pont de bois de la passeuse
  (m) => {
    const d = DECKS[1], half = d.len / 2, top = (z: number): number => d.top - d.rise * (z / half) ** 2, n = 24;
    for (let i = 0; i < n; i++) { const z = -half + ((i + 0.5) / n) * d.len; m.at(0, top(z) - 0.1, z, (m.rnd() - 0.5) * 0.05, () => m.box(d.width + m.rnd() * 0.16, 0.1, (d.len / n) * 0.9, 0, 0, 0, i % 5 ? PLANK : [0.5, 0.4, 0.3], 'bois'), Math.atan((2 * d.rise * z) / half ** 2)); }
    piles(m, d, [-4.4, -2.2, 0, 2.2, 4.4], 1.05);
    for (const e of [-1, 1]) {
      const rail = (y: number): V3[] => [-4.4, -2.2, 0, 2.2, 4.4].map((z) => [e * (d.width / 2 + 0.02), top(z) + y, z] as const);
      strip(m, rail(-0.24), 0.2, 0.22, OAK, 'bois'); strip(m, rail(0.86), 0.1, 0.09, PLANK, 'bois'); strip(m, rail(0.45), 0.06, 0.08, PLANK, 'bois');
    }
    m.beam([-1.22, 1.2, 4.4], [-1.22, 2.3, 4.4], 0.11, 0.11, OAK); m.beam([-1.22, 2.25, 4.4], [-0.75, 2.25, 4.4], 0.07, 0.07, OAK); lantern(m, -0.78, 1.85, 4.4, 1.1, 3.4);
  },
  // Ponton de la passeuse, sa barque amarrée
  (m) => {
    const d = DECKS[2];
    for (let i = 0; i < 15; i++) m.box(d.width + m.rnd() * 0.14, 0.09, 0.36, 0, d.top - 0.09, -2.8 + i * 0.4, i % 4 ? PLANK : [0.5, 0.4, 0.3], 'bois', (m.rnd() - 0.5) * 0.05);
    piles(m, d, [-2.6, 0, 2.7], 0.5);
    for (const e of [-1, 1]) m.box(0.12, 0.16, 6, e * 0.6, d.top - 0.26, 0, OAK, 'bois');
    boat(m, 0.5, WATER_LEVEL - 0.14, 4.15, RIGHT + 0.12, [0.24, 0.44, 0.42]);
    m.tube([[0.77, 0.5, 2.7, 0.03], [1.3, 0.12, 3.4, 0.03], [1.9, 0.25, 3.9, 0.03]], ROPE, 'uni', 4);
    stake(m, -0.77, 0.1, 2.7, 2.1, 0.15); m.beam([-0.8, 2.0, 2.7], [-0.35, 2.05, 2.7], 0.07, 0.07, OAK); lantern(m, -0.4, 1.66, 2.7, 1.1, 3.4);
    creel(m, 0.35, d.top, -1.6, 0.5);
  },
  // Ponton des Adieux : au bout, face au large, les fleurs
  (m) => {
    const d = DECKS[3];
    for (let i = 0; i < 34; i++) if (i !== 9 && i !== 23) m.box(d.width + m.rnd() * 0.18, 0.1, 0.42, 0, d.top - 0.1, -7.77 + i * 0.47, [0.56 + m.rnd() * 0.06, 0.48, 0.39], 'bois', (m.rnd() - 0.5) * 0.06);
    for (const e of [-1, 1]) m.box(0.16, 0.2, 16, e * 0.75, d.top - 0.3, 0, OAK, 'bois');
    piles(m, d, [-6.6, -3.4, -0.2, 3, 6.4], 0.75); piles(m, d, [7.8], 1.7);
    for (const e of [-1, 1]) for (const [a, b] of [[-6.6, -3.4], [-3.4, -0.2], [-0.2, 3], [3, 6.4]]) if (e < 0 || a !== 3) m.tube([[e * 1.02, 0.98, a, 0.03], [e * 1.02, 0.74, (a + b) / 2, 0.03], [e * 1.02, 0.98, b, 0.03]], ROPE, 'uni', 4);
    m.beam([-1.02, 1.95, 7.8], [1.02, 1.95, 7.8], 0.12, 0.12, OAK); lantern(m, 0, 1.52, 7.8, 1.3, 4);
    posy(m, -0.45, d.top, 7.4, BLOOMS); posy(m, 0.1, d.top, 7.5, [[0.95, 0.94, 0.9], [0.62, 0.72, 0.95]]); posy(m, 0.6, d.top, 7.2, [[0.6, 0.42, 0.34], [0.5, 0.4, 0.3]]);
    for (const [x, z, h] of [[-0.75, 7.62, 0.2], [0.35, 7.62, 0.28], [0.8, 7.55, 0.16]]) candle(m, x, d.top, z, h);
    m.at(0.55, d.top, 5.6, 0.5, () => { m.box(0.5, 0.3, 0.32, 0, 0, 0, [0.46, 0.3, 0.2], 'bois'); m.box(0.12, 0.05, 0.36, 0, 0.28, 0, IRON); }); // une valise oubliée
  },
];

// ── Lieux-dits ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Poteau indicateur : `signs` = direction (dx, dz) et couleur de chaque planche. */
const signpost = (m: Mason, x: number, y: number, z: number, h: number, signs: ReadonlyArray<readonly [number, number, Rgb]>): void => {
  m.box(0.2, h + 0.3, 0.2, x, y - 0.3, z, OAK, 'bois', 0.3, 0.8); m.box(0.32, 0.16, 0.32, x, y + h, z, OAK, 'bois', 0.3, 0.2);
  signs.forEach(([dx, dz, tint], i) => m.at(x, y + h - 0.55 - i * 0.44, z, Math.atan2(dx, dz), () => {
    m.box(0.09, 0.32, 1.35, 0, 0, 0.62, PLANK, 'bois'); m.at(0, 0.16, 1.3, 0, () => m.box(0.085, 0.226, 0.226, 0, -0.113, 0, PLANK, 'bois'), Math.PI / 4);
    m.box(0.12, 0.12, 0.12, 0, 0.1, 1.16, tint);
  }));
};

/** Pilier gothique : faisceau de colonnettes, chapiteau à 6 m. */
const pier = (m: Mason, x: number, z: number, h: number): void => {
  m.box(1.55, 0.55, 1.55, x, -0.1, z, OLD, 'moellon', 0, 0.9);
  m.tube([[x, 0.3, z, 0.6], [x, 0.6, z, 0.5], [x, h, z, 0.46]], OLD, 'moellon', 8);
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) m.tube([[x + a * 0.5, 0.3, z + b * 0.5, 0.16], [x + a * 0.47, h, z + b * 0.47, 0.14]], PALE, 'enduit', 5);
  if (h > 6) m.box(1.12, 0.36, 1.12, x, 6, z, PALE, 'enduit', 0, 1.3);
  m.rock(0.6, h > 6 ? 0.2 : 0.55, 0.56, x, h, z, OLD, 'enduit', 0.4, 3, 0.7);
};
const GLASS: readonly Rgb[] = [[0.2, 0.42, 0.95], [0.85, 0.2, 0.22], [0.98, 0.72, 0.25], [0.24, 0.66, 0.5], [0.55, 0.3, 0.8]];
/** Travée de mur percée d'une haute fenêtre brisée ; il reste `kept` (0 à 1) de ses vitraux. */
const bay = (m: Mason, x: number, z: number, ry: number, w: number, tops: readonly [number, number], kept: number, whole = true): void => m.at(x, 0, z, ry, () => {
  const o = w * 0.5, side = (w - o) / 2;
  m.box(w + 0.05, 2, 0.8, 0, -0.3, 0, OLD, 'moellon');
  [-1, 1].forEach((s, i) => { m.box(side + 0.02, tops[i] - 1.7, 0.78, s * (o / 2 + side / 2), 1.7, 0, OLD, 'moellon'); m.box(side * 0.6, 0.35, 0.7, s * (o / 2 + side * 0.6), tops[i], 0, OLD, 'moellon'); });
  if (whole || Math.min(...tops) > 4.6) arch(m, o + 0.16, 1.9, 0, 4.6, 0, 0.6, 0.3, PALE, { pointed: true, n: 6, to: whole ? 1 : 0.5, matter: 'enduit' });
  m.box(0.13, whole ? 4.6 : 2.4, 0.2, 0, 1.7, 0, PALE, 'enduit');
  const pw = (o / 2 - 0.16) / 2, hue = Math.floor(m.rnd() * 5);
  for (const s of [-1, 1]) for (let c = 0; c < 2; c++) for (let r = 0; r < 8; r++) { // losanges d'une verrière sur deux teintes
    if (m.rnd() > kept) continue;
    const x0 = 0.1 + c * (pw + 0.03), x1 = x0 + pw, y = 1.74 + r * 0.42, cut = r > 6 && c ? 0.24 : 0;
    m.face([s * x0, y, 0], [s * x1, y, 0], [s * (x1 - cut), y + 0.38, 0], [s * x0, y + 0.38 - cut * 0.4, 0], GLASS[(hue + (r % 3 === c ? 2 : (r + c) % 2)) % 5], 'vitre', 0.7 + m.rnd() * 0.5);
  }
});

/** Cathédrale : nef à ciel ouvert, du portail (sud) au chœur (nord) ; le roi a laissé sa tombe vide devant l'autel. */
const cathedral: Carve = (m, g) => {
  m.covered(0.12, () => { for (let i = 0; i < 5; i++) m.box(8.6 - (i % 2) * 0.9, 0.3, 4.5, (i % 2) * 0.3, -0.25 + (i % 3) * 0.015, 10 - i * 4.6, [0.7, 0.68, 0.64], 'moellon'); });
  m.covered(0.34, () => {
    const zs = [8.6, 4.3, 0, -4.3, -8.6], west = [8.7, 8.7, 4.6, 8.7, 8.7], east = [8.7, 2.7, 8.7, 8.7, 6.4];
    zs.forEach((z, i) => { pier(m, 3.9, z, west[i]); pier(m, -3.9, z, east[i]); });
    const span = (x: number, z: number, crest: number): void => { // arcade entre deux piliers, et le mur qui la charge
      m.at(x, 0, z, RIGHT, () => arch(m, 3.2, 2, 0, 6.3, 0, 0.72, 0.34, PALE, { pointed: true, n: 6, matter: 'enduit' }));
      for (const k of [-1, 1]) m.box(0.62, 2.4, 0.8, x, 6.35, z + k * 1.75, OLD, 'moellon');
      m.box(0.62, crest, 2.2, x, 8.5, z - 0.9, OLD, 'moellon'); m.box(0.62, crest * 0.55, 1.9, x, 8.5, z + 1.1, OLD, 'moellon');
    };
    span(3.9, 6.45, 1.1); span(3.9, -6.45, 1.7); span(-3.9, -2.15, 1.5);
    // Voûte : un doubleau entier, les autres rompus dans le vide
    arch(m, 7.8, 4.1, 0, 8.6, -4.3, 0.5, 0.5, PALE, { pointed: true, n: 10, matter: 'enduit' });
    arch(m, 7.8, 4.1, 0, 8.6, 8.6, 0.46, 0.46, PALE, { pointed: true, to: 0.3, matter: 'enduit' });
    arch(m, 7.8, 4.1, 0, 8.6, 0, 0.46, 0.46, PALE, { pointed: true, to: 0.4, matter: 'enduit' });
    arch(m, 7.8, 4.1, 0, 8.6, 8.6, 0.46, 0.46, PALE, { pointed: true, from: 0.8, matter: 'enduit' });
    // Bas-côtés et arcs-boutants
    const side: Array<[number, number, readonly [number, number], number, boolean]> = [[7.3, 6.45, [7.4, 6.2], 0.35, true], [7.3, 2.15, [3.4, 2.3], 0, false], [7.3, -2.15, [5.2, 7.6], 0.4, true], [7.3, -6.45, [7.8, 7.4], 0.75, true], [-7.3, 6.45, [3, 4.4], 0.1, false], [-7.3, -2.15, [7.6, 6.6], 0.5, true], [-7.3, -6.45, [7.2, 4.6], 0.6, true]];
    for (const [x, z, tops, kept, whole] of side) bay(m, x, z, Math.sign(x) * RIGHT, 4.3, tops, kept, whole);
    for (const [x, z] of [[1, 4.3], [1, -4.3], [-1, -4.3], [-1, 0]]) {
      m.box(1, 5.4, 1.2, x * 10.2, g(x * 10.2, z) - 0.3, z, OLD, 'moellon', 0, 0.82); m.box(0.7, 1.1, 0.7, x * 10.2, 5.1, z, PALE, 'enduit', 0, 0.05);
      strip(m, [[x * 10, 4.6, z], [x * 9, 5.9, z], [x * 7.4, 6.7, z]], 0.5, 0.42, PALE, 'enduit');
    }
    // Chevet : cinq hautes verrières en demi-cercle
    ring(5, 5.3, (x, z, a, i) => bay(m, x, z - 9, RIGHT - a, 3.45, i === 1 ? [6.8, 5] : [7.8, 8.4], [0.7, 0.45, 1, 0.9, 0.65][i], i !== 1), Math.PI * 1.1, Math.PI);
    // Façade : portail à trois voussures, rose crevée, une tour debout et l'autre abattue
    for (const [x, h] of [[5.6, 11.5], [-5.6, 5.6]]) {
      m.box(3.1, h, 3.1, x, -0.3, 12.4, OLD, 'moellon', 0, 0.95);
      for (const a of [-1, 1]) for (const b of [-1, 1]) m.box(0.75, h * 0.86, 0.75, x + a * 1.45, -0.3, 12.4 + b * 1.45, PALE, 'moellon', 0, 0.82);
      for (let y = 3.6; y < h - 0.5; y += 3.4) m.box(3.35, 0.24, 3.35, x, y, 12.4, PALE, 'enduit');
      ring(10, 1.36, (a, b, _t, i) => { const up = 0.35 + ((i * 7) % 5) * (h > 8 ? 0.32 : 0.2); m.box(0.8, up, 0.62, x + a, h - 0.35, 12.4 + b, OLD, 'moellon', Math.atan2(a, b)); });
      if (h > 8) for (const a of [-1, 1]) m.box(0.62, 2.1, 0.62, x + a * 1.35, h - 0.4, 11.05, PALE, 'enduit', 0, 0.06);
      m.at(x, 0, 13.95, 0, () => { m.box(0.7, 1.9, 0.12, 0, 4.4, 0.02, BLACK); if (h > 8) { arch(m, 1.3, 1.1, 0, 9.2, 0, 0.4, 0.22, PALE, { pointed: true, n: 6, matter: 'enduit' }); m.box(1.1, 1.8, 0.14, 0, 7.5, 0, BLACK); m.tube([[0, 8.6, 0.12, 0.05], [0, 8.3, 0.12, 0.3], [0, 7.8, 0.12, 0.42]], [0.62, 0.48, 0.24], 'uni', 8); } });
    }
    m.box(1.4, 6.4, 1.3, 3, -0.3, 12.5, OLD, 'moellon'); m.box(1.4, 5.7, 1.3, -3, -0.3, 12.5, OLD, 'moellon');
    [3.4, 4.1, 4.8].forEach((w, i) => arch(m, w, 2.7 + i * 0.35, 0, 3, 12.6 + i * 0.36, 0.5, 0.36, i % 2 ? OLD : PALE, { pointed: true, n: 8, matter: 'enduit' }));
    m.box(5.2, 0.7, 1.1, 0.4, 6.1, 12.4, OLD, 'moellon');
    ring(12, 1.55, (x, y, a, i) => { if (i !== 1 && i !== 2) m.beam([x, 8.5 + y, 12.4], [Math.cos(a + TAU / 12) * 1.55, 8.5 + Math.sin(a + TAU / 12) * 1.55, 12.4], 0.8, 0.34, PALE, 'enduit'); });
    ring(6, 1.4, (x, y, a, i) => {
      if (i === 0) return;
      m.beam([0, 8.5, 12.4], [x, 8.5 + y, 12.4], 0.16, 0.12, PALE, 'enduit');
      if (i !== 1) m.face([0, 8.5, 12.4], [x, 8.5 + y, 12.4], [Math.cos(a + 0.5) * 1.4, 8.5 + Math.sin(a + 0.5) * 1.4, 12.4], [Math.cos(a + 1) * 1.4, 8.5 + Math.sin(a + 1) * 1.4, 12.4], GLASS[i % 5], 'vitre');
    });
    m.box(1.3, 3.4, 0.9, 2.6, 6.6, 12.4, OLD, 'moellon'); m.box(1.2, 1.8, 0.9, -2.6, 5.4, 12.4, OLD, 'moellon');
    for (const x of [-3.1, 3.1]) { m.box(0.9, 0.9, 0.9, x, 0, 13.7, PALE, 'enduit'); figure(m, x, 0.9, 13.7, 0, 2.1); }
    for (let i = 0; i < 3; i++) m.box(5.6 - i * 0.6, 0.16, 0.6, 0, g(0, 14.6) - 0.05 + i * 0.05, 14.9 - i * 0.5, PALE, 'enduit');
    // Chœur : marches, autel, tombe royale ouverte de l'intérieur
    for (let i = 0; i < 3; i++) m.box(6.4 - i * 0.7, 0.2, 4.6 - i * 0.7, 0, i * 0.2, -10 - i * 0.25, [0.64, 0.62, 0.58], 'moellon');
    m.box(2.6, 1, 1, 0, 0.6, -11.1, PALE, 'enduit', 0, 0.94); m.box(2.9, 0.16, 1.25, 0, 1.6, -11.1, PALE, 'enduit');
    for (const s of [-1, 1]) { m.box(0.24, 1, 2.7, s * 0.72, 0, -6.1, PALE, 'enduit'); m.box(1.68, 1, 0.24, 0, 0, -6.1 + s * 1.3, PALE, 'enduit'); }
    m.box(1.24, 0.06, 2.4, 0, 0.45, -6.1, BLACK);
    m.at(1.35, 0.1, -5.6, 0.5, () => m.box(1.7, 0.2, 1.5, 0, 0, 0, PALE, 'enduit'), 0.05, 0.62); m.box(1.6, 0.2, 1.2, 1.9, 0.02, -7.5, PALE, 'enduit', 0.9);
    ring(26, 1, (x, z, a, i) => { const s = i % 2 ? 1 : -1, h = 0.3 + m.rnd() * 0.55, px = s * (5.4 + x), pz = -11 + i * 0.92; m.box(h * 1.5, h, h * 1.2, px, g(px, pz) - 0.12, pz + z * 0.6, OLD, 'moellon', a * 3, 0.9); });
  });
  strip(m, [[0, 1.79, -10.45], [0, 1.2, -10.42], [0, 0.75, -10.35]], 0.9, 0.04, CLOTH.ruines);
  m.at(0, 1.76, -11.1, 0, () => { m.rock(0.3, 0.12, 0.24, 0, 0.1, 0, [0.6, 0.2, 0.24], 'uni', 0.1, 3, 0.6); ring(6, 0.13, (x, z) => m.beam([x, 0.2, z], [x * 1.2, 0.42, z * 1.2], 0.06, 0.03, GOLD, 'uni')); }); // la première cérémonie
  for (const [x, z, y, h] of [[-1.1, -11.1, 1.76, 0.3], [-0.8, -10.9, 1.76, 0.18], [0.9, -11, 1.76, 0.34], [1.2, -10.9, 1.76, 0.2], [-2.2, -9.3, 0.4, 0.5], [2.2, -9.3, 0.4, 0.42], [-2.5, -9.5, 0.4, 0.28], [2.45, -9.6, 0.4, 0.26]]) candle(m, x, y, z, h);
  for (const [x, z] of [[2.5, 6.4], [-2.5, 6.4], [2.6, -3.4], [-2.6, -3.4]]) brazier(m, x, 0.05, z, 1.15, true);
  for (const [x, z, y] of [[3.9, 8.6, 6], [3.9, -4.3, 6], [-3.9, 0, 6], [-3.9, -4.3, 6]]) {
    const s = -Math.sign(x);
    strip(m, [[x + s * 0.72, y, z], [x + s * 0.8, y - 1.4, z], [x + s * 0.7, y - 2.9 - m.rnd() * 0.5, z]], 0.95, 0.03, CLOTH.ruines);
    m.box(0.05, 0.4, 0.4, x + s * 0.8, y - 1.5, z, GOLD);
  }
  // Bancs renversés, lustre tombé
  for (const [x, z, ry, rz] of [[1.9, 4.8, 0, 0], [-1.9, 4.9, 0.1, 0], [1.8, 3.2, 0.25, 0], [-2, 3.1, -0.1, 1.5], [2, 1.5, -0.3, 0.2], [-1.7, 1.2, 0.6, 0]]) m.at(x, rz > 1 ? 0.25 : 0.05, z, ry, () => { m.box(2, 0.09, 0.4, 0, 0.44, 0, PLANK, 'bois'); m.box(2, 0.42, 0.08, 0, 0.55, 0.2, PLANK, 'bois'); for (const e of [-1, 1]) m.box(0.1, 0.46, 0.42, e * 0.9, 0, 0, OAK, 'bois'); }, rz > 1 ? rz : 0, rz > 1 ? 0 : rz);
  m.at(-0.4, 0.3, -1.4, 0.4, () => { ring(9, 1.05, (x, z, a) => { m.beam([x, 0, z], [Math.cos(a + 0.7) * 1.05, 0, Math.sin(a + 0.7) * 1.05], 0.1, 0.1, IRON, 'uni'); m.cyl(0.2, 0.05, 0.05, x, 0.05, z, WAX, 'uni', 5); }); for (const a of [0, 2.1, 4.2]) m.beam([Math.cos(a) * 1.05, 0, Math.sin(a) * 1.05], [0, 0.9, 0], 0.04, 0.04, IRON, 'uni'); }, 0.22, 0.12);
};

/** Dragon : vingt pas du crâne (ouest) à la queue, une aile encore dressée comme une voile. */
const dragon: Carve = (m, g) => {
  const line: ReadonlyArray<readonly [number, number, number, number]> = [[7.9, 0.9, -0.5, 0.26], [6.8, 1.5, -0.2, 0.3], [5.4, 2.4, 0.2, 0.36], [3.6, 3, 0.5, 0.4], [1.6, 3, 0.4, 0.4], [-0.3, 2.5, 0, 0.36], [-2.1, 1.9, -0.4, 0.34], [-3.9, 1.1, -0.5, 0.28], [-5.7, 0.5, -0.1, 0.2], [-7.6, 0.28, 0.7, 0.14], [-9.4, 0.16, 1.1, 0.09], [-11, 0.06, 0.8, 0.03]];
  const at = (t: number): readonly [number, number, number, number] => { // t : 0 cou → 1 bout de la queue
    const f = t * (line.length - 1), i = Math.min(line.length - 2, Math.floor(f)), k = f - i, a = line[i], b = line[i + 1];
    const x = a[0] + (b[0] - a[0]) * k, z = a[2] + (b[2] - a[2]) * k;
    return [x, g(x, z) + a[1] + (b[1] - a[1]) * k, z, a[3] + (b[3] - a[3]) * k];
  };
  const pts: Array<readonly [number, number, number, number]> = [];
  for (let i = 0; i <= 66; i++) { const p = at(i / 66); pts.push([p[0], p[1], p[2], p[3] * (i % 2 ? 1 : 0.66)]); }
  m.covered(0.3, () => {
    m.tube(pts, BONE, 'enduit', 6);
    for (let i = 1; i < 26; i++) { const p = at(i / 27); m.box(0.09, p[3] * 2.3, p[3] * 1.25, p[0], p[1] + p[3] * 0.5, p[2], BONE, 'enduit', RIGHT, 0.35); }
    for (let i = 0; i < 8; i++) {
      const p = at(0.13 + i * 0.047), k = Math.sin(((i + 1.6) / 9.6) * Math.PI), y0 = g(p[0], p[2]);
      for (const e of [-1, 1]) if (i !== 5 || e < 0) m.tube([[p[0], p[1], p[2], 0.13], [p[0] - 0.1, p[1] * 0.98 + 0.15, p[2] + e * 1.05 * k, 0.12], [p[0] - 0.25, y0 + (p[1] - y0) * 0.55, p[2] + e * 1.95 * k, 0.1], [p[0] - 0.15, y0 + 0.35, p[2] + e * 1.75 * k, 0.08], [p[0] + 0.1, y0 - 0.3, p[2] + e * 1.35 * k, 0.03]], BONE, 'enduit', 5);
    }
    // Crâne posé à terre, gueule entrouverte
    on(m, g, 9.4, -0.7, RIGHT + 0.12, () => {
      m.rock(0.95, 0.78, 1.05, 0, 0.95, -0.1, BONE, 'enduit', 0.14, 4, 0.75);
      m.rock(0.62, 0.4, 1.35, 0, 0.72, 1.5, BONE, 'enduit', 0.1, 5, 0.6); m.rock(0.2, 0.2, 1.2, 0, 1.06, 1.25, BONE, 'enduit', 0.2, 4, 0.7);
      m.at(0, 0.02, -0.1, 0, () => m.box(1.1, 0.24, 2.7, 0, 0, 1.2, BONE, 'enduit', 0, 0.86), -0.06);
      for (const e of [-1, 1]) {
        m.rock(0.27, 0.3, 0.24, e * 0.56, 1.1, 0.62, BLACK, 'uni', 0, 3); m.rock(0.09, 0.09, 0.09, e * 0.62, 1.08, 0.8, RUNE, 'vitre', 0, 2); m.rock(0.09, 0.07, 0.12, e * 0.26, 0.98, 2.42, BLACK, 'uni', 0, 2);
        for (let i = 0; i < 5; i++) m.cyl(0.3, 0.01, 0.075, e * (0.56 - i * 0.03), 0.27, 0.8 + i * 0.38, WAX, 'uni', 4);
        m.tube([[e * 0.5, 1.4, -0.5, 0.22], [e * 1, 2, -1.1, 0.18], [e * 1.25, 2.3, -2, 0.12], [e * 1.05, 2.15, -3, 0.015]], [0.62, 0.55, 0.44], 'enduit', 6);
      }
    });
    // Pattes repliées
    for (const [x, z, y] of [[-2, -0.4, 1.8], [4.6, 0.3, 2.3]]) for (const e of [-1, 1]) {
      const X = x + (e > 0 ? 0 : 0.5), k = z + e * 2.2, f = g(X, k);
      bone(m, [X, f + y - 0.2, z + e * 0.5], [X + 1.2, f + 1.1, k], 0.15); bone(m, [X + 1.2, f + 1.1, k], [X - 0.3, f + 0.12, k + e * 0.4], 0.12);
      for (const c of [-0.35, 0, 0.35]) m.tube([[X - 0.3, f + 0.12, k + e * 0.4, 0.08], [X + 0.25, f + 0.16, k + e * 0.6 + c, 0.06], [X + 0.6, f - 0.05, k + e * 0.6 + c * 1.6, 0.01]], BONE, 'uni', 4);
    }
    // Aile nord dressée, lambeaux de membrane ; aile sud affalée
    const elbow: V3 = [5.2, 5.4, -3], wrist: V3 = [2.4, 7.6, -3.8], tips: V3[] = [[5.8, 3, -5.4], [-0.6, 6.6, -4.8], [-3.6, 4.6, -5.2], [-4.8, 2, -5.2], [-3.9, 0, -4.6]];
    bone(m, [4.4, 2.8, -0.2], elbow, 0.19); bone(m, elbow, wrist, 0.16);
    for (const t of tips.slice(1)) m.tube([[...wrist, 0.1], [(wrist[0] + t[0]) / 2, (wrist[1] + t[1]) / 2 + 0.35, (wrist[2] + t[2]) / 2 - 0.3, 0.08], [...t, 0.015]], BONE, 'enduit', 5);
    const web = (from: V3, a: V3, b: V3, pull: number): void => m.face(from, a, [from[0] + ((a[0] + b[0]) / 2 - from[0]) * pull, from[1] + ((a[1] + b[1]) / 2 - from[1]) * pull, from[2] + ((a[2] + b[2]) / 2 - from[2]) * pull], b, [0.47, 0.27, 0.22], 'chaume');
    for (let i = 1; i < 4; i++) web(wrist, tips[i], tips[i + 1], [0.62, 0.8, 0.5][i - 1]);
    web(elbow, wrist, [3.6, 3, -0.6], 0.7); web(wrist, [3.6, 5.2, -2.6], [1.2, 3.9, -2.2], 0.45);
    const low = (x: number, z: number, y = 0.12): V3 => [x, g(x, z) + y, z];
    bone(m, [4.2, 2.4, 1], low(5.6, 4.6), 0.17); bone(m, low(5.6, 4.6), low(2.2, 6.4), 0.14);
    for (const [x, z] of [[-2.2, 7.8], [-3.4, 6.1], [-2.6, 4.2]]) m.tube([[...low(2.2, 6.4), 0.1], [...low(x / 2 + 1.1, z / 2 + 3.4, 0.35), 0.07], [...low(x, z, 0), 0.015]], BONE, 'enduit', 5);
  });
  // La lance qui l'a tué, et le cairn d'un berger
  on(m, g, 1.6, 1.9, 0, () => { m.beam([0, 0, 0], [-1.1, 5, 0.5], 0.13, 0.13, OAK); m.box(0.3, 0.12, 0.3, -0.45, 2.1, 0.2, IRON); strip(m, [[-1, 4.6, 0.45], [-1.5, 4.2, 0.6], [-1.9, 3.5, 0.5]], 0.5, 0.03, CLOTH.ruines); });
  on(m, g, -5.6, 5, 0.4, () => { for (let i = 0; i < 6; i++) m.rock(0.36 - i * 0.045, 0.16, 0.32 - i * 0.04, (m.rnd() - 0.5) * 0.12, 0.12 + i * 0.24, 0, OLD, 'enduit', 0.3, 3); posy(m, 0.5, 0, 0.4, BLOOMS); m.tube([[-0.5, 0, 0.1, 0.035], [-0.35, 1.5, 0.05, 0.03], [-0.2, 1.75, 0.05, 0.03], [-0.02, 1.6, 0.05, 0.03], [-0.08, 1.45, 0.05, 0.025]], PLANK, 'bois', 4); });
  m.lamp(...at(0.2).slice(0, 3) as [number, number, number], 2.4, 0, true); on(m, g, 10.6, -0.5, 0, () => m.lamp(0, 1, 0, 1.7, 0, true));
};

/** Épave : l'arrière et l'avant séparés, on passe entre les membrures ; la cargaison de sel et de lettres s'est répandue. */
const wreck: Carve = (m, g) => {
  const GREY: Rgb = [0.44, 0.41, 0.38], SAIL: Rgb = [0.68, 0.68, 0.66];
  m.covered(0.25, () => {
    on(m, g, -1.2, -1.2, RIGHT + 0.12, () => {
      hull(m, 18, 5.2, 3.3, GREY, { to: 0.44, skip: 0.2, ribs: true });
      for (let i = 0; i < 9; i++) if (i !== 6 && i !== 4) m.box(3.9 - (i < 2 ? 1 : 0), 0.12, 0.6, 0, 2.7, -8 + i * 0.68, PLANK, 'bois', (m.rnd() - 0.5) * 0.1);
      m.box(3.2, 1.9, 2.6, 0, 2.8, -7, [0.52, 0.44, 0.36], 'bois', 0, 0.94); m.box(3.5, 0.18, 3, 0, 4.68, -7, GREY, 'bois');
      for (const s of [-1, 1]) m.at(s * 1.56, 3.85, -7, s * RIGHT, () => { for (const x of [-0.65, 0.65]) m.pane(x, 0, 0, 0.55, OAK, null); });
      for (const s of [-1, 1]) for (let i = 0; i < 4; i++) m.box(0.12, 0.85, 0.12, s * 1.65, 4.85, -8.3 + i * 0.86, OAK, 'bois');
      for (const s of [-1, 1]) m.beam([s * 1.65, 5.68, -8.4], [s * 1.65, 5.68, -5.7], 0.12, 0.09, OAK);
      m.beam([1.3, 4.8, -8.2], [1.3, 6.3, -8.6], 0.08, 0.08, OAK); lantern(m, 1.3, 6.2, -8.6, 1.5, 0);
      m.cyl(4.6, 0.3, 0.25, 0, 0.6, -3.1, GREY, 'bois', 8); m.rock(0.25, 0.5, 0.22, 0, 5.2, -3.1, [0.7, 0.58, 0.44], 'bois', 0.7, 3);
    }, 0.04, 0.24);
    on(m, g, 1, 1.4, RIGHT - 0.2, () => {
      hull(m, 18, 5.2, 3.3, GREY, { from: 0.55, skip: 0.24, ribs: true });
      for (let i = 0; i < 5; i++) if (i !== 1) m.box(3.7 - i * 0.42, 0.12, 0.62, 0, 2.7, 2.9 + i * 0.72, PLANK, 'bois', (m.rnd() - 0.5) * 0.1);
      m.beam([0, 3.6, 8], [0, 5.2, 12.4], 0.26, 0.26, GREY); figure(m, 0, 2.5, 9.7, 0, 2, [0.76, 0.74, 0.7]);
      // Misaine de guingois, sa voile grise en lambeaux
      m.cyl(8.6, 0.24, 0.13, 0, 0.6, 4.6, GREY, 'bois', 8); m.beam([-2.9, 7.2, 4.7], [2.9, 7.5, 4.7], 0.18, 0.18, GREY);
      for (const [x, l] of [[-2.2, 2.4], [-1.45, 4], [-0.7, 3.4], [0.8, 1.6], [1.6, 3.2], [2.3, 2.1]]) strip(m, [[x, 7.3, 4.75], [x + 0.04, 7.3 - l * 0.5, 5.15], [x - 0.06, 7.3 - l, 4.9]], 0.78, 0.03, SAIL);
      for (const s of [-1, 1]) m.tube([[0, 8.6, 4.6, 0.03], [s * 2, 3, 3.8, 0.03]], ROPE, 'uni', 3);
    }, -0.05, -0.2);
    // Grand mât abattu en travers de la grève
    on(m, g, -0.4, 3.2, 0, () => { m.tube([[-5.2, 0.35, 3.2, 0.14], [0.6, 0.55, 0.6, 0.24], [1.8, 1.7, -0.4, 0.28]], GREY, 'bois', 8); m.beam([-3.9, 0.4, 0.4], [-2.4, 0.5, 4.6], 0.15, 0.15, GREY); m.rock(1.3, 0.2, 0.9, -3.6, 0.12, 2.7, SAIL, 'enduit', 0.5, 4); });
  });
  for (const [x, z, y] of [[0.3, 0.2, 0], [0.8, -0.8, -0.1], [2.6, 5.4, 0], [-6.3, 3, -0.15]]) on(m, g, x, z, m.rnd() * 3, () => m.at(0, y, 0, 0, () => barrel(m, 0, 0), y < 0 ? 0.5 : 0));
  on(m, g, 3.4, 5.9, 0.5, () => { crate(m, 0, 0, 0.7); crate(m, 0.8, 0.3, 0.55, -0.12, 0.5); });
  // Le coffre aux lettres, ouvert ; elles s'envolent encore
  on(m, g, -1.4, 4.3, 0.35, () => { m.box(0.95, 0.5, 0.6, 0, 0, 0, [0.42, 0.28, 0.18], 'bois'); m.at(0, 0.5, -0.3, 0, () => m.box(0.95, 0.08, 0.6, 0, 0, 0.3, [0.42, 0.28, 0.18], 'bois'), -1.9); m.box(0.8, 0.06, 0.46, 0, 0.47, 0, PAPER); });
  for (let i = 0; i < 16; i++) { const a = i * 2.4, r = 0.9 + i * 0.2, x = -1.4 + Math.cos(a) * r, z = 4.6 + Math.sin(a) * r * 0.6; m.box(0.3, 0.015, 0.2, x, g(x, z) + 0.03, z, PAPER, 'uni', a); }
  on(m, g, 6.6, 6, 0.6, () => { m.beam([0, 0.1, 0], [0.5, 1.7, 0], 0.14, 0.14, IRON, 'uni'); strip(m, [[-0.75, 0.75, 0.1], [-0.45, 0.2, 0], [0, 0.05, 0], [0.45, 0.1, 0], [0.8, 0.5, 0.1]], 0.16, 0.14, IRON); m.beam([0.2, 1.35, -0.42], [0.7, 1.45, 0.42], 0.1, 0.1, OAK); });
  for (const [x, z, r] of [[-8.5, 3.5, 0.9], [9.5, -3, 1.1], [4.2, -4.5, 0.8]]) crag(m, x, g(x, z), z, r, r * 1.3, [0.5, 0.5, 0.5]);
  m.at(-6.8, g(-6.8, -1) + 1.2, -0.9, 0, () => m.lamp(0, 0, 0, 1.8, 0, true));
};

const PLACES: Record<PoiKind, Decor> = {
  // L'ouvrage est un plancher (DECK_WORK) : ici les berges, le banc du pêcheur et la borne aux offrandes
  pont: {
    carve: (m, g) => {
      m.covered(0.65, () => { for (const [x, z, r] of [[4.4, -4.6, 0.8], [-4.2, 5.2, 0.9], [4.6, 8.2, 0.6], [-4.6, -7.4, 0.7], [5, 3.9, 0.5]]) crag(m, x, g(x, z), z, r, r * 1.2); });
      on(m, g, 7.4, 3.6, 0.3, () => { m.covered(0.5, () => { m.box(0.8, 0.9, 0.7, 0, -0.1, 0, OLD, 'moellon', 0, 0.9); m.box(1, 0.14, 0.9, 0, 0.8, 0, PALE, 'enduit'); figure(m, 0, 0.94, -0.12, 0, 0.95); }); candle(m, 0.32, 0.94, 0.25, 0.14); candle(m, -0.3, 0.94, 0.22, 0.1); posy(m, 0.02, 0.94, 0.3, BLOOMS); });
      on(m, g, -7.6, 3.4, 0, () => signpost(m, 0, 0, 0, 2.7, [[-1, 0.1, [0.62, 0.25, 0.2]], [1, 0, CLOTH.lisiere]]));
      on(m, g, 5.7, -5.6, -1.7, () => { bench(m, 0, 0, 0); m.tube([[0.7, 0.5, 0.5, 0.03], [0.6, 1.5, 1.6, 0.02], [0.45, 1.9, 3, 0.01]], PLANK, 'uni', 4); m.tube([[0.45, 1.9, 3, 0.006], [0.45, 0.2, 3.2, 0.006]], PAPER, 'uni', 3); m.cyl(0.32, 0.16, 0.2, -0.95, 0, 0.3, PLANK, 'bois', 8); creel(m, -1.1, 0, -0.5, 0.4); });
    },
    trees: [{ species: 'saule', dx: 7.6, dz: -7.6, scale: 1.2 }, { species: 'saule', dx: -7.4, dz: 8.2, scale: 1.3 }, { species: 'saule', dx: -8.8, dz: -7, scale: 1.05 }],
  },
  // Quatre stèles aux couleurs des vents autour d'un grand mât à girouette
  croisee: {
    carve: (m, g) => {
      const winds: ReadonlyArray<readonly [number, number, Rgb]> = [[0, -1, [0.35, 0.55, 0.85]], [-1, 0, CLOTH.landes], [0, 1, CLOTH.falaises], [1, 0, CLOTH.lisiere]];
      m.at(-3, 0, -3.2, 0, () => {
        m.covered(0.3, () => { m.cyl(0.36, 1.75, 1.6, 0, -0.05, 0, OLD, 'moellon', 8); m.cyl(0.34, 1.15, 1.02, 0, 0.3, 0, PALE, 'moellon', 8); });
        signpost(m, 0, 0.6, 0, 3.6, winds);
        m.cyl(3.6, 0.09, 0.05, 0, 4.2, 0, IRON, 'uni', 6);
        winds.forEach(([dx, dz, tint], i) => {
          const y = 7.2 - (i % 2) * 0.45;
          m.beam([0, y, 0], [dx * 1.15, y, dz * 1.15], 0.06, 0.06, IRON, 'uni'); m.rock(0.1, 0.1, 0.1, dx * 1.2, y, dz * 1.2, GOLD, 'uni', 0, 3);
          strip(m, [[dx * 1.1, y - 0.05, dz * 1.1], [dx * 1.5 - 0.35, y - 0.55, dz * 1.5 + 0.2], [dx * 1.6 - 1, y - 0.85, dz * 1.6 + 0.45], [dx * 1.7 - 1.6, y - 1.3, dz * 1.7 + 0.5]], 0.26, 0.03, tint);
        });
        m.at(0, 7.75, 0, 0.7, () => { m.beam([-0.8, 0, 0], [0.8, 0, 0], 0.05, 0.05, GOLD, 'uni'); m.box(0.08, 0.5, 0.06, -0.72, -0.25, 0, GOLD); m.box(0.4, 0.3, 0.04, 0.05, 0.02, 0, GOLD, 'uni', 0, 0.4); m.at(0.86, 0, 0, 0, () => m.box(0.2, 0.2, 0.05, 0, -0.1, 0, GOLD), 0, Math.PI / 4); });
      });
      for (const [x, z, i] of [[4.6, -4.4, 0], [-4.6, 4.4, 1], [4.6, 4.6, 2], [-7.4, -4, 3]] as const) on(m, g, x, z, inward(x, z), () => {
        m.covered(0.45, () => m.rock(0.62, 1.25, 0.36, 0, 0.8, 0, OLD, 'enduit', 0.2, 5, 0.42));
        m.tube([[0.2, 1.15, 0.34, 0.035], [0, 1.42, 0.35, 0.035], [-0.24, 1.2, 0.36, 0.035], [-0.1, 0.98, 0.37, 0.035], [0.05, 1.12, 0.38, 0.035]], winds[i][2], 'uni', 4);
      });
      lampPost(m, 3.4, -2.8, 2.3); bench(m, -5.4, 2.7, 2.2); m.at(-1.5, 0.52, -1.8, 0.8, () => wheel(m, 0.52), -0.35);
      on(m, g, 6.4, 2.6, 0, () => { for (let i = 0; i < 7; i++) m.rock(0.42 - i * 0.05, 0.17, 0.38 - i * 0.045, (m.rnd() - 0.5) * 0.1, 0.12 + i * 0.26, 0, OLD, 'enduit', 0.3, 3); });
    },
  },
  // Chêne géant (flore) dans un fourreau d'écorce et de racines ; rubans, bougies, et la poutre qu'on lui doit
  chene: {
    carve: (m, g) => {
      const WOOD: Rgb = [0.4, 0.3, 0.21];
      m.covered(0.62, () => {
        m.tube([[0, -0.4, 0, 2.1], [0, 0.5, 0, 1.72], [0.05, 1.6, 0, 1.45], [0, 3.4, 0.05, 1.3], [0, 5.6, 0, 1.2], [0, 7.6, 0, 1.06], [0, 9.4, 0, 0.7]], WOOD, 'chaume', 13);
        ring(10, 1, (_x, _z, a, i) => {
          const bend = (m.rnd() - 0.5) * 1.1, len = 2.9 + m.rnd() * 2.4;
          m.tube([0, 0.2, 0.42, 0.64, 0.84, 1].map((t, k) => { const r = 1.25 + len * t, q = a + bend * t * t, x = Math.cos(q) * r, z = Math.sin(q) * r; return [x, g(x, z) + [1.15, 0.62, 0.3, 0.26, 0.1, -0.2][k], z, [0.56, 0.44, 0.33, 0.24, 0.16, 0.05][k]] as const; }), WOOD, 'chaume', 7);
          if (i % 2) m.tube([[Math.cos(a) * 1.2, 0.8, Math.sin(a) * 1.2, 0.34], [Math.cos(a) * 1.25, 3, Math.sin(a) * 1.25, 0.2], [Math.cos(a) * 1.1, 5.4, Math.sin(a) * 1.1, 0.1]], WOOD, 'chaume', 6);
        }, 0.3);
        for (const [a, h, l] of [[0.35, 5.4, 4.8], [1.2, 6, 4.2], [2.4, 5, 5], [3.7, 5.8, 4.2], [5.3, 6, 4.4]]) {
          const p = (t: number): V3 => [Math.cos(a + t * 0.3) * (0.7 + l * t), h + Math.sin(t * 2.2) * 1.3, Math.sin(a + t * 0.3) * (0.7 + l * t)];
          m.tube([0, 0.3, 0.62, 1].map((t) => [...p(t), 0.44 - 0.36 * t] as const), WOOD, 'chaume', 6);
          for (const [t, drop] of [[0.66, 1.9 + (a % 1)], [0.95, 3 - (a % 1)]]) { const q = p(t); hang(m, q, drop); }
        }
      });
      m.tube(Array.from({ length: 15 }, (_, i) => [Math.cos((i / 14) * TAU) * 1.6, 2.35 + Math.sin(i * 0.9) * 0.08, Math.sin((i / 14) * TAU) * 1.6, 0.05] as const), ROPE, 'uni', 4);
      ring(16, 1.64, (x, z, a, i) => { const l = 0.6 + m.rnd() * 0.7; m.at(x, 2.34, z, RIGHT - a, () => m.box(0.13, l, 0.02, 0, -l, 0.05, [CLOTH.lisiere, [0.86, 0.3, 0.26], [0.95, 0.8, 0.4], [0.92, 0.9, 0.84]][i % 4] as Rgb)); });
      // Autel du village, au pied du tronc
      m.at(0.35, 0, 2.7, 0.1, () => {
        m.covered(0.5, () => { m.rock(0.8, 0.34, 0.55, 0, 0.16, 0, OLD, 'enduit', 0.2, 4, 0.5); });
        candle(m, -0.5, 0.42, 0.1, 0.22); candle(m, -0.32, 0.44, -0.12, 0.14); candle(m, 0.48, 0.42, 0.06, 0.28); posy(m, 0.1, 0.46, 0.12, BLOOMS);
        m.cyl(0.1, 0.1, 0.17, 0.1, 0.46, -0.2, [0.6, 0.4, 0.28], 'uni', 8); m.rock(0.09, 0.12, 0.09, 0.1, 0.62, -0.2, [0.6, 0.45, 0.2], 'uni', 0, 3);
      });
      ring(8, 5.9, (x, z) => { if (z < 5 || Math.abs(x) > 2) on(m, g, x, z, inward(x, z), () => { m.covered(0.6, () => m.rock(0.42, 0.55, 0.32, 0, 0.3, 0, OLD, 'enduit', 0.3, 4, 0.55)); if (z > -2) candle(m, 0.1, 0.8, 0, 0.12); }); }, 0.2);
      on(m, g, -4.8, 4.4, 0.5, () => { m.box(3.4, 0.4, 0.4, 0, 0.32, 0, [0.66, 0.5, 0.33], 'bois'); for (const e of [-1, 1]) log(m, e * 1.2, 0, 0, RIGHT, 0.9, 0.18); tool(m, 0.6, 0.55, 0.05, 0, -0.7, 0.9, 'hache'); });
      bench(m, 5, 3.6, inward(5, 3.6));
    },
    trees: [{ species: 'chene', dx: 0, dz: 0, scale: 3 }],
  },
  // Neuf debout, une couchée et brisée ; la terre porte encore la trace du sillon
  cercle: {
    carve: (m, g) => {
      m.covered(0.5, () => {
        ring(10, 5.6, (x, z, a, i) => {
          if (i !== 3) { menhir(m, g, x, z, 2.7 + ((i * 7) % 5) * 0.32, 0.72, [0.58, 0.58, 0.57], RIGHT - a); return; }
          on(m, g, x * 1.24, z * 1.24, 1.1, () => { m.rock(1.25, 0.42, 0.62, -0.7, 0.24, 0, OLD, 'enduit', 0.26, 5, 0.5); m.rock(0.8, 0.36, 0.55, 1.5, 0.18, 0.25, OLD, 'enduit', 0.3, 4, 0.5); });
          on(m, g, x, z, 0, () => m.cyl(0.05, 0.62, 0.5, 0, 0, 0, MUD, 'enduit', 9));
        }, -RIGHT - 0.2);
        m.rock(1.35, 0.3, 0.95, 0, 0.16, 0, OLD, 'enduit', 0.14, 5, 0.35);
      });
      // Spirale gravée : éteinte le jour
      m.tube(Array.from({ length: 16 }, (_, i) => { const a = i * 0.72, r = 0.07 + i * 0.043; return [Math.cos(a) * r * 1.2, 0.47, Math.sin(a) * r * 0.82, 0.025] as const; }), RUNE, 'vitre', 4);
      ring(9, 5.6, (x, z, a, i) => on(m, g, x * 0.93, z * 0.93, RIGHT - a + Math.PI, () => { if (i % 2 === 0) { m.box(0.07, 0.42, 0.05, 0, 1.25, -0.03, RUNE, 'vitre'); m.box(0.26, 0.07, 0.05, 0.05, 1.42, -0.03, RUNE, 'vitre'); } }), -RIGHT - 0.2, TAU * 0.9);
      m.lamp(0, 0.7, 0, 2.2, 0, true); posy(m, 0.9, 0.05, 1.5, BLOOMS); candle(m, -0.7, 0.42, 0.3, 0.12); candle(m, 0.75, 0.42, -0.2, 0.16);
    },
  },
  // Tour de guet éventrée au sud ; en haut, les braises du dernier feu
  tour: {
    carve: (m, g) => {
      m.covered(0.55, () => {
        const high = (a: number): number => Math.max(1.1, 5.2 - 4 * Math.sin(a - 0.35) + Math.sin(a * 5) * 0.7);
        ring(14, 2.12, (x, z, a) => {
          const h = high(a);
          m.box(1.02, h + 0.4, 0.6, x, -0.4, z, OLD, 'moellon', RIGHT - a); m.box(0.5, 0.36, 0.55, x * 1.0, h, z, OLD, 'moellon', RIGHT - a);
          if (h > 4.4) m.box(1.1, 0.22, 0.8, x * 1.02, 4, z * 1.02, PALE, 'enduit', RIGHT - a);
          if (h > 8.2) { m.box(1.14, 0.4, 0.95, x * 1.05, h - 0.4, z * 1.05, PALE, 'enduit', RIGHT - a); m.box(0.55, 0.62, 0.42, x * 1.12, h, z * 1.12, OLD, 'moellon', RIGHT - a); }
        });
        for (let i = 0; i < 13; i++) { const a = 2.7 + i * 0.27, r = 1.42; m.box(1, 0.2, 0.5, Math.cos(a) * r, 0.3 + i * 0.4, Math.sin(a) * r, PALE, 'enduit', -a); }
        for (const [x, z, w, r] of [[-3.8, 2.6, 1.5, 0.4], [-4.7, 1.5, 1.2, 1.2], [-5.6, 3.2, 0.9, 2], [2.9, 3.6, 0.8, 0.7], [4.3, 2.6, 0.6, 2.2], [-2.8, 4.2, 0.7, 1.8], [3.5, -3.6, 0.7, 0.2], [0.6, 3.4, 0.5, 1]]) on(m, g, x, z, r, () => m.box(w, w * 0.62, 0.6, 0, -0.12, 0, OLD, 'moellon'), 0.2, 0.15);
        for (const [x, z, s] of [[-4, 4, 0.4], [1.8, 3.1, 0.34], [5.2, 3.7, 0.3], [-3.1, 1.4, 0.5], [4, 1, 0.36], [-6.4, 1.6, 0.34]]) m.rock(s, s * 0.7, s, x, g(x, z) + s * 0.2, z, OLD, 'enduit', 0.4, 3, 0.7);
      });
      // Plancher crevé, poutres noircies, panier du feu d'alerte
      for (const x of [-1.1, -0.2, 0.8]) m.beam([x, 4.3, -1.9], [x + 0.1, 4.2 - (x > 0 ? 0 : 0.7), 0.8 - Math.abs(x)], 0.18, 0.2, [0.2, 0.15, 0.12]);
      for (let i = 0; i < 4; i++) m.box(2.4 - i * 0.3, 0.08, 0.34, 0, 4.42, -1.7 + i * 0.4, [0.3, 0.23, 0.18], 'bois', 0.04 * i);
      m.at(0.6, 9.2, -1.5, 0, () => { m.tube([[0, -0.4, 0, 0.25], [0, 0.2, 0, 0.62], [0, 0.26, 0, 0.5]], IRON, 'uni', 9); m.cyl(0.05, 0.5, 0.42, 0, 0.12, 0, [1, 0.36, 0.1], 'vitre', 8); for (let i = 0; i < 4; i++) m.beam([Math.cos(i * 1.6) * 0.5, 0.1, Math.sin(i * 1.6) * 0.5], [Math.cos(i * 1.6 + 2.6) * 0.3, 0.75, Math.sin(i * 1.6 + 2.6) * 0.3], 0.13, 0.13, [0.13, 0.1, 0.09]); m.lamp(0, 0.5, 0, 2.6, 0); });
      strip(m, [[-0.55, 8.1, -1.62], [-0.5, 7.1, -1.5], [-0.58, 5.9, -1.6]], 1, 0.03, CLOTH.ruines); m.box(0.36, 0.36, 0.05, -0.52, 6.9, -1.5, GOLD);
      on(m, g, 3.6, 1.6, -0.6, () => { m.beam([0, 0, 0], [-0.3, 1.9, -0.6], 0.1, 0.1, OAK); lantern(m, -0.3, 1.86, -0.55, 1.1, 3); sack(m, 0.7, 0, 0.1); m.rock(0.5, 0.12, 0.9, 0.1, 0.08, 1.1, CLOTH.lisiere, 'enduit', 0.2, 3, 0.6); });
    },
  },
  // Maison des Ormeaux ouverte au sud : la table mise se voit de la route
  ferme: {
    carve: (m, g) => {
      const wood: Rgb = [0.4, 0.29, 0.2];
      m.box(7.3, 0.2, 5.4, 0, -0.13, -2.2, [0.52, 0.41, 0.3], 'bois');
      m.covered(0.35, () => {
        ruin(m, g, 3.6, -4.8, -3.6, -4.8, [2.6, 2.6, 2.6, 2.6, 2.5, 2.2], 0.3, LIME, 'enduit');
        ruin(m, g, 3.6, -4.8, 3.6, 0.4, [2.6, 2.6, 2.3, 1.5, 0.9], 0.3, LIME, 'enduit');
        ruin(m, g, -3.6, 0.4, -3.6, -4.8, [0.7, 1.6, 2.6, 2.6], 0.3, LIME, 'enduit');
        ruin(m, g, 3.6, 0.4, 1, 0.4, [0.8, 0.5, 0.7], 0.34, OLD); ruin(m, g, -1, 0.4, -3.6, 0.4, [0.6, 0.4, 0.8], 0.34, OLD);
        // Cheminée et âtre éteint
        m.box(1.5, 2.6, 1.3, -3.1, 0, -2.9, STONE, 'moellon'); m.box(0.95, 3.6, 0.95, -3.3, 2.5, -2.9, STONE, 'moellon', 0, 0.86); m.box(1.15, 0.18, 1.15, -3.3, 6.05, -2.9, PALE, 'enduit');
        m.beam([1.95, 2.45, -5.2], [1.95, 5, -2.2], 3.9, 0.26, THATCH, 'chaume'); m.beam([3.05, 5, -2.2], [3.05, 3.4, -0.35], 1.7, 0.24, THATCH, 'chaume');
      });
      for (const x of [-3.5, 0.02, 3.5]) { m.box(0.24, 2.7, 0.24, x, 0, -4.65, wood, 'bois'); m.beam([x, 2.6, -4.9], [x, 5, -2.2], 0.18, 0.18, wood); }
      m.beam([3.8, 5, -2.2], [-2.2, 4.9, -2.2], 0.22, 0.24, wood); m.beam([3.6, 2.64, -4.8], [-3.6, 2.64, -4.8], 0.24, 0.2, wood); m.beam([3.6, 2.64, -4.8], [3.6, 2.5, -1.6], 0.24, 0.2, wood);
      for (const x of [1.7, 0.02]) m.beam([x, 5, -2.2], [x - 0.1, x > 1 ? 2.7 : 3.7, x > 1 ? 0.3 : -0.8], 0.16, 0.16, wood);
      m.box(0.16, 3.4, 0.16, 0.02, 1.6, -2.2, wood, 'bois');
      m.at(-2.32, 0.1, -2.9, RIGHT, () => { m.box(0.95, 1, 0.12, 0, 0, 0, BLACK); m.box(1.3, 0.16, 0.3, 0, 1.05, 0.08, wood, 'bois'); m.cyl(0.32, 0.2, 0.25, 0, 0.12, 0.2, IRON, 'uni', 8); });
      // Porte restée ouverte
      for (const s of [-1, 1]) m.box(0.2, 2.25, 0.26, s * 0.62, 0, 0.4, wood, 'bois'); m.box(1.5, 0.22, 0.28, 0, 2.2, 0.4, wood, 'bois');
      m.at(0.54, 0.05, 0.5, -1.55, () => { m.box(1.05, 2.05, 0.08, -0.52, 0, 0, PLANK, 'bois'); for (const y of [0.4, 1.5]) m.box(0.9, 0.08, 0.11, -0.5, y, 0, IRON); });
      // La lampe de Jehanne, à la fenêtre
      m.pane(1.75, 1.5, -4.62, 0.8, OAK, [0.3, 0.42, 0.55]); lantern(m, 1.75, 0.98, -4.35, 1.1, 3.2);
      table(m, 1.1, 0.07, -2.3, 0, 2.1, 1, () => {
        for (const [x, z] of [[-0.65, -0.28], [0.1, -0.3], [0.7, -0.26], [-0.3, 0.28], [0.45, 0.3]]) { m.cyl(0.03, 0.13, 0.17, x, 0, z, [0.9, 0.87, 0.8], 'uni', 8); m.cyl(0.13, 0.045, 0.055, x + 0.22, 0, z + 0.05, [0.62, 0.42, 0.3], 'uni', 6); }
        m.rock(0.2, 0.1, 0.13, 0.05, 0.08, 0, [0.72, 0.5, 0.28], 'enduit', 0.15, 3); m.cyl(0.28, 0.09, 0.07, -0.75, 0, 0.05, [0.35, 0.42, 0.55], 'uni', 7); candle(m, 0.35, 0, 0, 0.2);
      });
      for (const z of [-3.05, -1.5]) m.box(1.9, 0.08, 0.32, 1.1, 0.48, z, PLANK, 'bois'); for (const z of [-3.05, -1.5]) for (const s of [-0.75, 0.75]) m.box(0.09, 0.44, 0.26, 1.1 + s, 0.07, z, OAK, 'bois');
      m.at(-0.7, 0.2, -1.2, 0.7, () => { m.cyl(0.07, 0.2, 0.2, 0, 0, 0, PLANK, 'bois', 8); for (let i = 0; i < 3; i++) m.beam([Math.cos(i * 2.1) * 0.13, 0.05, Math.sin(i * 2.1) * 0.13], [Math.cos(i * 2.1) * 0.2, 0.42, Math.sin(i * 2.1) * 0.2], 0.05, 0.05, OAK); }, 1.45);
      m.at(3, 0.07, -0.7, -1.2, () => { m.box(0.95, 0.45, 0.55, 0, 0, 0, OAK, 'bois'); m.at(0, 0.45, -0.27, 0, () => m.box(0.95, 0.07, 0.55, 0, 0, 0.27, OAK, 'bois'), -1.8); m.rock(0.36, 0.12, 0.2, 0, 0.45, 0, [0.5, 0.56, 0.7], 'uni', 0.3, 3); });
      m.at(-0.5, 0, 2, 0.6, () => { m.rock(0.09, 0.1, 0.08, 0, 0.1, 0.2, [0.9, 0.76, 0.6], 'uni', 0, 2); m.box(0.2, 0.1, 0.32, 0, 0.02, -0.08, [0.75, 0.32, 0.3], 'uni', 0, 0.8); }); // une poupée tombée en courant
      fence(m, [[7, 3.6], [5.4, 4], [3.8, 4.3], [2.2, 4.4]], g); fence(m, [[-2.6, 4.5], [-4.2, 4.2], [-5.8, 3.7]], g);
      on(m, g, -5.7, 0.4, 0.5, () => { cart(m, 0, 0, 0, 'vide'); }, 0, -0.16); bale(m, 5.6, -0.6, 0.6, g(5.6, -0.6));
      on(m, g, 5.2, 2, -0.4, () => { m.box(1, 0.62, 0.8, 0, 0, 0, PLANK, 'bois'); lid(m, 0.8, 0.9, 0.62, 0.42, THATCH, 'chaume', 0.12); m.box(0.4, 0.42, 0.06, 0, 0, 0.4, BLACK); m.tube([[0.3, 0.1, 0.5, 0.025], [0.9, 0.03, 1.1, 0.025], [1.5, 0.03, 0.9, 0.025]], IRON, 'uni', 3); });
    },
    trees: [{ species: 'chene', dx: 8, dz: -6.5, scale: 1.25 }, { species: 'chene', dx: -8, dz: -7.5, scale: 1.4 }],
  },
  // Tour blanche et rouge, lanterne à seize mètres
  phare: {
    carve: (m, g) => {
      const RED: Rgb = [0.72, 0.24, 0.2], WHITE: Rgb = [0.9, 0.88, 0.82], r = (y: number): number => 2.12 - (y / 12.6) * 0.78;
      m.covered(0.2, () => { m.tube([[0, -0.9, 0, 2.9], [0, 0.75, 0, 2.62], [0, 0.95, 0, 2.62], [0, 0.96, 0, 1.9]], OLD, 'moellon', 18); });
      for (let i = 0; i < 6; i++) m.tube([[0, 0.9 + i * 1.95, 0, r(i * 1.95)], [0, 0.9 + (i + 1) * 1.95, 0, r((i + 1) * 1.95)]], i % 2 ? RED : WHITE, 'enduit', 18);
      m.tube([[0, 12.2, 0, 1.4], [0, 12.7, 0, 2.05], [0, 12.9, 0, 2.1], [0, 12.91, 0, 0.4]], WHITE, 'enduit', 16);
      ring(14, 1.98, (x, z) => m.box(0.07, 0.85, 0.07, x, 12.9, z, IRON)); for (const y of [13.35, 13.75]) m.tube(Array.from({ length: 15 }, (_, i) => [Math.cos((i / 14) * TAU) * 1.98, y, Math.sin((i / 14) * TAU) * 1.98, 0.035] as const), IRON, 'uni', 4);
      m.cyl(0.55, 1.15, 1.15, 0, 12.9, 0, RED, 'enduit', 12); ring(8, 1.08, (x, z, a) => m.box(0.1, 1.55, 0.1, x, 13.4, z, IRON, 'uni', -a));
      m.cyl(0.2, 0.3, 0.42, 0, 13.4, 0, IRON, 'uni', 8); m.flame(0, 13.6, 0, 1.75); m.lamp(0, 14.2, 0, 7, 0); m.lamp(0, 14.2, 0, 3.2, 0);
      m.tube([[0, 14.9, 0, 1.4], [0, 15.1, 0, 1.36], [0, 15.75, 0, 0.8], [0, 16.05, 0, 0.18], [0, 16.4, 0, 0.12]], RED, 'uni', 12); m.rock(0.2, 0.2, 0.2, 0, 16.45, 0, GOLD, 'uni', 0, 3); m.cyl(0.9, 0.04, 0.01, 0, 16.6, 0, IRON);
      m.at(0, 0.95, 1.98, 0, () => { m.box(1.4, 2.3, 0.36, 0, 0, -0.1, OLD, 'enduit', 0, 0.96); m.box(1, 2, 0.3, 0, 0, 0.02, [0.28, 0.4, 0.52], 'bois'); for (const y of [0.4, 1.5]) m.box(0.9, 0.08, 0.34, 0, y, 0.02, IRON); });
      for (let i = 0; i < 4; i++) m.box(1.9, 0.26, 0.4, 0, 0.7 - i * 0.24, 2.62 + i * 0.36, PALE, 'enduit');
      for (const [y, a] of [[4.4, 0.25], [7.3, -0.3], [10.1, 0.2]]) m.at(Math.sin(a) * r(y) * 0.98, y, Math.cos(a) * r(y) * 0.98, a, () => { m.pane(0, 0, 0, 0.5, OAK, null); m.lamp(0, 0, 0.3, 0.9, 0); });
      m.box(0.05, 0.05, 0.4, 1.05, 3.15, 2.05, IRON); lantern(m, 1.05, 2.75, 2.25, 1.05, 3.6);
      // La chaise du gardien, face à la mer ; sa vareuse est restée au clou
      on(m, g, -3.6, 3.2, -0.5, () => { m.box(0.5, 0.07, 0.48, 0, 0.46, 0, PLANK, 'bois'); m.box(0.5, 0.62, 0.06, 0, 0.5, -0.22, PLANK, 'bois'); for (const a of [-1, 1]) for (const b of [-1, 1]) m.box(0.06, 0.48, 0.06, a * 0.2, 0, b * 0.18, OAK, 'bois'); m.rock(0.28, 0.07, 0.24, 0, 0.56, 0, [0.3, 0.4, 0.6], 'enduit', 0.3, 3); m.cyl(0.13, 0.05, 0.06, 0.55, 0, 0.1, [0.85, 0.82, 0.75], 'uni', 7); });
      on(m, g, 3.9, 2.6, 0.4, () => { barrel(m, 0, 0); barrel(m, 0.72, 0.2); m.at(0.2, 0.32, 0.9, 0.3, () => barrel(m, 0, 0, -0.4), RIGHT); });
      for (let i = 0; i < 4; i++) m.tube(Array.from({ length: 9 }, (_, k) => [-2.7 + Math.cos(k * 0.785) * (0.42 - i * 0.05), g(-2.7, 4.6) + 0.06 + i * 0.09, 4.6 + Math.sin(k * 0.785) * (0.42 - i * 0.05), 0.05] as const), ROPE, 'uni', 4);
      on(m, g, 6, -1, 0, () => { m.cyl(6.4, 0.11, 0.06, 0, -0.2, 0, WHITE, 'bois', 6); m.beam([-1, 5, 0], [1, 5, 0], 0.09, 0.09, OAK); pennants(m, [0, 6.1, 0], [-2.2, 0.4, 1.8], [RED, WHITE, [0.25, 0.42, 0.7], GOLD], 7, 0.3); m.at(0.7, 4.4, 0, 0, () => m.cyl(0.5, 0.26, 0.02, 0, 0, 0, BLACK, 'uni', 7)); });
      for (const [x, z, s] of [[-5.5, -3, 1.2], [5.2, 5.4, 0.9], [-6.2, 2, 0.8], [2.5, -5.6, 1.3], [-2.6, -6, 1], [7.5, 2.4, 0.7]]) crag(m, x, g(x, z), z, s, s * 1.2, [0.46, 0.46, 0.48]);
      on(m, g, -6.2, 5.6, 0.7, () => { boat(m, 0, 0.62, 0, 0, [0.55, 0.26, 0.22], 0, Math.PI - 0.12); });
    },
  },
  epave: { carve: wreck },
  // Trois abris de pêche sur pilotis, claies à poisson, filets et nasses
  cabanes: {
    carve: (m, g) => {
      const hut = (x: number, z: number, ry: number, tint: Rgb, inside: () => void): void => on(m, g, x, z, ry, () => {
        for (const a of [-1, 1]) for (const b of [-1, 1]) m.box(0.2, 3 + (b < 0 ? 0 : 0.1), 0.2, a * 1.55, -0.4, b * 1.25, BARK, 'bois');
        for (let i = 0; i < 5; i++) m.box(3.4, 0.1, 0.58, 0, 0.44, -1.25 + i * 0.61, i % 3 ? PLANK : [0.5, 0.41, 0.32], 'bois', (m.rnd() - 0.5) * 0.03);
        m.box(3.2, 1.95, 0.1, 0, 0.5, -1.28, tint, 'bois'); for (const a of [-1, 1]) m.box(0.1, 1.95, 1.5, a * 1.56, 0.5, -0.55, tint, 'bois');
        lid(m, 3.2, 2.7, 2.5, 1.35, REED, 'chaume', 0.45);
        for (const a of [-1, 1]) m.gable(2.7, 1.2, 0.1, a * 1.52, 2.45, 0, tint, 'bois', RIGHT);
        for (let i = 0; i < 2; i++) m.box(1.1, 0.12, 0.34, 0, 0.12 + i * 0.16, 1.85 - i * 0.28, PLANK, 'bois');
        m.beam([1.55, 2.3, 1.3], [1.55, 2.34, 1.75], 0.06, 0.06, OAK); lantern(m, 1.55, 1.9, 1.7, 1.05, 3.4);
        m.at(0, 0.54, 0, 0, inside);
      });
      hut(-6.6, -8.4, 0.35, [0.42, 0.55, 0.56], () => { barrel(m, -1, -0.7); creel(m, 0.7, 0, -0.8, 0.2); });
      hut(1.2, -9.4, -0.05, [0.62, 0.42, 0.34], () => { crate(m, 1, -0.7, 0.6); crate(m, 1, -0.7, 0.45, 0.6, 0.4); bench(m, -0.6, -0.8, 0); });
      hut(8.4, -7.6, -0.45, [0.6, 0.56, 0.42], () => { sack(m, -0.9, 0, -0.7); sack(m, -0.3, 0, -0.8, 0.9); barrel(m, 0.9, -0.7, 0, 0.9); });
      // Séchoirs : poisson fumé sur la braise, filets sur leurs perches
      for (const [x, z, ry] of [[5.6, 1.6, 0.3], [6.6, 4, 0.2]]) on(m, g, x, z, ry, () => { for (const e of [-1, 1]) { m.beam([e * 1.35, -0.1, -0.45], [e * 1.3, 2, 0.05], 0.1, 0.1, OAK); m.beam([e * 1.35, -0.1, 0.45], [e * 1.3, 2, -0.05], 0.1, 0.1, OAK); } m.beam([-1.6, 1.9, 0], [1.6, 1.9, 0], 0.08, 0.08, PLANK); fishes(m, 9, -1.25, 1.25, 1.9, 0); });
      on(m, g, 5.6, 1.7, 0, () => { m.cyl(0.26, 0.5, 0.42, 0, 0, 0, OLD, 'moellon', 8); m.cyl(0.03, 0.36, 0.36, 0, 0.25, 0, [1, 0.36, 0.1], 'feu', 7); m.lamp(0, 0.5, 0, 1.3, 3); });
      for (const [x, z] of [[-3.4, 3.4], [-6.6, 2.6], [-8.6, 5]]) stake(m, x, g(x, z), z, 2.3, 0.15);
      net(m, [-3.4, g(-3.4, 3.4) + 2.2, 3.4], [-6.6, g(-6.6, 2.6) + 2.2, 2.6], 1.5); net(m, [-6.6, g(-6.6, 2.6) + 2.2, 2.6], [-8.6, g(-8.6, 5) + 2.1, 5], 1.5, [0.4, 0.5, 0.46]);
      for (const [x, z] of [[-4.2, 3.4], [-5.5, 3], [-7.4, 3.7]]) m.rock(0.13, 0.13, 0.13, x, g(x, z) + 0.75, z, [0.85, 0.42, 0.22], 'uni', 0, 3);
      on(m, g, 1.4, 5.4, 1.2, () => boat(m, 0, 0.1, 0, 0, [0.26, 0.42, 0.55], 0, 0.14));
      on(m, g, -2.4, 6.4, 0.5, () => { for (const z of [-1, 1]) log(m, 0, 0, z, 0, 1.5, 0.16); boat(m, 0, 0.92, 0, 0, [0.62, 0.52, 0.36], 0, Math.PI); });
      on(m, g, 3.4, -1.6, 0.4, () => { creel(m, 0, 0, 0, 0.2); creel(m, 0.35, 0, 0.7, 1); creel(m, 0.1, 0.5, 0.35, 0.6); });
      bench(m, 3.6, 3, -2.2); lampPost(m, -2.4, -2, 0.6);
    },
  },
  // Gueule de mine sous un éperon ; les lampes sont soufflées, et deux yeux attendent au fond
  mine: {
    carve: (m, g) => {
      const ORE: Rgb = [0.2, 0.2, 0.23], ROCK: Rgb = [0.5, 0.46, 0.42];
      m.covered(0.45, () => {
        for (const [x, y, z, a, b, c] of [[-1.9, 1.2, -0.3, 1.5, 2.5, 1.7], [1.95, 1.1, -0.2, 1.5, 2.3, 1.8], [0, 3.6, -0.5, 2.1, 1.5, 1.8], [0.3, 1.8, -2.3, 2.6, 3.2, 1.4], [-1.2, 4.3, -1.2, 1.3, 1.6, 1.2]]) m.rock(a, b, c, x, y, z, ROCK, 'enduit', 0.3, 5, 0.66);
        for (const [x, z, s] of [[-3.4, 1.6, 0.8], [3.5, 1.4, 0.9], [-4.3, -1.2, 1], [4.2, -1.8, 1.1], [-3, -3.4, 1.2], [2.8, -3.8, 1]]) crag(m, x, g(x, z), z, s, s * 1.4, ROCK);
      });
      m.box(2, 2.5, 0.2, 0, 0, 0.55, BLACK);
      for (const s of [-1, 1]) m.rock(0.075, 0.05, 0.05, s * 0.17 + 0.1, 1.45, 0.7, [1, 0.78, 0.2], 'vitre', 0, 2);
      for (const [z, k] of [[2.05, 1], [1.2, 0.95]]) { for (const s of [-1, 1]) m.beam([s * 1.24 * k, -0.2, z], [s * 1.06 * k, 2.55 * k, z], 0.32, 0.32, OAK); m.beam([-1.55 * k, 2.68 * k, z], [1.55 * k, 2.68 * k, z], 0.36, 0.36, OAK); }
      for (let i = 0; i < 6; i++) m.box(0.38, 0.09, 1.9, -1 + i * 0.4, 2.86, 1.2, i % 2 ? PLANK : [0.5, 0.38, 0.27], 'bois'); for (const s of [-1, 1]) m.beam([s * 1.02, 1.9, 2.1], [s * 0.5, 2.55, 2.1], 0.16, 0.16, OAK);
      // Chevalement : la roue se voit de loin
      for (const s of [-1, 1]) { m.beam([s * 1.5, 3, 0.6], [s * 0.35, 7.6, -0.7], 0.24, 0.24, OAK); m.beam([s * 1.5, 3, -2.2], [s * 0.35, 7.6, -0.7], 0.24, 0.24, OAK); m.beam([s * 1.02, 4.9, 0.05], [s * 1.02, 4.9, -1.5], 0.14, 0.14, OAK); }
      m.beam([-1.1, 4.9, 0.1], [1.1, 4.9, 0.1], 0.16, 0.16, OAK); m.beam([-0.6, 7.5, -0.7], [0.6, 7.5, -0.7], 0.2, 0.2, OAK); m.at(0, 7.1, -0.7, RIGHT * 0.12, () => wheel(m, 1)); m.tube([[0.95, 7, -0.7, 0.03], [1.9, 3.1, -1.3, 0.03]], ROPE, 'uni', 4);
      // Voie, wagonnet, tas de minerai
      const gauge = 0.42;
      for (const s of [-1, 1]) strip(m, [1, 3, 5, 7, 9].map((z) => [s * gauge + (z > 6 ? (z - 6) * 0.12 : 0), g(0, z) + 0.13, z] as const), 0.08, 0.09, STEEL);
      for (let i = 0; i < 11; i++) { const z = 1.4 + i * 0.72; m.box(1.3, 0.09, 0.2, z > 6 ? (z - 6) * 0.12 : 0, g(0, z) + 0.01, z, OAK, 'bois', (m.rnd() - 0.5) * 0.1); }
      on(m, g, 0, 4.7, 0.02, () => { m.box(0.85, 0.75, 1.15, 0, 0.42, 0, [0.42, 0.36, 0.33], 'bois', 0, 1.25); for (const y of [0.5, 1.05]) m.box(1.1, 0.08, 1.38, 0, y, 0, IRON); for (const a of [-1, 1]) for (const b of [-1, 1]) m.at(a * 0.42 - 0.05, 0.35, b * 0.4, RIGHT, () => m.cyl(0.1, 0.2, 0.2, 0, 0, 0, IRON, 'uni', 9), RIGHT); for (let i = 0; i < 7; i++) m.rock(0.26, 0.22, 0.24, Math.cos(i * 2.4) * 0.3, 1.16 + (i % 2) * 0.12, Math.sin(i * 2.4) * 0.42, ORE, 'uni', 0.5, 3); });
      on(m, g, 3.6, 4, 0, () => { for (let i = 0; i < 9; i++) { const r = 0.75 * Math.sqrt(i / 9); m.rock(0.42, 0.34, 0.4, Math.cos(i * 2.4) * r, 0.5 - r * 0.45, Math.sin(i * 2.4) * r, i % 4 ? ORE : [0.42, 0.27, 0.2], 'enduit', 0.5, 3); } tool(m, 0.9, 0, 0.2, 0.5, -0.3, 1.2, 'pioche'); tool(m, -0.7, 0, 0.6, 1, -0.28, 1.25, 'pelle'); });
      on(m, g, -3.7, 3.7, 0.5, () => { crate(m, 0, 0, 0.7); crate(m, 0.8, 0.15, 0.55, 0, 0.3); m.at(0.05, 0.74, 0, 0.6, () => tool(m, -0.4, 0, 0, 0, 0, 1, 'pioche'), RIGHT); barrel(m, -0.8, 0.3); });
      const dead = (x: number, y: number, z: number, rz: number): void => m.at(x, y, z, 0.4, () => { m.box(0.24, 0.06, 0.24, 0, 0, 0, IRON); m.cyl(0.26, 0.09, 0.11, 0, 0.06, 0, [0.22, 0.2, 0.18], 'uni', 6); m.cyl(0.16, 0.19, 0.02, 0, 0.32, 0, IRON, 'uni', 5); }, 0, rz);
      for (const s of [-1, 1]) { m.beam([s * 1.2, 2.3, 2.1], [s * 1.2, 2.34, 2.7], 0.06, 0.06, IRON, 'uni'); dead(s * 1.2, 1.84, 2.65, 0.1 * s); } dead(1.5, g(1.5, 6.2) + 0.14, 6.2, 1.5); dead(-1.3, g(-1.3, 5.2) + 0.14, 5.2, -1.4);
      m.at(-2.6, g(-2.6, 7) - 0.1, 7, 0.2, () => { m.box(0.14, 1.5, 0.14, 0, 0, 0, OAK, 'bois'); m.box(1.2, 0.5, 0.08, 0, 1.1, 0.06, PLANK, 'bois', 0.0); m.at(0, 1.35, 0.12, 0, () => { m.box(0.5, 0.09, 0.03, 0, -0.04, 0, [0.75, 0.2, 0.16], 'uni'); }, 0, 0.785); m.at(0, 1.35, 0.12, 0, () => m.box(0.5, 0.09, 0.03, 0, -0.04, 0, [0.75, 0.2, 0.16], 'uni'), 0, -0.785); });
      lampPost(m, -5, 6.2, 0.6);
    },
  },
  // Moulin à vent : les ailes tournent (mesh à part)
  moulin: {
    carve: (m, g) => {
      m.covered(0.25, () => m.tube([[0, -0.5, 0, 2.5], [0, 0.9, 0, 2.32], [0, 1.02, 0, 2.38], [0, 1.03, 0, 2.2]], OLD, 'moellon', 16));
      m.tube([[0, 0.95, 0, 2.2], [0, 6.9, 0, 1.62]], LIME, 'enduit', 16); m.tube([[0, 6.75, 0, 1.72], [0, 7, 0, 1.78]], OAK, 'bois', 16);
      m.tube([[0, 6.85, 0, 2.15], [0, 7.05, 0, 2.05], [0, 8.1, 0, 1.45], [0, 9.1, 0, 0.62], [0, 9.6, 0, 0.05]], THATCH, 'chaume', 14); m.cyl(0.6, 0.05, 0.01, 0, 9.55, 0, IRON);
      for (let i = 0; i < 5; i++) { const a = 0.5 + i * 1.257, r = 2.24; m.beam([Math.sin(a) * r, 1, Math.cos(a) * r], [Math.sin(a) * 1.68, 6.8, Math.cos(a) * 1.68], 0.2, 0.14, OAK); }
      m.box(1.15, 1.1, 1.6, 0, 6.75, 1.35, OAK, 'bois'); m.gable(1.35, 0.6, 1.7, 0, 7.85, 1.35, OAK, 'bois'); m.at(0, 7.25, 1.9, 0, () => m.cyl(0.95, 0.17, 0.17, 0, 0, 0, IRON, 'uni', 8), RIGHT);
      m.at(0, 0, 2.12, 0, () => { m.box(1.35, 2.3, 0.3, 0, 0.1, -0.02, OAK, 'bois'); m.box(1.02, 2.06, 0.28, 0, 0.1, 0.06, PLANK, 'bois'); for (const y of [0.5, 1.6]) m.box(0.9, 0.08, 0.32, 0, y, 0.06, IRON); }); m.box(1.7, 0.24, 0.8, 0, -0.06, 2.6, PALE, 'enduit');
      for (const [y, a] of [[4.2, 0], [3, 1.3], [3, -1.35], [5.4, 0.75], [5.4, -0.8]]) { const r = 2.2 - ((y - 0.95) / 5.95) * 0.58; m.at(Math.sin(a) * r, y, Math.cos(a) * r, a, () => { m.pane(0, 0, 0, 0.5, OAK, y < 4 ? [0.26, 0.42, 0.52] : null, y < 4); m.lamp(0, 0, 0.3, 0.85, 0); }); }
      for (const s of [-1, 1]) m.beam([s * 0.35, 7, -1.6], [s * 0.1, g(0, -5.4) + 0.5, -5.4], 0.16, 0.16, OAK); m.at(0, g(0, -5.4) + 0.6, -5.4, 0, () => wheel(m, 0.45));
      m.box(0.05, 0.05, 0.35, -0.95, 2.6, 2.2, IRON); lantern(m, -0.95, 2.2, 2.4, 1.05, 3.6);
      // Meules, sacs de farine, blé en gerbes ; Jehanne se tient à l'ouest, au large des ailes
      for (const [x, z, a, l] of [[2.35, 1.75, 0.95, 0.32], [2.75, 1.05, 1.25, 0.26]]) m.at(x, g(x, z) + 0.66, z, a, () => { m.at(0, 0, -0.12, 0, () => m.cyl(0.24, 0.7, 0.7, 0, 0, 0, PALE, 'enduit', 14), RIGHT); m.at(0, 0, 0.1, 0, () => m.cyl(0.05, 0.16, 0.16, 0, 0, 0, BLACK, 'uni', 8), RIGHT); }, -l);
      for (const [x, z, s] of [[-2.7, 1.7, 1], [-2.2, 2.4, 1], [-3.2, 2.3, 0.95], [-2.65, 2.05, 1]]) sack(m, x, g(x, z) + (s === 1 && z === 2.05 ? 0.5 : 0), z, s * 1.05);
      on(m, g, -5.2, 4.4, -0.7, () => cart(m, 0, 0, 0, 'vide')); on(m, g, -5.2, 4.4, -0.7, () => { sack(m, 0, 0.72, -0.5); sack(m, -0.2, 0.72, 0.2); sack(m, 0.25, 0.72, 0.6); });
      for (const [x, z] of [[4.6, 3.8], [5.3, 4.5], [4.1, 4.8]]) on(m, g, x, z, m.rnd() * 3, () => { m.tube([[0, 0, 0, 0.34], [0, 0.5, 0, 0.2], [0, 0.75, 0, 0.24], [0, 1.2, 0, 0.42]], [0.86, 0.69, 0.32], 'chaume', 8); m.cyl(0.08, 0.22, 0.22, 0, 0.48, 0, ROPE, 'uni', 7); m.rock(0.4, 0.16, 0.4, 0, 1.2, 0, [0.92, 0.76, 0.4], 'chaume', 0.4, 3); });
      fence(m, [[7.6, 1], [7, 2.8], [6.4, 5.4], [4.8, 6.6]], g);
    },
    spin: {
      x: 0, y: 7.25, z: 2.95, ry: 0, speed: 0.55,
      carve: (m) => {
        m.at(0, 0, -0.2, 0, () => m.cyl(0.42, 0.3, 0.24, 0, 0, 0, IRON, 'uni', 8), RIGHT);
        for (let k = 0; k < 4; k++) m.at(0, 0, 0, 0, () => {
          m.box(0.2, 5.1, 0.16, 0, 0, 0, OAK, 'bois', 0, 0.6);
          m.at(0.08, 0.95, 0.02, 0.2, () => { m.box(1.08, 3.95, 0.03, 0.56, 0, 0, [0.9, 0.85, 0.73], 'uni'); for (const x of [0.38, 0.74, 1.1]) m.box(0.06, 3.95, 0.07, x, 0, 0.03, PLANK, 'bois'); for (let i = 0; i <= 6; i++) m.box(1.14, 0.06, 0.08, 0.56, i * 0.65, 0.03, PLANK, 'bois'); });
        }, 0, k * RIGHT);
      },
    },
  },
  // Enclos de pierre, grille, rangées de stèles ; la moitié des fosses s'est ouverte
  cimetiere: {
    carve: (m, g) => {
      const open: Array<readonly [number, number]> = [];
      m.covered(0.34, () => {
        for (const s of [-1, 1]) { on(m, g, s * 1.7, 7.4, 0, () => { m.box(0.9, 2.5, 0.9, 0, -0.3, 0, OLD, 'moellon', 0, 0.9); m.box(1.1, 0.2, 1.1, 0, 2.2, 0, PALE, 'enduit'); m.rock(0.32, 0.34, 0.32, 0, 2.7, 0, PALE, 'enduit', 0.05, 4); }); ruin(m, g, s * 2.2, 7.4, s * 8.4, 6.2, s > 0 ? [1.1, 1.05, 0.9, 1.1] : [1.1, 0.7, 0, 0.8], 0.42); ruin(m, g, s * 8.4, 6.2, s * 8.8, -6, s > 0 ? [1.1, 0.9, 1, 0.4, 0, 0.9] : [0.9, 1.1, 0.6, 1, 1.1, 0.7], 0.42); }
        // Édicule des seigneurs, ouvert ; le gisant n'y est plus
        m.at(0, 0, -7.2, 0, () => {
          for (let i = 0; i < 2; i++) m.box(4.4 - i * 0.6, 0.24, 3.8 - i * 0.6, 0, i * 0.2 - 0.05, 0, PALE, 'enduit');
          for (const x of [-1.45, 1.45]) for (const z of [-1.15, 1.15]) column(m, x, 0.4, z, 2.5, 0.22);
          m.box(3.7, 0.4, 3.1, 0, 3.1, 0, PALE, 'enduit'); lid(m, 3.4, 2.8, 3.5, 1.2, [0.42, 0.44, 0.47], 'tuile', 0.3); for (const s of [-1, 1]) m.gable(2.9, 1.05, 0.12, s * 1.7, 3.5, 0, OLD, 'enduit', RIGHT);
          for (const s of [-1, 1]) { m.box(0.16, 0.75, 1.9, s * 0.52, 0.38, 0, OLD, 'enduit'); m.box(1.2, 0.75, 0.16, 0, 0.38, s * 0.92, OLD, 'enduit'); } m.box(0.95, 0.05, 1.7, 0, 0.7, 0, BLACK); m.at(1, 0.42, 0.5, 0.3, () => m.box(1.1, 0.14, 1.6, 0, 0, 0, PALE, 'enduit'), 0, 0.9);
        });
        [[-6.3, 2.6, 0], [-3.9, 2.4, 2], [3.7, 2.7, 1], [6.2, 2.4, 0], [-6.4, -1.4, 1], [-3.7, -1.3, 0], [3.9, -1.2, 2], [6.4, -1.5, 0], [-5.6, -5, 2], [5.5, -4.9, 1]].forEach(([x, z, kind], i) => {
          on(m, g, x, z, (m.rnd() - 0.5) * 0.25, () => stele(m, kind), (m.rnd() - 0.5) * 0.3, (m.rnd() - 0.5) * 0.24);
          if (i % 2) on(m, g, x, z, 0, () => m.rock(0.55, 0.2, 1.05, 0, 0.04, 1.3, [0.36, 0.33, 0.22], 'enduit', 0.25, 3, 0.7)); else open.push([x, z]);
        });
      });
      for (const [x, z] of open) on(m, g, x, z, 0, () => pit(m));
      m.at(0, g(0, 7.4) + 2.35, 7.4, 0, () => { arch(m, 3.2, 0.95, 0, 0.1, 0, 0.08, 0.08, IRON, { matter: 'uni', n: 8 }); for (let i = -3; i <= 3; i++) m.cyl(0.55 + (3 - Math.abs(i)) * 0.16, 0.025, 0.02, i * 0.42, 0.05, 0, IRON, 'uni', 4); }); m.at(1.35, g(1.4, 7.4), 7.5, -1.1, () => { for (let i = 0; i < 6; i++) m.box(0.05, 1.7, 0.05, -0.1 - i * 0.22, 0.1, 0, IRON); for (const y of [0.3, 1.5]) m.box(1.3, 0.06, 0.06, -0.65, y, 0, IRON); });
      lantern(m, -1.7, 2.9, 7.4, 1.2, 3.6); tool(m, 2.2, g(2.2, 0.6), 0.6, 0.3, 0.16, 1.4, 'pelle'); candle(m, 6.5, 0.02, -0.9, 0.24); candle(m, 6.2, 0.02, -0.8, 0.16); candle(m, -3.6, 0.02, -0.7, 0.2); posy(m, 3.9, 0.02, -0.6, [[0.6, 0.44, 0.36], [0.48, 0.38, 0.3]]);
      wisp(m, -6.2, 0.55, 3.9, 0.55); wisp(m, 3.8, 0.6, 4.1, 0.5); wisp(m, 0, 1.3, -7.2, 0.7); m.lamp(0, 1.8, -5.6, 1.6, 0, true);
      on(m, g, -6.4, -1.4, 0.4, () => { m.rock(0.11, 0.11, 0.2, 0, 1.32, 0, BLACK, 'uni', 0.1, 3); m.rock(0.07, 0.07, 0.08, 0, 1.45, 0.16, BLACK, 'uni', 0, 2); m.box(0.03, 0.03, 0.12, 0, 1.43, 0.26, [0.4, 0.36, 0.3]); }); // un corbeau
    },
    trees: [{ species: 'arbre-mort', dx: 7.6, dz: -7.6, scale: 1.3 }, { species: 'arbre-mort', dx: -7.8, dz: 4.4, scale: 1.1 }],
  },
  cathedrale: { carve: cathedral },
  // La même porte de glace chaque hiver ; le voyageur d'avant y a laissé son traîneau
  arche: {
    carve: (m, g) => {
      const deep: Rgb = [0.42, 0.66, 0.86];
      m.covered(-0.75, () => {
        m.tube([[5, -0.8, 0, 2], [4.7, 1.2, 0.1, 1.65], [4.4, 3.4, 0, 1.3], [3.6, 5.6, -0.1, 1.12], [1.9, 7.2, 0, 1], [0, 7.8, 0.1, 0.92], [-2, 7.3, 0, 1.02], [-3.7, 5.7, 0.1, 1.15], [-4.5, 3.4, 0, 1.35], [-4.9, 1.2, -0.1, 1.7], [-5.2, -0.8, 0, 2.05]], ICE, 'enduit', 7);
        m.tube([[6, 0.4, 1.2, 0.7], [5.6, 2.6, 1, 0.55], [4.9, 4.8, 0.7, 0.42], [3.4, 6.8, 0.6, 0.3], [1.4, 8.4, 0.4, 0.2], [-0.4, 9, 0.2, 0.05]], [0.76, 0.9, 0.98], 'enduit', 6);
        for (const [x, z, h] of [[6.8, 1.6, 2.6], [6.3, -1.8, 3.4], [-6.9, 1.2, 3], [-6.6, -1.6, 2.4], [7.9, -0.2, 1.6], [-8, 0.2, 1.7], [3.6, 2.2, 1.1], [-3.5, 2.3, 1.3]]) shard(m, x, g(x, z) - 0.2, z, h, h > 2.5 ? deep : ICE);
        for (const [x, z, s] of [[4, -2.6, 0.9], [-4.4, -2.7, 1], [8.4, 2.8, 0.8]]) crag(m, x, g(x, z), z, s, s, [0.62, 0.68, 0.76]);
      });
      for (let i = 0; i < 15; i++) { const t = (i + 0.5) / 15, x = 4 - t * 8.1, y = 7 - (Math.abs(x) / 4.1) ** 2.6 * 2.9 - 0.15, l = 0.5 + ((i * 7) % 5) * 0.26; m.cyl(l, 0.005, 0.11, x, y - l, (m.rnd() - 0.5) * 0.7, [0.8, 0.93, 1], 'uni', 5); }
      for (const [x, z, h] of [[5.9, 2.1, 1.3], [-5.9, 2, 1.5], [4.5, 1.9, 0.8], [-4.6, 1.9, 0.7]]) { shard(m, x, g(x, z) - 0.1, z, h, [0.45, 0.82, 1], true); m.lamp(x, g(x, z) + h * 0.6, z, h * 1.35, 0, true); }
      on(m, g, 2.4, 3.6, 0.9, () => m.covered(-0.7, () => { for (const s of [-1, 1]) strip(m, [[s * 0.38, 0.12, -1], [s * 0.38, 0.1, 0.8], [s * 0.38, 0.45, 1.25]], 0.09, 0.07, PLANK, 'bois'); for (let i = 0; i < 5; i++) m.box(0.95, 0.06, 0.2, 0, 0.32, -0.85 + i * 0.4, PLANK, 'bois'); crate(m, 0, -0.4, 0.5, 0.38, 0.2); sack(m, 0.05, 0.36, 0.35, 0.8); }));
      on(m, g, -2.6, 3.4, 0, () => { banner(m, 0, 0, 0, 0.3, CLOTH.cretes, 2.6); }, 0.1, 0.16);
    },
  },
  ossements: { carve: dragon },
  // Trilithe, table d'offrande, et le petit tas de galets d'Ysolde
  autel: {
    carve: (m, g) => {
      const STONES: Rgb = [0.68, 0.65, 0.7];
      m.covered(0.45, () => {
        for (const s of [-1, 1]) m.rock(0.72, 2.35, 0.56, s * 1.75, 1.75, -3, STONES, 'enduit', 0.18, 6, 0.36); m.rock(2.75, 0.5, 0.72, 0, 4.15, -3, STONES, 'enduit', 0.16, 5, 0.36);
        for (const s of [-1, 1]) m.rock(0.36, 0.62, 0.5, s * 0.72, 0.34, -0.9, STONES, 'enduit', 0.2, 4, 0.45); m.rock(1.45, 0.2, 0.8, 0, 0.98, -0.9, STONES, 'enduit', 0.12, 5, 0.34);
        ring(6, 5.2, (x, z) => { if (z < 4) menhir(m, g, x, z, 1.7 + m.rnd() * 0.6, 0.48, STONES); }, 0.4);
      });
      for (let i = 0; i < 15; i++) { const r = 0.34 * Math.sqrt(i / 15); m.rock(0.095, 0.065, 0.085, 0.45 + Math.cos(i * 2.4) * r, 1.36 - r * 0.42, -0.85 + Math.sin(i * 2.4) * r, i % 3 ? [0.82, 0.82, 0.84] : [0.6, 0.62, 0.7], 'uni', 0.2, 2); }
      candle(m, -0.55, 1.17, -0.7, 0.26); candle(m, -0.78, 1.17, -0.95, 0.16); candle(m, -0.36, 1.17, -1.05, 0.34); m.cyl(0.13, 0.12, 0.21, -0.1, 1.17, -0.6, [0.5, 0.36, 0.5], 'uni', 8);
      for (const [x, l] of [[-0.8, 1.7], [-0.4, 1.1], [0.1, 1.4], [0.55, 0.9], [0.95, 1.6]]) strip(m, [[x, 3.75, -2.72], [x + 0.05, 3.75 - l * 0.6, -2.6], [x - 0.04, 3.75 - l, -2.7]], 0.17, 0.02, l > 1.2 ? CLOTH.landes : [0.85, 0.82, 0.88]);
      m.box(1.3, 0.05, 0.9, 0, 0.01, 0.75, REED, 'chaume'); on(m, g, 2.3, 0.7, 0, () => { m.cyl(0.26, 0.26, 0.34, 0, 0, 0, [0.6, 0.45, 0.28], 'chaume', 9); for (let i = 0; i < 5; i++) m.rock(0.09, 0.07, 0.09, Math.cos(i * 1.3) * 0.16, 0.27, Math.sin(i * 1.3) * 0.16, [0.8, 0.8, 0.84], 'uni', 0.2, 2); });
      on(m, g, -3.4, 1.9, 0.5, () => skull(m, 0, 0, 0, 0, 1.3)); wisp(m, -3.9, g(-3.9, -1.4) + 0.4, -1.4, 0.45); wisp(m, 3.6, g(3.6, -2.4) + 0.9, -2.4, 0.4);
      for (const [x, z] of [[0, 1.8], [-3, -2.6], [3.4, 1.2]]) m.lamp(x, 0.35, z, 2.4, 0, true); // la brume luit
    },
  },
  // Trois vasques de calcaire d'où déborde l'eau chaude
  sources: {
    carve: (m, g) => {
      const LIMESTONE: Rgb = [0.9, 0.84, 0.72], HOT: Rgb = [0.28, 0.74, 0.76];
      const basin = (x: number, z: number, r: number, h: number): void => on(m, g, x, z, 0, () => {
        const n = Math.round(9 + r * 2.4);
        m.tube(Array.from({ length: n + 1 }, (_, i) => { const a = (i / n) * TAU, k = 1 + Math.sin((i % n) * 2.3) * 0.07; return [Math.cos(a) * r * k, h * 0.42, Math.sin(a) * r * k, h * 0.72 + 0.08] as const; }), LIMESTONE, 'enduit', 6);
        m.cyl(0.04, r, r, 0, h * 0.72, 0, HOT, 'uni', 16); m.cyl(0.03, r * 0.55, r * 0.55, 0.1, h * 0.72 + 0.02, -0.1, [0.2, 0.62, 0.7], 'uni', 12);
        ring(Math.round(r * 3), r * 1.12, (a, b, _t, i) => { if (i % 2) m.covered(i % 4 === 1 ? -0.9 : 0, () => m.rock(0.36, 0.3, 0.32, a, h * 0.5, b, [0.66, 0.64, 0.62], 'enduit', 0.35, 3, 0.75)); }, x);
      });
      basin(-0.4, -2.2, 2.7, 0.62); basin(3.7, 0.9, 1.75, 0.4); basin(-3.6, 1.6, 1.5, 0.34);
      m.covered(-0.8, () => { for (const [x, z, a, b] of [[-2, -6, 1.7, 1.7], [0.9, -6.6, 1.9, 2.5], [3.2, -5.6, 1.3, 1.3], [-4, -4.6, 1, 1]]) m.rock(a, b, a * 0.8, x, g(x, z) + b * 0.45, z, [0.52, 0.54, 0.6], 'enduit', 0.3, 5, 0.66); });
      for (const [x, w, y, z] of [[-0.55, 0.34, 2.5, -5.5], [-0.2, 0.42, 2.7, -5.4], [0.2, 0.3, 2.3, -5.5]]) strip(m, [[x, y, z], [x, y + 0.02, z + 0.45], [x - 0.02, y * 0.55, z + 0.85], [x - 0.05, 0.42, z + 1]], w, 0.08, [0.66, 0.88, 0.92], 'chaume');
      ring(7, 0.55, (x, z) => m.rock(0.24, 0.13, 0.22, x - 0.2, 0.48, z * 0.6 - 4.25, [0.93, 0.98, 1], 'uni', 0.5, 2));
      // Le vestiaire de Halvard : patère, serviettes, tabouret, fiole
      on(m, g, 4.6, -2.6, -0.8, () => { for (const s of [-1, 1]) m.box(0.12, 1.9, 0.12, s * 0.9, -0.1, 0, OAK, 'bois'); m.box(2, 0.1, 0.1, 0, 1.65, 0, OAK, 'bois'); for (const [x, c] of [[-0.5, [0.85, 0.82, 0.74]], [0.1, CLOTH.cretes], [0.6, [0.62, 0.3, 0.24]]] as Array<[number, Rgb]>) m.box(0.42, 0.95, 0.06, x, 0.78, 0.02, c, 'uni', 0, 1.1); m.box(1.7, 0.08, 0.42, 0, 0.45, 0.35, PLANK, 'bois'); for (const s of [-1, 1]) m.box(0.09, 0.45, 0.36, s * 0.7, 0, 0.35, OAK, 'bois'); m.cyl(0.24, 0.07, 0.05, 0.5, 0.53, 0.35, [0.3, 0.55, 0.4], 'uni', 7); m.cyl(0.3, 0.17, 0.21, -1.35, 0, 0.3, PLANK, 'bois', 8); lantern(m, 0.9, 1.78, 0, 1.15, 3.4); });
      on(m, g, -5.4, 0.2, 0.6, () => { m.box(0.14, 2, 0.14, 0, -0.1, 0, OAK, 'bois'); lantern(m, 0, 1.9, 0, 1.15, 3.4); }); for (const [x, z] of [[0.6, 1.5], [0.2, 2.5], [0.9, 3.5]]) m.rock(0.5, 0.09, 0.38, x, g(x, z) + 0.05, z, [0.6, 0.6, 0.6], 'enduit', 0.2, 3, 0.6);
    },
  },
  // Un vieux tronc tordu, une lanterne par bûcheron perdu, leurs haches au pied
  lanternes: {
    carve: (m, g) => {
      const WOOD: Rgb = [0.38, 0.31, 0.26], ends: V3[] = [];
      m.covered(0.6, () => {
        m.tube([[0.1, -0.4, 0, 1.15], [0, 0.6, 0, 0.82], [0.18, 1.9, 0.05, 0.64], [-0.12, 3.1, 0, 0.58], [0.1, 4.3, 0, 0.48], [0.3, 5.6, 0.1, 0.3], [0.1, 7, 0, 0.12], [0.35, 7.9, 0, 0.02]], WOOD, 'bois', 9);
        ring(8, 1, (_x, _z, a) => { const l = 1.8 + m.rnd() * 1.5; m.tube([0, 0.3, 0.65, 1].map((t, k) => { const r = 0.55 + l * t, q = a + t * t * 0.5; return [Math.cos(q) * r, g(Math.cos(q) * r, Math.sin(q) * r) + [0.6, 0.24, 0.14, -0.15][k], Math.sin(q) * r, 0.34 - 0.28 * t] as const; }), WOOD, 'bois', 6); }, 0.2);
        ring(9, 1, (_x, _z, a0, i) => {
          const a = a0 + (m.rnd() - 0.5) * 0.4, l = 2.9 + ((i * 5) % 4) * 0.55, h = 3 + (i % 3) * 0.95, up = 1 + (i % 2) * 0.9;
          const p = (t: number, turn = 0, lift = 0): V3 => [Math.cos(a + turn) * (0.2 + l * t), h + up * Math.sin(t * 1.9) + lift, Math.sin(a + turn) * (0.2 + l * t)];
          const bough = (t: number): V3 => p(t, Math.sin(t * 5 + i) * 0.12);
          m.tube([0, 0.35, 0.7, 1].map((t) => [...bough(t), 0.26 - 0.22 * t] as const), WOOD, 'bois', 6);
          for (const [t, turn, lift] of [[0.55, 0.35, 0.7], [0.75, -0.3, 0.9]]) m.tube([[...p(t), 0.09], [...p(t + 0.22, turn * 0.6, lift * 0.6), 0.055], [...p(t + 0.4, turn, lift), 0.01]], WOOD, 'bois', 4);
          ends.push(bough(0.72)); if (i % 2) ends.push(bough(1)); if (i % 3 === 0) ends.push(bough(0.42));
        }, 0.35);
      });
      ends.forEach((p, i) => hang(m, p, Math.min(p[1] - 1.9, 0.5 + ((i * 7) % 5) * 0.42), i % 3 ? 0 : 3.4));
      ring(7, 2.9, (x, z, _a, i) => on(m, g, x, z, i, () => { if (i % 2) { m.cyl(0.46, 0.36, 0.3, 0, -0.05, 0, BARK, 'bois', 8); m.cyl(0.02, 0.28, 0.28, 0, 0.4, 0, [0.8, 0.63, 0.42], 'enduit', 8); tool(m, 0.05, 0.36, 0, i, -0.5, 0.85, 'hache'); } else { m.box(0.5, 0.42, 0.09, 0, 0, 0, PLANK, 'bois'); m.box(0.32, 0.05, 0.11, 0, 0.26, 0, OAK); posy(m, 0.4, 0, 0.2, [[0.9, 0.88, 0.8], [0.6, 0.45, 0.7]]); } }), 0.5);
      m.at(1.05, g(1.05, 1.1), 1.35, -0.7, () => { for (const s of [-1, 1]) m.box(0.07, 3.6, 0.07, s * 0.22, 0, 0, PLANK, 'bois'); for (let i = 0; i < 8; i++) m.box(0.46, 0.05, 0.06, 0, 0.35 + i * 0.42, 0, PLANK, 'bois'); }, -0.24);
      on(m, g, -4.6, 1.8, 0.4, () => { for (const [x, y] of [[-0.42, 0], [0, 0], [0.42, 0], [-0.21, 0.36], [0.21, 0.36], [0, 0.72]]) m.at(x, y + 0.2, 0, RIGHT, () => log(m, 0, -0.17, 0, 0, 2, 0.21)); }); bench(m, 4.2, 2.6, inward(4.2, 2.6));
    },
  },
  // Reine à mi-corps dans l'étang ; des bougies flottent autour d'elle
  statue: {
    carve: (m, g) => {
      const S: Rgb = [0.62, 0.64, 0.6], w = WATER_LEVEL - m.base;
      m.at(0, w - 0.85, 0, 0.16, () => {
        m.covered(0.8, () => m.tube([[0, -0.6, 0, 1.75], [0, 0.6, 0, 1.45], [0, 1.2, 0, 1.12]], S, 'enduit', 12));
        m.covered(0.45, () => {
          m.tube([[0, 1.1, 0, 1.2], [0, 1.9, 0, 0.82], [0, 2.4, 0, 0.78], [0, 3.3, 0.05, 1], [0, 4, 0, 1.02], [0, 4.5, 0, 0.72], [0, 4.75, 0, 0.36], [0, 5.2, 0, 0.32]], S, 'enduit', 12);
          for (let i = 0; i < 9; i++) { const a = i * 0.7; m.tube([[Math.cos(a) * 0.8, 2.1, Math.sin(a) * 0.8, 0.1], [Math.cos(a) * 1.2, 1.1, Math.sin(a) * 1.2, 0.14], [Math.cos(a) * 1.6, 0.3, Math.sin(a) * 1.6, 0.18]], S, 'enduit', 5); } // plis
          m.tube([[-0.92, 4.1, 0, 0.34], [-1.45, 3.4, 0.45, 0.27], [-1.15, 3.3, 1.35, 0.2], [-0.35, 3.62, 1.3, 0.17]], S, 'enduit', 7); m.rock(0.24, 0.17, 0.2, -0.24, 3.66, 1.24, S, 'enduit', 0.1, 4); // main sur le cœur
          m.tube([[0.92, 4.1, 0, 0.34], [1.75, 4.5, 0.4, 0.26], [1.95, 5.6, 0.85, 0.19], [1.9, 6.1, 1, 0.13]], S, 'enduit', 7); m.tube([[1.9, 6.05, 1, 0.1], [1.9, 6.2, 1, 0.42], [1.9, 6.32, 1, 0.46], [1.9, 6.26, 1, 0.1]], S, 'enduit', 9); // vasque levée
          m.rock(0.56, 0.74, 0.6, 0, 5.72, 0.1, [0.74, 0.76, 0.71], 'enduit', 0.02, 7, 0.86); m.box(0.14, 0.34, 0.2, 0, 5.52, 0.62, [0.74, 0.76, 0.71], 'enduit', 0, 0.5);
          for (const s of [-1, 1]) { m.tube([[s * 0.06, 6.36, -0.16, 0.26], [s * 0.5, 5.95, -0.2, 0.24], [s * 0.68, 5.1, -0.14, 0.23], [s * 0.86, 4.2, 0.3, 0.18], [s * 0.74, 3.4, 0.74, 0.05]], [0.55, 0.57, 0.53], 'enduit', 6); m.box(0.2, 0.06, 0.06, s * 0.22, 5.76, 0.66, [0.34, 0.36, 0.34]); }
          m.box(0.24, 0.06, 0.06, 0, 5.33, 0.64, [0.42, 0.42, 0.4]);
        });
        m.tube(Array.from({ length: 13 }, (_, i) => [Math.cos((i / 12) * TAU) * 0.62, 6.12, 0.04 + Math.sin((i / 12) * TAU) * 0.64, 0.07] as const), GOLD, 'uni', 4); ring(7, 0.62, (x, z, _a, i) => m.cyl(i === 3 ? 0.7 : 0.45, 0.09, 0.01, x, 6.14, z + 0.04, GOLD, 'uni', 4), -0.32);
        m.flame(1.9, 6.24, 1, 0.8, true); m.lamp(1.9, 6.6, 1, 2.6, 0, true);
        // Le héron du diadème
        m.at(-0.1, 6.55, -0.3, -0.9, () => { m.rock(0.17, 0.15, 0.32, 0, 0.42, 0, [0.88, 0.9, 0.92], 'uni', 0.1, 3); m.tube([[0, 0.48, 0.24, 0.07], [0, 0.78, 0.34, 0.045], [0, 0.98, 0.26, 0.045], [0, 1.02, 0.42, 0.05]], [0.88, 0.9, 0.92], 'uni', 5); m.beam([0, 1.02, 0.42], [0, 0.97, 0.78], 0.045, 0.04, GOLD, 'uni'); for (const s of [-1, 1]) m.box(0.025, 0.4, 0.025, s * 0.06, 0, 0, [0.4, 0.36, 0.3]); });
      });
      m.covered(0.7, () => { for (const [x, z, h, r] of [[4.6, -2.4, 2.4, 0.42], [-4.8, -1.6, 1.3, 0.42], [-3.2, -4.6, 3.1, 0.42]]) m.at(x, g(x, z) - 0.2, z, 0, () => column(m, 0, 0, 0, h + 0.9, r, h > 3, S)); m.at(3.6, w + 0.1, 3.4, 0.6, () => m.tube([[-1.31, -0.15, 0, 0.02], [-1.3, -0.15, 0, 0.42], [1.4, 0.1, 0, 0.4], [1.41, 0.1, 0, 0.02]], S, 'enduit', 9)); });
      ring(6, 1, (_x, _z, a, i) => { const r = 2.6 + (i % 3) * 1.05; m.at(Math.cos(a) * r, w + 0.02, Math.sin(a) * r, 0, () => { m.cyl(0.04, 0.26, 0.24, 0, 0, 0, [0.4, 0.55, 0.28], 'uni', 7); candle(m, 0, 0.04, 0, 0.14); }); }, 0.6);
    },
  },
  // Vigie de bois : longue-vue, brasero et pavillons
  belvedere: {
    carve: (m, g) => {
      const H = 5.6;
      for (const a of [-1, 1]) for (const b of [-1, 1]) { m.box(0.6, 0.4, 0.6, a * 1.32, -0.15, b * 1.32, OLD, 'moellon'); m.beam([a * 1.32, 0.1, b * 1.32], [a * 1.02, H, b * 1.02], 0.24, 0.24, OAK); m.box(0.16, 2.7, 0.16, a * 1.45, H, b * 1.45, OAK, 'bois'); }
      for (const y of [0.5, 3]) for (const s of [-1, 1]) { const w = 1.3 - y * 0.05, v = w - 0.12; m.beam([-w, y, s * w], [v, y + 2.2, s * v], 0.09, 0.14, PLANK); m.beam([w, y, s * w], [-v, y + 2.2, s * v], 0.09, 0.14, PLANK); m.beam([s * w, y, -w], [s * v, y + 2.2, v], 0.14, 0.09, PLANK); }
      for (let i = 0; i < 9; i++) m.box(3.7, 0.12, 0.38, 0, H, -1.6 + i * 0.4, i % 3 ? PLANK : [0.52, 0.4, 0.28], 'bois'); for (const s of [-1, 1]) m.box(0.2, 0.22, 3.7, s * 1.1, H - 0.22, 0, OAK, 'bois');
      for (const s of [-1, 1]) for (const y of [0.5, 0.95]) { m.box(3.1, 0.09, 0.08, 0, H + y, s * 1.45, PLANK, 'bois'); m.box(0.08, 0.09, 3.1, s * 1.45, H + y, 0, PLANK, 'bois'); }
      m.hip(3.1, 3.1, H + 2.7, 1.5, CLOTH.falaises, 'tuile', OAK, 0.35); banner(m, 0, H + 4, 0, 0.5, CLOTH.falaises, 2.3);
      m.at(0.35, 0, 1.75, 0, () => { for (const s of [-1, 1]) m.box(0.09, H + 0.9, 0.09, s * 0.26, 0, 0, PLANK, 'bois'); for (let i = 0; i < 12; i++) m.box(0.5, 0.06, 0.07, 0, 0.35 + i * 0.45, 0, PLANK, 'bois'); }, -0.09);
      m.at(-0.7, H + 0.12, 0.6, 0.35, () => { for (let i = 0; i < 3; i++) m.beam([Math.cos(i * 2.1) * 0.35, 0, Math.sin(i * 2.1) * 0.35], [0, 1, 0], 0.05, 0.05, OAK); m.at(0, 1.05, -0.45, 0, () => { m.cyl(0.65, 0.07, 0.09, 0, 0, 0, GOLD, 'uni', 8); m.cyl(0.55, 0.1, 0.11, 0, 0.62, 0, [0.42, 0.28, 0.18], 'uni', 8); }, RIGHT - 0.12); });
      lantern(m, 0.6, H + 2.1, 0, 1.7, 0); m.lamp(0, H + 1.6, 1.4, 2.4, 0); brazier(m, -3.2, g(-3.2, 2.2), 2.2, 1);
      on(m, g, 7, 3.6, 0, () => m.cyl(4, 0.1, 0.06, 0, -0.3, 0, OAK, 'bois', 6)); pennants(m, [1.45, H + 2.6, 1.45], [7, g(7, 3.6) + 3.6, 3.6], [CLOTH.falaises, [0.92, 0.88, 0.8], CLOTH.cretes, [0.8, 0.28, 0.22]], 11, 0.6);
      // Table des cartes, banc face au large, cairn de l'autre île
      table(m, 3.6, g(3.6, -1.6), -1.6, -0.5, 1.5, 0.95, () => { m.box(1.1, 0.02, 0.7, 0, 0, 0, PAPER, 'uni', 0.1); m.rock(0.2, 0.02, 0.14, 0.15, 0.03, 0.05, [0.5, 0.62, 0.4], 'uni', 0.6, 3); m.rock(0.09, 0.02, 0.07, -0.35, 0.03, 0.22, [0.75, 0.4, 0.3], 'uni', 0.6, 2); m.cyl(0.12, 0.08, 0.08, 0.62, 0, -0.3, GOLD, 'uni', 7); });
      bench(m, -4.6, 5, 0); crate(m, -3.3, -1.8, 0.65, g(-3.3, -1.8), 0.4); barrel(m, -2.7, -2.7, g(-2.7, -2.7));
      on(m, g, 3.4, 5.6, 0, () => { for (let i = 0; i < 7; i++) m.rock(0.46 - i * 0.055, 0.18, 0.42 - i * 0.05, (m.rnd() - 0.5) * 0.12, 0.12 + i * 0.27, 0, PALE, 'enduit', 0.3, 3); });
    },
  },
  // Le plancher est dans DECK_WORK : ici l'embarcadère, sa cloche, et le bac coulé
  ponton: {
    carve: (m, g) => {
      const w = WATER_LEVEL - m.base;
      on(m, g, 5.2, -8, -0.3, () => {
        for (const a of [-1, 1]) for (const b of [-1, 1]) m.box(0.17, 2.6, 0.17, a * 1.5, -0.2, b * 0.8, OAK, 'bois');
        m.box(3.1, 1.7, 0.09, 0, 0.45, -0.84, [0.42, 0.52, 0.56], 'bois'); lid(m, 3.1, 1.9, 2.3, 0.95, REED, 'chaume', 0.4); bench(m, 0, -0.35, 0);
        m.box(0.8, 0.6, 0.05, -0.8, 1.3, -0.76, PAPER); m.box(0.5, 0.06, 0.07, -0.8, 1.62, -0.76, [0.62, 0.2, 0.18]); lantern(m, 1.3, 1.75, 0.55, 1.05, 3.4);
      });
      on(m, g, -3, -7.4, 0.3, () => { for (const s of [-1, 1]) m.beam([s * 0.75, -0.2, 0], [s * 0.6, 2.5, 0], 0.16, 0.16, OAK); m.beam([-0.95, 2.45, 0], [0.95, 2.45, 0], 0.18, 0.18, OAK); m.tube([[0, 2.35, 0, 0.05], [0, 2.2, 0, 0.17], [0, 1.95, 0, 0.24], [0, 1.72, 0, 0.36]], [0.66, 0.5, 0.24], 'uni', 9); m.tube([[0, 1.75, 0, 0.02], [0.05, 1.05, 0, 0.02]], ROPE, 'uni', 3); });
      m.at(-6.2, w - 0.2, 12.4, 0.5, () => { // le bac
        for (let i = 0; i < 9; i++) if (i !== 5) m.box(3.2, 0.14, 0.5, 0, 0, -2.4 + i * 0.58, [0.46, 0.42, 0.36], 'bois', (m.rnd() - 0.5) * 0.06);
        for (const s of [-1, 1]) { m.box(0.2, 0.55, 5.4, s * 1.6, -0.1, 0, [0.4, 0.34, 0.28], 'bois'); for (const z of [-2.3, 0, 2.3]) m.box(0.12, 1.2, 0.12, s * 1.6, 0.3, z, OAK, 'bois'); m.beam([s * 1.6, 1.45, -2.3], [s * 1.6, 1.45, s > 0 ? 2.3 : 0], 0.09, 0.09, PLANK); }
      }, 0.12, 0.16);
      for (const [x, z, h] of [[-2.8, 9.6, 1], [-3.2, 14, 0.8], [4.4, 8.6, 0.7], [4, 13, 1.1]]) stake(m, x, Math.max(g(x, z), w - 0.8), z, h + 0.9, 0.2);
      lampPost(m, 2.6, -9.4, -0.3); on(m, g, -5.4, -5.6, 0.4, () => { m.at(0, 0.1, 0, 0, () => m.cyl(0.12, 0.42, 0.42, 0, 0, 0, ROPE, 'chaume', 10)); crate(m, 0.9, 0.3, 0.6); });
    },
  },
  // Aiguille gravée : les runes ne luisent que la nuit, et les flammes des mâts fuient toutes Valombre
  obelisque: {
    carve: (m, g) => {
      m.covered(0.35, () => { for (const [w, h, y] of [[4.2, 0.45, -0.25], [3.2, 0.36, 0.2], [2.3, 0.6, 0.55]]) m.box(w, h, w, 0, y, 0, OLD, 'moellon', 0, 0.96); });
      const w = (y: number): number => 1.36 - (y / 8.6) * 0.52;
      for (const [a, b] of [[0, 3], [3.03, 6], [6.03, 8.6]]) m.box(w(a), b - a, w(a), 0, 1.15 + a, 0, DARK, 'enduit', 0, w(b) / w(a));
      m.box(0.86, 1.1, 0.86, 0, 9.75, 0, GOLD, 'uni', 0, 0.02);
      for (let f = 0; f < 4; f++) m.at(0, 0, 0, f * RIGHT, () => {
        for (let i = 0; i < 6; i++) {
          const y = 2.2 + i * 1.15, z = w(y - 1.15) / 2 - 0.02, k = (i * 5 + f * 3) % 4;
          m.box(0.07, 0.62, 0.05, k % 2 ? -0.14 : 0, y, z, RUNE, 'vitre'); m.at(0, y + [0.5, 0.3, 0.12, 0.42][k], z, 0, () => m.box(0.4, 0.07, 0.05, 0, 0, 0, RUNE, 'vitre'), 0, [0.5, -0.5, 0, 0.7][k]);
          if (k > 1) m.box(0.07, 0.3, 0.05, 0.15, y + 0.05, z, RUNE, 'vitre');
        }
      });
      m.lamp(0, 3.4, 0, 2.7, 0, true); m.lamp(0, 6.6, 0, 2.4, 0, true); m.lamp(0, 10.3, 0, 1.8, 0, true);
      ring(6, 5, (x, z, _a, i) => on(m, g, x, z, 0, () => {
        m.covered(0.4, () => m.rock(0.5, 0.42, 0.45, 0, 0.12, 0, OLD, 'enduit', 0.3, 4, 0.6)); m.cyl(3.1, 0.07, 0.04, 0, 0.3, 0, IRON, 'uni', 5); m.rock(0.09, 0.09, 0.09, 0, 3.42, 0, GOLD, 'uni', 0, 2);
        const [dx, dz] = [-0.83, 0.55], s = 0.9 + m.rnd() * 0.5; // vent de Valombre
        strip(m, [[0, 3.2, 0], [dx * 0.6 * s, 3.12, dz * 0.6 * s], [dx * 1.3 * s, 3.28, dz * 1.3 * s], [dx * 2 * s, 3.1, dz * 2 * s]], 0.03, 0.28 - (i % 2) * 0.06, i % 2 ? CLOTH.landes : [0.86, 0.82, 0.9]);
      }), 0.3);
      for (const [x, z, s] of [[2.8, 3, 0.5], [-3.2, 2.2, 0.4]]) m.rock(s, s * 0.6, s * 1.4, x, g(x, z) + s * 0.2, z, DARK, 'enduit', 0.3, 4, 0.5); posy(m, -0.8, 1.15, 0.95, BLOOMS); candle(m, 0.9, 1.15, 0.9, 0.2);
    },
  },
  // Le feu couve encore ; le poteau de Rowan porte ses entailles
  bivouac: {
    carve: (m, g) => {
      cauldron(m, 0, 0, -1.3); tent(m, 4.2, 0, -3.9, inward(4.2, -2.6), CLOTH.lisiere); tent(m, -4.2, 0, -4.1, inward(-4.2, -2.8), [0.62, 0.45, 0.3], 2.4, 2.7, 1.8);
      for (const [x, z, a] of [[2.2, -0.4, -0.5], [-2.3, -0.5, 0.5], [0.2, 1, 0]]) log(m, x, 0, z, a + (Math.abs(x) > 1 ? RIGHT : 0), 1.8, 0.24);
      m.at(-2.9, 0, 2.2, 0.35, () => { // le poteau aux entailles
        m.box(0.4, 2.3, 0.34, 0, -0.2, 0, [0.62, 0.47, 0.32], 'bois', 0, 0.92); skull(m, 0, 2.05, 0.05, 0, 1.15, TUSK);
        for (let i = 0; i < 17; i++) m.at(-0.13 + (i % 5) * 0.055, 1.62 - Math.floor(i / 5) * 0.3, 0.17, 0, () => m.box(0.022, 0.2, 0.02, 0, 0, 0, MUD), 0, i % 5 === 4 ? 0.9 : 0);
      });
      on(m, g, 4.6, 1.8, -0.9, () => { // peau tendue
        for (const s of [-1, 1]) m.beam([s * 0.95, -0.2, 0], [s * 0.85, 2.1, 0], 0.11, 0.11, OAK); for (const y of [0.35, 1.95]) m.beam([-1.05, y, 0], [1.05, y, 0], 0.09, 0.09, OAK);
        m.rock(0.66, 0.7, 0.04, 0, 1.15, 0, [0.46, 0.33, 0.23], 'enduit', 0.35, 5, 0.6); for (const [x, y] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) m.tube([[x * 0.5, 1.15 + y * 0.5, 0, 0.015], [x * 0.88, 1.15 + y * 0.72, 0, 0.015]], ROPE, 'uni', 3);
      });
      on(m, g, -4.9, -0.8, 1.2, () => { for (const s of [-1, 1]) m.box(0.1, 1.7, 0.1, s * 0.9, -0.1, 0, OAK, 'bois'); m.box(2, 0.08, 0.08, 0, 1.55, 0, OAK, 'bois'); for (let i = 0; i < 6; i++) m.box(0.16, 0.5 + (i % 2) * 0.12, 0.05, -0.7 + i * 0.28, 0.95 - (i % 2) * 0.12, 0, [0.56, 0.26, 0.2], 'enduit', 0, 1.2); });
      m.at(2.6, 0, 3, 0.5, () => { m.cyl(0.55, 0.36, 0.32, 0, 0, 0, OAK, 'bois', 9); tool(m, 0.05, 0.5, 0, 0.4, -0.5, 0.95, 'hache'); }); crate(m, 1.9, -4.2, 0.6, 0, 0.3); barrel(m, 1.2, -4.6);
      m.at(1.9, 0.6, -4.2, 0.2, () => { m.tube([[0, 0, 0, 0.09], [0.05, 0.7, -0.1, 0.1]], [0.42, 0.28, 0.18], 'uni', 7); for (let i = 0; i < 4; i++) m.beam([0.05, 0.6, -0.1], [0.02 + i * 0.03, 0.95, -0.14 + (i % 2) * 0.06], 0.03, 0.03, PAPER, 'uni'); }); m.tube([[1.25, 0.05, -3.8, 0.03], [1.5, 0.75, -3.9, 0.035], [1.35, 1.5, -4.1, 0.02]], PLANK, 'uni', 4);
      on(m, g, 5.8, -0.6, 0.6, () => { m.box(0.14, 2.2, 0.14, 0, -0.2, 0, OAK, 'bois'); m.beam([0, 1.95, 0], [-0.5, 2, 0], 0.07, 0.07, OAK); lantern(m, -0.46, 1.6, 0, 1.1, 3.4); });
      m.rock(0.5, 0.05, 0.75, -1.2, 0.03, 3.6, [0.42, 0.32, 0.24], 'enduit', 0.4, 4); bone(m, [1, 0.06, 2.6], [1.6, 0.06, 2.9]); bone(m, [1.3, 0.05, 2.9], [1.9, 0.05, 2.6], 0.045);
    },
  },
};

// ── Avant-postes : un camp par région ; le PNJ se tient au centre, dégagé au sud ───────────────────────────────────

/** Râtelier : lances et haches contre une barre. */
const rack = (m: Mason, x: number, y: number, z: number, ry: number, arms: ReadonlyArray<'hache' | 'lance' | 'pelle' | 'pioche'>): void => m.at(x, y, z, ry, () => {
  const w = arms.length * 0.34 + 0.3;
  for (const s of [-1, 1]) m.box(0.11, 1.25, 0.11, (s * w) / 2, -0.1, 0, OAK, 'bois'); m.box(w + 0.2, 0.1, 0.14, 0, 1, 0, OAK, 'bois');
  arms.forEach((a, i) => tool(m, (i - (arms.length - 1) / 2) * 0.34, 0, 0.42, 0, -0.32, a === 'lance' ? 2.1 : 1.3, a));
});
/** Lanterne au bout d'une potence. */
const gallows = (m: Mason, x: number, y: number, z: number, ry: number, h = 2.7): void => m.at(x, y, z, ry, () => { m.box(0.16, h + 0.2, 0.16, 0, -0.2, 0, OAK, 'bois', 0, 0.8); m.beam([0, h - 0.12, -0.1], [0, h - 0.06, 0.75], 0.09, 0.09, OAK); m.beam([0, h - 0.6, 0], [0, h - 0.12, 0.45], 0.07, 0.07, OAK); hang(m, [0, h - 0.1, 0.66], 0.12, 3.8); });

const POSTS: Record<ZoneId, Decor> = {
  // Perrin : tente verte à l'écart des routes, portique aux crânes de sangliers à l'entrée de la chasse
  lisiere: {
    carve: (m, g) => {
      tent(m, -4.6, 0, -4.6, inward(-4.6, -3.6), CLOTH.lisiere); banner(m, -2.1, 0, -3, 0.2, CLOTH.lisiere, 3.6);
      table(m, -2.9, 0, -1.3, 1.1, 1.4, 0.85, () => { m.box(0.95, 0.02, 0.62, 0, 0, 0, PAPER, 'uni', 0.1); m.rock(0.14, 0.02, 0.1, -0.1, 0.03, 0, CLOTH.lisiere, 'uni', 0.6, 2); m.cyl(0.05, 0.08, 0.08, 0.36, 0.02, 0.12, GOLD, 'uni', 7); m.beam([-0.4, 0.05, 0.2], [0.1, 0.05, 0.28], 0.05, 0.02, STEEL, 'uni'); });
      for (const z of [-3.2, 2]) { m.box(0.24, 3.4, 0.24, 6, -0.3, z, OAK, 'bois', 0, 0.85); m.beam([6, 2.2, z], [6, 3, z + (z < 0 ? 0.8 : -0.8)], 0.12, 0.12, OAK); } m.beam([6, 3.05, -3.7], [6, 3.05, 2.5], 0.2, 0.24, OAK);
      for (const z of [-1.7, -0.6, 0.5]) m.at(5.85, z === -0.6 ? 2.35 : 2.5, z, -RIGHT, () => skull(m, 0, 0, 0, 0, z === -0.6 ? 1.5 : 1.1, TUSK));
      m.fire(4, 5, 0, 0.9); log(m, 5.4, 0, 5.4, 1.2, 1.5, 0.22); log(m, 3.6, 0, 6.4, 0.2, 1.5, 0.22);
      // Mirador
      on(m, g, 5.4, -6.8, 0.35, () => {
        for (const a of [-1, 1]) for (const b of [-1, 1]) m.beam([a * 0.95, -0.2, b * 0.95], [a * 0.72, 4.1, b * 0.72], 0.17, 0.17, BARK);
        for (let i = 0; i < 5; i++) m.box(1.95, 0.1, 0.36, 0, 3.1, -0.76 + i * 0.38, PLANK, 'bois'); for (const s of [-1, 1]) { m.box(1.7, 0.09, 0.08, 0, 3.8, s * 0.78, PLANK, 'bois'); m.box(0.08, 0.09, 1.7, s * 0.78, 3.8, 0, PLANK, 'bois'); }
        lid(m, 1.7, 1.7, 4.05, 0.85, CLOTH.lisiere, 'uni', 0.2);
        m.at(0, 0, 1.55, 0, () => { for (const s of [-1, 1]) m.box(0.07, 3.3, 0.07, s * 0.24, 0, 0, PLANK, 'bois'); for (let i = 0; i < 7; i++) m.box(0.5, 0.05, 0.06, 0, 0.35 + i * 0.42, 0, PLANK, 'bois'); }, -0.2);
      });
      crate(m, -6.4, -2.4, 0.62, 0, 0.3); sack(m, -6.1, 0, -1.5); gallows(m, 3.6, 0, 2.4, 2.4);
    },
  },
  // Tomas : palissade d'épieux, étagère des lanternes qu'il rallume chaque soir
  'bois-sombres': {
    carve: (m, g) => {
      m.covered(0.45, () => ring(17, 5.7, (x, z, _a, i) => on(m, g, x, z, i, () => { const h = 2.5 + (i % 3) * 0.22; m.tube([[0, -0.4, 0, 0.23], [0, h, 0, 0.21], [0, h + 0.5, 0, 0.015]], BARK, 'chaume', 6); }), Math.PI * 1.02, Math.PI * 1.02));
      for (const y of [0.9, 1.9]) strip(m, Array.from({ length: 9 }, (_, i) => { const a = Math.PI * 1.03 + (i / 8) * Math.PI * 0.94; return [Math.cos(a) * 5.42, y, Math.sin(a) * 5.42] as const; }), 0.1, 0.14, OAK, 'bois');
      // Guérite adossée, sa litière dessous
      m.at(-2.7, 0, -3.5, 0.32, () => { for (const s of [-1, 1]) { m.box(0.17, 2.2, 0.17, s * 1.35, -0.1, 0.9, OAK, 'bois'); m.box(0.17, 2.9, 0.17, s * 1.35, -0.1, -0.7, OAK, 'bois'); } m.covered(0.6, () => m.beam([0, 2.12, 1.25], [0, 2.95, -1.05], 3.3, 0.2, THATCH, 'chaume')); m.box(2.2, 0.3, 0.9, 0, 0, -0.35, OAK, 'bois'); m.rock(1, 0.14, 0.42, 0, 0.36, -0.35, CLOTH['bois-sombres'], 'enduit', 0.15, 3, 0.6); });
      m.at(2.9, 0, -3.4, -0.4, () => { for (const y of [0.45, 1.25]) m.box(1.9, 0.08, 0.45, 0, y, 0, PLANK, 'bois'); for (const s of [-1, 1]) m.box(0.1, 1.75, 0.42, s * 0.92, -0.1, 0, OAK, 'bois'); for (const [x, y, p] of [[-0.6, 0.53, 0], [0.05, 0.53, 0], [0.62, 0.53, 0], [-0.35, 1.33, 3.6], [0.4, 1.33, 0]]) lantern(m, x, y, 0, 1, p); });
      brazier(m, -3.3, 0, 0.9, 0.95); rack(m, 4.7, 0, -1, -1.3, ['lance', 'hache', 'lance', 'hache']); banner(m, 0.4, 0, -4.4, 0, CLOTH['bois-sombres'], 3.9);
      m.at(-1.2, 0.05, -2.3, 0.3, () => { m.at(0, 0.45, 0, 0, () => { m.cyl(0.09, 0.46, 0.42, 0, 0, 0, CLOTH['bois-sombres'], 'bois', 12); m.cyl(0.14, 0.12, 0.08, 0, 0.05, 0, STEEL, 'uni', 7); }, RIGHT - 0.25); });
      on(m, g, -4.9, 3, 0.5, () => { for (const [x, y] of [[-0.42, 0], [0, 0], [0.42, 0], [-0.21, 0.36], [0.21, 0.36], [0, 0.72]]) m.at(x, y + 0.2, 0, RIGHT, () => log(m, 0, -0.17, 0, 0, 1.7, 0.21)); }); skull(m, 4.61, 2.88, -3.32, -0.5, 1.2);
    },
  },
  // Ysolde : borie de pierres sèches coiffée de bruyère, carillon d'os, galets comptés
  landes: {
    carve: (m, g) => {
      m.at(-3.7, 0, -4.4, inward(-3.7, -4.4) * 0.6, () => {
        m.covered(0.35, () => { m.tube([[0, -0.4, 0, 2.15], [0, 0.8, 0, 2.05], [0, 1.75, 0, 1.85]], OLD, 'moellon', 13); m.tube([[0, 1.5, 0, 2.5], [0, 2.3, 0, 1.85], [0, 3.2, 0, 0.9], [0, 3.75, 0, 0.28], [0, 3.95, 0, 0.05]], [0.55, 0.42, 0.42], 'chaume', 13); });
        m.box(1.25, 1.75, 0.3, 0, 0, 1.98, OLD, 'enduit', 0, 0.9); m.box(0.85, 1.5, 0.32, 0, 0, 2.02, BLACK); strip(m, [[0.2, 1.5, 2.2], [0.24, 0.8, 2.26], [0.18, 0.08, 2.24]], 0.5, 0.03, CLOTH.landes); m.lamp(-0.2, 0.8, 2.3, 1, 0);
      });
      cauldron(m, 3, 0, -2);
      m.at(4.6, 0, -4.7, -0.5, () => { m.covered(0.4, () => m.rock(0.6, 2, 0.42, 0, 1.4, 0, OLD, 'enduit', 0.22, 5, 0.42)); strip(m, [[0.25, 2.5, 0.42], [0.3, 1.8, 0.5], [0.22, 1.1, 0.42]], 0.2, 0.02, CLOTH.landes); });
      // Herbes qui sèchent, carillon d'os
      on(m, g, 5, 0.6, -1.3, () => { for (const s of [-1, 1]) m.box(0.11, 1.95, 0.11, s * 1.1, -0.1, 0, OAK, 'bois'); m.box(2.5, 0.08, 0.08, 0, 1.75, 0, OAK, 'bois'); for (let i = 0; i < 6; i++) m.tube([[-0.9 + i * 0.36, 1.72, 0, 0.03], [-0.9 + i * 0.36, 1.45, 0, 0.13], [-0.9 + i * 0.36, 1.15 - (i % 2) * 0.15, 0, 0.06]], ([[0.45, 0.55, 0.25], CLOTH.landes, [0.72, 0.6, 0.28]] as Rgb[])[i % 3], 'chaume', 6); });
      on(m, g, -5.6, 0.8, 1, () => { m.tube([[0, -0.2, 0, 0.09], [0.05, 1.6, 0, 0.07], [0.5, 2.5, 0, 0.05], [1.2, 2.7, 0, 0.03]], BARK, 'bois', 5); for (let i = 0; i < 4; i++) { const x = 0.55 + i * 0.2; m.tube([[x, 2.5, 0, 0.01], [x, 2.1, 0, 0.01]], ROPE, 'uni', 3); bone(m, [x, 2.1, 0], [x, 1.7 - (i % 2) * 0.12, 0], 0.03); } });
      m.at(-2.1, 0, -1.7, 0.5, () => { m.cyl(0.4, 0.3, 0.36, 0, 0, 0, [0.6, 0.45, 0.28], 'chaume', 9); for (let i = 0; i < 6; i++) m.rock(0.1, 0.08, 0.09, Math.cos(i * 1.1) * 0.2, 0.42, Math.sin(i * 1.1) * 0.2, [0.82, 0.82, 0.85], 'uni', 0.2, 2); }); for (let i = 0; i < 7; i++) m.rock(0.08, 0.06, 0.08, -1.7 + i * 0.22, 0.05, -2.5, [0.82, 0.82, 0.85], 'uni', 0.2, 2);
      bench(m, 2, 0.0001, -1.57); stake(m, -3.6, g(-3.6, 2.6), 2.6, 1.5, 0.15); m.rock(0.13, 0.13, 0.24, -3.6, 1.55, 2.6, BLACK, 'uni', 0.1, 3); m.rock(0.08, 0.08, 0.1, -3.6, 1.72, 2.8, BLACK, 'uni', 0, 2); banner(m, 1.6, 0, -4.2, 0, CLOTH.landes, 3.3);
    },
  },
  // Cael : mur coupe-vent, longue-vue, mât aux signaux
  falaises: {
    carve: (m, g) => {
      m.covered(0.2, () => ring(9, 5.2, (x, z, a, i) => on(m, g, x, z, RIGHT - a, () => { const h = 1.35 - Math.abs(i - 4) * 0.1; m.box(1.75, h + 0.3, 0.6, 0, -0.3, 0, OLD, 'moellon', 0, 0.96); m.rock(0.5, 0.2, 0.35, 0.3, h, 0, PALE, 'enduit', 0.4, 3); }), Math.PI * 0.98, Math.PI * 1.02));
      tent(m, -3.1, 0, -3.2, 0.55, CLOTH.falaises, 2.6, 2.6);
      m.at(2.1, 0, -1.7, 2.6, () => { for (let i = 0; i < 3; i++) m.beam([Math.cos(i * 2.1) * 0.5, 0, Math.sin(i * 2.1) * 0.5], [0, 1.25, 0], 0.06, 0.06, OAK); m.at(0, 1.3, -0.55, 0, () => { m.cyl(0.75, 0.08, 0.1, 0, 0, 0, GOLD, 'uni', 9); m.cyl(0.65, 0.11, 0.13, 0, 0.7, 0, [0.45, 0.28, 0.18], 'uni', 9); }, RIGHT - 0.16); });
      m.at(3.9, 0, -3.8, 0, () => { m.covered(0.2, () => crag(m, 0, -0.1, 0, 0.6, 0.7)); m.cyl(6.6, 0.12, 0.06, 0, 0, 0, OAK, 'bois', 7); m.beam([-1, 5.4, 0], [1, 5.4, 0], 0.09, 0.09, OAK); strip(m, [[0.55, 5.35, 0], [0.55, 4.6, 0.1], [0.5, 3.9, 0]], 0.7, 0.03, CLOTH.falaises); strip(m, [[-0.55, 5.35, 0], [-0.55, 4.8, 0.08], [-0.55, 4.4, 0]], 0.6, 0.03, [0.9, 0.87, 0.8]); });
      pennants(m, [3.9, 6.4, -3.8], [-1.2, 1.6, -4.7], [CLOTH.falaises, [0.9, 0.87, 0.8], [0.35, 0.5, 0.7]], 11, 0.5); pennants(m, [3.9, 6.4, -3.8], [6.2, 0.3, 1.2], [CLOTH.falaises, [0.9, 0.87, 0.8], [0.35, 0.5, 0.7]], 9, 0.4);
      // Perchoir et plumes de harfang
      on(m, g, 4.3, 1.4, -1.2, () => { m.box(0.13, 1.7, 0.13, 0, -0.1, 0, OAK, 'bois'); m.box(1.1, 0.11, 0.11, 0, 1.55, 0, OAK, 'bois'); for (let i = 0; i < 5; i++) m.beam([-0.45 + i * 0.22, 1.5, 0.06], [-0.48 + i * 0.24, 0.95 - (i % 2) * 0.12, 0.1], 0.12, 0.02, [0.92, 0.92, 0.94], 'uni'); });
      brazier(m, -2.6, 0, 0.8, 0.95); crate(m, -4.6, 0.4, 0.65, 0, 0.2); crate(m, -4.5, 0.4, 0.45, 0.65, 0.6); m.at(-4.3, 0.06, 1.6, 0, () => m.cyl(0.16, 0.42, 0.4, 0, 0, 0, ROPE, 'chaume', 10)); rack(m, -0.2, 0, -3.9, 0, ['lance', 'lance', 'pioche']);
    },
  },
  // Maëlle : cabane sur pilotis, et les piquets blancs qui mènent à sa barque
  marais: {
    carve: (m, g) => {
      on(m, g, 4.6, -4.8, -0.42, () => {
        for (const a of [-1, 0, 1]) for (const b of [-1, 1]) m.box(0.2, 3.5, 0.2, a * 1.6, -0.5, b * 1.25, BARK, 'bois');
        for (let i = 0; i < 8; i++) m.box(3.9, 0.1, 0.4, 0, 0.8, -1.4 + i * 0.44, i % 3 ? PLANK : [0.48, 0.42, 0.33], 'bois');
        m.covered(0.3, () => { m.box(3.2, 1.75, 0.1, 0, 0.88, -1.25, [0.42, 0.5, 0.45], 'bois'); for (const a of [-1, 1]) m.box(0.1, 1.75, 2.4, a * 1.6, 0.88, -0.05, [0.42, 0.5, 0.45], 'bois'); });
        for (const s of [-1, 1]) m.box(1.05, 1.75, 0.1, s * 1.05, 0.88, 1.15, [0.42, 0.5, 0.45], 'bois'); m.pane(-1.05, 1.85, 1.2, 0.5, OAK, CLOTH.marais, true); m.lamp(-1.05, 1.85, 1.6, 0.9, 0); m.box(0.95, 1.7, 0.06, 0, 0.88, 1.05, BLACK);
        m.covered(0.4, () => lid(m, 3.5, 2.9, 2.7, 1.6, REED, 'chaume', 0.5)); for (const a of [-1, 1]) m.gable(2.7, 1.45, 0.1, a * 1.62, 2.6, 0, [0.42, 0.5, 0.45], 'bois', RIGHT);
        for (let i = 0; i < 3; i++) m.box(1, 0.12, 0.34, 0, 0.12 + i * 0.24, 2.45 - i * 0.32, PLANK, 'bois');
      });
      for (const [x, z] of [[3.7, 1.3], [5.6, 3.3], [1, 4.3], [2.6, 6.4]]) { stake(m, x, g(x, z), z, 1.25, 0.11); m.box(0.2, 0.2, 0.05, x, g(x, z) + 1, z + 0.08, [0.92, 0.9, 0.84], 'uni', 0.4); }
      gallows(m, -2, 0, -2.3, 0.7, 3.3); banner(m, 1.9, 0, -3.4, 0.1, CLOTH.marais, 3.4);
      on(m, g, -4.2, -2.8, 0.7, () => { for (const s of [-1, 1]) m.box(0.12, 1.9, 0.12, s * 1.1, -0.1, 0, OAK, 'bois'); m.box(2.5, 0.09, 0.09, 0, 1.75, 0, OAK, 'bois'); for (let i = 0; i < 5; i++) m.tube([[-0.8 + i * 0.4, 1.75, 0, 0.05], [-0.8 + i * 0.4, 1.2, 0.04, 0.07], [-0.76 + i * 0.4, 0.75, 0, 0.02]], [0.32, 0.36, 0.3], 'uni', 5); m.beam([1.4, 0, 0.3], [1.15, 2.4, 0], 0.07, 0.07, PLANK); m.box(0.2, 0.62, 0.05, 1.16, 2.1, 0, PLANK, 'bois'); m.beam([1.6, 0, 0.35], [1.35, 2.3, 0], 0.07, 0.07, PLANK); m.box(0.2, 0.62, 0.05, 1.36, 2, 0, PLANK, 'bois'); });
      creel(m, -2.6, 0, 1.2, 0.4); creel(m, -3, 0, 2, 1.3); brazier(m, -4.6, g(-4.6, 0.6), 0.6, 0.8); on(m, g, -5.2, 3.8, 0.9, () => boat(m, 0, 0.66, 0, 0, CLOTH.marais, 0, Math.PI + 0.1));
    },
  },
  // Halvard : grand toit de neige jusqu'au sol, feu nourri, traîneau
  cretes: {
    carve: (m, g) => {
      m.at(0, 0, -5.4, 0, () => {
        m.covered(-0.95, () => { for (const s of [-1, 1]) strip(m, [[s * 3, -0.1, 0], [s * 1.75, 2.2, 0], [0, 4.7, 0]], 4.6, 0.26, [0.5, 0.42, 0.34], 'chaume'); m.beam([0, 4.75, -2.5], [0, 4.75, 2.6], 0.42, 0.24, OAK); });
        for (const z of [2.12, -2.1]) m.gable(5.1, 4.3, 0.16, 0, 0, z, [0.55, 0.4, 0.27], 'bois'); for (const s of [-1, 1]) m.beam([s * 2.9, 0, 2.3], [-s * 0.4, 5.3, 2.3], 0.22, 0.2, OAK);
        m.box(1.25, 2.1, 0.16, 0, 0, 2.2, OAK, 'bois'); m.box(0.95, 1.9, 0.14, 0, 0, 2.26, PLANK, 'bois'); for (const s of [-1, 1]) { m.pane(s * 1.35, 1.25, 2.2, 0.5, OAK, CLOTH.cretes); m.lamp(s * 1.35, 1.25, 2.6, 0.9, 0); } m.pane(0, 3, 2.2, 0.45, OAK, null); antlers(m, 0, 2.2, 2.4, 0, 0.7);
      });
      m.fire(3.4, -0.5, 0, 1.15); for (const [x, z, a] of [[4.9, 0.2, 1.3], [3.3, 1.3, 0.1]]) m.covered(-0.7, () => log(m, x, 0, z, a, 1.7, 0.24));
      on(m, g, -3.8, -1.6, 0.9, () => { for (const s of [-1, 1]) m.box(0.12, 1.9, 0.12, s * 1.15, -0.1, 0, OAK, 'bois'); m.box(2.6, 0.1, 0.1, 0, 1.75, 0, OAK, 'bois'); for (const [x, c] of [[-0.65, [0.78, 0.76, 0.72]], [0.15, [0.5, 0.36, 0.26]], [0.8, [0.62, 0.62, 0.66]]] as Array<[number, Rgb]>) m.rock(0.34, 0.6, 0.06, x, 1.15, 0.05, c, 'chaume', 0.3, 4, 0.6); });
      on(m, g, -3.9, 2.2, 0.6, () => m.covered(-0.5, () => { for (const s of [-1, 1]) strip(m, [[s * 0.42, 0.12, -1.1], [s * 0.42, 0.1, 0.9], [s * 0.42, 0.55, 1.4]], 0.09, 0.08, PLANK, 'bois'); for (let i = 0; i < 5; i++) m.box(1.05, 0.06, 0.22, 0, 0.32, -0.95 + i * 0.45, PLANK, 'bois'); log(m, 0, 0.38, -0.3, RIGHT, 1.5, 0.17); log(m, 0.25, 0.38, -0.2, RIGHT, 1.4, 0.15); }));
      banner(m, 1.9, 0, -2.6, 0.1, CLOTH.cretes, 3.6); gallows(m, -2, 0, -2.6, 0.5, 2.9);
      for (const [x, z] of [[2.2, 2.6], [-2, 3], [2.4, 4.8], [-1.8, 5.2]]) on(m, g, x, z, m.rnd(), () => { m.box(0.42, 0.36, 0.42, 0, -0.05, 0, [0.8, 0.9, 0.98], 'enduit'); candle(m, 0, 0.3, 0, 0.1); m.lamp(0, 0.45, 0, 0.8, 0); }); // photophores de neige
    },
  },
  // Isaure : la porte brisée de Valombre lui sert de toit, les noms des morts de lecture
  ruines: {
    carve: (m, g) => {
      m.covered(0.35, () => {
        pier(m, 3.3, -4.4, 5); pier(m, -3.3, -4.4, 5); arch(m, 6.6, 3.5, 0, 4.9, -4.4, 0.95, 0.6, PALE, { pointed: true, to: 0.72, matter: 'enduit' });
        ruin(m, g, 4, -4.4, 7.4, -3.6, [3.2, 2.2, 1.1], 0.7); ruin(m, g, -4, -4.4, -6.8, -3.4, [4.4, 3.4, 1.6], 0.7);
        for (const [x, z, s] of [[-1.7, -5.9, 0.5], [1.2, -6.3, 0.36], [6.2, -1.9, 0.5]]) on(m, g, x, z, s * 7, () => m.box(s * 1.8, s, s * 1.3, 0, -0.1, 0, OLD, 'moellon'), 0.2, 0.2);
      });
      // Auvent, table de copiste, reliques en caisses
      strip(m, [[-3.4, 3.1, -3.9], [-3.6, 2.6, -2.4], [-3.8, 2.35, -1]], 3.4, 0.04, CLOTH.ruines); for (const x of [-2.2, -5.3]) m.box(0.1, 2.4, 0.1, x, 0, -1, OAK, 'bois');
      table(m, -3.7, 0, -2.4, 0.12, 2.1, 0.95, () => { book(m, 0, 0, 0.1, 0.1, CLOTH.ruines, true); book(m, -0.72, 0, -0.1, 0.3, CLOTH.cretes); book(m, -0.7, 0.09, -0.1, 0.1, [0.5, 0.38, 0.2]); book(m, -0.72, 0.18, -0.08, 0.5, CLOTH.lisiere); candle(m, 0.62, 0, -0.2, 0.26); candle(m, 0.8, 0, -0.05, 0.16); candle(m, -0.36, 0, -0.32, 0.2); m.cyl(0.12, 0.05, 0.07, 0.45, 0, 0.2, BLACK, 'uni', 6); });
      m.lamp(-3.4, 1.2, -2.2, 1.7, 3.6); crate(m, -5.4, -0.6, 0.65, 0, 0.3); m.at(-5.35, 0.65, -0.6, 0.4, () => { m.rock(0.17, 0.22, 0.17, 0, 0.2, 0, PALE, 'enduit', 0.08, 3); m.cyl(0.12, 0.13, 0.09, 0, 0, 0, PALE, 'enduit', 6); }); crate(m, -6.1, 0.3, 0.5, 0, 0.8);
      m.at(2.4, 0, -1.8, -0.9, () => { m.box(0.14, 1.05, 0.14, 0, 0, 0, OAK, 'bois'); m.box(0.5, 0.08, 0.5, 0, 0, 0, OAK, 'bois'); m.at(0, 1.05, 0, 0, () => book(m, 0, 0, 0, 0, [0.42, 0.24, 0.2], true), 0.35); candle(m, 0.3, 1.02, -0.12, 0.16); });
      // La dalle des noms, et ses copies au fusain
      on(m, g, 4.7, 0.2, -1.15, () => { m.covered(0.3, () => m.box(1.7, 2.3, 0.28, 0, -0.2, 0, OLD, 'enduit', 0, 0.94)); for (let r = 0; r < 7; r++) m.box(1.2 - (r % 3) * 0.2, 0.06, 0.02, 0.05 * (r % 2), 0.55 + r * 0.2, 0.145, DARK); m.box(0.42, 0.52, 0.02, -0.45, 0.5, 0.17, PAPER, 'uni', 0); m.box(0.42, 0.52, 0.02, 0.35, 0.95, 0.165, PAPER, 'uni', 0); candle(m, -0.5, 0, 0.45, 0.2); candle(m, 0.2, 0, 0.5, 0.14); candle(m, 0.6, 0, 0.42, 0.24); });
      banner(m, 2.4, 0, -3.5, 0.1, CLOTH.ruines, 3.7); gallows(m, 3.6, 0, 3, 2.4, 2.8); wisp(m, 6.4, 0.7, -5.4, 0.45); for (const [x, z] of [[-1.6, -2.2], [-1.9, -1.8]]) book(m, x, 0.02, z, x * 3, z > -2 ? CLOTH.marais : CLOTH.falaises);
    },
  },
};

// ── Camps de monstres : un repère que l'on voit de loin, des traces tout autour, le milieu libre pour se battre ─────

type Pieces = (m: Mason) => ReadonlyArray<() => void>;
/** Compose un camp : la première pièce au nord, de face et plus grande ; les autres de part et d'autre, hors des chemins. */
const around = (m: Mason, g: Ground, c: Camp, [mark, ...traces]: ReadonlyArray<() => void>): void => {
  const put = (turn: number, d: number, size: number, piece: () => void): void => {
    let a = turn;
    for (let k = 1; k < 9 && pathDistance(c.x + Math.sin(a) * d, c.z - Math.cos(a) * d, 6) < 2.9 * size; k++) a += (k % 2 ? -0.2 : 0.2) * k;
    const x = Math.sin(a) * d, z = -Math.cos(a) * d, ry = inward(x, z), s = Math.sin(ry), q = Math.cos(ry);
    on(m, g, x, z, ry, piece, -Math.atan((g(x + s, z + q) - g(x - s, z - q)) / 2), Math.atan((g(x + q, z - s) - g(x - q, z + s)) / 2), size);
  };
  put((m.rnd() - 0.5) * 0.3, c.r * 0.66, 1.55, mark);
  traces.forEach((piece, i) => put((i % 2 ? -1 : 1) * (0.62 + Math.floor(i / 2) * 0.58 + m.rnd() * 0.16), c.r * (0.5 + m.rnd() * 0.24), 1.25, piece));
};

const CLIFF: Rgb = [0.72, 0.63, 0.52], SNOW: Rgb = [0.84, 0.89, 0.96], BASALT: Rgb = [0.56, 0.58, 0.64], CUT: Rgb = [0.8, 0.62, 0.4], HONEY: Rgb = [0.93, 0.66, 0.2];
/** Flaque de boue, de tourbe ou de glace, au bord irrégulier. */
const pool = (m: Mason, r: number, tint: Rgb, rim: Rgb): void => { m.rock(r, 0.13, r * 0.78, 0, 0, 0, rim, 'enduit', 0.3, 3); m.rock(r * 0.74, 0.1, r * 0.55, r * 0.06, 0.06, 0.05, tint, 'enduit', 0.24, 3); };
const mud = (m: Mason, r: number): void => pool(m, r, [0.33, 0.24, 0.16], [0.46, 0.35, 0.23]);
const broken = (m: Mason): void => { fence(m, [[-1.7, 0], [0, 0.12], [1.5, -0.2]]); m.beam([0.6, 0.08, 0.5], [2.2, 0.1, 1.1], 0.07, 0.12, PLANK); };
/** Racines en éventail autour de l'axe X, de rayon `r`, depuis (x, y). */
const roots = (m: Mason, x: number, y: number, r: number, side: 1 | -1, n = 7): void => { for (let i = 0; i < n; i++) { const a = (i / n) * TAU, c = Math.sin(a) * r, e = Math.cos(a) * r; m.tube([[x, y, 0, r * 0.18], [x + side * r * 0.35, y + c * 0.75, e * 0.75, r * 0.1], [x + side * r * 0.25, y + c * 1.25, e * 1.25, 0.01]], BARK, 'chaume', 3); } };
/** Souche arrachée à coups de groin. */
const uprooted = (m: Mason): void => { m.tube([[-0.9, 0.42, 0, 0.36], [0.4, 0.5, 0, 0.46]], BARK, 'chaume', 8); m.tube([[-0.9, 0.42, 0, 0.36], [-0.91, 0.42, 0, 0.01]], CUT, 'enduit', 8); m.rock(0.34, 0.72, 0.7, 0.6, 0.52, 0, EARTH, 'enduit', 0.4, 3); roots(m, 0.7, 0.55, 0.85, 1, 6); };
/** Grand chêne couché, sa galette de racines debout. */
const fallen = (m: Mason): void => {
  m.tube([[-2.4, 0.62, 0, 0.64], [0, 0.6, 0.1, 0.5], [2.2, 0.78, 0, 0.36], [3.3, 1.2, 0.2, 0.2], [4, 1.9, 0.3, 0.03]], BARK, 'chaume', 9); m.rock(0.45, 1.3, 1.25, -2.6, 0.95, 0, EARTH, 'enduit', 0.4, 4); roots(m, -2.8, 1, 1.4, -1, 8);
  for (const [x, y, z] of [[1, 2, 1.1], [1.9, 2.4, -0.8], [2.7, 1.4, 1.6]]) m.tube([[x - 0.3, 0.75, 0, 0.2], [x, y * 0.7, z * 0.6, 0.12], [x + 0.5, y, z, 0.02]], BARK, 'chaume', 5);
};
/** Tronc labouré de griffes. */
const clawed = (m: Mason, tint: Rgb = BARK): void => { m.tube([[0, -0.3, 0, 0.56], [0, 0.5, 0, 0.42], [0.06, 2.1, 0, 0.36], [0.1, 2.6, 0.06, 0.05]], tint, 'chaume', 8); for (let i = 0; i < 4; i++) m.beam([-0.2 + i * 0.13, 1.8 + (i % 2) * 0.08, 0.38], [-0.08 + i * 0.12, 0.9, 0.43], 0.06, 0.05, [0.88, 0.7, 0.48], 'uni'); };
/** Tanière sous des rochers ; `cover` : mousse ou neige. */
const den = (m: Mason, tint: Rgb = OLD, cover = 0.5): void => m.covered(cover, () => {
  for (const [a, b, c, x, y, z] of [[1.05, 1.5, 1.1, -1.6, 0.5, -0.2], [1, 1.35, 1, 1.55, 0.45, -0.1], [2.5, 0.8, 1.5, 0, 1.95, -0.5], [1.6, 1.4, 0.9, 0.2, 0.9, -1.8]]) m.rock(a, b, c, x, y, z, tint, 'enduit', 0.3, 4, 0.66);
  m.box(2.2, 1.7, 0.3, 0, -0.1, -0.75, BLACK);
});
const bones = (m: Mason): void => { for (let i = 0; i < 4; i++) { const a = i * 1.7; bone(m, [Math.cos(a) * 0.15, 0.06 + i * 0.04, Math.sin(a) * 0.15], [Math.cos(a) * 0.85, 0.05, Math.sin(a) * 0.7], 0.05); } };
/** Roue de charrette, bien plus légère que celle du village. */
const rim = (m: Mason, x: number, y: number, z: number, ry: number, r: number): void => m.at(x, y, z, ry, () => { m.tube(Array.from({ length: 11 }, (_, i) => [Math.cos((i / 10) * TAU) * r, Math.sin((i / 10) * TAU) * r, 0, 0.06] as const), OAK, 'bois', 4); for (const a of [0.3, 1.35, 2.4]) m.beam([Math.cos(a) * r, Math.sin(a) * r, 0], [-Math.cos(a) * r, -Math.sin(a) * r, 0], 0.07, 0.05, OAK); });
const stumps = (m: Mason): void => { for (const [x, z, r] of [[0, 0, 0.5], [1.8, 0.7, 0.36], [-1.4, 1.1, 0.42]]) { const h = 0.2 + r * 0.5; m.tube([[x, -0.2, z, r * 1.35], [x, h * 0.6, z, r * 1.02], [x, h, z, r]], BARK, 'chaume', 8); m.tube([[x, h, z, r], [x, h + 0.01, z, 0.01]], CUT, 'enduit', 8); } };
/** Vieux tronc creux, un essaim dedans. */
const hollow = (m: Mason): void => {
  m.tube([[0, -0.4, 0, 1.35], [0, 0.5, 0, 1.02], [0.05, 2.1, 0, 0.84], [0, 3.3, 0.05, 0.78], [0.05, 3.9, 0, 0.46], [0.1, 4.1, 0, 0.05]], BARK, 'chaume', 10); m.tube([[0.2, 3, -0.2, 0.32], [1.4, 3.8, -0.1, 0.17], [1.8, 4.7, 0, 0.02]], BARK, 'chaume', 5);
  ring(5, 1, (x, z) => m.tube([[x, 0.45, z, 0.36], [x * 1.9, 0.15, z * 1.9, 0.2], [x * 2.7, -0.1, z * 2.7, 0.03]], BARK, 'chaume', 5), 0.4);
  m.rock(0.44, 0.9, 0.3, 0, 1.3, 0.74, BLACK, 'uni', 0.15, 3); m.rock(0.34, 0.4, 0.24, 0.06, 2.35, 0.72, HONEY, 'chaume', 0.2, 3); for (const [x, y] of [[-0.12, 1.5], [0.12, 1.1], [0.27, 1.7]]) m.tube([[x, 2.3, 0.92, 0.07], [x, y, 0.98, 0.03]], HONEY, 'uni', 4);
};
const hives = (m: Mason): void => { for (const x of [-0.6, 0.55]) m.at(x, x > 0 ? 0.36 : 0.1, 0, 0, () => m.tube([[0, 0, 0, 0.42], [0, 0.35, 0, 0.44], [0, 0.65, 0, 0.3], [0, 0.82, 0, 0.03]], [0.84, 0.66, 0.32], 'chaume', 9), x > 0 ? 1.4 : 0); m.box(1.9, 0.12, 0.7, 0, 0, 0, PLANK, 'bois'); };
const urn = (m: Mason): void => { m.tube([[0, 0, 0, 0.14], [0, 0.25, 0, 0.27], [0, 0.55, 0, 0.13], [0, 0.66, 0, 0.18]], [0.45, 0.42, 0.44], 'enduit', 8); candle(m, 0.42, 0, 0.1, 0.18); candle(m, -0.38, 0, 0.2, 0.12); };
/** Mue de serpent, pâle et vide. */
const slough = (m: Mason): void => m.tube(Array.from({ length: 13 }, (_, i) => [i * 0.24 - 1.4, 0.07, Math.sin(i * 0.95) * 0.42, 0.13 * Math.sin(((i + 1.5) / 14) * Math.PI)] as const), [0.78, 0.78, 0.62], 'tuile', 5);
/** Serpentière : un dôme de roseaux tressés, un trou noir, une mue qui en sort. */
const burrow = (m: Mason): void => { m.tube([[0, -0.2, 0, 2], [0, 0.6, 0, 1.7], [0, 1.3, 0, 1], [0, 1.6, 0, 0.35], [0, 1.65, 0, 0.02]], REED, 'chaume', 11); m.rock(0.6, 0.5, 0.4, 0, 0.42, 1.55, BLACK, 'uni', 0.15, 3); ring(7, 1.9, (x, z, a) => m.beam([x, 0, z], [x * 0.72, 1.5 + (a % 0.5), z * 0.72], 0.09, 0.05, [0.5, 0.46, 0.28])); m.at(0.7, 0, 2.5, 0.9, () => slough(m)); };
/** Carapace échouée, écailles en tuiles. */
const shell = (m: Mason, r: number, tint: Rgb = [0.56, 0.52, 0.36]): void => { m.rock(r, r * 0.78, r * 0.86, 0, 0.02, 0, tint, 'tuile', 0.08, 5, 0.86); m.tube(Array.from({ length: 11 }, (_, i) => [Math.cos((i / 10) * TAU) * r * 1.04, 0.08, Math.sin((i / 10) * TAU) * r * 0.92, r * 0.1] as const), [tint[0] * 0.75, tint[1] * 0.72, tint[2] * 0.7], 'enduit', 4); };
const eggs = (m: Mason, tint: Rgb, n = 6): void => { m.rock(0.8, 0.22, 0.7, 0, 0, 0, [0.62, 0.52, 0.36], 'enduit', 0.3, 3); for (let i = 0; i < n; i++) m.rock(0.14, 0.18, 0.14, Math.cos(i * 2.4) * 0.12 * Math.sqrt(i + 1), 0.26, Math.sin(i * 2.4) * 0.12 * Math.sqrt(i + 1), tint, 'enduit', 0.05, 2, 0.8); };
const drift = (m: Mason, tint: Rgb = [0.62, 0.56, 0.48]): void => { m.tube([[-1.5, 0.12, 0, 0.2], [0, 0.22, 0.15, 0.24], [1.4, 0.3, -0.1, 0.12], [2, 0.75, -0.2, 0.02]], tint, 'chaume', 6); m.tube([[0.3, 0.25, 0.1, 0.11], [0.7, 0.8, 0.5, 0.06], [0.75, 1.2, 0.6, 0.01]], tint, 'chaume', 4); };
const feathers = (m: Mason): void => { for (let i = 0; i < 4; i++) m.at(Math.cos(i * 1.9) * 0.7, 0, Math.sin(i * 1.9) * 0.6, i * 2.1, () => m.beam([0, 0.02, 0], [0.1, 0.95, 0.25], 0.2, 0.02, i % 2 ? [0.94, 0.94, 0.96] : [0.7, 0.68, 0.66], 'uni')); };
/** Aiguille rocheuse coiffée d'un nid. */
const eyrie = (m: Mason, h: number, eggsIn = 2): void => { m.covered(0.3, () => { m.rock(0.85, h * 0.62, 0.75, 0, h * 0.4, 0, CLIFF, 'enduit', 0.28, 5, 0.5); m.rock(0.5, h * 0.3, 0.45, 0.85, h * 0.12, 0.3, CLIFF, 'enduit', 0.3, 3, 0.6); }); nest(m, 0, h * 0.98, 0, 0.95, eggsIn); };
/** Lance plantée, un chiffon en signe d'alerte. */
const pike = (m: Mason, tint: Rgb, lean = 0.2): void => { tool(m, 0, -0.1, 0, 0, lean, 2.4, 'lance'); m.at(0, 0, 0, 0, () => strip(m, [[0.02, 2.1, 0.02], [0.36, 1.85, 0.05], [0.62, 1.45, 0.02]], 0.05, 0.3, tint), lean); };
const spikes = (m: Mason, n = 3): void => { for (let i = 0; i < n; i++) shard(m, (i - (n - 1) / 2) * 0.62, -0.15, (i % 2) * 0.4, 1.1 + ((i * 5) % 3) * 0.6, ICE, i === 1); m.lamp(0, 0.7, 0, 1.5, 0, true); };
/** Cairn, crâne et ramure géante. */
const shrine = (m: Mason): void => { m.covered(-0.7, () => { m.rock(1, 0.5, 0.9, 0, 0.1, 0, BASALT, 'enduit', 0.3, 4); m.rock(0.6, 0.4, 0.55, 0.05, 0.62, 0, BASALT, 'enduit', 0.3, 3); }); skull(m, 0, 0.85, 0.1, 0, 1.7); antlers(m, 0, 1.25, 0, 0, 1.55); };
const leaning = (m: Mason, h: number, lean: number): void => m.at(0, 0, 0, 0, () => m.covered(0.4, () => m.rock(0.62, h * 0.6, 0.42, 0, h * 0.38, 0, OLD, 'enduit', 0.24, 5, 0.42)), 0, lean);
const pillar = (m: Mason, h: number): void => m.covered(0.35, () => column(m, 0, 0, 0, h, 0.36, false));
/** Statue sans tête, qui gît à ses pieds. */
const headless = (m: Mason): void => m.covered(0.3, () => { m.box(1, 0.9, 1, 0, -0.1, 0, PALE, 'enduit', 0, 0.92); m.tube([[0, 0.8, 0, 0.42], [0, 1.5, 0, 0.28], [0, 2.05, 0, 0.36], [0, 2.25, 0, 0.12]], PALE, 'enduit', 8); for (const e of [-1, 1]) m.tube([[e * 0.32, 2.05, 0, 0.12], [e * 0.36, 1.6, 0.14, 0.1], [e * 0.03, 1.65, 0.38, 0.07]], PALE, 'enduit', 5); m.rock(0.22, 0.24, 0.22, 0.85, 0.16, 0.7, PALE, 'enduit', 0.08, 3); });
const snowbank = (m: Mason, x: number, z: number, r: number): void => m.rock(r, r * 0.36, r * 0.7, x, -0.02, z, SNOW, 'enduit', 0.3, 3);

/** Traces laissées par chaque espèce (la première sert de repère si le camp n'a pas le sien). */
const HERDS: Record<string, Pieces> = {
  sanglier: (m) => [() => { mud(m, 2.1); m.at(-0.6, 0, -1.5, 0.3, () => uprooted(m)); }, () => broken(m), () => mud(m, 1.6), () => skull(m, 0, 0, 0, 0.4, 1.3, TUSK)],
  'loup-gris': (m) => [() => den(m), () => carcass(m), () => clawed(m), () => bones(m)],
  'ours-brun': (m) => [() => den(m), () => clawed(m), () => { log(m, 0, 0, 0, 0.2, 2.6, 0.42); m.rock(0.28, 0.34, 0.26, 0.5, 0.95, 0.05, HONEY, 'chaume', 0.2, 3, 0.7); }, () => bones(m)],
  'loup-de-brume': (m) => [() => { leaning(m, 3.1, 0.1); wisp(m, 1.1, 0.4, 0.5, 0.6); }, () => carcass(m), () => leaning(m, 1.9, -0.3), () => wisp(m, 0, 0.6, 0, 0.6)],
  harfang: (m) => [() => eyrie(m, 3.4), () => feathers(m), () => nest(m, 0, 0, 0, 1.05, 3), () => bones(m)],
  'ours-des-falaises': (m) => [() => den(m, CLIFF, 0.2), () => crag(m, 0, 0, 0, 1, 1.6, CLIFF), () => clawed(m, [0.52, 0.36, 0.26]), () => bones(m)],
  'vipere-des-roseaux': (m) => [() => burrow(m), () => eggs(m, [0.8, 0.84, 0.66]), () => totem(m, 0, 0, 0, 0, 1.8, HORN), () => slough(m), () => drift(m)],
  'tortue-des-vases': (m) => [() => m.covered(0.6, () => shell(m, 1.6)), () => eggs(m, [0.9, 0.86, 0.74], 7), () => drift(m), () => m.at(0, 0.62, 0, 0, () => shell(m, 0.8, [0.62, 0.53, 0.38]), Math.PI - 0.3)],
  'lynx-des-neiges': (m) => [() => den(m, BASALT, -0.95), () => carcass(m), () => pike(m, [0.78, 0.2, 0.17]), () => m.covered(-0.7, () => clawed(m, [0.46, 0.4, 0.38])), () => m.covered(-0.95, () => crag(m, 0, 0, 0, 1, 1.5, BASALT))],
  'cerf-de-givre': (m) => [() => shrine(m), () => spikes(m), () => m.covered(-0.9, () => drift(m, [0.5, 0.45, 0.42])), () => spikes(m, 4), () => antlers(m, 0, -0.05, 0, 0.6, 0.9)],
  revenant: (m) => [() => headless(m), () => m.at(0, 0, -0.6, 0, () => { stele(m, 0); pit(m); }), () => { urn(m); m.at(1.2, 0, -0.3, 0.3, () => stele(m, 1), -0.14, 0.1); }, () => m.at(0, 0, 0, 0, () => stele(m, 2), 0.16, 0.14), () => wisp(m, 0, 0.6, 0, 0.55)],
  spectre: (m) => [() => pillar(m, 3.6), () => wisp(m, 0, 0.7, 0, 0.65), () => pillar(m, 1.9), () => urn(m), () => wisp(m, 0, 0.5, 0, 0.5)],
};
/** Le repère propre à un camp, puis ce que l'on ne voit que là. */
const EXTRAS: Record<string, Pieces> = {
  souille: (m) => [() => { mud(m, 2.8); m.at(-0.9, 0, -2, 0.25, () => uprooted(m), 0, 0, 1.3); }, () => m.at(0, 0.32, 0, 0.3, () => { m.box(1.9, 0.08, 0.6, 0, -0.3, 0, PLANK, 'bois'); for (const s of [-1, 1]) { m.box(1.9, 0.42, 0.08, 0, -0.28, s * 0.32, PLANK, 'bois'); m.box(0.08, 0.42, 0.66, s * 0.92, -0.28, 0, OAK, 'bois'); } }, 0.9)],
  'chenes-rouges': (m) => [() => m.at(2.3, 0, 0, 0, () => fallen(m))],
  'vieux-verger': (m) => [() => { // échelle de verger sur son trépied, paniers de pommes
    for (const s of [-1, 1]) m.beam([s * 0.42, 0, 0.6], [s * 0.12, 2.5, 0], 0.09, 0.09, PLANK); m.beam([0, 0, -0.9], [0, 2.5, 0], 0.09, 0.09, OAK); for (let i = 0; i < 5; i++) m.box(0.78 - i * 0.12, 0.06, 0.08, 0, 0.35 + i * 0.45, 0.52 - i * 0.11, PLANK, 'bois');
    for (const x of [0.95, -1.05]) { m.tube([[x, 0, 0.3, 0.27], [x, 0.36, 0.3, 0.36]], [0.62, 0.46, 0.28], 'chaume', 9); for (let i = 0; i < 5; i++) m.rock(0.12, 0.11, 0.12, x + Math.cos(i * 1.26) * 0.18, 0.36, 0.3 + Math.sin(i * 1.26) * 0.18, [0.85, 0.24, 0.15], 'uni', 0, 2); }
  }],
  'taniere-des-loups': (m) => [() => { den(m); m.at(0.3, 0, 1.6, 0.5, () => bones(m)); }],
  'hautes-futaies': (m) => [() => { // coupe abandonnée en pleine nuit
    m.at(-0.6, 0, -0.4, 0.2, () => tent(m, 0, 0, 0, 0, [0.6, 0.52, 0.36], 2.4, 2.5, 1.7)); m.at(1.7, 0, 0.9, 0, () => { m.tube([[0, -0.1, 0, 0.5], [0, 0.42, 0, 0.42]], BARK, 'chaume', 9); m.tube([[0, 0.42, 0, 0.42], [0, 0.43, 0, 0.01]], CUT, 'enduit', 9); tool(m, 0.05, 0.4, 0, 0.4, -0.5, 0.95, 'hache'); }); lantern(m, 0.7, 0, 1.6, 1, 0);
  }],
  'combe-aux-ours': (m) => [() => hollow(m), () => hives(m)],
  'vieille-coupe': (m) => [() => { for (const [x, y] of [[-0.5, 0], [0, 0], [0.5, 0], [-0.25, 0.42], [0.25, 0.42], [0, 0.84]]) m.at(x, y + 0.24, 0, RIGHT, () => log(m, 0, -0.2, 0, 0, 2.8, 0.25)); }, () => stumps(m), () => stumps(m), () => { for (const s of [-1, 1]) { m.beam([s * 0.5, 0, -0.35], [s * 0.5, 0.95, 0.3], 0.09, 0.09, OAK); m.beam([s * 0.5, 0, 0.35], [s * 0.5, 0.95, -0.3], 0.09, 0.09, OAK); } log(m, 0, 0.62, 0, 0, 1.9, 0.18); }],
  'tourbiere-aux-ours': (m) => [() => { // tas de tourbe, bêche plantée, fosse noire
    for (let r = 0; r < 4; r++) for (let i = 0; i < 4 - r; i++) m.box(0.72, 0.3, 0.5, (i - (3 - r) / 2) * 0.78, r * 0.31, -0.5, [0.34, 0.25, 0.18], 'enduit', (m.rnd() - 0.5) * 0.2); tool(m, 2, -0.1, 0.2, 0.4, 0.15, 1.5, 'pelle'); m.at(-0.6, 0, 1.6, 0, () => pool(m, 1.5, [0.16, 0.14, 0.13], [0.34, 0.26, 0.18]));
  }, () => pool(m, 1.9, [0.16, 0.14, 0.13], [0.34, 0.26, 0.18]), () => drift(m, [0.3, 0.24, 0.19])],
  'cercle-des-brumes': (m) => [() => { for (const [x, z, h, l] of [[-1.7, -0.3, 3.2, 0.16], [0, -1, 2.5, -0.06], [1.6, 0, 3, -0.2]]) m.at(x, 0, z, x * 0.3, () => leaning(m, h, l)); wisp(m, 0.2, 0.5, 0.5, 0.8); }],
  'bruyeres-hurlantes': (m) => [() => m.covered(0.35, () => { for (const s of [-1, 1]) m.rock(0.5, 1.5, 0.5, s * 1.05, 0.85, 0, OLD, 'enduit', 0.3, 4, 0.5); m.rock(1.8, 0.42, 0.62, 0, 2.4, 0, OLD, 'enduit', 0.26, 4, 0.5); })],
  'nid-des-harfangs': (m) => [() => { eyrie(m, 3.8, 1); m.at(1.9, 0, 0.3, 0.6, () => m.covered(0.3, () => m.rock(0.7, 1.3, 0.65, 0, 0.7, 0, CLIFF, 'enduit', 0.28, 4, 0.5))); }],
  'corniche-du-vent': (m) => [() => { // mât de signaux abattu par les rafales
    m.covered(0.2, () => crag(m, 0, -0.1, 0, 0.8, 0.9, CLIFF)); m.at(0, 0, 0, 0, () => { m.cyl(5, 0.13, 0.07, 0, -0.2, 0, OAK, 'bois', 6); m.beam([-0.9, 4.1, 0], [0.9, 4.1, 0], 0.09, 0.09, OAK); strip(m, [[0.5, 4.05, 0], [0.6, 3.3, 0.2], [0.45, 2.7, 0.1]], 0.7, 0.03, CLOTH.falaises); strip(m, [[-0.6, 4.05, 0], [-0.7, 3.5, 0.15]], 0.4, 0.03, [0.92, 0.88, 0.8]); }, 0.14, 0.2);
  }],
  'eboulis-des-ours': (m) => [() => { // charrette écrasée par l'éboulement
    for (const [x, z, r, h] of [[0.4, -0.9, 1.5, 2.4], [2.1, -0.1, 0.95, 1.4]]) m.rock(r, h * 0.62, r * 0.85, x, h * 0.36, z, CLIFF, 'enduit', 0.34, 4, 0.7); m.at(-1.7, 0.35, 0.4, 0.5, () => { m.box(1.8, 0.1, 1.1, 0, 0, 0, PLANK, 'bois'); for (const s of [-1, 1]) m.box(1.8, 0.4, 0.08, 0, 0.1, s * 0.52, PLANK, 'bois'); rim(m, 0.4, 0.05, 0.7, 0, 0.5); }, 0.24, 0.3); crate(m, -2.9, 1.2, 0.55, -0.1, 0.5);
  }],
  surplomb: (m) => [() => { for (const s of [-1, 1]) m.rock(0.8, 1.7, 0.9, s * 1.9, 0.9, -0.2, CLIFF, 'enduit', 0.3, 4, 0.5); m.rock(3, 0.62, 1.8, 0.1, 2.8, 0, CLIFF, 'enduit', 0.24, 4, 0.5); m.box(3.2, 2.5, 0.3, 0, -0.1, -0.9, BLACK); }],
  roseliere: (m) => [() => burrow(m), () => { for (let i = 0; i < 6; i++) if (i !== 3) m.at(0, 0.12, -1.3 + i * 0.52, 0, () => m.box(1.2, 0.08, 0.44, 0, 0, 0, [0.6, 0.52, 0.4], 'bois', (m.rnd() - 0.5) * 0.2), 0, (m.rnd() - 0.5) * 0.2); }],
  'piquets-noyes': (m) => [() => { [[-2, 0.3, 1.9], [-1.2, -0.4, 2.6], [-0.4, 0.2, 1.7], [0.5, -0.3, 2.9], [1.3, 0.2, 2.1], [2.1, -0.2, 1.4]].forEach(([x, z, h]) => stake(m, x, 0, z, h, 0.22, [0.44, 0.38, 0.3])); net(m, [-1.2, 2.3, -0.4], [0.5, 2.5, -0.3], 1.3, [0.5, 0.48, 0.38]); skull(m, 1.3, 2, 0.2, 0, 1, HORN); }, () => [0, 1, 2, 3].forEach((i) => stake(m, i * 0.75 - 1.1, 0, Math.sin(i * 2) * 0.4, 1 + (i % 3) * 0.45, 0.2, [0.44, 0.38, 0.3]))],
  vasiere: (m) => [() => { mud(m, 2.5); m.at(0.2, 0, -0.5, 0.4, () => m.covered(0.5, () => shell(m, 1.7)), 0.14); }, () => mud(m, 1.9)],
  'fosse-aux-tortues': (m) => [() => { m.covered(0.5, () => shell(m, 1.5)); [[-2, 0.2, 1.6], [2, -0.1, 1.9], [2.6, 0.4, 1.2]].forEach(([x, z, h]) => stake(m, x, 0, z, h, 0.2, [0.44, 0.38, 0.3])); }],
  'neve-des-lynx': (m) => [() => { // chariot bâché pris dans la neige
    m.at(0, 0.5, 0, 1.2, () => {
      m.box(1.7, 0.12, 3, 0, 0, 0, PLANK, 'bois'); for (const s of [-1, 1]) m.box(0.1, 0.5, 3, s * 0.82, 0.1, 0, PLANK, 'bois');
      for (const z of [-1.2, 0, 1.2]) m.tube(Array.from({ length: 7 }, (_, i) => [Math.cos((i / 6) * Math.PI) * 0.84, 0.6 + Math.sin((i / 6) * Math.PI) * 1.05, z, 0.04] as const), OAK, 'bois', 4);
      m.covered(-0.8, () => strip(m, Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * Math.PI) * 0.88, 0.6 + Math.sin((i / 6) * Math.PI) * 1.1, -0.45] as const), 1.7, 0.03, [0.86, 0.8, 0.68])); rim(m, 0.95, 0.1, 1, RIGHT, 0.6);
    }, 0.1, -0.16); snowbank(m, -1.2, 0.5, 1.6); snowbank(m, 1.5, 0.8, 1);
  }],
  'combe-givree': (m) => [() => { pool(m, 3, [0.7, 0.87, 0.96], SNOW); for (let i = 0; i < 3; i++) m.beam([-1 + i * 0.7, 0.17, -0.8], [-0.6 + i * 0.8, 0.17, 0.9 - i * 0.4], 0.05, 0.02, [0.94, 0.98, 1], 'uni'); m.at(0.3, 0, -2, 0, () => spikes(m, 5)); }],
  'faubourg-des-morts': (m) => [() => m.covered(0.3, () => { // façade, linteau, cheminée froide
    m.box(1.9, 2.5, 0.5, -1.7, -0.3, 0, OLD, 'moellon'); m.box(0.9, 3.3, 0.5, 1.1, -0.3, 0, OLD, 'moellon', 0, 0.94); m.box(1.7, 0.24, 0.4, 0, 1.95, 0, OAK, 'bois'); m.box(0.5, 1.7, 2.4, -2.4, -0.3, -1.3, OLD, 'moellon', 0, 0.95); m.box(1.3, 4.2, 0.9, 2.2, -0.3, -1.1, OLD, 'moellon', 0, 0.8); m.box(0.8, 0.8, 0.2, 2.2, 0, -0.68, BLACK);
    m.beam([-1.5, 0, 1], [0.3, 1.9, -0.2], 0.18, 0.18, OAK); m.beam([-1.9, 2.1, 0], [-0.4, 0.05, -1.9], 0.16, 0.16, OAK);
  })],
  'allee-des-tombes': (m) => [() => headless(m), () => { for (const [x, k, l] of [[-1.4, 1, 0.05], [0, 0, -0.08], [1.4, 2, 0.12]]) m.at(x, 0, 0, 0, () => stele(m, k), l, l * 0.6); }],
  'cloitre-des-spectres': (m) => [() => m.covered(0.3, () => { for (const x of [-2.6, 0, 2.6]) column(m, x, 0, 0, 2.5, 0.24); arch(m, 2.6, 1.5, -1.3, 2.8, 0, 0.5, 0.34, PALE, { pointed: true, n: 6, matter: 'enduit' }); arch(m, 2.6, 1.5, 1.3, 2.8, 0, 0.5, 0.34, PALE, { pointed: true, n: 6, to: 0.5, matter: 'enduit' }); })],
};
/** Arbres propres à un camp. */
const GROVES: Record<string, Decor['trees']> = {
  'chenes-rouges': [[7, -6, 1.5], [-7.5, -5, 1.35], [8.5, 3, 1.25], [-9, 4, 1.1]].map(([dx, dz, scale]) => ({ species: 'roux', dx, dz, scale })),
  'vieux-verger': [[-9, -5], [-4.5, -7], [4.5, -7], [9, -4.5], [-8.5, 3], [8.5, 3.5]].map(([dx, dz], i) => ({ species: 'chene', dx, dz, scale: 0.5 + (i % 3) * 0.07 })),
  'hautes-futaies': [[-12, -11, 1.9], [11, -13, 2.1], [-1, -18, 1.8], [16, -2, 1.7], [-16, 0, 1.6]].map(([dx, dz, scale]) => ({ species: 'sapin', dx, dz, scale })),
  roseliere: Array.from({ length: 14 }, (_, i) => ({ species: 'roseau', dx: Math.cos(i * 2.4) * (4 + i * 0.75), dz: Math.sin(i * 2.4) * (4 + i * 0.75), scale: 1.2 + (i % 3) * 0.2 })),
  'plateau-des-cerfs': [[11, -8, 1.1], [-10, -9, 1.3]].map(([dx, dz, scale]) => ({ species: 'arbre-mort', dx, dz, scale })),
};

/** Repaires d'élite : le trophée du maître au nord, une entrée que l'on n'oublie pas au sud. */
const LAIRS: Record<string, Carve> = {
  'vieux-solitaire': (m, g) => {
    mud(m, 2.9); ring(8, 4.2, (x, z, a) => { if (z < 2.6) on(m, g, x, z, RIGHT - a, () => m.rock(1.1, 0.5, 0.5, 0, 0.05, 0, EARTH, 'enduit', 0.45, 3)); });
    on(m, g, 0, -5.2, 0, () => { m.rock(1.9, 1.9, 0.6, 0, 1.1, 0, EARTH, 'enduit', 0.35, 5, 0.8); m.tube([[0, 1.1, -0.3, 0.75], [0.2, 0.9, -3.4, 0.6]], BARK, 'chaume', 8); for (let i = 0; i < 9; i++) { const a = -0.3 + i * 0.47; m.tube([[Math.cos(a) * 0.5, 1.1 + Math.sin(a) * 0.5, 0.35, 0.26], [Math.cos(a) * 1.7, 1.1 + Math.sin(a) * 1.6, 0.7, 0.15], [Math.cos(a + 0.2) * 2.6, 1.1 + Math.sin(a + 0.2) * 2.3, 0.4, 0.02]], BARK, 'chaume', 4); } });
    for (const s of [-1, 1]) on(m, g, s * 2.5, 3.7, -s * 0.3, () => { m.box(0.24, 2.3, 0.24, 0, -0.3, 0, OAK, 'bois', 0.3, 0.8); skull(m, 0, 1.9, 0.05, 0, 1.6, TUSK); });
    for (const [x, z, l] of [[1.9, -2.6, 0.4], [-2.5, -1.4, -0.5]]) tool(m, x, g(x, z) - 0.1, z, x, l, 1.7, 'lance');
  },
  'croc-noir': (m, g) => {
    const JET: Rgb = [0.24, 0.25, 0.3];
    m.covered(0.25, () => { on(m, g, 0, -5, 0, () => { m.rock(2.3, 2.6, 1.5, 0.4, 1.7, 0, JET, 'enduit', 0.3, 5, 0.6); m.rock(1.5, 0.7, 2, 0, 3.5, 0.9, JET, 'enduit', 0.26, 4, 0.6); }); for (const [x, h] of [[3.3, 1.2], [-3.4, 0.9]]) m.rock(1, h, 0.85, x, g(x, -3.3) + h * 0.55, -3.3, JET, 'enduit', 0.36, 3, 0.7); });
    for (const s of [-1, 1]) on(m, g, s * 3, 3, 0, () => totem(m, 0, 0, 0, 0, 2.2));
    for (const s of [-1, 1]) torch(m, s * 2.1, g(s * 2.1, 4), 4, 2); on(m, g, 1.6, -2.6, 0.5, () => bones(m));
  },
  'oeil-pale': (m, g) => {
    on(m, g, 0, -4.6, 0, () => {
      m.covered(0.35, () => m.rock(1.35, 3.6, 0.85, 0, 2.3, 0, OLD, 'enduit', 0.16, 6, 0.42));
      m.tube(Array.from({ length: 13 }, (_, i) => { const a = (i / 12) * TAU; return [Math.cos(a) * 0.72, 3.7 + Math.sin(a) * 0.36 * Math.abs(Math.sin(a)) ** 0.2, 0.92, 0.07] as const; }), PALE, 'enduit', 4);
      m.rock(0.28, 0.28, 0.12, 0, 3.7, 0.92, [0.72, 0.9, 1], 'vitre', 0, 3); m.rock(0.09, 0.2, 0.06, 0, 3.7, 1.03, BLACK, 'uni', 0, 2); m.lamp(0, 3.7, 1.2, 1.7, 0, true);
    });
    ring(8, 4.2, (x, z) => { if (z > -3.4 && !(z > 3 && Math.abs(x) < 2.4)) on(m, g, x, z, inward(x, z), () => m.covered(0.4, () => m.rock(0.42, 0.78, 0.32, 0, 0.44, 0, OLD, 'enduit', 0.26, 3, 0.5))); }, 0.1);
    skull(m, 1.7, g(1.7, -3), -3, -0.4, 1.1, HORN); skull(m, -1.6, g(-1.6, -3.1), -3.1, 0.5, 1, HORN); wisp(m, 3, g(3, 2.6) + 0.5, 2.6, 0.5); wisp(m, -3.1, g(-3.1, 2.4) + 0.7, 2.4, 0.5);
  },
  patriarche: (m, g) => {
    const ROCK: Rgb = [0.7, 0.6, 0.48];
    on(m, g, 0, -4.8, 0, () => { for (const s of [-1, 1]) m.rock(1.3, 2.3, 1.2, s * 2, 1.1, 0, ROCK, 'enduit', 0.3, 5, 0.55); m.rock(3, 0.8, 1.4, 0, 3.3, -0.1, ROCK, 'enduit', 0.26, 4, 0.55); m.box(2.4, 2.6, 0.4, 0, -0.2, -0.5, BLACK); for (const s of [-1, 1]) for (let i = 0; i < 3; i++) m.beam([s * 1.7 + i * 0.22, 2.3, 1.1], [s * 1.55 + i * 0.22, 1.1, 1.2], 0.07, 0.07, [0.9, 0.82, 0.7], 'uni'); });
    on(m, g, 2.9, -1.6, -0.9, () => { for (let i = 0; i < 3; i++) m.rock(0.66 - i * 0.13, 0.26, 0.6 - i * 0.12, 0, 0.12 + i * 0.36, 0, PALE, 'enduit', 0.3, 3); skull(m, 0, 1.08, 0, 0, 2); });
    for (const s of [-1, 1]) on(m, g, s * 3.9, 2.4, 0, () => m.cyl(3.6, 0.09, 0.05, 0, -0.3, 0, OAK, 'bois', 5)); pennants(m, [3.9, g(3.9, 2.4) + 3.2, 2.4], [-3.9, g(-3.9, 2.4) + 3.2, 2.4], [CLOTH.falaises, [0.92, 0.88, 0.8], [0.35, 0.5, 0.7], [0.75, 0.25, 0.2], CLOTH.lisiere], 5, 0.6);
    on(m, g, -2.8, -1.6, 0.6, () => bones(m));
  },
  'vieille-ecaille': (m, g) => {
    on(m, g, 0, -5, 0, () => m.covered(0.75, () => { shell(m, 2.8, [0.46, 0.44, 0.3]); m.rock(0.5, 0.36, 0.45, 0.9, 1.9, 0.2, [0.5, 0.42, 0.34], 'enduit', 0.3, 3); m.tube([[-0.5, 1.9, 0, 0.12], [-0.6, 2.9, 0.1, 0.08], [-0.2, 3.7, 0, 0.02]], BARK, 'bois', 5); m.tube([[-0.58, 2.7, 0.1, 0.06], [-1.2, 3.4, 0.2, 0.01]], BARK, 'bois', 4); }));
    for (const [x, z] of [[3.6, -1.8], [-3.7, -1.6], [2.8, 3], [-2.8, 3.1]]) on(m, g, x, z, inward(x, z), () => { stake(m, 0, 0, 0, 1.9, 0.2); m.beam([0, 1.75, 0], [0, 1.8, 0.5], 0.07, 0.07, OAK); lantern(m, 0, 1.4, 0.45, 1.05, 3); });
    on(m, g, 2.6, -3, 0.6, () => eggs(m, [0.86, 0.84, 0.7], 5)); on(m, g, -3, -3, 0.5, () => { m.beam([0, 0, 0], [0.4, 1.6, 0], 0.13, 0.13, IRON, 'uni'); strip(m, [[-0.7, 0.7, 0], [-0.4, 0.15, 0], [0, 0.02, 0], [0.45, 0.12, 0], [0.75, 0.5, 0]], 0.14, 0.13, IRON); }); on(m, g, 0.2, 3.9, 0.2, () => drift(m));
  },
  'griffe-blanche': (m, g) => {
    ring(8, 4.7, (x, z, a, i) => on(m, g, x, z, RIGHT - a, () => m.at(0, 0, 0, 0, () => m.covered(-0.5, () => { const h = 2 + (1 - Math.abs(i - 3.5) / 3.5) * 2.4; m.rock(h * 0.16, h * 0.62, h * 0.15, 0, h * 0.42, 0, i % 2 ? ICE : [0.42, 0.66, 0.86], i === 4 ? 'vitre' : 'enduit', 0.26, 3, 0.45); }), 0.24)), Math.PI * 1.04, Math.PI * 1.04);
    for (const [x, z] of [[2.2, -3], [-2.3, -2.9]]) skull(m, x, g(x, z), z, -x * 0.2, 1.3, HORN); m.lamp(0, g(0, -4.4) + 1.6, -4.2, 2.6, 0, true);
    for (const [x, z, l] of [[3.4, 2, 0.2], [-3.5, 1.7, -0.24]]) on(m, g, x, z, 0, () => pike(m, CLOTH.cretes, l)); on(m, g, -2.9, 3.2, 0.4, () => { m.rock(0.7, 0.8, 0.6, 0, 0.4, 0, ICE, 'enduit', 0.2, 4, 0.45); for (let i = 0; i < 3; i++) m.beam([-0.25 + i * 0.22, 0.95, 0.6], [-0.15 + i * 0.22, 0.25, 0.64], 0.06, 0.05, [0.95, 0.98, 1], 'uni'); });
  },
  'roi-dechu': (m, g) => {
    on(m, g, 0, -4.4, 0, () => m.covered(0.2, () => {
      for (let i = 0; i < 3; i++) m.box(4.4 - i * 0.8, 0.26, 3 - i * 0.6, 0, i * 0.24 - 0.04, 0.1 - i * 0.1, PALE, 'enduit');
      m.box(1.5, 0.6, 1.1, 0, 0.68, -0.2, OLD, 'enduit'); m.box(1.6, 2.9, 0.34, 0, 0.68, -0.75, OLD, 'enduit', 0, 0.9); arch(m, 1.6, 1.2, 0, 3.5, -0.75, 0.4, 0.26, GOLD, { pointed: true, n: 4, matter: 'uni' }); for (const s of [-1, 1]) { m.box(0.26, 0.9, 1.1, s * 0.75, 0.68, -0.2, PALE, 'enduit'); m.cyl(1.5, 0.12, 0.01, s * 0.85, 3.4, -0.75, GOLD, 'uni', 5); } m.rock(0.2, 0.2, 0.1, 0, 3.5, -0.6, [0.9, 0.25, 0.25], 'vitre', 0, 3);
    }));
    strip(m, [[0, 0.72, -3.9], [0, 0.5, -3.3], [0, 0.06, -2.6], [0, 0.05, 0.4], [0.2, 0.05, 2.4]], 1.15, 0.03, CLOTH.ruines);
    for (const [x, z, h] of [[-3.6, -2.4, 3.8], [3.7, 1, 1.9]]) m.covered(0.35, () => column(m, x, g(x, z), z, h, 0.36, h > 3.5));
    for (const s of [-1, 1]) brazier(m, s * 2.1, g(s * 2.1, -2.9), -2.9, 1.1, true); banner(m, 3.4, g(3.4, -4.4), -4.4, 0, CLOTH.ruines, 3.8);
  },
};

/** Bout d'un raccourci : repère de sa sorte, fanion aux couleurs de la région d'en face, lanterne pour la nuit. */
const passage = (id: string, mark: ShortcutMark, from: ShortcutEnd, to: ShortcutEnd): Site => ({
  id: `passage-${id}`, x: from.x, z: from.z,
  carve: (m, g) => on(m, g, 0, -1, 0, () => {
    const tint = CLOTH[to.zone as ZoneId] ?? GOLD, side = to.x > from.x ? 1 : -1;
    const pennon = (x: number, y: number, h: number): void => { m.beam([x, y - 0.3, 0], [x, h, 0], 0.1, 0.1, OAK); strip(m, [[x, h - 0.25, 0], [x + side * 0.6, h - 0.34, 0.08], [x + side * 1.15, h - 0.62, 0]], 0.04, 0.4, tint); };
    if (mark === 'cairn') {
      m.covered(0.15, () => { for (let i = 0; i < 6; i++) m.rock(0.8 - i * 0.11, 0.21, 0.7 - i * 0.1, (m.rnd() - 0.5) * 0.14, 0.12 + i * 0.3, (m.rnd() - 0.5) * 0.12, i % 2 ? OLD : PALE, 'enduit', 0.3, 3, 0.7); m.rock(0.36, 0.17, 0.3, -1.05, 0.08, 0.3, OLD, 'enduit', 0.3, 3, 0.7); });
      pennon(0.05, 1.7, 3); lantern(m, -1.05, 0.23, 0.3, 1.2, 3.4);
    } else if (mark === 'corde') {
      for (const e of [-1, 1]) { m.box(0.2, 1.9, 0.2, e * 1.4, -0.4, 0, BARK, 'bois', 0.3, 0.8); m.cyl(0.16, 0.15, 0.15, e * 1.4, 1.14, 0, ROPE, 'chaume', 7); }
      m.tube([-1, -0.5, 0, 0.5, 1].map((t) => [t * 1.4, 0.92 + t * t * 0.3, 0, 0.045] as const), ROPE, 'chaume', 5); for (let i = 0; i < 5; i++) m.box(0.13, 0.42 + (i % 2) * 0.14, 0.03, (i - 2) * 0.46, 0.5 + Math.abs(i - 2) * 0.06 - (i % 2) * 0.12, 0, i % 2 ? PAPER : tint);
      m.tube(Array.from({ length: 13 }, (_, i) => [1.9 + Math.cos(i * 1.05) * 0.3, 0.05 + i * 0.012, 0.5 + Math.sin(i * 1.05) * 0.3, 0.05] as const), ROPE, 'chaume', 4);
      pennon(1.4, 1.4, 3); m.beam([-1.4, 1.42, -0.1], [-1.4, 1.46, 0.5], 0.07, 0.07, OAK); lantern(m, -1.4, 1.05, 0.44, 1.2, 3.4);
    } else {
      for (const e of [-1, 1]) m.box(0.18, e === side ? 3.2 : 2.3, 0.18, e * 0.85, -0.3, 0, OAK, 'bois', 0, 0.85);
      m.box(2.2, 0.5, 0.09, 0, 1.3, 0.1, PLANK, 'bois'); m.at(side * 1.1, 1.55, 0.1, 0, () => m.box(0.354, 0.354, 0.088, 0, -0.177, 0, PLANK, 'bois'), 0, Math.PI / 4); // flèche vers l'autre bout
      m.box(0.3, 0.3, 0.03, -side * 0.72, 1.4, 0.15, tint); for (const [x, w] of [[-0.2, 0.42], [0.3, 0.3], [0.62, 0.16]]) m.box(w, 0.09, 0.02, side * x, 1.5, 0.15, [0.25, 0.17, 0.11]);
      pennon(side * 0.85, 2.7, 3.2); m.beam([-side * 0.85, 1.92, 0], [-side * 0.85, 1.96, 0.6], 0.07, 0.07, OAK); lantern(m, -side * 0.85, 1.54, 0.54, 1.2, 3.4);
    }
  }),
});

export const SITES: readonly Site[] = [
  ...POIS.map((p) => ({ id: p.id, x: p.x, z: p.z, ...PLACES[p.kind] })),
  ...OUTPOSTS.map((o) => ({ id: o.npc.replace('npc', 'poste'), x: o.x, z: o.z, ...POSTS[o.zone] })),
  ...CAMPS.map((c) => {
    const type = c.spawns[0].type, lair = LAIRS[type], own = EXTRAS[c.id], herd = HERDS[type] ?? ((m: Mason) => [() => carcass(m), () => bones(m)]);
    return { id: c.id, x: c.x, z: c.z, trees: GROVES[c.id], carve: lair ?? ((m: Mason, g: Ground) => around(m, g, c, own ? [...own(m), ...herd(m).slice(1)] : herd(m))) };
  }),
  ...SHORTCUTS.flatMap((s) => [passage(`${s.id}-a`, s.mark, s.a, s.b), passage(`${s.id}-b`, s.mark, s.b, s.a)]),
  ...DECKS.map((d, i) => ({ id: `plancher-${i}`, x: d.x, z: d.z, carve: (m: Mason, g: Ground) => m.at(0, -m.base, 0, d.rot, () => DECK_WORK[i]?.(m, g)) })),
];
