import { describe, it, expect } from 'vitest';
import * as Z from '../server/src/zones';

const square = (id: string, x0: number, z0: number, s: number, from?: string): Z.ZoneShape => ({
  id, from, poly: [[x0, z0], [x0 + s, z0], [x0 + s, z0 + s], [x0, z0 + s]],
});

describe('zones polygonales', () => {
  const a = square('a', 10, 10, 20);
  const b = square('b', -40, -40, 20, 'a');
  // Pour la grille (cellules de 12 u) : 25 cellules par zone.
  const cells = [square('a', 30, 30, 60), square('b', -120, -120, 60, 'a')];

  it('pointInPolygon / zoneIdAt', () => {
    expect(Z.zoneIdAt([a, b], 15, 15)).toBe('a');
    expect(Z.zoneIdAt([a, b], -30, -30)).toBe('b');
    expect(Z.zoneIdAt([a, b], 0, 0)).toBeNull();
    expect(Z.zoneIdAt([a, b], 31, 15)).toBeNull();
  });

  it('grille : une cellule appartient à la zone de son centre', () => {
    const g = Z.makeExploreGrid(cells, 150);
    expect(g.n).toBe(25);
    expect(g.zoneCells[0]).toBe(25);
    expect(g.zoneCells[1]).toBe(25);
  });

  it('découverte : une seule fois par cellule, bit persistant', () => {
    const g = Z.makeExploreGrid(cells, 150);
    const bits = new Uint8Array(Z.exploreBitsSize(g));
    expect(Z.discoverAt(g, bits, 45, 45)).toBeGreaterThanOrEqual(0);
    expect(Z.discoverAt(g, bits, 46.5, 46.5)).toBe(-1);
    expect(Z.zoneProgress(g, bits, 'a')).toBeCloseTo(1 / 25, 9);
  });

  it('déverrouillage : la zone suivante exige UNLOCK_RATIO de la précédente', () => {
    const g = Z.makeExploreGrid(cells, 150);
    const bits = new Uint8Array(Z.exploreBitsSize(g));
    expect(Z.unlockedZones(g, bits)).toEqual(['a']);
    // Explore la moitié exacte (12 cellules de 25 = 48 % < 50 %, 13 = 52 %)
    let n = 0;
    for (let idx = 0; idx < g.cellZone.length && n < 13; idx++) {
      if (g.cellZone[idx] === 0) { bits[idx >> 3] |= 1 << (idx & 7); n++; }
    }
    expect(Z.unlockedZones(g, bits)).toEqual(['a', 'b']);
  });

  it('chaîne cyclique : pas de boucle infinie, zone fermée', () => {
    const c1 = square('c1', 0, 0, 5, 'c2');
    const c2 = square('c2', 6, 0, 5, 'c1');
    const g = Z.makeExploreGrid([c1, c2], 50);
    expect(Z.unlockedZones(g, new Uint8Array(Z.exploreBitsSize(g)))).toEqual([]);
  });

  it('lockedAtFrom : jamais bloqué dans sa zone courante, toujours pour y entrer', () => {
    const c = square('c', -60, -40, 20, 'a');
    const shapes = [a, b, c];
    const unlocked = ['a']; // b et c verrouillées
    // Depuis l'intérieur de b (verrouillée) : bouger dedans et en sortir sont libres.
    const fromB = Z.lockedAtFrom(shapes, unlocked, -30, -30);
    expect(fromB(-25, -25)).toBe(false); // toujours dans b
    expect(fromB(0, 0)).toBe(false); // sortie vers la plaine
    expect(fromB(15, 15)).toBe(false); // vers a (déverrouillée)
    // Depuis b vers une autre zone verrouillée (c) : bloqué.
    expect(fromB(-50, -30)).toBe(true);
    // Depuis la plaine : entrer dans b reste bloqué.
    const fromPlain = Z.lockedAtFrom(shapes, unlocked, 0, 0);
    expect(fromPlain(-30, -30)).toBe(true);
    expect(fromPlain(15, 15)).toBe(false);
    // Depuis a : entrer dans b reste bloqué.
    const fromA = Z.lockedAtFrom(shapes, unlocked, 15, 15);
    expect(fromA(-30, -30)).toBe(true);
    // lockedAt classique inchangé : destination seule (bloque aussi de l'intérieur).
    expect(Z.lockedAt(shapes, unlocked)(-30, -30)).toBe(true);
  });

  it('isReachableZone : cible atteignable seulement en zone courante, plaine ou déverrouillée', () => {
    const c = square('c', -60, -40, 20, 'a');
    const shapes = [a, b, c];
    const unlocked = ['a']; // b et c verrouillées
    // Depuis la plaine : b/c inatteignables, plaine et a atteignables.
    expect(Z.isReachableZone(shapes, unlocked, 0, 0, -30, -30)).toBe(false);
    expect(Z.isReachableZone(shapes, unlocked, 0, 0, -50, -30)).toBe(false);
    expect(Z.isReachableZone(shapes, unlocked, 0, 0, 15, 15)).toBe(true);
    expect(Z.isReachableZone(shapes, unlocked, 0, 0, 5, 5)).toBe(true);
    // Depuis l'intérieur de b : b atteignable (même zone), plaine et a atteignables, c non.
    expect(Z.isReachableZone(shapes, unlocked, -30, -30, -25, -25)).toBe(true);
    expect(Z.isReachableZone(shapes, unlocked, -30, -30, 0, 0)).toBe(true);
    expect(Z.isReachableZone(shapes, unlocked, -30, -30, 15, 15)).toBe(true);
    expect(Z.isReachableZone(shapes, unlocked, -30, -30, -50, -30)).toBe(false);
  });

  it('encodage base64 aller-retour, texte invalide => vide', () => {
    const g = Z.makeExploreGrid(cells, 150);
    const bits = new Uint8Array(Z.exploreBitsSize(g));
    Z.discoverAt(g, bits, 45, 45);
    expect(Z.decodeBits(Z.encodeBits(bits), bits.length)).toEqual(bits);
    expect(Z.decodeBits('%%%', 4)).toEqual(new Uint8Array(4));
    expect(Z.decodeBits(undefined, 4)).toEqual(new Uint8Array(4));
  });
});
