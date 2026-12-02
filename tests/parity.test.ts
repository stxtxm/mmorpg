import { describe, it, expect } from 'vitest';
import { applyMove as clientApplyMove, SPEED as CS, WORLD_RADIUS as CR } from '../client/src/net/sync';
import { applyMove as nodeApplyMove, SPEED as NS, WORLD_RADIUS as NR } from '../server/src/movement';
import { applyMove as cfApplyMove, SPEED as FS, WORLD_RADIUS as FR } from '../server/cloudflare/src/movement';

// La physique de déplacement doit être IDENTIQUE client <-> serveur Node <-> Cloudflare Worker.
// C'est ce qui garantit que la réconciliation client converge vers l'état autoritaire serveur.

const cases: Array<{ pos: { x: number; z: number }; dx: number; dz: number; dt: number }> = [
  { pos: { x: 0, z: 0 }, dx: 1, dz: 0, dt: 0.05 },
  { pos: { x: 3, z: -2 }, dx: 0, dz: 1, dt: 1 / 20 },
  { pos: { x: 0, z: 0 }, dx: 1, dz: 1, dt: 0.1 },
  { pos: { x: 0, z: 0 }, dx: 5, dz: -3, dt: 0.2 }, // magnitude >1
  { pos: { x: 49.9, z: 49.9 }, dx: 1, dz: 1, dt: 1 }, // borne monde
  { pos: { x: 0, z: 0 }, dx: 0, dz: 0, dt: 0.1 },
  { pos: { x: -10, z: 10 }, dx: -1, dz: 0, dt: 0.05 },
];

describe('parité movement client / serveur Node / Cloudflare', () => {
  it('constantes identiques', () => {
    expect(CS).toBe(NS); expect(CS).toBe(FS);
    expect(CR).toBe(NR); expect(CR).toBe(FR);
  });
  it.each(cases)('applyMove identique %#', (c) => {
    const a = clientApplyMove(c.pos, c.dx, c.dz, c.dt);
    const b = nodeApplyMove(c.pos, c.dx, c.dz, c.dt);
    const d = cfApplyMove(c.pos, c.dx, c.dz, c.dt);
    expect(a.x).toBeCloseTo(b.x, 9); expect(a.z).toBeCloseTo(b.z, 9);
    expect(a.x).toBeCloseTo(d.x, 9); expect(a.z).toBeCloseTo(d.z, 9);
  });
});
