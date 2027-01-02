import { describe, it, expect } from 'vitest';
import * as node from '../server/src/bots';
import * as cf from '../server/cloudflare/src/bots';

// IA des bots habitants + audit du monde (QA vivant) : pure, déterministe avec un rng injecté.

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const NOW = 50_000;

const baseView = (over: Partial<node.BotWorldView> = {}): node.BotWorldView => ({
  self: { id: 'b1', x: 0, z: 0, hp: 100, maxHp: 100, level: 1, dead: false },
  mobs: [], npcs: [], quests: [], items: {}, safeRadius: 16,
  ...over,
});
const self = (over: Partial<node.BotWorldView['self']> = {}): node.BotWorldView['self'] => ({ ...baseView().self, ...over });
/** Sanglier au repos par défaut. */
const mob = (id: string, x: number, over: Partial<node.BotMobView> = {}): node.BotMobView => ({
  id, x, z: 0, hp: 30, state: 'idle', type: 'sanglier', level: 2, targetId: null, ...over,
});
const attacker = (id: string, x: number, over: Partial<node.BotMobView> = {}): node.BotMobView => mob(id, x, { state: 'chase', targetId: 'b1', ...over });
const MIRA = { id: 'npc-marchande', x: 1.5, z: 0 };
const BRUNI = { id: 'npc-forgeron', x: -1.5, z: 0 };
const SHOPS = [{ npc: 'npc-marchande', items: [{ item: 'potion-soin', price: 10 }, { item: 'potion-majeure', price: 34 }] }];

const mem = () => node.createBotMemory();

describe('bots habitants : bot de référence', () => {
  it('mort : aucune action (le serveur gère la réapparition)', () => {
    const r = node.botTick(baseView({ self: self({ hp: 0, dead: true }) }), { ...mem(), resting: true, errand: 'sell' }, NOW, seeded(1));
    expect(r.action).toEqual({ move: { dx: 0, dz: 0 } });
    expect(r.memory).toMatchObject({ targetId: null, resting: false, errand: null });
  });

  it('attaqué sous 20 % : boit la potion prête et continue de frapper ; la grande s’il manque 90 PV', () => {
    const view = baseView({ self: self({ hp: 15 }), items: { 'potion-soin': 1 }, mobs: [attacker('m1', 1)] });
    const r = node.botTick(view, mem(), NOW, seeded(1));
    expect(r.action).toMatchObject({ usePotion: 'potion-soin', target: 'm1', doing: 'fight', move: { dx: 0, dz: 0 } });
    expect(r.action.attack).toBeDefined();
    // À 25 %, il garde sa potion.
    expect(node.botTick({ ...view, self: self({ hp: 25 }) }, mem(), NOW, seeded(1)).action.usePotion).toBeUndefined();
    // Délai des potions en cours : rien à boire.
    expect(node.botTick({ ...view, self: self({ hp: 15, potionReadyAt: NOW + 1 }) }, mem(), NOW, seeded(1)).action.usePotion).toBeUndefined();
    const big = { ...view, self: self({ hp: 30, maxHp: 200 }), items: { 'potion-soin': 1, 'potion-majeure': 1 } };
    expect(node.botTick(big, mem(), NOW, seeded(1)).action.usePotion).toBe('potion-majeure');
    expect(node.botTick({ ...big, self: self({ hp: 15, maxHp: 100 }) }, mem(), NOW, seeded(1)).action.usePotion).toBe('potion-soin');
    expect(node.botTick({ ...big, self: self({ hp: 15, maxHp: 100 }), items: { 'potion-majeure': 1 } }, mem(), NOW, seeded(1)).action.usePotion).toBe('potion-majeure');
  });

  it('ne fuit jamais : sans potion il finit le combat, et ne retente pas l’élite qui le domine avant 30 min', () => {
    const view = baseView({ self: self({ x: 30, hp: 10 }), mobs: [attacker('e1', 31, { type: 'vieux-solitaire', level: 3 })] });
    const r = node.botTick(view, mem(), NOW, seeded(1));
    expect(r.action.move).toEqual({ dx: 0, dz: 0 });
    expect(r.action.attack).toBeDefined();
    expect(r.memory.eliteBan).toEqual({ 'vieux-solitaire': NOW + 30 * 60_000 });
    // Avec une potion prête, pas de bannissement.
    expect(node.botTick({ ...view, items: { 'potion-soin': 1 } }, mem(), NOW, seeded(1)).memory.eliteBan).toEqual({});
  });

  it('riposte avant tout : attaqué, il ne rend pas sa quête et ne va pas en courses', () => {
    const quests = [{ id: 'q1', giver: 'npc-a', turnIn: 'npc-a', title: 'Q1', accepted: true, completed: false, ready: true, available: false }];
    const r = node.botTick(baseView({ quests, npcs: [{ id: 'npc-a', x: 1, z: 0 }], mobs: [attacker('m1', 8)] }), mem(), NOW, seeded(1));
    expect(r.action.turnIn).toBeUndefined();
    expect(r.action.move.dx).toBeGreaterThan(0);
    expect(r.memory.targetId).toBe('m1');
  });

  it('repos : s’arrête sous 50 % hors combat et ne repart qu’à 85 %', () => {
    const view = (hp: number) => baseView({ self: self({ hp }), mobs: [mob('m1', 10)] });
    const tired = node.botTick(view(49), mem(), NOW, seeded(1));
    expect(tired.action).toEqual({ move: { dx: 0, dz: 0 }, doing: 'rest' });
    expect(tired.memory.resting).toBe(true);
    expect(node.botTick(view(84), tired.memory, NOW, seeded(1)).action.doing).toBe('rest');
    const up = node.botTick(view(85), tired.memory, NOW, seeded(1));
    expect(up.memory.resting).toBe(false);
    expect(up.action.move.dx).toBeGreaterThan(0);
    // Entre les deux seuils, un bot qui ne se reposait pas continue.
    expect(node.botTick(view(60), mem(), NOW, seeded(1)).action.doing).toBeUndefined();
  });

  it('quête prête : marche vers le rendeur puis rend la quête', () => {
    const quests = [{ id: 'q1', giver: 'npc-a', turnIn: 'npc-b', title: 'Q1', accepted: true, completed: false, ready: true, available: false }];
    const far = node.botTick(baseView({ quests, npcs: [{ id: 'npc-b', x: 10, z: 0 }] }), mem(), NOW, seeded(1));
    expect(far.action.move.dx).toBeGreaterThan(0);
    const near = node.botTick(baseView({ quests, npcs: [{ id: 'npc-b', x: 2, z: 0 }] }), mem(), NOW, seeded(1));
    expect(near.action.turnIn).toBe('q1');
    expect(near.action.talk).toBe('npc-b');
    // Receveur hors d'atteinte (zone verrouillée) : il chasse au lieu de marcher sans fin.
    const away = node.botTick(baseView({ quests, mobs: [mob('m1', -10)] }), mem(), NOW, seeded(1));
    expect(away.action.move.dx).toBeLessThan(0);
  });

  it('quête disponible : va voir le donneur le plus proche et l\'accepte', () => {
    const quest = { giver: 'npc-a', turnIn: 'npc-a', title: 'Q', accepted: false, completed: false, ready: false, available: true };
    const quests = [{ ...quest, id: 'q-loin', giver: 'npc-b' }, { ...quest, id: 'q-pres' }];
    const r = node.botTick(baseView({ quests, npcs: [{ id: 'npc-a', x: 1, z: 0 }, { id: 'npc-b', x: 30, z: 0 }] }), mem(), NOW, seeded(1));
    expect(r.action.accept).toBe('q-pres');
  });

  it('chasse : se rapproche du mob le plus proche puis attaque sa cible à portée', () => {
    const approach = node.botTick(baseView({ mobs: [mob('m1', 10), mob('m2', 30)] }), mem(), NOW, seeded(1));
    expect(approach.action.move.dx).toBeGreaterThan(0);
    expect(approach.action.attack).toBeUndefined();
    const inRange = node.botTick(baseView({ mobs: [mob('m1', 1)] }), mem(), NOW, seeded(1));
    expect(inRange.action).toMatchObject({ attack: 'skill', target: 'm1' });
  });

  it('chasse : d’abord les objectifs de quête et les matériaux du prochain palier, jamais plus d’un niveau au-dessus', () => {
    const wolf = mob('loup', 5, { type: 'loup-gris', level: 4 });
    const boar = mob('sanglier', 40);
    const geared = { weapon: 1, armor: 1 };
    const hunt = (over: Partial<node.BotWorldView>, mobs = [wolf, boar]) => node.botTick(baseView({ mobs, ...over }), mem(), NOW, seeded(1)).memory.targetId;
    // Niveau 1 : le loup (niveau 4) est trop fort, même s'il est plus près.
    expect(hunt({ self: self({ gear: geared }) })).toBe('sanglier');
    // Niveau 3, rien à chercher : le plus proche de son niveau.
    expect(hunt({ self: self({ level: 3, gear: geared }) })).toBe('loup');
    // Quête de chasse aux sangliers en cours (objectif non rempli) : le sanglier d'abord.
    const quest = { id: 'q-sangliers', giver: 'npc-chasseur', turnIn: 'npc-chasseur', title: 'Q', accepted: true, completed: false, ready: false, available: false, progress: [0] };
    expect(hunt({ self: self({ level: 3, gear: geared }), quests: [quest] })).toBe('sanglier');
    // Il lui manque des défenses pour son premier palier (niveau 2 requis) : le sanglier d'abord.
    expect(hunt({ self: self({ level: 3, gear: { weapon: 0, armor: 1 } }), items: { 'defense-sanglier': 2 } })).toBe('sanglier');
    expect(hunt({ self: self({ level: 3, gear: { weapon: 0, armor: 1 } }), items: { 'defense-sanglier': 6 } })).toBe('loup');
    // Niveau 5 : il lui faut des crocs pour le palier 2, le loup même s'il est plus loin.
    const far = [mob('loup', 40, { type: 'loup-gris', level: 4 }), mob('ours', 5, { type: 'ours-des-falaises', level: 6 })];
    expect(hunt({ self: self({ level: 5, gear: geared }) }, far)).toBe('loup');
    expect(hunt({ self: self({ level: 5, gear: geared }), items: { 'croc-de-loup': 20 } }, far)).toBe('ours');
  });

  it('élite : seulement pour sa quête, quand il ne reste que lui, avec deux potions, reposé et non banni', () => {
    const elite = mob('e1', 6, { type: 'vieux-solitaire', level: 3 });
    const me = (over: Partial<node.BotWorldView['self']> = {}) => self({ level: 3, gear: { weapon: 1, armor: 1 }, ...over });
    const quest = { id: 'q-solitaire', giver: 'npc-chasseur', turnIn: 'npc-chasseur', title: 'Q', accepted: true, completed: false, ready: false, available: false, progress: [0] };
    const view = (over: Partial<node.BotWorldView> = {}) => baseView({ self: me(), mobs: [elite, mob('m1', -30)], quests: [quest], items: { 'potion-soin': 2 }, ...over });
    expect(node.botTick(view(), mem(), NOW, seeded(1)).memory.targetId).toBe('e1');
    // Sans la quête, sans potions, trop bas niveau ou banni : il chasse autre chose.
    expect(node.botTick(view({ quests: [] }), mem(), NOW, seeded(1)).memory.targetId).toBe('m1');
    expect(node.botTick(view({ items: { 'potion-soin': 1 } }), mem(), NOW, seeded(1)).memory.targetId).toBe('m1');
    expect(node.botTick(view({ self: me({ level: 1 }) }), mem(), NOW, seeded(1)).memory.targetId).toBe('m1');
    expect(node.botTick(view(), { ...mem(), eliteBan: { 'vieux-solitaire': NOW + 1 } }, NOW, seeded(1)).memory.targetId).toBe('m1');
    // Pas tout à fait reposé : il attend 85 % avant d'engager.
    expect(node.botTick(view({ self: me({ hp: 70 }) }), mem(), NOW, seeded(1)).action.doing).toBe('rest');
  });

  it('distance parcourue suivie', () => {
    let memory = { ...mem(), lastX: 0, lastZ: 0 };
    const r = node.botTick(baseView({ self: self({ x: 3, z: 4 }) }), memory, NOW, seeded(1));
    memory = r.memory;
    expect(memory.distance).toBeCloseTo(5, 5);
  });

  it('Node / Cloudflare : mêmes décisions à rng égal', () => {
    const views = [
      baseView({ mobs: [mob('m1', 6)], quests: [{ id: 'q1', giver: 'npc-a', turnIn: 'npc-a', title: 'Q1', accepted: false, completed: false, ready: false, available: true }], npcs: [{ id: 'npc-a', x: -2, z: 0 }] }),
      baseView({ self: self({ hp: 15 }), items: { 'potion-soin': 1 }, mobs: [attacker('m1', 1)] }),
      baseView({ items: { 'defense-sanglier': 80 }, gold: 5, shops: SHOPS, npcs: [MIRA, BRUNI], self: self({ level: 2 }) }),
      baseView({ mobs: [mob('m1', 1), mob('m2', 9, { type: 'loup-gris', level: 4 })], self: self({ level: 5, hp: 90 }) }),
    ];
    for (const view of views) {
      const a = node.botTick(view, mem(), NOW, seeded(11));
      const b = cf.botTick(view, cf.createBotMemory(), NOW, seeded(11));
      expect(b.action).toEqual(a.action);
      expect(b.memory).toEqual(a.memory);
    }
  });

  it('courses : refait le plein de potions sous 2 s’il peut en payer trois, jusqu’à 5 ; grandes potions dès le niveau 8', () => {
    const view = (over: Partial<node.BotWorldView> = {}) => baseView({ items: { 'potion-soin': 1 }, gold: 30, shops: SHOPS, npcs: [MIRA], ...over });
    const r = node.botTick(view(), mem(), NOW, seeded(2));
    expect(r.action).toMatchObject({ buy: { item: 'potion-soin', npc: 'npc-marchande' }, talk: 'npc-marchande' });
    expect(r.memory.errand).toBe('potions');
    // Pas de quoi en payer trois, ou déjà deux en poche : pas de course.
    expect(node.botTick(view({ gold: 29 }), mem(), NOW, seeded(2)).action.buy).toBeUndefined();
    expect(node.botTick(view({ items: { 'potion-soin': 2 } }), mem(), NOW, seeded(2)).action.buy).toBeUndefined();
    // Course en cours : il complète jusqu'à cinq, puis la course est finie.
    const shopping = { ...mem(), errand: 'potions' as const };
    expect(node.botTick(view({ items: { 'potion-soin': 4 } }), shopping, NOW, seeded(2)).action.buy).toBeDefined();
    const full = node.botTick(view({ items: { 'potion-soin': 5 } }), shopping, NOW, seeded(2));
    expect(full.action.buy).toBeUndefined();
    expect(full.memory.errand).toBeNull();
    // Marchande éloignée : il y va d'abord.
    const far = node.botTick(view({ npcs: [{ ...MIRA, x: 20 }] }), mem(), NOW, seeded(2));
    expect(far.action.buy).toBeUndefined();
    expect(far.action.move.dx).toBeGreaterThan(0);
    expect(node.botTick(view({ self: self({ level: 8 }), gold: 120, items: {} }), mem(), NOW, seeded(2)).action.buy).toEqual({ item: 'potion-majeure', npc: 'npc-marchande' });
  });

  it('courses : vend le surplus mais garde les objectifs de collecte et les matériaux des deux prochains paliers', () => {
    // Paliers 1 des deux emplacements : 6 défenses chacun ; paliers 2 : 20 crocs chacun.
    const quest = { id: 'q-defenses', giver: 'npc-forgeron', turnIn: 'npc-forgeron', title: 'Q', accepted: true, completed: false, ready: false, available: false, progress: [0] };
    const view = baseView({
      items: { 'defense-sanglier': 80, 'croc-de-loup': 45, 'potion-soin': 9, 'rapport-du-veilleur': 1 },
      quests: [quest], shops: SHOPS, npcs: [MIRA],
    });
    const r = node.botTick(view, mem(), NOW, seeded(2));
    expect(r.memory.errand).toBe('sell');
    // 80 − 12 (équipement) − 4 (collecte de la quête) défenses ; 45 − 40 crocs ; ni potion ni objet de quête.
    expect(r.action.sell).toEqual({ npc: 'npc-marchande', items: [{ item: 'defense-sanglier', count: 64 }, { item: 'croc-de-loup', count: 5 }] });
    // Trop peu pour le déplacement (seuil : 30 + 12 × niveau) et pas de quoi payer 3 potions : il garde son butin.
    expect(node.botTick({ ...view, items: { 'defense-sanglier': 45 } }, mem(), NOW, seeded(2)).action.sell).toBeUndefined();
  });

  it('courses : améliore son équipement chez la forgeronne dès que niveau, matériaux et or (surplus compris) suffisent', () => {
    const view = (over: Partial<node.BotWorldView> = {}) => baseView({ self: self({ level: 2 }), items: { 'defense-sanglier': 12, 'potion-soin': 2 }, gold: 80, shops: SHOPS, npcs: [MIRA, BRUNI], ...over });
    const r = node.botTick(view(), mem(), NOW, seeded(2));
    expect(r.memory.errand).toBe('gear');
    expect(r.action.upgrade).toEqual(['weapon', 'armor']);
    // Niveau, or ou matériaux insuffisants : pas de course.
    expect(node.botTick(view({ self: self({ level: 1 }) }), mem(), NOW, seeded(2)).memory.errand).toBeNull();
    expect(node.botTick(view({ gold: 39 }), mem(), NOW, seeded(2)).memory.errand).toBeNull();
    expect(node.botTick(view({ items: { 'defense-sanglier': 5, 'potion-soin': 2 } }), mem(), NOW, seeded(2)).memory.errand).toBeNull();
    // L'or manque mais le surplus le couvre : il vend d'abord, chez la marchande du village.
    const sells = node.botTick(view({ gold: 0, items: { 'defense-sanglier': 12, 'essence-de-brume': 20, 'potion-soin': 2 } }), mem(), NOW, seeded(2));
    expect(sells.memory.errand).toBe('gear');
    expect(sells.action.sell).toEqual({ npc: 'npc-marchande', items: [{ item: 'essence-de-brume', count: 20 }] });
    expect(sells.action.upgrade).toBeUndefined();
  });

  it('contenu épuisé : demande à renaître (niveau maximal, quêtes finies hors contrats du jour, équipement complet)', () => {
    const quest = { giver: 'npc-a', turnIn: 'npc-a', title: 'Q', accepted: false, ready: false, available: false };
    const quests = [{ ...quest, id: 'q-sangliers', completed: true }, { ...quest, id: 'daily-chasse-lisiere', completed: false }];
    const done = baseView({ self: self({ level: 16, gear: { weapon: 6, armor: 6 } }), quests, mobs: [mob('m1', 5, { level: 15 })] });
    expect(node.botTick(done, mem(), NOW, seeded(1)).action.rebirth).toBe(true);
    const not = (over: Partial<node.BotWorldView>) => node.botTick({ ...done, ...over }, mem(), NOW, seeded(1)).action.rebirth;
    expect(not({ self: self({ level: 15, gear: { weapon: 6, armor: 6 } }) })).toBeUndefined();
    expect(not({ self: self({ level: 16, gear: { weapon: 6, armor: 5 } }) })).toBeUndefined();
    expect(not({ quests: [{ ...quest, id: 'q-sangliers', completed: false }] })).toBeUndefined();
  });

  it('exploration : zone suivante verrouillée à son niveau, il parcourt la précédente', () => {
    // Niveau 3, seule la Lisière est ouverte : les Bois (niveaux 4 à 7) s'ouvrent en l'explorant.
    const geared = { weapon: 1, armor: 1 };
    const view = baseView({ self: self({ level: 3, gear: geared }), unlocked: ['lisiere'], explored: new Uint8Array(400), mobs: [mob('m1', -60)] });
    const r = node.botTick(view, mem(), NOW, seeded(1));
    expect(r.memory.targetId).toBeNull();
    expect(Math.hypot(r.action.move.dx, r.action.move.dz)).toBeCloseTo(1, 5);
    // Niveau 1 : trop tôt, il chasse.
    expect(node.botTick({ ...view, self: self({ level: 1, gear: geared }) }, mem(), NOW, seeded(1)).memory.targetId).toBe('m1');
    // Tout est déverrouillé : il chasse.
    expect(node.botTick({ ...view, unlocked: ['lisiere', 'bois-sombres', 'landes', 'falaises', 'marais', 'cretes'] }, mem(), NOW, seeded(1)).memory.targetId).toBe('m1');
  });

  it('boss : esquive pendant le windup imminent puis attaque', () => {
    const boss = { id: 'boss-t1', x: 2, z: 0, hp: 300, maxHp: 400, state: 'windup', windupIn: 400 };
    const rDodge = node.botTick(baseView({ self: self({ level: 3 }), boss }), mem(), NOW, seeded(3));
    expect(rDodge.action.attack).toBe('dodge');
    const rHit = node.botTick(baseView({ self: self({ level: 3 }), boss: { ...boss, windupIn: 0, state: 'aggro' } }), mem(), NOW, seeded(3));
    expect(rHit.action.attack).toBeDefined();
  });

  it('boss prioritaire sur les mobs (niveau >= 2, bonne santé), ignoré en dessous', () => {
    const boss = { id: 'boss-t1', x: 30, z: 0, hp: 300, maxHp: 400, state: 'aggro', windupIn: 0 };
    const mobFar = mob('m1', -10);
    // Niveau 3 en pleine santé : marche vers le boss, pas vers le mob.
    const rBoss = node.botTick(baseView({ self: self({ level: 3 }), boss, mobs: [mobFar] }), mem(), NOW, seeded(3));
    expect(rBoss.action.move.dx).toBeGreaterThan(0);
    expect(rBoss.memory.targetId).toBeNull();
    // À portée du boss avec un mob ailleurs dans le monde : attaque le boss.
    const rHit = node.botTick(baseView({ self: self({ x: 28, level: 3 }), boss, mobs: [mobFar] }), mem(), NOW, seeded(3));
    expect(rHit.action.attack).toBeDefined();
    // Niveau 1 : le boss est ignoré, le mob reste la cible.
    const rLow = node.botTick(baseView({ boss, mobs: [mobFar] }), mem(), NOW, seeded(3));
    expect(rLow.action.move.dx).toBeLessThan(0);
    expect(rLow.memory.targetId).toBe('m1');
    // PV à 45 % (équilibre sous les frappes du boss) : le boss est engagé dès 40 %, sans repos.
    const rHurt = node.botTick(baseView({ self: self({ x: 28, hp: 45, level: 3 }), boss, mobs: [mobFar] }), mem(), NOW, seeded(3));
    expect(rHurt.action.attack).toBeDefined();
  });

  it('cible collante abandonnée si un mob est nettement plus proche', () => {
    const r = node.botTick(baseView({ mobs: [mob('far', -80), mob('near', 5)] }), { ...mem(), targetId: 'far' }, NOW, seeded(1));
    expect(r.memory.targetId).toBe('near');
    expect(r.action.move.dx).toBeGreaterThan(0);
    // Écart faible (< 15 u) : la cible mémorisée est conservée.
    const r2 = node.botTick(baseView({ mobs: [mob('loin', 30), mob('proche', 25)] }), { ...mem(), targetId: 'loin' }, NOW, seeded(1));
    expect(r2.memory.targetId).toBe('loin');
  });
});

describe('audit du monde (QA des bots)', () => {
  const cleanPlayer = { id: 'p1', name: 'Joueur', x: 0, z: 0, hp: 100, maxHp: 100, level: 1, dead: false, respawnIn: 0, quests: [] };
  const cleanMob = { id: 'm1', type: 'sanglier', x: 20, z: 0, hp: 30, maxHp: 36, state: 'idle' };

  it('monde sain : aucun constat', () => {
    expect(node.auditWorld([cleanPlayer], [cleanMob], 50, 16)).toEqual([]);
  });

  it('détecte mob dans le village, PV invalides, positions non finies', () => {
    const types = node.auditWorld(
      [
        { ...cleanPlayer, hp: 120 },
        { ...cleanPlayer, id: 'p2', x: Number.NaN },
      ],
      [
        { ...cleanMob, x: 3, z: 0 },
        { ...cleanMob, id: 'm2', hp: -1 },
        { ...cleanMob, id: 'm3', z: Number.POSITIVE_INFINITY },
      ],
      50,
      16,
    ).map((f) => f.type);
    expect(types).toContain('player_hp_out_of_range');
    expect(types).toContain('player_pos_nan');
    expect(types).toContain('mob_in_village');
    expect(types).toContain('mob_hp_invalid');
    expect(types).toContain('mob_pos_nan');
  });

  it('détecte mort/vivant incohérent et progression de quête hors bornes', () => {
    const types = node.auditWorld(
      [
        { ...cleanPlayer, dead: true, hp: 50 },
        { ...cleanPlayer, id: 'p2', dead: false, respawnIn: 4000 },
        { ...cleanPlayer, id: 'p3', quests: [{ id: 'q-sangliers', progress: [999] }] },
        { ...cleanPlayer, id: 'p4', quests: [{ id: 'q-inconnue', progress: [] }] },
      ],
      [],
      50,
      16,
    ).map((f) => f.type);
    expect(types).toContain('dead_with_hp');
    expect(types).toContain('alive_with_respawn');
    expect(types).toContain('quest_progress_invalid');
    expect(types).toContain('quest_unknown');
  });

  it('Node / Cloudflare identiques', () => {
    const players = [{ ...cleanPlayer, hp: 300 }];
    const mobs = [{ ...cleanMob, x: 1 }];
    expect(cf.auditWorld(players, mobs, 50, 16)).toEqual(node.auditWorld(players, mobs, 50, 16));
  });

  it('détecte doublons, mort bloquée, boss invalide et accepte les contrats du jour', () => {
    const types = node.auditWorld(
      [
        cleanPlayer,
        { ...cleanPlayer },
        { ...cleanPlayer, id: 'p2', dead: true, hp: 0, respawnIn: 0, xp: -5, gold: -2, quests: [{ id: 'daily-chasse-lisiere', progress: [1] }] },
      ],
      [cleanMob, { ...cleanMob }],
      50,
      16,
      { id: 'boss-t1', x: 60, z: 0, hp: -1, maxHp: 400, tier: 0, state: 'aggro' },
    ).map((f) => f.type);
    expect(types).toContain('duplicate_player_id');
    expect(types).toContain('duplicate_mob_id');
    expect(types).toContain('dead_stuck');
    expect(types).toContain('player_xp_invalid');
    expect(types).toContain('player_gold_invalid');
    expect(types).toContain('boss_out_of_bounds');
    expect(types).toContain('boss_hp_invalid');
    expect(types).toContain('boss_tier_invalid');
    expect(types).not.toContain('quest_unknown');
  });

  it('télémétrie buildBotsTelemetry identique Node / Cloudflare et signaux actionnables', () => {
    const sampleBots: node.BotReportBotInput[] = [
      {
        name: 'Bot-Aria', level: 10, xp: 500, gold: 400, hp: 200, maxHp: 200, dead: false,
        kills: 80, deaths: 0, questsDone: 4, potions: 2, skills: 15, dodges: 5, shopBuys: 3, bossHits: 0,
        damageDealt: 1200, damageTaken: 300, distance: 900, items: { 'defense-sanglier': 101, 'potion-soin': 4 },
      },
    ];
    const perf = { tickAvgMs: 4.5, tickMaxMs: 52, slowTicks: 6, wsPeakPlayers: 4, wsInvalidMsgs: 1, wsRateLimited: 0 };
    const HOUR = 3_600_000;
    const tNode = node.buildBotsTelemetry(sampleBots, 8 * HOUR, true, perf);
    const tCf = cf.buildBotsTelemetry(sampleBots, 8 * HOUR, true, perf);
    expect(tCf).toEqual(tNode);
    expect(tNode.coverage.shopUsed).toBe(true);
    expect(tNode.coverage.skillsUsed).toBe(true);
    expect(tNode.coverage.dodgeUsed).toBe(true);
    const codes = tNode.signals.map((s) => s.code);
    expect(codes).toContain('server_tick_slow');
    expect(codes).toContain('economy_item_hoarding');
    expect(codes).toContain('combat_zero_deaths');
    expect(codes).toContain('boss_never_engaged');
  });

  it('totalPotions agrège toutes les potions de POTIONS et ignore le reste', () => {
    const base: node.BotReportBotInput = {
      name: 'Bot-Aria', level: 10, xp: 0, gold: 0, hp: 200, maxHp: 200, dead: false,
      kills: 0, deaths: 0, questsDone: 0, potions: 0, distance: 0,
    };
    const withPotions = { ...base, items: { 'potion-soin': 2, 'potion-majeure': 4, 'croc-de-loup': 9, 'peau-de-sanglier': 3 } };
    const t = node.buildBotsTelemetry([withPotions], 3_600_000, false);
    expect(t.economy.totalPotions).toBe(6);
    expect(cf.buildBotsTelemetry([withPotions], 3_600_000, false).economy.totalPotions).toBe(6);
    const lootOnly = node.buildBotsTelemetry([{ ...base, items: { 'defense-sanglier': 5, 'croc-de-loup': 2 } }], 3_600_000, false);
    expect(lootOnly.economy.totalPotions).toBe(0);
  });

  it('signaux justes sous les nouvelles règles : une pile de 100 et une heure sans mort sont normales', () => {
    const bot: node.BotReportBotInput = {
      name: 'Bot-Aria', level: 6, xp: 0, gold: 50, hp: 200, maxHp: 200, dead: false,
      kills: 240, deaths: 0, questsDone: 4, potions: 2, distance: 900, items: { 'croc-de-loup': 100 },
    };
    const HOUR = 3_600_000;
    // Un palier d'équipement demande jusqu'à 30 matériaux par emplacement : 100 n'est pas un butin sans usage.
    expect(node.buildBotsTelemetry([bot], HOUR, false).signals).toEqual([]);
    // Zéro mort : normal sur 7 heures-bot (le bot de référence meurt 0,5 à 3 fois par heure), suspect à 8.
    expect(node.buildBotsTelemetry([bot, bot], 3.9 * HOUR, false).signals).toEqual([]);
    expect(node.buildBotsTelemetry([bot, bot], 4 * HOUR, false).signals.map((s) => s.code)).toEqual(['combat_zero_deaths']);
    expect(node.buildBotsTelemetry([{ ...bot, deaths: 1 }, bot], 4 * HOUR, false).signals).toEqual([]);
  });

  it('buildBalance : taux par heure-bot, médianes sur toutes les vies, identique Node / Cloudflare', () => {
    const HOUR = 3_600_000;
    const balance = (over: Partial<node.BotBalance>): node.BotBalance => ({ ...node.newBotBalance(), ...over });
    const a = balance({
      ms: { life: HOUR, total: 3 * HOUR, fight: HOUR, rest: 1.2 * HOUR },
      levelAt: [0, 0, 600_000, 1_800_000], gearAt: { weapon1: 900_000 },
      xp: { mob: 6000, quest: 3000 }, goldIn: { mob: 300, quest: 100, sale: 100 }, goldOut: { potion: 120, gear: 280, death: 50, rebirth: 30 },
      zoneMs: { lisiere: 2 * HOUR, plaine: HOUR }, deathsZone: { lisiere: 3 }, deathsBy: { sanglier: 3 }, killsBy: { sanglier: 500 },
      duels: { sanglier: { n: 400, ms: 1_800_000, lost: 80 } }, maxStack: 42, stuck: 1,
      lives: [{ ms: 2 * HOUR, levelAt: [0, 0, 300_000, 900_000], gearAt: { weapon1: 600_000 } }],
    });
    const b = balance({ ms: { life: HOUR, total: HOUR, fight: 0, rest: 0 }, levelAt: [0, 0, 900_000] });
    const worlds = [
      { bots: [{ kills: 500, deaths: 3, potions: 6, shopBuys: 9, balance: a }], zones: { lisiere: { hunters: 10, slots: 250, alive: 200, samples: 10 } } },
      { bots: [{ kills: 100, deaths: 1, potions: 2, shopBuys: 3, balance: b }], zones: { lisiere: { hunters: 30, slots: 250, alive: 160, samples: 10 } } },
    ];
    const r = node.buildBalance(worlds);
    expect(cf.buildBalance(worlds)).toEqual(r);
    expect(r).toMatchObject({
      bots: 2, hours: 4, lives: 1, killsPerHour: 150, deathsPerHour: 1, xpPerHour: 2250, questXpShare: 0.33, restShare: 0.3, fightShare: 0.25,
      potionsUsedPerHour: 2, potionsBoughtPerHour: 3, maxStack: 42, stuck: 1, level10H: null, capH: null, doneH: 2,
      gold: { mob: 75, quest: 25, sale: 25, potion: 30, gear: 70, death: 12.5, spentRatio: 0.9 },
      // Niveau 1 : 5, 10 et 15 min sur trois vies ; niveau 2 : 10 et 20 min sur deux.
      levels: { 1: { n: 3, minutes: 10 }, 2: { n: 2, minutes: 15 } },
      gear: { weapon1: 0.21 },
      mobs: { sanglier: { level: 2, elite: false, kills: 500, deaths: 3, duels: 400, ttkS: 4.5, hpLost: 0.2 } },
    });
    expect(r.zones.lisiere).toEqual({ hours: 2, deaths: 3, deathsPerHour: 1.5, hunters: 2, slots: 25, alive: 18, added: 2, aliveRatio: 0.72 });
    expect(r.zones.cretes).toMatchObject({ hours: 0, deaths: 0, deathsPerHour: 0, aliveRatio: 0 });
    expect(node.buildBalance([])).toMatchObject({ bots: 0, hours: 0, killsPerHour: 0, doneH: null, levels: {}, mobs: {} });
  });

  it('readBotBalance : une sauvegarde à la forme inattendue est refusée, jamais lue de travers', () => {
    const good = JSON.parse(JSON.stringify(node.newBotBalance()));
    // Une copie : le moteur modifie ses compteurs en place, jamais l'objet qu'on lui a confié.
    expect(node.readBotBalance(good)).toEqual(good);
    expect(node.readBotBalance(good)).not.toBe(good);
    for (const bad of [undefined, null, 3, [], {}, { ...good, ms: null }, { ...good, ms: { life: 0 } }, { ...good, lives: {} }, { ...good, goldOut: { potion: 0, gear: 0, death: 0 } }]) {
      expect(node.readBotBalance(bad)).toBeNull();
    }
  });
});
