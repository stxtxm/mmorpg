// Cloudflare Worker + Durable Objects — socket MMO-lite AUTORITAIRE, MÊME protocole que server/ (Node/ws).
// WebSocket hibernation + alarm tick 20 Hz. Un DO "GameRoom" = un monde/room partagé.
// Sync : ackSeq + serverTime ; movement pur IDENTIQUE client/Node (test de parité). 
// Déploiement : wrangler deploy (cf. wrangler.toml). Sécrets/vars CF : PAS dans le repo.

import { DurableObject } from 'cloudflare:workers';
import { applyMove, clamp, facingRot, finite, SPEED, WORLD_RADIUS, TICK_HZ } from './movement.js';

export interface Env {
  GAME: DurableObjectNamespace<GameRoom>;
}

const MAX_NAME = 24;

interface Attach {
  id: string;
  name: string;
  x: number;
  z: number;
  rot: number;
  dx: number;
  dz: number;
  ackSeq: number; // dernier `seq` accusé/servi
}

type ClientToServer =
  | { t: 'hello'; name: string }
  | { t: 'input'; dx: number; dz: number; seq: number }
  | { t: 'ping'; ts: number };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('MMORPG socket — connexion WebSocket requise.', { status: 426 });
    }
    const url = new URL(request.url);
    const room = url.searchParams.get('room') ?? 'world';
    const id = env.GAME.idFromName(room);
    return env.GAME.get(id).fetch(request);
  },
};

export class GameRoom extends DurableObject<Env> {
  private tick = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const attach: Attach = {
      id: crypto.randomUUID(),
      name: 'Joueur',
      x: randPos(),
      z: randPos(),
      rot: 0,
      dx: 0,
      dz: 0,
      ackSeq: 0,
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attach);

    server.send(
      JSON.stringify({
        t: 'welcome',
        id: attach.id,
        players: this.snapshot(),
        worldRadius: WORLD_RADIUS,
        speed: SPEED,
        serverTime: Date.now(),
      }),
    );
    this.broadcast({ t: 'join', player: pub(attach) }, server);
    await this.ensureAlarm();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    let msg: ClientToServer;
    try {
      const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
      msg = JSON.parse(raw) as ClientToServer;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return;

    const a = ws.deserializeAttachment() as Attach;

    switch (msg.t) {
      case 'hello':
        a.name = sanitizeName(msg.name);
        ws.serializeAttachment(a);
        break;
      case 'input':
        a.dx = clamp(finite(msg.dx), -1, 1);
        a.dz = clamp(finite(msg.dz), -1, 1);
        {
          const seq = finite(msg.seq);
          if (seq > a.ackSeq) a.ackSeq = seq;
        }
        ws.serializeAttachment(a);
        break;
      case 'ping':
        ws.send(JSON.stringify({ t: 'pong', ts: finite(msg.ts) }));
        break;
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    this.leave(ws);
    try { ws.close(code, reason); } catch { /* noop */ }
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    this.leave(ws);
  }

  async alarm(): Promise<void> {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) return;

    const dt = 1 / TICK_HZ;
    for (const ws of sockets) {
      const a = ws.deserializeAttachment() as Attach;
      const before = { x: a.x, z: a.z };
      const after = applyMove(before, a.dx, a.dz, dt, SPEED, WORLD_RADIUS);
      if (after.x !== before.x || after.z !== before.z) {
        const r = facingRot(a.dx, a.dz);
        if (!Number.isNaN(r)) a.rot = r;
        a.x = after.x;
        a.z = after.z;
        ws.serializeAttachment(a);
      }
    }

    this.tick += 1;
    const data = JSON.stringify({ t: 'state', players: this.snapshot(), tick: this.tick, serverTime: Date.now() });
    for (const ws of sockets) {
      try { ws.send(data); } catch { /* socket fermé */ }
    }

    await this.ctx.storage.setAlarm(Date.now() + 1000 / TICK_HZ);
  }

  // -----------------------------------------------------------------------
  private leave(ws: WebSocket): void {
    try {
      const a = ws.deserializeAttachment() as Attach | null;
      if (a?.id) this.broadcast({ t: 'leave', id: a.id }, ws);
    } catch { /* noop */ }
  }

  private snapshot(): ReturnType<typeof pub>[] {
    return this.ctx.getWebSockets().map((ws) => pub(ws.deserializeAttachment() as Attach));
  }

  private broadcast(msg: unknown, except?: WebSocket): void {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(data); } catch { /* noop */ }
    }
  }

  private async ensureAlarm(): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null) await this.ctx.storage.setAlarm(Date.now() + 1000 / TICK_HZ);
  }
}

// ---------------------------------------------------------------------------
// Helpers (miroir du serveur Node)
// ---------------------------------------------------------------------------
function pub(a: Attach): { id: string; name: string; x: number; z: number; rot: number; ackSeq: number } {
  return { id: a.id, name: a.name, x: a.x, z: a.z, rot: a.rot, ackSeq: a.ackSeq };
}
function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return 'Joueur';
  const cleaned = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_NAME);
  return cleaned.length > 0 ? cleaned : 'Joueur';
}
function randPos(): number { return (Math.random() * 2 - 1) * (WORLD_RADIUS * 0.5); }
