// Atelier du bâti : maisons, ponts, ruines et campements sont taillés en primitives directement dans des tableaux de
// sommets, puis chaque lieu devient UN mesh sur UN matériau partagé (un draw call par lieu, ombres comprises). La teinte
// est au sommet ; une texture de détail à quatre matières, lue en mètres, donne planches, moellons, tuiles et enduit.
// Vitres (éclairées la nuit) et flammes sont dans le même mesh : le shader leur donne leur lumière.

import type { Scene } from '@babylonjs/core/scene';
import { Constants } from '@babylonjs/core/Engines/constants';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Rgb } from './biomes';
import { SEE_THROUGH, ShaderPatch } from './shader-patch';
import { emissivePlaneMaterial, hash2, mulberry32, radialTexture, paintOnce, smoothNoise, smoothstep } from './textures';

/** Matière d'une pièce : quatre détails peints, `uni` (tissu, métal), puis `vitre` (luit la nuit) et `feu` (luit toujours). */
const MATTERS = ['bois', 'moellon', 'tuile', 'enduit', 'uni', 'vitre', 'feu'] as const;
/** `chaume` : la texture `bois` resserrée en brins. */
export type Matter = (typeof MATTERS)[number] | 'chaume';
export type V3 = readonly [number, number, number];

/** Texture de détail du bâti, sans couture, 2 m de côté : R planches, G moellons, B tuiles, A enduit (niveaux de gris). */
export function paintDecorLayers(size: number, seed: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const boards = 8, rows = 6, tiles = 9, courses = 8;
  const put = (i: number, v: number): void => { out[i] = Math.max(0, Math.min(255, v * 255)); };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, i = (y * size + x) * 4;
      const n = (fu: number, fv: number, s: number): number => smoothNoise(u * fu, v * fv, seed + s, fv); // sans couture : fu multiple de fv
      const grain = n(size / 2, size / 2, 1) - 0.5;

      // Planches verticales de 25 cm, veinées, un joint de bout chacune
      const b = Math.floor(u * boards), bu = u * boards - b, cut = hash2(b, 3, seed);
      const end = Math.abs(((v - cut + 1.5) % 1) - 0.5), half = v > cut ? 1 : 0;
      const vein = smoothNoise(u * 96, v * 5 + b * 7, seed + 2) * 0.6 + smoothNoise(u * 210, v * 9 + b * 3, seed + 3) * 0.4;
      const gap = Math.min(bu, 1 - bu);
      put(i, (0.4 + hash2(b, half, seed + 4) * 0.26 + (vein - 0.5) * 0.42 + grain * 0.06) * (0.4 + 0.6 * smoothstep(0, 0.09, gap)) * (0.5 + 0.5 * smoothstep(0, 0.012, end)) + (bu > 0.09 && bu < 0.17 ? 0.07 : 0));

      // Moellons en assises décalées : arête éclairée en haut à gauche, joint creux
      const wob = (n(5, 5, 6) - 0.5) * 0.3;
      const rowF = v * rows + wob, row = Math.floor(rowF), rv = rowF - row, wrow = ((row % rows) + rows) % rows;
      const per = 3 + (wrow % 2), shift = hash2(wrow, 5, seed), colF = u * per + shift + (n(7, 7, 7) - 0.5) * 0.14, col = Math.floor(colF), cu = colF - col, wcol = ((col % per) + per) % per;
      const ex = Math.min(cu, 1 - cu) * (rows / per) * 1.6, ey = Math.min(rv, 1 - rv), edge = Math.min(ex, ey);
      const bevel = (Math.max(0, 0.16 - rv) - Math.max(0, rv - 0.84)) * -1.5 + Math.max(0, 0.12 - cu) * 0.8 - Math.max(0, cu - 0.88) * 0.9;
      const stone = 0.46 + hash2(wrow, wcol, seed + 8) * 0.24 + (n(18, 18, 9) - 0.5) * 0.3 + bevel + grain * 0.08;
      put(i + 1, stone * (0.36 + 0.64 * smoothstep(0.02, 0.12, edge)));

      // Tuiles écailles : chaque rang recouvre le suivant (v croît vers le faîte)
      const tr = Math.floor(v * courses), tv = v * courses - tr, off = tr % 2 ? 0.5 : 0;
      const tf = u * tiles + off, tc = ((Math.floor(tf) % tiles) + tiles) % tiles, tu = tf - Math.floor(tf);
      const lip = 0.24 * (1 - Math.sqrt(Math.max(0, 1 - (tu * 2 - 1) ** 2))); // bas arrondi de l'écaille
      const under = tv < lip;
      const tone = 0.42 + hash2(tr, tc + (under ? 3 : 0), seed + 10) * 0.26 + (n(24, 24, 11) - 0.5) * 0.2;
      const round = 0.14 * Math.cos((tu - 0.42) * 2.6);
      put(i + 2, under ? tone * 0.42 : (tone + round) * (1.12 - 0.42 * tv) * (0.72 + 0.28 * smoothstep(0, 0.07, Math.min(tu, 1 - tu))) + (tv < lip + 0.09 ? 0.12 : 0));

      // Enduit taloché, un peu passé
      const crack = smoothstep(0.022, 0, Math.abs(n(6, 6, 12) - 0.5)) * smoothstep(0.55, 0.75, n(5, 5, 13));
      put(i + 3, 0.52 + (n(5, 5, 14) - 0.5) * 0.24 + (n(18, 9, 15) - 0.5) * 0.18 + (n(64, 64, 16) - 0.5) * 0.12 - crack * 0.2);
    }
  }
  return out;
}

interface DecorKit { mat: StandardMaterial; layers: RawTexture; halo: StandardMaterial; night: { v: number; still: boolean } }
const kits = new WeakMap<Scene, DecorKit>();

/** Matériaux du bâti, partagés par scène. `night.v` (0 à 1) allume vitres et halos ; `still` fige les flammes. */
export function decorKit(scene: Scene): DecorKit {
  const hit = kits.get(scene);
  if (hit && scene.materials.includes(hit.mat)) return hit;
  const night = { v: 0, still: false };
  const layers = RawTexture.CreateRGBATexture(paintOnce('bâti', () => paintDecorLayers(512, 77)), 512, 512, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
  layers.wrapU = layers.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
  layers.anisotropicFilteringLevel = 8;
  const start = performance.now();
  const uniforms = [{ name: 'uNight', size: 2, type: 'vec2' as const }];
  const time = (): number => (night.still ? 0 : (performance.now() - start) / 1000);

  const mat = new StandardMaterial('decorMat', scene);
  mat.diffuseColor = new Color3(0.5, 0.5, 0.5);
  mat.specularColor = Color3.Black();
  mat.backFaceCulling = false; // toiles, planches et toits crevés se voient des deux côtés
  mat.twoSidedLighting = true;
  new ShaderPatch(mat, {
    name: 'DecorPatch',
    textures: { decorLayers: layers },
    attributes: ['matter'],
    uniforms: [...uniforms, ...SEE_THROUGH.uniforms],
    vertex: {
      CUSTOM_VERTEX_DEFINITIONS: 'attribute vec4 matter; varying vec4 vMatter; varying vec4 vPlace;',
      // matter = (u, v, matière, couverture) ; couverture > 0 : mousse, < 0 : neige
      CUSTOM_VERTEX_UPDATE_WORLDPOS: `
        float kind = floor(matter.z + 0.5);
        vMatter = vec4(kind == 0.0, kind == 1.0, kind == 2.0, kind == 3.0);
        vPlace = vec4(matter.xy, matter.w, kind == 5.0 ? 1.0 : kind == 6.0 ? 2.0 : 0.0);
        if (kind == 6.0) worldPos.xz += matter.y * 0.22 * vec2(sin(uNight.y * 7.0 + worldPos.x * 4.0), cos(uNight.y * 9.0 + worldPos.z * 5.0));`,
    },
    fragment: {
      // À moins d'un mètre au-dessus de ses pieds, rien ne cache le joueur vu de haut : ponton, tonneau, muret restent entiers
      CUSTOM_FRAGMENT_MAIN_BEGIN: `if (vPositionW.y > uFocus.y - 0.2) ${SEE_THROUGH.fragment.CUSTOM_FRAGMENT_MAIN_BEGIN}`,
      CUSTOM_FRAGMENT_DEFINITIONS: 'varying vec4 vMatter; varying vec4 vPlace;',
      CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `{
        vec4 l = texture2D(decorLayers, vPlace.xy * 0.5);
        float some = dot(vMatter, vec4(1.0)), d = mix(0.5, dot(l, vMatter), some);
        vec3 c = baseColor.rgb * mix(vec3(0.46, 0.5, 0.62), vec3(1.54, 1.5, 1.32), d);
        float up = normalW.y * (gl_FrontFacing ? 1.0 : -1.0);
        float cover = abs(vPlace.z) * smoothstep(0.15, 0.75, up + (l.a - 0.5) * 1.6 + (d - 0.5) * 0.7);
        baseColor.rgb = mix(c, vPlace.z > 0.0 ? vec3(0.27, 0.37, 0.15) * (0.7 + l.a * 0.8) : vec3(0.82, 0.88, 0.98) * (0.85 + l.a * 0.3), cover);
      }`,
      CUSTOM_FRAGMENT_BEFORE_FOG: `{
        float glass = vPlace.w == 1.0 ? uNight.x : 0.0;
        float fire = vPlace.w > 1.5 ? 1.0 : 0.0;
        color.rgb = mix(color.rgb * 1.55, vColor.rgb * (1.0 + 0.1 * sin(uNight.y * 8.0 + vPositionW.x * 3.0 + vPositionW.z)), max(glass, fire));
      }`,
    },
    bind: (ubo) => { ubo.updateFloat2('uNight', smoothstep(0.18, 0.72, night.v), time()); SEE_THROUGH.bind(ubo, scene); },
  });
  mat.freeze();

  // Halos : panneaux additifs toujours face à la caméra, tous dans un seul mesh par lieu
  const halo = emissivePlaneMaterial(scene, 'haloMat', radialTexture(scene, 'haloTex', [255, 214, 142], [255, 138, 42, 0]));
  new ShaderPatch(halo, {
    name: 'HaloPatch',
    attributes: ['corner'],
    uniforms,
    vertex: {
      CUSTOM_VERTEX_DEFINITIONS: 'attribute vec2 corner; varying vec2 vCorner;',
      CUSTOM_VERTEX_UPDATE_WORLDPOS: `
        vCorner = uv * 2.0 - 1.0;
        float beat = 0.94 + 0.06 * sin(uNight.y * 5.0 + worldPos.x * 2.0 + worldPos.z);
        worldPos.xyz += (vec3(view[0][0], view[1][0], view[2][0]) * corner.x + vec3(view[0][1], view[1][1], view[2][1]) * corner.y) * beat;`,
    },
    fragment: {
      CUSTOM_FRAGMENT_DEFINITIONS: 'varying vec2 vCorner;',
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: 'float edge = max(0.0, 1.0 - dot(vCorner, vCorner)); color.rgb *= uNight.x * edge * edge;', // bord fondu : pas de disque
    },
    bind: (ubo) => ubo.updateFloat2('uNight', smoothstep(0.18, 0.72, night.v) * 0.7, time()),
  });
  const kit = { mat, layers, halo, night };
  kits.set(scene, kit);
  return kit;
}

/** Lampe, feu ou fenêtre : halo de nuit de rayon `r` (bleuté si `cold`), et flaque de lumière au sol si `ground`. */
interface Lamp { x: number; y: number; z: number; r: number; ground: number; cold: boolean }

const clampSides = (r: number): number => Math.max(5, Math.min(18, Math.round(6 + r * 5)));

/** Un maçon taille un lieu dans son repère (origine = pied du lieu, +Z = façade, Y vers le haut) ; `build` en fait un mesh. */
export function mason(seed: number, place: { x: number; y: number; z: number; rot?: number } = { x: 0, y: 0, z: 0 }) {
  const rnd = mulberry32(seed);
  const pos: number[] = [], nor: number[] = [], col: number[] = [], mat: number[] = [], idx: number[] = [];
  const lamps: Lamp[] = [];
  type Frame = [number, number, number, number, number, number, number, number, number, number, number, number];
  let f: Frame = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  let cover = 0, size = 1;
  const apply = (p: V3): V3 => [f[0] * p[0] + f[1] * p[1] + f[2] * p[2] + f[9], f[3] * p[0] + f[4] * p[1] + f[5] * p[2] + f[10], f[6] * p[0] + f[7] * p[1] + f[8] * p[2] + f[11]];
  const turn = (p: V3): V3 => [f[0] * p[0] + f[1] * p[1] + f[2] * p[2], f[3] * p[0] + f[4] * p[1] + f[5] * p[2], f[6] * p[0] + f[7] * p[1] + f[8] * p[2]];
  /** Travaille dans un sous-repère : translation, puis rotation ry, rx, rz (radians), puis échelle `s`. */
  const at = (x: number, y: number, z: number, ry: number, work: () => void, rx = 0, rz = 0, s = 1): void => {
    const keep = f, was = size;
    const o = apply([x, y, z]);
    const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx), cz = Math.cos(rz), sz = Math.sin(rz);
    const X = turn([cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz]);
    const Y = turn([-cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz]);
    const Z = turn([sy * cx, -sx, cy * cx]);
    f = [X[0] * s, Y[0] * s, Z[0] * s, X[1] * s, Y[1] * s, Z[1] * s, X[2] * s, Y[2] * s, Z[2] * s, o[0], o[1], o[2]];
    size *= s;
    work();
    f = keep; size = was;
  };
  const root = { ...place, rot: place.rot ?? 0 };
  const ground = root.y;
  const vert = (p: V3, n: V3, u: number, v: number, tint: Rgb, k: number, matter: Matter): number => {
    const w = apply(p), m = turn(n);
    pos.push(...w); nor.push(m[0] / size, m[1] / size, m[2] / size);
    const glow = matter === 'vitre' || matter === 'feu';
    // Ombre peinte : le pied des murs et des objets s'enfonce dans le sol
    const ao = glow ? 1 : 0.66 + 0.34 * smoothstep(-0.2, 1.5, w[1] - ground);
    col.push(tint[0] * k * ao, tint[1] * k * ao, tint[2] * k * ao, 1);
    const straw = matter === 'chaume';
    mat.push(straw ? u * 3.5 : u, straw ? v * 0.7 : v, straw ? 0 : MATTERS.indexOf(matter), glow ? 0 : cover);
    return pos.length / 3 - 1;
  };
  const shade = (): number => 0.94 + rnd() * 0.12;
  /** Face plane à 4 coins (sens direct vu de l'extérieur), UV en mètres le long de ses côtés. */
  const face = (a: V3, b: V3, c: V3, d: V3, tint: Rgb, matter: Matter, k = 1, u0 = 0, v0 = 0): void => {
    const ab: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ad: V3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n: V3 = [ab[1] * ad[2] - ab[2] * ad[1], ab[2] * ad[0] - ab[0] * ad[2], ab[0] * ad[1] - ab[1] * ad[0]];
    const l = Math.hypot(...n) || 1, N: V3 = [n[0] / l, n[1] / l, n[2] / l], w = Math.hypot(...ab), h = Math.hypot(...ad);
    const i = vert(a, N, u0, v0, tint, k, matter);
    vert(b, N, u0 + w, v0, tint, k, matter); vert(c, N, u0 + w, v0 + h, tint, k, matter); vert(d, N, u0, v0 + h, tint, k, matter);
    idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
  };
  /** Boîte posée en (x, y, z) = milieu de sa BASE ; `taper` rétrécit le dessus. */
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, tint: Rgb, matter: Matter = 'uni', ry = 0, taper = 1): void => at(x, y, z, ry, () => {
    const a = w / 2, b = d / 2, c = a * taper, e = b * taper, k = shade(), u = rnd() * 2, v = rnd() * 2;
    face([-a, 0, b], [a, 0, b], [c, h, e], [-c, h, e], tint, matter, k, u, v);
    face([a, 0, -b], [-a, 0, -b], [-c, h, -e], [c, h, -e], tint, matter, k, u, v);
    face([a, 0, b], [a, 0, -b], [c, h, -e], [c, h, e], tint, matter, k, u, v);
    face([-a, 0, -b], [-a, 0, b], [-c, h, e], [-c, h, -e], tint, matter, k, u, v);
    face([-c, h, e], [c, h, e], [c, h, -e], [-c, h, -e], tint, matter, k * 1.06, u, v);
    face([-a, 0, -b], [a, 0, -b], [a, 0, b], [-a, 0, b], tint, matter, k * 0.7, u, v);
  });
  /** Poutre, planche ou pan de toit tendu de `a` à `b` : largeur `w` (horizontale), épaisseur `t`. */
  const beam = (a: V3, b: V3, w: number, t: number, tint: Rgb, matter: Matter = 'bois'): void => {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz) || 1, flat = Math.hypot(dx, dz);
    at(a[0], a[1], a[2], flat > 1e-4 ? Math.atan2(dx, dz) : 0, () => box(w, len, t, 0, 0, 0, tint, matter), Math.atan2(flat, dy));
  };
  /** Cylindre ou cône vertical, posé sur sa base (rayon `r0` en bas, `r1` en haut). */
  const cyl = (h: number, r0: number, r1: number, x: number, y: number, z: number, tint: Rgb, matter: Matter = 'uni', sides = clampSides(Math.max(r0, r1))): void => {
    tube([[x, y, z, r0], [x, y + h, z, r1]], tint, matter, sides);
    const k = shade();
    for (const [r, h1, s] of [[r1, y + h, 1], [r0, y, -1]] as const) {
      if (r < 0.01) continue;
      const c = vert([x, h1, z], [0, s, 0], 0, 0, tint, k, matter);
      for (let j = 0; j <= sides; j++) { const a = (j / sides) * Math.PI * 2; vert([x + Math.cos(a) * r, h1, z + Math.sin(a) * r], [0, s, 0], Math.cos(a) * r, Math.sin(a) * r, tint, k, matter); }
      for (let j = 1; j <= sides; j++) if (s > 0) idx.push(c, c + j, c + j + 1); else idx.push(c, c + j + 1, c + j);
    }
  };
  /** Tube à travers des points [x, y, z, rayon] : cordes, branches, os, arches. */
  const tube = (pts: ReadonlyArray<readonly [number, number, number, number]>, tint: Rgb, matter: Matter = 'uni', sides = 6): void => {
    const k = shade(), base = pos.length / 3;
    let v = 0;
    pts.forEach((q, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const t: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], tl = Math.hypot(...t) || 1;
      const T: V3 = [t[0] / tl, t[1] / tl, t[2] / tl], up: V3 = Math.abs(T[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const s: V3 = [T[1] * up[2] - T[2] * up[1], T[2] * up[0] - T[0] * up[2], T[0] * up[1] - T[1] * up[0]], sl = Math.hypot(...s) || 1;
      const S: V3 = [s[0] / sl, s[1] / sl, s[2] / sl], W: V3 = [T[1] * S[2] - T[2] * S[1], T[2] * S[0] - T[0] * S[2], T[0] * S[1] - T[1] * S[0]];
      if (i > 0) v += Math.hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2]);
      for (let j = 0; j <= sides; j++) {
        const h = (j / sides) * Math.PI * 2, c = Math.cos(h), e = Math.sin(h);
        const n: V3 = [S[0] * c + W[0] * e, S[1] * c + W[1] * e, S[2] * c + W[2] * e];
        vert([q[0] + n[0] * q[3], q[1] + n[1] * q[3], q[2] + n[2] * q[3]], n, (j / sides) * Math.PI * 2 * Math.max(0.1, pts[0][3]), v, tint, k, matter);
      }
    });
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < sides; j++) { const q = base + i * (sides + 1) + j, l = q + sides + 1; idx.push(q, l, q + 1, q + 1, l, l + 1); }
  };
  /** Prisme triangulaire (pignon) : base `w` centrée, hauteur `h`, épaisseur `t`. */
  const gable = (w: number, h: number, t: number, x: number, y: number, z: number, tint: Rgb, matter: Matter = 'enduit', ry = 0): void => at(x, y, z, ry, () => {
    const a = w / 2, k = shade();
    for (const s of [1, -1]) {
      const n: V3 = [0, 0, s], i = vert([-a, 0, (t / 2) * s], n, 0, 0, tint, k, matter);
      vert([a, 0, (t / 2) * s], n, w, 0, tint, k, matter); vert([0, h, (t / 2) * s], n, a, h, tint, k, matter);
      if (s > 0) idx.push(i, i + 2, i + 1); else idx.push(i, i + 1, i + 2);
    }
  });
  /** Bloc de pierre brute, facetté : centre et demi-axes ; `round` < 1 l'équarrit (pierre levée, cristal). */
  const rock = (rx: number, ry: number, rz: number, x: number, y: number, z: number, tint: Rgb, matter: Matter = 'uni', bump = 0.35, rows = 4, round = 1): void => {
    const cols = rows + 2, salt = Math.floor(rnd() * 999), k0 = shade();
    const p = (i: number, j: number): V3 => {
      const a = ((j % cols) / cols) * Math.PI * 2 + (i % 2) * (Math.PI / cols), t = (i / rows) * Math.PI, m = 1 + (hash2(i, i === 0 || i === rows ? 0 : j % cols, salt) - 0.5) * bump;
      const s = Math.sin(t) ** round, c = Math.cos(t);
      return [x + s * Math.cos(a) * rx * m, y + Math.sign(c) * Math.abs(c) ** round * ry * m, z + s * Math.sin(a) * rz * m];
    };
    const tri = (a: V3, b: V3, c: V3): void => {
      const n: V3 = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
      const out = n[0] * (a[0] - x) + n[1] * (a[1] - y) + n[2] * (a[2] - z) < 0 ? -1 : 1, l = (Math.hypot(...n) || 1) * out;
      const N: V3 = [n[0] / l, n[1] / l, n[2] / l], i = pos.length / 3;
      for (const q of [a, b, c]) vert(q, N, q[0] + q[2] * 0.7, q[1] + q[2] * 0.7 - q[0] * 0.3, tint, k0 * (0.86 + 0.16 * ((q[1] - y) / ry)), matter);
      if (out > 0) idx.push(i, i + 2, i + 1); else idx.push(i, i + 1, i + 2);
    };
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const odd = i % 2, a = p(i, j), b = p(i, j + 1);
        if (i > 0) tri(a, b, p(i + 1, j + odd));
        if (i < rows - 1) tri(odd ? a : b, p(i + 1, j + 1), p(i + 1, j));
      }
    }
  };
  /** Toit à deux pans incurvés (faîte selon X), avant-toits relevés, faîte qui plie entre ses deux bouts, rives en bois. */
  const roof = (w: number, d: number, y: number, h: number, tint: Rgb, matter: Matter = 'tuile', trim: Rgb = [0.3, 0.21, 0.14], over = 0.42): void => {
    const nx = 6, ns = 4, a = w / 2 + over, b = d / 2 + over;
    const p = (i: number, s: number, side: number): V3 => {
      const u = (i / nx) * 2 - 1, t = s / ns;
      return [u * a, y - 0.16 + (h + 0.16) * (1 - t) ** 1.28 + 0.22 * u * u * (1 - t * 0.5) + 0.05 * t * t, side * t * b];
    };
    for (const side of [1, -1]) {
      const k = shade();
      let v = 0;
      for (let s = ns; s > 0; s--) {
        const step = Math.hypot(p(0, s, 1)[1] - p(0, s - 1, 1)[1], b / ns);
        for (let i = 0; i < nx; i++) {
          const q = side > 0 ? [p(i, s, side), p(i + 1, s, side), p(i + 1, s - 1, side), p(i, s - 1, side)] : [p(i + 1, s, side), p(i, s, side), p(i, s - 1, side), p(i + 1, s - 1, side)];
          face(q[0], q[1], q[2], q[3], tint, matter, k, (side > 0 ? i : -i) * ((2 * a) / nx), v);
        }
        v += step;
      }
      for (const end of [0, nx]) for (let s = ns; s > 0; s--) beam(p(end, s, side), p(end, s - 1, side), 0.12, 0.2, trim); // rives
      for (let i = 0; i < nx; i++) beam(p(i, ns, side), p(i + 1, ns, side), 0.14, 0.1, trim); // égout
    }
    for (let i = 0; i < nx; i++) { const q = p(i, 0, 1), r = p(i + 1, 0, 1); beam([q[0], q[1] + 0.05, 0], [r[0], r[1] + 0.05, 0], 0.22, 0.16, trim); }
  };
  /** Toit en pavillon : quatre pans incurvés vers une pointe. */
  const hip = (w: number, d: number, y: number, h: number, tint: Rgb, matter: Matter = 'tuile', trim: Rgb = [0.3, 0.21, 0.14], over = 0.42): void => {
    const ns = 4, a = w / 2 + over, b = d / 2 + over;
    const p = (s: number, sx: number, sz: number): V3 => { const t = s / ns; return [sx * (0.08 + t * (a - 0.08)), y - 0.14 + (h + 0.14) * (1 - t) ** 1.3 + 0.12 * t ** 4, sz * (0.08 + t * (b - 0.08))]; };
    for (const [s0, s1] of [[[-1, 1], [1, 1]], [[1, 1], [1, -1]], [[1, -1], [-1, -1]], [[-1, -1], [-1, 1]]]) {
      const k = shade();
      let v = 0;
      for (let s = ns; s > 0; s--) {
        face(p(s, s0[0], s0[1]), p(s, s1[0], s1[1]), p(s - 1, s1[0], s1[1]), p(s - 1, s0[0], s0[1]), tint, matter, k, 0, v);
        beam(p(s, s0[0], s0[1]), p(s - 1, s0[0], s0[1]), 0.12, 0.14, trim);
        v += Math.hypot(h / ns, a / ns);
      }
      beam(p(ns, s0[0], s0[1]), p(ns, s1[0], s1[1]), 0.12, 0.12, trim);
    }
  };
  const lamp = (x: number, y: number, z: number, r = 1.1, pool = 3, cold = false): void => { const p = apply([x, y, z]); lamps.push({ x: p[0], y: p[1], z: p[2], r, ground: pool, cold }); };
  /** Fenêtre carrée de côté `s` sur un mur tourné vers +Z local, avec cadre, volets et jardinière. */
  const pane = (x: number, y: number, z: number, s: number, wood: Rgb, shutter: Rgb | null, flowers = false): void => {
    box(s + 0.16, s + 0.16, 0.1, x, y - s / 2 - 0.08, z, wood, 'bois');
    box(s, s, 0.12, x, y - s / 2, z + 0.02, [1, 0.74, 0.36], 'vitre');
    box(0.05, s, 0.15, x, y - s / 2, z + 0.02, wood, 'uni'); box(s, 0.05, 0.15, x, y - 0.025, z + 0.02, wood, 'uni');
    if (shutter) for (const e of [-1, 1]) box(s * 0.46, s + 0.06, 0.06, x + e * (s * 0.76 + 0.06), y - s / 2 - 0.03, z + 0.05, shutter, 'bois');
    if (!flowers) return;
    box(s + 0.3, 0.16, 0.24, x, y - s / 2 - 0.26, z + 0.16, wood, 'bois');
    for (let i = 0; i < 6; i++) rock(0.085, 0.075, 0.085, x + (i / 5 - 0.5) * (s + 0.16), y - s / 2 - 0.06 + rnd() * 0.05, z + 0.17 + rnd() * 0.06, ([[0.95, 0.3, 0.28], [1, 0.8, 0.3], [0.9, 0.9, 0.95], [0.38, 0.55, 0.22]] as Rgb[])[i % 4], 'uni', 0.3, 3);
  };
  /** Feu de camp : cercle de pierres, bûches, flammes et halo. */
  const fire = (x: number, z: number, y = 0, s = 1): void => at(x, y, z, rnd() * 6, () => {
    for (let i = 0; i < 8; i++) rock(0.15 * s, 0.12 * s, 0.13 * s, Math.cos(i * 0.785) * 0.52 * s, 0.05, Math.sin(i * 0.785) * 0.52 * s, [0.5, 0.49, 0.48], 'uni', 0.35, 2);
    for (let i = 0; i < 4; i++) beam([Math.cos(i * 1.57) * 0.42 * s, 0.05, Math.sin(i * 1.57) * 0.42 * s], [0, 0.4 * s, 0], 0.1 * s, 0.1 * s, [0.32, 0.2, 0.13]);
    flame(0, 0.12, 0, s);
    lamp(0, 0.55 * s, 0, 1.9 * s, 4.5 * s);
  });
  /** Flamme : trois langues qui vacillent (le shader déplace les sommets de `feu` selon leur v) ; `cold` : feu follet bleu. */
  const flame = (x: number, y: number, z: number, s = 1, cold = false): void => {
    for (const [dx, dz, h, r, c] of [[0, 0, 0.78, 0.2, [1, 0.55, 0.13]], [0.1, 0.06, 0.5, 0.13, [1, 0.8, 0.35]], [-0.09, -0.05, 0.56, 0.12, [1, 0.42, 0.1]]] as Array<[number, number, number, number, Rgb]>) {
      tube([[x + dx * s, y, z + dz * s, r * s], [x + dx * s, y + h * 0.4 * s, z + dz * s, r * 0.8 * s], [x + dx * s, y + h * s, z + dz * s, 0.01]], cold ? [c[2], c[1], c[0]] : c, 'feu', 5);
    }
  };
  /** Mousse (0 à 1) ou neige (0 à −1) sur le dessus des pièces taillées dans `work`. */
  const covered = (amount: number, work: () => void): void => { const keep = cover; cover = amount; work(); cover = keep; };

  const build = (scene: Scene, name: string): Mesh => {
    const kit = decorKit(scene);
    const mesh = new Mesh(name, scene), data = new VertexData();
    data.positions = pos; data.normals = nor; data.colors = col; data.indices = idx;
    data.applyToMesh(mesh);
    mesh.setVerticesData('matter', mat, false, 4);
    mesh.hasVertexAlpha = false;
    mesh.material = kit.mat;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    return mesh;
  };
  /** Exécute le chantier dans le repère du lieu. */
  const work = (fn: () => void): void => at(root.x, root.y, root.z, root.rot, fn);
  return { rnd, lamps, at, work, box, beam, cyl, tube, gable, rock, roof, hip, face, lamp, pane, fire, flame, covered, build, vertices: () => pos.length / 3,
    /** Altitude du pied du lieu : une hauteur absolue `h` (eau, plancher) se pose à `h - base`. */
    base: root.y };
}
export type Mason = ReturnType<typeof mason>;

/** Halos de toutes les lampes d'un lieu : un seul mesh, invisible le jour (`decorKit(scene).night`). */
export function buildHalos(scene: Scene, name: string, lamps: readonly Lamp[]): Mesh | null {
  if (!lamps.length) return null;
  const pos: number[] = [], uv: number[] = [], corner: number[] = [], col: number[] = [], idx: number[] = [];
  for (const l of lamps) {
    const i = pos.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { pos.push(l.x, l.y, l.z); uv.push(u, v); corner.push((u * 2 - 1) * l.r, (v * 2 - 1) * l.r); col.push(...(l.cold ? [0.35, 0.95, 1.7, 1] : [1, 1, 1, 1])); }
    idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  const mesh = new Mesh(name, scene), data = new VertexData();
  data.positions = pos; data.uvs = uv; data.colors = col; data.indices = idx;
  data.applyToMesh(mesh);
  mesh.setVerticesData('corner', corner, false, 2);
  mesh.material = decorKit(scene).halo;
  mesh.isPickable = false;
  mesh.applyFog = false;
  return mesh;
}
