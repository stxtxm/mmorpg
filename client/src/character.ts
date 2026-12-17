// Personnages 3D stylisés heroic-fantasy : squelette articulé (hanches, buste, tête, épaules,
// coudes, genoux, cape 2 pans), visages expressifs, 4 peuples, 5 archétypes avec équipement
// et armes uniques, animations fluides (repos, course, attaque, compétence, esquive, coup reçu,
// K.O.). Aucun asset externe. Les pièces d'un même os sont fusionnées en un mesh à couleurs par
// sommet, sur deux matériaux partagés par toute la scène : ~14 draw calls par personnage, pas 60.

import type { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreatePolyhedron } from '@babylonjs/core/Meshes/Builders/polyhedronBuilder';
import { CreateRibbon } from '@babylonjs/core/Meshes/Builders/ribbonBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { mergeByBone, paint, paintMaterials, repaint, tone, type Paint, type Painted } from './paint';

export type BodyType = 'slim' | 'stocky';
export type RaceStyle = 'human' | 'elf' | 'dwarf' | 'orc';
export type CharacterArchetype = 'warrior' | 'ranger' | 'brawler' | 'brute' | 'mage';
export type HairStyle = 'hero' | 'braids' | 'mohawk' | 'hood' | 'wizard';
export type CharacterAction = 'idle' | 'walk' | 'attack' | 'skill' | 'dodge' | 'hurt' | 'dead';

export interface CharacterAnimInput {
  moving: boolean;
  action?: CharacterAction;
  actionProgress?: number; // 0..1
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
  aria: { race: 'elf', archetype: 'ranger', hairStyle: 'hood', outfitColor: '#266844', accentColor: '#4c3e26', hairColor: '#e2c15a', skinTone: '#ebd9be', eyeColor: '#46dc8a', cape: true, weapon: true },
  borin: { race: 'dwarf', bodyType: 'stocky', archetype: 'brawler', hairStyle: 'braids', outfitColor: '#8d4c24', accentColor: '#4a4f5a', hairColor: '#b85020', skinTone: '#daa778', eyeColor: '#e6a032', cape: false, weapon: true },
  selene: { race: 'human', archetype: 'mage', hairStyle: 'wizard', outfitColor: '#4d3298', accentColor: '#d9aa3c', hairColor: '#dce2f0', skinTone: '#ecd6c4', eyeColor: '#66d2ff', cape: true, weapon: true },
  kael: { race: 'human', archetype: 'warrior', hairStyle: 'hero', outfitColor: '#a22929', accentColor: '#505866', hairColor: '#3a2618', skinTone: '#ddb088', eyeColor: '#4088de', cape: true, weapon: true },
  nyx: { race: 'elf', archetype: 'mage', hairStyle: 'hero', outfitColor: '#2c3d72', accentColor: '#7850a8', hairColor: '#222638', skinTone: '#d8d2e2', eyeColor: '#b278ff', cape: true, weapon: true },
  orin: { race: 'dwarf', bodyType: 'stocky', archetype: 'warrior', hairStyle: 'braids', outfitColor: '#3c5e7c', accentColor: '#8c6a38', hairColor: '#563c28', skinTone: '#d4a074', eyeColor: '#4ba8d8', cape: true, weapon: true },
  talia: { race: 'human', archetype: 'ranger', hairStyle: 'braids', outfitColor: '#4e6c2e', accentColor: '#7a4d2c', hairColor: '#9c3a22', skinTone: '#e8bea0', eyeColor: '#52b85e', cape: true, weapon: true },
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

interface Proportions {
  height: number;
  width: number;
  headScale: number;
  legScale: number;
  shoulder: number;
  chestDepth: number;
}

function proportions(d: CharacterDesign): Proportions {
  const width = d.bodyType === 'stocky' ? 1.2 : 0.94;
  let height = 1, headScale = 1, legScale = 1, shoulder = 1, chestDepth = 1;
  switch (d.race) {
    case 'dwarf': height = 0.84; headScale = 1.14; legScale = 0.78; shoulder = 1.16; chestDepth = 1.14; break;
    case 'elf': height = 1.09; headScale = 0.94; legScale = 1.14; shoulder = 0.94; chestDepth = 0.92; break;
    case 'orc': height = 1.08; headScale = 1.08; legScale = 1.0; shoulder = 1.24; chestDepth = 1.18; break;
    default: break;
  }
  return { height, width, headScale, legScale, shoulder, chestDepth };
}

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

/** Os et gabarit offerts à l'habillage d'un PNJ : ses pièces peintes sont fusionnées avec le corps. */
export interface CharacterRig {
  root: TransformNode; hips: TransformNode; body: TransformNode; head: TransformNode;
  armL: TransformNode; armR: TransformNode; elbowL: TransformNode; elbowR: TransformNode;
  legL: TransformNode; legR: TransformNode; kneeL: TransformNode; kneeR: TransformNode;
  capePivot: TransformNode; weaponPivot: TransformNode; offhandPivot: TransformNode;
  /** Échelles de hauteur et de carrure du peuple / gabarit. */
  H: number; W: number;
}

let uid = 0;

// Rotation X du pivot de main au repos : ~3,2 rad = pointe vers le sol, un peu devant ; la brute porte sa
// hache sur l'épaule (bras plié, angle d'attaque) ; le mage tient son bâton droit.
const ATTACK_WEAPON_X = Math.PI * 0.45;
const REST_WEAPON_X: Record<CharacterArchetype, number> = { warrior: 3.2, ranger: 3.25, brawler: 3.3, brute: ATTACK_WEAPON_X, mage: 0.75 };

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

export function createCharacter(
  scene: Scene,
  rawDesign: CharacterDesign = DEFAULT_DESIGN,
  name = 'char',
  dress?: (rig: CharacterRig) => void,
): Character {
  const design = parseDesign(JSON.stringify(rawDesign));
  const arch = resolveArchetype(design);
  const hairStyle = resolveHairStyle(design, arch);
  const id = `${name.replace(/[^a-zA-Z0-9_-]/g, '')}_${uid++}`;

  const root = new TransformNode(`char_${id}`, scene);
  const hips = new TransformNode(`hips_${id}`, scene);
  hips.parent = root;
  const body = new TransformNode(`body_${id}`, scene);
  body.parent = hips;

  const P = proportions(design);
  const H = P.height, W = P.width;

  // Couleurs par rôle : les pièces sont peintes puis fusionnées par os sur les matériaux partagés de la scène.
  const mats = paintMaterials(scene);
  const skin = tone(hexToColor3(design.skinTone), 'skin');
  const cloth = tone(hexToColor3(design.outfitColor), 'cloth');
  const accent = tone(hexToColor3(design.accentColor), 'cloth');
  const hair = tone(hexToColor3(design.hairColor), 'cloth');
  const metal = tone(new Color3(0.74, 0.77, 0.83), 'metal');
  const gold = tone(new Color3(0.9, 0.7, 0.3), 'metal');
  const leather = tone(new Color3(0.4, 0.27, 0.17), 'leather');
  const scleraMat = tone(new Color3(0.96, 0.97, 0.98), 'skin');
  const irisMat = tone(hexToColor3(design.eyeColor ?? '#3a78c8'), 'skin');
  const pupilMat = tone(new Color3(0.05, 0.05, 0.07), 'skin');
  const ivoryMat = tone(new Color3(0.94, 0.91, 0.82), 'skin');
  const gem = tone(new Color3(0.42, 0.86, 1), 'skin');

  const hipY = 0.86 * H;
  hips.position.y = hipY;

  // --- BASSIN / CEINTURE / TASSETTES ---
  const pelvis = CreateCylinder(`pelvis_${id}`, { height: 0.19 * H, diameterTop: 0.36 * W, diameterBottom: 0.41 * W, tessellation: 10 }, scene);
  pelvis.parent = body; pelvis.position.y = 0.02 * H; pelvis.scaling.z = 0.76 * P.chestDepth; paint(pelvis, accent);

  const belt = CreateCylinder(`belt_${id}`, { height: 0.08 * H, diameter: 0.43 * W, tessellation: 12 }, scene);
  belt.parent = body; belt.position.y = 0.11 * H; belt.scaling.z = 0.78 * P.chestDepth; paint(belt, leather);

  const buckle = CreateBox(`buckle_${id}`, { width: 0.11 * W, height: 0.08 * H, depth: 0.05 }, scene);
  buckle.parent = body; buckle.position.set(0, 0.11 * H, 0.17 * W * P.chestDepth); paint(buckle, gold);

  // Sacoche de ceinture (détail artisanal)
  const pouch = CreateBox(`pouch_${id}`, { width: 0.1 * W, height: 0.11 * H, depth: 0.08 * W }, scene);
  pouch.parent = body; pouch.position.set(-0.2 * W, 0.05 * H, 0.08 * W); pouch.rotation.z = 0.12; paint(pouch, leather);

  // Pan de tunique / robe (mage a une longue robe fendue, guerrier/rôdeur des tassettes)
  if (arch === 'mage') {
    const robeSkirt = CreateCylinder(`robe_${id}`, { height: 0.56 * H, diameterTop: 0.38 * W, diameterBottom: 0.58 * W, tessellation: 12 }, scene);
    robeSkirt.parent = body; robeSkirt.position.y = -0.22 * H; robeSkirt.scaling.z = 0.84; paint(robeSkirt, cloth);
    const stole = CreateBox(`stole_${id}`, { width: 0.14 * W, height: 0.52 * H, depth: 0.04 }, scene);
    stole.parent = body; stole.position.set(0, -0.2 * H, 0.19 * W); paint(stole, accent);
  } else {
    const tabard = CreateBox(`tabard_${id}`, { width: 0.2 * W, height: 0.32 * H, depth: 0.03 }, scene);
    tabard.parent = body; tabard.position.set(0, -0.09 * H, 0.16 * W * P.chestDepth); paint(tabard, cloth);
    for (const sx of [-1, 1]) {
      const tasset = CreateBox(`tasset${sx}_${id}`, { width: 0.14 * W, height: 0.2 * H, depth: 0.18 * W }, scene);
      tasset.parent = body; tasset.position.set(sx * 0.19 * W, -0.04 * H, 0);
      tasset.rotation.z = sx * -0.14;
      paint(tasset, arch === 'warrior' || arch === 'brawler' ? metal : leather);
    }
  }

  // --- TORSE SCULPTÉ (taille fine -> épaules héroïques) ---
  const chestH = 0.5 * H;
  const torso = CreateCylinder(`torso_${id}`, {
    height: chestH,
    diameterTop: 0.44 * W * P.shoulder,
    diameterBottom: 0.33 * W,
    tessellation: 12,
  }, scene);
  torso.parent = body; torso.position.y = 0.36 * H; torso.scaling.z = 0.72 * P.chestDepth; paint(torso, cloth);

  // Plastron / harnais selon l'archétype
  if (arch === 'warrior' || arch === 'brawler') {
    const plate = CreateCylinder(`plate_${id}`, {
      height: 0.3 * H,
      diameterTop: 0.46 * W * P.shoulder,
      diameterBottom: 0.37 * W,
      tessellation: 10,
    }, scene);
    plate.parent = body; plate.position.y = 0.43 * H; plate.scaling.z = 0.76 * P.chestDepth; paint(plate, metal);
    const crest = CreateCylinder(`crest_${id}`, { height: 0.04, diameter: 0.14 * W, tessellation: 6 }, scene);
    crest.parent = body; crest.rotation.x = Math.PI / 2; crest.position.set(0, 0.46 * H, 0.18 * W * P.chestDepth); paint(crest, gold);
  } else if (arch === 'ranger' || arch === 'brute') {
    const strap = CreateBox(`strap_${id}`, { width: 0.09 * W, height: 0.56 * H, depth: 0.32 * W * P.chestDepth }, scene);
    strap.parent = body; strap.position.set(0, 0.38 * H, 0); strap.rotation.z = 0.56; paint(strap, leather);
    const collar = CreateTorus(`collar_${id}`, { diameter: 0.34 * W * P.shoulder, thickness: 0.075 * H, tessellation: 14 }, scene);
    collar.parent = body; collar.position.y = 0.59 * H; collar.scaling.z = 0.8; paint(collar, arch === 'brute' ? ivoryMat : leather);
  } else {
    // Mage : col haut arcanique doré, arrêté sous le menton (plus haut, il cernait la mâchoire comme une barbe)
    const collar = CreateCylinder(`mageCollar_${id}`, { height: 0.16 * H, diameterTop: 0.36 * W, diameterBottom: 0.28 * W, tessellation: 10, sideOrientation: 2 }, scene);
    collar.parent = body; collar.position.set(0, 0.52 * H, -0.02); paint(collar, accent);
  }

  // Carquois dans le dos pour le rôdeur
  if (arch === 'ranger') {
    const quiver = CreateCylinder(`quiver_${id}`, { height: 0.46 * H, diameterTop: 0.11, diameterBottom: 0.08, tessellation: 8 }, scene);
    quiver.parent = body; quiver.position.set(-0.08 * W, 0.44 * H, -0.17 * W * P.chestDepth);
    quiver.rotation.z = -0.35; quiver.rotation.x = 0.15; paint(quiver, leather);
    for (let f = 0; f < 3; f++) {
      const fletch = CreateCylinder(`fletch${f}_${id}`, { height: 0.1, diameterTop: 0.04, diameterBottom: 0.01, tessellation: 4 }, scene);
      fletch.parent = quiver; fletch.position.set((f - 1) * 0.024, 0.26 * H, 0); paint(fletch, gold);
    }
  }

  // --- TÊTE & VISAGE EXPRESSIF ---
  const head = new TransformNode(`head_${id}`, scene);
  head.parent = body;
  head.position.y = 0.67 * H;

  const neck = CreateCylinder(`neck_${id}`, { height: 0.12 * H, diameter: 0.13 * W * P.headScale, tessellation: 10 }, scene);
  neck.parent = head; neck.position.y = -0.05 * H; paint(neck, skin);

  const hs = P.headScale;
  const skull = CreateSphere(`headM_${id}`, { diameter: 0.34 * H * hs, segments: 16 }, scene);
  skull.parent = head; skull.position.y = 0.08 * H; skull.scaling.set(0.96, 1.08, 0.98); paint(skull, skin);

  const jaw = CreateCylinder(`jaw_${id}`, {
    height: 0.12 * H,
    diameterTop: 0.28 * H * hs,
    diameterBottom: design.race === 'orc' || design.race === 'dwarf' ? 0.24 * H * hs : 0.17 * H * hs,
    tessellation: 8,
  }, scene);
  jaw.parent = head; jaw.position.set(0, -0.01 * H, 0.015 * H); jaw.scaling.z = 0.92; paint(jaw, skin);

  // Nez sculpté + arcade sourcilière
  const faceZ = 0.155 * H * hs;
  const nose = CreateCylinder(`nose_${id}`, { height: 0.065 * H, diameterTop: 0.018 * H, diameterBottom: 0.042 * H, tessellation: 5 }, scene);
  nose.parent = head; nose.position.set(0, 0.05 * H, faceZ + 0.014 * H); nose.rotation.x = -0.25; paint(nose, skin);

  // Yeux expressifs (sclère + iris coloré + pupille + sourcils)
  for (const sx of [-1, 1]) {
    const eyePivot = new TransformNode(`eyeP_${sx}_${id}`, scene);
    eyePivot.parent = head;
    eyePivot.position.set(sx * 0.056 * H * hs, 0.088 * H, faceZ * 0.92);

    const sclera = CreateSphere(`sclera${sx}_${id}`, { diameter: 0.054 * H * hs, segments: 8 }, scene);
    sclera.parent = eyePivot; sclera.scaling.set(1.1, 0.86, 0.55); paint(sclera, scleraMat);

    const iris = CreateSphere(`iris${sx}_${id}`, { diameter: 0.036 * H * hs, segments: 8 }, scene);
    iris.parent = eyePivot; iris.position.z = 0.012 * H * hs; iris.scaling.set(1, 1, 0.45); paint(iris, irisMat);

    const pupil = CreateSphere(`pupil${sx}_${id}`, { diameter: 0.02 * H * hs, segments: 6 }, scene);
    pupil.parent = eyePivot; pupil.position.z = 0.018 * H * hs; pupil.scaling.set(1, 1, 0.45); paint(pupil, pupilMat);

    const brow = CreateBox(`brow${sx}_${id}`, { width: 0.066 * H * hs, height: 0.016 * H, depth: 0.026 * H }, scene);
    brow.parent = head;
    brow.position.set(sx * 0.056 * H * hs, 0.122 * H, faceZ * 0.94);
    brow.rotation.z = design.race === 'orc' || arch === 'warrior' ? sx * -0.22 : sx * 0.06;
    paint(brow, hair);
  }

  // Bouche discrète
  const mouth = CreateBox(`mouth_${id}`, { width: 0.055 * H * hs, height: 0.011 * H, depth: 0.016 * H }, scene);
  mouth.parent = head; mouth.position.set(0, -0.005 * H, faceZ * 0.92); paint(mouth, leather);

  // Oreilles (humaines rondes, elfes longues effilées, orcs pointues larges)
  for (const sx of [-1, 1]) {
    if (design.race === 'elf') {
      const ear = CreateCylinder(`ear${sx}_${id}`, { height: 0.18 * H * hs, diameterTop: 0, diameterBottom: 0.052 * H * hs, tessellation: 5 }, scene);
      ear.parent = head; ear.position.set(sx * 0.16 * H * hs, 0.09 * H, -0.02);
      ear.rotation.z = sx * -1.08; ear.rotation.y = sx * -0.35; paint(ear, skin);
    } else if (design.race === 'orc') {
      const ear = CreateCylinder(`ear${sx}_${id}`, { height: 0.11 * H * hs, diameterTop: 0, diameterBottom: 0.055 * H * hs, tessellation: 5 }, scene);
      ear.parent = head; ear.position.set(sx * 0.16 * H * hs, 0.08 * H, 0);
      ear.rotation.z = sx * -0.95; paint(ear, skin);
    } else {
      const ear = CreateSphere(`ear${sx}_${id}`, { diameter: 0.06 * H * hs, segments: 6 }, scene);
      ear.parent = head; ear.position.set(sx * 0.155 * H * hs, 0.07 * H, 0); ear.scaling.set(0.45, 0.9, 0.7); paint(ear, skin);
    }
  }

  // Défenses d'orc recourbées
  if (design.race === 'orc') {
    for (const sx of [-1, 1]) {
      const tusk = CreateCylinder(`tusk${sx}_${id}`, { height: 0.075 * H, diameterTop: 0.004, diameterBottom: 0.024 * H, tessellation: 6 }, scene);
      tusk.parent = head; tusk.position.set(sx * 0.044 * H, 0.005 * H, faceZ * 0.98);
      tusk.rotation.x = 0.25; tusk.rotation.z = sx * -0.18; paint(tusk, ivoryMat);
    }
  }

  // Barbe tressée sculptée pour les nains (avec anneaux dorés)
  if (design.race === 'dwarf') {
    const mustache = CreateBox(`stache_${id}`, { width: 0.18 * H * hs, height: 0.04 * H, depth: 0.06 * H }, scene);
    mustache.parent = head; mustache.position.set(0, 0.015 * H, faceZ * 0.94); paint(mustache, hair);
    for (const bx of [-0.045, 0, 0.045]) {
      const braid = CreateCylinder(`beard_${bx}_${id}`, { height: 0.22 * H, diameterTop: 0.075 * H, diameterBottom: 0.03 * H, tessellation: 6 }, scene);
      braid.parent = head; braid.position.set(bx * H * hs, -0.09 * H, faceZ * 0.72);
      braid.rotation.x = -0.16; paint(braid, hair);
      if (bx !== 0) {
        const ring = CreateTorus(`bring_${bx}_${id}`, { diameter: 0.06 * H, thickness: 0.014 * H, tessellation: 8 }, scene);
        ring.parent = braid; ring.position.y = -0.04 * H; paint(ring, gold);
      }
    }
  }

  // Coiffure / Coiffe unique selon style
  buildHeadgear(scene, id, head, hairStyle, H, hs, hair, cloth, accent, gold);

  // --- BRAS ARTICULÉS (ÉPAULE -> COUDE -> AVANT-BRAS -> MAIN) ---
  const shoulderY = 0.56 * H;
  const shoulderX = 0.25 * W * P.shoulder;
  const armL = new TransformNode(`armL_${id}`, scene); armL.parent = body; armL.position.set(-shoulderX, shoulderY, 0);
  const armR = new TransformNode(`armR_${id}`, scene); armR.parent = body; armR.position.set(shoulderX, shoulderY, 0);
  const elbowL = new TransformNode(`elbowL_${id}`, scene);
  const elbowR = new TransformNode(`elbowR_${id}`, scene);

  const upperLen = 0.25 * H;
  const foreLen = 0.24 * H;

  for (const [pivot, elbow, sx] of [[armL, elbowL, -1], [armR, elbowR, 1]] as const) {
    // Épaulière sculptée selon l'archétype
    if (arch === 'warrior') {
      const pad = CreateSphere(`pad${sx}_${id}`, { diameter: 0.22 * W * P.shoulder, segments: 10, slice: 0.58 }, scene);
      pad.parent = pivot; pad.position.set(sx * 0.02, 0.02 * H, 0); pad.rotation.z = sx * -0.35; paint(pad, metal);
      const rim = CreateTorus(`padRim${sx}_${id}`, { diameter: 0.2 * W * P.shoulder, thickness: 0.026, tessellation: 12 }, scene);
      rim.parent = pad; rim.position.y = -0.01; paint(rim, gold);
    } else if (arch === 'brute') {
      const pad = CreateSphere(`pad${sx}_${id}`, { diameter: 0.24 * W * P.shoulder, segments: 9, slice: 0.55 }, scene);
      pad.parent = pivot; pad.position.set(sx * 0.02, 0.02 * H, 0); pad.rotation.z = sx * -0.4; paint(pad, sx < 0 ? metal : leather);
      if (sx < 0) {
        for (let k = 0; k < 3; k++) {
          const spike = CreateCylinder(`pspike${k}_${id}`, { height: 0.14 * H, diameterTop: 0, diameterBottom: 0.045 * H, tessellation: 5 }, scene);
          spike.parent = pad; spike.position.set(-0.04 + k * 0.04, 0.08 * H, (k - 1) * 0.05); spike.rotation.z = 0.55; paint(spike, ivoryMat);
        }
      }
    } else if (arch === 'brawler') {
      const pad = CreateCylinder(`pad${sx}_${id}`, { height: 0.11 * H, diameterTop: 0.16 * W, diameterBottom: 0.24 * W, tessellation: 8 }, scene);
      pad.parent = pivot; pad.position.set(sx * 0.02, 0.01 * H, 0); pad.rotation.z = sx * -0.3; paint(pad, metal);
    } else if (arch === 'mage') {
      const pad = CreateCylinder(`pad${sx}_${id}`, { height: 0.1 * H, diameterTop: 0.14 * W, diameterBottom: 0.24 * W, tessellation: 8 }, scene);
      pad.parent = pivot; pad.position.set(sx * 0.02, 0.01 * H, 0); pad.rotation.z = sx * -0.42; paint(pad, accent);
    } else {
      const pad = CreateSphere(`pad${sx}_${id}`, { diameter: 0.18 * W * P.shoulder, segments: 8, slice: 0.55 }, scene);
      pad.parent = pivot; pad.position.y = 0.01 * H; pad.rotation.z = sx * -0.3; paint(pad, accent);
    }

    const upper = CreateCylinder(`upper${sx}_${id}`, { height: upperLen, diameterTop: 0.13 * W, diameterBottom: 0.11 * W, tessellation: 8 }, scene);
    upper.parent = pivot; upper.position.y = -upperLen / 2; paint(upper, arch === 'brute' ? skin : cloth);

    elbow.parent = pivot;
    elbow.position.set(0, -upperLen, 0);

    const fore = CreateCylinder(`fore${sx}_${id}`, { height: foreLen, diameterTop: 0.105 * W, diameterBottom: 0.092 * W, tessellation: 8 }, scene);
    fore.parent = elbow; fore.position.y = -foreLen / 2; paint(fore, skin);

    const bracer = CreateCylinder(`bracer${sx}_${id}`, { height: 0.14 * H, diameterTop: 0.125 * W, diameterBottom: 0.108 * W, tessellation: 8 }, scene);
    bracer.parent = elbow; bracer.position.y = -foreLen * 0.68;
    paint(bracer, arch === 'warrior' || arch === 'brawler' ? metal : leather);

    const hand = CreateSphere(`hand${sx}_${id}`, { diameter: 0.105 * W, segments: 8 }, scene);
    hand.parent = elbow; hand.position.y = -foreLen - 0.02 * H; hand.scaling.set(0.9, 1.05, 1.05); paint(hand, skin);
  }

  // --- JAMBES ARTICULÉES (HANCHE -> GENOU -> BOTTE À REVERS) ---
  const legL = new TransformNode(`legL_${id}`, scene); legL.parent = hips; legL.position.set(-0.12 * W, 0, 0);
  const legR = new TransformNode(`legR_${id}`, scene); legR.parent = hips; legR.position.set(0.12 * W, 0, 0);
  const kneeL = new TransformNode(`kneeL_${id}`, scene);
  const kneeR = new TransformNode(`kneeR_${id}`, scene);

  const thighLen = 0.42 * H * P.legScale;
  const shinLen = 0.36 * H * P.legScale;

  for (const [pivot, knee, sx] of [[legL, kneeL, -1], [legR, kneeR, 1]] as const) {
    const thigh = CreateCylinder(`thigh${sx}_${id}`, { height: thighLen, diameterTop: 0.165 * W, diameterBottom: 0.132 * W, tessellation: 8 }, scene);
    thigh.parent = pivot; thigh.position.y = -thighLen / 2; paint(thigh, accent);

    knee.parent = pivot;
    knee.position.set(0, -thighLen, 0);

    const kneepad = CreateSphere(`kneepad${sx}_${id}`, { diameter: 0.12 * W, segments: 7 }, scene);
    kneepad.parent = knee; kneepad.position.set(0, 0, 0.04 * W); kneepad.scaling.z = 0.65;
    paint(kneepad, arch === 'warrior' || arch === 'brawler' ? metal : leather);

    const shin = CreateCylinder(`shin${sx}_${id}`, { height: shinLen, diameterTop: 0.13 * W, diameterBottom: 0.105 * W, tessellation: 8 }, scene);
    shin.parent = knee; shin.position.y = -shinLen / 2; paint(shin, cloth);

    const bootCuff = CreateCylinder(`cuff${sx}_${id}`, { height: 0.14 * H, diameterTop: 0.145 * W, diameterBottom: 0.125 * W, tessellation: 8 }, scene);
    bootCuff.parent = knee; bootCuff.position.y = -shinLen * 0.72; paint(bootCuff, leather);

    const boot = CreateBox(`boot${sx}_${id}`, { width: 0.13 * W, height: 0.095 * H, depth: 0.23 * W }, scene);
    boot.parent = knee; boot.position.set(0, -shinLen - 0.03 * H, 0.045 * W); paint(boot, leather);
  }

  // --- CAPE ARTICULÉE EN 2 PANS + FERMOIR ---
  const capePivot = new TransformNode(`capePivot_${id}`, scene);
  capePivot.parent = body;
  capePivot.position.set(0, 0.6 * H, -0.14 * W * P.chestDepth);
  const capeClasp = CreateBox(`capeClasp_${id}`, { width: 0.34 * W, height: 0.05 * H, depth: 0.05 }, scene);
  capeClasp.parent = capePivot; paint(capeClasp, gold);
  // Rangée de 3 points galbée vers l'arrière (le milieu du pan se creuse comme un tissu).
  const capeRow = (y: number, half: number, bulge: number): Vector3[] =>
    [new Vector3(-half, y, -0.02), new Vector3(0, y, -0.02 - bulge), new Vector3(half, y, -0.02)];
  const capeA = CreateRibbon(`capeA_${id}`, { pathArray: [capeRow(0, 0.18 * W, 0.03), capeRow(-0.36 * H, 0.23 * W, 0.06)], sideOrientation: Mesh.DOUBLESIDE }, scene);
  capeA.parent = capePivot; paint(capeA, accent);
  const capeTail = new TransformNode(`capeTail_${id}`, scene);
  capeTail.parent = capePivot; capeTail.position.set(0, -0.36 * H, 0);
  const capeB = CreateRibbon(`capeB_${id}`, {
    pathArray: [capeRow(0, 0.23 * W, 0.06), capeRow(-0.21 * H, 0.27 * W, 0.07), capeRow(-0.42 * H, 0.3 * W, 0.05)],
    sideOrientation: Mesh.DOUBLESIDE,
  }, scene);
  capeB.parent = capeTail; paint(capeB, accent);

  // --- ARMES & MAIN GAUCHE UNIQUES PAR ARCHÉTYPE ---
  const weaponPivot = new TransformNode(`weaponPivot_${id}`, scene);
  weaponPivot.parent = elbowR;
  weaponPivot.position.set(0, -foreLen - 0.02 * H, 0.03);
  weaponPivot.rotation.x = ATTACK_WEAPON_X;

  const medallionPivot = new TransformNode(`medallion_${id}`, scene);
  medallionPivot.parent = body; medallionPivot.position.set(0, 0.68 * H, 0.17 * W);
  const pendant = CreateSphere(`pendant_${id}`, { diameter: 0.11 * H, segments: 8 }, scene); pendant.parent = medallionPivot; pendant.scaling.z = 0.35; paint(pendant, gold);
  const jewel = CreateSphere(`jewel_${id}`, { diameter: 0.055 * H, segments: 8 }, scene); jewel.parent = medallionPivot; jewel.position.z = 0.025 * H; jewel.scaling.z = 0.35; paint(jewel, gold);
  const offhandPivot = new TransformNode(`offhandPivot_${id}`, scene);
  offhandPivot.parent = elbowL;
  offhandPivot.position.set(0, -foreLen - 0.02 * H, 0.03);

  const mageCrystal = buildEquipment(scene, id, arch, H, weaponPivot, offhandPivot, { leather, metal, gold, accent, ivoryMat, gem });
  if (mageCrystal) paint(mageCrystal, gem);

  const bodyScaleY = design.bodyType === 'stocky' ? 0.96 : 1;
  body.scaling.set(1, bodyScaleY, 1);

  // Habillage propre à un PNJ (pièces peintes, fusionnées avec le reste), puis fusion par os : ~14 meshes.
  dress?.({ root, hips, body, head, armL, armR, elbowL, elbowR, legL, legR, kneeL, kneeR, capePivot, weaponPivot, offhandPivot, H, W });
  const bones = [root, hips, body, head, armL, armR, elbowL, elbowR, legL, legR, kneeL, kneeR, capePivot, capeTail, weaponPivot, offhandPivot, medallionPivot];
  const merged = mergeByBone(root, bones, mats, `char_${id}`);
  const painted: Painted[] = [...merged.values()].flat();
  const meshesOf = (...nodes: TransformNode[]): Mesh[] => nodes.flatMap((n) => (merged.get(n) ?? []).map((p) => p.mesh));
  const capeMeshes = meshesOf(capePivot, capeTail);
  const weaponMeshes = meshesOf(weaponPivot, offhandPivot);
  const medallionMeshes = meshesOf(medallionPivot);
  const setMedallion = (v: boolean): void => { for (const m of medallionMeshes) m.setEnabled(v); };
  setMedallion(false);
  const setCapeVisible = (v: boolean): void => { for (const m of capeMeshes) m.setEnabled(v); };
  const setWeaponVisible = (v: boolean): void => { for (const m of weaponMeshes) m.setEnabled(v); };
  setCapeVisible(design.cape);
  setWeaponVisible(design.weapon);

  // État d'animation interpolé
  let walkPhase = 0;
  let curHipY = hipY;
  let curBodyRotX = 0;
  let curBodyRotY = 0;
  let curArmLX = -0.15, curArmLZ = -0.12, curElbowLX = -0.35;
  let curArmRX = -0.18, curArmRZ = 0.12, curElbowRX = -0.35;
  let curLegLX = 0, curLegRX = 0, curKneeLX = 0.08, curKneeRX = 0.08;
  let curCapeX = -0.12, curCapeTailX = -0.08;
  let curRootRotX = 0, curRootY = 0, curBodyYaw = 0;
  let curWeaponX = REST_WEAPON_X[arch];
  weaponPivot.rotation.x = curWeaponX;

  const char: Character = {
    root,
    hips,
    body,
    head,
    armL,
    armR,
    elbowL,
    elbowR,
    legL,
    legR,
    kneeL,
    kneeR,
    capePivot,
    weaponPivot,
    design: { ...design },
    setMedallion,
    // Couleurs et accessoires seulement : un changement de peuple, d'archétype ou de coiffure reconstruit.
    applyDesign(d: CharacterDesign) {
      char.design = { ...d };
      skin.color = hexToColor3(d.skinTone);
      cloth.color = hexToColor3(d.outfitColor);
      accent.color = hexToColor3(d.accentColor);
      hair.color = hexToColor3(d.hairColor);
      if (d.eyeColor) irisMat.color = hexToColor3(d.eyeColor);
      for (const p of painted) repaint(p);
      setCapeVisible(d.cape);
      setWeaponVisible(d.weapon);
      body.scaling.y = d.bodyType === 'stocky' ? 0.96 : 1;
    },
    update(dt: number, input: boolean | CharacterAnimInput, nowMs: number) {
      const t = nowMs / 1000;
      const cfg: CharacterAnimInput = typeof input === 'boolean' ? { moving: input } : input;
      const action: CharacterAction = cfg.action ?? (cfg.moving ? 'walk' : 'idle');
      const p = cfg.actionProgress ?? 0;
      const k = Math.min(1, dt * 14);

      // Cibles de pose par état d'animation
      let tHipY = hipY;
      let tBodyRotX = 0, tBodyRotY = 0;
      let tArmLX = -0.12, tArmLZ = -0.12, tElbowLX = -0.28;
      let tArmRX = -0.16, tArmRZ = 0.12, tElbowRX = -0.32;
      let tLegLX = 0, tLegRX = 0, tKneeLX = 0.06, tKneeRX = 0.06;
      let tCapeX = -0.1, tCapeTailX = -0.06;
      let tRootRotX = 0, tRootY = 0, tBodyYaw = 0;
      let tHeadRotZ = Math.sin(t * 1.1) * 0.025;
      let tHeadRotX = 0;

      if (action === 'dead') {
        tHipY = 0.22 * H;
        tRootRotX = Math.PI * 0.47;
        tArmLX = -0.8; tArmLZ = -0.65; tElbowLX = -0.2;
        tArmRX = -0.5; tArmRZ = 0.7; tElbowRX = -0.25;
        tLegLX = 0.15; tLegRX = -0.2; tKneeLX = 0.22; tKneeRX = 0.35;
        tCapeX = 0.15;
      } else if (action === 'dodge') {
        const arc = Math.sin(p * Math.PI);
        tHipY = hipY - arc * 0.22 * H;
        tBodyRotX = 0.48 * arc;
        tArmLX = 0.85 * arc; tArmLZ = -0.32; tElbowLX = -0.55;
        tArmRX = 0.85 * arc; tArmRZ = 0.32; tElbowRX = -0.55;
        tLegLX = -0.65 * arc; tKneeLX = 1.05 * arc;
        tLegRX = 0.75 * arc; tKneeRX = 0.55 * arc;
        tCapeX = -0.75 * arc - 0.15;
        tCapeTailX = -0.45 * arc;
      } else if (action === 'hurt') {
        const recoil = Math.sin(p * Math.PI);
        tBodyRotX = -0.35 * recoil;
        tHeadRotX = -0.28 * recoil;
        tArmLX = -0.55 * recoil; tArmLZ = -0.45;
        tArmRX = -0.55 * recoil; tArmRZ = 0.45;
      } else if (action === 'skill') {
        if (arch === 'warrior' || arch === 'brute') {
          // Tourbillon puissant
          tBodyYaw = p * Math.PI * 2;
          tRootY = Math.sin(p * Math.PI) * 0.25;
          tBodyRotX = 0.22;
          tArmRX = -1.35; tArmRZ = 0.9; tElbowRX = -0.1;
          tArmLX = -0.8; tArmLZ = -0.7; tElbowLX = -0.3;
          tCapeX = -0.65; tCapeTailX = -0.4;
        } else if (arch === 'brawler') {
          // Saut et frappe écrasante au sol
          tRootY = Math.sin(p * Math.PI) * 0.48;
          const slam = p < 0.45 ? -p / 0.45 : 1 - (p - 0.45) / 0.55;
          tBodyRotX = p < 0.45 ? -0.35 * (p / 0.45) : 0.45 * (1 - slam * 0.4);
          tArmRX = p < 0.45 ? -2.4 * (p / 0.45) : -2.4 + (p - 0.45) * 4.5;
          tArmLX = tArmRX * 0.9; tElbowRX = -0.15; tElbowLX = -0.2;
          tCapeX = -0.55;
        } else {
          // Mage / Rôdeur : canalisation levée puis projection arcanique / volée
          const burst = p < 0.35 ? p / 0.35 : 1 - (p - 0.35) / 0.65;
          tRootY = Math.sin(p * Math.PI) * 0.18;
          tArmRX = -1.9 * burst - (1 - burst) * 0.8;
          tArmLX = -1.4 * burst - (1 - burst) * 0.5;
          tElbowRX = -0.12; tElbowLX = -0.18;
          tCapeX = -0.42;
        }
      } else if (action === 'attack') {
        // Coup de base à 2 temps (armement -> frappe -> retour)
        if (arch === 'ranger') {
          const draw = p < 0.45 ? p / 0.45 : Math.max(0, 1 - (p - 0.45) / 0.35);
          tBodyRotY = -0.45 * draw;
          tArmLX = -1.35 * draw - 0.2; tArmLZ = -0.25; tElbowLX = -0.18;
          tArmRX = -1.25 * draw - 0.2; tArmRZ = -0.1; tElbowRX = -1.35 * draw;
        } else if (arch === 'mage') {
          const thrust = Math.sin(p * Math.PI);
          tBodyRotX = 0.2 * thrust;
          tBodyRotY = 0.35 * thrust;
          tArmRX = -1.45 * thrust - 0.2; tElbowRX = -0.15;
          tArmLX = -0.55 * thrust;
        } else {
          const swing = p < 0.28
            ? -0.95 * (p / 0.28)
            : -0.95 + Math.min(1, (p - 0.28) / 0.42) * 2.55;
          tBodyRotY = swing * 0.34;
          tBodyRotX = p > 0.28 && p < 0.72 ? 0.22 : 0.05;
          tArmRX = -0.75 + swing * 0.95;
          tArmRZ = 0.25 + (1 - Math.abs(swing)) * 0.22;
          tElbowRX = p > 0.28 ? -0.14 : -0.65;
          tArmLX = 0.25; tArmLZ = -0.38; tElbowLX = -0.65;
          tLegLX = -0.24; tKneeLX = 0.35;
          tLegRX = 0.26; tKneeRX = 0.15;
          tCapeX = -0.35;
        }
      } else if (cfg.moving) {
        walkPhase += dt * 11.5;
        const s = Math.sin(walkPhase);
        const c = Math.cos(walkPhase);
        tLegLX = s * 0.68;
        tLegRX = -s * 0.68;
        // Flexion réaliste du genou quand la jambe passe en l'air
        tKneeLX = Math.max(0.08, -c * 0.72 + 0.18);
        tKneeRX = Math.max(0.08, c * 0.72 + 0.18);

        tArmLX = -s * 0.54;
        tArmRX = s * 0.54;
        tElbowLX = -0.48 - Math.max(0, -s) * 0.32;
        tElbowRX = -0.48 - Math.max(0, s) * 0.32;

        tHipY = hipY + Math.abs(c) * 0.055 * H;
        tBodyRotX = 0.09;
        tBodyRotY = s * 0.11;
        tHeadRotZ = s * 0.025;
        tCapeX = -0.28 - Math.abs(s) * 0.18;
        tCapeTailX = -0.18 + Math.sin(walkPhase - 0.8) * 0.12;
      } else {
        // Repos vivant : respiration du buste + pose de combat détendue
        const breath = Math.sin(t * 1.9);
        tHipY = hipY + breath * 0.014 * H;
        tBodyRotX = breath * 0.018;
        tBodyRotY = Math.sin(t * 0.75) * 0.04;
        tArmLX = -0.14 + breath * 0.03;
        tArmRX = -0.18 - breath * 0.03;
        tArmLZ = -0.16;
        tArmRZ = 0.16;
        tElbowLX = -0.34;
        tElbowRX = arch === 'mage' ? -0.45 : -0.36;
        tCapeX = -0.07 - Math.sin(t * 1.5) * 0.04;
        tCapeTailX = -0.05 - Math.cos(t * 1.5) * 0.05;
      }

      // Repos lisible : arme basse, hache sur l'épaule, bâton droit ; l'angle d'attaque (réglé pour les
      // coups) ne sert qu'en attaque et en compétence.
      const fighting = action === 'attack' || action === 'skill';
      if (!fighting && action !== 'dead' && arch === 'brute') { tArmRX = -0.3; tArmRZ = 0.1; tElbowRX = -1.85; }
      if (!fighting && arch === 'mage' && cfg.moving) tArmRX *= 0.35;
      const tWeaponX = fighting ? ATTACK_WEAPON_X : REST_WEAPON_X[arch];

      // Interpolation douce vers la pose cible
      curHipY = lerp(curHipY, tHipY, k);
      curBodyRotX = lerp(curBodyRotX, tBodyRotX, k);
      curBodyRotY = lerp(curBodyRotY, tBodyRotY, k);
      curArmLX = lerp(curArmLX, tArmLX, k);
      curArmLZ = lerp(curArmLZ, tArmLZ, k);
      curElbowLX = lerp(curElbowLX, tElbowLX, k);
      curArmRX = lerp(curArmRX, tArmRX, k);
      curArmRZ = lerp(curArmRZ, tArmRZ, k);
      curElbowRX = lerp(curElbowRX, tElbowRX, k);
      curLegLX = lerp(curLegLX, tLegLX, k);
      curLegRX = lerp(curLegRX, tLegRX, k);
      curKneeLX = lerp(curKneeLX, tKneeLX, k);
      curKneeRX = lerp(curKneeRX, tKneeRX, k);
      curCapeX = lerp(curCapeX, tCapeX, k);
      curCapeTailX = lerp(curCapeTailX, tCapeTailX, k);
      curRootRotX = lerp(curRootRotX, tRootRotX, k);
      curRootY = lerp(curRootY, tRootY, k);
      curBodyYaw = action === 'skill' && (arch === 'warrior' || arch === 'brute') ? tBodyYaw : lerp(curBodyYaw, 0, k);
      curWeaponX = lerp(curWeaponX, tWeaponX, k);
      weaponPivot.rotation.x = curWeaponX;

      hips.position.y = curHipY + curRootY;
      hips.rotation.x = curRootRotX;
      hips.rotation.y = curBodyYaw;
      body.rotation.x = curBodyRotX;
      body.rotation.y = curBodyRotY;
      head.rotation.z = tHeadRotZ;
      head.rotation.x = lerp(head.rotation.x, tHeadRotX, k);

      armL.rotation.set(curArmLX, 0, curArmLZ);
      armR.rotation.set(curArmRX, 0, curArmRZ);
      elbowL.rotation.x = curElbowLX;
      elbowR.rotation.x = curElbowRX;

      legL.rotation.x = curLegLX;
      legR.rotation.x = curLegRX;
      kneeL.rotation.x = curKneeLX;
      kneeR.rotation.x = curKneeRX;

      capePivot.rotation.x = curCapeX;
      capeTail.rotation.x = curCapeTailX;
    },
    dispose() {
      root.dispose(false, false); // matériaux partagés par la scène : conservés
    },
  };

  return char;
}

function buildHeadgear(
  scene: Scene,
  id: string,
  head: TransformNode,
  style: HairStyle,
  H: number,
  hs: number,
  hair: Paint,
  cloth: Paint,
  accent: Paint,
  gold: Paint,
): void {
  if (style === 'wizard') {
    const brim = CreateCylinder(`wizBrim_${id}`, { height: 0.03 * H, diameter: 0.62 * H * hs, tessellation: 14 }, scene);
    brim.parent = head; brim.position.set(0, 0.2 * H, -0.01); brim.rotation.x = -0.1; paint(brim, cloth);
    const band = CreateCylinder(`wizBand_${id}`, { height: 0.05 * H, diameterTop: 0.34 * H * hs, diameterBottom: 0.37 * H * hs, tessellation: 12 }, scene);
    band.parent = head; band.position.set(0, 0.23 * H, -0.01); band.rotation.x = -0.1; paint(band, gold);
    const cone = CreateCylinder(`wizCone_${id}`, { height: 0.38 * H, diameterTop: 0.02, diameterBottom: 0.34 * H * hs, tessellation: 10 }, scene);
    cone.parent = head; cone.position.set(0, 0.41 * H, -0.05 * H); cone.rotation.x = -0.28; paint(cone, cloth);
    const locks = CreateBox(`wizHair_${id}`, { width: 0.28 * H * hs, height: 0.14 * H, depth: 0.08 * H }, scene);
    locks.parent = head; locks.position.set(0, 0.03 * H, -0.13 * H * hs); paint(locks, hair);
    return;
  }

  if (style === 'hood') {
    // Capuche ouverte : 252° de tour (arc 0,7), l'ouverture de 108° tournée vers le visage (+Z), double face
    // pour voir l'intérieur. Basculée en arrière, elle descendait sous les yeux (boule sans visage).
    const arc = 0.7;
    const hood = CreateSphere(`hood_${id}`, { diameter: 0.4 * H * hs, segments: 14, arc, slice: 0.78, sideOrientation: Mesh.DOUBLESIDE }, scene);
    hood.parent = head; hood.position.set(0, 0.1 * H, -0.02 * H); hood.rotation.y = Math.PI * (0.5 - arc); paint(hood, cloth);
    const peak = CreateCylinder(`hoodPeak_${id}`, { height: 0.2 * H, diameterTop: 0.02, diameterBottom: 0.26 * H * hs, tessellation: 7 }, scene);
    peak.parent = head; peak.position.set(0, 0.16 * H, -0.17 * H * hs); peak.rotation.x = -1.05; paint(peak, cloth);
    const bangs = CreateBox(`hoodBangs_${id}`, { width: 0.22 * H * hs, height: 0.05 * H, depth: 0.05 }, scene);
    bangs.parent = head; bangs.position.set(0, 0.16 * H, 0.12 * H * hs); paint(bangs, hair);
    return;
  }

  // Calotte de cheveux de base (dégagée au-dessus du front pour voir les yeux et sourcils)
  const hairCap = CreateSphere(`hairCap_${id}`, { diameter: 0.375 * H * hs, segments: 14, slice: 0.55 }, scene);
  hairCap.parent = head; hairCap.position.set(0, 0.145 * H, -0.01 * H); hairCap.rotation.x = -0.18; paint(hairCap, hair);

  if (style === 'mohawk') {
    for (let k = 0; k < 4; k++) {
      const tuft = CreateCylinder(`mohawk${k}_${id}`, { height: 0.14 * H, diameterTop: 0.015, diameterBottom: 0.075 * H, tessellation: 5 }, scene);
      tuft.parent = head;
      tuft.position.set(0, 0.26 * H - k * 0.02 * H, 0.08 * H - k * 0.065 * H);
      tuft.rotation.x = -0.35 * k;
      paint(tuft, hair);
    }
    return;
  }

  if (style === 'braids') {
    const band = CreateTorus(`headband_${id}`, { diameter: 0.36 * H * hs, thickness: 0.026 * H, tessellation: 14 }, scene);
    band.parent = head; band.position.y = 0.16 * H; paint(band, accent);
    // Derrière les oreilles, pointe vers le dos et les épaules : le long de la mâchoire, elles se lisaient comme une barbe.
    for (const sx of [-1, 1]) {
      const braid = CreateCylinder(`hbraid${sx}_${id}`, { height: 0.22 * H, diameterTop: 0.055 * H, diameterBottom: 0.032 * H, tessellation: 6 }, scene);
      braid.parent = head; braid.position.set(sx * 0.12 * H * hs, -0.03 * H, -0.1 * H * hs); braid.rotation.set(0.3, 0, sx * 0.18); paint(braid, hair);
    }
    return;
  }

  // 'hero' : mèche frontale dynamique + nuque étoffée
  const hairBack = CreateCylinder(`hairBack_${id}`, { height: 0.18 * H, diameterTop: 0.28 * H * hs, diameterBottom: 0.22 * H * hs, tessellation: 8 }, scene);
  hairBack.parent = head; hairBack.position.set(0, 0.05 * H, -0.09 * H * hs); hairBack.rotation.x = 0.15; paint(hairBack, hair);
  const swoop = CreateBox(`hairSwoop_${id}`, { width: 0.18 * H * hs, height: 0.055 * H, depth: 0.09 * H }, scene);
  swoop.parent = head; swoop.position.set(0.03 * H, 0.23 * H, 0.12 * H * hs); swoop.rotation.z = -0.22; paint(swoop, hair);
}

function buildEquipment(
  scene: Scene,
  id: string,
  arch: CharacterArchetype,
  H: number,
  weaponPivot: TransformNode,
  offhandPivot: TransformNode,
  mats: { leather: Paint; metal: Paint; gold: Paint; accent: Paint; ivoryMat: Paint; gem: Paint },
): Mesh | null {
  const pushW = (m: Mesh, p: TransformNode): Mesh => { m.parent = p; return m; };

  if (arch === 'mage') {
    const shaft = pushW(CreateCylinder(`staff_${id}`, { height: 1.38 * H, diameterTop: 0.045 * H, diameterBottom: 0.032 * H, tessellation: 8 }, scene), weaponPivot);
    shaft.position.y = 0.22 * H; paint(shaft, mats.leather);
    const crown = pushW(CreateTorus(`staffCrown_${id}`, { diameter: 0.16 * H, thickness: 0.022 * H, tessellation: 10 }, scene), weaponPivot);
    crown.position.y = 0.94 * H; paint(crown, mats.gold);
    // Le cristal tourne sur lui-même : seule pièce non fusionnée (peinte par l'appelant).
    const crystal = pushW(CreatePolyhedron(`staffCrystal_${id}`, { type: 1, size: 0.065 * H }, scene), weaponPivot);
    crystal.position.y = 0.72 * H;

    // Tome arcanique en main gauche
    const tome = pushW(CreateBox(`tome_${id}`, { width: 0.2 * H, height: 0.26 * H, depth: 0.06 * H }, scene), offhandPivot);
    tome.position.set(-0.04, 0, 0.06); tome.rotation.set(0.35, -0.4, 0.2); paint(tome, mats.accent);
    const tomeGem = pushW(CreateSphere(`tomeGem_${id}`, { diameter: 0.07 * H, segments: 6 }, scene), offhandPivot);
    tomeGem.position.set(-0.05, 0, 0.1); paint(tomeGem, mats.gem);
    return crystal;
  }

  if (arch === 'ranger') {
    // Dague de chasse en main droite
    const grip = pushW(CreateCylinder(`dirkGrip_${id}`, { height: 0.14 * H, diameter: 0.032 * H, tessellation: 7 }, scene), weaponPivot);
    paint(grip, mats.leather);
    const blade = pushW(CreateCylinder(`dirkBlade_${id}`, { height: 0.36 * H, diameterTop: 0.006, diameterBottom: 0.048 * H, tessellation: 4 }, scene), weaponPivot);
    blade.position.y = 0.24 * H; blade.scaling.z = 0.45; paint(blade, mats.metal);

    // Arc recourbé en main gauche
    const bowGrip = pushW(CreateCylinder(`bowGrip_${id}`, { height: 0.22 * H, diameter: 0.036 * H, tessellation: 6 }, scene), offhandPivot);
    paint(bowGrip, mats.leather);
    for (const sy of [-1, 1]) {
      const limb = pushW(CreateCylinder(`bowLimb${sy}_${id}`, { height: 0.44 * H, diameterTop: sy > 0 ? 0.014 * H : 0.03 * H, diameterBottom: sy > 0 ? 0.03 * H : 0.014 * H, tessellation: 6 }, scene), offhandPivot);
      limb.position.set(0, sy * 0.28 * H, -0.07 * H); limb.rotation.x = sy * -0.42; paint(limb, mats.gold);
    }
    const bowString = pushW(CreateCylinder(`bowStr_${id}`, { height: 0.88 * H, diameter: 0.008 * H, tessellation: 4 }, scene), offhandPivot);
    bowString.position.set(0, 0, -0.15 * H); paint(bowString, mats.ivoryMat);
    return null;
  }

  if (arch === 'brawler') {
    // Marteau de guerre nain à tête runique
    const haft = pushW(CreateCylinder(`hamHaft_${id}`, { height: 0.86 * H, diameter: 0.042 * H, tessellation: 8 }, scene), weaponPivot);
    haft.position.y = 0.3 * H; paint(haft, mats.leather);
    const head = pushW(CreateBox(`hamHead_${id}`, { width: 0.18 * H, height: 0.16 * H, depth: 0.34 * H }, scene), weaponPivot);
    head.position.y = 0.68 * H; paint(head, mats.metal);
    const inlay = pushW(CreateBox(`hamInlay_${id}`, { width: 0.2 * H, height: 0.06 * H, depth: 0.14 * H }, scene), weaponPivot);
    inlay.position.y = 0.68 * H; paint(inlay, mats.gold);
    // Rondache de poing gauche
    const buckler = pushW(CreateCylinder(`buckler_${id}`, { height: 0.05 * H, diameter: 0.34 * H, tessellation: 10 }, scene), offhandPivot);
    buckler.rotation.z = Math.PI / 2; buckler.position.x = -0.06; paint(buckler, mats.metal);
    return null;
  }

  if (arch === 'brute') {
    // Grande hache crantée orc
    const haft = pushW(CreateCylinder(`axeHaft_${id}`, { height: 1.05 * H, diameter: 0.046 * H, tessellation: 7 }, scene), weaponPivot);
    haft.position.y = 0.38 * H; paint(haft, mats.leather);
    const axeHead = pushW(CreateCylinder(`axeBlade_${id}`, { height: 0.34 * H, diameterTop: 0.38 * H, diameterBottom: 0.24 * H, tessellation: 5 }, scene), weaponPivot);
    axeHead.position.set(0, 0.72 * H, 0.12 * H); axeHead.rotation.z = Math.PI / 2; axeHead.scaling.y = 0.16; paint(axeHead, mats.metal);
    const spike = pushW(CreateCylinder(`axeSpike_${id}`, { height: 0.18 * H, diameterTop: 0, diameterBottom: 0.05 * H, tessellation: 5 }, scene), weaponPivot);
    spike.position.y = 0.94 * H; paint(spike, mats.ivoryMat);
    return null;
  }

  // 'warrior' : Épée longue chevaleresque + bouclier écu
  const grip = pushW(CreateCylinder(`grip_${id}`, { height: 0.18 * H, diameter: 0.034 * H, tessellation: 8 }, scene), weaponPivot);
  paint(grip, mats.leather);
  const pommel = pushW(CreateSphere(`pommel_${id}`, { diameter: 0.06 * H, segments: 6 }, scene), weaponPivot);
  pommel.position.y = -0.1 * H; paint(pommel, mats.gold);
  const guard = pushW(CreateBox(`guard_${id}`, { width: 0.2 * H, height: 0.032 * H, depth: 0.05 * H }, scene), weaponPivot);
  guard.position.y = 0.1 * H; paint(guard, mats.gold);
  const blade = pushW(CreateCylinder(`blade_${id}`, { height: 0.7 * H, diameterTop: 0.012 * H, diameterBottom: 0.068 * H, tessellation: 4 }, scene), weaponPivot);
  blade.position.y = 0.46 * H; blade.scaling.z = 0.36; paint(blade, mats.metal);

  const shieldGroup = new TransformNode(`shieldGrp_${id}`, scene);
  shieldGroup.parent = offhandPivot;
  shieldGroup.position.set(-0.08 * H, 0.04 * H, 0.05 * H);
  shieldGroup.rotation.y = -0.35;
  const shield = pushW(CreateBox(`shield_${id}`, { width: 0.045 * H, height: 0.52 * H, depth: 0.4 * H }, scene), shieldGroup);
  paint(shield, mats.accent);
  const shieldRim = pushW(CreateBox(`shieldRim_${id}`, { width: 0.055 * H, height: 0.42 * H, depth: 0.3 * H }, scene), shieldGroup);
  paint(shieldRim, mats.metal);
  const boss = pushW(CreateSphere(`shieldBoss_${id}`, { diameter: 0.12 * H, segments: 8 }, scene), shieldGroup);
  boss.position.set(-0.03 * H, 0.02 * H, 0); boss.scaling.x = 0.45; paint(boss, mats.gold);

  return null;
}
