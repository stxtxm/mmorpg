// Protocole partagé client <-> serveur (JSON sur WebSocket).
// Miroir dans client/, server/ (Node) et server/cloudflare/ : garder les trois identiques.

export type AbilityId = 'basic' | 'skill' | 'dodge';

export type ClientToServer =
  // `token` : jeton secret du personnage (persistance ; jamais rediffusé). `v` : version la plus haute parlée par le client (2 = protocole compact, cf. fin de fichier).
  | { t: 'hello'; name: string; token?: string; v?: number }
  | { t: 'input'; dx: number; dz: number; seq: number }
  // `target` (facultatif) : id du monstre visé ; absent = monstre déjà en combat avec moi, sinon le plus proche.
  | { t: 'attack'; ability: AbilityId; target?: string }
  // `npc` est ignoré : le serveur vérifie la proximité du donneur (accept) ou du receveur (turnin) de la quête.
  | { t: 'quest'; action: 'accept' | 'turnin' | 'abandon'; id: string; npc?: string }
  // Prime de chasse de Rowan : le serveur choisit la cible selon le niveau et les zones déverrouillées.
  | { t: 'bounty'; action: 'accept' | 'turnin' | 'abandon' }
  // `item` : une potion du catalogue (`ItemView.heal`) ; absent = 'potion-soin'.
  | { t: 'use'; item?: string }
  // `action` absente = 'buy'. buy : `item`, `npc` marchand. sell : `item`, `count` (défaut 1, borné au sac),
  // `npc` marchand. upgrade : `slot` ; se fait chez `GameCatalog.gear.npc`, `npc` est ignoré.
  | { t: 'shop'; action?: 'buy' | 'sell' | 'upgrade' | 'plant' | 'harvest' | 'unlock-seed' | 'seed'; item?: string; npc?: string; count?: number; slot?: 'weapon' | 'armor'; seed?: string }
  | { t: 'chat'; text: string }
  // Demande le tableau d'honneur des aventuriers connectés (réponse `leaderboard`, consultative).
  | { t: 'leaderboard' }
  // Interaction avec la rencontre itinérante active du joueur (identifiant vérifié côté serveur).
  | { t: 'encounter'; id: string }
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

/** Nombre maximal d'entrées du tableau d'honneur (le joueur local y figure toujours). */
export const LEADERBOARD_MAX = 20;
/** Entrée du tableau d'honneur : aucun identifiant interne ni jeton, seulement la progression publique. */
export interface LeaderboardEntry {
  name: string;
  level: number;
  xp: number;
  /** Quêtes terminées (rendues). */
  quests: number;
  /** Présent uniquement sur l'entrée du joueur à qui le classement est envoyé. */
  me?: true;
}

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

export interface GardenState { plot: { seed: string; day: number } | null; unlocked: string[]; herbarium: string[]; lastHarvestDay: number | null; }
export interface GardenSeedView { id: string; zone: string; name: string; seed: string; flower: string; price: number; basket: Array<{ id: string; count: number }>; }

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
  /** Rencontre itinérante active propre au joueur (PNJ temporaire) ; absente = aucune. */
  encounter?: NpcView | null;
  /** Prime de chasse de Rowan : active (ou proposée) avec progression, lieu et récompense. */
  bounty?: BountyView;
  garden?: GardenState;
  /** Foyer personnel : pièces et meubles construits (absent d'un ancien serveur/profil = foyer vide). */
  home?: HomeView;
}

/** Prime de chasse de Rowan : une seule active à la fois, à rendre près de lui. */
export interface BountyView {
  id: string; label: string; target: string; zoneName: string;
  count: number; progress: number; xp: number; gold: number;
  /** `false` : simple proposition que Rowan propose d'accepter. */
  accepted: boolean; ready: boolean;
  /** Après un abandon : heure serveur (ms) à partir de laquelle une nouvelle prime est acceptable. */
  readyAt?: number;
}

export interface MobView {
  id: string;
  type: string;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  level: number;
  /** `windup` : un élite prépare sa frappe lourde (jamais montré à une session v1). */
  state: 'idle' | 'chase' | 'return' | 'dead' | 'windup';
}

export interface NpcView {
  id: string; name: string; role: string; x: number; z: number; greeting: string; zone?: string;
  /** Répliques selon l'histoire du joueur : la dernière dont la quête `after` est terminée remplace l'accueil. */
  lines?: ReadonlyArray<{ after: string; text: string }>;
}

export interface MobTypeView {
  type: string; name: string; level: number; maxHp: number;
  /** Monstre rare (un par zone) : nom à mettre en évidence. Absent = monstre ordinaire. */
  elite?: true;
  /** Rayon (u) de sa frappe lourde, annoncée par l'état `windup` pendant SLAM_WINDUP_MS, puis centrée sur lui. */
  slam?: number;
}

/** Zone de chasse : contour polygonal (x, z) autour du village, réservé à une fourchette de niveaux. */
export interface ZoneView { id: string; name: string; description: string; levelMin: number; levelMax: number; poly: ReadonlyArray<readonly [number, number]>; from?: string; mobs: Array<{ type: string; name: string; level: number }>; }

export interface ItemView {
  id: string; name: string; icon: string; description: string;
  /** Potion : PV rendus par `use{item}` (absent = objet non utilisable en potion). */
  heal?: number;
  /** Pierre de rappel : `use{item}` démarre une canalisation de retour au village. */
  recall?: true;
  /** Prix de rachat par un marchand, en or (absent = invendable). */
  sell?: number;
}

/** Palier d'équipement. `bonus` : arme = part de dégâts ajoutée (0.1 = +10 %) ; armure = PV max ajoutés. */
export interface GearTierView { tier: number; name: string; minLevel: number; gold: number; mats: Array<{ id: string; count: number }>; bonus: number; }

/** `target` : type de monstre (kill), objet (collect, deliver) ou lieu-dit de `POIS` (visit). `kill` et `visit` avancent dans `QuestStateView.progress`. */
export interface QuestObjectiveView { kind: 'kill' | 'collect' | 'deliver' | 'visit'; target: string; count: number; label: string; }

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

/** Coût d'un élément du foyer : or et matériaux du catalogue `items` (ids + quantités). */
export interface HomeMatView { id: string; count: number; }
/** Définition d'une pièce du foyer (catalogue). */
export interface HomeRoomView {
  id: string; name: string; description: string; icon: string;
  minLevel: number; gold: number; mats: HomeMatView[];
  /** Pièce précédente nécessaire. */
  requiresRoom?: string;
}
/** Meuble ou trophée du foyer : sa pièce, et éventuellement un palier de collection découvertes. */
export interface HomeFurnitureView extends HomeRoomView { room: string; collection?: number; }
/** Catalogue du foyer envoyé dans le `welcome` (champ optionnel : absent d'un ancien serveur). */
export interface HomeCatalogView { rooms: HomeRoomView[]; furniture: HomeFurnitureView[]; }
/** État du foyer d'un joueur : ids de pièces et de meubles construits. */
export interface HomeView { rooms: string[]; furniture: string[]; }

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
  garden?: GardenSeedView[];
  /** Foyer personnel : catalogue des pièces et meubles (absent d'un ancien serveur). */
  home?: HomeCatalogView;
}

export type ToastKind = 'quest' | 'loot' | 'level' | 'info' | 'danger' | 'chat';

export interface BestiaryEntryView { seen: boolean; kills: number; loots: string[]; }
export interface CollectionLogView { zones: number; entries: number; discovered: number; bestiary: Record<string, BestiaryEntryView>; collection: string[]; exploration: Record<string, number>; npcs: string[]; rewards: string[]; medallion: boolean; titles: string[]; zoneItems: Record<string, string[]>; }
export type ServerToClient =
  | { t: 'welcome'; id: string; players: ServerPlayer[]; worldRadius: number; speed: number; serverTime?: number; boss?: ServerBoss | null; catalog?: GameCatalog; me?: PlayerProgress; mobs?: MobView[]; v?: number; online?: number; clog?: CollectionLogView; /** Cellules explorées (bitset base64, cf. zones.ts) : brouillard de la carte et lieux-dits découverts. */ explored?: string }
  | { t: 'join'; player: ServerPlayer }
  | { t: 'leave'; id: string }
  | { t: 'state'; players: ServerPlayer[]; tick: number; serverTime?: number; boss?: ServerBoss | null; mobs?: MobView[] }
  | { t: 'damage'; events: DamageEvent[] }
  | { t: 'bossDefeated'; tier: number; leaderboard: Array<{ id: string; damage: number }>; rewards?: BossReward[] }
  | { t: 'progress'; progress: PlayerProgress }
  | { t: 'toast'; kind: ToastKind; text: string }
  | { t: 'chat'; from: string; name: string; text: string; at: number }
  | { t: 'pong'; ts: number }
  | { t: 'leaderboard'; entries: LeaderboardEntry[]; online: number }
  | SnapshotV2;

// --- Protocole v2 (compact) ----------------------------------------------------
// Négociation : `hello.v >= 2` → `welcome.v = 2` (champ absent : session v1, messages ci-dessus
// inchangés). Le `welcome` v2 ne liste que soi dans `players`, sans `mobs`, et ajoute `online`.
// Une session v2 ne reçoit ni `state`, ni `join`/`leave`, ni `damage` : tout passe par `s`,
// par client, limité à sa zone d'intérêt et en delta (rien n'est envoyé s'il n'y a rien à dire).
// Positions arrondies à 0,01 ; rotation à 0,01 rad ; PV entiers, `hp <= 0` = mort.

/** Soi : [x, z, ackSeq, ackMs, hp, maxHp, level, xp, xpToNext, iframesMs, respawnMs]. `ackMs` : durée déjà appliquée par le serveur à l'entrée `ackSeq` ; `xpToNext` = 0 au niveau maximal. */
export type SelfV2 = [number, number, number, number, number, number, number, number, number, number, number];
/** Joueur proche : [id, x, z, rot, hp], ou [id, x, z] si seule la position a changé (rot et hp gardent leur valeur). */
export type PlayerV2 = [string, number, number, number?, number?];
/** Champs lents d'un joueur : [id, name, level, maxHp, bot(0|1)]. */
export type PlayerInfoV2 = [string, string, number, number, number];
/** Monstre proche : [id, x, z, hp, état] (état : index dans MOB_STATES_V2), ou [id, x, z] si seule la position a changé. */
export type MobV2 = [string, number, number, number?, number?];
/** Champs lents d'un monstre : [id, type, level, maxHp, flags]. `flags` : champ de bits, 0 aujourd'hui (réservé : 1 = élite). */
export type MobInfoV2 = [string, string, number, number, number];
/** Dégât : [attacker, target, amount, crit(0|1), ability, x, z] — ability : index dans DAMAGE_ABILITIES_V2. */
export type DamageV2 = [string, string, number, number, number, number, number];

/** Tables d'index du protocole v2 : n'ajouter qu'À LA FIN (les index sont sur le fil). */
export const MOB_STATES_V2 = ['idle', 'chase', 'return', 'windup'] as const;
/** Durée de l'élan d'un élite (état `windup`), en ms. */
export const SLAM_WINDUP_MS = 1100;
export const DAMAGE_ABILITIES_V2 = ['basic', 'skill', 'dodge', 'boss', 'mob'] as const;

export type SnapshotV2 = {
  t: 's';
  /** Horloge serveur (ms). */
  ts: number;
  /** Si un champ autre que `ackMs` a changé, et tant que le joueur tient une direction. */
  me?: SelfV2;
  /** Journal de collection, seulement quand il a changé. */
  cl?: CollectionLogView;
  /** Joueurs proches dont l'état a changé depuis le dernier envoi à ce client. */
  p?: PlayerV2[];
  /** À l'entrée dans la zone d'intérêt, ou si ces champs changent. */
  pn?: PlayerInfoV2[];
  /** Sortis de la zone d'intérêt ou déconnectés. */
  pg?: string[];
  m?: MobV2[];
  mn?: MobInfoV2[];
  /** Sortis de la zone ou morts (un mort est d'abord envoyé dans `m` avec `hp = 0`). */
  mg?: string[];
  /** Dégâts : ceux dont le client est l'attaquant ou la cible dès le tick (20 Hz), ceux des voisins avec le snapshot. */
  d?: DamageV2[];
  /** Seulement si le boss est activé sur le serveur. */
  boss?: ServerBoss | null;
};
