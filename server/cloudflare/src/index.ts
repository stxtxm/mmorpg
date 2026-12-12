// Cloudflare Worker + Durable Objects — socket MMO-lite AUTORITAIRE, MÊME protocole que server/ (Node/ws).
// WebSocket hibernation + alarm tick 20 Hz. Un DO "GameRoom" = un monde/room partagé.
// RPG : village (PNJ, quêtes, boutique), mobs passifs autour du village, mort/respawn.
// Bots « habitants » joués PAR LE DO : visibles et jouables avec les humains, persistés
// dans le storage (ils reprennent leur progression), et publiés sur GET /bots/report.
// Apparition (et réapparition) TOUJOURS au centre du village. Boss désactivé
// volontairement (BOSS_ENABLED=false, décision propriétaire 2026-12-12).
// Déploiement : wrangler deploy (cf. wrangler.toml). Sécrets/vars CF : PAS dans le repo.

import { DurableObject } from 'cloudflare:workers';
import { applyMove, clamp, facingRot, finite, SPEED, WORLD_RADIUS, TICK_HZ } from './movement.js';
import {
  ABILITY, canRespawn, RESPAWN_MS, awardXp, maxHpForLevel, makeBoss, canStartStrike, hitsAtImpact,
  BOSS_WINDUP_MS, dist, rollHit, leaderboard, xpReward, xpToNext,
  type AbilityId, type Boss,
} from './combat.js';
import {
  ITEMS, NPCS, QUESTS, ZONES, VILLAGE_CENTER, VILLAGE_SAFE_RADIUS, NPC_TALK_RANGE,
  acceptQuest, addItem, applyQuestRewards, buyItem, canAcceptQuest, countItem, isQuestCompleted,
  questById, questReady, recordKill, removeItem, turnInQuest, usePotion,
  type QuestState,
} from './gameplay.js';
import {
  MOB_HIT_RADIUS, MOB_TYPES, spawnWorldMobs, stepMob, damageMob, rollMobLoot, mobGold, mobType,
  type Mob,
} from './mobs.js';
import { auditWorld, botName, botTick, buildBotsTelemetry, createBotMemory, type BotMemory } from './bots.js';
import { makeExploreGrid, exploreBitsSize, discoverAt, unlockedZones, lockedAtFrom, isReachableZone, encodeBits, decodeBits } from './zones.js';
import { BOTS_SIM_MS, BOTS_TICK_HZ, HUMAN_TICK_HZ, STUCK_TELEPORT_MS, botDecisionEverySubSteps, isDailyPingTime, isWorldLive, movementSubSteps, nextAlarmDelayMs, nextStuckMs } from './lifecycle.js';

/** Grille d'exploration partagée ; le bitset (≈313 octets, base64) vit dans l'attachement. */
const EXPLORE_GRID = makeExploreGrid(ZONES, WORLD_RADIUS);
const EXPLORE_SIZE = exploreBitsSize(EXPLORE_GRID);

const SHOPS_LIST = [{ npc: 'npc-marchande', items: [{ item: 'potion-soin', price: 12 }] }];
import type { ClientToServer, ServerToClient, DamageEvent, PlayerProgress, MobView, GameCatalog, ServerPlayer, ToastKind } from './protocol.js';

export interface Env {
  GAME: DurableObjectNamespace<GameRoom>;
  /** Jeton GitHub optionnel (Actions : lecture et écriture) : active le rappel quotidien du pipeline. */
  GITHUB_DISPATCH_TOKEN?: string;
}

const MAX_NAME = 24;
const BOT_COUNT = 3;
const CHAT_MAX = 140;
/** Boss désactivé volontairement (décision propriétaire) : code testé, prêt à être réactivé. */
const BOSS_ENABLED = false;
/** Dépôt du pipeline AI : `bots.yml` y décide lui-même ce qu'il faut relancer. */
const GITHUB_PIPELINE_REPO = 'stxtxm/mmorpg';

interface BotStats {
  kills: number; deaths: number; questsDone: number; potions: number;
  skills?: number; dodges?: number; shopBuys?: number; bossHits?: number;
  damageDealt?: number; damageTaken?: number;
  lastAction: string;
}

interface Attach {
  id: string;
  name: string;
  x: number;
  z: number;
  rot: number;
  dx: number;
  dz: number;
  ackSeq: number;
  hp: number; maxHp: number; level: number; xp: number; iframesUntil: number;
  readyAt: Record<AbilityId, number>;
  deadUntil: number;
  lastDamagedAt: number;
  gold: number;
  items: Record<string, number>;
  quests: QuestState[];
  /** Exploration : bitset base64 (EXPLORE_GRID) et zones déverrouillées. */
  explored?: string;
  unlocked?: string[];
  lastChatAt: number;
  lastWarnAt: number;
  isBot?: boolean;
  /** Anti-blocage : ms de simulation à vouloir bouger sans se déplacer (bots). */
  stuckMs?: number;
  brain?: { memory: BotMemory; stats: BotStats };
}

interface Anomaly { at: string; type: string; detail: string; bot?: string; severity?: 'critical' | 'warn'; category?: string; }

interface Entry { a: Attach; ws?: WebSocket; dirty: boolean; }

interface CoreResult { ok: boolean; text: string; kind: ToastKind; }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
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
      hint: 'Vérifier le quota Cloudflare (100 000 requêtes DO/jour). L’alarme est coupée dès qu’aucun joueur n’est connecté.',
    }, 503);
  }
}

/**
 * Rappel quotidien du pipeline GitHub : les runs planifiés de GitHub Actions sont
 * souvent abandonnés, alors que le cron Cloudflare est fiable. Un seul appel d'API par
 * jour, sans toucher au Durable Object ; ne lève jamais.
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
        return jsonResponse({ ok: true, worker: 'cloudflare', botsMode: 'on-demand' });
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
   * Une fois par jour (05:xx UTC), il relance aussi le pipeline GitHub si un jeton est configuré.
   */
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    try {
      const request = new Request(`https://do.internal/bots/simulate?ms=${BOTS_SIM_MS}`, { method: 'POST' });
      await env.GAME.get(env.GAME.idFromName('world')).fetch(request);
    } catch (error) {
      console.error('simulation bots cron: échec', error);
    }
    if (env.GITHUB_DISPATCH_TOKEN && isDailyPingTime(controller.scheduledTime)) {
      await pingGithubPipeline(env.GITHUB_DISPATCH_TOKEN);
    }
  },
};

/** Marque la cellule sous le joueur ; renvoie les zones qui viennent de se déverrouiller. */
function discoverPlayer(a: Attach): string[] {
  const bits = decodeBits(a.explored, EXPLORE_SIZE);
  if (discoverAt(EXPLORE_GRID, bits, a.x, a.z) < 0) return [];
  a.explored = encodeBits(bits);
  const unlocked = unlockedZones(EXPLORE_GRID, bits);
  const fresh = unlocked.filter((id) => !(a.unlocked ?? []).includes(id));
  a.unlocked = unlocked;
  return fresh;
}

export class GameRoom extends DurableObject<Env> {
  private tick = 0;
  private boss: Boss | null = null;
  private mobs: Mob[] = [];
  private bots: Attach[] = [];
  private anomalies: Anomaly[] = [];
  private anomalySeen = new Map<string, number>();
  private startedAt = Date.now();
  private loaded = false;
  private tickSumMs = 0;
  private tickSamples = 0;
  private tickMaxMs = 0;
  private slowTicks = 0;
  private wsPeakPlayers = 0;
  private wsInvalidMsgs = 0;
  /** Fin de la fenêtre de simulation demandée par le cron (0 = aucune). */
  private botsUntil = 0;
  /** Copies canoniques des entités pendant une opération : évite d'écraser un état frais. */
  private activeEntries: Entry[] | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  // -----------------------------------------------------------------------
  // Chargement / création du monde persistant
  // -----------------------------------------------------------------------
  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const storedBots = await this.ctx.storage.get<Attach[]>('bots');
    // Migration défensive : un bot persisté par une ancienne version peut ne pas avoir
    // `brain`/`items`/`quests`. Sans ça, /bots/report levait une TypeError -> HTTP 500.
    this.bots = Array.isArray(storedBots)
      ? storedBots.filter((b): b is Attach => !!b && typeof b === 'object').map(normalizeBot)
      : [];
    const storedMobs = await this.ctx.storage.get<Mob[]>('mobs');
    this.mobs = Array.isArray(storedMobs) ? storedMobs : [];
    this.botsUntil = (await this.ctx.storage.get<number>('botsUntil')) ?? 0;
    // Migration : un monde persistant sans les nouvelles zones repart avec la harde complète.
    if (this.mobs.length > 0 && !this.mobs.some((m) => m.type === 'ours-des-falaises')) this.mobs = spawnWorldMobs(Math.random);
    const storedAnomalies = await this.ctx.storage.get<Anomaly[]>('anomalies');
    this.anomalies = Array.isArray(storedAnomalies) ? storedAnomalies : [];
    this.startedAt = (await this.ctx.storage.get<number>('startedAt')) ?? Date.now();
    if (this.bots.length === 0 && this.mobs.length === 0) await this.seedWorld();
  }

  /** Première création : les bots habitants et la harde de sangliers autour du village. */
  private async seedWorld(): Promise<void> {
    this.bots = [];
    for (let i = 0; i < BOT_COUNT; i += 1) {
      const a = this.newAttach(`b${i + 1}`, botName(i), true);
      const angle = (i / Math.max(1, BOT_COUNT)) * Math.PI * 2;
      a.x = VILLAGE_CENTER.x + Math.cos(angle) * 1.6;
      a.z = VILLAGE_CENTER.z + Math.sin(angle) * 1.6;
      this.bots.push(a);
    }
    this.mobs = spawnWorldMobs(Math.random);
    await this.ctx.storage.put('startedAt', this.startedAt);
    await this.persistWorld();
  }

  private newAttach(id: string, name: string, bot: boolean): Attach {
    const maxHp = maxHpForLevel(1);
    return {
      id, name, x: VILLAGE_CENTER.x, z: VILLAGE_CENTER.z, rot: 0, dx: 0, dz: 0, ackSeq: 0,
      hp: maxHp, maxHp, level: 1, xp: 0, iframesUntil: 0,
      readyAt: { basic: 0, skill: 0, dodge: 0 },
      deadUntil: 0, lastDamagedAt: 0, gold: 0, items: {}, quests: [], explored: encodeBits(new Uint8Array(EXPLORE_SIZE)), unlocked: unlockedZones(EXPLORE_GRID, new Uint8Array(EXPLORE_SIZE)), lastChatAt: 0, lastWarnAt: 0,
      isBot: bot || undefined,
      brain: bot ? { memory: createBotMemory(), stats: { kills: 0, deaths: 0, questsDone: 0, potions: 0, skills: 0, dodges: 0, shopBuys: 0, bossHits: 0, damageDealt: 0, damageTaken: 0, lastAction: 'spawn' } } : undefined,
    };
  }

  private async persistWorld(): Promise<void> {
    await this.ctx.storage.put('bots', this.bots);
    await this.ctx.storage.put('mobs', this.mobs);
    await this.ctx.storage.put('anomalies', this.anomalies);
  }

  // -----------------------------------------------------------------------
  // Entrées : WebSocket (humains) + bots (sans socket)
  // -----------------------------------------------------------------------
  async fetch(request: Request): Promise<Response> {
    await this.load();
    if (request.headers.get('Upgrade') !== 'websocket') {
      const url = new URL(request.url);
      // Route interne (cron) : mémorise botsUntil (vestigial) et garantit l'alarme.
      if (url.pathname === '/bots/simulate') {
        const requested = Number(url.searchParams.get('ms') ?? BOTS_SIM_MS);
        const ms = Math.min(Math.max(Number.isFinite(requested) ? requested : BOTS_SIM_MS, 1000), BOTS_SIM_MS);
        this.botsUntil = Date.now() + ms;
        await this.ctx.storage.put('botsUntil', this.botsUntil);
        await this.ensureAlarm();
        return jsonResponse({ ok: true, ...this.liveState() });
      }
      // Consultation PASSIVE : aucun tick déclenché par la lecture. Les bots
      // tournent en continu à 0,5 Hz via l'alarme programmée (cf. lifecycle.ts).
      // ensureAlarm ne fait que garantir que cette alarme existe : auto-réparation
      // après un déploiement (le nouveau code n'a aucune alarme programmée tant
      // qu'aucun chemin ne l'appelle — cron horaire, connexion WS ou cette lecture).
      try {
        await this.ensureAlarm();
        return jsonResponse(this.botReport());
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

    const attach = this.newAttach(crypto.randomUUID(), 'Joueur', false);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attach);
    const totalPlayers = this.bots.length + this.ctx.getWebSockets().length;
    if (totalPlayers > this.wsPeakPlayers) this.wsPeakPlayers = totalPlayers;

    server.send(JSON.stringify({
      t: 'welcome', id: attach.id, players: this.snapshot(), worldRadius: WORLD_RADIUS, speed: SPEED,
      serverTime: Date.now(), boss: BOSS_ENABLED ? this.bossView() : null,
      catalog: this.catalog(), me: this.progressOf(attach), mobs: this.mobsView(),
    } satisfies ServerToClient));
    this.broadcast({ t: 'join', player: this.pub(attach) }, server);
    await this.ensureAlarm();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.load();
    let msg: ClientToServer;
    try {
      const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
      msg = JSON.parse(raw) as ClientToServer;
    } catch { this.wsInvalidMsgs += 1; return; }
    if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') { this.wsInvalidMsgs += 1; return; }

    const a = ws.deserializeAttachment() as Attach;
    // Pendant le traitement, `entries()` doit renvoyer LA même copie de `a`
    // (sinon un kill récompense une copie puis on réécrit l'ancienne).
    this.activeEntries = [
      ...this.bots.map((bot) => ({ a: bot, dirty: false })),
      { a, ws, dirty: false },
      ...this.ctx.getWebSockets().filter((s) => s !== ws).map((s) => ({ a: s.deserializeAttachment() as Attach, ws: s, dirty: false })),
    ];
    try {

    switch (msg.t) {
      case 'hello':
        a.name = sanitizeName(msg.name);
        break;
      case 'input':
        a.dx = clamp(finite(msg.dx), -1, 1);
        a.dz = clamp(finite(msg.dz), -1, 1);
        { const seq = finite(msg.seq); if (seq > a.ackSeq) a.ackSeq = seq; }
        break;
      case 'attack':
        this.attack(a, msg.ability, Date.now(), (text) => ws.send(JSON.stringify({ t: 'toast', kind: 'danger', text } satisfies ServerToClient)));
        break;
      case 'quest': {
        const r = this.questAction(a, msg.action, msg.id, msg.npc, Date.now());
        ws.send(JSON.stringify({ t: 'toast', kind: r.kind, text: r.text } satisfies ServerToClient));
        ws.send(JSON.stringify({ t: 'progress', progress: this.progressOf(a) } satisfies ServerToClient));
        break;
      }
      case 'use': {
        const r = this.useItem(a, msg.item);
        ws.send(JSON.stringify({ t: 'toast', kind: r.kind, text: r.text } satisfies ServerToClient));
        ws.send(JSON.stringify({ t: 'progress', progress: this.progressOf(a) } satisfies ServerToClient));
        break;
      }
      case 'shop': {
        const r = this.shopBuy(a, msg.item, msg.npc);
        ws.send(JSON.stringify({ t: 'toast', kind: r.kind, text: r.text } satisfies ServerToClient));
        ws.send(JSON.stringify({ t: 'progress', progress: this.progressOf(a) } satisfies ServerToClient));
        break;
      }
      case 'chat':
        this.chat(a, msg.text, Date.now());
        break;
      case 'ping':
        ws.send(JSON.stringify({ t: 'pong', ts: finite(msg.ts) }));
        break;
    }
    } finally {
      this.activeEntries = null;
    }
    ws.serializeAttachment(a);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    this.leave(ws);
    try { ws.close(code, reason); } catch { /* noop */ }
    await this.stopIfIdle(ws);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    this.leave(ws);
    await this.stopIfIdle(ws);
  }

  // -----------------------------------------------------------------------
  // Tick : 20 Hz avec joueurs, sinon 0,5 Hz en continu pour les bots
  // (43 200 alarmes/jour, ~43 % du quota gratuit — cf. lifecycle.ts).
  // -----------------------------------------------------------------------
  async alarm(): Promise<void> {
    const t0 = Date.now();
    await this.load();
    const sockets = this.ctx.getWebSockets();
    const now = Date.now();
    const dt = nextAlarmDelayMs({ humanSockets: sockets.length, botsUntil: this.botsUntil, now }) / 1000;
    // Une seule copie canonique par entité pendant tout le tick (cf. activeEntries).
    this.activeEntries = this.freshEntries();
    try {
    const entries = this.entries();

    // Mouvement en sous-pas de 0,05 s max (cf. movementSubSteps) : à dt=2 s
    // (bots-only), un pas unique de 12 unités bloque les deux axes dès qu'une
    // zone verrouillée est en face et fige les bots à la frontière. La fonction
    // `blocked` est recréée à chaque sous-pas pour profiter des zones débloquées
    // par discoverPlayer entre-temps.
    const movers: Entry[] = [];
    const moverStart = new Map<Entry, { x: number; z: number }>();
    for (const e of entries) {
      if (e.a.deadUntil > 0) {
        if (canRespawn(e.a.deadUntil, now)) { this.respawn(e.a, now); e.dirty = true; }
        continue;
      }
      movers.push(e);
      moverStart.set(e, { x: e.a.x, z: e.a.z });
    }
    const subSteps = movementSubSteps(dt);
    const subDt = dt / subSteps;
    // Décisions des bots toutes les 0,5 s de simulation à l'intérieur de
    // l'alarme (cf. botDecisionEverySubSteps) : une décision par alarme de
    // 2 s laissait les bots traverser leur cible sans jamais la frapper.
    // Le temps simulé avance par sous-pas pour les cooldowns des bots.
    const decisionEvery = botDecisionEverySubSteps(subDt);
    for (let s = 0; s < subSteps; s += 1) {
      if (s % decisionEvery === 0) {
        const simNow = now + s * subDt * 1000;
        for (const e of entries) {
          if (e.a.isBot && e.a.deadUntil <= 0) { this.runBot(e.a, simNow); e.dirty = true; }
        }
      }
      for (const e of movers) {
        const a = e.a;
        const before = { x: a.x, z: a.z };
        const after = applyMove(before, a.dx, a.dz, subDt, SPEED, WORLD_RADIUS, lockedAtFrom(ZONES, a.unlocked ?? [], before.x, before.z));
        if (after.x !== before.x || after.z !== before.z) {
          const r = facingRot(a.dx, a.dz);
          if (!Number.isNaN(r)) a.rot = r;
          a.x = after.x;
          a.z = after.z;
          e.dirty = true;
          const fresh = discoverPlayer(a);
          if (fresh.length > 0) {
            e.dirty = true;
            if (e.ws) {
              for (const id of fresh) {
                const zone = ZONES.find((z) => z.id === id);
                if (zone) e.ws.send(JSON.stringify({ t: 'toast', kind: 'quest', text: `Nouvelle zone : ${zone.name} (niveaux ${zone.levelMin} à ${zone.levelMax}).` } satisfies ServerToClient));
              }
              e.ws.send(JSON.stringify({ t: 'progress', progress: this.progressOf(a) } satisfies ServerToClient));
            }
          }
        }
      }
    }

    // Anti-blocage des bots : intention de bouger sans aucun déplacement pendant
    // STUCK_TELEPORT_MS (frontière de zone verrouillée, cible inatteignable…)
    // → téléportation au village, d'où le bot repart et redécouvre progressivement
    // les zones au lieu de presser la frontière indéfiniment (constaté en
    // télémétrie le 2026-12-12 : bots figés au boss, tapés par les mobs).
    // Les humains ne sont jamais téléportés.
    for (const e of movers) {
      const a = e.a;
      if (!a.isBot) continue;
      const start = moverStart.get(e);
      const intended = Math.hypot(a.dx, a.dz) > 0.0001;
      // Déplacement réel = au moins 25 % de la distance attendue sur le tick :
      // un glissement epsilon le long d'une frontière ne réinitialise pas le
      // compteur (sinon le bot pressant un mur ne se débloque jamais).
      const moved = start !== undefined && Math.hypot(a.x - start.x, a.z - start.z) > SPEED * dt * 0.25;
      a.stuckMs = nextStuckMs(a.stuckMs ?? 0, intended, moved, dt * 1000);
      if (a.stuckMs >= STUCK_TELEPORT_MS) {
        console.warn(`[bots] ${a.id} bloqué ${Math.round(a.stuckMs / 1000)} s sans bouger — téléporté au village.`);
        a.x = VILLAGE_CENTER.x;
        a.z = VILLAGE_CENTER.z;
        a.dx = 0;
        a.dz = 0;
        a.stuckMs = 0;
        // Purge de la cible mémorisée : sinon le bot repart vers le mob
        // inaccessible d'origine au lieu de chasser autour du village.
        if (a.brain) a.brain.memory.targetId = null;
        e.dirty = true;
      }
    }

    // (Décisions des bots exécutées dans la boucle de sous-pas ci-dessus.)

    // IA des mobs : passifs au repos, riposte seulement si attaqués, jamais dans le village.
    const targets = entries.filter((e) => e.a.deadUntil <= 0).map((e) => ({ id: e.a.id, x: e.a.x, z: e.a.z, dead: false }));
    for (let i = 0; i < this.mobs.length; i += 1) {
      const r = stepMob(this.mobs[i], targets, now, dt, Math.random);
      this.mobs[i] = r.mob;
      if (!r.attack) continue;
      const target = entries.find((e) => e.a.id === r.attack!.targetId);
      if (!target) continue;
      const ev = this.damagePlayer(target.a, r.attack.damage, r.mob.id, r.mob.x, r.mob.z, now);
      if (ev) {
        if (target.ws) target.dirty = true;
        this.broadcast({ t: 'damage', events: [ev] });
      }
    }

    // Régénération hors combat.
    for (const e of entries) {
      const a = e.a;
      if (a.deadUntil > 0 || a.hp >= a.maxHp || now - a.lastDamagedAt < 6000) continue;
      a.hp = Math.min(a.maxHp, a.hp + 3 * dt);
      if (e.ws) e.dirty = true;
    }

    if (BOSS_ENABLED) await this.updateBoss(entries, dt);

    for (const e of entries) if (e.ws && e.dirty) e.ws.serializeAttachment(e.a);

    this.tick += 1;
    if (this.tick % TICK_HZ === 0) this.audit();
    // Persistance régulière : l'état des bots survit à l'hibernation/éviction.
    // Toutes les 100 alarmes (5 s en jeu actif, 50 s en veille) : compromis coût/durabilité.
    if (this.tick % 100 === 0) await this.persistWorld();

    if (sockets.length > 0) {
      const data = JSON.stringify({
        t: 'state', players: this.snapshot(), tick: this.tick, serverTime: Date.now(),
        boss: BOSS_ENABLED ? this.bossView() : null,
        mobs: this.tick % 2 === 0 ? this.mobsView() : undefined,
      } satisfies ServerToClient);
      for (const ws of sockets) { try { ws.send(data); } catch { /* socket fermé */ } }
    }

    // Prochaine alarme : toujours programmée (20 Hz avec humain, 0,5 Hz sinon).
    // Le DO hiberne entre les alarmes ; il ne consomme des requêtes qu'au réveil.
    const nextDelay = nextAlarmDelayMs({
      humanSockets: this.ctx.getWebSockets().length,
      botsUntil: this.botsUntil,
      now: Date.now(),
    });
    await this.ctx.storage.setAlarm(Date.now() + nextDelay);
    const tickMs = Date.now() - t0;
    this.tickSumMs += tickMs;
    this.tickSamples += 1;
    if (tickMs > this.tickMaxMs) this.tickMaxMs = tickMs;
    if (tickMs > 25) this.slowTicks += 1;
    } finally {
      this.activeEntries = null;
    }
  }

  private entries(): Entry[] {
    if (this.activeEntries) return this.activeEntries;
    return this.freshEntries();
  }

  private freshEntries(): Entry[] {
    return [
      ...this.bots.map((a) => ({ a, dirty: false })),
      ...this.ctx.getWebSockets().map((ws) => ({ a: ws.deserializeAttachment() as Attach, ws, dirty: false })),
    ];
  }

  // -----------------------------------------------------------------------
  // Bots : décision pure puis application des règles du jeu
  // -----------------------------------------------------------------------
  private runBot(a: Attach, now: number): void {
    const brain = a.brain!;
    const questViews = QUESTS.map((def) => {
      const st = a.quests.find((q) => q.id === def.id);
      return {
        id: def.id, giver: def.giver, turnIn: def.turnIn, title: def.title,
        accepted: st !== undefined && !isQuestCompleted(st),
        completed: isQuestCompleted(st),
        ready: st !== undefined && questReady(def, st, a.items),
        available: canAcceptQuest(def, a.quests, a.level).ok,
      };
    });
    // Cibles réellement atteignables uniquement (zone courante, plaine ou
    // déverrouillée) : sans ce filtre, le bot presse indéfiniment la frontière
    // d'une zone verrouillée derrière laquelle se trouve sa cible la plus proche.
    // Même filtre pour les PNJ : une quête à accepter/rendre chez un donneur
    // inaccessible ferait marcher le bot indéfiniment avant la phase de combat.
    const bRaw = BOSS_ENABLED ? this.bossView() : null;
    const b = bRaw && isReachableZone(ZONES, a.unlocked ?? [], a.x, a.z, bRaw.x, bRaw.z) ? bRaw : null;
    const { action, memory } = botTick({
      self: { id: a.id, x: a.x, z: a.z, hp: a.hp, maxHp: a.maxHp, level: a.level, dead: a.deadUntil > 0 },
      mobs: this.mobs.filter((m) => m.state !== 'dead' && isReachableZone(ZONES, a.unlocked ?? [], a.x, a.z, m.x, m.z)).map((m) => ({ id: m.id, x: m.x, z: m.z, hp: m.hp, state: m.state })),
      npcs: NPCS.filter((n) => isReachableZone(ZONES, a.unlocked ?? [], a.x, a.z, n.x, n.z)).map((n) => ({ id: n.id, x: n.x, z: n.z })),
      quests: questViews,
      items: a.items,
      safeRadius: VILLAGE_SAFE_RADIUS,
      boss: b,
      gold: a.gold,
      shops: SHOPS_LIST,
    }, brain.memory, now, Math.random);
    brain.memory = memory;
    a.dx = action.move.dx;
    a.dz = action.move.dz;
    if (action.usePotion) {
      const before = countItem(a.items, 'potion-soin');
      this.useItem(a, 'potion-soin');
      if (countItem(a.items, 'potion-soin') < before) brain.stats.potions += 1;
    }
    if (action.buy) {
      const before = countItem(a.items, action.buy.item);
      this.shopBuy(a, action.buy.item, action.buy.npc);
      if (countItem(a.items, action.buy.item) > before) brain.stats.shopBuys = (brain.stats.shopBuys ?? 0) + 1;
    }
    if (action.accept) this.questAction(a, 'accept', action.accept, action.talk, now);
    if (action.turnIn) {
      const wasDone = isQuestCompleted(a.quests.find((q) => q.id === action.turnIn));
      this.questAction(a, 'turnin', action.turnIn, action.talk, now);
      if (!wasDone && isQuestCompleted(a.quests.find((q) => q.id === action.turnIn))) brain.stats.questsDone += 1;
    }
    if (action.attack) this.attack(a, action.attack, now);
    if (action.chat) this.chat(a, action.chat, now);
    brain.stats.lastAction = action.attack ? `attaque ${action.attack}` : action.buy ? `achète ${action.buy.item}` : action.accept ? 'accepte une quête' : action.turnIn ? 'rend une quête' : action.move.dx || action.move.dz ? 'se déplace' : 'observe';
  }

  // -----------------------------------------------------------------------
  // Combat autoritaire (humains + bots)
  // -----------------------------------------------------------------------
  private attack(a: Attach, abilityRaw: unknown, now: number, notify?: (text: string) => void): void {
    if (a.deadUntil > 0) return;
    const ability = (['basic', 'skill', 'dodge'].includes(abilityRaw as string) ? abilityRaw : 'basic') as AbilityId;
    if (now < (a.readyAt[ability] ?? 0)) return;
    const ab = ABILITY[ability];
    a.readyAt[ability] = now + ab.cooldownMs;
    if (ability === 'dodge') {
      a.iframesUntil = now + (ab.iframesMs ?? 450);
      if (a.isBot) a.brain!.stats.dodges = (a.brain!.stats.dodges ?? 0) + 1;
      return;
    }
    if (a.isBot && ability === 'skill') a.brain!.stats.skills = (a.brain!.stats.skills ?? 0) + 1;
    // Village = zone sûre : pas de combat (sinon on peut « cheeser » les mobs depuis l'enceinte).
    if (Math.hypot(a.x, a.z) < VILLAGE_SAFE_RADIUS) {
      if (now - a.lastWarnAt > 3000) { a.lastWarnAt = now; notify?.('Pas de combat dans le village — sors de l’enceinte.'); }
      return;
    }

    const reach = ab.range + MOB_HIT_RADIUS + (ability === 'skill' ? (ab.aoe ?? 0) : 0);
    const inRange = this.mobs
      .map((m, i) => ({ m, i, d: dist(a.x, a.z, m.x, m.z) }))
      .filter((c) => c.m.state !== 'dead' && c.m.hp > 0 && c.d <= reach)
      .sort((u, v) => u.d - v.d);
    if (inRange.length > 0) {
      const targets = ability === 'skill' ? inRange : [inRange[0]];
      for (const c of targets) this.hitMob(a, c.i, ability, now);
      return;
    }
    if (BOSS_ENABLED) this.attackBoss(a, ability, now);
  }

  private hitMob(a: Attach, index: number, ability: AbilityId, now: number): void {
    const mob = this.mobs[index];
    const hit = rollHit(ability, a.level, mob.level, Math.random());
    const amount = Math.min(hit.amount, mob.hp);
    if (a.isBot) a.brain!.stats.damageDealt = (a.brain!.stats.damageDealt ?? 0) + amount;
    const { mob: next, killed } = damageMob(mob, amount, a.id, now);
    this.mobs[index] = next;
    this.broadcast({ t: 'damage', events: [damageEvent(a.id, next.id, amount, hit.crit, ability, next.x, next.z)] });
    if (killed) this.onMobKilled(next);
  }

  private onMobKilled(mob: Mob): void {
    const def = mobType(mob.type);
    const contributors = Object.entries(mob.contributors).filter(([, d]) => d > 0).sort((u, v) => v[1] - u[1]);
    const topId = contributors[0]?.[0];
    const loot = rollMobLoot(mob.type, Math.random);
    const gold = mobGold(mob.type, Math.random);
    const entities = this.entries();
    for (const [id] of contributors) {
      const e = entities.find((x) => x.a.id === id);
      if (!e) continue;
      const a = e.a;
      this.awardXp(a, def.xp);
      const kill = recordKill(a.quests, mob.type);
      a.quests = kill.quests;
      let toast = `${def.name} vaincu · +${def.xp} XP`;
      if (id === topId) {
        a.gold += gold;
        for (const l of loot) a.items = addItem(a.items, l.item, l.count);
        if (gold > 0) toast += ` · +${gold} or`;
        for (const l of loot) toast += ` · ${ITEMS[l.item]?.name ?? l.item} ×${l.count}`;
      }
      if (a.isBot) a.brain!.stats.kills += 1;
      if (e.ws) {
        e.ws.serializeAttachment(a);
        e.ws.send(JSON.stringify({ t: 'toast', kind: 'loot', text: toast } satisfies ServerToClient));
        for (const questId of kill.touched) {
          const q = questById(questId);
          if (q) e.ws.send(JSON.stringify({ t: 'toast', kind: 'quest', text: `Quête « ${q.title} » : progression enregistrée.` } satisfies ServerToClient));
        }
        e.ws.send(JSON.stringify({ t: 'progress', progress: this.progressOf(a) } satisfies ServerToClient));
      }
    }
  }

  private damagePlayer(target: Attach, amount: number, attackerId: string, x: number, z: number, now: number): DamageEvent | null {
    if (target.deadUntil > 0 || target.iframesUntil > now) return null;
    const real = Math.min(target.hp, amount);
    target.hp = Math.max(0, target.hp - amount);
    target.lastDamagedAt = now;
    if (target.isBot) target.brain!.stats.damageTaken = (target.brain!.stats.damageTaken ?? 0) + real;
    if (target.hp === 0) {
      target.deadUntil = now + RESPAWN_MS;
      if (target.isBot) target.brain!.stats.deaths += 1;
    }
    return damageEvent(attackerId, target.id, real, false, 'mob', x, z);
  }

  private awardXp(a: Attach, gain: number): void {
    const before = a.level;
    const next = awardXp(a.level, a.xp, gain);
    a.level = next.level;
    a.xp = next.xp;
    if (next.level > before) {
      a.maxHp = maxHpForLevel(a.level);
      a.hp = a.maxHp;
      for (const ws of this.ctx.getWebSockets()) {
        const other = ws.deserializeAttachment() as Attach;
        if (other.id === a.id) ws.send(JSON.stringify({ t: 'toast', kind: 'level', text: `Niveau ${a.level} atteint ! PV maximum ${a.maxHp}.` } satisfies ServerToClient));
      }
    }
  }

  // -----------------------------------------------------------------------
  // Quêtes / objets / boutique / chat (cœur partagé humains + bots)
  // -----------------------------------------------------------------------
  private nearNpc(a: Attach, npcId: string | undefined): boolean {
    if (!npcId) return true;
    const npc = NPCS.find((n) => n.id === npcId);
    return npc !== undefined && dist(a.x, a.z, npc.x, npc.z) <= NPC_TALK_RANGE;
  }

  private questAction(a: Attach, action: 'accept' | 'turnin' | 'abandon', id: string, npcId: string | undefined, now: number): CoreResult {
    const def = questById(id);
    if (!def) return { ok: false, text: 'Quête inconnue.', kind: 'danger' };
    const state = a.quests.find((q) => q.id === id);

    if (action === 'accept') {
      if (!this.nearNpc(a, npcId ?? def.giver)) return { ok: false, text: 'Approche-toi du donneur de quête.', kind: 'danger' };
      const check = canAcceptQuest(def, a.quests, a.level);
      if (!check.ok) return { ok: false, text: check.reason ?? 'Quête indisponible.', kind: 'danger' };
      const next = acceptQuest(a.quests, def, a.items, now);
      a.quests = next.quests;
      a.items = next.items;
      return { ok: true, text: `Quête acceptée : « ${def.title} ».`, kind: 'quest' };
    }
    if (action === 'turnin') {
      if (!state || isQuestCompleted(state)) return { ok: false, text: 'Quête non active.', kind: 'danger' };
      if (!this.nearNpc(a, npcId ?? def.turnIn)) return { ok: false, text: 'Va voir la personne indiquée pour rendre la quête.', kind: 'danger' };
      if (!questReady(def, state, a.items)) return { ok: false, text: 'Objectifs de la quête non terminés.', kind: 'danger' };
      const turned = turnInQuest(a.quests, def, a.items, now);
      a.quests = turned.quests;
      a.items = turned.items;
      const rewards = applyQuestRewards(def, a.level, a.xp, a.gold, a.items);
      a.level = rewards.level;
      a.xp = rewards.xp;
      a.gold = rewards.gold;
      a.items = rewards.items;
      if (rewards.leveledUp) { a.maxHp = maxHpForLevel(a.level); a.hp = a.maxHp; }
      return { ok: true, text: `Quête terminée : « ${def.title} » · +${def.rewards.xp} XP · +${def.rewards.gold} or.`, kind: 'quest' };
    }
    if (state && !isQuestCompleted(state)) {
      a.quests = a.quests.filter((q) => q.id !== id);
      for (const it of def.startItems ?? []) a.items = removeItem(a.items, it.id, it.count);
      return { ok: true, text: `Quête abandonnée : « ${def.title} ».`, kind: 'info' };
    }
    return { ok: false, text: 'Quête non active.', kind: 'danger' };
  }

  private useItem(a: Attach, item: string): CoreResult {
    if (item !== 'potion-soin') return { ok: false, text: 'Objet inutilisable.', kind: 'danger' };
    const res = usePotion(a.hp, a.maxHp, a.items);
    if (!res.ok) return { ok: false, text: res.reason ?? 'Impossible.', kind: 'danger' };
    a.hp = res.hp;
    a.items = res.items;
    return { ok: true, text: `Potion bue : +${res.healed} PV.`, kind: 'info' };
  }

  private shopBuy(a: Attach, item: string, npcId: string): CoreResult {
    if (!this.nearNpc(a, npcId)) return { ok: false, text: 'Approche-toi de la marchande.', kind: 'danger' };
    const res = buyItem(npcId, item, a.gold, a.items);
    if (!res.ok) return { ok: false, text: res.reason ?? 'Achat impossible.', kind: 'danger' };
    a.gold = res.gold;
    a.items = res.items;
    return { ok: true, text: `Achat : ${ITEMS[item]?.name ?? item}.`, kind: 'loot' };
  }

  private chat(a: Attach, raw: unknown, now: number): void {
    if (now - a.lastChatAt < 1000) return;
    const text = sanitizeChat(raw);
    if (!text) return;
    a.lastChatAt = now;
    this.broadcast({ t: 'chat', from: a.id, name: a.name, text, at: now });
  }

  private respawn(a: Attach, now: number): void {
    a.hp = a.maxHp;
    a.deadUntil = 0;
    a.iframesUntil = now + 1500;
    a.lastDamagedAt = now;
    a.readyAt = { basic: 0, skill: 0, dodge: 0 };
    a.dx = 0;
    a.dz = 0;
    // Apparition TOUJOURS au centre du village.
    a.x = VILLAGE_CENTER.x;
    a.z = VILLAGE_CENTER.z;
  }

  // -----------------------------------------------------------------------
  // Audit + rapport des bots
  // -----------------------------------------------------------------------
  private audit(): void {
    const entities = this.entries();
    const now = Date.now();
    const bView = BOSS_ENABLED ? this.bossView() : null;
    const findings = auditWorld(
      entities.map((e) => ({ id: e.a.id, name: e.a.name, x: e.a.x, z: e.a.z, hp: e.a.hp, maxHp: e.a.maxHp, level: e.a.level, dead: e.a.deadUntil > 0, respawnIn: e.a.deadUntil > 0 ? Math.max(0, e.a.deadUntil - now) : 0, xp: e.a.xp, gold: e.a.gold, quests: e.a.quests })),
      this.mobs,
      WORLD_RADIUS,
      VILLAGE_SAFE_RADIUS,
      bView,
    );
    for (const f of findings) this.anomaly(f.type, f.detail, undefined, f.severity, f.category);
  }

  private anomaly(type: string, detail: string, bot?: string, severity?: 'critical' | 'warn', category?: string): void {
    const sig = `${type}:${detail}`;
    const now = Date.now();
    if (now - (this.anomalySeen.get(sig) ?? 0) < 60_000) return;
    this.anomalySeen.set(sig, now);
    this.anomalies.push({ at: new Date(now).toISOString(), type, detail, bot, severity, category });
    if (this.anomalies.length > 120) this.anomalies.shift();
  }

  private botReport(): Record<string, unknown> {
    const sockets = this.ctx.getWebSockets().map((ws) => ws.deserializeAttachment() as Attach);
    const uptimeMs = Date.now() - this.startedAt;
    const botRows = this.bots.map((a) => ({
      name: a.name, level: a.level, xp: a.xp, gold: a.gold, hp: Math.round(a.hp), maxHp: a.maxHp, dead: a.deadUntil > 0,
      kills: a.brain!.stats.kills, deaths: a.brain!.stats.deaths, questsDone: a.brain!.stats.questsDone,
      potions: a.brain!.stats.potions, skills: a.brain!.stats.skills ?? 0, dodges: a.brain!.stats.dodges ?? 0,
      shopBuys: a.brain!.stats.shopBuys ?? 0, bossHits: a.brain!.stats.bossHits ?? 0,
      damageDealt: a.brain!.stats.damageDealt ?? 0, damageTaken: a.brain!.stats.damageTaken ?? 0,
      distance: Math.round(a.brain!.memory.distance), lastAction: a.brain!.stats.lastAction,
      quests: a.quests.map((q) => ({ id: q.id, done: isQuestCompleted(q), progress: q.progress })),
      items: a.items,
    }));
    const totalPlayers = this.bots.length + sockets.length;
    const telemetry = buildBotsTelemetry(botRows, uptimeMs, BOSS_ENABLED, {
      tickAvgMs: this.tickSamples > 0 ? this.tickSumMs / this.tickSamples : 0,
      tickMaxMs: this.tickMaxMs,
      slowTicks: this.slowTicks,
      wsPeakPlayers: Math.max(this.wsPeakPlayers, totalPlayers),
      wsInvalidMsgs: this.wsInvalidMsgs,
      wsRateLimited: 0,
    });
    return {
      at: Date.now(),
      server: 'cloudflare',
      uptimeMs,
      tick: this.tick,
      world: { players: totalPlayers, bots: this.bots.length, mobs: this.mobs.filter((m) => m.state !== 'dead').length, bossEnabled: BOSS_ENABLED },
      bots: botRows,
      anomalies: this.anomalies,
      ...telemetry,
      ...this.liveState(),
    };
  }

  /** État de la boucle : vivant (humain ou cron) ou en pause (aucune alarme). */
  private liveState(now = Date.now()): { live: boolean; paused: boolean; botsUntil: number; humanSockets: number; tickHz: number } {
    const humanSockets = this.ctx.getWebSockets().length;
    const live = isWorldLive({ humanSockets, botsUntil: this.botsUntil, now });
    return {
      live,
      paused: !live,
      botsUntil: this.botsUntil,
      humanSockets,
      tickHz: live ? (humanSockets > 0 ? HUMAN_TICK_HZ : BOTS_TICK_HZ) : 0,
    };
  }

  // -----------------------------------------------------------------------
  // Vues / helpers
  // -----------------------------------------------------------------------
  private progressOf(a: Attach): PlayerProgress {
    return { gold: a.gold, items: { ...a.items }, quests: a.quests.map((q) => ({ id: q.id, progress: [...q.progress], acceptedAt: q.acceptedAt, completedAt: q.completedAt })), unlocked: a.unlocked ?? [] };
  }

  private mobsView(): MobView[] {
    return this.mobs.filter((m) => m.state !== 'dead').map((m) => ({
      id: m.id, type: m.type, x: round2(m.x), z: round2(m.z), hp: Math.round(m.hp), maxHp: m.maxHp, level: m.level, state: m.state,
    }));
  }

  private catalog(): GameCatalog {
    return {
      quests: QUESTS.map((q) => ({
        id: q.id, title: q.title, summary: q.summary, giver: q.giver, turnIn: q.turnIn,
        objectives: q.objectives.map((o) => ({ kind: o.kind, target: o.target, count: o.count, label: o.label })),
        rewards: { xp: q.rewards.xp, gold: q.rewards.gold, items: q.rewards.items },
        requires: q.requires, minLevel: q.minLevel, zone: q.zone,
      })),
      items: Object.values(ITEMS).map((i) => ({ id: i.id, name: i.name, icon: i.icon, description: i.description })),
      npcs: NPCS.map((n) => ({ id: n.id, name: n.name, role: n.role, x: n.x, z: n.z, greeting: n.greeting, zone: n.zone })),
      mobs: Object.values(MOB_TYPES).map((m) => ({ type: m.type, name: m.name, level: m.level, maxHp: m.maxHp })),
      zones: ZONES.map((z) => ({ id: z.id, name: z.name, description: z.description, levelMin: z.levelMin, levelMax: z.levelMax, poly: z.poly, from: z.from, mobs: z.spawns.map((s) => ({ type: s.type, name: mobType(s.type).name, level: mobType(s.type).level })) })),
      shops: [{ npc: 'npc-marchande', items: [{ item: 'potion-soin', price: 12 }] }],
      village: { x: VILLAGE_CENTER.x, z: VILLAGE_CENTER.z, safeRadius: VILLAGE_SAFE_RADIUS },
    };
  }

  private snapshot(): ServerPlayer[] {
    const sockets = this.ctx.getWebSockets().map((ws) => ws.deserializeAttachment() as Attach);
    return [...this.bots, ...sockets].map((a) => this.pub(a));
  }

  private pub(a: Attach): ServerPlayer {
    return {
      id: a.id, name: a.name, x: round2(a.x), z: round2(a.z), rot: a.rot, ackSeq: a.ackSeq,
      hp: Math.round(a.hp), maxHp: a.maxHp, level: a.level, xp: a.xp, xpToNext: xpToNext(a.level),
      iframesUntil: a.iframesUntil, dead: a.deadUntil > 0, respawnIn: Math.max(0, a.deadUntil - Date.now()),
      bot: a.isBot ? true : undefined,
      deaths: a.brain ? a.brain.stats.deaths : undefined, // décès du bot (humain : absent)
    };
  }

  private leave(ws: WebSocket): void {
    try {
      const a = ws.deserializeAttachment() as Attach | null;
      if (a?.id) this.broadcast({ t: 'leave', id: a.id }, ws);
    } catch { /* noop */ }
  }

  private broadcast(msg: unknown, except?: WebSocket): void {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(data); } catch { /* noop */ }
    }
  }

  private async ensureAlarm(): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current !== null) return;
    const now = Date.now();
    const delay = nextAlarmDelayMs({ humanSockets: this.ctx.getWebSockets().length, botsUntil: this.botsUntil, now });
    await this.ctx.storage.setAlarm(now + delay);
  }

  /** Après une fermeture : l'alarme continue à 0,5 Hz pour les bots (cf. lifecycle.ts). */
  private async stopIfIdle(closed?: WebSocket): Promise<void> {
    const humanSockets = this.ctx.getWebSockets().filter((s) => s !== closed).length;
    if (isWorldLive({ humanSockets, botsUntil: this.botsUntil, now: Date.now() })) return;
    await this.stopAlarm(closed);
  }

  /** Persiste l'état puis supprime l'alarme. Ne consomme plus rien tant qu'aucun client ne revient. */
  private async stopAlarm(closed?: WebSocket): Promise<void> {
    try {
      await this.persistWorld();
    } catch (error) {
      console.error('arrêt alarme: persistance impossible', error);
    }
    // Re-vérifie après l'I/O : un joueur a pu se connecter entre-temps.
    const humanSockets = this.ctx.getWebSockets().filter((s) => s !== closed).length;
    if (isWorldLive({ humanSockets, botsUntil: this.botsUntil, now: Date.now() })) {
      await this.ensureAlarm();
      return;
    }
    try {
      await this.ctx.storage.deleteAlarm();
    } catch (error) {
      console.error('arrêt alarme: suppression impossible', error);
    }
  }

  // -----------------------------------------------------------------------
  // Boss (activé derrière BOSS_ENABLED)
  // -----------------------------------------------------------------------
  private attackBoss(a: Attach, ability: AbilityId, now: number): void {
    const b = this.ensureBoss();
    const ab = ABILITY[ability];
    if (b.hp <= 0 || dist(a.x, a.z, b.x, b.z) > ab.range + b.range + (ab.aoe ?? 0)) return;
    const hit = rollHit(ability, a.level, b.level, Math.random());
    b.hp = Math.max(0, b.hp - hit.amount);
    b.contributors[a.id] = (b.contributors[a.id] ?? 0) + hit.amount;
    b.state = b.hp === 0 ? 'dead' : 'aggro';
    if (a.isBot) {
      a.brain!.stats.bossHits = (a.brain!.stats.bossHits ?? 0) + 1;
      a.brain!.stats.damageDealt = (a.brain!.stats.damageDealt ?? 0) + hit.amount;
    }
    this.broadcast({ t: 'damage', events: [damageEvent(a.id, 'boss', hit.amount, hit.crit, ability, b.x, b.z)] });
    if (b.hp === 0) {
      const rewards: Array<{ id: string; xp: number; level: number; leveledUp: boolean }> = [];
      const gain = xpReward(b.tier);
      for (const e of this.entries()) {
        if ((b.contributors[e.a.id] ?? 0) <= 0) continue;
        const before = e.a.level;
        this.awardXp(e.a, gain);
        rewards.push({ id: e.a.id, xp: gain, level: e.a.level, leveledUp: e.a.level > before });
      }
      this.broadcast({ t: 'bossDefeated', tier: b.tier, leaderboard: leaderboard(b), rewards });
      this.boss = makeBoss(b.tier + 1, WORLD_RADIUS);
      void now;
    }
  }

  private async updateBoss(entries: Entry[], dt: number): Promise<void> {
    const boss = this.ensureBoss();
    if (boss.hp <= 0 || entries.length === 0) return;
    const now = Date.now();
    if (boss.strike) {
      if (now < boss.strike.at) { boss.state = 'windup'; return; }
      const strike = boss.strike;
      boss.strike = null;
      boss.state = 'aggro';
      for (const e of entries) {
        if (!hitsAtImpact({ x: e.a.x, z: e.a.z, iframesUntil: e.a.iframesUntil, hp: e.a.hp }, strike, now)) continue;
        const ev = this.damagePlayer(e.a, strike.damage, 'boss', e.a.x, e.a.z, now);
        if (ev) {
          if (e.ws) { e.dirty = true; }
          this.broadcast({ t: 'damage', events: [ev] });
        }
      }
      return;
    }
    let best: Entry | null = null;
    let bestD = Infinity;
    for (const e of entries) {
      if (e.a.deadUntil > 0) continue;
      const d = dist(e.a.x, e.a.z, boss.x, boss.z);
      if (d < bestD) { bestD = d; best = e; }
    }
    boss.state = best && bestD < boss.range * 4 ? 'aggro' : 'idle';
    if (!best) return;
    const speed = 2.2 * dt;
    const d = bestD || 1;
    if (bestD > boss.range) { boss.x += ((best.a.x - boss.x) / d) * speed; boss.z += ((best.a.z - boss.z) / d) * speed; }
    if (bestD <= boss.range + 0.3 && canStartStrike(now, boss.lastAttack)) {
      boss.lastAttack = now;
      boss.strike = { at: now + BOSS_WINDUP_MS, x: best.a.x, z: best.a.z, radius: boss.range + 0.6, damage: boss.damage };
      boss.state = 'windup';
    }
  }

  private ensureBoss(): Boss {
    if (!this.boss) this.boss = makeBoss(1, WORLD_RADIUS);
    if (this.boss.hp <= 0) this.boss = makeBoss(this.boss.tier + 1, WORLD_RADIUS);
    return this.boss;
  }

  private bossView(): Omit<Boss, 'lastAttack' | 'strike'> & { windupIn: number; windupRadius: number; windupX: number; windupZ: number } {
    const b = this.ensureBoss();
    const { lastAttack, strike, ...rest } = b;
    void lastAttack;
    return { ...rest, windupIn: strike ? Math.max(0, strike.at - Date.now()) : 0, windupRadius: strike ? strike.radius : 0, windupX: strike ? strike.x : 0, windupZ: strike ? strike.z : 0 };
  }
}

// ---------------------------------------------------------------------------
// Helpers (miroir du serveur Node)
// ---------------------------------------------------------------------------
function damageEvent(attacker: string, target: string, amount: number, crit: boolean, ability: DamageEvent['ability'], x: number, z: number): DamageEvent {
  return { attacker, target, amount, crit, ability, x: round2(x), z: round2(z) };
}
function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return 'Joueur';
  const cleaned = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_NAME);
  return cleaned.length > 0 ? cleaned : 'Joueur';
}
function sanitizeChat(text: unknown): string {
  if (typeof text !== 'string') return '';
  return text.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
}
function round2(v: number): number { return Math.round(v * 100) / 100; }

function defaultBotStats(): BotStats {
  return {
    kills: 0, deaths: 0, questsDone: 0, potions: 0,
    skills: 0, dodges: 0, shopBuys: 0, bossHits: 0,
    damageDealt: 0, damageTaken: 0, lastAction: 'spawn',
  };
}

/**
 * Migration défensive d'un bot persisté : les toutes premières versions n'avaient
 * ni `brain` ni `items`/`quests`. Les normaliser évite qu'un `/bots/report` lève
 * une TypeError (HTTP 500 opaque) sur un monde créé par une ancienne version.
 */
function normalizeBot(a: Attach): Attach {
  a.isBot = true;
  if (!Number.isFinite(a.level) || a.level < 1) a.level = 1;
  if (!Number.isFinite(a.maxHp) || a.maxHp <= 0) a.maxHp = maxHpForLevel(a.level);
  if (!Number.isFinite(a.hp)) a.hp = a.maxHp;
  if (!Number.isFinite(a.xp)) a.xp = 0;
  if (!Number.isFinite(a.gold)) a.gold = 0;
  if (!a.items || typeof a.items !== 'object') a.items = {};
  if (!Array.isArray(a.quests)) a.quests = [];
  if (!a.readyAt || typeof a.readyAt !== 'object') a.readyAt = { basic: 0, skill: 0, dodge: 0 };
  if (!Number.isFinite(a.readyAt.basic)) a.readyAt.basic = 0;
  if (!Number.isFinite(a.readyAt.skill)) a.readyAt.skill = 0;
  if (!Number.isFinite(a.readyAt.dodge)) a.readyAt.dodge = 0;
  if (!Number.isFinite(a.deadUntil)) a.deadUntil = 0;
  if (!Number.isFinite(a.lastDamagedAt)) a.lastDamagedAt = 0;
  if (!Number.isFinite(a.lastChatAt)) a.lastChatAt = 0;
  if (!Number.isFinite(a.lastWarnAt)) a.lastWarnAt = 0;
  const emptyBits = new Uint8Array(EXPLORE_SIZE);
  if (typeof a.explored !== 'string') a.explored = encodeBits(emptyBits);
  if (!Array.isArray(a.unlocked)) a.unlocked = unlockedZones(EXPLORE_GRID, emptyBits);
  if (!a.brain || typeof a.brain !== 'object') a.brain = { memory: createBotMemory(), stats: defaultBotStats() };
  if (!a.brain.memory || typeof a.brain.memory !== 'object') a.brain.memory = createBotMemory();
  const stats = (a.brain.stats ?? {}) as Partial<BotStats>;
  a.brain.stats = { ...defaultBotStats(), ...stats, lastAction: stats.lastAction ?? 'spawn' };
  return a;
}
