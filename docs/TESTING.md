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
```
- **Unitaires (vitest)** :
  - `tests/sync.test.ts` (movement, facing, réconciliation, interpolation),
  - `tests/parity.test.ts` (**parité applyMove client↔Node↔CF** + constantes),
  - `tests/gameplay.test.ts` (contenu RPG, inventaire, cycle des quêtes, boutique, potions, **parité Node↔CF**),
  - `tests/mobs.test.ts` (apparition en anneau hors village, passivité, aggro après coup, leash, respawn, butin, **parité Node↔CF**),
  - `tests/bots.test.ts` (décisions des bots, audit du monde, **parité Node↔CF**),
  - `tests/combat.test.ts`, `tests/boss-balance.test.ts`, `tests/boss-telegraph.test.ts`, `tests/combatlog.test.ts`, `tests/damage-events.test.ts`, `tests/daynight.test.ts`, `tests/perf.test.ts`, `tests/ratelimit.test.ts`, `tests/asset-gen.test.ts`.
- **Intégration WS réelle** : `tests/server-ws.mjs` (+ `scripts/test-server-ci.mjs` spawn/kill) : `welcome`, `state`, `serverTime`, `tick`, `ackSeq` avancé, **apparition au centre du village**, catalogue RPG, mobs hors du village, quête fedex acceptée puis rendue (or gagné), quête de chasse progressive après un kill, XP, chat. Le boss doit être présent et cohérent dans `welcome` et `state` (`BOSS_ENABLED=true`). Les bots habitants sont désactivés (`BOTS_IN_GAME=0`) pour un run déterministe.
- **Session de bots** : `scripts/bots/run.mjs` démarre le serveur avec des bots habitants, connecte des bots clients WS, collecte `GET /bots/report`, détecte des anomalies et écrit TOUJOURS `bot-reports/<stamp>/summary.json` + `events.jsonl`.
- **Cycle de vie DO** (`tests/do-lifecycle.test.ts`) : l'alarme est coupée sans humain (aucune requête 24/7), 20 Hz avec un joueur, 2 Hz pendant la fenêtre cron ; le cron ne rappelle GitHub qu'une fois par jour. La collecte (`scripts/bots/collect.mjs`) traite un rapport `paused` sans fausse alerte « tick gelé / bots immobiles ».
- **Porte de la collecte** (`tests/pipeline.test.ts`, `decideCollectTrigger`) : forçage ou anomalie → triage ; monde en pause + 20 h sans triage réussi → session quotidienne de playtest ; triage en cours ou échoué depuis moins de 4 h → rien.
- **Smoke navigateur** (`npm run smoke:browser`, Chrome headless + WebGL logiciel, non bloquant en CI) : charge le client réel, entre dans le monde, vérifie le HUD et la connexion WS, ouvre le journal, déplace le joueur vers le maire, ouvre son dialogue et accepte une quête. Il vérifie aussi que les bots habitants sont présents dans le rapport serveur.
- **CF** : `server/cloudflare` typecheck + **empirique WSS** `welcome/state/ackSeq` + `/bots/report` (vérifié en local avec `wrangler dev` : quêtes, mobs, bots, persistance après redémarrage du DO). (pas de runtime CF en CI sans secret).

## Non vérifié ici
**Rendu visuel** (le smoke navigateur vérifie le DOM/HUD et l'absence d'exception, pas l'esthétique), ergonomie mobile réelle sur appareil, FPS/GPU ; CF déployé (testé en local via `wrangler dev`, pas le runtime de prod). CI vérifie build+tests, pas pixels ni FPS.

## CI (GitHub Actions)
`.github/workflows/ci.yml` sur PR + `master` (typecheck, build, vitest, test WS, typecheck CF, YAML des workflows). Pipeline AI : `docs/AI_PIPELINE.md`.
