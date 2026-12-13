// Monstres 3D par FAMILLE, reconnaissables en silhouette : sanglier, loup, ours, chouette, serpent, tortue,
// félin, cerf. Chaque type du catalogue serveur a son look (famille, pelage, yeux, taille) ; une élite garde
// la silhouette de sa famille, plus grande (×1,4), d'une autre teinte et avec sa marque propre. Les pièces
// sont peintes puis fusionnées par os (≤ 7 meshes par monstre) ; les yeux sont des instances d'un seul mesh
// non éclairé (un draw call pour tous les yeux de la scène, lisibles de nuit, rouges en chasse).

import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import type { Material } from '@babylonjs/core/Materials/material';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
// Effet de bord requis par createInstance (docs/ARCHITECTURE.md, « Imports Babylon.js »).
import '@babylonjs/core/Meshes/instancedMesh';
import { mergeByBone, paintMaterials, partKit, tone, type Kit, type Paint, type PaintMaterials } from './paint';
import { furPeltTexture, type FurPattern } from './textures';

export type MobArchetype = 'briar' | 'mossback' | 'irontusk' | 'razorback' | 'alpha';
export type TuskMode = 'none' | 'symmetric' | 'brokenLeft' | 'brokenRight' | 'massive';
export type MobFamily = 'boar' | 'wolf' | 'bear' | 'owl' | 'snake' | 'turtle' | 'feline' | 'deer';
export type EliteMark = 'giantTusks' | 'blackMane' | 'paleEye' | 'rockBack' | 'mossSpikes' | 'frostClaws';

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
  'loup-gris': { family: 'wolf', base: '#70747c', accent: '#3e4248', belly: '#b6bac0', eye: '#e8d860', scale: 0.95 },
  'croc-noir': { family: 'wolf', base: '#232327', accent: '#0f0f12', belly: '#3c3c42', eye: '#ff3a20', scale: 1.4, elite: 'blackMane' },
  'loup-de-brume': { family: 'wolf', base: '#8c9cb4', accent: '#566a86', belly: '#d4deec', eye: '#b8f4ff', scale: 1 },
  'oeil-pale': { family: 'wolf', base: '#c6ccd6', accent: '#8a94a2', belly: '#eceff3', eye: '#ffffff', scale: 1.45, elite: 'paleEye' },
  'ours-brun': { family: 'bear', base: '#5c3c26', accent: '#3a2414', belly: '#7e5a3e', eye: '#ffb040', scale: 1 },
  'ours-des-falaises': { family: 'bear', base: '#9a8670', accent: '#6a5a48', belly: '#c6b298', eye: '#ffd070', scale: 1.1 },
  patriarche: { family: 'bear', base: '#6e5c4a', accent: '#463a2e', belly: '#9a8a78', eye: '#ffe08a', scale: 1.4, elite: 'rockBack' },
  harfang: { family: 'owl', base: '#f0eee8', accent: '#3c3a36', belly: '#ffffff', eye: '#ffd23a', scale: 1 },
  'vipere-des-roseaux': { family: 'snake', base: '#5e7c34', accent: '#26341a', belly: '#d0c87a', eye: '#ffd84a', scale: 1, detail: 'plain' },
  'tortue-des-vases': { family: 'turtle', base: '#4c5a34', accent: '#2e3820', belly: '#8a8456', eye: '#ffb84a', scale: 1, detail: 'plain' },
  'vieille-ecaille': { family: 'turtle', base: '#34402c', accent: '#1e2618', belly: '#6e6a48', eye: '#ff8a3a', scale: 1.4, elite: 'mossSpikes', detail: 'plain' },
  'lynx-des-neiges': { family: 'feline', base: '#ece8e0', accent: '#4e463e', belly: '#ffffff', eye: '#9ae8ff', scale: 1, detail: 'spotted' },
  'cerf-de-givre': { family: 'deer', base: '#8e7e6c', accent: '#d8ecfa', belly: '#ece4d8', eye: '#a8e0ff', scale: 1 },
  'griffe-blanche': { family: 'feline', base: '#f8faff', accent: '#dde6f0', belly: '#ffffff', eye: '#6ad0ff', scale: 1.4, elite: 'frostClaws' },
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
  accentHex: string;
  pattern: FurPattern;
  eyeHex: string;
  crestColorHex: string;
}

const ARCHETYPES: MobArchetype[] = ['briar', 'mossback', 'irontusk', 'razorback', 'alpha'];

// Variantes des sangliers ordinaires (les autres types prennent leur look).
const PELT_PALETTES: Record<MobArchetype, Array<{ base: string; accent: string; crest: string; pattern: FurPattern; eye: string }>> = {
  briar: [
    { base: '#5a3a26', accent: '#3c2416', crest: '#2a1a10', pattern: 'shaggy', eye: '#ffb238' },
    { base: '#6e452a', accent: '#482c1a', crest: '#362014', pattern: 'shaggy', eye: '#ffd046' },
  ],
  mossback: [
    { base: '#4a3e2e', accent: '#3d6e35', crest: '#4c7c3a', pattern: 'mossy', eye: '#9ae64e' },
    { base: '#42392c', accent: '#2f5e34', crest: '#3e6e36', pattern: 'mossy', eye: '#b8e858' },
  ],
  irontusk: [
    { base: '#3c3e44', accent: '#5c626e', crest: '#26282e', pattern: 'armored', eye: '#ff7828' },
    { base: '#34383f', accent: '#726658', crest: '#202228', pattern: 'armored', eye: '#ff942e' },
  ],
  razorback: [
    { base: '#7d4b28', accent: '#3a2212', crest: '#2c180c', pattern: 'striped', eye: '#ffc238' },
    { base: '#8c5a32', accent: '#442814', crest: '#381e10', pattern: 'striped', eye: '#ffe052' },
  ],
  alpha: [
    { base: '#4e2624', accent: '#8e5248', crest: '#261414', pattern: 'scarred', eye: '#ff3c28' },
    { base: '#40221f', accent: '#a26458', crest: '#1e1010', pattern: 'scarred', eye: '#ff5228' },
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
  const pal = ordinaryBoar ? palettes[(h >>> 3) % palettes.length] : { base: look.base, accent: look.belly, crest: look.accent, pattern: 'shaggy' as FurPattern, eye: look.eye };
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
    accentHex: pal.accent,
    pattern: pal.pattern,
    eyeHex: pal.eye,
    crestColorHex: pal.crest,
  };
}

export interface MobSharedAssets {
  mats: Record<'fur' | 'spotted' | 'plain', PaintMaterials>;
  eye: Mesh;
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
  return {
    mats,
    eye: src,
    dispose() {
      src.material?.dispose(false, false);
      src.dispose();
    },
  };
}

export interface UniqueMobModel {
  root: TransformNode;
  variant: MobVariant;
  family: MobFamily;
  /** Hauteur de la barre de vie (échelle comprise). */
  barY: number;
  update(dt: number, nowMs: number, state: 'idle' | 'chase' | 'return' | 'dead', moveSpeed: number, flashing: boolean): void;
  triggerAttack(nowMs: number): void;
  dispose(): void;
}

interface Eye { at: [number, number, number]; size: number; fixed?: Color4 }

/** Squelette commun : corps, tête, membres (pattes, ailes ou anneaux) ; les familles y accrochent leurs pièces. */
interface Body {
  body: TransformNode;
  head: TransformNode;
  limbs: TransformNode[];
  bodyY: number;
  headZ: number;
  barH: number;
  eyes: Eye[];
  /** Griffes lumineuses (instances du mesh des yeux, couleur fixe). */
  claws?: Array<{ parent: TransformNode; at: [number, number, number] }>;
}

interface Paints { base: Paint; accent: Paint; belly: Paint; dark: Paint; horn: Paint; hoof: Paint; metal: Paint; moss: Paint; rock: Paint }

/** Patte articulée à la hanche : cuisse, jarret, sabot ou patte posée au sol (y = -hauteur de hanche). */
function leg(k: Kit, body: TransformNode, x: number, z: number, hipY: number, top: number, up: Paint, down: Paint, foot: Paint, footShape: 'hoof' | 'paw' | 'big'): TransformNode {
  const pivot = k.node(body, x, -0.02, z);
  const len = hipY - 0.02;
  const footH = footShape === 'hoof' ? 0.07 : 0.06;
  const upper = (len - footH) * 0.55;
  const lower = len - footH - upper;
  k.at(k.cyl(upper, top, top * 0.78, 7), pivot, 0, -upper / 2, 0, up);
  k.at(k.cyl(lower, top * 0.72, top * 0.62, 6), pivot, 0, -upper - lower / 2, 0, down);
  if (footShape === 'hoof') k.at(k.cyl(footH, top * 0.62, top * 0.72, 6), pivot, 0, -len + footH / 2, 0.01, foot);
  else if (footShape === 'big') k.at(k.ball(top * 1.3, 7), pivot, 0, -len + footH * 0.45, 0.03, foot).scaling.set(1, 0.55, 1.25);
  else k.at(k.box(top * 0.85, footH, top * 1.2), pivot, 0, -len + footH / 2, 0.025, foot);
  return pivot;
}

function buildBoar(k: Kit, root: TransformNode, v: MobVariant, look: MobLook, c: Paints): Body {
  const bodyY = 0.52;
  const body = k.node(root, 0, bodyY, 0);
  const head = k.node(body, 0, 0.08, 0.44);
  const pelt = tone(v.baseHex);
  const crest = tone(v.crestColorHex);
  k.at(k.ball(0.72, 10), body, 0, 0.08, 0.12, pelt).scaling.set(1.06, 1.04, 1.15);
  k.at(k.ball(0.62, 9), body, 0, 0.04, -0.24, pelt).scaling.set(0.95, 0.96, 1.16);
  k.at(k.ball(0.56, 8), body, 0, 0.34, 0.16, crest).scaling.set(0.84, 0.72, 1.1);
  k.at(k.cyl(0.28, 0.055, 0.024, 6), body, 0, 0.08, -0.62, crest, 0.65);
  const gray = look.elite === 'giantTusks';
  if (v.archetype === 'briar' || v.archetype === 'razorback' || v.archetype === 'alpha' || gray) {
    const spines = gray ? 7 : v.archetype === 'alpha' ? 6 : 4;
    for (let s = 0; s < spines; s++) k.at(k.cyl(0.24 - s * 0.012, 0.012, 0.1, 4), body, 0, 0.44 - s * 0.03, 0.3 - s * 0.11, gray ? tone('#d2cec6') : crest, -0.45);
  }
  if (v.archetype === 'mossback') {
    for (const [mx, my, mz, r] of [[0, 0.38, 0.05, 0.24], [-0.22, 0.26, -0.1, 0.18], [0.22, 0.28, 0.02, 0.16]] as const) k.at(k.rock(r), body, mx, my, mz, c.moss).scaling.y = 0.55;
  }
  if (v.archetype === 'irontusk') {
    for (const sx of [-1, 1]) k.at(k.box(0.16, 0.36, 0.44), body, sx * 0.34, 0.12, 0.12, c.metal, 0, 0, sx * -0.25);
  }
  // Tête : crâne anguleux, front, groin, oreilles, défenses
  k.at(k.box(0.44, 0.38, 0.48), head, 0, 0.06, 0.18, pelt, 0.22);
  k.at(k.box(0.46, 0.1, 0.22), head, 0, 0.22, 0.24, crest, 0.18);
  if (v.archetype === 'alpha') k.at(k.box(0.34, 0.07, 0.28), head, 0, 0.27, 0.16, tone('#9c8e76', 'skin')); // plaque d'os du front
  k.at(k.cyl(0.22, 0.2, 0.25, 8), head, 0, -0.02, 0.46, pelt, Math.PI / 2 + 0.1);
  k.at(k.cyl(0.04, 0.22, 0.22, 8), head, 0, -0.03, 0.56, tone('#3a2620'), Math.PI / 2);
  if (v.hasNoseRing) k.at(k.ring(0.11, 0.022, 10), head, 0, -0.1, 0.55, tone('#d9a640', 'metal'), 0.3);
  for (const sx of [-1, 1]) {
    const notched = (sx < 0 && v.earNotch === 'left') || (sx > 0 && v.earNotch === 'right');
    k.at(k.cyl(notched ? 0.16 : 0.23, notched ? 0.04 : 0.01, 0.13, 5), head, sx * 0.2, 0.31, 0.08, pelt, 0.18, 0, sx * -0.58);
    if (v.archetype === 'mossback') k.at(k.cyl(0.34, 0.015, 0.06, 5), head, sx * 0.17, 0.32, 0.02, c.horn, -0.35, 0, sx * -0.45);
  }
  for (const sx of v.tuskMode === 'none' ? [] : [-1, 1]) {
    const broken = (sx < 0 && v.tuskMode === 'brokenLeft') || (sx > 0 && v.tuskMode === 'brokenRight');
    const giant = look.elite === 'giantTusks';
    const massive = v.tuskMode === 'massive';
    const len = broken ? 0.12 : giant ? 0.5 : massive ? 0.36 : 0.26;
    const tusk = k.at(k.cyl(len, broken ? 0.036 : 0.008, giant ? 0.1 : massive ? 0.072 : 0.056, 6), head, sx * 0.14, -0.05 + len * 0.15, 0.5, c.horn, 0.45, 0, sx * -0.45);
    if ((massive || giant) && !broken) k.at(k.cyl(giant ? 0.26 : 0.16, 0.006, giant ? 0.06 : 0.042, 5), tusk, sx * 0.02, len * 0.62, -0.02, c.horn, -0.75);
  }
  if (gray) k.at(k.cyl(0.2, 0.12, 0.02, 5), head, 0, -0.2, 0.3, tone('#d2cec6'), -0.3); // barbe grise
  const legs = ([[-0.24, 0.26], [0.24, 0.26], [-0.22, -0.3], [0.22, -0.3]] as const).map(([x, z]) => leg(k, body, x, z, bodyY, 0.16, pelt, crest, c.hoof, 'hoof'));
  return { body, head, limbs: legs, bodyY, headZ: 0.44, barH: 1.48, eyes: [-1, 1].map((sx) => ({ at: [sx * 0.16, 0.13, 0.36] as [number, number, number], size: 0.085 })) };
}

function buildWolf(k: Kit, root: TransformNode, look: MobLook, c: Paints): Body {
  const bodyY = 0.62;
  const body = k.node(root, 0, bodyY, 0);
  const head = k.node(body, 0, 0.2, 0.5);
  k.at(k.ball(0.5, 9), body, 0, 0.04, 0.14, c.base).scaling.set(0.85, 0.95, 1.25);
  k.at(k.ball(0.42, 8), body, 0, 0.03, -0.24, c.base).scaling.set(0.8, 0.85, 1.35);
  k.at(k.ball(0.36, 8), body, 0, -0.1, -0.02, c.belly).scaling.set(0.72, 0.55, 1.7);
  k.at(k.ball(0.48, 9), body, 0, 0.12, 0.36, look.elite === 'blackMane' ? c.accent : c.belly).scaling.set(0.95, 1, 0.8); // collerette
  // Queue touffue, portée basse
  // Le bout épais (haut du cylindre) pend vers l'arrière et le bas, pointe sombre au bout.
  k.at(k.cyl(0.5, 0.17, 0.07, 7), body, 0, -0.1, -0.7, c.base, -2.19);
  k.at(k.ball(0.17, 6), body, 0, -0.26, -0.92, c.accent);
  if (look.elite === 'blackMane') {
    // Crinière : collerette noire hérissée de mèches jusqu'aux épaules
    for (let i = 0; i < 9; i++) {
      const a = (i / 8 - 0.5) * 2.2;
      k.at(k.cyl(0.3, 0, 0.11, 4), body, Math.sin(a) * 0.2, 0.26 + Math.cos(a) * 0.08, 0.3 - Math.abs(a) * 0.05, tone('#34343a'), -0.7, 0, -a * 0.6);
    }
    for (let s = 0; s < 4; s++) k.at(k.cyl(0.2, 0, 0.09, 4), body, 0, 0.27, 0.1 - s * 0.14, tone('#34343a'), -0.6);
  }
  // Tête : crâne, long museau, truffe, mâchoire, oreilles dressées
  k.at(k.box(0.27, 0.24, 0.28), head, 0, 0.04, 0.05, c.base);
  k.at(k.box(0.15, 0.13, 0.28), head, 0, -0.02, 0.27, c.base, 0.08);
  k.at(k.box(0.07, 0.06, 0.06), head, 0, 0.01, 0.42, c.dark);
  k.at(k.box(0.13, 0.05, 0.22), head, 0, -0.09, 0.22, c.belly);
  for (const sx of [-1, 1]) k.at(k.cyl(0.17, 0, 0.1, 4), head, sx * 0.085, 0.22, -0.01, c.base, -0.1, Math.PI / 4, sx * -0.18);
  const eyes: Eye[] = [-1, 1].map((sx) => ({ at: [sx * 0.08, 0.09, 0.18] as [number, number, number], size: 0.06 }));
  if (look.elite === 'paleEye') {
    // Œil gauche crevé : cicatrice en travers ; l'œil droit, blanc et lumineux, plus grand.
    eyes.splice(0, 1);
    eyes[0].size = 0.085;
    eyes[0].fixed = new Color4(1, 1, 1, 1);
    k.at(k.box(0.04, 0.2, 0.03), head, -0.08, 0.09, 0.19, tone('#8a4646'), 0, 0, 0.5);
    k.at(k.box(0.025, 0.12, 0.02), head, 0.02, 0.0, 0.41, tone('#8a4646'), 0, 0, -0.6);
  }
  const legs = ([[-0.13, 0.26], [0.13, 0.26], [-0.12, -0.3], [0.12, -0.3]] as const).map(([x, z]) => leg(k, body, x, z, bodyY, 0.1, c.base, c.accent, c.dark, 'paw'));
  return { body, head, limbs: legs, bodyY, headZ: 0.5, barH: 1.3, eyes };
}

function buildBear(k: Kit, root: TransformNode, look: MobLook, c: Paints): Body {
  const bodyY = 0.68;
  const body = k.node(root, 0, bodyY, 0);
  const head = k.node(body, 0, 0.3, 0.64);
  k.at(k.ball(1, 10), body, 0, 0.1, -0.05, c.base).scaling.set(1, 0.9, 1.35);
  const back = look.elite === 'rockBack' ? tone('#e2ded6') : c.accent;
  k.at(k.ball(0.64, 9), body, 0, 0.4, 0.2, back).scaling.set(1, 0.85, 1.15); // bosse d'épaules
  k.at(k.ball(0.6, 8), body, 0, -0.14, 0.02, c.belly).scaling.set(0.9, 0.6, 1.5);
  k.at(k.ball(0.16, 6), body, 0, 0.22, -0.72, c.accent);
  if (look.elite === 'rockBack') {
    k.at(k.ball(0.8, 9, 0.5), body, 0, 0.3, -0.12, tone('#d6d2ca')).scaling.set(1, 0.6, 1.3); // dos blanchi
    for (const [x, y, z, r] of [[0, 0.56, 0.1, 0.17], [-0.2, 0.48, -0.2, 0.14], [0.22, 0.47, -0.08, 0.15], [0.04, 0.5, -0.4, 0.13], [-0.1, 0.62, 0.32, 0.12]] as const) {
      k.at(k.rock(r), body, x, y, z, c.rock).scaling.y = 0.7;
    }
  }
  // Tête ronde, museau court clair, truffe, oreilles rondes
  k.at(k.ball(0.48, 9), head, 0, 0, 0.04, c.base).scaling.set(1, 0.9, 1);
  k.at(k.cyl(0.2, 0.17, 0.22, 8), head, 0, -0.07, 0.26, c.belly, Math.PI / 2);
  k.at(k.ball(0.09, 6), head, 0, -0.05, 0.37, c.dark);
  for (const sx of [-1, 1]) k.at(k.ball(0.15, 6), head, sx * 0.16, 0.19, -0.02, c.base).scaling.z = 0.5;
  const legs = ([[-0.3, 0.34], [0.3, 0.34], [-0.28, -0.4], [0.28, -0.4]] as const).map(([x, z]) => leg(k, body, x, z, bodyY, 0.26, c.base, c.accent, c.dark, 'paw'));
  return { body, head, limbs: legs, bodyY, headZ: 0.64, barH: 1.75, eyes: [-1, 1].map((sx) => ({ at: [sx * 0.1, 0.07, 0.24] as [number, number, number], size: 0.07 })) };
}

function buildOwl(k: Kit, root: TransformNode, c: Paints): Body {
  const bodyY = 0.95; // vol stationnaire : son ombre de contact reste au sol
  const body = k.node(root, 0, bodyY, 0);
  const head = k.node(body, 0, 0.32, 0.02);
  k.at(k.ball(0.5, 10), body, 0, 0, 0, c.base).scaling.set(0.9, 1.15, 0.85);
  k.at(k.ball(0.36, 8), body, 0, -0.04, 0.1, c.belly).scaling.set(0.9, 1.2, 0.6);
  // Mouchetures sombres du harfang
  for (const [x, y, z] of [[0.12, 0.08, 0.15], [-0.1, -0.02, 0.17], [0.06, -0.14, 0.15], [-0.14, 0.12, 0.08], [0.16, -0.06, 0.08], [0, 0.16, -0.18], [-0.12, -0.1, -0.15], [0.1, 0.02, -0.19]] as const) {
    k.at(k.ball(0.06, 4), body, x, y, z, c.accent).scaling.set(1, 0.7, 0.4);
  }
  k.at(k.box(0.2, 0.04, 0.22), body, 0, -0.22, -0.2, c.base, 0.7);
  for (const sx of [-1, 1]) k.at(k.cyl(0.12, 0.05, 0.03, 5), body, sx * 0.07, -0.3, 0.06, tone('#c8a040', 'leather'));
  // Tête ronde, disque facial, bec crochu
  k.at(k.ball(0.38, 9), head, 0, 0, 0, c.base).scaling.set(1.05, 0.9, 1);
  k.at(k.ball(0.3, 8), head, 0, -0.01, 0.07, c.belly).scaling.set(1, 0.85, 0.6);
  k.at(k.cyl(0.08, 0, 0.05, 4), head, 0, -0.04, 0.19, c.dark, Math.PI / 2 + 0.3);
  // Ailes : pivot à l'épaule, rémiges sombres au bout
  const wings = [-1, 1].map((sx) => {
    const w = k.node(body, sx * 0.2, 0.12, 0);
    k.at(k.box(0.5, 0.04, 0.28), w, sx * 0.25, 0, -0.03, c.base);
    k.at(k.box(0.22, 0.03, 0.24), w, sx * 0.56, 0, -0.06, c.accent, 0, sx * 0.15, 0);
    return w;
  });
  return { body, head, limbs: wings, bodyY, headZ: 0.02, barH: 1.7, eyes: [-1, 1].map((sx) => ({ at: [sx * 0.075, 0.03, 0.15] as [number, number, number], size: 0.075 })) };
}

function buildSnake(k: Kit, root: TransformNode, c: Paints): Body {
  // Corps en 6 anneaux qui ondulent (positions recalculées à chaque image) + tête triangulaire dressée.
  const body = k.node(root, 0, 0, 0);
  const head = k.node(body, 0, 0.22, 0.12);
  const rings: TransformNode[] = [];
  for (let i = 0; i < 6; i++) {
    const r = k.node(body, 0, 0.08, -0.06 - i * 0.18);
    const w = 0.19 * (1 - i * 0.11);
    k.at(k.ball(w, 7), r, 0, 0, 0, c.base).scaling.set(1, 0.8, 2.1);
    k.at(k.box(w * 0.5, 0.02, w * 0.5), r, 0, w * 0.4, 0, c.accent, 0, Math.PI / 4, 0); // losange dorsal
    k.at(k.ball(w * 0.9, 5), r, 0, -w * 0.22, 0, c.belly).scaling.set(0.9, 0.4, 2);
    rings.push(r);
  }
  // Cou dressé, tête en fer de lance, langue
  k.at(k.cyl(0.2, 0.1, 0.15, 7), head, 0, -0.1, -0.06, c.base, 0.55);
  k.at(k.cyl(0.26, 0.06, 0.24, 3), head, 0, 0, 0.08, c.base, Math.PI / 2).scaling.set(1, 1, 0.45);
  k.at(k.box(0.09, 0.012, 0.14), head, 0, 0.035, 0.1, c.accent, 0, 0, 0);
  k.at(k.box(0.012, 0.006, 0.12), head, 0, -0.03, 0.27, tone('#c8283a'));
  return { body, head, limbs: rings, bodyY: 0, headZ: 0.12, barH: 0.8, eyes: [-1, 1].map((sx) => ({ at: [sx * 0.06, 0.035, 0.04] as [number, number, number], size: 0.04 })) };
}

function buildTurtle(k: Kit, root: TransformNode, look: MobLook, c: Paints): Body {
  const bodyY = 0.3;
  const body = k.node(root, 0, bodyY, 0);
  const head = k.node(body, 0, 0.02, 0.46);
  const skin = c.belly;
  // Carapace en dôme à plaques, bordure, plastron
  k.at(k.ball(0.92, 12, 0.5), body, 0, -0.02, 0, c.base).scaling.set(1, 0.72, 1.18);
  k.at(k.cyl(0.07, 0.94, 0.9, 16), body, 0, -0.04, 0, c.accent).scaling.z = 1.18;
  k.at(k.cyl(0.06, 0.8, 0.72, 12), body, 0, -0.11, 0, skin).scaling.z = 1.15;
  const plate = look.elite === 'mossSpikes' ? tone('#4a5c38') : tone('#66784a');
  for (const [x, y, z, r] of [[0, 0.32, 0, 0.2], [0, 0.27, 0.24, 0.16], [0, 0.27, -0.24, 0.16], [0.24, 0.22, 0.1, 0.15], [-0.24, 0.22, 0.1, 0.15], [0.24, 0.22, -0.14, 0.15], [-0.24, 0.22, -0.14, 0.15]] as const) {
    const n = k.at(k.cyl(0.04, r * 0.9, r, 6), body, x, y, z, plate);
    n.rotation.set(-z * 1.3, 0, x * 1.5); // posée sur le dôme
  }
  if (look.elite === 'mossSpikes') {
    for (const [x, y, z, r] of [[0.18, 0.28, 0.16, 0.14], [-0.2, 0.26, -0.2, 0.16], [0.08, 0.33, -0.12, 0.12], [-0.12, 0.3, 0.2, 0.1]] as const) k.at(k.rock(r), body, x, y, z, c.moss).scaling.y = 0.45;
    for (let i = 0; i < 7; i++) k.at(k.cyl(0.2, 0, 0.09, 5), body, 0, 0.36 - Math.abs(i - 3) * 0.04, -0.36 + i * 0.12, c.horn, (i - 3) * 0.18);
  }
  k.at(k.cyl(0.14, 0, 0.08, 5), body, 0, -0.06, -0.58, skin, -1.3);
  // Tête et cou (rentrés au repos)
  k.at(k.cyl(0.22, 0.12, 0.14, 8), head, 0, 0, -0.08, skin, Math.PI / 2);
  k.at(k.ball(0.2, 8), head, 0, 0.02, 0.08, skin).scaling.set(0.9, 0.8, 1.2);
  k.at(k.box(0.12, 0.02, 0.06), head, 0, -0.03, 0.18, c.dark);
  const legs = ([[-0.32, 0.3], [0.32, 0.3], [-0.3, -0.3], [0.3, -0.3]] as const).map(([x, z]) => {
    const p = k.node(body, x, -0.06, z);
    k.at(k.cyl(0.22, 0.15, 0.13, 7), p, 0, -0.1, 0, skin);
    k.at(k.ball(0.17, 6), p, 0, -0.22, 0.03, skin).scaling.set(1.1, 0.45, 1.3);
    return p;
  });
  return { body, head, limbs: legs, bodyY, headZ: 0.46, barH: 1.05, eyes: [-1, 1].map((sx) => ({ at: [sx * 0.06, 0.06, 0.14] as [number, number, number], size: 0.045 })) };
}

function buildFeline(k: Kit, root: TransformNode, look: MobLook, c: Paints): Body {
  const bodyY = 0.6;
  const body = k.node(root, 0, bodyY, 0);
  const head = k.node(body, 0, 0.18, 0.42);
  k.at(k.ball(0.46, 9), body, 0, 0.02, -0.06, c.base).scaling.set(0.8, 0.85, 1.6);
  k.at(k.ball(0.42, 9), body, 0, 0.06, 0.22, c.base).scaling.set(0.85, 0.95, 1);
  k.at(k.ball(0.34, 8), body, 0, -0.1, 0.02, c.belly).scaling.set(0.75, 0.5, 1.7);
  // Queue courte à bout noir
  k.at(k.cyl(0.18, 0.08, 0.06, 6), body, 0, 0.12, -0.44, c.base, -0.9);
  k.at(k.ball(0.08, 5), body, 0, 0.19, -0.52, c.accent);
  // Tête ronde, favoris, museau clair, oreilles triangulaires à pinceaux noirs
  k.at(k.ball(0.27, 9), head, 0, 0, 0, c.base).scaling.set(1.05, 0.9, 0.95);
  k.at(k.ball(0.14, 7), head, 0, -0.045, 0.11, c.belly).scaling.set(1, 0.7, 0.7);
  k.at(k.box(0.04, 0.03, 0.03), head, 0, -0.01, 0.17, tone('#c87a7a'));
  for (const sx of [-1, 1]) {
    k.at(k.ball(0.13, 6), head, sx * 0.11, -0.05, 0.02, c.belly).scaling.set(0.7, 1, 0.6);
    const ear = k.at(k.cyl(0.15, 0, 0.1, 3), head, sx * 0.08, 0.15, -0.01, c.base, 0, 0, sx * -0.15);
    k.at(k.cyl(0.09, 0, 0.025, 4), ear, 0, 0.1, 0, c.accent);
  }
  const big = look.elite === 'frostClaws' ? 'paw' : 'big';
  const legs = ([[-0.12, 0.26], [0.12, 0.26], [-0.12, -0.28], [0.12, -0.28]] as const).map(([x, z]) => leg(k, body, x, z, bodyY, 0.1, c.base, c.base, c.belly, big));
  const claws = look.elite === 'frostClaws'
    ? legs.flatMap((l) => [-0.03, 0, 0.03].map((dx) => ({ parent: l, at: [dx, -bodyY + 0.04, 0.09] as [number, number, number] })))
    : undefined;
  return { body, head, limbs: legs, bodyY, headZ: 0.42, barH: 1.25, eyes: [-1, 1].map((sx) => ({ at: [sx * 0.065, 0.035, 0.115] as [number, number, number], size: 0.05 })), claws };
}

function buildDeer(k: Kit, root: TransformNode, c: Paints): Body {
  const bodyY = 0.9;
  const body = k.node(root, 0, bodyY, 0);
  const head = k.node(body, 0, 0.56, 0.5);
  k.at(k.ball(0.5, 9), body, 0, 0.05, 0, c.base).scaling.set(0.8, 0.85, 1.65);
  k.at(k.ball(0.34, 8), body, 0, -0.1, 0.02, c.belly).scaling.set(0.7, 0.5, 1.9);
  k.at(k.ball(0.26, 7), body, 0, 0.1, -0.4, c.belly).scaling.set(0.9, 0.9, 0.5); // miroir blanc
  k.at(k.cyl(0.46, 0.13, 0.22, 8), body, 0, 0.3, 0.33, c.base, -0.62); // cou dressé
  // Tête allongée, truffe, oreilles, grands bois givrés
  k.at(k.cyl(0.3, 0.1, 0.17, 8), head, 0, -0.02, 0.1, c.base, Math.PI / 2 + 0.3);
  k.at(k.ball(0.07, 5), head, 0, -0.07, 0.26, c.dark);
  for (const sx of [-1, 1]) {
    k.at(k.cyl(0.16, 0.02, 0.08, 4), head, sx * 0.1, 0.06, -0.02, c.base, 0, 0, sx * -1.1);
    const beam = k.at(k.cyl(0.48, 0.025, 0.055, 6), head, sx * 0.07, 0.24, -0.06, c.accent, -0.35, 0, sx * -0.42);
    for (const [y, rz, rx, h] of [[-0.08, -0.9, 0.5, 0.2], [0.06, -0.7, 0.2, 0.22], [0.18, 0.2, -0.3, 0.18]] as const) {
      k.at(k.cyl(h, 0.012, 0.03, 5), beam, sx * 0.02, y + h * 0.4, 0.04, c.accent, rx, 0, sx * rz);
    }
  }
  const legs = ([[-0.12, 0.3], [0.12, 0.3], [-0.12, -0.32], [0.12, -0.32]] as const).map(([x, z]) => leg(k, body, x, z, bodyY, 0.085, c.base, c.base, c.dark, 'hoof'));
  return { body, head, limbs: legs, bodyY, headZ: 0.5, barH: 2.15, eyes: [-1, 1].map((sx) => ({ at: [sx * 0.07, 0.03, 0.05] as [number, number, number], size: 0.045 })) };
}

const ANGRY = new Color4(1, 0.2, 0.1, 1);

export function buildUniqueMobModel(scene: Scene, id: string, type: string, shared: MobSharedAssets): UniqueMobModel {
  const look = mobLookFor(type);
  const v = mobVariantFor(id, type);
  const root = new TransformNode(`mob_${id}`, scene);
  root.metadata = { type, family: look.family };
  const k = partKit(scene, `mob_${id}`);
  const c: Paints = {
    base: tone(look.base), accent: tone(look.accent), belly: tone(look.belly), dark: tone('#2a2420', 'leather'),
    horn: tone('#efe8d6', 'skin'), hoof: tone('#2a2420', 'leather'), metal: tone('#8c939e', 'metal'),
    moss: tone('#4f7a2e'), rock: tone('#6c7078', 'skin'),
  };
  const b = look.family === 'wolf' ? buildWolf(k, root, look, c)
    : look.family === 'bear' ? buildBear(k, root, look, c)
    : look.family === 'owl' ? buildOwl(k, root, c)
    : look.family === 'snake' ? buildSnake(k, root, c)
    : look.family === 'turtle' ? buildTurtle(k, root, look, c)
    : look.family === 'feline' ? buildFeline(k, root, look, c)
    : look.family === 'deer' ? buildDeer(k, root, c)
    : buildBoar(k, root, v, look, c);
  const mats = shared.mats[look.detail ?? 'fur'];
  const merged = mergeByBone(root, [root, b.body, b.head, ...b.limbs], mats, `mob_${id}`);
  const meshes = [...merged.values()].flat().map((p) => p.mesh);
  const own = new Map<Mesh, Material>(meshes.map((m) => [m, m.material!]));

  // Yeux et griffes : instances du mesh lumineux partagé, couleur par instance.
  const calm = Color4.FromColor3(Color3.FromHexString(look.eye), 1);
  const eyes: Array<{ inst: InstancedMesh; fixed?: Color4 }> = [];
  for (const e of b.eyes) {
    const inst = shared.eye.createInstance(`mob_${id}_eye${eyes.length}`);
    inst.parent = b.head; inst.position.set(...e.at); inst.scaling.setAll(e.size); inst.isPickable = false;
    inst.instancedBuffers.color = e.fixed ?? calm;
    eyes.push({ inst, fixed: e.fixed });
  }
  const frost = new Color4(0.42, 0.82, 1, 1);
  for (const [i, cl] of (b.claws ?? []).entries()) {
    const inst = shared.eye.createInstance(`mob_${id}_claw${i}`);
    inst.parent = cl.parent; inst.position.set(...cl.at); inst.scaling.set(0.025, 0.025, 0.07); inst.rotation.x = 0.5; inst.isPickable = false;
    inst.instancedBuffers.color = frost;
  }

  const scale = v.scale;
  const sx = v.scale * v.widthScale;
  root.scaling.set(sx, scale, scale);
  const { body, head, limbs, bodyY, headZ } = b;
  let stridePhase = (fnv1a(id) % 100) / 15;
  let attackUntil = 0;
  let attackStarted = 0;
  let wasFlashing = false;
  let enraged = false;
  let deathTimer = 0;
  const fam = look.family;
  const gallop = fam === 'bear' ? 11 : fam === 'turtle' ? 7 : fam === 'deer' ? 12 : 15;

  return {
    root,
    variant: v,
    family: fam,
    barY: b.barH * scale,
    triggerAttack(nowMs: number) {
      attackStarted = nowMs;
      attackUntil = nowMs + 340;
    },
    update(dt, nowMs, state, moveSpeed, flashing) {
      const t = nowMs / 1000;
      if (flashing !== wasFlashing) {
        wasFlashing = flashing;
        for (const m of meshes) m.material = flashing ? mats.flash : own.get(m)!;
      }
      const wantAngry = state === 'chase';
      if (wantAngry !== enraged) {
        enraged = wantAngry;
        for (const e of eyes) if (!e.fixed) e.inst.instancedBuffers.color = enraged ? ANGRY : calm;
      }

      if (state === 'dead') {
        deathTimer = Math.min(1, deathTimer + dt * 3.2);
        root.rotation.z = deathTimer * (Math.PI * 0.48);
        body.position.y = Math.max(fam === 'snake' ? 0 : 0.2, bodyY * (1 - deathTimer * 0.5));
        root.scaling.setAll(scale * (1 - deathTimer * 0.35));
        return;
      }
      if (deathTimer > 0) {
        deathTimer = 0;
        root.rotation.z = 0;
        root.scaling.set(sx, scale, scale);
      }
      const moving = moveSpeed > 0.15;

      // Attaque : bond / piqué / morsure
      if (nowMs < attackUntil) {
        const lunge = Math.sin(Math.min(1, (nowMs - attackStarted) / 340) * Math.PI);
        if (fam === 'snake') {
          head.position.z = headZ + lunge * 0.3;
          head.position.y = 0.22 + lunge * 0.06;
        } else {
          body.position.z = lunge * 0.34;
          body.position.y = bodyY + (fam === 'owl' ? -0.35 : 0.08) * lunge;
          head.rotation.x = 0.25 - lunge * 0.78;
          if (fam !== 'owl') { limbs[0].rotation.x = -0.6 * lunge; limbs[1].rotation.x = -0.6 * lunge; }
        }
        return;
      }
      body.position.z += (0 - body.position.z) * Math.min(1, dt * 12);

      if (fam === 'owl') {
        const flap = Math.sin(t * (state === 'chase' ? 15 : moving ? 12 : 8) + stridePhase);
        limbs[0].rotation.z = 0.2 + flap * 0.7;
        limbs[1].rotation.z = -limbs[0].rotation.z;
        body.position.y = bodyY + Math.sin(t * 2.4 + stridePhase) * 0.06 - flap * 0.02;
        body.rotation.x = state === 'chase' ? 0.35 : moving ? 0.18 : 0;
        head.rotation.y = state === 'idle' ? Math.sin(t * 0.45 + stridePhase) * 0.9 : 0;
      } else if (fam === 'snake') {
        stridePhase += dt * (state === 'chase' ? 11 : moving ? 8 : 1.6);
        const amp = moving || state === 'chase' ? 0.11 : 0.045;
        limbs.forEach((r, i) => {
          r.position.x = amp * Math.sin(stridePhase - (i + 1) * 0.95);
          r.rotation.y = -Math.cos(stridePhase - (i + 1) * 0.95) * amp * 4;
        });
        head.position.x = amp * 0.6 * Math.sin(stridePhase);
        head.position.z += (headZ - head.position.z) * Math.min(1, dt * 10);
        head.position.y = 0.22 + Math.sin(t * 1.3) * 0.02;
        head.rotation.y = Math.sin(t * 0.8 + stridePhase) * 0.3;
      } else if (state === 'chase' || moving) {
        const run = state === 'chase';
        stridePhase += dt * (run ? gallop : gallop * 0.57);
        const a = run ? 0.72 : 0.5;
        const g = Math.sin(stridePhase);
        if (run) {
          limbs[0].rotation.x = g * a;
          limbs[1].rotation.x = Math.sin(stridePhase + 0.45) * a;
          limbs[2].rotation.x = -g * a;
          limbs[3].rotation.x = -Math.sin(stridePhase + 0.45) * a;
        } else {
          limbs[0].rotation.x = g * a; limbs[3].rotation.x = g * a;
          limbs[1].rotation.x = -g * a; limbs[2].rotation.x = -g * a;
        }
        body.position.y = bodyY + Math.abs(Math.cos(stridePhase)) * (run ? 0.08 : 0.035);
        body.rotation.x = run ? Math.cos(stridePhase) * 0.08 : 0;
        head.rotation.x = run ? 0.34 + g * 0.07 : Math.sin(stridePhase * 2) * 0.05;
        head.rotation.y = 0;
        if (fam === 'turtle') head.position.z += (headZ - head.position.z) * Math.min(1, dt * 6);
      } else {
        // Repos : respiration, fouille du sol ; la tortue rentre la tête
        const kk = Math.min(1, dt * 8);
        for (const l of limbs) l.rotation.x += (0 - l.rotation.x) * kk;
        body.rotation.x += (0 - body.rotation.x) * kk;
        body.position.y = bodyY + Math.sin(t * 2.1 + stridePhase) * 0.016;
        const sniffWave = Math.max(0, Math.sin(t * 0.7 + stridePhase));
        const sniff = sniffWave > 0.75 ? (sniffWave - 0.75) * 4 : 0;
        head.rotation.x = (fam === 'deer' ? -0.1 : 0.1) + sniff * 0.42 + Math.sin(t * 9) * sniff * 0.06;
        head.rotation.y = Math.sin(t * 0.9 + stridePhase) * 0.14;
        if (fam === 'turtle') head.position.z += (headZ - 0.2 - head.position.z) * Math.min(1, dt * 2);
      }
      body.scaling.setAll(flashing ? 1.08 : 1);
    },
    dispose() {
      root.dispose(false, false);
    },
  };
}
