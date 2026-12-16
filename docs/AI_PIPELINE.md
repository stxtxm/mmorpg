# Pipeline AI d'auto-développement

Des bots jouent, un modèle gratuit trie leur rapport en issues, un agent implémente, un autre relit, et le code décide du merge. Tout tourne sur GitHub Actions avec `GITHUB_TOKEN` seul (aucun jeton personnel) et des modèles gratuits sans clé d'API.

```
bots.yml (collecte deux fois par heure ; playtest quotidien = session de bots ‖ simulation d'équilibrage)
  │                                                            ──► rapport sur la branche bot-reports
  └─► ai-triage.yml ──► issues : bug, equilibrage, contenu (+ ai:dev) ; innovation (ai:amelioration)
        └─► ai-dev.yml ──► PR ai/issue-N (en brouillon tant que l'agent n'a pas fini)
              └─► ai-review.yml (‖ simulation A/B si equilibrage) ──► squash merge du commit relu ──► pages.yml, deploy-cloudflare.yml
                    └─ corrections, CI rouge ou conflit ──► ai-dev.yml -f pr=P (2 cycles au plus)
ai-watchdog.yml : relance tout maillon resté en plan (fin de CI, AI dev, AI triage ; et toutes les heures)
ai-research.yml (quotidien) : stats bots + état du jeu + recherche externe → mêmes classes validées par triage-publish.mjs
```

## Trois jobs par workflow AI

Un modèle lit du texte public (issues, diffs, rapports) : il peut être manipulé. Il ne tient donc jamais de jeton.

| Job | Droits | Rôle |
|---|---|---|
| `prepare` | lecture seule, `persist-credentials: false` | valide la demande, construit le contexte (artefact) |
| `llm` | `contents: read`, aucun `secrets.*`, aucun jeton ni identifiant git | opencode, configuration figée de `master` (`OPENCODE_CONFIG=/tmp/opencode.json`, `OPENCODE_DISABLE_PROJECT_CONFIG=1`), écrit un fichier |
| `publish` | `GITHUB_TOKEN` en écriture, borné par `permissions:` | lit ce fichier comme une donnée (taille et format validés), n'exécute rien qui vienne de l'agent ; chaque écriture passe par `scripts/ai/act.sh` |

`publish` tourne même quand le modèle a échoué (`always()`) :

- **ai-triage** : `triage-output.json` (256 Kio au plus) → `scripts/ai/triage-publish.mjs`. Les constats calculés sont publiés même si aucun modèle n'a répondu.
- **ai-research** : `research-output.json` (même schéma) → `triage-publish.mjs publish` sur un résumé factice sain : seuls les propositions du modèle sont publiées (plafonds, dédoublonnage et cooldown innovation identiques au triage). `websearch` n'est autorisé que pour ce job (le `opencode.json` du runner est retouché à la volée).
- **ai-review** : `.git/ai-review-output.md`, dont seule la dernière ligne `VERDICT: APPROVE|REQUEST_CHANGES` compte (jamais le journal du modèle ; seule sa dernière réponse peut remplacer le fichier, voir « Modèles et budgets ») → `scripts/ai/merge-guard.mjs`. Sans verdict : `unavailable`, ni merge ni renvoi.
- **ai-dev** : tout l'arbre de travail figé en patch, plus le résumé `.git/ai-summary.md` → `scripts/ai/dev-patch.sh push`.

Seul le texte d'auteurs de confiance (propriétaire, membres, collaborateurs, bot du pipeline) entre dans un prompt (`scripts/ai/trust.mjs`). Une PR de fork n'est ni relue ni reprise ; une PR en brouillon n'est pas relue.

## Taxonomie et labels

| Label | Posé par | Effet |
|---|---|---|
| `ai:candidate` | triage (toute issue créée), watchdog (alerte « CI rouge sur master ») | issue proposée par le pipeline |
| `bug`, `equilibrage`, `contenu` | triage | classe mineure : `ai:dev` posé en même temps |
| `ai:amelioration` | triage | innovation ou contenu majeur : décision humaine |
| `ai:dev` | triage (classes mineures), humain (feu vert d'une `ai:amelioration`), watchdog (nouvelle tentative) | lance ai-dev |
| `ai` | ai-dev | PR écrite par l'agent |
| `ai:revue-humaine` | ai-review (garde-fou 2, 3 ou 9) | merge à faire à la main ; plus aucune relance automatique |
| `ai:blocked` | ai-dev (aucun travail publiable, ou 3 passes inachevées), ai-review (2 cycles de correction sans succès) | intervention humaine ; le watchdog retente l'issue après 12 h, 3 fois au plus |

Un label posé avec `GITHUB_TOKEN` ne déclenche aucun workflow : le triage lance lui-même ai-dev sur les issues mineures.

**Mineur ou majeur.** Le modèle propose (`bug`, `contenu`, `innovation`), le code décide (`planIssues`, fonction pure) :

- `equilibrage` est réservé aux constats de la simulation (voir « Boucle d'équilibrage ») ; le modèle n'en propose jamais, sous aucune classe ;
- un `contenu` qui touche `protocol.ts` ou annonce plus de 3 fichiers de code devient une innovation ;
- une innovation cite au moins une source sur `oldschool.runescape.wiki`, `en.wikipedia.org` ou `bg3.wiki` ;
- plafonds par exécution : 4 bugs, 2 équilibrages, 1 contenu, 1 innovation ; une innovation au plus par 12 h ;
- dédoublonnage par empreinte (`<!-- fp:… -->`) contre les issues ouvertes et celles fermées « not planned » depuis moins de 30 jours, puis par titre proche ;
- titres refusés par décision du propriétaire : le boss mondial (désactivé) n'est jamais reproposé ;
- aucun plafond sur le nombre d'issues ouvertes, aucun blocage sur un monde en pause.

**Rapport sain : le pipeline propose quand même.** Un playtest sans anomalie (couverture complète hors boss désactivé, équilibrage dans les fourchettes) ne doit pas rendre une sortie vide : `scripts/ai/triage.md` impose au moins une proposition concrète et nouvelle (contenu mineur ou innovation sourcée, dédoublonnée contre les issues ouvertes et les évolutions livrées), après lecture de `docs/GAMEPLAY.md` et du code. La recherche quotidienne (`scripts/ai/research.md`) applique la même règle. Sans cela, les runs de triage réussissaient mais restaient muets (`triage-output.json` à `{"issues":[]}`) et le watchdog ouvrait l'alerte « Pipeline AI muet » au bout de 36 h (#172).

**Porte d'ai-dev** (`devGate`, au début du job `prepare`) : une issue ouverte par un compte externe est refusée (label retiré, commentaire) ; une `ai:amelioration` n'est développée qu'après un `ai:dev` posé par un humain et pas retiré par un humain depuis (les poses et retraits faits par une application `[bot]` ne comptent pas).

## Garde-fous d'auto-merge

`decideMerge` (`scripts/ai/merge-guard.mjs`) juge des faits lus par l'API GitHub (fichiers de la PR, checks du commit relu), jamais la sortie d'un agent. Mêmes règles pour toutes les classes, dans cet ordre :

| Règle | Condition | Décision |
|---|---|---|
| 1 | PR de fork | ignorée |
| 2 | chemin protégé modifié (liste `PROTECTED` : pipeline et sa configuration, dépendances, `tsconfig`, juges d'une PR, hôtes du serveur, page et fichiers statiques du client), ou liste de fichiers incomplète | revue humaine |
| 3 | plus de 200 lignes modifiées hors `tests/`, `docs/` et `*.md` (la copie Cloudflare d'un fichier de `server/src` compte une fois) | revue humaine |
| 9 | fichier de test supprimé ou renommé, ou plus de lignes retirées qu'ajoutées sous `tests/` | revue humaine |
| 5 | plus de 10 lignes de code (`client/src`, `server/**/src`, `scripts/bots`) sans aucun test ajouté | renvoi à ai-dev |
| 6 | PR qui touche `client/` et smoke navigateur en échec (attendu 5 min au plus) | renvoi à ai-dev |
| 7 | PR d'équilibrage (label `equilibrage` sur la PR ou son issue) dont la simulation A/B ne confirme pas l'effet, ou sans résultat ; ignorée pour toute autre PR | renvoi à ai-dev |
| 8 | verdict `unavailable` / `REQUEST_CHANGES` ou checks requis non verts / sinon | attente / renvoi à ai-dev / merge |

Le merge est un squash du commit relu exactement (`--match-head-commit`), tenté pendant 3 min. Une branche en retard est mise à jour par GitHub (deux fois au plus), et le nouveau head n'est accepté que s'il fusionne master dans le commit relu ; la CI est alors relancée et l'attente repart pour 3 min. Un conflit renvoie à ai-dev. Après le merge : issues `Closes #N` fermées, puis `pages.yml` et `deploy-cloudflare.yml` lancés selon leurs filtres de chemins (un merge par `GITHUB_TOKEN` ne déclenche aucun `push`). Un renvoi à ai-dev laisse un commentaire `<!-- ai-fix-cycle -->` ; au troisième, `ai:blocked`.

## Boucle d'équilibrage

Seule la simulation du vrai moteur (`npm run sim`, `server/src/sim.ts`, fourchettes de `scripts/bots/balance-targets.json`, `docs/GAMEPLAY.md`) ouvre une issue d'équilibrage et juge la PR qui en sort ; la télémétrie en jeu (`inGame.balance`) n'est qu'un indice dans le digest.

1. **Constat, chaque jour** (`bots.yml`, mode playtest). À côté de la session de bots, le job `sim` joue chaque scénario de `balance-targets.json` (matrice `solo`, `foule`, graine 1 : mêmes résultats tant que le code ne change pas) avec `contents: read`, sans jeton ni secret, en `continue-on-error`. Le job `report`, seul à écrire, attend la session et les deux simulations, joint chaque `balance-<scénario>.json` au rapport (`triage-helper.mjs attach-balance` : `balanceFindings` dans `summary.json` et section « Équilibrage » du digest), publie sur `bot-reports` et lance le triage. Une simulation en échec ne retient ni le rapport ni le triage : le digest dit « aucun résultat » pour ce scénario.
2. **Issue** (`ai-triage.yml`, job `publish`, sans le modèle). Chaque indicateur hors fourchette qui a une constante à régler devient un constat calculé `equilibrage` (`computeFindings`) : indicateur, valeur mesurée, fourchette, constante, pas, commande pour reproduire, et le critère de la revue A/B. Deux au plus par exécution ; les lignes sans constante (`kills`, blocages) restent dans le digest. Empreinte `equilibrage:<id>:<chemin>`, sans la valeur : tant que l'issue est ouverte, le même constat les jours suivants ne crée rien ; une fois l'issue fermée par le merge, s'il persiste, il revient le lendemain pour le pas suivant. Une proposition du modèle qui reprend une empreinte `equilibrage:` est refusée.
3. **PR** (`ai-dev.yml`) : UNE constante d'UN pas, dans `server/src` puis recopiée dans `server/cloudflare/src`, avec test et doc.
4. **Revue A/B** (`ai-review.yml`). Si la PR ou son issue (branche `ai/issue-N`, sinon premier `Closes #N` du corps) porte `equilibrage`, `prepare` lit l'indicateur visé dans l'empreinte de l'issue et son scénario dans `balance-targets.json` de master (`solo` à défaut). Le job `sim` (matrice `base`, `head` ; `contents: read`, sans jeton, secret ni cache) joue ce scénario, même graine, sur le point de départ de la PR (`merge-base` avec master) et sur sa tête, en parallèle du modèle. `publish` lit les deux `balance.json` comme des données et en tire `balance` (`judgeBalance`, fonction pure) : confirmée si l'indicateur visé entre dans sa fourchette ou divise au moins par deux son écart à elle, et si aucun indicateur dans sa fourchette à la base n'en sort à la tête. Sinon, ou sans résultat d'un côté : règle 7, renvoi à ai-dev avec le détail (`balance=` dans la sortie de `decide`). Sans label `equilibrage`, aucune simulation et la règle 7 est ignorée.
5. **Fusion** : règle 8 comme toute PR, puis déploiement. La simulation et les fourchettes sont des chemins protégés (règle 2) : base et tête d'une PR fusionnable automatiquement sont jugées par le même juge.


**Essayer la boucle sans effet de bord.** Un `bots.yml` lancé sur une autre branche que `master` ne publie rien sur `bot-reports` et ne lance pas le triage : le rapport complété (constats compris) est archivé en artefact `bot-report-final-<run>`. `ai-review.yml -f pr=N -f dry_run=true -f balance_target=<id:chemin>` joue l'A/B sur cet indicateur même sans label `equilibrage`, et affiche la décision sans rien écrire.

Durées mesurées en local (Intel i5-7500, une simulation par cœur) : `solo` 10,4 min de CPU (12,5 sur une machine chargée), `foule` 7,6 min, contre ≈ 17 min pour le job de session (15 min de jeu, plus l'installation et la construction). Le run quotidien n'attend donc que le job `report`, ≈ 1 min de plus que la publication faite autrefois dans la session. Une revue d'équilibrage attend la simulation (≈ 12 min avec l'installation sans cache) au lieu du seul modèle : jusqu'à ≈ 12 min de plus, moins la durée du modèle. `--worlds 2 --hours 2` (27 s) sert d'essai rapide, trop bruité pour juger : un pas dans le bon sens y a été refusé, deux indicateurs voisins de leurs bornes en sortant, quand le scénario complet le confirmait.

## ai-dev

- **Mode issue** (`ai:dev`, ou `-f issue=N`) : branche `ai/issue-N`, reconstruite à chaque passe en « master + un commit » (`--force-with-lease` sur le head lu par `prepare`) : le diff de la PR est exactement le travail de l'agent.
- **Mode correction** (`-f pr=P`, lancé par ai-review) : retours de review et de CI dans le contexte. Sur la branche d'un humain, le commit s'ajoute sans rien réécrire. `master` et `main` sont refusés.
- **Reprise** : le travail déjà poussé est reporté sur le master actuel avant que l'agent commence ; en cas de conflit, les fichiers marqués sont listés dans son contexte, et un patch qui garde des marqueurs n'est jamais publié. Entre deux modèles, l'arbre reste en place : le suivant reprend le travail.
- **Fini ou pas** : « fini » = la chaîne de modèles est sortie proprement. Sinon le travail est publié quand même, en PR brouillon sans review, et le watchdog relance ai-dev ; trois passes inachevées → `ai:blocked`. Une passe terminée sans aucune modification a droit à une seconde passe plus courte (`DEV_RETRY=1`).
- **Publication** : patch de 4 Mio au plus, rejoué dans un index temporaire (jamais posé sur le disque de `publish`) ; `.github/workflows/` est exclu (`GITHUB_TOKEN` ne peut pas les pousser). Le résumé de l'agent devient le corps de la PR, sans mention ni référence `#N` active. ai-dev lance ensuite la CI de la branche puis ai-review.

## Modèles et budgets

Chaînes par défaut (`scripts/ai/run-opencode.sh --list-models`, avec `OPENCODE_ROLE`) ; les variables de dépôt `OPENCODE_DEV_MODELS`, `OPENCODE_TRIAGE_MODELS`, `OPENCODE_REVIEW_MODELS` (ou `OPENCODE_MODELS`) les remplacent, `OPENCODE_MODEL` passe un modèle en tête.

| Rôle | Chaîne | Par modèle | Muet | Chaîne entière | Job |
|---|---|---|---|---|---|
| dev | `opencode/deepseek-v4.1-flash-free`, `opencode/big-pickle`, `kilo-free/nvidia/nemotron-3.5-lightning:free`, `kilo-free/stealth/glyph-cluster`, `kilo-free/nvidia/nemotron-3-ultra-550b-a55b:free`, `kilo-free/meta/muse-ember-1.1:free`, `kilo-free/recursive/flint-v1.1:free`, `kilo-free/scaledown/toolcall:free`, `opencode/nemotron-3.5-lightning-free` | 12 min | 120 s | 40 min (+ seconde passe : 20 min, 10 min par modèle) | 75 min |
| triage | `opencode/deepseek-v4.1-flash-free`, les deux Kilo rapides, `kilo-free/nvidia/nemotron-3-ultra-550b-a55b:free`, `kilo-free/meta/muse-ember-1.1:free`, `kilo-free/openrouter/free`, `opencode/big-pickle` | 8 min | 90 s | 12 min | 20 min |
| review | les deux Kilo rapides, `kilo-free/reflection/beam-contributor`, `kilo-free/nvidia/nemotron-3-ultra-550b-a55b:free`, `kilo-free/meta/muse-ember-1.1:free`, `kilo-free/recursive/flint-v1.1:free`, `kilo-free/scaledown/toolcall:free` (pas de Zen : son palier gratuit refuse la review) | 6 min | 60 s | 10 min | 15 min |

Un mur de quota (dont « Sign up for free to continue » de Kilo) fait sauter les autres modèles du même fournisseur. Un modèle qui termine sans écrire la sortie attendue (verdict, propositions) n'a pas abouti : la chaîne passe au suivant. Exception en review, où un modèle affichait parfois sa review sans l'écrire (run 49061526993) : sa dernière réponse est reprise si sa dernière ligne est le verdict et qu'elle ne contient aucune commande shell, dont la sortie pourrait recopier une ligne `VERDICT` du diff. `ai-models-probe.yml`, lancé par le watchdog toutes les 24 h, vérifie depuis un runner que chaque modèle existe, reste gratuit et sait appeler un outil, et ouvre une issue sinon.

## Cadence et watchdog

- `bots.yml` lit `/bots/report` (lecture passive) et lance le triage sur anomalie ou forçage. Sans triage de playtest réussi depuis 12 h, il lance une session de playtest qui force le triage, **même si le monde est en pause** ; après un échec, nouvel essai au plus tôt 4 h plus tard (`decideCollectTrigger`, `scripts/bots/triage-helper.mjs`). Seuls les 200 derniers rapports restent sur `bot-reports`.
- Le triage saute le modèle seulement si le rapport de collecte est sain et qu'une innovation a été proposée depuis moins de 12 h (`skipModel`) ; sur un playtest (forcé), le modèle tourne toujours et doit produire au moins une proposition même si tout est sain.
- `ai-watchdog.yml` relance : `bots.yml` si aucun de ses runs n'a réussi depuis 4 h 30 ; ai-dev pour une issue `ai:dev` sans PR finie (45 min après son dernier run, 4 h après un échec ; une issue par passage) ; `ai:dev` sur une issue `ai:blocked` depuis 12 h (3 fois au plus, marqueur `<!-- ai-retry -->`) ; ai-review pour une PR `ai/issue-*` prête dont le head n'a pas de review récente (30 min entre deux reviews) ; ai-triage pour un rapport critique non trié ; la sonde des modèles. Il ouvre une issue si la CI `push` de master est rouge, et une alerte « Pipeline AI muet » si aucune issue `ai:candidate` n'a été créée depuis 36 h.
- Le rappel par le cron du Worker Cloudflare (4 fois par jour, optionnel) est décrit dans `docs/DEPLOY.md`.

## Mode `dry_run`

Chaque workflow AI a une entrée `dry_run` (défaut `false`). `prepare` et `llm` tournent pour de vrai (lectures, appel au modèle, quota gratuit consommé) ; `publish` affiche chaque écriture (`[dry-run] gh …`, `[dry-run] git push …`) au lieu de la faire, et son résumé indique « dry-run : rien n'a été écrit ». Le titre du run porte « dry-run » sans `#N` : le watchdog et la porte de la collecte ne le comptent pas.

```
gh workflow run ai-triage.yml --ref <branche> -f dry_run=true [-f report=<dossier de bot-reports>] [-f force=true]
gh workflow run ai-dev.yml    --ref <branche> -f dry_run=true -f issue=<N>   # ou -f pr=<P>
gh workflow run ai-review.yml --ref <branche> -f dry_run=true -f pr=<P>
```

## À la main

- Décider des `ai:amelioration` : poser `ai:dev` (feu vert), ou fermer en « not planned » (pas reproposée pendant 30 jours).
- Relire et merger, ou fermer, les PR `ai:revue-humaine`.
- Reprendre les `ai:blocked` après trois nouvelles tentatives, et fermer les alertes « CI rouge sur master » et « Pipeline AI muet » une fois réglées.
- Réglages du dépôt : « Allow GitHub Actions to create and approve pull requests » activé (ai-dev ouvre ses PR avec `GITHUB_TOKEN`) ; protection de `master` décrite dans `docs/DEPLOY.md`.
- Lancer les trois `dry_run` sur une branche qui modifie le pipeline, avant de la merger.

## Limites connues

- Un job `llm` tué par son timeout ou un runner perdu ne publie rien : les budgets de chaîne restent sous le timeout du job pour l'éviter.
- Les sorties du job `llm` (fin ou non de l'agent) sont des données non fiables : elles choisissent entre brouillon et review, jamais le merge.
- Le cache d'Actions reste partagé par branche : le binaire opencode est mis en cache avant que l'agent tourne, et le job `llm` n'utilise pas le cache npm.
- Règle 9 : un test neutralisé sans retirer de ligne (`it.skip`) n'est vu que par la review.
- Règle 7 : une PR d'équilibrage qui modifie aussi le bot de référence (`server/src/bots.ts` ou sa copie Cloudflare) déplacerait la mesure qui la juge : elle n'est jamais confirmée (`touchesReferenceBot`), retour en dev. La simulation de la tête exécute le code de la PR : la règle 7 mesure un effet, elle ne protège pas d'un code qui tricherait sur ses propres chiffres (c'est le rôle de la review et des chemins protégés, dont `server/src/sim.ts` et `scripts/bots/balance-targets.json`). Un indicateur au bord de sa fourchette (`foule-xp` : 37 729 pour un plafond de 37 800 ; duels proches de 10 s) peut en sortir par le seul bruit de la simulation (à graine égale, changer une constante change toute la suite des tirages) : renvoi à ai-dev, sans merge. La revue ne rejoue que le scénario du constat visé ; une PR mise à jour par GitHub après la revue n'est pas resimulée.
