// Biomes, relief et couleur du sol côté rendu (PUR, testé : tests/biomes.test.ts). Le terrain se construit avant
// l'arrivée du catalogue : contours des zones et positions des avant-postes sont donc COPIÉS de
// server/src/gameplay.ts (parité testée : une zone ou un PNJ d'avant-poste ajouté au serveur sans copie ici fait
// échouer le test). +X est à l'ouest, +Z au sud (cf. client/src/input.ts).

import { fbm, hash2, smoothstep } from './textures';
import { pointInPolygon, type Pt } from './zones';

export type ZoneBiome = 'lisiere' | 'bois-sombres' | 'landes' | 'falaises' | 'marais' | 'cretes';
export type BiomeId = 'prairie' | ZoneBiome;
export type Rgb = [number, number, number];
export type BiomeMix = Record<BiomeId, number>;

export const BIOME_IDS: readonly BiomeId[] = ['prairie', 'lisiere', 'bois-sombres', 'landes', 'falaises', 'marais', 'cretes'];

export const ZONE_POLYS: Record<ZoneBiome, ReadonlyArray<Pt>> = {
  lisiere: [[12.9, -27.7], [18, -23], [21.9, -17.8], [25.2, -12.3], [28, -6.5], [30, 0], [30.5, 7], [28.7, 14], [24.7, 20], [19, 24.3], [12.5, 26.7], [8, 17.2], [11.7, 15], [14.8, 12], [17.1, 8.3], [18.5, 4.3], [19, 0], [18.5, -4.3], [17.1, -8.3], [14.8, -12], [11.7, -15], [8, -17.2]],
  'bois-sombres': [[-25.3, -50], [-28.1, -40.1], [-35.3, -33.3], [-43, -28.3], [-52, -28.2], [-60.8, -28.9], [-71.4, -30.6], [-76.2, -40], [-73.3, -50], [-72.4, -58.5], [-69.2, -67.2], [-61.4, -72.7], [-52, -76.2], [-42.4, -73.2], [-37.5, -64.5], [-31.8, -58.4]],
  landes: [[-42.8, -2], [-46.4, 9.4], [-55.5, 16.2], [-65.1, 19.5], [-75.1, 20.4], [-84.9, 16.7], [-91.5, 8.4], [-94.2, -2], [-93, -13.1], [-86.2, -22.4], [-75.3, -25.3], [-65.3, -22.6], [-56.8, -18.6], [-47.9, -12.6]],
  falaises: [[-29, 44], [-30.9, 53.9], [-39.9, 58], [-48, 61], [-57.4, 60.3], [-62.9, 52.6], [-67, 44], [-65.1, 34.1], [-56.1, 30], [-48, 27], [-38.6, 27.7], [-33.1, 35.4]],
  marais: [[34, 34], [44, 30], [56, 31], [68, 35], [78, 42], [80, 50], [74, 58], [68, 66], [58, 73], [47, 79], [36, 82], [26, 80], [19, 72], [17, 62], [20, 52], [25, 42]],
  cretes: [[30, -38], [40, -33], [52, -32], [64, -35], [75, -41], [82, -48], [76, -57], [70, -64], [60, -72], [49, -79], [38, -83], [27, -82], [18, -76], [14, -66], [15, -55], [21, -45]],
};

/** PNJ d'avant-poste (hors village) : un petit décor fusionné les entoure, un sentier y mène. */
export const OUTPOSTS: ReadonlyArray<{ npc: string; x: number; z: number; biome: ZoneBiome }> = [
  { npc: 'npc-eclaireur', x: 19, z: 0, biome: 'lisiere' },
  { npc: 'npc-garde', x: -50, z: -48, biome: 'bois-sombres' },
  { npc: 'npc-ermite', x: -68, z: -2, biome: 'landes' },
  { npc: 'npc-guetteur', x: -48, z: 44, biome: 'falaises' },
  { npc: 'npc-passeuse', x: 31, z: 45, biome: 'marais' },
  { npc: 'npc-veilleur', x: 26, z: -50, biome: 'cretes' },
];

/** Sentiers de terre : avenues du village, puis des portes vers les six avant-postes (fini le « + » rectiligne). */
export const PATHS: ReadonlyArray<ReadonlyArray<Pt>> = [
  [[-14.6, 0], [14.6, 0]],
  [[0, -14.6], [0, 14.6]],
  [[14.6, 0], [19, 0], [22, 6], [25, 16], [27, 28], [29, 38], [31, 45]],
  [[19, 0], [22, -7], [24, -18], [24, -32], [25, -42], [26, -50]],
  [[-14.6, 0], [-24, -1], [-34, -2], [-46, -3], [-58, -3], [-68, -2]],
  [[-30, -2], [-36, -14], [-42, -28], [-47, -38], [-50, -48]],
  [[-28, -2], [-31, 12], [-37, 26], [-43, 36], [-48, 44]],
  [[0, 14.6], [3, 20], [12, 21], [25, 16]],
  [[0, -14.6], [4, -21], [14, -24], [24, -26]],
];

export const WATER_LEVEL = -0.35;
/** Mares creusées sous le niveau de l'eau : au sud du village, et celle du ponton de la passeuse. */
export const POOLS: ReadonlyArray<{ x: number; z: number; r: number }> = [
  { x: 6, z: 31, r: 4.6 },
  { x: 35.5, z: 49.5, r: 4.4 },
];
/** Ruisseau de la mare vers le marais. */
export const STREAM: ReadonlyArray<Pt> = [[8, 31], [14, 31.5], [20, 28.5], [26.5, 24.5], [32, 26], [38, 32]];

export interface Deck { x: number; z: number; rot: number; len: number; width: number; top: number; rise: number }
/** Planchers où l'on marche au-dessus de l'eau : pont en dos d'âne du sentier du marais, ponton de la passeuse. */
export const DECKS: readonly Deck[] = [
  { x: 26.4, z: 24.6, rot: Math.atan2(2, 12), len: 8.4, width: 2.2, top: 0.3, rise: 0.25 },
  { x: 32.8, z: 46.8, rot: Math.PI / 4, len: 3.4, width: 1.3, top: 0.12, rise: 0 },
];

export function segDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax, vz = bz - az;
  const len2 = vx * vx + vz * vz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2)) : 0;
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

export function polylineDistance(x: number, z: number, line: ReadonlyArray<Pt>): number {
  let d = Infinity;
  for (let i = 1; i < line.length; i++) d = Math.min(d, segDistance(x, z, line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
  return d;
}

const bbox = (line: ReadonlyArray<Pt>): number[] => [
  Math.min(...line.map((q) => q[0])), Math.max(...line.map((q) => q[0])), Math.min(...line.map((q) => q[1])), Math.max(...line.map((q) => q[1])),
];
const PATH_BOXES = PATHS.map(bbox);
const STREAM_BOX = bbox(STREAM);
const far = (b: number[], x: number, z: number, d: number): boolean => x < b[0] - d || x > b[1] + d || z < b[2] - d || z > b[3] + d;

/** Distance au sentier le plus proche ; au-delà de `maxD`, renvoie seulement une valeur ≥ maxD (calcul évité). */
export function pathDistance(x: number, z: number, maxD = Infinity): number {
  let d = Infinity;
  PATHS.forEach((p, i) => { if (!far(PATH_BOXES[i], x, z, maxD)) d = Math.min(d, polylineDistance(x, z, p)); });
  return d;
}

function streamDistance(x: number, z: number, maxD: number): number {
  return far(STREAM_BOX, x, z, maxD) ? Infinity : polylineDistance(x, z, STREAM);
}

const BLEND = 4; // demi-largeur du fondu aux frontières (~8 unités en tout)
const ZONES = Object.entries(ZONE_POLYS) as Array<[ZoneBiome, ReadonlyArray<Pt>]>;
const BOXES = ZONES.map(([, p]) => [
  Math.min(...p.map((q) => q[0])) - BLEND, Math.max(...p.map((q) => q[0])) + BLEND,
  Math.min(...p.map((q) => q[1])) - BLEND, Math.max(...p.map((q) => q[1])) + BLEND,
]);

/** Poids de chaque biome en (x, z) : 1 au cœur d'une zone, fondu sur ~8 unités ; « prairie » complète à 1. */
export function biomeMix(x: number, z: number): BiomeMix {
  const out: BiomeMix = { prairie: 0, lisiere: 0, 'bois-sombres': 0, landes: 0, falaises: 0, marais: 0, cretes: 0 };
  let sum = 0;
  ZONES.forEach(([id, poly], k) => {
    const b = BOXES[k];
    if (x < b[0] || x > b[1] || z < b[2] || z > b[3]) return;
    let d = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, segDistance(x, z, poly[j][0], poly[j][1], poly[i][0], poly[i][1]));
    const inside = pointInPolygon(x, z, poly);
    if (!inside && d > BLEND) return;
    const w = smoothstep(-BLEND, BLEND, inside ? d : -d);
    out[id] = w;
    sum += w;
  });
  if (sum > 1) for (const k of BIOME_IDS) out[k] /= sum;
  else out.prairie = 1 - sum;
  return out;
}

/** Tirage pondéré d'un biome (roll dans [0, 1[) : la végétation suit le mélange des frontières. */
export function pickBiome(mix: BiomeMix, roll: number): BiomeId {
  let acc = 0;
  for (const k of BIOME_IDS) { acc += mix[k]; if (roll < acc) return k; }
  return 'prairie';
}

/** Collines de base (bruit), sans aplanissement ni biome. */
function hills(x: number, z: number, seed: number): number {
  return (fbm(x * 0.022 + 100, z * 0.022 + 100, seed) - 0.46) * 8.4 + (fbm(x * 0.055 + 40, z * 0.055 + 40, seed + 7, 3) - 0.48) * 2.1;
}

const STEP = 1.6; // hauteur d'une terrasse des Falaises

/** Lignes de crête (1 sur la crête, ~0,4 entre deux) : relief et affleurements d'ardoise des Crêtes. */
function ridge(x: number, z: number, seed: number): number {
  return 1 - Math.abs(2 * fbm(x * 0.05 + 3, z * 0.05 + 3, seed + 19, 3) - 1);
}

/**
 * Relief propre aux biomes, en deux parts : `base` (plateau des Crêtes, terrasses des Falaises) que les sentiers
 * suivent, et `detail` (collines, mares du marais) qu'ils adoucissent.
 */
function biomeRelief(x: number, z: number, seed: number, mix: BiomeMix): { base: number; detail: number } {
  const h = hills(x, z, seed);
  let base = 0;
  let detail = h * (mix.prairie + mix.lisiere + mix['bois-sombres']) + h * 0.55 * mix.landes;
  if (mix.falaises > 0) {
    // Terrasses : replats séparés par des contremarches raides (30 % de la largeur d'un gradin)
    const k = Math.max(0, (fbm(x * 0.045 + 21, z * 0.045 + 21, seed + 23, 3) - 0.3) * 14) / STEP;
    const frac = k - Math.floor(k);
    base += (Math.floor(k) + smoothstep(0.7, 1, frac)) * STEP * mix.falaises;
  }
  if (mix.cretes > 0) {
    const r = ridge(x, z, seed);
    base += (2.2 + 2.2 * smoothstep(-0.5, 2.5, h) + 3.2 * r * r * r) * mix.cretes;
  }
  if (mix.marais > 0) {
    const pools = smoothstep(0.55, 0.66, fbm(x * 0.085 + 9, z * 0.085 + 9, seed + 31, 3));
    base += 0.1 * mix.marais;
    detail += (Math.max(0, h) * 0.12 - pools * 0.78) * mix.marais;
  }
  return { base, detail };
}

const outpostCache = new Map<number, number[]>();
function outpostHeights(seed: number): number[] {
  let hs = outpostCache.get(seed);
  if (!hs) {
    hs = OUTPOSTS.map((o) => { const r = biomeRelief(o.x, o.z, seed, biomeMix(o.x, o.z)); return Math.max(-0.2, r.base + r.detail * 0.28); });
    outpostCache.set(seed, hs);
  }
  return hs;
}

/**
 * Hauteur du terrain : plane au cœur du village (r ≤ 14,5), relief des biomes au-delà, sentiers adoucis, replat
 * autour des avant-postes, mares, ruisseau et tourbières du marais sous le niveau de l'eau ; ailleurs de légers
 * creux (≥ −0,25, au-dessus de l'eau) au lieu d'un sol raboté à zéro.
 */
export function reliefHeight(x: number, z: number, seed: number, radius: number): number {
  const dist = Math.hypot(x, z);
  const villageBlend = smoothstep(14.5, 28, dist);
  if (villageBlend <= 0.0001) return 0;
  const mix = biomeMix(x, z);
  const { base, detail } = biomeRelief(x, z, seed, mix);
  const flat = dist < radius * 0.98 ? 1 - smoothstep(1.4, 4.2, pathDistance(x, z, 4.2)) : 0;
  let h = base + detail * (1 - 0.72 * flat);
  if (h < 0 && mix.marais < 0.5) h = Math.max(-0.25, h * 0.35);
  const ohs = outpostHeights(seed);
  OUTPOSTS.forEach((o, i) => {
    const f = 1 - smoothstep(4.5, 9.5, Math.hypot(x - o.x, z - o.z));
    if (f > 0) h += (ohs[i] - h) * f;
  });
  let dip = 1 - smoothstep(0.9, 2.6, streamDistance(x, z, 2.6)); // ruisseau : ~3 u d'eau
  for (const p of POOLS) dip = Math.max(dip, 1 - smoothstep(p.r - 1.2, p.r + 2.6, Math.hypot(x - p.x, z - p.z)));
  if (dip > 0) h += (-0.62 - h) * dip;
  return h * villageBlend;
}

/** Hauteur du plancher (pont, ponton) en (x, z), ou −Infinity hors plancher. */
export function deckHeight(x: number, z: number): number {
  let top = -Infinity;
  for (const d of DECKS) {
    const dx = x - d.x, dz = z - d.z;
    const s = Math.sin(d.rot), c = Math.cos(d.rot);
    const along = Math.abs(dx * s + dz * c) / (d.len / 2);
    if (along <= 1 && Math.abs(dx * c - dz * s) <= d.width / 2) top = Math.max(top, d.top - d.rise * along);
  }
  return top;
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};
const c01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

// Palette (couleurs de sommet du sol) : la prairie et la Lisière gardent les verts d'origine.
const GRASS_SUN: Rgb = [0.38, 0.64, 0.25];
const GRASS_RICH: Rgb = [0.24, 0.48, 0.2];
const MOSS: Rgb = [0.18, 0.37, 0.16];
const CLOVER: Rgb = [0.46, 0.63, 0.24];
const ROCK: Rgb = [0.42, 0.43, 0.46];
const SNOW: Rgb = [0.92, 0.94, 0.97];
const DIRT: Rgb = [0.46, 0.37, 0.25];
const SAND: Rgb = [0.68, 0.58, 0.39];
const MOSS_DARK: Rgb = [0.2, 0.33, 0.15];
const EARTH: Rgb = [0.36, 0.27, 0.17];
const HEATHER: Rgb = [0.44, 0.37, 0.46];
const DRY_GRASS: Rgb = [0.47, 0.46, 0.33];
const OCHRE: Rgb = [0.66, 0.5, 0.3];
const CLIFF: Rgb = [0.55, 0.5, 0.45];
const MARSH: Rgb = [0.33, 0.38, 0.19];
const MUD: Rgb = [0.37, 0.32, 0.2];
const MUD_WET: Rgb = [0.24, 0.22, 0.14];
const SNOW_BLUE: Rgb = [0.84, 0.89, 0.97];
const SLATE: Rgb = [0.36, 0.39, 0.46];

/** Couleur du sol en (x, z) pour une hauteur h : teinte de chaque biome fondue aux frontières, sentiers, berges. */
export function groundColor(x: number, z: number, h: number, seed: number, radius: number): Rgb {
  const mix = biomeMix(x, z);
  const macro = fbm(x * 0.05 + 17, z * 0.05 + 17, seed + 2, 3);
  const tints: Array<[number, () => Rgb]> = [
    [mix.prairie + mix.lisiere, () => {
      let m = mixRgb(GRASS_RICH, GRASS_SUN, 0.35 + 0.55 * smoothstep(0.1, 2.4, h));
      m = mixRgb(m, CLOVER, smoothstep(0.55, 0.85, macro) * 0.55);
      m = mixRgb(m, MOSS, smoothstep(0.45, 0.15, macro) * 0.42);
      return mixRgb(mixRgb(m, ROCK, smoothstep(2.9, 4.6, h)), SNOW, smoothstep(5.0, 6.4, h));
    }],
    [mix['bois-sombres'], () => mixRgb(MOSS_DARK, EARTH, smoothstep(0.42, 0.7, macro) * 0.7)],
    [mix.landes, () => mixRgb(HEATHER, DRY_GRASS, smoothstep(0.35, 0.7, macro) * 0.5)],
    [mix.falaises, () => {
      const f = (((h / STEP) % 1) + 1) % 1; // contremarches des terrasses en roche, replats en ocre
      return mixRgb(OCHRE, CLIFF, Math.max(smoothstep(0.06, 0.25, f) * (1 - smoothstep(0.8, 0.97, f)), smoothstep(0.6, 0.8, macro)));
    }],
    [mix.marais, () => mixRgb(mixRgb(MARSH, MUD, smoothstep(0.4, 0.65, macro)), MUD_WET, 1 - smoothstep(-0.45, 0, h))],
    // Neige, ardoise affleurant sur les lignes de crête
    [mix.cretes, () => mixRgb(SNOW_BLUE, SLATE, smoothstep(0.86, 0.96, ridge(x, z, seed)) * 0.85)],
  ];
  let c: Rgb = [0, 0, 0];
  for (const [w, tint] of tints) {
    if (w <= 0) continue;
    const col = tint();
    c = [c[0] + col[0] * w, c[1] + col[1] * w, c[2] + col[2] * w];
  }
  const dist = Math.hypot(x, z);
  if (dist < 13.5) c = mixRgb(c, GRASS_SUN, 0.3);
  c = mixRgb(c, DIRT, (1 - smoothstep(0.9, 2.1, pathDistance(x, z, 2.1))) * 0.72);
  // Berges : sable près de la mare et du ruisseau, vase dans le marais
  let wet = 1 - smoothstep(1.8, 4.2, streamDistance(x, z, 4.2));
  for (const p of POOLS) wet = Math.max(wet, 1 - smoothstep(p.r, p.r + 3.6, Math.hypot(x - p.x, z - p.z)));
  c = mixRgb(c, mix.marais > 0.5 ? MUD_WET : SAND, wet * 0.75);
  if (dist > radius) c = mixRgb(c, SAND, (1 - smoothstep(0.05, 0.55, h)) * 0.82); // grève au bord de la mer
  const v = (hash2(Math.floor(x * 1.5), Math.floor(z * 1.5), seed) - 0.5) * 0.04;
  return [c01(c[0] + v), c01(c[1] + v), c01(c[2] + v)];
}
