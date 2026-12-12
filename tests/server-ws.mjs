// Test d'intégration WS RÉEL contre le serveur Node (lancé par scripts/test-server-ci.mjs).
// Vérifie le protocole, la sync (ackSeq/serverTime), puis le RPG :
//   apparition au CENTRE du village, catalogue serveur, quête acceptée, mob tué,
//   progression de quête kill, quête fedex rendue (or gagné), chat, boss absent
//   (désactivé volontairement — décision propriétaire du 2026-12-12).
// Ce premier scénario joue un client HÉRITÉ (hello sans jeton). Il est suivi du scénario
// « jeton » : reconnexion avec le même jeton → progression restaurée, une session par jeton.
// Usage : node server/dist/index.js & ; node tests/server-ws.mjs   (ou npm run test:server)
import { randomBytes } from 'node:crypto';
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
let huntType = null;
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
        ws.send(JSON.stringify({ t: 'attack', ability: 'basic', target: targetMob.id }));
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
  try { clearInterval(ws._iv); ws.close(); } catch { /* noop */ }
  console.log(`OK serveur WS ; id=${id} ackSeq=${lastAck} ; ${detail}`);
  tokenScenario().then(() => { clearTimeout(timeout); process.exit(0); }, (e) => fail(`scénario jeton : ${e?.message ?? e}`));
}

// Scénario jeton : le serveur rattache la progression au jeton envoyé dans `hello` ; elle revient
// à la reconnexion, et une seule session par jeton reste ouverte (l'ancienne : code 4001).
async function tokenScenario() {
  phase = 'jeton';
  const token = randomBytes(16).toString('base64url');
  const session = () => new Promise((resolve) => {
    const s = new WebSocket(URL);
    const api = { s, onMessage: () => {}, closed: new Promise((r) => s.on('close', (code) => r(code))) };
    s.on('error', (e) => fail(`ERR jeton ${e.message}`));
    s.on('open', () => s.send(JSON.stringify({ t: 'hello', name: 'Jeton', token })));
    s.on('message', (d) => {
      const raw = d.toString();
      if (raw.includes(token)) fail('le jeton ne doit jamais être rediffusé');
      const m = JSON.parse(raw);
      if (m.t !== 'welcome') { api.onMessage(m); return; }
      api.welcome = m;
      api.self = m.players.find((p) => p.id === m.id);
      resolve(api);
    });
  });

  // 1re session : personnage neuf, qui va accepter la quête du maire puis se déconnecte.
  const a = await session();
  if (Math.hypot(a.self.x - village.x, a.self.z - village.z) > 0.6) fail('nouveau jeton : apparition attendue au centre du village');
  if (a.welcome.me.quests.length !== 0) fail('nouveau jeton : aucune quête attendue');
  const last = await new Promise((resolve) => {
    let asked = false;
    let accepted = false;
    const len = Math.hypot(fedexNpc.x - a.self.x, fedexNpc.z - a.self.z) || 1;
    a.s.send(JSON.stringify({ t: 'input', dx: (fedexNpc.x - a.self.x) / len, dz: (fedexNpc.z - a.self.z) / len, seq: 1 }));
    a.onMessage = (m) => {
      if (m.t === 'progress' && m.progress.quests.some((q) => q.id === fedexId)) accepted = true;
      if (m.t !== 'state') return;
      const p = m.players.find((x) => x.id === a.welcome.id);
      if (accepted) { resolve(p); return; }
      if (asked || Math.hypot(fedexNpc.x - p.x, fedexNpc.z - p.z) >= 3) return;
      asked = true;
      a.s.send(JSON.stringify({ t: 'input', dx: 0, dz: 0, seq: 2 }));
      a.s.send(JSON.stringify({ t: 'quest', action: 'accept', id: fedexId, npc: fedexNpc.id }));
    };
  });
  a.s.close();
  await a.closed;

  // 2e session, même jeton : quête en cours, objet de départ et position sont restaurés.
  const b = await session();
  const quest = b.welcome.me.quests.find((q) => q.id === fedexId);
  if (!quest || quest.completedAt) fail(`reconnexion : quête ${fedexId} non restaurée`);
  if (Object.keys(b.welcome.me.items).length === 0) fail('reconnexion : objets non restaurés');
  if (Math.hypot(b.self.x - last.x, b.self.z - last.z) > 0.3) fail(`reconnexion : position (${b.self.x}, ${b.self.z}) au lieu de (${last.x}, ${last.z})`);

  // 3e connexion alors que la 2e est ouverte : l'ancienne session est fermée, la nouvelle reprend tout.
  const c = await session();
  const code = await b.closed;
  if (code !== 4001) fail(`ancienne session : code de fermeture ${code}, 4001 attendu`);
  if (!c.welcome.me.quests.some((q) => q.id === fedexId)) fail('session reprise : progression perdue');
  c.s.close();
  console.log(`OK jeton ; quête ${fedexId} et position (${last.x}, ${last.z}) restaurées à la reconnexion ; ancienne session fermée (4001)`);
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
    if (m.boss !== null) fail('le boss devrait être absent de welcome (désactivé volontairement)');
    const fedex = catalog.quests.find((q) => q.objectives.some((o) => o.kind === 'deliver')) ?? catalog.quests[0];
    const hunt = catalog.quests.find((q) => q.objectives.some((o) => o.kind === 'kill'));
    if (!fedex || !hunt) fail('catalogue sans quête fedex/kill');
    fedexId = fedex.id;
    huntId = hunt.id;
    huntType = hunt.objectives.find((o) => o.kind === 'kill').target;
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
  if (m.boss !== null) fail('le boss devrait être absent de state (désactivé volontairement)');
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
    // Le plus proche monstre DE LA QUÊTE : l'élite de la zone tuerait un joueur de niveau 1.
    targetMob = mobs.filter((mb) => mb.type === huntType).reduce((best, mb) => {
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
