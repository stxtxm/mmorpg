import { describe, expect, it } from 'vitest';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { createMobSystem, growIn } from '../client/src/entities';
import { SLAM_WINDUP_MS, type MobView } from '../client/src/protocol';
import { nullScene } from './null-scene';

const wolf: MobView = { id: 'm1', type: 'croc-noir', x: 0, z: 0, hp: 10, maxHp: 10, level: 4, state: 'chase' };

describe('monstres à l’écran', () => {
  it('glissent d’un snapshot du serveur à l’autre, sans dépasser le dernier', () => {
    const scene = nullScene(), mobs = createMobSystem(scene, () => 0);
    mobs.sync([wolf], 1000);
    mobs.update(0, 0, 1000);
    mobs.sync([{ ...wolf, x: 1 }], 1100);
    const x = (renderTime: number): number => { mobs.update(0.05, 0, renderTime); return scene.getTransformNodeByName('mob_m1')!.position.x; };
    expect(x(1025)).toBeCloseTo(0.25, 6);
    expect(x(1050)).toBeCloseTo(0.5, 6);
    expect(x(1500)).toBe(1);
    mobs.dispose();
  });

  it('un élite qui arme sa frappe marque la zone au sol, à son rayon exact ; elle s’éteint après le coup', () => {
    const scene = nullScene(), mobs = createMobSystem(scene, () => 2, (type) => (type === 'croc-noir' ? 4.5 : undefined));
    const now = performance.now(), zone = () => scene.getMeshByName('telegraphe');
    mobs.sync([wolf], 1000);
    mobs.update(0, now, 1000);
    expect(zone()).toBeNull();
    mobs.sync([{ ...wolf, x: 3, state: 'windup' }], 1100);
    mobs.update(0.016, now + 10, 1100);
    expect(zone()!.isEnabled()).toBe(true);
    const pos = zone()!.getVerticesData(VertexBuffer.PositionKind)!;
    let reach = 0;
    for (let i = 0; i < pos.length; i += 3) { reach = Math.max(reach, Math.hypot(pos[i] - 3, pos[i + 2])); expect(pos[i + 1]).toBeGreaterThan(2); }
    expect(reach).toBeCloseTo(4.5, 4);
    mobs.sync([{ ...wolf, x: 3 }], 1200); // la frappe est partie
    mobs.update(0.016, performance.now() + SLAM_WINDUP_MS * 1.5, 1200);
    expect(zone()!.isEnabled()).toBe(false);
    mobs.dispose();
    expect(zone()).toBeNull();
  });

  it('entrent en scène en grandissant, en un quart de seconde', () => {
    expect(growIn(1000, 1000)).toBeCloseTo(0.2);
    expect(growIn(1000, 1100)).toBeGreaterThan(0.5);
    expect(growIn(1000, 1250)).toBe(1);
  });
});
