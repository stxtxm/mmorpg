// Monde 3D stylisé heroic-fantasy (procédural, AUCUN asset externe).
// Terrain heightmap avec clairière du village plane et six biomes (relief, teinte, végétation :
// client/src/biomes.ts), sentiers vers les avant-postes, mare, ruisseau et marais, place pavée,
// 6 bâtiments à colombages distincts fusionnés par matériau pour la perf, lanternes en fer forgé,
// végétation instanciée, herbe et fleurs replacées autour du joueur, eau animée, ciel dégradé +
// étoiles + astres + nuages + deux lignes de montagnes.

import type { Scene } from '@babylonjs/core/scene';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
// Effet de bord requis : sans lui, Mesh.createInstance() lève « InstancedMesh needs to be imported ».
import '@babylonjs/core/Meshes/instancedMesh';
import { QUALITY_PRESETS, type Quality } from './settings';
import type { SkyState } from './daynight';
import { biomeMix, deckHeight, DECKS, groundColor, pathDistance, pickBiome, reliefHeight, WATER_LEVEL, type BiomeId } from './biomes';
import { SHORTCUTS } from './shortcuts';
import { mergePainted, paintMaterials, paintOf, partKit, tone, type Kit, type Paint } from './paint';
import {
  clamp01,
  smoothstep,
  hash2,
  fbm,
  groundDetailTexture,
  cobbleTexture,
  plasterTexture,
  roofTilesTexture,
  woodGrainTexture,
  stoneBlocksTexture,
  fabricWeaveTexture,
  starsTexture,
  skyGradientTexture,
  radialTexture,
  emissivePlaneMaterial,
} from './textures';

export interface WorldOptions {
  radius?: number;
  seed?: number;
  reducedMotion?: boolean;
  lowPerf?: boolean;
  shadows?: ShadowGenerator;
  quality?: Quality;
}

/** Matériau additif en dégradé radial (halos ciblés sans pass plein écran). */
export function glowMaterial(
  scene: Scene,
  name: string,
  inner: [number, number, number] = [255, 216, 150],
  outer: [number, number, number, number] = [255, 148, 56, 0],
): StandardMaterial {
  return emissivePlaneMaterial(scene, name, radialTexture(scene, `${name}Tex`, inner, outer));
}

export interface World {
  rootMeshes: AbstractMesh[];
  radius: number;
  waterLevel: number;
  update(dt: number, nowMs: number): void;
  /** Hauteur où poser pieds et décor : le terrain tel qu'il est maillé, plus les planchers (pont, ponton). */
  heightAt(x: number, z: number): number;
  applySky(state: SkyState): void;
  setHalos(intensity: number): void;
  dispose(): void;
}

interface WindTarget {
  m: AbstractMesh;
  phase: number;
  amp: number;
  freq: number;
  baseZ: number;
  baseX: number;
}

/**
 * Hauteur du terrain : parfaitement plane au cœur du village (r <= 14.5) pour poser place pavée,
 * maisons et PNJ sans décalage, puis relief des biomes, sentiers, mares et ruisseau (biomes.ts).
 */
export function terrainHeight(x: number, z: number, seed: number, radius: number): number {
  return reliefHeight(x, z, seed, radius);
}

/** Échantillonneur spatial lissé : évite de recalculer le bruit du terrain à chaque frame. */
export function createTerrainSampler(seed: number, radius: number, gridSize = 1): (x: number, z: number) => number {
  const cache = new Map<number, Map<number, number>>();
  const sample = (ix: number, iz: number): number => {
    let row = cache.get(ix);
    if (!row) {
      row = new Map<number, number>();
      cache.set(ix, row);
    }
    let height = row.get(iz);
    if (height === undefined) {
      height = terrainHeight(ix * gridSize, iz * gridSize, seed, radius);
      row.set(iz, height);
    }
    return height;
  };

  return (x, z) => {
    const gx = x / gridSize;
    const gz = z / gridSize;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const tx = gx - ix;
    const tz = gz - iz;
    const near = sample(ix, iz) * (1 - tx) + sample(ix + 1, iz) * tx;
    const far = sample(ix, iz + 1) * (1 - tx) + sample(ix + 1, iz + 1) * tx;
    return near * (1 - tz) + far * tz;
  };
}

/** Projets UVs planaires uniformes selon (x, z) pour éviter tout étirement sur disques/chemins. */
function applyPlanarUV(mesh: Mesh, scale = 0.5): void {
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  const uv = mesh.getVerticesData(VertexBuffer.UVKind);
  if (!pos || !uv) return;
  for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) {
    uv[j] = pos[i] * scale;
    uv[j + 1] = pos[i + 2] * scale;
  }
  mesh.setVerticesData(VertexBuffer.UVKind, uv);
}

/** Triangle de pignon droit en boîte prismatique sans torsion de normales. */
function createGableTriangle(scene: Scene, thickness: number, height: number, span: number): Mesh {
  const halfT = thickness / 2, halfS = span / 2;
  const positions = [
    // Face +X
    halfT, 0, -halfS,  halfT, 0, halfS,  halfT, height, 0,
    // Face -X
    -halfT, 0, halfS,  -halfT, 0, -halfS,  -halfT, height, 0,
  ];
  const indices = [0, 1, 2, 3, 4, 5];
  const uvs = [0, 0, 1, 0, 0.5, 1, 0, 0, 1, 0, 0.5, 1];
  const mesh = new Mesh('gableTri', scene);
  mesh.setVerticesData(VertexBuffer.PositionKind, positions);
  mesh.setVerticesData(VertexBuffer.UVKind, uvs);
  mesh.setIndices(indices);
  mesh.createNormals(true);
  return mesh;
}

/** Déformation organique d'un mesh par bruit déterministe (rochers, feuillages, montagnes). */
function perturbMeshVertices(mesh: Mesh, amp: number, freq: number, seed: number, flattenBottom = false): void {
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!pos) return;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    const n = fbm(x * freq + 12, z * freq + y * freq * 0.8 + 12, seed, 3) - 0.5;
    const scale = 1 + n * amp;
    pos[i] = x * scale;
    pos[i + 1] = flattenBottom && y < 0 ? y * 0.45 : y * scale;
    pos[i + 2] = z * scale;
  }
  mesh.setVerticesData(VertexBuffer.PositionKind, pos);
  mesh.createNormals(true);
}

export function buildWoWWorld(scene: Scene, opts: WorldOptions = {}): World {
  const radius = opts.radius ?? 60;
  const seed = opts.seed ?? 1337;
  const shadows = opts.shadows;
  const quality: Quality = opts.quality ?? (opts.lowPerf ? 'low' : 'medium');
  const q = QUALITY_PRESETS[quality];
  const reducedMotion = opts.reducedMotion ?? false;
  const rootMeshes: AbstractMesh[] = [];
  const animated: Array<(dt: number, nowMs: number) => void> = [];
  const wind: WindTarget[] = [];
  const nightRef = { v: 0 };
  const waterLevel = WATER_LEVEL;

  // --- TERRAIN procédural : relief et teinte des six biomes, sentiers, berges (biomes.ts) ---
  const ground = CreateGround('terrain', { width: radius * 2.5, height: radius * 2.5, subdivisions: q.subdivisions }, scene);
  const pos = ground.getVerticesData(VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], z = pos[i + 2];
    const h = terrainHeight(x, z, seed, radius);
    pos[i + 1] = h;
    colors.push(...groundColor(x, z, h, seed, radius), 1);
  }
  // Pieds et décor suivent le maillage (un sommet tous les `step`), pas la fonction exacte : sur un sol plus
  // grossier qu'elle, ils s'enfonceraient (berges du ruisseau). Les planchers s'y ajoutent.
  const groundAt = createTerrainSampler(seed, radius, (radius * 2.5) / q.subdivisions);
  const heightAt = (x: number, z: number): number => Math.max(groundAt(x, z), deckHeight(x, z));
  ground.setVerticesData(VertexBuffer.PositionKind, pos);
  ground.setVerticesData(VertexBuffer.ColorKind, colors);
  ground.createNormals(true);

  const groundMat = new StandardMaterial('terrainMat', scene);
  const groundTex = groundDetailTexture(scene, 'groundDetail', seed);
  groundTex.uScale = (radius * 2.5) / 5.5;
  groundTex.vScale = (radius * 2.5) / 5.5;
  groundMat.diffuseTexture = groundTex;
  groundMat.diffuseColor = Color3.White();
  groundMat.specularColor = new Color3(0.04, 0.045, 0.035);
  groundMat.ambientColor = new Color3(0.28, 0.34, 0.25);
  groundMat.freeze();
  ground.material = groundMat;
  ground.receiveShadows = true;
  ground.useVertexColors = true;
  ground.isPickable = false;
  ground.freezeWorldMatrix();
  rootMeshes.push(ground);

  // --- EAU animée (reflets turquoise stylisés) ---
  const water = CreateGround('water', { width: radius * 3.2, height: radius * 3.2, subdivisions: 1 }, scene);
  water.position.y = waterLevel;
  const waterMat = new PBRMaterial('waterMat', scene);
  waterMat.albedoColor = new Color3(0.06, 0.32, 0.44);
  waterMat.metallic = 0.22;
  waterMat.roughness = 0.14;
  waterMat.alpha = 0.84;
  waterMat.emissiveColor = new Color3(0.02, 0.08, 0.12);
  waterMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  water.material = waterMat;
  water.isPickable = false;
  water.receiveShadows = false;
  rootMeshes.push(water);
  if (!reducedMotion) {
    animated.push((_dt, now) => {
      water.position.y = waterLevel + Math.sin(now / 1400) * 0.025;
      waterMat.roughness = 0.12 + Math.sin(now / 2600) * 0.035;
    });
  } else {
    water.freezeWorldMatrix();
  }

  // --- CIEL : dôme dégradé + étoiles + soleil/lune + nuages en grappes ---
  const sky = CreateSphere('sky', { diameter: radius * 9, segments: 24, sideOrientation: 1 }, scene);
  const skyMat = new StandardMaterial('skyMat', scene);
  // Éclairage coupé : le rendu vaut emissiveColor × diffuseTexture. Le dégradé va dans la texture
  // diffuse, la teinte (jour, crépuscule, nuit) dans l'émissif animé par applySky. Pas de freeze() :
  // un matériau gelé ne renvoie plus ses couleurs.
  skyMat.diffuseTexture = skyGradientTexture(
    scene,
    new Color3(0.16, 0.38, 0.76),
    new Color3(0.52, 0.76, 0.94),
    new Color3(0.88, 0.88, 0.80),
  );
  skyMat.emissiveColor = Color3.White();
  skyMat.diffuseColor = Color3.Black();
  skyMat.specularColor = Color3.Black();
  skyMat.disableLighting = true;
  skyMat.backFaceCulling = false;
  sky.material = skyMat;
  sky.infiniteDistance = true;
  sky.alwaysSelectAsActiveMesh = true; // englobe toujours la caméra : inutile de le tester
  sky.isPickable = false;
  sky.applyFog = false;
  sky.freezeWorldMatrix();
  rootMeshes.push(sky);

  const stars = CreateSphere('stars', { diameter: radius * 8.6, segments: 16, sideOrientation: 1 }, scene);
  stars.material = emissivePlaneMaterial(scene, 'starMat', starsTexture(scene, seed));
  stars.visibility = 0;
  stars.alphaIndex = 0; // dessinées avant les nuages, qui les masquent
  stars.infiniteDistance = true;
  stars.alwaysSelectAsActiveMesh = true;
  stars.isPickable = false;
  stars.applyFog = false;
  stars.setEnabled(false);
  stars.freezeWorldMatrix();
  rootMeshes.push(stars);

  const sunMat = emissivePlaneMaterial(scene, 'sunMat', radialTexture(scene, 'sunTex', [255, 246, 212], [255, 224, 150, 0]));
  const sunDisc = CreatePlane('sun', { size: radius * 2.8 }, scene);
  sunDisc.material = sunMat;
  sunDisc.position.set(-radius * 1.6, radius * 3.2, -radius * 2.2);
  sunDisc.billboardMode = Mesh.BILLBOARDMODE_ALL;
  sunDisc.isPickable = false;
  sunDisc.applyFog = false;
  rootMeshes.push(sunDisc);

  const moonMat = emissivePlaneMaterial(scene, 'moonMat', radialTexture(scene, 'moonTex', [236, 242, 255], [190, 210, 255, 0]));
  const moonDisc = CreatePlane('moon', { size: radius * 1.6 }, scene);
  moonDisc.material = moonMat;
  moonDisc.visibility = 0;
  moonDisc.billboardMode = Mesh.BILLBOARDMODE_ALL;
  moonDisc.isPickable = false;
  moonDisc.applyFog = false;
  moonDisc.setEnabled(false);
  rootMeshes.push(moonDisc);

  // Nuages sculptés (grappe de 3 bouffées fusionnées)
  const cloudMat = new StandardMaterial('cloudMat', scene);
  cloudMat.emissiveColor = new Color3(0.96, 0.97, 1);
  cloudMat.diffuseColor = Color3.White();
  cloudMat.specularColor = Color3.Black();
  cloudMat.disableLighting = true;
  cloudMat.alpha = 0.88;
  const cloudSrc = buildCloudTemplate(scene, cloudMat);
  cloudSrc.isVisible = false;
  rootMeshes.push(cloudSrc);

  const clouds: AbstractMesh[] = [];
  for (let i = 0; i < q.clouds; i++) {
    const inst = cloudSrc.createInstance(`cloud${i}`);
    const s = radius * (0.28 + hash2(i, 3, seed) * 0.36);
    inst.scaling.set(s * 1.3, s * 0.48, s);
    inst.position.set(
      (hash2(i, 1, seed) - 0.5) * radius * 4.2,
      radius * (1.05 + hash2(i, 2, seed) * 0.65),
      (hash2(i, 4, seed) - 0.5) * radius * 4.2,
    );
    inst.rotation.y = hash2(i, 5, seed) * Math.PI;
    inst.isPickable = false;
    clouds.push(inst);
    rootMeshes.push(inst);
  }
  if (!reducedMotion) {
    animated.push((dt) => {
      for (const c of clouds) {
        c.position.x += dt * 1.25;
        if (c.position.x > radius * 2.3) c.position.x = -radius * 2.3;
      }
    });
  }

  // Montagnes sculptées à l'horizon avec sommets enneigés (vertex colors), sous 25° d'élévation vue du centre
  // pour laisser l'horizon visible aux zooms proches, puis une seconde ligne de crête plus loin et plus basse
  // que le brouillard éclaircit (même gabarit : aucun draw call de plus). Pas de freeze() : applySky anime
  // l'émissive, et un matériau gelé ne la transmettrait plus.
  const mountainMat = new StandardMaterial('mountainMat', scene);
  mountainMat.diffuseColor = Color3.White();
  mountainMat.emissiveColor = new Color3(0.2, 0.25, 0.35);
  mountainMat.specularColor = Color3.Black();
  const mountainSrc = buildMountainTemplate(scene, seed);
  mountainSrc.material = mountainMat;
  mountainSrc.isVisible = false;
  rootMeshes.push(mountainSrc);

  for (let ridge = 0; ridge < 2; ridge++) {
    const o = ridge * 20;
    for (let i = 0; i < q.mountains; i++) {
      const a = ((i + ridge * 0.5) / q.mountains) * Math.PI * 2 + hash2(i, 9 + o, seed) * 0.24;
      const d = radius * (ridge === 0 ? 2.05 + hash2(i, 10, seed) * 0.95 : 2.75 + hash2(i, 30, seed) * 0.45);
      const h = d * (ridge === 0 ? 0.2 + hash2(i, 11, seed) * 0.24 : 0.11 + hash2(i, 31, seed) * 0.1);
      const wide = ridge === 0 ? 1 : 1.8;
      const m = mountainSrc.createInstance(`mountain${ridge}_${i}`);
      m.position.set(Math.cos(a) * d, -2, Math.sin(a) * d);
      m.scaling.set(h * (1.2 + hash2(i, 14 + o, seed) * 0.5) * wide, h, h * (1.1 + hash2(i, 15 + o, seed) * 0.4) * wide);
      m.rotation.y = hash2(i, 12 + o, seed) * Math.PI * 2;
      m.isPickable = false;
      m.freezeWorldMatrix();
      rootMeshes.push(m);
    }
  }

  // --- CHEMINS organiques + PLACE PAVÉE ---
  const village = buildVillage(scene, shadows, radius, seed, reducedMotion, nightRef);
  rootMeshes.push(...village.meshes);
  animated.push(...village.updaters);

  // --- VÉGÉTATION par biome, instanciée + vent ; herbe et fleurs autour du joueur ---
  rootMeshes.push(...scatterTrees(scene, radius, seed, q.trees, shadows, wind, heightAt));
  rootMeshes.push(...scatterRocks(scene, radius, seed, q.rocks, shadows, heightAt));
  rootMeshes.push(...scatterUndergrowth(scene, radius, seed, q.trees, heightAt));
  const near = scatterNearPlayer(scene, radius, seed, q.grass, q.flowers, wind, heightAt);
  rootMeshes.push(...near.meshes);
  // Elles suivent le point visé par la caméra (le joueur en jeu), juste avant la sélection des meshes.
  const nearObs = scene.onBeforeCameraRenderObservable.add((cam) => {
    if (cam instanceof TargetCamera) near.update(cam.getTarget().x, cam.getTarget().z);
  });

  // --- AVANT-POSTES, pont et ponton : un décor fusionné (2 draw calls pour tout) ---
  const outposts = buildOutposts(scene, heightAt);
  rootMeshes.push(...outposts.meshes);
  if (shadows) shadows.addShadowCaster(outposts.meshes[0]);
  const shortcuts = buildShortcutMarkers(scene, heightAt);
  rootMeshes.push(...shortcuts);
  if (shadows) shadows.addShadowCaster(shortcuts[0]);

  // --- FLAQUES DE LUMIÈRE chaude au sol sous lanternes, braseros et feux de camp : un seul mesh additif,
  // allumé la nuit avec les halos (pas de PointLight de plus).
  const poolDiscs = [...village.lightSpots, ...outposts.lightSpots].map(([x, y, z, r], i) => {
    const disc = CreateGround(`lightPool${i}`, { width: r * 2, height: r * 2 }, scene);
    disc.position.set(x, y + 0.06, z);
    return disc;
  });
  const lightPools = Mesh.MergeMeshes(poolDiscs, true, true)!;
  lightPools.name = 'lightPools';
  lightPools.material = emissivePlaneMaterial(scene, 'lightPoolMat', radialTexture(scene, 'lightPoolTex', [255, 186, 104], [255, 132, 44, 0]));
  lightPools.isPickable = false;
  lightPools.visibility = 0;
  lightPools.setEnabled(false);
  lightPools.freezeWorldMatrix();
  rootMeshes.push(lightPools);

  // --- HALOS lumineux (uniquement à l'aube/crépuscule/nuit pour garder le jour net !) ---
  let haloBoost = 0;
  const applyHalos = (): void => {
    const nightWeight = smoothstep(0.18, 0.72, nightRef.v);
    for (const h of village.halos) {
      const v = clamp01(nightWeight * 0.82 * haloBoost);
      h.setEnabled(v > 0.02);
      h.visibility = v;
    }
    const pool = nightWeight * 0.75 * Math.min(haloBoost, 1); // < 1 : le mesh reste dans la même passe
    lightPools.setEnabled(pool > 0.02);
    lightPools.visibility = pool;
    village.windowMat.emissiveColor.set(
      0.22 + 0.85 * nightWeight,
      0.18 + 0.56 * nightWeight,
      0.1 + 0.24 * nightWeight,
    );
  };
  const setHalos = (intensity: number): void => {
    haloBoost = Math.max(0, intensity);
    applyHalos();
  };

  // --- VENT (30 Hz, plafonné) ---
  if (!reducedMotion && wind.length > 0) {
    let acc = 0;
    animated.push((dt, now) => {
      acc += dt;
      if (acc < 1 / 30) return;
      acc = 0;
      const t = now / 1000;
      for (const w of wind) {
        const s = Math.sin(t * w.freq + w.phase);
        w.m.rotation.z = w.baseZ + s * w.amp;
        w.m.rotation.x = w.baseX + Math.cos(t * w.freq * 0.7 + w.phase) * w.amp * 0.45;
      }
    });
  }

  const applySky = (state: SkyState): void => {
    nightRef.v = state.night;
    applyHalos();
    skyMat.emissiveColor.set(state.skyTint[0], state.skyTint[1], state.skyTint[2]);

    stars.setEnabled(state.stars > 0.02);
    stars.visibility = state.stars * 0.95;

    // L'astre levé (soleil le jour, lune la nuit) est à l'opposé de la direction de sa lumière.
    const far = -radius * 4;
    const moonUp = state.elevation < 0;
    (moonUp ? moonDisc : sunDisc).position.set(state.sunDirection[0] * far, state.sunDirection[1] * far, state.sunDirection[2] * far);
    sunDisc.setEnabled(!moonUp && state.sunIntensity > 0.12);
    moonDisc.setEnabled(state.moonLight > 0.02);
    moonDisc.visibility = state.moonLight;

    const skyLight = 0.2 + 0.8 * state.day;
    cloudMat.emissiveColor.set(
      (0.95 * skyLight + 0.05) * state.skyTint[0],
      (0.97 * skyLight + 0.05) * state.skyTint[1],
      skyLight * state.skyTint[2],
    );
    mountainMat.emissiveColor.set(
      0.16 * (0.35 + state.day) + 0.03,
      0.21 * (0.35 + state.day) + 0.04,
      0.32 * (0.35 + state.day) + 0.06,
    );
    waterMat.emissiveColor.set(0.02 + 0.05 * state.night, 0.07 + 0.03 * state.night, 0.12 + 0.04 * state.night);
  };

  // Les matériaux peints sont partagés avec personnages et monstres : on ne les libère pas avec le monde.
  const shared = paintMaterials(scene);
  const dispose = (): void => {
    scene.onBeforeCameraRenderObservable.remove(nearObs);
    for (const m of rootMeshes) m.dispose(false, m.material !== shared.lit && m.material !== shared.glow);
    village.lights.forEach((l) => l.dispose());
  };

  return {
    rootMeshes,
    radius,
    waterLevel,
    update(dt: number, nowMs: number) { for (const fn of animated) fn(dt, nowMs); },
    heightAt,
    applySky,
    setHalos,
    dispose,
  };
}

function buildCloudTemplate(scene: Scene, mat: StandardMaterial): Mesh {
  const parts: Mesh[] = [];
  const specs: Array<[number, number, number, number]> = [
    [0, 0.15, 0, 1.2],
    [-0.75, 0, 0.15, 0.88],
    [0.72, -0.05, -0.1, 0.92],
    [0.12, 0.28, -0.15, 0.78],
  ];
  specs.forEach(([x, y, z, d], idx) => {
    const puff = CreateSphere(`cloudPuff${idx}`, { diameter: d, segments: 7 }, scene);
    puff.position.set(x, y, z);
    parts.push(puff);
  });
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = 'cloudTemplate';
  merged.material = mat;
  return merged;
}

function buildMountainTemplate(scene: Scene, seed: number): Mesh {
  const peak = CreateCylinder('mountainSrc', {
    height: 1,
    diameterTop: 0.12,
    diameterBottom: 1.5,
    tessellation: 7,
    subdivisions: 4,
  }, scene);
  peak.position.y = 0.5;
  peak.bakeCurrentTransformIntoVertices();
  perturbMeshVertices(peak, 0.34, 3.2, seed + 404, false);

  const pos = peak.getVerticesData(VertexBuffer.PositionKind)!;
  const cols: number[] = [];
  const baseCol = new Color3(0.28, 0.36, 0.48);
  const midCol = new Color3(0.42, 0.45, 0.52);
  const snowCol = new Color3(0.92, 0.94, 0.98);
  for (let i = 0; i < pos.length; i += 3) {
    const y = pos[i + 1];
    let c = Color3.Lerp(baseCol, midCol, smoothstep(0.15, 0.55, y));
    c = Color3.Lerp(c, snowCol, smoothstep(0.64, 0.85, y));
    cols.push(c.r, c.g, c.b, 1);
  }
  peak.setVerticesData(VertexBuffer.ColorKind, cols);
  peak.useVertexColors = true;
  return peak;
}

// ---------------------------------------------------------------------------
// Végétation variée instanciée (Chênes ramifiés, Pins étagés, Bouleaux dorés)
// ---------------------------------------------------------------------------
type HeightAt = (x: number, z: number) => number;

/** Gabarit d'instances en couleurs par sommet sur le matériau peint partagé (1 draw call pour toutes ses instances). */
function paintedTemplate(scene: Scene, name: string, build: (k: Kit, root: TransformNode) => void): Mesh {
  const root = new TransformNode(`${name}_root`, scene);
  build(partKit(scene, name), root);
  const merged = mergePainted(name, root.getChildMeshes(false) as Mesh[], null, paintMaterials(scene).lit)!.mesh;
  root.dispose();
  merged.isVisible = false; // seules les instances se dessinent
  return merged;
}

/** Position tirée uniformément en surface dans l'anneau [r0, r1] (même densité près du village et au loin). */
function ringPoint(i: number, salt: number, seed: number, r0: number, r1: number): [number, number] {
  const a = hash2(i, salt, seed) * Math.PI * 2;
  const r = Math.sqrt(r0 * r0 + hash2(i, salt + 1, seed) * (r1 * r1 - r0 * r0));
  return [Math.cos(a) * r, Math.sin(a) * r];
}

// Densité relative des arbres par biome : Bois ×3 (pins), Landes presque nues, Crêtes en sapins poudrés épars.
const TREE_DENSITY: Record<BiomeId, number> = { prairie: 0.1, lisiere: 0.45, 'bois-sombres': 1, landes: 0.04, falaises: 0.12, marais: 0.35, cretes: 0.45 };

function scatterTrees(
  scene: Scene,
  radius: number,
  seed: number,
  count: number,
  shadows: ShadowGenerator | undefined,
  wind: WindTarget[],
  heightAt: HeightAt,
): AbstractMesh[] {
  const out: AbstractMesh[] = [];

  const barkOak = new PBRMaterial('barkOakMat', scene);
  barkOak.albedoTexture = woodGrainTexture(scene, seed);
  barkOak.albedoColor = new Color3(0.54, 0.44, 0.34);
  barkOak.roughness = 0.95;
  barkOak.freeze();

  const barkBirch = new PBRMaterial('barkBirchMat', scene);
  barkBirch.albedoTexture = woodGrainTexture(scene, seed + 19);
  barkBirch.albedoColor = new Color3(0.88, 0.86, 0.82);
  barkBirch.roughness = 0.9;
  barkBirch.freeze();

  const leafPine = new PBRMaterial('leafPineMat', scene);
  leafPine.albedoColor = new Color3(0.16, 0.42, 0.22);
  leafPine.roughness = 0.88;
  leafPine.freeze();

  const leafOak = new PBRMaterial('leafOakMat', scene);
  leafOak.albedoColor = new Color3(0.28, 0.58, 0.21);
  leafOak.roughness = 0.88;
  leafOak.freeze();

  const leafAutumn = new PBRMaterial('leafAutumnMat', scene);
  leafAutumn.albedoColor = new Color3(0.82, 0.54, 0.18);
  leafAutumn.roughness = 0.88;
  leafAutumn.freeze();

  // Tronc de chêne avec racines et 2 branches fourchues
  const oakTrunk = buildBranchedTrunk(scene, 'oakTrunkSrc', barkOak);
  const birchTrunk = buildBranchedTrunk(scene, 'birchTrunkSrc', barkBirch);
  const pineTrunk = CreateCylinder('pineTrunkSrc', { height: 2.5, diameterTop: 0.2, diameterBottom: 0.46, tessellation: 7 }, scene);
  pineTrunk.position.y = 1.25;
  pineTrunk.bakeCurrentTransformIntoVertices();
  pineTrunk.material = barkOak;
  pineTrunk.isVisible = false;

  // Canopée de chêne sculptée (4 touffes asymétriques fusionnées)
  const oakCanopy = buildClusterCanopy(scene, 'oakCanopySrc', leafOak, seed + 51);
  const autumnCanopy = buildClusterCanopy(scene, 'autumnCanopySrc', leafAutumn, seed + 87);

  // Pin étagé sculpté (4 niveaux en étoile irrégulière fusionnés) ; teinte par instance : plus sombre au Bois
  const pineCanopy = buildPineCanopy(scene, 'pineCanopySrc', leafPine, seed + 33);
  pineCanopy.registerInstancedBuffer('color', 4);
  pineCanopy.instancedBuffers.color = new Color4(1, 1, 1, 1);

  // Sapin poudré de neige des Crêtes et arbre mort du marais (couleurs par sommet, 1 draw call chacun)
  const snowPine = paintedTemplate(scene, 'snowPineSrc', (k, root) => {
    k.at(k.cyl(2.5, 0.2, 0.46, 7), root, 0, 1.25, 0, tone('#4a3424', 'leather'));
    ([[0, 1.55, 1.35], [1.05, 1.35, 1.1], [1.95, 1.15, 0.82], [2.65, 0.95, 0.52]] as const).forEach(([y, h, r], i) => {
      k.at(k.cyl(h, r * 0.12, r * 2, 7), root, 0, 1.55 + y, 0, tone('#1c3626'), 0, i * 0.5, 0);
      k.at(k.cyl(h * 0.55, r * 0.1, r * 1.1, 7), root, 0, 1.55 + y + h * 0.3, 0, tone('#eef3fa', 'skin'), 0, i * 0.5 + 0.25, 0);
    });
  });
  const deadTree = paintedTemplate(scene, 'deadTreeSrc', (k, root) => {
    const bark = tone('#5e5246', 'leather');
    k.at(k.cyl(2.6, 0.16, 0.38, 7), root, 0, 1.3, 0, bark);
    for (const [y, ry, rz, h] of [[1.7, 0.4, 0.75, 1.1], [2.2, 2.6, -0.7, 0.9], [1.25, 4.4, 0.95, 0.8]] as const) {
      const arm = k.node(root, 0, y, 0, 0, ry, 0);
      k.at(k.cyl(h, 0.04, 0.11, 5), arm, Math.sin(rz) * h * 0.5, Math.cos(rz) * h * 0.5, 0, bark, 0, 0, -rz);
    }
  });
  snowPine.receiveShadows = true;

  out.push(oakTrunk, birchTrunk, pineTrunk, oakCanopy, autumnCanopy, pineCanopy, snowPine, deadTree);

  // Deux fois le nombre du preset : des instances (aucun draw call de plus), concentrées dans les zones boisées.
  const budget = count * 2;
  const dark = new Color4(0.62, 0.72, 0.66, 1);
  const plain = new Color4(1, 1, 1, 1);
  let n = 0;
  for (let i = 0; i < budget * 14 && n < budget; i++) {
    const [x, z] = ringPoint(i, 1, seed, 16.5, radius - 2);
    if (pathDistance(x, z, 2.8) < 2.8) continue;
    const y = heightAt(x, z);
    if (y < WATER_LEVEL + 0.25) continue;
    const biome = pickBiome(biomeMix(x, z), hash2(i, 7, seed));
    if (hash2(i, 8, seed) > TREE_DENSITY[biome]) continue;
    const s = 0.8 + hash2(i, 3, seed) * 0.65;
    const ang = hash2(i, 4, seed) * Math.PI * 2;
    const kindRoll = hash2(i, 5, seed);
    const phase = hash2(i, 6, seed) * Math.PI * 2;

    if (biome === 'cretes' || biome === 'marais') {
      const t = (biome === 'cretes' ? snowPine : deadTree).createInstance(`treeX${n}`);
      t.position.set(x, y, z);
      t.scaling.setAll(biome === 'cretes' ? s * 0.9 : s);
      t.rotation.y = ang;
      t.freezeWorldMatrix();
      out.push(t);
      if (shadows) shadows.addShadowCaster(t);
    } else if (biome === 'bois-sombres' || (biome !== 'landes' && kindRoll > 0.52)) {
      // Pin alpin étagé (sombre et plus haut au Bois des Ombres)
      const sp = biome === 'bois-sombres' ? s * 1.15 : s;
      const t = pineTrunk.createInstance(`treeT${n}`);
      t.position.set(x, y, z);
      t.scaling.set(sp, sp, sp);
      t.rotation.y = ang;
      t.freezeWorldMatrix();
      const c = pineCanopy.createInstance(`treeC${n}`);
      c.position.set(x, y + 1.55 * sp, z);
      c.scaling.set(sp, sp, sp);
      c.rotation.y = ang;
      c.instancedBuffers.color = biome === 'bois-sombres' ? dark : plain;
      out.push(t, c);
      if (shadows) { shadows.addShadowCaster(t); shadows.addShadowCaster(c); }
      wind.push({ m: c, phase, amp: 0.022, freq: 0.85, baseZ: 0, baseX: 0 });
    } else if (biome !== 'landes' && kindRoll > 0.14) {
      // Chêne touffu
      const t = oakTrunk.createInstance(`treeT${n}`);
      t.position.set(x, y, z);
      t.scaling.set(s, s, s);
      t.rotation.y = ang;
      t.freezeWorldMatrix();
      const c = oakCanopy.createInstance(`treeC${n}`);
      c.position.set(x, y + 2.35 * s, z);
      c.scaling.set(s, s, s);
      c.rotation.y = ang;
      out.push(t, c);
      if (shadows) { shadows.addShadowCaster(t); shadows.addShadowCaster(c); }
      wind.push({ m: c, phase, amp: 0.024, freq: 0.78, baseZ: 0, baseX: 0 });
    } else {
      // Bouleau doré (accent chromatique chaleureux)
      const t = birchTrunk.createInstance(`treeT${n}`);
      t.position.set(x, y, z);
      t.scaling.set(s * 0.85, s * 1.12, s * 0.85);
      t.rotation.y = ang;
      t.freezeWorldMatrix();
      const c = autumnCanopy.createInstance(`treeC${n}`);
      c.position.set(x, y + 2.55 * s, z);
      c.scaling.set(s * 0.95, s * 1.05, s * 0.95);
      c.rotation.y = ang;
      out.push(t, c);
      if (shadows) { shadows.addShadowCaster(t); shadows.addShadowCaster(c); }
      wind.push({ m: c, phase, amp: 0.028, freq: 0.9, baseZ: 0, baseX: 0 });
    }
    n++;
  }
  return out;
}

function buildBranchedTrunk(scene: Scene, name: string, mat: PBRMaterial): Mesh {
  const main = CreateCylinder(`${name}_main`, { height: 2.3, diameterTop: 0.24, diameterBottom: 0.48, tessellation: 7 }, scene);
  main.position.y = 1.15;
  const b1 = CreateCylinder(`${name}_b1`, { height: 1.1, diameterTop: 0.12, diameterBottom: 0.2, tessellation: 6 }, scene);
  b1.position.set(0.32, 2.05, 0.08);
  b1.rotation.z = -0.62;
  const b2 = CreateCylinder(`${name}_b2`, { height: 0.95, diameterTop: 0.11, diameterBottom: 0.18, tessellation: 6 }, scene);
  b2.position.set(-0.28, 1.95, -0.18);
  b2.rotation.z = 0.56;
  b2.rotation.x = 0.35;
  const rootFlare = CreateCylinder(`${name}_root`, { height: 0.45, diameterTop: 0.44, diameterBottom: 0.72, tessellation: 6 }, scene);
  rootFlare.position.y = 0.22;
  const merged = Mesh.MergeMeshes([main, b1, b2, rootFlare], true, true, undefined, false, false)!;
  merged.name = name;
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

function buildClusterCanopy(scene: Scene, name: string, mat: PBRMaterial, seed: number): Mesh {
  const puffs: Mesh[] = [];
  const specs: Array<[number, number, number, number]> = [
    [0, 0.55, 0, 1.05],
    [-0.68, 0.1, 0.24, 0.84],
    [0.65, 0.05, -0.22, 0.86],
    [0.1, 0.22, 0.62, 0.8],
    [-0.18, 0.28, -0.58, 0.76],
  ];
  specs.forEach(([x, y, z, r], i) => {
    const puff = CreateIcoSphere(`${name}_p${i}`, { radius: r, subdivisions: 2, flat: true }, scene);
    perturbMeshVertices(puff, 0.28, 2.1, seed + i * 17, false);
    puff.position.set(x, y, z);
    puffs.push(puff);
  });
  const merged = Mesh.MergeMeshes(puffs, true, true, undefined, false, false)!;
  merged.name = name;
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

function buildPineCanopy(scene: Scene, name: string, mat: PBRMaterial, seed: number): Mesh {
  const tiers: Mesh[] = [];
  const specs: Array<[number, number, number, number]> = [
    [0, 1.55, 1.35, 0],
    [1.05, 1.35, 1.1, 0.5],
    [1.95, 1.15, 0.82, 1.1],
    [2.65, 0.95, 0.52, 1.7],
  ];
  specs.forEach(([y, h, r, rot], i) => {
    const cone = CreateCylinder(`${name}_t${i}`, { height: h, diameterTop: r * 0.12, diameterBottom: r * 2, tessellation: 7 }, scene);
    cone.position.y = y;
    cone.rotation.y = rot;
    cone.bakeCurrentTransformIntoVertices();
    perturbMeshVertices(cone, 0.16, 2.5, seed + i * 11, false);
    tiers.push(cone);
  });
  const merged = Mesh.MergeMeshes(tiers, true, true, undefined, false, false)!;
  merged.name = name;
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

// Rochers : Falaises ×3, Landes ×2 ; givrés aux Crêtes, ocre aux Falaises (teinte par instance, même draw call).
const ROCK_DENSITY: Record<BiomeId, number> = { prairie: 0.3, lisiere: 0.3, 'bois-sombres': 0.3, landes: 0.6, falaises: 1, marais: 0.12, cretes: 0.5 };
const ROCK_TINT: Partial<Record<BiomeId, Color4>> = {
  cretes: new Color4(1.3, 1.38, 1.52, 1), falaises: new Color4(1.12, 0.98, 0.8, 1), landes: new Color4(0.96, 0.92, 1.02, 1),
  'bois-sombres': new Color4(0.78, 0.9, 0.74, 1), marais: new Color4(0.8, 0.84, 0.7, 1),
};

function scatterRocks(scene: Scene, radius: number, seed: number, count: number, shadows: ShadowGenerator | undefined, heightAt: HeightAt): AbstractMesh[] {
  const rock = CreateIcoSphere('rockSrc', { radius: 0.55, subdivisions: 2, flat: true }, scene);
  perturbMeshVertices(rock, 0.42, 2.4, seed + 222, true);
  const mat = new PBRMaterial('rockMat', scene);
  mat.albedoTexture = stoneBlocksTexture(scene, seed + 2);
  mat.albedoColor = new Color3(0.84, 0.86, 0.88);
  mat.roughness = 0.95;
  mat.metallic = 0; // sinon 1 par défaut : rochers presque noirs
  mat.freeze();
  rock.material = mat;
  rock.registerInstancedBuffer('color', 4);
  rock.instancedBuffers.color = new Color4(1, 1, 1, 1);
  rock.isVisible = false;

  const out: AbstractMesh[] = [rock];
  const budget = Math.round(count * 1.8);
  const plain = new Color4(1, 1, 1, 1);
  let n = 0;
  for (let i = 0; i < budget * 14 && n < budget; i++) {
    const [x, z] = ringPoint(i + 99, 1, seed, 16, radius - 2);
    if (pathDistance(x, z, 2.2) < 2.2) continue;
    const y = heightAt(x, z);
    if (y < WATER_LEVEL + 0.1) continue;
    const biome = pickBiome(biomeMix(x, z), hash2(i + 99, 7, seed));
    if (hash2(i + 99, 8, seed) > ROCK_DENSITY[biome]) continue;
    const s = (0.55 + hash2(i + 99, 3, seed) * 1.25) * (biome === 'falaises' ? 1.3 : 1);
    const inst = rock.createInstance(`rock${n}`);
    inst.instancedBuffers.color = ROCK_TINT[biome] ?? plain;
    inst.position.set(x, y + s * 0.14, z);
    inst.scaling.set(s * (0.9 + hash2(i, 6, seed) * 0.4), s * 0.72, s * (0.85 + hash2(i, 7, seed) * 0.45));
    inst.rotation.set(hash2(i, 8, seed) * 0.25, hash2(i, 9, seed) * Math.PI * 2, hash2(i, 10, seed) * 0.25);
    inst.freezeWorldMatrix();
    if (shadows) shadows.addShadowCaster(inst);
    n++;
    out.push(inst);
  }
  return out;
}

/** Cellules de 9 u, fenêtre de 10×10 cellules autour du joueur (décalée vers le nord, où regarde la caméra). */
export const CELL = 9;
export const SPAN = 10;

/**
 * Fenêtre glissante de cellules : la case (i, j) du tore SPAN×SPAN représente la cellule (cx, cz) de la fenêtre
 * avec cx ≡ i et cz ≡ j (mod SPAN). Quand le joueur change de cellule, seules les cases dont la cellule change
 * sont rappelées (une rangée de 10 par pas) ; le placement dans une cellule est un tirage déterministe.
 */
export function makeCellWindow(fill: (slot: number, cx: number, cz: number) => void): (x: number, z: number) => void {
  const cur = new Int32Array(SPAN * SPAN * 2).fill(0x7fffffff);
  let lx = NaN, lz = NaN;
  return (x, z) => {
    const ox = Math.floor(x / CELL) - SPAN / 2, oz = Math.floor(z / CELL) - SPAN + 3;
    if (ox === lx && oz === lz) return;
    lx = ox; lz = oz;
    for (let i = 0; i < SPAN; i++) {
      const cx = ox + ((((i - ox) % SPAN) + SPAN) % SPAN);
      for (let j = 0; j < SPAN; j++) {
        const cz = oz + ((((j - oz) % SPAN) + SPAN) % SPAN);
        const s = i * SPAN + j;
        if (cur[s * 2] === cx && cur[s * 2 + 1] === cz) continue;
        cur[s * 2] = cx; cur[s * 2 + 1] = cz;
        fill(s, cx, cz);
      }
    }
  };
}

/** Pavés du village (place et avenues) : ni herbe ni fleurs dessus. */
const onPaving = (x: number, z: number): boolean => {
  const d = Math.hypot(x, z);
  return d < 15.6 && (d < 3.8 || Math.abs(x) < 1.6 || Math.abs(z) < 1.6);
};

/**
 * Herbe et fleurs : le même nombre d'instances que le preset, mais concentrées dans ~45 u autour du joueur
 * (densité apparente ×5) et replacées par cellule quand il avance. Touffes de 6 brins de 0,25 à 0,35 m,
 * teintées comme le sol sous elles (couleur par instance).
 */
function scatterNearPlayer(scene: Scene, radius: number, seed: number, grassCount: number, flowerCount: number, wind: WindTarget[], heightAt: HeightAt): { meshes: AbstractMesh[]; update(x: number, z: number): void } {
  const out: AbstractMesh[] = [];
  const blades: Mesh[] = [];
  for (let b = 0; b < 6; b++) {
    const h = 0.25 + hash2(b, 3, 7) * 0.1;
    const bl = CreateCylinder(`grassBlade${b}`, { height: h, diameterTop: 0.006, diameterBottom: 0.045, tessellation: 3 }, scene);
    const a = (b / 6) * Math.PI * 2 + hash2(b, 4, 7);
    const r = 0.03 + hash2(b, 5, 7) * 0.06;
    bl.position.set(Math.cos(a) * r, h / 2 - 0.01, Math.sin(a) * r);
    bl.rotation.z = Math.cos(a) * 0.32;
    bl.rotation.x = Math.sin(a) * 0.32;
    blades.push(bl);
  }
  const tuft = Mesh.MergeMeshes(blades, true, true, undefined, false, false)!;
  tuft.name = 'grassSrc';
  const mat = new PBRMaterial('grassMat', scene);
  mat.albedoColor = Color3.White(); // couleur portée par l'instance : celle du sol
  mat.roughness = 0.92;
  mat.freeze();
  tuft.material = mat;
  tuft.registerInstancedBuffer('color', 4);
  tuft.instancedBuffers.color = new Color4(1, 1, 1, 1);
  tuft.isVisible = false;
  out.push(tuft);

  const palette = [
    new Color3(0.98, 0.86, 0.24), // bouton d'or
    new Color3(0.92, 0.34, 0.42), // coquelicot
    new Color3(0.58, 0.72, 0.98), // lin bleu
    new Color3(0.96, 0.94, 0.92), // pâquerette
  ];
  const sources = palette.map((col, c) => {
    // Bouquet de 3 corolles basses près du sol
    const heads: Mesh[] = [];
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2;
      const head = CreateCylinder(`fl_${c}_${k}`, { height: 0.05, diameterTop: 0.16, diameterBottom: 0.04, tessellation: 5 }, scene);
      head.position.set(Math.cos(ang) * 0.11, 0.18 + (k % 2) * 0.04, Math.sin(ang) * 0.11);
      heads.push(head);
    }
    const src = Mesh.MergeMeshes(heads, true, true, undefined, false, false)!;
    src.name = `flowerSrc${c}`;
    const m = new PBRMaterial(`flowerMat${c}`, scene);
    m.albedoColor = col;
    m.emissiveColor = col.scale(0.08);
    m.roughness = 0.78;
    m.freeze();
    src.material = m;
    src.isVisible = false;
    out.push(src);
    return src;
  });

  // Instances par case du tore ; les tirages au-delà du nombre voulu restent cachés (isVisible).
  const slots = SPAN * SPAN;
  const gPer = grassCount > 0 ? Math.max(1, Math.round(grassCount / slots)) : 0;
  const fPer = flowerCount > 0 ? Math.max(1, Math.round(flowerCount / slots)) : 0;
  const gKeep = gPer ? grassCount / (slots * gPer) : 0;
  const fKeep = fPer ? flowerCount / (slots * fPer) : 0;
  const animatedCap = Math.min(grassCount, 420);
  const grass: InstancedMesh[] = [];
  for (let i = 0; i < slots * gPer; i++) {
    const inst = tuft.createInstance(`grass${i}`);
    inst.instancedBuffers.color = new Color4(1, 1, 1, 1);
    inst.isPickable = false;
    grass.push(inst);
    out.push(inst);
    if (i < animatedCap) wind.push({ m: inst, phase: hash2(i, 26, seed) * Math.PI * 2, amp: 0.14 + hash2(i, 27, seed) * 0.1, freq: 1.5 + hash2(i, 28, seed) * 0.85, baseZ: 0, baseX: 0 });
    else inst.freezeWorldMatrix();
  }
  const flowers: InstancedMesh[] = [];
  for (let i = 0; i < slots * fPer; i++) {
    const inst = sources[i % sources.length].createInstance(`flower${i}`);
    inst.isPickable = false;
    inst.freezeWorldMatrix();
    flowers.push(inst);
    out.push(inst);
  }

  const settle = (m: InstancedMesh, x: number, y: number, z: number, keep: boolean): void => {
    m.isVisible = keep;
    if (!keep) return;
    m.position.set(x, y, z);
    if (m.isWorldMatrixFrozen) m.freezeWorldMatrix(); // recalcule matrice et boîte englobante une fois
  };
  const fill = (slot: number, cx: number, cz: number): void => {
    for (let k = 0; k < gPer + fPer; k++) {
      const x = (cx + hash2(cx * 7 + k * 131, cz * 13 - k * 31, seed + 61)) * CELL;
      const z = (cz + hash2(cx * 11 - k * 17, cz * 5 + k * 59, seed + 67)) * CELL;
      const y = heightAt(x, z);
      const roll = hash2(cx + k * 31, cz - k * 17, seed + 71);
      const d = Math.hypot(x, z);
      const mix = biomeMix(x, z);
      let keep = y > WATER_LEVEL + 0.04 && d < radius + 4 && !onPaving(x, z);
      if (keep && d < 13) keep = roll < 0.3; // village : herbe rare entre les maisons
      else if (keep && pathDistance(x, z, 1.2) < 1.2) keep = roll < 0.2; // sentiers : bas-côtés seulement
      else if (keep && mix.cretes > 0.5) keep = roll < 0.3; // quelques herbes sèches percent la neige
      if (k < gPer) {
        const m = grass[slot * gPer + k];
        keep = keep && roll < gKeep;
        if (keep) {
          m.rotation.y = hash2(cx * 3 + k, cz * 3 - k, seed + 73) * Math.PI * 2;
          m.scaling.setAll(0.8 + hash2(cx - k, cz + k * 7, seed + 79) * 0.5);
          const c = groundColor(x, z, y, seed, radius);
          (m.instancedBuffers.color as Color4).set(Math.min(1, c[0] * 1.12), Math.min(1, c[1] * 1.12 + 0.02), Math.min(1, c[2] * 1.05), 1);
        }
        settle(m, x, y, z, keep);
      } else {
        const m = flowers[slot * fPer + k - gPer];
        keep = keep && roll < fKeep && mix.prairie + mix.lisiere + mix.landes + mix.falaises > 0.6;
        if (keep) m.rotation.y = hash2(cx * 5 - k, cz * 3 + k, seed + 83) * Math.PI * 2;
        settle(m, x, y, z, keep);
      }
    }
  };
  return { meshes: out, update: makeCellWindow(fill) };
}

/** Sous-bois et berges : buissons bas des Landes, touffes de roseaux hauts au bord de l'eau et au marais, souches. */
function scatterUndergrowth(scene: Scene, radius: number, seed: number, count: number, heightAt: HeightAt): AbstractMesh[] {
  const bush = paintedTemplate(scene, 'bushSrc', (k, root) => {
    // Bruyère : touffes gris-violet et vert éteint
    for (const [x, z, r, c] of [[0, 0, 0.55, '#5c4e66'], [0.42, 0.18, 0.4, '#4a5638'], [-0.36, 0.26, 0.38, '#6e5a7c'], [0.08, -0.4, 0.36, '#525c40']] as const) {
      k.at(k.rock(r), root, x, r * 0.45, z, tone(c)).scaling.y = 0.62;
    }
    for (let i = 0; i < 6; i++) {
      const a = i * 1.7;
      k.at(k.ball(0.16, 4), root, Math.cos(a) * 0.36, 0.4 + (i % 2) * 0.08, Math.sin(a) * 0.36, tone('#9a78b2'));
    }
  });
  const reed = paintedTemplate(scene, 'reedSrc', (k, root) => {
    for (let b = 0; b < 6; b++) {
      const h = 1.1 + hash2(b, 9, 3) * 0.5;
      const a = b * 1.05;
      k.at(k.cyl(h, 0.008, 0.05, 3), root, Math.cos(a) * 0.09, h / 2, Math.sin(a) * 0.09, tone(b % 2 ? '#7f8f45' : '#6a7a38'), Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12);
      // massette brune près du sommet (le brin penche de 0,12 rad vers l'extérieur)
      if (b % 3 === 0) k.at(k.cyl(0.24, 0.07, 0.07, 6), root, Math.cos(a) * (0.09 + h * 0.045), h * 0.86, Math.sin(a) * (0.09 + h * 0.045), tone('#5a3a22', 'leather'));
    }
  });
  const stump = paintedTemplate(scene, 'stumpSrc', (k, root) => {
    k.at(k.cyl(0.45, 0.5, 0.62, 8), root, 0, 0.22, 0, tone('#6a4a30', 'leather'));
    k.at(k.cyl(0.04, 0.47, 0.47, 8), root, 0, 0.45, 0, tone('#b8925e', 'leather'));
    for (let i = 0; i < 3; i++) k.at(k.box(0.16, 0.14, 0.5), root, Math.cos(i * 2.1) * 0.32, 0.06, Math.sin(i * 2.1) * 0.32, tone('#5c3e28', 'leather'), 0, -i * 2.1 + Math.PI / 2, 0);
  });
  const out: AbstractMesh[] = [bush, reed, stump];

  const scatter = (src: Mesh, budget: number, salt: number, cluster: number, density: (b: BiomeId, y: number) => number, size: [number, number]): void => {
    let n = 0;
    for (let i = 0; i < budget * 24 && n < budget; i++) {
      const [x0, z0] = ringPoint(i, salt, seed, 15, radius - 2);
      if (pathDistance(x0, z0, 1.6) < 1.6) continue;
      const y0 = heightAt(x0, z0);
      if (hash2(i, salt + 3, seed) > density(pickBiome(biomeMix(x0, z0), hash2(i, salt + 2, seed)), y0)) continue;
      for (let c = 0; c < cluster && n < budget; c++) {
        const x = x0 + (c ? (hash2(i, salt + 10 + c, seed) - 0.5) * 1.6 : 0);
        const z = z0 + (c ? (hash2(i, salt + 20 + c, seed) - 0.5) * 1.6 : 0);
        const inst = src.createInstance(`${src.name}${n++}`);
        inst.position.set(x, heightAt(x, z), z);
        inst.scaling.setAll(size[0] + hash2(i + c, salt + 4, seed) * (size[1] - size[0]));
        inst.rotation.y = hash2(i + c, salt + 5, seed) * Math.PI * 2;
        inst.isPickable = false;
        inst.freezeWorldMatrix();
        out.push(inst);
      }
    }
  };
  scatter(bush, Math.round(count * 0.8), 41, 1, (b) => (b === 'landes' ? 1 : b === 'falaises' ? 0.2 : b === 'lisiere' ? 0.12 : b === 'prairie' ? 0.04 : 0), [0.7, 1.3]);
  // Roseaux : au ras de l'eau (mares, ruisseau, tourbières), et plus clairsemés sur le sol spongieux du marais
  scatter(reed, Math.round(count * 1.6), 51, 3, (b, y) => (y < -0.28 && y > -0.55 ? 1 : b === 'marais' ? (y < 0.05 ? 0.7 : 0.22) : 0), [0.8, 1.3]);
  scatter(stump, Math.round(count * 0.2), 61, 1, (b) => (b === 'marais' ? 0.6 : b === 'bois-sombres' ? 0.35 : b === 'lisiere' ? 0.1 : 0), [0.7, 1.2]);
  return out;
}

/** Repères discrets des passages de terrain (cairn, corde, poteaux), un à chaque bout, fusionnés. */
function buildShortcutMarkers(scene: Scene, heightAt: HeightAt): Mesh[] {
  const k = partKit(scene, 'shortcut'), root = new TransformNode('shortcutMarkers', scene);
  const stone = tone('#6b6f75'), wood = tone('#7a5232', 'leather'), dark = tone('#4c3222', 'leather'), rope = tone('#c9b07a');
  for (const sc of SHORTCUTS) for (const e of [sc.a, sc.b]) {
    const n = k.node(root, e.x, heightAt(e.x, e.z), e.z, 0, 0, 0);
    const at = (m: Mesh, x: number, y: number, z: number, p: Paint, rx = 0, ry = 0, rz = 0): Mesh => k.at(m, n, x, y, z, p, rx, ry, rz);
    if (sc.mark === 'cairn') { at(k.rock(0.3), 0, 0.22, 0, stone); at(k.rock(0.21), 0.05, 0.52, 0, stone); at(k.rock(0.13), -0.03, 0.73, 0.02, stone); }
    else if (sc.mark === 'corde') {
      for (const sx of [-0.55, 0.55]) at(k.cyl(1.2, 0.07, 0.09, 6), sx, 0.6, 0, dark);
      at(k.box(1.15, 0.06, 0.06), 0, 0.98, 0, rope); at(k.box(0.55, 0.04, 0.05), 0, 0.8, 0, rope, 0, 0, 0.18);
    } else {
      for (const sx of [-0.45, 0.45]) at(k.box(0.09, 1.35, 0.09), sx, 0.675, 0, dark);
      at(k.box(0.95, 0.3, 0.06), 0, 1.08, 0, wood);
    }
  }
  const merged = mergePainted('shortcutMarkers', root.getChildMeshes(false) as Mesh[], null, paintMaterials(scene).lit)!.mesh;
  root.dispose(); merged.receiveShadows = true; merged.freezeWorldMatrix();
  return [merged];
}
/**
 * Décor des six avant-postes, du pont et du ponton, fusionné en deux meshes (éclairé et lumineux) sur les
 * matériaux peints partagés. Renvoie aussi les feux, pour les flaques de lumière de nuit.
 */
function buildOutposts(scene: Scene, heightAt: HeightAt): { meshes: Mesh[]; lightSpots: Array<[number, number, number, number]> } {
  const k = partKit(scene, 'outpost');
  const root = new TransformNode('outpostRoot', scene);
  const C = {
    wood: tone('#7a5232', 'leather'), dark: tone('#4c3222', 'leather'), plank: tone('#9a7048', 'leather'),
    stone: tone('#6b6f75'), canvas: tone('#b8ab8c'), red: tone('#b03030'), blue: tone('#2f55a8'),
    white: tone('#ecebe6'), iron: tone('#5e646d', 'metal'), snow: tone('#eef3fa', 'skin'),
    flame: tone('#ffb347', 'glow'), ember: tone('#ff6a1a', 'glow'),
  };
  const spots: Array<[number, number, number, number]> = [];
  // Pièce posée au sol (y relatif au terrain) ou à une hauteur absolue (au-dessus de l'eau)
  const ground = (m: Mesh, x: number, y: number, z: number, p: Paint, rx = 0, ry = 0, rz = 0): Mesh => k.at(m, root, x, heightAt(x, z) + y, z, p, rx, ry, rz);
  const abs = (m: Mesh, x: number, y: number, z: number, p: Paint, rx = 0, ry = 0, rz = 0): Mesh => k.at(m, root, x, y, z, p, rx, ry, rz);
  const fire = (x: number, z: number): void => {
    for (let i = 0; i < 7; i++) ground(k.rock(0.14), x + Math.cos(i * 0.9) * 0.42, 0.06, z + Math.sin(i * 0.9) * 0.42, C.stone);
    for (let i = 0; i < 3; i++) ground(k.cyl(0.7, 0.07, 0.09, 6), x, 0.1, z, C.dark, Math.PI / 2, i * 1.05, 0);
    ground(k.cyl(0.55, 0, 0.32, 6), x, 0.38, z, C.flame);
    ground(k.cyl(0.12, 0.3, 0.36, 6), x, 0.14, z, C.ember);
    spots.push([x, heightAt(x, z), z, 2.6]);
  };
  const pennant = (x: number, z: number, h: number, a: Paint, b: Paint): void => {
    ground(k.cyl(h, 0.06, 0.09, 6), x, h / 2, z, C.dark);
    ground(k.box(0.05, 0.42, 0.85), x, h - 0.3, z + 0.45, a);
    ground(k.box(0.06, 0.14, 0.86), x, h - 0.3, z + 0.45, b);
  };

  // Perrin (Lisière) : tente, feu de camp, poteau indicateur
  const [tx, tz] = [16.6, -3.1];
  for (const side of [-1, 1]) ground(k.box(2, 0.05, 1.64), tx, 0.66, tz + side * 0.5, C.canvas, side * 0.915, 0, 0);
  ground(k.cyl(2.2, 0.06, 0.06, 6), tx, 1.32, tz, C.dark, 0, 0, Math.PI / 2);
  for (const sx of [-1, 1]) ground(k.cyl(1.36, 0.06, 0.07, 6), tx + sx, 0.66, tz, C.dark);
  fire(17.4, 2.9);
  ground(k.cyl(1.2, 0.34, 0.36, 8), 16.2, 0.17, 4.1, C.wood, 0, 0.4, Math.PI / 2);
  ground(k.cyl(1.9, 0.09, 0.11, 6), 20.4, 0.95, 1.8, C.dark);
  for (const [y, ry] of [[1.62, -0.9], [1.36, 0.8]] as const) ground(k.box(0.75, 0.17, 0.05), 20.4 + Math.cos(ry) * 0.38, y, 1.8 - Math.sin(ry) * 0.38, C.plank, 0, ry, 0);

  // Tomas (Bois des Ombres) : palissade, râtelier de lances, torche, tonneau
  for (let i = 0; i < 6; i++) {
    ground(k.cyl(1.5, 0.2, 0.24, 6), -53.6, 0.75, -45.6 - i * 0.62, C.wood);
    ground(k.cyl(0.3, 0, 0.2, 6), -53.6, 1.65, -45.6 - i * 0.62, C.wood);
  }
  for (const dz of [-0.6, 0.6]) ground(k.cyl(1.3, 0.09, 0.1, 6), -51.4 + dz * 0.2, 0.65, -51.4 + dz, C.dark);
  ground(k.box(0.08, 0.08, 1.4), -51.4, 1.2, -51.4, C.dark);
  for (const dz of [-0.4, 0, 0.4]) {
    ground(k.cyl(1.9, 0.045, 0.05, 6), -51.25, 0.95, -51.4 + dz, C.wood, 0, 0, 0.12);
    ground(k.cyl(0.2, 0, 0.07, 5), -51.37, 1.95, -51.4 + dz, C.iron, 0, 0, 0.12);
  }
  ground(k.cyl(2, 0.07, 0.1, 6), -47.6, 1, -50.6, C.dark);
  ground(k.cyl(0.2, 0.3, 0.16, 7), -47.6, 2.05, -50.6, C.iron);
  ground(k.cyl(0.34, 0, 0.22, 6), -47.6, 2.3, -50.6, C.flame);
  spots.push([-47.6, heightAt(-47.6, -50.6), -50.6, 3]);
  ground(k.cyl(0.78, 0.5, 0.54, 10), -52.4, 0.39, -44.6, C.dark);

  // Ysolde (Landes) : pierres levées, banc de pierre, cairn
  for (const [x, z, h] of [[-71.6, -4.6, 2.3], [-72.5, 0.2, 2.8], [-70.7, 3.7, 2]] as const) ground(k.rock(0.5), x, h * 0.42, z, C.stone).scaling.set(0.7, h, 0.55);
  ground(k.box(1.4, 0.16, 0.45), -65.6, 0.48, -4.3, C.stone, 0, 0.3, 0);
  for (const dx of [-0.5, 0.5]) ground(k.rock(0.24), -65.6 + dx * 0.95, 0.2, -4.3 + dx * 0.29, C.stone);
  for (const [y, r] of [[0.18, 0.32], [0.5, 0.24], [0.74, 0.16]] as const) ground(k.rock(r), -65.2, y, 1.9, C.stone);

  // Cael (Falaises) : plate-forme de guet, échelle, fanion rouge
  const [px, pz] = [-51.4, 46.8];
  for (const [dx, dz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as const) ground(k.cyl(1.9, 0.15, 0.17, 6), px + dx, 0.95, pz + dz, C.wood);
  ground(k.box(2, 0.12, 2), px, 1.9, pz, C.plank);
  for (const [dx, dz] of [[-0.95, -0.95], [0.95, -0.95], [-0.95, 0.95], [0.95, 0.95]] as const) ground(k.cyl(0.62, 0.08, 0.08, 5), px + dx, 2.22, pz + dz, C.wood);
  for (const [dx, dz, w, d] of [[0, -0.95, 2, 0.08], [0, 0.95, 2, 0.08], [-0.95, 0, 0.08, 2]] as const) ground(k.box(w, 0.08, d), px + dx, 2.5, pz + dz, C.wood);
  for (const dz of [-0.3, 0.3]) ground(k.cyl(2.2, 0.06, 0.06, 5), px + 1.25, 1.05, pz + dz, C.dark, 0, 0, 0.28);
  for (let i = 0; i < 4; i++) ground(k.cyl(0.6, 0.04, 0.04, 5), px + 1.47 - i * 0.13, 0.35 + i * 0.45, pz, C.dark, Math.PI / 2, 0, 0);
  pennant(-45.4, 46, 3.2, C.red, C.white);

  // Maëlle (Marais) : ponton sur pieux, barque amarrée, pieux d'amarrage
  const pontoon = DECKS[1];
  const ds = Math.sin(pontoon.rot), dc = Math.cos(pontoon.rot);
  abs(k.box(pontoon.width, 0.08, pontoon.len), pontoon.x, pontoon.top - 0.04, pontoon.z, C.plank, 0, pontoon.rot, 0);
  for (const f of [-0.42, 0, 0.42]) abs(k.box(pontoon.width + 0.2, 0.06, 0.16), pontoon.x + ds * f * pontoon.len, pontoon.top - 0.1, pontoon.z + dc * f * pontoon.len, C.dark, 0, pontoon.rot, 0);
  for (const f of [-0.45, 0.45]) for (const w of [-1, 1]) {
    const x = pontoon.x + ds * f * pontoon.len + dc * w * 0.62, z = pontoon.z + dc * f * pontoon.len - ds * w * 0.62;
    abs(k.cyl(1.2, 0.13, 0.15, 6), x, pontoon.top - 0.5, z, C.dark);
  }
  // Barque : fond, bordés évasés, étrave et tableau, deux bancs (boîtes : lisible vue de haut)
  const boat = k.node(root, 35.7, WATER_LEVEL + 0.02, 47.3, 0, Math.PI / 4 + 0.3, 0);
  k.at(k.box(0.7, 0.06, 2.0), boat, 0, 0, 0, C.plank);
  for (const sx of [-1, 1]) k.at(k.box(0.06, 0.32, 2.1), boat, sx * 0.4, 0.14, 0, C.dark, 0, 0, -sx * 0.25);
  k.at(k.box(0.92, 0.3, 0.07), boat, 0, 0.14, -1.05, C.dark);
  k.at(k.box(0.06, 0.32, 0.5), boat, 0, 0.16, 1.18, C.dark);
  for (const sx of [-1, 1]) k.at(k.box(0.06, 0.3, 0.62), boat, sx * 0.2, 0.14, 1.0, C.dark, 0, -sx * 0.62, 0);
  for (const f of [-0.45, 0.35]) k.at(k.box(0.78, 0.05, 0.2), boat, 0, 0.2, f, C.plank);
  for (const [x, z] of [[37.3, 45.9], [38.1, 47.5], [34.1, 51.4]] as const) abs(k.cyl(1.5, 0.12, 0.15, 6), x, -0.1, z, C.dark);

  // Halvard (Crêtes) : abri de pierre sèche, feu, fanion bleu et blanc
  // Abri de pierre sèche (moellons empilés sur trois côtés, ouvert au sud) sous un appentis enneigé
  const [sx, sz] = [28.9, -53.4];
  const wall = (x0: number, z0: number, dx: number, dz: number, n: number): void => {
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < n - (row === 2 ? 1 : 0); i++) {
        const t = i + (row % 2) * 0.5;
        ground(k.rock(0.36 - row * 0.04), x0 + dx * t, 0.24 + row * 0.42, z0 + dz * t, C.stone, 0, i * 1.3 + row, 0).scaling.set(1.25, 0.8, 1.05);
      }
    }
  };
  wall(sx - 1.2, sz - 1, 0.6, 0, 5);
  for (const side of [-1, 1]) wall(sx + side * 1.25, sz - 0.6, 0, 0.6, 3);
  ground(k.box(2.9, 0.1, 1.8), sx, 1.3, sz - 0.25, C.plank, 0.2, 0, 0);
  ground(k.box(2.7, 0.08, 1.6), sx, 1.37, sz - 0.27, C.snow, 0.2, 0, 0);
  fire(24.4, -52.6);
  pennant(23.5, -48.3, 3, C.blue, C.white);

  // Pont de planches en dos d'âne sur le ruisseau (le sentier du marais le franchit)
  const br = DECKS[0];
  const bs = Math.sin(br.rot), bc = Math.cos(br.rot);
  const tilt = Math.atan2(br.rise, br.len / 2);
  for (const side of [-1, 1]) {
    abs(k.box(br.width, 0.1, br.len / 2 + 0.05), br.x + bs * side * br.len / 4, br.top - br.rise / 2 - 0.05, br.z + bc * side * br.len / 4, C.plank, side * tilt, br.rot, 0);
    for (const f of [-0.46, -0.16, 0.16, 0.46]) {
      const x = br.x + bs * f * br.len + bc * side * (br.width / 2), z = br.z + bc * f * br.len - bs * side * (br.width / 2);
      abs(k.cyl(0.95 + br.rise, 0.09, 0.1, 6), x, br.top - br.rise * Math.abs(2 * f) + 0.3, z, C.dark);
    }
    abs(k.box(0.08, 0.08, br.len * 0.95), br.x + bc * side * (br.width / 2), br.top + 0.72, br.z - bs * side * (br.width / 2), C.wood, 0, br.rot, 0);
  }
  for (const f of [-0.27, 0.27]) for (const w of [-0.7, 0.7]) abs(k.cyl(1.4, 0.16, 0.18, 6), br.x + bs * f * br.len + bc * w, br.top - 0.8, br.z + bc * f * br.len - bs * w, C.dark);

  const parts = root.getChildMeshes(false) as Mesh[];
  const mats = paintMaterials(scene);
  const lit = mergePainted('outposts', parts.filter((m) => paintOf(m)?.finish !== 'glow'), null, mats.lit)!.mesh;
  const glow = mergePainted('outpostsGlow', parts.filter((m) => paintOf(m)?.finish === 'glow'), null, mats.glow)!.mesh;
  root.dispose();
  for (const m of [lit, glow]) { m.receiveShadows = m === lit; m.freezeWorldMatrix(); }
  return { meshes: [lit, glow], lightSpots: spots };
}

// ---------------------------------------------------------------------------
// Village médiéval stylisé (place pavée, 6 bâtiments uniques fusionnés, lanternes)
// ---------------------------------------------------------------------------
function buildVillage(
  scene: Scene,
  shadows: ShadowGenerator | undefined,
  radius: number,
  seed: number,
  reducedMotion: boolean,
  nightRef: { v: number },
): {
  meshes: AbstractMesh[];
  lights: PointLight[];
  updaters: Array<(dt: number, nowMs: number) => void>;
  halos: Mesh[];
  windowMat: PBRMaterial;
  lightSpots: Array<[number, number, number, number]>;
} {
  const meshes: AbstractMesh[] = [];
  const lights: PointLight[] = [];
  const updaters: Array<(dt: number, nowMs: number) => void> = [];

  const plaster = plasterTexture(scene, seed);
  plaster.uScale = 2; plaster.vScale = 1.6;
  const roofTex = roofTilesTexture(scene, seed);
  roofTex.uScale = 3; roofTex.vScale = 2;
  const woodTex = woodGrainTexture(scene, seed + 11);
  const stoneTex = stoneBlocksTexture(scene, seed + 7);
  const cobbleTex = cobbleTexture(scene, seed + 23);
  cobbleTex.uScale = 1; cobbleTex.vScale = 1;
  const fabricTex = fabricWeaveTexture(scene);

  const wallMat = new PBRMaterial('wallMat', scene);
  wallMat.albedoTexture = plaster;
  wallMat.albedoColor = new Color3(0.88, 0.82, 0.72);
  wallMat.roughness = 0.9;
  wallMat.metallic = 0; // enduit mat : en métal (défaut), les murs devenaient noirs la nuit
  wallMat.freeze();

  const roofRedMat = new PBRMaterial('roofRedMat', scene);
  roofRedMat.albedoTexture = roofTex;
  roofRedMat.albedoColor = new Color3(1, 0.68, 0.56);
  roofRedMat.emissiveColor = new Color3(0.09, 0.04, 0.03);
  roofRedMat.roughness = 0.72;
  roofRedMat.freeze();

  const roofSlateMat = new PBRMaterial('roofSlateMat', scene);
  roofSlateMat.albedoTexture = roofTex;
  roofSlateMat.albedoColor = new Color3(0.58, 0.68, 0.86);
  roofSlateMat.emissiveColor = new Color3(0.06, 0.08, 0.13);
  roofSlateMat.roughness = 0.68;
  roofSlateMat.freeze();

  const woodMat = new PBRMaterial('woodMat', scene);
  woodMat.albedoTexture = woodTex;
  woodMat.albedoColor = new Color3(0.76, 0.58, 0.42);
  woodMat.roughness = 0.94;
  woodMat.metallic = 0; // sans `metallic`, Babylon prend 1 dès que `roughness` est donné : pierre et bois viraient au métal sombre
  woodMat.freeze();

  const darkWoodMat = new PBRMaterial('darkWoodMat', scene);
  darkWoodMat.albedoTexture = woodTex;
  darkWoodMat.albedoColor = new Color3(0.46, 0.34, 0.24);
  darkWoodMat.roughness = 0.94;
  darkWoodMat.freeze();

  const stoneMat = new PBRMaterial('stoneMat', scene);
  stoneMat.albedoTexture = stoneTex;
  stoneMat.albedoColor = new Color3(0.88, 0.90, 0.92);
  stoneMat.roughness = 0.95;
  stoneMat.metallic = 0; // idem
  stoneMat.freeze();

  const cobbleMat = new PBRMaterial('cobbleMat', scene);
  cobbleMat.albedoTexture = cobbleTex;
  cobbleMat.albedoColor = new Color3(0.98, 0.94, 0.88);
  cobbleMat.roughness = 0.9;
  cobbleMat.metallic = 0; // idem
  cobbleMat.freeze();

  const ironMat = new PBRMaterial('ironMat', scene);
  ironMat.albedoColor = new Color3(0.22, 0.24, 0.28);
  ironMat.metallic = 0.82;
  ironMat.roughness = 0.42;
  ironMat.freeze();

  const goldTrimMat = new PBRMaterial('goldTrimMat', scene);
  goldTrimMat.albedoColor = new Color3(0.88, 0.70, 0.28);
  goldTrimMat.metallic = 0.75;
  goldTrimMat.roughness = 0.36;
  goldTrimMat.freeze();

  const fabricGreenMat = new PBRMaterial('fabricGreenMat', scene);
  fabricGreenMat.albedoTexture = fabricTex;
  fabricGreenMat.albedoColor = new Color3(0.22, 0.58, 0.34);
  fabricGreenMat.roughness = 0.85;
  fabricGreenMat.freeze();

  const fabricBlueMat = new PBRMaterial('fabricBlueMat', scene);
  fabricBlueMat.albedoTexture = fabricTex;
  fabricBlueMat.albedoColor = new Color3(0.24, 0.44, 0.78);
  fabricBlueMat.roughness = 0.85;
  fabricBlueMat.freeze();

  const windowMat = new PBRMaterial('windowMat', scene);
  windowMat.albedoColor = new Color3(0.95, 0.82, 0.54);
  windowMat.emissiveColor = new Color3(0.22, 0.18, 0.1);
  windowMat.roughness = 0.4;

  const lanternCoreMat = new PBRMaterial('lanternCoreMat', scene);
  lanternCoreMat.albedoColor = new Color3(1, 0.85, 0.48);
  lanternCoreMat.emissiveColor = new Color3(1, 0.68, 0.24);
  lanternCoreMat.roughness = 0.3;
  lanternCoreMat.freeze();

  // Seaux pour fusion statique par matériau (réduit fortement les draw calls) : maisons, fenêtres (toutes en un
  // mesh, leur émissive suit la nuit), accessoires, lanternes et braseros.
  const buckets = new Map<PBRMaterial, Mesh[]>();
  const shadowBuckets = new Set<PBRMaterial>([wallMat, roofRedMat, roofSlateMat, darkWoodMat, stoneMat]);
  const pushPart = (mat: PBRMaterial, m: Mesh): void => {
    let list = buckets.get(mat);
    if (!list) { list = []; buckets.set(mat, list); }
    list.push(m);
  };

  // --- PLACE CENTRALE PAVÉE (UVs planaires uniformes, rayon 3.4 sans toucher le puits) ---
  const plaza = CreateDisc('plazaCobble', { radius: 3.4, tessellation: 16 }, scene);
  plaza.rotation.x = Math.PI / 2;
  plaza.position.set(0, 0.035, 0);
  plaza.bakeCurrentTransformIntoVertices();
  applyPlanarUV(plaza, 0.48);
  pushPart(cobbleMat, plaza);

  const plazaRim = CreateTorus('plazaRim', { diameter: 6.85, thickness: 0.24, tessellation: 24 }, scene);
  plazaRim.position.set(0, 0.04, 0);
  plazaRim.scaling.y = 0.4;
  pushPart(stoneMat, plazaRim);

  const centerEmblem = CreateDisc('plazaCompass', { radius: 1.05, tessellation: 8 }, scene);
  centerEmblem.rotation.x = Math.PI / 2;
  centerEmblem.position.set(0, 0.045, 0);
  centerEmblem.bakeCurrentTransformIntoVertices();
  applyPlanarUV(centerEmblem, 0.6);
  pushPart(stoneMat, centerEmblem);

  // 4 chemins pavés avec UVs planaires uniformes (aucun étirement)
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const roadLen = 12.2;
    const road = CreateGround('road', { width: dx !== 0 ? roadLen : 2.4, height: dz !== 0 ? roadLen : 2.4, subdivisions: 4 }, scene);
    road.position.set(dx * (3.2 + roadLen / 2), 0.025, dz * (3.2 + roadLen / 2));
    road.bakeCurrentTransformIntoVertices();
    applyPlanarUV(road, 0.48);
    pushPart(cobbleMat, road);

    // Pierres de bordure irrégulières le long du chemin
    for (let s = 0; s < 6; s++) {
      const dist = 4.2 + s * 2.05;
      for (const side of [-1, 1]) {
        const jx = (hash2(s, side + dx * 3, seed) - 0.5) * 0.18;
        const jz = (hash2(s + 9, side + dz * 3, seed) - 0.5) * 0.18;
        const cx = dx !== 0 ? dx * dist + jx : side * 1.32 + jx;
        const cz = dz !== 0 ? dz * dist + jz : side * 1.32 + jz;
        const curb = CreateIcoSphere('curb', { radius: 0.2 + hash2(s, side, seed) * 0.08, subdivisions: 1, flat: true }, scene);
        curb.position.set(cx, 0.045, cz);
        curb.scaling.set(1.2, 0.42, 0.9);
        curb.rotation.y = hash2(s, side + 5, seed) * Math.PI;
        pushPart(stoneMat, curb);
      }
    }
  }

  // --- 6 BÂTIMENTS UNIQUES DU VILLAGE ---
  // Murs de 3,2 à 3,6 m, porte de 2,1 m, fenêtres à volets sur les quatre murs ; gabarits : pignon, en L
  // (aile), atelier à appentis, pavillon ; étage en encorbellement sur deux maisons.
  const winSpots: Array<[number, number, number]> = []; // fenêtres de façade du rez-de-chaussée : halos de nuit
  const addHouse = (spec: {
    x: number; z: number; rot: number; w: number; h: number; d: number;
    roofMat: PBRMaterial; roofHeight: number; gable?: boolean;
    awningMat?: PBRMaterial; porch?: boolean; bannerMat?: PBRMaterial;
    jetty?: boolean; wing?: { side: 1 | -1; w: number; d: number }; leanTo?: boolean; signMat?: PBRMaterial;
  }): void => {
    const { x, z, rot, w, h, d, roofMat, roofHeight } = spec;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const place = (m: Mesh, lx: number, ly: number, lz: number, ry = 0, rx = 0, rz = 0): Mesh => {
      m.position.set(x + lx * cos + lz * sin, ly, z - lx * sin + lz * cos);
      m.rotation.set(rx, rot + ry, rz);
      return m;
    };
    // Point d'un mur d'orientation ry (0 = façade +Z) : décalage t le long du mur, n vers l'extérieur
    const onWall = (ry: number, cx: number, cz: number, t: number, n: number): [number, number] =>
      [cx + t * Math.cos(ry) + n * Math.sin(ry), cz - t * Math.sin(ry) + n * Math.cos(ry)];
    const j = spec.jetty ? 0.18 : 0; // débord de l'étage sur chaque face
    const h1 = spec.jetty ? h * 0.65 : h; // hauteur du rez-de-chaussée
    const wTop = w + 2 * j, dTop = d + 2 * j;
    const ground1 = 1.6; // centre des fenêtres du rez-de-chaussée
    const upperY = 0.35 + h * 0.8; // centre des fenêtres de l'étage

    // Soubassement en pierre taillée + marche devant la porte
    pushPart(stoneMat, place(CreateBox('plinth', { width: w + 0.26, height: 0.42, depth: d + 0.26 }, scene), 0, 0.21, 0));
    pushPart(stoneMat, place(CreateBox('step', { width: 1.45, height: 0.18, depth: 0.6 }, scene), 0, 0.09, d / 2 + 0.3));

    // Murs enduits : un niveau, ou rez-de-chaussée + étage débordant sur solives
    pushPart(wallMat, place(CreateBox('walls', { width: w, height: h1, depth: d }, scene), 0, 0.35 + h1 / 2, 0));
    if (spec.jetty) {
      pushPart(wallMat, place(CreateBox('upper', { width: wTop, height: h - h1, depth: dTop }, scene), 0, 0.35 + h1 + (h - h1) / 2, 0));
      for (let k = -2; k <= 2; k++) {
        for (const side of [-1, 1]) pushPart(darkWoodMat, place(CreateBox('joist', { width: 0.12, height: 0.12, depth: 0.42 }, scene), k * w * 0.22, 0.35 + h1 - 0.05, side * (d / 2 + 0.1)));
      }
    }

    // Colombages : poteaux d'angle et traverses de chaque niveau (hors des fenêtres et de la porte)
    const frame = (fw: number, fd: number, y0: number, fh: number, ratios: number[]): void => {
      for (const [bx, bz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
        pushPart(darkWoodMat, place(CreateBox('post', { width: 0.16, height: fh + 0.06, depth: 0.16 }, scene), bx * (fw / 2 - 0.1), y0 + fh / 2, bz * (fd / 2 - 0.05)));
      }
      for (const r of ratios) {
        const y = y0 + fh * r;
        pushPart(darkWoodMat, place(CreateBox('beamF', { width: fw + 0.12, height: 0.13, depth: 0.14 }, scene), 0, y, fd / 2));
        pushPart(darkWoodMat, place(CreateBox('beamB', { width: fw + 0.12, height: 0.13, depth: 0.14 }, scene), 0, y, -fd / 2));
        pushPart(darkWoodMat, place(CreateBox('beamL', { width: 0.14, height: 0.13, depth: fd + 0.12 }, scene), -fw / 2, y, 0));
        pushPart(darkWoodMat, place(CreateBox('beamR', { width: 0.14, height: 0.13, depth: fd + 0.12 }, scene), fw / 2, y, 0));
      }
    };
    if (spec.jetty) {
      frame(w, d, 0.35, h1, [0.25, 0.97]);
      frame(wTop, dTop, 0.35 + h1, h - h1, [0.97]);
    } else {
      frame(w, d, 0.35, h, [0.16, 0.65, 0.98]);
    }

    // Toit à pignon (pans, pignons enduits, faîtage) : ry tourne le faîtage, rw = sa longueur, rd = la portée
    const gableRoof = (cx: number, cz: number, rw: number, rd: number, baseY: number, rh: number, ry: number): void => {
      const roofW = rw + 0.65, half = (rd + 0.65) / 2;
      const slopeLen = Math.hypot(half, rh);
      const slopeAng = Math.atan2(rh, half);
      for (const side of [-1, 1]) {
        const [px, pz] = onWall(ry, cx, cz, 0, side * half * 0.5);
        pushPart(roofMat, place(CreateBox('roofSlope', { width: roofW, height: 0.14, depth: slopeLen + 0.18 }, scene), px, baseY + rh * 0.5, pz, ry, side * slopeAng, 0));
      }
      for (const sx of [-1, 1]) {
        const [px, pz] = onWall(ry, cx, cz, sx * (rw / 2 - 0.12), 0);
        pushPart(wallMat, place(createGableTriangle(scene, 0.24, rh + 0.04, rd), px, baseY, pz, ry));
      }
      pushPart(darkWoodMat, place(CreateBox('ridge', { width: roofW + 0.22, height: 0.18, depth: 0.18 }, scene), cx, baseY + rh + 0.02, cz, ry));
    };
    if (spec.gable) {
      gableRoof(0, 0, wTop, dTop, 0.35 + h, roofHeight, 0);
    } else {
      const roof = CreateCylinder('pyrRoof', { height: roofHeight, diameterBottom: Math.max(wTop, dTop) * 1.52, diameterTop: 0.18, tessellation: 4 }, scene);
      place(roof, 0, 0.35 + h + roofHeight / 2 - 0.08, 0, Math.PI / 4);
      pushPart(roofMat, roof);
      pushPart(ironMat, place(CreateCylinder('finial', { height: 0.45, diameterTop: 0.02, diameterBottom: 0.1, tessellation: 6 }, scene), 0, 0.35 + h + roofHeight + 0.12, 0));
    }

    // Cheminée en pierre avec chapeau
    pushPart(stoneMat, place(CreateBox('chimney', { width: 0.52, height: 1.2, depth: 0.52 }, scene), wTop * 0.28, 0.35 + h + 0.72, -dTop * 0.22));
    pushPart(stoneMat, place(CreateBox('chimneyCap', { width: 0.68, height: 0.12, depth: 0.68 }, scene), wTop * 0.28, 0.35 + h + 1.35, -dTop * 0.22));

    // Porte de 2,1 m en bois épais + cadre + pentures de fer
    pushPart(darkWoodMat, place(CreateBox('doorFrame', { width: 1.12, height: 2.2, depth: 0.18 }, scene), 0, 0.35 + 1.1, d / 2 + 0.02));
    pushPart(woodMat, place(CreateBox('door', { width: 0.92, height: 2.1, depth: 0.12 }, scene), 0, 0.35 + 1.05, d / 2 + 0.06));
    for (const by of [0.55, 1.55]) pushPart(ironMat, place(CreateBox('doorBand', { width: 0.74, height: 0.07, depth: 0.15 }, scene), 0, 0.35 + by, d / 2 + 0.07));

    // Fenêtres encadrées à volets, sur les quatre murs (le verre suit la nuit)
    const addWindow = (ry: number, cx: number, cz: number, y: number): void => {
      let [lx, lz] = onWall(ry, cx, cz, 0, 0.04);
      pushPart(darkWoodMat, place(CreateBox('winFrame', { width: 0.68, height: 0.68, depth: 0.12 }, scene), lx, y, lz, ry));
      for (const sh of [-0.38, 0.38]) {
        [lx, lz] = onWall(ry, cx, cz, sh, 0.06);
        pushPart(woodMat, place(CreateBox('shutter', { width: 0.16, height: 0.62, depth: 0.09 }, scene), lx, y, lz, ry));
      }
      [lx, lz] = onWall(ry, cx, cz, 0, 0.05);
      pushPart(windowMat, place(CreateBox('window', { width: 0.5, height: 0.5, depth: 0.14 }, scene), lx, y, lz, ry));
    };
    for (const sx of [-1, 1]) {
      addWindow(0, sx * w * 0.3, d / 2, ground1);
      addWindow(Math.PI, sx * w * 0.3, -d / 2, ground1);
      const [hx, hz] = onWall(0, sx * w * 0.3, d / 2, 0, 0.3);
      winSpots.push([x + hx * cos + hz * sin, ground1 + 0.1, z - hx * sin + hz * cos]);
    }
    addWindow(0, 0, dTop / 2, upperY);
    addWindow(Math.PI, 0, -dTop / 2, upperY);
    addWindow(-Math.PI / 2, -w / 2, 0, ground1);
    addWindow(Math.PI / 2, w / 2, 0, ground1);

    // Aile en L : corps perpendiculaire accolé à l'arrière, faîtage tourné de 90°
    if (spec.wing) {
      const { side, w: ww, d: wd } = spec.wing;
      const hw = h * 0.86;
      const cx = side * (w / 2 - ww / 2), cz = -d / 2 - wd / 2 + 0.05;
      pushPart(stoneMat, place(CreateBox('wingPlinth', { width: ww + 0.26, height: 0.42, depth: wd + 0.2 }, scene), cx, 0.21, cz));
      pushPart(wallMat, place(CreateBox('wing', { width: ww, height: hw, depth: wd }, scene), cx, 0.35 + hw / 2, cz));
      for (const [bx, bz] of [[-1, -1], [1, -1]] as const) {
        pushPart(darkWoodMat, place(CreateBox('wingPost', { width: 0.16, height: hw, depth: 0.16 }, scene), cx + bx * (ww / 2 - 0.1), 0.35 + hw / 2, cz + bz * (wd / 2 - 0.05)));
      }
      gableRoof(cx, cz, wd, ww, 0.35 + hw, roofHeight * 0.85, Math.PI / 2);
      addWindow(side > 0 ? Math.PI / 2 : -Math.PI / 2, cx + side * ww / 2, cz, ground1);
      addWindow(Math.PI, cx, cz - wd / 2, ground1);
    }

    // Atelier : appentis sur le mur arrière, un pan de toit sur deux poteaux
    if (spec.leanTo) {
      const depth = 1.9, yHigh = 0.35 + h * 0.62, yLow = 2.35;
      const ang = Math.atan2(yHigh - yLow, depth);
      pushPart(roofMat, place(CreateBox('leanTo', { width: w * 0.92, height: 0.12, depth: Math.hypot(depth, yHigh - yLow) + 0.2 }, scene), 0, (yHigh + yLow) / 2, -d / 2 - depth / 2, 0, -ang, 0));
      for (const px of [-w * 0.42, w * 0.42]) pushPart(darkWoodMat, place(CreateBox('leanPost', { width: 0.14, height: yLow, depth: 0.14 }, scene), px, yLow / 2, -d / 2 - depth + 0.1));
    }

    // Auvent marchand ou porche (au-dessus de la porte de 2,1 m)
    if (spec.awningMat) {
      const awn = CreateBox('awning', { width: w * 0.88, height: 0.08, depth: 1.15 }, scene);
      place(awn, 0, 0.35 + 2.5, d / 2 + 0.55, 0, 0.24);
      pushPart(spec.awningMat, awn);
      for (const px of [-w * 0.4, w * 0.4]) {
        pushPart(woodMat, place(CreateCylinder('awnPost', { height: 2.4, diameter: 0.11, tessellation: 6 }, scene), px, 1.2, d / 2 + 1.05));
      }
    }
    if (spec.porch) {
      pushPart(darkWoodMat, place(CreateBox('porchRoof', { width: 1.9, height: 0.14, depth: 1.0 }, scene), 0, 0.35 + 2.55, d / 2 + 0.45, 0, 0.22));
      for (const px of [-0.82, 0.82]) {
        pushPart(darkWoodMat, place(CreateBox('porchPost', { width: 0.14, height: 2.5, depth: 0.14 }, scene), px, 1.25, d / 2 + 0.88));
      }
    }
    if (spec.bannerMat) {
      pushPart(darkWoodMat, place(CreateCylinder('banPole', { height: 1.2, diameter: 0.08, tessellation: 6 }, scene), 0, 0.35 + h + 0.2, dTop / 2 + 0.45, 0, Math.PI / 2));
      pushPart(spec.bannerMat, place(CreateBox('banCloth', { width: 0.65, height: 1.1, depth: 0.04 }, scene), 0, 0.35 + h - 0.35, dTop / 2 + 0.95));
    }
    // Enseigne pendue à une potence, perpendiculaire à la façade
    if (spec.signMat) {
      pushPart(darkWoodMat, place(CreateBox('signArm', { width: 0.9, height: 0.08, depth: 0.08 }, scene), w / 2 + 0.3, 2.85, d / 2 + 0.12));
      pushPart(spec.signMat, place(CreateBox('signBoard', { width: 0.6, height: 0.44, depth: 0.05 }, scene), w / 2 + 0.5, 2.5, d / 2 + 0.12, Math.PI / 2));
    }
  };

  // 1. Manoir du Bourgmestre (Nord-Est) : pas plus profond, Edda se tient derrière lui en (5.5, -6)
  addHouse({ x: 6.4, z: -8.6, rot: 2.65, w: 4.1, h: 3.6, d: 3.5, roofMat: roofSlateMat, roofHeight: 1.9, gable: true, porch: true, bannerMat: fabricBlueMat });
  // 2. Forge de Bruni (Nord-Ouest) : atelier à appentis sur l'âtre et l'enclume
  addHouse({ x: -9.2, z: -7.8, rot: -2.4, w: 3.6, h: 3.3, d: 3.4, roofMat: roofRedMat, roofHeight: 1.65, awningMat: roofSlateMat, leanTo: true, signMat: ironMat });
  // 3. Échoppe de Mira (Sud-Ouest) : étage en encorbellement
  addHouse({ x: -9.2, z: 7.6, rot: -0.65, w: 3.5, h: 3.4, d: 3.2, roofMat: roofRedMat, roofHeight: 1.7, gable: true, awningMat: fabricGreenMat, jetty: true, signMat: fabricGreenMat });
  // 4. Pavillon de Rowan (Sud-Est) : étage en encorbellement
  addHouse({ x: 8.8, z: 7.8, rot: 0.65, w: 3.5, h: 3.4, d: 3.2, roofMat: roofSlateMat, roofHeight: 1.7, porch: true, jetty: true });
  // 5. Chaumière Sud, en L
  addHouse({ x: -4.8, z: 10.4, rot: -0.15, w: 3.2, h: 3.2, d: 3.0, roofMat: roofRedMat, roofHeight: 1.55, gable: true, wing: { side: -1, w: 1.9, d: 1.8 } });
  // 6. Poste Est
  addHouse({ x: 10.4, z: -3.8, rot: -1.45, w: 3.2, h: 3.3, d: 3.0, roofMat: roofSlateMat, roofHeight: 1.6, gable: true });

  // --- ACCESSOIRES THÉMATIQUES DES QUARTIERS (Forge, Échoppe, Chasse, Puits) ---
  // Puits en pierre avec toit en tuiles, seau suspendu et eau bleue
  const wellX = -2.8, wellZ = -2.6;
  pushPart(stoneMat, (() => { const m = CreateCylinder('wellWall', { height: 0.95, diameter: 1.75, tessellation: 14 }, scene); m.position.set(wellX, 0.47, wellZ); return m; })());
  pushPart(stoneMat, (() => { const m = CreateTorus('wellRim', { diameter: 1.76, thickness: 0.22, tessellation: 14 }, scene); m.position.set(wellX, 0.96, wellZ); m.scaling.y = 0.55; return m; })());
  for (const sx of [-0.76, 0.76]) {
    pushPart(darkWoodMat, (() => { const m = CreateBox('wellPost', { width: 0.14, height: 1.6, depth: 0.14 }, scene); m.position.set(wellX + sx, 1.5, wellZ); return m; })());
  }
  pushPart(darkWoodMat, (() => { const m = CreateCylinder('wellAxle', { height: 1.6, diameter: 0.12, tessellation: 8 }, scene); m.rotation.z = Math.PI / 2; m.position.set(wellX, 1.85, wellZ); return m; })());
  pushPart(roofRedMat, (() => { const m = CreateCylinder('wellRoof', { height: 0.72, diameterBottom: 2.35, diameterTop: 0.1, tessellation: 4 }, scene); m.position.set(wellX, 2.55, wellZ); m.rotation.y = Math.PI / 4; return m; })());
  const wellWater = CreateDisc('wellWater', { radius: 0.68, tessellation: 14 }, scene);
  wellWater.rotation.x = Math.PI / 2;
  wellWater.position.set(wellX, 0.85, wellZ);
  wellWater.material = waterDiscMat(scene);
  wellWater.freezeWorldMatrix();
  meshes.push(wellWater);

  // Enclume & âtre de Bruni (près de (-5, -6))
  const anvilX = -6.3, anvilZ = -6.5;
  pushPart(woodMat, (() => { const m = CreateCylinder('anvilBlock', { height: 0.55, diameter: 0.58, tessellation: 8 }, scene); m.position.set(anvilX, 0.27, anvilZ); return m; })());
  pushPart(ironMat, (() => { const m = CreateBox('anvilBase', { width: 0.45, height: 0.22, depth: 0.3 }, scene); m.position.set(anvilX, 0.65, anvilZ); return m; })());
  pushPart(ironMat, (() => { const m = CreateBox('anvilTop', { width: 0.72, height: 0.16, depth: 0.28 }, scene); m.position.set(anvilX, 0.82, anvilZ); return m; })());
  pushPart(stoneMat, (() => { const m = CreateBox('forgeHearth', { width: 1.15, height: 0.9, depth: 0.95 }, scene); m.position.set(anvilX - 1.1, 0.45, anvilZ - 0.6); return m; })());
  const emberMat = new PBRMaterial('forgeEmberMat', scene);
  emberMat.albedoColor = new Color3(1, 0.42, 0.1);
  emberMat.emissiveColor = new Color3(1, 0.35, 0.06);
  emberMat.roughness = 0.7;
  emberMat.freeze();
  const embers = CreateBox('forgeEmbers', { width: 0.68, height: 0.16, depth: 0.55 }, scene);
  embers.position.set(anvilX - 1.1, 0.92, anvilZ - 0.6);
  embers.material = emberMat;
  embers.freezeWorldMatrix();
  meshes.push(embers);

  // Étal & caisses de Mira (près de (-1.8, 4.2), sur le bord de la place)
  const stallX = -3.4, stallZ = 5.0;
  pushPart(woodMat, (() => { const m = CreateBox('stallCounter', { width: 1.65, height: 0.85, depth: 0.7 }, scene); m.position.set(stallX, 0.42, stallZ); m.rotation.y = -0.65; return m; })());
  pushPart(woodMat, (() => { const m = CreateBox('crate1', { width: 0.58, height: 0.58, depth: 0.58 }, scene); m.position.set(stallX + 1.15, 0.29, stallZ + 0.55); m.rotation.y = 0.3; return m; })());
  pushPart(darkWoodMat, (() => { const m = CreateCylinder('barrel1', { height: 0.78, diameter: 0.54, tessellation: 10 }, scene); m.position.set(stallX - 1.05, 0.39, stallZ - 0.65); return m; })());
  // Fioles colorées sur le comptoir de Mira
  const vialCols = [new Color3(0.95, 0.25, 0.32), new Color3(0.24, 0.68, 0.98), new Color3(0.32, 0.9, 0.48)];
  vialCols.forEach((vc, vi) => {
    const vm = new PBRMaterial(`vialMat${vi}`, scene);
    vm.albedoColor = vc; vm.emissiveColor = vc.scale(0.35); vm.roughness = 0.25; vm.freeze();
    const vial = CreateCylinder(`vial${vi}`, { height: 0.24, diameterTop: 0.08, diameterBottom: 0.14, tessellation: 7 }, scene);
    vial.position.set(stallX + (vi - 1) * 0.32, 0.97, stallZ - (vi - 1) * 0.22);
    vial.material = vm;
    vial.freezeWorldMatrix();
    meshes.push(vial);
  });

  // Cible d'archerie de Rowan (près de (6, 4.5))
  const tgtX = 7.6, tgtZ = 5.6;
  pushPart(darkWoodMat, (() => { const m = CreateCylinder('targetLegL', { height: 1.45, diameter: 0.09, tessellation: 6 }, scene); m.position.set(tgtX - 0.32, 0.68, tgtZ); m.rotation.z = -0.22; return m; })());
  pushPart(darkWoodMat, (() => { const m = CreateCylinder('targetLegR', { height: 1.45, diameter: 0.09, tessellation: 6 }, scene); m.position.set(tgtX + 0.32, 0.68, tgtZ); m.rotation.z = 0.22; return m; })());
  pushPart(wallMat, (() => { const m = CreateCylinder('targetFace', { height: 0.14, diameter: 0.92, tessellation: 14 }, scene); m.position.set(tgtX, 1.05, tgtZ); m.rotation.x = Math.PI / 2; m.rotation.y = 0.65; return m; })());
  pushPart(roofRedMat, (() => { const m = CreateCylinder('targetRing', { height: 0.16, diameter: 0.5, tessellation: 12 }, scene); m.position.set(tgtX, 1.05, tgtZ); m.rotation.x = Math.PI / 2; m.rotation.y = 0.65; return m; })());

  // --- PALISSADE EN BOIS + PORTAILS DE PIERRE AUX 4 ENTRÉES ---
  const FENCE_SEGMENTS = 24;
  const fenceR = 14.6;
  for (let i = 0; i < FENCE_SEGMENTS; i++) {
    const a = (i / FENCE_SEGMENTS) * Math.PI * 2;
    const x = Math.cos(a) * fenceR, z = Math.sin(a) * fenceR;
    // Laisser les 4 avenues ouvertes (piliers de pierre au bord des entrées)
    const onRoad = Math.min(Math.abs(x), Math.abs(z)) < 1.85;
    if (onRoad) continue;
    const post = CreateCylinder(`fencePost${i}`, { height: 1.15, diameterTop: 0.16, diameterBottom: 0.22, tessellation: 6 }, scene);
    post.position.set(x, 0.56, z);
    pushPart(darkWoodMat, post);

    const nextA = ((i + 1) / FENCE_SEGMENTS) * Math.PI * 2;
    const nx = Math.cos(nextA) * fenceR, nz = Math.sin(nextA) * fenceR;
    if (Math.min(Math.abs(nx), Math.abs(nz)) < 1.85) continue;
    const midA = (a + nextA) / 2;
    const span = Math.hypot(nx - x, nz - z);
    for (const ry of [0.45, 0.86]) {
      const rail = CreateBox(`fenceRail${i}_${ry}`, { width: span + 0.08, height: 0.1, depth: 0.08 }, scene);
      rail.position.set((x + nx) / 2, ry, (z + nz) / 2);
      rail.rotation.y = -midA + Math.PI / 2;
      pushPart(woodMat, rail);
    }
  }
  // Piliers de pierre à chaque porte cardinale
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    for (const side of [-1.75, 1.75]) {
      const px = dx !== 0 ? dx * fenceR : side;
      const pz = dz !== 0 ? dz * fenceR : side;
      pushPart(stoneMat, (() => { const m = CreateBox('gatePillar', { width: 0.65, height: 1.85, depth: 0.65 }, scene); m.position.set(px, 0.92, pz); return m; })());
      pushPart(stoneMat, (() => { const m = CreateBox('gateCap', { width: 0.82, height: 0.18, depth: 0.82 }, scene); m.position.set(px, 1.9, pz); return m; })());
    }
  }

  // --- LANTERNES EN FER FORGÉ + BRASEROS (géométrie fusionnée dans les seaux ; seules les flammes bougent) ---
  const flameMat = new StandardMaterial('flameMat', scene);
  flameMat.emissiveColor = new Color3(1, 0.62, 0.16);
  flameMat.diffuseColor = Color3.Black();
  flameMat.disableLighting = true;
  flameMat.freeze();

  const flames: Mesh[] = [];
  const lightSpots: Array<[number, number, number, number]> = [];
  const lampPositions: Array<[number, number, number]> = [[4.3, 4.3, -Math.PI * 0.75], [-4.3, 4.3, Math.PI * 0.75], [4.3, -4.3, -Math.PI * 0.25]];
  const lampCores: Array<[number, number]> = [];
  lampPositions.forEach(([lx, lz, yaw], i) => {
    const dx = Math.sin(yaw) * 0.45, dz = Math.cos(yaw) * 0.45;
    const pole = CreateCylinder(`lampPole${i}`, { height: 2.45, diameterTop: 0.1, diameterBottom: 0.16, tessellation: 6 }, scene);
    pole.position.set(lx, 1.22, lz);
    const plinth = CreateBox(`lampBase${i}`, { width: 0.36, height: 0.28, depth: 0.36 }, scene);
    plinth.position.set(lx, 0.14, lz);
    const arm = CreateBox(`lampArm${i}`, { width: 0.08, height: 0.08, depth: 0.52 }, scene);
    arm.position.set(lx + dx * 0.5, 2.38, lz + dz * 0.5); arm.rotation.y = yaw;
    const cageCap = CreateCylinder(`lampCap${i}`, { height: 0.18, diameterTop: 0.04, diameterBottom: 0.36, tessellation: 4 }, scene);
    cageCap.position.set(lx + dx, 2.25, lz + dz);
    const core = CreateCylinder(`lampGlass${i}`, { height: 0.28, diameterTop: 0.22, diameterBottom: 0.16, tessellation: 6 }, scene);
    core.position.set(lx + dx, 2.04, lz + dz);
    pushPart(ironMat, pole); pushPart(stoneMat, plinth); pushPart(ironMat, arm); pushPart(ironMat, cageCap); pushPart(lanternCoreMat, core);
    lampCores.push([lx + dx, lz + dz]);
    lightSpots.push([lx + dx, 0, lz + dz, 3.2]);
  });

  // Braseros de pierre aux portes Nord & Sud
  const torchPositions: Array<[number, number]> = [[2.2, 14.2], [-2.2, -14.2]];
  torchPositions.forEach(([bx, bz], i) => {
    const bowl = CreateCylinder(`brazier${i}`, { height: 0.75, diameterTop: 0.56, diameterBottom: 0.32, tessellation: 8 }, scene);
    bowl.position.set(bx, 0.38, bz);
    pushPart(ironMat, bowl);
    const flame = CreateCylinder(`brazierFlame${i}`, { height: 0.42, diameterTop: 0.02, diameterBottom: 0.28, tessellation: 5 }, scene);
    flame.position.set(bx, 0.92, bz); flame.material = flameMat; flame.isPickable = false;
    meshes.push(flame);
    flames.push(flame);
    lightSpots.push([bx, 0, bz, 2.8]);
  });
  lightSpots.push([anvilX - 1.1, 0, anvilZ - 0.6, 2.6]);

  // --- ACCESSOIRES DE VIE (charrette, tonneaux, caisses, bûches, bancs, foin, abreuvoir, panneau) :
  // couleurs par sommet sur le matériau peint partagé, un seul mesh fusionné.
  const k = partKit(scene, 'villageProp');
  const propRoot = new TransformNode('villagePropRoot', scene);
  const P = {
    wood: tone('#8a6040', 'leather'), dark: tone('#4e3424', 'leather'), iron: tone('#55595f', 'metal'),
    hay: tone('#d8b860'), hayDark: tone('#b8963e'), water: tone('#3d6f8e', 'metal'), paper: tone('#ece2c6'),
  };
  const prop = (x: number, z: number, rot: number): TransformNode => k.node(propRoot, x, 0, z, 0, rot, 0);
  const barrel = (n: TransformNode, x: number, z: number): void => {
    k.at(k.cyl(0.78, 0.46, 0.46, 10), n, x, 0.39, z, P.dark);
    k.at(k.cyl(0.84, 0.54, 0.54, 10), n, x, 0.39, z, P.wood).scaling.y = 0.72;
    for (const y of [0.12, 0.66]) k.at(k.cyl(0.05, 0.55, 0.55, 10), n, x, y, z, P.iron);
  };
  const crate = (n: TransformNode, x: number, y: number, z: number, s: number): void => {
    k.at(k.box(s, s, s), n, x, y + s / 2, z, P.wood);
    k.at(k.box(s + 0.03, 0.08, s + 0.03), n, x, y + s * 0.5, z, P.dark);
  };
  // Charrette
  const cart = prop(11.4, -7.6, 0.5);
  k.at(k.box(1.1, 0.12, 1.8), cart, 0, 0.62, 0, P.wood);
  for (const sx of [-0.55, 0.55]) {
    k.at(k.box(0.06, 0.34, 1.8), cart, sx, 0.84, 0, P.dark);
    k.at(k.cyl(0.1, 0.84, 0.84, 12), cart, sx + Math.sign(sx) * 0.08, 0.42, -0.2, P.dark, 0, 0, Math.PI / 2);
    k.at(k.cyl(1.4, 0.05, 0.06, 5), cart, sx * 0.6, 0.5, 1.5, P.wood, 1.35, 0, 0);
  }
  k.at(k.cyl(0.6, 0.22, 0.24, 8), cart, 0.1, 0.92, -0.35, P.hay, 0, 0, Math.PI / 2);
  // Tonneaux de l'échoppe et caisses de la forge
  const shop = prop(0, 0, 0);
  barrel(shop, -9.1, 4.1);
  barrel(shop, -8.6, 3.35);
  crate(shop, -10.8, 0, -4.6, 0.62);
  crate(shop, -11.4, 0, -5.3, 0.55);
  crate(shop, -10.85, 0.62, -4.62, 0.46);
  // Tas de bûches près de la porte Ouest
  const pile = prop(-12, -3, 0.1);
  for (const [y, z] of [[0.13, -0.25], [0.13, 0], [0.13, 0.25], [0.35, -0.13], [0.35, 0.13], [0.56, 0]] as const) {
    k.at(k.cyl(1.5, 0.24, 0.24, 7), pile, 0, y, z, P.wood, 0, 0, Math.PI / 2);
  }
  // Bancs tournés vers la place
  for (const [x, z] of [[3.4, 3.0], [3.2, -3.1]] as const) {
    const bench = prop(x, z, Math.atan2(-x, -z) + Math.PI / 2);
    k.at(k.box(1.4, 0.08, 0.4), bench, 0, 0.45, 0, P.wood);
    for (const sx of [-0.55, 0.55]) k.at(k.box(0.08, 0.42, 0.34), bench, sx, 0.21, 0, P.dark);
  }
  // Bottes de foin près du pavillon de chasse
  for (const [x, z, r] of [[11.8, 4.5, 0.3], [12.5, 5.6, 1.4]] as const) {
    const bale = prop(x, z, r);
    k.at(k.box(1.0, 0.5, 0.6), bale, 0, 0.25, 0, P.hay);
    for (const sx of [-0.25, 0.25]) k.at(k.box(0.04, 0.52, 0.62), bale, sx, 0.25, 0, P.hayDark);
  }
  // Abreuvoir près de la porte Nord, panneau d'annonces de la crieuse
  const trough = prop(-3.3, -11.8, 0.2);
  k.at(k.box(1.6, 0.5, 0.6), trough, 0, 0.25, 0, P.dark);
  k.at(k.box(1.44, 0.04, 0.44), trough, 0, 0.47, 0, P.water);
  const board = prop(3.6, -6.4, -0.5);
  for (const sx of [-0.6, 0.6]) k.at(k.box(0.1, 1.9, 0.1), board, sx, 0.95, 0, P.dark);
  k.at(k.box(1.3, 0.85, 0.06), board, 0, 1.35, 0, P.wood);
  for (const [x, y] of [[-0.3, 1.45], [0.25, 1.3], [-0.05, 1.12]] as const) k.at(k.box(0.34, 0.26, 0.02), board, x, y, 0.04, P.paper);
  const props = mergePainted('villageProps', propRoot.getChildMeshes(false) as Mesh[], null, paintMaterials(scene).lit)!.mesh;
  propRoot.dispose();
  props.receiveShadows = true;
  props.freezeWorldMatrix();
  if (shadows) shadows.addShadowCaster(props);
  meshes.push(props);

  // Fusion statique de toutes les pièces du village par matériau !
  for (const [mat, list] of buckets) {
    if (list.length === 0) continue;
    const merged = Mesh.MergeMeshes(list, true, true, undefined, false, false);
    if (!merged) continue;
    merged.name = `village_${mat.name}`;
    merged.material = mat;
    merged.isPickable = false;
    merged.receiveShadows = true;
    merged.freezeWorldMatrix();
    if (shadows && shadowBuckets.has(mat)) shadows.addShadowCaster(merged);
    meshes.push(merged);
  }

  // --- HALOS EXCLUSIFS DE NUIT ---
  const haloTex = radialTexture(scene, 'haloTex', [255, 208, 130], [255, 138, 42, 0]);
  const haloMat = emissivePlaneMaterial(scene, 'haloMat', haloTex);
  const glintTex = radialTexture(scene, 'glintTex', [255, 244, 210], [255, 165, 70, 0]);
  const glintMat = emissivePlaneMaterial(scene, 'glintMat', glintTex);
  const windowGlowMat = emissivePlaneMaterial(scene, 'windowGlowMat', radialTexture(scene, 'windowGlowTex', [255, 198, 118], [255, 128, 36, 0]));
  const halos: Mesh[] = [];

  const addHalo = (x: number, y: number, z: number, size: number, glint = 0, mat: StandardMaterial = haloMat): void => {
    const halo = CreatePlane(`halo${halos.length}`, { size }, scene);
    halo.position.set(x, y, z);
    halo.billboardMode = Mesh.BILLBOARDMODE_ALL;
    halo.material = mat;
    halo.isPickable = false;
    halo.applyFog = false;
    halo.visibility = 0;
    halo.setEnabled(false);
    meshes.push(halo);
    halos.push(halo);
    if (glint > 0) {
      const core = CreatePlane(`glint${halos.length}`, { size: size * glint }, scene);
      core.position.set(x, y, z);
      core.billboardMode = Mesh.BILLBOARDMODE_ALL;
      core.material = glintMat;
      core.isPickable = false;
      core.applyFog = false;
      core.visibility = 0;
      core.setEnabled(false);
      meshes.push(core);
      halos.push(core);
    }
  };

  // Halos devant les fenêtres de façade des quatre premières maisons (discrets le jour -> allumés la nuit)
  for (const [hx, hy, hz] of winSpots.slice(0, 8)) addHalo(hx, hy, hz, 1.55, 0.35, windowGlowMat);

  lampCores.forEach(([cx, cz], i) => {
    if (i < 2) {
      const light = new PointLight(`lampLight${i}`, new Vector3(cx, 2.2, cz), scene);
      light.diffuse = new Color3(1, 0.72, 0.38);
      light.intensity = 0.45;
      light.range = 14;
      lights.push(light);
    }
    addHalo(cx, 2.04, cz, 2.1, 0.35);
  });
  torchPositions.forEach(([bx, bz]) => addHalo(bx, 1.0, bz, 2.4, 0.4));

  // Lueur de la forge de Bruni la nuit
  addHalo(anvilX - 1.1, 1.15, anvilZ - 0.6, 2.2, 0.35);

  updaters.push((_dt, now) => {
    for (let i = 0; i < lights.length; i++) {
      const flicker = reducedMotion ? 1 : 0.92 + Math.sin(now / 190 + i) * 0.1;
      lights[i].intensity = (0.28 + nightRef.v * 1.25) * flicker;
    }
  });
  if (!reducedMotion) {
    updaters.push((_dt, now) => {
      flames.forEach((f, i) => {
        const s = 0.92 + Math.sin(now / 115 + i) * 0.12 + Math.sin(now / 43 + i * 2) * 0.06;
        f.scaling.set(s, s * 1.2, s);
        f.rotation.y = now / 300 + i;
      });
    });
  }

  void radius;
  return { meshes, lights, updaters, halos, windowMat, lightSpots };
}

function waterDiscMat(scene: Scene): StandardMaterial {
  const m = new StandardMaterial('wellWaterMat', scene);
  m.diffuseColor = new Color3(0.14, 0.38, 0.56);
  m.emissiveColor = new Color3(0.06, 0.18, 0.28);
  m.specularColor = new Color3(0.35, 0.45, 0.5);
  m.freeze();
  return m;
}
