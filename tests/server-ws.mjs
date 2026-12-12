// Test d'intégration WS RÉEL contre le serveur Node (lancé par scripts/test-server-ci.mjs).
// Vérifie le protocole, la sync (ackSeq/serverTime), puis le RPG :
//   apparition au CENTRE du village, catalogue serveur, quête acceptée, mob tué,
//   progression de quête kill, quête fedex rendue (or gagné), chat, boss actif.
// Usage : node server/dist/index.js & ; node tests/server-ws.mjs   (ou npm run test:server)
import { WebSocket } from 'ws';

const URL = process.env.WS_URL ?? 'ws://127.0.0.1:2567';
const ws = new WebSocket(URL);
const timeout = setTimeout(() => {
  console.error(`TIMEOUT (phase=${phase})`);
  process.exit(2);
}, 90000);

let id = null;
let me = null;
let catalog = null;
let mobs = [];
let mobsSeenInState = false;
let worldRadius = 50;
let village = { x: 0, z: 0, safeRadius: 16 };
let phase = 'sync'; // sync -> to-mayor -> wait-fedex -> to-hunter -> wait-hunt -> to-mob -> fight -> wait-kill -> to-mira -> wait-fedex-done -> done
let goal = null;
let targetMob = null;
let lastAck = -1;
let ackAdvanced = false;
let lastAttackSent = 0;
let chatSent = false;
let chatEcho = false;
let spawnChecked = false;
let fedexId = null;
let huntId = null;
let fedexNpc = null;
let miraNpc = null;
let huntNpc = null;
let killDamageSeen = false;
let killToastSeen = false;
let xpBeforeKill = 0;
let goldAfterFedex = null;
let killAttempts = 0;
let killWaitUntil = 0;
let meGold = 0;
let meQuests = [];
let seq = 1;
let detail = '';

ws.on('open', () => {
  ws.send(JSON.stringify({ t: 'hello', name: 'CI' }));
  const iv = setInterval(() => {
    if (!me) return;
    const dir = steer();
    ws.send(JSON.stringify({ t: 'input', dx: dir.dx, dz: dir.dz, seq: ++seq }));
    if (phase === 'fight' && targetMob) {
      const d = Math.hypot(targetMob.x - me.x, targetMob.z - me.z);
      if (d < 2.6 && Date.now() - lastAttackSent > 520) {
        lastAttackSent = Date.now();
        ws.send(JSON.stringify({ t: 'attack', ability: 'basic' }));
      }
    }
  }, 50);
  ws._iv = iv;
});

function steer() {
  if (!me || !goal) return { dx: 0, dz: 0 };
  if (phase === 'fight' && targetMob) goal = { x: targetMob.x, z: targetMob.z };
  const dx = goal.x - me.x;
  const dz = goal.z - me.z;
  const len = Math.hypot(dx, dz) || 1;
  return { dx: dx / len, dz: dz / len };
}

function send(msg) { ws.send(JSON.stringify(msg)); }

function fail(msg) {
  clearTimeout(timeout);
  try { clearInterval(ws._iv); ws.close(); } catch { /* noop */ }
  console.error('FAIL:', msg);
  process.exit(1);
}

function succeed() {
  clearTimeout(timeout);
  try { clearInterval(ws._iv); ws.close(); } catch { /* noop */ }
  console.log(`OK serveur WS ; id=${id} ackSeq=${lastAck} ; ${detail}`);
  process.exit(0);
}

function questState(idQ) {
  return meQuests.find((q) => q.id === idQ);
}

function distTo(n) { return me ? Math.hypot(n.x - me.x, n.z - me.z) : Infinity; }

ws.on('message', (d) => {
  const m = JSON.parse(d.toString());

  if (m.t === 'welcome') {
    id = m.id;
    if (typeof m.serverTime !== 'number') fail('welcome sans serverTime');
    if (typeof m.worldRadius !== 'number' || typeof m.speed !== 'number') fail('welcome sans worldRadius/speed');
    worldRadius = m.worldRadius;
    if (!m.catalog || !Array.isArray(m.catalog.quests) || !Array.isArray(m.catalog.npcs) || !Array.isArray(m.catalog.mobs)) fail('welcome sans catalogue RPG');
    catalog = m.catalog;
    village = catalog.village ?? village;
    if (!m.me || typeof m.me.gold !== 'number' || !Array.isArray(m.me.quests)) fail('welcome sans progression perso (me)');
    meGold = m.me.gold;
    meQuests = m.me.quests;
    if (!m.boss || typeof m.boss.id !== 'string' || typeof m.boss.name !== 'string' || typeof m.boss.hp !== 'number' || typeof m.boss.maxHp !== 'number' || typeof m.boss.level !== 'number' || typeof m.boss.state !== 'string') fail('le boss devrait être présent et cohérent dans welcome');
    const fedex = catalog.quests.find((q) => q.objectives.some((o) => o.kind === 'deliver')) ?? catalog.quests[0];
    const hunt = catalog.quests.find((q) => q.objectives.some((o) => o.kind === 'kill'));
    if (!fedex || !hunt) fail('catalogue sans quête fedex/kill');
    fedexId = fedex.id;
    huntId = hunt.id;
    fedexNpc = catalog.npcs.find((n) => n.id === fedex.giver);
    miraNpc = catalog.npcs.find((n) => n.id === fedex.turnIn);
    huntNpc = catalog.npcs.find((n) => n.id === hunt.giver);
    if (!fedexNpc || !miraNpc || !huntNpc) fail('PNJ de quête introuvables dans le catalogue');
    return;
  }

  if (m.t === 'progress') {
    meGold = m.progress.gold;
    meQuests = m.progress.quests;
    if (phase === 'wait-fedex' && questState(fedexId)) {
      phase = 'to-hunter';
      goal = { x: huntNpc.x, z: huntNpc.z };
      return;
    }
    if (phase === 'wait-hunt' && questState(huntId)) {
      phase = 'to-mob';
      return;
    }
    if (phase === 'wait-fedex-done' && questState(fedexId)?.completedAt) {
      goldAfterFedex = meGold;
      if (goldAfterFedex <= 0) fail(`aucun or gagné en rendant la quête (${goldAfterFedex})`);
      detail = `apparition au centre OK ; quête ${fedexId} rendue (+or ${goldAfterFedex}) ; quête ${huntId} progressive ; mob tué (dégâts ${killDamageSeen}, toast ${killToastSeen}) ; XP ${xpBeforeKill}->${me?.xp} ; chat ${chatEcho ? 'ok' : 'non reçu'}`;
      phase = 'done';
      succeed();
      return;
    }
    return;
  }

  if (m.t === 'toast') {
    if (m.text.includes('vaincu')) killToastSeen = true;
    return;
  }

  if (m.t === 'chat') {
    if (m.from === id && m.text.includes('test CI')) chatEcho = true;
    return;
  }

  if (m.t === 'damage') {
    for (const e of m.events ?? []) {
      if (targetMob && e.target === targetMob.id) killDamageSeen = true;
    }
    return;
  }

  if (m.t !== 'state') return;

  if (typeof m.tick !== 'number') fail('state sans tick');
  if (typeof m.serverTime !== 'number') fail('state sans serverTime');
  if (!m.boss || typeof m.boss.id !== 'string' || typeof m.boss.hp !== 'number' || typeof m.boss.state !== 'string') fail('le boss devrait être présent et cohérent dans state');
  if (Array.isArray(m.mobs)) {
    mobsSeenInState = true;
    mobs = m.mobs;
    for (const mb of m.mobs) {
      if (!Number.isFinite(mb.x) || !Number.isFinite(mb.z)) fail(`mob ${mb.id} position non finie`);
      const r = Math.hypot(mb.x, mb.z);
      if (r < village.safeRadius - 0.5) fail(`mob ${mb.id} dans le village (r=${r.toFixed(1)})`);
      if (Math.abs(mb.x) > worldRadius + 1 || Math.abs(mb.z) > worldRadius + 1) fail(`mob ${mb.id} hors du monde`);
      if (mb.hp < 0 || mb.hp > mb.maxHp) fail(`mob ${mb.id} PV invalides ${mb.hp}/${mb.maxHp}`);
    }
  }

  const self = m.players.find((p) => p.id === id);
  if (!self) fail('joueur absent de state');
  me = self;
  const ack = self.ackSeq ?? -1;
  if (ack > lastAck) { lastAck = ack; ackAdvanced = true; }

  if (phase === 'sync') {
    if (!spawnChecked) {
      spawnChecked = true;
      // Le joueur vient d'apparaître : il doit être AU CENTRE du village.
      if (Math.abs(self.x - village.x) > 0.6 || Math.abs(self.z - village.z) > 0.6) {
        fail(`apparition hors du centre du village (${self.x},${self.z})`);
      }
    }
    if (ackAdvanced && lastAck >= 1 && mobsSeenInState) {
      if (mobs.length < 3) fail(`trop peu de mobs autour du village (${mobs.length})`);
      if (!chatSent) { chatSent = true; send({ t: 'chat', text: 'test CI du chat' }); }
      phase = 'to-mayor';
      goal = { x: fedexNpc.x, z: fedexNpc.z };
    }
    return;
  }

  if (phase === 'to-mayor') {
    if (distTo(fedexNpc) < 3) { send({ t: 'quest', action: 'accept', id: fedexId, npc: fedexNpc.id }); phase = 'wait-fedex'; }
    return;
  }

  if (phase === 'to-hunter') {
    if (distTo(huntNpc) < 3) { send({ t: 'quest', action: 'accept', id: huntId, npc: huntNpc.id }); phase = 'wait-hunt'; }
    return;
  }

  if (phase === 'to-mob') {
    if (mobs.length === 0) return;
    targetMob = mobs.reduce((best, mb) => {
      const d = Math.hypot(mb.x - me.x, mb.z - me.z);
      const bd = best ? Math.hypot(best.x - me.x, best.z - me.z) : Infinity;
      return d < bd ? mb : best;
    }, null);
    if (killAttempts === 0) xpBeforeKill = me.xp ?? 0;
    killAttempts += 1;
    phase = 'fight';
    return;
  }

  if (phase === 'fight') {
    if (!targetMob) { phase = 'to-mob'; return; }
    const live = mobs.find((mb) => mb.id === targetMob.id);
    if (!live || live.hp <= 0) {
      targetMob = null;
      phase = 'wait-kill';
      killWaitUntil = Date.now() + 800;
      return;
    }
    targetMob = live;
    return;
  }

  if (phase === 'wait-kill' && Date.now() >= killWaitUntil) {
    const hunt = questState(huntId);
    if ((hunt?.progress?.[0] ?? 0) >= 1) {
      if ((me.xp ?? 0) <= xpBeforeKill) fail(`XP non gagnée après le kill (${xpBeforeKill} -> ${me.xp})`);
      phase = 'to-mira';
      goal = { x: miraNpc.x, z: miraNpc.z };
    } else if (killAttempts < 4) {
      // Un bot habitant a pu finir le mob avant nous : on retente.
      phase = 'to-mob';
    } else {
      fail(`progression de quête kill non enregistrée après ${killAttempts} essais (${JSON.stringify(hunt)})`);
    }
    return;
  }

  if (phase === 'to-mira') {
    if (distTo(miraNpc) < 3) { send({ t: 'quest', action: 'turnin', id: fedexId, npc: miraNpc.id }); phase = 'wait-fedex-done'; }
    return;
  }
});

ws.on('error', (e) => fail(`ERR ${e.message}`));
