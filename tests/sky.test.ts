import { describe, it, expect } from 'vitest';
import { Constants } from '@babylonjs/core/Engines/constants';
import { decorKit } from '../client/src/decor';
import { skyStateAt } from '../client/src/daynight';
import { createSky } from '../client/src/sky';
import { nullScene } from './null-scene';

describe('ciel et halos', () => {
  const scene = nullScene();

  it('un seul mesh, hors brouillard, qui suit la caméra ; reconstruit sans rien laisser', () => {
    const sky = createSky(scene, { radius: 200 });
    sky.apply(skyStateAt(0));
    expect(scene.meshes.map((m) => m.name)).toEqual(['sky']);
    const dome = scene.getMeshByName('sky')!;
    expect(dome.applyFog).toBe(false);
    expect(dome.infiniteDistance).toBe(true);
    sky.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toHaveLength(0);
  });

  it('les halos ajoutent leur couleur au décor au lieu de le blanchir', () => {
    const { halo } = decorKit(scene);
    expect(halo.emissiveColor.asArray()).toEqual([0, 0, 0]);
    expect(halo.alphaMode).toBe(Constants.ALPHA_ADD);
  });
});
