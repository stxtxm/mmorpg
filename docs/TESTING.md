# Testing

## Local
```
npm install
npm run ci          # typecheck + build + vitest + test WS serveur  (gate CI)
npm run typecheck   # client + serveur Node + scripts .mjs (tsconfig.scripts.json, checkJs)
npm run build       # client(PWA) + serveur
npm test            # vitest
npm run test:server-ci
npm run bots        # session de bots (serveur local + rapport bot-reports/)
npm run loadtest    # test de charge du serveur Node (hors CI, voir plus bas)
```
- **Unitaires (vitest)** :
  - `tests/sync.test.ts` (movement, facing, réconciliation, interpolation ; protocole v2 : intention quantifiée et cadence d'envoi, rejeu de l'historique, décalage d'horloge, « maintien » des entités immobiles),
  - `tests/sync-v2.test.ts` (**prédiction du client v2 face au vrai moteur**, latence et gigue simulées à la milliseconde : position exacte sous latence constante, erreur bornée par gigue × vitesse, stick balayé = 10 entrées par seconde au plus, mort puis réapparition),
  - `tests/parity.test.ts` (**parité applyMove client↔Node↔CF** + constantes ; `engine.ts`, `ratelimit.ts`, `zones.ts`, `protocol.ts` identiques Node↔CF),
  - `tests/engine.test.ts` (**moteur de jeu sans socket** : hôte factice, horloge factice, hasard à graine — `hello`/`welcome`, mouvement autoritaire et bornes, mouvement intégré sur l'horloge (100 entrées par seconde ou un tick en retard ne changent pas la vitesse), zone verrouillée, **protocole v2** (négociation, sessions v1 et v2 dans le même monde, entrée/sortie/hystérésis de la zone d'intérêt, delta : entité inchangée jamais renvoyée et joueur immobile au calme = aucun message, champs lents envoyés une fois puis seulement s'ils changent, bloc `me`, plafond de foule, monstre tué puis réapparu, dégâts filtrés par la distance mais toujours remis à l'attaquant et à la cible, chat des bots plafonné), kill d'un sanglier, quête, boutique, potion, mort/réapparition, chat, persistance par jeton, profil corrompu, même jeton → `4001`, profils modifiés, anti-spam, messages invalides ou > 4096 caractères, 12 bots pendant 10 min sans anomalie critique, décisions des bots étalées sur les ticks, régime « bots seuls », sauvegarde du monde),
  - `tests/server-node.test.ts` (**adaptateur Node sur de vraies sockets**, port libre : entrée au `hello`, délai de `hello`, `MAX_PLAYERS`, trame trop grosse, battement de cœur, sauvegardes fichier sans jeton en clair, même jeton → `4001`, profil illisible),
  - `tests/gameplay.test.ts` (contenu RPG, inventaire, cycle des quêtes, boutique, potions, **parité Node↔CF**),
  - `tests/mobs.test.ts` (apparition en anneau hors village, passivité, aggro après coup, leash, respawn, butin, **parité Node↔CF**),
  - `tests/bots.test.ts` (décisions des bots, audit du monde, **parité Node↔CF**),
  - `tests/bundle-imports.test.ts` (aucun import du barrel `@babylonjs/core` dans `client/src` : garde-fou de taille de bundle),
  - `tests/combat.test.ts`, `tests/boss-balance.test.ts`, `tests/boss-telegraph.test.ts`, `tests/combatlog.test.ts`, `tests/damage-events.test.ts`, `tests/daynight.test.ts`, `tests/perf.test.ts`, `tests/ratelimit.test.ts`, `tests/asset-gen.test.ts`.
- **Intégration WS réelle** : `tests/server-ws.mjs` (+ `scripts/test-server-ci.mjs` spawn/kill) : `welcome`, `state`, `serverTime`, `tick`, `ackSeq` avancé, **apparition au centre du village**, catalogue RPG, mobs hors du village, quête fedex acceptée puis rendue (or gagné), quête de chasse progressive après un kill, XP, chat. Le boss doit être absent de `welcome` et `state` (désactivé volontairement). Puis scénario **jeton** : reconnexion avec le même jeton → quête, objets et position restaurés ; troisième session concurrente → l'ancienne est fermée en `4001` ; le jeton n'apparaît dans aucun message reçu. Enfin scénario **v2** : un client `hello.v = 2` à côté d'un client v1 — `welcome.v = 2` avec soi seul et `online`, annonces `pn`/`mn`, marche d'une seconde = 6 u avec des blocs `me` à 10 Hz, aucun message hérité reçu (`state`, `join`, `leave`, `damage`), le client v1 voit le joueur v2 bouger dans `state`, départ du v1 = `pg`. Les bots habitants sont désactivés (`BOTS_IN_GAME=0`) pour un run déterministe.
- **Session de bots** : `scripts/bots/run.mjs` démarre le serveur avec des bots habitants, connecte des bots clients WS, collecte `GET /bots/report`, détecte des anomalies et écrit TOUJOURS `bot-reports/<stamp>/summary.json` + `events.jsonl`.
- **Cycle de vie DO** (`tests/do-lifecycle.test.ts`) : alarme à 0,5 Hz sans humain (budget du quota vérifié), alarme de garde toutes les 30 s avec un joueur (le tick 20 Hz tourne en mémoire : 120 alarmes/h), plafond de connexions et délai de `hello`, reprise du monde d'avant le moteur partagé ; le cron rappelle GitHub 4 fois par jour (heure UTC % 6 === 5) ; jauge du quota (cumul du jour UTC, remise à zéro au changement de jour, jauge illisible ignorée). La collecte (`scripts/bots/collect.mjs`) traite un rapport `paused` sans fausse alerte « tick gelé / bots immobiles ».
- **Pipeline AI** (`tests/pipeline.test.ts`, `tests/pipeline-scripts.test.ts`, sans réseau ni GitHub) : structure des workflows (trois jobs, droits de chaque job, ni jeton ni secret dans le job `llm`, entrée `dry_run`) ; `run-opencode.sh` face à un faux `opencode` placé sur le `PATH` (mur de quota, sortie attendue absente, budget) ; porte de la collecte (`decideCollectTrigger` : forçage ou anomalie → triage ; 12 h sans triage de playtest réussi → session de playtest, même monde en pause ; triage en cours ou échoué depuis moins de 4 h → rien) ; `planIssues`, `devGate`, `decideMerge` (avec un test rétrospectif sur les 23 PR AI déjà mergées) ; `dev-patch.sh` sur des dépôts git locaux (reprise, conflit, bail, branche d'un humain, dry-run).
- **Smoke navigateur** (`npm run smoke:browser`, Chrome headless + WebGL logiciel, non bloquant en CI) : charge le client réel, entre dans le monde, vérifie le HUD et la connexion WS, ouvre le journal, la carte et le chat, déplace le joueur vers le maire (touche tenue jusqu'à ce que le jeu propose « Parler », relâchée à l'image près, verdict tenu 3 images et 1 s après l'arrêt, au plus 3 appuis d'une image en arrière si l'arrêt a fait dépasser le maire : indépendant du débit d'images jusqu'à 1,3 s par image, au-delà une seule image de marche dépasse la portée), ouvre son dialogue et accepte une quête. À chaque étape il **échoue** si deux blocs du HUD se recouvrent, si une cible interactive fait moins de 44 px ou si un texte de bouton est coupé ; à lancer aussi avec `MOBILE=1` et `MOBILE=landscape`. Sur une machine lente ou chargée, `SMOKE_WAIT_SCALE` (2, 3…) allonge chaque attente et chaque appel CDP, `SMOKE_TIMEOUT_MS` le chien de garde global. Il vérifie aussi que les bots habitants sont présents dans le rapport serveur. Le client vise `ws://localhost:2567` : sur un autre `PORT`, construire le client avec `VITE_WS_URL=ws://localhost:<PORT>`.
- **CF** : `server/cloudflare` typecheck + vérification **manuelle** en local (`npx wrangler dev --local`, client WS jetable ; `WS_URL=ws://127.0.0.1:<port> node tests/server-ws.mjs` rejoue aussi les scénarios v1, jeton et v2 contre le Worker) : `welcome` après `hello`, session v2 à côté d'une session v1, mouvement, kill, reconnexion par jeton, `4001`, limites réseau, plafond de 1000 connexions, ré-hydratation après perte de mémoire, reprise de l'ancien stockage, aucune alarme ni `setAlarm` par tick (compteurs de l'explorateur local `/cdn-cgi/local/explorer`). Pas de runtime CF en CI sans secret.

## Test de charge (`npm run loadtest`, hors CI)
`scripts/loadtest.mjs` lance le serveur Node construit (`npm run build -w server` d'abord), y connecte N clients WebSocket simulés et écrit une ligne JSON : Ko/s et messages/s descendants par client, messages montants, durée moyenne du tick (`/bots/report`), temps CPU du processus serveur, voisinage suivi (v2).

```
npm run loadtest -- --proto 2 --clients 300 --bots 200 --seconds 20            # foule dense : tout le monde au village
npm run loadtest -- --proto 2 --clients 60 --bots 12 --spread                  # dispersés : cas typique
npm run loadtest -- --proto 1 --clients 300                                    # référence v1
npm run loadtest -- --proto 2 --clients 300 --bots 200 --mobs 400              # harde gonflée
npm run loadtest -- --proto 2 --clients 300 --bots 200 --max-kb-per-client 20 --max-tick-avg-ms 10   # seuils : code de sortie 1
```
- `--proto 1|2` (2), `--clients` (100), `--bots` (0), `--seconds` (12, fenêtre de mesure), `--spread` (les clients marchent d'abord 15 s chacun dans sa direction), `--mobs N` (variable `LOADTEST_MOBS` du serveur : harde de base répétée jusqu'à N, pour les tests de charge seulement), `--port` (2967), `--server` (chemin d'un autre `index.js`, par exemple une version précédente).
- Clients simulés : 80 % en mouvement, direction changée toutes les 1 à 3 s, une attaque toutes les ~700 ms ; en v1 l'entrée est renvoyée 30 fois par seconde, en v2 seulement au changement, avec un `ping` par seconde.
- Avec un seuil, le script sort en code 1 si le seuil est dépassé ou si un client a été déconnecté ; `failed` liste les raisons.
- **Limites** : générateur de charge et serveur partagent la machine et la boucle locale (le serveur paie aussi le coût noyau de la réception, et rien ne mesure une vraie bande passante) ; les chiffres dépendent de la charge de la machine — relever le temps mur (`tickAvgMs`) ET le temps CPU (`serverCpuMsPerTick`), garder le meilleur de plusieurs passages. Résultats de référence : `docs/PERF_SYNC.md`.

## Non vérifié ici
**Rendu visuel** (le smoke navigateur vérifie le DOM, la mise en page du HUD et l'absence d'exception, pas l'esthétique), ergonomie mobile réelle sur appareil, FPS/GPU ; CF déployé (testé en local via `wrangler dev`, pas le runtime de prod). CI vérifie build+tests, pas pixels ni FPS.

## CI (GitHub Actions)
`.github/workflows/ci.yml`, sur chaque PR et chaque push sur `master` :
- `typecheck + build + tests` (requis) : une seule étape, build (le typage client et serveur en fait partie), typage des scripts, test WS ; vitest tourne en parallèle. `npm run ci` reste séquentiel en local.
- `typecheck Cloudflare worker` (requis) : typecheck du worker, puis `wrangler deploy --dry-run` (rien n'est déployé).
- `workflows YAML valides` : actionlint 1.7.12, shellcheck compris (configuration `.github/actionlint.yaml`), et `bash -n scripts/ai/*.sh`. En local : `docker run --rm -v "$PWD":/repo -w /repo rhysd/actionlint:1.7.12 -color=false`.
- `smoke navigateur (non bloquant)` : smoke desktop, puis mobile (`MOBILE=1`).

Pipeline AI : `docs/AI_PIPELINE.md`.
