# Performance & synchronisation

## Rendu (client, Babylon.js) — appliqué
- `ScenePerformancePriority.Intermediate`; `skipPointerMovePicking`; `preserveDrawingBuffer:false`.
- `engine.setHardwareScalingLevel` **adaptatif** (1, ou 1.5 mobile/perf faible); `adaptToDeviceRatio`; `antialias` désactivé si perf faible.
- **Shadows** bornées (512/1024), `useBlurExponentialShadowMap` off si `prefers-reduced-motion`/perf faible; `shadows` une light.
- **Matériaux gelés** (`material.freeze()`), **world matrix gelée** (statiques: sol/centre), `ground` reconstruit si `worldRadius`.
- **Scène minimale** (sol + héros + remotes + fog); pas de spam meshes. Effets transients nettoyés.
- **Pas d'allocations inutiles** dans la boucle (réutilise objets; `dt` borné; cap `MAX_PENDING`).
- **Rendu en arrière-plan**: `visibilitychange` (ne rend pas en hidden implicitement), resize.
- **Code-splitting**: Vite + **Babylon v9** chunking (app séparée + nombreux chunks shaders/loaders), `cssCodeSplit`, PWA precache borné. *Piste*: imports profonds Babylon / `@babylonjs/core` ESM pour réduire bundle (~7Mo actuellement), KTX2/Basis, instancing, LOD, `engine.maxFPS`.
- **Mesure dans le navigateur** : elle est faite **automatiquement 2,5 s après l'entrée dans le monde**, et refaite à la demande via le bouton « Mesurer les FPS et adapter la qualité » (menu → Infos). Elle échantillonne **3 s** de durées de frame, agrège FPS moyen + **p95** (`client/src/perf.ts`, pur et testé) puis applique le preset recommandé. Un échantillon couvrant moins de 1,5 s ne conclut pas.
- **Seuils (affinés)** : *haute* ≥ **55 fps** et p95 ≤ **22 ms** ; *moyenne* ≥ **40 fps** et p95 ≤ **40 ms** ; sinon *basse*. C'est calé sur les budgets de frame — 16,7 ms (60 Hz) et 33 ms (30 Hz) : à 52 fps on voyait déjà des saccades, et un p95 à 45 ms veut dire des frames à ~22 fps par moments.
- **Redimensionnement** : le coût suivant les pixels rendus, un changement de **±35 % de pixels** (fenêtre, plein écran, rotation, écran HiDPI différent) déclenche une nouvelle mesure — l'ancien preset n'est plus pertinent.
- **HiDPI** : la résolution de rendu suit `window.devicePixelRatio`, **plafonné par preset** (`dprCap` : 1× en basse, 1,35× en moyenne, 1,5× en haute). Avant ce correctif le canvas rendait à 1× CSS même sur un écran 3× (mesuré : buffer 390×844 pour `devicePixelRatio = 3`) : c'était flou, et les presets ignoraient le surcoût en pixels.
- **Preset initial** (`defaultQualityFrom`) : estimé avant toute mesure par les mégapixels que le preset rendrait (taille CSS × DPR plafonné² / scale²) et par les indices matériel (cœurs, pointeur grossier), puis confirmé par la mesure automatique.
- **Qualité adaptative en jeu** (`adaptiveDowngrade`, pur et testé ; activable dans le menu → Graphismes) : pendant la partie, le FPS **glissant** (fenêtre de 3 s, contrôle 1×/s) est comparé au palier courant et on **allège d'un cran** si l'appareil rate franchement — sous **48 fps** en haute, sous **30 fps** en moyenne, ou si le p95 dépasse le budget du palier de **+20 ms**. Garde-fous : fenêtre ≥ 2 s de données, **répit de 10 s** après tout changement de palier (le rebuild du monde faussement la baisse), et **aucune remontée automatique** (sinon oscillation) — remonter se fait via le bouton de mesure ou le menu. Le dernier relevé (`4 fps · p95 38 ms`) est visible dans menu → Infos.
- Le panneau Infos affiche aussi le **p95 des 3 dernières secondes** (durée réelle, non bornée par le pas de simulation).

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

### Bloom plein écran remplacé par des halos par lanterne (1280×800, DPR 1)
Le bloom du `DefaultRenderingPipeline` coûtait une extraction de hautes lumières + plusieurs passes de flou sur **toute l'image**. Il est remplacé par un simple plan additif à dégradé radial (`world.setHalos`) posé sur chaque source lumineuse (3 lanternes + 2 torches) : coût proportionnel au **nombre de lampes**, pas aux pixels ; l'intensité suit le cycle jour/nuit et le preset (`halo` : 0,5 basse / 0,85 moyenne / 1,25 haute).

| Config (2 mesures) | Avant (bloom plein écran) | Après (halos) |
|---|---|---|
| haute, 1,02 MP | 0,33 / 0,28 fps | **1,80 / 1,77 fps** (× ~5,5) |
| moyenne, 0,77 MP | 2,38 / 1,11 fps | **2,94 / 2,60 fps** (+ ~60 %) |
| haute, halos coupés | — | 1,81 / 0,99 fps (halos = bruit de mesure) |

Le halo est visible surtout la nuit (capture avant/après : les lanternes éclairent le chemin alentour sans coût de post-process). **Limite** : rendu logiciel ici, ratios indicatifs ; et les halos ne remplacent pas un vrai éclairage (pas de lumière projetée sur les personnages).

**Limite honnête** : aucun GPU réel n'a été utilisé ici (SwiftShader rasterise en CPU, d'où des FPS absolus très bas). Ces chiffres servent à **comparer** tailles, densités et presets, pas à prédire le FPS d'un appareil. Pour un vrai appareil : menu → Infos → « Mesurer les FPS et adapter la qualité » (le panneau Performance affiche taille d'écran, DPR, cœurs et renderer GPU pour comparer les relevés).

- `prefers-reduced-motion` respecté.
- **Textures procédurales** générées au chargement (sol, enduit, tuiles, bois, pierre, étoiles) via `DynamicTexture` : aucun asset réseau, mémoire bornée (256² ou 512²), une seule fois par monde.
- **Vent** : instances d'herbe/feuillage animées en JS à **30 Hz** et plafonnées (520 pousses) — pas de shader custom, coût proportionnel au nombre de meshes, pas au nombre de pixels.
- **Cycle jour/nuit** : état calculé par `client/src/daynight.ts` (**pur, testé**) ; le rendu ne fait qu'appliquer direction/intensité des lumières, teinte du ciel, opacité des étoiles et multiplicateur des lanternes. Pas de recompilation de matériaux, pas de retessellation.

## Réseau — appliqué
- **Input throttlé** `SEND_HZ=30`, **dt réel** borné; **dx/dz normalisés**; `seq` monotone.
- **Snapshot unique/tick** JSON une fois; `perMessageDeflate:false`, `skipUTF8Validation`; pas de re-stringify par client. `ping/pong`.
- **Serveur autoritaire**; `applyMove` **pur partagé + testé**; tick `TICK_HZ=20`, `SPEED=6`, `WORLD_RADIUS=50`, bornes; sanitisation (NaN/Infinity/JSON/nom).
- `state` inclut `tick`, `serverTime`; joueur `ackSeq`.
- **Repli solo explicite** + **reconnexion automatique** (`close`/timeout → backoff → `hello`), statut lisible dans le HUD.

## Synchronisation — `client/src/net/sync.ts` (pur, testé)
- **Prédiction client (self)** : applique `applyMove` localement (sur envoi), **réconciliation** `reconcile()` : remet sur état **autoritaire serveur**, **jette les `seq <= ackSeq`**, **rejoue les inputs non accusés**. `pending` borné.
- **Interpolation distante (remote)** : `pushSnapshot`, `sampleSnapshot`, `interpRenderTime` (`INTERP_DELAY_MS=100`), interpolation linéaire + **angulaire courte**, clamp + **extrapolation bornée**. Remote lissé; self lissé vers cible prédite.
- `ackSeq` = **dernier `seq` reçu/servi** par le serveur pour ce joueur (accusé). 

## Limites honnêtes (non sur-ventes)
- **Convergence vers le serveur**, **pas parité bit-exacte** de prédiction : le serveur applique le **dernier `input` à chaque tick** (`dt=1/20`) ; le client prédit par envoi (`dt=sendDt`). La réconciliation **corrige** vers l'autoritaire, mais un micro-jitter est possible. `applyMove` est **identique** (testé) ; le câblage (cadence) n'est pas une garantie visuelle.
- **`ackSeq`=reçu/servi**, pas un replay par-`seq` strict appliqué côté serveur.
- **Perf rendu non mesurée dans un vrai navigateur** ici ; pas de profilage GPU. Bundle Babylon **~7Mo** (precache 16Mio). *CI vérifie build+tests, pas FPS.*
- **Reconnexion simple** (handshake 10 s, backoff 1→8 s, `hello` rejoué) mais **pas de reprise exacte d'état** ni de resync de position forcé ; pas de rewind/lag-compensation, pas de delta-compression, pas de rooms/zones.
- **Perf graphique** : la qualité (basse/moyenne/haute) pilote densité/subdivisions/ombres ; FPS réels dépendants du GPU, non mesurés en CI (seul le build est vérifié). 
- **Scaling serveur** : 1 room monde, pas de sharding.

## Pistes (roadmap)
Client prediction stricte par-`seq`, **lag compensation**, **delta/snapshot compression**, **binaire** (CBOR/protobuf), **culling**, interpolation adaptative, **reconnexion + état rejoué**, serveur **Cloudflare DO scalé/rooms**, rate-limit + auth, **combat serveur** + anti-triche. 
