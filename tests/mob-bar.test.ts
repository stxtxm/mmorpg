import { describe, it, expect } from 'vitest';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { createMobSystem } from '../client/src/entities';
import type { MobView } from '../client/src/protocol';
import { nullScene } from './null-scene';

const sanglier = (hp: number): MobView => ({ id: 'm1', type: 'sanglier', x: 3, z: 4, hp, maxHp: 120, level: 1, state: hp < 120 ? 'chase' : 'idle' });

describe('barre de vie des monstres (entités client)', () => {
  it('le fill suit le ratio de PV après un coup (TransformNode importé en valeur, sinon spawn lève)', () => {
    const scene = nullScene();
    const mobs = createMobSystem(scene, () => 0);
    mobs.sync([sanglier(120)]);
    mobs.update(0.05, 0);
    const fill = scene.getMeshByName('mobHpFill_m1') as Mesh;
    const bg = scene.getMeshByName('mobHpBg_m1') as Mesh;
    expect(fill).toBeTruthy();
    expect(bg.isEnabled()).toBe(false); // PV plein : barre masquée
    mobs.sync([sanglier(110)]);
    mobs.update(0.05, 16);
    expect(fill.scaling.x).toBeCloseTo(110 / 120);
    expect(fill.position.x).toBeCloseTo(-(1 - 110 / 120) * 0.48);
    expect(bg.isEnabled()).toBe(true);
    expect(fill.isEnabled()).toBe(true);
    mobs.dispose();
  });
});
