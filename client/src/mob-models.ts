// Modèles de monstres 3D uniques et articulés (5 archétypes distincts + variations déterministes
// par ID : pelage peint, cornes/mousse/plaques, défenses asymétriques, anneau nasal, taille).
// Squelette quadrupède complet avec animations de course, charge, fouille du sol, coup de boutoir et K.O.

import type { Scene } from '@babylonjs/core/scene';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { furPeltTexture, type FurPattern } from './textures';

export type MobArchetype = 'briar' | 'mossback' | 'irontusk' | 'razorback' | 'alpha';
export type TuskMode = 'none' | 'symmetric' | 'brokenLeft' | 'brokenRight' | 'massive';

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

const PELT_PALETTES: Record<MobArchetype, Array<{ base: string; accent: string; crest: string; pattern: FurPattern; eye: string }>> = {
  briar: [
    { base: '#5a3a26', accent: '#3c2416', crest: '#2a1a10', pattern: 'shaggy', eye: '#ffb238' },
    { base: '#6e452a', accent: '#482c1a', crest: '#362014', pattern: 'shaggy', eye: '#ffd046' },
  ],
  mossback: [
    { base: '#443a2c', accent: '#3d6e35', crest: '#4c7c3a', pattern: 'mossy', eye: '#9ae64e' },
    { base: '#3c362c', accent: '#2f5e34', crest: '#3e6e36', pattern: 'mossy', eye: '#b8e858' },
  ],
  irontusk: [
    { base: '#34363c', accent: '#5c626e', crest: '#24262c', pattern: 'armored', eye: '#ff7828' },
    { base: '#2c3038', accent: '#726658', crest: '#1e2026', pattern: 'armored', eye: '#ff942e' },
  ],
  razorback: [
    { base: '#7d4b28', accent: '#3a2212', crest: '#2c180c', pattern: 'striped', eye: '#ffc238' },
    { base: '#8c5a32', accent: '#442814', crest: '#381e10', pattern: 'striped', eye: '#ffe052' },
  ],
  alpha: [
    { base: '#482220', accent: '#8e5248', crest: '#241414', pattern: 'scarred', eye: '#ff3c28' },
    { base: '#3a201e', accent: '#a26458', crest: '#1c1010', pattern: 'scarred', eye: '#ff5228' },
  ],
};

/**
 * Looks propres aux monstres non-sangliers : même squelette articulé, mais pelage, taille et
 * yeux dédiés (loup gris plus fin, ours brun massif). Les sangliers gardent leurs archétypes.
 */
const TYPE_LOOKS: Record<string, { base: string; accent: string; crest: string; pattern: FurPattern; eye: string; scale: number; tusk: TuskMode }> = {
  'loup-gris': { base: '#6b6e74', accent: '#3a3d43', crest: '#2b2d31', pattern: 'shaggy', eye: '#e8d860', scale: 0.86, tusk: 'none' },
  'ours-brun': { base: '#4e3020', accent: '#2a1a0e', crest: '#24160c', pattern: 'shaggy', eye: '#ffb040', scale: 1.42, tusk: 'none' },
};

function fnv1a(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Génère des traits visuels uniques et déterministes pour chaque monstre selon son ID et son type. */
export function mobVariantFor(id: string, type = 'sanglier'): MobVariant {
  const h = fnv1a(`${id}:${type}`);
  // Distribution cyclique + hachage pour garantir que les mobs adjacents soient variés
  const numMatch = /\d+/.exec(id);
  const idx = numMatch ? Number(numMatch[0]) : h;
  const look = TYPE_LOOKS[type];
  // Les prédateurs gardent un squelette neutre (pas de bois, anneau de nez ni défenses d'archétype)
  const archetype: MobArchetype = look ? 'briar' : ARCHETYPES[(idx + (h % 3)) % ARCHETYPES.length];
  const palettes = PELT_PALETTES[archetype];
  const pal = look ?? palettes[(h >>> 3) % palettes.length];
  const tuskModes: TuskMode[] = ['symmetric', 'brokenLeft', 'brokenRight', 'massive'];
  const tuskMode = look ? look.tusk : archetype === 'alpha' ? 'massive' : tuskModes[(h >>> 5) % tuskModes.length];
  const earNotches: Array<'none' | 'left' | 'right'> = ['none', 'left', 'right'];
  const earNotch = earNotches[(h >>> 8) % earNotches.length];
  const hasNoseRing = !look && (archetype === 'irontusk' || archetype === 'alpha' || ((h >>> 11) % 3 === 0));

  const baseScale = look?.scale ?? (archetype === 'alpha' ? 1.15 : archetype === 'razorback' ? 0.91 : archetype === 'mossback' ? 1.07 : 1.0);
  const jitter = (((h >>> 13) % 100) / 100 - 0.5) * 0.1;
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
    peltKey: look ? `type_${type}` : `${archetype}_${(h >>> 3) % palettes.length}`,
    baseHex: pal.base,
    accentHex: pal.accent,
    pattern: pal.pattern,
    eyeHex: pal.eye,
    crestColorHex: pal.crest,
  };
}

export interface MobSharedAssets {
  peltMats: Map<string, PBRMaterial>;
  crestMats: Map<string, PBRMaterial>;
  eyeCalmMats: Map<string, PBRMaterial>;
  eyeAngryMat: PBRMaterial;
  tuskMat: PBRMaterial;
  hornMat: PBRMaterial;
  hoofMat: PBRMaterial;
  ironMat: PBRMaterial;
  brassMat: PBRMaterial;
  mossMat: PBRMaterial;
  hitFlashMat: PBRMaterial;
  dispose(): void;
}

export function createMobSharedAssets(scene: Scene): MobSharedAssets {
  const peltMats = new Map<string, PBRMaterial>();
  const crestMats = new Map<string, PBRMaterial>();
  const eyeCalmMats = new Map<string, PBRMaterial>();

  const makeFrozen = (name: string, color: Color3, rough: number, metal = 0, emissive?: Color3): PBRMaterial => {
    const m = new PBRMaterial(name, scene);
    m.albedoColor = color;
    m.roughness = rough;
    m.metallic = metal;
    if (emissive) m.emissiveColor = emissive;
    m.freeze();
    return m;
  };

  const addPelt = (key: string, p: { base: string; accent: string; crest: string; pattern: FurPattern; eye: string }, rough: number, metal: number) => {
    const pm = new PBRMaterial(`mobPelt_${key}`, scene);
    pm.albedoTexture = furPeltTexture(scene, key, p.base, p.accent, p.pattern);
    pm.albedoColor = Color3.White();
    pm.roughness = rough;
    pm.metallic = metal;
    pm.freeze();
    peltMats.set(key, pm);

    crestMats.set(key, makeFrozen(`mobCrest_${key}`, Color3.FromHexString(p.crest), 0.95, 0));
    const ec = Color3.FromHexString(p.eye);
    eyeCalmMats.set(key, makeFrozen(`mobEye_${key}`, ec, 0.3, 0, ec.scale(0.65)));
  };

  for (const arch of ARCHETYPES) {
    PELT_PALETTES[arch].forEach((p, idx) => {
      addPelt(`${arch}_${idx}`, p, arch === 'irontusk' ? 0.72 : 0.92, arch === 'irontusk' ? 0.12 : 0);
    });
  }
  for (const [type, look] of Object.entries(TYPE_LOOKS)) addPelt(`type_${type}`, look, 0.92, 0);

  const eyeAngryMat = makeFrozen('mobEyeAngry', new Color3(1, 0.16, 0.08), 0.25, 0, new Color3(1, 0.22, 0.08));
  const tuskMat = makeFrozen('mobTuskShared', new Color3(0.95, 0.91, 0.8), 0.42, 0.04);
  const hornMat = makeFrozen('mobHornShared', new Color3(0.28, 0.23, 0.19), 0.68, 0.06);
  const hoofMat = makeFrozen('mobHoofShared', new Color3(0.14, 0.12, 0.11), 0.75, 0.08);
  const ironMat = makeFrozen('mobIronShared', new Color3(0.36, 0.39, 0.45), 0.38, 0.82);
  const brassMat = makeFrozen('mobBrassShared', new Color3(0.86, 0.66, 0.24), 0.34, 0.8);
  const mossMat = makeFrozen('mobMossShared', new Color3(0.25, 0.52, 0.2), 0.94, 0);
  const hitFlashMat = makeFrozen('mobHitFlashShared', new Color3(1, 0.86, 0.82), 0.4, 0, new Color3(0.95, 0.32, 0.22));

  return {
    peltMats,
    crestMats,
    eyeCalmMats,
    eyeAngryMat,
    tuskMat,
    hornMat,
    hoofMat,
    ironMat,
    brassMat,
    mossMat,
    hitFlashMat,
    dispose() {
      for (const m of peltMats.values()) m.dispose(false, false);
      for (const m of crestMats.values()) m.dispose(false, false);
      for (const m of eyeCalmMats.values()) m.dispose(false, false);
      eyeAngryMat.dispose(false, false);
      tuskMat.dispose(false, false);
      hornMat.dispose(false, false);
      hoofMat.dispose(false, false);
      ironMat.dispose(false, false);
      brassMat.dispose(false, false);
      mossMat.dispose(false, false);
      hitFlashMat.dispose(false, false);
    },
  };
}

export interface UniqueMobModel {
  root: TransformNode;
  variant: MobVariant;
  bodyParts: Mesh[];
  update(dt: number, nowMs: number, state: 'idle' | 'chase' | 'return' | 'dead', moveSpeed: number, flashing: boolean): void;
  triggerAttack(nowMs: number): void;
  dispose(): void;
}

export function buildUniqueMobModel(
  scene: Scene,
  id: string,
  type: string,
  shared: MobSharedAssets,
): UniqueMobModel {
  const v = mobVariantFor(id, type);
  const peltMat = shared.peltMats.get(v.peltKey) ?? shared.peltMats.values().next().value!;
  const crestMat = shared.crestMats.get(v.peltKey) ?? shared.crestMats.values().next().value!;
  const eyeCalmMat = shared.eyeCalmMats.get(v.peltKey) ?? shared.eyeCalmMats.values().next().value!;

  const root = new TransformNode(`mob_${id}`, scene);
  root.scaling.set(v.scale * v.widthScale, v.scale, v.scale);

  const bodyPivot = new TransformNode(`mobBody_${id}`, scene);
  bodyPivot.parent = root;
  bodyPivot.position.y = 0.52;

  const headPivot = new TransformNode(`mobHead_${id}`, scene);
  headPivot.parent = bodyPivot;
  headPivot.position.set(0, 0.08, 0.44);

  const bodyParts: Mesh[] = [];
  const originalMats = new Map<Mesh, PBRMaterial>();
  const reg = (m: Mesh, mat: PBRMaterial, flashable = true): Mesh => {
    m.material = mat;
    m.isPickable = false;
    if (flashable) {
      bodyParts.push(m);
      originalMats.set(m, mat);
    }
    return m;
  };

  // --- CORPS MUSCULAIRE (avant massif + croupe) ---
  const chest = reg(CreateSphere(`mChest_${id}`, { diameter: 0.72, segments: 10 }, scene), peltMat);
  chest.parent = bodyPivot; chest.position.set(0, 0.08, 0.12); chest.scaling.set(1.06, 1.04, 1.15);

  const rump = reg(CreateSphere(`mRump_${id}`, { diameter: 0.62, segments: 9 }, scene), peltMat);
  rump.parent = bodyPivot; rump.position.set(0, 0.04, -0.24); rump.scaling.set(0.95, 0.96, 1.16);

  const hump = reg(CreateSphere(`mHump_${id}`, { diameter: 0.56, segments: 8 }, scene), crestMat);
  hump.parent = bodyPivot; hump.position.set(0, 0.34, 0.16); hump.scaling.set(0.84, 0.72, 1.1);

  // Traits dorsaux uniques par archétype
  if (v.archetype === 'briar' || v.archetype === 'razorback' || v.archetype === 'alpha') {
    const spines = v.archetype === 'alpha' ? 6 : 4;
    for (let s = 0; s < spines; s++) {
      const sp = reg(CreateCylinder(`mSpine${s}_${id}`, {
        height: 0.24 - s * 0.015,
        diameterTop: 0.012,
        diameterBottom: 0.1,
        tessellation: 4,
      }, scene), crestMat);
      sp.parent = bodyPivot;
      sp.position.set(0, 0.44 - s * 0.03, 0.26 - s * 0.12);
      sp.rotation.x = -0.45;
    }
  }

  if (v.archetype === 'mossback') {
    for (const [mx, my, mz, r] of [[0, 0.38, 0.05, 0.24], [-0.22, 0.26, -0.1, 0.18], [0.22, 0.28, 0.02, 0.16]] as const) {
      const mp = reg(CreateIcoSphere(`mMoss${mx}_${id}`, { radius: r, subdivisions: 1, flat: true }, scene), shared.mossMat);
      mp.parent = bodyPivot; mp.position.set(mx, my, mz); mp.scaling.y = 0.55;
    }
  }

  if (v.archetype === 'irontusk') {
    for (const sx of [-1, 1]) {
      const armor = reg(CreateBox(`mArm${sx}_${id}`, { width: 0.16, height: 0.36, depth: 0.44 }, scene), shared.ironMat);
      armor.parent = bodyPivot; armor.position.set(sx * 0.34, 0.12, 0.12); armor.rotation.z = sx * -0.25;
    }
  }

  // Queue articulée avec touffe de crins
  const tailPivot = new TransformNode(`mTailP_${id}`, scene);
  tailPivot.parent = bodyPivot; tailPivot.position.set(0, 0.16, -0.54);
  const tail = reg(CreateCylinder(`mTail_${id}`, { height: 0.28, diameterTop: 0.055, diameterBottom: 0.024, tessellation: 6 }, scene), crestMat);
  tail.parent = tailPivot; tail.position.set(0, -0.08, -0.08); tail.rotation.x = 0.65;

  // --- TÊTE SCULPTÉE (crâne anguleux, groin, yeux luisants, oreilles, défenses) ---
  const skull = reg(CreateBox(`mSkull_${id}`, { width: 0.44, height: 0.38, depth: 0.48 }, scene), peltMat);
  skull.parent = headPivot; skull.position.set(0, 0.06, 0.18); skull.rotation.x = 0.22;

  const brow = reg(CreateBox(`mBrow_${id}`, { width: 0.46, height: 0.1, depth: 0.22 }, scene), crestMat);
  brow.parent = headPivot; brow.position.set(0, 0.22, 0.24); brow.rotation.x = 0.18;

  if (v.archetype === 'alpha') {
    const crownPlate = reg(CreateBox(`mCrown_${id}`, { width: 0.4, height: 0.12, depth: 0.34 }, scene), shared.hornMat);
    crownPlate.parent = headPivot; crownPlate.position.set(0, 0.28, 0.16);
  }

  const snout = reg(CreateCylinder(`mSnout_${id}`, { height: 0.22, diameterTop: 0.2, diameterBottom: 0.25, tessellation: 8 }, scene), peltMat);
  snout.parent = headPivot; snout.position.set(0, -0.02, 0.46); snout.rotation.x = Math.PI / 2 + 0.1;

  const snoutDisc = reg(CreateCylinder(`mNose_${id}`, { height: 0.04, diameter: 0.22, tessellation: 8 }, scene), crestMat);
  snoutDisc.parent = headPivot; snoutDisc.position.set(0, -0.03, 0.56); snoutDisc.rotation.x = Math.PI / 2;

  if (v.hasNoseRing) {
    const ring = reg(CreateTorus(`mRing_${id}`, { diameter: 0.11, thickness: 0.022, tessellation: 10 }, scene), shared.brassMat);
    ring.parent = headPivot; ring.position.set(0, -0.1, 0.55); ring.rotation.x = 0.3;
  }

  // Yeux (changent vers rouge furieux en poursuite)
  const eyes: Mesh[] = [];
  for (const sx of [-1, 1]) {
    const eye = CreateSphere(`mEye${sx}_${id}`, { diameter: 0.085, segments: 7 }, scene);
    eye.parent = headPivot; eye.position.set(sx * 0.16, 0.13, 0.36); eye.material = eyeCalmMat; eye.isPickable = false;
    eyes.push(eye);
  }

  // Oreilles (ou bois ramifiés pour mossback)
  const ears: TransformNode[] = [];
  for (const sx of [-1, 1]) {
    const earP = new TransformNode(`mEarP${sx}_${id}`, scene);
    earP.parent = headPivot; earP.position.set(sx * 0.18, 0.22, 0.08);
    const notched = (sx < 0 && v.earNotch === 'left') || (sx > 0 && v.earNotch === 'right');
    const ear = reg(CreateCylinder(`mEar${sx}_${id}`, {
      height: notched ? 0.16 : 0.23,
      diameterTop: notched ? 0.04 : 0.01,
      diameterBottom: 0.13,
      tessellation: 5,
    }, scene), peltMat);
    ear.parent = earP; ear.position.y = 0.09; ear.rotation.z = sx * -0.58; ear.rotation.x = 0.18;
    ears.push(earP);

    if (v.archetype === 'mossback') {
      const antler = reg(CreateCylinder(`mAnt${sx}_${id}`, { height: 0.34, diameterTop: 0.015, diameterBottom: 0.06, tessellation: 5 }, scene), shared.hornMat);
      antler.parent = headPivot; antler.position.set(sx * 0.17, 0.32, 0.02); antler.rotation.z = sx * -0.45; antler.rotation.x = -0.35;
    }
  }

  // Défenses recourbées (asymétrie ou massives selon l'individu)
  for (const sx of v.tuskMode === 'none' ? [] : [-1, 1]) {
    const broken = (sx < 0 && v.tuskMode === 'brokenLeft') || (sx > 0 && v.tuskMode === 'brokenRight');
    const massive = v.tuskMode === 'massive';
    const len = broken ? 0.12 : massive ? 0.36 : 0.26;
    const tuskBase = reg(CreateCylinder(`mTusk${sx}_${id}`, {
      height: len,
      diameterTop: broken ? 0.036 : 0.008,
      diameterBottom: massive ? 0.072 : 0.056,
      tessellation: 6,
    }, scene), shared.tuskMat);
    tuskBase.parent = headPivot;
    tuskBase.position.set(sx * 0.13, -0.05, 0.5);
    tuskBase.rotation.x = 0.45;
    tuskBase.rotation.z = sx * -0.45;

    if (massive && !broken) {
      const tip = reg(CreateCylinder(`mTuskTip${sx}_${id}`, { height: 0.16, diameterTop: 0.006, diameterBottom: 0.042, tessellation: 5 }, scene), shared.tuskMat);
      tip.parent = tuskBase; tip.position.set(sx * 0.02, 0.17, -0.02); tip.rotation.x = -0.7;
    }
  }

  // --- 4 PATTES ARTICULÉES + SABOTS ---
  const makeLeg = (name: string, x: number, z: number): TransformNode => {
    const p = new TransformNode(`mLegP_${name}_${id}`, scene);
    p.parent = bodyPivot;
    p.position.set(x, -0.04, z);
    const upper = reg(CreateCylinder(`mLegU_${name}_${id}`, { height: 0.28, diameterTop: 0.16, diameterBottom: 0.11, tessellation: 7 }, scene), peltMat);
    upper.parent = p; upper.position.y = -0.14;
    const lower = reg(CreateCylinder(`mLegL_${name}_${id}`, { height: 0.22, diameterTop: 0.105, diameterBottom: 0.085, tessellation: 6 }, scene), crestMat);
    lower.parent = p; lower.position.y = -0.34;
    const hoof = reg(CreateCylinder(`mHoof_${name}_${id}`, { height: 0.08, diameterTop: 0.095, diameterBottom: 0.11, tessellation: 6 }, scene), shared.hoofMat);
    hoof.parent = p; hoof.position.y = -0.45;
    return p;
  };
  const legFL = makeLeg('FL', -0.24, 0.26);
  const legFR = makeLeg('FR', 0.24, 0.26);
  const legBL = makeLeg('BL', -0.22, -0.3);
  const legBR = makeLeg('BR', 0.22, -0.3);

  let stridePhase = (fnv1a(id) % 100) / 15;
  let attackUntil = 0;
  let attackStarted = 0;
  let wasFlashing = false;
  let enraged = false;
  let deathTimer = 0;

  return {
    root,
    variant: v,
    bodyParts,
    triggerAttack(nowMs: number) {
      attackStarted = nowMs;
      attackUntil = nowMs + 340;
    },
    update(dt: number, nowMs: number, state: 'idle' | 'chase' | 'return' | 'dead', moveSpeed: number, flashing: boolean) {
      const t = nowMs / 1000;

      // Échange rapide vers matériau flash sur impact (zéro allocation)
      if (flashing !== wasFlashing) {
        wasFlashing = flashing;
        for (const m of bodyParts) m.material = flashing ? shared.hitFlashMat : originalMats.get(m)!;
      }

      // Yeux rouges en chasse
      const wantAngry = state === 'chase';
      if (wantAngry !== enraged) {
        enraged = wantAngry;
        for (const e of eyes) e.material = enraged ? shared.eyeAngryMat : eyeCalmMat;
      }

      if (state === 'dead') {
        deathTimer = Math.min(1, deathTimer + dt * 3.2);
        root.rotation.z = deathTimer * (Math.PI * 0.48);
        bodyPivot.position.y = 0.52 * (1 - deathTimer * 0.5);
        root.scaling.setAll(v.scale * (1 - deathTimer * 0.35));
        return;
      }
      if (deathTimer > 0) {
        deathTimer = 0;
        root.rotation.z = 0;
        root.scaling.set(v.scale * v.widthScale, v.scale, v.scale);
      }

      // Attaque coup de boutoir
      if (nowMs < attackUntil) {
        const p = Math.min(1, (nowMs - attackStarted) / 340);
        const lunge = Math.sin(p * Math.PI);
        bodyPivot.position.z = lunge * 0.34;
        bodyPivot.position.y = 0.52 + lunge * 0.08;
        headPivot.rotation.x = 0.25 - lunge * 0.78;
        legFL.rotation.x = -0.6 * lunge;
        legFR.rotation.x = -0.6 * lunge;
        return;
      }
      bodyPivot.position.z += (0 - bodyPivot.position.z) * Math.min(1, dt * 12);

      const moving = moveSpeed > 0.15;
      if (state === 'chase') {
        stridePhase += dt * 15;
        const g = Math.sin(stridePhase);
        // Galop agressif (antérieurs vs postérieurs)
        legFL.rotation.x = g * 0.72;
        legFR.rotation.x = Math.sin(stridePhase + 0.45) * 0.72;
        legBL.rotation.x = -g * 0.72;
        legBR.rotation.x = -Math.sin(stridePhase + 0.45) * 0.72;
        bodyPivot.position.y = 0.52 + Math.abs(Math.cos(stridePhase)) * 0.08;
        bodyPivot.rotation.x = Math.cos(stridePhase) * 0.08;
        headPivot.rotation.x = 0.34 + Math.sin(stridePhase) * 0.07; // tête baissée en charge !
        tailPivot.rotation.y = Math.sin(t * 14) * 0.35;
      } else if (moving) {
        stridePhase += dt * 8.5;
        const s = Math.sin(stridePhase) * 0.5;
        legFL.rotation.x = s;
        legBR.rotation.x = s;
        legFR.rotation.x = -s;
        legBL.rotation.x = -s;
        bodyPivot.position.y = 0.52 + Math.abs(Math.cos(stridePhase)) * 0.035;
        bodyPivot.rotation.x = 0;
        headPivot.rotation.x = Math.sin(stridePhase * 2) * 0.05;
        tailPivot.rotation.y = Math.sin(t * 7) * 0.28;
      } else {
        // Repos : respiration + fouille du sol périodique + clignement/frémissement d'oreilles
        const k = Math.min(1, dt * 8);
        for (const l of [legFL, legFR, legBL, legBR]) l.rotation.x += (0 - l.rotation.x) * k;
        bodyPivot.rotation.x += (0 - bodyPivot.rotation.x) * k;
        bodyPivot.position.y = 0.52 + Math.sin(t * 2.1 + stridePhase) * 0.016;
        // Fouille du sol toutes les quelques secondes
        const sniffWave = Math.max(0, Math.sin(t * 0.7 + stridePhase));
        const sniff = sniffWave > 0.75 ? (sniffWave - 0.75) * 4 : 0;
        headPivot.rotation.x = 0.1 + sniff * 0.42 + Math.sin(t * 9) * sniff * 0.06;
        headPivot.rotation.y = Math.sin(t * 0.9 + stridePhase) * 0.14;
        tailPivot.rotation.y = Math.sin(t * 4.5 + stridePhase) * 0.24;
        ears[0].rotation.z = Math.sin(t * 5.2 + stridePhase) * 0.12;
        ears[1].rotation.z = -ears[0].rotation.z;
      }

      if (flashing) {
        bodyPivot.scaling.setAll(1.08);
      } else {
        bodyPivot.scaling.setAll(1);
      }
    },
    dispose() {
      root.dispose(false, false);
    },
  };
}
