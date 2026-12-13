import { describe, expect, it } from 'vitest';
import { CELL, SPAN, createTerrainSampler, makeCellWindow, terrainHeight } from '../client/src/world';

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

describe('makeCellWindow (herbe et fleurs autour du joueur)', () => {
  it('couvre toujours SPAN×SPAN cellules autour du point et ne rappelle que les cases qui changent', () => {
    const slots = new Map<number, string>();
    let calls = 0;
    const update = makeCellWindow((slot, cx, cz) => { slots.set(slot, `${cx},${cz}`); calls++; });
    const expectWindow = (x: number, z: number): void => {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      const want = new Set<string>();
      for (let i = cx - SPAN / 2; i < cx + SPAN / 2; i++) for (let j = cz - SPAN + 3; j < cz + 3; j++) want.add(`${i},${j}`);
      expect(new Set(slots.values())).toEqual(want);
    };
    update(0, 0);
    expect(calls).toBe(SPAN * SPAN);
    expectWindow(0, 0);
    calls = 0;
    update(4, 4); // même cellule : rien à refaire
    expect(calls).toBe(0);
    update(CELL + 1, 0); // une cellule vers +X : une colonne
    expect(calls).toBe(SPAN);
    expectWindow(CELL + 1, 0);
    calls = 0;
    update(-50 * CELL, 70 * CELL); // saut sans recouvrement : tout est rappelé une fois
    expect(calls).toBe(SPAN * SPAN);
    expectWindow(-50 * CELL, 70 * CELL);
  });
});
