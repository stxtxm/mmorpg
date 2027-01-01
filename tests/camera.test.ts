import { describe, it, expect } from 'vitest';
import { CAMERA_FAR, CAMERA_FOV, CAMERA_NEAR, cameraOffsetFor, clearView } from '../client/src/camera';
import { reliefHeight } from '../client/src/biomes';
import { WORLD_SEED } from '../client/src/world';
import { loadSettings } from '../client/src/settings';

const AIM_Y = 1.25; // la caméra vise un peu au-dessus des pieds (main.ts)

/** Part de l'écran (depuis le haut) où tombe l'horizon, pour un écran paysage. */
function horizonFromTop(distance: number): number {
  const o = cameraOffsetFor(distance, 16 / 10);
  const down = Math.atan2(o.y - AIM_Y, o.z); // plongée du regard sous l'horizontale
  return 0.5 - (0.5 * Math.tan(down)) / Math.tan(CAMERA_FOV / 2);
}

describe('cameraOffsetFor', () => {
  it('au zoom par défaut on voit l’horizon en haut de l’écran, et le ciel s’ouvre en se rapprochant', () => {
    expect(horizonFromTop(loadSettings().cameraDistance)).toBeGreaterThan(0.08);
    expect(horizonFromTop(loadSettings().cameraDistance)).toBeLessThan(0.2);
    expect(horizonFromTop(CAMERA_NEAR)).toBeGreaterThan(0.3);
  });

  it('la plongée croît avec la distance, de 13° à 30°, longueur = distance', () => {
    const pitch = (d: number): number => { const o = cameraOffsetFor(d, 1.6); return (Math.atan2(o.y, o.z) * 180) / Math.PI; };
    for (let d = CAMERA_NEAR; d <= CAMERA_FAR; d += 2) {
      const o = cameraOffsetFor(d, 1.6);
      if (d > CAMERA_NEAR) expect(pitch(d)).toBeGreaterThan(pitch(d - 2));
      expect(Math.hypot(o.y, o.z)).toBeCloseTo(d, 6);
    }
    expect(pitch(CAMERA_NEAR)).toBeCloseTo(13, 6);
    expect(pitch(CAMERA_FAR)).toBeCloseTo(30, 6);
  });

  it('en portrait la caméra recule (même plongée)', () => {
    const land = cameraOffsetFor(20, 1.6), port = cameraOffsetFor(20, 0.5);
    expect(Math.hypot(port.y, port.z)).toBeGreaterThan(Math.hypot(land.y, land.z));
    expect(port.y / port.z).toBeCloseTo(land.y / land.z, 9);
  });
});

describe('clearView', () => {
  it('ne touche à rien sur le plat, et passe au-dessus d’une butte', () => {
    expect(clearView(AIM_Y, 6, () => 0)).toBe(6);
    const hill = (f: number): number => (f > 0.3 && f < 0.7 ? 5 : 0), cam = clearView(AIM_Y, 6, hill);
    expect(AIM_Y + (cam - AIM_Y) * 0.5).toBeGreaterThan(5.5); // à mi-chemin, le regard franchit la crête
    expect(clearView(AIM_Y, 6, (f) => (f === 1 ? 9 : 0))).toBeCloseTo(10.4); // jamais sous terre
  });

  it('au pied des collines du Moulin du Gué, le joueur reste visible', () => {
    const o = cameraOffsetFor(20, 1.6), x = -30, z = 110, y = reliefHeight(x, z, WORLD_SEED);
    const ground = (f: number): number => reliefHeight(x, z + o.z * f, WORLD_SEED), aim = y + AIM_Y;
    const hidden = (cam: number): boolean => Array.from({ length: 40 }, (_, i) => (i + 0.5) / 40).some((f) => ground(f) > aim + (cam - aim) * f);
    expect(hidden(y + o.y)).toBe(true);
    expect(hidden(clearView(aim, y + o.y, ground))).toBe(false);
  });
});
