// Biomes, relief et couleur du sol côté rendu (PUR, testé : tests/biomes.test.ts). La géographie (contours, routes,
// eau, lieux) vient de geography.ts ; ici, seulement ce qu'elle devient à l'œil. +X est à l'ouest, +Z au sud.

import { CAMPS, DECKS, HAMLETS, OUTPOSTS, PATHS, POIS, POOLS, STREAM, WATER_LEVEL, ZONE_POLYS, type ZoneId } from './geography';
import { fbm, hypot, smoothNoise, smoothstep } from './textures';
import { pointInPolygon, type Pt } from './zones';

export type BiomeId = 'prairie' | ZoneId;
export type Rgb = [number, number, number];
export type BiomeMix = Record<BiomeId, number>;

export const BIOME_IDS: readonly BiomeId[] = ['prairie', 'lisiere', 'bois-sombres', 'landes', 'falaises', 'marais', 'cretes', 'ruines'];

export function segDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax, vz = bz - az;
  const len2 = vx * vx + vz * vz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2)) : 0;
  return hypot(px - (ax + t * vx), pz - (az + t * vz));
}

export function polylineDistance(x: number, z: number, line: ReadonlyArray<Pt>): number {
  let d = Infinity;
  for (let i = 1; i < line.length; i++) d = Math.min(d, segDistance(x, z, line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
  return d;
}

const bbox = (line: ReadonlyArray<Pt>): number[] => [
  Math.min(...line.map((q) => q[0])), Math.max(...line.map((q) => q[0])), Math.min(...line.map((q) => q[1])), Math.max(...line.map((q) => q[1])),
];
const far = (b: number[], x: number, z: number, d: number): boolean => x < b[0] - d || x > b[1] + d || z < b[2] - d || z > b[3] + d;
const PATH_BOXES = PATHS.map(bbox);
const STREAM_BOX = bbox(STREAM);

/** Distance à la route la plus proche ; au-delà de `maxD`, renvoie seulement une valeur ≥ maxD (calcul évité). */
export function pathDistance(x: number, z: number, maxD = Infinity): number {
  let d = Infinity;
  for (let i = 0; i < PATHS.length; i++) if (!far(PATH_BOXES[i], x, z, maxD)) d = Math.min(d, polylineDistance(x, z, PATHS[i]));
  return d;
}

/** Distance au lit du Vif, qui serpente et s'élargit au gré du bruit, sauf sous les ponts et pontons. */
export function streamDistance(x: number, z: number, maxD: number): number {
  if (far(STREAM_BOX, x, z, maxD + 5)) return Infinity;
  let free = 1;
  for (const d of DECKS) free = Math.min(free, smoothstep(7, 26, hypot(x - d.x, z - d.z)));
  const bend = (salt: number): number => (fbm(x * 0.045 + salt, z * 0.045 + salt, 17, 2) - 0.5) * 17 * free;
  return polylineDistance(x + bend(3), z + bend(50), STREAM) * (1 + (smoothNoise(x * 0.05 + 8, z * 0.05 + 8, 23) - 0.62) * 0.9 * free);
}

/** Distance signée au bord de l'étang le plus proche (négative dedans), aux rives irrégulières. */
function poolDistance(x: number, z: number): number {
  let d = Infinity;
  for (const p of POOLS) {
    const r = hypot(x - p.x, z - p.z);
    if (r < p.r + 14) d = Math.min(d, r - p.r * (0.82 + 0.36 * smoothNoise(x * 0.12 + 31, z * 0.12 + 31, 29)));
  }
  return d;
}

const BLEND = 12; // demi-largeur du fondu aux frontières
const WOBBLE = 15; // les frontières ondulent : une lisière n'est pas un polygone
const ZONES = Object.entries(ZONE_POLYS) as Array<[ZoneId, ReadonlyArray<Pt>]>;
const BOXES = ZONES.map(([, p]) => bbox(p));

let lastMix: Readonly<BiomeMix> | null = null, lastX = 0, lastZ = 0;
/** Poids de chaque biome en (x, z) : 1 au cœur d'une zone, fondu à sa frontière ; « prairie » complète à 1. */
export function biomeMix(x: number, z: number): Readonly<BiomeMix> {
  if (lastMix && x === lastX && z === lastZ) return lastMix; // hauteur puis couleur du même point : un seul calcul
  const out: BiomeMix = { prairie: 0, lisiere: 0, 'bois-sombres': 0, landes: 0, falaises: 0, marais: 0, cretes: 0, ruines: 0 };
  const wx = x + (smoothNoise(x * 0.055 + 7, z * 0.055 + 7, 5) - 0.5) * WOBBLE;
  const wz = z + (smoothNoise(x * 0.055 + 90, z * 0.055 + 90, 6) - 0.5) * WOBBLE;
  let sum = 0;
  for (let k = 0; k < ZONES.length; k++) {
    if (far(BOXES[k], wx, wz, BLEND)) continue;
    const [id, poly] = ZONES[k];
    let d = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, segDistance(wx, wz, poly[j][0], poly[j][1], poly[i][0], poly[i][1]));
    const w = smoothstep(-BLEND, BLEND, pointInPolygon(wx, wz, poly) ? d : -d);
    out[id] = w;
    sum += w;
  }
  if (sum > 1) for (const k of BIOME_IDS) out[k] /= sum;
  else out.prairie = 1 - sum;
  lastX = x; lastZ = z;
  return lastMix = out;
}

/** Tirage pondéré d'un biome (roll dans [0, 1[) : la végétation suit le mélange des frontières. */
export function pickBiome(mix: BiomeMix, roll: number): BiomeId {
  let acc = 0;
  for (const k of BIOME_IDS) { acc += mix[k]; if (roll < acc) return k; }
  return 'prairie';
}

const STEP = 2.7; // hauteur d'une terrasse des Falaises

/** Lignes de crête : 1 sur la crête, ~0,4 entre deux. */
function ridge(x: number, z: number, seed: number): number {
  return 1 - Math.abs(2 * fbm(x * 0.021 + 3, z * 0.021 + 3, seed + 19, 3) - 1);
}

/** Niveau de terrasse (continu) des Falaises : la partie entière est le replat, la fraction la contremarche. */
function terrace(x: number, z: number, seed: number): number {
  return Math.max(0, (fbm(x * 0.017 + 21, z * 0.017 + 21, seed + 23, 3) - 0.24) * 7.5);
}

/**
 * Relief propre aux biomes, en deux parts : `base`, que les routes suivent, et `detail` (collines, crêtes, chaos),
 * qu'elles adoucissent. `road` = distance à la route la plus proche.
 */
function biomeRelief(x: number, z: number, seed: number, mix: BiomeMix, road: number): { base: number; detail: number } {
  // Grandes ondulations (~130 u), bosses (~45 u), rides (~14 u) ; les creux sont aplatis pour rester hors d'eau.
  const h = (fbm(x * 0.0078 + 50, z * 0.0078 + 50, seed, 2) - 0.5) * 13 + (fbm(x * 0.022 + 100, z * 0.022 + 100, seed + 3, 3) - 0.5) * 6.5
    + (smoothNoise(x * 0.07 + 40, z * 0.07 + 40, seed + 7) - 0.5) * 1.1;
  const land = h > 0 ? h : h * 0.3;
  const wild = smoothstep(7, 36, road);
  const grass = mix.prairie + mix.lisiere;
  let base = grass * 0.9;
  let detail = grass * land;
  if (mix.prairie > 0) detail += mix.prairie * wild * smoothstep(0.56, 0.82, fbm(x * 0.0165 + 12, z * 0.0165 + 12, seed + 11, 3)) * 13; // mamelons sauvages, loin des routes
  if (mix['bois-sombres'] > 0) { base += mix['bois-sombres'] * 1.8; detail += mix['bois-sombres'] * land * 1.25; }
  if (mix.landes > 0) { base += mix.landes * 2.3; detail += mix.landes * h * 0.5; }
  if (mix.falaises > 0) {
    // Replats séparés par des contremarches raides ; une route les prend en rampe
    const k = terrace(x, z, seed);
    const stepped = Math.floor(k) + smoothstep(0.66, 1, k - Math.floor(k));
    base += (1.2 + (stepped + (k - stepped) * (1 - smoothstep(2, 9, road))) * STEP) * mix.falaises;
  }
  if (mix.cretes > 0) {
    const r = ridge(x, z, seed);
    base += (5.2 + Math.max(0, h) * 0.6) * mix.cretes;
    detail += r * r * r * r * 10 * (0.35 + 0.65 * wild) * mix.cretes;
  }
  if (mix.ruines > 0) { base += 3.4 * mix.ruines; detail += land * 0.35 * mix.ruines; }
  if (mix.marais > 0) {
    const pools = smoothstep(0.53, 0.64, fbm(x * 0.045 + 9, z * 0.045 + 9, seed + 31, 3));
    base += 0.12 * mix.marais;
    detail += (Math.max(0, h) * 0.1 - pools * 1.5) * mix.marais;
  }
  return { base, detail };
}

/** Terrains aplanis : hameaux (niveau 0, comme le village), avant-postes, lieux-dits, repaires d'élites ; les camps à moitié seulement. */
const SITES: ReadonlyArray<{ x: number; z: number; r0: number; r1: number; k: number; level?: number }> = [
  ...HAMLETS.map((h) => ({ x: h.x, z: h.z, r0: h.r, r1: h.r + 16, k: 1, level: 0 })),
  ...OUTPOSTS.map((o) => ({ x: o.x, z: o.z, r0: 6, r1: 15, k: 1 })),
  ...POIS.filter((p) => p.kind !== 'pont' && p.kind !== 'ponton' && p.kind !== 'statue').map((p) => ({ x: p.x, z: p.z, r0: p.kind === 'cathedrale' ? 11 : 6, r1: p.kind === 'cathedrale' ? 20 : 14, k: 1 })),
  ...CAMPS.map((c) => ({ x: c.x, z: c.z, r0: c.r < 6 ? 7 : c.r * 0.8, r1: c.r + 9, k: c.r < 6 ? 1 : 0.6 })),
];
const siteCache = new Map<number, number[]>();
function siteLevels(seed: number): number[] {
  let hs = siteCache.get(seed);
  if (!hs) {
    hs = SITES.map((s) => {
      if (s.level !== undefined) return s.level;
      const r = biomeRelief(s.x, s.z, seed, biomeMix(s.x, s.z), pathDistance(s.x, s.z, 36));
      return Math.max(0.1, r.base + r.detail * 0.35);
    });
    siteCache.set(seed, hs);
  }
  return hs;
}

/** Ce qui se tient près du rivage repousse la mer : ni camp, ni avant-poste, ni lieu-dit (hors pontons) dans l'eau. */
const CAPES = [...CAMPS, ...OUTPOSTS, ...POIS.filter((p) => p.kind !== 'ponton')].filter((s) => hypot(s.x, s.z) > 215);

/** Distance signée au trait de côte (u) : négative à terre, positive en mer. Baies et caps, jamais au-delà du monde. */
function seaDistance(x: number, z: number, seed: number): number {
  const r = hypot(x, z);
  const bay = (fbm(x * 0.0105 + 9, z * 0.0105 + 9, seed + 41, 2) - 0.5) * 78 + (fbm(x * 0.04 + 9, z * 0.04 + 9, seed + 44, 2) - 0.5) * 14;
  let sea = Math.max(r - 283 - bay, (r - 301) * 1.5);
  for (const c of CAPES) {
    const d = hypot(x - c.x, z - c.z);
    if (d < 56) sea = Math.min(sea, Math.max(d - 24, r - 296)); // plus loin, le fond est déjà au plus bas : pas de marche
  }
  return sea;
}

/**
 * Hauteur du terrain : plane au cœur du village (r ≤ 14,5), relief des biomes au-delà, routes adoucies, replats des
 * hameaux et des lieux, vallée du Vif, étangs et tourbières sous le niveau de l'eau, puis plages ou falaises et la mer.
 */
export function reliefHeight(x: number, z: number, seed: number): number {
  const dist = hypot(x, z);
  const inland = smoothstep(14.5, 34, dist);
  if (inland <= 0.0001) return 0;
  const mix = biomeMix(x, z);
  const road = pathDistance(x, z, 36);
  const { base, detail } = biomeRelief(x, z, seed, mix, road);
  let h = (base + detail * (1 - 0.72 * (1 - smoothstep(1.8, 8, road)))) * inland;

  const levels = siteLevels(seed);
  for (let i = 0; i < SITES.length; i++) {
    const s = SITES[i];
    const dx = x - s.x, dz = z - s.z;
    if (dx > s.r1 || dx < -s.r1 || dz > s.r1 || dz < -s.r1) continue;
    h += (levels[i] - h) * (1 - smoothstep(s.r0, s.r1, hypot(dx, dz))) * s.k;
  }

  // Le Vif : une vallée douce, puis son lit ; les étangs et leurs berges
  const stream = streamDistance(x, z, 30);
  if (h > 0.2) h = 0.2 + (h - 0.2) * (1 - 0.92 * (1 - smoothstep(4, 30, stream)));
  let dip = 1 - smoothstep(1.4, 4.6, stream);
  dip = Math.max(dip, 1 - smoothstep(-3, 2.2, poolDistance(x, z)));
  h += (-1.2 - h) * dip;

  // Côte : longues plages, coupées de falaises où le plateau tombe d'un coup dans la mer
  if (dist > 225) {
    const sea = seaDistance(x, z, seed);
    const cliff = smoothstep(0.5, 0.62, smoothNoise(x * 0.011 + 4, z * 0.011 + 4, seed + 43));
    h += (0.3 - h) * smoothstep(-26 + 21 * cliff, -2, sea) * (h > 0.3 ? 1 : 0);
    h -= smoothstep(-3, 32, sea) * 7;
  }
  return h;
}

/** Hauteur du plancher (pont, ponton) en (x, z), ou −Infinity hors plancher. */
export function deckHeight(x: number, z: number): number {
  let top = -Infinity;
  for (const d of DECKS) {
    const dx = x - d.x, dz = z - d.z;
    const s = Math.sin(d.rot), c = Math.cos(d.rot);
    const along = Math.abs(dx * s + dz * c) / (d.len / 2);
    if (along <= 1 && Math.abs(dx * c - dz * s) <= d.width / 2) top = Math.max(top, d.top - d.rise * along * along);
  }
  return top;
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};

const GRASS_SUN: Rgb = [0.52, 0.57, 0.25];
const GRASS_RICH: Rgb = [0.31, 0.44, 0.19];
const GRASS_DEEP: Rgb = [0.22, 0.35, 0.18];
const GRASS_DRY: Rgb = [0.62, 0.57, 0.32];
const FOREST: Rgb = [0.21, 0.3, 0.14];
const LITTER: Rgb = [0.35, 0.27, 0.16];
const HEATHER: Rgb = [0.46, 0.34, 0.44];
const MOOR: Rgb = [0.45, 0.43, 0.27];
const OCHRE: Rgb = [0.62, 0.52, 0.31];
const CLIFF: Rgb = [0.6, 0.52, 0.43];
const MARSH: Rgb = [0.33, 0.37, 0.19];
const MUD: Rgb = [0.3, 0.26, 0.17];
const SNOW: Rgb = [0.8, 0.86, 0.96];
const SLATE: Rgb = [0.4, 0.44, 0.52];
const ASH_GRASS: Rgb = [0.35, 0.39, 0.34];
const ASH: Rgb = [0.38, 0.36, 0.37];
const ROCK: Rgb = [0.5, 0.49, 0.47];
const SAND: Rgb = [0.76, 0.66, 0.47];
const WRECK = POIS.find((p) => p.kind === 'epave')!; // échouée sur sa langue de sable

/** Aspect du sol en un point : teinte, et part de terre, de roche et de grain fin (sable, neige) des textures. */
export interface GroundLook { rgb: Rgb; dirt: number; rock: number; fine: number }

export function groundLook(x: number, z: number, h: number, seed: number): GroundLook {
  const mix = biomeMix(x, z);
  const macro = fbm(x * 0.028 + 17, z * 0.028 + 17, seed + 2, 3);
  const patch = smoothNoise(x * 0.11 + 60, z * 0.11 + 60, seed + 5);
  let r = 0, g = 0, b = 0, dirt = 0, rock = 0, fine = 0;
  const add = (w: number, c: Rgb): void => { r += c[0] * w; g += c[1] * w; b += c[2] * w; };
  const grass = mix.prairie + mix.lisiere;
  if (grass > 0) {
    let c = mixRgb(GRASS_RICH, GRASS_SUN, 0.2 + 0.6 * smoothstep(0.3, 5, h) + (patch - 0.5) * 0.5);
    c = mixRgb(c, GRASS_DEEP, smoothstep(0.46, 0.26, macro) * 0.8);
    c = mixRgb(c, GRASS_DRY, smoothstep(0.56, 0.74, macro) * 0.65 + mix.lisiere * 0.12);
    const top = smoothstep(6, 9.5, h);
    add(grass, mixRgb(c, ROCK, top * 0.7));
    rock += grass * top * 0.8;
    dirt += grass * smoothstep(0.7, 0.86, patch) * 0.35;
  }
  if (mix['bois-sombres'] > 0) {
    const litter = smoothstep(0.46, 0.68, macro) * 0.7;
    add(mix['bois-sombres'], mixRgb(FOREST, LITTER, litter));
    dirt += mix['bois-sombres'] * litter;
  }
  if (mix.landes > 0) add(mix.landes, mixRgb(mixRgb(MOOR, HEATHER, smoothstep(0.4, 0.58, macro)), GRASS_DRY, smoothstep(0.6, 0.9, patch) * 0.4));
  if (mix.falaises > 0) {
    const k = terrace(x, z, seed);
    const f = k - Math.floor(k); // contremarches en roche, replats d'herbe sèche
    const bare = Math.max(smoothstep(0.58, 0.72, f), smoothstep(0.58, 0.72, macro) * 0.7);
    add(mix.falaises, mixRgb(mixRgb(OCHRE, GRASS_DRY, patch), CLIFF, bare));
    rock += mix.falaises * bare;
  }
  if (mix.marais > 0) {
    const mud = Math.max(smoothstep(0.42, 0.64, macro) * 0.7, 1 - smoothstep(-0.5, 0.05, h));
    add(mix.marais, mixRgb(MARSH, MUD, mud));
    dirt += mix.marais * mud * 0.8;
  }
  if (mix.cretes > 0) {
    const bare = smoothstep(0.86, 0.96, ridge(x, z, seed)) * 0.85;
    add(mix.cretes, mixRgb(SNOW, SLATE, bare));
    rock += mix.cretes * bare;
    fine += mix.cretes * (1 - bare);
  }
  if (mix.ruines > 0) {
    const ash = smoothstep(0.4, 0.62, macro);
    add(mix.ruines, mixRgb(ASH_GRASS, ASH, ash));
    dirt += mix.ruines * ash * 0.8;
  }
  let rgb: Rgb = [r, g, b];
  // Berges : herbe grasse, puis vase ou gravier au ras de l'eau
  let wet = 1 - smoothstep(3.4, 9, streamDistance(x, z, 9));
  wet = Math.max(wet, 1 - smoothstep(0, 6, poolDistance(x, z)));
  if (wet > 0) {
    rgb = mixRgb(rgb, mix.cretes > 0.5 ? SNOW : GRASS_RICH, wet * 0.5);
    const edge = 1 - smoothstep(-0.5, 0.05, h);
    rgb = mixRgb(rgb, mix.marais > 0.5 ? MUD : [0.5, 0.45, 0.34], edge * wet);
    dirt = Math.max(dirt, edge * wet);
  }
  if (hypot(x, z) > 225) {
    const shore = Math.max(smoothstep(-22, -9, seaDistance(x, z, seed)) * (1 - smoothstep(1, 2.4, h)), 1 - smoothstep(9, 17, hypot(x - WRECK.x, z - WRECK.z)));
    rgb = mixRgb(rgb, SAND, shore);
    dirt *= 1 - shore; rock *= 1 - shore; fine = Math.max(fine, shore);
  }
  return { rgb, dirt: Math.min(1, dirt), rock: Math.min(1, rock), fine: Math.min(1, fine) };
}

/** Couleur du sol en (x, z) pour une hauteur h (sommets du terrain, herbe, carte). */
export function groundColor(x: number, z: number, h: number, seed: number): Rgb { return groundLook(x, z, h, seed).rgb; }

/** Sol sous l'eau (mer, rivière, étangs, tourbières) : rien n'y pousse, sauf les roseaux au bord. */
export const underwater = (h: number): boolean => h < WATER_LEVEL;
