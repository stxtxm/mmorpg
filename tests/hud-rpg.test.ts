import { describe, it, expect } from 'vitest';
import { forgeSlot, gearBonus, homeSheetEntries, pickPotion, spreadTags, untilReset } from '../client/src/hud';
import { GEAR, ITEMS, POTIONS, SELL, canBuildHome, homeCatalog, upgradeGear } from '../server/src/gameplay';

const name = (id: string): string => ITEMS[id]?.name ?? id;

describe('forge : état d\'une amélioration', () => {
  it('palier 1 possible : coût en possédés / requis', () => {
    const f = forgeSlot('weapon', GEAR.weapon, 0, 3, 300, { 'defense-sanglier': 9 }, name);
    expect(f.why).toBe('');
    expect(f.current).toBeNull();
    expect(f.next?.name).toBe('Épieu à défenses');
    expect(f.cost).toEqual([
      { label: 'Niveau', have: 3, need: 2 },
      { label: 'Or', have: 300, need: 40 },
      { label: 'Défense de sanglier', have: 9, need: 6 },
    ]);
  });

  it('raison du refus : la première que le serveur opposerait (niveau, or, puis chaque matériau)', () => {
    expect(forgeSlot('weapon', GEAR.weapon, 1, 4, 0, {}, name).why).toBe('Niveau 5 requis');
    expect(forgeSlot('weapon', GEAR.weapon, 1, 5, 200, {}, name).why).toBe('Il te manque 20 or');
    expect(forgeSlot('armor', GEAR.armor, 0, 2, 40, { 'defense-sanglier': 3 }, name).why).toBe('Il te manque 3 × Défense de sanglier');
    expect(forgeSlot('weapon', GEAR.weapon, 2, 8, 600, { 'essence-de-brume': 15, 'griffe-d-ours': 2 }, name).why)
      .toBe(`Il te manque 6 × ${name('griffe-d-ours')}`);
  });

  it('dernier palier : sans coût ni bouton', () => {
    const f = forgeSlot('armor', GEAR.armor, GEAR.armor.length, 16, 0, {}, name);
    expect(f.next).toBeNull();
    expect(f.cost).toEqual([]);
    expect(f.current?.name).toBe(GEAR.armor.at(-1)!.name);
  });

  it('« possible » exactement quand le serveur accepte (upgradeGear)', () => {
    for (const slot of ['weapon', 'armor'] as const) for (let tier = 0; tier <= GEAR[slot].length; tier++) {
      for (const level of [1, 5, 8, 16]) for (const gold of [0, 600, 5000]) for (const n of [0, 15, 40]) {
        const items = Object.fromEntries(Object.keys(SELL).map((id) => [id, n]));
        const ui = forgeSlot(slot, GEAR[slot], tier, level, gold, items, name);
        expect(ui.why === '' && ui.next !== null).toBe(upgradeGear(slot, { weapon: tier, armor: tier }, level, gold, items).ok);
      }
    }
  });

  it('bonus lisible : part de dégâts pour l\'arme, PV pour l\'armure', () => {
    expect(gearBonus('weapon', GEAR.weapon[0].bonus)).toBe('+10 % de dégâts');
    expect(gearBonus('armor', GEAR.armor[0].bonus)).toBe('+20 PV');
  });
});

describe('contrats du jour : délai avant les suivants', () => {
  it('heures et minutes, la minute entamée comptée', () => {
    expect(untilReset((5 * 60 + 12) * 60_000)).toBe('5 h 12');
    expect(untilReset((5 * 60 + 11) * 60_000 + 1)).toBe('5 h 12');
    expect(untilReset(65 * 60_000)).toBe('1 h 05');
    expect(untilReset(59 * 60_000 + 1)).toBe('1 h 00');
  });

  it('moins d\'une heure : en minutes, jamais « 0 »', () => {
    expect(untilReset(12 * 60_000)).toBe('12 min');
    expect(untilReset(30_000)).toBe('1 min');
    expect(untilReset(-5_000)).toBe('1 min'); // minuit passé, nouvelle offre pas encore reçue
  });
});

describe('potion rapide : laquelle boire', () => {
  const both = { 'potion-soin': 2, 'potion-majeure': 1 };

  it('le soin le plus proche des PV manquants, le plus petit à égalité', () => {
    expect(pickPotion(both, POTIONS, 30)).toBe('potion-soin');
    expect(pickPotion(both, POTIONS, 100)).toBe('potion-majeure');
    expect(pickPotion(both, POTIONS, 80)).toBe('potion-soin'); // 40 de chaque côté
  });

  it('seulement parmi celles du sac', () => {
    expect(pickPotion({ 'potion-majeure': 1 }, POTIONS, 10)).toBe('potion-majeure');
    expect(pickPotion({ 'potion-soin': 0, 'defense-sanglier': 5 }, POTIONS, 50)).toBeNull();
  });
});

describe('foyer : feuille et serveur d’accord sur l’état des boutons', () => {
  it('même raison de refus que canBuildHome, et possible exactement quand le serveur accepte', () => {
    const cat = homeCatalog();
    const itemName = name;
    const allIds = [...cat.rooms, ...cat.furniture].map((x) => x.id);
    const homes = [
      { rooms: [], furniture: [] },
      { rooms: ['halte'], furniture: ['lit-de-paille'] },
      { rooms: ['halte', 'atelier'], furniture: [] },
    ];
    for (const home of homes) {
      for (const level of [1, 2, 6, 10, 14, 16]) for (const gold of [0, 50, 300, 5000]) for (const n of [0, 2, 5, 40]) {
        const items = Object.fromEntries([...new Set(cat.furniture.flatMap((f) => f.mats.map((m) => m.id)))].map((id) => [id, n]));
        const view = homeSheetEntries(cat, home, level, gold, items, n * 2, itemName);
        const entries = new Map([...view.rooms, ...view.furniture].map((e) => [e.id, e]));
        for (const id of allIds) {
          const e = entries.get(id)!;
          const server = canBuildHome(id, { level, gold, items, home, collection: n * 2 });
          if (e.owned) expect(server.ok).toBe(false);
          else {
            expect(e.why === '', `${id} niveau ${level} or ${gold}`).toBe(server.ok);
            if (!server.ok) expect(e.why).toBe(server.reason);
          }
        }
      }
    }
  });

  it('libellés attendus : niveau, matériaux, déjà construit', () => {
    const cat = homeCatalog();
    const view = homeSheetEntries(cat, { rooms: ['halte'], furniture: [] }, 1, 0, {}, 0, name);
    expect(view.rooms.find((r) => r.id === 'halte')!.owned).toBe(true);
    expect(view.rooms.find((r) => r.id === 'atelier')!.why).toBe('Niveau 6 requis.');
    expect(view.furniture.find((f) => f.id === 'lit-de-paille')!.why).toBe('Niveau 2 requis.');
    const rich = homeSheetEntries(cat, { rooms: ['halte'], furniture: [] }, 16, 5000, {}, 40, name);
    expect(rich.furniture.find((f) => f.id === 'etabli-de-fortune')!.why).toBe('Construis d’abord : Atelier d’artisan.');
    expect(rich.furniture.find((f) => f.id === 'lit-de-paille')!.why).toBe(`Il te manque 4 × ${name('defense-sanglier')}.`);
  });
});

describe('étiquettes d\'habitants : la plus proche reste lisible', () => {
  type Tag = Parameters<typeof spreadTags>[0][number];
  const tag = (x: number, y: number, w = 130): Tag => ({ x, y, w, h: 28, dy: 0 });
  const clash = (a: Tag, b: Tag): boolean => a.dy !== null && b.dy !== null && Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y + a.dy - b.y - b.dy) < a.h;

  it('au centre du village, le maire garde sa place et ses deux voisines passent au-dessus', () => {
    const [mayor, crier, smith] = [tag(422, 124, 110), tag(343, 121), tag(493, 121, 140)];
    spreadTags([mayor, crier, smith]);
    expect([mayor.dy, crier.dy, smith.dy]).toEqual([0, -25, -25]);
  });

  it('jamais deux étiquettes l\'une sur l\'autre, la première toujours à sa place', () => {
    for (let n = 0; n < 300; n++) {
      const tags = Array.from({ length: 9 }, (_, i) => tag((n * 37 + i * i * 61) % 400, (n * 13 + i * 29) % 120));
      spreadTags(tags);
      expect(tags[0].dy).toBe(0);
      expect(tags.some((a, i) => tags.slice(0, i).some((b) => clash(a, b)))).toBe(false);
    }
  });
});
