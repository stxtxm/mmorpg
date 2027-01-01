// Utilitaires de bruit déterministe et générateur de textures peintes stylisées (DynamicTexture).
// Aucun asset externe ; les textures partagées sont mises en cache par Scene et libérées avec elle.

import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Constants } from '@babylonjs/core/Engines/constants';
import { Color3 } from '@babylonjs/core/Maths/math.color';

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** `Math.hypot` à deux nombres, dix fois plus vite et sans allocation : une dalle de monde en demande des dizaines de milliers. */
export function hypot(x: number, y: number): number { return Math.sqrt(x * x + y * y); }

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a || 1));
  return t * t * (3 - 2 * t);
}

export function hash2(x: number, y: number, seed: number): number {
  let h = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  h -= Math.floor(h);
  return h;
}

/** Générateur pseudo-aléatoire déterministe. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Tirage entier → [0, 1[ : sans sinus, dix fois plus rapide que `hash2` (le terrain en fait des millions). */
function latticeHash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 1911520717);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bruit de valeur. `period` (entier, en mailles) le fait se répéter : textures sans couture. */
export function smoothNoise(x: number, y: number, seed: number, period = 0): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const w = (v: number): number => (period ? ((v % period) + period) % period : v);
  const ax = w(x0), bx = w(x0 + 1), ay = w(y0), by = w(y0 + 1);
  const n00 = latticeHash(ax, ay, seed), n10 = latticeHash(bx, ay, seed);
  const n01 = latticeHash(ax, by, seed), n11 = latticeHash(bx, by, seed);
  return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
}

export function fbm(x: number, y: number, seed: number, octaves = 5): number {
  let v = 0, amp = 0.5, freq = 1, sum = 0;
  for (let i = 0; i < octaves; i++) {
    v += smoothNoise(x * freq, y * freq, seed + i) * amp;
    sum += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return v / sum;
}

const sceneTexCache = new WeakMap<Scene, Map<string, DynamicTexture>>();

const painted = new Map<string, Uint8Array>();
/** Image peinte une fois par session : changer de qualité reconstruit le monde sans repeindre ses textures. */
export function paintOnce(key: string, paint: () => Uint8Array): Uint8Array {
  let px = painted.get(key);
  if (!px) painted.set(key, px = paint());
  return px;
}

/** Récupère ou crée une texture partagée liée au cycle de vie de `scene`. */
export function cachedTexture(scene: Scene, key: string, builder: () => DynamicTexture): DynamicTexture {
  let map = sceneTexCache.get(scene);
  if (!map) {
    map = new Map<string, DynamicTexture>();
    sceneTexCache.set(scene, map);
  }
  const existing = map.get(key);
  if (existing && scene.textures.includes(existing)) return existing;
  const created = builder();
  map.set(key, created);
  return created;
}

export function newCanvasTexture(
  scene: Scene,
  name: string,
  size: number,
  alpha = false,
): { tex: DynamicTexture; ctx: CanvasRenderingContext2D } {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  tex.hasAlpha = alpha;
  if (!alpha) {
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
  }
  if (alpha) ctx.clearRect(0, 0, size, size);
  return { tex, ctx };
}

/** Pavés médiévaux arrondis avec joints chaleureux (place du village & chemins). */
export function cobbleTexture(scene: Scene, seed: number): DynamicTexture {
  return cachedTexture(scene, `cobble:${seed}`, () => {
    const size = 256;
    const { tex, ctx } = newCanvasTexture(scene, 'cobbleTex', size);
    ctx.fillStyle = '#5c5346';
    ctx.fillRect(0, 0, size, size);
    const rows = 8;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * 18;
      let x = -offset;
      while (x < size) {
        const w = 24 + hash2(r, Math.round(x), seed) * 20;
        const h = rowH - 5;
        const tone = 165 + hash2(r * 5, Math.round(x), seed + 2) * 44;
        const warm = hash2(r, Math.round(x) + 9, seed) * 18;
        ctx.fillStyle = `rgb(${Math.round(tone + warm)}, ${Math.round(tone + warm * 0.6)}, ${Math.round(tone - 6)})`;
        roundRect(ctx, x + 2.5, r * rowH + 2.5, w - 5, h, 7);
        ctx.fill();
        // Liseré de lumière en haut du pavé
        ctx.strokeStyle = 'rgba(255, 248, 232, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x + 6, r * rowH + 4.5);
        ctx.lineTo(x + w - 7, r * rowH + 4.5);
        ctx.stroke();
        x += w;
      }
    }
    tex.update();
    return tex;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/** Maçonnerie de pierre taillée avec chanfreins et touche de mousse. */
export function stoneBlocksTexture(scene: Scene, seed: number): DynamicTexture {
  return cachedTexture(scene, `stone:${seed}`, () => {
    const size = 256;
    const { tex, ctx } = newCanvasTexture(scene, 'stoneTex', size);
    ctx.fillStyle = '#8a8f96';
    ctx.fillRect(0, 0, size, size);
    const rows = 6;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : 24;
      let x = -offset;
      while (x < size) {
        const w = 32 + hash2(r, Math.round(x), seed) * 28;
        const tone = 152 + hash2(r * 3, Math.round(x), seed) * 44;
        ctx.fillStyle = `rgb(${Math.round(tone)}, ${Math.round(tone + 2)}, ${Math.round(tone + 7)})`;
        roundRect(ctx, x + 2, r * rowH + 2, w - 4, rowH - 4, 4);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 5, r * rowH + 3.5);
        ctx.lineTo(x + w - 5, r * rowH + 3.5);
        ctx.stroke();
        if (hash2(r + 11, Math.round(x), seed) > 0.72) {
          ctx.fillStyle = 'rgba(72, 114, 58, 0.25)';
          ctx.fillRect(x + 6, r * rowH + rowH - 8, w * 0.45, 5);
        }
        x += w;
      }
    }
    tex.update();
    return tex;
  });
}

/** Acier / métal forgé brossé. */
export function brushedMetalTexture(scene: Scene): DynamicTexture {
  return cachedTexture(scene, 'brushedMetal', () => {
    const size = 128;
    const { tex, ctx } = newCanvasTexture(scene, 'brushedMetalTex', size);
    ctx.fillStyle = '#dcdff0';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y++) {
      const n = smoothNoise(12, y * 0.7, 91);
      const a = 0.08 + n * 0.16;
      ctx.fillStyle = n > 0.5 ? `rgba(255,255,255,${a})` : `rgba(80,90,115,${a})`;
      ctx.fillRect(0, y, size, 1);
    }
    tex.update();
    return tex;
  });
}

export type FurPattern = 'shaggy' | 'striped' | 'mossy' | 'armored' | 'scarred' | 'spotted';

/** Fourrure / pelage stylisé pour les monstres (traits peints + motifs uniques par archétype). */
export function furPeltTexture(
  scene: Scene,
  key: string,
  baseHex: string,
  accentHex: string,
  pattern: FurPattern,
): DynamicTexture {
  return cachedTexture(scene, `fur:${key}`, () => {
    const size = 256;
    const { tex, ctx } = newCanvasTexture(scene, `furTex_${key}`, size);
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, size, size);

    // Coups de pinceau de pelage
    for (let i = 0; i < 420; i++) {
      const x = hash2(i, 1, 501) * size;
      const y = hash2(i, 2, 501) * size;
      const len = 8 + hash2(i, 3, 501) * 14;
      ctx.strokeStyle = hash2(i, 4, 501) > 0.48 ? 'rgba(255,244,225,0.14)' : 'rgba(20,14,10,0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (hash2(i, 5, 501) - 0.5) * 6, y + len);
      ctx.stroke();
    }

    if (pattern === 'striped') {
      ctx.fillStyle = accentHex;
      ctx.globalAlpha = 0.45;
      for (let s = 0; s < 5; s++) {
        ctx.fillRect(0, 28 + s * 46, size, 16);
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'mossy') {
      for (let m = 0; m < 28; m++) {
        const x = hash2(m, 10, 601) * size;
        const y = hash2(m, 11, 601) * size;
        const r = 10 + hash2(m, 12, 601) * 18;
        ctx.fillStyle = accentHex;
        ctx.globalAlpha = 0.35 + hash2(m, 13, 601) * 0.25;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'armored') {
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.55;
      for (let r = 0; r < 6; r++) {
        ctx.beginPath();
        ctx.moveTo(0, r * 42 + 12);
        ctx.lineTo(size, r * 42 + 28);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'spotted') {
      // Mouchetures (lynx) : taches sombres irrégulières en grappes.
      ctx.fillStyle = accentHex;
      for (let m = 0; m < 46; m++) {
        const x = hash2(m, 20, 701) * size;
        const y = hash2(m, 21, 701) * size;
        ctx.globalAlpha = 0.4 + hash2(m, 22, 701) * 0.35;
        ctx.beginPath();
        ctx.ellipse(x, y, 3 + hash2(m, 23, 701) * 5, 2 + hash2(m, 24, 701) * 4, hash2(m, 25, 701) * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'scarred') {
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 4;
      ctx.globalAlpha = 0.7;
      for (let s = 0; s < 4; s++) {
        const sx = 35 + s * 55;
        const sy = 40 + (s % 2) * 80;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + 38, sy + 52);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    tex.update();
    return tex;
  });
}

export function radialTexture(
  scene: Scene,
  name: string,
  inner: [number, number, number],
  outer: [number, number, number, number],
): DynamicTexture {
  return cachedTexture(scene, `radial:${name}:${inner.join(',')}:${outer.join(',')}`, () => {
    const size = 128;
    const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, size, size);
    const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    g.addColorStop(0, `rgb(${inner[0]},${inner[1]},${inner[2]})`);
    g.addColorStop(0.45, `rgba(${inner[0]},${inner[1]},${inner[2]},0.55)`);
    g.addColorStop(1, `rgba(${outer[0]},${outer[1]},${outer[2]},${outer[3]})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.fill();
    tex.update();
    tex.hasAlpha = true;
    return tex;
  });
}

/** Anneau radial net pour ondes de choc et auras de combat. */
export function ringPulseTexture(scene: Scene, name: string, color: [number, number, number]): DynamicTexture {
  return cachedTexture(scene, `ring:${name}:${color.join(',')}`, () => {
    const size = 128;
    const { tex, ctx } = newCanvasTexture(scene, name, size, true);
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, size * 0.24, c, c, size * 0.49);
    g.addColorStop(0, `rgba(${color[0]},${color[1]},${color[2]},0)`);
    g.addColorStop(0.55, `rgba(${color[0]},${color[1]},${color[2]},0.25)`);
    g.addColorStop(0.82, `rgba(255,255,255,0.95)`);
    g.addColorStop(1, `rgba(${color[0]},${color[1]},${color[2]},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    tex.update();
    return tex;
  });
}

/** Croissant de frappe stylisé (VFX d'épée/compétence). */
export function slashArcTexture(scene: Scene, name: string, innerRgb: [number, number, number], edgeRgb: [number, number, number]): DynamicTexture {
  return cachedTexture(scene, `slash:${name}:${innerRgb.join(',')}:${edgeRgb.join(',')}`, () => {
    const size = 128;
    const { tex, ctx } = newCanvasTexture(scene, name, size, true);
    const c = size / 2;
    ctx.save();
    const g = ctx.createRadialGradient(c, c, size * 0.2, c, c, size * 0.48);
    g.addColorStop(0, `rgba(${edgeRgb[0]},${edgeRgb[1]},${edgeRgb[2]},0)`);
    g.addColorStop(0.55, `rgba(${edgeRgb[0]},${edgeRgb[1]},${edgeRgb[2]},0.65)`);
    g.addColorStop(0.8, `rgba(${innerRgb[0]},${innerRgb[1]},${innerRgb[2]},1)`);
    g.addColorStop(1, `rgba(${edgeRgb[0]},${edgeRgb[1]},${edgeRgb[2]},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(c, c, size * 0.48, -Math.PI * 0.72, Math.PI * 0.12);
    ctx.arc(c - 4, c + 2, size * 0.26, Math.PI * 0.12, -Math.PI * 0.72, true);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    tex.update();
    return tex;
  });
}

/** Lumière diffuse en panneau additif (yeux du boss). */
export function glowMaterial(scene: Scene, name: string, inner: [number, number, number], outer: [number, number, number, number]): StandardMaterial {
  return emissivePlaneMaterial(scene, name, radialTexture(scene, `${name}Tex`, inner, outer));
}

export function emissivePlaneMaterial(scene: Scene, name: string, tex: DynamicTexture): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.emissiveTexture = tex;
  // Noir : le shader ADDITIONNE emissiveColor et emissiveTexture (blanc + texture = blanc partout).
  m.emissiveColor = Color3.Black();
  m.opacityTexture = tex;
  m.alphaMode = Constants.ALPHA_ADD; // de la lumière : elle s'ajoute au décor au lieu de le voiler
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.disableLighting = true;
  m.backFaceCulling = false;
  return m;
}
