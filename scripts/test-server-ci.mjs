// Robuste : démarre le serveur Node buildé, attend `/health`, lance le test WS, tue proprement. (CI + local)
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

// Pas de délai fixe : trop court sur une machine chargée, du temps perdu sinon.
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const deadline = Date.now() + 15_000;
let up = false;
while (!up && !exited && Date.now() < deadline) {
  try { up = (await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { /* pas encore prêt */ }
  if (!up) await delay(100);
}
if (!up) {
  console.error(exited ? 'serveur terminé prématurément (port occupé ?)' : 'serveur injoignable sur /health après 15 s');
  kill();
  process.exit(1);
}

const test = spawn('node', ['tests/server-ws.mjs'], {
  cwd: root,
  env: { ...process.env, WS_URL: `ws://127.0.0.1:${PORT}` },
  stdio: 'inherit',
});
test.on('exit', (code) => { kill(); process.exit(code ?? 1); });
