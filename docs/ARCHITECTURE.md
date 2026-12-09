# Architecture

## Vue d'ensemble
```
[ Client Babylon.js + PWA ]  --WebSocket JSON (wss)-->  [ Socket autoritaire ]
   Vite + TS + PWA (gh Pages)                            Cloudflare Worker + Durable Objects (mmorpg-socket)
                                                         (alt: serveur Node + ws, non lancé sur NAS)
```
- **Client** rend 3D, gère entrées (clavier ZQSD AZERTY + flèches + tactile + remap), **prédit + réconcilie** (self), **interpole** (remote), repli **hors-ligne solo**.
- **Socket** autoritaire, **tick 20 Hz** (2 Hz en veille quand seuls les bots vivent), movement pur, `ackSeq`, `serverTime`, sanitisation. **Cloudflare DO** = prod ; **Node `ws`** = alternative/LAN.
- **Partagé par contrat** : `applyMove` identique client/Node/CF (**test parité**), protocole WS, `SPEED/TICK/WORLD`.

## Client (`client/`)
- `main.ts` : `Engine`/`Scene` Babylon v9, PBR, lumières+ombres, caméra suivi, acteurs, sync réseau, HUD RPG (quêtes, PNJ, sac, chat), **perf**, lifecycle PWA.
- `input.ts` : `InputManager`, `event.key` AZERTY, `DEFAULT_KEYMAP` (déplacement, capacités, parler/journal/chat), joystick.
- `hud.ts` : HUD accessible + tactile, tracker de quêtes, journal/sac, dialogue PNJ, chat, notifications.
- `entities.ts` : rendu des mobs (sangliers fusionnés + barre de vie) et des PNJ (personnages 3D + marqueurs `!`/`?`).
- `net/sync.ts` : sync pur testé. `protocol.ts`, `combatlog.ts`, `world.ts`, `character.ts`, `launch.ts`, `menu.ts`, `settings.ts`, `daynight.ts`, `perf.ts`.
- PWA : `vite-plugin-pwa`, `client/public/icons` (`scripts/gen-icons.mjs`).

## Serveur Node (`server/`) — alternative
- `index.ts` : HTTP (`/bots/report`, `/health`) + `ws`, tick autoritaire, joueurs, **bots habitants**, quêtes, mobs, chat.
- Modules purs : `movement.ts`, `combat.ts`, `gameplay.ts` (objets/PNJ/quêtes/boutique/potions), `mobs.ts` (spawn + IA + butin), `bots.ts` (IA des bots + audit du monde), `protocol.ts`, `ratelimit.ts`.
- Pas lancé sur NAS.

## Cloudflare (`server/cloudflare/`) — prod socket
- Worker `fetch` → DO `GameRoom`, `acceptWebSocket` (hibernation), `webSocketMessage/Close/Error`, `alarm` tick, `serializeAttachment`, `getWebSockets`, `storage.setAlarm`. `wrangler.toml`.
- **Bots persistants** : stockés dans le storage du DO (`bots`, `mobs`, `anomalies`) et simulés par l'alarme. Quand aucun humain n'est connecté, l'alarme tourne à **2 Hz** au lieu de 20 Hz pour continuer à jouer à coût réduit. Une consultation de `/bots/report` réveille la room.
- Modules purs dupliqués à l'identique de `server/src/` : `movement.ts`, `combat.ts`, `gameplay.ts`, `mobs.ts`, `bots.ts`, `protocol.ts` (parité testée).

## Sync & autorité
- Le client n'envoie que des intentions (`input`, `attack`, `quest`, `use`, `shop`, `chat`).
- Dégâts, PV, XP, or, objets, progression de quête, mort/réapparition, aggro des mobs et butin sont **décidés serveur**.
- Mobs diffusés à **10 Hz** (toutes les 2 ticks) et arrondis pour limiter la bande passante ; le client interpole.

## Build/Deploy
`docs/DEPLOY.md`. CI `docs/TESTING.md`. Perf `docs/PERF_SYNC.md`. Gameplay `docs/GAMEPLAY.md`.

## Décisions (honnêtes)
- **Babylon.js** vs Three.js/PlayCanvas/Godot : moteur 3D complet+perf+TS+web.
- **Cloudflare DO** pour socket (wss, edge) + Node `ws` alternative.
- **Pas de shared package cross-package** : les modules purs sont dupliqués + **tests de parité** (robustesse, notamment redeploy CF sans `node_modules` NAS).
- **Sync converge vers serveur**, pas parité bit-exacte (`docs/PERF_SYNC.md`).
- **Bots dans le serveur** plutôt qu'un runner externe unique : ils persistent (DO), sont visibles en jeu et continuent sans workflow ; le runner GitHub ne fait plus que des sessions de test et la collecte des rapports.
