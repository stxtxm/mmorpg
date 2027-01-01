// Village du Chêne et hameaux : maisons par style (geography.ts donne leur place), puits, forge, échoppe, clôture,
// lampadaires et charrettes. Un mesh par agglomération (decor.ts).

import type { Rgb } from './biomes';
import type { Mason, V3 } from './decor';
import { HAMLETS, VILLAGE_HOUSES, type House, type HouseStyle } from './geography';

export const OAK: Rgb = [0.36, 0.25, 0.17], PLANK: Rgb = [0.6, 0.43, 0.28], STONE: Rgb = [0.6, 0.6, 0.62], IRON: Rgb = [0.27, 0.28, 0.31];
const LIME: Rgb = [0.86, 0.8, 0.68], RED_TILE: Rgb = [0.63, 0.34, 0.25], SLATE: Rgb = [0.36, 0.41, 0.49], THATCH: Rgb = [0.74, 0.6, 0.33];

interface Plan {
  w: number; h: number; d: number;
  /** Hauteur du toit ; `hip` : quatre pans au lieu de deux. */
  rise: number; roof: Rgb; hip?: boolean; thatch?: boolean;
  wall?: Rgb; walls?: 'enduit' | 'moellon' | 'bois';
  shutter: Rgb;
  /** Étage en encorbellement. */
  jetty?: boolean; porch?: boolean; awning?: Rgb; banner?: Rgb; sign?: Rgb; wing?: boolean; leanTo?: boolean; barn?: boolean; stacks?: number;
}
const PLANS: Record<HouseStyle, Plan> = {
  manoir: { w: 4.3, h: 4, d: 3.6, rise: 2.6, roof: SLATE, shutter: [0.22, 0.36, 0.56], porch: true, banner: [0.2, 0.36, 0.7], jetty: true, stacks: 2 },
  forge: { w: 3.8, h: 3.2, d: 3.5, rise: 2.1, roof: RED_TILE, walls: 'moellon', wall: [0.62, 0.59, 0.56], shutter: OAK, hip: true, leanTo: true, sign: IRON },
  echoppe: { w: 3.6, h: 3.6, d: 3.3, rise: 2.3, roof: RED_TILE, shutter: [0.2, 0.45, 0.3], jetty: true, awning: [0.2, 0.52, 0.32], sign: [0.24, 0.55, 0.34] },
  pavillon: { w: 3.6, h: 3.6, d: 3.3, rise: 2.3, roof: SLATE, shutter: [0.52, 0.3, 0.16], jetty: true, porch: true, hip: true },
  chaumiere: { w: 3.4, h: 2.9, d: 3.1, rise: 2.3, roof: THATCH, thatch: true, shutter: [0.62, 0.24, 0.2], wing: true },
  poste: { w: 3.3, h: 3.4, d: 3.1, rise: 2.1, roof: SLATE, shutter: [0.3, 0.32, 0.4], walls: 'moellon', wall: [0.66, 0.65, 0.66], banner: [0.62, 0.2, 0.18] },
  auberge: { w: 5.4, h: 4.3, d: 4.1, rise: 2.8, roof: RED_TILE, shutter: [0.24, 0.42, 0.34], jetty: true, porch: true, sign: [0.85, 0.62, 0.24], stacks: 2 },
  grange: { w: 4.4, h: 3.1, d: 5.2, rise: 2.9, roof: THATCH, thatch: true, walls: 'bois', wall: [0.62, 0.42, 0.28], shutter: OAK, barn: true, stacks: 0 },
  fermette: { w: 3.8, h: 2.8, d: 3.3, rise: 2.4, roof: THATCH, thatch: true, walls: 'moellon', wall: [0.68, 0.64, 0.57], shutter: [0.26, 0.4, 0.58] },
  masure: { w: 3.1, h: 2.5, d: 2.9, rise: 2, roof: [0.58, 0.48, 0.3], thatch: true, wall: [0.74, 0.68, 0.56], shutter: [0.45, 0.42, 0.36] },
};

/** Maison, dans son repère : façade et porte vers +Z. */
export function house(m: Mason, style: HouseStyle): void {
  const p = PLANS[style], { w, h, d } = p;
  const base = 0.32, wall = p.wall ?? LIME, stuff = p.walls ?? 'enduit', timber = stuff !== 'moellon';
  const h1 = p.jetty ? h * 0.62 : h, j = p.jetty ? 0.2 : 0, W = w + 2 * j, D = d + 2 * j, top = base + h;
  m.box(w + 0.34, base + 0.1, d + 0.34, 0, 0, 0, STONE, 'moellon', 0, 0.97);
  m.box(1.6, 0.2, 0.7, 0, 0, d / 2 + 0.42, STONE, 'moellon');
  m.box(w, h1, d, 0, base, 0, wall, stuff);
  if (p.jetty) {
    m.box(W, h - h1, D, 0, base + h1, 0, wall, 'enduit');
    for (let k = -2; k <= 2; k++) for (const s of [-1, 1]) m.box(0.14, 0.15, 0.5, k * w * 0.22, base + h1 - 0.13, s * (d / 2 + 0.08), OAK, 'bois');
  }
  // Pans de bois : poteaux, sablières, écharpes en biais
  const frame = (fw: number, fd: number, y0: number, fh: number, brace: boolean): void => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) m.box(0.2, fh, 0.2, x * (fw / 2 - 0.06), y0, z * (fd / 2 - 0.06), OAK, 'bois');
    for (const y of [y0 + 0.02, y0 + fh - 0.16]) {
      for (const z of [-1, 1]) m.box(fw + 0.1, 0.16, 0.12, 0, y, z * (fd / 2), OAK, 'bois');
      for (const x of [-1, 1]) m.box(0.12, 0.16, fd + 0.1, x * (fw / 2), y, 0, OAK, 'bois');
    }
    if (!brace) return;
    for (const z of [-1, 1]) for (const x of [-1, 1]) m.beam([x * (fw / 2 - 0.12), y0 + 0.1, z * (fd / 2 + 0.01)], [x * (fw / 2 - 0.62), y0 + fh - 0.12, z * (fd / 2 + 0.01)], 0.07, 0.13, OAK);
    for (const x of [-1, 1]) for (const z of [-1, 1]) m.beam([x * (fw / 2 + 0.01), y0 + 0.1, z * (fd / 2 - 0.12)], [x * (fw / 2 + 0.01), y0 + fh - 0.12, z * (fd / 2 - 0.7)], 0.13, 0.07, OAK);
  };
  if (timber) {
    frame(w, d, base, h1, !p.jetty);
    if (p.jetty) frame(W, D, base + h1, h - h1, true);
  } else for (const x of [-1, 1]) for (const z of [-1, 1]) for (let y = 0; y < h - 0.3; y += 0.42) m.box(0.42 - (y % 0.84 ? 0.1 : 0), 0.38, 0.34, x * (w / 2 - 0.1), base + y, z * (d / 2 - 0.08), [0.7, 0.69, 0.68], 'enduit'); // chaînes d'angle

  const kind = p.thatch ? 'chaume' as const : 'tuile' as const, over = p.thatch ? 0.55 : 0.42;
  if (p.hip) {
    m.hip(W, D, top, p.rise, p.roof, kind, OAK, over);
    m.cyl(0.6, 0.06, 0.01, 0, top + p.rise - 0.05, 0, IRON);
  } else {
    m.roof(W, D, top, p.rise, p.roof, kind, p.thatch ? [0.5, 0.38, 0.2] : OAK, over);
    if (p.thatch) m.roof(W - 0.1, D * 0.34, top + p.rise * 0.72, p.rise * 0.36, [p.roof[0] * 0.82, p.roof[1] * 0.8, p.roof[2] * 0.75], 'chaume', [0.5, 0.38, 0.2], over + 0.12); // faîtière de chaume
    for (const x of [-1, 1]) {
      m.gable(D, p.rise * 0.92, 0.16, x * (W / 2 - 0.09), top - 0.02, 0, p.barn ? wall : LIME, p.barn ? 'bois' : 'enduit', Math.PI / 2);
      m.beam([x * (W / 2 + 0.02), top, 0], [x * (W / 2 + 0.02), top + p.rise * 0.86, 0], 0.12, 0.1, OAK);
      if (!p.barn) m.at(x * (W / 2 - 0.02), top + p.rise * 0.33, 0, (x * Math.PI) / 2, () => m.pane(0, 0, 0, 0.36, OAK, null));
    }
  }
  for (let s = 0; s < (p.stacks ?? 1); s++) {
    const x = (s ? -1 : 1) * W * 0.27, z = -D * 0.2;
    m.box(0.62, p.rise * 0.72 + 0.5, 0.62, x, top + p.rise * 0.3, z, STONE, 'moellon');
    m.box(0.78, 0.14, 0.78, x, top + p.rise * 1.02 + 0.5, z, STONE, 'moellon');
    m.cyl(0.3, 0.12, 0.1, x, top + p.rise * 1.02 + 0.62, z, [0.62, 0.36, 0.26]);
  }

  // Porte (2,1 m) : double battant pour une grange
  const door = (dw: number): void => {
    m.box(dw + 0.3, 2.3, 0.16, 0, base, d / 2 + 0.01, OAK, 'bois');
    m.box(dw, 2.12, 0.14, 0, base, d / 2 + 0.05, PLANK, 'bois');
    for (const y of [0.45, 1.6]) m.box(dw * 0.86, 0.08, 0.17, 0, base + y, d / 2 + 0.05, IRON);
    m.rock(0.05, 0.05, 0.05, dw * 0.36, base + 1.05, d / 2 + 0.16, [0.85, 0.66, 0.28]);
  };
  door(p.barn ? 2.1 : 1);
  const y1 = base + 1.45, y2 = base + h1 + (h - h1) / 2, glow = (x: number, y: number, z: number): void => m.lamp(x, y, z + 0.35, 0.85, 0);
  if (!p.barn) {
    for (const x of [-1, 1]) { m.pane(x * w * 0.32, y1, d / 2, 0.56, OAK, p.shutter, true); glow(x * w * 0.32, y1, d / 2); }
    m.at(0, 0, 0, Math.PI, () => { for (const x of [-1, 1]) m.pane(x * w * 0.26, y1, d / 2, 0.56, OAK, p.shutter); });
    for (const s of [-1, 1]) m.at(0, 0, 0, (s * Math.PI) / 2, () => m.pane(0, y1, w / 2, 0.56, OAK, p.shutter));
    if (p.jetty) {
      for (const x of W > 5 ? [-1.6, 0, 1.6] : [-0.85, 0.85]) m.pane(x, y2, D / 2, 0.52, OAK, p.shutter, true);
      for (const s of [-1, 1]) m.at(0, 0, 0, (s * Math.PI) / 2, () => m.pane(0, y2, W / 2, 0.5, OAK, p.shutter));
    }
  }
  if (p.porch) {
    m.at(0, base + 2.42, d / 2 + 0.62 + j, Math.PI / 2, () => m.roof(1.3, 1.8, 0, 0.72, p.roof, kind, OAK, 0.16));
    for (const x of [-0.92, 0.92]) { m.box(0.15, 2.5, 0.15, x, 0, d / 2 + 1.1 + j, OAK, 'bois'); m.beam([x, 1.95, d / 2 + 1.1 + j], [x, 2.42, d / 2 + 0.62 + j], 0.1, 0.1, OAK); }
  }
  if (p.awning) {
    const c = p.awning, n = 6;
    for (let k = 0; k < n; k++) m.beam([(k + 0.5 - n / 2) * (w * 0.92) / n, base + 1.95, d / 2 + 1.35], [(k + 0.5 - n / 2) * (w * 0.92) / n, base + 2.62, d / 2 + j], (w * 0.92) / n, 0.05, k % 2 ? [0.9, 0.86, 0.76] : c, 'uni');
    for (const x of [-1, 1]) m.box(0.1, base + 1.98, 0.1, x * w * 0.43, 0, d / 2 + 1.3, PLANK, 'bois');
  }
  if (p.sign) {
    m.beam([W / 2 - 0.1, base + 2.45, d / 2 + j + 0.05], [W / 2 - 0.1, base + 2.5, d / 2 + j + 1.05], 0.08, 0.08, IRON, 'uni');
    m.at(W / 2 - 0.1, base + 1.86, d / 2 + j + 0.65, Math.PI / 2, () => { m.box(0.7, 0.52, 0.06, 0, 0, 0, PLANK, 'bois'); m.box(0.5, 0.32, 0.09, 0, 0.1, 0, p.sign!); });
  }
  if (p.banner) for (const x of [-1, 1]) {
    m.box(0.52, 1.35, 0.04, x * W * 0.4, base + h1 + 0.02, D / 2 + 0.09, p.banner);
    m.box(0.3, 0.3, 0.06, x * W * 0.4, base + h1 + 0.72, D / 2 + 0.09, [0.92, 0.78, 0.4]);
  }
  if (p.leanTo) {
    m.beam([0, 2.1, -d / 2 - 2], [0, base + h * 0.86, -d / 2], w * 0.95, 0.12, p.roof, 'tuile');
    for (const x of [-1, 1]) m.box(0.16, 2.1, 0.16, x * w * 0.42, 0, -d / 2 - 1.85, OAK, 'bois');
  }
  if (p.wing) m.at(-w / 2 + 0.95, 0, -d / 2 - 0.75, 0, () => {
    m.box(2.1, base + 0.1, 1.9, 0, 0, 0, STONE, 'moellon', 0, 0.97);
    m.box(1.9, h * 0.8, 1.7, 0, base, 0, wall, 'enduit');
    for (const x of [-1, 1]) m.box(0.18, h * 0.8, 0.18, x * 0.89, base, -0.8, OAK, 'bois');
    m.at(0, base + h * 0.8, 0, Math.PI / 2, () => { m.roof(1.9, 1.9, 0, p.rise * 0.74, p.roof, kind, [0.5, 0.38, 0.2], 0.4); m.gable(1.9, p.rise * 0.66, 0.14, 0.88, 0, 0, LIME, 'enduit', Math.PI / 2); });
    m.at(0, 0, 0, Math.PI, () => m.pane(0, y1 - 0.1, 0.86, 0.46, OAK, p.shutter));
  });
  // Lanterne au mur, à droite de la porte
  m.box(0.05, 0.05, 0.32, 0.85, base + 2.12, d / 2 + 0.12, IRON);
  lantern(m, 0.85, base + 1.8, d / 2 + 0.3, 0.7);
}

export function lantern(m: Mason, x: number, y: number, z: number, s = 1, pool = 2.6): void {
  m.box(0.2 * s, 0.05 * s, 0.2 * s, x, y, z, IRON);
  m.cyl(0.24 * s, 0.075 * s, 0.09 * s, x, y + 0.05 * s, z, [1, 0.78, 0.38], 'feu', 6);
  m.cyl(0.14 * s, 0.16 * s, 0.02, x, y + 0.29 * s, z, IRON, 'uni', 5);
  m.lamp(x, y + 0.16 * s, z, 1.25 * s, pool);
}
/** Lampadaire : potence de fer sur socle de pierre. */
export function lampPost(m: Mason, x: number, z: number, ry: number): void {
  m.at(x, 0, z, ry, () => {
    m.box(0.42, 0.34, 0.42, 0, 0, 0, STONE, 'moellon', 0, 0.8);
    m.cyl(2.7, 0.075, 0.05, 0, 0.3, 0, IRON);
    m.tube([[0, 2.75, 0, 0.035], [0, 3.05, 0.14, 0.035], [0, 3.08, 0.42, 0.03], [0, 2.9, 0.55, 0.03]], IRON);
    lantern(m, 0, 2.45, 0.55, 1.15, 3.6);
  });
}
export function barrel(m: Mason, x: number, z: number, y = 0, s = 1): void {
  m.tube([[x, y, z, 0.25 * s], [x, y + 0.38 * s, z, 0.33 * s], [x, y + 0.8 * s, z, 0.25 * s]], PLANK, 'bois', 10);
  m.cyl(0.02, 0.25 * s, 0.25 * s, x, y + 0.78 * s, z, OAK, 'bois', 10);
  for (const h of [0.16, 0.6]) m.cyl(0.05 * s, 0.315 * s, 0.315 * s, x, y + h * s, z, IRON, 'uni', 10);
}
export function crate(m: Mason, x: number, z: number, s = 0.62, y = 0, ry = 0): void {
  m.box(s, s, s, x, y, z, PLANK, 'bois', ry);
  m.at(x, y, z, ry, () => { for (const a of [-1, 1]) for (const b of [-1, 1]) m.box(0.08, s + 0.03, 0.08, (a * s) / 2, 0, (b * s) / 2, OAK, 'bois'); });
}
export function bale(m: Mason, x: number, z: number, ry: number, y = 0): void {
  m.at(x, y + 0.42, z, ry, () => m.tube([[-0.5, 0, 0, 0.42], [0.5, 0, 0, 0.42]], [0.84, 0.68, 0.32], 'bois', 12));
  m.at(x, y + 0.42, z, ry, () => { for (const e of [-1, 1]) m.tube([[e * 0.5, 0, 0, 0.42], [e * 0.52, 0, 0, 0.01]], [0.9, 0.76, 0.42], 'enduit', 12); });
}
export function bench(m: Mason, x: number, z: number, ry: number): void {
  m.at(x, 0, z, ry, () => { m.box(1.5, 0.09, 0.42, 0, 0.44, 0, PLANK, 'bois'); m.box(1.5, 0.34, 0.07, 0, 0.62, -0.2, PLANK, 'bois'); for (const e of [-1, 1]) { m.box(0.1, 0.45, 0.4, e * 0.6, 0, 0, OAK, 'bois'); m.box(0.08, 0.55, 0.08, e * 0.6, 0.44, -0.2, OAK, 'bois'); } });
}
/** Clôture de piquets et de deux lisses, à travers des points au sol. */
export function fence(m: Mason, line: ReadonlyArray<readonly [number, number]>, y: (x: number, z: number) => number = () => 0): void {
  for (let i = 0; i < line.length; i++) {
    const [x, z] = line[i], y0 = y(x, z);
    m.box(0.17, 1.1 + m.rnd() * 0.12, 0.17, x, y0 - 0.15, z, OAK, 'bois', m.rnd(), 0.8);
    if (i === 0) continue;
    const [px, pz] = line[i - 1], py = y(px, pz);
    for (const h of [0.4, 0.78]) m.beam([px, py + h + (m.rnd() - 0.5) * 0.07, pz], [x, y0 + h + (m.rnd() - 0.5) * 0.07, z], 0.06, 0.12, PLANK);
  }
}
export function cart(m: Mason, x: number, z: number, ry: number, load: 'foin' | 'caisses' | 'vide' = 'foin', y = 0): void {
  m.at(x, y, z, ry, () => {
    m.box(1.2, 0.1, 2.1, 0, 0.62, 0, PLANK, 'bois');
    for (const s of [-1, 1]) {
      m.beam([s * 0.6, 0.72, -1.05], [s * 0.72, 1.18, -1.05], 0.06, 0.06, OAK); m.beam([s * 0.6, 0.72, 1.05], [s * 0.72, 1.18, 1.05], 0.06, 0.06, OAK);
      for (const h of [0.86, 1.1]) m.beam([s * (0.5 + h * 0.16), h, -1.1], [s * (0.5 + h * 0.16), h, 1.1], 0.05, 0.1, PLANK);
      m.at(s * 0.76, 0.52, -0.25, Math.PI / 2, () => wheel(m, 0.52));
      m.beam([s * 0.4, 0.62, 1.0], [s * 0.34, 0.12, 2.5], 0.08, 0.08, OAK);
    }
    if (load === 'foin') for (let i = 0; i < 5; i++) m.rock(0.42, 0.34, 0.5, (m.rnd() - 0.5) * 0.4, 0.95 + m.rnd() * 0.3, (i - 2) * 0.38, [0.84, 0.68, 0.32], 'bois', 0.4);
    if (load === 'caisses') { crate(m, -0.2, -0.5, 0.6, 0.72, 0.1); crate(m, 0.25, 0.25, 0.5, 0.72, 0.4); barrel(m, -0.2, 0.7, 0.72, 0.7); }
  });
}
export function wheel(m: Mason, r: number): void {
  const n = 10;
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2; m.beam([Math.cos(a) * r, Math.sin(a) * r, 0], [Math.cos(b) * r, Math.sin(b) * r, 0], 0.08, 0.09, OAK); if (i % 2 === 0) m.beam([0, 0, 0], [Math.cos(a) * r, Math.sin(a) * r, 0], 0.05, 0.06, PLANK); }
  m.at(0, 0, -0.1, 0, () => m.cyl(0.2, 0.1, 0.1, 0, 0, 0, IRON), Math.PI / 2);
}
export function well(m: Mason, x: number, z: number): void {
  m.at(x, 0, z, 0.4, () => {
    m.tube([[0, -0.1, 0, 0.98], [0, 0.8, 0, 0.9], [0, 0.96, 0, 0.98]], STONE, 'moellon', 14);
    m.tube([[0, 0.96, 0, 0.98], [0, 0.98, 0, 0.7], [0, 0.4, 0, 0.7]], [0.7, 0.7, 0.72], 'moellon', 14);
    m.cyl(0.02, 0.7, 0.7, 0, 0.62, 0, [0.16, 0.36, 0.44], 'uni', 14);
    for (const s of [-1, 1]) { m.box(0.17, 1.9, 0.17, s * 0.86, 0.6, 0, OAK, 'bois'); m.beam([s * 0.86, 1.9, 0], [s * 0.4, 2.42, 0], 0.09, 0.09, OAK); }
    m.beam([-0.95, 1.72, 0], [0.95, 1.72, 0], 0.13, 0.13, OAK);
    m.roof(2.1, 1.5, 2.4, 0.85, RED_TILE, 'tuile', OAK, 0.22);
    m.tube([[0.1, 1.7, 0, 0.02], [0.1, 1.2, 0, 0.02]], [0.75, 0.66, 0.45]);
    m.cyl(0.3, 0.13, 0.17, 0.1, 0.95, 0, PLANK, 'bois', 8);
  });
}

const place = (m: Mason, b: House, x0: number, z0: number): void => m.at(b.x - x0, 0, b.z - z0, b.rot, () => house(m, b.style));

const LETTUCE: Rgb = [0.55, 0.68, 0.34], KALE: Rgb = [0.42, 0.6, 0.25];
/** Rangs de culture sur buttes, centrés sur le repère courant : la couleur des plants de chaque rang, et celle de ses fleurs. */
function crops(m: Mason, w: number, rows: ReadonlyArray<readonly [leaf: Rgb, bloom?: Rgb]>): void {
  rows.forEach(([leaf, bloom], r) => {
    const z = (r - (rows.length - 1) / 2) * 0.8;
    m.box(w, 0.14, 0.5, 0, 0, z, [0.36, 0.25, 0.16], 'enduit');
    for (let i = 0; i < Math.round(w / 0.43); i++) {
      const x = 0.25 - w / 2 + i * 0.43;
      m.rock(0.16, 0.15 + (r % 2) * 0.06, 0.16, x, 0.22, z, leaf, 'uni', 0.5, 3);
      if (bloom) m.rock(0.1, 0.09, 0.1, x, 0.42, z, bloom, 'uni', 0.4, 3);
    }
  });
}

/** Village du Chêne (centre du monde, sol plat à 0). */
export function buildVillage(m: Mason): void {
  for (const b of VILLAGE_HOUSES) place(m, b, 0, 0);
  well(m, -2.8, -2.6);
  // Forge de Bruni : âtre, soufflet, enclume, râtelier d'épées
  m.at(-7.3, 0, -7, 0.4, () => {
    m.box(1.35, 0.85, 1.1, 0, 0, 0, STONE, 'moellon'); m.box(0.95, 0.1, 0.7, 0, 0.82, 0, [1, 0.36, 0.08], 'feu');
    for (const s of [-1, 1]) m.box(0.16, 0.8, 0.9, s * 0.56, 0.85, 0, STONE, 'moellon');
    m.box(1.3, 0.9, 1, 0, 1.62, 0, STONE, 'moellon', 0, 0.45); m.box(0.5, 1.1, 0.42, 0, 2.5, 0, STONE, 'moellon');
    m.flame(0, 0.86, 0, 0.6); m.lamp(0, 1.2, 0.4, 2, 5);
  });
  m.cyl(0.55, 0.32, 0.28, -6.2, 0, -5.9, OAK, 'bois');
  m.at(-6.2, 0.55, -5.9, 0.5, () => { m.box(0.42, 0.2, 0.28, 0, 0, 0, IRON); m.box(0.74, 0.17, 0.3, 0, 0.2, 0, [0.4, 0.42, 0.46]); m.beam([0.35, 0.3, 0], [0.62, 0.33, 0], 0.16, 0.1, [0.4, 0.42, 0.46], 'uni'); });
  m.at(-10.9, 0, -4.4, 1.1, () => { for (const s of [-1, 1]) m.box(0.1, 1.2, 0.1, s * 0.7, 0, 0, OAK, 'bois'); m.box(1.5, 0.08, 0.12, 0, 1, 0, OAK, 'bois'); for (let i = 0; i < 4; i++) { m.beam([-0.5 + i * 0.33, 0.1, 0.16], [-0.5 + i * 0.33, 1.25, 0.02], 0.09, 0.025, [0.72, 0.75, 0.8], 'uni'); m.box(0.24, 0.05, 0.06, -0.5 + i * 0.33, 1.2, 0.03, [0.7, 0.52, 0.2]); } });
  crate(m, -11.6, -5.6, 0.6, 0, 0.4); crate(m, -11.3, -6.4, 0.5, 0, 1); barrel(m, -5.4, -8.9);
  // Échoppe de Mira : étal rayé, fioles, paniers
  m.at(-3.4, 0, 5, -0.65, () => {
    m.box(1.9, 0.86, 0.8, 0, 0, 0, PLANK, 'bois'); m.box(2, 0.07, 0.95, 0, 0.86, 0, OAK, 'bois');
    for (const x of [-1, 1]) m.box(0.09, 2.3, 0.09, x * 0.92, 0, -0.4, OAK, 'bois');
    for (let k = 0; k < 5; k++) m.beam([(k - 2) * 0.42, 1.9, 0.75], [(k - 2) * 0.42, 2.35, -0.5], 0.42, 0.04, k % 2 ? [0.92, 0.88, 0.78] : [0.22, 0.55, 0.36], 'uni');
    for (const x of [-1, 1]) m.box(0.07, 1.9, 0.07, x * 0.92, 0, 0.7, OAK, 'bois');
    ([[0.95, 0.25, 0.3], [0.24, 0.6, 0.95], [0.35, 0.85, 0.45], [0.95, 0.75, 0.25]] as Rgb[]).forEach((c, i) => { m.cyl(0.2, 0.09, 0.05, -0.7 + i * 0.3, 0.93, 0.05 * (i % 2), c, 'uni', 7); m.cyl(0.08, 0.03, 0.03, -0.7 + i * 0.3, 1.13, 0.05 * (i % 2), [0.7, 0.55, 0.36], 'uni', 5); });
    m.cyl(0.18, 0.16, 0.22, 0.66, 0.93, 0, [0.72, 0.55, 0.32], 'bois', 9); for (let i = 0; i < 6; i++) m.rock(0.08, 0.08, 0.08, 0.66 + Math.cos(i) * 0.1, 1.13, Math.sin(i) * 0.1, [0.85, 0.25, 0.16], 'uni', 0.2, 3);
  });
  barrel(m, -9.1, 4.1); barrel(m, -8.5, 3.4); crate(m, -4.9, 6.2, 0.6, 0, 0.3); crate(m, -4.8, 6.15, 0.44, 0.6, 0.8);
  // Cible de Rowan, foin, charrettes, tas de bois, abreuvoir, tableau d'annonces
  m.at(7.6, 0, 5.4, 0.65 + Math.PI, () => {
    for (const s of [-1, 1]) m.beam([s * 0.55, 0, 0], [s * 0.12, 1.75, 0.1], 0.09, 0.09, OAK); m.beam([0, 0, -0.75], [0, 1.6, 0], 0.09, 0.09, OAK);
    m.at(0, 1.15, 0.12, 0, () => { ([[0.62, [0.9, 0.82, 0.62]], [0.44, [0.78, 0.2, 0.16]], [0.27, [0.92, 0.88, 0.8]], [0.12, [0.95, 0.75, 0.2]]] as Array<[number, Rgb]>).forEach(([r, c], i) => m.cyl(0.12 + i * 0.015, r, r, 0, 0, 0, c, i ? 'uni' : 'bois', 16)); }, Math.PI / 2);
  });
  bale(m, 11.8, 4.5, 0.3); bale(m, 12.5, 5.7, 1.4); bale(m, 11.95, 4.95, 0.8, 0.78);
  cart(m, 11.6, -7.6, 0.5); cart(m, 3.4, 12.2, 1.9, 'caisses');
  for (const [y, z] of [[0.13, -0.27], [0.13, 0], [0.13, 0.27], [0.36, -0.13], [0.36, 0.13], [0.59, 0]] as const) m.at(-12, y, -3 + z, 0.1, () => m.cyl(1.6, 0.13, 0.13, 0, -0.8, 0, PLANK, 'bois', 7), 0, Math.PI / 2);
  m.at(-3.3, 0, -11.8, 0.2, () => { m.box(1.8, 0.55, 0.7, 0, 0, 0, OAK, 'bois'); m.box(1.6, 0.03, 0.5, 0, 0.53, 0, [0.2, 0.42, 0.5]); });
  m.at(3.6, 0, -6.4, -0.5, () => {
    for (const x of [-1, 1]) m.box(0.13, 2.2, 0.13, x * 0.78, 0, 0, OAK, 'bois');
    m.box(1.5, 0.95, 0.08, 0, 0.95, 0, PLANK, 'bois'); m.roof(1.7, 0.5, 2.15, 0.36, RED_TILE, 'tuile', OAK, 0.14);
    for (const [x, y] of [[-0.45, 1.4], [0, 1.25], [0.42, 1.42], [0.2, 1.02], [-0.35, 1.02]] as const) m.box(0.32, 0.36, 0.02, x, y, 0.05, [0.92, 0.87, 0.72]);
  });
  bench(m, 3.5, 3.1, Math.atan2(-3.5, -3.1)); bench(m, 3.3, -3.2, Math.atan2(-3.3, 3.2)); bench(m, -3.8, 0.9 + 1.6, Math.atan2(3.8, -2.5));
  for (const [x, z, r] of [[4.3, 4.3, -2.35], [-4.4, 4.3, 2.35], [4.3, -4.3, -0.79], [-4.6, -4.4, 0.8], [1.9, 9.4, -1.57], [-1.9, -9.4, 1.57]] as const) lampPost(m, x, z, r);
  // Parterres de la place et chêne du village : une souche-banc et ses rejets
  for (const [x, z] of [[2.2, 2.2], [-2.2, 2.2], [2.2, -2.2]] as const) {
    m.tube([[x, -0.05, z, 0.62], [x, 0.3, z, 0.58]], STONE, 'moellon', 10); m.cyl(0.05, 0.56, 0.5, x, 0.25, z, [0.3, 0.22, 0.14], 'enduit', 10);
    for (let i = 0; i < 14; i++) { const a = i * 2.4, r = 0.12 * Math.sqrt(i); m.rock(0.13, 0.13, 0.13, x + Math.cos(a) * r, 0.38 + m.rnd() * 0.12, z + Math.sin(a) * r, ([[0.93, 0.32, 0.3], [0.97, 0.82, 0.35], [0.9, 0.88, 0.95], [0.32, 0.5, 0.2], [0.36, 0.55, 0.22]] as Rgb[])[i % 5], 'uni', 0.4, 3); }
  }
  // Carré de Sylvie
  m.at(4.5, 0, 9.3, -0.2, () => crops(m, 2.6, [[KALE, [0.93, 0.32, 0.3]], [KALE, [0.97, 0.82, 0.35]], [KALE, [0.94, 0.92, 0.98]]]));
  // Palissade ouverte aux quatre avenues, portails de pierre et braseros
  for (let q = 0; q < 4; q++) {
    const line: Array<[number, number]> = [];
    for (let i = 0; i <= 8; i++) { const a = (q * Math.PI) / 2 + 0.16 + (i / 8) * (Math.PI / 2 - 0.32), r = 14.6 + (m.rnd() - 0.5) * 0.35; line.push([Math.cos(a) * r, Math.sin(a) * r]); }
    fence(m, line);
    const [dx, dz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][q];
    for (const s of [-1, 1]) {
      const x = dx * 14.6 - dz * s * 1.95, z = dz * 14.6 + dx * s * 1.95;
      m.box(0.8, 2.1, 0.8, x, 0, z, STONE, 'moellon', 0, 0.88); m.box(0.95, 0.2, 0.95, x, 2.08, z, STONE, 'moellon');
      if (s > 0) { m.cyl(0.4, 0.16, 0.3, x, 2.28, z, IRON, 'uni', 8); m.flame(x, 2.6, z, 0.75); m.lamp(x, 2.9, z, 1.6, 4); } else m.at(x, 0, z, 0, () => m.hip(0.7, 0.7, 2.28, 0.4, STONE, 'moellon', STONE, 0.05));
    }
    // Arche de bois au-dessus de l'avenue, bannières du village
    const w: V3 = [dx * 14.6 + dz * 1.95, 2.2, dz * 14.6 - dx * 1.95], e: V3 = [dx * 14.6 - dz * 1.95, 2.2, dz * 14.6 + dx * 1.95];
    if (q % 2 === 1) {
      for (const p of [w, e]) m.box(0.2, 1.7, 0.2, p[0], 2.2, p[2], OAK, 'bois');
      m.beam([w[0], 3.8, w[2]], [e[0], 3.8, e[2]], 0.2, 0.24, OAK);
      m.at(dx * 14.6, 2.75, dz * 14.6, 0, () => { m.box(1.7, 0.55, 0.09, 0, 0.35, 0, PLANK, 'bois'); 
        m.box(0.07, 0.2, 0.13, 0, 0.42, 0, [0.42, 0.3, 0.18]); // enseigne : un chêne
        for (const [x, y, r] of [[-0.12, 0.66, 0.12], [0.12, 0.66, 0.12], [0, 0.74, 0.13]] as const) m.at(x, y, -0.065, 0, () => m.cyl(0.13, r, r, 0, 0, 0, [0.36, 0.55, 0.24], 'uni', 9), Math.PI / 2);
      });
    }
  }
}

/** Hameau, dans son repère (origine = centre). */
export function buildHamlet(m: Mason, k: number): void {
  const h = HAMLETS[k];
  for (const b of h.houses) place(m, b, h.x, h.z);
  const [inn, barn, farm] = h.houses;
  m.at(inn.x - h.x - 2.6, 0, inn.z - h.z + 2.9, 0.4, () => { m.box(1.7, 0.09, 0.8, 0, 0.72, 0, PLANK, 'bois'); for (const s of [-1, 1]) m.box(0.1, 0.72, 0.7, s * 0.7, 0, 0, OAK, 'bois'); m.cyl(0.18, 0.07, 0.08, 0.3, 0.81, 0.1, [0.7, 0.6, 0.4], 'uni', 7); m.cyl(0.18, 0.07, 0.08, -0.35, 0.81, -0.12, [0.7, 0.6, 0.4], 'uni', 7); });
  bench(m, inn.x - h.x - 3, inn.z - h.z + 2.1, 0.4); barrel(m, inn.x - h.x - 1.2, inn.z - h.z + 3.4); barrel(m, inn.x - h.x - 0.6, inn.z - h.z + 3.8, 0, 0.9);
  bale(m, barn.x - h.x + 3.6, barn.z - h.z - 1.4, 0.4); bale(m, barn.x - h.x + 3.9, barn.z - h.z - 0.2, 1.2); bale(m, barn.x - h.x + 3.7, barn.z - h.z - 0.8, 0.8, 0.8);
  cart(m, barn.x - h.x + 3.4, barn.z - h.z + 2.6, -0.7);
  // Potager clos, épouvantail
  m.at(farm.x - h.x + 5, 0, farm.z - h.z - 1.2, 0.2, () => {
    crops(m, 3.1, [[LETTUCE], [KALE], [LETTUCE], [KALE]]);
    fence(m, [[-2, -1.9], [-0.7, -1.9], [0.7, -1.9], [2, -1.9], [2, -0.6], [2, 0.7], [2, 1.9], [0.8, 1.9]]);
    m.box(0.09, 1.8, 0.09, 1.2, 0, 1.2, OAK, 'bois'); m.box(1.3, 0.08, 0.08, 1.2, 1.3, 1.2, OAK, 'bois'); m.box(0.5, 0.62, 0.28, 1.2, 0.82, 1.2, [0.55, 0.32, 0.2], 'uni', 0, 0.85); m.rock(0.2, 0.22, 0.2, 1.2, 1.66, 1.2, [0.85, 0.72, 0.45]); m.cyl(0.05, 0.34, 0.34, 1.2, 1.8, 1.2, [0.66, 0.5, 0.25], 'bois'); m.cyl(0.3, 0.2, 0.05, 1.2, 1.84, 1.2, [0.66, 0.5, 0.25], 'bois');
  });
  // Place du hameau : pompe, lampadaires, linge qui sèche
  m.box(0.4, 1.1, 0.4, 0.4, 0, 0.5, OAK, 'bois'); m.beam([0.4, 1.05, 0.5], [0.4, 1.3, -0.2], 0.07, 0.07, IRON, 'uni'); m.box(1.2, 0.45, 0.6, 0.4, 0, 1.2, STONE, 'moellon');
  lampPost(m, 3.4, -3.4, -2.4); lampPost(m, -3.6, 4.6, 0.8); lampPost(m, -2.6, -10.5, 0.4);
  for (const x of [0, 3.2]) m.box(0.09, 1.9, 0.09, 3.6 + x, 0, 6.2, OAK, 'bois');
  m.tube([[3.6, 1.85, 6.2, 0.012], [5.2, 1.7, 6.2, 0.012], [6.8, 1.85, 6.2, 0.012]], [0.8, 0.75, 0.6]);
  ([[0.92, 0.9, 0.84], [0.5, 0.62, 0.78], [0.8, 0.42, 0.34], [0.92, 0.88, 0.7]] as Rgb[]).forEach((c, i) => m.box(0.5, 0.72, 0.03, 4 + i * 0.72, 1.04, 6.2, c));
}
