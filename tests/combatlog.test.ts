import { describe, it, expect } from 'vitest';
import {
  addEntry, formatEntry, recentEntries, MAX_LOG, HUD_LOG_LINES,
  type CombatLogEntry,
} from '../client/src/combatlog';

const e = (over: Partial<CombatLogEntry> = {}): CombatLogEntry => ({
  at: 1000, attacker: 'Toi', target: 'Boss', amount: 17, crit: false, ability: 'skill', ...over,
});

describe('journal de combat', () => {
  it('addEntry empile dans l\'ordre chronologique', () => {
    let log: CombatLogEntry[] = [];
    log = addEntry(log, e({ amount: 10 }));
    log = addEntry(log, e({ amount: 20 }));
    expect(log.map((x) => x.amount)).toEqual([10, 20]);
  });

  it('addEntry borne la taille et oublie les plus anciennes', () => {
    let log: CombatLogEntry[] = [];
    for (let i = 0; i < MAX_LOG + 15; i++) log = addEntry(log, e({ amount: i }));
    expect(log).toHaveLength(MAX_LOG);
    expect(log[log.length - 1].amount).toBe(MAX_LOG + 14); // la plus récente est gardée
    expect(log[0].amount).toBe(15); // les 15 premières ont été oubliées
  });

  it('addEntry ne modifie pas le tableau d\'origine', () => {
    const base = [e({ amount: 1 })];
    const next = addEntry(base, e({ amount: 2 }));
    expect(base).toHaveLength(1);
    expect(next).toHaveLength(2);
  });

  it('formatEntry : capacité, montant et critique lisibles', () => {
    expect(formatEntry(e())).toBe('Toi → Boss · -17 (compétence)');
    expect(formatEntry(e({ crit: true, amount: 28 }))).toBe('Toi → Boss · -28 (compétence) · CRITIQUE');
    expect(formatEntry(e({ attacker: 'Boss', target: 'Toi', amount: 27, ability: 'boss' }))).toBe('Boss → Toi · -27');
    expect(formatEntry(e({ ability: 'basic', amount: 9 }))).toBe('Toi → Boss · -9 (attaque)');
  });

  it('formatEntry arrondit les montants', () => {
    expect(formatEntry(e({ amount: 16.6 }))).toContain('-17');
  });

  it('recentEntries : plus récente d\'abord, limitée', () => {
    let log: CombatLogEntry[] = [];
    for (let i = 0; i < 10; i++) log = addEntry(log, e({ amount: i }));
    const recent = recentEntries(log, 3);
    expect(recent.map((x) => x.amount)).toEqual([9, 8, 7]);
    expect(recentEntries(log, 999)).toHaveLength(10);
    expect(recentEntries([], 5)).toEqual([]);
  });

  it('constantes cohérentes', () => {
    expect(MAX_LOG).toBeGreaterThan(HUD_LOG_LINES);
    expect(HUD_LOG_LINES).toBeGreaterThan(0);
  });
});
