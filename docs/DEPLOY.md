# Deploy

## CI/CD (GitHub)
- **CI** `.github/workflows/ci.yml` : PR + push `master` ; `npm ci`; typecheck; build; `vitest`; test WS ; **CF typecheck**. 
- **Pages** `.github/workflows/pages.yml` : build `VITE_WS_URL` + **GitHub Pages** auto sur `master`. 
- **Cloudflare** `.github/workflows/deploy-cloudflare.yml` : `wrangler deploy`, `if` secret présent, sur `push master` ou lancement manuel uniquement — **jamais depuis une PR** (ce Worker est la production ; test `tests/pipeline.test.ts`). 
- **`master` protégé** : PR obligatoire, checks CI, pas de push direct, (conversation résolue). 

## Secrets/vars (hors repo)
- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (repo secrets). 
- `VITE_WS_URL` (repo **variable**, public). défaut `wss://mmorpg-socket.sitizstorm.workers.dev`. 
- **Auth Pages** `GITHUB_TOKEN`. **Auth wrangler** repo secret OU `wrangler login` local hors repo. 
- Worker Cloudflare (optionnel) : `GITHUB_DISPATCH_TOKEN`, posé par `wrangler secret put` (voir « Socket Cloudflare »). 

## Frontend GitHub Pages
`https://stxtxm.github.io/mmorpg/`. `base './'`, PWA. **HTTPS** + **wss** socket = pas de mixed content. 

## Socket Cloudflare
`wss://mmorpg-socket.sitizstorm.workers.dev`. `cd server/cloudflare && npm install && npx wrangler deploy`. 

Le déploiement enregistre aussi le **cron** `22 * * * *` (`[triggers]` dans `wrangler.toml`) : il ouvre une fenêtre de simulation des bots de 3 min à 2 Hz, puis le Durable Object se remet en veille. Sans joueur connecté et hors fenêtre, **aucune alarme ne tourne** (quota gratuit : 100 000 requêtes DO/jour). Un `wrangler deploy` qui échoue laisse l'ancienne version 24/7 en place : vérifier ensuite `GET /bots/report` (`paused: true` attendu quand personne ne joue).

**Rappel quotidien du pipeline AI (optionnel, recommandé)** : GitHub abandonne souvent ses propres runs planifiés, alors que le cron du Worker est fiable. Une fois par jour (05:22 UTC), le Worker relance `bots.yml` sur `master` : un seul appel à l'API GitHub, aucune requête au Durable Object. Cela demande un secret Worker `GITHUB_DISPATCH_TOKEN`, contenant un jeton GitHub fine-grained limité au dépôt `stxtxm/mmorpg` avec la permission **Actions : Read and write**. Sans ce secret, le Worker ne fait rien et le pipeline repose sur les seuls crons de GitHub. Le poser hors repo : `cd server/cloudflare && npx wrangler secret put GITHUB_DISPATCH_TOKEN` (les secrets survivent aux déploiements suivants).

## Serveur Node (optionnel, NON lancé sur NAS)
`npm run build -w server && PORT=2567 node server/dist/index.js`. 

## NAS
**Rien ne tourne. Juste le code** `/home/timo/dev/mmorpg`, source sync, **pas de secrets**, **pas de `node_modules`/`dist`**. 

## Note mixed content
Socket **wss** + page **https**. 
