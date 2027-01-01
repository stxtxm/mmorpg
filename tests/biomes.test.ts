import { describe, it, expect } from 'vitest';
import { BIOME_IDS, biomeMix, deckHeight, groundColor, pathDistance, reliefHeight, underwater, type BiomeId } from '../client/src/biomes';
import { CAMPS, DECKS, HAMLETS, OUTPOSTS, PATHS, POIS, POOLS, STREAM, VILLAGE_HOUSES, WATER_LEVEL, WORLD_RADIUS } from '../client/src/geography';

const SEED = 1337;
const h = (x: number, z: number): number => reliefHeight(x, z, SEED);
const biomeAt = (x: number, z: number): BiomeId => { const mix = biomeMix(x, z); return BIOME_IDS.reduce((a, b) => (mix[b] > mix[a] ? b : a)); };
const mean = (points: ReadonlyArray<{ x: number; z: number }>): number => points.reduce((s, p) => s + h(p.x, p.z), 0) / points.length;

describe('biomes', () => {
  it('les poids font 1 partout, et chaque camp est dans le biome de sa zone', () => {
    for (let x = -290; x <= 290; x += 37) for (let z = -290; z <= 290; z += 37) expect(Object.values(biomeMix(x, z)).reduce((a, b) => a + b), `${x},${z}`).toBeCloseTo(1, 6);
    for (const c of CAMPS) expect(biomeAt(c.x, c.z), c.id).toBe(c.zone);
  });

  it('le réseau de routes est d’un seul tenant et dessert le village, le hameau et les avant-postes', () => {
    for (const line of PATHS) {
      const others = PATHS.filter((l) => l !== line);
      const joins = [line[0], line[line.length - 1]].some(([x, z]) => Math.hypot(x, z) < 20 || others.some((l) => l.some(([a, b]) => Math.hypot(a - x, b - z) < 1)));
      expect(joins, String(line[0])).toBe(true);
    }
    for (const p of [{ x: 0, z: 0 }, ...HAMLETS, ...OUTPOSTS]) expect(pathDistance(p.x, p.z), `${p.x},${p.z}`).toBeLessThan(7);
  });
});

describe('relief', () => {
  it('le village est plat', () => {
    expect(h(0, 0)).toBe(0);
    for (const b of VILLAGE_HOUSES) expect(Math.abs(h(b.x, b.z))).toBeLessThan(0.1);
  });

  it('étangs et rivière descendent sous l’eau ; avant-postes, camps et lieux-dits restent au sec (la statue est engloutie)', () => {
    for (const p of POOLS) expect(h(p.x, p.z)).toBeLessThan(WATER_LEVEL - 0.2);
    expect(STREAM.filter(([x, z]) => underwater(h(x, z))).length).toBeGreaterThan(STREAM.length * 0.7);
    for (const p of [...OUTPOSTS, ...CAMPS, ...POIS.filter((q) => !['pont', 'ponton', 'statue'].includes(q.kind))]) expect(h(p.x, p.z), JSON.stringify(p)).toBeGreaterThan(WATER_LEVEL + 0.1);
  });

  it('le marais est en partie inondé, pas les autres régions ; la mer entoure l’île', () => {
    const wet = {} as Record<BiomeId, [number, number]>;
    for (let x = -200; x <= 200; x += 4) {
      for (let z = -200; z <= 200; z += 4) {
        if (Math.hypot(x, z) > 200) continue;
        const w = (wet[biomeAt(x, z)] ??= [0, 0]);
        w[1]++;
        if (underwater(h(x, z))) w[0]++;
      }
    }
    const share = (id: BiomeId): number => wet[id][0] / wet[id][1];
    expect(share('marais')).toBeGreaterThan(0.08);
    expect(share('marais')).toBeLessThan(0.45);
    for (const id of ['lisiere', 'bois-sombres', 'landes', 'falaises', 'cretes', 'ruines'] as const) expect(share(id), id).toBeLessThan(0.08); // la rivière et ses étangs
    for (let a = 0; a < 40; a++) expect(underwater(h(Math.cos(a) * (WORLD_RADIUS + 22), Math.sin(a) * (WORLD_RADIUS + 22)))).toBe(true);
  });

  it('Crêtes et Falaises dominent la Lisière', () => {
    const camps = (zone: string) => CAMPS.filter((c) => c.zone === zone);
    expect(mean(camps('cretes'))).toBeGreaterThan(mean(camps('lisiere')) + 3);
    expect(mean(camps('falaises'))).toBeGreaterThan(mean(camps('lisiere')) + 1.5);
  });

  it('ponts et pontons : on marche sur le plancher, au-dessus de l’eau et du terrain', () => {
    for (const d of DECKS) {
      const s = Math.sin(d.rot), c = Math.cos(d.rot);
      for (const f of [-0.45, -0.2, 0, 0.2, 0.45]) {
        const x = d.x + s * f * d.len, z = d.z + c * f * d.len;
        expect(deckHeight(x, z)).toBeGreaterThan(WATER_LEVEL);
        expect(deckHeight(x, z) + 0.05).toBeGreaterThan(h(x, z));
      }
      expect([-0.49, 0, 0.49].some((f) => underwater(h(d.x + s * f * d.len, d.z + c * f * d.len))), `${d.x},${d.z} mène à l’eau`).toBe(true);
      expect(deckHeight(d.x + c * d.width, d.z - s * d.width)).toBe(-Infinity); // hors du plancher
    }
  });
});

describe('teintes', () => {
  it('chaque région a sa couleur dominante', () => {
    const tint = (zone: string): [number, number, number] => {
      const list = CAMPS.filter((c) => c.zone === zone).map((c) => groundColor(c.x, c.z, h(c.x, c.z), SEED));
      return [0, 1, 2].map((k) => list.reduce((s, c) => s + c[k], 0) / list.length) as [number, number, number];
    };
    const luma = (c: number[]): number => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    const meadow = tint('lisiere');
    expect(meadow[1]).toBeGreaterThan(Math.max(meadow[0], meadow[2]) * 1.1); // herbe
    expect(luma(tint('cretes'))).toBeGreaterThan(luma(meadow) * 1.4); // neige
    expect(luma(tint('bois-sombres'))).toBeLessThan(luma(meadow)); // sous-bois
    expect(tint('landes')[2] / tint('landes')[1]).toBeGreaterThan(meadow[2] / meadow[1]); // bruyère
    expect(tint('falaises')[0]).toBeGreaterThan(tint('falaises')[1] * 0.98); // ocre
  });
});
