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
server/                 serveur Node + ws autoritaire (alternative/LAN, pas lancé sur NAS)
  src/index.ts          HTTP /bots/report + WS, tick 20Hz, ackSeq, serverTime, sanitisation, bots, quêtes, mobs
  src/gameplay.ts       contenu RPG (objets, PNJ, quêtes, boutique, potions) + règles pures
  src/mobs.ts           apparition autour du village + IA des mobs + butin
  src/bots.ts           IA des bots habitants + audit du monde (QA)
  src/movement.ts       applyMove pur (parité testée)
  src/protocol.ts
server/cloudflare/      Cloudflare Worker + Durable Objects (socket déployé)
  src/index.ts  src/movement.ts  src/gameplay.ts  src/mobs.ts  src/bots.ts  wrangler.toml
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
```
Serveur CF : `cd server/cloudflare && npm ci && npx wrangler deploy` (auth CF hors repo).

## Sync (ne pas casser le contrat) — voir docs/PERF_SYNC.md
- WS JSON. Client→serveur `hello`,`input{dx,dz,seq}`,`attack{ability}`,`ping`. Serveur→client `welcome`,`join`,`leave`,`state`,`damage`,`bossDefeated`,`pong`.
- `damage` = `{t:'damage',events:[{attacker,target,amount,crit,ability,x,z}]}` : dégâts décidés **serveur** (`rollHit`, critiques inclus) ; `target` = `'boss'` ou id joueur. Le client ne fait qu'afficher.
- Serveur **autoritaire**, tick **20 Hz**, `SPEED=6`, `WORLD_RADIUS=50`, bornes, sanitisation.
- `state` : `{t:'state',players,tick,serverTime,boss}` ; joueur `{id,name,x,z,rot,ackSeq,hp,maxHp,level,dead,respawnIn}`.
- **Mort/Réapparition** : serveur seul décide (`RESPAWN_MS = 5000`, `canRespawn`) ; un mort ne bouge pas, n'attaque pas, n'est plus ciblé ; il revient à PV max sur une nouvelle position.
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
- Les **bots habitants** vivent DANS le jeu (`server/{src,cloudflare/src}/bots.ts`) : visibles par les joueurs, persistants côté Durable Object CF, ils publient stats/anomalies sur `/bots/report`. **Quota gratuit oblige** : côté CF, sans humain l'alarme tourne **en continu à 0,5 Hz** (43 200 alarmes + `setAlarm` par jour, ~43 % des 100 000 requêtes/écritures DO/jour du plan gratuit — décision toutes les 2 s, dt=2 par tick) : les bots jouent 24/7 et le rapport est toujours frais. `/bots/report` est une lecture **passive** : elle ne déclenche aucun tick. Ne jamais dépasser ~1 Hz en continu sans humain (2 Hz = 172 800/jour : dépassement garanti, cf. `server/cloudflare/src/lifecycle.ts` qui documente le budget).
- `bots.yml` (cron horaire) : collecte passive du rapport + session de playtest (serveur Node + bots habitants + bots clients WS, `npm run bots`, `scripts/bots/run.mjs`) → rapport TOUJOURS publié sur `bot-reports` → `ai-triage.yml` (opencode, modèles gratuits) crée des issues `ai:candidate` (correctifs mineurs : `ai:dev` posé automatiquement) et au plus une amélioration par run (mineure → `ai:dev` ; substantielle → `ai:amelioration`, décision humaine, sources citées après recherche web d'inspiration MMORPG).
- **Le pipeline doit proposer des issues tous les jours.** GitHub abandonne souvent les crons : dès 12 h sans triage de playtest réussi, la collecte relance une session de playtest (triage forcé), **même si le monde est en pause** (règle testée : `decideCollectTrigger`, `scripts/bots/triage-helper.mjs`). Optionnel mais recommandé : secret Worker `GITHUB_DISPATCH_TOKEN` pour que le cron Cloudflare, fiable, rappelle GitHub une fois par jour (`docs/DEPLOY.md`). Ne pas réintroduire de blocage sur `paused` ni de plafond du type « ≥ 2 `ai:amelioration` ouvertes » : ce sont eux qui ont éteint le pipeline.
- Un rapport `paused` ne déclenche ni triage d'anomalie ni fausse alerte de gel.
- Issues mineures (correctifs/patchs à impact léger, périmètre confiné) : `ai:dev` posé automatiquement par le triage au moment de la création ; les autres attendent le label humain `ai:dev` → `ai-dev.yml` (opencode implémente, PR ; checkpoint de la branche `ai/issue-N` entre modèles en cas de timeout/quota, `ai:blocked` seulement sans checkpoint, retry différé automatique des `ai:blocked` par le watchdog après 12 h, max 3) → `ai-review.yml` (opencode review + CI → squash merge → deploy Pages/CF).
- Pas de clé API pour les modèles : OpenCode utilise la chaîne Kilo gratuite de `scripts/ai/run-opencode.sh`. **Aucun jeton personnel** dans les workflows AI : ils n'utilisent que `GITHUB_TOKEN` (borné à ce dépôt, à la durée du job et au bloc `permissions:`). Un jeton personnel placerait tout le compte de son propriétaire entre les mains d'agents LLM qui lisent du texte public ; les relais existent sans lui (le watchdog lance `ai-dev`, `ai-review` lance la CI et les déploiements).

## Limites connues
Voir README + docs/PERF_SYNC.md + docs/GAMEPLAY.md : pas de collision avec les bâtiments, persistance des joueurs (seule celle des bots CF existe), anti-triche, groupes/guilde, rooms multiples ; socket CF sans auth ; perf rendu non mesurée navigateur.
