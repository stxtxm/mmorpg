import { describe, it, expect } from 'vitest';
import {
  applyMove, clampWorld, facingRot, reconcile, pushSnapshot, sampleSnapshot, interpRenderTime,
  clockOffset, damp, glideDelay, integrateMove, noteLate, pushSample, quantizeIntent, reconcileIntents, shouldSendIntent, steer,
  INTERP_DELAY_V2_MS, MAX_UNACKED_MS, SPEED, WORLD_RADIUS, type ClockSample, type IntentEntry, type PendingInput, type Snapshot,
} from '../client/src/net/sync';

describe('applyMove', () => {
  it('no move when dx=dz=0 or dt<=0', () => {
    expect(applyMove({ x: 1, z: 2 }, 0, 0, 0.1)).toEqual({ x: 1, z: 2 });
    expect(applyMove({ x: 1, z: 2 }, 1, 0, 0)).toEqual({ x: 1, z: 2 });
  });
  it('normalises diagonal and caps magnitude at 1', () => {
    const r = applyMove({ x: 0, z: 20 }, 1, 1, 1, SPEED); // au large du village : rien sur le chemin
    expect(r.x).toBeCloseTo(Math.SQRT1_2 * SPEED, 5);
    expect(r.z).toBeCloseTo(20 + Math.SQRT1_2 * SPEED, 5);
    // magnitude >1 (ex. touches combinées) ne va pas plus vite
    const fast = applyMove({ x: 0, z: 0 }, 2, 0, 1, SPEED);
    expect(fast.x).toBeCloseTo(SPEED, 5);
  });
  it('clamps to world bounds', () => {
    expect(applyMove({ x: WORLD_RADIUS, z: 0 }, 1, 0, 1, SPEED).x).toBe(WORLD_RADIUS);
    expect(applyMove({ x: -WORLD_RADIUS, z: 0 }, -1, 0, 1, SPEED).x).toBe(-WORLD_RADIUS);
    expect(clampWorld(999)).toBe(WORLD_RADIUS);
    expect(clampWorld(-999)).toBe(-WORLD_RADIUS);
  });
  it('zone verrouillée : coin saillant contourné, glissement par axe, cible libre atteinte', () => {
    const locked = (x: number, z: number): boolean => x > 10 && x < 30 && z > 10 && z < 30;
    const step = Math.SQRT1_2 * SPEED * 0.05;
    // Coin saillant : les deux axes pris seuls sont libres, la diagonale entre dans la zone -> X seul.
    const corner = applyMove({ x: 9.95, z: 9.95 }, 1, 1, 0.05, SPEED, WORLD_RADIUS, locked);
    expect(corner.x).toBeCloseTo(9.95 + step, 9);
    expect(corner.z).toBe(9.95);
    // Le long du bord gauche : X bloqué, on glisse en Z.
    const slideZ = applyMove({ x: 9.95, z: 15 }, 1, 1, 0.05, SPEED, WORLD_RADIUS, locked);
    expect(slideZ.x).toBe(9.95);
    expect(slideZ.z).toBeCloseTo(15 + step, 9);
    // Le long du bord bas : Z bloqué, on glisse en X.
    const slideX = applyMove({ x: 15, z: 9.95 }, 1, 1, 0.05, SPEED, WORLD_RADIUS, locked);
    expect(slideX.x).toBeCloseTo(15 + step, 9);
    expect(slideX.z).toBe(9.95);
    // Cible libre : on y va, même si une projection par axe tombe dans la zone.
    const hook = (x: number, z: number): boolean => x > 10 && z < 10;
    const free = applyMove({ x: 9.9, z: 9.9 }, 1, 1, 0.05, SPEED, WORLD_RADIUS, hook);
    expect(free.x).toBeCloseTo(9.9 + step, 9);
    expect(free.z).toBeCloseTo(9.9 + step, 9);
    // Tout est verrouillé autour : sur place.
    expect(applyMove({ x: 0, z: 0 }, 1, 1, 0.05, SPEED, WORLD_RADIUS, () => true)).toEqual({ x: 0, z: 0 });
  });
  it('moves screen-up = -z etc when fed correctly (pure)', () => {
    expect(applyMove({ x: 0, z: 0 }, 0, -1, 0.1).z).toBeLessThan(0);
    expect(applyMove({ x: 0, z: 0 }, -1, 0, 0.1).x).toBeLessThan(0);
  });
});

describe('facingRot', () => {
  it('atan2(nx,nz)', () => {
    expect(facingRot(1, 0)).toBeCloseTo(Math.PI / 2, 5);
    expect(facingRot(0, 1)).toBeCloseTo(0, 5);
    expect(facingRot(0, -1)).toBeCloseTo(Math.PI, 5);
  });
  it('NaN when no movement', () => expect(Number.isNaN(facingRot(0, 0))).toBe(true));
});

describe('reconcile (prédiction + réconciliation)', () => {
  const pending: PendingInput[] = [
    { seq: 1, dx: 1, dz: 0, dt: 0.05 },
    { seq: 2, dx: 1, dz: 0, dt: 0.05 },
    { seq: 3, dx: 1, dz: 0, dt: 0.05 },
  ];
  it('drops acked inputs (seq <= serverAckSeq)', () => {
    const r = reconcile({ x: 0, z: 0 }, 1, pending, SPEED, WORLD_RADIUS);
    expect(r.pending.map((p) => p.seq)).toEqual([2, 3]);
  });
  it('replays unacked inputs on top of authoritative server pos', () => {
    const serverPos = { x: 1, z: 0 };
    const r = reconcile(serverPos, 1, pending, SPEED, WORLD_RADIUS); // seq1 acked
    let expected = { ...serverPos };
    for (const p of pending.filter((p) => p.seq > 1)) expected = applyMove(expected, p.dx, p.dz, p.dt, SPEED, WORLD_RADIUS);
    expect(r.pos.x).toBeCloseTo(expected.x, 5);
    expect(r.pos.z).toBeCloseTo(expected.z, 5);
  });
  it('clears all pending when server acks latest', () => {
    const r = reconcile({ x: 5, z: 5 }, 99, pending, SPEED, WORLD_RADIUS);
    expect(r.pending).toEqual([]);
    expect(r.pos).toEqual({ x: 5, z: 5 });
  });
});

describe('interpolation distante', () => {
  it('pushSnapshot sorts + bounds', () => {
    const buf: Snapshot[] = [];
    pushSnapshot(buf, { time: 10, x: 0, z: 0, rot: 0 }, 2);
    pushSnapshot(buf, { time: 0, x: 1, z: 1, rot: 0 }, 2);
    pushSnapshot(buf, { time: 5, x: 2, z: 2, rot: 0 }, 2);
    expect(buf.length).toBe(2);
    expect(buf[0].time).toBeLessThanOrEqual(buf[buf.length - 1].time);
  });
  it('appends ordered snapshots and keeps out-of-order inserts sorted', () => {
    const buf: Snapshot[] = [];
    pushSnapshot(buf, { time: 10, x: 0, z: 0, rot: 0 });
    pushSnapshot(buf, { time: 20, x: 0, z: 0, rot: 0 });
    pushSnapshot(buf, { time: 15, x: 0, z: 0, rot: 0 });
    expect(buf.map((s) => s.time)).toEqual([10, 15, 20]);
  });
  it('interpolates linearly between snapshots', () => {
    const buf: Snapshot[] = [
      { time: 0, x: 0, z: 0, rot: 0 },
      { time: 100, x: 10, z: 20, rot: 0 },
    ];
    const s = sampleSnapshot(buf, 50)!;
    expect(s.x).toBeCloseTo(5, 5);
    expect(s.z).toBeCloseTo(10, 5);
  });
  it('clamps before first / after last + bounded extrapolation', () => {
    const buf: Snapshot[] = [
      { time: 0, x: 0, z: 0, rot: 0 },
      { time: 100, x: 10, z: 0, rot: 0 },
    ];
    expect(sampleSnapshot(buf, -50)!.x).toBeCloseTo(0, 5);
    expect(sampleSnapshot(buf, 10000)!.x).toBeCloseTo(10 + (10 / 100) * 150, 3); // extrapolation bornée 150ms
  });
  it('handles empty + single', () => {
    expect(sampleSnapshot([], 0)).toBeNull();
    expect(sampleSnapshot([{ time: 1, x: 3, z: 4, rot: 1 }], 999)).toEqual({ time: 1, x: 3, z: 4, rot: 1 });
  });
  it('interpRenderTime = now - delay', () => expect(interpRenderTime(1000, 100)).toBe(900));
});

describe('protocole v2 : intention quantifiée et cadence d’envoi', () => {
  it('32 secteurs d’angle, 4 niveaux de magnitude, les 8 directions du clavier exactes', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 3600; i += 1) {
      const a = (i / 3600) * Math.PI * 2;
      const q = quantizeIntent(Math.cos(a), Math.sin(a));
      expect(Math.hypot(q.x, q.z)).toBeCloseTo(1, 2);
      // Jamais plus d'un demi-secteur (5,625°) d'écart avec la direction voulue.
      expect(Math.abs(Math.atan2(Math.sin(a) * q.x - Math.cos(a) * q.z, Math.cos(a) * q.x + Math.sin(a) * q.z))).toBeLessThan(Math.PI / 32 + 1e-3);
      seen.add(`${q.x},${q.z}`);
    }
    expect(seen.size).toBe(32);
    expect(quantizeIntent(1, 0)).toEqual({ x: 1, z: 0 });
    expect(quantizeIntent(0, -1)).toEqual({ x: 0, z: -1 });
    expect(quantizeIntent(-Math.SQRT1_2, Math.SQRT1_2)).toEqual({ x: -0.707, z: 0.707 });
    // Magnitude du stick : < 0,25 arrêt, puis 0,5 / 0,75 / 1.
    expect([0.2, 0.3, 0.6, 0.7, 0.86, 0.9, 1].map((m) => quantizeIntent(m, 0).x)).toEqual([0, 0.5, 0.5, 0.75, 0.75, 1, 1]);
    expect(quantizeIntent(Number.NaN, 1)).toEqual({ x: 0, z: 0 });
  });

  it('envoi seulement au changement, au plus toutes les 100 ms, arrêt immédiat', () => {
    const east = { x: 1, z: 0 };
    const north = { x: 0, z: -1 };
    const still = { x: 0, z: 0 };
    expect(shouldSendIntent(east, east, 5000, 0)).toBe(false); // direction tenue : rien
    expect(shouldSendIntent(still, still, 5000, 0)).toBe(false); // à l'arrêt : rien
    expect(shouldSendIntent(east, north, 1050, 1000)).toBe(false); // changement trop tôt : attend le créneau
    expect(shouldSendIntent(east, north, 1100, 1000)).toBe(true);
    expect(shouldSendIntent(east, still, 1001, 1000)).toBe(true); // arrêt : tout de suite
  });
});

describe('corps en mouvement : monstres et autres joueurs', () => {
  const at = { x: 0, z: 20 }, wolf = { x: 3, z: 20, r: 1 };
  /** Marche à l'intention déviée, comme le ferait le client : positions successives. */
  const run = (dx: number, dz: number, bodies: Parameters<typeof steer>[3], seconds = 2): Array<{ x: number; z: number }> => {
    const path = [at];
    for (let t = 0; t < seconds; t += 0.1) { const p = path.at(-1)!, go = steer(p, dx, dz, bodies), q = quantizeIntent(go.x, go.z); path.push(integrateMove(p, q.x, q.z, 100)); }
    return path;
  };
  const closest = (path: Array<{ x: number; z: number }>, b: { x: number; z: number }): number => Math.min(...path.map((p) => Math.hypot(p.x - b.x, p.z - b.z)));
  it('loin ou dans le dos : rien ne change', () => {
    expect(steer(at, 1, 0, [{ ...wolf, x: 9 }, { ...wolf, x: -1.2 }])).toEqual({ x: 1, z: 0 });
  });
  it('de face on bute sans entrer dedans, de biais on glisse et on passe', () => {
    const head = run(1, 0, [wolf]);
    expect(closest(head, wolf)).toBeGreaterThan(0.85);
    expect(head.at(-1)!.x).toBeLessThan(2.2);
    const aside = run(1, 0, [{ ...wolf, z: 20.6 }]);
    expect(closest(aside, { x: 3, z: 20.6 })).toBeGreaterThan(0.85);
    expect(aside.at(-1)!.x).toBeGreaterThan(4.5);
  });
  it('cerné, on passe au travers ; déjà superposé, on s’éloigne librement', () => {
    const ring = Array.from({ length: 8 }, (_, i) => ({ x: Math.cos(i * 0.785) * 1.2, z: 20 + Math.sin(i * 0.785) * 1.2, r: 1 }));
    expect(run(1, 0, ring).at(-1)!.x).toBeGreaterThan(5);
    expect(steer(at, -1, 0, [{ x: 0.2, z: 20, r: 1 }])).toEqual({ x: -1, z: 0 });
  });
});

describe('protocole v2 : réconciliation par historique d’intentions', () => {
  const at = (seq: number, dx: number, dz: number, t0: number): IntentEntry => ({ seq, dx, dz, t0 });

  it('integrateMove : même trajet que des pas de 50 ms, glissement le long d’une zone verrouillée, durée nulle ou négative sans effet', () => {
    expect(integrateMove({ x: 0, z: 0 }, 1, 0, 1000).x).toBeCloseTo(SPEED, 9);
    expect(integrateMove({ x: 0, z: 0 }, 0, 0.5, 130).z).toBeCloseTo(0.13 * SPEED * 0.5, 9);
    expect(integrateMove({ x: 1, z: 2 }, 1, 0, 0)).toEqual({ x: 1, z: 2 });
    expect(integrateMove({ x: 1, z: 2 }, 1, 0, -40)).toEqual({ x: 1, z: 2 });
    // Zone verrouillée x > 10, vue depuis la position de départ de chaque pas : on glisse en Z le long du bord.
    const slid = integrateMove({ x: 9.9, z: 0 }, 1, 1, 1000, SPEED, WORLD_RADIUS, (fromX, _fromZ, x) => fromX <= 10 && x > 10);
    expect(slid.x).toBeLessThanOrEqual(10);
    expect(slid.z).toBeCloseTo(Math.SQRT1_2 * SPEED, 5);
  });

  it('entrée accusée : seul le reste (durée tenue − ackMs) est rejoué ; les suivantes le sont en entier', () => {
    // Est depuis t=1000, accusée, appliquée 400 ms par le serveur ; à t=1500 il reste 100 ms à rejouer.
    const one = reconcileIntents({ x: 10, z: 0 }, 5, 400, [at(4, 0, 1, 0), at(5, 1, 0, 1000)], 1500);
    expect(one.pos.x).toBeCloseTo(10 + 0.1 * SPEED, 9);
    expect(one.pos.z).toBe(0);
    expect(one.history.map((e) => e.seq)).toEqual([5]); // les entrées d'avant l'accusée sont oubliées
    // Puis nord à t=1400 (pas encore reçue par le serveur) : est pendant (400 − 300) ms, nord pendant 100 ms.
    const two = reconcileIntents({ x: 10, z: 0 }, 5, 300, [at(5, 1, 0, 1000), at(6, 0, -1, 1400)], 1500);
    expect(two.pos.x).toBeCloseTo(10 + 0.1 * SPEED, 9);
    expect(two.pos.z).toBeCloseTo(-0.1 * SPEED, 9);
    expect(two.history.map((e) => e.seq)).toEqual([5, 6]);
    // Gigue : le serveur a appliqué plus longtemps que la durée tenue -> rien à rejouer pour cette entrée.
    expect(reconcileIntents({ x: 10, z: 0 }, 5, 450, [at(5, 1, 0, 1000), at(6, 0, 0, 1400)], 1500).pos).toEqual({ x: 10, z: 0 });
  });

  it('arrêt accusé : position serveur telle quelle ; historique vide (réapparition) : idem', () => {
    expect(reconcileIntents({ x: 3, z: 4 }, 9, 5000, [at(9, 0, 0, 100)], 9000)).toEqual({ pos: { x: 3, z: 4 }, history: [at(9, 0, 0, 100)] });
    expect(reconcileIntents({ x: 0, z: 0 }, 9, 5000, [], 9000)).toEqual({ pos: { x: 0, z: 0 }, history: [] });
  });

  it('entrée jamais accusée : rejouée au plus 1 s, la prédiction ne s’emballe pas', () => {
    const r = reconcileIntents({ x: 0, z: 0 }, 3, 0, [at(4, 1, 0, 0)], 60_000);
    expect(r.pos.x).toBeCloseTo((MAX_UNACKED_MS / 1000) * SPEED, 9);
    expect(r.history).toHaveLength(1); // la dernière entrée est toujours gardée : elle est encore tenue
  });
});

describe('protocole v2 : horloge serveur et « maintien » des entités distantes', () => {
  it('décalage d’horloge : minimum glissant sur 5 s (le trajet le plus rapide observé)', () => {
    const samples: ClockSample[] = [];
    // Horloge client = serveur + 1000 ; latences 80, 50 (la plus rapide), 120.
    expect(clockOffset(samples, 1080, 0)).toBe(1080);
    expect(clockOffset(samples, 1150, 100)).toBe(1050);
    expect(clockOffset(samples, 1320, 200)).toBe(1050);
    // 5 s plus tard l'échantillon rapide est oublié : le décalage suit la latence du moment.
    expect(clockOffset(samples, 6200, 5100)).toBe(1100);
    expect(samples.length).toBeLessThanOrEqual(2);
  });

  it('maintien : après un silence, l’entité reste sur place puis rejoint le nouvel échantillon en un intervalle', () => {
    const buf: Snapshot[] = [];
    pushSample(buf, { time: 1000, x: 0, z: 0, rot: 0 });
    pushSample(buf, { time: 1100, x: 1, z: 0, rot: 0 }); // intervalle normal : pas de copie
    expect(buf).toHaveLength(2);
    pushSample(buf, { time: 6100, x: 2, z: 0, rot: 1 }); // 5 s de silence : copie du dernier à ts − 100 ms
    expect(buf.map((s) => [s.time, s.x])).toEqual([[1000, 0], [1100, 1], [6000, 1], [6100, 2]]);
    expect(sampleSnapshot(buf, 3000, 0)?.x).toBe(1); // n'a pas bougé pendant le silence
    expect(sampleSnapshot(buf, 6050, 0)?.x).toBeCloseTo(1.5, 9);
    // Pas d'extrapolation en v2 : absente des snapshots suivants, elle ne dépasse pas sa dernière position.
    expect(sampleSnapshot(buf, 6400, 0)).toMatchObject({ x: 2, rot: 1 });
  });
});

describe('fluidité', () => {
  it('retard d’affichage : court sur un réseau calme, il couvre la gigue sans jamais sauter, puis retombe', () => {
    const d = { peak: 0, delay: INTERP_DELAY_V2_MS };
    const play = (seconds: number, late: (k: number) => number): void => { // 10 snapshots et 60 images par seconde
      for (let f = 0; f < seconds * 60; f++) {
        if (f % 6 === 0) noteLate(d, late(f / 6));
        const before = d.delay;
        expect(Math.abs(glideDelay(d, 1 / 60) - before)).toBeLessThan(4);
      }
    };
    play(3, () => 0);
    expect(d.delay).toBe(120);
    play(3, (k) => (k % 5 === 0 ? 150 : 5)); // un snapshot sur cinq a 150 ms de retard
    expect(d.delay).toBeGreaterThan(240);
    play(10, () => 0);
    expect(d.delay).toBeLessThan(135);
    play(5, () => 5000);
    expect(d.delay).toBe(400);
  });

  it('lissage indépendant de la cadence d’images', () => {
    const follow = (fps: number): number => { let x = 0; for (let i = 0; i < fps; i++) x += (1 - x) * damp(3, 1 / fps); return x; };
    expect(follow(30)).toBeCloseTo(follow(144), 9);
  });
});
