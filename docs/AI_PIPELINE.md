# Pipeline AI auto-dev

Boucle autonome : **bots → rapports → triage AI → issues → dev AI → PR → review AI → merge → deploy**.

## Vue d'ensemble

```
bots.yml (collecte rapide sur push/cron ; playtest manuel)
  └─ bots HABITANTS qui jouent 24/7 dans le serveur (Durable Object)
       └─ GET /bots/report → rapport JSON TOUJOURS publié → branche `bot-reports`
            └─ dispatch ai-triage.yml
                 └─ opencode analyse (+ recherche web d'inspiration MMORPG) → issues `ai:candidate`
Triage : `ai:dev` posé automatiquement sur les correctifs mineurs
(pose humaine pour les autres issues)
  └─ ai-dev.yml : opencode implémente → branche ai/issue-N → PR
       └─ dispatch ai-review.yml
            └─ opencode review (VERDICT) + CI
                 └─ APPROVE + CI verte → squash merge
                      └─ dispatch pages.yml + deploy-cloudflare.yml
```

En parallèle, **les bots vivent dans le jeu** : côté Cloudflare, ils sont stockés dans le Durable Object et continuent de jouer (2 Hz en veille) **sans aucun workflow GitHub**. Le workflow ne fait que collecter leur rapport (`/bots/report`) et lancer des sessions de test supplémentaires.

## Workflows

| Workflow | Déclencheur | Rôle |
|---|---|---|
| `bots.yml` | cron horaire, push master, `workflow_dispatch` (`mode`) | **collecte** (défaut, ~20 s) : lit `/bots/report` des bots **habitants** qui jouent 24/7 dans le serveur, publie le rapport sur `bot-reports` et déclenche le triage. **playtest** (manuel) : session complète locale (serveur Node + bots habitants + bots clients WS) avec publication TOUJOURS effectuée, même en cas d'échec. Groupes de concurrence distincts : la collecte ne bloque jamais le playtest ni les autres workflows. |
| `ai-triage.yml` | `workflow_dispatch` (input `report`) | opencode lit `summary.json`/`events.jsonl` (+ rapport des bots habitants), déduplique via `gh issue list`, crée des issues `ai:candidate` (max 5/run) et, pour les correctifs mineurs/confinés, pose `ai:dev` directement. **Recherche web obligatoire** (webfetch) d'inspirations MMORPG avant la proposition d'amélioration substantielle (une par run max, `ai:amelioration`, avec sources citées). |
| `ai-dev.yml` | label `ai:dev` sur une issue | opencode implémente sur `ai/issue-N`, vérifie, push, `gh pr create`, dispatch review. En cas d'échec après deux passes : commentaire sur l'issue + labels `ai:blocked` (et retrait de `ai:dev`) pour éviter une boucle du watchdog. |
| `ai-review.yml` | `workflow_dispatch` (input `pr`) | opencode review (`gh pr review --approve/--request-changes` + ligne `VERDICT:`), mise à jour de branche si `BEHIND`, CI sur le head, checks, squash merge si `APPROVE` et vert (`REQUEST_CHANGES` = PR laissée ouverte), déploiements, veille post-merge avec revert auto. |

## Fichiers clés

- `scripts/bots/run.mjs` — démarre (ou rejoint avec `WS_URL`) le serveur, connecte des bots clients WS (quêtes, chasse, soins, chat, reconnexion avec backoff), collecte le rapport des bots **habitants** via `GET /bots/report`, détecte des anomalies (positions NaN/hors bornes, PV aberrants, mob dans le village, quête incohérente, `serverTime` en régression, couverture incomplète, rapport habitant absent…) et écrit **toujours** `bot-reports/<stamp>/summary.json` + `events.jsonl` (statut `ok`/`error`/`killed`, erreur fatale incluse). `bot-reports/` est gitignoré en local.
- `scripts/ai/{triage,dev,review}.md` — prompts des agents.
- `scripts/ai/run-opencode.sh` — lance `opencode run` avec `--auto` (sans lui, les tools restent bloqués en non interactif), un timeout par tentative (`OPENCODE_TIMEOUT_MIN`) et une **chaîne de repli** : les modèles opencode Zen d'abord (`OPENCODE_MODELS` remplace cette partie, `OPENCODE_MODEL` passe en tête), puis des **providers sans clé API** (BlockRun, Kilo Gateway — définis dans `opencode.json`, `OPENCODE_KEYLESS=0` les retire). Dès qu'un provider refuse (quota épuisé…), on passe tout de suite au modèle suivant d'un **autre** provider ; on ne retente le même modèle après une pause que si plus aucun autre provider ne suit. C'est le seul point d'entrée des trois workflows. Il substitue aussi `${PR_NUMBER}` / `${ISSUE_NUMBER}` / `${REPORT_NAME}` dans les prompts. Sur un refus de quota (`Free usage limit reached`), il retente le même modèle après une pause (`OPENCODE_LIMIT_RETRIES` × `OPENCODE_LIMIT_WAIT`, défaut 2 × 90 s) avant de basculer sur le suivant.
- `opencode.json` — permissions opencode (edit/bash/webfetch autorisés pour le mode non interactif).

## Modèles opencode

Deux familles de modèles gratuits, **aucune clé API requise** :

1. **opencode Zen** (`opencode/…`) : réservés au client opencode (ce qui est le cas en CI). Défaut : `opencode/subq-savant-1.4-free`, surchargeable via la variable de repo `OPENCODE_MODEL` / `OPENCODE_MODELS` (`opencode models` liste le roster). Leur quota anonyme est **commun à tous les utilisateurs d'une même IP** : les runners GitHub le partagent, il est donc souvent épuisé par d'autres.
2. **Providers sans clé** (repli de fin de chaîne, `opencode.json`) : réponse anonyme, sans compte ni secret.

| Modèle | Provider | Remarques |
|---|---|---|
| `blockrun/nvidia/nemotron-3.5-bolt` | BlockRun | rapide, tool calling fiable ; 30 req/min et 300 req/h par IP, et « Free model capacity exhausted » possible sur le pool gratuit (le SDK réessaie) |
| `blockrun/poolside/laguna-xs-2.1` | BlockRun | second choix |
| `kilo-free/openrouter/free` | Kilo Gateway | routeur vers des modèles libres, plus lent (≈ 1 min par appel) mais un vrai repli |

Testés depuis un runner GitHub avec `ai-models-probe.yml`. Autres pistes sans clé écartées : Pollinations (1 réponse / 45 s et 100/jour par IP), OVHcloud AI Endpoints (2 req/min par IP).

Pour fiabiliser davantage, ajouter une **clé gratuite** d'un provider à tiers (Groq, Google AI Studio, OpenRouter…) dans les secrets du repo (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` — vides par défaut) et placer son modèle en tête de la variable `OPENCODE_MODELS` ; opencode lit ces clés nativement.

| Modèle (`opencode/…`) | État |
|---|---|
| `subq-savant-1.4-free` | **défaut** — puissant mais peut être lent : la chaîne de repli couvre les échecs |
| `big-pickle` | repli — bon sur les reviews longues, peut être lent (plusieurs minutes) |
| `deepseek-v4.1-flash-free` | bon, lent |
| `nemotron-3.5-lightning-free` | rapide, réponses courtes |
| `iceman-free`, `flint-40b-free`, `hy4-flash-free`, `mimo-v2.6-flash-free`, `seaglass-alpha-free`, `nemotron-3.5-super-vl-free` | fonctionnent, qualité irrégulière |
| `tidepool-alpha-free` | KO (« Model is unavailable ») |
| `tinsel-alpha-free` | KO (« not available in your country ») |

Le roster tourne : revérifier avec `opencode models` avant de changer de modèle.

| `ai-watchdog.yml` | cron `23 * * * *` (toutes les heures), `workflow_dispatch` | filet de sécurité : relance les dev jamais démarrés (`ai-dev.yml -f issue=N`), les reviews de PR `ai/issue-*` propres jamais passées (ou restées ouvertes > 45 min après une review validée), le triage d'un rapport jamais analysé ; alerte en issue si CI push rouge sur master |

## Bots persistants (dans le jeu)

- **Pourquoi** : les bots doivent continuer à jouer même sans workflow, être visibles par les joueurs et pouvoir jouer avec eux.
- **Où** : l'IA des bots (`server/{src,cloudflare/src}/bots.ts`) tourne **dans le serveur**. Côté Cloudflare, l'état (niveau, XP, or, objets, quêtes, stats, mémoire) est stocké dans le Durable Object : il survit à l'hibernation et reprend au réveil. Côté Node, il vit tant que le serveur tourne.
- **Cadence** : 20 Hz quand des humains sont connectés, **2 Hz en veille** sinon (coût réduit, le jeu continue). Une consultation de `/bots/report` réveille la room.
- **Publication** : `GET /bots/report` (Node et Worker) renvoie niveaux, or, kills, quêtes terminées, objets, action courante et **anomalies détectées** (positions/HP/zone village/cohérence des quêtes…). Le workflow `bots.yml` l'archive et le triage l'analyse ; même sans workflow, l'endpoint et les logs restent disponibles.
- **Réglage** : `BOTS_IN_GAME` (serveur Node, 0-6) ; `BOT_COUNT` dans le Worker CF (`server/cloudflare/src/index.ts`).

## Secrets / variables

- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_WS_URL` : déjà requis par les workflows existants.
- `AI_BOT_PAT` (**optionnel**) : PAT fine (contents, PR, issues, actions). Sans elle, `ai-dev` utilise `GITHUB_TOKEN` : la PR ne déclenche alors pas la CI `pull_request`, et `ai-review` bascule sur une CI locale (`npm run ci`) comme gate. Avec la PAT, la CI GitHub tourne normalement sur les PR.
- `OPENCODE_MODEL` (variable, optionnel).

## Limites connues

- **Pas de PAT** : merge via `GITHUB_TOKEN` ne déclenche pas les workflows `push` → `ai-review` dispatche explicitement `pages.yml` et `deploy-cloudflare.yml` après merge (CF seulement si `server/cloudflare/` touché).
- **Fiabilité des crons** : GitHub peut retarder ou ignorer les déclenchements planifiés (surtout les pas fréquents et l'heure ronde) — d'où des crons décalés (`:23`) et le watchdog qui relance la chaîne bots si aucune session n'a réussi depuis plus de 4 h 30 (et bots.yml saute sa session si la précédente a moins de 3 h 30 : pas de doublon).
- **Concurrence** : un groupe de concurrence distinct par workflow (`ai-triage`, `ai-dev`, `ai-review`) — un triage, un dev et une review peuvent donc se suivre sans s'annuler. Limite GitHub à connaître : un groupe donné ne garde qu'**un seul run en attente** ; un événement plus récent (ex. label posé deux fois) remplace le run pending précédent du même groupe par un « cancelled » sans job — relancer suffit.
- **Post-merge** : après chaque squash merge, `ai-review` surveille la CI `push` sur master pour le commit de merge ; si elle échoue, il ouvre immédiatement une PR de revert et commente la PR d'origine.
- Le reviewer peut approuver et merger sans humain si la CI passe — c'est le comportement voulu, ; les correctifs MINEURS (impact léger, périmètre confiné) passent en dev sans action humaine — le triage pose `ai:dev` à la création — les autres attendent le label humain `ai:dev`.
- **Runs `pull_request` en `action_required`** : après un push via `GITHUB_TOKEN` (création de PR par ai-dev, `gh pr update-branch`), les runs CI `pull_request` du nouveau head attendent une approbation et les checks requis ne se rechargent pas. `ai-review` tente alors de les approuver via l'API — ce que `GITHUB_TOKEN` seul ne peut pas faire. Pour une autonomie totale, définir le secret `AI_BOT_PAT` (PAT fine-grained de l'une des identités clientes du repo : contents, PR, actions, issues) : pushes débloqués, et l'approbation automatique fonctionne. Sans PAT, approuver manuellement les runs en attente juste après le lancement du review (le workflow attend ensuite jusqu'à ~4 min des checks verts).
- **Fermeture des issues** : GitHub ne ferme pas de façon fiable les issues « Closes #N » au merge d'une PR créée par le bot ; `ai-review` les ferme depuis le corps de la PR après le squash.
- Si une branch protection sur `master` exige des reviews/checks que `GITHUB_TOKEN` ne satisfait pas, `gh pr merge` échouera : dans ce cas, utiliser `AI_BOT_PAT` ou revérifier la protection.
- Les bots sont headless WS **et** habitants du serveur : ils ne testent ni le rendu Babylon ni la PWA. Une phase Playwright est prévue plus tard.
- opencode en `run` non interactif : si un modèle gratuit est retiré du roster, mettre à jour `OPENCODE_MODEL`.
- **Installation** : les workflows épinglent opencode **v2.4.6** via `scripts/ai/install-opencode.sh` (tarball GitHub + SHA256). Le script officiel `https://opencode.ai/install` n'installe que les 1.x (dernière : 1.19.6), dont `opencode run` se bloque ; `npm i -g opencode-ai` a le même problème. Le tarball 2.x n'est pas proposé par ce script (il refuse les versions ≥ 2).
- Coût : les modèles `*-free` sont gratuits mais le roster tourne ; surveiller les runs `ai-*` qui échouent avec une erreur de modèle.
- **Quota gratuit** : le quota anonyme Zen est compté par IP sortante et se réinitialise par fenêtre ; sur les runners GitHub il est souvent déjà vide (`Free usage limit reached` sur tous les modèles `opencode/*`, constaté le 08/12 : 5 reviews AI d'affilée). Depuis, la chaîne bascule sur les providers sans clé, et un run n'échoue que si ces derniers refusent aussi.
- **Appels bloqués** : un modèle gratuit peut rester bloqué sans fin (constaté : `opencode run` figé 55 min sans log). `run-opencode.sh` borne chaque tentative, bascule sur le modèle suivant de la chaîne, et chaque job garde un `timeout-minutes` : plus de run qui consomme 2 h de runner.
- **Non interactif** : les tools doivent être lancés avec `--auto`, sinon opencode attend une approbation qui n'arrivera jamais.
- GitHub Models est **retiré** (30/07/2026) : ne pas tenter de provider `github-models`, l'endpoint répond 200 sans rien servir.
