# Architecture

## Vue d'ensemble
```
[ Client Babylon.js + PWA ]  --WebSocket JSON (wss)-->  [ Socket autoritaire ]
   Vite + TS + PWA (gh Pages)                            Cloudflare Worker + Durable Objects (mmorpg-socket)
                                                         (alt: serveur Node + ws, non lancé sur NAS)
```
- **Client** rend 3D, gère entrées (clavier ZQSD AZERTY + flèches + tactile + remap), **prédit + réconcilie** (self), **interpole** (remote), repli **hors-ligne solo**. 
- **Socket** autoritaire, **tick 20 Hz**, movement pur, `ackSeq`, `serverTime`, sanitisation. **Cloudflare DO** = prod ; **Node `ws`** = alternative/LAN.
- **Partagé par contrat** : `applyMove` identique client/Node/CF (**test parité**), protocole WS, `SPEED/TICK/WORLD`.

## Client (`client/`)
- `main.ts` : `Engine`/`Scene` Babylon v9, PBR, lumières+ombres, caméra suivi, acteurs, compétence placeholder, **perf**, lifecycle PWA, sync.
- `input.ts` : `InputManager`, `event.key` AZERTY, `DEFAULT_KEYMAP`, joystick.
- `hud.ts` : accessibilité + tactile.
- `net/sync.ts` : sync pur testé. `protocol.ts`.
- PWA : `vite-plugin-pwa`, `client/public/icons` (`scripts/gen-icons.mjs`).

## Serveur Node (`server/`) — alternative
- `index.ts` `ws`, `movement.ts`, `protocol.ts`. Pas lancé sur NAS.

## Cloudflare (`server/cloudflare/`) — prod socket
- Worker `fetch` → DO `GameRoom`, `acceptWebSocket` (hibernation), `webSocketMessage/Close/Error`, `alarm` tick, `serializeAttachment`, `getWebSockets`, `storage.setAlarm`. `wrangler.toml`, `movement.ts`. 

## Build/Deploy
`docs/DEPLOY.md`. CI `docs/TESTING.md`. Perf `docs/PERF_SYNC.md`.

## Décisions (honnêtes)
- **Babylon.js** vs Three.js/PlayCanvas/Godot : moteur 3D complet+perf+TS+web. 
- **Cloudflare DO** pour socket (wss, edge) + Node `ws` alternative. 
- **Pas de shared package cross-package** : `applyMove` dupliqué + **test de parité** (robustesse, notamment redeploy CF sans `node_modules` NAS). 
- **Sync converge vers serveur**, pas parité bit-exacte (`docs/PERF_SYNC.md`).
