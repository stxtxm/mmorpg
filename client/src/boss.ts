// Boss Colosse Obsidian & Braise (« Titan de la clairière ») : modèle articulé unique,
// monolithes flottants, cœur ardent, masse runique, halos des yeux et télégraphe au sol.

import type { Scene } from '@babylonjs/core/scene';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { CreatePolyhedron } from '@babylonjs/core/Meshes/Builders/polyhedronBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { glowMaterial } from './world';
import { BOSS_TELEGRAPH_MS } from './combat';
import { brushedMetalTexture, stoneBlocksTexture } from './textures';

export interface BossRenderer {
  apply(opts: {
    enabled: boolean;
    x: number;
    z: number;
    range: number;
    windupMs: number;
    windupRadius: number;
    windupX: number;
    windupZ: number;
    shadows?: ShadowGenerator | null;
  }): void;
  update(nowMs: number, haloBase: number, flashUntil: number): void;
  addShadowCaster(shadows: ShadowGenerator): void;
  dispose(): void;
}

export function createBossRenderer(scene: Scene): BossRenderer {
  const root = new TransformNode('bossRoot', scene);
  const body = new TransformNode('bossBody', scene);
  body.parent = root;

  const mats: Array<PBRMaterial | StandardMaterial> = [];
  const obsidian = new PBRMaterial('bossObsidianMat', scene);
  obsidian.albedoTexture = stoneBlocksTexture(scene, 99);
  obsidian.albedoColor = new Color3(0.18, 0.14, 0.18);
  obsidian.roughness = 0.55;
  obsidian.metallic = 0.25;
  obsidian.emissiveColor = new Color3(0.08, 0.01, 0.02);
  obsidian.freeze();
  mats.push(obsidian);

  const emberCore = new PBRMaterial('bossEmberCoreMat', scene);
  emberCore.albedoColor = new Color3(1, 0.36, 0.08);
  emberCore.emissiveColor = new Color3(1, 0.3, 0.06);
  emberCore.roughness = 0.4;
  emberCore.freeze();
  mats.push(emberCore);

  const ironMat = new PBRMaterial('bossIronMat', scene);
  ironMat.albedoTexture = brushedMetalTexture(scene);
  ironMat.albedoColor = new Color3(0.32, 0.3, 0.36);
  ironMat.metallic = 0.85;
  ironMat.roughness = 0.38;
  ironMat.freeze();
  mats.push(ironMat);

  const hornMat = new PBRMaterial('bossHornMat', scene);
  hornMat.albedoColor = new Color3(0.24, 0.18, 0.16);
  hornMat.roughness = 0.65;
  hornMat.freeze();
  mats.push(hornMat);

  const shadowParts: Mesh[] = [];
  const reg = (m: Mesh): Mesh => { m.isPickable = false; shadowParts.push(m); return m; };

  // Torse colosse + cœur de braise
  const torso = reg(CreateCylinder('bossTorso', { height: 2.1, diameterTop: 2.2, diameterBottom: 1.25, tessellation: 8 }, scene));
  torso.parent = body; torso.position.y = 0.4; torso.material = obsidian;

  const core = CreatePolyhedron('bossCore', { type: 1, size: 0.52 }, scene);
  core.parent = body; core.position.set(0, 0.55, 0.72); core.material = emberCore; core.isPickable = false;

  // Monolithes d'épaules flottants
  const shoulders: Mesh[] = [];
  for (const sx of [-1, 1]) {
    const mon = reg(CreateCylinder(`bossShoulder${sx}`, { height: 1.35, diameterTop: 0.38, diameterBottom: 0.86, tessellation: 6 }, scene));
    mon.parent = body; mon.position.set(sx * 1.48, 1.35, 0); mon.rotation.z = sx * -0.35; mon.material = obsidian;
    shoulders.push(mon);
  }

  // Tête cornue + mâchoire + yeux flamboyants + halos
  const head = new TransformNode('bossHead', scene);
  head.parent = body; head.position.set(0, 1.65, 0.25);

  const skull = reg(CreateBox('bossSkull', { width: 0.92, height: 0.95, depth: 0.95 }, scene));
  skull.parent = head; skull.material = obsidian;

  for (const sx of [-1, 1]) {
    const horn = reg(CreateCylinder(`bossHorn${sx}`, { height: 1.15, diameterTop: 0.04, diameterBottom: 0.26, tessellation: 6 }, scene));
    horn.parent = head; horn.position.set(sx * 0.55, 0.58, -0.05); horn.rotation.z = sx * -0.58; horn.rotation.x = 0.25; horn.material = hornMat;
  }

  const eyeHaloMat = glowMaterial(scene, 'bossEyeHalo', [255, 138, 78], [255, 60, 24, 0]);
  const eyeCoreMat = glowMaterial(scene, 'bossEyeCore', [255, 248, 226], [255, 160, 70, 0]);
  mats.push(eyeHaloMat, eyeCoreMat);

  const eyeHalos: Mesh[] = [];
  const eyeCores: Mesh[] = [];
  for (const sx of [-1, 1]) {
    const eye = CreateSphere(`bossEye${sx}`, { diameter: 0.28, segments: 8 }, scene);
    eye.parent = head; eye.position.set(sx * 0.24, 0.14, 0.49); eye.material = emberCore; eye.isPickable = false;

    const halo = CreatePlane(`bossEyeHalo${sx}`, { size: 1.15 }, scene);
    halo.parent = head; halo.position.set(sx * 0.24, 0.14, 0.56); halo.billboardMode = Mesh.BILLBOARDMODE_ALL;
    halo.material = eyeHaloMat; halo.isPickable = false; halo.applyFog = false; halo.visibility = 0;
    eyeHalos.push(halo);

    const eCore = CreatePlane(`bossEyeCore${sx}`, { size: 0.38 }, scene);
    eCore.parent = head; eCore.position.set(sx * 0.24, 0.14, 0.6); eCore.billboardMode = Mesh.BILLBOARDMODE_ALL;
    eCore.material = eyeCoreMat; eCore.isPickable = false; eCore.applyFog = false; eCore.visibility = 0;
    eyeCores.push(eCore);
  }

  // Bras articulés + Grande masse runique
  const armL = new TransformNode('bossArmL', scene); armL.parent = body; armL.position.set(-1.35, 1.05, 0.1);
  const armR = new TransformNode('bossArmR', scene); armR.parent = body; armR.position.set(1.35, 1.05, 0.1);
  for (const [arm, sx] of [[armL, -1], [armR, 1]] as const) {
    const fist = reg(CreateCylinder(`bossArm${sx}`, { height: 1.55, diameterTop: 0.42, diameterBottom: 0.54, tessellation: 7 }, scene));
    fist.parent = arm; fist.position.y = -0.68; fist.material = ironMat;
  }
  const maceHaft = reg(CreateCylinder('bossMaceHaft', { height: 2.8, diameter: 0.16, tessellation: 8 }, scene));
  maceHaft.parent = armR; maceHaft.position.set(0, -1.25, 0.75); maceHaft.rotation.x = Math.PI * 0.45; maceHaft.material = ironMat;
  const maceHead = reg(CreateCylinder('bossMaceHead', { height: 0.95, diameter: 0.85, tessellation: 6 }, scene));
  maceHead.parent = maceHaft; maceHead.position.y = 1.25; maceHead.material = obsidian;
  const maceCore = CreateTorus('bossMaceRune', { diameter: 0.88, thickness: 0.1, tessellation: 12 }, scene);
  maceCore.parent = maceHead; maceCore.material = emberCore;

  // Anneau au sol + lumière + disque de télégraphe
  const ringMat = new PBRMaterial('bossRingMat', scene);
  ringMat.albedoColor = new Color3(0.92, 0.22, 0.16);
  ringMat.emissiveColor = new Color3(0.84, 0.14, 0.1);
  ringMat.roughness = 1;
  ringMat.freeze();
  mats.push(ringMat);

  const ring = CreateTorus('bossRing', { diameter: 7.5, thickness: 0.18, tessellation: 40 }, scene);
  ring.material = ringMat; ring.isPickable = false;

  const teleMat = new StandardMaterial('bossTelegraphMat', scene);
  teleMat.disableLighting = true;
  teleMat.zOffset = -4;
  teleMat.backFaceCulling = false;
  teleMat.diffuseColor = Color3.Black();
  teleMat.specularColor = Color3.Black();
  teleMat.emissiveColor = new Color3(1, 0.28, 0.1);
  teleMat.alpha = 0.14;
  mats.push(teleMat);

  const telegraph = CreateDisc('bossTelegraph', { radius: 1, tessellation: 64 }, scene);
  telegraph.rotation.x = Math.PI / 2;
  telegraph.position.y = 0.35;
  telegraph.material = teleMat;
  telegraph.isPickable = false;
  telegraph.setEnabled(false);

  const light = new PointLight('bossLight', new Vector3(0, 3, 0), scene);
  light.diffuse = new Color3(1, 0.35, 0.28);
  light.intensity = 1.2;
  light.range = 20;

  let telegraphUntil = 0;
  let telegraphRadius = 4;

  // Light.setEnabled resynchronise tous les meshes de la scène même sans changement : rappelé à
  // chaque `state` serveur (20 Hz), il coûtait 15 % du fil principal avec le boss désactivé.
  let shown = true;
  const setEnabled = (v: boolean): void => {
    if (v === shown) return;
    shown = v;
    root.setEnabled(v);
    ring.setEnabled(v);
    light.setEnabled(v);
    if (!v) telegraph.setEnabled(false);
  };
  setEnabled(false);

  return {
    apply({ enabled, x, z, range, windupMs, windupRadius, windupX, windupZ, shadows }) {
      setEnabled(enabled);
      if (!enabled) return;
      root.position.set(x, 2.0, z);
      ring.position.set(x, 0.1, z);
      light.position.set(x, 3.2, z);
      if (shadows) {
        for (const p of shadowParts) shadows.addShadowCaster(p);
      }
      if (windupMs > 0) {
        telegraphUntil = performance.now() + windupMs;
        telegraphRadius = windupRadius > 0 ? windupRadius : range + 0.6;
        telegraph.setEnabled(true);
        telegraph.position.set(windupX, 0.35, windupZ);
      } else {
        telegraphUntil = 0;
        telegraph.setEnabled(false);
      }
    },
    update(nowMs, haloBase, flashUntil) {
      if (!root.isEnabled()) return;
      const t = nowMs / 1000;
      body.position.y = Math.sin(t * 1.6) * 0.16;
      core.rotation.y = t * 1.4;

      const impact = nowMs < flashUntil ? 1 - (flashUntil - nowMs) / 140 : 0;
      const windRemain = telegraphUntil - nowMs;
      const winding = windRemain > 0;
      const windProgress = winding ? 1 - Math.min(1, windRemain / BOSS_TELEGRAPH_MS) : 0;

      // Levée dramatique de la masse pendant le télégraphe
      armR.rotation.x = winding ? -2.2 * windProgress : Math.sin(t * 1.3) * 0.12;
      armL.rotation.x = winding ? -1.1 * windProgress : -Math.sin(t * 1.3) * 0.12;
      body.rotation.x = impact * -0.14 + (winding ? -0.18 * windProgress : 0);

      for (let i = 0; i < shoulders.length; i++) {
        shoulders[i].position.y = 1.35 + Math.sin(t * 2.1 + i * Math.PI) * 0.1;
      }

      root.scaling.setAll(1 + impact * 0.06 + (winding ? 0.05 * Math.max(0, Math.sin(nowMs / 55)) : 0));
      ring.rotation.y = t * 0.4;
      ring.scaling.setAll(1 + Math.sin(t * 1.2) * 0.03 + impact * 0.12);

      const eyeVis = Math.min(1, haloBase * (0.55 + 0.9 * impact + (winding ? 0.45 : 0)));
      for (const h of eyeHalos) h.visibility = eyeVis;
      const coreScale = 1 + impact * 0.85 + (winding ? 0.3 : 0);
      for (const c of eyeCores) { c.visibility = eyeVis; c.scaling.setAll(coreScale); }

      if (telegraph.isEnabled()) {
        if (windRemain <= 0) telegraph.setEnabled(false);
        else {
          telegraph.scaling.setAll(telegraphRadius * (0.92 + 0.08 * windProgress));
          teleMat.alpha = 0.15 + 0.4 * windProgress;
        }
      }
    },
    addShadowCaster(shadows) {
      for (const p of shadowParts) shadows.addShadowCaster(p);
    },
    dispose() {
      root.dispose(false, false);
      ring.dispose(false, false);
      telegraph.dispose(false, false);
      light.dispose();
      for (const m of mats) m.dispose(false, false);
    },
  };
}
