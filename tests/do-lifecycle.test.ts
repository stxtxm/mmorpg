import { describe, it, expect } from 'vitest';
import {
  BOTS_SIM_MS,
  BOTS_TICK_HZ,
  DAILY_PING_HOUR_UTC,
  HUMAN_TICK_HZ,
  isDailyPingTime,
  isWorldLive,
  nextAlarmDelayMs,
} from '../server/cloudflare/src/lifecycle';

// Cycle de vie du Durable Object : garantir qu'aucune alarme ne tourne 24/7.
// Une alarme à 2 Hz = 172 800 requêtes + écritures `setAlarm` par jour, au-delà
// des 100 000/jour du plan gratuit Cloudflare.

describe('cycle de vie Durable Object', () => {
  it('aucun humain et hors fenêtre cron : alarme arrêtée (null)', () => {
    expect(nextAlarmDelayMs({ humanSockets: 0, botsUntil: 0, now: 1_000 })).toBeNull();
    expect(isWorldLive({ humanSockets: 0, botsUntil: 0, now: 1_000 })).toBe(false);
    expect(nextAlarmDelayMs({ humanSockets: 0, botsUntil: 1_000, now: 1_000 })).toBeNull();
  });

  it('un humain connecté : tick de jeu 20 Hz', () => {
    const state = { humanSockets: 1, botsUntil: 0, now: 1_000 };
    expect(nextAlarmDelayMs(state)).toBe(1000 / HUMAN_TICK_HZ);
    expect(nextAlarmDelayMs(state)).toBe(50);
    expect(isWorldLive(state)).toBe(true);
  });

  it('fenêtre cron sans humain : tick réduit 2 Hz', () => {
    const state = { humanSockets: 0, botsUntil: 10_000, now: 1_000 };
    expect(nextAlarmDelayMs(state)).toBe(1000 / BOTS_TICK_HZ);
    expect(nextAlarmDelayMs(state)).toBe(500);
    expect(isWorldLive(state)).toBe(true);
  });

  it('la fenêtre cron est bornée à 3 minutes', () => {
    expect(BOTS_SIM_MS).toBe(180_000);
    expect(BOTS_SIM_MS).toBeLessThanOrEqual(5 * 60 * 1000);
  });

  it('budget quotidien : 3 min/h à 2 Hz reste très sous le quota gratuit', () => {
    const alarmsPerDay = (BOTS_SIM_MS / 1000) * BOTS_TICK_HZ * 24;
    expect(alarmsPerDay).toBeLessThan(20_000); // quota gratuit : 100 000 requêtes/jour
  });

  it('le cron ne relance le pipeline GitHub qu’un seul passage par jour', () => {
    const pingingHours = Array.from({ length: 24 }, (_, hour) => hour)
      .filter((hour) => isDailyPingTime(Date.UTC(2026, 11, 11, hour, 22)));
    expect(pingingHours).toEqual([DAILY_PING_HOUR_UTC]);
    expect(DAILY_PING_HOUR_UTC).toBeGreaterThanOrEqual(0);
    expect(DAILY_PING_HOUR_UTC).toBeLessThan(24);
  });
});
