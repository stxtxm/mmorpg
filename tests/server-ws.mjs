// Test d'intégration WS RÉEL contre le serveur Node (à lancer serveur démarré). Vérifie protocole + ackSeq + serverTime + sync.
// Usage : node server/dist/index.js & ; node tests/server-ws.mjs   (ou npm run test:server)
import { WebSocket } from 'ws';

const URL = process.env.WS_URL ?? 'ws://127.0.0.1:2567';
const ws = new WebSocket(URL);
const timeout = setTimeout(() => { console.error('TIMEOUT'); process.exit(2); }, 6000);

let id = null; let gotWelcome = false; let gotState = false; let ackAdvanced = false; let lastAck = -1;

ws.on('open', () => {
  ws.send(JSON.stringify({ t: 'hello', name: 'CI' }));
  const iv = setInterval(() => ws.send(JSON.stringify({ t: 'input', dx: 1, dz: 0, seq: (ackAdvanced ? 99 : 1) })), 50);
  ws.on('close', () => clearInterval(iv));
  ws._iv = iv;
});

ws.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.t === 'welcome') {
    gotWelcome = true; id = m.id;
    if (typeof m.serverTime !== 'number') throw new Error('welcome sans serverTime');
    if (typeof m.worldRadius !== 'number' || typeof m.speed !== 'number') throw new Error('welcome sans worldRadius/speed');
  }
  if (m.t === 'state') {
    gotState = true;
    if (typeof m.tick !== 'number') throw new Error('state sans tick');
    if (typeof m.serverTime !== 'number') throw new Error('state sans serverTime');
    const me = m.players.find((p) => p.id === id);
    if (!me) throw new Error('joueur absent de state');
    const ack = me.ackSeq ?? -1;
    if (ack > lastAck) { lastAck = ack; ackAdvanced = true; }
    // déplacement appliqué ?
  }
  if (gotWelcome && gotState && lastAck >= 1) {
    clearTimeout(timeout); clearInterval(ws._iv);
    console.log(`OK serveur WS ; id=${id} tick ok serverTime ok ackSeq=${lastAck} (avancé)`);
    ws.close(); process.exit(0);
  }
});
ws.on('error', (e) => { console.error('ERR', e.message); process.exit(1); });
