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
```
- **Unitaires (vitest)** :
  - `tests/sync.test.ts` (movement, facing, réconciliation, interpolation),
  - `tests/parity.test.ts` (**parité applyMove client↔Node↔CF** + constantes ; `engine.ts`, `ratelimit.ts`, `zones.ts`, `protocol.ts` identiques Node↔CF),
  - `tests/engine.test.ts` (**moteur de jeu sans socket** : hôte factice, horloge factice, hasard à graine — `hello`/`welcome`, mouvement autoritaire et bornes, zone verrouillée, kill d'un sanglier, quête, boutique, potion, mort/réapparition, chat, persistance par jeton, profil corrompu, même jeton → `4001`, profils modifiés, anti-spam, messages invalides ou > 4096 caractères, 12 bots pendant 10 min sans anomalie critique, régime « bots seuls », sauvegarde du monde),
  - `tests/server-node.test.ts` (**adaptateur Node sur de vraies sockets**, port libre : entrée au `hello`, délai de `hello`, `MAX_PLAYERS`, trame trop grosse, battement de cœur, sauvegardes fichier sans jeton en clair, même jeton → `4001`, profil illisible),
  - `tests/gameplay.test.ts` (contenu RPG, inventaire, cycle des quêtes, boutique, potions, **parité Node↔CF**),
  - `tests/mobs.test.ts` (apparition en anneau hors village, passivité, aggro après coup, leash, respawn, butin, **parité Node↔CF**),
  - `tests/bots.test.ts` (décisions des bots, audit du monde, **parité Node↔CF**),
  - `tests/bundle-imports.test.ts` (aucun import du barrel `@babylonjs/core` dans `client/src` : garde-fou de taille de bundle),
  - `tests/combat.test.ts`, `tests/boss-balance.test.ts`, `tests/boss-telegraph.test.ts`, `tests/combatlog.test.ts`, `tests/damage-events.test.ts`, `tests/daynight.test.ts`, `tests/perf.test.ts`, `tests/ratelimit.test.ts`, `tests/asset-gen.test.ts`.
- **Intégration WS réelle** : `tests/server-ws.mjs` (+ `scripts/test-server-ci.mjs` spawn/kill) : `welcome`, `state`, `serverTime`, `tick`, `ackSeq` avancé, **apparition au centre du village**, catalogue RPG, mobs hors du village, quête fedex acceptée puis rendue (or gagné), quête de chasse progressive après un kill, XP, chat. Le boss doit être absent de `welcome` et `state` (désactivé volontairement). Puis scénario **jeton** : reconnexion avec le même jeton → quête, objets et position restaurés ; troisième session concurrente → l'ancienne est fermée en `4001` ; le jeton n'apparaît dans aucun message reçu. Les bots habitants sont désactivés (`BOTS_IN_GAME=0`) pour un run déterministe.
- **Session de bots** : `scripts/bots/run.mjs` démarre le serveur avec des bots habitants, connecte des bots clients WS, collecte `GET /bots/report`, détecte des anomalies et écrit TOUJOURS `bot-reports/<stamp>/summary.json` + `events.jsonl`.
- **Cycle de vie DO** (`tests/do-lifecycle.test.ts`) : alarme à 0,5 Hz sans humain (budget du quota vérifié), alarme de garde toutes les 30 s avec un joueur (le tick 20 Hz tourne en mémoire : 120 alarmes/h), plafond de connexions et délai de `hello`, reprise du monde d'avant le moteur partagé ; le cron ne rappelle GitHub qu'une fois par jour. La collecte (`scripts/bots/collect.mjs`) traite un rapport `paused` sans fausse alerte « tick gelé / bots immobiles ».
- **Pipeline AI** (`tests/pipeline.test.ts`, `tests/pipeline-scripts.test.ts`, sans réseau ni GitHub) : structure des workflows (trois jobs, droits de chaque job, ni jeton ni secret dans le job `llm`, entrée `dry_run`) ; `run-opencode.sh` face à un faux `opencode` placé sur le `PATH` (mur de quota, sortie attendue absente, budget) ; porte de la collecte (`decideCollectTrigger` : forçage ou anomalie → triage ; 12 h sans triage de playtest réussi → session de playtest, même monde en pause ; triage en cours ou échoué depuis moins de 4 h → rien) ; `planIssues`, `devGate`, `decideMerge` (avec un test rétrospectif sur les 23 PR AI déjà mergées) ; `dev-patch.sh` sur des dépôts git locaux (reprise, conflit, bail, branche d'un humain, dry-run).
- **Smoke navigateur** (`npm run smoke:browser`, Chrome headless + WebGL logiciel, non bloquant en CI) : charge le client réel, entre dans le monde, vérifie le HUD et la connexion WS, ouvre le journal, déplace le joueur vers le maire, ouvre son dialogue et accepte une quête. Il vérifie aussi que les bots habitants sont présents dans le rapport serveur.
- **CF** : `server/cloudflare` typecheck + vérification **manuelle** en local (`npx wrangler dev --local`, client WS jetable) : `welcome` après `hello`, mouvement, kill, reconnexion par jeton, `4001`, limites réseau, plafond de 1000 connexions, ré-hydratation après perte de mémoire, reprise de l'ancien stockage, aucune alarme ni `setAlarm` par tick (compteurs de l'explorateur local `/cdn-cgi/local/explorer`). Pas de runtime CF en CI sans secret.

## Non vérifié ici
**Rendu visuel** (le smoke navigateur vérifie le DOM/HUD et l'absence d'exception, pas l'esthétique), ergonomie mobile réelle sur appareil, FPS/GPU ; CF déployé (testé en local via `wrangler dev`, pas le runtime de prod). CI vérifie build+tests, pas pixels ni FPS.

## CI (GitHub Actions)
`.github/workflows/ci.yml`, sur chaque PR et chaque push sur `master` :
- `typecheck + build + tests` (requis) : une seule étape, build (le typage client et serveur en fait partie), typage des scripts, test WS ; vitest tourne en parallèle. `npm run ci` reste séquentiel en local.
- `typecheck Cloudflare worker` (requis) : typecheck du worker, puis `wrangler deploy --dry-run` (rien n'est déployé).
- `workflows YAML valides` : actionlint 1.7.12, shellcheck compris (configuration `.github/actionlint.yaml`), et `bash -n scripts/ai/*.sh`. En local : `docker run --rm -v "$PWD":/repo -w /repo rhysd/actionlint:1.7.12 -color=false`.
- `smoke navigateur (non bloquant)` : smoke desktop, puis mobile (`MOBILE=1`).

Pipeline AI : `docs/AI_PIPELINE.md`.
