import { describe, it, expect } from 'vitest';
import { skyStateAt, DAY_CYCLE_SECONDS } from '../client/src/daynight';

describe('cycle jour/nuit', () => {
  it('midi = plein jour, minuit = nuit', () => {
    const noon = skyStateAt(0.5);
    const midnight = skyStateAt(0);
    expect(noon.label).toBe('Jour');
    expect(noon.day).toBeGreaterThan(0.95);
    expect(noon.sunIntensity).toBeGreaterThan(1);
    expect(midnight.day).toBeLessThan(0.05);
    expect(midnight.night).toBeGreaterThan(0.95);
    expect(midnight.moonLight).toBeGreaterThan(0.9);
    expect(midnight.sunIntensity).toBeLessThan(0.7); // clair de lune faible vs plein soleil
    expect(noon.sunIntensity).toBeGreaterThan(midnight.sunIntensity * 1.8);
    expect(midnight.stars).toBeGreaterThan(0.5);
  });

  it('le soleil monte puis descend (élévation)', () => {
    expect(skyStateAt(0.25).elevation).toBeCloseTo(0, 5);
    expect(skyStateAt(0.5).elevation).toBeCloseTo(1, 5);
    expect(skyStateAt(0.75).elevation).toBeCloseTo(0, 5);
    expect(skyStateAt(0).elevation).toBeCloseTo(-1, 5);
  });

  it('les lanternes éclairent plus la nuit', () => {
    expect(skyStateAt(0).lampBoost).toBeGreaterThan(skyStateAt(0.5).lampBoost * 2);
  });

  it('valeurs bornées et temps cyclique (modulo, y compris négatif)', () => {
    for (const t of [0, 0.13, 0.5, 0.77, 0.999, 1, 2.4, -0.3]) {
      const s = skyStateAt(t);
      for (const v of [s.day, s.night, s.stars, s.moon]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(s.t).toBeGreaterThanOrEqual(0);
      expect(s.t).toBeLessThan(1);
    }
    expect(skyStateAt(0.3)).toEqual(skyStateAt(1.3));
    expect(skyStateAt(-0.7)).toEqual(skyStateAt(0.3));
  });

  it('la lumière pointe vers le sol de jour COMME de nuit (soleil puis lune)', () => {
    expect(skyStateAt(0.5).sunDirection[1]).toBeLessThan(0);
    const midnight = skyStateAt(0);
    expect(midnight.moonLight).toBeGreaterThan(0.5);
    expect(midnight.sunDirection[1]).toBeLessThan(0); // lune au-dessus -> éclaire vers le bas
    // cycle de constante exportée : cohérent avec le rendu
    expect(DAY_CYCLE_SECONDS).toBeGreaterThan(30);
  });

  it('l\'aube est plus chaude que midi (soleil plus rouge)', () => {
    const dawn = skyStateAt(0.26);
    const noon = skyStateAt(0.5);
    expect(dawn.sunColor[2]).toBeLessThan(noon.sunColor[2]);
  });

  it('la lumière nocturne est bleutée', () => {
    const midnight = skyStateAt(0);
    expect(midnight.sunColor[2]).toBeGreaterThan(midnight.sunColor[0]);
  });
});
