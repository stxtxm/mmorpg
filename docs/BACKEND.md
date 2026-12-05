# Backend MMO

## État honnête
On reste **PWA + Babylon**. Socket **autoritaire** déjà solide (protocole + `applyMove` parité + `ackSeq` + `serverTime` + sanitisation + tick 20 Hz + `ws` + **Cloudflare Durable Objects** + scaling edge). 

**C'est un backend MMO-lite renforcé, PAS un vrai backend MMO prod complet.** Un vrai backend MMO = projet à part (voir "Pas encore").

## Implémenté & testé
- Serveur **autoritaire** (Node `ws` + Cloudflare Worker/DO). 
- **Tick** `20 Hz`, `SPEED=6`, `WORLD_RADIUS=50`, bornes, `applyMove` pur + **test de parité**. 
- `ackSeq` + `serverTime` + `tick` + **réconciliation** client + **interpolation**. 
- **Sanitisation** (JSON invalide, `NaN`/`Infinity`, magnitude plafonnée, nom nettoyé/borné). 
- **Rate-limit** par connexion (`RateLimiter`, fenêtre glissante, testé) sur Node. 
- `ping/pong`, arrêt propre, **hors-ligne**. 
- **Combat serveur autoritaire** (dégâts, portée, cooldowns, i-frames, boss co-op + escalade, **attaques du boss télégraphiées** : zone annoncée 750 ms, dégâts résolus à l'impact, `windupIn` diffusé) et **événements de dégâts** (`{t:'damage'}` : auteur, cible, montant, coup critique) : le client affiche, il ne calcule pas. Tant qu'aucun `damage` n'est reçu (vieux Worker non redéployé), le client retombe sur l'ancienne estimation par delta de PV.

## Cloudflare (prod socket)
Worker + **Durable Object `GameRoom`**, **hibernation**, `serializeAttachment`, `storage.setAlarm`, `getWebSockets`, `ackSeq`, sanitisation, `wss`. **DO storage** dispo (persistance) — pas encore utilisé. 

## Pas encore (vrai backend MMO)
- **Persistance** comptes/inventaire/progression (**DO `ctx.storage`** ou Postgres ; Node SQLite→Postgres). 
- **Rooms/zones/sharding** par zone (DO par room + handoff), **matchmaking**. 
- **Auth/sessions** + **reconnexion + reprise d'état** + **anti-triche** serveur. 
- **Lag compensation** + **rewind** (le combat est déjà autoritaire côté serveur). 
- **Rate-limit** sur CF + `Origin`, **scaling**, **métriques/observabilité**, **backpressure**, **CDN**. 
- **Guildes/économie/chat** social. 

## Recommandation
Pour un vrai MMO : garder le **protocole + `applyMove` + tick**, **scaler** via **Cloudflare DO par room + storage**, **auth + persistance**, **combat serveur**, **reconnexion**, **observabilité**. Voir `docs/ARCHITECTURE.md`, `docs/PERF_SYNC.md`. 
