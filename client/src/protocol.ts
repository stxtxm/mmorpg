// Protocole minimal partagé client <-> serveur (JSON sur WebSocket).
// TODO hardening : validation runtime (ex. zod), anti-triche, rate-limit.

export type Vec2 = { x: number; z: number };

export type ClientToServer =
  | { t: 'hello'; name: string }
  | { t: 'input'; dx: number; dz: number; seq: number }
  | { t: 'attack'; ability: 'basic' | 'skill' | 'dodge' }
  | { t: 'ping'; ts: number };

export type ServerPlayer = {
  id: string;
  name: string;
  x: number;
  z: number;
  rot: number; // radians, orientation sur le plan XZ
  ackSeq?: number; // dernier `seq` input accusé/servi (sync/réconciliation)
  hp?: number; maxHp?: number; level?: number; iframesUntil?: number; // combat
  xp?: number;         // XP accumulée dans le niveau courant
  xpToNext?: number;   // XP nécessaire pour le niveau suivant
  dead?: boolean;      // PV à 0 : en attente de réapparition
  respawnIn?: number;  // ms restantes avant réapparition (0 = vivant)
};

/** Récompense de progression attribuée à un participant à la mort du boss. */
export type BossReward = { id: string; xp: number; level: number; leveledUp: boolean };

// Événement de dégât AUTORITAIRE : le client n'a plus à deviner qui a frappé quoi.
// `target` vaut `'boss'` ou l'id d'un joueur ; `attacker` vaut `'boss'` ou l'id d'un joueur.
export type DamageEvent = {
  attacker: string;
  target: string;
  amount: number;
  crit: boolean;
  ability: 'basic' | 'skill' | 'dodge' | 'boss';
  x: number;
  z: number;
};

export interface ServerBoss { id: string; name: string; x: number; z: number; hp: number; maxHp: number; level: number; tier: number; marker: string; range: number; damage: number; state: 'idle' | 'aggro' | 'windup' | 'attacking' | 'dead'; contributors: Record<string, number>; windupIn?: number; windupRadius?: number; windupX?: number; windupZ?: number; }

export type ServerToClient =
  | { t: 'welcome'; id: string; players: ServerPlayer[]; worldRadius: number; speed: number; serverTime?: number; boss?: ServerBoss | null }
  | { t: 'join'; player: ServerPlayer }
  | { t: 'leave'; id: string }
  | { t: 'state'; players: ServerPlayer[]; tick: number; serverTime?: number; boss?: ServerBoss | null }
  | { t: 'damage'; events: DamageEvent[] }
  | { t: 'bossDefeated'; tier: number; leaderboard: Array<{ id: string; damage: number }>; rewards?: BossReward[] }
  | { t: 'pong'; ts: number };
