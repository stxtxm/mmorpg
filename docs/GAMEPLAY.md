# Gameplay

Vue joueur des règles en vigueur. Tout est **décidé par le serveur** (autoritaire) ; le client
affiche, prédit son déplacement et envoie des intentions. Les nombres viennent du code
(`server/src/combat.ts`, `mobs.ts`, `gameplay.ts`) ; l'équilibrage est mesuré par simulation
(dernière section).

## Le village et l'apparition

- Apparition et réapparition **au centre du village** `(0, 0)`. Le village est une **zone sûre**
  (rayon 16) : les monstres n'y entrent jamais, même en poursuite, et on ne peut pas s'y battre.
- Au village : **Maire Aldric**, **Mira la marchande**, **Rowan le chasseur**, **Bruni la
  forgeronne**, **Edda la crieuse** et **Sylvie la jardinière**. Un marqueur flotte au-dessus des PNJ : `!` = quête
  disponible, `?` = quête à rendre. Chaque PNJ proche porte aussi une **étiquette** (nom, rôle)
  dessinée par-dessus le décor dans le HUD : même derrière une maison, on le repère et on sait à
  qui parler. Mira se tient sur le bord de la place, près de son étal, bien dégagée.
- Un avant-poste par zone : **Perrin l'éclaireur** (Lisière), **Garde Tomas** (Bois des Ombres),
  **Ysolde l'ermite** (Landes), **Cael la guetteuse** (Falaises), **Maëlle la passeuse** (Marais)
  et **Halvard le veilleur** (Crêtes).

## Zones, exploration et carte

Le monde (±100 m) compte **six zones aux contours propres** (polygones). Chaque zone n'héberge que
des monstres et des quêtes de sa fourchette de niveaux.

**Points cardinaux** : nord en haut, sur la carte comme dans la vue ; `+X` est à l'**ouest** (à
gauche de l'écran) et `+Z` au **sud** (en bas).

| Zone | Niveaux | Où | Monstres (harde de base) |
|---|---|---|---|
| Lisière de Clairière | 1 à 3 | à l'ouest du village | 18 sangliers des bois, le Vieux Solitaire |
| Bois des Ombres | 4 à 7 | au nord-est | 12 loups gris, 8 ours bruns, Croc-Noir |
| Landes de Brume | 6 à 9 | à l'est | 10 loups de brume, 6 ours bruns, Œil-Pâle |
| Falaises du Sud | 8 à 10 | au sud-est | 8 harfangs, 8 ours des falaises, le Patriarche |
| Marais du Couchant | 10 à 13 | au sud-ouest | 14 vipères des roseaux, 10 tortues des vases, la Vieille Écaille |
| Crêtes de Givre | 13 à 16 | au nord-ouest | 14 lynx des neiges, 10 cerfs de givre, Griffe-Blanche |

### Exploration et déverrouillage

- **La Lisière est ouverte dès l'arrivée** ; chaque zone suivante s'ouvre quand on a exploré
  **50 %** de la précédente : `Lisière → Bois des Ombres → Landes → Falaises → Marais → Crêtes`.
- Le déplacement est **grillé serveur ET client** : dans une zone verrouillée, on glisse le long
  de la frontière au lieu de la franchir (prédiction et réconciliation utilisent la même règle).
- Chaque déverrouillage affiche « Nouvelle zone : … » et met la carte à jour. L'exploration fait
  partie du profil sauvegardé.

### Carte du monde

- Touche **M** (ou bouton 🗺 en haut à droite sur mobile). Elle montre les zones (hachurées quand
  verrouillées, surlignée quand c'est la vôtre), le village, les PNJ (losanges), les monstres
  vivants **proches de vous** (points rouges : le serveur n'envoie que les créatures de votre
  voisinage, ~50 unités), les **passages de terrain** (losanges verts ouverts, gris pointillés
  verrouillés, avec leur nom et l'état « Passage vers … — ouvert / verrouillé ») et votre position
  (point blanc).
- Sous la carte : la zone où vous êtes (en direct) et une fiche par zone (niveaux, monstres, quêtes).
- **Passages de terrain** : cinq raccourcis fixes et **bidirectionnels** relient deux zones
  voisines de la chaîne (`Lisière ↔ Bois des Ombres`, `Bois ↔ Landes`, `Landes ↔ Falaises`,
  `Falaises ↔ Marais`, `Marais ↔ Crêtes`). Chaque extrémité est signalée dans le monde par un
  **cairn**, une **corde** ou des **poteaux** (et sur la carte par un losange libellé). À portée
  (4 u), le bouton contextuel affiche **« Franchir le passage »** (touche **T** au clavier, jamais
  prioritaire sur un PNJ). Le serveur démarre une **canalisation de 1,5 s** : être mort, un combat
  récent (5 s, même règle que la pierre de rappel), une destination **verrouillée** ou le cooldown
  de téléportation la refusent ; un déplacement, un dégât reçu, la mort ou un nouvel usage
  l'annulent sans pénalité. À l'issue, le joueur est téléporté au point jumeau (vitesse à zéro,
  poursuites lâchées, cooldown partagé de 3 s avec waypoints et pierre de rappel), sans consommer
  d'objet, d'or ni d'XP. **Un passage ne déverrouille jamais de zone** : la destination doit déjà
  être ouverte par l'exploration.

## Contrôles

**Desktop** (remappables dans le menu → Commandes) :
- Se déplacer : **Z Q S D** (AZERTY) ou flèches.
- **Espace** attaque de base · **E** compétence · **F** esquive (i-frames) · **R** potion rapide.
- **T** parler au PNJ le plus proche ou franchir un passage · **J** journal de quêtes / sac · **M** carte · **H** foyer · **C** chat · **Échap** menu.

**Mobile** (PWA, boutons ≥ 44 px, safe-area) :
- Joystick de déplacement à gauche, boutons de compétence et de potion à droite.
- Bouton contextuel **« Parler à … »** quand un PNJ est proche, ou **« Franchir le passage »** près d'une entrée.
- Boutons 🗺 (carte), 📜 (journal/sac), 💬 (chat), ☰ (menu), ⛶ (plein écran) ; bouton 🏠 **Foyer** contextuel dans l'enceinte du village.
- Le journal, la carte et les dialogues s'ouvrent en **feuille plein écran** (bottom sheet).

**Dans le HUD** (bureau et mobile) :
- **Potion rapide** (🧪, touche R) : boit la potion du sac dont le soin est le plus proche des PV
  manquants. Le bouton affiche le nombre de potions et le délai commun ; il est grisé sans potion ou
  pendant le délai, comme « Utiliser » dans le sac (« Prête dans 9 s »).
- La feuille d'un PNJ regroupe ce qu'il propose : quêtes, boutique et **revente** du butin
  (marchandes : « Vendre 1 », « Tout vendre » confirmé par un second appui, car les matériaux de forge ne se rachètent pas), **forge** (Bruni : palier actuel et suivant, coût
  possédé / requis), **contrats du jour** (Edda, avec le délai avant les suivants). Un bouton
  impossible reste visible, grisé, avec la raison que le serveur opposerait (« Niveau 5 requis »).
- Au niveau maximal, la barre d'XP indique « Niveau max ».

## Monstres

| Monstre | Niv. | PV | Dégâts / cadence | Vitesse | Comportement | XP | Or | Butin | Réapparition |
|---|---|---|---|---|---|---|---|---|---|
| Sanglier des bois | 2 | 120 | 1 / 1,3 s | 3,1 | passif | 20 | 1-3 | défense de sanglier (65 %) | 12 s |
| **Vieux Solitaire** | 3 | 330 | 11 / 1,5 s | 3 | élite, passif | 70 | 8-14 | 3 défenses, potion de soin | 90 s |
| Loup gris | 4 | 187 | 8 / 1,2 s | 4,2 | passif | 34 | 2-5 | croc de loup (81 %) | 14 s |
| Ours brun | 6 | 260 | 13 / 1,6 s | 2,9 | passif | 58 | 4-8 | croc de loup (30 %) | 22 s |
| **Croc-Noir, alpha de la meute** | 7 | 520 | 13 / 1,3 s | 4,4 | élite, passif, meute (5 u) | 140 | 16-26 | 4 crocs, 2 potions de soin | 120 s |
| Loup de brume | 7 | 230 | 11 / 1,15 s | 6,2 | passif, meute (2 u) | 46 | 3-6 | essence de brume (55 %), croc de loup (25 %) | 15 s |
| **Œil-Pâle** | 9 | 700 | 17 / 1,2 s | 6,2 | élite, passif | 170 | 20-32 | 4 essences, grande potion | 150 s |
| Harfang des falaises | 8 | 250 | 7 / 1,1 s | 6,2 | passif, meute (4 u) | 54 | 3-7 | plume de harfang (70 %) | 16 s |
| Ours des falaises | 9 | 350 | 13 / 1,7 s | 3 | passif | 76 | 5-9 | griffe d'ours (60 %) | 24 s |
| **Patriarche des falaises** | 10 | 900 | 14 / 1,7 s | 3,1 | élite, passif | 230 | 26-40 | 4 griffes, grande potion | 150 s |
| Vipère des roseaux | 11 | 330 | 13 / 1 s | 6,2 | **attaque à vue** (4,5 u) | 68 | 6-10 | écaille de vipère (65 %) | 16 s |
| Tortue des vases | 12 | 480 | 20 / 1,8 s | 2,4 | passif | 96 | 8-13 | plaque de carapace (60 %) | 24 s |
| **La Vieille Écaille** | 13 | 1 200 | 25 / 1,8 s | 2,6 | élite, passif | 290 | 36-54 | 4 plaques, 2 écailles, 2 grandes potions | 180 s |
| Lynx des neiges | 14 | 420 | 13 / 1,1 s | 6,4 | **attaque à vue** (4,5 u), meute (2 u) | 84 | 8-13 | fourrure de givre (65 %) | 16 s |
| Cerf de givre | 15 | 540 | 18 / 1,7 s | 5 | passif | 112 | 10-16 | bois de cerf givré (60 %) | 24 s |
| **Griffe-Blanche** | 16 | 1 300 | 26 / 1,3 s | 6,4 | élite, passif | 340 | 44-66 | 4 fourrures, 2 bois de cerf, 2 grandes potions | 180 s |

- **Passifs tant qu'on ne les attaque pas**, élites compris. Seuls les deux prédateurs des zones de
  fin, la vipère des roseaux et le lynx des neiges, attaquent à vue un joueur à moins de 4,5 u **qui
  se déplace**, s'il a moins de 3 niveaux d'avance sur eux et s'il est hors du village : immobile,
  on se repose ou on écrit sans être attaqué.
- **Meute** : frapper au repos un monstre doté d'un rayon de meute (loups, Croc-Noir, harfangs, lynx) réveille
  ses congénères au repos dans ce rayon.
- Provoqué, un monstre poursuit le dernier joueur qui l'a frappé et mord à portée. Il **rentre chez
  lui et se soigne** s'il s'éloigne trop de son point d'apparition (laisse de 9 à 14 u) ou si sa
  cible se réfugie au village. À 6,2 u/s et plus, il court aussi vite que le joueur (6 u/s) : on
  sème un ours, pas un loup de brume.
- **Élites** (un par zone, nom en évidence) : 2,5 fois les PV d'un monstre ordinaire, butin garanti,
  réapparition lente. Ce sont les seuls monstres qui lâchent des potions.
- **Densité** : la harde suit la population. Toutes les 10 s, chaque zone vise **2,5 monstres
  ordinaires par joueur présent**, jamais moins que sa harde de base ni plus d'un monstre pour
  25 u² ; au plafond, la réapparition accélère jusqu'à 3 fois. Les monstres ajoutés repartent quand
  la zone se vide (au repos, à pleine vie, loin des joueurs). Jamais d'élite ajouté. Capacité du
  monde : Lisière 24, Bois 70, Landes 70, Falaises 38, Marais 91, Crêtes 94, soit 387 monstres
  ordinaires au plus (environ 150 chasseurs au rythme du solo, 390 en régime saturé).

## Combat

- 3 capacités, chacune avec son délai côté serveur : **attaque** (portée 2,8 u, 0,45 s, 10 dégâts),
  **compétence** (portée 4,5 u, zone de 2,2 u, 4 s, 22 dégâts), **esquive** (invulnérable 0,45 s,
  1,5 s). Dégâts × `(1 + 0,04 × (niveau − 1))` × bonus d'arme ; critique 15 % à ×1,6.
- **Ciblage** : `attack{ability, target?}`. Le serveur frappe `target` s'il est vivant et à portée,
  sinon le monstre à portée **déjà en combat avec vous**, sinon le plus proche.
- **Attaque de base en balayage** : la cible principale prend plein dégât, les monstres vivants dans
  **1,8 u autour d'elle** en prennent **50 %** — frapper une harde, c'est plus rapide. En duel
  (personne d'autre dans le rayon), rien ne change.
- **Compétence en zone** : touche la cible et, à 3,1 u autour d'**elle**, **tous** les monstres
  vivants, au repos comme en combat. Côté client, chaque monstre touché réagit (flash, nombres
  flottants, recul visuel).
- **Combat à plusieurs** (partage par contribution) : à la mort d'un monstre, chaque joueur dont la
  part des dégâts atteint `min(10 %, 0,5 ÷ n)` reçoit `XP du monstre × part des dégâts ×
  (1 + 0,10 × min(3, n − 1))` (seul : tout ; à deux : 55 % chacun ; +30 % au plus), sa part de l'or
  au prorata (la somme est conservée) et le crédit de quête ; le butin va à un seul, tiré au sort
  selon les dégâts.

## Progression, soins et mort

- **XP pour passer du niveau n au suivant : 100 × n²**. **Niveau maximal : 16**, la fin du contenu
  (124 000 XP cumulés ; le niveau 10 en demande 28 500) ; l'XP y reste à 0.
- **Monstres « gris »** : l'XP d'un monstre dépend de l'écart (vous − monstre) : 100 % jusqu'à +2,
  75 % à +3, 50 % à +4, 25 % à +5, rien à partir de +6. L'XP des quêtes n'est jamais réduite.
- **PV max** : `100 + 20 × (niveau − 1)` + bonus d'armure ; une montée de niveau soigne complètement.
- **Régénération** : 6 % des PV max par seconde, après 5 s sans dégât subi **ni monstre à vos
  trousses** (on ne se soigne pas en promenant un ours).
- **Potions** : potion de soin 40 PV, grande potion 120 PV, **délai commun de 15 s** (conservé à la
  reconnexion). Hors élites et quêtes, elles s'achètent.
- **Pierre de rappel** : consommable acheté chez les marchandes, utilisable depuis le sac. Démarre une
  **canalisation de 3 s** ; tout dégât reçu, tout déplacement, la mort ou une nouvelle utilisation
  l'annule sans consommer la pierre. Refusée au village, en étant mort ou dans les 5 s après un
  dégât ou une poursuite. À l'issue : retour au centre du village, 1 pierre consommée, poursuites lâchées.
- **Waypoints rapides** : la carte (M) affiche une pastille dorée cliquable au centre de chaque zone
  **explorée à 50 %** (ainsi que le bouton « Se téléporter » de sa fiche). Le clic téléporte au centre
  de la zone, lâche les poursuites et marque l'arrivée explorée. Cooldown commun de **3 s** avec la
  pierre de rappel après chaque téléportation (ni waypoint ni rappel pendant ce délai). L'état des
  waypoints est déduit de l'exploration (aucune persistance dédiée) et transite par le journal de
  collection déjà envoyé au client ; la demande passe par le message `use` existant (`waypoint:<zone>`).
- **Passages de terrain** : cinq raccourcis de traverse, un par frontière de la chaîne, signalés
  aux deux bouts par un décor (cairn, corde ou poteaux) et sur la carte. Canalisation de 1,5 s,
  refus et annulations identiques à la pierre de rappel (combat récent de 5 s), plus destination
  verrouillée refusée ; cooldown de téléportation commun de 3 s. Sans objet, or ni XP consommé, et
  sans jamais déverrouiller de zone ; la demande passe par `use` (`shortcut:<id>`).
- **Mort** : K.O., plus de déplacement ni d'attaque, plus ciblé ; réapparition au centre du village
  5 s plus tard, PV pleins, brève invulnérabilité. **Frais de réapparition** : `min(10 % de l'or
  porté, 10 × niveau)` (160 or au plus). On ne perd jamais d'XP ni d'objet.

## Quêtes

Journal limité à 6 quêtes actives. On accepte une quête auprès de son **donneur** et on la rend à
son **receveur** (portée 4 u) : le serveur vérifie la proximité de ces PNJ-là, quel que soit le PNJ
nommé par le client. Les objectifs « vaincre » sont suivis par le serveur ; « rapporter » et
« remettre » comptent l'inventaire réel (objets consommés au rendu). Une quête abandonnée retire ses
objets de départ et redevient disponible.

| Quête | PNJ (prise → remise) | Niv. | Après | Objectif | Récompense |
|---|---|---|---|---|---|
| Bienvenue à Clairière-du-Vent | Aldric → Mira | 1 | — | remettre la lettre cachetée | 15 XP, 8 or |
| La voix du village | Aldric → Edda | 1 | Bienvenue à Clairière-du-Vent | remettre la proclamation du maire | 15 XP, 8 or |
| Avis pour la lisière | Edda → Perrin | 2 | La voix du village | remettre l'avis d'Edda | 40 XP, 10 or |
| Un colis pour l'éclaireur | Mira → Perrin | 2 | Bienvenue à Clairière-du-Vent | remettre le colis de marchandises | 40 XP, 10 or |
| Sangliers en pagaille | Rowan | 1 | — | vaincre 6 sangliers | 90 XP, 12 or, potion de soin |
| Le rapport du chasseur | Rowan → Aldric | 1 | Sangliers en pagaille | remettre le rapport de chasse | 40 XP, 8 or |
| Un bon pour la forge | Aldric → Bruni | 1 | Bienvenue à Clairière-du-Vent, Le rapport du chasseur | remettre le bon de commande | 40 XP, 8 or |
| Un couteau pour Rowan | Bruni → Rowan | 1 | Un bon pour la forge | remettre le couteau aiguisé | 40 XP, 8 or |
| Les défenses du forgeron | Bruni | 1 | Sangliers en pagaille | rapporter 4 défenses de sanglier | 120 XP, 18 or |
| La lame du village | Bruni → Aldric | 1 | Les défenses du forgeron | remettre la lame du village | 150 XP, 25 or, potion de soin |
| Ordre pour les Bois des Ombres | Aldric → Tomas | 4 | La lame du village | remettre l'ordre du maire | 160 XP, 20 or |
| Tenir la lisière | Perrin | 2 | Sangliers en pagaille | vaincre 10 sangliers | 229 XP, 15 or, potion de soin |
| Le Vieux Solitaire | Perrin | 3 | Tenir la lisière | vaincre le Vieux Solitaire | 270 XP, 30 or, 2 potions de soin |
| Le rapport de l'éclaireur | Perrin → Aldric | 3 | Le Vieux Solitaire | remettre le rapport de Perrin | 90 XP, 15 or |
| Piquets pour la lisière | Perrin | 3 | Tenir la lisière | rapporter 6 défenses de sanglier | 162 XP, 20 or |
| La meute des Ombres | Tomas | 4 | — | vaincre 6 loups gris | 15 XP, 20 or |
| Renfort aux Bois des Ombres | Tomas | 4 | — | vaincre 8 loups gris | 245 XP, 20 or |
| Trophées de meute | Tomas | 4 | — | rapporter 5 crocs de loup | 290 XP, 22 or |
| Sentiers sûrs | Tomas | 5 | La meute des Ombres | vaincre 8 loups gris et 3 ours bruns | 450 XP, 30 or |
| Des crocs pour la forge | Bruni | 5 | La lame du village, Sentiers sûrs | rapporter 6 crocs de loup | 450 XP, 30 or |
| Le roi des Ombres | Tomas | 6 | La meute des Ombres | vaincre 4 ours bruns | 650 XP, 35 or, 2 potions de soin |
| Avertissement pour les Landes | Tomas → Ysolde | 6 | Le roi des Ombres | remettre l'avertissement scellé | 300 XP, 25 or |
| Croc-Noir | Tomas | 6 | Sentiers sûrs | vaincre Croc-Noir | 1 080 XP, 60 or, 2 potions de soin |
| Le rapport du garde | Tomas → Aldric | 6 | Croc-Noir | remettre le rapport du garde | 360 XP, 25 or |
| Les yeux pâles | Ysolde | 6 | Le roi des Ombres | vaincre 6 loups de brume | 650 XP, 40 or, potion de soin |
| La brume en flacon | Ysolde | 7 | Les yeux pâles | rapporter 4 essences de brume | 880 XP, 32 or |
| Un sachet pour Mira | Ysolde → Mira | 7 | La brume en flacon | remettre le sachet d'herbes | 490 XP, 30 or |
| Les grigris de Mira | Mira | 7 | Un colis pour l'éclaireur, La brume en flacon | rapporter 3 crocs de loup et 3 essences de brume | 880 XP, 40 or |
| Des essences pour la forge | Bruni | 7 | Des crocs pour la forge, La brume en flacon | rapporter 6 essences de brume | 880 XP, 40 or |
| Le baume d'Ysolde | Ysolde → Cael | 8 | La brume en flacon | remettre le baume d'Ysolde | 640 XP, 30 or, potion de soin |
| La veillée d'Ysolde | Ysolde | 7 | Les yeux pâles | vaincre 8 loups de brume et 4 ours bruns | 880 XP, 45 or, potion de soin |
| Œil-Pâle | Ysolde | 9 | La veillée d'Ysolde | vaincre Œil-Pâle | 1 756 XP, 100 or, 2 grandes potions |
| Le rapport de l'ermite | Ysolde → Aldric | 9 | Œil-Pâle | remettre le rapport d'Ysolde | 880 XP, 40 or |
| Les messagers du vent | Cael | 8 | La brume en flacon | vaincre 5 harfangs | 1 150 XP, 45 or, potion de soin |
| Des plumes pour les flèches | Cael | 8 | Les messagers du vent | rapporter 6 plumes de harfang | 1 150 XP, 45 or |
| Une commande de pointes pour Bruni | Cael → Bruni | 8 | Des plumes pour les flèches | remettre la commande de Cael | 640 XP, 30 or, potion de soin |
| Le repaire des vieux ours | Cael | 9 | Les messagers du vent | vaincre 4 ours des falaises | 551 XP, 60 or, 2 potions de soin |
| Gardiens des falaises | Cael | 9 | Les messagers du vent | vaincre 6 harfangs et 3 ours des falaises | 1 300 XP, 55 or, potion de soin |
| Le Patriarche | Cael | 9 | Le repaire des vieux ours | vaincre le Patriarche | 1 756 XP, 100 or, 2 grandes potions |
| Le rapport de la guetteuse | Cael → Aldric | 10 | Le Patriarche | remettre le rapport de Cael | 1 000 XP, 50 or |
| Griffes pour l'établi | Bruni | 9 | Des crocs pour la forge | rapporter 6 griffes d'ours | 1 150 XP, 45 or, grande potion |
| Avertissement pour le Marais | Cael → Maëlle | 10 | Le Patriarche | remettre l'avertissement de Cael | 1 000 XP, 40 or |
| Les eaux qui sifflent | Maëlle | 10 | Le repaire des vieux ours | vaincre 8 vipères des roseaux | 1 800 XP, 70 or, grande potion |
| Peaux de vipère | Maëlle | 10 | Les eaux qui sifflent | rapporter 6 écailles de vipère | 1 800 XP, 70 or |
| Les dos de pierre | Maëlle | 11 | Les eaux qui sifflent | vaincre 6 tortues des vases | 2 180 XP, 85 or, grande potion |
| Plaques pour le bac | Maëlle | 11 | Les dos de pierre | rapporter 6 plaques de carapace | 2 180 XP, 70 or |
| Des plaques pour la forge | Bruni | 11 | Griffes pour l'établi | rapporter 8 plaques de carapace | 2 180 XP, 70 or, grande potion |
| La Vieille Écaille | Maëlle | 12 | Les dos de pierre | vaincre la Vieille Écaille | 4 320 XP, 150 or, 2 grandes potions |
| Le rapport de la passeuse | Maëlle → Aldric | 12 | La Vieille Écaille | remettre le rapport de Maëlle | 1 690 XP, 70 or |
| Avertissement pour les Crêtes | Maëlle → Halvard | 13 | La Vieille Écaille | remettre l'avertissement de Maëlle | 1 690 XP, 55 or |
| Ombres blanches | Halvard | 13 | La Vieille Écaille | vaincre 8 lynx des neiges | 3 040 XP, 100 or, grande potion |
| Fourrures pour l'hiver | Halvard | 13 | Ombres blanches | rapporter 6 fourrures de givre | 3 040 XP, 100 or |
| Des fourrures pour la forge | Bruni | 13 | Des plaques pour la forge, Fourrures pour l'hiver | rapporter 8 fourrures de givre | 3 040 XP, 100 or, grande potion |
| Les seigneurs des crêtes | Halvard | 14 | Ombres blanches | vaincre 6 cerfs de givre | 3 530 XP, 115 or, grande potion |
| Des bois pour les lances | Halvard | 14 | Les seigneurs des crêtes | rapporter 6 bois de cerf givré | 3 530 XP, 100 or |
| Des bois pour la forge | Bruni | 14 | Des fourrures pour la forge, Des bois pour les lances | rapporter 6 bois de cerf givré | 3 530 XP, 100 or, grande potion |
| Griffe-Blanche | Halvard | 15 | Les seigneurs des crêtes | vaincre Griffe-Blanche | 6 750 XP, 200 or, 3 grandes potions |
| Le rapport du veilleur | Halvard → Aldric | 15 | Griffe-Blanche | remettre le rapport du veilleur | 2 250 XP, 150 or |
| La médaille des Crêtes | Aldric → Halvard | 15 | Le rapport du veilleur | remettre la médaille des Crêtes | 2 250 XP, 150 or |

Les 59 quêtes rapportent 72 194 XP, le tiers du chemin jusqu'au niveau 16. Règle pour le contenu
futur : quête ordinaire = 18 % de `xpToNext(niveau requis)`, quête d'élite = 30 %, livraison = 10 %
(les livraisons d’introduction du village « Bienvenue à Clairière-du-Vent » et « La voix du village »
sont à 15 XP après réglage par la simulation, les deux élites de niveau 9, Œil-Pâle et le Patriarche,
sont à 1 756 XP, « Le repaire des vieux ours » à 551 XP et « Renfort aux Bois des Ombres » à 245 XP).

« Un colis pour l'éclaireur » sert de transition : Mira, une fois « Bienvenue à Clairière-du-Vent »
rendue, envoie le joueur porter son colis à Perrin, l'avant-poste de la Lisière, et le guide ainsi
vers sa première zone de chasse. « Avis pour la lisière », proposée par Edda une fois « La voix du
village » rendue, renforce ce guidage village → Lisière en confiant à son tour un avis à porter à
Perrin.

### Contrats du jour

- **Edda la crieuse** propose chaque jour (UTC) **trois contrats au plus, un par genre** : chasse
  (vaincre 8 monstres de la zone), récolte (rapporter 5 butins de la zone), pli (porter un pli
  scellé au PNJ de l'avant-poste, qui le reçoit).
- Le contrat de chaque genre tourne chaque jour parmi les zones de votre tranche de niveau **déjà
  déverrouillées** : Lisière 1-4, Bois 4-7, Landes 6-9, Falaises 8-11, Marais 10-13, Crêtes 13-16.
  Un genre pris aujourd'hui n'est plus proposé, même après un changement de tranche.
- Récompense : 8 % de `xpToNext(niveau de la zone)` en XP (la moitié pour le pli, plus une potion)
  et `10 + 6 × niveau de la zone` en or : de 30 XP et 22 or (Lisière) à 1 570 XP et 94 or (Crêtes).
- À minuit UTC, les contrats de la veille (finis ou non) et le pli non remis sont retirés, et une
  nouvelle offre arrive. Au niveau maximal, ils rapportent encore l'or et les potions.

### Primes de chasse

- **Rowan le chasseur** propose une prime répétable, sans créneau quotidien et distincte des contrats
  d'Edda : une seule cible de chasse par prime, à rendre près de lui (portée 4 u).
- La cible tourne parmi les zones déjà déverrouillées dont la tranche de niveau correspond au joueur :
  Lisière 1-4 (6 sangliers), Bois 4-7 (8 loups gris), Landes 6-9 (8 loups de brume), Falaises 8-11
  (6 harfangs), Marais 10-13 (6 vipères des roseaux), Crêtes 13-16 (8 lynx des neiges).
- Une seule prime active à la fois ; seuls les monstres du type demandé font progresser le compteur,
  plafonné à la cible. La remise auprès de Rowan accorde une récompense unique : 6 % de
  `xpToNext(niveau de la zone)` en XP et `8 + 4 × niveau de la zone` en or (Lisière : 25 XP et 16 or ;
  Crêtes : 1 175 XP et 64 or), puis une nouvelle prime est disponible.
- Abandonner la prime la réinitialise sans récompense et impose 60 s avant d'en reprendre une (anti-abus).
  L'état (prime active, progression, délai) est conservé dans le profil à la reconnexion.
- L'interface reste dans le journal (carte de la prime active) et dans la feuille de Rowan (boutons
  « Accepter la prime », « Rendre la prime », « Abandonner la prime »), sans panneau HUD supplémentaire.

### Réputation d'Edda

- La réputation se gagne en jouant : **+1 par monstre tué**, **+5 par quête rendue**, **+3 par
  contrat du jour rendu**. Elle baisse de **1 point par jour d'inactivité** (plancher 0).
- Paliers : **25 pts** = potions 10 % moins chères chez Mira, Maëlle et Halvard (11 or et 36 or) ;
  **50 pts** = contrat bonus « Défi du jour » proposé par Edda ; **100 pts** = +5 % d'or sur les
  quêtes rendues ; **200 pts** = contrat quotidien exclusif « Compagnon d'Edda » et titre associé.
- Les contrats bonus s'ajoutent aux trois contrats ordinaires sans fermer leur genre ; ils se
  retirent comme les autres à minuit UTC. La réputation reste un état serveur en mémoire.
- Au palier 2 (25 points), Mira la marchande accueille le joueur en lui rappelant que ses
  potions coûtent 10 % moins cher chez elle ; c'est une ligne de dialogue sans autre effet.
- Edda la crieuse réagit aussi à la réputation : à 25 points elle rappelle qu'elle confie ses contrats
  aux habitués fiables du village, et à 50 points elle mentionne le Défi du jour réservé aux réguliers.

### Rencontres itinérantes : le colporteur égaré

- Un joueur humain resté **8 s hors du village, dans une zone sauvage nommée et sans combat**
  (ni dégât ni poursuite depuis 5 s) peut voir apparaître un **Colporteur égaré** à moins de
  3 u, jamais dans le village. Une seule rencontre active par joueur.
- Le bouton existant **« Parler »** / touche **T** ouvre le dialogue habituel et résout
  l'interaction une seule fois : **1 potion de soin** si le sac en compte moins de 2, sinon un
  **conseil de zone**. Aucun nouveau panneau ni QTE.
- Ignoré **45 s**, ou interrompu par un combat ou une mort, il disparaît sans récompense. Après
  un service, une expiration ou un combat, le joueur attend **120 s** avant une nouvelle rencontre.

## Économie : or, boutiques, revente, équipement

- L'or vient des monstres, des quêtes, des contrats et de la revente.
- **Mira** (village), **Maëlle** (Marais) et **Halvard** (Crêtes) vendent la potion de soin
  (12 or), la grande potion (40 or) et la pierre de rappel (30 or), et **rachètent le butin** :
  défense, croc 1 or · essence, plume, griffe 2 · écaille, plaque 3 · fourrure, bois de cerf 4 ·
  potion de soin 4 · grande potion 13 · pierre de rappel 10. Les objets de quête ne se vendent
  pas ; tout prix de rachat est inférieur au prix d'achat. Halvard tient le dépôt marchand des
  Crêtes de Givre : mêmes prix et même revente que les autres marchandes, sans nouveau barème.
- **Équipement** chez **Bruni la forgeronne** : deux emplacements, arme (bonus de dégâts) et armure
  (PV max), améliorés **palier par palier**, en or **et** en butin de la zone du palier. Pas d'objet
  à équiper ni à comparer : deux nombres dans le profil.

| Palier | Niveau | Arme | Matériaux | Armure | Matériaux | Or (chacune) |
|---|---|---|---|---|---|---|
| 1 | 2 | Épieu à défenses (+10 %) | 6 défenses de sanglier | Gilet de cuir de sanglier (+20 PV) | 6 défenses de sanglier | 40 |
| 2 | 5 | Lame à crocs (+20 %) | 20 crocs de loup | Brigandine de loup (+45 PV) | 20 crocs de loup | 220 |
| 3 | 8 | Lame de brume (+30 %) | 15 essences de brume, 8 griffes d'ours | Manteau de plumes (+75 PV) | 15 plumes de harfang, 8 griffes d'ours | 600 |
| 4 | 11 | Dard des tourbières (+40 %) | 30 écailles de vipère, 12 plaques de carapace | Cuirasse d'écailles (+110 PV) | 30 plaques de carapace, 12 écailles de vipère | 1 500 |
| 5 | 14 | Ramure de givre (+50 %) | 30 bois de cerf, 15 fourrures de givre | Pelisse de givre (+150 PV) | 30 fourrures de givre, 15 bois de cerf | 2 600 |

## Jardin de Clairière

Boucle quotidienne non combattante, ouverte à **Sylvie la jardinière** (dans l'enceinte du village) et
résumée dans l'onglet **Collection** du journal. Tout passe par sa fiche PNJ et l'Herbier : aucun
nouveau panneau HUD, aucun clic de précision.

- **Une parcelle unique** : on achète une graine en or, on la plante ; elle reste « pousse encore »
  jusqu'au **minuit UTC suivant** (`dayIndex(now)`), puis passe « prête à récolter ». Une seule
  culture par jour UTC, une seule récolte : les refus sont explicites (« Pas de graine », « Déjà
  planté aujourd'hui », « Pas encore prête — récolte demain à minuit UTC », « Récolte déjà faite
  aujourd'hui », « Approche-toi de Sylvie »).
- **Herbier des six zones** : récolter une fleur l'enregistre dans l'Herbier (`n/6`, badge à 6/6).
  Les fleurs sont **invendables**, sans soin, XP, or ni bonus de combat ; aucune statistique n'est
  accordée et `collectionPercent` reste inchangé.
- **Déblocage par panier** : la **graine de prairie** (Lisière, 25 or) est disponible d'emblée ;
  les cinq autres variétés se débloquent une fois en apportant un panier de butins de leur zone
  (consommé une seule fois, la variété reste débloquée), puis leur graine s'achète en or.

| Variété | Graine (or) | Panier de déblocage |
|---|---|---|
| Prairie (Lisière) | 25 | — |
| Bois (Bois des Ombres) | 35 | 5 crocs de loup |
| Landes (Landes de Brume) | 45 | 5 essences de brume |
| Falaises (Falaises du Sud) | 60 | 5 plumes de harfang, 5 griffes d'ours |
| Marais (Marais du Couchant) | 80 | 5 écailles de vipère, 5 plaques de carapace |
| Crêtes (Crêtes de Givre) | 100 | 5 fourrures de givre, 5 bois de cerf |

Mûrissement calculé paresseusement avec l'horloge serveur : aucun tick, alarme ni écriture
périodique supplémentaire, y compris sur le Worker Cloudflare.

## Foyer personnel

- Depuis le village (bouton 🏠 contextuel), le menu (Échap → « Aménager le Foyer ») ou la touche **H** (desktop), le joueur ouvre la feuille **Foyer** : 4 pièces progressives (halte, atelier, salle des trophées, jardin) et 12 meubles/trophées, payés en or et en butin du monde (défenses, crocs, essences, plumes, griffes, écailles, plaques, fourrures, bois de cerf, potions). Chaque élément a un prérequis simple : niveau, pièce précédente ou palier de découvertes de collection.
- Construction **atomique et autoritaire** via le message `use` existant (`foyer:build:<id>`) : le serveur vérifie niveau, prérequis, or et quantités, puis débite tout ou refuse sans rien modifier (« Niveau 14 requis », « Déjà construit », matériaux manquants). Aucun bonus de PV, dégâts, XP ni vitesse : c'est un puits d'or et de butin purement décoratif.
- L'état (`rooms` et `furniture`) vit dans le profil sauvegardé (jeton) et survit à la reconnexion, au redémarrage et au redéploiement ; un ancien profil sans foyer démarre vide. Les bots ignorent le foyer (politique et simulation inchangées). Les trophées affichent les compteurs déjà connus (élites vaincues, quêtes rendues, zones explorées, découvertes de collection).

## Chat et bots habitants

- **Chat** (fil en haut à gauche, champ en bas) : 140 caractères max, anti-spam 1 msg/s, assaini serveur.
- **Bots habitants** (`Bot-Aria`, `Bot-Borin`, …) joués par le serveur : ils apparaissent comme des
  joueurs normaux et jouent par les mêmes règles que les humains.
  - Côté Cloudflare (prod), leur état est **persisté dans le Durable Object** : ils reprennent leur
    progression après un réveil. Ils jouent en continu : à 20 Hz quand un joueur est connecté,
    à 0,5 Hz sinon (une décision toutes les 0,5 s de jeu), ce qui tient dans le **quota gratuit**.
  - Côté Node, leur progression est sauvegardée si `DATA_DIR` est défini ; sinon ils vivent tant
    que le serveur tourne.
  - Leur rapport est disponible à la demande : `GET /bots/report` sur le serveur Node,
    `https://mmorpg-socket.sitizstorm.workers.dev/bots/report` côté Cloudflare. Cette lecture est
    **passive** : elle ne réveille pas la simulation. Il contient la télémétrie d'équilibrage
    (champ `balance`, mêmes indicateurs que la simulation).
- Ils jouent la **politique du bot de référence**, figée (`server/src/bots.ts`) : le taux de mort
  dépend autant de la prudence du bot que du jeu, on règle donc le jeu, jamais le bot.
  - attaqué, il riposte avant toute course ; sous 20 % des PV, il boit une potion si elle est
    prête, sinon il finit le combat : **il ne fuit jamais** ;
  - hors combat, il se repose sous 50 % des PV et repart à 85 % ;
  - courses : il revend le surplus (garde les objectifs de collecte et les matériaux des deux
    prochains paliers), améliore son équipement, refait le plein de potions (sous 2, jusqu'à 5 ;
    grandes potions dès le niveau 8) ;
  - il prend et rend les quêtes et les contrats du jour, chasse les monstres de son niveau (−2 à
    +1), objectifs de quête et matériaux du prochain palier d'abord ; un élite seulement pour sa
    quête, quand il ne reste que lui, reposé et avec deux potions, et pas avant 30 min après un
    échec ; tant que la zone suivante est verrouillée, il explore la précédente ;
  - **renaissance** : quand il a tout fini (niveau 16, quêtes, équipement au palier 5), il repart du
    niveau 1 comme un nouveau personnage, en production aussi. Un bot au plafond ne mesurerait plus
    rien.

## Équilibrage : simulation et fourchettes

L'équilibrage se mesure **hors production**, par simulation : `npm run sim` (`server/src/sim.ts`) joue le
**vrai moteur** (`GameEngine`, mêmes règles qu'en jeu) avec ses bots de référence, à pas fixe de 50 ms,
horloge et hasard semés, sans réseau. Ses bots décident à chaque pas, comme un joueur qui frappe dès la
recharge ; en jeu, ils ne décident qu'un tick sur quatre pour ménager le CPU (docs/ARCHITECTURE.md), ce qui
allonge leurs combats de 10 à 20 % : mesurée ainsi, la simulation sortait 11 indicateurs de leur fourchette.
Les fourchettes, et pour chacune **la** constante à bouger et son pas,
sont dans `scripts/bots/balance-targets.json` : un indicateur hors fourchette se corrige en bougeant UNE
constante d'UN pas, jamais la politique du bot. Le champ `balance` de `/bots/report` donne les mêmes
indicateurs en production, mais ils n'y jugent rien (trois bots, peu d'heures, pas de 2 s sans humain).

| Scénario | Commande | Ce qu'il juge | Coût (temps CPU, un cœur) |
|---|---|---|---|
| A — solo | `npm run sim -- --worlds 12 --bots 1 --hours 9` | le jeu : risque, durée des combats, rythme, économie | ≈ 11 min |
| B — foule | `npm run sim -- --bots 100 --hours 4 --stagger 60 --out balance-foule.json` | la densité et le partage | ≈ 9 min |

**Scénario A** (graine 1 : 12 bots, 108 heures-bot, 11 vies complètes jusqu'à la fin du contenu) :

| Indicateur | Fourchette | Mesuré |
|---|---|---|
| Morts par heure et par bot | 0,5 à 3 | 1,5 |
| Morts par heure passée dans la zone | Lisière 0 ; ailleurs ≤ 4 ; Marais et Crêtes ≥ 0,1 | Lisière 0 · Bois 0,8 · Landes 1,5 · Falaises 1,1 · Marais 0,45 · Crêtes 2,9 |
| Combat seul contre un monstre ordinaire | 3,5 à 5 s en Lisière, 5 à 10 s ailleurs ; 15 à 35 % des PV (sanglier : 4 à 15 %, la Lisière doit rester sans mort) | 4,3 s (sanglier) ; 5,4 s (loup gris) à 9,7 s (cerf) ; 20 à 32 % |
| Combat contre un élite de quête | 10 à 25 s ; 40 à 95 % des PV | 10,7 s (Vieux Solitaire) à 23,6 s (Vieille Écaille) ; 50 à 89 % |
| Niveau 10 / niveau 16 / contenu épuisé | 0,8-1,7 h / 3,4-6 h / 3,4-6 h | 1,2 h / 4,6 h / 4,6 h |
| XP par heure (part des quêtes) | quêtes 20 à 45 % | 27 000 (32 %) |
| Kills par heure | 180 à 320 | 243 |
| Or dépensé ÷ or gagné | 60 à 110 % | 87 % (équipement 2 045 or/h, potions 217, frais de mort 134) |
| Potions par heure : achetées (bues, trouvées) | 3 à 15 | 6 (11 ; 1,7) |
| Temps au repos (en combat) | 30 à 50 % | 43 % (51 %) |
| Plus grosse pile d'objets | ≤ 100 | 85 |
| Blocages | 0 | 0 |

Durée de chaque niveau (minutes) : 1 → 0,6 · 2 → 1 · 3 → 4,4 · 4 → 5,4 · 5 → 11,5 · 6 → 5,8 · 7 → 14 ·
8 → 16 · 9 → 14 · 10 → 23 · 11 → 32 · 12 → 32 · 13 → 33 · 14 → 45 · 15 → 37 (fourchette : ±35 % du barème
de l'audit pour chaque niveau). Équipement (heure médiane) : arme 1 0,07 h · armure 1 0,1 h · arme 2 0,24 h ·
armure 2 0,36 h · arme 3 0,84 h · armure 3 0,97 h · arme 4 1,8 h · armure 4 2,2 h · armure 5 3,4 h · arme 5 4 h.
Œil-Pâle, l'élite des Landes, n'est attaqué par le bot que pour sa quête : non mesuré.

**Scénario B** (graine 1 : 100 bots arrivés un par minute, 4 h) :

| Indicateur | Fourchette | Mesuré |
|---|---|---|
| XP par heure et par bot | 0,8 à 1,4 fois le solo (21 600 à 37 800) | 37 700 (× 1,40 : limite haute) |
| Monstres vivants ÷ emplacements, zones d'au moins 5 chasseurs | 50 à 85 % | Bois 71 % (7 chasseurs) · Landes 72 % (5) · Falaises 59 % (8) · Marais 58 % (27) · Crêtes 61 % (26) ; Lisière 76 % (3 : non jugée) |
| Morts par heure et par bot | ≤ 3 | 0,9 |
| Morts par heure passée dans la zone | ≤ 4 | 0 (Lisière) à 1,4 (Landes) |
| Blocages | 0 | 0 |

En foule, les bots passent 27 % du temps en combat, 27 % au repos et le reste à marcher vers une cible
(contre 6 % en solo) ; niveau 10 en 0,9 h, niveau 16 en 3,2 h. La foule protège : un monstre frappé par
plusieurs joueurs ne vit pas assez pour blesser, d'où l'absence de plancher de morts dans ce scénario.

**À 300 bots** (essai de 2 h 30, un bot toutes les 15 s : `npm run sim -- --bots 300 --hours 2.5 --stagger 15`,
19 min de CPU) : les 15 fourchettes de la foule tiennent (XP/h 0,97 fois le solo, 0,24 mort/h), mais les bots
passent 83 % du temps à marcher vers une cible : les Falaises et le Marais saturent (74 et 66 chasseurs pour 33
et 64 monstres en moyenne). Saturation acceptée (arbitrage n° 4) ; la suite est une zone de plus, pas plus de
monstres au mètre carré.

**Coût serveur** (même essai, temps CPU d'un pas moteur) : 6,3 ms en moyenne, 9 ms sur la dernière heure
(300 bots, environ 260 monstres en moyenne), 65 ms au pire. Les décisions des 300 bots en prennent les trois
quarts (en production il n'y a que 3 bots). La passe d'attaque à vue (0,8 % du CPU) et le choix de la cible
d'un coup (0,6 %) sont deux boucles simples sur tous les monstres, sans grille spatiale : linéaires en nombre
de monstres, elles resteraient sous 2 % d'un pas aux 390 monstres du plafond. La grille ne s'impose pas pour
elles ; l'envoi de `state` à 300 humains (lot réseau) n'est pas mesuré ici.

Réglages faits par la simulation (une constante, un pas ; les autres valeurs sont celles de l'audit) :

| Constante | Avant → après | Pourquoi (scénario A) |
|---|---|---|
| PV du loup gris | 170 → 187 | combat de 4,9 s, sous les 5 s → 5,4 s |
| Meute du harfang | 0 → 3 → 4 u | harfangs passifs : Falaises sans risque (0 mort en 11,8 h) ; encore 0 à 3 u (essai court) ; 1,1 mort/h à 4 u |
| Meute du loup gris | 3 → 2 → 1 → 0 u | Bois : 4,4 morts/h (après les PV) → 0,8 ; 7,78 avec l'assistance à vue des loups → dans la fourchette ; 8,13 hors fourchette → 0 (plus d'appel de meute) |
| Meute du loup de brume | 4 → 3 → 2 u | Landes : 4,2 morts/h → 1,5 → 4,96 ramené sous 4 |
| Dégâts de la Vieille Écaille | 28 → 25 | 96 % des PV perdus → 84 % |
| Dégâts du Sanglier des bois | 5 → 4 | Lisière : 1,53 mort/h hors fourchette (≤ 0) → ramenée dans sa fourchette |
| Dégâts du Sanglier des bois | 3 → 2 | Lisière : 2,98 morts/h hors fourchette (≤ 0) → ramenée dans sa fourchette |
| Dégâts du Harfang des falaises | 8 → 7 | Falaises : 5,52 morts/h hors fourchette (≤ 4) → ramenée dans sa fourchette |
| Dégâts du Sanglier des bois | 2 → 1 | Lisière : 0,83 mort/h hors fourchette (≤ 0) → ramenée dans sa fourchette |
| Dégâts de la vipère des roseaux | 14 → 13 | Marais du Couchant : type le plus meurtrier de la pire zone, morts par heure par bot ramenées vers la fourchette (0,5 à 3) |

## Sauvegarde du personnage

- Chaque emplacement de personnage reçoit un **jeton secret** aléatoire, gardé dans le navigateur
  (`localStorage`) et envoyé au serveur à l'entrée dans le monde.
- Le serveur y rattache niveau, XP, PV, or, objets, quêtes, équipement, délai de potion,
  exploration et position : on les retrouve à la reconnexion, après un redémarrage du serveur ou un
  déploiement. Un personnage d'avant le plafond, au-dessus du niveau 16, est ramené au niveau 16
  (XP à 0) en gardant or, objets et quêtes.
- Un personnage ne joue que dans **une fenêtre à la fois** : l'ouvrir ailleurs ferme l'ancienne
  session (« Connecté ailleurs »), qui ne se reconnecte pas toute seule.
- Supprimer le personnage (ou vider les données du site) oublie le jeton : le suivant repart de zéro.

## Tableau d'honneur

- Le menu (Échap) a un onglet **Honneur** : il liste les aventuriers connectés (humains et bots)
  triés par niveau décroissant, puis XP décroissante, puis nom, dans la limite de 20 entrées.
- Chaque ligne affiche le nom, le niveau, le nombre de quêtes rendues et l'XP ; le joueur local
  porte la marque « vous » et figure toujours dans la liste (même hors du top 20).
- Classement **consultatif de session** : aucun bonus, aucune pénalité, aucune donnée
  supplémentaire enregistrée. Le serveur n'envoie que nom, niveau, XP et quêtes rendues, jamais de
  jeton ni d'identifiant interne ; la mise à jour se fait à l'ouverture et toutes les 5 s au plus.

## Boss

Le **boss est désactivé** (décision du propriétaire ; `BOSS_ENABLED = false` dans
`server/src/server.ts` et `server/cloudflare/src/index.ts`). Son code reste dans le moteur, testé :
le Titan de la clairière peut être ciblé et attaqué, ses dégâts sont décidés côté serveur ; à sa
mort, un événement `bossDefeated` est diffusé puis un boss de tier +1 apparaît. Repasser le drapeau
à `true` puis redéployer le réactive.

## Limites connues

- Pas de collision avec les bâtiments (on peut les traverser) : les positions restent bornées au monde.
- Pas de comptes : la sauvegarde tient au jeton gardé par le navigateur (pas de récupération ni de
  changement d'appareil).
- Au niveau 16, équipement complet, il reste les contrats du jour et le Jardin de Clairière
  (une fleur par jour UTC, sans récompense de combat) : la prochaine zone (niveaux 16 à 19,
  palier 6) est la vraie suite. Pas de puits d'or artificiel en attendant.
- La découverte des zones verrouillées se limite à la chaîne d'exploration (les passages de terrain ne déverrouillent aucune zone).
- Côté Node, rien n'est sauvegardé entre deux lancements du serveur sans `DATA_DIR`.
- Pas d'anti-triche avancé, pas de groupes/guilde ni d'échanges entre joueurs.
- Rendus et ressenti non mesurés dans un navigateur ici (tests automatisés + build seulement).
