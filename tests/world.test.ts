import { describe, expect, it } from 'vitest';
import { createTerrainSampler, terrainHeight } from '../client/src/world';

describe('createTerrainSampler', () => {
  it('matches the terrain at sample grid points', () => {
    const sample = createTerrainSampler(1337, 50);
    for (const [x, z] of [[0, 0], [15, 24], [-31, 8], [48, -42]]) {
      expect(sample(x, z)).toBe(terrainHeight(x, z, 1337, 50));
    }
  });

  it('interpolates continuously across grid-cell boundaries', () => {
    const sample = createTerrainSampler(1337, 50);
    expect(Math.abs(sample(24.999, 13.4) - sample(25.001, 13.4))).toBeLessThan(0.001);
  });
});
