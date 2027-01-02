// Test d'intégration WS RÉEL contre le serveur Node (lancé par scripts/test-server-ci.mjs).
// Vérifie le protocole, la sync (ackSeq/serverTime), puis le RPG :
//   apparition au CENTRE du village, catalogue serveur, quête acceptée, mob tué,
//   progression de quête kill, quête fedex rendue (or gagné), chat, boss absent
//   (désactivé volontairement — décision propriétaire du 2026-12-12).
// Ce premier scénario joue un client HÉRITÉ (hello sans jeton, protocole v1). Il est suivi du
// scénario « jeton » (reconnexion avec le même jeton → progression restaurée, une session par
// jeton), puis du scénario « v2 » (hello.v = 2 : snapshots `s` par zone d'intérêt, à côté d'un
// client v1 toujours servi à l'ancienne).
// Usage : node server/dist/index.js & ; node tests/server-ws.mjs   (ou npm run test:server)
import { randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import { around } from '../scripts/bots/walk.mjs';

const URL = process.env.WS_URL ?? 'ws://127.0.0.1:2567';
const ws = /** @type {WebSocket & { _iv?: NodeJS.Timeout }} */ (new WebSocket(URL));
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
let phase = 'sync'; // sync -> to-mayor -> wait-fedex -> to-mira -> wait-fedex-done -> to-hunter -> wait-hunt -> to-mob -> fight -> wait-kill -> done
let goal = null;
const walker = {};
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
  return around(walker, me, { dx: dx / len, dz: dz / len });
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
  tokenScenario().then(v2Scenario).then(() => { clearTimeout(timeout); process.exit(0); }, (e) => fail(`scénario ${phase} : ${e?.message ?? e}`));
}

// Scénario v2 : `hello.v = 2` → `welcome.v = 2` (soi seul, `online`, pas de mobs), puis seulement
// des `s`. Un client v1 connecté en même temps garde `state`/`join`/`leave` ; chacun voit l'autre.
async function v2Scenario() {
  phase = 'v2';
  const open = (hello) => new Promise((resolve) => {
    const s = new WebSocket(URL);
    const api = { s, messages: [] };
    s.on('error', (e) => fail(`ERR v2 ${e.message}`));
    s.on('open', () => s.send(JSON.stringify({ t: 'hello', ...hello })));
    s.on('message', (d) => {
      const m = JSON.parse(d.toString());
      api.messages.push(m);
      if (m.t === 'welcome') { api.welcome = m; resolve(api); }
    });
  });
  const until = async (find, what) => {
    for (let i = 0; i < 400; i += 1) {
      const found = find();
      if (found) return found;
      await new Promise((r) => setTimeout(r, 25));
    }
    return fail(`v2 : ${what}`);
  };
  const snaps = (c) => c.messages.filter((m) => m.t === 's');

  const neo = await open({ name: 'Neo', v: 2 });
  const old = await open({ name: 'Vieux' });
  if (neo.welcome.v !== 2) fail('v2 : welcome sans v = 2');
  if (neo.welcome.players.length !== 1 || neo.welcome.players[0].id !== neo.welcome.id) fail('v2 : welcome doit ne lister que soi');
  if (typeof neo.welcome.online !== 'number' || neo.welcome.mobs !== undefined || !neo.welcome.catalog) fail('v2 : welcome attendu avec online et catalogue, sans mobs');
  if (old.welcome.v !== undefined) fail('v1 : welcome ne doit pas porter v');
  if (!old.welcome.players.some((p) => p.id === neo.welcome.id)) fail('v1 : le joueur v2 doit figurer dans son welcome');

  // Neo voit Vieux (champs lents puis état).
  await until(() => snaps(neo).some((m) => m.pn?.some((e) => e[0] === old.welcome.id && e[1] === 'Vieux')), 'joueur v1 jamais annoncé (pn)');
  const start = await until(() => snaps(neo).find((m) => m.me)?.me, 'aucun bloc me');

  // Il marche ~1 s vers l'est : 6 u/s sur l'horloge du serveur, accusé par `me` (ackSeq, ackMs).
  const before = snaps(neo).length;
  const t0 = Date.now();
  neo.s.send(JSON.stringify({ t: 'input', dx: 1, dz: 0, seq: 1 }));
  await new Promise((r) => setTimeout(r, 1000));
  const walked = (Date.now() - t0) / 1000;
  neo.s.send(JSON.stringify({ t: 'input', dx: 0, dz: 0, seq: 2 }));
  const end = await until(() => snaps(neo).findLast((m) => m.me?.[2] === 2)?.me, 'arrêt jamais accusé');
  const dist = end[0] - start[0];
  if (Math.abs(dist - 6 * walked) > 1.2) fail(`v2 : ${dist.toFixed(2)} u parcourues en ${walked.toFixed(2)} s (6 u/s attendu)`);
  const moving = snaps(neo).slice(before).filter((m) => m.me?.[2] === 1);
  if (moving.length < 5 || moving.length > 12 * walked + 2) fail(`v2 : ${moving.length} blocs me en ${walked.toFixed(2)} s (10 Hz attendu)`);
  if (moving.some((m) => Math.abs(m.me[0] - start[0] - 6 * (m.me[3] / 1000)) > 0.02)) fail('v2 : ackMs incohérent avec la position');
  // Le client v1 le voit bouger dans `state`.
  await until(() => old.messages.findLast((m) => m.t === 'state')?.players.find((p) => p.id === neo.welcome.id)?.x > start[0] + 3, 'v1 ne voit pas bouger le joueur v2');

  // Aucun camp en vue du village : il marche vers le premier, dont les monstres entrent dans sa zone d'intérêt.
  neo.s.send(JSON.stringify({ t: 'input', dx: 1, dz: 0, seq: 3 }));
  await until(() => snaps(neo).some((m) => m.mn?.length > 0 && m.m?.length > 0), 'aucun monstre proche annoncé (mn/m)');
  neo.s.send(JSON.stringify({ t: 'input', dx: 0, dz: 0, seq: 4 }));

  old.s.close();
  await until(() => snaps(neo).some((m) => m.pg?.includes(old.welcome.id)), 'départ du joueur v1 jamais signalé (pg)');
  const types = [...new Set(neo.messages.map((m) => m.t))].sort().join(',');
  if (types !== 's,welcome') fail(`v2 : messages inattendus (${types})`);
  if (snaps(neo).some((m, i, all) => typeof m.ts !== 'number' || (i > 0 && m.ts < all[i - 1].ts))) fail('v2 : ts absent ou non croissant');
  neo.s.close();
  console.log(`OK v2 ; welcome v=2 (online ${neo.welcome.online}) ; ${dist.toFixed(2)} u en ${walked.toFixed(2)} s ; ${moving.length} blocs me ; ${snaps(neo).length} messages s et aucun message hérité ; v1 et v2 se voient`);
}

// Scénario jeton : le serveur rattache la progression au jeton envoyé dans `hello` ; elle revient
// à la reconnexion, et une seule session par jeton reste ouverte (l'ancienne : code 4001).
async function tokenScenario() {
  phase = 'jeton';
  const token = randomBytes(16).toString('base64url');
  const session = () => new Promise((resolve) => {
    const s = new WebSocket(URL);
    const api = { s, onMessage: (_m) => {}, closed: new Promise((r) => s.on('close', (code) => r(code))) };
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
  if (Math.hypot(a.self.x, a.self.z - 20) > 0.6) fail(`nouveau jeton : apparition attendue à la porte du sud, pas en (${a.self.x}, ${a.self.z})`);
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
      phase = 'to-mira';
      goal = { x: miraNpc.x, z: miraNpc.z };
      return;
    }
    if (phase === 'wait-hunt' && questState(huntId)) {
      phase = 'to-mob';
      return;
    }
    if (phase === 'wait-fedex-done' && questState(fedexId)?.completedAt) {
      goldAfterFedex = meGold;
      if (goldAfterFedex <= 0) fail(`aucun or gagné en rendant la quête (${goldAfterFedex})`);
      phase = 'to-hunter'; // sa quête ne s'ouvre qu'une fois la première rendue
      goal = { x: huntNpc.x, z: huntNpc.z };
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
      detail = `apparition au centre OK ; quête ${fedexId} rendue (+or ${goldAfterFedex}) ; quête ${huntId} progressive ; mob tué (dégâts ${killDamageSeen}, toast ${killToastSeen}) ; XP ${xpBeforeKill}->${me?.xp} ; chat ${chatEcho ? 'ok' : 'non reçu'}`;
      phase = 'done';
      succeed();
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
