import { describe, it, expect } from 'vitest';
import {
  BOTS_SIM_MS,
  BOTS_TICK_HZ,
  DAILY_PING_HOUR_UTC,
  HUMAN_TICK_HZ,
  isDailyPingTime,
  isWorldLive,
  movementSubSteps,
  botDecisionEverySubSteps,
  STUCK_TELEPORT_MS,
  nextAlarmDelayMs,
  nextStuckMs,
} from '../server/cloudflare/src/lifecycle';

// Cycle de vie du Durable Object : les bots jouent en continu à 0,5 Hz sans
// humain — 43 200 alarmes + écritures `setAlarm` par jour, sous les
// 100 000/jour du plan gratuit. À 2 Hz en continu, on serait à 172 800/jour :
// dépassement garanti (c'est pour cela que l'ancien régime fenêtré existait).

describe('cycle de vie Durable Object', () => {
  it('aucun humain : alarme continue à 0,5 Hz, monde toujours vivant', () => {
    const state = { humanSockets: 0, botsUntil: 0, now: 1_000 };
    expect(nextAlarmDelayMs(state)).toBe(1000 / BOTS_TICK_HZ);
    expect(nextAlarmDelayMs(state)).toBe(2000);
    expect(isWorldLive(state)).toBe(true);
    // Même hors hypothétique fenêtre cron.
    expect(nextAlarmDelayMs({ humanSockets: 0, botsUntil: 1_000, now: 999_999 })).toBe(2000);
    expect(isWorldLive({ humanSockets: 0, botsUntil: 0, now: 999_999 })).toBe(true);
  });

  it('un humain connecté : tick de jeu 20 Hz', () => {
    const state = { humanSockets: 1, botsUntil: 0, now: 1_000 };
    expect(nextAlarmDelayMs(state)).toBe(1000 / HUMAN_TICK_HZ);
    expect(nextAlarmDelayMs(state)).toBe(50);
    expect(isWorldLive(state)).toBe(true);
  });

  it('budget quotidien : la cadence bots continue reste sous le quota gratuit avec marge', () => {
    const alarmsPerDay = 86_400 * BOTS_TICK_HZ;
    expect(alarmsPerDay).toBe(43_200);
    // Quota gratuit : 100 000 requêtes (et écritures) par jour. On garde plus
    // de la moitié de marge pour les joueurs réels et les autres requêtes DO.
    expect(alarmsPerDay).toBeLessThan(60_000);
    expect(BOTS_TICK_HZ).toBeLessThanOrEqual(0.5);
  });

  it('l\'ancienne fenêtre cron reste exposée pour le handler scheduled', () => {
    expect(BOTS_SIM_MS).toBe(180_000);
  });

  it('sous-pas de mouvement : dt=2 s découpé en pas de 0,05 s (anti-figeage aux zones verrouillées)', () => {
    expect(movementSubSteps(0.05)).toBe(1); // tick humain : inchangé
    expect(movementSubSteps(0.5)).toBe(10);
    expect(movementSubSteps(2)).toBe(40);
    expect(movementSubSteps(0)).toBe(1);
    expect(movementSubSteps(Number.NaN)).toBe(1);
    // Chaque sous-pas fait au plus 0,05 s de déplacement à SPEED=6 : 0,3 unité.
    for (const dt of [0.05, 0.5, 2]) {
      expect(dt / movementSubSteps(dt)).toBeLessThanOrEqual(0.05 + 1e-9);
    }
  });

  it('cadence de décision des bots : toutes les 0,5 s de simulation dans l\'alarme', () => {
    // Sous-pas de 0,05 s (dt=2 découpé en 40) : décision tous les 10 sous-pas = 0,5 s.
    expect(botDecisionEverySubSteps(0.05)).toBe(10);
    expect(0.05 * botDecisionEverySubSteps(0.05)).toBeCloseTo(0.5);
    // Pas de 3 u entre décisions à SPEED=6 : moins que le diamètre d'attaque
    // mob (5 u) et boss (6,4 u) — traverser la cible ne peut plus la rater toujours.
    expect(6 * 0.05 * botDecisionEverySubSteps(0.05)).toBeCloseTo(3);
    expect(botDecisionEverySubSteps(0.5)).toBe(1);
    expect(botDecisionEverySubSteps(0)).toBe(1);
    expect(botDecisionEverySubSteps(Number.NaN)).toBe(1);
  });

  it('anti-blocage bots : accumulation seulement si mouvement intenté sans déplacement', () => {
    expect(STUCK_TELEPORT_MS).toBe(15_000);
    expect(nextStuckMs(0, true, false, 2000)).toBe(2000);
    expect(nextStuckMs(2000, true, false, 2000)).toBe(4000);
    expect(nextStuckMs(4000, true, true, 2000)).toBe(0); // a bougé : reset
    expect(nextStuckMs(4000, false, false, 2000)).toBe(0); // pas d'intention (combat sur place) : reset
    expect(nextStuckMs(Number.NaN, true, false, 2000)).toBe(2000);
    expect(nextStuckMs(-5, true, false, 2000)).toBe(2000);
    expect(nextStuckMs(4000, true, false, -100)).toBe(4000);
    // Seuil atteint en régime bots-only : 8 ticks de 2 s.
    let acc = 0;
    for (let i = 0; i < 8; i++) acc = nextStuckMs(acc, true, false, 2000);
    expect(acc).toBeGreaterThanOrEqual(STUCK_TELEPORT_MS);
  });

  it('le cron ne relance le pipeline GitHub qu’un seul passage par jour', () => {
    const pingingHours = Array.from({ length: 24 }, (_, hour) => hour)
      .filter((hour) => isDailyPingTime(Date.UTC(2026, 11, 11, hour, 22)));
    expect(pingingHours).toEqual([DAILY_PING_HOUR_UTC]);
    expect(DAILY_PING_HOUR_UTC).toBeGreaterThanOrEqual(0);
    expect(DAILY_PING_HOUR_UTC).toBeLessThan(24);
  });
});
