import { describe, it, expect } from 'vitest';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { addContactShadow, createMobSystem } from '../client/src/entities';
import type { MobView } from '../client/src/protocol';
import { nullScene } from './null-scene';

describe('ombres de contact', () => {
  it('toutes les ombres sont des instances d’un seul mesh : un draw call, un matériau', () => {
    const scene = nullScene();
    const roots = [0, 1, 2].map((i) => new TransformNode(`e${i}`, scene));
    const shadows = roots.map((r) => addContactShadow(scene, r, 1.5));
    const src = scene.getMeshByName('contactShadow')!;
    for (const [i, s] of shadows.entries()) {
      expect((s as InstancedMesh).sourceMesh).toBe(src);
      expect(s.parent).toBe(roots[i]);
    }
    expect(scene.meshes.filter((m) => !m.isAnInstance)).toEqual([src]);
    expect(scene.materials.length).toBe(1);
    expect(scene.textures.length).toBe(1);
  });

  it('un monstre a son ombre, masquée à sa mort et rétablie à sa réapparition', () => {
    const scene = nullScene();
    const mobs = createMobSystem(scene, () => 0);
    const boar: MobView = { id: 'm1', type: 'sanglier', x: 3, z: 4, hp: 10, maxHp: 10, level: 1, state: 'idle' };
    mobs.sync([boar]);
    mobs.update(0.016, 0);
    const shadow = scene.getMeshByName('mob_m1_shadow')!;
    expect(shadow.isEnabled()).toBe(true);
    mobs.sync([]); // absent de l'état serveur : mort
    expect(shadow.isEnabled(false)).toBe(false);
    mobs.sync([boar]);
    expect(shadow.isEnabled()).toBe(true);
  });
});
