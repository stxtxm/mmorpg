import { describe, it, expect } from 'vitest';
import { createVfxSystem, MAX_FX_DIST } from '../client/src/vfx';
import { nullScene } from './null-scene';

describe('effets de combat (réserve fixe)', () => {
  const lit = (scene: ReturnType<typeof nullScene>): string[] =>
    scene.meshes.filter((m) => /^fx(Plane|Spark)\d/.test(m.name) && m.isEnabled()).map((m) => m.material?.name ?? '');

  // Chaque coup clonait un matériau (et sa texture, rendue vide) : ~90 matériaux de plus par
  // seconde avec 4 bots en combat, et des arcs invisibles.
  it('200 coups ne créent ni mesh, ni matériau, ni texture', () => {
    const scene = nullScene();
    const vfx = createVfxSystem(scene);
    const counts = (): number[] => [scene.meshes.length, scene.materials.length, scene.textures.length];
    const before = counts();
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) {
      vfx.spawnSlash(1, 0, 1, i, 'mage', i % 2 === 0);
      vfx.spawnHit(1, 0, 1, i % 3 === 0);
      vfx.spawnDodge(0, 0, 0);
      vfx.spawnLevelUp(0, 0, 0);
      vfx.update(t0 + i * 50, false, { x: 0, z: 0 });
    }
    expect(counts()).toEqual(before);
    vfx.update(t0 + 1e6, false, { x: 0, z: 0 });
    expect(lit(scene)).toEqual([]); // tout est rendu à la réserve
  });

  it('réserve pleine : une rafale d’arcs courts ne coupe pas l’aura de niveau', () => {
    const scene = nullScene();
    const vfx = createVfxSystem(scene);
    vfx.spawnLevelUp(0, 0, 0); // 2 anneaux de 750 ms
    for (let i = 0; i < 20; i++) vfx.spawnSlash(0, 0, 0, 0, 'ranger'); // 210 ms chacun, 8 plans restants
    const shown = lit(scene);
    expect(shown.filter((n) => n === 'vfxRingGold')).toHaveLength(2);
    expect(shown.filter((n) => n === 'vfxSlash_ranger')).toHaveLength(8); // couleur de l'archétype
  });

  it(`ignore les coups à plus de ${MAX_FX_DIST} unités du joueur`, () => {
    const scene = nullScene();
    const vfx = createVfxSystem(scene);
    vfx.update(performance.now(), false, { x: 10, z: 10 });
    vfx.spawnHit(10 + MAX_FX_DIST + 1, 0, 10, true);
    vfx.spawnSlash(10, 0, 10 - MAX_FX_DIST - 1, 0, 'brute');
    expect(lit(scene)).toEqual([]);
    vfx.spawnHit(20, 0, 10, true);
    expect(lit(scene)).toContain('vfxRingGold');
  });
});
