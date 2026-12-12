// Serveur MMO-lite AUTORITAIRE (Node + ws) : alternative locale/LAN/VM du Worker Cloudflare.
// Point d'entrée : lit l'environnement, démarre l'adaptateur (server.ts) et sauvegarde à l'arrêt.
// Les règles du jeu vivent dans engine.ts, partagé à l'identique avec server/cloudflare.

import { startServer } from './server.js';

const server = await startServer({
  port: Number(process.env.PORT ?? 2567),
  bots: Math.max(0, Math.min(500, Number(process.env.BOTS_IN_GAME ?? 2))),
  // Sans DATA_DIR rien n'est écrit sur disque (CI, tests, sessions de playtest).
  dataDir: process.env.DATA_DIR || undefined,
  maxPlayers: Number(process.env.MAX_PLAYERS) || undefined,
  // Tests de charge seulement (scripts/loadtest.mjs --mobs) : harde gonflée.
  mobs: Number(process.env.LOADTEST_MOBS) || undefined,
});

function shutdown(): void {
  void server.close().then(() => process.exit(0));
  // Les sauvegardes sont déjà écrites (synchrones) : un client muet ne retarde pas l'arrêt.
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
