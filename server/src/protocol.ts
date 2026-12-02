// Protocole minimal partagé client <-> serveur (JSON sur WebSocket).
// Miroir de client/src/protocol.ts + Cloudflare worker. TODO hardening : validation runtime, anti-triche, rate-limit.

export type ClientToServer =
  | { t: 'hello'; name: string }
  | { t: 'input'; dx: number; dz: number; seq: number }
  | { t: 'ping'; ts: number };

export type ServerPlayer = {
  id: string;
  name: string;
  x: number;
  z: number;
  rot: number;
  ackSeq?: number; // dernier `seq` input accusé/servi (sync/réconciliation)
};

export type ServerToClient =
  | { t: 'welcome'; id: string; players: ServerPlayer[]; worldRadius: number; speed: number; serverTime?: number }
  | { t: 'join'; player: ServerPlayer }
  | { t: 'leave'; id: string }
  | { t: 'state'; players: ServerPlayer[]; tick: number; serverTime?: number }
  | { t: 'pong'; ts: number };
