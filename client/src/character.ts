// Personnage 3D stylisé modulaire (pas une capsule), fait de primitives PBR + animations simples.
// Design choisi au lancement + syncé. Aucun asset externe.

import {
  Scene,
  TransformNode,
  MeshBuilder,
  PBRMaterial,
  Color3,
  type Mesh,
} from '@babylonjs/core';

export type BodyType = 'slim' | 'stocky';
export type RaceStyle = 'human' | 'elf' | 'dwarf' | 'orc'; // style type WoW (cosmétique)

export interface CharacterDesign {
  presetId?: string;
  name?: string;
  race: RaceStyle;
  bodyType: BodyType;
  skinTone: string;   // hex
  hairColor: string;  // hex
  outfitColor: string; // hex (torse)
  accentColor: string; // hex (jambes/accent)
  cape: boolean;
  weapon: boolean;
}

export const DEFAULT_DESIGN: CharacterDesign = {
  race: 'human', bodyType: 'slim', skinTone: '#e0b48c', hairColor: '#5a3a1e',
  outfitColor: '#3a6ea5', accentColor: '#2a3a55', cape: true, weapon: true,
};

// Personnages prêts à l'emploi ("plot"/preset) + base design.
export const CHARACTER_PRESETS: Array<{ id: string; label: string; design: CharacterDesign }> = [
  { id: 'human-warrior', label: 'Guerrier humain', design: { ...DEFAULT_DESIGN, presetId: 'human-warrior', outfitColor: '#9c2b2b', accentColor: '#5a5a5a', cape: true, weapon: true } },
  { id: 'elf-ranger', label: 'Rôdeur elfe', design: { ...DEFAULT_DESIGN, presetId: 'elf-ranger', race: 'elf', bodyType: 'slim', skinTone: '#e6d8c0', hairColor: '#c8a84b', outfitColor: '#2e6b3a', accentColor: '#3a5a2a', cape: false, weapon: true } },
  { id: 'dwarf-brawler', label: 'Cogneur nain', design: { ...DEFAULT_DESIGN, presetId: 'dwarf-brawler', race: 'dwarf', bodyType: 'stocky', skinTone: '#d8a878', hairColor: '#8a5a2a', outfitColor: '#8a6a3a', accentColor: '#4a4a4a', cape: false, weapon: true } },
  { id: 'orc-brute', label: 'Brute orc', design: { ...DEFAULT_DESIGN, presetId: 'orc-brute', race: 'orc', bodyType: 'stocky', skinTone: '#7a9a5a', hairColor: '#2a2a2a', outfitColor: '#6a3a2a', accentColor: '#3a2a1a', cape: true, weapon: true } },
  { id: 'human-mage', label: 'Mage humain', design: { ...DEFAULT_DESIGN, presetId: 'human-mage', outfitColor: '#5a3a9c', accentColor: '#3a2a5a', skinTone: '#e8d4c0', hairColor: '#e8e8e8', cape: true, weapon: false } },
];

export function serializeDesign(d: CharacterDesign): string { return JSON.stringify(d); }
export function parseDesign(s: string | undefined | null): CharacterDesign {
  if (!s) return { ...DEFAULT_DESIGN };
  try { return { ...DEFAULT_DESIGN, ...(JSON.parse(s) as Partial<CharacterDesign>) }; } catch { return { ...DEFAULT_DESIGN }; }
}

function hex(c: string): Color3 { return Color3.FromHexString(c); }
function mat(scene: Scene, name: string, color: Color3, roughness = 0.6, metallic = 0.05): PBRMaterial {
  const m = new PBRMaterial(name, scene); m.albedoColor = color; m.roughness = roughness; m.metallic = metallic; return m;
}

// proportions par race/style (cosmétique + lisible)
function proportions(d: CharacterDesign): { height: number; width: number; headScale: number; legLen: number } {
  const width = d.bodyType === 'stocky' ? 1.15 : 0.9;
  let height = 1, headScale = 1, legLen = 1;
  switch (d.race) {
    case 'dwarf': height = 0.82; headScale = 1.1; legLen = 0.8; break;
    case 'elf': height = 1.1; headScale = 0.95; legLen = 1.15; break;
    case 'orc': height = 1.05; headScale = 1.1; break;
    default: break;
  }
  return { height, width, headScale, legLen };
}

export interface Character {
  root: TransformNode;
  body: TransformNode;   // pour animation
  head: TransformNode;
  armL: TransformNode; armR: TransformNode;
  legL: TransformNode; legR: TransformNode;
  design: CharacterDesign;
  applyDesign(d: CharacterDesign): void;
  update(dt: number, moving: boolean, nowMs: number): void; // idle/marche + légère respiration
  dispose(): void;
}

let uid = 0;

export function createCharacter(scene: Scene, design: CharacterDesign = DEFAULT_DESIGN, name = 'char'): Character {
  const id = `${name}_${uid++}`;
  const root = new TransformNode(`char_${id}`, scene);
  const body = new TransformNode(`body_${id}`, scene); body.parent = root;

  const P = proportions(design);
  const W = P.width, H = P.height;

  // matériaux (recréés au applyDesign ; refs gardées)
  let skin = mat(scene, `skin_${id}`, hex(design.skinTone), 0.7);
  let cloth = mat(scene, `cloth_${id}`, hex(design.outfitColor), 0.8);
  let accent = mat(scene, `accent_${id}`, hex(design.accentColor), 0.7);
  let hairM = mat(scene, `hair_${id}`, hex(design.hairColor), 0.9);
  const metal = mat(scene, `metal_${id}`, new Color3(0.6, 0.6, 0.65), 0.3, 0.7);

  // jambes
  const legL = new TransformNode(`legL_${id}`, scene); legL.parent = body; legL.position.x = -0.16 * W;
  const legR = new TransformNode(`legR_${id}`, scene); legR.parent = body; legR.position.x = 0.16 * W;
  const legLen = 0.8 * P.legLen * H;
  const legGeo = MeshBuilder.CreateCapsule(`leg_${id}`, { height: legLen, radius: 0.13 * W, tessellation: 8 }, scene);
  const legLM = legGeo; legLM.parent = legL; legLM.position.y = legLen / 2; legLM.material = accent; legLM.name = `legLM_${id}`;
  const legRM = legGeo.createInstance(`legRM_${id}`); legRM.parent = legR; legRM.position.y = legLen / 2; legRM.material = accent;

  // torse
  const torso = MeshBuilder.CreateCapsule(`torso_${id}`, { height: 0.7 * H, radius: 0.28 * W, tessellation: 10 }, scene);
  torso.parent = body; torso.position.y = legLen + 0.32 * H; torso.material = cloth;

  // hanches
  const hips = MeshBuilder.CreateBox(`hips_${id}`, { width: 0.5 * W, height: 0.18 * H, depth: 0.3 * W }, scene);
  hips.parent = body; hips.position.y = legLen + 0.02; hips.material = accent;

  // tête + cou
  const head = new TransformNode(`head_${id}`, scene); head.parent = body; head.position.y = legLen + 0.78 * H;
  const neck = MeshBuilder.CreateCylinder(`neck_${id}`, { height: 0.1 * H, diameter: 0.14 * W }, scene); neck.parent = head; neck.position.y = -0.1 * H; neck.material = skin;
  const headMesh = MeshBuilder.CreateSphere(`headM_${id}`, { diameter: 0.42 * H * P.headScale, segments: 14 }, scene); headMesh.parent = head; headMesh.material = skin;
  // cheveux
  const hair = MeshBuilder.CreateSphere(`hair_${id}`, { diameter: 0.46 * H * P.headScale, segments: 12, slice: 0.6 }, scene); hair.parent = head; hair.position.y = 0.06 * H; hair.material = hairM;
  // "nose"/regard pour lire l'orientation sans couleur seule
  const nose = MeshBuilder.CreateBox(`nose_${id}`, { width: 0.04, height: 0.05, depth: 0.06 }, scene); nose.parent = head; nose.position.set(0, 0, 0.22 * H * P.headScale); nose.material = skin;

  // bras
  const armL = new TransformNode(`armL_${id}`, scene); armL.parent = body; armL.position.set(-0.34 * W, legLen + 0.62 * H, 0);
  const armR = new TransformNode(`armR_${id}`, scene); armR.parent = body; armR.position.set(0.34 * W, legLen + 0.62 * H, 0);
  const armLen = 0.55 * H;
  const armGeo = MeshBuilder.CreateCapsule(`arm_${id}`, { height: armLen, radius: 0.09 * W, tessellation: 8 }, scene);
  armGeo.parent = armL; armGeo.position.y = -armLen / 2; armGeo.material = cloth; armGeo.name = `armLM_${id}`;
  const armRM = armGeo.createInstance(`armRM_${id}`); armRM.parent = armR; armRM.position.y = -armLen / 2; armRM.material = cloth;
  // mains
  const handGeo = MeshBuilder.CreateSphere(`hand_${id}`, { diameter: 0.12 * W, segments: 8 }, scene); handGeo.parent = armL; handGeo.position.y = -armLen; handGeo.material = skin;
  const handRM = handGeo.createInstance(`handRM_${id}`); handRM.parent = armR; handRM.position.y = -armLen; handRM.material = skin;

  // cape
  let cape: Mesh | null = null;
  if (design.cape) {
    cape = MeshBuilder.CreateBox(`cape_${id}`, { width: 0.5 * W, height: 0.7 * H, depth: 0.04 }, scene);
    cape.parent = body; cape.position.set(0, legLen + 0.45 * H, -0.22 * W); cape.material = accent; cape.rotation.x = 0.15;
  }
  // arme
  let weapon: Mesh | null = null;
  if (design.weapon) {
    weapon = MeshBuilder.CreateCylinder(`weapon_${id}`, { height: 0.9 * H, diameterTop: 0.02, diameterBottom: 0.05, tessellation: 6 }, scene);
    weapon.parent = armR; weapon.position.set(0, -armLen, 0.1); weapon.rotation.x = Math.PI / 2; weapon.material = metal;
  }

  const char: Character = {
    root, body, head, armL, armR, legL, legR, design: { ...design },
    applyDesign(d: CharacterDesign) {
      char.design = { ...d };
      // recoloration (sans recréer la géométrie pour rester léger)
      skin.albedoColor = hex(d.skinTone);
      cloth.albedoColor = hex(d.outfitColor);
      accent.albedoColor = hex(d.accentColor);
      hairM.albedoColor = hex(d.hairColor);
      // reconstruit pour race/bodyType/cape/weapon : simple -> recréer
      // (appelant peut dispose + recreate ; ici on met à jour couleurs + toggles visuels)
      if (cape) cape.setEnabled(d.cape);
      if (weapon) weapon.setEnabled(d.weapon);
    },
    update(dt: number, moving: boolean, nowMs: number) {
      const t = nowMs / 1000;
      if (moving) {
        const swing = Math.sin(t * 9) * 0.5;
        char.legL.rotation.x = swing; char.legR.rotation.x = -swing;
        char.armL.rotation.x = -swing * 0.7; char.armR.rotation.x = swing * 0.7;
        char.body.position.y = Math.abs(Math.sin(t * 9)) * 0.05;
      } else {
        // retour doux + respiration idle
        const k = Math.min(1, dt * 8);
        char.legL.rotation.x += (0 - char.legL.rotation.x) * k;
        char.legR.rotation.x += (0 - char.legR.rotation.x) * k;
        char.armL.rotation.x += (0 - char.armL.rotation.x) * k;
        char.armR.rotation.x += (0 - char.armR.rotation.x) * k;
        char.body.position.y += ((Math.sin(t * 1.6) * 0.02) - char.body.position.y) * k;
      }
    },
    dispose() { root.dispose(false, true); },
  };

  return char;
}
