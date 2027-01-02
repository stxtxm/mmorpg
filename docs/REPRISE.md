# Reprise du développement

État au **2027-01-02**, pour l'agent ou la personne qui reprend le travail sur une autre machine (NAS ou PC). Les règles permanentes du dépôt sont dans [`AGENTS.md`](../AGENTS.md) ; ce fichier donne l'état du moment : PR ouvertes, ordre de fusion, travaux restants. Il vieillit : vérifier l'état réel avec les commandes de la section 2.

## 1. Préparer la machine

Prérequis : Node 22+, npm, git, et [GitHub CLI](https://cli.github.com/) (`gh`) connecté à un compte qui a le droit de pousser sur `stxtxm/mmorpg`. Facultatif : Docker (image du serveur, `actionlint`), Chrome ou Chromium (smoke navigateur, `CHROME=<chemin>`).

```bash
git clone https://github.com/stxtxm/mmorpg.git && cd mmorpg
npm ci
npm run ci          # typecheck + build + tests + test WS : doit être vert avant tout travail
```

- **Jouer en local** : `npm run dev:server` (port 2567) et `npm run dev:client` (http://localhost:5173, joignable du réseau local).
- **Héberger le serveur de jeu sur le NAS ou un PC** (centaines de joueurs, gratuit) : image Docker et Cloudflare Tunnel, [`docs/HEBERGEMENT.md`](HEBERGEMENT.md) § « NAS ou PC à domicile ». Par défaut, **rien ne tourne sur le NAS : juste le code**.
- **Production** : rien à lancer à la main. Une fusion dans `master` redéploie GitHub Pages (client) et le Worker Cloudflare (socket) ; déploiement manuel et runner du NAS : [`docs/DEPLOY.md`](DEPLOY.md).
- **Aucun secret** n'est nécessaire pour développer. Les secrets de déploiement sont déjà dans GitHub ; n'en mettre aucun dans le dépôt, les journaux ou un commit.
- Chrome lancé sans interface : `--password-store=basic`, sinon ~25 s d'attente du trousseau (déjà fait dans `scripts/smoke-browser.mjs`).

## 2. PR ouvertes et ordre de fusion

```bash
gh pr list -R stxtxm/mmorpg                       # état réel
gh pr checks <N> -R stxtxm/mmorpg                 # checks requis : « typecheck + build + tests », « typecheck Cloudflare worker »
```

| PR | Branche | Contenu | État |
|---|---|---|---|
| #379 | `ai/issue-378` | Extension : Rémi le gardien du phare et trois quêtes | faire suivre « De l'huile pour la flamme » du rapport de Perrin (`requires: ['q-rapport-perrin']`, et dans son test) : sinon six quêtes s'offrent au niveau 3, un test le refuse. Un habitant de plus est un obstacle de plus : `npx vitest run tests/solids.test.ts -u` |
| #382 | `ai/issue-381` | Quête « La reine sous l'eau » (Maëlle, niveau 12) | rien à adapter |
| #384 | `ai/issue-383` | Bug : de l'herbe pousse dans les bâtiments du village | toujours vrai après #387 ; `CLEAR` y est devenu `TRODDEN` (`client/src/flora.ts`) |
| #385 | `ai/issue-380` | Équilibrage : potions 15 % moins chères | sans doute inutile : 3,5 potions achetées par heure mesurées avec #387, pour 3 au moins |

Ces quatre PR du pipeline datent d'avant #387 : le watchdog les reporte lui-même sur `master`, puis chacune attend le clic « Approve workflows to run ».

Fusionnées le 2027-01-01, dans l'ordre : #364 (médaille des Crêtes), #368 (Edda), #359 (primes de Rowan), #361 (jardin), #358 (foyer), #371 (le grand monde, qui les reprend toutes), #375 (les graines de Sylvie). Le 2027-01-02 : #386 (budget des modèles), #387 (un monde solide et une vraie arrivée). Fermées sans fusion : #369 et #370, qui n'amélioraient pas assez l'indicateur visé (règle 7 de la revue), #376 et #377, que #387 remplace.

**Qui fusionne** : le propriétaire, ou un agent à qui il le demande explicitement. Jamais sans les checks requis verts. Fusion en **squash** (convention du dépôt et du pipeline). Après chaque fusion, les PR suivantes peuvent être en retard ou en conflit : `git merge origin/master` dans leur branche, résoudre, `npm run ci`, pousser, attendre les checks.

Pages et le Worker se déploient à quelques minutes d'écart : après une fusion qui change la carte, un onglet déjà ouvert garde l'ancienne et le joueur y est ramené en arrière jusqu'au rechargement.

## 3. Après les fusions : vérifier la production

- **Client** : le workflow `pages.yml` a tourné ; smoke contre le site déployé :
  `WEB_URL=https://stxtxm.github.io/mmorpg/ REPORT_URL=https://mmorpg-socket.sitizstorm.workers.dev/bots/report npm run smoke:browser` (ajouter `MOBILE=1`, puis `MOBILE=landscape`).
- **Socket** : après `deploy-cloudflare.yml`, attendre **5 minutes** (l'ancien Durable Object répond encore) avant de lire `https://mmorpg-socket.sitizstorm.workers.dev/bots/report` : `tickHz: 0.5` sans joueur, bots présents. Avec #160, la sauvegarde du monde passe en v2 : les bots de production repartent du niveau 1 (voulu) ; les profils des joueurs sont conservés.
- **Pipeline** : un run `bots.yml` (playtest) réussi par jour, des issues proposées chaque jour, `ai-review` qui rend un verdict. La sonde des modèles (`ai-models-probe.yml`) rouvre une issue si un modèle gratuit meurt.

## 4. Travaux restants

- **Après le niveau 16** (cinq heures de jeu environ) : une huitième région au-delà de Valombre, d'où vient la brume (`docs/UNIVERS.md`, « Fils ouverts »), et un niveau maximal relevé.
- **Foyer** : une feuille à remplir ; il reste à bâtir l'intérieur que l'on visiterait.
- Code client mort : `client/src/combat.ts` (en partie), `client/src/content/levels.ts`, générateur d'assets inutilisé. Garder le code du boss.
- **Marges d'équilibrage étroites**, à surveiller dans les rapports du pipeline : durée du niveau 4, duels contre la tortue des vases, le cerf de givre et la Vieille Écaille, part des quêtes dans l'XP, temps au repos, morts aux Crêtes en solo et aux Falaises en foule.
- Le remappage des touches ne signale pas les doublons.
- Essais sur un vrai téléphone (listés dans #159 et #161) et avec un vrai lecteur d'écran.
- Hébergement des centaines de joueurs (VM Oracle ou NAS + tunnel) : pas encore mis en place, voir [`docs/HEBERGEMENT.md`](HEBERGEMENT.md).

## 5. Réservé au propriétaire (droits d'administration)

- Révoquer le jeton personnel derrière le secret `AI_BOT_PAT`, supprimer ce secret, relire le journal de sécurité du compte depuis le 2026-12-08 : plus aucun workflow ne s'en sert.
- Facultatif : secret Worker `GITHUB_DISPATCH_TOKEN` pour que le cron Cloudflare relance le pipeline ([`docs/DEPLOY.md`](DEPLOY.md)).
- Réglage du dépôt « Allow GitHub Actions to create and approve pull requests » ([`docs/AI_PIPELINE.md`](AI_PIPELINE.md)).

## 6. Exigences du propriétaire

- **Tout reste gratuit** : modèles d'IA du pipeline, hébergement, CI. Ne jamais proposer de solution payante, même bon marché.
- **Des centaines de joueurs et de bots simultanés sans frais**, quitte à changer de fournisseur : serveur Node en Docker sur une machine gratuite ([`docs/HEBERGEMENT.md`](HEBERGEMENT.md)), Cloudflare gratuit restant le repli.
- **Pipeline** : des issues proposées chaque jour, y compris du contenu conséquent (zone, hameau, chaîne de quêtes, élite, boss de zone, système de jeu), développées, relues et fusionnées automatiquement comme les corrections de bugs et les ajustements d'équilibrage. Seules les innovations qui touchent au protocole, aux sauvegardes ou à l'architecture attendent le label humain `ai:dev`.
- Les bots jouent le plus possible et remontent le plus de statistiques utiles possible, gratuitement, tous les jours.
- Le boss **mondial** (Titan) reste désactivé (`BOSS_ENABLED=false`) : ne pas le réactiver, ne pas le reproposer, ne pas supprimer son code. Les boss de zone et les élites sont bienvenus.
