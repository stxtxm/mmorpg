// Modèles 3D uniques et sur-mesure pour les 4 PNJ du village + marqueurs de quête 3D (! / ?).
// Chaque habitant possède sa silhouette, son équipement métier, sa palette et son animation propre.

import type { Scene } from '@babylonjs/core/scene';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import {
  createCharacter,
  type Character,
  type CharacterDesign,
} from './character';
import { brushedMetalTexture, fabricWeaveTexture, leatherGrainTexture } from './textures';

export interface UniqueNpcModel {
  root: TransformNode;
  char: Character;
  update(dt: number, nowMs: number, playerNear: boolean): void;
  dispose(): void;
}

function makeRoleMat(
  scene: Scene,
  name: string,
  color: Color3,
  rough = 0.72,
  metal = 0.08,
  emissive?: Color3,
): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = color;
  m.roughness = rough;
  m.metallic = metal;
  if (emissive) m.emissiveColor = emissive;
  m.freeze();
  return m;
}

const NPC_DESIGNS: Record<string, CharacterDesign> = {
  'npc-maire': {
    race: 'human',
    bodyType: 'stocky',
    archetype: 'warrior',
    hairStyle: 'hero',
    eyeColor: '#3a78c8',
    skinTone: '#e6be9a',
    hairColor: '#b8bdc8',
    outfitColor: '#253c78',
    accentColor: '#9c2c34',
    cape: true,
    weapon: false,
  },
  'npc-marchande': {
    race: 'human',
    bodyType: 'slim',
    archetype: 'mage',
    hairStyle: 'braids',
    eyeColor: '#2ea86e',
    skinTone: '#e0b08a',
    hairColor: '#5a321c',
    outfitColor: '#266c4c',
    accentColor: '#d49a34',
    cape: false,
    weapon: false,
  },
  'npc-chasseur': {
    race: 'elf',
    bodyType: 'slim',
    archetype: 'ranger',
    hairStyle: 'hood',
    eyeColor: '#56e288',
    skinTone: '#dfc8a8',
    hairColor: '#7a5828',
    outfitColor: '#2e4e2a',
    accentColor: '#523822',
    cape: true,
    weapon: true,
  },
  'npc-forgeron': {
    race: 'dwarf',
    bodyType: 'stocky',
    archetype: 'brawler',
    hairStyle: 'braids',
    eyeColor: '#f08c28',
    skinTone: '#d6a076',
    hairColor: '#b6461c',
    outfitColor: '#5a3426',
    accentColor: '#3c4048',
    cape: false,
    weapon: false,
  },
};

export function createUniqueNpcModel(scene: Scene, npcId: string): UniqueNpcModel {
  const baseDesign = NPC_DESIGNS[npcId] ?? NPC_DESIGNS['npc-maire'];
  const char = createCharacter(scene, baseDesign, `npc-${npcId}`);
  const root = char.root;
  const ownMats: PBRMaterial[] = [];
  const track = (m: PBRMaterial): PBRMaterial => { ownMats.push(m); return m; };

  const gold = track(makeRoleMat(scene, `npcGold_${npcId}`, new Color3(0.92, 0.72, 0.28), 0.3, 0.85));
  const fur = track(makeRoleMat(scene, `npcFur_${npcId}`, new Color3(0.92, 0.9, 0.86), 0.92, 0));
  const darkLeather = track(makeRoleMat(scene, `npcLeather_${npcId}`, new Color3(0.24, 0.16, 0.1), 0.88, 0.05));
  darkLeather.albedoTexture = leatherGrainTexture(scene);
  const iron = track(makeRoleMat(scene, `npcIron_${npcId}`, new Color3(0.55, 0.58, 0.64), 0.35, 0.85));
  iron.albedoTexture = brushedMetalTexture(scene);
  const velvet = track(makeRoleMat(scene, `npcVelvet_${npcId}`, new Color3(0.46, 0.08, 0.13), 0.78, 0.05));
  velvet.albedoTexture = fabricWeaveTexture(scene);

  let customAnim: (t: number, playerNear: boolean) => void = () => {};

  if (npcId === 'npc-maire') {
    // Bourgmestre : chapeau de velours bordeaux à liseré or et plume, col d'hermine, chaîne d'or, sceptre + parchemin
    const brim = CreateCylinder('mayorBrim', { height: 0.04, diameter: 0.58, tessellation: 12 }, scene);
    brim.parent = char.head; brim.position.set(0, 0.23, 0); brim.material = velvet;
    const crown = CreateCylinder('mayorCrown', { height: 0.2, diameterTop: 0.34, diameterBottom: 0.38, tessellation: 10 }, scene);
    crown.parent = char.head; crown.position.set(0, 0.33, 0); crown.material = velvet;
    const hatBand = CreateCylinder('mayorHatBand', { height: 0.045, diameterTop: 0.37, diameterBottom: 0.38, tessellation: 10 }, scene);
    hatBand.parent = char.head; hatBand.position.set(0, 0.26, 0); hatBand.material = gold;
    const plume = CreateCylinder('mayorPlume', { height: 0.26, diameterTop: 0.02, diameterBottom: 0.07, tessellation: 5 }, scene);
    plume.parent = char.head; plume.position.set(0.18, 0.36, -0.04); plume.rotation.z = -0.7; plume.material = fur;

    const ermine = CreateTorus('mayorErmine', { diameter: 0.44, thickness: 0.09, tessellation: 14 }, scene);
    ermine.parent = char.body; ermine.position.set(0, 0.56, 0); ermine.scaling.z = 0.82; ermine.material = fur;
    const chain = CreateTorus('mayorChain', { diameter: 0.3, thickness: 0.032, tessellation: 12 }, scene);
    chain.parent = char.body; chain.position.set(0, 0.48, 0.12); chain.rotation.x = 0.65; chain.material = gold;
    const beard = CreateCylinder('mayorBeard', { height: 0.14, diameterTop: 0.16, diameterBottom: 0.07, tessellation: 6 }, scene);
    beard.parent = char.head; beard.position.set(0, -0.05, 0.12); beard.material = fur;

    // Canne dorée en main droite, parchemin en main gauche
    const cane = CreateCylinder('mayorCane', { height: 1.05, diameter: 0.04, tessellation: 8 }, scene);
    cane.parent = char.elbowR; cane.position.set(0, -0.15, 0.06); cane.rotation.x = 0.3; cane.material = darkLeather;
    const caneOrb = CreateSphere('mayorOrb', { diameter: 0.09, segments: 8 }, scene);
    caneOrb.parent = cane; caneOrb.position.y = 0.54; caneOrb.material = gold;
    const scroll = CreateCylinder('mayorScroll', { height: 0.26, diameter: 0.065, tessellation: 8 }, scene);
    scroll.parent = char.elbowL; scroll.position.set(-0.02, -0.24, 0.08); scroll.rotation.z = 0.9; scroll.material = fur;

    customAnim = (t, near) => {
      if (near) {
        char.head.rotation.y = Math.sin(t * 2.1) * 0.12;
        char.armL.rotation.x = -0.65 + Math.sin(t * 2.8) * 0.14;
      } else {
        char.head.rotation.y = Math.sin(t * 0.7) * 0.16;
      }
    };
  } else if (npcId === 'npc-marchande') {
    // Marchande apothicaire : béret vert/or, tablier, bandoulière de fioles lumineuses, fiole en main
    const beret = CreateSphere('miraBeret', { diameter: 0.4, segments: 12 }, scene);
    beret.parent = char.head; beret.position.set(0.03, 0.21, -0.02); beret.scaling.set(1.1, 0.42, 1.08); beret.rotation.z = -0.22; beret.material = gold;
    const apron = CreateBox('miraApron', { width: 0.34, height: 0.46, depth: 0.04 }, scene);
    apron.parent = char.body; apron.position.set(0, 0.04, 0.16); apron.material = darkLeather;

    // Fioles lumineuses à la ceinture + fiole tenue
    const potRed = track(makeRoleMat(scene, 'miraPotR', new Color3(0.95, 0.22, 0.3), 0.25, 0, new Color3(0.55, 0.08, 0.12)));
    const potBlue = track(makeRoleMat(scene, 'miraPotB', new Color3(0.2, 0.75, 1), 0.25, 0, new Color3(0.08, 0.35, 0.55)));
    for (const [vx, mat] of [[-0.14, potRed], [0.14, potBlue]] as const) {
      const f = CreateCylinder(`miraVial${vx}`, { height: 0.14, diameterTop: 0.04, diameterBottom: 0.08, tessellation: 7 }, scene);
      f.parent = char.body; f.position.set(vx, 0.14, 0.18); f.material = mat;
    }
    const handFlask = CreateSphere('miraHandFlask', { diameter: 0.14, segments: 8 }, scene);
    handFlask.parent = char.elbowR; handFlask.position.set(0, -0.27, 0.06); handFlask.material = potRed;
    const flaskNeck = CreateCylinder('miraNeck', { height: 0.07, diameter: 0.045, tessellation: 6 }, scene);
    flaskNeck.parent = handFlask; flaskNeck.position.y = 0.07; flaskNeck.material = gold;

    customAnim = (t, near) => {
      char.armR.rotation.x = -0.65 + Math.sin(t * 2.4) * 0.12;
      char.elbowR.rotation.x = -0.65;
      if (near) {
        char.armL.rotation.z = -0.35 - Math.abs(Math.sin(t * 4.5)) * 0.28;
        char.armL.rotation.x = -0.9;
      }
    };
  } else if (npcId === 'npc-chasseur') {
    // Chasseur forestier : manteau de fourrure de loup sur les épaules, posture alerte
    const pelt = CreateTorus('rowanPelt', { diameter: 0.5, thickness: 0.12, tessellation: 12 }, scene);
    pelt.parent = char.body; pelt.position.set(0, 0.59, -0.02); pelt.scaling.z = 0.85; pelt.material = darkLeather;
    const scarf = CreateCylinder('rowanScarf', { height: 0.12, diameter: 0.28, tessellation: 10 }, scene);
    scarf.parent = char.head; scarf.position.set(0, -0.05, 0); scarf.material = fur;

    customAnim = (t, near) => {
      char.head.rotation.y = near ? 0 : Math.sin(t * 0.9) * 0.42;
      char.armL.rotation.x = -0.55;
      char.elbowL.rotation.x = -0.5;
    };
  } else {
    // Forgeronne naine Bruni : lunettes de laiton sur le front, tablier de cuir épais, marteau ardent
    const goggles = CreateBox('bruniGoggles', { width: 0.26, height: 0.06, depth: 0.08 }, scene);
    goggles.parent = char.head; goggles.position.set(0, 0.18, 0.15); goggles.material = gold;
    for (const gx of [-0.07, 0.07]) {
      const lens = CreateCylinder(`bruniLens${gx}`, { height: 0.05, diameter: 0.085, tessellation: 8 }, scene);
      lens.parent = goggles; lens.rotation.x = Math.PI / 2; lens.position.set(gx, 0, 0.03); lens.material = iron;
    }
    const apron = CreateBox('bruniApron', { width: 0.44, height: 0.52, depth: 0.06 }, scene);
    apron.parent = char.body; apron.position.set(0, 0.08, 0.19); apron.material = darkLeather;

    const hammerHaft = CreateCylinder('bruniHaft', { height: 0.62, diameter: 0.045, tessellation: 7 }, scene);
    hammerHaft.parent = char.elbowR; hammerHaft.position.set(0, -0.24, 0.18); hammerHaft.rotation.x = Math.PI * 0.45; hammerHaft.material = darkLeather;
    const hotHead = track(makeRoleMat(scene, 'bruniHotHead', new Color3(0.45, 0.46, 0.5), 0.35, 0.85, new Color3(0.35, 0.1, 0.02)));
    const hammerHead = CreateBox('bruniHead', { width: 0.16, height: 0.14, depth: 0.28 }, scene);
    hammerHead.parent = hammerHaft; hammerHead.position.y = 0.28; hammerHead.material = hotHead;

    customAnim = (t, near) => {
      if (near) {
        char.head.rotation.y = Math.sin(t * 2) * 0.15;
        char.armR.rotation.x = -0.35;
      } else {
        // Coup de marteau rythmique sur son enclume imaginaire
        const cycle = (t * 0.9) % 1;
        const swing = cycle < 0.3 ? -1.4 * (cycle / 0.3) : cycle < 0.45 ? -1.4 + ((cycle - 0.3) / 0.15) * 1.9 : 0.5 * (1 - (cycle - 0.45) / 0.55);
        char.armR.rotation.x = swing;
        char.body.rotation.x = cycle > 0.3 && cycle < 0.55 ? 0.16 : 0;
      }
    };
  }

  return {
    root,
    char,
    update(dt: number, nowMs: number, playerNear: boolean) {
      char.update(dt, false, nowMs);
      customAnim(nowMs / 1000, playerNear);
    },
    dispose() {
      char.dispose();
      for (const m of ownMats) m.dispose(false, false);
    },
  };
}

/**
 * Construit les 2 marqueurs de quête 3D sculptés (`!` doré et `?` bleu céleste).
 * Lisibles sous n'importe quel angle et sans couleur seule (formes distinctes).
 */
export function buildQuestMarkers3D(scene: Scene, namePrefix: string): {
  available: TransformNode;
  turnin: TransformNode;
  dispose(): void;
} {
  const goldMat = new PBRMaterial(`${namePrefix}_availMat`, scene);
  goldMat.albedoColor = new Color3(1, 0.82, 0.22);
  goldMat.emissiveColor = new Color3(0.85, 0.62, 0.1);
  goldMat.metallic = 0.6;
  goldMat.roughness = 0.25;
  goldMat.freeze();

  const blueMat = new PBRMaterial(`${namePrefix}_turnMat`, scene);
  blueMat.albedoColor = new Color3(0.42, 0.82, 1);
  blueMat.emissiveColor = new Color3(0.24, 0.64, 0.95);
  blueMat.metallic = 0.45;
  blueMat.roughness = 0.25;
  blueMat.freeze();

  // '!' 3D
  const avail = new TransformNode(`${namePrefix}_avail`, scene);
  const bar = CreateCylinder(`${namePrefix}_exBar`, { height: 0.44, diameterTop: 0.14, diameterBottom: 0.08, tessellation: 6 }, scene);
  bar.parent = avail; bar.position.y = 0.14; bar.material = goldMat; bar.isPickable = false;
  const dot = CreateSphere(`${namePrefix}_exDot`, { diameter: 0.13, segments: 8 }, scene);
  dot.parent = avail; dot.position.y = -0.18; dot.material = goldMat; dot.isPickable = false;

  // '?' 3D (crochet supérieur ouvert + tige + point)
  const turn = new TransformNode(`${namePrefix}_turn`, scene);
  const qHookParts: Array<[number, number, number, number, number]> = [
    [-0.08, 0.28, 0.08, 0.16, 0.6],
    [0.02, 0.34, 0.085, 0.18, 1.55],
    [0.11, 0.25, 0.085, 0.18, -0.35],
    [0.05, 0.14, 0.085, 0.16, -0.8],
  ];
  qHookParts.forEach(([x, y, d, h, rz], idx) => {
    const seg = CreateCylinder(`${namePrefix}_qSeg${idx}`, { height: h, diameter: d, tessellation: 6 }, scene);
    seg.parent = turn; seg.position.set(x, y, 0); seg.rotation.z = rz; seg.material = blueMat; seg.isPickable = false;
  });
  const qStem = CreateCylinder(`${namePrefix}_qStem`, { height: 0.16, diameter: 0.085, tessellation: 6 }, scene);
  qStem.parent = turn; qStem.position.set(0, 0.04, 0); qStem.material = blueMat; qStem.isPickable = false;
  const qDot = CreateSphere(`${namePrefix}_qDot`, { diameter: 0.125, segments: 8 }, scene);
  qDot.parent = turn; qDot.position.set(0, -0.14, 0); qDot.material = blueMat; qDot.isPickable = false;

  return {
    available: avail,
    turnin: turn,
    dispose() {
      avail.dispose(false, false);
      turn.dispose(false, false);
      goldMat.dispose(false, false);
      blueMat.dispose(false, false);
    },
  };
}
