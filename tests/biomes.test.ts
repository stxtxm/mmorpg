import { describe, it, expect } from 'vitest';
import { NPCS, ZONES } from '../server/src/gameplay';
import {
  BIOME_IDS, DECKS, OUTPOSTS, PATHS, POOLS, STREAM, WATER_LEVEL, ZONE_POLYS,
  biomeMix, deckHeight, groundColor, pathDistance, reliefHeight, type ZoneBiome,
} from '../client/src/biomes';

const SEED = 1337;
const R = 100;
const h = (x: number, z: number): number => reliefHeight(x, z, SEED, R);

// Les biomes recopient la géographie du serveur (zones et avant-postes) : une zone déplacée côté serveur sans
// le client ferait pousser la forêt au mauvais endroit, d'où la comparaison avec le catalogue réel.
describe('biomes alignés sur le contenu du serveur', () => {
  it('chaque zone du serveur a son biome, au même polygone', () => {
    for (const z of ZONES) expect(ZONE_POLYS[z.id as ZoneBiome], z.id).toEqual(z.poly);
  });

  it('chaque PNJ d’avant-poste du serveur est à sa place dans OUTPOSTS, et inversement', () => {
    for (const npc of NPCS.filter((n) => Math.hypot(n.x, n.z) > 15)) {
      const o = OUTPOSTS.find((p) => p.npc === npc.id);
      expect(o, npc.id).toBeDefined();
      expect([o!.x, o!.z], npc.id).toEqual([npc.x, npc.z]);
    }
    for (const o of OUTPOSTS) {
      const npc = NPCS.find((n) => n.id === o.npc);
      if (npc) expect([npc.x, npc.z], o.npc).toEqual([o.x, o.z]);
    }
  });

  it('chaque sentier part d’une porte ou d’un sentier et chaque avant-poste est desservi', () => {
    for (const o of OUTPOSTS) expect(pathDistance(o.x, o.z), o.npc).toBeLessThan(0.01);
    for (const line of PATHS) expect(pathDistance(line[0][0], line[0][1]), String(line[0])).toBeLessThan(0.01);
  });
});

describe('relief', () => {
  it('le village est plat (place, maisons, PNJ)', () => {
    for (const [x, z] of [[0, 0], [6.4, -8.6], [-9.2, 7.6], [5.5, -6], [-5, -6], [10.4, -3.8], [0, -14]]) expect(h(x, z)).toBe(0);
  });

  it('mares et ruisseau descendent sous l’eau ; les avant-postes restent au sec', () => {
    for (const p of POOLS) expect(h(p.x, p.z)).toBeLessThan(WATER_LEVEL - 0.2);
    for (const [x, z] of STREAM.slice(1, -1)) expect(h(x, z), `${x},${z}`).toBeLessThan(WATER_LEVEL - 0.1);
    for (const o of OUTPOSTS) expect(h(o.x, o.z), o.npc).toBeGreaterThan(WATER_LEVEL + 0.1);
  });

  it('le marais est en partie inondé, pas les autres zones hors mare et ruisseau', () => {
    const wet: Record<string, [number, number]> = {};
    for (let x = -100; x <= 100; x += 2) {
      for (let z = -100; z <= 100; z += 2) {
        const mix = biomeMix(x, z);
        const id = BIOME_IDS.reduce((a, b) => (mix[b] > mix[a] ? b : a));
        const w = (wet[id] ??= [0, 0]);
        w[1]++;
        if (h(x, z) < WATER_LEVEL) w[0]++;
      }
    }
    const share = (id: string): number => wet[id][0] / wet[id][1];
    expect(share('marais')).toBeGreaterThan(0.08);
    expect(share('marais')).toBeLessThan(0.45);
    for (const id of ['bois-sombres', 'landes', 'falaises', 'cretes']) expect(share(id), id).toBe(0);
  });

  it('Crêtes et Falaises s’élèvent au-dessus de la prairie', () => {
    const mean = (pts: Array<[number, number]>): number => pts.reduce((s, [x, z]) => s + h(x, z), 0) / pts.length;
    const grid = (x0: number, z0: number): Array<[number, number]> => [-6, 0, 6].flatMap((dx) => [-6, 0, 6].map((dz) => [x0 + dx, z0 + dz] as [number, number]));
    expect(mean(grid(52, -58))).toBeGreaterThan(2.5);
    expect(mean(grid(-50, 40))).toBeGreaterThan(1);
  });

  it('pont et ponton : on marche sur le plancher, au-dessus de l’eau et du terrain', () => {
    for (const d of DECKS) {
      const s = Math.sin(d.rot), c = Math.cos(d.rot);
      for (const f of [-0.45, -0.2, 0, 0.2, 0.45]) {
        const x = d.x + s * f * d.len, z = d.z + c * f * d.len;
        expect(deckHeight(x, z)).toBeGreaterThan(WATER_LEVEL);
        expect(deckHeight(x, z) + 0.05).toBeGreaterThan(h(x, z));
      }
      expect(deckHeight(d.x + c * d.width, d.z - s * d.width)).toBe(-Infinity); // hors du plancher
    }
  });
});

describe('teintes', () => {
  it('chaque zone a sa couleur dominante, distincte de la prairie', () => {
    const at = (x: number, z: number): [number, number, number] => groundColor(x, z, h(x, z), SEED, R);
    const prairie = at(40, 5);
    const luma = (c: number[]): number => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    const [lr, lg, lb] = at(-75, -2); // Landes : bruyère, plus violette (bleu ≥ vert)
    expect(lb).toBeGreaterThanOrEqual(lg - 0.02);
    expect(lr).toBeGreaterThan(prairie[0]);
    expect(luma(at(52, -58))).toBeGreaterThan(0.6); // Crêtes enneigées
    expect(luma(at(-55, -55))).toBeLessThan(luma(prairie)); // Bois sombre
    const [fr, fg] = at(-50, 40); // Falaises : ocre ou roche, rouge ≥ vert
    expect(fr).toBeGreaterThanOrEqual(fg);
    expect(at(-19.3, -0.5)[0]).toBeGreaterThan(at(-19.3, -6)[0]); // sentier de terre plus brun que l’herbe voisine
  });
});
