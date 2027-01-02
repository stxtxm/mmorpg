// Modèles 3D des PNJ du catalogue + marqueurs de quête (« ! » / « ? »). Chaque habitant a sa silhouette, ses
// outils et ses gestes ; sa tenue remplace celle des archétypes et se fond dans les mêmes meshes que son corps
// (character.ts). Un PNJ inconnu reçoit un villageois neutre, jamais le maire ni la forgeronne.

import type { Scene } from '@babylonjs/core/scene';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/instancedMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import {
  ball, bead, belt, blade, bow, box, bracer, braid, buildBeard, buildBody, buildHair, cape, chain, createCharacter, cyl, DEFAULT_DESIGN, dyed, emblem, furCollar, gem, grid,
  hairUnder, hood, hoop, locks, loft, mantle, parted, pauldron, plumb, pouch, quiver, rivets, sash, scalp, shell, SIDES, skirt, solid, strand, torsoOf, v3,
  type Character, type CharacterDesign, type CharacterRig, type CustomLook, type Mount, type Pose,
} from './character';
import { tone, type Paint } from './paint';
import { smoothstep } from './textures';

export interface UniqueNpcModel {
  root: TransformNode;
  char: Character;
  update(dt: number, nowMs: number, playerNear: boolean): void;
  dispose(): void;
}

// Teintes communes des accessoires.
const GOLD = dyed('#e0a93e', 'metal');
const IRON = dyed('#a9b1bd', 'metal');
const DARK_IRON = dyed('#5e646d', 'metal');
const WOOD = dyed('#7a5232', 'leather');
const DARK_WOOD = dyed('#4a3020', 'leather');
const CREAM = dyed('#ece2cb');
const CREAM_DARK = dyed('#b9ab8c');
const PAPER = dyed('#efe3c2');
const INK = dyed('#4a4038');
const WAX = dyed('#b3202c', 'skin');
const FLAME = tone('#ffc861', 'glow');

interface NpcLook {
  design: CharacterDesign;
  dress: (r: CharacterRig) => void;
  /** Posture de repos. */
  stance?: Partial<Pose>;
  /** Gestes ajoutés à la pose visée ; `near` passe de 0 à 1 quand un joueur approche. */
  act?: (to: Pose, t: number, near: number) => void;
}

const npc = (over: Partial<CharacterDesign>): CharacterDesign => ({ ...DEFAULT_DESIGN, archetype: 'mage', ...over });

/** Bras résolu par cinématique inverse pour amener la main à un point : [x, y, z] du bras, coude, axe de l'outil. */
type Arm = readonly [x: number, y: number, z: number, elbow: number, tool: number];
const right = ([x, y, z, e, w]: Arm): Partial<Pose> => ({ armRX: x, armRY: y, armRZ: z, elbowR: e, weapon: w });
const left = ([x, y, z, e, w]: Arm): Partial<Pose> => ({ armLX: x, armLY: -y, armLZ: -z, elbowL: e, off: w });

// Poses de geste : le bras droit amène l'outil où il faut.
const UP_HAMMER = right([-1.21, 0.01, 0.14, -2.28, 2.79]);
const BELL_UP = right([-1.92, 1.79, -0.58, -1.72, 3.71]);
const SPYGLASS = right([-0.95, -1.37, 1.5, -1.69, 4.69]);
const VISOR = right([-0.53, -1.35, 2.6, -1.61, 1.83]);
const CHEERS = right([-0.62, -0.07, 0.12, -1.75, 2.3]);

function blend(to: Pose, pose: Partial<Pose>, k: number): void {
  for (const key in pose) to[key as keyof Pose] += (pose[key as keyof Pose]! - to[key as keyof Pose]) * k;
}
/** Geste périodique : 0 au repos, 1 pendant `hold` secondes toutes les `every` secondes, entrée et sortie douces. */
const gesture = (t: number, every: number, hold: number, ease = 0.6): number => { const c = t % every; return smoothstep(0, ease, c) * smoothstep(hold + ease, hold, c); };

// ---------------------------------------------------------------------------
// Vêtements et accessoires partagés par plusieurs habitants
// ---------------------------------------------------------------------------
const floorOf = (r: CharacterRig): number => -r.g.thigh - r.g.shin * 0.88;

/** Corsage ou pourpoint à encolure en V bordée, sur une chemise ; elle ne monte que là où on la voit. */
function bodice(r: CharacterRig, p: Paint, trim: Paint, shirt: Paint, neck = 0.1): void {
  const hi = (t: number): number => 0.525 - neck * Math.max(0, Math.cos(t)) ** 8;
  r.tube(shell(r.torso, (t) => hi(t) - 0.035, 0.61, 0, 16, 4), r.body, shirt);
  r.tube(shell(r.torso, 0.08, hi, 0.015, 16, 7), r.body, p, r.softBody);
  r.tube(bead(r.torso, hi, 0.014, 16, 0.011), r.body, trim);
}

/** Tablier : pan devant la jupe (mêmes `y1`, `flare`, `folds` qu'elle), bavette, bretelles croisées dans le dos. */
function apron(r: CharacterRig, p: Paint, straps: Paint, y1: number, layer: { flare: number; folds: number }, cut: number, bib = 0.38): void {
  skirt(r, p, y1, { ...layer, cut, arc: [-0.8, 0.8], out: 0.03, lining: p });
  r.flat(grid(6, 4, (u, v) => r.torso.at((u - 0.5) * (1.5 - 0.4 * v), 0.08 + (bib - 0.08) * v, 0.032)), r.body, p, r.softBody);
  const path = [[0.5, bib - 0.02], [0.75, 0.47], [1.3, 0.535], [2.2, 0.5], [2.8, 0.32], [3.35, 0.11]];
  for (const s of SIDES) {
    const pts = Array.from({ length: 16 }, (_, i) => { const t = i / 3, k = Math.min(4, Math.floor(t)), [a, b] = [path[k], path[k + 1]]; return r.torso.at(s * (a[0] + (b[0] - a[0]) * (t - k)), a[1] + (b[1] - a[1]) * (t - k), 0.034); });
    r.tube(strand(pts, v3(0, 0.3, 0), () => 0.018, 0.008, 4, 1), r.body, straps, r.softBody);
  }
}

/** Bâton, lance ou perche dans la main droite : `down` sous le poing, `up` au-dessus. */
const pole = (r: CharacterRig, down: number, up: number, w = 0.019, p = WOOD): void =>
  r.at(loft([[0, -down, 0, w * 1.1, w * 1.1], [0.004, -down * 0.4, 0.003, w, w], [-0.004, up * 0.4, -0.003, w, w], [0, up, 0, w * 0.9, w * 0.9]], 7), r.weaponPivot, 0, 0, 0, p);

function lantern(r: CharacterRig, on: Mount, x: number, y: number, z: number, s = 1): void {
  const n = r.node(on, x, y, z, 0, 0.4, 0, s);
  r.tube(hoop(v3(0, 0.085, 0), 0.032, 0.005, 8, true), n, DARK_IRON);
  r.at(loft([[0, 0.03, 0, 0.056, 0.056], [0, 0.045, 0, 0.05, 0.05], [0, 0.075, 0, 0.012, 0.012]], 6), n, 0, 0, 0, DARK_IRON);
  r.cut(loft([[0, -0.055, 0, 0.032, 0.032], [0, 0, 0, 0.042, 0.042], [0, 0.035, 0, 0.034, 0.034]], 6), n, 0, 0, 0, FLAME);
  r.at(loft([[0, -0.078, 0, 0.05, 0.05], [0, -0.055, 0, 0.05, 0.05], [0, -0.05, 0, 0.03, 0.03]], 6), n, 0, 0, 0, DARK_IRON);
  for (let i = 0; i < 4; i++) { const a = i * 1.571; r.at(cyl(0.1, 0.008, 0.008, 3), n, Math.sin(a) * 0.045, -0.012, Math.cos(a) * 0.045, DARK_IRON); }
}

/** Rouleau de parchemin noué d'un ruban. */
function scroll(r: CharacterRig, on: Mount, x: number, y: number, z: number, rx = 0, rz = 0, l = 0.24): void {
  const n = r.node(on, x, y, z, rx, 0, rz);
  r.at(cyl(l, 0.042, 0.042, 7), n, 0, 0, 0, PAPER);
  r.at(cyl(0.018, 0.047, 0.047, 7), n, 0, 0, 0, WAX);
}

/** Fiole ou flacon bouché. */
function vial(r: CharacterRig, on: Mount, x: number, y: number, z: number, p: Paint, s = 1): void {
  const n = r.node(on, x, y, z, 0, 0, 0, s);
  r.at(loft([[0, -0.045, 0, 0.02, 0.02], [0, -0.03, 0, 0.036, 0.036], [0, 0, 0, 0.036, 0.036], [0, 0.022, 0, 0.014, 0.014], [0, 0.04, 0, 0.014, 0.014]], 8), n, 0, 0, 0, p);
  r.at(cyl(0.022, 0.026, 0.022, 6), n, 0, 0.048, 0, WOOD);
  r.tube(strand([v3(-0.016, 0.004, 0.034), v3(-0.024, -0.012, 0.03), v3(-0.02, -0.028, 0.027)], v3(0, 0, -9), 0.005, 0.003, 4, 0.3), n, CREAM);
}

/** Moustache en croc, de `w` en hauteurs de tête. */
function moustache(r: CharacterRig, p: Paint, w = 0.2): void {
  const { u, skull } = r, at = (x: number, y: number, out: number): Vector3 => { const q = skull.front(x * u, y * u); q.z += out * u; return q; };
  for (const s of SIDES) r.tube(strand([at(0, 0.235, 0.04), at(s * w * 0.4, 0.215, 0.07), at(s * w * 0.85, 0.2, 0.065), at(s * w * 1.25, 0.27, 0.06)], v3(0, 0.1 * u, -0.2 * u), 0.05 * u, 0.045 * u, 6, 0.06), r.head, p);
}

/** Bord de chapeau : nappe annulaire de rayon `r0` à `r1`, haute de `y(angle)` au bord. */
function brim(r: CharacterRig, on: Mount, r0: number, r1: number, y: (t: number) => number, p: Paint, lining: Paint, trim: Paint, reach: (t: number) => number = () => 1): void {
  const at = (t: number, v: number): Vector3 => { const d = r0 + (r1 * reach(t) - r0) * v; return v3(Math.sin(t) * d, y(t) * v ** 1.6, Math.cos(t) * d * 1.06); };
  r.flat(grid(22, 3, (a, v) => at(-a * Math.PI * 2, v)), on, p, undefined, lining);
  r.tube(strand(Array.from({ length: 23 }, (_, i) => at((i / 22) * Math.PI * 2, 1)), v3(0, 9, 0), () => 0.008, 0.007, 4, 1), on, trim);
}

/** Écharpe enroulée au cou, plis marqués. */
const SCARF = solid([[0.54, 0.13, 0.115, 0.125], [0.585, 0.142, 0.125, 0.135], [0.63, 0.13, 0.115, 0.125], [0.66, 0.1, 0.09, 0.1]]);
const scarf = (r: CharacterRig, p: Paint): void => r.tube(shell(SCARF, (t) => 0.535 + 0.012 * Math.cos(3 * t), 0.66, (t, v) => 0.008 + 0.008 * Math.cos(4 * t + v * 9), 16, 4), r.body, p);

// ---------------------------------------------------------------------------
// Les habitants
// ---------------------------------------------------------------------------
/** Une entrée par PNJ du catalogue serveur (test : tests/content-models.test.ts). */
export const NPC_LOOKS: Record<string, NpcLook> = {
  'npc-maire': {
    // Aldric, bourgmestre : manteau de velours ouvert sur un gilet, hermine, chaîne d'office, canne et pli cacheté.
    design: npc({ bodyType: 'stocky', eyeColor: '#4a6a90', skinTone: '#e2b28c', hairColor: '#b4bac6', outfitColor: '#2d4a92', accentColor: '#8e1f2e' }),
    stance: { ...right([-0.2, 0, 0.3, -0.5, 0]), ...left([-0.17, -0.1, 0.21, -1.55, 1.51]) },
    dress: (r) => {
      const { paint: p, torso, body, u, head } = r;
      buildBody(r, p.clothDark, CREAM, p.accentDark, 0.5);
      const layer = { flare: 0.1, folds: 8 }, open = 0.42;
      skirt(r, p.accent, -0.62, { ...layer, cut: -0.2, hem: GOLD, lining: p.accentDark });
      skirt(r, p.cloth, -0.62, { ...layer, arc: [open, Math.PI * 2 - open], out: 0.03, hem: GOLD, lining: p.accentDark });
      r.flat(grid(18, 6, (a, v) => torso.at(open + a * (Math.PI * 2 - 2 * open), 0.07 + 0.45 * v, 0.024)), body, p.cloth, r.softBody);
      for (const s of SIDES) r.tube(strand(Array.from({ length: 6 }, (_, i) => torso.at(s * open, 0.07 + i * 0.085, 0.028)), v3(0, 0.3, -9), () => 0.012, 0.012, 4, 1), body, GOLD, r.softBody);
      for (let i = 0; i < 4; i++) { const q = torso.front(0, 0.16 + i * 0.07, 0.008); r.cut(gem(0.011), body, 0, q.y, q.z, GOLD); }
      belt(r, p.accent, GOLD, 0.055, 0.125, 0.034);
      const ermine = furCollar(r, CREAM, CREAM, 0.5, 0.95);
      for (let i = 0; i < 18; i++) { const q = ermine.at(i * 0.349, 0.455 + 0.04 * (i % 2), 0.04); r.cut(gem(0.009), body, q.x, q.y, q.z, p.black); }
      for (const s of SIDES) { const A = r.arms[s]; r.tube(shell(r.arm, -0.5, -0.4, 0.024, 10, 1), A.arm, CREAM, A.soft); r.tube(bead(r.arm, -0.4, 0.018, 10), A.arm, GOLD, A.soft); }
      // Chaîne d'office
      const link = (t: number): Vector3 => torso.at(t, 0.5 - 0.17 * (1 - (t / 1.25) ** 2), 0.055);
      r.tube(strand(Array.from({ length: 13 }, (_, i) => link((i - 6) * 0.2)), v3(0, 0.4, -9), () => 0.006, 0.006, 4, 1), body, GOLD);
      for (let i = -5; i <= 5; i++) { const q = link(i * 0.24); r.cut(gem(i % 2 ? 0.012 : 0.017), body, q.x, q.y, q.z, GOLD); }
      const seal = link(0);
      r.at(cyl(0.014, 0.08, 0.08, 10), body, 0, seal.y - 0.05, seal.z, GOLD, Math.PI / 2 - 0.1);
      r.cut(gem(0.02), body, 0, seal.y - 0.05, seal.z + 0.008, WAX);
      // Bonnet de velours à plume
      hairUnder(r, 0.12);
      buildBeard(r, p.hair, p.hairDark, 0.42, false);
      const hat = r.node(head, 0, 0.7 * u, -0.02 * u, -0.08, 0, 0.1);
      r.at(loft([[0, -0.03 * u, 0, 0.38 * u, 0.44 * u], [0, 0.06 * u, 0, 0.4 * u, 0.46 * u], [0.02 * u, 0.16 * u, 0, 0.53 * u, 0.57 * u], [0.05 * u, 0.29 * u, -0.03 * u, 0.5 * u, 0.53 * u], [0.09 * u, 0.38 * u, -0.05 * u, 0.3 * u, 0.32 * u], [0.1 * u, 0.4 * u, -0.05 * u, 0.06 * u, 0.06 * u]], 14), hat, 0, 0, 0, p.accent);
      r.at(loft([[0, -0.05 * u, 0, 0.385 * u, 0.445 * u], [0, 0.01 * u, 0, 0.42 * u, 0.48 * u], [0, 0.07 * u, 0, 0.4 * u, 0.46 * u]], 14), hat, 0, 0, 0, GOLD);
      r.tube(strand([[0.38, 0.03, 0.22], [0.5, 0.3, 0.12], [0.52, 0.55, -0.12], [0.44, 0.68, -0.42], [0.34, 0.6, -0.7]].map(([x, y, z]) => v3(x * u, y * u, z * u)), v3(0, 0, 0), (t) => (0.08 + 0.14 * Math.sin(t * Math.PI)) * u, 0.03 * u, 6, 0.1), hat, CREAM);
      r.cut(gem(0.05 * u), hat, 0.4 * u, 0.03 * u, 0.24 * u, WAX);
      // Canne à pommeau, pli cacheté
      pole(r, 0.93, 0.04, 0.015, DARK_WOOD);
      r.at(ball(0.062, 8), r.weaponPivot, 0, 0.055, 0, GOLD);
      const letter = r.node(r.offhandPivot, 0, 0.06, 0.012, 0.1);
      r.cut(box(0.15, 0.1, 0.01), letter, 0, 0, 0, PAPER);
      for (const s of SIDES) r.at(cyl(0.012, 0.03, 0.03, 7), letter, 0, 0, s * 0.006, WAX, Math.PI / 2);
    },
    act: (to, t, near) => {
      plumb(to);
      // Tend le pli en parlant, le pouce sur le cachet.
      to.armLX -= near * (0.4 + 0.12 * Math.sin(t * 2.4)); to.elbowL += near * 0.45;
      to.headX += near * 0.05 * Math.sin(t * 2.1);
    },
  },

  'npc-marchande': {
    // Mira, apothicaire : béret à pompon, tablier à poches, fioles lumineuses à la ceinture, flacon levé, panier.
    design: npc({ feminine: true, eyeColor: '#5a9a48', skinTone: '#e2b08a', hairColor: '#7a3a1c', outfitColor: '#2a7a55', accentColor: '#d49a34' }),
    stance: { ...right([-0.43, -0.08, 0.09, -2.0, 2.45]), ...left([0.05, -0.2, 0.36, -1.35, 1.3]) },
    dress: (r) => {
      const { paint: p, u, head, body, torso } = r, floor = floorOf(r), layer = { flare: 0.14, folds: 9 };
      buildBody(r, CREAM, null, p.clothDark, 0.3);
      bodice(r, p.cloth, p.accent, CREAM, 0.13);
      skirt(r, p.cloth, floor, { ...layer, hem: p.accent, lining: p.clothDark });
      apron(r, CREAM, CREAM, floor, layer, floor * 0.72, 0.33);
      for (const s of SIDES) skirt(r, CREAM_DARK, floor, { ...layer, cut: -0.3, arc: [s * 0.44 - 0.3, s * 0.44 + 0.3], out: 0.036 });
      belt(r, p.leather, GOLD, 0.07, 0.122, 0.048);
      for (const [a, c] of [[-0.95, '#ff5a68'], [-0.62, '#58d0ff'], [0.62, '#8cf07a'], [0.95, '#ffb84a']] as const) { const q = torso.at(a, 0.045, 0.066); vial(r, body, q.x, q.y, q.z, dyed(c, 'metal'), 0.9); }
      // Châle ocre
      const shawl = mantle(r.g);
      r.tube(shell(shawl, (t) => 0.42 - 0.05 * Math.max(0, -Math.cos(t)) + 0.012 * Math.cos(t * 11), 0.575, 0.004, 33, 3), body, p.accent);
      const pin = shawl.front(0, 0.52, 0.012);
      r.cut(gem(0.018), body, 0, pin.y, pin.z, GOLD);
      buildHair(r, 'braids');
      const hat = r.node(head, 0.03 * u, 0.8 * u, -0.05 * u, -0.16, 0, -0.2);
      r.at(loft([[0, -0.06 * u, 0, 0.37 * u, 0.42 * u], [0, 0.02 * u, 0, 0.42 * u, 0.47 * u], [0.02 * u, 0.12 * u, 0, 0.56 * u, 0.58 * u], [0.04 * u, 0.24 * u, -0.02 * u, 0.46 * u, 0.48 * u], [0.05 * u, 0.31 * u, -0.03 * u, 0.2 * u, 0.2 * u]], 14), hat, 0, 0, 0, p.clothDark);
      r.at(ball(0.18 * u, 7), hat, 0.05 * u, 0.36 * u, -0.03 * u, p.accent);
      vial(r, r.weaponPivot, 0, 0.075, 0, dyed('#ff3a54', 'metal'), 1.9);
      // Panier d'herbes au creux du coude
      const basket = r.node(body, -0.31, 0.0, 0.17, 0, 0.3, 0);
      r.at(loft([[0, -0.09, 0, 0.085, 0.07], [0, -0.02, 0, 0.118, 0.095], [0, 0.03, 0, 0.128, 0.104], [0, 0.034, 0, 0.11, 0.088]], 10), basket, 0, 0, 0, WOOD);
      r.tube(bead(solid([[0, 0.125, 0.102, 0.102], [0.06, 0.125, 0.102, 0.102]]), 0.03, 0, 12, 0.012), basket, DARK_WOOD);
      r.tube(strand([v3(-0.12, 0.02, 0), v3(-0.1, 0.17, 0), v3(0, 0.235, 0), v3(0.1, 0.17, 0), v3(0.12, 0.02, 0)], v3(0, 0, 0), () => 0.012, 0.009, 4, 1), basket, DARK_WOOD);
      for (const [x, z, h, a] of [[-0.05, 0.02, 0.12, -0.4], [0.02, -0.03, 0.15, 0.2], [0.055, 0.03, 0.11, 0.6], [-0.01, 0.045, 0.1, -0.1]]) {
        r.tube(strand([v3(x, 0.02, z), v3(x + a * 0.05, 0.02 + h * 0.6, z), v3(x + a * 0.12, 0.02 + h, z)], v3(x, 0, z - 1), (t) => 0.012 + 0.03 * Math.sin(t * 2.6), 0.012, 5, 0.1), basket, dyed('#5f9a3c'));
      }
      for (const [x, z] of [[-0.06, -0.03], [0.045, -0.005]]) r.at(ball(0.062, 7), basket, x, 0.045, z, WAX);
    },
    act: (to, t, near) => {
      // Mire le flacon à la lumière et le fait tourner.
      to.armRX += 0.1 * Math.sin(t * 1.6); to.headX -= 0.05; to.headY += (1 - near) * 0.22;
      to.armRX -= near * 0.15; to.elbowR += near * (0.35 + 0.18 * Math.sin(t * 3));
      to.lean += near * 0.05; to.side += near * 0.05 * Math.sin(t * 1.5);
    },
  },

  'npc-chasseur': {
    // Rowan, chasseur : tête de loup en capuche, pelisse grise, arc au poing, dague.
    design: npc({ race: 'elf', eyeColor: '#56e288', skinTone: '#dfc19c', hairColor: '#6a4a26', outfitColor: '#45602f', accentColor: '#5e4026' }),
    stance: { ...left([-0.35, 0.1, 0.22, -0.7, 2.1]), ...right([0.05, 0, 0.2, -0.45, 2.75]) },
    dress: (r) => {
      const { paint: p, u, head, torso, body } = r, fur = dyed('#8b8c90'), dark = dyed('#55565c');
      buildBody(r, p.clothDark, null, p.leatherDark, 0.85);
      skirt(r, p.cloth, -0.32, { flare: 0.07, folds: 7, hem: p.leatherDark, lining: p.clothDark });
      bodice(r, p.leather, p.leatherDark, p.cloth, 0.12);
      belt(r, p.leatherDark, p.ivory);
      pouch(r, -1.4, 0);
      for (const s of SIDES) bracer(r, s, p.leather, p.leatherDark, -0.52, -0.33);
      sash(r, -1, p.leatherDark, 0.022, 0.026);
      furCollar(r, fur, dark, 0.5, 1.05);
      // Collier de crocs
      for (let i = -3; i <= 3; i++) { const q = torso.at(i * 0.24, 0.425 + 0.006 * i * i, 0.032); r.tube(strand([q, q.add(v3(0, -0.022, 0.006)), q.add(v3(0, -0.05, 0))], v3(0, q.y, 0), 0.009, 0.009, 4, 0.05), body, p.ivory); }
      // Tête de loup : calotte, museau qui avance au-dessus du front, oreilles, crocs
      hairUnder(r, 0.3, 0.7);
      r.tube(shell(r.skull, (t) => u * (0.74 - 0.42 * smoothstep(0.7, 1.9, Math.abs(((t + Math.PI) % 6.2832 + 6.2832) % 6.2832 - Math.PI)) + 0.025 * Math.cos(t * 11)), 0.99 * u, 0.13 * u, 22, 5), head, fur);
      r.at(loft([[0, 0.9 * u, 0.1 * u, 0.33 * u, 0.24 * u], [0, 0.93 * u, 0.36 * u, 0.24 * u, 0.17 * u], [0, 0.86 * u, 0.58 * u, 0.13 * u, 0.1 * u], [0, 0.83 * u, 0.72 * u, 0.095 * u, 0.08 * u], [0, 0.82 * u, 0.77 * u, 0.05 * u, 0.05 * u]], 9, 0.2), head, 0, 0, 0, fur);
      r.at(ball(0.11 * u, 6), head, 0, 0.88 * u, 0.79 * u, p.black);
      for (const s of SIDES) {
        r.tube(strand([v3(s * 0.2 * u, 1.0 * u, 0.02 * u), v3(s * 0.27 * u, 1.18 * u, 0), v3(s * 0.31 * u, 1.36 * u, -0.05 * u)], v3(s * 0.2 * u, 1.1 * u, -3), 0.1 * u, 0.05 * u, 5, 0.06), head, dark);
        r.tube(strand([v3(s * 0.12 * u, 1.02 * u, 0.42 * u), v3(s * 0.19 * u, 1.05 * u, 0.36 * u), v3(s * 0.25 * u, 1.03 * u, 0.28 * u)], v3(0, 0.9 * u, 0.2 * u), 0.03 * u, 0.02 * u, 4, 0.3), head, p.black);
        r.tube(strand([v3(s * 0.085 * u, 0.78 * u, 0.66 * u), v3(s * 0.09 * u, 0.7 * u, 0.67 * u), v3(s * 0.085 * u, 0.63 * u, 0.65 * u)], v3(0, 0.7 * u, 0), 0.028 * u, 0.028 * u, 4, 0.05), head, p.ivory);
      }
      cape(r, fur, dark, null, -0.45, 0.1, 0.09);
      quiver(r);
      // Dague au côté
      const knife = r.node(r.hips, 0.2 * r.g.hip, -0.04, 0.06, -0.15, 0, 0.12);
      r.at(loft([[0, -0.17, 0, 0.008, 0.006], [0, -0.14, 0, 0.022, 0.012], [0, 0.03, 0, 0.028, 0.015]], 7), knife, 0, 0, 0, p.leatherDark);
      r.at(cyl(0.02, 0.07, 0.07, 6), knife, 0, 0.035, 0, GOLD);
      r.at(cyl(0.09, 0.034, 0.028, 6), knife, 0, 0.09, 0, p.ivory);
      bow(r);
    },
    act: (to, t, near) => {
      // Aux aguets : le regard balaie, s'arrête, repart.
      to.headY = (1 - near) * 0.55 * Math.sin(t * 0.55 + 0.6 * Math.sin(t * 1.1));
      to.lean += 0.05;
    },
  },

  'npc-forgeron': {
    // Bruni, forgeronne naine : lunettes de laiton, tablier de cuir, gants ; elle martèle un fer rouge tenu à la pince.
    design: npc({ race: 'dwarf', bodyType: 'stocky', feminine: true, eyeColor: '#f08c28', skinTone: '#d6a076', hairColor: '#c04c1c', outfitColor: '#7a4a34', accentColor: '#4a4f58' }),
    stance: { ...right([-0.18, -0.09, -0.28, -1.39, 3.0]), ...left([-0.02, 0.04, -0.46, -1.25, 2.9]), legLZ: -0.14, legRZ: 0.16 },
    dress: (r) => {
      const { paint: p, u, head, torso, body } = r, glove = dyed('#5a3a24', 'leather'), layer = { flare: 0.08, folds: 8 };
      buildBody(r, p.skin, null, p.clothDark, 0.55, glove);
      skirt(r, p.cloth, -0.34, { ...layer, cut: -0.2, lining: p.clothDark });
      bodice(r, p.cloth, p.clothDark, CREAM_DARK, 0.1);
      apron(r, p.leatherDark, p.leather, -0.34, layer, -0.34, 0.4);
      rivets(r, body, SIDES.flatMap((s) => [0.14, 0.38].map((y) => torso.at(s * 0.52, y, 0.036))), 0.018, GOLD);
      belt(r, p.leather, GOLD, 0.06, 0.125, 0.05);
      for (const s of SIDES) {
        const A = r.arms[s];
        r.tube(shell(r.arm, -0.54, -0.3, (_t, v) => 0.012 + 0.02 * v * v, 10, 3), A.arm, glove, A.soft);
        r.tube(bead(r.arm, -0.3, 0.026, 10), A.arm, p.leather, A.soft);
        r.tube(bead(r.arm, -0.1, 0.004, 10, 0.012), A.arm, GOLD);
      }
      buildHair(r, 'braids');
      // Lunettes de forge relevées sur le front
      const g0 = r.skull.front(0, 0.8 * u, 0.13 * u);
      for (const s of SIDES) {
        const n = r.node(head, s * 0.15 * u, g0.y, g0.z - 0.02 * u, -0.35, s * 0.3, 0);
        r.at(loft([[0, 0, -0.08 * u, 0.13 * u, 0.13 * u], [0, 0, 0.05 * u, 0.13 * u, 0.13 * u], [0, 0, 0.06 * u, 0.1 * u, 0.1 * u]], 10), n, 0, 0, 0, GOLD);
        r.at(loft([[0, 0, 0.05 * u, 0.098 * u, 0.098 * u], [0, 0, 0.075 * u, 0.06 * u, 0.06 * u]], 10), n, 0, 0, 0, dyed('#8fd0e8', 'metal'));
      }
      r.tube(shell(r.skull, 0.76 * u, 0.83 * u, 0.115 * u, 18, 1), head, p.leatherDark);
      // Marteau de forge, pince et barre rougie
      const W = r.weaponPivot, O = r.offhandPivot;
      r.at(loft([[0, -0.12, 0, 0.016, 0.018], [0, 0.34, 0, 0.014, 0.016]], 7), W, 0, 0, 0, WOOD);
      r.at(loft([[0, 0.34, -0.1, 0.045, 0.045], [0, 0.34, -0.085, 0.056, 0.056], [0, 0.34, 0.03, 0.05, 0.05], [0, 0.34, 0.09, 0.03, 0.05], [0, 0.34, 0.12, 0.012, 0.05]], 8, 0.7), W, 0, 0, 0, DARK_IRON);
      for (const s of SIDES) r.tube(strand([v3(s * 0.022, -0.12, 0), v3(s * 0.016, 0.02, 0), v3(-s * 0.012, 0.13, 0), v3(-s * 0.026, 0.2, 0), v3(-s * 0.008, 0.27, 0)], v3(0, 0, 9), () => 0.009, 0.012, 4, 1), O, DARK_IRON);
      r.cut(box(0.036, 0.2, 0.03), O, 0, 0.34, 0, tone('#ff7a2a', 'glow'));
      r.cut(box(0.03, 0.07, 0.026), O, 0, 0.46, 0, tone('#ffd06a', 'glow'));
    },
    act: (to, t, near) => {
      // Trois coups, une pause pour juger le fer ; elle s'arrête quand on lui parle.
      const c = (t * 1.35) % 5, beat = c < 3 ? c % 1 : 1, up = smoothstep(0, 0.45, beat) * smoothstep(0.62, 0.5, beat);
      const k = up * (1 - near);
      blend(to, UP_HAMMER, k);
      to.lean += (0.2 - 0.12 * k) * (1 - near); to.headX += 0.22 * (1 - near); to.headY *= 0.2;
      to.twist += 0.16 * k;
    },
  },

  'npc-crieuse': {
    // Edda, crieuse publique : tricorne, long habit bleu galonné d'or, jabot, cloche à main, affiches sous le bras.
    design: npc({ feminine: true, eyeColor: '#6a8a3c', skinTone: '#eac3a0', hairColor: '#b0522a', outfitColor: '#2a4c9c', accentColor: '#c9a03a' }),
    stance: { ...right([0.1, 0.1, 0.12, -1.75, 1.75]), ...left([-0.05, -0.3, 0.2, -1.5, 1.3]) },
    dress: (r) => {
      const { paint: p, u, head, torso, body } = r, open = 0.34, layer = { flare: 0.13, folds: 8 };
      buildBody(r, p.cloth, CREAM, p.clothDark, 0.62);
      skirt(r, p.cloth, -0.62, { ...layer, arc: [open, Math.PI * 2 - open], out: 0.02, hem: GOLD, lining: dyed('#a8262e') });
      r.flat(grid(18, 6, (a, v) => torso.at(open + a * (Math.PI * 2 - 2 * open), 0.07 + 0.45 * v, 0.02)), body, p.cloth, r.softBody);
      belt(r, p.accentDark, GOLD, 0.07, 0.12, 0.028);
      for (const s of SIDES) {
        r.tube(strand(Array.from({ length: 6 }, (_, i) => torso.at(s * open, 0.07 + i * 0.088, 0.024)), v3(0, 0.3, -9), () => 0.016, 0.01, 4, 1), body, GOLD, r.softBody);
        for (let i = 0; i < 3; i++) { const q = torso.at(s * (open + 0.16), 0.2 + i * 0.08, 0.026); r.cut(gem(0.012), body, q.x, q.y, q.z, GOLD); }
        const A = r.arms[s];
        r.tube(shell(r.arm, -0.5, -0.36, (_t, v) => 0.02 + 0.014 * v, 10, 1), A.arm, dyed('#a8262e'), A.soft);
        r.tube(bead(r.arm, -0.36, 0.03, 10), A.arm, GOLD, A.soft);
        r.tube(shell(r.arm, -0.535, -0.495, (t) => 0.018 + 0.008 * Math.cos(t * 6), 12, 1), A.arm, CREAM, A.soft);
      }
      // Jabot de dentelle
      for (const [y, w] of [[0.53, 0.05], [0.47, 0.062], [0.405, 0.05]]) { const q = torso.front(0, y, 0.02); r.at(loft([[0, 0.03, -0.01, w * 0.5, 0.012], [0, 0, 0.008, w * 0.85, 0.02], [0, -0.04, 0.004, w, 0.014]], 9), body, 0, q.y, q.z, CREAM); }
      r.tube(shell(solid([[0.55, 0.1, 0.08, 0.09], [0.62, 0.084, 0.076, 0.082]]), 0.55, 0.63, 0.008, 12, 1), body, CREAM);
      // Catogan roux, tricorne
      hairUnder(r, 0.1);
      braid(r, head, [v3(0, 0.36 * u, -0.46 * u), v3(0, 0.1 * u, -0.62 * u), v3(0, -0.3 * u, -0.66 * u), v3(0, -0.72 * u, -0.6 * u)], 0.085 * u, p.hair, chain([head, body], [0.56], 0.1));
      const hat = r.node(head, 0, 0.74 * u, -0.02 * u, -0.1);
      brim(r, hat, 0.36 * u, 0.86 * u, (t) => 0.2 * u * (1 - Math.cos(3 * t)), p.clothDark, p.cloth, GOLD, (t) => 0.8 + 0.2 * Math.cos(3 * t));
      r.at(loft([[0, -0.03 * u, 0, 0.375 * u, 0.42 * u], [0, 0.14 * u, 0, 0.37 * u, 0.41 * u], [0, 0.27 * u, -0.01 * u, 0.31 * u, 0.34 * u], [0, 0.33 * u, -0.01 * u, 0.16 * u, 0.18 * u]], 12), hat, 0, 0, 0, p.clothDark);
      r.tube(strand([[-0.34, 0.16, 0.24], [-0.46, 0.42, 0.1], [-0.44, 0.62, -0.2], [-0.3, 0.6, -0.52]].map(([x, y, z]) => v3(x * u, y * u, z * u)), v3(0, 0, 0), (t) => (0.05 + 0.08 * Math.sin(t * 3)) * u, 0.03 * u, 6, 0.1), hat, WAX);
      r.cut(gem(0.055 * u), hat, -0.35 * u, 0.16 * u, 0.27 * u, GOLD);
      // Cloche (poignée dans le poing) et rouleaux d'affiches
      const W = r.weaponPivot;
      r.at(loft([[0, -0.07, 0, 0.014, 0.014], [0, 0, 0, 0.017, 0.017], [0, 0.06, 0, 0.022, 0.022], [0, 0.075, 0, 0.01, 0.01]], 7), W, 0, 0, 0, DARK_WOOD);
      r.at(loft([[0, -0.235, 0, 0.078, 0.078], [0, -0.23, 0, 0.09, 0.09], [0, -0.21, 0, 0.074, 0.074], [0, -0.15, 0, 0.055, 0.055], [0, -0.1, 0, 0.047, 0.047], [0, -0.075, 0, 0.022, 0.022]], 12), W, 0, 0, 0, GOLD);
      r.cut(gem(0.022), W, 0, -0.245, 0, DARK_IRON);
      for (const [x, z, l, a] of [[-0.25, 0.04, 0.52, 0.12], [-0.215, 0.075, 0.46, 0.02], [-0.285, 0.0, 0.48, 0.2]]) scroll(r, body, x, 0.24, z, -0.35, a, l);
    },
    act: (to, t, near) => {
      // Toutes les 6 s, lève la cloche et l'agite en criant.
      const k = gesture(t, 6, 1.7, 0.35) * (1 - near);
      blend(to, BELL_UP, k);
      to.weapon += k * 0.5 * Math.sin(t * 24); to.headX -= 0.16 * k; to.lean -= 0.07 * k;
      to.elbowL += near * 0.3; to.armLZ -= near * (0.25 + 0.2 * Math.sin(t * 2.6)); to.headX += near * 0.05 * Math.sin(t * 3.1);
    },
  },

  'npc-eclaireur': {
    // Perrin, éclaireur : cape verte, longue-vue de laiton portée à l'œil, besace, carte roulée.
    design: npc({ eyeColor: '#4a7a3a', skinTone: '#e2b48e', hairColor: '#7a4c26', outfitColor: '#66753e', accentColor: '#2f7a38' }),
    stance: { ...right([0.1, 0, 0.16, -1.1, 2.4]), ...left([0.05, 0, 0.2, -0.5, 1.57]) },
    dress: (r) => {
      const { paint: p, u, head, body, g } = r;
      buildBody(r, CREAM_DARK, null, p.leatherDark, 0.8);
      skirt(r, p.cloth, -0.26, { flare: 0.06, folds: 7, hem: p.accent, lining: p.clothDark });
      bodice(r, p.cloth, p.leatherDark, CREAM_DARK, 0.14);
      belt(r, p.leatherDark, GOLD);
      for (const s of SIDES) bracer(r, s, p.leather, p.leatherDark, -0.52, -0.36);
      // Capuche rabattue sur les épaules, broche
      const cowl = mantle(g);
      r.tube(shell(cowl, (t) => 0.42 + 0.02 * Math.cos(t * 6), 0.62, (t, v) => 0.006 + 0.03 * v * Math.max(0, -Math.cos(t)), 22, 5), body, p.accent);
      const pin = cowl.front(0, 0.5, 0.01);
      r.cut(gem(0.02), body, 0, pin.y, pin.z, GOLD);
      cape(r, p.accent, p.accentDark, null, -0.56);
      buildHair(r, 'hero');
      r.tube(shell(r.skull, 0.69 * u, 0.745 * u, 0.07 * u, 18, 1), head, p.accent);
      // Besace et carte
      sash(r, 1, p.leatherDark, 0.02, 0.03);
      const bag = r.node(r.hips, -0.21 * g.hip, 0.0, 0.0, 0, -Math.PI / 2, 0.06);
      r.at(loft([[0, -0.11, 0, 0.09, 0.03], [0, -0.09, 0, 0.1, 0.045], [0, 0.03, 0, 0.095, 0.042], [0, 0.05, 0, 0.08, 0.025]], 9, 0.5), bag, 0, 0, 0, p.leather);
      r.at(loft([[0, -0.04, 0.042, 0.06, 0.01], [0, 0.03, 0.036, 0.1, 0.022], [0, 0.056, 0, 0.09, 0.03]], 9, 0.5), bag, 0, 0, 0, p.leatherDark);
      r.cut(gem(0.012), bag, 0, -0.035, 0.056, GOLD);
      scroll(r, bag, 0.02, 0.09, 0.0, 0.2, 0.35, 0.2);
      // Longue-vue
      const W = r.weaponPivot;
      r.at(loft([[0, -0.13, 0, 0.03, 0.03], [0, -0.115, 0, 0.03, 0.03], [0, -0.1, 0, 0.021, 0.021], [0, 0.02, 0, 0.022, 0.022]], 9), W, 0, 0, 0, GOLD);
      r.at(loft([[0, 0, 0, 0.028, 0.028], [0, 0.13, 0, 0.029, 0.029]], 9), W, 0, 0, 0, p.leatherDark);
      r.at(loft([[0, 0.12, 0, 0.034, 0.034], [0, 0.15, 0, 0.034, 0.034], [0, 0.16, 0, 0.031, 0.031], [0, 0.29, 0, 0.038, 0.038], [0, 0.3, 0, 0.044, 0.044], [0, 0.32, 0, 0.044, 0.044]], 9), W, 0, 0, 0, GOLD);
    },
    act: (to, t, near) => {
      const k = gesture(t, 7.5, 2.6) * (1 - near);
      blend(to, SPYGLASS, k);
      to.headY *= 1 - k; to.headZ += 0.06 * k; to.yaw += 0.5 * k * Math.sin(t * 0.6); to.lean += 0.06 * k;
    },
  },

  'npc-garde': {
    // Tomas, garde : casque à nasal, cotte de mailles, tabard à écu, lance haute, bouclier rond.
    design: npc({ bodyType: 'stocky', eyeColor: '#5a6a78', skinTone: '#d8a982', hairColor: '#3a2a1a', outfitColor: '#9a2c2c', accentColor: '#c9a03a' }),
    stance: { ...right([-0.5, 0, 0.2, -0.95, 0]), ...left([-0.05, 0, 0.26, -1.0, 0.6]), legLZ: -0.1, legRZ: 0.12 },
    dress: (r) => {
      const { paint: p, u, head, body, torso, g } = r, layer = { flare: 0.07, folds: 8 };
      buildBody(r, DARK_IRON, DARK_IRON, p.leatherDark, 0.6);
      skirt(r, DARK_IRON, -0.42, { ...layer, cut: -0.24 });
      for (const m of [0, Math.PI]) skirt(r, p.cloth, -0.42, { ...layer, arc: [m - 0.62, m + 0.62], out: 0.032, hem: GOLD, lining: p.clothDark });
      const hi = (t: number): number => 0.5 - 0.09 * Math.max(0, Math.cos(t)) ** 8;
      r.tube(shell(torso, 0.08, hi, 0.018, 18, 5), body, p.cloth, r.softBody);
      r.tube(bead(torso, hi, 0.018, 18), body, GOLD);
      // Écu d'or brodé
      emblem(r, [[0.25, 0], [0.3, 0.05], [0.385, 0.052]], 0.026, GOLD);
      belt(r, p.leather, p.steel, 0.07, 0.125, 0.04);
      pouch(r, -1.6, 0);
      for (const s of SIDES) {
        const n = r.node(r.arms[s].pad, s * 0.02, 0.02, 0, 0, 0, -s * 0.4, v3(0.115 * g.limb ** 0.5, 0.1, 0.12));
        r.tube(shell(solid([[-0.5, 1, 1, 1], [0.1, 1, 1, 1], [0.6, 0.7, 0.7, 0.7], [0.9, 0.05, 0.05, 0.05]]), -0.5, 0.9, 0, 12, 4), n, p.steel);
        r.tube(shell(solid([[-0.7, 1.06, 1.06, 1.06], [-0.3, 1.06, 1.06, 1.06]]), -0.66, -0.4, 0.05, 12, 1, 0, 0.1), n, GOLD);
        bracer(r, s, p.leather, p.steelDark, -0.51, -0.34);
      }
      // Camail et casque à nasal
      r.tube(shell(solid([[0.43, 0.2, 0.15, 0.17], [0.52, 0.16, 0.12, 0.145], [0.6, 0.12, 0.1, 0.12], [0.68, 0.125, 0.11, 0.15]]), 0.44, 0.68, 0.004, 18, 4), body, DARK_IRON, chain([head, body], [0.6], 0.06));
      r.tube(shell(r.skull, (t) => u * (0.2 + 0.56 * smoothstep(1.25, 0.85, Math.abs(Math.atan2(Math.sin(t), Math.cos(t))))), 0.8 * u, 0.055 * u, 20, 3), head, DARK_IRON);
      const helm = solid([[0.64, 0.41, 0.46, 0.5], [0.78, 0.4, 0.45, 0.49], [0.95, 0.31, 0.35, 0.39], [1.08, 0.17, 0.19, 0.22], [1.19, 0.03, 0.03, 0.05]].map(([y, w, f, b]) => [y * u, w * u, f * u, b * u] as const));
      r.tube(shell(helm, 0.66 * u, 1.19 * u, 0.004, 16, 6), head, p.steel);
      r.tube(bead(helm, 0.69 * u, 0.006, 16, 0.03 * u), head, GOLD);
      r.tube(strand([-1, -0.5, 0, 0.5, 1].map((a) => v3(0, (0.72 + 0.49 * Math.cos(a * 1.45)) * u, 0.5 * Math.sin(a * 1.45) * u)), v3(9, 0, 0), () => 0.02 * u, 0.02 * u, 4, 1), head, GOLD);
      r.at(loft([[0, 0.31 * u, 0.5 * u, 0.035 * u, 0.02 * u], [0, 0.4 * u, 0.5 * u, 0.055 * u, 0.025 * u], [0, 0.68 * u, 0.47 * u, 0.045 * u, 0.03 * u]], 6, 0.5), head, 0, 0, 0, p.steel);
      moustache(r, p.hair, 0.15);
      // Lance et bouclier
      pole(r, 1.13, 1.0);
      blade(r, r.node(r.weaponPivot, 0, 1.02, 0), [[-0.02, 0.012], [0.06, 0.042], [0.26, 0]], 0.014, p.steelLight);
      r.at(cyl(0.05, 0.046, 0.05, 7), r.weaponPivot, 0, 0.98, 0, GOLD);
      const o = r.node(r.offhandPivot, -0.07, 0.1, 0.02, 0, -Math.PI / 2 + 0.35, 0);
      r.at(loft([[0, 0, -0.01, 0.255, 0.255], [0, 0, 0.012, 0.255, 0.255], [0, 0, 0.034, 0.16, 0.16], [0, 0, 0.042, 0.03, 0.03]], 16), o, 0, 0, 0, p.cloth);
      r.tube(hoop(v3(0, 0, 0.006), 0.258, 0.017, 18, true), o, p.steel);
      r.at(loft([[0, 0, 0.02, 0.07, 0.07], [0, 0, 0.055, 0.055, 0.055], [0, 0, 0.075, 0.015, 0.015]], 10), o, 0, 0, 0, GOLD);
      for (let i = 0; i < 4; i++) r.cut(box(0.03, 0.15, 0.012), r.node(o, 0, 0, 0.026, 0, 0, i * 1.571 + 0.785), 0, 0.145, 0, GOLD, 0.12);
    },
    act: (to, t, near) => {
      plumb(to);
      to.headY = (1 - near) * 0.42 * Math.sin(t * 0.45);
      // Salut : la lance frappe le sol quand on l'aborde.
      to.armRX -= near * 0.12;
    },
  },

  'npc-ermite': {
    // Ysolde, ermite : robe de brume, longs cheveux blancs, étole de mousse effrangée, bâton noueux à lanterne.
    design: npc({ feminine: true, eyeColor: '#9cc4dc', skinTone: '#e8cdb5', hairColor: '#e9ecf2', outfitColor: '#7f7c94', accentColor: '#5f7448' }),
    stance: { ...right([-0.55, 0, 0.12, -1.0, 0]), ...left([0.02, -0.3, 0.14, -1.35, 1.2]), lean: 0.1, headX: 0.04 },
    dress: (r) => {
      const { paint: p, body, torso } = r, floor = floorOf(r), layer = { flare: 0.12, folds: 10 };
      buildBody(r, p.cloth, p.cloth, p.clothDark, 0.2);
      skirt(r, p.cloth, floor, { ...layer, lining: p.clothDark });
      skirt(r, p.clothDark, floor, { ...layer, cut: floor * 0.6, arc: [0.5, Math.PI * 2 - 0.5], out: 0.028 });
      sash(r, 1, p.accentDark, 0.014, 0.03, 0.1, 0.03);
      belt(r, p.accentDark, p.ivory, 0.075, 0.112, 0.024);
      const wrap = mantle(r.g);
      for (const [i, y] of [0.33, 0.39].entries()) r.tube(shell(wrap, (t) => y + 0.03 * Math.cos(t * 9 + i * 2) + 0.05 * Math.cos(t), 0.6, 0.004 + i * 0.012, 27, 4), body, i ? p.accent : p.accentDark);
      // Amulettes d'os et d'herbes
      for (let i = -2; i <= 2; i++) { const q = wrap.front(i * 0.035, 0.46 + 0.008 * i * i, 0.03); r.tube(strand([q, q.add(v3(0, -0.03, 0.006)), q.add(v3(0, -0.07, 0.002))], v3(0, q.y, 0), i % 2 ? 0.012 : 0.009, 0.008, 4, 0.1), body, i % 2 ? dyed('#6f8f4c') : p.ivory); }
      const root = torso.at(-1.1, 0.02, 0.05);
      for (const d of [-0.03, 0, 0.03]) r.tube(strand([v3(root.x + d, root.y + 0.06, root.z), v3(root.x + d * 1.4, root.y - 0.03, root.z + 0.01), v3(root.x + d * 2, root.y - 0.1, root.z)], v3(0, 0, 0), 0.016, 0.012, 5, 0.1), r.hips, dyed('#6f8f4c'));
      for (const s of SIDES) {
        const A = r.arms[s];
        r.tube(shell(r.arm, -0.5, -0.26, (t, v) => 0.012 + (1 - v) ** 1.6 * (0.05 + 0.014 * Math.cos(t * 5)), 12, 3).slice(1, -1), A.arm, p.cloth, A.soft, p.clothDark);
      }
      parted(r);
      hairUnder(r, 0.85, 0.7);
      // Bâton noueux à crosse, lanterne suspendue
      const W = r.weaponPivot;
      r.tube(strand([v3(0.01, -1.12, 0), v3(-0.012, -0.7, 0.012), v3(0.01, -0.3, -0.008), v3(-0.006, 0.1, 0.006), v3(0.012, 0.5, 0), v3(-0.004, 0.72, -0.02), v3(0, 0.84, 0.04), v3(0, 0.86, 0.13), v3(0, 0.8, 0.18)], v3(9, 0, 0), (t) => 0.018 + 0.008 * Math.sin(t * 20) ** 2, 0.02, 7, 1), W, WOOD);
      lantern(r, W, 0, 0.66, 0.18, 1.25);
      r.tube(strand([v3(0.02, 0.5, 0.01), v3(0.05, 0.42, 0.02), v3(0.045, 0.3, 0.02)], v3(0, 0.4, 0), 0.03, 0.012, 5, 0.1), W, p.accent);
    },
    act: (to, t, near) => {
      plumb(to);
      // S'appuie sur son bâton et dodeline ; relève la tête quand on approche.
      to.side += 0.035 * Math.sin(t * 0.8); to.headX += (1 - near) * (0.14 + 0.05 * Math.sin(t * 0.5));
      to.armLX -= near * 0.35; to.elbowL += near * (0.25 + 0.15 * Math.sin(t * 1.4));
    },
  },

  'npc-guetteur': {
    // Cael, guetteuse : longue écharpe rouge au vent, cor d'ivoire, arc dans le dos, main en visière.
    design: npc({ race: 'elf', feminine: true, eyeColor: '#5ab8e0', skinTone: '#e9d2b4', hairColor: '#d8b262', outfitColor: '#4c5c74', accentColor: '#c42a2a' }),
    stance: { ...right([0.05, 0, 0.2, -0.4, 1.57]), ...left([0.91, -1.09, 0.09, -1.74, 1.57]) },
    dress: (r) => {
      const { paint: p, u, head, body, g } = r;
      buildBody(r, p.clothDark, null, p.leatherDark, 0.85);
      skirt(r, p.cloth, -0.3, { flare: 0.08, folds: 7, hem: p.leather, lining: p.clothDark });
      skirt(r, p.leather, -0.3, { flare: 0.08, folds: 7, cut: -0.18, arc: [0.6, 5.68], out: 0.03, hem: p.leatherDark });
      bodice(r, p.leather, p.leatherDark, p.cloth, 0.1);
      belt(r, p.leatherDark, p.ivory);
      pouch(r, 1.3, 0);
      for (const s of SIDES) bracer(r, s, p.leather, p.leatherDark, -0.52, -0.33);
      pauldron(r, -1, 0.1, p.leather, p.leatherDark, 2, 0.6, 0.75);
      // Écharpe et ses deux pans portés par les os de la cape
      scarf(r, p.accent);
      const on: Mount = { bone: r.capePivot.bone, m: body.m }, soft = chain([body, r.capePivot, r.capeTail], [0.5, 0.12], 0.14);
      for (const [x, y1, d] of [[-0.05, -0.38, 0], [0.055, -0.24, 0.02]]) {
        r.flat(grid(2, 9, (a, v) => v3(x * (1 + v * 0.9) + (0.5 - a) * -0.1, 0.6 + (y1 - 0.6) * v, -0.13 * g.depth - 0.09 * smoothstep(0, 0.2, v) - 0.05 * v - d + 0.014 * Math.sin(v * 8 + a))), on, p.accent, soft, p.accentDark);
      }
      // Tresse blonde, mèches libres
      parted(r);
      hairUnder(r, 0.12, 0.7);
      braid(r, head, [v3(0, 0.4 * u, -0.5 * u), v3(0, 0.05 * u, -0.66 * u), v3(0.02, -0.5 * u, -0.62 * u), v3(0.03, -1.05 * u, -0.6 * u)], 0.09 * u, p.hair, chain([head, body], [0.56], 0.1));
      // Cor d'ivoire pendu au cou
      const q = r.torso.front(0, 0.22, 0.05), horn = r.node(body, 0, q.y, q.z, 0.25, Math.PI / 2, 0);
      r.at(loft([[0, 0.05, -0.12, 0.012, 0.012], [0, 0.0, -0.09, 0.017, 0.017], [0, -0.045, -0.02, 0.028, 0.028], [0, -0.035, 0.07, 0.042, 0.042], [0, 0.01, 0.13, 0.056, 0.056]], 9), horn, 0, 0, 0, p.ivory);
      r.at(loft([[0, 0.002, 0.122, 0.054, 0.054], [0, 0.01, 0.13, 0.064, 0.064], [0, 0.02, 0.14, 0.056, 0.056]], 9), horn, 0, 0, 0, GOLD);
      for (const s of SIDES) r.tube(strand([v3(s * 0.1, q.y, q.z), r.torso.front(s * 0.1, 0.36, 0.024), r.torso.front(s * 0.085, 0.5, 0.024)], v3(0, 0.3, -9), () => 0.006, 0.005, 4, 1), body, p.leatherDark, r.softBody);
      quiver(r);
      // Arc en travers du dos
      const b = r.node(body, -0.04, 0.33, -0.2 * g.depth, -0.12, 0, -0.62);
      for (const s of SIDES) r.tube(strand([v3(0, s * 0.02, 0), v3(0, s * 0.2, -0.045), v3(0, s * 0.4, -0.02), v3(0, s * 0.54, 0.04), v3(0, s * 0.6, 0.03)], v3(0, 0, 9), (t) => 0.021 - 0.008 * t, 0.012, 6, 0.4), b, WOOD);
    },
    act: (to, t, near) => {
      // Main en visière, elle balaie l'horizon.
      const k = gesture(t, 8, 3) * (1 - near);
      blend(to, VISOR, k);
      to.headY = (1 - near) * (0.35 * Math.sin(t * 0.5) * (1 - k) + 0.12 * k * Math.sin(t)); to.yaw += 0.45 * k * Math.sin(t * 0.7); to.lean += 0.08 * k;
    },
  },

  'npc-passeuse': {
    // Maëlle, passeuse : perche, chapeau à large bord, ciré sombre, rouleau de corde, lanterne à la ceinture.
    design: npc({ feminine: true, eyeColor: '#7a6a3c', skinTone: '#d2a07c', hairColor: '#33221a', outfitColor: '#4c6252', accentColor: '#c98a3a' }),
    stance: { ...right([-0.5, 0, 0.22, -0.95, 0]), ...left([0.91, -1.09, 0.09, -1.74, 1.57]) },
    dress: (r) => {
      const { paint: p, u, head, torso, body } = r, rope = dyed('#c2a472'), hide = dyed('#5c4630', 'leather');
      buildBody(r, CREAM_DARK, null, p.leatherDark, 0.95);
      skirt(r, p.cloth, -0.46, { flare: 0.09, folds: 8, hem: p.clothDark, lining: p.clothDark });
      bodice(r, p.cloth, p.leather, CREAM_DARK, 0.12);
      belt(r, p.leatherDark, GOLD, 0.065, 0.125, 0.026);
      pouch(r, 1.5, 0);
      const q = torso.at(-1.15, 0, 0.09);
      lantern(r, r.hips, q.x, q.y - 0.04, q.z, 0.95);
      // Corde lovée en bandoulière
      for (const [dy, out] of [[0, 0.036], [0.03, 0.044], [-0.03, 0.044]]) {
        const pts = Array.from({ length: 19 }, (_, i) => { const a = (i / 18) * Math.PI * 2; return torso.at(a, 0.3 + dy + 0.205 * Math.sin(a), out); });
        r.tube(strand(pts, v3(0, 0.3, 0), () => 0.0145, 0.0145, 5, 1), body, rope, r.softBody);
      }
      // Pèlerine cirée
      r.tube(shell(mantle(r.g), (t) => 0.4 + 0.012 * Math.cos(t * 5), 0.6, 0.012, 20, 4), body, p.clothDark);
      r.tube(bead(mantle(r.g), 0.6, 0.012, 14), body, p.leather);
      cape(r, p.clothDark, p.leatherDark, null, -0.5, 0.12);
      hairUnder(r, 0.1);
      for (const s of SIDES) braid(r, head, [r.skull.at(s * 1.75, 0.3 * u, 0.06 * u), v3(s * 0.42 * u, 0, 0.05 * u), v3(s * 0.45 * u, -0.3 * u, 0.24 * u), v3(s * 0.4 * u, -0.6 * u, 0.34 * u)], 0.06 * u, p.hair, chain([head, body], [0.52], 0.1));
      const hat = r.node(head, 0, 0.7 * u, -0.02 * u, -0.06);
      brim(r, hat, 0.36 * u, 0.98 * u, (t) => (-0.13 + 0.05 * Math.cos(2 * t + 0.4)) * u, hide, p.leatherDark, p.leatherDark);
      r.at(loft([[0, -0.03 * u, 0, 0.38 * u, 0.43 * u], [0, 0.1 * u, 0, 0.36 * u, 0.41 * u], [0, 0.3 * u, -0.01 * u, 0.29 * u, 0.33 * u], [0, 0.38 * u, -0.02 * u, 0.2 * u, 0.24 * u], [0, 0.35 * u, -0.02 * u, 0.06 * u, 0.1 * u]], 12), hat, 0, 0, 0, hide);
      r.at(loft([[0, 0.0, 0, 0.385 * u, 0.435 * u], [0, 0.05 * u, 0, 0.4 * u, 0.45 * u], [0, 0.1 * u, 0, 0.375 * u, 0.425 * u]], 12), hat, 0, 0, 0, p.accent);
      pole(r, 1.13, 1.45, 0.02);
      r.at(cyl(0.1, 0.03, 0.05, 7), r.weaponPivot, 0, -1.08, 0, DARK_IRON);
      for (const y of [0.35, 0.39]) r.at(cyl(0.02, 0.05, 0.05, 7), r.weaponPivot, 0, y, 0, rope);
    },
    act: (to, t, near) => {
      plumb(to);
      to.side += 0.03 * Math.sin(t * 0.7); // le pied marin, même à terre
      to.headY = (1 - near) * 0.5 * Math.sin(t * 0.4);
      to.elbowL += near * 0.3; to.armLX -= near * 0.5;
    },
  },

  'npc-veilleur': {
    // Halvard, veilleur des crêtes : pelisse blanche, capuchon de fourrure, barbe givrée, lance courte ; il grelotte.
    design: npc({ bodyType: 'stocky', eyeColor: '#8ab8e0', skinTone: '#dda98a', hairColor: '#cfd8e2', outfitColor: '#c3cad6', accentColor: '#4c6a8c' }),
    stance: { ...right([-0.5, 0, 0.12, -0.95, 0]), ...left([-0.12, -0.75, 0.15, -1.75, 1.2]), lean: 0.07 },
    dress: (r) => {
      const { paint: p, u, head, body, g } = r, fur = dyed('#ece8df'), dark = dyed('#a9a49a'), mitt = dyed('#6d5a48', 'leather');
      p.leather = dyed('#7c6a56', 'leather');
      buildBody(r, p.cloth, p.cloth, p.accentDark, 0.72, mitt);
      const layer = { flare: 0.09, folds: 7 };
      skirt(r, p.cloth, -0.5, { ...layer, lining: dark });
      skirt(r, fur, -0.5, { ...layer, cut: -0.5, out: 0.03, arc: [-0.26, 0.26] });
      r.tube(shell(solid([[-0.6, 0.29 * g.hip, 0.225, 0.235], [-0.42, 0.265 * g.hip, 0.205, 0.215]]), (t) => -0.56 + 0.012 * Math.cos(t * 11), -0.45, 0.012, 33, 1), r.hips, fur, r.softSkirt);
      r.tube(shell(r.torso, 0.06, 0.53, 0.022, 18, 6), body, p.cloth, r.softBody);
      r.flat(grid(2, 6, (a, v) => r.torso.at((a - 0.5) * 0.5, 0.06 + 0.42 * v, 0.036)), body, fur, r.softBody);
      const strap = dyed('#5a4030', 'leather');
      belt(r, strap, p.steel, 0.065, 0.13, 0.044);
      sash(r, 1, strap, 0.02, 0.044);
      pouch(r, -1.4, 0);
      for (const s of SIDES) { const A = r.arms[s]; r.tube(shell(r.arm, -0.5, (t) => -0.4 + 0.012 * Math.cos(t * 7), (t) => 0.024 + 0.01 * Math.cos(t * 7), 21, 1), A.arm, fur, A.soft); const L = r.legs[s], y = -g.thigh - g.shin * 0.3; r.tube(shell(r.leg, y - 0.05, (t) => y + 0.02 + 0.01 * Math.cos(t * 6), (t) => 0.03 + 0.008 * Math.cos(t * 6), 18, 1), L.leg, fur, L.soft); }
      furCollar(r, fur, dark, 0.51, 1.12);
      // Capuchon ourlé de fourrure, barbe raidie par le givre
      const rim = hood(r, p.cloth, p.clothDark);
      r.tube(strand([...rim, rim[0]].map((q, i) => q.add(v3(0, 0, 0.02 + (i % 2) * 0.012))), v3(0, 0.48 * u, -9), (t) => 0.026 + 0.007 * Math.cos(t * 56), 0.03, 6, 1), head, fur);
      buildBeard(r, dyed('#e6edf4'), p.hair, 0.72, false);
scalp(r, 0.03, p.hair);
      pole(r, 1.13, 0.62, 0.02);
      blade(r, r.node(r.weaponPivot, 0, 0.64, 0), [[-0.02, 0.014], [0.08, 0.05], [0.13, 0.034], [0.28, 0]], 0.015, p.steelLight);
      for (const y of [0.56, 0.6]) r.at(cyl(0.024, 0.052, 0.052, 7), r.weaponPivot, 0, y, 0, strap);
      cape(r, p.accent, p.accentDark, null, -0.52, 0.1);
    },
    act: (to, t, near) => {
      plumb(to);
      const cold = 0.012 * Math.sin(t * 34) * gesture(t, 3.4, 1, 0.3); // frisson par vagues
      to.side += cold; to.headZ += cold; to.armLX += cold * 2;
      to.headX += (1 - near) * 0.1; to.headY *= 0.6;
    },
  },

  'npc-chroniqueuse': {
    // Isaure, chroniqueuse : robe et capuche bleu nuit, lunettes, grand grimoire ouvert, plume, parchemins.
    design: npc({ feminine: true, eyeColor: '#7a8ad8', skinTone: '#ecd4c0', hairColor: '#1f1c26', outfitColor: '#25346e', accentColor: '#b4bed6' }),
    stance: { ...right([-0.18, -0.41, -0.01, -1.8, 1.5]), ...left([-0.11, -0.53, 0.25, -1.52, 1.25]), headX: 0.2 },
    dress: (r) => {
      const { paint: p, u, head, body, torso, g } = r, floor = floorOf(r), layer = { flare: 0.13, folds: 9 }, silver = p.accent;
      buildBody(r, p.cloth, p.cloth, p.clothDark, 0.2);
      skirt(r, p.cloth, floor, { ...layer, hem: silver, lining: p.clothDark });
      skirt(r, p.clothDark, floor, { ...layer, arc: [-0.3, 0.3], cut: floor + 0.06, out: 0.026 });
      belt(r, p.leatherDark, IRON, 0.07, 0.12, 0.022);
      for (const s of SIDES) {
        const A = r.arms[s], bell = (t: number): number => 0.045 * Math.max(0, -Math.cos(t));
        r.tube(shell(r.arm, (t) => -0.49 - bell(t), -0.24, (t, v) => 0.012 + (1 - v) ** 1.6 * (0.05 + 0.018 * Math.cos(t * 4)), 13, 4).slice(1, -1), A.arm, p.cloth, A.soft, p.clothDark);
        r.tube(shell(r.arm, (t) => -0.494 - bell(t), (t) => -0.47 - bell(t), (t, v) => 0.016 + (1 - v * 0.1) ** 1.6 * (0.05 + 0.018 * Math.cos(t * 4)), 13, 1).slice(1, -1), A.arm, silver, A.soft, silver);
      }
      // Pèlerine étoilée, fermoir d'argent, capuche
      const cowl = mantle(g), peak = (t: number): number => 0.46 - 0.1 * Math.abs(Math.cos(t)) ** 4;
      r.tube(shell(cowl, peak, 0.6, 0.008, 22, 5), body, p.clothDark);
      r.tube(bead(cowl, peak, 0.01, 22, 0.01), body, silver);
      for (const a of [-1.9, -1.2, -0.6, 0.6, 1.2, 1.9]) { const q = cowl.at(a, 0.47, 0.014); r.cut(gem(0.009), body, q.x, q.y, q.z, silver); }
      const pin = cowl.front(0, 0.52, 0.014);
      r.at(ball(0.044, 8, 0.6), body, 0, pin.y, pin.z, silver);
      const rim = hood(r, p.cloth, p.clothDark);
      r.tube(strand([...rim, rim[0]], v3(0, 0.48 * u, -9), () => 0.008, 0.009, 4, 1), head, silver);
      scalp(r, 0.035, p.hair);
      locks(r, [[[0.02, 0.97, 0.02], [0.35, 0.86, 0.05], [0.78, 0.66, 0.06], [0.95, 0.4, 0.06], [0.88, 0.05, 0.08], [0.72, -0.22, 0.1]], [[-0.02, 0.97, 0.02], [-0.35, 0.86, 0.05], [-0.78, 0.66, 0.06], [-0.95, 0.4, 0.06], [-0.88, 0.05, 0.08], [-0.72, -0.26, 0.1]]], 0.1, 0.045);
      // Lunettes rondes
      for (const s of SIDES) {
        const q = r.skull.front(s * 0.152 * u, 0.445 * u);
        r.tube(hoop(v3(q.x, q.y, q.z + 0.05 * u), 0.1 * u, 0.015 * u, 12, true, 4), head, GOLD);
      }
      r.cut(box(0.11 * u, 0.02 * u, 0.02 * u), head, 0, 0.47 * u, r.skull.front(0, 0.47 * u).z + 0.05 * u, GOLD);
      // Grimoire ouvert sur la paume, face vers elle
      const O = r.node(r.offhandPivot, 0.04, 0.035, 0.03, 0, -0.35, 0);
      for (const s of SIDES) {
        const page = (x: number, z: number, y: number): Vector3 => v3(s * x, y + 0.022 * Math.sin((x / 0.165) * Math.PI) + x * 0.12, z);
        r.cut(box(0.175, 0.012, 0.25), O, s * 0.088, -0.004, 0, p.accentDark, 0, 0, s * 0.12);
        const leaf = grid(5, 1, (a, v) => page(0.165 * a, (v - 0.5) * 0.225, 0.012));
        r.flat(s > 0 ? leaf.reverse() : leaf, O, PAPER);
        for (let i = 0; i < 5; i++) { const z = -0.075 + i * 0.036, line = grid(2, 1, (a, v) => page(0.03 + 0.105 * a, z + v * 0.007, 0.0145)); r.flat(s > 0 ? line.reverse() : line, O, INK); }
      }
      // Plume d'oie
      const W = r.weaponPivot;
      r.tube(strand([v3(0, -0.07, 0), v3(0, 0.02, 0), v3(0.006, 0.12, 0), v3(0.024, 0.24, 0), v3(0.06, 0.34, 0)], v3(0, 0, 9), (t) => 0.004 + 0.034 * smoothstep(0.3, 0.6, t), 0.006, 5, 0.1), W, CREAM);
      // Sacoche à parchemins, encrier
      sash(r, -1, p.leatherDark, 0.02, 0.03);
      const bag = r.node(r.hips, 0.2 * g.hip, 0.0, -0.05, 0.08, Math.PI / 2 + 0.3, 0);
      r.at(loft([[0, -0.13, 0, 0.08, 0.04], [0, -0.11, 0, 0.092, 0.05], [0, 0.04, 0, 0.095, 0.05], [0, 0.05, 0, 0.08, 0.036]], 9, 0.5), bag, 0, 0, 0, p.leather);
      for (const [x, z, a] of [[-0.045, 0, 0.18], [0.005, 0.014, -0.06], [0.05, -0.006, -0.24]]) scroll(r, bag, x, 0.09, z, 0, a, 0.24);
      const ink = torso.at(-0.9, 0.03, 0.05);
      vial(r, body, ink.x, ink.y, ink.z, p.clothDark, 0.8);
    },
    act: (to, t, near) => {
      // Écrit par à-coups ; lève les yeux par-dessus ses lunettes quand on l'aborde.
      const write = (1 - near) * smoothstep(-0.3, 0.2, Math.sin(t * 0.7));
      to.armRY += write * 0.07 * Math.sin(t * 7) + 0.1 * Math.sin(t * 0.9) * (1 - near); to.elbowR += write * 0.035 * Math.sin(t * 11);
      to.headX -= near * 0.2; to.headY = (1 - near) * 0.12 * Math.sin(t * 0.9);
      to.armRZ += near * 0.35; to.elbowR += near * 0.2;
    },
  },

  'npc-aubergiste': {
    // Odon, aubergiste : tout en rondeur, tablier blanc, grande moustache, chope mousseuse, torchon à l'épaule, clés.
    design: npc({ bodyType: 'stocky', eyeColor: '#6a4a2a', skinTone: '#e6a886', hairColor: '#6e3d1e', outfitColor: '#8a4630', accentColor: '#d8a850' }),
    stance: { ...right([-0.12, -0.09, 0.2, -1.86, 2.02]), ...left([0.8, -1.0, 0.24, -1.6, 1.57]), legLZ: -0.12, legRZ: 0.14, lean: -0.05 },
    dress: (r) => {
      const { g } = r;
      // Le ventre d'abord : tout le reste s'ajuste au buste.
      r.torso = torsoOf({ ...g, waist: g.waist * 1.22, hip: g.hip * 1.08, depth: g.depth * 1.08 }, [[0, 0.17, 0.24, 0.15, 0.1]]);
      const { paint: p, body, torso } = r, layer = { flare: 0.11, folds: 8 };
      buildBody(r, CREAM, CREAM, p.leatherDark, 0.5);
      r.tube(shell(torso, 0.06, 0.5, 0.015, 16, 6), body, p.cloth, r.softBody);
      r.flat(grid(4, 5, (a, v) => torso.at((a - 0.5) * 0.75, 0.3 + 0.24 * v, 0.021)), body, CREAM, r.softBody);
      skirt(r, p.clothDark, -0.44, { ...layer, cut: -0.12 });
      apron(r, CREAM, CREAM, -0.44, layer, -0.44, 0.34);
      belt(r, p.leather, p.accent, 0.05, 0.1, 0.044);
      for (const s of SIDES) { const A = r.arms[s]; r.tube(shell(r.arm, -0.37, -0.29, 0.022, 10, 1), A.arm, CREAM, A.soft); r.tube(shell(r.arm, -0.55, -0.33, 0.003, 9, 3), A.arm, p.skin, A.soft); }
      // Nœud papillon
      const n0 = torso.front(0, 0.53, 0.03);
      for (const s of SIDES) r.tube(strand([v3(0, n0.y, n0.z), v3(s * 0.035, n0.y + 0.006, n0.z + 0.008), v3(s * 0.066, n0.y, n0.z)], v3(0, n0.y, -9), (t) => 0.012 + 0.024 * t, 0.012, 5, 1), body, WAX);
      r.cut(gem(0.016), body, 0, n0.y, n0.z + 0.012, WAX);
      // Crâne dégarni, favoris, moustache en guidon
      hairUnder(r, 0, 0.56);
      moustache(r, p.hair, 0.27);
      // Torchon sur l'épaule
      r.flat(grid(3, 8, (a, v) => { const q = v * 2 - 1; return v3(-0.16 + (0.5 - a) * 0.12, 0.6 - 0.27 * Math.abs(q) ** 3 - 0.01 * Math.cos(a * 9), (q < 0 ? -0.2 : -0.17) * q + 0.01 * Math.sin(a * 6)); }), body, CREAM, undefined, CREAM_DARK);
      for (const y of [0.36, 0.4]) r.flat(grid(3, 1, (a, v) => v3(-0.16 + (0.5 - a) * 0.122, y + 0.018 * v, 0.203 - 0.012 * v)), body, WAX);
      // Chope cerclée, mousse débordante
      const mug = r.node(r.weaponPivot, -0.03, 0.02, 0.095);
      r.at(loft([[0, -0.085, 0, 0.062, 0.062], [0, -0.08, 0, 0.066, 0.066], [0, 0.07, 0, 0.056, 0.056], [0, 0.075, 0, 0.05, 0.05]], 11), mug, 0, 0, 0, WOOD);
      for (const [y, w] of [[-0.055, 0.067], [0.045, 0.06]]) r.at(loft([[0, y - 0.012, 0, w, w], [0, y, 0, w + 0.004, w + 0.004], [0, y + 0.012, 0, w - 0.001, w - 0.001]], 11), mug, 0, 0, 0, IRON);
      r.tube(strand([v3(0, 0.05, -0.055), v3(0, 0.055, -0.1), v3(0, 0, -0.115), v3(0, -0.05, -0.1), v3(0, -0.055, -0.058)], v3(9, 0, 0), () => 0.011, 0.012, 5, 1), mug, IRON);
      for (const [x, z, d] of [[0, 0, 0.1], [0.03, 0.02, 0.07], [-0.032, 0.01, 0.066], [0.005, -0.034, 0.062], [0.045, 0.045, 0.045]]) r.at(ball(d, 7, 1), mug, x, 0.082, z, CREAM);
      // Trousseau de clés
      const k = torso.at(1.15, 0.03, 0.06), keys = r.node(body, k.x, k.y, k.z, 0, 1.1, 0);
      r.tube(hoop(v3(0, 0, 0), 0.03, 0.005, 9, true), keys, IRON);
      for (const [x, a] of [[-0.012, -0.2], [0.008, 0.05], [0.026, 0.3]]) { r.cut(box(0.008, 0.075, 0.006), keys, x, -0.062, 0.004, IRON, 0, 0, a); r.cut(box(0.022, 0.016, 0.006), keys, x + 0.012 + a * 0.03, -0.09, 0.004, IRON, 0, 0, a); }
    },
    act: (to, t, near) => {
      // Trinque à la santé du voyageur ; le rire fait tressauter le ventre.
      const cheer = near * smoothstep(0.2, 0.8, Math.sin(t * 1.3)), laugh = near * 0.02 * Math.sin(t * 15) * smoothstep(0, 0.6, Math.sin(t * 0.9));
      blend(to, CHEERS, 0.55 * near + 0.45 * cheer);
      to.lean += laugh - 0.04 * near; to.headX -= 0.08 * near; to.headZ += 0.05 * Math.sin(t * 0.8);
      to.weapon = -to.armRX - to.elbowR - to.lean; // chope toujours droite
    },
  },

  'npc-meuniere': {
    // Jehanne, meunière : fichu noué, tablier enfariné, sac de farine sur l'épaule, manches retroussées.
    design: npc({ bodyType: 'stocky', feminine: true, eyeColor: '#5a7a4a', skinTone: '#e4b08c', hairColor: '#a06a34', outfitColor: '#a8682e', accentColor: '#4f74a0' }),
    stance: { ...left([-1.14, -0.93, 1.99, -2.07, 0]), ...right([0.8, -1.0, 0.24, -1.6, 1.57]), side: 0.06, legLZ: -0.1, legRZ: 0.12 },
    dress: (r) => {
      const { paint: p, u, head, body } = r, floor = floorOf(r) * 0.94, layer = { flare: 0.13, folds: 9 }, flour = dyed('#f6f1e4');
      buildBody(r, CREAM, null, p.clothDark, 0.35);
      bodice(r, p.cloth, p.clothDark, CREAM, 0.12);
      skirt(r, p.cloth, floor, { ...layer, hem: p.clothDark, lining: p.clothDark });
      apron(r, flour, flour, floor, layer, floor * 0.76, 0.33);
      belt(r, p.accent, p.accent, 0.07, 0.12, 0.048);
      for (const s of SIDES) { const A = r.arms[s]; r.tube(shell(r.arm, -0.37, -0.28, (_t, v) => 0.018 + 0.012 * Math.sin(v * 3), 10, 2), A.arm, CREAM, A.soft); r.tube(shell(r.arm, -0.55, -0.32, 0.003, 9, 3), A.arm, p.skin, A.soft); }
      // Fichu : triangle noué sous la nuque, mèches au front
      hairUnder(r, 0, 0.74);
      locks(r, [[[0.1, 0.8, 0.03], [0.4, 0.74, 0.06], [0.75, 0.62, 0.06], [0.95, 0.45, 0.05]], [[-0.1, 0.8, 0.03], [-0.4, 0.74, 0.06], [-0.75, 0.62, 0.06], [-0.95, 0.45, 0.05]]], 0.075, 0.035);
      const edge = (t: number): number => { const a = Math.abs(Math.atan2(Math.sin(t), Math.cos(t))); return u * (0.8 - 0.62 * smoothstep(0.5, 2.3, a)); };
      r.tube(shell(r.skull, edge, 0.992 * u, (t) => (0.1 + 0.012 * Math.cos(t * 7)) * u, 20, 6), head, p.accent);
      r.tube(bead(r.skull, edge, 0.1 * u, 20, 0.022 * u), head, CREAM);
      for (const s of SIDES) r.tube(strand([v3(0, 0.12 * u, -0.5 * u), v3(s * 0.1 * u, 0.0, -0.6 * u), v3(s * 0.2 * u, -0.22 * u, -0.58 * u)], v3(0, 0, 0), (t) => (0.05 + 0.09 * t) * u, 0.02 * u, 5, 0.6), head, p.accent);
      r.at(ball(0.13 * u, 7), head, 0, 0.13 * u, -0.52 * u, p.accent);
      // Sac de farine sur l'épaule gauche
      const sack = r.node(body, -0.215, 0.665, -0.02, 0.06, 0.12, 0.12);
      r.at(loft([[0, -0.01, -0.29, 0.03, 0.03], [0, -0.012, -0.27, 0.1, 0.07], [0, 0, -0.17, 0.142, 0.112], [0, 0.014, -0.02, 0.146, 0.118], [0, 0, 0.13, 0.136, 0.108], [0, -0.01, 0.215, 0.085, 0.068], [0, -0.006, 0.25, 0.038, 0.036]], 12), sack, 0, 0, 0, dyed('#d9c7a0'));
      r.at(loft([[0, -0.006, 0.235, 0.042, 0.04], [0, -0.006, 0.25, 0.048, 0.046], [0, -0.006, 0.265, 0.04, 0.038]], 8), sack, 0, 0, 0, DARK_WOOD);
      r.at(loft([[0, -0.004, 0.255, 0.032, 0.03], [0, 0.0, 0.3, 0.075, 0.05], [0, 0.0, 0.31, 0.05, 0.03]], 9), sack, 0, 0, 0, dyed('#d9c7a0'));
      blade(r, r.node(sack, -0.145, 0.0, -0.03, 0, -Math.PI / 2, 0), [[-0.05, 0], [0, 0.04], [0.05, 0]], 0.008, p.accent);
    },
    act: (to, t, near) => {
      // Rajuste le sac d'un coup d'épaule toutes les 6 s.
      const k = gesture(t, 6, 0.15, 0.22);
      to.lift += 0.02 * k; to.lean += 0.05 * k; to.armLX += 0.06 * k;
      to.headY = (1 - near) * 0.3 * Math.sin(t * 0.5) + 0.1; to.headZ += 0.05;
      to.elbowR += near * 0.5; to.armRX -= near * (0.6 + 0.15 * Math.sin(t * 2.7));
    },
  },

  'npc-gardien-phare': {
    // Rémi, gardien du phare : caban ciré, lanterne de veille, fiole d'huile, barbe salée.
    design: npc({ bodyType: 'slim', eyeColor: '#6b8a8e', skinTone: '#c89a74', hairColor: '#5a4638', outfitColor: '#55686e', accentColor: '#d6a04a' }),
    stance: { ...right([-0.25, -0.05, 0.22, -1.1, 0.9]), ...left([0.1, 0, 0.18, -0.6, 1.57]), legLZ: -0.08, legRZ: 0.1 },
    dress: (r) => {
      const { paint: p, u, head, body, torso, g } = r, oil = dyed('#d8b04a'), tar = dyed('#3e3a36', 'leather');
      buildBody(r, CREAM_DARK, null, p.leatherDark, 0.7);
      skirt(r, p.clothDark, -0.42, { flare: 0.07, folds: 7, hem: tar, lining: p.clothDark });
      bodice(r, p.cloth, p.leatherDark, CREAM_DARK, 0.12);
      belt(r, p.leatherDark, GOLD, 0.065, 0.12, 0.03);
      pouch(r, -1.4, 0);
      // Caban ciré à col haut
      r.tube(shell(mantle(g), (t) => 0.42 + 0.012 * Math.cos(t * 5), 0.62, 0.012, 20, 4), body, p.clothDark);
      r.tube(bead(mantle(g), 0.62, 0.014, 14), body, p.leather);
      cape(r, p.clothDark, p.leatherDark, null, -0.52, 0.1);
      for (const s of SIDES) bracer(r, s, p.leather, p.leatherDark, -0.52, -0.36);
      // Chapeau ciré à bord court
      hairUnder(r, 0, 0.74);
      const hat = r.node(head, 0, 0.72 * u, -0.02 * u, -0.05);
      brim(r, hat, 0.36 * u, 0.78 * u, (t) => (-0.1 + 0.04 * Math.cos(2 * t)) * u, tar, p.leatherDark, p.leatherDark);
      r.at(loft([[0, -0.03 * u, 0, 0.38 * u, 0.43 * u], [0, 0.14 * u, 0, 0.37 * u, 0.41 * u], [0, 0.27 * u, -0.01 * u, 0.31 * u, 0.34 * u], [0, 0.33 * u, -0.01 * u, 0.16 * u, 0.18 * u]], 12), hat, 0, 0, 0, tar);
      r.at(loft([[0, 0.0, 0, 0.385 * u, 0.435 * u], [0, 0.05 * u, 0, 0.4 * u, 0.45 * u], [0, 0.1 * u, 0, 0.375 * u, 0.425 * u]], 12), hat, 0, 0, 0, p.accent);
      // Barbe salée courte
      buildBeard(r, p.hair, p.hair, 0.28, false);
      // Fiole d'huile à la ceinture
      const vpos = torso.at(1.2, -0.02, 0.08);
      vial(r, r.hips, vpos.x, vpos.y - 0.04, vpos.z, oil, 1.1);
      // Lanterne de veille dans la main droite
      lantern(r, r.weaponPivot, 0, -0.02, 0.06, 1.05);
    },
    act: (to, t, near) => {
      // Lève la lanterne pour scruter l'horizon.
      const k = gesture(t, 8, 2.2) * (1 - near * 0.4);
      blend(to, { armRX: -0.9, armRY: -0.3, armRZ: 0.1, elbowR: -1.4, weapon: 2.1 }, k);
      to.headY += 0.35 * k; to.headZ -= 0.05 * k;
    },
  },

  'npc-jardiniere': {
    // Sylvie, jardinière : grand chapeau de paille fleuri, tablier vert, gants, gerbe au creux du bras, arrosoir de cuivre.
    design: npc({ feminine: true, eyeColor: '#7a5230', skinTone: '#bd8257', hairColor: '#3a2418', outfitColor: '#8c4f7e', accentColor: '#6f9a3c' }),
    stance: { ...right([-0.3, 0, 0.24, -0.5, 0]), ...left([-0.05, -0.3, 0.2, -1.5, 1.3]) },
    dress: (r) => {
      const { paint: p, u, head, body } = r, floor = floorOf(r), layer = { flare: 0.14, folds: 9 };
      const glove = dyed('#b98f5c', 'leather'), straw = dyed('#dcb65e'), strawDark = dyed('#a67c34'), copper = dyed('#c87a44', 'metal');
      const blooms = [dyed('#e8475a'), dyed('#f4c542'), CREAM, dyed('#b36be0')];
      buildBody(r, CREAM, null, p.clothDark, 0.3, glove);
      bodice(r, p.cloth, p.clothDark, CREAM, 0.12);
      skirt(r, p.cloth, floor, { ...layer, hem: CREAM, lining: p.clothDark });
      apron(r, p.accent, p.accent, floor, layer, floor * 0.7, 0.33);
      belt(r, p.leather, GOLD, 0.06, 0.12, 0.048);
      pouch(r, 1.05, 0);
      for (const s of SIDES) { const A = r.arms[s]; r.tube(shell(r.arm, -0.54, -0.4, (_t, v) => 0.012 + 0.016 * v, 10, 2), A.arm, glove, A.soft); }
      // Natte sur l'épaule, chapeau de paille, ruban et fleurs
      hairUnder(r, 0.1);
      braid(r, head, [v3(0.2 * u, 0.3 * u, -0.4 * u), v3(0.42 * u, 0.02 * u, -0.3 * u), v3(0.5 * u, -0.3 * u, 0.12 * u), v3(0.44 * u, -0.85 * u, 0.3 * u)], 0.085 * u, p.hair, chain([head, body], [0.56], 0.1));
      const hat = r.node(head, 0, 0.72 * u, -0.06 * u, -0.16);
      brim(r, hat, 0.36 * u, 1.02 * u, (t) => u * (0.07 * Math.cos(2 * t) - 0.1), straw, strawDark, strawDark);
      r.at(loft([[0, -0.03 * u, 0, 0.38 * u, 0.42 * u], [0, 0.2 * u, 0, 0.36 * u, 0.4 * u], [0, 0.32 * u, 0, 0.27 * u, 0.3 * u], [0, 0.36 * u, 0, 0.1 * u, 0.11 * u]], 12), hat, 0, 0, 0, straw);
      r.at(loft([[0, 0.01 * u, 0, 0.37 * u, 0.41 * u], [0, 0.03 * u, 0, 0.4 * u, 0.44 * u], [0, 0.11 * u, 0, 0.39 * u, 0.43 * u], [0, 0.13 * u, 0, 0.35 * u, 0.39 * u]], 12), hat, 0, 0, 0, p.cloth);
      blooms.forEach((c, i) => { const a = 0.35 + i * 0.32; r.at(ball(0.2 * u, 6), hat, Math.sin(a) * 0.43 * u, (0.1 + 0.05 * (i % 2)) * u, Math.cos(a) * 0.47 * u, c); });
      // Gerbe au creux du bras gauche : tiges, feuilles, fleurs
      const sheaf = r.node(body, -0.235, 0.16, 0.1, -0.35, 0, 0.22);
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4, k = 0.024 * Math.sqrt(i), x = Math.cos(a) * k, z = Math.sin(a) * k, h = 0.3 + 0.05 * (i % 3);
        r.tube(strand([v3(x * 0.6, -0.2, z * 0.6), v3(x * 0.4, 0, z * 0.4), v3(x * 2.6, h, z * 2.6)], v3(0, 0, -9), (t) => 0.007 + 0.016 * Math.sin(t * 2.6) ** 4, 0.006, 4, 0.6), sheaf, p.accentDark);
        r.at(ball(0.084, 6), sheaf, x * 2.6, h + 0.01, z * 2.6, blooms[i % 4]);
      }
      r.at(cyl(0.035, 0.062, 0.062, 8), sheaf, 0, 0, 0, CREAM);
      // Arrosoir de cuivre pendu au poing
      const can = r.weaponPivot;
      r.at(loft([[0, -0.31, 0, 0.088, 0.088], [0, -0.3, 0, 0.096, 0.096], [0, -0.17, 0, 0.082, 0.082], [0, -0.155, 0, 0.088, 0.088], [0, -0.15, 0, 0.07, 0.07], [0, -0.17, 0, 0.06, 0.06]], 12), can, 0, 0, 0, copper);
      r.tube(strand([v3(0, -0.16, 0.085), v3(0, -0.04, 0.07), v3(0, 0, 0), v3(0, -0.05, -0.08), v3(0, -0.2, -0.115), v3(0, -0.27, -0.085)], v3(9, 0, 0), () => 0.011, 0.011, 5, 1), can, copper);
      r.tube(strand([v3(0, -0.27, 0.08), v3(0, -0.2, 0.17), v3(0, -0.1, 0.25)], v3(9, 0, 0), (t) => 0.022 - 0.009 * t, 0.018, 6, 1), can, copper);
      r.at(loft([[0, 0, 0, 0.014, 0.014], [0, 0.035, 0, 0.04, 0.04], [0, 0.045, 0, 0.036, 0.036]], 9), can, 0, -0.1, 0.25, GOLD, 0.75);
    },
    act: (to, t, near) => {
      // Incline l'arrosoir sur son carré toutes les 7 s ; quand on lui parle, elle tend une fleur.
      const k = gesture(t, 7, 2.6, 0.7) * (1 - near);
      plumb(to);
      to.armRX -= 0.35 * k; to.weapon += 0.35 * k + 0.75 * k; to.lean += 0.12 * k; to.headX += 0.18 * k;
      to.elbowL += near * 0.3; to.headZ += near * 0.06 * Math.sin(t * 1.7);
    },
  },
};

/** Villageois neutre pour un PNJ ajouté au serveur sans modèle client (le test l'interdit, ceci évite le pire). */
const NEUTRAL: NpcLook = {
  design: npc({ skinTone: '#e2b896', hairColor: '#5a3e26', outfitColor: '#8a6a44', accentColor: '#5a4630' }),
  stance: { armLX: 0, armLZ: -0.16, elbowL: -0.35, armRX: 0, armRZ: 0.16, elbowR: -0.35 },
  dress: (r) => {
    const { paint: p } = r;
    buildBody(r, CREAM_DARK, null, p.leatherDark, 0.45);
    bodice(r, p.cloth, p.clothDark, CREAM_DARK);
    skirt(r, p.cloth, -0.3, { flare: 0.06, folds: 7, hem: p.clothDark, lining: p.clothDark });
    belt(r, p.leatherDark, GOLD);
    buildHair(r, 'hero');
  },
};

export function npcLookFor(npcId: string): NpcLook {
  return NPC_LOOKS[npcId] ?? NEUTRAL;
}

export function createUniqueNpcModel(scene: Scene, npcId: string): UniqueNpcModel {
  const look = npcLookFor(npcId);
  let near = 0;
  const custom: CustomLook = {
    dress: look.dress,
    stance: look.stance,
    act: (to, t) => { to.headY *= 1 - near; look.act?.(to, t, near); }, // de près, il regarde le joueur
  };
  const char = createCharacter(scene, look.design, `npc-${npcId}`, custom);
  return {
    root: char.root,
    char,
    update(dt: number, nowMs: number, playerNear: boolean) {
      near += ((playerNear ? 1 : 0) - near) * (1 - Math.exp(-dt * 5));
      char.update(dt, false, nowMs);
    },
    dispose: () => char.dispose(),
  };
}

// ---------------------------------------------------------------------------
// Marqueurs de quête
// ---------------------------------------------------------------------------
/** Rangées cousues en un mesh à facettes douces (les marqueurs n'ont ni squelette ni peinture). */
function sculpt(name: string, pieces: Vector3[][][], mat: StandardMaterial, scene: Scene): Mesh {
  const pos: number[] = [], idx: number[] = [], nrm: number[] = [];
  for (const rows of pieces) {
    let base = pos.length / 3;
    rows.forEach((row, j) => {
      for (const q of row) pos.push(q.x, q.y, q.z);
      if (j) {
        const w = rows[j - 1].length, n = row.length, a = base - w;
        for (let i = 0; i < Math.max(w, n); i++) {
          const k = (i + 1) % Math.max(w, n);
          if (w > 1) idx.push(a + i, base + (n > 1 ? i : 0), a + k);
          if (n > 1) idx.push(base + k, a + (w > 1 ? k : 0), base + i);
        }
      }
      base += row.length;
    });
  }
  VertexData.ComputeNormals(pos, idx, nrm);
  const data = new VertexData(), mesh = new Mesh(name, scene);
  data.positions = pos; data.indices = idx; data.normals = nrm;
  data.applyToMesh(mesh);
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.isVisible = false; // seules les instances se dessinent
  return mesh;
}

/** « ! » et « ? » sculptés : une géométrie et un matériau par scène, une instance par PNJ. */
function markerSource(scene: Scene, kind: 'available' | 'turnin'): Mesh {
  const name = `questMark_${kind}`, hit = scene.getMeshByName(name);
  if (hit) return hit as Mesh;
  const mat = new StandardMaterial(`${name}Mat`, scene);
  // Pas de freeze() : gelé, un matériau d'instances ne s'affiche plus (vérifié dans Chrome, cf. contactShadow).
  const [light, glow] = kind === 'available' ? ['#ffd23c', '#c88a08'] : ['#5fc8ff', '#1c7cc8'];
  mat.diffuseColor = Color3.FromHexString(light).scale(0.5);
  mat.emissiveColor = Color3.FromHexString(glow);
  mat.specularColor = new Color3(0.6, 0.6, 0.5);
  mat.specularPower = 24;
  const dot = loft([[0, -0.3, 0, 0.02, 0.02], [0, -0.27, 0, 0.078, 0.072], [0, -0.2, 0, 0.1, 0.09], [0, -0.13, 0, 0.078, 0.072], [0, -0.1, 0, 0.02, 0.02]], 10);
  const stroke = kind === 'available'
    ? loft([[0, -0.05, 0, 0.03, 0.03], [0, -0.03, 0, 0.055, 0.05], [0, 0.14, 0, 0.085, 0.07], [0, 0.36, 0, 0.125, 0.09], [0, 0.44, 0, 0.12, 0.085], [0, 0.48, 0, 0.06, 0.045]], 12, 0.35)
    : strand([[-0.2, 0.24], [-0.19, 0.34], [-0.12, 0.43], [0, 0.465], [0.12, 0.43], [0.19, 0.33], [0.17, 0.21], [0.08, 0.13], [0.01, 0.06], [0, -0.05]].map(([x, y]) => v3(x, y, 0)), v3(0, 0, -9), (t) => 0.092 + 0.018 * Math.sin(t * 3), 0.09, 8, 0.62);
  // La boucle du « ? » commence et finit ouverte : deux pôles la ferment.
  const closed = kind === 'available' ? stroke : [[v3(-0.2, 0.22, 0)], ...stroke, [v3(0, -0.07, 0)]];
  return sculpt(name, [dot, closed], mat, scene);
}

/**
 * Marqueurs de quête d'un PNJ : `!` doré (quête à prendre) et `?` bleu (à rendre). Toujours de face : on les lit
 * de loin, et par leur forme sans la couleur.
 */
export function buildQuestMarkers3D(scene: Scene, namePrefix: string): {
  available: TransformNode;
  turnin: TransformNode;
  dispose(): void;
} {
  const make = (kind: 'available' | 'turnin'): TransformNode => {
    const node = new TransformNode(`${namePrefix}_${kind}`, scene), mark = markerSource(scene, kind).createInstance(`${namePrefix}_${kind}Mark`);
    mark.parent = node;
    mark.isPickable = false;
    mark.billboardMode = TransformNode.BILLBOARDMODE_Y;
    return node;
  };
  const available = make('available'), turnin = make('turnin');
  return { available, turnin, dispose: () => { available.dispose(); turnin.dispose(); } };
}
