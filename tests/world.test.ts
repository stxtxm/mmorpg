import { describe, expect, it } from 'vitest';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { reliefHeight, deckHeight } from '../client/src/biomes';
import { skyStateAt } from '../client/src/daynight';
import { DECKS, WATER_LEVEL } from '../client/src/geography';
import { SITES } from '../client/src/places';
import type { Quality } from '../client/src/settings';
import { WORLD_SEED, createWorld } from '../client/src/world';
import { nullScene } from './null-scene';

function build(quality: Quality, at = { x: 0, z: 0 }) {
  const scene = nullScene();
  scene.activeCamera = new FreeCamera('cam', new Vector3(at.x, 8, at.z + 18), scene);
  const sun = new DirectionalLight('sun', new Vector3(-0.5, -1, -0.4), scene);
  return { scene, sun, world: createWorld(scene, { quality, at, sun: quality === 'low' ? undefined : sun }) };
}

describe('monde affiché', () => {
  const { scene, sun, world } = build('medium');
  const names = (): string[] => scene.meshes.map((m) => m.name);

  it('construit autour du joueur avant la première image, le reste ensuite, le plus proche d’abord', () => {
    expect(names()).toContain('village');
    expect(world.building()).toBe(true);
    const before = scene.meshes.length;
    for (let i = 0; i < 3; i++) world.update(0.016, { x: 0, y: 0, z: 0 });
    expect(scene.meshes.length).toBeGreaterThanOrEqual(before);
    world.finish();
    expect(world.building()).toBe(false);
    for (const s of SITES) expect(names(), s.id).toContain(s.id);
  }, 30000);

  it('aucun sommet invalide, et chaque décor reste près de son lieu', () => {
    for (const m of scene.meshes) {
      const pos = m.getVerticesData(VertexBuffer.PositionKind);
      if (pos) expect(pos.every(Number.isFinite), m.name).toBe(true);
    }
    for (const s of SITES) {
      const { boundingSphere: b } = scene.getMeshByName(s.id)!.getBoundingInfo();
      expect(Math.hypot(b.centerWorld.x - s.x, b.centerWorld.z - s.z), s.id).toBeLessThan(18);
      expect(b.radiusWorld, s.id).toBeLessThan(45);
    }
  });

  it('on marche sur le sol affiché, sur les planchers, et on patauge au lieu de couler', () => {
    for (const [x, z] of [[0, 0], [60, 24], [-31, -80], [150, -170], [-140, 120]]) expect(Math.abs(world.heightAt(x, z) - reliefHeight(x, z, WORLD_SEED))).toBeLessThan(0.9);
    for (const d of DECKS) expect(world.heightAt(d.x, d.z)).toBeCloseTo(deckHeight(d.x, d.z), 5);
    expect(world.heightAt(0, 299)).toBeGreaterThan(WATER_LEVEL - 1);
  });

  it('halos allumés la nuit seulement, et jamais s’ils sont désactivés', () => {
    const lit = (): number => scene.meshes.filter((m) => m.name.endsWith('_halos') && m.isEnabled()).length;
    world.setHalos(1);
    world.applySky(skyStateAt(0.5));
    expect(lit()).toBe(0);
    world.applySky(skyStateAt(0));
    expect(lit()).toBeGreaterThan(5);
    world.setHalos(0);
    world.applySky(skyStateAt(0));
    expect(lit()).toBe(0);
  });

  it('la carte d’ombres ne contient que les décors proches', () => {
    const casters = (): string[] => (sun.getShadowGenerator()!.getShadowMap()!.renderList ?? []).map((m) => m.name);
    world.update(0.016, { x: 0, y: 0, z: 0 });
    expect(casters()).toContain('village');
    const far = SITES.filter((s) => Math.hypot(s.x, s.z) > 80);
    expect(casters().filter((n) => far.some((s) => s.id === n))).toEqual([]);
    const s = far[0];
    world.update(0.016, { x: s.x, y: 0, z: s.z });
    expect(casters()).toContain(s.id);
    expect(casters()).not.toContain('village');
  });

  it('reculer la caméra sur place montre la végétation qui entre dans le champ', () => {
    const stay = { x: 0, y: 0, z: 0 }, cam = scene.activeCamera as FreeCamera, z = cam.position.z;
    const shown = (): number => scene.meshes.reduce((n, m) => n + (m instanceof Mesh && m.isEnabled() ? m.thinInstanceCount : 0), 0);
    world.update(0.016, stay);
    const before = shown();
    cam.position.z = z + 12; // réglage « Distance de la caméra »
    world.update(0.016, stay);
    expect(shown()).toBeGreaterThan(before);
    cam.position.z = z;
    world.update(0.016, stay);
    expect(shown()).toBe(before);
  });

  it('l’air change avec la région : plus dense et plus vert au marais que dans la prairie', () => {
    const air = (x: number, z: number): [number, number] => {
      world.update(0, { x, y: 0, z });
      for (let i = 0; i < 80; i++) world.applySky(skyStateAt(0.5));
      return [scene.fogDensity, scene.fogColor.g / scene.fogColor.b];
    };
    const [prairie, marais] = [air(0, 0), air(140, 160)];
    expect(marais[0]).toBeGreaterThan(prairie[0] * 1.3);
    expect(marais[1]).toBeGreaterThan(prairie[1] * 1.1);
  });

  it('se démonte sans rien laisser dans la scène (changement de qualité)', () => {
    world.dispose();
    expect(names()).toEqual([]);
  });

  it('qualité basse, arrivée loin du village : le décor du joueur d’abord, sans ombres portées', () => {
    const low = build('low', { x: 140, z: 160 });
    const meshes = low.scene.meshes.map((m) => m.name);
    expect(meshes).not.toContain('village');
    expect(meshes.some((n) => n.startsWith('terrain_'))).toBe(true);
    expect(low.sun.getShadowGenerator()).toBeNull();
    // Réapparition au village pendant le chantier : tout ce qui l'entoure est là dès l'image suivante.
    low.world.update(0.016, { x: 140, y: 0, z: 160 });
    expect(low.scene.getMeshByName('village')).toBeNull();
    low.world.update(0.016, { x: 0, y: 0, z: 0 });
    expect(low.scene.getMeshByName('village')).not.toBeNull();
    expect(low.world.building()).toBe(true);
    low.world.dispose();
  }, 30000);
});
