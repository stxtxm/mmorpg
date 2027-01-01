import { afterAll, describe, expect, it } from 'vitest';
import { nullScene } from './null-scene';
import { deckHeight, reliefHeight } from '../client/src/biomes';
import { mason } from '../client/src/decor';
import { CAMPS, DECKS, OUTPOSTS, POIS, WATER_LEVEL } from '../client/src/geography';
import { SITES, type Site } from '../client/src/places';
import { SHORTCUTS } from '../client/src/shortcuts';
import { buildVillage } from '../client/src/village';

const SEED = 1337;
const scene = nullScene();
afterAll(() => scene.getEngine().dispose());

/** Sommets d'un lieu, relatifs à son centre (y : au-dessus du sol du centre), et ses triangles. */
const cache = new Map<string, Float32Array>(), triangles = new Map<string, ArrayLike<number>>();
function shape(s: Site): Float32Array {
  const hit = cache.get(s.id);
  if (hit) return hit;
  const y = reliefHeight(s.x, s.z, SEED), m = mason(1, { x: s.x, y, z: s.z });
  m.work(() => s.carve(m, (dx, dz) => reliefHeight(s.x + dx, s.z + dz, SEED) - y));
  const mesh = m.build(scene, s.id), p = Float32Array.from(mesh.getVerticesData('position') ?? []);
  triangles.set(s.id, mesh.getIndices() ?? []);
  for (let i = 0; i < p.length; i += 3) { p[i] -= s.x; p[i + 1] -= y; p[i + 2] -= s.z; }
  cache.set(s.id, p);
  return p;
}
/** Point le plus haut du lieu à la verticale de (x, z), sous `ceiling`. */
function topAt(s: Site, x: number, z: number, ceiling: number): number {
  const p = shape(s), t = triangles.get(s.id)!;
  let top = -Infinity;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3, det = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
    if (Math.abs(det) < 1e-9) continue;
    const u = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (z - p[c + 2])) / det, v = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (z - p[c + 2])) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const y = u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1];
    if (y < ceiling) top = Math.max(top, y);
  }
  return top;
}
const VAST = ['cathedrale-sans-toit', 'ossements-du-dragon', 'epave-marie-grise'];

describe('décor des lieux', () => {
  it('donne un décor à chaque lieu-dit, avant-poste, camp, passage et plancher', () => {
    expect(new Set(SITES.map((s) => s.id)).size).toBe(SITES.length);
    expect(SITES).toHaveLength(POIS.length + OUTPOSTS.length + CAMPS.length + SHORTCUTS.length * 2 + DECKS.length);
    for (const s of SITES) expect(shape(s).length, s.id).toBeGreaterThan(300);
  }, 30_000); // taille tous les lieux : 5 s ne suffisent pas toujours sur une machine chargée

  it('tient dans son budget de sommets et dans son terrain', () => {
    const posts = new Set(OUTPOSTS.map((o) => `${o.x},${o.z}`)), camps = new Set(CAMPS.map((c) => c.id));
    for (const s of SITES) {
      const p = shape(s), budget = s.id === 'cathedrale-sans-toit' ? 14000 : camps.has(s.id) ? 1200 : posts.has(`${s.x},${s.z}`) ? 3000 : 6000;
      expect(p.every(Number.isFinite), s.id).toBe(true);
      expect(p.length / 3, s.id).toBeLessThanOrEqual(budget);
      let far = 0;
      for (let i = 0; i < p.length; i += 3) far = Math.max(far, Math.hypot(p[i], p[i + 2]));
      expect(far, s.id).toBeLessThanOrEqual(VAST.includes(s.id) ? 24 : 20);
    }
  });

  it('ne laisse rien flotter : toute pièce de plus de 50 cm touche le sol ou une autre pièce', () => {
    for (const s of [{ id: 'village', x: 0, z: 0, carve: buildVillage }, ...SITES]) {
      const p = shape(s), t = triangles.get(s.id)!, link = Array.from({ length: p.length / 3 }, (_, i) => i), seen = new Map<string, number>();
      const root = (i: number): number => { while (link[i] !== i) i = link[i] = link[link[i]]; return i; };
      const join = (a: number, b: number): void => { link[root(a)] = root(b); };
      // Une pièce : des triangles qui partagent leurs sommets (à 5 mm près). On n'en garde que la boîte [min x, y, z, max x, y, z].
      for (let i = 0; i < link.length; i++) {
        const k = [0, 1, 2].map((a) => Math.round(p[i * 3 + a] * 200)).join();
        if (seen.has(k)) join(i, seen.get(k)!); else seen.set(k, i);
      }
      for (let i = 0; i < t.length; i += 3) { join(t[i], t[i + 1]); join(t[i + 1], t[i + 2]); }
      const boxes = new Map<number, number[]>();
      for (let i = 0; i < link.length; i++) {
        const r = root(i), b = boxes.get(r) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (const a of [0, 1, 2]) { b[a] = Math.min(b[a], p[i * 3 + a]); b[a + 3] = Math.max(b[a + 3], p[i * 3 + a]); }
        boxes.set(r, b);
      }
      const base = reliefHeight(s.x, s.z, SEED), ground = (x: number, z: number): number => Math.max(reliefHeight(s.x + x, s.z + z, SEED), WATER_LEVEL) - base;
      const grounded = (b: number[]): boolean => [b[0], (b[0] + b[3]) / 2, b[3]].some((x) => [b[2], (b[2] + b[5]) / 2, b[5]].some((z) => b[1] - ground(x, z) < 0.25));
      const touch = (a: number[], b: number[]): boolean => [0, 1, 2].every((k) => a[k] <= b[k + 3] + 0.12 && b[k] <= a[k + 3] + 0.12);
      let loose = [...boxes.values()];
      const held = loose.filter(grounded);
      loose = loose.filter((b) => !held.includes(b));
      for (const h of held) loose = loose.filter((b) => !touch(h, b) || !held.push(b));
      expect(loose.filter((b) => Math.max(b[3] - b[0], b[5] - b[2]) > 0.5).map((b) => b.map((v) => +v.toFixed(1))), s.id).toEqual([]);
    }
  }, 30_000);

  it('laisse la place du PNJ libre au centre des avant-postes', () => {
    for (const o of OUTPOSTS) {
      const p = shape(SITES.find((s) => s.x === o.x && s.z === o.z)!);
      let near = Infinity;
      for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0.3 && p[i + 1] < 1.8) near = Math.min(near, Math.hypot(p[i], p[i + 2]));
      expect(near, o.npc).toBeGreaterThan(1.2);
    }
  });

  it('pose le dessus des planchers à la hauteur où l’on marche', () => {
    for (const d of DECKS) {
      const s = SITES.find((q) => q.x === d.x && q.z === d.z && q.id.startsWith('plancher'))!, base = reliefHeight(d.x, d.z, SEED);
      const sin = Math.sin(d.rot), cos = Math.cos(d.rot);
      for (const t of [-0.94, 0, 0.94]) {
        // Écart médian sur la largeur : un joint entre deux planches ou un bouquet posé ne compte pas
        const gaps = [-0.36, -0.24, -0.12, 0, 0.12, 0.24, 0.36].map((k) => {
          const along = t * (d.len / 2) + k * 0.4, across = k * d.width, x = sin * along + cos * across, z = cos * along - sin * across, want = deckHeight(d.x + x, d.z + z) - base;
          return Math.abs(topAt(s, x, z, want + 0.6) - want);
        }).sort((a, b) => a - b);
        expect(gaps[3], `${s.id} à ${t}`).toBeLessThan(0.12);
      }
    }
  });
});
