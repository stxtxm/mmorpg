# Auto-deploy après merge PR

`master` protégé + PR. **Merge PR → push `master` → déploiement auto.**

## Frontend — GitHub Pages (SANS secret) ✅ vérifié
`.github/workflows/pages.yml` sur `push master`. 

## Backend socket — Cloudflare
`.github/workflows/deploy-cloudflare.yml` sur `push master`, **gated** `if CLOUDFLARE_API_TOKEN`. 

**Sans secret GitHub (ton cas)**, 2 options :

### A) Runner self-hosted sur NAS (recommandé ici, SANS secret GitHub)
`.github/workflows/deploy-cloudflare-nas.yml` (`runs-on: [self-hosted, nas]`). 
Sur le NAS (qui a `wrangler` + `~/.config/.wrangler/config/default.toml`, **pas de secret dans le repo**) :
1. `cd ~/actions-runner` (ou installer `actions-runner`). 
2. **GitHub → repo → Settings → Actions → Runners → New self-hosted runner**, suivre, **label `nas`.** 
3. `./config.sh --url https://github.com/stxtxm/mmorpg --token <RUNNER_TOKEN_FOURNI_PAR_GITHUB> --labels nas`. 
4. `./run.sh` ou `sudo ./svc.sh install && sudo ./svc.sh start`. 
→ Après merge, `wrangler deploy` tourne **sur NAS** avec **auth CF locale**, **rien de secret GitHub**. 

⚠️ Ceci **nuance « rien ne tourne sur le NAS »** : un runner = un service. C'est le prix pour auto-deploy CF sans secret GitHub. 

### B) Secret GitHub (si autorisé plus tard)
`gh secret set CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` → `deploy-cloudflare.yml`. 

### C) Pas de runner + pas de secret (état actuel)
Auto-deploy **Pages** + CF redeploy **manuel depuis NAS** : `cd server/cloudflare && npx wrangler deploy`. 

## Non vérifiable ici
Enregistrement runner NAS + exécution CF auto non testés (pas d'accès runner). 
