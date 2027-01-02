// Fabrique de `solids-data.ts` : ce qui arrête un corps est tiré du décor réellement taillé (village, hameaux, lieux,
// camps), et les arbres sont plantés une fois pour toutes. Ce qui se voit est solide, ce qui est solide se voit.
import { biomeMix, deckHeight, groundLook, pathDistance, pickBiome, reliefHeight, type BiomeId } from '../client/src/biomes';
import { mason, type Mason } from '../client/src/decor';
import { SPECIES, type SpeciesId } from '../client/src/flora';
import { CAMPS, DECKS, HAMLETS, OUTPOSTS, POIS, WATER_LEVEL } from '../client/src/geography';
import { SITES } from '../client/src/places';
import { SHORTCUTS } from '../client/src/shortcuts';
import { BODY, TRUNKS } from '../client/src/solids';
import { fbm, hash2, hypot, smoothstep } from '../client/src/textures';
import { buildHamlet, buildVillage } from '../client/src/village';
import { WORLD_SEED as SEED } from '../client/src/world';
import { NPCS } from '../server/src/gameplay';
import { nullScene } from './null-scene';

type Pt = readonly [number, number];
/** [x, z, rayon] ou [x, z, demi-longueur, demi-largeur, angle], en unités et radians. */
type Shape = number[];

// Seule compte la matière entre `LOW` et `HIGH` : ni les marches, ni les linteaux. On enjambe aussi les choux et les cailloux.
const LOW = 0.3, HIGH = 0.9;
const stepOver = (height: number, area: number): boolean => height < (area < 0.06 ? 0.7 : 0.45);
const floorAt = (x: number, z: number): number => Math.max(reliefHeight(x, z, SEED), deckHeight(x, z), WATER_LEVEL - 0.45);

function hull(points: readonly Pt[]): Pt[] {
  const half = (list: readonly Pt[]): Pt[] => {
    const out: Pt[] = [];
    for (const p of list) {
      for (let n = out.length; n > 1 && (out[n - 1][0] - out[n - 2][0]) * (p[1] - out[n - 2][1]) <= (out[n - 1][1] - out[n - 2][1]) * (p[0] - out[n - 2][0]); n = out.length) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return [...half(sorted), ...half(sorted.reverse())];
}
const areaOf = (h: readonly Pt[]): number => Math.abs(h.reduce((sum, p, i) => { const q = h[(i + 1) % h.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

/** Plus petit rectangle qui contient l'enveloppe `h`, ou un rond de même surface si elle est arrondie. */
function fit(h: readonly Pt[]): Shape {
  let box: Shape = [], least = Infinity;
  h.forEach((p, i) => {
    const q = h[(i + 1) % h.length], a = Math.atan2(q[1] - p[1], q[0] - p[0]), c = Math.cos(a), s = Math.sin(a);
    const us = h.map(([x, z]) => x * c + z * s), vs = h.map(([x, z]) => z * c - x * s);
    const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
    if ((u1 - u0) * (v1 - v0) >= least) return;
    least = (u1 - u0) * (v1 - v0);
    box = [((u0 + u1) * c - (v0 + v1) * s) / 2, ((u0 + u1) * s + (v0 + v1) * c) / 2, (u1 - u0) / 2, (v1 - v0) / 2, a];
  });
  const long = Math.max(box[2], box[3]), short = Math.min(box[2], box[3]), area = areaOf(h);
  return long < 0.2 || (area < least * 0.86 && long < short * 1.35) ? [box[0], box[1], Math.sqrt(area / Math.PI)] : box;
}
const sizeOf = (s: Shape): number => (s.length === 3 ? Math.PI * s[2] ** 2 : 4 * s[2] * s[3]);
const outline = ([x, z, w, d, a]: Shape): Pt[] => (a === undefined
  ? Array.from({ length: 8 }, (_, i) => [x + Math.cos(i * 0.785) * w, z + Math.sin(i * 0.785) * w] as const)
  : [[w, d], [w, -d], [-w, d], [-w, -d]].map(([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), z + u * Math.sin(a) + v * Math.cos(a)] as const));
/** Le point est-il dans `s`, à `pad` près ? */
const covers = ([x, z, w, d, a]: Shape, [px, pz]: Pt, pad = 0.15): boolean => {
  const dx = px - x, dz = pz - z;
  return a === undefined ? Math.hypot(dx, dz) < w + pad : Math.abs(dx * Math.cos(a) + dz * Math.sin(a)) < w + pad && Math.abs(dz * Math.cos(a) - dx * Math.sin(a)) < d + pad;
};

const scene = nullScene();
const PIECES = ['box', 'beam', 'cyl', 'tube', 'gable', 'rock', 'roof', 'hip', 'face', 'pane', 'fire', 'flame'] as const;

/** Empreintes d'un lieu : chaque pièce coupée à hauteur de jambe, sans celles que cache une plus grande. */
function carved(x: number, z: number, carve: Site['carve']): Shape[] {
  const y = reliefHeight(x, z, SEED), m = mason(Math.abs(Math.round(x * 131 + z * 17)) + 1, { x, y, z });
  const pieces: Array<{ from: number; to: number }> = [];
  for (const name of PIECES) {
    const make = m[name] as (...args: unknown[]) => void;
    Object.assign(m, { [name]: (...args: unknown[]) => {
      const from = m.vertices();
      make(...args);
      const to = m.vertices();
      if (name !== 'tube') { pieces.push({ from, to }); return; }
      // Un tube (arche, côte, corde) se coupe tronçon par tronçon : on passe dessous.
      const ring = (to - from) / (args[0] as unknown[]).length;
      for (let i = from; i < to - ring; i += ring) pieces.push({ from: i, to: i + 2 * ring });
    } });
  }
  m.work(() => carve(m, (dx, dz) => reliefHeight(x + dx, z + dz, SEED) - y));
  const mesh = m.build(scene, 'lieu'), p = mesh.getVerticesData('position')!, idx = mesh.getIndices()!;
  let t = 0;
  const shapes = pieces.sort((a, b) => a.from - b.from).flatMap(({ from, to }) => {
    let mx = 0, mz = 0, top = -Infinity;
    for (let i = from; i < to; i++) { mx += p[i * 3]; mz += p[i * 3 + 2]; top = Math.max(top, p[i * 3 + 1]); }
    const floor = floorAt(mx / (to - from), mz / (to - from)), cut: Pt[] = [];
    while (idx[t] >= from && t > 0) t -= 3; // un tronçon partage un anneau avec le précédent
    for (; t < idx.length && idx[t] < to; t += 3) {
      if (idx[t] < from || Math.max(idx[t + 1], idx[t + 2]) >= to) continue;
      for (let e = 0; e < 3; e++) {
        const a = idx[t + e] * 3, b = idx[t + (e + 1) % 3] * 3, ya = p[a + 1] - floor, yb = p[b + 1] - floor;
        if (ya >= LOW && ya <= HIGH) cut.push([p[a], p[a + 2]]);
        for (const h of [LOW, HIGH]) if ((ya - h) * (yb - h) < 0) { const k = (h - ya) / (yb - ya); cut.push([p[a] + (p[b] - p[a]) * k, p[a + 2] + (p[b + 2] - p[a + 2]) * k]); }
      }
    }
    const h = hull(cut), area = h.length > 2 ? areaOf(h) : 0;
    return area > 0.004 && !stepOver(top - floor, area) ? [fit(h)] : [];
  });
  mesh.dispose();
  const kept: Shape[] = [];
  for (const s of shapes.sort((a, b) => sizeOf(b) - sizeOf(a))) if (!kept.some((k) => outline(s).every((q) => covers(k, q)))) kept.push(s);
  return kept;
}
type Site = (typeof SITES)[number];

/** Recoins sans issue (enclos, tour murée) : comblés, pour que personne n'y apparaisse ni n'y reste. */
function pockets(shapes: readonly Shape[]): Shape[] {
  const step = 0.1, reach = (s: Shape): number => (s.length === 3 ? s[2] : Math.hypot(s[2], s[3])) + 1;
  const x0 = Math.min(...shapes.map((s) => s[0] - reach(s))), z0 = Math.min(...shapes.map((s) => s[1] - reach(s)));
  const w = Math.ceil((Math.max(...shapes.map((s) => s[0] + reach(s))) - x0) / step), d = Math.ceil((Math.max(...shapes.map((s) => s[1] + reach(s))) - z0) / step);
  const at = (i: number): Pt => [x0 + (i % w) * step, z0 + Math.floor(i / w) * step];
  const open = new Uint8Array(w * d).fill(1);
  for (const s of shapes) {
    const r = Math.ceil(reach(s) / step), i = Math.round((s[0] - x0) / step), j = Math.round((s[1] - z0) / step);
    for (let b = Math.max(0, j - r); b < Math.min(d, j + r); b++) for (let a = Math.max(0, i - r); a < Math.min(w, i + r); a++) if (covers(s, at(b * w + a), BODY)) open[b * w + a] = 0;
  }
  const flood = (start: number): Pt[] => {
    const queue = [start];
    open[start] = 0;
    for (const i of queue) for (const j of [i % w ? i - 1 : i, (i + 1) % w ? i + 1 : i, i - w, i + w]) if (open[j]) { open[j] = 0; queue.push(j); }
    return queue.map(at);
  };
  flood(0);
  const out: Shape[] = [];
  for (let i = 0; i < open.length; i++) {
    if (!open[i]) continue;
    const cells = flood(i), h = hull(cells);
    out.push(h.length > 2 ? fit(h) : [...cells[cells.length >> 1], step]);
  }
  return out;
}

function footprints(woods: Record<string, Shape[]>): Record<string, Shape[]> {
  const out: Record<string, Shape[]> = { village: carved(0, 0, (m: Mason) => buildVillage(m)) };
  HAMLETS.forEach((h, k) => { out[h.id] = carved(h.x, h.z, (m: Mason) => buildHamlet(m, k)); });
  for (const s of SITES) out[s.id] = [...carved(s.x, s.z, s.carve), ...(s.trees ?? []).flatMap((t) => trunk(t.species, s.x + t.dx, s.z + t.dz, t.scale))];
  // Un rocher ou un arbre voisin peut fermer un recoin : il compte aussi.
  const trunks = Object.entries(woods).flatMap(([id, list]) => list.flatMap(([x, z, size]) => trunk(id as SpeciesId, x, z, size)));
  for (const shapes of Object.values(out)) shapes.push(...pockets([...shapes, ...trunks.filter((t) => shapes.some((s) => Math.hypot(s[0] - t[0], s[1] - t[1]) < 4))]));
  out.personnages = NPCS.map((n) => [n.x, n.z, BODY]);
  return out;
}
/** Pied d'un arbre : un rond, sauf le tronc couché, orienté comme le dessine flora.ts. */
function trunk(id: SpeciesId, x: number, z: number, size: number): Shape[] {
  if (id === 'tronc-couche') return [[x, z, 1.8 * size, 0.34 * size, -hash2(x, z, SEED + 72) * Math.PI * 2]];
  return TRUNKS[id] ? [[x, z, TRUNKS[id] * size]] : [];
}

// ── Arbres et rochers ───────────────────────────────────────────────────────────────────────────────────────────

/** Ce qui pousse dans chaque région : [espèce, poids], densité en clairière puis en bosquet (le sous-bois : flora.ts). */
const WOODS: Record<BiomeId, { trees: ReadonlyArray<readonly [SpeciesId, number]>; open: number; grove: number }> = {
  prairie: { trees: [['chene', 5], ['bouleau', 2], ['buisson', 3], ['rocher', 1.1]], open: 0.035, grove: 0.6 },
  lisiere: { trees: [['bouleau', 5], ['roux', 3], ['chene', 2], ['buisson', 3], ['souche', 0.5]], open: 0.12, grove: 0.62 },
  'bois-sombres': { trees: [['sapin', 9], ['chene', 1.6], ['arbre-mort', 0.6], ['souche', 0.6], ['tronc-couche', 0.6], ['rocher', 0.5]], open: 0.24, grove: 0.62 },
  landes: { trees: [['ajonc', 8], ['rocher', 1.2], ['aiguille', 0.5], ['pin', 0.7], ['arbre-mort', 0.4]], open: 0.1, grove: 0.82 },
  falaises: { trees: [['pin', 5], ['rocher', 3], ['aiguille', 1.4], ['buisson', 1.4]], open: 0.09, grove: 0.42 },
  marais: { trees: [['saule', 5], ['arbre-mort', 2.4], ['buisson', 1.4], ['tronc-couche', 0.8]], open: 0.1, grove: 0.45 },
  cretes: { trees: [['sapin-neige', 7], ['rocher', 1.7], ['aiguille', 0.7], ['arbre-mort', 0.3]], open: 0.06, grove: 0.6 },
  ruines: { trees: [['arbre-mort', 5], ['buisson', 1], ['rocher', 1.6], ['aiguille', 0.6]], open: 0.07, grove: 0.34 },
};
/** Lieux dégagés : [x, z, rayon sans arbre]. */
const CLEAR: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 18.5],
  ...HAMLETS.map((h) => [h.x, h.z, h.r + 3] as const),
  ...OUTPOSTS.map((o) => [o.x, o.z, 9] as const),
  ...POIS.map((p) => [p.x, p.z, p.kind === 'cathedrale' ? 15 : p.kind === 'epave' ? 14 : p.kind === 'ossements' ? 13 : 9] as const),
  ...CAMPS.map((c) => [c.x, c.z, Math.max(8, c.r * 0.8)] as const),
  ...SHORTCUTS.flatMap((s) => [s.a, s.b]).map((e) => [e.x, e.z, 8] as const),
  ...DECKS.map((d) => [d.x, d.z, d.len / 2 + 2] as const),
];
const STEP = 4.2;
const round = (v: number, digits: number): number => Number(v.toFixed(digits));

function plants(): Record<string, Shape[]> {
  const out: Record<string, Shape[]> = {};
  const ground = (x: number, z: number): number => reliefHeight(x, z, SEED), n = Math.ceil(304 / STEP);
  for (let gx = -n; gx <= n; gx++) {
    for (let gz = -n; gz <= n; gz++) {
      const r = (k: number): number => hash2(gx, gz, SEED + 60 + k);
      const x = round((gx + (r(0) - 0.5) * 0.95) * STEP, 1), z = round((gz + (r(1) - 0.5) * 0.95) * STEP, 1), y = ground(x, z);
      if (x * x + z * z > 304 * 304 || y < WATER_LEVEL + 0.3 || pathDistance(x, z, 5) <= 3.4 || CLEAR.some((c) => hypot(x - c[0], z - c[1]) < c[2])) continue;
      const biome = pickBiome(biomeMix(x, z), r(2)), woods = WOODS[biome];
      const grove = smoothstep(0.44, 0.6, fbm(x * 0.026 + 31, z * 0.026 + 31, SEED + 77, 2));
      const slope = hypot(ground(x + 1, z) - ground(x - 1, z), ground(x, z + 1) - ground(x, z - 1)) / 2;
      const beach = y < 1.5 && biome !== 'cretes' && groundLook(x, z, y, SEED).fine > 0.4;
      let id: SpeciesId | undefined, dim = 1;
      if (r(3) < (beach ? 0.05 : woods.open + (woods.grove - woods.open) * grove)) {
        let roll = r(5) * woods.trees.reduce((sum, [, w]) => sum + w, 0);
        id = beach ? (r(5) < 0.55 ? 'pin' : 'rocher') : woods.trees.find(([, w]) => (roll -= w) < 0)![0];
        if (slope >= 0.62 && id !== 'rocher' && id !== 'aiguille') continue;
      } else if (slope > 0.75 && r(5) < 0.3) { id = 'rocher'; dim = 0.8; }
      if (!id) continue;
      const [lo, hi] = SPECIES[id].size;
      (out[id] ??= []).push([x, z, (lo + hash2(x, z, SEED + 71) ** 1.4 * (hi - lo)) * dim]);
    }
  }
  return out;
}

/** Texte de `solids-data.ts`. */
export function bake(): string {
  const woods = plants(), table = (name: string, rows: Record<string, Shape[]>): string => {
    const line = (shapes: Shape[]): string => JSON.stringify(shapes.map((s) => s.map((v, i) => round(v, i === 4 ? 3 : 2)))).replace(/(.{150}[^\]]*\],)/g, '$1\n    ');
    return `export const ${name}: Record<string, readonly (readonly number[])[]> = {\n${Object.entries(rows).map(([id, shapes]) => `  ${JSON.stringify(id)}: ${line(shapes)},\n`).join('')}};\n`;
  };
  const solids = { ...footprints(woods), troncs: woods['tronc-couche'].flatMap(([x, z, size]) => trunk('tronc-couche', x, z, size)) };
  return `// Généré par tests/solids.test.ts depuis le décor affiché : ne pas modifier, relancer « npx vitest run tests/solids.test.ts -u ».
// IDENTIQUE dans server/src, server/cloudflare/src et client/src.

/** Empreintes au sol : [x, z, rayon] ou [x, z, demi-longueur, demi-largeur, angle]. */
${table('FOOTPRINTS', solids)}
/** Arbres, rochers et buissons du monde, par espèce : [x, z, taille]. */
${table('PLANTS', woods)}`;
}
