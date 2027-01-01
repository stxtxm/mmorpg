import { describe, expect, it } from 'vitest';
import { gardenHtml, type GardenView } from '../client/src/hud';
import { buyGardenSeed, emptyGarden, harvestGarden, hasGarden, plantSeed, sanitizeGarden, unlockSeed, GARDEN_SEEDS, ZONES } from '../server/src/gameplay.js';

const DAY = 86_400_000;

describe('jardin', () => {
  it('sanitizeGarden neutralise un profil absent/corrompu', () => {
    expect(sanitizeGarden(undefined)).toEqual(emptyGarden());
    expect(sanitizeGarden({ plot: { seed: 'nope', day: 1 }, unlocked: ['nope'], herbarium: ['x'], lastHarvestDay: -5 }).unlocked).toContain('prairie');
  });

  it('achat graine de prairie débite l’or une fois', () => {
    const g = emptyGarden();
    const ok = buyGardenSeed(g, 'prairie', 100);
    expect(ok).toEqual({ ok: true, gold: 75 });
    const no = buyGardenSeed(g, 'prairie', 10);
    expect(no.ok).toBe(false);
  });

  it('plantation consomme la graine et refuse sans graine / déjà planté', () => {
    const g = emptyGarden();
    const planted = plantSeed(g, { 'graine-prairie': 1 }, 'prairie', DAY * 10 + 1000);
    expect(planted.ok).toBe(true);
    expect(planted.items['graine-prairie']).toBeUndefined();
    expect(planted.garden.plot).toEqual({ seed: 'prairie', day: 10 });
    expect(plantSeed(planted.garden, { 'graine-prairie': 1 }, 'prairie', DAY * 10 + 2000).reason).toBe('Ta parcelle est déjà plantée.');
    expect(plantSeed(g, {}, 'prairie', DAY * 10).reason).toBe('Tu n’as pas cette graine.');
  });

  it('récolte refusée avant le jour UTC suivant, puis donne la fleur une fois', () => {
    const planted = plantSeed(emptyGarden(), { 'graine-prairie': 1 }, 'prairie', DAY * 10 + 500).garden;
    const early = harvestGarden(planted, {}, DAY * 10 + 999);
    expect(early.ok).toBe(false);
    expect(early.reason).toBe('La fleur pousse encore : reviens demain.');
    const ok = harvestGarden(planted, {}, DAY * 11 + 1);
    expect(ok.ok).toBe(true);
    expect(ok.items['fleur-prairie']).toBe(1);
    expect(ok.garden.herbarium).toContain('prairie');
    expect(ok.garden.plot).toBeNull();
    const again = harvestGarden(ok.garden, ok.items, DAY * 11 + 2);
    expect(again.ok).toBe(false);
    expect(again.reason).toBe('Ta parcelle est vide.');
  });

  it('déblocage consomme le panier exact et refuse si incomplet', () => {
    const g = emptyGarden();
    const missing = unlockSeed(g, { 'croc-de-loup': 4 }, 'bois');
    expect(missing.ok).toBe(false);
    expect(missing.items['croc-de-loup']).toBe(4);
    const ok = unlockSeed(g, { 'croc-de-loup': 7, 'defense-sanglier': 2 }, 'bois');
    expect(ok.ok).toBe(true);
    expect(ok.items['croc-de-loup']).toBe(2);
    expect(ok.items['defense-sanglier']).toBe(2);
    expect(ok.garden.unlocked).toContain('bois');
  });

  it('une graine par région, chacune contre un panier sauf la première', () => {
    expect(GARDEN_SEEDS.map((s) => s.zone).sort()).toEqual(ZONES.map((z) => z.id).sort());
    expect(GARDEN_SEEDS.filter((s) => s.basket.length === 0).map((s) => s.id)).toEqual(['prairie']);
    expect(hasGarden(emptyGarden())).toBe(false);
    expect(hasGarden(plantSeed(emptyGarden(), { 'graine-prairie': 1 }, 'prairie', 0).garden)).toBe(true);
  });

  it('la fiche de Sylvie dit l’état de la parcelle et pourquoi un bouton refuse', () => {
    const view: GardenView = {
      planted: 'Fleur de prairie', ripeIn: '3 h 12',
      seeds: [
        { id: 'prairie', name: 'Graine de prairie', icon: '🌼', price: 25, have: 2, unlocked: true, basket: [] },
        { id: 'bois', name: 'Graine des bois', icon: '🌸', price: 35, have: 0, unlocked: false, basket: [{ name: 'Croc de loup', have: 3, need: 5 }] },
      ],
    };
    const growing = gardenHtml(view, 10);
    expect(growing).toContain('à cueillir dans 3 h 12');
    expect(growing).not.toContain('data-garden="harvest"');
    expect(growing).not.toContain('data-garden="plant"'); // parcelle occupée
    expect(growing).toContain('aria-label="Acheter Graine de prairie pour 25 or. Il te manque 15 or"');
    expect(growing).toContain('aria-label="Échanger un panier contre : Graine des bois. Il te manque 2 × Croc de loup"');
    expect(growing.match(/aria-disabled="true"/g)).toHaveLength(2);

    expect(gardenHtml({ ...view, ripeIn: '' }, 10)).toContain('data-garden="harvest"');
    const empty = gardenHtml({ ...view, planted: '', ripeIn: '' }, 100);
    expect(empty).not.toContain('data-garden="harvest"');
    expect(empty).toContain('data-garden="plant" data-seed="prairie" aria-disabled="false"');
    expect(empty).toContain('aria-label="Acheter Graine de prairie pour 25 or"');
  });
});
