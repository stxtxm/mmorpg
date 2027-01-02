import { describe, it, expect } from 'vitest';
import { CAMPS, HAMLETS, OUTPOSTS, PATHS, POIS, WORLD_RADIUS, ZONE_POLYS } from '../server/src/geography';
import { NPCS, QUESTS, VILLAGE_SAFE_RADIUS, ZONES, npcById, zoneById } from '../server/src/gameplay';
import { MOB_TYPES } from '../server/src/mobs';
import { SPEED, applyMove, skirt } from '../server/src/movement';
import { freeSpot, isFree } from '../server/src/solids';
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

/** À quelle distance on y est : à portée de voix d'un PNJ, dans la cellule d'un lieu, dans un camp. */
const reachOf = (to: { id: string; r?: number }): number => (to.id.startsWith('npc') ? 3.4 : Math.min(6, to.r ?? 6));

/** Marche d'un bot, droit au but en contournant ce qui le barre : secondes mises pour arriver, ou null s'il cale. */
function walk(from: { x: number; z: number }, to: { x: number; z: number }, reach: number, blocked?: (x: number, z: number) => boolean): number | null {
  const dt = 0.05, limit = (d(from, to) / SPEED) * 2 + 30;
  let pos = freeSpot(from.x, from.z), turn = 0;
  for (let t = 0; t < limit; t += dt) {
    const far = d(pos, to);
    if (far <= reach) return t;
    ({ turn, ...pos } = skirt(pos, (to.x - pos.x) / far, (to.z - pos.z) / far, SPEED * dt, turn, (dx, dz) => applyMove(pos, dx, dz, dt, SPEED, WORLD_RADIUS, blocked)));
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

  it('point d’apparition libre, routes dégagées, PNJ abordables et espacés', () => {
    expect(isFree(0, 0)).toBe(true);
    for (const n of NPCS) {
      const near = freeSpot(n.x, n.z);
      expect(d(near, n), n.id).toBeLessThan(1.1);
      for (const o of NPCS) if (o !== n) expect(d(n, o), `${n.id} / ${o.id}`).toBeGreaterThan(3);
      expect(zoneIdAt(ZONES, n.x, n.z)).toBe(n.zone ?? null);
    }
    for (const path of PATHS) {
      for (let i = 1; i < path.length; i += 1) {
        const [ax, az] = path[i - 1], [bx, bz] = path[i], n = Math.ceil(Math.hypot(bx - ax, bz - az));
        for (let k = 0; k <= n; k += 1) {
          const at = { x: ax + ((bx - ax) * k) / n, z: az + ((bz - az) * k) / n };
          expect(d(freeSpot(at.x, at.z), at), `route en ${at.x.toFixed(0)}, ${at.z.toFixed(0)}`).toBeLessThan(1.6);
        }
      }
    }
  });

  it('un bot arrive toujours, d’un PNJ à tout autre PNJ, lieu ou camp', () => {
    for (const from of [{ id: 'apparition', x: 0, z: 0 }, ...NPCS]) {
      for (const to of [...NPCS, ...POIS, ...CAMPS]) expect(walk(from, to, reachOf(to)), `${from.id} → ${to.id}`).not.toBeNull();
    }
  });

  it('zones encore fermées : du village à tout lieu ouvert, et inversement (le crochet d’un bot barré)', () => {
    const village = { x: 0, z: 0 };
    for (let n = 1; n <= ZONES.length; n += 1) {
      const blocked = lockedAt(ZONES, ZONES.slice(0, n).map((z) => z.id));
      for (const e of [...NPCS, ...POIS, ...CAMPS]) {
        if (blocked(e.x, e.z)) continue;
        expect(walk(village, e, reachOf(e), blocked), `${n} zones : village → ${e.id}`).not.toBeNull();
        expect(walk(e, village, VILLAGE_SAFE_RADIUS, blocked), `${n} zones : ${e.id} → village`).not.toBeNull();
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
        expect(walk(at, poi, 6, lockedAt(ZONES, open)), `${q.id} → ${o.target}`).not.toBeNull();
        at = poi;
      }
      expect(walk(at, npcById(q.turnIn)!, 3.4, lockedAt(ZONES, open)), `${q.id} : retour`).not.toBeNull();
    }
  });
});
