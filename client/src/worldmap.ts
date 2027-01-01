// Carte de l'île : relief peint une seule fois, brouillard d'exploration, mini-carte et carte plein écran.
// Une contrée inexplorée reste un parchemin dessiné à l'encre ; la parcourir la met en couleurs.
// Repère de carte : +x vers l'est (−X du monde), +y vers le sud (+Z), comme à l'écran (cf. input.ts).

import { biomeMix, groundColor, pathDistance, pickBiome, reliefHeight, type BiomeId, type Rgb } from './biomes';
import { CAMPS, DECKS, HAMLETS, OUTPOSTS, PATHS, POIS, VILLAGE_HOUSES, WATER_LEVEL, WORLD_RADIUS, type Camp } from './geography';
import { escapeText, icon, ICONS, SERIF, type IconId } from './hud-styles';
import type { MobView, NpcView, QuestView, ZoneView } from './protocol';
import { SHORTCUTS, shortcutOther } from './shortcuts';
import { clamp01, hash2, smoothNoise, smoothstep } from './textures';
import { EXPLORE_CELL, UNLOCK_RATIO, cellIndexAt, isExplored, pointInPolygon, zoneProgress, type ExploreGrid, type Pt } from './zones';

const SEED = 1337; // graine du monde (défaut de `buildWoWWorld`)
const HALF = 320; // demi-côté du relief peint (u) ; au-delà, la mer unie
const MINI_RANGE = 52; // rayon montré par la mini-carte (u) : un peu plus que ce que le serveur envoie
const TOWN_RANGE = 27; // au village et au hameau, où les habitants se touchent
const MAX_ZOOM = 7; // px par u

export type Marker = 'available' | 'turnin' | 'none';
/** Lieu où avancer la quête `quest` ; `r` : rayon du camp (0 = un point). */
export interface Goal { x: number; z: number; r: number; label: string; quest: string }
export interface MapQuest { title: string; zone?: string; state: 'active' | 'done' | 'open' | 'later' }
export interface MapData {
  zones: readonly ZoneView[];
  npcs: ReadonlyArray<Pick<NpcView, 'id' | 'name' | 'role' | 'x' | 'z'> & { marker: Marker }>;
  /** Colporteur de passage auprès du joueur. */
  visitor: Pick<NpcView, 'name' | 'role' | 'x' | 'z'> | null;
  quests: readonly MapQuest[];
  goals: readonly Goal[];
  safeRadius: number;
  unlocked: readonly string[];
  grid: ExploreGrid;
  explored: Uint8Array;
  elites: ReadonlySet<string>;
}
export interface MapLive { x: number; z: number; rot: number; mobs: readonly MobView[]; players: Iterable<{ x: number; z: number }> }

// ---------------------------------------------------------------------------
// Règles pures (tests/map-layout.test.ts)
// ---------------------------------------------------------------------------
export const mapPos = (x: number, z: number): [number, number] => [-x, z];

export interface Place { id: string; name: string; sub: string; levelMin: number }
/** Où se trouve le joueur : village, hameau, zone de chasse ou prairies (`id` vide). */
export function placeAt(zones: readonly ZoneView[], safeRadius: number, x: number, z: number): Place {
  if (Math.hypot(x, z) <= safeRadius) return { id: 'village', name: 'Clairière-du-Vent', sub: 'Sans monstre', levelMin: 0 };
  const h = HAMLETS.find((o) => Math.hypot(x - o.x, z - o.z) <= o.r);
  if (h) return { id: h.id, name: h.name, sub: 'Sans monstre', levelMin: 0 };
  const zone = zones.find((o) => pointInPolygon(x, z, o.poly));
  return zone ? { id: zone.id, name: zone.name, sub: `Niveaux ${zone.levelMin} à ${zone.levelMax}`, levelMin: zone.levelMin }
    : { id: '', name: 'Prairies', sub: 'Sans monstre', levelMin: 0 };
}

/**
 * Où aller pour avancer une quête : le camp, le lieu-dit ou le butin de son premier objectif inachevé, sinon chez
 * qui la rendre. `loots` : butins déjà vus par type de monstre ; objet jamais vu → les camps de la zone de la quête.
 */
export function questGoal(
  q: Pick<QuestView, 'title' | 'objectives' | 'turnIn' | 'zone'>, have: readonly number[], from: { x: number; z: number },
  npcs: ReadonlyArray<Pick<NpcView, 'id' | 'name' | 'x' | 'z'>>, loots: Readonly<Record<string, readonly string[]>>,
): Goal | null {
  const o = q.objectives.find((ob, i) => (have[i] ?? 0) < ob.count);
  if (o?.kind === 'visit') {
    const p = POIS.find((c) => c.id === o.target);
    if (p) return { x: p.x, z: p.z, r: 0, label: p.name, quest: q.title };
  } else if (o) {
    const gives = (type: string): boolean => (o.kind === 'kill' ? type === o.target : loots[type]?.includes(o.target) ?? false);
    let camps = CAMPS.filter((c) => c.spawns.some((s) => gives(s.type)));
    if (camps.length === 0 && o.kind !== 'kill') camps = CAMPS.filter((c) => c.zone === q.zone && c.r > 4);
    const d = (c: Camp): number => Math.hypot(c.x - from.x, c.z - from.z);
    const near = camps.sort((a, b) => d(a) - d(b))[0];
    if (near) return { x: near.x, z: near.z, r: near.r, label: near.name, quest: q.title };
  }
  const npc = npcs.find((n) => n.id === q.turnIn);
  return npc ? { x: npc.x, z: npc.z, r: 0, label: npc.name, quest: q.title } : null;
}

/** Distance (u) au bord du but et cap en degrés, 0 = nord, sens horaire. */
export function heading(from: { x: number; z: number }, to: Goal): { dist: number; angle: number } {
  const [dx, dy] = mapPos(to.x - from.x, to.z - from.z);
  return { dist: Math.max(0, Math.hypot(dx, dy) - to.r), angle: (Math.atan2(dx, -dy) * 180) / Math.PI };
}

const COMPASS = ['au nord', 'au nord-est', 'à l’est', 'au sud-est', 'au sud', 'au sud-ouest', 'à l’ouest', 'au nord-ouest'];
/** « La Souille, 85 m », sa direction en toutes lettres et le cap de la flèche (null = sur place). */
export function goalView(from: { x: number; z: number }, to: Goal): { text: string; dir: string; angle: number | null } {
  const { dist, angle } = heading(from, to);
  return dist < 4 ? { text: `${to.label}, tu\u00a0y\u00a0es`, dir: '', angle: null }
    : { text: `${to.label}, ${Math.max(5, Math.round(dist / 5) * 5)}\u00a0m`, dir: COMPASS[Math.round(angle / 45 + 8) % 8], angle };
}

/** Cadrage : centre (repère de carte), échelle en px par u, taille de la vue en px. */
export interface View { cx: number; cy: number; k: number; w: number; h: number }
/** Échelle (px par u) sous laquelle les sept étiquettes de zone, niveaux compris, se toucheraient. */
const READABLE = 0.72;
const fitScale = (w: number, h: number): number => Math.min(w, h) / (2 * WORLD_RADIUS + 26);

/** Borne l'échelle entre « toute l'île » et MAX_ZOOM, et garde l'île dans la vue. */
export function clampView(v: View): View {
  const k = Math.max(fitScale(v.w, v.h), Math.min(MAX_ZOOM, v.k));
  const lim = (size: number): number => Math.max(0, WORLD_RADIUS + 30 - size / 2 / k);
  const c = (a: number, l: number): number => Math.max(-l, Math.min(l, a));
  return { ...v, k, cx: c(v.cx, lim(v.w)), cy: c(v.cy, lim(v.h)) };
}

/** Zoom autour d'un point de l'écran, qui reste sous le pointeur tant que la vue n'est pas en butée. */
export function zoomAt(v: View, px: number, py: number, factor: number): View {
  const k = Math.max(fitScale(v.w, v.h), Math.min(MAX_ZOOM, v.k * factor));
  const ox = px - v.w / 2, oy = py - v.h / 2;
  return clampView({ ...v, k, cx: v.cx + ox / v.k - ox / k, cy: v.cy + oy / v.k - oy / k });
}

/**
 * Centre d'une étiquette de zone (demi-taille en u) : le centre de gravité du contour, glissé vers le large tant que
 * l'étiquette mord sur le village (une zone l'épouse).
 */
export function zoneLabel(poly: ReadonlyArray<Pt>, halfW: number, halfH: number, safeRadius: number): [number, number] {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const k = poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
    a += k; cx += (poly[j][0] + poly[i][0]) * k; cz += (poly[j][1] + poly[i][1]) * k;
  }
  let [x, y] = mapPos(cx / (3 * a), cz / (3 * a));
  const d = Math.hypot(x, y), [ux, uy] = d > 0.01 ? [x / d, y / d] : [0, 1];
  while (Math.hypot(Math.max(Math.abs(x) - halfW, 0), Math.max(Math.abs(y) - halfH, 0)) < safeRadius) { x += ux; y += uy; }
  return [x, y];
}

// ---------------------------------------------------------------------------
// Relief peint
// ---------------------------------------------------------------------------
const DEEP: Rgb = [0.15, 0.33, 0.4];
const SHALLOW: Rgb = [0.45, 0.66, 0.62];
const PAPER: Rgb = [0.89, 0.8, 0.61];
const INK: Rgb = [0.27, 0.17, 0.09];
const rgbCss = (c: Rgb): string => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;

/**
 * Peint n × n points espacés de `step` u depuis (x0, y0), repère de carte : `land` en couleurs, `paper` la même terre à
 * l'encre sur parchemin, transparente sur l'eau. `q` : un point de teinte sur q (le bruit des sols est large, la teinte
 * coûte plus cher que la hauteur). Lumière du nord-ouest.
 */
export function paintTile(x0: number, y0: number, n: number, step: number, q: number, height = (mx: number, my: number): number => reliefHeight(-mx, my, SEED)): { land: Uint8ClampedArray; paper: Uint8ClampedArray } {
  const land = new Uint8ClampedArray(n * n * 4), paper = new Uint8ClampedArray(n * n * 4);
  const m = n / q + 1;
  const tint: Rgb[] = [];
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const mx = x0 + i * q * step, my = y0 + j * q * step; tint.push(groundColor(-mx, my, height(mx, my), SEED)); }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const mx = x0 + i * step, my = y0 + j * step, o = (j * n + i) * 4;
      const h = height(mx, my), dx = (height(mx + step, my) - height(mx - step, my)) / (2 * step), dy = (height(mx, my + step) - height(mx, my - step)) / (2 * step);
      const above = h - WATER_LEVEL, coast = step > 4 ? 0 : 1 - smoothstep(0.35, 1.25, Math.abs(above) / (Math.hypot(dx, dy) * step + 0.02)); // trait d'encre d'un point de large, sauf à l'ébauche
      if (above < 0) {
        const sea = smoothstep(0, 1, -above / 6.5);
        const swell = Math.max(0, Math.cos(above * 5.2)) ** 6 * 0.1 * (1 - sea); // lignes de niveau parallèles à la rive
        for (let c = 0; c < 3; c++) land[o + c] = 255 * ((SHALLOW[c] + (DEEP[c] - SHALLOW[c]) * sea ** 0.6 + swell) * (1 - coast * 0.6));
      } else {
        const light = Math.max(-1, Math.min(1, (dx + dy) * 1.7)), lit = light > 0 ? 1 + light * 0.42 : 1 + light * 0.55;
        const u = i / q, v = j / q, a = Math.floor(v) * m + Math.floor(u), fu = u % 1, fv = v % 1;
        const grain = smoothNoise(mx * 0.09 + 70, my * 0.09 + 70, 3) * 0.6 + smoothNoise(mx * 0.5 + 9, my * 0.5 + 9, 4) * 0.4 - 0.5;
        for (let c = 0; c < 3; c++) {
          const t = (tint[a][c] * (1 - fu) + tint[a + 1][c] * fu) * (1 - fv) + (tint[a + m][c] * (1 - fu) + tint[a + m + 1][c] * fu) * fv;
          const painted = (t * 1.06 + 0.035 + Math.min(0.08, h * 0.008)) * lit * (1 + grain * 0.12);
          land[o + c] = 255 * (painted + (INK[c] - painted) * coast * 0.75);
          const sheet = PAPER[c] * (1 + grain * 0.13 + Math.max(0, light) * 0.08), dark = clamp01(-light * 0.75) * 0.5;
          paper[o + c] = 255 * (sheet + (INK[c] - sheet) * Math.max(dark, coast * 0.85));
        }
        paper[o + 3] = 255;
      }
      land[o + 3] = 255;
    }
  }
  return { land, paper };
}

const makeCanvas = (size: number): CanvasRenderingContext2D => {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c.getContext('2d')!;
};
const idle = (f: (d?: IdleDeadline) => void): void => { if (typeof requestIdleCallback === 'function') requestIdleCallback(f, { timeout: 300 }); else setTimeout(f, 40); };

/** Signes d'encre d'une contrée inexplorée (tracé, en u, posé sur sa base) et part des cellules qui en portent un. */
const SIGNS: Record<BiomeId, readonly [string, number]> = {
  prairie: ['M-3 0Q-2-3-2.5-5M0 0V-6M3 0Q2-3 3-4.5', 0.16],
  lisiere: ['M0 0V-4M-3.6-6.5A3.6 3.4 0 1 1 3.6-6.5A3.6 3.4 0 1 1-3.6-6.5', 0.4],
  'bois-sombres': ['M0 2V0M-4 0 0-6 4 0ZM-3-4.5 0-11 3-4.5', 0.85],
  landes: ['M-4 0-2.5-4M-1 0-1.5-6M1.5 0 2.5-5M4 0 5.5-3', 0.45],
  falaises: ['M-7-3Q0-8 7-3M-5.5-4-6 1M-2-5.5-2 1M1.5-5.5 2 1M5-4 6 0', 0.45],
  marais: ['M-5 1H5M-3 0-3.5-6M0 0V-8M3 0 3.5-5', 0.45],
  cretes: ['M-9 0-2-13 1.5-7 4-10 10 0M-2-13 .5-6-.5-2', 0.5],
  ruines: ['M-3 0V-8L-1-9 1-7.5V0M-4.5 0H2.5M5 0V-3.5H8V0', 0.4],
};
interface Sign { cell: number; x: number; y: number; id: BiomeId; size: number }

/** L'île peinte, partagée par la mini-carte et la grande carte ; gardée d'un personnage à l'autre. */
class Relief {
  readonly land: CanvasRenderingContext2D;
  readonly paper: CanvasRenderingContext2D;
  /** Augmente quand un morceau est peint : le voile est refait à la première ébauche, puis à la fin. */
  version = 0;
  readonly signs: Sign[] = [];
  /** Carte ouverte : on peint plus vite, le jeu est caché derrière. */
  hurry = false;
  private todo: Array<() => void> = [];
  get busy(): boolean { return this.todo.length > 0; }
  private heights: Float32Array | null;
  constructor(readonly size: number) {
    this.land = makeCanvas(size);
    this.paper = makeCanvas(size);
    // En attendant les premiers coups de pinceau : une île unie, jamais un trou bleu
    for (const [ctx, ground] of [[this.land, '#64763f'], [this.paper, rgbCss(PAPER)]] as const) {
      ctx.fillStyle = rgbCss(DEEP);
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = ground;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, (size * 285) / (2 * HALF), 0, 7);
      ctx.fill();
    }
    this.heights = new Float32Array((size + 3) * (size + 3)).fill(NaN);
  }

  /** Commence par une ébauche de toute l'île, puis affine au plus près de (x, z). Quelques ms par temps mort. */
  start(x: number, z: number, g: ExploreGrid): void {
    if (!this.heights || this.todo.length > 0) return;
    const [px, py] = mapPos(x, z), step = (2 * HALF) / this.size, n = 8;
    const hs = this.heights, w = this.size + 3;
    const cached = (mx: number, my: number): number => { // les bords d'une tuile servent à ses voisines
      const k = (Math.floor((my + HALF) / step) + 1) * w + Math.floor((mx + HALF) / step) + 1;
      return Number.isNaN(hs[k]) ? (hs[k] = reliefHeight(-mx, my, SEED)) : hs[k];
    };
    const tiles = (size: number): Array<[number, number]> => {
      const out: Array<[number, number]> = [];
      for (let y = -HALF; y < HALF; y += size) for (let a = -HALF; a < HALF; a += size) if (Math.hypot(a + size / 2, y + size / 2) < HALF + size / 2) out.push([a, y]);
      const d = ([a, y]: [number, number]): number => Math.hypot(a + size / 2 - px, y + size / 2 - py);
      return out.sort((a, b) => d(b) - d(a));
    };
    const tmp = makeCanvas(n);
    const paint = (a: number, y: number, s: number, q: number, height?: typeof cached): void => {
      const t = paintTile(a + s / 2, y + s / 2, n, s, q, height), at = (v: number): number => Math.round((v + HALF) / step), k = Math.round((n * s) / step);
      for (const [ctx, data] of [[this.land, t.land], [this.paper, t.paper]] as const) {
        tmp.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, n, n), 0, 0);
        ctx.clearRect(at(a), at(y), k, k);
        ctx.drawImage(tmp.canvas, at(a), at(y), k, k);
      }
    };
    const plant = (row: number): void => {
      for (let cell = row * g.n; cell < (row + 1) * g.n; cell++) {
        const wx = ((cell % g.n) + 0.2 + hash2(cell, 1, SEED) * 0.6) * EXPLORE_CELL - g.radius, wz = (row + 0.2 + hash2(cell, 2, SEED) * 0.6) * EXPLORE_CELL - g.radius;
        const id = pickBiome(biomeMix(wx, wz), hash2(cell, 3, SEED));
        if (hash2(cell, 4, SEED) > SIGNS[id][1] || reliefHeight(wx, wz, SEED) < WATER_LEVEL + 0.5 || pathDistance(wx, wz, 9) < 8) continue;
        this.signs.push({ cell, x: -wx, y: wz, id, size: 0.8 + hash2(cell, 5, SEED) * 0.45 });
      }
    };
    this.todo = [
      () => { this.heights = null; this.version++; },
      ...tiles(n * step).map(([a, y]) => (): void => paint(a, y, step, 4, cached)),
      () => { this.version++; },
      ...Array.from({ length: g.n }, (_, row) => (): void => plant(row)),
      ...tiles(80).map(([a, y]) => (): void => paint(a, y, 10, 1)),
    ];
    const work = (d?: IdleDeadline): void => {
      const end = performance.now() + (this.hurry ? 14 : Math.min(8, d?.timeRemaining() ?? 4));
      do this.todo.pop()?.(); while (this.todo.length > 0 && performance.now() < end);
      if (this.todo.length > 0) idle(work);
    };
    idle(work);
  }
}
let relief: Relief | null = null;

// ---------------------------------------------------------------------------
// Dessin
// ---------------------------------------------------------------------------
const glyphs: Partial<Record<IconId, Path2D>> = {};
/** Une icône du HUD, cernée d'un trait qui la détache du décor. */
function glyph(ctx: CanvasRenderingContext2D, id: IconId, x: number, y: number, size: number, fill: string, edge: string, angle = 0): void {
  const p = (glyphs[id] ??= new Path2D(ICONS[id]));
  ctx.save();
  ctx.translate(x, y);
  if (angle) ctx.rotate(angle);
  ctx.scale(size / 24, size / 24);
  ctx.translate(-12, -12);
  ctx.lineJoin = 'round';
  ctx.lineWidth = (24 / size) * 3.2;
  ctx.strokeStyle = edge;
  ctx.stroke(p);
  ctx.fillStyle = fill;
  ctx.fill(p, 'evenodd');
  ctx.restore();
}
function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, fill: string, edge: string): void {
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  ctx.strokeStyle = edge;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}
const PRINT = '#3a2410', HALO = 'rgba(247,234,200,.82)', GOLD = '#ffd257', DARK = '#1d110a';
const font = (px: number): string => `700 ${px}px ${SERIF}`;

/** Trace une polyligne adoucie (repère de carte). */
function smoothLine(p: Path2D, pts: ReadonlyArray<Pt>, closed = false): Path2D {
  const at = (i: number): [number, number] => mapPos(...pts[(i + pts.length) % pts.length]);
  const mid = (i: number): [number, number] => { const a = at(i), b = at(i + 1); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  p.moveTo(...(closed ? mid(-1) : at(0)));
  for (let i = closed ? 0 : 1; i < pts.length - (closed ? 0 : 1); i++) p.quadraticCurveTo(...at(i), ...mid(i));
  if (closed) p.closePath(); else p.lineTo(...at(pts.length - 1));
  return p;
}
/** Les deux bouts de chaque raccourci de terrain, et la zone où il mène. */
const PASSAGES = SHORTCUTS.flatMap((s) => ([0, 1] as const).map((at) => ({ ...(at === 0 ? s.a : s.b), name: s.name, to: shortcutOther(s, at) })));
const ROOFS: Record<string, string> = { forge: '#5b4a44', echoppe: '#9c4a2e', auberge: '#9c4a2e', grange: '#8a6a3c', masure: '#8a6a3c' };

interface Hit { x: number; y: number; name: string; text: string }

export class IslandMap {
  private data: MapData | null = null;
  private live: MapLive | null = null;
  private fog: CanvasRenderingContext2D | null = null;
  private fogVersion = -1;
  private stamp: HTMLCanvasElement | null = null;
  private ink: Path2D | null = null;
  private roads: Path2D | null = null;
  private borders = new Map<string, Path2D>();
  // grande carte (ouverte)
  private sheet: HTMLElement | null = null;
  private view: View = { cx: 0, cy: 0, k: 1, w: 0, h: 0 };
  private hits: Hit[] = [];
  private tags: Array<{ el: HTMLElement; id: string; poly: ReadonlyArray<Pt>; x: number; y: number; w: number; h: number }> = [];
  private selected = '';
  private raf = 0;
  private turn = 0;
  private sizes: ResizeObserver;
  private miniSize = 0;
  private range = MINI_RANGE;
  private lastWhere = '';

  constructor(private mini: HTMLCanvasElement) {
    this.sizes = new ResizeObserver(() => { this.fit(mini); this.miniSize = mini.clientWidth; if (this.sheet) this.resize(); });
    this.sizes.observe(mini);
  }

  dispose(): void { this.close(); this.sizes.disconnect(); }

  setData(data: MapData): void {
    if (data.explored !== this.data?.explored) { this.fogVersion = -1; this.ink = null; }
    this.data = data;
    this.queue();
  }

  /** Une cellule vient d'être explorée (index de la grille) : la couleur y gagne le parchemin. */
  reveal(idx: number): void { this.ink = null; if (this.fog && this.data) this.erase(this.fog, idx, this.data.grid); }

  private known(x: number, z: number): boolean { const d = this.data!; return isExplored(d.explored, cellIndexAt(d.grid, x, z)); }
  private campKnown(c: Camp): boolean { return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => this.known(c.x + a * c.r, c.z + b * c.r)); }

  /** Efface le voile autour d'une cellule, d'une touche aux bords irréguliers. */
  private erase(fog: CanvasRenderingContext2D, idx: number, g: ExploreGrid): void {
    if (!this.stamp) {
      const n = 48, ctx = makeCanvas(n), img = ctx.createImageData(n, n);
      for (let i = 0; i < n * n; i++) {
        const x = (i % n) - n / 2 + 0.5, y = Math.floor(i / n) - n / 2 + 0.5;
        const d = Math.hypot(x, y) / (n / 2) + (smoothNoise(x * 0.21 + 40, y * 0.21 + 40, 8) - 0.5) * 0.5;
        img.data[i * 4 + 3] = 255 * (1 - smoothstep(0.52, 0.8, d));
      }
      ctx.putImageData(img, 0, 0);
      this.stamp = ctx.canvas;
    }
    const k = fog.canvas.width / (2 * HALF), size = EXPLORE_CELL * 3.3 * k;
    const [mx, my] = mapPos(((idx % g.n) + 0.5) * EXPLORE_CELL - g.radius, (Math.floor(idx / g.n) + 0.5) * EXPLORE_CELL - g.radius);
    fog.save();
    fog.globalCompositeOperation = 'destination-out';
    fog.translate((mx + HALF) * k, (my + HALF) * k);
    fog.rotate(idx * 2.4);
    fog.drawImage(this.stamp, -size / 2, -size / 2, size, size);
    fog.restore();
  }

  /** Fond : l'île en couleurs, puis le parchemin (opacité `veil`) là où personne n'est allé. */
  private ground(ctx: CanvasRenderingContext2D, v: View, d: MapData, veil: number): void {
    relief ??= new Relief(typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches ? 384 : 512);
    relief.start(-v.cx, v.cy, d.grid);
    relief.hurry = this.sheet !== null;
    if (this.fogVersion !== relief.version) {
      this.fogVersion = relief.version;
      this.ink = null;
      this.fog ??= makeCanvas(relief.size);
      this.fog.clearRect(0, 0, relief.size, relief.size);
      this.fog.drawImage(relief.paper.canvas, 0, 0);
      for (let i = 0; i < d.grid.n * d.grid.n; i++) if (isExplored(d.explored, i)) this.erase(this.fog, i, d.grid);
    }
    ctx.fillStyle = rgbCss(DEEP);
    ctx.fillRect(0, 0, v.w, v.h);
    const x = (-HALF - v.cx) * v.k + v.w / 2, y = (-HALF - v.cy) * v.k + v.h / 2, s = 2 * HALF * v.k;
    ctx.drawImage(relief.land.canvas, x, y, s, s);
    ctx.globalAlpha = veil;
    ctx.drawImage(this.fog!.canvas, x, y, s, s);
    ctx.globalAlpha = 1;
  }

  /** Sapins, sommets, roseaux… à la plume, là où personne n'est allé. */
  private signs(): Path2D {
    const d = this.data!, n = d.grid.n, seen = (i: number): boolean => isExplored(d.explored, i);
    const paths: Partial<Record<BiomeId, Path2D>> = {};
    return (relief!.signs).reduce((all, s) => {
      if (!seen(s.cell) && !seen(s.cell - 1) && !seen(s.cell + 1) && !seen(s.cell - n) && !seen(s.cell + n)) all.addPath((paths[s.id] ??= new Path2D(SIGNS[s.id][0])), { a: s.size, d: s.size, e: s.x, f: s.y });
      return all;
    }, new Path2D());
  }

  /** Routes, ponts et maisons, à l'échelle du monde. */
  private works(ctx: CanvasRenderingContext2D, v: View): void {
    this.roads ??= PATHS.reduce((p, line) => smoothLine(p, line), new Path2D());
    ctx.save();
    ctx.translate(v.w / 2, v.h / 2);
    ctx.scale(v.k, v.k);
    ctx.translate(-v.cx, -v.cy);
    ctx.lineCap = ctx.lineJoin = 'round';
    const wide = Math.max(2.4, 2.6 / v.k);
    ctx.strokeStyle = 'rgba(58,36,16,.6)';
    ctx.lineWidth = wide + 1.6 / v.k;
    ctx.stroke(this.roads);
    ctx.strokeStyle = '#d9bd86';
    ctx.lineWidth = wide;
    ctx.stroke(this.roads);
    ctx.strokeStyle = PRINT;
    ctx.lineWidth = 1 / v.k;
    const block = (x: number, z: number, rot: number, w: number, l: number, fill: string, ridge: boolean): void => {
      ctx.save();
      ctx.translate(...mapPos(x, z));
      ctx.rotate(rot);
      ctx.fillStyle = fill;
      ctx.fillRect(-w / 2, -l / 2, w, l);
      if (ridge) { ctx.fillStyle = 'rgba(255,240,205,.28)'; ctx.fillRect(-w / 2, -l / 2, w / 2, l); }
      ctx.strokeRect(-w / 2, -l / 2, w, l);
      ctx.restore();
    };
    for (const b of DECKS) block(b.x, b.z, b.rot, Math.max(b.width, 3), b.len, '#a77b46', false);
    for (const b of [...VILLAGE_HOUSES, ...HAMLETS.flatMap((h) => h.houses)]) block(b.x, b.z, b.rot, b.r * 2, b.r * 2.5, ROOFS[b.style] ?? '#7a5533', true);
    ctx.restore();
  }

  // --- Mini-carte -----------------------------------------------------------
  drawMini(live: MapLive): void {
    const d = this.data, size = this.miniSize;
    this.live = live;
    if (!d || size === 0) return;
    const ctx = this.mini.getContext('2d')!;
    const [cx, cy] = mapPos(live.x, live.z);
    const town = Math.hypot(live.x, live.z) < d.safeRadius || HAMLETS.some((h) => Math.hypot(live.x - h.x, live.z - h.z) < h.r);
    this.range += ((town ? TOWN_RANGE : MINI_RANGE) - this.range) * 0.15;
    const v: View = { cx, cy, k: size / 2 / this.range, w: size, h: size }, c = size / 2;
    const ratio = this.mini.width / size;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.ground(ctx, v, d, 0.42);
    this.works(ctx, v);
    ctx.lineWidth = 1;
    const near = (x: number, z: number, f: (x: number, y: number) => void, pad = 6): void => {
      const [mx, my] = mapPos(x, z), px = (mx - cx) * v.k, py = (my - cy) * v.k;
      if (Math.hypot(px, py) < c + pad) f(px + c, py + c);
    };
    const ring = (x: number, y: number, r: number, fill: string, edge: string): void => {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = edge; ctx.stroke();
    };
    for (const p of POIS) near(p.x, p.z, (x, y) => { if (this.known(p.x, p.z)) glyph(ctx, 'star', x, y, 13, '#f6e4b8', DARK); else label(ctx, '?', x, y, font(14), '#f6e4b8', 'rgba(29,17,10,.8)'); });
    for (const e of PASSAGES) near(e.x, e.z, (x, y) => glyph(ctx, 'arch', x, y, 13, '#f6e4b8', DARK));
    for (const g of d.goals) near(g.x, g.z, (x, y) => {
      if (g.r > 0) { ctx.beginPath(); ctx.arc(x, y, g.r * v.k, 0, 7); ctx.fillStyle = 'rgba(255,210,87,.22)'; ctx.fill(); ctx.strokeStyle = GOLD; ctx.lineWidth = 1.5; ctx.stroke(); ctx.lineWidth = 1; }
    }, g.r * v.k);
    for (const p of live.players) near(p.x, p.z, (x, y) => ring(x, y, 2.6, '#8fd0ff', '#0d2436'));
    for (const m of live.mobs) {
      if (m.state === 'dead') continue;
      if (d.elites.has(m.type)) near(m.x, m.z, (x, y) => glyph(ctx, 'skull', x, y, 14, '#ffb09a', '#4a0d05'));
      else near(m.x, m.z, (x, y) => ring(x, y, 2.3, m.state === 'idle' ? '#e2563f' : '#ffb347', '#4a0d05'));
    }
    for (const n of d.npcs) near(n.x, n.z, (x, y) => {
      if (n.marker === 'none') { ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillStyle = '#f3e2b4'; ctx.strokeStyle = DARK; ctx.fillRect(-2.4, -2.4, 4.8, 4.8); ctx.strokeRect(-2.4, -2.4, 4.8, 4.8); ctx.restore(); } else label(ctx, n.marker === 'turnin' ? '?' : '!', x, y, font(19), GOLD, DARK);
    });
    if (d.visitor) near(d.visitor.x, d.visitor.z, (x, y) => label(ctx, '!', x, y, font(19), GOLD, DARK));
    // Repères de quête : sur place quand ils sont dans le champ, sinon au bord, pointés vers l'extérieur
    for (const g of d.goals) {
      const [gx, gy] = mapPos(g.x - live.x, g.z - live.z), r = Math.hypot(gx, gy) * v.k, edge = c - 9;
      if (r > edge) glyph(ctx, 'arrow', c + (gx * v.k * edge) / r, c + (gy * v.k * edge) / r, 14, GOLD, DARK, Math.atan2(gx, -gy));
      else if (g.r === 0) continue; // l'habitant ou le lieu porte déjà son propre signe
      else glyph(ctx, 'goal', c + gx * v.k, c + gy * v.k, 13, GOLD, DARK);
    }
    glyph(ctx, 'arrow', c, c, 17, '#fff6dc', DARK, live.rot + Math.PI);
  }

  private fit(c: HTMLCanvasElement): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
  }

  // --- Grande carte ---------------------------------------------------------
  /** Contenu de la feuille ; `open` y branche le dessin et les gestes. */
  html(live: MapLive): string {
    const d = this.data!;
    const zones = [...d.zones].sort((a, b) => a.levelMin - b.levelMin);
    const open = new Set(d.unlocked);
    const pct = (id: string): number => Math.floor(zoneProgress(d.grid, d.explored, id) * 100);
    const here = placeAt(d.zones, d.safeRadius, live.x, live.z).id;
    const cards = zones.map((z) => {
      const p = pct(z.id), locked = !open.has(z.id), half = UNLOCK_RATIO * 100;
      const from = zones.find((o) => o.id === z.from), next = zones.filter((o) => o.from === z.id).map((o) => o.name).join(', ');
      const mobs = z.mobs.map((m) => `${escapeText(m.name)} <small>niv. ${m.level}${d.elites.has(m.type) ? ', élite' : ''}</small>`).join('<br>');
      const quests = d.quests.filter((q) => q.zone === z.id), done = quests.filter((q) => q.state === 'done').length;
      const now = quests.filter((q) => q.state === 'active' || (!locked && q.state === 'open'));
      return `
        <details class="zcard" data-zone-card data-zone-id="${escapeText(z.id)}" data-locked="${locked}"${z.id === (here || zones[0].id) ? ' open' : ''}>
          <summary>${icon(locked ? 'lock' : p >= half ? 'crystal' : 'claws')}<span>${escapeText(z.name)}${locked ? '<span class="sr">, verrouillée</span>' : ''}</span><small>niv. ${z.levelMin} à ${z.levelMax}</small></summary>
          <div class="in ui-parch">
            <p class="tale">${escapeText(z.description)}</p>
            <div class="gauge" role="img" aria-label="Zone explorée à ${p} %"><i style="width:${p}%"></i><span>Explorée à ${p} %</span></div>
            ${locked ? `<p class="why">Verrouillée. Explore ${escapeText(from?.name ?? 'la zone précédente')} à ${half} % pour y entrer${from ? ` (${pct(from.id)} % pour l’instant)` : ''}.</p>`
    : p >= half ? `<button type="button" class="ui-btn primary" data-waypoint="${escapeText(z.id)}">${icon('crystal')}Se téléporter ici</button>`
      : `<p>À ${half} %, tu pourras t’y téléporter${next ? ` et entrer dans ${escapeText(next)}` : ''}.</p>`}
            <p>${mobs}</p>
            ${quests.length ? `<p><b>Quêtes : ${done} sur ${quests.length}</b>${now.slice(0, 4).map((q) => `<br>${escapeText(q.title)}${q.state === 'active' ? ' <small>en cours</small>' : ''}`).join('')}</p>` : ''}
          </div>
        </details>`;
    }).join('');
    const go = (id: IconId, x: number, z: number, name: string, text: string): string =>
      `<li><button type="button" data-go="${x},${z}">${icon(id)}<span>${escapeText(name)}<small>${escapeText(text)}</small></span></button></li>`;
    // Un lieu par ligne, avec les quêtes à y avancer ; puis les habitants les plus proches qui en proposent une
    const byPlace = new Map<string, Goal>();
    for (const g of d.goals) { const same = byPlace.get(g.label); byPlace.set(g.label, same ? { ...same, quest: `${same.quest}, ${g.quest}` } : g); }
    const far = (n: { x: number; z: number }): number => Math.hypot(n.x - live.x, n.z - live.z);
    const givers = d.npcs.filter((n) => n.marker === 'available' && !byPlace.has(n.name) && !OUTPOSTS.some((o) => o.npc === n.id && !open.has(o.zone))).sort((a, b) => far(a) - far(b));
    const todo = [...byPlace.values()].map((g) => go('goal', g.x, g.z, g.label, g.quest)).join('');
    const offers = givers.slice(0, 5).map((n) => go('scroll', n.x, n.z, n.name, n.role)).join('');
    const found = POIS.filter((p) => this.known(p.x, p.z));
    const sign = (id: IconId, text: string): string => `<li>${icon(id)}${text}</li>`;
    return `
      <div class="sheet map-sheet ui-frame" role="dialog" aria-modal="true" aria-label="Carte de l’île">
        <header>
          <div class="head"><h2>Carte de l’île</h2><span class="sub" data-map-where aria-live="polite"></span></div>
          <button type="button" class="ui-close close" aria-label="Fermer">${icon('close')}</button>
        </header>
        <div class="map-main">
          <div class="map-view" tabindex="0" role="application" aria-label="Carte, le nord en haut. Flèches pour se déplacer, plus et moins pour zoomer, zéro pour revenir à toi.">
            <canvas aria-hidden="true"></canvas><canvas aria-hidden="true"></canvas>
            ${zones.map((z) => `<button type="button" class="map-zone" data-zone-id="${escapeText(z.id)}" data-locked="${!open.has(z.id)}" aria-pressed="false">${escapeText(z.name)}<small>${open.has(z.id) ? '' : `${icon('lock')}<span class="sr">verrouillée, </span> `}<span class="lv">niv. ${z.levelMin} à ${z.levelMax}</span></small></button>`).join('')}
            <div class="map-tools">
              <button type="button" class="ui-btn" data-zoom="1.6" aria-label="Zoomer">+</button>
              <button type="button" class="ui-btn" data-zoom="0.625" aria-label="Dézoomer">−</button>
              <button type="button" class="ui-btn" data-zoom="0" aria-label="Revenir à ma position">${icon('locate')}</button>
            </div>
            <details class="legend"><summary>${icon('info')}Légende</summary>
              <ul>${sign('arrow', 'Toi')}${sign('goal', 'Quête suivie')}<li><b>!</b>Quête à prendre</li><li><b>?</b>Quête à rendre</li>${sign('flag', 'Avant-poste')}${sign('claws', 'Camp connu')}${sign('arch', 'Passage')}${sign('skull', 'Repaire d’élite')}${sign('star', 'Lieu découvert')}<li><b class="unknown">?</b>Lieu à découvrir</li>${sign('lock', 'Zone verrouillée')}</ul>
            </details>
            <div class="map-tip" role="status" hidden></div>
          </div>
          <div class="map-side body">
            ${todo ? `<h3>Tes quêtes</h3><ul class="places">${todo}</ul>` : ''}
            ${offers ? `<h3>Quêtes à prendre</h3><ul class="places">${offers}</ul>` : ''}
            <h3>Zones de chasse</h3>
            ${cards}
            <h3>Lieux découverts : ${found.length} sur ${POIS.length}</h3>
            <ul class="places">${found.map((p) => go('star', p.x, p.z, p.name, p.text)).join('') || '<li class="empty">Les « ? » de la carte sont des lieux à découvrir. Va voir sur place.</li>'}</ul>
          </div>
        </div>
      </div>`;
  }

  /** Branche la feuille affichée par `html` : toute l'île ou, sur un petit écran, l'essentiel autour du joueur. */
  open(root: HTMLElement, live: MapLive): void {
    this.live = live;
    this.lastWhere = '';
    const sheet = (this.sheet = root.querySelector<HTMLElement>('.map-sheet')!), box = sheet.querySelector<HTMLElement>('.map-view')!;
    this.view = { cx: 0, cy: 0, k: 0, w: 0, h: 0 };
    this.tags = [...box.querySelectorAll<HTMLElement>('.map-zone')].map((el) => ({ el, id: el.dataset.zoneId!, poly: this.data!.zones.find((z) => z.id === el.dataset.zoneId)!.poly, x: 0, y: 0, w: 0, h: 0 }));
    this.sizes.observe(box);
    this.resize();
    if (this.view.k < READABLE) this.center(live.x, live.z, READABLE);
    sheet.addEventListener('click', (e) => {
      const t = e.target as HTMLElement, zone = t.closest<HTMLElement>('.map-zone')?.dataset.zoneId;
      const zoom = t.closest<HTMLElement>('[data-zoom]')?.dataset.zoom, go = t.closest<HTMLElement>('[data-go]')?.dataset.go;
      if (zone && drag < 6) this.select(zone, true);
      else if (zoom) { if (zoom === '0') this.center(this.live!.x, this.live!.z, 2.6); else this.set(zoomAt(this.view, this.view.w / 2, this.view.h / 2, Number(zoom))); }
      else if (go) { const [x, z] = go.split(',').map(Number); this.center(x, z, 2.6); this.draw(); const [mx, my] = mapPos(x, z), v = this.view; this.tip((mx - v.cx) * v.k + v.w / 2, (my - v.cy) * v.k + v.h / 2, 30); }
    });
    // Ouvrir la fiche d'une zone la montre sur la carte
    for (const c of sheet.querySelectorAll<HTMLDetailsElement>('.zcard')) c.addEventListener('toggle', () => { if (c.open) this.select(c.dataset.zoneId!, false); });
    box.addEventListener('wheel', (e) => { e.preventDefault(); const r = box.getBoundingClientRect(); this.set(zoomAt(this.view, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0016))); }, { passive: false });
    box.addEventListener('keydown', (e) => {
      const v = this.view, step = 90 / v.k, move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (move[e.key]) this.set({ ...v, cx: v.cx + move[e.key][0], cy: v.cy + move[e.key][1] });
      else if (e.key === '+' || e.key === '=') this.set(zoomAt(v, v.w / 2, v.h / 2, 1.35));
      else if (e.key === '-') this.set(zoomAt(v, v.w / 2, v.h / 2, 1 / 1.35));
      else if (e.key === '0') this.center(this.live!.x, this.live!.z, 2.6);
      else return;
      e.preventDefault();
    });
    // Glisser à un doigt, pincer à deux ; sans glisser, un appui montre ce qui est dessous
    const fingers = new Map<number, [number, number]>();
    let drag = 0;
    const at = (e: PointerEvent): [number, number] => { const r = box.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    box.addEventListener('pointerdown', (e) => { if ((e.target as Element).closest('.map-tools,.legend')) return; if (fingers.size === 0) drag = 0; fingers.set(e.pointerId, at(e)); });
    box.addEventListener('pointermove', (e) => {
      const p = fingers.get(e.pointerId), q = at(e);
      if (!p) { if (e.pointerType === 'mouse') this.tip(...q, 15); return; }
      const v = this.view, o = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
      drag += Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (drag >= 6 && !box.hasPointerCapture(e.pointerId)) box.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, q);
      const by = o ? 2 : 1, moved = { ...v, cx: v.cx - (q[0] - p[0]) / v.k / by, cy: v.cy - (q[1] - p[1]) / v.k / by };
      this.set(o ? zoomAt(moved, (q[0] + o[0]) / 2, (q[1] + o[1]) / 2, Math.hypot(q[0] - o[0], q[1] - o[1]) / Math.max(1, Math.hypot(p[0] - o[0], p[1] - o[1]))) : moved);
    });
    const up = (e: PointerEvent): void => { if (fingers.delete(e.pointerId) && drag < 6 && !(e.target as Element).closest('button')) this.tip(...at(e), 26); };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', (e) => fingers.delete(e.pointerId));
    this.refresh(live);
  }

  close(): void {
    if (!this.sheet) return;
    this.sizes.unobserve(this.sheet.querySelector('.map-view')!);
    this.sheet = null;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.selected = '';
  }

  /** Positions vivantes, quelques fois par seconde tant que la carte est ouverte. */
  refresh(live: MapLive): void {
    this.live = live;
    const d = this.data;
    if (!this.sheet || !d) return;
    const p = placeAt(d.zones, d.safeRadius, live.x, live.z), text = `Tu es ici : ${p.name}. ${p.sub}.`;
    if (text !== this.lastWhere) {
      this.lastWhere = text;
      this.sheet.querySelector('[data-map-where]')!.textContent = text;
      for (const c of this.sheet.querySelectorAll<HTMLElement>('.zcard')) c.dataset.current = String(c.dataset.zoneId === p.id);
    }
    if (relief && (relief.version !== this.fogVersion || (relief.busy && ++this.turn % 5 === 0))) this.queue(); // l'île se peint encore
    else this.drawLive();
  }

  private resize(): void {
    const box = this.sheet!.querySelector<HTMLElement>('.map-view')!;
    for (const c of box.querySelectorAll('canvas')) this.fit(c);
    this.measure();
    this.set({ ...this.view, w: box.clientWidth, h: box.clientHeight });
  }

  private measure(): void { for (const t of this.tags) { t.w = t.el.offsetWidth; t.h = t.el.offsetHeight; } }

  private set(v: View): void {
    const { cx, cy, k, w, h } = (this.view = clampView(v));
    const box = this.sheet!.querySelector<HTMLElement>('.map-view')!, far = String(k < READABLE);
    if (box.dataset.far !== far) { box.dataset.far = far; this.measure(); } // de trop loin, les étiquettes perdent leurs niveaux
    for (const t of this.tags) {
      const [mx, my] = zoneLabel(t.poly, t.w / 2 / k, t.h / 2 / k, this.data!.safeRadius + 4);
      t.x = (mx - cx) * k + w / 2;
      t.y = (my - cy) * k + h / 2;
      for (const o of OUTPOSTS) { // au-dessus du drapeau, jamais dessus
        const ox = (-o.x - cx) * k + w / 2, oy = (o.z - cy) * k + h / 2;
        if (Math.abs(ox - t.x) < t.w / 2 + 12 && Math.abs(oy - t.y) < t.h / 2 + 12) t.y = oy - t.h / 2 - 12;
      }
      t.el.style.transform = `translate(${(t.x - t.w / 2).toFixed(1)}px,${(t.y - t.h / 2).toFixed(1)}px)`;
    }
    this.queue();
  }

  private center(x: number, z: number, k: number): void { const [cx, cy] = mapPos(x, z); this.set({ ...this.view, k: Math.max(k, this.view.k), cx, cy }); }

  private select(id: string, reveal: boolean): void {
    this.selected = id;
    for (const t of this.tags) t.el.setAttribute('aria-pressed', String(t.id === id));
    if (reveal) {
      for (const c of this.sheet!.querySelectorAll<HTMLDetailsElement>('.zcard')) c.open = c.dataset.zoneId === id;
      this.sheet!.querySelector(`.zcard[data-zone-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    }
    this.queue();
  }

  /** Bulle du repère le plus proche de (x, y), à `reach` px au plus. */
  private tip(x: number, y: number, reach: number): void {
    const el = this.sheet!.querySelector<HTMLElement>('.map-tip')!;
    let best: Hit | null = null, near = reach;
    for (const h of this.hits) { const d = Math.hypot(h.x - x, h.y - y); if (d <= near) { near = d; best = h; } }
    el.hidden = best === null;
    if (!best) return;
    el.innerHTML = `<b>${escapeText(best.name)}</b>${escapeText(best.text)}`;
    el.style.transform = `translate(${Math.max(6, Math.min(this.view.w - el.offsetWidth - 6, best.x - el.offsetWidth / 2))}px,${best.y > el.offsetHeight + 24 ? best.y - el.offsetHeight - 14 : best.y + 16}px)`;
  }

  private queue(): void { if (this.sheet && !this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); }

  /** Contexte de la feuille `i` (0 : l'île et ses repères, 1 : ce qui bouge), en px de la vue. */
  private layer(i: number): CanvasRenderingContext2D {
    const cv = this.sheet!.querySelectorAll('canvas')[i], ctx = cv.getContext('2d')!, ratio = cv.width / this.view.w;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return ctx;
  }

  private draw(): void {
    const d = this.data, v = this.view;
    if (!this.sheet || !d || v.w === 0) return;
    const ctx = this.layer(0);
    ctx.imageSmoothingQuality = 'high';
    this.ground(ctx, v, d, 1);
    const at = (x: number, z: number): [number, number] => { const [mx, my] = mapPos(x, z); return [(mx - v.cx) * v.k + v.w / 2, (my - v.cy) * v.k + v.h / 2]; };

    // Contours : tireté à l'encre, trait plein doré pour la zone choisie (verrouillée : cadenas de l'étiquette)
    const world = (f: () => void): void => { ctx.save(); ctx.translate(v.w / 2, v.h / 2); ctx.scale(v.k, v.k); ctx.translate(-v.cx, -v.cy); f(); ctx.restore(); };
    world(() => {
      const [sheet, line] = [rgbCss(PAPER), 'rgba(58,36,16,.62)'], signs = (this.ink ??= this.signs());
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.fillStyle = sheet; ctx.globalAlpha = 0.5; ctx.fill(signs); ctx.globalAlpha = 1;
      ctx.strokeStyle = line; ctx.lineWidth = Math.max(0.55, 1 / v.k); ctx.stroke(signs);
      // Rose des vents, dans la mer du sud-est (vue en hauteur : du nord-est, les boutons sont en bas)
      ctx.translate(268, v.h > v.w ? -252 : 262);
      for (let i = 0; i < 16; i++) {
        const long = i % 4 === 0 ? 30 : i % 2 === 0 ? 19 : 11;
        ctx.fillStyle = 'rgba(243,226,180,.9)'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-3.2, -6); ctx.lineTo(0, -long); ctx.fill();
        ctx.fillStyle = 'rgba(29,17,10,.55)'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(3.2, -6); ctx.lineTo(0, -long); ctx.fill();
        ctx.rotate(Math.PI / 8);
      }
      ctx.strokeStyle = 'rgba(243,226,180,.7)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(0, 0, 21, 0, 7); ctx.stroke();
      label(ctx, 'N', 0, -38, font(12), '#f3e2b4', 'rgba(20,46,58,.8)');
    });
    for (const z of d.zones) {
      let p = this.borders.get(z.id);
      if (!p) this.borders.set(z.id, p = smoothLine(new Path2D(), z.poly, true));
      const path = p, chosen = z.id === this.selected;
      world(() => {
        ctx.lineWidth = (chosen ? 6 : 3.6) / v.k; ctx.strokeStyle = chosen ? 'rgba(29,17,10,.7)' : 'rgba(247,234,200,.45)'; ctx.stroke(path);
        ctx.setLineDash(chosen ? [] : [7 / v.k, 5 / v.k]); ctx.lineWidth = (chosen ? 3 : 1.7) / v.k; ctx.strokeStyle = chosen ? GOLD : 'rgba(58,36,16,.85)'; ctx.stroke(path);
      });
    }
    this.works(ctx, v);

    // Repères : dessinés, puis nommés du plus utile au moins utile sans que deux noms se touchent
    const hits: Hit[] = [], boxes: Array<[number, number, number, number]> = [];
    const free = (x: number, y: number, w: number, h: number): boolean => {
      if (boxes.some(([a, b, c, e]) => Math.abs(a - x) < (c + w) / 2 && Math.abs(b - y) < (e + h) / 2)) return false;
      boxes.push([x, y, w, h]);
      return true;
    };
    for (const t of this.tags) boxes.push([t.x, t.y, t.w, t.h]);
    const names: Array<() => void> = [];
    const mark = (x: number, z: number, name: string, text: string, draw: (x: number, y: number) => void, minZoom = 0, px = 13, off = 15, always = false): void => {
      const [sx, sy] = at(x, z);
      if (sx < -20 || sy < -20 || sx > v.w + 20 || sy > v.h + 20) return;
      if (!always && this.tags.some((t) => Math.abs(t.x - sx) < t.w / 2 + 2 && Math.abs(t.y - sy) < t.h / 2 + 2)) return; // sous une étiquette de zone : attend le zoom
      draw(sx, sy);
      hits.push({ x: sx, y: sy, name, text });
      if (v.k >= minZoom) names.push(() => { ctx.font = font(px); if (free(sx, sy + off, ctx.measureText(name).width + 6, px + 3)) label(ctx, name, sx, sy + off, font(px), PRINT, HALO); });
    };
    for (const g of d.goals) if (g.r > 0) { const [x, y] = at(g.x, g.z); ctx.beginPath(); ctx.arc(x, y, Math.max(11, g.r * v.k), 0, 7); ctx.fillStyle = 'rgba(255,210,87,.25)'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#b77e12'; ctx.stroke(); }
    // De loin, un bourg n'est qu'une maison, et tous ses habitants un seul signe
    const far = v.k < 2.2;
    for (const t of [{ x: 0, z: 0, r: d.safeRadius, name: 'Clairière-du-Vent' }, ...HAMLETS]) {
      const busy = d.npcs.filter((n) => n.marker !== 'none' && Math.hypot(n.x - t.x, n.z - t.z) <= t.r);
      mark(t.x, t.z, t.name, busy.length > 0 ? `Quêtes : ${busy.map((n) => n.name).join(', ')}.` : 'Une étape sans monstre.', (x, y) => {
        if (!far) return;
        glyph(ctx, 'house', x, y, 22, '#9c3f22', HALO);
        if (busy.length > 0) label(ctx, busy.some((n) => n.marker === 'turnin') ? '?' : '!', x + 17, y - 9, font(24), GOLD, DARK);
      }, t.x || t.z ? 0.8 : 0, 14, far ? 19 : (t.r + 1) * v.k, busy.length > 0);
    }
    const zoneName = (id: string): string => d.zones.find((z) => z.id === id)?.name ?? '';
    for (const p of POIS) {
      if (this.known(p.x, p.z)) mark(p.x, p.z, p.name, p.text, (x, y) => glyph(ctx, 'star', x, y, 17, '#c08a1e', PRINT), 1.5);
      else mark(p.x, p.z, 'Lieu à découvrir', 'Va voir sur place.', (x, y) => { ctx.beginPath(); ctx.arc(x, y, 8.5, 0, 7); ctx.fillStyle = 'rgba(247,234,200,.8)'; ctx.fill(); ctx.setLineDash([3, 2.4]); ctx.lineWidth = 1.3; ctx.strokeStyle = PRINT; ctx.stroke(); ctx.setLineDash([]); label(ctx, '?', x, y + 0.5, font(13), PRINT, 'transparent'); }, Infinity);
    }
    for (const c of CAMPS) {
      if (!this.campKnown(c)) continue;
      const lair = c.spawns.some((s) => d.elites.has(s.type)), mobs = d.zones.find((z) => z.id === c.zone)?.mobs;
      const who = c.spawns.map((s) => { const m = mobs?.find((o) => o.type === s.type); return m ? `${m.name}, niv. ${m.level}${lair ? ', élite' : ''}` : s.type; }).join('. ');
      mark(c.x, c.z, c.name, who, (x, y) => glyph(ctx, lair ? 'skull' : 'claws', x, y, lair ? 19 : 15, lair ? '#8a1f12' : PRINT, HALO), 1.9, 12);
    }
    for (const e of PASSAGES) {
      if (this.known(e.x, e.z)) mark(e.x, e.z, e.name, `Passage vers ${e.to.zoneName}${d.unlocked.includes(e.to.zone) ? '' : ', verrouillé comme cette zone'}.`, (x, y) => glyph(ctx, 'arch', x, y, 15, '#2f5c7a', HALO), 1.9, 12);
    }
    if (d.visitor) mark(d.visitor.x, d.visitor.z, d.visitor.name, `${d.visitor.role}, bientôt reparti.`, (x, y) => label(ctx, '!', x, y, font(24), GOLD, DARK), 0.8, 13, 15, true);
    for (const n of d.npcs) {
      const post = OUTPOSTS.find((o) => o.npc === n.id), text = `${n.role}${post ? `, avant-poste : ${zoneName(post.zone)}` : ''}${n.marker === 'turnin' ? '. Quête à rendre' : n.marker === 'available' ? '. Quête à prendre' : ''}.`;
      if (!post && far) continue;
      mark(n.x, n.z, n.name, text, (x, y) => {
        if (post) glyph(ctx, 'flag', x, y, 18, '#2f5c7a', HALO); else if (n.marker === 'none') glyph(ctx, 'crystal', x, y, 11, '#f3e2b4', DARK);
        if (n.marker !== 'none') label(ctx, n.marker === 'turnin' ? '?' : '!', x + (post ? 13 : 0), y - (post ? 5 : 0), font(24), GOLD, DARK);
      }, post ? 1.5 : 3.4, 12, 15, n.marker !== 'none');
    }
    for (const g of d.goals) mark(g.x, g.z, g.label, g.quest, (x, y) => glyph(ctx, 'goal', x, y - (g.r > 0 ? 0 : 18), 21, GOLD, DARK), Infinity, 13, 15, true);
    for (const n of names) n();
    this.hits = hits;
    this.drawLive();
  }

  /** Joueurs, monstres et toi : seuls à être redessinés plusieurs fois par seconde. */
  private drawLive(): void {
    const d = this.data, live = this.live, v = this.view;
    if (!this.sheet || !d || !live || v.w === 0) return;
    const ctx = this.layer(1), at = (x: number, z: number): [number, number] => { const [mx, my] = mapPos(x, z); return [(mx - v.cx) * v.k + v.w / 2, (my - v.cy) * v.k + v.h / 2]; };
    ctx.clearRect(0, 0, v.w, v.h);
    for (const p of live.players) { const [x, y] = at(p.x, p.z); ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fillStyle = '#8fd0ff'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#0d2436'; ctx.stroke(); }
    if (v.k >= 2) for (const m of live.mobs) if (m.state !== 'dead') { const [x, y] = at(m.x, m.z); if (d.elites.has(m.type)) glyph(ctx, 'skull', x, y, 17, '#ffb09a', '#4a0d05'); else { ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fillStyle = '#e2563f'; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = '#4a0d05'; ctx.stroke(); } }
    const [x, y] = at(live.x, live.z);
    glyph(ctx, 'arrow', x, y, 27, '#fff6dc', DARK, live.rot + Math.PI);
  }
}
