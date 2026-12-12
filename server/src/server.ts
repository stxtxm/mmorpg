// Adaptateur Node du moteur de jeu (engine.ts) : transport ws + HTTP, horloge, fichiers.
// Aucune règle de jeu ici : sockets, tick 20 Hz, sauvegardes et garde-fous réseau (le serveur
// est exposable sur Internet). Perf : perMessageDeflate=false, skipUTF8Validation.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { GameEngine } from './engine.js';
import { SPEED, TICK_HZ, WORLD_RADIUS } from './movement.js';

/** Boss désactivé volontairement (décision propriétaire 2026-12-12) : code testé, prêt à être réactivé. */
const BOSS_ENABLED = false;
/** Taille maximale d'une trame entrante (octets) : même borne que le moteur. */
const MAX_PAYLOAD = 4096;
/** Cadence des sauvegardes (profils modifiés + monde) et du journal des bots. */
const SAVE_EVERY_MS = 60_000;
/** Profils écrits par tick : 1 000 profils modifiés sont écrits en 25 s, sans bloquer la boucle. */
const SAVES_PER_TICK = 2;

export interface ServerOptions {
  port: number;
  bots: number;
  /** Dossier des sauvegardes (profils + monde). Absent : mémoire seule, rien n'est écrit. */
  dataDir?: string;
  /** Plafond de connexions simultanées (au-delà : fermeture 1013). */
  maxPlayers?: number;
  /** Délai accordé à une socket pour envoyer `hello`. */
  helloTimeoutMs?: number;
  /** Période du battement de cœur ws : ping, puis coupure des sockets restées muettes. */
  heartbeatMs?: number;
  /** Tests de charge : nombre de monstres visé (cf. `EngineOptions.mobs`). */
  mobs?: number;
}

/** Sauvegardes JSON : un fichier par nom sous `dir`, ou en mémoire si `dir` est absent. */
function openStore(dir?: string): { read(name: string): unknown; write(name: string, value: unknown): void } {
  // shortcut: sans DATA_DIR les profils restent en mémoire jusqu'à l'arrêt (un par jeton vu) ; définir DATA_DIR en production.
  const memory = new Map<string, string>();
  if (dir) mkdirSync(join(dir, 'players'), { recursive: true });
  return {
    read(name) {
      let text = memory.get(name);
      if (dir) {
        try {
          text = readFileSync(join(dir, `${name}.json`), 'utf8');
        } catch (error) {
          // Illisible n'est pas absent : repartir d'un état neuf écraserait la sauvegarde.
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
      if (text === undefined) return null;
      try {
        return JSON.parse(text);
      } catch {
        return null; // corrompu : le moteur repart d'un état neuf
      }
    },
    write(name, value) {
      const text = JSON.stringify(value);
      if (!dir) { memory.set(name, text); return; }
      const file = join(dir, `${name}.json`);
      try {
        // Écriture atomique : un arrêt brutal laisse l'ancien fichier intact, jamais un fichier tronqué.
        // shortcut: écritures synchrones sans fsync, étalées par `profileQueue` (0,1 à 0,3 ms par profil mesuré) ; passer à fs/promises si le disque est lent au point qu'une écriture bloque le tick.
        writeFileSync(`${file}.tmp`, text);
        renameSync(`${file}.tmp`, file);
      } catch (error) {
        console.error(`[server] sauvegarde impossible (${name})`, error);
      }
    },
  };
}

/**
 * File d'écriture des profils : dernier état par clé, vidée par petits lots (un lot par tick).
 * Écrire 300 profils d'un coup bloquait la boucle de 28 à 94 ms (docs/PERF_SYNC.md).
 */
export function profileQueue(write: (key: string, profile: unknown) => void, perDrain = SAVES_PER_TICK) {
  const pending = new Map<string, unknown>();
  return {
    /** Sauvegarde périodique : écrite à un prochain `drain`. */
    later(key: string, profile: unknown): void { pending.set(key, profile); },
    /** Sauvegarde finale (déconnexion, arrêt) : écrite tout de suite ; un état plus ancien en attente est abandonné. */
    now(key: string, profile: unknown): void { pending.delete(key); write(key, profile); },
    drain(): void {
      let n = 0;
      for (const [key, profile] of pending) {
        if (n === perDrain) break;
        pending.delete(key);
        write(key, profile);
        n += 1;
      }
    },
  };
}

export async function startServer(opts: ServerOptions): Promise<{ port: number; close(): Promise<void> }> {
  const maxPlayers = opts.maxPlayers ?? 1000;
  const store = openStore(opts.dataDir);
  const sockets = new Map<string, WebSocket>();
  const engine = new GameEngine({
    send(id, data) {
      const ws = sockets.get(id);
      if (ws?.readyState === WebSocket.OPEN) ws.send(data);
    },
    close(id, code, reason) {
      const ws = sockets.get(id);
      sockets.delete(id); // son événement 'close' ne doit plus toucher au moteur
      ws?.close(code, reason);
    },
    log(level, msg) { console[level === 'warn' ? 'warn' : 'log'](msg); },
  }, { server: 'node', bots: opts.bots, bossEnabled: BOSS_ENABLED, rng: Math.random, now: Date.now(), mobs: opts.mobs }, store.read('world'));

  const profiles = profileQueue((key, profile) => store.write(`players/${key}`, profile));
  const saveProfile = (saved: { key: string; profile: unknown } | null): void => {
    if (saved) profiles.now(saved.key, saved.profile);
  };

  // -------------------------------------------------------------------------
  // HTTP : rapport des bots + santé, puis WebSocket sur le même port
  // -------------------------------------------------------------------------
  // Ces routes sont publiques : le rapport sérialisé est gardé 1 s, une rafale de requêtes ne recalcule rien.
  let cached = { at: 0, report: '', health: '' };
  const snapshot = (): typeof cached => {
    const now = Date.now();
    if (now - cached.at >= 1000) {
      const report = engine.report(now);
      const { uptimeMs, world } = report;
      cached = { at: now, report: JSON.stringify(report), health: JSON.stringify({ ok: true, uptimeMs, players: world.players, mobs: world.mobs }) };
    }
    return cached;
  };
  const http = createServer((req, res) => {
    if (req.url?.startsWith('/bots/report')) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(snapshot().report);
      return;
    }
    if (req.url?.startsWith('/health')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(snapshot().health);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('MMORPG server: WebSocket requis (/bots/report pour les stats des bots).');
  });

  const wss = new WebSocketServer({ server: http, perMessageDeflate: false, skipUTF8Validation: true, maxPayload: MAX_PAYLOAD });
  wss.on('error', (err) => console.error('[server] WSS error', err));

  /** Sockets ayant répondu au dernier ping (battement de cœur). */
  const alive = new WeakSet<WebSocket>();

  wss.on('connection', (ws: WebSocket) => {
    ws.on('error', () => { /* 'close' suivra */ });
    if (wss.clients.size > maxPlayers) { ws.close(1013, 'Serveur plein'); return; }
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));

    // Une socket n'entre dans le monde qu'à son `hello` : une sonde ou un robot muet n'y apparaît jamais.
    let id = '';
    const helloTimer = setTimeout(() => ws.close(1008, 'hello attendu'), opts.helloTimeoutMs ?? 10_000);
    ws.on('message', (data) => {
      const raw = data.toString();
      if (id) { engine.message(id, raw, Date.now()); return; }
      const hello = GameEngine.parseHello(raw);
      if (!hello) return;
      clearTimeout(helloTimer);
      // Clé de sauvegarde = SHA-256 du jeton : le jeton lui-même n'est ni stocké ni journalisé.
      const key = hello.token ? createHash('sha256').update(hello.token).digest('hex') : undefined;
      let profile: unknown = null;
      try {
        if (key) profile = store.read(`players/${key}`);
      } catch (error) {
        console.error('[server] profil illisible', error);
        ws.close(1011, 'Profil indisponible'); // le client réessaiera ; son profil reste intact
        return;
      }
      id = engine.newId();
      sockets.set(id, ws);
      engine.join({ name: hello.name, key, v: hello.v }, profile, Date.now(), id);
      console.log(`[server] + ${id} (${sockets.size} en ligne)`);
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (sockets.get(id) !== ws) return; // jamais entrée, ou session reprise ailleurs (4001)
      sockets.delete(id);
      saveProfile(engine.leave(id, Date.now()));
      console.log(`[server] - ${id} (${sockets.size} en ligne)`);
    });
  });

  // -------------------------------------------------------------------------
  // Horloges : tick autoritaire, battement de cœur, sauvegardes
  // -------------------------------------------------------------------------
  const ticker = setInterval(() => {
    const t0 = performance.now();
    engine.step(Date.now());
    profiles.drain();
    engine.recordTick(performance.now() - t0);
  }, 1000 / TICK_HZ);

  // Connexions mortes (réseau coupé sans fermeture) : coupées au ping suivant resté sans réponse.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) { ws.terminate(); continue; }
      alive.delete(ws);
      ws.ping();
    }
  }, opts.heartbeatMs ?? 30_000);

  const saver = setInterval(() => {
    const now = Date.now();
    for (const { key, profile } of engine.takeDirtyProfiles(now)) profiles.later(key, profile);
    store.write('world', engine.save(now));
    // Stats des bots dans les logs (même sans workflow) ; quelques bots suffisent à suivre la session.
    const { bots, anomalies } = engine.report(now);
    if (bots.length === 0) return;
    const line = bots.slice(0, 6).map((b) => `${b.name} niv ${b.level} · ${b.kills} kills · ${b.questsDone} quêtes · ${b.gold} or`).join(' | ');
    console.log(`[bots] ${line}${bots.length > 6 ? ` | … ${bots.length} bots` : ''} · anomalies ${anomalies.length}`);
  }, SAVE_EVERY_MS);

  /** Arrêt propre : profils des joueurs connectés et monde sauvegardés AVANT de fermer les sockets. */
  function close(): Promise<void> {
    for (const timer of [ticker, heartbeat, saver]) clearInterval(timer);
    const now = Date.now();
    const ids = [...sockets.keys()];
    sockets.clear(); // plus personne à prévenir des départs
    for (const id of ids) saveProfile(engine.leave(id, now));
    store.write('world', engine.save(now));
    for (const ws of wss.clients) ws.close(1001, 'Arrêt du serveur');
    return new Promise((resolve) => { wss.close(() => http.close(() => resolve())); });
  }

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(opts.port, () => {
      http.off('error', reject);
      http.on('error', (err) => console.error('[server] HTTP error', err));
      const { port } = http.address() as AddressInfo;
      console.log(`[server] WebSocket autoritaire sur :${port} (tick ${TICK_HZ} Hz, monde ±${WORLD_RADIUS}, speed ${SPEED}, bots ${opts.bots}, boss ${BOSS_ENABLED ? 'actif' : 'désactivé'}, sauvegardes ${opts.dataDir ?? 'en mémoire'})`);
      resolve({ port, close });
    });
  });
}
