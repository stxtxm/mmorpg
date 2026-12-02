// Monde 3D stylisé type World of Warcraft (procédural, AUCUN asset externe requis).
// Terrain heightmap + vertex colors, eau, végétation INSTANCIÉE (perf), village, chemins, ciel, éclairage + ombres + fog.
// Vérifié via tsc + build (pas de rendu visuel ici).

import {
  Scene,
  MeshBuilder,
  PBRMaterial,
  StandardMaterial,
  Color3,
  VertexBuffer,
  ShadowGenerator,
  type AbstractMesh,
} from '@babylonjs/core';

export interface WorldOptions {
  radius?: number;
  seed?: number;
  reducedMotion?: boolean;
  lowPerf?: boolean;
  shadows?: ShadowGenerator;
}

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
function fbm(x: number, y: number, seed: number, octaves = 4): number {
  let v = 0, amp = 0.5, freq = 1, sum = 0;
  for (let i = 0; i < octaves; i++) { v += smoothNoise(x * freq, y * freq, seed + i) * amp; sum += amp; amp *= 0.5; freq *= 2; }
  return v / sum;
}

export function terrainHeight(x: number, z: number, seed: number, radius: number): number {
  // collines douces + clairière centrale plate (village + spawn)
  const d = Math.hypot(x, z) / radius;
  const hills = (fbm(x * 0.02 + 100, z * 0.02 + 100, seed) - 0.5) * 8;
  const flatCenter = 1 - Math.min(1, d * 1.4); // centre plat
  const h = hills * (1 - flatCenter * 0.85);
  return Math.max(0, h);
}

export function buildWoWWorld(scene: Scene, opts: WorldOptions = {}): { rootMeshes: AbstractMesh[]; radius: number; waterLevel: number } {
  const radius = opts.radius ?? 60;
  const seed = opts.seed ?? 1337;
  const shadows = opts.shadows;
  const lowPerf = opts.lowPerf ?? false;
  const rootMeshes: AbstractMesh[] = [];
  const waterLevel = -0.3;

  // --- TERRAIN procédural (subdivisions + heightmap + vertex colors) ---
  const subdiv = lowPerf ? 32 : 48; // simplifié / pas gourmand
  const ground = MeshBuilder.CreateGround('terrain', { width: radius * 2, height: radius * 2, subdivisions: subdiv }, scene);
  const pos = ground.getVerticesData(VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  const grass = new Color3(0.22, 0.42, 0.18);
  const grassDark = new Color3(0.14, 0.30, 0.12);
  const sand = new Color3(0.55, 0.48, 0.32);
  const rock = new Color3(0.35, 0.35, 0.38);
  const snow = new Color3(0.85, 0.88, 0.9);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], z = pos[i + 2];
    const h = terrainHeight(x, z, seed, radius);
    pos[i + 1] = h;
    const d = Math.hypot(x, z) / radius;
    let c: Color3;
    if (h < 0.4) c = sand;                 // plage
    else if (h > 5.5) c = snow;            // sommet
    else if (h > 3.5) c = rock;            // roche
    else c = h < 1.2 ? grass : grassDark;  // herbe
    // légère variation
    const v = (hash2(Math.floor(x), Math.floor(z), seed) - 0.5) * 0.06;
    colors.push(clamp01(c.r + v), clamp01(c.g + v), clamp01(c.b + v), 1);
    void d;
  }
  ground.setVerticesData(VertexBuffer.PositionKind, pos);
  ground.setVerticesData(VertexBuffer.ColorKind, colors);
  ground.createNormals(true);
  const groundMat = new StandardMaterial('terrainMat', scene);
  groundMat.diffuseColor = Color3.White();
  groundMat.specularColor = new Color3(0.05, 0.05, 0.05);
    ground.material = groundMat;
  ground.receiveShadows = true;
  ground.useVertexColors = true;
  rootMeshes.push(ground);

  // --- EAU (plan réfléchissant stylisé) ---
  const water = MeshBuilder.CreateGround('water', { width: radius * 2 + 20, height: radius * 2 + 20, subdivisions: 1 }, scene);
  water.position.y = waterLevel;
  const waterMat = new PBRMaterial('waterMat', scene);
  waterMat.albedoColor = new Color3(0.05, 0.18, 0.28);
  waterMat.metallic = 0.1;
  waterMat.roughness = 0.15;
  waterMat.alpha = 0.78;
  waterMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  water.material = waterMat;
  water.isPickable = false;
  rootMeshes.push(water);

  // --- CIEL simple (dôme inversé) + couleur de fond WoW ---
  const sky = MeshBuilder.CreateSphere('sky', { diameter: radius * 6, segments: 16, sideOrientation: 1 }, scene);
  const skyMat = new StandardMaterial('skyMat', scene);
  skyMat.emissiveColor = new Color3(0.45, 0.62, 0.85);
  skyMat.disableLighting = true;
  skyMat.backFaceCulling = false;
  sky.material = skyMat;
  sky.infiniteDistance = true;
  sky.isPickable = false;
  sky.applyFog = false;
  rootMeshes.push(sky);

  // --- CHEMINS (sable) dans la clairière ---
  const pathMat = new StandardMaterial('pathMat', scene);
  pathMat.diffuseColor = new Color3(0.5, 0.42, 0.28);
  for (const [w, d, x, z] of [[3, radius, 0, 0], [radius, 3, 0, 0]] as const) {
    const p = MeshBuilder.CreateBox('path', { width: w, height: 0.05, depth: d }, scene);
    p.position.set(x, 0.06, z);
    p.material = pathMat;
    p.isPickable = false;
    rootMeshes.push(p);
  }

  // --- VÉGÉTATION instanciée (perf) : arbres + rochers ---
  const treeCount = lowPerf ? 24 : 48; // végétation allégée
  rootMeshes.push(...scatterTrees(scene, radius, seed, treeCount, shadows));
  rootMeshes.push(...scatterRocks(scene, radius, seed, lowPerf ? 12 : 24, shadows));

  // --- VILLAGE WoW simple dans la clairière ---
  rootMeshes.push(...buildVillage(scene, shadows));

  return { rootMeshes, radius, waterLevel };
}

function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }

function scatterTrees(scene: Scene, radius: number, seed: number, count: number, shadows?: ShadowGenerator): AbstractMesh[] {
  const trunk = MeshBuilder.CreateCylinder('treeTrunk', { height: 1.6, diameterTop: 0.25, diameterBottom: 0.4, tessellation: 6 }, scene);
  const canopy = MeshBuilder.CreateSphere('treeCanopy', { diameter: 2.2, segments: 8 }, scene);
  canopy.position.y = 1.6;
  const trunkMat = new PBRMaterial('trunkMat', scene); trunkMat.albedoColor = new Color3(0.35, 0.22, 0.12); trunkMat.roughness = 1;
  const leafMat = new PBRMaterial('leafMat', scene); leafMat.albedoColor = new Color3(0.12, 0.32, 0.13); leafMat.roughness = 0.9;
  trunk.material = trunkMat; canopy.material = leafMat;
  trunk.isVisible = false; canopy.isVisible = false;

  const trunks: AbstractMesh[] = [trunk]; const canopies: AbstractMesh[] = [canopy];
  let n = 0;
  for (let i = 0; i < count * 3 && n < count; i++) {
    const a = hash2(i, 1, seed) * Math.PI * 2;
    const r = 12 + hash2(i, 2, seed) * (radius - 14);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 8 && Math.abs(z) < 8) continue;
    const y = terrainHeight(x, z, seed, radius);
    const s = 0.7 + hash2(i, 3, seed) * 0.8;
    const ang = hash2(i, 4, seed) * Math.PI * 2;
    const t = trunk.createInstance(`treeT${n}`); t.position.set(x, y, z); t.scaling.setAll(s); t.rotation.y = ang;
    const c = canopy.createInstance(`treeC${n}`); c.position.set(x, y, z); c.scaling.setAll(s); c.rotation.y = ang;
    trunks.push(t); canopies.push(c); n++;
  }
  if (shadows) { shadows.addShadowCaster(trunk); shadows.addShadowCaster(canopy); trunks.forEach((m) => shadows.addShadowCaster(m)); canopies.forEach((m) => shadows.addShadowCaster(m)); }
  return [...trunks, ...canopies];
}

function scatterRocks(scene: Scene, radius: number, seed: number, count: number, shadows?: ShadowGenerator): AbstractMesh[] {
  const rock = MeshBuilder.CreateSphere('rock', { diameter: 1, segments: 6 }, scene);
  const mat = new PBRMaterial('rockMat', scene); mat.albedoColor = new Color3(0.4, 0.4, 0.42); mat.roughness = 1;
  rock.material = mat; rock.isVisible = false;
  const out: AbstractMesh[] = [rock];
  let n = 0;
  for (let i = 0; i < count * 3 && n < count; i++) {
    const a = hash2(i + 99, 1, seed) * Math.PI * 2;
    const r = 10 + hash2(i + 99, 2, seed) * (radius - 12);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const y = terrainHeight(x, z, seed, radius);
    const s = 0.3 + hash2(i + 99, 3, seed) * 0.9;
    const inst = rock.createInstance(`rock${n}`); inst.position.set(x, y + 0.1, z); inst.scaling.set(s, s * 0.7, s); n++; out.push(inst);
  }
  if (shadows) out.forEach((m) => shadows.addShadowCaster(m));
  return out;
}

function buildVillage(scene: Scene, shadows?: ShadowGenerator): AbstractMesh[] {
  const out: AbstractMesh[] = [];
  const wallMat = new PBRMaterial('wallMat', scene); wallMat.albedoColor = new Color3(0.85, 0.78, 0.62); wallMat.roughness = 0.9;
  const roofMat = new PBRMaterial('roofMat', scene); roofMat.albedoColor = new Color3(0.45, 0.18, 0.12); roofMat.roughness = 0.8;
  const woodMat = new PBRMaterial('woodMat', scene); woodMat.albedoColor = new Color3(0.3, 0.2, 0.12); woodMat.roughness = 1;

  const houses: Array<[number, number, number]> = [[7, 0, 7], [-7, 0, 7], [7, 0, -7], [-7, 0, -7], [0, 0, 9], [9, 0, 0]];
  for (const [x, , z] of houses) {
    const w = 3, h = 2.4, d = 3;
    const body = MeshBuilder.CreateBox('house', { width: w, height: h, depth: d }, scene);
    body.position.set(x, h / 2, z); body.material = wallMat; body.receiveShadows = true; shadows?.addShadowCaster(body);
    const roof = MeshBuilder.CreateCylinder('roof', { height: 1.4, diameterBottom: w * 1.5, diameterTop: 0, tessellation: 4 }, scene);
    roof.rotation.y = Math.PI / 4; roof.position.set(x, h + 0.5, z); roof.material = roofMat; shadows?.addShadowCaster(roof);
    out.push(body, roof);
  }
  // puits au centre-ish + torche/lanterne
  const well = MeshBuilder.CreateCylinder('well', { height: 1, diameter: 1.4, tessellation: 12 }, scene);
  well.position.set(-3, 0.5, -3); well.material = woodMat; out.push(well);
  return out;
}
