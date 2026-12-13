import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { backClose, backOpen, backPop } from '../client/src/input';

// Historique simulé : `back()` déclenche l'écouteur popstate, comme le navigateur.
let entries = 0;
const gesture = (): void => { entries -= 1; backPop(); }; // geste retour de l'utilisateur
beforeEach(() => {
  entries = 0;
  vi.useFakeTimers();
  vi.stubGlobal('history', { pushState: () => { entries += 1; }, back: () => { entries -= 1; backPop(); } });
});
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });

describe('geste retour', () => {
  it('le retour système ferme la dernière surcouche ouverte, une seule fois', () => {
    const menu = vi.fn(() => backClose(menu)); // une fermeture rend toujours sa propre entrée
    backOpen(menu);
    expect(entries).toBe(1);
    gesture();
    vi.runAllTimers();
    expect(menu).toHaveBeenCalledTimes(1);
    expect(entries).toBe(0); // pas de second retour : on ne quitte pas le jeu
  });

  it('fermer par ✕ rend l\'entrée sans refermer autre chose', () => {
    const sheet = vi.fn();
    const chat = vi.fn();
    backOpen(sheet);
    backOpen(chat);
    backClose(chat); // ✕ du chat
    vi.runAllTimers();
    expect(entries).toBe(1);
    expect(sheet).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
    gesture(); // la feuille restante
    expect(sheet).toHaveBeenCalledTimes(1);
  });

  it('fermer une feuille pour en ouvrir une autre garde une entrée, sans aller-retour d\'historique', () => {
    const npc = vi.fn();
    const journal = vi.fn();
    backOpen(npc);
    backClose(npc);
    backOpen(journal); // même tâche : l'entrée libérée est reprise
    vi.runAllTimers();
    expect(entries).toBe(1);
    gesture();
    expect(journal).toHaveBeenCalledTimes(1);
    expect(npc).not.toHaveBeenCalled();
  });
});
