// Monstres 3D par FAMILLE, reconnaissables en silhouette : sanglier, loup, ours, harfang, vipère, tortue,
// félin, cerf, mort-vivant. Chaque type du catalogue serveur a son look (famille, pelage, yeux, taille) ; une
// élite garde la silhouette de sa famille, plus grande, d'une autre teinte et avec sa marque propre.
//
// Un modèle est sculpté UNE fois par type (corps en un seul mesh, plus un pour ce qui luit), puis chaque
// individu partage cette géométrie et ne possède que son squelette : la peau plie aux articulations et un
// monstre coûte un ou deux draw calls. Les yeux sont des instances d'un seul mesh non éclairé (lisibles de
// nuit, rouges en chasse).

import type { Scene } from '@babylonjs/core/scene';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Bone } from '@babylonjs/core/Bones/bone';
import { Skeleton } from '@babylonjs/core/Bones/skeleton';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
// Effet de bord requis par createInstance (docs/ARCHITECTURE.md, « Imports Babylon.js »).
import '@babylonjs/core/Meshes/instancedMesh';
import { mergePainted, paintMaterials, paintOf, partKit, tone, type LoftRing, type Paint, type PaintMaterials, type Painted } from './paint';
import { furPeltTexture, hash2, smoothstep, type FurPattern } from './textures';

export type MobArchetype = 'briar' | 'mossback' | 'irontusk' | 'razorback' | 'alpha';
export type TuskMode = 'none' | 'symmetric' | 'brokenLeft' | 'brokenRight' | 'massive';
export type MobFamily = 'boar' | 'wolf' | 'bear' | 'owl' | 'snake' | 'turtle' | 'feline' | 'deer' | 'undead';
export type EliteMark = 'giantTusks' | 'blackMane' | 'paleEye' | 'rockBack' | 'mossSpikes' | 'frostClaws' | 'runeBlade';

export interface MobLook {
  family: MobFamily;
  base: string;
  accent: string;
  belly: string;
  eye: string;
  scale: number;
  elite?: EliteMark;
  detail?: 'fur' | 'spotted' | 'plain';
}

/** Un look par type du catalogue serveur (test : tests/content-models.test.ts). */
export const MOB_LOOKS: Record<string, MobLook> = {
  sanglier: { family: 'boar', base: '#6e452a', accent: '#3c2416', belly: '#8a6040', eye: '#ffb238', scale: 1 },
  'vieux-solitaire': { family: 'boar', base: '#8c867c', accent: '#5e5952', belly: '#b0aaa0', eye: '#ffcf5a', scale: 1.4, elite: 'giantTusks' },
  'loup-gris': { family: 'wolf', base: '#6c6f78', accent: '#24262c', belly: '#d2cdc2', eye: '#ffe060', scale: 1 },
  'croc-noir': { family: 'wolf', base: '#26262e', accent: '#0c0c10', belly: '#4a4650', eye: '#ff3a20', scale: 1.42, elite: 'blackMane' },
  'loup-de-brume': { family: 'wolf', base: '#6f8ab4', accent: '#2c4470', belly: '#d8e6f6', eye: '#b8f4ff', scale: 1.05 },
  'oeil-pale': { family: 'wolf', base: '#c2c8d2', accent: '#6c7686', belly: '#f2f4f6', eye: '#ffffff', scale: 1.45, elite: 'paleEye' },
  'ours-brun': { family: 'bear', base: '#64401f', accent: '#34200f', belly: '#8a6238', eye: '#ffb040', scale: 1 },
  'ours-des-falaises': { family: 'bear', base: '#a08a6c', accent: '#5e4e3a', belly: '#d2bc98', eye: '#ffd070', scale: 1.08 },
  patriarche: { family: 'bear', base: '#54483e', accent: '#d8d2c6', belly: '#8a7a68', eye: '#ffe08a', scale: 1.4, elite: 'rockBack' },
  harfang: { family: 'owl', base: '#f0eee8', accent: '#2e2b28', belly: '#f6f3ec', eye: '#ffc81e', scale: 1.2, detail: 'plain' },
  'vipere-des-roseaux': { family: 'snake', base: '#93a82c', accent: '#241a10', belly: '#f0dc86', eye: '#ffd84a', scale: 1, detail: 'plain' },
  'tortue-des-vases': { family: 'turtle', base: '#7a5a2c', accent: '#33240f', belly: '#7f9440', eye: '#ffb84a', scale: 1, detail: 'plain' },
  'vieille-ecaille': { family: 'turtle', base: '#39463a', accent: '#161c16', belly: '#6e6a48', eye: '#ff8a3a', scale: 1.4, elite: 'mossSpikes', detail: 'plain' },
  'lynx-des-neiges': { family: 'feline', base: '#c4ae8c', accent: '#6a5038', belly: '#ffffff', eye: '#9ae8ff', scale: 1, detail: 'spotted' },
  'cerf-de-givre': { family: 'deer', base: '#8a6c50', accent: '#cfe6f6', belly: '#efe6d8', eye: '#a8e0ff', scale: 1 },
  'griffe-blanche': { family: 'feline', base: '#e8f0fc', accent: '#48648e', belly: '#ffffff', eye: '#6ad0ff', scale: 1.42, elite: 'frostClaws' },
  revenant: { family: 'undead', base: '#cfc3a0', accent: '#6a4426', belly: '#8a5434', eye: '#58ffd8', scale: 1, detail: 'plain' },
  spectre: { family: 'undead', base: '#33475c', accent: '#141e2c', belly: '#7fb4b8', eye: '#b8fff2', scale: 1, detail: 'plain' },
  'roi-dechu': { family: 'undead', base: '#d8ccb0', accent: '#2a2c36', belly: '#6e1f2c', eye: '#58f0ff', scale: 1.7, elite: 'runeBlade', detail: 'plain' },
};

/** Type inconnu du client (ajouté au serveur sans look) : un sanglier plutôt que rien. */
export function mobLookFor(type: string): MobLook {
  return MOB_LOOKS[type] ?? MOB_LOOKS.sanglier;
}

export interface MobVariant {
  id: string;
  archetype: MobArchetype;
  scale: number;
  widthScale: number;
  tuskMode: TuskMode;
  hasNoseRing: boolean;
  earNotch: 'none' | 'left' | 'right';
  peltKey: string;
  baseHex: string;
  pattern: FurPattern;
  eyeHex: string;
  crestColorHex: string;
}

const ARCHETYPES: MobArchetype[] = ['briar', 'mossback', 'irontusk', 'razorback', 'alpha'];

// Variantes des sangliers ordinaires (les autres types prennent leur look).
const PELT_PALETTES: Record<MobArchetype, Array<{ base: string; crest: string; pattern: FurPattern; eye: string }>> = {
  briar: [
    { base: '#5a3a26', crest: '#2a1a10', pattern: 'shaggy', eye: '#ffb238' },
    { base: '#6e452a', crest: '#362014', pattern: 'shaggy', eye: '#ffd046' },
  ],
  mossback: [
    { base: '#4a3e2e', crest: '#4c7c3a', pattern: 'mossy', eye: '#9ae64e' },
    { base: '#42392c', crest: '#3e6e36', pattern: 'mossy', eye: '#b8e858' },
  ],
  irontusk: [
    { base: '#3c3e44', crest: '#26282e', pattern: 'armored', eye: '#ff7828' },
    { base: '#34383f', crest: '#202228', pattern: 'armored', eye: '#ff942e' },
  ],
  razorback: [
    { base: '#7d4b28', crest: '#2c180c', pattern: 'striped', eye: '#ffc238' },
    { base: '#8c5a32', crest: '#381e10', pattern: 'striped', eye: '#ffe052' },
  ],
  alpha: [
    { base: '#4e2624', crest: '#261414', pattern: 'scarred', eye: '#ff3c28' },
    { base: '#40221f', crest: '#1e1010', pattern: 'scarred', eye: '#ff5228' },
  ],
};

function fnv1a(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Traits visuels déterministes d'un individu : archétype et palette (sangliers), taille, défenses. */
export function mobVariantFor(id: string, type = 'sanglier'): MobVariant {
  const h = fnv1a(`${id}:${type}`);
  const numMatch = /\d+/.exec(id);
  const idx = numMatch ? Number(numMatch[0]) : h;
  const look = mobLookFor(type);
  const ordinaryBoar = look.family === 'boar' && !look.elite;
  const archetype: MobArchetype = ordinaryBoar ? ARCHETYPES[(idx + (h % 3)) % ARCHETYPES.length] : 'briar';
  const palettes = PELT_PALETTES[archetype];
  const pal = ordinaryBoar ? palettes[(h >>> 3) % palettes.length] : { base: look.base, crest: look.accent, pattern: 'shaggy' as FurPattern, eye: look.eye };
  const tuskModes: TuskMode[] = ['symmetric', 'brokenLeft', 'brokenRight', 'massive'];
  const tuskMode: TuskMode = look.family !== 'boar' ? 'none' : look.elite ? 'massive' : archetype === 'alpha' ? 'massive' : tuskModes[(h >>> 5) % tuskModes.length];
  const earNotches: Array<'none' | 'left' | 'right'> = ['none', 'left', 'right'];
  const earNotch = earNotches[(h >>> 8) % earNotches.length];
  const hasNoseRing = ordinaryBoar && (archetype === 'irontusk' || archetype === 'alpha' || ((h >>> 11) % 3 === 0));
  const baseScale = ordinaryBoar ? (archetype === 'alpha' ? 1.15 : archetype === 'razorback' ? 0.91 : archetype === 'mossback' ? 1.07 : 1.0) : look.scale;
  // Une élite est unique : pas de variation de taille.
  const jitter = look.elite ? 0 : (((h >>> 13) % 100) / 100 - 0.5) * 0.1;
  const scale = Number((baseScale + jitter).toFixed(3));
  const widthScale = archetype === 'razorback' ? 0.88 : archetype === 'mossback' ? 1.12 : 1.0;
  return {
    id,
    archetype,
    scale,
    widthScale,
    tuskMode,
    hasNoseRing,
    earNotch,
    peltKey: ordinaryBoar ? `${archetype}_${(h >>> 3) % palettes.length}` : `type_${type}`,
    baseHex: pal.base,
    pattern: pal.pattern,
    eyeHex: pal.eye,
    crestColorHex: pal.crest,
  };
}

export interface MobSharedAssets {
  mats: Record<'fur' | 'spotted' | 'plain', PaintMaterials>;
  eye: Mesh;
  /** Modèles déjà sculptés : le deuxième loup ne coûte que son squelette. */
  models: Map<string, Model>;
  dispose(): void;
}

/** Matériaux partagés (3 variantes de détail) et mesh source des yeux, créés une fois par scène. */
export function createMobSharedAssets(scene: Scene): MobSharedAssets {
  const mats = {
    fur: paintMaterials(scene, { key: 'fur', make: () => furPeltTexture(scene, 'neutral', '#f4f2ee', '#f4f2ee', 'shaggy') }),
    spotted: paintMaterials(scene, { key: 'spotted', make: () => furPeltTexture(scene, 'spotted', '#f6f4f0', '#3a342e', 'spotted') }),
    plain: paintMaterials(scene),
  };
  let eye = scene.getMeshByName('mobEye') as Mesh | null;
  if (!eye) {
    const mat = new StandardMaterial('mobEyeMat', scene);
    mat.disableLighting = true; // sans éclairage, seule l'émissive compte : blanche = couleur d'instance, lisible de nuit
    mat.emissiveColor = Color3.White();
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    // Pas de freeze() : gelé, un matériau d'instances ne s'affiche plus (cf. contactShadow).
    eye = CreateSphere('mobEye', { diameter: 1, segments: 5 }, scene);
    eye.material = mat;
    eye.isPickable = false;
    eye.registerInstancedBuffer('color', 4);
    eye.instancedBuffers.color = new Color4(1, 1, 1, 1);
    eye.isVisible = false; // seules les instances se dessinent
  }
  const src = eye;
  const models = new Map<string, Model>();
  return {
    mats,
    eye: src,
    models,
    dispose() {
      for (const m of models.values()) { m.lit.dispose(); m.glow?.dispose(); }
      models.clear();
      src.material?.dispose(false, false);
      src.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// ATELIER : tout est posé en coordonnées du modèle (+Z devant, sol à y = 0), puis fusionné et lié aux os.
// ---------------------------------------------------------------------------
type V3 = readonly [x: number, y: number, z: number];
interface BoneDef { name: string; parent: number; at: V3; soft: number }
interface Eye { at: V3; size: number; color?: string }
interface Model { lit: Mesh; glow: Mesh | null; bones: BoneDef[]; eyes: Eye[]; barH: number }
type Shape = Pick<Model, 'eyes' | 'barH'>;

/** Pelage : dos et ventre d'une autre teinte que les flancs, bout de la pièce teinté (selon la longueur du loft). */
interface Coat extends Paint {
  back?: Color3;
  under?: Color3;
  tip?: Color3;
  from?: number;
  to?: number;
  /** Motif : 1 = teinte du dos, -1 = teinte du ventre, selon le tour (u) et la longueur (v). Sinon, suit la normale. */
  mark?: (u: number, v: number) => number;
}

const hex = (h: string): Color3 => Color3.FromHexString(h);
const blend = (a: string, b: string, t: number): Color3 => Color3.Lerp(hex(a), hex(b), t);
const SIDES = [['l', -1], ['r', 1]] as const;
const flip = (rings: ReadonlyArray<LoftRing>, s: number): LoftRing[] => rings.map(([x, y, z, w, d]) => [x * s, y, z, w, d]);

/** Peint les pelages après fusion : dos/ventre, extrémités, et un grain par sommet qui casse l'aplat. */
function tint({ mesh, ranges }: Painted): void {
  const read = (kind: string): ArrayLike<number> => mesh.getVerticesData(kind)!;
  const [pos, nor, uv] = [read(VertexBuffer.PositionKind), read(VertexBuffer.NormalKind), read(VertexBuffer.UVKind)];
  const col = mesh.getVerticesData(VertexBuffer.ColorKind)!;
  const c = new Color3();
  for (const { start, count, paint: p } of ranges) {
    const coat: Coat = p;
    for (let i = start; i < start + count; i++) {
      const u = uv[i * 2];
      const v = uv[i * 2 + 1];
      const ny = nor[i * 3 + 1];
      const m = coat.mark ? coat.mark(u, v) : smoothstep(0.35, 0.95, ny) - smoothstep(0.15, 0.8, -ny);
      c.copyFrom(coat.color);
      if (coat.back && m > 0) Color3.LerpToRef(c, coat.back, Math.min(1, m), c);
      if (coat.under && m < 0) Color3.LerpToRef(c, coat.under, Math.min(1, -m), c);
      if (coat.tip) Color3.LerpToRef(c, coat.tip, smoothstep(coat.from ?? 0, coat.to ?? 1, v), c);
      const grain = 0.93 + 0.14 * hash2(Math.round(pos[i * 3] * 60), Math.round(pos[i * 3 + 1] * 60 + pos[i * 3 + 2] * 7), 3);
      // La lumière peinte est déjà dans la couleur du sommet : on n'en change que la teinte.
      col[i * 4] *= (c.r / Math.max(0.004, coat.color.r)) * grain;
      col[i * 4 + 1] *= (c.g / Math.max(0.004, coat.color.g)) * grain;
      col[i * 4 + 2] *= (c.b / Math.max(0.004, coat.color.b)) * grain;
    }
  }
  mesh.updateVerticesData(VertexBuffer.ColorKind, col);
  // Texture de pelage deux fois plus serrée que la longueur du loft : des poils, pas des entailles.
  mesh.setVerticesData(VertexBuffer.UVKind, Array.from(uv, (x) => x * 2));
}

function sculptor(scene: Scene, name: string) {
  const kit = partKit(scene, name);
  const stage = new TransformNode(name, scene);
  const bones: BoneDef[] = [];
  const parts = new Map<Mesh, string>();
  const find = (n: string): number => {
    const i = bones.findIndex((b) => b.name === n);
    if (i < 0) throw new Error(`${name} : os inconnu « ${n} »`);
    return i;
  };

  /** Pose une pièce sur un os, ou sur une chaîne d'os (« chest neck head ») entre lesquels elle pliera. */
  const put = (m: Mesh, p: Coat, on: string, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): Mesh => {
    parts.set(m, on);
    return kit.at(m, stage, x, y, z, p, rx, ry, rz);
  };
  const loft = (rings: ReadonlyArray<LoftRing>, p: Coat, on: string, tess = 10, square = 0): Mesh => put(kit.loft(rings, tess, square), p, on);

  // Chaque sommet suit au plus deux os voisins de sa chaîne, mélangés autour de l'articulation : ni couture ni pli franc.
  const weigh = (m: Mesh, chain: number[]): void => {
    const world = m.computeWorldMatrix(true);
    const pos = m.getVerticesData(VertexBuffer.PositionKind)!;
    const n = pos.length / 3;
    const [ids, weights] = [new Float32Array(n * 4), new Float32Array(n * 4)];
    const p = new Vector3();
    const joints = chain.slice(1).map((b, j) => {
      const [from, to] = [bones[chain[j]].at, bones[chain[Math.min(j + 2, chain.length - 1)]].at];
      const [dx, dy, dz] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      const len = Math.hypot(dx, dy, dz) || 1;
      return { at: bones[b].at, soft: bones[b].soft, dx: dx / len, dy: dy / len, dz: dz / len };
    });
    for (let i = 0; i < n; i++) {
      Vector3.TransformCoordinatesFromFloatsToRef(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], world, p);
      let a = 0;
      let w = 0;
      for (let j = 0; j < joints.length; j++) {
        const { at, soft, dx, dy, dz } = joints[j];
        const t = smoothstep(-soft, soft, (p.x - at[0]) * dx + (p.y - at[1]) * dy + (p.z - at[2]) * dz);
        if (t === 0) break;
        a = j; w = t;
        if (t < 1) break;
      }
      ids[i * 4] = chain[a]; ids[i * 4 + 1] = chain[Math.min(a + 1, chain.length - 1)];
      weights[i * 4] = 1 - w; weights[i * 4 + 1] = w;
    }
    m.setVerticesData(VertexBuffer.MatricesIndicesKind, ids);
    m.setVerticesData(VertexBuffer.MatricesWeightsKind, weights);
  };

  return {
    kit, put, loft,
    /** Os au point (x, y, z) ; `soft` = demi-longueur sur laquelle la peau se partage avec l'os parent. */
    bone(n: string, parent: string, x: number, y: number, z: number, soft = 0.07): void {
      bones.push({ name: n, parent: parent ? find(parent) : -1, at: [x, y, z], soft });
    },
    /** Défense, corne, griffe, os effilé : tube qui s'amincit le long d'un chemin. */
    spike(path: ReadonlyArray<V3>, r: number, p: Coat, on: string, tess = 5): Mesh {
      return loft(path.map(([x, y, z], i) => { const q = r * (1 - i / (path.length - 1)) ** 0.75 + 0.003; return [x, y, z, q, q]; }), p, on, tess);
    },
    /** Mèche de poils, plume ou lambeau : lame de demi-largeurs (wx, wy) de `a` vers la pointe `b`, bombée de `arch`. */
    lock(a: V3, b: V3, wx: number, wy: number, p: Coat, on: string, arch = 0.12): Mesh {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const mid = [0, 1, 2].map((i) => a[i] * 0.45 + b[i] * 0.55);
      return loft([[...a, wx * 0.8, wy * 0.8], [mid[0], mid[1] + arch * len, mid[2], wx, wy], [...b, 0.004, 0.004]], p, on, 4);
    },
    /** Petit volume ovale (truffe, orbite, oreille ronde, caillou lisse). */
    bead([x, y, z]: V3, rx: number, ry: number, rz: number, p: Coat, on: string, tess = 6): Mesh {
      return loft([[x, y, z - rz, rx * 0.35, ry * 0.35], [x, y, z - rz * 0.5, rx * 0.9, ry * 0.9], [x, y, z + rz * 0.5, rx * 0.9, ry * 0.9], [x, y, z + rz, rx * 0.35, ry * 0.35]], p, on, tess);
    },
    /** Fusionne les pièces en un mesh éclairé et un lumineux, gardés masqués : seule leur géométrie servira. */
    bake(mats: PaintMaterials): Omit<Model, 'eyes' | 'barH'> {
      for (const [m, on] of parts) weigh(m, on.split(' ').map(find));
      const luit = (m: Mesh): boolean => paintOf(m)!.finish === 'glow';
      const [shaded, bright] = [[...parts.keys()].filter((m) => !luit(m)), [...parts.keys()].filter(luit)];
      const lit = mergePainted(name, shaded, null, mats.lit)!;
      tint(lit);
      const glow = mergePainted(`${name}_lueur`, bright, null, mats.glow);
      for (const p of [lit, glow]) p?.mesh.setEnabled(false);
      stage.dispose();
      return { lit: lit.mesh, glow: glow?.mesh ?? null, bones };
    },
  };
}
type Sculptor = ReturnType<typeof sculptor>;

// ---------------------------------------------------------------------------
// FAMILLES
// ---------------------------------------------------------------------------
interface Paints { fur: Coat; pale: Coat; dark: Paint; nose: Paint; gum: Paint; horn: Coat; scar: Paint; moss: Paint; rock: Paint; iron: Paint; gold: Paint; ice: Coat }

interface Limb { hip: V3; knee: V3; foot: V3; leg: LoftRing[]; paw: LoftRing[] }

/** Paire de pattes : cuisse, jarret et pied sont trois os d'une même peau ; griffes en option sur l'avant du pied. */
function limbs(s: Sculptor, key: 'f' | 'h', { hip, knee, foot, leg, paw }: Limb, coat: Coat, sole: Coat, claws?: { paint: Coat; n: number; len: number }): void {
  for (const [side, sx] of SIDES) {
    const b = key + side;
    s.bone(`${b}1`, key === 'f' ? 'chest' : 'body', hip[0] * sx, hip[1], hip[2]);
    s.bone(`${b}2`, `${b}1`, knee[0] * sx, knee[1], knee[2], 0.06);
    s.bone(`${b}3`, `${b}2`, foot[0] * sx, foot[1], foot[2], 0.03);
    s.loft(flip(leg, sx), coat, `${b}1 ${b}2 ${b}3`, 8);
    s.loft(flip(paw, sx), sole, `${b}3`, 8, 0.3);
    const [x, , z, w] = paw[paw.length - 2];
    for (let i = 0; claws && i < claws.n; i++) {
      const cx = x * sx + ((i + 0.5) / claws.n - 0.5) * w * 1.9;
      const r = claws.len * 0.12 + 0.009;
      s.spike([[cx, 0.03 + r, z], [cx, 0.04 + r + claws.len * 0.15, z + claws.len * 0.55], [cx, 0.004, z + claws.len]], r, claws.paint, `${b}3`, 5);
    }
  }
}

/** Collerette : mèches en éventail autour d'un cou de demi-axes (rx, ry), couchées vers l'arrière. */
function ruff(s: Sculptor, [x, y, z]: V3, rx: number, ry: number, n: number, spread: number, len: number, w: number, p: Coat, on: string, back = 0.8): void {
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n - 0.5) * 2 * spread;
    const l = len * (0.85 + 0.3 * hash2(i, n, 5));
    const [sa, ca] = [Math.sin(a), Math.cos(a)];
    s.lock([x + sa * rx * 0.85, y + ca * ry * 0.85, z], [x + sa * (rx + l * 0.45), y + ca * (ry + l * 0.4), z - l * back], w * (0.5 + 0.5 * Math.abs(ca)), w * (0.35 + 0.5 * Math.abs(sa)), p, on, 0);
  }
}

/** Crête : mèches sur deux rangs le long d'une ligne (nuque, échine), couchées dans son sens ; `rise` = redressement. */
function crest(s: Sculptor, line: ReadonlyArray<V3>, n: number, len: number, w: number, p: Coat, on: string, rise = 0.35): void {
  for (let i = 0; i < n; i++) {
    const f = (i / (n - 1)) * (line.length - 1);
    const j = Math.min(line.length - 2, Math.floor(f));
    const [a, b] = [line[j], line[j + 1]];
    const d = Math.hypot(b[1] - a[1], b[2] - a[2]);
    const [ty, tz] = [(b[1] - a[1]) / d, (b[2] - a[2]) / d];
    const [x, y, z] = [(i % 2 ? 0.4 : -0.4) * w, a[1] + (b[1] - a[1]) * (f - j), a[2] + (b[2] - a[2]) * (f - j)];
    const l = len * (0.7 + 0.6 * hash2(i, n, 9)) * (1 - 0.3 * (i / n));
    s.lock([x, y + 0.04 * tz, z - 0.04 * ty], [x * 2, y + l * (ty * 0.85 - tz * rise), z + l * (tz * 0.85 + ty * rise)], w, w * 1.05, p, on, 0.1);
  }
}

/** Yeux au fond d'une orbite sombre, sous une arcade : (x, y, z) = œil droit. */
function gaze(s: Sculptor, c: Paints, [x, y, z]: V3, size: number, brow: Coat): Eye[] {
  for (const [, sx] of SIDES) {
    s.bead([x * sx * 0.95, y, z - size * 0.35], size * 0.85, size * 0.75, size * 0.7, c.dark, 'head', 5);
    s.lock([x * sx * 0.45, y + size * 0.55, z + size * 0.9], [x * sx * 1.55, y + size * 1.25, z - size * 1.3], size * 0.75, size * 0.36, brow, 'head', 0.1);
  }
  return SIDES.map(([, sx]) => ({ at: [x * sx, y, z], size }));
}

function wolf(s: Sculptor, look: MobLook, c: Paints): Shape {
  const mane = look.elite === 'blackMane';
  const pale = look.elite === 'paleEye';
  const big = mane || pale;
  s.bone('body', '', 0, 0.78, -0.15);
  s.bone('chest', 'body', 0, 0.8, 0.12, 0.2);
  s.bone('neck', 'chest', 0, 0.9, 0.42, 0.12);
  s.bone('head', 'neck', 0, 1.08, 0.64, 0.07);
  s.bone('jaw', 'head', 0, 1.04, 0.7);
  // Tronc d'un seul tenant : croupe, taille serrée, poitrail profond, encolure
  s.loft([
    [0, 0.8, -0.64, 0.05, 0.06], [0, 0.8, -0.58, 0.13, 0.14], [0, 0.79, -0.42, 0.185, 0.195], [0, 0.78, -0.18, 0.155, 0.17], [0, 0.75, 0.06, 0.21, 0.255],
    [0, 0.78, 0.26, 0.24, 0.31], [0, 0.86, 0.44, 0.215, 0.275], [0, 0.97, 0.56, 0.17, 0.2], [0, 1.08, 0.66, 0.12, 0.14],
  ], c.fur, 'body chest neck head', 12);
  // Crâne, stop marqué, long museau
  s.loft([
    [0, 1.1, 0.54, 0.1, 0.1], [0, 1.135, 0.64, 0.175, 0.15], [0, 1.135, 0.75, 0.165, 0.14], [0, 1.095, 0.85, 0.115, 0.1], [0, 1.07, 0.95, 0.086, 0.07], [0, 1.065, 1.06, 0.075, 0.058], [0, 1.065, 1.1, 0.04, 0.034],
  ], { ...c.fur, tip: hex(look.accent), from: 0.3, to: 0.6 }, 'head', 10, 0.35);
  s.loft([[0, 1.02, 0.66, 0.1, 0.055], [0, 0.995, 0.82, 0.084, 0.05], [0, 0.99, 0.96, 0.066, 0.04], [0, 1.005, 1.05, 0.038, 0.02]], c.pale, 'jaw', 8, 0.3);
  s.loft([[0, 1.03, 0.7, 0.075, 0.03], [0, 1.025, 1.04, 0.048, 0.02]], c.gum, 'jaw', 6);
  s.bead([0, 1.095, 1.09], 0.05, 0.04, 0.036, c.nose, 'head');
  const fang = big ? 0.13 : 0.085;
  for (const [, x] of SIDES) {
    s.spike([[x * 0.052, 1.04, 1.02], [x * 0.054, 1.04 - fang, 1.03]], 0.018, c.horn, 'head', 4);
    s.spike([[x * 0.045, 1.0, 0.99], [x * 0.045, 1.0 + fang * 0.8, 1.0]], 0.014, c.horn, 'jaw', 4);
    // Oreilles dressées, intérieur sombre ; l'une d'elles est déchirée chez Œil-Pâle
    const h = pale && x > 0 ? 0.12 : 0.23;
    s.loft([[x * 0.09, 1.19, 0.63, 0.075, 0.04], [x * 0.125, 1.19 + h * 0.5, 0.61, 0.056, 0.028], [x * 0.15, 1.19 + h, 0.585, 0.006, 0.006]], c.fur, 'head', 6);
    s.loft([[x * 0.095, 1.2, 0.662, 0.044, 0.014], [x * 0.137, 1.19 + h * 0.8, 0.616, 0.008, 0.006]], c.dark, 'head', 5);
    for (let i = 0; i < 3; i++) s.lock([x * 0.12, 1.1 - i * 0.05, 0.76], [x * (0.25 - i * 0.03), 1.06 - i * 0.09, 0.54 + i * 0.02], 0.03, 0.055, c.pale, 'head', 0);
  }
  const hair: Coat = mane ? { ...tone('#30303c'), tip: hex('#5c5c70'), from: 0.12, to: 0.4 } : { ...tone(pale ? '#e4eaf4' : blend(look.base, look.belly, 0.6)), tip: hex(look.accent), from: 0.12, to: 0.34 };
  ruff(s, [0, 1.0, 0.56], 0.165, 0.2, 10, 2.7, big ? 0.36 : 0.24, 0.085, hair, 'neck');
  ruff(s, [0, 0.89, 0.44], 0.21, 0.27, 10, 2.4, big ? 0.42 : 0.27, 0.1, hair, 'chest neck');
  crest(s, [[0, 1.16, 0.44], [0, 1.09, 0.26], [0, 0.99, 0.02], [0, 0.95, -0.3], [0, 0.97, -0.46]], big ? 15 : 13, big ? 0.36 : 0.24, big ? 0.075 : 0.065, mane ? hair : tone(look.accent), 'body chest', big ? 0.5 : 0.2);
  const legs: Coat = { ...c.fur, tip: hex(mane ? look.accent : look.belly), from: 0.35, to: 0.62 };
  const claws = { paint: c.dark, n: 3, len: big ? 0.1 : 0.06 };
  limbs(s, 'f', {
    hip: [0.15, 0.84, 0.3], knee: [0.165, 0.5, 0.2], foot: [0.165, 0.1, 0.26],
    leg: [[0.12, 0.93, 0.28, 0.05, 0.1], [0.15, 0.8, 0.29, 0.09, 0.15], [0.165, 0.64, 0.25, 0.082, 0.12], [0.168, 0.5, 0.21, 0.058, 0.078], [0.168, 0.34, 0.23, 0.045, 0.054], [0.168, 0.18, 0.25, 0.041, 0.046], [0.168, 0.09, 0.265, 0.05, 0.052]],
    paw: [[0.168, 0.05, 0.2, 0.05, 0.04], [0.168, 0.058, 0.28, 0.074, 0.056], [0.168, 0.048, 0.37, 0.077, 0.046], [0.168, 0.036, 0.42, 0.05, 0.03]],
  }, legs, c.pale, claws);
  limbs(s, 'h', {
    hip: [0.13, 0.82, -0.38], knee: [0.155, 0.55, -0.24], foot: [0.165, 0.1, -0.44],
    leg: [[0.1, 0.93, -0.4, 0.05, 0.12], [0.135, 0.8, -0.4, 0.095, 0.185], [0.155, 0.64, -0.33, 0.09, 0.16], [0.165, 0.5, -0.3, 0.064, 0.092], [0.168, 0.38, -0.4, 0.046, 0.058], [0.168, 0.31, -0.47, 0.043, 0.052], [0.168, 0.2, -0.46, 0.037, 0.041], [0.168, 0.09, -0.43, 0.046, 0.048]],
    paw: [[0.168, 0.05, -0.5, 0.046, 0.04], [0.168, 0.056, -0.42, 0.068, 0.054], [0.168, 0.048, -0.34, 0.07, 0.044], [0.168, 0.036, -0.29, 0.046, 0.03]],
  }, legs, c.pale, claws);
  s.bone('tail1', 'body', 0, 0.82, -0.6, 0.05);
  s.bone('tail2', 'tail1', 0, 0.68, -0.78, 0.08);
  s.bone('tail3', 'tail2', 0, 0.5, -0.92, 0.08);
  s.loft([[0, 0.83, -0.57, 0.05, 0.05], [0, 0.77, -0.68, 0.08, 0.085], [0, 0.65, -0.81, 0.11, 0.12], [0, 0.5, -0.93, 0.105, 0.11], [0, 0.37, -1.02, 0.06, 0.065], [0, 0.27, -1.07, 0.008, 0.008]], { ...c.fur, tip: hex(look.accent), from: 0.34, to: 0.58 }, 'tail1 tail2 tail3', 8);
  if (mane) for (const [z, y] of [[0.22, 0.86], [0.12, 0.8], [0.02, 0.84]]) s.lock([0.225, y + 0.09, z], [0.21, y - 0.11, z - 0.07], 0.02, 0.022, c.scar, 'chest', 0);
  const eyes = gaze(s, c, [0.105, 1.135, 0.84], big ? 0.07 : 0.06, tone(look.accent));
  if (!pale) return { barH: 1.62, eyes };
  // Œil gauche crevé : la balafre descend du front à la babine
  s.lock([-0.06, 1.28, 0.76], [-0.135, 1.03, 0.91], 0.024, 0.024, c.scar, 'head', 0);
  s.lock([-0.11, 1.22, 0.83], [-0.07, 1.05, 1.01], 0.017, 0.017, c.scar, 'head', 0);
  return { barH: 1.62, eyes: [{ ...eyes[1], size: 0.085, color: '#ffffff' }] };
}

function boar(s: Sculptor, v: MobVariant, look: MobLook, c: Paints): Shape {
  const old = look.elite === 'giantTusks';
  const kind = old ? 'old' : v.archetype;
  s.bone('body', '', 0, 0.62, -0.18);
  s.bone('chest', 'body', 0, 0.66, 0.12, 0.2);
  s.bone('neck', 'chest', 0, 0.7, 0.44, 0.12);
  s.bone('head', 'neck', 0, 0.68, 0.58, 0.08);
  s.bone('jaw', 'head', 0, 0.57, 0.72);
  s.bone('ring', 'head', 0, 0.54, 1.2);
  // Avant massif, garrot en bosse, arrière-train étroit
  const stripes = v.pattern === 'striped' ? (u: number): number => (Math.abs(((u * 12) % 2) - 1) > 0.55 && u > 0.5 ? 1 : 0) - (u > 0.12 && u < 0.38 ? 0.9 : 0) : undefined;
  s.loft([
    [0, 0.61, -0.7, 0.05, 0.07], [0, 0.62, -0.64, 0.17, 0.19], [0, 0.63, -0.46, 0.25, 0.27], [0, 0.61, -0.18, 0.275, 0.29], [0, 0.65, 0.1, 0.315, 0.365],
    [0, 0.71, 0.3, 0.33, 0.41], [0, 0.72, 0.46, 0.285, 0.35], [0, 0.69, 0.6, 0.21, 0.25],
  ], { ...c.fur, mark: stripes }, 'body chest neck head', 14);
  // Hure en coin, boutoir évasé
  s.loft([
    [0, 0.69, 0.48, 0.2, 0.2], [0, 0.7, 0.63, 0.22, 0.215], [0, 0.65, 0.79, 0.175, 0.165], [0, 0.59, 0.94, 0.122, 0.112], [0, 0.555, 1.08, 0.094, 0.086], [0, 0.545, 1.17, 0.104, 0.098], [0, 0.543, 1.195, 0.09, 0.084],
  ], c.fur, 'head', 10, 0.3);
  s.loft([[0, 0.56, 0.66, 0.14, 0.06], [0, 0.505, 0.86, 0.095, 0.055], [0, 0.475, 1.03, 0.066, 0.042], [0, 0.475, 1.11, 0.036, 0.02]], c.pale, 'jaw', 8, 0.3);
  s.loft([[0, 0.55, 0.72, 0.09, 0.03], [0, 0.505, 1.08, 0.05, 0.02]], c.gum, 'jaw', 6);
  s.loft([[0, 0.543, 1.185, 0.092, 0.086], [0, 0.543, 1.21, 0.084, 0.078]], tone(old ? '#8a6a66' : '#a06a58', 'skin'), 'head', 10);
  for (const [side, x] of SIDES) {
    s.bead([x * 0.034, 0.55, 1.205], 0.02, 0.026, 0.014, c.nose, 'head', 5);
    s.bone(`ear${side}`, 'head', x * 0.14, 0.86, 0.58);
    s.loft([[x * 0.14, 0.86, 0.58, 0.05, 0.03], [x * 0.24, 0.96, 0.53, 0.075, 0.03], [x * 0.32, 1.06, 0.46, 0.008, 0.008]], c.fur, `ear${side}`, 6);
    // Défenses recourbées sorties de la mâchoire ; celles du solitaire remontent plus haut que ses yeux
    const k = old ? 2.1 : 1.15;
    s.bone(`tusk${side}`, 'head', x * 0.075, 0.49, 1.0);
    s.spike([[x * 0.075, 0.49, 1.0], [x * (0.1 + 0.035 * k), 0.49, 1.03 + 0.02 * k], [x * (0.12 + 0.06 * k), 0.5 + 0.06 * k, 1.05 + 0.03 * k], [x * (0.12 + 0.065 * k), 0.5 + 0.15 * k, 1.04 + 0.01 * k], [x * (0.12 + 0.03 * k), 0.5 + 0.22 * k, 1.02 - 0.05 * k]], 0.022 + 0.011 * k, c.horn, `tusk${side}`, 6);
    if (old) s.spike([[x * 0.09, 0.56, 0.9], [x * 0.19, 0.58, 0.93], [x * 0.25, 0.68, 0.94], [x * 0.24, 0.79, 0.9]], 0.032, c.horn, 'head', 6);
  }
  const bristle: Coat = old ? { ...tone('#d8d4ca'), tip: hex('#f4f2ec'), from: 0.1, to: 0.3 } : { ...tone(blend(v.crestColorHex, '#120c08', 0.35)), tip: hex(v.crestColorHex), from: 0.1, to: 0.3 };
  const tall = kind === 'razorback' || kind === 'alpha' || old;
  crest(s, [[0, 0.88, 0.7], [0, 1.03, 0.5], [0, 1.11, 0.28], [0, 1.0, 0], [0, 0.9, -0.3], [0, 0.87, -0.5]], tall ? 21 : 15, tall ? 0.36 : 0.25, tall ? 0.055 : 0.065, bristle, 'body chest neck head', tall ? 0.7 : 0.35);
  ruff(s, [0, 0.67, 0.6], 0.2, 0.22, 12, 3, 0.24, 0.085, { ...c.fur, tip: blend(v.baseHex, '#120c08', 0.6), from: 0.08, to: 0.3 }, 'neck head');
  const legs: Coat = { ...c.fur, tip: blend(v.baseHex, '#120c08', 0.7), from: 0.22, to: 0.5 };
  limbs(s, 'f', {
    hip: [0.2, 0.62, 0.3], knee: [0.215, 0.37, 0.22], foot: [0.215, 0.11, 0.28],
    leg: [[0.15, 0.76, 0.3, 0.06, 0.12], [0.2, 0.62, 0.3, 0.12, 0.17], [0.215, 0.47, 0.26, 0.1, 0.13], [0.215, 0.35, 0.23, 0.074, 0.085], [0.215, 0.22, 0.25, 0.057, 0.062], [0.215, 0.11, 0.275, 0.056, 0.06]],
    paw: [[0.215, 0.115, 0.275, 0.056, 0.06], [0.215, 0.06, 0.295, 0.07, 0.08], [0.215, 0.004, 0.31, 0.078, 0.094]],
  }, legs, c.dark);
  limbs(s, 'h', {
    hip: [0.17, 0.62, -0.42], knee: [0.19, 0.39, -0.3], foot: [0.19, 0.11, -0.46],
    leg: [[0.12, 0.74, -0.43, 0.06, 0.14], [0.17, 0.6, -0.43, 0.115, 0.19], [0.19, 0.44, -0.37, 0.095, 0.15], [0.195, 0.32, -0.37, 0.066, 0.085], [0.195, 0.23, -0.45, 0.052, 0.062], [0.195, 0.11, -0.46, 0.053, 0.057]],
    paw: [[0.195, 0.115, -0.46, 0.053, 0.057], [0.195, 0.06, -0.44, 0.066, 0.076], [0.195, 0.004, -0.425, 0.074, 0.09]],
  }, legs, c.dark);
  s.bone('tail1', 'body', 0, 0.74, -0.68, 0.04);
  s.bone('tail2', 'tail1', 0, 0.6, -0.78, 0.05);
  s.loft([[0, 0.75, -0.66, 0.026, 0.026], [0, 0.66, -0.76, 0.02, 0.02], [0, 0.5, -0.8, 0.018, 0.018], [0, 0.44, -0.8, 0.045, 0.045], [0, 0.32, -0.82, 0.004, 0.004]], bristle, 'tail1 tail2', 5);

  if (kind === 'mossback') {
    // Mousse et fougères plantées dans l'échine
    for (const [x, y, z, r] of [[0.02, 1.06, 0.3, 0.17], [-0.16, 0.95, 0.12, 0.15], [0.17, 0.9, -0.08, 0.14], [-0.06, 0.9, -0.28, 0.13]] as const) s.put(s.kit.rock(r), c.moss, 'body chest', x, y, z).scaling.y = 0.5;
    for (const [x, z, a] of [[0.1, 0.2, 0.5], [-0.12, 0.24, -0.6], [0.05, -0.05, 0.2], [-0.1, -0.2, -0.3]] as const) s.lock([x, 0.95, z], [x + a * 0.3, 1.32, z - 0.14], 0.05, 0.02, tone('#6fa23c'), 'body chest', 0);
  }
  if (kind === 'irontusk') {
    // Bardé de fer : épaulières rivetées et chanfrein
    for (const [, x] of SIDES) {
      s.loft([[x * 0.3, 0.92, 0.28, 0.07, 0.17], [x * 0.36, 0.76, 0.27, 0.05, 0.2], [x * 0.36, 0.58, 0.25, 0.035, 0.15]], c.iron, 'chest', 8, 0.5);
      for (const [y, z] of [[0.86, 0.38], [0.84, 0.16], [0.66, 0.36]]) s.bead([x * 0.4, y, z], 0.022, 0.022, 0.022, c.dark, 'chest', 4);
    }
    s.loft([[0, 0.86, 0.66, 0.12, 0.025], [0, 0.77, 0.86, 0.09, 0.022], [0, 0.69, 1.0, 0.045, 0.018]], c.iron, 'head', 6, 0.4);
    s.spike([[0, 0.83, 0.78], [0, 0.95, 0.86], [0, 1.0, 0.98]], 0.045, c.iron, 'head', 5);
  }
  if (kind === 'alpha') {
    // Front d'os et vieilles balafres
    s.loft([[0, 0.9, 0.64, 0.13, 0.03], [0, 0.81, 0.82, 0.1, 0.03], [0, 0.71, 0.98, 0.04, 0.02]], c.horn, 'head', 6, 0.3);
    for (const [x, z, y] of [[0.3, 0.24, 0.84], [0.3, 0.13, 0.8], [-0.29, 0.1, 0.82]]) s.lock([x, y, z], [x * 1.04, y - 0.22, z - 0.08], 0.022, 0.026, c.scar, 'chest', 0);
  }
  if (old) {
    // Il a survécu à tous les chasseurs : hampes brisées dans l'échine
    for (const [x, y, z, rx, rz] of [[0.16, 1.05, 0.1, -0.5, -0.45], [-0.14, 1.0, -0.12, -0.7, 0.4]] as const) {
      s.put(s.kit.cyl(0.46, 0.028, 0.028, 5), tone('#6a4a2c', 'leather'), 'body chest', x, y, z, rx, 0, rz);
      s.lock([x * 1.75, y + 0.16, z - 0.12], [x * 2.05, y + 0.34, z - 0.2], 0.045, 0.02, tone('#9c2f28'), 'body chest', 0);
    }
    s.lock([0, 0.53, 0.86], [0, 0.3, 0.8], 0.06, 0.05, bristle, 'jaw', 0);
  }
  if (!old) s.put(s.kit.ring(0.11, 0.022, 8), c.gold, 'ring', 0, 0.49, 1.205, 0.3);
  return { barH: 1.5, eyes: gaze(s, c, [0.132, 0.745, 0.825], 0.064, bristle) };
}

function bear(s: Sculptor, look: MobLook, c: Paints): Shape {
  const rocky = look.elite === 'rockBack';
  s.bone('body', '', 0, 0.9, -0.2);
  s.bone('chest', 'body', 0, 0.95, 0.14, 0.24);
  s.bone('neck', 'chest', 0, 1.02, 0.5, 0.12);
  s.bone('head', 'neck', 0, 1.06, 0.74, 0.08);
  s.bone('jaw', 'head', 0, 0.96, 0.88);
  // Masse : croupe ronde, ventre bas, bosse d'épaules plus haute que la tête
  s.loft([
    [0, 0.88, -0.82, 0.08, 0.1], [0, 0.9, -0.74, 0.25, 0.27], [0, 0.93, -0.5, 0.37, 0.4], [0, 0.88, -0.16, 0.4, 0.42], [0, 0.95, 0.18, 0.41, 0.46],
    [0, 1.03, 0.4, 0.38, 0.44], [0, 1.04, 0.6, 0.3, 0.33], [0, 1.05, 0.78, 0.2, 0.22],
  ], c.fur, 'body chest neck head', 14);
  s.loft([[0, 1.07, 0.66, 0.16, 0.16], [0, 1.1, 0.78, 0.245, 0.215], [0, 1.08, 0.93, 0.225, 0.19], [0, 1.03, 1.03, 0.15, 0.125]], c.fur, 'head', 12, 0.15);
  // Museau court et clair, large truffe
  s.loft([[0, 1.02, 0.94, 0.15, 0.12], [0, 1.0, 1.08, 0.118, 0.09], [0, 0.995, 1.2, 0.1, 0.076], [0, 0.995, 1.24, 0.05, 0.04]], c.pale, 'head', 10, 0.25);
  s.bead([0, 1.045, 1.225], 0.062, 0.045, 0.045, c.nose, 'head');
  s.loft([[0, 0.95, 0.86, 0.13, 0.06], [0, 0.92, 1.04, 0.09, 0.05], [0, 0.925, 1.16, 0.06, 0.03]], c.pale, 'jaw', 8, 0.3);
  s.loft([[0, 0.955, 0.9, 0.09, 0.03], [0, 0.945, 1.15, 0.06, 0.02]], c.gum, 'jaw', 6);
  for (const [, x] of SIDES) {
    s.spike([[x * 0.06, 0.97, 1.16], [x * 0.062, 0.86, 1.18]], 0.022, c.horn, 'head', 4);
    s.spike([[x * 0.05, 0.93, 1.12], [x * 0.05, 1.01, 1.14]], 0.018, c.horn, 'jaw', 4);
    s.bead([x * 0.185, 1.29, 0.74], 0.085, 0.09, 0.045, c.fur, 'head', 8);
    s.bead([x * 0.185, 1.285, 0.775], 0.05, 0.055, 0.03, c.dark, 'head', 6);
  }
  const shag: Coat = { ...tone(look.base), tip: hex(rocky ? '#e6e0d4' : look.accent), from: 0.06, to: 0.34 };
  ruff(s, [0, 1.04, 0.7], 0.235, 0.24, 13, 2.9, 0.34, 0.12, shag, 'neck');
  ruff(s, [0, 1.02, 0.52], 0.31, 0.35, 13, 2.6, 0.36, 0.14, shag, 'chest neck');
  crest(s, [[0, 1.42, 0.5], [0, 1.45, 0.32], [0, 1.36, 0.08], [0, 1.28, -0.2]], 13, 0.34, 0.1, shag, 'body chest', 0.16);
  const legs: Coat = { ...c.fur, tip: hex(rocky ? look.base : look.accent), from: 0.3, to: 0.65 };
  const claws = { paint: c.horn, n: 4, len: rocky ? 0.19 : 0.14 };
  limbs(s, 'f', {
    hip: [0.26, 0.96, 0.36], knee: [0.3, 0.56, 0.28], foot: [0.3, 0.13, 0.35],
    leg: [[0.2, 1.12, 0.35, 0.08, 0.15], [0.27, 0.94, 0.36, 0.165, 0.22], [0.3, 0.72, 0.33, 0.155, 0.185], [0.305, 0.52, 0.3, 0.125, 0.14], [0.305, 0.32, 0.33, 0.108, 0.118], [0.305, 0.14, 0.35, 0.12, 0.13]],
    paw: [[0.305, 0.07, 0.22, 0.09, 0.06], [0.305, 0.085, 0.36, 0.145, 0.085], [0.305, 0.07, 0.5, 0.14, 0.068], [0.305, 0.05, 0.57, 0.1, 0.04]],
  }, legs, legs, claws);
  limbs(s, 'h', {
    hip: [0.24, 0.9, -0.44], knee: [0.28, 0.55, -0.32], foot: [0.28, 0.13, -0.48],
    leg: [[0.16, 1.06, -0.46, 0.08, 0.18], [0.24, 0.88, -0.46, 0.16, 0.26], [0.28, 0.66, -0.4, 0.15, 0.22], [0.285, 0.48, -0.39, 0.118, 0.145], [0.285, 0.3, -0.46, 0.1, 0.115], [0.285, 0.14, -0.48, 0.112, 0.124]],
    paw: [[0.285, 0.07, -0.62, 0.09, 0.06], [0.285, 0.082, -0.48, 0.135, 0.08], [0.285, 0.068, -0.35, 0.13, 0.062], [0.285, 0.05, -0.28, 0.09, 0.04]],
  }, legs, legs, claws);
  s.bone('tail1', 'body', 0, 1.02, -0.78, 0.04);
  s.bead([0, 1.02, -0.84], 0.09, 0.08, 0.09, c.fur, 'tail1');
  if (rocky) {
    // La montagne lui a poussé sur le dos
    for (const [x, y, z, r] of [[0.02, 1.5, 0.26, 0.24], [-0.24, 1.36, 0.06, 0.2], [0.25, 1.35, 0.12, 0.19], [0.05, 1.36, -0.16, 0.22], [-0.17, 1.27, -0.36, 0.17], [0.2, 1.24, -0.4, 0.16], [-0.22, 1.42, 0.36, 0.15]] as const) {
      s.put(s.kit.rock(r), c.rock, 'body chest', x, y, z, x * 3, z * 4, y);
      s.put(s.kit.rock(r * 0.72), c.moss, 'body chest', x * 1.05, y + r * 0.5, z - 0.02, 0, z * 3).scaling.y = 0.42;
    }
    s.spike([[0.1, 1.55, 0.2], [0.14, 1.78, 0.12], [0.16, 1.92, 0.02]], 0.11, c.rock, 'chest', 5);
    s.spike([[-0.1, 1.42, -0.08], [-0.15, 1.62, -0.18], [-0.18, 1.73, -0.27]], 0.09, c.rock, 'body chest', 5);
    for (const x of [-0.05, 0.03]) s.lock([x, 1.23, 0.98], [x + 0.06, 1.03, 1.14], 0.014, 0.016, c.scar, 'head', 0.1);
  }
  return { barH: rocky ? 2.05 : 1.85, eyes: gaze(s, c, [0.12, 1.15, 1.02], 0.072, tone(rocky ? '#2e2620' : look.accent)) };
}

function feline(s: Sculptor, look: MobLook, c: Paints): Shape {
  const ice = look.elite === 'frostClaws';
  s.bone('body', '', 0, 0.74, -0.16);
  s.bone('chest', 'body', 0, 0.74, 0.1, 0.18);
  s.bone('neck', 'chest', 0, 0.84, 0.36, 0.1);
  s.bone('head', 'neck', 0, 0.98, 0.52, 0.06);
  s.bone('jaw', 'head', 0, 0.93, 0.62);
  // Croupe haute, dos creusé, épaules saillantes
  s.loft([
    [0, 0.83, -0.58, 0.05, 0.06], [0, 0.83, -0.52, 0.14, 0.145], [0, 0.81, -0.37, 0.19, 0.2], [0, 0.75, -0.12, 0.165, 0.175], [0, 0.73, 0.1, 0.195, 0.215],
    [0, 0.76, 0.27, 0.205, 0.245], [0, 0.85, 0.4, 0.165, 0.19], [0, 0.95, 0.52, 0.125, 0.135],
  ], ice ? { ...c.fur, mark: (u, v) => (u > 0.5 && Math.sin(v * 30 + Math.abs(u - 0.75) * 14) > 0.45 ? 1 : 0) } : c.fur, 'body chest neck head', ice ? 16 : 12);
  // Tête ronde et large, museau court, truffe rose
  s.loft([[0, 0.98, 0.42, 0.1, 0.1], [0, 1.0, 0.5, 0.185, 0.165], [0, 0.99, 0.62, 0.185, 0.155], [0, 0.965, 0.7, 0.12, 0.1], [0, 0.96, 0.73, 0.05, 0.04]], c.fur, 'head', 12);
  for (const [, x] of SIDES) {
    s.bead([x * 0.045, 0.935, 0.735], 0.06, 0.045, 0.055, c.pale, 'head', 7);
    s.spike([[x * 0.05, 0.93, 0.765], [x * 0.052, ice ? 0.66 : 0.85, ice ? 0.77 : 0.775]], ice ? 0.028 : 0.014, ice ? c.ice : c.horn, 'head', 5);
    // Oreilles en pointe à longs pinceaux noirs
    s.loft([[x * 0.1, 1.11, 0.52, 0.07, 0.035], [x * 0.135, 1.2, 0.5, 0.05, 0.026], [x * 0.16, 1.3, 0.47, 0.012, 0.01]], c.fur, 'head', 6);
    s.loft([[x * 0.102, 1.12, 0.55, 0.042, 0.012], [x * 0.148, 1.25, 0.505, 0.01, 0.006]], tone(ice ? '#8fb6da' : '#8a6a60'), 'head', 5);
    s.lock([x * 0.155, 1.27, 0.48], [x * 0.19, ice ? 1.4 : 1.47, 0.42], 0.022, 0.018, ice ? tone(look.accent) : c.dark, 'head', 0);
    // Favoris qui tombent sous les joues, bout sombre
    for (let i = 0; i < 4; i++) s.lock([x * (0.15 - i * 0.02), 0.97 - i * 0.035, 0.62 - i * 0.02], [x * (0.31 - i * 0.055), 0.83 - i * 0.055, 0.5 + i * 0.015], 0.035, 0.06, { ...c.pale, tip: hex(ice ? look.accent : '#3a332c'), from: 0.14, to: 0.3 }, 'head', 0);
  }
  s.bead([0, 0.972, 0.765], 0.032, 0.022, 0.025, tone('#b86a66', 'skin'), 'head', 6);
  s.loft([[0, 0.915, 0.58, 0.09, 0.035], [0, 0.895, 0.7, 0.06, 0.03], [0, 0.9, 0.755, 0.03, 0.016]], c.pale, 'jaw', 8);
  s.loft([[0, 0.925, 0.62, 0.05, 0.016], [0, 0.915, 0.745, 0.035, 0.012]], c.gum, 'jaw', 5);
  ruff(s, [0, 0.9, 0.47], 0.14, 0.15, 9, 2.6, 0.2, 0.075, c.pale, 'neck');
  // Pattes longues finies par de larges raquettes de fourrure
  const legs: Coat = { ...c.fur, tip: hex(look.belly), from: 0.3, to: 0.6 };
  const claws = { paint: ice ? c.ice : c.dark, n: ice ? 4 : 3, len: ice ? 0.22 : 0.055 };
  limbs(s, 'f', {
    hip: [0.14, 0.8, 0.27], knee: [0.155, 0.47, 0.18], foot: [0.155, 0.1, 0.24],
    leg: [[0.1, 0.92, 0.25, 0.05, 0.09], [0.14, 0.8, 0.27, 0.09, 0.145], [0.155, 0.62, 0.24, 0.08, 0.11], [0.158, 0.46, 0.19, 0.062, 0.076], [0.158, 0.3, 0.21, 0.054, 0.06], [0.158, 0.16, 0.235, 0.056, 0.06], [0.158, 0.09, 0.245, 0.066, 0.07]],
    paw: [[0.158, 0.055, 0.16, 0.06, 0.046], [0.158, 0.066, 0.26, 0.1, 0.066], [0.158, 0.054, 0.37, 0.1, 0.054], [0.158, 0.04, 0.42, 0.066, 0.034]],
  }, legs, c.pale, claws);
  limbs(s, 'h', {
    hip: [0.13, 0.84, -0.38], knee: [0.15, 0.55, -0.22], foot: [0.16, 0.1, -0.44],
    leg: [[0.1, 0.96, -0.4, 0.05, 0.12], [0.135, 0.83, -0.4, 0.105, 0.2], [0.15, 0.66, -0.32, 0.1, 0.17], [0.16, 0.51, -0.28, 0.068, 0.095], [0.162, 0.39, -0.39, 0.052, 0.064], [0.162, 0.32, -0.47, 0.05, 0.058], [0.162, 0.2, -0.46, 0.05, 0.054], [0.162, 0.09, -0.44, 0.06, 0.064]],
    paw: [[0.162, 0.055, -0.52, 0.056, 0.046], [0.162, 0.064, -0.42, 0.092, 0.064], [0.162, 0.054, -0.32, 0.092, 0.052], [0.162, 0.04, -0.27, 0.06, 0.034]],
  }, legs, c.pale, claws);
  // Queue courte à bout noir ; longue et givrée chez Griffe-Blanche
  s.bone('tail1', 'body', 0, 0.88, -0.55, 0.04);
  s.bone('tail2', 'tail1', 0, 0.9, -0.7, 0.05);
  if (ice) {
    s.bone('tail3', 'tail2', 0, 0.8, -0.98, 0.08);
    s.loft([[0, 0.88, -0.53, 0.05, 0.05], [0, 0.88, -0.7, 0.055, 0.055], [0, 0.81, -0.95, 0.065, 0.065], [0, 0.84, -1.18, 0.08, 0.08], [0, 0.94, -1.32, 0.01, 0.01]], { ...c.fur, tip: hex(look.accent), from: 0.45, to: 0.7 }, 'tail1 tail2 tail3', 8);
    // Glace : lames sur l'échine et les épaules
    for (const [x, y, z, l] of [[0, 0.98, 0.2, 0.3], [0, 0.92, 0.02, 0.24], [0, 0.93, -0.18, 0.2], [0, 0.98, -0.36, 0.16], [0.17, 0.92, 0.26, 0.24], [-0.17, 0.92, 0.26, 0.24], [0.17, 0.9, 0.12, 0.17], [-0.17, 0.9, 0.12, 0.17]] as const) {
      s.spike([[x, y - 0.06, z], [x * 1.35, y + l * 0.55, z - l * 0.35], [x * 1.7, y + l, z - l * 0.9]], 0.045, c.ice, 'body chest', 4);
    }
  } else {
    s.loft([[0, 0.88, -0.53, 0.05, 0.05], [0, 0.9, -0.63, 0.06, 0.06], [0, 0.9, -0.74, 0.062, 0.062], [0, 0.88, -0.8, 0.02, 0.02]], { ...c.fur, tip: hex('#1c1815'), from: 0.12, to: 0.2 }, 'tail1 tail2', 7);
  }
  return { barH: 1.6, eyes: gaze(s, c, [0.082, 1.01, 0.735], ice ? 0.066 : 0.06, tone(look.accent)) };
}

function deer(s: Sculptor, look: MobLook, c: Paints): Shape {
  s.bone('body', '', 0, 1.06, -0.15);
  s.bone('chest', 'body', 0, 1.06, 0.14, 0.2);
  s.bone('neck', 'chest', 0, 1.2, 0.42, 0.14);
  s.bone('neck2', 'neck', 0, 1.5, 0.55, 0.12);
  s.bone('head', 'neck2', 0, 1.74, 0.64, 0.06);
  s.bone('jaw', 'head', 0, 1.69, 0.72);
  s.loft([
    [0, 1.1, -0.64, 0.05, 0.07], [0, 1.11, -0.58, 0.15, 0.17], [0, 1.1, -0.4, 0.2, 0.225], [0, 1.05, -0.1, 0.19, 0.215], [0, 1.04, 0.16, 0.205, 0.26],
    [0, 1.1, 0.36, 0.19, 0.26], [0, 1.26, 0.48, 0.145, 0.2], [0, 1.45, 0.55, 0.11, 0.145], [0, 1.62, 0.6, 0.092, 0.115], [0, 1.74, 0.65, 0.08, 0.09],
  ], { ...c.fur, back: blend(look.base, look.accent, 0.75) }, 'body chest neck neck2 head', 12);
  s.loft([[0, 1.75, 0.56, 0.08, 0.08], [0, 1.79, 0.65, 0.122, 0.112], [0, 1.775, 0.76, 0.112, 0.1], [0, 1.735, 0.87, 0.08, 0.076], [0, 1.705, 0.96, 0.07, 0.064], [0, 1.7, 1.0, 0.04, 0.036]], { ...c.fur, tip: hex('#4a382a'), from: 0.26, to: 0.46 }, 'head', 10, 0.25);
  s.bead([0, 1.72, 0.99], 0.048, 0.036, 0.03, c.nose, 'head');
  s.loft([[0, 1.7, 0.68, 0.075, 0.045], [0, 1.66, 0.84, 0.056, 0.036], [0, 1.65, 0.95, 0.036, 0.022]], c.pale, 'jaw', 7);
  const antler: Coat = { ...tone('#b8d4e8', 'skin'), tip: hex('#f4fcff'), from: 0.15, to: 0.6 };
  for (const [, x] of SIDES) {
    s.loft([[x * 0.09, 1.86, 0.6, 0.03, 0.022], [x * 0.19, 1.91, 0.55, 0.052, 0.02], [x * 0.29, 1.93, 0.48, 0.006, 0.006]], c.fur, 'head', 6);
    // Ramure : merrain en lyre et andouillers, pris dans le givre
    s.spike([[x * 0.05, 1.86, 0.63], [x * 0.14, 2.02, 0.55], [x * 0.28, 2.18, 0.46], [x * 0.38, 2.38, 0.46], [x * 0.39, 2.58, 0.56], [x * 0.33, 2.74, 0.68]], 0.044, antler, 'head', 6);
    s.spike([[x * 0.07, 1.9, 0.62], [x * 0.11, 1.94, 0.78], [x * 0.14, 2.06, 0.92]], 0.028, antler, 'head');
    s.spike([[x * 0.17, 2.05, 0.53], [x * 0.24, 2.1, 0.68], [x * 0.29, 2.24, 0.8]], 0.028, antler, 'head');
    s.spike([[x * 0.31, 2.22, 0.45], [x * 0.46, 2.3, 0.4], [x * 0.58, 2.46, 0.4]], 0.028, antler, 'head');
    s.spike([[x * 0.385, 2.42, 0.47], [x * 0.52, 2.54, 0.52], [x * 0.58, 2.7, 0.62]], 0.024, antler, 'head');
    s.spike([[x * 0.385, 2.52, 0.52], [x * 0.36, 2.66, 0.42], [x * 0.36, 2.8, 0.4]], 0.022, antler, 'head');
    for (const [ax, ay, az, l] of [[0.33, 2.24, 0.44, 0.16], [0.39, 2.46, 0.49, 0.14], [0.2, 2.08, 0.51, 0.12]]) s.spike([[x * ax, ay, az], [x * (ax + 0.03), ay - l, az + 0.02]], 0.026, c.ice, 'head', 4);
  }
  // Barbe et plastron de givre, miroir blanc sur la croupe
  const frost: Coat = { ...tone(look.belly), tip: hex(look.accent), from: 0.12, to: 0.34 };
  for (let i = 0; i < 7; i++) {
    const [y, z] = [1.56 - i * 0.085, 0.68 - i * 0.02];
    for (const [, x] of SIDES) s.lock([x * (0.03 + i * 0.012), y, z - 0.03], [x * (0.05 + i * 0.012), y - 0.25 - i * 0.012, z + 0.03], 0.055, 0.05, frost, i < 3 ? 'neck neck2' : 'chest neck', 0);
  }
  crest(s, [[0, 1.84, 0.54], [0, 1.6, 0.46], [0, 1.4, 0.34], [0, 1.31, 0.14], [0, 1.27, -0.12]], 14, 0.27, 0.06, tone(look.accent), 'body chest neck neck2', 0.3);
  s.loft([[0, 1.22, -0.56, 0.05, 0.04], [0, 1.12, -0.63, 0.13, 0.05], [0, 0.98, -0.62, 0.11, 0.04]], tone('#ffffff'), 'body', 8);
  const legs: Coat = { ...c.fur, tip: blend(look.base, '#241c18', 0.65), from: 0.3, to: 0.62 };
  limbs(s, 'f', {
    hip: [0.13, 1.06, 0.3], knee: [0.14, 0.62, 0.23], foot: [0.14, 0.12, 0.3],
    leg: [[0.09, 1.2, 0.28, 0.05, 0.1], [0.13, 1.04, 0.3, 0.085, 0.15], [0.14, 0.84, 0.27, 0.07, 0.1], [0.14, 0.64, 0.24, 0.05, 0.062], [0.14, 0.52, 0.255, 0.034, 0.038], [0.14, 0.3, 0.27, 0.029, 0.032], [0.14, 0.17, 0.285, 0.036, 0.038], [0.14, 0.12, 0.3, 0.034, 0.036]],
    paw: [[0.14, 0.13, 0.3, 0.034, 0.036], [0.14, 0.07, 0.325, 0.046, 0.052], [0.14, 0.004, 0.345, 0.052, 0.066]],
  }, legs, c.dark);
  limbs(s, 'h', {
    hip: [0.13, 1.08, -0.42], knee: [0.145, 0.76, -0.26], foot: [0.145, 0.12, -0.5],
    leg: [[0.09, 1.22, -0.43, 0.05, 0.13], [0.135, 1.06, -0.43, 0.1, 0.2], [0.145, 0.88, -0.35, 0.088, 0.15], [0.148, 0.72, -0.31, 0.056, 0.08], [0.148, 0.6, -0.43, 0.038, 0.048], [0.148, 0.53, -0.53, 0.036, 0.044], [0.148, 0.32, -0.52, 0.029, 0.032], [0.148, 0.12, -0.5, 0.034, 0.036]],
    paw: [[0.148, 0.13, -0.5, 0.034, 0.036], [0.148, 0.07, -0.475, 0.046, 0.052], [0.148, 0.004, -0.455, 0.052, 0.066]],
  }, legs, c.dark);
  s.bone('tail1', 'body', 0, 1.2, -0.62, 0.04);
  s.loft([[0, 1.21, -0.6, 0.04, 0.04], [0, 1.14, -0.7, 0.05, 0.04], [0, 1.02, -0.73, 0.006, 0.006]], tone('#ffffff'), 'tail1', 6);
  return { barH: 2.95, eyes: gaze(s, c, [0.105, 1.81, 0.76], 0.06, c.fur) };
}

function turtle(s: Sculptor, look: MobLook, c: Paints): Shape {
  const old = look.elite === 'mossSpikes';
  const skin: Coat = { ...tone(look.belly, 'leather'), back: blend(look.belly, look.accent, 0.55), under: blend(look.belly, '#e8dca0', 0.5) };
  s.bone('body', '', 0, 0.36, 0);
  s.bone('neck', 'body', 0, 0.36, 0.52, 0.07);
  s.bone('head', 'neck', 0, 0.45, 0.8, 0.05);
  s.bone('jaw', 'head', 0, 0.42, 0.85);
  // Carapace : bord évasé, dôme, écailles hexagonales en relief
  s.loft([[0, 0.22, 0, 0.42, 0.52], [0, 0.29, 0, 0.6, 0.72], [0, 0.35, 0, 0.625, 0.75], [0, 0.4, -0.01, 0.56, 0.67], [0, 0.55, -0.02, 0.46, 0.56], [0, 0.68, -0.03, 0.31, 0.39], [0, 0.755, -0.03, 0.16, 0.21], [0, 0.78, -0.03, 0.03, 0.04]],
    { ...tone(look.accent, 'leather'), tip: blend(look.base, look.accent, 0.4), from: 0.32, to: 0.5 }, 'body', 18);
  const scute = (nx: number, nz: number, d: number, p: Coat): void => {
    const ny = Math.sqrt(1 - nx * nx - nz * nz);
    const tilt = Math.atan2(Math.hypot(nx / 0.55, nz / 0.67), ny / 0.44); // couchée sur la normale du dôme
    s.put(s.kit.cyl(0.075, d * 0.55, d, 6), p, 'body', nx * 0.55, 0.335 + ny * 0.44, -0.02 + nz * 0.67, tilt, Math.atan2(nx / 0.55, nz / 0.67));
  };
  const plate = (i: number): Coat => tone(blend(look.base, old ? '#6e8a5c' : '#c79a4c', 0.25 + 0.35 * hash2(i, 2, 4)), 'leather');
  for (let i = 0; i < 5; i++) scute(0, 0.8 - i * 0.4, i === 2 ? 0.36 : 0.32, plate(i));
  for (const [j, [, x]] of SIDES.entries()) {
    for (let i = 0; i < 4; i++) scute(x * (i === 0 || i === 3 ? 0.5 : 0.62), 0.63 - i * 0.42, 0.3, plate(5 + i + j * 4));
    for (let i = 0; i < 7; i++) {
      const a = 0.35 + (i / 6) * 2.45;
      s.lock([x * Math.sin(a) * 0.56, 0.36, Math.cos(a) * 0.68], [x * Math.sin(a) * 0.73, 0.29, Math.cos(a) * 0.87], 0.1, 0.045, tone(blend(look.accent, look.belly, 0.45), 'leather'), 'body', 0.1);
    }
  }
  s.loft([[0, 0.2, -0.44, 0.3, 0.05], [0, 0.18, 0, 0.42, 0.06], [0, 0.2, 0.46, 0.3, 0.05]], tone(blend(look.belly, '#d8c88a', 0.5), 'leather'), 'body', 8);
  // Cou plissé, tête de tortue hargneuse à bec crochu
  s.loft([[0, 0.34, 0.34, 0.15, 0.13], [0, 0.36, 0.5, 0.14, 0.125], [0, 0.4, 0.64, 0.125, 0.115], [0, 0.45, 0.78, 0.12, 0.11]], skin, 'body neck head', 10);
  s.loft([[0, 0.46, 0.7, 0.1, 0.09], [0, 0.49, 0.79, 0.165, 0.125], [0, 0.49, 0.92, 0.16, 0.115], [0, 0.47, 1.03, 0.115, 0.09]], skin, 'head', 10, 0.25);
  s.loft([[0, 0.475, 0.98, 0.12, 0.09], [0, 0.455, 1.08, 0.08, 0.07], [0, 0.42, 1.14, 0.035, 0.05], [0, 0.37, 1.15, 0.008, 0.012]], tone('#c9b277', 'skin'), 'head', 8, 0.3);
  s.loft([[0, 0.41, 0.8, 0.12, 0.04], [0, 0.39, 0.96, 0.095, 0.036], [0, 0.39, 1.07, 0.045, 0.02]], skin, 'jaw', 8, 0.2);
  s.loft([[0, 0.43, 0.84, 0.07, 0.015], [0, 0.415, 1.04, 0.04, 0.012]], c.gum, 'jaw', 5);
  const claws = tone('#d8c48e', 'skin');
  for (const [key, z, dz] of [['f', 0.42, 0.06], ['h', -0.42, -0.02]] as const) for (const [side, x] of SIDES) {
    const b = `${key}${side}1`;
    s.bone(b, 'body', x * 0.42, 0.32, z);
    s.loft(flip([[0.34, 0.36, z, 0.11, 0.13], [0.5, 0.33, z + dz * 0.5, 0.13, 0.15], [0.62, 0.21, z + dz, 0.115, 0.125], [0.67, 0.08, z + dz * 1.5, 0.115, 0.125], [0.68, 0.004, z + dz * 1.7, 0.125, 0.145]], x), skin, b, 9);
    for (let i = 0; i < 4; i++) { const cx = x * (0.68 + (i - 1.5) * 0.058); s.spike([[cx, 0.05, z + dz * 1.7 + 0.08], [cx, 0.05, z + dz * 1.7 + 0.17], [cx, 0.004, z + dz * 1.7 + 0.23]], 0.028, claws, b, 4); }
    for (let i = 0; i < 2; i++) s.lock([x * (0.6 + i * 0.05), 0.31 - i * 0.12, z + dz], [x * (0.73 + i * 0.04), 0.29 - i * 0.12, z + dz - 0.05], 0.05, 0.05, skin, b, 0);
  }
  s.bone('tail1', 'body', 0, 0.3, -0.66, 0.05);
  s.loft([[0, 0.3, -0.56, 0.09, 0.08], [0, 0.25, -0.76, 0.065, 0.06], [0, 0.16, -0.94, 0.035, 0.035], [0, 0.1, -1.08, 0.006, 0.006]], skin, 'tail1', 7);
  for (let i = 0; i < 3; i++) s.spike([[0, 0.33 - i * 0.05, -0.68 - i * 0.12], [0, 0.4 - i * 0.06, -0.76 - i * 0.12]], 0.035, claws, 'tail1', 4);
  if (old) {
    // Si vieille qu'un marais pousse sur son dos : pics, mousse, champignons qui luisent
    for (const [nx, nz, l] of [[0, 0.62, 0.24], [0, 0.2, 0.32], [0, -0.22, 0.32], [0, -0.62, 0.24], [0.42, 0.42, 0.22], [-0.42, 0.42, 0.22], [0.5, -0.05, 0.24], [-0.5, -0.05, 0.24], [0.42, -0.48, 0.2], [-0.42, -0.48, 0.2]]) {
      const [x, y, z] = [nx * 0.55, 0.335 + Math.sqrt(1 - nx * nx - nz * nz) * 0.44, -0.02 + nz * 0.67];
      s.spike([[x, y, z], [x + nx * l * 0.7, y + l * 0.62, z - l * 0.2], [x + nx * l * 0.9, y + l, z - l * 0.55]], 0.075, { ...c.horn, color: hex('#8c8468'), tip: hex('#e4dcc0'), from: 0.1, to: 0.32 }, 'body', 5);
    }
    for (const [x, y, z, r] of [[0.22, 0.66, 0.18, 0.17], [-0.26, 0.62, -0.18, 0.18], [0.24, 0.62, -0.3, 0.15], [-0.2, 0.66, 0.26, 0.14], [0, 0.76, -0.02, 0.14]] as const) s.put(s.kit.rock(r), c.moss, 'body', x, y, z, 0, x * 9).scaling.y = 0.45;
    const cap = tone('#7ff0c0', 'glow');
    for (const [x, y, z, h] of [[0.3, 0.64, 0.02, 0.2], [0.36, 0.6, 0.1, 0.13], [-0.3, 0.64, 0.1, 0.17], [-0.16, 0.7, -0.4, 0.2], [-0.25, 0.64, -0.42, 0.13]] as const) {
      s.put(s.kit.cyl(h, 0.022, 0.034, 5), tone('#d8d2b8'), 'body', x, y + h / 2, z);
      s.put(s.kit.cyl(h * 0.4, 0.02, h * 0.95, 7), cap, 'body', x, y + h * 1.12, z);
    }
    for (const [x, z] of [[0.1, 0.4], [-0.08, -0.55], [0.32, -0.14]] as const) for (let i = 0; i < 3; i++) s.lock([x, 0.66, z], [x + (i - 1) * 0.14, 0.98 - Math.abs(i - 1) * 0.08, z - 0.06], 0.03, 0.02, tone('#7f9c40'), 'body', 0);
  }
  return { barH: old ? 1.35 : 1.15, eyes: gaze(s, c, [0.115, 0.545, 0.975], 0.056, skin) };
}

function snake(s: Sculptor, look: MobLook, c: Paints): Shape {
  // Au repos droite comme un i ; ce sont ses os qui la lovent
  const n = 8;
  s.bone('body', '', 0, 0.13, 0, 0.1);
  for (let i = 1; i <= n; i++) s.bone(`seg${i}`, i > 1 ? `seg${i - 1}` : 'body', 0, 0.13 - i * 0.008, -0.1 - i * 0.28, 0.12);
  s.bone('neck', 'body', 0, 0.2, 0.12, 0.09);
  s.bone('neck2', 'neck', 0, 0.52, 0.2, 0.1);
  s.bone('head', 'neck2', 0, 0.86, 0.2, 0.06);
  s.bone('jaw', 'head', 0, 0.86, 0.24);
  // Ventre clair (u = 0,25), dos foncé (u = 0,75) semé de losanges
  const scales: Coat = { ...tone(look.base, 'skin'), back: blend(look.base, look.accent, 0.45), under: hex(look.belly), mark: (u) => smoothstep(0.2, 0.08, Math.abs(u - 0.75)) - smoothstep(0.17, 0.1, Math.abs(u - 0.25)) };
  const girth = (t: number): number => 0.012 + 0.15 * Math.sin(Math.min(1, t * 1.35) * Math.PI * 0.5) ** 0.8;
  const rings: LoftRing[] = [];
  for (let i = 0; i <= 22; i++) { const t = i / 22; const r = girth(t); rings.push([0, 0.01 + r, -2.5 + t * 2.45, r * 1.08, r]); }
  // Cou dressé : coiffe évasée, plate, puis nuque fine
  rings.push([0, 0.18, 0.09, 0.155, 0.145], [0, 0.3, 0.2, 0.14, 0.125], [0, 0.42, 0.235, 0.17, 0.1], [0, 0.55, 0.22, 0.29, 0.068], [0, 0.68, 0.195, 0.32, 0.056], [0, 0.79, 0.18, 0.22, 0.06], [0, 0.88, 0.18, 0.11, 0.075]);
  const chain = Array.from({ length: n }, (_, i) => `seg${n - i}`).join(' ');
  s.loft(rings, scales, `${chain} body neck neck2 head`, 12);
  const spot = tone(look.accent, 'skin');
  for (let i = 0; i < 11; i++) {
    const t = 0.1 + i * 0.082;
    const [r, z] = [girth(t), -2.5 + t * 2.45];
    s.loft([[0, r * 1.95 + 0.01, z - 0.11, 0.004, 0.01], [0, r * 1.84 + 0.01, z, r * 0.62, r * 0.21], [0, r * 1.95 + 0.01, z + 0.11, 0.004, 0.01]], spot, `${chain} body`, 8);
    for (const [, x] of SIDES) s.bead([x * r * 1.02, r * 1.05, z + 0.1], 0.012, r * 0.3, 0.035, spot, `${chain} body`, 4);
  }
  // Ocelles au dos de la coiffe
  for (const [, x] of SIDES) { s.bead([x * 0.15, 0.66, 0.146], 0.066, 0.085, 0.02, tone(look.belly), 'neck2'); s.bead([x * 0.15, 0.66, 0.128], 0.036, 0.052, 0.016, c.dark, 'neck2'); }
  // Tête en fer de lance, cornes, crochets
  const skull: Coat = { ...tone(look.base, 'skin'), back: hex(look.accent), under: hex(look.belly) };
  s.loft([[0, 0.89, 0.09, 0.07, 0.05], [0, 0.915, 0.18, 0.165, 0.085], [0, 0.915, 0.29, 0.16, 0.08], [0, 0.89, 0.42, 0.1, 0.06], [0, 0.875, 0.53, 0.07, 0.046], [0, 0.87, 0.57, 0.03, 0.02]], skull, 'head', 10, 0.2);
  s.loft([[0, 0.845, 0.16, 0.12, 0.03], [0, 0.835, 0.32, 0.11, 0.028], [0, 0.835, 0.5, 0.055, 0.02]], { ...tone(look.belly, 'skin') }, 'jaw', 8);
  s.loft([[0, 0.865, 0.2, 0.1, 0.012], [0, 0.852, 0.48, 0.045, 0.01]], c.gum, 'jaw', 6);
  for (const [, x] of SIDES) {
    s.spike([[x * 0.045, 0.86, 0.5], [x * 0.047, 0.8, 0.52], [x * 0.047, 0.745, 0.5]], 0.014, c.horn, 'head', 4);
    s.spike([[x * 0.1, 0.97, 0.27], [x * 0.14, 1.04, 0.2], [x * 0.17, 1.12, 0.08]], 0.032, c.horn, 'head', 5);
    s.spike([[x * 0.004, 0.858, 0.5], [x * 0.006, 0.855, 0.66], [x * 0.035, 0.85, 0.76]], 0.009, tone('#e02848', 'skin'), 'jaw', 3);
  }
  return { barH: 1.35, eyes: gaze(s, c, [0.122, 0.95, 0.36], 0.058, skull) };
}

function owl(s: Sculptor, look: MobLook, c: Paints): Shape {
  s.bone('body', '', 0, 1.3, 0);
  s.bone('head', 'body', 0, 1.6, 0.06, 0.06);
  s.bone('jaw', 'head', 0, 1.58, 0.24);
  // Corps en goutte, plastron blanc, dos barré
  s.loft([[0, 0.98, -0.2, 0.05, 0.05], [0, 1.05, -0.13, 0.15, 0.13], [0, 1.18, -0.05, 0.225, 0.2], [0, 1.34, 0.01, 0.25, 0.225], [0, 1.5, 0.04, 0.21, 0.19], [0, 1.62, 0.05, 0.15, 0.14]], c.pale, 'body head', 12);
  const barred: Coat = { ...tone(look.base), tip: hex(look.accent), from: 0.1, to: 0.17 };
  for (let row = 0; row < 4; row++) for (let i = 0; i < 8; i++) {
    const a = ((i + (row % 2) * 0.5) / 8) * TAU;
    const r = [0.2, 0.235, 0.225, 0.18][row];
    const [x, y, z] = [Math.sin(a) * r, 1.54 - row * 0.12, 0.035 - row * 0.035 + Math.cos(a) * r * 0.88];
    s.lock([x * 0.9, y, z * 0.9], [x * 1.12, y - 0.19, z * 1.08 - 0.02], 0.082 * (0.35 + 0.65 * Math.abs(Math.cos(a))), 0.082 * (0.35 + 0.65 * Math.abs(Math.sin(a))), barred, 'body', 0);
  }
  // Grosse tête ronde, disques faciaux, aigrettes, bec crochu
  s.loft([[0, 1.68, -0.16, 0.08, 0.08], [0, 1.71, -0.1, 0.2, 0.18], [0, 1.72, 0.04, 0.265, 0.235], [0, 1.7, 0.16, 0.235, 0.205], [0, 1.68, 0.22, 0.12, 0.11]], c.pale, 'head', 14);
  for (let i = 0; i < 9; i++) { const a = (i / 9 - 0.5) * 4.4; s.lock([Math.sin(a) * 0.2, 1.72 + Math.cos(a) * 0.17, 0.06], [Math.sin(a) * 0.25, 1.72 + Math.cos(a) * 0.22, -0.1], 0.06, 0.05, barred, 'head', 0); }
  for (const [, x] of SIDES) {
    s.put(s.kit.cyl(0.05, 0.15, 0.25, 10), tone(blend(look.accent, look.base, 0.45)), 'head', x * 0.105, 1.7, 0.2, Math.PI / 2, 0, 0);
    s.put(s.kit.cyl(0.055, 0.13, 0.19, 10), c.pale, 'head', x * 0.105, 1.7, 0.21, Math.PI / 2, 0, 0);
    s.lock([x * 0.05, 1.8, 0.22], [x * 0.27, 1.95, 0.04], 0.05, 0.03, tone(look.accent), 'head', 0.05);
    s.lock([x * 0.1, 1.84, 0.13], [x * 0.3, 2.06, -0.04], 0.045, 0.03, c.fur, 'head', 0.05);
  }
  s.spike([[0, 1.69, 0.22], [0, 1.66, 0.32], [0, 1.58, 0.33]], 0.045, tone('#2a2622', 'metal'), 'head', 6);
  // Ailes : bras puis main, chacun avec ses rémiges ; les plumes sont des lames plates en éventail
  const quill = (on: string, x: number, y: number, z: number, yaw: number, len: number, w: number, p: Coat): void => {
    s.put(s.kit.loft([[0, 0, 0, w * 0.4, 0.014], [0, 0.012, len * 0.3, w, 0.016], [0, 0, len * 0.75, w * 0.95, 0.012], [0, -0.03, len, w * 0.2, 0.004]], 4), p, on, x, y, z, 0.03, yaw);
  };
  const primary: Coat = { ...tone(look.base), back: hex(look.accent), mark: (_, v) => (Math.sin(v * 26) > 0.3 ? 0.9 : 0), tip: hex(look.accent), from: 0.42, to: 0.6 };
  const covert: Coat = { ...tone(look.base), tip: hex(look.accent), from: 0.2, to: 0.34 };
  for (const [side, x] of SIDES) {
    const [w1, w2] = [`w${side}1`, `w${side}2`];
    s.bone(w1, 'body', x * 0.2, 1.48, 0.02);
    s.bone(w2, w1, x * 0.62, 1.53, 0.04, 0.06);
    s.put(s.kit.loft([[0, 0, 0, 0.09, 0.06], [0, 0.03, 0.22, 0.1, 0.05], [0, 0.05, 0.44, 0.07, 0.042]], 7), c.fur, w1, x * 0.17, 1.48, 0.02, 0, x * 1.52);
    s.put(s.kit.loft([[0, 0, 0, 0.07, 0.042], [0, 0.01, 0.2, 0.055, 0.034], [0, 0, 0.4, 0.02, 0.014]], 6), c.fur, w2, x * 0.6, 1.53, 0.04, 0, x * 1.65);
    for (let i = 0; i < 7; i++) quill(w2, x * (0.64 + i * 0.055), 1.525 - i * 0.002, 0.02 - i * 0.006, x * (2.75 - i * 0.2), 0.62 - Math.abs(i - 4) * 0.035, 0.062, primary);
    for (let i = 0; i < 5; i++) quill(w1, x * (0.24 + i * 0.09), 1.5 + i * 0.005, -0.01, x * (3.1 - i * 0.06), 0.44 + i * 0.03, 0.07, primary);
    for (let i = 0; i < 5; i++) quill(w1, x * (0.24 + i * 0.09), 1.53 + i * 0.006, 0.02, x * (3.05 - i * 0.08), 0.27, 0.062, covert);
    for (let i = 0; i < 4; i++) quill(w2, x * (0.66 + i * 0.075), 1.55, 0.03, x * (2.7 - i * 0.22), 0.28, 0.055, covert);
    // Culottes de plume et serres
    const f = `h${side}1`;
    s.bone(f, 'body', x * 0.1, 1.1, 0.02);
    s.loft(flip([[0.1, 1.16, 0, 0.09, 0.1], [0.11, 1.02, 0.02, 0.085, 0.09], [0.115, 0.9, 0.03, 0.04, 0.045]], x), c.pale, f, 7);
    for (const [dx, dz] of [[-0.045, 0.09], [0, 0.11], [0.045, 0.09], [0, -0.09]]) s.spike([[x * 0.115 + dx * 0.4, 0.9, 0.03 + dz * 0.2], [x * 0.115 + dx, 0.87, 0.03 + dz], [x * 0.115 + dx * 1.2, 0.79, 0.03 + dz * 1.15]], 0.026, c.dark, f, 4);
  }
  s.bone('tail1', 'body', 0, 1.06, -0.16, 0.05);
  for (let i = 0; i < 5; i++) quill('tail1', (i - 2) * 0.035, 1.07 - Math.abs(i - 2) * 0.012, -0.14, Math.PI + (i - 2) * 0.2, 0.42, 0.06, primary);
  return { barH: 2.25, eyes: SIDES.map(([, x]) => ({ at: [x * 0.1, 1.71, 0.24], size: 0.088 })) };
}

/** Crâne décharné centré en (0, y, z), à l'échelle k : orbites creuses, pommettes, dents ; la mâchoire est un os. */
function skull(s: Sculptor, c: Paints, bone: Coat, y: number, z: number, k: number): Eye[] {
  const r = (rings: LoftRing[]): LoftRing[] => rings.map(([x, dy, dz, w, d]) => [x * k, y + dy * k, z + dz * k, w * k, d * k]);
  s.bone('jaw', 'head', 0, y - 0.11 * k, z);
  s.loft(r([[0, 0.01, -0.17, 0.07, 0.07], [0, 0.015, -0.12, 0.145, 0.145], [0, 0.015, 0, 0.172, 0.165], [0, 0.005, 0.09, 0.156, 0.14], [0, 0, 0.14, 0.125, 0.105], [0, -0.005, 0.155, 0.07, 0.06]]), bone, 'head', 10, 0.15);
  s.loft(r([[0, -0.1, 0.03, 0.105, 0.05], [0, -0.115, 0.13, 0.092, 0.05], [0, -0.11, 0.18, 0.06, 0.038]]), bone, 'head', 8, 0.3);
  s.loft(r([[0, -0.17, -0.01, 0.105, 0.045], [0, -0.2, 0.09, 0.09, 0.04], [0, -0.195, 0.165, 0.055, 0.032]]), bone, 'jaw', 8, 0.35);
  s.loft(r([[0, -0.145, 0.03, 0.075, 0.02], [0, -0.155, 0.15, 0.05, 0.018]]), c.nose, 'head', 6);
  for (let i = -2; i <= 2; i++) {
    const [tx, tz] = [i * 0.026 * k, z + (0.178 - Math.abs(i) * 0.012) * k];
    s.put(s.kit.box(0.02 * k, 0.034 * k, 0.016 * k), c.horn, 'head', tx, y - 0.148 * k, tz);
    s.put(s.kit.box(0.02 * k, 0.03 * k, 0.016 * k), c.horn, 'jaw', tx, y - 0.172 * k, tz - 0.008 * k);
  }
  s.spike([[0, y - 0.03 * k, z + 0.165 * k], [0, y - 0.075 * k, z + 0.182 * k]], 0.022 * k, c.nose, 'head', 4);
  for (const [, x] of SIDES) {
    s.bead([x * 0.066 * k, y - 0.012 * k, z + 0.14 * k], 0.052 * k, 0.05 * k, 0.032 * k, c.nose, 'head', 8);
    s.lock([x * 0.015 * k, y + 0.035 * k, z + 0.17 * k], [x * 0.155 * k, y + 0.05 * k, z + 0.09 * k], 0.028 * k, 0.016 * k, bone, 'head', 0.1);
    s.bead([x * 0.112 * k, y - 0.06 * k, z + 0.1 * k], 0.036 * k, 0.03 * k, 0.05 * k, bone, 'head', 6);
  }
  return SIDES.map(([, x]) => ({ at: [x * 0.066 * k, y - 0.012 * k, z + 0.16 * k], size: 0.056 * k }));
}

/** Os du bassin, du buste et des jambes communs au revenant et au roi : [hanche, genou, cheville]. */
function biped(s: Sculptor, pelvis: number, chest: number, head: number, [hip, knee, foot]: readonly [V3, V3, V3]): void {
  s.bone('body', '', 0, pelvis, 0);
  s.bone('chest', 'body', 0, chest, 0, 0.09);
  s.bone('head', 'chest', 0, head, 0.03, 0.05);
  for (const [side, x] of SIDES) {
    s.bone(`l${side}1`, 'body', hip[0] * x, hip[1], hip[2]);
    s.bone(`l${side}2`, `l${side}1`, knee[0] * x, knee[1], knee[2], 0.03);
    s.bone(`l${side}3`, `l${side}2`, foot[0] * x, foot[1], foot[2], 0.03);
  }
}

/** Pans de tissu déchirés : bandes de longueurs inégales pendues entre x0 et x1, qui plient avec leur chaîne d'os. */
function rags(s: Sculptor, x0: number, x1: number, n: number, top: V3, bottom: V3, w: number, p: Coat, on: string): void {
  for (let i = 0; i < n; i++) {
    const f = n > 1 ? i / (n - 1) : 0.5;
    const x = x0 + (x1 - x0) * f;
    const cut = 0.72 + 0.28 * hash2(i, n, Math.round(w * 100));
    const at = (t: number): [number, number, number] => [x * (1 + (bottom[0] - 1) * t), top[1] + (bottom[1] - top[1]) * t * cut, top[2] + (bottom[2] - top[2]) * t * cut];
    s.loft([[...at(0), w * 0.9, 0.014], [...at(0.35), w * 1.05, 0.014], [...at(0.7), w, 0.012], [...at(0.86), w * 0.55, 0.01], [...at(1), w * 0.12, 0.005]], p, on, 4);
  }
}

function revenant(s: Sculptor, look: MobLook, c: Paints): Shape {
  const bone: Coat = { ...tone(look.base, 'skin'), under: hex('#8c7a58') };
  const rust: Coat = { ...tone(look.belly, 'metal'), back: hex('#a87a50'), under: hex('#4a2c1e') };
  const cloth: Coat = { ...tone('#5a2226'), tip: hex('#2a1214'), from: 0.2, to: 0.5 };
  biped(s, 0.94, 1.16, 1.52, [[0.11, 0.92, 0], [0.13, 0.51, 0.06], [0.135, 0.1, -0.01]]);
  // Colonne, bassin, cage thoracique ouverte sur du noir
  s.loft([[0, 0.9, -0.02, 0.055, 0.055], [0, 1.02, -0.04, 0.042, 0.046], [0, 1.16, -0.045, 0.045, 0.05], [0, 1.4, -0.03, 0.045, 0.05], [0, 1.58, 0, 0.045, 0.05]], bone, 'body chest head', 7);
  s.bead([0, 0.94, 0], 0.17, 0.09, 0.1, bone, 'body', 8);
  s.loft([[0, 1.1, 0, 0.09, 0.06], [0, 1.22, 0.01, 0.15, 0.1], [0, 1.37, 0.005, 0.155, 0.105], [0, 1.47, 0, 0.09, 0.07]], c.nose, 'chest', 8);
  for (const [y, d, tilt] of [[1.15, 0.27, 0.22], [1.225, 0.335, 0.18], [1.3, 0.36, 0.14], [1.375, 0.35, 0.1], [1.445, 0.28, 0.06]]) s.put(s.kit.ring(d, 0.034, 7), bone, 'chest', 0, y, 0.005, tilt).scaling.set(1, 1.3, 0.72);
  s.loft([[0, 1.47, 0.09, 0.03, 0.016], [0, 1.32, 0.135, 0.026, 0.016], [0, 1.2, 0.125, 0.012, 0.012]], bone, 'chest', 6);
  s.bone('cape1', 'chest', 0, 1.42, -0.13, 0.05);
  s.bone('cape2', 'cape1', 0, 1.05, -0.2, 0.12);
  s.bone('tab', 'body', 0, 0.96, 0.1, 0.05);
  rags(s, -0.17, 0.17, 5, [0, 1.48, -0.11], [1.5, 0.42, -0.3], 0.062, cloth, 'chest cape1 cape2');
  rags(s, -0.1, 0.1, 3, [0, 0.97, 0.115], [1.2, 0.42, 0.16], 0.05, cloth, 'body tab');
  rags(s, -0.1, 0.1, 3, [0, 0.97, -0.115], [1.3, 0.5, -0.18], 0.05, cloth, 'body');
  s.loft([[0, 1.02, 0, 0.165, 0.115], [0, 0.95, 0, 0.18, 0.13]], tone('#4a3020', 'leather'), 'body', 9, 0.2);
  s.bead([0, 0.985, 0.13], 0.04, 0.04, 0.02, c.gold, 'body');
  // Haillons d'armure : demi-plastron, une seule épaulière, baudrier
  s.loft([[0.05, 1.5, 0.075, 0.085, 0.03], [0.075, 1.38, 0.125, 0.115, 0.035], [0.07, 1.25, 0.135, 0.1, 0.03], [0.04, 1.13, 0.11, 0.05, 0.02]], rust, 'chest', 8, 0.3);
  s.loft([[-0.17, 1.5, 0.06, 0.03, 0.02], [-0.02, 1.3, 0.16, 0.034, 0.02], [0.13, 1.06, 0.13, 0.03, 0.02]], tone('#4a3020', 'leather'), 'chest', 6);
  s.loft([[0.17, 1.56, 0, 0.05, 0.07], [0.235, 1.545, 0, 0.105, 0.125], [0.29, 1.46, 0, 0.115, 0.14], [0.31, 1.36, 0, 0.09, 0.115]], rust, 'chest', 9, 0.2);
  s.spike([[0.27, 1.54, 0], [0.33, 1.66, -0.01], [0.36, 1.74, -0.02]], 0.035, rust, 'chest', 5);
  // Tête, casque rouillé, une corne brisée
  const eyes = skull(s, c, bone, 1.72, 0.01, 1);
  s.loft([[0, 1.735, -0.012, 0.19, 0.188], [0, 1.8, -0.012, 0.184, 0.18], [0, 1.875, -0.012, 0.13, 0.128], [0, 1.915, -0.012, 0.03, 0.03]], rust, 'head', 10);
  s.loft([[0, 1.725, -0.01, 0.2, 0.2], [0, 1.765, -0.01, 0.2, 0.2]], { ...rust, color: hex('#5c3a26') }, 'head', 10);
  s.loft([[0, 1.79, 0.18, 0.03, 0.014], [0, 1.7, 0.2, 0.022, 0.012], [0, 1.655, 0.2, 0.01, 0.008]], rust, 'head', 5);
  s.spike([[0.17, 1.8, -0.01], [0.29, 1.84, -0.01], [0.36, 1.96, 0.01], [0.34, 2.1, 0.05]], 0.05, c.horn, 'head', 6);
  s.loft([[-0.17, 1.8, -0.01, 0.045, 0.045], [-0.25, 1.83, -0.01, 0.042, 0.042], [-0.28, 1.87, -0.005, 0.026, 0.026]], c.horn, 'head', 6);
  for (const [side, x] of SIDES) {
    // Bras et jambes d'os, articulations renflées
    s.bone(`a${side}1`, 'chest', x * 0.24, 1.46, 0, 0.04);
    s.bone(`a${side}2`, `a${side}1`, x * 0.3, 1.18, -0.02, 0.03);
    s.bone(`a${side}3`, `a${side}2`, x * 0.31, 0.92, 0.02, 0.02);
    s.loft(flip([[0.2, 1.48, 0, 0.055, 0.055], [0.255, 1.43, 0, 0.05, 0.052], [0.272, 1.36, -0.005, 0.03, 0.032], [0.292, 1.23, -0.016, 0.028, 0.03], [0.3, 1.18, -0.02, 0.046, 0.048], [0.303, 1.12, -0.012, 0.03, 0.036], [0.308, 0.98, 0.012, 0.028, 0.034], [0.31, 0.92, 0.02, 0.04, 0.045]], x), bone, `a${side}1 a${side}2`, 6);
    s.bead([x * 0.31, 0.875, 0.03], 0.05, 0.055, 0.055, bone, `a${side}3`);
    const shin = x < 0 ? rust : bone;
    s.loft(flip([[0.1, 0.94, 0, 0.055, 0.055], [0.112, 0.86, 0.01, 0.038, 0.04], [0.125, 0.6, 0.05, 0.034, 0.036], [0.13, 0.51, 0.06, 0.056, 0.06]], x), bone, `l${side}1`, 6);
    s.loft(flip([[0.13, 0.52, 0.06, 0.05, 0.055], [0.132, 0.4, 0.04, x < 0 ? 0.062 : 0.038, x < 0 ? 0.068 : 0.044], [0.134, 0.18, 0.005, x < 0 ? 0.05 : 0.03, x < 0 ? 0.054 : 0.034], [0.135, 0.1, -0.01, 0.045, 0.05]], x), shin, `l${side}2 l${side}3`, 6);
    s.loft(flip([[0.135, 0.05, -0.09, 0.045, 0.045], [0.136, 0.06, 0.02, 0.06, 0.055], [0.14, 0.04, 0.14, 0.062, 0.036], [0.14, 0.025, 0.2, 0.035, 0.02]], x), x < 0 ? tone('#4a3020', 'leather') : bone, `l${side}3`, 7, 0.3);
  }
  for (let i = 0; i < 3; i++) for (const [side, x] of SIDES) s.spike([[x * 0.31, 0.88 - i * 0.03, 0.07], [x * 0.285, 0.87 - i * 0.03, 0.1], [x * 0.25, 0.865 - i * 0.03, 0.07]], 0.018, bone, `a${side}3`, 4);
  // Épée longue piquée de rouille
  const blade: Coat = { ...tone('#8d8478', 'metal'), mark: (_, v) => (hash2(Math.round(v * 12), 1, 8) > 0.55 ? 1 : 0), back: hex(look.accent) };
  s.loft([[0.31, 0.87, 0.15, 0.013, 0.05], [0.31, 0.872, 0.36, 0.013, 0.046], [0.31, 0.874, 0.42, 0.012, 0.036], [0.31, 0.876, 0.48, 0.013, 0.05], [0.31, 0.88, 0.8, 0.012, 0.045], [0.31, 0.886, 1.05, 0.005, 0.008]], blade, 'ar3', 4);
  s.put(s.kit.box(0.045, 0.25, 0.04), c.iron, 'ar3', 0.31, 0.872, 0.135);
  s.loft([[0.31, 0.866, -0.08, 0.018, 0.018], [0.31, 0.87, 0.13, 0.018, 0.018]], c.dark, 'ar3', 6);
  s.bead([0.31, 0.865, -0.09], 0.032, 0.032, 0.032, c.gold, 'ar3', 5);
  // Bouclier de planches : le tiers du haut a sauté
  const wood = tone('#6b4a2a', 'leather');
  for (const [z, y0, y1] of [[-0.21, 0.72, 1.13], [-0.07, 0.64, 1.24], [0.07, 0.64, 1.02], [0.21, 0.74, 0.96]]) s.loft([[-0.4, y1, z + 0.02, 0.018, 0.052], [-0.41, y1 - 0.05, z, 0.022, 0.068], [-0.41, y0, z, 0.022, 0.068]], { ...wood, color: blend('#6b4a2a', '#8a6a44', hash2(z * 10, 2, 3)) }, 'al2', 4, 1);
  s.loft([[-0.425, 0.86, -0.29, 0.016, 0.03], [-0.44, 0.87, 0, 0.02, 0.034], [-0.425, 0.86, 0.29, 0.016, 0.03]], rust, 'al2', 5, 0.6);
  s.put(s.kit.cyl(0.08, 0.1, 0.2, 8), rust, 'al2', -0.46, 0.88, 0, 0, 0, Math.PI / 2);
  return { barH: 2.25, eyes };
}

function spectre(s: Sculptor, look: MobLook, c: Paints): Shape {
  const robe: Coat = { ...tone(look.base), back: hex('#4d6884'), under: hex(look.accent) };
  const shred: Coat = { ...tone(look.base), tip: hex('#8ff0e4'), from: 0.22, to: 0.62 };
  s.bone('body', '', 0, 1.12, 0);
  s.bone('chest', 'body', 0, 1.34, 0, 0.09);
  s.bone('head', 'chest', 0, 1.66, 0.04, 0.05);
  s.bone('trail1', 'body', 0, 0.95, -0.04, 0.09);
  s.bone('trail2', 'trail1', 0, 0.66, -0.18, 0.11);
  s.bone('trail3', 'trail2', 0, 0.42, -0.38, 0.1);
  // Robe sans jambes : elle s'effile en traîne
  s.loft([[0, 1.64, 0, 0.1, 0.1], [0, 1.55, 0, 0.27, 0.16], [0, 1.38, 0, 0.25, 0.18], [0, 1.16, 0, 0.18, 0.145], [0, 0.96, -0.03, 0.21, 0.18], [0, 0.72, -0.14, 0.18, 0.16], [0, 0.5, -0.3, 0.115, 0.11], [0, 0.34, -0.48, 0.05, 0.05], [0, 0.26, -0.66, 0.006, 0.006]],
    { ...robe, tip: hex('#8ff0e4'), from: 0.9, to: 1.55 }, 'chest body trail1 trail2 trail3', 12);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU;
    const [sa, ca] = [Math.sin(a), Math.cos(a)];
    const l = 0.62 + 0.3 * hash2(i, 4, 6);
    const [x, z] = [sa * 0.17, ca * 0.14 - 0.02];
    s.loft([[x, 1.06, z, 0.06, 0.03], [x * 1.55, 1.06 - l * 0.4, z * 1.5 - 0.06, 0.075, 0.028], [x * 1.7, 1.06 - l * 0.8, z * 1.5 - 0.2, 0.045, 0.02], [x * 1.55, 1.06 - l, z * 1.4 - 0.32, 0.005, 0.005]], shred, 'body trail1 trail2', 5);
  }
  // Capuche profonde : du noir et deux braises
  s.loft([[0, 1.62, -0.36, 0.01, 0.01], [0, 1.74, -0.25, 0.1, 0.09], [0, 1.8, -0.1, 0.19, 0.18], [0, 1.8, 0.05, 0.225, 0.225], [0, 1.775, 0.17, 0.215, 0.23], [0, 1.77, 0.215, 0.19, 0.205]], robe, 'head', 12);
  s.bead([0, 1.76, 0.19], 0.17, 0.185, 0.05, c.nose, 'head', 12);
  ruff(s, [0, 1.6, 0.02], 0.16, 0.1, 11, 3, 0.3, 0.1, { ...robe, tip: hex(look.accent), from: 0.12, to: 0.36 }, 'chest', 0.35);
  const hand: Coat = { ...tone('#b9d8cc', 'skin'), tip: hex('#eafff8'), from: 0.1, to: 0.24 };
  for (const [side, x] of SIDES) {
    s.bone(`a${side}1`, 'chest', x * 0.24, 1.52, 0, 0.05);
    s.bone(`a${side}2`, `a${side}1`, x * 0.36, 1.3, 0.05, 0.05);
    s.bone(`a${side}3`, `a${side}2`, x * 0.4, 1.12, 0.2, 0.02);
    s.loft(flip([[0.2, 1.54, 0, 0.09, 0.1], [0.29, 1.42, 0.02, 0.095, 0.105], [0.36, 1.3, 0.06, 0.1, 0.11], [0.385, 1.2, 0.15, 0.12, 0.14], [0.4, 1.14, 0.23, 0.13, 0.17]], x), robe, `chest a${side}1 a${side}2`, 9);
    s.lock([x * 0.4, 1.06, 0.18], [x * 0.44, 0.7, 0.04], 0.05, 0.09, shred, `a${side}2`, 0);
    s.lock([x * 0.33, 1.1, 0.12], [x * 0.34, 0.82, -0.02], 0.04, 0.08, shred, `a${side}2`, 0);
    // Longues mains griffues
    s.loft(flip([[0.4, 1.17, 0.2, 0.035, 0.03], [0.405, 1.13, 0.29, 0.052, 0.026], [0.405, 1.11, 0.33, 0.045, 0.022]], x), hand, `a${side}3`, 6);
    for (let i = 0; i < 4; i++) { const f = (i - 1.5) * 0.03; s.spike([[x * 0.405 + f, 1.115, 0.32], [x * 0.405 + f * 2.1, 1.125, 0.45], [x * 0.405 + f * 2.5, 1.06, 0.58]], 0.02, hand, `a${side}3`, 4); }
  }
  // Lueur pâle : cœur captif et feux follets de la traîne
  const soul = tone('#a8fff0', 'glow');
  s.loft([[0, 1.45, 0.165, 0.012, 0.02], [0, 1.37, 0.182, 0.035, 0.02], [0, 1.27, 0.168, 0.012, 0.02]], soul, 'chest', 6);
  for (const [x, y, z] of [[0.2, 0.62, -0.14], [-0.18, 0.5, -0.24], [0.04, 0.34, -0.5]]) s.lock([x, y, z], [x * 1.25, y + 0.3, z - 0.12], 0.026, 0.026, soul, 'trail2 trail3', 0);
  return { barH: 2.25, eyes: SIDES.map(([, x]) => ({ at: [x * 0.072, 1.785, 0.236], size: 0.058 })) };
}

function fallenKing(s: Sculptor, look: MobLook, c: Paints): Shape {
  const bone: Coat = { ...tone(look.base, 'skin'), under: hex('#8c7a58') };
  const plate: Coat = { ...tone('#3d4252', 'metal'), back: hex('#6a7188'), under: hex('#1c1e28') };
  const velvet: Coat = { ...tone(look.belly), back: hex('#8e2a38'), tip: hex('#2a0d14'), from: 0.55, to: 1.25 };
  const rune = tone('#66f2ff', 'glow');
  biped(s, 0.98, 1.2, 1.62, [[0.14, 0.96, 0], [0.16, 0.54, 0.07], [0.165, 0.11, -0.01]]);
  // Harnois : taille prise, plastron bombé fendu d'une lueur
  s.loft([[0, 0.9, 0, 0.19, 0.14], [0, 1.02, 0, 0.185, 0.145], [0, 1.16, 0.01, 0.235, 0.175], [0, 1.33, 0.02, 0.305, 0.22], [0, 1.47, 0, 0.285, 0.19], [0, 1.58, 0, 0.13, 0.12]], plate, 'body chest', 12, 0.3);
  s.loft([[0.03, 1.46, 0.19, 0.012, 0.02], [-0.02, 1.38, 0.235, 0.028, 0.02], [0.03, 1.3, 0.24, 0.016, 0.02], [-0.01, 1.2, 0.2, 0.008, 0.02]], rune, 'chest', 5);
  for (const [, x] of SIDES) s.loft([[x * 0.24, 1.48, 0.13, 0.02, 0.02], [x * 0.17, 1.33, 0.235, 0.022, 0.02], [x * 0.05, 1.12, 0.185, 0.016, 0.016]], c.gold, 'chest', 5);
  s.loft([[0, 1.03, 0, 0.2, 0.16], [0, 0.96, 0, 0.215, 0.17]], c.gold, 'body', 12, 0.3);
  s.bead([0, 0.995, 0.175], 0.06, 0.055, 0.025, bone, 'body', 8);
  s.bone('tab', 'body', 0, 0.96, 0.12, 0.06);
  s.loft([[0, 0.97, 0.165, 0.09, 0.014], [0, 0.74, 0.2, 0.105, 0.014], [0, 0.5, 0.21, 0.11, 0.012], [0, 0.4, 0.21, 0.07, 0.01], [0, 0.3, 0.215, 0.012, 0.006]], velvet, 'body tab', 6);
  s.loft([[0, 0.97, -0.165, 0.12, 0.014], [0, 0.7, -0.2, 0.13, 0.014], [0, 0.44, -0.21, 0.08, 0.01]], velvet, 'body', 6);
  for (const [side, x] of SIDES) {
    // Tassettes, cuissots, grèves et solerets
    s.loft(flip([[0.17, 0.98, 0.03, 0.07, 0.13], [0.225, 0.84, 0.04, 0.075, 0.15], [0.245, 0.72, 0.045, 0.05, 0.1]], x), plate, `body l${side}1`, 8, 0.4);
    s.loft(flip([[0.11, 1, 0, 0.09, 0.1], [0.14, 0.84, 0.03, 0.105, 0.115], [0.155, 0.64, 0.055, 0.085, 0.09], [0.16, 0.54, 0.065, 0.078, 0.085], [0.162, 0.4, 0.045, 0.088, 0.1], [0.165, 0.2, 0.005, 0.066, 0.075], [0.165, 0.11, -0.01, 0.07, 0.08]], x), plate, `l${side}1 l${side}2 l${side}3`, 9, 0.2);
    s.bead([x * 0.16, 0.55, 0.13], 0.07, 0.075, 0.05, c.gold, `l${side}1 l${side}2`, 7);
    s.spike([[x * 0.16, 0.56, 0.16], [x * 0.165, 0.61, 0.25]], 0.035, c.gold, `l${side}1 l${side}2`, 4);
    s.loft(flip([[0.165, 0.06, -0.12, 0.06, 0.055], [0.165, 0.08, 0.02, 0.088, 0.075], [0.17, 0.055, 0.17, 0.08, 0.05], [0.17, 0.035, 0.28, 0.022, 0.02]], x), plate, `l${side}3`, 8, 0.3);
    // Épaulières démesurées, ourlées d'or, hérissées
    s.loft(flip([[0.2, 1.66, 0, 0.06, 0.1], [0.32, 1.68, 0, 0.17, 0.19], [0.44, 1.57, 0, 0.19, 0.21], [0.49, 1.44, 0, 0.16, 0.185]], x), plate, 'chest', 10, 0.25);
    s.loft(flip([[0.47, 1.47, 0, 0.185, 0.215], [0.5, 1.41, 0, 0.175, 0.205]], x), c.gold, 'chest', 10, 0.25);
    s.loft(flip([[0.44, 1.42, 0, 0.13, 0.15], [0.47, 1.31, 0.01, 0.12, 0.135], [0.465, 1.24, 0.03, 0.09, 0.1]], x), plate, 'chest arms', 9, 0.25);
    for (const [px, py, pz, l] of [[0.3, 1.8, 0.02, 0.26], [0.44, 1.72, 0.02, 0.24], [0.4, 1.74, -0.12, 0.2]]) s.spike([[x * px, py - 0.04, pz], [x * (px + 0.06), py + l * 0.5, pz - 0.02], [x * (px + 0.05), py + l, pz - 0.05]], 0.042, bone, 'chest', 5);
  }
  // Les deux bras et l'espadon ne font qu'un os, qui tourne autour des épaules : les mains ne lâchent jamais la garde
  s.bone('arms', 'chest', 0, 1.46, 0, 0.04);
  for (const [, x] of SIDES) {
    const y = x > 0 ? 1.12 : 1.0;
    s.loft([[x * 0.4, 1.46, 0, 0.09, 0.1], [x * 0.44, 1.3, 0.04, 0.085, 0.09], [x * 0.43, 1.19, 0.12, 0.08, 0.085], [x * 0.31, 1.13, 0.27, 0.085, 0.09], [x * 0.17, y + 0.02, 0.39, 0.068, 0.07], [x * 0.08, y, 0.45, 0.055, 0.06]], plate, 'arms', 9, 0.15);
    s.bead([x * 0.035, y, 0.475], 0.07, 0.058, 0.06, bone, 'arms', 7);
  }
  s.loft([[0, 1.24, 0.47, 0.022, 0.022], [0, 0.9, 0.475, 0.024, 0.024]], tone('#3a2318', 'leather'), 'arms', 6);
  s.bead([0, 1.27, 0.47], 0.05, 0.055, 0.05, c.gold, 'arms');
  s.put(s.kit.box(0.4, 0.065, 0.085), c.gold, 'arms', 0, 0.88, 0.475);
  for (const [, x] of SIDES) s.spike([[x * 0.18, 0.89, 0.475], [x * 0.25, 0.83, 0.475], [x * 0.27, 0.73, 0.475]], 0.042, c.gold, 'arms', 5);
  s.loft([[0, 0.88, 0.475, 0.075, 0.026], [0, 0.78, 0.477, 0.115, 0.026], [0, 0.45, 0.483, 0.1, 0.024], [0, 0.1, 0.49, 0.105, 0.022], [0, -0.12, 0.495, 0.075, 0.018], [0, -0.32, 0.5, 0.006, 0.006]], { ...tone('#8f98ac', 'metal'), back: hex('#c4ccdc') }, 'arms', 4);
  for (let i = 0; i < 6; i++) { const y = 0.72 - i * 0.145; s.put(s.kit.box(i % 2 ? 0.075 : 0.03, i % 2 ? 0.028 : 0.085, 0.066), rune, 'arms', 0, y, 0.48, 0, 0, i % 2 ? 0.5 : 0); }
  // Manteau de fourrure et cape en lambeaux
  ruff(s, [0, 1.6, 0], 0.2, 0.12, 13, 3.1, 0.26, 0.12, { ...tone('#b9b4ac'), tip: hex('#f0ece4'), from: 0.08, to: 0.28 }, 'chest', 0.45);
  s.bone('cape1', 'chest', 0, 1.5, -0.17, 0.08);
  s.bone('cape2', 'cape1', 0, 1.1, -0.28, 0.14);
  s.bone('cape3', 'cape2', 0, 0.7, -0.36, 0.14);
  s.loft([[0, 1.6, -0.12, 0.22, 0.03], [0, 1.42, -0.21, 0.34, 0.035], [0, 1.1, -0.29, 0.42, 0.035], [0, 0.75, -0.36, 0.48, 0.035], [0, 0.5, -0.4, 0.5, 0.03]], velvet, 'chest cape1 cape2 cape3', 10);
  rags(s, -0.42, 0.42, 7, [0, 0.54, -0.395], [1.08, 0.06, -0.47], 0.085, { ...tone('#451520'), tip: hex('#1c080d'), from: 0, to: 0.4 }, 'cape3');
  // Tête sous la couronne : crinière et barbe blanches, joyaux qui luisent
  const eyes = skull(s, c, bone, 1.83, 0.03, 1.08);
  const hair: Coat = { ...tone('#c9c4ba'), tip: hex('#f4f1ea'), from: 0.1, to: 0.4 };
  for (let i = 0; i < 7; i++) { const a = (i - 3) * 0.42; s.lock([Math.sin(a) * 0.15, 1.86, -Math.cos(a) * 0.12], [Math.sin(a) * 0.3, 1.44 + Math.abs(i - 3) * 0.03, -Math.cos(a) * 0.26], 0.055, 0.045, hair, 'head', 0.1); }
  for (let i = -2; i <= 2; i++) s.lock([i * 0.034, 1.62, 0.15 - Math.abs(i) * 0.015], [i * 0.045, 1.36 + Math.abs(i) * 0.05, 0.24], 0.032, 0.03, hair, 'jaw', 0);
  s.loft([[0, 1.9, 0.015, 0.19, 0.19], [0, 1.93, 0.015, 0.2, 0.2], [0, 1.99, 0.015, 0.2, 0.2], [0, 2.01, 0.015, 0.185, 0.185]], c.gold, 'head', 14);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const [sa, ca] = [Math.sin(a), Math.cos(a)];
    const h = i % 2 ? 0.13 : 0.24;
    s.spike([[sa * 0.185, 1.97, 0.015 + ca * 0.185], [sa * 0.215, 1.99 + h * 0.6, 0.015 + ca * 0.215], [sa * 0.225, 1.99 + h, 0.015 + ca * 0.225]], 0.042, c.gold, 'head', 4);
    if (i % 2 === 0) s.bead([sa * 0.2, 1.96, 0.015 + ca * 0.2], 0.024, 0.028, 0.024, rune, 'head', 5);
  }
  return { barH: 2.5, eyes };
}

// ---------------------------------------------------------------------------
// MOUVEMENT : tout se déduit du temps, de la vitesse et de l'état ; aucune allocation par image.
// ---------------------------------------------------------------------------
/** Valeurs lissées que lisent les animations (un seul objet par monstre, réécrit à chaque image). */
interface Motion {
  t: number;
  dt: number;
  /** Vitesse au sol, ramenée à l'échelle du modèle. */
  v: number;
  /** 0 à l'arrêt → 1 en marche. */
  go: number;
  /** 0 au pas → 1 au galop. */
  run: number;
  /** 0 paisible → 1 en combat. */
  alert: number;
  /** Virage en cours (rad/s). */
  turn: number;
  /** Frappe lourde annoncée (« windup ») : pose d'armement. */
  rear: number;
  /** Élan, puis détente du coup. */
  wind: number;
  hit: number;
  hurt: number;
  dead: number;
}
type Animate = (m: Motion) => void;
interface Rig { node(name: string): TransformNode; at(name: string): V3; has(name: string): boolean }

const TAU = Math.PI * 2;

/** Membre à deux segments : longueurs et angles de la pose de repos (plan YZ). */
interface Leg { up: TransformNode; low: TransformNode; foot: TransformNode; hip: V3; rest: V3; l1: number; l2: number; a1: number; a2: number; bend: number }

function legOf(rig: Rig, key: string): Leg {
  const [h, k, f] = [1, 2, 3].map((i) => rig.at(key + i));
  const angle = (a: V3, b: V3): number => Math.atan2(b[2] - a[2], a[1] - b[1]);
  const length = (a: V3, b: V3): number => Math.hypot(b[1] - a[1], b[2] - a[2]);
  return {
    up: rig.node(`${key}1`), low: rig.node(`${key}2`), foot: rig.node(`${key}3`), hip: h, rest: f,
    l1: length(h, k), l2: length(k, f), a1: angle(h, k), a2: angle(k, f), bend: angle(h, k) > angle(h, f) ? 1 : -1,
  };
}

/**
 * Pose le pied en (y, z) quand la hanche est en (hy, hz) et son os parent penché de `lean` : genou et cheville
 * se plient tout seuls (deux triangles). C'est ce qui garde les pieds au sol quand le corps respire ou s'accroupit.
 */
function plant(l: Leg, hy: number, hz: number, lean: number, y: number, z: number, pitch: number): void {
  const d = Math.min(l.l1 + l.l2 - 0.002, Math.max(Math.abs(l.l1 - l.l2) + 0.002, Math.hypot(hy - y, z - hz)));
  const base = Math.atan2(z - hz, hy - y);
  const t1 = base + l.bend * Math.acos((l.l1 * l.l1 + d * d - l.l2 * l.l2) / (2 * l.l1 * d)) - l.a1;
  const t2 = base - l.bend * Math.acos((l.l2 * l.l2 + d * d - l.l1 * l.l1) / (2 * l.l2 * d)) - l.a2;
  l.up.rotation.x = -t1 - lean;
  l.low.rotation.x = t1 - t2;
  l.foot.rotation.x = t2 + pitch;
}

/** De combien le corps descend pour qu'une foulée de longueur `reach` garde ses pieds au sol (sinon la patte, tendue à fond, glisse en l'air). */
function sinkFor(legs: Leg[], reach: number): number {
  return Math.max(0, ...legs.map((l) => l.hip[1] - l.rest[1] - Math.sqrt(((l.l1 + l.l2) * 0.985) ** 2 - (reach / 2 + Math.abs(l.rest[2] - l.hip[2])) ** 2)));
}

/** Pose d'un coup : [avance, hauteur, cabré, cou, gueule, pattes avant levées (0..1), leur hauteur, leur avance]. */
type Pose = readonly [z: number, y: number, pitch: number, neck: number, jaw: number, free: number, pawY: number, pawZ: number];

interface Gait {
  /** Longueur d'un appui au pas ; le pied recule exactement à la vitesse du sol, donc ne patine pas. */
  reach: number;
  lift: number;
  /** Tangage du galop et rebond du trot. */
  heave: number;
  bob: number;
  /** Cou et tête en poursuite, puis quand la bête broute ou flaire. */
  low: number;
  graze: readonly [neck: number, head: number, chest: number];
  wind: Pose;
  hit: Pose;
  rear: Pose;
}

function quadruped(rig: Rig, g: Gait): Animate {
  const [body, chest, neck, head, jaw] = ['body', 'chest', 'neck', 'head', 'jaw'].map(rig.node);
  const [b0, c0] = [rig.at('body'), rig.at('chest')];
  const legs = ['hl', 'fl', 'hr', 'fr'].map((k) => legOf(rig, k));
  const tail = ['tail1', 'tail2', 'tail3'].filter(rig.has).map(rig.node);
  const [py, pz] = [legs[0].hip[1] - b0[1], legs[0].hip[2] - b0[2]]; // hanche arrière : pivot du cabré
  const [sinkWalk, sinkRun] = [sinkFor(legs, g.reach * 0.8), sinkFor(legs, g.reach * 1.4)];
  let phase = 0;
  return (m) => {
    const p = (i: number): number => m.wind * g.wind[i] + m.hit * g.hit[i] + m.rear * g.rear[i];
    const gallop = m.go * m.run;
    const calm = (1 - m.go) * (1 - m.alert);
    const duty = 0.62 - 0.22 * m.run;
    const reach = g.reach * (0.8 + 0.6 * m.run);
    phase = (phase + (m.dt * m.v * duty) / reach) % 1;
    const w = phase * TAU;
    const breath = Math.sin(m.t * (1.8 + 2.4 * m.alert));
    const graze = calm * smoothstep(0.25, 0.7, Math.sin(m.t * 0.41));
    const look = (calm - graze) * Math.sin(m.t * 0.53) * Math.sin(m.t * 0.29 + 1);

    // Corps : tangage du galop autour du centre, cabré autour des hanches arrière
    const lift = p(2) - 0.16 * m.hurt;
    const flex = gallop * g.heave * Math.sin(w + 2.2);
    const pitch = lift + flex;
    const [cl, sl] = [Math.cos(lift), Math.sin(lift)];
    const y = b0[1] + py - (py * cl - pz * sl) + 0.008 * breath + p(1) - 0.04 * m.alert * (1 - m.go)
      - m.go * (sinkWalk + (sinkRun - sinkWalk) * m.run) + m.go * g.bob * (m.run * Math.sin(w + 0.6) + (1 - m.run) * 0.5 * Math.sin(w * 2)) - 0.05 * graze * g.graze[2];
    const z = b0[2] + pz - (py * sl + pz * cl) + p(0) - 0.1 * m.hurt;
    body.position.set(0, y, z);
    body.rotation.set(pitch, 0, m.go * (1 - m.run) * 0.03 * Math.sin(w) - m.turn * 0.04);
    body.scaling.setAll(1 + 0.05 * m.rear + 0.03 * m.hurt);
    const bow = graze * g.graze[2] - 1.5 * flex + 0.012 * breath;
    chest.rotation.set(bow, m.turn * 0.07, 0);
    neck.rotation.set(p(3) + graze * g.graze[0] + g.low * m.alert + 0.5 * flex, m.turn * 0.09 + look * 0.7, 0);
    // La tête reste d'aplomb quand le reste bouge, sauf si le coup ou le broutage l'emmène
    head.rotation.set(-0.75 * (pitch + bow + g.low * m.alert) + graze * g.graze[1] - 0.4 * p(3) + 0.03 * breath + 0.25 * m.hurt, look * 0.7, 0.12 * look - 0.2 * m.hurt);
    jaw.rotation.x = p(4) + 0.3 * m.hurt + m.alert * (0.14 + 0.05 * Math.sin(m.t * 9)) + graze * Math.max(0, 0.12 * Math.sin(m.t * 8));
    for (let i = 0; i < tail.length; i++) {
      tail[i].rotation.y = (0.16 + 0.1 * m.go) * Math.sin(m.t * (1.7 + 3 * m.go) - i * 0.9) - m.turn * 0.06;
      tail[i].rotation.x = (i ? 0.16 : 0.42) * Math.max(gallop, m.rear) + 0.06 * Math.sin(m.t * 1.3 - i);
    }

    // Pattes : appui au sol (recule avec lui) puis envol ; les avant quittent le sol quand la bête se cabre
    const lean = pitch + bow;
    const [cp, sp, cc, sc] = [Math.cos(pitch), Math.sin(pitch), Math.cos(lean), Math.sin(lean)];
    const [cy, cz] = [y + (c0[1] - b0[1]) * cp - (c0[2] - b0[2]) * sp, z + (c0[1] - b0[1]) * sp + (c0[2] - b0[2]) * cp];
    const free = Math.min(1, p(5));
    for (let i = 0; i < 4; i++) {
      const l = legs[i];
      const front = i % 2 === 1;
      // Ordre des appuis : pas à quatre temps, puis galop (arrière ensemble, avant ensemble)
      const f = (phase + i * 0.25 + m.run * (i === 1 ? 0.25 : i === 2 ? -0.38 : i === 3 ? -0.13 : 0) + 1) % 1;
      const swing = Math.max(0, (f - duty) / (1 - duty));
      const s = f < duty ? 0.5 - f / duty : smoothstep(0, 1, swing) - 0.5;
      const up = Math.sin(swing * Math.PI) * m.go;
      let fy = l.rest[1] + up * g.lift * (1 + m.run);
      let fz = l.rest[2] + s * reach * m.go + (front ? 0.04 : -0.05) * m.alert * (1 - m.go);
      let toe = 0.9 * up;
      const o = front ? c0 : b0;
      const [oy, oz, co, so] = front ? [cy, cz, cc, sc] : [y, z, cp, sp];
      const [hy, hz] = [l.hip[1] - o[1], l.hip[2] - o[2]];
      if (front && free > 0) {
        const [ry, rz] = [l.rest[1] - o[1] + p(6), l.rest[2] - o[2] + p(7) * (1 + 0.25 * (i - 2))];
        fy += (Math.max(l.rest[1], oy + ry * co - rz * so) - fy) * free;
        fz += (oz + ry * so + rz * co - fz) * free;
        toe += (lean + 0.5) * free;
      }
      plant(l, oy + hy * co - hz * so, oz + hy * so + hz * co, front ? lean : pitch, fy, fz, toe);
    }

    if (m.dead > 0) {
      // Chute sur le flanc : le corps bascule, les pattes se tendent, la tête suit, puis tout s'enfonce
      const d = smoothstep(0, 0.6, m.dead);
      body.rotation.z = 1.5 * d;
      body.position.y = b0[1] + (0.2 - b0[1]) * d - 0.4 * smoothstep(0.75, 1, m.dead);
      neck.rotation.x = 0.35 * d; head.rotation.set(0.2 * d, 0, 0.25 * d); jaw.rotation.x = 0.35 * d;
      for (let i = 0; i < 4; i++) { legs[i].up.rotation.x = (i % 2 ? -0.5 : 0.45) * d; legs[i].low.rotation.x = 0.35 * d; legs[i].foot.rotation.x = 0.3 * d; }
    }
  };
}

/** Marche, garde et coup d'un mort-vivant à deux jambes ; `heavy` = espadon tenu à deux mains, sinon épée et bouclier. */
function swordsman(rig: Rig, heavy: boolean): Animate {
  const [body, chest, head, jaw, tab] = ['body', 'chest', 'head', 'jaw', 'tab'].map(rig.node);
  const b0 = rig.at('body');
  const legs = ['ll', 'lr'].map((k) => legOf(rig, k));
  const cape = ['cape1', 'cape2', 'cape3'].filter(rig.has).map(rig.node);
  const arms = heavy ? [rig.node('arms')] : ['al1', 'al2', 'al3', 'ar1', 'ar2', 'ar3'].map(rig.node);
  const [sinkWalk, sinkRun] = [sinkFor(legs, 0.42), sinkFor(legs, 0.76)];
  let phase = 0;
  return (m) => {
    const duty = 0.6 - 0.12 * m.run;
    const reach = 0.42 + 0.34 * m.run;
    phase = (phase + (m.dt * m.v * duty) / reach) % 1;
    const w = phase * TAU;
    const breath = Math.sin(m.t * (1.4 + m.alert));
    const calm = (1 - m.go) * (1 - m.alert);
    const twitch = calm * Math.max(0, Math.sin(m.t * 0.7) - 0.85) * 4;
    const limp = heavy ? 0 : m.go * 0.07 * Math.sin(w);
    const up = Math.max(m.wind, m.rear);
    const pitch = 0.05 + 0.1 * m.go + 0.12 * m.run * m.go + 0.3 * m.hit - 0.22 * m.hurt - 0.12 * up;
    const y = b0[1] - 0.02 - 0.05 * m.alert * (1 - m.go) - m.go * (sinkWalk + (sinkRun - sinkWalk) * m.run) - 0.1 * m.hit + 0.03 * up + m.go * 0.03 * Math.cos(w * 2);
    const z = b0[2] - 0.12 * up + 0.28 * m.hit - 0.12 * m.hurt;
    body.position.set(0, y, z);
    body.rotation.set(pitch * 0.5, m.go * 0.06 * Math.sin(w), limp);
    body.scaling.setAll(1 + 0.06 * m.rear);
    chest.rotation.set(pitch * 0.5 + 0.015 * breath, -m.go * 0.16 * Math.sin(w) + m.turn * 0.08 + (heavy ? 0 : 0.55 * m.wind - 0.6 * m.hit), -limp);
    head.rotation.set(-0.6 * pitch - 0.25 * up + 0.25 * m.hurt, calm * 0.55 * Math.sin(m.t * 0.45) + m.turn * 0.1, 0.35 * twitch + 0.05 * breath);
    jaw.rotation.x = 0.06 + 0.35 * up + 0.45 * m.hit + 0.3 * m.hurt + 0.2 * twitch;
    tab.rotation.x = -0.3 * m.go - 0.25 * m.run + 0.06 * Math.sin(m.t * 2.1);
    for (let i = 0; i < cape.length; i++) cape[i].rotation.set((i ? 0.1 : 0.16) * m.go + 0.3 * m.run * m.go + 0.18 * m.rear + (0.03 + 0.05 * m.go) * Math.sin(m.t * (2 + 4 * m.go) - i * 1.1), 0, 0.03 * Math.sin(m.t * 1.3 - i) - m.turn * 0.04);

    if (heavy) {
      // Au repos l'espadon est planté devant lui ; en marche la pointe se relève, en chasse elle vise ; armé, il passe derrière la couronne
      const guard = -0.62 * Math.max(m.go, m.alert) - 0.6 * m.alert + 0.02 * breath;
      arms[0].rotation.x = guard + (-3.15 - guard) * up * (1 - m.hit) + (-0.95 - guard) * m.hit;
      arms[0].rotation.z = 0.024 * m.rear * Math.sin(m.t * 26);
    } else {
      const sway = m.go * (1 - m.alert) * 0.4 * Math.sin(w);
      arms[0].rotation.set(-0.25 - 0.45 * m.alert + sway + 0.3 * m.hit, 0, 0.05 + 0.15 * m.alert);
      arms[1].rotation.x = -0.55 - 0.75 * m.alert;
      arms[2].rotation.x = 0;
      arms[3].rotation.set((0.05 - 0.25 * m.alert - sway) * (1 - up) * (1 - m.hit) - 2.75 * up * (1 - m.hit) - 0.75 * m.hit, 0, -0.08 - 0.25 * up);
      arms[4].rotation.x = -0.3 - 0.5 * m.alert * (1 - m.hit) - 0.3 * up + 0.2 * m.hit;
      arms[5].rotation.x = 0.75 - 0.75 * m.alert + 0.45 * m.hit;
    }

    for (let i = 0; i < 2; i++) {
      const l = legs[i];
      const f = (phase + i * 0.5) % 1;
      const swing = Math.max(0, (f - duty) / (1 - duty));
      const s = f < duty ? 0.5 - f / duty : smoothstep(0, 1, swing) - 0.5;
      const lift = Math.sin(swing * Math.PI) * m.go;
      const [hy, hz] = [l.hip[1] - b0[1], l.hip[2] - b0[2]];
      const lean = pitch * 0.5;
      const stance = (i ? -0.13 : 0.13) * Math.max(m.alert * (1 - m.go), m.hit);
      plant(l, y + hy * Math.cos(lean) - hz * Math.sin(lean), z + hy * Math.sin(lean) + hz * Math.cos(lean), lean, l.rest[1] + lift * 0.13, l.rest[2] + s * reach * m.go + stance, 0.5 * lift);
    }

    if (m.dead > 0) {
      // À genoux, puis face contre terre
      const [k, f] = [smoothstep(0, 0.4, m.dead), smoothstep(0.35, 0.8, m.dead)];
      body.position.y = b0[1] - 0.45 * k - 0.36 * f - 0.3 * smoothstep(0.85, 1, m.dead);
      body.rotation.x = 0.25 * k + 1.2 * f;
      chest.rotation.x = 0.3 * k; head.rotation.x = 0.5 * k - 0.4 * f;
      for (const l of legs) { l.up.rotation.x = -0.9 * k + 0.7 * f; l.low.rotation.x = 1.9 * k - 1.4 * f; l.foot.rotation.x = 0.5 * k; }
      for (const c of cape) c.rotation.x = -0.22 * f;
      if (heavy) arms[0].rotation.x = -0.6 * k - 0.6 * f;
    }
  };
}

function ghost(rig: Rig): Animate {
  const [body, chest, head] = ['body', 'chest', 'head'].map(rig.node);
  const trail = ['trail1', 'trail2', 'trail3'].map(rig.node);
  const arms = ['l', 'r'].map((k) => [1, 2, 3].map((i) => rig.node(`a${k}${i}`)));
  const y0 = rig.at('body')[1];
  return (m) => {
    const float = Math.sin(m.t * 1.7);
    const up = Math.max(m.wind, m.rear);
    const lean = 0.35 * m.go + 0.2 * m.run * m.go + 0.35 * m.hit - 0.25 * up - 0.4 * m.hurt;
    body.position.set(0.05 * Math.sin(m.t * 0.9), y0 + 0.07 * float + 0.16 * up - 0.12 * m.hit, 0.55 * m.hit - 0.18 * up - 0.2 * m.hurt);
    body.rotation.set(lean, 0, 0.05 * Math.sin(m.t * 1.1) - m.turn * 0.08);
    body.scaling.setAll(1 + 0.12 * m.rear);
    chest.rotation.set(0.04 * float - 0.2 * up, m.turn * 0.08 + 0.12 * (1 - m.alert) * Math.sin(m.t * 0.6), 0);
    head.rotation.set(-0.7 * lean + 0.12, (1 - m.alert) * 0.4 * Math.sin(m.t * 0.5), 0.12 * Math.sin(m.t * 0.8));
    // La traîne garde du retard sur le corps : elle s'étire en avançant, s'enroule à l'arrêt
    for (let i = 0; i < 3; i++) trail[i].rotation.set(0.28 * m.go + 0.2 * m.run - 0.12 + 0.13 * Math.sin(m.t * 2.3 - i * 1.1), 0, 0.16 * Math.sin(m.t * 1.9 - i * 1.2) - m.turn * 0.06);
    for (let i = 0; i < 2; i++) {
      const x = i ? 1 : -1;
      const swipe = m.hit * (i ? 1 : 0.7);
      arms[i][0].rotation.set(-0.35 - 0.65 * m.alert - 1.5 * up + 0.1 * Math.sin(m.t * 1.6 + i * 2) - 0.2 * swipe, -x * 0.5 * swipe, x * (0.12 + 0.55 * up));
      arms[i][1].rotation.set(-0.2 - 0.35 * m.alert - 0.4 * up + 0.5 * swipe, 0, 0);
      arms[i][2].rotation.x = 0.35 - 0.75 * up + 0.7 * swipe + 0.12 * Math.sin(m.t * 2.6 + i);
    }
    if (m.dead > 0) {
      // Dissipé : il se tord vers le ciel en s'amincissant
      const d = smoothstep(0, 1, m.dead);
      body.position.y = y0 + 0.7 * d;
      body.rotation.set(-0.5 * d, 5 * d * d, 0);
      body.scaling.set(1 - 0.9 * d, 1 + 0.35 * d - 1.2 * smoothstep(0.6, 1, d), 1 - 0.9 * d);
    }
  };
}

/** Vipère : l'onde remonte le corps à la vitesse du sol, chaque anneau repasse donc là où le précédent est passé. */
function slither(rig: Rig): Animate {
  const [body, neck, neck2, head, jaw] = ['body', 'neck', 'neck2', 'head', 'jaw'].map(rig.node);
  const segs = Array.from({ length: 8 }, (_, i) => rig.node(`seg${i + 1}`));
  const y0 = rig.at('body')[1];
  const step = 1.02; // déphasage entre deux anneaux
  let phase = 0;
  return (m) => {
    phase += m.dt * ((m.v * step) / 0.255 + 0.35 * (1 - m.go));
    const amp = 1.02 - 0.3 * m.go;
    const up = Math.max(m.wind, m.rear);
    const idle = 1 - m.alert;
    body.position.set(0, y0, 0.62 - 0.22 * up + 0.3 * m.hit - 0.15 * m.hurt);
    body.rotation.set(0, amp * 0.35 * Math.sin(phase), 0);
    let before = 0.35 * Math.sin(phase);
    for (let i = 0; i < segs.length; i++) {
      const h = Math.sin(phase - (i + 1) * step);
      segs[i].rotation.y = amp * (h - before) - m.turn * 0.02;
      before = h;
    }
    const sway = Math.sin(m.t * 1.4);
    neck.rotation.set(-0.12 - 0.35 * up + 0.95 * m.hit + 0.25 * m.go * m.run - 0.3 * m.hurt, -body.rotation.y + 0.2 * idle * sway, 0.08 * sway);
    neck2.rotation.set(0.1 + 0.3 * up - 0.15 * m.hit + 0.05 * Math.sin(m.t * 2), 0.16 * idle * Math.sin(m.t * 1.4 - 0.8), 0);
    head.rotation.set(0.05 - 0.2 * up - 0.75 * m.hit - 0.15 * m.go * m.run + 0.3 * m.hurt, 0.25 * idle * Math.sin(m.t * 1.4 - 1.6), 0);
    jaw.rotation.x = 0.04 + 0.95 * up + 0.7 * m.hit + 0.22 * m.alert + 0.2 * Math.max(0, Math.sin(m.t * 3.1) - 0.8);
    neck2.scaling.setAll(1 + 0.1 * m.alert + 0.22 * m.rear);
    if (m.dead > 0) {
      const d = smoothstep(0, 0.7, m.dead);
      neck.rotation.set(1.45 * d, 0.5 * d, 0.6 * d); neck2.rotation.set(0.15 * d, 0.3 * d, 1.4 * d); head.rotation.set(-0.1 * d, 0, 0.4 * d); jaw.rotation.x = 0.7 * d;
      body.position.y = y0 - 0.3 * smoothstep(0.75, 1, m.dead);
    }
  };
}

function flyer(rig: Rig): Animate {
  const [body, head, tail] = ['body', 'head', 'tail1'].map(rig.node);
  const wings = SIDES.map(([k, x]) => ({ x, arm: rig.node(`w${k}1`), hand: rig.node(`w${k}2`), foot: rig.node(`h${k}1`) }));
  const y0 = rig.at('body')[1];
  let beat = 0;
  return (m) => {
    beat += m.dt * (8 + 4 * m.go + 3 * m.alert);
    const up = Math.max(m.wind, m.rear);
    const flap = Math.sin(beat);
    const dive = 0.5 * m.go + 0.35 * m.run * m.go;
    const lean = 0.12 + dive - 0.45 * up - 0.5 * m.hit - 0.4 * m.hurt;
    body.position.set(0.06 * Math.sin(m.t * 0.8), y0 - 0.07 * flap + 0.08 * Math.sin(m.t * 1.3) + 0.3 * up - 0.45 * m.hit, 0.55 * m.hit - 0.15 * up - 0.2 * m.hurt);
    body.rotation.set(lean, 0, -0.16 * m.turn);
    head.rotation.set(-0.85 * lean, (1 - m.go) * (1 - m.alert) * 1.1 * Math.sin(m.t * 0.6) + 0.1 * m.turn, 0.15 * Math.sin(m.t * 0.37));
    tail.rotation.set(0.12 * flap - 0.5 * m.hit - 0.2 * dive, 0, 0.08 * m.turn);
    for (const { x, arm, hand, foot } of wings) {
      const open = up * 0.75 + m.hit * 0.5;
      arm.rotation.set(-0.25 * Math.cos(beat) * (1 - open), 0, x * (0.1 + 0.62 * flap * (1 - open) + 0.75 * open));
      hand.rotation.set(0, x * 0.18 * Math.max(0, flap), x * (-0.12 + 0.5 * Math.sin(beat - 0.9) * (1 - open) - 0.1 * open));
      foot.rotation.x = 0.55 * dive - 1.25 * Math.max(m.hit, 0.6 * up);
    }
    if (m.dead > 0) {
      // Tombe en vrille, ailes ramenées
      const d = smoothstep(0, 0.75, m.dead);
      body.position.y = y0 + (0.22 - y0) * d * d - 0.3 * smoothstep(0.85, 1, m.dead);
      body.rotation.set(1.3 * d, 2.4 * d, 0.6 * d);
      for (const { x, arm, hand } of wings) { arm.rotation.z = x * (0.9 - 0.7 * d); hand.rotation.z = -x * 0.8 * d; }
    }
  };
}

function crawler(rig: Rig): Animate {
  const [body, neck, head, jaw, tail] = ['body', 'neck', 'head', 'jaw', 'tail1'].map(rig.node);
  const legs = (['fl', 'hr', 'fr', 'hl'] as const).map((k) => ({ node: rig.node(`${k}1`), x: k[1] === 'l' ? -1 : 1 }));
  const [b0, n0] = [rig.at('body'), rig.at('neck')];
  let phase = 0;
  return (m) => {
    phase = (phase + (m.dt * m.v * 0.5) / 0.42) % 1;
    const w = phase * TAU;
    const calm = (1 - m.go) * (1 - m.alert);
    const peek = 0.5 + 0.5 * Math.sin(m.t * 0.35); // au repos, la tête sort et rentre
    const up = Math.max(m.wind * 0.4, m.rear);
    body.position.set(0, b0[1] + 0.012 * Math.sin(m.t * 1.6) + 0.035 * m.go * Math.abs(Math.sin(w)) + 0.3 * up, -0.12 * m.wind + 0.26 * m.hit - 0.1 * m.hurt);
    body.rotation.set(-0.55 * up + 0.12 * m.hit, 0.05 * m.go * Math.sin(w), 0.06 * m.go * Math.sin(w));
    body.scaling.setAll(1 + 0.09 * m.rear);
    neck.position.z = n0[2] - b0[2] - 0.24 * calm * (1 - peek) - 0.26 * m.wind + 0.34 * m.hit - 0.2 * m.hurt;
    neck.rotation.set(0.05 + 0.3 * up - 0.2 * m.wind + 0.1 * m.hit, calm * peek * 0.45 * Math.sin(m.t * 0.6) + m.turn * 0.1, 0);
    head.rotation.set(0.05 * Math.sin(w * 2) * m.go - 0.25 * up - 0.15 * m.wind, calm * peek * 0.3 * Math.sin(m.t * 0.6 - 0.5), 0);
    jaw.rotation.x = 0.03 + 0.75 * m.wind + 0.3 * m.hit + 0.8 * m.rear + 0.15 * m.alert;
    tail.rotation.y = 0.35 * Math.sin(m.t * 1.4 + w);
    for (let i = 0; i < 4; i++) {
      // Appui (la patte recule) puis envol, en diagonale
      const f = (phase + (i > 1 ? 0.5 : 0)) % 1;
      const s = f < 0.5 ? 0.5 - f * 2 : smoothstep(0.5, 1, f) - 0.5;
      const lift = f < 0.5 ? 0 : Math.sin((f - 0.5) * TAU);
      const { node, x } = legs[i];
      const front = i % 2 === 0;
      node.rotation.set(0.55 * up * (front ? 0.4 : 1), -x * s * 0.95 * m.go, x * (0.28 * lift * m.go - (front ? 0.1 : 0.45) * up));
    }
    if (m.dead > 0) {
      const d = smoothstep(0, 0.7, m.dead);
      body.rotation.z = Math.PI * d;
      body.position.y = b0[1] + 0.32 * d + 0.35 * Math.sin(d * Math.PI) - 0.5 * smoothstep(0.8, 1, m.dead);
      neck.rotation.x = -0.5 * d; jaw.rotation.x = 0.5 * d;
    }
  };
}

const GAITS: Record<'wolf' | 'boar' | 'bear' | 'feline' | 'deer', Gait> = {
  wolf: {
    reach: 0.44, lift: 0.1, heave: 0.13, bob: 0.05, low: 0.3, graze: [0.75, 0.3, 0.16],
    wind: [-0.14, -0.12, 0.1, -0.35, 0.55, 0, 0, 0], hit: [0.44, 0.06, -0.24, 0.3, 0.2, 1, 0.2, 0.3], rear: [-0.05, 0.02, -0.62, -0.5, 0.7, 1, 0.16, 0.12],
  },
  boar: {
    reach: 0.32, lift: 0.08, heave: 0.1, bob: 0.04, low: 0.22, graze: [0.4, 0.2, 0.1],
    wind: [-0.18, -0.06, 0.08, 0.5, 0.1, 0, 0, 0], hit: [0.46, 0.05, -0.2, -0.55, 0.35, 0.8, 0.06, 0.12], rear: [0, 0.02, -0.78, 0.25, 0.55, 1, 0.1, 0.1],
  },
  bear: {
    reach: 0.46, lift: 0.1, heave: 0.08, bob: 0.05, low: 0.12, graze: [0.55, 0.2, 0.14],
    wind: [-0.1, 0.02, -0.5, -0.1, 0.6, 1, 0.3, 0.2], hit: [0.32, -0.05, -0.02, 0.2, 0.35, 0.8, 0.12, 0.42], rear: [0.05, 0.05, -1.02, 0.35, 0.75, 1, 0.42, 0.18],
  },
  feline: {
    reach: 0.44, lift: 0.11, heave: 0.15, bob: 0.055, low: 0.32, graze: [0.35, 0.1, 0.05],
    wind: [-0.16, -0.17, 0.12, -0.15, 0.4, 0, 0, 0], hit: [0.52, 0.12, -0.38, 0.2, 0.55, 1, 0.34, 0.34], rear: [-0.02, 0.02, -0.82, 0.1, 0.8, 1, 0.42, 0.2],
  },
  deer: {
    reach: 0.55, lift: 0.17, heave: 0.09, bob: 0.07, low: 0.1, graze: [0.95, 0.75, 0.3],
    wind: [-0.18, -0.04, 0.06, 0.35, 0, 0, 0, 0], hit: [0.5, 0.02, -0.08, 0.62, 0.1, 0.5, 0.25, 0.2], rear: [0, 0.05, -0.75, 0.1, 0.2, 1, 0.35, 0.25],
  },
};

function animatorFor(family: MobFamily, type: string, rig: Rig): Animate {
  switch (family) {
    case 'owl': return flyer(rig);
    case 'snake': return slither(rig);
    case 'turtle': return crawler(rig);
    case 'undead': return type === 'spectre' ? ghost(rig) : swordsman(rig, type === 'roi-dechu');
    default: return quadruped(rig, GAITS[family]);
  }
}

function sculpt(scene: Scene, key: string, v: MobVariant, type: string, mats: PaintMaterials): Model {
  const look = mobLookFor(type);
  const s = sculptor(scene, key);
  const c: Paints = {
    fur: { ...tone(v.baseHex), back: hex(look.family === 'boar' ? v.crestColorHex : look.accent), under: hex(look.belly) },
    pale: { ...tone(look.belly), under: blend(look.belly, look.base, 0.5) },
    dark: tone('#1c1815', 'leather'), nose: tone('#0e0b0a', 'leather'), gum: tone('#6a1a1c'), horn: { ...tone('#d9c9a0', 'skin'), tip: hex('#fbf6e6'), from: 0.05, to: 0.3 }, scar: tone('#8e3436', 'skin'),
    moss: tone('#5b8a30'), rock: tone('#7c828c', 'skin'), iron: tone('#7d8592', 'metal'), gold: tone('#c99a3a', 'metal'), ice: { ...tone('#58aef0', 'metal'), tip: hex('#effcff'), from: 0.03, to: 0.3 },
  };
  const shape = look.family === 'wolf' ? wolf(s, look, c)
    : look.family === 'bear' ? bear(s, look, c)
    : look.family === 'owl' ? owl(s, look, c)
    : look.family === 'snake' ? snake(s, look, c)
    : look.family === 'turtle' ? turtle(s, look, c)
    : look.family === 'feline' ? feline(s, look, c)
    : look.family === 'deer' ? deer(s, look, c)
    : look.family === 'undead' ? (type === 'spectre' ? spectre : type === 'roi-dechu' ? fallenKing : revenant)(s, look, c)
    : boar(s, v, look, c);
  return { ...s.bake(mats), ...shape };
}

export interface UniqueMobModel {
  root: TransformNode;
  variant: MobVariant;
  family: MobFamily;
  /** Hauteur de la barre de vie (échelle comprise). */
  barY: number;
  update(dt: number, nowMs: number, state: 'idle' | 'chase' | 'return' | 'windup' | 'dead', moveSpeed: number, flashing: boolean): void;
  triggerAttack(nowMs: number): void;
  dispose(): void;
}

const ANGRY = new Color4(1, 0.2, 0.1, 1);
/** Durée d'un coup, dont la première part (`ELAN`) est l'anticipation. */
const STRIKE_MS = 480;
const ELAN = 0.28;
/** Os par squelette : le nombre est écrit dans le shader, le même pour tous = un seul programme à compiler. */
const BONES = 24;

export function buildUniqueMobModel(scene: Scene, id: string, type: string, shared: MobSharedAssets): UniqueMobModel {
  const look = mobLookFor(type);
  const v = mobVariantFor(id, type);
  const mats = shared.mats[look.detail ?? 'fur'];
  let model = shared.models.get(v.peltKey);
  if (!model) {
    model = sculpt(scene, `mob_${v.peltKey}`, v, type, mats);
    shared.models.set(v.peltKey, model);
  }
  const { bones, eyes: eyeSpots, barH } = model;

  const root = new TransformNode(`mob_${id}`, scene);
  root.metadata = { type, family: look.family };
  const skeleton = new Skeleton(root.name, root.name, scene);
  skeleton.useTextureToStoreBoneMatrices = false; // en uniformes : une texture par monstre repartirait au GPU à chaque image
  const nodes: TransformNode[] = [];
  for (const b of bones) {
    const from = b.parent < 0 ? [0, 0, 0] : bones[b.parent].at;
    const n = new TransformNode(`${root.name}_${b.name}`, scene);
    n.parent = b.parent < 0 ? root : nodes[b.parent];
    n.position.set(b.at[0] - from[0], b.at[1] - from[1], b.at[2] - from[2]);
    nodes.push(n);
    new Bone(n.name, skeleton, b.parent < 0 ? null : skeleton.bones[b.parent], Matrix.Translation(n.position.x, n.position.y, n.position.z)).linkTransformNode(n);
  }
  while (skeleton.bones.length < BONES) new Bone('', skeleton);
  const find = (name: string): number => bones.findIndex((b) => b.name === name);
  const rig: Rig = { node: (n) => nodes[find(n)], at: (n) => bones[find(n)].at, has: (n) => find(n) >= 0 };

  const skins = [model.lit, model.glow].filter((m) => m !== null).map((src) => {
    const m = new Mesh(`${root.name}_${src === model.lit ? 'corps' : 'lueur'}`, scene);
    src.geometry!.applyToMesh(m);
    m.parent = root;
    m.material = src.material;
    m.skeleton = skeleton;
    m.numBoneInfluencers = 2;
    m.isPickable = false;
    return m;
  });

  // Yeux : instances du mesh lumineux partagé, couleur par instance.
  const head = rig.at('head');
  const eyes = eyeSpots.map(({ at, size, color }, i) => {
    const inst = shared.eye.createInstance(`${root.name}_eye${i}`);
    inst.parent = rig.node('head');
    inst.position.set(at[0] - head[0], at[1] - head[1], at[2] - head[2]);
    inst.scaling.setAll(size);
    inst.isPickable = false;
    const calm = Color4.FromColor3(hex(color ?? v.eyeHex), 1);
    inst.instancedBuffers.color = calm;
    return { inst, calm, fixed: color !== undefined };
  });

  if (look.family === 'boar' && !look.elite) {
    // Deux sangliers du même pelage partagent leur géométrie : défenses, oreille coupée et anneau sont des échelles d'os
    for (const [side, name] of [['l', 'Left'], ['r', 'Right']] as const) {
      rig.node(`tusk${side}`).scaling.setAll(v.tuskMode === 'massive' ? 1.4 : v.tuskMode === `broken${name}` ? 0.45 : 1);
      if (v.earNotch === name.toLowerCase()) rig.node(`ear${side}`).scaling.setAll(0.5);
    }
    if (!v.hasNoseRing) rig.node('ring').scaling.setAll(0.001);
  }

  const { scale } = v;
  root.scaling.set(scale * v.widthScale, scale, scale);
  const animate = animatorFor(look.family, type, rig);
  const seed = (fnv1a(id) % 1000) / 10;
  const m: Motion = { t: 0, dt: 0, v: 0, go: 0, run: 0, alert: 0, turn: 0, rear: 0, wind: 0, hit: 0, hurt: 0, dead: 0 };
  let attackAt = -Infinity;
  let yaw = 0;
  let wasFlashing = false;
  let enraged = false;

  return {
    root,
    variant: v,
    family: look.family,
    barY: barH * scale,
    triggerAttack(nowMs) {
      attackAt = nowMs - (m.rear > 0.4 ? ELAN * STRIKE_MS : 0); // déjà armé : le coup part tout de suite
    },
    update(dt, nowMs, state, moveSpeed, flashing) {
      if (flashing !== wasFlashing) {
        wasFlashing = flashing;
        skins[0].material = flashing ? mats.flash : mats.lit;
      }
      const fighting = state === 'chase' || state === 'windup';
      if (fighting !== enraged) {
        enraged = fighting;
        for (const e of eyes) if (!e.fixed) e.inst.instancedBuffers.color = enraged ? ANGRY : e.calm;
      }
      const ease = (from: number, to: number, rate: number): number => from + (to - from) * (1 - Math.exp(-dt * rate));
      let spin = root.rotation.y - yaw;
      yaw = root.rotation.y;
      if (Math.abs(spin) > Math.PI) spin -= Math.sign(spin) * TAU;
      m.t = nowMs / 1000 + seed;
      m.dt = dt;
      m.v = state === 'dead' ? 0 : Math.min(12, moveSpeed / scale); // borné : une réapparition téléporte
      m.go = ease(m.go, smoothstep(0.1, 0.6, m.v), 10);
      m.run = ease(m.run, smoothstep(1.7, 3, m.v), 6);
      m.alert = ease(m.alert, fighting ? 1 : 0, 7);
      m.turn = ease(m.turn, dt > 0 ? Math.max(-6, Math.min(6, spin / dt)) : 0, 7);
      m.rear = ease(m.rear, state === 'windup' ? 1 : 0, state === 'windup' ? 6 : 18);
      m.hurt = ease(m.hurt, flashing ? 1 : 0, flashing ? 30 : 9);
      m.dead = state === 'dead' ? Math.min(1, m.dead + dt / 0.45) : 0;
      const p = (nowMs - attackAt) / STRIKE_MS;
      m.wind = p < 1 ? smoothstep(0, ELAN, p) * (1 - smoothstep(ELAN, ELAN + 0.14, p)) : 0;
      m.hit = p < 1 ? smoothstep(ELAN, ELAN + 0.16, p) * (1 - smoothstep(0.55, 1, p)) : 0;
      animate(m);
    },
    dispose() {
      root.dispose(false, false);
      skeleton.dispose();
    },
  };
}
