import { describe, it, expect } from 'vitest';
import { GameEngine, type EngineHost, type PlayerProfile } from '../server/src/engine';
import type { MobView, ServerPlayer, ServerToClient } from '../server/src/protocol';
import { applyMove, skirt } from '../server/src/movement';
import { freeSpot, isFree } from '../server/src/solids';
import { PLANTS } from '../server/src/solids-data';
import { WORLD_RADIUS } from '../server/src/movement';
import { MAX_LEVEL, RESPAWN_MS, maxHpForLevel, xpToNext } from '../server/src/combat';
import { encodeBits, zoneIdAt } from '../server/src/zones';
import {
  ENCOUNTER_COOLDOWN_MS, ENCOUNTER_NPC, ENCOUNTER_SPAWN_DISTANCE, ENCOUNTER_SPAWN_MS, ENCOUNTER_TTL_MS, GEAR, NPCS, POTION_COOLDOWN_MS, QUESTS,
  RECALL_CHANNEL_MS, RECALL_ITEM, WAYPOINT_COOLDOWN_MS, ZONES, encounterOffer, zoneCenter,
} from '../server/src/gameplay';
import { newBotBalance } from '../server/src/bots';
import { SHORTCUTS, SHORTCUT_CHANNEL_MS } from '../server/src/shortcuts';
import { MOB_TYPES, SLAM_EVERY_MS, SLAM_POWER, type Mob } from '../server/src/mobs';

// Moteur de jeu partagé (Node + Cloudflare) : testé sans socket, avec un hôte factice,
// une horloge factice et un hasard à graine. Toute la logique de jeu passe par ici.

type Msg<T extends ServerToClient['t']> = Extract<ServerToClient, { t: T }>;

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const KEY = 'cle-de-profil-de-test';
const BOAR = MOB_TYPES.sanglier;
/** Un pas à côté de ce PNJ. */
const beside = (id: string): { x: number; z: number } => { const n = NPCS.find((e) => e.id === id)!; return { x: n.x + 1, z: n.z }; };
/** Début des mondes de test : 14 novembre 2023, 22 h 13 UTC. */
const T0 = 1_700_000_000_000;
/** Progression d'un joueur neuf ce jour-là : rien en poche, ni contrat ni prime avant le niveau 3. */
const FRESH = {
  gold: 0, items: {}, quests: [], unlocked: ['lisiere'], gear: { weapon: 0, armor: 0 },
  dailies: [] as string[], dailyResetAt: Date.UTC(2023, 10, 15),
  home: { rooms: [], furniture: [] },
};
/** Les trois contrats de la Lisière. */
const DAILIES = ['daily-chasse-lisiere', 'daily-recolte-lisiere', 'daily-pli-lisiere'];
/** Quête déjà terminée, dans un profil sauvegardé. */
const done = (id: string): PlayerProfile['quests'][number] => ({ id, progress: [1], acceptedAt: 1, completedAt: 2 });

function makeWorld(opts: { bots?: number; seed?: number; saved?: unknown; now?: number; boss?: boolean; mobs?: number; decide?: number } = {}) {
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
  const turns = new Map<string, number>();
  const placed = new Set<string>();
  const engine = new GameEngine(host, { server: 'node', bots: opts.bots ?? 0, bossEnabled: opts.boss ?? false, rng: seeded(opts.seed ?? 7), now, mobs: opts.mobs, botDecideTicks: opts.decide }, opts.saved);
  const w = {
    engine, closed, inbox,
    now: () => now,
    /** Avance la simulation de `seconds` à 20 Hz. */
    run(seconds: number): void {
      for (let i = 0; i < Math.round(seconds * 20); i += 1) { now += 50; engine.step(now); }
    },
    /** `v` = 2 : session en protocole v2 (sinon session héritée v1). */
    join(name: string, key?: string, profile: unknown = null, v?: number): string { return engine.join({ name, key, v }, profile, now); },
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
    /**
     * Monde vu par un client v2 : ses snapshots `s` appliqués dans l'ordre, comme le fait le client.
     * Lève si le flux est incohérent (mise à jour ou retrait d'une entité jamais annoncée).
     */
    seen(id: string) {
      const players = new Map<string, { name: string; level: number; maxHp: number; bot: number; x: number; z: number; rot: number; hp: number }>();
      const mobs = new Map<string, { type: string; level: number; maxHp: number; flags: number; x: number; z: number; hp: number; state: number }>();
      const known = <T>(map: Map<string, T>, key: string, what: string): T => {
        const e = map.get(key);
        if (!e) throw new Error(`${what} ${key} jamais annoncé à ${id}`);
        return e;
      };
      let me: Msg<'s'>['me'];
      for (const m of w.all(id, 's')) {
        for (const [pid, name, level, maxHp, bot] of m.pn ?? []) players.set(pid, { x: NaN, z: NaN, rot: 0, hp: 0, ...players.get(pid), name, level, maxHp, bot });
        // Tuple court [id, x, z] : seule la position a changé.
        for (const [pid, x, z, rot, hp] of m.p ?? []) Object.assign(known(players, pid, 'joueur'), rot === undefined ? { x, z } : { x, z, rot, hp });
        for (const pid of m.pg ?? []) { known(players, pid, 'joueur'); players.delete(pid); }
        for (const [mid, type, level, maxHp, flags] of m.mn ?? []) mobs.set(mid, { x: NaN, z: NaN, hp: 0, state: 0, ...mobs.get(mid), type, level, maxHp, flags });
        for (const [mid, x, z, hp, state] of m.m ?? []) Object.assign(known(mobs, mid, 'monstre'), hp === undefined ? { x, z } : { x, z, hp, state });
        for (const mid of m.mg ?? []) { known(mobs, mid, 'monstre'); mobs.delete(mid); }
        if (m.me) me = m.me;
      }
      return { players, mobs, me };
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
    /** Pousse vers (x, z) pendant un pas, en contournant ce qui barre la route comme le ferait un joueur. */
    push(id: string, x: number, z: number): void {
      const p = w.me(id), d = Math.hypot(x - p.x, z - p.z);
      const to = skirt(p, (x - p.x) / d, (z - p.z) / d, 0.3, turns.get(id) ?? 0, (dx, dz) => applyMove(p, dx, dz, 0.05));
      turns.set(id, to.turn);
      w.say(id, { t: 'input', dx: (to.x - p.x) / 0.3, dz: (to.z - p.z) / 0.3, seq: ++seq });
    },
    /** Marche jusqu'à `reach` unités de (x, z) : entrées envoyées comme un client, 20 fois par seconde. */
    walk(id: string, x: number, z: number, reach = 1.2): void {
      w.run(0.05);
      for (let i = 0; i < 2400; i += 1) {
        const p = w.me(id);
        if (Math.hypot(x - p.x, z - p.z) <= reach) { w.say(id, { t: 'input', dx: 0, dz: 0, seq: ++seq }); w.run(0.05); return; }
        w.push(id, x, z);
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
        if (d > 2.4) w.push(id, mob.x, mob.z);
        else { w.say(id, { t: 'input', dx: 0, dz: 0, seq: ++seq }); w.say(id, { t: 'attack', ability: 'basic' }); }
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
    expect(self).toMatchObject({ name: 'Bob le très très très lo', x: 0, z: 20, hp: 100, maxHp: 100, level: 1, xp: 0, dead: false });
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
    const b = w.join('Bob', KEY, profile({ x: 280 }));
    w.say(b, { t: 'input', dx: 1, dz: 0, seq: 4 });
    w.run(5);
    expect(w.me(b).x).toBe(WORLD_RADIUS);
    expect(w.me(b).z).toBe(0);
  });

  it('mouvement sur l’horloge : ni 100 entrées par seconde ni la gigue des ticks ne changent la vitesse', () => {
    const w = makeWorld();
    const [calm, spam, jitter] = [w.join('Ana'), w.join('Bob'), w.join('Cléa')];
    const t0 = w.now();
    const input = (id: string, at: number, seq: number): void => w.engine.message(id, JSON.stringify({ t: 'input', dx: 1, dz: 0, seq }), at);
    input(calm, t0, 1);
    input(jitter, t0, 1);
    // Ticks irréguliers (20 à 140 ms), 2 s au total ; « Bob » envoie une entrée toutes les 10 ms.
    const gaps = [20, 140, 35, 65, 90, 50];
    let t = t0;
    let seq = 0;
    for (let i = 0; t < t0 + 2000; i += 1) {
      const next = Math.min(t0 + 2000, t + gaps[i % gaps.length]);
      for (let at = t; at < next; at += 10) input(spam, at, ++seq);
      t = next;
      w.engine.step(t);
    }
    // 2 s à 6 u/s = 12 u pour tous, à l'arrondi de diffusion près.
    for (const id of [calm, spam, jitter]) expect(w.me(id).x).toBeCloseTo(12, 2);
    expect(seq).toBeGreaterThanOrEqual(200); // ~100 entrées par seconde, sous le rate-limit
  });

  it('mouvement sur l’horloge : l’ancienne intention vaut jusqu’à la réception de la nouvelle, rattrapage plafonné', () => {
    const w = makeWorld();
    const a = w.join('Ana');
    const t0 = w.now();
    const input = (at: number, dx: number, dz: number, seq: number): void => w.engine.message(a, JSON.stringify({ t: 'input', dx, dz, seq }), at);
    input(t0, 1, 0, 1);
    w.engine.step(t0 + 50);
    input(t0 + 70, 0, 1, 2); // est pendant 70 ms, puis nord
    w.engine.step(t0 + 100);
    expect(w.me(a).x).toBeCloseTo(0.42, 2);
    expect(w.me(a).z).toBeCloseTo(0.18, 2);
    // Serveur figé 3 s : un seul rattrapage de 250 ms (1,5 u), pas un bond de 18 u.
    w.engine.step(t0 + 3100);
    expect(w.me(a).z).toBeCloseTo(0.18 + 1.5, 2);
    // Arrêt : plus aucun déplacement, quel que soit le nombre de ticks.
    input(t0 + 3100, 0, 0, 3);
    w.engine.step(t0 + 3150);
    w.engine.step(t0 + 3200);
    expect(w.me(a).z).toBeCloseTo(0.18 + 1.5, 2);
  });

  it('zone verrouillée infranchissable tant que la précédente n’est pas explorée', () => {
    const w = makeWorld();
    const locked = w.join('Ana');
    const explorer = w.join('Bob', KEY, profile({ explored: encodeBits(new Uint8Array(400).fill(255)) }));
    expect(w.last(locked, 'welcome').me?.unlocked).toEqual(['lisiere']);
    // Plein est (−X), droit sur les Landes de Brume (verrouillées tant que le bois n'est pas exploré).
    for (const id of [locked, explorer]) w.say(id, { t: 'input', dx: -1, dz: 0, seq: 1 });
    w.run(24);
    const entered = (id: string): boolean => w.all(id, 'state')
      .some((s) => s.players.some((p) => p.id === id && zoneIdAt(ZONES, p.x, p.z) === 'landes'));
    expect(entered(explorer)).toBe(true);
    expect(entered(locked)).toBe(false);
  });
});

/** Boîte blanche : monde vidé de ses monstres (harde retirée, renforts de la passe de densité coupés). */
function withoutMobs(w: ReturnType<typeof makeWorld>): void {
  const engine = w.engine as unknown as { mobs: Mob[]; densityAt: number };
  engine.mobs = [];
  engine.densityAt = Number.POSITIVE_INFINITY;
}

/**
 * Point de Lisière d'un monde vidé de ses monstres : on y observe un client v2 sans bruit de fond.
 * Les chemins des tests (jusqu'à 60 u vers l'est) restent hors des zones verrouillées.
 */
function quietSpot(w: ReturnType<typeof makeWorld>): { x: number; z: number } {
  withoutMobs(w);
  return { x: 90, z: 12 }; // rien sur 30 u vers l'est et vers le nord
}

describe('moteur : protocole v2 (zone d’intérêt, delta, 10 Hz)', () => {
  it('négociation : welcome v2 (soi seul, `online`, sans mobs) ; v1 et v2 dans le même monde', () => {
    const w = makeWorld();
    const old = w.join('Vieux');
    // Entre le village et le premier camp de sangliers : « Vieux » et des monstres dans sa zone d'intérêt.
    const neo = w.join('Neo', undefined, profile({ x: 30 }), 2);
    const welcome = w.last(neo, 'welcome');
    expect(welcome).toMatchObject({ v: 2, online: 2 });
    expect(welcome.players.map((p) => p.id)).toEqual([neo]);
    expect(welcome.mobs).toBeUndefined();
    expect(welcome.catalog?.quests.length).toBeGreaterThan(0);
    expect(w.last(old, 'welcome').v).toBeUndefined();
    const third = w.join('Tiers');
    w.run(0.5);
    w.engine.leave(third, w.now());
    w.run(0.5);
    // Session v1 : inchangée (join, leave, state complet à chaque tick), et elle voit le joueur v2.
    expect(w.all(old, 'join').map((m) => m.player.id)).toEqual([neo, third]);
    expect(w.all(old, 'leave').map((m) => m.id)).toEqual([third]);
    expect(w.all(old, 'state')).toHaveLength(20);
    expect(w.last(old, 'state').players.map((p) => p.id).sort()).toEqual([old, neo].sort());
    // Session v2 : aucun message hérité ; les autres arrivent par `pn`/`p` et partent par `pg`.
    expect([...new Set(w.inbox.get(neo)!.map((m) => m.t))].sort()).toEqual(['s', 'welcome']);
    expect(w.all(neo, 's').some((m) => m.pn?.some((e) => e[0] === third))).toBe(true);
    expect(w.all(neo, 's').some((m) => m.pg?.includes(third))).toBe(true);
    const seen = w.seen(neo);
    expect([...seen.players.keys()]).toEqual([old]);
    expect(seen.players.get(old)).toMatchObject({ name: 'Vieux', level: 1, bot: 0, x: 0, z: 0, hp: 100 });
    expect(seen.mobs.size).toBeGreaterThan(0);
    expect(seen.mobs.size).toBeLessThanOrEqual(40);
    // Champ de drapeaux des monstres présent (aucun défini : 0), pour l'élite du lot gameplay.
    expect([...seen.mobs.values()].every((m) => m.flags === 0)).toBe(true);
    // Un `hello.v` inconnu ou absent reste en v1 ; plus grand que 2, le serveur répond 2.
    expect(w.last(w.join('Futur', undefined, null, 3), 'welcome').v).toBe(2);
    expect(w.last(w.join('Passé', undefined, null, 1), 'welcome').v).toBeUndefined();
  });

  it('zone d’intérêt : entrée à 60 u, sortie à 68 u (hystérésis), centrée 28 u devant le joueur', () => {
    const w = makeWorld();
    const spot = quietSpot(w);
    const eye = w.join('Œil', 'cle-oeil', profile(spot), 2);
    const cz = spot.z - 28; // centre de sa zone d'intérêt
    const bob = w.join('Bob', 'cle-bob', profile({ x: spot.x - 75, z: cz }));
    w.run(0.2);
    expect(w.seen(eye).players.size).toBe(0);
    w.walk(bob, spot.x - 62, cz, 0.3);
    expect(w.seen(eye).players.has(bob)).toBe(false);
    w.walk(bob, spot.x - 59, cz, 0.3);
    w.run(0.1);
    expect(w.seen(eye).players.get(bob)).toMatchObject({ name: 'Bob', hp: 100 });
    expect(w.seen(eye).players.get(bob)!.x).toBeCloseTo(spot.x - 59, 0);
    // Entre 60 et 68 u : toujours suivi (pas de clignotement à la frontière).
    w.walk(bob, spot.x - 66, cz, 0.3);
    w.run(0.1);
    expect(w.seen(eye).players.get(bob)!.x).toBeCloseTo(spot.x - 66, 0);
    w.walk(bob, spot.x - 69, cz, 0.3);
    w.run(0.1);
    expect(w.seen(eye).players.has(bob)).toBe(false);
    // Le disque est décalé vers −Z (la caméra regarde par là) : 80 u devant est vu, 40 u derrière non.
    const ahead = w.join('Devant', 'cle-devant', profile({ x: spot.x, z: spot.z - 80 }));
    const behind = w.join('Derrière', 'cle-derriere', profile({ x: spot.x, z: spot.z + 40 }));
    w.run(0.1);
    expect(w.seen(eye).players.has(ahead)).toBe(true);
    expect(w.seen(eye).players.has(behind)).toBe(false);
  });

  it('delta : entité inchangée jamais renvoyée, champs lents envoyés une fois, client immobile en zone calme = aucun message', () => {
    const w = makeWorld();
    const spot = quietSpot(w);
    const eye = w.join('Œil', 'cle-oeil', profile(spot), 2);
    const bob = w.join('Bob', 'cle-bob', profile({ x: spot.x - 5, z: spot.z - 10 }));
    w.run(1);
    // Un seul message : soi, puis Bob (champs lents + état). Ensuite personne ne bouge : silence.
    const first = w.all(eye, 's');
    expect(first).toHaveLength(1);
    expect(first[0].me).toEqual([spot.x, spot.z, 0, expect.any(Number), 100, 100, 1, 0, expect.any(Number), 0, 0]);
    expect(first[0].pn).toEqual([[bob, 'Bob', 1, 100, 0]]);
    expect(first[0].p).toEqual([[bob, spot.x - 5, spot.z - 10, 0, 100]]);
    expect(Object.keys(first[0]).sort()).toEqual(['me', 'p', 'pn', 't', 'ts']);
    // Bob marche une demi-seconde : seul son tuple rapide repart, à 10 Hz, jamais ses champs lents ;
    // complet quand il tourne, réduit à [id, x, z] tant que seule sa position change.
    w.say(bob, { t: 'input', dx: -1, dz: 0, seq: 1 });
    w.run(0.5);
    w.say(bob, { t: 'input', dx: 0, dz: 0, seq: 2 });
    w.run(0.5);
    const moves = w.all(eye, 's').slice(1);
    expect(moves).toHaveLength(5);
    for (const m of moves) {
      expect(Object.keys(m).sort()).toEqual(['p', 't', 'ts']);
      expect(m.p).toHaveLength(1);
    }
    expect(moves.map((m) => m.p![0].length)).toEqual([5, 3, 3, 3, 3]);
    expect(moves.map((m) => m.ts)).toEqual(moves.map((_, i) => moves[0].ts + i * 100));
    expect(w.seen(eye).players.get(bob)!.x).toBeCloseTo(spot.x - 8, 1);
    w.run(5);
    expect(w.all(eye, 's')).toHaveLength(6);
  });

  it('bloc `me` : envoyé seulement s’il change (hors ackMs), avec la durée déjà appliquée à l’entrée accusée', () => {
    const w = makeWorld();
    const spot = quietSpot(w);
    const eye = w.join('Œil', 'cle-oeil', profile(spot), 2);
    w.run(0.3);
    expect(w.all(eye, 's')).toHaveLength(1);
    w.say(eye, { t: 'input', dx: -1, dz: 0, seq: 7 });
    w.run(0.5);
    const moving = w.all(eye, 's').slice(1).map((m) => m.me!);
    expect(moving).toHaveLength(5);
    for (const me of moving) {
      expect(me[2]).toBe(7);
      // Position = départ + vitesse × durée appliquée à l'entrée 7 : de quoi rejouer le reste côté client.
      expect(me[0]).toBeCloseTo(spot.x - 6 * (me[3] / 1000), 2);
    }
    expect(moving.at(-1)![3]).toBe(500);
    // Arrêt : un dernier bloc (nouvel accusé), puis plus rien tant que rien ne change.
    w.say(eye, { t: 'input', dx: 0, dz: 0, seq: 8 });
    w.run(2);
    const after = w.all(eye, 's').slice(6);
    expect(after).toHaveLength(1);
    expect(after[0].me).toMatchObject({ 0: spot.x - 3, 2: 8 });
  });

  it('plafond en foule : 48 joueurs suivis, les plus proches d’abord ; un arrivant tout proche remplace le plus lointain', () => {
    const w = makeWorld();
    const spot = quietSpot(w);
    const eye = w.join('Œil', 'cle-oeil', profile(spot), 2);
    // 60 joueurs alignés à 0,5 u d'intervalle depuis lui.
    const row = Array.from({ length: 60 }, (_, i) => w.join(`J${i}`, `cle-j${i}`, profile({ x: spot.x - 0.5 * (i + 1), z: spot.z })));
    w.run(0.2);
    expect([...w.seen(eye).players.keys()].sort()).toEqual(row.slice(0, 48).sort());
    // À peine plus proche que le plus lointain suivi (23,5 u contre 24) : pas de va-et-vient.
    const meh = w.join('Bof', 'cle-bof', profile({ x: spot.x, z: spot.z - 23.5 }));
    // Tout proche : il prend la place du plus lointain en moins d'une seconde.
    const close = w.join('Proche', 'cle-proche', profile({ x: spot.x, z: spot.z - 0.2 }));
    w.run(1);
    const seen = w.seen(eye).players;
    expect(seen.size).toBe(48);
    expect(seen.has(close)).toBe(true);
    expect(seen.has(meh)).toBe(false);
    expect(seen.has(row[47])).toBe(false);
    expect(seen.has(row[46])).toBe(true);
    // Une place se libère : le plus proche des non suivis entre aussitôt.
    w.engine.leave(row[0], w.now());
    w.run(0.2);
    expect(w.seen(eye).players.has(meh)).toBe(true);
    expect(w.seen(eye).players.size).toBe(48);
  });

  it('plafond en foule : 40 monstres suivis, les plus proches du joueur d’abord', () => {
    const w = makeWorld({ mobs: 2400 });
    const scout = w.join('Éclaireur'); // session v1 : reçoit toute la harde
    const at = w.boar(scout);
    const eye = w.join('Œil', 'cle-oeil', profile({ x: at.x, z: at.z }), 2);
    w.run(0.1);
    const d = (m: { x: number; z: number }): number => Math.hypot(m.x - at.x, m.z - at.z);
    const seen = w.seen(eye).mobs;
    const inRange = w.mobs(scout).filter((m) => Math.hypot(m.x - at.x, m.z - (at.z - 28)) <= 60);
    expect(inRange.length).toBeGreaterThan(60);
    expect(seen.size).toBe(40);
    const farthestSeen = Math.max(...[...seen.values()].map(d));
    const nearestUnseen = Math.min(...inRange.filter((m) => !seen.has(m.id)).map(d));
    // Les monstres errent entre l'admission et la lecture : 1 u de marge.
    expect(farthestSeen).toBeLessThanOrEqual(nearestUnseen + 1);
  });

  it('champs lents : renvoyés quand ils changent (montée de niveau), et seulement alors', () => {
    const w = makeWorld();
    const hunter = w.join('Chasseur', 'cle-c', profile({ xp: xpToNext(1) - 10 }));
    const boar = w.boar(hunter);
    const eye = w.join('Œil', 'cle-oeil', profile({ x: boar.x + 8, z: boar.z }), 2);
    w.walk(hunter, boar.x, boar.z, 2.4);
    expect(w.seen(eye).players.get(hunter)).toMatchObject({ name: 'Chasseur', level: 1, maxHp: 100 });
    w.kill(hunter, boar.id); // niveau 2
    w.run(0.2);
    expect(w.seen(eye).players.get(hunter)).toMatchObject({ name: 'Chasseur', level: 2, maxHp: 120 });
    expect(w.all(eye, 's').flatMap((m) => m.pn ?? []).filter((e) => e[0] === hunter)).toHaveLength(2);
  });

  it('monstre tué : dernier état à 0 PV dans `m` puis retrait par `mg` ; réapparu, il est annoncé de nouveau', () => {
    const w = makeWorld();
    const hunter = w.join('Chasseur');
    const boar = w.boar(hunter);
    const eye = w.join('Œil', 'cle-oeil', profile({ x: boar.x + 8, z: boar.z }), 2);
    w.walk(hunter, boar.x, boar.z, 2.4);
    const { maxHp } = w.last(hunter, 'welcome').catalog!.mobs.find((m) => m.type === 'sanglier')!;
    expect(w.seen(eye).mobs.get(boar.id)).toMatchObject({ type: 'sanglier', level: 2, maxHp, hp: maxHp });
    w.kill(hunter, boar.id);
    w.run(0.1);
    const death = w.all(eye, 's').find((m) => m.mg?.includes(boar.id))!;
    expect(death.m?.find((e) => e[0] === boar.id)?.[3]).toBe(0);
    expect(w.seen(eye).mobs.has(boar.id)).toBe(false);
    // Dégâts du combat : reçus par le témoin proche, avec l'attaquant, la cible et l'index de capacité.
    const hits = w.all(eye, 's').flatMap((m) => m.d ?? []);
    expect(hits.some((d) => d[0] === hunter && d[1] === boar.id && d[2] > 0 && d[4] === 0)).toBe(true);
    w.run(13); // réapparition du sanglier (12 s)
    expect(w.seen(eye).mobs.get(boar.id)).toMatchObject({ type: 'sanglier', hp: maxHp, state: 0 });
  });

  it('dégâts v2 : filtrés par la distance ; les siens dès le tick, ceux des autres (24 au plus) avec le snapshot', () => {
    const w = makeWorld({ boss: true });
    withoutMobs(w); // aucun monstre à portée : les coups vont au boss
    const at = WORLD_RADIUS * 0.45 * Math.SQRT1_2; // le boss (activé pour ce test) naît sur la diagonale
    const nearBoss = profile({ x: at + 5, z: at });
    const watcher = w.join('Témoin', 'cle-t', nearBoss, 2);
    const far = w.join('Loin', 'cle-l', profile({ x: -90, z: -90 }), 2);
    const others = Array.from({ length: 30 }, (_, i) => w.join(`J${i}`, `cle-j${i}`, nearBoss));
    const last = w.join('Dernier', 'cle-d', nearBoss, 2);
    for (const id of [...others, last]) w.say(id, { t: 'attack', ability: 'basic' });
    w.run(0.05); // tick sans snapshot
    const hitsOf = (id: string) => w.all(id, 's').flatMap((m) => m.d ?? []).filter((d) => d[1] === 'boss');
    // « Dernier » a 24 coups des autres en attente : le sien part quand même, dès ce tick (20 Hz).
    expect(hitsOf(last)).toHaveLength(25);
    expect(hitsOf(last).at(-1)!.slice(0, 2)).toEqual([last, 'boss']);
    expect(w.all(last, 's').filter((m) => m.d).every((m) => m.me === undefined && m.boss === undefined)).toBe(true);
    // Le témoin n'est ni attaquant ni cible : ses coups (plafonnés à 24) attendent le snapshot suivant.
    expect(hitsOf(watcher)).toHaveLength(0);
    w.run(0.05);
    expect(hitsOf(watcher)).toHaveLength(24);
    expect(hitsOf(far)).toHaveLength(0);
    // Le boss voyage dans les snapshots.
    expect(w.all(watcher, 's').findLast((m) => m.boss)?.boss).toMatchObject({ id: 'boss-t1' });
  });

  it('chat des bots : au plus une réplique dans le monde toutes les 20 s', () => {
    const w = makeWorld({ bots: 40 });
    const a = w.join('Ana', undefined, null, 2);
    w.run(240);
    const lines = w.all(a, 'chat');
    expect(lines.length).toBeGreaterThan(2);
    for (let i = 1; i < lines.length; i += 1) expect(lines[i].at - lines[i - 1].at).toBeGreaterThanOrEqual(20_000);
  }, 60_000);
});

describe('moteur : combat, quêtes, boutique', () => {
  it('attaque → dégâts → mort du mob → XP, butin, progression de quête', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ quests: [done('q-bienvenue')] }));
    w.walk(a, 6, 4.5, 2); // Rowan le chasseur
    w.say(a, { t: 'quest', action: 'accept', id: 'q-sangliers', npc: 'npc-chasseur' });
    expect(w.last(a, 'progress').progress.quests).toMatchObject([{ id: 'q-bienvenue' }, { id: 'q-sangliers', progress: [0] }]);

    // Dans le village : pas de combat.
    w.say(a, { t: 'attack', ability: 'basic' });
    expect(w.toasts(a).at(-1)).toContain('Pas de combat dans le village');

    const boar = w.boar(a);
    w.walk(a, boar.x, boar.z, 6);
    w.kill(a, boar.id);
    const hits = w.all(a, 'damage').flatMap((m) => m.events).filter((e) => e.attacker === a && e.target === boar.id);
    expect(hits.length).toBeGreaterThanOrEqual(8); // 120 PV, 10 par coup (16 en critique)
    expect(hits.reduce((sum, e) => sum + e.amount, 0)).toBe(120);
    expect(w.me(a)).toMatchObject({ xp: BOAR.xp, level: 1 });
    expect(w.toasts(a).some((t) => t.includes(`Sanglier des bois vaincu · +${BOAR.xp} XP`))).toBe(true);
    const progress = w.last(a, 'progress').progress;
    expect(progress.gold).toBeGreaterThanOrEqual(1);
    expect(progress.quests).toMatchObject([{ id: 'q-bienvenue' }, { id: 'q-sangliers', progress: [1] }]);
    // Le sanglier a riposté : dégâts décidés serveur, diffusés avec la cible.
    expect(w.all(a, 'damage').flatMap((m) => m.events).some((e) => e.target === a && e.ability === 'mob' && e.amount === BOAR.damage)).toBe(true);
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
    w.walk(a, -1.8, 4.2, 2); // Mira la marchande
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-bienvenue', npc: 'npc-marchande' });
    const progress = w.last(a, 'progress').progress;
    expect(progress).toMatchObject({ gold: 8, items: {} });
    expect(progress.quests[0].completedAt).toBe(w.now());
    w.run(0.05);
    expect(w.me(a).xp).toBe(15); // « Bienvenue à Clairière-du-Vent » : 15 XP (réglage levels.1.minutes)
    w.say(a, { t: 'quest', action: 'abandon', id: 'q-bienvenue' });
    expect(w.toasts(a).at(-1)).toBe('Quête non active.');
  });

  it('colis de Mira : accepté chez Mira, l’abandon retire le colis', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ level: 2, x: -1.8, z: 4.2, quests: [done('q-graines-sylvie')] }));
    w.say(a, { t: 'quest', action: 'accept', id: 'q-colis-eclaireur', npc: 'npc-marchande' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'colis-de-mira': 1 });
    w.say(a, { t: 'quest', action: 'abandon', id: 'q-colis-eclaireur' });
    expect(w.last(a, 'progress').progress.items).toEqual({});
    expect(w.last(a, 'progress').progress.quests.map((q) => q.id)).toEqual(['q-graines-sylvie']);
    // L'abandon rend la quête disponible et le colis repart avec une nouvelle acceptation.
    w.say(a, { t: 'quest', action: 'accept', id: 'q-colis-eclaireur', npc: 'npc-marchande' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'colis-de-mira': 1 });
  });

  it('couteau pour Rowan : accepté chez Bruni, l’abandon retire le couteau, remise chez Rowan', () => {
    const w = makeWorld();
    withoutMobs(w);
    const done = [{ id: 'q-bon-bruni', progress: [1], acceptedAt: 1, completedAt: 2 }];
    const a = w.join('Ana', KEY, profile({ level: 1, x: -5, z: -6, quests: done }));
    w.say(a, { t: 'quest', action: 'accept', id: 'q-couteau-rowan', npc: 'npc-forgeron' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'couteau-aiguise': 1 });
    // L'abandon retire l'objet de départ et rend la quête disponible.
    w.say(a, { t: 'quest', action: 'abandon', id: 'q-couteau-rowan' });
    expect(w.last(a, 'progress').progress.items).toEqual({});
    expect(w.last(a, 'progress').progress.quests.map((q) => q.id)).toEqual(['q-bon-bruni']);
    w.say(a, { t: 'quest', action: 'accept', id: 'q-couteau-rowan', npc: 'npc-forgeron' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'couteau-aiguise': 1 });
    // Remise près de Rowan : couteau consommé, 40 XP et 8 or.
    w.walk(a, 6, 4.5);
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-couteau-rowan', npc: 'npc-chasseur' });
    const progress = w.last(a, 'progress').progress;
    expect(progress).toMatchObject({ gold: 8, items: {} });
    expect(progress.quests.find((q) => q.id === 'q-couteau-rowan')!.completedAt).toBe(w.now());
    w.run(0.05);
    expect(w.me(a).xp).toBe(40);
  });

  it('quête La médaille des Crêtes : acceptée près d’Aldric, abandon retire la médaille, remise près de Halvard', () => {
    const w = makeWorld();
    withoutMobs(w);
    const done = [{ id: 'q-rapport', progress: [1], acceptedAt: 1, completedAt: 2 }];
    const a = w.join('Ana', KEY, profile({
      level: 15, hp: maxHpForLevel(15, 0), quests: done, explored: encodeBits(new Uint8Array(400).fill(255)), x: 0, z: -4.5,
    })); // près du maire Aldric
    w.say(a, { t: 'quest', action: 'accept', id: 'q-medaille-cretes' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'medaille-des-cretes': 1 });
    w.say(a, { t: 'quest', action: 'abandon', id: 'q-medaille-cretes' });
    expect(w.last(a, 'progress').progress.items).toEqual({});
    expect(w.last(a, 'progress').progress.quests.map((q) => q.id)).toEqual(['q-rapport']);
    expect(w.toasts(a).at(-1)).toBe('Quête abandonnée : « La médaille des Crêtes ».');
    w.say(a, { t: 'quest', action: 'accept', id: 'q-medaille-cretes' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'medaille-des-cretes': 1 });
    Object.assign((w.engine as unknown as { players: Map<string, object> }).players.get(a)!, beside('npc-veilleur'));
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-medaille-cretes' });
    const progress = w.last(a, 'progress').progress;
    expect(progress).toMatchObject({ gold: 150, items: {} });
    expect(progress.quests.find((q) => q.id === 'q-medaille-cretes')!.completedAt).toBe(w.now());
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ level: 15, xp: 2250 });
  });

  it('quête Le baume d’Ysolde : acceptation près d’Ysolde, abandon retire le baume, remise près de Cael', () => {
    const w = makeWorld();
    withoutMobs(w);
    const done = [{ id: 'q-essence', progress: [4], acceptedAt: 1, completedAt: 2 }];
    const a = w.join('Ana', KEY, profile({ level: 8, hp: maxHpForLevel(8, 0), quests: done, explored: encodeBits(new Uint8Array(400).fill(255)), ...beside('npc-ermite') }));
    w.say(a, { t: 'quest', action: 'accept', id: 'q-baume-guette' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'baume-d-ysolde': 1 });
    // L’objet ne se remet pas loin de Cael.
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-baume-guette' });
    expect(w.toasts(a).at(-1)).toBe('Va voir la personne indiquée pour rendre la quête.');
    // Abandon : le baume de départ est retiré et la quête redevient disponible.
    w.say(a, { t: 'quest', action: 'abandon', id: 'q-baume-guette' });
    expect(w.last(a, 'progress').progress.items).toEqual({});
    expect(w.toasts(a).at(-1)).toBe('Quête abandonnée : « Le baume d’Ysolde ».');
    w.say(a, { t: 'quest', action: 'accept', id: 'q-baume-guette' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'baume-d-ysolde': 1 });
    // Remise près de Cael : le baume est consommé, XP + or + potion accordés.
    const cael = beside('npc-guetteur');
    w.walk(a, cael.x, cael.z, 2);
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-baume-guette' });
    const progress = w.last(a, 'progress').progress;
    expect(progress).toMatchObject({ gold: 30, items: { 'potion-soin': 1 } });
    expect(progress.quests.find((q) => q.id === 'q-baume-guette')!.completedAt).toBe(w.now());
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ level: 8, xp: 640 });
  });

  it('quête Un sachet pour Mira : acceptation près d’Ysolde, abandon retire le sachet, remise près de Mira', () => {
    const w = makeWorld();
    withoutMobs(w);
    const done = [{ id: 'q-essence', progress: [4], acceptedAt: 1, completedAt: 2 }];
    const a = w.join('Ana', KEY, profile({ level: 7, hp: maxHpForLevel(7, 0), quests: done, explored: encodeBits(new Uint8Array(400).fill(255)), ...beside('npc-ermite') }));
    w.say(a, { t: 'quest', action: 'accept', id: 'q-sachet-ysolde' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'sachet-d-herbes': 1 });
    // L’objet ne se remet pas loin de Mira.
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-sachet-ysolde' });
    expect(w.toasts(a).at(-1)).toBe('Va voir la personne indiquée pour rendre la quête.');
    // Abandon : le sachet de départ est retiré et la quête redevient disponible.
    w.say(a, { t: 'quest', action: 'abandon', id: 'q-sachet-ysolde' });
    expect(w.last(a, 'progress').progress.items).toEqual({});
    expect(w.toasts(a).at(-1)).toBe('Quête abandonnée : « Un sachet pour Mira ».');
    w.say(a, { t: 'quest', action: 'accept', id: 'q-sachet-ysolde' });
    expect(w.last(a, 'progress').progress.items).toEqual({ 'sachet-d-herbes': 1 });
    // Remise près de Mira : le sachet est consommé, XP + or accordés.
    w.walk(a, -1.8, 4.2, 3);
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-sachet-ysolde' });
    const progress = w.last(a, 'progress').progress;
    expect(progress).toMatchObject({ gold: 30, items: {} });
    expect(progress.quests.find((q) => q.id === 'q-sachet-ysolde')!.completedAt).toBe(w.now());
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ level: 7, xp: 490 });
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
    w.walk(a, -1.8, 4.2, 2);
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

  it('boutique de Halvard aux Crêtes : achat et revente à portée, refus hors portée, catalogue client', () => {
    const w = makeWorld();
    const far = w.join('Loin', `${KEY}-loin`, profile({ gold: 100, x: 0, z: 0, items: { 'croc-de-loup': 2 } }));
    w.say(far, { t: 'shop', item: 'potion-soin', npc: 'npc-veilleur' });
    w.say(far, { t: 'shop', action: 'sell', item: 'croc-de-loup', count: 1, npc: 'npc-veilleur' });
    expect(w.toasts(far)).toEqual(['Approche-toi de la marchande.', 'Approche-toi de la marchande.']);
    expect(w.all(far, 'progress')).toEqual([]);

    const a = w.join('Ana', KEY, profile({ gold: 100, ...beside('npc-veilleur'), items: { 'croc-de-loup': 2 } }));
    const welcome = w.last(a, 'welcome');
    expect(welcome.catalog?.shops.find((s) => s.npc === 'npc-veilleur')?.items).toEqual([
      { item: 'potion-soin', price: 12 },
      { item: 'potion-majeure', price: 40 },
      { item: 'pierre-rappel', price: 30 },
    ]);
    expect(welcome.catalog?.shops.find((s) => s.npc === 'npc-maire')).toBeUndefined();
    w.say(a, { t: 'shop', item: 'potion-soin', npc: 'npc-veilleur' });
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 88, items: { 'potion-soin': 1, 'croc-de-loup': 2 } });
    expect(w.toasts(a).at(-1)).toBe('Achat : Potion de soin.');
    w.say(a, { t: 'shop', action: 'sell', item: 'croc-de-loup', count: 1, npc: 'npc-veilleur' });
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 89, items: { 'potion-soin': 1, 'croc-de-loup': 1 } });
    expect(w.toasts(a).at(-1)).toBe('Vendu : Croc de loup ×1 · +1 or.');
    w.say(a, { t: 'shop', item: 'potion-soin', npc: 'npc-maire' }); // PNJ sans boutique : refusé même à portée de Halvard
    expect(w.toasts(a).at(-1)).toBe('Approche-toi de la marchande.');
  });

  it('revente : or crédité au prix de rachat, quantité bornée au sac, objets de quête invendables', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ gold: 5, x: -1.8, z: 4.2, items: { 'croc-de-loup': 7, 'essence-de-brume': 2, 'lettre-du-maire': 1, 'potion-soin': 1 } }));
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
    const a = w.join('Ana', KEY, profile({ level: 16, gold: 30, x: -5, z: -6, items: { 'defense-sanglier': 5 }, gear: { weapon: GEAR.weapon.length, armor: 0 } }));
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'weapon' });
    expect(w.toasts(a).at(-1)).toBe('Équipement au maximum.');
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'armor' });
    expect(w.toasts(a).at(-1)).toBe('Il te faut 40 or.');
    const b = w.join('Bob', `${KEY}-2`, profile({ level: 16, gold: 500, x: -5, z: -6, items: { 'defense-sanglier': 5 } }));
    w.say(b, { t: 'shop', action: 'upgrade', slot: 'armor' });
    expect(w.toasts(b).at(-1)).toBe('Il te faut 6 × Défense de sanglier.');
    expect(w.all(a, 'progress').concat(w.all(b, 'progress'))).toEqual([]);
  });

  it('équipement : un profil sauvegardé au palier 5 passe au palier 6 « de Valombre »', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ level: 16, gold: GEAR.weapon[5].gold, ...beside('npc-forgeron'), items: { 'os-grave': 30, 'voile-spectral': 15 }, gear: { weapon: 5, armor: 5 } }));
    expect(w.last(a, 'welcome').me?.gear).toEqual({ weapon: 5, armor: 5 });
    w.say(a, { t: 'shop', action: 'upgrade', slot: 'weapon' });
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 0, items: {}, gear: { weapon: 6, armor: 5 } });
    expect(w.toasts(a).at(-1)).toBe('Équipement amélioré : Serment de Valombre.');
  });

  it('frais de réapparition : 10 % de l’or porté, plafonnés à 10 × niveau, jamais d’XP ni d’objet perdu', () => {
    const w = makeWorld();
    const cases = [
      { gold: 9, level: 1, fee: 0 }, { gold: 55, level: 1, fee: 5 }, { gold: 5000, level: 3, fee: 30 },
    ];
    cases.forEach((c, i) => {
      const boar = w.place('sanglier', i * 10, 40);
      const id = w.join(`J${i}`, `${KEY}-${i}`, profile({ level: c.level, xp: 77, hp: 1, gold: c.gold, x: i * 10, z: 38.5, items: { 'croc-de-loup': 4 } }));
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
    const dead = w.join('Mort', `${KEY}-mort`, profile({ hp: 0, gold: 500, x: -1.8, z: 4.2, items: { 'croc-de-loup': 4 } }));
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
    expect(welcome.catalog?.dailies?.length).toBe(3 * ZONES.length + 2); // trois par zone + 2 contrats bonus d'Edda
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

  it('ce qui était déjà accepté se rend, même si ses préalables ou son niveau ont changé depuis', () => {
    const w = makeWorld();
    const ids = ['q-proclamation-edda', 'daily-recolte-lisiere'];
    const a = w.join('Ana', KEY, profile({ ...beside('npc-crieuse'), items: { 'proclamation-du-maire': 1, 'defense-sanglier': 5 }, quests: ids.map((id) => ({ id, progress: [0], acceptedAt: T0 })) }));
    for (const id of ids) w.say(a, { t: 'quest', action: 'turnin', id });
    expect(w.last(a, 'progress').progress.quests.filter((q) => q.completedAt).map((q) => q.id)).toEqual(ids);
  });

  it('contrats du jour : à minuit UTC, ceux de la veille disparaissent avec le pli non remis ; l’offre revient', () => {
    const w = makeWorld({ now: Date.UTC(2027, 0, 4, 23, 59, 50) });
    const a = w.join('Ana', KEY, profile({ level: 3, hp: 120, x: 5.5, z: -6, items: { 'defense-sanglier': 5 } }));
    expect(w.last(a, 'welcome').me).toMatchObject({ dailies: DAILIES, dailyResetAt: Date.UTC(2027, 0, 5) });
    for (const id of DAILIES) w.say(a, { t: 'quest', action: 'accept', id });
    w.say(a, { t: 'quest', action: 'turnin', id: 'daily-recolte-lisiere' });
    w.walk(a, 0, -4.5, 2);
    w.say(a, { t: 'quest', action: 'accept', id: 'q-bienvenue' });
    const eve = w.last(a, 'progress').progress;
    expect(eve.quests.map((q) => q.id)).toEqual(['daily-chasse-lisiere', 'daily-recolte-lisiere', 'daily-pli-lisiere', 'q-bienvenue']);
    expect(eve).toMatchObject({ gold: 28, items: { 'pli-scelle': 1, 'lettre-du-maire': 1 }, dailies: [] });
    w.run(12); // minuit passe
    const morning = w.last(a, 'progress').progress;
    expect(morning.quests.map((q) => q.id)).toEqual(['q-bienvenue']);
    expect(morning).toMatchObject({ gold: 28, items: { 'lettre-du-maire': 1 }, dailies: DAILIES, dailyResetAt: Date.UTC(2027, 0, 6) });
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
    expect(back.dailies).toEqual(DAILIES);
  });

  it('achat en boutique : or débité, objet reçu, refus loin de la marchande ou sans or', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ gold: 20, x: -1.8, z: 4.2 }));
    w.say(a, { t: 'shop', action: 'buy', item: 'potion-soin', npc: 'npc-marchande' });
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 8, items: { 'potion-soin': 1 } });
    w.say(a, { t: 'shop', action: 'buy', item: 'potion-soin', npc: 'npc-marchande' });
    expect(w.toasts(a).at(-1)).toBe('Il te faut 12 or.');
    const b = w.join('Bob', undefined, profile({ x: 20, z: 0 }));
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

  it('pierre de rappel : canalisation 3 s, retour au village et pierre consommée', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ x: 0, z: 40, items: { [RECALL_ITEM]: 1 } }));
    const boar = w.place('sanglier', 0, 60);
    const mobs = (w.engine as unknown as { mobs: Mob[] }).mobs;
    const i = mobs.findIndex((m) => m.id === boar);
    mobs[i] = { ...mobs[i], targetId: a, state: 'chase' }; // poursuite lointaine : ne frappe pas avant l'échéance
    w.say(a, { t: 'use', item: RECALL_ITEM });
    expect(w.toasts(a).at(-1)).toContain('Retour au village dans 3 s');
    w.run(RECALL_CHANNEL_MS / 1000 - 0.1);
    expect(w.me(a)).toMatchObject({ x: 0, z: 40 });
    expect(w.all(a, 'progress')).toEqual([]); // pas encore consommée ni sauvegardée
    expect(w.last(a, 'welcome').me?.items).toEqual({ [RECALL_ITEM]: 1 });
    w.run(0.2);
    expect(w.me(a)).toMatchObject({ x: 0, z: 0 });
    expect(w.last(a, 'progress').progress.items).toEqual({});
    expect(w.toasts(a).at(-1)).toBe('Retour au village : 1 pierre de rappel consommée.');
    const after = (w.engine as unknown as { mobs: Mob[] }).mobs.find((m) => m.id === boar);
    expect(after?.targetId).toBeNull(); // poursuite réinitialisée (le monstre rentre chez lui)
  });

  it('pierre de rappel : refus lisibles sans consommer la pierre', () => {
    const w = makeWorld();
    const village = w.join('Vil', `${KEY}-v`, profile({ items: { [RECALL_ITEM]: 1 } }));
    w.say(village, { t: 'use', item: RECALL_ITEM });
    expect(w.toasts(village).at(-1)).toBe('Tu es déjà au village.');
    const dead = w.join('Mort', `${KEY}-d`, profile({ hp: 0, x: 0, z: 40, items: { [RECALL_ITEM]: 1 } }));
    w.say(dead, { t: 'use', item: RECALL_ITEM });
    expect(w.toasts(dead).at(-1)).toBe('Impossible en étant mort.');
    const empty = w.join('Sans', `${KEY}-n`, profile({ x: 0, z: 40 }));
    w.say(empty, { t: 'use', item: RECALL_ITEM });
    expect(w.toasts(empty).at(-1)).toBe('Aucune pierre de rappel.');
    const fighter = w.join('Combattant', `${KEY}-c`, profile({ x: 0, z: 40, items: { [RECALL_ITEM]: 1 } }));
    const boar = w.place('sanglier', 0, 38);
    w.say(fighter, { t: 'attack', ability: 'basic', target: boar });
    w.run(0.05);
    w.say(fighter, { t: 'use', item: RECALL_ITEM });
    expect(w.toasts(fighter).at(-1)).toMatch(/^Combat récent : retour impossible/);
    expect(w.all(fighter, 'progress')).toEqual([]);
    expect(w.last(fighter, 'welcome').me?.items).toEqual({ [RECALL_ITEM]: 1 });
  });

  it('pierre de rappel : annulée par déplacement, dégât ou nouvelle utilisation, sans consommer', () => {
    const w = makeWorld();
    const mover = w.join('Marcheur', `${KEY}-m`, profile({ x: 0, z: 40, items: { [RECALL_ITEM]: 1 } }));
    w.say(mover, { t: 'use', item: RECALL_ITEM });
    w.say(mover, { t: 'input', dx: 1, dz: 0, seq: 1 });
    expect(w.toasts(mover).at(-1)).toBe('Retour au village annulé : déplacement.');
    w.run(0.05);
    w.say(mover, { t: 'input', dx: 0, dz: 0, seq: 2 });
    w.run(3.2);
    expect(w.me(mover).x).toBeGreaterThan(0);
    expect(w.last(mover, 'welcome').me?.items).toEqual({ [RECALL_ITEM]: 1 });

    const hurt = w.join('Blessé', `${KEY}-h`, profile({ x: 0, z: 40, items: { [RECALL_ITEM]: 1 } }));
    const boarId = w.place('sanglier', 0, 38.5);
    const mobs = (w.engine as unknown as { mobs: Mob[] }).mobs;
    const i = mobs.findIndex((m) => m.id === boarId);
    w.say(hurt, { t: 'use', item: RECALL_ITEM });
    // Le monstre l'engage une fois la canalisation commencée : le premier coup reçu l'annule.
    mobs[i] = { ...mobs[i], targetId: hurt, state: 'chase', lastAttack: 0 };
    w.run(0.2);
    expect(w.toasts(hurt).at(-1)).toBe('Retour au village annulé : dégât reçu.');
    w.run(3);
    expect(w.me(hurt).z).toBeGreaterThan(17);
    expect(w.last(hurt, 'welcome').me?.items).toEqual({ [RECALL_ITEM]: 1 });

    const twice = w.join('DeuxFois', `${KEY}-t`, profile({ x: 0, z: 40, items: { [RECALL_ITEM]: 1 } }));
    w.say(twice, { t: 'use', item: RECALL_ITEM });
    w.say(twice, { t: 'use', item: RECALL_ITEM });
    expect(w.toasts(twice).at(-1)).toBe('Retour au village annulé : nouvelle utilisation.');
    w.run(3.2);
    expect(w.me(twice)).toMatchObject({ x: 0, z: 40 });
    expect(w.last(twice, 'welcome').me?.items).toEqual({ [RECALL_ITEM]: 1 });
  });

  it('waypoints : téléport au centre d’une zone explorée à 50 %, cooldown partagé de 3 s avec la pierre de rappel', () => {
    const w = makeWorld();
    const everywhere = encodeBits(new Uint8Array(400).fill(255));
    const a = w.join('Ana', KEY, profile({ x: 0, z: 40, explored: everywhere }));
    // White-box : ininvulnérable pendant le test (les mobs des zones ne doivent pas interférer).
    const players = (w.engine as unknown as { players: Map<string, { iframesUntil: number }> }).players;
    players.get(a)!.iframesUntil = w.now() + 60_000;
    w.say(a, { t: 'use', item: 'waypoint:inconnue' });
    expect(w.toasts(a).at(-1)).toBe('Zone inconnue.');
    const middle = zoneCenter(ZONES.find((z) => z.id === 'falaises')!), c = freeSpot(middle.x, middle.z); // à côté de l'arbre, s'il y en a un
    w.say(a, { t: 'use', item: 'waypoint:falaises' });
    expect(w.toasts(a).at(-1)).toBe('Waypoint : Falaises du Sud.');
    w.run(0.05);
    expect(w.me(a).x).toBeCloseTo(c.x, 5); // positions arrondies dans le `state` diffusé
    expect(w.me(a).z).toBeCloseTo(c.z, 5);
    // Cooldown partagé : second waypoint refusé… et la pierre de rappel aussi.
    w.say(a, { t: 'use', item: 'waypoint:marais' });
    expect(w.toasts(a).at(-1)).toBe('Téléportation recharge dans 3 s.');
    const b = w.join('Bob', `${KEY}-b`, profile({ x: 0, z: 40, explored: everywhere, items: { [RECALL_ITEM]: 1 } }));
    players.get(b)!.iframesUntil = w.now() + 60_000;
    w.say(b, { t: 'use', item: 'waypoint:marais' });
    w.say(b, { t: 'use', item: RECALL_ITEM });
    expect(w.toasts(b).at(-1)).toBe('Téléportation recharge dans 3 s.');
    expect(w.last(b, 'welcome').me?.items).toEqual({ [RECALL_ITEM]: 1 }); // pierre non consommée
    w.run(WAYPOINT_COOLDOWN_MS / 1000 + 0.1);
    w.say(b, { t: 'use', item: 'waypoint:falaises' });
    expect(w.toasts(b).at(-1)).toBe('Waypoint : Falaises du Sud.');
  });

  it('combat de foule : l’attaque de base balaie les adjacents à moitié dégât, la compétence frappe toute la zone', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ x: 0, z: 40, level: 5 }));
    const main = w.place('sanglier', 0, 38.5); // cible principale
    const near = w.place('sanglier', 1.2, 38.5); // adjacent : balayage de l'attaque de base
    const far = w.place('sanglier', 5, 38.5); // hors rayon : intact
    const idle = w.place('sanglier', 2.5, 38.5); // au repos dans le rayon de la compétence
    w.say(a, { t: 'attack', ability: 'basic', target: main });
    const dMain = w.dealt(a, main);
    const dNear = w.dealt(a, near);
    expect(dMain).toBeGreaterThan(0);
    expect(dNear).toBeGreaterThan(0);
    expect(dNear).toBeLessThan(dMain); // moitié des dégâts (un crit à moitié reste < plein non-crit)
    expect(dNear).toBeGreaterThan(dMain * 0.25);
    expect(w.dealt(a, far)).toBe(0);
    // Compétence : touche aussi le monstre AU REPOS dans le rayon (avant : seuls les engagentés).
    w.say(a, { t: 'attack', ability: 'skill', target: main });
    expect(w.dealt(a, idle)).toBeGreaterThan(0);
    expect(w.dealt(a, far)).toBe(0);
  });

  it('waypoints : verrouillés tant que la zone elle-même n’est pas explorée à 50 %', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ x: 0, z: 40 })); // exploration vide
    w.say(a, { t: 'use', item: 'waypoint:lisiere' });
    expect(w.toasts(a).at(-1)).toBe('Waypoint verrouillé : explore Lisière de Clairière à 50 %.');
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ x: 0, z: 40 }); // pas bougé
    const dead = w.join('Mort', `${KEY}-d`, profile({ hp: 0, x: 0, z: 40, explored: encodeBits(new Uint8Array(400).fill(255)) }));
    w.say(dead, { t: 'use', item: 'waypoint:lisiere' });
    expect(w.toasts(dead).at(-1)).toBe('Impossible en étant mort.');
  });

  it('raccourcis de terrain : canalisation 1,5 s, téléport au bout jumeau, aucun coût ni déblocage, cooldown partagé', () => {
    const w = makeWorld();
    const everywhere = encodeBits(new Uint8Array(400).fill(255));
    type P = { unlocked: string[]; iframesUntil: number; dx: number; dz: number; lastDamagedAt: number; deadUntil: number; teleportReadyAt: number; gold: number; xp: number; items: Record<string, number> };
    const state = (id: string): P => (w.engine as unknown as { players: Map<string, P> }).players.get(id)!;
    const sc = SHORTCUTS[0];
    const a = w.join('Ana', KEY, profile({ x: sc.a.x, z: sc.a.z, gold: 12, xp: 7, items: { 'potion-soin': 2 }, explored: everywhere }));
    const p = state(a);
    p.iframesUntil = w.now() + 60_000;
    p.unlocked = ['lisiere', 'bois-sombres']; // seules les deux zones du passage sont ouvertes
    const mobId = w.place('sanglier', sc.a.x + 1.5, sc.a.z);
    const mobs = (w.engine as unknown as { mobs: Mob[] }).mobs;
    const mi = mobs.findIndex((m) => m.id === mobId);
    mobs[mi] = { ...mobs[mi], targetId: a, state: 'chase', lastAttack: Number.MAX_SAFE_INTEGER };
    w.say(a, { t: 'use', item: `shortcut:${sc.id}` });
    expect(w.toasts(a).at(-1)).toContain('Franchissement du passage');
    w.run((SHORTCUT_CHANNEL_MS - 200) / 1000);
    expect(w.me(a).x).toBeCloseTo(sc.a.x, 1); // toujours en canalisation
    w.run(0.3);
    expect(w.me(a).x).toBeCloseTo(sc.b.x, 5);
    expect(w.me(a).z).toBeCloseTo(sc.b.z, 5);
    expect(zoneIdAt(ZONES, w.me(a).x, w.me(a).z)).toBe('bois-sombres');
    expect([p.dx, p.dz]).toEqual([0, 0]);
    expect(p.unlocked).toEqual(['lisiere', 'bois-sombres']); // jamais de déverrouillage
    expect([p.gold, p.xp, p.items]).toEqual([12, 7, { 'potion-soin': 2 }]);
    expect(p.teleportReadyAt).toBeGreaterThan(w.now());
    const current = (w.engine as unknown as { mobs: Mob[] }).mobs.find((m) => m.id === mobId)!;
    expect(current.targetId).toBeNull(); // poursuite lâchée
    expect(current.state).not.toBe('chase');
    w.say(a, { t: 'use', item: 'waypoint:lisiere' });
    expect(w.toasts(a).at(-1)).toMatch(/^Téléportation recharge dans \d s\.$/); // cooldown partagé
    // Bidirectionnel : le bout jumeau ramène au point de départ.
    const back = w.join('Retour', `${KEY}-r`, profile({ x: sc.b.x, z: sc.b.z, explored: everywhere }));
    state(back).iframesUntil = w.now() + 60_000;
    state(back).unlocked = ['lisiere', 'bois-sombres'];
    w.say(back, { t: 'use', item: `shortcut:${sc.id}` });
    w.run(1.6);
    expect(w.me(back).x).toBeCloseTo(sc.a.x, 5);
    expect(w.me(back).z).toBeCloseTo(sc.a.z, 5);
  });

  it('raccourcis de terrain : refus autoritaires et annulations sans pénalité', () => {
    const w = makeWorld();
    const everywhere = encodeBits(new Uint8Array(400).fill(255));
    type P = { unlocked: string[]; iframesUntil: number; dx: number; dz: number; lastDamagedAt: number; deadUntil: number; teleportReadyAt: number };
    const state = (id: string): P => (w.engine as unknown as { players: Map<string, P> }).players.get(id)!;
    const sc = SHORTCUTS[0];
    const use = (id: string): void => w.say(id, { t: 'use', item: `shortcut:${sc.id}` });

    // Destination verrouillée : refus et aucune zone débloquée.
    const locked = w.join('Verrou', `${KEY}-l`, profile({ x: sc.a.x, z: sc.a.z }));
    use(locked);
    expect(w.toasts(locked).at(-1)).toBe("Passage verrouillé : débloque d'abord Bois des Ombres.");
    expect(state(locked).unlocked).toEqual(['lisiere']);

    // Portée forgée, mort, combat récent.
    const far = w.join('Loin', `${KEY}-f`, profile({ x: 0, z: 0, explored: everywhere }));
    state(far).unlocked = ['lisiere', 'bois-sombres'];
    use(far);
    expect(w.toasts(far).at(-1)).toBe("Approche-toi d'une entrée du passage.");
    const dead = w.join('Mort', `${KEY}-m`, profile({ hp: 0, x: sc.a.x, z: sc.a.z, explored: everywhere }));
    state(dead).unlocked = ['lisiere', 'bois-sombres'];
    use(dead);
    expect(w.toasts(dead).at(-1)).toBe('Impossible en étant mort.');
    const hurt = w.join('Blessé', `${KEY}-h`, profile({ x: sc.a.x, z: sc.a.z, explored: everywhere }));
    state(hurt).unlocked = ['lisiere', 'bois-sombres'];
    state(hurt).lastDamagedAt = w.now() - 1_000;
    use(hurt);
    expect(w.toasts(hurt).at(-1)).toBe('Combat récent : passage impossible (4 s).');
    expect(state(hurt).teleportReadyAt).toBe(0);

    // Annulation par déplacement, nouvel usage, dégât reçu, mort : aucune téléportation ni pénalité.
    const mover = w.join('Marcheur', `${KEY}-w`, profile({ x: sc.a.x, z: sc.a.z, explored: everywhere }));
    state(mover).unlocked = ['lisiere', 'bois-sombres'];
    state(mover).iframesUntil = w.now() + 60_000;
    use(mover);
    w.run(0.2);
    w.say(mover, { t: 'input', dx: 1, dz: 0, seq: 1 });
    expect(w.toasts(mover).at(-1)).toBe('Passage annulé : déplacement.');
    w.say(mover, { t: 'input', dx: 0, dz: 0, seq: 2 });
    w.run(2);
    expect(w.me(mover).x).toBeLessThan(sc.a.x + 2);
    expect(state(mover).teleportReadyAt).toBe(0);

    const again = w.join('DeuxFois', `${KEY}-t`, profile({ x: sc.a.x, z: sc.a.z, explored: everywhere }));
    state(again).unlocked = ['lisiere', 'bois-sombres'];
    state(again).iframesUntil = w.now() + 60_000;
    use(again);
    w.run(0.2);
    use(again);
    expect(w.toasts(again).at(-1)).toBe('Passage annulé : nouvelle utilisation.');
    w.run(2);
    expect(w.me(again).x).toBeCloseTo(sc.a.x, 1);
    expect(state(again).teleportReadyAt).toBe(0);

    const struck = w.join('Frappé', `${KEY}-s`, profile({ x: sc.a.x, z: sc.a.z, explored: everywhere }));
    state(struck).unlocked = ['lisiere', 'bois-sombres'];
    const boarId = w.place('sanglier', sc.a.x + 1.2, sc.a.z);
    const mobs = (w.engine as unknown as { mobs: Mob[] }).mobs;
    const bi = mobs.findIndex((m) => m.id === boarId);
    mobs[bi] = { ...mobs[bi], targetId: struck, state: 'chase', lastAttack: 0 };
    use(struck);
    w.run(0.2);
    expect(w.toasts(struck).at(-1)).toBe('Passage annulé : dégât reçu.');
    w.run(2);
    expect(w.me(struck).x).not.toBeCloseTo(sc.b.x, 0);

    const dying = w.join('Tombé', `${KEY}-d`, profile({ x: sc.a.x, z: sc.a.z, explored: everywhere }));
    state(dying).unlocked = ['lisiere', 'bois-sombres'];
    state(dying).iframesUntil = w.now() + 60_000;
    use(dying);
    state(dying).deadUntil = w.now() + RESPAWN_MS;
    w.run(0.2);
    expect(w.toasts(dying).at(-1)).toBe('Passage annulé : tu es tombé.');
    expect(w.me(dying).x).toBeCloseTo(sc.a.x, 1);
  });

  it('ciblage : la cible demandée, sinon le monstre déjà en combat avec moi, sinon le plus proche', () => {
    const w = makeWorld();
    // Côtés opposés : le balayage de l'attaque de base (1,8 u) ne peut jamais toucher le voisin paisible.
    const far = w.place('sanglier', -3.2, 38);
    const near = w.place('sanglier', 2.5, 38);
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

  it('compétence : frappe la cible et TOUTE la zone autour d’elle, monstres au repos inclus', () => {
    const w = makeWorld();
    const first = w.place('sanglier', 0, 40);
    const second = w.place('sanglier', 1.5, 40.5); // au repos, 1,6 u de la cible : pris dans la zone
    const a = w.join('Ana', KEY, profile({ x: 0, z: 38 }));
    w.say(a, { t: 'attack', ability: 'skill', target: first });
    expect(w.dealt(a, first)).toBeGreaterThan(0);
    expect(w.dealt(a, second)).toBeGreaterThan(0); // AoE : le monstre au repos est touché aussi
    const before1 = w.dealt(a, first);
    w.say(a, { t: 'attack', ability: 'basic', target: second });
    expect(w.dealt(a, first)).toBeGreaterThan(before1); // balayage : first est adjacent à second (à moitié dégât)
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

  it('combat à plusieurs : XP à la part des dégâts (+10 % à deux), or partagé sans en créer, quête créditée à chacun', () => {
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
    expect(xp(a)).toBe(Math.round(BOAR.xp * (dealt.a / 120) * 1.1));
    expect(xp(b)).toBe(Math.round(BOAR.xp * (dealt.b / 120) * 1.1));
    const pa = w.last(a, 'progress').progress;
    const pb = w.last(b, 'progress').progress;
    expect(pa.gold + pb.gold).toBeGreaterThanOrEqual(1);
    expect(pa.gold + pb.gold).toBeLessThanOrEqual(3); // un seul butin d'or (1 à 3), jamais doublé
    expect((pa.items['defense-sanglier'] ?? 0) + (pb.items['defense-sanglier'] ?? 0)).toBeLessThanOrEqual(1);
    expect([pa.quests[0].progress, pb.quests[0].progress]).toEqual([[1], [1]]);
  });

  it('contributeur mort : sa part d’XP le fait monter de niveau, mais il reste mort à 0 PV jusqu’à sa réapparition', () => {
    const w = makeWorld();
    const boar = w.place('sanglier', 0, 40);
    const a = w.join('Ana', KEY, profile({ xp: xpToNext(1) - 1, hp: 1, x: 0, z: 38.5 }));
    const b = w.join('Bob', `${KEY}-b`, profile({ level: 16, hp: 400, x: 1, z: 38 }));
    w.say(a, { t: 'attack', ability: 'skill', target: boar });
    w.say(a, { t: 'attack', ability: 'basic', target: boar });
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ level: 1, dead: true, hp: 0 }); // la riposte
    for (let i = 0; i < 8 && w.mobs(b).some((m) => m.id === boar); i += 1) { w.say(b, { t: 'attack', ability: 'basic', target: boar }); w.run(0.5); }
    expect(w.me(a)).toMatchObject({ level: 2, maxHp: 120, dead: true, hp: 0 });
    w.run(RESPAWN_MS / 1000);
    expect(w.me(a)).toMatchObject({ level: 2, dead: false, hp: 120 });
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
    expect(w.toasts(hunter).some((t) => t.startsWith(`Ours brun vaincu · +${MOB_TYPES['ours-brun'].xp} XP`))).toBe(true);
    expect(w.last(hunter, 'progress').progress.quests[0].progress).toEqual([1]);
  });

  it('densité : la harde d’une zone suit le nombre de joueurs présents, puis revient à sa base', () => {
    const w = makeWorld();
    const watcher = w.join('Vigie'); // au centre du village, à plus de 15 u de tout monstre
    const boars = (): number => w.mobs(watcher).filter((m) => m.type === 'sanglier').length;
    expect(boars()).toBe(23);
    const crowd = Array.from({ length: 12 }, (_, i) => w.join(`J${i}`, `${KEY}-${i}`, profile({ x: 75, z: 10 })));
    w.run(0.1);
    expect(boars()).toBe(29); // six de plus par passe de 10 s
    w.run(20);
    expect(boars()).toBe(30); // 12 chasseurs × 2,5
    expect(new Set(w.mobs(watcher).map((m) => m.id)).size).toBe(w.mobs(watcher).length);
    for (const id of crowd) w.engine.leave(id, w.now());
    w.run(10);
    expect(boars()).toBe(26); // quatre de moins par passe
    w.run(10);
    expect(boars()).toBe(23);
    w.run(30);
    expect(boars()).toBe(23);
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

  it('frappe lourde d’une élite : annoncée, elle touche tout le monde dans le rayon ; s’écarter ou esquiver l’évite', () => {
    const w = makeWorld();
    const elite = w.place('croc-noir', 0, 40);
    const def = MOB_TYPES['croc-noir'];
    const at = (x: number, z: number): PlayerProfile => profile({ level: 16, hp: 400, x, z });
    const tank = w.join('Tank', `${KEY}-1`, at(0, 38));
    const near = w.join('Proche', `${KEY}-2`, at(4, 40)); // n'a pas frappé, mais dans le rayon
    const dodger = w.join('Esquive', `${KEY}-3`, at(-2, 40));
    const runner = w.join('Fuite', `${KEY}-4`, at(0, 42));
    const beyond = w.join('Dehors', `${KEY}-5`, at(5, 40));
    const eye = w.join('Œil', `${KEY}-6`, at(20, 40), 2);
    expect(w.last(eye, 'welcome').catalog!.mobs.find((m) => m.type === 'croc-noir')!.slam).toBe(def.slam);
    w.say(tank, { t: 'attack', ability: 'basic', target: elite });
    // Fuite part dès l'annonce ; Esquive attend la dernière demi-seconde.
    const windup = (): boolean => w.seen(eye).mobs.get(elite)?.state === 3;
    for (let i = 0; i < 200 && !windup(); i += 1) w.run(0.05);
    expect(windup()).toBe(true);
    expect(w.mobs(tank).find((m) => m.id === elite)!.state).toBe('chase'); // un client v1 ne connaît pas l'état
    const before = w.all(tank, 'damage').length;
    w.say(runner, { t: 'input', dx: 0, dz: 1, seq: 1 });
    w.run(0.9);
    w.say(dodger, { t: 'attack', ability: 'dodge' });
    w.run(0.3);
    const hits = w.all(tank, 'damage').slice(before).flatMap((m) => m.events).filter((e) => e.attacker === elite);
    const slam = Math.round(def.damage * SLAM_POWER);
    expect(hits.map((e) => [e.target, e.amount]).sort()).toEqual([[tank, slam], [near, slam]].sort());
    expect([dodger, runner, beyond].map((id) => w.me(id).hp)).toEqual([400, 400, 400]);
    // Vaincue pendant l'annonce suivante : elle ne frappe plus.
    for (let i = 0; i < SLAM_EVERY_MS / 50 && !windup(); i += 1) w.run(0.05);
    expect(windup()).toBe(true);
    const mobs = (w.engine as unknown as { mobs: Mob[] }).mobs;
    const i = mobs.findIndex((m) => m.id === elite);
    mobs[i] = { ...mobs[i], hp: 1 };
    const hp = w.me(near).hp!;
    w.say(tank, { t: 'attack', ability: 'basic', target: elite });
    w.run(2);
    expect(w.mobs(tank).some((m) => m.id === elite)).toBe(false);
    expect(w.me(near).hp).toBeGreaterThanOrEqual(hp);
  });

  it("meute : un loup gris frappé n'appelle plus de meute, les autres restent au repos", () => {
    const w = makeWorld();
    const wolf = w.place('loup-gris', 0, 40);
    const mate = w.place('loup-gris', 1.5, 41); // proche, mais sans assistance de meute
    const loner = w.place('loup-gris', 6, 40);
    const bear = w.place('ours-brun', -2, 41);
    const a = w.join('Ana', KEY, profile({ level: 6, hp: 200, x: 0, z: 38 }));
    w.say(a, { t: 'attack', ability: 'basic', target: wolf });
    w.run(0.1);
    const state = (id: string): string => w.mobs(a).find((m) => m.id === id)!.state;
    expect([state(wolf), state(mate), state(loner), state(bear)]).toEqual(['chase', 'idle', 'idle', 'idle']);
    // Seul le loup frappé mord : pas d'appel de meute sur le loup gris.
    w.run(2);
    const biters = new Set(w.all(a, 'damage').flatMap((m) => m.events).filter((e) => e.target === a).map((e) => e.attacker));
    expect(biters).toEqual(new Set([wolf]));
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
    expect(bitten % BOAR.damage).toBe(0); // en combat : aucun soin, seulement les coups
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
    const a = w.join('Ana', KEY, profile({ hp: 1, x: boar.x - 1.5, z: boar.z, items: { 'potion-soin': 1 } }));
    w.say(a, { t: 'attack', ability: 'basic' }); // le sanglier riposte : 1 dégât pour 1 PV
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
    expect(welcome.me?.unlocked).toEqual(ZONES.map((z) => z.id));

    // La session joue : un sanglier de plus.
    w.run(0.05);
    w.kill(a, w.boar(a).id);
    const left = w.engine.leave(a, w.now());
    expect(left?.key).toBe(KEY);
    expect(left?.profile).toMatchObject({ v: 1, name: 'Ana', level: 3, xp: 150 + BOAR.xp, at: w.now() });
    expect(left!.profile.gold).toBeGreaterThan(50);
    expect(left!.profile.quests[1]).toMatchObject({ id: 'q-sangliers', progress: [3] });

    // Nouvelle connexion avec le même jeton : tout revient, à travers une sérialisation JSON.
    const b = w.join('Ana', KEY, JSON.parse(JSON.stringify(left!.profile)));
    const again = w.last(b, 'welcome');
    const p = again.players.find((x) => x.id === b)!;
    expect(p).toMatchObject({ level: 3, xp: 150 + BOAR.xp, maxHp: 140, hp: Math.round(left!.profile.hp) });
    expect(p.x).toBeCloseTo(left!.profile.x, 2);
    expect(p.z).toBeCloseTo(left!.profile.z, 2);
    expect(again.me).toMatchObject({ gold: left!.profile.gold, items: left!.profile.items, quests: left!.profile.quests });
    expect(again.me?.unlocked).toEqual(ZONES.map((z) => z.id));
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
    // 950 XP au niveau 2 : convertis en niveaux → niveau 3, le reste gardé.
    expect(welcome.players.find((p) => p.id === id)).toMatchObject({ level: 3, xp: 950 - xpToNext(2), hp: 140, maxHp: 140, x: WORLD_RADIUS, z: -WORLD_RADIUS });
    expect(welcome.me).toEqual({ ...FRESH, dailies: DAILIES, bounty: welcome.me!.bounty, gold: 12, items: { 'potion-soin': 2 }, quests: [{ id: 'q-sangliers', progress: [6], acceptedAt: 1 }] });
    // Équipement d'un profil : absent, illisible ou hors bornes → ramené dans les paliers existants.
    for (const [gear, want] of [[undefined, { weapon: 0, armor: 0 }], ['x', { weapon: 0, armor: 0 }], [{ weapon: 2.9, armor: -4 }, { weapon: 2, armor: 0 }], [{ weapon: 99, armor: 'x' }, { weapon: GEAR.weapon.length, armor: 0 }]] as const) {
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
    // Même règle pour le `me` compact d'une session v2 : [x, z, ackSeq, ackMs, hp, maxHp, level, xp, xpToNext, …].
    const v2 = w.join('Bea', 'cle-de-profil-de-bea', profile({ level: MAX_LEVEL }), 2);
    w.run(0.2); // snapshots v2 à 10 Hz
    expect(w.last(v2, 's').me?.slice(6, 9)).toEqual([MAX_LEVEL, 0, 0]);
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
    const a = w.join('Ana', KEY, profile({ gold: 20, x: -1.8, z: 4.2 }));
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

  it('bot barré par une zone verrouillée : il repasse par le village à pied et finit sa quête, sans être téléporté', () => {
    // Du Ponton des Adieux aux Cabanes du Couchant, la ligne droite bute sur le Marais encore fermé.
    const quests = QUESTS.map((q) => ({ id: q.id, progress: q.objectives.map((o) => (q.id === 'q-route-ouest' ? 0 : o.count)), acceptedAt: T0, ...(q.id !== 'q-route-ouest' && { completedAt: T0 }) }));
    const w = makeWorld({ bots: 1, saved: { v: 2, bots: [{ id: 'b1', profile: profile({ level: 5, hp: maxHpForLevel(5), x: 30, z: 282, quests }), stats: {}, balance: newBotBalance() }] } });
    w.run(150);
    const report = w.engine.report(w.now());
    expect(report.bots[0].quests.find((q) => q.id === 'q-route-ouest')).toMatchObject({ done: true, progress: [1, 1] });
    expect(report.balance.stuck).toBe(0);
  });

  it('bot au bout du contenu : il renaît au niveau 1, ses compteurs cumulés et la vie terminée restent', () => {
    const done = QUESTS.filter((q) => !q.daily).map((q) => ({ id: q.id, progress: q.objectives.map((o) => o.count), acceptedAt: 1, completedAt: 2 }));
    const best = GEAR.armor.length;
    const veteran = profile({ level: MAX_LEVEL, hp: maxHpForLevel(MAX_LEVEL, best), gold: 500, quests: done, gear: { weapon: best, armor: best }, items: { 'bois-de-cerf': 7 } });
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
      { ...veteran, level: MAX_LEVEL - 1, hp: maxHpForLevel(MAX_LEVEL - 1, best) },
      { ...veteran, gear: { weapon: best, armor: best - 1 }, hp: maxHpForLevel(MAX_LEVEL, best - 1) },
      { ...veteran, quests: done.slice(1) },
    ];
    for (const left of unfinished) {
      const other = makeWorld({ bots: 1, saved: bot({ profile: left }) });
      other.run(1);
      expect(other.engine.report(other.now()).balance.lives).toBe(0);
    }
  });

  it.each([
    [4, 'chacun décide tous les 4 ticks, et les décisions sont étalées sur les ticks'],
    [1, 'avec `botDecideTicks: 1` (simulation d’équilibrage), à chaque tick'],
  ])('bots à 20 Hz, cadence %i : %s', (every) => {
    const w = makeWorld({ bots: 8, seed: 3, decide: every === 4 ? undefined : every });
    const eye = w.join('Œil');
    // Un bot ne change de cap qu'à une décision (contourner un obstacle n'en est pas une) : on relève à quels ticks cela arrive.
    const phases = new Map<string, Set<number>>();
    const course = new Map<string, string>();
    const bodies = (w.engine as unknown as { players: Map<string, { dx: number; dz: number }> }).players;
    for (let n = 0; n < 600; n += 1) {
      w.run(0.05);
      const state = w.last(eye, 'state');
      state.players.filter((p) => p.bot).forEach((p, i) => {
        // Décision du bot de rang i au tick T-1 (le tick diffusé est celui d'après le pas) si (T-1+i) % 4 = 0.
        const { dx, dz } = bodies.get(p.id)!, now = `${dx} ${dz}`;
        if (course.has(p.id) && course.get(p.id) !== now) phases.set(p.id, (phases.get(p.id) ?? new Set()).add((state.tick - 1 + i) % 4));
        course.set(p.id, now);
      });
    }
    expect(phases.size).toBe(8); // tous ont tourné au moins une fois en 30 s
    if (every === 4) for (const seen of phases.values()) expect([...seen]).toEqual([0]);
    else expect(new Set([...phases.values()].flatMap((seen) => [...seen])).size).toBe(4); // plus seulement un tick sur 4
  });

  it('option `mobs` (tests de charge) : la harde est répétée jusqu’à l’effectif visé, identifiants uniques', () => {
    const w = makeWorld({ mobs: 400 });
    const ids = w.last(w.join('Ana'), 'welcome').mobs!.map((m) => m.id);
    expect(ids.length).toBeGreaterThanOrEqual(400);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('pas long : les mobs avancent par sous-pas (pas de saut par-dessus la cible, coups à leur cadence)', () => {
    const w = makeWorld();
    const boar = w.place('sanglier', 0, 40);
    const a = w.join('Ana', KEY, profile({ x: 0, z: 37.6 }));
    w.run(0.05);
    w.say(a, { t: 'attack', ability: 'basic' }); // le sanglier riposte : il poursuit Ana
    w.engine.step(w.now(), 2);
    // En un seul pas de 2 s, il sautait 6,2 u (par-dessus Ana) sans frapper. Par sous-pas : il
    // s'arrête à portée (1,9 u) et frappe deux fois, toutes les 1,3 s.
    const me = w.me(a);
    const mob = w.mobs(a).find((m) => m.id === boar)!;
    expect(Math.hypot(mob.x - me.x, mob.z - me.z)).toBeLessThanOrEqual(1.91);
    expect(me.hp).toBe(100 - 2 * BOAR.damage);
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

describe('moteur : réputation d’Edda', () => {
  type RepPlayer = { reputation: number; reputationDay: number };
  const engineOf = (w: ReturnType<typeof makeWorld>) => w.engine as unknown as {
    players: Map<string, RepPlayer>;
    progress(p: RepPlayer): void;
  };

  it('gagne +1 par monstre tué, +5 par quête rendue, +3 par contrat du jour', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ level: 4, hp: 160, items: { 'defense-sanglier': 5 } }));
    const eng = engineOf(w);
    const p = () => eng.players.get(a)!;
    expect(p().reputation).toBe(0);
    // Quête ordinaire : +5.
    w.walk(a, 0, -4.5, 2);
    w.say(a, { t: 'quest', action: 'accept', id: 'q-bienvenue', npc: 'npc-maire' });
    w.walk(a, -1.8, 4.2, 2);
    w.say(a, { t: 'quest', action: 'turnin', id: 'q-bienvenue', npc: 'npc-marchande' });
    expect(p().reputation).toBe(5);
    expect(w.last(a, 'progress').progress.gold).toBe(8);
    // Contrat du jour : +3.
    w.walk(a, 5.5, -6, 2);
    w.say(a, { t: 'quest', action: 'accept', id: 'daily-recolte-lisiere', npc: 'npc-crieuse' });
    w.say(a, { t: 'quest', action: 'turnin', id: 'daily-recolte-lisiere', npc: 'npc-crieuse' });
    expect(p().reputation).toBe(8);
    expect(w.last(a, 'progress').progress.gold).toBe(36);
    // Monstre : +1.
    const boar = w.boar(a);
    w.walk(a, boar.x, boar.z, 6);
    w.kill(a, boar.id);
    expect(p().reputation).toBe(9);
  });

  it('paliers en jeu : remise boutique à 25, bonus d’or et contrat exclusif à 100/200, suivi à la reconnexion', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({
      level: 4, hp: 160, gold: 100, x: 5.5, z: -6, items: { 'defense-sanglier': 13 },
    }));
    const eng = engineOf(w);
    const p = () => eng.players.get(a)!;
    // Palier 2 (25) : potions 10 % moins chères chez Mira.
    p().reputation = 25;
    w.walk(a, -1.8, 4.2, 2);
    w.say(a, { t: 'shop', action: 'buy', item: 'potion-soin', npc: 'npc-marchande' });
    expect(w.toasts(a).at(-1)).not.toBe('Il te faut 12 or.');
    expect(w.last(a, 'progress').progress).toMatchObject({ gold: 89, items: { 'potion-soin': 1, 'defense-sanglier': 13 } });
    // Palier 4 (100) : +5 % d’or sur un contrat du jour (28 → 29), et Défi du jour proposé.
    p().reputation = 100;
    eng.progress(p());
    expect(w.last(a, 'progress').progress.dailies).toContain('daily-defi-edda');
    w.walk(a, 5.5, -6, 2);
    w.say(a, { t: 'quest', action: 'accept', id: 'daily-recolte-lisiere', npc: 'npc-crieuse' });
    w.say(a, { t: 'quest', action: 'turnin', id: 'daily-recolte-lisiere', npc: 'npc-crieuse' });
    expect(w.toasts(a).some((t) => t.includes('+29 or'))).toBe(true);
    expect(p().reputation).toBe(103);
    expect(w.last(a, 'progress').progress.gold).toBe(118);
    // Palier 5 (200) : contrat exclusif « Compagnon d’Edda » proposé, rendu avec le bonus d’or (80 → 84).
    p().reputation = 200;
    eng.progress(p());
    const offers = w.last(a, 'progress').progress.dailies!;
    expect(offers).toContain('daily-defi-edda');
    expect(offers).toContain('daily-compagnon-edda');
    w.say(a, { t: 'quest', action: 'accept', id: 'daily-compagnon-edda', npc: 'npc-crieuse' });
    const afterAccept = w.last(a, 'progress').progress;
    expect(afterAccept.dailies).not.toContain('daily-compagnon-edda');
    expect(afterAccept.quests.find((q) => q.id === 'daily-compagnon-edda')).toMatchObject({ id: 'daily-compagnon-edda', progress: [0] });
    expect(afterAccept.quests.find((q) => q.id === 'daily-compagnon-edda')?.completedAt).toBeUndefined();
    w.say(a, { t: 'quest', action: 'turnin', id: 'daily-compagnon-edda', npc: 'npc-crieuse' });
    expect(w.toasts(a).some((t) => t.includes('+84 or'))).toBe(true);
    expect(w.last(a, 'progress').progress.gold).toBe(202);
    expect(p().reputation).toBe(203);
    // Ré-connexion dans le même processus : la réputation en mémoire suit la clé de profil.
    const left = w.engine.leave(a, w.now())!;
    const b = w.join('Ana', KEY, left.profile);
    expect(engineOf(w).players.get(b)!.reputation).toBe(203);
  });

  it('discours de Mira : débloqué dans le catalogue d’accueil à 25 points de réputation seulement', () => {
    const w = makeWorld();
    const line = 'Avec 25 points de réputation, vos potions coûtent 10 % moins cher chez moi.';
    const mira = (id: string) => w.last(id, 'welcome').catalog!.npcs.find((n) => n.id === 'npc-marchande')!;
    const a = w.join('Ana', KEY);
    const p = engineOf(w).players.get(a)!;
    expect(mira(a).greeting).not.toContain(line);
    p.reputation = 24;
    const l24 = w.engine.leave(a, w.now())!;
    const b = w.join('Ana', KEY, l24.profile);
    expect(mira(b).greeting).not.toContain(line);
    // Ses répliques selon l'histoire du joueur partent avec le catalogue, réputation comprise.
    expect(mira(b).lines).toEqual(NPCS.find((n) => n.id === 'npc-marchande')!.story);
    engineOf(w).players.get(b)!.reputation = 25;
    const l25 = w.engine.leave(b, w.now())!;
    const c = w.join('Ana', KEY, l25.profile);
    const catalog = w.last(c, 'welcome').catalog!;
    expect(catalog.npcs.find((n) => n.id === 'npc-marchande')!.greeting).toContain(line);
    expect(catalog.npcs.find((n) => n.id === 'npc-marchande')!.lines!.every((l) => l.text.endsWith(line))).toBe(true);
    expect(catalog.npcs.find((n) => n.id === 'npc-maire')!.greeting).not.toContain(line);
  });

  it('inactivité : −1 point par jour d’inactivité au passage de minuit UTC', () => {
    const w = makeWorld({ now: Date.UTC(2027, 0, 4, 23, 59, 50) });
    const a = w.join('Ana', KEY);
    const p = engineOf(w).players.get(a)!;
    p.reputation = 50;
    p.reputationDay = Math.floor(w.now() / 86_400_000) - 3;
    w.run(12); // passe minuit : 4 jours écoulés depuis le dernier relevé
    expect(p.reputation).toBe(46);
    expect(p.reputationDay).toBe(Math.floor(w.now() / 86_400_000));
  });
});

describe('journal de collection (moteur)', () => {
  it('welcome contient le journal et un kill débloque la fiche + butin de la Lisière', () => {
    const w = makeWorld({ seed: 1 });
    const id = w.join('Ana', KEY, profile(), 2); // v2 : le journal voyage dans le snapshot s
    const welcome = w.last(id, 'welcome');
    expect(welcome.clog?.zones).toBe(ZONES.length);
    expect(welcome.clog?.entries).toBeGreaterThan(0);

    // Placement du mob AVANT de déplacer le joueur pour que publish() le détecte.
    const mobId = w.place('sanglier', 20.8, 0);

    // Mouvement du joueur hors de l'enceinte du village (rayon sûr = 16) pour pouvoir combattre.
    // Le village a un rayon sûr de 16 ; on bouge vers +X.
    for (let step = 0; step < 80; step += 1) {
      w.say(id, { t: 'input', dx: 0.3, dz: 0, seq: step });
      w.run(0.05);
    }

    // Approche et frappe jusqu'à la mort.
    for (let i = 0; i < 60; i++) { w.say(id, { t: 'attack', ability: 'basic', target: mobId }); w.run(0.3); }
    const updates = w.all(id, 's').filter((m) => m.cl);
    expect(updates.length).toBeGreaterThan(0);
    const last = updates.at(-1)!.cl!;
    expect(last.bestiary['sanglier']?.kills ?? 0).toBeGreaterThan(0);
    expect(last.discovered).toBeGreaterThan(0);
  });

  it('le journal est persisté dans le profil et restauré à la reconnexion', () => {
    const w = makeWorld({ seed: 2 });
    const id = w.join('Ana', KEY, profile());
    // Placement du mob AVANT de déplacer le joueur.
    const mobId = w.place('sanglier', 20.8, 0);
    // Mouvement du joueur hors du village sûr.
    for (let step = 0; step < 80; step += 1) {
      w.say(id, { t: 'input', dx: 0.3, dz: 0, seq: step });
      w.run(0.05);
    }
    for (let i = 0; i < 60; i++) { w.say(id, { t: 'attack', ability: 'basic', target: mobId }); w.run(0.3); }
    const saved = w.engine.leave(id, w.now());
    expect(saved?.profile.collectionLog?.bestiary['sanglier']?.kills ?? 0).toBeGreaterThan(0);
    const id2 = w.join('Ana', KEY, saved?.profile ?? null);
    const clog = w.last(id2, 'welcome').clog!;
    expect(clog.bestiary['sanglier']?.kills ?? 0).toBeGreaterThan(0);
  });
});

describe('rencontres itinérantes : colporteur égaré', () => {
  type EncounterPlayer = {
    x: number; z: number; lastThreatAt: number; items: Record<string, number>;
    encounter?: { id: string; x: number; z: number; expiresAt: number };
  };
  const playerOf = (w: ReturnType<typeof makeWorld>, id: string): EncounterPlayer =>
    (w.engine as unknown as { players: Map<string, EncounterPlayer> }).players.get(id)!;
  const WILD = { x: 60, z: 0 }; // Lisière, hors zone sûre

  it('hors village et hors combat seulement, jamais dans la zone sûre ni en double', () => {
    const w = makeWorld();
    const id = w.join('Ana');
    const p = playerOf(w, id);
    // Village : aucune apparition, même après le délai et un long séjour.
    w.run((ENCOUNTER_SPAWN_MS + 2_000) / 1000);
    expect(p.encounter).toBeUndefined();
    // Hors village mais en combat continu : le colporteur attend le calme.
    Object.assign(p, WILD);
    for (let i = 0; i < 10; i += 1) { p.lastThreatAt = w.now(); w.run(1); }
    expect(p.encounter).toBeUndefined();
    // Combat terminé : après le calme, apparition proche mais hors du village.
    w.run(5.5);
    expect(p.encounter).toMatchObject({ id: ENCOUNTER_NPC.id });
    const e = p.encounter!;
    expect(Math.hypot(e.x - p.x, e.z - p.z)).toBeLessThan(4);
    expect(Math.hypot(e.x, e.z)).toBeGreaterThan(16);
    // Un seul PNJ actif : pas de nouvelle apparition pendant sa durée de vie.
    const expiresAt = e.expiresAt;
    w.run(5);
    expect(p.encounter?.expiresAt).toBe(expiresAt);
    const withEncounter = w.all(id, 'progress').filter((m) => m.progress.encounter);
    expect(withEncounter).toHaveLength(1);
    expect(withEncounter[0].progress.encounter).toMatchObject({ id: ENCOUNTER_NPC.id, name: ENCOUNTER_NPC.name });
  });

  it('interaction unique : récompense une seule fois, plafonnée, puis cooldown par joueur', () => {
    const w = makeWorld();
    const id = w.join('Ana');
    const p = playerOf(w, id);
    Object.assign(p, WILD);
    w.run(ENCOUNTER_SPAWN_MS / 1000 + 1);
    expect(p.encounter?.id).toBe(ENCOUNTER_NPC.id);
    w.say(id, { t: 'encounter', id: ENCOUNTER_NPC.id });
    expect(p.items['potion-soin']).toBe(1);
    expect(p.encounter).toBeUndefined();
    expect(w.last(id, 'progress').progress.encounter).toBeUndefined();
    expect(w.toasts(id).some((t) => t.includes('Colporteur égaré'))).toBe(true);
    // Un second message pour la même rencontre ne redonne rien.
    w.say(id, { t: 'encounter', id: ENCOUNTER_NPC.id });
    expect(p.items['potion-soin']).toBe(1);
    // Pendant le cooldown, aucune réapparition.
    w.run(ENCOUNTER_SPAWN_MS / 1000 + 2);
    expect(p.encounter).toBeUndefined();
    // Cooldown écoulé : nouvelle rencontre ; au plafond de potions, conseil sans objet.
    p.items['potion-soin'] = 2;
    w.run(ENCOUNTER_COOLDOWN_MS / 1000 + 1);
    expect(p.encounter?.id).toBe(ENCOUNTER_NPC.id);
    w.say(id, { t: 'encounter', id: ENCOUNTER_NPC.id });
    expect(p.items['potion-soin']).toBe(2);
    expect(w.toasts(id).some((t) => t.includes('Conseil pour'))).toBe(true);
  });

  it('ignoré : disparaît à l’expiration sans récompense et respecte le cooldown', () => {
    const w = makeWorld();
    const id = w.join('Ana');
    const p = playerOf(w, id);
    Object.assign(p, WILD);
    w.run(ENCOUNTER_SPAWN_MS / 1000 + 1);
    expect(p.encounter).toBeDefined();
    w.run(ENCOUNTER_TTL_MS / 1000 + 1);
    expect(p.encounter).toBeUndefined();
    expect(p.items['potion-soin']).toBeUndefined();
    expect(w.last(id, 'progress').progress.encounter).toBeUndefined();
    expect(w.toasts(id).some((t) => t.includes('repart'))).toBe(true);
    // Le cooldown bloque une réapparition immédiate, même après le délai de calme.
    w.run(ENCOUNTER_SPAWN_MS / 1000 + 2);
    expect(p.encounter).toBeUndefined();
  });

  it('ne se pose jamais dans un obstacle', () => {
    const w = makeWorld();
    const p = playerOf(w, w.join('Ana'));
    const [x, z] = PLANTS.sapin.find((s) => zoneIdAt(ZONES, s[0], s[1]) === 'bois-sombres' && isFree(s[0] + ENCOUNTER_SPAWN_DISTANCE, s[1]))!;
    Object.assign(p, { x: x + ENCOUNTER_SPAWN_DISTANCE, z });
    (w.engine as unknown as { opts: { rng: () => number } }).opts.rng = () => 0.5; // cap tiré : en plein sur l'arbre
    w.run(ENCOUNTER_SPAWN_MS / 1000 + 1);
    expect(Math.hypot(p.encounter!.x - x, p.encounter!.z - z)).toBeGreaterThan(0.5);
    expect(isFree(p.encounter!.x, p.encounter!.z)).toBe(true);
  });

  it('offre déterministe : présent sous le plafond, sinon conseil de zone', () => {
    const gift = encounterOffer('lisiere', {});
    expect(gift).toMatchObject({ kind: 'gift', item: 'potion-soin' });
    expect(gift.text).toContain('Lisière');
    const tip = encounterOffer('lisiere', { 'potion-soin': 2 });
    expect(tip.kind).toBe('tip');
    expect(tip.item).toBeUndefined();
    expect(encounterOffer(null, {}).kind).toBe('tip');
  });
});


describe('primes de chasse de Rowan', () => {
  const ROWAN = { x: 6, z: 4.5 };

  it('offre adaptée au niveau et aux zones déverrouillées, acceptation près de Rowan, une seule active', () => {
    const w = makeWorld();
    expect(w.last(w.join('Zoé', 'cle-zoe', profile({ level: 2 })), 'welcome').me?.bounty).toBeUndefined(); // à partir du niveau 3
    const a = w.join('Ana', KEY, profile({ level: 3 }));
    expect(w.last(a, 'welcome').me?.bounty).toMatchObject({ id: 'prime-lisiere', target: 'sanglier', count: 6, progress: 0, accepted: false, ready: false });
    // Loin de Rowan : refus.
    w.say(a, { t: 'bounty', action: 'accept' });
    expect(w.toasts(a).at(-1)).toBe('Approche-toi de Rowan le chasseur.');
    expect(w.last(a, 'welcome').me?.bounty?.accepted).toBe(false);
    // Près de Rowan : prime acceptée, puis unique prime active.
    w.walk(a, ROWAN.x, ROWAN.z, 2);
    w.say(a, { t: 'bounty', action: 'accept' });
    let pr = w.last(a, 'progress').progress;
    expect(pr.bounty).toMatchObject({ id: 'prime-lisiere', count: 6, progress: 0, accepted: true, ready: false, xp: 85, gold: 20 });
    expect(w.toasts(a).at(-1)).toBe('Prime acceptée : Vaincre des sangliers (0/6).');
    const seq = JSON.stringify(pr.bounty);
    w.say(a, { t: 'bounty', action: 'accept' });
    expect(w.toasts(a).at(-1)).toBe('Tu as déjà une prime en cours.');
    expect(JSON.stringify(w.last(a, 'progress').progress.bounty)).toBe(seq);
    // Les contrats d'Edda restent proposés en parallèle.
    expect(pr.dailies).toEqual(DAILIES);
    // Niveau 16 : prime des Crêtes uniquement si la zone est déverrouillée.
    const high = w.join('Bob', 'cle-bob', profile({ level: 16, xp: 0 }));
    expect(w.last(high, 'welcome').me?.bounty).toBeUndefined();
  });

  it('progression : seul le type demandé compte, remise près de Rowan, récompense unique et reprise possible', () => {
    const w = makeWorld({ seed: 3 });
    const a = w.join('Ana', KEY, profile({ level: 4, xp: 0, gear: { weapon: 5, armor: 5 }, x: ROWAN.x, z: ROWAN.z }));
    w.run(0.05);
    w.say(a, { t: 'bounty', action: 'accept' });
    expect(w.last(a, 'progress').progress.bounty).toMatchObject({ id: 'prime-lisiere', accepted: true, progress: 0 });
    // Un loup gris tué ne progresse pas.
    const wolf = w.place('loup-gris', 20.8, 0);
    w.kill(a, wolf);
    expect(w.last(a, 'progress').progress.bounty?.progress).toBe(0);
    // Six sangliers : progression plafonnée et prime prête.
    const boars = Array.from({ length: 6 }, (_, i) => w.place('sanglier', 20.8, 4 + i * 2));
    for (const id of boars) w.kill(a, id);
    let pr = w.last(a, 'progress').progress;
    expect(pr.bounty).toMatchObject({ id: 'prime-lisiere', progress: 6, ready: true, accepted: true });
    expect(w.toasts(a).some((t) => t.includes('Prime prête'))).toBe(true);
    // Rendre loin de Rowan : refus, aucune récompense.
    const beforeGold = pr.gold;
    w.say(a, { t: 'bounty', action: 'turnin' });
    expect(w.toasts(a).at(-1)).toBe('Approche-toi de Rowan le chasseur.');
    expect(w.last(a, 'progress').progress.gold).toBe(beforeGold);
    // Rendre près de Rowan : +20 or et +85 XP, une seule fois.
    w.walk(a, ROWAN.x, ROWAN.z, 2);
    const state = (w.engine as unknown as { players: Map<string, { xp: number; level: number }> }).players;
    const beforeXp = state.get(a)!.xp, beforeLevel = state.get(a)!.level;
    w.say(a, { t: 'bounty', action: 'turnin' });
    pr = w.last(a, 'progress').progress;
    expect(pr.gold).toBe(beforeGold + 20);
    const after = state.get(a)!;
    expect(after.xp + (after.level > beforeLevel ? xpToNext(beforeLevel) : 0)).toBe(beforeXp + 85);
    expect(pr.bounty).toMatchObject({ accepted: false, progress: 0, id: 'prime-lisiere' });
    expect(w.toasts(a).at(-1)).toBe('Prime rendue : Vaincre des sangliers · +85 XP · +20 or.');
    w.say(a, { t: 'bounty', action: 'turnin' });
    expect(w.toasts(a).at(-1)).toBe('Aucune prime active.');
    expect(w.last(a, 'progress').progress.gold).toBe(pr.gold);
    // Nouvelle prime possible (répétable).
    w.say(a, { t: 'bounty', action: 'accept' });
    expect(w.last(a, 'progress').progress.bounty).toMatchObject({ id: 'prime-lisiere', accepted: true, progress: 0 });
  }, 30_000);

  it('abandon : réinitialise et applique un délai anti-abus avant de reprendre', () => {
    const w = makeWorld();
    const a = w.join('Ana', KEY, profile({ level: 3, x: ROWAN.x, z: ROWAN.z }));
    w.say(a, { t: 'bounty', action: 'accept' });
    w.walk(a, ROWAN.x + 12, ROWAN.z, 3);
    w.say(a, { t: 'bounty', action: 'abandon' }); // depuis le journal, n'importe où
    let pr = w.last(a, 'progress').progress;
    expect(pr.bounty).toMatchObject({ accepted: false, progress: 0, readyAt: w.now() + 60_000 });
    expect(w.toasts(a).at(-1)).toContain('Prime abandonnée');
    w.walk(a, ROWAN.x, ROWAN.z, 3);
    w.say(a, { t: 'bounty', action: 'accept' });
    expect(w.toasts(a).at(-1)).toMatch(/^Nouvelle prime disponible dans 5\d s\.$/);
    expect(w.last(a, 'progress').progress.bounty?.accepted).toBe(false);
    w.run(60.05);
    w.say(a, { t: 'bounty', action: 'accept' });
    expect(w.last(a, 'progress').progress.bounty).toMatchObject({ accepted: true, progress: 0 });
    // Action inconnue sans effet.
    w.say(a, { t: 'bounty', action: 'jeter' });
    expect(w.last(a, 'progress').progress.bounty?.accepted).toBe(true);
  });

  it('persistance : prime active, progression et délai survivent à la reconnexion et aux profils douteux', () => {
    const w = makeWorld({ seed: 4 });
    const a = w.join('Ana', KEY, profile({ level: 4, gear: { weapon: 5, armor: 5 }, x: ROWAN.x, z: ROWAN.z }));
    w.run(0.05);
    w.say(a, { t: 'bounty', action: 'accept' });
    const boar = w.place('sanglier', 20.8, 0);
    w.kill(a, boar);
    expect(w.last(a, 'progress').progress.bounty?.progress).toBe(1);
    const left = w.engine.leave(a, w.now())!;
    expect(left.profile.bounty).toMatchObject({ id: 'prime-lisiere', progress: 1 });
    const b = w.join('Ana', KEY, JSON.parse(JSON.stringify(left.profile)));
    expect(w.last(b, 'welcome').me?.bounty).toMatchObject({ id: 'prime-lisiere', progress: 1, accepted: true });
    // Abandon puis reconnexion : le délai est conservé.
    w.walk(b, ROWAN.x, ROWAN.z, 2);
    w.say(b, { t: 'bounty', action: 'abandon' });
    const saved = w.engine.leave(b, w.now())!;
    expect(saved.profile.bounty).toBeUndefined();
    expect(saved.profile.bountyReadyAt).toBeGreaterThan(w.now());
    const c = w.join('Ana', KEY, saved.profile);
    expect(w.last(c, 'welcome').me?.bounty).toMatchObject({ accepted: false, progress: 0 });
    expect(w.last(c, 'welcome').me?.bounty?.readyAt).toBe(saved.profile.bountyReadyAt);
    // Un délai aberrant (horloge déréglée) est ramené à une minute au plus.
    const far = w.join('Dora', 'cle-dora', { ...profile({ level: 3 }), bountyReadyAt: w.now() + 1e12 });
    expect(w.last(far, 'welcome').me?.bounty?.readyAt).toBe(w.now() + 60_000);
    // Profil avec prime inconnue ou progression aberrante : nettoyé sans plantage.
    const bad = w.join('Bob', 'cle-bob', { ...profile({ level: 3 }), bounty: { id: 'prime-inconnue', progress: 99 }, bountySeq: 'x', bountyReadyAt: -5 });
    expect(w.last(bad, 'welcome').me?.bounty).toMatchObject({ id: 'prime-lisiere', accepted: false, progress: 0 });
    const clamp = w.join('Carl', 'cle-carl', { ...profile({ level: 2 }), bounty: { id: 'prime-lisiere', progress: 999, acceptedAt: w.now() } });
    expect(w.last(clamp, 'welcome').me?.bounty).toMatchObject({ id: 'prime-lisiere', progress: 6, accepted: true, ready: true });
  }, 30_000);
});

describe('moteur : Jardin de Clairière', () => {
  type GardenPlayer = { x: number; z: number; deadUntil: number; gold: number; items: Record<string, number>; garden: { plot: { seed: string; day: number } | null; unlocked: string[]; herbarium: string[]; lastHarvestDay: number | null } };
  const eng = (w: ReturnType<typeof makeWorld>) => w.engine as unknown as { players: Map<string, GardenPlayer> };
  const atSylvie = (w: ReturnType<typeof makeWorld>, id: string) => {
    const p = eng(w).players.get(id)!;
    return Object.assign(p, beside('npc-jardiniere'));
  };

  it('achat, plantation, refus, récolte au jour UTC suivant et persistance', () => {
    const w = makeWorld({ now: Date.UTC(2027, 0, 4, 22, 0, 0) });
    const id = w.join('Ana', KEY, profile({ gold: 200 }));
    expect(w.last(id, 'welcome').catalog!.garden).toHaveLength(7);
    expect(w.last(id, 'welcome').me!.garden).toBeUndefined(); // jardin vide : aucun champ sur le fil

    // Distance : aucune action tant que le joueur est loin de Sylvie.
    w.say(id, { t: 'shop', action: 'seed', seed: 'graine-prairie' });
    expect(w.toasts(id).at(-1)).toBe('Approche-toi de Sylvie la jardinière.');
    expect(eng(w).players.get(id)!.gold).toBe(200);

    const p = atSylvie(w, id);
    w.say(id, { t: 'shop', action: 'seed', seed: 'graine-prairie' });
    expect(p.gold).toBe(175);
    expect(p.items['graine-prairie']).toBe(1);
    expect(w.last(id, 'progress').progress.gold).toBe(175);

    w.say(id, { t: 'shop', action: 'plant', seed: 'prairie' });
    expect(p.gold).toBe(175);
    expect(p.items['graine-prairie']).toBeUndefined();
    expect(p.garden.plot).toEqual({ seed: 'prairie', day: Math.floor(Date.UTC(2027, 0, 4, 22) / 86_400_000) });
    w.say(id, { t: 'shop', action: 'plant', seed: 'prairie' });
    expect(w.toasts(id)).toContain('Ta parcelle est déjà plantée.');
    w.say(id, { t: 'shop', action: 'harvest' });
    expect(w.toasts(id)).toContain('La fleur pousse encore : reviens demain.');

    // Reconnexion après sauvegarde : la parcelle « pousse encore » survit.
    const left = w.engine.leave(id, w.now())!;
    expect(left.profile.garden?.plot?.seed).toBe('prairie');
    const w2 = makeWorld({ now: Date.UTC(2027, 0, 5, 0, 1, 0) });
    const id2 = w2.join('Ana', KEY, left.profile);
    const p2 = atSylvie(w2, id2);
    expect(p2.garden.plot?.seed).toBe('prairie');
    w2.say(id2, { t: 'shop', action: 'harvest' });
    expect(p2.garden.herbarium).toEqual(['prairie']);
    expect(p2.garden.plot).toBeNull();
    expect(p2.items['fleur-prairie']).toBe(1);
    expect(p2.gold).toBe(175); // aucune récompense en or ni XP
    w2.say(id2, { t: 'shop', action: 'harvest' });
    expect(w2.toasts(id2)).toContain('Ta parcelle est vide.');
    expect(p2.items['fleur-prairie']).toBe(1);
  });

  it('déblocage par panier, achat de la variété et refus si mort', () => {
    const w = makeWorld({ now: Date.UTC(2027, 0, 4, 22, 0, 0) });
    const id = w.join('Ana', KEY, profile({ gold: 100, items: { 'croc-de-loup': 4 } }));
    const p = atSylvie(w, id);
    w.say(id, { t: 'shop', action: 'unlock-seed', seed: 'bois' });
    expect(w.toasts(id).at(-1)).toContain('Il te manque');
    expect(p.items['croc-de-loup']).toBe(4);
    expect(p.garden.unlocked).toEqual(['prairie']);

    p.items['croc-de-loup'] = 7;
    w.say(id, { t: 'shop', action: 'unlock-seed', seed: 'bois' });
    expect(p.items['croc-de-loup']).toBe(2);
    expect(p.garden.unlocked).toContain('bois');
    w.say(id, { t: 'shop', action: 'unlock-seed', seed: 'bois' });
    expect(w.toasts(id).at(-1)).toBe('Variété déjà débloquée.');

    w.say(id, { t: 'shop', action: 'buy', item: 'graine-bois', npc: 'npc-jardiniere' });
    expect(p.gold).toBe(65);
    expect(p.items['graine-bois']).toBe(1);
    p.deadUntil = w.now() + 5000;
    w.say(id, { t: 'shop', action: 'plant', seed: 'bois' });
    expect(p.garden.plot).toBeNull();
    expect(p.items['graine-bois']).toBe(1);
  });
});


describe('foyer personnel (moteur)', () => {
  it('construit une pièce puis un meuble via use foyer:build, débite exactement et expose home dans progress', () => {
    const w = makeWorld();
    const id = w.join('Ana', KEY, profile({ level: 5, gold: 500, items: { 'defense-sanglier': 20 } }));
    const welcome = w.last(id, 'welcome');
    expect(welcome.catalog?.home?.rooms.length).toBe(4);
    expect(welcome.catalog?.home?.furniture.length).toBeGreaterThanOrEqual(8);
    expect(welcome.me?.home).toEqual({ rooms: [], furniture: [] });

    w.say(id, { t: 'use', item: 'foyer:build:halte' });
    let p = w.last(id, 'progress').progress;
    expect(p.gold).toBe(440);
    expect(p.items['defense-sanglier']).toBe(14);
    expect(p.home).toEqual({ rooms: ['halte'], furniture: [] });

    w.say(id, { t: 'use', item: 'foyer:build:lit-de-paille' });
    const before = w.all(id, 'progress').length;
    p = w.last(id, 'progress').progress;
    expect(p.gold).toBe(415);
    expect(p.items['defense-sanglier']).toBe(10);
    expect(p.home).toEqual({ rooms: ['halte'], furniture: ['lit-de-paille'] });

    // Doublon, action inconnue, niveau insuffisant : refusés sans mutation ni nouveau progress.
    w.say(id, { t: 'use', item: 'foyer:build:lit-de-paille' });
    w.say(id, { t: 'use', item: 'foyer:delete:halte' });
    w.say(id, { t: 'use', item: 'foyer:build:inconnu' });
    w.say(id, { t: 'use', item: 'foyer:build:atelier' });
    expect(w.all(id, 'progress').length).toBe(before);
    expect(w.toasts(id)).toContain('Déjà construit.');
    expect(w.toasts(id)).toContain('Action de foyer inconnue.');
    expect(w.toasts(id)).toContain('Élément de foyer inconnu.');
    expect(w.toasts(id)).toContain('Niveau 6 requis.');
    const last = w.last(id, 'progress').progress;
    expect(last.gold).toBe(415);
    expect(last.items['defense-sanglier']).toBe(10);
  });

  it('foyer persisté dans le profil et restauré ; un ancien profil sans home reste lisible', () => {
    const w = makeWorld();
    const id = w.join('Ana', KEY, profile({ level: 5, gold: 500, items: { 'defense-sanglier': 20 } }));
    w.say(id, { t: 'use', item: 'foyer:build:halte' });
    w.say(id, { t: 'use', item: 'foyer:build:lit-de-paille' });
    const left = w.engine.leave(id, w.now())!;
    expect(left.profile.home).toEqual({ rooms: ['halte'], furniture: ['lit-de-paille'] });

    // Redémarrage : le nouveau moteur relit le profil sauvegardé (JSON).
    const w2 = makeWorld();
    const again = w2.join('Ana', KEY, JSON.parse(JSON.stringify(left.profile)));
    expect(w2.last(again, 'welcome').me?.home).toEqual({ rooms: ['halte'], furniture: ['lit-de-paille'] });

    // Ancien profil (sans champ home) : foyer vide, aucune exception.
    const old = profile({ level: 3 });
    const legacy = w2.join('Ancien', `${KEY}-old`, old);
    expect(w2.last(legacy, 'welcome').me?.home).toEqual({ rooms: [], furniture: [] });
  });

  it('refusé en étant mort', () => {
    const w = makeWorld();
    const id = w.join('Ana', KEY, profile({ hp: 0, level: 5, gold: 500, items: { 'defense-sanglier': 20 } }));
    w.say(id, { t: 'use', item: 'foyer:build:halte' });
    expect(w.toasts(id)).toContain('Impossible en étant mort.');
    expect(w.all(id, 'progress')).toEqual([]);
  });
});
