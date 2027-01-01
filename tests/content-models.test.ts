import { describe, it, expect } from 'vitest';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MOB_TYPES } from '../server/src/mobs';
import { NPCS } from '../server/src/gameplay';
import { MOB_LOOKS, buildUniqueMobModel, createMobSharedAssets, type UniqueMobModel } from '../client/src/mob-models';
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
        expect(look.scale, type).toBeLessThanOrEqual(1.7);
        const kin = Object.values(MOB_LOOKS).filter((l) => l.family === look.family && !l.elite);
        for (const k of kin) expect(look.base, `${type} teinte`).not.toBe(k.base);
      }
    }
  });

  const skins = (model: UniqueMobModel): Mesh[] => model.root.getChildMeshes(false).filter((m) => !m.isAnInstance) as Mesh[];

  it('chaque monstre tient dans son budget (meshes, triangles, matériaux) et reste fini dans tous ses états', () => {
    const scene = nullScene();
    const shared = createMobSharedAssets(scene);
    buildUniqueMobModel(scene, 'm0', 'sanglier', shared);
    const mats = scene.materials.length;
    for (const type of Object.keys(MOB_LOOKS)) {
      const model = buildUniqueMobModel(scene, `m_${type}`, type, shared);
      expect(skins(model).length, type).toBeLessThanOrEqual(7);
      expect(skins(model).reduce((n, m) => n + m.getTotalIndices() / 3, 0), `${type} triangles`).toBeLessThanOrEqual(MOB_LOOKS[type].elite ? 6000 : 3500);
      expect(model.root.getChildMeshes(false).some((m) => m.isAnInstance), `${type} yeux`).toBe(true);
      model.triggerAttack(300);
      let now = 0;
      for (const [state, speed] of [['idle', 1.1], ['chase', 5], ['windup', 0], ['return', 3], ['dead', 0]] as const) {
        for (let i = 0; i < 30; i++) model.update(0.016, (now += 16), state, speed, i < 6);
        const bad = model.root.getChildTransformNodes(false).filter((n) => ![...n.position.asArray(), ...n.rotation.asArray(), ...n.scaling.asArray()].every(Number.isFinite));
        expect(bad.map((n) => n.name), `${type} ${state}`).toEqual([]);
      }
    }
    expect(scene.materials.length).toBe(mats);
  }, 15_000);

  it('deux monstres du même type partagent leur géométrie, pas leur squelette ; en retirer un laisse l’autre intact', () => {
    const scene = nullScene();
    const shared = createMobSharedAssets(scene);
    const [a, b] = ['m1', 'm2'].map((id) => buildUniqueMobModel(scene, id, 'loup-gris', shared));
    expect(skins(a)[0].geometry).toBe(skins(b)[0].geometry);
    expect(skins(a)[0].skeleton).not.toBe(skins(b)[0].skeleton);
    a.dispose();
    expect(scene.skeletons).toEqual([skins(b)[0].skeleton]);
    expect(skins(b)[0].getTotalVertices()).toBeGreaterThan(0);
  });

  it('une patte posée ne patine pas : au pas comme au galop, elle reste où elle s’est posée', () => {
    const scene = nullScene();
    const shared = createMobSharedAssets(scene);
    for (const [type, foot] of [['loup-gris', 'fl3'], ['ours-brun', 'hr3'], ['revenant', 'll3']]) {
      for (const speed of [1.1, 4.5]) {
        const model = buildUniqueMobModel(scene, `${type}_${speed}`, type, shared);
        const node = scene.getTransformNodeByName(`mob_${type}_${speed}_${foot}`) as TransformNode;
        const step = speed / 60;
        const slips: number[] = [];
        let [ground, y, z] = [Infinity, 0, 0];
        for (let i = 0; i < 240; i++) {
          model.root.position.z += step;
          model.update(1 / 60, i * (1000 / 60), 'chase', speed, false);
          node.computeWorldMatrix(true);
          const at = node.getAbsolutePosition();
          if (i > 60) ground = Math.min(ground, at.y);
          if (i > 90 && Math.max(at.y, y) < ground + 0.012) slips.push(Math.abs(at.z - z) / step);
          [y, z] = [at.y, at.z];
        }
        slips.sort((p, q) => p - q);
        expect(slips.length, `${type} ${speed} : images d’appui sur 150`).toBeGreaterThan(40);
        // Neuf images d'appui sur dix ; la dernière est celle où le pied se pose ou repart.
        expect(slips[Math.floor(slips.length * 0.9)], `${type} ${speed} : glissade / avance`).toBeLessThan(0.25);
      }
    }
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
