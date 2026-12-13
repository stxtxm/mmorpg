import { describe, it, expect } from 'vitest';
import { DEFAULT_KEYMAP, keyGoesToControl, keyLabel } from '../client/src/input';

describe('libellés de touches', () => {
  it('traduit et dédoublonne les touches par défaut', () => {
    expect(keyLabel(DEFAULT_KEYMAP.action)).toBe('Espace / Entrée');
    expect(keyLabel(DEFAULT_KEYMAP.forward)).toBe('Z / ↑');
    expect(keyLabel(DEFAULT_KEYMAP.skill)).toBe('E');
  });

  it('aucune touche par défaut partagée entre deux actions (potion comprise)', () => {
    const owner = new Map<string, string>();
    for (const [action, keys] of Object.entries(DEFAULT_KEYMAP)) {
      for (const k of new Set(keys.map((x) => x.toLowerCase()))) {
        expect(owner.get(k), `« ${k} » : ${owner.get(k)} et ${action}`).toBeUndefined();
        owner.set(k, action);
      }
    }
    expect(owner.get('r')).toBe('potion');
  });

  it('garde lisible une touche réassignée (lettre, espace, code physique)', () => {
    expect(keyLabel(['a'])).toBe('A');
    expect(keyLabel([' '])).toBe('Espace');
    expect(keyLabel(['ShiftLeft'])).toBe('Maj gauche');
    expect(keyLabel(['F2'])).toBe('F2'); // code sans traduction : affiché tel quel
    expect(keyLabel([])).toBe('');
  });
});

describe('Espace et Entrée : au contrôle qui a le focus, ou au jeu', () => {
  it('un champ de saisie garde toujours la touche', () => {
    expect(keyGoesToControl(' ', 'INPUT', false)).toBe(true);
    expect(keyGoesToControl('Enter', 'TEXTAREA', false)).toBe(true);
  });

  it('un bouton la garde en navigation au clavier, pas après un simple clic de souris', () => {
    expect(keyGoesToControl(' ', 'BUTTON', true)).toBe(true);
    expect(keyGoesToControl('Enter', 'BUTTON', true)).toBe(true);
    expect(keyGoesToControl(' ', 'BUTTON', false)).toBe(false); // Espace reste l'attaque
  });

  it('les autres touches et les autres éléments restent au jeu', () => {
    expect(keyGoesToControl('e', 'BUTTON', true)).toBe(false);
    expect(keyGoesToControl(' ', 'BODY', true)).toBe(false);
    expect(keyGoesToControl(' ', 'CANVAS', true)).toBe(false);
  });
});
