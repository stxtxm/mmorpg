import { describe, expect, it } from 'vitest';
import { nullScene } from './null-scene';
import { createFlora } from '../client/src/flora';

const terrain = {
  groundAt: () => 2,
  lookAt: () => ({ rgb: [0.3, 0.5, 0.2] as [number, number, number], dirt: 0, rock: 0, fine: 0 }),
  shade: () => {},
  light: () => {},
  flushMask: () => {},
  heightAt: () => 2,
  tiles: [],
  dispose: () => {},
};

describe('flore du village', () => {
  it("ne place pas d'herbe dans la forge du village", () => {
    const scene = nullScene();
    const flora = createFlora(scene as never, { seed: 1, terrain: terrain as never, treeRange: 120, treeDensity: 1, grassPerCell: 80, atlas: 32 });
    for (const [x, z] of [[0, 0], [60, 0], [-60, 0], [0, 60], [0, -60]]) flora.scatter(x, z);
    flora.refresh(0, 0, { eyeX: 0, eyeZ: 18, halfWidth: 0.8 });
    const grass = scene.meshes.find((m) => m.name === 'herbe') as unknown as { thinInstanceCount: number; _thinInstanceDataStorage: { matrixData: Float32Array } };
    const buf = grass._thinInstanceDataStorage.matrixData;
    let insideForge = 0;
    for (let i = 0; i < grass.thinInstanceCount; i++) {
      const o = i * 16;
      const x = buf[o + 12], z = buf[o + 14];
      if (Math.hypot(x + 7.3, z + 7) < 1.2) insideForge++;
    }
    expect(insideForge).toBe(0);
    flora.dispose();
  });
});
