// Entités du monde côté client : mobs (sangliers) avec barre de vie, et PNJ du village
// avec marqueurs de quête (! disponible, ? à rendre). Aucun asset externe.
// Les positions viennent du serveur (autoritaire) ; on interpole à l'affichage.

import {
  Scene, MeshBuilder, PBRMaterial, StandardMaterial, DynamicTexture, Color3,
  TransformNode, Mesh, ShadowGenerator, type Vector3,
} from '@babylonjs/core';
import type { MobView, NpcView } from './protocol';
import { createCharacter, CHARACTER_PRESETS, type Character } from './character';

export type GroundY = (x: number, z: number) => number;

// ---------------------------------------------------------------------------
// MOBS
// ---------------------------------------------------------------------------
export interface MobSystem {
  sync(mobs: MobView[]): void;
  update(dt: number, nowMs: number): void;
  nearest(x: number, z: number, maxDist?: number): { id: string; x: number; z: number; dist: number } | null;
  positionOf(id: string): Vector3 | null;
  flash(id: string): void;
  dispose(): void;
}

interface MobActor {
  root: TransformNode;
  body: Mesh;
  hpBg: Mesh;
  hpFill: Mesh;
  targetX: number;
  targetZ: number;
  targetHp: number;
  maxHp: number;
  flashUntil: number;
  dead: boolean;
}

function buildBoarTemplate(scene: Scene): Mesh {
  const parts: Mesh[] = [];
  const add = (m: Mesh, x: number, y: number, z: number): void => { m.position.set(x, y, z); parts.push(m); };

  const body = MeshBuilder.CreateCapsule('boarBodySrc', { height: 1.15, radius: 0.36, tessellation: 10 }, scene);
  body.rotation.x = Math.PI / 2;
  body.scaling.set(1.1, 1, 1.05);
  add(body, 0, 0.62, -0.05);

  const hump = MeshBuilder.CreateSphere('boarHumpSrc', { diameter: 0.7, segments: 9 }, scene);
  hump.scaling.set(1, 0.8, 1.2);
  add(hump, 0, 0.86, -0.18);

  const head = MeshBuilder.CreateSphere('boarHeadSrc', { diameter: 0.52, segments: 9 }, scene);
  head.scaling.set(0.9, 0.9, 1.1);
  add(head, 0, 0.66, 0.6);

  const snout = MeshBuilder.CreateCylinder('boarSnoutSrc', { height: 0.22, diameterTop: 0.16, diameterBottom: 0.2, tessellation: 8 }, scene);
  snout.rotation.x = Math.PI / 2;
  add(snout, 0, 0.6, 0.92);

  for (const sx of [-1, 1]) {
    const ear = MeshBuilder.CreateCylinder(`boarEar${sx}Src`, { height: 0.18, diameterTop: 0, diameterBottom: 0.14, tessellation: 5 }, scene);
    ear.rotation.z = sx * 0.5;
    add(ear, sx * 0.16, 0.86, 0.5);
    for (const sz of [-1, 1]) {
      const leg = MeshBuilder.CreateCylinder(`boarLeg${sx}${sz}Src`, { height: 0.42, diameterTop: 0.11, diameterBottom: 0.08, tessellation: 6 }, scene);
      add(leg, sx * 0.24, 0.22, sz * 0.32);
    }
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) return body;
  merged.name = 'boarTemplate';
  return merged;
}

function buildTuskTemplate(scene: Scene): Mesh {
  const parts: Mesh[] = [];
  for (const sx of [-1, 1]) {
    const tusk = MeshBuilder.CreateCylinder(`tusk${sx}Src`, { height: 0.2, diameterTop: 0, diameterBottom: 0.045, tessellation: 5 }, scene);
    tusk.rotation.x = -0.9;
    tusk.rotation.z = sx * 0.25;
    tusk.position.set(sx * 0.1, 0.55, 0.98);
    parts.push(tusk);
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) return parts[0];
  merged.name = 'tuskTemplate';
  return merged;
}

export function createMobSystem(scene: Scene, groundY: GroundY, shadows?: ShadowGenerator | null): MobSystem {
  const actors = new Map<string, MobActor>();
  const template = buildBoarTemplate(scene);
  template.isVisible = false;
  const tuskTemplate = buildTuskTemplate(scene);
  tuskTemplate.isVisible = false;

  const furMat = new PBRMaterial('boarFurMat', scene);
  furMat.albedoColor = new Color3(0.32, 0.22, 0.14);
  furMat.roughness = 0.92;
  furMat.metallic = 0;
  furMat.freeze();
  const tuskMat = new PBRMaterial('boarTuskMat', scene);
  tuskMat.albedoColor = new Color3(0.92, 0.9, 0.82);
  tuskMat.roughness = 0.45;
  tuskMat.freeze();

  template.material = furMat;
  tuskTemplate.material = tuskMat;

  const hpBgMat = new StandardMaterial('mobHpBgMat', scene);
  hpBgMat.disableLighting = true;
  hpBgMat.diffuseColor = new Color3(0.05, 0.06, 0.08);
  hpBgMat.emissiveColor = new Color3(0.02, 0.02, 0.03);
  hpBgMat.freeze();
  const hpFillMat = new StandardMaterial('mobHpFillMat', scene);
  hpFillMat.disableLighting = true;
  hpFillMat.diffuseColor = new Color3(0.65, 0.15, 0.12);
  hpFillMat.emissiveColor = new Color3(0.75, 0.16, 0.12);
  hpFillMat.freeze();

  const makeBar = (name: string, mat: StandardMaterial, width: number): Mesh => {
    const m = MeshBuilder.CreatePlane(name, { width, height: 0.12 }, scene);
    m.material = mat;
    m.isPickable = false;
    m.billboardMode = Mesh.BILLBOARDMODE_ALL;
    return m;
  };

  const spawn = (id: string): MobActor => {
    const root = new TransformNode(`mobRoot_${id}`, scene);
    const body = template.clone(`mob_${id}`);
    body.parent = root;
    body.isPickable = false;
    body.isVisible = true; // clone copie isVisible=false du template
    const tusks = tuskTemplate.clone(`mobTusks_${id}`);
    tusks.parent = root;
    tusks.isPickable = false;
    tusks.isVisible = true;
    if (shadows) { shadows.addShadowCaster(body); }

    const hpBg = makeBar(`mobHpBg_${id}`, hpBgMat, 1.0);
    hpBg.parent = root;
    hpBg.position.y = 1.55;
    hpBg.setEnabled(false);
    const hpFill = makeBar(`mobHpFill_${id}`, hpFillMat, 0.96);
    hpFill.parent = root;
    hpFill.position.y = 1.55;
    hpFill.setEnabled(false);

    return { root, body, hpBg, hpFill, targetX: 0, targetZ: 0, targetHp: 1, maxHp: 1, flashUntil: 0, dead: false };
  };

  const sync = (mobs: MobView[]): void => {
    const seen = new Set<string>();
    for (const m of mobs) {
      if (m.state === 'dead') continue;
      seen.add(m.id);
      let actor = actors.get(m.id);
      if (!actor) {
        actor = spawn(m.id);
        actor.root.position.set(m.x, groundY(m.x, m.z), m.z);
        actors.set(m.id, actor);
      }
      actor.targetX = m.x;
      actor.targetZ = m.z;
      actor.targetHp = m.hp;
      actor.maxHp = Math.max(1, m.maxHp);
      actor.dead = false;
      actor.root.setEnabled(true);
    }
    for (const [id, actor] of actors) {
      if (seen.has(id)) continue;
      actor.dead = true;
      actor.root.setEnabled(false);
    }
  };

  const update = (dt: number, nowMs: number): void => {
    const k = Math.min(1, dt * 10);
    for (const [, a] of actors) {
      if (a.dead) continue;
      a.root.position.x += (a.targetX - a.root.position.x) * k;
      a.root.position.z += (a.targetZ - a.root.position.z) * k;
      a.root.position.y += (groundY(a.root.position.x, a.root.position.z) - a.root.position.y) * k;
      // Orientation douce vers le déplacement (le museau pointe +Z).
      const dx = a.targetX - a.root.position.x;
      const dz = a.targetZ - a.root.position.z;
      if (Math.hypot(dx, dz) > 0.02) {
        let d = Math.atan2(dx, dz) - a.root.rotation.y;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        a.root.rotation.y += d * Math.min(1, dt * 6);
      }
      // Petit rebond de marche + flash quand on frappe.
      const flash = nowMs < a.flashUntil ? 1.14 : 1;
      a.body.scaling.setAll(flash);
      a.body.position.y = Math.abs(Math.sin(nowMs / 170 + a.targetX)) * 0.03;
      // Barre de vie : largeur = ratio, ancrée à gauche, visible seulement si blessé.
      const ratio = Math.max(0, Math.min(1, a.targetHp / a.maxHp));
      a.hpFill.scaling.x = ratio;
      a.hpFill.position.x = -(1 - ratio) * 0.48;
      const hurt = ratio < 1;
      a.hpBg.setEnabled(hurt);
      a.hpFill.setEnabled(hurt);
      a.hpBg.position.y = 1.55 + Math.sin(nowMs / 400) * 0.03;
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

  return {
    sync,
    update,
    nearest,
    positionOf: (id) => { const a = actors.get(id); return a && !a.dead ? a.root.position.clone() : null; },
    flash: (id) => { const a = actors.get(id); if (a) a.flashUntil = performance.now() + 130; },
    dispose: () => {
      for (const [, a] of actors) a.root.dispose(false, true);
      actors.clear();
      template.dispose();
      tuskTemplate.dispose();
      furMat.dispose();
      tuskMat.dispose();
      hpBgMat.dispose();
      hpFillMat.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// PNJ
// ---------------------------------------------------------------------------
export type MarkerState = 'available' | 'turnin' | 'none';

export interface NpcSystem {
  update(dt: number, nowMs: number): void;
  setMarkers(states: Record<string, MarkerState>): void;
  nearest(x: number, z: number, maxDist?: number): { npc: NpcView; dist: number } | null;
  dispose(): void;
}

interface NpcActor {
  npc: NpcView;
  root: TransformNode;
  char: Character;
  marker: Mesh;
}

function glyphMaterial(scene: Scene, name: string, glyph: string, color: string): StandardMaterial {
  const size = 128;
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, size, size);
  ctx.font = 'bold 96px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(glyph, size / 2, size / 2 + 4);
  ctx.fillStyle = color;
  ctx.fillText(glyph, size / 2, size / 2 + 4);
  tex.update();
  tex.hasAlpha = true;
  const mat = new StandardMaterial(name, scene);
  mat.diffuseTexture = tex;
  mat.emissiveTexture = tex;
  mat.opacityTexture = tex;
  mat.emissiveColor = Color3.White();
  mat.diffuseColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  return mat;
}

export function createNpcSystem(scene: Scene, npcs: NpcView[], groundY: GroundY, shadows?: ShadowGenerator | null): NpcSystem {
  const actors = new Map<string, NpcActor>();
  const availableMat = glyphMaterial(scene, 'npcMarkerAvailable', '!', '#ffd24d');
  const turninMat = glyphMaterial(scene, 'npcMarkerTurnin', '?', '#7ad0ff');

  npcs.forEach((npc, i) => {
    const design = CHARACTER_PRESETS[i % CHARACTER_PRESETS.length].design;
    const char = createCharacter(scene, design, `npc-${npc.id}`);
    const root = char.root;
    root.position.set(npc.x, groundY(npc.x, npc.z), npc.z);
    // Le PNJ regarde vers le centre du village.
    root.rotation.y = Math.atan2(-npc.x, -npc.z);
    if (shadows) char.root.getChildMeshes().forEach((m) => shadows?.addShadowCaster(m));

    const marker = MeshBuilder.CreatePlane(`npcMarker_${npc.id}`, { size: 0.85 }, scene);
    marker.parent = root;
    marker.position.y = 2.7;
    marker.billboardMode = Mesh.BILLBOARDMODE_ALL;
    marker.isPickable = false;
    marker.applyFog = false;
    marker.material = availableMat;
    marker.setEnabled(false);

    actors.set(npc.id, { npc, root, char, marker });
  });

  return {
    update: (dt, nowMs) => {
      for (const [, a] of actors) {
        a.char.update(dt, false, nowMs);
        a.marker.position.y = 2.7 + Math.sin(nowMs / 480 + a.npc.x) * 0.08;
      }
    },
    setMarkers: (states) => {
      for (const [id, a] of actors) {
        const state = states[id] ?? 'none';
        a.marker.setEnabled(state !== 'none');
        if (state === 'available') a.marker.material = availableMat;
        else if (state === 'turnin') a.marker.material = turninMat;
      }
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
      for (const [, a] of actors) { a.char.dispose(); a.marker.dispose(); }
      actors.clear();
      availableMat.dispose(true, true);
      turninMat.dispose(true, true);
    },
  };
}
