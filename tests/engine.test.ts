import { describe, it, expect } from 'vitest';
import { GameEngine, type EngineHost, type PlayerProfile } from '../server/src/engine';
import type { MobView, ServerPlayer, ServerToClient } from '../server/src/protocol';
import { WORLD_RADIUS } from '../server/src/movement';
import { MAX_LEVEL, RESPAWN_MS, maxHpForLevel } from '../server/src/combat';
import { encodeBits, zoneIdAt } from '../server/src/zones';
import { POTION_COOLDOWN_MS, QUESTS, ZONES } from '../server/src/gameplay';
import { newBotBalance } from '../server/src/bots';
import type { Mob } from '../server/src/mobs';

// Moteur de jeu partagé (Node + Cloudflare) : testé sans socket, avec un hôte factice,
// une horloge factice et un hasard à graine. Toute la logique de jeu passe par ici.

type Msg<T extends ServerToClient['t']> = Extract<ServerToClient, { t: T }>;

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const KEY = 'cle-de-profil-de-test';
/** Début des mondes de test : 14 novembre 2023, 22 h 13 UTC. */
const T0 = 1_700_000_000_000;
/** Progression d'un joueur neuf ce jour-là : rien en poche, les trois contrats de la Lisière proposés. */
const FRESH = {
  gold: 0, items: {}, quests: [], unlocked: ['lisiere'], gear: { weapon: 0, armor: 0 },
  dailies: ['daily-chasse-lisiere', 'daily-recolte-lisiere', 'daily-pli-lisiere'], dailyResetAt: Date.UTC(2023, 10, 15),
};

function makeWorld(opts: { bots?: number; seed?: number; saved?: unknown; now?: number } = {}) {
  const inbox = new Map<string, ServerToClient[]>();
  const closed: Array<{ id: string; code: number; reason: string }> = [];
  const host: EngineHost = {
    send(id, data) {
      const list = inbox.get(id) ?? [];
      inbox.set(id, list);
      list.push(JSON.parse(data) as ServerToClient);
    },
    close(id, code, reason) { closed.push({ id, code, reason }); },
  };
  let now = opts.now ?? T0;
  let seq = 0;
  const placed = new Set<string>();
  const engine = new GameEngine(host, { server: 'node', bots: opts.bots ?? 0, bossEnabled: false, rng: seeded(opts.seed ?? 7), now }, opts.saved);
  const w = {
    engine, closed, inbox,
    now: () => now,
    /** Avance la simulation de `seconds` à 20 Hz. */
    run(seconds: number): void {
      for (let i = 0; i < Math.round(seconds * 20); i += 1) { now += 50; engine.step(now); }
    },
    join(name: string, key?: string, profile: unknown = null): string { return engine.join({ name, key }, profile, now); },
    say(id: string, msg: unknown): void { engine.message(id, typeof msg === 'string' ? msg : JSON.stringify(msg), now); },
    all<T extends ServerToClient['t']>(id: string, t: T): Array<Msg<T>> {
      return (inbox.get(id) ?? []).filter((m): m is Msg<T> => m.t === t);
    },
    last<T extends ServerToClient['t']>(id: string, t: T): Msg<T> {
      const m = w.all(id, t).at(-1);
      if (!m) throw new Error(`aucun message ${t} pour ${id}`);
      return m;
    },
    toasts(id: string): string[] { return w.all(id, 'toast').map((m) => m.text); },
    /**
     * Boîte blanche : installe un monstre de ce type en (x, z) (point d'attache compris, errance
     * figée) et rend son id. Hors de toute zone, pour une scène sans voisin imprévu.
     */
    place(type: string, x: number, z: number): string {
      const mobs = (engine as unknown as { mobs: Mob[] }).mobs;
      const i = mobs.findIndex((m) => m.type === type && !placed.has(m.id));
      mobs[i] = { ...mobs[i], x, z, homeX: x, homeZ: z, wanderX: x, wanderZ: z, wanderAt: Number.MAX_SAFE_INTEGER };
      placed.add(mobs[i].id);
      return mobs[i].id;
    },
    /** Dégâts infligés par `id` à ce monstre depuis le début. */
    dealt(id: string, mobId: string): number {
      return w.all(id, 'damage').flatMap((m) => m.events).filter((e) => e.attacker === id && e.target === mobId).reduce((n, e) => n + e.amount, 0);
    },
    /** Dernier état public du joueur (après au moins un tick). */
    me(id: string): ServerPlayer {
      const p = w.last(id, 'state').players.find((x) => x.id === id);
      if (!p) throw new Error(`${id} absent de state`);
      return p;
    },
    mobs(id: string): MobView[] {
      return w.all(id, 'state').findLast((m) => m.mobs)?.mobs ?? w.last(id, 'welcome').mobs ?? [];
    },
    /** Marche jusqu'à `reach` unités de (x, z) : entrées envoyées comme un client, 20 fois par seconde. */
    walk(id: string, x: number, z: number, reach = 0.3): void {
      w.run(0.05);
      for (let i = 0; i < 2400; i += 1) {
        const p = w.me(id);
        const d = Math.hypot(x - p.x, z - p.z);
        if (d <= reach) { w.say(id, { t: 'input', dx: 0, dz: 0, seq: ++seq }); w.run(0.05); return; }
        w.say(id, { t: 'input', dx: (x - p.x) / d, dz: (z - p.z) / d, seq: ++seq });
        w.run(0.05);
      }
      throw new Error(`destination (${x}, ${z}) jamais atteinte`);
    },
    /** Sanglier bien à l'écart de la zone sûre (le combat est interdit dans le village). */
    boar(id: string): MobView {
      const p = w.inbox.get(id)?.length && w.all(id, 'state').length ? w.me(id) : { x: 0, z: 0 };
      const boars = w.mobs(id).filter((m) => m.type === 'sanglier' && Math.hypot(m.x, m.z) > 23);
      boars.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
      return boars[0];
    },
    /** Rejoint puis tue un sanglier à l'attaque de base. */
    kill(id: string, mobId: string): void {
      for (let i = 0; i < 2400; i += 1) {
        const mob = w.mobs(id).find((m) => m.id === mobId);
        if (!mob) return; // les mobs morts ne sont plus diffusés
        const p = w.me(id);
        const d = Math.hypot(mob.x - p.x, mob.z - p.z);
        const near = d <= 2.4;
        w.say(id, { t: 'input', dx: near ? 0 : (mob.x - p.x) / d, dz: near ? 0 : (mob.z - p.z) / d, seq: ++seq });
        if (near) w.say(id, { t: 'attack', ability: 'basic' });
        w.run(0.05);
      }
      throw new Error(`mob ${mobId} jamais vaincu`);
    },
  };
  return w;
}

function profile(over: Partial<PlayerProfile> = {}): PlayerProfile {
  return { v: 1, name: 'Ana', level: 1, xp: 0, hp: 100, gold: 0, items: {}, quests: [], explored: '', x: 0, z: 0, at: 0, ...over };
}

describe('moteur : connexion', () => {
  it('parseHello : nom brut, jeton validé, tout le reste refusé', () => {
    expect(GameEngine.parseHello('{"t":"hello","name":"Ana","token":"abcDEF0123456789_-","v":2}')).toEqual({ name: 'Ana', token: 'abcDEF0123456789_-', v: 2 });
    // Client hérité : pas de jeton, donc pas de persistance.
    expect(GameEngine.parseHello('{"t":"hello","name":"Ana"}')).toEqual({ name: 'Ana', token: undefined, v: undefined });
    for (const bad of ['trop-court', 'a'.repeat(65), 'espace interdit 0123456789', 42, null, { a: 1 }]) {
      expect(GameEngine.parseHello(JSON.stringify({ t: 'hello', name: 'Ana', token: bad }))?.token, String(bad)).toBeUndefined();
    }
    expect(GameEngine.parseHello('{"t":"input","dx":1,"dz":0,"seq":1}')).toBeNull();
    expect(GameEngine.parseHello('pas du json')).toBeNull();
    expect(GameEngine.parseHello('[]')).toBeNull();
    expect(GameEngine.parseHello(JSON.stringify({ t: 'hello', name: 'x'.repeat(5000) }))).toBeNull();
  });

  it('hello → welcome pour le joueur, join pour les autres, nom assaini, clé jamais diffusée', () => {
    const w = makeWorld({ bots: 2 });
    const a = w.join('Ana');
    const b = w.join('  Bob\u0000 le très très très long nom  ', KEY);
    const welcome = w.last(b, 'welcome');
    expect(welcome.id).toBe(b);
    expect(welcome.worldRadius).toBe(WORLD_RADIUS);
    expect(welcome.boss).toBeNull();
    expect(welcome.players.map((p) => p.id)).toEqual(['b1', 'b2', a, b]);
    const self = welcome.players.find((p) => p.id === b)!;
    expect(self).toMatchObject({ name: 'Bob le très très très lo', x: 0, z: 0, hp: 100, maxHp: 100, level: 1, xp: 0, dead: false });
    expect(welcome.me).toEqual(FRESH);
    expect(welcome.catalog?.quests.length).toBeGreaterThan(3);
    expect(welcome.mobs?.length).toBeGreaterThan(50);
    expect(w.all(a, 'join').map((m) => m.player.id)).toEqual([b]);
    expect(w.all(b, 'join')).toEqual([]);
    expect(JSON.stringify([...w.inbox.values()])).not.toContain(KEY);
    // Un second hello sur une socket en jeu ne renomme pas le joueur.
    w.say(a, { t: 'hello', name: 'Autre' });
    w.run(0.05);
    expect(w.me(a).name).toBe('Ana');
  });

  it('départ : leave diffusé, profil rendu seulement pour un joueur à jeton', () => {
    const w = makeWorld();
    const a = w.join('Ana');
    const b = w.join('Bob', KEY);
    expect(w.engine.leave(a, w.now())).toBeNull(); // client hérité : rien à sauvegarder
    expect(w.all(b, 'leave').map((m) => m.id)).toEqual([a]);
    expect(w.engine.leave(b, w.now())).toMatchObject({ key: KEY, profile: { v: 1, name: 'Bob', level: 1 } });
    expect(w.engine.leave(b, w.now())).toBeNull();
    expect(w.engine.leave('b1', w.now())).toBeNull();
  });
});

describe('moteur : mouvement autoritaire', () => {
  it('vitesse serveur, entrée bornée, ackSeq, bornes du monde', () => {
    const w = makeWorld();
    const a = w.join('Ana');
    w.say(a, { t: 'input', dx: 50, dz: 0, seq: 3 }); // magnitude > 1 : plafonnée
    w.run(1);
    expect(w.me(a).x).toBeCloseTo(6, 1);
    expect(w.me(a).ackSeq).toBe(3);
    w.say(a, { t: 'input', dx: Number.NaN, dz: 'x', seq: 2 }); // non finis : arrêt ; seq ancien ignoré
    w.run(1);
    expect(w.me(a).x).toBeCloseTo(6, 1);
    expect(w.me(a).ackSeq).toBe(3);
    w.say(a, { t: 'input', dx: 1, dz: 0, seq: 4 });
    w.run(30);
    expect(w.me(a).x).toBe(WORLD_RADIUS);
    expect(w.me(a).z).toBe(0);
  });

  it('zone verrouillée infranchissable tant que la précédente n’est pas explorée', () => {
    const w = makeWorld();
    const locked = w.join('Ana');
    const explorer = w.join('Bob', KEY, profile({ explored: encodeBits(new Uint8Array(400).fill(255)) }));
    expect(w.last(locked, 'welcome').me?.unlocked).toEqual(['lisiere']);
    // Plein est (−X), droit sur les Landes de Brume (verrouillées tant que le bois n'est pas exploré).
    for (const id of [locked, explorer]) w.say(id, { t: 'input', dx: -1, dz: 0, seq: 1 });
    w.run(12);
    const entered = (id: string): boolean => w.all(id, 'state')
      .some((s) => s.players.some((p) => p.id === id && zoneIdAt(ZONES, p.x, p.z) === 'landes'));
    expect(entered(explorer)).toBe(true);
    expect(entered(locked)).toBe(false);
  });
});

describe('moteur : combat, quêtes, boutique', () => {
  it('attaque → dégâts → mort du mob → XP, butin, progression de quête', () => {
    const w = makeWorld();
    const a = w.join('Ana');
    w.walk(a, 6, 4.5, 2); // Rowan le chasseur
    w.say(a, { t: 'quest', action: 'accept', id: 'q-sangliers', npc: 'npc-chasseur' });
    expect(w.last(a, 'progress').progress.quests).toMatchObject([{ id: 'q-sangliers', progress: [0] }]);

    // Dans le village : pas de combat.
    w.say(a, { t: 'attack', ability: 'basic' });
    expect(w.toasts(a).at(-1)).toContain('Pas de combat dans le village');

    const boar = w.boar(a);
    w.walk(a, boar.x, boar.z, 6);
    w.kill(a, boar.id);
    const hits = w.all(a, 'damage').flatMap((m) => m.events).filter((e) => e.attacker === a && e.target === boar.id);
    expect(hits.length).toBeGreaterThanOrEqual(8); // 120 PV, 10 par coup (16 en critique)
    expect(hits.reduce((sum, e) => sum + e.amount, 0)).toBe(120);
    expect(w.me(a)).toMatchObject({ xp: 20, level: 1 });
    expect(w.toasts(a).some((t) => t.includes('Sanglier des bois vaincu · +20 XP'))).toBe(true);
    const progress = w.last(a, 'progress').progress;
    expect(progress.gold).toBeGreaterThanOrEqual(1);
    expect(progress.quests).toMatchObject([{ id: 'q-sangliers', progress: [1] }]);
    // Le sanglier a riposté : dégâts décidés serveur, diffusés avec la cible.
    expect(w.all(a, 'damage').flatMap((m) => m.events).some((e) => e.target === a && e.ability === 'mob' && e.amount === 7)).toBe(true);
  });

  it('quête de livraison : acceptée près du donneur, rendue contre or et XP ; action inconnue ignorée', () => {
    const w = makeWorld();
    const a = w.join('Ana');
    w.say(a, { t: 'quest', action: 'accept', id: 'q-bienvenue', npc: 'npc-maire' });
    expect(w.toasts(a).at(-1)).toBe('Approche-toi du donneur de quête.'); // maire à 4,5 u, portée 4
    w.walk(a, 0, -4.5, 2);
    w.say(a, { t: 'quest', action: 'accept', id: 'q-bienvenue', npc: 'npc-maire' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'lettre-du-maire': 1 });
    w.say(a, { t: 'quest', action: 'jeter', id: 'q-bienvenue' });
    w.say(a, { t: 'quest', action: 'accept', id: 'q-inconnue' });
    expect(w.toasts(a).at(-1)).toBe('Quête inconnue.');
    w.walk(a, -5.5, 4, 2); // Mira la marchande
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-bienvenue', npc: 'npc-marchande' });
    const progress = w.last(a, 'progress').progress;
    expect(progress).toMatchObject({ gold: 8, items: {} });
    expect(progress.quests[0].completedAt).toBe(w.now());
    w.run(0.05);
    expect(w.me(a).xp).toBe(40);
    w.say(a, { t: 'quest', action: 'abandon', id: 'q-bienvenue' });
    expect(w.toasts(a).at(-1)).toBe('Quête non active.');
  });

  it('quêtes : la proximité se vérifie sur le donneur et le receveur, pas sur le `npc` envoyé', () => {
    const w = makeWorld();
    const a = w.join('Ana'); // au centre du village, à 4,5 u du maire : trop loin
    for (const npc of [undefined, '', 'npc-inconnu', 'npc-chasseur', 42]) {
      w.say(a, { t: 'quest', action: 'accept', id: 'q-bienvenue', npc });
      expect(w.toasts(a).at(-1), String(npc)).toBe('Approche-toi du donneur de quête.');
    }
    // À côté de Rowan (un autre PNJ), le nommer ne donne pas la quête du maire.
    w.walk(a, 6, 4.5, 2);
    w.say(a, { t: 'quest', action: 'accept', id: 'q-bienvenue', npc: 'npc-chasseur' });
    expect(w.toasts(a).at(-1)).toBe('Approche-toi du donneur de quête.');
    expect(w.all(a, 'progress')).toEqual([]);
    // Rendu : il faut être près du receveur (Mira), quel que soit le PNJ annoncé.
    w.walk(a, 0, -4.5, 2);
    w.say(a, { t: 'quest', action: 'accept', id: 'q-bienvenue' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'lettre-du-maire': 1 });
    for (const npc of [undefined, '', 'npc-maire', 'npc-marchande']) {
      w.say(a, { t: 'quest', action: 'turnin', id: 'q-bienvenue', npc });
      expect(w.toasts(a).at(-1), String(npc)).toBe('Va voir la personne indiquée pour rendre la quête.');
    }
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 0, items: { 'lettre-du-maire': 1 } });
    w.walk(a, -5.5, 4, 2);
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-bienvenue', npc: 'npc-maire' }); // `npc` faux mais sans effet
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 8, items: {} });
  });

  it('boutique : le PNJ nommé doit tenir boutique ET être à portée', () => {
    const w = makeWorld();
    // À côté du maire (qui ne vend rien), loin de Mira.
    const a = w.join('Ana', KEY, profile({ gold: 100, x: 0, z: -4.5, items: { 'croc-de-loup': 3 } }));
    for (const npc of [undefined, '', 'npc-maire', 'npc-marchande', 'npc-forgeron', '__proto__', {}]) {
      w.say(a, { t: 'shop', item: 'potion-soin', npc });
      w.say(a, { t: 'shop', action: 'sell', item: 'croc-de-loup', npc });
      expect(w.toasts(a).slice(-2), String(npc)).toEqual(['Approche-toi de la marchande.', 'Approche-toi de la marchande.']);
    }
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'weapon', npc: 'npc-maire' });
    expect(w.toasts(a).at(-1)).toBe('Approche-toi de la forgeronne.');
    expect(w.all(a, 'progress')).toEqual([]);
  });

  it('revente : or crédité au prix de rachat, quantité bornée au sac, objets de quête invendables', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ gold: 5, x: -5.5, z: 4, items: { 'croc-de-loup': 7, 'essence-de-brume': 2, 'lettre-du-maire': 1, 'potion-soin': 1 } }));
    w.say(a, { t: 'shop', action: 'sell', item: 'croc-de-loup', count: 3, npc: 'npc-marchande' });
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 8, items: { 'croc-de-loup': 4 } });
    expect(w.toasts(a).at(-1)).toBe('Vendu : Croc de loup ×3 · +3 or.');
    w.say(a, { t: 'shop', action: 'sell', item: 'essence-de-brume', npc: 'npc-marchande' }); // sans quantité : un seul
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 10, items: { 'essence-de-brume': 1 } });
    w.say(a, { t: 'shop', action: 'sell', item: 'croc-de-loup', count: 1e9, npc: 'npc-marchande' }); // borné à ce qu'il possède
    expect(w.last(a, 'progress').progress.gold).toBe(14);
    expect(w.last(a, 'progress').progress.items['croc-de-loup']).toBeUndefined();
    // Suites hostiles : rien ne se crée, rien ne se perd.
    const before = w.last(a, 'progress').progress;
    const hostile = [
      { item: 'croc-de-loup', count: 1 }, { item: 'essence-de-brume', count: -5 }, { item: 'essence-de-brume', count: 0 },
      { item: 'essence-de-brume', count: 0.5 }, { item: 'essence-de-brume', count: Number.NaN }, { item: 'essence-de-brume', count: '3' },
      { item: 'essence-de-brume', count: null }, { item: 'lettre-du-maire', count: 1 }, { item: 'objet-inconnu', count: 1 },
      { item: '__proto__', count: 1 }, { item: { id: 'x' }, count: 1 }, { count: 1 },
    ];
    for (const h of hostile) w.say(a, { t: 'shop', action: 'sell', npc: 'npc-marchande', ...h });
    w.say(a, { t: 'shop', action: 'offrir', item: 'potion-soin', npc: 'npc-marchande' }); // action inconnue : ignorée
    expect(w.last(a, 'progress').progress).toEqual(before);
    expect(before).toMatchObject({ gold: 14, items: { 'essence-de-brume': 1, 'lettre-du-maire': 1, 'potion-soin': 1 } });
    // Acheter puis revendre perd de l'or : pas de boucle à or.
    w.say(a, { t: 'shop', item: 'potion-soin', npc: 'npc-marchande' });
    w.say(a, { t: 'shop', action: 'sell', item: 'potion-soin', count: 2, npc: 'npc-marchande' });
    expect(w.last(a, 'progress').progress.gold).toBe(14 - 12 + 2 * 4);
  });

  it('équipement : amélioré dans l’ordre chez la forgeronne, contre or et matériaux', () => {
    const w = makeWorld();
    const boar = w.place('sanglier', 0, 40);
    const a = w.join('Ana', KEY, profile({ level: 2, hp: 120, gold: 100, x: -5, z: -6, items: { 'defense-sanglier': 13, 'croc-de-loup': 40 } }));
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'weapon' });
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 60, items: { 'defense-sanglier': 7 }, gear: { weapon: 1, armor: 0 } });
    expect(w.toasts(a).at(-1)).toBe('Équipement amélioré : Épieu à défenses.');
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'armor', npc: 'npc-maire' }); // `npc` ignoré : c'est la forgeronne qui compte
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 20, items: { 'defense-sanglier': 1 }, gear: { weapon: 1, armor: 1 } });
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ hp: 140, maxHp: 140 }); // 120 au niveau 2, +20 d'armure, tout de suite
    // Refus : rien n'est débité.
    const before = w.last(a, 'progress').progress;
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'weapon' });
    expect(w.toasts(a).at(-1)).toBe('Niveau 5 requis.'); // palier 2 : pas de saut de palier, pas d'avance sur le niveau
    for (const slot of [undefined, 'casque', '__proto__', 7, { slot: 'weapon' }]) {
      w.say(a, { t: 'shop', action: 'upgrade', slot });
      expect(w.toasts(a).at(-1), String(slot)).toBe('Équipement inconnu.');
    }
    expect(w.last(a, 'progress').progress).toEqual(before);
    // Le profil garde l'équipement ; l'arme ajoute 10 % aux dégâts (niveau 2 : 10,4 → 11 ; critique 18).
    const left = w.engine.leave(a, w.now())!;
    expect(left.profile.gear).toEqual({ weapon: 1, armor: 1 });
    const b = w.join('Ana', KEY, JSON.parse(JSON.stringify({ ...left.profile, x: 0, z: 38 })));
    expect(w.last(b, 'welcome').players.find((p) => p.id === b)).toMatchObject({ hp: 140, maxHp: 140 });
    w.say(b, { t: 'attack', ability: 'basic', target: boar });
    expect([11, 18]).toContain(w.dealt(b, boar));
  });

  it('équipement : refus sans or ou sans matériaux, plafond au dernier palier', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ level: 16, gold: 30, x: -5, z: -6, items: { 'defense-sanglier': 5 }, gear: { weapon: 5, armor: 0 } }));
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'weapon' });
    expect(w.toasts(a).at(-1)).toBe('Équipement au maximum.');
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'armor' });
    expect(w.toasts(a).at(-1)).toBe('Il te faut 40 or.');
    const b = w.join('Bob', `${KEY}-2`, profile({ level: 16, gold: 500, x: -5, z: -6, items: { 'defense-sanglier': 5 } }));
    w.say(b, { t: 'shop', action: 'upgrade', slot: 'armor' });
    expect(w.toasts(b).at(-1)).toBe('Il te faut 6 × Défense de sanglier.');
    expect(w.all(a, 'progress').concat(w.all(b, 'progress'))).toEqual([]);
  });

  it('frais de réapparition : 10 % de l’or porté, plafonnés à 10 × niveau, jamais d’XP ni d’objet perdu', () => {
    const w = makeWorld();
    const cases = [
      { gold: 9, level: 1, fee: 0 }, { gold: 55, level: 1, fee: 5 }, { gold: 5000, level: 3, fee: 30 },
    ];
    cases.forEach((c, i) => {
      const boar = w.place('sanglier', i * 10, 40);
      const id = w.join(`J${i}`, `${KEY}-${i}`, profile({ level: c.level, xp: 77, hp: 5, gold: c.gold, x: i * 10, z: 38.5, items: { 'croc-de-loup': 4 } }));
      w.say(id, { t: 'attack', ability: 'basic', target: boar });
      w.run(0.05);
      expect(w.me(id), JSON.stringify(c)).toMatchObject({ dead: true, level: c.level, xp: 77 });
      if (c.fee > 0) {
        expect(w.last(id, 'progress').progress).toMatchObject({ gold: c.gold - c.fee, items: { 'croc-de-loup': 4 } });
        expect(w.toasts(id).at(-1)).toBe(`Tu es tombé. Frais de réapparition : ${c.fee} or.`);
      } else {
        expect(w.all(id, 'progress')).toEqual([]);
      }
    });
    // Mort : ni achat, ni vente, ni amélioration.
    const dead = w.join('Mort', `${KEY}-mort`, profile({ hp: 0, gold: 500, x: -5.5, z: 4, items: { 'croc-de-loup': 4 } }));
    w.say(dead, { t: 'shop', item: 'potion-soin', npc: 'npc-marchande' });
    w.say(dead, { t: 'shop', action: 'sell', item: 'croc-de-loup', npc: 'npc-marchande' });
    expect(w.all(dead, 'progress')).toEqual([]);
  });

  it('contrats du jour : pris chez Edda, un par genre et par jour, hors du catalogue des quêtes', () => {
    const w = makeWorld();
    // Niveau 4, Lisière et Bois ouverts : deux zones dans la tranche, un seul contrat proposé par genre.
    const a = w.join('Ana', KEY, profile({ level: 4, hp: 160, gold: 0, items: { 'croc-de-loup': 5, 'defense-sanglier': 5 }, explored: encodeBits(new Uint8Array(400).fill(255)) }));
    const welcome = w.last(a, 'welcome');
    expect(welcome.catalog?.quests.some((q) => q.id.startsWith('daily-'))).toBe(false);
    expect(welcome.catalog?.dailies?.length).toBe(18);
    const offered = welcome.me!.dailies!;
    expect(offered.length).toBe(3);
    expect(welcome.me!.dailyResetAt).toBe(Date.UTC(2023, 10, 15));
    const dailies = welcome.catalog!.dailies!;
    const kindOf = (id: string): string => dailies.find((q) => q.id === id)!.objectives[0].kind;
    expect(offered.map(kindOf)).toEqual(['kill', 'collect', 'deliver']);
    const collect = offered[1];
    const otherCollect = dailies.find((q) => kindOf(q.id) === 'collect' && q.id !== collect && ['lisiere', 'bois-sombres'].includes(q.zone!))!.id;
    // Loin d'Edda : refusé, quel que soit le PNJ annoncé.
    w.say(a, { t: 'quest', action: 'accept', id: collect, npc: 'npc-crieuse' });
    expect(w.toasts(a).at(-1)).toBe('Approche-toi du donneur de quête.');
    w.walk(a, 5.5, -6, 2);
    // Hors de l'offre du jour (autre zone de la tranche, autre tranche, id inventé) : refusé.
    for (const id of [otherCollect, 'daily-chasse-cretes', 'daily-chasse-inconnue']) {
      w.say(a, { t: 'quest', action: 'accept', id });
      expect(w.toasts(a).at(-1), id).toBe(id === 'daily-chasse-inconnue' ? 'Quête inconnue.' : 'Ce contrat n’est pas proposé aujourd’hui.');
    }
    expect(w.all(a, 'progress')).toEqual([]);
    // Pris, rendu sur place (les butins sont déjà dans le sac) : récompense une seule fois.
    w.say(a, { t: 'quest', action: 'accept', id: collect });
    expect(w.last(a, 'progress').progress.dailies).toEqual([offered[0], offered[2]]);
    w.say(a, { t: 'quest', action: 'turnin', id: collect });
    const reward = dailies.find((q) => q.id === collect)!.rewards;
    const paid = w.last(a, 'progress').progress;
    expect(paid.gold).toBe(reward.gold);
    expect(Object.values(paid.items)).toEqual([5]); // les cinq butins du contrat sont partis, pas les autres
    expect(paid.dailies).toEqual([offered[0], offered[2]]); // ce genre est pris pour aujourd'hui
    // Suites hostiles : rendre deux fois, reprendre, abandonner puis reprendre, prendre l'autre zone.
    w.say(a, { t: 'quest', action: 'turnin', id: collect });
    expect(w.toasts(a).at(-1)).toBe('Quête non active.');
    w.say(a, { t: 'quest', action: 'accept', id: collect });
    expect(w.toasts(a).at(-1)).toBe('Quête déjà terminée.');
    w.say(a, { t: 'quest', action: 'abandon', id: collect });
    expect(w.toasts(a).at(-1)).toBe('Quête non active.');
    w.say(a, { t: 'quest', action: 'accept', id: otherCollect });
    expect(w.toasts(a).at(-1)).toBe('Ce contrat n’est pas proposé aujourd’hui.');
    expect(w.last(a, 'progress').progress).toEqual(paid);
    // Le pli : un seul exemplaire, repris à l'abandon ; abandonner puis reprendre ne crée rien.
    const pli = offered[2];
    for (let i = 0; i < 3; i += 1) {
      w.say(a, { t: 'quest', action: 'accept', id: pli });
      expect(w.last(a, 'progress').progress.items['pli-scelle']).toBe(1);
      w.say(a, { t: 'quest', action: 'abandon', id: pli });
      expect(w.last(a, 'progress').progress.items['pli-scelle']).toBeUndefined();
    }
    w.say(a, { t: 'shop', action: 'sell', item: 'pli-scelle', npc: 'npc-marchande' });
    expect(w.last(a, 'progress').progress.gold).toBe(reward.gold);
  });

  it('contrats du jour : à minuit UTC, ceux de la veille disparaissent avec le pli non remis ; l’offre revient', () => {
    const w = makeWorld({ now: Date.UTC(2027, 0, 4, 23, 59, 50) });
    const a = w.join('Ana', KEY, profile({ level: 2, hp: 120, x: 5.5, z: -6, items: { 'defense-sanglier': 5 } }));
    expect(w.last(a, 'welcome').me).toMatchObject({ dailies: FRESH.dailies, dailyResetAt: Date.UTC(2027, 0, 5) });
    for (const id of FRESH.dailies) w.say(a, { t: 'quest', action: 'accept', id });
    w.say(a, { t: 'quest', action: 'turnin', id: 'daily-recolte-lisiere' });
    w.walk(a, 0, -4.5, 2);
    w.say(a, { t: 'quest', action: 'accept', id: 'q-bienvenue' });
    const eve = w.last(a, 'progress').progress;
    expect(eve.quests.map((q) => q.id)).toEqual(['daily-chasse-lisiere', 'daily-recolte-lisiere', 'daily-pli-lisiere', 'q-bienvenue']);
    expect(eve).toMatchObject({ gold: 22, items: { 'pli-scelle': 1, 'lettre-du-maire': 1 }, dailies: [] });
    w.run(12); // minuit passe
    const morning = w.last(a, 'progress').progress;
    expect(morning.quests.map((q) => q.id)).toEqual(['q-bienvenue']);
    expect(morning).toMatchObject({ gold: 22, items: { 'lettre-du-maire': 1 }, dailies: FRESH.dailies, dailyResetAt: Date.UTC(2027, 0, 6) });
    expect(morning.items['pli-scelle']).toBeUndefined();
    // Le contrat de la veille ne se rend plus ; celui du jour se reprend.
    w.walk(a, 5.5, -6, 2);
    w.say(a, { t: 'quest', action: 'turnin', id: 'daily-chasse-lisiere' });
    expect(w.toasts(a).at(-1)).toBe('Quête non active.');
    w.say(a, { t: 'quest', action: 'accept', id: 'daily-recolte-lisiere' });
    expect(w.last(a, 'progress').progress.quests.map((q) => q.id)).toEqual(['q-bienvenue', 'daily-recolte-lisiere']);
    // Reconnexion un autre jour : le profil sauvegardé est purgé au chargement.
    w.say(a, { t: 'quest', action: 'accept', id: 'daily-pli-lisiere' });
    const left = w.engine.leave(a, w.now())!;
    expect(left.profile.items['pli-scelle']).toBe(1);
    const later = makeWorld({ now: Date.UTC(2027, 0, 9, 12) });
    const b = later.join('Ana', KEY, JSON.parse(JSON.stringify(left.profile)));
    const back = later.last(b, 'welcome').me!;
    expect(back.quests.map((q) => q.id)).toEqual(['q-bienvenue']);
    expect(back.items).toEqual({ 'lettre-du-maire': 1 });
    expect(back.dailies).toEqual(FRESH.dailies);
  });

  it('achat en boutique : or débité, objet reçu, refus loin de la marchande ou sans or', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ gold: 20, x: -5.5, z: 4 }));
    w.say(a, { t: 'shop', action: 'buy', item: 'potion-soin', npc: 'npc-marchande' });
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 8, items: { 'potion-soin': 1 } });
    w.say(a, { t: 'shop', action: 'buy', item: 'potion-soin', npc: 'npc-marchande' });
    expect(w.toasts(a).at(-1)).toBe('Il te faut 12 or.');
    const b = w.join('Bob', undefined, null);
    w.say(b, { t: 'shop', action: 'buy', item: 'potion-soin', npc: 'npc-marchande' });
    expect(w.toasts(b).at(-1)).toBe('Approche-toi de la marchande.');
    expect(w.all(b, 'progress')).toEqual([]);
  });

  it('potion : rend 40 PV et consomme l’objet', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ hp: 50, items: { 'potion-soin': 1 } }));
    w.say(a, { t: 'use', item: 'potion-soin' });
    expect(w.last(a, 'progress').progress).toMatchObject({ items: {}, potionReadyAt: w.now() + POTION_COOLDOWN_MS });
    w.run(0.05);
    expect(w.me(a).hp).toBe(90);
    w.say(a, { t: 'use', item: 'potion-soin' });
    expect(w.toasts(a).at(-1)).toBe('Aucune potion de soin.');
    w.say(a, { t: 'use', item: 'lettre-du-maire' });
    expect(w.toasts(a).at(-1)).toBe('Objet inutilisable.');
  });

  it('potions : délai commun de 15 s, deux tailles, gardé à la reconnexion', () => {
    const w = makeWorld();
    const boar = w.place('sanglier', 0, 40);
    // Un sanglier aux trousses : pas de régénération, les PV restent loin du maximum (400 au niveau 16).
    const a = w.join('Ana', KEY, profile({ level: 16, hp: 100, x: 0, z: 38, items: { 'potion-soin': 2, 'potion-majeure': 2 } }));
    w.say(a, { t: 'attack', ability: 'basic', target: boar });
    w.say(a, { t: 'use' }); // ancien client : sans `item`, c'est la potion de soin
    expect(w.toasts(a).at(-1)).toBe('Potion bue : +40 PV.');
    w.say(a, { t: 'use', item: 'potion-majeure' });
    expect(w.toasts(a).at(-1)).toBe('Potion prête dans 15 s.');
    w.run(10);
    w.say(a, { t: 'use', item: 'potion-soin' });
    expect(w.toasts(a).at(-1)).toBe('Potion prête dans 5 s.');
    expect(w.last(a, 'progress').progress.items).toEqual({ 'potion-soin': 1, 'potion-majeure': 2 });
    // Reconnexion avec le même jeton : le délai continue (pas de potion gratuite par reconnexion).
    const b = w.join('Ana', KEY, null);
    w.say(b, { t: 'use', item: 'potion-majeure' });
    expect(w.toasts(b).at(-1)).toBe('Potion prête dans 5 s.');
    w.run(5);
    w.say(b, { t: 'use', item: 'potion-majeure' });
    expect(w.toasts(b).at(-1)).toBe('Potion bue : +120 PV.');
    expect(w.last(b, 'progress').progress.items).toEqual({ 'potion-soin': 1, 'potion-majeure': 1 });
    // Un profil au délai corrompu (très loin dans le futur) est borné à un délai normal.
    const c = w.join('Zoé', `${KEY}-2`, profile({ hp: 10, items: { 'potion-soin': 1 }, potionReadyAt: 9e15 }));
    w.say(c, { t: 'use' });
    expect(w.toasts(c).at(-1)).toBe('Potion prête dans 15 s.');
  });

  it('ciblage : la cible demandée, sinon le monstre déjà en combat avec moi, sinon le plus proche', () => {
    const w = makeWorld();
    const far = w.place('sanglier', 0, 40.4);
    const near = w.place('sanglier', 0.6, 38.2);
    const a = w.join('Ana', KEY, profile({ x: 0, z: 38 }));
    w.say(a, { t: 'attack', ability: 'basic', target: far });
    expect(w.dealt(a, far)).toBeGreaterThan(0);
    expect(w.dealt(a, near)).toBe(0);
    // Sans cible (ancien client) : le sanglier déjà en combat, pas le voisin paisible plus proche.
    w.run(0.5);
    w.say(a, { t: 'attack', ability: 'basic' });
    expect(w.dealt(a, near)).toBe(0);
    // Cible inconnue, morte ou hors de portée : même règle.
    w.run(0.5);
    const before = w.dealt(a, far);
    w.say(a, { t: 'attack', ability: 'basic', target: 'm-inconnu' });
    expect(w.dealt(a, far)).toBeGreaterThan(before);
    expect(w.mobs(a).find((m) => m.id === near)).toMatchObject({ state: 'idle', hp: 120 });
  });

  it('compétence : frappe la cible et les monstres déjà en combat autour d’elle, jamais la harde au repos', () => {
    const w = makeWorld();
    const first = w.place('sanglier', 0, 40);
    const second = w.place('sanglier', 1.5, 40.5);
    const a = w.join('Ana', KEY, profile({ x: 0, z: 38 }));
    w.say(a, { t: 'attack', ability: 'skill', target: first });
    expect(w.dealt(a, first)).toBeGreaterThan(0);
    expect(w.dealt(a, second)).toBe(0); // au repos à 1,6 u de la cible : épargné
    w.say(a, { t: 'attack', ability: 'basic', target: second });
    const [d1, d2] = [w.dealt(a, first), w.dealt(a, second)];
    w.run(4.05); // rechargement de la compétence
    w.say(a, { t: 'attack', ability: 'skill', target: first });
    expect(w.dealt(a, first)).toBeGreaterThan(d1);
    expect(w.dealt(a, second)).toBeGreaterThan(d2); // en combat : pris dans la zone
    // Hors de portée de la compétence (4,5 + rayon du monstre), elle ne part pas sur un voisin lointain.
    const b = w.join('Bob', undefined, profile({ x: 0, z: 33 }));
    w.say(b, { t: 'attack', ability: 'skill' });
    expect(w.all(b, 'damage').flatMap((m) => m.events).filter((e) => e.attacker === b)).toEqual([]);
  });

  it('combat à plusieurs : XP à la part des dégâts (+20 % à deux), or partagé sans en créer, quête créditée à chacun', () => {
    const w = makeWorld();
    const boar = w.place('sanglier', 0, 40);
    const hunt = { quests: [{ id: 'q-sangliers', progress: [0], acceptedAt: 1 }] };
    const a = w.join('Ana', KEY, profile({ ...hunt, x: 0, z: 38.5 }));
    const b = w.join('Bob', `${KEY}-b`, profile({ ...hunt, x: 1, z: 38.5 }));
    // Bob frappe trois fois, Ana finit le sanglier (120 PV).
    for (let i = 0; i < 3; i += 1) { w.say(b, { t: 'attack', ability: 'basic', target: boar }); w.run(0.5); }
    for (let i = 0; i < 20 && w.mobs(a).some((m) => m.id === boar); i += 1) { w.say(a, { t: 'attack', ability: 'basic', target: boar }); w.run(0.5); }
    const dealt = { a: w.dealt(a, boar), b: w.dealt(b, boar) };
    expect(dealt.a + dealt.b).toBe(120);
    expect(dealt.b).toBeGreaterThanOrEqual(30);
    const xp = (id: string): number => w.me(id).xp!;
    expect(xp(a)).toBe(Math.round(20 * (dealt.a / 120) * 1.2));
    expect(xp(b)).toBe(Math.round(20 * (dealt.b / 120) * 1.2));
    const pa = w.last(a, 'progress').progress;
    const pb = w.last(b, 'progress').progress;
    expect(pa.gold + pb.gold).toBeGreaterThanOrEqual(1);
    expect(pa.gold + pb.gold).toBeLessThanOrEqual(3); // un seul butin d'or (1 à 3), jamais doublé
    expect((pa.items['defense-sanglier'] ?? 0) + (pb.items['defense-sanglier'] ?? 0)).toBeLessThanOrEqual(1);
    expect([pa.quests[0].progress, pb.quests[0].progress]).toEqual([[1], [1]]);
  });

  it('combat à plusieurs : un coup isolé (moins de 10 % des dégâts) ne rapporte ni XP, ni or, ni crédit de quête', () => {
    const w = makeWorld();
    const bear = w.place('ours-brun', 0, 40); // 260 PV : un coup de niveau 1 en retire au plus 16
    const quests = [{ id: 'q-ours', progress: [0], acceptedAt: 1 }];
    const tagger = w.join('Tag', KEY, profile({ quests, x: 1, z: 38.5 }));
    const hunter = w.join('Ana', `${KEY}-a`, profile({ level: 8, hp: 240, quests, x: 0, z: 38.5 }));
    w.say(tagger, { t: 'attack', ability: 'basic', target: bear });
    w.walk(tagger, 1, 30, 0.5); // puis s'écarte : l'ours reste sur le dernier attaquant
    for (let i = 0; i < 60 && w.mobs(hunter).some((m) => m.id === bear); i += 1) { w.say(hunter, { t: 'attack', ability: 'basic', target: bear }); w.run(0.5); }
    expect(w.dealt(tagger, bear)).toBeGreaterThan(0);
    expect(w.dealt(tagger, bear) / 260).toBeLessThan(0.1);
    expect(w.me(tagger)).toMatchObject({ level: 1, xp: 0 });
    expect(w.all(tagger, 'progress')).toEqual([]);
    expect(w.toasts(tagger)).toEqual([]);
    // Le chasseur reçoit tout, sans bonus de groupe (le passager ne compte pas).
    expect(w.toasts(hunter).some((t) => t.startsWith('Ours brun vaincu · +58 XP'))).toBe(true);
    expect(w.last(hunter, 'progress').progress.quests[0].progress).toEqual([1]);
  });

  it('densité : la harde d’une zone suit le nombre de joueurs présents, puis revient à sa base', () => {
    const w = makeWorld();
    const watcher = w.join('Vigie'); // au centre du village, à plus de 15 u de tout monstre
    const boars = (): number => w.mobs(watcher).filter((m) => m.type === 'sanglier').length;
    expect(boars()).toBe(18);
    const crowd = Array.from({ length: 12 }, (_, i) => w.join(`J${i}`, `${KEY}-${i}`, profile({ x: 24, z: 0 })));
    w.run(0.1);
    expect(boars()).toBe(24); // 12 chasseurs × 2,5 = 30, plafonné à 608 u² / 25 = 24
    w.run(20);
    expect(boars()).toBe(24);
    expect(new Set(w.mobs(watcher).map((m) => m.id)).size).toBe(w.mobs(watcher).length);
    for (const id of crowd) w.engine.leave(id, w.now());
    w.run(10);
    expect(boars()).toBe(20); // quatre de moins par passe de 10 s
    w.run(10);
    expect(boars()).toBe(18);
    w.run(30);
    expect(boars()).toBe(18);
  });

  it('attaque à vue : seuls la vipère et le lynx engagent un joueur qui passe ; ni au repos, ni trop fort, ni les autres monstres', () => {
    const w = makeWorld();
    const viper = w.place('vipere-des-roseaux', 0, 40);
    const turtle = w.place('tortue-des-vases', 0, 46);
    const elite = w.place('vieille-ecaille', 6, 43);
    const a = w.join('Ana', KEY, profile({ level: 11, hp: 300, x: 3, z: 40 }));
    const state = (id: string): string | undefined => w.mobs(a).find((m) => m.id === id)?.state;
    const step = (id: string): void => { // un pas de 0,3 s vers +Z, puis arrêt
      w.say(id, { t: 'input', dx: 0, dz: 1, seq: 1 });
      w.run(0.3);
      w.say(id, { t: 'input', dx: 0, dz: 0, seq: 2 });
    };
    // Immobile à 3 u de la vipère : ignoré (repos, discussion, boutique).
    w.run(1);
    expect([state(viper), state(turtle), state(elite)]).toEqual(['idle', 'idle', 'idle']);
    // Un pas : la vipère attaque ; la tortue et l'élite, passifs, ne bougent pas.
    step(a);
    w.run(2);
    expect(state(viper)).toBe('chase');
    expect([state(turtle), state(elite)]).toEqual(['idle', 'idle']);
    expect(w.me(a)).toMatchObject({ maxHp: 300 });
    expect(w.me(a).hp).toBeLessThan(300);
    // Trois niveaux d'avance : la vipère (niveau 11) ignore un joueur de niveau 14.
    const lone = w.place('vipere-des-roseaux', -20, 40);
    const b = w.join('Bob', `${KEY}-b`, profile({ level: 14, hp: 360, x: -23, z: 40 }));
    step(b);
    w.run(1);
    expect(state(lone)).toBe('idle');
    expect(w.me(b)).toMatchObject({ hp: 360, maxHp: 360 });
    // Le lynx des neiges, lui aussi, attaque à vue.
    const lynx = w.place('lynx-des-neiges', -40, 80);
    const c = w.join('Cléo', `${KEY}-c`, profile({ level: 14, x: -43, z: 80 }));
    step(c);
    w.run(1);
    expect(state(lynx)).toBe('chase');
  });

  it('meute : un loup frappé appelle les loups au repos à 2 u, pas les ours ni les loups éloignés', () => {
    const w = makeWorld();
    const wolf = w.place('loup-gris', 0, 40);
    const mate = w.place('loup-gris', 1.5, 41);
    const loner = w.place('loup-gris', 6, 40);
    const bear = w.place('ours-brun', -2, 41);
    const a = w.join('Ana', KEY, profile({ level: 6, hp: 200, x: 0, z: 38 }));
    w.say(a, { t: 'attack', ability: 'basic', target: wolf });
    w.run(0.1);
    const state = (id: string): string => w.mobs(a).find((m) => m.id === id)!.state;
    expect([state(wolf), state(mate), state(loner), state(bear)]).toEqual(['chase', 'chase', 'idle', 'idle']);
    // Les deux loups mordent : la meute est bien sur l'attaquant.
    w.run(2);
    const biters = new Set(w.all(a, 'damage').flatMap((m) => m.events).filter((e) => e.target === a).map((e) => e.attacker));
    expect(biters).toEqual(new Set([wolf, mate]));
  });

  it('régénération : 6 % des PV max par seconde après 5 s sans dégât ni poursuivant', () => {
    const w = makeWorld();
    const boar = w.place('sanglier', 0, 40);
    const a = w.join('Ana', KEY, profile({ level: 6, hp: 100, x: 0, z: 38 })); // 200 PV max
    w.run(1);
    expect(w.me(a).hp).toBe(112); // au calme : 12 PV/s
    w.say(a, { t: 'attack', ability: 'basic', target: boar });
    w.run(3);
    const bitten = 112 - w.me(a).hp!;
    expect(bitten).toBeGreaterThan(0);
    expect(bitten % 7).toBe(0); // en combat : aucun soin, seulement les morsures (7 PV)
    w.kill(a, boar);
    const after = w.me(a).hp!;
    w.run(4.8);
    expect(w.me(a).hp).toBe(after); // 5 s de délai après le dernier poursuivant
    w.run(1.2);
    expect(w.me(a).hp).toBeGreaterThanOrEqual(after + 10);
  });

  it('mort puis réapparition : le serveur seul décide', () => {
    const w = makeWorld();
    const scout = w.join('Éclaireur');
    const boar = w.boar(scout);
    const a = w.join('Ana', KEY, profile({ hp: 5, x: boar.x - 1.5, z: boar.z, items: { 'potion-soin': 1 } }));
    w.say(a, { t: 'attack', ability: 'basic' }); // le sanglier riposte : 7 dégâts pour 5 PV
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ dead: true, hp: 0 });
    expect(w.me(a).respawnIn).toBeGreaterThan(RESPAWN_MS - 200);
    const at = { x: w.me(a).x, z: w.me(a).z };
    // Mort : ni déplacement, ni attaque.
    w.say(a, { t: 'input', dx: 1, dz: 0, seq: 1 });
    w.say(a, { t: 'attack', ability: 'basic' });
    w.say(a, { t: 'use', item: 'potion-soin' }); // un mort ne boit pas
    const hitsBefore = w.all(a, 'damage').length;
    w.run(2);
    expect(w.me(a)).toMatchObject({ dead: true, hp: 0, x: at.x, z: at.z });
    expect(w.last(a, 'welcome').me?.items).toEqual({ 'potion-soin': 1 });
    expect(w.all(a, 'progress')).toEqual([]); // potion intacte
    expect(w.all(a, 'damage').length).toBe(hitsBefore);
    w.run(RESPAWN_MS / 1000 - 2 + 0.05);
    expect(w.me(a)).toMatchObject({ dead: false, hp: 100, x: 0, z: 0, respawnIn: 0 });
  });

  it('chat : assaini, borné, anti-spam d’une seconde', () => {
    const w = makeWorld();
    const a = w.join('Ana');
    const b = w.join('Bob');
    w.say(a, { t: 'chat', text: `  salut\u0007 ${'x'.repeat(300)}` });
    w.say(a, { t: 'chat', text: 'trop tôt' });
    w.say(a, { t: 'chat', text: 12 });
    const got = w.all(b, 'chat');
    expect(got.length).toBe(1);
    expect(got[0]).toMatchObject({ from: a, name: 'Ana' });
    expect(got[0].text.length).toBe(140);
    expect(got[0].text.startsWith('salut x')).toBe(true);
  });
});

describe('moteur : persistance des joueurs', () => {
  it('aller-retour : leave → profil → join restaure niveau, XP, or, objets, quêtes, exploration, position', () => {
    const w = makeWorld();
    const everywhere = encodeBits(new Uint8Array(400).fill(255));
    const saved = profile({
      level: 3, xp: 150, hp: 77, gold: 50, items: { 'potion-soin': 2 }, explored: everywhere, x: 24, z: 2,
      quests: [
        { id: 'q-bienvenue', progress: [1], acceptedAt: 10, completedAt: 20 },
        { id: 'q-sangliers', progress: [2], acceptedAt: 30 },
      ],
    });
    const a = w.join('Ana', KEY, JSON.parse(JSON.stringify(saved)));
    const welcome = w.last(a, 'welcome');
    expect(welcome.players.find((p) => p.id === a)).toMatchObject({ level: 3, xp: 150, hp: 77, maxHp: 140, x: 24, z: 2 });
    expect(welcome.me).toMatchObject({ gold: 50, items: { 'potion-soin': 2 }, quests: saved.quests });
    expect(welcome.me?.unlocked).toEqual(['lisiere', 'bois-sombres', 'landes', 'falaises', 'marais', 'cretes']);

    // La session joue : un sanglier de plus.
    w.run(0.05);
    w.kill(a, w.boar(a).id);
    const left = w.engine.leave(a, w.now());
    expect(left?.key).toBe(KEY);
    expect(left?.profile).toMatchObject({ v: 1, name: 'Ana', level: 3, xp: 170, at: w.now() });
    expect(left!.profile.gold).toBeGreaterThan(50);
    expect(left!.profile.quests[1]).toMatchObject({ id: 'q-sangliers', progress: [3] });

    // Nouvelle connexion avec le même jeton : tout revient, à travers une sérialisation JSON.
    const b = w.join('Ana', KEY, JSON.parse(JSON.stringify(left!.profile)));
    const again = w.last(b, 'welcome');
    const p = again.players.find((x) => x.id === b)!;
    expect(p).toMatchObject({ level: 3, xp: 170, maxHp: 140, hp: Math.round(left!.profile.hp) });
    expect(p.x).toBeCloseTo(left!.profile.x, 2);
    expect(p.z).toBeCloseTo(left!.profile.z, 2);
    expect(again.me).toMatchObject({ gold: left!.profile.gold, items: left!.profile.items, quests: left!.profile.quests });
    expect(again.me?.unlocked).toEqual(['lisiere', 'bois-sombres', 'landes', 'falaises', 'marais', 'cretes']);
    expect(w.engine.leave(b, w.now())?.profile).toEqual({ ...left!.profile, at: w.now() });
  });

  it('profil corrompu ou de version inconnue : joueur neuf, sans plantage', () => {
    const w = makeWorld();
    const corrupt: unknown[] = [
      'texte', 42, [], { v: 2, ...profile() }, { ...profile(), level: 'haut' }, { ...profile(), level: 0 },
      { ...profile(), xp: -5 }, { ...profile(), gold: Number.NaN }, { ...profile(), items: null }, { ...profile(), quests: 'x' },
      { ...profile(), x: null },
    ];
    for (const bad of corrupt) {
      const id = w.join('Ana', undefined, bad);
      expect(w.last(id, 'welcome').players.find((p) => p.id === id), JSON.stringify(bad)).toMatchObject({ level: 1, xp: 0, hp: 100, x: 0, z: 0 });
      expect(w.last(id, 'welcome').me).toEqual(FRESH);
    }
  });

  it('profil valide au contenu douteux : filtré et borné', () => {
    const w = makeWorld();
    const id = w.join('Ana', KEY, {
      ...profile({ level: 2, xp: 950, hp: 9999, gold: 12.9, x: 5000, z: -5000, explored: '%%%' }),
      items: { 'potion-soin': 2.7, 'objet-inconnu': 5, 'lettre-du-maire': -1, __proto__: 3 },
      quests: [
        { id: 'q-sangliers', progress: [999], acceptedAt: 1 },
        { id: 'q-sangliers', progress: [1], acceptedAt: 2 }, // doublon
        { id: 'q-fantome', progress: [0], acceptedAt: 3 },
        null,
        { id: 'q-bienvenue', progress: 'x' },
      ],
    });
    const welcome = w.last(id, 'welcome');
    // 950 XP au niveau 2 (seuil 400) : convertis en niveaux → niveau 3, 550 XP.
    expect(welcome.players.find((p) => p.id === id)).toMatchObject({ level: 3, xp: 550, hp: 140, maxHp: 140, x: WORLD_RADIUS, z: -WORLD_RADIUS });
    expect(welcome.me).toEqual({ ...FRESH, gold: 12, items: { 'potion-soin': 2 }, quests: [{ id: 'q-sangliers', progress: [6], acceptedAt: 1 }] });
    // Équipement d'un profil : absent, illisible ou hors bornes → ramené dans les paliers existants.
    for (const [gear, want] of [[undefined, { weapon: 0, armor: 0 }], ['x', { weapon: 0, armor: 0 }], [{ weapon: 2.9, armor: -4 }, { weapon: 2, armor: 0 }], [{ weapon: 99, armor: 'x' }, { weapon: 5, armor: 0 }]] as const) {
      const p = w.join('Bob', undefined, { ...profile(), gear });
      expect(w.last(p, 'welcome').me?.gear, JSON.stringify(gear)).toEqual(want);
    }
  });

  it('profil au-dessus du niveau maximal : ramené au plafond, or, objets et quêtes gardés', () => {
    const w = makeWorld();
    const quests = [{ id: 'q-bienvenue', progress: [1], acceptedAt: 10, completedAt: 20 }];
    const id = w.join('Ana', KEY, profile({ level: 85, xp: 4200, hp: 1780, gold: 83_000, items: { 'defense-sanglier': 4447 }, quests }));
    const welcome = w.last(id, 'welcome');
    expect(welcome.catalog?.maxLevel).toBe(MAX_LEVEL);
    // xpToNext = 0 : le client sait que la barre d'XP n'a plus de suite.
    expect(welcome.players.find((p) => p.id === id)).toMatchObject({ level: MAX_LEVEL, xp: 0, xpToNext: 0, hp: 400, maxHp: 400 });
    expect(welcome.me).toMatchObject({ gold: 83_000, items: { 'defense-sanglier': 4447 }, quests });
    // Au plafond, l'XP ne s'accumule plus : le profil rendu reste à 0.
    w.run(0.05);
    w.kill(id, w.boar(id).id);
    expect(w.engine.leave(id, w.now())?.profile).toMatchObject({ level: MAX_LEVEL, xp: 0 });
  });

  it('sauvegardé mort : la reconnexion ne ressuscite pas avant le délai', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ hp: 0, x: 40, z: 0 }));
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ dead: true, x: 40 });
    w.run(RESPAWN_MS / 1000);
    expect(w.me(a)).toMatchObject({ dead: false, hp: 100, x: 0, z: 0 });
  });

  it('même jeton : l’ancienne session est fermée (4001), la nouvelle reprend l’état vivant', () => {
    const w = makeWorld();
    const witness = w.join('Témoin');
    const a = w.join('Ana', KEY);
    w.say(a, { t: 'input', dx: 1, dz: 0, seq: 1 });
    w.run(1);
    const b = w.join('Ana', KEY, null); // le stockage ne connaît pas encore cette session
    expect(w.closed).toEqual([{ id: a, code: 4001, reason: 'Connecté ailleurs' }]);
    expect(w.all(witness, 'leave').map((m) => m.id)).toEqual([a]);
    const welcome = w.last(b, 'welcome');
    expect(welcome.players.map((p) => p.id)).toEqual([witness, b]);
    expect(welcome.players.find((p) => p.id === b)!.x).toBeCloseTo(6, 1);
    // L'ancienne socket n'existe plus pour le moteur.
    w.say(a, { t: 'input', dx: -1, dz: 0, seq: 2 });
    expect(w.engine.leave(a, w.now())).toBeNull();
    // Un autre jeton ne ferme personne.
    w.join('Zoé', `${KEY}-2`);
    expect(w.closed.length).toBe(1);
  });

  it('takeDirtyProfiles : seulement les progressions modifiées, une seule fois', () => {
    const w = makeWorld();
    w.join('Hérité');
    const a = w.join('Ana', KEY, profile({ gold: 20, x: -5.5, z: 4 }));
    expect(w.engine.takeDirtyProfiles(w.now())).toEqual([]);
    w.say(a, { t: 'shop', action: 'buy', item: 'potion-soin', npc: 'npc-marchande' });
    expect(w.engine.takeDirtyProfiles(w.now())).toMatchObject([{ key: KEY, profile: { gold: 8, items: { 'potion-soin': 1 } } }]);
    expect(w.engine.takeDirtyProfiles(w.now())).toEqual([]);
  });
});

describe('moteur : entrées réseau hostiles', () => {
  it('rate-limit : 120 messages par seconde et par connexion', () => {
    const w = makeWorld();
    const a = w.join('Ana');
    const b = w.join('Bob');
    for (let i = 0; i < 130; i += 1) w.say(a, { t: 'ping', ts: i });
    expect(w.all(a, 'pong').length).toBe(120);
    w.say(b, { t: 'ping', ts: 1 }); // limite par connexion : Bob n'est pas pénalisé
    expect(w.all(b, 'pong').length).toBe(1);
    expect(w.engine.report(w.now()).perf.wsRateLimited).toBe(10);
    w.run(1.05);
    w.say(a, { t: 'ping', ts: 999 });
    expect(w.last(a, 'pong').ts).toBe(999);
  });

  it('messages invalides : comptés, jamais de plantage', () => {
    const w = makeWorld({ bots: 1 });
    const a = w.join('Ana');
    const unparseable = ['', 'pas du json', '{', 'null', '42', '"texte"', '[]', '{}', '{"t":7}', JSON.stringify({ t: 'chat', text: 'x'.repeat(4096) })];
    for (const raw of unparseable) w.say(a, raw);
    expect(w.engine.report(w.now()).perf.wsInvalidMsgs).toBe(unparseable.length);
    // Types inattendus dans des messages bien formés : ignorés ou refusés proprement.
    const odd = [
      { t: 'inconnu' }, { t: 'input' }, { t: 'input', dx: {}, dz: [], seq: 'x' }, { t: 'attack', ability: { a: 1 } },
      { t: 'quest', action: 'accept', id: { x: 1 }, npc: [] }, { t: 'quest', action: null, id: null }, { t: 'quest' },
      { t: 'use', item: null }, { t: 'shop', item: 'potion-soin', npc: '__proto__' }, { t: 'shop', item: {}, npc: null },
      { t: 'chat', text: { toString: 1 } }, { t: 'ping', ts: 'x' }, { t: 'hello', name: 7, token: 'x' },
    ];
    for (const msg of odd) w.say(a, msg);
    w.run(1);
    expect(w.me(a)).toMatchObject({ x: 0, z: 0, hp: 100, dead: false });
    expect(w.last(a, 'pong').ts).toBe(0);
    // Messages au nom d'un inconnu ou d'un bot : ignorés.
    w.say('p999', { t: 'ping', ts: 1 });
    w.say('b1', { t: 'chat', text: 'usurpation' });
    expect(w.all(a, 'chat')).toEqual([]);
  });
});

describe('moteur : bots habitants et rapport', () => {
  const REPORT_KEYS = ['anomalies', 'at', 'balance', 'bots', 'combat', 'coverage', 'economy', 'perf', 'server', 'signals', 'tick', 'uptimeMs', 'world'];
  const BOT_KEYS = [
    'damageDealt', 'damageTaken', 'dead', 'deaths', 'distance', 'dodges', 'gold', 'hp', 'items', 'kills', 'lastAction', 'level',
    'maxHp', 'name', 'potions', 'questsDone', 'quests', 'shopBuys', 'skills', 'bossHits', 'xp',
  ].sort();

  it('10 minutes à 20 Hz avec 12 bots : ils progressent, aucune anomalie critique, rapport de même forme', () => {
    const w = makeWorld({ bots: 12, seed: 3 });
    w.run(600);
    const report = w.engine.report(w.now());
    expect(report.anomalies.filter((a) => a.severity === 'critical')).toEqual([]);
    expect(Object.keys(report).sort()).toEqual(REPORT_KEYS);
    expect(report).toMatchObject({ server: 'node', uptimeMs: 600_000, tick: 12_000, world: { players: 12, bots: 12, bossEnabled: false } });
    expect(Object.keys(report.world).sort()).toEqual(['bossEnabled', 'bots', 'mobs', 'players']);
    expect(Object.keys(report.perf).sort()).toEqual(['slowTicks', 'tickAvgMs', 'tickMaxMs', 'wsInvalidMsgs', 'wsPeakPlayers', 'wsRateLimited']);
    expect(report.bots.length).toBe(12);
    for (const bot of report.bots) {
      expect(Object.keys(bot).sort()).toEqual(BOT_KEYS);
      expect(bot.hp).toBeGreaterThanOrEqual(0);
      expect(bot.hp).toBeLessThanOrEqual(bot.maxHp);
    }
    expect(report.combat.kills).toBeGreaterThan(10);
    expect(report.bots.reduce((n, b) => n + b.questsDone, 0)).toBeGreaterThan(0);
    expect(report.bots.every((b) => b.distance > 0)).toBe(true);
    // Télémétrie d'équilibrage : 12 bots × 10 min de jeu vivant, relevés de densité toutes les 10 s.
    expect(Object.keys(report.balance).sort()).toEqual([
      'bots', 'capH', 'deathsPerHour', 'doneH', 'fightShare', 'gear', 'gold', 'hours', 'killsPerHour', 'level10H', 'levels', 'lives', 'maxStack',
      'mobs', 'potionsBoughtPerHour', 'potionsLootedPerHour', 'potionsUsedPerHour', 'questXpShare', 'restShare', 'stuck', 'xpPerHour', 'zones',
    ]);
    expect(report.balance).toMatchObject({ bots: 12, stuck: 0, lives: 0 });
    expect(report.balance.hours).toBeGreaterThan(1.9);
    expect(report.balance.hours).toBeLessThanOrEqual(2);
    expect(Object.keys(report.balance.zones)).toEqual(ZONES.map((z) => z.id));
    expect(report.balance.zones.lisiere.hunters).toBeGreaterThan(1);
    expect(report.balance.zones.lisiere.slots).toBeGreaterThanOrEqual(18);
    expect(report.balance.mobs.sanglier.kills).toBeGreaterThan(10);
  }, 60_000);

  it('bot au bout du contenu : il renaît au niveau 1, ses compteurs cumulés et la vie terminée restent', () => {
    const done = QUESTS.filter((q) => !q.daily).map((q) => ({ id: q.id, progress: q.objectives.map((o) => o.count), acceptedAt: 1, completedAt: 2 }));
    const veteran = profile({ level: MAX_LEVEL, hp: maxHpForLevel(MAX_LEVEL, 5), gold: 500, quests: done, gear: { weapon: 5, armor: 5 }, items: { 'bois-de-cerf': 7 } });
    const balance = { ...newBotBalance(), ms: { life: 7_200_000, total: 7_200_000, fight: 0, rest: 0 }, levelAt: Array.from({ length: MAX_LEVEL + 1 }, (_, l) => l * 400_000) };
    const bot = (over: object) => ({ v: 2, bots: [{ id: 'b1', profile: veteran, stats: { kills: 300 }, balance, ...over }] });
    const w = makeWorld({ bots: 1, saved: bot({}) });
    w.run(0.05);
    const report = w.engine.report(w.now());
    expect(report.bots[0]).toMatchObject({ level: 1, xp: 0, gold: 0, quests: [], maxHp: maxHpForLevel(1), kills: 300, lastAction: 'renaît au niveau 1' });
    expect(report.bots[0].items).toEqual({});
    // La vie terminée (2 h) nourrit les médianes ; l'or abandonné est compté, rien ne disparaît des comptes.
    expect(report.balance).toMatchObject({ lives: 1, doneH: 2, capH: 1.78 });
    expect(w.engine.balance().bots[0].balance).toMatchObject({ goldOut: { rebirth: 500 }, levelAt: [], ms: { life: 0, total: 7_200_000 } });
    // Il rejoue comme un nouveau personnage : quêtes à refaire depuis la première.
    w.run(60);
    const again = w.engine.report(w.now()).bots[0];
    expect(again.quests.length).toBeGreaterThan(0);
    expect(again.level).toBeLessThan(4);

    // Tant qu'il reste un niveau, un palier ou une quête, il ne renaît pas.
    const unfinished = [
      { ...veteran, level: MAX_LEVEL - 1, hp: maxHpForLevel(MAX_LEVEL - 1, 5) },
      { ...veteran, gear: { weapon: 5, armor: 4 }, hp: maxHpForLevel(MAX_LEVEL, 4) },
      { ...veteran, quests: done.slice(1) },
    ];
    for (const left of unfinished) {
      const other = makeWorld({ bots: 1, saved: bot({ profile: left }) });
      other.run(1);
      expect(other.engine.report(other.now()).balance.lives).toBe(0);
    }
  });

  it('régime « bots seuls » (pas de 2 s) : les bots jouent encore, et la sauvegarde du monde les restaure', () => {
    const w = makeWorld({ bots: 3, seed: 5 });
    let now = w.now();
    for (let i = 0; i < 900; i += 1) { now += 2000; w.engine.step(now, 2); } // 30 minutes simulées
    const report = w.engine.report(now);
    expect(report.anomalies.filter((a) => a.severity === 'critical')).toEqual([]);
    expect(report.tick).toBe(900);
    expect(report.combat.kills).toBeGreaterThan(5);
    expect(report.bots.every((b) => b.distance > 0)).toBe(true);

    const restored = new GameEngine({ send() {} }, { server: 'cloudflare', bots: 3, bossEnabled: false, rng: seeded(9), now: now + 5000 }, JSON.parse(JSON.stringify(w.engine.save(now))));
    const again = restored.report(now + 5000);
    expect(again).toMatchObject({ server: 'cloudflare', tick: 900, uptimeMs: report.uptimeMs + 5000 });
    const progression = (r: typeof report) => r.bots.map((b) => ({ name: b.name, level: b.level, xp: b.xp, gold: b.gold, kills: b.kills, quests: b.quests, items: b.items }));
    expect(progression(again)).toEqual(progression(report));
    // Les compteurs d'équilibrage suivent les bots (les relevés de densité, eux, repartent de zéro).
    expect({ ...again.balance, zones: null }).toEqual({ ...report.balance, zones: null });
    expect(report.balance.hours).toBeGreaterThan(1.3);
    for (let i = 0; i < 60; i += 1) restored.step(now + 5000 + i * 2000, 2);
    expect(restored.report(now + 125_000).anomalies.filter((a) => a.severity === 'critical')).toEqual([]);
  }, 60_000);

  it('sauvegarde du monde absente ou corrompue : monde neuf', () => {
    // `v: 1` = monde d'avant la refonte du gameplay : ignoré, les bots repartent de zéro.
    const old = { v: 1, tick: 500, bots: [{ id: 'b1', profile: profile({ level: 9 }) }] };
    // Compteurs d'équilibrage absents ou illisibles : le bot repart de zéro lui aussi (télémétrie cohérente).
    const noCounters = { v: 2, bots: [{ id: 'b1', profile: profile({ level: 9 }) }, { id: 'b2', profile: profile({ level: 9 }), balance: { ms: 'x' } }] };
    for (const bad of [undefined, null, 'x', 7, old, noCounters, { v: 2, bots: 'x', anomalies: 3, tick: 'a', nextId: -4 }, { v: 2, bots: [null, { id: 'b1', profile: 'x' }] }]) {
      const w = makeWorld({ bots: 2, saved: bad });
      const report = w.engine.report(w.now());
      expect(report.bots.map((b) => b.level), JSON.stringify(bad)).toEqual([1, 1]);
      expect(report.tick).toBe(0);
      expect(w.join('Ana')).toBe('p1');
    }
  });
});
