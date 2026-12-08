// Cloudflare Worker + Durable Objects — socket MMO-lite AUTORITAIRE, MÊME protocole que server/ (Node/ws).
// WebSocket hibernation + alarm tick 20 Hz. Un DO "GameRoom" = un monde/room partagé.
// Sync : ackSeq + serverTime ; movement pur IDENTIQUE client/Node (test de parité). 
// Déploiement : wrangler deploy (cf. wrangler.toml). Sécrets/vars CF : PAS dans le repo.

import { DurableObject } from 'cloudflare:workers';
import { applyMove, clamp, facingRot, finite, SPEED, WORLD_RADIUS, TICK_HZ } from './movement.js';
import { ABILITY, makeBoss, dist, leaderboard, rollHit, canRespawn, RESPAWN_MS, canStartStrike, hitsAtImpact, BOSS_WINDUP_MS, xpReward, xpToNext, awardXp, type Boss, type AbilityId } from './combat.js';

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
  hp: number; maxHp: number; level: number; xp: number; iframesUntil: number; lastAttack: number;
  deadUntil: number; // 0 = vivant ; sinon timestamp de réapparition
  dodgesDuringWindup: number;
}

// Événement de dégât AUTORITAIRE (même forme que server/src/protocol.ts).
type DamageEvent = {
  attacker: string;
  target: string;
  amount: number;
  crit: boolean;
  ability: 'basic' | 'skill' | 'dodge' | 'boss';
  x: number;
  z: number;
};

/** Récompense de progression (miroir de server/src/protocol.ts). */
type BossReward = { id: string; xp: number; level: number; leveledUp: boolean };

type ClientToServer =
  | { t: 'hello'; name: string }
  | { t: 'input'; dx: number; dz: number; seq: number }
  | { t: 'attack'; ability: AbilityId }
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
  private boss: Boss | null = null;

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
      hp: 100, maxHp: 100, level: 1, xp: 0, iframesUntil: 0, lastAttack: 0, deadUntil: 0,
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
        boss: await this.ensureBoss(),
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
      case 'attack':
        if (a.deadUntil > 0) break; // un mort n'attaque pas
        await this.onAttack(ws, a, msg.ability);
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
      // Mort : on ne bouge plus, et on réapparaît au bout de RESPAWN_MS.
      if (a.deadUntil > 0) {
        if (canRespawn(a.deadUntil, Date.now())) { respawnAttach(a, Date.now()); ws.serializeAttachment(a); }
        continue;
      }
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

    // BOSS AI : poursuit le joueur le plus proche + attaque (accès auth)
    await this.updateBoss(sockets, dt);

    this.tick += 1;
    const data = JSON.stringify({ t: 'state', players: this.snapshot(), tick: this.tick, serverTime: Date.now(), boss: this.boss ? this.bossView() : null });
    for (const ws of sockets) {
      try { ws.send(data); } catch { /* socket fermé */ }
    }

    await this.ctx.storage.setAlarm(Date.now() + 1000 / TICK_HZ);
  }

  // -----------------------------------------------------------------------
  private async onAttack(ws: WebSocket, a: Attach, abilityRaw: unknown): Promise<void> {
    const now = Date.now();
    const ability = (['basic', 'skill', 'dodge'].includes(abilityRaw as string) ? abilityRaw : 'basic') as AbilityId;

    if (ability === 'dodge') {
      const b = await this.ensureBoss();
      const inWindup = b.state === 'windup';
      if (inWindup) {
        a.dodgesDuringWindup += 1;
        const threshold = 3;
        const remaining = Math.max(0, threshold - a.dodgesDuringWindup);
        if (remaining > 0) {
          a.iframesUntil = now + (ABILITY.dodge.iframesMs ?? 450) * remaining / threshold;
          a.lastAttack = now + ABILITY.dodge.cooldownMs;
        } else {
          // Déjà trop d'esquives durant windup : on ignore cette input
          a.lastAttack = now + ABILITY.dodge.cooldownMs;
        }
      } else {
        // Hors windup : comportement normal, reset du compteur
        a.dodgesDuringWindup = 0;
        if (now >= a.lastAttack) { a.iframesUntil = now + (ABILITY.dodge.iframesMs ?? 450); a.lastAttack = now + ABILITY.dodge.cooldownMs; }
      }
      ws.serializeAttachment(a);
      return;
    }
    if (now < a.lastAttack) return; // cooldown serveur
    const ab = ABILITY[ability];
    a.lastAttack = now + ab.cooldownMs;

    const boss = await this.ensureBoss();
    if (boss.hp > 0 && dist(a.x, a.z, boss.x, boss.z) <= ab.range + boss.range + (ab.aoe ?? 0)) {
      const hit = rollHit(ability, a.level, boss.level, Math.random());
      const amount = hit.amount;
      boss.hp = Math.max(0, boss.hp - amount);
      // Événement de dégât : le client affiche le nombre exact, l'auteur et le critique.
      this.broadcast({ t: 'damage', events: [damageEvent(a.id, 'boss', amount, hit.crit, ability, boss.x, boss.z)] });
      boss.contributors[a.id] = (boss.contributors[a.id] ?? 0) + amount;
      boss.state = boss.hp === 0 ? 'dead' : 'aggro';
      // recul léger
      if (ab.knockback) { const d = dist(a.x, a.z, boss.x, boss.z) || 1; boss.x += ((boss.x - a.x) / d) * ab.knockback; boss.z += ((boss.z - a.z) / d) * ab.knockback; }
      await this.ctx.storage.put('boss', boss);

      if (boss.hp === 0) {
        const rewards = this.awardBossXp(boss.tier, boss.contributors);
        this.broadcast({ t: 'bossDefeated', tier: boss.tier, leaderboard: leaderboard(boss), rewards });
        const next = makeBoss(boss.tier + 1, WORLD_RADIUS); this.boss = next; await this.ctx.storage.put('boss', next); // plus fort (tier plafonné)
      }
    }
    ws.serializeAttachment(a);
  }

  /** Récompense les contributeurs (dégâts > 0) et met à jour leur niveau (autorité serveur). */
  private awardBossXp(tier: number, contributors: Record<string, number>): BossReward[] {
    const rewards: BossReward[] = [];
    const gain = xpReward(tier);
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attach;
      if ((contributors[a.id] ?? 0) <= 0) continue;
      const before = a.level;
      const next = awardXp(a.level, a.xp, gain);
      a.level = next.level;
      a.xp = next.xp;
      ws.serializeAttachment(a);
      rewards.push({ id: a.id, xp: gain, level: a.level, leveledUp: a.level > before });
    }
    return rewards;
  }

  private async updateBoss(sockets: WebSocket[], dt: number): Promise<void> {
    const boss = await this.ensureBoss();
    if (boss.hp <= 0 || sockets.length === 0) { await this.ctx.storage.put('boss', boss); return; }
    const now = Date.now();

    // 1) Coup ANNONCÉ : le boss s'immobilise pendant le télégraphe, l'impact se résout à l'échéance.
    if (boss.strike) {
      if (now < boss.strike.at) { boss.state = 'windup'; await this.ctx.storage.put('boss', boss); return; }
      const strike = boss.strike;
      boss.strike = null;
      boss.state = 'aggro';
      for (const ws of sockets) {
        const a = ws.deserializeAttachment() as Attach;
        if (!hitsAtImpact(a, strike, now)) continue; // sorti de la zone, ou esquive (i-frames) au bon moment
        const amount = Math.min(a.hp, strike.damage);
        a.hp = Math.max(0, a.hp - strike.damage);
        if (a.hp === 0) a.deadUntil = now + RESPAWN_MS;
        ws.serializeAttachment(a);
        this.broadcast({ t: 'damage', events: [damageEvent('boss', a.id, amount, false, 'boss', a.x, a.z)] });
      }
      await this.ctx.storage.put('boss', boss);
      return;
    }

    // cible = joueur le plus proche
    let best: Attach | null = null; let bestD = Infinity;
    // Les joueurs à terre ne sont plus ciblés : le boss repart en chasse des vivants.
    for (const ws of sockets) { const a = ws.deserializeAttachment() as Attach; if (a.deadUntil > 0) continue; const d = dist(a.x, a.z, boss.x, boss.z); if (d < bestD) { bestD = d; best = a; } }
    boss.state = best && bestD < boss.range * 4 ? 'aggro' : 'idle';
    if (best) {
      const speed = 2.2 * dt; const d = bestD || 1;
      if (bestD > boss.range) { boss.x += ((best.x - boss.x) / d) * speed; boss.z += ((best.z - boss.z) / d) * speed; }
      // 2) À portée et cooldown écoulé : on PRÉVIENT (zone figée sur la position de la cible, 650 ms de réaction).
      //    La zone est centrée sur le joueur visé (pas sur le boss) pour qu'un simple
      //    pas en arrière ne suffise pas : il faut s'engager (esquive i-frames) ou courir franchement.
      if (bestD <= boss.range + 0.3 && canStartStrike(now, boss.lastAttack)) {
        boss.lastAttack = now;
        boss.strike = { at: now + BOSS_WINDUP_MS, x: best.x, z: best.z, radius: boss.range + 0.6, damage: boss.damage };
        boss.state = 'windup';
      }
    }
    await this.ctx.storage.put('boss', boss);
  }

  private bossView(): Omit<Boss, 'lastAttack' | 'strike'> & { windupIn: number; windupRadius: number; windupX: number; windupZ: number } {
    const b = this.boss!;
    const { lastAttack, strike, ...rest } = b;
    void lastAttack;
    // `windupIn` (ms restantes) plutôt qu'un timestamp : insensible au décalage d'horloge client.
    return {
      ...rest,
      windupIn: strike ? Math.max(0, strike.at - Date.now()) : 0,
      windupRadius: strike ? strike.radius : 0,
      windupX: strike ? strike.x : 0,
      windupZ: strike ? strike.z : 0,
    };
  }

  private async ensureBoss(): Promise<Boss> {
    if (!this.boss) {
      this.boss = (await this.ctx.storage.get<Boss>('boss')) ?? makeBoss(1, WORLD_RADIUS);
      if (this.boss.strike === undefined) this.boss.strike = null; // boss déjà stocké avant les télégraphes
      if (this.boss.hp <= 0) this.boss = makeBoss(this.boss.tier + 1, WORLD_RADIUS);
    }
    return this.boss;
  }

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
function damageEvent(attacker: string, target: string, amount: number, crit: boolean, ability: DamageEvent['ability'], x: number, z: number): DamageEvent {
  return { attacker, target, amount, crit, ability, x, z };
}
function pub(a: Attach): { id: string; name: string; x: number; z: number; rot: number; ackSeq: number; hp: number; maxHp: number; level: number; xp: number; xpToNext: number; iframesUntil: number; dead: boolean; respawnIn: number } {
  return { id: a.id, name: a.name, x: a.x, z: a.z, rot: a.rot, ackSeq: a.ackSeq, hp: a.hp, maxHp: a.maxHp, level: a.level, xp: a.xp, xpToNext: xpToNext(a.level), iframesUntil: a.iframesUntil, dead: a.deadUntil > 0, respawnIn: Math.max(0, a.deadUntil - Date.now()) };
}

/** Réapparition serveur : PV max, nouvelle position, brève invulnérabilité de sortie. */
function respawnAttach(a: Attach, now: number): void {
  a.hp = a.maxHp;
  a.deadUntil = 0;
  a.iframesUntil = now + 1500;
  a.lastAttack = 0;
  a.dx = 0; a.dz = 0;
  a.x = randPos(); a.z = randPos();
}
function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return 'Joueur';
  const cleaned = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_NAME);
  return cleaned.length > 0 ? cleaned : 'Joueur';
}
function randPos(): number { return (Math.random() * 2 - 1) * (WORLD_RADIUS * 0.5); }
