import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberLevel } from '../client/src/launch';

// Emplacements de personnage : le jeton d'un emplacement est la seule clé de sa progression, rien ne doit l'abîmer.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
afterAll(() => vi.unstubAllGlobals());

describe('emplacements de personnage', () => {
  const slots = [{ name: 'Ysé', token: 'jeton-un', design: { race: 'elf' } }, null, { name: 'Bran', token: 'jeton-deux', design: { race: 'dwarf' } }, null];
  beforeEach(() => store.set('mmorpg.slots', JSON.stringify(slots)));
  const saved = (): Array<{ name: string; token: string; level?: number; design: { race: string } } | null> => JSON.parse(store.get('mmorpg.slots')!);

  it('note le niveau du bon personnage, sans toucher aux jetons ni aux autres', () => {
    rememberLevel('jeton-deux', 7);
    expect(saved().map((s) => s && [s.name, s.token, s.level, s.design.race])).toEqual([['Ysé', 'jeton-un', undefined, 'elf'], null, ['Bran', 'jeton-deux', 7, 'dwarf'], null]);
  });

  it('un jeton inconnu ou un stockage illisible n’écrit rien', () => {
    rememberLevel('jeton-trois', 7);
    expect(saved()).toEqual(slots);
    store.set('mmorpg.slots', '{abîmé');
    rememberLevel('jeton-un', 7);
    expect(store.get('mmorpg.slots')).toBe('{abîmé');
  });
});
