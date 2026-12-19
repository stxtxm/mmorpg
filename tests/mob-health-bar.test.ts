import { expect, it } from 'vitest';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { createMobSystem } from '../client/src/entities';
import type { MobView } from '../client/src/protocol';
import { nullScene } from './null-scene';

it('affiche les PV restants à gauche, indépendamment de l’orientation du mob et de la caméra', () => {
  const scene = nullScene();
  const camera = new FreeCamera('camera', new Vector3(0, 6, -10), scene);
  const mobs = createMobSystem(scene, () => 0);
  const boar: MobView = { id: 'm1', type: 'sanglier', x: 0, z: 0, hp: 10, maxHp: 10, level: 1, state: 'idle' };
  try {
    mobs.sync([boar]);
    mobs.update(0, 0);
    const root = scene.getTransformNodeByName('mob_m1')!;
    const fill = scene.getMeshByName('mobHpFill_m1')!;
    const bg = scene.getMeshByName('mobHpBg_m1')!;
    expect(fill.isEnabled()).toBe(false);
    expect(bg.isEnabled()).toBe(false);
    mobs.sync([{ ...boar, hp: 7, state: 'chase' }]);
    for (const [i, position] of [new Vector3(0, 6, -10), new Vector3(10, 6, 0), new Vector3(0, 6, 10)].entries()) {
      camera.position.copyFrom(position);
      camera.setTarget(new Vector3(0, 1, 0));
      root.rotation.y = i * Math.PI / 2;
      mobs.update(0, 0);
      scene.incrementRenderId();
      scene.updateTransformMatrix(true);
      const view = camera.getViewMatrix();
      const point = (mesh: typeof fill, x: number) => Vector3.TransformCoordinates(
        Vector3.TransformCoordinates(new Vector3(x, 0, 0), mesh.computeWorldMatrix(true)), view,
      );
      const left = point(fill, -0.52);
      const joinFill = point(fill, 0.52);
      const joinBg = point(bg, -0.52);
      const right = point(bg, 0.52);
      expect(fill.isEnabled()).toBe(true);
      expect(bg.isEnabled()).toBe(true);
      expect(joinFill.x - left.x).toBeCloseTo(1.04 * 0.7);
      expect(right.x - joinBg.x).toBeCloseTo(1.04 * 0.3);
      expect(joinFill.x).toBeCloseTo(joinBg.x);
      expect(joinFill.z).toBeCloseTo(joinBg.z);
      expect(left.x + right.x).toBeCloseTo(0);
    }
    mobs.hide(boar.id);
    expect(fill.isEnabled()).toBe(false);
    expect(bg.isEnabled()).toBe(false);
    mobs.sync([{ ...boar, state: 'chase' }]);
    mobs.update(0, 0);
    expect(fill.isEnabled()).toBe(true);
    expect(bg.isEnabled()).toBe(false);
    mobs.sync([]);
    expect(fill.isEnabled()).toBe(false);
    expect(bg.isEnabled()).toBe(false);
    mobs.dispose();
    expect(scene.getMeshByName(fill.name)).toBeNull();
  } finally {
    scene.dispose();
    scene.getEngine().dispose();
  }
});
