// Protocole minimal partagé client <-> serveur (JSON sur WebSocket).
// Miroir de client/src/protocol.ts + Cloudflare worker. TODO hardening : validation runtime, anti-triche, rate-limit.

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
  rot: number;
  ackSeq?: number;
  hp?: number; maxHp?: number; level?: number; iframesUntil?: number;
};

export interface ServerBoss { id: string; name: string; x: number; z: number; hp: number; maxHp: number; level: number; tier: number; marker: string; range: number; damage: number; state: 'idle' | 'aggro' | 'attacking' | 'dead'; contributors: Record<string, number>; }

export type ServerToClient =
  | { t: 'welcome'; id: string; players: ServerPlayer[]; worldRadius: number; speed: number; serverTime?: number }
  | { t: 'join'; player: ServerPlayer }
  | { t: 'leave'; id: string }
  | { t: 'state'; players: ServerPlayer[]; tick: number; serverTime?: number; boss?: ServerBoss | null }
  | { t: 'bossDefeated'; tier: number; leaderboard: Array<{ id: string; damage: number }> }
  | { t: 'pong'; ts: number };
