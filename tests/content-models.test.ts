import { describe, it, expect } from 'vitest';
import { MOB_TYPES } from '../server/src/mobs';
import { NPCS } from '../server/src/gameplay';
import { MOB_LOOKS, buildUniqueMobModel, createMobSharedAssets } from '../client/src/mob-models';
import { NPC_LOOKS, createUniqueNpcModel } from '../client/src/npc-models';
import { nullScene } from './null-scene';

// Le catalogue est lu chez le serveur : un monstre ou un PNJ ajouté sans modèle client fait échouer ce test.
describe('chaque contenu du serveur a son modèle', () => {
  it('chaque type de monstre a un look dédié, une famille et le statut d’élite du serveur', () => {
    for (const [type, def] of Object.entries(MOB_TYPES)) {
      const look = MOB_LOOKS[type];
      expect(look, `look manquant pour ${type}`).toBeDefined();
      expect(look.family, type).toBeTruthy();
      expect(Boolean(look.elite), `élite ${type}`).toBe(Boolean((def as { elite?: boolean }).elite));
      // Une élite est sa famille en plus grand, jamais un simple agrandissement : marque + teinte propres.
      if (look.elite) {
        expect(look.scale, type).toBeGreaterThanOrEqual(1.3);
        expect(look.scale, type).toBeLessThanOrEqual(1.5);
        const kin = Object.values(MOB_LOOKS).filter((l) => l.family === look.family && !l.elite);
        for (const k of kin) expect(look.base, `${type} teinte`).not.toBe(k.base);
      }
    }
  });

  it('chaque monstre tient en 7 meshes au plus, sans matériau propre ; ses yeux sont des instances', () => {
    const scene = nullScene();
    const shared = createMobSharedAssets(scene);
    buildUniqueMobModel(scene, 'm0', 'sanglier', shared);
    const mats = scene.materials.length;
    for (const type of Object.keys(MOB_LOOKS)) {
      const model = buildUniqueMobModel(scene, `m_${type}`, type, shared);
      const own = model.root.getChildMeshes(false).filter((m) => !m.isAnInstance);
      expect(own.length, type).toBeLessThanOrEqual(7);
      expect(model.root.getChildMeshes(false).some((m) => m.isAnInstance), `${type} yeux`).toBe(true);
      model.update(0.016, 0, 'chase', 3, true);
      model.update(0.016, 100, 'idle', 0, false);
    }
    expect(scene.materials.length).toBe(mats);
  });

  it('chaque PNJ a son modèle (pas le maire ni la forgeronne par défaut)', () => {
    for (const npc of NPCS) expect(NPC_LOOKS[npc.id], `modèle manquant pour ${npc.id}`).toBeDefined();
    const scene = nullScene();
    createUniqueNpcModel(scene, 'npc-maire');
    const mats = scene.materials.length;
    for (const id of Object.keys(NPC_LOOKS)) {
      const model = createUniqueNpcModel(scene, id);
      // Meshes affichés (arme et cape masquées ne coûtent rien) : 14 os + 1 groupe lumineux au plus.
      expect(model.root.getChildMeshes(false).filter((m) => m.isEnabled()).length, id).toBeLessThanOrEqual(15);
      model.update(0.016, 1000, false);
    }
    // Inconnu : villageois neutre, sans marteau ni chapeau du maire.
    const stranger = createUniqueNpcModel(scene, 'npc-inconnu');
    expect(stranger.root.getChildMeshes(false).filter((m) => m.isEnabled()).length).toBeLessThanOrEqual(12);
    expect(scene.materials.length).toBe(mats);
  }, 15_000); // modèles Babylon lourds : le timeout par défaut (5 s) flake sous charge parallèle
});
