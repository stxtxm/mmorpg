# AGENTS.md — guide pour un agent qui reprend le dev

Lis ce fichier + `README.md` + `docs/REPRISE.md` (état courant : PR ouvertes, ordre de fusion, travaux restants). Objectif : pouvoir **continuer le dev depuis le NAS ou un PC** sans rien casser.

## Repo
- **GitHub** : `stxtxm/mmorpg`, branche par défaut **`master`**, PR obligatoire, CI obligatoire, **pas de push direct master**. Crée une branche + PR.
- **Type** : monorepo npm workspaces. **TypeScript strict**. Style existant. **FR** dans l'UI/docs.
- **Dossier projet** : `/home/timo/dev/mmorpg`.
- **Sur le NAS : rien ne tourne, juste le code.** Pas de `node_modules`/`dist`/service. Tout est **re-déployable**. `npm install` + `npm run ci`.
- **Secrets : jamais dans le repo.** CF (`CLOUDFLARE_API_TOKEN`…) en **repo secrets GitHub** ou auth `wrangler` hors repo ; SSH hors repo. Rien dans les logs.

## Structure
```
client/                 Babylon.js + Vite + PWA
  src/main.ts           scène + sync + HUD RPG + perf
  src/input.ts          clavier ZQSD AZERTY + flèches + tactile, remap (déplacement, capacités, parler/journal/chat)
  src/hud.ts            HUD accessible + joystick + journal/sac + dialogue PNJ + chat + notifications + prologue
  src/tips.ts           conseils des premiers pas, un à la fois (pur, testé)
  src/entities.ts       rendu des monstres et des PNJ (marqueurs de quête)
  src/world.ts          le monde affiché, construit autour du joueur : terrain.ts (sol, eau), flora.ts (végétation), decor.ts (maçonnerie), village.ts et places.ts (lieux), sky.ts
  src/geography.ts      LA CARTE, copie du serveur : régions, routes, camps, lieux (biomes.ts en tire relief et couleurs, worldmap.ts la carte du joueur)
  src/solids.ts         LES OBSTACLES, copie du serveur (solids-data.ts : généré depuis le décor, dont les arbres que plante flora.ts)
  src/character.ts  src/npc-models.ts  src/mob-models.ts   modèles peints par paint.ts
  src/net/sync.ts       sync PUR testé (applyMove/reconcile/interpolation ; v2 : intention quantifiée, rejeu de l'historique, horloge serveur)
  src/protocol.ts       protocole WS
server/                 serveur Node + ws autoritaire (alternative/LAN/VM, pas lancé sur NAS)
  src/engine.ts         MOTEUR DE JEU pur, partagé à l'identique avec Cloudflare : joueurs, bots, mobs, combat, quêtes, chat, rapport, sauvegardes
  src/server.ts         adaptateur Node : HTTP /health + /bots/report, ws, tick 20Hz, fichiers DATA_DIR, garde-fous réseau
  src/index.ts          point d'entrée (PORT, BOTS_IN_GAME, DATA_DIR, MAX_PLAYERS, arrêt propre)
  src/gameplay.ts       contenu RPG (zones, objets, PNJ, quêtes, contrats du jour, boutiques, revente, équipement, potions) + règles pures
  src/geography.ts      LA CARTE : côtes, régions, routes, camps, avant-postes, lieux, planchers (à recopier dans server/cloudflare/src ET client/src)
  src/solids.ts         obstacles : pushOut, isFree, freeSpot (trois copies) ; solids-data.ts est GÉNÉRÉ depuis le décor affiché : `npx vitest run tests/solids.test.ts -u` dès qu'un lieu, une route, un camp, un PNJ ou un décor change, jamais à la main
  src/mobs.ts           dix-neuf types de monstres, apparition, IA (riposte, meute, attaque à vue), ciblage, densité selon la population, butin
  src/bots.ts           bot de référence de l'équilibrage (politique FIGÉE) + télémétrie `balance` + audit du monde (QA)
  src/sim.ts            simulation d'équilibrage : le vrai moteur à pas fixe de 50 ms (`npm run sim`, fourchettes scripts/bots/balance-targets.json)
  src/movement.ts       applyMove pur (parité testée) ; skirt : bots et monstres contournent
  src/protocol.ts  src/combat.ts  src/zones.ts  src/ratelimit.ts
server/cloudflare/      Cloudflare Worker + Durable Objects (socket déployé)
  src/index.ts          adaptateur Cloudflare : sockets hibernables, boucle 20 Hz en mémoire, alarmes, stockage
  src/lifecycle.ts      politique d'alarmes et budget du quota gratuit (pur, testé)
  src/engine.ts + modules purs   copies IDENTIQUES de server/src (parité testée)   wrangler.toml
scripts/                gen-icons, test-server-ci, loadtest (test de charge, hors CI), bots/ (session de playtest)
tests/                  vitest (sync/parité/RPG/bots) + intégration WS
.github/workflows/      CI + Pages + Cloudflare + pipeline AI (bots, triage, dev, review, watchdog)
docs/                   ARCHITECTURE / GAMEPLAY / TESTING / DEPLOY / PERF_SYNC / AI_PIPELINE
packages/               (vide)
```

## Commandes (depuis racine, après `npm install`)
```
npm run ci          # typecheck + build + tests unitaires + test WS serveur   ← gate CI
npm run typecheck   # tsc client + serveur + scripts .mjs
npm run build       # client (tsc+vite+PWA) + serveur (tsc)
npm test            # vitest
npm run test:server-ci
npm run loadtest    # test de charge du serveur Node, protocole v1 ou v2 (hors CI ; docs/TESTING.md)
npm run dev:client  # http://localhost:5173
npm run dev:server  # :2567 (optionnel ; socket principal = Cloudflare)
npm run gen:icons
npm run sim         # équilibrage sur le vrai moteur (scénarios dans scripts/bots/balance-targets.json) → balance.json
```
Serveur CF : `cd server/cloudflare && npm ci && npx wrangler deploy` (auth CF hors repo).

## Notes de patch (obligatoire à chaque PR)
- **`PATCH_NOTES.md` (racine du repo)** est l'historique des changements, consultable en jeu dans le menu (Échap → onglet « Notes de patch »), alimenté par import `?raw`.
- **Chaque PR ajoute une entrée en tête** : `## AAAA-MM-JJ · Sujet (#PR)` puis une puce `-` par changement. Les agents (humain ou pipeline AI) le font dans la PR elle-même, comme n'importe quel fichier de code.
- Le fichier est en Markdown simple (titres `##`, puces `-`) : le client l'échappe et le rend (voir `client/src/patchnotes.ts`, testé).

## Sync (ne pas casser le contrat) — voir docs/PERF_SYNC.md
- **Toute règle de jeu se modifie dans `server/src/engine.ts`, puis se recopie telle quelle** dans `server/cloudflare/src/engine.ts` (`cp` ; la parité est testée). Les adaptateurs (`server.ts`, `cloudflare/src/index.ts`) ne contiennent aucune règle. Le moteur est pur : pas de `Date.now()`, `Math.random()`, timer ni E/S (tout passe par `now`, `rng` et l'hôte).
- WS JSON. Client→serveur `hello{name,token?,v?}`,`input{dx,dz,seq}`,`attack{ability,target?}`,`ping`. Serveur→client `welcome`,`join`,`leave`,`state`,`damage`,`bossDefeated`,`pong` ; pour une session v2, `s` remplace `state`,`join`,`leave` et `damage`.
- **`welcome` est envoyé après `hello`** : une socket muette n'entre jamais dans le monde et est fermée au bout de 10 s. `token` = jeton secret du personnage (16 à 64 caractères base64url, tiré par le client, gardé en `localStorage`) : le serveur sauvegarde le profil sous son SHA-256. **Jamais de jeton dans les logs, le stockage ou les messages diffusés.** Sans jeton : jeu normal, sans sauvegarde. `v: 2` demande le protocole v2 (ci-dessous).
- **Une session par jeton** : la précédente est fermée avec le code `4001` (« Connecté ailleurs ») et le client ne se reconnecte pas seul. Autres codes : `1013` serveur plein, `1008` pas de `hello`, `1011` profil illisible.
- `damage` = `{t:'damage',events:[{attacker,target,amount,crit,ability,x,z}]}` : dégâts décidés **serveur** (`rollHit`, critiques inclus) ; `target` = `'boss'` ou id joueur. Le client ne fait qu'afficher.
- Serveur **autoritaire**, tick **20 Hz**, `SPEED=6`, île ronde de `WORLD_RADIUS=300`, obstacles (`pushOut`, `server/src/solids.ts` : bâti, arbres, rochers, PNJ), sanitisation (message ≤ 4096 caractères, 120 messages/s par connexion).
- `state` : `{t:'state',players,tick,serverTime,boss}` ; joueur `{id,name,x,z,rot,ackSeq,hp,maxHp,level,dead,respawnIn}`.
- **Mort/Réapparition** : serveur seul décide (`RESPAWN_MS = 5000`, `canRespawn`) ; un mort ne bouge pas, n'attaque pas, n'est plus ciblé ; il revient 5 s plus tard au centre du village, à PV max, moins les frais de réapparition en or (jamais d'XP ni d'objet perdu).
- **Deux protocoles, un moteur.** `hello.v = 2` → `welcome{v:2, players:[soi], online}` et session v2. Sans `v` → session v1, **comportement hérité inchangé** (`state` complet à 20 Hz, `join`/`leave`/`damage` globaux) : `tests/server-ws.mjs`, `scripts/bots/run.mjs` et les anciens clients en dépendent. Un client récent qui reçoit un `welcome` sans `v` (ancien serveur) reste sur son chemin v1 : ne pas supprimer le code marqué `// compat v1` de `client/src/main.ts` tant qu'un serveur v1 est déployé.
- **v2, descendant** : `s` = `{t:'s',ts,me?,pn?,p?,pg?,mn?,m?,mg?,d?,boss?}`, par client, 10 Hz au plus, rien si rien n'a changé (sauf `me`, envoyé tant qu'une direction est tenue). Zone d'intérêt (disque de 60 u à l'entrée, 68 u à la sortie, centré 28 u devant le joueur), delta par version d'entité, tuple court `[id,x,z]` quand seule la position change, 48 joueurs et 40 monstres suivis au plus (les plus proches), `hp <= 0` = mort. Dégâts `d` : ceux du client (attaquant ou cible) au tick même, ceux des voisins avec le snapshot suivant. État d'un monstre et capacité d'un dégât = indices dans `MOB_STATES_V2` / `DAMAGE_ABILITIES_V2` (**n'ajouter qu'à la fin** : les indices sont sur le fil) ; `mn` = `[id, type, level, maxHp, flags]` (aucun drapeau défini, réservé : 1 = élite). Format : `SnapshotV2` dans `protocol.ts`, détail dans docs/PERF_SYNC.md.
- **v2, montant** : `input` seulement quand l'intention quantifiée change (10 par seconde au plus, arrêt immédiat). Le serveur intègre le mouvement des humains **sur l'horloge** (jamais par message : en envoyer plus ne fait pas aller plus vite) et accuse `ackSeq` + `ackMs` ; le client rejoue son historique (`reconcileIntents`). `ping` **toutes les secondes**, même direction tenue : sur Cloudflare c'est ce qui recharge le budget CPU du Durable Object. Ne pas descendre sous 1 Hz.
- **Un message de plus par tick et par client coûte cher** : un envoi WebSocket prend au serveur ~30 à 45 µs quel que soit son poids (mesuré en boucle locale) ; à 300 clients, les envois font la moitié du temps occupé du serveur (`docs/PERF_SYNC.md`, « Profil »). Regrouper dans le snapshot plutôt qu'ajouter un message.
- **`applyMove` identique** client/serveur Node/CF (**test de parité**), `geography.ts`, `solids.ts`, `solids-data.ts`, `zones.ts`, `shortcuts.ts` et `protocol.ts` recopiés à l'identique dans `client/src`. Monstres et autres joueurs se contournent côté client seulement (`steer` dévie l'intention avant l'envoi) : aucune correction, aucun message de plus. Client prédit + réconcilie ; remote interpolée.
- **Convergence vers le serveur**, pas parité bit-exacte ; voir limites honnêtes dans docs/PERF_SYNC.md.

## Résoudre un problème
1. `npm run ci`. 2. `npm run typecheck`. 3. tests `tests/`. 4. `npm run smoke:browser` si Chrome est disponible (vérifie HUD/DOM et exceptions, pas l'esthétique) ; noter ce qui n'est pas vérifié.
5. CI GitHub. 6. PR vers `master`, ne pas merger sans CI verte.

## Déployer
- Frontend **GitHub Pages** `https://stxtxm.github.io/mmorpg/` (auto via workflow `pages.yml` sur master).
- Socket **Cloudflare** `wss://mmorpg-socket.sitizstorm.workers.dev` (workflow `deploy-cloudflare.yml`, secret `CLOUDFLARE_API_TOKEN`, ou `wrangler deploy` local).
- `VITE_WS_URL` au build frontend.

## Pipeline AI auto-dev — voir docs/AI_PIPELINE.md
- Les **bots habitants** vivent DANS le jeu (`server/{src,cloudflare/src}/bots.ts`, pilotés par `engine.ts`) : visibles par les joueurs, persistants côté Durable Object CF (et côté Node avec `DATA_DIR`), ils publient stats/anomalies sur `/bots/report`. **Quota gratuit oblige** : côté CF, sans humain l'alarme tourne **en continu à 0,5 Hz** (43 200 alarmes + `setAlarm` par jour, ~43 % des 100 000 requêtes/écritures DO/jour du plan gratuit — un pas de 2 s par alarme, décisions des bots toutes les 0,5 s simulées) : les bots jouent 24/7 et le rapport est toujours frais. `/bots/report` est une lecture **passive** : elle ne déclenche aucun tick. Ne jamais dépasser ~1 Hz en continu sans humain (2 Hz = 172 800/jour : dépassement garanti, cf. `server/cloudflare/src/lifecycle.ts` qui documente le budget).
- **Avec un humain côté CF, le tick 20 Hz tourne dans une boucle `setInterval` en mémoire** : aucune alarme ni `setAlarm` par tick (c'était 72 000 + 72 000 par heure). Une alarme « chien de garde » toutes les 30 s relance la boucle si le DO a été recréé et cadence les sauvegardes (monde et profils modifiés : au plus une écriture par minute chacun, plus une à la déconnexion). **Ne jamais remettre d'alarme ni d'écriture de stockage par tick ou par message.** Calcul complet : `docs/PERF_SYNC.md`.
- `bots.yml` (cron horaire) : collecte passive du rapport + session de playtest (serveur Node + bots habitants + bots clients WS, `npm run bots`, `scripts/bots/run.mjs`), avec en parallèle la simulation d'équilibrage (scénarios `solo` et `foule`, graine fixe, job sans jeton ni secret) → rapport TOUJOURS publié sur `bot-reports` → `ai-triage.yml` : le modèle propose, le code publie (`scripts/ai/triage-publish.mjs`). `bug`, `equilibrage`, `contenu` (mineur) et `extension` (zone, hameau, chaîne de quêtes, élite, système) → `ai:dev` posé automatiquement : dev, review et merge automatiques sous garde-fous. **Majeur** (innovation sourcée : protocole, sauvegardes, architecture) → `ai:amelioration`, développé seulement après un `ai:dev` posé par un humain. Une issue `bug` ouverte par le propriétaire ou un collaborateur est développée sans autre label. Le boss **mondial** (Titan) est désactivé par décision du propriétaire : jamais reproposé ; boss de zone et élites sont bienvenus.
- **Le pipeline doit proposer des issues tous les jours.** GitHub abandonne souvent les crons : dès 12 h sans triage de playtest réussi, la collecte relance une session de playtest (triage forcé), **même si le monde est en pause** (règle testée : `decideCollectTrigger`, `scripts/bots/triage-helper.mjs`). Optionnel mais recommandé : secret Worker `GITHUB_DISPATCH_TOKEN` pour que le cron Cloudflare, fiable, rappelle GitHub 4 fois par jour (`docs/DEPLOY.md`). Ne pas réintroduire de blocage sur `paused` ni de plafond du type « ≥ 2 `ai:amelioration` ouvertes » : ce sont eux qui ont éteint le pipeline.
- `ai-research.yml` (atelier quotidien, relancé par le watchdog) : `scripts/ai/directive.mjs` compte ce que le jeu contient et choisit le thème et la cible du jour ; un modèle en tire la fiche complète d'une `extension` (`scripts/ai/research.md`), un autre audite un module et ne garde que les bugs prouvés par un test qui échoue, rejoué par le programme (`scripts/ai/audit.md`). Sources : **`docs/UNIVERS.md`** (bible : ton, lieux, personnages, fils ouverts) et **`docs/CONTENU.md`** (recettes, invariants, barèmes) ; toute PR de contenu les tient à jour.
- Un rapport `paused` ne déclenche ni triage d'anomalie ni fausse alerte de gel.
- **Équilibrage** : la simulation (`npm run sim`, `server/src/sim.ts`) joue le vrai moteur et compare ses indicateurs à `scripts/bots/balance-targets.json`. Un indicateur hors fourchette = UNE constante bougée d'UN pas (colonnes `constant`, `step`) : c'est le triage qui en fait l'issue `equilibrage` (le modèle n'en propose jamais), et la revue rejoue le scénario sur la base et la tête de la PR (règle 7 : l'indicateur visé entre dans sa fourchette ou divise son écart par deux, aucun autre n'en sort). Ne jamais toucher la politique du bot de référence (`bots.ts`) pour corriger un indicateur, ni réactiver ou proposer le boss mondial.
- `ai-dev.yml` → PR `ai/issue-N` (en brouillon tant que l'agent n'a pas fini ; le run suivant reprend le travail, et le plan à cocher d'une extension) → `ai-review.yml` → les garde-fous déterministes de `scripts/ai/merge-guard.mjs` décident, pour toutes les classes (200 lignes de code au plus, 1 500 pour une PR faite seulement de modules de contenu et validée par la simulation) : merge du commit relu, renvoi à ai-dev (2 cycles au plus) ou revue humaine (`ai:revue-humaine`). Règles, seuils, labels et mode `dry_run` : `docs/AI_PIPELINE.md`.
- **Trois jobs par workflow AI** : le job `llm` (opencode) n'a ni jeton, ni `secrets.*`, ni identifiants git ; seul le job `publish`, du code de `master`, écrit sur GitHub, en traitant la sortie du modèle comme une donnée (jamais exécutée ni interpolée dans une commande). Testé par `tests/pipeline.test.ts`.
- Pas de clé API pour les modèles : OpenCode utilise les chaînes de modèles gratuits (Zen et Kilo) de `scripts/ai/run-opencode.sh`. **Aucun jeton personnel** dans les workflows AI : ils n'utilisent que `GITHUB_TOKEN` (borné à ce dépôt, à la durée du job et au bloc `permissions:`). Un jeton personnel placerait tout le compte de son propriétaire entre les mains d'agents LLM qui lisent du texte public ; les relais existent sans lui (le watchdog lance `ai-dev`, `ai-review` lance la CI et les déploiements).

## Limites connues
Voir README + docs/PERF_SYNC.md + docs/GAMEPLAY.md : pas de comptes (la sauvegarde d'un joueur tient au jeton gardé par son navigateur : ni récupération ni changement d'appareil), anti-triche, groupes/guilde, rooms multiples ; socket sans auth ; protocole v2 en JSON compact (zone d'intérêt et delta, pas de binaire) et chemin v1 toujours servi aux anciens clients (snapshot complet pour tous) ; en foule, seuls les 48 joueurs et 40 monstres les plus proches sont affichés ; côté CF, chaque message entrant compte dans le quota (v2 : ~3 par seconde et par joueur, `ping` compris ; le ratio 20:1 n'est pas confirmé sur le plan gratuit) : Cloudflare gratuit reste un « petit comité », les centaines de joueurs passent par le serveur Node ; perf rendu non mesurée navigateur.
