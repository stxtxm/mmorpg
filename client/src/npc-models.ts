// Modèles 3D des PNJ du catalogue + marqueurs de quête 3D (! / ?). Chaque habitant a sa silhouette, son
// équipement métier et son animation ; ses accessoires sont peints et fusionnés avec le corps par os
// (aucun matériau par PNJ). Un PNJ inconnu reçoit un villageois neutre, jamais le maire ni la forgeronne.

import type { Scene } from '@babylonjs/core/scene';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import {
  createCharacter,
  DEFAULT_DESIGN,
  type Character,
  type CharacterDesign,
  type CharacterRig,
} from './character';
import { partKit, tone, type Kit } from './paint';

export interface UniqueNpcModel {
  root: TransformNode;
  char: Character;
  update(dt: number, nowMs: number, playerNear: boolean): void;
  dispose(): void;
}

// Teintes communes des accessoires.
const GOLD = tone('#e3b44c', 'metal');
const IRON = tone('#a3abb6', 'metal');
const DARK_IRON = tone('#5e646d', 'metal');
const WOOD = tone('#7a5232', 'leather');
const DARK_LEATHER = tone('#4c3222', 'leather');
const FUR = tone('#ece7dc', 'skin');
const PAPER = tone('#efe3c2', 'cloth');
const FLAME = tone('#ffc861', 'glow');

/** Main au repos : la paume est à 0,27 sous le coude ; ~0,54 rad redresse un manche tenu à la verticale. */
const HAND_Y = -0.27;
const UPRIGHT = 0.54;

interface NpcLook {
  design: CharacterDesign;
  dress?: (r: CharacterRig, k: Kit) => void;
  anim?: (c: Character, t: number, near: boolean) => void;
}

const npc = (over: Partial<CharacterDesign>): CharacterDesign => ({ ...DEFAULT_DESIGN, cape: false, weapon: false, ...over });

/** Une entrée par PNJ du catalogue serveur (test : tests/content-models.test.ts). */
export const NPC_LOOKS: Record<string, NpcLook> = {
  'npc-maire': {
    // Bourgmestre : chapeau de velours bordeaux à liseré d'or et plume, col d'hermine, chaîne, canne, parchemin.
    design: npc({ bodyType: 'stocky', archetype: 'warrior', hairStyle: 'hero', skinTone: '#e6be9a', hairColor: '#b8bdc8', outfitColor: '#2d4a92', accentColor: '#a8303a', cape: true }),
    dress: (r, k) => {
      const velvet = tone('#7e1824');
      k.at(k.cyl(0.04, 0.58, 0.58, 12), r.head, 0, 0.23, 0, velvet);
      k.at(k.cyl(0.2, 0.34, 0.38, 10), r.head, 0, 0.33, 0, velvet);
      k.at(k.cyl(0.045, 0.37, 0.38, 10), r.head, 0, 0.26, 0, GOLD);
      k.at(k.cyl(0.26, 0.02, 0.07, 5), r.head, 0.18, 0.36, -0.04, FUR, 0, 0, -0.7);
      k.at(k.ring(0.44, 0.09, 14), r.body, 0, 0.56, 0, FUR).scaling.z = 0.82;
      k.at(k.ring(0.3, 0.032, 12), r.body, 0, 0.48, 0.12, GOLD, 0.65);
      k.at(k.cyl(0.14, 0.16, 0.07, 6), r.head, 0, -0.05, 0.12, FUR);
      const cane = k.at(k.cyl(1.05, 0.04, 0.04, 8), r.elbowR, 0, -0.15, 0.06, tone('#3e2a1a', 'leather'), 0.3);
      k.at(k.ball(0.09), cane, 0, 0.54, 0, GOLD);
      k.at(k.cyl(0.26, 0.065, 0.065, 8), r.elbowL, -0.02, -0.24, 0.08, PAPER, 0, 0, 0.9);
    },
    anim: (c, t, near) => {
      if (near) {
        c.head.rotation.y = Math.sin(t * 2.1) * 0.12;
        c.armL.rotation.x = -0.65 + Math.sin(t * 2.8) * 0.14;
      } else {
        c.head.rotation.y = Math.sin(t * 0.7) * 0.16;
      }
    },
  },
  'npc-marchande': {
    // Apothicaire : béret vert à pompon d'or, tablier, fioles lumineuses à la ceinture, fiole en main.
    design: npc({ archetype: 'mage', hairStyle: 'braids', skinTone: '#e0b08a', hairColor: '#5a321c', outfitColor: '#2a7a55', accentColor: '#d49a34' }),
    dress: (r, k) => {
      k.at(k.ball(0.4, 12), r.head, 0.03, 0.21, -0.02, tone('#2f8a52'), 0, 0, -0.22).scaling.set(1.1, 0.42, 1.08);
      k.at(k.ball(0.07), r.head, 0.05, 0.3, -0.03, GOLD);
      k.at(k.box(0.34, 0.46, 0.04), r.body, 0, 0.04, 0.16, DARK_LEATHER);
      k.at(k.cyl(0.14, 0.04, 0.08, 7), r.body, -0.14, 0.14, 0.18, tone('#ff4a5a', 'glow'));
      k.at(k.cyl(0.14, 0.04, 0.08, 7), r.body, 0.14, 0.14, 0.18, tone('#4ac8ff', 'glow'));
      const flask = k.at(k.ball(0.14), r.elbowR, 0, -0.27, 0.06, tone('#ff5a68', 'skin'));
      k.at(k.cyl(0.07, 0.045, 0.045, 6), flask, 0, 0.07, 0, GOLD);
    },
    anim: (c, t, near) => {
      c.armR.rotation.x = -0.65 + Math.sin(t * 2.4) * 0.12;
      c.elbowR.rotation.x = -0.65;
      if (near) {
        c.armL.rotation.z = -0.35 - Math.abs(Math.sin(t * 4.5)) * 0.28;
        c.armL.rotation.x = -0.9;
      }
    },
  },
  'npc-chasseur': {
    // Chasseur forestier : peau de loup sur les épaules, cache-col, arc et dague, posture alerte.
    design: npc({ race: 'elf', archetype: 'ranger', hairStyle: 'hood', eyeColor: '#56e288', skinTone: '#dfc8a8', hairColor: '#7a5828', outfitColor: '#33582e', accentColor: '#5e4026', cape: true, weapon: true }),
    dress: (r, k) => {
      k.at(k.ring(0.5, 0.12, 12), r.body, 0, 0.59, -0.02, tone('#6e5038')).scaling.z = 0.85;
      k.at(k.cyl(0.12, 0.28, 0.28, 10), r.head, 0, -0.05, 0, FUR);
    },
    anim: (c, t, near) => {
      c.head.rotation.y = near ? 0 : Math.sin(t * 0.9) * 0.42;
      c.armL.rotation.x = -0.55;
      c.elbowL.rotation.x = -0.5;
    },
  },
  'npc-forgeron': {
    // Forgeronne naine : lunettes de laiton sur le front, tablier de cuir épais, marteau à tête rougeoyante.
    design: npc({ race: 'dwarf', bodyType: 'stocky', archetype: 'brawler', hairStyle: 'braids', eyeColor: '#f08c28', skinTone: '#d6a076', hairColor: '#b6461c', outfitColor: '#6a3c2a', accentColor: '#4a4f58' }),
    dress: (r, k) => {
      const goggles = k.at(k.box(0.26, 0.06, 0.08), r.head, 0, 0.18, 0.15, GOLD);
      for (const gx of [-0.07, 0.07]) k.at(k.cyl(0.05, 0.085, 0.085, 8), goggles, gx, 0, 0.03, tone('#8fd0e8', 'metal'), Math.PI / 2);
      k.at(k.box(0.44, 0.52, 0.06), r.body, 0, 0.08, 0.19, DARK_LEATHER);
      const haft = k.at(k.cyl(0.62, 0.045, 0.045, 7), r.elbowR, 0, -0.24, 0.18, WOOD, Math.PI * 0.45);
      const head = k.at(k.box(0.16, 0.14, 0.28), haft, 0, 0.28, 0, DARK_IRON);
      k.at(k.box(0.17, 0.05, 0.29), head, 0, 0, 0, tone('#ff7a2e', 'glow'));
    },
    anim: (c, t, near) => {
      if (near) {
        c.head.rotation.y = Math.sin(t * 2) * 0.15;
        c.armR.rotation.x = -0.35;
      } else {
        // Coup de marteau rythmique sur son enclume
        const cycle = (t * 0.9) % 1;
        const swing = cycle < 0.3 ? -1.4 * (cycle / 0.3) : cycle < 0.45 ? -1.4 + ((cycle - 0.3) / 0.15) * 1.9 : 0.5 * (1 - (cycle - 0.45) / 0.55);
        c.armR.rotation.x = swing;
        c.body.rotation.x = cycle > 0.3 && cycle < 0.55 ? 0.16 : 0;
      }
    },
  },
  'npc-jardiniere': {
    // Jardinière : chapeau de paille, tablier vert, panier de fleurs et arrosoir.
    design: npc({ archetype: 'mage', hairStyle: 'braids', skinTone: '#e4bb96', hairColor: '#8a5a32', outfitColor: '#3f7a4b', accentColor: '#d8b25a' }),
    dress: (r, k) => {
      const straw = tone('#dec078');
      k.at(k.cyl(0.04, 0.46, 0.46, 12), r.head, 0, 0.22, 0, straw);
      k.at(k.cyl(0.2, 0.3, 0.34, 10), r.head, 0, 0.3, 0, straw);
      k.at(k.cyl(0.31, 0.02, 0.04, 8), r.head, 0, 0.24, 0, tone('#5c8c4a'));
      k.at(k.box(0.32, 0.54, 0.03), r.body, 0, 0.2, 0.16, tone('#2d5e38'));
      const basket = k.node(r.elbowL, 0, HAND_Y, 0.04, UPRIGHT);
      k.at(k.cyl(0.15, 0.12, 0.1, 8), basket, 0, -0.06, 0, WOOD);
      for (const [dx, dz, color] of [[-0.04, 0.02, '#ffd24a'], [0.04, -0.02, '#c58be0'], [0, 0.04, '#f28ba8']] as const) {
        k.at(k.ball(0.05, 6), basket, dx, 0.04, dz, tone(color, 'glow'));
      }
      const can = k.node(r.elbowR, 0, HAND_Y, 0.03, UPRIGHT);
      k.at(k.cyl(0.11, 0.1, 0.11, 8), can, 0, -0.04, 0, tone('#6c8f96', 'metal'));
      k.at(k.cyl(0.22, 0.03, 0.03, 6), can, 0.12, 0.02, 0, tone('#6c8f96', 'metal'), 0, 0, 0.4);
    },
    anim: (c, t, near) => {
      c.head.rotation.y = Math.sin(t * 0.6) * 0.18;
      if (near) c.armR.rotation.x = -0.35 + Math.sin(t * 1.4) * 0.1;
    },
  },
  'npc-crieuse': {
    // Crieuse publique : tabard bleu et or du village, cloche à main, rouleaux d'affiches sous le bras.
    design: npc({ archetype: 'mage', hairStyle: 'braids', skinTone: '#eac3a0', hairColor: '#a3532c', outfitColor: '#2c4a8c', accentColor: '#c9a03a' }),
    dress: (r, k) => {
      const tabard = tone('#2f55a8');
      k.at(k.box(0.3, 0.56, 0.03), r.body, 0, 0.22, 0.17, tabard);
      k.at(k.box(0.3, 0.56, 0.03), r.body, 0, 0.22, -0.17, tabard);
      k.at(k.box(0.32, 0.04, 0.36), r.body, 0, 0.5, 0, GOLD);
      k.at(k.box(0.12, 0.12, 0.035), r.body, 0, 0.3, 0.19, GOLD, 0, 0, Math.PI / 4);
      const bell = k.node(r.elbowR, 0, HAND_Y, 0.03, UPRIGHT);
      k.at(k.cyl(0.13, 0.03, 0.03, 6), bell, 0, 0.05, 0, WOOD);
      k.at(k.cyl(0.15, 0.06, 0.17, 10), bell, 0, -0.08, 0, GOLD);
      for (const [dz, rz] of [[0.04, 1.35], [-0.02, 1.2]] as const) k.at(k.cyl(0.38, 0.07, 0.07, 8), r.elbowL, 0.05, -0.1, dz + 0.04, PAPER, 0, 0, rz);
    },
    anim: (c, t, near) => {
      // Toutes les ~6 s, lève la cloche et l'agite (1,5 s).
      const cycle = (t / 6) % 1;
      if (!near && cycle < 0.25) {
        c.armR.rotation.x = -2.3 + Math.sin(t * 22) * 0.18;
        c.elbowR.rotation.x = -0.3;
        c.head.rotation.x = -0.12;
      } else {
        c.head.rotation.y = Math.sin(t * 0.8) * 0.25;
      }
    },
  },
  'npc-eclaireur': {
    // Éclaireur : cape verte, longue-vue de laiton, besace en bandoulière.
    design: npc({ archetype: 'ranger', hairStyle: 'hero', skinTone: '#e2b48e', hairColor: '#6a4426', outfitColor: '#66753e', accentColor: '#2f7a38', cape: true }),
    dress: (r, k) => {
      const glass = k.node(r.elbowL, 0, HAND_Y, 0.04, UPRIGHT * 0.5);
      k.at(k.cyl(0.2, 0.06, 0.07, 8), glass, 0, 0.02, 0, GOLD);
      k.at(k.cyl(0.18, 0.045, 0.05, 8), glass, 0, 0.2, 0, GOLD);
      k.at(k.cyl(0.02, 0.075, 0.075, 8), glass, 0, -0.08, 0, DARK_LEATHER);
      k.at(k.box(0.2, 0.2, 0.09), r.body, 0.24, 0.02, 0.05, DARK_LEATHER, 0, 0, 0.1);
      k.at(k.box(0.05, 0.62, 0.3), r.body, 0, 0.34, 0.01, DARK_LEATHER, 0, 0, -0.62);
    },
    anim: (c, t, near) => {
      // Lève la longue-vue vers l'horizon toutes les ~7 s.
      const cycle = (t / 7) % 1;
      if (!near && cycle < 0.3) {
        c.armL.rotation.x = -1.9; c.armL.rotation.z = 0.35; c.elbowL.rotation.x = -1.25;
        c.head.rotation.y = 0.15;
      } else {
        c.head.rotation.y = Math.sin(t * 0.6) * 0.35;
      }
    },
  },
  'npc-garde': {
    // Garde : casque à nasal, lance, bouclier rond aux couleurs du village.
    design: npc({ bodyType: 'stocky', archetype: 'warrior', hairStyle: 'braids', skinTone: '#d8a982', hairColor: '#3a2a1a', outfitColor: '#8a2e2e', accentColor: '#56606e' }),
    dress: (r, k) => {
      k.at(k.ball(0.42, 12, 0.55), r.head, 0, 0.12, -0.01, IRON);
      k.at(k.ring(0.4, 0.035, 14), r.head, 0, 0.13, -0.01, DARK_IRON);
      k.at(k.box(0.035, 0.13, 0.03), r.head, 0, 0.09, 0.19, IRON);
      const spear = k.node(r.elbowR, 0, HAND_Y, 0.04, UPRIGHT);
      k.at(k.cyl(2.1, 0.04, 0.045, 7), spear, 0, 0.5, 0, WOOD);
      k.at(k.cyl(0.24, 0, 0.075, 6), spear, 0, 1.67, 0, IRON);
      const shield = k.node(r.elbowL, -0.08, -0.14, 0.02, 0, 0, Math.PI / 2);
      k.at(k.cyl(0.05, 0.62, 0.62, 16), shield, 0, 0, 0, tone('#2f55a8'));
      k.at(k.ring(0.62, 0.04, 18), shield, 0, 0, 0, IRON);
      k.at(k.ball(0.14, 8, 0.5), shield, 0, 0.02, 0, GOLD);
    },
    anim: (c, t) => {
      c.head.rotation.y = Math.sin(t * 0.45) * 0.4;
    },
  },
  'npc-ermite': {
    // Ermite : robe grise, longs cheveux blancs, bâton à lanterne.
    design: npc({ archetype: 'mage', hairStyle: 'hero', eyeColor: '#7a9cc8', skinTone: '#e8cdb5', hairColor: '#eef0f4', outfitColor: '#8c9098', accentColor: '#60646c' }),
    dress: (r, k) => {
      const white = tone('#eef0f4');
      k.at(k.box(0.3, 0.52, 0.06), r.head, 0, -0.14, -0.15, white);
      for (const sx of [-1, 1]) k.at(k.box(0.06, 0.34, 0.05), r.head, sx * 0.13, -0.06, 0.05, white);
      const staff = k.node(r.elbowR, 0, HAND_Y, 0.04, UPRIGHT + 0.08);
      k.at(k.cyl(1.8, 0.045, 0.055, 7), staff, 0, 0.45, 0, WOOD);
      k.at(k.box(0.04, 0.04, 0.24), staff, 0, 1.33, 0.1, WOOD);
      k.at(k.cyl(0.05, 0.02, 0.14, 4), staff, 0, 1.24, 0.2, DARK_IRON);
      k.at(k.box(0.1, 0.13, 0.1), staff, 0, 1.15, 0.2, FLAME);
      k.at(k.box(0.13, 0.025, 0.13), staff, 0, 1.08, 0.2, DARK_IRON);
    },
    anim: (c, t, near) => {
      c.body.rotation.z = Math.sin(t * 0.9) * 0.03;
      c.head.rotation.x = near ? 0 : 0.12 + Math.sin(t * 0.5) * 0.05;
    },
  },
  'npc-guetteur': {
    // Guetteuse : écharpe rouge, cor de corne, arc et carquois dans le dos.
    design: npc({ race: 'elf', archetype: 'ranger', hairStyle: 'braids', eyeColor: '#5ab8e0', skinTone: '#e9d2b4', hairColor: '#c9a25a', outfitColor: '#4c5c6c', accentColor: '#3c4852' }),
    dress: (r, k) => {
      const red = tone('#c42a2a');
      k.at(k.ring(0.3, 0.075, 12), r.body, 0, 0.61, 0, red).scaling.z = 0.85;
      k.at(k.box(0.08, 0.3, 0.03), r.body, 0.08, 0.46, 0.16, red, 0, 0, 0.15);
      const horn = k.at(k.cyl(0.3, 0.025, 0.09, 8), r.body, -0.22, 0.06, 0.07, tone('#e8dcc0', 'skin'), 0, 0, 1.25);
      k.at(k.ring(0.09, 0.015, 8), horn, 0, -0.14, 0, GOLD);
      const bow = k.node(r.body, 0, 0.36, -0.2, 0, 0, 0.6);
      for (const sy of [-1, 1]) k.at(k.cyl(0.5, sy > 0 ? 0.02 : 0.035, sy > 0 ? 0.035 : 0.02, 6), bow, 0, sy * 0.26, -0.04, WOOD, sy * -0.3);
      k.at(k.cyl(0.98, 0.008, 0.008, 4), bow, 0, 0, -0.11, tone('#e8e0c8'));
    },
    anim: (c, t, near) => {
      // Scrute l'horizon, main en visière de temps en temps.
      c.head.rotation.y = near ? 0 : Math.sin(t * 0.55) * 0.6;
      if (!near && (t / 8) % 1 < 0.25) { c.armR.rotation.x = -2.5; c.elbowR.rotation.x = -1.6; }
    },
  },
  'npc-passeuse': {
    // Passeuse du marais : grande perche, cape cirée sombre, chapeau à large bord, lanterne à la ceinture.
    design: npc({ archetype: 'mage', hairStyle: 'braids', skinTone: '#d9a888', hairColor: '#2a1c14', outfitColor: '#3e4c3c', accentColor: '#2a302c', cape: true }),
    dress: (r, k) => {
      const hat = tone('#3c3226', 'leather');
      k.at(k.cyl(0.03, 0.7, 0.7, 14), r.head, 0, 0.24, 0, hat);
      k.at(k.cyl(0.15, 0.26, 0.32, 10), r.head, 0, 0.32, 0, hat);
      k.at(k.cyl(0.035, 0.33, 0.33, 10), r.head, 0, 0.27, 0, tone('#6e5a3a', 'leather'));
      const pole = k.node(r.elbowR, 0, HAND_Y, 0.04, UPRIGHT);
      k.at(k.cyl(2.8, 0.045, 0.055, 7), pole, 0, 0.75, 0, WOOD);
      k.at(k.cyl(0.04, 0.02, 0.14, 4), r.body, -0.25, 0.1, 0.07, DARK_IRON);
      k.at(k.box(0.09, 0.12, 0.09), r.body, -0.25, 0.02, 0.07, FLAME);
      k.at(k.box(0.12, 0.02, 0.12), r.body, -0.25, -0.05, 0.07, DARK_IRON);
    },
    anim: (c, t, near) => {
      c.body.rotation.z = 0.05 + Math.sin(t * 0.7) * 0.02;
      c.head.rotation.y = near ? 0 : Math.sin(t * 0.4) * 0.5;
    },
  },
  'npc-veilleur': {
    // Veilleur des crêtes : pelisse blanche et grise, capuchon bordé de fourrure, barbe givrée, lance courte.
    design: npc({ bodyType: 'stocky', archetype: 'mage', hairStyle: 'hood', eyeColor: '#8ab8e0', skinTone: '#e0b694', hairColor: '#dfe6ee', outfitColor: '#dde1e7', accentColor: '#8a9099', cape: true }),
    dress: (r, k) => {
      k.at(k.ring(0.34, 0.07, 14), r.head, 0, 0.1, 0.05, FUR, Math.PI / 2 - 0.25);
      const frost = tone('#dfeaf4', 'skin');
      k.at(k.cyl(0.2, 0.2, 0.08, 7), r.head, 0, -0.07, 0.12, frost);
      k.at(k.box(0.17, 0.04, 0.05), r.head, 0, 0.01, 0.16, frost);
      k.at(k.ring(0.56, 0.08, 14), r.body, 0, -0.42, 0, FUR).scaling.z = 0.8;
      const spear = k.node(r.elbowR, 0, HAND_Y, 0.04, UPRIGHT);
      k.at(k.cyl(1.45, 0.04, 0.045, 7), spear, 0, 0.35, 0, WOOD);
      k.at(k.cyl(0.22, 0, 0.07, 6), spear, 0, 1.18, 0, IRON);
    },
    anim: (c, t, near) => {
      c.head.rotation.y = near ? 0 : Math.sin(t * 0.5) * 0.45;
      c.body.rotation.x = Math.sin(t * 9) * 0.006; // frisson
    },
  },
};

/** Villageois neutre pour un PNJ ajouté au serveur sans modèle client (le test l'interdit, ceci évite le pire). */
const NEUTRAL: NpcLook = {
  design: npc({ archetype: 'mage', hairStyle: 'hero', skinTone: '#e2b896', hairColor: '#5a3e26', outfitColor: '#8a6a44', accentColor: '#5a4630' }),
  anim: (c, t) => { c.head.rotation.y = Math.sin(t * 0.6) * 0.2; },
};

export function npcLookFor(npcId: string): NpcLook {
  return NPC_LOOKS[npcId] ?? NEUTRAL;
}

export function createUniqueNpcModel(scene: Scene, npcId: string): UniqueNpcModel {
  const look = npcLookFor(npcId);
  const char = createCharacter(scene, look.design, `npc-${npcId}`, look.dress ? (r) => look.dress!(r, partKit(scene, `npc-${npcId}`)) : undefined);
  return {
    root: char.root,
    char,
    update(dt: number, nowMs: number, playerNear: boolean) {
      char.update(dt, false, nowMs);
      look.anim?.(char, nowMs / 1000, playerNear);
    },
    dispose() {
      char.dispose();
    },
  };
}

/**
 * Construit les 2 marqueurs de quête 3D sculptés (`!` doré et `?` bleu céleste).
 * Lisibles sous n'importe quel angle et sans couleur seule (formes distinctes).
 */
export function buildQuestMarkers3D(scene: Scene, namePrefix: string): {
  available: TransformNode;
  turnin: TransformNode;
  dispose(): void;
} {
  const goldMat = new PBRMaterial(`${namePrefix}_availMat`, scene);
  goldMat.albedoColor = new Color3(1, 0.82, 0.22);
  goldMat.emissiveColor = new Color3(0.85, 0.62, 0.1);
  goldMat.metallic = 0.6;
  goldMat.roughness = 0.25;
  goldMat.freeze();

  const blueMat = new PBRMaterial(`${namePrefix}_turnMat`, scene);
  blueMat.albedoColor = new Color3(0.42, 0.82, 1);
  blueMat.emissiveColor = new Color3(0.24, 0.64, 0.95);
  blueMat.metallic = 0.45;
  blueMat.roughness = 0.25;
  blueMat.freeze();

  // '!' 3D
  const avail = new TransformNode(`${namePrefix}_avail`, scene);
  const bar = CreateCylinder(`${namePrefix}_exBar`, { height: 0.44, diameterTop: 0.14, diameterBottom: 0.08, tessellation: 6 }, scene);
  bar.parent = avail; bar.position.y = 0.14; bar.material = goldMat; bar.isPickable = false;
  const dot = CreateSphere(`${namePrefix}_exDot`, { diameter: 0.13, segments: 8 }, scene);
  dot.parent = avail; dot.position.y = -0.18; dot.material = goldMat; dot.isPickable = false;

  // '?' 3D (crochet supérieur ouvert + tige + point)
  const turn = new TransformNode(`${namePrefix}_turn`, scene);
  const qHookParts: Array<[number, number, number, number, number]> = [
    [-0.08, 0.28, 0.08, 0.16, 0.6],
    [0.02, 0.34, 0.085, 0.18, 1.55],
    [0.11, 0.25, 0.085, 0.18, -0.35],
    [0.05, 0.14, 0.085, 0.16, -0.8],
  ];
  qHookParts.forEach(([x, y, d, h, rz], idx) => {
    const seg = CreateCylinder(`${namePrefix}_qSeg${idx}`, { height: h, diameter: d, tessellation: 6 }, scene);
    seg.parent = turn; seg.position.set(x, y, 0); seg.rotation.z = rz; seg.material = blueMat; seg.isPickable = false;
  });
  const qStem = CreateCylinder(`${namePrefix}_qStem`, { height: 0.16, diameter: 0.085, tessellation: 6 }, scene);
  qStem.parent = turn; qStem.position.set(0, 0.04, 0); qStem.material = blueMat; qStem.isPickable = false;
  const qDot = CreateSphere(`${namePrefix}_qDot`, { diameter: 0.125, segments: 8 }, scene);
  qDot.parent = turn; qDot.position.set(0, -0.14, 0); qDot.material = blueMat; qDot.isPickable = false;

  return {
    available: avail,
    turnin: turn,
    dispose() {
      avail.dispose(false, false);
      turn.dispose(false, false);
      goldMat.dispose(false, false);
      blueMat.dispose(false, false);
    },
  };
}
