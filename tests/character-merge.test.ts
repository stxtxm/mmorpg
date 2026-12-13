import { describe, it, expect } from 'vitest';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { CHARACTER_PRESETS, createCharacter } from '../client/src/character';
import { nullScene } from './null-scene';

// V10 : un personnage = ses pièces fusionnées par os sur les matériaux partagés de la scène.
describe('personnages fusionnés par os', () => {
  it('chaque classe tient en 15 meshes au plus et ne crée aucun matériau par personnage', () => {
    const scene = nullScene();
    createCharacter(scene, CHARACTER_PRESETS[0].design, 'amorce');
    const mats = scene.materials.length;
    for (const preset of CHARACTER_PRESETS) {
      const ch = createCharacter(scene, preset.design, preset.id);
      const meshes = ch.root.getChildMeshes(false);
      // 14 os peints au plus (+ le cristal du mage, seule pièce animée seule).
      expect(meshes.length, preset.id).toBeLessThanOrEqual(15);
      expect(meshes.every((m) => m.material && scene.materials.includes(m.material)), preset.id).toBe(true);
    }
    expect(scene.materials.length).toBe(mats);
  });

  it('applyDesign recolore les sommets sans matériau neuf ; cape et arme se masquent', () => {
    const scene = nullScene();
    const design = CHARACTER_PRESETS[0].design;
    const ch = createCharacter(scene, design, 'teinte');
    const mats = scene.materials.length;
    const colors = (): number[] => ch.root.getChildMeshes(false).flatMap((m) => Array.from(m.getVerticesData(VertexBuffer.ColorKind) ?? []));
    const before = colors();
    ch.applyDesign({ ...design, outfitColor: '#00ff00', cape: false, weapon: false });
    expect(colors()).not.toEqual(before);
    expect(scene.materials.length).toBe(mats);
    const hidden = ch.root.getChildMeshes(false).filter((m) => !m.isEnabled(false));
    expect(hidden.length).toBeGreaterThanOrEqual(3); // 2 pans de cape + arme / main gauche
    ch.dispose();
    expect(scene.meshes.filter((m) => m.name.startsWith('char_teinte')).length).toBe(0);
  });
});
