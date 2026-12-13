# Reprise du développement

État au **2026-12-13**, pour l'agent ou la personne qui reprend le travail sur une autre machine (NAS ou PC). Les règles permanentes du dépôt sont dans [`AGENTS.md`](../AGENTS.md) ; ce fichier donne l'état du moment : PR ouvertes, ordre de fusion, travaux restants. Il vieillit : vérifier l'état réel avec les commandes de la section 2.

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

| PR | Branche | Contenu | Dépend de |
|---|---|---|---|
| #158 | `fix/rechargement-chunks` | Recharge la page une fois si un morceau du build précédent a disparu (scène 3D vide après un déploiement Pages) | — |
| #161 | `feat/modeles-monde` | Modèles des personnages et PNJ, monde | — |
| #164 | `fix/pipeline-modeles` | La review ne perd plus un verdict affiché ; modèle gratuit mort remplacé (ferme #156) | — |
| #160 | `feat/gameplay-refonte` | Refonte du gameplay : XP, 2 zones, élites, 16 quêtes, contrats, forge, simulation d'équilibrage (ferme #106, #137) | — |
| #159 | `feat/interface-responsive` | HUD et mise en page mobile | — |
| #165 (brouillon) | `feat/interface-gameplay` | HUD de la revente, de la forge, des contrats, potion rapide, niveau max (ferme #95, #97 à #100, #148) | #159 et #160 |
| #166 (brouillon) | `feat/pipeline-equilibrage` | Boucle d'équilibrage quotidienne : simulation, issues calculées, revue A/B | #160 |
| #163 | `ai/issue-162` | PR ouverte par le pipeline (télémétrie des esquives et potions) | — |

**Qui fusionne** : le propriétaire, ou un agent à qui il le demande explicitement. Jamais sans les checks requis verts. Fusion en **squash** (convention du dépôt et du pipeline). Après chaque fusion, les PR suivantes peuvent être en retard ou en conflit : `git merge origin/master` dans leur branche, résoudre, `npm run ci`, pousser, attendre les checks.

Ordre conseillé :

1. **#158, #161, #164** : indépendantes, dans n'importe quel ordre.
2. **#160 puis #159** (ou l'inverse). La seconde a un conflit de deux lignes dans `client/src/main.ts`, fonction `tryAbility`. La résolution de référence est déjà faite dans le commit `b169681` (branche `feat/interface-gameplay`) ; reprendre exactement :
   ```ts
   if (!target && !bossReach) {
     hud?.toast('info', `Trop loin pour ${id === 'skill' ? 'la compétence' : 'frapper'} — approche-toi d'un ennemi.`);
   ```
3. **#165** (après #159 et #160) : `git merge origin/master` ; les changements identiques des deux côtés se fusionnent seuls. Ses fichiers propres (`git diff --name-only b169681 origin/feat/interface-gameplay`) : en cas de conflit, garder ses ajouts par-dessus la version de master ; pour les autres, prendre la version de master. CI, smokes en bureau, `MOBILE=1` et `MOBILE=landscape`, puis `gh pr ready 165`.
4. **#166** (après #160) : `git merge origin/master`. Pour les fichiers que la branche ne modifie pas elle-même, prendre la version de master (`git checkout --theirs <fichier>` pendant la fusion). Ses fichiers propres, à résoudre à la main : `.github/workflows/ai-review.yml`, `.github/workflows/bots.yml`, `AGENTS.md`, `docs/AI_PIPELINE.md`, `docs/TESTING.md`, `scripts/ai/merge-guard.mjs`, `scripts/ai/triage-publish.mjs`, `scripts/ai/triage.md`, `scripts/bots/triage-helper.mjs`, `tests/balance.test.ts`, `tests/pipeline-scripts.test.ts`, `tests/pipeline.test.ts`. Conflit attendu avec #164 dans un commentaire de `scripts/ai/merge-guard.mjs` : garder le bloc `judgeBalance` de la branche, puis le commentaire de `reviewVerdict` venu de #164. CI, `gh pr ready 166`, puis éprouver la revue A/B sur GitHub :
   ```bash
   gh workflow run ai-review.yml -R stxtxm/mmorpg --ref feat/pipeline-equilibrage \
     -f pr=166 -f dry_run=true -f balance_target=duel-lisiere:mobs.sanglier.ttks   # cible en minuscules
   ```
5. **#163** est gérée par le pipeline (review relancée par le watchdog, fusion automatique si tout est vert). Si elle passe avant #160, #160 aura un conflit dans `scripts/bots/run.mjs` : garder la version de #160 et y réappliquer les deux lignes de couverture, de préférence avec `||` comme la ligne `shopBought` voisine (`bots.some(...) || Boolean(inGame?.coverage?.dodgeUsed)`), le `??` de #163 ignorant les bots clients dès que le serveur répond.

## 3. Après les fusions : vérifier la production

- **Client** : le workflow `pages.yml` a tourné ; smoke contre le site déployé :
  `WEB_URL=https://stxtxm.github.io/mmorpg/ REPORT_URL=https://mmorpg-socket.sitizstorm.workers.dev/bots/report npm run smoke:browser` (ajouter `MOBILE=1`, puis `MOBILE=landscape`).
- **Socket** : après `deploy-cloudflare.yml`, attendre **5 minutes** (l'ancien Durable Object répond encore) avant de lire `https://mmorpg-socket.sitizstorm.workers.dev/bots/report` : `tickHz: 0.5` sans joueur, bots présents. Avec #160, la sauvegarde du monde passe en v2 : les bots de production repartent du niveau 1 (voulu) ; les profils des joueurs sont conservés.
- **Pipeline** : un run `bots.yml` (playtest) réussi par jour, des issues proposées chaque jour, `ai-review` qui rend un verdict. La sonde des modèles (`ai-models-probe.yml`) rouvre une issue si un modèle gratuit meurt.

## 4. Travaux restants

- Test de parité Node/Cloudflare générique : tous les modules partagés identiques octet pour octet, sauf `index.ts` (aligner d'abord l'en-tête de `bots.ts` et la mise en forme de `movement.ts`). Après #160.
- Code client mort : `client/src/combat.ts` (en partie), `client/src/content/levels.ts`, générateur d'assets inutilisé. Garder le code du boss.
- Règle 7 de la revue A/B (#166) sans tolérance : en foule, `xpPerHour` est à 0,4 % de son maximum (37 729 pour 37 800). Élargir la fourchette dans `scripts/bots/balance-targets.json` si des PR d'équilibrage sont refusées pour ça.
- Limites connues de #165 : fenêtre de bureau de moins de 590 px avec souris (4 boutons près des vitaux) ; le remappage ne détecte pas les doublons de touches.
- Essais sur un vrai téléphone (listés dans #159 et #161) et avec un vrai lecteur d'écran.
- Hébergement des centaines de joueurs (VM Oracle ou NAS + tunnel) : pas encore mis en place, voir [`docs/HEBERGEMENT.md`](HEBERGEMENT.md).

## 5. Réservé au propriétaire (droits d'administration)

- Révoquer le jeton personnel derrière le secret `AI_BOT_PAT`, supprimer ce secret, relire le journal de sécurité du compte depuis le 2026-12-08 : plus aucun workflow ne s'en sert.
- Facultatif : secret Worker `GITHUB_DISPATCH_TOKEN` pour que le cron Cloudflare relance le pipeline ([`docs/DEPLOY.md`](DEPLOY.md)).
- Réglage du dépôt « Allow GitHub Actions to create and approve pull requests » ([`docs/AI_PIPELINE.md`](AI_PIPELINE.md)).

## 6. Exigences du propriétaire

- **Tout reste gratuit** : modèles d'IA du pipeline, hébergement, CI. Ne jamais proposer de solution payante, même bon marché.
- **Des centaines de joueurs et de bots simultanés sans frais**, quitte à changer de fournisseur : serveur Node en Docker sur une machine gratuite ([`docs/HEBERGEMENT.md`](HEBERGEMENT.md)), Cloudflare gratuit restant le repli.
- **Pipeline** : des issues proposées chaque jour. Contenu ou innovation **majeurs** : développés seulement après le label humain `ai:dev`. **Mineurs**, corrections de bugs et ajustements d'équilibrage (économie, stats) tirés des retours des bots : développés, relus et fusionnés automatiquement.
- Les bots jouent le plus possible et remontent le plus de statistiques utiles possible, gratuitement, tous les jours.
- Le boss reste désactivé (`BOSS_ENABLED=false`) : ne pas le réactiver, ne pas le reproposer, ne pas supprimer son code.
