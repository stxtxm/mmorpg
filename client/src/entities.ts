// Entités du monde côté client : mobs uniques et articulés avec barre de vie, et PNJ du village
// avec modèles sur-mesure et marqueurs de quête 3D (! disponible, ? à rendre).
// Les positions viennent du serveur (autoritaire) ; on interpole et anime à l'affichage.

import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
// Effet de bord requis par createInstance (docs/ARCHITECTURE.md, « Imports Babylon.js »).
import '@babylonjs/core/Meshes/instancedMesh';
import type { MobView, NpcView } from './protocol';
import { buildUniqueMobModel, createMobSharedAssets, type UniqueMobModel } from './mob-models';
import { buildQuestMarkers3D, createUniqueNpcModel, type UniqueNpcModel } from './npc-models';
import { radialTexture } from './textures';

export type GroundY = (x: number, z: number) => number;

/**
 * Ombre de contact : disque sombre au sol sous `root` (joueurs, PNJ, monstres). Toutes sont des
 * instances d'un seul mesh, donc un seul draw call : les entités ne sont plus inscrites dans la
 * carte d'ombres (un draw call par morceau et par image, pour une ombre qu'on ne voyait pas).
 */
export function addContactShadow(scene: Scene, root: TransformNode, size: number): InstancedMesh {
  let src = scene.getMeshByName('contactShadow') as Mesh | null;
  if (!src) {
    const mat = new StandardMaterial('contactShadowMat', scene);
    mat.opacityTexture = radialTexture(scene, 'contactShadowTex', [0, 0, 0], [0, 0, 0, 0]);
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.disableLighting = true;
    // Pas de freeze() : gelé, ce matériau d'instances ne s'affichait plus (vérifié dans Chrome).
    src = CreateGround('contactShadow', { width: 1, height: 1 }, scene);
    src.material = mat;
    src.isPickable = false;
    src.isVisible = false; // seules les instances se dessinent
  }
  const shadow = src.createInstance(`${root.name}_shadow`);
  shadow.parent = root;
  shadow.position.y = 0.03;
  shadow.scaling.setAll(size);
  shadow.isPickable = false;
  return shadow;
}

// ---------------------------------------------------------------------------
// MOBS
// ---------------------------------------------------------------------------
export interface MobSystem {
  sync(mobs: MobView[]): void;
  /** Monstre sorti du champ (protocole v2) : masqué tout de suite, sans animation de mort. */
  hide(id: string): void;
  update(dt: number, nowMs: number): void;
  /** Des monstres attendent encore d'apparaître (deux par image). */
  spawning(): boolean;
  nearest(x: number, z: number, maxDist?: number): { id: string; x: number; z: number; dist: number } | null;
  positionOf(id: string): Vector3 | null;
  flash(id: string): void;
  /** Recul visuel : le monstre est repoussé de (dx, dz) à l'affichage, sans changer sa position serveur. */
  kick(id: string, dx: number, dz: number): void;
  triggerAttack(id: string): void;
  dispose(): void;
}

interface MobActor {
  root: TransformNode;
  model: UniqueMobModel;
  hpBar: TransformNode;
  hpBg: Mesh;
  hpFill: Mesh;
  shadow: InstancedMesh;
  targetX: number;
  targetZ: number;
  targetHp: number;
  maxHp: number;
  state: 'idle' | 'chase' | 'return' | 'dead';
  flashUntil: number;
  /** Recul visuel temporaire (ms) : offset décroissant appliqué au rendu, jamais à la cible serveur. */
  kickX: number;
  kickZ: number;
  kickUntil: number;
  dead: boolean;
  deadSince: number;
  prevX: number;
  prevZ: number;
}

export function createMobSystem(scene: Scene, groundY: GroundY): MobSystem {
  const actors = new Map<string, MobActor>();
  const pendingSpawns = new Map<string, MobView>();
  const shared = createMobSharedAssets(scene);

  // Couleur purement émissive (diffuse noir, comme les yeux des monstres) : la teinte ne dépend
  // ni des lumières de la scène ni de leur absence. Deux faces : la barre suit la caméra, mais
  // un plan reste visible quel que soit le sens du billboard.
  const barMaterial = (name: string, color: Color3): StandardMaterial => {
    const mat = new StandardMaterial(name, scene);
    mat.disableLighting = true;
    mat.emissiveColor = color;
    mat.diffuseColor = Color3.Black();
    mat.specularColor = Color3.Black();
    mat.backFaceCulling = false;
    return mat;
  };
  const hpBgMat = barMaterial('mobHpBgMat', new Color3(0.12, 0.13, 0.17));
  const hpFillMat = barMaterial('mobHpFillMat', new Color3(1, 0.26, 0.22));

  // Deux segments adjacents, jamais superposés : le fond ne peut pas cacher le remplissage.
  const width = 1.04;
  const makeSegment = (name: string, mat: StandardMaterial, parent: TransformNode): Mesh => {
    const m = CreatePlane(name, { width, height: 0.14 }, scene);
    m.material = mat;
    m.isPickable = false;
    m.parent = parent;
    return m;
  };

  const spawn = (m: MobView): MobActor => {
    const model = buildUniqueMobModel(scene, m.id, m.type, shared);
    const root = model.root;

    const hpBar = new TransformNode(`mobHpBar_${m.id}`, scene);
    hpBar.billboardMode = Mesh.BILLBOARDMODE_ALL;
    hpBar.setEnabled(false);
    const hpBg = makeSegment(`mobHpBg_${m.id}`, hpBgMat, hpBar);
    const hpFill = makeSegment(`mobHpFill_${m.id}`, hpFillMat, hpBar);

    return {
      root,
      model,
      hpBar,
      hpBg,
      hpFill,
      shadow: addContactShadow(scene, root, 1.5),
      targetX: m.x,
      targetZ: m.z,
      targetHp: m.hp,
      maxHp: Math.max(1, m.maxHp),
      state: m.state,
      flashUntil: 0,
      kickX: 0,
      kickZ: 0,
      kickUntil: 0,
      dead: false,
      deadSince: 0,
      prevX: m.x,
      prevZ: m.z,
    };
  };

  const activate = (m: MobView): void => {
    const actor = spawn(m);
    actor.root.position.set(m.x, groundY(m.x, m.z), m.z);
    actors.set(m.id, actor);
  };

  const sync = (mobs: MobView[]): void => {
    const seen = new Set<string>();
    const now = performance.now();
    for (const m of mobs) {
      if (m.state === 'dead') continue;
      seen.add(m.id);
      let actor = actors.get(m.id);
      if (!actor) {
        pendingSpawns.set(m.id, m);
        continue;
      }
      if (actor.dead) {
        // Réapparition : repositionner immédiatement au point d'origine
        actor.root.position.set(m.x, groundY(m.x, m.z), m.z);
        actor.prevX = m.x;
        actor.prevZ = m.z;
        actor.shadow.setEnabled(true);
      }
      actor.targetX = m.x;
      actor.targetZ = m.z;
      actor.targetHp = m.hp;
      actor.maxHp = Math.max(1, m.maxHp);
      actor.state = m.state;
      actor.dead = false;
      actor.deadSince = 0;
      actor.root.setEnabled(true);
    }
    for (const id of pendingSpawns.keys()) if (!seen.has(id)) pendingSpawns.delete(id);
    for (const [id, actor] of actors) {
      if (seen.has(id)) continue;
      if (!actor.dead) {
        actor.dead = true;
        actor.state = 'dead';
        actor.deadSince = now;
        actor.hpBar.setEnabled(false);
        actor.shadow.setEnabled(false);
      }
    }
  };

  const update = (dt: number, nowMs: number): void => {
    let remainingSpawns = 2;
    for (const [id, mob] of pendingSpawns) {
      pendingSpawns.delete(id);
      if (mob.state !== 'dead' && !actors.has(id)) activate(mob);
      if (--remainingSpawns === 0) break;
    }

    const k = Math.min(1, dt * 11);
    const invDt = dt > 0.0001 ? 1 / dt : 0;
    for (const [, a] of actors) {
      if (a.dead) {
        if (nowMs - a.deadSince < 450) {
          a.model.update(dt, nowMs, 'dead', 0, false);
        } else if (a.root.isEnabled()) {
          a.root.setEnabled(false);
        }
        continue;
      }

      a.root.position.x += (a.targetX - a.root.position.x) * k;
      a.root.position.z += (a.targetZ - a.root.position.z) * k;
      a.root.position.y += (groundY(a.root.position.x, a.root.position.z) - a.root.position.y) * k;
      // Recul visuel : offset qui décroît en 160 ms, la position serveur (targetX/Z) reste intacte.
      const kickT = Math.max(0, (a.kickUntil - nowMs) / 160);
      if (kickT > 0) {
        a.root.position.x += a.kickX * kickT;
        a.root.position.z += a.kickZ * kickT;
      }

      const stepDist = Math.hypot(a.root.position.x - a.prevX, a.root.position.z - a.prevZ);
      const speed = stepDist * invDt;
      a.prevX = a.root.position.x;
      a.prevZ = a.root.position.z;

      const dx = a.targetX - a.root.position.x;
      const dz = a.targetZ - a.root.position.z;
      if (Math.hypot(dx, dz) > 0.025) {
        let d = Math.atan2(dx, dz) - a.root.rotation.y;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        a.root.rotation.y += d * Math.min(1, dt * 8);
      }

      a.model.update(dt, nowMs, a.state, speed, nowMs < a.flashUntil);

      const ratio = Math.max(0, Math.min(1, a.targetHp / a.maxHp));
      const showBar = ratio < 1 || a.state === 'chase';
      a.hpBar.setEnabled(showBar);
      if (showBar) {
        // Seule la position du mob est suivie, jamais sa rotation.
        a.hpBar.position.set(
          a.root.position.x,
          a.root.position.y + a.model.barY + Math.sin(nowMs / 400) * 0.025,
          a.root.position.z,
        );
        a.hpFill.scaling.x = ratio;
        a.hpFill.position.x = -(1 - ratio) * width / 2;
        a.hpFill.setEnabled(ratio > 0);
        a.hpBg.scaling.x = 1 - ratio;
        a.hpBg.position.x = ratio * width / 2;
        a.hpBg.setEnabled(ratio < 1);
      }
    }
  };

  const nearest = (x: number, z: number, maxDist = Infinity): { id: string; x: number; z: number; dist: number } | null => {
    let best: { id: string; x: number; z: number; dist: number } | null = null;
    for (const [id, a] of actors) {
      if (a.dead) continue;
      const d = Math.hypot(a.root.position.x - x, a.root.position.z - z);
      if (d <= maxDist && (!best || d < best.dist)) best = { id, x: a.root.position.x, z: a.root.position.z, dist: d };
    }
    return best;
  };

  const hide = (id: string): void => {
    pendingSpawns.delete(id);
    const actor = actors.get(id);
    if (!actor || actor.dead) return;
    actor.dead = true;
    actor.state = 'dead';
    actor.deadSince = -Infinity; // mort « depuis toujours » : pas d'animation, `sync` le réaffichera s'il revient
    actor.root.setEnabled(false);
    actor.hpBar.setEnabled(false);
  };

  return {
    sync,
    hide,
    update,
    spawning: () => pendingSpawns.size > 0,
    nearest,
    positionOf: (id) => { const a = actors.get(id); return a && !a.dead ? a.root.position.clone() : null; },
    flash: (id) => { const a = actors.get(id); if (a) a.flashUntil = performance.now() + 140; },
    kick: (id, dx, dz) => {
      const a = actors.get(id);
      if (!a || a.dead) return;
      a.kickX = dx * 0.45;
      a.kickZ = dz * 0.45;
      a.kickUntil = performance.now() + 160;
    },
    triggerAttack: (id) => { const a = actors.get(id); if (a && !a.dead) a.model.triggerAttack(performance.now()); },
    dispose: () => {
      for (const [, a] of actors) {
        a.hpBar.dispose();
        a.model.dispose();
      }
      actors.clear();
      pendingSpawns.clear();
      shared.dispose();
      hpBgMat.dispose(false, false);
      hpFillMat.dispose(false, false);
    },
  };
}

// ---------------------------------------------------------------------------
// PNJ DU VILLAGE
// ---------------------------------------------------------------------------
export type MarkerState = 'available' | 'turnin' | 'none';

export interface NpcSystem {
  update(dt: number, nowMs: number, playerX?: number, playerZ?: number): void;
  setMarkers(states: Record<string, MarkerState>): void;
  /** PNJ temporaire supplémentaire (rencontre itinérante) : null le retire et libère son modèle. */
  setTransient(npc: NpcView | null): void;
  nearest(x: number, z: number, maxDist?: number): { npc: NpcView; dist: number } | null;
  dispose(): void;
}

interface NpcActor {
  npc: NpcView;
  root: TransformNode;
  model: UniqueNpcModel;
  markers: ReturnType<typeof buildQuestMarkers3D>;
  baseRotY: number;
}

export function createNpcSystem(scene: Scene, npcs: NpcView[], groundY: GroundY): NpcSystem {
  const actors = new Map<string, NpcActor>();
  let transientId: string | null = null;

  const makeActor = (npc: NpcView): NpcActor => {
    const model = createUniqueNpcModel(scene, npc.id);
    const root = model.root;
    root.position.set(npc.x, groundY(npc.x, npc.z), npc.z);
    const baseRotY = Math.atan2(-npc.x, -npc.z);
    root.rotation.y = baseRotY;
    addContactShadow(scene, root, 1.3);

    const markers = buildQuestMarkers3D(scene, `npcMark_${npc.id}`);
    markers.available.parent = root;
    markers.turnin.parent = root;
    markers.available.position.y = 2.65;
    markers.turnin.position.y = 2.65;
    markers.available.setEnabled(false);
    markers.turnin.setEnabled(false);

    return { npc, root, model, markers, baseRotY };
  };
  const removeActor = (id: string): void => {
    const a = actors.get(id);
    if (!a) return;
    a.markers.dispose();
    a.model.dispose();
    actors.delete(id);
  };

  npcs.forEach((npc) => actors.set(npc.id, makeActor(npc)));

  return {
    update: (dt, nowMs, playerX, playerZ) => {
      for (const [, a] of actors) {
        let near = false;
        if (typeof playerX === 'number' && typeof playerZ === 'number') {
          const dx = playerX - a.npc.x;
          const dz = playerZ - a.npc.z;
          const d = Math.hypot(dx, dz);
          near = d <= 4.5;
          // Se tourne doucement vers le joueur quand celui-ci s'approche
          const goalRot = near ? Math.atan2(dx, dz) : a.baseRotY;
          let diff = goalRot - a.root.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          a.root.rotation.y += diff * Math.min(1, dt * 6);
        }
        a.model.update(dt, nowMs, near);

        const bob = 2.68 + Math.sin(nowMs / 460 + a.npc.x) * 0.08;
        const spin = nowMs / 950;
        if (a.markers.available.isEnabled()) {
          a.markers.available.position.y = bob;
          a.markers.available.rotation.y = spin;
        }
        if (a.markers.turnin.isEnabled()) {
          a.markers.turnin.position.y = bob;
          a.markers.turnin.rotation.y = spin;
        }
      }
    },
    setMarkers: (states) => {
      for (const [id, a] of actors) {
        const state = states[id] ?? 'none';
        a.markers.available.setEnabled(state === 'available');
        a.markers.turnin.setEnabled(state === 'turnin');
      }
    },
    setTransient: (npc) => {
      if (!npc) {
        if (transientId) { removeActor(transientId); transientId = null; }
        return;
      }
      if (transientId === npc.id) {
        const a = actors.get(npc.id);
        if (a) {
          if (a.npc.x !== npc.x || a.npc.z !== npc.z) {
            a.npc = npc;
            a.root.position.set(npc.x, groundY(npc.x, npc.z), npc.z);
          } else a.npc = npc;
          return;
        }
      }
      if (transientId) removeActor(transientId);
      transientId = npc.id;
      actors.set(npc.id, makeActor(npc));
    },
    nearest: (x, z, maxDist = Infinity) => {
      let best: { npc: NpcView; dist: number } | null = null;
      for (const [, a] of actors) {
        const d = Math.hypot(a.npc.x - x, a.npc.z - z);
        if (d <= maxDist && (!best || d < best.dist)) best = { npc: a.npc, dist: d };
      }
      return best;
    },
    dispose: () => {
      for (const [, a] of actors) {
        a.markers.dispose();
        a.model.dispose();
      }
      actors.clear();
      transientId = null;
    },
  };
}
