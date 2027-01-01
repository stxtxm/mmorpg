import { describe, it, expect } from 'vitest';
import {
  CAMPS, HAMLETS, OUTPOSTS, PATHS, POIS, SOLIDS, WORLD_RADIUS, ZONE_POLYS, pushOut,
} from '../server/src/geography';
import { NPCS, QUESTS, VILLAGE_SAFE_RADIUS, ZONES, npcById, zoneById } from '../server/src/gameplay';
import { MOB_TYPES } from '../server/src/mobs';
import { SPEED, applyMove } from '../server/src/movement';
import { EXPLORE_CELL, cellIndexAt, lockedAt, makeExploreGrid, pointInPolygon, zoneIdAt } from '../server/src/zones';

type P = readonly [number, number];
const d = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Distance d'un point à une ligne brisée. */
function toLine(x: number, z: number, line: ReadonlyArray<P>): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i += 1) {
    const [ax, az] = line[i - 1], vx = line[i][0] - ax, vz = line[i][1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)));
    best = Math.min(best, Math.hypot(x - ax - t * vx, z - az - t * vz));
  }
  return best;
}

/** Marche en ligne droite, cap corrigé à chaque pas (comme un bot) : secondes mises pour arriver, ou null s'il cale. */
function walk(from: { x: number; z: number }, to: { x: number; z: number; solid?: number }, dt: number, blocked?: (x: number, z: number) => boolean): number | null {
  const reach = (to.solid ?? 0) + 3.2, limit = (d(from, to) / SPEED) * 1.3 + 15;
  let pos = { x: from.x, z: from.z };
  for (let t = 0; t < limit; t += dt) {
    if (d(pos, to) <= reach) return t;
    pos = applyMove(pos, to.x - pos.x, to.z - pos.z, dt, SPEED, WORLD_RADIUS, blocked);
  }
  return null;
}

describe('géographie du monde', () => {
  it('polygones simples de zones : sans recouvrement, dans l’île, loin du village et des hameaux', () => {
    const zones = Object.entries(ZONE_POLYS);
    for (const [id, poly] of zones) {
      for (const [x, z] of poly) {
        expect(Math.hypot(x, z), id).toBeLessThan(WORLD_RADIUS - 6);
        for (const [other, q] of zones) if (other !== id) expect(pointInPolygon(x, z, q), `${id} entre dans ${other}`).toBe(false);
      }
      expect(toLine(0, 0, [...poly, poly[0]]), id).toBeGreaterThan(VILLAGE_SAFE_RADIUS);
      for (const h of HAMLETS) expect(pointInPolygon(h.x, h.z, poly) ? 0 : toLine(h.x, h.z, [...poly, poly[0]]), `${id} / ${h.id}`).toBeGreaterThan(h.r);
    }
  });

  it('camps : dans leur zone, à l’écart des avant-postes et entre eux, monstres du niveau de la zone', () => {
    expect(new Set(CAMPS.map((c) => c.id)).size).toBe(CAMPS.length);
    for (const c of CAMPS) {
      const poly = ZONE_POLYS[c.zone], zone = zoneById(c.zone)!;
      expect(pointInPolygon(c.x, c.z, poly), c.id).toBe(true);
      expect(toLine(c.x, c.z, [...poly, poly[0]]), c.id).toBeGreaterThanOrEqual(c.r);
      for (const o of OUTPOSTS) expect(d(o, c), `${c.id} / ${o.npc}`).toBeGreaterThanOrEqual(c.r + 8);
      for (const other of CAMPS) if (other !== c) expect(d(other, c), `${c.id} / ${other.id}`).toBeGreaterThanOrEqual(c.r + other.r + 2);
      for (const s of c.spawns) {
        const def = MOB_TYPES[s.type];
        expect(def, s.type).toBeDefined();
        expect(def.level, `${s.type} en ${c.zone}`).toBeGreaterThanOrEqual(zone.levelMin);
        expect(def.level, `${s.type} en ${c.zone}`).toBeLessThanOrEqual(zone.levelMax);
        if (def.elite) expect([c.spawns.length, s.count], `${c.id} : un repaire n'a qu'un occupant`).toEqual([1, 1]);
      }
    }
    // Tout type du catalogue a son camp, chaque zone a au moins une élite et un avant-poste DANS la zone.
    expect(new Set(CAMPS.flatMap((c) => c.spawns.map((s) => s.type)))).toEqual(new Set(Object.keys(MOB_TYPES)));
    for (const z of ZONES) {
      expect(z.spawns.some((s) => MOB_TYPES[s.type].elite), z.id).toBe(true);
      const post = OUTPOSTS.filter((o) => o.zone === z.id);
      expect(post, z.id).toHaveLength(1);
      expect(pointInPolygon(post[0].x, post[0].z, z.poly), post[0].npc).toBe(true);
      expect(npcById(post[0].npc)?.zone).toBe(z.id);
    }
  });

  it('lieux-dits : au centre de leur cellule, un par cellule ; la grille reste à 50 cellules de côté (sauvegardes)', () => {
    const grid = makeExploreGrid(ZONES, WORLD_RADIUS);
    expect(grid.n).toBe(50); // les profils stockent un bit par cellule
    const centre = (v: number): number => Math.abs(((v + WORLD_RADIUS) % EXPLORE_CELL) - EXPLORE_CELL / 2);
    for (const p of POIS) {
      expect(Math.max(centre(p.x), centre(p.z)), p.id).toBeLessThanOrEqual(3);
      expect(Math.hypot(p.x, p.z), p.id).toBeLessThan(WORLD_RADIUS - 14);
      expect(p.text.length, p.id).toBeLessThanOrEqual(95);
    }
    expect(new Set(POIS.map((p) => cellIndexAt(grid, p.x, p.z))).size).toBe(POIS.length);
    expect(new Set(POIS.map((p) => p.id)).size).toBe(POIS.length);
  });

  it('PNJ, routes et point d’apparition hors des obstacles ; PNJ espacés', () => {
    expect(pushOut(0, 0)).toEqual({ x: 0, z: 0 });
    for (const n of NPCS) {
      for (const s of SOLIDS) expect(d(n, s), n.id).toBeGreaterThan(s.r + 0.4);
      for (const o of NPCS) if (o !== n) expect(d(n, o), `${n.id} / ${o.id}`).toBeGreaterThan(3);
      expect(zoneIdAt(ZONES, n.x, n.z)).toBe(n.zone ?? null);
    }
    for (const s of SOLIDS) for (const path of PATHS) expect(toLine(s.x, s.z, path), JSON.stringify(s)).toBeGreaterThan(s.r + 0.5);
    for (const c of CAMPS) for (const s of SOLIDS) expect(d(c, s), c.id).toBeGreaterThan(s.r + 1);
  });

  it('un marcheur en ligne droite n’est jamais coincé, d’un PNJ à tout autre PNJ, lieu ou camp', () => {
    const goals = [...NPCS, ...POIS, ...CAMPS];
    for (const from of [{ id: 'apparition', x: 0, z: 0 }, ...NPCS]) {
      for (const to of goals) for (const dt of [0.05, 0.5]) expect(walk(from, to, dt), `${from.id} → ${to.id} (pas de ${dt} s)`).not.toBeNull();
    }
  });

  it('zones encore fermées : le village rejoint en ligne droite tout lieu ouvert, et inversement (le crochet d’un bot barré)', () => {
    const village = { x: 0, z: 0, solid: VILLAGE_SAFE_RADIUS - 3.2 };
    for (let n = 1; n <= ZONES.length; n += 1) {
      const open = ZONES.slice(0, n).map((z) => z.id), blocked = lockedAt(ZONES, open);
      for (const e of [...NPCS, ...POIS, ...CAMPS]) {
        if (blocked(e.x, e.z)) continue;
        expect(walk(village, e, 0.1, blocked), `${n} zones : village → ${e.id}`).not.toBeNull();
        expect(walk(e, village, 0.1, blocked), `${n} zones : ${e.id} → village`).not.toBeNull();
      }
    }
  });

  it('quêtes de visite : lieu connu, ouvert au niveau requis, et atteignable à pied avec les zones de ce niveau', () => {
    const quests = QUESTS.filter((q) => q.objectives.some((o) => o.kind === 'visit'));
    expect(quests.length).toBeGreaterThan(10);
    for (const q of quests) {
      const open = ZONES.filter((z) => z.levelMin <= q.minLevel!).map((z) => z.id);
      let at: { x: number; z: number } = npcById(q.giver)!;
      for (const o of q.objectives) {
        const poi = POIS.find((p) => p.id === o.target)!;
        expect(poi, `${q.id} → ${o.target}`).toBeDefined();
        expect(walk(at, poi, 0.05, lockedAt(ZONES, open)), `${q.id} → ${o.target}`).not.toBeNull();
        at = poi;
      }
      expect(walk(at, npcById(q.turnIn)!, 0.05, lockedAt(ZONES, open)), `${q.id} : retour`).not.toBeNull();
    }
  });
});
