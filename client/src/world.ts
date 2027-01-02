// Le monde affiché. Chaque module fait son décor (terrain.ts, flora.ts, village.ts, places.ts, sky.ts) ; ici : l'ordre
// de construction — autour du joueur avant la première image, puis de proche en proche, quelques millisecondes par
// image —, la distance de vue, les ombres portées et l'éclairage de nuit.

import type { Scene } from '@babylonjs/core/scene';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { BIOME_IDS, biomeMix, type BiomeId } from './biomes';
import type { SkyState } from './daynight';
import { buildHalos, decorKit, mason, type Mason } from './decor';
import { createFlora } from './flora';
import { HAMLETS } from './geography';
import { SITES, type Site } from './places';
import { QUALITY_PRESETS, type Quality, type QualityPreset } from './settings';
import { focusPoint } from './shader-patch';
import { createSky } from './sky';
import { FOOTPRINTS } from './solids-data';
import { createTerrain, type TerrainTile } from './terrain';
import { buildHamlet, buildVillage } from './village';

export const WORLD_SEED = 1337;
const AROUND = 90;       // construit d'un coup autour du joueur : pendant l'écran de chargement, ou s'il change de région pendant le chantier
const BUDGET_MS = 3;     // ensuite, par image, ou BUDGET_SHARE de sa durée si la machine est lente
const BUDGET_SHARE = 0.15;
const SHADOW_FRAME = 70; // côté du carré d'ombres portées, centré un peu en avant du joueur
const SHADOW_REACH = 60; // au-delà, l'ombre d'un lieu n'entre plus dans ce carré

/** Ambiance de chaque région : teinte (rgb) de la brume et du ciel, et densité de la brume (1 = réglée sur la distance de vue). */
const MOODS: Record<BiomeId, readonly [number, number, number, number]> = {
  prairie: [1, 1, 1, 1],
  lisiere: [1.04, 1, 0.92, 1],
  'bois-sombres': [0.74, 0.9, 0.84, 1.5],
  landes: [1, 0.93, 1.04, 1.25],
  falaises: [1.1, 1.01, 0.88, 0.9],
  marais: [0.84, 0.96, 0.74, 1.7],
  cretes: [1.04, 1.08, 1.12, 1],
  ruines: [0.84, 0.78, 0.9, 1.6],
};

export interface WorldOptions {
  quality: Quality;
  /** Position du joueur : le chantier commence là. */
  at?: { x: number; z: number };
  reducedMotion?: boolean;
  /** Astre qui porte les ombres (absent : aucune), et meshes du joueur, seul personnage à en projeter une. */
  sun?: DirectionalLight;
  hero?: readonly AbstractMesh[];
}
export interface World {
  /** À chaque image : poursuit le chantier, suit le joueur (végétation, ombres, décor qui s'efface devant lui). */
  update(dt: number, focus: { x: number; y: number; z: number }): void;
  /** Hauteur où poser les pieds : sol, planchers, eau peu profonde. */
  heightAt(x: number, z: number): number;
  /** Heure du jour et ambiance de la région : ciel, brume, lumières de nuit. */
  applySky(state: SkyState): void;
  /** Halos de nuit : 0 = aucun. */
  setHalos(intensity: number): void;
  /** Le chantier continue : les images coûtent plus que d'ordinaire (ne pas mesurer les performances). */
  building(): boolean;
  /** Termine le chantier d'un coup (tests, captures). */
  finish(): void;
  dispose(): void;
}

/** Bornes fixes (carré et profondeur) : Babylon les recalculerait à chaque image depuis tous les décors. */
function createShadows(sun: DirectionalLight, q: QualityPreset): ShadowGenerator {
  const g = new ShadowGenerator(q.shadowMap, sun);
  g.usePercentageCloserFiltering = true;
  g.filteringQuality = q.shadowMap > 1024 ? ShadowGenerator.QUALITY_MEDIUM : ShadowGenerator.QUALITY_LOW;
  g.bias = 0.002;
  g.normalBias = 0.03;
  g.darkness = 0.25;
  g.getShadowMap()!.refreshRate = 2; // une image sur deux : le décalage ne se voit pas, la moitié du coût disparaît
  sun.autoUpdateExtends = false;
  sun.autoCalcShadowZBounds = false;
  sun.shadowFrustumSize = SHADOW_FRAME;
  sun.shadowMinZ = 1;
  sun.shadowMaxZ = 160;
  return g;
}

export function createWorld(scene: Scene, opts: WorldOptions): World {
  const q = QUALITY_PRESETS[opts.quality], { sun, reducedMotion, at = { x: 0, z: 0 } } = opts;
  const kit = decorKit(scene);
  kit.night.still = Boolean(reducedMotion);
  // Brouillard et plan lointain vont ensemble : à la distance de vue, il ne reste que la couleur de l'horizon.
  const fogDensity = 2.05 / q.view, mood = [1, 1, 1, 1];
  let settled = false;
  if (scene.activeCamera) scene.activeCamera.maxZ = q.view;

  const terrain = createTerrain(scene, { seed: WORLD_SEED, cell: q.cell, reducedMotion });
  const flora = createFlora(scene, { seed: WORLD_SEED, terrain, treeRange: q.treeRange, undergrowth: q.undergrowth, grassPerCell: q.grass, atlas: q.atlas, reducedMotion });
  const sky = createSky(scene, { radius: q.view * 0.97, reducedMotion });
  for (const [x, z, w, d = w] of Object.values(FOOTPRINTS).flat()) if (w * d > 0.7) terrain.shade(x, z, Math.sqrt(w * d) + 1.6, 0.6); // pied des maisons et des monuments
  const shadows = sun && createShadows(sun, q);
  for (const m of [...flora.casters, ...(opts.hero ?? [])]) shadows?.addShadowCaster(m, false);

  const places: Array<{ x: number; z: number; mesh: Mesh; casts: boolean }> = [];
  const halos: Mesh[] = [], spins: Array<{ mesh: Mesh; speed: number }> = [];
  let lit = false;

  // ── Chantier : une tâche par dalle et par lieu, découpée en étapes de quelques millisecondes ────────────────────
  const jobs: Array<{ x: number; z: number; steps: Generator<void> }> = [];
  let marked = true, markedAt = 0;
  function* tile(t: TerrainTile): Generator<void> {
    yield* t.warm();
    t.build();
    yield;
    if (!t.sea) flora.scatter(t.x, t.z);
    marked = true;
  }
  function* place(id: string, x: number, z: number, carve: Site['carve'], site?: Site): Generator<void> {
    const y = terrain.groundAt(x, z), seed = Math.abs(Math.round(x * 131 + z * 17)) + 1;
    const m = mason(seed, { x, y, z });
    m.work(() => carve(m, (dx, dz) => terrain.groundAt(x + dx, z + dz) - y));
    yield;
    const mesh = m.build(scene, id);
    mesh.freezeWorldMatrix();
    mesh.doNotSyncBoundingInfo = true;
    places.push({ x, z, mesh, casts: false });
    for (const l of m.lamps) if (l.ground) { terrain.light(l.x, l.z, l.ground); marked = true; }
    const halo = buildHalos(scene, `${id}_halos`, m.lamps);
    if (halo) { halo.setEnabled(lit); halos.push(halo); }
    for (const t of site?.trees ?? []) flora.plant(t.species, x + t.dx, z + t.dz, t.scale);
    const spin = site?.spin;
    if (spin) {
      const part = mason(seed + 1, { x: 0, y: -50, z: 0 }); // hors `work` : taillé autour de son axe, loin de l'ombre du sol
      spin.carve(part);
      const wheel = part.build(scene, `${id}_roue`);
      wheel.position.set(x + spin.x, y + spin.y, z + spin.z);
      wheel.rotation.y = spin.ry;
      places.push({ x, z, mesh: wheel, casts: false });
      if (!reducedMotion) spins.push({ mesh: wheel, speed: spin.speed });
    }
    aim = null; // ses ombres
  }
  for (const t of terrain.tiles) jobs.push({ x: t.x, z: t.z, steps: tile(t) });
  jobs.push({ x: 0, z: 0, steps: place('village', 0, 0, (m: Mason) => buildVillage(m)) });
  HAMLETS.forEach((h, k) => jobs.push({ x: h.x, z: h.z, steps: place(h.id, h.x, h.z, (m) => buildHamlet(m, k)) }));
  for (const s of SITES) jobs.push({ x: s.x, z: s.z, steps: place(s.id, s.x, s.z, s.carve, s) });

  /** Avance le chantier depuis le plus proche de (x, z), jusqu'à `until` ou, au-delà de `reach`, pas du tout. */
  const advance = (x: number, z: number, until: number, reach = Infinity): void => {
    while (jobs.length > 0) {
      let k = 0, near = Infinity;
      for (let i = 0; i < jobs.length; i++) { const d = Math.hypot(jobs[i].x - x, jobs[i].z - z); if (d < near) { near = d; k = i; } }
      if (near > reach) break;
      const { steps } = jobs[k];
      let done = false;
      do done = Boolean(steps.next().done); while (!done && performance.now() < until);
      if (!done) return;
      jobs.splice(k, 1);
      if (performance.now() >= until) break;
    }
  };
  const flushMarks = (now: number): void => { if (marked) { marked = false; markedAt = now; terrain.flushMask(); } };

  let aim: { x: number; z: number } | null = null;
  /** Lieux proches dans la carte d'ombres : chacun y coûte un draw call, visible ou non. */
  const castNear = (x: number, z: number): void => {
    if (!shadows || (aim && Math.hypot(aim.x - x, aim.z - z) < 6)) return;
    aim = { x, z };
    for (const p of places) {
      const casts = Math.hypot(p.x - x, p.z - z) < SHADOW_REACH;
      if (casts === p.casts) continue;
      p.casts = casts;
      if (casts) shadows.addShadowCaster(p.mesh, false); else shadows.removeShadowCaster(p.mesh, false);
    }
  };
  const view = { eyeX: 0, eyeZ: 0, halfWidth: 1 };

  advance(at.x, at.z, Infinity, AROUND);
  flushMarks(performance.now());

  return {
    update: (dt, focus) => {
      const now = performance.now();
      const leap = Math.hypot(focus.x - focusPoint.x, focus.z - focusPoint.z) > 40; // réapparition, pierre de voyage
      if (leap) advance(focus.x, focus.z, Infinity, AROUND);
      else advance(focus.x, focus.z, now + Math.max(BUDGET_MS, dt * 1000 * BUDGET_SHARE));
      if (now - markedAt > 500 || jobs.length === 0) flushMarks(now); // l'envoi de la texture coûte plus que ses taches
      focusPoint.set(focus.x, focus.y + 1.2, focus.z);
      const cam = scene.activeCamera;
      if (cam) {
        view.eyeX = cam.position.x; view.eyeZ = cam.position.z;
        view.halfWidth = Math.tan(cam.fov / 2) * scene.getEngine().getAspectRatio(cam);
        flora.refresh(focus.x, focus.z, view);
      }
      for (const s of spins) s.mesh.rotation.z += s.speed * dt;
      castNear(focus.x, focus.z);
      if (sun) { // le cadre des ombres suit le joueur par pas de 4 u : ses bords ne scintillent pas quand il marche
        const d = sun.direction, step = (v: number): number => Math.round(v / 4) * 4;
        sun.position.set(step(focus.x) - d.x * 80, step(focus.y) - d.y * 80, step(focus.z) - 12 - d.z * 80);
      }
    },
    heightAt: terrain.heightAt,
    applySky: (s) => {
      const mix = biomeMix(focusPoint.x, focusPoint.z);
      for (let c = 0; c < 4; c++) {
        const want = BIOME_IDS.reduce((sum, id) => sum + mix[id] * MOODS[id][c], 0);
        mood[c] += (want - mood[c]) * (settled ? 0.08 : 1); // appelée dix fois par seconde : l'air change en une seconde ou deux
      }
      settled = true;
      const haze: [number, number, number] = [s.fogColor[0] * mood[0], s.fogColor[1] * mood[1], s.fogColor[2] * mood[2]];
      scene.fogDensity = fogDensity * mood[3];
      scene.fogColor.set(...haze);
      scene.clearColor.set(...haze, 1); // vu de haut, entre la fin du terrain et le bas du dôme
      sky.apply({ ...s, fogColor: haze });
      kit.night.v = s.night;
      const on = kit.halo.alpha > 0 && s.night > 0.18;
      if (on !== lit) { lit = on; for (const h of halos) h.setEnabled(on); }
    },
    setHalos: (intensity) => { kit.halo.alpha = Math.min(1, intensity * 0.8); },
    building: () => jobs.length > 0,
    finish: () => { advance(0, 0, Infinity); flushMarks(performance.now()); aim = null; },
    dispose: () => {
      jobs.length = 0;
      shadows?.dispose(); sky.dispose(); flora.dispose(); terrain.dispose();
      for (const m of [...places.map((p) => p.mesh), ...halos]) m.dispose();
    },
  };
}
