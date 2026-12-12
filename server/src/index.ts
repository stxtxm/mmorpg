// Serveur MMO-lite AUTORITAIRE (Node + ws) : alternative locale/LAN du Worker Cloudflare.
// - WebSocket JSON, sanitisation, bornes monde, tick 20 Hz, `ackSeq` + `serverTime`.
// - RPG : village (PNJ, quêtes, boutique), mobs passifs autour du village, mort/respawn.
// - Bots « habitants » joués par le serveur : visibles et jouables avec les humains,
//   ils persistent tant que le serveur tourne et publient leurs stats sur /bots/report.
// - Apparition (et réapparition) TOUJOURS au centre du village.
// - Boss désactivé volontairement (BOSS_ENABLED=false, décision propriétaire
//   2026-12-12 après un test d'activation via #132/#133) : code existant et
//   testé, prêt à être réactivé en changeant le drapeau ci-dessous.
// Perf : perMessageDeflate=false, skipUTF8Validation, snapshot JSON une seule fois/tick,
// mobs diffusés à 10 Hz (toutes les 2 ticks) et arrondis.

import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { ClientToServer, ServerPlayer, ServerToClient, DamageEvent, PlayerProgress, MobView } from './protocol.js';
import { applyMove, finite, clamp, clampWorld, facingRot, SPEED, WORLD_RADIUS, TICK_HZ } from './movement.js';
import { RateLimiter } from './ratelimit.js';
import {
  ABILITY, dist, leaderboard, rollHit, canRespawn, RESPAWN_MS, canStartStrike, hitsAtImpact,
  BOSS_WINDUP_MS, xpReward, xpToNext, awardXp, maxHpForLevel, makeBoss,
  type Boss, type AbilityId,
} from './combat.js';
import {
  ITEMS, NPCS, QUESTS, ZONES, VILLAGE_CENTER, VILLAGE_SAFE_RADIUS, NPC_TALK_RANGE,
  acceptQuest, addItem, applyQuestRewards, buyItem, canAcceptQuest, countItem, isQuestCompleted,
  questById, questReady, recordKill, removeItem, turnInQuest, usePotion,
  type QuestState,
} from './gameplay.js';
import {
  MOB_HIT_RADIUS, MOB_TYPES, spawnWorldMobs, stepMob, damageMob, rollMobLoot, mobGold, mobType,
  type Mob,
} from './mobs.js';
import { auditWorld, botName, botTick, buildBotsTelemetry, createBotMemory, type BotMemory } from './bots.js';
import { makeExploreGrid, exploreBitsSize, discoverAt, unlockedZones, lockedAtFrom, isReachableZone } from './zones.js';

const SHOPS_LIST = [{ npc: 'npc-marchande', items: [{ item: 'potion-soin', price: 12 }] }];

const PORT = Number(process.env.PORT ?? 2567);
const MAX_NAME = 24;
const BOT_COUNT = Math.max(0, Math.min(6, Number(process.env.BOTS_IN_GAME ?? 2)));
/** Boss désactivé volontairement (décision propriétaire) : code testé, prêt à être réactivé. */
const BOSS_ENABLED = false;
const CHAT_MAX = 140;

interface Input { dx: number; dz: number; }

interface BotStats {
  kills: number; deaths: number; questsDone: number; potions: number;
  skills?: number; dodges?: number; shopBuys?: number; bossHits?: number;
  damageDealt?: number; damageTaken?: number;
  lastAction: string;
}

let tickSumMs = 0;
let tickSamples = 0;
let tickMaxMs = 0;
let slowTicks = 0;
let wsPeakPlayers = 0;
let wsInvalidMsgs = 0;
let wsRateLimited = 0;

export interface Player extends ServerPlayer {
  ackSeq: number; input: Input; ws?: WebSocket;
  hp: number; maxHp: number; level: number; xp: number; iframesUntil: number;
  readyAt: Record<AbilityId, number>;
  deadUntil: number; lastDamagedAt: number;
  gold: number; items: Record<string, number>; quests: QuestState[];
  explored: Uint8Array; unlocked: string[];
  lastChatAt: number;
  lastWarnAt: number;
  /** Anti-blocage bots : ms de simulation à vouloir bouger sans se déplacer (miroir CF). */
  stuckMs?: number;
  brain?: { memory: BotMemory; stats: BotStats };
}

const players = new Map<string, Player>();
const mobs = new Map<string, Mob>();
/** Grille d'exploration partagée (une cellule = EXPLORE_CELL u). Le bitset est par joueur. */
const EXPLORE_GRID = makeExploreGrid(ZONES, WORLD_RADIUS);
let nextId = 1;
let tick = 0;
let boss: Boss | null = null;
const startedAt = Date.now();
function ensureBoss(): Boss { if (!boss) boss = makeBoss(1, WORLD_RADIUS); if (boss.hp <= 0) boss = makeBoss(boss.tier + 1, WORLD_RADIUS); return boss; }

// ---------------------------------------------------------------------------
// Rapport des bots (publié en continu sur GET /bots/report, et en log toutes les 60 s)
// ---------------------------------------------------------------------------
interface Anomaly { at: string; type: string; detail: string; bot?: string; severity?: 'critical' | 'warn'; category?: string; }
const anomalies: Anomaly[] = [];
const anomalySeen = new Map<string, number>();
const ANOMALY_MAX = 120;

function botAnomaly(type: string, detail: string, bot?: string, severity?: 'critical' | 'warn', category?: string): void {
  const sig = `${type}:${detail}`;
  const now = Date.now();
  if (now - (anomalySeen.get(sig) ?? 0) < 60_000) return;
  anomalySeen.set(sig, now);
  anomalies.push({ at: new Date(now).toISOString(), type, detail, bot, severity, category });
  if (anomalies.length > ANOMALY_MAX) anomalies.shift();
  console.warn(`[bots] anomalie ${type} : ${detail}`);
}

function botReport(): Record<string, unknown> {
  const bots = [...players.values()].filter((p) => p.brain);
  const uptimeMs = Date.now() - startedAt;
  const botRows = bots.map((p) => ({
    name: p.name, level: p.level, xp: p.xp, gold: p.gold, hp: Math.round(p.hp), maxHp: p.maxHp, dead: p.deadUntil > 0,
    kills: p.brain!.stats.kills, deaths: p.brain!.stats.deaths, questsDone: p.brain!.stats.questsDone,
    potions: p.brain!.stats.potions, skills: p.brain!.stats.skills ?? 0, dodges: p.brain!.stats.dodges ?? 0,
    shopBuys: p.brain!.stats.shopBuys ?? 0, bossHits: p.brain!.stats.bossHits ?? 0,
    damageDealt: p.brain!.stats.damageDealt ?? 0, damageTaken: p.brain!.stats.damageTaken ?? 0,
    distance: Math.round(p.brain!.memory.distance), lastAction: p.brain!.stats.lastAction,
    quests: p.quests.map((q) => ({ id: q.id, done: isQuestCompleted(q), progress: q.progress })),
    items: p.items,
  }));
  const telemetry = buildBotsTelemetry(botRows, uptimeMs, BOSS_ENABLED, {
    tickAvgMs: tickSamples > 0 ? tickSumMs / tickSamples : 0,
    tickMaxMs,
    slowTicks,
    wsPeakPlayers: Math.max(wsPeakPlayers, players.size),
    wsInvalidMsgs,
    wsRateLimited,
  });
  return {
    at: Date.now(),
    server: 'node',
    uptimeMs,
    tick,
    world: { players: players.size, bots: bots.length, mobs: [...mobs.values()].filter((m) => m.state !== 'dead').length, bossEnabled: BOSS_ENABLED },
    bots: botRows,
    anomalies,
    ...telemetry,
  };
}

function publishBotLog(): void {
  const bots = [...players.values()].filter((p) => p.brain);
  if (bots.length === 0) return;
  const line = bots.map((p) => `${p.name} niv ${p.level} · ${p.brain!.stats.kills} kills · ${p.brain!.stats.questsDone} quêtes · ${p.gold} or`).join(' | ');
  console.log(`[bots] ${line} · anomalies ${anomalies.length}`);
}

// ---------------------------------------------------------------------------
// HTTP : rapport des bots + santé, puis WebSocket sur le même port
// ---------------------------------------------------------------------------
const http = createServer((req, res) => {
  if (req.url?.startsWith('/bots/report')) {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(botReport()));
    return;
  }
  if (req.url?.startsWith('/health')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, uptimeMs: Date.now() - startedAt, players: players.size, mobs: mobs.size }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('MMORPG server: WebSocket requis (/bots/report pour les stats des bots).');
});

const wss = new WebSocketServer({ server: http, perMessageDeflate: false, skipUTF8Validation: true });
wss.on('error', (err) => console.error('[server] WSS error', err));
http.on('error', (err) => console.error('[server] HTTP error', err));
http.listen(PORT);
http.on('listening', () => {
  console.log(`[server] WebSocket autoritaire sur :${PORT} (tick ${TICK_HZ} Hz, monde ±${WORLD_RADIUS}, speed ${SPEED}, bots ${BOT_COUNT}, boss ${BOSS_ENABLED ? 'actif' : 'désactivé'})`);
});

// ---------------------------------------------------------------------------
// Monde : mobs autour du village
// ---------------------------------------------------------------------------
function spawnMobs(): void {
  for (const m of spawnWorldMobs(Math.random)) mobs.set(m.id, m);
}
spawnMobs();

// ---------------------------------------------------------------------------
// Joueurs & bots
// ---------------------------------------------------------------------------
function makePlayer(name: string, bot: boolean): Player {
  const id = bot ? `b${nextId++}` : `p${nextId++}`;
  const maxHp = maxHpForLevel(1);
  return {
    id, name, x: VILLAGE_CENTER.x, z: VILLAGE_CENTER.z, rot: 0, ackSeq: 0,
    hp: maxHp, maxHp, level: 1, xp: 0, iframesUntil: 0,
    readyAt: { basic: 0, skill: 0, dodge: 0 },
    deadUntil: 0, lastDamagedAt: 0,
    gold: 0, items: {}, quests: [], explored: new Uint8Array(exploreBitsSize(EXPLORE_GRID)), unlocked: unlockedZones(EXPLORE_GRID, new Uint8Array(exploreBitsSize(EXPLORE_GRID))), lastChatAt: 0, lastWarnAt: 0,
    input: { dx: 0, dz: 0 },
    brain: bot ? { memory: createBotMemory(), stats: { kills: 0, deaths: 0, questsDone: 0, potions: 0, skills: 0, dodges: 0, shopBuys: 0, bossHits: 0, damageDealt: 0, damageTaken: 0, lastAction: 'spawn' } } : undefined,
  };
}

function spawnBots(): void {
  for (let i = 0; i < BOT_COUNT; i += 1) {
    const p = makePlayer(botName(i), true);
    // Légère répartition autour du centre : les bots ne se superposent pas entre eux.
    const a = (i / Math.max(1, BOT_COUNT)) * Math.PI * 2;
    p.x = VILLAGE_CENTER.x + Math.cos(a) * 1.6;
    p.z = VILLAGE_CENTER.z + Math.sin(a) * 1.6;
    players.set(p.id, p);
  }
  if (BOT_COUNT > 0) console.log(`[server] ${BOT_COUNT} bot(s) habitant le village (visibles en jeu).`);
}
spawnBots();

wss.on('connection', (ws: WebSocket) => {
  const player = makePlayer(`Joueur p${nextId}`, false);
  player.ws = ws;
  players.set(player.id, player);
  if (players.size > wsPeakPlayers) wsPeakPlayers = players.size;

  send(ws, {
    t: 'welcome', id: player.id, players: snapshot(), worldRadius: WORLD_RADIUS, speed: SPEED, serverTime: Date.now(),
    boss: BOSS_ENABLED ? bossView() : null, catalog: catalog(), me: progressOf(player), mobs: mobsView(),
  });
  broadcast({ t: 'join', player: pub(player) }, ws);
  console.log(`[server] + ${player.id} (${players.size} en ligne)`);

  ws.on('message', (data) => onMessage(player, data.toString()));
  ws.on('close', () => {
    players.delete(player.id);
    inputLimiter.reset(player.id);
    broadcast({ t: 'leave', id: player.id });
    console.log(`[server] - ${player.id} (${players.size} en ligne)`);
  });
  ws.on('error', () => { /* 'close' suivra */ });
});

const inputLimiter = new RateLimiter(120, 1000); // 120 msg/s/connexion max

function onMessage(player: Player, raw: string): void {
  if (!inputLimiter.allow(player.id)) { wsRateLimited += 1; return; } // anti-spam
  let msg: ClientToServer;
  try { msg = JSON.parse(raw) as ClientToServer; } catch { wsInvalidMsgs += 1; return; }
  if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') { wsInvalidMsgs += 1; return; }

  switch (msg.t) {
    case 'hello':
      player.name = sanitizeName(msg.name);
      break;
    case 'input': {
      // Bornes : pas de NaN/Infinity, magnitude plafonnée à 1 (serveur autoritaire).
      player.input.dx = clamp(finite(msg.dx), -1, 1);
      player.input.dz = clamp(finite(msg.dz), -1, 1);
      const seq = finite(msg.seq);
      if (seq > player.ackSeq) player.ackSeq = seq;
      break;
    }
    case 'attack':
      onAttack(player, msg.ability);
      break;
    case 'quest':
      onQuest(player, msg.action, msg.id, msg.npc);
      break;
    case 'use':
      onUse(player, msg.item);
      break;
    case 'shop':
      onShop(player, msg.item, msg.npc);
      break;
    case 'chat':
      onChat(player, msg.text);
      break;
    case 'ping':
      send(player.ws, { t: 'pong', ts: finite(msg.ts) });
      break;
  }
}

// ---------------------------------------------------------------------------
// Tick autoritaire
// ---------------------------------------------------------------------------
function tickStep(): void {
  const t0 = performance.now();
  const dt = 1 / TICK_HZ;
  const now = Date.now();

  for (const p of players.values()) {
    // Mort : aucune entrée appliquée ; réapparition AU CENTRE DU VILLAGE après RESPAWN_MS.
    if (p.deadUntil > 0) {
      if (canRespawn(p.deadUntil, now)) respawn(p, now);
      continue;
    }
    const before = { x: p.x, z: p.z };
    const after = applyMove(before, p.input.dx, p.input.dz, dt, SPEED, WORLD_RADIUS, lockedAtFrom(ZONES, p.unlocked, before.x, before.z));
    if (after.x !== before.x || after.z !== before.z) {
      const r = facingRot(p.input.dx, p.input.dz);
      if (!Number.isNaN(r)) p.rot = r;
      p.x = clampWorld(after.x, WORLD_RADIUS);
      p.z = clampWorld(after.z, WORLD_RADIUS);
      discoverPlayer(p);
    }
    // Anti-blocage des bots (miroir CF lifecycle.ts) : intention de bouger sans
    // déplacement pendant 15 s de simulation → retour au village. Jamais les humains.
    if (p.brain) {
      const intended = Math.hypot(p.input.dx, p.input.dz) > 0.0001;
      // Déplacement réel = au moins 25 % de la distance attendue sur le tick
      // (miroir CF) : un glissement epsilon le long d'un mur ne suffit pas.
      const moved = Math.hypot(p.x - before.x, p.z - before.z) > SPEED * dt * 0.25;
      p.stuckMs = !intended || moved ? 0 : (p.stuckMs ?? 0) + dt * 1000;
      if (p.stuckMs >= 15_000) {
        console.warn(`[bots] ${p.id} bloqué sans bouger — téléporté au village.`);
        p.x = VILLAGE_CENTER.x;
        p.z = VILLAGE_CENTER.z;
        p.input.dx = 0;
        p.input.dz = 0;
        p.stuckMs = 0;
        p.brain.memory.targetId = null;
      }
    }
  }

  for (const p of players.values()) {
    if (p.brain && p.deadUntil <= 0) runBot(p, now);
  }

  // IA des mobs : passifs au repos, riposte seulement si attaqués, jamais dans le village.
  const targets = [...players.values()].filter((p) => p.deadUntil <= 0).map((p) => ({ id: p.id, x: p.x, z: p.z, dead: false }));
  const mobHits: DamageEvent[] = [];
  for (const mob of mobs.values()) {
    const r = stepMob(mob, targets, now, dt, Math.random);
    mobs.set(mob.id, r.mob);
    if (r.attack) {
      const target = players.get(r.attack.targetId);
      if (target) {
        const ev = damagePlayer(target, r.attack.damage, mob.id, r.mob.x, r.mob.z, 'mob', now);
        if (ev) mobHits.push(ev);
      }
    }
  }
  if (mobHits.length > 0) broadcast({ t: 'damage', events: mobHits });

  // Régénération hors combat (profondeur RPG : on peut récupérer sans potion).
  for (const p of players.values()) {
    if (p.deadUntil > 0 || p.hp >= p.maxHp) continue;
    if (now - p.lastDamagedAt < 6000) continue;
    p.hp = Math.min(p.maxHp, p.hp + 3 * dt);
  }

  if (BOSS_ENABLED) updateBoss(dt);
  tick += 1;

  // Audit du monde par les bots (détection de bugs moteur/gameplay) 1×/s.
  if (tick % TICK_HZ === 0) {
    const playerSnapshots = [...players.values()].map((p) => ({
      id: p.id, name: p.name, x: p.x, z: p.z, hp: p.hp, maxHp: p.maxHp, level: p.level,
      dead: p.deadUntil > 0, respawnIn: p.deadUntil > 0 ? Math.max(0, p.deadUntil - now) : 0,
      xp: p.xp, gold: p.gold, quests: p.quests,
    }));
    const bView = BOSS_ENABLED ? bossView() : null;
    for (const a of auditWorld(playerSnapshots, [...mobs.values()], WORLD_RADIUS, VILLAGE_SAFE_RADIUS, bView)) {
      botAnomaly(a.type, a.detail, undefined, a.severity, a.category);
    }
  }

  const playersSnap = snapshot(); // JSON une seule fois
  const state: ServerToClient = {
    t: 'state', players: playersSnap, tick, serverTime: Date.now(),
    boss: BOSS_ENABLED ? bossView() : null,
    mobs: tick % 2 === 0 ? mobsView() : undefined,
  };
  const data = JSON.stringify(state);
  for (const p of players.values()) if (p.ws?.readyState === WebSocket.OPEN) p.ws.send(data);

  const tickMs = performance.now() - t0;
  tickSumMs += tickMs;
  tickSamples += 1;
  if (tickMs > tickMaxMs) tickMaxMs = tickMs;
  if (tickMs > 25) slowTicks += 1;
}

setInterval(tickStep, 1000 / TICK_HZ);

// ---------------------------------------------------------------------------
// Bots : décision pure (bots.ts) puis application des mêmes règles que les humains
// ---------------------------------------------------------------------------
function runBot(p: Player, now: number): void {
  const brain = p.brain!;
  const questViews = QUESTS.map((def) => {
    const st = p.quests.find((q) => q.id === def.id);
    const accepted = st !== undefined && !isQuestCompleted(st);
    return {
      id: def.id, giver: def.giver, turnIn: def.turnIn, title: def.title,
      accepted, completed: isQuestCompleted(st),
      ready: st !== undefined && questReady(def, st, p.items),
      available: canAcceptQuest(def, p.quests, p.level).ok,
    };
  });
  // Cibles réellement atteignables uniquement (zone courante, plaine ou
  // déverrouillée) : sans ce filtre, le bot presse indéfiniment la frontière
  // d'une zone verrouillée derrière laquelle se trouve sa cible la plus proche.
  // Même filtre pour les PNJ : une quête à accepter/rendre chez un donneur
  // inaccessible ferait marcher le bot indéfiniment avant la phase de combat.
  const bRaw = BOSS_ENABLED ? bossView() : null;
  const b = bRaw && isReachableZone(ZONES, p.unlocked, p.x, p.z, bRaw.x, bRaw.z) ? bRaw : null;
  const { action, memory } = botTick({
    self: { id: p.id, x: p.x, z: p.z, hp: p.hp, maxHp: p.maxHp, level: p.level, dead: p.deadUntil > 0 },
    mobs: [...mobs.values()].filter((m) => m.state !== 'dead' && isReachableZone(ZONES, p.unlocked, p.x, p.z, m.x, m.z)).map((m) => ({ id: m.id, x: m.x, z: m.z, hp: m.hp, state: m.state })),
    npcs: NPCS.filter((n) => isReachableZone(ZONES, p.unlocked, p.x, p.z, n.x, n.z)).map((n) => ({ id: n.id, x: n.x, z: n.z })),
    quests: questViews,
    items: p.items,
    safeRadius: VILLAGE_SAFE_RADIUS,
    boss: b,
    gold: p.gold,
    shops: SHOPS_LIST,
  }, brain.memory, now, Math.random);
  brain.memory = memory;
  p.input.dx = action.move.dx;
  p.input.dz = action.move.dz;
  if (action.usePotion) {
    const before = countItem(p.items, 'potion-soin');
    onUse(p, 'potion-soin');
    if (countItem(p.items, 'potion-soin') < before) brain.stats.potions += 1;
  }
  if (action.buy) {
    const before = countItem(p.items, action.buy.item);
    onShop(p, action.buy.item, action.buy.npc);
    if (countItem(p.items, action.buy.item) > before) brain.stats.shopBuys = (brain.stats.shopBuys ?? 0) + 1;
  }
  if (action.accept) onQuest(p, 'accept', action.accept, action.talk);
  if (action.turnIn) {
    const st = p.quests.find((q) => q.id === action.turnIn);
    const wasDone = isQuestCompleted(st);
    onQuest(p, 'turnin', action.turnIn, action.talk);
    if (!wasDone && isQuestCompleted(p.quests.find((q) => q.id === action.turnIn))) brain.stats.questsDone += 1;
  }
  if (action.attack) onAttack(p, action.attack);
  if (action.chat) onChat(p, action.chat);
  brain.stats.lastAction = action.attack ? `attaque ${action.attack}` : action.buy ? `achète ${action.buy.item}` : action.accept ? 'accepte une quête' : action.turnIn ? 'rend une quête' : action.move.dx || action.move.dz ? 'se déplace' : 'observe';
}

// ---------------------------------------------------------------------------
// Combat autoritaire (joueurs + bots) : mobs d'abord, boss seulement si activé
// ---------------------------------------------------------------------------
function onAttack(p: Player, abilityRaw: unknown): void {
  if (p.deadUntil > 0) return;
  const now = Date.now();
  const ability = (['basic', 'skill', 'dodge'].includes(abilityRaw as string) ? abilityRaw : 'basic') as AbilityId;
  if (now < (p.readyAt[ability] ?? 0)) return;
  const ab = ABILITY[ability];
  p.readyAt[ability] = now + ab.cooldownMs;

  if (ability === 'dodge') {
    p.iframesUntil = now + (ab.iframesMs ?? 450);
    if (p.brain) p.brain.stats.dodges = (p.brain.stats.dodges ?? 0) + 1;
    return;
  }
  if (p.brain && ability === 'skill') p.brain.stats.skills = (p.brain.stats.skills ?? 0) + 1;

  // Village = zone sûre : pas de combat (sinon on peut « cheeser » les mobs depuis l'enceinte).
  if (Math.hypot(p.x, p.z) < VILLAGE_SAFE_RADIUS) {
    if (now - p.lastWarnAt > 3000) {
      p.lastWarnAt = now;
      send(p.ws, { t: 'toast', kind: 'danger', text: 'Pas de combat dans le village — sors de l’enceinte.' });
    }
    return;
  }

  const reach = ab.range + MOB_HIT_RADIUS + (ability === 'skill' ? (ab.aoe ?? 0) : 0);
  const inRange = [...mobs.values()]
    .filter((m) => m.state !== 'dead' && m.hp > 0 && dist(p.x, p.z, m.x, m.z) <= reach)
    .sort((a, b) => dist(p.x, p.z, a.x, a.z) - dist(p.x, p.z, b.x, b.z));
  if (inRange.length > 0) {
    const targets = ability === 'skill' ? inRange : [inRange[0]];
    for (const m of targets) hitMob(p, m, ability, now);
    return;
  }

  if (BOSS_ENABLED) {
    const b = ensureBoss();
    if (b.hp > 0 && dist(p.x, p.z, b.x, b.z) <= ab.range + b.range + (ab.aoe ?? 0)) {
      const hit = rollHit(ability, p.level, b.level, Math.random());
      const amount = hit.amount;
      b.hp = Math.max(0, b.hp - amount); b.contributors[p.id] = (b.contributors[p.id] ?? 0) + amount; b.state = b.hp === 0 ? 'dead' : 'aggro';
      if (p.brain) {
        p.brain.stats.bossHits = (p.brain.stats.bossHits ?? 0) + 1;
        p.brain.stats.damageDealt = (p.brain.stats.damageDealt ?? 0) + amount;
      }
      broadcast({ t: 'damage', events: [damageEvent(p.id, 'boss', amount, hit.crit, ability, b.x, b.z)] });
      if (ab.knockback) { const d = dist(p.x, p.z, b.x, b.z) || 1; b.x += ((b.x - p.x) / d) * ab.knockback; b.z += ((b.z - p.z) / d) * ab.knockback; }
      if (b.hp === 0) {
        const lb = leaderboard(b);
        const rewards = awardBossXp(b.tier, b.contributors);
        broadcast({ t: 'bossDefeated', tier: b.tier, leaderboard: lb, rewards });
        boss = makeBoss(b.tier + 1, WORLD_RADIUS);
      }
    }
  }
}

function hitMob(p: Player, mob: Mob, ability: AbilityId, now: number): void {
  const hit = rollHit(ability, p.level, mob.level, Math.random());
  const amount = Math.min(hit.amount, mob.hp);
  if (p.brain) p.brain.stats.damageDealt = (p.brain.stats.damageDealt ?? 0) + amount;
  const { mob: next, killed } = damageMob(mob, amount, p.id, now);
  mobs.set(next.id, next);
  broadcast({ t: 'damage', events: [damageEvent(p.id, next.id, amount, hit.crit, ability, next.x, next.z)] });
  if (killed) onMobKilled(next);
}

function onMobKilled(mob: Mob): void {
  const def = mobType(mob.type);
  const contributors = Object.entries(mob.contributors).filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1]);
  const topId = contributors[0]?.[0];
  const loot = rollMobLoot(mob.type, Math.random);
  const gold = mobGold(mob.type, Math.random);

  for (const [id] of contributors) {
    const p = players.get(id);
    if (!p) continue;
    awardPlayerXp(p, def.xp);
    const kill = recordKill(p.quests, mob.type);
    p.quests = kill.quests;
    let toast = `${def.name} vaincu · +${def.xp} XP`;
    if (id === topId) {
      p.gold += gold;
      for (const l of loot) p.items = addItem(p.items, l.item, l.count);
      if (gold > 0) toast += ` · +${gold} or`;
      for (const l of loot) toast += ` · ${ITEMS[l.item]?.name ?? l.item} ×${l.count}`;
    }
    if (p.brain) p.brain.stats.kills += 1;
    send(p.ws, { t: 'toast', kind: 'loot', text: toast });
    for (const questId of kill.touched) {
      const q = questById(questId);
      if (q) send(p.ws, { t: 'toast', kind: 'quest', text: `Quête « ${q.title} » : progression enregistrée.` });
    }
    sendProgress(p);
  }
}

/** Coup d'un mob sur un joueur : i-frames respectées, mort autoritaire, événement diffusé. */
function damagePlayer(target: Player, amount: number, attackerId: string, x: number, z: number, ability: DamageEvent['ability'], now: number): DamageEvent | null {
  if (target.deadUntil > 0 || target.iframesUntil > now) return null;
  const real = Math.min(target.hp, amount);
  target.hp = Math.max(0, target.hp - amount);
  if (target.brain) target.brain.stats.damageTaken = (target.brain.stats.damageTaken ?? 0) + real;
  target.lastDamagedAt = now;
  if (target.hp === 0) {
    target.deadUntil = now + RESPAWN_MS;
    if (target.brain) target.brain.stats.deaths += 1;
  }
  return damageEvent(attackerId, target.id, real, false, ability, x, z);
}

// ---------------------------------------------------------------------------
// Quêtes, boutique, objets, chat (autorité serveur)
// ---------------------------------------------------------------------------
function nearNpc(p: Player, npcId: string | undefined): boolean {
  if (!npcId) return true; // pas de PNJ fourni : le serveur ne peut pas vérifier la proximité
  const npc = NPCS.find((n) => n.id === npcId);
  if (!npc) return false;
  return dist(p.x, p.z, npc.x, npc.z) <= NPC_TALK_RANGE;
}

function onQuest(p: Player, action: 'accept' | 'turnin' | 'abandon', id: string, npcId?: string): void {
  const def = questById(id);
  if (!def) return;
  const state = p.quests.find((q) => q.id === id);
  const now = Date.now();

  if (action === 'accept') {
    if (!nearNpc(p, npcId ?? def.giver)) { send(p.ws, { t: 'toast', kind: 'danger', text: 'Approche-toi du donneur de quête.' }); return; }
    const check = canAcceptQuest(def, p.quests, p.level);
    if (!check.ok) { send(p.ws, { t: 'toast', kind: 'danger', text: check.reason ?? 'Quête indisponible.' }); return; }
    const next = acceptQuest(p.quests, def, p.items, now);
    p.quests = next.quests;
    p.items = next.items;
    send(p.ws, { t: 'toast', kind: 'quest', text: `Quête acceptée : « ${def.title} ».` });
    sendProgress(p);
    return;
  }

  if (action === 'turnin') {
    if (!state || isQuestCompleted(state)) return;
    if (!nearNpc(p, npcId ?? def.turnIn)) { send(p.ws, { t: 'toast', kind: 'danger', text: 'Va voir la personne indiquée pour rendre la quête.' }); return; }
    if (!questReady(def, state, p.items)) { send(p.ws, { t: 'toast', kind: 'danger', text: 'Objectifs de la quête non terminés.' }); return; }
    const turned = turnInQuest(p.quests, def, p.items, now);
    p.quests = turned.quests;
    p.items = turned.items;
    const rewards = applyQuestRewards(def, p.level, p.xp, p.gold, p.items);
    p.level = rewards.level;
    p.xp = rewards.xp;
    p.gold = rewards.gold;
    p.items = rewards.items;
    if (rewards.leveledUp) { p.maxHp = maxHpForLevel(p.level); p.hp = p.maxHp; }
    send(p.ws, { t: 'toast', kind: 'quest', text: `Quête terminée : « ${def.title} » · +${def.rewards.xp} XP · +${def.rewards.gold} or.` });
    if (rewards.leveledUp) send(p.ws, { t: 'toast', kind: 'level', text: `Niveau ${p.level} atteint ! PV maximum ${p.maxHp}.` });
    sendProgress(p);
    return;
  }

  // abandon : on ne garde pas les objets de départ (anti-abus), la quête redevient disponible.
  if (state && !isQuestCompleted(state)) {
    p.quests = p.quests.filter((q) => q.id !== id);
    for (const it of def.startItems ?? []) p.items = removeItem(p.items, it.id, it.count);
    send(p.ws, { t: 'toast', kind: 'info', text: `Quête abandonnée : « ${def.title} ».` });
    sendProgress(p);
  }
}

function onUse(p: Player, item: string): void {
  if (item !== 'potion-soin') { send(p.ws, { t: 'toast', kind: 'danger', text: 'Objet inutilisable.' }); return; }
  const res = usePotion(p.hp, p.maxHp, p.items);
  if (!res.ok) { send(p.ws, { t: 'toast', kind: 'danger', text: res.reason ?? 'Impossible.' }); return; }
  p.hp = res.hp;
  p.items = res.items;
  send(p.ws, { t: 'toast', kind: 'info', text: `Potion bue : +${res.healed} PV.` });
  sendProgress(p);
}

function onShop(p: Player, item: string, npcId: string): void {
  if (!nearNpc(p, npcId)) { send(p.ws, { t: 'toast', kind: 'danger', text: 'Approche-toi de la marchande.' }); return; }
  const res = buyItem(npcId, item, p.gold, p.items);
  if (!res.ok) { send(p.ws, { t: 'toast', kind: 'danger', text: res.reason ?? 'Achat impossible.' }); return; }
  p.gold = res.gold;
  p.items = res.items;
  send(p.ws, { t: 'toast', kind: 'loot', text: `Achat : ${ITEMS[item]?.name ?? item}.` });
  sendProgress(p);
}

function onChat(p: Player, raw: unknown): void {
  const now = Date.now();
  if (now - p.lastChatAt < 1000) return; // anti-spam
  const text = sanitizeChat(raw);
  if (!text) return;
  p.lastChatAt = now;
  broadcast({ t: 'chat', from: p.id, name: p.name, text, at: now });
}

// ---------------------------------------------------------------------------
// Progression
// ---------------------------------------------------------------------------
function awardPlayerXp(p: Player, gain: number): void {
  const before = p.level;
  const next = awardXp(p.level, p.xp, gain);
  p.level = next.level;
  p.xp = next.xp;
  if (next.level > before) {
    p.maxHp = maxHpForLevel(p.level);
    p.hp = p.maxHp;
    send(p.ws, { t: 'toast', kind: 'level', text: `Niveau ${p.level} atteint ! PV maximum ${p.maxHp}.` });
  }
}

function awardBossXp(tier: number, contributors: Record<string, number>): { id: string; xp: number; level: number; leveledUp: boolean }[] {
  const rewards: { id: string; xp: number; level: number; leveledUp: boolean }[] = [];
  const gain = xpReward(tier);
  for (const [id, damage] of Object.entries(contributors)) {
    if (damage <= 0) continue;
    const p = players.get(id);
    if (!p) continue;
    const before = p.level;
    awardPlayerXp(p, gain);
    rewards.push({ id, xp: gain, level: p.level, leveledUp: p.level > before });
  }
  return rewards;
}

/** Exploration : marque la cellule sous le joueur, déverrouille la suite si la chaîne est explorée. */
function discoverPlayer(p: Player): void {
  if (discoverAt(EXPLORE_GRID, p.explored, p.x, p.z) < 0) return;
  const unlocked = unlockedZones(EXPLORE_GRID, p.explored);
  if (unlocked.length === p.unlocked.length) return;
  const fresh = unlocked.filter((id) => !p.unlocked.includes(id));
  p.unlocked = unlocked;
  for (const id of fresh) {
    const z = ZONES.find((zn) => zn.id === id);
    if (z) send(p.ws, { t: 'toast', kind: 'quest', text: `Nouvelle zone : ${z.name} (niveaux ${z.levelMin} à ${z.levelMax}).` });
  }
  send(p.ws, { t: 'progress', progress: progressOf(p) });
}

function progressOf(p: Player): PlayerProgress {
  return { gold: p.gold, items: { ...p.items }, quests: p.quests.map((q) => ({ id: q.id, progress: [...q.progress], acceptedAt: q.acceptedAt, completedAt: q.completedAt })), unlocked: p.unlocked };
}

function sendProgress(p: Player): void {
  send(p.ws, { t: 'progress', progress: progressOf(p) });
}

// ---------------------------------------------------------------------------
// Vues & helpers
// ---------------------------------------------------------------------------
function mobsView(): MobView[] {
  return [...mobs.values()]
    .filter((m) => m.state !== 'dead')
    .map((m) => ({ id: m.id, type: m.type, x: round2(m.x), z: round2(m.z), hp: Math.round(m.hp), maxHp: m.maxHp, level: m.level, state: m.state }));
}

function catalog(): NonNullable<Extract<ServerToClient, { t: 'welcome' }>['catalog']> {
  return {
    quests: QUESTS.map((q) => ({
      id: q.id, title: q.title, summary: q.summary, giver: q.giver, turnIn: q.turnIn,
      objectives: q.objectives.map((o) => ({ kind: o.kind, target: o.target, count: o.count, label: o.label })),
      rewards: { xp: q.rewards.xp, gold: q.rewards.gold, items: q.rewards.items },
      requires: q.requires, minLevel: q.minLevel, zone: q.zone,
    })),
    items: Object.values(ITEMS).map((i) => ({ id: i.id, name: i.name, icon: i.icon, description: i.description })),
    npcs: NPCS.map((n) => ({ id: n.id, name: n.name, role: n.role, x: n.x, z: n.z, greeting: n.greeting, zone: n.zone })),
    mobs: Object.values(MOB_TYPES).map((m) => ({ type: m.type, name: m.name, level: m.level, maxHp: m.maxHp })),
    zones: ZONES.map((z) => ({ id: z.id, name: z.name, description: z.description, levelMin: z.levelMin, levelMax: z.levelMax, poly: z.poly, from: z.from, mobs: z.spawns.map((s) => ({ type: s.type, name: mobType(s.type).name, level: mobType(s.type).level })) })),
    shops: Object.entries({ 'npc-marchande': [{ item: 'potion-soin', price: 12 }] }).map(([npc, items]) => ({ npc, items })),
    village: { x: VILLAGE_CENTER.x, z: VILLAGE_CENTER.z, safeRadius: VILLAGE_SAFE_RADIUS },
  };
}

function snapshot(): ServerPlayer[] { return [...players.values()].map(pub); }

function pub(p: Player): ServerPlayer {
  return {
    id: p.id, name: p.name, x: round2(p.x), z: round2(p.z), rot: p.rot, ackSeq: p.ackSeq,
    hp: Math.round(p.hp), maxHp: p.maxHp, level: p.level, xp: p.xp, xpToNext: xpToNext(p.level),
    iframesUntil: p.iframesUntil, dead: p.deadUntil > 0, respawnIn: Math.max(0, p.deadUntil - Date.now()),
    bot: p.brain ? true : undefined,
    deaths: p.brain ? p.brain.stats.deaths : undefined, // décès du bot (humain : absent)
  };
}

/** Réapparition serveur : PV max, pleine invulnérabilité de sortie, AU CENTRE DU VILLAGE. */
function respawn(p: Player, now: number): void {
  p.hp = p.maxHp;
  p.deadUntil = 0;
  p.iframesUntil = now + 1500;
  p.lastDamagedAt = now;
  p.readyAt = { basic: 0, skill: 0, dodge: 0 };
  p.input.dx = 0; p.input.dz = 0;
  p.x = VILLAGE_CENTER.x;
  p.z = VILLAGE_CENTER.z;
}

function bossView(): import('./protocol.js').ServerBoss {
  const b = ensureBoss();
  const { lastAttack, strike, ...rest } = b;
  void lastAttack;
  return { ...rest, windupIn: strike ? Math.max(0, strike.at - Date.now()) : 0, windupRadius: strike ? strike.radius : 0, windupX: strike ? strike.x : 0, windupZ: strike ? strike.z : 0 };
}

function updateBoss(dt: number): void {
  const b = ensureBoss();
  if (b.hp <= 0 || players.size === 0) return;
  const now = Date.now();
  if (b.strike) {
    if (now < b.strike.at) { b.state = 'windup'; return; }
    const strike = b.strike;
    b.strike = null;
    b.state = 'aggro';
    for (const p of players.values()) {
      if (!hitsAtImpact({ x: p.x, z: p.z, iframesUntil: p.iframesUntil, hp: p.hp }, strike, now)) continue;
      const ev = damagePlayer(p, strike.damage, 'boss', p.x, p.z, 'boss', now);
      if (ev) broadcast({ t: 'damage', events: [ev] });
    }
    return;
  }
  let best: Player | null = null; let bestD = Infinity;
  for (const p of players.values()) { if (p.deadUntil > 0) continue; const d = dist(p.x, p.z, b.x, b.z); if (d < bestD) { bestD = d; best = p; } }
  b.state = best && bestD < b.range * 4 ? 'aggro' : 'idle';
  if (!best) return;
  const speed = 2.2 * dt; const d = bestD || 1;
  if (bestD > b.range) { b.x += ((best.x - b.x) / d) * speed; b.z += ((best.z - b.z) / d) * speed; }
  if (bestD <= b.range + 0.3 && canStartStrike(now, b.lastAttack)) {
    b.lastAttack = now;
    b.strike = { at: now + BOSS_WINDUP_MS, x: best.x, z: best.z, radius: b.range + 0.6, damage: b.damage };
    b.state = 'windup';
  }
}

function damageEvent(attacker: string, target: string, amount: number, crit: boolean, ability: DamageEvent['ability'], x: number, z: number): DamageEvent {
  return { attacker, target, amount, crit, ability, x: round2(x), z: round2(z) };
}

function send(ws: WebSocket | undefined, msg: ServerToClient): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(msg: ServerToClient, except?: WebSocket): void {
  const data = JSON.stringify(msg);
  for (const p of players.values()) if (p.ws && p.ws !== except && p.ws.readyState === WebSocket.OPEN) p.ws.send(data);
}

function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return 'Joueur';
  const cleaned = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_NAME);
  return cleaned.length > 0 ? cleaned : 'Joueur';
}
function sanitizeChat(text: unknown): string {
  if (typeof text !== 'string') return '';
  return text.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
}
function round2(v: number): number { return Math.round(v * 100) / 100; }

function shutdown(): void {
  for (const p of players.values()) { try { p.ws?.close(); } catch { /* noop */ } }
  wss.close(() => http.close(() => process.exit(0)));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Publication périodique des stats des bots (même sans workflow : logs + endpoint HTTP).
setInterval(publishBotLog, 60_000).unref();
