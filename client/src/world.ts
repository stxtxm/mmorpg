// Monde 3D stylisé heroic-fantasy (procédural, AUCUN asset externe).
// Terrain heightmap avec clairière du village plane, place pavée, chemins bordés de pierres,
// 6 bâtiments à colombages distincts (manoir, forge, échoppe, pavillon de chasse, chaumières)
// fusionnés par matériau pour la perf, lanternes en fer forgé, végétation variée instanciée,
// eau animée, ciel dégradé + étoiles + astres + nuages + montagnes.

import type { Scene } from '@babylonjs/core/scene';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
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
 * Hauteur du terrain : parfaitement plane au cœur du village (r <= 14.5) pour poser
 * place pavée, maisons et PNJ sans décalage, puis collines douces vers l'extérieur.
 */
export function terrainHeight(x: number, z: number, seed: number, radius: number): number {
  const dist = Math.hypot(x, z);
  const villageBlend = smoothstep(14.5, 28, dist);
  if (villageBlend <= 0.0001) return 0;
  const hills = (fbm(x * 0.022 + 100, z * 0.022 + 100, seed) - 0.46) * 8.4;
  const ridges = (fbm(x * 0.055 + 40, z * 0.055 + 40, seed + 7, 3) - 0.48) * 2.1;
  // Atténuation douce sur les 4 axes des chemins près du village
  const roadDist = Math.min(Math.abs(x), Math.abs(z));
  const roadFlat = dist < radius * 0.78 ? smoothstep(1.6, 5.2, roadDist) : 1;
  const h = (hills + ridges) * villageBlend * (0.28 + 0.72 * roadFlat);
  return Math.max(0, h);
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
  const waterLevel = -0.35;

  // --- TERRAIN procédural (palette lush Warcraft / Zelda) ---
  const ground = CreateGround('terrain', { width: radius * 2.5, height: radius * 2.5, subdivisions: q.subdivisions }, scene);
  const pos = ground.getVerticesData(VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  const grassSun = new Color3(0.38, 0.64, 0.25);
  const grassRich = new Color3(0.24, 0.48, 0.20);
  const mossDeep = new Color3(0.18, 0.37, 0.16);
  const cloverWarm = new Color3(0.46, 0.63, 0.24);
  const dirtWarm = new Color3(0.46, 0.37, 0.25);
  const sand = new Color3(0.68, 0.58, 0.39);
  const rock = new Color3(0.42, 0.43, 0.46);
  const snow = new Color3(0.92, 0.94, 0.97);

  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], z = pos[i + 2];
    const h = terrainHeight(x, z, seed, radius);
    pos[i + 1] = h;
    const dist = Math.hypot(x, z);
    const d = dist / radius;

    let tmp = Color3.Lerp(grassRich, grassSun, 0.35 + 0.55 * smoothstep(0.1, 2.4, h));
    const macro = fbm(x * 0.05 + 17, z * 0.05 + 17, seed + 2, 3);
    tmp = Color3.Lerp(tmp, cloverWarm, smoothstep(0.55, 0.85, macro) * 0.55);
    tmp = Color3.Lerp(tmp, mossDeep, smoothstep(0.45, 0.15, macro) * 0.42);

    // Halo de terre battue douce autour de la place centrale et le long des chemins
    const roadDist = Math.min(Math.abs(x), Math.abs(z));
    if (dist < radius * 0.78 && roadDist < 2.2) {
      tmp = Color3.Lerp(tmp, dirtWarm, (1 - smoothstep(1.0, 2.2, roadDist)) * 0.68);
    }
    if (dist < 13.5) {
      tmp = Color3.Lerp(tmp, grassSun, 0.3);
    }

    tmp = Color3.Lerp(tmp, rock, smoothstep(2.9, 4.6, h));
    tmp = Color3.Lerp(tmp, snow, smoothstep(5.0, 6.4, h));
    if (d > 0.55) tmp = Color3.Lerp(tmp, sand, (1 - smoothstep(0.05, 0.55, h)) * 0.82);

    const v = (hash2(Math.floor(x * 1.5), Math.floor(z * 1.5), seed) - 0.5) * 0.04;
    colors.push(clamp01(tmp.r + v), clamp01(tmp.g + v), clamp01(tmp.b + v), 1);
  }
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

  // Montagnes sculptées à l'horizon avec sommets enneigés (vertex colors)
  const mountainMat = new StandardMaterial('mountainMat', scene);
  mountainMat.diffuseColor = Color3.White();
  mountainMat.emissiveColor = new Color3(0.2, 0.25, 0.35);
  mountainMat.specularColor = Color3.Black();
  mountainMat.freeze();
  const mountainSrc = buildMountainTemplate(scene, seed);
  mountainSrc.material = mountainMat;
  mountainSrc.isVisible = false;
  rootMeshes.push(mountainSrc);

  for (let i = 0; i < q.mountains; i++) {
    const a = (i / q.mountains) * Math.PI * 2 + hash2(i, 9, seed) * 0.24;
    const d = radius * (2.05 + hash2(i, 10, seed) * 0.95);
    const h = radius * (0.55 + hash2(i, 11, seed) * 0.72);
    const m = mountainSrc.createInstance(`mountain${i}`);
    m.position.set(Math.cos(a) * d, -2, Math.sin(a) * d);
    m.scaling.set(h * (1.2 + hash2(i, 14, seed) * 0.5), h, h * (1.1 + hash2(i, 15, seed) * 0.4));
    m.rotation.y = hash2(i, 12, seed) * Math.PI * 2;
    m.isPickable = false;
    m.freezeWorldMatrix();
    rootMeshes.push(m);
  }

  // --- CHEMINS organiques + PLACE PAVÉE ---
  const village = buildVillage(scene, shadows, radius, seed, reducedMotion, nightRef);
  rootMeshes.push(...village.meshes);
  animated.push(...village.updaters);

  // --- VÉGÉTATION variée instanciée + vent ---
  rootMeshes.push(...scatterTrees(scene, radius, seed, q.trees, shadows, wind));
  rootMeshes.push(...scatterRocks(scene, radius, seed, q.rocks, shadows));
  rootMeshes.push(...scatterGrass(scene, radius, seed, q.grass, wind));
  rootMeshes.push(...scatterFlowers(scene, radius, seed, q.flowers));

  // --- HALOS lumineux (uniquement à l'aube/crépuscule/nuit pour garder le jour net !) ---
  let haloBoost = 0;
  const applyHalos = (): void => {
    const nightWeight = smoothstep(0.18, 0.72, nightRef.v);
    for (const h of village.halos) {
      const v = clamp01(nightWeight * 0.82 * haloBoost);
      h.setEnabled(v > 0.02);
      h.visibility = v;
    }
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

  const dispose = (): void => {
    for (const m of rootMeshes) m.dispose(false, true);
    village.lights.forEach((l) => l.dispose());
  };

  return {
    rootMeshes,
    radius,
    waterLevel,
    update(dt: number, nowMs: number) { for (const fn of animated) fn(dt, nowMs); },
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
function scatterTrees(
  scene: Scene,
  radius: number,
  seed: number,
  count: number,
  shadows: ShadowGenerator | undefined,
  wind: WindTarget[],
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

  // Pin étagé sculpté (4 niveaux en étoile irrégulière fusionnés)
  const pineCanopy = buildPineCanopy(scene, 'pineCanopySrc', leafPine, seed + 33);

  out.push(oakTrunk, birchTrunk, pineTrunk, oakCanopy, autumnCanopy, pineCanopy);

  let n = 0;
  for (let i = 0; i < count * 4 && n < count; i++) {
    const a = hash2(i, 1, seed) * Math.PI * 2;
    const r = 16.5 + hash2(i, 2, seed) * (radius - 18.5);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    // Éviter les 4 chemins cardinaux
    if (Math.min(Math.abs(x), Math.abs(z)) < 2.6) continue;
    const y = terrainHeight(x, z, seed, radius);
    const s = 0.8 + hash2(i, 3, seed) * 0.65;
    const ang = hash2(i, 4, seed) * Math.PI * 2;
    const kindRoll = hash2(i, 5, seed);
    const phase = hash2(i, 6, seed) * Math.PI * 2;

    if (kindRoll > 0.52) {
      // Pin alpin étagé
      const t = pineTrunk.createInstance(`treeT${n}`);
      t.position.set(x, y, z);
      t.scaling.set(s, s, s);
      t.rotation.y = ang;
      t.freezeWorldMatrix();
      const c = pineCanopy.createInstance(`treeC${n}`);
      c.position.set(x, y + 1.55 * s, z);
      c.scaling.set(s, s, s);
      c.rotation.y = ang;
      out.push(t, c);
      if (shadows) { shadows.addShadowCaster(t); shadows.addShadowCaster(c); }
      wind.push({ m: c, phase, amp: 0.022, freq: 0.85, baseZ: 0, baseX: 0 });
    } else if (kindRoll > 0.14) {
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

function scatterRocks(scene: Scene, radius: number, seed: number, count: number, shadows?: ShadowGenerator): AbstractMesh[] {
  const rock = CreateIcoSphere('rockSrc', { radius: 0.55, subdivisions: 2, flat: true }, scene);
  perturbMeshVertices(rock, 0.42, 2.4, seed + 222, true);
  const mat = new PBRMaterial('rockMat', scene);
  mat.albedoTexture = stoneBlocksTexture(scene, seed + 2);
  mat.albedoColor = new Color3(0.84, 0.86, 0.88);
  mat.roughness = 0.95;
  mat.freeze();
  rock.material = mat;
  rock.isVisible = false;

  const out: AbstractMesh[] = [rock];
  let n = 0;
  for (let i = 0; i < count * 4 && n < count; i++) {
    const a = hash2(i + 99, 1, seed) * Math.PI * 2;
    const r = 16 + hash2(i + 99, 2, seed) * (radius - 18);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.min(Math.abs(x), Math.abs(z)) < 2.2) continue;
    const y = terrainHeight(x, z, seed, radius);
    const s = 0.55 + hash2(i + 99, 3, seed) * 1.25;
    const inst = rock.createInstance(`rock${n}`);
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

function scatterGrass(scene: Scene, radius: number, seed: number, count: number, wind: WindTarget[]): AbstractMesh[] {
  if (count <= 0) return [];
  // Touffe de 3 brins inclinés fusionnés en 1 géométrie instanciée
  const blades: Mesh[] = [];
  for (let b = 0; b < 3; b++) {
    const bl = CreateCylinder(`grassBlade${b}`, { height: 0.48, diameterTop: 0.01, diameterBottom: 0.08, tessellation: 3 }, scene);
    const a = (b / 3) * Math.PI * 2;
    bl.position.set(Math.cos(a) * 0.08, 0.22, Math.sin(a) * 0.08);
    bl.rotation.z = Math.cos(a) * 0.22;
    bl.rotation.x = Math.sin(a) * 0.22;
    blades.push(bl);
  }
  const tuft = Mesh.MergeMeshes(blades, true, true, undefined, false, false)!;
  tuft.name = 'grassSrc';
  const mat = new PBRMaterial('grassMat', scene);
  mat.albedoColor = new Color3(0.32, 0.62, 0.22);
  mat.roughness = 0.92;
  mat.freeze();
  tuft.material = mat;
  tuft.isVisible = false;

  const out: AbstractMesh[] = [tuft];
  const animatedCap = Math.min(count, 420);
  for (let i = 0; i < count; i++) {
    const a = hash2(i, 21, seed) * Math.PI * 2;
    const r = 5.5 + hash2(i, 22, seed) * (radius - 7.5);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.min(Math.abs(x), Math.abs(z)) < 1.9) continue; // hors chemins pavés
    if (Math.hypot(x, z) < 12 && hash2(i, 25, seed) > 0.22) continue;
    const y = terrainHeight(x, z, seed, radius);
    const s = 0.75 + hash2(i, 23, seed) * 1.05;
    const inst = tuft.createInstance(`grass${i}`);
    inst.position.set(x, y, z);
    inst.scaling.set(s, s, s);
    inst.rotation.y = hash2(i, 24, seed) * Math.PI * 2;
    inst.doNotSyncBoundingInfo = true;
    out.push(inst);
    if (i < animatedCap) {
      wind.push({ m: inst, phase: hash2(i, 26, seed) * Math.PI * 2, amp: 0.14 + hash2(i, 27, seed) * 0.1, freq: 1.5 + hash2(i, 28, seed) * 0.85, baseZ: 0, baseX: 0 });
    } else {
      inst.freezeWorldMatrix();
    }
  }
  return out;
}

function scatterFlowers(scene: Scene, radius: number, seed: number, count: number): AbstractMesh[] {
  if (count <= 0) return [];
  const palette = [
    new Color3(0.98, 0.86, 0.24), // bouton d'or
    new Color3(0.92, 0.34, 0.42), // coquelicot
    new Color3(0.58, 0.72, 0.98), // lin bleu
    new Color3(0.96, 0.94, 0.92), // pâquerette
  ];
  const sources: Mesh[] = [];
  const out: AbstractMesh[] = [];
  for (let c = 0; c < palette.length; c++) {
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
    m.albedoColor = palette[c];
    m.emissiveColor = palette[c].scale(0.08);
    m.roughness = 0.78;
    m.freeze();
    src.material = m;
    src.isVisible = false;
    sources.push(src);
    out.push(src);
  }
  let made = 0;
  for (let i = 0; i < count * 2 && made < count; i++) {
    const a = hash2(i, 31, seed) * Math.PI * 2;
    const r = 6.5 + hash2(i, 32, seed) * (radius - 10);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.min(Math.abs(x), Math.abs(z)) < 1.9 || Math.hypot(x, z) < 5.5) continue;
    const y = terrainHeight(x, z, seed, radius);
    const src = sources[Math.floor(hash2(i, 33, seed) * sources.length) % sources.length];
    const inst = src.createInstance(`flower${i}`);
    inst.position.set(x, y, z);
    inst.rotation.y = hash2(i, 34, seed) * Math.PI * 2;
    inst.doNotSyncBoundingInfo = true;
    inst.freezeWorldMatrix();
    out.push(inst);
    made++;
  }
  return out;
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
  wallMat.albedoColor = new Color3(0.98, 0.94, 0.85);
  wallMat.roughness = 0.9;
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
  stoneMat.freeze();

  const cobbleMat = new PBRMaterial('cobbleMat', scene);
  cobbleMat.albedoTexture = cobbleTex;
  cobbleMat.albedoColor = new Color3(0.98, 0.94, 0.88);
  cobbleMat.roughness = 0.9;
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

  // Seaux pour fusion statique par matériau (réduit fortement les draw calls)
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
  const addHouse = (spec: {
    x: number; z: number; rot: number; w: number; h: number; d: number;
    roofMat: PBRMaterial; roofHeight: number; gable?: boolean;
    awningMat?: PBRMaterial; porch?: boolean; bannerMat?: PBRMaterial;
  }): void => {
    const { x, z, rot, w, h, d, roofMat, roofHeight } = spec;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const place = (m: Mesh, lx: number, ly: number, lz: number, ry = 0, rx = 0, rz = 0): Mesh => {
      m.position.set(x + lx * cos + lz * sin, ly, z - lx * sin + lz * cos);
      m.rotation.set(rx, rot + ry, rz);
      return m;
    };

    // Soubassement en pierre taillée + marches devant la porte
    pushPart(stoneMat, place(CreateBox('plinth', { width: w + 0.26, height: 0.42, depth: d + 0.26 }, scene), 0, 0.21, 0));
    pushPart(stoneMat, place(CreateBox('step', { width: 1.25, height: 0.18, depth: 0.6 }, scene), 0, 0.09, d / 2 + 0.3));

    // Corps principal enduit
    pushPart(wallMat, place(CreateBox('walls', { width: w, height: h, depth: d }, scene), 0, 0.35 + h / 2, 0));

    // Colombages verticaux + traverses horizontales + croisillons de façade
    const postCoords: Array<[number, number]> = [
      [-w / 2 + 0.1, d / 2 - 0.05], [w / 2 - 0.1, d / 2 - 0.05],
      [-w / 2 + 0.1, -d / 2 + 0.05], [w / 2 - 0.1, -d / 2 + 0.05],
    ];
    for (const [bx, bz] of postCoords) {
      pushPart(darkWoodMat, place(CreateBox('post', { width: 0.16, height: h + 0.06, depth: 0.16 }, scene), bx, 0.35 + h / 2, bz));
    }
    for (const yRatio of [0.32, 0.68, 0.98]) {
      pushPart(darkWoodMat, place(CreateBox('beamF', { width: w + 0.12, height: 0.13, depth: 0.14 }, scene), 0, 0.35 + h * yRatio, d / 2));
      pushPart(darkWoodMat, place(CreateBox('beamB', { width: w + 0.12, height: 0.13, depth: 0.14 }, scene), 0, 0.35 + h * yRatio, -d / 2));
      pushPart(darkWoodMat, place(CreateBox('beamL', { width: 0.14, height: 0.13, depth: d + 0.12 }, scene), -w / 2, 0.35 + h * yRatio, 0));
      pushPart(darkWoodMat, place(CreateBox('beamR', { width: 0.14, height: 0.13, depth: d + 0.12 }, scene), w / 2, 0.35 + h * yRatio, 0));
    }

    // Toit à pignon symétrique (2 pans inclinés propres + pignons enduits + faîtage) ou pavillon
    if (spec.gable) {
      const roofW = w + 0.65;
      const roofD = d + 0.65;
      const halfSpan = roofD / 2;
      const slopeLen = Math.hypot(halfSpan, roofHeight);
      const slopeAng = Math.atan2(roofHeight, halfSpan);
      const baseY = 0.35 + h;
      for (const side of [-1, 1]) {
        const panel = CreateBox('roofSlope', { width: roofW, height: 0.14, depth: slopeLen + 0.18 }, scene);
        place(panel, 0, baseY + roofHeight * 0.5, side * (halfSpan * 0.5), 0, side * slopeAng, 0);
        pushPart(roofMat, panel);
      }
      // Pignons triangulaires gauche/droite (en enduit pour fermer sous le toit)
      for (const sx of [-1, 1]) {
        const gableFill = createGableTriangle(scene, 0.24, roofHeight + 0.04, d);
        place(gableFill, sx * (w / 2 - 0.12), baseY, 0);
        pushPart(wallMat, gableFill);
      }
      pushPart(darkWoodMat, place(CreateBox('ridge', { width: roofW + 0.22, height: 0.18, depth: 0.18 }, scene), 0, baseY + roofHeight + 0.02, 0));
    } else {
      const roof = CreateCylinder('pyrRoof', { height: roofHeight, diameterBottom: Math.max(w, d) * 1.52, diameterTop: 0.18, tessellation: 4 }, scene);
      place(roof, 0, 0.35 + h + roofHeight / 2 - 0.08, 0, Math.PI / 4);
      pushPart(roofMat, roof);
      pushPart(ironMat, place(CreateCylinder('finial', { height: 0.45, diameterTop: 0.02, diameterBottom: 0.1, tessellation: 6 }, scene), 0, 0.35 + h + roofHeight + 0.12, 0));
    }

    // Cheminée en pierre avec chapeau
    pushPart(stoneMat, place(CreateBox('chimney', { width: 0.52, height: 1.2, depth: 0.52 }, scene), w * 0.28, 0.35 + h + 0.72, -d * 0.22));
    pushPart(stoneMat, place(CreateBox('chimneyCap', { width: 0.68, height: 0.12, depth: 0.68 }, scene), w * 0.28, 0.35 + h + 1.35, -d * 0.22));

    // Porte en bois épaisse + cadre + pentures de fer
    pushPart(darkWoodMat, place(CreateBox('doorFrame', { width: 1.02, height: 1.72, depth: 0.18 }, scene), 0, 0.35 + 0.86, d / 2 + 0.02));
    pushPart(woodMat, place(CreateBox('door', { width: 0.82, height: 1.62, depth: 0.12 }, scene), 0, 0.35 + 0.81, d / 2 + 0.06));
    pushPart(ironMat, place(CreateBox('doorBand', { width: 0.64, height: 0.07, depth: 0.15 }, scene), 0, 0.35 + 1.15, d / 2 + 0.07));

    // Fenêtres encadrées + volets en bois (matériau dynamique jour/nuit)
    for (const sx of [-1, 1]) {
      const wx = sx * (w * 0.3);
      const wy = 0.35 + h * 0.56;
      const wz = d / 2 + 0.04;
      pushPart(darkWoodMat, place(CreateBox('winFrame', { width: 0.68, height: 0.68, depth: 0.12 }, scene), wx, wy, wz));
      for (const sh of [-0.38, 0.38]) {
        pushPart(woodMat, place(CreateBox('shutter', { width: 0.16, height: 0.62, depth: 0.09 }, scene), wx + sh, wy, wz + 0.02));
      }
      const win = CreateBox('window', { width: 0.5, height: 0.5, depth: 0.14 }, scene);
      place(win, wx, wy, wz + 0.01);
      win.material = windowMat;
      win.isPickable = false;
      win.freezeWorldMatrix();
      meshes.push(win);
    }

    // Auvent marchand ou porche
    if (spec.awningMat) {
      const awn = CreateBox('awning', { width: w * 0.88, height: 0.08, depth: 1.15 }, scene);
      place(awn, 0, 0.35 + 1.88, d / 2 + 0.55, 0, 0.24);
      pushPart(spec.awningMat, awn);
      for (const px of [-w * 0.4, w * 0.4]) {
        pushPart(woodMat, place(CreateCylinder('awnPost', { height: 1.8, diameter: 0.11, tessellation: 6 }, scene), px, 0.9, d / 2 + 1.05));
      }
    }
    if (spec.porch) {
      pushPart(darkWoodMat, place(CreateBox('porchRoof', { width: 1.8, height: 0.14, depth: 1.0 }, scene), 0, 0.35 + 1.95, d / 2 + 0.45, 0, 0.22));
      for (const px of [-0.78, 0.78]) {
        pushPart(darkWoodMat, place(CreateBox('porchPost', { width: 0.14, height: 1.9, depth: 0.14 }, scene), px, 0.95, d / 2 + 0.88));
      }
    }
    if (spec.bannerMat) {
      pushPart(darkWoodMat, place(CreateCylinder('banPole', { height: 1.2, diameter: 0.08, tessellation: 6 }, scene), 0, 0.35 + h + 0.2, d / 2 + 0.45, 0, Math.PI / 2));
      pushPart(spec.bannerMat, place(CreateBox('banCloth', { width: 0.65, height: 1.1, depth: 0.04 }, scene), 0, 0.35 + h - 0.35, d / 2 + 0.95));
    }
  };

  // 1. Manoir du Bourgmestre (Nord-Est, près d'Aldric)
  addHouse({ x: 6.4, z: -8.6, rot: 2.65, w: 4.1, h: 2.9, d: 3.5, roofMat: roofSlateMat, roofHeight: 1.9, gable: true, porch: true, bannerMat: fabricBlueMat });
  // 2. Forge de Bruni (Nord-Ouest, près de Bruni)
  addHouse({ x: -9.2, z: -7.8, rot: -2.4, w: 3.6, h: 2.5, d: 3.4, roofMat: roofRedMat, roofHeight: 1.65, awningMat: roofSlateMat });
  // 3. Échoppe de Mira (Sud-Ouest, près de Mira)
  addHouse({ x: -9.2, z: 7.6, rot: -0.65, w: 3.5, h: 2.55, d: 3.2, roofMat: roofRedMat, roofHeight: 1.7, gable: true, awningMat: fabricGreenMat });
  // 4. Pavillon de Rowan (Sud-Est, près de Rowan)
  addHouse({ x: 8.8, z: 7.8, rot: 0.65, w: 3.5, h: 2.55, d: 3.2, roofMat: roofSlateMat, roofHeight: 1.7, porch: true });
  // 5. Chaumière Sud
  addHouse({ x: -4.8, z: 10.4, rot: -0.15, w: 3.2, h: 2.35, d: 3.0, roofMat: roofRedMat, roofHeight: 1.55 });
  // 6. Poste Est
  addHouse({ x: 10.4, z: -3.8, rot: -1.45, w: 3.2, h: 2.4, d: 3.0, roofMat: roofSlateMat, roofHeight: 1.6, gable: true });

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

  // Étal & caisses de Mira (près de (-5.5, 4))
  const stallX = -7.0, stallZ = 5.3;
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

  // --- LANTERNES EN FER FORGÉ + BRASEROS + HALOS EXCLUSIFS DE NUIT ---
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

  // Halos aux fenêtres des maisons (discrets le jour -> allumés la nuit)
  for (const [hx, hz, rot] of [[6.4, -8.6, 2.65], [-9.2, -7.8, -2.4], [-9.2, 7.6, -0.65], [8.8, 7.8, 0.65]] as const) {
    const dc = Math.cos(rot), ds = Math.sin(rot);
    for (const sx of [-1.05, 1.05]) {
      addHalo(hx + sx * dc + 1.75 * ds, 1.78, hz - sx * ds + 1.75 * dc, 1.55, 0.35, windowGlowMat);
    }
  }

  const flameMat = new StandardMaterial('flameMat', scene);
  flameMat.emissiveColor = new Color3(1, 0.62, 0.16);
  flameMat.diffuseColor = Color3.Black();
  flameMat.disableLighting = true;
  flameMat.freeze();

  const lanternCoreMat = new PBRMaterial('lanternCoreMat', scene);
  lanternCoreMat.albedoColor = new Color3(1, 0.85, 0.48);
  lanternCoreMat.emissiveColor = new Color3(1, 0.68, 0.24);
  lanternCoreMat.roughness = 0.3;
  lanternCoreMat.freeze();

  const flames: Mesh[] = [];
  const lampPositions: Array<[number, number, number]> = [[4.3, 4.3, -Math.PI * 0.75], [-4.3, 4.3, Math.PI * 0.75], [4.3, -4.3, -Math.PI * 0.25]];
  lampPositions.forEach(([lx, lz, yaw], i) => {
    const dx = Math.sin(yaw) * 0.45, dz = Math.cos(yaw) * 0.45;
    const pole = CreateCylinder(`lampPole${i}`, { height: 2.45, diameterTop: 0.1, diameterBottom: 0.16, tessellation: 6 }, scene);
    pole.position.set(lx, 1.22, lz); pole.material = ironMat; pole.freezeWorldMatrix();
    const plinth = CreateBox(`lampBase${i}`, { width: 0.36, height: 0.28, depth: 0.36 }, scene);
    plinth.position.set(lx, 0.14, lz); plinth.material = stoneMat; plinth.freezeWorldMatrix();
    const arm = CreateBox(`lampArm${i}`, { width: 0.08, height: 0.08, depth: 0.52 }, scene);
    arm.position.set(lx + dx * 0.5, 2.38, lz + dz * 0.5); arm.rotation.y = yaw; arm.material = ironMat; arm.freezeWorldMatrix();
    const cageCap = CreateCylinder(`lampCap${i}`, { height: 0.18, diameterTop: 0.04, diameterBottom: 0.36, tessellation: 4 }, scene);
    cageCap.position.set(lx + dx, 2.25, lz + dz); cageCap.material = ironMat; cageCap.freezeWorldMatrix();
    const core = CreateCylinder(`lampGlass${i}`, { height: 0.28, diameterTop: 0.22, diameterBottom: 0.16, tessellation: 6 }, scene);
    core.position.set(lx + dx, 2.04, lz + dz); core.material = lanternCoreMat; core.freezeWorldMatrix();
    meshes.push(pole, plinth, arm, cageCap, core);

    if (i < 2) {
      const light = new PointLight(`lampLight${i}`, new Vector3(lx + dx, 2.2, lz + dz), scene);
      light.diffuse = new Color3(1, 0.72, 0.38);
      light.intensity = 0.45;
      light.range = 14;
      lights.push(light);
    }
    addHalo(lx + dx, 2.04, lz + dz, 2.1, 0.35);
  });

  // Braseros de pierre aux portes Nord & Sud
  const torchPositions: Array<[number, number]> = [[2.2, 14.2], [-2.2, -14.2]];
  torchPositions.forEach(([bx, bz], i) => {
    const bowl = CreateCylinder(`brazier${i}`, { height: 0.75, diameterTop: 0.56, diameterBottom: 0.32, tessellation: 8 }, scene);
    bowl.position.set(bx, 0.38, bz); bowl.material = ironMat; bowl.freezeWorldMatrix();
    const flame = CreateCylinder(`brazierFlame${i}`, { height: 0.42, diameterTop: 0.02, diameterBottom: 0.28, tessellation: 5 }, scene);
    flame.position.set(bx, 0.92, bz); flame.material = flameMat; flame.isPickable = false;
    meshes.push(bowl, flame);
    flames.push(flame);
    addHalo(bx, 1.0, bz, 2.4, 0.4);
  });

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
  return { meshes, lights, updaters, halos, windowMat, };
}

function waterDiscMat(scene: Scene): StandardMaterial {
  const m = new StandardMaterial('wellWaterMat', scene);
  m.diffuseColor = new Color3(0.14, 0.38, 0.56);
  m.emissiveColor = new Color3(0.06, 0.18, 0.28);
  m.specularColor = new Color3(0.35, 0.45, 0.5);
  m.freeze();
  return m;
}
