import { describe, it, expect } from 'vitest';
import {
  canStartStrike as nodeCanStart, hitsAtImpact as nodeHits, makeBoss,
  BOSS_WINDUP_MS as NODE_WINDUP, BOSS_STRIKE_COOLDOWN_MS as NODE_CD,
  type BossStrike,
} from '../server/src/combat';
import {
  canStartStrike as cfCanStart, hitsAtImpact as cfHits,
  BOSS_WINDUP_MS as CF_WINDUP, BOSS_STRIKE_COOLDOWN_MS as CF_CD,
} from '../server/cloudflare/src/combat';
import { BOSS_TELEGRAPH_MS } from '../client/src/combat';

// L'attaque du boss est TÉLÉGRAPHIÉE : annoncée, puis résolue à l'impact.
// On doit pouvoir l'éviter au timing (esquive = i-frames) ou en sortant de la zone.

const strike = (over: Partial<BossStrike> = {}): BossStrike => ({
  at: 10_000, x: 0, z: 0, radius: 3.9, damage: 12, ...over,
});

const target = (over: Partial<{ x: number; z: number; iframesUntil: number; hp: number }> = {}) => ({
  x: 0, z: 0, iframesUntil: 0, hp: 100, ...over,
});

describe('télégraphe du boss', () => {
  it('constantes identiques client / Node / Cloudflare', () => {
    expect(NODE_WINDUP).toBe(CF_WINDUP);
    expect(NODE_WINDUP).toBe(BOSS_TELEGRAPH_MS); // le client anime la même durée
    expect(NODE_CD).toBe(CF_CD);
    expect(NODE_WINDUP).toBeGreaterThan(300); // laisse vraiment le temps de réagir
    expect(NODE_CD).toBeGreaterThan(NODE_WINDUP); // récupération après l'impact
  });

  it('le cooldown empêche d\'enchaîner deux coups', () => {
    expect(nodeCanStart(1000, 0)).toBe(false);
    expect(nodeCanStart(NODE_CD - 1, 0)).toBe(false);
    expect(nodeCanStart(NODE_CD, 0)).toBe(true);
    expect(cfCanStart(1000, 0)).toBe(nodeCanStart(1000, 0));
  });

  it('à l\'impact : dans la zone et sans esquive -> touché', () => {
    expect(nodeHits(target(), strike(), 10_000)).toBe(true);
    expect(nodeHits(target({ x: 3.5 }), strike(), 10_000)).toBe(true); // presque au bord
    expect(cfHits(target({ x: 3.5 }), strike(), 10_000)).toBe(true);
  });

  it('sortir de la zone évite le coup', () => {
    expect(nodeHits(target({ x: 4.5 }), strike(), 10_000)).toBe(false);
    expect(cfHits(target({ x: 4.5 }), strike(), 10_000)).toBe(false);
  });

  it('esquiver (i-frames) au moment de l\'impact évite le coup', () => {
    expect(nodeHits(target({ iframesUntil: 10_001 }), strike(), 10_000)).toBe(false);
    expect(cfHits(target({ iframesUntil: 10_001 }), strike(), 10_000)).toBe(false);
    // i-frames terminées avant l'impact -> le coup passe
    expect(nodeHits(target({ iframesUntil: 9_999 }), strike(), 10_000)).toBe(true);
  });

  it('un joueur déjà à terre ne prend rien de plus', () => {
    expect(nodeHits(target({ hp: 0 }), strike(), 10_000)).toBe(false);
    expect(cfHits(target({ hp: 0 }), strike(), 10_000)).toBe(false);
  });

  it('la zone est FIGÉE à l\'annonce (centrée sur la cible) : fuir droit ne suffit plus, il faut esquiver ou s\'écarter franchement', () => {
    // Zone figée sur la position du joueur au moment du télégraphe.
    const s = strike({ x: 0, z: 0, radius: 4.1 });
    const inside = target({ x: 0 }); // au centre au moment de l'annonce
    // En 650 ms à 6 u/s on parcourt 3.9 : encore dans le rayon (4.1) -> le kite pur ne suffit pas.
    const ranStraight = target({ x: 6 * 0.65 });
    // Esquiver au bon timing (i-frames couvrant l'impact) reste la parade fiable.
    const dodged = target({ x: 0, iframesUntil: 10_001 });
    // Sortir franchement avant l'impact (déjà loin au télégraphe) évite le coup.
    const alreadyFar = target({ x: 5 });
    expect(nodeHits(inside, s, 10_000)).toBe(true);
    expect(nodeHits(ranStraight, s, 10_000)).toBe(true);
    expect(nodeHits(dodged, s, 10_000)).toBe(false);
    expect(nodeHits(alreadyFar, s, 10_000)).toBe(false);
  });

  it('un boss neuf n\'a aucun coup en préparation', () => {
    expect(makeBoss(1, 50).strike).toBeNull();
  });
});
