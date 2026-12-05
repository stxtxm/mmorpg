// Test d'intégration WS RÉEL contre le serveur Node (à lancer serveur démarré).
// Vérifie protocole + ackSeq + serverTime + sync, PUIS le combat autoritaire :
// le client marche jusqu'au boss et l'attaque -> ses PV doivent baisser côté serveur.
// Usage : node server/dist/index.js & ; node tests/server-ws.mjs   (ou npm run test:server)
import { WebSocket } from 'ws';

const URL = process.env.WS_URL ?? 'ws://127.0.0.1:2567';
const ws = new WebSocket(URL);
const timeout = setTimeout(() => {
  console.error(`TIMEOUT (phase=${phase})`);
  process.exit(2);
}, 60000);

let id = null;
let gotWelcome = false;
let gotState = false;
let ackAdvanced = false;
let lastAck = -1;

let me = null;
let boss = null;
let phase = 'sync'; // sync -> approach -> attack -> death -> respawn -> done
let bossHpBefore = null;
let lastAttackSent = 0;
let bossDamage = null; // dernier événement de dégât reçu sur le boss
let sawWindup = false; // télégraphe observé avant l'impact ?
let windupInSeen = null;
let combatDetail = '';
let deathDetail = '';
let deadPos = null;
let hurtDamage = null; // dernier dégât reçu par le joueur (boss)

const ATTACK_RANGE = 5; // < portée attaque (2.8) + portée boss (3.5)

ws.on('open', () => {
  ws.send(JSON.stringify({ t: 'hello', name: 'CI' }));
  const iv = setInterval(() => {
    if (phase !== 'sync' && phase !== 'approach') {
      ws.send(JSON.stringify({ t: 'input', dx: 0, dz: 0, seq: ++seq }));
      return;
    }
    const dir = steer();
    ws.send(JSON.stringify({ t: 'input', dx: dir.dx, dz: dir.dz, seq: ++seq }));
  }, 50);
  ws.on('close', () => clearInterval(iv));
  ws._iv = iv;
});

let seq = 1;

function steer() {
  if (!me || !boss) return { dx: 0, dz: 0 };
  const dx = boss.x - me.x;
  const dz = boss.z - me.z;
  const len = Math.hypot(dx, dz) || 1;
  // magnitude pleine : le serveur borne déjà dx/dz à [-1,1]
  return { dx: dx / len, dz: dz / len };
}

function fail(msg) {
  clearTimeout(timeout);
  try { clearInterval(ws._iv); ws.close(); } catch { /* noop */ }
  console.error('FAIL:', msg);
  process.exit(1);
}

ws.on('message', (d) => {
  const m = JSON.parse(d.toString());

  if (m.t === 'welcome') {
    gotWelcome = true;
    id = m.id;
    if (typeof m.serverTime !== 'number') fail('welcome sans serverTime');
    if (typeof m.worldRadius !== 'number' || typeof m.speed !== 'number') fail('welcome sans worldRadius/speed');
    return;
  }

  if (m.t === 'damage') {
    for (const e of m.events ?? []) {
      if (e.target === 'boss') bossDamage = e;
      if (e.target === id) hurtDamage = e;
    }
    return;
  }

  if (m.t !== 'state') return;

  gotState = true;
  if (typeof m.tick !== 'number') fail('state sans tick');
  if (typeof m.serverTime !== 'number') fail('state sans serverTime');

  const self = m.players.find((p) => p.id === id);
  if (!self) fail('joueur absent de state');
  me = self;

  const ack = self.ackSeq ?? -1;
  if (ack > lastAck) { lastAck = ack; ackAdvanced = true; }

  boss = m.boss ?? null;
  if (boss && boss.state === 'windup') {
    sawWindup = true;
    windupInSeen = boss.windupIn;
    if (typeof boss.windupIn !== 'number' || boss.windupIn <= 0) fail(`windup sans windupIn (${boss.windupIn})`);
    if (typeof boss.windupRadius !== 'number' || boss.windupRadius <= 0) fail(`windup sans windupRadius (${boss.windupRadius})`);
  }

  if (phase === 'sync' && gotWelcome && gotState && ackAdvanced && lastAck >= 1) {
    phase = boss && boss.hp > 0 ? 'approach' : 'done';
    if (phase === 'done') succeed('aucun boss à attaquer');
    return;
  }

  if (phase === 'approach') {
    if (!boss || boss.hp <= 0) { phase = 'done'; succeed('boss déjà vaincu'); return; }
    const dist = Math.hypot(boss.x - me.x, boss.z - me.z);
    if (dist <= ATTACK_RANGE) {
      phase = 'attack';
      bossHpBefore = boss.hp;
      sendAttack();
    }
    return;
  }

  if (phase === 'attack') {
    if (!boss) return;
    if (boss.hp < bossHpBefore && bossDamage) {
      const crit = bossDamage.crit ? ' crit' : '';
      const hurt = hurtDamage ? ` ; boss -> joueur -${hurtDamage.amount}` : '';
      combatDetail = `boss touché ${bossHpBefore} -> ${boss.hp} PV ; événement damage ${bossDamage.attacker} -> boss -${bossDamage.amount}${crit}${hurt}`;
      // On reste planté pour laisser le boss tuer le joueur (mort/réapparition autoritaires).
      phase = 'death';
      return;
    }
    // le boss bouge : on se replace si besoin, sinon on continue à frapper
    const dist = Math.hypot(boss.x - me.x, boss.z - me.z);
    if (dist > ATTACK_RANGE) { phase = 'approach'; return; }
    const now = Date.now();
    if (now - lastAttackSent > 520) sendAttack(); // > cooldown serveur 450 ms
    return;
  }

  if (phase === 'death') {
    if (me.dead === true) {
      if (typeof me.respawnIn !== 'number' || me.respawnIn <= 0) fail(`mort sans respawnIn (${me.respawnIn})`);
      if (me.hp !== 0) fail(`mort avec ${me.hp} PV`);
      deadPos = { x: me.x, z: me.z };
      deathDetail = `mort à ${me.hp} PV (respawn dans ${Math.round(me.respawnIn / 100) / 10}s)`;
      phase = 'respawn';
    }
    return;
  }

  if (phase === 'respawn') {
    if (me.dead === false && me.hp === me.maxHp) {
      if (!deadPos) fail('réapparition sans mort préalable');
      if (!sawWindup) fail('aucun télégraphe (windup) observé : le boss frappe encore instantanément');
      const moved = Math.hypot(me.x - deadPos.x, me.z - deadPos.z);
      if (moved < 1) fail(`réapparu au même endroit (${moved.toFixed(2)} u)`);
      phase = 'done';
      succeed(`${combatDetail} ; télégraphe vu (windupIn=${windupInSeen}ms) ; ${deathDetail} ; réapparu ${me.hp}/${me.maxHp} PV à ${moved.toFixed(1)} u`);
    }
    return;
  }
});

function sendAttack() {
  lastAttackSent = Date.now();
  ws.send(JSON.stringify({ t: 'attack', ability: 'basic' }));
}

function succeed(detail) {
  clearTimeout(timeout);
  try { clearInterval(ws._iv); ws.close(); } catch { /* noop */ }
  console.log(`OK serveur WS ; id=${id} tick ok serverTime ok ackSeq=${lastAck} (avancé) ; combat: ${detail}`);
  process.exit(0);
}

ws.on('error', (e) => fail(`ERR ${e.message}`));
