// Session de playtest bots : des bots HABITANTS vivent dans le serveur (BOTS_IN_GAME,
// persistants, visibles par les joueurs) et ce script pilote EN PLUS des bots clients
// via le protocole WS réel. Il collecte le rapport des bots habitants (GET /bots/report),
// détecte des anomalies et écrit TOUJOURS un rapport (summary.json + events.jsonl),
// même si la session échoue, pour alimenter le triage AI.
//
// Usage :
//   node scripts/bots/run.mjs                       # démarre le serveur Node local
//   WS_URL=wss://… node scripts/bots/run.mjs        # se branche sur un serveur existant (pas de spawn)
// Env : PORT (2567), BOT_COUNT (3), BOT_DURATION_MS (600000), REPORT_DIR,
//       WS_URL, BOTS_IN_GAME (2 quand le serveur est lancé par ce script).
// worldRadius reçu du serveur via welcome (défaut 100, miroir de server/src/movement.ts).
// Mobs : rayon euclidien ≤ 97 (MOB_WORLD_RADIUS, miroir de server/src/mobs.ts).
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { buildTriageDigest, evaluateTriageNeed, normalizeAnomalies } from './triage-helper.mjs';
import { DEFAULT_WORLD_RADIUS, isMobOutOfBounds, playerOutOfBoundsAxes, resolveWorldRadius } from './world-bounds.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.PORT ?? 2567);
const EXTERNAL = Boolean(process.env.WS_URL);
const WS_URL = process.env.WS_URL ?? `ws://127.0.0.1:${PORT}`;
const BOT_COUNT = Math.max(1, Math.min(12, Number(process.env.BOT_COUNT ?? 3)));
const DURATION_MS = Math.max(5000, Number(process.env.BOT_DURATION_MS ?? 10 * 60 * 1000));
const BOTS_IN_GAME = Math.max(0, Math.min(6, Number(process.env.BOTS_IN_GAME ?? 2)));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const reportDir = resolve(root, process.env.REPORT_DIR ?? `bot-reports/${stamp}`);
const reportName = basename(reportDir);
mkdirSync(reportDir, { recursive: true });
const eventsPath = resolve(reportDir, 'events.jsonl');
writeFileSync(eventsPath, '');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function logEvent(bot, type, data = {}) {
  appendFileSync(eventsPath, JSON.stringify({ t: new Date().toISOString(), bot, type, ...data }) + '\n');
}

/** URL du rapport des bots habitants, déduite de WS_URL. */
function reportUrl() {
  try {
    const u = new URL(WS_URL);
    const proto = u.protocol === 'wss:' ? 'https:' : 'http:';
    return `${proto}//${u.host}/bots/report`;
  } catch { return `http://127.0.0.1:${PORT}/bots/report`; }
}

async function fetchInGameReport() {
  try {
    const res = await fetch(reportUrl(), { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

// ---------- détection d'anomalies (partagée, dédupliquée) ----------
const anomalies = [];
const seenAnomalies = new Map();
function anomaly(type, detail, ctx = {}) {
  const sig = `${type}:${detail}`;
  const now = Date.now();
  if (now - (seenAnomalies.get(sig) ?? 0) < 30000) return;
  seenAnomalies.set(sig, now);
  const entry = { type, detail, at: new Date(now).toISOString(), ...ctx };
  anomalies.push(entry);
  logEvent('system', 'anomaly', entry);
}

/** Un bug dans un gestionnaire de bot devient une anomalie avec sa pile : la session continue et le rapport est écrit. */
function guard(bot, fn) {
  try { fn(); } catch (e) { anomaly('bot_handler_crash', String(e?.stack ?? e).slice(0, 300), { bot }); }
}

// --- Suivi progression XP boss ---
let bossDefeatedCount = 0;
let anyBotLeveledFromBoss = false;
const bossDefeatedBotState = new Map(); // botName -> { initialLevel, initialXp, leveledUp, levelAfter, xpAfter }
const BOSS_XP_ANOMALY_THRESHOLD = 10; // après N boss, quelqu'un devrait avoir level-up

let lastServerTime = null;
function checkState(msg, botName, worldRadius = DEFAULT_WORLD_RADIUS) {
  const ctx = { bot: botName, tick: msg.tick };
  // worldRadius du bot (reçu via welcome, défaut 100 = miroir de movement.ts).
  const radius = resolveWorldRadius(worldRadius);
  if (typeof msg.tick !== 'number') anomaly('tick_missing', 'state sans tick', ctx);
  if (typeof msg.serverTime === 'number') {
    if (lastServerTime !== null && msg.serverTime < lastServerTime - 500) anomaly('server_time_regression', `serverTime ${lastServerTime} -> ${msg.serverTime}`, ctx);
    lastServerTime = msg.serverTime;
  }
  for (const p of msg.players ?? []) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) anomaly('pos_nan', `joueur ${p.id} position non finie`, { ...ctx, player: p.id });
    // Contrôle par axe, conforme à clampWorld (server/src/movement.ts) : |x| > R+1 / |z| > R+1.
    for (const axis of playerOutOfBoundsAxes(p, radius)) {
      anomaly('out_of_bounds', `joueur ${p.id} ${axis}=${p[axis]}`, { ...ctx, player: p.id });
    }
    if (p.hp !== undefined && p.maxHp !== undefined) {
      if (p.hp > p.maxHp) anomaly('hp_above_max', `joueur ${p.id} hp ${p.hp} > maxHp ${p.maxHp}`, { ...ctx, player: p.id });
      if (p.hp < 0) anomaly('hp_negative', `joueur ${p.id} hp ${p.hp}`, { ...ctx, player: p.id });
    }
    if (p.dead === true && p.hp !== 0) anomaly('dead_with_hp', `joueur ${p.id} mort avec ${p.hp} PV`, { ...ctx, player: p.id });
    if (p.dead === false && (p.respawnIn ?? 0) > 0) anomaly('alive_with_respawn', `joueur ${p.id} vivant avec respawnIn ${p.respawnIn}`, { ...ctx, player: p.id });
    if (!Number.isFinite(p.rot)) anomaly('rot_nan', `joueur ${p.id} rot non finie`, { ...ctx, player: p.id });
  }
  for (const m of msg.mobs ?? []) {
    const r = Math.hypot(m.x, m.z);
    if (!Number.isFinite(m.x) || !Number.isFinite(m.z)) anomaly('mob_pos_nan', `mob ${m.id} position non finie`, ctx);
    // Mobs : contrôle euclidien contre MOB_WORLD_RADIUS (97, miroir de server/src/mobs.ts).
    // Un contrôle par axe à 100 laisserait passer un mob hors disque à (95, 55).
    else if (isMobOutOfBounds(m)) anomaly('mob_out_of_bounds', `mob ${m.id} (${m.x},${m.z}) hypot=${r.toFixed(2)}`, ctx);
    else if (r < 12) anomaly('mob_in_village', `mob ${m.id} à ${r.toFixed(1)} u du centre`, ctx);
    if (m.hp < 0 || m.hp > m.maxHp) anomaly('mob_hp_invalid', `mob ${m.id} ${m.hp}/${m.maxHp}`, ctx);
    if (m.state === 'dead' && m.hp !== 0) anomaly('dead_mob_with_hp', `mob ${m.id} ${m.hp} PV`, ctx);
  }
}

const ABILITIES = new Set(['basic', 'skill', 'dodge', 'boss', 'mob']);
function checkDamage(events, botName) {
  for (const e of events ?? []) {
    const ctx = { bot: botName, attacker: e.attacker, target: e.target, ability: e.ability };
    if (!Number.isFinite(e.amount) || e.amount <= 0) anomaly('damage_amount_invalid', `amount=${e.amount}`, ctx);
    if (!ABILITIES.has(e.ability)) anomaly('damage_ability_unknown', `ability=${e.ability}`, ctx);
    if (!Number.isFinite(e.x) || !Number.isFinite(e.z)) anomaly('damage_pos_invalid', `x=${e.x} z=${e.z}`, ctx);
  }
}

// ---------- bot client ----------
const CHAT_LINES = [
  'Salut ! Des sangliers à chasser par ici ?',
  'Je cherche le chasseur du village, quelqu’un sait où il est ?',
  'Les bots habitants sont en jeu, c’est vivant aujourd’hui !',
  'Il me manque des défenses de sanglier…',
];

class Bot {
  constructor(index) {
    this.index = index;
    this.name = `CI-Bot-${index + 1}`;
    this.ws = null;
    this.connected = false;
    this.everConnected = false;
    this.reconnects = 0;
    this.closedByUs = false;
    this.seq = 0;
    this.lastAckSeq = 0;
    this.id = null;
    this.me = null;
    this.mobs = [];
    this.boss = null;
    this.catalog = null;
    this.progress = null;
    this.sawMobs = false;
    this.spawnChecked = false;
    this.sanitizationProbed = false;
    this.readyAt = { basic: 0, skill: 0, dodge: 0 };
    this.nextQuestAt = 0;
    this.nextPotionAt = 0;
    this.nextShopAt = 0;
    this.nextPingAt = Date.now() + 1000 + index * 300;
    this.nextChatAt = Date.now() + 4000 + index * 3000;
    this.lastPos = null;
    this.deadAt = 0;
    this.pingSamples = [];
    this.stats = {
      kills: 0, questsAccepted: 0, questsDone: 0, deaths: 0, respawns: 0, potions: 0, shopBuys: 0,
      damageDealt: 0, damageTaken: 0, distance: 0, casts: { basic: 0, skill: 0, dodge: 0 }, reconnects: 0,
      wsErrors: 0,
    };
    this.wasDead = false;
    this.questDoneIds = new Set();
    // worldRadius reçu du serveur via welcome (repli 100 avant le welcome).
    this.worldRadius = DEFAULT_WORLD_RADIUS;
    // Dodge global cooldown: après N esquives, le bot doit attendre avant de pouvoir esquiver à nouveau.
    // Cela évite qu'un bot ne puisse pas esquiver en continu quand ses PV sont faibles (problème #47).
    this.dodgeCount = 0;
    this.nextDodgeGlobalAt = 0;
  }

  get url() { return WS_URL; }

  connect() {
    return new Promise((resolvePromise, reject) => {
      this.closedByUs = false;
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = setTimeout(() => { try { ws.close(); } catch { /* noop */ } reject(new Error('timeout de connexion')); }, 8000);
      ws.on('open', () => {
        clearTimeout(timer);
        this.connected = true;
        this.everConnected = true;
        ws.send(JSON.stringify({ t: 'hello', name: this.name }));
        this.iv = setInterval(() => guard(this.name, () => this.tick()), 50);
        resolvePromise();
      });
      ws.on('error', (e) => {
        clearTimeout(timer);
        this.stats.wsErrors += 1;
        if (!this.connected) reject(e);
      });
      ws.on('message', (d) => guard(this.name, () => this.onMessage(d)));
      ws.on('close', () => {
        clearTimeout(timer);
        this.connected = false;
        clearInterval(this.iv);
        if (this.closedByUs) return;
        // Persistance : on se reconnecte (backoff) tant que la session tourne.
        if (!sessionOver) {
          this.reconnects += 1;
          this.stats.reconnects += 1;
          logEvent(this.name, 'reconnect', { attempt: this.reconnects });
          setTimeout(() => { if (!sessionOver) this.connect().catch(() => {}); }, Math.min(1000 * this.reconnects, 8000));
        }
      });
    });
  }

  send(msg) { if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg)); }

  cast(ability, now) {
    const cd = ability === 'skill' ? 4200 : ability === 'dodge' ? 1600 : 520;
    if (now < this.readyAt[ability]) return false;
    if (ability === 'dodge') {
      this.dodgeCount += 1;
      // Après 3 esquives, le bot entre en cooldown global avant de pouvoir esquiver à nouveau.
      if (this.dodgeCount >= 3 && now < this.nextDodgeGlobalAt) {
        // Consomme quand même le cooldown classique pour ne pas sauter le cast,
        // mais le prochain cast d'esquive sera bloqué par la vérification dans decide().
        this.readyAt[ability] = now + cd;
        this.stats.casts[ability] += 1;
        return true;
      }
      if (this.dodgeCount >= 3) {
        this.nextDodgeGlobalAt = now + 8_000; // 8 s de cooldown global après 3 esquives
        this.dodgeCount = 0;
      }
    }
    this.readyAt[ability] = now + cd;
    this.send({ t: 'attack', ability });
    this.stats.casts[ability] += 1;
    return true;
  }

  nearestMob() {
    if (!this.me || this.mobs.length === 0) return null;
    let best = null, bestD = Infinity;
    for (const m of this.mobs) {
      if (m.state === 'dead' || m.hp <= 0) continue;
      const d = Math.hypot(m.x - this.me.x, m.z - this.me.z);
      if (d < bestD) { bestD = d; best = m; }
    }
    return best ? { mob: best, dist: bestD } : null;
  }

  questView(id) {
    return (this.progress?.quests ?? []).find((q) => q.id === id);
  }

  /** Objectif courant : rendre > accepter > chasser. */
  decide() {
    const me = this.me;
    if (!me || me.dead || !this.catalog) return { move: { dx: 0, dz: 0 } };
    const now = Date.now();
    const hpRatio = me.maxHp > 0 ? me.hp / me.maxHp : 1;

    // Survie : potion, sinon repli vers le centre du village (zone sûre).
    if (hpRatio < 0.45) {
      if ((this.progress?.items?.['potion-soin'] ?? 0) > 0 && now >= this.nextPotionAt) {
        this.nextPotionAt = now + 2500;
        this.send({ t: 'use', item: 'potion-soin' });
        this.stats.potions += 1;
      } else {
        return { move: dirTo(me, { x: 0, z: 0 }) };
      }
    }

    const npcs = this.catalog.npcs ?? [];
    const active = (this.progress?.quests ?? []).filter((q) => q.completedAt === undefined);
    // 1) Quête prête à rendre.
    for (const st of active) {
      const def = this.catalog.quests.find((q) => q.id === st.id);
      if (!def) continue;
      const objectivesDone = def.objectives.every((o, i) => (o.kind === 'kill' ? (st.progress[i] ?? 0) : (this.progress.items?.[o.target] ?? 0)) >= o.count);
      if (!objectivesDone) continue;
      const npc = npcs.find((n) => n.id === def.turnIn);
      if (!npc) continue;
      if (Math.hypot(npc.x - me.x, npc.z - me.z) < 3.4) {
        if (now >= this.nextQuestAt) { this.nextQuestAt = now + 1200; this.send({ t: 'quest', action: 'turnin', id: def.id, npc: npc.id }); }
        return { move: { dx: 0, dz: 0 } };
      }
      return { move: dirTo(me, npc) };
    }
    // 2) Quête disponible à accepter.
    for (const def of this.catalog.quests ?? []) {
      if ((this.progress?.quests ?? []).some((q) => q.id === def.id)) continue;
      if ((def.requires ?? []).some((r) => !(this.progress?.quests ?? []).some((q) => q.id === r && q.completedAt !== undefined))) continue;
      if ((def.minLevel ?? 1) > (me.level ?? 1)) continue;
      const npc = npcs.find((n) => n.id === def.giver);
      if (!npc) continue;
      if (Math.hypot(npc.x - me.x, npc.z - me.z) < 3.4) {
        if (now >= this.nextQuestAt) { this.nextQuestAt = now + 1200; this.send({ t: 'quest', action: 'accept', id: def.id, npc: npc.id }); }
        return { move: { dx: 0, dz: 0 } };
      }
      return { move: dirTo(me, npc) };
    }
    // 2bis) Achat boutique (exerce l'endpoint shop quand potion basse et or >= 12).
    if ((this.progress?.items?.['potion-soin'] ?? 0) < 2 && (this.progress?.gold ?? 0) >= 12 && now >= this.nextShopAt) {
      const shop = (this.catalog.shops ?? []).find((s) => s.items?.some((it) => it.item === 'potion-soin' && (this.progress?.gold ?? 0) >= it.price));
      const npc = shop ? npcs.find((n) => n.id === shop.npc) : null;
      if (npc) {
        if (Math.hypot(npc.x - me.x, npc.z - me.z) < 3.4) {
          this.nextShopAt = now + 20_000;
          this.send({ t: 'shop', item: 'potion-soin', npc: npc.id });
          this.stats.shopBuys += 1;
          return { move: { dx: 0, dz: 0 } };
        }
        return { move: dirTo(me, npc) };
      }
    }
    // 3) Chasse (mobs puis boss éventuel).
    const near = this.nearestMob();
    if (!near && this.boss && this.boss.hp > 0) {
      const db = Math.hypot(this.boss.x - me.x, this.boss.z - me.z);
      if ((this.boss.windupIn ?? 0) > 0 && (this.boss.windupIn ?? 0) < 900 && db < 5) {
        this.cast('dodge', now);
        return { move: dirTo(this.boss, me) };
      }
      if (db > 3.0) return { move: dirTo(me, this.boss) };
      if (now >= this.readyAt.skill) this.cast('skill', now);
      else this.cast('basic', now);
      return { move: { dx: 0, dz: 0 } };
    }
    if (!near) return { move: dirTo(me, { x: 0, z: 0 }) };
    const { mob, dist } = near;
    if (dist > 2.4) return { move: dirTo(me, mob) };
    if (hpRatio < 0.6 && now >= this.nextDodgeGlobalAt) this.cast('dodge', now);
    if (now >= this.readyAt.skill) this.cast('skill', now);
    else this.cast('basic', now);
    return { move: { dx: 0, dz: 0 } };
  }

  tick() {
    if (!this.connected || !this.me) return;
    const now = Date.now();
    // Sonde unique de sanitisation côté serveur (NaN + valeur hors bornes).
    if (this.index === 0 && !this.sanitizationProbed && this.seq >= 5) {
      this.sanitizationProbed = true;
      this.send({ t: 'input', dx: Number.NaN, dz: 999, seq: ++this.seq });
      return;
    }
    const action = this.decide();
    this.send({ t: 'input', dx: action.move.dx, dz: action.move.dz, seq: ++this.seq });
    if (now >= this.nextPingAt) {
      this.nextPingAt = now + 5000;
      this.send({ t: 'ping', ts: now });
    }
    if (now >= this.nextChatAt && this.progress) {
      this.nextChatAt = now + 60000 + Math.random() * 60000;
      this.send({ t: 'chat', text: CHAT_LINES[this.index % CHAT_LINES.length] });
    }
  }

  onMessage(d) {
    let m;
    try { m = JSON.parse(d.toString()); } catch { return; }

    if (m.t === 'welcome') {
      this.id = m.id;
      this.catalog = m.catalog ?? null;
      this.progress = m.me ?? null;
      if (m.mobs) this.mobs = m.mobs;
      // worldRadius autoritatif du serveur (miroir de server/src/movement.ts WORLD_RADIUS = 100).
      this.worldRadius = resolveWorldRadius(m.worldRadius, this.worldRadius);
      logEvent(this.name, 'welcome', { id: this.id, quests: this.catalog?.quests?.length ?? 0, worldRadius: this.worldRadius });
      return;
    }
    if (m.t === 'progress') {
      this.progress = m.progress;
      for (const q of m.progress.quests ?? []) {
        if (q.completedAt !== undefined && !this.questDoneIds.has(q.id)) {
          this.questDoneIds.add(q.id);
          this.stats.questsDone += 1;
          logEvent(this.name, 'quest_done', { quest: q.id });
        }
      }
      return;
    }
    if (m.t === 'toast') {
      if (m.text.includes('Quête acceptée')) this.stats.questsAccepted += 1;
      if (m.text.includes('vaincu')) this.stats.kills += 1;
      return;
    }
    if (m.t === 'pong') {
      const rtt = Math.max(0, Date.now() - Number(m.ts ?? Date.now()));
      if (Number.isFinite(rtt) && rtt < 30_000) {
        this.pingSamples.push(rtt);
        if (rtt > 2000) anomaly('ping_spike', `${this.name} pong RTT=${rtt}ms`, { bot: this.name });
      }
      return;
    }
    if (m.t === 'bossDefeated') {
      // 1) Logger rewards + level/xp dans l'événement
      logEvent(this.name, 'boss_defeated', { tier: m.tier, rewards: m.rewards });

      // 2) Suivre les changements de niveau par contributeur
      const leaderboardIds = new Set(m.leaderboard?.map((e) => e.id) ?? []);
      const rewardedIds = new Set(m.rewards?.map((r) => r.id) ?? []);
      const missingFromRewards = [...leaderboardIds].filter((id) => !rewardedIds.has(id));
      if (missingFromRewards.length > 0) {
        anomaly(
          'leaderboard_not_in_rewards',
          `Contributeurs leaderboard absent(s) des rewards: ${missingFromRewards.join(', ')}`,
          {
            bossKills: bossDefeatedCount + 1,
            leaderboard: m.leaderboard?.map((e) => e.id) ?? [],
            rewarded: m.rewards?.map((r) => r.id) ?? [],
          }
        );
      }

      // 3) Mise à jour du tracking par bot
      for (const r of m.rewards ?? []) {
        const bot = bots.find((b) => b.name === r.id);
        if (!bot) continue;

        const prev = bossDefeatedBotState.get(r.id) ?? {
          initialLevel: bot.me?.level ?? 1,
          initialXp: bot.me?.xp ?? 0,
          leveledUp: false,
          levelAfter: null,
          xpAfter: null,
        };

        if (r.leveledUp && !prev.leveledUp) {
          prev.leveledUp = true;
          anyBotLeveledFromBoss = true;
          anomaly(
            'boss_xp_gain',
            `${bot.name} a gagné le niveau ${r.level} après un boss (tier ${m.tier})`,
            {
              bot: bot.name,
              tier: m.tier,
              newLevel: r.level,
              xpGained: r.xp,
            }
          );
        }

        // Mettre à jour le niveau/xp du bot si ce boss lui a fait gagner un niveau
        if (r.level != null) {
          bot.me.level = r.level;
          bot.me.xp = r.xp;
        }

        bossDefeatedBotState.set(r.id, {
          initialLevel: prev.initialLevel,
          initialXp: prev.initialXp,
          leveledUp: prev.leveledUp,
          levelAfter: r.level ?? prev.levelAfter,
          xpAfter: r.xp ?? prev.xpAfter,
        });
      }

      // 4) anomalie si après N boss vaincus aucun bot n'a gagné de niveau
      bossDefeatedCount += 1;
      if (bossDefeatedCount >= BOSS_XP_ANOMALY_THRESHOLD && !anyBotLeveledFromBoss) {
        anomaly(
          'no_boss_xp_progression',
          `Après ${bossDefeatedCount} boss vaincus, aucun bot n'a gagné de niveau — vérification awardXp / awardBossXp peut être cassé`,
          { bossKills: bossDefeatedCount, anyBotLeveledFromBoss }
        );
      }

      return;
    }
    if (m.t === 'chat') return;
    if (m.t === 'damage') {
      checkDamage(m.events, this.name);
      for (const e of m.events ?? []) {
        if (e.attacker === this.id) this.stats.damageDealt += e.amount;
        if (e.target === this.id) this.stats.damageTaken += e.amount;
      }
      return;
    }
    if (m.t !== 'state') return;

    checkState(m, this.name, this.worldRadius);
    const self = m.players.find((p) => p.id === this.id);
    if (!self) { anomaly('self_missing', 'joueur absent de state.players', { bot: this.name, tick: m.tick }); return; }
    if (!this.spawnChecked) {
      this.spawnChecked = true;
      const village = this.catalog?.village ?? { x: 0, z: 0 };
      if (Math.hypot(self.x - village.x, self.z - village.z) > 2) anomaly('spawn_off_center', `apparition à (${self.x},${self.z}) au lieu du village`, { bot: this.name });
    }
    this.me = self;
    if (typeof self.ackSeq === 'number') {
      if (self.ackSeq < this.lastAckSeq) anomaly('ack_seq_regression', `${this.name} ackSeq ${this.lastAckSeq} -> ${self.ackSeq}`, { bot: this.name, tick: m.tick });
      this.lastAckSeq = self.ackSeq;
    }
    if (m.boss !== undefined) this.boss = m.boss;
    if (Array.isArray(m.mobs)) { this.mobs = m.mobs; this.sawMobs = true; }
    if (this.lastPos) this.stats.distance += Math.hypot(self.x - this.lastPos.x, self.z - this.lastPos.z);
    this.lastPos = { x: self.x, z: self.z };
    if (self.dead === true && !this.wasDead) { this.wasDead = true; this.deadAt = Date.now(); this.stats.deaths += 1; logEvent(this.name, 'death', { tick: m.tick }); }
    if (self.dead === false && this.wasDead) {
      this.wasDead = false;
      this.stats.respawns += 1;
      if (this.deadAt > 0 && Date.now() - this.deadAt > 9000) anomaly('respawn_slow', `${this.name} réapparu en ${Date.now() - this.deadAt}ms`, { bot: this.name });
      logEvent(this.name, 'respawn', { tick: m.tick });
    }
  }

  close() { this.closedByUs = true; try { clearInterval(this.iv); this.ws?.close(); } catch { /* noop */ } }
}

function dirTo(from, to) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  if (len < 0.001) return { dx: 0, dz: 0 };
  return { dx: dx / len, dz: dz / len };
}

// ---------- session ----------
let sessionOver = false;
let srv = null;
let srvExited = false;
let status = 'ok';
let fatal = null;
const bots = [];
const startedAt = Date.now();

function killServer() { try { srv?.kill('SIGTERM'); } catch { /* noop */ } }
process.on('exit', killServer);
process.on('SIGINT', () => { killServer(); process.exit(130); });
// Sans ce gestionnaire, le processus mourait avant le `finally` : aucun rapport, aucune pile.
process.on('uncaughtException', (e) => { status = 'error'; fatal ??= String(e?.stack ?? e); process.exitCode = 1; });

async function waitServer(timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && !srvExited) {
    const ok = await new Promise((res) => {
      const probe = new WebSocket(WS_URL);
      const done = (v) => { try { probe.close(); } catch { /* noop */ } res(v); };
      probe.on('open', () => done(true));
      probe.on('error', () => done(false));
      setTimeout(() => done(false), 1000);
    });
    if (ok) return true;
    await delay(250);
  }
  return false;
}

async function main() {
  if (!EXTERNAL) {
    const distIndex = resolve(root, 'server/dist/index.js');
    if (!existsSync(distIndex)) throw new Error("server/dist/index.js absent : lancer `npm run build -w server` d'abord.");
    srv = spawn('node', [distIndex], {
      cwd: root,
      env: { ...process.env, PORT: String(PORT), BOTS_IN_GAME: String(BOTS_IN_GAME) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    srv.stdout.on('data', (d) => process.stdout.write(`[srv] ${d}`));
    srv.stderr.on('data', (d) => process.stderr.write(`[srv] ${d}`));
    srv.on('exit', () => { srvExited = true; });
    if (!(await waitServer())) throw new Error('serveur injoignable au démarrage');
  } else if (!(await waitServer(5000))) {
    throw new Error(`serveur externe injoignable : ${WS_URL}`);
  }

  logEvent('system', 'session_start', { bots: BOT_COUNT, durationMs: DURATION_MS, wsUrl: WS_URL, external: EXTERNAL, botsInGame: EXTERNAL ? 'inconnu' : BOTS_IN_GAME });

  for (let i = 0; i < BOT_COUNT; i += 1) {
    const bot = new Bot(i);
    bots.push(bot);
    // Reconnexion initiale bornée : un serveur qui démarre lentement ne fait pas perdre le bot.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { await bot.connect(); logEvent(bot.name, 'connected'); break; }
      catch (e) { logEvent(bot.name, 'connect_failed', { error: String(e), attempt }); await delay(500 * (attempt + 1)); }
    }
    await delay(250);
  }

  const endAt = Date.now() + DURATION_MS;
  while (Date.now() < endAt && !srvExited && !fatal) await delay(500);
}

try {
  await main();
} catch (e) {
  status = 'error';
  fatal = String(e?.stack ?? e);
} finally {
  if (fatal) logEvent('system', 'session_error', { error: fatal });
  sessionOver = true;
  const botStats = bots.map((b) => ({
    name: b.name,
    connected: b.everConnected,
    connectedAtEnd: b.connected,
    pingSamples: b.pingSamples.length,
    pingAvgMs: b.pingSamples.length > 0 ? Math.round(b.pingSamples.reduce((s, v) => s + v, 0) / b.pingSamples.length) : null,
    pingMaxMs: b.pingSamples.length > 0 ? Math.max(...b.pingSamples) : null,
    level: b.me?.level ?? 1,
    xp: b.me?.xp ?? 0,
    xpToNext: b.me?.xpToNext,
    ...b.stats,
  }));
  const botsConnected = bots.filter((b) => b.everConnected).length;
  for (const b of bots) b.close();
  await delay(300);

  // Rapport des bots HABITANTS (ils vivent dans le serveur : persistence hors workflow).
  const inGame = await fetchInGameReport();
  if (!inGame) {
    anomaly('ingame_report_missing', `GET ${reportUrl()} injoignable ou vide`);
  } else {
    for (const a of inGame.anomalies ?? []) anomaly(`ingame:${a.type}`, a.detail ?? '', { bot: a.bot, severity: a.severity, category: a.category });
    if (!EXTERNAL && BOTS_IN_GAME > 0 && (inGame.bots ?? []).length === 0) anomaly('ingame_bots_absent', 'aucun bot habitant dans le rapport serveur');
    if (EXTERNAL && (inGame.bots ?? []).length === 0) anomaly('ingame_bots_absent', 'aucun bot habitant dans le rapport du serveur externe');
  }

  const allPings = bots.flatMap((b) => b.pingSamples);
  const coverage = {
    mobsVisible: bots.some((b) => b.sawMobs),
    questAccepted: bots.some((b) => b.stats.questsAccepted > 0),
    questDone: bots.some((b) => b.stats.questsDone > 0),
    mobKilled: bots.some((b) => b.stats.kills > 0),
    skillUsed: bots.some((b) => b.stats.casts.skill > 0),
    dodgeUsed: inGame?.coverage?.dodgeUsed ?? bots.some((b) => b.stats.casts.dodge > 0),
    shopBought: bots.some((b) => b.stats.shopBuys > 0) || Boolean(inGame?.coverage?.shopUsed),
    damageTaken: bots.some((b) => b.stats.damageTaken > 0),
    potionUsed: inGame?.coverage?.potionUsed ?? bots.some((b) => b.stats.potions > 0),
    pingMeasured: allPings.length > 0,
    bossEngaged: Boolean(inGame?.coverage?.bossEngaged),
    inGameBots: (inGame?.bots ?? []).length > 0,
  };
  const coverageOk = coverage.mobsVisible && coverage.mobKilled && coverage.questAccepted;
  if (!coverageOk) anomaly('coverage_gap', `couverture incomplète : ${JSON.stringify(coverage)}`);

  const normalizedAnomalies = normalizeAnomalies(anomalies);
  const sortedPings = [...allPings].sort((a, b) => a - b);
  const net = sortedPings.length > 0
    ? {
        samples: sortedPings.length,
        avgPingMs: Math.round(sortedPings.reduce((s, v) => s + v, 0) / sortedPings.length),
        p95PingMs: sortedPings[Math.min(sortedPings.length - 1, Math.floor(sortedPings.length * 0.95))],
        maxPingMs: sortedPings[sortedPings.length - 1],
      }
    : null;

  const summary = {
    startedAt: stamp,
    durationMs: Date.now() - startedAt,
    status,
    fatal,
    mode: EXTERNAL ? 'external' : 'local',
    wsUrl: WS_URL,
    botsPlanned: BOT_COUNT,
    botsConnected,
    net,
    coverage: { ...coverage, ok: coverageOk },
    anomalyCount: normalizedAnomalies.length,
    anomalies: normalizedAnomalies,
    inGame: inGame ? {
      at: inGame.at,
      server: inGame.server,
      uptimeMs: inGame.uptimeMs,
      tick: inGame.tick,
      world: inGame.world,
      perf: inGame.perf,
      combat: inGame.combat,
      economy: inGame.economy,
      coverage: inGame.coverage,
      signals: inGame.signals ?? [],
      anomalyCount: (inGame.anomalies ?? []).length,
      bots: inGame.bots,
      anomalies: inGame.anomalies,
    } : null,
    bots: botStats,
  };
  const triageDecision = evaluateTriageNeed(summary);
  summary.needsAiTriage = triageDecision.needsAiTriage;
  summary.triageReasons = triageDecision.reasons;

  writeFileSync(resolve(reportDir, 'summary.json'), JSON.stringify(summary, null, 2));
  writeFileSync(resolve(reportDir, 'triage-digest.md'), buildTriageDigest(summary, reportName));
  logEvent('system', 'session_end', { status, anomalyCount: normalizedAnomalies.length, coverage: summary.coverage });

  killServer();
  console.log(`Session ${status} : ${botsConnected}/${bots.length} bot(s) client, ${inGame?.bots?.length ?? 0} bot(s) habitant, ${normalizedAnomalies.length} anomalie(s) -> ${reportDir}`);
  for (const a of normalizedAnomalies.slice(0, 20)) console.log(`  [${a.severity ?? 'warn'}] [${a.type}] ${a.detail}`);
  // Les anomalies sont des données pour le triage, pas un échec du run.
  process.exitCode = status === 'error' ? 1 : 0;
}
