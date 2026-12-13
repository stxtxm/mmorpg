// Peinture par sommet des modèles (personnages, PNJ, monstres) : chaque pièce reçoit une couleur et une
// finition, puis les pièces d'un même groupe rigide (un os) sont fusionnées en UN mesh sur un matériau
// PARTAGÉ par scène. Coût : un draw call par os au lieu d'un par pièce, aucun matériau créé par entité.
// La finition (rugosité, métal) est lue dans une texture 4×1 par la 2e coordonnée de texture ; les pièces
// lumineuses (cristal, lanterne) vont sur un matériau non éclairé qui affiche leur couleur telle quelle.

import type { Scene } from '@babylonjs/core/scene';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Constants } from '@babylonjs/core/Engines/constants';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import type { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';

export type Finish = 'cloth' | 'skin' | 'leather' | 'metal' | 'glow';
export interface Paint { color: Color3; finish: Finish }

// [finition, rugosité, métal] : métal plafonné à 0,35 (sans carte d'environnement, au-delà il noircit).
const FINISHES: ReadonlyArray<readonly [Finish, number, number]> = [
  ['cloth', 0.86, 0.02], ['skin', 0.6, 0.02], ['leather', 0.78, 0.05], ['metal', 0.34, 0.35],
];
const FINISH_U = new Map<Finish, number>(FINISHES.map(([f], i) => [f, (i + 0.5) / FINISHES.length]));

export function tone(color: Color3 | string, finish: Finish = 'cloth'): Paint {
  return { color: typeof color === 'string' ? Color3.FromHexString(color) : color, finish };
}

/** Marque une pièce à fusionner (couleur + finition) ; la fusion se fait à la fin de la construction. */
export function paint<T extends Mesh>(mesh: T, p: Paint): T {
  mesh.metadata = { ...(mesh.metadata ?? {}), paint: p };
  mesh.isPickable = false;
  return mesh;
}

export function paintOf(mesh: Mesh): Paint | undefined {
  return (mesh.metadata as { paint?: Paint } | null)?.paint;
}

export interface PaintMaterials { lit: PBRMaterial; glow: StandardMaterial; flash: PBRMaterial }
const cache = new WeakMap<Scene, Map<string, PaintMaterials>>();

/**
 * Matériaux partagés de la scène, gelés (aucune couleur animée). `detail` = texture de détail en niveaux de
 * gris multipliée aux couleurs (pelage des monstres) ; une variante par texture, pas par entité.
 */
export function paintMaterials(scene: Scene, detail?: { key: string; make: () => Texture }): PaintMaterials {
  const key = detail?.key ?? 'plain';
  let map = cache.get(scene);
  if (!map) { map = new Map(); cache.set(scene, map); }
  const hit = map.get(key);
  if (hit && scene.materials.includes(hit.lit)) return hit;

  const bytes = new Uint8Array(FINISHES.length * 4);
  FINISHES.forEach(([, rough, metal], i) => bytes.set([255, Math.round(rough * 255), Math.round(metal * 255), 255], i * 4));
  const orm = new RawTexture(bytes, FINISHES.length, 1, Constants.TEXTUREFORMAT_RGBA, scene, false, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
  orm.name = `paintFinish_${key}`;
  orm.wrapU = orm.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
  orm.coordinatesIndex = 1;

  const pbr = (name: string): PBRMaterial => {
    const m = new PBRMaterial(name, scene);
    m.albedoColor = Color3.White();
    if (detail) m.albedoTexture = detail.make();
    m.metallic = 1; m.roughness = 1;
    m.metallicTexture = orm;
    m.useRoughnessFromMetallicTextureGreen = true;
    m.useMetallnessFromMetallicTextureBlue = true;
    m.useRoughnessFromMetallicTextureAlpha = false;
    return m;
  };
  const lit = pbr(`paintLit_${key}`);
  lit.freeze();
  // Éclat de coup : même rendu + émissif blanc ajouté (le PBR n'multiplie pas l'émissif par la couleur du sommet).
  const flash = pbr(`paintFlash_${key}`);
  flash.emissiveColor = new Color3(0.85, 0.82, 0.78);
  flash.freeze();
  const glow = new StandardMaterial(`paintGlow_${key}`, scene);
  // Sans éclairage, StandardMaterial ne garde que l'émissive : émissive blanche = couleur du sommet, lisible de nuit.
  glow.disableLighting = true;
  glow.emissiveColor = Color3.White();
  glow.diffuseColor = Color3.Black();
  glow.specularColor = Color3.Black();
  glow.freeze();
  const made = { lit, glow, flash };
  map.set(key, made);
  return made;
}

const depth = (m: Mesh): number => { let d = 0; for (let n = m.parent; n; n = n.parent) d++; return d; };

export interface PaintRange { start: number; count: number; paint: Paint }
export interface Painted { mesh: Mesh; ranges: PaintRange[] }

function writePaint(m: Mesh, p: Paint): number {
  const n = m.getTotalVertices();
  const col = new Float32Array(n * 4);
  const uv2 = new Float32Array(n * 2);
  const u = FINISH_U.get(p.finish) ?? FINISH_U.get('cloth')!;
  for (let i = 0; i < n; i++) {
    col[i * 4] = p.color.r; col[i * 4 + 1] = p.color.g; col[i * 4 + 2] = p.color.b; col[i * 4 + 3] = 1;
    uv2[i * 2] = u; uv2[i * 2 + 1] = 0.5;
  }
  m.setVerticesData(VertexBuffer.ColorKind, col);
  m.setVerticesData(VertexBuffer.UV2Kind, uv2);
  return n;
}

/** Pièce animée seule (cristal qui tourne) : peinte sur place, sans fusion. */
export function colorize<T extends Mesh>(mesh: T, p: Paint, mat: PBRMaterial | StandardMaterial): T {
  writePaint(mesh, p);
  mesh.material = mat;
  mesh.isPickable = false;
  return mesh;
}

/** Écrit couleurs (et finition en 2e UV) de chaque pièce, puis les fusionne en un mesh enfant de `parent`. */
export function mergePainted(name: string, parts: Mesh[], parent: TransformNode | null, mat: PBRMaterial | StandardMaterial, disposeSource = true): Painted | null {
  if (!parts.length) return null;
  // Les plus profondes d'abord : la fusion libère ses sources dans l'ordre, un parent emporterait ses enfants.
  parts = [...parts].sort((a, b) => depth(b) - depth(a));
  const ranges: PaintRange[] = [];
  let start = 0;
  for (const m of parts) {
    const p = paintOf(m) ?? tone('#ff00ff');
    const n = writePaint(m, p);
    ranges.push({ start, count: n, paint: p });
    start += n;
  }
  const merged = Mesh.MergeMeshes(parts, disposeSource, true);
  if (!merged) throw new Error(`fusion impossible : ${name}`);
  merged.name = name;
  if (parent) {
    merged.bakeTransformIntoVertices(Matrix.Invert(parent.getWorldMatrix()));
    merged.parent = parent;
  }
  merged.markVerticesDataAsUpdatable(VertexBuffer.ColorKind, true);
  merged.material = mat;
  merged.isPickable = false;
  return { mesh: merged, ranges };
}

/** Réécrit les couleurs d'après les `Paint` (mutées par l'appelant) : recoloration sans nouveau matériau. */
export function repaint(p: Painted): void {
  const col = p.mesh.getVerticesData(VertexBuffer.ColorKind);
  if (!col) return;
  for (const r of p.ranges) {
    const c = r.paint.color;
    for (let i = r.start; i < r.start + r.count; i++) { col[i * 4] = c.r; col[i * 4 + 1] = c.g; col[i * 4 + 2] = c.b; }
  }
  p.mesh.updateVerticesData(VertexBuffer.ColorKind, col);
}

/**
 * Fusionne toutes les pièces peintes sous `root` par os (ancêtre le plus proche dans `bones`), en deux
 * meshes au plus par os : éclairé et lumineux. Le modèle doit être construit en pose de repos à l'origine.
 */
export function mergeByBone(root: TransformNode, bones: TransformNode[], mats: PaintMaterials, prefix: string): Map<TransformNode, Painted[]> {
  root.computeWorldMatrix(true);
  for (const n of root.getDescendants(false)) n.computeWorldMatrix(true);
  const boneSet = new Set(bones);
  const groups = new Map<TransformNode, { lit: Mesh[]; glow: Mesh[] }>();
  for (const m of root.getChildMeshes(false)) {
    const p = paintOf(m as Mesh);
    if (!p) continue;
    let b = m.parent as TransformNode | null;
    while (b && !boneSet.has(b)) b = b.parent as TransformNode | null;
    const bone = b ?? root;
    let g = groups.get(bone);
    if (!g) { g = { lit: [], glow: [] }; groups.set(bone, g); }
    (p.finish === 'glow' ? g.glow : g.lit).push(m as Mesh);
  }
  // Sources libérées à la fin seulement : une pièce lumineuse peut être l'enfant d'une pièce éclairée.
  const out = new Map<TransformNode, Painted[]>();
  for (const [bone, g] of groups) {
    const list: Painted[] = [];
    const lit = mergePainted(`${prefix}_${bone.name}`, g.lit, bone, mats.lit, false);
    if (lit) list.push(lit);
    const glow = mergePainted(`${prefix}_${bone.name}_glow`, g.glow, bone, mats.glow, false);
    if (glow) list.push(glow);
    out.set(bone, list);
  }
  const all = [...groups.values()].flatMap((g) => [...g.lit, ...g.glow]).sort((a, b) => depth(b) - depth(a));
  for (const m of all) m.dispose();
  return out;
}

/** Petit atelier de pièces : chaque pièce est créée, placée et peinte (fusionnée ensuite avec son os). */
export interface Kit {
  cyl(h: number, top: number, bottom: number, tess?: number): Mesh;
  box(w: number, h: number, d: number): Mesh;
  ball(d: number, seg?: number, slice?: number): Mesh;
  ring(d: number, thick: number, tess?: number): Mesh;
  rock(radius: number): Mesh;
  /** Nœud de prise (main, dos) ou d'articulation : les pièces qui lui sont rattachées suivent son os. */
  node(parent: TransformNode, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number): TransformNode;
  at(m: Mesh, parent: TransformNode, x: number, y: number, z: number, p: Paint, rx?: number, ry?: number, rz?: number): Mesh;
}

export function partKit(scene: Scene, prefix: string): Kit {
  let n = 0;
  const name = (): string => `${prefix}_p${n++}`;
  return {
    cyl: (h, top, bottom, tess = 8) => CreateCylinder(name(), { height: h, diameterTop: top, diameterBottom: bottom, tessellation: tess }, scene),
    box: (w, h, d) => CreateBox(name(), { width: w, height: h, depth: d }, scene),
    ball: (d, seg = 8, slice = 1) => CreateSphere(name(), { diameter: d, segments: seg, slice }, scene),
    ring: (d, thick, tess = 12) => CreateTorus(name(), { diameter: d, thickness: thick, tessellation: tess }, scene),
    rock: (radius) => CreateIcoSphere(name(), { radius, subdivisions: 1, flat: true }, scene),
    node: (parent, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const g = new TransformNode(name(), scene);
      g.parent = parent; g.position.set(x, y, z); g.rotation.set(rx, ry, rz);
      return g;
    },
    at: (m, parent, x, y, z, p, rx = 0, ry = 0, rz = 0) => {
      m.parent = parent; m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
      return paint(m, p);
    },
  };
}
