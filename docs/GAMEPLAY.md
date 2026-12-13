# Gameplay

Vue joueur des mécaniques implémentées. Tout est **décidé par le serveur** (autoritaire) ;
le client affiche, prédit son déplacement et envoie des intentions.

## Le village et l'apparition

- **Apparition TOUJOURS au centre du village** `(0, 0)` (et réapparition après une mort).
- Le village est une **zone sûre** (rayon 16) : les mobs n'y entrent jamais, même poursuivis.
- Habitants (PNJ) : **Maire Aldric**, **Mira la marchande**, **Rowan le chasseur**, **Bruni la forgeronne**.
  Un marqueur flotte au-dessus d'eux : `!` = quête disponible, `?` = quête à rendre.
- **Garde Tomas**, éclaireur à l'avant-poste du Bois des Ombres, **Ysolde l'ermite** dans les Landes de Brume
  et **Cael la guetteuse** aux Falaises du Sud : chaque zone avancée a son PNJ et ses quêtes.

## Zones, exploration et carte

Le monde (±100 m) est découpé en **quatre zones aux contours propres** (polygones, pas des anneaux).
Chaque zone ne contient que les monstres et les quêtes de sa fourchette ; le serveur fait foi.

| Zone | Niveaux | Contour | Habitants |
|---|---|---|---|
| Lisière de Clairière | 1 à 3 | à l'est du village | 18 sangliers des bois |
| Bois des Ombres | 4 à 7 | au nord-ouest | 12 loups gris, 8 ours bruns |
| Landes de Brume | 6 à 9 | à l'ouest | 10 loups de brume, 6 ours bruns |
| Falaises du Sud | 8 à 10 | au sud | 8 harfangs, 8 ours des falaises |

### Exploration et déverrouillage

- **La Lisière est ouverte dès l'arrivée** ; les autres zones se **méritent** : il faut explorer
  **50 % de la zone précédente** de la chaîne `Lisière → Bois des Ombres → Landes → Falaises`
  pour que la suivante s'ouvre (décidé par le serveur).
- Le déplacement est **grillé serveur ET client** : dans une zone verrouillée, on glisse le long
  de la frontière au lieu de la franchir (prédiction et réconciliation utilisent la même règle).
- Chaque débloquage affiche un message « Nouvelle zone : … » et met la carte à jour.
- La progression d'exploration fait partie du **profil sauvegardé côté serveur** (jeton du
  personnage, voir « Sauvegarde du personnage ») : elle survit à la reconnexion.

### Carte du monde

- Touche **M** (ou bouton 🗺 en haut à droite sur mobile). Elle montre les zones tracées en polygones
  (hachurées quand verrouillées, surlignée quand c'est la votre), le village, les PNJ (losanges),
  les monstres vivants **proches de vous** (points rouges : le serveur n'envoie que les créatures de votre
  voisinage, ~50 unités) et votre position (point blanc).
- Sous la carte : la zone où vous êtes (en direct) et une fiche par zone (niveaux, monstres, quêtes).
- Les mobs ne s'approchent **jamais** du village (zone sûre, rayon 16).

## Contrôles

**Desktop** (remappables dans le menu → Commandes) :
- Se déplacer : **Z Q S D** (AZERTY) ou flèches.
- **Espace** attaque de base · **E** compétence · **F** esquive (i-frames).
- **T** parler au PNJ le plus proche · **J** journal de quêtes / sac · **M** carte · **C** chat · **Échap** menu.

**Mobile** (PWA, boutons ≥ 44 px, safe-area) :
- Joystick de déplacement à gauche, boutons de compétence à droite.
- Bouton contextuel **« Parler à … »** quand un PNJ est proche.
- Boutons 🗺 (carte), 📜 (journal/sac), 💬 (chat), ☰ (menu), ⛶ (plein écran).
- Le journal, la carte et les dialogues s'ouvrent en **feuille plein écran** (bottom sheet).

## Les mobs

- **Sanglier des bois** : niveau 2, 36 PV, 7 dégâts. Lisière uniquement ; défense de sanglier (65 %), potion (8 %).
- **Loup gris** : niveau 4, 52 PV, 9 dégâts. Chasse en meute dans le Bois des Ombres ; croc de loup (70 %).
- **Ours brun** : niveau 6, 84 PV, 13 dégâts. Solitaire (Bois des Ombres et Landes) ; croc de loup (30 %), potion (25 %).
- **Loup de brume** : niveau 7, 64 PV, 11 dégâts, rapide (Landes de Brume) ; essence de brume (55 %), croc de loup (50 %).
- **Harfang des falaises** : niveau 8, 74 PV, 12 dégâts, très rapide, longue portée de détection (Falaises) ; plume (70 %).
- **Ours des falaises** : niveau 9, 120 PV, 17 dégâts, solitaire et tenace (Falaises) ; griffe d'ours (60 %), potion (30 %).
- **Ils ne sont PAS agressifs tant qu'on ne les attaque pas.** Un coup reçu déclenche leur riposte.
- Une fois provoqué, le mob poursuit son attaquant, mord à portée (7 dégâts, 1,3 s), **puis rentre
  chez lui et se soigne** s'il dépasse son leash (10 à 14 selon l'espèce) ou si la cible se réfugie au village.
- À sa mort : **XP**, or et butin possible, puis **respawn** à son point d'origine après 12 à 24 s
  selon l'espèce. La harde reste donc dense.
- Les dégâts à un mob sont partagés en contribution : chaque participant reçoit l'XP et le crédit
  de quête ; le butin va au meilleur contributeur.

## Combat et progression

- 3 capacités : attaque (courte portée), compétence (portée + zone, cooldown long), esquive
  (invulnérabilité courte). Chaque capacité a **son propre cooldown** côté serveur.
- **PV max progressent avec le niveau** (`100 + 20 × (niveau − 1)`), montée de niveau = soin complet.
- **Régénération hors combat** : +3 PV/s après 6 s sans encaisser.
- **Mort** : K.O., plus de déplacement ni d'attaque, réapparition au centre du village 5 s plus tard
  avec PV pleins et brève invulnérabilité.
- **XP** : mobs, quêtes. `XP requise = 100 × niveau`.

## Quêtes

Journal limité à 6 quêtes actives. On accepte/rend les quêtes **en parlant au bon PNJ** (portée 4).

| Quête | Type | Donneur → Rendeur | Objectif | Niveau | Récompense |
|---|---|---|---|---|---|
| Bienvenue à Clairière-du-Vent | fedex | Aldric → Mira | Remettre la lettre | 1 | 40 XP, 8 or |
| Sangliers en pagaille | chasse | Rowan → Rowan | Vaincre 6 sangliers (lisière) | 1 | 90 XP, 12 or, potion |
| Les défenses du forgeron | collecte (débloquée par la précédente) | Bruni → Bruni | 4 défenses de sanglier | 1 | 120 XP, 18 or |
| La lame du village | fedex (débloquée par la précédente) | Bruni → Aldric | Remettre la lame | 1 | 150 XP, 25 or, potion |
| La meute des Ombres | chasse | Tomas → Tomas | Vaincre 6 loups gris | 4 | 200 XP, 20 or |
| Trophées de meute | collecte | Tomas → Tomas | 5 crocs de loup | 4 | 170 XP, 22 or |
| Le roi des Ombres | chasse (débloquée par La meute des Ombres) | Tomas → Tomas | Vaincre 4 ours bruns | 6 | 320 XP, 35 or, 2 potions |
| Les yeux pâles | chasse (débloquée par Le roi des Ombres) | Ysolde → Ysolde | Vaincre 6 loups de brume | 6 | 380 XP, 40 or, potion |
| La brume en flacon | collecte (débloquée par la précédente) | Ysolde → Ysolde | 4 essences de brume | 6 | 300 XP, 32 or |
| Les messagers du vent | chasse (débloquée par la précédente) | Cael → Cael | Vaincre 5 harfangs | 8 | 460 XP, 45 or, potion |
| Le repaire des vieux ours | chasse (débloquée par la précédente) | Cael → Cael | Vaincre 4 ours des falaises | 9 | 560 XP, 60 or, 2 potions |

**Quotidiennes** (renouvelées chaque jour à minuit UTC, selon le niveau) : tuer 3 sangliers (Rowan),
chasser 3 loups gris (Tomas, niv. 4), tuer 3 loups de brume (Ysolde, niv. 6), écarter 2 harfangs
(Cael, niv. 8), récupérer une défense de sanglier, remettre la lettre au maire.

- Les objectifs `kill` sont suivis par le serveur ; les objectifs `collect`/`deliver` comptent
  l'inventaire réel (l'objet est consommé au rendu).
- Une quête acceptée peut être abandonnée (les objets de départ sont retirés) ; elle redevient disponible.

## Inventaire, or, boutique, potions

- **Sac** dans le journal (onglet Sac) : objets, descriptions, utilisation.
- **Or** gagné sur les mobs et les quêtes ; affiché dans le HUD et le journal.
- **Mira** vend des **potions de soin** (12 or) : rendent 40 PV (plafonné aux PV max).

## Chat et bots habitants

- **Chat** (fil en haut à gauche, champ en bas) : 140 caractères max, anti-spam 1 msg/s, assaini serveur.
- **Bots habitants** (`Bot-Aria`, `Bot-Borin`, …) joués par le serveur : ils apparaissent comme des
  joueurs normaux, chassent, font les quêtes, montent en niveau, achètent, parlent parfois.
  - Côté Cloudflare (prod), leur état est **persisté dans le Durable Object** : ils reprennent leur
    progression après un réveil. Ils jouent en continu : à 20 Hz quand un joueur est connecté,
    à 0,5 Hz sinon (une décision toutes les 0,5 s de jeu), ce qui tient dans le **quota gratuit**.
  - Côté Node, leur progression est sauvegardée si `DATA_DIR` est défini ; sinon ils vivent tant
    que le serveur tourne.
  - Leur rapport est disponible à la demande : `GET /bots/report` sur le serveur Node,
    `https://mmorpg-socket.sitizstorm.workers.dev/bots/report` côté Cloudflare. Cette lecture est
    **passive** : elle ne réveille pas la simulation.

## Sauvegarde du personnage

- Chaque emplacement de personnage reçoit un **jeton secret** aléatoire, gardé dans le navigateur
  (`localStorage`) et envoyé au serveur à l'entrée dans le monde.
- Le serveur y rattache niveau, XP, PV, or, objets, quêtes, exploration et position : on les
  retrouve à la reconnexion, après un redémarrage du serveur ou un déploiement.
- Un personnage ne joue que dans **une fenêtre à la fois** : l'ouvrir ailleurs ferme l'ancienne
  session (« Connecté ailleurs »), qui ne se reconnecte pas toute seule.
- Supprimer le personnage (ou vider les données du site) oublie le jeton : le suivant repart de zéro.

## Boss

Le **boss est désactivé** (décision du propriétaire ; `BOSS_ENABLED = false` dans
`server/src/server.ts` et `server/cloudflare/src/index.ts`). Son code reste dans le moteur, testé :
le Titan de la clairière peut être ciblé et attaqué (`attack{ability:'boss'}`, dégâts décidés côté
serveur) ; à sa mort, un événement `bossDefeated` est diffusé puis un boss de tier +1 apparaît.
Repasser le drapeau à `true` puis redéployer le réactive.

## Limites connues

- Pas de collision avec les bâtiments (on peut les traverser) : les positions restent bornées au monde.
- Pas de comptes : la sauvegarde tient au jeton gardé par le navigateur (pas de récupération ni de
  changement d'appareil).
- Quatre zones de chasse et six types de monstres ; le monde fait ±100 m. La découverte des zones
  verrouillées se limite à la chaîne d'exploration (pas de raccourci).
- Côté Node, rien n'est sauvegardé entre deux lancements du serveur sans `DATA_DIR`.
- Pas d'anti-triche avancé, pas de groupes/guilde/économie entre joueurs.
- Rendus et ressenti non mesurés dans un navigateur ici (tests automatisés + build seulement).
