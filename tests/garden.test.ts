import { describe, expect, it } from 'vitest';
import { Hud, type GardenNpcView } from '../client/src/hud';
import { buyGardenSeed, emptyGarden, harvestGarden, hasGarden, plantSeed, sanitizeGarden, unlockSeed, GARDEN_SEEDS } from '../server/src/gameplay.js';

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
    expect(plantSeed(planted.garden, { 'graine-prairie': 1 }, 'prairie', DAY * 10 + 2000).reason).toBe("Déjà planté aujourd'hui");
    expect(plantSeed(g, {}, 'prairie', DAY * 10).reason).toBe('Pas de graine');
  });

  it('récolte refusée avant le jour UTC suivant, puis donne la fleur une fois', () => {
    const planted = plantSeed(emptyGarden(), { 'graine-prairie': 1 }, 'prairie', DAY * 10 + 500).garden;
    const early = harvestGarden(planted, {}, DAY * 10 + 999);
    expect(early.ok).toBe(false);
    expect(early.reason).toContain('minuit UTC');
    const ok = harvestGarden(planted, {}, DAY * 11 + 1);
    expect(ok.ok).toBe(true);
    expect(ok.items['fleur-prairie']).toBe(1);
    expect(ok.garden.herbarium).toContain('prairie');
    expect(ok.garden.plot).toBeNull();
    const again = harvestGarden(ok.garden, ok.items, DAY * 11 + 2);
    expect(again.ok).toBe(false);
    expect(again.reason).toBe("Récolte déjà faite aujourd'hui");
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

  it('les 6 graines sont définies avec paniers de zone', () => {
    expect(GARDEN_SEEDS).toHaveLength(6);
    expect(GARDEN_SEEDS[0].id).toBe('prairie');
    expect(GARDEN_SEEDS.filter((s) => s.basket.length > 0)).toHaveLength(5);
    expect(hasGarden(emptyGarden())).toBe(false);
    expect(hasGarden(plantSeed(emptyGarden(), { 'graine-prairie': 1 }, 'prairie', 0).garden)).toBe(true);
  });

  it('la fiche Sylvie annonce le statut par écrit et des boutons accessibles', () => {
    const view: GardenNpcView = {
      plot: 'Prairie · pousse encore', ready: false, herbarium: 2, resetIn: '3 h 12',
      seeds: GARDEN_SEEDS.map((s) => ({
        id: s.id, name: s.name, seed: s.seed, icon: s.icon, price: s.price,
        unlocked: s.id === 'prairie', planted: s.id === 'prairie', ready: false, have: 1,
        canBuy: false, canPlant: false, canUnlock: true,
        basket: s.basket.map((b) => ({ name: b.id, have: 0, need: b.count })),
      })),
    };
    const html = (Hud.prototype as unknown as { gardenHtml(g: GardenNpcView): string }).gardenHtml(view);
    expect(html).toContain('Herbier 2/6');
    expect(html).toContain('pousse encore');
    expect(html).toContain('prochain minuit UTC dans 3 h 12');
    expect(html).toContain('data-harvest aria-disabled="true"');
    const vide = (Hud.prototype as unknown as { gardenHtml(g: GardenNpcView): string }).gardenHtml({ ...view, plot: 'vide', seeds: view.seeds.map((x) => ({ ...x, planted: false })) });
    expect(vide).not.toContain('data-harvest');
    expect(html).toContain('aria-label="Débloquer Bois avec le panier"');
    expect(html).not.toContain('data-plant="prairie" aria-disabled="false"');
  });
});
