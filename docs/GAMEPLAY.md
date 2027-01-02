# Gameplay

Vue joueur des règles en vigueur. Tout est **décidé par le serveur** (autoritaire) ; le client
affiche, prédit son déplacement et envoie des intentions. Les nombres viennent du code
(`server/src/combat.ts`, `mobs.ts`, `gameplay.ts`) ; l'équilibrage est mesuré par simulation
(dernière section).

## Le village et l'apparition

- Un nouveau personnage arrive par la **porte sud** `(0, 20)`, la place devant lui. Ensuite, apparition et réapparition
  **au centre du village** `(0, 0)`. Le village est une **zone sûre** (rayon 16) : les monstres n'y entrent jamais, même en poursuite, et on ne peut pas s'y battre.
- Au village : **Maire Aldric**, **Mira la marchande**, **Rowan le chasseur**, **Bruni la
  forgeronne**, **Edda la crieuse** et **Sylvie la jardinière**. Un marqueur flotte au-dessus des PNJ : `!` = quête
  disponible, `?` = quête à rendre. Chaque PNJ proche porte aussi une **étiquette** (nom, rôle)
  dessinée par-dessus le décor dans le HUD : même derrière une maison, on le repère et on sait à
  qui parler. Mira se tient sur le bord de la place, près de son étal, bien dégagée.
- Un avant-poste par zone : **Perrin l'éclaireur** (Lisière), **Garde Tomas** (Bois des Ombres),
  **Ysolde l'ermite** (Landes), **Cael la guetteuse** (Falaises), **Maëlle la passeuse** (Marais),
  **Halvard le veilleur** (Crêtes) et **Isaure la chroniqueuse** (Ruines).
- Le **Hameau du Gué**, à 118 u au sud du village (20 s de marche) : **Odon l'aubergiste** tient boutique,
  **Jehanne la meunière** le moulin d'à côté et **Rémi le gardien du phare** s'y est réfugié. Ce n'est pas une zone
  sûre, mais aucun camp n'est en vue.
- **Un PNJ se souvient** : à côté de son accueil (`greeting`), chacun a deux à dix répliques d'histoire
  (`story`), chacune liée à la quête terminée qui la déclenche. La dernière débloquée remplace l'accueil ; les
  phrases de réputation s'y ajoutent.

### Premiers pas

- **Prologue** : à la toute première entrée, quatre phrases sur l'île vue d'en haut, un bouton, et la caméra descend vers la
  porte du village. Il ne revient ni à la reconnexion ni pour un personnage qui a commencé.
- **Une chose à la fois** : au niveau 1, une seule quête est proposée dans tout le village. Elle mène d'Aldric à Mira, à
  Rowan, à la première chasse, puis à Bruni. Edda, Sylvie, Perrin et Odon n'ont besoin de toi qu'après la lame du village.
  Jamais plus de quatre quêtes offertes au niveau 2, cinq au niveau 3 (testé : `tests/gameplay.test.ts`).
- **Ce qui s'ouvre plus tard** : le foyer au niveau 2, les contrats d'Edda et les primes de Rowan au niveau 3. Le message de
  montée de niveau l'annonce.
- **Toujours une direction** : sans quête en cours, le suivi dit qui a besoin de toi (une quête d'abord, sinon un
  contrat ou une prime), avec la flèche dorée.
- **Quatre conseils**, un à la fois, au moment où ils servent (marcher, suivre la flèche, frapper, souffler), avec tes
  propres touches ou au doigt ; une seule fois par navigateur, et plus aucun au niveau 3 (`client/src/tips.ts`).

## Zones, exploration et carte

Le monde est une **île ronde de 300 u de rayon** (100 s de marche d'une côte à l'autre), posée dans
`server/src/geography.ts` : contours des zones, camps, lieux-dits, routes et eau. **Sept zones aux
contours propres** (polygones) y sont séparées par des terres sans danger. Chaque zone n'héberge que des monstres
et des quêtes de sa fourchette de niveaux.

**Points cardinaux** : nord en haut, sur la carte comme dans la vue ; `+X` est à l'**ouest** (à
gauche de l'écran) et `+Z` au **sud** (en bas).

| Zone | Niveaux | Où | Monstres (harde de base) |
|---|---|---|---|
| Lisière de Clairière | 1 à 3 | à l'ouest du village | 23 sangliers des bois, le Vieux Solitaire |
| Bois des Ombres | 4 à 7 | au nord-est | 16 loups gris, 10 ours bruns, Croc-Noir |
| Landes de Brume | 6 à 9 | à l'est | 14 loups de brume, 7 ours bruns, Œil-Pâle |
| Falaises du Sud | 8 à 10 | au sud-est | 11 harfangs, 10 ours des falaises, le Patriarche |
| Marais du Couchant | 10 à 13 | au sud-ouest | 16 vipères des roseaux, 11 tortues des vases, la Vieille Écaille |
| Crêtes de Givre | 13 à 16 | au nord-ouest | 16 lynx des neiges, 11 cerfs de givre, Griffe-Blanche |
| Ruines de Valombre | 15 à 17 | au nord | 15 revenants, 8 spectres, le Roi déchu |

- **Camps** : les monstres ne sont plus semés dans toute la zone, ils tiennent 25 camps nommés de 4 à 9 têtes
  (la Souille, les Chênes rouges, la Tanière des loups…) et un repaire par élite. Entre deux camps, on voyage.
- **Obstacles** : tout ce qui se voit est solide. Murs, meubles, clôtures, charrettes, troncs, rochers et habitants
  arrêtent le joueur, qui glisse le long ; on entre dans une maison par sa porte, on passe sous une arche, on enjambe une
  marche ou un chou, on traverse buissons et fougères. Les empreintes sont tirées du décor affiché
  (`server/src/solids.ts`).
- **Corps en mouvement** : on bute sur un monstre ou un autre joueur et on glisse autour ; cerné par trois d'entre eux, on
  passe, personne ne peut enfermer quelqu'un. Les monstres contournent les arbres et les murs, et une meute entoure sa
  proie au lieu de s'empiler.
- Bots et monstres longent ce qui les barre. Un test mène un bot d'un habitant à tout autre habitant, lieu ou camp, près
  de 5 000 trajets, zones fermées comprises : aucun ne cale (`tests/geography.test.ts`).
- **Lieux-dits** : 23 endroits (Pont des Saules, Chêne Père, Phare du Ponant, Ossements du Dragon…). Le premier
  passage dans la cellule d'un lieu l'inscrit sur la carte et rapporte 5 % du niveau en cours ; au niveau maximal,
  la découverte reste, sans XP.

### Exploration et déverrouillage

- **La Lisière est ouverte dès l'arrivée** ; chaque zone suivante s'ouvre quand on a exploré
  **50 %** de la précédente : `Lisière → Bois des Ombres → Landes → Falaises → Marais → Crêtes → Ruines`.
  Une cellule d'exploration mesure 12 u (grille de 50 × 50, inchangée : elle est dans les sauvegardes).
- Le déplacement est **grillé serveur ET client** : dans une zone verrouillée, on glisse le long
  de la frontière au lieu de la franchir (prédiction et réconciliation utilisent la même règle).
- Chaque déverrouillage affiche « Nouvelle zone : … » et met la carte à jour. L'exploration fait
  partie du profil sauvegardé.

### Carte du monde

- **Mini-carte** toujours affichée, nord en haut : routes, eau, habitants et leurs quêtes, monstres
  proches (le serveur n'envoie que les créatures du voisinage), lieux-dits, passages, et une flèche
  au bord vers le but de chaque quête suivie. En dessous, le lieu où l'on se trouve et ses niveaux.
- Un appui sur elle, ou la touche **M**, ouvre la **carte de l'île**. Une contrée inexplorée reste en
  parchemin, la parcourir la met en couleurs. Zoom : molette, pincement, boutons, **+ − 0**. À côté :
  tes quêtes, celles à prendre, une fiche par zone (niveaux, monstres, exploration, voyage éclair à
  50 %) et les lieux découverts.
- **Passages de terrain** : cinq raccourcis fixes et **bidirectionnels** relient deux zones
  voisines de la chaîne (`Lisière ↔ Bois des Ombres`, `Bois ↔ Landes`, `Landes ↔ Falaises`,
  `Falaises ↔ Marais`, `Marais ↔ Crêtes`). Chaque extrémité est signalée dans le monde par un
  **cairn**, une **corde** ou des **poteaux** (et sur la carte par une arche). À portée
  (4 u), le bouton contextuel affiche **« Franchir le passage »** (touche **T** au clavier, jamais
  prioritaire sur un PNJ). Le serveur démarre une **canalisation de 1,5 s** : être mort, un combat
  récent (5 s, même règle que la pierre de rappel), une destination **verrouillée** ou le cooldown
  de téléportation la refusent ; un déplacement, un dégât reçu, la mort ou un nouvel usage
  l'annulent sans pénalité. À l'issue, le joueur est téléporté au point jumeau (vitesse à zéro,
  poursuites lâchées, cooldown partagé de 3 s avec waypoints et pierre de rappel), sans consommer
  d'objet, d'or ni d'XP. **Un passage ne déverrouille jamais de zone** : la destination doit déjà
  être ouverte par l'exploration.

## Contrôles

**Desktop** (remappables dans le menu → Touches) :
- Se déplacer : **Z Q S D** (AZERTY) ou flèches.
- **Espace** attaque de base · **E** compétence · **F** esquive (i-frames) · **R** potion rapide.
- **T** parler au PNJ le plus proche ou franchir un passage · **J** journal de quêtes / sac · **M** carte · **H** foyer · **C** chat · **Échap** menu.

**Mobile** (PWA, boutons ≥ 44 px, safe-area) :
- Joystick de déplacement à gauche, boutons de compétence et de potion à droite.
- Bouton contextuel **« Parler à … »** quand un PNJ est proche, sinon **« Franchir le passage »** près d'une entrée ou
  **« Entrer dans ton foyer »** à la porte de ta chaumière.
- Autour de la mini-carte (un appui dessus ouvre la carte) : journal et sac, chat, menu, plein écran.
- Le journal, la carte et les dialogues s'ouvrent en **feuille plein écran** (bottom sheet).

**Dans le HUD** (bureau et mobile) :
- **Potion rapide** (touche R) : boit la potion du sac dont le soin est le plus proche des PV
  manquants. Le bouton affiche le nombre de potions et le délai commun ; il est grisé sans potion ou
  pendant le délai, comme « Utiliser » dans le sac (« Prête dans 9 s »).
- La feuille d'un PNJ regroupe ce qu'il propose : quêtes, boutique et **revente** du butin
  (marchandes : « Vendre 1 », « Tout vendre » confirmé par un second appui, car les matériaux de forge ne se rachètent pas), **forge** (Bruni : palier actuel et suivant, coût
  possédé / requis), **contrats du jour** (Edda, avec le délai avant les suivants). Un bouton
  impossible reste visible, grisé, avec la raison que le serveur opposerait (« Niveau 5 requis »).
- Au niveau maximal, la barre d'XP indique « Niveau maximal ».

## Monstres

| Monstre | Niv. | PV | Dégâts / cadence | Vitesse | Comportement | XP | Or | Butin | Réapparition |
|---|---|---|---|---|---|---|---|---|---|
| Sanglier des bois | 2 | 120 | 2 / 1,3 s | 3,1 | passif | 26 | 1-3 | défense de sanglier (75 %) | 12 s |
| **Vieux Solitaire** | 3 | 380 | 12 / 1,5 s | 3 | élite, passif, frappe lourde (4,5 u) | 90 | 8-14 | 3 défenses, potion de soin | 90 s |
| Loup gris | 4 | 187 | 11 / 1,2 s | 4,2 | passif | 56 | 2-5 | croc de loup (81 %) | 14 s |
| Ours brun | 6 | 260 | 16 / 1,6 s | 2,9 | passif | 86 | 4-8 | croc de loup (30 %) | 22 s |
| **Croc-Noir, alpha de la meute** | 7 | 520 | 13 / 1,3 s | 4,4 | élite, passif, meute (5 u), frappe lourde (4,5 u) | 190 | 16-26 | 4 crocs, 2 potions de soin | 120 s |
| Loup de brume | 7 | 230 | 13 / 1,15 s | 6,2 | passif, meute (8 u) | 66 | 3-6 | essence de brume (55 %), croc de loup (25 %) | 15 s |
| **Œil-Pâle** | 9 | 700 | 17 / 1,2 s | 6,2 | élite, passif, frappe lourde (5 u) | 230 | 20-32 | 4 essences, grande potion | 150 s |
| Harfang des falaises | 8 | 250 | 12 / 1,1 s | 6,2 | passif, meute (8 u) | 76 | 3-7 | plume de harfang (70 %) | 16 s |
| Ours des falaises | 9 | 350 | 16 / 1,7 s | 3 | passif | 104 | 5-9 | griffe d'ours (75 %) | 24 s |
| **Patriarche des falaises** | 10 | 900 | 14 / 1,7 s | 3,1 | élite, passif, frappe lourde (5 u) | 300 | 26-40 | 4 griffes, grande potion | 150 s |
| Vipère des roseaux | 11 | 330 | 16 / 1 s | 6,2 | **attaque à vue** (6 u) | 100 | 6-10 | écaille de vipère (65 %) | 16 s |
| Tortue des vases | 12 | 480 | 22 / 1,8 s | 2,4 | passif | 140 | 8-13 | plaque de carapace (60 %) | 24 s |
| **La Vieille Écaille** | 13 | 1 200 | 25 / 1,8 s | 2,6 | élite, passif, frappe lourde (5,5 u) | 380 | 36-54 | 4 plaques, 2 écailles, 2 grandes potions | 180 s |
| Lynx des neiges | 14 | 420 | 18 / 1,1 s | 6,4 | **attaque à vue** (7 u), meute (9 u) | 120 | 8-13 | fourrure de givre (65 %) | 16 s |
| Cerf de givre | 15 | 525 | 24 / 1,7 s | 5 | passif | 152 | 10-16 | bois de cerf givré (60 %) | 24 s |
| **Griffe-Blanche** | 16 | 1 300 | 24 / 1,3 s | 6,4 | élite, passif, frappe lourde (5 u) | 440 | 44-66 | 4 fourrures, 2 bois de cerf, 2 grandes potions | 180 s |
| Revenant de Valombre | 15 | 520 | 28 / 1,5 s | 3,4 | passif | 146 | 11-17 | ossement gravé (62 %) | 20 s |
| Spectre de Valombre | 16 | 460 | 20 / 1,15 s | 6,4 | passif, meute (7 u) | 138 | 11-17 | voile spectral (62 %) | 18 s |
| **Le Roi déchu** | 17 | 1 400 | 27 / 1,5 s | 4,6 | élite, passif, frappe lourde (6 u) | 540 | 60-90 | 4 ossements, 3 voiles, 3 grandes potions | 240 s |

- **Passifs tant qu'on ne les attaque pas**, élites compris. Seuls les deux prédateurs des zones de
  fin, la vipère des roseaux (à 6 u) et le lynx des neiges (à 7 u), attaquent à vue un joueur **qui
  se déplace**, s'il a moins de 3 niveaux d'avance sur eux et s'il est hors du village : immobile,
  on se repose ou on écrit sans être attaqué.
- **Meute** : frapper au repos un monstre doté d'un rayon de meute (loups de brume, Croc-Noir, harfangs, lynx, spectres) réveille
  ses congénères au repos dans ce rayon.
- Provoqué, un monstre poursuit le dernier joueur qui l'a frappé et mord à portée. Il **rentre chez
  lui et se soigne** s'il s'éloigne trop de son point d'apparition (laisse de 9 à 14 u) ou si sa
  cible se réfugie au village. À 6,2 u/s et plus, il court aussi vite que le joueur (6 u/s) : on
  sème un ours, pas un loup de brume.
- **Élites** (un par zone, nom en évidence) : 2 à 3 fois les PV du plus gros monstre ordinaire, butin garanti,
  réapparition lente. Ce sont les seuls monstres qui lâchent des potions.
- **Frappe lourde** (élites seulement) : 4,5 s après le début du combat, puis toutes les 9 s, l'élite s'arrête et
  arme son coup pendant 1,1 s (état `windup` ; un client v1 voit toujours `chase`), puis frappe **tous les joueurs
  vivants dans son rayon** (4,5 à 6 u) à 1,8 fois son coup normal. On l'évite en sortant du rayon (1,1 s = 6,6 u de
  marche) ou en esquivant au dernier moment ; l'élite vaincue pendant l'annonce ne frappe plus. Le bot de référence
  ne l'évite pas exprès : les PV perdus mesurés plus bas la comptent en plein.
- **Densité** : la harde suit la population. Toutes les 10 s, chaque zone vise **2,5 monstres
  ordinaires par joueur présent**, jamais moins que sa harde de base ni plus d'un monstre pour
  25 u² ; au plafond, la réapparition accélère jusqu'à 3 fois. Les monstres ajoutés repartent quand
  la zone se vide (au repos, à pleine vie, loin des joueurs). Jamais d'élite ajouté. Capacité du
  monde : Lisière 54, Bois 133, Landes 104, Falaises 103, Marais 133, Crêtes 137, Ruines 84, soit 748
  monstres ordinaires au plus. Les renforts naissent dans les camps existants. Un monstre au repos loin de tout
  joueur dort (il n'erre pas) : le monde a grandi, pas le coût d'un pas.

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

- **XP pour passer du niveau n au suivant : 160 × n²**. **Niveau maximal : 16**, la fin du contenu
  (198 400 XP cumulés ; le niveau 10 en demande 45 600) ; l'XP y reste à 0. Un joueur mort dont le groupe
  achève le monstre reçoit sa part d'XP, et le niveau s'il le passe, mais reste K.O. jusqu'à sa réapparition.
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
nommé par le client. Les objectifs « vaincre » et « visiter » (entrer dans la cellule d'un lieu-dit, quête
acceptée) sont suivis par le serveur ; « rapporter » et
« remettre » comptent l'inventaire réel (objets consommés au rendu). Une quête abandonnée retire ses
objets de départ et redevient disponible.

| Quête | PNJ (prise → remise) | Niv. | Après | Objectif | Récompense |
|---|---|---|---|---|---|
| Bienvenue à Clairière-du-Vent | Aldric → Mira | 1 | — | remettre la lettre cachetée | 15 XP, 8 or |
| La voix du village | Aldric → Edda | 1 | La lame du village | remettre la proclamation du maire | 15 XP, 8 or |
| Des graines pour Sylvie | Mira → Sylvie | 1 | La voix du village | remettre le sachet de graines | 15 XP, 8 or |
| Avis pour la lisière | Edda → Perrin | 2 | La voix du village | remettre l'avis d'Edda | 40 XP, 10 or |
| Un colis pour l’éclaireur | Mira → Perrin | 2 | Des graines pour Sylvie | remettre le colis de marchandises | 40 XP, 10 or |
| Sangliers en pagaille | Rowan | 1 | Bienvenue à Clairière-du-Vent | vaincre 6 sangliers | 90 XP, 12 or, potion de soin |
| Le rapport du chasseur | Rowan → Aldric | 1 | Sangliers en pagaille | remettre le rapport de chasse | 40 XP, 8 or |
| Un bon pour la forge | Aldric → Bruni | 1 | Le rapport du chasseur | remettre le bon de commande | 40 XP, 8 or |
| Un couteau pour Rowan | Bruni → Rowan | 1 | Un bon pour la forge | remettre le couteau aiguisé | 40 XP, 8 or |
| Les défenses du forgeron | Bruni | 1 | Un bon pour la forge | rapporter 4 défenses de sanglier | 90 XP, 18 or |
| La lame du village | Bruni → Aldric | 1 | Les défenses du forgeron | remettre la lame du village | 60 XP, 25 or, potion de soin |
| Ordre pour les Bois des Ombres | Aldric → Tomas | 4 | La lame du village | remettre l'ordre du maire | 160 XP, 20 or |
| Tenir la lisière | Perrin | 2 | Sangliers en pagaille | vaincre 10 sangliers | 265 XP, 15 or, potion de soin |
| Le Vieux Solitaire | Perrin | 3 | Tenir la lisière | vaincre le Vieux Solitaire | 310 XP, 30 or, 2 potions de soin |
| Le rapport de l’éclaireur | Perrin → Aldric | 3 | Le Vieux Solitaire | remettre le rapport de Perrin | 90 XP, 15 or |
| Piquets pour la lisière | Perrin | 3 | Tenir la lisière | rapporter 6 défenses de sanglier | 162 XP, 20 or |
| La meute des Ombres | Tomas | 4 | — | vaincre 6 loups gris | 385 XP, 20 or |
| Renfort aux Bois des Ombres | Tomas | 6 | La meute des Ombres | vaincre 8 loups gris | 650 XP, 35 or |
| Trophées de meute | Tomas | 4 | — | rapporter 5 crocs de loup | 335 XP, 22 or |
| Sentiers sûrs | Tomas | 5 | La meute des Ombres | vaincre 8 loups gris et 3 ours bruns | 450 XP, 30 or |
| Des crocs pour la forge | Bruni | 5 | La lame du village, Sentiers sûrs | rapporter 6 crocs de loup | 450 XP, 30 or |
| Le roi des Ombres | Tomas | 6 | La meute des Ombres | vaincre 4 ours bruns | 650 XP, 35 or, 2 potions de soin |
| Avertissement pour les Landes | Tomas → Ysolde | 6 | Le roi des Ombres | remettre l'avertissement scellé | 300 XP, 25 or |
| Croc-Noir | Tomas | 6 | Sentiers sûrs | vaincre Croc-Noir | 1 080 XP, 60 or, 2 potions de soin |
| Le rapport du garde | Tomas → Aldric | 6 | Croc-Noir | remettre le rapport du garde | 360 XP, 25 or |
| Les yeux pâles | Ysolde | 6 | Le roi des Ombres | vaincre 6 loups de brume | 650 XP, 40 or, potion de soin |
| La brume en flacon | Ysolde | 7 | Les yeux pâles | rapporter 4 essences de brume | 880 XP, 32 or |
| Un sachet pour Mira | Ysolde → Mira | 7 | La brume en flacon | remettre le sachet d'herbes | 490 XP, 30 or |
| Les grigris de Mira | Mira | 7 | Un colis pour l’éclaireur, La brume en flacon | rapporter 3 crocs de loup et 3 essences de brume | 880 XP, 40 or |
| Des essences pour la forge | Bruni | 7 | Des crocs pour la forge, La brume en flacon | rapporter 6 essences de brume | 880 XP, 40 or |
| Le baume d’Ysolde | Ysolde → Cael | 8 | La brume en flacon | remettre le baume d'Ysolde | 640 XP, 30 or, potion de soin |
| La veillée d’Ysolde | Ysolde | 7 | Les yeux pâles | vaincre 8 loups de brume et 4 ours bruns | 880 XP, 45 or, potion de soin |
| Œil-Pâle | Ysolde | 9 | La veillée d’Ysolde | vaincre Œil-Pâle | 1 756 XP, 100 or, 2 grandes potions |
| Le rapport de l’ermite | Ysolde → Aldric | 9 | Œil-Pâle | remettre le rapport d'Ysolde | 880 XP, 40 or |
| Les messagers du vent | Cael | 8 | La brume en flacon | vaincre 5 harfangs | 1 150 XP, 45 or, potion de soin |
| Des plumes pour les flèches | Cael | 8 | Les messagers du vent | rapporter 6 plumes de harfang | 1 150 XP, 45 or |
| Une commande de pointes pour Bruni | Cael → Bruni | 8 | Des plumes pour les flèches | remettre la commande de Cael | 640 XP, 30 or, potion de soin |
| Le repaire des vieux ours | Cael | 9 | Les messagers du vent | vaincre 4 ours des falaises | 1 458 XP, 60 or, 2 potions de soin |
| Gardiens des falaises | Cael | 9 | Les messagers du vent | vaincre 6 harfangs et 3 ours des falaises | 1 300 XP, 55 or, potion de soin |
| Le Patriarche | Cael | 9 | Le repaire des vieux ours | vaincre le Patriarche | 1 756 XP, 100 or, 2 grandes potions |
| Le rapport de la guetteuse | Cael → Aldric | 10 | Le Patriarche | remettre le rapport de Cael | 1 000 XP, 50 or |
| Griffes pour l'établi | Bruni | 9 | Des crocs pour la forge | rapporter 6 griffes d'ours | 1 150 XP, 45 or, grande potion |
| Avertissement pour le Marais | Cael → Maëlle | 10 | Le Patriarche | remettre l'avertissement de Cael | 1 000 XP, 40 or |
| Les eaux qui sifflent | Maëlle | 10 | Le repaire des vieux ours | vaincre 8 vipères des roseaux | 1 800 XP, 70 or, grande potion |
| Peaux de vipère | Maëlle | 10 | Les eaux qui sifflent | rapporter 6 écailles de vipère | 1 800 XP, 70 or |
| Les dos de pierre | Maëlle | 11 | Les eaux qui sifflent | vaincre 6 tortues des vases | 2 180 XP, 85 or, grande potion |
| Plaques pour le bac | Maëlle | 11 | Les dos de pierre | rapporter 6 plaques de carapace | 2 180 XP, 70 or |
| La reine sous l'eau | Maëlle | 12 | Plaques pour le bac | atteindre la statue engloutie | 1 440 XP, 50 or |
| Des plaques pour la forge | Bruni | 11 | Griffes pour l'établi | rapporter 8 plaques de carapace | 2 180 XP, 70 or, grande potion |
| La Vieille Écaille | Maëlle | 12 | Les dos de pierre | vaincre la Vieille Écaille | 4 320 XP, 150 or, 2 grandes potions |
| Le rapport de la passeuse | Maëlle → Aldric | 12 | La Vieille Écaille | remettre le rapport de Maëlle | 1 690 XP, 70 or |
| Avertissement pour les Crêtes | Maëlle → Halvard | 13 | La Vieille Écaille | remettre l'avertissement de Maëlle | 1 690 XP, 55 or |
| Ombres blanches | Halvard | 13 | La Vieille Écaille | vaincre 8 lynx des neiges | 3 040 XP, 100 or, grande potion |
| Fourrures pour l’hiver | Halvard | 13 | Ombres blanches | rapporter 6 fourrures de givre | 3 040 XP, 100 or |
| Des fourrures pour la forge | Bruni | 13 | Des plaques pour la forge, Fourrures pour l’hiver | rapporter 8 fourrures de givre | 3 040 XP, 100 or, grande potion |
| Les seigneurs des crêtes | Halvard | 14 | Ombres blanches | vaincre 6 cerfs de givre | 3 530 XP, 115 or, grande potion |
| Des bois pour les lances | Halvard | 14 | Les seigneurs des crêtes | rapporter 6 bois de cerf givré | 3 530 XP, 100 or |
| Des bois pour la forge | Bruni | 14 | Des fourrures pour la forge, Des bois pour les lances | rapporter 6 bois de cerf givré | 3 530 XP, 100 or, grande potion |
| Griffe-Blanche | Halvard | 15 | Les seigneurs des crêtes | vaincre Griffe-Blanche | 6 750 XP, 200 or, 3 grandes potions |
| Le rapport du veilleur | Halvard → Aldric | 15 | Griffe-Blanche | remettre le rapport du veilleur | 2 250 XP, 150 or |
| La médaille des Crêtes | Aldric → Halvard | 15 | Le rapport du veilleur | remettre la médaille des Crêtes | 2 250 XP, 150 or |
| Des lumières dans les ruines | Halvard → Isaure | 15 | Griffe-Blanche | remettre le pli d’Halvard | 1 125 XP, 70 or |
| La garde qui ne dort pas | Isaure | 15 | Des lumières dans les ruines | vaincre 8 revenants | 2 250 XP, 130 or, grande potion |
| Le serment gravé | Isaure | 15 | La garde qui ne dort pas | rapporter 6 ossements gravés | 2 250 XP, 130 or |
| Ouvertes de l’intérieur | Isaure | 15 | La garde qui ne dort pas | visiter le cimetière de Valombre | 1 125 XP, 70 or |
| Le dernier feu | Isaure | 16 | Le serment gravé, Ouvertes de l’intérieur | visiter la Tour effondrée | 1 280 XP, 120 or |
| Ceux qui n’ont plus de nom | Isaure | 16 | Ouvertes de l’intérieur | vaincre 8 spectres | 2 560 XP, 180 or, grande potion |
| L’encre et le voile | Isaure | 16 | Ceux qui n’ont plus de nom | rapporter 6 voiles spectraux | 2 560 XP, 180 or |
| La première cérémonie | Isaure | 16 | Ceux qui n’ont plus de nom | visiter la Cathédrale sans toit | 1 280 XP, 120 or |
| Relever la garde | Isaure | 16 | Le serment gravé, La première cérémonie | vaincre le Roi déchu | 3 840 XP, 300 or, 3 grandes potions |
| Les noms de Valombre | Isaure → Aldric | 16 | Relever la garde, L’encre et le voile, Le dernier feu | remettre la chronique de Valombre | 1 280 XP, 200 or |
| Du sel pour l’auberge | Mira → Odon | 3 | Un colis pour l’éclaireur | remettre le sac de sel | 90 XP, 15 or |
| Les ailes du moulin | Odon → Jehanne | 3 | Du sel pour l’auberge | visiter le Moulin du Gué | 90 XP, 15 or |
| Le pain du village | Jehanne → Mira | 3 | Les ailes du moulin | remettre le sac de farine | 90 XP, 15 or |
| Le Vieux Verger | Odon | 3 | Du sel pour l’auberge | vaincre 8 sangliers | 185 XP, 20 or, potion de soin |
| La table des Ormeaux | Jehanne | 5 | Le pain du village | visiter la Ferme des Ormeaux | 250 XP, 25 or |
| Des traces qui fument | Jehanne | 7 | La table des Ormeaux, Les yeux pâles | vaincre 6 loups de brume | 880 XP, 40 or, potion de soin |
| Du sel et des lettres | Odon | 7 | Le Vieux Verger | visiter l’Épave de la Marie-Grise | 490 XP, 30 or |
| Des fleurs pour le ponton | Jehanne | 8 | Des traces qui fument | visiter le Ponton des Adieux | 640 XP, 30 or |
| Un tonnelet pour Maëlle | Odon → Maëlle | 11 | Le Vieux Verger, Peaux de vipère | remettre le tonnelet de cidre | 1 210 XP, 45 or |
| Une pièce pour le Vif | Rowan → Perrin | 1 | Un couteau pour Rowan | visiter le Pont des Saules | 15 XP, 8 or |
| Le compte de Rowan | Rowan | 3 | Sangliers en pagaille | visiter le Bivouac des chasseurs | 90 XP, 15 or |
| Neuf pierres debout | Edda | 5 | La voix du village | visiter le Chêne Père et le Cercle des Anciens | 250 XP, 25 or |
| De l’huile pour la flamme | Perrin → Rémi | 3 | Le rapport de l’éclaireur | remettre la fiole d’huile de lampe | 90 XP, 15 or |
| Des traces dans la vase | Rowan → Perrin | 4 | De l’huile pour la flamme | remettre le croquis de Rowan | 160 XP, 20 or |
| La flamme tient encore | Rémi | 5 | De l’huile pour la flamme | vérifier le Phare du Ponant | 250 XP, 25 or |
| La route de l’ouest | Perrin | 5 | De l’huile pour la flamme | visiter les Cabanes du Couchant et le Phare du Ponant | 250 XP, 25 or |
| Une flamme par bûcheron | Tomas | 5 | La meute des Ombres | visiter l’Arbre aux Lanternes | 250 XP, 25 or |
| Les lampes soufflées | Bruni | 8 | Des crocs pour la forge | visiter la Mine de Fer-Noir | 640 XP, 30 or |
| Un galet pour le silence | Ysolde | 9 | Œil-Pâle | visiter l’Autel de Brume et l’Obélisque des Vents | 810 XP, 35 or |
| Ce qu’on voit du col | Cael | 10 | Le Patriarche | visiter les Ossements du Dragon et la Vigie du Sud | 1 000 XP, 40 or |

Les 91 quêtes rapportent 102 192 XP, la moitié du chemin jusqu'au niveau 16. Règle pour le contenu
futur, en fonction du niveau requis n : quête ordinaire = 18 × n², quête d'élite = 30 × n², livraison ou visite =
10 × n² (11, 19 et 6 % de `xpToNext(n)`). Aux Ruines, la moitié : le niveau 16 est tout proche, l'or prend le relais.
Exceptions réglées par la simulation : les livraisons d’introduction du village (« Bienvenue à Clairière-du-Vent »,
« La voix du village » et « Des graines pour Sylvie ») à 15 XP, les deux élites de niveau 9 (Œil-Pâle, le Patriarche)
à 1 756, et un pas de +15 % sur « Tenir la lisière », « Le Vieux Solitaire »,
« Le Vieux Verger » et « Trophées de meute », plus un second pas sur « La meute des Ombres » (290 → 335 → 385).

Trois fils ajoutés avec le grand monde : la **chaîne d'Isaure** aux Ruines (dix quêtes, du pli d'Halvard aux noms
rapportés au maire), le **Hameau du Gué** (neuf quêtes de niveaux 2 à 11 entre le village, le hameau et le bac) et les
**lieux-dits** (huit quêtes « visiter », chacune avec la raison d'y aller). Un lieu situé dans une zone n'est demandé
qu'à un niveau où cette zone est ouverte.

La **chaîne du phare** (trois quêtes, niveaux 3 à 5, sans combat) relie Perrin, Rowan et Rémi : Perrin, son rapport
rendu, confie une fiole d'huile pour Rémi au Hameau du Gué ; Rowan fait porter son croquis d'empreintes à Perrin ; Rémi
envoie vérifier que la flamme tient toujours. « La route de l’ouest » vient après l'huile, et se fait du même voyage.

Une fois le village rencontré, « Avis pour la lisière » (Edda) puis « Un colis pour l’éclaireur » (Mira) envoient le joueur
chez Perrin, à l'avant-poste de la Lisière, sa première région. « Du sel pour l’auberge » l'emmène ensuite au hameau.

### Contrats du jour

- **Edda la crieuse** propose chaque jour (UTC) **trois contrats au plus, un par genre** : chasse
  (vaincre 8 monstres de la zone), récolte (rapporter 5 butins de la zone), pli (porter un pli
  scellé au PNJ de l'avant-poste, qui le reçoit).
- Le contrat de chaque genre tourne chaque jour parmi les zones de votre tranche de niveau **déjà
  déverrouillées** : Lisière 3-4, Bois 4-7, Landes 6-9, Falaises 8-11, Marais 10-13, Crêtes 13-16, Ruines 15-16.
  Un genre pris aujourd'hui n'est plus proposé, même après un changement de tranche.
- Récompense : 8 % de `xpToNext(niveau de la zone)` en XP (la moitié pour le pli, plus une potion)
  et `10 + 6 × niveau de la zone` en or : de 115 XP et 28 or (Lisière) à 2 880 XP et 100 or (Ruines).
- À minuit UTC, les contrats de la veille (finis ou non) et le pli non remis sont retirés, et une
  nouvelle offre arrive. Au niveau maximal, ils rapportent encore l'or et les potions.

### Primes de chasse

- **Rowan le chasseur** propose une prime répétable, distincte des contrats d'Edda : une seule bête à chasser, le compte
  à lui rendre en personne (portée 4 u). Une seule prime à la fois.
- La cible tourne parmi les zones déverrouillées dont la tranche de niveau convient : Lisière 3-4 (6 sangliers),
  Bois 4-7 (8 loups gris), Landes 6-9 (8 loups de brume), Falaises 8-11 (6 harfangs), Marais 10-13 (6 vipères des
  roseaux), Crêtes 13-16 (8 lynx des neiges), Ruines 15-16 (8 revenants).
- Récompense : 6 % de `xpToNext(niveau de la zone)` en XP et `8 + 4 × niveau de la zone` en or, de 85 XP et 20 or
  (Lisière) à 2 160 XP et 68 or (Ruines). La prime suivante est offerte aussitôt ; on abandonne depuis le
  journal, n'importe où, et l'on attend alors 60 s.
- Prise, elle se lit comme une quête : journal, suivi, direction sur la mini-carte et la carte, marqueur de Rowan.
  Prime, compte et délai sont dans la sauvegarde.

### Réputation d'Edda

- La réputation se gagne en jouant : **+1 par monstre tué**, **+5 par quête rendue**, **+3 par
  contrat du jour rendu**. Elle baisse de **1 point par jour d'inactivité** (plancher 0).
- Paliers : **25 pts** = potions 10 % moins chères chez Mira, Maëlle, Halvard et Odon (11 or et 36 or) ;
  **50 pts** = contrat bonus « Défi du jour » proposé par Edda ; **100 pts** = +5 % d'or sur les
  quêtes rendues ; **200 pts** = contrat quotidien exclusif « Compagnon d'Edda » et titre associé.
- Les contrats bonus s'ajoutent aux trois contrats ordinaires sans fermer leur genre ; ils se
  retirent comme les autres à minuit UTC. La réputation reste un état serveur en mémoire.
- Les paliers s'entendent : Mira, Rowan, Bruni, Maëlle, Halvard, Odon, Perrin et Rémi ajoutent une phrase à leur
  accueil dès 25 points (Rowan, Perrin et Rémi une seconde à 50), Edda à 25, 50 et 200, Aldric à 100. Sans autre effet
  que le dialogue.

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
- **Mira** (village), **Odon** (Hameau du Gué), **Maëlle** (Marais) et **Halvard** (Crêtes) vendent la potion de soin
  (12 or), la grande potion (40 or) et la pierre de rappel (30 or), et **rachètent le butin** :
  défense, croc 1 or · essence, plume, griffe 2 · écaille, plaque 3 · fourrure, bois de cerf 4 · ossement, voile 5 ·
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
| 6 | 16 | Serment de Valombre (+60 %) | 30 ossements gravés, 15 voiles spectraux | Linceul de Valombre (+200 PV) | 30 voiles spectraux, 15 ossements gravés | 3 600 |

Un profil au palier 5 d'avant les Ruines garde tout et continue au palier 6. Le journal de collection s'étend de même
(`arme-6`, `armure-6`, fiche de zone) : un médaillon ou un titre déjà gagné n'est jamais repris.

## Jardin de Clairière

**Sylvie la jardinière** prête un carré de terre à chacun, à côté du sien, au sud de la place. Une fleur par jour, sans combat.

- On achète une graine, on la plante, on revient **le lendemain** (minuit UTC passé) la cueillir. Une parcelle, donc une
  fleur à la fois ; éclose, elle attend aussi longtemps qu'il faut, et Sylvie porte un `?`.
- **Herbier** : la première fleur de chaque variété s'y inscrit, dans l'onglet **Collection** du journal. Les fleurs ne se
  vendent pas et ne donnent ni XP, ni or, ni force ; le pourcentage de collection n'en dépend pas.
- **Une variété par région.** La graine de prairie est en vente d'emblée ; chacune des six autres s'ouvre une fois pour
  toutes contre un panier de butin de sa région, puis s'achète.

| Variété | Graine | Panier |
|---|---|---|
| Prairie (Lisière) | 25 or | — |
| Bois | 35 or | 5 crocs de loup |
| Landes | 45 or | 5 essences de brume |
| Falaises | 60 or | 5 plumes de harfang, 5 griffes d'ours |
| Marais | 80 or | 5 écailles de vipère, 5 plaques de carapace |
| Crêtes | 100 or | 5 fourrures de givre, 5 bois de cerf givré |
| Cendres (Ruines) | 120 or | 5 ossements gravés, 5 voiles spectraux |

Le mûrissement se calcule à la lecture, avec l'horloge du serveur : ni tick, ni alarme, ni écriture de plus.

## Foyer personnel

- La chaumière au sud-est du village est celle du joueur. Sa feuille s'ouvre à la porte (**« Entrer dans ton foyer »**),
  par la touche **H** ou depuis le menu : 4 pièces à construire dans l'ordre (halte, atelier, salle des trophées, jardin
  de givre) et 12 meubles à y mettre, payés en or et en butin. Il n'y a pas d'intérieur à visiter : on aménage sur la feuille.
- Chaque fiche donne son coût, possédé sur requis, et la première raison d'un refus : pièce manquante, niveau, découvertes
  du journal de collection, or, matériau. Le serveur vérifie tout puis débite tout, ou rien (`foyer:build:<id>`).
- **Aucun bonus** de PV, de dégâts, d'XP ou de vitesse. La salle des trophées affiche les exploits : élites vaincues,
  quêtes rendues, zones explorées, découvertes.
- Pièces et meubles sont dans la sauvegarde ; un personnage d'avant le foyer commence avec un toit vide.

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
  - il prend et rend les quêtes et les contrats du jour, va voir les lieux-dits qu'une quête lui
    demande, chasse les monstres de son niveau (−2 à +1), objectifs de quête et matériaux du prochain
    palier d'abord ; un élite seulement pour sa quête, quand il ne reste que lui, reposé et avec deux
    potions, et pas avant 30 min après un échec ; tant que la zone suivante est verrouillée, il
    explore la précédente ;
  - il marche droit au but en longeant ce qui le barre ; si une zone encore fermée lui barre la route pendant 4 s, il repasse par
    le village, d'où tout se rejoint (testé : `tests/geography.test.ts`), avant de reprendre. C'est, avec la
    visite des lieux-dits, le seul ajout du grand monde à sa politique : sa prudence n'a pas bougé ;
  - **renaissance** : quand il a tout fini (niveau 16, quêtes, équipement au palier 6), il repart du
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
| A — solo | `npm run sim -- --worlds 12 --bots 1 --hours 9` | le jeu : risque, durée des combats, rythme, économie | ≈ 17 min |
| B — foule | `npm run sim -- --bots 100 --hours 4 --stagger 60 --out balance-foule.json` | la densité et le partage | ≈ 17 min |

**Scénario A** (graine 1 : 12 bots, 108 heures-bot, 12 vies complètes jusqu'à la fin du contenu). « Avant » : le monde de 100 u et ses
six zones, même graine, 4 bots ; 14 de ses indicateurs sortaient des fourchettes d'alors.

| Indicateur | Fourchette | Avant | Mesuré |
|---|---|---|---|
| Morts par heure et par bot | 0,5 à 3 | 2,9 | 1,3 |
| Morts par heure passée dans la zone | Lisière 0 ; ailleurs ≤ 4 ; Marais et Crêtes ≥ 0,1 | Lisière 0 · Bois 1,9 · Landes 11,5 · Falaises 1,1 · Marais 1,9 · Crêtes 3,8 | Lisière 0 · Bois 0 · Landes 2,9 · Falaises 0,5 · Marais 0,5 · Crêtes 3,2 · Ruines 2,1 |
| Combat seul contre un monstre ordinaire | 3,5 à 5 s en Lisière, 5 à 10 s ailleurs ; 15 à 35 % des PV (sanglier : 4 à 15 %, la Lisière doit rester sans mort) | 3,9 s (sanglier, 2 % des PV) ; 5,4 à 9,9 s, 13 à 32 % des PV | 4,2 s (sanglier, 5 % des PV) ; 5,4 à 9,9 s, 23 à 33 % des PV |
| Combat contre un élite de quête, frappes lourdes comprises | 10 à 25 s ; 40 à 95 % des PV | 10,4 à 23,2 s ; 44 à 91 % des PV | 12,5 à 24 s ; 59 à 86 % des PV |
| Niveau 10 / niveau 16 / contenu épuisé | 0,8 à 1,7 h / 3,4 à 6 h / 4,2 à 7,2 h | 0,8 h / 2,9 h / 3,1 h | 1,5 h / 4,9 h / 6,1 h |
| XP par heure (part des quêtes) | quêtes 20 à 45 % | 41 500 (50 %) | 37 100 (44 %) |
| Kills par heure | 180 à 320 | 274 | 191 |
| Or dépensé ÷ or gagné | 60 à 110 % | 94 % (équipement 2 756 or/h, potions 339, frais de mort 263) | 93 % (équipement 2 337 or/h, potions 111, frais de mort 161) |
| Potions par heure : achetées (bues, trouvées) | 3 à 15 | 10,3 (21,5 ; 3) | 3,5 (11,2 ; 2) |
| Temps au repos (en combat) | 30 à 50 % | 38 % (52 %) | 31 % (39 %) |
| Plus grosse pile d'objets | ≤ 100 | 99 | 77 |
| Blocages | 0 | 0 | 0 |

Durée de chaque niveau, en minutes (avant → mesuré) : 1 : 0,4 → 0,8 · 2 : 0,8 → 1,7 · 3 : 1,2 → 5 · 4 : 3,2 → 6,8 · 5 : 9,2 → 12,2 · 6 : 8,1 → 12,3 · 7 : 5 → 13 · 8 : 11,5 → 16,6 · 9 : 11,2 → 19,2 · 10 : 9 → 20,5 · 11 : 20,9 → 30,9 · 12 : 34,7 → 40 · 13 : 13,9 → 39,2 · 14 : 18,6 → 43,6 · 15 : 33,5 → 31,6.
Équipement (heure médiane) : arme 1 0,1 h · armure 1 0,2 h · arme 2 0,4 h · armure 2 0,5 h · arme 3 1,3 h · armure 3 1,4 h · arme 4 2,2 h · armure 4 2,5 h · armure 5 4 h · arme 5 4,4 h · arme 6 5,1 h · armure 6 6,1 h.

**Scénario B** (graine 1 : 100 bots arrivés un par minute, 4 h) :

| Indicateur | Fourchette | Avant | Mesuré |
|---|---|---|---|
| XP par heure et par bot | 0,8 à 1,4 fois le solo (29 700 à 51 900) | 47 400 | 37 400 (× 1,01) |
| Monstres vivants ÷ emplacements, zones d'au moins 5 chasseurs | 50 à 85 % | Bois 61 % (7 chasseurs) · Landes 62 % (9 chasseurs) · Falaises 50 % (7 chasseurs) · Marais 53 % (23 chasseurs) · Crêtes 52 % (24 chasseurs) | Bois 80 % (8 chasseurs) · Landes 80 % (7 chasseurs) · Falaises 69 % (9 chasseurs) · Marais 59 % (25 chasseurs) · Crêtes 81 % (7 chasseurs) |
| Morts par heure et par bot | ≤ 3 | 2,4 | 1,7 |
| Morts par heure passée dans la zone | ≤ 4 | Lisière 0 · Bois 1,7 · Landes 7,1 · Falaises 0,5 · Marais 3,8 · Crêtes 1,1 | Lisière 0 · Bois 0,1 · Landes 2,2 · Falaises 3,7 · Marais 2,9 · Crêtes 2,3 · Ruines 0 |
| Blocages | 0 | 0 | 0 |

En foule, les bots passent 13 % du temps en combat, 9 % au repos et le reste à marcher ; niveau 10 en 1,5 h. La foule protège : un
monstre frappé par plusieurs joueurs ne vit pas assez pour blesser, d'où l'absence de plancher de morts dans ce scénario.

**Coût serveur** (scénario B, temps CPU d'un pas moteur) : 3,5 ms en moyenne, 4,7 ms sur la dernière heure à 100 bots et 225 monstres,
42 ms au pire (machine chargée). En solo, 0,15 ms : les camps loin de tout joueur dorment.

Réglages du grand monde (les trajets ont triplé et les monstres vivent en camps : le bot arrive reposé à chaque
combat ; avec les anciennes valeurs, il ne mourait plus une seule fois en 27 heures) :

| Constante | Avant → après | Pourquoi (scénario A) |
|---|---|---|
| Coefficient de `xpToNext` | 100 → 160 | le niveau 16 tombait en 2,9 h (3,4 attendues au moins), avant même les 27 nouvelles quêtes |
| XP des monstres | × 1,3 à 1,6 (loup gris 34 → 56, vipère 68 → 100, cerf 112 → 152) | les quêtes montaient à 55 % de l'XP : la chasse reste la première source |
| XP des quêtes de Valombre | barème ÷ 2 | même raison ; l'or, lui, est au plein tarif |
| XP de « La meute des Ombres » | 15 → 290 | retour au barème : les 15 XP compensaient un niveau 4 trop court, il était devenu trop long |
| Dégâts des monstres ordinaires | sanglier 1 → 2 · loup gris 8 → 11 · ours brun 13 → 16 · loup de brume 11 → 13 · harfang 7 → 12 · ours des falaises 13 → 16 · vipère 13 → 16 · tortue 20 → 22 · lynx 13 → 18 · cerf 18 → 24 | aucune mort en 27 h ; le harfang n'entamait que 13 % des PV pour 15 au moins ; arrivé reposé, le bot n'achetait plus que 1,9 potion par heure pour 3 au moins (tortue, cerf, revenant) |
| Rayon de meute | loup de brume 2 → 8 u · harfang 4 → 9 u · lynx 1 → 10 u | dans un camp, les têtes sont à plusieurs pas l'une de l'autre : aux anciens rayons, plus personne ne répondait |
| Attaque à vue | vipère 4,5 → 6 u · lynx 4,5 → 7 u | même raison ; à 7 u, la vipère tuait 4,1 fois par heure en foule |
| Dégâts de Griffe-Blanche | 26 → 24 | sa frappe lourde s'ajoute à ses coups : 91 % des PV perdus avant elle |
| Vieux Solitaire | 330 → 380 PV · dégâts 11 → 12 | combat de 9,97 s, sous les 10 s ; 39 % des PV perdus pour 40 au moins |
| PV du cerf de givre | 540 → 525 | combat de 10,1 s, au-dessus des 10 s |

Réglages du monde solide et de la nouvelle arrivée (le décor rallonge les trajets, les corps changent les mêlées, et les
quêtes du village s'ouvrent une à une) :

| Constante | Avant → après | Pourquoi (scénario A) |
|---|---|---|
| Défense de sanglier | 65 → 75 % | les détours sortaient trois niveaux de leur fourchette : 5,7 min au 3 (5,4 au plus), 7,2 au 4 et 14,4 au 5 (14,3 au plus) |
| XP de « Tenir la lisière », « Le Vieux Solitaire », « Le Vieux Verger », « La meute des Ombres », « Trophées de meute » | + 15 % (229 → 265, 270 → 310, 160 → 185, 290 → 335 deux fois) | même raison |
| XP de « Les défenses du forgeron » et « La lame du village » | 120 → 90, 150 → 60 | la chaîne du village se fait maintenant d'une traite : le niveau 2 tombait à 1,2 min, pour 1,4 au moins |
| « Renfort aux Bois des Ombres » | niveau 4, 245 XP → niveau 6 après « La meute des Ombres », 650 XP | trois chasses au loup gris s'ouvraient en même temps ; XP au barème de son nouveau niveau |
| « Neuf pierres debout » | niveau 4, 160 XP → niveau 5, 250 XP | une visite de moins au niveau 4 ; XP au barème |
| « Du sel pour l’auberge », « Les ailes du moulin » et contrats de la Lisière | niveaux 2 et 1 → 3, XP au barème du niveau 3 | la première sortie d'abord, les à-côtés ensuite |
| Griffe d'ours | 60 → 75 % | niveau 9 à 21,6 min, pour 20,3 au plus : la moitié de ce temps passait à chercher les griffes du palier 3 |
| XP du « Repaire des vieux ours » | 551 → 1 458 | même raison ; retour au barème (les cinq baisses dataient d'un niveau 9 trop court) |
| PV du Roi déchu | 1 500 → 1 400 | duel de 25,5 s, pour 25 au plus |
| Rayon de meute | harfang 9 → 8 u · lynx 10 → 9 u | une meute entoure maintenant sa proie, et la frappe puissante n'en touche plus qu'une partie : Falaises à 5,9 morts par heure en foule, Crêtes à 4,1 en solo, pour 4 au plus |

Réglage du 2 janvier : la durée du niveau 4 dépassait de peu sa fourchette (7,27 min pour 7,2 au plus) ;
l'XP de sa quête principale « La meute des Ombres » monte d'un pas de +15 % (335 → 385), sans rien changer
d'autre au barème.

Fourchettes recentrées, parce que la structure du monde a changé et non pour excuser un écart :

| Fourchette | Avant → après | Pourquoi |
|---|---|---|
| Durée du niveau 1 | 0,4-0,8 → 0,6-1,2 min | le premier camp est à douze secondes de marche du village (73 u), et la quête s'y rend et en revient |
| Durée du niveau 2 | 0,5-1,1 → 1,4-3 min | niveau de livraisons : deux allers à la Lisière (57 u) et un au hameau (118 u) |
| Durée du niveau 6 | 3,8-8 → 6,5-13,5 min | niveau de messager (Bois → Landes, puis rapport au village) : 1,5 min de marche en plus pour ses seules quêtes, et chaque retour au village pour vendre ou s'équiper passe de 70 à 208 u ; il durait déjà 8,1 min |
| Contenu épuisé | 3,4-6 → 4,2-7,2 h | une septième zone, un sixième palier et 27 quêtes de plus |
| XP par heure en foule | 21 600-37 800 → 29 700-51 900 | même règle (0,8 à 1,4 fois le solo), nouveau solo |

Réglages antérieurs toujours en place : PV du loup gris 170 → 187 (combat de 4,9 s, sous les 5 s) ; meute du loup gris
3 → 0 u (le Bois tuait 8 fois par heure) ; dégâts de la Vieille Écaille 28 → 25 (96 % des PV perdus).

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

- Entre joueurs et monstres, c'est le client qui s'écarte : le serveur ne l'impose pas (un vieux client, un bot ou un
  client modifié passe au travers). Ni relief ni hauteur côté serveur : un coup passe par-dessus un mur.
- Pas de comptes : la sauvegarde tient au jeton gardé par le navigateur (pas de récupération ni de
  changement d'appareil).
- Au niveau 16, équipement complet, il reste les contrats du jour, les primes de Rowan, le jardin et le foyer, sans
  récompense de combat, et les lieux-dits manqués : relever le niveau maximal est la vraie suite.
- La découverte des zones verrouillées se limite à la chaîne d'exploration (les passages de terrain ne déverrouillent aucune zone).
- Côté Node, rien n'est sauvegardé entre deux lancements du serveur sans `DATA_DIR`.
- Pas d'anti-triche avancé, pas de groupes/guilde ni d'échanges entre joueurs.
- Rendus et ressenti non mesurés dans un navigateur ici (tests automatisés + build seulement).
