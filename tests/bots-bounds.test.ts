import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_WORLD_RADIUS,
  MOB_WORLD_RADIUS,
  isMobOutOfBounds,
  playerOutOfBoundsAxes,
  resolveWorldRadius,
  xpToNextMismatch,
  zoneAt,
} from '../scripts/bots/world-bounds.mjs';
import { ZONES } from '../server/src/gameplay';
import { zoneIdAt } from '../server/src/zones';

const root = resolve(import.meta.dirname, '..');

function exportedConst(file: string, name: string): number {
  const src = readFileSync(resolve(root, file), 'utf8');
  const m = src.match(new RegExp(`export const ${name} = ([0-9]+)`));
  if (!m) throw new Error(`${name} introuvable dans ${file}`);
  return Number(m[1]);
}

describe('bornes monde des bots clients (issue #128)', () => {
  it('les constantes miroirs restent alignées sur le serveur', () => {
    expect(DEFAULT_WORLD_RADIUS).toBe(exportedConst('server/src/movement.ts', 'WORLD_RADIUS'));
    expect(DEFAULT_WORLD_RADIUS).toBe(exportedConst('server/cloudflare/src/movement.ts', 'WORLD_RADIUS'));
    expect(MOB_WORLD_RADIUS).toBe(exportedConst('server/src/mobs.ts', 'MOB_WORLD_RADIUS'));
    expect(MOB_WORLD_RADIUS).toBe(exportedConst('server/cloudflare/src/mobs.ts', 'MOB_WORLD_RADIUS'));
  });

  it('resolveWorldRadius : welcome valide prime, sinon repli sûr', () => {
    expect(resolveWorldRadius(80)).toBe(80);
    expect(resolveWorldRadius(undefined)).toBe(100);
    expect(resolveWorldRadius(undefined, 42)).toBe(42);
    expect(resolveWorldRadius(0, 42)).toBe(42);
    expect(resolveWorldRadius(-5)).toBe(100);
    expect(resolveWorldRadius(Number.NaN)).toBe(100);
    expect(resolveWorldRadius('100' as unknown as number)).toBe(100);
    expect(resolveWorldRadius(undefined, Number.NaN)).toBe(100);
  });

  it('joueurs : plus de faux positifs dans ±100, détection réelle au-delà de R+1', () => {
    // Positions du rapport #128 (ancien seuil 50) : désormais saines.
    expect(playerOutOfBoundsAxes({ x: -58.01, z: -51.2 })).toEqual([]);
    // Extrêmes légitimes des zones du monde (±100).
    expect(playerOutOfBoundsAxes({ x: -94.2, z: -76.2 })).toEqual([]);
    expect(playerOutOfBoundsAxes({ x: 100, z: -100 })).toEqual([]);
    // Tolérance +1 : |x| = R+1 passe encore, au-delà est signalé.
    expect(playerOutOfBoundsAxes({ x: 101, z: 0 })).toEqual([]);
    expect(playerOutOfBoundsAxes({ x: 101.01, z: 0 })).toEqual(['x']);
    expect(playerOutOfBoundsAxes({ x: 0, z: -102 })).toEqual(['z']);
    // Rayon explicite (ex. ancien monde 50) : le même x=-58 est hors bornes.
    expect(playerOutOfBoundsAxes({ x: -58, z: 0 }, 50)).toEqual(['x']);
    // Axe non fini : pas signalé ici (relève de pos_nan chez l'appelant).
    expect(playerOutOfBoundsAxes({ x: Number.NaN, z: 200 })).toEqual(['z']);
  });

  it('mobs : contrôle euclidien ≤ 97 (+1), pas par axe', () => {
    // Faux positifs du rapport #128 (hypot 67-79) : sains.
    expect(isMobOutOfBounds({ x: -49.78, z: -61.79 })).toBe(false);
    expect(isMobOutOfBounds({ x: -56.96, z: -36.31 })).toBe(false);
    expect(isMobOutOfBounds({ x: 97, z: 0 })).toBe(false);
    // Hors disque alors que chaque axe < 100 : détecté.
    expect(isMobOutOfBounds({ x: 95, z: 55 })).toBe(true);
    expect(isMobOutOfBounds({ x: 60, z: 80 })).toBe(true); // hypot = 100
    expect(isMobOutOfBounds({ x: 98.01, z: 0 })).toBe(true);
    // Non fini : pas signalé ici (relève de mob_pos_nan).
    expect(isMobOutOfBounds({ x: Number.NaN, z: 0 })).toBe(false);
  });

  it('zoneAt : même zone que le serveur (zoneIdAt) sur tout le monde', () => {
    let inZones = 0;
    for (let x = -100; x <= 100; x += 2.5) {
      for (let z = -100; z <= 100; z += 2.5) {
        const id = zoneIdAt(ZONES, x, z);
        expect(zoneAt(ZONES, x, z)).toBe(id);
        if (id) inZones += 1;
      }
    }
    expect(inZones).toBeGreaterThan(500); // les six zones sont bien traversées
    expect(zoneAt(undefined, 0, 0)).toBeNull();
  });

  it('xpToNext : 0 au niveau maximal et seulement là ; rien à juger sans `maxLevel`', () => {
    expect(xpToNextMismatch({ level: 16, xpToNext: 0 }, 16)).toBe(false);
    expect(xpToNextMismatch({ level: 15, xpToNext: 22_500 }, 16)).toBe(false);
    expect(xpToNextMismatch({ level: 15, xpToNext: 0 }, 16)).toBe(true); // progression bloquée sous le plafond
    expect(xpToNextMismatch({ level: 16, xpToNext: 25_600 }, 16)).toBe(true); // plafond qui réclame encore de l'XP
    expect(xpToNextMismatch({ level: 3, xpToNext: 0 }, undefined)).toBe(false); // serveur d'avant la refonte
    expect(xpToNextMismatch({ level: 3 }, 16)).toBe(false);
  });
});
