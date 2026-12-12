import { describe, it, expect, beforeEach, vi } from 'vitest';
import { backClose, backOpen, backPop } from '../client/src/input';

// Historique simulé : `back()` déclenche l'écouteur popstate, comme le navigateur (ici sans délai).
let entries = 0;
beforeEach(() => {
  entries = 0;
  vi.stubGlobal('history', { pushState: () => { entries += 1; }, back: () => { entries -= 1; backPop(); } });
});

describe('geste retour', () => {
  it('le retour système ferme la dernière surcouche ouverte, une seule fois', () => {
    const menu = vi.fn(() => backClose(menu)); // une fermeture retire toujours sa propre entrée
    backOpen(menu);
    expect(entries).toBe(1);
    entries -= 1; backPop(); // geste retour de l'utilisateur
    expect(menu).toHaveBeenCalledTimes(1);
    expect(entries).toBe(0); // pas de second retour : on ne quitte pas le jeu
  });

  it('fermer par ✕ retire l\'entrée sans refermer autre chose', () => {
    const sheet = vi.fn();
    const chat = vi.fn();
    backOpen(sheet);
    backOpen(chat);
    backClose(chat); // ✕ du chat
    expect(entries).toBe(1);
    expect(sheet).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
    entries -= 1; backPop(); // geste retour : la feuille restante
    expect(sheet).toHaveBeenCalledTimes(1);
  });
});
