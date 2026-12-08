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
import { ABILITY, makeBoss, dist, leaderboard, rollHit, canRespawn, RESPAWN_MS, canStartStrike, hitsAtImpact, BOSS_WINDUP_MS, xpReward, xpToNext, awardXp, type Boss, type AbilityId } from './combat.js';
import type { BossReward, DamageEvent } from './protocol.js';

const PORT = Number(process.env.PORT ?? 2567);
const MAX_NAME = 24;

interface Input { dx: number; dz: number; }
interface Player extends ServerPlayer { ackSeq: number; input: Input; ws: WebSocket; hp: number; maxHp: number; level: number; xp: number; iframesUntil: number; lastAttack: number; deadUntil: number; dodgesDuringWindup: number; }

const players = new Map<string, Player>();
let nextId = 1;
let tick = 0;
let boss: Boss | null = null;
function ensureBoss(): Boss { if (!boss) boss = makeBoss(1, WORLD_RADIUS); if (boss.hp <= 0) boss = makeBoss(boss.tier + 1, WORLD_RADIUS); return boss; }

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
    hp: 100, maxHp: 100, level: 1, xp: 0, iframesUntil: 0, lastAttack: 0, deadUntil: 0, dodgesDuringWindup: 0,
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

// Équipe: décompte d'esquives pendant windup pour éviter les exploits bots.
export const DODGE_DURING_WINDUP_THRESHOLD = 3; // nb max d'esquives pendant windup avant pénalité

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
    case 'attack':
      if (player.deadUntil > 0) break; // un mort n'attaque pas
      onAttack(player, msg.ability);
      break;
    case 'ping':
      send(player.ws, { t: 'pong', ts: finite(msg.ts) });
      break;
  }
}

function tickStep(): void {
  const dt = 1 / TICK_HZ;
  const now = Date.now();
  for (const p of players.values()) {
    // Mort : aucune entrée n'est appliquée ; on rend la main aux PV max au bout de RESPAWN_MS.
    if (p.deadUntil > 0) {
      if (canRespawn(p.deadUntil, now)) respawn(p, now);
      continue;
    }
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
  updateBoss(dt); // boss co-op
  tick += 1;
  const playersSnap = snapshot(); // JSON une seule fois
  const data = JSON.stringify({ t: 'state', players: playersSnap, tick, serverTime: Date.now(), boss: boss ? bossView() : null } satisfies ServerToClient);
  for (const p of players.values()) if (p.ws.readyState === WebSocket.OPEN) p.ws.send(data);
}

setInterval(tickStep, 1000 / TICK_HZ);

// --- combat serveur autoritaire + boss co-op ---
function onAttack(p: Player, abilityRaw: unknown): void {
  const now = Date.now();
  const ability = (['basic', 'skill', 'dodge'].includes(abilityRaw as string) ? abilityRaw : 'basic') as AbilityId;
  if (ability === 'dodge') {
    const b = ensureBoss();
    const inWindup = b.state === 'windup';
    if (inWindup) {
      p.dodgesDuringWindup += 1;
      // Pénalité progressive : après N esquives pendant windup, plus de i-frames
      const threshold = DODGE_DURING_WINDUP_THRESHOLD;
      const remaining = Math.max(0, threshold - p.dodgesDuringWindup);
      if (remaining > 0) {
        p.iframesUntil = now + (ABILITY.dodge.iframesMs ?? 450) * remaining / threshold;
        p.lastAttack = now + ABILITY.dodge.cooldownMs;
      } else {
        // Déjà trop d'esquives durant windup : on ignore cette input
        p.lastAttack = now + ABILITY.dodge.cooldownMs;
      }
    } else {
      // Hors windup : comportement normal
      p.dodgesDuringWindup = 0;
      if (now >= p.lastAttack) { p.iframesUntil = now + (ABILITY.dodge.iframesMs ?? 450); p.lastAttack = now + ABILITY.dodge.cooldownMs; }
    }
    return;
  }
  if (now < p.lastAttack) return;
  const ab = ABILITY[ability]; p.lastAttack = now + ab.cooldownMs;
  const b = ensureBoss();
  if (b.hp > 0 && dist(p.x, p.z, b.x, b.z) <= ab.range + b.range + (ab.aoe ?? 0)) {
    const hit = rollHit(ability, p.level, b.level, Math.random());
    const amount = hit.amount;
    b.hp = Math.max(0, b.hp - amount); b.contributors[p.id] = (b.contributors[p.id] ?? 0) + amount; b.state = b.hp === 0 ? 'dead' : 'aggro';
    // Événement de dégât : le client affiche le nombre exact, l'auteur et le critique.
    broadcast({ t: 'damage', events: [damageEvent(p.id, 'boss', amount, hit.crit, ability, b.x, b.z)] });
    if (ab.knockback) { const d = dist(p.x, p.z, b.x, b.z) || 1; b.x += ((b.x - p.x) / d) * ab.knockback; b.z += ((b.z - p.z) / d) * ab.knockback; }
    if (b.hp === 0) {
      const lb = leaderboard(b);
      const rewards = awardBossXp(b.tier, b.contributors);
      const data = JSON.stringify({ t: 'bossDefeated', tier: b.tier, leaderboard: lb, rewards } satisfies ServerToClient);
      for (const pl of players.values()) if (pl.ws.readyState === WebSocket.OPEN) pl.ws.send(data);
      boss = makeBoss(b.tier + 1, WORLD_RADIUS);
    }
  }
}

function updateBoss(dt: number): void {
  const b = ensureBoss(); if (b.hp <= 0 || players.size === 0) return;
  const now = Date.now();

  // 1) Coup ANNONCÉ : le boss s'immobilise pendant le télégraphe, l'impact se résout à l'échéance.
  if (b.strike) {
    if (now < b.strike.at) { b.state = 'windup'; return; }
    const strike = b.strike;
    b.strike = null;
    b.state = 'aggro';
    for (const p of players.values()) {
      if (!hitsAtImpact(p, strike, now)) continue; // sorti de la zone, ou esquive (i-frames) au bon moment
      const amount = Math.min(p.hp, strike.damage);
      p.hp = Math.max(0, p.hp - strike.damage);
      if (p.hp === 0) p.deadUntil = now + RESPAWN_MS;
      broadcast({ t: 'damage', events: [damageEvent('boss', p.id, amount, false, 'boss', p.x, p.z)] });
    }
    return;
  }

  let best: Player | null = null; let bestD = Infinity;
  // Les joueurs à terre ne sont plus ciblés : le boss repart en chasse des vivants.
  for (const p of players.values()) { if (p.deadUntil > 0) continue; const d = dist(p.x, p.z, b.x, b.z); if (d < bestD) { bestD = d; best = p; } }
  b.state = best && bestD < b.range * 4 ? 'aggro' : 'idle';
  if (!best) return;

  const speed = 2.2 * dt; const d = bestD || 1;
  if (bestD > b.range) { b.x += ((best.x - b.x) / d) * speed; b.z += ((best.z - b.z) / d) * speed; }

  // 2) À portée et cooldown écoulé : on PRÉVIENT (zone figée sur la position de la cible, 650 ms de réaction).
  //    La zone est centrée sur le joueur visé (pas sur le boss) pour qu'un simple
  //    pas en arrière ne suffise pas : il faut s'engager (esquive i-frames) ou courir franchement.
  if (bestD <= b.range + 0.3 && canStartStrike(now, b.lastAttack)) {
    b.lastAttack = now;
    b.strike = { at: now + BOSS_WINDUP_MS, x: best.x, z: best.z, radius: b.range + 0.6, damage: b.damage };
    b.state = 'windup';
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function damageEvent(attacker: string, target: string, amount: number, crit: boolean, ability: DamageEvent['ability'], x: number, z: number): DamageEvent {
  return { attacker, target, amount, crit, ability, x, z };
}

/**
 * Récompense les joueurs ayant contribué au boss (dégâts > 0), puis met à jour
 * leur niveau de façon autoritaire. Renvoie les récompenses pour `bossDefeated`.
 */
function awardBossXp(tier: number, contributors: Record<string, number>): BossReward[] {
  const rewards: BossReward[] = [];
  const gain = xpReward(tier);
  for (const [id, damage] of Object.entries(contributors)) {
    if (damage <= 0) continue;
    const p = players.get(id);
    if (!p) continue; // joueur parti entre-temps
    const before = p.level;
    const next = awardXp(p.level, p.xp, gain);
    p.level = next.level;
    p.xp = next.xp;
    rewards.push({ id, xp: gain, level: p.level, leveledUp: p.level > before });
  }
  return rewards;
}

function snapshot(): ServerPlayer[] { return [...players.values()].map(pub); }
function pub(p: Player): ServerPlayer { return { id: p.id, name: p.name, x: p.x, z: p.z, rot: p.rot, ackSeq: p.ackSeq, hp: p.hp, maxHp: p.maxHp, level: p.level, xp: p.xp, xpToNext: xpToNext(p.level), iframesUntil: p.iframesUntil, dead: p.deadUntil > 0, respawnIn: Math.max(0, p.deadUntil - Date.now()) }; }

/** Réapparition serveur : PV max, nouvelle position, brève invulnérabilité de sortie. */
function respawn(p: Player, now: number): void {
  p.hp = p.maxHp;
  p.deadUntil = 0;
  p.iframesUntil = now + 1500;
  p.lastAttack = 0;
  p.input.dx = 0; p.input.dz = 0;
  p.x = randPos(); p.z = randPos();
}
function bossView(): import('./protocol.js').ServerBoss {
  const b = ensureBoss();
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
