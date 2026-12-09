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
  src/main.ts           scène + sync + perf
  src/input.ts          clavier ZQSD AZERTY + flèches + tactile, remap
  src/hud.ts            HUD accessible + joystick
  src/net/sync.ts       sync PUR testé (applyMove/reconcile/interpolation)
  src/protocol.ts       protocole WS
server/                 serveur Node + ws autoritaire (alternative/LAN, pas lancé sur NAS)
  src/index.ts          tick 20Hz, ackSeq, serverTime, sanitisation
  src/movement.ts       applyMove pur (parité testée)
  src/protocol.ts
server/cloudflare/      Cloudflare Worker + Durable Objects (socket déployé)
  src/index.ts  src/movement.ts  wrangler.toml
scripts/                gen-icons, test-server-ci
tests/                  vitest (sync/parité) + intégration WS
.github/workflows/      CI + Pages + Cloudflare
docs/                   ARCHITECTURE / TESTING / DEPLOY / PERF_SYNC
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
1. `npm run ci`. 2. `npm run typecheck`. 3. tests `tests/`. 4. pas de visuel navigateur ici — noter ce qui n'est pas vérifié.
5. CI GitHub. 6. PR vers `master`, ne pas merger sans CI verte.

## Déployer
- Frontend **GitHub Pages** `https://stxtxm.github.io/mmorpg/` (auto via workflow `pages.yml` sur master, ou push `gh-pages`).
- Socket **Cloudflare** `wss://mmorpg-socket.sitizstorm.workers.dev` (workflow `deploy-cloudflare.yml`, secret `CLOUDFLARE_API_TOKEN`, ou `wrangler deploy` local).
- `VITE_WS_URL` au build frontend.

## Pipeline AI auto-dev — voir docs/AI_PIPELINE.md
- `bots.yml` (cron 2 h) : bots WS headless (`npm run bots`, `scripts/bots/run.mjs`) → rapports sur branche `bot-reports` → `ai-triage.yml` (opencode, modèles gratuits Zen) crée des issues `ai:candidate` (correctifs mineurs : `ai:dev` posé automatiquement) et propose au plus une amélioration substantielle par run (`ai:amelioration`, décision humaine).
- Issues mineures (correctifs/patchs à impact léger, périmètre confiné) : `ai:dev` posé automatiquement par le triage au moment de la création ; les autres attendent le label humain `ai:dev` → `ai-dev.yml` (opencode implémente, PR) → `ai-review.yml` (opencode review + CI → squash merge → deploy Pages/CF).
- Pas de clé API : modèles gratuits opencode (`OPENCODE_MODEL`, défaut `opencode/big-pickle`). Optionnel : secret `AI_BOT_PAT` pour que la CI tourne sur les PR bots.

## Limites connues
Voir README + docs/PERF_SYNC.md : **pas encore combat**, persistance, anti-triche, reconnexion, rooms ; socket CF sans auth ; perf rendu non mesurée navigateur. 
