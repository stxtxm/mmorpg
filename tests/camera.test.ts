import { describe, it, expect } from 'vitest';
import { CAMERA_FAR, CAMERA_NEAR, cameraOffsetFor } from '../client/src/camera';

// Champ vertical de la FreeCamera (main.ts garde la valeur par défaut de Babylon) et visée au-dessus des pieds.
const FOV = 0.8;
const AIM_Y = 1.25;

/** Part de l'écran (depuis le haut) où tombe l'horizon, pour un écran paysage. */
function horizonFromTop(distance: number): number {
  const o = cameraOffsetFor(distance, 16 / 10);
  const down = Math.atan2(o.y - AIM_Y, o.z); // plongée du regard sous l'horizontale
  return 0.5 - (0.5 * Math.tan(down)) / Math.tan(FOV / 2);
}

describe('cameraOffsetFor', () => {
  it('au zoom le plus proche, l’horizon tombe dans les 15 % hauts de l’écran', () => {
    const top = horizonFromTop(CAMERA_NEAR);
    expect(top).toBeGreaterThan(0);
    expect(top).toBeLessThan(0.15);
  });

  it('la plongée croît avec la distance, de 25° à 35°, longueur = distance', () => {
    let last = -Infinity;
    for (let d = CAMERA_NEAR; d <= CAMERA_FAR; d += 2) {
      const o = cameraOffsetFor(d, 1.6);
      const pitch = (Math.atan2(o.y, o.z) * 180) / Math.PI;
      expect(pitch).toBeGreaterThan(last);
      last = pitch;
      expect(Math.hypot(o.y, o.z)).toBeCloseTo(d, 6);
    }
    expect((Math.atan2(cameraOffsetFor(CAMERA_NEAR, 1.6).y, cameraOffsetFor(CAMERA_NEAR, 1.6).z) * 180) / Math.PI).toBeCloseTo(25, 6);
    expect(last).toBeCloseTo(35, 6);
  });

  it('en portrait la caméra recule (même plongée)', () => {
    const land = cameraOffsetFor(20, 1.6), port = cameraOffsetFor(20, 0.5);
    expect(Math.hypot(port.y, port.z)).toBeGreaterThan(Math.hypot(land.y, land.z));
    expect(port.y / port.z).toBeCloseTo(land.y / land.z, 9);
  });
});
