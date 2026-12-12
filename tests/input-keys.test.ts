import { describe, it, expect } from 'vitest';
import { DEFAULT_KEYMAP, keyLabel } from '../client/src/input';

describe('libellés de touches', () => {
  it('traduit et dédoublonne les touches par défaut', () => {
    expect(keyLabel(DEFAULT_KEYMAP.action)).toBe('Espace / Entrée');
    expect(keyLabel(DEFAULT_KEYMAP.forward)).toBe('Z / ↑');
    expect(keyLabel(DEFAULT_KEYMAP.skill)).toBe('E');
  });

  it('garde lisible une touche réassignée (lettre, espace, code physique)', () => {
    expect(keyLabel(['a'])).toBe('A');
    expect(keyLabel([' '])).toBe('Espace');
    expect(keyLabel(['ShiftLeft'])).toBe('Maj gauche');
    expect(keyLabel(['F2'])).toBe('F2'); // code sans traduction : affiché tel quel
    expect(keyLabel([])).toBe('');
  });
});
