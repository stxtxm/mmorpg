import { describe, it, expect } from 'vitest';
import {
  DEFAULT_WORLD_RADIUS,
  MOB_WORLD_RADIUS,
  isOutOfBounds,
  resolveWorldRadius,
  xpToNextMismatch,
  zoneAt,
} from '../scripts/bots/world-bounds.mjs';
import { ZONES } from '../server/src/gameplay';
import { WORLD_RADIUS } from '../server/src/geography';
import * as serverMobs from '../server/src/mobs';
import { zoneIdAt } from '../server/src/zones';

describe('bornes monde des bots clients (issue #128)', () => {
  it('les constantes miroirs restent alignées sur le serveur', () => {
    expect(DEFAULT_WORLD_RADIUS).toBe(WORLD_RADIUS);
    expect(MOB_WORLD_RADIUS).toBe(serverMobs.MOB_WORLD_RADIUS);
  });

  it('resolveWorldRadius : welcome valide prime, sinon repli sûr', () => {
    expect(resolveWorldRadius(80)).toBe(80);
    expect(resolveWorldRadius(undefined)).toBe(WORLD_RADIUS);
    expect(resolveWorldRadius(undefined, 42)).toBe(42);
    expect(resolveWorldRadius(0, 42)).toBe(42);
    expect(resolveWorldRadius(-5)).toBe(WORLD_RADIUS);
    expect(resolveWorldRadius(Number.NaN)).toBe(WORLD_RADIUS);
    expect(resolveWorldRadius('100' as unknown as number)).toBe(WORLD_RADIUS);
    expect(resolveWorldRadius(undefined, Number.NaN)).toBe(WORLD_RADIUS);
  });

  it('île ronde : contrôle euclidien (R + 1 de tolérance), pas par axe', () => {
    // Extrêmes légitimes : une plage et le fond des zones.
    expect(isOutOfBounds({ x: -282.6, z: -6 }, WORLD_RADIUS)).toBe(false);
    expect(isOutOfBounds({ x: WORLD_RADIUS + 1, z: 0 }, WORLD_RADIUS)).toBe(false);
    expect(isOutOfBounds({ x: WORLD_RADIUS + 1.01, z: 0 }, WORLD_RADIUS)).toBe(true);
    // En pleine mer alors que chaque axe est sous le rayon : détecté.
    expect(isOutOfBounds({ x: 250, z: 250 }, WORLD_RADIUS)).toBe(true);
    expect(isOutOfBounds({ x: 0, z: -296 }, WORLD_RADIUS)).toBe(false);
    expect(isOutOfBounds({ x: 0, z: -296 }, MOB_WORLD_RADIUS)).toBe(true); // un monstre reste plus près du centre
    // Rayon explicite (ex. ancien monde 50).
    expect(isOutOfBounds({ x: -58, z: 0 }, 50)).toBe(true);
    // Non fini : pas signalé ici (relève de pos_nan et mob_pos_nan chez l'appelant).
    expect(isOutOfBounds({ x: Number.NaN, z: 400 }, WORLD_RADIUS)).toBe(false);
  });

  it('zoneAt : même zone que le serveur (zoneIdAt) sur tout le monde', () => {
    let inZones = 0;
    for (let x = -WORLD_RADIUS; x <= WORLD_RADIUS; x += 7.5) {
      for (let z = -WORLD_RADIUS; z <= WORLD_RADIUS; z += 7.5) {
        const id = zoneIdAt(ZONES, x, z);
        expect(zoneAt(ZONES, x, z)).toBe(id);
        if (id) inZones += 1;
      }
    }
    expect(inZones).toBeGreaterThan(500); // toutes les zones sont bien traversées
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
