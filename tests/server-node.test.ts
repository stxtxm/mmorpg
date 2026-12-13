import { afterEach, beforeAll, describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket, type ClientOptions } from 'ws';
import { profileQueue, startServer, type ServerOptions } from '../server/src/server';

// Adaptateur Node : garde-fous réseau et sauvegardes sur disque, avec de vraies sockets
// sur un port libre choisi par le système (les règles du jeu sont dans tests/engine.test.ts).

type Server = Awaited<ReturnType<typeof startServer>>;
type Message = { t: string; [k: string]: any };

const servers: Server[] = [];
const dirs: string[] = [];
const TOKEN = 'jeton_de-test_0123456789ab';
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function start(opts: Partial<ServerOptions> = {}): Promise<Server> {
  const server = await startServer({ port: 0, bots: 0, ...opts });
  servers.push(server);
  return server;
}

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mmorpg-test-'));
  dirs.push(dir);
  return dir;
}

/** Ouvre une socket (et dit `hello` si demandé) ; `closed` donne le code et la raison de fermeture. */
function open(port: number, hello?: { name: string; token?: string }, options?: ClientOptions) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, options);
  const messages: Message[] = [];
  const waiters: Array<() => void> = [];
  ws.on('error', () => { /* 'close' suit */ });
  ws.on('message', (d) => {
    messages.push(JSON.parse(d.toString()) as Message);
    for (const wake of waiters.splice(0)) wake();
  });
  if (hello) ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', ...hello })));
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
  });
  /** Dernier message du type demandé, une fois qu'il satisfait `ok` (déjà reçu ou à venir). */
  async function until(t: string, ok: (m: Message) => boolean = () => true): Promise<Message> {
    for (;;) {
      const m = messages.findLast((x) => x.t === t);
      if (m && ok(m)) return m;
      await new Promise<void>((r) => waiters.push(r));
    }
  }
  return { ws, closed, until, messages };
}

beforeAll(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('serveur Node : garde-fous réseau', () => {
  it('une socket n’entre dans le monde qu’à son hello (client hérité sans jeton compris)', async () => {
    const { port } = await start();
    const mute = open(port); // sonde : connectée, jamais de hello
    const legacy = open(port, { name: 'Hérité' });
    const welcome = await legacy.until('welcome');
    expect(welcome.players.map((p: { name: string }) => p.name)).toEqual(['Hérité']);
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json() as { ok: boolean; players: number };
    expect(health).toMatchObject({ ok: true, players: 1 });
    expect(mute.messages).toEqual([]);
    mute.ws.close();
    legacy.ws.close();
  });

  it('/bots/report et /health : rapport gardé 1 s (une rafale ne recalcule rien), puis rafraîchi', async () => {
    const { port } = await start();
    const report = async (): Promise<{ at: number; world: { players: number } }> => (await fetch(`http://127.0.0.1:${port}/bots/report`)).json() as never;
    const first = await report();
    expect(first.world.players).toBe(0);
    await open(port, { name: 'Ana' }).until('welcome');
    // Dans la seconde : même instantané, alors qu'un joueur vient d'entrer.
    expect(await report()).toEqual(first);
    expect(await (await fetch(`http://127.0.0.1:${port}/health`)).json()).toMatchObject({ ok: true, players: 0 });
    await delay(1050);
    const later = await report();
    expect(later.at).toBeGreaterThan(first.at);
    expect(later.world.players).toBe(1);
  });

  it('pas de hello dans le délai : socket fermée (1008)', async () => {
    const { port } = await start({ helloTimeoutMs: 300 });
    const mute = open(port);
    const polite = open(port, { name: 'Ana' });
    expect(await mute.closed).toEqual({ code: 1008, reason: 'hello attendu' });
    await delay(120);
    expect(polite.ws.readyState).toBe(WebSocket.OPEN);
    polite.ws.close();
  });

  it('plafond de connexions : au-delà, fermeture immédiate 1013 « Serveur plein »', async () => {
    const { port } = await start({ maxPlayers: 1 });
    const first = open(port, { name: 'Ana' });
    await first.until('welcome');
    expect(await open(port, { name: 'Bob' }).closed).toEqual({ code: 1013, reason: 'Serveur plein' });
    first.ws.close();
    await first.closed;
    const next = open(port, { name: 'Zoé' }); // la place libérée est reprise
    expect((await next.until('welcome')).players.length).toBe(1);
    next.ws.close();
  });

  it('message de plus de 4096 octets : connexion fermée (1009)', async () => {
    const { port } = await start();
    const c = open(port, { name: 'Ana' });
    await c.until('welcome');
    c.ws.send(JSON.stringify({ t: 'chat', text: 'x'.repeat(5000) }));
    expect((await c.closed).code).toBe(1009);
  });

  it('battement de cœur : une socket qui ne répond plus au ping est coupée, les autres restent', async () => {
    const { port } = await start({ heartbeatMs: 150 });
    const dead = open(port, { name: 'Muet' }, { autoPong: false });
    const live = open(port, { name: 'Ana' });
    expect((await dead.closed).code).toBe(1006); // coupure sèche côté serveur
    await delay(400);
    expect(live.ws.readyState).toBe(WebSocket.OPEN);
    live.ws.close();
  });
});

describe('serveur Node : persistance par jeton', () => {
  it('profil écrit à la déconnexion (clé = SHA-256 du jeton), restauré après un redémarrage', async () => {
    const dir = dataDir();
    const first = await start({ dataDir: dir });
    const a = open(first.port, { name: 'Ana', token: TOKEN });
    const id = (await a.until('welcome')).id as string;
    a.ws.send(JSON.stringify({ t: 'input', dx: 1, dz: 0, seq: 1 }));
    const x = (await a.until('state', (s) => s.players[0].x > 1)).players[0].x as number;
    a.ws.close();
    await a.closed;
    const file = join(dir, 'players', `${sha256(TOKEN)}.json`);
    for (let i = 0; i < 50 && !existsSync(file); i += 1) await delay(20);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { v: number; name: string; x: number };
    expect(saved).toMatchObject({ v: 1, name: 'Ana' });
    expect(saved.x).toBeGreaterThanOrEqual(x - 0.01); // `state` arrondit à 0,01 ; le profil garde la position exacte

    await servers.pop()!.close(); // arrêt propre : le monde est sauvegardé
    expect(JSON.parse(readFileSync(join(dir, 'world.json'), 'utf8'))).toMatchObject({ v: 2, bots: [] });
    // Ni le jeton ni un fichier temporaire ne traînent sur le disque.
    const files = [join(dir, 'world.json'), ...readdirSync(join(dir, 'players')).map((f) => join(dir, 'players', f))];
    expect(files.map((f) => f.slice(dir.length + 1)).sort()).toEqual([`players/${sha256(TOKEN)}.json`, 'world.json']);
    for (const f of files) expect(readFileSync(f, 'utf8')).not.toContain(TOKEN);

    const second = await start({ dataDir: dir });
    const b = open(second.port, { name: 'Ana', token: TOKEN });
    const welcome = await b.until('welcome');
    expect(welcome.id).not.toBe(undefined);
    expect(welcome.players.find((p: { id: string }) => p.id === welcome.id).x).toBeCloseTo(saved.x, 1);
    expect(JSON.stringify(b.messages)).not.toContain(TOKEN);
    expect(id).toBe('p1');
    b.ws.close();
  });

  it('sauvegardes périodiques étalées : quelques profils par tick, jamais un état ancien par-dessus l’état final', () => {
    const written: Array<[string, unknown]> = [];
    const q = profileQueue((key, profile) => written.push([key, profile]), 2);
    for (const key of ['a', 'b', 'c', 'd', 'e']) q.later(key, `${key}1`);
    q.later('a', 'a2'); // modifié de nouveau avant d'être écrit : seul le dernier état compte
    q.drain();
    expect(written).toEqual([['a', 'a2'], ['b', 'b1']]);
    // Déconnexion de « d » : son état final est écrit tout de suite, l'ancien en attente est abandonné.
    q.now('d', 'd-final');
    q.drain();
    q.drain();
    q.drain();
    expect(written).toEqual([['a', 'a2'], ['b', 'b1'], ['d', 'd-final'], ['c', 'c1'], ['e', 'e1']]);
  });

  it('même jeton sur une seconde connexion : la première est fermée avec le code 4001', async () => {
    const { port } = await start();
    const a = open(port, { name: 'Ana', token: TOKEN });
    await a.until('welcome');
    const b = open(port, { name: 'Ana', token: TOKEN });
    expect(await a.closed).toEqual({ code: 4001, reason: 'Connecté ailleurs' });
    const welcome = await b.until('welcome');
    expect(welcome.players.length).toBe(1);
    b.ws.close();
  });

  it('profil illisible (≠ absent) : connexion refusée (1011), sauvegarde laissée intacte', async () => {
    const dir = dataDir();
    const { port } = await start({ dataDir: dir });
    const file = join(dir, 'players', `${sha256(TOKEN)}.json`);
    mkdirSync(file); // un dossier à la place du fichier : la lecture échoue sans que le profil soit « absent »
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = open(port, { name: 'Ana', token: TOKEN });
    expect(await c.closed).toEqual({ code: 1011, reason: 'Profil indisponible' });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    expect(statSync(file).isDirectory()).toBe(true);
  });
});
