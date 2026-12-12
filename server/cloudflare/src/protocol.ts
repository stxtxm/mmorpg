// Protocole partagé client <-> serveur (JSON sur WebSocket).
// Miroir dans client/, server/ (Node) et server/cloudflare/ : garder les trois identiques.

export type AbilityId = 'basic' | 'skill' | 'dodge';

export type ClientToServer =
  // `token` : jeton secret du personnage (persistance ; jamais rediffusé). `v` : réservé au protocole compact, ignoré.
  | { t: 'hello'; name: string; token?: string; v?: number }
  | { t: 'input'; dx: number; dz: number; seq: number }
  // `target` (facultatif) : id du monstre visé ; absent = monstre déjà en combat avec moi, sinon le plus proche.
  | { t: 'attack'; ability: AbilityId; target?: string }
  // `npc` est ignoré : le serveur vérifie la proximité du donneur (accept) ou du receveur (turnin) de la quête.
  | { t: 'quest'; action: 'accept' | 'turnin' | 'abandon'; id: string; npc?: string }
  // `item` : une potion du catalogue (`ItemView.heal`) ; absent = 'potion-soin'.
  | { t: 'use'; item?: string }
  // `action` absente = 'buy'. buy : `item`, `npc` marchand. sell : `item`, `count` (défaut 1, borné au sac),
  // `npc` marchand. upgrade : `slot` ; se fait chez `GameCatalog.gear.npc`, `npc` est ignoré.
  | { t: 'shop'; action?: 'buy' | 'sell' | 'upgrade'; item?: string; npc?: string; count?: number; slot?: 'weapon' | 'armor' }
  | { t: 'chat'; text: string }
  | { t: 'ping'; ts: number };

export type ServerPlayer = {
  id: string;
  name: string;
  x: number;
  z: number;
  rot: number;
  ackSeq?: number;
  hp?: number; maxHp?: number; level?: number; iframesUntil?: number;
  xp?: number;         // XP accumulée dans le niveau courant
  xpToNext?: number;   // XP nécessaire pour le niveau suivant (0 = niveau maximal)
  dead?: boolean;      // PV à 0 : en attente de réapparition
  respawnIn?: number;  // ms restantes avant réapparition (0 = vivant)
  bot?: boolean;       // joueur contrôlé par l'IA du serveur (visible en jeu)
  deaths?: number;     // nombre de décès (bots uniquement)
};

/** Récompense de progression attribuée à un participant à la mort du boss. */
export type BossReward = { id: string; xp: number; level: number; leveledUp: boolean };

// Événement de dégât AUTORITAIRE : le client n'a plus à deviner qui a frappé quoi.
// `attacker`/`target` : id de joueur, id de mob (m1…), 'boss' ou 'npc'.
export type DamageEvent = {
  attacker: string;
  target: string;
  amount: number;
  crit: boolean;
  ability: 'basic' | 'skill' | 'dodge' | 'boss' | 'mob';
  x: number;
  z: number;
};

export interface ServerBoss { id: string; name: string; x: number; z: number; hp: number; maxHp: number; level: number; tier: number; marker: string; range: number; damage: number; state: 'idle' | 'aggro' | 'windup' | 'attacking' | 'dead'; contributors: Record<string, number>; windupIn?: number; windupRadius?: number; windupX?: number; windupZ?: number; }

// --- RPG : quêtes, inventaire, mobs, catalogue ------------------------------
export interface QuestStateView { id: string; progress: number[]; acceptedAt: number; completedAt?: number; }

export interface PlayerProgress {
  gold: number;
  items: Record<string, number>;
  quests: QuestStateView[];
  /** Zones accessibles (exploration faite). Absent = toutes les zones ouvertes (anciens clients). */
  unlocked?: string[];
  // --- Refonte du gameplay : ajouts facultatifs (absents d'un ancien serveur) ---
  /** Heure serveur (ms, même horloge que `serverTime`) à partir de laquelle une potion est de nouveau buvable. Absent = prête. */
  potionReadyAt?: number;
  /** Paliers d'équipement possédés (0 = rien) : index + 1 dans `GameCatalog.gear.weapon` / `.armor`. */
  gear?: { weapon: number; armor: number };
  /** Contrats du jour encore acceptables (ids de `GameCatalog.dailies`) : au plus un par genre d'objectif. */
  dailies?: string[];
  /** Heure serveur (ms) du prochain minuit UTC : les contrats du jour sont alors retirés et renouvelés. */
  dailyResetAt?: number;
}

export interface MobView {
  id: string;
  type: string;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  level: number;
  state: 'idle' | 'chase' | 'return' | 'dead';
}

export interface NpcView { id: string; name: string; role: string; x: number; z: number; greeting: string; zone?: string; }

export interface MobTypeView {
  type: string; name: string; level: number; maxHp: number;
  /** Monstre rare (un par zone) : nom à mettre en évidence. Absent = monstre ordinaire. */
  elite?: true;
}

/** Zone de chasse : contour polygonal (x, z) autour du village, réservé à une fourchette de niveaux. */
export interface ZoneView { id: string; name: string; description: string; levelMin: number; levelMax: number; poly: Array<[number, number]>; from?: string; mobs: Array<{ type: string; name: string; level: number }>; }

export interface ItemView {
  id: string; name: string; icon: string; description: string;
  /** Potion : PV rendus par `use{item}` (absent = objet non utilisable). */
  heal?: number;
  /** Prix de rachat par un marchand, en or (absent = invendable). */
  sell?: number;
}

/** Palier d'équipement. `bonus` : arme = part de dégâts ajoutée (0.1 = +10 %) ; armure = PV max ajoutés. */
export interface GearTierView { tier: number; name: string; minLevel: number; gold: number; mats: Array<{ id: string; count: number }>; bonus: number; }

export interface QuestObjectiveView { kind: 'kill' | 'collect' | 'deliver'; target: string; count: number; label: string; }

export interface QuestView {
  id: string;
  title: string;
  summary: string;
  giver: string;
  turnIn: string;
  objectives: QuestObjectiveView[];
  rewards: { xp: number; gold: number; items?: Array<{ id: string; count: number }> };
  requires?: string[];
  minLevel?: number;
  zone?: string;
  /** Contrat du jour : niveau au-delà duquel il n'est plus proposé. */
  maxLevel?: number;
}

export interface ShopView { npc: string; items: Array<{ item: string; price: number }>; }

/** Contenu statique envoyé une fois au client (le serveur reste la source de vérité). */
export interface GameCatalog {
  quests: QuestView[];
  items: ItemView[];
  npcs: NpcView[];
  mobs: MobTypeView[];
  zones: ZoneView[];
  shops: ShopView[];
  village: { x: number; z: number; safeRadius: number };
  // --- Refonte du gameplay : ajouts facultatifs (absents d'un ancien serveur) ---
  /** Niveau maximal. À ce niveau, `ServerPlayer.xpToNext` vaut 0. */
  maxLevel?: number;
  /** Délai commun de réutilisation des potions (ms). */
  potionCooldownMs?: number;
  /** Équipement : PNJ qui améliore, paliers par emplacement (dans l'ordre). */
  gear?: { npc: string; weapon: GearTierView[]; armor: GearTierView[] };
  /**
   * Réserve des contrats du jour, hors de `quests` : un client d'avant les contrats ne les propose
   * pas. Seuls ceux de `PlayerProgress.dailies` sont acceptables ; `maxLevel` borne leur tranche.
   */
  dailies?: QuestView[];
}

export type ToastKind = 'quest' | 'loot' | 'level' | 'info' | 'danger' | 'chat';

export type ServerToClient =
  | { t: 'welcome'; id: string; players: ServerPlayer[]; worldRadius: number; speed: number; serverTime?: number; boss?: ServerBoss | null; catalog?: GameCatalog; me?: PlayerProgress; mobs?: MobView[] }
  | { t: 'join'; player: ServerPlayer }
  | { t: 'leave'; id: string }
  | { t: 'state'; players: ServerPlayer[]; tick: number; serverTime?: number; boss?: ServerBoss | null; mobs?: MobView[] }
  | { t: 'damage'; events: DamageEvent[] }
  | { t: 'bossDefeated'; tier: number; leaderboard: Array<{ id: string; damage: number }>; rewards?: BossReward[] }
  | { t: 'progress'; progress: PlayerProgress }
  | { t: 'toast'; kind: ToastKind; text: string }
  | { t: 'chat'; from: string; name: string; text: string; at: number }
  | { t: 'pong'; ts: number };
