import { describe, it, expect } from 'vitest';
import {
  BOTS_SIM_MS,
  BOTS_TICK_HZ,
  HELLO_TIMEOUT_MS,
  HUMAN_TICK_HZ,
  MAX_PLAYERS,
  SAVE_EVERY_MS,
  WATCHDOG_MS,
  countQuota,
  helloExpired,
  isPipelinePingTime,
  isWorldLive,
  legacyWorldSave,
  nextAlarmDelayMs,
} from '../server/cloudflare/src/lifecycle';
import { GameEngine, STUCK_TELEPORT_MS, botDecisionEverySubSteps, movementSubSteps, nextStuckMs } from '../server/cloudflare/src/engine';

// Cycle de vie du Durable Object : les bots jouent en continu à 0,5 Hz sans
// humain — 43 200 alarmes + écritures `setAlarm` par jour, sous les
// 100 000/jour du plan gratuit. À 2 Hz en continu, on serait à 172 800/jour :
// dépassement garanti (c'est pour cela que l'ancien régime fenêtré existait).
// Avec un humain, le tick 20 Hz tourne en mémoire : l'alarme n'est plus qu'un
// chien de garde (l'ancienne chaîne d'alarmes à 20 Hz coûtait 72 000 requêtes
// et 72 000 écritures par heure de jeu).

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

  it('un humain connecté : tick 20 Hz en mémoire, l’alarme n’est qu’un chien de garde', () => {
    const state = { humanSockets: 1, botsUntil: 0, now: 1_000 };
    expect(HUMAN_TICK_HZ).toBe(20);
    expect(nextAlarmDelayMs(state)).toBe(WATCHDOG_MS);
    expect(nextAlarmDelayMs(state)).toBe(30_000);
    expect(isWorldLive(state)).toBe(true);
    // Jamais d'alarme au rythme du tick : c'est elle qui épuisait le quota gratuit.
    expect(nextAlarmDelayMs({ ...state, humanSockets: 500 })).toBeGreaterThanOrEqual(1000);
  });

  it('budget avec humains : alarmes et sauvegardes bornées dans le temps, pas par tick', () => {
    const alarmsPerHour = 3_600_000 / WATCHDOG_MS;
    expect(alarmsPerHour).toBe(120);
    // Écritures par heure de jeu : `setAlarm` du chien de garde + sauvegarde du monde,
    // puis au plus une écriture par minute et par joueur qui progresse.
    const worldWritesPerHour = alarmsPerHour + 3_600_000 / SAVE_EVERY_MS;
    expect(worldWritesPerHour).toBe(180);
    expect(SAVE_EVERY_MS).toBeGreaterThanOrEqual(60_000);
    // 24 h de jeu continu d'un humain : loin sous l'ancien coût d'une seule heure (72 000).
    expect(alarmsPerHour * 24).toBeLessThan(5_000);
  });

  it('garde-fous de connexion : même plafond et même délai de hello que le serveur Node', () => {
    expect(MAX_PLAYERS).toBe(1000);
    expect(HELLO_TIMEOUT_MS).toBe(10_000);
    expect(helloExpired(1_000, 10_999)).toBe(false);
    expect(helloExpired(1_000, 11_000)).toBe(true);
    // Session reprise ailleurs (4001) : l'attachement repart à 0, donc expiré d'office.
    expect(helloExpired(0, 1_700_000_000_000)).toBe(true);
  });

  it('monde persisté avant la refonte du gameplay : les bots repartent de zéro, sans plantage', () => {
    const oldBots = [
      {
        id: 'b1', name: 'Bot-Aria', x: 22, z: 3, rot: 0, dx: 0, dz: 0, ackSeq: 0, hp: 87, maxHp: 140, level: 3, xp: 55, gold: 31,
        items: { 'potion-soin': 2 }, quests: [{ id: 'q-bienvenue', progress: [1], acceptedAt: 5, completedAt: 9 }],
        isBot: true, brain: { memory: { targetId: 'm4', distance: 1234 }, stats: { kills: 17, deaths: 2, questsDone: 1, potions: 3, lastAction: 'se déplace' } },
      },
      null,
      { id: 'b2', name: 'Bot-Borin', level: 'cassé' }, // illisible : ce bot repart neuf
    ];
    const save = legacyWorldSave(oldBots, 1_000_000, 2_000_000);
    const engine = new GameEngine({ send() {} }, { server: 'cloudflare', bots: 3, bossEnabled: false, rng: Math.random, now: 2_000_000 }, save);
    const report = engine.report(2_000_000);
    // `legacyWorldSave` rend un monde `v: 1` : le moteur (WorldSave v2) l'ignore. Des bots de
    // niveau 85 avec 83 000 or fausseraient l'économie et la télémétrie des nouvelles règles.
    expect(save).toMatchObject({ v: 1 });
    expect(report.uptimeMs).toBe(0);
    expect(report.bots[0]).toMatchObject({ name: 'Bot-Aria', level: 1, xp: 0, gold: 0, hp: 100, maxHp: 100, kills: 0, deaths: 0, items: {} });
    expect(report.bots.map((b) => b.level)).toEqual([1, 1, 1]);
    // Rien à reprendre : monde neuf.
    expect(legacyWorldSave(undefined, undefined, 0)).toBeUndefined();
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

  it('le cron relance le pipeline GitHub 4 fois par jour (heure UTC % 6 === 5)', () => {
    const pingingHours = Array.from({ length: 24 }, (_, hour) => hour)
      .filter((hour) => isPipelinePingTime(Date.UTC(2026, 11, 11, hour, 22)));
    expect(pingingHours).toEqual([5, 11, 17, 23]);
  });

  it('jauge du quota : cumul dans le jour UTC, remise à zéro au changement de jour, jauge illisible ignorée', () => {
    const day1 = Date.UTC(2026, 11, 12, 23, 59, 58);
    let g = countQuota(null, day1, 1, 1);
    expect(g).toEqual({ day: '2026-12-12', requests: 1, writes: 1 });
    g = countQuota(g, day1 + 1000, 3, 0);
    expect(g).toEqual({ day: '2026-12-12', requests: 4, writes: 1 });
    // Minuit UTC : les compteurs repartent de zéro.
    g = countQuota(g, day1 + 3000, 1, 2);
    expect(g).toEqual({ day: '2026-12-13', requests: 1, writes: 2 });
    // Relecture du stockage : un comptage nul garde la jauge du jour, une jauge corrompue repart de zéro.
    expect(countQuota(g, day1 + 4000, 0, 0)).toEqual(g);
    expect(countQuota({ day: '2026-12-13', requests: 'x', writes: -5 }, day1 + 4000, 2, 0)).toEqual({ day: '2026-12-13', requests: 2, writes: 0 });
    expect(countQuota('n’importe quoi', day1, 0, 0)).toEqual({ day: '2026-12-12', requests: 0, writes: 0 });
    // Régime « bots seuls » : une journée d'alarmes reste sous le quota gratuit (100 000).
    const perDay = 86_400 * BOTS_TICK_HZ;
    expect(countQuota(null, day1, perDay, perDay + 86_400_000 / SAVE_EVERY_MS).writes).toBeLessThan(50_000);
  });
});
