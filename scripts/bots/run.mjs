// Session de bots headless : spawn le serveur Node buildé, fait jouer N bots
// via le protocole WS réel, enregistre un rapport (summary.json + events.jsonl)
// pour le pipeline AI (triage opencode -> issues).
//
// Usage : node scripts/bots/run.mjs
// Env : PORT (2567), BOT_COUNT (4), BOT_DURATION_MS (900000),
//       REPORT_DIR (bot-reports/<timestamp>), WS_URL (défaut ws://127.0.0.1:PORT)
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.PORT ?? 2567);
const BOT_COUNT = Number(process.env.BOT_COUNT ?? 4);
const DURATION_MS = Number(process.env.BOT_DURATION_MS ?? 10 * 60 * 1000);
const WS_URL = process.env.WS_URL ?? `ws://127.0.0.1:${PORT}`;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const reportDir = resolve(root, process.env.REPORT_DIR ?? `bot-reports/${stamp}`);
mkdirSync(reportDir, { recursive: true });
const eventsPath = resolve(reportDir, 'events.jsonl');

const ATTACK_RANGE = 2.6; // < portée attaque 2.8
const SKILL_RANGE = 6.5; // < portée skill (4.5) + portée boss (3.5) + AoE (2.2)
const SKILL_EVERY_MS = 8000; // cooldown skill 4000 + fenêtre libre pour esquiver
const FLEE_HP_RATIO = 0.35;
const SAMPLE_MS = 2000;
// Miroir de server/src/combat.ts ABILITY. Le serveur autoritaire n'a qu'un seul
// verrou `lastAttack` partagé entre capacités : on respecte donc le cooldown de
// la dernière capacité utilisée (sinon le serveur ignore l'ordre).
const COOLDOWN_MS = { basic: 450, skill: 4000, dodge: 1500 };
const IFRAMES_MS = 450;
const DODGE_LEAD_MS = IFRAMES_MS - 70; // on esquive quand il reste <= ~iframes avant l'impact

function logEvent(bot, type, data = {}) {
  appendFileSync(eventsPath, JSON.stringify({ t: new Date().toISOString(), bot, type, ...data }) + '\n');
}

// ---------- détection d'anomalies (partagée, dédupliquée) ----------
const anomalies = [];
const seenAnomalies = new Map(); // signature -> dernier timestamp
function anomaly(type, detail, ctx = {}) {
  const sig = `${type}:${detail}`;
  const now = Date.now();
  if (now - (seenAnomalies.get(sig) ?? 0) < 30000) return; // 1 alerte / 30 s max par signature
  seenAnomalies.set(sig, now);
  const entry = { type, detail, at: new Date(now).toISOString(), ...ctx };
  anomalies.push(entry);
  logEvent('system', 'anomaly', entry);
}

let lastServerTime = null;

function checkState(msg, botName, worldRadius) {
  const ctx = { bot: botName, tick: msg.tick };
  if (typeof msg.tick !== 'number') anomaly('tick_missing', 'state sans tick', ctx);
  if (typeof msg.serverTime === 'number') {
    if (lastServerTime !== null && msg.serverTime < lastServerTime - 500) {
      anomaly('server_time_regression', `serverTime ${lastServerTime} -> ${msg.serverTime}`, ctx);
    }
    lastServerTime = msg.serverTime;
  }
  for (const p of msg.players ?? []) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) anomaly('pos_nan', `joueur ${p.id} pos non finie`, { ...ctx, player: p.id });
    if (Number.isFinite(p.x) && Math.abs(p.x) > worldRadius + 1) anomaly('out_of_bounds', `joueur ${p.id} x=${p.x}`, { ...ctx, player: p.id });
    if (Number.isFinite(p.z) && Math.abs(p.z) > worldRadius + 1) anomaly('out_of_bounds', `joueur ${p.id} z=${p.z}`, { ...ctx, player: p.id });
    if (p.hp !== undefined && p.maxHp !== undefined) {
      if (p.hp > p.maxHp) anomaly('hp_above_max', `joueur ${p.id} hp ${p.hp} > maxHp ${p.maxHp}`, { ...ctx, player: p.id });
      if (p.hp < 0) anomaly('hp_negative', `joueur ${p.id} hp ${p.hp}`, { ...ctx, player: p.id });
    }
    if (p.dead === true && p.hp !== 0) anomaly('dead_with_hp', `joueur ${p.id} mort avec ${p.hp} PV`, { ...ctx, player: p.id });
    if (p.dead === false && (p.respawnIn ?? 0) > 0) anomaly('alive_with_respawn', `joueur ${p.id} vivant avec respawnIn ${p.respawnIn}`, { ...ctx, player: p.id });
    if (!Number.isFinite(p.rot)) anomaly('rot_nan', `joueur ${p.id} rot non finie`, { ...ctx, player: p.id });
  }
  const b = msg.boss;
  if (b) {
    if (!Number.isFinite(b.x) || !Number.isFinite(b.z)) anomaly('boss_pos_nan', 'boss pos non finie', ctx);
    if (b.hp > b.maxHp) anomaly('boss_hp_above_max', `boss hp ${b.hp} > maxHp ${b.maxHp}`, ctx);
    if (b.hp < 0) anomaly('boss_hp_negative', `boss hp ${b.hp}`, ctx);
    if (b.state === 'windup' && (typeof b.windupIn !== 'number' || b.windupIn <= 0)) {
      anomaly('windup_missing_in', `windup sans windupIn (${b.windupIn})`, ctx);
    }
  }
}

function checkDamage(events, botName) {
  for (const e of events ?? []) {
    const ctx = { bot: botName, attacker: e.attacker, target: e.target, ability: e.ability };
    if (!Number.isFinite(e.amount) || e.amount <= 0) anomaly('damage_amount_invalid', `amount=${e.amount}`, ctx);
    if (!['basic', 'skill', 'dodge', 'boss'].includes(e.ability)) anomaly('damage_ability_unknown', `ability=${e.ability}`, ctx);
    if (typeof e.x !== 'number' || typeof e.z !== 'number' || !Number.isFinite(e.x) || !Number.isFinite(e.z)) {
      anomaly('damage_pos_invalid', `x=${e.x} z=${e.z}`, ctx);
    }
  }
}

// ---------- bot ----------
class Bot {
  constructor(index, url, worldRadius) {
    this.index = index;
    this.name = `Bot-${index}`;
    this.url = url;
    this.worldRadius = worldRadius;
    this.seq = 0;
    this.me = null;
    this.boss = null;
    this.nextAttackAt = 0;
    this.nextSkillAt = 0;
    this.casts = { basic: 0, skill: 0, dodge: 0 };
    this.damageByAbility = { basic: 0, skill: 0, dodge: 0 };
    this.dodgesDuringWindup = 0;
    this.lastSample = 0;
    this.deaths = 0;
    this.respawns = 0;
    this.wasDead = false;
    this.damageDealt = 0;
    this.damageTaken = 0;
    this.distance = 0;
    this.lastPos = null;
    this.minBossHp = Infinity;
    this.connected = false;
    this.ws = null;
  }

  connect() {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(this.url);
      this.ws.on('open', () => {
        this.connected = true;
        this.ws.send(JSON.stringify({ t: 'hello', name: this.name }));
        this.iv = setInterval(() => this.tickInput(), 50);
        res();
      });
      this.ws.on('error', rej);
      this.ws.on('message', (d) => this.onMessage(d));
      this.ws.on('close', () => { this.connected = false; clearInterval(this.iv); });
    });
  }

  tickInput() {
    if (!this.connected) return;
    const dir = this.steer();
    this.ws.send(JSON.stringify({ t: 'input', dx: dir.dx, dz: dir.dz, seq: ++this.seq }));
  }

  cast(ability, now = Date.now()) {
    if (!this.connected || now < this.nextAttackAt) return false;
    this.ws.send(JSON.stringify({ t: 'attack', ability }));
    this.nextAttackAt = now + COOLDOWN_MS[ability];
    this.casts[ability] += 1;
    logEvent(this.name, 'cast', { ability });
    return true;
  }

  steer() {
    const me = this.me, boss = this.boss;
    if (!me || me.dead || !boss || boss.hp <= 0) return { dx: 0, dz: 0 };
    const dx = boss.x - me.x;
    const dz = boss.z - me.z;
    const dist = Math.hypot(dx, dz) || 1;
    const ux = dx / dist, uz = dz / dist;
    const now = Date.now();

    // Télégraphe du boss : esquiver (i-frames) au bon moment, sinon fuir la zone.
    if (boss.state === 'windup' && dist < (boss.windupRadius ?? 3.5) + 0.8) {
      const windupIn = boss.windupIn ?? 0;
      const impactAt = now + windupIn;
      // Le verrou d'attaque doit se libérer avant l'impact pour pouvoir esquiver.
      if (this.nextAttackAt <= impactAt - 100) {
        // On attend le dernier moment (<= i-frames avant l'impact) pour que
        // l'invulnérabilité couvre bien l'impact, sinon on reste dans la zone.
        if (windupIn <= DODGE_LEAD_MS && this.cast('dodge', now)) {
          this.dodgesDuringWindup += 1;
        }
        return { dx: -uz * 0.3, dz: ux * 0.3 };
      }
      return { dx: -ux, dz: -uz };
    }
    // PV bas : fuir vers le centre du monde pour sortir de la zone de danger
    // au lieu de fuir directement opposée au boss (qui pousse vers le bord).
    if ((me.maxHp ?? 1) > 0 && me.hp / me.maxHp < FLEE_HP_RATIO) {
      const centerDx = -me.x;
      const centerDz = -me.z;
      const centerDist = Math.hypot(centerDx, centerDz);
      if (centerDist > 0) {
        return { dx: centerDx / centerDist, dz: centerDz / centerDist };
      }
      return { dx: 0, dz: 0 };
    }
    if (dist > ATTACK_RANGE) {
      // Encore à portée de compétence : l'utiliser en approchant.
      if (dist <= SKILL_RANGE && now >= this.nextSkillAt && this.cast('skill', now)) {
        this.nextSkillAt = now + SKILL_EVERY_MS;
      }
      return { dx: ux, dz: uz };
    }

    // À portée : compétence si due, sinon attaque de base + orbitation lente.
    // Chaque bot obtient une orbite distincte grâce à un décalage de phase
    // index * 2π / BOT_COUNT, afin qu'ils ne convergent pas vers le même point.
    const orbitBaseDx = -uz * 0.6;
    const orbitBaseDz = ux * 0.6;
    const phase = (this.index * 2 * Math.PI) / Math.max(BOT_COUNT, 1);
    const orbitDx = orbitBaseDx * Math.cos(phase) - orbitBaseDz * Math.sin(phase);
    const orbitDz = orbitBaseDx * Math.sin(phase) + orbitBaseDz * Math.cos(phase);
    if (now >= this.nextSkillAt && this.cast('skill', now)) {
      this.nextSkillAt = now + SKILL_EVERY_MS;
    } else {
      this.cast('basic', now);
    }
    return { dx: orbitDx, dz: orbitDz };
  }

  onMessage(d) {
    let m;
    try { m = JSON.parse(d.toString()); } catch { return; }

    if (m.t === 'welcome') { this.id = m.id; if (m.worldRadius) this.worldRadius = m.worldRadius; return; }
    if (m.t === 'damage') {
      checkDamage(m.events, this.name);
      for (const e of m.events ?? []) {
        if (e.attacker === this.id) {
          this.damageDealt += e.amount;
          if (e.ability in this.damageByAbility) this.damageByAbility[e.ability] += e.amount;
          logEvent(this.name, 'damage_dealt', { amount: e.amount, crit: e.crit, target: e.target, ability: e.ability });
        }
        if (e.target === this.id) { this.damageTaken += e.amount; }
      }
      return;
    }
    if (m.t === 'bossDefeated') {
      logEvent(this.name, 'boss_defeated', { tier: m.tier, leaderboard: m.leaderboard });
      return;
    }
    if (m.t !== 'state') return;

    checkState(m, this.name, this.worldRadius);
    const self = m.players.find((p) => p.id === this.id);
    if (!self) { anomaly('self_missing', 'joueur absent de state.players', { bot: this.name, tick: m.tick }); return; }
    this.me = self;
    this.boss = m.boss ?? null;
    if (this.boss && typeof this.boss.hp === 'number' && isFinite(this.boss.hp) && (this.minBossHp === null || this.boss.hp < this.minBossHp)) this.minBossHp = this.boss.hp;

    if (this.lastPos) this.distance += Math.hypot(self.x - this.lastPos.x, self.z - this.lastPos.z);
    this.lastPos = { x: self.x, z: self.z };

    if (self.dead === true && !this.wasDead) { this.deaths++; this.wasDead = true; logEvent(this.name, 'death', { hp: self.hp, respawnIn: self.respawnIn, tick: m.tick }); }
    if (self.dead === false && this.wasDead) { this.respawns++; this.wasDead = false; logEvent(this.name, 'respawn', { hp: self.hp, maxHp: self.maxHp, tick: m.tick }); }

    const now = Date.now();
    if (now - this.lastSample > SAMPLE_MS) {
      this.lastSample = now;
      logEvent(this.name, 'sample', {
        tick: m.tick, x: +self.x.toFixed(2), z: +self.z.toFixed(2),
        hp: self.hp, maxHp: self.maxHp, dead: !!self.dead,
        bossHp: this.boss?.hp ?? null, bossState: this.boss?.state ?? null,
        players: m.players.length,
      });
    }
  }

  stats() {
    return {
      name: this.name, connected: this.connected,
      deaths: this.deaths, respawns: this.respawns,
      damageDealt: Math.round(this.damageDealt), damageTaken: Math.round(this.damageTaken),
      casts: { ...this.casts },
      damageByAbility: { ...this.damageByAbility },
      dodgesDuringWindup: this.dodgesDuringWindup,
      distance: Math.round(this.distance), minBossHp: this.minBossHp === Infinity ? null : this.minBossHp,
      final: this.me ? { x: +this.me.x.toFixed(2), z: +this.me.z.toFixed(2), hp: this.me.hp, dead: !!this.me.dead } : null,
    };
  }

  close() { try { clearInterval(this.iv); this.ws?.close(); } catch { /* noop */ } }
}

// ---------- serveur + session ----------
const distIndex = resolve(root, 'server/dist/index.js');
if (!existsSync(distIndex)) {
  console.error('server/dist/index.js absent : lancer `npm run build -w server` d\'abord.');
  process.exit(1);
}

const srv = spawn('node', [distIndex], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stdout.on('data', (d) => process.stdout.write(`[srv] ${d}`));
srv.stderr.on('data', (d) => process.stderr.write(`[srv] ${d}`));
let srvExited = false;
srv.on('exit', () => { srvExited = true; });

const cleanup = () => { try { srv.kill('SIGTERM'); } catch { /* noop */ } };
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
// sonde WS jusqu'à ce que le serveur accepte une connexion
let serverUp = false;
for (let i = 0; i < 50 && !srvExited; i++) {
  serverUp = await new Promise((res) => {
    const probe = new WebSocket(WS_URL);
    const done = (ok) => { try { probe.close(); } catch { /* noop */ } res(ok); };
    probe.on('open', () => done(true));
    probe.on('error', () => done(false));
    setTimeout(() => done(false), 1000);
  });
  if (serverUp) break;
  await delay(200);
}
if (!serverUp || srvExited) { console.error('serveur injoignable au démarrage'); cleanup(); process.exit(1); }

// worldRadius inconnu avant welcome : les bots le récupèrent de `welcome` ?
// Le protocole l'envoie dans welcome ; on le passe via env WORLD_RADIUS si besoin.
// Valeur par défaut lue depuis le serveur (WORLD_RADIUS=50 dans src).
const worldRadius = Number(process.env.WORLD_RADIUS ?? 50);

logEvent('system', 'session_start', { bots: BOT_COUNT, durationMs: DURATION_MS, wsUrl: WS_URL });

const bots = [];
for (let i = 0; i < BOT_COUNT; i++) {
  const b = new Bot(i, WS_URL, worldRadius);
  try { await b.connect(); bots.push(b); logEvent(b.name, 'connected'); }
  catch (e) { logEvent(`Bot-${i}`, 'connect_failed', { error: String(e) }); }
  await delay(300); // espacer les connexions
}

const endAt = Date.now() + DURATION_MS;
while (Date.now() < endAt && !srvExited) await delay(1000);

const botStats = bots.map((b) => b.stats());
for (const b of bots) b.close();
await delay(500);
cleanup();
await delay(300);

// Couverture des capacités : une régression sur `skill`/`dodge` ne doit pas
// passer inaperçue. On agrège les ordres émis et les dégâts réellement infligés.
const abilityCasts = { basic: 0, skill: 0, dodge: 0 };
const damageByAbility = { basic: 0, skill: 0, dodge: 0 };
for (const s of botStats) {
  for (const ability of Object.keys(abilityCasts)) {
    abilityCasts[ability] += s.casts[ability] ?? 0;
    damageByAbility[ability] += s.damageByAbility[ability] ?? 0;
  }
}
const coverage = {
  skillCast: abilityCasts.skill > 0,
  dodgeCast: abilityCasts.dodge > 0,
  skillDamage: damageByAbility.skill > 0,
  dodgeDuringWindup: botStats.some((s) => s.dodgesDuringWindup > 0),
};
const coverageOk = coverage.skillCast && coverage.dodgeCast && coverage.skillDamage;
if (!coverageOk) anomaly('coverage_gap', `capacités non couvertes : ${JSON.stringify(coverage)}`);

const summary = {
  startedAt: stamp,
  durationMs: DURATION_MS,
  botsPlanned: BOT_COUNT,
  botsConnected: botStats.filter((s) => s.connected).length,
  abilityCasts,
  damageByAbility,
  coverage: { ...coverage, ok: coverageOk },
  anomalyCount: anomalies.length,
  anomalies,
  bots: botStats,
};
writeFileSync(resolve(reportDir, 'summary.json'), JSON.stringify(summary, null, 2));
logEvent('system', 'session_end', { anomalyCount: anomalies.length, coverage: summary.coverage });

console.log(`Session terminée : ${bots.length} bots, ${anomalies.length} anomalies -> ${reportDir}`);
for (const a of anomalies.slice(0, 20)) console.log(`  [${a.type}] ${a.detail}`);
process.exit(0); // les anomalies sont des données pour le triage, pas un échec du run
