// Robuste : démarre le serveur Node buildé, attend, lance le test WS, tue proprement. (CI + local)
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.PORT ?? '2567';

const srv = spawn('node', ['server/dist/index.js'], {
  cwd: root,
  // BOTS_IN_GAME=0 : le test d'intégration doit être déterministe (pas de bots qui
  // tuent les mobs ou rendent les quêtes pendant qu'il joue).
  env: { ...process.env, PORT, BOTS_IN_GAME: '0' },
  stdio: 'ignore',
});
let exited = false;
srv.on('exit', () => { exited = true; });

function kill() { try { srv.kill('SIGTERM'); } catch { /* noop */ } }
process.on('exit', kill);
process.on('SIGINT', () => { kill(); process.exit(1); });
process.on('SIGTERM', () => { kill(); process.exit(1); });

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
await delay(1500);
if (exited) { console.error('serveur terminé prématurément (port occupé ?)'); kill(); process.exit(1); }

const test = spawn('node', ['tests/server-ws.mjs'], {
  cwd: root,
  env: { ...process.env, WS_URL: `ws://127.0.0.1:${PORT}` },
  stdio: 'inherit',
});
test.on('exit', (code) => { kill(); process.exit(code ?? 1); });
