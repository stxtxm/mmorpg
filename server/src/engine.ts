// Moteur de jeu AUTORITAIRE, unique et PUR, partagé par le serveur Node et le Worker Cloudflare :
// joueurs et bots, tick, IA des mobs, combat, quêtes, boutique, chat, exploration, XP,
// mort/réapparition, audit, rapport des bots, profils persistables.
// Aucun import node:/cloudflare, aucune horloge ni hasard global : `now` (ms) et `rng` viennent
// de l'adaptateur et tout message sort par `EngineHost.send`. Les adaptateurs (index.ts) ne font
// que le transport, l'horloge et le stockage.
// Fichier IDENTIQUE dans server/src et server/cloudflare/src (test de parité).

import {
  DAMAGE_ABILITIES_V2, LEADERBOARD_MAX, MOB_STATES_V2,
  type BossReward, type BountyView, type ClientToServer, type DamageEvent, type GameCatalog, type GardenState, type LeaderboardEntry, type MobView, type PlayerProgress,
  type QuestView, type ServerBoss, type ServerPlayer, type ServerToClient, type ToastKind,
} from './protocol.js';
import { POIS, type Poi } from './geography.js';
import { applyMove, clamp, clampWorld, facingRot, finite, skirt, SPEED, TICK_HZ, WORLD_RADIUS, type Vec2 } from './movement.js';
import { LEVEL_NEWS, applyBuildHome, collectionView, homeCatalog, homeView, retroCollectionLog, sanitizeCollectionLog, sanitizeHome, updateCollectionLog, HOME_BUILD_ACTION, HOME_PREFIX, type CollectionEvent, type CollectionLog, type HomeState } from './gameplay.js';
import { zoneProgress } from './zones.js';
import { SHORTCUT_CHANNEL_MS, SHORTCUT_PREFIX, shortcutById, shortcutEndNear, shortcutOther, shortcutRefusal, type ShortcutEnd } from './shortcuts.js';
import { RateLimiter } from './ratelimit.js';
import { freeSpot } from './solids.js';
import {
  ABILITY, BOSS_WINDUP_MS, CLEAVE_RADIUS, CLEAVE_RATIO, MAX_LEVEL, REGEN_DELAY_MS, REGEN_RATIO, RESPAWN_MS, awardXp, canRespawn, canStartStrike,
  deathFee, dist, hitsAtImpact, killShares, leaderboard, makeBoss, maxHpForLevel, rollHit, xpFactor, xpReward, xpToNext,
  type AbilityId, type Boss,
} from './combat.js';
import {
  ALL_DAILY_QUESTS, BOUNTY_ABANDON_COOLDOWN_MS, BOUNTY_NPC, DAY_MS, ENCOUNTER_CALM_MS, ENCOUNTER_COOLDOWN_MS, ENCOUNTER_NPC, ENCOUNTER_SPAWN_DISTANCE, ENCOUNTER_SPAWN_MS,
  ENCOUNTER_TTL_MS, GARDEN_NPC, GARDEN_SEEDS, GEAR, GEAR_NPC, ITEMS, NPCS, NPC_TALK_RANGE, POTIONS, POTION_COOLDOWN_MS, QUESTS,
  RECALL_CHANNEL_MS, RECALL_ITEM, REPUTATION_THRESHOLDS, SELL, SHOPS, VILLAGE_CENTER, VILLAGE_SAFE_RADIUS, WAYPOINT_COOLDOWN_MS, WAYPOINT_PREFIX, ZONES,
  acceptQuest, addItem, applyQuestRewards, applyReputationDecay, bountyOffer, bountyTemplate, buyGardenSeed, buyItem, canAcceptQuest, countItem, dailyOffers, dayIndex, encounterOffer,
  gardenSeedById, harvestGarden, hasGarden, isQuestCompleted, npcGreeting, plantSeed, purgeDailies, questById, questReady, recallRefusal, recordBountyKill, recordKill, recordVisit, removeItem, reputationLevel, sanitizeGarden, sellItem, shopFor,
  turnInQuest, unlockSeed, upgradeGear, usePotion, waypointRefusal, zoneCenter,
  type BountyState, type Gear, type QuestDef, type QuestState,
} from './gameplay.js';
import {
  MOB_HIT_RADIUS, MOB_TYPES, aggroTarget, damageMob, engageMob, mobGold, mobType, packAssist, pickTarget, rebalanceMobs,
  rollMobLoot, spawnWorldMobs, splashTargets, stepMob,
  type Mob,
} from './mobs.js';
import {
  auditWorld, botName, botTick, buildBalance, buildBotsTelemetry, createBotMemory, newBotBalance, readBotBalance,
  type BalanceInput, type BotBalance, type BotMemory, type BotQuestView,
} from './bots.js';
import {
  cellIndexAt, decodeBits, discoverAt, encodeBits, exploreBitsSize, lockedAtFrom, makeExploreGrid, unlockedZones, zoneIdAt,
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
  /**
   * À 20 Hz, un bot décide tous les N ticks (défaut BOT_DECIDE_TICKS, qui ménage le CPU en jeu). La
   * simulation d'équilibrage passe 1 : ses bots de référence frappent dès la recharge, comme un joueur.
   */
  botDecideTicks?: number;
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
  // Champs ajoutés par la refonte du gameplay : facultatifs, un profil d'avant reste lisible.
  /** Fin du délai des potions (ms) : une reconnexion ne le remet pas à zéro. */
  potionReadyAt?: number;
  /** Paliers d'équipement (absent = aucun). */
  gear?: Gear;
  /** Journal de collection persistant (bestiaire, objets uniques, exploration, PNJ). */
  collectionLog?: CollectionLog;
  /** Prime de chasse active de Rowan, rotation déterministe et fin du délai après abandon. */
  bounty?: BountyState;
  bountySeq?: number;
  bountyReadyAt?: number;
  garden?: GardenState;
  /** Foyer personnel (absent d'un ancien profil = foyer vide). */
  home?: HomeState;
}

export interface BotStats {
  kills: number; deaths: number; questsDone: number; potions: number;
  skills: number; dodges: number; shopBuys: number; bossHits: number;
  damageDealt: number; damageTaken: number;
  lastAction: string;
}

export interface Anomaly { at: string; type: string; detail: string; severity?: 'critical' | 'warn'; category?: string; }

/**
 * État durable du monde : bots et compteurs. Les mobs repartent d'une harde fraîche.
 * `v: 2` = refonte du gameplay : une sauvegarde d'avant (bots de niveau 80, des milliers d'or)
 * est ignorée, les bots repartent de zéro.
 */
export interface WorldSave {
  v: 2;
  startedAt: number;
  nextId: number;
  tick: number;
  bots: Array<{ id: string; profile: PlayerProfile; memory: BotMemory; stats: BotStats; balance: BotBalance }>;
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
/** Avant d'en arriver là, il renonce à la ligne droite et repasse par le village à pied. */
export const STUCK_DETOUR_MS = 4_000;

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
 * L'horizon est à l'écran : c'est ce disque qui borne ce qu'on voit vivre. Au réglage par défaut il couvre toute la
 * largeur d'un écran 16:9 jusqu'à 49 u devant le joueur, et son axe jusqu'à 88 u (cf. docs/PERF_SYNC.md).
 * shortcut: suppose la caméra fixe tournée vers −Z ; si elle devient orientable, remettre AOI_AHEAD à 0.
 */
const AOI_AHEAD = 28;
const AOI_ENTER2 = 60 * 60;
const AOI_LEAVE2 = 68 * 68;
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
/** Jeton de personnage : 128 bits au moins, base64url. Jamais diffusé ni journalisé. */
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** Grille d'exploration partagée (une cellule = EXPLORE_CELL u). Le bitset est par joueur. */
const GRID = makeExploreGrid(ZONES, WORLD_RADIUS);
const GRID_BYTES = exploreBitsSize(GRID);
/** Lieu-dit de chaque cellule qui en contient un. */
const POI_AT = new Map(POIS.map((p) => [cellIndexAt(GRID, p.x, p.z), p]));
/** Découvrir un lieu-dit rapporte cette part de l'XP du niveau en cours. */
const POI_XP = 0.05;
const SHOP_LIST = Object.entries(SHOPS).map(([npc, items]) => ({ npc, items }));
/** PNJ avec leur zone (statique) : filtre d'atteignabilité des bots. */
const NPC_SPOTS = NPCS.map((n) => ({ id: n.id, x: n.x, z: n.z, zone: zoneIdAt(ZONES, n.x, n.z) }));

const questView = (q: QuestDef): QuestView => ({
  id: q.id, title: q.title, summary: q.summary, giver: q.giver, turnIn: q.turnIn,
  objectives: q.objectives.map((o) => ({ kind: o.kind, target: o.target, count: o.count, label: o.label })),
  rewards: { xp: q.rewards.xp, gold: q.rewards.gold, items: q.rewards.items },
  requires: q.requires, minLevel: q.minLevel, zone: q.zone, maxLevel: q.maxLevel,
});

/** PNJ tels que les voit un joueur de cette réputation d'Edda (fonction hissée : le catalogue s'en sert). */
function npcViews(reputation: number): GameCatalog['npcs'] {
  return NPCS.map((n) => ({ id: n.id, name: n.name, role: n.role, x: n.x, z: n.z, greeting: npcGreeting(n, reputation), zone: n.zone, lines: n.story?.map((l) => ({ after: l.after, text: npcGreeting(n, reputation, l.text) })) }));
}

const CATALOG: GameCatalog = {
  // Les contrats du jour sont à part : un client qui ne les connaît pas ne les propose pas.
  quests: QUESTS.filter((q) => !q.daily).map(questView),
  dailies: ALL_DAILY_QUESTS.map(questView),
  items: Object.values(ITEMS).map((i) => ({ id: i.id, name: i.name, icon: i.icon, description: i.description, heal: POTIONS[i.id], recall: i.id === RECALL_ITEM ? true : undefined, sell: SELL[i.id] })),
  npcs: npcViews(0),
  mobs: Object.values(MOB_TYPES).map((m) => ({ type: m.type, name: m.name, level: m.level, maxHp: m.maxHp, elite: m.elite, slam: m.slam })),
  zones: ZONES.map((z) => ({
    id: z.id, name: z.name, description: z.description, levelMin: z.levelMin, levelMax: z.levelMax, poly: z.poly, from: z.from,
    mobs: z.spawns.map((s) => ({ type: s.type, name: mobType(s.type).name, level: mobType(s.type).level })),
  })),
  shops: SHOP_LIST,
  village: { x: VILLAGE_CENTER.x, z: VILLAGE_CENTER.z, safeRadius: VILLAGE_SAFE_RADIUS },
  maxLevel: MAX_LEVEL,
  potionCooldownMs: POTION_COOLDOWN_MS,
  gear: { npc: GEAR_NPC, ...GEAR },
  garden: GARDEN_SEEDS,
  home: homeCatalog(),
};

/** Catalogue du joueur : même contenu que CATALOG, PNJ accordés à sa réputation d'Edda. */
function catalogFor(reputation: number): GameCatalog {
  const npcs = npcViews(reputation);
  return npcs.every((n, i) => n.greeting === CATALOG.npcs[i].greeting) ? CATALOG : { ...CATALOG, npcs };
}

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
  /** Journal de collection modifié, à joindre au prochain snapshot. */
  clog: boolean;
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
  /** Dernier instant où un monstre le poursuivait (pas de régénération) ; fin du délai des potions. */
  lastThreatAt: number; potionReadyAt: number;
  /** Canalisation de pierre de rappel en cours : échéance (0 = aucune) et position de départ. */
  recallUntil: number; recallX: number; recallZ: number;
  /** Fin du cooldown partagé waypoints / pierre de rappel après une téléportation (0 = prêt). */
  teleportReadyAt: number;
  /** Rencontre itinérante active (PNJ temporaire propre au joueur), cooldown et début du calme éligible. */
  encounter?: { id: string; x: number; z: number; expiresAt: number };
  encounterReadyAt: number; encounterSince: number;
  /** Canalisation de raccourci de terrain en cours (éphémère, non sauvegardée). */
  shortcut?: { until: number; x: number; z: number; to: ShortcutEnd };
  gold: number; items: Record<string, number>; quests: QuestState[]; gear: Gear; collectionLog: CollectionLog;
  /** Prime de chasse active, nombre de primes acceptées (rotation) et fin du délai après abandon. */
  bounty: BountyState | null; bountySeq: number; bountyReadyAt: number;
  garden: GardenState;
  home: HomeState;
  /** Jour UTC connu du joueur : ses contrats d'un autre jour ont été purgés. */
  day: number;
  /** Réputation d'Edda (points et dernier jour UTC appliqué) : état en mémoire, hors profil. */
  reputation: number; reputationDay: number;
  /** Exploration ; `cell` = cellule occupée au dernier passage de `discover`. */
  explored: Uint8Array; unlocked: string[]; cell: number;
  lastChatAt: number; lastWarnAt: number;
  /** Clé de sauvegarde (dérivée du jeton par l'adaptateur). Absente : client hérité ou bot. */
  key?: string;
  /** Session en protocole v2 (absente : bot ou session v1, servie à l'ancienne). */
  view?: View;
  /** Progression modifiée depuis le dernier `takeDirtyProfiles`. */
  dirty: boolean;
  /** Anti-blocage des bots : position au début du pas et durée passée à pousser sans bouger. */
  fromX: number; fromZ: number; stuckMs: number;
  /** Écart au cap d'un bot qui contourne un obstacle (`skirt`). */
  turn: number;
  brain?: {
    memory: BotMemory; stats: BotStats; balance: BotBalance;
    /** Non sauvegardés : instant de la dernière décision ; duel en cours (monstre engagé à pleine vie). */
    at?: number;
    duel?: { id: string; at: number; taken: number } | null;
    /** Vue des quêtes et ce dont elle dépend : refaite seulement quand l'un d'eux change (tous remplacés, jamais modifiés en place). */
    journal?: { quests: QuestState[]; items: Record<string, number>; level: number; unlocked: string[]; day: number; reputationLevel: number; view: BotQuestView[] };
  };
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
  if (r.level < 1 || r.xp < 0 || r.xp > 1e9 || r.gold < 0) return null;
  if (!r.items || typeof r.items !== 'object' || !Array.isArray(r.quests)) return null;
  // XP au-delà du seuil (barème modifié entre deux versions) : convertie en niveaux. Un niveau
  // au-dessus du plafond y est ramené (XP à 0) : or, objets et quêtes sont gardés.
  const { level, xp } = awardXp(r.level, r.xp, 0);
  const g = (r.gear && typeof r.gear === 'object' ? r.gear : {}) as Partial<Gear>;
  const gear: Gear = {
    weapon: clamp(Math.floor(finite(g.weapon)), 0, GEAR.weapon.length),
    armor: clamp(Math.floor(finite(g.armor)), 0, GEAR.armor.length),
  };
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
  const rawBounty = r.bounty && typeof r.bounty === 'object' ? r.bounty as Partial<BountyState> : null;
  const bDef = rawBounty && typeof rawBounty.id === 'string' ? bountyTemplate(rawBounty.id) : undefined;
  const bounty: BountyState | undefined = rawBounty && bDef
    ? { id: bDef.id, progress: clamp(Math.floor(finite(rawBounty.progress)), 0, bDef.count), acceptedAt: finite(rawBounty.acceptedAt) }
    : undefined;
  return {
    v: 1, name: sanitizeName(r.name), level, xp, hp: clamp(r.hp, 0, maxHpForLevel(level, gear.armor)), gold: Math.floor(r.gold),
    items, quests, explored: typeof r.explored === 'string' ? r.explored : '',
    x: clampWorld(r.x), z: clampWorld(r.z), at: finite(r.at),
    potionReadyAt: Math.max(0, finite(r.potionReadyAt)), gear,
    collectionLog: sanitizeCollectionLog(r.collectionLog) ?? undefined,
    bounty, bountySeq: Math.max(0, Math.floor(finite(r.bountySeq))), bountyReadyAt: Math.max(0, finite(r.bountyReadyAt)),
    garden: sanitizeGarden(r.garden),
    home: sanitizeHome(r.home),
  };
}

// ---------------------------------------------------------------------------
// Moteur
// ---------------------------------------------------------------------------
export class GameEngine {
  private readonly players = new Map<string, Player>();
  /** Réputation d'Edda des humains déconnectés, gardée en mémoire par clé de profil (hors persistance). */
  private readonly reputationByKey = new Map<string, { points: number; day: number }>();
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
  /** Cellules de la grille proches d'un joueur (cf. `wake`), recalculées deux fois par seconde. */
  private readonly awake = new Uint8Array(CELLS * CELLS);
  private wokeAt = -Infinity;
  private lastBotChatAt = 0;
  private readonly bots: Player[] = [];
  private mobs: Mob[];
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
  /** Dernière passe d'aggro (ms) et dernière passe des rencontres itinérantes (ms). */
  private aggroAt = 0;
  private encounterAt = 0;
  /** Jour UTC du dernier pas : à son changement, les contrats du jour sont purgés. */
  private day: number;
  /** Densité : dernière passe (ms), numéro du prochain monstre ajouté, facteur de réapparition par zone. */
  private densityAt = 0;
  private mobSeq: number;
  private respawnScale: Record<string, number> = {};
  /** Télémétrie : sommes des relevés de la passe de densité, par zone. */
  private readonly zoneSamples: BalanceInput['zones'] = {};

  constructor(private readonly host: EngineHost, private readonly opts: EngineOptions, saved?: unknown) {
    this.day = dayIndex(opts.now);
    this.mobs = spawnWorldMobs(opts.rng);
    // shortcut: harde gonflée pour les tests de charge seulement (`opts.mobs`) ; à retirer quand la densité de monstres du jeu atteindra ces effectifs.
    for (let n = 2; this.mobs.length > 0 && this.mobs.length < (opts.mobs ?? 0); n += 1) {
      this.mobs.push(...spawnWorldMobs(opts.rng).map((m) => ({ ...m, id: `${m.id}x${n}` })));
    }
    this.mobSeq = this.mobs.length + 1;
    const save = saved && typeof saved === 'object' && (saved as { v?: unknown }).v === 2 ? (saved as Partial<WorldSave>) : null;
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
      // Compteurs d'équilibrage illisibles : le bot repart de zéro, sa télémétrie reste cohérente.
      const balance = readBotBalance(old?.balance);
      const profile = balance ? readProfile(old?.profile) : null;
      const p = this.makePlayer(id, botName(i), profile, opts.now);
      const memory = profile && old?.memory && typeof old.memory === 'object' ? old.memory : null;
      const stats = profile && old?.stats && typeof old.stats === 'object' ? old.stats : null;
      p.brain = { memory: { ...createBotMemory(), ...memory }, stats: { ...newBotStats(), ...stats }, balance: (profile && balance) || newBotBalance() };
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

  /** Ajoute un bot habitant en cours de route (arrivée échelonnée de la simulation de foule). */
  addBot(now: number): void {
    const p = this.makePlayer(`b${this.bots.length + 1}`, botName(this.bots.length), null, now);
    p.brain = { memory: createBotMemory(), stats: newBotStats(), balance: newBotBalance() };
    this.players.set(p.id, p);
    this.bots.push(p);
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
    let carried = hello.key ? this.reputationByKey.get(hello.key) : undefined;
    if (hello.key) {
      for (const old of this.humans) {
        if (old.key !== hello.key) continue;
        // Une seule session par jeton : la nouvelle reprend l'état VIVANT, plus frais que le stockage.
        saved = this.profileOf(old, now);
        dirty = old.dirty;
        carried = { points: old.reputation, day: old.reputationDay };
        this.remove(old);
        this.host.close?.(old.id, 4001, 'Connecté ailleurs');
        break;
      }
    }
    // Ré-hydratation : l'id vient de l'attachement, le compteur doit rester au-dessus.
    const n = /^p(\d+)$/.exec(id);
    if (n && Number(n[1]) >= this.nextId) this.nextId = Number(n[1]) + 1;

    const p = this.makePlayer(id, sanitizeName(hello.name), saved, now);
    if (carried) {
      const day = dayIndex(now);
      p.reputation = applyReputationDecay(carried.points, day - carried.day);
      p.reputationDay = day;
    }
    p.key = hello.key;
    p.dirty = dirty;
    // Un nouveau venu arrive par la route du sud : il voit le village avant d'y entrer.
    if (p.key && !saved) { p.x = 0; p.z = 20; }
    // Rétroactivité : profil ancien sans journal -> pré-rempli à la volée (déterministe). Pas marqué dirty :
    // il sera sauvegardé au prochain changement ou à la déconnexion.
    // (saved && !saved.collectionLog) => collectionLog calculé dans makePlayer.
    this.players.set(id, p);
    this.humans.add(p);
    this.perf.peakPlayers = Math.max(this.perf.peakPlayers, this.players.size);
    const welcome = {
      t: 'welcome' as const, id, worldRadius: WORLD_RADIUS, speed: SPEED, serverTime: now,
      boss: this.opts.bossEnabled ? this.bossView(now) : null, catalog: catalogFor(p.reputation), me: this.progressOf(p),
      clog: collectionView(p.collectionLog), explored: encodeBits(p.explored),
    };
    if ((hello.v ?? 0) >= 2) {
      // Session v2 : le monde arrive par les snapshots `s` de sa zone d'intérêt.
      p.view = { players: { reps: [], sent: [] }, mobs: { reps: [], sent: [] }, me: '', hits: [], urgent: false, clog: false, phase: this.humans.size % RESELECT_EVERY };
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
    if (p.key) this.reputationByKey.set(p.key, { points: p.reputation, day: p.reputationDay });
    this.remove(p);
    return p.key ? { key: p.key, profile: this.profileOf(p, now) } : null;
  }

  /**
   * Tableau d'honneur des aventuriers connectés (humains et bots), consultatif : tri niveau
   * décroissant, XP décroissante, puis nom ; 20 entrées au plus. Le joueur `recipientId` y figure
   * toujours (marqué `me`), quitte à remplacer la dernière entrée s'il est hors du top 20.
   */
  leaderboardFor(recipientId: string): LeaderboardEntry[] {
    const entryOf = (p: Player): LeaderboardEntry => ({
      name: p.name,
      level: p.level,
      xp: p.xp,
      quests: p.quests.filter((q) => isQuestCompleted(q)).length,
      ...(p.id === recipientId ? { me: true as const } : {}),
    });
    const sorted = [...this.players.values()].sort((a, b) => (
      b.level - a.level || b.xp - a.xp
      || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    ));
    const top = sorted.slice(0, LEADERBOARD_MAX);
    if (!top.some((p) => p.id === recipientId)) {
      const self = sorted.find((p) => p.id === recipientId);
      if (self) {
        if (top.length >= LEADERBOARD_MAX) top[LEADERBOARD_MAX - 1] = self;
        else top.push(self);
      }
    }
    return top.map(entryOf);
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
          if (p.recallUntil > 0 && (p.dx !== 0 || p.dz !== 0)) this.cancelRecall(p, 'déplacement');
          if (p.shortcut && (p.dx !== 0 || p.dz !== 0)) this.cancelShortcut(p, 'déplacement');
          const seq = finite(msg.seq);
          if (seq > p.ackSeq) { p.ackSeq = seq; p.ackMs = 0; }
          break;
        }
        case 'attack': this.attack(p, msg.ability, msg.target, now); break;
        case 'quest': this.quest(p, msg.action, msg.id, now); break;
        case 'bounty': this.bounty(p, msg.action, now); break;
        case 'use': this.use(p, msg.item, now); break;
        case 'shop': this.shop(p, msg, now); break;
        case 'chat': this.chat(p, msg.text, now); break;
        case 'encounter': this.encounterTalk(p, msg.id, now); break;
        case 'ping': this.send(p, { t: 'pong', ts: finite(msg.ts) }); break;
        case 'leaderboard': this.send(p, { t: 'leaderboard', entries: this.leaderboardFor(p.id), online: this.players.size }); break;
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
    // Canalisation de rappel : résolue à l'échéance ; une mort en cours annule.
    this.recallPass(now);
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
      this.runBots(simNow, subSteps === 1 ? (this.opts.botDecideTicks ?? BOT_DECIDE_TICKS) : s % decideEvery === 0 ? 1 : 0);
      // Un bot tué par un mob au milieu d'un pas long ne bouge plus.
      for (const p of movers) if (p.brain && p.deadUntil <= 0) this.move(p, subDt);
      this.dailyPass(simNow);
      this.densityPass(simNow);
      this.aggroPass(simNow);
      this.stepMobs(simNow, subDt);
    }

    for (const p of movers) {
      if (!p.brain) continue;
      const intended = Math.hypot(p.dx, p.dz) > 0.0001;
      // Déplacement réel = au moins 25 % de la distance attendue sur le pas : un glissement
      // epsilon le long d'une frontière ne remet pas le compteur à zéro.
      const moved = Math.hypot(p.x - p.fromX, p.z - p.fromZ) > SPEED * dt * 0.25;
      p.stuckMs = nextStuckMs(p.stuckMs, intended, moved, dt * 1000);
      if (p.stuckMs >= STUCK_DETOUR_MS) p.brain.memory.detour = true;
      if (p.stuckMs < STUCK_TELEPORT_MS) continue;
      this.host.log?.('warn', `[bots] ${p.id} bloqué ${Math.round(p.stuckMs / 1000)} s sans bouger — téléporté au village.`);
      p.x = VILLAGE_CENTER.x;
      p.z = VILLAGE_CENTER.z;
      p.dx = 0;
      p.dz = 0;
      p.stuckMs = 0;
      p.brain.balance.stuck += 1;
      // Purge de la cible mémorisée : sinon le bot repart vers le mob inaccessible d'origine.
      p.brain.memory.targetId = null;
    }

    // Régénération hors combat (on récupère sans potion, en s'arrêtant) : ni dégât ni poursuivant récent.
    for (const p of this.players.values()) {
      if (p.deadUntil > 0 || p.hp >= p.maxHp || now - Math.max(p.lastDamagedAt, p.lastThreatAt) < REGEN_DELAY_MS) continue;
      p.hp = Math.min(p.maxHp, p.hp + REGEN_RATIO * p.maxHp * dt);
    }

    this.encounterPass(now);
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
   * IA des mobs : riposte s'ils sont attaqués (meute, prédateurs : cf. mobs.ts), jamais dans le village.
   * Appelée à chaque sous-pas (`now` et `dt` du sous-pas) : dans un pas long, un mob ne saute
   * ni par-dessus sa cible ni par-dessus son point d'origine, et frappe à sa vraie cadence.
   */
  private stepMobs(now: number, dt: number): void {
    this.mobZones = null; // les mobs bougent : zones à recalculer à la prochaine décision de bot
    this.wake(now);
    const hits: DamageEvent[] = [];
    const crowd: Vec2[] = this.mobs.filter((m) => m.state !== 'dead');
    for (const p of this.players.values()) if (p.deadUntil <= 0) crowd.push(p);
    for (let i = 0; i < this.mobs.length; i += 1) {
      const mob = this.mobs[i];
      if (mob.state === 'idle' && !mob.targetId && this.awake[cellOf(mob.z) * CELLS + cellOf(mob.x)] === 0) continue;
      // stepMob ne lit que la cible du mob : inutile de lui passer tous les joueurs.
      const t = mob.targetId ? this.players.get(mob.targetId) : undefined;
      const r = stepMob(mob, t && t.deadUntil <= 0 ? [{ id: t.id, x: t.x, z: t.z, dead: false }] : [], now, dt, this.opts.rng, undefined, crowd);
      this.mobs[i] = r.mob;
      if (t && r.mob.targetId) t.lastThreatAt = now; // encore poursuivi : pas de régénération
      if (!r.attack) continue;
      const { targetId, damage, radius } = r.attack;
      for (const p of radius ? this.players.values() : [this.players.get(targetId)]) {
        if (!p || (radius && dist(p.x, p.z, r.mob.x, r.mob.z) > radius)) continue;
        const ev = this.damagePlayer(p, damage, mob.id, r.mob.x, r.mob.z, 'mob', now);
        if (ev) hits.push(ev);
      }
    }
    if (hits.length > 0) this.damage(hits);
  }

  /**
   * Un monstre au repos loin de tout joueur dort : personne ne le voit errer, et le monde est trop grand pour
   * les animer tous à chaque pas. Cellules éveillées : à deux cellules (64 u au moins) d'un vivant ; plus loin, une bête n'est qu'une silhouette.
   */
  private wake(now: number): void {
    if (now - this.wokeAt < 500) return;
    this.wokeAt = now;
    this.awake.fill(0);
    for (const p of this.players.values()) {
      if (p.deadUntil > 0) continue;
      const ci = cellOf(p.x), cj = cellOf(p.z);
      for (let j = Math.max(0, cj - 2); j <= Math.min(CELLS - 1, cj + 2); j += 1) this.awake.fill(1, j * CELLS + Math.max(0, ci - 2), j * CELLS + Math.min(CELLS - 1, ci + 2) + 1);
    }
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
    const locked = lockedAtFrom(ZONES, p.unlocked, p.x, p.z);
    const go = (dx: number, dz: number): Vec2 => applyMove(p, dx, dz, dt, SPEED, WORLD_RADIUS, locked);
    const { x, z } = p;
    // Un bot vise droit devant lui : à lui de contourner, quand un humain glisse le long du mur.
    Object.assign(p, p.brain ? skirt(p, p.dx, p.dz, Math.min(1, Math.hypot(p.dx, p.dz)) * SPEED * dt, p.turn, go) : go(p.dx, p.dz));
    if (p.x === x && p.z === z) return;
    p.rot = p.brain ? facingRot(p.x - x, p.z - z) : facingRot(p.dx, p.dz);
    if (p.recallUntil > 0) this.cancelRecall(p, 'déplacement');
    if (p.shortcut) this.cancelShortcut(p, 'déplacement');
    this.discover(p);
  }

  /** Annule la canalisation de rappel en cours (dégât, déplacement, mort, nouvelle utilisation). */
  private cancelRecall(p: Player, reason: string): void {
    if (p.recallUntil <= 0) return;
    p.recallUntil = 0;
    this.toast(p, 'info', `Retour au village annulé : ${reason}.`);
  }

  /** Annule la canalisation de raccourci en cours (dégât, déplacement, mort, nouvelle utilisation). */
  private cancelShortcut(p: Player, reason: string): void {
    if (!p.shortcut) return;
    p.shortcut = undefined;
    this.toast(p, 'info', `Passage annulé : ${reason}.`);
  }

  /** Résout ou annule les canalisations de rappel et de raccourci arrivées à échéance. */
  private recallPass(now: number): void {
    for (const p of this.players.values()) {
      if (p.shortcut) {
        if (p.deadUntil > 0) this.cancelShortcut(p, 'tu es tombé');
        else if (p.x !== p.shortcut.x || p.z !== p.shortcut.z) this.cancelShortcut(p, 'déplacement');
        else if (now >= p.shortcut.until) this.completeShortcut(p, now);
      }
      if (p.recallUntil <= 0) continue;
      if (p.deadUntil > 0) { this.cancelRecall(p, 'tu es tombé'); continue; }
      if (p.x !== p.recallX || p.z !== p.recallZ) { this.cancelRecall(p, 'déplacement'); continue; }
      if (now >= p.recallUntil) this.completeRecall(p, now);
    }
  }

  /** Fin de canalisation d'un raccourci : téléport au point jumeau, vitesse à zéro, poursuites lâchées. */
  private completeShortcut(p: Player, now: number): void {
    const to = p.shortcut!.to;
    p.shortcut = undefined;
    Object.assign(p, freeSpot(to.x, to.z));
    p.dx = 0;
    p.dz = 0;
    p.teleportReadyAt = now + WAYPOINT_COOLDOWN_MS;
    for (let i = 0; i < this.mobs.length; i += 1) {
      if (this.mobs[i].targetId === p.id) this.mobs[i] = { ...this.mobs[i], targetId: null, state: 'return' };
    }
    this.toast(p, 'info', `Passage franchi : ${to.zoneName}.`);
  }

  /** Fin de canalisation : 1 pierre consommée, téléportation autoritaire au village, poursuites lâchées. */
  private completeRecall(p: Player, now: number): void {
    if (countItem(p.items, RECALL_ITEM) < 1) { this.cancelRecall(p, 'plus de pierre de rappel'); return; }
    p.recallUntil = 0;
    p.items = removeItem(p.items, RECALL_ITEM, 1);
    p.x = VILLAGE_CENTER.x;
    p.z = VILLAGE_CENTER.z;
    p.dx = 0;
    p.dz = 0;
    p.teleportReadyAt = now + WAYPOINT_COOLDOWN_MS;
    for (let i = 0; i < this.mobs.length; i += 1) {
      if (this.mobs[i].targetId === p.id) this.mobs[i] = { ...this.mobs[i], targetId: null, state: 'return' };
    }
    this.toast(p, 'info', 'Retour au village : 1 pierre de rappel consommée.');
    this.progress(p);
  }

  /** Exploration : à chaque changement de cellule, lieu-dit atteint, cellule marquée, suite déverrouillée si la chaîne est explorée. */
  private discover(p: Player): void {
    const cell = cellIndexAt(GRID, p.x, p.z);
    if (cell === p.cell) return;
    p.cell = cell;
    const first = discoverAt(GRID, p.explored, p.x, p.z) >= 0;
    const poi = POI_AT.get(cell);
    if (poi) this.visit(p, poi, first);
    if (!first) return;
    p.dirty = true;
    const zn = zoneIdAt(ZONES, p.x, p.z);
    if (zn) this.logEvent(p, { k: 'explore', zone: zn, pct: zoneProgress(GRID, p.explored, zn) * 100 });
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

  /** Lieu-dit atteint : XP à la première visite, objectifs « visit » à chaque visite. */
  private visit(p: Player, poi: Poi, first: boolean): void {
    const seen = recordVisit(p.quests, poi.id);
    if (!first && seen.touched.length === 0) return;
    if (first) {
      const xp = p.level >= MAX_LEVEL ? 0 : Math.round(POI_XP * xpToNext(p.level));
      this.toast(p, 'quest', `Lieu découvert : ${poi.name}${xp > 0 ? ` · +${xp} XP` : ''}.`);
      this.gainXp(p, xp);
    }
    p.quests = seen.quests;
    for (const id of seen.touched) this.toast(p, 'quest', `Quête « ${questById(id)?.title ?? id} » : ${poi.name} atteint.`);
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
    p.recallUntil = 0;
    p.shortcut = undefined;
    p.x = VILLAGE_CENTER.x;
    p.z = VILLAGE_CENTER.z;
  }

  // -------------------------------------------------------------------------
  // Bots : décision pure (bots.ts) puis application des mêmes règles que les humains
  // -------------------------------------------------------------------------
  private runBot(p: Player, now: number): void {
    const brain = p.brain!;
    const { stats, balance } = brain;
    const j = brain.journal;
    const repLevel = reputationLevel(p.reputation);
    if (!j || j.quests !== p.quests || j.items !== p.items || j.level !== p.level || j.unlocked !== p.unlocked || j.day !== p.day || j.reputationLevel !== repLevel) {
      const offers = dailyOffers(p.level, p.day, p.unlocked, p.quests, p.reputation);
      const view = QUESTS.map((def) => {
        const st = p.quests.find((q) => q.id === def.id);
        return {
          id: def.id, giver: def.giver, turnIn: def.turnIn, title: def.title,
          accepted: st !== undefined && !isQuestCompleted(st),
          completed: isQuestCompleted(st),
          ready: st !== undefined && questReady(def, st, p.items),
          available: canAcceptQuest(def, p.quests, p.level, offers).ok,
          progress: st?.progress,
        };
      });
      brain.journal = { quests: p.quests, items: p.items, level: p.level, unlocked: p.unlocked, day: p.day, reputationLevel: repLevel, view };
    }
    // Cibles réellement atteignables uniquement (plaine, zone courante ou déverrouillée, comme
    // isReachableZone) : sans ce filtre, le bot presse indéfiniment la frontière d'une zone
    // verrouillée. Même filtre pour les PNJ : un donneur inaccessible le ferait marcher sans fin.
    const here = zoneIdAt(ZONES, p.x, p.z);
    const reachable = (zone: string | null): boolean => zone === null || zone === here || p.unlocked.includes(zone);
    const mobZones = (this.mobZones ??= this.mobs.map((m) => zoneIdAt(ZONES, m.x, m.z)));
    const boss = this.opts.bossEnabled ? this.bossView(now) : null;
    const { action, memory } = botTick({
      self: { id: p.id, x: p.x, z: p.z, hp: p.hp, maxHp: p.maxHp, level: p.level, dead: p.deadUntil > 0, gear: p.gear, potionReadyAt: p.potionReadyAt },
      mobs: this.mobs.filter((m, i) => m.state !== 'dead' && reachable(mobZones[i])),
      npcs: NPC_SPOTS.filter((n) => reachable(n.zone)),
      quests: brain.journal!.view,
      items: p.items,
      safeRadius: VILLAGE_SAFE_RADIUS,
      boss: boss && reachable(zoneIdAt(ZONES, boss.x, boss.z)) ? boss : null,
      gold: p.gold,
      shops: SHOP_LIST,
      unlocked: p.unlocked,
      explored: p.explored,
    }, brain.memory, now, this.opts.rng);
    brain.memory = memory;
    p.dx = action.move.dx;
    p.dz = action.move.dz;

    // Télémétrie de rythme : temps vivant écoulé depuis la décision précédente (borné : le monde
    // peut avoir été en pause), niveaux atteints depuis.
    const ms = Math.min(2000, now - (brain.at ?? now));
    brain.at = now;
    balance.ms.life += ms;
    balance.ms.total += ms;
    if (action.doing) balance.ms[action.doing] += ms;
    balance.zoneMs[here ?? 'plaine'] = (balance.zoneMs[here ?? 'plaine'] ?? 0) + ms;
    for (let l = balance.levelAt.length; l <= p.level; l += 1) balance.levelAt[l] = balance.ms.life;

    /** Applique une action par les règles des humains et rend l'or qu'elle a coûté (négatif : rapporté). */
    const paid = (act: () => void): number => {
      const gold = p.gold;
      act();
      return gold - p.gold;
    };
    if (action.usePotion) {
      const before = countItem(p.items, action.usePotion);
      this.use(p, action.usePotion, now);
      if (countItem(p.items, action.usePotion) < before) stats.potions += 1;
    }
    for (const sale of action.sell?.items ?? []) {
      balance.goldIn.sale -= paid(() => this.shop(p, { action: 'sell', npc: action.sell!.npc, item: sale.item, count: sale.count }, now));
    }
    for (const slot of action.upgrade ?? []) {
      const tier = p.gear[slot];
      balance.goldOut.gear += paid(() => this.shop(p, { action: 'upgrade', slot }, now));
      if (p.gear[slot] > tier) balance.gearAt[`${slot}${p.gear[slot]}`] = balance.ms.life;
    }
    if (action.buy) {
      const cost = paid(() => this.shop(p, action.buy!, now));
      balance.goldOut.potion += cost;
      if (cost > 0) stats.shopBuys += 1;
    }
    if (action.accept) this.quest(p, 'accept', action.accept, now);
    if (action.turnIn) {
      const done = (): boolean => isQuestCompleted(p.quests.find((q) => q.id === action.turnIn));
      const wasDone = done();
      balance.goldIn.quest -= paid(() => this.quest(p, 'turnin', action.turnIn!, now));
      if (!wasDone && done()) {
        stats.questsDone += 1;
        balance.xp.quest += questById(action.turnIn)?.rewards.xp ?? 0;
      }
    }
    if (action.attack) this.attack(p, action.attack, action.target, now);
    if (action.chat) this.chat(p, action.chat, now);
    stats.lastAction = action.attack ? `attaque ${action.attack}` : action.buy ? `achète ${action.buy.item}` : action.sell ? 'vend son butin'
      : action.upgrade ? 'améliore son équipement' : action.accept ? 'accepte une quête' : action.turnIn ? 'rend une quête'
        : action.doing === 'rest' ? 'se repose' : action.move.dx || action.move.dz ? 'se déplace' : 'observe';
    if (action.rebirth) this.rebirth(p, now);
  }

  /**
   * Contenu épuisé : le bot repart du niveau 1 au village, comme un nouveau personnage. Ses
   * compteurs cumulés restent ; la vie terminée rejoint l'historique (20 dernières).
   */
  private rebirth(p: Player, now: number): void {
    const { memory, balance } = p.brain!;
    balance.lives = [...balance.lives.slice(-19), { ms: balance.ms.life, levelAt: balance.levelAt, gearAt: balance.gearAt }];
    balance.ms.life = 0;
    balance.levelAt = [];
    balance.gearAt = {};
    balance.goldOut.rebirth += p.gold;
    Object.assign(p, this.makePlayer(p.id, p.name, null, now)); // `brain` n'y figure pas : il est gardé
    p.brain!.memory = { ...createBotMemory(), distance: memory.distance };
    p.brain!.stats.lastAction = 'renaît au niveau 1';
  }

  // -------------------------------------------------------------------------
  // Combat autoritaire (humains + bots) : mobs d'abord, boss seulement si activé
  // -------------------------------------------------------------------------
  private attack(p: Player, abilityRaw: unknown, targetRaw: unknown, now: number): void {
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

    // shortcut: pickTarget et splashTargets parcourent tous les monstres à chaque coup, à brancher
    // sur la grille spatiale du lot réseau si la mesure de foule (docs/GAMEPLAY.md) le demande.
    const index = pickTarget(this.mobs, p.x, p.z, ab.range + MOB_HIT_RADIUS, p.id, targetRaw);
    if (index >= 0) {
      const first = this.mobs[index];
      // Télémétrie : un duel commence sur un monstre à pleine vie et ne vaut que tant qu'il ne vise que le bot.
      if (p.brain) {
        if (first.hp === first.maxHp) p.brain.duel = { id: first.id, at: now, taken: p.brain.stats.damageTaken };
        else if (p.brain.duel?.id !== first.id || first.targetId !== p.id) p.brain.duel = null;
      }
      const hit = ability === 'skill'
        ? splashTargets(this.mobs, index, (ab.aoe ?? 0) + MOB_HIT_RADIUS)
        : splashTargets(this.mobs, index, CLEAVE_RADIUS); // balayage : voisins à moitié dégât
      for (const i of hit) this.hitMob(p, i, ability, now, ability === 'skill' || i === index ? 1 : CLEAVE_RATIO);
      return;
    }
    if (this.opts.bossEnabled) this.attackBoss(p, ability);
  }

  private hitMob(p: Player, index: number, ability: AbilityId, now: number, scale = 1): void {
    const mob = this.mobs[index];
    const hit = rollHit(ability, p.level, mob.level, this.opts.rng(), p.gear.weapon);
    const amount = Math.min(Math.max(1, Math.round(hit.amount * scale)), mob.hp);
    if (p.brain) p.brain.stats.damageDealt += amount;
    const { mob: next, killed } = damageMob(mob, amount, p.id, now, this.respawnScale[zoneIdAt(ZONES, mob.homeX, mob.homeZ) ?? ''] ?? 1);
    this.mobs[index] = next;
    this.damage([damageEvent(p.id, next.id, amount, hit.crit, ability, next.x, next.z)]);
    if (killed) this.onMobKilled(next, now);
    // Meute : un monstre tiré du repos appelle ses congénères proches.
    else if (mob.targetId === null) for (const i of packAssist(this.mobs, next)) this.mobs[i] = engageMob(this.mobs[i], p.id);
  }

  /** Attaque à vue des prédateurs au repos, 5 fois par seconde (sous-pas compris en régime « bots seuls »). */
  private aggroPass(now: number): void {
    if (now - this.aggroAt < 200) return;
    this.aggroAt = now;
    // shortcut: double boucle prédateurs au repos × joueurs en mouvement, à brancher sur la grille
    // spatiale du lot réseau si la mesure de foule (docs/GAMEPLAY.md) le demande.
    let prey: Player[] | null = null;
    for (let i = 0; i < this.mobs.length; i += 1) {
      const mob = this.mobs[i];
      if (mob.state !== 'idle' || mobType(mob.type).aggroRange <= 0) continue;
      prey ??= [...this.players.values()].filter((p) => p.deadUntil <= 0 && (p.dx !== 0 || p.dz !== 0));
      const id = aggroTarget(mob, prey);
      if (id) this.mobs[i] = engageMob(mob, id);
    }
  }

  /** La harde de chaque zone suit le nombre de joueurs présents (règle : `rebalanceMobs`), toutes les 10 s. */
  private densityPass(now: number): void {
    if (now - this.densityAt < 10_000) return;
    this.densityAt = now;
    const alive = [...this.players.values()].filter((p) => p.deadUntil <= 0);
    const next = rebalanceMobs(this.mobs, alive, this.mobSeq, this.opts.rng);
    this.mobs = next.mobs;
    this.mobSeq = next.nextId;
    this.respawnScale = next.respawn;
    this.mobZones = null;
    for (const [zone, seen] of Object.entries(next.census)) {
      const sum = (this.zoneSamples[zone] ??= { hunters: 0, slots: 0, alive: 0, samples: 0 });
      sum.hunters += seen.hunters;
      sum.slots += seen.slots;
      sum.alive += seen.alive;
      sum.samples += 1;
    }
  }

  /** Minuit UTC : contrats de la veille retirés (pli non remis compris), nouvelle offre envoyée. */
  private dailyPass(now: number): void {
    const day = dayIndex(now);
    if (day === this.day) return;
    this.day = day;
    for (const p of this.players.values()) {
      const days = Math.max(0, day - p.reputationDay);
      if (days > 0) {
        p.reputation = applyReputationDecay(p.reputation, days);
        p.reputationDay = day;
      }
      const kept = purgeDailies(p.quests, p.items, day);
      p.day = day;
      p.quests = kept.quests;
      p.items = kept.items;
      this.progress(p);
    }
  }

  /** Récompenses d'un monstre vaincu, partagées entre les contributeurs encore présents (règle : `killShares`). */
  private onMobKilled(mob: Mob, now: number): void {
    const def = mobType(mob.type);
    const loot = rollMobLoot(mob.type, this.opts.rng);
    const gold = mobGold(mob.type, this.opts.rng);
    const present = Object.fromEntries(Object.entries(mob.contributors).filter(([id]) => this.players.has(id)));
    const shares = killShares(present, gold, this.opts.rng);
    for (const share of shares) {
      const p = this.players.get(share.id)!;
      const xp = Math.round(def.xp * xpFactor(p.level, mob.level) * share.xp);
      this.gainXp(p, xp);
      const kill = recordKill(p.quests, mob.type, p.reputation);
      p.quests = kill.quests;
      p.gold += share.gold;
      let text = `${def.name} vaincu · +${xp} XP`;
      if (share.gold > 0) text += ` · +${share.gold} or`;
      if (share.loot) {
        for (const l of loot) p.items = addItem(p.items, l.item, l.count);
        for (const l of loot) text += ` · ${ITEMS[l.item]?.name ?? l.item} ×${l.count}`;
      }
      this.logEvent(p, { k: 'kill', mob: mob.type, loots: share.loot ? loot.map((l) => l.item) : [] });
      if (p.brain) this.botKill(p, mob, xp, share.gold, share.loot ? loot : [], shares.length === 1, now);
      this.toast(p, 'loot', text);
      this.setReputation(p, kill.reputation);
      for (const questId of kill.touched) {
        const q = questById(questId);
        if (q) this.toast(p, 'quest', `Quête « ${q.title} » : progression enregistrée.`);
      }
      if (p.bounty) {
        const next = recordBountyKill(p.bounty, mob.type);
        if (next !== p.bounty) {
          p.bounty = next;
          const b = bountyTemplate(next.id)!;
          this.toast(p, 'quest', next.progress >= b.count ? `Prime prête : ${b.label}. Retourne voir Rowan.` : `Prime : ${b.label} (${next.progress}/${b.count}).`);
        }
      }
      this.progress(p);
    }
  }

  /** Télémétrie d'un monstre vaincu par un bot (`solo` : il est le seul récompensé). */
  private botKill(p: Player, mob: Mob, xp: number, gold: number, loot: ReadonlyArray<{ item: string; count: number }>, solo: boolean, now: number): void {
    const brain = p.brain!;
    const { stats, balance } = brain;
    stats.kills += 1;
    balance.killsBy[mob.type] = (balance.killsBy[mob.type] ?? 0) + 1;
    balance.xp.mob += xp;
    balance.goldIn.mob += gold;
    for (const l of loot) {
      if (POTIONS[l.item]) balance.potionsLooted += l.count;
      balance.maxStack = Math.max(balance.maxStack, countItem(p.items, l.item));
    }
    if (brain.duel?.id !== mob.id) return;
    if (solo) {
      const d = (balance.duels[mob.type] ??= { n: 0, ms: 0, lost: 0 });
      d.n += 1;
      d.ms += now - brain.duel.at;
      d.lost += (stats.damageTaken - brain.duel.taken) / p.maxHp;
    }
    brain.duel = null;
  }

  /** Télémétrie d'une mort de bot : zone, type du meurtrier, frais payés. */
  private botDied(p: Player, attackerId: string, fee: number): void {
    const brain = p.brain!;
    const zone = zoneIdAt(ZONES, p.x, p.z) ?? 'plaine';
    const by = this.mobs.find((m) => m.id === attackerId)?.type ?? attackerId;
    brain.stats.deaths += 1;
    brain.balance.deathsZone[zone] = (brain.balance.deathsZone[zone] ?? 0) + 1;
    brain.balance.deathsBy[by] = (brain.balance.deathsBy[by] ?? 0) + 1;
    brain.balance.goldOut.death += fee;
    brain.at = undefined; // le temps mort ne compte pas
    brain.duel = null;
  }

  /** Coup reçu par un joueur : i-frames respectées, mort autoritaire, événement à diffuser. */
  private damagePlayer(target: Player, amount: number, attackerId: string, x: number, z: number, ability: DamageEvent['ability'], now: number): DamageEvent | null {
    if (target.deadUntil > 0 || target.iframesUntil > now) return null;
    if (target.recallUntil > 0) this.cancelRecall(target, 'dégât reçu');
    if (target.shortcut) this.cancelShortcut(target, 'dégât reçu');
    const real = Math.min(target.hp, amount);
    target.hp = Math.max(0, target.hp - amount);
    target.lastDamagedAt = now;
    if (target.brain) {
      target.brain.stats.damageTaken += real;
      // Un autre monstre que celui du duel a blessé le bot : ce n'est plus un duel.
      if (target.brain.duel && target.brain.duel.id !== attackerId) target.brain.duel = null;
    }
    if (target.hp === 0) {
      target.deadUntil = now + RESPAWN_MS;
      const fee = deathFee(target.gold, target.level);
      if (target.brain) this.botDied(target, attackerId, fee);
      if (fee > 0) {
        target.gold -= fee;
        this.toast(target, 'danger', `Tu es tombé. Frais de réapparition : ${fee} or.`);
        this.progress(target);
      }
    }
    return damageEvent(attackerId, target.id, real, false, ability, x, z);
  }

  /** Met à jour la réputation d'Edda et signale chaque palier franchi (notification, sans protocole). */
  private setReputation(p: Player, next: number): void {
    const before = reputationLevel(p.reputation);
    p.reputation = Number.isFinite(next) ? Math.max(0, Math.floor(next)) : p.reputation;
    const after = reputationLevel(p.reputation);
    if (after <= before) return;
    const tiers = REPUTATION_THRESHOLDS.filter((t) => t.level > before && t.level <= after);
    for (const t of tiers) this.toast(p, 'info', `Réputation d’Edda — palier ${t.level} : ${t.unlock}.`);
  }

  private gainXp(p: Player, gain: number): void {
    const before = p.level;
    const next = awardXp(p.level, p.xp, gain);
    p.level = next.level;
    p.xp = next.xp;
    p.dirty = true;
    if (next.level > before) {
      p.maxHp = maxHpForLevel(p.level, p.gear.armor);
      // Un contributeur mort est récompensé lui aussi : il reste à 0 PV et se relèvera au village.
      if (p.deadUntil <= 0) p.hp = p.maxHp;
      this.toast(p, 'level', `Niveau ${p.level} atteint ! PV maximum ${p.maxHp}. ${LEVEL_NEWS[p.level] ?? ''}`.trimEnd());
    }
  }

  // -------------------------------------------------------------------------
  // Quêtes, boutique, objets, chat (autorité serveur, humains + bots)
  // -------------------------------------------------------------------------
  private nearNpc(p: Player, npcId: string): boolean {
    const npc = NPCS.find((n) => n.id === npcId);
    return npc !== undefined && dist(p.x, p.z, npc.x, npc.z) <= NPC_TALK_RANGE;
  }

  /**
   * Le PNJ nommé par le client n'est jamais cru : la proximité se vérifie sur le donneur
   * (accept) ou le receveur (turnin) inscrit dans la quête.
   */
  private quest(p: Player, action: string, id: string, now: number): void {
    const def = questById(id);
    if (!def) { this.toast(p, 'danger', 'Quête inconnue.'); return; }
    const state = p.quests.find((q) => q.id === def.id);

    if (action === 'accept') {
      if (!this.nearNpc(p, def.giver)) { this.toast(p, 'danger', 'Approche-toi du donneur de quête.'); return; }
      const check = canAcceptQuest(def, p.quests, p.level, dailyOffers(p.level, dayIndex(now), p.unlocked, p.quests, p.reputation));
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
      if (!this.nearNpc(p, def.turnIn)) { this.toast(p, 'danger', 'Va voir la personne indiquée pour rendre la quête.'); return; }
      if (!questReady(def, state, p.items)) { this.toast(p, 'danger', 'Objectifs de la quête non terminés.'); return; }
      const turned = turnInQuest(p.quests, def, p.items, now, p.reputation);
      const rewards = applyQuestRewards(def, p.level, p.xp, p.gold, turned.items, p.reputation);
      const gainedGold = rewards.gold - p.gold;
      p.quests = turned.quests;
      p.gold = rewards.gold;
      p.items = rewards.items;
      for (const it of def.rewards.items ?? []) this.logEvent(p, { k: 'item', id: it.id });
      this.toast(p, 'quest', `Quête terminée : « ${def.title} » · +${def.rewards.xp} XP · +${gainedGold} or.`);
      this.setReputation(p, turned.reputation);
      this.gainXp(p, def.rewards.xp);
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

  /** Prime de chasse de Rowan : accepter (une seule active) et rendre (récompense unique) près de lui, abandonner n'importe où, comme une quête. */
  private bounty(p: Player, action: string, now: number): void {
    if (action !== 'accept' && action !== 'turnin' && action !== 'abandon') return;
    if (action !== 'abandon' && !this.nearNpc(p, BOUNTY_NPC)) { this.toast(p, 'danger', 'Approche-toi de Rowan le chasseur.'); return; }
    if (action === 'accept') {
      if (p.bounty) { this.toast(p, 'danger', 'Tu as déjà une prime en cours.'); return; }
      if (now < p.bountyReadyAt) { this.toast(p, 'danger', `Nouvelle prime disponible dans ${Math.ceil((p.bountyReadyAt - now) / 1000)} s.`); return; }
      const def = bountyOffer(p.level, p.unlocked, p.bountySeq);
      if (!def) { this.toast(p, 'danger', 'Aucune prime disponible à ton niveau.'); return; }
      p.bountySeq += 1;
      p.bounty = { id: def.id, progress: 0, acceptedAt: now };
      this.toast(p, 'quest', `Prime acceptée : ${def.label} (0/${def.count}).`);
      this.progress(p);
      return;
    }
    if (!p.bounty) { this.toast(p, 'danger', 'Aucune prime active.'); return; }
    const def = bountyTemplate(p.bounty.id);
    if (!def) { p.bounty = null; this.toast(p, 'danger', 'Prime inconnue.'); this.progress(p); return; }
    if (action === 'abandon') {
      p.bounty = null;
      p.bountyReadyAt = now + BOUNTY_ABANDON_COOLDOWN_MS;
      this.toast(p, 'info', `Prime abandonnée. Nouvelle prime dans ${Math.ceil(BOUNTY_ABANDON_COOLDOWN_MS / 1000)} s.`);
      this.progress(p);
      return;
    }
    if (p.bounty.progress < def.count) { this.toast(p, 'danger', 'Prime non terminée.'); return; }
    p.bounty = null;
    p.gold += def.gold;
    this.gainXp(p, def.xp);
    this.toast(p, 'quest', `Prime rendue : ${def.label} · +${def.xp} XP · +${def.gold} or.`);
    this.progress(p);
  }

  /** `item` absent (client d'avant les deux tailles de potion) : potion de soin. */
  private use(p: Player, item: unknown, now: number): void {
    if (p.shortcut) {
      this.cancelShortcut(p, 'nouvelle utilisation');
      if (typeof item === 'string' && item.startsWith(SHORTCUT_PREFIX)) return;
    }
    if (typeof item === 'string' && item.startsWith(SHORTCUT_PREFIX)) { this.useShortcut(p, item.slice(SHORTCUT_PREFIX.length), now); return; }
    if (typeof item === 'string' && item.startsWith(HOME_PREFIX)) { this.useHome(p, item.slice(HOME_PREFIX.length)); return; }
    if (typeof item === 'string' && item.startsWith(WAYPOINT_PREFIX)) { this.useWaypoint(p, item.slice(WAYPOINT_PREFIX.length), now); return; }
    if (item === RECALL_ITEM) { this.useRecall(p, now); return; }
    if (p.deadUntil > 0) return;
    const res = usePotion(p.hp, p.maxHp, p.items, item === undefined ? 'potion-soin' : item, p.potionReadyAt - now);
    if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Impossible.'); return; }
    p.hp = res.hp;
    p.items = res.items;
    p.potionReadyAt = now + POTION_COOLDOWN_MS;
    this.toast(p, 'info', `Potion bue : +${res.healed} PV.`);
    this.progress(p);
  }

  /** Foyer : `foyer:<action>:<id>` ; construction atomique (tout ou rien) sans nouveau message. */
  private useHome(p: Player, raw: string): void {
    if (p.deadUntil > 0) { this.toast(p, 'danger', 'Impossible en étant mort.'); return; }
    const sep = raw.indexOf(':');
    const action = sep < 0 ? raw : raw.slice(0, sep);
    const id = sep < 0 ? '' : raw.slice(sep + 1);
    if (action !== HOME_BUILD_ACTION || !id) { this.toast(p, 'danger', 'Action de foyer inconnue.'); return; }
    const res = applyBuildHome(id, {
      level: p.level, gold: p.gold, items: p.items, home: p.home, collection: collectionView(p.collectionLog).discovered,
    });
    if (!res.ok) { this.toast(p, 'danger', res.reason); return; }
    p.home = res.home;
    p.gold = res.gold;
    p.items = res.items;
    this.toast(p, 'loot', `Foyer aménagé : ${res.def.name}.`);
    this.progress(p);
  }

  /** Démarre (ou annule, si elle est déjà en cours) la canalisation de retour au village. */
  private useRecall(p: Player, now: number): void {
    if (p.recallUntil > 0) { this.cancelRecall(p, 'nouvelle utilisation'); return; }
    if (now < p.teleportReadyAt) { this.toast(p, 'danger', `Téléportation recharge dans ${Math.ceil((p.teleportReadyAt - now) / 1000)} s.`); return; }
    const refusal = recallRefusal({
      hasItem: countItem(p.items, RECALL_ITEM) > 0, dead: p.deadUntil > 0,
      x: p.x, z: p.z, now, lastCombatAt: Math.max(p.lastDamagedAt, p.lastThreatAt),
    });
    if (refusal) { this.toast(p, 'danger', refusal); return; }
    p.recallUntil = now + RECALL_CHANNEL_MS;
    p.recallX = p.x;
    p.recallZ = p.z;
    this.toast(p, 'info', `Retour au village dans ${RECALL_CHANNEL_MS / 1000} s… Ne bouge pas et ne te fais pas frapper.`);
  }

  /** Démarre la canalisation d'un raccourci de terrain (`use{item: 'shortcut:<id>'}`), refus autoritaire. */
  private useShortcut(p: Player, id: string, now: number): void {
    const shortcut = shortcutById(id);
    const end = shortcut ? shortcutEndNear(shortcut, p.x, p.z) : null;
    const refusal = shortcutRefusal({
      shortcut, end, dead: p.deadUntil > 0, now, readyAt: p.teleportReadyAt,
      lastCombatAt: Math.max(p.lastDamagedAt, p.lastThreatAt), unlocked: p.unlocked,
    });
    if (refusal) { this.toast(p, 'danger', refusal); return; }
    if (p.recallUntil > 0) this.cancelRecall(p, 'nouvelle utilisation');
    p.shortcut = { until: now + SHORTCUT_CHANNEL_MS, x: p.x, z: p.z, to: shortcutOther(shortcut!, end!) };
    this.toast(p, 'info', `Franchissement du passage dans ${String(SHORTCUT_CHANNEL_MS / 1000).replace('.', ',')} s… Ne bouge pas et ne te fais pas frapper.`);
  }

  /** Téléport waypoint : au centre d'une zone explorée à 50 % (`use{item: 'waypoint:<zoneId>'}`, sans changement de protocole). */
  private useWaypoint(p: Player, zoneId: string, now: number): void {
    const zone = ZONES.find((z) => z.id === zoneId) ?? null;
    const refusal = waypointRefusal({
      zone, dead: p.deadUntil > 0, now, readyAt: p.teleportReadyAt,
      progress: zone ? zoneProgress(GRID, p.explored, zone.id) : 0,
    });
    if (refusal) { this.toast(p, 'danger', refusal); return; }
    if (p.recallUntil > 0) this.cancelRecall(p, 'téléport waypoint');
    const c = zoneCenter(zone!);
    Object.assign(p, freeSpot(c.x, c.z));
    p.dx = 0;
    p.dz = 0;
    p.teleportReadyAt = now + WAYPOINT_COOLDOWN_MS;
    for (let i = 0; i < this.mobs.length; i += 1) {
      if (this.mobs[i].targetId === p.id) this.mobs[i] = { ...this.mobs[i], targetId: null, state: 'return' };
    }
    this.toast(p, 'info', `Waypoint : ${zone!.name}.`);
    this.discover(p);
    this.progress(p);
  }

  /**
   * Achat, revente, amélioration. Tout vient du client : le PNJ doit tenir boutique ET être à
   * portée (l'amélioration se fait chez la forgeronne, quel que soit le `npc` envoyé) ; or et
   * objets ne changent que par les règles pures de gameplay.ts.
   */
  private shop(p: Player, m: { action?: unknown; item?: unknown; npc?: unknown; count?: unknown; slot?: unknown; seed?: unknown }, now: number): void {
    if (p.deadUntil > 0) return;
    const action = m.action ?? 'buy'; // client d'avant la revente : pas d'`action`
    if (action === 'plant' || action === 'harvest' || action === 'unlock-seed' || action === 'seed' || (action === 'buy' && m.npc === GARDEN_NPC)) {
      if (!this.nearNpc(p, GARDEN_NPC)) { this.toast(p, 'danger', 'Approche-toi de Sylvie la jardinière.'); return; }
      const id = m.seed ?? m.item;
      if (action === 'seed' || action === 'buy') {
        const res = buyGardenSeed(p.garden, id, p.gold);
        if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Achat impossible.'); return; }
        const seed = gardenSeedById(id)!;
        p.gold = res.gold; p.items = addItem(p.items, seed.seed, 1);
        this.logEvent(p, { k: 'item', id: seed.seed });
        this.toast(p, 'loot', `Achat : ${ITEMS[seed.seed].name}.`);
      } else if (action === 'plant') {
        const res = plantSeed(p.garden, p.items, id, now);
        if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Impossible.'); return; }
        p.garden = res.garden; p.items = res.items;
        this.toast(p, 'info', 'Graine plantée : reviens demain la cueillir.');
      } else if (action === 'harvest') {
        const res = harvestGarden(p.garden, p.items, now);
        if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Impossible.'); return; }
        p.garden = res.garden; p.items = res.items;
        if (res.flower) this.logEvent(p, { k: 'item', id: res.flower });
        this.toast(p, 'loot', `Récolte : ${ITEMS[res.flower ?? '']?.name ?? 'fleur'} (herbier ${p.garden.herbarium.length}/${GARDEN_SEEDS.length}).`);
      } else {
        const res = unlockSeed(p.garden, p.items, id);
        if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Impossible.'); return; }
        p.garden = res.garden; p.items = res.items;
        const seed = gardenSeedById(id);
        this.toast(p, 'info', `Variété débloquée : ${seed ? ITEMS[seed.seed].name : 'graine'}.`);
      }
      this.progress(p);
      return;
    }
    if (action === 'upgrade') {
      if (!this.nearNpc(p, GEAR_NPC)) { this.toast(p, 'danger', 'Approche-toi de la forgeronne.'); return; }
      const res = upgradeGear(m.slot, p.gear, p.level, p.gold, p.items);
      if (!res.ok) { this.toast(p, 'danger', res.reason); return; }
      p.gear = res.gear;
      p.gold = res.gold;
      p.items = res.items;
      this.logEvent(p, { k: 'item', id: `${m.slot === 'armor' ? 'armure' : 'arme'}-${res.gear[m.slot as 'weapon' | 'armor']}` });
      const maxHp = maxHpForLevel(p.level, p.gear.armor);
      p.hp += maxHp - p.maxHp; // l'armure ajoute ses PV tout de suite
      p.maxHp = maxHp;
      this.toast(p, 'loot', `Équipement amélioré : ${res.tier.name}.`);
      this.progress(p);
      return;
    }
    const npc = typeof m.npc === 'string' && shopFor(m.npc).length > 0 ? m.npc : null;
    if (!npc || !this.nearNpc(p, npc)) { this.toast(p, 'danger', 'Approche-toi de la marchande.'); return; }
    const item = typeof m.item === 'string' ? m.item : '';
    if (action === 'sell') {
      const res = sellItem(npc, item, m.count, p.gold, p.items);
      if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Vente impossible.'); return; }
      this.toast(p, 'loot', `Vendu : ${ITEMS[item].name} ×${res.sold} · +${res.gold - p.gold} or.`);
      p.gold = res.gold;
      p.items = res.items;
      this.progress(p);
      return;
    }
    if (action !== 'buy') return; // action inconnue : ignorée
    const res = buyItem(npc, item, p.gold, p.items, p.reputation);
    if (!res.ok) { this.toast(p, 'danger', res.reason ?? 'Achat impossible.'); return; }
    p.gold = res.gold;
    p.items = res.items;
    this.logEvent(p, { k: 'item', id: item });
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
    const hit = rollHit(ability, p.level, b.level, this.opts.rng(), p.gear.weapon);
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
      balance: buildBalance([this.balance()]),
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

  /** Compteurs bruts d'équilibrage du monde (la simulation agrège ceux de plusieurs mondes : `buildBalance`). */
  balance(): BalanceInput {
    return {
      bots: this.bots.map(({ brain }) => ({
        kills: brain!.stats.kills, deaths: brain!.stats.deaths, potions: brain!.stats.potions, shopBuys: brain!.stats.shopBuys, balance: brain!.balance,
      })),
      zones: this.zoneSamples,
    };
  }

  // -------------------------------------------------------------------------
  // Persistance (le stockage appartient à l'adaptateur)
  // -------------------------------------------------------------------------
  /** Bots et compteurs, pour reprendre après un redémarrage. */
  save(now: number): WorldSave {
    return {
      v: 2, startedAt: this.startedAt, nextId: this.nextId, tick: this.tick,
      bots: this.bots.map((p) => ({
        id: p.id, profile: this.profileOf(p, now), memory: p.brain!.memory, stats: { ...p.brain!.stats },
        // Copie : les compteurs sont modifiés en place à chaque pas.
        balance: JSON.parse(JSON.stringify(p.brain!.balance)) as BotBalance,
      })),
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
      potionReadyAt: p.potionReadyAt, gear: p.gear, collectionLog: p.collectionLog,
      bounty: p.bounty ?? undefined, bountySeq: p.bountySeq || undefined, bountyReadyAt: p.bountyReadyAt || undefined,
      garden: hasGarden(p.garden) ? p.garden : undefined,
      ...(p.home.rooms.length > 0 || p.home.furniture.length > 0 ? { home: homeView(p.home) } : {}),
    };
  }

  /**
   * Rencontres itinérantes : un PNJ temporaire par joueur humain, hors village et hors combat.
   * Ignoré, il expire ; servi ou interrompu par un combat, il disparaît puis attend le cooldown.
   */
  private encounterPass(now: number): void {
    if (now - this.encounterAt < 250) return;
    this.encounterAt = now;
    const targeted = new Set<string>();
    for (const m of this.mobs) if (m.targetId) targeted.add(m.targetId);
    for (const p of this.humans) {
      const active = p.encounter;
      const combat = targeted.has(p.id) || now - Math.max(p.lastDamagedAt, p.lastThreatAt) < ENCOUNTER_CALM_MS;
      if (active) {
        if (p.deadUntil > 0 || combat || now >= active.expiresAt) {
          p.encounter = undefined;
          p.encounterReadyAt = now + ENCOUNTER_COOLDOWN_MS;
          p.encounterSince = 0;
          if (p.deadUntil <= 0 && !combat) this.toast(p, 'info', 'Le colporteur égaré repart sans demander son reste.');
          this.progress(p);
        }
        continue;
      }
      const safe = Math.hypot(p.x - VILLAGE_CENTER.x, p.z - VILLAGE_CENTER.z) <= VILLAGE_SAFE_RADIUS;
      // Zone sauvage nommée uniquement : jamais dans le village ni dans la plaine inhabitée.
      if (p.deadUntil > 0 || safe || zoneIdAt(ZONES, p.x, p.z) === null) { p.encounterSince = 0; continue; }
      if (p.encounterSince === 0) { p.encounterSince = now; continue; }
      if (combat || now - p.encounterSince < ENCOUNTER_SPAWN_MS || now < p.encounterReadyAt) continue;
      const angle = this.opts.rng() * Math.PI * 2;
      // Posé comme un marcheur (`applyMove`) : ni dans un obstacle, ni dans la mer, ni derrière une frontière fermée.
      const at = (dx: number, dz: number): { x: number; z: number } => applyMove(p, dx, dz, ENCOUNTER_SPAWN_DISTANCE / SPEED, SPEED, WORLD_RADIUS, lockedAtFrom(ZONES, p.unlocked, p.x, p.z));
      let spot = at(Math.cos(angle), Math.sin(angle));
      if (Math.hypot(spot.x - VILLAGE_CENTER.x, spot.z - VILLAGE_CENTER.z) <= VILLAGE_SAFE_RADIUS) spot = at(p.x - VILLAGE_CENTER.x, p.z - VILLAGE_CENTER.z);
      p.encounter = { id: ENCOUNTER_NPC.id, ...spot, expiresAt: now + ENCOUNTER_TTL_MS };
      p.encounterSince = 0;
      this.toast(p, 'info', 'Un colporteur égaré s’approche : parle-lui avant qu’il ne reparte.');
      this.progress(p);
    }
  }

  /** Interaction unique avec le colporteur actif : vérifie l'identifiant, la portée, applique une seule fois. */
  private encounterTalk(p: Player, id: unknown, now: number): void {
    const e = p.encounter;
    if (!e || typeof id !== 'string' || id !== e.id || now >= e.expiresAt) return;
    if (p.deadUntil > 0 || dist(p.x, p.z, e.x, e.z) > NPC_TALK_RANGE) {
      this.toast(p, 'danger', 'Approche-toi du colporteur.');
      return;
    }
    const offer = encounterOffer(zoneIdAt(ZONES, p.x, p.z), p.items);
    if (offer.item) p.items = addItem(p.items, offer.item, 1);
    p.encounter = undefined;
    p.encounterReadyAt = now + ENCOUNTER_COOLDOWN_MS;
    p.encounterSince = 0;
    this.toast(p, 'info', `Colporteur égaré : ${offer.text}`);
    this.progress(p);
  }

  private makePlayer(id: string, name: string, profile: PlayerProfile | null, now: number): Player {
    const level = profile?.level ?? 1;
    const gear = profile?.gear ?? { weapon: 0, armor: 0 };
    const maxHp = maxHpForLevel(level, gear.armor);
    const hp = profile?.hp ?? maxHp;
    const day = dayIndex(now);
    const { quests, items } = purgeDailies(profile?.quests ?? [], profile?.items ?? {}, day);
    const explored = decodeBits(profile?.explored, GRID_BYTES);
    const { x, z } = freeSpot(profile?.x ?? VILLAGE_CENTER.x, profile?.z ?? VILLAGE_CENTER.z);
    const collectionLog = profile?.collectionLog ?? retroCollectionLog(items, quests, Object.fromEntries(ZONES.map((zz) => [zz.id, Math.round(zoneProgress(GRID, explored, zz.id) * 100)])), gear);
    return {
      id, name, x, z, rot: 0, ackSeq: 0, dx: 0, dz: 0, movedAt: now, ackMs: 0,
      hp, maxHp, level, xp: profile?.xp ?? 0, iframesUntil: 0,
      readyAt: { basic: 0, skill: 0, dodge: 0 },
      // Sauvegardé mort : le délai de réapparition repart (pas de résurrection par reconnexion).
      deadUntil: hp <= 0 ? now + RESPAWN_MS : 0,
      lastDamagedAt: 0, lastThreatAt: 0,
      // Borné : une valeur corrompue ne prive pas de potions pour toujours.
      potionReadyAt: Math.min(profile?.potionReadyAt ?? 0, now + POTION_COOLDOWN_MS),
      recallUntil: 0, recallX: 0, recallZ: 0, teleportReadyAt: 0,
      encounterReadyAt: 0, encounterSince: 0,
      gold: profile?.gold ?? 0, items, quests, gear, day, reputation: 0, reputationDay: day,
      bounty: profile?.bounty ?? null, bountySeq: profile?.bountySeq ?? 0, bountyReadyAt: Math.min(profile?.bountyReadyAt ?? 0, now + BOUNTY_ABANDON_COOLDOWN_MS),
      explored, unlocked: unlockedZones(GRID, explored), cell: -1, lastChatAt: 0, lastWarnAt: 0, collectionLog,
      garden: sanitizeGarden(profile?.garden),
      home: sanitizeHome(profile?.home),
      dirty: false, fromX: x, fromZ: z, stuckMs: 0, turn: 0,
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
  private logEvent(p: Player, ev: CollectionEvent): void {
    if (p.brain) return;
    const res = updateCollectionLog(p.collectionLog, ev, ev.k === 'kill' || ev.k === 'explore');
    if (res.log === p.collectionLog && !res.fresh) return;
    p.collectionLog = res.log; p.dirty = true;
    for (const r of res.rewards) { p.gold += r.gold; if (r.item) p.items = addItem(p.items, r.item, 1); this.toast(p, 'quest', `Collection ${ZONES.find((z) => z.id === r.zone)?.name ?? r.zone} ${r.tier} % : +${r.gold} or${r.item ? `, ${ITEMS[r.item]?.name ?? r.item}` : ''}${r.title ? `, titre « ${r.title} »` : ''}.`); }
    if (res.medallion) this.toast(p, 'quest', 'Médaillon du naturaliste obtenu : toutes les zones sont complètes à 100 %.');
    if (res.rewards.length > 0 || res.medallion) this.progress(p);
    if (p.view) p.view.clog = true;
  }
  private publish(now: number): void {
    for (const p of this.humans) {
      if (p.dx === 0 && p.dz === 0) continue;
      for (const n of NPCS) if (!p.collectionLog.npcs[n.id] && dist(p.x, p.z, n.x, n.z) <= NPC_TALK_RANGE) this.logEvent(p, { k: 'npc', id: n.id });
      for (const m of this.mobs) if (m.state !== 'dead' && !p.collectionLog.bestiary[m.type]?.seen && (m.x - p.x) ** 2 + (m.z - p.z) ** 2 < 45 * 45) this.logEvent(p, { k: 'seen', mob: m.type });
    }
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
      if (full && view.clog) { body += `,"cl":${JSON.stringify(collectionView(p.collectionLog))}`; view.clog = false; }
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
    const toNext = p.level >= MAX_LEVEL ? 0 : xpToNext(p.level); // 0 = niveau maximal, comme `pub`
    const tail = `${hp},${p.maxHp},${p.level},${p.xp},${toNext},${Math.max(0, Math.round(p.iframesUntil - now))},${Math.max(0, Math.round(p.deadUntil - now))}`;
    // `ackMs` change à chaque tick : il ne suffit pas à justifier un envoi. Une direction tenue, si : arrêté net par un mur
    // que son écran n'a pas vu (ancien client, foulée d'une autre longueur), le joueur doit l'apprendre.
    if (head + tail !== view.me || p.dx || p.dz) {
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
   * mises à jour (version différente de celle envoyée), puis entrées par la grille, sans dépasser `cap`,
   * les plus proches du JOUEUR d'abord (pas du centre du disque : en foule, ses voisins passent avant).
   * Remplit `this.out` (JSON prêts à joindre).
   */
  private track(known: Tracked, cells: Rep[][], cx: number, cz: number, cap: number, reselect: boolean, self?: Rep): void {
    const { fast, slow, gone, cand } = this.out;
    fast.length = 0; slow.length = 0; gone.length = 0; cand.length = 0;
    const { reps, sent } = known;
    for (let i = reps.length - 1; i >= 0; i -= 1) {
      const r = reps[i];
      const dx = r.x - cx;
      const dz = r.z - cz;
      r.d2 = dx * dx + (dz - AOI_AHEAD) ** 2;
      if (r.gone || dx * dx + dz * dz > AOI_LEAVE2) {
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
          if (dx * dx + dz * dz > AOI_ENTER2 || r === self || r.tracked) continue;
          r.d2 = dx * dx + (dz - AOI_AHEAD) ** 2;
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
    return {
      gold: p.gold, items: { ...p.items }, quests: p.quests.map((q) => ({ id: q.id, progress: [...q.progress], acceptedAt: q.acceptedAt, completedAt: q.completedAt })), unlocked: p.unlocked,
      potionReadyAt: p.potionReadyAt || undefined, gear: p.gear,
      dailies: dailyOffers(p.level, p.day, p.unlocked, p.quests, p.reputation).map((q) => q.id), dailyResetAt: (p.day + 1) * DAY_MS,
      encounter: p.encounter ? { ...ENCOUNTER_NPC, x: round2(p.encounter.x), z: round2(p.encounter.z) } : undefined,
      bounty: this.bountyView(p),
      garden: hasGarden(p.garden) ? p.garden : undefined,
      home: homeView(p.home),
    };
  }

  /** Prime active ou proposée par Rowan (cible, lieu, progression, récompense et délai après abandon). */
  private bountyView(p: Player): BountyView | undefined {
    const active = p.bounty ? bountyTemplate(p.bounty.id) : undefined;
    const def = active ?? bountyOffer(p.level, p.unlocked, p.bountySeq) ?? undefined;
    if (!def) return undefined;
    const progress = active && p.bounty ? Math.min(def.count, p.bounty.progress) : 0;
    return {
      id: def.id, label: def.label, target: def.mob, zoneName: ZONES.find((z) => z.id === def.zone)?.name ?? def.zone,
      count: def.count, progress, xp: def.xp, gold: def.gold,
      accepted: active !== undefined, ready: active !== undefined && progress >= def.count,
      readyAt: active || !p.bountyReadyAt ? undefined : p.bountyReadyAt,
    };
  }

  private snapshot(now: number): ServerPlayer[] {
    return [...this.players.values()].map((p) => this.pub(p, now));
  }

  private pub(p: Player, now: number): ServerPlayer {
    return {
      id: p.id, name: p.name, x: round2(p.x), z: round2(p.z), rot: p.rot, ackSeq: p.ackSeq,
      hp: Math.round(p.hp), maxHp: p.maxHp, level: p.level, xp: p.xp,
      xpToNext: p.level >= MAX_LEVEL ? 0 : xpToNext(p.level), // 0 = niveau maximal
      iframesUntil: p.iframesUntil, dead: p.deadUntil > 0, respawnIn: Math.max(0, p.deadUntil - now),
      bot: p.brain ? true : undefined,
      deaths: p.brain ? p.brain.stats.deaths : undefined, // décès du bot (humain : absent)
    };
  }

  private mobsView(): MobView[] {
    return this.mobs
      .filter((m) => m.state !== 'dead')
      // Une session v1 ne connaît pas l'élan d'un élite : elle le voit poursuivre.
      .map((m) => ({ id: m.id, type: m.type, x: round2(m.x), z: round2(m.z), hp: Math.round(m.hp), maxHp: m.maxHp, level: m.level, state: m.state === 'windup' ? 'chase' : m.state }));
  }
}
