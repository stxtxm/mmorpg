# MMORPG Web 3D — prototype simplifié & accessible

MMORPG navigateur **3D**, style **WoW mais plus simple & accessible** (moins de compétences, lisibilité, contrôles symétriques), **desktop clavier + mobile tactile**, livré en **PWA propre**.

> **Statut honnête.** Ceci est un **MMO-lite jouable**, pas un MMORPG complet : le squelette multijoueur temps réel + PWA est vérifié, et une **première boucle RPG** existe (village, PNJ, quêtes, mobs, inventaire, or, bots habitants). La progression est sauvegardée côté serveur (jeton de personnage, sans compte). Comptes, anti-triche, groupes/guilde et scaling restent à faire : voir [Roadmap](#roadmap) et [`docs/GAMEPLAY.md`](docs/GAMEPLAY.md).

## Reprendre le développement

- **Agents** : lire [`AGENTS.md`](AGENTS.md) (règles du dépôt), puis [`docs/REPRISE.md`](docs/REPRISE.md) (PR ouvertes, ordre et méthode de fusion, travaux restants, exigences du propriétaire).
- **Machine locale (NAS ou PC)** : `git clone https://github.com/stxtxm/mmorpg.git && cd mmorpg && npm ci && npm run ci`, puis [Lancer](#lancer). Héberger le serveur de jeu chez soi (Docker, Cloudflare Tunnel) : [`docs/HEBERGEMENT.md`](docs/HEBERGEMENT.md).
- **Production** : rien à lancer à la main. Une fusion dans `master` redéploie GitHub Pages (client) et le Worker Cloudflare (socket) : [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Stack

- **Client** : TypeScript + **Babylon.js** (`@babylonjs/core` en **imports profonds** tree-shakés, rendu PBR, WebGL2/WebGPU, perf, LOD/instancing ready) + **Vite**.
- **PWA** : `vite-plugin-pwa` (manifest, service worker, precache, `fullscreen`, icônes, mises à jour auto, hors-ligne shell).
- **Réseau** : **WebSocket** JSON, **serveur autoritaire** (tick 20 Hz, intégration déplacement, bornes monde, sanitisation) : un **moteur de jeu partagé** (`engine.ts`) derrière deux adaptateurs, **Cloudflare Worker + Durable Object** (production) et **Node.js** + `ws` (local/VM). **Reconnexion automatique** (backoff 1→8 s) ; repli **solo temporaire** explicite si le serveur est injoignable, le client continue de retenter.
- **Monorepo** : npm workspaces (`client/`, `server/`).

### Pourquoi Babylon.js ?
Moteur 3D **complet & performant** (pas juste un renderer) : PBR, ombres, post-process, animations, physique (Havok/ammo/cannon), scene graph, inspector, **WebGPU**, **TypeScript natif**. Alternatives : Three.js (+Rapier, plus léger mais à assembler), PlayCanvas (moteur + éditeur web), Godot 4 web/WASM. Voir historique.

## Lancer

Prérequis : **Node 22+**, npm. Dossier vide, pas besoin de git.

```bash
npm install          # installe client + serveur (workspaces)
npm run gen:icons    # rend les PNG de la PWA depuis client/public/icons/embleme.svg (CHROME=…)

# Terminal 1 — serveur WS (port 2567)
npm run dev:server

# Terminal 2 — client Vite (http://localhost:5173, accessible réseau local via host)
npm run dev:client
```

Build production (vérifié) :

```bash
npm run build        # client (tsc + vite + PWA) puis serveur (tsc)
# serveur prod :
npm run start -w server   # node server/dist/index.js  (PORT=2567)
# client prod : servir client/dist en statique (HTTPS pour PWA + WSS en prod)
```

### Variables d'environnement

- Client : `VITE_WS_URL` (ex. `wss://mon-serveur.example`). Défaut : `ws(s)://<hostname>:2567`.
- Serveur Node : `PORT` (défaut `2567`), `BOTS_IN_GAME` (bots habitants, défaut `2`, max `500`), `DATA_DIR` (dossier des sauvegardes ; absent = rien n'est écrit), `MAX_PLAYERS` (connexions simultanées, défaut `1000`). Détail : [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Contrôles

**Desktop clavier** (symétriques, **remappables** dans `client/src/input.ts` → `DEFAULT_KEYMAP`, pas de timing serré) :

- Déplacer : **Z Q S D** (AZERTY, France) ou **flèches**. (WASD retiré.) Matching `event.key` (AZERTY-safe), remappable.
- Compétence : **Espace** / **Entrée** (attaque de base) · **E** (compétence) · **F** (esquive) · **R** (potion rapide : la potion du sac la mieux ajustée aux PV manquants).
- Vie du village : **T** parler au PNJ le plus proche · **J** journal de quêtes / sac · **C** chat. La feuille d'un PNJ regroupe ce qu'il propose : quêtes, boutique et revente du butin (marchandes), amélioration de l'arme et de l'armure (forgeronne), contrats du jour (crieuse) ; un bouton impossible reste visible, grisé, avec sa raison (« Il te manque 12 or », « Niveau 5 requis »).
- Focus clavier visible ; avec le focus sur un bouton (Tab), **Espace** et **Entrée** l'activent au lieu d'attaquer ; zoom navigateur **non** bloqué.

**Mobile tactile** (PWA, `touch-action:none` sur le canvas seul) :

- **Joystick virtuel** gauche (pointer events, capture, reset), **boutons d'action** droit (attaque, compétence, esquive, potion rapide avec le nombre de potions et son délai), bouton contextuel « Parler », journal/sac, chat, cibles **≥44px**, safe-area (`env()`), plein écran.

## Accessibilité (intégrée, pas en ajout)

- **Peu de compétences** (vision MMO simplifiée, cibles larges, pas de timing serré) — base « WoW accessible ».
- **Info jamais uniquement par couleur/son** : formes (nez d'orientation, anneau d'effet), `aria-live`, statuts texte.
- **Contrastes** sûrs, palette daltonisme-friendly, `prefers-reduced-motion` respecté, taille de texte native.
- **Remap clavier**, contrôles tactiles symétriques, zoom non bloqué, `lang`, labels ARIA, focus visible, `noscript`.
- Pas de pièges, pas d'info éphémère obligatoire.

## Architecture

```
client/src/
  main.ts      scène Babylon, caméra suivi, acteurs, sync réseau, HUD RPG, repli offline
  input.ts     InputManager clavier (AZERTY/QWERTY) + tactile, remappable (déplacement, capacités, potion, parler/journal/chat)
  hud.ts       HUD accessible + joystick/boutons + journal, dialogue PNJ (boutique, revente, forge, contrats du jour), sac, chat, notifications
  entities.ts  rendu des monstres et des PNJ (personnages 3D + marqueurs de quête)
  world.ts     le monde affiché, construit autour du joueur (terrain.ts, flora.ts, village.ts, places.ts, sky.ts)
  worldmap.ts  carte du monde et mini-carte
  protocol.ts  types protocole WS
server/src/
  engine.ts    moteur de jeu pur (joueurs, bots, mobs, combat, quêtes, chat, sauvegardes), copié à l'identique dans server/cloudflare/src
  server.ts    adaptateur Node : WS + HTTP (rapport des bots), tick 20 Hz, fichiers de sauvegarde, garde-fous réseau
  index.ts     point d'entrée (variables d'environnement, arrêt propre)
  gameplay.ts  contenu RPG (objets, PNJ, quêtes, boutique, potions) + règles pures
  geography.ts la carte : régions, routes, camps, lieux (copiée dans server/cloudflare/src et client/src)
  solids.ts    les obstacles, tirés du décor affiché (mêmes copies)
  mobs.ts      apparition par camps + IA des mobs + butin
  bots.ts      IA des bots habitants + audit du monde (QA)
  combat.ts    combat pur (capacités, critiques, XP, boss)
  protocol.ts  types protocole WS (miroir)
  ratelimit.ts limiteur anti-spam
client/public/icons/  emblème (SVG) et ses PNG pour la PWA
scripts/gen-icons.mjs PNG de l'emblème, rendus par Chrome
```

**Protocole WS (JSON).** Client→serveur : `hello{name,token?,v?}` (le serveur répond `welcome` ; `token` = jeton secret du personnage, clé de sa sauvegarde ; `v: 2` demande le protocole v2), `input{dx,dz,seq}`, `attack{ability}`, `quest{action,id,npc}`, `use{item}`, `shop{action,item,npc}`, `chat{text}`, `ping{ts}`.
Serveur→client : `welcome{id,players,worldRadius,speed,serverTime,catalog,me,mobs,v?,online?}`, `progress{progress}`, `toast{kind,text}`, `chat{from,name,text,at}`, `pong`, puis selon la session : **v2** (`welcome.v = 2`, client actuel) un snapshot `s` par client, 10 Hz au plus, limité à sa zone d'intérêt et à ce qui a changé ; **v1** (anciens clients, scripts de test) `join`, `leave`, `state{players,tick,serverTime,mobs}` à chaque tick et `damage{events}`. État joueur v1 : `{id,name,x,z,rot,hp,maxHp,level,xp,xpToNext,dead,respawnIn,bot?}`. Détail du format v2 : [`docs/PERF_SYNC.md`](docs/PERF_SYNC.md).
Déplacement : `dx,dz` normalisés, `SPEED=6`, île ronde de `WORLD_RADIUS=300`, tick 20 Hz ; le mouvement des joueurs est intégré sur l'horloge du serveur (en v2, `input` ne part qu'au changement de direction). Contenu et autorité côté serveur : voir [`docs/GAMEPLAY.md`](docs/GAMEPLAY.md).

**Perf 3D.** Frustum culling actif (jamais de `scene.performancePriority`), monde construit par morceaux autour du joueur, un lieu entier = un draw call, végétation en instances animée par le GPU, ombres portées pour le décor proche et le joueur local seulement (taille selon la qualité, coupées en qualité basse), ombres de contact pour les autres entités, effets de combat en réserve fixe (règles et mesures : [`docs/PERF_SYNC.md`](docs/PERF_SYNC.md)), fog, `powerPreference:high-performance`, `adaptToDeviceRatio`, resize. **Imports profonds Babylon** (jamais le barrel `@babylonjs/core`, garde-fou `tests/bundle-imports.test.ts`, convention dans [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)) : chunk principal 7,4 Mo → 1,8 Mo (1,65 Mo → 0,45 Mo gzip), precache PWA 7 445 Kio → 2 601 Kio. *Piste* : code-splitting, KTX2/Basis.

## Roadmap (pour un vrai MMORPG)

1. **Combat simplifié serveur** : 1 classe, **2-3 compétences max**, cible large, portée claire, cooldowns doux, **dummy d'entraînement**, dégâts **validés serveur**, feedback clair + audio optionnel.
2. **Serveur autoritaire complet** : validation runtime (zod), anti-triche, rate-limit, reconnexion, **interpolation/prédiction client**, lag compensation.
3. **Comptes** : authentification, récupération du personnage, sessions (inventaire et progression sont déjà sauvegardés par jeton de personnage).
4. **Monde** : zones/rooms, spawn, PNJ, quetes simples, safe zones, bornes, carte accessible.
5. **Social** : chat accessible (texte + filtres + mute), groupes, guildes, économie simple, trade sécurisé.
6. **Assets** : modèles low-poly PBR, animations, sons non-obligatoires, i18n (FR/EN).
7. **Ops** : HTTPS/WSS, hébergement, CI build+tests, monitoring, rate-limit, RGPD.
8. **PWA** : mises à jour, cache assets, hors-ligne gracieux, budget perf mobile, tests Lighthouse/a11y.

## État vérifié

- `npm run build` : **client TS + Vite + PWA** ✓ et **serveur tsc** ✓.
- Serveur WS démarré + client test : `welcome`, `state`, déplacement & orientation ✓.
- **Reconnexion auto** (handshake 10 s, backoff 1→8 s, `hello` rejoué) ; repli solo **explicite et temporaire** si le socket est injoignable.
- **Menu en jeu** (Échap / ☰) : retour à la sélection de personnages, qualité/ombres/halos/vignette, distance caméra, animations réduites, **cycle jour/nuit**, remap clavier, infos live (FPS, ping, joueurs, position, boss, moment de la journée). Réglages persistés en `localStorage`.
- **Combat** : `Espace` attaque · `E` compétence · `F` esquive (boutons tactiles + cooldowns dans le HUD) ; PV du joueur, dégâts flottants et **journal de combat** (les 5 derniers coups portés ou subis par le joueur dans le HUD sur bureau, leur historique dans le menu → Infos : auteur, cible, montant, capacité, critiques). Serveur autoritaire.
- **Boss** : attaques **télégraphiées** — zone au sol annoncée 0,75 s avant l'impact, résolue par le serveur (être dans la zone et pas en esquive au moment fatal). On évite au timing avec `F` ou en sortant de la zone, au lieu de seulement fuir. **Désactivé pour l'instant** (`BOSS_ENABLED=false`, Node et Cloudflare, décision du propriétaire) : le code reste dans le moteur, testé, prêt à être réactivé.
- **Village & RPG** : apparition **au centre du village**, 15 PNJ (6 au village, 2 au Hameau du Gué, un à l'avant-poste de chaque zone) avec marqueurs de quête, 86 quêtes (livraison, chasse, collecte, visite de lieux, élites), 3 **contrats du jour** et des **primes de chasse** à volonté, un **jardin** et un **foyer** à aménager, dialogues qui se souviennent de ce qu'on a fait, 23 lieux-dits à découvrir, sac, or, boutiques (potions à délai, revente du butin), **équipement à paliers** (arme et armure, en or et en butin), chat. Progression jusqu'au **niveau 16** (fin du contenu), PV max accrus, régénération hors combat. Règles et chiffres : [`docs/GAMEPLAY.md`](docs/GAMEPLAY.md).
- **Monstres** : dix-neuf types répartis dans 32 camps de sept zones (entre deux camps, on traverse sans se battre), **passifs tant qu'on ne les attaque pas**, élites compris. Chaque élite annonce au sol une frappe lourde : on s'en écarte ou on l'encaisse. Seules exceptions, les deux prédateurs des zones de fin, qui attaquent à vue ce qui bouge : la vipère des roseaux (Marais du Couchant) et le lynx des neiges (Crêtes de Givre). Les loups de brume, les harfangs, les lynx et les spectres répondent en meute à une attaque. Riposte bornée (laisse), jamais dans le village, butin et réapparition. Serveur autoritaire, partagé entre joueurs.
- **Bots habitants** : joués par le serveur, visibles et jouables avec les humains, ils persistent côté Cloudflare (Durable Object) et publient leurs stats/anomalies (`/bots/report`). Ils jouent le **bot de référence** de l'équilibrage (politique figée, renaissance au niveau 1 une fois le contenu fini), mesuré hors production par `npm run sim`. Ils jouent en continu : 20 Hz quand un joueur est connecté (boucle en mémoire, sans alarme par tick), 0,5 Hz sinon, ce qui tient dans le **quota gratuit** Cloudflare (`docs/PERF_SYNC.md`) ; le rapport est une lecture passive.
- **Sauvegarde des personnages** : chaque emplacement de personnage a un jeton secret gardé par le navigateur ; le serveur y rattache niveau, XP, or, objets, quêtes, exploration et position, retrouvés à la reconnexion et après un redémarrage. Un personnage ne joue que dans une fenêtre à la fois (« Connecté ailleurs »).
- **Mort / réapparition** : à 0 PV le joueur passe K.O. (écran + compte à rebours), ne bouge plus et n'est plus ciblé ; il réapparaît 5 s plus tard au centre du village, PV pleins et brève invulnérabilité, moins des frais en or (10 % de l'or porté, 10 × niveau au plus ; jamais d'XP ni d'objet). Entièrement décidé par le serveur.
- **Perf** : une mesure réelle de 3 s est faite automatiquement à l'entrée dans le monde (et refaite si la fenêtre change de ≥ 35 % de pixels), puis à la demande via « Mesurer les FPS et adapter la qualité ». Le preset (basse/moyenne/haute) décide aussi de la **densité de rendu sur HiDPI** (`dprCap`). Le menu (Infos) affiche FPS, frame p95, taille d'écran, DPR, cœurs et renderer GPU.
- **Qualité adaptative** (activée par défaut, menu → Affichage) : en jeu, le FPS glissant est surveillé 1×/s et la qualité est **allégée d'un cran** si l'appareil rate son palier (< 48 fps en haute, < 30 fps en moyenne, ou des à-coups au-delà du budget p95). Répit de 10 s après chaque changement, et pas de remontée automatique (remonter = menu ou bouton de mesure).
- **Rendu** : une île d'un seul tenant de 600 u de large, vue jusqu'à l'horizon : relief, rivière et lacs, forêts, lieux bâtis, tout est modelé et peint par le code (aucun asset réseau). Vent dans la végétation, vagues, cycle jour/nuit de 14 minutes commun à tous les joueurs, brume et lumière propres à chaque région. **Aucun pass plein écran** (ni bloom ni `GlowLayer`) : les lueurs sont des halos ciblés sur les lanternes, torches, fenêtres et **yeux du boss**. Mesures et limites dans `docs/PERF_SYNC.md`.
- 4 vulnérabilités npm « moderate » signalées à l'install (transitives) ; `npm audit` pour détail. `npm audit fix --force` non appliqué (risque de casser).

## Licence

UNLICENSED (prototype).

## Déploiement réel (appliqué)

- **Code source** : GitHub `stxtxm/mmorpg` (`master`, PR obligatoire) + **copie source** sur NAS `/home/timo/dev/mmorpg`. **Rien ne tourne en local sur le NAS**, **juste le code** (pas de `node_modules`, `dist`, service `systemd`, port ouvert, `cloudflared`). Credentials Cloudflare hors repo.
- **Socket (serveur)** : **Cloudflare Worker + Durable Objects** `mmorpg-socket`, code `server/cloudflare/`, **`wss://mmorpg-socket.sitizstorm.workers.dev`**. Déployé automatiquement par `deploy-cloudflare.yml` après chaque fusion dans `master` (secret de dépôt `CLOUDFLARE_API_TOKEN`), ou à la main par `wrangler deploy` (auth CF locale, `~/.config/.wrangler`, **aucun secret dans le repo**). Même protocole que `server/` Node. **Aucun serveur local sur le NAS.**
- **Frontend** : **GitHub Pages** `https://stxtxm.github.io/mmorpg/` (déployé par le workflow `pages.yml` avec `actions/deploy-pages`, `https_enforced`), construit `VITE_WS_URL=wss://mmorpg-socket.sitizstorm.workers.dev`. `wss` + page HTTPS = **pas de mixed content**. Repo `origin` = `https://github.com/stxtxm/mmorpg.git`.
