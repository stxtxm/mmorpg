# Deploy

## CI/CD (GitHub)
- **CI** `.github/workflows/ci.yml` : PR + push `master` ; `npm ci`; typecheck; build; `vitest`; test WS ; **CF typecheck**. 
- **Pages** `.github/workflows/pages.yml` : build `VITE_WS_URL` + **GitHub Pages** auto sur `master`. 
- **Cloudflare** `.github/workflows/deploy-cloudflare.yml` : `wrangler deploy`, `if` secret présent. 
- **`master` protégé** : PR obligatoire, checks CI, pas de push direct, (conversation résolue). 

## Secrets/vars (hors repo)
- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (repo secrets). 
- `VITE_WS_URL` (repo **variable**, public). défaut `wss://mmorpg-socket.sitizstorm.workers.dev`. 
- **Auth Pages** `GITHUB_TOKEN`. **Auth wrangler** repo secret OU `wrangler login` local hors repo. 

## Frontend GitHub Pages
`https://stxtxm.github.io/mmorpg/`. `base './'`, PWA. **HTTPS** + **wss** socket = pas de mixed content. 

## Socket Cloudflare
`wss://mmorpg-socket.sitizstorm.workers.dev`. `cd server/cloudflare && npm install && npx wrangler deploy`. 

## Serveur Node (optionnel, NON lancé sur NAS)
`npm run build -w server && PORT=2567 node server/dist/index.js`. 

## NAS
**Rien ne tourne. Juste le code** `/home/timo/dev/mmorpg`, source sync, **pas de secrets**, **pas de `node_modules`/`dist`**. 

## Note mixed content
Socket **wss** + page **https**. 
