import { describe, it, expect } from 'vitest';
import { GameEngine, type EngineHost, type PlayerProfile } from '../server/src/engine';
import { LEADERBOARD_MAX, type LeaderboardEntry, type ServerToClient } from '../server/src/protocol';
import { QUESTS, type QuestState } from '../server/src/gameplay';
import { leaderboardHtml } from '../client/src/leaderboard';

const T0 = 1_700_000_000_000;
const NAME_QUESTS = QUESTS.filter((q) => !q.daily);

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function world(bots: number) {
  const inbox = new Map<string, ServerToClient[]>();
  const host: EngineHost = {
    send(id, data) {
      const list = inbox.get(id) ?? [];
      inbox.set(id, list);
      list.push(JSON.parse(data) as ServerToClient);
    },
  };
  const engine = new GameEngine(host, { server: 'node', bots, bossEnabled: false, rng: seeded(3), now: T0 });
  return {
    engine,
    join(name: string, key: string | undefined, profile: unknown, v?: number): string {
      return engine.join({ name, key, v }, profile, T0);
    },
    say(id: string, msg: unknown): void { engine.message(id, JSON.stringify(msg), T0); },
    all(id: string): ServerToClient[] { return inbox.get(id) ?? []; },
    leaderboard(id: string): Extract<ServerToClient, { t: 'leaderboard' }> {
      const msg = inbox.get(id)?.findLast((m): m is Extract<ServerToClient, { t: 'leaderboard' }> => m.t === 'leaderboard');
      if (!msg) throw new Error('aucun message leaderboard');
      return msg;
    },
  };
}

function profile(over: Partial<PlayerProfile> = {}): PlayerProfile {
  return { v: 1, name: 'Ana', level: 1, xp: 0, hp: 100, gold: 0, items: {}, quests: [], explored: '', x: 0, z: 0, at: 0, ...over };
}

function done(index: number): QuestState {
  const def = NAME_QUESTS[index];
  return { id: def.id, progress: def.objectives.map((o) => o.count), acceptedAt: T0, completedAt: T0 + 1 };
}

function active(index: number): QuestState {
  const def = NAME_QUESTS[index];
  return { id: def.id, progress: def.objectives.map(() => 0), acceptedAt: T0 };
}

describe('tableau d\'honneur : vue moteur', () => {
  it('trie niveau décroissant, XP décroissante puis nom ; marque « vous » et compte les quêtes rendues', () => {
    const w = world(1); // Bot-Aria, niveau 1, 0 XP
    const ana = w.join('Ana', 'cle-secrete-ana', profile({ level: 5, xp: 10, quests: [done(0), done(1), active(2)] }));
    const bob = w.join('Bob', 'cle-secrete-bob', profile({ level: 5, xp: 20 }));
    w.join('Carl', 'cle-secrete-carl', profile({ level: 7, xp: 0 }));
    const zed = w.join('Zed', 'cle-secrete-zed', profile({ level: 1, xp: 0 }));
    const ada = w.join('Ada', 'cle-secrete-ada', profile({ level: 1, xp: 0 }));

    w.say(ana, { t: 'leaderboard' });
    const msg = w.leaderboard(ana);
    expect(msg.online).toBe(6); // 1 bot + 5 humains
    expect(msg.entries.map((e) => e.name)).toEqual(['Carl', 'Bob', 'Ana', 'Ada', 'Bot-Aria', 'Zed']);
    expect(msg.entries.map((e) => e.level)).toEqual([7, 5, 5, 1, 1, 1]);
    expect(msg.entries.find((e) => e.name === 'Ana')).toEqual({ name: 'Ana', level: 5, xp: 10, quests: 2, me: true });
    expect(msg.entries.filter((e) => e.me).map((e) => e.name)).toEqual(['Ana']);
    expect(msg.entries.find((e) => e.name === 'Bob')?.quests).toBe(0);

    // Chaque destinataire a sa propre marque « vous ».
    w.say(bob, { t: 'leaderboard' });
    expect(w.leaderboard(bob).entries.filter((e) => e.me).map((e) => e.name)).toEqual(['Bob']);

    // Aucune donnée sensible ni identifiant interne dans le payload.
    const raw = JSON.stringify(w.all(ana));
    for (const secret of ['cle-secrete-ana', 'cle-secrete-bob', 'cle-secrete-carl', 'cle-secrete-zed', 'cle-secrete-ada']) {
      expect(raw).not.toContain(secret);
    }
    for (const e of msg.entries) {
      expect(Object.keys(e).every((k) => ['name', 'level', 'xp', 'quests', 'me'].includes(k))).toBe(true);
      expect(JSON.stringify(e)).not.toMatch(/"(id|key|token)"/);
    }
  });

  it('borne à 20 entrées et garde toujours le joueur local, même hors du top 20', () => {
    const w = world(2); // Bot-Aria, Bot-Borin niveau 1
    const local = w.join('Local', 'cle-locale', profile({ level: 1, xp: 0 }));
    for (let i = 0; i < 22; i += 1) {
      w.join(`Joueur${String(i).padStart(2, '0')}`, `cle-${i}`, profile({ level: 10, xp: 1000 + i }));
    }
    w.say(local, { t: 'leaderboard' });
    const msg = w.leaderboard(local);
    expect(LEADERBOARD_MAX).toBe(20);
    expect(msg.entries).toHaveLength(20);
    expect(msg.online).toBe(25); // 2 bots + 1 local + 22 joueurs
    expect(msg.entries.filter((e) => e.me).map((e) => e.name)).toEqual(['Local']);
    expect(msg.entries.at(-1)).toEqual({ name: 'Local', level: 1, xp: 0, quests: 0, me: true });
    // Tri conservé sur les 19 premières places.
    const levels = msg.entries.map((e) => e.level);
    expect(levels.slice(0, 19).every((lv) => lv === 10)).toBe(true);
    expect(msg.entries[0].xp).toBeGreaterThan(msg.entries[1].xp);
  });

  it('le tableau d\'honneur est une réponse à la demande, pas un diff global', () => {
    const w = world(1);
    const ana = w.join('Ana', undefined, profile());
    const bob = w.join('Bob', undefined, profile());
    expect(w.all(ana).some((m) => m.t === 'leaderboard')).toBe(false);
    w.say(ana, { t: 'leaderboard' });
    expect(w.all(ana).some((m) => m.t === 'leaderboard')).toBe(true);
    expect(w.all(bob).some((m) => m.t === 'leaderboard')).toBe(false);
  });
});

describe('tableau d\'honneur : rendu client accessible', () => {
  const entries: LeaderboardEntry[] = [
    { name: 'Ana <script>', level: 7, xp: 120, quests: 3 },
    { name: 'Bob', level: 5, xp: 40, quests: 1, me: true },
  ];

  it('affiche nom, niveau, quêtes rendues, XP et la marque « vous »', () => {
    const html = leaderboardHtml({ entries, online: 2 });
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Tableau d\'honneur, 2 aventuriers en ligne"');
    expect(html).toContain('Ana &lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Niveau 7 · 3 quêtes rendues');
    expect(html).toContain('Niveau 5 · 1 quête rendue');
    expect(html).toContain('board-you">vous</span>');
    expect(html.match(/board-you/g)).toHaveLength(1);
    expect(html).toContain('board-row me');
    expect(html).toContain('120 XP');
  });

  it('couvre chargement, liste vide et total en ligne supérieur au top affiché', () => {
    expect(leaderboardHtml(null)).toContain('Chargement du tableau d\'honneur');
    expect(leaderboardHtml({ entries: [], online: 0 })).toContain('Aucun aventurier en ligne');
    const big = leaderboardHtml({ entries, online: 25 });
    expect(big).toContain('Tableau d\'honneur, 25 aventuriers en ligne');
    expect(big).toContain('25 en ligne, 2 affichés');
    expect(big).not.toMatch(/token|cle-|key"/i);
  });
});
