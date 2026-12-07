import { describe, it, expect } from 'vitest';
import {
  makeBoss as nodeMakeBoss, rollHit as nodeRollHit,
  xpReward as nodeXpReward, xpToNext as nodeXpToNext, awardXp as nodeAwardXp,
} from '../server/src/combat';
import {
  makeBoss as cfMakeBoss, rollHit as cfRollHit,
  xpReward as cfXpReward, xpToNext as cfXpToNext, awardXp as cfAwardXp,
} from '../server/cloudflare/src/combat';
import { makeBoss as clientMakeBoss } from '../client/src/combat';

// Le boss ne doit plus devenir increvable : escalade tempérée + plafond, progression
// du joueur à chaque boss vaincu, et mitigation basée sur l'écart de niveau.
// Node et Cloudflare DOIVENT rester identiques (le client ne fait qu'afficher).

describe('équilibrage boss + progression joueur', () => {
  it('Node / Cloudflare identiques (boss, XP, niveaux)', () => {
    for (const tier of [0, 1, 2, 5, 15, 16, 40]) {
      expect(cfMakeBoss(tier)).toEqual(nodeMakeBoss(tier));
    }
    for (const tier of [0, 1, 2, 5, 15]) {
      expect(cfXpReward(tier)).toBe(nodeXpReward(tier));
    }
    for (const level of [0, 1, 2, 10, 42]) {
      expect(cfXpToNext(level)).toBe(nodeXpToNext(level));
    }
    const cases: Array<[number, number, number]> = [[1, 0, 100], [1, 50, 100], [3, 399, 1200], [15, 0, 99999]];
    for (const [level, xp, gain] of cases) {
      expect(cfAwardXp(level, xp, gain)).toEqual(nodeAwardXp(level, xp, gain));
    }
    for (const [level, bossLevel] of [[1, 5], [5, 10], [10, 23]] as const) {
      expect(cfRollHit('basic', level, bossLevel, 0.99)).toEqual(nodeRollHit('basic', level, bossLevel, 0.99));
    }
  });

  it('mêmes stats côté client (affichage)', () => {
    for (const tier of [1, 2, 5, 15, 40]) {
      const s = nodeMakeBoss(tier);
      const c = clientMakeBoss(tier);
      expect(c.tier).toBe(s.tier);
      expect(c.level).toBe(s.level);
      expect(c.maxHp).toBe(s.maxHp);
      expect(c.damage).toBe(s.damage);
    }
  });

  it('escalade tempérée (×1,2) et tier plafonné', () => {
    expect(nodeMakeBoss(2).maxHp / nodeMakeBoss(1).maxHp).toBeCloseTo(1.2, 1);
    expect(nodeMakeBoss(2).maxHp / nodeMakeBoss(1).maxHp).toBeLessThan(1.6); // ancien facteur
    const capped = nodeMakeBoss(15);
    expect(nodeMakeBoss(40)).toEqual(capped);
    expect(nodeMakeBoss(40).maxHp).toBe(capped.maxHp);
  });

  it('mitigation selon l\'écart : progresser annule le malus', () => {
    const aligned = nodeRollHit('basic', 10, 10, 0.99);
    const weaker = nodeRollHit('basic', 10, 1, 0.99);
    expect(aligned.amount).toBe(weaker.amount); // pas d'écart = pas de mitigation
    expect(nodeRollHit('basic', 1, 20, 0.99).amount).toBeLessThan(aligned.amount);
  });

  it('quelques boss vaincus font monter le joueur, sans effondrer ses dégâts', () => {
    let level = 1;
    let xp = 0;
    for (let tier = 1; tier <= 5; tier += 1) {
      const next = nodeAwardXp(level, xp, nodeXpReward(tier));
      level = next.level;
      xp = next.xp;
    }
    expect(level).toBeGreaterThanOrEqual(5); // le niveau suit l'escalade
    const early = nodeRollHit('basic', 1, nodeMakeBoss(1).level, 0.99).amount;
    const late = nodeRollHit('basic', level, nodeMakeBoss(6).level, 0.99).amount;
    expect(late).toBeGreaterThanOrEqual(early - 1); // les dégâts ne fondent plus
  });
});
