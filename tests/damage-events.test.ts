import { describe, it, expect } from 'vitest';
import { rollHit as nodeRollHit, CRIT_CHANCE as NC, CRIT_MULT as NM } from '../server/src/combat';
import { rollHit as cfRollHit, CRIT_CHANCE as FC, CRIT_MULT as FM } from '../server/cloudflare/src/combat';

// Les dégâts (et les critiques) sont décidés SERVEUR. Le client ne fait que les afficher :
// il faut donc que les deux implémentations serveur (Node et Cloudflare) soient identiques.

const cases: Array<{ ability: 'basic' | 'skill' | 'dodge'; lvl: number; bossLvl: number; roll: number }> = [
  { ability: 'basic', lvl: 1, bossLvl: 5, roll: 0.9 },
  { ability: 'basic', lvl: 1, bossLvl: 5, roll: 0 },
  { ability: 'skill', lvl: 3, bossLvl: 8, roll: 0.5 },
  { ability: 'skill', lvl: 10, bossLvl: 2, roll: 0.149 },
  { ability: 'basic', lvl: 1, bossLvl: 20, roll: 0.15 },
];

describe('dégâts serveur : calcul pur + critique', () => {
  it('constantes de critique identiques Node / Cloudflare', () => {
    expect(NC).toBe(FC);
    expect(NM).toBe(FM);
    expect(NC).toBeGreaterThan(0);
    expect(NC).toBeLessThan(0.5); // pas de critique à chaque coup
  });

  it.each(cases)('rollHit identique Node / Cloudflare %#', (c) => {
    const a = nodeRollHit(c.ability, c.lvl, c.bossLvl, c.roll);
    const b = cfRollHit(c.ability, c.lvl, c.bossLvl, c.roll);
    expect(a).toEqual(b);
  });

  it('un coup critique fait strictement plus mal qu\'un coup normal', () => {
    const normal = nodeRollHit('basic', 1, 5, 0.99);
    const crit = nodeRollHit('basic', 1, 5, 0);
    expect(normal.crit).toBe(false);
    expect(crit.crit).toBe(true);
    expect(crit.amount).toBeGreaterThan(normal.amount);
  });

  it('jamais moins de 1 dégât, jamais de valeurs absurdes', () => {
    const hit = nodeRollHit('dodge', 1, 1, 0.5); // capacité sans dégâts
    expect(hit.amount).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(hit.amount)).toBe(true);
  });

  it('le niveau du boss mitige les dégâts', () => {
    const faible = nodeRollHit('basic', 1, 1, 0.99);
    const fort = nodeRollHit('basic', 1, 20, 0.99);
    expect(fort.amount).toBeLessThan(faible.amount);
  });
});
