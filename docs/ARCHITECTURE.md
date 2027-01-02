# Architecture

## Vue d'ensemble
```
[ Client Babylon.js + PWA ]  --WebSocket JSON (wss)-->  [ Socket autoritaire ]
   Vite + TS + PWA (gh Pages)                            Cloudflare Worker + Durable Objects (mmorpg-socket)
                                                         (alt: serveur Node + ws, non lancé sur NAS)
```
- **Client** rend 3D, gère entrées (clavier ZQSD AZERTY + flèches + tactile + remap), **prédit + réconcilie** (self), **interpole** (remote), repli **hors-ligne solo**.
- **Socket** autoritaire, **tick 20 Hz** avec joueurs (côté Cloudflare : 0,5 Hz pour les bots quand aucun humain n'est connecté), `ackSeq`, `serverTime`, sanitisation. **Un seul moteur de jeu** (`engine.ts`, pur) derrière deux adaptateurs minces : **Cloudflare DO** = prod ; **Node `ws`** = alternative/LAN/VM.
- **Deux protocoles négociés au `hello`**, servis côte à côte par le même moteur : **v2** (`hello.v = 2` : zone d'intérêt, delta, snapshots à 10 Hz, entrées envoyées au changement) et **v1** (snapshot complet à 20 Hz, pour les anciens clients et les scripts). Le client parle les deux : face à un ancien serveur il reste en v1.
- **Partagé par contrat** : `applyMove` identique client/Node/CF (**test parité**), protocole WS, `SPEED/TICK/WORLD`.

## Client (`client/`)
- `main.ts` : `Engine`/`Scene` Babylon v9, lumières, caméra qui suit le joueur, acteurs, prédiction et affichage des autres joueurs, HUD RPG (quêtes, PNJ, sac, chat), **perf**, lifecycle PWA.
- `input.ts` : `InputManager`, `event.key` AZERTY, `DEFAULT_KEYMAP` (déplacement, capacités, parler/journal/chat), joystick.
- **L'interface** est du DOM simple et du CSS en chaînes, sans framework ni fichier externe :
  - `hud-styles.ts` : la charte (bois sombre, laiton, parchemin, titres en police système à empattements), ses variables CSS, les pièces communes (`.ui-frame`, `.ui-btn`, `.ui-tabs`, `.ui-field`…) et les icônes SVG (`icon(nom)`). Tout écran neuf part de là ; un texte posé à même le monde se met sur `--plate`, seule à tenir 4,5:1 sur la neige.
  - `hud.ts` : cadre du joueur et de la cible, barre d'action, mini-carte, bandeaux de lieu, suivi de quêtes, chat, notifications ; et les fenêtres (journal, sac, dialogue, boutique, forge, collection, carte). `main.ts` lui passe des vues prêtes à afficher ; chaque valeur n'est écrite dans le DOM que si elle change.
  - `tips.ts` : les conseils des premiers pas ; le choix est une fonction pure (`tests/tips.test.ts`), appelée cinq fois par seconde jusqu'au niveau 3.
  - `worldmap.ts` : la carte du monde et la mini-carte. Le relief est peint une seule fois, par tranches de quelques millisecondes pendant les temps morts, depuis `biomes.ts` ; ensuite la mini-carte n'est qu'une image décalée dix fois par seconde. Ses fonctions pures (cadrage, étiquettes, lieu courant, prochain objectif d'une quête) sont testées dans `tests/map-layout.test.ts`.
  - `launch.ts` : écran de lancement, emplacements de personnages (`localStorage['mmorpg.slots']`, jeton compris) et aperçu 3D. `menu.ts` : menu Échap, réglages, touches et tableau d'honneur (`leaderboard.ts`).
  - Le voile de chargement est dans `client/index.html` : il s'affiche avant même que le script soit lu.
- `entities.ts` : rendu des monstres (interpolation, barre de vie, zone d'impact des élites tracée au sol) et des PNJ (personnages 3D + marqueurs `!`/`?`), ombres de contact instanciées (`addContactShadow`, aussi sous les joueurs).
- `vfx.ts` : effets de combat sur une réserve fixe de meshes (aucune création en jeu, règles dans `docs/PERF_SYNC.md`).
- `paint.ts` : modèles en couleurs par sommet sur deux matériaux partagés par scène (éclairé, lumineux) : `lathe` (volumes tournés, tubes, lames, avec une ambiance peinte dans les creux) et fusion d'un modèle entier en un seul mesh à os, dont se sert `mob-models.ts` (une silhouette par type de monstre, marques d'élite).
- `character.ts` (joueurs, bots) et `npc-models.ts` (un modèle par PNJ du catalogue) : corps cousu directement dans quelques meshes à 21 os, coudes et genoux compris, sur les mêmes matériaux.
- **Le monde affiché** :
  - `geography.ts` (pur, **copie du serveur**) : la carte elle-même. Côtes, régions, routes, rivière, lacs, camps, avant-postes, lieux remarquables, planchers. Tout le reste en découle, serveur compris.
  - `solids.ts` et `solids-data.ts` (purs, **copies du serveur**) : ce qui arrête un corps. Les données sont **générées depuis le décor affiché** (`tests/bake-solids.ts`) : chaque lieu est taillé pour de vrai, puis coupé à hauteur de jambe ; chaque pièce devient un rectangle ou un rond au sol. Les arbres y sont plantés une fois pour toutes, et `flora.ts` les dessine au même endroit quelle que soit la qualité. Un test échoue si le décor et les obstacles ne se correspondent plus.
  - `biomes.ts` (pur, testé) : relief, couleur et matière du sol en tout point, à partir de la géographie.
  - `terrain.ts` : sol et eau par dalles (matière peinte sur le GPU, éclaircie sous les arbres et les maisons), `heightAt` (là où se posent les pieds).
  - `flora.ts` : arbres, buissons, rochers, herbe et fleurs en instances ; vent et effacement devant le joueur calculés sur le GPU.
  - `decor.ts` : l'atelier de maçonnerie (`mason`) : murs, toits, charpentes, lanternes… taillés dans un seul mesh par lieu. `village.ts` (Clairière et hameaux) et `places.ts` (avant-postes, camps, lieux remarquables, ponts : la liste `SITES`) décrivent chaque lieu avec lui.
  - `sky.ts` : dégradé, nuages, soleil, lune et étoiles dans un seul shader, raccordé à la brume à l'horizon.
  - `world.ts` : le chantier. Il construit ce qui entoure le joueur avant la première image, puis le reste de proche en proche, quelques millisecondes par image ; il règle la distance de vue, les ombres portées, l'ambiance de chaque région et les lumières de nuit.
  - `shader-patch.ts` : ajoute quelques lignes de GLSL aux matériaux de Babylon (vent, matières du sol, effacement) sans réécrire leurs shaders.
- `camera.ts` : champ et plongée de la caméra selon le zoom (pur, testé).
- `net/sync.ts` : sync pur testé, v1 (`reconcile`, interpolation sur l'horloge du client) et v2 (intention quantifiée, `reconcileIntents`, interpolation sur l'horloge du serveur). `protocol.ts`, `combatlog.ts`, `settings.ts`, `daynight.ts`, `perf.ts`.
- PWA : `vite-plugin-pwa`, `client/public/icons` (`embleme.svg` est le dessin ; `npm run gen:icons` en rend les PNG versionnés ; Chrome
  garde l'icône d'une appli installée tant que son URL ne change pas : un nouveau dessin prend un nouveau nom de fichier).
- `chunk-reload.ts` : après un déploiement, les chunks de shaders de la version précédente n'existent plus sur Pages (leur nom change à chaque build) ; sur `vite:preloadError`, la page se recharge une fois (au plus une par minute) au lieu de rester sans matériaux.

### Imports Babylon.js (convention)
- **Imports profonds uniquement** : chaque symbole vient de son module (`@babylonjs/core/Engines/engine`, `@babylonjs/core/scene`, `@babylonjs/core/Maths/math.vector`, `@babylonjs/core/Materials/PBR/pbrMaterial`…), avec `import type` quand seul le type sert. **Jamais le barrel** `@babylonjs/core` ni l'index d'un dossier (`@babylonjs/core/Meshes`) : un seul suffit à embarquer tout le moteur (5,6 Mo de plus dans le chunk principal, mesures dans `docs/PERF_SYNC.md`).
- **Meshes** : fonctions `CreateBox`, `CreateSphere`… des modules `@babylonjs/core/Meshes/Builders/*Builder`, plutôt que `MeshBuilder` qui embarque tous les builders (+93 ko).
- **Effets de bord** : en imports profonds, une fonctionnalité portée par un autre module que celui de la classe n'existe que si ce module est importé pour son effet de bord. Trois sont nécessaires aujourd'hui : `@babylonjs/core/Meshes/instancedMesh` (`entities.ts`, `vfx.ts` ; sans lui `mesh.createInstance()` lève « InstancedMesh needs to be imported »), `@babylonjs/core/Meshes/thinInstanceMesh` (`flora.ts`) et `@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent` (`world.ts`). Babylon 9.38 enregistre lui-même le reste de ce que le jeu utilise (`DynamicTexture`, pipeline de post-traitement) et charge les shaders à la demande (chunks dynamiques, précachés par le service worker).
- **Avant d'utiliser une nouvelle fonctionnalité** (picking → `@babylonjs/core/Culling/ray`, `scene.beginAnimation` → `@babylonjs/core/Animations/animatable`, particules, `GlowLayer`, audio, physique…) : ajouter l'import à effet de bord et **vérifier dans le navigateur**. Un effet de bord manquant est le plus souvent **silencieux** (la méthode ne fait rien) ; `SetMissingSideEffectWarningsEnabled(true)` (`@babylonjs/core/Misc/devTools`) le signale en console.
- **Garde-fous** : `tests/bundle-imports.test.ts` échoue sur tout import du barrel ; le build échoue si un fichier dépasse la limite de precache (3 Mio, `client/vite.config.ts`).

## Moteur de jeu partagé (`engine.ts`)
- `server/src/engine.ts` et sa copie **identique** `server/cloudflare/src/engine.ts` (parité testée) portent **toutes** les règles : joueurs, bots habitants, mobs, combat, quêtes, boutique, chat, exploration, audit, rapport.
- Module **pur** : ni `Date.now()`, ni `Math.random()`, ni timer, ni entrée/sortie. L'horloge (`now` en ms), le hasard (`rng`) et le transport (`host.send/close/log`) viennent de l'adaptateur ; il se teste donc sans socket (`tests/engine.test.ts`).
- API : `GameEngine.parseHello(raw)`, `newId()`, `join(hello, profil, now, id?)`, `leave(id, now)`, `message(id, raw, now)`, `step(now, dt?)`, `recordTick(ms)`, `report(now)`, `save(now)`, `takeDirtyProfiles(now)`.
- L'émission est centralisée (`send`/`broadcast`/`toast`/`damage`/`progress`/`publish`) et sert chaque session dans son protocole. v1 : un `state` sérialisé une fois par tick pour toutes les sessions v1. v2 : un snapshot `s` par client, un tick sur deux — grille spatiale (cellules de 32 u) reconstruite à chaque snapshot, zone d'intérêt, numéro de version par entité, tuples sérialisés une seule fois par entité puis assemblés par client.
- **Mouvement** : celui des humains est intégré sur l'horloge (`now`), à la réception d'un `input` et à chaque tick : la vitesse ne dépend ni du nombre de messages ni de la gigue du tick. Les bots gardent le pas fixe ; à 20 Hz chacun décide tous les 4 ticks, les bots étant étalés sur les ticks.
- **Persistance des joueurs par jeton** : le client tire un jeton aléatoire par emplacement de personnage (128 bits, `localStorage`) et l'envoie dans `hello{name,token}`. L'adaptateur n'en garde que le **SHA-256**, qui sert de clé de sauvegarde : le jeton n'est ni stocké, ni journalisé, ni rediffusé. Le profil est versionné (`PlayerProfile` v1 : niveau, XP, PV, or, objets, quêtes, exploration, position) ; version inconnue ou contenu corrompu = joueur neuf, sans plantage. **Une seule session par jeton** : l'ancienne est fermée avec le code `4001` et le client ne se reconnecte pas tout seul. Sans jeton (ancien client) : jeu normal, sans sauvegarde.

## Serveur Node (`server/`) — alternative
- `index.ts` : point d'entrée (variables d'environnement, arrêt propre). `server.ts` : adaptateur — HTTP (`/bots/report`, `/health`), `ws`, tick `setInterval` 20 Hz, journaux.
- Sauvegardes sur fichiers **seulement si `DATA_DIR` est défini** : un JSON par profil (`players/<sha256>.json`), `world.json` pour les bots, écriture atomique (fichier temporaire puis renommage). Profils modifiés au plus toutes les 60 s, à la déconnexion et à l'arrêt (`SIGTERM`/`SIGINT`).
- Garde-fous réseau (serveur exposable sur Internet) : trame ≤ 4096 octets, `hello` exigé sous 10 s, battement de cœur `ws` toutes les 30 s, plafond `MAX_PLAYERS` (fermeture `1013` « Serveur plein »), anti-spam 120 messages/s par connexion (moteur).
- Modules purs : `engine.ts`, `movement.ts`, `combat.ts`, `gameplay.ts` (objets/PNJ/quêtes/boutique/potions), `mobs.ts` (spawn + IA + butin), `geography.ts` (la carte : côtes, régions, routes, camps, lieux), `solids.ts` et `solids-data.ts` (obstacles), `zones.ts`, `shortcuts.ts` (raccourcis de terrain), `bots.ts` (IA des bots + audit du monde), `protocol.ts`, `ratelimit.ts`.
- Pas lancé sur NAS.

## Cloudflare (`server/cloudflare/`) — prod socket
- Worker `fetch` → DO `GameRoom` (`index.ts`, adaptateur) : `acceptWebSocket` (hibernation), `webSocketMessage/Close/Error`, `wrangler.toml`. Le moteur vit **en mémoire** ; l'attachement d'une socket ne porte que `{id, clé de profil, nom}` et n'est ni lu ni réécrit par message ou par tick.
- **Tick** : avec un humain, boucle `setInterval` 20 Hz **en mémoire** (aucune alarme ni écriture par tick) et alarme « chien de garde » toutes les 30 s, qui relance la boucle si le DO a été recréé et cadence les sauvegardes. Sans humain, alarme à **0,5 Hz en continu** pour les bots (43 200 alarmes/jour, ~43 % du quota gratuit). Budget : `lifecycle.ts` et `docs/PERF_SYNC.md`. **Ne jamais remettre une alarme par tick** ni dépasser ~1 Hz en continu sans humain : le plan gratuit plafonne à 100 000 requêtes DO et 100 000 écritures par jour.
- **Ré-hydratation** : si le DO est recréé alors que des sockets hibernables sont encore connectées, chaque joueur est ré-inscrit sous le **même id** depuis son profil sauvegardé et reçoit un nouveau `welcome`.
- **Stockage** : `world` (bots, compteurs, anomalies ; au plus toutes les 60 s) et `player:<sha256>` (profil modifié : au plus toutes les 60 s par joueur, et à la déconnexion). Les mobs ne sont pas persistés : harde fraîche au réveil.
- Mêmes garde-fous que Node : plafond de connexions (`1013`), `hello` sous 10 s (balayage dans la boucle et l'alarme, sans timer par socket), message ≤ 4096 caractères, anti-spam.
- `/bots/report` est une lecture passive : elle ne déclenche aucun tick.
- Modules purs identiques à `server/src/` : `engine.ts`, `movement.ts`, `combat.ts`, `gameplay.ts`, `mobs.ts`, `geography.ts`, `solids.ts`, `solids-data.ts`, `zones.ts`, `shortcuts.ts`, `bots.ts`, `protocol.ts`, `ratelimit.ts` (parité testée).

## Sync & autorité
- Le client n'envoie que des intentions (`input`, `attack`, `quest`, `use`, `shop`, `chat`).
- Dégâts, PV, XP, or, objets, progression de quête, mort/réapparition, aggro des mobs et butin sont **décidés serveur**.
- v1 : mobs diffusés à **10 Hz** (toutes les 2 ticks) et arrondis pour limiter la bande passante ; le client interpole.
- v2 : le client ne connaît que sa zone d'intérêt (joueurs et monstres proches, 48 + 40 au plus) ; il prédit son propre mouvement avec la dernière intention envoyée et affiche les autres 120 à 400 ms en arrière selon la régularité du réseau, sur l'horloge du serveur (`docs/PERF_SYNC.md`).

## Build/Deploy
`docs/DEPLOY.md`. CI `docs/TESTING.md`. Perf `docs/PERF_SYNC.md`. Gameplay `docs/GAMEPLAY.md`.

## Décisions (honnêtes)
- **Babylon.js** vs Three.js/PlayCanvas/Godot : moteur 3D complet+perf+TS+web.
- **Cloudflare DO** pour socket (wss, edge) + Node `ws` alternative.
- **Pas de shared package cross-package** : les modules purs sont dupliqués + **tests de parité** (robustesse, notamment redeploy CF sans `node_modules` NAS).
- **Sync converge vers serveur**, pas parité bit-exacte (`docs/PERF_SYNC.md`).
- **Protocole v2 en JSON compact, pas en binaire** : tableaux positionnels, zone d'intérêt et delta suffisent aux cibles de débit, et le poste dominant qui reste côté serveur est le nombre d'envois, pas leur taille. À reconsidérer si la bande passante redevient le frein.
- **Un moteur, deux adaptateurs** : la logique de jeu n'existe qu'une fois (`engine.ts`) ; Node et Cloudflare n'apportent que le transport, l'horloge et le stockage.
- **Bots dans le serveur** plutôt qu'un runner externe unique : ils persistent (DO, ou `DATA_DIR` côté Node) et sont visibles en jeu. Côté CF, ils jouent en continu à 0,5 Hz sans humain et à 20 Hz avec ; le runner GitHub fait la collecte passive et les sessions de playtest.
