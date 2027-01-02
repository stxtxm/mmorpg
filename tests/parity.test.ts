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
  { pos: { x: 212, z: 212 }, dx: 1, dz: 1, dt: 1 }, // côte : l'île est ronde
  { pos: { x: 6.4, z: -5 }, dx: 0.1, dz: -1, dt: 0.5 }, // mur du manoir : on glisse le long
  { pos: { x: -2.8, z: -2.6 }, dx: 0, dz: -1, dt: 0.05 }, // au milieu du puits : on en sort
  { pos: { x: -12, z: 0 }, dx: -0.4, dz: 1, dt: 1 }, // palissade du village, de biais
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
    expect(Math.hypot(a.x, a.z)).toBeLessThanOrEqual(CR + 1e-9);
    expect(a.x).toBeCloseTo(b.x, 9); expect(a.z).toBeCloseTo(b.z, 9);
    expect(a.x).toBeCloseTo(d.x, 9); expect(a.z).toBeCloseTo(d.z, 9);
  });
  // Zone verrouillée [10,30]² : coin saillant en diagonale, axe X bloqué, axe Z bloqué, cible libre.
  const inSquare = (x: number, z: number): boolean => x > 10 && x < 30 && z > 10 && z < 30;
  it.each([
    { pos: { x: 9.9, z: 9.9 }, dx: 1, dz: 1 },
    { pos: { x: 9.9, z: 15 }, dx: 1, dz: 1 },
    { pos: { x: 15, z: 9.9 }, dx: 1, dz: 1 },
    { pos: { x: 9.9, z: 9.9 }, dx: -1, dz: 1 },
  ])('applyMove identique avec zone verrouillée %#', (c) => {
    const a = clientApplyMove(c.pos, c.dx, c.dz, 0.05, CS, CR, inSquare);
    expect(nodeApplyMove(c.pos, c.dx, c.dz, 0.05, NS, NR, inSquare)).toEqual(a);
    expect(cfApplyMove(c.pos, c.dx, c.dz, 0.05, FS, FR, inSquare)).toEqual(a);
    expect(inSquare(a.x, a.z)).toBe(false);
  });
});

import * as clientZones from '../client/src/zones';
import * as nodeZones from '../server/src/zones';
import * as cfZones from '../server/cloudflare/src/zones';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

describe('parité zones polygonales client / Node / Cloudflare', () => {
  const polyA: Array<[number, number]> = [[10, 10], [30, 10], [30, 30], [10, 30]];
  const polyB: Array<[number, number]> = [[-40, -40], [-20, -40], [-20, -20], [-40, -20]];
  const shapes = [
    { id: 'a', poly: polyA },
    { id: 'b', poly: polyB, from: 'a' },
  ];

  it('constantes et modules sources identiques', () => {
    expect(clientZones.EXPLORE_CELL).toBe(nodeZones.EXPLORE_CELL);
    expect(clientZones.EXPLORE_CELL).toBe(cfZones.EXPLORE_CELL);
    expect(clientZones.UNLOCK_RATIO).toBe(nodeZones.UNLOCK_RATIO);
    for (const f of ['zones.ts', 'protocol.ts', 'geography.ts', 'solids.ts', 'solids-data.ts']) {
      const ref = readFileSync(resolve(ROOT, 'server/src', f), 'utf8');
      expect(readFileSync(resolve(ROOT, 'client/src', f), 'utf8'), f).toBe(ref);
      expect(readFileSync(resolve(ROOT, 'server/cloudflare/src', f), 'utf8'), f).toBe(ref);
    }
    // Modules purs du serveur, sans copie côté client : moteur de jeu, contenu, déplacement et rate-limit.
    for (const f of ['engine.ts', 'gameplay.ts', 'mobs.ts', 'combat.ts', 'bots.ts', 'movement.ts', 'ratelimit.ts']) {
      expect(readFileSync(resolve(ROOT, 'server/cloudflare/src', f), 'utf8'), f).toBe(readFileSync(resolve(ROOT, 'server/src', f), 'utf8'));
    }
  });

  it('géométrie, exploration et déverrouillage identiques', () => {
    for (const [x, z] of [[15, 15], [9, 9], [-30, -30], [0, 0], [30.1, 15]] as const) {
      expect(clientZones.pointInPolygon(x, z, polyA)).toBe(nodeZones.pointInPolygon(x, z, polyA));
      expect(clientZones.pointInPolygon(x, z, polyA)).toBe(cfZones.pointInPolygon(x, z, polyA));
    }
    const gs = [clientZones, nodeZones, cfZones].map((m) => m.makeExploreGrid(shapes, 50));
    expect(gs[0].cellZone).toEqual(gs[1].cellZone);
    expect(gs[0].cellZone).toEqual(gs[2].cellZone);
    const bits = gs.map((g) => new Uint8Array(gs[0].n * gs[0].n / 8 + 1));
    for (let i = 0; i < gs.length; i++) {
      for (let x = 10; x < 30; x += 2) for (let z = 10; z < 30; z += 2) clientZones.discoverAt(gs[i], bits[i], x, z);
    }
    const encoded = gs.map((g, i) => (i === 0 ? clientZones : i === 1 ? nodeZones : cfZones).encodeBits(bits[i]));
    expect(new Set(encoded).size).toBe(1);
    expect(nodeZones.unlockedZones(gs[1], bits[1])).toEqual(cfZones.unlockedZones(gs[2], bits[2]));
    expect(nodeZones.lockedAt(shapes, ['a'])(-30, -30)).toBe(true);
    expect(nodeZones.lockedAt(shapes, ['a', 'b'])(-30, -30)).toBe(false);
  });
});

