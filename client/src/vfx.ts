// Effets visuels stylisés légers (sans ParticleSystem lourd) : arcs d'attaque par archétype,
// ondes de compétence AoE, traînées d'esquive, étincelles d'impact/critique et aura de niveau.
// Réserve FIXE créée une fois : 10 plans (arcs, anneaux) et 18 instances d'étincelles (un seul
// draw call). Un coup ne crée ni mesh, ni matériau, ni texture : il recycle l'emplacement qui
// finit le plus tôt. Fondu par mesh.visibility : material.alpha, au passage par 1, fait relire
// tous les meshes à tous les matériaux.

import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { CreatePolyhedron } from '@babylonjs/core/Meshes/Builders/polyhedronBuilder';
// Effet de bord requis par createInstance (docs/ARCHITECTURE.md, « Imports Babylon.js »).
import '@babylonjs/core/Meshes/instancedMesh';
import type { CharacterArchetype } from './character';
import { emissivePlaneMaterial, ringPulseTexture, slashArcTexture } from './textures';

interface Fx {
  mesh: AbstractMesh;
  spark: boolean;   // étincelle : gravité et réduction d'échelle ; plan : fondu
  born: number;
  end: number;      // fin de vie (ms) ; 0 = libre
  s0: number;       // échelle au départ et à la fin
  s1: number;
  x: number;        // origine
  y: number;
  z: number;
  rotY: number;
  spin: number;     // rad/s
  vx: number;
  vy: number;
  vz: number;
}

export interface VfxSystem {
  spawnSlash(x: number, y: number, z: number, rotY: number, arch: CharacterArchetype, skill?: boolean): void;
  spawnDodge(x: number, y: number, z: number): void;
  spawnHit(x: number, y: number, z: number, crit: boolean): void;
  spawnLevelUp(x: number, y: number, z: number): void;
  /** `focus` : position du joueur ; les coups portés à plus de MAX_FX_DIST de lui sont ignorés. */
  update(nowMs: number, reducedMotion: boolean, focus: { x: number; z: number }): void;
  dispose(): void;
}

const ARCH_COLORS: Record<CharacterArchetype, { inner: [number, number, number]; edge: [number, number, number] }> = {
  warrior: { inner: [255, 248, 220], edge: [255, 190, 80] },
  ranger: { inner: [220, 255, 232], edge: [72, 224, 128] },
  brawler: { inner: [255, 234, 190], edge: [240, 140, 42] },
  brute: { inner: [255, 215, 200], edge: [235, 68, 48] },
  mage: { inner: [220, 248, 255], edge: [110, 175, 255] },
};

const PLANES = 10;
const SPARKS = 18;
/** Le serveur envoie tous les dégâts du monde : au-delà, le coup est hors champ. */
export const MAX_FX_DIST = 45;
const GRAVITY = 9.5;

export function createVfxSystem(scene: Scene): VfxSystem {
  const slashMats = new Map<CharacterArchetype, StandardMaterial>();
  for (const arch of Object.keys(ARCH_COLORS) as CharacterArchetype[]) {
    const c = ARCH_COLORS[arch];
    slashMats.set(arch, emissivePlaneMaterial(scene, `vfxSlash_${arch}`, slashArcTexture(scene, `vfxSlash_${arch}`, c.inner, c.edge)));
  }
  const ringGoldMat = emissivePlaneMaterial(scene, 'vfxRingGold', ringPulseTexture(scene, 'vfxRingGold', [255, 205, 90]));
  const ringSkillMat = emissivePlaneMaterial(scene, 'vfxRingSkill', ringPulseTexture(scene, 'vfxRingSkill', [110, 195, 255]));
  const ringDustMat = emissivePlaneMaterial(scene, 'vfxRingDust', ringPulseTexture(scene, 'vfxRingDust', [215, 225, 235]));
  const sparkMat = new StandardMaterial('vfxSpark', scene);
  sparkMat.disableLighting = true;
  sparkMat.emissiveColor = new Color3(1, 0.72, 0.3);
  sparkMat.diffuseColor = Color3.Black();
  const baseMats = [...slashMats.values(), ringGoldMat, ringSkillMat, ringDustMat, sparkMat];

  const slot = (mesh: AbstractMesh, spark: boolean): Fx => {
    mesh.isPickable = false;
    mesh.setEnabled(false);
    return { mesh, spark, born: 0, end: 0, s0: 1, s1: 1, x: 0, y: 0, z: 0, rotY: 0, spin: 0, vx: 0, vy: 0, vz: 0 };
  };
  const planes: Fx[] = [];
  for (let i = 0; i < PLANES; i++) {
    const m = CreatePlane(`fxPlane${i}`, { size: 1 }, scene);
    m.rotation.x = Math.PI / 2; // à plat sur le sol
    m.applyFog = false;
    planes.push(slot(m, false));
  }
  const sparkSrc = CreatePolyhedron('fxSpark', { type: 1, size: 1 }, scene);
  sparkSrc.material = sparkMat;
  sparkSrc.isPickable = false;
  sparkSrc.isVisible = false; // seules les instances se dessinent
  const sparks: Fx[] = [];
  for (let i = 0; i < SPARKS; i++) sparks.push(slot(sparkSrc.createInstance(`fxSpark${i}`), true));

  let focusX = NaN;
  let focusZ = NaN;
  const far = (x: number, z: number): boolean => Math.hypot(x - focusX, z - focusZ) > MAX_FX_DIST;

  const pose = (fx: Fx, now: number): void => {
    const t = (now - fx.born) / 1000;
    const p = Math.min(1, (now - fx.born) / (fx.end - fx.born));
    fx.mesh.scaling.setAll(fx.s0 + (fx.s1 - fx.s0) * p);
    fx.mesh.rotation.y = fx.rotY + fx.spin * t;
    fx.mesh.position.set(fx.x + fx.vx * t, fx.y + fx.vy * t - (fx.spark ? GRAVITY * t * t : 0), fx.z + fx.vz * t);
    if (!fx.spark) fx.mesh.visibility = (1 - p) * 0.92;
  };

  // Emplacement libre (fin 0) ou, réserve pleine, celui qui finit le plus tôt : un effet long
  // (aura de niveau) n'est pas coupé par une rafale d'effets courts.
  const launch = (
    pool: Fx[], life: number, x: number, y: number, z: number, s0: number, s1: number,
    rotY = 0, spin = 0, vx = 0, vy = 0, vz = 0,
  ): Fx => {
    const fx = pool.reduce((a, b) => (b.end < a.end ? b : a));
    const now = performance.now();
    fx.born = now; fx.end = now + life;
    fx.x = x; fx.y = y; fx.z = z; fx.s0 = s0; fx.s1 = s1;
    fx.rotY = rotY; fx.spin = spin; fx.vx = vx; fx.vy = vy; fx.vz = vz;
    pose(fx, now);
    fx.mesh.setEnabled(true);
    return fx;
  };
  const tick = (pool: Fx[], nowMs: number, reducedMotion: boolean): void => {
    for (const fx of pool) {
      if (fx.end === 0) continue;
      if (nowMs >= fx.end || reducedMotion) {
        fx.end = 0;
        fx.mesh.setEnabled(false);
      } else {
        pose(fx, nowMs);
      }
    }
  };
  const plane = (mat: StandardMaterial, life: number, x: number, y: number, z: number, s0: number, s1: number, rotY = 0, spin = 0, vy = 0): void => {
    launch(planes, life, x, y, z, s0, s1, rotY, spin, 0, vy).mesh.material = mat;
  };

  return {
    spawnSlash(x, y, z, rotY, arch, skill = false) {
      if (far(x, z)) return;
      const size = skill ? 3.8 : 2.1;
      const ahead = skill ? 0.2 : 0.75;
      plane(slashMats.get(arch) ?? slashMats.get('warrior')!, skill ? 360 : 210,
        x + Math.sin(rotY) * ahead, y + 1.0, z + Math.cos(rotY) * ahead,
        size * (skill ? 0.75 : 0.7), size * (skill ? 1.35 : 1.15), rotY - 0.5, skill ? 11 : 7.5);
      if (skill) plane(ringSkillMat, 420, x, y + 0.14, z, 1.0, 4.8);
    },

    spawnDodge(x, y, z) {
      if (far(x, z)) return;
      plane(ringDustMat, 320, x, y + 0.12, z, 0.55, 2.4);
    },

    spawnHit(x, y, z, crit) {
      if (far(x, z)) return;
      const count = crit ? 6 : 4;
      const size = crit ? 0.12 : 0.08;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + Math.random() * 0.6;
        const speed = (crit ? 4.2 : 2.6) + Math.random() * 1.4;
        launch(sparks, crit ? 320 : 220, x, y + 0.9, z, size, size * 0.1, 0, 6,
          Math.cos(a) * speed, 2.2 + Math.random() * 1.8, Math.sin(a) * speed);
      }
      if (crit) plane(ringGoldMat, 340, x, y + 0.25, z, 0.6, 2.6);
    },

    spawnLevelUp(x, y, z) {
      if (far(x, z)) return;
      for (let i = 0; i < 2; i++) plane(ringGoldMat, 750, x, y + 0.15 + i * 0.45, z, 1.1, 3.4, 0, 0, 2.2 + i * 0.8);
    },

    update(nowMs, reducedMotion, focus) {
      focusX = focus.x;
      focusZ = focus.z;
      tick(planes, nowMs, reducedMotion);
      tick(sparks, nowMs, reducedMotion);
    },

    dispose() {
      for (const fx of [...planes, ...sparks]) fx.mesh.dispose(false, false);
      sparkSrc.dispose(false, false);
      for (const m of baseMats) m.dispose(false, false);
    },
  };
}
