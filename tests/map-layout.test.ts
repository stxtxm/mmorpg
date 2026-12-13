import { describe, it, expect } from 'vitest';
import { mapLayout } from '../client/src/hud';
import { VILLAGE_SAFE_RADIUS, ZONES } from '../server/src/gameplay';

const W = 19, H = 11; // demi-taille d'une étiquette (cf. hud.ts)
const inView = (v: { x: number; y: number; size: number }, x: number, y: number): boolean =>
  x >= v.x && x <= v.x + v.size && y >= v.y && y <= v.y + v.size;

describe('cadrage de la carte', () => {
  const { view, labels } = mapLayout(ZONES, VILLAGE_SAFE_RADIUS);

  it('contient toutes les zones du catalogue, sans garder la vue fixe du monde entier', () => {
    for (const z of ZONES) for (const [x, zz] of z.poly) expect(inView(view, -x, zz)).toBe(true);
    expect(view.size).toBeLessThan(208);
  });

  it('pose chaque étiquette dans le cadre et hors du village', () => {
    expect(labels).toHaveLength(ZONES.length);
    for (const l of labels) {
      expect(inView(view, l.x - W, l.y - H)).toBe(true);
      expect(inView(view, l.x + W, l.y + H)).toBe(true);
      // Distance du centre du village au rectangle de l'étiquette.
      const d = Math.hypot(Math.max(Math.abs(l.x) - W, 0), Math.max(Math.abs(l.y) - H, 0));
      expect(d).toBeGreaterThanOrEqual(VILLAGE_SAFE_RADIUS);
    }
  });

  it('s\'agrandit quand une zone est ajoutée (rien de codé en dur)', () => {
    const far = { poly: [[70, 60], [95, 60], [95, 90], [70, 90]] as Array<[number, number]> };
    const wider = mapLayout([...ZONES, far], VILLAGE_SAFE_RADIUS);
    expect(wider.view.size).toBeGreaterThan(view.size);
    for (const [x, z] of far.poly) expect(inView(wider.view, -x, z)).toBe(true);
  });
});
