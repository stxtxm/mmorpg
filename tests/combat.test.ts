import { describe, it, expect } from 'vitest';
import {
  ABILITIES, inRange, canUse, damageFor, applyDamage, isInvulnerable,
  makeBoss, damageBoss, escalateBoss, bossDefeated, contributionLeaderboard, BOSS_MARKER, type Combatant,
} from '../client/src/combat';

const c = (over: Partial<Combatant> = {}): Combatant => ({ id: 'a', x: 0, z: 0, hp: 100, maxHp: 100, level: 1, ...over });

describe('combat rules', () => {
  it('abilities : peu de compétences, portée, cooldown', () => {
    expect(Object.keys(ABILITIES)).toEqual(['basic', 'skill', 'dodge']);
    expect(ABILITIES.basic.range).toBeGreaterThan(0);
    expect(canUse(c({ cooldowns: { basic: 1000 } }), 'basic', 500)).toBe(false);
    expect(canUse(c({ cooldowns: { basic: 1000 } }), 'basic', 1500)).toBe(true);
  });
  it('inRange', () => { expect(inRange(0, 0, 2, 0, 2.8)).toBe(true); expect(inRange(0, 0, 5, 0, 2.8)).toBe(false); });
  it('damageFor : scaling doux', () => {
    expect(damageFor(ABILITIES.basic, 1)).toBe(10);
    expect(damageFor(ABILITIES.basic, 10)).toBeGreaterThan(10);
  });
  it('applyDamage : pas d\'one-shot, mitigation, i-frames, died', () => {
    const r = applyDamage(c({ hp: 100 }), 25, 0); expect(r.dealt).toBe(25); expect(r.target.hp).toBe(75); expect(r.died).toBe(false);
    expect(applyDamage(c({ hp: 5 }), 9999, 0).target.hp).toBe(0); // clamp, pas négatif
    expect(applyDamage(c({ hp: 5 }), 9999, 0).dealt).toBeGreaterThan(0);
    expect(applyDamage(c({ hp: 100, iframesUntil: 1000 }), 50, 500).dealt).toBe(0); // i-frames
    expect(applyDamage(c({ hp: 5 }), 9999, 0).died).toBe(true);
    expect(isInvulnerable(c({ iframesUntil: 100 }), 50)).toBe(true);
  });
});

describe('BOSS co-op + escalade', () => {
  it('un seul boss, clairement repérable, niveau moyen', () => {
    const b = makeBoss(1, 50);
    expect(b.marker).toBe(BOSS_MARKER); expect(b.name).toMatch(/Boss/); expect(b.hp).toBe(b.maxHp);
    expect(b.level).toBe(5); expect(b.tier).toBe(1); expect(Math.hypot(b.x, b.z)).toBeCloseTo(50 * 0.45, 3); // spawn connu
  });
  it('tous les joueurs connectés peuvent attaquer ; HP partagé + contribution', () => {
    let b = makeBoss(1, 50);
    b = damageBoss(b, 100, 'p1'); b = damageBoss(b, 100, 'p2'); b = damageBoss(b, 50, 'p1');
    expect(b.hp).toBe(b.maxHp - 250);
    const lb = contributionLeaderboard(b);
    expect(lb[0]).toEqual({ id: 'p1', damage: 150 }); expect(lb[1]).toEqual({ id: 'p2', damage: 100 });
  });
  it('vaincu → monstre PLUS FORT apparaît', () => {
    let b = makeBoss(1, 50); b = damageBoss(b, b.maxHp, 'p1');
    expect(bossDefeated(b)).toBe(true);
    const next = escalateBoss(b, 50);
    expect(next.tier).toBe(2); expect(next.maxHp).toBeGreaterThan(b.maxHp);
    expect(next.damage).toBeGreaterThan(b.damage); expect(next.level).toBeGreaterThan(b.level);
    expect(bossDefeated(next)).toBe(false);
  });
});
