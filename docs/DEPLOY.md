# Deploy

## CI/CD (GitHub)
- **CI** `.github/workflows/ci.yml` : PR + push `master`, jobs détaillés dans `docs/TESTING.md`. 
- **Pages** `.github/workflows/pages.yml` : build `VITE_WS_URL` + **GitHub Pages**, sur un push `master` qui touche `client/**`, `package.json`, `package-lock.json`, `scripts/gen-icons.mjs` ou le workflow, ou lancement manuel. 
- **Cloudflare** `.github/workflows/deploy-cloudflare.yml` : `wrangler deploy` sur un push `master` qui touche `server/cloudflare/**` ou le workflow, ou lancement manuel — **jamais depuis une PR** (ce Worker est la production ; test `tests/pipeline.test.ts`). Deux déploiements font la queue (groupe de concurrence) ; le secret n'est visible que de l'étape de déploiement, qui échoue s'il manque ; une lecture passive de `/bots/report` suit, en avertissement seulement (un quota Durable Objects épuisé répond 503 alors que le déploiement est bon). 
- Après un merge du bot, c'est ai-review qui lance ces deux workflows (`docs/AI_PIPELINE.md`). 
- **`master` protégé** : PR obligatoire, checks requis `typecheck + build + tests` et `typecheck Cloudflare worker`, pas de push direct, (conversation résolue). 

## Secrets/vars (hors repo)
- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (repo secrets). 
- `VITE_WS_URL` (repo **variable**, public). défaut `wss://mmorpg-socket.sitizstorm.workers.dev`. 
- **Auth Pages** `GITHUB_TOKEN`. **Auth wrangler** repo secret OU `wrangler login` local hors repo. 
- Worker Cloudflare (optionnel) : `GITHUB_DISPATCH_TOKEN`, posé par `wrangler secret put` (voir « Socket Cloudflare »). 

## Frontend GitHub Pages
`https://stxtxm.github.io/mmorpg/`. `base './'`, PWA. **HTTPS** + **wss** socket = pas de mixed content. 

## Socket Cloudflare
`wss://mmorpg-socket.sitizstorm.workers.dev`. `cd server/cloudflare && npm install && npx wrangler deploy`. 

Le déploiement enregistre aussi le **cron** `22 * * * *` (`[triggers]` dans `wrangler.toml`) : simple filet de sécurité, il recrée l'alarme si le Durable Object a été évincé sans elle. Les bots jouent en continu à 0,5 Hz sans joueur (43 200 alarmes/jour, ~43 % du quota gratuit) ; avec un joueur, le tick 20 Hz tourne en mémoire, sans alarme par tick (`docs/PERF_SYNC.md`). Après un déploiement, vérifier `GET /bots/report` : `tickHz: 0.5` et `humanSockets: 0` quand personne ne joue, bots présents avec leur progression.

Le même rapport porte `quota: { day, requests, writes }`, la **jauge du quota gratuit** du jour (UTC) tenue par le Worker : alarmes, messages WebSocket entrants et requêtes HTTP d'un côté, `put` et `setAlarm` de l'autre, à comparer aux 100 000 par jour. C'est une **estimation** : elle compte les messages WebSocket bruts (le ratio de facturation 20:1 n'est pas confirmé pour le plafond gratuit), elle voyage dans la sauvegarde du monde (aucune écriture de plus) et perd donc jusqu'à une minute de comptage si le Durable Object est recréé. La référence reste le tableau de bord Cloudflare.

Un déploiement coupe les sockets : tant qu'un humain est connecté, le Durable Object ne hiberne pas (boucle 20 Hz en mémoire) et Cloudflare le réinitialise au plus 300 s après le déploiement, **sans crochet d'arrêt**. Les clients se reconnectent seuls et retrouvent leur personnage par leur jeton, tel qu'il a été sauvegardé au plus 60 s plus tôt : rien ne dépend d'une sauvegarde « à l'arrêt » côté Cloudflare.

Client (Pages) et socket peuvent être déployés dans n'importe quel ordre : le protocole se négocie à la connexion (`hello.v` / `welcome.v`), et un côté resté ancien fait simplement retomber la session en protocole v1. Au premier déploiement du moteur partagé, les bots gardent leur progression (anciennes clés `bots`/`startedAt` relues une fois et laissées en place pour un retour arrière).

**Rappel du pipeline AI (optionnel, recommandé)** : GitHub abandonne souvent ses propres runs planifiés, alors que le cron du Worker est fiable. Quatre fois par jour (05:22, 11:22, 17:22 et 23:22 UTC, règle testée `isPipelinePingTime`), le Worker relance `bots.yml` sur `master` : un seul appel à l'API GitHub par rappel, aucune requête au Durable Object. Cela demande un secret Worker `GITHUB_DISPATCH_TOKEN`, contenant un jeton GitHub fine-grained limité au dépôt `stxtxm/mmorpg` avec la permission **Actions : Read and write**. Sans ce secret, le Worker ne fait rien et le pipeline repose sur les seuls crons de GitHub. Le poser hors repo : `cd server/cloudflare && npx wrangler secret put GITHUB_DISPATCH_TOKEN` (les secrets survivent aux déploiements suivants). **C'est fait automatiquement** : le secret du dépôt `PIPELINE_DISPATCH_TOKEN` (jeton GitHub avec la permission « Actions : Read and write » sur ce dépôt) est publié sur le Worker sous le nom `GITHUB_DISPATCH_TOKEN` par le workflow `.github/workflows/worker-secret.yml` (à chaque push sur `master`, ou à la main). Le jeton ne passe que par `wrangler secret put` : il n'est jamais journalisé.

## Serveur Node (optionnel, NON lancé sur NAS)
Hébergement gratuit clé en main (image Docker, VM Oracle « Always Free » ou Cloudflare Tunnel, `wss` automatique) : [`HEBERGEMENT.md`](HEBERGEMENT.md). À la main :
`npm run build -w server && PORT=2567 DATA_DIR=/var/lib/mmorpg node server/dist/index.js`. 

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `2567` | port HTTP + WebSocket |
| `BOTS_IN_GAME` | `2` | bots habitants (0 à 500) |
| `DATA_DIR` | absent | dossier des sauvegardes (`players/<sha256>.json`, `world.json`). Absent : rien n'est écrit, la progression est perdue à l'arrêt |
| `MAX_PLAYERS` | `1000` | connexions simultanées ; au-delà, fermeture `1013` « Serveur plein » |

Exposé sur Internet : le placer derrière un proxy TLS (`wss`). Garde-fous intégrés : trames ≤ 4096 octets, `hello` exigé sous 10 s, battement de cœur 30 s, anti-spam 120 messages/s par connexion. Arrêt par `SIGTERM`/`SIGINT` : profils et monde sont sauvegardés avant la fermeture. `DATA_DIR` ne contient aucun jeton (seulement leur SHA-256), mais reste une donnée de joueurs : hors repo. 

## NAS ou PC
Par défaut, **rien ne tourne sur le NAS : juste le code** (`/home/timo/dev/mmorpg`, **pas de secrets**, **pas de `node_modules`/`dist`**). Trois usages, au choix :
- **Développer** : `git clone https://github.com/stxtxm/mmorpg.git && cd mmorpg && npm ci && npm run ci`, puis `npm run dev:server` et `npm run dev:client`. Marche à suivre et état courant : [`REPRISE.md`](REPRISE.md).
- **Héberger le serveur de jeu** (centaines de joueurs, gratuit) : image Docker et Cloudflare Tunnel, [`HEBERGEMENT.md`](HEBERGEMENT.md) § « NAS ou PC à domicile ».
- **Déployer le Worker à la main** (auth `wrangler login` locale, hors repo) : `cd server/cloudflare && npm ci && npx wrangler deploy`. Inutile tant que le secret `CLOUDFLARE_API_TOKEN` est posé : `deploy-cloudflare.yml` déploie après chaque fusion. Sans ce secret, on peut déployer depuis le NAS par un runner auto-hébergé de label `nas` : GitHub → Settings → Actions → Runners → New self-hosted runner, `./config.sh --url https://github.com/stxtxm/mmorpg --token <jeton fourni par GitHub> --labels nas`, puis `./run.sh` (ou `sudo ./svc.sh install && sudo ./svc.sh start`) ; lancer ensuite `deploy-cloudflare-nas.yml` à la main (confirmation `deploy`). Un runner est un service : il contredit « rien ne tourne sur le NAS ».

## Note mixed content
Socket **wss** + page **https**. 
