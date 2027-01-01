// Personnages 3D stylisés heroic-fantasy : 4 peuples, 5 archétypes, 5 coiffures, sans asset externe.
// Un corps est un jeu de volumes à sections ovales (`solid`) ; vêtements, armures et cheveux sont des coques
// posées dessus (`shell`) : ils épousent d'eux-mêmes chaque gabarit. Tout est peint par sommet puis fusionné en
// 3 meshes au plus (corps, cape, armes ; + leurs parties lumineuses) déformés par un squelette : les coudes, les
// genoux, la cape et les robes plient sans couture, pour 2 à 4 draw calls par personnage.

import type { Scene } from '@babylonjs/core/scene';
import { Bone } from '@babylonjs/core/Bones/bone';
import { Skeleton } from '@babylonjs/core/Bones/skeleton';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { finishU, paintMaterials, repaint, tone, type Finish, type LoftRing, type Paint, type Painted } from './paint';
import { clamp01, smoothstep } from './textures';

export type BodyType = 'slim' | 'stocky';
export type RaceStyle = 'human' | 'elf' | 'dwarf' | 'orc';
export type CharacterArchetype = 'warrior' | 'ranger' | 'brawler' | 'brute' | 'mage';
export type HairStyle = 'hero' | 'braids' | 'mohawk' | 'hood' | 'wizard';
export type CharacterAction = 'idle' | 'walk' | 'attack' | 'skill' | 'dodge' | 'hurt' | 'dead';

export interface CharacterAnimInput {
  moving: boolean;
  action?: CharacterAction;
  actionProgress?: number; // 0..1
  /** Vitesse au sol (u/s) : règle la cadence et l'ampleur de la foulée. */
  speed?: number;
}

export interface CharacterDesign {
  presetId?: string;
  name?: string;
  race: RaceStyle;
  bodyType: BodyType;
  archetype?: CharacterArchetype;
  hairStyle?: HairStyle;
  eyeColor?: string;
  skinTone: string;
  hairColor: string;
  outfitColor: string;
  accentColor: string;
  cape: boolean;
  weapon: boolean;
  /** Carrure et traits féminins (PNJ et habitants ; absent = masculin). */
  feminine?: boolean;
}

export const DEFAULT_DESIGN: CharacterDesign = {
  race: 'human',
  bodyType: 'slim',
  archetype: 'warrior',
  hairStyle: 'hero',
  eyeColor: '#3a78c8',
  skinTone: '#e4b792',
  hairColor: '#5a3a1e',
  outfitColor: '#3a6ea5',
  accentColor: '#41587e',
  cape: true,
  weapon: true,
};

export const CHARACTER_PRESETS: Array<{ id: string; label: string; design: CharacterDesign }> = [
  {
    id: 'human-warrior',
    label: 'Guerrier humain',
    design: {
      ...DEFAULT_DESIGN,
      presetId: 'human-warrior',
      race: 'human',
      bodyType: 'slim',
      archetype: 'warrior',
      hairStyle: 'hero',
      eyeColor: '#3d82d6',
      outfitColor: '#b03030',
      accentColor: '#5d6a80',
      cape: true,
      weapon: true,
    },
  },
  {
    id: 'elf-ranger',
    label: 'Rôdeur elfe',
    design: {
      ...DEFAULT_DESIGN,
      presetId: 'elf-ranger',
      race: 'elf',
      bodyType: 'slim',
      archetype: 'ranger',
      hairStyle: 'hood',
      eyeColor: '#3ad47a',
      skinTone: '#ebdcc4',
      hairColor: '#d4b254',
      outfitColor: '#2f7a44',
      accentColor: '#56703a',
      cape: true,
      weapon: true,
    },
  },
  {
    id: 'dwarf-brawler',
    label: 'Cogneur nain',
    design: {
      ...DEFAULT_DESIGN,
      presetId: 'dwarf-brawler',
      race: 'dwarf',
      bodyType: 'stocky',
      archetype: 'brawler',
      hairStyle: 'braids',
      eyeColor: '#d99838',
      skinTone: '#dca97c',
      hairColor: '#9c4e22',
      outfitColor: '#9a6632',
      accentColor: '#5f6675',
      cape: false,
      weapon: true,
    },
  },
  {
    id: 'orc-brute',
    label: 'Brute orc',
    design: {
      ...DEFAULT_DESIGN,
      presetId: 'orc-brute',
      race: 'orc',
      bodyType: 'stocky',
      archetype: 'brute',
      hairStyle: 'mohawk',
      eyeColor: '#f06424',
      skinTone: '#6f944e',
      hairColor: '#201c18',
      outfitColor: '#86422c',
      accentColor: '#5c4232',
      cape: true,
      weapon: true,
    },
  },
  {
    id: 'human-mage',
    label: 'Mage humain',
    design: {
      ...DEFAULT_DESIGN,
      presetId: 'human-mage',
      race: 'human',
      bodyType: 'slim',
      archetype: 'mage',
      hairStyle: 'wizard',
      eyeColor: '#56c8ff',
      skinTone: '#ebd5c2',
      hairColor: '#e2e5ee',
      outfitColor: '#5040b4',
      accentColor: '#d2a238',
      cape: true,
      weapon: true,
    },
  },
];

export function resolveArchetype(d: Partial<CharacterDesign>): CharacterArchetype {
  if (d.archetype === 'warrior' || d.archetype === 'ranger' || d.archetype === 'brawler' || d.archetype === 'brute' || d.archetype === 'mage') {
    return d.archetype;
  }
  if (d.presetId === 'elf-ranger') return 'ranger';
  if (d.presetId === 'dwarf-brawler') return 'brawler';
  if (d.presetId === 'orc-brute') return 'brute';
  if (d.presetId === 'human-mage') return 'mage';
  if (d.race === 'elf') return 'ranger';
  if (d.race === 'dwarf') return 'brawler';
  if (d.race === 'orc') return 'brute';
  return 'warrior';
}

export function resolveHairStyle(d: Partial<CharacterDesign>, arch: CharacterArchetype): HairStyle {
  if (d.hairStyle === 'hero' || d.hairStyle === 'braids' || d.hairStyle === 'mohawk' || d.hairStyle === 'hood' || d.hairStyle === 'wizard') {
    return d.hairStyle;
  }
  switch (arch) {
    case 'ranger': return 'hood';
    case 'brawler': return 'braids';
    case 'brute': return 'mohawk';
    case 'mage': return 'wizard';
    default: return 'hero';
  }
}

export function serializeDesign(d: CharacterDesign): string {
  return JSON.stringify(d);
}

export function parseDesign(s: string | undefined | null): CharacterDesign {
  if (!s) return { ...DEFAULT_DESIGN };
  try {
    const parsed = JSON.parse(s) as Partial<CharacterDesign>;
    const race = raceOf(parsed.race);
    const bodyType: BodyType = parsed.bodyType === 'stocky' ? 'stocky' : 'slim';
    const archetype = resolveArchetype({ ...parsed, race });
    const hairStyle = resolveHairStyle(parsed, archetype);
    return {
      ...DEFAULT_DESIGN,
      ...parsed,
      race,
      bodyType,
      archetype,
      hairStyle,
    };
  } catch {
    return { ...DEFAULT_DESIGN };
  }
}

function raceOf(r: unknown): RaceStyle {
  return r === 'elf' || r === 'dwarf' || r === 'orc' ? r : 'human';
}

/** Profil esthétique déterministe et unique pour chaque bot habitant ou joueur distant sans design. */
const BOT_ROSTER_DESIGNS: Record<string, Partial<CharacterDesign>> = {
  aria: { race: 'elf', archetype: 'ranger', hairStyle: 'hood', outfitColor: '#266844', accentColor: '#4c3e26', hairColor: '#e2c15a', skinTone: '#ebd9be', eyeColor: '#46dc8a', cape: true, weapon: true, feminine: true },
  borin: { race: 'dwarf', bodyType: 'stocky', archetype: 'brawler', hairStyle: 'braids', outfitColor: '#8d4c24', accentColor: '#4a4f5a', hairColor: '#b85020', skinTone: '#daa778', eyeColor: '#e6a032', cape: false, weapon: true },
  selene: { race: 'human', archetype: 'mage', hairStyle: 'wizard', outfitColor: '#4d3298', accentColor: '#d9aa3c', hairColor: '#dce2f0', skinTone: '#ecd6c4', eyeColor: '#66d2ff', cape: true, weapon: true, feminine: true },
  kael: { race: 'human', archetype: 'warrior', hairStyle: 'hero', outfitColor: '#a22929', accentColor: '#505866', hairColor: '#3a2618', skinTone: '#ddb088', eyeColor: '#4088de', cape: true, weapon: true },
  nyx: { race: 'elf', archetype: 'mage', hairStyle: 'hero', outfitColor: '#2c3d72', accentColor: '#7850a8', hairColor: '#222638', skinTone: '#d8d2e2', eyeColor: '#b278ff', cape: true, weapon: true, feminine: true },
  orin: { race: 'dwarf', bodyType: 'stocky', archetype: 'warrior', hairStyle: 'braids', outfitColor: '#3c5e7c', accentColor: '#8c6a38', hairColor: '#563c28', skinTone: '#d4a074', eyeColor: '#4ba8d8', cape: true, weapon: true },
  talia: { race: 'human', archetype: 'ranger', hairStyle: 'braids', outfitColor: '#4e6c2e', accentColor: '#7a4d2c', hairColor: '#9c3a22', skinTone: '#e8bea0', eyeColor: '#52b85e', cape: true, weapon: true, feminine: true },
  darok: { race: 'orc', bodyType: 'stocky', archetype: 'brute', hairStyle: 'mohawk', outfitColor: '#683024', accentColor: '#44362a', hairColor: '#1f1b17', skinTone: '#6d944e', eyeColor: '#f26a26', cape: true, weapon: true },
};

export function designForAdventurer(key: string): CharacterDesign {
  const clean = key.toLowerCase().replace(/^bot-/, '');
  for (const [k, over] of Object.entries(BOT_ROSTER_DESIGNS)) {
    if (clean.includes(k)) return { ...DEFAULT_DESIGN, ...over };
  }
  // Hachage déterministe pour tout autre joueur distant
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = (h >>> 0) % CHARACTER_PRESETS.length;
  const base = CHARACTER_PRESETS[idx].design;
  const hues = ['#346ea4', '#9c3434', '#2e7248', '#68449c', '#9a662c', '#2a6e76'];
  const outfitColor = hues[((h >>> 4) >>> 0) % hues.length];
  return { ...base, outfitColor };
}

export function hexToColor3(c: string): Color3 {
  try { return Color3.FromHexString(c); } catch { return new Color3(0.7, 0.7, 0.7); }
}


// ---------------------------------------------------------------------------
// Volumes et coques
// ---------------------------------------------------------------------------
type Row = readonly [y: number, halfWidth: number, front: number, back: number];
type Bump = readonly [x: number, y: number, rx: number, ry: number, push: number];
type Edge = number | ((theta: number) => number);
type Puff = number | ((theta: number, v: number) => number);

/** Volume à sections ovales. Angle 0 = devant, π/2 = à droite du personnage. */
interface Solid {
  at(theta: number, y: number, puff?: number): Vector3;
  /** Point de la face avant, à `x` du plan de symétrie. */
  front(x: number, y: number, puff?: number): Vector3;
}

/** Rangées [hauteur, demi-largeur, avant, arrière] de bas en haut, lissées ; `bumps` = reliefs symétriques de la face avant. */
export function solid(rows: ReadonlyArray<Row>, bumps: ReadonlyArray<Bump> = [], flat = 1): Solid {
  const n = rows.length - 1, bottom = rows[0][0], height = rows[n][0] - bottom, N = 72;
  const slope = (i: number, c: number): number => {
    const a = rows[Math.max(0, i - 1)], b = rows[Math.min(n, i + 1)];
    return (b[c] - a[c]) / (b[0] - a[0]);
  };
  // Table lue par `at`, appelé des milliers de fois par personnage.
  const table = new Float64Array((N + 2) * 3);
  for (let j = 0, i = 0; j <= N + 1; j++) {
    const y = bottom + (height * Math.min(j, N)) / N;
    while (i < n - 1 && y > rows[i + 1][0]) i++;
    const a = rows[i], b = rows[i + 1], h = b[0] - a[0], t = clamp01((y - a[0]) / h), t2 = t * t, t3 = t2 * t;
    for (let c = 1; c < 4; c++) {
      table[j * 3 + c - 1] = (2 * t3 - 3 * t2 + 1) * a[c] + (t3 - 2 * t2 + t) * h * slope(i, c) + (3 * t2 - 2 * t3) * b[c] + (t3 - t2) * h * slope(i + 1, c);
    }
  }
  const at = (theta: number, y: number, puff = 0): Vector3 => {
    const q = clamp01((y - bottom) / height) * N, i = Math.floor(q) * 3, t = q - i / 3;
    const w = table[i] + (table[i + 3] - table[i]) * t, f = table[i + 1] + (table[i + 4] - table[i + 1]) * t, b = table[i + 2] + (table[i + 5] - table[i + 2]) * t;
    // L'écart suit la pente du volume : une coque couvre aussi le dessus des épaules et du crâne.
    const rise = ((table[i] - table[i + 3]) * N) / height, out = puff / Math.sqrt(1 + rise * rise);
    const c = Math.cos(theta), s = Math.sin(theta), ac = Math.abs(c), as = Math.abs(s);
    const cz = c > 0 ? ac ** flat : ac, sx = c > 0 ? as ** flat : as; // la face avant est plus plate que le dos
    let z = (f - b) / 2 + ((f + b) / 2 + out) * Math.sign(c) * cz;
    if (c > 0) for (const [bx, by, rx, ry, a] of bumps) z += a * Math.min(1, c * 2.5) * Math.exp(-(((sx * w - bx) / rx) ** 2) - ((y - by) / ry) ** 2);
    return new Vector3((w + out) * Math.sign(s) * sx, y + out * rise, z);
  };
  const width = (y: number): number => { const q = clamp01((y - bottom) / height) * N, i = Math.floor(q); return table[i * 3] + (table[i * 3 + 3] - table[i * 3]) * (q - i); };
  return { at, front: (x, y, puff = 0) => at(Math.sign(x) * Math.asin(Math.min(1, Math.abs(x) / width(y)) ** (1 / flat)), y, puff) };
}

const edgeAt = (e: Edge, theta: number): number => (typeof e === 'number' ? e : e(theta));

/** Nappe : `f(u, v)` pour u et v de 0 à 1. */
export function grid(nu: number, nv: number, f: (u: number, v: number) => Vector3): Vector3[][] {
  return Array.from({ length: nv + 1 }, (_, j) => Array.from({ length: nu + 1 }, (_, i) => f(i / nu, j / nv)));
}

/**
 * Coque autour d'un volume, entre deux hauteurs, écartée de `puff`. Ses bords rentrent sous la surface : l'étoffe
 * ou la plaque a une épaisseur (`lip`, sinon jusqu'au volume). `nv` = 0 : un jonc arrondi (ourlet, cerclage).
 * `dense` resserre les colonnes devant (visage).
 */
export function shell(s: Solid, lo: Edge, hi: Edge, puff: Puff = 0, nu = 14, nv = 3, dense = 0, lip = 0): Vector3[][] {
  const ring = (v: number, tuck: boolean): Vector3[] => Array.from({ length: nu }, (_, i) => {
    const a = (i / nu) * Math.PI * 2, theta = a - dense * Math.sin(a);
    const y = edgeAt(lo, theta) + (edgeAt(hi, theta) - edgeAt(lo, theta)) * v;
    const out = typeof puff === 'number' ? puff : puff(theta, v);
    return s.at(theta, y, tuck ? (lip ? out - lip : -0.008) : out);
  });
  const rows = nv ? Array.from({ length: nv + 1 }, (_, j) => ring(j / nv, false)) : [ring(0.5, false)];
  return puff === 0 ? rows : [ring(0, true), ...rows, ring(1, true)];
}

/** Jonc arrondi de demi-hauteur `w` posé sur un volume, à la hauteur `y` (ourlet, cerclage, bordure). */
export const bead = (s: Solid, y: Edge, puff: number, nu = 16, w = 0.014): Vector3[][] =>
  shell(s, (t) => edgeAt(y, t) - w, (t) => edgeAt(y, t) + w, puff + w * 0.7, nu, 0, 0, w * 1.1);

/** Boudin effilé (mèche, doigt, croc, plume) le long de `pts`, aplati contre la surface qui entoure `c` ; `tip` = 1 : section constante (lanière, boucle fermée). */
export function strand(pts: Vector3[], c: Vector3, w: number | ((t: number) => number), h: number, tess = 5, tip = 0.05): Vector3[][] {
  const n = pts.length - 1;
  return pts.map((p, i) => {
    const t = i / n;
    const T = pts[Math.min(n, i + 1)].subtract(pts[Math.max(0, i - 1)]).normalize();
    const S = Vector3.Cross(T, p.subtract(c)).normalize();
    const N = Vector3.Cross(S, T);
    const taper = tip === 1 ? 1 : (0.55 + 0.45 * smoothstep(0, 0.35, t)) * (1 - (1 - tip) * t ** 2.4);
    const [rw, rh] = [(typeof w === 'number' ? w : w(t)) * taper, h * taper];
    return Array.from({ length: tess }, (_, j) => {
      const a = (-j / tess) * Math.PI * 2;
      return p.add(S.scale(Math.cos(a) * rw)).addInPlace(N.scale(Math.sin(a) * rh));
    });
  });
}

export const v3 = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);

/** Anneau de rayon R et de jonc `w`, à plat dans le plan XZ (bracelet) ou debout face à l'avant (`up`). */
export function hoop(c: Vector3, R: number, w: number, n = 10, up = false, tess = 4): Vector3[][] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI * 2, N = up ? v3(Math.sin(a), Math.cos(a), 0) : v3(Math.sin(a), 0, Math.cos(a)), S = up ? v3(0, 0, 1) : v3(0, -1, 0);
    return Array.from({ length: tess }, (_, j) => { const q = ((j + 0.5) / tess) * Math.PI * 2; return c.add(N.scale(R + Math.cos(q) * w)).addInPlace(S.scale(Math.sin(q) * w)); });
  });
}

/**
 * Anneaux [x, y, z, demi-largeur selon X, demi-épaisseur] le long d'un chemin jamais parallèle à X, bouts fermés.
 * `square` : 0 = section ovale, 1 = presque rectangulaire. Une rangée d'un seul point est un pôle.
 */
export function loft(rings: ReadonlyArray<LoftRing>, tess = 10, square = 0): Vector3[][] {
  const e = 1 - 0.72 * square, last = rings.length - 1;
  const pole = (i: number): Vector3[] => [v3(rings[i][0], rings[i][1], rings[i][2])];
  return [pole(0), ...rings.map(([x, y, z, rx, ry], i) => {
    const a = rings[Math.max(0, i - 1)], b = rings[Math.min(last, i + 1)];
    const T = v3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const S = v3(1 - T.x * T.x, -T.x * T.y, -T.x * T.z).normalize(), N = Vector3.Cross(S, T), c = v3(x, y, z);
    return Array.from({ length: tess }, (_, j) => {
      const q = (-j / tess) * Math.PI * 2, u = Math.cos(q), w = Math.sin(q);
      return c.add(S.scale(Math.sign(u) * Math.abs(u) ** e * rx)).addInPlace(N.scale(Math.sign(w) * Math.abs(w) ** e * ry));
    });
  }), pole(last)];
}

/** Cylindre ou cône debout, centré, à arêtes vives (chaque bord est répété : ses normales ne se mélangent pas). */
export function cyl(h: number, top: number, bottom: number, tess = 8): Vector3[][] {
  const [c0, lo, hi, c1] = loft([[0, -h / 2, 0, bottom / 2, bottom / 2], [0, h / 2, 0, top / 2, top / 2]], tess);
  return [c0, lo, lo, hi, hi, c1];
}

export function ball(d: number, tess = 7, flat = 1): Vector3[][] {
  const n = Math.max(2, Math.round(tess / 2)), rows = Array.from({ length: n - 1 }, (_, i) => { const a = ((i + 1) / n) * Math.PI; return [0, (-Math.cos(a) * d) / 2, 0, (Math.sin(a) * d) / 2, (Math.sin(a) * d * flat) / 2] as const; });
  const [, ...rings] = loft(rows, tess).slice(0, -1);
  return [[v3(0, -d / 2, 0)], ...rings, [v3(0, d / 2, 0)]];
}

/** Boîte, à poser avec `cut` : quatre flancs, deux fonds repliés. */
export function box(w: number, h: number, d: number): Vector3[][] {
  const ring = (y: number): Vector3[] => [v3(-w / 2, y, -d / 2), v3(-w / 2, y, d / 2), v3(w / 2, y, d / 2), v3(w / 2, y, -d / 2)];
  const lo = ring(-h / 2), hi = ring(h / 2), fold = ([a, b]: Vector3[]): Vector3[] => [a, b, b, a];
  return [fold(lo), lo, hi, fold(hi)];
}

/** Pierre taillée, tête de clou : octaèdre, à poser avec `cut`. */
export function gem(R: number): Vector3[][] {
  return [[v3(0, -R, 0)], [v3(-R, 0, 0), v3(0, 0, R), v3(R, 0, 0), v3(0, 0, -R)], [v3(0, R, 0)]];
}

// ---------------------------------------------------------------------------
// Gabarits, squelette, palette
// ---------------------------------------------------------------------------
/** Mesures d'un corps, en unités d'un humain (`H` = échelle appliquée à l'ensemble). */
interface Build {
  H: number; head: number; thigh: number; shin: number; shoulder: number;
  chest: number; waist: number; hip: number; depth: number; limb: number; hunch: number;
}

const BUILDS: Record<RaceStyle, Build> = {
  human: { H: 1, head: 1, thigh: 0.43, shin: 0.41, shoulder: 0.218, chest: 1, waist: 1, hip: 1, depth: 1, limb: 1, hunch: 0 },
  elf: { H: 1.05, head: 0.92, thigh: 0.46, shin: 0.45, shoulder: 0.2, chest: 0.9, waist: 0.86, hip: 0.9, depth: 0.9, limb: 0.86, hunch: 0 },
  dwarf: { H: 0.84, head: 1.2, thigh: 0.3, shin: 0.29, shoulder: 0.27, chest: 1.26, waist: 1.42, hip: 1.28, depth: 1.28, limb: 1.32, hunch: 0.01 },
  orc: { H: 1.07, head: 0.98, thigh: 0.42, shin: 0.41, shoulder: 0.29, chest: 1.34, waist: 1.2, hip: 1.12, depth: 1.24, limb: 1.38, hunch: 0.055 },
};

function buildOf(d: CharacterDesign): Build {
  const b = BUILDS[d.race];
  // Nains et orcs sont larges par défaut : « svelte » les affine, « trapu » élargit les autres.
  const heavy = d.race === 'dwarf' || d.race === 'orc', stocky = d.bodyType === 'stocky';
  const girth = heavy === stocky ? 1 : stocky ? 1.16 : 0.88;
  const f = Boolean(d.feminine);
  return {
    ...b,
    head: b.head * (f ? 0.97 : 1),
    shoulder: b.shoulder * (1 + (girth - 1) * 0.6) * (f ? 0.88 : 1),
    chest: b.chest * girth * (f ? 0.86 : 1),
    waist: b.waist * girth ** 1.4 * (f ? 0.84 : 1),
    hip: b.hip * girth * (f ? 1.06 : 1),
    depth: b.depth * girth * (f ? 0.95 : 1),
    limb: b.limb * girth ** 0.7 * (f ? 0.84 : 1),
  };
}

type PaintName = 'skin' | 'skinDark' | 'lip' | 'cloth' | 'clothDark' | 'clothLight' | 'accent' | 'accentDark'
  | 'hair' | 'hairDark' | 'iris' | 'white' | 'black' | 'leather' | 'leatherDark' | 'steel' | 'steelDark' | 'steelLight' | 'gold' | 'ivory' | 'fur' | 'furDark';
export type Palette = Record<PaintName, Paint>;

const BONES = ['hips', 'body', 'head', 'lids', 'padL', 'padR', 'armL', 'armR', 'elbowL', 'elbowR', 'legL', 'legR', 'kneeL', 'kneeR',
  'footL', 'footR', 'capePivot', 'capeTail', 'weaponPivot', 'offhandPivot', 'gem'] as const;
type BoneName = (typeof BONES)[number];

/** Repère où poser une pièce : l'os qui la porte et sa place dans le corps au repos (origine = hanches). */
export interface Mount { bone: number; m: Matrix }
/** Répartition d'un sommet entre des os, d'après sa place dans le corps au repos. */
type Soft = (x: number, y: number, z: number) => ReadonlyArray<readonly [bone: number, weight: number]>;

/** Os, volumes, palette et outils offerts aux tenues. Une pièce est un jeu de rangées de points (voir plus haut). */
export type CharacterRig = Record<BoneName, Mount> & {
  g: Build;
  design: CharacterDesign;
  /** Volumes du corps nu, dans le repère de leur os (buste, tête, bras, jambe). */
  torso: Solid; skull: Solid; arm: Solid; leg: Solid;
  /** Hauteur de tête : unité du visage et des coiffes. */
  u: number;
  paint: Palette;
  /** Repère de montage rigide (main, dos) placé dans un autre. */
  node(on: Mount, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number, scale?: number | Vector3): Mount;
  /** Volume fermé, lissé. */
  at(rows: Vector3[][], on: Mount, x: number, y: number, z: number, p: Paint, rx?: number, ry?: number, rz?: number): void;
  /** Volume fermé à facettes (boîte, gemme, clou). */
  cut(rows: Vector3[][], on: Mount, x: number, y: number, z: number, p: Paint, rx?: number, ry?: number, rz?: number): void;
  /** Coque fermée autour d'un membre ou du corps ; `soft` la répartit entre plusieurs os, `lining` en peint l'envers. */
  tube(rows: Vector3[][], on: Mount, p: Paint, soft?: Soft, lining?: Paint): void;
  /** Plaque ou étoffe ouverte. */
  flat(rows: Vector3[][], on: Mount, p: Paint, soft?: Soft, lining?: Paint): void;
  arms: Record<-1 | 1, { pad: Mount; arm: Mount; elbow: Mount; soft: Soft }>;
  legs: Record<-1 | 1, { leg: Mount; knee: Mount; foot: Mount; soft: Soft }>;
  /** Buste et bassin, pliés à la taille. */
  softBody: Soft;
  /** Jupes et robes : tenues aux hanches, portées par les deux jambes. */
  softSkirt: Soft;
};

export const SIDES = [-1, 1] as const;

/** Os successifs de haut en bas, pliés autour des hauteurs `ys` sur ±r. */
export function chain(bones: Mount[], ys: number[], r: number): Soft {
  return (_x, y) => {
    for (let i = 0; i < ys.length; i++) {
      if (y > ys[i] - r) { const t = smoothstep(ys[i] + r, ys[i] - r, y); return [[bones[i].bone, 1 - t], [bones[i + 1].bone, t]]; }
    }
    return [[bones[ys.length].bone, 1]];
  };
}

// Volumes d'un humain debout, bras le long du corps ; chaque gabarit les étire.
const TORSO: ReadonlyArray<Row> = [
  [-0.1, 0.06, 0.05, 0.06], [-0.05, 0.135, 0.095, 0.108], [0.02, 0.164, 0.112, 0.122], [0.08, 0.152, 0.108, 0.108], [0.14, 0.128, 0.1, 0.09],
  [0.22, 0.142, 0.106, 0.095], [0.32, 0.18, 0.12, 0.118], [0.41, 0.2, 0.118, 0.134], [0.48, 0.186, 0.094, 0.128], [0.535, 0.13, 0.066, 0.108],
  [0.575, 0.078, 0.052, 0.082], [0.61, 0.06, 0.05, 0.065],
];
const ARM: ReadonlyArray<Row> = [
  [-0.55, 0.03, 0.026, 0.026], [-0.5, 0.033, 0.029, 0.028], [-0.42, 0.045, 0.041, 0.038], [-0.34, 0.054, 0.05, 0.045], [-0.28, 0.046, 0.043, 0.045],
  [-0.2, 0.052, 0.055, 0.049], [-0.12, 0.06, 0.063, 0.056], [-0.04, 0.071, 0.069, 0.068], [0.02, 0.069, 0.066, 0.066], [0.055, 0.045, 0.045, 0.045], [0.07, 0.012, 0.012, 0.012],
];
const LEG: ReadonlyArray<Row> = [
  [-0.87, 0.036, 0.04, 0.036], [-0.8, 0.035, 0.038, 0.038], [-0.7, 0.044, 0.043, 0.055], [-0.58, 0.054, 0.05, 0.073], [-0.5, 0.05, 0.051, 0.062],
  [-0.43, 0.055, 0.062, 0.053], [-0.34, 0.062, 0.07, 0.062], [-0.2, 0.076, 0.086, 0.08], [-0.07, 0.074, 0.084, 0.09], [0, 0.056, 0.064, 0.072], [0.05, 0.02, 0.02, 0.03], // haut rentré : il ne perce pas la jupe
];

export function torsoOf(g: Build, bumps: ReadonlyArray<Bump>): Solid {
  return solid(TORSO.map(([y, w, f, b]) => {
    const c = y < 0.1 ? g.hip : y < 0.18 ? g.waist : y < 0.25 ? (g.waist + g.chest) / 2 : y < 0.5 ? g.chest : (1 + g.chest) / 2;
    const belly = y > 0.05 && y < 0.3 ? Math.max(0, g.waist - 1.1) * 0.06 : 0;
    return [y, w * c, f * g.depth + belly, b * g.depth] as const;
  }), bumps, 0.92);
}

const scaled = (rows: ReadonlyArray<Row>, m: number): Row[] => rows.map(([y, w, f, b]) => [y, w * m, f * m, b * m] as const);
const legOf = (g: Build): Solid => solid(scaled(LEG, g.limb).map(([y, w, f, b]) =>
  [y >= -0.43 ? (y / 0.43) * (y > 0 ? 0.43 : g.thigh) : -g.thigh + ((y + 0.43) / 0.41) * g.shin, w, f, b] as const));

// Crâne et visage, du menton (0) au sommet (1), en hauteurs de tête.
const SKULL: ReadonlyArray<Row> = [
  [0, 0.1, 0.33, -0.17], [0.05, 0.17, 0.4, -0.03], [0.14, 0.235, 0.41, 0.12], [0.26, 0.285, 0.4, 0.25], [0.4, 0.325, 0.395, 0.35],
  [0.52, 0.335, 0.4, 0.41], [0.66, 0.335, 0.395, 0.44], [0.8, 0.3, 0.34, 0.41], [0.91, 0.215, 0.235, 0.31], [0.97, 0.12, 0.13, 0.18], [1, 0.01, 0.01, 0.01],
];

interface Face { jaw: number; chin: number; brow: number; cheek: number; nose: readonly [width: number, length: number, bridge: number]; eye: number; wide: number }
const FACES: Record<RaceStyle, Face> = {
  human: { jaw: 1, chin: 1, brow: 1, cheek: 1, nose: [1, 1, 1], eye: 1, wide: 1 },
  elf: { jaw: 0.84, chin: 0.9, brow: 0.7, cheek: 1.5, nose: [0.78, 0.95, 1.1], eye: 1.12, wide: 0.95 },
  dwarf: { jaw: 1.14, chin: 1, brow: 1.5, cheek: 1.5, nose: [1.65, 1.05, 1.3], eye: 0.92, wide: 1.07 },
  orc: { jaw: 1.34, chin: 1.9, brow: 2.1, cheek: 1.5, nose: [1.6, 0.72, 0.7], eye: 0.9, wide: 1.03 },
};

/** Œil, en hauteurs de tête : hauteur, demi-largeur, demi-ouverture. */
const eyeOf = (d: CharacterDesign) => { const e = FACES[d.race].eye; return { y: 0.452, w: 0.072 * e * (d.feminine ? 1.1 : 1), h: 0.042 * e * (d.feminine ? 1.2 : 1) }; };

function skullOf(u: number, f: Face, feminine: boolean): Solid {
  const jaw = f.jaw * (feminine ? 0.86 : 1), brow = f.brow * (feminine ? 0.45 : 1);
  const bumps: Bump[] = ([
    [0.15, 0.455, 0.105, 0.06, -0.055], // orbites
    [0.13, 0.545, 0.16, 0.04, 0.03 * brow], // arcade
    [0.215, 0.36, 0.09, 0.07, 0.028 * f.cheek], // pommettes
    [0.23, 0.19, 0.07, 0.08, -0.022], // joues creusées
    [0, 0.19, 0.13, 0.08, 0.03], // lèvres
    [0, 0.1, 0.09, 0.028, -0.02], // creux du menton
    [0, 0.03, 0.09, 0.055, 0.035 * f.chin], // menton
  ] as Bump[]).map(([x, y, rx, ry, a]) => [x * u, y * u, rx * u, ry * u, a * u]);
  return solid(SKULL.map(([y, w, fr, b]) =>
    [y * u, w * u * f.wide * (jaw + (1 - jaw) * smoothstep(0.08, 0.42, y)), fr * u, b * u] as const), bumps, 0.86);
}

// Les couleurs de sommet sont lues en espace linéaire : sans cette conversion, peaux et étoffes sortent délavées.
const pigment = (hex: string): Color3 => { const c = hexToColor3(hex); return new Color3(c.r ** 1.65, c.g ** 1.65, c.b ** 1.65); };
/** Peinture d'une couleur telle qu'on la voit (`#rrggbb`). */
export const dyed = (hex: string, finish: Finish = 'cloth'): Paint => tone(pigment(hex), finish);
const mul = (c: Color3, k: number): Color3 => new Color3(Math.min(1, c.r * k), Math.min(1, c.g * k), Math.min(1, c.b * k));
const blend = (a: Color3, b: Color3, k: number): Color3 => Color3.Lerp(a, b, k);

// ---------------------------------------------------------------------------
// Corps, visage, coiffures
// ---------------------------------------------------------------------------
const OUT = v3(0, 0, -9); // centre lointain : une pièce de visage reste à plat contre la face avant

/** Poing serré sur un manche tenu le long de Z : paume, quatre doigts, pouce. */
function hand(r: CharacterRig, s: -1 | 1, p: Paint): void {
  const h = r.node(r.arms[s].elbow, 0, -0.25, 0, 0, 0, 0, 1.12 * Math.max(0.9, r.g.limb ** 0.6));
  r.at(loft([[0, 0.025, 0, 0.024, 0.027], [s * 0.004, -0.012, 0, 0.026, 0.036], [s * 0.01, -0.045, 0, 0.024, 0.043], [s * 0.008, -0.07, 0, 0.018, 0.038]], 8, 0.35), h, 0, 0, 0, p);
  for (let i = 0; i < 4; i++) {
    const z = 0.031 - i * 0.0205;
    r.tube(strand([v3(s * 0.02, -0.056, z), v3(s * 0.027, -0.095, z), v3(-s * 0.012, -0.112, z), v3(-s * 0.028, -0.076, z)], v3(0, -0.08, z), 0.0118, 0.013, 4, 0.6), h, p);
  }
  r.tube(strand([v3(-s * 0.004, -0.004, 0.03), v3(-s * 0.02, -0.035, 0.052), v3(-s * 0.02, -0.07, 0.056), v3(-s * 0.004, -0.095, 0.05)], v3(0, -0.05, 0), 0.0135, 0.013, 5, 0.6), h, p);
}

const footSize = (g: Build): number => Math.max(0.94, g.limb ** 0.6);

/** Botte : semelle, pied modelé, tige à revers. */
function boot(r: CharacterRig, s: -1 | 1, p: Paint, cuff: Paint, top = 0.5): void {
  const { g } = r, L = r.legs[s];
  const f = r.node(L.foot, 0, 0, 0, 0, 0, 0, footSize(g));
  r.at(loft([[0, -0.03, -0.088, 0.018, 0.022], [0, -0.03, -0.07, 0.037, 0.045], [0, -0.022, 0, 0.044, 0.058], [0, -0.038, 0.07, 0.052, 0.042], [0, -0.05, 0.125, 0.05, 0.03], [0, -0.058, 0.165, 0.026, 0.016]], 8, 0.35), f, 0, 0, 0, p);
  r.at(loft([[0, -0.077, -0.094, 0.032, 0.008], [0, -0.077, -0.04, 0.047, 0.01], [s * 0.004, -0.077, 0.1, 0.057, 0.01], [0, -0.075, 0.178, 0.02, 0.008]], 6, 0.5), f, 0, 0, 0, r.paint.leatherDark);
  const end = -g.thigh - g.shin, y1 = -g.thigh - g.shin * (1 - top);
  r.tube(shell(r.leg, end - 0.03, y1, 0.009, 9, Math.round(2 + top * 4)), L.leg, p, L.soft);
  r.tube(shell(r.leg, y1 - 0.045, (th) => y1 + 0.012 * Math.cos(th), 0.022, 9, 1, 0, 0.014), L.leg, cuff, L.soft);
}

/** Corps vêtu de base : cou, buste, manches, avant-bras, pantalon, bottes. `chest` nul : une cuirasse ou un corsage le cache. */
export function buildBody(r: CharacterRig, sleeves: Paint, chest: Paint | null, trousers: Paint, bootTop: number, gloves = r.paint.skin): void {
  const { g, paint: p, torso } = r;
  const n = 0.55 + 0.45 * g.limb, z = g.hunch;
  r.tube(loft([[0, 0.51, -0.02, 0.075 * n, 0.068 * n], [0, 0.57, -0.012, 0.058 * n, 0.058 * n], [0, 0.64, 0.004 + z, 0.054 * n, 0.056 * n], [0, 0.73, 0.004 + z, 0.05, 0.05]], 10), r.body, p.skin, chain([r.head, r.body], [0.61], 0.05));
  r.tube(shell(torso, -0.1, 0.07, -0.012, 16, 3).slice(1, -1), r.body, trousers, r.softBody); // rentré : jamais au travers d'une jupe
  if (chest) r.tube(shell(torso, 0.07, 0.61, 0, 16, 9), r.body, chest, r.softBody);
  for (const s of SIDES) {
    const A = r.arms[s], L = r.legs[s];
    const bare = sleeves === p.skin;
    r.tube(shell(r.arm, -0.55, bare ? 0.07 : -0.31, 0, 9, bare ? 12 : 5), A.arm, p.skin, A.soft);
    if (!bare) r.tube(shell(r.arm, -0.34, 0.07, 0.005, 9, 8), A.arm, sleeves, A.soft);
    hand(r, s, gloves);
    r.tube(shell(r.leg, -g.thigh - g.shin * (1.05 - bootTop), 0.05, 0, 9, 8), L.leg, trousers, L.soft);
    boot(r, s, p.leather, p.leatherDark, bootTop);
  }
}

export function belt(r: CharacterRig, p: Paint, buckle: Paint, y0 = 0.075, y1 = 0.13, puff = 0.018): void {
  r.tube(shell(r.torso, y0, y1, puff, 16, 1), r.body, p);
  const b = r.torso.front(0, (y0 + y1) / 2, puff);
  const h = (y1 - y0) * 0.62;
  r.at(loft([[0, -h, 0, h * 1.05, 0.008], [0, -h * 0.8, 0.006, h * 1.25, 0.012], [0, h * 0.8, 0.006, h * 1.25, 0.012], [0, h, 0, h * 1.05, 0.008]], 8, 0.6), r.body, 0, b.y, b.z, buckle);
  r.cut(box(h * 0.9, h * 0.9, 0.012), r.body, 0, b.y, b.z + 0.014, r.paint.leatherDark);
}

export function pouch(r: CharacterRig, theta: number, y: number, size = 1): void {
  const { paint: p } = r, at = r.torso.at(theta, y, 0.03);
  const n = r.node(r.hips, at.x, at.y, at.z, 0, theta, 0, size);
  r.at(loft([[0, -0.05, 0, 0.034, 0.02], [0, -0.042, 0, 0.042, 0.028], [0, 0.02, 0, 0.038, 0.024], [0, 0.034, 0, 0.03, 0.014]], 8, 0.5), n, 0, 0, 0, p.leather);
  r.at(loft([[0, -0.008, 0.024, 0.034, 0.008], [0, 0.03, 0.012, 0.042, 0.02], [0, 0.044, -0.006, 0.036, 0.014]], 8, 0.5), n, 0, 0, 0, p.leatherDark);
  r.cut(gem(0.009), n, 0, -0.004, 0.034, p.gold);
}

/** Visage sculpté : yeux (blanc, iris, pupille, éclat), paupières mobiles, sourcils, nez, lèvres, oreilles. */
function buildFace(r: CharacterRig): void {
  const { u, paint: p, skull, design } = r;
  const F = FACES[design.race], fem = Boolean(design.feminine);
  const H = r.head;
  r.tube(shell(skull, 0, u, 0, 24, 18, 0.45), H, p.skin);
  const at = (x: number, y: number, out = 0): Vector3 => { const q = skull.front(x * u, y * u); q.z += out * u; return q; };
  const { y: eyeY, w: ew, h: eh } = eyeOf(design);
  // Calotte bombée vers l'avant, sans fond.
  const dome = (w: number, h: number, d: number, tess = 8): Vector3[][] => [...loft([[0, 0, -0.02 * u, w * u, h * u], [0, 0, d * 0.55 * u, w * 0.8 * u, h * 0.8 * u], [0, 0, d * u, 0, 0]], tess).slice(1, 3), [v3(0, 0, d * u)]];
  for (const s of SIDES) {
    const e = at(s * 0.152, eyeY, -0.012), yaw = s * 0.2, tilt = s * (design.race === 'elf' || fem ? 0.16 : 0.06);
    const eye = r.node(H, e.x, e.y, e.z, 0, yaw, tilt);
    r.at(dome(ew, eh, 0.034), eye, 0, 0, 0, p.white);
    r.at(dome(eh * 0.98, eh * 0.98, 0.042), eye, -s * 0.004 * u, 0.002 * u, 0, p.iris);
    r.at(dome(eh * 0.48, eh * 0.52, 0.048, 6), eye, -s * 0.004 * u, 0.002 * u, 0, p.black);
    r.cut(gem(0.008 * u), eye, 0.012 * u, 0.018 * u, 0.044 * u, p.white);
    // Paupière : un voile de peau ancré au-dessus de l'œil, que l'os `lids` étire (clignement).
    r.at(dome(ew * 1.12, eh * 1.12, 0.05), r.lids, e.x, -eh * 1.02 * u, e.z, p.skinDark, 0, yaw, tilt);
    const arc = (w: number, y: number, out: number): Vector3[] => [-1, -0.55, 0, 0.55, 1].map((t) => v3(t * w * u, (y - t * t * eh * 0.95) * u, (out - t * t * 0.018) * u));
    r.tube(strand(arc(ew * 1.16, eh * 1.08, 0.036), OUT, (fem ? 0.015 : 0.01) * u, 0.01 * u, 4, 0.5), eye, p.black);
    // Sourcil
    const mean = design.race === 'orc' ? 0.05 : resolveArchetype(design) === 'warrior' ? 0.022 : fem ? -0.012 : 0;
    const bw = (fem ? 0.013 : 0.022) * u * Math.sqrt(F.brow);
    r.tube(strand([[0.055, 0.545 - mean], [0.12, 0.572 - mean * 0.3], [0.2, 0.585 + mean * 0.5], [0.275, 0.55 + mean * 0.4]].map(([x, y]) => at(s * x, y, 0.02)), OUT, bw, 0.02 * u, 5, 0.25), H, p.hair);
    // Oreille
    const o = skull.at(s * 1.62, 0.42 * u);
    if (design.race === 'elf') {
      const leaf = (w: number, h: number, out: number, p0: number): Vector3[][] => strand([[0, -0.036, 0.012], [0.02, -0.014, 0.004], [0.052, 0.022, -0.022], [0.092, 0.066, -0.062], [0.13, 0.112, -0.108]].slice(p0).map(([x, y, z]) => v3(s * x, y, z).addInPlace(o)), v3(o.x * 0.2, o.y + 0.02, o.z - 0.25 - out), w, h, 6, 0.05);
      r.tube(leaf(0.03, 0.011, 0, 0), H, p.skin);
      r.at(leaf(0.017, 0.008, 0, 1), H, s * 0.004, 0.003, 0.008, p.skinDark);
    } else if (design.race === 'orc') {
      r.tube(strand([v3(0, -0.035, 0.008), v3(s * 0.022, -0.005, 0), v3(s * 0.05, 0.025, -0.022), v3(s * 0.085, 0.045, -0.05)].map((q) => q.addInPlace(o)), v3(0, o.y, o.z + 0.3), 0.033, 0.012, 6, 0.05), H, p.skin);
      r.tube(hoop(v3(o.x + s * 0.03, o.y - 0.045, o.z), 0.02, 0.0045, 8, true), H, p.gold);
    } else {
      r.at(loft([[0, -0.036, 0.006, 0.007, 0.012], [0, -0.01, 0, 0.012, 0.022], [0, 0.022, -0.006, 0.013, 0.028], [0, 0.04, -0.008, 0.006, 0.014]], 8), H, o.x + s * 0.004, o.y, o.z, p.skin, 0, s * 0.45, s * -0.12);
      r.at(loft([[0, -0.014, 0, 0.006, 0.01], [0, 0.02, -0.004, 0.007, 0.016]], 6), H, o.x + s * 0.013, o.y, o.z + 0.004, p.skinDark, 0, s * 0.45, s * -0.12);
    }
  }
  // Nez : arête, bout, ailes.
  const [nw, nl, nb] = F.nose, fw = fem ? 0.8 : 1, base = 0.27 + (1 - nl) * 0.08;
  const N = (y: number, out: number, w: number, d: number): LoftRing => { const q = at(0, y); return [0, q.y, q.z + out * u, w * nw * fw * u, d * u]; };
  r.at(loft([N(0.53, -0.02, 0.02, 0.02), N(0.47, 0.012 * nb, 0.026, 0.028), N(base + 0.1, 0.04 * nb, 0.032, 0.036), N(base + 0.035, 0.07 * nl, 0.04, 0.042), N(base, 0.066 * nl, 0.042, 0.036), N(base - 0.022, 0.02, 0.026, 0.02)], 8), H, 0, 0, 0, p.skin);
  for (const s of SIDES) { const q = at(s * 0.036 * nw * fw, base + 0.008, 0.008); r.at(loft([[0, -0.018 * u, 0, 0.012 * u, 0.02 * u], [0, 0, 0, 0.022 * nw * u, 0.034 * u], [0, 0.026 * u, 0, 0.006 * u, 0.012 * u]], 6), H, q.x, q.y, q.z, p.skin); }
  // Bouche : ligne sombre entre deux lèvres.
  const mw = fem ? 0.082 : 0.098 * Math.sqrt(F.jaw), my = design.race === 'orc' ? 0.165 : 0.172;
  const lip = (w: number, y: number, bow: number, out: number): Vector3[] => [-1, -0.5, 0, 0.5, 1].map((t) => at(t * w, y + bow * (t * t - 0.4), out));
  r.tube(strand(lip(mw, my + 0.014, -0.02, 0.004), OUT, (fem ? 0.013 : 0.009) * u, 0.014 * u, 5, 0.4), H, p.lip);
  r.tube(strand(lip(mw * 0.72, my - 0.018, 0.012, 0.006), OUT, (fem ? 0.017 : 0.013) * u, 0.016 * u, 5, 0.4), H, p.lip);
  r.tube(strand(lip(mw * 1.04, my, -0.008, 0.008), OUT, 0.005 * u, 0.01 * u, 4, 0.5), H, p.black);
  if (design.race === 'orc') {
    for (const s of SIDES) {
      const q = at(s * 0.105, 0.13, 0.01);
      r.tube(strand([v3(0, -0.02, 0), v3(s * 0.006, 0.006, 0.014), v3(s * 0.014, 0.034, 0.016), v3(s * 0.016, 0.06, 0.004)].map((t) => t.addInPlace(q)), v3(0, q.y, 0), 0.0125, 0.0125, 6, 0.08), H, p.ivory);
    }
  }
}

/** Mèches couchées sur le crâne : chacune suit des points (angle, hauteur, épaisseur) en hauteurs de tête. */
export function locks(r: CharacterRig, paths: Array<Array<[theta: number, y: number, puff: number]>>, w: number, h: number, soft?: Soft): void {
  const { skull, u } = r, c = v3(0, 0.5 * u, 0);
  paths.forEach((path, i) => r.tube(strand(path.map(([a, y, o]) => skull.at(a, Math.min(y, 0.995) * u, o * u).addInPlaceFromFloats(0, Math.max(0, y - 0.995) * u, 0)), c, w * u, h * u, 5, 0.06), r.head, i % 3 ? r.paint.hair : r.paint.hairDark, soft));
}

const wrapAngle = (a: number): number => Math.abs(((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
/** Implantation des cheveux : front, tempe, patte, nuque. */
const hairline = (u: number, high = 0) => (theta: number): number => {
  const a = wrapAngle(theta);
  return u * (0.745 + high - 0.05 * smoothstep(0.15, 0.8, a) - 0.33 * smoothstep(0.85, 1.12, a) - 0.31 * smoothstep(1.6, 2.2, a));
};

/** Tresse à renflements, cerclée d'or. */
export function braid(r: CharacterRig, bone: Mount, pts: Vector3[], w: number, p: Paint, soft?: Soft): void {
  const n = pts.length - 1, fine: Vector3[] = [];
  for (let i = 0; i <= n * 3; i++) { const t = i / 3, a = Math.min(n - 1, Math.floor(t)); fine.push(Vector3.Lerp(pts[a], pts[a + 1], t - a)); }
  r.tube(strand(fine, v3(0, pts[0].y, -1), (t) => w * (0.82 + 0.3 * Math.abs(Math.sin(t * Math.PI * 4.5))), w * 0.85, 5, 0.35), bone, p, soft);
  const e = pts[n];
  r.tube(loft([[e.x, e.y + w * 0.9, e.z, w * 0.75, w * 0.7], [e.x, e.y + w * 1.5, e.z, w * 1.05, w], [e.x, e.y + w * 2.1, e.z, w * 0.75, w * 0.7]], 6), bone, r.paint.gold, soft);
}

/** Cheveux qui dépassent d'une coiffe : calotte basse jusqu'à `top`, mèches des tempes à la nuque, longues de `drop`. */
export function hairUnder(r: CharacterRig, drop = 0, top = 0.72): void {
  const { u, skull, head: H } = r, line = hairline(u);
  // Là où le front est dégagé, la calotte se replie sous la peau.
  r.tube(shell(skull, (t) => Math.min(line(t), top * u - 0.001), top * u, (t) => (line(t) < top * u ? 0.045 : -0.06) * u, 18, 3), H, r.paint.hair);
  const long = drop ? chain([H, r.body], [0.56], 0.1) : undefined;
  locks(r, SIDES.flatMap((s) => [1.05, 1.45, 1.85, 2.3, 2.75].map((a, i): Array<[number, number, number]> => {
    const j = 0.1 * (i % 2) * Math.min(1, drop * 2);
    return [[s * a, top, 0.05], [s * a, 0.45, 0.075], [s * (a - 0.05), 0.24 - drop * 0.15, 0.09], [s * (a - 0.12), 0.14 - drop * 0.48, 0.1 + 0.04 * (i % 2)], [s * (a - 0.2), 0.06 - drop * 0.9 + j, 0.16]];
  })), 0.1, 0.05, long);
}

/** Capuche portée en arrière du front, pointe dans la nuque : visage et oreilles dégagés. Rend le tour de l'ouverture. */
export function hood(r: CharacterRig, p: Paint, lining: Paint): Vector3[] {
  const { u } = r;
  const R: ReadonlyArray<readonly [z: number, cy: number, rx: number, ry: number, rake: number]> = [
    [0.02, 0.48, 0.4, 0.56, 0.2], [0.05, 0.48, 0.42, 0.6, 0.22], [0.04, 0.49, 0.46, 0.64, 0.22], [-0.1, 0.5, 0.49, 0.65, 0.16], [-0.28, 0.48, 0.47, 0.6, 0.1], [-0.46, 0.42, 0.38, 0.49, 0.04], [-0.64, 0.3, 0.22, 0.31, 0], [-0.8, 0.15, 0.06, 0.1, 0]];
  const rows = R.map(([z, cy, rx, ry, rake]) => Array.from({ length: 18 }, (_, i) => {
    const a = (i / 18) * Math.PI * 2, up = Math.cos(a);
    return v3(Math.sin(a) * rx * u, (cy + up * ry) * u, (z + rake * up * up * (up > 0 ? 1 : 0.7)) * u);
  }));
  r.tube([...rows, [v3(0, 0.11 * u, -0.83 * u)]], r.head, p, undefined, lining);
  return rows[1];
}

/** Calotte de cheveux épaisse de `puff` hauteurs de tête, du front (relevé de `high`) à la nuque. */
export const scalp = (r: CharacterRig, puff: number, p: Paint, high = 0): void => r.tube(shell(r.skull, hairline(r.u, high), 0.992 * r.u, puff * r.u, 18, 6), r.head, p);

/** Raie au milieu, mèches tirées vers les tempes. */
export function parted(r: CharacterRig): void {
  scalp(r, 0.05, r.paint.hair);
  locks(r, SIDES.flatMap((s) => [0.25, 0.6, 1.0, 1.5, 2.0, 2.5].map((a): Array<[number, number, number]> => [[s * a * 0.6, 0.985, 0.05], [s * a * 0.85, 0.9, 0.075], [s * a, 0.76, 0.08], [s * (a + 0.12), 0.6 - 0.12 * smoothstep(1, 2, a), 0.07]])), 0.12, 0.045);
}

export function buildHair(r: CharacterRig, style: HairStyle): void {
  const { u, paint: p, skull, head: H } = r;
  const fem = Boolean(r.design.feminine);
  const mir = <T>(f: (s: -1 | 1) => T[]): T[] => SIDES.flatMap(f);

  if (style === 'mohawk') {
    scalp(r, 0.022, tone(Color3.Lerp(p.skin.color, p.hair.color, 0.45), 'skin'), 0.03);
    // Crête : mèches épaisses qui se chevauchent, du front à la nuque.
    for (let i = 0; i < 9; i++) {
      const a = 0.95 + i * 0.36, dir = v3(0, Math.sin(a), Math.cos(a)), base = dir.multiplyByFloats(0, 0.4 * u, 0.36 * u).addInPlaceFromFloats(0, 0.55 * u, -0.02 * u);
      const len = (0.3 + 0.18 * Math.sin((i / 8) * Math.PI)) * u, tip = base.add(dir.scale(len)).addInPlaceFromFloats(0, 0.03 * u, -0.1 * u);
      r.tube(strand([base, Vector3.Lerp(base, tip, 0.5).addInPlaceFromFloats(0, 0.03 * u, 0.02 * u), tip], v3(9, 0, 0), 0.115 * u, 0.06 * u, 6, 0.05), H, i % 2 ? p.hair : p.hairDark);
    }
    return;
  }

  if (style === 'hood') {
    hood(r, p.cloth, p.clothDark);
    scalp(r, 0.03, p.hairDark);
    locks(r, [[[0.34, 0.9, 0.02], [0.3, 0.76, 0.05], [0.42, 0.62, 0.06], [0.62, 0.5, 0.05]], [[-0.1, 0.92, 0.02], [-0.25, 0.79, 0.055], [-0.55, 0.66, 0.06], [-0.78, 0.46, 0.05], [-0.8, 0.28, 0.05]], [[0.08, 0.92, 0.02], [0.02, 0.82, 0.06], [-0.18, 0.71, 0.06], [-0.4, 0.62, 0.05]], [[0.75, 0.7, 0.03], [0.86, 0.5, 0.05], [0.84, 0.3, 0.06], [0.8, 0.12, 0.06]]], 0.055, 0.035);
    return;
  }

  if (style === 'wizard') {
    // Chapeau : bord ondulé, calotte, cône plissé qui casse vers l'arrière.
    const y0 = 0.72 * u;
    const hat = r.node(H, 0, y0, -0.02 * u, -0.1);
    r.flat(grid(20, 3, (a, v) => { const t = -a * Math.PI * 2, d = (0.34 + 0.5 * v) * u; return v3(Math.sin(t) * d, (0.05 * Math.cos(2 * t) * v * v - 0.07 * v * v + 0.03 * Math.sin(3 * t + 1) * v) * u, Math.cos(t) * d * 1.04); }), hat, p.cloth, undefined, p.clothDark);
    r.tube(strand(Array.from({ length: 21 }, (_, i) => { const t = (i / 20) * Math.PI * 2, d = 0.84 * u; return v3(Math.sin(t) * d, (0.05 * Math.cos(2 * t) - 0.07 + 0.03 * Math.sin(3 * t + 1)) * u, Math.cos(t) * d * 1.04); }), v3(0, 5, 0), () => 0.02 * u, 0.016 * u, 4, 1), hat, p.accent);
    r.at(loft([[0, -0.04 * u, 0, 0.39 * u, 0.45 * u], [0, 0.1 * u, 0, 0.36 * u, 0.4 * u], [0, 0.26 * u, -0.01 * u, 0.29 * u, 0.31 * u], [0, 0.36 * u, -0.04 * u, 0.255 * u, 0.25 * u], [0, 0.42 * u, -0.05 * u, 0.225 * u, 0.225 * u], [0, 0.62 * u, -0.12 * u, 0.165 * u, 0.16 * u],
      [0, 0.7 * u, -0.17 * u, 0.15 * u, 0.135 * u], [0, 0.82 * u, -0.29 * u, 0.1 * u, 0.1 * u], [0, 0.84 * u, -0.45 * u, 0.06 * u, 0.06 * u], [0, 0.76 * u, -0.58 * u, 0.012 * u, 0.012 * u]], 12), hat, 0, 0, 0, p.cloth);
    r.at(loft([[0, 0.01 * u, 0, 0.38 * u, 0.43 * u], [0, 0.03 * u, 0, 0.4 * u, 0.455 * u], [0, 0.11 * u, 0, 0.375 * u, 0.42 * u], [0, 0.13 * u, 0, 0.35 * u, 0.39 * u]], 12), hat, 0, 0, 0, p.accent);
    r.at(loft([[0, -0.07 * u, 0, 0.06 * u, 0.02 * u], [0, 0, 0.012 * u, 0.085 * u, 0.03 * u], [0, 0.07 * u, 0, 0.06 * u, 0.02 * u]], 6), hat, 0, 0.07 * u, 0.435 * u, p.gold);
    hairUnder(r, 0.54);
    return;
  }

  if (style === 'braids') {
    parted(r);
    // Bandeau, deux tresses devant les épaules.
    r.tube(shell(skull, (t) => (0.69 - 0.06 * smoothstep(0.6, 2.2, wrapAngle(t))) * u, (t) => (0.755 - 0.06 * smoothstep(0.6, 2.2, wrapAngle(t))) * u, 0.1 * u, 18, 1), H, p.accent);
    const g0 = skull.front(0, 0.725 * u, 0.1 * u);
    r.cut(gem(0.042 * u), H, 0, g0.y, g0.z, p.gold);
    const drop = chain([H, r.body], [0.52], 0.1);
    for (const s of SIDES) {
      const a = skull.at(s * 1.75, 0.32 * u, 0.05 * u);
      braid(r, H, [a, v3(s * 0.42 * u, 0.02 * u, 0.02 * u), v3(s * 0.46 * u, -0.28 * u, 0.2 * u), v3(s * 0.42 * u, -0.62 * u, 0.31 * u)], 0.062 * u, p.hair, drop);
    }
    return;
  }

  // 'hero' : mèches rejetées en arrière depuis le front, tempes balayées, épis sur la nuque.
  scalp(r, 0.04, p.hairDark);
  const c = v3(0, 0.5 * u, 0);
  [-0.27, -0.18, -0.09, 0, 0.09, 0.18, 0.27].forEach((x, i) => {
    const dip = 1.5 * x * x, j = (i % 2) * 0.03, root = skull.front(x * u, 0.735 * u, 0.02 * u);
    r.tube(strand([root, v3(x * 1.1 * u, (0.97 + j - dip) * u, 0.34 * u), v3(x * 1.2 * u, (1.13 + j - dip) * u, 0.08 * u), v3(x * 1.22 * u, (1.08 - dip) * u, -0.24 * u), v3(x * 1.2 * u, (0.8 - dip) * u, -0.49 * u), v3(x * 1.1 * u, (0.55 + j) * u, -0.58 * u)], c, 0.085 * u, 0.06 * u, 5, 0.08), H, i % 2 ? p.hair : p.hairDark);
  });
  const fall = fem ? 0.42 : 0, drop = fem ? chain([H, r.body], [0.54], 0.1) : undefined;
  locks(r, mir((s) => [0, 0.14, 0.28].map((d): Array<[number, number, number]> => [[s * (0.92 + d * 0.5), 0.8 - d, 0.03], [s * (1.3 + d * 0.6), 0.72 - d * 1.1, 0.085], [s * 1.85, 0.6 - d * 1.2, 0.1], [s * 2.3, 0.44 - d * 1.1 - fall * 0.6, 0.11], [s * 2.6, 0.26 - d - fall, 0.17]])), 0.1, 0.045, drop);
  locks(r, [-0.5, -0.17, 0.17, 0.5].map((d): Array<[number, number, number]> => [[Math.PI + d, 0.8, 0.05], [Math.PI + d, 0.5, 0.1], [Math.PI + d * 0.95, 0.26 - fall * 0.6, 0.11], [Math.PI + d * 0.9, 0.04 - fall, 0.18]]), 0.11, 0.05, drop);
}

/** Barbe : moustaches tombantes, rangs de mèches sous la mâchoire, tresses cerclées d'or. */
export function buildBeard(r: CharacterRig, p: Paint, dark: Paint, length = 1, braids = true): void {
  const { u, skull, head: H } = r;
  const soft = chain([H, r.body], [0.5], 0.09);
  const at = (x: number, y: number, out: number): Vector3 => { const q = skull.front(x * u, y * u); q.z += out * u; return q; };
  const c = v3(0, 0.1 * u, -0.2 * u);
  r.tube(shell(skull, 0.0, (t) => u * (0.12 + 0.3 * smoothstep(0.55, 1.1, wrapAngle(t)) - 0.42 * smoothstep(1.5, 1.8, wrapAngle(t))), 0.045 * u, 18, 2), H, dark);
  for (const [i, x] of [-0.25, -0.17, -0.085, 0, 0.085, 0.17, 0.25].entries()) {
    const drop = (0.62 - Math.abs(x) * 1.5) * length;
    r.tube(strand([at(x * 1.05, 0.16, 0.0), at(x, 0.03, 0.09), v3(x * 0.95 * u, -0.16 * u, 0.42 * u - Math.abs(x) * 0.3 * u), v3(x * 0.8 * u, (0.02 - drop * 0.8) * u, 0.41 * u - Math.abs(x) * 0.3 * u), v3(x * 0.66 * u, (0.02 - drop) * u, 0.36 * u)], c, 0.085 * u, 0.06 * u, 5, 0.06), H, i % 2 ? p : dark, soft);
  }
  if (braids) for (const s of SIDES) braid(r, H, [at(s * 0.13, 0.1, 0.06), v3(s * 0.17 * u, -0.2 * u, 0.5 * u), v3(s * 0.15 * u, -0.5 * u * length, 0.49 * u), v3(s * 0.12 * u, -0.78 * u * length, 0.44 * u)], 0.055 * u, p, soft);
  for (const s of SIDES) r.tube(strand([at(s * 0.01, 0.235, 0.03), at(s * 0.1, 0.225, 0.05), at(s * 0.2, 0.13, 0.055), v3(s * 0.27 * u, -0.04 * u, 0.36 * u)], c, 0.045 * u, 0.045 * u, 5, 0.08), H, p, soft);
}

// ---------------------------------------------------------------------------
// Tenues et armes
// ---------------------------------------------------------------------------
/**
 * Jupe, robe ou pan d'étoffe : part de la ceinture et s'évase jusqu'à `y1`, plis creusés vers l'ourlet. Plusieurs
 * couches de mêmes `y1`, `flare` et `folds` partagent leurs sommets : décalées par `out`, elles ne se traversent jamais.
 * `cut` relève l'ourlet d'une couche, `arc` n'en garde qu'une portion d'angle (tabard, tassette).
 */
export function skirt(r: CharacterRig, p: Paint, y1: number, o: { flare?: number; folds?: number; arc?: readonly [number, number]; out?: number; cut?: number; hem?: Paint; lining?: Paint } = {}): void {
  const { g } = r, { flare = 0.06, folds = 8, out = 0.012, cut = y1 } = o, top = 0.1;
  // Le haut suit le buste (un ventre soulève le tablier), le bas dégage les cuisses.
  const waist = (y: number): Row => [y, r.torso.at(Math.PI / 2, y).x, r.torso.at(0, y).z, -r.torso.at(Math.PI, y).z];
  const [, w, front, back] = waist(0.03);
  const hip = Math.max(w + 0.004, 0.09 * Math.max(g.hip, g.limb) + 0.086 * g.limb), f = Math.max(front, 0.118 * g.depth, 0.116 * g.limb), b = Math.max(back, 0.126 * g.depth, 0.12 * g.limb);
  const s = solid([[y1, hip + flare, f + flare * 0.9, b + flare], [y1 * 0.5, hip + flare * 0.45, f + flare * 0.42, b + flare * 0.45], [-0.06, hip, f, b], [0.03, w, front, back], waist(top)]);
  const turn = Math.round(folds * 2.5), step = (Math.PI * 2) / turn;
  const [c0, c1] = o.arc ? [Math.round(o.arc[0] / step), Math.round(o.arc[1] / step)] : [0, turn];
  const rows = [cut];
  for (let y = top - 0.12 * Math.floor((top - cut - 0.03) / 0.12); y < top + 1e-6; y += 0.12) rows.push(y);
  const cloth = (ys: number[], extra: number): Vector3[][] => ys.map((y) => Array.from({ length: c1 - c0 + 1 }, (_, i) => {
    const th = (c0 + i) * step, low = 1 - (y - y1) / (top - y1);
    return s.at(th, y, out + extra + low ** 1.3 * 0.09 * Math.min(0.24, flare + 0.05) * Math.cos(folds * th));
  }));
  r.flat(cloth(rows, 0), r.hips, p, r.softSkirt, o.lining);
  if (o.hem) r.flat(cloth([cut, cut + 0.032], 0.005), r.hips, o.hem, r.softSkirt, o.hem);
}

/** Épaulière : dôme bordé et lames qui descendent sur le bras. */
const DOME = solid([[-0.42, 1, 1, 1], [-0.1, 1.05, 1.02, 1.02], [0.25, 0.94, 0.92, 0.92], [0.55, 0.7, 0.7, 0.7], [0.78, 0.36, 0.36, 0.36], [0.85, 0.01, 0.01, 0.01]]);
export function pauldron(r: CharacterRig, s: -1 | 1, R: number, main: Paint, trim: Paint, lames = 2, tilt = 0.42, flat = 0.92, crest = 0): Mount {
  const n = r.node(r.arms[s].pad, s * R * 0.2, R * 0.16, 0, 0, 0, -s * tilt, v3(R, R * flat, R * 1.06));
  // Bords rentrés cachés sous la lame du dessus : non construits.
  for (let i = lames; i >= 1; i--) r.tube(shell(DOME, -0.42 - i * 0.27, -0.42 - i * 0.27 + 0.42, 0.02 - i * 0.09, 12, 1, 0, 0.09).slice(0, -1), n, i % 2 ? main : trim);
  r.tube(shell(DOME, -0.42, 0.85, 0.02, 12, 4, 0, 0.09).slice(0, -1), n, main);
  r.tube(shell(DOME, -0.47, -0.25, 0.1, 12, 0, 0, 0.12), n, trim);
  if (crest) r.tube(strand([-1.1, -0.7, -0.35, 0, 0.35, 0.7, 1.1].map((a) => v3(s * 0.12, 0.94 * Math.cos(a), 1.1 * Math.sin(a))), v3(0, 0, 0), 0.075, crest, 5, 0.5), n, trim);
  return n;
}

export const rivets = (r: CharacterRig, bone: Mount, pts: Vector3[], d: number, p: Paint): void => { for (const q of pts) r.cut(gem(d * 0.62), bone, q.x, q.y, q.z, p); };

/** Brassard ou canon d'avant-bras, évasé vers le coude. */
export function bracer(r: CharacterRig, s: -1 | 1, p: Paint, trim: Paint, y0 = -0.51, y1 = -0.35, puff = 0.012): void {
  const A = r.arms[s];
  r.tube(shell(r.arm, y0, y1, (_t, v) => puff + 0.012 * v * v, 10, 2).slice(1, -1), A.arm, p, A.soft);
  r.tube(bead(r.arm, y1, puff + 0.02, 10, 0.016), A.arm, trim, A.soft);
  r.tube(bead(r.arm, y0, puff + 0.002, 10, 0.012), A.arm, trim, A.soft);
}

/** Jambière et genouillère de plates. */
function greave(r: CharacterRig, s: -1 | 1, p: Paint, trim: Paint): void {
  const { g } = r, L = r.legs[s], kn = -g.thigh, end = kn - g.shin;
  r.tube(shell(r.leg, end + 0.03, (t) => kn - 0.05 + 0.03 * Math.cos(t), 0.016, 10, 3).slice(0, -1), L.leg, p, L.soft);
  r.tube(bead(r.leg, (t) => kn - 0.056 + 0.03 * Math.cos(t), 0.018, 10, 0.013), L.leg, trim, L.soft);
  const m = g.limb;
  r.at(loft([[0, -0.062 * m, -0.004, 0.012, 0.01], [0, -0.034 * m, 0.012, 0.046 * m, 0.022], [0, 0.004, 0.026, 0.058 * m, 0.032], [0, 0.036 * m, 0.012, 0.046 * m, 0.022], [0, 0.06 * m, -0.006, 0.014, 0.01]], 8, 0.2), L.knee, 0, 0.004, 0.042 * m, p);
}

/** Bandoulière : boucle ajustée au buste, de l'épaule `s` à la hanche opposée. */
export function sash(r: CharacterRig, s: -1 | 1, p: Paint, w = 0.026, puff = 0.03, y0 = 0.3, dy = 0.2): void {
  const pts = Array.from({ length: 17 }, (_, i) => { const a = (i / 16) * Math.PI * 2; return r.torso.at(a, y0 + s * dy * Math.sin(a), puff); });
  r.tube(strand(pts, v3(0, y0, 0), () => w, 0.008, 4, 1), r.body, p, r.softBody);
}

/** Cape : pans plissés qui enveloppent les épaules, doublure, ourlet. */
export function cape(r: CharacterRig, p: Paint, lining: Paint, hem: Paint | null, y1: number, flare = 0.1, rag = 0): void {
  const { g } = r, w0 = 0.86 * g.shoulder, w1 = g.shoulder * 1.12 + 0.05, back = 0.17 * g.depth;
  const at = (a: number, v: number, out: number): Vector3 => {
    const t = Math.min(1, v * 6), y = 0.555 + (y1 - 0.555) * v;
    const wrap = a * a * (0.1 + 0.05 * (1 - t)) * (1 - 0.72 * v);
    return v3(a * (w0 + (w1 - w0) * v ** 0.7), y - a * a * 0.05 * (1 - t) - (rag ? rag * smoothstep(0.8, 1, v) * Math.abs(Math.sin(a * 7.3 + 1)) : 0),
      -back * (0.6 + 0.4 * t) - 0.03 * Math.sin(Math.min(1, v * 1.4) * Math.PI) - flare * v + wrap - out + (0.006 + 0.028 * v) * Math.cos(a * 8.6));
  };
  const soft = chain([r.body, r.capePivot, r.capeTail], [0.5, 0.06], 0.16);
  const on: Mount = { bone: r.capePivot.bone, m: r.body.m }; // dessinée dans le repère du buste
  r.flat(grid(14, 8, (u, v) => at(2 * u - 1, v, 0.004)), on, p, soft);
  r.flat(grid(8, 6, (u, v) => at(1 - 2 * u, v, -0.006)), on, lining, soft);
  if (hem) r.flat(grid(14, 1, (u, v) => at(2 * u - 1, 0.945 + 0.055 * v, 0.009)), on, hem, soft);
}

/** Lame à arête : quatre facettes planes de la garde à la pointe ; `pts` = [hauteur, demi-largeur]. */
export function blade(r: CharacterRig, bone: Mount, pts: ReadonlyArray<readonly [y: number, w: number]>, th: number, p: Paint): void {
  for (const sx of SIDES) for (const sz of SIDES) {
    const ridge = pts.map(([y, w]) => v3(0, y, sz * th * Math.min(1, w * 40)));
    const edge = pts.map(([y, w]) => v3(sx * w, y, 0));
    r.flat(sx * sz > 0 ? [ridge, edge] : [edge, ridge], bone, p);
  }
}

/** Motif en losange ou en écu plaqué sur la poitrine ; `pts` = [hauteur, demi-largeur] de bas en haut. */
export const emblem = (r: CharacterRig, pts: ReadonlyArray<readonly [y: number, w: number]>, puff: number, p: Paint): void =>
  r.flat(pts.map(([y, w]) => [-1, 0, 1].map((x) => r.torso.front(x * w, y, x ? puff : puff + 0.006))), r.body, p, r.softBody);

function sword(r: CharacterRig): void {
  const { paint: p, weaponPivot: W } = r;
  r.at(loft([[0, -0.09, 0, 0.013, 0.013], [0, -0.04, 0, 0.016, 0.016], [0, 0.02, 0, 0.014, 0.014], [0, 0.08, 0, 0.016, 0.016]], 7), W, 0, 0, 0, p.leather);
  for (const y of [-0.05, 0.01]) r.at(cyl(0.008, 0.038, 0.038, 6), W, 0, y, 0, p.gold);
  r.at(loft([[0, -0.14, 0, 0.008, 0.008], [0, -0.128, 0, 0.022, 0.018], [0, -0.105, 0, 0.026, 0.021], [0, -0.088, 0, 0.012, 0.012]], 8), W, 0, 0, 0, p.gold);
  r.tube(strand([v3(-0.15, 0.125, 0), v3(-0.08, 0.088, 0), v3(0, 0.082, 0), v3(0.08, 0.088, 0), v3(0.15, 0.125, 0)], v3(0, 9, 0), () => 0.022, 0.018, 5, 0.8), W, p.gold);
  r.cut(gem(0.025), W, 0, 0.09, 0.006, p.cloth);
  blade(r, W, [[0.09, 0.05], [0.17, 0.044], [0.4, 0.044], [0.74, 0.04], [0.86, 0.031], [0.98, 0]], 0.014, p.steelLight);
  r.cut(box(0.015, 0.5, 0.031), W, 0, 0.38, 0, p.steelDark);
}

/** Écu galbé : champ aux couleurs, croix, orle et umbo. */
function shield(r: CharacterRig): void {
  const { paint: p } = r;
  const n = r.node(r.offhandPivot, -0.05, 0.09, 0.04, 0, -Math.PI / 2 + 0.45, 0);
  const hw = (v: number): number => 0.2 * (1 - v ** 2.6) ** 0.72 + 0.004;
  const at = (a: number, v: number, out: number, m = 1): Vector3 => v3(a * hw(v) * m, 0.27 + 0.035 * (1 - a * a) * (1 - v) - v * 0.64, 0.06 * (1 - a * a * 0.9) * (1 - 0.35 * v) + out);
  r.flat(grid(6, 7, (u, v) => at(1 - 2 * u, v, 0)), n, p.cloth, undefined, p.leatherDark);
  r.flat(grid(1, 7, (u, v) => at((1 - 2 * u) * 0.17, v * 0.96 + 0.01, 0.01)), n, p.steelLight);
  r.flat(grid(6, 1, (u, v) => at((1 - 2 * u) * 0.94, 0.3 + (v - 0.5) * 0.11, 0.01)), n, p.steelLight);
  const rim: Vector3[] = [...Array.from({ length: 9 }, (_, i) => at(1, i / 8, 0.004)), ...Array.from({ length: 8 }, (_, i) => at(-1, 1 - (i + 1) / 8, 0.004)), ...[-0.5, 0, 0.5, 1].map((a) => at(a, 0, 0.004))];
  r.tube(strand(rim, v3(0, 0, -1), () => 0.016, 0.015, 4, 1), n, p.gold);
  r.at(loft([[0, 0, 0, 0.055, 0.055], [0, 0, 0.02, 0.05, 0.05], [0, 0, 0.042, 0.028, 0.028], [0, 0, 0.05, 0.006, 0.006]], 10), n, 0, 0.09, 0.055, p.gold);
}

function wearWarrior(r: CharacterRig): void {
  const { paint: p, torso, body } = r;
  buildBody(r, p.clothDark, null, p.accentDark, 0.35);
  const layer = { flare: 0.075, folds: 8 };
  skirt(r, p.steelDark, -0.44, { ...layer, cut: -0.16 });
  for (const s of SIDES) skirt(r, p.steel, -0.44, { ...layer, cut: -0.24, arc: [s * 1.35 - 0.8, s * 1.35 + 0.8], out: 0.03, hem: p.gold });
  skirt(r, p.cloth, -0.44, { ...layer, arc: [-0.6, 0.6], out: 0.045, hem: p.gold, lining: p.clothDark });
  // Cuirasse bombée, ourlets d'or, gorgerin.
  const lo = (t: number): number => 0.115 - 0.03 * Math.max(0, Math.cos(t)) ** 3, hi = (t: number): number => 0.505 + 0.02 * Math.cos(2 * t) - 0.03 * Math.max(0, Math.cos(t)) ** 4;
  r.tube(shell(torso, lo, hi, 0.024, 18, 6), body, p.steel, r.softBody);
  r.tube(bead(torso, lo, 0.026, 18), body, p.gold, r.softBody);
  r.tube(bead(torso, (t) => hi(t) - 0.004, 0.024, 18), body, p.gold);
  r.tube(shell(solid([[0.5, 0.125, 0.085, 0.1], [0.55, 0.095, 0.075, 0.09], [0.62, 0.088, 0.078, 0.088]]), 0.5, 0.615, 0.004, 14, 2), body, p.steel);
  r.tube(shell(solid([[0.6, 0.09, 0.08, 0.09], [0.63, 0.09, 0.08, 0.09]]), 0.6, 0.626, 0.01, 14, 0, 0, 0.012), body, p.gold);
  for (const [y, h] of [[0.375, 0.05], [0.285, 0.034]]) emblem(r, [[y - h * 1.3, 0], [y, h * 0.75], [y + h, 0]], 0.03, p.gold);
  belt(r, p.leather, p.gold);
  pouch(r, -1.9, 0.0);
  for (const s of SIDES) {
    pauldron(r, s, 0.132 * r.g.limb ** 0.5, p.steel, p.gold, 2, 0.42, 0.92, 0.2);
    bracer(r, s, p.steel, p.gold);
    greave(r, s, p.steel, p.gold);
  }
  cape(r, p.cloth, p.clothDark, p.gold, -0.62);
  sword(r);
  shield(r);
}

/** Volume d'une pèlerine : couvre les épaules, des bras (0,36) au cou (0,62). */
export const mantle = (g: Build): Solid => solid([[0.36, g.shoulder * 1.34, 0.15 * g.depth, 0.17 * g.depth], [0.455, g.shoulder * 1.21, 0.138 * g.depth, 0.165 * g.depth], [0.525, g.shoulder * 0.88, 0.105 * g.depth, 0.135 * g.depth], [0.575, 0.12, 0.088, 0.102], [0.62, 0.102, 0.083, 0.098]]);

/** Carquois et flèches empennées, en travers du dos. */
export function quiver(r: CharacterRig): void {
  const { paint: p } = r, q = r.node(r.body, 0.03, 0.3, -0.24 * r.g.depth, 0.1, 0, 0.5);
  r.at(loft([[0, -0.26, 0, 0.035, 0.03], [0, -0.24, 0, 0.044, 0.038], [0, 0.18, 0, 0.056, 0.048], [0, 0.2, 0, 0.05, 0.042]], 9), q, 0, 0, 0, p.leather);
  for (const y of [-0.18, 0.15]) r.at(loft([[0, y - 0.016, 0, 0.056, 0.049], [0, y, 0, 0.063, 0.055], [0, y + 0.016, 0, 0.056, 0.049]], 9), q, 0, 0, 0, p.leatherDark);
  for (const [x, z, h] of [[-0.02, 0.012, 0.31], [0.02, 0.01, 0.28], [0, -0.016, 0.33], [0.028, -0.014, 0.25]]) {
    r.at(cyl(0.2, 0.008, 0.008, 3), q, x, h - 0.1, z, p.ivory);
    for (const a of [0, 1.57]) r.cut(box(0.034, 0.075, 0.004), q, x, h - 0.02, z, a ? p.clothLight : p.ivory, 0, a, 0);
  }
}

function wearRanger(r: CharacterRig): void {
  const { paint: p, torso, body, g } = r;
  buildBody(r, p.cloth, null, p.accentDark, 0.95);
  skirt(r, p.cloth, -0.3, { flare: 0.075, folds: 7, hem: p.clothLight, lining: p.clothDark });
  // Pourpoint de cuir lacé
  const hi = (t: number): number => 0.5 - 0.1 * Math.max(0, Math.cos(t)) ** 6;
  r.tube(shell(torso, 0.09, hi, 0.014, 18, 6), body, p.leather, r.softBody);
  r.tube(bead(torso, hi, 0.014, 18, 0.011), body, p.leatherDark);
  for (let i = 0; i < 4; i++) { const q = torso.front(0, 0.2 + i * 0.05, 0.018); r.cut(box(0.056, 0.008, 0.008), body, 0, q.y, q.z, p.ivory, 0, 0, i % 2 ? 0.5 : -0.5); }
  belt(r, p.leatherDark, p.gold);
  pouch(r, -1.25, 0.0); pouch(r, 1.9, 0.0, 0.85);
  sash(r, -1, p.leatherDark);
  // Mantelet de capuche dentelé
  const cowl = mantle(g);
  r.tube(shell(cowl, (t) => 0.4 + 0.035 * Math.cos(t * 9), 0.62, 0.006, 27, 5), body, p.cloth);
  r.at(loft([[0, -0.03, 0, 0.01, 0.006], [0, 0, 0.012, 0.024, 0.012], [0, 0.03, 0, 0.01, 0.006]], 6), body, 0, 0.53, cowl.front(0, 0.53, 0.01).z, p.gold);
  for (const s of SIDES) bracer(r, s, p.leather, p.leatherDark, -0.52, -0.33);
  pauldron(r, 1, 0.1 * g.limb ** 0.5, p.leather, p.leatherDark, 2, 0.5);
  quiver(r);
  cape(r, p.clothDark, p.leatherDark, null, -0.5);
  bow(r);
}

/** Arc recourbé en main gauche, flèche en main droite. */
export function bow(r: CharacterRig): void {
  const { paint: p, offhandPivot: O, weaponPivot: W } = r;
  for (const s of SIDES) {
    r.tube(strand([v3(0, s * 0.05, 0.004), v3(0, s * 0.16, 0.03), v3(0, s * 0.32, 0.012), v3(0, s * 0.46, -0.06), v3(0, s * 0.54, -0.1), v3(0, s * 0.6, -0.085)], v3(0, 0, -9), (t) => 0.022 - 0.008 * t, 0.013, 6, 0.4), O, p.gold);
    r.at(cyl(0.03, 0.046, 0.046, 6), O, 0, s * 0.2, 0.03, p.leatherDark);
    r.at(cyl(0.56, 0.005, 0.005, 3), O, 0, s * 0.275, -0.1, p.ivory);
  }
  r.at(loft([[0, -0.075, 0.002, 0.018, 0.018], [0, 0, -0.002, 0.021, 0.02], [0, 0.075, 0.002, 0.018, 0.018]], 7), O, 0, 0, 0, p.leatherDark);
  r.at(cyl(0.62, 0.009, 0.009, 4), W, 0, 0.24, 0, p.ivory);
  blade(r, r.node(W, 0, 0.55, 0), [[0, 0.004], [0.012, 0.02], [0.075, 0]], 0.006, p.steelLight);
  for (const a of [0, 1.57]) r.cut(box(0.036, 0.09, 0.004), W, 0, -0.04, 0, a ? p.clothLight : p.ivory, 0, a, 0);
}

function wearBrawler(r: CharacterRig): void {
  const { paint: p, torso, body, g } = r;
  buildBody(r, p.cloth, null, p.accentDark, 0.35);
  const layer = { flare: 0.075, folds: 8 };
  skirt(r, p.steelDark, -0.3, { ...layer, cut: -0.21 });
  skirt(r, p.cloth, -0.3, { ...layer, arc: [-0.6, 0.6], out: 0.036, hem: p.gold, lining: p.clothDark });
  // Plastron rond à cerclages, rune d'or au centre
  const hi = (t: number): number => 0.5 + 0.02 * Math.cos(2 * t);
  r.tube(shell(torso, 0.47, 0.61, 0, 16, 2), body, p.cloth);
  r.tube(shell(torso, 0.12, hi, 0.026, 16, 6), body, p.steel, r.softBody);
  for (const y of [0.163, 0.313]) r.tube(bead(torso, y, 0.028, 16, 0.016), body, p.gold, r.softBody);
  r.tube(bead(torso, (t) => hi(t) - 0.01, 0.028, 16, 0.016), body, p.gold);
  rivets(r, body, Array.from({ length: 7 }, (_, i) => torso.at(-1.17 + i * 0.39, 0.313, 0.042)), 0.018, p.steelLight);
  belt(r, p.leatherDark, p.gold, 0.055, 0.14, 0.028);
  const b = torso.front(0, 0.098, 0.05);
  r.at(loft([[0, 0, 0, 0.07, 0.062], [0, 0, 0.014, 0.062, 0.055], [0, 0, 0.016, 0.044, 0.038], [0, 0, 0.022, 0.03, 0.026]], 8), body, 0, b.y, b.z - 0.006, p.gold);
  pouch(r, -1.5, 0.0);
  for (const s of SIDES) {
    const n = pauldron(r, s, 0.128 * g.limb ** 0.5, p.steel, p.gold, 1, 0.36, 1);
    rivets(r, n, [-1, -0.33, 0.33, 1].map((a) => DOME.at(s * 1.57 + a, -0.05, 0.03)), 0.13, p.gold);
    bracer(r, s, p.steel, p.gold, -0.52, -0.33, 0.016);
    greave(r, s, p.steel, p.gold);
    // Bout de botte ferré
    const f = r.node(r.legs[s].foot, 0, 0, 0, 0, 0, 0, footSize(g));
    r.at(loft([[0, -0.036, 0.07, 0.054, 0.046], [0, -0.047, 0.125, 0.053, 0.034], [0, -0.056, 0.17, 0.028, 0.019]], 9, 0.35), f, 0, 0, 0, p.steel);
  }
  cape(r, p.cloth, p.clothDark, p.gold, -0.42);
  hammer(r);
  // Rondache de poing
  const o = r.node(r.offhandPivot, -0.06, 0.08, 0.02, 0, -Math.PI / 2 + 0.3, 0);
  r.at(loft([[0, 0, -0.008, 0.17, 0.17], [0, 0, 0.018, 0.17, 0.17], [0, 0, 0.03, 0.11, 0.11], [0, 0, 0.034, 0.02, 0.02]], 14), o, 0, 0, 0, p.cloth);
  r.tube(hoop(v3(0, 0, 0.008), 0.175, 0.016, 16, true), o, p.steelLight);
  r.at(loft([[0, 0, 0, 0.06, 0.06], [0, 0, 0.03, 0.052, 0.052], [0, 0, 0.055, 0.01, 0.01]], 10), o, 0, 0, 0.024, p.gold);
  rivets(r, o, Array.from({ length: 6 }, (_, i) => v3(Math.sin(i * 1.047) * 0.125, Math.cos(i * 1.047) * 0.125, 0.03)), 0.02, p.steelLight);
}

/** Marteau de guerre à runes lumineuses. */
function hammer(r: CharacterRig): void {
  const { paint: p, weaponPivot: W } = r;
  r.at(loft([[0, -0.2, 0, 0.018, 0.018], [0, 0.1, 0, 0.021, 0.021], [0, 0.62, 0, 0.019, 0.019]], 7), W, 0, 0, 0, p.leather);
  for (const y of [-0.11, 0.16, 0.5]) r.at(cyl(0.022, 0.052, 0.052, 7), W, 0, y, 0, p.gold);
  r.at(loft([[0, -0.245, 0, 0.012, 0.012], [0, -0.225, 0, 0.03, 0.03], [0, -0.2, 0, 0.03, 0.03], [0, -0.185, 0, 0.014, 0.014]], 7), W, 0, 0, 0, p.gold);
  const h = r.node(W, 0, 0.66, 0);
  r.at(loft([[0, 0, -0.2, 0.07, 0.075], [0, 0, -0.18, 0.09, 0.095], [0, 0, -0.09, 0.092, 0.097], [0, 0, -0.07, 0.068, 0.073], [0, 0, 0.07, 0.068, 0.073], [0, 0, 0.09, 0.092, 0.097], [0, 0, 0.18, 0.09, 0.095], [0, 0, 0.2, 0.07, 0.075]], 12, 0.75), h, 0, 0, 0, p.steel);
  for (const z of [-0.082, 0.082]) r.at(loft([[0, 0, z - 0.014, 0.088, 0.093], [0, 0, z, 0.103, 0.108], [0, 0, z + 0.014, 0.088, 0.093]], 12, 0.75).slice(1, -1), h, 0, 0, 0, p.gold);
  r.at(loft([[0, 0.06, 0, 0.03, 0.03], [0, 0.1, 0, 0.034, 0.034], [0, 0.14, 0, 0.004, 0.004]], 6), h, 0, 0, 0, p.gold);
  const rune = tone('#ffb347', 'glow');
  for (const s of SIDES) for (const [y, z, l, a] of [[0, 0.135, 0.09, 0], [0.018, 0.135, 0.045, 0.9], [0, -0.135, 0.09, 0], [-0.018, -0.135, 0.045, -0.9]]) r.cut(box(0.006, l, 0.011), h, s * 0.0905, y, z, rune, a);
}

function wearBrute(r: CharacterRig): void {
  const { paint: p, torso, body, g } = r;
  buildBody(r, p.skin, p.skin, p.leatherDark, 0.5);
  const layer = { flare: 0.09, folds: 8 };
  skirt(r, p.leather, -0.42, { ...layer, cut: -0.23, out: 0.026, hem: p.fur, lining: p.leatherDark });
  skirt(r, p.cloth, -0.42, { ...layer, arc: [-0.6, 0.6], out: 0.042, hem: p.clothDark, lining: p.clothDark });
  belt(r, p.leatherDark, p.ivory, 0.055, 0.14, 0.05);
  // Harnais croisé, anneau de fer
  sash(r, 1, p.leather, 0.03); sash(r, -1, p.leather, 0.03);
  const c = torso.front(0, 0.3, 0.036);
  r.tube(hoop(v3(0, c.y, c.z), 0.042, 0.009, 12, true), body, p.steel);
  // Col de fourrure
  furCollar(r, p.fur, p.furDark);
  for (const s of SIDES) {
    const A = r.arms[s];
    r.tube(shell(r.arm, -0.52, -0.36, 0.012, 10, 2), A.arm, p.leatherDark, A.soft);
    r.tube(shell(r.arm, -0.45, -0.425, 0.02, 10, 1), A.arm, p.steel, A.soft);
    r.tube(shell(r.arm, -0.17, -0.145, 0.01, 10, 1), A.arm, p.leatherDark);
    r.tube(shell(r.leg, -g.thigh - g.shin * 0.55, -g.thigh - g.shin * 0.42, (t) => 0.03 + 0.012 * Math.cos(t * 5), 15, 1), r.legs[s].leg, p.fur, r.legs[s].soft);
  }
  // Épaule gauche ferrée à pointes, droite de cuir clouté
  const L = pauldron(r, -1, 0.15 * g.limb ** 0.4, p.steel, p.steelDark, 2, 0.4);
  for (const [a, y] of [[-1.57, 0.5], [-0.7, 0.25], [-2.44, 0.25], [-1.57, -0.05]] as const) {
    const q = DOME.at(a, y, -0.05), out = q.normalizeToNew();
    r.tube(strand([q, q.add(out.scale(0.3)).addInPlaceFromFloats(0, 0.06, 0), q.add(out.scale(0.62)).addInPlaceFromFloats(0, 0.22, 0)], v3(0, 0, 9), 0.17, 0.17, 6, 0.04), L, p.ivory);
  }
  const R = pauldron(r, 1, 0.118 * g.limb ** 0.4, p.leather, p.leatherDark, 1, 0.44);
  rivets(r, R, [-1, -0.33, 0.33, 1].map((a) => DOME.at(1.57 + a, 0.1, 0.04)), 0.13, p.steel);
  cape(r, p.fur, p.furDark, null, -0.38, 0.12, 0.09);
  axe(r);
}

/** Col de fourrure : collerettes de mèches qui se chevauchent. */
export function furCollar(r: CharacterRig, p: Paint, dark: Paint, y = 0.5, grow = 1): Solid {
  const { g, body } = r;
  const ruff = solid([[y - 0.1, g.shoulder * 1.12 * grow, 0.17 * g.depth * grow, 0.19 * g.depth * grow], [y, g.shoulder * 0.9, 0.13 * g.depth, 0.15 * g.depth], [y + 0.06, 0.13 * g.chest, 0.09 * g.depth, 0.11 * g.depth], [y + 0.11, 0.095 * g.chest, 0.075 * g.depth, 0.095 * g.depth]]);
  for (const [i, lo] of [y - 0.07, y - 0.025, y + 0.02].entries()) {
    // 14 mèches par rang, en quinconce : deux colonnes chacune, pointe puis creux.
    const tuft = (t: number): number => Math.cos(t * 14 + i * Math.PI);
    r.tube(shell(ruff, (t) => lo - 0.03 * tuft(t) + 0.012 * Math.cos(t * 5 + i), y + 0.11, (t, v) => 0.012 + i * 0.012 + (1 - v) * 0.012 * tuft(t), 28, 2, 0, 0.03).slice(0, -1), body, i % 2 ? dark : p);
  }
  return ruff;
}

/** Grande hache à double tranchant. */
function axe(r: CharacterRig): void {
  const { paint: p, weaponPivot: W } = r;
  r.at(loft([[0, -0.3, 0, 0.02, 0.02], [0, 0.1, 0, 0.024, 0.024], [0, 0.84, 0, 0.021, 0.021]], 7), W, 0, 0, 0, p.leatherDark);
  for (const y of [-0.24, -0.1, 0.2]) r.at(cyl(0.035, 0.056, 0.056, 7), W, 0, y, 0, p.leather);
  r.at(loft([[0, 0.55, 0, 0.024, 0.026], [0, 0.6, 0, 0.042, 0.04], [0, 0.78, 0, 0.042, 0.04], [0, 0.83, 0, 0.024, 0.026]], 8, 0.4), W, 0, 0, 0, p.steelDark);
  r.tube(strand([v3(0, 0.82, 0), v3(0, 0.9, 0), v3(0, 1.0, 0)], v3(0, 0, 9), 0.026, 0.026, 6, 0.05), W, p.ivory);
  // Fers en croissant : deux faces planes par côté, tranchant poli.
  const at = (s: number, z: number, u: number, v: number): Vector3 => {
    const a = (v - 0.5) * 2, x = 0.03 + u * (0.205 - 0.055 * a * a + 0.02 * a);
    return v3(s * x, 0.69 + a * (0.055 + 0.17 * u ** 1.5) + 0.02 * u, z * 0.022 * (1 - u) ** 0.7);
  };
  for (const s of SIDES) for (const z of SIDES) {
    const face = (a: number, b: number, out: number): Vector3[][] => { const m = grid(3, 7, (u, v) => { const q = at(s, z, a + (b - a) * u, v); q.z += z * out; return q; }); return s * z > 0 ? m : m.reverse(); };
    r.flat(face(0, 0.82, 0), W, p.steelDark);
    r.flat(face(0.8, 1, 0.002), W, p.steelLight);
  }
}

function wearMage(r: CharacterRig): void {
  const { paint: p, torso, body, g } = r;
  buildBody(r, p.cloth, p.cloth, p.clothDark, 0.3);
  const floor = -g.thigh - g.shin * 0.86;
  const layer = { flare: 0.15, folds: 9 };
  skirt(r, p.cloth, floor, { ...layer, hem: p.accent, lining: p.clothDark });
  for (const s of SIDES) skirt(r, p.clothDark, floor, { ...layer, cut: floor * 0.62, arc: [s * 1.6 - 0.8, s * 1.6 + 0.8], out: 0.03, hem: p.accent });
  skirt(r, p.accent, floor, { ...layer, cut: floor + 0.1, arc: [-0.29, 0.29], out: 0.034 });
  belt(r, p.accentDark, p.gold, 0.07, 0.125, 0.02);
  const b = torso.front(0, 0.098, 0.03);
  r.cut(gem(0.021), body, 0, b.y, b.z + 0.008, p.iris);
  // Étole qui descend du col, mantelet à pointes, col montant
  for (const s of SIDES) r.flat(grid(2, 8, (u, v) => { const q = torso.front(s * (0.028 + 0.052 * u + 0.02 * v), 0.1 + 0.42 * v, 0.016); return q; }).map((row) => (s > 0 ? row : row.reverse())), body, p.accent, r.softBody);
  const cowl = mantle(g);
  const peak = (t: number): number => 0.47 - 0.13 * Math.abs(Math.cos(t)) ** 5;
  r.tube(shell(cowl, peak, 0.6, 0.008, 22, 4), body, p.cloth);
  r.tube(shell(cowl, (t) => peak(t) - 0.004, (t) => peak(t) + 0.02, 0.018, 22, 0, 0, 0.012), body, p.accent);
  r.flat(grid(12, 3, (u, v) => { const t = 0.75 + u * (Math.PI * 2 - 1.5); return v3(Math.sin(t) * (0.095 + 0.055 * v), 0.565 + (0.13 - 0.05 * Math.abs(Math.cos(t / 2)) ** 3) * v, -0.012 + Math.cos(t) * (0.085 + 0.055 * v)); }), body, p.cloth, undefined, p.accent);
  const g0 = cowl.front(0, 0.5, 0.012);
  r.at(ball(0.05, 7, 0.6), body, 0, g0.y, g0.z, p.gold);
  // Épaulières d'étoffe à gemme, manches évasées
  for (const s of SIDES) {
    const n = pauldron(r, s, 0.108, p.cloth, p.accent, 1, 0.3, 0.8, 0.16);
    r.cut(gem(0.17), n, s * 0.86, 0.2, 0, p.iris);
    const A = r.arms[s];
    const bell = (extra: number) => (t: number, v: number): number => 0.012 + extra + (1 - v) ** 1.6 * (0.052 + 0.02 * Math.cos(t * 4)) ;
    r.tube(shell(r.arm, (t) => -0.5 - 0.05 * Math.max(0, -Math.cos(t)), -0.22, bell(0), 13, 3).slice(1, -1), A.arm, p.cloth, A.soft, p.clothDark);
    r.flat(shell(r.arm, (t) => -0.504 - 0.05 * Math.max(0, -Math.cos(t)), (t) => -0.478 - 0.05 * Math.max(0, -Math.cos(t)), bell(0.004), 13, 1).slice(1, -1), A.arm, p.accent, A.soft, p.accent);
  }
  cape(r, p.clothDark, p.accentDark, p.accent, floor + 0.12, 0.24);
  staff(r);
  tome(r);
}

/** Bâton : hampe noueuse, griffes d'or autour d'un cristal lumineux porté par l'os `gem`. */
function staff(r: CharacterRig): void {
  const { paint: p, weaponPivot: W } = r;
  r.tube(strand([v3(0.006, -0.72, 0), v3(-0.006, -0.4, 0.006), v3(0.005, -0.05, 0), v3(0, 0.3, -0.006), v3(-0.006, 0.6, 0.004), v3(0, 0.78, 0)], v3(0, 0, 9), (t) => 0.017 + 0.007 * t, 0.02, 7, 1), W, p.leather);
  for (const y of [-0.66, 0.24, 0.74]) r.at(cyl(0.04, 0.062, 0.056, 9), W, 0, y, 0, p.gold);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5, x = Math.sin(a), z = Math.cos(a);
    r.tube(strand([[0.02, 0.74], [0.075, 0.8], [0.098, 0.9], [0.07, 1.0], [0.035, 1.05]].map(([d, y]) => v3(x * d, y, z * d)), v3(0, 0.9, 0), 0.016, 0.014, 5, 0.1), W, p.gold);
  }
  const crystal = loft([[0, 0, 0, 0.041, 0.041], [0, 0.01, 0, 0.041, 0.041]], 6)[1];
  r.cut([crystal, [v3(0, 0.11, 0)]], r.gem, 0, 0, 0, tone('#8fe4ff', 'glow'));
  r.cut([[v3(0, -0.075, 0)], crystal], r.gem, 0, 0, 0, tone('#4fb4f0', 'glow'));
}

/** Grimoire ferré en main gauche. */
function tome(r: CharacterRig): void {
  const { paint: p } = r, cover = p.accentDark;
  const b = r.node(r.offhandPivot, -0.02, -0.03, 0.03, 0.15, -0.25, 0.1);
  for (const s of SIDES) r.cut(box(0.014, 0.25, 0.19), b, s * 0.032, 0, 0, cover);
  r.at(loft([[0, -0.125, 0, 0.034, 0.014], [0, 0.125, 0, 0.034, 0.014]], 6), b, 0, 0, -0.092, cover);
  r.cut(box(0.052, 0.232, 0.176), b, 0, 0, 0.004, p.ivory);
  for (const y of [-0.105, 0.105]) for (const z of [-0.075, 0.075]) r.cut(box(0.084, 0.042, 0.042), b, 0, y, z, p.gold);
  r.cut(gem(0.028), b, -0.03, 0, 0, p.iris);
}

const OUTFITS: Record<CharacterArchetype, (r: CharacterRig) => void> = { warrior: wearWarrior, ranger: wearRanger, brawler: wearBrawler, brute: wearBrute, mage: wearMage };

// ---------------------------------------------------------------------------
// Poses et animations
// ---------------------------------------------------------------------------
// Repère : avant = +Z, L = côté X négatif. Bras : x négatif lève devant, z écarte (L négatif, R positif) ; coude négatif
// plie ; jambe x positif va derrière ; genou positif plie ; buste `twist` positif = épaule droite en arrière ;
// `weapon` : π/2 = perpendiculaire à l'avant-bras, π = dans son prolongement.
const POSE = {
  hipX: 0, lift: 0, pitch: 0, yaw: 0, roll: 0, lean: 0, twist: 0, side: 0, headX: 0, headY: 0, headZ: 0,
  armLX: 0, armLY: 0, armLZ: 0, elbowL: 0, armRX: 0, armRY: 0, armRZ: 0, elbowR: 0, weapon: 0, off: Math.PI / 2, gem: 1,
  legLX: 0, legLZ: 0, kneeL: 0, legRX: 0, legRZ: 0, kneeR: 0,
};
/** Angles d'une pose ; les PNJ y écrivent leurs gestes. */
export type Pose = typeof POSE;
const KEYS = Object.keys(POSE) as Array<keyof Pose>;
const LEGS: ReadonlySet<string> = new Set(['hipX', 'yaw', 'roll', 'legLX', 'legLZ', 'kneeL', 'legRX', 'legRZ', 'kneeR']);
/** Images clés d'une action : [avancement, angles] ; un angle absent garde sa valeur de repos ou de course. */
type Frames = ReadonlyArray<readonly [at: number, pose: Partial<Pose>]>;

const REST: Record<CharacterArchetype, Partial<Pose>> = {
  warrior: { armLX: -0.22, armLZ: -0.2, elbowL: -0.75, armRX: 0.05, armRZ: 0.24, elbowR: -0.42, weapon: 2.45, off: 0.6 },
  ranger: { armLX: -0.1, armLZ: -0.24, elbowL: -0.5, armRX: -0.02, armRZ: 0.2, elbowR: -0.45, weapon: 2.75, off: 2.0 },
  brawler: { armLX: -0.15, armLZ: -0.26, elbowL: -0.7, armRX: -0.12, armRZ: 0.24, elbowR: -0.35, weapon: 3.5, off: 0.6 },
  brute: { armLX: -0.05, armLZ: -0.3, elbowL: -0.45, armRX: -0.42, armRZ: 0.16, elbowR: -1.95, weapon: 1.25, off: 0.6 },
  mage: { armLX: -0.25, armLZ: -0.22, elbowL: -0.95, armRX: -0.3, armRZ: 0.24, elbowR: -0.75, weapon: 1.05, off: 0.9 },
};

const LUNGE: Partial<Pose> = { legLX: -0.62, kneeL: 0.6, legRX: 0.5, kneeR: 0.25, yaw: -0.15 };
const DRAW: Partial<Pose> = { armLX: -1.53, armLY: -1.03, armLZ: 0, elbowL: -0.05, off: Math.PI / 2, legLX: -0.32, kneeL: 0.2, legRX: 0.28, kneeR: 0.2 };
const ATTACK: Record<CharacterArchetype, Frames> = {
  // Taille en écharpe : l'épée part derrière l'épaule droite et traverse jusqu'à la hanche gauche.
  warrior: [[0.24, { twist: 0.8, lean: -0.1, headY: -0.5, armRX: -2.5, armRZ: 0.5, elbowR: -1.35, weapon: 1.05, armLX: -0.7, armLZ: -0.45, elbowL: -1.2, legLX: -0.2, kneeL: 0.3, legRX: 0.2, kneeR: 0.35 }],
    [0.5, { ...LUNGE, twist: -0.75, lean: 0.34, headY: 0.45, armRX: -1.05, armRZ: -0.45, elbowR: -0.12, weapon: 2.5, armLX: 0.35, armLZ: -0.75, elbowL: -1.1 }],
    [0.8, { ...LUNGE, twist: -1, lean: 0.3, headY: 0.6, armRX: -0.35, armRZ: -0.75, elbowR: -0.3, weapon: 2.6, armLX: 0.5, armLZ: -0.8, elbowL: -1.1 }]],
  // Bande l'arc de profil, coude haut, puis relâche : la main droite reste sur l'axe épaule → arc.
  ranger: [[0.36, { ...DRAW, twist: 0.95, headY: -0.85, armRX: 0.12, armRY: -1.29, armRZ: 2.08, elbowR: -2.1, weapon: 3.92 }],
    [0.58, { ...DRAW, twist: 1.12, headY: -1.0, armRX: -0.1, armRY: -1.03, armRZ: 1.97, elbowR: -2.62, weapon: 3.94 }],
    [0.72, { ...DRAW, twist: 1.25, headY: -1.1, off: 1.25, armRX: 0.1, armRY: -0.7, armRZ: 1.75, elbowR: -1.5, weapon: 3.2 }]],
  // Masse abattue des deux mains.
  brawler: [[0.32, { lean: -0.38, twist: 0.12, headX: -0.1, armRX: -2.85, armRZ: 0.02, elbowR: -0.75, weapon: 1.1, armLX: -2.75, armLZ: 0.2, elbowL: -0.85, legLX: -0.35, kneeL: 0.45, legRX: 0.25, kneeR: 0.3, lift: 0.05 }],
    [0.54, { ...LUNGE, lean: 0.62, headX: -0.3, armRX: -1.0, armRZ: -0.1, elbowR: -0.12, weapon: 2.35, armLX: -0.95, armLZ: 0.25, elbowL: -0.35 }],
    [0.84, { ...LUNGE, lean: 0.68, headX: -0.35, armRX: -0.85, armRZ: -0.1, elbowR: -0.12, weapon: 2.4, armLX: -0.8, armLZ: 0.25, elbowL: -0.35 }]],
  // Fauchage horizontal, tout le buste dans le coup.
  brute: [[0.3, { twist: 1.15, lean: 0.02, headY: -0.8, armRX: -1.15, armRZ: 1.2, elbowR: -0.9, weapon: 1.7, armLX: -1.25, armLZ: 0.3, elbowL: -1.3, legLX: -0.35, kneeL: 0.4, legRX: 0.3, kneeR: 0.45 }],
    [0.54, { ...LUNGE, twist: -0.8, lean: 0.3, headY: 0.55, armRX: -1.38, armRZ: 0.1, elbowR: -0.05, weapon: 2.85, armLX: 0.3, armLZ: -1.0, elbowL: -0.5 }],
    [0.84, { ...LUNGE, twist: -1.25, lean: 0.26, headY: 0.8, armRX: -1.1, armRZ: -0.45, elbowR: -0.35, weapon: 2.7, armLX: 0.4, armLZ: -1.0, elbowL: -0.5 }]],
  // Bâton ramené puis projeté, paume gauche ouverte vers la cible.
  mage: [[0.3, { twist: 0.55, lean: -0.12, headY: -0.35, armRX: -0.5, armRZ: 0.45, elbowR: -1.75, weapon: 1.5, armLX: 0.35, armLZ: -0.5, elbowL: -1.5, legLX: -0.1, legRX: 0.15, gem: 1.5 }],
    [0.55, { ...LUNGE, twist: -0.35, lean: 0.22, headY: 0.2, armRX: -1.6, armRZ: 0.05, elbowR: -0.1, weapon: 2.15, armLX: -1.35, armLZ: -0.35, elbowL: -0.35, gem: 2.3 }],
    [0.82, { ...LUNGE, twist: -0.3, lean: 0.18, headY: 0.2, armRX: -1.5, armRZ: 0.05, elbowR: -0.15, weapon: 2.0, armLX: -1.2, armLZ: -0.4, elbowL: -0.45, gem: 1.4 }]],
};

const WHIRL: Partial<Pose> = { lean: 0.14, armRX: -1.45, armRZ: 1.0, elbowR: -0.06, weapon: 2.9, armLX: -0.9, armLZ: -1.2, elbowL: -0.4, legLX: -0.45, legLZ: -0.2, kneeL: 0.75, legRX: 0.35, legRZ: 0.2, kneeR: 0.6 };
const SKILL: Record<CharacterArchetype, Frames> = {
  warrior: [[0.16, WHIRL], [0.86, WHIRL]],
  brute: [[0.16, WHIRL], [0.86, WHIRL]],
  brawler: [[0.38, { lift: 0.85, lean: -0.4, armRX: -2.95, elbowR: -0.6, weapon: 1.1, armLX: -2.85, armLZ: 0.2, elbowL: -0.7, legLX: -0.9, kneeL: 1.5, legRX: -0.2, kneeR: 1.6 }],
    [0.6, { lean: 0.75, headX: -0.4, armRX: -0.95, elbowR: -0.05, weapon: 2.4, armLX: -0.9, armLZ: 0.25, elbowL: -0.25, legLX: -1.1, legLZ: -0.2, kneeL: 1.5, legRX: -0.5, legRZ: 0.25, kneeR: 1.5 }],
    [0.9, { lean: 0.7, headX: -0.4, armRX: -0.9, elbowR: -0.05, weapon: 2.4, armLX: -0.85, armLZ: 0.25, elbowL: -0.25, legLX: -1.0, legLZ: -0.2, kneeL: 1.35, legRX: -0.4, legRZ: 0.25, kneeR: 1.35 }]],
  ranger: [[0.45, { ...DRAW, twist: 0.95, lean: -0.25, headY: -0.85, headX: -0.3, armLX: -2.1, armLY: -0.95, armRX: -0.56, armRY: -0.77, armRZ: 1.69, elbowR: -2.6, weapon: 4.02, kneeL: 0.35, kneeR: 0.4 }],
    [0.68, { ...DRAW, twist: 1.2, lean: -0.2, headY: -1.0, headX: -0.3, armLX: -2.05, armLY: -1.05, off: 1.25, armRX: -0.4, armRY: -0.4, armRZ: 1.6, elbowR: -1.4, weapon: 3.2, kneeL: 0.35, kneeR: 0.4 }]],
  mage: [[0.42, { lift: 0.3, lean: -0.22, headX: -0.3, armRX: -2.65, armRZ: 0.4, elbowR: -0.35, weapon: 2.9, armLX: -2.5, armLZ: -0.5, elbowL: -0.4, legLX: 0.12, kneeL: 0.35, legRX: 0.25, kneeR: 0.6, gem: 2 }],
    [0.66, { lift: 0.04, lean: 0.3, armRX: -1.45, armRZ: 0.5, elbowR: -0.1, weapon: 2.0, armLX: -1.45, armLZ: -0.7, elbowL: -0.15, legLX: -0.45, kneeL: 0.6, legRX: 0.4, kneeR: 0.35, gem: 2.4 }]],
};

const TUCK: Partial<Pose> = { lean: 1.15, headX: 0.8, armLX: -1.3, armLZ: 0.1, elbowL: -1.9, armRX: -1.3, armRZ: -0.1, elbowR: -1.9, weapon: 1.6, legLX: -2.0, kneeL: 2.3, legRX: -1.8, kneeR: 2.2 };
const DODGE: Frames = [[0.2, TUCK], [0.72, TUCK]];
/** Corps groupé, en sphères [au-dessus des hanches, en avant, rayon] : bassin, dos, tête, genoux, pieds. */
const ROLL = [[0, 0, 0.15], [0.21, 0.37, 0.17], [0.19, 0.7, 0.17], [0.18, 0.39, 0.1], [-0.2, 0.28, 0.1]] as const;
const HURT: Frames = [[0.35, { lean: -0.34, twist: 0.3, headX: -0.3, headY: -0.25, armLX: -0.7, armLZ: -0.7, elbowL: -0.9, armRX: -0.5, armRZ: 0.7, elbowR: -0.9, legLX: -0.25, kneeL: 0.35, legRX: 0.35, kneeR: 0.4 }]];
// Mort : les genoux cèdent, puis le corps bascule sur le dos, bras ouverts.
const DEAD: Frames = [[0.26, { lean: 0.35, headX: 0.45, armLX: -0.3, elbowL: -0.5, armRX: -0.2, elbowR: -0.4, legLX: -0.75, kneeL: 1.35, legRX: -0.45, kneeR: 1.2 }],
  [0.8, { pitch: -1.52, lean: -0.05, headX: -0.12, headY: 0.5, armLX: 1.1, armLZ: -1.4, elbowL: -0.2, off: 0, armRX: -0.1, armRZ: 1.0, elbowR: -0.3, weapon: 3.5, legLX: -0.1, legLZ: -0.2, kneeL: 0.25, legRX: 0.0, legRZ: 0.16, kneeR: 0.05 }]];

/** Cuisse au fil d'un cycle de marche, de -1 (devant) à 1 (derrière) : tant que le pied porte, elle recule à vitesse constante, celle du sol. */
const stride = (u: number, stance: number): number => { u -= Math.floor(u); return u < stance ? (2 * u) / stance - 1 : Math.cos(((u - stance) / (1 - stance)) * Math.PI); };
/** Genou du même cycle : il amortit l'appui, puis se replie pour passer la jambe. */
const knee = (u: number, stance: number, soft: number, lift: number): number => { u -= Math.floor(u); return 0.12 + (u < stance ? soft * Math.sin((u / stance) * Math.PI) : lift * Math.sin(((u - stance) / (1 - stance)) * Math.PI)); };

/** Tient d'aplomb le bâton ou la lance de la main droite. */
export const plumb = (to: Pose): void => { to.weapon = -to.armRX - to.elbowR - to.lean + 0.04; };

/** Ajoute à `to` l'action à l'avancement `p`, en partant de la pose courante et en y revenant. */
function play(to: Pose, frames: Frames, p: number, keepLegs: boolean, hold = false): void {
  let i = 0;
  while (i < frames.length && p >= frames[i][0]) i++;
  const a = i > 0 ? frames[i - 1] : null, b = i < frames.length ? frames[i] : hold ? a : null;
  const t0 = a ? a[0] : 0, t1 = i < frames.length ? frames[i][0] : 1;
  const k = smoothstep(t0, t1, p);
  for (const key of KEYS) {
    if (keepLegs && LEGS.has(key)) continue;
    const base = to[key];
    to[key] = base + ((a?.[1][key] ?? base) - base) * (1 - k) + ((b?.[1][key] ?? base) - base) * k;
  }
}

// ---------------------------------------------------------------------------
// Assemblage
// ---------------------------------------------------------------------------
export interface Character {
  root: TransformNode;
  hips: TransformNode;
  body: TransformNode;
  head: TransformNode;
  armL: TransformNode;
  armR: TransformNode;
  elbowL: TransformNode;
  elbowR: TransformNode;
  legL: TransformNode;
  legR: TransformNode;
  kneeL: TransformNode;
  kneeR: TransformNode;
  capePivot: TransformNode;
  weaponPivot: TransformNode;
  design: CharacterDesign;
  applyDesign(d: CharacterDesign): void;
  /** Affiche ou masque le médaillon cosmétique du naturaliste. */
  setMedallion(on: boolean): void;
  update(dt: number, input: boolean | CharacterAnimInput, nowMs: number): void;
  dispose(): void;
}

let uid = 0;

/** Ombre propre peinte : du sol (sombre) au visage (clair), creux du cou et entre-jambes. */
function occlusion(x: number, y: number, z: number, hipY: number): number {
  const rise = 0.72 + 0.28 * smoothstep(-hipY, 0.35, y);
  const neck = 1 - 0.34 * Math.exp(-(((y - 0.605) / 0.035) ** 2)) * smoothstep(0.13, 0.07, Math.sqrt(x * x + z * z));
  const legs = y < 0 ? 1 - 0.3 * Math.exp(-((x / 0.035) ** 2)) * smoothstep(-0.7, -0.1, y) * smoothstep(0.14, 0.05, Math.abs(z)) : 1;
  return rise * neck * legs;
}

const NONE = [0, 0] as const;

/** Sommets d'un futur mesh, remplis pièce après pièce : un mesh Babylon par pièce coûterait dix fois plus. */
class Heap {
  pos: number[] = []; nrm: number[] = []; uv2: number[] = []; ids: number[] = []; weights: number[] = []; idx: number[] = [];
  shade: number[] = [];
  ranges: Painted['ranges'] = [];

  /** Coud des rangées de points (un seul point = pôle) ; `flip` montre l'autre face, `facet` garde les arêtes. */
  add(rows: Vector3[][], closed: boolean, on: Mount, m: Matrix, p: Paint, hipY: number, soft?: Soft, facet = false, flip = false): void {
    let P: number[] = [];
    const T: number[] = [], q = new Vector3();
    let base = 0;
    rows.forEach((B, j) => {
      for (const v of B) { Vector3.TransformCoordinatesToRef(v, m, q); P.push(q.x, q.y, q.z); }
      if (j) {
        const A = rows[j - 1], n = Math.max(A.length, B.length), a = base - A.length;
        for (let i = 0; i < (closed ? n : n - 1); i++) {
          const k = (i + 1) % n, a0 = A.length > 1 ? i : 0, a1 = A.length > 1 ? k : 0, b0 = B.length > 1 ? i : 0, b1 = B.length > 1 ? k : 0;
          // Un même point aux deux bouts d'une arête : triangle plat, sauté.
          if (A[a0] !== A[a1] && A[a0] !== B[b0] && A[a1] !== B[b0]) T.push(a + a0, flip ? a + a1 : base + b0, flip ? base + b0 : a + a1);
          if (B[b0] !== B[b1] && A[a1] !== B[b1] && A[a1] !== B[b0]) T.push(base + b1, flip ? base + b0 : a + a1, flip ? a + a1 : base + b0);
        }
      }
      base += B.length;
    });
    if (facet) { P = T.flatMap((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]); T.forEach((_, i) => { T[i] = i; }); }
    const N = new Float64Array(P.length);
    for (let i = 0; i < T.length; i += 3) {
      const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3;
      const ux = P[a] - P[b], uy = P[a + 1] - P[b + 1], uz = P[a + 2] - P[b + 2], vx = P[c] - P[b], vy = P[c + 1] - P[b + 1], vz = P[c + 2] - P[b + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz;
      N[b] += nx; N[b + 1] += ny; N[b + 2] += nz;
      N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
    }
    const start = this.pos.length / 3, u = finishU(p.finish);
    for (const i of T) this.idx.push(start + i);
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2], l = Math.sqrt(N[i] * N[i] + N[i + 1] * N[i + 1] + N[i + 2] * N[i + 2]) || 1;
      this.pos.push(x, y, z);
      this.nrm.push(N[i] / l, N[i + 1] / l, N[i + 2] / l);
      this.uv2.push(u, 0.5);
      this.shade.push(occlusion(x, y, z, hipY));
      const [w0, w1 = NONE, w2 = NONE, w3 = NONE] = soft?.(x, y, z) ?? [[on.bone, 1]];
      this.ids.push(w0[0], w1[0], w2[0], w3[0]);
      this.weights.push(w0[1], w1[1], w2[1], w3[1]);
    }
    this.ranges.push({ start, count: P.length / 3, paint: p });
  }
}

/** Un PNJ remplace coiffure et tenue de l'archétype, et a sa posture et ses gestes. */
export interface CustomLook {
  dress: (r: CharacterRig) => void;
  stance?: Partial<Pose>;
  /** Appelé à chaque image sur la pose visée, avant lissage : un geste peut commencer ou s'arrêter net. */
  act?: (to: Pose, t: number) => void;
}

export function createCharacter(
  scene: Scene,
  rawDesign: CharacterDesign = DEFAULT_DESIGN,
  name = 'char',
  custom?: CustomLook,
): Character {
  const design = parseDesign(JSON.stringify(rawDesign));
  const arch = resolveArchetype(design);
  const id = `char_${name.replace(/[^a-zA-Z0-9_-]/g, '')}_${uid++}`;
  const g = buildOf(design), u = 0.335 * g.head, eye = eyeOf(design);
  const hipY = g.thigh + g.shin + 0.085;
  const mats = paintMaterials(scene);

  // --- Squelette : un nœud animé et un os par articulation ---
  const root = new TransformNode(id, scene);
  const b = {} as Record<BoneName, TransformNode>;
  const mount = {} as Record<BoneName, Mount>;
  const skeleton = new Skeleton(id, id, scene);
  const joint = (n: BoneName, parent: BoneName | null, x: number, y: number, z: number, scale = 1): void => {
    const t = new TransformNode(`${id}_${n}`, scene), up = parent && mount[parent], local = Matrix.Scaling(scale, scale, scale).multiply(Matrix.Translation(x, y, z));
    t.parent = parent ? b[parent] : root;
    t.position.set(x, y, z);
    t.scaling.setAll(scale);
    b[n] = t;
    mount[n] = { bone: skeleton.bones.length, m: up ? local.multiply(up.m) : Matrix.Identity() };
    new Bone(n, skeleton, up ? skeleton.bones[up.bone] : null, local).linkTransformNode(t);
  };
  const legX = 0.085 * Math.max(g.hip, g.limb * 0.94), grip = -0.25 - 0.09 * Math.max(0.9, g.limb ** 0.6);
  joint('hips', null, 0, hipY * g.H, 0, g.H);
  joint('body', 'hips', 0, 0, 0);
  joint('head', 'body', 0, 0.612 - 0.4 * g.hunch, g.hunch);
  joint('lids', 'head', 0, (eye.y + eye.h) * u, 0);
  for (const [n, s] of [['L', -1], ['R', 1]] as const) {
    joint(`pad${n}`, 'body', s * g.shoulder, 0.495, 0);
    joint(`arm${n}`, 'body', s * g.shoulder, 0.495, 0);
    joint(`elbow${n}`, `arm${n}`, 0, -0.275, 0);
    joint(`leg${n}`, 'hips', s * legX, 0, 0);
    joint(`knee${n}`, `leg${n}`, 0, -g.thigh, 0);
    joint(`foot${n}`, `knee${n}`, 0, -g.shin, 0);
  }
  joint('capePivot', 'body', 0, 0.53, -0.1 * g.depth);
  joint('capeTail', 'capePivot', 0, -0.47, -0.02);
  joint('weaponPivot', 'elbowR', 0, grip, 0);
  joint('offhandPivot', 'elbowL', 0, grip, 0);
  joint('gem', 'weaponPivot', 0, 0.92, 0);

  // --- Palette : teintes du joueur et leurs dérivées, recalculées par applyDesign ---
  const dyes: Array<[Paint, (d: CharacterDesign) => Color3]> = [];
  const dye = (f: (d: CharacterDesign) => Color3, finish: Finish = 'cloth'): Paint => { const p = tone(f(design), finish); dyes.push([p, f]); return p; };
  const skin = (d: CharacterDesign): Color3 => { const c = pigment(d.skinTone); return new Color3(Math.min(1, c.r * 1.12), c.g * 0.94, c.b * 0.78); }, cloth = (d: CharacterDesign): Color3 => pigment(d.outfitColor);
  const accent = (d: CharacterDesign): Color3 => pigment(d.accentColor), hair = (d: CharacterDesign): Color3 => pigment(d.hairColor);
  const steel = (light: number, tint: number) => (d: CharacterDesign): Color3 => mul(blend(new Color3(0.6, 0.64, 0.71), accent(d), tint), light);
  const paint: Palette = {
    skin: dye(skin, 'skin'), skinDark: dye((d) => blend(mul(skin(d), 0.72), new Color3(0.45, 0.12, 0.1), 0.16), 'skin'),
    lip: dye((d) => blend(mul(skin(d), 0.8), new Color3(0.62, 0.16, 0.16), d.feminine ? 0.5 : 0.28), 'skin'),
    cloth: dye(cloth), clothDark: dye((d) => mul(cloth(d), 0.58)), clothLight: dye((d) => blend(cloth(d), new Color3(1, 0.93, 0.75), 0.3)),
    accent: dye(accent), accentDark: dye((d) => mul(accent(d), 0.6)),
    hair: dye(hair), hairDark: dye((d) => mul(hair(d), 0.74)), iris: dye((d) => pigment(d.eyeColor ?? '#3a78c8'), 'skin'),
    white: tone(new Color3(0.9, 0.91, 0.92), 'skin'), black: tone(new Color3(0.035, 0.02, 0.02), 'skin'),
    leather: dyed('#7d5230', 'leather'), leatherDark: dyed('#4a3020', 'leather'),
    steel: dye(steel(0.92, 0.3), 'metal'), steelDark: dye(steel(0.5, 0.4), 'metal'), steelLight: dye(steel(1.18, 0.05), 'metal'),
    gold: dyed('#e0a93e', 'metal'), ivory: dyed('#e6dcc0', 'skin'), fur: dyed('#a08562'), furDark: dyed('#6f573f'),
  };

  // --- Construction en pose de repos : chaque pièce va dans le tampon de son groupe masquable ---
  const heaps: Record<'body' | 'cape' | 'gear' | 'medallion', [lit: Heap, glow: Heap]> = { body: [new Heap(), new Heap()], cape: [new Heap(), new Heap()], gear: [new Heap(), new Heap()], medallion: [new Heap(), new Heap()] };
  const groupOf = (bone: number): keyof typeof heaps => bone === mount.capePivot.bone || bone === mount.capeTail.bone ? 'cape' : bone >= mount.weaponPivot.bone ? 'gear' : 'body';
  let group: keyof typeof heaps | null = null;
  const add = (rows: Vector3[][], closed: boolean, on: Mount, m: Matrix, p: Paint, soft?: Soft, facet = false, flip = false): void =>
    heaps[group ?? groupOf(on.bone)][p.finish === 'glow' ? 1 : 0].add(rows, closed, on, m, p, hipY, soft, facet, flip);
  const place = (on: Mount, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, scale: number | Vector3 = 1): Matrix =>
    Matrix.Compose(typeof scale === 'number' ? v3(scale, scale, scale) : scale, Quaternion.RotationYawPitchRoll(ry, rx, rz), v3(x, y, z)).multiply(on.m);
  const sheet = (closed: boolean) => (rows: Vector3[][], on: Mount, p: Paint, soft?: Soft, lining?: Paint): void => {
    if (lining) add(rows, closed, on, on.m, lining, soft, false, true);
    add(rows, closed, on, on.m, p, soft);
  };
  const kneeY = -g.thigh;
  const limb = (names: [BoneName, BoneName, ...BoneName[]], ys: number[], r: number): Soft => chain(names.map((n) => mount[n]), ys, r);
  const rig: CharacterRig = {
    ...mount, g, design, u, paint,
    torso: torsoOf(g, design.feminine ? [[0.075 * g.chest, 0.375, 0.062, 0.062, 0.052]] : design.race === 'orc' || design.race === 'dwarf'
      ? [[0.085 * g.chest, 0.4, 0.075, 0.055, 0.03], [0.035, 0.2, 0.03, 0.028, 0.012], [0.035, 0.27, 0.03, 0.026, 0.012]] : [[0.08, 0.4, 0.07, 0.055, 0.018]]),
    skull: skullOf(u, FACES[design.race], Boolean(design.feminine)), arm: solid(scaled(ARM, g.limb)), leg: legOf(g),
    node: (on, x, y, z, rx, ry, rz, scale) => ({ bone: on.bone, m: place(on, x, y, z, rx, ry, rz, scale) }),
    at: (rows, on, x, y, z, p, rx, ry, rz) => add(rows, true, on, place(on, x, y, z, rx, ry, rz), p),
    cut: (rows, on, x, y, z, p, rx, ry, rz) => add(rows, true, on, place(on, x, y, z, rx, ry, rz), p, undefined, true),
    tube: sheet(true), flat: sheet(false),
    arms: { [-1]: { pad: mount.padL, arm: mount.armL, elbow: mount.elbowL, soft: limb(['armL', 'elbowL'], [0.22], 0.045) }, 1: { pad: mount.padR, arm: mount.armR, elbow: mount.elbowR, soft: limb(['armR', 'elbowR'], [0.22], 0.045) } },
    legs: { [-1]: { leg: mount.legL, knee: mount.kneeL, foot: mount.footL, soft: limb(['legL', 'kneeL', 'footL'], [kneeY, kneeY - g.shin], 0.05) }, 1: { leg: mount.legR, knee: mount.kneeR, foot: mount.footR, soft: limb(['legR', 'kneeR', 'footR'], [kneeY, kneeY - g.shin], 0.05) } },
    softBody: limb(['body', 'hips'], [0.05], 0.06),
    softSkirt: (x, y) => {
      const down = smoothstep(0.03, kneeY * 0.9, y), low = 0.5 * smoothstep(kneeY, kneeY - g.shin, y), right = smoothstep(-0.11, 0.11, x);
      const share: Array<[number, number]> = [[mount.legL.bone, down * (1 - right) * (1 - low)], [mount.legR.bone, down * right * (1 - low)], [mount.kneeL.bone, down * (1 - right) * low], [mount.kneeR.bone, down * right * low]];
      share.sort((p, q) => q[1] - p[1]); // quatre os par sommet au plus : la plus petite part revient aux hanches
      return [[mount.hips.bone, 1 - share[0][1] - share[1][1] - share[2][1]], share[0], share[1], share[2]];
    },
  };
  buildFace(rig);
  if (custom) custom.dress(rig);
  else {
    buildHair(rig, resolveHairStyle(design, arch));
    if (design.race === 'dwarf' && !design.feminine) buildBeard(rig, paint.hair, paint.hairDark);
    OUTFITS[arch](rig);
  }

  // --- Un mesh éclairé (et un lumineux s'il le faut) par groupe ---
  const lit: Array<[Painted, number[]]> = [];
  const shade = ([painted, k]: [Painted, number[]]): void => {
    repaint(painted);
    const col = painted.mesh.getVerticesData(VertexBuffer.ColorKind)!;
    for (let i = 0; i < k.length; i++) { col[i * 4] *= k[i]; col[i * 4 + 1] *= k[i]; col[i * 4 + 2] *= k[i]; }
    painted.mesh.updateVerticesData(VertexBuffer.ColorKind, col);
  };
  const bake = (key: keyof typeof heaps): Mesh[] => heaps[key].flatMap((h, glow) => {
    if (!h.idx.length) return [];
    const mesh = new Mesh(`${id}_${key}${glow ? '_glow' : ''}`, scene), data = new VertexData();
    data.positions = h.pos.map((c, i) => (i % 3 === 1 ? c + hipY : c) * g.H); data.normals = h.nrm; data.uvs2 = h.uv2; data.indices = h.idx;
    data.matricesIndices = h.ids; data.matricesWeights = h.weights;
    data.applyToMesh(mesh);
    const col = new Float32Array(h.shade.length * 4).fill(1);
    for (const { start, count, paint: p } of h.ranges) for (let i = start; i < start + count; i++) p.color.toArray(col, i * 4);
    mesh.setVerticesData(VertexBuffer.ColorKind, col, true);
    mesh.parent = root;
    mesh.skeleton = skeleton;
    mesh.material = glow ? mats.glow : mats.lit;
    mesh.isPickable = false;
    if (!glow) { const entry: [Painted, number[]] = [{ mesh, ranges: h.ranges }, h.shade]; lit.push(entry); shade(entry); }
    return [mesh];
  });
  bake('body');
  const capeMeshes = bake('cape'), gearMeshes = bake('gear');
  const show = (list: Mesh[], on: boolean): void => { for (const m of list) m.setEnabled(on); };
  show(capeMeshes, design.cape);
  show(gearMeshes, design.weapon);

  // --- Animation ---
  const rest: Pose = { ...POSE, legLX: -0.1, legLZ: -0.07, kneeL: 0.12, legRX: 0.09, legRZ: 0.09, kneeR: 0.1, ...REST[arch], ...custom?.stance };
  if (!design.weapon) Object.assign(rest, { armLX: -0.02, armLZ: -0.15, elbowL: -0.32, armRX: -0.02, armRZ: 0.15, elbowR: -0.32 });
  const cur: Pose = { ...rest }, to: Pose = { ...rest };
  const seed = (uid * 1.618) % 6.283; // chaque corps a son rythme : une foule ne respire pas à l'unisson
  const shoulderCarry = (arch === 'brute' || arch === 'brawler') && design.weapon;
  const legLength = (g.thigh + g.shin) * g.H, sole = 0.087 * footSize(g), toe = 0.17 * footSize(g);
  let phase = seed, pace = 0, deadFor = 0, lastYaw = 0, bank = 0, moveMix = 0;
  let capeX = 0.05, capeV = 0, tailX = 0, tailV = 0, capeZ = 0;
  let medallion: Mesh[] | null = null;

  const reach = (leg: number, knee: number): number => Math.cos(leg) * g.thigh + Math.cos(leg + knee) * g.shin;
  /** Cheville : `free` de 0 (pied à plat) à 1 (pointe tombante) ; debout, le pied ne bascule qu'autant que le talon s'est levé, sa pointe ne s'enfonce pas. */
  const ankle = (leg: number, knee: number, free: number, hip: number): number => {
    const stand = Math.max(0, Math.cos(cur.pitch)), k = 1 - (1 - moveMix * free) * stand, lift = Math.asin(clamp01((hip - reach(leg, knee) - sole) / toe));
    return Math.min((leg + knee + 0.35) * k, lift + 9 * (1 - stand)) - leg - knee;
  };

  const char: Character = {
    root, hips: b.hips, body: b.body, head: b.head, armL: b.armL, armR: b.armR, elbowL: b.elbowL, elbowR: b.elbowR,
    legL: b.legL, legR: b.legR, kneeL: b.kneeL, kneeR: b.kneeR, capePivot: b.capePivot, weaponPivot: b.weaponPivot,
    design: { ...design },
    // Créé à la première demande : presque personne ne le porte.
    setMedallion(on: boolean) {
      if (on && !medallion) {
        group = 'medallion';
        const q = rig.torso.front(0, 0.4, 0.05);
        rig.tube(strand([-1, -0.6, 0, 0.6, 1].map((t) => rig.torso.front(t * 0.1, 0.4 + 0.13 * t * t, 0.045 - 0.012 * t * t)), OUT, () => 0.006, 0.006, 4, 1), mount.body, paint.gold);
        rig.at(cyl(0.016, 0.085, 0.085, 10), mount.body, 0, q.y - 0.02, q.z, paint.gold, Math.PI / 2);
        rig.cut(gem(0.026), mount.body, 0, q.y - 0.02, q.z + 0.006, paint.iris);
        medallion = bake('medallion');
      }
      show(medallion ?? [], on);
    },
    // Couleurs et accessoires seulement : un changement de peuple, d'archétype ou de coiffure reconstruit.
    applyDesign(d: CharacterDesign) {
      char.design = { ...d };
      for (const [p, f] of dyes) p.color = f(d);
      lit.forEach(shade);
      show(capeMeshes, d.cape);
      show(gearMeshes, d.weapon);
    },
    update(dt: number, input: boolean | CharacterAnimInput, nowMs: number) {
      const t = nowMs / 1000 + seed;
      const cfg = typeof input === 'boolean' ? null : input;
      const moving = cfg ? cfg.moving : Boolean(input);
      const action: CharacterAction = cfg?.action ?? (moving ? 'walk' : 'idle');
      const p = clamp01(cfg?.actionProgress ?? 0);
      Object.assign(to, rest);
      deadFor = action === 'dead' ? deadFor + dt : 0;
      moveMix += ((moving && action !== 'dead' && action !== 'dodge' ? 1 : 0) - moveMix) * (1 - Math.exp(-dt * 12));

      // Lissée : la vitesse mesurée par l'appelant tremble au gré du réseau.
      pace += ((moving ? cfg?.speed ?? 6 : 0) - pace) * (1 - Math.exp(-dt * 10));
      // Cycle de marche, en tours : la foulée découle de l'amplitude et de la part d'appui, le pied posé ne patine pas.
      const run = smoothstep(1.2, 5, pace), open = 0.52 + 0.36 * run, stance = 0.58 - run * (0.39 - 0.2 * legLength);
      const left = stride(phase, stance), right = stride(phase + 0.5, stance), s = (left - right) / 2, c = Math.cos((phase - stance / 2) * Math.PI * 2);
      if (moving && action !== 'dead') {
        phase += (dt * pace * stance) / (2 * open * legLength * (1 - 0.12 * run));
        const swing = 0.34 + 0.5 * run;
        to.legLX = open * left - 0.12 * run; to.legRX = open * right - 0.12 * run;
        to.legLZ = -0.02; to.legRZ = 0.02;
        to.kneeL = knee(phase, stance, 0.12 + 0.5 * run, 1.05 + 0.5 * run);
        to.kneeR = knee(phase + 0.5, stance, 0.12 + 0.5 * run, 1.05 + 0.5 * run);
        to.hipX = -0.022 * c; to.roll = 0.045 * c; to.yaw = -0.16 * s;
        to.lean = 0.05 + 0.2 * run; to.twist = 0.32 * s; to.side = -0.03 * c; to.headX = -0.13 * run; to.headY = -0.16 * s;
        // Bras opposés aux jambes ; la main armée et le bouclier balancent moins.
        const armed = design.weapon ? 0.62 : 1;
        to.armLX = -swing * armed * s + 0.06; to.elbowL = -0.4 - 0.85 * run - 0.3 * s; to.armLZ = -0.14 - 0.08 * run;
        to.armRX = swing * armed * s + 0.06; to.elbowR = -0.4 - 0.85 * run + 0.3 * s; to.armRZ = 0.14 + 0.08 * run;
        if (shoulderCarry) { to.armRX = -0.5 + 0.08 * s; to.armRZ = 0.16; to.elbowR = -1.95 - 0.05 * Math.abs(c); to.weapon = 1.2; }
        else if (arch === 'mage') { to.armRX = -0.35 + 0.22 * s; to.elbowR = -0.85; }
        else if (design.weapon) to.weapon = arch === 'ranger' ? 2.8 : 2.9 - 0.7 * run;
      } else if (action !== 'dead') {
        // Repos vivant : souffle, poids qui passe d'une jambe à l'autre, regard qui se promène.
        const breath = Math.sin(t * 1.75), wave = Math.sin(t * 0.43), shift = wave * (1.5 - 0.5 * wave * wave);
        to.hipX = 0.024 * shift; to.roll = 0.035 * shift; to.side = -0.04 * shift; to.yaw = 0.05 * shift;
        to.legLZ += -0.029 * shift - to.roll; to.legRZ += -0.029 * shift - to.roll;
        to.kneeL += 0.09 * Math.max(0, shift); to.legLX -= 0.045 * Math.max(0, shift);
        to.kneeR += 0.09 * Math.max(0, -shift); to.legRX -= 0.045 * Math.max(0, -shift);
        to.lean += 0.016 * breath; to.headX = -0.014 * breath + 0.03 * Math.sin(t * 0.31);
        to.headY = 0.42 * Math.sin(t * 0.37) * Math.sin(t * 0.13 + 1); to.headZ = 0.03 * Math.sin(t * 0.6);
        to.armLZ -= 0.014 * breath; to.armRZ += 0.014 * breath; to.armLX += 0.025 * breath; to.elbowL -= 0.025 * breath;
      }

      let spin = 0, tumble = 0;
      if (action === 'attack') play(to, ATTACK[arch], p, moving);
      else if (action === 'skill') {
        play(to, SKILL[arch], p, moving);
        if (arch === 'warrior' || arch === 'brute') spin = -Math.PI * 2 * smoothstep(0.08, 0.92, p);
      } else if (action === 'dodge') { play(to, DODGE, p, false); tumble = Math.PI * 2 * smoothstep(0.08, 0.86, p); }
      else if (action === 'hurt') play(to, HURT, p, moving);
      else if (action === 'dead') play(to, DEAD, Math.min(1, deadFor / 0.95), false, true);
      if (custom) custom.act?.(to, t);
      else if (arch === 'mage' && (action === 'idle' || action === 'walk')) plumb(to);

      // Lissage exponentiel : même mouvement à 30 ou 144 images par seconde.
      const ease = 1 - Math.exp(-dt * (action === 'walk' ? 13 + 27 * moveMix : action === 'idle' ? 13 : 30));
      for (const key of KEYS) cur[key] += (to[key] - cur[key]) * ease;

      // Penche dans les virages, d'après la rotation du personnage.
      const turn = Math.atan2(Math.sin(root.rotation.y - lastYaw), Math.cos(root.rotation.y - lastYaw)) / Math.max(dt, 1e-3);
      lastYaw = root.rotation.y;
      bank += (Math.max(-0.22, Math.min(0.22, -turn * 0.035)) * moveMix - bank) * (1 - Math.exp(-dt * 8));

      // Le pied le plus bas touche le sol, quelle que soit la pose ; en course, une phase de vol s'y ajoute.
      const tilt = cur.pitch;
      const ground = Math.max(reach(cur.legLX + tilt, cur.kneeL), reach(cur.legRX + tilt, cur.kneeR), 0) + sole * Math.max(0, Math.cos(tilt));
      const flight = Math.max(ground, 0.88 * (g.thigh + g.shin) + sole + 0.05 * s * s);
      let y = Math.max(0.135 * g.depth, ground + (flight - ground) * run * moveMix) + cur.lift, z = 0;
      if (tumble) {
        // La boule que forme le corps groupé tourne sans glisser ; son point le plus bas touche le sol.
        const k = smoothstep(0, 0.2, p) * smoothstep(1, 0.75, p), sin = Math.sin(tumble), cos = Math.cos(tumble);
        let low = 0;
        for (const [up, ahead, r] of ROLL) low = Math.max(low, r - up * cos + ahead * sin);
        y += (low - y) * k;
        z = (0.33 - 0.13 * sin - 0.33 * cos) * k;
      }
      b.hips.position.set(cur.hipX * g.H, y * g.H, z * g.H);
      b.hips.rotation.set(cur.pitch + tumble, cur.yaw + spin, cur.roll + bank);
      b.body.rotation.set(cur.lean, cur.twist, cur.side);
      b.head.rotation.set(cur.headX, cur.headY, cur.headZ);
      b.armL.rotation.set(cur.armLX, cur.armLY, cur.armLZ);
      b.armR.rotation.set(cur.armRX, cur.armRY, cur.armRZ);
      // Les épaulières ne suivent le bras qu'à moitié : elles couvrent l'épaule même bras levé.
      b.padL.rotation.set(cur.armLX * 0.4, cur.armLY * 0.4, cur.armLZ * 0.5);
      b.padR.rotation.set(cur.armRX * 0.4, cur.armRY * 0.4, cur.armRZ * 0.5);
      b.elbowL.rotation.x = cur.elbowL;
      b.elbowR.rotation.x = cur.elbowR;
      b.legL.rotation.set(cur.legLX, 0, cur.legLZ);
      b.legR.rotation.set(cur.legRX, 0, cur.legRZ);
      b.kneeL.rotation.x = cur.kneeL;
      b.kneeR.rotation.x = cur.kneeR;
      // Pied à plat en appui, relâché quand la jambe passe.
      b.footL.rotation.x = ankle(cur.legLX, cur.kneeL, smoothstep(0.25, -0.35, c), y);
      b.footR.rotation.x = ankle(cur.legRX, cur.kneeR, smoothstep(0.25, -0.35, -c), y);
      b.weaponPivot.rotation.x = cur.weapon;
      b.offhandPivot.rotation.x = cur.off;
      b.gem.rotation.y = t * 0.9;
      b.gem.scaling.setAll(cur.gem);

      // Cape : deux ressorts, le bas suit le haut avec retard.
      const h = Math.min(dt, 0.05), wind = 0.03 * Math.sin(t * 1.3) + 0.02 * Math.sin(t * 2.9);
      const pull = action === 'dead' ? -0.02 : 0.05 + wind + moveMix * (0.14 * run + 0.05 + 0.06 * Math.sin(phase * 4 * Math.PI)) + Math.max(0, -cur.lean) * 0.9 + (spin ? 0.55 : 0) + cur.lift * 0.4;
      capeV += ((pull - capeX) * 85 - capeV * 10) * h; capeX += capeV * h;
      tailV += ((capeX * 0.4 - 0.02 + wind * 1.4 + moveMix * 0.13 * Math.sin(phase * 4 * Math.PI - 1.1) - tailX) * 60 - tailV * 6.5) * h; tailX += tailV * h;
      capeZ += (Math.max(-0.3, Math.min(0.3, turn * 0.04)) * moveMix - capeZ) * (1 - Math.exp(-dt * 6));
      b.capePivot.rotation.set(capeX, 0, capeZ);
      b.capeTail.rotation.set(tailX, 0, capeZ * 0.7);

      // Clignement toutes les 4 s environ ; paupières closes à la mort.
      const blink = (t * 0.27) % 1;
      b.lids.scaling.y = action === 'dead' ? 1 : 0.2 + 0.8 * Math.max(0, 1 - Math.abs(blink - 0.02) / 0.02);
    },
    dispose() {
      root.dispose(false, false); // matériaux partagés par la scène : conservés
      skeleton.dispose();
    },
  };
  char.update(0, false, 0);
  return char;
}
