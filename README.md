# MMORPG Web 3D — prototype simplifié & accessible

MMORPG navigateur **3D**, style **WoW mais plus simple & accessible** (moins de compétences, lisibilité, contrôles symétriques), **desktop clavier + mobile tactile**, livré en **PWA propre**.

> **Statut honnête.** Ceci est un **MMO-lite jouable**, pas un MMORPG complet : le squelette multijoueur temps réel + PWA est vérifié, et une **première boucle RPG** existe (village, PNJ, quêtes, mobs, inventaire, or, bots habitants). Persistance des joueurs, anti-triche, groupes/guilde et scaling restent à faire : voir [Roadmap](#roadmap) et [`docs/GAMEPLAY.md`](docs/GAMEPLAY.md).

## Stack

- **Client** : TypeScript + **Babylon.js** (`@babylonjs/core`, rendu PBR, WebGL2/WebGPU, perf, LOD/instancing ready) + **Vite**.
- **PWA** : `vite-plugin-pwa` (manifest, service worker, precache, `fullscreen`, icônes, mises à jour auto, hors-ligne shell).
- **Réseau** : **WebSocket** JSON, serveur **Node.js** + `ws`, **serveur autoritaire minimal** (tick 20 Hz, intégration déplacement, bornes monde, sanitisation). **Reconnexion automatique** (backoff 1→8 s) ; repli **solo temporaire** explicite si le serveur est injoignable, le client continue de retenter.
- **Monorepo** : npm workspaces (`client/`, `server/`).

### Pourquoi Babylon.js ?
Moteur 3D **complet & performant** (pas juste un renderer) : PBR, ombres, post-process, animations, physique (Havok/ammo/cannon), scene graph, inspector, **WebGPU**, **TypeScript natif**. Alternatives : Three.js (+Rapier, plus léger mais à assembler), PlayCanvas (moteur + éditeur web), Godot 4 web/WASM. Voir historique.

## Lancer

Prérequis : **Node 22+**, npm. Dossier vide, pas besoin de git.

```bash
npm install          # installe client + serveur (workspaces)
npm run gen:icons    # (ré)génère les icônes PWA dans client/public/icons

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
- Serveur : `PORT` (défaut `2567`).

## Contrôles

**Desktop clavier** (symétriques, **remappables** dans `client/src/input.ts` → `DEFAULT_KEYMAP`, pas de timing serré) :

- Déplacer : **Z Q S D** (AZERTY, France) ou **flèches**. (WASD retiré.) Matching `event.key` (AZERTY-safe), remappable.
- Compétence : **Espace** / **Entrée** (attaque de base) · **E** (compétence) · **F** (esquive).
- Vie du village : **T** parler au PNJ le plus proche · **J** journal de quêtes / sac · **C** chat.
- Focus clavier visible ; zoom navigateur **non** bloqué.

**Mobile tactile** (PWA, `touch-action:none` sur le canvas seul) :

- **Joystick virtuel** gauche (pointer events, capture, reset), **boutons d'action** droit (attaque, compétence, esquive), bouton contextuel « Parler », journal/sac, chat, cibles **≥44px**, safe-area (`env()`), plein écran.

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
  input.ts     InputManager clavier (AZERTY/QWERTY) + tactile, remappable (déplacement, capacités, parler/journal/chat)
  hud.ts       HUD accessible + joystick/boutons + journal, dialogue PNJ, sac, chat, notifications
  entities.ts  rendu des mobs (sangliers) et des PNJ (personnages 3D + marqueurs de quête)
  protocol.ts  types protocole WS
server/src/
  index.ts     WS + HTTP (rapport des bots), tick autoritaire, joueurs, bots, quêtes, mobs
  gameplay.ts  contenu RPG (objets, PNJ, quêtes, boutique, potions) + règles pures
  mobs.ts      apparition autour du village + IA des mobs + butin
  bots.ts      IA des bots habitants + audit du monde (QA)
  combat.ts    combat pur (capacités, critiques, XP, boss)
  protocol.ts  types protocole WS (miroir)
  ratelimit.ts limiteur anti-spam
client/public/icons/  PWA (générées par scripts/gen-icons.mjs, sans dépendance)
scripts/gen-icons.mjs générateur PNG (zlib natif)
```

**Protocole WS (JSON).** Client→serveur : `hello{name}`, `input{dx,dz,seq}`, `attack{ability}`, `quest{action,id,npc}`, `use{item}`, `shop{action,item,npc}`, `chat{text}`, `ping{ts}`.
Serveur→client : `welcome{id,players,worldRadius,speed,serverTime,catalog,me,mobs}`, `join`, `leave`, `state{players,tick,serverTime,mobs}`, `damage{events}`, `progress{progress}`, `toast{kind,text}`, `chat{from,name,text,at}`, `pong`. État joueur : `{id,name,x,z,rot,hp,maxHp,level,xp,xpToNext,dead,respawnIn,bot?}`.
Déplacement : `dx,dz` normalisés, `SPEED=6`, `WORLD_RADIUS=50`, tick 20 Hz (mobs diffusés à 10 Hz). Contenu et autorité côté serveur : voir [`docs/GAMEPLAY.md`](docs/GAMEPLAY.md).

**Perf 3D.** `ScenePerformancePriority.Intermediate`, shadows 1024 (désactivées si reduced-motion), fog, `powerPreference:high-performance`, `adaptToDeviceRatio`, resize. *Piste* : code-splitting, imports profonds Babylon pour réduire le bundle (~7 Mo actuellement), KTX2/Basis, instancing, LOD, `engine.setHardwareScalingLevel` adaptatif.

## Roadmap (pour un vrai MMORPG)

1. **Combat simplifié serveur** : 1 classe, **2-3 compétences max**, cible large, portée claire, cooldowns doux, **dummy d'entraînement**, dégâts **validés serveur**, feedback clair + audio optionnel.
2. **Serveur autoritaire complet** : validation runtime (zod), anti-triche, rate-limit, reconnexion, **interpolation/prédiction client**, lag compensation.
3. **Persistance** : comptes, inventaire, progression, sauvegardes (SQLite→Postgres), sessions.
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
- **Combat** : `Espace` attaque · `E` compétence · `F` esquive (boutons tactiles + cooldowns dans le HUD) ; PV du joueur, dégâts flottants et **journal de combat** (5 derniers coups dans le HUD, historique complet dans le menu → Infos : auteur, cible, montant, capacité, critiques). Serveur autoritaire.
- **Boss** : attaques **télégraphiées** — zone au sol annoncée 0,75 s avant l'impact, résolue par le serveur (être dans la zone et pas en esquive au moment fatal). On évite au timing avec `F` ou en sortant de la zone, au lieu de seulement fuir. **Actif** (`BOSS_ENABLED=true`, Node et Cloudflare) : le Titan de la clairière apparaît dans le monde, peut être attaqué, et un nouveau boss de tier +1 apparaît après chaque victoire.
- **Village & RPG** : apparition **au centre du village**, 4 PNJ avec marqueurs de quête, journal de quêtes (fedex + chasse + collecte), dialogue PNJ, sac, or, boutique de potions, chat, montée de niveau avec PV max accrus et régénération hors combat.
- **Mobs** : harde de sangliers autour du village, **passifs tant qu'on ne les attaque pas**, riposte bornée (leash), jamais dans le village, butin + respawn. Serveur autoritaire, partagé entre joueurs.
- **Bots habitants** : joués par le serveur, visibles et jouables avec les humains, ils persistent côté Cloudflare (Durable Object) et publient leurs stats/anomalies (`/bots/report`). Pour rester dans le **quota gratuit** Cloudflare, la simulation s'arrête dès qu'aucun joueur n'est connecté et reprend par fenêtres cron bornées (3 min/h à 2 Hz) ; le rapport est une lecture passive.
- **Mort / réapparition** : à 0 PV le joueur passe K.O. (écran + compte à rebours), ne bouge plus et n'est plus ciblé par le boss ; il réapparaît 5 s plus tard à un autre endroit, PV pleins et brève invulnérabilité. Entièrement décidé par le serveur.
- **Perf** : une mesure réelle de 3 s est faite automatiquement à l'entrée dans le monde (et refaite si la fenêtre change de ≥ 35 % de pixels), puis à la demande via « Mesurer les FPS et adapter la qualité ». Le preset (basse/moyenne/haute) décide aussi de la **densité de rendu sur HiDPI** (`dprCap`). Le menu (Infos) affiche FPS, frame p95, taille d'écran, DPR, cœurs et renderer GPU.
- **Qualité adaptative** (activée par défaut, menu → Graphismes) : en jeu, le FPS glissant est surveillé 1×/s et la qualité est **allégée d'un cran** si l'appareil rate son palier (< 48 fps en haute, < 30 fps en moyenne, ou des à-coups au-delà du budget p95). Répit de 10 s après chaque changement, et pas de remontée automatique (remonter = menu ou bouton de mesure).
- **Rendu** : textures procédurales (sol, enduit, tuiles, bois, pierre), herbe/feuillage animés par le vent, ciel jour/nuit avec étoiles, lune et lanternes. **Aucun pass plein écran** (ni bloom ni `GlowLayer`) : les lueurs sont des halos ciblés sur les lanternes, torches, **fenêtres du village** (halo + éclat ambré) et **yeux du boss** (halo rougeoyant + éclat qui s'intensifient pendant le télégraphe et flashent à l'impact). Mesures et limites dans `docs/PERF_SYNC.md`.
- 4 vulnérabilités npm « moderate » signalées à l'install (transitives) ; `npm audit` pour détail. `npm audit fix --force` non appliqué (risque de casser).

## Licence

UNLICENSED (prototype).

## Déploiement réel (appliqué)

- **Code source** : GitHub `stxtxm/mmorpg` (`main`) + **copie source** sur NAS `/home/timo/dev/mmorpg`. **Rien ne tourne en local sur le NAS**, **juste le code** (pas de `node_modules`, `dist`, service `systemd`, port ouvert, `cloudflared`). Credentials Cloudflare hors repo.
- **Socket (serveur)** : **Cloudflare Worker + Durable Objects** `mmorpg-socket`, code `server/cloudflare/`, **`wss://mmorpg-socket.sitizstorm.workers.dev`**. Déployé `wrangler deploy` (auth CF sur NAS, `~/.config/.wrangler`, **aucun secret dans le repo**). Même protocole que `server/` Node. **Aucun serveur local sur le NAS.**
- **Frontend** : **GitHub Pages** `https://stxtxm.github.io/mmorpg/` (branche `gh-pages`, `https_enforced`), construit `VITE_WS_URL=wss://mmorpg-socket.sitizstorm.workers.dev`. `wss` + page HTTPS = **pas de mixed content**. Repo `origin` = `https://github.com/stxtxm/mmorpg.git`.
