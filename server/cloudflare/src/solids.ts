// Ce qui arrête un corps : bâti, arbres, rochers et personnages à poste fixe (solids-data.ts, tiré du décor affiché).
// Module PUR, IDENTIQUE dans server/src, server/cloudflare/src et client/src (parité testée).
import { FOOTPRINTS, PLANTS } from './solids-data.js';

/** Rayon au sol d'un personnage. */
export const BODY = 0.35;
/** Rayon du pied de chaque espèce, à la taille 1. Les autres (buisson, ajonc…) se traversent. */
export const TRUNKS: Record<string, number> = {
  chene: 0.36, bouleau: 0.2, roux: 0.26, sapin: 0.34, 'sapin-neige': 0.34, pin: 0.32, saule: 0.45, 'arbre-mort': 0.34, souche: 0.38, rocher: 1.2, aiguille: 1.05,
};

/** Boîte aux coins arrondis : demi-côtés `w` et `d` tournés de (c, s), plus un rayon `r` (un rond n'a pas de côtés). */
interface Solid { x: number; z: number; w: number; d: number; c: number; s: number; r: number }
const CELL = 4, REACH = 0.6; // maille de recherche, et plus grand corps qu'elle sert
const cells = new Map<number, Solid[]>(), NONE: Solid[] = [];
const keyAt = (x: number, z: number): number => Math.floor(x / CELL) * 1000 + Math.floor(z / CELL);

function add(x: number, z: number, w: number, d: number, a: number, r: number): void {
  const o = { x, z, w, d, c: Math.cos(a), s: Math.sin(a), r }, far = Math.hypot(w, d) + r + REACH;
  for (let i = Math.floor((x - far) / CELL); i * CELL < x + far; i++) {
    for (let j = Math.floor((z - far) / CELL); j * CELL < z + far; j++) {
      const key = i * 1000 + j, list = cells.get(key);
      if (list) list.push(o); else cells.set(key, [o]);
    }
  }
}
for (const [x, z, w, d, a] of Object.values(FOOTPRINTS).flat()) if (a === undefined) add(x, z, 0, 0, 0, w); else add(x, z, w, d, a, 0);
for (const [id, list] of Object.entries(PLANTS)) for (const [x, z, size] of list) if (TRUNKS[id]) add(x, z, 0, 0, 0, TRUNKS[id] * size);

/** Sort un corps des obstacles, au plus court. `stuck` : il en touche encore un, coincé entre plusieurs. */
export function pushOut(x: number, z: number, body = BODY): { x: number; z: number; stuck: boolean } {
  let stuck = true;
  for (let pass = 0; pass < 5 && stuck; pass++) {
    stuck = false;
    for (const o of cells.get(keyAt(x, z)) ?? NONE) {
      const dx = x - o.x, dz = z - o.z, r = o.r + body;
      let u = dx * o.c + dz * o.s, v = dz * o.c - dx * o.s;
      const pu = Math.max(-o.w, Math.min(o.w, u)), pv = Math.max(-o.d, Math.min(o.d, v)), gap = Math.hypot(u - pu, v - pv);
      if (gap >= r - 1e-9) continue;
      stuck ||= gap < r - 0.01; // un centimètre ne se voit pas
      if (gap > 1e-6) { u = pu + ((u - pu) * r) / gap; v = pv + ((v - pv) * r) / gap; }
      // Dedans (téléporté, sauvegarde d'avant les murs) : on sort par le côté le plus proche, au sud d'un rond.
      else if (o.w - Math.abs(u) < o.d - Math.abs(v)) u = (u < 0 ? -1 : 1) * (o.w + r);
      else v = (v < 0 ? -1 : 1) * (o.d + r);
      x = o.x + u * o.c - v * o.s; z = o.z + u * o.s + v * o.c;
    }
  }
  return { x, z, stuck };
}

export function isFree(x: number, z: number, body = BODY): boolean {
  const out = pushOut(x, z, body);
  return out.x === x && out.z === z;
}

/** Point libre le plus proche : où poser un corps qui apparaît (sauvegarde d'avant les murs, monstre, téléportation). */
export function freeSpot(x: number, z: number, body = BODY): { x: number; z: number } {
  if (isFree(x, z, body)) return { x, z };
  for (let r = 0.5; r < 12; r += 0.5) {
    for (let a = 0; a < 16; a++) {
      const px = x + Math.cos((a * Math.PI) / 8) * r, pz = z + Math.sin((a * Math.PI) / 8) * r;
      if (isFree(px, pz, body + 0.1)) return { x: px, z: pz }; // à l'aise : jamais dans une fente sans issue
    }
  }
  return { x, z };
}
