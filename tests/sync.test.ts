import { describe, it, expect } from 'vitest';
import {
  applyMove, clampWorld, facingRot, reconcile, pushSnapshot, sampleSnapshot, interpRenderTime,
  SPEED, WORLD_RADIUS, type PendingInput, type Snapshot,
} from '../client/src/net/sync';

describe('applyMove', () => {
  it('no move when dx=dz=0 or dt<=0', () => {
    expect(applyMove({ x: 1, z: 2 }, 0, 0, 0.1)).toEqual({ x: 1, z: 2 });
    expect(applyMove({ x: 1, z: 2 }, 1, 0, 0)).toEqual({ x: 1, z: 2 });
  });
  it('normalises diagonal and caps magnitude at 1', () => {
    const r = applyMove({ x: 0, z: 0 }, 1, 1, 1, SPEED);
    expect(r.x).toBeCloseTo(Math.SQRT1_2 * SPEED, 5);
    expect(r.z).toBeCloseTo(Math.SQRT1_2 * SPEED, 5);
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
    const corner = applyMove({ x: 9.9, z: 9.9 }, 1, 1, 0.05, SPEED, WORLD_RADIUS, locked);
    expect(corner.x).toBeCloseTo(9.9 + step, 9);
    expect(corner.z).toBe(9.9);
    // Le long du bord gauche : X bloqué, on glisse en Z.
    const slideZ = applyMove({ x: 9.9, z: 15 }, 1, 1, 0.05, SPEED, WORLD_RADIUS, locked);
    expect(slideZ.x).toBe(9.9);
    expect(slideZ.z).toBeCloseTo(15 + step, 9);
    // Le long du bord bas : Z bloqué, on glisse en X.
    const slideX = applyMove({ x: 15, z: 9.9 }, 1, 1, 0.05, SPEED, WORLD_RADIUS, locked);
    expect(slideX.x).toBeCloseTo(15 + step, 9);
    expect(slideX.z).toBe(9.9);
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
