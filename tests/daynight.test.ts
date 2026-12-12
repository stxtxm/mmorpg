import { describe, it, expect } from 'vitest';
import { skyStateAt, DAY_CYCLE_SECONDS, type Rgb } from '../client/src/daynight';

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
    // Clair de lune plus faible que le plein soleil, mais franc : c'est lui (et non l'exposition,
    // fixe) qui garde la nuit lisible.
    expect(midnight.sunIntensity).toBeCloseTo(0.85, 2);
    expect(midnight.hemiIntensity).toBeCloseTo(0.76, 2);
    expect(noon.hemiIntensity).toBeCloseTo(0.92, 2);
    expect(noon.sunIntensity).toBeGreaterThan(midnight.sunIntensity * 1.3);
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

  // Seuil de lisibilité : c'est le bug d'origine — la nuit tombait à un niveau de
  // lumière où terrain, mobs et PNJ devenaient indistinguables (écran quasi noir,
  // jeu injouable). La luminance perçue combine l'ambiance hémisphérique (diffuse et
  // sol) et le clair de lune ; l'exposition est fixe (main.ts ne l'écrit qu'à
  // l'initialisation), donc c'est bien la source qu'on borne ici. Les réglages nocturnes
  // d'avant (~0,14 d'ambiance) font échouer ce test.
  const luminance = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

  it('la nuit reste JOUABLE : assez de lumière pour lire le monde', () => {
    // Fenêtre la plus sombre du cycle (minuit, de part et d'autre).
    for (const t of [0, 0.05, 0.1, 0.9, 0.95]) {
      const s = skyStateAt(t);
      const ambient = luminance(s.hemiDiffuse) * s.hemiIntensity;
      const moon = luminance(s.sunColor) * s.sunIntensity;
      // Anciens seuils (0,3 et 0,5) × 1,53 / 1,05 : l'exposition de nuit n'amplifie plus rien.
      expect(ambient, `ambiance à t=${t}`).toBeGreaterThanOrEqual(0.45);
      expect(ambient + moon, `lumière totale à t=${t}`).toBeGreaterThanOrEqual(0.75);
      expect(luminance(s.fogColor), `brouillard à t=${t}`).toBeGreaterThanOrEqual(0.15);
      expect(luminance(s.hemiGround), `sol à t=${t}`).toBeGreaterThanOrEqual(0.15);
    }
    // La nuit reste nettement plus sombre que le jour : on n'a pas « fait le plein jour ».
    const noon = skyStateAt(0.5).hemiIntensity * luminance(skyStateAt(0.5).hemiDiffuse);
    expect(noon).toBeGreaterThan(luminance(skyStateAt(0).hemiDiffuse) * skyStateAt(0).hemiIntensity * 1.3);
  });
});
