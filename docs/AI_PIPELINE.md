# Pipeline AI auto-dev

Boucle autonome : **bots → rapports → triage AI → issues → dev AI → PR → review AI → merge → deploy**.

## Vue d'ensemble

```
bots.yml (cron */6h)
  └─ scripts/bots/run.mjs : N bots WS headless vs serveur Node local
       └─ rapport JSON → branche `bot-reports`
            └─ dispatch ai-triage.yml
                 └─ opencode analyse → issues label `ai:candidate`
Humain : label `ai:dev` sur une issue
  └─ ai-dev.yml : opencode implémente → branche ai/issue-N → PR
       └─ dispatch ai-review.yml
            └─ opencode review (VERDICT) + CI
                 └─ APPROVE + CI verte → squash merge
                      └─ dispatch pages.yml + deploy-cloudflare.yml
```

## Workflows

| Workflow | Déclencheur | Rôle |
|---|---|---|
| `bots.yml` | cron `0 */6 * * *`, `workflow_dispatch` | session de bots, push rapport sur `bot-reports`, dispatch triage |
| `ai-triage.yml` | `workflow_dispatch` (input `report`) | opencode lit `summary.json`/`events.jsonl`, déduplique via `gh issue list`, crée des issues `ai:candidate` (max 5/run) |
| `ai-dev.yml` | label `ai:dev` sur une issue | opencode implémente sur `ai/issue-N`, vérifie (`typecheck`/tests), push, `gh pr create`, dispatch review |
| `ai-review.yml` | `workflow_dispatch` (input `pr`) | opencode review (`gh pr review --approve/--request-changes` + ligne `VERDICT:`), attend les checks ou lance `npm run ci` en fallback, met la branche à jour si `BEHIND` (protection `strict`), squash merge si vert, dispatch déploiements |

## Fichiers clés

- `scripts/bots/run.mjs` — spawn le serveur buildé, fait jouer les bots (approche boss, attaque de base, compétence `skill`, esquive `dodge` pendant le télégraphe, fuite PV bas), détecte des anomalies (hp aberrantes, NaN, hors limites, `serverTime` en régression, windup sans `windupIn`…), vérifie la **couverture des capacités** (`abilityCasts`, `damageByAbility`, `coverage.ok` : au moins un `skill` et un `dodge`, et des dégâts `skill` observés) et écrit `bot-reports/<stamp>/summary.json` + `events.jsonl`. `bot-reports/` est gitignoré en local.
- `scripts/ai/{triage,dev,review}.md` — prompts des agents.
- `scripts/ai/run-opencode.sh` — lance `opencode run` avec `--auto` (sans lui, les tools restent bloqués en non interactif), un timeout par tentative (`OPENCODE_TIMEOUT_MIN`) et une **chaîne de repli de modèles** : si un modèle bloque ou échoue, le suivant prend le relais (défaut : `big-pickle` → `nemotron-3.5-lightning-free` → `iceman-free` ; `OPENCODE_MODELS` remplace la chaîne, `OPENCODE_ATTEMPTS` la borne). C'est le seul point d'entrée des trois workflows. Il substitue aussi `${PR_NUMBER}` / `${ISSUE_NUMBER}` / `${REPORT_NAME}` dans les prompts. Sur un refus de quota (`Free usage limit reached`), il retente le même modèle après une pause (`OPENCODE_LIMIT_RETRIES` × `OPENCODE_LIMIT_WAIT`, défaut 2 × 90 s) avant de basculer sur le suivant.
- `opencode.json` — permissions opencode (edit/bash/webfetch autorisés pour le mode non interactif).

## Modèles opencode

Gratuits via le provider Zen d'opencode, **aucune clé API requise** (réservé au client opencode, ce qui est le cas en CI). Défaut : `opencode/big-pickle`, surchargeable via la variable de repo `OPENCODE_MODEL` (`opencode models` liste le roster).

Le quota anonyme est **commun à tous les utilisateurs d'une même IP** : les runners GitHub le partagent, donc il peut être épuisé par d'autres. D'où deux garde-fous : les trois workflows `ai-*` partagent le groupe de concurrence `ai-opencode` (un seul agent opencode à la fois) et le runner retente après une pause avant de conclure à l'épuisement.

| Modèle (`opencode/…`) | État |
|---|---|
| `big-pickle` | défaut — bon sur les reviews longues, peut être lent (plusieurs minutes) |
| `deepseek-v4.1-flash-free` | bon, lent |
| `nemotron-3.5-lightning-free` | rapide, réponses courtes |
| `iceman-free`, `flint-40b-free`, `hy4-flash-free`, `mimo-v2.6-flash-free`, `seaglass-alpha-free`, `nemotron-3.5-super-vl-free` | fonctionnent, qualité irrégulière |
| `tidepool-alpha-free` | KO (« Model is unavailable ») |
| `tinsel-alpha-free` | KO (« not available in your country ») |
| `subq-savant-1.4-free` | très lent / sort de son rôle |

Le roster tourne : revérifier avec `opencode models` avant de changer de modèle.

## Secrets / variables

- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_WS_URL` : déjà requis par les workflows existants.
- `AI_BOT_PAT` (**optionnel**) : PAT fine (contents, PR, issues, actions). Sans elle, `ai-dev` utilise `GITHUB_TOKEN` : la PR ne déclenche alors pas la CI `pull_request`, et `ai-review` bascule sur une CI locale (`npm run ci`) comme gate. Avec la PAT, la CI GitHub tourne normalement sur les PR.
- `OPENCODE_MODEL` (variable, optionnel).

## Limites connues

- **Pas de PAT** : merge via `GITHUB_TOKEN` ne déclenche pas les workflows `push` → `ai-review` dispatche explicitement `pages.yml` et `deploy-cloudflare.yml` après merge (CF seulement si `server/cloudflare/` touché).
- Le reviewer peut approuver et merger sans humain si la CI passe — c'est le comportement voulu, mais les issues ne passent en dev que via le label humain `ai:dev`.
- Si une branch protection sur `master` exige des reviews/checks que `GITHUB_TOKEN` ne satisfait pas, `gh pr merge` échouera : dans ce cas, utiliser `AI_BOT_PAT` ou revérifier la protection.
- Les bots sont headless WS : ils ne testent ni le rendu Babylon ni la PWA. Une phase Playwright est prévue plus tard.
- opencode en `run` non interactif : si un modèle gratuit est retiré du roster, mettre à jour `OPENCODE_MODEL`.
- **Installation** : les workflows épinglent opencode **v2.4.6** via `scripts/ai/install-opencode.sh` (tarball GitHub + SHA256). Le script officiel `https://opencode.ai/install` n'installe que les 1.x (dernière : 1.19.6), dont `opencode run` se bloque ; `npm i -g opencode-ai` a le même problème. Le tarball 2.x n'est pas proposé par ce script (il refuse les versions ≥ 2).
- Coût : les modèles `*-free` sont gratuits mais le roster tourne ; surveiller les runs `ai-*` qui échouent avec une erreur de modèle.
- **Quota gratuit** : quand le quota anonyme Zen est épuisé, les 3 modèles de la chaîne répondent `Free usage limit reached` (constaté le 08/12, run `48087452385`, pendant que triage et dev tournaient). Les retries + la sérialisation couvrent le cas courant ; si tous les modèles sont à sec, le run échoue en le disant explicitement et se relance plus tard.
- **Appels bloqués** : un modèle gratuit peut rester bloqué sans fin (constaté : `opencode run` figé 55 min sans log). `run-opencode.sh` borne chaque tentative, bascule sur le modèle suivant de la chaîne, et chaque job garde un `timeout-minutes` : plus de run qui consomme 2 h de runner.
- **Non interactif** : les tools doivent être lancés avec `--auto`, sinon opencode attend une approbation qui n'arrivera jamais.
- GitHub Models est **retiré** (30/07/2026) : ne pas tenter de provider `github-models`, l'endpoint répond 200 sans rien servir.
