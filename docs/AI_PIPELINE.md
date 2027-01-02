# Pipeline AI d'auto-développement

Chaque jour, des bots jouent et un modèle gratuit trie leur rapport ; un autre conçoit une extension du jeu (zone, village, chaîne de quêtes, élite, système) ; un troisième cherche des bugs dans un module et les prouve. Un agent implémente, un autre relit, et le code décide du merge. Tout tourne sur GitHub Actions avec `GITHUB_TOKEN` seul (aucun jeton personnel) et des modèles gratuits sans clé d'API.

```
bots.yml (collecte deux fois par heure ; playtest quotidien = session de bots ‖ simulation d'équilibrage)
  │                                                            ──► rapport sur la branche bot-reports
  └─► ai-triage.yml ──► issues : bug, equilibrage, contenu (+ ai:dev) ; innovation (ai:amelioration)
ai-research.yml (atelier quotidien) : directive du jour calculée ──► conception : 1 extension (+ ai:dev)
  │                                                              └─► audit d'un module : bugs prouvés (+ ai:dev)
issue `bug` du propriétaire ou d'un collaborateur
  └─► ai-dev.yml ──► PR ai/issue-N (en brouillon tant que l'agent n'a pas fini)
        └─► ai-review.yml (‖ simulation A/B si equilibrage ou gros contenu) ──► squash merge du commit relu ──► déploiements
              └─ corrections, CI rouge ou conflit ──► ai-dev.yml -f pr=P (2 cycles au plus)
ai-watchdog.yml : relance tout maillon resté en plan (fin de CI, AI dev, AI triage ; et toutes les heures)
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
- **ai-research** : le modèle écrit des fichiers Markdown dans `propositions/` ; `triage-publish.mjs check-research-output` les valide encore dans le job sans jeton (et rejoue le test de chaque bug), en fait `research-output.json`, puis `publish` les revalide avec les règles du triage.
- **ai-review** : `.git/ai-review-output.md`, dont seule la dernière ligne `VERDICT: APPROVE|REQUEST_CHANGES` compte (jamais le journal du modèle ; seule sa dernière réponse peut remplacer le fichier, voir « Modèles et budgets ») → `scripts/ai/merge-guard.mjs`. Sans verdict : `unavailable`, ni merge ni renvoi.
- **ai-dev** : tout l'arbre de travail figé en patch → `scripts/ai/dev-patch.sh push` ; le résumé `.git/ai-summary.md` et le plan `.git/ai-plan.md`, nettoyés, deviennent des textes de la PR.

Seul le texte d'auteurs de confiance (propriétaire, membres, collaborateurs, bot du pipeline) entre dans un prompt (`scripts/ai/trust.mjs`). Une PR de fork n'est ni relue ni reprise ; une PR en brouillon n'est pas relue.

## Taxonomie et labels

Une issue du pipeline porte `ai:candidate` et une classe. La classe décide de ce qui part seul.

| Classe (label) | D'où elle vient | Développement | Fusion |
|---|---|---|---|
| `bug` | constat calculé, triage, audit quotidien ; ou une personne de confiance | automatique | automatique sous garde-fous, avec un test de non-régression |
| `equilibrage` | simulation seulement, jamais un modèle | automatique | automatique si l'A/B confirme |
| `contenu` | triage : ajout mineur, 3 fichiers de code au plus (copies non comptées) | automatique | automatique sous garde-fous |
| `extension` | atelier quotidien : fiche de design complète | automatique, en plusieurs passes | humaine si elle touche du code ; automatique si elle n'est faite que de contenu |
| `ai:amelioration` (innovation) | triage : protocole, sauvegardes, argent réel, architecture | après un `ai:dev` posé par un humain | automatique sous garde-fous |

| Autre label | Posé par | Effet |
|---|---|---|
| `ai:candidate` | triage et atelier (toute issue créée), watchdog (alerte « CI rouge sur master ») | issue proposée par le pipeline |
| `ai:dev` | programme (toutes les classes sauf l'innovation), humain (feu vert), watchdog (nouvelle tentative) | lance ai-dev |
| `ai` | ai-dev | PR écrite par l'agent |
| `ai:revue-humaine` | ai-review (garde-fou 2, 3 ou 9) | merge à faire à la main ; plus de review automatique, seuls les conflits sont encore réparés |
| `ai:blocked` | ai-dev (aucun travail publiable, ou trop de passes inachevées), ai-review (2 cycles de correction sans succès) | intervention humaine ; le watchdog retente l'issue après 12 h, 3 fois au plus |

**Signaler un bug** : ouvrir une issue avec le label `bug` suffit au propriétaire et aux collaborateurs. ai-dev part aussitôt et pose lui-même `ai:dev`. L'issue d'un compte externe n'est jamais développée : la recopier.

Un label posé avec `GITHUB_TOKEN` ne déclenche aucun workflow : `publish` lance lui-même ai-dev sur les issues qu'il ouvre.

**Le modèle propose, le code décide** (`planIssues`, fonction pure) :

- `equilibrage` est réservé aux constats de la simulation (voir « Boucle d'équilibrage ») ; le modèle n'en propose jamais, sous aucune classe ;
- un `contenu` ou une `extension` qui touche `protocol.ts`, une extension qui touche un chemin protégé, un contenu de plus de 3 fichiers de code deviennent des innovations ;
- une innovation cite au moins une source sur `oldschool.runescape.wiki`, `en.wikipedia.org` ou `bg3.wiki` ;
- plafonds par exécution : 4 bugs, 2 équilibrages, 1 contenu, 1 extension, 1 innovation ; une innovation au plus par 12 h, une extension par 20 h ;
- pas plus de 3 extensions ouvertes en même temps, sans compter celles qui sont `ai:blocked` : ce plafond ne retient que cette classe, jamais le reste du pipeline ;
- dédoublonnage par empreinte (`<!-- fp:… -->`) contre les issues ouvertes et celles fermées « not planned » depuis moins de 30 jours, puis par titre proche ;
- titres refusés par décision du propriétaire : le boss mondial (Titan, désactivé) n'est jamais reproposé ; boss de zone et élites sont bienvenus ;
- aucun plafond sur le nombre total d'issues ouvertes, aucun blocage sur un monde en pause.

**Rapport sain : le pipeline propose quand même.** Un playtest sans anomalie ne doit pas rendre une sortie vide : `scripts/ai/triage.md` impose au moins une proposition concrète et nouvelle, de préférence un contenu mineur qui comble un trou de l'inventaire du jeu joint au bundle. Sans cela, les runs de triage réussissaient mais restaient muets (`triage-output.json` à `{"issues":[]}`) et le watchdog ouvrait l'alerte « Pipeline AI muet » au bout de 36 h (#172).

**Porte d'ai-dev** (`devGate`, au début du job `prepare`) : une issue ouverte par un compte externe est refusée (label retiré, commentaire) ; une `ai:amelioration` n'est développée qu'après un `ai:dev` posé par un humain et pas retiré par un humain depuis (les poses et retraits faits par une application `[bot]` ne comptent pas).

## Atelier quotidien

`ai-research.yml` fait tourner deux jobs `llm` en parallèle, chacun avec son bundle et ses consignes. L'échec de l'un n'empêche pas l'autre de publier.

**La directive du jour est calculée, pas improvisée** (`scripts/ai/directive.mjs`, fonctions pures). Le script charge les modules du jeu (`server/src/{zones,geography,combat,mobs,gameplay}.ts`) et compte, zone par zone, quêtes, visites, PNJ, répliques qui se souviennent du joueur, lieux-dits, camps, élites, niveaux creux et terre libre. Il choisit ensuite un thème parmi sept (chaîne de quêtes, personnages, élite ou boss de zone, hameau, zone, fonctionnalité, vie du monde) : les quatre derniers proposés attendent leur tour, et la cible est l'endroit le plus démuni pas encore servi par ce thème (`<!-- theme:… -->` dans l'issue). `node scripts/ai/directive.mjs` affiche l'inventaire et les identifiants pris, sans réseau.

**Conception** (`scripts/ai/research.md`, avec `docs/UNIVERS.md` et `docs/CONTENU.md` joints) : le modèle rend une fiche, pas une idée. Le programme refuse une fiche de moins de 3 000 ou de plus de 40 000 caractères, sans l'une des sections Intention, Histoire, Déroulé, Données, Textes, Étapes et Critères d'acceptation, qui contient un « à définir », ou dont un identifiant est déjà pris, mal formé ou jamais décrit. Le modèle lance ce contrôle lui-même et corrige avant de finir. Rien à concevoir ce jour-là (extension de moins de 20 h, ou 3 en cours) : l'audit tourne seul.

**Audit** (`scripts/ai/audit.md`) : un module par jour, parmi les quatorze plus gros ou plus remués depuis deux semaines (hors chemins protégés). Un bug n'est gardé qu'avec un emplacement `fichier:ligne` et un test vitest complet que le programme rejoue et voit échouer **par une assertion** ; un test vert ou un import raté ne prouvent rien. Le test part avec l'issue et devient le test de non-régression de la PR. Ne rien trouver est un résultat valable (`propositions/rien.md`).

Les textes sources : `docs/UNIVERS.md` est la bible (ton, lieux, personnages, fils ouverts), `docs/CONTENU.md` donne les recettes, les invariants et les barèmes. Chaque PR de contenu les tient à jour.

## Garde-fous d'auto-merge

`decideMerge` (`scripts/ai/merge-guard.mjs`) juge des faits lus par l'API GitHub (fichiers de la PR, checks du commit relu), jamais la sortie d'un agent. Mêmes règles pour toutes les classes, dans cet ordre :

| Règle | Condition | Décision |
|---|---|---|
| 1 | PR de fork | ignorée |
| 2 | chemin protégé modifié (liste `PROTECTED` : pipeline et sa configuration, dépendances, `tsconfig`, juges d'une PR, hôtes du serveur, page et fichiers statiques du client), ou liste de fichiers incomplète | revue humaine |
| 3 | plus de 200 lignes modifiées hors `tests/`, `docs/` et `*.md` ; **1 500** si la PR n'est faite que de modules de contenu et que la simulation A/B a tourné. Les copies de `server/src` (Cloudflare, et `geography.ts` et `solids.ts` du client) et `solids-data.ts`, généré, ne comptent pas | revue humaine |
| 9 | fichier de test supprimé ou renommé, ou plus de lignes retirées qu'ajoutées sous `tests/` | revue humaine |
| 5 | plus de 10 lignes de code (`client/src`, `server/**/src`, `scripts/bots`) sans aucun test ajouté ; dès la première pour une issue `bug` | renvoi à ai-dev |
| 6 | PR qui touche `client/` et smoke navigateur en échec (attendu 5 min au plus) | renvoi à ai-dev |
| 7 | simulation A/B défavorable ou sans résultat : l'effet visé n'y est pas (PR d'équilibrage), ou un indicateur décroche (gros contenu) ; ignorée pour toute autre PR | renvoi à ai-dev |
| 8 | verdict `unavailable` / `REQUEST_CHANGES` ou checks requis non verts / sinon | attente / renvoi à ai-dev / merge |

**Modules de contenu** (`CONTENT`) : `gameplay.ts`, `mobs.ts` et `geography.ts` (`server/src` et leurs copies), `client/src/biomes.ts`, `npc-models.ts` et `mob-models.ts`, plus `solids-data.ts`, réécrit par une commande. Ce sont surtout des données, dont les tests du jeu vérifient les invariants. Une PR qui n'y touche que des lignes de ces fichiers, plus tests et documentation, est « de contenu » ; une ligne ailleurs dans le code (moteur, interface, décor) et le plafond ordinaire s'applique.

Le merge est un squash du commit relu exactement (`--match-head-commit`), tenté pendant 3 min. Une branche en retard est mise à jour par GitHub (deux fois au plus), et le nouveau head n'est accepté que s'il fusionne master dans le commit relu ; la CI est alors relancée et l'attente repart pour 3 min. Un conflit renvoie à ai-dev. Après le merge : issues `Closes #N` fermées, puis `pages.yml` et `deploy-cloudflare.yml` lancés selon leurs filtres de chemins (un merge par `GITHUB_TOKEN` ne déclenche aucun `push`). Un renvoi à ai-dev laisse un commentaire `<!-- ai-fix-cycle -->` ; au troisième, `ai:blocked`.

**Le clic que GitHub exige.** Depuis juin 2026, les runs `pull_request` d'une PR ouverte ou mise à jour avec `GITHUB_TOKEN` attendent qu'une personne qui a l'écriture clique « Approve workflows to run », et la PR reste `BLOCKED` jusque-là, même avec les checks requis verts ([annonce](https://github.blog/changelog/2026-05-21-bot-created-pull-requests-can-run-workflows-if-approved), [documentation](https://docs.github.com/en/actions/concepts/security/github_token)). ai-review ne contourne pas cette règle : quand tout le reste est acquis, il demande le clic une fois par commit (`<!-- ai-approve:… -->`, `result=needs_approval`). Le clic lance la CI, dont la fin réveille le watchdog, qui relance la review et le merge.

## Boucle d'équilibrage

Seule la simulation du vrai moteur (`npm run sim`, `server/src/sim.ts`, fourchettes de `scripts/bots/balance-targets.json`, `docs/GAMEPLAY.md`) ouvre une issue d'équilibrage et juge la PR qui en sort ; la télémétrie en jeu (`inGame.balance`) n'est qu'un indice dans le digest.

1. **Constat, chaque jour** (`bots.yml`, mode playtest). À côté de la session de bots, le job `sim` joue chaque scénario de `balance-targets.json` (matrice `solo`, `foule`, graine 1 : mêmes résultats tant que le code ne change pas) avec `contents: read`, sans jeton ni secret, en `continue-on-error`. Le job `report`, seul à écrire, attend la session et les deux simulations, joint chaque `balance-<scénario>.json` au rapport (`triage-helper.mjs attach-balance` : `balanceFindings` dans `summary.json` et section « Équilibrage » du digest), publie sur `bot-reports` et lance le triage. Une simulation en échec ne retient ni le rapport ni le triage : le digest dit « aucun résultat » pour ce scénario.
2. **Issue** (`ai-triage.yml`, job `publish`, sans le modèle). Chaque indicateur hors fourchette qui a une constante à régler devient un constat calculé `equilibrage` (`computeFindings`) : indicateur, valeur mesurée, fourchette, constante, pas, commande pour reproduire, et le critère de la revue A/B. Deux au plus par exécution ; les lignes sans constante (`kills`, blocages) restent dans le digest. Empreinte `equilibrage:<id>:<chemin>`, sans la valeur : tant que l'issue est ouverte, le même constat les jours suivants ne crée rien ; une fois l'issue fermée par le merge, s'il persiste, il revient le lendemain pour le pas suivant. Une proposition du modèle qui reprend une empreinte `equilibrage:` est refusée.
3. **PR** (`ai-dev.yml`) : UNE constante d'UN pas, dans `server/src` puis recopiée dans `server/cloudflare/src`, avec test et doc.
4. **Revue A/B** (`ai-review.yml`). Si la PR ou son issue (branche `ai/issue-N`, sinon premier `Closes #N` du corps) porte `equilibrage`, `prepare` lit l'indicateur visé dans l'empreinte de l'issue et son scénario dans `balance-targets.json` de master (`solo` à défaut). Le job `sim` (matrice `base`, `head` ; `contents: read`, sans jeton, secret ni cache) joue ce scénario, même graine, sur le point de départ de la PR (`merge-base` avec master) et sur sa tête, en parallèle du modèle. `publish` lit les deux `balance.json` comme des données et en tire `balance` (`judgeBalance`, fonction pure) : confirmée si l'indicateur visé entre dans sa fourchette ou divise au moins par deux son écart à elle, et si aucun indicateur dans sa fourchette à la base n'en sort à la tête. Sinon, ou sans résultat d'un côté : règle 7, renvoi à ai-dev avec le détail (`balance=` dans la sortie de `decide`).
5. **Gros contenu** : une PR de modules de contenu de plus de 200 lignes joue la même A/B (scénario `solo`) sans indicateur visé (`balance_target=regression`). Elle est retenue si un indicateur dans sa fourchette à la base en sort, à la tête, de plus de 20 % au-delà de la borne : sur une seule graine, un indicateur au bord en sort de quelques pour cent quoi qu'on change (la moitié des A/B passées). Un écart plus petit devient au pire un constat du lendemain. Toute autre PR n'est pas simulée.
6. **Fusion** : règle 8 comme toute PR, puis déploiement. La simulation et les fourchettes sont des chemins protégés (règle 2) : base et tête d'une PR fusionnable automatiquement sont jugées par le même juge.

**Essayer la boucle sans effet de bord.** Un `bots.yml` lancé sur une autre branche que `master` ne publie rien sur `bot-reports` et ne lance pas le triage : le rapport complété (constats compris) est archivé en artefact `bot-report-final-<run>`. `ai-review.yml -f pr=N -f dry_run=true -f balance_target=<id:chemin>` joue l'A/B sur cet indicateur même sans label `equilibrage`, et affiche la décision sans rien écrire.

Durées mesurées en local (Intel i5-7500, une simulation par cœur) : `solo` et `foule` ≈ 17 min de CPU chacune sur une machine chargée, autant que le job de session (15 min de jeu, plus l'installation et la construction). Le run quotidien n'attend donc guère que le job `report`, ≈ 1 min de plus que la publication faite autrefois dans la session. Une revue d'équilibrage attend la simulation (≈ 18 min avec l'installation sans cache, 30 au plus) au lieu du seul modèle. `--worlds 2 --hours 2` (45 s) sert d'essai rapide, trop bruité pour juger : un pas dans le bon sens y a été refusé, deux indicateurs voisins de leurs bornes en sortant, quand le scénario complet le confirmait.

## ai-dev

- **Mode issue** (`ai:dev`, `bug` d'une personne de confiance, ou `-f issue=N`) : branche `ai/issue-N`, reconstruite à chaque passe en « master + un commit » (`--force-with-lease` sur le head lu par `prepare`) : le diff de la PR est exactement le travail de l'agent.
- **Mode correction** (`-f pr=P`, lancé par ai-review ou par le watchdog) : retours de review et de CI dans le contexte. Sur la branche d'un humain, le commit s'ajoute sans rien réécrire. `master` et `main` sont refusés.
- **Reprise** : le travail déjà poussé est reporté sur le master actuel avant que l'agent commence ; en cas de conflit, les fichiers marqués sont listés dans son contexte, et un patch qui garde des marqueurs n'est jamais publié. `PATCH_NOTES.md`, où chaque PR écrit en tête, est fusionné sans conflit. Entre deux modèles, l'arbre reste en place : le suivant reprend le travail.
- **Contenu et extensions** : la fiche entière est dans le contexte, `docs/CONTENU.md` et `docs/UNIVERS.md` sont joints au prompt.
- **Extension** : l'agent écrit un plan à cocher (`.git/ai-plan.md`) d'après les étapes de la fiche, avance une étape à la fois (données, copies, textes, tests, docs), puis une seconde passe (`DEV_RETRY=2`) relit le travail face à la fiche. Tant qu'une case est vide, la PR reste en brouillon ; le plan est noté dans son commentaire, d'où le run suivant le reprend (`trust.mjs plan`).
- **Fini ou pas** : « fini » = la chaîne de modèles est sortie proprement, et le plan n'a plus de case vide. Sinon le travail est publié quand même, en PR brouillon sans review, et le watchdog relance ai-dev ; trois passes inachevées (six pour une extension) → `ai:blocked`. Une passe terminée sans aucune modification a droit à une seconde passe plus courte (`DEV_RETRY=1`).
- **Publication** : patch de 4 Mio au plus, rejoué dans un index temporaire (jamais posé sur le disque de `publish`) ; `.github/workflows/` est exclu (`GITHUB_TOKEN` ne peut pas les pousser). Le résumé de l'agent devient le corps de la PR, sans mention ni référence `#N` active. ai-dev lance ensuite la CI de la branche puis ai-review.

La review d'une extension ou d'un contenu relit la fiche point par point : fidélité, complétude, cohérence avec l'univers, intérêt pour le joueur, règles du monde (`scripts/ai/review.md`).

## Modèles et budgets

`OPENCODE_ROLE=<rôle> scripts/ai/run-opencode.sh --list-models` affiche la chaîne exacte. Les variables de dépôt `OPENCODE_DEV_MODELS`, `OPENCODE_TRIAGE_MODELS`, `OPENCODE_REVIEW_MODELS` et `OPENCODE_RESEARCH_MODELS` (ou `OPENCODE_MODELS`) les remplacent ; `OPENCODE_MODEL` passe un modèle en tête de la chaîne par défaut.

| Rôle | Fournisseurs | Par modèle | Muet | Chaîne entière | Job |
|---|---|---|---|---|---|
| dev | Zen, Kilo | 12 min | 120 s | 40 min (+ seconde passe : 20 min, 10 min par modèle) | 75 min |
| dev, extension | mêmes modèles | 25 min | 300 s | 90 min (+ relecture : 40 min) | 150 min |
| triage | Zen, Kilo | 8 min | 90 s | 12 min | 20 min |
| review | Kilo (le palier gratuit de Zen refuse la review) | 6 min | 60 s | 10 min | 15 min |
| review, extension | mêmes modèles | 12 min | 120 s | 25 min | 35 min |
| research, un job par sujet | Zen, Kilo | 15 min | 300 s | 50 min | 65 min |

Le dépôt est public : les minutes d'Actions sont gratuites, et la vraie limite est le quota des modèles. Un job dure toujours plus longtemps que ses budgets (vérifié par `tests/pipeline.test.ts`), sinon il serait tué sans rien publier.

Le budget d'une chaîne est partagé : chaque modèle restant se voit réserver `OPENCODE_MIN_SHARE_S` (420 s par défaut) avant que le modèle courant ne reçoive le reste, plafonné à son timeout nominal. Sans cette réserve, deux tentatives qui vont jusqu'au timeout mangeaient tout le budget et les modèles suivants étaient expédiés en quelques secondes, jamais jugés (run 53174788864 : 3 s pour les modèles 4 à 7, tous sur un mur de quota).

Un mur de quota (dont « Sign up for free to continue » de Kilo) fait sauter les autres modèles du même fournisseur. Un modèle qui termine sans écrire la sortie attendue (verdict, propositions) n'a pas abouti : la chaîne passe au suivant. Exception en review, où un modèle affichait parfois sa review sans l'écrire (run 49061526993) : sa dernière réponse est reprise si sa dernière ligne est le verdict et qu'elle ne contient aucune commande shell, dont la sortie pourrait recopier une ligne `VERDICT` du diff. `ai-models-probe.yml`, lancé par le watchdog toutes les 24 h, vérifie depuis un runner que chaque modèle existe, reste gratuit et sait appeler un outil, et ouvre une issue sinon.

## Cadence et watchdog

- `bots.yml` lit `/bots/report` (lecture passive) et lance le triage sur anomalie ou forçage. Sans triage de playtest réussi depuis 12 h, il lance une session de playtest qui force le triage, **même si le monde est en pause** ; après un échec, nouvel essai au plus tôt 4 h plus tard (`decideCollectTrigger`, `scripts/bots/triage-helper.mjs`). Seuls les 200 derniers rapports restent sur `bot-reports`.
- Le triage saute le modèle seulement si le rapport de collecte est sain et qu'une innovation ou une extension a été proposée depuis moins de 12 h (`skipModel`) ; sur un playtest (forcé), le modèle tourne toujours et doit produire au moins une proposition même si tout est sain.
- `ai-watchdog.yml` relance :
  - `bots.yml` si aucun de ses runs n'a réussi depuis 4 h 30, et l'atelier si aucun n'a réussi depuis 24 h (nouvel essai 4 h après un échec) : GitHub abandonne la plupart des crons ;
  - ai-dev pour une issue `ai:dev` sans PR finie, les bugs d'abord (45 min après son dernier run, 4 h après un échec ; une issue par passage), et pour une PR `ai/issue-*` en conflit avec master, même `ai:revue-humaine` (une par passage, 4 h entre deux) ;
  - `ai:dev` sur une issue `ai:blocked` depuis 12 h (3 fois au plus, marqueur `<!-- ai-retry -->`) ;
  - ai-review pour une PR `ai/issue-*` prête dont le head n'a pas de review récente (30 min entre deux reviews, 5 min si elle n'attendait que le clic) ;
  - ai-triage pour un rapport critique non trié ; la sonde des modèles.
- Il ouvre une issue si la CI `push` de master est rouge, et une alerte « Pipeline AI muet » si aucune issue `ai:candidate` n'a été créée depuis 36 h.
- Le rappel par le cron du Worker Cloudflare (4 fois par jour, optionnel) est décrit dans `docs/DEPLOY.md`.

## Mode `dry_run`

Chaque workflow AI a une entrée `dry_run` (défaut `false`). `prepare` et `llm` tournent pour de vrai (lectures, appel au modèle, quota gratuit consommé) ; `publish` affiche chaque écriture (`[dry-run] gh …`, `[dry-run] git push …`) au lieu de la faire, et son résumé indique « dry-run : rien n'a été écrit ». Le titre du run porte « dry-run » sans `#N` : le watchdog et la porte de la collecte ne le comptent pas.

```
gh workflow run ai-triage.yml   --ref <branche> -f dry_run=true [-f report=<dossier de bot-reports>] [-f force=true]
gh workflow run ai-research.yml --ref <branche> -f dry_run=true
gh workflow run ai-dev.yml      --ref <branche> -f dry_run=true -f issue=<N>   # ou -f pr=<P>
gh workflow run ai-review.yml   --ref <branche> -f dry_run=true -f pr=<P>
```

## À la main

- **Cliquer « Approve workflows to run »** en bas de chaque PR de l'agent (voir « Garde-fous ») : rien ne fusionne sans ce geste. Pour s'en passer, une GitHub App gratuite, installée sur ce seul dépôt, ouvrirait les PR avec son propre jeton ; elle n'est pas en place, c'est au propriétaire d'en décider.
- Relire et merger, ou fermer, les PR `ai:revue-humaine` : c'est là qu'arrivent les extensions qui touchent au moteur ou à l'interface.
- Décider des `ai:amelioration` : poser `ai:dev` (feu vert), ou fermer en « not planned » (pas reproposée pendant 30 jours). Fermer ainsi une extension dont la fiche ne plaît pas suffit aussi à l'arrêter ; fermer sa PR si elle est déjà ouverte.
- Reprendre les `ai:blocked` après trois nouvelles tentatives, et fermer les alertes « CI rouge sur master » et « Pipeline AI muet » une fois réglées.
- Réglages du dépôt : « Allow GitHub Actions to create and approve pull requests » activé (ai-dev ouvre ses PR avec `GITHUB_TOKEN`) ; protection de `master` décrite dans `docs/DEPLOY.md`.
- Lancer les quatre `dry_run` sur une branche qui modifie le pipeline, avant de la merger.

## Limites connues

- Un job `llm` tué par son timeout ou un runner perdu ne publie rien : les budgets de chaîne restent sous le timeout du job pour l'éviter.
- Les sorties du job `llm` (fin ou non de l'agent) sont des données non fiables : elles choisissent entre brouillon et review, jamais le merge.
- Le cache d'Actions reste partagé par branche : le binaire opencode est mis en cache avant que l'agent tourne, et le job `llm` n'utilise pas le cache npm.
- Règle 9 : un test neutralisé sans retirer de ligne (`it.skip`) n'est vu que par la review.
- Règle 3 : `gameplay.ts` et `mobs.ts` contiennent aussi quelques règles pures ; une grosse PR de contenu qui en change une n'est jugée que par les tests, la simulation et la review.
- La fiche d'une extension est écrite par un modèle et développée sans relecture humaine : le programme en contrôle la forme, les identifiants et la complétude, pas le goût. La review automatique, puis la relecture humaine des PR de code, jugent le reste.
- Règle 7 : une PR d'équilibrage qui modifie aussi le bot de référence (`server/src/bots.ts` ou sa copie Cloudflare) déplacerait la mesure qui la juge : elle n'est jamais confirmée (`touchesReferenceBot`), retour en dev. La simulation de la tête exécute le code de la PR : la règle 7 mesure un effet, elle ne protège pas d'un code qui tricherait sur ses propres chiffres (c'est le rôle de la review et des chemins protégés, dont `server/src/sim.ts` et `scripts/bots/balance-targets.json`). Un indicateur au bord de sa fourchette (`foule-xp` : 37 729 pour un plafond de 37 800 ; duels proches de 10 s) peut en sortir par le seul bruit de la simulation (à graine égale, changer une constante change toute la suite des tirages) : renvoi à ai-dev, sans merge. La revue ne rejoue que le scénario du constat visé ; une PR mise à jour par GitHub après la revue n'est pas resimulée.
