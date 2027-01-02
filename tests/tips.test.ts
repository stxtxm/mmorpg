import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYMAP } from '../client/src/input';
import { advise, TIPS, type Steps } from '../client/src/tips';

const at = (s: Partial<Steps> = {}): Steps => ({ walked: 0, questing: false, prey: false, hits: 0, hurt: false, shown: 0, ...s });

describe('conseils des premiers pas', () => {
  it('un à la fois, quand il sert ; suivi, il ne revient jamais', () => {
    const seen = new Set<string>();
    let tip = advise(undefined, seen, at());
    const next = (s: Partial<Steps>): string | undefined => (tip = advise(tip, seen, at(s)))?.id;
    expect(tip?.id).toBe('marcher');
    expect(next({ walked: 4 })).toBe('marcher');
    expect(next({ walked: 9 })).toBeUndefined();
    expect(next({ walked: 9, questing: true })).toBe('suivre');
    // Le conseil affiché va à son terme avant le suivant, même si une bête passe.
    expect(next({ questing: true, prey: true, shown: 3 })).toBe('suivre');
    expect(next({ questing: true, prey: true, shown: 10 })).toBe('frapper');
    expect(next({ questing: true, prey: true, hits: 3 })).toBeUndefined();
    expect(next({ questing: true, hurt: true })).toBe('souffler');
    expect(next({ questing: true })).toBeUndefined();
    expect(seen.size).toBe(TIPS.length);
    expect(next({ prey: true, hurt: true })).toBeUndefined();
  });

  it('fermé par le joueur, un conseil laisse la place au suivant', () => {
    const seen = new Set<string>();
    const tip = advise(undefined, seen, at());
    seen.add(tip!.id);
    expect(advise(tip, seen, at({ prey: true }))?.id).toBe('frapper');
  });

  it('chaque touche citée existe, et le texte tactile n’en cite aucune', () => {
    for (const t of TIPS) {
      for (const [, key] of t.keys.matchAll(/\{(\w+)\}/g)) expect(DEFAULT_KEYMAP, `${t.id} : ${key}`).toHaveProperty(key);
      expect(t.touch, t.id).not.toMatch(/[{}]/);
    }
  });
});
