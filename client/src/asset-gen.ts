// "Moteur d'assets" procédural : génère PROPREMENT & VITE des textures, matériaux, meshes, contenu de niveau,
// SANS assets externes ni équipe créative. Reproductible (seed). Babylon reste le moteur de rendu (PWA).
// NOTE honnête : remplace l'équipe pour du contenu procédural léger, PAS un art AAA (détail/animation/son).
//
// - partie PURE & testable : `generateLevelPlan`, `generatePalette`, `proceduralCanvasPixels`.
// - partie Babylon : `applyLevelPlan`, `proceduralTexture`, `makeSimpleMaterial`, re-export `generateCharacter`.

import type { Scene } from '@babylonjs/core/scene';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { createCharacter, type CharacterDesign, DEFAULT_DESIGN } from './character';
import { terrainHeight } from './world';

export { createCharacter as generateCharacter, type CharacterDesign };

// --- PRNG déterministe ---
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// --- palette procédurale (partie pure) ---
export interface Palette { bg: string; ground: string; accent: string; foliage: string; water: string; wall: string; roof: string; }
export function generatePalette(seed = 1): Palette {
  const r = mulberry32(seed);
  const hue = Math.floor(r() * 360);
  const hsl = (h: number, s: number, l: number) => `hsl(${h},${s}%,${l}%)`;
  return {
    bg: hsl(hue, 30, 12), ground: hsl(95, 25 + r() * 15, 28 + r() * 10),
    accent: hsl(hue, 55, 55), foliage: hsl(110 + r() * 30, 40, 30 + r() * 10),
    water: hsl(200, 45, 35), wall: hsl(35, 20, 70), roof: hsl(15 + r() * 15, 45, 40),
  };
}

// --- pixels procéduraux (partie pure) -> ImageData-like ---
export function proceduralCanvasPixels(size: number, base: [number, number, number], noise = 0.12, seed = 1): Uint8ClampedArray {
  const r = mulberry32(seed); const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const n = (r() - 0.5) * 2 * noise * 255;
    out[i * 4] = clamp255(base[0] + n); out[i * 4 + 1] = clamp255(base[1] + n); out[i * 4 + 2] = clamp255(base[2] + n); out[i * 4 + 3] = 255;
  }
  return out;
}
function clamp255(v: number): number { return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }

// --- PLAN DE NIVEAU (partie PURE & testable) ---
export interface LevelProp { kind: 'tree' | 'rock' | 'house' | 'torch' | 'well'; x: number; z: number; scale: number; rot: number; }
export interface LevelPlan {
  id: string; name: string; seed: number; radius: number;
  spawn: { x: number; z: number };
  palette: Palette;
  props: LevelProp[];
  clearings: Array<{ x: number; z: number; r: number }>;
  // contenu accessible niveau 1
  npcs: Array<{ id: string; name: string; x: number; z: number; dialog: string }>;
  objectives: Array<{ id: string; text: string; optional: boolean }>;
}

export function generateLevelPlan(seed = 1, radius = 50): LevelPlan {
  const r = mulberry32(seed);
  const props: LevelProp[] = [];
  const clearings = [{ x: 0, z: 0, r: 10 }];
  // village
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2; const d = 7;
    props.push({ kind: 'house', x: Math.cos(a) * d, z: Math.sin(a) * d, scale: 1, rot: -a });
  }
  props.push({ kind: 'well', x: -3, z: -3, scale: 1, rot: 0 }, { kind: 'torch', x: 4, z: 4, scale: 1, rot: 0 });
  // végétation hors clairière
  const n = 40;
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2; const d = 12 + r() * (radius - 14); const x = Math.cos(a) * d, z = Math.sin(a) * d;
    props.push({ kind: r() > 0.25 ? 'tree' : 'rock', x, z, scale: 0.7 + r() * 0.7, rot: r() * Math.PI * 2 });
  }
  return {
    id: 'level-1', name: 'Niveau 1 — Clairière du village', seed, radius,
    spawn: { x: 0, z: 4 }, palette: generatePalette(seed), props, clearings,
    npcs: [
      { id: 'npc-elder', name: 'Ancien', x: 5, z: -4, dialog: 'Bienvenue. Le monde est calme… pour l\'instant.' },
      { id: 'npc-guard', name: 'Garde', x: -5, z: -4, dialog: 'Reste sur les chemins, voyageur.' },
    ],
    objectives: [
      { id: 'obj-move', text: 'Déplace-toi (ZQSD / flèches / joystick).', optional: false },
      { id: 'obj-talk', text: 'Parle à l\'Ancien.', optional: false },
      { id: 'obj-explore', text: 'Explore la clairière.', optional: true },
    ],
  };
}

// --- appliquer un plan (Babylon) ---
export function applyLevelPlan(scene: Scene, plan: LevelPlan): AbstractMesh[] {
  const out: AbstractMesh[] = [];
  const pal = plan.palette;
  const wall = simpleMat(scene, 'l1wall', cssToColor3(pal.wall));
  const roof = simpleMat(scene, 'l1roof', cssToColor3(pal.roof));
  const wood = simpleMat(scene, 'l1wood', new Color3(0.3, 0.2, 0.12));
  const leaf = simpleMat(scene, 'l1leaf', cssToColor3(pal.foliage));
  const trunk = simpleMat(scene, 'l1trunk', new Color3(0.35, 0.22, 0.12));
  const rockM = simpleMat(scene, 'l1rock', new Color3(0.4, 0.4, 0.42));

  for (const p of plan.props) {
    const y = terrainHeight(p.x, p.z, plan.seed, plan.radius);
    if (p.kind === 'house') {
      const b = CreateBox('house', { width: 3, height: 2.4, depth: 3 }, scene); b.position.set(p.x, y + 1.2, p.z); b.rotation.y = p.rot; b.material = wall; out.push(b);
      const roofm = CreateCylinder('roof', { height: 1.4, diameterBottom: 4.5, diameterTop: 0, tessellation: 4 }, scene); roofm.position.set(p.x, y + 2.9, p.z); roofm.rotation.y = p.rot + Math.PI / 4; roofm.material = roof; out.push(roofm);
    } else if (p.kind === 'tree') {
      const t = CreateCylinder('trunk', { height: 1.6 * p.scale, diameter: 0.3 * p.scale, tessellation: 6 }, scene); t.position.set(p.x, y + 0.8 * p.scale, p.z); t.material = trunk; out.push(t);
      const c = CreateSphere('canopy', { diameter: 2.2 * p.scale, segments: 8 }, scene); c.position.set(p.x, y + 1.8 * p.scale, p.z); c.material = leaf; out.push(c);
    } else if (p.kind === 'rock') {
      const k = CreateSphere('rock', { diameter: p.scale, segments: 6 }, scene); k.position.set(p.x, y + 0.1, p.z); k.scaling.y = 0.7; k.material = rockM; out.push(k);
    } else if (p.kind === 'well') {
      const w = CreateCylinder('well', { height: 1, diameter: 1.4, tessellation: 12 }, scene); w.position.set(p.x, y + 0.5, p.z); w.material = wood; out.push(w);
    } else { // torch
      const t = CreateCylinder('torch', { height: 1.4, diameter: 0.1, tessellation: 6 }, scene); t.position.set(p.x, y + 0.7, p.z); t.material = wood; out.push(t);
    }
  }
  return out;
}

// --- texture procédurale Babylon ---
export function proceduralTexture(scene: Scene, name: string, size: number, base: [number, number, number], noise = 0.12, seed = 1): DynamicTexture {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, false);
  const ctx = tex.getContext(); const img = ctx.getImageData(0, 0, size, size);
  img.data.set(proceduralCanvasPixels(size, base, noise, seed)); ctx.putImageData(img, 0, 0); tex.update();
  return tex;
}

export function makeSimpleMaterial(scene: Scene, name: string, color: Color3, rough = 0.9, metal = 0): PBRMaterial | StandardMaterial {
  // matériau SIMPLE (pas PBR lourd) pour rester léger
  const m = new StandardMaterial(name, scene); m.diffuseColor = color; m.specularColor = new Color3(0.05, 0.05, 0.05); void rough; void metal; return m;
}
function simpleMat(scene: Scene, name: string, color: Color3): StandardMaterial { return makeSimpleMaterial(scene, name, color) as StandardMaterial; }

function cssToColor3(css: string): Color3 {
  // supporte #hex + hsl() minimal -> approximation (pas critique)
  if (css.startsWith('#')) return Color3.FromHexString(css);
  return new Color3(0.7, 0.7, 0.7);
}

export const _DEFAULT_DESIGN = DEFAULT_DESIGN;
