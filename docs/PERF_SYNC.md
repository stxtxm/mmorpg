# Performance & synchronisation

## Rendu (client, Babylon.js) — appliqué
- **Frustum culling actif** : pas de `scene.performancePriority` (le mode `Intermediate` pose `alwaysSelectAsActiveMesh` sur chaque mesh : plus aucun culling, les monstres rendus où qu'ils soient) ; seuls le ciel et les étoiles, qui entourent toujours la caméra, sont `alwaysSelectAsActiveMesh`. `scene.autoClear = false` (le ciel couvre l'écran), picking coupé sur déplacement, appui et relâchement du pointeur, `preserveDrawingBuffer:false`. Le boss désactivé ne coûte rien : son état n'est réappliqué que s'il change.
- `engine.setHardwareScalingLevel` **adaptatif** (1, ou 1.5 mobile/perf faible); `adaptToDeviceRatio`; `antialias` désactivé si perf faible.
- **Ombres** : une seule lumière (soleil ou lune), carte 512/1024/1536 selon le preset, ESM floutée (sans flou en mouvements réduits), `autoCalcShadowZBounds` (bornes de profondeur serrées sur les casters : sans elles, les murs au soleil sortaient noircis). **Casters : décor et joueur local seulement** (244 au centre du village, contre 3 015 quand chaque morceau de joueur, de PNJ, de monstre et du boss projetait). Joueurs distants, PNJ et monstres ont une **ombre de contact** (`addContactShadow`, `entities.ts`) : instances d'un seul plan à dégradé radial, un draw call pour toutes.
- **Matériaux gelés** (`material.freeze()`), **world matrix gelée** (statiques: sol/centre), `ground` reconstruit si `worldRadius`. Exceptions : un matériau dont une couleur change en jeu (ciel) et celui des ombres de contact (gelé, il ne s'affichait plus).
- **Scène minimale** (sol + héros + remotes + fog); pas de spam meshes.
- **Effets de combat** (`vfx.ts`) : réserve fixe créée une fois (10 plans pour les arcs, ondes et auras, 18 instances d'étincelles en un draw call) ; un coup recycle l'emplacement libre ou celui qui finit le plus tôt, sans créer de mesh, de matériau ni de texture. Matériaux partagés par archétype, fondu par `mesh.visibility`. Le serveur diffusant tous les dégâts du monde, les coups à plus de 45 unités du joueur sont ignorés.
- **Exposition et contraste** écrits une seule fois, à l'entrée dans le monde : les réécrire à chaque image du crépuscule et de l'aube faisait relire tous les meshes à tous les matériaux (4 266 ms de logique par image mesurés par l'audit).
- **Pas d'allocations inutiles** dans la boucle (réutilise objets; `dt` borné; cap `MAX_PENDING`).
- **Rendu en arrière-plan**: `visibilitychange` (ne rend pas en hidden implicitement), resize.
- **Code-splitting**: Vite + **Babylon v9** chunking (app séparée + nombreux chunks shaders/loaders), `cssCodeSplit`, PWA precache borné (3 Mio par fichier, au-delà le build échoue). *Piste*: KTX2/Basis, instancing, LOD, `engine.maxFPS`.
- **Imports profonds Babylon** (tree-shaking effectif) : `client/src` n'importe plus le barrel `@babylonjs/core` mais des modules profonds (`@babylonjs/core/Engines/engine`, `@babylonjs/core/Meshes/Builders/boxBuilder`…). Mesuré avec `npm run build` (Babylon 9.38.1) — chunk principal **7 396,82 ko → 1 800,68 ko** brut, **1 652,11 ko → 452,72 ko** gzip ; precache PWA **7 445,46 Kio → 2 600,92 Kio** (64 → 112 entrées : les shaders, auparavant fondus dans le chunk principal, sont des chunks chargés à la demande et précachés par le service worker). Convention, effet de bord requis et garde-fous : `docs/ARCHITECTURE.md` (« Imports Babylon.js »).
- **Mesure dans le navigateur** : elle est faite **automatiquement à la première session** (aucun réglage enregistré), 30 images après l'apparition des monstres et des joueurs distants, et refaite à la demande via le bouton « Mesurer les FPS et adapter la qualité » (menu → Infos). Partie plus tôt (2,5 s après l'entrée), elle tombait pendant les apparitions et la compilation des shaders et concluait « basse » sur toute machine, à chaque session. Elle échantillonne **3 s** de durées de frame, agrège FPS moyen + **p95** (`client/src/perf.ts`, pur et testé) puis applique le preset recommandé. Un échantillon couvrant moins de 1,5 s ne conclut pas : la qualité courante est gardée (elle ne monte jamais sans mesure).
- **Seuils (affinés)** : *haute* ≥ **55 fps** et p95 ≤ **22 ms** ; *moyenne* ≥ **40 fps** et p95 ≤ **40 ms** ; sinon *basse*. C'est calé sur les budgets de frame — 16,7 ms (60 Hz) et 33 ms (30 Hz) : à 52 fps on voyait déjà des saccades, et un p95 à 45 ms veut dire des frames à ~22 fps par moments.
- **Redimensionnement** : le coût suivant les pixels rendus, un changement de **±35 % de pixels** (fenêtre, plein écran, rotation, écran HiDPI différent) déclenche une nouvelle mesure — l'ancien preset n'est plus pertinent.
- **HiDPI** : la résolution de rendu suit `window.devicePixelRatio`, **plafonné par preset** (`dprCap` : 1× en basse, 1,35× en moyenne, 1,5× en haute). Avant ce correctif le canvas rendait à 1× CSS même sur un écran 3× (mesuré : buffer 390×844 pour `devicePixelRatio = 3`) : c'était flou, et les presets ignoraient le surcoût en pixels.
- **Preset initial** (`defaultQualityFrom`) : estimé avant toute mesure par les mégapixels que le preset rendrait (taille CSS × DPR plafonné² / scale²) et par les indices matériel (cœurs, pointeur grossier), puis confirmé par la mesure automatique de la première session. Choisir un preset dans le menu remet ombres et halos à ses valeurs, comme le font la mesure et l'adaptation.
- **Qualité adaptative en jeu** (`adaptiveDowngrade`, pur et testé ; activable dans le menu → Graphismes) : pendant la partie, le FPS **glissant** (fenêtre de 3 s, contrôle 1×/s) est comparé au palier courant et on **allège d'un cran** si l'appareil rate franchement — sous **48 fps** en haute, sous **30 fps** en moyenne, ou si le p95 dépasse le budget du palier de **+20 ms**. Garde-fous : fenêtre ≥ 2 s de données, **répit de 10 s** après tout changement de palier (le rebuild du monde faussement la baisse), et **aucune remontée automatique** (sinon oscillation) — remonter se fait via le bouton de mesure ou le menu. Le dernier relevé (`4 fps · p95 38 ms`) est visible dans menu → Infos.
- Le panneau Infos affiche aussi le **p95 des 3 dernières secondes** (durée réelle, non bornée par le pas de simulation).

### Règles de rendu (à respecter)
Chacune de ces erreurs a coûté cher (audit visuel) ; les garde-fous de `tests/render-rules.test.ts` en vérifient une partie sur le source.
- **Pas de post-traitement plein écran** (bloom, `GlowLayer`, SSAO, contours, profondeur de champ) : halos = plans ciblés (voir plus bas).
- **Jamais de `material.clone()` ni de mesh créé par événement** : réserve fixe (effets de combat) ou instances (ombres de contact). Le clone d'un matériau à `DynamicTexture` ressort avec une texture vide, et rien n'est libéré (garde-fou : pas de `.clone(` dans `vfx.ts`).
- **Aucune écriture par image ou par message** de `material.alpha` (au passage par 1), `light.setEnabled`, `imageProcessing.*`, `texture.hasAlpha` : chacune fait parcourir tous les meshes ou tous les matériaux. Utiliser `mesh.visibility` et l'intensité des lumières (garde-fou : exposition et contraste écrits hors boucle).
- **Pas de matériau gelé dont on anime une couleur** : la nouvelle valeur n'atteint jamais le GPU (le ciel est resté blanc ainsi).
- **Pas d'ombre portée par entité** (garde-fou : `addShadowCaster` seulement dans `world.ts` et une fois dans `main.ts`), **pas de `PointLight` en plus**, pas de système de particules massif.
- **Pas de `scene.performancePriority`** (`Intermediate` comme `Aggressive` coupent le culling ; garde-fou), et pas de filtrage d'ombre PCF ou Poisson sans essai sur un vrai GPU.
- Imports Babylon profonds uniquement (`docs/ARCHITECTURE.md`).
- **Toujours donner `metallic` à un `PBRMaterial` dont on règle `roughness`** : sans lui, Babylon prend 1 (métal) ; sans carte d'environnement, un métal ne renvoie presque rien et la pierre virait au noir.
- **Décor statique fusionné, répétitions en instances** : un objet de décor ne coûte jamais un draw call à lui seul (village fusionné par matériau, avant-postes et accessoires en un mesh peint, arbres/rochers/buissons/roseaux en instances teintées par `instancedBuffers.color`).

### Modèles et monde (lots C et D de l'audit visuel)
- **Modèles peints** (`paint.ts`) : couleurs par sommet sur deux matériaux partagés par scène (éclairé PBR, lumineux sans éclairage), fusion par os. Un personnage tient en une poignée de meshes, un monstre en 7 au plus, sans matériau propre. Un `StandardMaterial` sans éclairage ne rend que son émissive : émissive blanche = couleur du sommet (yeux, cristaux, flammes lisibles de nuit).
- **Biomes** (`biomes.ts`, pur) : relief et teinte par zone, fondus sur ~8 u, sentiers par distance à une polyligne, mares et ruisseau creusés sous le plan d'eau existant (aucun mesh d'eau en plus). Le terrain passe à 64/96/128 subdivisions (basse/moyenne/haute) pour dessiner ruisseau et terrasses ; pieds et décor suivent le maillage (`World.heightAt`), pas la fonction exacte.
- **Herbe et fleurs** : même nombre d'instances qu'avant, réparties dans une fenêtre de 10×10 cellules de 9 u autour du point visé par la caméra ; un pas de cellule ne replace qu'une rangée (`makeCellWindow`, testé).
- **Nuit** : flaques de lumière chaude au sol (un mesh additif fusionné, visibilité < 1, allumé avec les halos), sans `PointLight` de plus.
- **Mesures** (SwiftShader, 1280×800, caméra de jeu, ~120 monstres, meilleure de 2 passes ; avant = lot rendu seul, après = lots C et D, tous deux avec le contenu six zones de la refonte du gameplay) :

| Preset | Draw calls avant → après | Image médiane avant → après | CPU Chrome par image avant → après |
|---|---|---|---|
| haute | 382–744 → 114–339 | 748–1268 → 542–921 ms | 1768–2510 → 1903–2857 ms |
| moyenne | 374–747 → 114–339 | 504–1009 → 397–623 ms | 1138–1987 → 1305–2125 ms |
| basse | 305–667 → 79–306 | 254–472 → 160–254 ms | 423–787 → 513–895 ms |

  Côté JS, le rendu d'une image prend 2 à 5 fois moins de temps et la logique 3 à 4 fois moins (meshes de la scène : 6 488 → 3 165 en haute). Le CPU total de Chrome monte de 2 à 30 % selon la zone (il baisse au marais en basse) : c'est SwiftShader qui rastérise sur le CPU les sommets ajoutés (terrain plus fin, herbe concentrée dans le champ, deux fois plus d'arbres), un travail qui revient au GPU sur un vrai appareil — à vérifier sur un téléphone d'entrée de gamme.

### Mesures du lot rendu (Chrome headless + SwiftShader, 1280×800, qualité haute)
Mêmes réserves que plus bas : SwiftShader rasterise en CPU et la machine était partagée ; les comptes (draw calls, meshes, matériaux) valent sur tout matériel, pas les durées absolues.
- **Draw calls par image au centre du village** (ombres actives, 54 monstres apparus) : 4 529–4 729 avant (audit) → 2 667–2 901 avec le culling rétabli → **585–599** avec les ombres de contact. Meshes actifs : 3 311 → 645–653.
- **Logique par image pendant le crépuscule** : 4 266 ms avant (audit) → **5,9–6,5 ms** sur de vraies images au début du crépuscule (5,8 ms la nuit : la transition ne coûte plus rien) ; en rejouant la boucle du crépuscule jusqu'à minuit (1 236 pas), le pire pas prend 28 ms.
- **2 min de combat** près de bots (1 453 effets lancés) : 328 matériaux et 50 textures du début à la fin, contre +90 matériaux par seconde avant (12 327 matériaux et 3 997 textures orphelins en 7 min).
- **Effets visibles** : la texture des effets vivants a 3 921 (arc) à 9 352 (onde) texels non transparents, contre 0 avant.
- **Rotation de caméra** (8 orientations) : aucun mesh visible à l'écran écarté par le culling, aucune boîte englobante périmée sur 3 546 meshes.

### Mesures faites ici (headless Chrome + SwiftShader, 1280×800)
À prendre comme **coûts relatifs** : SwiftShader rasterise en CPU, donc la mesure est dominée par les pixels — sur un vrai GPU les valeurs absolues sont bien meilleures, les rapports restent indicatifs.

| Configuration (avant réglage) | FPS | Frame p50 |
|---|---|---|
| basse (scale 1,6, sans AA/bloom/ombres) | 5,3 | 186 ms |
| moyenne (scale 1,15, AA, bloom 0,6, shadow 1024, 520 herbes) | 1,5 | 603 ms |
| haute (scale 1, AA, bloom, shadow **2048**, 900 herbes, 88 subdiv.) | 1,0 | 1076 ms |
| moyenne sans bloom | 2,3 | 443 ms (**−27 %** de frame) |
| haute sans ombres | 1,6 | 671 ms (**−38 %**) |
| moyenne sans vignette | 1,7 | 570 ms (−5 %) |
| moyenne sans ombres | 1,6 | 639 ms (bruit de mesure) |

Après réglage (bloom en `bloomScale` par preset, shadow map haute 2048→1536, densités réduites) : **moyenne 2,2 fps (+47 %), haute 1,6 fps (+60 %)** à réglages visuels équivalents.

### Mesures multi-tailles / multi-densités (headless Chrome + SwiftShader)
Matrice complète (preset forcé, monde affiché, 3 s de frames par case). **Mégapixels = backbuffer réellement rendu**, `fps` = FPS moyen mesuré.

| Écran (CSS) | DPR | Basse (MP → fps) | Moyenne (MP → fps) | Haute (MP → fps) |
|---|---|---|---|---|
| téléphone 390×844 | 3 | 0,13 → 10 | 0,45 → 5 | 0,74 → 2 |
| tablette 768×1024 | 2 | 0,31 → 7 | 1,08 → 2 | 1,77 → < 1 |
| portable 1280×800 | 1 | 0,40 → 5 | 0,77 → 1 | 1,02 → < 1 |
| bureau 1920×1080 | 1 | 0,81 → 3 | 1,57 → 1 | 2,07 → < 1 |
| 4K 2560×1440 | 1 | 1,44 → 2 | 2,79 → < 1 | 3,69 → < 1 |

Ce que ça montre : le temps de frame suit surtout les **pixels rendus** (×2 de pixels ≈ ×2 de coût), le DPR comptant doublement sur HiDPI ; les densités de scène (herbe, ombres, effets) ajoutent un coût fixe visible entre basse et moyenne. Conséquence appliquée : plafonds de DPR par preset, preset initial estimé par mégapixels, et re-mesure quand la taille change.

### Plus aucun pass plein écran : halos ciblés (1280×800, DPR 1)
Deux effets plein écran ont été retirés : le **bloom** du `DefaultRenderingPipeline` (extraction de hautes lumières + plusieurs passes de flou sur toute l'image) et le **`GlowLayer`** (rendu des objets émissifs dans une texture plein écran, puis flou). À la place, chaque source lumineuse porte un simple **plan à dégradé radial** (`world.setHalos`) : 3 lanternes, 2 torches, **12 fenêtres** (halo + éclat ambré) et les **yeux du boss** (halo rougeoyant + éclat, qui montent pendant le télégraphe et flashent à l'impact). Le coût suit le **nombre de sources**, pas la surface de l'écran ; l'intensité suit le cycle jour/nuit et le preset (`halo` : 0,5 basse / 0,85 moyenne / 1,25 haute, réglage « Halos lumineux »).

| Config (2 mesures) | Ancien build (bloom + GlowLayer) | Build actuel (halos ciblés) |
|---|---|---|
| haute, 1,02 MP, effet **activé** | 1,59 / 1,61 fps (≈ 625 ms/frame) | **2,83 / 2,78 fps** (≈ 357 ms/frame) |
| haute, effet **coupé** | 2,12 / 2,06 fps | 2,66 / 2,81 fps |
| moyenne, 0,77 MP, effet **activé** | 2,29 / 2,29 fps | **3,57 / 3,46 fps** |
| moyenne, effet **coupé** | 2,69 / 2,70 fps | 3,58 / 3,79 fps |

Lecture :
- **bloom seul** (ancien build, on/off) : 2,09 → 1,60 fps en haute, soit ≈ 23 % de FPS et ~150 ms par frame à 1 MP.
- **GlowLayer seul** (ancien build effet coupé 2,09 vs nouveau build halos coupés 2,74) : ≈ +31 % de FPS une fois retiré.
- **les deux supprimés** : 1,60 → 2,80 fps, soit **×1,75** (+75 %) et 625 → 357 ms de frame (**−43 %**).
- **les halos ciblés eux-mêmes** : coût dans le bruit (2,83 vs 2,74 fps, < 3 %, sous la variabilité de mesure) — quelques plans transparents contre des passes plein écran.

Site public (`https://stxtxm.github.io/mmorpg/`, build halos déployé, pages fraîches, preset forcé) :

| Preset | Halos activés (2 sessions × 2 mesures) |
|---|---|
| moyenne, 0,77 MP | 2,71 / 2,67 fps · 2,53 / 2,56 fps |
| haute, 1,02 MP | 2,05 / 1,92 fps · 2,07 / 1,96 fps |

**Méthode et limites honnêtes** :
- Le bloom n'est **plus sur le site public** (retiré en PR #20) ; ses chiffres viennent du build du commit `e1a406d` (parent de la PR), servi localement, même machine, même harnais, même viewport.
- La mesure auto (alors 2,5 s après l'entrée) **rétrogradait la qualité** et, dans l'ancien build, **coupait aussi le réglage bloom** : les premières mesures « bloom » tournaient en réalité sans bloom. Le harnais force maintenant le preset via le menu, réactive le réglage s'il a été coupé, et **vérifie la valeur persistée** avant de mesurer. Les anciens chiffres (0,33/0,28 → 1,80/1,77 fps) étaient faussés par ce bug et sont retirés.
- Sur le site public, la comparaison halos on/off n'est **pas exploitable** : les cases « halos coupés » sortent parfois *plus lentes* (1,01–1,74 fps en haute) à cause du réseau/service worker sur des pages fraîches. Seules les valeurs « halos activés » sont publiées.
- Rendu **logiciel** (SwiftShader) : les FPS absolus ne prédisent aucun appareil ; les ratios servent à comparer les effets. Les halos ne remplacent pas un vrai éclairage (aucune lumière projetée sur les personnages).

**Limite honnête** : aucun GPU réel n'a été utilisé ici (SwiftShader rasterise en CPU, d'où des FPS absolus très bas). Ces chiffres servent à **comparer** tailles, densités et presets, pas à prédire le FPS d'un appareil. Pour un vrai appareil : menu → Infos → « Mesurer les FPS et adapter la qualité » (le panneau Performance affiche taille d'écran, DPR, cœurs et renderer GPU pour comparer les relevés).

- `prefers-reduced-motion` respecté.
- **Textures procédurales** générées au chargement (sol, enduit, tuiles, bois, pierre, étoiles) via `DynamicTexture` : aucun asset réseau, mémoire bornée (256² ou 512²), une seule fois par monde.
- **Vent** : instances d'herbe/feuillage animées en JS à **30 Hz** et plafonnées (520 pousses) — pas de shader custom, coût proportionnel au nombre de meshes, pas au nombre de pixels.
- **Cycle jour/nuit** : état calculé par `client/src/daynight.ts` (**pur, testé**) ; le rendu ne fait qu'appliquer direction/intensité des lumières, teinte du ciel, opacité des étoiles et multiplicateur des lanternes. Pas de recompilation de matériaux, pas de retessellation.

## Réseau — appliqué
- **Input throttlé** `SEND_HZ=30`, **dt réel** borné; **dx/dz normalisés**; `seq` monotone.
- **Snapshot unique/tick** JSON une fois; `perMessageDeflate:false`, `skipUTF8Validation`; pas de re-stringify par client. `ping/pong`.
- **Mobs** : diffusés dans `state` à **10 Hz seulement** (toutes les 2 ticks), positions arrondies à 2 décimales, mobs morts exclus (respawn compris) ; le client interpole. Les événements de dégât restent ponctuels.
- **Bots habitants** : simulés côté serveur, donc **aucun coût réseau** pour eux ; ils apparaissent dans le snapshot normal. Côté CF, sans humain, ils jouent par une alarme à **0,5 Hz** (voir « Tick Cloudflare et quota gratuit ») ; `/bots/report` reste une lecture passive.
- **Serveur autoritaire**; `applyMove` **pur partagé + testé**; tick `TICK_HZ=20`, `SPEED=6`, `WORLD_RADIUS=100`, bornes; sanitisation (NaN/Infinity/JSON/nom/chat).
- **Entrées réseau bornées** (moteur, donc Node et CF) : message > 4096 caractères ou JSON invalide ignoré et compté (`perf.wsInvalidMsgs`), **120 messages/s** par connexion (`perf.wsRateLimited`). Adaptateurs : `hello` exigé sous 10 s, plafond de connexions (`1013` « Serveur plein ») ; Node ajoute `maxPayload` 4096 et un battement de cœur `ws` de 30 s.
- `state` inclut `tick`, `serverTime`; joueur `ackSeq`. `welcome` (envoyé **après** `hello`) porte le catalogue statique et la progression perso ; `progress`/`toast`/`chat` sont ponctuels.
- **Repli solo explicite** + **reconnexion automatique** (`close`/timeout → backoff → `hello`), statut lisible dans le HUD.

## Tick Cloudflare et quota gratuit
Plan gratuit des Durable Objects : **100 000 requêtes/jour** (une alarme = 1 requête ; 20 messages WebSocket entrants = 1 requête ; les messages sortants sont gratuits), **100 000 lignes écrites/jour** (un `setAlarm` = 1 ligne, une clé `put` = 1 ligne) et **13 000 Go-s de durée/jour**.

Modèle actuel (`server/cloudflare/src/index.ts`, `lifecycle.ts`) :
- **avec un humain** : le moteur avance par une boucle `setInterval` 20 Hz **en mémoire** ; une alarme « chien de garde » toutes les 30 s relance la boucle si le DO a perdu sa mémoire et cadence les sauvegardes ;
- **sans humain** : alarme à 0,5 Hz (un pas de 2 s, découpé en sous-pas de 0,05 s par le moteur) ;
- **sauvegardes** : `world` au plus toutes les 60 s ; profil d'un joueur seulement s'il a progressé, au plus toutes les 60 s, et une fois à la déconnexion.

| Par heure, avec 1 humain connecté | Avant (alarme à chaque tick) | Après (boucle en mémoire) |
|---|---|---|
| Alarmes (requêtes) | 72 000 | **120** |
| `setAlarm` (lignes écrites) | 72 000 | **120** |
| Sauvegardes (lignes écrites) | 2 160 (3 clés toutes les 5 s) | 60 (`world`) + au plus 60 par joueur qui progresse + 1 par déconnexion |
| Quota quotidien épuisé en | ~80 min de jeu | le tick ne le consomme plus |

Sans humain, rien ne change : 43 200 alarmes + 43 200 `setAlarm` + ~1 440 sauvegardes par jour (~43 % de chaque quota).

Mesuré en local (`wrangler dev`, 95 s de jeu d'un humain qui marche, 1 833 états reçus) : 4 alarmes, 4 `setAlarm`, 1 `put` ; à la déconnexion : 1 `put` (profil) et 1 `setAlarm` (retour au régime des bots).

**Ce qui consomme encore** :
- les **messages entrants** : le client envoie ses entrées à 30 Hz en mouvement, soit jusqu'à 108 000 messages = **5 400 requêtes par heure et par joueur qui bouge**. Avec les 43 200 alarmes des bots, le plan gratuit tient environ 10 heures-joueur de déplacement par jour. « Entrées seulement sur changement » (étape suivante) divise ce poste ;
- la **durée** : la boucle en mémoire empêche l'hibernation tant qu'un humain est connecté (128 Mo × 86 400 s = 11 059 Go-s pour 24 h de présence, sous les 13 000 gratuits) ;
- en production, l'horloge d'un Worker n'avance pas pendant un calcul : `perf.tickAvgMs` du rapport y vaut ~0 (fiable en local et sur Node seulement).

**Coût CPU du moteur** (mesuré sur le moteur pur, i5-7500 à 3,4 GHz, Node 22) :

| Régime | CPU moyen | Maximum |
|---|---|---|
| Alarme « bots seuls », 3 bots, pas de 2 s | 0,21 ms | 0,28 ms |
| Alarme « bots seuls », 12 bots, pas de 2 s | 0,76 ms | 1,04 ms |
| Tick 20 Hz, 100 bots | 0,7 ms | — |
| Tick 20 Hz, 500 bots | 3,7 ms (7 % du budget de 50 ms) | — |

Le calcul n'est donc pas le frein pour des centaines de joueurs : c'est le **protocole**. À 500 joueurs, un `state` JSON pèse ~107 Ko, soit ~2 Mo/s **par client connecté**. D'où l'étape suivante : protocole compact et zone d'intérêt.

## Synchronisation — `client/src/net/sync.ts` (pur, testé)
- **Prédiction client (self)** : applique `applyMove` localement (sur envoi), **réconciliation** `reconcile()` : remet sur état **autoritaire serveur**, **jette les `seq <= ackSeq`**, **rejoue les inputs non accusés**. `pending` borné.
- **Interpolation distante (remote)** : `pushSnapshot`, `sampleSnapshot`, `interpRenderTime` (`INTERP_DELAY_MS=100`), interpolation linéaire + **angulaire courte**, clamp + **extrapolation bornée**. Remote lissé; self lissé vers cible prédite.
- `ackSeq` = **dernier `seq` reçu/servi** par le serveur pour ce joueur (accusé). 

## Limites honnêtes (non sur-ventes)
- **Convergence vers le serveur**, **pas parité bit-exacte** de prédiction : le serveur applique le **dernier `input` à chaque tick** (`dt=1/20`) ; le client prédit par envoi (`dt=sendDt`). La réconciliation **corrige** vers l'autoritaire, mais un micro-jitter est possible. `applyMove` est **identique** (testé) ; le câblage (cadence) n'est pas une garantie visuelle.
- **`ackSeq`=reçu/servi**, pas un replay par-`seq` strict appliqué côté serveur.
- **Perf rendu non mesurée dans un vrai navigateur** ici ; pas de profilage GPU. Bundle : chunk principal **~1,8 Mo** (~0,45 Mo gzip), precache **~2,5 Mio** (imports profonds Babylon, voir plus haut). *CI vérifie build+tests, pas FPS.*
- **Reconnexion simple** (handshake 10 s, backoff 1→8 s, `hello` rejoué) : la progression et la position reviennent par le jeton du personnage (sauvegarde serveur), mais les mobs et le combat en cours ne sont pas rejoués ; pas de rewind/lag-compensation, pas de delta-compression, pas de rooms/zones.
- **Perf graphique** : la qualité (basse/moyenne/haute) pilote densité/subdivisions/ombres ; FPS réels dépendants du GPU, non mesurés en CI (seul le build est vérifié). 
- **Scaling serveur** : 1 room monde, pas de sharding ; snapshot complet en JSON pour tous (pas de zone d'intérêt), voir les mesures ci-dessus.

### Réduction des à-coups à la connexion
- Les personnages distants et mobs sont créés progressivement (un personnage et deux mobs au maximum par frame), au lieu de construire tous leurs modèles pendant le traitement d'un seul message `welcome`/`state`.
- Les inputs WebSocket sont envoyés à 30 Hz pendant le déplacement et une dernière fois à l'arrêt ; les messages répétés à l'arrêt ne consomment plus de bande passante.
- Le relief utilisé pour placer/interpoler les entités est échantillonné sur une grille d'une unité et interpolé, avec mise en cache des hauteurs déterministes. Les snapshots distants en ordre normal sont ajoutés sans retrier tout le buffer.
- Ces optimisations ne remplacent pas un profilage sur GPU réel : les performances finales restent dépendantes de l'appareil et du navigateur.

## Pistes (roadmap)
Client prediction stricte par-`seq`, **lag compensation**, **delta/snapshot compression**, **binaire** (CBOR/protobuf), **culling**, interpolation adaptative, **reconnexion + état rejoué**, serveur **Cloudflare DO scalé/rooms**, auth, anti-triche. 
