// Serveur MMO-lite AUTORITAIRE minimal (Node + ws).
// - WebSocket JSON, sanitisation, bornes monde.
// - Tick 20 Hz : intégration déplacement serveur, diffusion d'état (snapshot JSON unique).
// - Sync : `ackSeq` (dernier input accusé/servi) + `serverTime`, movement pur partagé -> réconciliation client.
// Perf : perMessageDeflate=false (latence), skipUTF8Validation, snapshot une seule fois/tick.
// TODO hardening (README) : validation runtime, rate-limit, anti-triche, persistance, reconnexion,
//   rooms/zones, combat serveur, matchmaking, guildes, économie.

import { WebSocketServer, WebSocket } from 'ws';
import type { ClientToServer, ServerPlayer, ServerToClient } from './protocol.js';
import { applyMove, finite, clamp, clampWorld, facingRot, SPEED, WORLD_RADIUS, TICK_HZ } from './movement.js';
import { RateLimiter } from './ratelimit.js';

const PORT = Number(process.env.PORT ?? 2567);
const MAX_NAME = 24;

interface Input { dx: number; dz: number; }
interface Player extends ServerPlayer { ackSeq: number; input: Input; ws: WebSocket; }

const players = new Map<string, Player>();
let nextId = 1;
let tick = 0;

// perMessageDeflate=false : priorité latence (petits messages fréquents). skipUTF8Validation pour la perf.
const wss = new WebSocketServer({ port: PORT, perMessageDeflate: false, skipUTF8Validation: true });

wss.on('error', (err) => console.error('[server] WSS error', err));

wss.on('listening', () => {
  console.log(`[server] WebSocket autoritaire sur :${PORT} (tick ${TICK_HZ} Hz, monde ±${WORLD_RADIUS}, speed ${SPEED})`);
});

wss.on('connection', (ws: WebSocket) => {
  const id = `p${nextId++}`;
  const player: Player = {
    id,
    name: `Joueur ${id}`,
    x: randPos(),
    z: randPos(),
    rot: 0,
    ackSeq: 0,
    input: { dx: 0, dz: 0 },
    ws,
  };
  players.set(id, player);

  send(ws, { t: 'welcome', id, players: snapshot(), worldRadius: WORLD_RADIUS, speed: SPEED, serverTime: Date.now() });
  broadcast({ t: 'join', player: pub(player) }, ws);
  console.log(`[server] + ${id} (${players.size} en ligne)`);

  ws.on('message', (data) => onMessage(player, data.toString()));
  ws.on('close', () => {
    players.delete(id);
    inputLimiter.reset(id);
    broadcast({ t: 'leave', id });
    console.log(`[server] - ${id} (${players.size} en ligne)`);
  });
  ws.on('error', () => { /* 'close' suivra */ });
});

const inputLimiter = new RateLimiter(120, 1000); // 120 msg/s/connexion max

function onMessage(player: Player, raw: string): void {
  if (!inputLimiter.allow(player.id)) return; // anti-spam
  let msg: ClientToServer;
  try { msg = JSON.parse(raw) as ClientToServer; } catch { return; }
  if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return;

  switch (msg.t) {
    case 'hello':
      player.name = sanitizeName(msg.name);
      break;
    case 'input': {
      // Bornes : pas de NaN/Infinity, magnitude plafonnée à 1 (serveur autoritaire).
      player.input.dx = clamp(finite(msg.dx), -1, 1);
      player.input.dz = clamp(finite(msg.dz), -1, 1);
      // accusé : dernier `seq` reçu (le serveur l'applique au prochain tick). Monotone.
      const seq = finite(msg.seq);
      if (seq > player.ackSeq) player.ackSeq = seq;
      break;
    }
    case 'ping':
      send(player.ws, { t: 'pong', ts: finite(msg.ts) });
      break;
  }
}

function tickStep(): void {
  const dt = 1 / TICK_HZ;
  for (const p of players.values()) {
    const before = { x: p.x, z: p.z };
    const after = applyMove(before, p.input.dx, p.input.dz, dt, SPEED, WORLD_RADIUS);
    const moved = after.x !== before.x || after.z !== before.z;
    if (moved) {
      const r = facingRot(p.input.dx, p.input.dz);
      if (!Number.isNaN(r)) p.rot = r;
      p.x = clampWorld(after.x, WORLD_RADIUS);
      p.z = clampWorld(after.z, WORLD_RADIUS);
    }
  }
  tick += 1;
  const playersSnap = snapshot(); // JSON une seule fois
  const data = JSON.stringify({ t: 'state', players: playersSnap, tick, serverTime: Date.now() } satisfies ServerToClient);
  for (const p of players.values()) if (p.ws.readyState === WebSocket.OPEN) p.ws.send(data);
}

setInterval(tickStep, 1000 / TICK_HZ);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function snapshot(): ServerPlayer[] { return [...players.values()].map(pub); }
function pub(p: Player): ServerPlayer { return { id: p.id, name: p.name, x: p.x, z: p.z, rot: p.rot, ackSeq: p.ackSeq }; }

function send(ws: WebSocket, msg: ServerToClient): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(msg: ServerToClient, except?: WebSocket): void {
  const data = JSON.stringify(msg);
  for (const p of players.values()) if (p.ws !== except && p.ws.readyState === WebSocket.OPEN) p.ws.send(data);
}

function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return 'Joueur';
  const cleaned = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_NAME);
  return cleaned.length > 0 ? cleaned : 'Joueur';
}
function randPos(): number { return (Math.random() * 2 - 1) * (WORLD_RADIUS * 0.5); }

function shutdown(): void {
  for (const p of players.values()) { try { p.ws.close(); } catch { /* noop */ } }
  wss.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
