// Moteur de jeu AUTORITAIRE, unique et PUR, partagé par le serveur Node et le Worker Cloudflare :
// joueurs et bots, tick, IA des mobs, combat, quêtes, boutique, chat, exploration, XP,
// mort/réapparition, audit, rapport des bots, profils persistables.
// Aucun import node:/cloudflare, aucune horloge ni hasard global : `now` (ms) et `rng` viennent
// de l'adaptateur et tout message sort par `EngineHost.send`. Les adaptateurs (index.ts) ne font
// que le transport, l'horloge et le stockage.
// Fichier IDENTIQUE dans server/src et server/cloudflare/src (test de parité).

import {
  DAMAGE_ABILITIES_V2, MOB_STATES_V2,
  type BossReward, type ClientToServer, type DamageEvent, type GameCatalog, type MobView, type PlayerProgress,
  type ServerBoss, type ServerPlayer, type ServerToClient, type ToastKind,
} from './protocol.js';
import { applyMove, clamp, clampWorld, facingRot, finite, SPEED, TICK_HZ, WORLD_RADIUS } from './movement.js';
import { RateLimiter } from './ratelimit.js';
import {
  ABILITY, BOSS_WINDUP_MS, RESPAWN_MS, awardXp, canRespawn, canStartStrike, dist, hitsAtImpact,
  leaderboard, makeBoss, maxHpForLevel, rollHit, xpReward, xpToNext,
  type AbilityId, type Boss,
} from './combat.js';
import {
  ITEMS, NPCS, NPC_TALK_RANGE, QUESTS, SHOPS, VILLAGE_CENTER, VILLAGE_SAFE_RADIUS, ZONES,
  acceptQuest, addItem, applyQuestRewards, buyItem, canAcceptQuest, countItem, isQuestCompleted,
  questById, questReady, recordKill, removeItem, turnInQuest, usePotion,
  type QuestState,
} from './gameplay.js';
import {
  MOB_HIT_RADIUS, MOB_TYPES, damageMob, mobGold, mobType, rollMobLoot, spawnWorldMobs, stepMob,
  type Mob,
} from './mobs.js';
import { auditWorld, botName, botTick, buildBotsTelemetry, createBotMemory, type BotMemory } from './bots.js';
import {
  decodeBits, discoverAt, encodeBits, exploreBitsSize, lockedAtFrom, makeExploreGrid, unlockedZones, zoneIdAt,
} from './zones.js';

// ---------------------------------------------------------------------------
// Contrat avec l'adaptateur
// ---------------------------------------------------------------------------
export interface EngineHost {
  /** Message déjà sérialisé pour un joueur humain (à ignorer si sa socket est partie). */
  send(id: string, data: string): void;
  /** Ferme la connexion d'un joueur (4001 : son jeton vient de se connecter ailleurs). */
  close?(id: string, code: number, reason: string): void;
  log?(level: 'info' | 'warn', msg: string): void;
}

export interface EngineOptions {
  server: 'node' | 'cloudflare';
  bots: number;
  bossEnabled: boolean;
  rng: () => number;
  /** Instant de création (ms) : origine de l'uptime quand aucune sauvegarde n'est fournie. */
  now: number;
  /** Tests de charge : nombre de monstres visé (la harde de base est répétée jusqu'à l'atteindre). */
  mobs?: number;
}

/** `hello` validé. `v` : version la plus haute parlée par le client (>= 2 : session en protocole v2). */
export interface Hello { name: unknown; token?: string; v?: number; }

/** Sauvegarde d'un personnage. Version inconnue ou contenu corrompu = joueur neuf. */
export interface PlayerProfile {
  v: 1;
  name: string;
  level: number;
  xp: number;
  hp: number;
  gold: number;
  items: Record<string, number>;
  quests: QuestState[];
  /** Bitset d'exploration en base64 (cf. zones.ts). */
  explored: string;
  x: number;
  z: number;
  /** Date de la sauvegarde (ms). */
  at: number;
}

export interface BotStats {
  kills: number; deaths: number; questsDone: number; potions: number;
  skills: number; dodges: number; shopBuys: number; bossHits: number;
  damageDealt: number; damageTaken: number;
  lastAction: string;
}

export interface Anomaly { at: string; type: string; detail: string; severity?: 'critical' | 'warn'; category?: string; }

/** État durable du monde : bots et compteurs. Les mobs repartent d'une harde fraîche. */
export interface WorldSave {
  v: 1;
  startedAt: number;
  nextId: number;
  tick: number;
  bots: Array<{ id: string; profile: PlayerProfile; memory: BotMemory; stats: BotStats }>;
  anomalies: Anomaly[];
}

// ---------------------------------------------------------------------------
// Pas de simulation : fonctions pures (testées par tests/do-lifecycle.test.ts)
// ---------------------------------------------------------------------------
/**
 * Nombre de sous-pas pour le MOUVEMENT dans un pas long (régime « bots seuls » : dt=2 s).
 * À dt=2, un pas unique fait sauter le joueur/bot de 12 unités : la destination tombe au
 * cœur des zones verrouillées, les deux axes sont bloqués et la découverte de zones ne se
 * déclenche jamais — les bots restent figés à la frontière pendant que les mobs les tapent
 * (constaté en télémétrie le 2026-12-12). Découper en pas de 0,05 s (comme le tick humain)
 * avec découverte entre sous-pas restaure le comportement normal, pour un coût négligeable.
 */
export function movementSubSteps(dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) return 1;
  return Math.min(40, Math.max(1, Math.ceil(dt / 0.05)));
}

/**
 * Cadence de DÉCISION des bots à l'intérieur d'un pas long : toutes les 0,5 s de simulation.
 * À une décision par pas de 2 s, un bot traverse sa cible entre deux décisions (12 u pour une
 * portée de 2,5 u) et ne la frappe jamais. Toutes les 0,5 s (3 u), au moins un point de
 * décision tombe dans le disque d'attaque. À dt=0,05 (1 sous-pas), décision à chaque tick.
 */
export function botDecisionEverySubSteps(subDt: number): number {
  if (!Number.isFinite(subDt) || subDt <= 0) return 1;
  return Math.max(1, Math.round(0.5 / subDt));
}

/**
 * Anti-blocage des bots : au-delà de cette durée de simulation à vouloir bouger sans aucun
 * déplacement réel (frontière de zone verrouillée, cible inatteignable…), le bot est téléporté
 * au village et repart de là. Les humains ne sont jamais téléportés.
 */
export const STUCK_TELEPORT_MS = 15_000;

/** Compteur de blocage : accumule `dtMs` si mouvement intenté sans déplacement, sinon 0. */
export function nextStuckMs(prevMs: number, intended: boolean, moved: boolean, dtMs: number): number {
  if (!intended || moved) return 0;
  const prev = Number.isFinite(prevMs) && prevMs > 0 ? prevMs : 0;
  return prev + Math.max(0, dtMs);
}

// ---------------------------------------------------------------------------
// Constantes et contenu statique
// ---------------------------------------------------------------------------
/** Mouvement des humains sur l'horloge : pas d'intégration (ms) et rattrapage maximal après un trou. */
const MOVE_STEP_MS = 50;
const MOVE_CATCHUP_MS = 250;
/** Protocole v2 : un snapshot tous les 2 ticks (10 Hz). */
const SNAPSHOT_EVERY_TICKS = 2;
/** À 20 Hz, un bot décide tous les 4 ticks (200 ms) ; les bots sont étalés sur les ticks. */
const BOT_DECIDE_TICKS = 4;
/**
 * Zone d'intérêt d'une session v2 : disque centré AOI_AHEAD unités DEVANT le joueur (vers −Z, là
 * où regarde la caméra fixe du client), entrée à AOI_ENTER, sortie à AOI_LEAVE (hystérésis).
 * Vérifié dans le client (caméra à 20 u, écran 16:9, brouillard négligeable à ces distances) :
 * l'écran montre le sol de 8 u derrière le joueur à 40 u devant, sur 39 u de chaque côté au
 * fond ; ce disque couvre tout l'écran (cf. docs/PERF_SYNC.md pour les autres réglages).
 * shortcut: suppose la caméra fixe tournée vers −Z ; si elle devient orientable, remettre AOI_AHEAD à 0 et porter le rayon à ~56.
 */
const AOI_AHEAD = 16;
const AOI_ENTER2 = 45 * 45;
const AOI_LEAVE2 = 52 * 52;
/** Grille spatiale (cellules de 32 u), reconstruite à chaque snapshot. */
const CELL = 32;
const CELLS = Math.ceil((2 * WORLD_RADIUS) / CELL);
/** Plafond en foule : entités suivies par client, les plus proches d'abord. */
const MAX_TRACKED_PLAYERS = 48;
const MAX_TRACKED_MOBS = 40;
/** Plafond atteint : le choix des plus proches est revu tous les 5 snapshots (0,5 s), clients étalés. */
const RESELECT_EVERY = 5;
/** Une entité suivie ne cède sa place qu'à une entité à moins de 80 % de sa distance (0,8²) : pas de va-et-vient. */
const RESELECT_BIAS = 0.64;
/** Dégâts des autres joueurs transmis à un client, par envoi (les siens passent toujours). */
const MAX_DAMAGE_PER_SEND = 24;
/** Répliques des bots : au plus une dans le monde entier par période. */
const BOT_CHAT_EVERY_MS = 20_000;
const MAX_NAME = 24;
const CHAT_MAX = 140;
/** Au-delà, un message entrant est compté invalide sans être analysé. */
const MAX_MSG_CHARS = 4096;
const ANOMALY_MAX = 120;
const MAX_LEVEL = 1000;
/** Jeton de personnage : 128 bits au moins, base64url. Jamais diffusé ni journalisé. */
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** Grille d'exploration partagée (une cellule = EXPLORE_CELL u). Le bitset est par joueur. */
const GRID = makeExploreGrid(ZONES, WORLD_RADIUS);
const GRID_BYTES = exploreBitsSize(GRID);
const SHOP_LIST = Object.entries(SHOPS).map(([npc, items]) => ({ npc, items }));
/** PNJ avec leur zone (statique) : filtre d'atteignabilité des bots. */
const NPC_SPOTS = NPCS.map((n) => ({ id: n.id, x: n.x, z: n.z, zone: zoneIdAt(ZONES, n.x, n.z) }));

const CATALOG: GameCatalog = {
  quests: QUESTS.map((q) => ({
    id: q.id, title: q.title, summary: q.summary, giver: q.giver, turnIn: q.turnIn,
    objectives: q.objectives.map((o) => ({ kind: o.kind, target: o.target, count: o.count, label: o.label })),
    rewards: { xp: q.rewards.xp, gold: q.rewards.gold, items: q.rewards.items },
    requires: q.requires, minLevel: q.minLevel, zone: q.zone,
  })),
  items: Object.values(ITEMS).map((i) => ({ id: i.id, name: i.name, icon: i.icon, description: i.description })),
  npcs: NPCS.map((n) => ({ id: n.id, name: n.name, role: n.role, x: n.x, z: n.z, greeting: n.greeting, zone: n.zone })),
  mobs: Object.values(MOB_TYPES).map((m) => ({ type: m.type, name: m.name, level: m.level, maxHp: m.maxHp })),
  zones: ZONES.map((z) => ({
    id: z.id, name: z.name, description: z.description, levelMin: z.levelMin, levelMax: z.levelMax, poly: z.poly, from: z.from,
    mobs: z.spawns.map((s) => ({ type: s.type, name: mobType(s.type).name, level: mobType(s.type).level })),
  })),
  shops: SHOP_LIST,
  village: { x: VILLAGE_CENTER.x, z: VILLAGE_CENTER.z, safeRadius: VILLAGE_SAFE_RADIUS },
};

/** État répliqué d'une entité (joueur ou monstre), arrondi comme sur le fil, rafraîchi à chaque snapshot. */
interface Rep {
  idJson: string;
  x: number; z: number;
  /** 4e et 5e champs du tuple rapide : rotation et PV (joueur), PV et index d'état (monstre). */
  u: number; v: number;
  /** Champs lents : `w` = 5e champ (joueur : bot 0|1 ; monstre : drapeaux). */
  level: number; maxHp: number; w: number;
  /** Version (incrémentée quand un champ répliqué change) et JSON du tuple rapide (`p`/`m`). */
  ver: number; fast: string;
  /** Tuple court `[id, x, z]`, et version à laquelle `u` ou `v` ont changé pour la dernière fois. */
  short: string; uvVer: number;
  /** Champs lents (`pn`/`mn`) : JSON, et version à laquelle ils ont changé pour la dernière fois. */
  slow: string; slowVer: number;
  /** Plus répliquée : joueur parti, monstre mort ou retiré du monde. */
  gone: boolean;
  /** Variables de travail : dernier rafraîchissement qui l'a vue ; distance² au client en cours et « déjà suivie par lui ». */
  stamp: number; d2: number; tracked: boolean;
}

/** Entités suivies par une session v2 et version envoyée de chacune (tableaux parallèles, compacts en mémoire). */
interface Tracked { reps: Rep[]; sent: number[] }

/** Ce qu'une session v2 connaît déjà (réplication par delta). */
interface View {
  players: Tracked;
  mobs: Tracked;
  /** Dernier bloc `me` envoyé, sans `ackMs`. */
  me: string;
  /** Dégâts en attente (JSON) : joints au prochain snapshot, ou dès ce tick s'ils concernent le client (`urgent`). */
  hits: string[];
  urgent: boolean;
  /** Décalage du tour de réévaluation en foule (étale les clients). */
  phase: number;
}

function cellOf(v: number): number {
  return clamp(Math.floor((v + WORLD_RADIUS) / CELL), 0, CELLS - 1);
}

/** Place les `k` entités les plus proches (champ `d2`) en tête de liste. */
function nearestFirst(list: Rep[], k: number): void {
  if (k >= list.length) return;
  if (k > 8) { list.sort((a, b) => a.d2 - b.d2); return; }
  for (let i = 0; i < k; i += 1) {
    let best = i;
    for (let j = i + 1; j < list.length; j += 1) if (list[j].d2 < list[best].d2) best = j;
    const tmp = list[i]; list[i] = list[best]; list[best] = tmp;
  }
}

interface Player {
  id: string; name: string; x: number; z: number; rot: number; ackSeq: number;
  /** Dernière intention de déplacement (humain : `input` borné ; bot : décision). */
  dx: number; dz: number;
  /** Humains : instant de la dernière intégration du mouvement, et durée déjà appliquée à l'entrée `ackSeq` (ms). */
  movedAt: number; ackMs: number;
  hp: number; maxHp: number; level: number; xp: number; iframesUntil: number;
  readyAt: Record<AbilityId, number>;
  deadUntil: number; lastDamagedAt: number;
  gold: number; items: Record<string, number>; quests: QuestState[];
  explored: Uint8Array; unlocked: string[];
  lastChatAt: number; lastWarnAt: number;
  /** Clé de sauvegarde (dérivée du jeton par l'adaptateur). Absente : client hérité ou bot. */
  key?: string;
  /** Session en protocole v2 (absente : bot ou session v1, servie à l'ancienne). */
  view?: View;
  /** Progression modifiée depuis le dernier `takeDirtyProfiles`. */
  dirty: boolean;
  /** Anti-blocage des bots : position au début du pas et durée passée à pousser sans bouger. */
  fromX: number; fromZ: number; stuckMs: number;
  brain?: { memory: BotMemory; stats: BotStats };
}

export function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return 'Joueur';
  const cleaned = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_NAME);
  return cleaned.length > 0 ? cleaned : 'Joueur';
}
function sanitizeChat(text: unknown): string {
  if (typeof text !== 'string') return '';
  return text.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
}
function round2(v: number): number { return Math.round(v * 100) / 100; }

function damageEvent(attacker: string, target: string, amount: number, crit: boolean, ability: DamageEvent['ability'], x: number, z: number): DamageEvent {
  return { attacker, target, amount, crit, ability, x: round2(x), z: round2(z) };
}

function newBotStats(): BotStats {
  return { kills: 0, deaths: 0, questsDone: 0, potions: 0, skills: 0, dodges: 0, shopBuys: 0, bossHits: 0, damageDealt: 0, damageTaken: 0, lastAction: 'spawn' };
}

function parseMessage(raw: string): ClientToServer | null {
  if (raw.length > MAX_MSG_CHARS) return null;
  let msg: unknown;
  try { msg = JSON.parse(raw); } catch { return null; }
  if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return null;
  return msg as ClientToServer;
}

/** Profil relu du stockage : `null` s'il est absent, corrompu ou d'une version inconnue. */
function readProfile(raw: unknown): PlayerProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (r.v !== 1 || !isNum(r.level) || !isNum(r.xp) || !isNum(r.hp) || !isNum(r.gold) || !isNum(r.x) || !isNum(r.z)) return null;
  if (r.level < 1 || r.level > MAX_LEVEL || r.xp < 0 || r.xp > 1e9 || r.gold < 0) return null;
  if (!r.items || typeof r.items !== 'object' || !Array.isArray(r.quests)) return null;
  // XP au-delà du seuil (barème modifié entre deux versions) : convertie en niveaux.
  const { level, xp } = awardXp(r.level, r.xp, 0);
  const items: Record<string, number> = {};
  for (const [id, n] of Object.entries(r.items)) {
    if (Object.hasOwn(ITEMS, id) && isNum(n) && n >= 1) items[id] = Math.floor(n);
  }
  const quests: QuestState[] = [];
  for (const q of r.quests as Array<Partial<QuestState> | null>) {
    const def = q && typeof q.id === 'string' ? questById(q.id) : undefined;
    const progress = q?.progress;
    if (!q || !def || !Array.isArray(progress) || quests.some((s) => s.id === def.id)) continue;
    const state: QuestState = {
      id: def.id,
      progress: def.objectives.map((o, i) => clamp(Math.floor(finite(progress[i])), 0, o.count)),
      acceptedAt: finite(q.acceptedAt),
    };
    if (isNum(q.completedAt)) state.completedAt = q.completedAt;
    quests.push(state);
  }
  return {
    v: 1, name: sanitizeName(r.name), level, xp, hp: clamp(r.hp, 0, maxHpForLevel(level)), gold: Math.floor(r.gold),
    items, quests, explored: typeof r.explored === 'string' ? r.explored : '',
    x: clampWorld(r.x), z: clampWorld(r.z), at: finite(r.at),
  };
}

// ---------------------------------------------------------------------------
// Moteur
// ---------------------------------------------------------------------------
export class GameEngine {
  private readonly players = new Map<string, Player>();
  /** Humains connectés : seuls destinataires des messages (les bots n'ont pas de socket). */
  private readonly humans = new Set<Player>();
  /** Parmi eux, les sessions v1 : `state` complet, `join`/`leave`/`damage` globaux. */
  private readonly legacy = new Set<Player>();
  /** Protocole v2 : état répliqué des entités, grilles spatiales et numéro du snapshot courant. */
  private readonly playerReps = new Map<string, Rep>();
  private readonly mobReps = new Map<string, Rep>();
  private readonly playerCells: Rep[][] = Array.from({ length: CELLS * CELLS }, () => []);
  private readonly mobCells: Rep[][] = Array.from({ length: CELLS * CELLS }, () => []);
  private snap = 0;
  private lastBotChatAt = 0;
  private readonly bots: Player[] = [];
  private readonly mobs: Mob[];
  /** Zone de chaque mob, calculée au plus une fois par sous-pas (invalidée quand les mobs bougent). */
  private mobZones: Array<string | null> | null = null;
  private boss: Boss | null = null;
  private tick = 0;
  private nextId = 1;
  private readonly startedAt: number;
  private readonly anomalies: Anomaly[] = [];
  private readonly anomalySeen = new Map<string, number>();
  private readonly limiter = new RateLimiter(120, 1000); // 120 msg/s/connexion max
  private readonly perf = { sumMs: 0, samples: 0, maxMs: 0, slow: 0, peakPlayers: 0, invalid: 0, rateLimited: 0 };

  constructor(private readonly host: EngineHost, private readonly opts: EngineOptions, saved?: unknown) {
    this.mobs = spawnWorldMobs(opts.rng);
    // shortcut: harde gonflée pour les tests de charge seulement (`opts.mobs`) ; à retirer quand la densité de monstres du jeu atteindra ces effectifs.
    for (let n = 2; this.mobs.length > 0 && this.mobs.length < (opts.mobs ?? 0); n += 1) {
      this.mobs.push(...spawnWorldMobs(opts.rng).map((m) => ({ ...m, id: `${m.id}x${n}` })));
    }
    const save = saved && typeof saved === 'object' && (saved as { v?: unknown }).v === 1 ? (saved as Partial<WorldSave>) : null;
    this.startedAt = finite(save?.startedAt) || opts.now;
    this.nextId = Math.max(1, Math.floor(finite(save?.nextId)));
    this.tick = Math.max(0, Math.floor(finite(save?.tick)));
    if (Array.isArray(save?.anomalies)) {
      this.anomalies.push(...save.anomalies.filter((a) => a && typeof a.type === 'string' && typeof a.detail === 'string').slice(-ANOMALY_MAX));
    }
    const savedBots = Array.isArray(save?.bots) ? save.bots : [];
    const count = Math.max(0, Math.floor(opts.bots)) || 0;
    for (let i = 0; i < count; i += 1) {
      const id = `b${i + 1}`;
      const old = savedBots.find((b) => b && b.id === id);
      const profile = readProfile(old?.profile);
      const p = this.makePlayer(id, botName(i), profile, opts.now);
      const memory = profile && old?.memory && typeof old.memory === 'object' ? old.memory : null;
      const stats = profile && old?.stats && typeof old.stats === 'object' ? old.stats : null;
      p.brain = { memory: { ...createBotMemory(), ...memory }, stats: { ...newBotStats(), ...stats } };
      if (!profile) {
        // Légère répartition autour du centre : les bots ne se superposent pas entre eux.
        const a = (i / count) * Math.PI * 2;
        p.x = VILLAGE_CENTER.x + Math.cos(a) * 1.6;
        p.z = VILLAGE_CENTER.z + Math.sin(a) * 1.6;
      }
      this.players.set(id, p);
      this.bots.push(p);
    }
  }

  // -------------------------------------------------------------------------
  // Connexions
  // -------------------------------------------------------------------------
  /** `hello` d'une socket qui n'a pas encore rejoint le monde (l'adaptateur charge alors le profil). */
  static parseHello(raw: string): Hello | null {
    const msg = parseMessage(raw);
    if (!msg || msg.t !== 'hello') return null;
    const { name, token, v } = msg as { name?: unknown; token?: unknown; v?: unknown };
    return {
      name,
      token: typeof token === 'string' && TOKEN_RE.test(token) ? token : undefined,
      v: typeof v === 'number' && Number.isFinite(v) ? v : undefined,
    };
  }

  /** Réserve un identifiant de joueur : l'adaptateur y attache sa socket AVANT `join` (qui envoie `welcome`). */
  newId(): string {
    const id = `p${this.nextId}`;
    this.nextId += 1;
    return id;
  }

  /**
   * Fait entrer un humain : profil restauré si fourni et valide, `welcome` pour lui, `join` pour
   * les sessions v1. `key` = clé de sauvegarde opaque (dérivée du jeton) ; `v` = version demandée
   * par son `hello` (>= 2 : protocole v2) ; `id` explicite = ré-hydratation.
   */
  join(hello: { name: unknown; key?: string; v?: number }, profile: unknown, now: number, id = this.newId()): string {
    let saved = readProfile(profile);
    let dirty = false;
    if (hello.key) {
      for (const old of this.humans) {
        if (old.key !== hello.key) continue;
        // Une seule session par jeton : la nouvelle reprend l'état VIVANT, plus frais que le stockage.
        saved = this.profileOf(old, now);
        dirty = old.dirty;
        this.remove(old);
        this.host.close?.(old.id, 4001, 'Connecté ailleurs');
        break;
      }
    }
    // Ré-hydratation : l'id vient de l'attachement, le compteur doit rester au-dessus.
    const n = /^p(\d+)$/.exec(id);
    if (n && Number(n[1]) >= this.nextId) this.nextId = Number(n[1]) + 1;

    const p = this.makePlayer(id, sanitizeName(hello.name), saved, now);
    p.key = hello.key;
    p.dirty = dirty;
    this.players.set(id, p);
    this.humans.add(p);
    this.perf.peakPlayers = Math.max(this.perf.peakPlayers, this.players.size);
    const welcome = {
      t: 'welcome' as const, id, worldRadius: WORLD_RADIUS, speed: SPEED, serverTime: now,
      boss: this.opts.bossEnabled ? this.bossView(now) : null, catalog: CATALOG, me: this.progressOf(p),
    };
    if ((hello.v ?? 0) >= 2) {
      // Session v2 : le monde arrive par les snapshots `s` de sa zone d'intérêt.
      p.view = { players: { reps: [], sent: [] }, mobs: { reps: [], sent: [] }, me: '', hits: [], urgent: false, phase: this.humans.size % RESELECT_EVERY };
      this.send(p, { ...welcome, players: [this.pub(p, now)], v: 2, online: this.players.size });
    } else {
      this.legacy.add(p);
      this.send(p, { ...welcome, players: this.snapshot(now), mobs: this.mobsView() });
    }
    this.broadcastLegacy({ t: 'join', player: this.pub(p, now) }, p);
    return id;
  }

  /** Retire un humain et rend son profil final à persister (`null` : inconnu ou sans jeton). */
  leave(id: string, now: number): { key: string; profile: PlayerProfile } | null {
    const p = this.players.get(id);
    if (!p || p.brain) return null;
    this.remove(p);
    return p.key ? { key: p.key, profile: this.profileOf(p, now) } : null;
  }

  /** Message entrant d'un humain en jeu : anti-spam, validation, puis application des règles. */
  message(id: string, raw: string, now: number): void {
    const p = this.players.get(id);
    if (!p || p.brain) return;
    if (!this.limiter.allow(id, now)) { this.perf.rateLimited += 1; return; }
    const msg = parseMessage(raw);
    if (!msg) { this.perf.invalid += 1; return; }
    try {
      switch (msg.t) {
        case 'input': {
          // L'ancienne intention vaut jusqu'à maintenant, la nouvelle à partir de maintenant.
          this.integrate(p, now);
          // Bornes : pas de NaN/Infinity, magnitude plafonnée à 1 (serveur autoritaire).
          p.dx = clamp(finite(msg.dx), -1, 1);
          p.dz = clamp(finite(msg.dz), -1, 1);
          const seq = finite(msg.seq);
          if (seq > p.ackSeq) { p.ackSeq = seq; p.ackMs = 0; }
          break;
        }
        case 'attack': this.attack(p, msg.ability, now); break;
        case 'quest': this.quest(p, msg.action, msg.id, msg.npc, now); break;
        case 'use': this.use(p, msg.item); break;
        case 'shop': this.shop(p, msg.item, msg.npc); break;
        case 'chat': this.chat(p, msg.text, now); break;
        case 'ping': this.send(p, { t: 'pong', ts: finite(msg.ts) }); break;
      }
    } catch (error) {
      // Un champ au type inattendu ne doit jamais faire tomber le serveur.
      this.perf.invalid += 1;
      this.host.log?.('warn', `[engine] message rejeté : ${String(error)}`);
    }
  }

  // -------------------------------------------------------------------------
  // Tick autoritaire
  // -------------------------------------------------------------------------
  /**
   * Un pas de simulation. Les humains avancent sur l'horloge (`now`, cf. `integrate`) ; les bots
   * et les mobs d'un pas fixe de `dt` secondes (1/20 par défaut). Un pas long (régime « bots
   * seuls », dt=2) est découpé en sous-pas (bots ET mobs), avec décisions des bots toutes les
   * 0,5 s simulées.
   */
  step(now: number, dt = 1 / TICK_HZ): void {
    // Mort : aucune entrée appliquée ; réapparition AU CENTRE DU VILLAGE après RESPAWN_MS.
    const movers: Player[] = [];
    for (const p of this.players.values()) {
      if (p.deadUntil > 0) {
        if (canRespawn(p.deadUntil, now)) this.respawn(p, now);
        continue;
      }
      movers.push(p);
      p.fromX = p.x;
      p.fromZ = p.z;
    }

    for (const p of this.humans) this.integrate(p, now);

    // Bots et mobs : pas fixe, découpé en sous-pas dans un pas long.
    const subSteps = movementSubSteps(dt);
    const subDt = dt / subSteps;
    const decideEvery = botDecisionEverySubSteps(subDt);
    for (let s = 0; s < subSteps; s += 1) {
      // Le temps simulé avance par sous-pas (cooldowns des bots, cadence des mobs).
      const simNow = now + s * subDt * 1000;
      this.runBots(simNow, subSteps === 1 ? BOT_DECIDE_TICKS : s % decideEvery === 0 ? 1 : 0);
      // Un bot tué par un mob au milieu d'un pas long ne bouge plus.
      for (const p of movers) if (p.brain && p.deadUntil <= 0) this.move(p, subDt);
      this.stepMobs(simNow, subDt);
    }

    for (const p of movers) {
      if (!p.brain) continue;
      const intended = Math.hypot(p.dx, p.dz) > 0.0001;
      // Déplacement réel = au moins 25 % de la distance attendue sur le pas : un glissement
      // epsilon le long d'une frontière ne remet pas le compteur à zéro.
      const moved = Math.hypot(p.x - p.fromX, p.z - p.fromZ) > SPEED * dt * 0.25;
      p.stuckMs = nextStuckMs(p.stuckMs, intended, moved, dt * 1000);
      if (p.stuckMs < STUCK_TELEPORT_MS) continue;
      this.host.log?.('warn', `[bots] ${p.id} bloqué ${Math.round(p.stuckMs / 1000)} s sans bouger — téléporté au village.`);
      p.x = VILLAGE_CENTER.x;
      p.z = VILLAGE_CENTER.z;
      p.dx = 0;
      p.dz = 0;
      p.stuckMs = 0;
      // Purge de la cible mémorisée : sinon le bot repart vers le mob inaccessible d'origine.
      p.brain.memory.targetId = null;
    }

    // Régénération hors combat (on peut récupérer sans potion).
    for (const p of this.players.values()) {
      if (p.deadUntil > 0 || p.hp >= p.maxHp || now - p.lastDamagedAt < 6000) continue;
      p.hp = Math.min(p.maxHp, p.hp + 3 * dt);
    }

    if (this.opts.bossEnabled) this.updateBoss(now, dt);
    this.tick += 1;
    // Audit du monde par les bots (détection de bugs moteur/gameplay), 1×/s à 20 Hz.
    if (this.tick % TICK_HZ === 0) this.audit(now);

    this.publish(now);
  }

  /**
   * Décisions des bots vivants : un bot sur `every` à chaque appel, étalés par rang (`every` = 1 :
   * tous, pas long ; 0 : aucun). Entre deux décisions un bot garde sa direction.
   */
  private runBots(now: number, every: number): void {
    for (let i = 0; i < this.bots.length; i += 1) {
      const b = this.bots[i];
      if (every > 0 && (this.tick + i) % every === 0 && b.deadUntil <= 0) this.runBot(b, now);
    }
  }

  /**
   * IA des mobs : passifs au repos, riposte seulement si attaqués, jamais dans le village.
   * Appelée à chaque sous-pas (`now` et `dt` du sous-pas) : dans un pas long, un mob ne saute
   * ni par-dessus sa cible ni par-dessus son point d'origine, et frappe à sa vraie cadence.
   */
  private stepMobs(now: number, dt: number): void {
    this.mobZones = null; // les mobs bougent : zones à recalculer à la prochaine décision de bot
    const hits: DamageEvent[] = [];
    for (let i = 0; i < this.mobs.length; i += 1) {
      const mob = this.mobs[i];
      // stepMob ne lit que la cible du mob : inutile de lui passer tous les joueurs.
      const t = mob.targetId ? this.players.get(mob.targetId) : undefined;
      const r = stepMob(mob, t && t.deadUntil <= 0 ? [{ id: t.id, x: t.x, z: t.z, dead: false }] : [], now, dt, this.opts.rng);
      this.mobs[i] = r.mob;
      const target = r.attack ? this.players.get(r.attack.targetId) : undefined;
      const ev = r.attack && target ? this.damagePlayer(target, r.attack.damage, mob.id, r.mob.x, r.mob.z, 'mob', now) : null;
      if (ev) hits.push(ev);
    }
    if (hits.length > 0) this.damage(hits);
  }

  /** Durée mesurée d'un pas par l'adaptateur (le moteur n'a pas d'horloge) : télémétrie du rapport. */
  recordTick(ms: number): void {
    this.perf.sumMs += ms;
    this.perf.samples += 1;
    if (ms > this.perf.maxMs) this.perf.maxMs = ms;
    if (ms > 25) this.perf.slow += 1;
  }

  /**
   * Humains : le mouvement suit l'HORLOGE, ni le nombre de messages (anti speed-hack) ni la
   * régularité des ticks. L'intention courante est intégrée sur le temps écoulé depuis la
   * dernière intégration, plafonné (serveur figé un instant : pas de bond), par pas de 50 ms au
   * plus pour glisser le long des zones verrouillées.
   */
  private integrate(p: Player, now: number): void {
    const ms = Math.min(now - p.movedAt, MOVE_CATCHUP_MS);
    p.movedAt = now;
    if (ms <= 0 || p.deadUntil > 0) return;
    p.ackMs += ms;
    for (let left = ms; left > 0; left -= MOVE_STEP_MS) this.move(p, Math.min(left, MOVE_STEP_MS) / 1000);
  }

  private move(p: Player, dt: number): void {
    if (p.dx === 0 && p.dz === 0) return;
    const after = applyMove(p, p.dx, p.dz, dt, SPEED, WORLD_RADIUS, lockedAtFrom(ZONES, p.unlocked, p.x, p.z));
    if (after.x === p.x && after.z === p.z) return;
    const rot = facingRot(p.dx, p.dz);
    if (!Number.isNaN(rot)) p.rot = rot;
    p.x = after.x;
    p.z = after.z;
    this.discover(p);
  }

  /** Exploration : marque la cellule sous le joueur, déverrouille la suite si la chaîne est explorée. */
  private discover(p: Player): void {
    if (discoverAt(GRID, p.explored, p.x, p.z) < 0) return;
    p.dirty = true;
    const unlocked = unlockedZones(GRID, p.explored);
    if (unlocked.length === p.unlocked.length) return;
    const fresh = unlocked.filter((id) => !p.unlocked.includes(id));
    p.unlocked = unlocked;
    for (const id of fresh) {
      const z = ZONES.find((zone) => zone.id === id);
      if (z) this.toast(p, 'quest', `Nouvelle zone : ${z.name} (niveaux ${z.levelMin} à ${z.levelMax}).`);
    }
    this.progress(p);
  }

  /** Réapparition serveur : PV max, invulnérabilité de sortie, AU CENTRE DU VILLAGE. */
  private respawn(p: Player, now: number): void {
    p.hp = p.maxHp;
    p.deadUntil = 0;
    p.iframesUntil = now + 1500;
    p.lastDamagedAt = now;
    p.readyAt = { basic: 0, skill: 0, dodge: 0 };
    p.dx = 0;
    p.dz = 0;
    p.x = VILLAGE_CENTER.x;
    p.z = VILLAGE_CENTER.z;
  }

  // -------------------------------------------------------------------------
  // Bots : décision pure (bots.ts) puis application des mêmes règles que les humains
  // -------------------------------------------------------------------------
  private runBot(p: Player, now: number): void {
    const brain = p.brain!;
    const quests = QUESTS.map((def) => {
      const st = p.quests.find((q) => q.id === def.id);
      return {
        id: def.id, giver: def.giver, turnIn: def.turnIn, title: def.title,
        accepted: st !== undefined && !isQuestCompleted(st),
        completed: isQuestCompleted(st),
        ready: st !== undefined && questReady(def, st, p.items),
        available: canAcceptQuest(def, p.quests, p.level).ok,
      };
    });
    // Cibles réellement atteignables uniquement (plaine, zone courante ou déverrouillée, comme
    // isReachableZone) : sans ce filtre, le bot presse indéfiniment la frontière d'une zone
    // verrouillée. Même filtre pour les PNJ : un donneur inaccessible le ferait marcher sans fin.
    const here = zoneIdAt(ZONES, p.x, p.z);
    const reachable = (zone: string | null): boolean => zone === null || zone === here || p.unlocked.includes(zone);
    const mobZones = (this.mobZones ??= this.mobs.map((m) => zoneIdAt(ZONES, m.x, m.z)));
    const boss = this.opts.bossEnabled ? this.bossView(now) : null;
    const { action, memory } = botTick({
      self: { id: p.id, x: p.x, z: p.z, hp: p.hp, maxHp: p.maxHp, level: p.level, dead: p.deadUntil > 0 },
      mobs: this.mobs.filter((m, i) => m.state !== 'dead' && reachable(mobZones[i])),
      npcs: NPC_SPOTS.filter((n) => reachable(n.zone)),
      quests,
      items: p.items,
      safeRadius: VILLAGE_SAFE_RADIUS,
      boss: boss && reachable(zoneIdAt(ZONES, boss.x, boss.z)) ? boss : null,
      gold: p.gold,
      shops: SHOP_LIST,
    }, brain.memory, now, this.opts.rng);
    brain.memory = memory;
    p.dx = action.move.dx;
    p.dz = action.move.dz;
    if (action.usePotion) {
      const before = countItem(p.items, 'potion-soin');
      this.use(p, 'potion-soin');
      if (countItem(p.items, 'potion-soin') < before) brain.stats.potions += 1;
    }
    if (action.buy) {
      const before = countItem(p.items, action.buy.item);
      this.shop(p, action.buy.item, action.buy.npc);
      if (countItem(p.items, action.buy.item) > before) brain.stats.shopBuys += 1;
    }
    if (action.accept) this.quest(p, 'accept', action.accept, action.talk, now);
    if (action.turnIn) {
      const done = (): boolean => isQuestCompleted(p.quests.find((q) => q.id === action.turnIn));
      const wasDone = done();
      this.quest(p, 'turnin', action.turnIn, action.talk, now);
      if (!wasDone && done()) brain.stats.questsDone += 1;
    }
    if (action.attack) this.attack(p, action.attack, now);
    if (action.chat) this.chat(p, action.chat, now);
    brain.stats.lastAction = action.attack ? `attaque ${action.attack}` : action.buy ? `achète ${action.buy.item}` : action.accept ? 'accepte une quête' : action.turnIn ? 'rend une quête' : action.move.dx || action.move.dz ? 'se déplace' : 'observe';
  }

  // -------------------------------------------------------------------------
  // Combat autoritaire (humains + bots) : mobs d'abord, boss seulement si activé
  // -------------------------------------------------------------------------
  private attack(p: Player, abilityRaw: unknown, now: number): void {
    if (p.deadUntil > 0) return;
    const ability: AbilityId = abilityRaw === 'skill' || abilityRaw === 'dodge' ? abilityRaw : 'basic';
    if (now < p.readyAt[ability]) return;
    const ab = ABILITY[ability];
    p.readyAt[ability] = now + ab.cooldownMs;
    if (ability === 'dodge') {
      p.iframesUntil = now + (ab.iframesMs ?? 450);
      if (p.brain) p.brain.stats.dodges += 1;
      return;
    }
    if (p.brain && ability === 'skill') p.brain.stats.skills += 1;

    // Village = zone sûre : pas de combat (sinon on peut « cheeser » les mobs depuis l'enceinte).
    if (Math.hypot(p.x, p.z) < VILLAGE_SAFE_RADIUS) {
      if (now - p.lastWarnAt > 3000) {
        p.lastWarnAt = now;
        this.toast(p, 'danger', 'Pas de combat dans le village — sors de l’enceinte.');
      }
      return;
    }

    const reach = ab.range + MOB_HIT_RADIUS + (ability === 'skill' ? (ab.aoe ?? 0) : 0);
    const inRange = this.mobs
      .map((m, i) => ({ m, i, d: dist(p.x, p.z, m.x, m.z) }))
      .filter((c) => c.m.state !== 'dead' && c.m.hp > 0 && c.d <= reach)
      .sort((u, v) => u.d - v.d);
    if (inRange.length > 0) {
      for (const c of ability === 'skill' ? inRange : [inRange[0]]) this.hitMob(p, c.i, ability, now);
      return;
    }
    if (this.opts.bossEnabled) this.attackBoss(p, ability);
  }

  private hitMob(p: Player, index: number, ability: AbilityId, now: number): void {
    const mob = this.mobs[index];
    const hit = rollHit(ability, p.level, mob.level, this.opts.rng());
    const amount = Math.min(hit.amount, mob.hp);
    if (p.brain) p.brain.stats.damageDealt += amount;
    const { mob: next, killed } = damageMob(mob, amount, p.id, now);
    this.mobs[index] = next;
    this.damage([damageEvent(p.id, next.id, amount, hit.crit, ability, next.x, next.z)]);
    if (killed) this.onMobKilled(next);
  }

  private onMobKilled(mob: Mob): void {
    const def = mobType(mob.type);
    const contributors = Object.entries(mob.contributors).filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1]);
    const topId = contributors[0]?.[0];
    const loot = rollMobLoot(mob.type, this.opts.rng);
    const gold = mobGold(mob.type, this.opts.rng);
    for (const [id] of contributors) {
      const p = this.players.get(id);
      if (!p) continue;
      this.gainXp(p, def.xp);
      const kill = recordKill(p.quests, mob.type);
      p.quests = kill.quests;
      let text = `${def.name} vaincu · +${def.xp} XP`;
      if (id === topId) {
        p.gold += gold;
        for (const l of loot) p.items = addItem(p.items, l.item, l.count);
        if (gold > 0) text += ` · +${gold} or`;
        for (const l of loot) text += ` · ${ITEMS[l.item]?.name ?? l.item} ×${l.count}`;
      }
      if (p.brain) p.brain.stats.kills += 1;
      this.toast(p, 'loot', text);
      for (const questId of kill.touched) {
        const q = questById(questId);
        if (q) this.toast(p, 'quest', `Quête « ${q.title} » : progression enregistrée.`);
      }
      this.progress(p);
    }
  }

  /** Coup reçu par un joueur : i-frames respectées, mort autoritaire, événement à diffuser. */
  private damagePlayer(target: Player, amount: number, attackerId: string, x: number, z: number, ability: DamageEvent['ability'], now: number): DamageEvent | null {
    if (target.deadUntil > 0 || target.iframesUntil > now) return null;
    const real = Math.min(target.hp, amount);
    target.hp = Math.max(0, target.hp - amount);
    target.lastDamagedAt = now;
    if (target.brain) target.brain.stats.damageTaken += real;
    if (target.hp === 0) {
      target.deadUntil = now + RESPAWN_MS;
      if (target.brain) target.brain.stats.deaths += 1;
    }
    return damageEvent(attackerId, target.id, real, false, ability, x, z);
  }

  private gainXp(p: Player, gain: number): void {
    const before = p.level;
    const next = awardXp(p.level, p.xp, gain);
    p.level = next.level;
    p.xp = next.xp;
    p.dirty = true;
    if (next.level > before) {
      p.maxHp = maxHpForLevel(p.level);
      p.hp = p.maxHp;
      this.toast(p, 'level', `Niveau ${p.level} atteint ! PV maximum ${p.maxHp}.`);
    }
  }

  // -------------------------------------------------------------------------
  // Quêtes, boutique, objets, chat (autorité serveur, humains + bots)
  // -------------------------------------------------------------------------
  private nearNpc(p: Player, npcId: string | undefined): boolean {
    if (!npcId) return true; // pas de PNJ fourni : le serveur ne peut pas vérifier la proximité
    const npc = NPCS.find((n) => n.id === npcId);
    return npc !== undefined && dist(p.x, p.z, npc.x, npc.z) <= NPC_TALK_RANGE;
  }

  private quest(p: Player, action: string, id: string, npcId: string | undefined, now: number): void {
    const def = questById(id);
    if (!def) { this.toast(p, 'danger', 'Quête inconnue.'); return; }
    const state = p.quests.find((q) => q.id === def.id);

    if (action === 'accept') {
      if (!this.nearNpc(p, npcId ?? def.giver)) { this.toast(p, 'danger', 'Approche-toi du donneur de quête.'); return; }
      const check = canAcceptQuest(def, p.quests, p.level);
      if (!check.ok) { this.toast(p, 'danger', check.reason ?? 'Quête indisponible.'); return; }
      const next = acceptQuest(p.quests, def, p.items, now);
      p.quests = next.quests;
      p.items = next.items;
      this.toast(p, 'quest', `Quête acceptée : « ${def.title} ».`);
      this.progress(p);
      return;
    }

    if (!state || isQuestCompleted(state)) { this.toast(p, 'danger', 'Quête non active.'); return; }
    if (action === 'turnin') {
      if (!this.nearNpc(p, npcId ?? def.turnIn)) { this.toast(p, 'danger', 'Va voir la personne indiquée pour rendre la quête.'); return; }
      if (!questReady(def, state, p.items)) { this.toast(p, 'danger', 'Objectifs de la quête non terminés.'); return; }
      const turned = turnInQuest(p.quests, def, p.items, now);
      const rewards = applyQuestRewards(def, p.level, p.xp, p.gold, turned.items);
      p.quests = turned.quests;
      p.level = rewards.level;
      p.xp = rewards.xp;
      p.gold = rewards.gold;
      p.items = rewards.items;
      this.toast(p, 'quest', `Quête terminée : « ${def.title} » · +${def.rewards.xp} XP · +${def.rewards.gold} or.`);
      if (rewards.leveledUp) {
        p.maxHp = maxHpForLevel(p.level);
        p.hp = p.maxHp;
        this.toast(p, 'level', `Niveau ${p.level} atteint ! PV maximum ${p.maxHp}.`);
      }
      this.progress(p);
      return;
    }

    if (action !== 'abandon') return; // action inconnue : ignorée (elle valait abandon avant le moteur partagé)
    // abandon : on ne garde pas les objets de départ (anti-abus), la quête redevient disponible.
    p.quests = p.quests.filter((q) => q.id !== def.id);
    for (const it of def.startItems ?? []) p.items = removeItem(p.items, it.id, it.count);
    this.toast(p, 'info', `Quête abandonnée : « ${def.title} ».`);
    this.progress(p);
  }

  private use(p: Player, item: string): void {
    if (item !== 'potion-soin') { this.toast(p, 'danger', 'Objet inutilisable.'); return; }
    const res = usePotion(p.hp, p.maxHp, p.items);
    if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Impossible.'); return; }
    p.hp = res.hp;
    p.items = res.items;
    this.toast(p, 'info', `Potion bue : +${res.healed} PV.`);
    this.progress(p);
  }

  private shop(p: Player, item: string, npcId: string): void {
    if (!this.nearNpc(p, npcId)) { this.toast(p, 'danger', 'Approche-toi de la marchande.'); return; }
    const res = buyItem(npcId, item, p.gold, p.items);
    if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Achat impossible.'); return; }
    p.gold = res.gold;
    p.items = res.items;
    this.toast(p, 'loot', `Achat : ${ITEMS[item]?.name ?? item}.`);
    this.progress(p);
  }

  private chat(p: Player, raw: unknown, now: number): void {
    if (now - p.lastChatAt < 1000) return; // anti-spam
    // Des centaines de bots ne doivent pas noyer le chat : une réplique de bot à la fois dans le monde.
    if (p.brain && now - this.lastBotChatAt < BOT_CHAT_EVERY_MS) return;
    const text = sanitizeChat(raw);
    if (!text) return;
    p.lastChatAt = now;
    if (p.brain) this.lastBotChatAt = now;
    this.broadcast({ t: 'chat', from: p.id, name: p.name, text, at: now });
  }

  // -------------------------------------------------------------------------
  // Boss (code conservé derrière `bossEnabled`, désactivé par décision du propriétaire)
  // -------------------------------------------------------------------------
  private ensureBoss(): Boss {
    if (!this.boss) this.boss = makeBoss(1, WORLD_RADIUS);
    if (this.boss.hp <= 0) this.boss = makeBoss(this.boss.tier + 1, WORLD_RADIUS);
    return this.boss;
  }

  private bossView(now: number): ServerBoss {
    const { lastAttack, strike, ...rest } = this.ensureBoss();
    void lastAttack;
    return { ...rest, windupIn: strike ? Math.max(0, strike.at - now) : 0, windupRadius: strike?.radius ?? 0, windupX: strike?.x ?? 0, windupZ: strike?.z ?? 0 };
  }

  private attackBoss(p: Player, ability: AbilityId): void {
    const b = this.ensureBoss();
    const ab = ABILITY[ability];
    if (b.hp <= 0 || dist(p.x, p.z, b.x, b.z) > ab.range + b.range + (ab.aoe ?? 0)) return;
    const hit = rollHit(ability, p.level, b.level, this.opts.rng());
    b.hp = Math.max(0, b.hp - hit.amount);
    b.contributors[p.id] = (b.contributors[p.id] ?? 0) + hit.amount;
    b.state = b.hp === 0 ? 'dead' : 'aggro';
    if (p.brain) {
      p.brain.stats.bossHits += 1;
      p.brain.stats.damageDealt += hit.amount;
    }
    this.damage([damageEvent(p.id, 'boss', hit.amount, hit.crit, ability, b.x, b.z)]);
    if (b.hp > 0) return;
    const gain = xpReward(b.tier);
    const rewards: BossReward[] = [];
    for (const [id, dealt] of Object.entries(b.contributors)) {
      const c = this.players.get(id);
      if (!c || dealt <= 0) continue;
      const before = c.level;
      this.gainXp(c, gain);
      rewards.push({ id, xp: gain, level: c.level, leveledUp: c.level > before });
    }
    this.broadcast({ t: 'bossDefeated', tier: b.tier, leaderboard: leaderboard(b), rewards });
    this.boss = makeBoss(b.tier + 1, WORLD_RADIUS);
  }

  private updateBoss(now: number, dt: number): void {
    const b = this.ensureBoss();
    if (b.hp <= 0 || this.players.size === 0) return;
    if (b.strike) {
      if (now < b.strike.at) { b.state = 'windup'; return; }
      const strike = b.strike;
      b.strike = null;
      b.state = 'aggro';
      const hits: DamageEvent[] = [];
      for (const p of this.players.values()) {
        if (!hitsAtImpact(p, strike, now)) continue;
        const ev = this.damagePlayer(p, strike.damage, 'boss', p.x, p.z, 'boss', now);
        if (ev) hits.push(ev);
      }
      if (hits.length > 0) this.damage(hits);
      return;
    }
    let best: Player | null = null;
    let bestD = Infinity;
    for (const p of this.players.values()) {
      if (p.deadUntil > 0) continue;
      const d = dist(p.x, p.z, b.x, b.z);
      if (d < bestD) { bestD = d; best = p; }
    }
    b.state = best && bestD < b.range * 4 ? 'aggro' : 'idle';
    if (!best) return;
    const speed = 2.2 * dt;
    const d = bestD || 1;
    if (bestD > b.range) { b.x += ((best.x - b.x) / d) * speed; b.z += ((best.z - b.z) / d) * speed; }
    if (bestD <= b.range + 0.3 && canStartStrike(now, b.lastAttack)) {
      b.lastAttack = now;
      b.strike = { at: now + BOSS_WINDUP_MS, x: best.x, z: best.z, radius: b.range + 0.6, damage: b.damage };
      b.state = 'windup';
    }
  }

  // -------------------------------------------------------------------------
  // Audit du monde + rapport des bots (GET /bots/report)
  // -------------------------------------------------------------------------
  private audit(now: number): void {
    const players = [...this.players.values()].map((p) => ({
      id: p.id, name: p.name, x: p.x, z: p.z, hp: p.hp, maxHp: p.maxHp, level: p.level,
      dead: p.deadUntil > 0, respawnIn: p.deadUntil > 0 ? Math.max(0, p.deadUntil - now) : 0,
      xp: p.xp, gold: p.gold, quests: p.quests,
    }));
    const boss = this.opts.bossEnabled ? this.bossView(now) : null;
    for (const a of auditWorld(players, this.mobs, WORLD_RADIUS, VILLAGE_SAFE_RADIUS, boss)) {
      const sig = `${a.type}:${a.detail}`;
      const last = this.anomalySeen.get(sig);
      if (last !== undefined && now - last < 60_000) continue;
      this.anomalySeen.set(sig, now);
      this.anomalies.push({ at: new Date(now).toISOString(), type: a.type, detail: a.detail, severity: a.severity, category: a.category });
      if (this.anomalies.length > ANOMALY_MAX) this.anomalies.shift();
      this.host.log?.('warn', `[bots] anomalie ${a.type} : ${a.detail}`);
    }
  }

  /** Rapport des bots habitants : forme attendue par scripts/bots/collect.mjs et le triage. */
  report(now: number) {
    const uptimeMs = now - this.startedAt;
    const bots = this.bots.map((p) => {
      const { memory, stats } = p.brain!;
      return {
        name: p.name, level: p.level, xp: p.xp, gold: p.gold, hp: Math.round(p.hp), maxHp: p.maxHp, dead: p.deadUntil > 0,
        kills: stats.kills, deaths: stats.deaths, questsDone: stats.questsDone,
        potions: stats.potions, skills: stats.skills, dodges: stats.dodges,
        shopBuys: stats.shopBuys, bossHits: stats.bossHits,
        damageDealt: stats.damageDealt, damageTaken: stats.damageTaken,
        distance: Math.round(memory.distance), lastAction: stats.lastAction,
        quests: p.quests.map((q) => ({ id: q.id, done: isQuestCompleted(q), progress: q.progress })),
        items: p.items,
      };
    });
    const { perf } = this;
    return {
      at: now,
      server: this.opts.server,
      uptimeMs,
      tick: this.tick,
      world: { players: this.players.size, bots: bots.length, mobs: this.mobs.filter((m) => m.state !== 'dead').length, bossEnabled: this.opts.bossEnabled },
      bots,
      anomalies: this.anomalies,
      ...buildBotsTelemetry(bots, uptimeMs, this.opts.bossEnabled, {
        tickAvgMs: perf.samples > 0 ? perf.sumMs / perf.samples : 0,
        tickMaxMs: perf.maxMs,
        slowTicks: perf.slow,
        wsPeakPlayers: Math.max(perf.peakPlayers, this.players.size),
        wsInvalidMsgs: perf.invalid,
        wsRateLimited: perf.rateLimited,
      }),
    };
  }

  // -------------------------------------------------------------------------
  // Persistance (le stockage appartient à l'adaptateur)
  // -------------------------------------------------------------------------
  /** Bots et compteurs, pour reprendre après un redémarrage. */
  save(now: number): WorldSave {
    return {
      v: 1, startedAt: this.startedAt, nextId: this.nextId, tick: this.tick,
      bots: this.bots.map((p) => ({ id: p.id, profile: this.profileOf(p, now), memory: p.brain!.memory, stats: { ...p.brain!.stats } })),
      anomalies: [...this.anomalies],
    };
  }

  /** Profils dont la progression a changé depuis le dernier appel (position et PV suivent). */
  takeDirtyProfiles(now: number): Array<{ key: string; profile: PlayerProfile }> {
    const out: Array<{ key: string; profile: PlayerProfile }> = [];
    for (const p of this.humans) {
      if (!p.dirty || !p.key) continue;
      p.dirty = false;
      out.push({ key: p.key, profile: this.profileOf(p, now) });
    }
    return out;
  }

  private profileOf(p: Player, now: number): PlayerProfile {
    return {
      v: 1, name: p.name, level: p.level, xp: p.xp, hp: p.hp, gold: p.gold, items: p.items, quests: p.quests,
      explored: encodeBits(p.explored), x: p.x, z: p.z, at: now,
    };
  }

  private makePlayer(id: string, name: string, profile: PlayerProfile | null, now: number): Player {
    const level = profile?.level ?? 1;
    const maxHp = maxHpForLevel(level);
    const hp = profile?.hp ?? maxHp;
    const explored = decodeBits(profile?.explored, GRID_BYTES);
    const x = profile?.x ?? VILLAGE_CENTER.x;
    const z = profile?.z ?? VILLAGE_CENTER.z;
    return {
      id, name, x, z, rot: 0, ackSeq: 0, dx: 0, dz: 0, movedAt: now, ackMs: 0,
      hp, maxHp, level, xp: profile?.xp ?? 0, iframesUntil: 0,
      readyAt: { basic: 0, skill: 0, dodge: 0 },
      // Sauvegardé mort : le délai de réapparition repart (pas de résurrection par reconnexion).
      deadUntil: hp <= 0 ? now + RESPAWN_MS : 0,
      lastDamagedAt: 0,
      gold: profile?.gold ?? 0, items: profile?.items ?? {}, quests: profile?.quests ?? [],
      explored, unlocked: unlockedZones(GRID, explored), lastChatAt: 0, lastWarnAt: 0,
      dirty: false, fromX: x, fromZ: z, stuckMs: 0,
    };
  }

  private remove(p: Player): void {
    this.players.delete(p.id);
    this.humans.delete(p);
    this.legacy.delete(p);
    this.limiter.reset(p.id);
    this.broadcastLegacy({ t: 'leave', id: p.id });
  }

  // -------------------------------------------------------------------------
  // Émission des messages (seuls points de sortie vers les sockets) et vues
  // -------------------------------------------------------------------------
  private send(p: Player, msg: ServerToClient): void {
    if (!p.brain) this.host.send(p.id, JSON.stringify(msg));
  }

  private broadcast(msg: ServerToClient, except?: Player): void {
    if (this.humans.size === 0) return;
    const data = JSON.stringify(msg); // une seule sérialisation pour tous
    for (const p of this.humans) if (p !== except) this.host.send(p.id, data);
  }

  private toast(p: Player, kind: ToastKind, text: string): void {
    this.send(p, { t: 'toast', kind, text });
  }

  /** Sessions v1 : messages hérités (`state`, `join`, `leave`, `damage`), sérialisés une seule fois. */
  private broadcastLegacy(msg: ServerToClient, except?: Player): void {
    if (this.legacy.size === 0) return;
    const data = JSON.stringify(msg);
    for (const p of this.legacy) if (p !== except) this.host.send(p.id, data);
  }

  /**
   * Dégâts : tous pour les sessions v1 ; pour une session v2, ceux de sa zone d'intérêt
   * (plafonnés, joints au prochain snapshot) et toujours ceux dont elle est l'attaquant ou la
   * cible (envoyés dès la fin de ce tick).
   */
  private damage(events: DamageEvent[]): void {
    this.broadcastLegacy({ t: 'damage', events });
    if (this.humans.size === this.legacy.size) return;
    for (const e of events) {
      let json = '';
      for (const p of this.humans) {
        const view = p.view;
        if (!view) continue;
        if (e.attacker === p.id || e.target === p.id) view.urgent = true;
        else {
          if (view.hits.length >= MAX_DAMAGE_PER_SEND) continue;
          const dx = e.x - p.x;
          const dz = e.z - (p.z - AOI_AHEAD);
          if (dx * dx + dz * dz > AOI_ENTER2) continue;
        }
        json ||= `[${JSON.stringify(e.attacker)},${JSON.stringify(e.target)},${e.amount},${e.crit ? 1 : 0},${DAMAGE_ABILITIES_V2.indexOf(e.ability)},${e.x},${e.z}]`;
        view.hits.push(json);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Diffusion de fin de tick : `state` complet (v1), snapshots par zone d'intérêt (v2)
  // -------------------------------------------------------------------------
  private publish(now: number): void {
    if (this.legacy.size > 0) {
      // Mobs diffusés un tick sur deux (10 Hz) ; le client interpole.
      this.broadcastLegacy({
        t: 'state', players: this.snapshot(now), tick: this.tick, serverTime: now,
        boss: this.opts.bossEnabled ? this.bossView(now) : null,
        mobs: this.tick % 2 === 0 ? this.mobsView() : undefined,
      });
    }
    if (this.humans.size === this.legacy.size) return;
    // Sessions v2 : un message `s` par client, seulement s'il y a quelque chose à dire.
    const full = this.tick % SNAPSHOT_EVERY_TICKS === 0;
    if (full) this.refreshReps();
    const boss = full && this.opts.bossEnabled ? `,"boss":${JSON.stringify(this.bossView(now))}` : '';
    for (const p of this.humans) {
      const view = p.view;
      if (!view) continue;
      let body = full ? this.snapshotFor(p, view, now) + boss : '';
      // Chaque message coûte un appel système par client : seuls ses propres dégâts n'attendent pas le snapshot.
      if (view.hits.length > 0 && (full || view.urgent)) {
        body += `,"d":[${view.hits.join()}]`;
        view.hits.length = 0;
        view.urgent = false;
      }
      if (body) this.host.send(p.id, `{"t":"s","ts":${now}${body}}`);
    }
  }

  /** État répliqué de toutes les entités (versions incrémentées au changement) et grilles spatiales. */
  private refreshReps(): void {
    this.snap += 1;
    for (const cell of this.playerCells) cell.length = 0;
    for (const cell of this.mobCells) cell.length = 0;
    for (const p of this.players.values()) {
      // PV entiers : 0 = mort, un vivant en montre toujours au moins 1.
      const hp = p.deadUntil > 0 ? 0 : Math.max(1, Math.round(p.hp));
      this.touch(this.playerReps, this.playerCells, p.id, p.name, p.brain ? 1 : 0, round2(p.x), round2(p.z), round2(p.rot), hp, p.level, p.maxHp, false);
    }
    for (const m of this.mobs) {
      const dead = m.state === 'dead';
      // État = index dans la table du protocole (un état inconnu de la table est montré « idle ») ;
      // drapeaux (`mn`) à 0 : aucun n'est encore défini (réservé : 1 = élite).
      const state = Math.max(0, (MOB_STATES_V2 as readonly string[]).indexOf(m.state));
      this.touch(this.mobReps, this.mobCells, m.id, m.type, 0, round2(m.x), round2(m.z), dead ? 0 : Math.max(1, Math.round(m.hp)), state, m.level, m.maxHp, dead);
    }
    // Entités disparues (joueur parti, monstre retiré) : les clients qui les suivent les retirent.
    for (const reps of [this.playerReps, this.mobReps]) {
      if (reps.size === (reps === this.playerReps ? this.players.size : this.mobs.length)) continue;
      for (const [id, r] of reps) if (r.stamp !== this.snap) { r.gone = true; reps.delete(id); }
    }
  }

  /** Rafraîchit une entité : tuple rapide `[id, x, z, u, v]` (court : `[id, x, z]`), champs lents `[id, label, level, maxHp, w]`. */
  private touch(reps: Map<string, Rep>, cells: Rep[][], id: string, label: string, w: number, x: number, z: number, u: number, v: number, level: number, maxHp: number, gone: boolean): void {
    let r = reps.get(id);
    if (!r) {
      r = { idJson: JSON.stringify(id), x: NaN, z: NaN, u: NaN, v: NaN, level: -1, maxHp: 0, w: 0, ver: 0, fast: '', short: '', uvVer: 0, slow: '', slowVer: 0, gone, stamp: 0, d2: 0, tracked: false };
      reps.set(id, r);
    }
    r.stamp = this.snap;
    r.gone = gone;
    const slow = r.level !== level || r.maxHp !== maxHp || r.w !== w;
    const uv = r.u !== u || r.v !== v;
    if (slow || uv || r.x !== x || r.z !== z) {
      r.x = x; r.z = z; r.u = u; r.v = v;
      r.ver += 1;
      if (uv) r.uvVer = r.ver;
      r.short = `[${r.idJson},${x},${z}]`;
      r.fast = `[${r.idJson},${x},${z},${u},${v}]`;
    }
    if (slow) {
      r.level = level; r.maxHp = maxHp; r.w = w;
      r.slowVer = r.ver;
      r.slow = `[${r.idJson},${JSON.stringify(label)},${level},${maxHp},${w}]`;
    }
    if (!gone) cells[cellOf(z) * CELLS + cellOf(x)].push(r);
  }

  /** Corps du snapshot d'un client : `me` s'il a changé, puis entrées, mises à jour et sorties de sa zone d'intérêt. */
  private snapshotFor(p: Player, view: View, now: number): string {
    let body = '';
    const hp = p.deadUntil > 0 ? 0 : Math.max(1, Math.round(p.hp));
    const head = `${round2(p.x)},${round2(p.z)},${p.ackSeq}`;
    const tail = `${hp},${p.maxHp},${p.level},${p.xp},${xpToNext(p.level)},${Math.max(0, Math.round(p.iframesUntil - now))},${Math.max(0, Math.round(p.deadUntil - now))}`;
    // `ackMs` change à chaque tick : il ne suffit pas à justifier un envoi.
    if (head + tail !== view.me) {
      view.me = head + tail;
      body += `,"me":[${head},${Math.round(p.ackMs)},${tail}]`;
    }
    const cx = p.x;
    const cz = p.z - AOI_AHEAD;
    const reselect = (this.snap + view.phase) % RESELECT_EVERY === 0;
    const { fast, slow, gone } = this.out;
    this.track(view.players, this.playerCells, cx, cz, MAX_TRACKED_PLAYERS, reselect, this.playerReps.get(p.id));
    if (slow.length > 0) body += `,"pn":[${slow.join()}]`;
    if (fast.length > 0) body += `,"p":[${fast.join()}]`;
    if (gone.length > 0) body += `,"pg":[${gone.join()}]`;
    this.track(view.mobs, this.mobCells, cx, cz, MAX_TRACKED_MOBS, reselect);
    if (slow.length > 0) body += `,"mn":[${slow.join()}]`;
    if (fast.length > 0) body += `,"m":[${fast.join()}]`;
    if (gone.length > 0) body += `,"mg":[${gone.join()}]`;
    return body;
  }

  /** Tampons réutilisés par `track` (aucune allocation par client et par snapshot). */
  private readonly out = { fast: [] as string[], slow: [] as string[], gone: [] as string[], cand: [] as Rep[] };

  /**
   * Zone d'intérêt d'un client pour une famille d'entités : sorties (hors zone, disparues),
   * mises à jour (version différente de celle envoyée), puis entrées par la grille, les plus
   * proches d'abord, sans dépasser `cap`. Remplit `this.out` (JSON prêts à joindre).
   */
  private track(known: Tracked, cells: Rep[][], cx: number, cz: number, cap: number, reselect: boolean, self?: Rep): void {
    const { fast, slow, gone, cand } = this.out;
    fast.length = 0; slow.length = 0; gone.length = 0; cand.length = 0;
    const { reps, sent } = known;
    for (let i = reps.length - 1; i >= 0; i -= 1) {
      const r = reps[i];
      const dx = r.x - cx;
      const dz = r.z - cz;
      r.d2 = dx * dx + dz * dz;
      if (r.gone || r.d2 > AOI_LEAVE2) {
        // Monstre mort : son dernier état (PV à 0) part avant le retrait, le client sait qu'il est mort.
        if (r.gone && sent[i] !== r.ver) fast.push(r.fast);
        gone.push(r.idJson);
        // La dernière entrée (déjà traitée : le parcours descend) prend la place libérée.
        reps[i] = reps[reps.length - 1];
        sent[i] = sent[sent.length - 1];
        reps.pop();
        sent.pop();
        continue;
      }
      if (sent[i] === r.ver) continue;
      if (sent[i] < r.slowVer) slow.push(r.slow);
      // Seule la position a changé depuis ce que ce client a reçu : tuple court (un tiers d'octets en moins).
      fast.push(sent[i] < r.uvVer ? r.fast : r.short);
      sent[i] = r.ver;
    }
    const room = cap - reps.length;
    if (room <= 0 && !reselect) return;

    // Candidates : entités non suivies dans le rayon d'entrée (cellules de la grille qui le recouvrent).
    for (const r of reps) r.tracked = true;
    const reach = Math.sqrt(AOI_ENTER2);
    const i1 = cellOf(cx + reach);
    const j1 = cellOf(cz + reach);
    for (let j = cellOf(cz - reach); j <= j1; j += 1) {
      for (let i = cellOf(cx - reach); i <= i1; i += 1) {
        for (const r of cells[j * CELLS + i]) {
          const dx = r.x - cx;
          const dz = r.z - cz;
          const d2 = dx * dx + dz * dz;
          if (d2 > AOI_ENTER2 || r === self || r.tracked) continue;
          r.d2 = d2;
          cand.push(r);
        }
      }
    }
    for (const r of reps) r.tracked = false;
    if (cand.length === 0) return;
    const admit = (r: Rep, i: number): void => {
      reps[i] = r;
      sent[i] = r.ver;
      slow.push(r.slow);
      fast.push(r.fast);
    };
    if (room > 0) {
      nearestFirst(cand, room);
      for (let n = 0; n < room && n < cand.length; n += 1) admit(cand[n], reps.length);
      return;
    }
    // Foule (plafond atteint) : une suivie cède sa place à une candidate nettement plus proche.
    const order = reps.map((_, i) => i).sort((a, b) => reps[b].d2 - reps[a].d2);
    const far = reps[order[0]].d2 * RESELECT_BIAS;
    const near = cand.filter((r) => r.d2 < far).sort((a, b) => a.d2 - b.d2);
    for (let n = 0; n < near.length && n < order.length && near[n].d2 < reps[order[n]].d2 * RESELECT_BIAS; n += 1) {
      gone.push(reps[order[n]].idJson);
      admit(near[n], order[n]);
    }
  }

  /** Progression personnelle modifiée : à sauvegarder et à renvoyer au joueur. */
  private progress(p: Player): void {
    p.dirty = true;
    this.send(p, { t: 'progress', progress: this.progressOf(p) });
  }

  private progressOf(p: Player): PlayerProgress {
    return { gold: p.gold, items: { ...p.items }, quests: p.quests.map((q) => ({ id: q.id, progress: [...q.progress], acceptedAt: q.acceptedAt, completedAt: q.completedAt })), unlocked: p.unlocked };
  }

  private snapshot(now: number): ServerPlayer[] {
    return [...this.players.values()].map((p) => this.pub(p, now));
  }

  private pub(p: Player, now: number): ServerPlayer {
    return {
      id: p.id, name: p.name, x: round2(p.x), z: round2(p.z), rot: p.rot, ackSeq: p.ackSeq,
      hp: Math.round(p.hp), maxHp: p.maxHp, level: p.level, xp: p.xp, xpToNext: xpToNext(p.level),
      iframesUntil: p.iframesUntil, dead: p.deadUntil > 0, respawnIn: Math.max(0, p.deadUntil - now),
      bot: p.brain ? true : undefined,
      deaths: p.brain ? p.brain.stats.deaths : undefined, // décès du bot (humain : absent)
    };
  }

  private mobsView(): MobView[] {
    return this.mobs
      .filter((m) => m.state !== 'dead')
      .map((m) => ({ id: m.id, type: m.type, x: round2(m.x), z: round2(m.z), hp: Math.round(m.hp), maxHp: m.maxHp, level: m.level, state: m.state }));
  }
}
