# Backend MMO

## État honnête
On reste **PWA + Babylon**. Socket **autoritaire** déjà solide (protocole + `applyMove` parité + `ackSeq` + `serverTime` + sanitisation + tick 20 Hz + `ws` + **Cloudflare Durable Objects** + scaling edge). 

**C'est un backend MMO-lite renforcé, PAS un vrai backend MMO prod complet.** Un vrai backend MMO = projet à part (voir "Pas encore").

## Implémenté & testé
- Serveur **autoritaire** : **un moteur de jeu pur** (`engine.ts`, identique Node/Cloudflare, testé sans socket) derrière deux adaptateurs minces (Node `ws`, Cloudflare Worker/DO). 
- **Tick** `20 Hz`, `SPEED=6`, `WORLD_RADIUS=300` (île ronde), obstacles, `applyMove` pur + **test de parité**.
- `ackSeq` + `serverTime` + `tick` + **réconciliation** client + **interpolation**. 
- **Protocole v2 négocié** (`hello.v = 2`) : zone d'intérêt, delta par version d'entité, snapshots par client à 10 Hz, entrées envoyées au changement et mouvement intégré sur l'horloge du serveur ; les anciens clients restent servis en v1 (`docs/PERF_SYNC.md`). 
- **Sanitisation** (JSON invalide, `NaN`/`Infinity`, magnitude plafonnée, nom nettoyé/borné). 
- **Rate-limit** par connexion (`RateLimiter`, fenêtre glissante, testé) sur Node **et Cloudflare** (120 messages/s), messages bornés à 4096 caractères, `hello` exigé sous 10 s, plafond de connexions ; battement de cœur `ws` côté Node. 
- **Persistance des joueurs par jeton** (`hello{name,token}`) : progression, inventaire, quêtes, exploration et position sauvegardés côté serveur sous le SHA-256 du jeton (DO storage côté Cloudflare, fichiers `DATA_DIR` côté Node) ; une seule session par jeton (ancienne fermée en `4001`). 
- **Bots persistants** des deux côtés (`world`), jusqu'à 500 bots habitants sur Node (`BOTS_IN_GAME`). 
- `ping/pong`, arrêt propre, **hors-ligne**. 
- **Combat serveur autoritaire** (dégâts, portée, cooldowns, i-frames, boss co-op + escalade, **attaques du boss télégraphiées** : zone annoncée 750 ms, dégâts résolus à l'impact, `windupIn` diffusé) et **événements de dégâts** (`{t:'damage'}` : auteur, cible, montant, coup critique) : le client affiche, il ne calcule pas. Tant qu'aucun `damage` n'est reçu (vieux Worker non redéployé), le client retombe sur l'ancienne estimation par delta de PV.

## Cloudflare (prod socket)
Worker + **Durable Object `GameRoom`**, **hibernation**, moteur en mémoire, boucle 20 Hz en mémoire avec un humain (alarme de garde toutes les 30 s), alarme 0,5 Hz pour les bots seuls, **DO storage** pour le monde et les profils (écritures bornées dans le temps), ré-hydratation des sockets sous le même id, `wss`. Détail et quota : `docs/PERF_SYNC.md`. 

## Pas encore (vrai backend MMO)
- **Comptes** : le jeton vit dans le `localStorage` d'un navigateur (pas de récupération, pas de changement d'appareil). 
- **Rooms/zones/sharding** par zone (DO par room + handoff), **matchmaking**. 
- **Auth/sessions** + **anti-triche** serveur (la reconnexion restaure déjà progression et position). 
- **Lag compensation** + **rewind** (le combat est déjà autoritaire côté serveur). 
- **Protocole binaire** (le v2 est du JSON compact), vérification d'`Origin`, **métriques/observabilité**, **backpressure**, **CDN**. 
- **Guildes/économie/chat** social. 

## Recommandation
Pour un vrai MMO : garder le **moteur + `applyMove` + tick** et le protocole v2, **scaler** via **DO par room** ou une VM Node (`docs/HEBERGEMENT.md`), **auth**, **observabilité**. Voir `docs/ARCHITECTURE.md`, `docs/PERF_SYNC.md`. 
