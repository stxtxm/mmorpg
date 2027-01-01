// Sol et eau de l'île. Le terrain est maillé en dalles de 60 u, construites une seule fois et les plus proches d'abord
// (world.ts) ; l'eau est maillée sur les mêmes sommets, donc la rive suit exactement le sol. Les matériaux ajoutent aux
// shaders de Babylon quatre textures de détail fondues par pixel, les routes, l'ombre au pied des arbres et les vagues.

import type { Scene } from '@babylonjs/core/scene';
import { Constants } from '@babylonjs/core/Engines/constants';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Material } from '@babylonjs/core/Materials/material';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { biomeMix, deckHeight, groundLook, reliefHeight, type GroundLook } from './biomes';
import { CAMPS, HAMLETS, OUTPOSTS, PATHS, POIS, WATER_LEVEL } from './geography';
import { decorKit } from './decor';
import { ShaderPatch } from './shader-patch';
import { hash2, hypot, paintOnce, smoothNoise, smoothstep } from './textures';

/** Demi-côté du carré maillé : l'île et ses hauts-fonds ; au-delà, seulement la surface de la mer. */
export const TERRAIN_HALF = 330;
export const TILE = 60;
const TILES = (2 * TERRAIN_HALF) / TILE;
const MASK = 1024; // texture des routes et des ombres : 0,64 u par texel, adoucie par le bruit du shader
const WADE = 0.8; // profondeur où l'on a pied : on patauge, on ne marche pas au fond

export interface TerrainTile {
  x: number; z: number;
  /** Anneau de mer jusqu'à l'horizon, sans sol. */
  sea?: true;
  /** Calcule relief et teintes par étapes d'une milliseconde ou deux ; `build` n'a plus ensuite qu'à mailler. */
  warm(): Generator<void>;
  build(): Mesh[];
}
export interface Terrain {
  tiles: TerrainTile[];
  /** Hauteur du sol maillé, sans les planchers ni l'eau. */
  groundAt(x: number, z: number): number;
  /** Hauteur où poser les pieds : sol, planchers, et jamais plus bas que la taille dans l'eau. */
  heightAt(x: number, z: number): number;
  /** Teinte et matière du sol au sommet le plus proche. */
  lookAt(x: number, z: number): GroundLook;
  /** Assombrit le sol au pied d'un arbre ou d'un mur, ou l'éclaire la nuit sous une lampe ; `flushMask` l'envoie. */
  shade(x: number, z: number, r: number, strength: number): void;
  light(x: number, z: number, r: number): void;
  flushMask(): void;
  dispose(): void;
}

/**
 * Textures de détail du sol en une seule (R herbe, G terre, B roche, A sable et neige), en niveaux de gris : la teinte
 * vient des sommets. Sans couture, éclairées d'en haut à gauche comme peintes à la main.
 */
export function paintGroundLayers(size: number, seed: number): Uint8Array {
  const px = new Float32Array(size * size * 4);
  const cells = 7;
  const seeds = Array.from({ length: cells * cells }, (_, k) => {
    const wx = Math.floor(k / cells), wy = k % cells, a = hash2(wx, wy, seed + 5) * 6.283;
    return { x: hash2(wx, wy, seed), y: hash2(wx, wy, seed + 9), c: Math.cos(a), s: Math.sin(a) };
  });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, i = (y * size + x) * 4;
      const n = (f: number, s: number): number => smoothNoise(u * f, v * f, seed + s, f);
      const cloud = n(4, 1) * 0.5 + n(10, 2) * 0.3 + n(26, 3) * 0.2;
      const grain = n(size / 2, 4) - 0.5;
      px[i] = 0.4 + (cloud - 0.5) * 0.36 + grain * 0.1;
      px[i + 1] = 0.5 + (n(6, 5) * 0.55 + n(17, 6) * 0.45 - 0.5) * 0.5 + grain * 0.2;
      // Roche : éclats (cellules de Voronoï) inclinés, cernés de fissures
      let f1 = 9, f2 = 9, tone = 0;
      const cx = Math.floor(u * cells), cy = Math.floor(v * cells);
      const jx = u * cells + (n(9, 7) - 0.5) * 1.1, jy = v * cells + (n(9, 8) - 0.5) * 1.1;
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          const q = seeds[((cx + a + cells) % cells) * cells + (cy + b + cells) % cells];
          const dx = cx + a + q.x - jx, dy = cy + b + q.y - jy, d = Math.sqrt(dx * dx + dy * dy * 2.25);
          if (d < f1) { f2 = f1; f1 = d; tone = (q.c * dx + q.s * dy) * 0.95 + (dy - dx) * 0.3; } else if (d < f2) f2 = d;
        }
      }
      const crack = smoothstep(0.09, 0, f2 - f1) * smoothstep(0.42, 0.62, n(11, 12)) * 0.6; // fissures brisées : pas un dallage
      px[i + 2] = (0.52 + tone * 0.34 + (cloud - 0.5) * 0.5 + (n(40, 13) - 0.5) * 0.16 + grain * 0.12) * (1 - crack);
      px[i + 3] = 0.56 + Math.sin((v * 13 + cloud * 2.4) * Math.PI * 2) * 0.045 + (n(9, 11) - 0.5) * 0.14 + grain * 0.1;
    }
  }
  const put = (x: number, y: number, ch: number, value: number, k: number): void => {
    const i = ((((y | 0) % size) + size) % size * size + (((x | 0) % size) + size) % size) * 4 + ch;
    px[i] += (value - px[i]) * k;
  };
  // Brins d'herbe : base sombre, pointe claire, posés les uns sur les autres
  const blades = Math.round((size * size) / 95);
  for (let i = 0; i < blades; i++) {
    const x0 = hash2(i, 1, seed) * size, y0 = hash2(i, 2, seed) * size;
    const len = size * (0.022 + hash2(i, 3, seed) * 0.034), lean = (hash2(i, 4, seed) - 0.5) * 1.5, tone = hash2(i, 5, seed) * 0.26;
    for (let s = 0; s <= len; s++) {
      const t = s / len;
      const w = (1 - t) * size * 0.0042 + 0.5;
      for (let o = -w; o <= w; o++) put(x0 + lean * t * t * len + o, y0 + s, 0, 0.2 + tone + 0.5 * t, 0.75);
    }
  }
  // Cailloux de la terre : clairs en haut à gauche, ombre portée en bas à droite
  for (let i = 0; i < 230; i++) {
    const x0 = hash2(i, 11, seed) * size, y0 = hash2(i, 12, seed) * size, r = size * (0.004 + hash2(i, 13, seed) ** 3 * 0.015);
    for (let y = -r - 2; y <= r + 2; y++) {
      for (let x = -r - 2; x <= r + 2; x++) {
        if (hypot(x - 1.5, y + 1.5) < r) put(x0 + x, y0 + y, 1, 0.2, 0.5);
        if (hypot(x, y) < r) put(x0 + x, y0 + y, 1, 0.62 + ((x - y) / r) * -0.16 + hash2(i, 14, seed) * 0.1, 0.9);
      }
    }
  }
  return Uint8Array.from(px, (v) => Math.max(0, Math.min(255, v * 255)));
}

/** Normales de vaguelettes sans couture (XY dans RG). */
function paintRipples(size: number): Uint8Array {
  const h = (x: number, y: number): number => {
    const u = x / size, v = y / size;
    return smoothNoise(u * 7, v * 7, 3, 7) * 0.5 + smoothNoise(u * 15, v * 15, 4, 15) * 0.3 + smoothNoise(u * 34, v * 34, 5, 34) * 0.2;
  };
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = h(x, y), i = (y * size + x) * 4;
      out[i] = 128 + Math.max(-127, Math.min(127, (h(x + 1, y) - c) * size * 7));
      out[i + 1] = 128 + Math.max(-127, Math.min(127, (h(x, y + 1) - c) * size * 7));
      out[i + 2] = c * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

/** Marques du sol, centrées sur l'île : R terre battue, G ombre, B lumière des lampes, A pavés. */
function paintMask(seed: number): Uint8Array {
  const data = new Uint8Array(MASK * MASK * 4);
  const scale = MASK / (2 * TERRAIN_HALF);
  const each = (x0: number, z0: number, x1: number, z1: number, f: (x: number, z: number) => number, ch = 0): void => {
    const lo = (v: number): number => Math.max(0, Math.floor((v + TERRAIN_HALF) * scale)), hi = (v: number): number => Math.min(MASK - 1, Math.ceil((v + TERRAIN_HALF) * scale));
    for (let j = lo(z0); j <= hi(z1); j++) {
      for (let i = lo(x0); i <= hi(x1); i++) {
        const v = f((i + 0.5) / scale - TERRAIN_HALF, (j + 0.5) / scale - TERRAIN_HALF) * 255;
        const k = (j * MASK + i) * 4 + ch;
        if (v > data[k]) data[k] = v;
      }
    }
  };
  const wobble = (x: number, z: number): number => (smoothNoise(x * 0.35, z * 0.35, seed + 51) - 0.5) * 1.5;
  for (const line of PATHS) {
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1], [bx, bz] = line[i];
      const vx = bx - ax, vz = bz - az, len2 = vx * vx + vz * vz;
      each(Math.min(ax, bx) - 4, Math.min(az, bz) - 4, Math.max(ax, bx) + 4, Math.max(az, bz) + 4, (x, z) => {
        const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / len2));
        return 1 - smoothstep(0.9, 2.7, hypot(x - ax - t * vx, z - az - t * vz) + wobble(x, z));
      });
    }
  }
  const yard = (x0: number, z0: number, r: number, k: number): void => each(x0 - r - 2, z0 - r - 2, x0 + r + 2, z0 + r + 2,
    (x, z) => k * (1 - smoothstep(r * 0.45, r, hypot(x - x0, z - z0) + wobble(x, z) * 1.6)));
  // Place et avenues du village, place des hameaux : pavés, usés sur les bords
  each(-18, -18, 18, 18, (x, z) => {
    const d = hypot(x, z), edge = wobble(x, z) * 0.5;
    return Math.max(1 - smoothstep(3.4, 4.6, d + edge), d < 16.5 ? 1 - smoothstep(0.9, 1.8, Math.min(Math.abs(x), Math.abs(z)) + edge) : 0);
  }, 3);
  for (const h of HAMLETS) each(h.x - 9, h.z - 9, h.x + 9, h.z + 9, (x, z) => 0.8 * (1 - smoothstep(2.4, 5.2, hypot(x - h.x, z - h.z) + wobble(x, z))), 3);
  for (const o of OUTPOSTS) yard(o.x, o.z, 5.5, 0.9);
  for (const p of POIS) if (p.kind !== 'pont' && p.kind !== 'ponton' && p.kind !== 'statue' && p.kind !== 'epave') yard(p.x, p.z, 5, 0.75);
  for (const c of CAMPS) yard(c.x, c.z, c.r * 0.6, 0.55);
  for (const h of HAMLETS) { yard(h.x, h.z, 8, 0.95); for (const b of h.houses) yard(b.x, b.z, b.r + 2.2, 0.8); }
  return data;
}

const GROUND_VERTEX = { CUSTOM_VERTEX_DEFINITIONS: 'attribute vec3 splat; varying vec3 vSplat;', CUSTOM_VERTEX_MAIN_END: 'vSplat = splat;' };
const GROUND_FRAGMENT = {
  CUSTOM_FRAGMENT_DEFINITIONS: 'varying vec3 vSplat; float lampGlow = 0.0;',
  CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `{
    vec2 gp = vPositionW.xz;
    vec4 near = texture2D(groundLayers, gp * 0.145);
    vec4 wide = texture2D(groundLayers, gp.yx * 0.031 + 0.31);
    vec4 l = near * 0.72 + wide * 0.28;
    vec3 an = abs(normalW);
    float steep = smoothstep(0.2, 0.45, 1.0 - an.y); // parois : la roche se projette de côté, sans s'étirer
    l.b = mix(l.b, (texture2D(groundLayers, vPositionW.zy * 0.11).b * an.x + texture2D(groundLayers, vPositionW.xy * 0.11).b * an.z) / (an.x + an.z + 0.001), steep);
    vec4 mask = texture2D(groundMask, gp * ${(1 / (2 * TERRAIN_HALF)).toFixed(8)} + 0.5);
    float road = smoothstep(0.3, 0.62, mask.r + (l.g - 0.5) * 0.55);
    float rock = clamp(vSplat.y + smoothstep(0.13, 0.3, 1.0 - normalW.y + (wide.b - 0.5) * 0.12), 0.0, 1.0) * (1.0 - road);
    float fine = vSplat.z * (1.0 - rock);
    float dirt = clamp(max(vSplat.x, road), 0.0, 1.0) * (1.0 - rock) * (1.0 - fine);
    vec4 w = vec4(max(0.0, 1.0 - rock - fine - dirt), dirt, rock, fine) * (0.25 + l);
    w = w * w; w /= w.x + w.y + w.z + w.w + 0.0001;
    float d = dot(w, l);
    vec3 c = mix(baseColor.rgb, vec3(0.5, 0.485, 0.46), w.z * (1.0 - vSplat.y) * 0.8);
    c = mix(c, mix(vec3(0.5, 0.395, 0.265), c, 0.22), road * 0.92);
    c *= mix(vec3(0.5, 0.56, 0.68), vec3(1.5, 1.44, 1.26), d);
    c *= 0.86 + 0.28 * wide.a;
    float slab = texture2D(paving, gp * 0.34).g; // les joints laissent voir l'herbe et la terre
    c = mix(c, vec3(0.62, 0.59, 0.54) * mix(vec3(0.4, 0.45, 0.56), vec3(1.5, 1.45, 1.3), slab), smoothstep(0.3, 0.62, mask.a + (l.g - 0.5) * 0.7) * smoothstep(0.2, 0.36, slab));
    lampGlow = mask.b;
    baseColor.rgb = c * (1.0 - 0.55 * mask.g);
  }`,
  // Le StandardMaterial plafonne la lumière à 1 : éclairé à moitié puis remonté ici, le relief garde ses contrastes.
  CUSTOM_FRAGMENT_BEFORE_FOG: 'color.rgb = color.rgb * 1.55 + baseColor.rgb * vec3(1.5, 0.86, 0.38) * lampGlow * uNight;',
};

/** `depth` : profondeur, et part de marais (eau trouble, sans écume). */
const WATER_VERTEX = { CUSTOM_VERTEX_DEFINITIONS: 'attribute vec2 depth; varying vec2 vDepth;', CUSTOM_VERTEX_MAIN_END: 'vDepth = depth;' };
const WATER_FRAGMENT = {
  CUSTOM_FRAGMENT_DEFINITIONS: 'varying vec2 vDepth;',
  CUSTOM_FRAGMENT_BEFORE_LIGHTS: `{
    vec2 p = vPositionW.xz; float t = uWater.x;
    vec3 a = texture2D(ripples, p * 0.13 + vec2(t * 0.021, t * 0.013)).xyz * 2.0 - 1.0;
    vec3 b = texture2D(ripples, p.yx * 0.047 + vec2(-t * 0.008, t * 0.011)).xyz * 2.0 - 1.0;
    float calm = 1.0 / (1.0 + 0.0006 * dot(vPositionW - vEyePosition.xyz, vPositionW - vEyePosition.xyz));
    normalW = normalize(vec3((a.x + b.x) * 0.3 * calm, 1.0, (a.y + b.y) * 0.3 * calm));
    float d = max(vDepth.x - texture2D(ripples, p * 0.041).z * 0.34 + 0.08, 0.0); // rive irrégulière, pas les facettes du maillage
    float fres = pow(1.0 - max(dot(viewDirectionW, normalW), 0.0), 3.0);
    float bog = vDepth.y, murk = 1.0 - exp(-d * (1.15 + 2.5 * bog));
    vec3 c = mix(mix(vec3(0.36, 0.56, 0.47), vec3(0.055, 0.25, 0.33), murk), mix(vec3(0.33, 0.34, 0.17), vec3(0.09, 0.13, 0.07), murk), bog);
    c = mix(c, uSkyLow * 0.95, (0.1 + 0.75 * fres) * (1.0 - 0.35 * bog));
    float swash = d + a.z * 0.16 + sin(t * 0.9 + b.z * 5.0) * 0.05;
    float foam = smoothstep(0.26, 0.02, swash) * 0.6 + smoothstep(0.09, 0.0, abs(swash - 0.46 - b.z * 0.16)) * 0.22 * (0.5 + a.x);
    baseColor.rgb = mix(c, vec3(0.95, 0.98, 1.0), clamp(foam * (1.0 - 0.85 * bog), 0.0, 1.0));
    alpha = smoothstep(0.0, 0.16, d) * mix(0.66, 0.97, murk);
  }`,
  CUSTOM_FRAGMENT_BEFORE_FOG: 'color.rgb *= 1.7;',
};

export function createTerrain(scene: Scene, opts: { seed: number; cell: number; reducedMotion?: boolean }): Terrain {
  const { seed, cell } = opts;
  const per = TILE / cell; // cellules par côté de dalle
  const n = TILES * per + 1;
  const heights = new Float32Array(n * n).fill(NaN);
  const looks = new Float32Array(n * n * 6); // rgb, terre, roche, grain fin
  const heightOf = (i: number, j: number): number => {
    const a = i < 0 ? 0 : i >= n ? n - 1 : i, b = j < 0 ? 0 : j >= n ? n - 1 : j;
    const k = b * n + a;
    let h = heights[k];
    if (Number.isNaN(h)) h = heights[k] = reliefHeight(a * cell - TERRAIN_HALF, b * cell - TERRAIN_HALF, seed);
    return h;
  };
  const groundAt = (x: number, z: number): number => {
    const gx = (x + TERRAIN_HALF) / cell, gz = (z + TERRAIN_HALF) / cell;
    const i = Math.floor(gx), j = Math.floor(gz), tx = gx - i, tz = gz - j;
    return (heightOf(i, j) * (1 - tx) + heightOf(i + 1, j) * tx) * (1 - tz) + (heightOf(i, j + 1) * (1 - tx) + heightOf(i + 1, j + 1) * tx) * tz;
  };

  /** Indice du sommet (i, j) dans `looks`, calculé au premier usage (le vert n'est jamais nul). */
  const lookOf = (i: number, j: number): number => {
    const k = (j * n + i) * 6;
    if (looks[k + 1] === 0) {
      const l = groundLook(i * cell - TERRAIN_HALF, j * cell - TERRAIN_HALF, heightOf(i, j), seed);
      looks.set([...l.rgb, l.dirt, l.rock, l.fine], k);
    }
    return k;
  };

  const fine = cell < 2.5;
  const px = fine ? 512 : 256;
  const layers = RawTexture.CreateRGBATexture(paintOnce(`sol:${px}`, () => paintGroundLayers(px, seed)), px, px, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
  layers.wrapU = layers.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
  layers.anisotropicFilteringLevel = fine ? 8 : 2;
  const maskData = paintOnce('marques', () => paintMask(seed)).slice(); // les ombres et lumières s'y ajoutent
  const mask = RawTexture.CreateRGBATexture(maskData, MASK, MASK, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
  mask.wrapU = mask.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;

  const groundMat = new StandardMaterial('terrainMat', scene);
  groundMat.diffuseColor = new Color3(0.5, 0.5, 0.5);
  groundMat.specularColor = Color3.Black();
  const kit = decorKit(scene);
  new ShaderPatch(groundMat, {
    name: 'GroundPatch', textures: { groundLayers: layers, groundMask: mask, paving: kit.layers }, attributes: ['splat'], vertex: GROUND_VERTEX, fragment: GROUND_FRAGMENT,
    uniforms: [{ name: 'uNight', size: 1, type: 'float' }],
    bind: (ubo) => ubo.updateFloat('uNight', smoothstep(0.18, 0.72, kit.night.v)),
  });
  groundMat.freeze();

  const ripples = RawTexture.CreateRGBATexture(paintOnce('vagues', () => paintRipples(256)), 256, 256, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
  ripples.wrapU = ripples.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
  const waterMat = new StandardMaterial('waterMat', scene);
  waterMat.diffuseColor = new Color3(0.42, 0.42, 0.42);
  waterMat.specularColor = new Color3(0.9, 0.86, 0.74);
  waterMat.specularPower = 180;
  waterMat.transparencyMode = Material.MATERIAL_ALPHABLEND;
  const start = performance.now();
  new ShaderPatch(waterMat, {
    name: 'WaterPatch', textures: { ripples }, attributes: ['depth'], vertex: WATER_VERTEX, fragment: WATER_FRAGMENT,
    uniforms: [{ name: 'uWater', size: 4, type: 'vec4' }, { name: 'uSkyLow', size: 3, type: 'vec3' }],
    bind: (ubo, s) => {
      ubo.updateFloat4('uWater', opts.reducedMotion ? 0 : (performance.now() - start) / 1000, 0, 0, 0);
      ubo.updateColor3('uSkyLow', s.fogColor);
    },
  });

  const made: Mesh[] = [];
  const surface = (name: string, pos: number[] | Float32Array, normals: number[] | Float32Array, idx: number[], mat: StandardMaterial): Mesh => {
    const mesh = new Mesh(name, scene);
    const data = new VertexData();
    data.positions = pos; data.normals = normals; data.indices = idx;
    data.applyToMesh(mesh);
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
    mesh.doNotSyncBoundingInfo = true;
    made.push(mesh);
    return mesh;
  };

  const build = (tx: number, tz: number): Mesh[] => {
    const m = per + 1, i0 = tx * per, j0 = tz * per;
    const pos = new Float32Array(m * m * 3), nor = new Float32Array(m * m * 3), col = new Float32Array(m * m * 4), splat = new Float32Array(m * m * 3);
    let low = Infinity, high = -Infinity;
    for (let j = 0, v = 0; j < m; j++) {
      for (let i = 0; i < m; i++, v++) {
        const gi = i0 + i, gj = j0 + j, h = heightOf(gi, gj);
        const x = gi * cell - TERRAIN_HALF, z = gj * cell - TERRAIN_HALF;
        low = Math.min(low, h); high = Math.max(high, h);
        pos[v * 3] = x; pos[v * 3 + 1] = h; pos[v * 3 + 2] = z;
        const nx = (heightOf(gi - 1, gj) - heightOf(gi + 1, gj)) / (2 * cell), nz = (heightOf(gi, gj - 1) - heightOf(gi, gj + 1)) / (2 * cell);
        const l = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
        nor[v * 3] = nx * l; nor[v * 3 + 1] = l; nor[v * 3 + 2] = nz * l;
        const k = lookOf(gi, gj);
        for (let c = 0; c < 3; c++) { col[v * 4 + c] = looks[k + c]; splat[v * 3 + c] = looks[k + 3 + c]; }
        col[v * 4 + 3] = 1;
      }
    }
    // La diagonale de chaque maille suit le relief ; l'eau reprend la même, pour que la rive tombe juste.
    const quad = (idx: number[], a: number, b: number, c: number, d: number, slash: boolean): void => {
      if (slash) idx.push(a, b, d, a, d, c); else idx.push(a, b, c, b, d, c);
    };
    const H = (v: number): number => pos[v * 3 + 1];
    const slash = (a: number, b: number, c: number, d: number): boolean => Math.abs(H(a) - H(d)) < Math.abs(H(b) - H(c));
    const idx: number[] = [];
    const wet = new Map<number, number>();
    const wPos: number[] = [], wNor: number[] = [], wDepth: number[] = [], wIdx: number[] = [];
    const drop = (v: number): number => {
      let k = wet.get(v);
      if (k === undefined) {
        k = wet.size;
        wet.set(v, k);
        wPos.push(pos[v * 3], WATER_LEVEL, pos[v * 3 + 2]); wNor.push(0, 1, 0); wDepth.push(WATER_LEVEL - H(v), biomeMix(pos[v * 3], pos[v * 3 + 2]).marais);
      }
      return k;
    };
    for (let j = 0; j < per; j++) {
      for (let i = 0; i < per; i++) {
        const a = j * m + i, b = a + 1, c = a + m, d = c + 1;
        const s = slash(a, b, c, d);
        quad(idx, a, b, c, d, s);
        if (Math.min(H(a), H(b), H(c), H(d)) < WATER_LEVEL) quad(wIdx, drop(a), drop(b), drop(c), drop(d), s);
      }
    }
    const out: Mesh[] = [];
    if (high > WATER_LEVEL - 5) { // sous 5 u d'eau, le fond ne se voit plus
      const ground = surface(`terrain_${tx}_${tz}`, pos, nor, idx, groundMat);
      ground.setVerticesData(VertexBuffer.ColorKind, col);
      ground.setVerticesData('splat', splat, false, 3);
      ground.receiveShadows = true;
      out.push(ground);
    }
    if (wIdx.length > 0) {
      const water = surface(`water_${tx}_${tz}`, wPos, wNor, wIdx, waterMat);
      water.setVerticesData('depth', wDepth, false, 2);
      out.push(water);
    }
    return out;
  };

  function* warm(tx: number, tz: number): Generator<void> {
    for (let j = 0; j <= per; j += 5) {
      for (let k = j; k < Math.min(j + 5, per + 1); k++) for (let i = 0; i <= per; i++) lookOf(tx * per + i, tz * per + k);
      yield;
    }
  }

  const tiles: TerrainTile[] = [];
  for (let tz = 0; tz < TILES; tz++) {
    for (let tx = 0; tx < TILES; tx++) tiles.push({ x: (tx + 0.5) * TILE - TERRAIN_HALF, z: (tz + 0.5) * TILE - TERRAIN_HALF, warm: () => warm(tx, tz), build: () => build(tx, tz) });
  }
  // La mer jusqu'à l'horizon : huit grands carrés autour du terrain
  tiles.push({
    x: 0, z: 0, sea: true,
    *warm() { /* rien à calculer */ },
    build: () => {
      const e = [-900, -TERRAIN_HALF, TERRAIN_HALF, 900];
      const pos: number[] = [], nor: number[] = [], depth: number[] = [], idx: number[] = [];
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { pos.push(e[i], WATER_LEVEL, e[j]); nor.push(0, 1, 0); depth.push(8, 0); }
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) if (i !== 1 || j !== 1) { const a = j * 4 + i; idx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4); }
      const sea = surface('sea', pos, nor, idx, waterMat);
      sea.setVerticesData('depth', depth, false, 2);
      return [sea];
    },
  });

  /** Tache ronde et douce dans un canal du masque ; les taches s'ajoutent. */
  const stamp = (x: number, z: number, r: number, strength: number, ch: number): void => {
    const scale = MASK / (2 * TERRAIN_HALF), ci = (x + TERRAIN_HALF) * scale, cj = (z + TERRAIN_HALF) * scale, rr = r * scale;
    for (let j = Math.max(0, Math.floor(cj - rr)); j <= Math.min(MASK - 1, cj + rr); j++) {
      for (let i = Math.max(0, Math.floor(ci - rr)); i <= Math.min(MASK - 1, ci + rr); i++) {
        const k = 1 - hypot(i + 0.5 - ci, j + 0.5 - cj) / rr, p = (j * MASK + i) * 4 + ch;
        if (k > 0) maskData[p] = Math.min(255, maskData[p] + k * strength * 255);
      }
    }
  };

  return {
    tiles,
    groundAt,
    heightAt: (x, z) => Math.max(groundAt(x, z), deckHeight(x, z), WATER_LEVEL - WADE),
    lookAt: (x, z) => {
      const near = (v: number): number => Math.max(0, Math.min(n - 1, Math.round((v + TERRAIN_HALF) / cell)));
      const k = lookOf(near(x), near(z));
      return { rgb: [looks[k], looks[k + 1], looks[k + 2]], dirt: looks[k + 3], rock: looks[k + 4], fine: looks[k + 5] };
    },
    shade: (x, z, r, strength) => stamp(x, z, r, strength, 1),
    light: (x, z, r) => stamp(x, z, r, 1, 2),
    flushMask: () => mask.update(maskData),
    dispose: () => { for (const m of made) m.dispose(); groundMat.dispose(); layers.dispose(); mask.dispose(); waterMat.dispose(false, true); }, // les pavés appartiennent au bâti
  };
}
