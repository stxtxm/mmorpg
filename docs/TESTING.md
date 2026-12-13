# Testing

## Local
```
npm install
npm run ci          # typecheck + build + vitest + test WS serveur  (gate CI)
npm run typecheck   # client + serveur Node
npm run build       # client(PWA) + serveur
npm test            # vitest
npm run test:server-ci
npm run bots        # session de bots (serveur local + rapport bot-reports/)
npm run sim         # simulation d'équilibrage sur le vrai moteur → balance.json (voir plus bas)
```
- **Unitaires (vitest)** :
  - `tests/sync.test.ts` (movement, facing, réconciliation, interpolation),
  - `tests/parity.test.ts` (**parité applyMove client↔Node↔CF** + constantes ; `engine.ts`, `ratelimit.ts`, `zones.ts`, `protocol.ts` identiques Node↔CF),
  - `tests/engine.test.ts` (**moteur de jeu sans socket** : hôte factice, horloge factice, hasard à graine — `hello`/`welcome`, mouvement autoritaire et bornes, zone verrouillée, kill d'un sanglier, quêtes (proximité du donneur et du receveur, jamais le `npc` envoyé), boutique, revente, équipement, potions à délai, frais de réapparition, contrats du jour et bascule à minuit UTC, ciblage et compétence de zone, partage par contribution, densité, attaque à vue, meute, régénération, mort/réapparition, chat, persistance par jeton, profil corrompu ou au-dessus du niveau maximal, même jeton → `4001`, profils modifiés, anti-spam, messages invalides ou > 4096 caractères, 12 bots pendant 10 min sans anomalie critique avec la télémétrie `balance`, renaissance d'un bot au bout du contenu, régime « bots seuls », sauvegarde du monde),
  - `tests/server-node.test.ts` (**adaptateur Node sur de vraies sockets**, port libre : entrée au `hello`, délai de `hello`, `MAX_PLAYERS`, trame trop grosse, battement de cœur, sauvegardes fichier sans jeton en clair, même jeton → `4001`, profil illisible),
  - `tests/gameplay.test.ts` (contenu RPG, inventaire, cycle des quêtes, boutique, potions, **parité Node↔CF**),
  - `tests/mobs.test.ts` (apparition en anneau hors village, passivité, aggro après coup, leash, respawn, butin, **parité Node↔CF**),
  - `tests/bots.test.ts` (politique du bot de référence : riposte, potion sous 20 %, jamais de fuite, repos, courses, élites, exploration, renaissance ; audit du monde ; signaux du triage ; `buildBalance` ; **parité Node↔CF**),
  - `tests/balance.test.ts` (simulation courte à graine fixe : déterministe, aucune anomalie de l'audit, or conservé — gagné − dépensé = porté —, un bot seul au niveau 4 en 15 min simulées ; chaque fourchette de `scripts/bots/balance-targets.json` désigne un indicateur réel),
  - `tests/combat.test.ts`, `tests/boss-balance.test.ts`, `tests/boss-telegraph.test.ts`, `tests/combatlog.test.ts`, `tests/damage-events.test.ts`, `tests/daynight.test.ts`, `tests/perf.test.ts`, `tests/ratelimit.test.ts`, `tests/asset-gen.test.ts`.
- **Intégration WS réelle** : `tests/server-ws.mjs` (+ `scripts/test-server-ci.mjs` spawn/kill) : `welcome`, `state`, `serverTime`, `tick`, `ackSeq` avancé, **apparition au centre du village**, catalogue RPG, mobs hors du village, quête fedex acceptée puis rendue (or gagné), quête de chasse progressive après un kill, XP, chat. Le boss doit être absent de `welcome` et `state` (désactivé volontairement). Puis scénario **jeton** : reconnexion avec le même jeton → quête, objets et position restaurés ; troisième session concurrente → l'ancienne est fermée en `4001` ; le jeton n'apparaît dans aucun message reçu. Les bots habitants sont désactivés (`BOTS_IN_GAME=0`) pour un run déterministe.
- **Simulation d'équilibrage** (`npm run sim`, `server/src/sim.ts`) : le VRAI `GameEngine` joué par ses bots de référence, à pas fixe de 50 ms, horloge et hasard semés, sans réseau ; aucune règle n'y est réécrite. Options `--worlds` (mondes indépendants), `--bots` (par monde), `--hours`, `--seed`, `--stagger` (un bot de plus toutes les N secondes), `--out` (défaut `balance.json`), `--targets`. Le fichier contient les indicateurs (`balance`), le coût d'un pas moteur en temps CPU du processus, insensible à la charge de la machine (`perf`), les anomalies de l'audit et la comparaison aux fourchettes (`checks` : `ok` vrai, faux, ou `null` = non jugé). Scénarios de référence (dans `scripts/bots/balance-targets.json`) : **A, solo** `npm run sim -- --worlds 12 --bots 1 --hours 9` (juge le jeu) ; **B, foule** `npm run sim -- --bots 100 --hours 4 --stagger 60 --out balance-foule.json` (juge la densité et le partage). Mesures et durées : `docs/GAMEPLAY.md`. La sortie console liste les indicateurs hors cible. Ne jamais juger un taux de mort sur moins de 100 heures-bot.
- **Session de bots** : `scripts/bots/run.mjs` démarre le serveur avec des bots habitants, connecte des bots clients WS, collecte `GET /bots/report`, détecte des anomalies et écrit TOUJOURS `bot-reports/<stamp>/summary.json` + `events.jsonl`.
- **Cycle de vie DO** (`tests/do-lifecycle.test.ts`) : alarme à 0,5 Hz sans humain (budget du quota vérifié), alarme de garde toutes les 30 s avec un joueur (le tick 20 Hz tourne en mémoire : 120 alarmes/h), plafond de connexions et délai de `hello`, reprise du monde d'avant le moteur partagé ; le cron ne rappelle GitHub qu'une fois par jour. La collecte (`scripts/bots/collect.mjs`) traite un rapport `paused` sans fausse alerte « tick gelé / bots immobiles ».
- **Porte de la collecte** (`tests/pipeline.test.ts`, `decideCollectTrigger`) : forçage ou anomalie → triage ; monde en pause + 20 h sans triage réussi → session quotidienne de playtest ; triage en cours ou échoué depuis moins de 4 h → rien.
- **Smoke navigateur** (`npm run smoke:browser`, Chrome headless + WebGL logiciel, non bloquant en CI) : charge le client réel, entre dans le monde, vérifie le HUD et la connexion WS, ouvre le journal, déplace le joueur vers le maire, ouvre son dialogue et accepte une quête. Il vérifie aussi que les bots habitants sont présents dans le rapport serveur.
- **CF** : `server/cloudflare` typecheck + vérification **manuelle** en local (`npx wrangler dev --local`, client WS jetable) : `welcome` après `hello`, mouvement, kill, reconnexion par jeton, `4001`, limites réseau, plafond de 1000 connexions, ré-hydratation après perte de mémoire, reprise de l'ancien stockage, aucune alarme ni `setAlarm` par tick (compteurs de l'explorateur local `/cdn-cgi/local/explorer`). Pas de runtime CF en CI sans secret.

## Non vérifié ici
**Rendu visuel** (le smoke navigateur vérifie le DOM/HUD et l'absence d'exception, pas l'esthétique), ergonomie mobile réelle sur appareil, FPS/GPU ; CF déployé (testé en local via `wrangler dev`, pas le runtime de prod). CI vérifie build+tests, pas pixels ni FPS.

## CI (GitHub Actions)
`.github/workflows/ci.yml` sur PR + `master` (typecheck, build, vitest, test WS, typecheck CF, YAML des workflows). Pipeline AI : `docs/AI_PIPELINE.md`.
