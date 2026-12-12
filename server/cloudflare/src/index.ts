// Cloudflare Worker + Durable Object — adaptateur du moteur de jeu (engine.ts), MÊME protocole
// que le serveur Node. Un DO « GameRoom » = un monde partagé ; aucune règle de jeu ici.
// - Le moteur vit EN MÉMOIRE. Les sockets hibernables ne portent qu'un attachement minimal
//   (id, clé de profil, nom) : de quoi ré-inscrire les joueurs si le DO est recréé.
// - Avec un humain : boucle `setInterval` 20 Hz en mémoire, sans alarme ni écriture par tick ;
//   une alarme « chien de garde » toutes les 30 s relance la boucle et cadence les sauvegardes.
// - Sans humain : alarme à 0,5 Hz en continu pour les bots (budget du quota : lifecycle.ts).
// Déploiement : wrangler deploy (cf. wrangler.toml). Secrets/vars CF : PAS dans le repo.

import { DurableObject } from 'cloudflare:workers';
import { GameEngine, sanitizeName } from './engine.js';
import {
  BOTS_SIM_MS, BOTS_TICK_HZ, HUMAN_TICK_HZ, MAX_PLAYERS, SAVE_EVERY_MS,
  countQuota, helloExpired, isPipelinePingTime, isWorldLive, legacyWorldSave, nextAlarmDelayMs,
  type QuotaGauge,
} from './lifecycle.js';

export interface Env {
  GAME: DurableObjectNamespace<GameRoom>;
  /** Jeton GitHub optionnel (Actions : lecture et écriture) : active le rappel du pipeline (4 fois par jour). */
  GITHUB_DISPATCH_TOKEN?: string;
}

const BOT_COUNT = 3;
/** Boss désactivé volontairement (décision propriétaire 2026-12-12) : code testé, prêt à être réactivé. */
const BOSS_ENABLED = false;
/** Dépôt du pipeline AI : `bots.yml` y décide lui-même ce qu'il faut relancer. */
const GITHUB_PIPELINE_REPO = 'stxtxm/mmorpg';

/** Attachement d'une socket : joueur en jeu (`v` : version de protocole de son `hello`), ou date d'arrivée tant qu'elle n'a pas dit `hello`. */
type Attach = { id: string; key?: string; name: string; v?: number } | { since: number };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** Clé de sauvegarde d'un personnage : SHA-256 du jeton (le jeton n'est ni stocké ni journalisé). */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Isole les erreurs du DO : on renvoie un JSON actionnable au lieu d'un opaque « error code: 1101 ». */
async function forwardToRoom(env: Env, room: string, request: Request): Promise<Response> {
  try {
    return await env.GAME.get(env.GAME.idFromName(room)).fetch(request);
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: 'durable_object_unavailable',
      detail: String(error instanceof Error ? error.message : error),
      hint: 'Vérifier le quota Cloudflare (100 000 requêtes et 100 000 écritures DO par jour).',
    }, 503);
  }
}

/**
 * Rappel du pipeline GitHub : les runs planifiés de GitHub Actions sont souvent abandonnés,
 * alors que le cron Cloudflare est fiable. Un appel d'API par rappel (4 par jour), sans
 * toucher au Durable Object ; ne lève jamais.
 */
async function pingGithubPipeline(token: string): Promise<void> {
  const url = `https://api.github.com/repos/${GITHUB_PIPELINE_REPO}/actions/workflows/bots.yml/dispatches`;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'mmorpg-socket' },
        body: JSON.stringify({ ref: 'master' }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return;
      console.error(`rappel pipeline GitHub : HTTP ${res.status}`);
      // 4xx : la configuration est à corriger, réessayer ne servirait à rien.
      if (res.status < 500) return;
    } catch (error) {
      console.error('rappel pipeline GitHub : échec réseau', error);
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const upgrade = request.headers.get('Upgrade') === 'websocket';
    if (!upgrade) {
      // Rapport des bots consultable sans WebSocket (stats, progression, anomalies).
      // Important : cette lecture est PASSIVE, elle ne réveille pas la simulation.
      if (url.pathname.startsWith('/bots/report') || url.searchParams.get('report') === '1') {
        return forwardToRoom(env, url.searchParams.get('room') ?? 'world', request);
      }
      if (url.pathname.startsWith('/health')) {
        return jsonResponse({ ok: true, worker: 'cloudflare' });
      }
      if (url.pathname === '/' || url.pathname === '') return new Response('MMORPG socket — WebSocket requis. /bots/report pour les stats des bots.', { status: 426 });
      return new Response('MMORPG socket — WebSocket requis.', { status: 426 });
    }
    return forwardToRoom(env, url.searchParams.get('room') ?? 'world', request);
  },

  /**
   * Cron horaire : les bots tournent en continu à 0,5 Hz (cf. lifecycle.ts,
   * budget quota), donc plus besoin de fenêtre bornée — l'appel simulate
   * horaire est conservé au cas où le DO aurait été évicté sans alarme.
   * Quatre fois par jour (05, 11, 17 et 23 h UTC), il relance aussi le pipeline GitHub si un
   * jeton est configuré.
   */
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    try {
      const request = new Request(`https://do.internal/bots/simulate?ms=${BOTS_SIM_MS}`, { method: 'POST' });
      await env.GAME.get(env.GAME.idFromName('world')).fetch(request);
    } catch (error) {
      console.error('simulation bots cron: échec', error);
    }
    if (env.GITHUB_DISPATCH_TOKEN && isPipelinePingTime(controller.scheduledTime)) {
      await pingGithubPipeline(env.GITHUB_DISPATCH_TOKEN);
    }
  },
};

export class GameRoom extends DurableObject<Env> {
  private engine!: GameEngine;
  /** Joueurs en jeu : id → socket. Table en mémoire, reconstruite depuis les attachements. */
  private readonly sockets = new Map<string, WebSocket>();
  /** Socket → id du joueur ('' pendant le chargement de son profil). */
  private readonly ids = new WeakMap<WebSocket, string>();
  /** Sockets acceptées qui n'ont pas encore dit `hello` → date d'arrivée. */
  private readonly pending = new Map<WebSocket, number>();
  private loop: ReturnType<typeof setInterval> | null = null;
  /** Dernière salve de sauvegardes (0 : la première alarme après un réveil sauvegarde tout de suite). */
  private savedAt = 0;
  /** Fin de la fenêtre demandée par le cron (vestigial : affichée dans le rapport). */
  private botsUntil = 0;
  /** Jauge du quota gratuit du jour (estimation), sauvegardée DANS la clé `world`. */
  private quota: QuotaGauge = countQuota(null, 0, 0, 0);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Aucun événement n'est traité avant que le monde soit chargé et les joueurs ré-inscrits.
    void ctx.blockConcurrencyWhile(() => this.boot());
  }

  // -----------------------------------------------------------------------
  // Réveil : monde persistant + ré-hydratation des sockets restées connectées
  // -----------------------------------------------------------------------
  private async boot(): Promise<void> {
    const now = Date.now();
    const { storage } = this.ctx;
    let world = await storage.get('world');
    // Monde d'avant le moteur partagé : les bots gardent leur progression (anciennes clés laissées
    // en place, un retour à la version précédente les retrouve).
    if (world === undefined) world = legacyWorldSave(await storage.get('bots'), await storage.get('startedAt'), now);
    this.quota = countQuota((world as { quota?: unknown } | undefined)?.quota, now, 0, 0);
    this.engine = new GameEngine({
      send: (id, data) => {
        try { this.sockets.get(id)?.send(data); } catch { /* socket fermée */ }
      },
      close: (id, code, reason) => {
        const ws = this.sockets.get(id);
        if (!ws) return;
        this.sockets.delete(id); // sa fermeture ne doit plus toucher au moteur
        try {
          ws.serializeAttachment({ since: 0 } satisfies Attach); // plus jamais ré-inscrite sous cet id
          ws.close(code, reason);
        } catch { /* déjà fermée */ }
      },
      log: (level, msg) => console[level === 'warn' ? 'warn' : 'log'](msg),
    }, { server: 'cloudflare', bots: BOT_COUNT, bossEnabled: BOSS_ENABLED, rng: Math.random, now }, world);

    // Le DO a été recréé alors que des sockets hibernables sont encore connectées : chaque joueur
    // reprend son profil sauvegardé sous le MÊME id et reçoit un nouveau `welcome`.
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attach | null;
      if (!a || !('id' in a)) { this.pending.set(ws, a?.since ?? now); continue; }
      const profile = a.key ? await storage.get(`player:${a.key}`) : null;
      this.ids.set(ws, a.id);
      this.sockets.set(a.id, ws);
      this.engine.join({ name: a.name, key: a.key, v: a.v }, profile, now, a.id);
    }
    if (this.sockets.size > 0) this.startLoop();
  }

  // -----------------------------------------------------------------------
  // Entrées : HTTP (rapport, cron) et WebSocket (humains)
  // -----------------------------------------------------------------------
  async fetch(request: Request): Promise<Response> {
    const now = Date.now();
    this.count(now, 1, 0);
    if (request.headers.get('Upgrade') !== 'websocket') {
      const url = new URL(request.url);
      // Route interne (cron horaire) : garantit que l'alarme existe (DO évincé sans alarme).
      if (url.pathname === '/bots/simulate') {
        const requested = Number(url.searchParams.get('ms') ?? BOTS_SIM_MS);
        this.botsUntil = now + Math.min(Math.max(Number.isFinite(requested) ? requested : BOTS_SIM_MS, 1000), BOTS_SIM_MS);
        await this.ensureAlarm();
        return jsonResponse({ ok: true, ...this.liveState(now) });
      }
      // Consultation PASSIVE : aucun tick déclenché par la lecture. ensureAlarm ne fait que
      // garantir que l'alarme existe (auto-réparation après un déploiement).
      try {
        await this.ensureAlarm();
        return jsonResponse({ ...this.engine.report(now), ...this.liveState(now), quota: this.quota });
      } catch (error) {
        return jsonResponse({
          ok: false,
          error: 'report_failed',
          detail: String(error instanceof Error ? error.message : error),
        }, 500);
      }
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    if (this.ctx.getWebSockets().length >= MAX_PLAYERS) {
      server.accept();
      server.close(1013, 'Serveur plein');
      return new Response(null, { status: 101, webSocket: client });
    }
    // La socket n'entre dans le monde qu'à son `hello` (cf. webSocketMessage).
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ since: now } satisfies Attach);
    this.pending.set(server, now);
    await this.ensureAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Horloge lue UNE fois par événement : en production elle n'avance pas pendant un calcul.
    const now = Date.now();
    this.count(now, 1, 0);
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
    const id = this.ids.get(ws);
    if (id) this.engine.message(id, raw, now);
    else if (id === undefined) await this.hello(ws, raw);
    // id === '' : profil en cours de chargement, rien à traiter avant `welcome`.
  }

  /** Entrée en jeu : `hello` valide, profil chargé par la clé dérivée du jeton, puis `welcome`. */
  private async hello(ws: WebSocket, raw: string): Promise<void> {
    const hello = GameEngine.parseHello(raw);
    if (!hello) return;
    this.pending.delete(ws);
    this.ids.set(ws, '');
    let key: string | undefined;
    let profile: unknown = null;
    try {
      if (hello.token) {
        key = await sha256Hex(hello.token);
        profile = await this.ctx.storage.get(`player:${key}`);
      }
    } catch (error) {
      // Entrer sans le profil l'écraserait à la sauvegarde suivante : on refuse, le client réessaiera.
      console.error('profil illisible', error);
      this.ids.delete(ws);
      ws.close(1011, 'Profil indisponible');
      return;
    }
    if (this.ids.get(ws) !== '') return; // socket fermée pendant le chargement
    const id = this.engine.newId();
    this.ids.set(ws, id);
    this.sockets.set(id, ws);
    ws.serializeAttachment({ id, key, name: sanitizeName(hello.name), v: hello.v } satisfies Attach);
    this.engine.join({ name: hello.name, key, v: hello.v }, profile, Date.now(), id);
    this.startLoop();
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    // Répondre termine la fermeture côté client ; « pas de code » (1005) ne se renvoie pas tel quel.
    try { ws.close(code === 1005 ? 1000 : code, reason); } catch { /* déjà fermée */ }
    await this.drop(ws);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    await this.drop(ws);
  }

  /** Départ d'une socket : profil final sauvegardé ; sans humain, retour au régime « bots seuls ». */
  private async drop(ws: WebSocket): Promise<void> {
    this.pending.delete(ws);
    const id = this.ids.get(ws);
    this.ids.delete(ws);
    if (!id || this.sockets.get(id) !== ws) return; // jamais entrée, ou session reprise ailleurs (4001)
    this.sockets.delete(id);
    const now = Date.now();
    const left = this.engine.leave(id, now);
    if (this.sockets.size === 0) this.stopLoop();
    if (left) {
      this.count(now, 0, 1);
      await this.ctx.storage.put(`player:${left.key}`, left.profile);
    }
    // L'alarme « chien de garde » peut être à 30 s : les bots reprennent leur cadence tout de suite.
    if (this.sockets.size === 0) await this.setAlarm(now);
  }

  // -----------------------------------------------------------------------
  // Tick : boucle 20 Hz en mémoire avec un humain, sinon alarme à 0,5 Hz pour les bots
  // (43 200 alarmes/jour, ~43 % du quota gratuit — cf. lifecycle.ts).
  // -----------------------------------------------------------------------
  private startLoop(): void {
    if (this.loop !== null) return;
    this.loop = setInterval(() => {
      const now = Date.now();
      this.sweepPending(now);
      this.step(now);
    }, 1000 / HUMAN_TICK_HZ);
  }

  private stopLoop(): void {
    if (this.loop === null) return;
    clearInterval(this.loop);
    this.loop = null;
  }

  private step(now: number, dt?: number): void {
    // Pas de mesure de durée ici : l'horloge d'un Worker n'avance pas pendant un calcul (la
    // télémétrie de tick du rapport ne vient que du serveur Node).
    try {
      this.engine.step(now, dt);
    } catch (error) {
      console.error('tick en échec', error);
    }
  }

  /** Une socket qui n'a pas dit `hello` à temps est fermée (aucun timer par socket). */
  private sweepPending(now: number): void {
    for (const [ws, since] of this.pending) {
      if (!helloExpired(since, now)) continue;
      this.pending.delete(ws);
      try { ws.close(1008, 'hello attendu'); } catch { /* déjà fermée */ }
    }
  }

  /**
   * Avec un humain : chien de garde (la boucle tourne en mémoire ; si le DO a été recréé, le
   * réveil par cette alarme l'a relancée). Sans humain : un pas de 2 s pour les bots.
   * Dans les deux cas : sauvegardes bornées dans le temps, puis alarme suivante.
   */
  async alarm(): Promise<void> {
    const now = Date.now();
    this.count(now, 1, 0);
    this.sweepPending(now);
    if (this.sockets.size > 0) this.startLoop();
    else {
      this.stopLoop();
      this.step(now, 1 / BOTS_TICK_HZ);
    }
    try {
      await this.persist(now);
    } catch (error) {
      console.error('sauvegarde impossible', error);
    }
    await this.setAlarm(now);
  }

  /** Monde + profils modifiés, au plus une salve par SAVE_EVERY_MS (chaque clé = 1 écriture du quota). */
  private async persist(now: number): Promise<void> {
    if (now - this.savedAt < SAVE_EVERY_MS) return;
    this.savedAt = now;
    const profiles = this.engine.takeDirtyProfiles(now);
    this.count(now, 0, 1 + profiles.length);
    // La jauge du quota voyage dans la clé `world` : aucune écriture de plus.
    const entries: Array<[string, unknown]> = [['world', { ...this.engine.save(now), quota: this.quota }]];
    for (const { key, profile } of profiles) entries.push([`player:${key}`, profile]);
    // `put` accepte au plus 128 clés par appel.
    for (let i = 0; i < entries.length; i += 128) await this.ctx.storage.put(Object.fromEntries(entries.slice(i, i + 128)));
  }

  private async ensureAlarm(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) !== null) return;
    await this.setAlarm(Date.now());
  }

  /** Programme l'alarme suivante selon le régime courant (une écriture du quota). */
  private async setAlarm(now: number): Promise<void> {
    this.count(now, 0, 1);
    await this.ctx.storage.setAlarm(now + nextAlarmDelayMs({ humanSockets: this.sockets.size, botsUntil: this.botsUntil, now }));
  }

  /** Jauge du quota gratuit du jour : estimation, cf. `countQuota` (lifecycle.ts). */
  private count(now: number, requests: number, writes: number): void {
    this.quota = countQuota(this.quota, now, requests, writes);
  }

  /** État de la boucle, ajouté au rapport des bots (lu par la collecte du pipeline). */
  private liveState(now: number): { live: boolean; paused: boolean; botsUntil: number; humanSockets: number; tickHz: number } {
    const humanSockets = this.sockets.size;
    const live = isWorldLive({ humanSockets, botsUntil: this.botsUntil, now });
    return {
      live,
      paused: !live,
      botsUntil: this.botsUntil,
      humanSockets,
      tickHz: live ? (humanSockets > 0 ? HUMAN_TICK_HZ : BOTS_TICK_HZ) : 0,
    };
  }
}
