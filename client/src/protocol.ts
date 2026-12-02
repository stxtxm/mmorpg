// Protocole minimal partagé client <-> serveur (JSON sur WebSocket).
// TODO hardening : validation runtime (ex. zod), anti-triche, rate-limit.

export type Vec2 = { x: number; z: number };

export type ClientToServer =
  | { t: 'hello'; name: string }
  | { t: 'input'; dx: number; dz: number; seq: number }
  | { t: 'ping'; ts: number };

export type ServerPlayer = {
  id: string;
  name: string;
  x: number;
  z: number;
  rot: number; // radians, orientation sur le plan XZ
  ackSeq?: number; // dernier `seq` input accusé/servi (sync/réconciliation)
};

export type ServerToClient =
  | { t: 'welcome'; id: string; players: ServerPlayer[]; worldRadius: number; speed: number; serverTime?: number }
  | { t: 'join'; player: ServerPlayer }
  | { t: 'leave'; id: string }
  | { t: 'state'; players: ServerPlayer[]; tick: number; serverTime?: number }
  | { t: 'pong'; ts: number };
