# AGENTS.md — guide pour un agent qui reprend le dev

Lis ce fichier + `README.md`. Objectif : pouvoir **continuer le dev depuis le NAS** sans rien casser.

## Repo
- **GitHub** : `stxtxm/mmorpg`, branche par défaut **`master`**, PR obligatoire, CI obligatoire, **pas de push direct master**. Crée une branche + PR.
- **Type** : monorepo npm workspaces. **TypeScript strict**. Style existant. **FR** dans l'UI/docs.
- **Dossier projet** : `/home/timo/dev/mmorpg`.
- **Sur le NAS : rien ne tourne, juste le code.** Pas de `node_modules`/`dist`/service. Tout est **re-déployable**. `npm install` + `npm run ci`.
- **Secrets : jamais dans le repo.** CF (`CLOUDFLARE_API_TOKEN`…) en **repo secrets GitHub** ou auth `wrangler` hors repo ; SSH hors repo. Rien dans les logs.

## Structure
```
client/                 Babylon.js + Vite + PWA
  src/main.ts           scène + sync + HUD RPG + perf
  src/input.ts          clavier ZQSD AZERTY + flèches + tactile, remap (déplacement, capacités, parler/journal/chat)
  src/hud.ts            HUD accessible + joystick + journal/sac + dialogue PNJ + chat + notifications
  src/entities.ts       rendu des mobs (sangliers) et PNJ (marqueurs de quête)
  src/net/sync.ts       sync PUR testé (applyMove/reconcile/interpolation)
  src/protocol.ts       protocole WS
server/                 serveur Node + ws autoritaire (alternative/LAN/VM, pas lancé sur NAS)
  src/engine.ts         MOTEUR DE JEU pur, partagé à l'identique avec Cloudflare : joueurs, bots, mobs, combat, quêtes, chat, rapport, sauvegardes
  src/server.ts         adaptateur Node : HTTP /health + /bots/report, ws, tick 20Hz, fichiers DATA_DIR, garde-fous réseau
  src/index.ts          point d'entrée (PORT, BOTS_IN_GAME, DATA_DIR, MAX_PLAYERS, arrêt propre)
  src/gameplay.ts       contenu RPG (zones, objets, PNJ, quêtes, contrats du jour, boutiques, revente, équipement, potions) + règles pures
  src/mobs.ts           seize types de monstres, apparition, IA (riposte, meute, attaque à vue), ciblage, densité selon la population, butin
  src/bots.ts           bot de référence de l'équilibrage (politique FIGÉE) + télémétrie `balance` + audit du monde (QA)
  src/sim.ts            simulation d'équilibrage : le vrai moteur à pas fixe de 50 ms (`npm run sim`, fourchettes scripts/bots/balance-targets.json)
  src/movement.ts       applyMove pur (parité testée)
  src/protocol.ts  src/combat.ts  src/zones.ts  src/ratelimit.ts
server/cloudflare/      Cloudflare Worker + Durable Objects (socket déployé)
  src/index.ts          adaptateur Cloudflare : sockets hibernables, boucle 20 Hz en mémoire, alarmes, stockage
  src/lifecycle.ts      politique d'alarmes et budget du quota gratuit (pur, testé)
  src/engine.ts + modules purs   copies IDENTIQUES de server/src (parité testée)   wrangler.toml
scripts/                gen-icons, test-server-ci, bots/ (session de playtest)
tests/                  vitest (sync/parité/RPG/bots) + intégration WS
.github/workflows/      CI + Pages + Cloudflare + pipeline AI (bots, triage, dev, review, watchdog)
docs/                   ARCHITECTURE / GAMEPLAY / TESTING / DEPLOY / PERF_SYNC / AI_PIPELINE
packages/               (vide)
```

## Commandes (depuis racine, après `npm install`)
```
npm run ci          # typecheck + build + tests unitaires + test WS serveur   ← gate CI
npm run typecheck   # tsc client + serveur
npm run build       # client (tsc+vite+PWA) + serveur (tsc)
npm test            # vitest
npm run test:server-ci
npm run dev:client  # http://localhost:5173
npm run dev:server  # :2567 (optionnel ; socket principal = Cloudflare)
npm run gen:icons
npm run sim         # équilibrage sur le vrai moteur (scénarios dans scripts/bots/balance-targets.json) → balance.json
```
Serveur CF : `cd server/cloudflare && npm ci && npx wrangler deploy` (auth CF hors repo).

## Sync (ne pas casser le contrat) — voir docs/PERF_SYNC.md
- **Toute règle de jeu se modifie dans `server/src/engine.ts`, puis se recopie telle quelle** dans `server/cloudflare/src/engine.ts` (`cp` ; la parité est testée). Les adaptateurs (`server.ts`, `cloudflare/src/index.ts`) ne contiennent aucune règle. Le moteur est pur : pas de `Date.now()`, `Math.random()`, timer ni E/S (tout passe par `now`, `rng` et l'hôte).
- WS JSON. Client→serveur `hello{name,token?,v?}`,`input{dx,dz,seq}`,`attack{ability,target?}`,`ping`. Serveur→client `welcome`,`join`,`leave`,`state`,`damage`,`bossDefeated`,`pong`.
- **`welcome` est envoyé après `hello`** : une socket muette n'entre jamais dans le monde et est fermée au bout de 10 s. `token` = jeton secret du personnage (16 à 64 caractères base64url, tiré par le client, gardé en `localStorage`) : le serveur sauvegarde le profil sous son SHA-256. **Jamais de jeton dans les logs, le stockage ou les messages diffusés.** Sans jeton : jeu normal, sans sauvegarde. `v` est réservé au futur protocole compact.
- **Une session par jeton** : la précédente est fermée avec le code `4001` (« Connecté ailleurs ») et le client ne se reconnecte pas seul. Autres codes : `1013` serveur plein, `1008` pas de `hello`, `1011` profil illisible.
- `damage` = `{t:'damage',events:[{attacker,target,amount,crit,ability,x,z}]}` : dégâts décidés **serveur** (`rollHit`, critiques inclus) ; `target` = `'boss'` ou id joueur. Le client ne fait qu'afficher.
- Serveur **autoritaire**, tick **20 Hz**, `SPEED=6`, `WORLD_RADIUS=100`, bornes, sanitisation (message ≤ 4096 caractères, 120 messages/s par connexion).
- `state` : `{t:'state',players,tick,serverTime,boss}` ; joueur `{id,name,x,z,rot,ackSeq,hp,maxHp,level,dead,respawnIn}`.
- **Mort/Réapparition** : serveur seul décide (`RESPAWN_MS = 5000`, `canRespawn`) ; un mort ne bouge pas, n'attaque pas, n'est plus ciblé ; il revient 5 s plus tard au centre du village, à PV max, moins les frais de réapparition en or (jamais d'XP ni d'objet perdu).
- **`applyMove` identique** client/serveur Node/CF (**test de parité**). Client prédit + réconcilie ; remote interpolée.
- **Convergence vers le serveur**, pas parité bit-exacte ; voir limites honnêtes dans docs/PERF_SYNC.md.

## Résoudre un problème
1. `npm run ci`. 2. `npm run typecheck`. 3. tests `tests/`. 4. `npm run smoke:browser` si Chrome est disponible (vérifie HUD/DOM et exceptions, pas l'esthétique) ; noter ce qui n'est pas vérifié.
5. CI GitHub. 6. PR vers `master`, ne pas merger sans CI verte.

## Déployer
- Frontend **GitHub Pages** `https://stxtxm.github.io/mmorpg/` (auto via workflow `pages.yml` sur master, ou push `gh-pages`).
- Socket **Cloudflare** `wss://mmorpg-socket.sitizstorm.workers.dev` (workflow `deploy-cloudflare.yml`, secret `CLOUDFLARE_API_TOKEN`, ou `wrangler deploy` local).
- `VITE_WS_URL` au build frontend.

## Pipeline AI auto-dev — voir docs/AI_PIPELINE.md
- Les **bots habitants** vivent DANS le jeu (`server/{src,cloudflare/src}/bots.ts`, pilotés par `engine.ts`) : visibles par les joueurs, persistants côté Durable Object CF (et côté Node avec `DATA_DIR`), ils publient stats/anomalies sur `/bots/report`. **Quota gratuit oblige** : côté CF, sans humain l'alarme tourne **en continu à 0,5 Hz** (43 200 alarmes + `setAlarm` par jour, ~43 % des 100 000 requêtes/écritures DO/jour du plan gratuit — un pas de 2 s par alarme, décisions des bots toutes les 0,5 s simulées) : les bots jouent 24/7 et le rapport est toujours frais. `/bots/report` est une lecture **passive** : elle ne déclenche aucun tick. Ne jamais dépasser ~1 Hz en continu sans humain (2 Hz = 172 800/jour : dépassement garanti, cf. `server/cloudflare/src/lifecycle.ts` qui documente le budget).
- **Avec un humain côté CF, le tick 20 Hz tourne dans une boucle `setInterval` en mémoire** : aucune alarme ni `setAlarm` par tick (c'était 72 000 + 72 000 par heure). Une alarme « chien de garde » toutes les 30 s relance la boucle si le DO a été recréé et cadence les sauvegardes (monde et profils modifiés : au plus une écriture par minute chacun, plus une à la déconnexion). **Ne jamais remettre d'alarme ni d'écriture de stockage par tick ou par message.** Calcul complet : `docs/PERF_SYNC.md`.
- `bots.yml` (cron horaire) : collecte passive du rapport + session de playtest (serveur Node + bots habitants + bots clients WS, `npm run bots`, `scripts/bots/run.mjs`) → rapport TOUJOURS publié sur `bot-reports` → `ai-triage.yml` (opencode, modèles gratuits) crée des issues `ai:candidate` (correctifs mineurs : `ai:dev` posé automatiquement) et au plus une amélioration par run (mineure → `ai:dev` ; substantielle → `ai:amelioration`, décision humaine, sources citées après recherche web d'inspiration MMORPG).
- **Le pipeline doit proposer des issues tous les jours.** GitHub abandonne souvent les crons : dès 12 h sans triage de playtest réussi, la collecte relance une session de playtest (triage forcé), **même si le monde est en pause** (règle testée : `decideCollectTrigger`, `scripts/bots/triage-helper.mjs`). Optionnel mais recommandé : secret Worker `GITHUB_DISPATCH_TOKEN` pour que le cron Cloudflare, fiable, rappelle GitHub une fois par jour (`docs/DEPLOY.md`). Ne pas réintroduire de blocage sur `paused` ni de plafond du type « ≥ 2 `ai:amelioration` ouvertes » : ce sont eux qui ont éteint le pipeline.
- Un rapport `paused` ne déclenche ni triage d'anomalie ni fausse alerte de gel.
- **Équilibrage** : la simulation (`npm run sim`, `server/src/sim.ts`) joue le vrai moteur et compare ses indicateurs à `scripts/bots/balance-targets.json`. Un indicateur hors fourchette = UNE constante bougée d'UN pas (colonnes `constant`, `step`). Ne jamais toucher la politique du bot de référence (`bots.ts`) pour corriger un indicateur, ni réactiver ou proposer le boss.
- Issues mineures (correctifs/patchs à impact léger, périmètre confiné) : `ai:dev` posé automatiquement par le triage au moment de la création ; les autres attendent le label humain `ai:dev` → `ai-dev.yml` (opencode implémente, PR ; checkpoint de la branche `ai/issue-N` entre modèles en cas de timeout/quota, `ai:blocked` seulement sans checkpoint, retry différé automatique des `ai:blocked` par le watchdog après 12 h, max 3) → `ai-review.yml` (opencode review + CI → squash merge → deploy Pages/CF).
- Pas de clé API pour les modèles : OpenCode utilise la chaîne Kilo gratuite de `scripts/ai/run-opencode.sh`. **Aucun jeton personnel** dans les workflows AI : ils n'utilisent que `GITHUB_TOKEN` (borné à ce dépôt, à la durée du job et au bloc `permissions:`). Un jeton personnel placerait tout le compte de son propriétaire entre les mains d'agents LLM qui lisent du texte public ; les relais existent sans lui (le watchdog lance `ai-dev`, `ai-review` lance la CI et les déploiements).

## Limites connues
Voir README + docs/PERF_SYNC.md + docs/GAMEPLAY.md : pas de collision avec les bâtiments, pas de comptes (la sauvegarde d'un joueur tient au jeton gardé par son navigateur : ni récupération ni changement d'appareil), anti-triche, groupes/guilde, rooms multiples ; socket sans auth ; snapshot JSON complet pour tous (~107 Ko par `state` à 500 joueurs : protocole compact et zone d'intérêt à faire) ; côté CF, les messages entrants comptent dans le quota (jusqu'à 5 400 requêtes par heure et par joueur en mouvement) ; perf rendu non mesurée navigateur.
