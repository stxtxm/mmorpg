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
- **Mesure dans le navigateur** : bouton « Mesurer les FPS et adapter la qualité » (menu → Infos). Il échantillonne **3 s** de durées de frame, agrège FPS moyen + **p95** (`client/src/perf.ts`, pur et testé) et applique le preset recommandé (basse < 34 fps, moyenne ≥ 34, haute ≥ 52 fps et p95 ≤ 26 ms). Un échantillon couvrant moins de 1,5 s ne conclut pas.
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

**Limite honnête** : aucun GPU réel n'a été utilisé ici ; les FPS d'un desktop/mobile correct restent à vérifier sur l'appareil (le bouton de mesure le fait en 3 s).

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
