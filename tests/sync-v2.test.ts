import { describe, it, expect } from 'vitest';
import { GameEngine, type EngineHost } from '../server/src/engine';
import type { MobView, ServerToClient } from '../server/src/protocol';
import {
  integrateMove, quantizeIntent, reconcileIntents, shouldSendIntent, SNAP_DISTANCE, SPEED,
  type IntentEntry, type Vec2,
} from '../client/src/net/sync';

// Prédiction v2 de bout en bout : les fonctions pures du client (client/src/net/sync.ts) face au
// VRAI moteur, avec une latence simulée à la milliseconde. Le client n'envoie son intention
// qu'au changement, la prédit image par image, et se recale à chaque bloc `me`.

const T0 = 1_700_000_000_000;
const STILL = { x: 0, z: 0 };

interface Run {
  /** Écart, à chaque bloc `me`, entre la position recalculée et la position prédite juste avant. */
  errors: number[];
  /** Nombre d'`input` envoyés. */
  inputs: number;
  predicted: Vec2;
  /** Dernière position autoritaire reçue. */
  server: Vec2;
  start: Vec2;
}

function play(opts: {
  seconds: number;
  /** Latence montante / descendante (ms) d'un message émis à l'instant `t`. */
  up: (t: number) => number;
  down: (t: number) => number;
  /** Entrée brute du joueur (clavier ou stick) à l'instant `t`. */
  keys: (t: number) => Vec2;
  /** Position (et PV) de départ, choisie au besoin d'après les monstres du monde. */
  start: (mobs: MobView[]) => { x: number; z: number; hp?: number };
  /** Messages hors mouvement envoyés par le client (attaque…). */
  also?: (t: number) => string | null;
}): Run {
  let t = 0;
  let id = '';
  let lastUp = 0;
  let lastDown = 0;
  const toClient: Array<{ at: number; me: NonNullable<Extract<ServerToClient, { t: 's' }>['me']> }> = [];
  const toServer: Array<{ at: number; raw: string }> = [];
  let mobs: MobView[] = [];
  const host: EngineHost = {
    send(to, data) {
      const m = JSON.parse(data) as ServerToClient;
      if (m.t === 'welcome' && m.mobs) mobs = m.mobs; // session v1 de repérage
      if (to !== id) return;
      // WebSocket est ordonné : un message ne double jamais le précédent.
      if (m.t === 's' && m.me) toClient.push({ at: (lastDown = Math.max(lastDown, t + opts.down(t))), me: m.me });
    },
  };
  let seed = 7;
  const rng = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const engine = new GameEngine(host, { server: 'node', bots: 0, bossEnabled: false, rng, now: T0 });
  engine.leave(engine.join({ name: 'Sonde' }, null, T0), T0);
  const start = opts.start(mobs);
  const profile = { v: 1, name: 'Ana', level: 1, xp: 0, hp: start.hp ?? 100, gold: 0, items: {}, quests: [], explored: '', x: start.x, z: start.z, at: 0 };
  id = engine.join({ name: 'Ana', key: 'cle', v: 2 }, profile, T0);
  const say = (raw: string): void => { toServer.push({ at: (lastUp = Math.max(lastUp, t + opts.up(t))), raw }); };

  // Client.
  let predicted: Vec2 = { x: start.x, z: start.z };
  let predictedAt = 0;
  let sent: Vec2 = STILL;
  let lastSentAt = -Infinity;
  let seq = 0;
  let history: IntentEntry[] = [];
  let dead = false;
  const run: Run = { errors: [], inputs: 0, predicted, server: predicted, start: predicted };
  const advance = (): void => { predicted = integrateMove(predicted, sent.x, sent.z, t - predictedAt); predictedAt = t; };

  for (t = 1; t <= opts.seconds * 1000; t += 1) {
    while (toServer.length > 0 && toServer[0].at <= t) engine.message(id, toServer.shift()!.raw, T0 + t);
    if (t % 50 === 0) engine.step(T0 + t);
    while (toClient.length > 0 && toClient[0].at <= t) {
      const [x, z, ackSeq, ackMs, hp] = toClient.shift()!.me;
      // Mort ou réapparition : historique vidé, l'intention envoyée vaut (0,0).
      if ((hp <= 0) !== dead) { dead = hp <= 0; history = []; sent = STILL; }
      advance();
      const r = reconcileIntents({ x, z }, ackSeq, ackMs, history, t);
      run.errors.push(Math.hypot(r.pos.x - predicted.x, r.pos.z - predicted.z));
      predicted = r.pos;
      history = r.history;
      run.server = { x, z };
    }
    if (t % 16 === 0) { // une image
      const raw = dead ? STILL : opts.keys(t);
      const want = quantizeIntent(raw.x, raw.z);
      if (shouldSendIntent(sent, want, t, lastSentAt)) {
        advance();
        sent = want;
        lastSentAt = t;
        history.push({ seq: ++seq, dx: want.x, dz: want.z, t0: t });
        say(JSON.stringify({ t: 'input', dx: want.x, dz: want.z, seq }));
        run.inputs += 1;
      }
      advance();
      const other = opts.also?.(t);
      if (other) say(other);
    }
  }
  run.predicted = predicted;
  return run;
}

/** Positions arrondies à 0,01 sur le fil (par axe) et `ackMs` à la milliseconde. */
const ROUNDING = 0.02;
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);

// Clavier puis stick : est, diagonale, demi-vitesse, arrêt, ouest, arrêt final (8 changements).
const script = (t: number): Vec2 =>
  t < 300 ? STILL
    : t < 1100 ? { x: 1, z: 0 }
    : t < 1700 ? { x: Math.SQRT1_2, z: -Math.SQRT1_2 }
    : t < 2300 ? { x: 0, z: 0.5 }
    : t < 2800 ? STILL
    : t < 3600 ? { x: -1, z: 0 }
    : t < 3700 ? { x: -0.7, z: 0.3 }
    : t < 4300 ? { x: 0, z: 1 }
    : STILL;

describe('prédiction v2 face au moteur', () => {
  it('latence constante : la position prédite est exacte (à l’arrondi du fil près), y compris aux changements de direction et à l’arrêt', () => {
    const r = play({ seconds: 6, up: () => 40, down: () => 60, keys: script, start: () => ({ x: 70, z: 0 }) });
    expect(r.errors.length).toBeGreaterThan(30);
    expect(Math.max(...r.errors)).toBeLessThan(ROUNDING);
    // Une entrée par changement d'intention, rien quand la direction est tenue ou à l'arrêt.
    expect(r.inputs).toBe(8);
    expect(dist(r.predicted, r.server)).toBeLessThan(ROUNDING);
    expect(dist(r.predicted, { x: 70, z: 0 })).toBeGreaterThan(3);
  });

  it('gigue : erreur bornée par gigue × vitesse, et convergence exacte à l’arrêt', () => {
    let s = 1;
    const jitter = (): number => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % 60; };
    const r = play({ seconds: 6, up: () => 40 + jitter(), down: () => 60 + jitter(), keys: script, start: () => ({ x: 70, z: 0 }) });
    const worst = Math.max(...r.errors);
    expect(worst).toBeGreaterThan(ROUNDING); // la gigue se voit…
    expect(worst).toBeLessThan(((60 + 60) / 1000) * SPEED + ROUNDING); // …mais reste bornée (montante + descendante)
    expect(dist(r.predicted, r.server)).toBeLessThan(ROUNDING);
  });

  it('stick balayé : au plus 10 entrées par seconde, prédiction toujours exacte sous latence constante', () => {
    const sweep = (t: number): Vec2 => (t < 3000 ? { x: Math.cos(t / 160), z: Math.sin(t / 160) } : STILL);
    const r = play({ seconds: 4, up: () => 40, down: () => 60, keys: sweep, start: () => ({ x: 70, z: 0 }) });
    expect(r.inputs).toBeGreaterThan(20);
    expect(r.inputs).toBeLessThanOrEqual(31); // 3 s de balayage + l'arrêt
    expect(Math.max(...r.errors)).toBeLessThan(ROUNDING);
    expect(dist(r.predicted, r.server)).toBeLessThan(ROUNDING);
  });

  it('contre les murs du village : l’écran reste avec le serveur, qui répond tant qu’une direction est tenue', () => {
    let held = STILL, until = 0, s = 3; // un cap au hasard, changé toutes les 0,5 à 1,5 s : murs, poteaux, meubles et coins
    const pick = (): number => (s = (s * 16807) % 2147483647) / 2147483647;
    const r = play({
      seconds: 90, up: () => 40, down: () => 40, start: () => ({ x: 0, z: 5 }),
      keys: (t) => {
        if (t >= until) { const a = pick() * 2 * Math.PI; held = { x: Math.cos(a), z: Math.sin(a) }; until = t + 500 + pick() * 1000; }
        return held;
      },
    });
    expect(Math.max(...r.errors)).toBeLessThan(0.1); // 0,38 quand le serveur fait de plus longs pas que l'écran
    expect(r.errors.length).toBeGreaterThan(880); // dix blocs `me` par seconde, même arrêté net par un mur
  });

  it('mort puis réapparition : historique vidé, recalage d’un coup au village, la touche encore tenue repart', () => {
    // Un sanglier loin du village : le joueur (1 PV, la régénération en rend 6 par seconde) l'attaque, la riposte le tue.
    const r = play({
      seconds: 9, up: () => 40, down: () => 60,
      // Immobile pour le combat ; la touche « est » est enfoncée pendant la mort et le reste.
      keys: (t) => (t < 2500 ? STILL : t < 8000 ? { x: 1, z: 0 } : STILL),
      start: (mobs) => {
        const boar = mobs.filter((m) => m.type === 'sanglier' && Math.hypot(m.x, m.z) > 23)[0];
        return { x: boar.x - 1.5, z: boar.z, hp: 1 };
      },
      also: (t) => (t === 64 ? '{"t":"attack","ability":"basic"}' : null),
    });
    // Un seul saut : de l'endroit de la mort au centre du village, à recaler d'un coup.
    const jumps = r.errors.filter((e) => e > SNAP_DISTANCE);
    expect(jumps).toHaveLength(1);
    expect(jumps[0]).toBeCloseTo(Math.hypot(r.start.x, r.start.z), 0);
    expect(r.errors.filter((e) => e > ROUNDING && e <= SNAP_DISTANCE)).toEqual([]);
    // Réapparu au centre (0, 0), il repart vers l'est avec la touche tenue : une entrée de marche, puis l'arrêt.
    expect(r.inputs).toBe(2);
    expect(r.server.x).toBeGreaterThan(5);
    expect(dist(r.predicted, r.server)).toBeLessThan(ROUNDING);
  });
});
