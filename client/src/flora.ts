// Végétation et rochers de toute l'île : un atlas peint, UN matériau (découpe alpha, vent dans le shader), un mesh par
// espèce et par niveau de détail en instances fines. Les arbres sont placés une fois, dalle par dalle ; à chaque pas du
// joueur on ne réécrit que la liste de ceux que la caméra peut voir. L'herbe suit le joueur par cellules.

import type { Scene } from '@babylonjs/core/scene';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { Constants } from '@babylonjs/core/Engines/constants';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { biomeMix, pathDistance, pickBiome, type BiomeId, type Rgb } from './biomes';
import { CAMPS, DECKS, HAMLETS, OUTPOSTS, POIS, SOLIDS, WATER_LEVEL } from './geography';
import { SHORTCUTS } from './shortcuts';
import { DITHER, SEE_THROUGH, ShaderPatch } from './shader-patch';
import { TILE, type Terrain } from './terrain';
import { fbm, hash2, hypot, mulberry32, paintOnce, smoothstep } from './textures';

// ── Atlas ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const GRID = 4; // cases par côté
const CELLS = ['feuilles', 'bouleau', 'sapin', 'pin', 'saule', 'ecorce', 'bouleau-tronc', 'pierre', 'herbe', 'herbe-folle', 'fougere', 'roseau', 'fleurs', 'bruyere', 'nenuphar', 'coupe'] as const;
type Cell = (typeof CELLS)[number];

/** Atlas de feuillages, écorces et herbes, peint au trait dans un tableau : `px` = côté d'une case. */
export function paintFloraAtlas(px: number, seed: number): Uint8Array {
  const W = px * GRID;
  const out = new Uint8Array(W * W * 4);
  const rnd = mulberry32(seed);
  let ox = 0, oy = 0;
  const put = (x: number, y: number, c: Rgb, k: number): void => {
    if (x < 0 || y < 0 || x >= px || y >= px) return;
    const i = ((oy + y) * W + ox + x) * 4;
    for (let n = 0; n < 3; n++) out[i + n] = Math.min(255, c[n] * k * 255);
    out[i + 3] = 255;
  };
  const cell = (name: Cell, base: Rgb, opaque = false): void => {
    const k = CELLS.indexOf(name);
    ox = (k % GRID) * px; oy = Math.floor(k / GRID) * px;
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) { put(x, y, base, 1); if (!opaque) out[((oy + y) * W + ox + x) * 4 + 3] = 0; }
  };
  /** Forme allongée de (x, y), longueur `len` et largeur `wid` (fraction de case) ; `tip` : 1 = feuille, 0 = brin effilé. */
  const leaf = (x: number, y: number, a: number, len: number, wid: number, c: Rgb, k: number, tip = 1): void => {
    const ca = Math.cos(a), sa = Math.sin(a), L = len * px, w = wid * px * 0.5, x0 = x * px, y0 = y * px;
    const x1 = x0 + ca * L, y1 = y0 + sa * L, m = w + 1, widest = Math.max(0.55, w);
    for (let j = Math.max(0, Math.floor(Math.min(y0, y1) - m)); j <= Math.min(px - 1, Math.max(y0, y1) + m); j++) {
      for (let i = Math.max(0, Math.floor(Math.min(x0, x1) - m)); i <= Math.min(px - 1, Math.max(x0, x1) + m); i++) {
        const dx = i + 0.5 - x0, dy = j + 0.5 - y0;
        const s = (dx * ca + dy * sa) / L, t = -dx * sa + dy * ca;
        if (s < 0 || s > 1 || Math.abs(t) > widest) continue;
        const half = Math.max(0.55, tip ? w * Math.sin(Math.PI * s ** 0.8) ** 0.85 : w * (1 - s * 0.92));
        if (Math.abs(t) > half) continue;
        const rib = tip && Math.abs(t) < half * 0.14 ? 1.12 : 1;
        put(i, j, c, k * (0.82 + 0.26 * s) * (t > 0 ? 1.06 : 0.92) * rib);
      }
    }
  };
  /** Brin courbe : la pointe retombe. */
  const blade = (x: number, y: number, a: number, len: number, wid: number, bend: number, c: Rgb, k0: number, k1: number): void => {
    const steps = 7;
    for (let s = 0; s < steps; s++) {
      const t = s / steps, a2 = a + bend * t;
      leaf(x, y, a2, len / steps * 1.35, wid * (1 - t * 0.86), c, k0 + (k1 - k0) * t, 0);
      x += Math.cos(a2) * len / steps; y += Math.sin(a2) * len / steps;
    }
  };
  const UP = Math.PI / 2;

  const clump = (name: Cell, n: number, len: number, wid: number, c: Rgb): void => {
    cell(name, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]);
    for (let i = 0; i < n; i++) {
      const t = 1 - (i / n) ** 0.75; // du bord vers le cœur : les feuilles du dessus sont peintes en dernier
      const a = rnd() * Math.PI * 2, r = t * 0.36;
      const x = 0.5 + Math.cos(a) * r, y = 0.5 + Math.sin(a) * r;
      leaf(x, y, a + (rnd() - 0.5) * 1.7, len * (0.75 + rnd() * 0.5), wid, c, 0.52 + 0.4 * (i / n) + 0.16 * (y - 0.5) + rnd() * 0.16);
    }
  };
  clump('feuilles', 170, 0.15, 0.085, [0.86, 0.95, 0.72]);
  clump('bouleau', 190, 0.095, 0.075, [0.95, 0.97, 0.7]);

  // Branche de sapin : un rameau central, des rameaux latéraux couverts d'aiguilles
  cell('sapin', [0.48, 0.5, 0.48]);
  const twig = (x: number, y: number, a: number, len: number, k: number): void => {
    const n = Math.round(len * 95);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      for (const side of [-1, 1]) leaf(x + Math.cos(a) * len * t, y + Math.sin(a) * len * t, a + side * (0.75 - 0.3 * t) + (rnd() - 0.5) * 0.3, 0.07 * (1 - 0.45 * t), 0.02, [0.86, 0.9, 0.86], k * (0.62 + rnd() * 0.42), 0);
    }
  };
  for (let i = 9; i >= 0; i--) {
    const y = 0.04 + i * 0.083, len = 0.48 * (1 - y * 0.8);
    for (const side of [-1, 1]) twig(0.5, y, UP - side * (0.92 + rnd() * 0.2), len, 0.75 + rnd() * 0.3);
  }
  twig(0.5, 0.02, UP, 0.95, 1.05);
  // Pin : bouquets d'aiguilles rayonnants
  cell('pin', [0.46, 0.5, 0.42]);
  for (let i = 0; i < 26; i++) {
    const r = 0.33 * Math.sqrt(1 - i / 26), a = i * 2.4, x = 0.5 + Math.cos(a) * r, y = 0.48 + Math.sin(a) * r * 0.8;
    for (let k = 0; k < 34; k++) leaf(x, y, rnd() * Math.PI * 2, 0.08 + rnd() * 0.075, 0.016, [0.86, 0.94, 0.76], 0.55 + 0.35 * (i / 26) + rnd() * 0.3, 0);
  }
  // Saule : longs rameaux pendants
  cell('saule', [0.55, 0.62, 0.36]);
  for (let i = 0; i < 15; i++) {
    const x = 0.06 + (i / 14) * 0.88, len = 0.6 + rnd() * 0.38, sway = (rnd() - 0.5) * 0.12;
    for (let s = 0; s < len; s += 0.02) for (const side of [-1, 1]) leaf(x + sway * s * s, 0.99 - s, -UP + side * 0.5 + (rnd() - 0.5) * 0.3, 0.075, 0.027, [0.86, 0.95, 0.6], 0.6 + rnd() * 0.4);
  }

  cell('ecorce', [0.56, 0.5, 0.45], true);
  for (let i = 0; i < 420; i++) {
    const x = rnd(), k = 0.55 + rnd() * 0.75;
    blade(x, rnd() * 1.2 - 0.2, UP + (rnd() - 0.5) * 0.25, 0.14 + rnd() * 0.3, 0.02 + rnd() * 0.035, 0, [0.62, 0.55, 0.49], k, k * 0.9);
  }
  cell('bouleau-tronc', [0.93, 0.92, 0.88], true);
  for (let i = 0; i < 90; i++) leaf(rnd(), rnd(), (rnd() - 0.5) * 0.25, 0.06 + rnd() * 0.2, 0.014 + rnd() * 0.035, rnd() < 0.6 ? [0.2, 0.18, 0.17] : [0.75, 0.72, 0.67], 0.8 + rnd() * 0.3);
  cell('pierre', [0.6, 0.6, 0.6], true);
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const n = fbm((x / px) * 7, (y / px) * 7, seed + 3, 4), v = fbm((x / px) * 5 + 9, (y / px) * 5 + 9, seed + 8, 4);
      put(x, y, [0.86, 0.86, 0.88], 0.38 + n * 0.75 - smoothstep(0.03, 0, Math.abs(v - 0.5)) * 0.24);
    }
  }
  cell('coupe', [0.8, 0.64, 0.42], true);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) put(x, y, [0.86, 0.68, 0.45], 0.88 + 0.16 * Math.sin(Math.hypot(x / px - 0.5, y / px - 0.48) * 75));

  const tuft = (name: Cell, n: number, lo: number, hi: number, wid: number, c: Rgb, bend: number): void => {
    cell(name, [c[0] * 0.75, c[1] * 0.75, c[2] * 0.75]);
    for (let i = 0; i < n; i++) {
      const x = 0.5 + (rnd() - 0.5) * 0.72, lean = (x - 0.5) * 1.1 + (rnd() - 0.5) * 0.5;
      blade(x, 0, UP - lean, lo + rnd() * (hi - lo), wid, -lean * bend, c, 0.52 + 0.25 * (i / n), 0.95 + rnd() * 0.3);
    }
  };
  tuft('herbe', 46, 0.45, 0.95, 0.042, [0.9, 0.95, 0.8], 1.1);
  tuft('herbe-folle', 30, 0.5, 0.97, 0.024, [0.96, 0.93, 0.76], 1.5);
  for (let i = 0; i < 9; i++) { const x = 0.2 + rnd() * 0.6; blade(x, 0, UP + (rnd() - 0.5) * 0.3, 0.82, 0.016, 0, [0.9, 0.85, 0.6], 0.8, 1); for (let k = 0; k < 9; k++) leaf(x + (rnd() - 0.5) * 0.05, 0.72 + k * 0.024, UP + (rnd() - 0.5), 0.05, 0.022, [1, 0.9, 0.62], 0.95 + rnd() * 0.15); }
  cell('fougere', [0.5, 0.62, 0.36]);
  for (let i = 0; i < 22; i++) {
    const t = i / 22, y = 0.02 + t * 0.92, len = 0.44 * Math.sin(Math.PI * (0.14 + 0.84 * t)) ** 0.8;
    for (const side of [-1, 1]) for (let s = 0; s < 1; s += 0.1) leaf(0.5 + side * len * s, y + len * s * 0.32, UP - side * (0.95 + 0.4 * (s % 0.2 ? 1 : -1)), 0.06 * (1.15 - s), 0.024, [0.84, 0.97, 0.62], 0.66 + 0.3 * s + rnd() * 0.16);
  }
  blade(0.5, 0, UP, 0.97, 0.026, 0, [0.72, 0.76, 0.46], 0.8, 1);
  cell('roseau', [0.55, 0.6, 0.34]);
  for (let i = 0; i < 17; i++) { const x = 0.12 + rnd() * 0.76, lean = (x - 0.5) * 0.5; blade(x, 0, UP - lean, 0.6 + rnd() * 0.38, 0.036, -lean * 1.6, [0.82, 0.88, 0.55], 0.55, 1 + rnd() * 0.2); }
  for (const x of [0.27, 0.46, 0.7]) { blade(x, 0, UP - (x - 0.5) * 0.1, 0.86, 0.016, 0, [0.72, 0.72, 0.42], 0.8, 1); leaf(x + (x - 0.5) * 0.07, 0.66, UP - (x - 0.5) * 0.1, 0.2, 0.052, [0.45, 0.27, 0.15], 1); }

  // Fleurs et bruyère : tiges sombres, corolles presque blanches que la couleur d'instance teinte
  cell('fleurs', [0.42, 0.5, 0.34]);
  for (let i = 0; i < 26; i++) blade(0.5 + (rnd() - 0.5) * 0.8, 0, UP + (rnd() - 0.5) * 0.8, 0.3 + rnd() * 0.3, 0.032, 0, [0.38, 0.52, 0.26], 0.6, 1);
  for (let i = 0; i < 12; i++) {
    const x = 0.14 + rnd() * 0.72, y = 0.5 + rnd() * 0.36, r = 0.05 + rnd() * 0.035;
    blade(x, 0.1, UP, y - 0.1, 0.014, 0, [0.4, 0.52, 0.28], 0.8, 0.9);
    for (let k = 0; k < 6; k++) leaf(x, y, k * 1.047 + i, r * 1.35, r * 0.95, [1, 1, 1], 0.88 + rnd() * 0.12);
    for (let k = 0; k < 6; k++) leaf(x, y, k, r * 0.42, r * 0.5, [1, 0.8, 0.3], 1);
  }
  cell('bruyere', [0.5, 0.45, 0.5]);
  for (let i = 0; i < 46; i++) {
    const x = 0.5 + (rnd() - 0.5) * 0.5, a = UP - (x - 0.5) * 1.6 + (rnd() - 0.5) * 0.3, len = 0.45 + rnd() * 0.42;
    blade(x, 0, a, len, 0.014, 0, [0.42, 0.45, 0.3], 0.6, 0.9);
    for (let s = 0.42; s < 1; s += 0.055) leaf(x + Math.cos(a) * len * s + (rnd() - 0.5) * 0.03, Math.sin(a) * len * s, a + (rnd() - 0.5) * 2, 0.042, 0.03, [1, 0.95, 1], 0.68 + rnd() * 0.42);
  }
  cell('nenuphar', [0.45, 0.58, 0.32]);
  for (const [x, y, r] of [[0.3, 0.32, 0.24], [0.7, 0.42, 0.2], [0.42, 0.76, 0.18]]) {
    for (let a = 0.35; a < Math.PI * 2 - 0.1; a += 0.09) leaf(x, y, a, r, 0.05, [0.72, 0.9, 0.5], 0.78 + 0.14 * Math.sin(a * 3) + rnd() * 0.08, 0), leaf(x, y, a, r, 0.03, [0.72, 0.9, 0.5], 0.9);
  }
  for (let k = 0; k < 9; k++) leaf(0.68, 0.45, k * 0.7, 0.085, 0.05, [1, 0.92, 0.96], 1);
  return out;
}

// ── Formes ───────────────────────────────────────────────────────────────────────────────────────────────────────────

type V3 = readonly [number, number, number];
interface Shape { p: number[]; n: number[]; uv: number[]; c: number[]; i: number[] }
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Atelier de formes : chaque sommet porte sa teinte (rgb) et sa souplesse au vent (alpha). */
function sculptor(rnd: () => number) {
  const g: Shape = { p: [], n: [], uv: [], c: [], i: [] };
  const vert = (p: V3, n: V3, cell: Cell, u: number, v: number, tint: Rgb, k: number, sway: number): number => {
    const q = CELLS.indexOf(cell), m = 0.012;
    g.p.push(...p); g.n.push(...n);
    g.uv.push(((q % GRID) + m + u * (1 - 2 * m)) / GRID, (Math.floor(q / GRID) + m + v * (1 - 2 * m)) / GRID);
    g.c.push(tint[0] * k, tint[1] * k, tint[2] * k, sway);
    return g.p.length / 3 - 1;
  };
  type Shade = (p: V3) => { n: V3; k: number; tint?: Rgb };
  /** Carte de feuillage : `o` = milieu du bas, `r` = demi-largeur, `u` = hauteur ; visible des deux côtés. */
  const card = (cell: Cell, o: V3, r: V3, u: V3, tint: Rgb, sway: [number, number], shade: Shade): void => {
    const at = (s: number, t: number): number => {
      const p = add(add(o, r, s * 2 - 1), u, t), sh = shade(p);
      return vert(p, sh.n, cell, s, t, sh.tint ?? tint, sh.k, sway[0] + (sway[1] - sway[0]) * t);
    };
    const a = at(0, 0), b = at(1, 0), c = at(0, 1), d = at(1, 1);
    g.i.push(a, b, c, b, d, c);
  };
  /** Tronc ou branche : tube à travers les points [x, y, z, rayon]. */
  const tube = (cell: Cell, pts: ReadonlyArray<readonly [number, number, number, number]>, sides: number, tint: Rgb, sway = 0): void => {
    let v = 0;
    const base = g.p.length / 3;
    pts.forEach((q, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const s = unit(cross(t, Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), w = cross(t, s);
      if (i > 0) v += Math.hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2]) * 0.4;
      for (let j = 0; j <= sides; j++) {
        const h = (j / sides) * Math.PI * 2;
        const n: V3 = unit(add(add([0, 0, 0], s, Math.cos(h)), w, Math.sin(h)));
        const zig = v % 2 > 1 ? 2 - (v % 2) : v % 2; // l'écorce se répète en miroir dans sa case
        vert(add([q[0], q[1], q[2]], n, q[3]), n, cell, j / sides, zig, tint, 0.8 + 0.25 * Math.min(1, q[1] / 3), sway * (i / (pts.length - 1)));
      }
    });
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < sides; j++) { const k = base + i * (sides + 1) + j, l = k + sides + 1; g.i.push(k, l, k + 1, k + 1, l, l + 1); }
  };
  /** Masse opaque bosselée (rocher, cœur sombre d'un feuillage) ; `chiseled` : facettes nettes. */
  const blob = (cell: Cell, c: V3, r: V3, bump: number, chiseled: boolean, tint: Rgb, k: (y: number) => number, rows = 4, sway = 0): void => {
    const cols = rows + 2, salt = rnd() * 99;
    const at = (i: number, j: number): V3 => {
      const a = ((j % cols) / cols) * Math.PI * 2 + (i % 2) * (Math.PI / cols), t = (i / rows) * Math.PI;
      const m = 1 + (hash2(i, i === 0 || i === rows ? 0 : j % cols, salt) - 0.5) * bump;
      return [c[0] + Math.sin(t) * Math.cos(a) * r[0] * m, c[1] + Math.cos(t) * r[1] * m, c[2] + Math.sin(t) * Math.sin(a) * r[2] * m];
    };
    const tri = (a: V3, b: V3, d: V3): void => {
      let flat = unit(cross([d[0] - a[0], d[1] - a[1], d[2] - a[2]], [b[0] - a[0], b[1] - a[1], b[2] - a[2]]));
      if (flat[0] * (a[0] - c[0]) + flat[1] * (a[1] - c[1]) + flat[2] * (a[2] - c[2]) < 0) flat = [-flat[0], -flat[1], -flat[2]];
      const u0 = rnd() * 0.5, v0 = rnd() * 0.5;
      const ids = [a, b, d].map((p, q) => vert(p, chiseled ? flat : unit([p[0] - c[0], p[1] - c[1], p[2] - c[2]]), cell, u0 + (q === 1 ? 0.5 : 0), v0 + (q === 2 ? 0.5 : 0), tint, k((p[1] - c[1]) / r[1]), sway));
      g.i.push(ids[0], ids[1], ids[2]);
    };
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const odd = i % 2, a = at(i, j), b = at(i, j + 1), d = at(i + 1, j + odd), e = at(i + 1, j + 1);
        if (i > 0) { if (odd) tri(a, b, at(i + 1, j + 1)); else tri(a, b, at(i + 1, j)); }
        if (i < rows - 1) { if (odd) tri(a, at(i + 1, j + 1), d === e ? at(i + 1, j) : at(i + 1, j)); else tri(b, e, at(i + 1, j)); }
      }
    }
  };
  /** Boule de feuillage : cœur sombre et cartes tangentes ; normales tournées vers l'extérieur de la COURONNE entière. */
  const puff = (cell: Cell, c: V3, r: number, squash: number, n: number, crown: { c: V3; r: number; dark: number }, tint: Rgb, size = 1.45): void => {
    const shade: Shade = (p) => {
      const o: V3 = [p[0] - crown.c[0], p[1] - crown.c[1], p[2] - crown.c[2]];
      const lift = Math.min(1, Math.max(0, o[1] / crown.r * 0.5 + 0.5)), out = Math.min(1, Math.hypot(...o) / crown.r);
      return { n: unit([o[0], o[1] + crown.r * 0.45, o[2]]), k: (crown.dark + (1 - crown.dark) * lift) * (0.7 + 0.4 * out) };
    };
    blob('pierre', c, [r * 0.66, r * 0.66 * squash, r * 0.66], 0.3, false, [tint[0] * 0.8, tint[1] * 0.84, tint[2] * 0.76], (y) => crown.dark * 0.85 + 0.15 * (y + 1), 3, 0.3);
    const spin = rnd() * 9;
    for (let i = 0; i < n; i++) {
      const y = 1 - ((i + 0.5) / n) * 1.62, a = i * 2.39996 + spin, q = Math.sqrt(Math.max(0, 1 - y * y));
      const d: V3 = [Math.cos(a) * q, y, Math.sin(a) * q];
      const side = unit(cross(Math.abs(d[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0], d)), lift = cross(d, side);
      const roll = rnd() * Math.PI * 2, tilt = (rnd() - 0.5) * 1.1;
      const R = unit(add(add([0, 0, 0], side, Math.cos(roll)), lift, Math.sin(roll)));
      const U = unit(add(add(add([0, 0, 0], side, -Math.sin(roll)), lift, Math.cos(roll)), d, tilt));
      const h = r * size * (0.85 + rnd() * 0.3), m: V3 = [c[0] + d[0] * r * 0.74, c[1] + d[1] * r * 0.74 * squash, c[2] + d[2] * r * 0.74];
      card(cell, add(m, U, -h / 2), [R[0] * h / 2, R[1] * h / 2, R[2] * h / 2], [U[0] * h, U[1] * h, U[2] * h], tint, [0.45, 0.85], shade);
    }
  };
  /** Touffe : cartes verticales croisées, éclairées comme le sol (normale vers le haut). */
  const tuft = (cell: Cell, n: number, w: number, h: number, tint: Rgb, dark = 0.62, spread = 0, lean = 0): void => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI + rnd() * 0.5, ca = Math.cos(a), sa = Math.sin(a), off = (rnd() - 0.5) * spread;
      card(cell, [-sa * off, -0.03, ca * off], [ca * w / 2, 0, sa * w / 2], [-sa * lean * h, h, ca * lean * h], tint, [0, 1],
        (p) => ({ n: [0, 1, 0], k: dark + (1.08 - dark) * Math.min(1, p[1] / h) }));
    }
  };
  return { g, card, tube, blob, puff, tuft, rnd };
}
type Sculptor = ReturnType<typeof sculptor>;

// ── Espèces ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const BARK: Rgb = [0.74, 0.6, 0.48], OLD_BARK: Rgb = [0.66, 0.6, 0.53], PINE_BARK: Rgb = [0.82, 0.52, 0.37];

function broadleaf(s: Sculptor, near: boolean, o: { cell: Cell; bark: Cell; barkTint: Rgb; h: number; trunk: number; tint: Rgb; puffs: ReadonlyArray<readonly [number, number, number, number]>; dark: number }): void {
  const mid = o.puffs.reduce((a, p) => a + p[1], 0) / o.puffs.length;
  const crown = { c: [0, mid - 0.3, 0] as V3, r: Math.max(...o.puffs.map((p) => Math.hypot(p[0], p[1] - mid, p[2]) + p[3])), dark: o.dark };
  const sides = near ? 7 : 4;
  s.tube(o.bark, [[0, -0.5, 0, o.trunk * 1.9], [0.04, 0.35, 0.03, o.trunk * 1.12], [0.12, o.h * 0.3, -0.06, o.trunk * 0.85], [0.03, o.h * 0.6, 0.05, o.trunk * 0.5]], sides, o.barkTint, 0.12);
  if (near) for (const p of o.puffs.slice(0, 4)) s.tube(o.bark, [[0.1, o.h * 0.3, -0.05, o.trunk * 0.5], [p[0] * 0.5, (o.h * 0.3 + p[1]) / 2 - 0.2, p[2] * 0.5, o.trunk * 0.34], [p[0], p[1], p[2], o.trunk * 0.14]], 4, o.barkTint, 0.2);
  for (const p of o.puffs) s.puff(o.cell, [p[0], p[1], p[2]], p[3], 0.86, near ? 11 : 5, crown, o.tint, near ? 1.4 : 1.95);
}

function conifer(s: Sculptor, near: boolean, h: number, spread: number, tint: Rgb, snow: boolean): void {
  s.tube('ecorce', [[0, -0.5, 0, 0.42], [0, 0.4, 0, 0.27], [0, h * 0.92, 0, 0.05]], near ? 6 : 3, BARK, 0.15);
  const frost = (k: number, white: number): Rgb => [(tint[0] * (1 - white) + 1.25 * white) * k, (tint[1] * (1 - white) + 1.32 * white) * k, (tint[2] * (1 - white) + 1.45 * white) * k];
  if (!near) { // de loin, la branche dessinée fait un sapin entier : trois silhouettes croisées, leur pointe basse sous terre
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI, w = spread * 1.02;
      s.card('sapin', [0, -h * 0.2, 0], [Math.cos(a) * w, 0, Math.sin(a) * w], [0, h * 1.2, 0], tint, [0.1, 0.6], (p) => ({ n: unit([p[0], spread * 0.9, p[2]]), k: 1, tint: frost(0.62 + 0.34 * (p[1] / h), snow ? 0.72 : 0) }));
    }
    return;
  }
  const tiers = 10;
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers, y = 1.1 + (h - 1.5) * f, R = spread * (1 - f) ** 0.86 + 0.32, n = f < 0.6 ? 8 : 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + t * 0.77 + s.rnd() * 0.3, ca = Math.cos(a), sa = Math.sin(a), r = R * (0.88 + s.rnd() * 0.24), w = r * 0.62;
      s.card('sapin', [0, y + r * 0.2, 0], [-sa * w, 0, ca * w], [ca * r, -r * 0.44, sa * r], tint, [0.1 + f * 0.2, 0.55 + f * 0.25], (p) => {
        const out = Math.min(1, hypot(p[0], p[2]) / R);
        return { n: unit([ca * 0.55, 0.85, sa * 0.55]), k: 1, tint: frost((0.4 + 0.62 * out) * (0.78 + 0.3 * f), snow ? smoothstep(0.35, 0.95, out + s.rnd() * 0.25) : 0) };
      });
    }
  }
  for (const [x, z] of [[0.3, 0], [0, 0.3]]) s.card('sapin', [0, h - 1.2, 0], [x, 0, z], [0, 1.55, 0], frost(snow ? 1 : 0.95, snow ? 0.8 : 0), [0.3, 0.8], () => ({ n: [0, 1, 0], k: 1 })); // la flèche
}

function deadwood(s: Sculptor, near: boolean, h: number, tint: Rgb): void {
  s.tube('ecorce', [[0, -0.5, 0, 0.5], [0.05, 0.5, 0, 0.3], [0.3, h * 0.45, 0.1, 0.22], [0.12, h * 0.75, -0.12, 0.13], [0.35, h, 0.05, 0.03]], near ? 6 : 4, tint, 0.1);
  const n = near ? 8 : 4;
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + 0.4, y = h * (0.38 + 0.5 * (i / n)), l = h * (0.42 - 0.24 * (i / n));
    const e: V3 = [Math.cos(a) * l, y + l * 0.55, Math.sin(a) * l];
    s.tube('ecorce', [[0.22, y, 0, 0.12], [e[0] * 0.55, y + l * 0.12, e[2] * 0.55, 0.075], [e[0], e[1], e[2], 0.02]], 4, tint, 0.3);
    if (near) s.tube('ecorce', [[e[0] * 0.6, y + l * 0.16, e[2] * 0.6, 0.05], [e[0] * 0.75 + 0.35 * Math.sin(a), y + l * 0.75, e[2] * 0.75 - 0.35 * Math.cos(a), 0.015]], 3, tint, 0.4);
  }
}

function boulder(s: Sculptor, near: boolean, list: ReadonlyArray<readonly [number, number, number, number, number]>, tint: Rgb): void {
  for (const [x, y, z, r, tall] of list) s.blob('pierre', [x, y, z], [r, r * tall, r * 0.86], 0.42, true, tint, (h) => 0.62 + 0.3 * (h + 1), near ? 5 : 3);
}

interface Species {
  /** Distance d'affichage (u) ; 0 = suit le preset (arbres). */
  range: number;
  /** Rayon d'ombre peinte au sol, par unité d'échelle. */
  shade?: number;
  /** Projette une ombre portée quand il est proche. */
  casts?: boolean;
  /**
   * Assez haut pour cacher le joueur. 1 : s'efface devant lui ; 2 : aussi au-dessus de lui, ses branches touchent le sol ;
   * 3 : bloc de pierre, seulement s'il coupe la ligne de vue.
   */
  tall?: 1 | 2 | 3;
  size: readonly [number, number];
  build(s: Sculptor, near: boolean): void;
  /** Teintes tirées au sort, multipliées à la peinture. */
  hues: ReadonlyArray<Rgb>;
}
const FLOWER_HUES: ReadonlyArray<Rgb> = [[1, 0.97, 0.9], [1, 0.78, 0.25], [0.72, 0.58, 1], [1, 0.45, 0.42], [0.55, 0.72, 1]];
const STONE_HUES: ReadonlyArray<Rgb> = [[0.92, 0.9, 0.86], [0.8, 0.82, 0.86], [1, 0.96, 0.88]];
const SPECIES = {
  chene: {
    range: 0, shade: 3, tall: 1, casts: true, size: [0.85, 1.35], hues: [[0.94, 1, 0.8], [1.08, 1.05, 0.72], [0.82, 0.94, 0.72]],
    build: (s, near) => broadleaf(s, near, { cell: 'feuilles', bark: 'ecorce', barkTint: OLD_BARK, h: 6.6, trunk: 0.34, tint: [0.56, 0.68, 0.32], dark: 0.5, puffs: [[0.2, 5.9, 0, 1.75], [1.75, 4.6, 0.5, 1.45], [-1.65, 4.75, -0.5, 1.5], [0.3, 4.55, -1.75, 1.35], [-0.35, 4.45, 1.75, 1.4], [1, 6.2, -0.95, 1.15]] }),
  },
  bouleau: {
    range: 0, shade: 1.7, tall: 1, casts: true, size: [0.85, 1.25], hues: [[1, 1, 0.8], [1.1, 1.02, 0.6], [0.9, 1, 0.75]],
    build: (s, near) => broadleaf(s, near, { cell: 'bouleau', bark: 'bouleau-tronc', barkTint: [1.05, 1.03, 1], h: 7.4, trunk: 0.17, tint: [0.74, 0.82, 0.38], dark: 0.6, puffs: [[0.1, 7, 0, 0.95], [0.75, 5.9, 0.3, 0.95], [-0.7, 5.7, -0.35, 1], [0.2, 4.6, -0.8, 0.9], [-0.3, 4.4, 0.8, 0.92]] }),
  },
  roux: {
    range: 0, shade: 2, tall: 1, casts: true, size: [0.8, 1.2], hues: [[1.1, 0.95, 0.8], [1.1, 0.72, 0.6], [1.15, 1.15, 0.7]],
    build: (s, near) => broadleaf(s, near, { cell: 'feuilles', bark: 'ecorce', barkTint: OLD_BARK, h: 6, trunk: 0.24, tint: [0.82, 0.46, 0.17], dark: 0.5, puffs: [[0, 5.7, 0, 1.4], [1.2, 4.6, 0.4, 1.2], [-1.1, 4.5, -0.5, 1.25], [0.2, 4.2, 1.2, 1.1]] }),
  },
  sapin: {
    range: 0, shade: 2.3, tall: 2, casts: true, size: [0.75, 1.25], hues: [[0.86, 1, 0.9], [1, 1.05, 0.85], [0.75, 0.9, 0.86]],
    build: (s, near) => conifer(s, near, 9.6, 2.9, [0.36, 0.5, 0.36], false),
  },
  'sapin-neige': {
    range: 0, shade: 2, tall: 2, casts: true, size: [0.65, 1.2], hues: [[1, 1, 1], [0.92, 0.97, 1.03]],
    build: (s, near) => conifer(s, near, 8.4, 2.5, [0.25, 0.37, 0.33], true),
  },
  pin: {
    range: 0, shade: 2.4, tall: 1, casts: true, size: [0.8, 1.25], hues: [[1, 1, 0.9], [0.9, 1, 0.8], [1.08, 1.04, 0.8]],
    build: (s, near) => {
      const crown = { c: [0.6, 6.6, 0] as V3, r: 3.2, dark: 0.45 };
      s.tube('ecorce', [[-0.35, -0.5, 0, 0.44], [-0.2, 0.5, 0, 0.27], [0.25, 3.2, 0.15, 0.2], [0.5, 6.7, 0, 0.11]], near ? 6 : 4, PINE_BARK, 0.15);
      for (const [x, y, z, r] of [[0.5, 7.5, 0, 1.5], [2.1, 6.9, 0.5, 1.15], [-1, 6.8, -0.5, 1.25], [0.6, 6.7, -1.6, 1.1], [0.3, 6.9, 1.6, 1.15]] as const) {
        if (near) s.tube('ecorce', [[0.36, 4.9, 0.08, 0.1], [x, y - 0.3, z, 0.05]], 4, PINE_BARK, 0.2);
        s.puff('pin', [x, y, z], r, 0.52, near ? 10 : 5, crown, [0.5, 0.64, 0.36], near ? 1.35 : 1.8);
      }
    },
  },
  saule: {
    range: 0, shade: 3, tall: 2, casts: true, size: [0.85, 1.25], hues: [[1, 1, 0.9], [0.9, 0.95, 0.8], [1.05, 1, 0.75]],
    build: (s, near) => {
      broadleaf(s, near, { cell: 'bouleau', bark: 'ecorce', barkTint: OLD_BARK, h: 5.6, trunk: 0.42, tint: [0.62, 0.7, 0.36], dark: 0.52, puffs: [[0, 5.4, 0, 1.6], [1.5, 4.7, 0.6, 1.35], [-1.4, 4.7, -0.6, 1.4], [0.3, 4.6, -1.5, 1.3], [-0.4, 4.6, 1.5, 1.3]] });
      const n = near ? 15 : 8;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, r = 2.1 + (i % 3) * 0.42, h = 3.3 + s.rnd() * 1.1, w = near ? 0.95 : 1.6, ca = Math.cos(a), sa = Math.sin(a);
        s.card('saule', [ca * (r + 0.25), 5 - h, sa * (r + 0.25)], [-sa * w, 0, ca * w], [-ca * 0.25, h, -sa * 0.25], [0.56, 0.66, 0.3], [1, 0.35], (p) => ({ n: unit([ca, 0.6, sa]), k: 0.55 + 0.1 * p[1] }));
      }
    },
  },
  'arbre-mort': { range: 0, tall: 1, casts: true, size: [0.75, 1.35], hues: [[1, 1, 1], [0.8, 0.8, 0.85]], build: (s, near) => deadwood(s, near, 5.6, [0.55, 0.5, 0.47]) },
  buisson: {
    range: 95, shade: 1, casts: true, size: [0.7, 1.4], hues: [[1, 1, 0.9], [1.1, 1.05, 0.75], [0.8, 0.92, 0.8]],
    build: (s, near) => {
      const crown = { c: [0, 0.35, 0] as V3, r: 1.35, dark: 0.5 };
      for (const [x, y, z, r] of [[0, 0.62, 0, 0.72], [0.72, 0.42, 0.2, 0.52], [-0.6, 0.45, -0.3, 0.56]] as const) s.puff('feuilles', [x, y, z], r, 0.85, near ? 8 : 4, crown, [0.5, 0.63, 0.3], 1.5);
    },
  },
  ajonc: {
    range: 90, shade: 0.8, casts: true, size: [0.7, 1.3], hues: [[1, 0.95, 1], [0.92, 0.96, 0.86], [1.12, 0.98, 0.94]],
    build: (s, near) => { // touffe verte et basse, d'où montent les fleurs mauves
      const crown = { c: [0, 0.2, 0] as V3, r: 1.1, dark: 0.5 };
      for (const [x, y, z, r] of [[0.1, 0.2, -0.1, 0.72], [0.62, 0.14, 0.3, 0.5], [-0.6, 0.14, -0.3, 0.52]] as const) s.puff('feuilles', [x, y, z], r, 0.55, near ? 6 : 3, crown, [0.42, 0.46, 0.27], 1.3);
      for (const [x, z, h, k] of [[0, 0, 0.72, 1], [0.5, 0.25, 0.58, 0.8], [-0.45, -0.3, 0.62, 0.85], [0.1, 0.55, 0.5, 0.75]] as const) {
        const q = s.rnd() * 3;
        for (let i = 0; i < (near ? 3 : 2); i++) { const a = q + i * (near ? 1.05 : 1.57), ca = Math.cos(a) * k * 0.55, sa = Math.sin(a) * k * 0.55; s.card('bruyere', [x, 0.12, z], [ca, 0, sa], [0, h, 0], [0.74, 0.5, 0.7], [0.2, 0.9], (p) => ({ n: [0, 1, 0], k: 0.62 + 0.6 * p[1] })); }
      }
    },
  },
  rocher: { range: 0, shade: 1.5, tall: 3, casts: true, size: [0.5, 1.7], hues: STONE_HUES, build: (s, near) => boulder(s, near, [[0, 0.35, 0, 1.15, 0.9], [1.05, 0.12, 0.5, 0.6, 0.8], [-0.85, 0.06, 0.65, 0.42, 0.8]], [0.6, 0.6, 0.58]) },
  aiguille: { range: 0, shade: 1.4, tall: 3, casts: true, size: [0.7, 1.6], hues: STONE_HUES, build: (s, near) => boulder(s, near, [[0, 1, 0, 0.95, 2.1], [0.85, 0.45, 0.35, 0.62, 1.6], [-0.7, 0.2, -0.5, 0.55, 1.1]], [0.6, 0.58, 0.55]) },
  souche: {
    range: 55, casts: true, size: [0.8, 1.4], hues: [[1, 1, 1], [0.85, 0.9, 0.8]],
    build: (s, near) => {
      s.tube('ecorce', [[0, -0.3, 0, 0.55], [0, 0.12, 0, 0.36], [0.02, 0.5, 0.02, 0.32]], 8, BARK);
      s.tube('coupe', [[0.02, 0.49, 0.02, 0.33], [0.02, 0.52, 0.02, 0.001]], 8, [1, 1, 1]);
      if (near) for (let i = 0; i < 4; i++) { const a = i * 1.7; s.tube('ecorce', [[Math.cos(a) * 0.2, 0.2, Math.sin(a) * 0.2, 0.12], [Math.cos(a) * 0.8, -0.06, Math.sin(a) * 0.8, 0.05]], 4, BARK); }
    },
  },
  'tronc-couche': {
    range: 65, shade: 1, casts: true, size: [0.8, 1.3], hues: [[1, 1, 1], [0.85, 0.95, 0.8]],
    build: (s) => {
      s.tube('ecorce', [[-1.9, 0.26, 0, 0.36], [-0.4, 0.28, 0.06, 0.33], [1.7, 0.2, -0.05, 0.24]], 8, [0.6, 0.55, 0.42]);
      s.tube('coupe', [[-1.89, 0.26, 0, 0.35], [-1.92, 0.26, 0, 0.001]], 8, [1, 1, 1]);
      s.tube('ecorce', [[0.5, 0.35, 0, 0.11], [0.75, 0.95, 0.35, 0.03]], 4, BARK);
    },
  },
  fougere: {
    range: 48, size: [0.7, 1.35], hues: [[1, 1, 0.9], [0.85, 0.98, 0.75], [1.1, 1, 0.7]],
    build: (s, near) => {
      const n = near ? 7 : 4;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + s.rnd() * 0.4, ca = Math.cos(a), sa = Math.sin(a), r = 0.78 + s.rnd() * 0.25;
        s.card('fougere', [ca * 0.06, 0.02, sa * 0.06], [-sa * 0.26, 0, ca * 0.26], [ca * r, 0.52, sa * r], [0.4, 0.56, 0.24], [0, 0.8], (p) => ({ n: [0, 1, 0], k: 0.5 + 0.6 * Math.min(1, Math.hypot(p[0], p[2])) }));
      }
    },
  },
  roseau: { range: 75, size: [0.8, 1.45], hues: [[1, 1, 0.9], [1.12, 1.02, 0.75], [0.85, 0.95, 0.75]], build: (s, near) => s.tuft('roseau', near ? 4 : 2, 1.25, 1.75, [0.56, 0.62, 0.32], 0.5, 0.5) },
  fleurs: { range: 42, size: [0.75, 1.3], hues: FLOWER_HUES, build: (s, near) => s.tuft('fleurs', near ? 3 : 2, 0.72, 0.56, [1, 1, 1], 0.6, 0.25) },
  'herbes-hautes': { range: 48, size: [0.75, 1.4], hues: [[1.1, 1.02, 0.72], [0.95, 1, 0.72], [1.2, 1.08, 0.75]], build: (s, near) => s.tuft('herbe-folle', near ? 4 : 2, 1.05, 0.95, [0.68, 0.68, 0.38], 0.55, 0.4) },
  champignons: {
    range: 34, size: [0.7, 1.7], hues: [[1, 0.42, 0.3], [0.95, 0.72, 0.45], [0.75, 0.6, 0.95]],
    build: (s) => {
      for (const [x, z, h, r] of [[0, 0, 0.3, 0.17], [0.2, 0.1, 0.19, 0.11], [-0.13, 0.16, 0.15, 0.09]] as const) {
        s.tube('bouleau-tronc', [[x, -0.05, z, 0.045], [x, h, z, 0.035]], 5, [1.1, 1.15, 1.2]);
        s.tube('coupe', [[x, h - 0.03, z, r], [x, h + r * 0.35, z, r * 0.8], [x, h + r * 0.62, z, 0.005]], 7, [1.1, 1.1, 1.1]);
      }
    },
  },
  nenuphar: { range: 60, size: [0.8, 1.5], hues: [[1, 1, 0.9], [0.85, 1, 0.8]], build: (s) => s.card('nenuphar', [0, 0, -0.8], [0.8, 0, 0], [0, 0, 1.6], [0.5, 0.66, 0.34], [0, 0], () => ({ n: [0, 1, 0], k: 1 })) },
} satisfies Record<string, Species>;
export type SpeciesId = keyof typeof SPECIES;

/** Ce qui pousse où : arbres et rochers [espèce, poids], leur densité en clairière et en bosquet, puis le sous-bois. */
interface BiomeFlora { trees: ReadonlyArray<readonly [SpeciesId, number]>; open: number; grove: number; under: ReadonlyArray<readonly [SpeciesId, number]>; low: number }
const BIOME_FLORA: Record<BiomeId, BiomeFlora> = {
  prairie: { trees: [['chene', 5], ['bouleau', 2], ['buisson', 3], ['rocher', 1.1]], open: 0.035, grove: 0.6, under: [['fleurs', 6], ['herbes-hautes', 5], ['buisson', 0.6], ['fougere', 0.6]], low: 0.42 },
  lisiere: { trees: [['bouleau', 5], ['roux', 3], ['chene', 2], ['buisson', 3], ['souche', 0.5]], open: 0.12, grove: 0.62, under: [['fleurs', 4], ['fougere', 4], ['herbes-hautes', 3], ['champignons', 0.7]], low: 0.5 },
  'bois-sombres': { trees: [['sapin', 9], ['chene', 1.6], ['arbre-mort', 0.6], ['souche', 0.6], ['tronc-couche', 0.6], ['rocher', 0.5]], open: 0.24, grove: 0.62, under: [['fougere', 8], ['champignons', 2], ['buisson', 0.8]], low: 0.55 },
  landes: { trees: [['ajonc', 8], ['rocher', 1.2], ['aiguille', 0.5], ['pin', 0.7], ['arbre-mort', 0.4]], open: 0.1, grove: 0.82, under: [['ajonc', 3], ['herbes-hautes', 5], ['fleurs', 0.6]], low: 0.5 },
  falaises: { trees: [['pin', 5], ['rocher', 3], ['aiguille', 1.4], ['buisson', 1.4]], open: 0.09, grove: 0.42, under: [['herbes-hautes', 5], ['fleurs', 1], ['buisson', 0.4]], low: 0.3 },
  marais: { trees: [['saule', 5], ['arbre-mort', 2.4], ['buisson', 1.4], ['tronc-couche', 0.8]], open: 0.1, grove: 0.45, under: [['fougere', 2], ['herbes-hautes', 4], ['champignons', 0.8], ['roseau', 2]], low: 0.42 },
  cretes: { trees: [['sapin-neige', 7], ['rocher', 1.7], ['aiguille', 0.7], ['arbre-mort', 0.3]], open: 0.06, grove: 0.6, under: [], low: 0 },
  ruines: { trees: [['arbre-mort', 5], ['buisson', 1], ['rocher', 1.6], ['aiguille', 0.6]], open: 0.07, grove: 0.34, under: [['herbes-hautes', 5], ['champignons', 0.6], ['fleurs', 0.4]], low: 0.26 },
};
const pickSpecies = (list: ReadonlyArray<readonly [SpeciesId, number]>, roll: number): SpeciesId => {
  let acc = roll * list.reduce((a, [, w]) => a + w, 0);
  for (const [id, w] of list) { acc -= w; if (acc < 0) return id; }
  return list[0][0];
};

/** Lieux dégagés [x, z, rayon sans arbre, rayon sans herbe]. */
const CLEAR: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 18.5, 0], // la place a ses propres pavés : seule l'herbe s'arrête aux avenues
  ...HAMLETS.map((h) => [h.x, h.z, h.r + 3, 0] as const),
  ...OUTPOSTS.map((o) => [o.x, o.z, 9, 3.2] as const),
  ...POIS.map((p) => [p.x, p.z, p.kind === 'cathedrale' ? 15 : p.kind === 'epave' ? 14 : p.kind === 'ossements' ? 13 : 9, 2.4] as const),
  ...CAMPS.map((c) => [c.x, c.z, Math.max(8, c.r * 0.8), 2] as const),
  ...SHORTCUTS.flatMap((s) => [s.a, s.b]).map((e) => [e.x, e.z, 8, 1.5] as const),
  ...DECKS.map((d) => [d.x, d.z, d.len / 2 + 2, 0] as const),
  ...SOLIDS.map((s) => [s.x, s.z, s.r + 3, s.r + 0.3] as const),
];
const clearAt = (x: number, z: number, k: 2 | 3): boolean => CLEAR.some((c) => { const dx = x - c[0], dz = z - c[1]; return dx * dx + dz * dz < c[k] * c[k]; });
/** Pavés du village (place et avenues). */
const onPaving = (x: number, z: number): boolean => { const d = hypot(x, z); return d < 15.6 && (d < 3.8 || Math.abs(x) < 1.6 || Math.abs(z) < 1.6); };

// ── Rendu ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface FloraOptions { seed: number; terrain: Terrain; treeRange: number; treeDensity: number; grassPerCell: number; atlas: number; reducedMotion?: boolean }
export interface Flora {
  /** Peuple une dalle de terrain (centre) ; `refresh` suivant l'affichera. */
  scatter(x: number, z: number): void;
  /** Un sujet remarquable, posé à la main (chêne géant d'un lieu-dit). */
  plant(id: SpeciesId, x: number, z: number, scale: number): void;
  /** Suit le joueur : réécrit les instances visibles s'il a avancé ou si une dalle vient d'arriver. */
  refresh(x: number, z: number, view: { eyeX: number; eyeZ: number; halfWidth: number }): void;
  /** Meshes proches qui projettent une ombre. */
  casters: Mesh[];
  material: StandardMaterial;
  meshes: Mesh[];
  /** Nombre d'arbres et de rochers posés (tests, diagnostics). */
  count(): number;
  dispose(): void;
}

const NEAR = 36; // au-delà : maillage allégé, sans ombre portée
const STRIDE = 8; // x, y, z, échelle, cos, sin, teinte (index), hauteur relative
const GRASS_CELL = 6, GRASS_SPAN = 9, GRASS_AHEAD = 14, GRASS_REACH = 25;

interface Layer { mesh: Mesh; matrices: Float32Array; colors: Float32Array; n: number }

export function createFlora(scene: Scene, opts: FloraOptions): Flora {
  const { seed, terrain } = opts;
  const size = opts.atlas * GRID;
  const atlas = RawTexture.CreateRGBATexture(paintOnce(`flore:${opts.atlas}`, () => paintFloraAtlas(opts.atlas, seed)), size, size, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
  atlas.wrapU = atlas.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
  atlas.hasAlpha = true;
  atlas.anisotropicFilteringLevel = 4;
  const mat = new StandardMaterial('floraMat', scene);
  mat.diffuseTexture = atlas;
  mat.diffuseColor = new Color3(0.5, 0.5, 0.5);
  mat.specularColor = Color3.Black();
  mat.alphaCutOff = 0.32; // `transparencyMode` laissé nul : Babylon découpe alors AVANT de calculer l'éclairage
  mat.backFaceCulling = false;
  mat.twoSidedLighting = false; // les normales pointent hors de la couronne : dos et face reçoivent la même lumière
  const start = performance.now();
  const wind = opts.reducedMotion ? 0 : 1;
  new ShaderPatch(mat, {
    name: 'FloraPatch',
    uniforms: [{ name: 'uWind', size: 4, type: 'vec4' }, ...SEE_THROUGH.uniforms],
    vertex: {
      // instanceColor.a = distance d'affichage : la plante rapetisse avant de disparaître ; + 1000 × `tall` : elle
      // s'efface en entier quand son houppier passe entre la caméra et le joueur ou contre l'objectif (pixel par
      // pixel, on verrait son cœur sombre). vFade : effacement, puis distance où chaque pixel s'efface à son tour.
      CUSTOM_VERTEX_DEFINITIONS: 'varying vec2 vFade;',
      CUSTOM_VERTEX_UPDATE_WORLDPOS: `{
        vec3 root = finalWorld[3].xyz;
        vFade = vec2(0.0, 8.5);
        #if defined(INSTANCESCOLOR) && defined(INSTANCES)
        float reach = mod(instanceColor.a, 1000.0);
        float tall = floor(instanceColor.a / 1000.0);
        if (tall > 0.0) {
          vec2 line = uEye.xz - uFocus.xz, rel = root.xz - uFocus.xz;
          float crown = 2.2 * length(finalWorld[0].xyz), len = max(length(line), 0.1), along = dot(rel, line) / len, side = abs(rel.x * line.y - rel.y * line.x) / len;
          float between = (1.0 - smoothstep(-0.7, 0.7, side - crown - 0.1 * (len - along))) * smoothstep(0.8, 2.4, along + crown * (tall > 2.0 ? 0.7 : tall > 1.0 ? 1.3 : 0.0));
          if (tall > 2.0) vFade.x = between * smoothstep(-0.6, 0.2, root.y + crown - mix(uFocus.y, uEye.y, along / len));
          else vFade = vec2(max(between, 1.0 - smoothstep(4.5, 8.0, distance(root.xz, uEye.xz) - crown)), 3.0);
        }
        vec2 hub = uFocus.xz - vec2(0.0, reach < 30.0 ? ${GRASS_AHEAD.toFixed(1)} : 0.0);
        worldPos.xyz = root + (worldPos.xyz - root) * smoothstep(reach, reach * 0.84, distance(root.xz, hub));
        #endif
        float t = uWind.x;
        float gust = 0.55 + 0.45 * sin(t * 0.55 + root.x * 0.045 + root.z * 0.03);
        float flutter = sin(t * 1.9 + root.x * 0.7 + root.z * 0.9 + worldPos.y * 0.6) * 0.5 + sin(t * 4.3 + worldPos.x * 2.1 + worldPos.z * 1.7) * 0.18;
        worldPos.xz += uWind.yz * color.a * gust * (0.6 + flutter);
      }`,
    },
    fragment: {
      CUSTOM_FRAGMENT_DEFINITIONS: 'varying vec2 vFade;',
      CUSTOM_FRAGMENT_MAIN_BEGIN: `{
        float hole = max(vFade.x, 1.0 - smoothstep(vFade.y * 0.7, vFade.y, length(vPositionW - uEye)));
        if (hole > 0.01 && ${DITHER} < hole) discard;
      }`,
      CUSTOM_FRAGMENT_BEFORE_FOG: 'color.rgb *= 1.6;',
    },
    bind: (ubo) => {
      ubo.updateFloat4('uWind', ((performance.now() - start) / 1000) * wind, 0.16 * wind, 0.07 * wind, 0);
      SEE_THROUGH.bind(ubo, scene);
    },
  });
  mat.freeze();

  const layer = (name: string, build: (s: Sculptor) => void, salt: number): Layer => {
    const s = sculptor(mulberry32(seed + salt));
    build(s);
    const mesh = new Mesh(name, scene);
    const data = new VertexData();
    data.positions = s.g.p; data.normals = s.g.n; data.uvs = s.g.uv; data.colors = s.g.c; data.indices = s.g.i;
    data.applyToMesh(mesh);
    mesh.hasVertexAlpha = false; // l'alpha du sommet est la souplesse au vent
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true; // la liste d'instances est déjà limitée au champ de vision
    mesh.doNotSyncBoundingInfo = true;
    mesh.setEnabled(false);
    return { mesh, matrices: new Float32Array(0), colors: new Float32Array(0), n: 0 };
  };
  const ids = Object.keys(SPECIES) as SpeciesId[];
  const species = ids.map((id, k) => {
    const def: Species = SPECIES[id];
    return { def, near: layer(`${id}_pres`, (s) => def.build(s, true), k * 7 + 1), far: layer(`${id}_loin`, (s) => def.build(s, false), k * 7 + 1) };
  });
  const reserve = (l: Layer, n: number): void => {
    if (l.matrices.length >= n * 16) return;
    const cap = Math.max(32, Math.ceil(n * 1.5));
    const m = new Float32Array(cap * 16), c = new Float32Array(cap * 4);
    m.set(l.matrices); c.set(l.colors);
    l.matrices = m; l.colors = c;
    l.mesh.thinInstanceSetBuffer('matrix', m, 16, false);
    l.mesh.thinInstanceSetBuffer('color', c, 4, false);
  };
  const push = (l: Layer, x: number, y: number, z: number, sx: number, sy: number, cos: number, sin: number, r: number, g: number, b: number, a: number): void => {
    reserve(l, l.n + 1);
    const m = l.matrices, i = l.n * 16, c = l.colors, j = l.n * 4;
    m[i] = cos * sx; m[i + 1] = 0; m[i + 2] = -sin * sx; m[i + 3] = 0;
    m[i + 4] = 0; m[i + 5] = sy; m[i + 6] = 0; m[i + 7] = 0;
    m[i + 8] = sin * sx; m[i + 9] = 0; m[i + 10] = cos * sx; m[i + 11] = 0;
    m[i + 12] = x; m[i + 13] = y; m[i + 14] = z; m[i + 15] = 1;
    c[j] = r; c[j + 1] = g; c[j + 2] = b; c[j + 3] = a;
    l.n++;
  };
  const flush = (l: Layer): void => {
    l.mesh.setEnabled(l.n > 0);
    if (l.n === 0) return;
    l.mesh.thinInstanceCount = l.n;
    l.mesh.thinInstanceBufferUpdated('matrix');
    l.mesh.thinInstanceBufferUpdated('color');
  };

  // Une dalle = un bloc de plantes par espèce, triées une fois pour toutes
  const plots: Array<{ x: number; z: number; bySpecies: Array<Float32Array | undefined> }> = [];
  let total = 0, dirty = true;
  const scatter = (cx: number, cz: number): void => {
    const lists: number[][] = ids.map(() => []);
    const plant = (id: SpeciesId, x: number, y: number, z: number, roll: number, dim = 1): void => {
      const k = ids.indexOf(id), def: Species = SPECIES[id];
      const scale = (def.size[0] + hash2(x, z, seed + 71) ** 1.4 * (def.size[1] - def.size[0])) * dim, a = hash2(x, z, seed + 72) * Math.PI * 2;
      lists[k].push(x, y, z, scale, Math.cos(a), Math.sin(a), Math.floor(roll * def.hues.length), 0.9 + hash2(x, z, seed + 73) * 0.22);
      if (def.shade) terrain.shade(x, z, def.shade * scale, 0.62);
      total++;
    };
    const step = 4.2 / Math.sqrt(opts.treeDensity);
    const half = TILE / 2;
    for (let gx = Math.ceil((cx - half) / step); gx * step < cx + half; gx++) {
      for (let gz = Math.ceil((cz - half) / step); gz * step < cz + half; gz++) {
        const r = (k: number): number => hash2(gx, gz, seed + 60 + k);
        const x = (gx + (r(0) - 0.5) * 0.95) * step, z = (gz + (r(1) - 0.5) * 0.95) * step;
        const y = terrain.groundAt(x, z);
        if (y < WATER_LEVEL - 1.4 || x * x + z * z > 304 * 304) continue;
        const mix = biomeMix(x, z), biome = pickBiome(mix, r(2)), f = BIOME_FLORA[biome];
        const grove = smoothstep(0.44, 0.6, fbm(x * 0.026 + 31, z * 0.026 + 31, seed + 77, 2));
        const slope = hypot(terrain.groundAt(x + 1, z) - terrain.groundAt(x - 1, z), terrain.groundAt(x, z + 1) - terrain.groundAt(x, z - 1)) / 2;
        if (y < WATER_LEVEL + 0.3) { // au bord de l'eau : roseaux ; plus loin dans les étangs calmes : nénuphars
          const shallow = y > WATER_LEVEL - 0.45;
          if (shallow && r(3) < 0.5 && hypot(x, z) < 262) plant('roseau', x, y - 0.05, z, r(4));
          else if (!shallow && mix.marais > 0.5 && r(3) < 0.4) plant('nenuphar', x, WATER_LEVEL + 0.03, z, r(4));
          continue;
        }
        const beach = y < 1.5 && terrain.lookAt(x, z).fine > 0.4 && biome !== 'cretes';
        const road = pathDistance(x, z, 5);
        if (road > 3.4 && !clearAt(x, z, 2)) {
          const chance = beach ? 0.05 : f.open + (f.grove - f.open) * grove;
          if (r(3) < chance) {
            const id = beach ? (r(5) < 0.55 ? 'pin' : 'rocher') : pickSpecies(f.trees, r(5));
            const rocky = id === 'rocher' || id === 'aiguille';
            if (rocky || slope < 0.62) { plant(id, x, y - slope * 0.5, z, r(4)); continue; }
          } else if (slope > 0.75 && r(5) < 0.3) { plant('rocher', x, y - slope * 0.4, z, r(4), 0.8); continue; }
        }
        if (road > 1.7 && slope < 0.7 && !clearAt(x, z, 3) && !onPaving(x, z) && r(6) < (beach ? 0.12 : f.low)) plant(beach ? 'herbes-hautes' : pickSpecies(f.under, r(7)), x, y, z, r(8));
      }
    }
    plots.push({ x: cx, z: cz, bySpecies: lists.map((l) => (l.length ? Float32Array.from(l) : undefined)) });
    dirty = true;
  };

  const plant = (id: SpeciesId, x: number, z: number, scale: number): void => {
    const def: Species = SPECIES[id], a = hash2(x, z, seed + 72) * Math.PI * 2;
    if (def.shade) terrain.shade(x, z, def.shade * scale, 0.62);
    plots.push({ x, z, bySpecies: ids.map((k) => (k === id ? Float32Array.of(x, terrain.groundAt(x, z), z, scale, Math.cos(a), Math.sin(a), 0, 1) : undefined)) });
    total++;
    dirty = true;
  };

  // Herbe : cellules de 6 u autour d'un point en avant du joueur, chacune réécrite seulement quand elle entre
  const grass = layer('herbe', (s) => s.tuft('herbe', 2, 0.95, 0.5, [1.35, 1.35, 1.3], 0.8, 0.3), 991);
  grass.mesh.receiveShadows = true;
  const perCell = opts.grassPerCell, slots = GRASS_SPAN * GRASS_SPAN;
  const held = new Int32Array(slots * 2).fill(0x7fffffff);
  const cellCount = new Int32Array(slots);
  const cellM = new Float32Array(slots * perCell * 16), cellC = new Float32Array(slots * perCell * 4);
  const scratch: Layer = { mesh: grass.mesh, matrices: new Float32Array(perCell * 16), colors: new Float32Array(perCell * 4), n: 0 };
  const growCell = (slot: number, cx: number, cz: number): void => {
    scratch.n = 0;
    for (let i = 0; i < perCell; i++) {
      const r = (k: number): number => hash2(cx * 131 + i, cz * 17 + k, seed + 81);
      const x = (cx + r(0)) * GRASS_CELL, z = (cz + r(1)) * GRASS_CELL, y = terrain.groundAt(x, z);
      if (y < WATER_LEVEL + 0.12 || onPaving(x, z)) continue;
      const look = terrain.lookAt(x, z);
      const bare = Math.max(look.fine * 1.1, look.rock, look.dirt * 0.8);
      if (r(2) < bare || pathDistance(x, z, 3) < 1.9 + r(3) * 0.8 || clearAt(x, z, 3)) continue;
      const a = r(4) * Math.PI * 2, s = 0.75 + r(5) * 0.65, k = 0.96 + r(6) * 0.3, dry = r(7) * 0.16;
      push(scratch, x, y, z, s, s * (0.75 + r(8) * 0.6), Math.cos(a), Math.sin(a), look.rgb[0] * (k + dry), look.rgb[1] * k, look.rgb[2] * (k - dry), GRASS_REACH);
    }
    cellCount[slot] = scratch.n;
    cellM.set(scratch.matrices.subarray(0, scratch.n * 16), slot * perCell * 16);
    cellC.set(scratch.colors.subarray(0, scratch.n * 4), slot * perCell * 4);
  };
  const refreshGrass = (x: number, z: number): void => {
    if (!perCell) return;
    const ox = Math.floor(x / GRASS_CELL) - (GRASS_SPAN >> 1), oz = Math.floor((z - GRASS_AHEAD) / GRASS_CELL) - (GRASS_SPAN >> 1);
    let changed = false;
    for (let i = 0; i < GRASS_SPAN; i++) {
      for (let j = 0; j < GRASS_SPAN; j++) {
        const cx = ox + i, cz = oz + j;
        const slot = (((cx % GRASS_SPAN) + GRASS_SPAN) % GRASS_SPAN) * GRASS_SPAN + (((cz % GRASS_SPAN) + GRASS_SPAN) % GRASS_SPAN);
        if (held[slot * 2] === cx && held[slot * 2 + 1] === cz) continue;
        held[slot * 2] = cx; held[slot * 2 + 1] = cz;
        growCell(slot, cx, cz);
        changed = true;
      }
    }
    if (!changed) return;
    reserve(grass, slots * perCell);
    grass.n = 0;
    for (let s = 0; s < slots; s++) {
      grass.matrices.set(cellM.subarray(s * perCell * 16, (s * perCell + cellCount[s]) * 16), grass.n * 16);
      grass.colors.set(cellC.subarray(s * perCell * 4, (s * perCell + cellCount[s]) * 4), grass.n * 4);
      grass.n += cellCount[s];
    }
    flush(grass);
  };

  let lx = NaN, lz = NaN, lw = NaN;
  const refresh = (x: number, z: number, view: { eyeX: number; eyeZ: number; halfWidth: number }): void => {
    refreshGrass(x, z);
    if (!dirty && Math.hypot(x - lx, z - lz) < 4 && view.halfWidth === lw) return;
    dirty = false; lx = x; lz = z; lw = view.halfWidth;
    for (const s of species) { s.near.n = 0; s.far.n = 0; }
    const far = opts.treeRange, margin = 10, slope = view.halfWidth;
    const seen = (px: number, pz: number, pad: number): boolean => { const ahead = view.eyeZ - pz + 5; return ahead > -pad && Math.abs(px - view.eyeX) < Math.max(0, ahead) * slope + margin + pad; };
    for (const plot of plots) {
      if (hypot(plot.x - x, plot.z - z) > far + TILE * 0.71 || !seen(plot.x, plot.z, TILE * 0.71)) continue;
      for (let k = 0; k < species.length; k++) {
        const list = plot.bySpecies[k];
        if (!list) continue;
        const { def, near, far: distant } = species[k];
        const reach = def.range || far;
        for (let i = 0; i < list.length; i += STRIDE) {
          const px = list[i], pz = list[i + 2], d = hypot(px - x, pz - z);
          if (d > reach || !seen(px, pz, 0)) continue;
          const hue = def.hues[list[i + 6]], v = list[i + 7], sc = list[i + 3];
          push(d < NEAR ? near : distant, px, list[i + 1], pz, sc, sc * v, list[i + 4], list[i + 5], hue[0] * v, hue[1] * v, hue[2] * v, reach + 1000 * (def.tall ?? 0));
        }
      }
    }
    for (const s of species) { flush(s.near); flush(s.far); }
  };

  const meshes = [...species.flatMap((s) => [s.near.mesh, s.far.mesh]), grass.mesh];
  return {
    scatter, plant, refresh, meshes, material: mat,
    casters: species.filter((s) => s.def.casts).map((s) => s.near.mesh),
    count: () => total,
    dispose: () => { for (const m of meshes) m.dispose(); mat.dispose(false, true); },
  };
}
