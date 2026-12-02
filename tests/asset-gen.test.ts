import { describe, it, expect } from 'vitest';
import { generateLevelPlan, generatePalette, proceduralCanvasPixels, mulberry32 } from '../client/src/asset-gen';
import { LEVEL_1, LEVELS } from '../client/src/content/levels';

describe('asset-gen procédural', () => {
  it('mulberry32 déterministe', () => {
    const a = mulberry32(42); const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
  it('palette reproductible', () => {
    expect(generatePalette(7)).toEqual(generatePalette(7));
  });
  it('pixels procéduraux (taille + RGBA + clamp)', () => {
    const px = proceduralCanvasPixels(8, [100, 100, 100], 0.5, 3);
    expect(px.length).toBe(8 * 8 * 4);
    expect(px[3]).toBe(255);
    for (let i = 0; i < px.length; i += 4) { expect(px[i]).toBeGreaterThanOrEqual(0); expect(px[i]).toBeLessThanOrEqual(255); }
  });
  it('generateLevelPlan : structure + contenu + reproductible', () => {
    const p = generateLevelPlan(1, 50);
    expect(p.id).toBe('level-1'); expect(p.radius).toBe(50);
    expect(p.props.some((x) => x.kind === 'house')).toBe(true);
    expect(p.props.some((x) => x.kind === 'tree')).toBe(true);
    expect(p.npcs.length).toBeGreaterThan(0); expect(p.objectives.length).toBeGreaterThan(0);
    expect(generateLevelPlan(1, 50)).toEqual(p); // déterministe
  });
  it('contenu premiers niveaux', () => {
    expect(LEVELS.length).toBeGreaterThanOrEqual(1);
    expect(LEVEL_1.objectives[0].optional).toBe(false);
  });
});
