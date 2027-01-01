import { describe, it, expect } from 'vitest';
import {
  CHARACTER_PRESETS,
  DEFAULT_DESIGN,
  designForAdventurer,
  parseDesign,
  resolveArchetype,
  resolveHairStyle,
} from '../client/src/character';
import { mobVariantFor } from '../client/src/mob-models';
import { reliefHeight } from '../client/src/biomes';

describe('designs de personnages uniques et rétrocompatibles', () => {
  it('chaque preset possède un archétype et un style uniques et complets', () => {
    const archetypes = CHARACTER_PRESETS.map((p) => resolveArchetype(p.design));
    const hairs = CHARACTER_PRESETS.map((p) => resolveHairStyle(p.design, resolveArchetype(p.design)));
    expect(new Set(archetypes).size).toBe(CHARACTER_PRESETS.length);
    expect(new Set(hairs).size).toBe(CHARACTER_PRESETS.length);
  });

  it('parseDesign reste rétrocompatible avec d’anciennes sauvegardes sans archetype/hairStyle', () => {
    const legacy = JSON.stringify({
      race: 'dwarf',
      bodyType: 'stocky',
      skinTone: '#d8a878',
      hairColor: '#8a5a2a',
      outfitColor: '#8a6a3a',
      accentColor: '#414141',
      cape: false,
      weapon: true,
    });
    const parsed = parseDesign(legacy);
    expect(parsed.race).toBe('dwarf');
    expect(parsed.bodyType).toBe('stocky');
    expect(resolveArchetype(parsed)).toBe('brawler');
    expect(resolveHairStyle(parsed, 'brawler')).toBe('braids');
    expect(parseDesign('not-json')).toEqual(DEFAULT_DESIGN);
  });

  it('les bots habitants ont des designs déterministes distincts les uns des autres', () => {
    const bots = ['Bot-Aria', 'Bot-Borin', 'Bot-Selene', 'Bot-Kael', 'Bot-Nyx', 'Bot-Orin', 'Bot-Talia', 'Bot-Darok'];
    const designs = bots.map((b) => designForAdventurer(b));
    const signatures = designs.map((d) => `${d.race}:${d.archetype}:${d.hairStyle}:${d.outfitColor}`);
    expect(new Set(signatures).size).toBe(bots.length);
    expect(designForAdventurer('Bot-Aria')).toEqual(designForAdventurer('Bot-Aria'));
  });
});

describe('variantes uniques de monstres', () => {
  it('génère des variantes déterministes couvrant tous les archétypes sur une harde de 18 mobs', () => {
    const variants = Array.from({ length: 18 }, (_, i) => mobVariantFor(`m${i + 1}`, 'sanglier'));
    const archetypes = new Set(variants.map((v) => v.archetype));
    expect(archetypes.size).toBe(5);
    const visualSigs = new Set(variants.map((v) => `${v.archetype}:${v.peltKey}:${v.tuskMode}:${v.earNotch}:${v.hasNoseRing}:${v.scale}`));
    expect(visualSigs.size).toBeGreaterThanOrEqual(14);
    expect(mobVariantFor('m4', 'sanglier')).toEqual(mobVariantFor('m4', 'sanglier'));
  });
});

describe('terrain du village et collines', () => {
  it('la clairière du village reste parfaitement plane (y=0) pour les bâtiments et chemins', () => {
    for (const [x, z] of [[0, 0], [6.4, -8.6], [-9.2, 7.6], [0, 12], [-12, 0]] as const) {
      expect(reliefHeight(x, z, 1337)).toBeCloseTo(0, 5);
    }
  });
});
