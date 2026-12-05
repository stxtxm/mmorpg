// Monde 3D stylisé type World of Warcraft (procédural, AUCUN asset externe requis).
// Terrain heightmap + textures procédurales (sol, plâtre, tuiles, bois, pierre), eau animée,
// ciel dégradé + étoiles + soleil/lune + nuages + montagnes, végétation INSTANCIÉE animée par le vent,
// village détaillé (colombages, clôture, puits, lanternes, torches).
// La qualité (low/medium/high) pilote densité, subdivisions et ombres ; le cycle jour/nuit est piloté
// depuis l'extérieur via `applySky(state)` (calcul pur dans daynight.ts).

import {
  Scene,
  MeshBuilder,
  PBRMaterial,
  StandardMaterial,
  Color3,
  VertexBuffer,
  DynamicTexture,
  PointLight,
  Vector3,
  ShadowGenerator,
  type AbstractMesh,
  type Mesh,
} from '@babylonjs/core';
import { QUALITY_PRESETS, type Quality } from './settings';
import type { SkyState } from './daynight';

export interface WorldOptions {
  radius?: number;
  seed?: number;
  reducedMotion?: boolean;
  lowPerf?: boolean;
  shadows?: ShadowGenerator;
  quality?: Quality;
}

export interface World {
  rootMeshes: AbstractMesh[];
  radius: number;
  waterLevel: number;
  /** Animation d'ambiance (eau, nuages, vent, flammes, lanternes). */
  update(dt: number, nowMs: number): void;
  /** Applique le cycle jour/nuit (ciel, astres, teintes, lanternes). */
  applySky(state: SkyState): void;
  /** Intensité des halos lumineux (remplace le bloom plein écran) : 0 = aucun. */
  setHalos(intensity: number): void;
  dispose(): void;
}

/** Un mesh qui ondule au vent (herbe, feuillage). */
interface WindTarget { m: AbstractMesh; phase: number; amp: number; freq: number; }

// --- bruit procédural déterministe (hash) ---
function hash2(x: number, y: number, seed: number): number {
  let h = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  h -= Math.floor(h);
  return h;
}
function smoothNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2(x0, y0, seed), n10 = hash2(x0 + 1, y0, seed);
  const n01 = hash2(x0, y0 + 1, seed), n11 = hash2(x0 + 1, y0 + 1, seed);
  return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
}
function fbm(x: number, y: number, seed: number, octaves = 5): number {
  let v = 0, amp = 0.5, freq = 1, sum = 0;
  for (let i = 0; i < octaves; i++) { v += smoothNoise(x * freq, y * freq, seed + i) * amp; sum += amp; amp *= 0.5; freq *= 2; }
  return v / sum;
}

export function terrainHeight(x: number, z: number, seed: number, radius: number): number {
  const d = Math.hypot(x, z) / radius;
  const hills = (fbm(x * 0.02 + 100, z * 0.02 + 100, seed) - 0.5) * 9;
  const ridges = (fbm(x * 0.055 + 40, z * 0.055 + 40, seed + 7, 3) - 0.5) * 2.2;
  const flatCenter = 1 - Math.min(1, d * 1.4);
  const h = (hills + ridges) * (1 - flatCenter * 0.9);
  return Math.max(0, h);
}

function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a || 1));
  return t * t * (3 - 2 * t);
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

  // --- TERRAIN procédural (heightmap + vertex colors + texture de détail) ---
  const ground = MeshBuilder.CreateGround('terrain', { width: radius * 2.4, height: radius * 2.4, subdivisions: q.subdivisions }, scene);
  const pos = ground.getVerticesData(VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  const grass = new Color3(0.3, 0.54, 0.22);
  const grassDark = new Color3(0.16, 0.34, 0.14);
  const moss = new Color3(0.24, 0.42, 0.18);
  const sand = new Color3(0.62, 0.54, 0.36);
  const rock = new Color3(0.36, 0.36, 0.38);
  const snow = new Color3(0.88, 0.9, 0.94);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], z = pos[i + 2];
    const h = terrainHeight(x, z, seed, radius);
    pos[i + 1] = h;
    const d = Math.hypot(x, z) / radius;
    // herbe partout (variation par plaques), roche/neige en altitude, sable seulement au bord de l'eau
    let tmp: Color3 = Color3.Lerp(grassDark, grass, 0.35 + 0.5 * Math.min(1, h / 2.5));
    const patch = hash2(Math.floor(x * 0.6), Math.floor(z * 0.6), seed);
    tmp = Color3.Lerp(tmp, moss, patch * 0.22);
    tmp = Color3.Lerp(tmp, rock, smoothstep(3.2, 4.8, h));
    tmp = Color3.Lerp(tmp, snow, smoothstep(5.2, 6.4, h));
    if (d > 0.5) tmp = Color3.Lerp(tmp, sand, (1 - smoothstep(0.05, 0.5, h)) * 0.85);
    const v = (hash2(Math.floor(x * 2), Math.floor(z * 2), seed) - 0.5) * 0.05;
    colors.push(clamp01(tmp.r + v), clamp01(tmp.g + v), clamp01(tmp.b + v), 1);
  }
  ground.setVerticesData(VertexBuffer.PositionKind, pos);
  ground.setVerticesData(VertexBuffer.ColorKind, colors);
  ground.createNormals(true);
  const groundMat = new StandardMaterial('terrainMat', scene);
  const groundTex = groundDetailTexture(scene, 'groundDetail', seed);
  groundTex.uScale = (radius * 2.4) / 5;
  groundTex.vScale = (radius * 2.4) / 5;
  groundMat.diffuseTexture = groundTex;
  groundMat.diffuseColor = Color3.White();
  groundMat.specularColor = new Color3(0.04, 0.04, 0.04);
  groundMat.ambientColor = new Color3(0.22, 0.26, 0.22);
  groundMat.freeze();
  ground.material = groundMat;
  ground.receiveShadows = true;
  ground.useVertexColors = true;
  ground.isPickable = false;
  rootMeshes.push(ground);

  // --- EAU animée ---
  const water = MeshBuilder.CreateGround('water', { width: radius * 3, height: radius * 3, subdivisions: 1 }, scene);
  water.position.y = waterLevel;
  const waterMat = new PBRMaterial('waterMat', scene);
  waterMat.albedoColor = new Color3(0.04, 0.2, 0.32);
  waterMat.metallic = 0.25;
  waterMat.roughness = 0.12;
  waterMat.alpha = 0.82;
  waterMat.emissiveColor = new Color3(0.01, 0.04, 0.07);
  waterMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  water.material = waterMat;
  water.isPickable = false;
  water.receiveShadows = false;
  rootMeshes.push(water);
  if (!reducedMotion) {
    animated.push((_dt, now) => {
      water.position.y = waterLevel + Math.sin(now / 1400) * 0.025;
      waterMat.roughness = 0.1 + Math.sin(now / 2600) * 0.04;
    });
  }

  // --- CIEL : dôme dégradé + étoiles + soleil/lune + nuages ---
  const sky = MeshBuilder.CreateSphere('sky', { diameter: radius * 9, segments: 24, sideOrientation: 1 }, scene);
  const skyMat = new StandardMaterial('skyMat', scene);
  skyMat.emissiveTexture = skyGradientTexture(scene, new Color3(0.18, 0.34, 0.68), new Color3(0.62, 0.76, 0.9), new Color3(0.86, 0.83, 0.74));
  // emissiveTexture est multipliée par emissiveColor (noir par défaut) -> blanc obligatoire.
  skyMat.emissiveColor = Color3.White();
  skyMat.diffuseColor = Color3.Black();
  skyMat.specularColor = Color3.Black();
  skyMat.disableLighting = true;
  skyMat.backFaceCulling = false;
  skyMat.freeze();
  sky.material = skyMat;
  sky.infiniteDistance = true;
  sky.isPickable = false;
  sky.applyFog = false;
  rootMeshes.push(sky);

  // étoiles : calotte interne, opacité pilotée par le cycle
  const starTex = starsTexture(scene, seed);
  const starMat = new StandardMaterial('starMat', scene);
  starMat.emissiveTexture = starTex;
  starMat.emissiveColor = Color3.White();
  starMat.opacityTexture = starTex;
  starMat.diffuseColor = Color3.Black();
  starMat.specularColor = Color3.Black();
  starMat.disableLighting = true;
  starMat.backFaceCulling = false;
  starMat.alpha = 0;
  const stars = MeshBuilder.CreateSphere('stars', { diameter: radius * 8.6, segments: 16, sideOrientation: 1 }, scene);
  stars.material = starMat;
  stars.infiniteDistance = true;
  stars.isPickable = false;
  stars.applyFog = false;
  stars.setEnabled(false);
  rootMeshes.push(stars);

  const sunMat = emissivePlaneMaterial(scene, 'sunMat', radialTexture(scene, 'sunTex', [255, 244, 214], [255, 236, 180, 0]));
  const sunDisc = MeshBuilder.CreatePlane('sun', { size: radius * 2.6 }, scene);
  sunDisc.material = sunMat;
  sunDisc.position.set(-radius * 1.6, radius * 3.2, -radius * 2.2);
  sunDisc.billboardMode = 7; // BILLBOARDMODE_ALL
  sunDisc.isPickable = false;
  sunDisc.applyFog = false;
  rootMeshes.push(sunDisc);

  const moonMat = emissivePlaneMaterial(scene, 'moonMat', radialTexture(scene, 'moonTex', [232, 238, 255], [210, 220, 255, 0]));
  moonMat.alpha = 0;
  const moonDisc = MeshBuilder.CreatePlane('moon', { size: radius * 1.5 }, scene);
  moonDisc.material = moonMat;
  moonDisc.billboardMode = 7;
  moonDisc.isPickable = false;
  moonDisc.applyFog = false;
  moonDisc.setEnabled(false);
  rootMeshes.push(moonDisc);

  const cloudTex = radialTexture(scene, 'cloudTex', [255, 255, 255], [255, 255, 255, 0]);
  const cloudMat = new StandardMaterial('cloudMat', scene);
  cloudMat.emissiveColor = new Color3(0.95, 0.97, 1);
  cloudMat.opacityTexture = cloudTex;
  cloudMat.disableLighting = true;
  cloudMat.backFaceCulling = false;
  cloudMat.freeze();
  const clouds: Mesh[] = [];
  for (let i = 0; i < q.clouds; i++) {
    const cloud = MeshBuilder.CreateSphere(`cloud${i}`, { diameter: radius * (0.7 + hash2(i, 3, seed) * 0.9), segments: 8 }, scene);
    cloud.scaling.y = 0.28;
    cloud.position.set(
      (hash2(i, 1, seed) - 0.5) * radius * 4,
      radius * (1.1 + hash2(i, 2, seed) * 0.7),
      (hash2(i, 4, seed) - 0.5) * radius * 4,
    );
    cloud.material = cloudMat;
    cloud.isPickable = false;
    clouds.push(cloud);
    rootMeshes.push(cloud);
  }
  if (!reducedMotion) {
    animated.push((dt) => { for (const c of clouds) { c.position.x += dt * 1.4; if (c.position.x > radius * 2.2) c.position.x = -radius * 2.2; } });
  }

  const mountainMat = new StandardMaterial('mountainMat', scene);
  mountainMat.diffuseColor = new Color3(0.3, 0.36, 0.48);
  mountainMat.emissiveColor = new Color3(0.16, 0.2, 0.3);
  mountainMat.specularColor = Color3.Black();
  mountainMat.freeze();
  for (let i = 0; i < q.mountains; i++) {
    const a = (i / q.mountains) * Math.PI * 2 + hash2(i, 9, seed) * 0.2;
    const d = radius * (2.1 + hash2(i, 10, seed) * 0.9);
    const h = radius * (0.5 + hash2(i, 11, seed) * 0.7);
    const m = MeshBuilder.CreateCylinder(`mountain${i}`, { height: h, diameterTop: 0, diameterBottom: h * 1.5, tessellation: 6 }, scene);
    m.position.set(Math.cos(a) * d, h / 2 - 2, Math.sin(a) * d);
    m.rotation.y = hash2(i, 12, seed) * Math.PI;
    m.material = mountainMat;
    m.isPickable = false;
    rootMeshes.push(m);
  }

  // --- CHEMINS (terre battue) dans la clairière ---
  const pathMat = new StandardMaterial('pathMat', scene);
  const pathTex = groundDetailTexture(scene, 'pathDetail', seed + 5);
  pathTex.uScale = 6;
  pathTex.vScale = 24;
  pathMat.diffuseTexture = pathTex;
  pathMat.diffuseColor = new Color3(0.5, 0.45, 0.33);
  pathMat.specularColor = new Color3(0.02, 0.02, 0.02);
  pathMat.freeze();
  for (const [w, d, x, z] of [[2.6, radius * 1.5, 0, 0], [radius * 1.5, 2.6, 0, 0]] as const) {
    const p = MeshBuilder.CreateBox('path', { width: w, height: 0.06, depth: d }, scene);
    p.position.set(x, 0.04, z);
    p.material = pathMat;
    p.isPickable = false;
    p.receiveShadows = true;
    rootMeshes.push(p);
  }

  // --- VÉGÉTATION instanciée (perf) + vent ---
  rootMeshes.push(...scatterTrees(scene, radius, seed, q.trees, shadows, wind));
  rootMeshes.push(...scatterRocks(scene, radius, seed, q.rocks, shadows));
  rootMeshes.push(...scatterGrass(scene, radius, seed, q.grass, wind));
  rootMeshes.push(...scatterFlowers(scene, radius, seed, q.flowers));

  // --- VILLAGE ---
  const village = buildVillage(scene, shadows, radius, reducedMotion, nightRef);
  rootMeshes.push(...village.meshes);
  animated.push(...village.updaters);

  // --- HALOS lumineux (remplacent le bloom plein écran) ---
  let haloBoost = 0;
  const applyHalos = (): void => {
    // Discrets de jour, francs la nuit : c'est là que les lanternes comptent.
    const base = 0.16 + 0.62 * nightRef.v;
    for (const h of village.halos) {
      const v = clamp01(base * haloBoost);
      h.setEnabled(v > 0.02);
      h.visibility = v;
    }
  };
  const setHalos = (intensity: number): void => { haloBoost = Math.max(0, intensity); applyHalos(); };

  // --- VENT : ondule l'herbe/le feuillage (30 Hz, plafonné pour la perf) ---
  if (!reducedMotion && wind.length > 0) {
    let acc = 0;
    animated.push((dt, now) => {
      acc += dt;
      if (acc < 1 / 30) return;
      acc = 0;
      const t = now / 1000;
      for (const w of wind) {
        const s = Math.sin(t * w.freq + w.phase);
        w.m.rotation.z = s * w.amp;
        w.m.rotation.x = Math.cos(t * w.freq * 0.7 + w.phase) * w.amp * 0.45;
      }
    });
  }

  const applySky = (state: SkyState): void => {
    nightRef.v = state.night;
    applyHalos(); // les halos suivent le cycle jour/nuit
    skyMat.emissiveColor.set(state.skyTint[0], state.skyTint[1], state.skyTint[2]);

    stars.setEnabled(state.stars > 0.02);
    starMat.alpha = state.stars * 0.95;

    const far = radius * 4;
    const sx = -state.sunDirection[0], sy = -state.sunDirection[1], sz = -state.sunDirection[2];
    sunDisc.setEnabled(state.sunIntensity > 0.12);
    sunDisc.position.set(sx * far, sy * far, sz * far);
    sunMat.emissiveColor.set(state.sunColor[0], state.sunColor[1], state.sunColor[2]);

    moonDisc.setEnabled(state.moon > 0.02);
    moonMat.alpha = state.moon;
    moonDisc.position.set(-sx * far, -sy * far, -sz * far);

    const skyLight = 0.12 + 0.88 * state.day;
    cloudMat.emissiveColor.set(0.95 * skyLight + 0.05, 0.97 * skyLight + 0.05, skyLight);
    // les montagnes restent lisibles de nuit (silhouettes)
    mountainMat.emissiveColor.set(0.16 * (0.35 + state.day) + 0.03, 0.2 * (0.35 + state.day) + 0.04, 0.3 * (0.35 + state.day) + 0.06);
    // l'eau s'assombrit la nuit
    waterMat.emissiveColor.set(0.01 + 0.05 * state.night, 0.04 + 0.03 * state.night, 0.07 + 0.03 * state.night);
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

// ---------------------------------------------------------------------------
// Textures procédurales (aucun asset externe, reproductibles)
// ---------------------------------------------------------------------------
function newTexture(scene: Scene, name: string, size: number, alpha = false): { tex: DynamicTexture; ctx: CanvasRenderingContext2D } {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  tex.hasAlpha = alpha;
  if (alpha) ctx.clearRect(0, 0, size, size);
  return { tex, ctx };
}

/** Sol : grain fin + taches d'usure (texture quasi neutre, les vertex colors donnent la teinte). */
function groundDetailTexture(scene: Scene, name: string, seed: number): DynamicTexture {
  const size = 256;
  const { tex, ctx } = newTexture(scene, name, size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const grain = (hash2(x * 1.7, y * 1.7, seed) - 0.5) * 34;
      const clump = (smoothNoise(x / 18 + 30, y / 18 + 30, seed) - 0.5) * 26;
      const v = 242 + grain + clump;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(150, Math.min(255, v));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // petites taches sombres (cailloux/feuilles) en tourbillon déterministe
  for (let i = 0; i < 46; i++) {
    const x = hash2(i, 1, seed + 3) * size;
    const y = hash2(i, 2, seed + 3) * size;
    const r = 1 + hash2(i, 3, seed + 3) * 2.4;
    ctx.fillStyle = `rgba(90, 96, 70, ${0.25 + hash2(i, 4, seed) * 0.3})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  tex.update();
  return tex;
}

/** Murs : enduit clair avec nuances et fissures légères. */
function plasterTexture(scene: Scene, seed: number): DynamicTexture {
  const size = 256;
  const { tex, ctx } = newTexture(scene, 'plasterTex', size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const grain = (hash2(x * 2.3, y * 2.3, seed) - 0.5) * 16;
      const patch = (smoothNoise(x / 24 + 7, y / 24 + 7, seed) - 0.5) * 30;
      const v = 238 + grain + patch;
      img.data[i] = Math.min(255, Math.max(190, v));
      img.data[i + 1] = Math.min(255, Math.max(186, v - 2));
      img.data[i + 2] = Math.min(255, Math.max(176, v - 8));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // fissures discrètes
  ctx.strokeStyle = 'rgba(150, 142, 126, 0.55)';
  ctx.lineWidth = 1;
  for (let c = 0; c < 6; c++) {
    let x = hash2(c, 11, seed) * size;
    let y = hash2(c, 12, seed) * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 5; s++) {
      x += (hash2(c * 7 + s, 13, seed) - 0.5) * 26;
      y += (hash2(c * 7 + s, 14, seed) - 0.5) * 26;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  tex.update();
  return tex;
}

/** Toit : rangées de tuiles avec joints sombres. */
function roofTilesTexture(scene: Scene, seed: number): DynamicTexture {
  const size = 256;
  const { tex, ctx } = newTexture(scene, 'roofTex', size);
  ctx.fillStyle = '#f0e6e0';
  ctx.fillRect(0, 0, size, size);
  const rows = 8;
  const rowH = size / rows;
  const cols = 7;
  const colW = size / cols;
  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : colW / 2;
    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offset;
      const y = r * rowH;
      const tone = 224 + hash2(r, c, seed) * 26;
      ctx.fillStyle = `rgb(${tone}, ${tone - 8}, ${tone - 14})`;
      ctx.beginPath();
      ctx.moveTo(x + 1, y + rowH - 2);
      ctx.lineTo(x + 1, y + rowH * 0.35);
      ctx.quadraticCurveTo(x + colW / 2, y - rowH * 0.12, x + colW - 1, y + rowH * 0.35);
      ctx.lineTo(x + colW - 1, y + rowH - 2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(60, 34, 28, 0.35)';
    ctx.fillRect(0, r * rowH + rowH - 2, size, 2);
  }
  tex.update();
  return tex;
}

/** Bois : veinage vertical. */
function woodGrainTexture(scene: Scene, seed: number): DynamicTexture {
  const size = 128;
  const { tex, ctx } = newTexture(scene, 'woodTex', size);
  ctx.fillStyle = '#e8dccb';
  ctx.fillRect(0, 0, size, size);
  for (let x = 0; x < size; x++) {
    const n = smoothNoise(x / 3.5, 12, seed);
    const dark = 0.45 + n * 0.5;
    const v = 120 + n * 90;
    ctx.fillStyle = `rgba(${Math.round(v * dark + 40)}, ${Math.round(v * dark * 0.72 + 24)}, ${Math.round(v * dark * 0.5 + 14)}, 0.85)`;
    ctx.fillRect(x, 0, 1, size);
  }
  for (let i = 0; i < 8; i++) {
    const x = hash2(i, 21, seed) * size;
    ctx.strokeStyle = 'rgba(70, 46, 24, 0.35)';
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 6, size * 0.33, x - 6, size * 0.66, x + 2, size);
    ctx.stroke();
  }
  tex.update();
  return tex;
}

/** Pierre : blocs irréguliers avec mortier. */
function stoneBlocksTexture(scene: Scene, seed: number): DynamicTexture {
  const size = 256;
  const { tex, ctx } = newTexture(scene, 'stoneTex', size);
  ctx.fillStyle = '#5d6066';
  ctx.fillRect(0, 0, size, size);
  const rows = 6;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : 22;
    let x = -offset;
    while (x < size) {
      const w = 30 + hash2(r, x, seed) * 26;
      const tone = 150 + hash2(r * 3, x, seed) * 46;
      ctx.fillStyle = `rgb(${tone}, ${tone + 2}, ${tone + 6})`;
      ctx.fillRect(x + 2, r * rowH + 2, w - 4, rowH - 4);
      // grain
      for (let g = 0; g < 6; g++) {
        ctx.fillStyle = `rgba(90, 94, 100, ${0.08 + hash2(g, x + r, seed) * 0.12})`;
        ctx.fillRect(x + 4 + hash2(g, r, seed) * (w - 10), r * rowH + 4 + hash2(g, x, seed) * (rowH - 10), 6, 3);
      }
      x += w;
    }
  }
  tex.update();
  return tex;
}

/** Étoiles : points blancs sur fond transparent. */
function starsTexture(scene: Scene, seed: number): DynamicTexture {
  const size = 512;
  const { tex, ctx } = newTexture(scene, 'starsTex', size, true);
  for (let i = 0; i < 260; i++) {
    const x = hash2(i, 41, seed) * size;
    const y = hash2(i, 42, seed) * size;
    const r = 0.5 + hash2(i, 43, seed) * 1.5;
    const a = 0.55 + hash2(i, 44, seed) * 0.45;
    ctx.fillStyle = `rgba(255, 255, 255, ${a})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  tex.update();
  return tex;
}

function skyGradientTexture(scene: Scene, top: Color3, mid: Color3, bottom: Color3): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('skyGradient', { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const g = ctx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, top.toHexString());
  g.addColorStop(0.5, mid.toHexString());
  g.addColorStop(0.78, bottom.toHexString());
  g.addColorStop(1, bottom.toHexString());
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  tex.update();
  return tex;
}

function radialTexture(scene: Scene, name: string, inner: [number, number, number], outer: [number, number, number, number]): DynamicTexture {
  const size = 128;
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, `rgb(${inner[0]},${inner[1]},${inner[2]})`);
  g.addColorStop(1, `rgba(${outer[0]},${outer[1]},${outer[2]},${outer[3]})`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  tex.update();
  tex.hasAlpha = true;
  return tex;
}

function emissivePlaneMaterial(scene: Scene, name: string, tex: DynamicTexture): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.emissiveTexture = tex;
  m.emissiveColor = Color3.White();
  m.opacityTexture = tex;
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.disableLighting = true;
  m.backFaceCulling = false;
  return m;
}

/**
 * Matériau additif en dégradé radial (halo/éclat), réutilisable hors du village.
 * C'est le remplaçant ciblé de l'ancien `GlowLayer` : le coût suit le nombre de
 * plans lumineux, pas la surface de l'écran.
 */
export function glowMaterial(
  scene: Scene,
  name: string,
  inner: [number, number, number] = [255, 216, 150],
  outer: [number, number, number, number] = [255, 148, 56, 0],
): StandardMaterial {
  return emissivePlaneMaterial(scene, name, radialTexture(scene, `${name}Tex`, inner, outer));
}

// ---------------------------------------------------------------------------
// Végétation
// ---------------------------------------------------------------------------
function scatterTrees(scene: Scene, radius: number, seed: number, count: number, shadows: ShadowGenerator | undefined, wind: WindTarget[]): AbstractMesh[] {
  const out: AbstractMesh[] = [];
  const bark = new PBRMaterial('barkMat', scene); bark.albedoTexture = woodGrainTexture(scene, seed); bark.albedoColor = new Color3(0.7, 0.62, 0.52); bark.roughness = 1; bark.freeze();
  const leafA = new PBRMaterial('leafMatA', scene); leafA.albedoColor = new Color3(0.2, 0.46, 0.2); leafA.roughness = 0.9; leafA.freeze();
  const leafB = new PBRMaterial('leafMatB', scene); leafB.albedoColor = new Color3(0.28, 0.56, 0.22); leafB.roughness = 0.9; leafB.freeze();

  const trunkSrc = MeshBuilder.CreateCylinder('treeTrunkSrc', { height: 2.4, diameterTop: 0.24, diameterBottom: 0.42, tessellation: 7 }, scene);
  trunkSrc.material = bark; trunkSrc.isVisible = false;
  const coneLow = MeshBuilder.CreateCylinder('pineLowSrc', { height: 1.9, diameterTop: 0.2, diameterBottom: 2.3, tessellation: 8 }, scene);
  coneLow.material = leafA; coneLow.isVisible = false;
  const coneMid = MeshBuilder.CreateCylinder('pineMidSrc', { height: 1.6, diameterTop: 0.12, diameterBottom: 1.7, tessellation: 8 }, scene);
  coneMid.material = leafA; coneMid.isVisible = false;
  const coneTop = MeshBuilder.CreateCylinder('pineTopSrc', { height: 1.4, diameterTop: 0, diameterBottom: 1.2, tessellation: 8 }, scene);
  coneTop.material = leafA; coneTop.isVisible = false;
  const ballSrc = MeshBuilder.CreateSphere('oakCanopySrc', { diameter: 2.6, segments: 9 }, scene);
  ballSrc.material = leafB; ballSrc.isVisible = false;

  out.push(trunkSrc, coneLow, coneMid, coneTop, ballSrc);
  let n = 0;
  for (let i = 0; i < count * 4 && n < count; i++) {
    const a = hash2(i, 1, seed) * Math.PI * 2;
    const r = 13 + hash2(i, 2, seed) * (radius - 15);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 9 && Math.abs(z) < 9) continue;
    const y = terrainHeight(x, z, seed, radius);
    const s = 0.75 + hash2(i, 3, seed) * 0.65;
    const ang = hash2(i, 4, seed) * Math.PI * 2;
    const pine = hash2(i, 5, seed) > 0.45;
    const phase = hash2(i, 6, seed) * Math.PI * 2;

    const t = trunkSrc.createInstance(`treeT${n}`);
    t.position.set(x, y + 1.2 * s, z); t.scaling.set(s, s, s); t.rotation.y = ang;
    out.push(t);
    if (pine) {
      const c1 = coneLow.createInstance(`treeC1_${n}`); c1.position.set(x, y + 2.0 * s, z); c1.scaling.set(s, s, s); c1.rotation.y = ang; out.push(c1);
      const c2 = coneMid.createInstance(`treeC2_${n}`); c2.position.set(x, y + 3.1 * s, z); c2.scaling.set(s, s, s); c2.rotation.y = ang + 0.4; out.push(c2);
      const c3 = coneTop.createInstance(`treeC3_${n}`); c3.position.set(x, y + 4.1 * s, z); c3.scaling.set(s, s, s); c3.rotation.y = ang + 0.8; out.push(c3);
      wind.push({ m: c1, phase, amp: 0.022, freq: 0.85 }, { m: c2, phase: phase + 0.5, amp: 0.028, freq: 0.9 }, { m: c3, phase: phase + 1, amp: 0.035, freq: 0.95 });
    } else {
      const c = ballSrc.createInstance(`treeC_${n}`); c.position.set(x, y + 3.0 * s, z); c.scaling.set(s * 1.15, s * 0.95, s * 1.15); c.rotation.y = ang; out.push(c);
      wind.push({ m: c, phase, amp: 0.024, freq: 0.8 });
    }
    n++;
  }
  if (shadows) for (const m of out) shadows.addShadowCaster(m);
  return out;
}

function scatterRocks(scene: Scene, radius: number, seed: number, count: number, shadows?: ShadowGenerator): AbstractMesh[] {
  const rock = MeshBuilder.CreateSphere('rockSrc', { diameter: 1, segments: 7 }, scene);
  const mat = new PBRMaterial('rockMat', scene);
  mat.albedoTexture = stoneBlocksTexture(scene, seed + 2);
  mat.albedoColor = new Color3(0.9, 0.9, 0.92);
  mat.roughness = 1;
  mat.freeze();
  rock.material = mat; rock.isVisible = false;
  const out: AbstractMesh[] = [rock];
  let n = 0;
  for (let i = 0; i < count * 4 && n < count; i++) {
    const a = hash2(i + 99, 1, seed) * Math.PI * 2;
    const r = 11 + hash2(i + 99, 2, seed) * (radius - 13);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const y = terrainHeight(x, z, seed, radius);
    const s = 0.35 + hash2(i + 99, 3, seed) * 1.1;
    const inst = rock.createInstance(`rock${n}`);
    inst.position.set(x, y + s * 0.18, z);
    inst.scaling.set(s, s * 0.62, s * (0.8 + hash2(i, 7, seed) * 0.5));
    inst.rotation.set(hash2(i, 8, seed) * 0.4, hash2(i, 9, seed) * Math.PI * 2, hash2(i, 10, seed) * 0.3);
    n++; out.push(inst);
  }
  if (shadows) for (const m of out) shadows.addShadowCaster(m);
  return out;
}

function scatterGrass(scene: Scene, radius: number, seed: number, count: number, wind: WindTarget[]): AbstractMesh[] {
  if (count <= 0) return [];
  // touffe de 3 brins (une seule géométrie, instanciée)
  const blade = MeshBuilder.CreateCylinder('grassSrc', { height: 0.5, diameterTop: 0.008, diameterBottom: 0.12, tessellation: 3 }, scene);
  const mat = new PBRMaterial('grassMat', scene); mat.albedoColor = new Color3(0.26, 0.5, 0.2); mat.roughness = 1; mat.freeze();
  blade.material = mat; blade.isVisible = false;
  const out: AbstractMesh[] = [blade];
  const animated = Math.min(count, 520); // plafond pour la perf
  for (let i = 0; i < count; i++) {
    const a = hash2(i, 21, seed) * Math.PI * 2;
    const r = 4 + hash2(i, 22, seed) * (radius - 6);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 10 && Math.abs(z) < 10 && hash2(i, 25, seed) > 0.25) continue; // clairière plus dégagée
    const y = terrainHeight(x, z, seed, radius);
    const s = 0.7 + hash2(i, 23, seed) * 1.1;
    const inst = blade.createInstance(`grass${i}`);
    inst.position.set(x, y + 0.24 * s, z);
    inst.scaling.set(s, s, s);
    inst.rotation.y = hash2(i, 24, seed) * Math.PI * 2;
    inst.doNotSyncBoundingInfo = true;
    out.push(inst);
    if (i < animated) {
      wind.push({ m: inst, phase: hash2(i, 26, seed) * Math.PI * 2, amp: 0.16 + hash2(i, 27, seed) * 0.12, freq: 1.5 + hash2(i, 28, seed) * 0.9 });
    }
  }
  return out;
}

function scatterFlowers(scene: Scene, radius: number, seed: number, count: number): AbstractMesh[] {
  if (count <= 0) return [];
  const colors = [new Color3(0.95, 0.86, 0.3), new Color3(0.85, 0.35, 0.55), new Color3(0.6, 0.5, 0.95)];
  // une source PAR couleur : les instances ne portent pas de matériau propre de façon fiable.
  const sources: Mesh[] = [];
  const out: AbstractMesh[] = [];
  for (let c = 0; c < colors.length; c++) {
    const src = MeshBuilder.CreateSphere(`flowerSrc${c}`, { diameter: 0.16, segments: 5 }, scene);
    const m = new PBRMaterial(`flowerMat${c}`, scene);
    m.albedoColor = colors[c];
    m.emissiveColor = colors[c].scale(0.05);
    m.roughness = 0.8;
    m.freeze();
    src.material = m;
    src.isVisible = false;
    sources.push(src);
    out.push(src);
  }
  let made = 0;
  for (let i = 0; i < count * 2 && made < count; i++) {
    const a = hash2(i, 31, seed) * Math.PI * 2;
    const r = 5 + hash2(i, 32, seed) * (radius - 10);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 8 && Math.abs(z) < 8) continue;
    const y = terrainHeight(x, z, seed, radius);
    const src = sources[Math.floor(hash2(i, 33, seed) * sources.length) % sources.length];
    const inst = src.createInstance(`flower${i}`);
    inst.position.set(x, y + 0.28, z);
    inst.doNotSyncBoundingInfo = true;
    out.push(inst);
    made++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Village
// ---------------------------------------------------------------------------
function buildVillage(scene: Scene, shadows: ShadowGenerator | undefined, radius: number, reducedMotion: boolean, nightRef: { v: number }): {
  meshes: AbstractMesh[]; lights: PointLight[]; updaters: Array<(dt: number, nowMs: number) => void>;
  halos: Mesh[];
} {
  const meshes: AbstractMesh[] = [];
  const lights: PointLight[] = [];
  const updaters: Array<(dt: number, nowMs: number) => void> = [];

  const seed = 1337;
  const plaster = plasterTexture(scene, seed);
  plaster.uScale = 2; plaster.vScale = 1.6;
  const roofTex = roofTilesTexture(scene, seed);
  roofTex.uScale = 3; roofTex.vScale = 2;
  const woodTex = woodGrainTexture(scene, seed + 11);
  const stoneTex = stoneBlocksTexture(scene, seed + 7);

  const wallMat = new PBRMaterial('wallMat', scene);
  wallMat.albedoTexture = plaster;
  wallMat.albedoColor = new Color3(0.98, 0.94, 0.86);
  wallMat.roughness = 0.92;
  wallMat.freeze();
  const roofMat = new PBRMaterial('roofMat', scene);
  roofMat.albedoTexture = roofTex;
  roofMat.albedoColor = new Color3(0.92, 0.78, 0.72);
  roofMat.roughness = 0.78;
  roofMat.freeze();
  const woodMat = new PBRMaterial('woodMat', scene);
  woodMat.albedoTexture = woodTex;
  woodMat.albedoColor = new Color3(0.78, 0.62, 0.48);
  woodMat.roughness = 1;
  woodMat.freeze();
  const stoneMat = new PBRMaterial('stoneMat', scene);
  stoneMat.albedoTexture = stoneTex;
  stoneMat.albedoColor = new Color3(0.95, 0.95, 0.97);
  stoneMat.roughness = 1;
  stoneMat.freeze();
  const windowMat = new PBRMaterial('windowMat', scene); windowMat.albedoColor = new Color3(1, 0.82, 0.45); windowMat.emissiveColor = new Color3(1, 0.72, 0.32); windowMat.roughness = 1; windowMat.freeze();

  // Halos : un simple plan additif à dégradé radial par source lumineuse. Ça
  // remplace le bloom/GlowLayer plein écran (extraction + flou sur toute l'image),
  // pour un coût proportionnel au nombre de sources, pas aux pixels.
  const haloTex = radialTexture(scene, 'haloTex', [255, 216, 150], [255, 148, 56, 0]);
  const haloMat = emissivePlaneMaterial(scene, 'haloMat', haloTex);
  // Éclat : même principe, plus petit et plus blanc (cœur du point lumineux).
  const glintTex = radialTexture(scene, 'glintTex', [255, 248, 226], [255, 170, 80, 0]);
  const glintMat = emissivePlaneMaterial(scene, 'glintMat', glintTex);
  // Fenêtres : teinte plus ambre que les lampes (l'intérieur éclairé, pas une torche).
  const windowGlowMat = emissivePlaneMaterial(scene, 'windowGlowMat', radialTexture(scene, 'windowGlowTex', [255, 206, 132], [255, 132, 40, 0]));
  const halos: Mesh[] = [];
  /** Halo (et éclat optionnel) à une position ; `ox`/`oz` décale l'éclat vers l'extérieur. */
  const addHalo = (x: number, y: number, z: number, size: number, glint = 0, ox = 0, oz = 0, mat: StandardMaterial = haloMat): void => {
    const halo = MeshBuilder.CreatePlane(`halo${halos.length}`, { size }, scene);
    halo.position.set(x, y, z);
    halo.billboardMode = 7;
    halo.material = mat;
    halo.isPickable = false;
    halo.applyFog = false;
    halo.visibility = 0; // réglé par setHalos (jour/nuit + preset)
    meshes.push(halo);
    halos.push(halo);
    if (glint > 0) {
      const core = MeshBuilder.CreatePlane(`glint${halos.length}`, { size: size * glint }, scene);
      core.position.set(x + ox * 0.04, y, z + oz * 0.04); // devant le halo : pas de scintillement de profondeur
      core.billboardMode = 7;
      core.material = glintMat;
      core.isPickable = false;
      core.applyFog = false;
      core.visibility = 0;
      meshes.push(core);
      halos.push(core);
    }
  };

  const houses: Array<[number, number, number]> = [[8, 8, 0.3], [-8, 8, -0.3], [8, -8, 2.6], [-8, -8, 3.4], [0, 10.5, 3.1], [10.5, 0, -1.5]];
  for (const [x, z, rot] of houses) {
    const w = 3.4, h = 2.5, d = 3.2;
    const bodyBox = MeshBuilder.CreateBox('house', { width: w, height: h, depth: d }, scene);
    bodyBox.position.set(x, h / 2, z); bodyBox.rotation.y = rot; bodyBox.material = wallMat; bodyBox.receiveShadows = true;
    meshes.push(bodyBox);

    // colombages (4 poteaux + 2 traverses) -> silhouette lisible
    const beams: Array<[number, number, number, number, number, number]> = [
      [-w / 2 + 0.14, h / 2, d / 2, 0.12, h, 0.12],
      [w / 2 - 0.14, h / 2, d / 2, 0.12, h, 0.12],
      [-w / 2 + 0.14, h / 2, -d / 2, 0.12, h, 0.12],
      [w / 2 - 0.14, h / 2, -d / 2, 0.12, h, 0.12],
      [0, h * 0.62, d / 2, w, 0.12, 0.12],
      [0, h * 0.3, d / 2, w, 0.12, 0.12],
    ];
    for (const [bx, by, bz, bw, bh, bd] of beams) {
      const beam = MeshBuilder.CreateBox('beam', { width: bw, height: bh, depth: bd }, scene);
      const cos = Math.cos(rot), sin = Math.sin(rot);
      beam.position.set(x + bx * cos + bz * sin, by, z - bx * sin + bz * cos);
      beam.rotation.y = rot;
      beam.material = woodMat;
      meshes.push(beam);
    }

    const roof = MeshBuilder.CreateCylinder('roof', { height: 1.7, diameterBottom: w * 1.5, diameterTop: 0, tessellation: 4 }, scene);
    roof.position.set(x, h + 0.72, z); roof.rotation.y = rot + Math.PI / 4; roof.material = roofMat;
    meshes.push(roof);

    const chimney = MeshBuilder.CreateBox('chimney', { width: 0.45, height: 0.9, depth: 0.45 }, scene);
    chimney.position.set(x + 0.9 * Math.cos(rot), h + 1.05, z - 0.9 * Math.sin(rot));
    chimney.material = stoneMat;
    meshes.push(chimney);

    const door = MeshBuilder.CreateBox('door', { width: 0.8, height: 1.5, depth: 0.1 }, scene);
    const dc = Math.cos(rot), ds = Math.sin(rot);
    door.position.set(x + 0 * dc + (d / 2 + 0.02) * ds, 0.78, z - 0 * ds + (d / 2 + 0.02) * dc);
    door.rotation.y = rot;
    door.material = woodMat;
    meshes.push(door);

    for (const sx of [-0.95, 0.95]) {
      const win = MeshBuilder.CreateBox('window', { width: 0.5, height: 0.55, depth: 0.08 }, scene);
      win.position.set(x + sx * dc + (d / 2 + 0.02) * ds, 1.65, z - sx * ds + (d / 2 + 0.02) * dc);
      win.rotation.y = rot;
      win.material = windowMat;
      meshes.push(win);
      // Halo + éclat : la fenêtre éclairée se lit de loin, sans pass plein écran.
      addHalo(win.position.x, win.position.y, win.position.z, 1.7, 0.4, ds, dc, windowGlowMat);
    }

    if (shadows) { shadows.addShadowCaster(bodyBox); shadows.addShadowCaster(roof); }
  }

  // clôture : segments jointifs (longueur calculée sur la corde) pour éviter des barres flottantes
  const FENCE_SEGMENTS = 20;
  const fenceR = 14;
  const railW = 2 * fenceR * Math.sin(Math.PI / FENCE_SEGMENTS) + 0.12;
  const postSrc = MeshBuilder.CreateBox('fenceSrc', { width: 0.16, height: 1.1, depth: 0.16 }, scene);
  postSrc.material = woodMat; postSrc.isVisible = false;
  const railSrc = MeshBuilder.CreateBox('railSrc', { width: railW, height: 0.1, depth: 0.08 }, scene);
  railSrc.material = woodMat; railSrc.isVisible = false;
  meshes.push(postSrc, railSrc);
  for (let i = 0; i < FENCE_SEGMENTS; i++) {
    const a = (i / FENCE_SEGMENTS) * Math.PI * 2;
    const post = postSrc.createInstance(`fencePost${i}`);
    post.position.set(Math.cos(a) * fenceR, 0.55, Math.sin(a) * fenceR);
    meshes.push(post);
  }
  for (let i = 0; i < FENCE_SEGMENTS; i++) {
    const a = ((i + 0.5) / FENCE_SEGMENTS) * Math.PI * 2;
    const rail = railSrc.createInstance(`fenceRail${i}`);
    rail.position.set(Math.cos(a) * fenceR, 0.72, Math.sin(a) * fenceR);
    rail.rotation.y = -a + Math.PI / 2;
    meshes.push(rail);
  }

  // puits avec toit
  const wellBody = MeshBuilder.CreateCylinder('well', { height: 1, diameter: 1.6, tessellation: 16 }, scene);
  wellBody.position.set(-3, 0.5, -3); wellBody.material = stoneMat; meshes.push(wellBody);
  const wellWater = MeshBuilder.CreateDisc('wellWater', { radius: 0.62, tessellation: 16 }, scene);
  wellWater.rotation.x = Math.PI / 2; wellWater.position.set(-3, 0.85, -3); wellWater.material = waterDiscMat(scene); meshes.push(wellWater);
  for (const sx of [-0.7, 0.7]) {
    const post = MeshBuilder.CreateBox('wellPost', { width: 0.12, height: 1.6, depth: 0.12 }, scene);
    post.position.set(-3 + sx, 1.4, -3); post.material = woodMat; meshes.push(post);
  }
  const wellRoof = MeshBuilder.CreateCylinder('wellRoof', { height: 0.6, diameterBottom: 2.1, diameterTop: 0, tessellation: 4 }, scene);
  wellRoof.position.set(-3, 2.4, -3); wellRoof.rotation.y = Math.PI / 4; wellRoof.material = roofMat; meshes.push(wellRoof);

  // lanternes + torches (lumière + flamme lisible : pas une info par la couleur seule)
  const flameTex = radialTexture(scene, 'flameTex', [255, 226, 140], [255, 120, 20, 0]);
  const flameMat = new StandardMaterial('flameMat', scene);
  flameMat.emissiveTexture = flameTex; flameMat.opacityTexture = flameTex;
  flameMat.emissiveColor = Color3.White();
  flameMat.diffuseColor = Color3.Black(); flameMat.disableLighting = true; flameMat.freeze();
  const flames: Mesh[] = [];

  const lampPositions: Array<[number, number]> = [[4.5, 4.5], [-4.5, 4.5], [4.5, -4.5]];
  lampPositions.forEach(([x, z], i) => {
    const pole = MeshBuilder.CreateCylinder(`lampPole${i}`, { height: 2.2, diameter: 0.11, tessellation: 6 }, scene);
    pole.position.set(x, 1.1, z); pole.material = woodMat; meshes.push(pole);
    const arm = MeshBuilder.CreateBox(`lampArm${i}`, { width: 0.6, height: 0.08, depth: 0.08 }, scene);
    arm.position.set(x + 0.28, 2.15, z); arm.material = woodMat; meshes.push(arm);

    const flame = MeshBuilder.CreatePlane(`flame${i}`, { size: 0.62 }, scene);
    flame.position.set(x + 0.55, 2.15, z); flame.billboardMode = 7; flame.material = flameMat; flame.isPickable = false;
    meshes.push(flame); flames.push(flame);

    if (i < 2) {
      const light = new PointLight(`lampLight${i}`, new Vector3(x + 0.55, 2.2, z), scene);
      light.diffuse = new Color3(1, 0.72, 0.4);
      light.intensity = 0.55; light.range = 12;
      lights.push(light);
    }
    addHalo(x + 0.55, 2.15, z, 2.1);
  });

  const torchPositions: Array<[number, number]> = [[0, 6.2], [6.2, 0]];
  torchPositions.forEach(([x, z], i) => {
    const post = MeshBuilder.CreateCylinder(`torchPost${i}`, { height: 1.5, diameter: 0.14, tessellation: 6 }, scene);
    post.position.set(x, 0.75, z); post.material = woodMat; meshes.push(post);
    const flame = MeshBuilder.CreatePlane(`torchFlame${i}`, { size: 0.75 }, scene);
    flame.position.set(x, 1.65, z); flame.billboardMode = 7; flame.material = flameMat; flame.isPickable = false;
    meshes.push(flame); flames.push(flame);
    addHalo(x, 1.65, z, 2.5);
  });

  // lanternes : intensité qui monte la nuit (nightRef) + scintillement
  updaters.push((_dt, now) => {
    for (let i = 0; i < lights.length; i++) {
      const flicker = reducedMotion ? 1 : 0.9 + Math.sin(now / 180 + i) * 0.12;
      lights[i].intensity = (0.32 + nightRef.v * 1.15) * flicker;
    }
  });
  if (!reducedMotion) {
    updaters.push((_dt, now) => {
      flames.forEach((f, i) => {
        const s = 0.92 + Math.sin(now / 120 + i) * 0.1 + Math.sin(now / 47 + i * 2) * 0.05;
        f.scaling.set(s, s * 1.15, s);
      });
    });
  } else {
    for (const f of flames) f.scaling.set(1, 1.1, 1);
  }

  void radius;
  return { meshes, lights, updaters, halos };
}

function waterDiscMat(scene: Scene): StandardMaterial {
  const m = new StandardMaterial('wellWaterMat', scene);
  m.diffuseColor = new Color3(0.12, 0.3, 0.45);
  m.emissiveColor = new Color3(0.05, 0.14, 0.2);
  m.specularColor = new Color3(0.3, 0.35, 0.4);
  m.freeze();
  return m;
}
