# Pipeline AI auto-dev (bots -> triage -> dev -> review -> merge)

Chaîne automatisée optimisée pour limiter les coûts/latences, éviter la saturation des modèles gratuits et garantir la sécurité de `master`.

## Vue d'ensemble

```
bots.yml (collect ~12 s ou playtest)
   ├─ bots.ts / index.ts (Node & Cloudflare DO) -> métriques combat, perf, économie, couverture, signaux
   ├─ scripts/bots/collect.mjs / run.mjs + triage-helper.mjs -> summary.json + delta + triage-digest.md
   └─► push `bot-reports` ─► `ai-triage.yml` si anomalie / gel / playtest / forçage,
         sinon session PLAYTEST (triage forcé) dès 20 h sans triage réussi, même monde en pause
         ├─ pre-bundle `bot-reports/.triage-bundle.md` (zéro redondance LLM)
         ├─ court-circuit immédiat si sain + proposition faite depuis moins de 12 h
         └─ sinon crée max 4 issues `ai:candidate` (+ `ai:dev` si correctif mineur confiné)
               et au plus 1 amélioration par run (`ai:dev` si mineure, sinon `ai:amelioration`)
               └─► `ai-dev.yml` (`run-name: AI dev #N`, contexte `.git/ai-issue-context.md`)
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
   - **Triage & Review** (`blockrun/poolside/laguna-xs-2.1`, `blockrun/nvidia/nemotron-3.5-bolt`, `kilo-free/nvidia/nemotron-3.5-lightning:free`, `blockrun/nvidia/nemotron-3-super-120b`) : réponses < 1-2 s, sans clé API et avec `tool_calls` natifs vérifiés.
   - **Dev (`ai-dev.yml`)** : priorise les modèles gratuits à forte capacité code/raisonnement (`blockrun/nvidia/nemotron-3-super-120b`, `kilo-free/nvidia/nemotron-3-ultra-550b-a55b:free`, `blockrun/poolside/laguna-xs-2.1`, `blockrun/nvidia/minimax-m3.1-flash`).
   - **Watchdog d'inactivité (`OPENCODE_IDLE_S`)** : si un modèle gratuit reste bloqué sans log pendant 90-180 s, il bascule tout de suite.
   - **Saut de provider saturé (`LIMIT_RE`)** : dès qu'un provider retourne quota épuisé (`opencode/*`), les autres modèles du même provider sont sautés sans appel inutile vers le provider suivant (`blockrun`, `kilo-free`).

3. **Review parallèle (`ai-review.yml`)** :
   - Met à jour la branche `BEHIND` **avant** la review pour que la CI s'exécute pendant l'analyse LLM.
   - Réutilise la CI `pull_request` déjà déclenchée par `AI_BOT_PAT` (zéro doublon `workflow_dispatch` inutile).
   - Pré-injecte PR, issue liée, contrôle de parité Node/Cloudflare et diff dans `.git/ai-review-context.md`.
   - Attend strictement les deux checks requis via `@tsv` (sans boucle bloquée ni faux positifs sur les jobs optionnels).
   - Laisse `ai-watchdog.yml` (`workflow_run` sur `CI`) surveiller `master` en asynchrone sans bloquer le runner 90 s après le merge.

4. **Bots & télémétrie enrichie** :
   - Bots habitants (`server/{,cloudflare/}src/bots.ts`) : combat mob + boss (quand `BOSS_ENABLED`), compétence, esquive (`dodge`), achat boutique (`npc-marchande`), quêtes et `auditWorld` étendu (doublons, boss, mort bloquée, XP/or).
   - Rapport `/bots/report` enrichi (`perf`, `combat`, `economy`, `coverage`, `signals`, `live`/`paused`) partagé par `buildBotsTelemetry`. Côté CF, la lecture est passive et la simulation est bornée (3 min/h à 2 Hz) pour ne pas dépasser le quota gratuit de Durable Objects : un rapport `paused` est sain (aucune fausse alerte) mais n'arrête pas le pipeline : la session quotidienne tourne quand même.
   - `scripts/bots/collect.mjs` & `scripts/bots/run.mjs` (`triage-helper.mjs`) : calcul des deltas entre rapports (détection de gel tick/bots `tickFrozen` / `stalled`), déduplication par empreinte (`fingerprint`), fichiers suspects automatiques, ping RTT, contrôle `ackSeq`, sonde de sanitisation, correction de `botsConnected`, et `triage-digest.md`.

5. **Watchdog précis (`ai-watchdog.yml`)** :
   - Déclenché à l'achèvement de `CI` / `AI dev` / `AI triage` (+ cron `:17`), sans tempête sur chaque `push`.
   - Corrélation exacte par numéro d'issue (`AI dev #N`) et numéro de PR (`AI review PR #N`).

6. **Une session de triage par jour, quoi qu'il arrive** :
   - GitHub abandonne souvent ses runs planifiés sous charge (2 runs sur environ 39 créneaux horaires observés). `bots.yml` a donc deux créneaux horaires, le watchdog relance la collecte dès que la chaîne a plus de 4 h 30, et le cron Cloudflare (fiable) envoie un rappel quotidien à GitHub quand le secret Worker `GITHUB_DISPATCH_TOKEN` est configuré (`docs/DEPLOY.md`, optionnel).
   - La porte de la collecte est une fonction pure testée, `decideCollectTrigger` (`scripts/bots/triage-helper.mjs`) : forçage ou anomalie → triage ; sinon, dès `DAILY_SESSION_MS` (20 h) sans triage réussi → session de playtest, qui force le triage, **même si le monde est en pause**. Un triage en cours ou qui vient d'échouer retient la nouvelle tentative pendant `TRIAGE_RETRY_MS` (4 h).
   - Le triage propose au plus une amélioration par run, jamais deux à moins de 12 h d'intervalle, sans plafond lié au nombre de propositions en attente. Une amélioration mineure et confinée reçoit `ai:dev` et part en développement automatique ; les autres restent des `ai:amelioration` à décider.
