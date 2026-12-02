// Serveur MMO-lite autoritaire minimal (Node + ws).
// - WebSocket JSON, sanitisation, bornes monde.
// - Tick 20 Hz : intégration déplacement serveur, diffusion d'état.
// TODO hardening (voir README) : validation runtime, rate-limit, anti-triche, persistance,
//   reconnexion, rooms/zones, combat serveur, matchmaking, guildes, économie.

import { WebSocketServer, WebSocket } from 'ws';
import type { ClientToServer, ServerPlayer, ServerToClient } from './protocol.js';

const PORT = Number(process.env.PORT ?? 2567);
const TICK_HZ = 20;
const SPEED = 6; // unités/sec
const WORLD_RADIUS = 50;
const MAX_NAME = 24;

interface Input { dx: number; dz: number; }
interface Player extends ServerPlayer { input: Input; ws: WebSocket; }

const players = new Map<string, Player>();
let nextId = 1;
let tick = 0;

const wss = new WebSocketServer({ port: PORT });

wss.on('listening', () => {
  console.log(`[server] WebSocket autoritaire sur :${PORT} (tick ${TICK_HZ} Hz, monde ±${WORLD_RADIUS})`);
});

wss.on('connection', (ws: WebSocket) => {
  const id = `p${nextId++}`;
  const player: Player = {
    id,
    name: `Joueur ${id}`,
    x: randPos(),
    z: randPos(),
    rot: 0,
    input: { dx: 0, dz: 0 },
    ws,
  };
  players.set(id, player);

  send(ws, { t: 'welcome', id, players: snapshot(), worldRadius: WORLD_RADIUS, speed: SPEED });
  broadcast({ t: 'join', player: pub(player) }, ws);
  console.log(`[server] + ${id} (${players.size} en ligne)`);

  ws.on('message', (data) => onMessage(player, data.toString()));
  ws.on('close', () => {
    players.delete(id);
    broadcast({ t: 'leave', id });
    console.log(`[server] - ${id} (${players.size} en ligne)`);
  });
  ws.on('error', () => { /* 'close' suivra */ });
});

function onMessage(player: Player, raw: string): void {
  let msg: ClientToServer;
  try { msg = JSON.parse(raw) as ClientToServer; } catch { return; }
  if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return;

  switch (msg.t) {
    case 'hello': {
      player.name = sanitizeName(msg.name);
      break;
    }
    case 'input': {
      // Bornes : pas de NaN/Infinity, magnitude plafonnée à 1 (le serveur reste autoritaire).
      const dx = clamp(finite(msg.dx), -1, 1);
      const dz = clamp(finite(msg.dz), -1, 1);
      player.input.dx = dx;
      player.input.dz = dz;
      break;
    }
    case 'ping': {
      send(player.ws, { t: 'pong', ts: finite(msg.ts) });
      break;
    }
  }
}

function tickStep(): void {
  const dt = 1 / TICK_HZ;
  for (const p of players.values()) {
    const len = Math.hypot(p.input.dx, p.input.dz);
    if (len > 0.001) {
      const mag = Math.min(len, 1);
      const nx = p.input.dx / len;
      const nz = p.input.dz / len;
      p.x = clamp(p.x + nx * mag * SPEED * dt, -WORLD_RADIUS, WORLD_RADIUS);
      p.z = clamp(p.z + nz * mag * SPEED * dt, -WORLD_RADIUS, WORLD_RADIUS);
      p.rot = Math.atan2(nx, nz);
    }
  }
  tick += 1;
  broadcast({ t: 'state', players: snapshot(), tick });
}

setInterval(tickStep, 1000 / TICK_HZ);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function snapshot(): ServerPlayer[] { return [...players.values()].map(pub); }
function pub(p: Player): ServerPlayer { return { id: p.id, name: p.name, x: p.x, z: p.z, rot: p.rot }; }

function send(ws: WebSocket, msg: ServerToClient): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(msg: ServerToClient, except?: WebSocket): void {
  const data = JSON.stringify(msg);
  for (const p of players.values()) {
    if (p.ws !== except && p.ws.readyState === WebSocket.OPEN) p.ws.send(data);
  }
}

function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return 'Joueur';
  // retire caractères de contrôle, trim, cap longueur
  const cleaned = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_NAME);
  return cleaned.length > 0 ? cleaned : 'Joueur';
}

function finite(v: unknown): number { return typeof v === 'number' && Number.isFinite(v) ? v : 0; }
function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }
function randPos(): number { return (Math.random() * 2 - 1) * (WORLD_RADIUS * 0.5); }

// arrêt propre
function shutdown(): void {
  for (const p of players.values()) { try { p.ws.close(); } catch { /* noop */ } }
  wss.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
