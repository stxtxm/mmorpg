// Personnage 3D stylisé modulaire (type WoW simplifié) : rig articulé PBR, visage lisible,
// cape/arme/épaules, animations de marche + respiration. AUCUN asset externe.
// Le design choisi au lancement est sérialisé et envoyé/servi tel quel (cosmétique uniquement).

import {
  Scene,
  TransformNode,
  MeshBuilder,
  PBRMaterial,
  Color3,
  type Mesh,
} from '@babylonjs/core';

export type BodyType = 'slim' | 'stocky';
export type RaceStyle = 'human' | 'elf' | 'dwarf' | 'orc';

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

export const CHARACTER_PRESETS: Array<{ id: string; label: string; design: CharacterDesign }> = [
  { id: 'human-warrior', label: 'Guerrier humain', design: { ...DEFAULT_DESIGN, presetId: 'human-warrior', outfitColor: '#9c2b2b', accentColor: '#4a4a4a', cape: true, weapon: true } },
  { id: 'elf-ranger', label: 'Rôdeur elfe', design: { ...DEFAULT_DESIGN, presetId: 'elf-ranger', race: 'elf', bodyType: 'slim', skinTone: '#e6d8c0', hairColor: '#c8a84b', outfitColor: '#2e6b3a', accentColor: '#33502a', cape: false, weapon: true } },
  { id: 'dwarf-brawler', label: 'Cogneur nain', design: { ...DEFAULT_DESIGN, presetId: 'dwarf-brawler', race: 'dwarf', bodyType: 'stocky', skinTone: '#d8a878', hairColor: '#8a5a2a', outfitColor: '#8a6a3a', accentColor: '#414141', cape: false, weapon: true } },
  { id: 'orc-brute', label: 'Brute orc', design: { ...DEFAULT_DESIGN, presetId: 'orc-brute', race: 'orc', bodyType: 'stocky', skinTone: '#7a9a5a', hairColor: '#241f1a', outfitColor: '#6a3a2a', accentColor: '#3a2a1a', cape: true, weapon: true } },
  { id: 'human-mage', label: 'Mage humain', design: { ...DEFAULT_DESIGN, presetId: 'human-mage', outfitColor: '#4a3a9c', accentColor: '#2e2650', skinTone: '#e8d4c0', hairColor: '#e8e8e8', cape: true, weapon: false } },
];

export function serializeDesign(d: CharacterDesign): string { return JSON.stringify(d); }
export function parseDesign(s: string | undefined | null): CharacterDesign {
  if (!s) return { ...DEFAULT_DESIGN };
  try {
    const parsed = JSON.parse(s) as Partial<CharacterDesign>;
    const merged = { ...DEFAULT_DESIGN, ...parsed };
    return { ...merged, race: raceOf(merged.race), bodyType: merged.bodyType === 'stocky' ? 'stocky' : 'slim' };
  } catch { return { ...DEFAULT_DESIGN }; }
}
function raceOf(r: unknown): RaceStyle { return r === 'elf' || r === 'dwarf' || r === 'orc' ? r : 'human'; }

function hex(c: string): Color3 {
  try { return Color3.FromHexString(c); } catch { return new Color3(0.7, 0.7, 0.7); }
}
function pbr(scene: Scene, name: string, color: Color3, roughness = 0.65, metallic = 0.05): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = color;
  m.roughness = roughness;
  m.metallic = metallic;
  m.freeze();
  return m;
}
function emissive(scene: Scene, name: string, color: Color3): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = color;
  m.emissiveColor = color;
  m.roughness = 1;
  m.metallic = 0;
  m.freeze();
  return m;
}

interface Proportions { height: number; width: number; headScale: number; legScale: number; shoulder: number; }

function proportions(d: CharacterDesign): Proportions {
  const width = d.bodyType === 'stocky' ? 1.18 : 0.92;
  let height = 1, headScale = 1, legScale = 1, shoulder = 1;
  switch (d.race) {
    case 'dwarf': height = 0.84; headScale = 1.12; legScale = 0.78; shoulder = 1.12; break;
    case 'elf': height = 1.1; headScale = 0.94; legScale = 1.14; shoulder = 0.94; break;
    case 'orc': height = 1.06; headScale = 1.08; legScale = 1; shoulder = 1.16; break;
    default: break;
  }
  return { height, width, headScale, legScale, shoulder };
}

export interface Character {
  root: TransformNode;
  body: TransformNode;   // pivot du buste (bob)
  head: TransformNode;
  armL: TransformNode; armR: TransformNode;
  legL: TransformNode; legR: TransformNode;
  design: CharacterDesign;
  applyDesign(d: CharacterDesign): void;
  update(dt: number, moving: boolean, nowMs: number): void;
  dispose(): void;
}

let uid = 0;

export function createCharacter(scene: Scene, design: CharacterDesign = DEFAULT_DESIGN, name = 'char'): Character {
  const id = `${name.replace(/[^a-zA-Z0-9_-]/g, '')}_${uid++}`;
  const root = new TransformNode(`char_${id}`, scene);
  const body = new TransformNode(`body_${id}`, scene);
  body.parent = root;

  const P = proportions(design);
  const H = P.height, W = P.width;

  // --- matériaux (couleurs live) ---
  const skin = pbr(scene, `skin_${id}`, hex(design.skinTone), 0.72);
  const cloth = pbr(scene, `cloth_${id}`, hex(design.outfitColor), 0.78);
  const accent = pbr(scene, `accent_${id}`, hex(design.accentColor), 0.72);
  const hair = pbr(scene, `hair_${id}`, hex(design.hairColor), 0.85);
  const metal = pbr(scene, `metal_${id}`, new Color3(0.65, 0.67, 0.72), 0.28, 0.85);
  const leather = pbr(scene, `leather_${id}`, new Color3(0.24, 0.16, 0.1), 0.9);
  const eyeMat = emissive(scene, `eye_${id}`, new Color3(0.08, 0.07, 0.06));

  const hipY = 0.86 * H;
  const legLen = hipY;

  // --- bassin / ceinture ---
  const pelvis = MeshBuilder.CreateBox(`pelvis_${id}`, { width: 0.42 * W, height: 0.16 * H, depth: 0.28 * W }, scene);
  pelvis.parent = body; pelvis.position.y = hipY + 0.01; pelvis.material = accent;

  const belt = MeshBuilder.CreateBox(`belt_${id}`, { width: 0.46 * W, height: 0.07 * H, depth: 0.32 * W }, scene);
  belt.parent = body; belt.position.y = hipY + 0.1 * H; belt.material = leather;

  const buckle = MeshBuilder.CreateBox(`buckle_${id}`, { width: 0.09 * W, height: 0.06 * H, depth: 0.04 }, scene);
  buckle.parent = body; buckle.position.set(0, hipY + 0.1 * H, 0.17 * W); buckle.material = metal;

  // --- torse ---
  const torso = MeshBuilder.CreateCapsule(`torso_${id}`, { height: 0.52 * H, radius: 0.2 * W, tessellation: 14 }, scene);
  torso.parent = body; torso.position.y = hipY + 0.4 * H; torso.scaling.set(1, 1, 0.82); torso.material = cloth;

  const chest = MeshBuilder.CreateBox(`chest_${id}`, { width: 0.36 * W, height: 0.2 * H, depth: 0.24 * W }, scene);
  chest.parent = body; chest.position.set(0, hipY + 0.44 * H, 0.02); chest.material = accent;

  // --- tête / visage ---
  const head = new TransformNode(`head_${id}`, scene);
  head.parent = body; head.position.y = hipY + 0.68 * H;

  const neck = MeshBuilder.CreateCylinder(`neck_${id}`, { height: 0.1 * H, diameter: 0.13 * W * P.headScale, tessellation: 10 }, scene);
  neck.parent = head; neck.position.y = -0.08 * H; neck.material = skin;

  const skull = MeshBuilder.CreateSphere(`headM_${id}`, { diameter: 0.34 * H * P.headScale, segments: 18 }, scene);
  skull.parent = head; skull.position.y = 0.04 * H; skull.scaling.set(1, 1.06, 0.96); skull.material = skin;

  const jaw = MeshBuilder.CreateBox(`jaw_${id}`, { width: 0.2 * W * P.headScale, height: 0.09 * H, depth: 0.16 * W * P.headScale }, scene);
  jaw.parent = head; jaw.position.y = -0.05 * H; jaw.material = skin;

  const eyeR = 0.11 * H * P.headScale;
  for (const sx of [-1, 1]) {
    const eye = MeshBuilder.CreateSphere(`eye${sx}_${id}`, { diameter: 0.045 * H, segments: 8 }, scene);
    eye.parent = head; eye.position.set(sx * 0.055 * H * P.headScale, 0.06 * H, eyeR); eye.material = eyeMat;
  }

  const mouth = MeshBuilder.CreateBox(`mouth_${id}`, { width: 0.07 * H, height: 0.012 * H, depth: 0.02 }, scene);
  mouth.parent = head; mouth.position.set(0, -0.035 * H, eyeR); mouth.material = eyeMat;

  // cheveux (calotte + mèche arrière)
  const hairCap = MeshBuilder.CreateSphere(`hairCap_${id}`, { diameter: 0.37 * H * P.headScale, segments: 14, slice: 0.62 }, scene);
  hairCap.parent = head; hairCap.position.y = 0.06 * H; hairCap.material = hair;
  const hairBack = MeshBuilder.CreateBox(`hairBack_${id}`, { width: 0.2 * W * P.headScale, height: 0.14 * H, depth: 0.06 }, scene);
  hairBack.parent = head; hairBack.position.set(0, -0.01 * H, -0.11 * H * P.headScale); hairBack.material = hair;

  // oreilles pointues (elfe) / défenses (orc) / barbe (nain)
  const ears: Mesh[] = [];
  if (design.race === 'elf') {
    for (const sx of [-1, 1]) {
      const ear = MeshBuilder.CreateCylinder(`ear${sx}_${id}`, { height: 0.13 * H, diameterTop: 0, diameterBottom: 0.055 * H, tessellation: 5 }, scene);
      ear.parent = head; ear.position.set(sx * 0.13 * H * P.headScale, 0.06 * H, -0.01); ear.rotation.z = sx * 0.7; ear.material = skin;
      ears.push(ear);
    }
  }
  const tusks: Mesh[] = [];
  if (design.race === 'orc') {
    for (const sx of [-1, 1]) {
      const tusk = MeshBuilder.CreateCylinder(`tusk${sx}_${id}`, { height: 0.05 * H, diameterTop: 0, diameterBottom: 0.016 * H, tessellation: 5 }, scene);
      tusk.parent = head; tusk.position.set(sx * 0.03 * H, -0.055 * H, eyeR * 0.85); tusk.rotation.x = Math.PI; tusk.material = emissive(scene, `tuskMat_${id}_${sx}`, new Color3(0.92, 0.9, 0.82));
      tusks.push(tusk);
    }
  }
  const beard = MeshBuilder.CreateBox(`beard_${id}`, { width: 0.19 * W * P.headScale, height: 0.13 * H, depth: 0.09 }, scene);
  beard.parent = head; beard.position.set(0, -0.1 * H, 0.1 * H * P.headScale); beard.material = hair;
  beard.setEnabled(design.race === 'dwarf');

  // --- bras (pivots aux épaules) ---
  const shoulderY = hipY + 0.52 * H;
  const shoulderX = 0.24 * W * P.shoulder;
  const armL = new TransformNode(`armL_${id}`, scene); armL.parent = body; armL.position.set(-shoulderX, shoulderY, 0);
  const armR = new TransformNode(`armR_${id}`, scene); armR.parent = body; armR.position.set(shoulderX, shoulderY, 0);

  const upperLen = 0.28 * H, foreLen = 0.26 * H;
  for (const [pivot, sx] of [[armL, -1], [armR, 1]] as const) {
    const pad = MeshBuilder.CreateSphere(`pad${sx}_${id}`, { diameter: 0.19 * W * P.shoulder, segments: 10 }, scene);
    pad.parent = pivot; pad.position.y = -0.01 * H; pad.scaling.y = 0.7; pad.material = accent;

    const upper = MeshBuilder.CreateCapsule(`upper${sx}_${id}`, { height: upperLen, radius: 0.062 * W, tessellation: 10 }, scene);
    upper.parent = pivot; upper.position.y = -upperLen / 2; upper.material = cloth;

    const fore = MeshBuilder.CreateCapsule(`fore${sx}_${id}`, { height: foreLen, radius: 0.052 * W, tessellation: 10 }, scene);
    fore.parent = pivot; fore.position.y = -upperLen - foreLen / 2; fore.material = skin;

    const hand = MeshBuilder.CreateSphere(`hand${sx}_${id}`, { diameter: 0.1 * W, segments: 8 }, scene);
    hand.parent = pivot; hand.position.y = -upperLen - foreLen - 0.02 * H; hand.scaling.y = 0.85; hand.material = skin;
  }

  // --- jambes (pivots aux hanches) ---
  const legL = new TransformNode(`legL_${id}`, scene); legL.parent = body; legL.position.set(-0.12 * W, legLen, 0);
  const legR = new TransformNode(`legR_${id}`, scene); legR.parent = body; legR.position.set(0.12 * W, legLen, 0);

  const thighLen = 0.44 * H * P.legScale, shinLen = 0.36 * H * P.legScale;
  for (const [pivot, sx] of [[legL, -1], [legR, 1]] as const) {
    const thigh = MeshBuilder.CreateCapsule(`thigh${sx}_${id}`, { height: thighLen, radius: 0.075 * W, tessellation: 10 }, scene);
    thigh.parent = pivot; thigh.position.y = -thighLen / 2; thigh.material = accent;

    const shin = MeshBuilder.CreateCapsule(`shin${sx}_${id}`, { height: shinLen, radius: 0.06 * W, tessellation: 10 }, scene);
    shin.parent = pivot; shin.position.y = -thighLen - shinLen / 2; shin.material = cloth;

    const boot = MeshBuilder.CreateBox(`boot${sx}_${id}`, { width: 0.12 * W, height: 0.09 * H, depth: 0.2 * W }, scene);
    boot.parent = pivot; boot.position.set(0, -thighLen - shinLen - 0.02 * H, 0.03 * W); boot.material = leather;
  }

  // --- cape (2 pans articulés) ---
  const capePivot = new TransformNode(`capePivot_${id}`, scene);
  capePivot.parent = body; capePivot.position.set(0, hipY + 0.6 * H, -0.11 * W);
  const capeA = MeshBuilder.CreateBox(`capeA_${id}`, { width: 0.38 * W, height: 0.32 * H, depth: 0.03 }, scene);
  capeA.parent = capePivot; capeA.position.y = -0.15 * H; capeA.material = accent;
  const capeB = MeshBuilder.CreateBox(`capeB_${id}`, { width: 0.34 * W, height: 0.36 * H, depth: 0.03 }, scene);
  capeB.parent = capePivot; capeB.position.set(0, -0.47 * H, -0.015); capeB.material = accent;
  capePivot.setEnabled(design.cape); capeA.setEnabled(design.cape); capeB.setEnabled(design.cape);

  // --- arme (main droite) ---
  const weaponPivot = new TransformNode(`weaponPivot_${id}`, scene);
  weaponPivot.parent = armR; weaponPivot.position.set(0, -upperLen - foreLen, 0.02);
  const grip = MeshBuilder.CreateCylinder(`grip_${id}`, { height: 0.18 * H, diameter: 0.032 * H, tessellation: 8 }, scene);
  grip.parent = weaponPivot; grip.material = leather;
  const guard = MeshBuilder.CreateBox(`guard_${id}`, { width: 0.16 * H, height: 0.022 * H, depth: 0.04 * H }, scene);
  guard.parent = weaponPivot; guard.position.y = 0.1 * H; guard.material = metal;
  const blade = MeshBuilder.CreateCylinder(`blade_${id}`, { height: 0.62 * H, diameterTop: 0.012 * H, diameterBottom: 0.055 * H, tessellation: 4 }, scene);
  blade.parent = weaponPivot; blade.position.y = 0.42 * H; blade.material = metal;
  const pommel = MeshBuilder.CreateSphere(`pommel_${id}`, { diameter: 0.05 * H, segments: 6 }, scene);
  pommel.parent = weaponPivot; pommel.position.y = -0.1 * H; pommel.material = metal;
  weaponPivot.rotation.x = 0.35;
  for (const m of [grip, guard, blade, pommel]) m.setEnabled(design.weapon);

  const bodyScaleY = design.bodyType === 'stocky' ? 0.97 : 1;
  body.scaling.set(1, bodyScaleY, 1);

  let phase = 0;

  const char: Character = {
    root, body, head, armL, armR, legL, legR, design: { ...design },
    applyDesign(d: CharacterDesign) {
      char.design = { ...d };
      skin.albedoColor = hex(d.skinTone);
      cloth.albedoColor = hex(d.outfitColor);
      accent.albedoColor = hex(d.accentColor);
      hair.albedoColor = hex(d.hairColor);
      capePivot.setEnabled(d.cape); capeA.setEnabled(d.cape); capeB.setEnabled(d.cape);
      for (const m of [grip, guard, blade, pommel]) m.setEnabled(d.weapon);
      beard.setEnabled(d.race === 'dwarf');
      for (const e of ears) e.setEnabled(d.race === 'elf');
      for (const t of tusks) t.setEnabled(d.race === 'orc');
      body.scaling.y = d.bodyType === 'stocky' ? 0.97 : 1;
    },
    update(dt: number, moving: boolean, nowMs: number) {
      const t = nowMs / 1000;
      if (moving) {
        phase += dt * 11;
        const swing = Math.sin(phase) * 0.62;
        char.legL.rotation.x = swing;
        char.legR.rotation.x = -swing;
        char.armL.rotation.x = -swing * 0.68;
        char.armR.rotation.x = swing * 0.68;
        char.body.position.y = Math.abs(Math.sin(phase)) * 0.055;
        char.head.rotation.z = Math.sin(phase) * 0.03;
        capePivot.rotation.x = -0.18 - Math.abs(Math.sin(phase)) * 0.12;
      } else {
        const k = Math.min(1, dt * 8);
        char.legL.rotation.x += (0 - char.legL.rotation.x) * k;
        char.legR.rotation.x += (0 - char.legR.rotation.x) * k;
        char.armL.rotation.x += (0 - char.armL.rotation.x) * k;
        char.armR.rotation.x += (0 - char.armR.rotation.x) * k;
        char.body.position.y += (Math.sin(t * 1.7) * 0.018 - char.body.position.y) * k;
        char.head.rotation.z += (Math.sin(t * 1.1) * 0.02 - char.head.rotation.z) * k;
        capePivot.rotation.x += (-0.05 - Math.sin(t * 1.3) * 0.03 - capePivot.rotation.x) * k;
      }
    },
    dispose() { root.dispose(false, true); },
  };

  return char;
}
