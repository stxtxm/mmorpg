import { describe, it, expect } from 'vitest';
import { GameEngine, type EngineHost, type PlayerProfile } from '../server/src/engine';
import type { MobView, ServerPlayer, ServerToClient } from '../server/src/protocol';
import { WORLD_RADIUS } from '../server/src/movement';
import { RESPAWN_MS } from '../server/src/combat';
import { encodeBits, zoneIdAt } from '../server/src/zones';
import { ZONES } from '../server/src/gameplay';

// Moteur de jeu partagé (Node + Cloudflare) : testé sans socket, avec un hôte factice,
// une horloge factice et un hasard à graine. Toute la logique de jeu passe par ici.

type Msg<T extends ServerToClient['t']> = Extract<ServerToClient, { t: T }>;

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const KEY = 'cle-de-profil-de-test';

function makeWorld(opts: { bots?: number; seed?: number; saved?: unknown; boss?: boolean; mobs?: number } = {}) {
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
  let now = 1_700_000_000_000;
  let seq = 0;
  const engine = new GameEngine(host, { server: 'node', bots: opts.bots ?? 0, bossEnabled: opts.boss ?? false, rng: seeded(opts.seed ?? 7), now, mobs: opts.mobs }, opts.saved);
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
    expect(welcome.me).toEqual({ gold: 0, items: {}, quests: [], unlocked: ['lisiere'] });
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
    // Plein ouest, droit sur les Landes de Brume (verrouillées tant que le bois n'est pas exploré).
    for (const id of [locked, explorer]) w.say(id, { t: 'input', dx: -1, dz: 0, seq: 1 });
    w.run(12);
    const entered = (id: string): boolean => w.all(id, 'state')
      .some((s) => s.players.some((p) => p.id === id && zoneIdAt(ZONES, p.x, p.z) === 'landes'));
    expect(entered(explorer)).toBe(true);
    expect(entered(locked)).toBe(false);
  });
});

/** Point sans aucun monstre en vue (zone d'intérêt vide) : on y observe un client v2 sans bruit de fond. */
function quietSpot(w: ReturnType<typeof makeWorld>): { x: number; z: number } {
  const probe = w.join('Sonde');
  const mobs = w.mobs(probe);
  w.engine.leave(probe, w.now());
  let best = { x: 0, z: 0, d: 0 };
  for (let x = 60; x <= 90; x += 10) {
    for (let z = -70; z <= 70; z += 10) {
      const d = Math.min(...mobs.map((m) => Math.hypot(m.x - x, m.z - (z - 16))));
      if (d > best.d) best = { x, z, d };
    }
  }
  // Rayon de sortie (52 u) + errance et poursuite des monstres : si le monde se remplit, ces tests sont à revoir.
  expect(best.d).toBeGreaterThan(70);
  return best;
}

describe('moteur : protocole v2 (zone d’intérêt, delta, 10 Hz)', () => {
  it('négociation : welcome v2 (soi seul, `online`, sans mobs) ; v1 et v2 dans le même monde', () => {
    const w = makeWorld();
    const old = w.join('Vieux');
    const neo = w.join('Neo', undefined, null, 2);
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

  it('zone d’intérêt : entrée à 45 u, sortie à 52 u (hystérésis), centrée 16 u devant le joueur', () => {
    const w = makeWorld();
    const spot = quietSpot(w);
    const eye = w.join('Œil', 'cle-oeil', profile(spot), 2);
    const cz = spot.z - 16; // centre de sa zone d'intérêt
    const bob = w.join('Bob', 'cle-bob', profile({ x: spot.x - 60, z: cz }));
    w.run(0.2);
    expect(w.seen(eye).players.size).toBe(0);
    w.walk(bob, spot.x - 47, cz);
    expect(w.seen(eye).players.has(bob)).toBe(false);
    w.walk(bob, spot.x - 44, cz);
    w.run(0.1);
    expect(w.seen(eye).players.get(bob)).toMatchObject({ name: 'Bob', hp: 100 });
    expect(w.seen(eye).players.get(bob)!.x).toBeCloseTo(spot.x - 44, 0);
    // Entre 45 et 52 u : toujours suivi (pas de clignotement à la frontière).
    w.walk(bob, spot.x - 50, cz);
    w.run(0.1);
    expect(w.seen(eye).players.get(bob)!.x).toBeCloseTo(spot.x - 50, 0);
    w.walk(bob, spot.x - 53, cz);
    w.run(0.1);
    expect(w.seen(eye).players.has(bob)).toBe(false);
    // Le disque est décalé vers −Z (la caméra regarde par là) : 55 u devant est vu, 35 u derrière non.
    const ahead = w.join('Devant', 'cle-devant', profile({ x: spot.x, z: spot.z - 55 }));
    const behind = w.join('Derrière', 'cle-derriere', profile({ x: spot.x, z: spot.z + 35 }));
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
    // 60 joueurs alignés à 0,5 u d'intervalle depuis le centre de sa zone d'intérêt.
    const row = Array.from({ length: 60 }, (_, i) => w.join(`J${i}`, `cle-j${i}`, profile({ x: spot.x - 0.5 * (i + 1), z: spot.z - 16 })));
    w.run(0.2);
    expect([...w.seen(eye).players.keys()].sort()).toEqual(row.slice(0, 48).sort());
    // À peine plus proche que le plus lointain suivi (23,5 u contre 24) : pas de va-et-vient.
    const meh = w.join('Bof', 'cle-bof', profile({ x: spot.x, z: spot.z - 16 + 23.5 }));
    // Tout proche : il prend la place du plus lointain en moins d'une seconde.
    const close = w.join('Proche', 'cle-proche', profile({ x: spot.x, z: spot.z - 16.2 }));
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

  it('plafond en foule : 40 monstres suivis, les plus proches du centre de la zone d’intérêt d’abord', () => {
    const w = makeWorld({ mobs: 800 });
    const scout = w.join('Éclaireur'); // session v1 : reçoit toute la harde
    const at = w.boar(scout);
    const eye = w.join('Œil', 'cle-oeil', profile({ x: at.x, z: at.z }), 2);
    w.run(0.1);
    const d = (m: { x: number; z: number }): number => Math.hypot(m.x - at.x, m.z - (at.z - 16));
    const seen = w.seen(eye).mobs;
    const inRange = w.mobs(scout).filter((m) => d(m) <= 45);
    expect(inRange.length).toBeGreaterThan(60);
    expect(seen.size).toBe(40);
    const farthestSeen = Math.max(...[...seen.values()].map(d));
    const nearestUnseen = Math.min(...inRange.filter((m) => !seen.has(m.id)).map(d));
    // Les monstres errent entre l'admission et la lecture : 1 u de marge.
    expect(farthestSeen).toBeLessThanOrEqual(nearestUnseen + 1);
  });

  it('champs lents : renvoyés quand ils changent (montée de niveau), et seulement alors', () => {
    const w = makeWorld();
    const hunter = w.join('Chasseur', 'cle-c', profile({ xp: 90 }));
    const boar = w.boar(hunter);
    const eye = w.join('Œil', 'cle-oeil', profile({ x: boar.x + 8, z: boar.z }), 2);
    w.walk(hunter, boar.x, boar.z, 2.4);
    expect(w.seen(eye).players.get(hunter)).toMatchObject({ name: 'Chasseur', level: 1, maxHp: 100 });
    w.kill(hunter, boar.id); // +20 XP : niveau 2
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
    expect(w.seen(eye).mobs.get(boar.id)).toMatchObject({ type: 'sanglier', level: 2, maxHp: 36, hp: 36 });
    w.kill(hunter, boar.id);
    w.run(0.1);
    const death = w.all(eye, 's').find((m) => m.mg?.includes(boar.id))!;
    expect(death.m?.find((e) => e[0] === boar.id)?.[3]).toBe(0);
    expect(w.seen(eye).mobs.has(boar.id)).toBe(false);
    // Dégâts du combat : reçus par le témoin proche, avec l'attaquant, la cible et l'index de capacité.
    const hits = w.all(eye, 's').flatMap((m) => m.d ?? []);
    expect(hits.some((d) => d[0] === hunter && d[1] === boar.id && d[2] > 0 && d[4] === 0)).toBe(true);
    w.run(13); // réapparition du sanglier (12 s)
    expect(w.seen(eye).mobs.get(boar.id)).toMatchObject({ type: 'sanglier', hp: 36, state: 0 });
  });

  it('dégâts v2 : filtrés par la distance ; les siens dès le tick, ceux des autres (24 au plus) avec le snapshot', () => {
    const w = makeWorld({ boss: true });
    const nearBoss = profile({ x: 31.8 + 5, z: 31.8 }); // à portée du boss (activé pour ce test)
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
    expect(hits.length).toBeGreaterThanOrEqual(3); // 36 PV, 10 par coup (16 en critique)
    expect(hits.reduce((sum, e) => sum + e.amount, 0)).toBe(36);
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
    expect(w.last(a, 'progress').progress.items).toEqual({});
    w.run(0.05);
    expect(w.me(a).hp).toBe(90);
    w.say(a, { t: 'use', item: 'potion-soin' });
    expect(w.toasts(a).at(-1)).toBe('Aucune potion de soin.');
    w.say(a, { t: 'use', item: 'lettre-du-maire' });
    expect(w.toasts(a).at(-1)).toBe('Objet inutilisable.');
  });

  it('mort puis réapparition : le serveur seul décide', () => {
    const w = makeWorld();
    const scout = w.join('Éclaireur');
    const boar = w.boar(scout);
    const a = w.join('Ana', KEY, profile({ hp: 5, x: boar.x - 1.5, z: boar.z }));
    w.say(a, { t: 'attack', ability: 'basic' }); // le sanglier riposte : 7 dégâts pour 5 PV
    w.run(0.05);
    expect(w.me(a)).toMatchObject({ dead: true, hp: 0 });
    expect(w.me(a).respawnIn).toBeGreaterThan(RESPAWN_MS - 200);
    const at = { x: w.me(a).x, z: w.me(a).z };
    // Mort : ni déplacement, ni attaque.
    w.say(a, { t: 'input', dx: 1, dz: 0, seq: 1 });
    w.say(a, { t: 'attack', ability: 'basic' });
    const hitsBefore = w.all(a, 'damage').length;
    w.run(2);
    expect(w.me(a)).toMatchObject({ dead: true, x: at.x, z: at.z });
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
    expect(welcome.me?.unlocked).toEqual(['lisiere', 'bois-sombres', 'landes', 'falaises']);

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
    expect(again.me?.unlocked).toEqual(['lisiere', 'bois-sombres', 'landes', 'falaises']);
    expect(w.engine.leave(b, w.now())?.profile).toEqual({ ...left!.profile, at: w.now() });
  });

  it('profil corrompu ou de version inconnue : joueur neuf, sans plantage', () => {
    const w = makeWorld();
    const corrupt: unknown[] = [
      'texte', 42, [], { v: 2, ...profile() }, { ...profile(), level: 'haut' }, { ...profile(), level: 1e9 },
      { ...profile(), xp: -5 }, { ...profile(), gold: Number.NaN }, { ...profile(), items: null }, { ...profile(), quests: 'x' },
      { ...profile(), x: null },
    ];
    for (const bad of corrupt) {
      const id = w.join('Ana', undefined, bad);
      expect(w.last(id, 'welcome').players.find((p) => p.id === id), JSON.stringify(bad)).toMatchObject({ level: 1, xp: 0, hp: 100, x: 0, z: 0 });
      expect(w.last(id, 'welcome').me).toEqual({ gold: 0, items: {}, quests: [], unlocked: ['lisiere'] });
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
    // 950 XP au niveau 2 (seuil 200) : convertis en niveaux → niveau 5, 50 XP.
    expect(welcome.players.find((p) => p.id === id)).toMatchObject({ level: 5, xp: 50, hp: 180, maxHp: 180, x: WORLD_RADIUS, z: -WORLD_RADIUS });
    expect(welcome.me).toEqual({ gold: 12, items: { 'potion-soin': 2 }, quests: [{ id: 'q-sangliers', progress: [6], acceptedAt: 1 }], unlocked: ['lisiere'] });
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
  const REPORT_KEYS = ['anomalies', 'at', 'bots', 'combat', 'coverage', 'economy', 'perf', 'server', 'signals', 'tick', 'uptimeMs', 'world'];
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
  }, 60_000);

  it('bots à 20 Hz : chacun décide tous les 4 ticks, et les décisions sont étalées sur les ticks', () => {
    const w = makeWorld({ bots: 8, seed: 3 });
    const eye = w.join('Œil');
    // Un bot ne change de direction (`rot`) qu'à une décision : on relève à quels ticks cela arrive.
    const phases = new Map<string, Set<number>>();
    const rot = new Map<string, number>();
    for (let n = 0; n < 600; n += 1) {
      w.run(0.05);
      const state = w.last(eye, 'state');
      state.players.filter((p) => p.bot).forEach((p, i) => {
        // Décision du bot de rang i au tick T-1 (le tick diffusé est celui d'après le pas) si (T-1+i) % 4 = 0.
        if (rot.has(p.id) && rot.get(p.id) !== p.rot) phases.set(p.id, (phases.get(p.id) ?? new Set()).add((state.tick - 1 + i) % 4));
        rot.set(p.id, p.rot);
      });
    }
    expect(phases.size).toBe(8); // tous ont tourné au moins une fois en 30 s
    for (const seen of phases.values()) expect([...seen]).toEqual([0]);
  });

  it('option `mobs` (tests de charge) : la harde est répétée jusqu’à l’effectif visé, identifiants uniques', () => {
    const w = makeWorld({ mobs: 400 });
    const ids = w.last(w.join('Ana'), 'welcome').mobs!.map((m) => m.id);
    expect(ids.length).toBeGreaterThanOrEqual(400);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('pas long : les mobs avancent par sous-pas (pas de saut par-dessus la cible, coups à leur cadence)', () => {
    const w = makeWorld();
    const a = w.join('Ana');
    const boar = w.boar(a);
    w.walk(a, boar.x, boar.z, 2.4);
    w.say(a, { t: 'attack', ability: 'basic' }); // le sanglier riposte : il poursuit Ana
    w.engine.step(w.now(), 2);
    // En un seul pas de 2 s, il sautait 6,2 u (par-dessus Ana) sans frapper. Par sous-pas : il
    // s'arrête à portée (1,9 u) et frappe deux fois (7 PV, toutes les 1,3 s).
    const me = w.me(a);
    const mob = w.mobs(a).find((m) => m.id === boar.id)!;
    expect(Math.hypot(mob.x - me.x, mob.z - me.z)).toBeLessThanOrEqual(1.91);
    expect(me.hp).toBe(100 - 14);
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
    for (let i = 0; i < 60; i += 1) restored.step(now + 5000 + i * 2000, 2);
    expect(restored.report(now + 125_000).anomalies.filter((a) => a.severity === 'critical')).toEqual([]);
  }, 60_000);

  it('sauvegarde du monde absente ou corrompue : monde neuf', () => {
    for (const bad of [undefined, null, 'x', 7, { v: 2 }, { v: 1, bots: 'x', anomalies: 3, tick: 'a', nextId: -4 }, { v: 1, bots: [null, { id: 'b1', profile: 'x' }] }]) {
      const w = makeWorld({ bots: 2, saved: bad });
      const report = w.engine.report(w.now());
      expect(report.bots.map((b) => b.level), JSON.stringify(bad)).toEqual([1, 1]);
      expect(report.tick).toBe(0);
      expect(w.join('Ana')).toBe('p1');
    }
  });
});
