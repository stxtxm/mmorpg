# Performance & synchronisation

## Rendu (client, Babylon.js) — appliqué
- **Frustum culling actif** : pas de `scene.performancePriority` (le mode `Intermediate` pose `alwaysSelectAsActiveMesh` sur chaque mesh : plus aucun culling, les monstres rendus où qu'ils soient) ; seul le ciel, qui entoure toujours la caméra, est `alwaysSelectAsActiveMesh`. `scene.autoClear = false` (le ciel couvre l'écran), picking coupé sur déplacement, appui et relâchement du pointeur, `preserveDrawingBuffer:false`. Le boss désactivé ne coûte rien : son état n'est réappliqué que s'il change.
- `engine.setHardwareScalingLevel` **adaptatif** (1, ou 1.5 mobile/perf faible); `adaptToDeviceRatio`; `antialias` désactivé si perf faible.
- **Ombres** : une seule lumière (soleil ou lune), carte 512/1024/1536 selon le preset, filtrage PCF, redessinée **une image sur deux** dans un carré de 70 u centré un peu devant le joueur, à bornes fixes (Babylon les recalculerait à chaque image depuis tous les décors). La carte d'ombres dessine tout ce qui y est inscrit, visible ou non : seuls le joueur local, la végétation proche et les lieux à moins de 60 u y figurent. Joueurs distants, PNJ et monstres ont une **ombre de contact** (`addContactShadow`, `entities.ts`) : instances d'un seul plan à dégradé radial, un draw call pour toutes.
- **Matériaux gelés** (`material.freeze()`) et **matrices gelées** pour tout ce qui ne bouge pas. Un matériau gelé dessine quand même ses réglages propres (`bind` de `shader-patch.ts`) à chaque image : le vent et l'effacement du décor en vivent. Exception : celui des ombres de contact (gelé, il ne s'affichait plus).
- **Monde construit par morceaux** (`world.ts`) : le client attend de savoir où est le joueur (`welcome`, 3 s au plus), construit ce qui est à moins de 90 u, lève le voile quand tous les shaders sont prêts, puis continue de proche en proche : 3 ms par image, ou 15 % de sa durée si la machine est lente. Une réapparition ou un voyage éclair avant la fin du chantier bâtit d'un coup les environs de l'arrivée. La mesure automatique des performances attend la fin du chantier ; la qualité adaptative retire son coût.
- **En marchant**, le monde (végétation, herbe, ombres, chantier fini) coûte 0,06 ms de calcul par image en moyenne et 1 ms au 99e centile (40 s de marche à 60 images par seconde, qualité haute, i5-7500, hors GPU).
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
- **Qualité adaptative en jeu** (`adaptiveDowngrade`, pur et testé ; activable dans le menu → Affichage) : pendant la partie, le FPS **glissant** (fenêtre de 3 s, contrôle 1×/s) est comparé au palier courant et on **allège d'un cran** si l'appareil rate franchement — sous **48 fps** en haute, sous **30 fps** en moyenne, ou si le p95 dépasse le budget du palier de **+20 ms**. Garde-fous : fenêtre ≥ 2 s de données, **répit de 10 s** après tout changement de palier (le rebuild du monde faussement la baisse), et **aucune remontée automatique** (sinon oscillation) — remonter se fait via le bouton de mesure ou le menu. Le dernier relevé (`4 fps · p95 38 ms`) est visible dans menu → Infos.
- Le panneau Infos affiche aussi le **p95 des 3 dernières secondes** (durée réelle, non bornée par le pas de simulation).

### Règles de rendu (à respecter)
Chacune de ces erreurs a coûté cher (audit visuel) ; les garde-fous de `tests/render-rules.test.ts` en vérifient une partie sur le source.
- **Pas de post-traitement plein écran** (bloom, `GlowLayer`, SSAO, contours, profondeur de champ) : halos = plans ciblés (voir plus bas).
- **Jamais de `material.clone()` ni de mesh créé par événement** : réserve fixe (effets de combat) ou instances (ombres de contact). Le clone d'un matériau à `DynamicTexture` ressort avec une texture vide, et rien n'est libéré (garde-fou : pas de `.clone(` dans `vfx.ts`).
- **Aucune écriture par image ou par message** de `material.alpha` (au passage par 1), `light.setEnabled`, `imageProcessing.*`, `texture.hasAlpha` : chacune fait parcourir tous les meshes ou tous les matériaux. Utiliser `mesh.visibility` et l'intensité des lumières (garde-fou : exposition et contraste écrits hors boucle).
- **Pas de matériau gelé dont on anime une couleur** : la nouvelle valeur n'atteint jamais le GPU (le ciel est resté blanc ainsi).
- **Pas d'ombre portée par entité** (garde-fou : `addShadowCaster` seulement dans `world.ts`), **pas de `PointLight` en plus**, pas de système de particules massif.
- **Pas de `scene.performancePriority`** (`Intermediate` comme `Aggressive` coupent le culling ; garde-fou).
- Imports Babylon profonds uniquement (`docs/ARCHITECTURE.md`).
- **Toujours donner `metallic` à un `PBRMaterial` dont on règle `roughness`** : sans lui, Babylon prend 1 (métal) ; sans carte d'environnement, un métal ne renvoie presque rien et la pierre virait au noir.
- **Décor statique fusionné, répétitions en instances** : un objet de décor ne coûte jamais un draw call à lui seul (un lieu entier = un mesh taillé par `mason`, arbres, rochers et herbes en instances fines).
- **Couleur écrite dans un shader** : à `CUSTOM_FRAGMENT_BEFORE_FOG` elle est encore en gamma (Babylon la convertit ensuite), à `CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR` elle doit déjà être linéaire. S'y tromper donne une couture nette entre le ciel et la mer.

### Le monde (île de 300 u de rayon)
- **Terrain** (`terrain.ts`) : dalles de 60 u, maille de 1,5 / 2 / 3 u (haute / moyenne / basse), hauteurs calculées une fois. Les matières (herbe, terre, roche, sable, neige) sont mélangées par le shader à partir de deux petites textures ; l'ombre douce sous les arbres et les murs et les flaques de lumière de nuit tiennent dans une texture de plus : aucun mesh d'appoint.
- **Eau** : mailles au ras du fond seulement là où il y en a (rivière, lacs, marais, mer) ; vagues, transparence et écume d'après la profondeur dans le shader.
- **Végétation** (`flora.ts`) : chaque espèce est une seule géométrie dessinée en instances fines (`thinInstance`), un matériau et une texture pour toutes. Les arbres sont rangés par cases : seules celles du champ de la caméra partent au GPU. L'herbe et les fleurs remplissent une fenêtre qui suit le joueur ; un pas ne replace qu'une rangée. Vent, poussée au bord de la fenêtre et effacement des arbres placés entre la caméra et le joueur sont calculés par sommet ou par pixel, sans rien allouer.
- **Lieux** (`village.ts`, `places.ts`) : un lieu entier (maisons, palissades, objets) est **un mesh, un matériau** : 28 000 triangles pour le village, un draw call. Ses lanternes sont un second mesh, allumé la nuit.
- **Ciel** (`sky.ts`) : une sphère, un shader (dégradé, nuages, soleil, lune, étoiles). Sa couleur à l'horizon est exactement celle de la brume : le plan lointain (`view` du preset) ne se voit pas.
- **Modèles** (`paint.ts`) : couleurs par sommet, un mesh à os par personnage ou par monstre, sur deux matériaux partagés (éclairé, lumineux) ; les monstres d'un même type partagent leur géométrie. Un `StandardMaterial` sans éclairage ne rend que son émissive : émissive blanche = couleur du sommet (yeux, cristaux, flammes lisibles de nuit).
- **Monstres et PNJ éloignés** : au-delà d'environ 120 u, un PNJ n'est ni dessiné ni animé ; les monstres ne sont connus que dans la zone d'intérêt.

**Avant / après l'agrandissement** (qualité haute, 1280×720, 12 bots, moyenne par image complète, passe d'ombres comprise ; Chrome sans écran, SwiftShader) :

| Lieu | Appels de dessin | Triangles |
|---|---|---|
| village | 192 → **61** | 221 k → 171 k |
| lisière | 322 → **65** | 293 k → 151 k |
| bois | 169 → **53** | 193 k → 99 k |
| landes | 156 → **84** | 190 k → 224 k |
| falaises | 166 → **74** | 225 k → 166 k |
| marais | 170 → **77** | 214 k → 181 k |
| crêtes | 155 → **40** | 189 k → 55 k |
| ruines | (nouveau) **64** | 119 k |

Le calcul par image (JS) reste du même ordre qu'avant. Aucun GPU réel n'a été utilisé : ces chiffres comparent deux versions, ils ne prédisent pas les images par seconde d'un appareil.

Les trois sections suivantes ont été mesurées sur l'**ancien** décor (île de 100 u) : elles justifient les réglages, leurs valeurs absolues ne valent plus.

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
- **Textures procédurales** peintes au chargement (sols, matières du décor, feuillages, eau) dans des tableaux d'octets : aucun asset réseau, mémoire bornée (cases de 128² ou 256²), une seule fois par scène.
- **Vent** : dans le shader des plantes et des bannières ; aucun calcul par image côté JS. Coupé avec « Animations réduites ».
- **Cycle jour/nuit** : 14 minutes, 72 % de jour, réglé sur l'horloge du serveur (tous les joueurs voient la même heure). État calculé par `client/src/daynight.ts` (**pur, testé**), appliqué dix fois par seconde : lumières, ciel, brume, halos. La brume prend la teinte et la densité de la région. Pas de recompilation de matériaux, pas de retessellation.

## Réseau — appliqué
- **Deux protocoles servis côte à côte** par le même moteur, choisis à la connexion : `hello.v = 2` → `welcome.v = 2`, session **v2** (section suivante) ; `hello` sans `v` (anciens clients, `tests/server-ws.mjs`, bots de playtest) → session **v1**, inchangée. Un client récent qui reçoit un `welcome` sans `v` (ancien serveur) reste sur son chemin v1.
- **v1 (hérité)** : `input` renvoyé à `SEND_HZ=30` tant que le joueur bouge ; `state` complet pour tous à 20 Hz, sérialisé une fois par tick ; mobs dans `state` à 10 Hz (toutes les 2 ticks), positions arrondies à 2 décimales, mobs morts exclus ; `join`/`leave`/`damage` diffusés à tous.
- **v2** : `input` seulement quand l'intention change ; un snapshot `s` par client, 10 Hz au plus, limité à sa zone d'intérêt et à ce qui a changé.
- `perMessageDeflate:false`, `skipUTF8Validation`. `ping`/`pong` **toutes les secondes** (pourquoi : « Tick Cloudflare et quota gratuit »).
- **Bots habitants** : simulés côté serveur, donc **aucun coût réseau** pour eux ; ils apparaissent dans le snapshot normal. Côté CF, sans humain, ils jouent par une alarme à **0,5 Hz** (voir « Tick Cloudflare et quota gratuit ») ; `/bots/report` reste une lecture passive.
- **Serveur autoritaire**; `applyMove` **pur partagé + testé**; tick `TICK_HZ=20`, `SPEED=6`, île ronde de `WORLD_RADIUS=300`, obstacles (`pushOut`, `solids.ts` : murs, meubles, clôtures, troncs, rochers et PNJ, tirés du décor affiché ; une foulée de 0,1 u au plus, pour ne rien sauter et pour que le serveur, à 20 pas par seconde, glisse dans les coins comme l'écran à 60 images) ; sanitisation (NaN/Infinity/JSON/nom/chat). Le mouvement des humains est **intégré sur l'horloge** : à la réception d'un `input`, l'ancienne direction est d'abord appliquée jusqu'à maintenant, puis la nouvelle adoptée ; à chaque tick, même intégration jusqu'à maintenant (pas de 50 ms au plus, rattrapage plafonné à 250 ms). La vitesse ne dépend donc ni du nombre de messages envoyés (100 `input` par seconde ne font pas aller plus vite : testé) ni de la gigue du tick.
- **Entrées réseau bornées** (moteur, donc Node et CF) : message > 4096 caractères ou JSON invalide ignoré et compté (`perf.wsInvalidMsgs`), **120 messages/s** par connexion (`perf.wsRateLimited`). Adaptateurs : `hello` exigé sous 10 s, plafond de connexions (`1013` « Serveur plein ») ; Node ajoute `maxPayload` 4096 et un battement de cœur `ws` de 30 s.
- **Sauvegardes (Node)** : la salve périodique de 300 profils modifiés bloquait la boucle de 28 à 94 ms (mesuré) ; les profils sont maintenant écrits 2 par tick (`profileQueue` dans `server.ts`, 300 profils en 7,5 s), la sauvegarde finale (déconnexion, arrêt) restant immédiate. Le rapport `/bots/report` (et `/health`) est sérialisé au plus une fois par seconde.
- `state` inclut `tick`, `serverTime`; joueur `ackSeq`. `welcome` (envoyé **après** `hello`) porte le catalogue statique et la progression perso ; `progress`/`toast`/`chat` sont ponctuels. Les répliques des bots dans le chat sont plafonnées à une ligne toutes les 20 s pour tout le monde : 200 bots ne noient pas le chat.
- **Repli solo explicite** + **reconnexion automatique** (`close`/timeout → backoff → `hello`), statut lisible dans le HUD.

## Protocole v2 : zone d'intérêt, delta, entrées au changement
Objectif : des centaines de joueurs et de bots sur un serveur Node gratuit d'un cœur. En v1, chaque client reçoit tout le monde 20 fois par seconde (58,9 Ko par `state` à 300 joueurs) et renvoie son entrée 30 fois par seconde.

### Ce que le serveur envoie
Un seul type de message, `s`, par client, au plus 10 fois par seconde (un tick sur deux). Tous les champs sont optionnels sauf `ts`, et rien ne part s'il n'y a rien à dire :
```
{ t:'s', ts,                                     // horloge du serveur (ms)
  me?: [x, z, ackSeq, ackMs, hp, maxHp, level, xp, xpToNext, iframesMs, respawnMs],
  pn?: [[id, name, level, maxHp, bot(0|1)], …],  // joueur entré dans la zone d'intérêt, ou champ lent modifié
  p?:  [[id, x, z, rot, hp] | [id, x, z], …],    // joueurs proches qui ont changé depuis le dernier envoi À CE client
  pg?: [id, …],                                  // sortis de la zone, ou déconnectés
  mn?: [[id, type, level, maxHp, flags], …],    // flags : champ de bits, 0 (réservé : 1 = élite)
  m?:  [[id, x, z, hp, state] | [id, x, z], …],  // state : indice dans MOB_STATES_V2 (idle, chase, return)
  mg?: [id, …],                                  // sortis de la zone, ou morts (après un dernier `m` à 0 PV)
  d?:  [[attacker, target, amount, crit(0|1), ability, x, z], …],   // ability : indice dans DAMAGE_ABILITIES_V2
  boss? }                                        // seulement si le boss est activé
```
- Positions arrondies à 0,01 u, rotation à 0,01 rad, PV entiers ; `hp <= 0` signifie mort (un vivant montre toujours au moins 1 PV).
- **Delta** : chaque entité porte un numéro de version, incrémenté quand son tuple arrondi change ; le serveur retient, par client, la dernière version envoyée. Une entité inchangée n'est jamais renvoyée, et WebSocket étant fiable et ordonné il n'y a aucun rafraîchissement périodique. Quand seule la position a changé (joueur qui marche tout droit, monstre qui erre), le tuple est **court** : `[id, x, z]`, ~20 octets au lieu de ~30. Les tuples sont sérialisés une fois par entité, puis assemblés par client.
- **`me`** n'est envoyé que si un champ autre que `ackMs` a changé, ou tant qu'une direction est tenue : arrêté net par un mur que son écran n'aurait pas vu, le joueur l'apprend en un dixième de seconde. Un joueur immobile dans une zone calme ne reçoit donc que le `pong` : une trentaine d'octets par seconde.
- **Zone d'intérêt** : disque centré **28 u devant le joueur** (vers −Z, là où regarde la caméra fixe), entrée à **60 u**, sortie à **68 u** (hystérésis : pas de clignotement au bord). Grille spatiale de 32 u de côté (7 × 7 cellules), reconstruite à chaque snapshot.
- **Plafond de foule** : 48 joueurs et 40 monstres suivis par client, les plus proches du joueur d'abord (pas du centre du disque : ses voisins passent avant l'horizon). Plafond atteint, le choix est revu toutes les 0,5 s (clients étalés sur les ticks) et une entité suivie ne cède sa place qu'à une entité nettement plus proche (80 % de sa distance), pour éviter le va-et-vient.
- **Dégâts** (`d`) : ceux dont le client est l'attaquant ou la cible partent dès la fin du tick (20 Hz) ; ceux des voisins (même disque) sont joints au snapshot suivant, 24 au plus par envoi. Raison : un envoi coûte au serveur un temps fixe quel que soit son poids (voir « Profil »), donc un message de plus par tick et par client double la facture en foule.
- **`welcome` v2** : `players` ne contient que soi, `online` donne le nombre de joueurs connectés ; ni `join` ni `leave`, les voisins arrivent par `pn`. `progress`, `toast`, `chat` et `pong` sont inchangés.
- **Carte du monde** : elle ne montre plus que les monstres de la zone d'intérêt (les seuls que le client connaisse) ; la liste des types de monstres par zone, qui vient du catalogue, reste complète.

**Ce que voit la caméra** (`client/src/camera.ts` : champ vertical de 0,9 rad, plongée de 13° au plus près à 30° au plus loin) : l'horizon est dans l'image, c'est donc la zone d'intérêt qui borne ce qu'on voit vivre. À la distance par défaut (20), elle couvre toute la largeur de l'écran jusqu'à cette distance devant le joueur, et son axe jusqu'à 88 u :

| Écran | Toute la largeur couverte jusqu'à | Avant (16 / 45 / 52 u) |
|---|---|---|
| 16:9 | 49 u devant | 32 u |
| 21:9 | 36 u devant | 22 u |
| Téléphone en portrait | 83 u devant | 57 u |

Au bord, un monstre d'un mètre fait une dizaine de pixels de haut en 1080p ; il y grandit en un quart de seconde (`growIn`) au lieu de surgir. Coût de l'élargissement, moteur seul : 0,26 → 0,32 ms de CPU par pas à un joueur, inchangé à 300 joueurs (le plafond de 48 + 40 entités décide), et 0,2 à 0,9 Ko/s de plus par client.

### Ce que le client envoie
- **Intention quantifiée** : 32 directions et 3 allures (0,5 / 0,75 / 1 ; en dessous de 25 % de la course du stick, c'est l'arrêt). `input` ne part que si l'intention quantifiée **change**, au plus 10 fois par seconde (la dernière intention en attente part au créneau suivant) ; un arrêt part tout de suite. Direction tenue ou joueur à l'arrêt : aucun `input`.
- `ping` une fois par seconde, `attack`/`quest`/`use`/`shop`/`chat` à la demande.

### Prédiction et interpolation (client v2)
- Le client prédit avec la **dernière intention envoyée** (pas l'entrée brute), image par image : il intègre exactement ce que le serveur intègre. Le personnage regarde et s'anime selon cette intention.
- À chaque bloc `me`, il repart de la position du serveur et rejoue son historique `{seq, dx, dz, t0}` : l'entrée accusée (`ackSeq`) moins la durée que le serveur lui a déjà appliquée (`ackMs`), puis les suivantes jusqu'à maintenant, par pas de 50 ms et avec les mêmes frontières de zones. C'est **exact sous latence constante** ; la gigue donne une erreur bornée par gigue × vitesse, absorbée en douceur : la prédiction s'affiche tout de suite, l'écart de correction (`drift` dans `main.ts`) se résorbe en ~0,1 s sans retarder le personnage (vérifié face au vrai moteur, `tests/sync-v2.test.ts`). Écart de plus de 2 u (réapparition) : recalage immédiat. Mort, réapparition ou `welcome` : historique vidé et intention remise à zéro ; si une touche est encore tenue, l'image suivante renvoie une entrée. Une entrée jamais accusée n'est rejouée qu'une seconde : si le serveur ne l'a pas reçue, la prédiction ne s'emballe pas.
- Les autres entités sont affichées **un peu en arrière sur l'horloge du serveur** (`RenderDelay`) : un intervalle de snapshot plus la gigue mesurée, 120 ms sur un bon réseau, 400 ms au plus sur un mauvais. Le retard glisse (il s'allonge de 200 ms par seconde au plus, se réduit de 60) : personne ne saute. Une entité dont le prochain snapshot tarde est prolongée 150 ms au plus, puis attend. Détail : chaque échantillon porte `ts`, le décalage d'horloge est le minimum glissant sur 5 s de `performance.now() − ts` (le trajet le plus rapide observé). Une entité absente d'un snapshot n'a pas bougé (« maintien » : quand elle repart, une copie de sa dernière position est insérée un intervalle avant le nouvel échantillon, sinon elle glisserait lentement depuis son ancienne position).

### Mesures (test de charge, serveur Node)
Méthode : `npm run loadtest` (`docs/TESTING.md`) : serveur Node construit et clients WebSocket simulés dans un autre processus, sur la même machine, en boucle locale. Chaque client change de direction toutes les 1 à 3 s et attaque toutes les ~0,7 s sans arrêt (pire cas pour le débit montant). Machine : i5-7500 (4 cœurs, 3,4 GHz), Node 22, **partagée avec d'autres travaux : charge de 14 à 18 pendant ces mesures (2026-12-13)**, ce qui gonfle surtout les temps murs. Fenêtre de 12 s, meilleure de 3 passes (CPU par tick le plus bas, étendue entre parenthèses). « Tick (mur) » : durée moyenne du pas mesurée par le serveur (`tickAvgMs`) ; « CPU par tick » : temps CPU du processus serveur divisé par le nombre de ticks (moteur, sérialisation, envois, réceptions et GC compris).

| 300 clients | Ko/s par client | Messages/s par client ↓ / ↑ | Tick (mur) | CPU par tick |
|---|---|---|---|---|
| v1, groupés au village, 0 bot | 921 (921–974) | 23 / 20 | 31 ms | 16,2 ms |
| v1, groupés, 200 bots | 862 (862–1 021) | 15 / 15 | 83 ms | 16,8 ms |
| v1, dispersés, 0 bot (1 passe) | 892 | 24 / 20 | 35 ms | 16,3 ms |
| v1, dispersés, 200 bots (1 passe) | 1 147 | 22 / 14 | 64 ms | 21,3 ms |
| **v2, groupés, 0 bot** | **9,9** (9,9–10,4) | 9,9 / 2,9 | 23 ms | **10,6 ms** (10,6–11,6) |
| **v2, groupés, 200 bots** | **9,7** (9,5–10,5) | 9,6 / 2,9 | 29 ms | **12,4 ms** (12,4–12,8) |
| **v2, dispersés, 0 bot** | **9,3** (9,2–9,3) | 10,2 / 2,9 | 19 ms | **9,3 ms** (9,3–9,9) |
| **v2, dispersés, 200 bots** | **9,1** (8,4–9,3) | 10,0 / 2,9 | 23 ms | **11,1 ms** (11,1–12,7) |

- **Aucune déconnexion** : 300 clients connectés sur 300, aucun fermé, dans toutes les passes. Pire tick depuis le démarrage (arrivée des 300 connexions comprise) : 130 à 190 ms en v2, 130 à 300 ms en v1.
- **v1 ne tient pas la cadence** : 10 à 18 `state` par seconde au lieu de 20 (59 Ko chacun, 100 Ko avec les bots), 260 à 340 Mo/s sur la boucle locale ; ses chiffres sont un plancher. v2 divise le débit descendant par 90 à 125 (davantage en réalité) et les messages montants par 5 à 7.
- **v2 en foule** : un client groupé voit 48 joueurs (le plafond) et 6 à 15 monstres ; dispersés (300 sur un disque de 85 u), il en voit encore 42 à 45 : 300 joueurs font une foule partout. Répartition pour un des clients (groupé, 200 bots, 10,7 Ko/s) : ~8,5 Ko/s de positions de joueurs (`p`), ~1,3 Ko/s de monstres (`m`), ~0,55 Ko/s d'entrées et sorties de zone (`pn`, `pg`, `mn`, `mg`), ~0,25 Ko/s de `me`, ~0,2 Ko/s de dégâts (`d`), ~0,25 Ko/s d'enveloppe (`t`, `ts`), 31 o/s de `pong`.
- **Jeu typique** (`--clients 60 --bots 12 --spread`, 3 passes : 15 à 21 joueurs et 7 à 15 monstres autour de chacun) : **5,4 à 5,8 Ko/s** par client, 3,3 à 3,5 ms de CPU par tick. **Joueur immobile dans une zone calme** : le `pong` seul, ~31 o/s (aucun `s`, testé dans `tests/engine.test.ts`).
- **Montant v2** : 2,9 messages/s par client, dont 1 `ping`, ~1,4 attaque et 0,5 changement de direction ; direction tenue ou arrêt : aucun `input`.
- **Cible « tick moyen < 10 ms à 300 clients + 200 bots sur un cœur » : non atteinte de bout en bout sur cette machine** (12,4 ms de CPU par tick groupés, 11,1 ms dispersés). Le moteur seul (hôte factice : règles, zone d'intérêt, delta et sérialisation compris, sans socket) en prend 5,9 à 6,2 ms (4,4 à 4,8 ms sur le fil principal, tableau « Coût CPU du moteur » plus bas) ; le reste, ~6,5 ms, est le transport.

### Profil
300 clients v2 + 200 bots groupés, `node --cpu-prof` (profileur actif, charge ~6). Part du temps occupé du serveur : **envois WebSocket ~49 %** (dont ~37 % dans l'appel noyau `writev`), construction des snapshots (zone d'intérêt, delta, assemblage) ~25 %, réception et traitement des messages ~8 %, bots ~3 %, combat et monstres ~2 %, reste (GC, minuteries) ~13 %.

Un envoi coûte au serveur un temps fixe, quel que soit son poids : ~30 à 45 µs ici (CPU par tick bout en bout moins moteur seul, divisé par les ~145 envois et ~45 réceptions par tick), en boucle locale où le noyau impute aussi à l'émetteur la réception côté client. D'où les choix : un seul message `s` par client et par snapshot, dégâts des voisins joints au snapshot, rien d'envoyé s'il n'y a rien à dire. Un format binaire réduirait les octets, pas ce coût.

## Tick Cloudflare et quota gratuit
Plan gratuit des Durable Objects : **100 000 requêtes/jour** (une alarme = 1 requête ; chaque message WebSocket entrant en consomme aussi — 20 messages pour 1 requête sur le plan payant, mais rien ne confirme que ce ratio s'applique au plafond gratuit : **on dimensionne sur les messages bruts** ; les messages sortants sont gratuits), **100 000 lignes écrites/jour** (un `setAlarm` = 1 ligne, une clé `put` = 1 ligne) et **13 000 Go-s de durée/jour**.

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
- les **messages entrants**. En v1, un joueur en mouvement envoyait 30 `input` par seconde (108 000 messages par heure). En v2 il envoie un `ping` par seconde (3 600 par heure), ses changements de direction et ses attaques : **1 à 3 messages par seconde** en jeu (2,9 dans le test de charge, où chaque client attaque sans arrêt). Comptés bruts, 100 000 messages valent ~28 heures-joueur à 1 message par seconde ; les alarmes des bots en prennent déjà 43 200 par jour, il reste donc **~16 heures-joueur par jour à 1 message par seconde, ~5 à 3 messages par seconde** — vingt fois plus si le ratio 20:1 vaut aussi pour le plan gratuit. Cloudflare gratuit reste donc l'hébergement « petit comité » ; les centaines de joueurs passent par le serveur Node ;
- la **durée** : la boucle en mémoire empêche l'hibernation tant qu'un humain est connecté (128 Mo × 86 400 s = 11 059 Go-s pour 24 h de présence, sous les 13 000 gratuits).

**Contraintes du runtime, prises en compte** :
- **Budget CPU** : la documentation ne tranche pas la limite CPU d'un Durable Object sur le plan gratuit (30 s ou 10 ms par invocation), ni à quelle invocation est imputé le calcul d'un rappel de timer. Hypothèse prudente : chaque message entrant ou alarme recharge 10 ms. D'où le `ping` **toutes les secondes** (au lieu de 4 s), même direction tenue, quand aucun `input` ne part : il n'y a jamais plus de 20 ticks entre deux recharges, et le tick doit rester très léger à petit effectif : 0,17 à 0,28 ms de CPU (fil principal) pour 1 humain, 3 bots et 61 monstres (tableau ci-dessous). Ne pas descendre sous 1 Hz ; ne pas monter au-dessus sans raison, chaque message comptant dans le quota.
- **Horloge** : en production, `Date.now()` n'avance pas pendant un calcul, seulement après une entrée/sortie. L'adaptateur lit l'horloge une fois par événement (message, alarme, tour de boucle) et ne mesure aucune durée de calcul ; `perf.tickAvgMs` du rapport y vaut ~0 (fiable en local et sur Node seulement).
- **Réinitialisation après déploiement** : un Durable Object qui n'hiberne pas est réinitialisé au plus 300 s après chaque déploiement, sans crochet d'arrêt, et toutes les sockets tombent. Le client se reconnecte seul (1 à 8 s d'attente) et retrouve son personnage par son jeton, dans l'état de la dernière sauvegarde périodique (au plus 60 s plus tôt). Rien ne dépend d'une sauvegarde « à l'arrêt ».
- **Jauge** : `/bots/report` du Worker porte `quota: { day, requests, writes }`, estimation du jour tenue par l'adaptateur (`docs/DEPLOY.md`).

**Coût CPU du moteur** (moteur pur : `GameEngine` piloté par un script avec un hôte factice, sans socket ; i5-7500 à 3,4 GHz, Node 22, machine chargée (charge ~15), 2 s de chauffe écartées ; étendue de 3 passes) :

| Régime | CPU par pas, fil principal | CPU du processus (JIT et GC compris) |
|---|---|---|
| Tick 20 Hz, 1 humain v2, 3 bots, 61 monstres (Cloudflare avec un joueur) | 0,17 à 0,28 ms | 0,41 à 0,61 ms |
| Alarme « bots seuls », 3 bots, pas de 2 s (40 sous-pas) | 1,2 à 1,4 ms | 2,0 à 2,2 ms |
| Alarme « bots seuls », 12 bots, pas de 2 s | 2,3 à 2,4 ms | 4,1 à 4,2 ms |
| Tick 20 Hz, 100 bots | 0,5 à 0,7 ms | 1,3 à 1,5 ms |
| Tick 20 Hz, 500 bots | 1,9 à 2,1 ms | 3,4 à 3,5 ms |
| Tick 20 Hz, 300 humains v2 groupés | 3,1 à 3,4 ms | 3,8 à 4,2 ms |
| Tick 20 Hz, 300 humains v2 + 200 bots, groupés | 4,4 à 4,8 ms | 5,9 à 6,2 ms |
| Tick 20 Hz, 300 humains v2 + 200 bots, dispersés | 4,1 à 4,6 ms | 5,9 à 6,5 ms |

**Avant et après le grand monde** (31 décembre 2026 : ancien et nouveau moteur lancés en même temps sur la même machine, CPU du processus par pas, octets envoyés à chaque joueur) :

| Régime | CPU par pas | Descendant par joueur |
|---|---|---|
| 1 humain v2, 3 bots | 0,28 → 0,28 ms | 6,2 → 2,8 Ko/s |
| 60 humains v2, dispersés sur l'île | 0,98 → 1,42 ms | 4,8 → 2,9 Ko/s |
| 300 humains v2, groupés | 6,06 → 4,79 ms | 17,2 → 10,8 Ko/s |
| 300 humains v2 + 200 bots, groupés | 8,13 → 6,47 ms | 17,0 → 10,9 Ko/s |
| 300 humains v2 + 200 bots, dispersés | 8,82 → 6,26 ms | 15,9 → 11,8 Ko/s |
| Alarme « bots seuls », 3 bots, pas de 2 s | 2,59 → 1,51 ms | aucun envoi |

Avec de vraies sockets (`npm run loadtest`, 300 clients v2 + 200 bots groupés, les deux serveurs en même temps, moyenne de 3 passes) : 18,9 → 14,0 ms de CPU par tick, 14,3 → 9,6 Ko/s par client, aucune déconnexion.

Le calcul des règles n'est donc pas le frein pour des centaines de joueurs : c'était le **protocole** (en v1, à 500 joueurs, un `state` JSON pèse ~107 Ko, soit ~2 Mo/s **par client connecté**), ce que traite le protocole v2 ci-dessus ; ce qui reste, c'est le coût fixe de chaque envoi (« Profil »).

## Synchronisation — `client/src/net/sync.ts` (pur, testé)
- **v2** : `quantizeIntent`/`shouldSendIntent` (intention envoyée au changement), `integrateMove` (pas de 50 ms, mêmes frontières de zones que le serveur), `reconcileIntents` (rejeu de l'historique `{seq, dx, dz, t0}` depuis la position serveur, `ackMs` déduit), `clockOffset` (minimum glissant de `performance.now() − ts`), `pushSample` (« maintien »). Détail plus haut ; prédiction vérifiée face au vrai moteur dans `tests/sync-v2.test.ts`.
- **v1 (hérité, `// compat v1` dans `main.ts`)** : prédiction par envoi (`applyMove`), `reconcile()` (repart de l'état serveur, jette les `seq <= ackSeq`, rejoue les entrées non accusées, `pending` borné) ; interpolation `pushSnapshot`/`sampleSnapshot`/`interpRenderTime` sur l'horloge du client (`INTERP_DELAY_MS=100`), linéaire + angulaire courte, extrapolation bornée.

## Limites honnêtes (non sur-ventes)
- **Convergence vers le serveur**, **pas parité bit-exacte** : en v2, client et serveur intègrent la même intention sur l'horloge, la prédiction est exacte sous latence constante et l'erreur reste bornée par gigue × vitesse (absorbée par le lissage) ; en v1, le client prédit par envoi (`dt=sendDt`) et la réconciliation corrige un micro-jitter. `applyMove` est **identique** (testé).
- **`ackSeq`=reçu/servi**, pas un replay par-`seq` strict côté serveur : le serveur intègre la dernière intention reçue sur l'horloge (WebSocket ne perd aucun message ; un message retardé décale le virage, ce que corrige le bloc `me` suivant).
- **Perf rendu non mesurée dans un vrai navigateur** ici ; pas de profilage GPU. Bundle : chunk principal **~2,2 Mo** (~0,6 Mo gzip, dont 0,47 Mo de code du jeu avant compression), precache **~3 Mio** (imports profonds Babylon, voir plus haut) ; aucun modèle ni texture à télécharger. *CI vérifie build+tests, pas FPS.*
- **Reconnexion simple** (handshake 10 s, backoff 1→8 s, `hello` rejoué) : la progression et la position reviennent par le jeton du personnage (sauvegarde serveur), mais les mobs et le combat en cours ne sont pas rejoués ; pas de rewind/lag-compensation, pas de rooms.
- **Perf graphique** : la qualité (basse/moyenne/haute) pilote densité/subdivisions/ombres ; FPS réels dépendants du GPU, non mesurés en CI (seul le build est vérifié). 
- **Scaling serveur** : 1 room monde, pas de sharding ; zone d'intérêt et delta en v2, mais les sessions v1 reçoivent toujours le snapshot complet (à éviter au-delà de quelques dizaines de joueurs) ; mesures plus haut.

### Réduction des à-coups à la connexion
- Les personnages distants et mobs sont créés progressivement (un personnage et deux mobs au maximum par frame), au lieu de construire tous leurs modèles pendant le traitement d'un seul message `welcome`/`state`.
- v2 : une entrée par changement d'intention (10 par seconde au plus), aucune direction tenue ou à l'arrêt ; v1 : 30 Hz pendant le déplacement et une dernière fois à l'arrêt.
- Le relief utilisé pour placer/interpoler les entités est échantillonné sur une grille d'une unité et interpolé, avec mise en cache des hauteurs déterministes. Les snapshots distants en ordre normal sont ajoutés sans retrier tout le buffer.
- Ces optimisations ne remplacent pas un profilage sur GPU réel : les performances finales restent dépendantes de l'appareil et du navigateur.

## Pistes (roadmap)
**lag compensation**, **binaire** (CBOR/protobuf) si la bande passante redevient le frein, interpolation adaptative, **reconnexion + état rejoué**, serveur **Cloudflare DO scalé/rooms**, auth, anti-triche. 
