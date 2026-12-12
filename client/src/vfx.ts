// Effets visuels stylisés légers (sans ParticleSystem lourd) : arcs d'attaque par archétype,
// ondes de compétence AoE, traînées d'esquive, étincelles d'impact/critique et aura de niveau.

import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { CreatePolyhedron } from '@babylonjs/core/Meshes/Builders/polyhedronBuilder';
import type { CharacterArchetype } from './character';
import { emissivePlaneMaterial, ringPulseTexture, slashArcTexture } from './textures';

interface ActiveFx {
  mesh: Mesh;
  mat: StandardMaterial;
  born: number;
  life: number;
  kind: 'slash' | 'ring' | 'spark' | 'level';
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  spinRate: number;
}

export interface VfxSystem {
  spawnSlash(x: number, y: number, z: number, rotY: number, arch: CharacterArchetype, skill?: boolean): void;
  spawnDodge(x: number, y: number, z: number): void;
  spawnHit(x: number, y: number, z: number, crit: boolean): void;
  spawnLevelUp(x: number, y: number, z: number): void;
  update(nowMs: number, reducedMotion: boolean): void;
  dispose(): void;
}

const ARCH_COLORS: Record<CharacterArchetype, { inner: [number, number, number]; edge: [number, number, number] }> = {
  warrior: { inner: [255, 248, 220], edge: [255, 190, 80] },
  ranger: { inner: [220, 255, 232], edge: [72, 224, 128] },
  brawler: { inner: [255, 234, 190], edge: [240, 140, 42] },
  brute: { inner: [255, 215, 200], edge: [235, 68, 48] },
  mage: { inner: [220, 248, 255], edge: [110, 175, 255] },
};

const MAX_FX = 28;

export function createVfxSystem(scene: Scene): VfxSystem {
  const active: ActiveFx[] = [];
  const baseMats: StandardMaterial[] = [];

  const slashMats = new Map<CharacterArchetype, StandardMaterial>();
  for (const arch of Object.keys(ARCH_COLORS) as CharacterArchetype[]) {
    const c = ARCH_COLORS[arch];
    const m = emissivePlaneMaterial(scene, `vfxSlash_${arch}`, slashArcTexture(scene, `vfxSlash_${arch}`, c.inner, c.edge));
    m.alpha = 0.9;
    slashMats.set(arch, m);
    baseMats.push(m);
  }

  const ringGoldMat = emissivePlaneMaterial(scene, 'vfxRingGold', ringPulseTexture(scene, 'vfxRingGold', [255, 205, 90]));
  const ringSkillMat = emissivePlaneMaterial(scene, 'vfxRingSkill', ringPulseTexture(scene, 'vfxRingSkill', [110, 195, 255]));
  const ringDustMat = emissivePlaneMaterial(scene, 'vfxRingDust', ringPulseTexture(scene, 'vfxRingDust', [215, 225, 235]));
  const sparkHitMat = new StandardMaterial('vfxSparkHit', scene);
  sparkHitMat.disableLighting = true; sparkHitMat.emissiveColor = new Color3(1, 0.72, 0.3); sparkHitMat.diffuseColor = Color3.Black();
  const sparkCritMat = new StandardMaterial('vfxSparkCrit', scene);
  sparkCritMat.disableLighting = true; sparkCritMat.emissiveColor = new Color3(1, 0.92, 0.42); sparkCritMat.diffuseColor = Color3.Black();
  baseMats.push(ringGoldMat, ringSkillMat, ringDustMat, sparkHitMat, sparkCritMat);

  const pushFx = (fx: ActiveFx): void => {
    if (active.length >= MAX_FX) {
      const old = active.shift()!;
      old.mesh.dispose(false, false);
    }
    active.push(fx);
  };

  const cloneMat = (src: StandardMaterial, alpha = 0.95): StandardMaterial => {
    // Pour faire varier alpha indépendamment sans cloner la texture
    const m = src.clone(`${src.name}_inst_${Math.random().toString(36).slice(2, 6)}`);
    m.alpha = alpha;
    return m;
  };

  return {
    spawnSlash(x, y, z, rotY, arch, skill = false) {
      const now = performance.now();
      const mat = cloneMat(slashMats.get(arch) ?? slashMats.get('warrior')!, 0.92);
      const plane = CreatePlane('fxSlash', { size: skill ? 3.8 : 2.1 }, scene);
      plane.rotation.x = Math.PI / 2;
      plane.rotation.y = rotY - 0.5;
      plane.position.set(x + Math.sin(rotY) * (skill ? 0.2 : 0.75), y + 1.0, z + Math.cos(rotY) * (skill ? 0.2 : 0.75));
      plane.material = mat;
      plane.isPickable = false;
      plane.applyFog = false;
      pushFx({
        mesh: plane, mat, born: now, life: skill ? 360 : 210,
        kind: 'slash', vx: 0, vy: 0, vz: 0,
        startScale: skill ? 0.75 : 0.7, endScale: skill ? 1.35 : 1.15,
        spinRate: skill ? 11 : 7.5,
      });

      if (skill) {
        const rMat = cloneMat(ringSkillMat, 0.85);
        const ring = CreatePlane('fxSkillRing', { size: 1 }, scene);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(x, y + 0.14, z);
        ring.material = rMat;
        ring.isPickable = false;
        ring.applyFog = false;
        pushFx({
          mesh: ring, mat: rMat, born: now, life: 420,
          kind: 'ring', vx: 0, vy: 0, vz: 0,
          startScale: 1.0, endScale: 4.8, spinRate: 0,
        });
      }
    },

    spawnDodge(x, y, z) {
      const now = performance.now();
      const mat = cloneMat(ringDustMat, 0.72);
      const ring = CreatePlane('fxDodge', { size: 1 }, scene);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(x, y + 0.12, z);
      ring.material = mat;
      ring.isPickable = false;
      ring.applyFog = false;
      pushFx({
        mesh: ring, mat, born: now, life: 320,
        kind: 'ring', vx: 0, vy: 0, vz: 0,
        startScale: 0.55, endScale: 2.4, spinRate: 0,
      });
    },

    spawnHit(x, y, z, crit) {
      const now = performance.now();
      const count = crit ? 6 : 4;
      const base = crit ? sparkCritMat : sparkHitMat;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + Math.random() * 0.6;
        const speed = (crit ? 4.2 : 2.6) + Math.random() * 1.4;
        const spMat = cloneMat(base, 1);
        const sp = CreatePolyhedron('fxSpark', { type: 1, size: crit ? 0.12 : 0.08 }, scene);
        sp.position.set(x, y + 0.9, z);
        sp.material = spMat;
        sp.isPickable = false;
        pushFx({
          mesh: sp, mat: spMat, born: now, life: crit ? 320 : 220,
          kind: 'spark',
          vx: Math.cos(a) * speed, vy: 2.2 + Math.random() * 1.8, vz: Math.sin(a) * speed,
          startScale: 1, endScale: 0.1, spinRate: 6,
        });
      }
      if (crit) {
        const rMat = cloneMat(ringGoldMat, 0.92);
        const ring = CreatePlane('fxCritRing', { size: 1 }, scene);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(x, y + 0.25, z);
        ring.material = rMat;
        ring.isPickable = false;
        ring.applyFog = false;
        pushFx({
          mesh: ring, mat: rMat, born: now, life: 340,
          kind: 'ring', vx: 0, vy: 0, vz: 0,
          startScale: 0.6, endScale: 2.6, spinRate: 0,
        });
      }
    },

    spawnLevelUp(x, y, z) {
      const now = performance.now();
      for (let i = 0; i < 2; i++) {
        const rMat = cloneMat(ringGoldMat, 0.95);
        const ring = CreatePlane('fxLevel', { size: 1 }, scene);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(x, y + 0.15 + i * 0.45, z);
        ring.material = rMat;
        ring.isPickable = false;
        ring.applyFog = false;
        pushFx({
          mesh: ring, mat: rMat, born: now, life: 750,
          kind: 'level', vx: 0, vy: 2.2 + i * 0.8, vz: 0,
          startScale: 1.1, endScale: 3.4, spinRate: 0,
        });
      }
    },

    update(nowMs, reducedMotion) {
      for (let i = active.length - 1; i >= 0; i--) {
        const fx = active[i];
        const age = nowMs - fx.born;
        if (age >= fx.life || reducedMotion) {
          fx.mesh.dispose(false, false);
          fx.mat.dispose(false, false);
          active.splice(i, 1);
          continue;
        }
        const p = age / fx.life;
        const s = fx.startScale + (fx.endScale - fx.startScale) * p;
        fx.mesh.scaling.setAll(s);
        fx.mat.alpha = (1 - p) * 0.92;
        if (fx.spinRate !== 0) fx.mesh.rotation.y += fx.spinRate * 0.016;
        if (fx.kind === 'spark') {
          fx.mesh.position.x += fx.vx * 0.016;
          fx.mesh.position.y += (fx.vy - 9.5 * p * 0.5) * 0.016;
          fx.mesh.position.z += fx.vz * 0.016;
        } else if (fx.kind === 'level') {
          fx.mesh.position.y += fx.vy * 0.016;
        }
      }
    },

    dispose() {
      for (const fx of active) {
        fx.mesh.dispose(false, false);
        fx.mat.dispose(false, false);
      }
      active.length = 0;
      for (const m of baseMats) m.dispose(false, false);
    },
  };
}
