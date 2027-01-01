// Zones non circulaires : géométrie (polygones), exploration par cellules et déverrouillage.
// Module PUR (aucune dépendance DOM/Babylon). IDENTIQUE dans server/src, server/cloudflare/src et client/src
// (test de parité dans tests/parity.test.ts).

export type Pt = readonly [number, number];

export interface ZoneShape {
  id: string;
  /** Contour fermé (x, z) d'un polygone simple (non croisé). */
  poly: ReadonlyArray<Pt>;
  /** Zone à explorer (UNLOCK_RATIO) avant d'entrer dans celle-ci. Absent = ouverte d'emblée. */
  from?: string;
}

/**
 * Taille d'une cellule d'exploration (unités de monde). La grille compte 2 × rayon / cellule = 50 cellules de côté :
 * ce nombre est inscrit dans les sauvegardes (un bit par cellule), il ne doit pas changer avec la taille du monde.
 */
export const EXPLORE_CELL = 12;
/** Part des cellules d'une zone à explorer pour déverrouiller la zone suivante. */
export const UNLOCK_RATIO = 0.5;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Ray casting : vrai si (x, z) est à l'intérieur du polygone. */
export function pointInPolygon(x: number, z: number, poly: ReadonlyArray<Pt>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Id de la zone qui contient (x, z), ou null (village, plaine ouverte). */
export function zoneIdAt(zones: ReadonlyArray<ZoneShape>, x: number, z: number): string | null {
  for (const zone of zones) if (pointInPolygon(x, z, zone.poly)) return zone.id;
  return null;
}

/** Grille d'exploration du monde carré [-radius, radius]². Une cellule appartient à la zone de son centre. */
export interface ExploreGrid {
  radius: number;
  n: number; // cellules par côté
  zones: ReadonlyArray<ZoneShape>;
  cellZone: Int16Array; // index dans zones, -1 = plaine
  zoneCells: Int32Array; // nombre de cellules par zone
}

export function makeExploreGrid(zones: ReadonlyArray<ZoneShape>, radius: number): ExploreGrid {
  const n = Math.ceil((2 * radius) / EXPLORE_CELL);
  const cellZone = new Int16Array(n * n).fill(-1);
  const zoneCells = new Int32Array(zones.length);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = -radius + (i + 0.5) * EXPLORE_CELL;
      const z = -radius + (j + 0.5) * EXPLORE_CELL;
      const k = zones.findIndex((zn) => pointInPolygon(x, z, zn.poly));
      if (k >= 0) {
        cellZone[j * n + i] = k;
        zoneCells[k]++;
      }
    }
  }
  return { radius, n, zones, cellZone, zoneCells };
}

/** Taille en octets du bitset d'exploration. */
export function exploreBitsSize(g: ExploreGrid): number {
  return (g.n * g.n + 7) >> 3;
}

export function cellIndexAt(g: ExploreGrid, x: number, z: number): number {
  const i = clamp(Math.floor((x + g.radius) / EXPLORE_CELL), 0, g.n - 1);
  const j = clamp(Math.floor((z + g.radius) / EXPLORE_CELL), 0, g.n - 1);
  return j * g.n + i;
}

export function isExplored(bits: Uint8Array, idx: number): boolean {
  return (bits[idx >> 3] & (1 << (idx & 7))) !== 0;
}

/** Marque la cellule sous (x, z). Renvoie son index si c'est une nouvelle découverte, sinon -1. */
export function discoverAt(g: ExploreGrid, bits: Uint8Array, x: number, z: number): number {
  const idx = cellIndexAt(g, x, z);
  if (isExplored(bits, idx)) return -1;
  bits[idx >> 3] |= 1 << (idx & 7);
  return idx;
}

/** Part (0..1) des cellules de la zone déjà explorées. */
export function zoneProgress(g: ExploreGrid, bits: Uint8Array, zoneId: string): number {
  const k = g.zones.findIndex((z) => z.id === zoneId);
  if (k < 0 || g.zoneCells[k] === 0) return 0;
  let explored = 0;
  for (let idx = 0; idx < g.cellZone.length; idx++) {
    if (g.cellZone[idx] === k && isExplored(bits, idx)) explored++;
  }
  return explored / g.zoneCells[k];
}

/** Zones accessibles : sans prérequis, ou prérequis (et sa chaîne) exploré à UNLOCK_RATIO. */
export function unlockedZones(g: ExploreGrid, bits: Uint8Array): string[] {
  const progress = new Map<string, number>();
  const prog = (id: string): number => {
    let v = progress.get(id);
    if (v === undefined) {
      v = zoneProgress(g, bits, id);
      progress.set(id, v);
    }
    return v;
  };
  const open = (zone: ZoneShape, depth = 0): boolean => {
    if (!zone.from) return true;
    if (depth > g.zones.length) return false; // garde-fou : chaîne cyclique
    const parent = g.zones.find((z) => z.id === zone.from);
    if (!parent) return false;
    return open(parent, depth + 1) && prog(parent.id) >= UNLOCK_RATIO;
  };
  return g.zones.filter((z) => open(z)).map((z) => z.id);
}

/** Prédicat de blocage pour `applyMove` : vrai si (x, z) est dans une zone non déverrouillée. */
export function lockedAt(zones: ReadonlyArray<ZoneShape>, unlocked: ReadonlyArray<string>): (x: number, z: number) => boolean {
  return (x, z) => {
    const id = zoneIdAt(zones, x, z);
    return id !== null && !unlocked.includes(id);
  };
}

/**
 * Variante orientée départ pour `applyMove` : une destination dans une zone
 * verrouillée n'est bloquée que si l'on ne se trouve pas DÉJÀ dans cette zone.
 * Sans cela, un joueur/bot entré dans une zone avant un redéploiement qui
 * re-verrouille celle-ci (grille ou polygones modifiés, bits persistés
 * désalignés) y est figé pour toujours : toute destination y est « bloquée »,
 * la découverte ne se déclenche jamais. Avec cette variante, on peut toujours
 * bouger dans sa zone courante et en sortir ; aller d'une zone verrouillée à
 * une autre reste bloqué.
 */
export function lockedAtFrom(
  zones: ReadonlyArray<ZoneShape>,
  unlocked: ReadonlyArray<string>,
  fromX: number,
  fromZ: number,
): (x: number, z: number) => boolean {
  const fromId = zoneIdAt(zones, fromX, fromZ);
  return (x, z) => {
    const id = zoneIdAt(zones, x, z);
    return id !== null && id !== fromId && !unlocked.includes(id);
  };
}

/**
 * Vrai si une destination est atteignable depuis (fromX, fromZ) au sens de
 * lockedAtFrom : plaine, zone déverrouillée, ou zone courante. Sert aux bots
 * habitants pour ne cibler que des mobs/boss réellement atteignables — sans
 * ce filtre, un bot presse indéfiniment la frontière d'une zone verrouillée
 * derrière laquelle se trouve sa cible (figé, téléporté, recommence…).
 */
export function isReachableZone(
  zones: ReadonlyArray<ZoneShape>,
  unlocked: ReadonlyArray<string>,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
): boolean {
  return !lockedAtFrom(zones, unlocked, fromX, fromZ)(toX, toZ);
}

/** Encodage du bitset en base64 (transport JSON et stockage). */
export function encodeBits(bits: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bits.length; i++) s += String.fromCharCode(bits[i]);
  return btoa(s);
}

/** Décodage tolérant : texte invalide ou absent => bitset vide. */
export function decodeBits(text: unknown, size: number): Uint8Array {
  const out = new Uint8Array(size);
  if (typeof text !== 'string') return out;
  let raw = '';
  try {
    raw = atob(text);
  } catch {
    return out;
  }
  for (let i = 0; i < Math.min(size, raw.length); i++) out[i] = raw.charCodeAt(i) & 255;
  return out;
}
