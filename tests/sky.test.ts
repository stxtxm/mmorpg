import { describe, it, expect } from 'vitest';
import { Constants } from '@babylonjs/core/Engines/constants';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { buildWoWWorld } from '../client/src/world';
import { skyStateAt } from '../client/src/daynight';
import { nullScene } from './null-scene';

describe('ciel, astres et halos', () => {
  const scene = nullScene();
  const world = buildWoWWorld(scene, { radius: 100, quality: 'low' });
  const mat = (name: string): StandardMaterial => scene.getMaterialByName(name) as StandardMaterial;

  it('le ciel se teinte : dégradé en texture diffuse, teinte en émissif, matériau non gelé', () => {
    const sky = mat('skyMat');
    expect(sky.diffuseTexture).not.toBeNull();
    expect(sky.emissiveTexture).toBeNull(); // émissif + texture émissive s'additionnent : ciel blanc
    expect(sky.isFrozen).toBe(false); // gelé, il ne renverrait plus sa teinte
    world.applySky(skyStateAt(0));
    expect(sky.emissiveColor.asArray()).toEqual(skyStateAt(0).skyTint);
  });

  it('halos, astres et étoiles ajoutent leur couleur au décor au lieu de le blanchir', () => {
    for (const name of ['haloMat', 'glintMat', 'windowGlowMat', 'sunMat', 'moonMat', 'starMat']) {
      expect(mat(name).emissiveColor.asArray(), name).toEqual([0, 0, 0]);
      expect(mat(name).alphaMode, name).toBe(Constants.ALPHA_ADD);
    }
  });

  it('un seul astre est affiché, au-dessus de l’horizon : la lune la nuit, le soleil le jour', () => {
    const sun = scene.getMeshByName('sun')!; const moon = scene.getMeshByName('moon')!;
    world.applySky(skyStateAt(0));
    expect([sun.isEnabled(), moon.isEnabled()]).toEqual([false, true]);
    expect(moon.position.y).toBeGreaterThan(0);
    world.applySky(skyStateAt(0.5));
    expect([sun.isEnabled(), moon.isEnabled()]).toEqual([true, false]);
    expect(sun.position.y).toBeGreaterThan(0);
  });
});
