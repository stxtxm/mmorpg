# Pipeline AI auto-dev (bots -> triage -> dev -> review -> merge)

Chaîne automatisée optimisée pour limiter les coûts/latences, éviter la saturation des modèles gratuits et garantir la sécurité de `master`.

## Vue d'ensemble

```
bots.yml (collect ~12 s ou playtest)
   ├─ bots.ts / engine.ts (Node & Cloudflare DO) -> métriques combat, perf, économie, couverture, signaux
   ├─ scripts/bots/collect.mjs / run.mjs + triage-helper.mjs -> summary.json + delta + triage-digest.md
   └─► push `bot-reports` ─► `ai-triage.yml` si anomalie / gel / playtest / forçage,
         sinon session PLAYTEST (triage forcé) dès 12 h sans triage de playtest réussi, même monde en pause
         ├─ pre-bundle `bot-reports/.triage-bundle.md` (zéro redondance LLM)
         ├─ court-circuit immédiat si sain + proposition faite depuis moins de 12 h
         └─ sinon crée max 4 issues `ai:candidate` (+ `ai:dev` si correctif mineur confiné)
               et au plus 1 amélioration par run (`ai:dev` si mineure, sinon `ai:amelioration`)
               └─► `ai-dev.yml` (`run-name: AI dev #N`, contexte `.git/ai-issue-context.md`, checkpoint de branche entre modèles)
                     └─ PR `ai/issue-N` ─► `ai-review.yml` (CI + review LLM en parallèle !)
                           ├─ Si `REQUEST_CHANGES` ou CI KO (max 2 cycles) ─► commente la PR + relance `ai-dev.yml -f pr=P` ─► commit/push sur même PR ─► relance `ai-review.yml` !
                           ├─ Checks requis verts + `APPROVE` ─► squash merge (`Closes #N`)
                           └─► `pages.yml` (+ `deploy-cloudflare.yml` si worker touché)
```

## Améliorations clés (vitesse & fiabilité)

1. **Actions réutilisables & cache** :
   - `.github/actions/setup-opencode` met en cache `~/.opencode/bin` (`opencode v2.4.6` épinglé) via `actions/cache@v4`.
   - `ci.yml` & `deploy-cloudflare.yml` mettent en cache les dépendances Cloudflare (`server/cloudflare/package-lock.json`).
   - `smoke-browser` s'exécute **en parallèle** sans bloquer les checks requis de `CI` (gate requis réduit à ~20-30 s).

2. **Modèles gratuits rapides et spécialisés par rôle (`opencode.json` + `run-opencode.sh`)** :
   - **Triage & Review** : Kilo Auto Free en tête, puis Nemotron 3.5 Lightning, Muse Ember, Flint et OpenRouter Free via Kilo.
   - **Dev (`ai-dev.yml`)** : Nemotron 3 Ultra et Nemotron 3.5 Super VL précèdent la même chaîne.
   - Les modèles par défaut sont facturés 0, utilisables sans clé API et compatibles avec les appels d'outils. Les quotas gratuits et la disponibilité des modèles restent variables.
   - **Watchdog d'inactivité (`OPENCODE_IDLE_S`)** : après 60 à 180 s sans sortie selon le workflow, le runner passe au modèle suivant.

3. **Review parallèle (`ai-review.yml`)** :
   - Met à jour la branche `BEHIND` **avant** la review pour que la CI s'exécute pendant l'analyse LLM.
   - Lance la CI sur la branche par `workflow_dispatch` si aucun run n'existe pour le head (une PR ouverte avec `GITHUB_TOKEN` ne déclenche pas la CI `pull_request` ; aucun jeton personnel n'est utilisé).
   - Pré-injecte PR, issue liée, contrôle de parité Node/Cloudflare et diff dans `.git/ai-review-context.md`.
   - Attend strictement les deux checks requis via `@tsv` (sans boucle bloquée ni faux positifs sur les jobs optionnels).
   - Laisse `ai-watchdog.yml` (`workflow_run` sur `CI`) surveiller `master` en asynchrone sans bloquer le runner 90 s après le merge.

4. **Bots & télémétrie enrichie** :
   - Bots habitants (`server/{,cloudflare/}src/bots.ts`) : combat mob + boss (quand `BOSS_ENABLED`), compétence, esquive (`dodge`), achat boutique (`npc-marchande`), quêtes et `auditWorld` étendu (doublons, boss, mort bloquée, XP/or).
   - Rapport `/bots/report` enrichi (`perf`, `combat`, `economy`, `coverage`, `signals`, `live`/`paused`) partagé par `buildBotsTelemetry`. Côté CF, la lecture est passive et les bots habitants jouent **en continu à 0,5 Hz** même sans humain (décision toutes les 2 s, dt=2 par tick) : 43 200 alarmes/jour, ~43 % du quota gratuit DO — le rapport est donc presque toujours vivant et frais, avec des deltas réels entre collectes. Un rapport `paused` (quota épuisé ponctuel) reste sain (aucune fausse alerte) et n'arrête pas le pipeline : la session quotidienne tourne quand même.
   - `scripts/bots/collect.mjs` & `scripts/bots/run.mjs` (`triage-helper.mjs`) : calcul des deltas entre rapports (détection de gel tick/bots `tickFrozen` / `stalled`), déduplication par empreinte (`fingerprint`), fichiers suspects automatiques, ping RTT, contrôle `ackSeq`, sonde de sanitisation, correction de `botsConnected`, et `triage-digest.md`.

5. **Watchdog précis (`ai-watchdog.yml`)** :
   - Déclenché à l'achèvement de `CI` / `AI dev` / `AI triage` (+ cron `:17`), sans tempête sur chaque `push`.
   - Corrélation exacte par numéro d'issue (`AI dev #N`) et numéro de PR (`AI review PR #N`), en tenant compte de la **conclusion** du dernier run (un run échoué ne masque plus l'issue ; cooldown de 4 h après échec pour ne pas brûler le même quota).
   - **Retry différé des `ai:blocked`** : un échec de chaîne LLM est le plus souvent un mur de quota transitoire. Après 12 h, le watchdog repose `ai:dev` (max 3 tentatives tracées par le marqueur `<!-- ai-retry -->`), au lieu d'exiger une intervention humaine.

6. **Checkpoint de branche + budgets (`ai-dev.yml`, `run-opencode.sh`, `checkpoint.sh`)** :
   - Contexte : le run `AI dev #128` du 2026-12-12 a perdu des edits réels — 3 modèles tués au timeout de 720 s, puis mur Kilo (« Sign up for free… ») non reconnu comme quota, et la branche distante supprimée au run suivant.
   - `scripts/ai/checkpoint.sh` est lancé après **chaque tentative de modèle abandonnée** (hook `OPENCODE_ATTEMPT_HOOK`) et en filet de sécurité dans `ai-dev.yml` : il committe/pousse l'arbre sur `ai/issue-N` (jamais master). Le run suivant **reprend** cette branche au lieu de la supprimer ; si elle a des commits en avance sans PR, le workflow ouvre la PR lui-même puis déclenche la review.
   - **Budgets globaux** (`OPENCODE_BUDGET_S`) par workflow (dev 40 min + retry 20 min sous un job de 75 min, review 10 min, triage 12 min) : la chaîne ne peut plus dépasser le timeout du job, qui tuerait le runner sans checkpoint ni label.
   - Le step « deuxième tentative » tourne en `always()` avec la passe principale en `continue-on-error` (avant, un code 1 de la 1re passe le sautait silencieusement) ; il ne retente que si la passe a réussi sans rien produire — après un échec quota, le checkpoint + le retry différé du watchdog prennent le relais.
   - Concurrence **par issue/PR** (`ai-dev-#N`) au lieu d'un groupe global qui annulait les runs pending d'autres issues.
   - Une review LLM indisponible rend `verdict=unavailable` (pas un `REQUEST_CHANGES`, aucun merge, pas de boucle dev aveugle) ; le watchdog relance la review après un cooldown de 30 min.
   - Ces comportements sont testés sans réseau dans `tests/pipeline.test.ts` (faux `opencode` sur PATH : saut du provider saturé, hook, budget ; vrai `checkpoint.sh` sur remote git local).

7. **Une session de triage par jour, quoi qu'il arrive** :
   - GitHub abandonne souvent ses runs planifiés sous charge (2 runs sur environ 39 créneaux horaires observés). `bots.yml` a donc deux créneaux horaires, le watchdog relance la collecte dès que la chaîne a plus de 4 h 30, et le cron Cloudflare (fiable) envoie un rappel à GitHub 4 fois par jour quand le secret Worker `GITHUB_DISPATCH_TOKEN` est configuré (`docs/DEPLOY.md`, optionnel).
   - La porte de la collecte est une fonction pure testée, `decideCollectTrigger` (`scripts/bots/triage-helper.mjs`) : forçage ou anomalie → triage ; sinon, dès `DAILY_SESSION_MS` (12 h) sans triage de playtest réussi → session de playtest (bots clients jouant comme de vrais joueurs), qui force le triage, **même si le monde est en pause**. Un triage en cours ou qui vient d'échouer retient la nouvelle tentative pendant `TRIAGE_RETRY_MS` (4 h).
   - Le triage propose au plus une amélioration par run, jamais deux à moins de 12 h d'intervalle, sans plafond lié au nombre de propositions en attente. Une amélioration mineure et confinée reçoit `ai:dev` et part en développement automatique ; les autres restent des `ai:amelioration` à décider.
