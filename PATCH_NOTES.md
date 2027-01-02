# Notes de patch

## 2027-01-02 · La porte et l’eau chaude (#391)

- Au niveau 14, après « Fourrures pour l’hiver », Halvard le veilleur t’envoie dans les Crêtes voir si la porte de givre tient toujours et si l’eau des Sources fumantes fume encore : 1 960 XP et 60 or.
- Halvard se souvient de ta visite : il n’est pas guéri pour autant.

## 2027-01-02 · Le conseil ne cache plus le maire (#388)

- Sur un téléphone tenu debout ou dans une petite fenêtre, les conseils des premiers pas ne s'affichent plus au milieu, en haut : le premier cachait le maire Aldric et son point d'exclamation, qu'il te disait pourtant de rejoindre.

## 2027-01-02 · La flamme que Perrin n’avouait pas (#379)

- Rémi, le gardien du Phare du Ponant, s'est réfugié au Hameau du Gué. Perrin le savait, et n'en disait rien.
- Trois quêtes sans combat, du niveau 3 au niveau 5 : une fiole d'huile à porter au hameau, un croquis d'empreintes que Rowan veut montrer à Perrin, et une flamme à vérifier au bout de la côte.
- Perrin et Rowan se souviennent de presque tout ce que tu as fait pour eux, et te parlent autrement quand ta réputation monte.
- « La route de l'ouest » s'ouvre maintenant après la livraison de l'huile. Si tu l'avais déjà prise, tu la gardes.

## 2027-01-02 · La reine sous l'eau (#382)

- Au Marais du Couchant, Maëlle se repère à la statue engloutie. Après « Plaques pour le bac », au niveau 12, elle te demande d'aller voir jusqu'où l'eau est montée.

## 2027-01-02 · Plus d'herbe dans la forge ni contre les maisons du village (#384)

- L'herbe ne pousse plus sous l'auvent de la forge, ni contre les murs des maisons du village.

## 2027-01-02 · Un monde solide et une vraie arrivée (#387)

- On ne passe plus au travers de rien : murs, meubles, clôtures, charrettes, troncs, rochers et habitants arrêtent ton personnage, qui glisse le long. On entre dans une maison par sa porte, on passe sous les arches, on traverse buissons et fougères.
- Monstres et joueurs ont un corps : on bute dessus et on les contourne. Une meute t'entoure au lieu de s'empiler, les bêtes évitent les arbres, et cerné de toutes parts tu passes quand même : personne ne peut t'enfermer.
- Nouvelle arrivée : quelques phrases devant l'île vue d'en haut, puis la vue descend jusqu'à ton personnage, à la porte du village.
- Fini l'avalanche de quêtes : au début, une seule à la fois, qui te présente le village un habitant après l'autre. Le foyer s'ouvre au niveau 2, les contrats d'Edda et les primes de Rowan au niveau 3.
- Quatre conseils courts, chacun au moment où il sert, avec tes propres touches. Sans quête en cours, le suivi te dit qui a besoin de toi et la flèche y mène.
- L'écran d'accueil présente le jeu à qui vient pour la première fois, et les étiquettes des habitants n'encombrent plus la vue : de loin, on ne voit que ceux qui ont quelque chose à te dire.
- Nouvelle icône dans l'onglet et sur l'écran d'accueil : une épée dont la lame est une feuille.
- Débuts retouchés : les sangliers laissent une défense trois fois sur quatre, les contrats et primes de la Lisière paient mieux, et Tomas ne demande plus trois chasses au loup en même temps. Les quêtes que tu avais acceptées se rendent comme avant.
- Plus loin, les ours des falaises laissent plus souvent leurs griffes, leur première chasse paie autant que les autres, les meutes de harfangs et de lynx s'éveillent d'un peu moins loin, et le Roi déchu a un peu moins de vie (1 400 PV au lieu de 1 500).
- Corrigé : en reculant ou en tournant la vue sans marcher, des pans de forêt manquaient au bord de l'écran.

## 2027-01-01 · Chaîne de modèles : budget partagé, modèles morts remplacés

- Chaque modèle restant de la chaîne réserve sa part du budget (`OPENCODE_MIN_SHARE_S`, 420 s) : fini les modèles expédiés en 3 s sur un mur de quota, qui ont fait échouer l'atelier de recherche du 1er janvier.
- Deux modèles retirés du catalogue Kilo sont remplacés dans les chaînes par défaut : `z-ai/glm-5.3:free` et `nvidia/nemotron-3-ultra-550b-a55b:free` cèdent la place à `nvidia/nemotron-3.5-super-vl:free`.
- L'atelier de recherche dispose de 50 min de budget (65 min de job) au lieu de 45.

## 2027-01-01 · Le grand monde (#371)

- L'île passe de 200 à 600 m de large : la traverser à pied prend plus d'une minute et demie. Elle est ronde, avec ses plages, une rivière, des étangs, deux kilomètres de routes et un horizon de montagnes.
- Une septième région, les Ruines de Valombre (niveaux 15 à 17) : revenants, spectres, le Roi déchu, une chaîne de dix quêtes et le sixième palier d'arme et d'armure à la forge.
- Le Hameau du Gué, au sud du village : auberge, moulin, Odon, Jehanne et neuf quêtes.
- 23 lieux-dits à découvrir (phare, épave, mine, cathédrale, cercle de pierres…) : la première visite rapporte de l'XP, et certaines quêtes y mènent.
- Les monstres vivent dans 32 camps : entre deux camps, on voyage sans se battre. Les passages de traverse suivent la nouvelle carte.
- Chaque élite prépare une frappe lourde : le sol s'allume pendant une seconde, écarte-toi ou esquive.
- 27 nouvelles quêtes, et des habitants qui se souviennent de ce que tu as fait pour eux.
- Le monde est entièrement redessiné : relief continu, forêts, bruyères, roseaux et neige propres à chaque région, eau animée, brume, lumière et ciel qui changent au fil d'une journée de 14 minutes, la même pour tout le monde.
- Personnages, habitants et monstres remodelés et animés de la tête aux pieds : ils marchent, courent et frappent sans raideur.
- Toute l'interface est refaite : mini-carte ronde, carte de l'île qui se colorie en explorant, cadres du personnage et de la cible, barre d'action à icônes avec recharge visible, suivi des quêtes avec distance et direction, sac en grille, boutique, forge, menu, tableau d'honneur, écran d'accueil et icône de l'application.
- La caméra passe au-dessus des collines ; arbres, rochers et murs s'effacent devant ton personnage, qui reste toujours visible.
- Jardin, primes et foyer prennent place dans ce monde : Sylvie a son carré de fleurs au village et une septième graine à débloquer, les primes de Rowan se suivent comme une quête, carte et direction comprises, et mènent jusqu'à Valombre, la porte de ta chaumière s'ouvre au sud du village.
- Plus fluide : le monde se construit autour de toi à l'arrivée, la carte graphique reçoit environ deux à cinq fois moins d'ordres de dessin, et le serveur envoie jusqu'à deux fois moins de données par joueur, tout en montrant plus loin devant toi.
- Monter de niveau demande plus d'XP qu'avant, mais monstres et quêtes en donnent plus. Niveaux, or, objets, quêtes et zones ouvertes de tes personnages sont conservés.
- Pipeline d'auto-développement : chaque jour, un atelier conçoit une extension complète (zone, hameau, chaîne de quêtes, élite, fonctionnalité) et un audit cherche des bugs prouvés par un test.

## 2027-01-01 · Des graines pour Sylvie : quête d'introduction Mira → Sylvie (#374)
- Nouvelle quête de livraison `q-graines-sylvie` : après « Bienvenue à Clairière-du-Vent », Mira la marchande confie un sachet de graines à remettre à Sylvie la jardinière (15 XP, 8 or, barème des livraisons d'introduction niveau 1).
- Objet de quête `sachet-de-graines` (non vendable, non revendable, sans soin), remis à l'acceptation et consommé au rendu ; copie Cloudflare identique.
- Table des quêtes de `docs/GAMEPLAY.md` mise à jour et tests de contenu/parité ajoutés.

## 2026-12-31 · Foyer personnel : aménager sa maison avec l'or et le butin (#256)
- Nouveau foyer personnel à Clairière-du-Vent : 4 pièces (halte, atelier, salle des trophées, jardin) et 12 meubles/trophées payés en or et en matériaux excédentaires (butin des zones, potions), sans aucun bonus de combat.
- Construction atomique côté serveur via `use{foyer:build:<id>}` : niveau, prérequis, or et quantités vérifiés avant tout débit ; refus explicites (« Niveau 14 requis », « Déjà construit », etc.).
- État `home` conservé dans le profil sauvegardé (reconnexion, redémarrage Node, redéploiement Cloudflare) ; anciens profils lisibles avec un foyer vide, bots et équilibrage inchangés.
- Feuille Foyer accessible au clavier (H), depuis le menu et via le bouton 🏠 contextuel au village, avec boutons accessibles (≥ 44 px) et raisons de refus annoncées.
- Catalogue et règles pures dans `server/src/gameplay.ts` (+ copie Cloudflare identique), protocole additif (`home?` dans `PlayerProgress` et le catalogue), client `hud.ts`/`main.ts`/`menu.ts`/`input.ts`, documentation `docs/GAMEPLAY.md` et tests dédiés.

## 2026-12-31 · Jardin de Clairière : cultures quotidiennes et Herbier des six zones (#340)
- Sylvie la jardinière s'installe au village : elle vend la graine de prairie, fait planter et récolter sur une parcelle unique dont la maturation suit le minuit UTC, et débloque les cinq autres variétés contre un panier de butins de zone.
- Règles pures `plantSeed`, `harvestGarden`, `unlockSeed`, `buyGardenSeed`, `sanitizeGarden` et `hasGarden` dans `server/src/gameplay.ts` (copie identique `server/cloudflare/src/gameplay.ts`), état `garden` persisté dans le profil par `server/src/engine.ts` (copie CF) : aucun tick, alarme ni écriture périodique, mûrissement calculé avec `now`.
- Protocole étendu sans nouveau message par tick (`garden` optionnel dans la progression, actions `shop` `plant`/`harvest`/`unlock-seed`/`seed`) ; modèle 3D de Sylvie et fiche Jardin accessible dans `client/src/hud.ts` et `client/src/main.ts`, compteur Herbier n/6 dans l'onglet Collection.
- Fleurs invendables sans or, XP ni bonus de combat ; `docs/GAMEPLAY.md` et tests `tests/garden.test.ts`, `tests/engine.test.ts`, `tests/content-models.test.ts`.

## 2026-12-31 · Primes de chasse répétables de Rowan (#286)
- Rowan propose une prime de chasse répétable adaptée au niveau et aux zones déverrouillées (une seule active, cible unique, compteur sur les seuls monstres demandés), rendue près de lui contre 25–1 175 XP et 16–64 or selon la zone, avec abandon et délai anti-abus de 60 s.
- État de la prime et progression persistés dans le profil ; nouveau message `bounty` et vue `BountyView` dans `PlayerProgress` (mêmes copies Node/Cloudflare/client).
- Journal (prime active), feuille de Rowan (boutons « Accepter la prime », « Rendre la prime », « Abandonner la prime ») et marqueur de PNJ mis à jour, sans nouveau panneau HUD.
- `docs/GAMEPLAY.md` documente les primes ; tests de règles pures, de moteur (progression, refus, récompense unique, abandon, persistance) et de parité ajoutés.

## 2026-12-31 · Dialogues de réputation pour Edda la crieuse (#367)
- Edda la crieuse débloque deux lignes de dialogue aux paliers de réputation de 25 et 50 points, ajoutées à son accueil existant dans l’ordre des paliers, sans nouveau panneau, protocole ni changement d’équilibrage.
- Textes ajoutés dans `server/src/gameplay.ts` et copie identique `server/cloudflare/src/gameplay.ts` ; test dédié dans `tests/gameplay.test.ts` et note dans `docs/GAMEPLAY.md`.

## 2026-12-31 · La médaille des Crêtes, retour au veilleur (#362)
- Nouvelle quête de livraison `q-medaille-cretes` : après « Le rapport du veilleur », le maire Aldric confie la `medaille-des-cretes` à rapporter à Halvard aux Crêtes de Givre (2 250 XP, 150 or).
- Objet de quête `medaille-des-cretes` non vendable, sans nouveau type d'objectif ni changement de protocole ; copie Cloudflare identique.
- Tests de contenu et moteur (offre, remise, consommation, abandon) et documentation `docs/GAMEPLAY.md` mis à jour.

## 2026-12-31 · Rencontres itinérantes : le colporteur égaré (#316)
- Un PNJ temporaire par joueur apparaît hors du village, dans une zone sauvage nommée, après 8 s sans combat ; il ignore le joueur s'il expire (45 s) et respecte un cooldown de 120 s.
- Interaction unique par le bouton « Parler » / touche T existant : une potion de soin (plafonnée à 2 dans le sac) ou un conseil de zone, appliqué côté serveur une seule fois.
- Rendu réutilisant le pipeline PNJ du client (modèle, étiquette et marqueur `!`) dans `client/src/entities.ts` et `client/src/main.ts` ; aucun nouveau panneau HUD.
- Tests moteur sur l'apparition hors zone sûre/en combat, la non-duplication, l'expiration et le cooldown (`tests/engine.test.ts`) ; copies Cloudflare identiques.

## 2026-12-31 · Tableau d'honneur du village (#272)
- Onglet « Honneur » dans le menu (Échap) : classement consultatif des aventuriers connectés (humains et bots) trié par niveau puis XP puis nom, limité à 20 entrées, avec la marque « vous » et le nombre de quêtes rendues.
- Protocole : nouveau message client `leaderboard` et réponse ciblée `leaderboard { entries, online }`, sans identifiant interne ni jeton ; le client rafraîchit uniquement à l'ouverture et toutes les 5 s tant que l'onglet est ouvert.
- Moteur partagé Node/Cloudflare (`leaderboardFor`), rendu accessible mobile/desktop du panneau et tests dédiés (`tests/leaderboard.test.ts`).

## 2026-12-31 · Raccourcis de terrain : passages de traverse (#325)
- Ajout de cinq passages fixes et bidirectionnels entre zones voisines (`Lisière ↔ Bois des Ombres`, `Bois ↔ Landes`, `Landes ↔ Falaises`, `Falaises ↔ Marais`, `Marais ↔ Crêtes`), dans le module pur `shortcuts.ts` (copies identiques `server/src`, `server/cloudflare/src`, `client/src`).
- Canalisation serveur de 1,5 s via le message `use` existant (`shortcut:<id>`) : refus si mort, combat récent (5 s, même règle que la pierre de rappel), destination verrouillée ou cooldown de téléportation ; annulation sans pénalité au déplacement, aux dégâts, à la mort ou à un nouvel usage. Téléport au point jumeau, poursuites lâchées, cooldown partagé de 3 s, aucun objet/or/XP consommé et aucun déverrouillage de zone.
- Bouton contextuel « Franchir le passage » (touche T au clavier, priorité aux PNJ), repères de décor aux deux extrémités (cairn, corde, poteaux), marqueurs de carte libellés avec état ouvert/verrouillé et légende.
- Tests (`tests/shortcuts.test.ts`, `tests/engine.test.ts`) et documentation (`docs/GAMEPLAY.md`) mis à jour.

## 2026-12-31 · Équilibrage : morts aux Falaises du Sud (#350)
- Dégâts du Harfang des falaises (type le plus meurtrier de la zone) ramenés de 8 à 7 (−10 %, un pas) dans `server/src/mobs.ts` (copie identique dans `server/cloudflare/src/mobs.ts`) pour ramener `zones.falaises.deathsPerHour` dans sa fourchette (≤ 4).
- `docs/GAMEPLAY.md` et test de régression `tests/mobs.test.ts` mis à jour avec la nouvelle valeur.

## 2026-12-31 · Équilibrage : morts en Lisière (#349)
- Dégâts du Sanglier des bois ramenés de 2 à 1 (−1, un pas) dans `server/src/mobs.ts` (copie identique dans `server/cloudflare/src/mobs.ts`) pour ramener `zones.lisiere.deathsPerHour` dans sa fourchette (≤ 0).
- `docs/GAMEPLAY.md` et tests de régression (`tests/mobs.test.ts`, `tests/engine.test.ts`, `tests/balance.test.ts`, `tests/sync-v2.test.ts`) mis à jour avec la nouvelle valeur.

## 2026-12-31 · Dialogues de réputation pour Rowan et Bruni (#351)
- Rowan le chasseur et Bruni la forgeronne débloquent une ligne de dialogue supplémentaire au palier de réputation d'Edda de 25 points (même seuil que Mira), sans changement de mécanique ni de protocole.
- Textes ajoutés dans `server/src/gameplay.ts` et copie identique `server/cloudflare/src/gameplay.ts`, test dédié dans `tests/gameplay.test.ts`.

## 2026-12-30 · Sanglier des bois : indicateur déjà dans la cible (#327)
- Aucun changement de règle de jeu : sur master, le Sanglier des bois est déjà à 2 dégâts (`server/src/mobs.ts`, copie identique `server/cloudflare/src/mobs.ts`) et `mobs.sanglier.hpLost` vaut 0,09, ce qui est dans la fourchette dédiée `pv-perdus-sanglier` (4 à 15 %) définie par #346/#347.
- L'ancienne cible générale (15 à 35 %) citée par #327 est remplacée par cette fourchette dédiée ; remonter les dégâts du sanglier pour l'atteindre ferait ressortir `zones.lisiere.deathsPerHour` de sa fourchette (zone d'apprentissage sans mort).

## 2026-12-30 · Équilibrage : morts en Lisière (#335)
- Dégâts du Sanglier des bois ramenés de 3 à 2 (−1, un pas) dans `server/src/mobs.ts` (copie identique dans `server/cloudflare/src/mobs.ts`) pour ramener `zones.lisiere.deathsPerHour` dans sa fourchette (≤ 0).
- `docs/GAMEPLAY.md` et tests de régression (`tests/mobs.test.ts`, `tests/engine.test.ts`, `tests/balance.test.ts`, `tests/sync-v2.test.ts`) mis à jour avec la nouvelle valeur.

## 2026-12-30 · Équilibrage : le sanglier a sa propre fourchette de PV perdus
- Le sanglier des bois sort de l'indicateur `pv-perdus` (15 à 35 % des PV max) et reçoit sa propre ligne `pv-perdus-sanglier` (4 à 15 %) dans `scripts/bots/balance-targets.json` : la Lisière, zone d'apprentissage, exige zéro mort par heure, ce qui interdisait la fourchette générale. Les deux cibles ne se contredisent plus (elles faisaient osciller les dégâts du sanglier entre 2 et 6).
- Documentation `docs/GAMEPLAY.md` ajustée ; aucun changement de gameplay.

## 2026-12-30 · Équilibrage du niveau 1 : livraisons d'introduction à 15 XP (#328)
- XP des deux livraisons d'introduction du village, « Bienvenue à Clairière-du-Vent » et « La voix du village », ramenée de 40 à 15 (un pas de −15 %, `server/src/gameplay.ts` puis copie identique dans `server/cloudflare/src/gameplay.ts`) : la simulation solo mesurée `levels.1.minutes` à 0,46 min (fourchette 0,4 à 0,8), niveau 1 dans sa fourchette.


## 2026-12-30 · Équilibrage : assistRange lynx des neiges réduite aux Crêtes (#319)
- Lynx des neiges (Crêtes de Givre, monstre de meute) : rayon d'assistance ramené de 2 à 1 u (−1 u, un pas) pour réduire les morts par heure (cible `zones.cretes.deathsPerHour`, fourchette ≤ 4).
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l'identique, documentation et tests ajustés.

## 2026-12-30 · Équilibrage : dégâts du cerf de givre aux Crêtes (#319)
- Cerf de givre (Crêtes de Givre, type le plus meurtrier de la zone) : dégâts ramenés de 20 à 18 (−10 %, un pas) pour réduire les morts par heure aux Crêtes (cible `zones.cretes.deathsPerHour`, fourchette ≤ 4).
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l'identique, `docs/GAMEPLAY.md` et test de régression ajustés.

## 2026-12-30 · Équilibrage : deathsPerHour = 8.24 (fourchette 0,5 à 3) (#334)
- Dégâts de la Vipère des roseaux (Marais du Couchant, type le plus meurtrier de la pire zone) ramenés de 14 à 13 (−1, un pas, ≈ −7 %) dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare) pour réduire les morts par heure (cible `deathsPerHour`, fourchette 0,5 à 3).
- `docs/GAMEPLAY.md` et le test vitest des mobs mis à jour avec la nouvelle valeur.

## 2026-12-30 · Quête de forge « Des bois pour la forge » (#336)
- Nouvelle quête de collecte `q-bois-forge` « Des bois pour la forge » confiée par Bruni aux Crêtes de Givre (niveau 14, après « Des fourrures pour la forge » et « Des bois pour les lances ») : rapporter 6 bois de cerf givré contre 3 530 XP, 100 or et une grande potion.
- Définition ajoutée dans `server/src/gameplay.ts` et copie identique côté Cloudflare, documentation `docs/GAMEPLAY.md` à jour, test dédié dans `tests/gameplay.test.ts`.

## 2026-12-30 · Quête de Cael : une commande de pointes pour Bruni (#329)
- Nouvelle quête de livraison `q-commande-cael` « Une commande de pointes pour Bruni » : après « Des plumes pour les flèches » (niveau 8, Falaises du Sud), Cael confie la « Commande de Cael » (📦) à remettre à Bruni la forgeronne au village (640 XP, 30 or, potion de soin).
- Objet `commande-de-cael` remis à l’acceptation puis consommé à la remise ; catalogue identique côté Node et Cloudflare, documentation `docs/GAMEPLAY.md` et test dédié à jour.

## 2026-12-29 · Retrait du code mort des événements aléatoires (#324)
- Suppression du bloc « Événements aléatoires » jamais branché dans `server/src/gameplay.ts` et sa copie `server/cloudflare/src/gameplay.ts` (état global mutable, `Math.random`/`Date.now` hors contrat du moteur).
- Suppression des tests associés dans `tests/gameplay.test.ts` ; les deux copies de `gameplay.ts` restent identiques et aucun comportement de jeu n’est modifié.

## 2026-12-29 · Équilibrage : zones.marais.deathsPerHour = 7.2 (fourchette ≤ 4) (#318)
- Vipère des roseaux (Marais du Couchant, monstre le plus meurtrier de la zone) : dégâts ramenés de 14 à 13 (−10 %, un pas) dans `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` (copies identiques) pour réduire les morts par heure dans le marais.
- `docs/GAMEPLAY.md` et le test vitest des mobs mis à jour avec la nouvelle valeur.

## 2026-12-29 · Piquets pour la lisière : une collecte pour Perrin (#320)
- Nouvelle quête `q-piquets-perrin` « Piquets pour la lisière » donnée et rendue par Perrin l’éclaireur : après « Tenir la lisière », au niveau 3, collecter 6 défenses de sanglier pour fortifier la palissade de l’avant-poste (162 XP et 20 or).
- Catalogue identique côté Node et Cloudflare, documentation `docs/GAMEPLAY.md` mise à jour, test de contenu ajouté.

## 2026-12-29 · Équilibrage : zones.cretes.deathsPerHour = 8.83 (fourchette ≤ 4) (#319)
- Lynx des neiges (Crêtes de Givre) : dégâts ramenés de 17 à 13 (−24 %, deux pas de 10 %, arrondi) pour réduire les morts par heure aux Crêtes (cible `deathsPerHour`), le pas unique (17 → 15) n’ayant pas suffi selon la simulation A/B.
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l’identique, `docs/GAMEPLAY.md` et test de régression ajustés.

## 2026-12-28 · Un sachet pour Mira : Ysolde envoie des herbes au village (#315)
- Nouvelle quête de livraison `q-sachet-ysolde` « Un sachet pour Mira » : après « La brume en flacon » (niveau 7), Ysolde l’ermite confie un « Sachet d’herbes » (🌿) à remettre à Mira la marchande (490 XP et 30 or).
- Objet `sachet-d-herbes` remis à l’acceptation puis consommé à la remise ; catalogue identique côté Node et Cloudflare, documentation `docs/GAMEPLAY.md` et tests dédiés mis à jour.

## 2026-12-29 · Équilibrage : dégâts du loup gris réduits au Bois des Ombres (#309)
- Loup gris (Bois des Ombres) : dégâts ramenés de 9 à 8 (un pas, ≈ −10 %) pour réduire les morts par heure dans la zone (cible `zones.bois-sombres.deathsPerHour`, fourchette ≤ 4).
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l’identique, documentation `docs/GAMEPLAY.md` et test de régression ajustés.

## 2026-12-29 · Équilibrage : Bois des Ombres moins meurtrier (#309)
- Croc-Noir, alpha de la meute (Bois des Ombres) : dégâts ramenés de 14 à 13 (un pas, ≈ −7 %) pour réduire les morts par heure dans la zone (cible `zones.bois-sombres.deathsPerHour`, fourchette ≤ 4). Le rayon d’assistance du loup gris est déjà à 0 (non réductible), le nerf porte donc sur les dégâts du type le plus meurtrier de la zone.
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l’identique, documentation `docs/GAMEPLAY.md` et test de régression ajouté.

## 2026-12-28 · Équilibrage : Falaises du Sud moins meurtrières (#310)
- Dégâts du Harfang des falaises (type le plus meurtrier des Falaises du Sud) ramenés de 12 à 8 (−10 % par pas, quatre pas sur la même constante) dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare) pour ramener `zones.falaises.deathsPerHour` dans sa fourchette (≤ 4) ou réduire l'écart d'au moins la moitié.
- `docs/GAMEPLAY.md` et les tests vitest des mobs mis à jour avec la nouvelle valeur.

## 2026-12-28 · Livraison de Bruni : un couteau aiguisé pour Rowan (#311)
- Nouvelle quête de livraison `q-couteau-rowan` « Un couteau pour Rowan » : après « Un bon pour la forge », Bruni la forgeronne confie un « Couteau aiguisé » (🔪) à remettre à Rowan le chasseur (niveau 1, 40 XP et 8 or).
- Objet `couteau-aiguise` remis à l’acceptation puis consommé à la remise ; catalogue identique côté Node et Cloudflare, documentation `docs/GAMEPLAY.md` à jour.

## 2026-12-28 · Équilibrage : deathsPerHour = 8.24 (fourchette 0,5 à 3) (#303)
- Lynx des neiges (Crêtes de Givre, monstre de meute de la pire zone) : rayon d'assistance de meute ramené de 4 à 3 u (−1 u, un pas) pour réduire les morts par heure (cible `deathsPerHour`, fourchette 0,5 à 3).
- Cerf de givre (Crêtes de Givre) : dégâts ramenés de 22 à 20 (≈ −9 %, un pas) pour réduire les morts par heure (cible `deathsPerHour`, fourchette 0,5 à 3).
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l’identique, documentation `docs/GAMEPLAY.md` et test de régression ajustés.

## 2026-12-28 · Équilibrage : deathsPerHour suite (#308)
- Lynx des neiges (Crêtes de Givre) : rayon d'assistance de meute ramené de 3 à 2 u (−1 u, un deuxième pas) pour réduire encore les morts par heure (cible `deathsPerHour`, fourchette 0,5 à 3).
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l’identique, documentation `docs/GAMEPLAY.md` et tests de régression ajustés.

## 2026-12-28 · Équilibrage : dégâts du sanglier en Lisière (#304)
- Dégâts du Sanglier des bois ramenés de 4 à 3 (−1, un pas) dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare) pour ramener `zones.lisiere.deathsPerHour` dans sa fourchette (≤ 0).
- `docs/GAMEPLAY.md` et tests du moteur/mobs mis à jour avec la nouvelle valeur.

## 2026-12-28 · Nouvelle ligne de dialogue pour Mira à réputation 2 (#305)
- Mira la marchande débloque une ligne de dialogue à partir de 25 points de réputation d’Edda : « Avec 25 points de réputation, vos potions coûtent 10 % moins cher chez moi. »
- Ligne ajoutée dans `NpcDef` (`server/src/gameplay.ts`, copie identique Cloudflare), affichée via le catalogue d’accueil du joueur, sans changement de protocole ni de persistance ; test dédié dans `tests/gameplay.test.ts` et `tests/engine.test.ts`, documentation `docs/GAMEPLAY.md` à jour.

## 2026-12-26 · Équilibrage : meute du lynx des neiges aux Crêtes (#274)
- Lynx des neiges (Crêtes de Givre, monstre de meute de la pire zone) : rayon d'assistance de meute ramené de 5 à 4 u (−1 u, un pas) pour réduire les morts par heure (cible `deathsPerHour`, fourchette 0,5 à 3).
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l’identique, documentation `docs/GAMEPLAY.md` et test de régression ajustés.

## 2026-12-26 · Équilibrage : dégâts du cerf de givre aux Crêtes (#274)
- Cerf de givre (Crêtes de Givre) : dégâts ramenés de 25 à 22 (−10 %, un pas) pour réduire les morts par heure, le cerf étant le type le plus meurtrier de la pire zone (cible `deathsPerHour`, fourchette 0,5 à 3).
- `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` mis à jour à l’identique, documentation `docs/GAMEPLAY.md` et test de régression ajustés.

## 2026-12-26 · Avis pour la lisière : Edda envoie un avis à Perrin (#291)
- Nouvelle quête de livraison `q-avis-perrin` « Avis pour la lisière » : après « La voix du village » (niveau 2), Edda la crieuse confie l'« Avis d'Edda » (📣) à remettre à Perrin à l'avant-poste de la Lisière (40 XP et 10 or).
- Objet `avis-d-edda` remis à l'acceptation puis consommé à la remise ; catalogue identique côté Node et Cloudflare, documentation `docs/GAMEPLAY.md` à jour.

## 2026-12-26 · Équilibrage : dégâts du sanglier (#289)
- Dégâts du Sanglier des bois ramenés de 5 à 4 dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare) : la simulation solo ramène les morts en Lisière dans leur fourchette (≤ 0 par heure).
- `docs/GAMEPLAY.md` et tests du moteur mis à jour avec la nouvelle valeur.

## 2026-12-26 · Équilibrage : zones.bois-sombres.deathsPerHour = 8.13 (fourchette ≤ 4) (#290)
- Rayon d'assistance (meute) du loup gris réduit de 1 à 0 u dans `server/src/mobs.ts` et `server/cloudflare/src/mobs.ts` (copie identique) : frapper un loup gris n'attire plus les autres loups, ce qui ramène les morts par heure au Bois des Ombres dans la fourchette ; aucun autre paramètre modifié.

## 2026-12-27 · Équilibrage : zones.marais.deathsPerHour = 22.05 (fourchette ≤ 4) (#296)
- Constante : damage de la tortue des vases, type le plus meurtrier du Marais, réduit de 10 % dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare) : 22 → 20.
- `docs/GAMEPLAY.md` et test des mobs mis à jour avec la nouvelle valeur.

## 2026-12-27 · Un bon pour la forge : Aldric envoie le joueur chez Bruni (#297)
- Nouvelle quête de livraison `q-bon-bruni` « Un bon pour la forge » : après « Bienvenue à Clairière-du-Vent » et « Le rapport du chasseur », Aldric confie un « Bon de commande » à remettre à Bruni la forgeronne (niveau 1, 40 XP et 8 or).
- Objet `bon-de-commande` remis à l’acceptation puis consommé à la remise ; catalogue identique côté Node et Cloudflare, documentation `docs/GAMEPLAY.md` à jour.

## 2026-12-27 · Équilibrage : Falaises du Sud moins meurtrières (#300)
- Dégâts de l'Ours des falaises ramenés de 17 à 13 (−10 % puis −10 %) dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare) pour faire entrer `zones.falaises.deathsPerHour` dans sa fourchette ≤ 4.
- Dégâts du Patriarche des falaises ramenés de 18 à 14 (−10 % puis −10 %) dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare).
- `docs/GAMEPLAY.md` et le test vitest des mobs mis à jour avec les valeurs finales.


## 2026-12-27 · Les grigris de Mira (#301)
- Nouvelle quête de collecte `q-grigris-mira` « Les grigris de Mira » chez Mira (niveau 7, après « Un colis pour l'éclaireur » et « La brume en flacon ») : rapporter 3 crocs de loup et 3 essences de brume pour 880 XP et 40 or.
- Définition identique côté Node et Cloudflare, test dédié dans `tests/gameplay.test.ts` et documentation `docs/GAMEPLAY.md` mise à jour (51 quêtes, 64 632 XP).

## 2026-12-26 · La voix du village : Aldric envoie le joueur chez Edda (#285)
- Nouvelle quête de livraison `q-proclamation-edda` « La voix du village » : après « Bienvenue à Clairière-du-Vent », Aldric confie la « Proclamation du maire » à remettre à Edda la crieuse (niveau 1, 40 XP et 8 or), qui affiche les contrats du jour.
- Objet `proclamation-du-maire` remis à l’acceptation puis consommé à la remise ; catalogue identique côté Node et Cloudflare, documentation `docs/GAMEPLAY.md` à jour.

## 2026-12-25 · Quête Bruni : des fourrures pour la forge (#276)
- Nouvelle quête « Des fourrures pour la forge » chez Bruni (niveau 13, Crêtes de Givre, après « Des plaques pour la forge » et « Fourrures pour l’hiver ») : rapporter 8 fourrures de givre pour 3 040 XP, 100 or et une grande potion.
- Documentation `docs/GAMEPLAY.md` mise à jour (table des quêtes et total d’XP).

## 2026-12-25 · Équilibrage : dégâts du sanglier (#278)
- Dégâts du Sanglier des bois ramenés de 6 à 5 dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare) : la simulation solo ramène les morts en Lisière dans leur fourchette (≤ 0 par heure).
- `docs/GAMEPLAY.md` et test du moteur mis à jour avec la nouvelle valeur.

## 2026-12-25 · Équilibrage : dégâts du sanglier (#275)
- Dégâts du Sanglier des bois ramenés de 7 à 6 dans `server/src/mobs.ts` (copie identique dans le worker Cloudflare) : la simulation solo ramène les morts en Lisière dans leur fourchette (≤ 0 par heure).
- `docs/GAMEPLAY.md` et test du moteur mis à jour avec la nouvelle valeur.

## 2026-12-26 · Rapports des avant-postes : Landes, Falaises, Marais (#281)
- Trois nouveaux rapports à livrer au maire Aldric : « Le rapport de l'ermite » (Ysolde, niveau 9, 880 XP et 40 or), « Le rapport de la guetteuse » (Cael, niveau 10, 1 000 XP et 50 or) et « Le rapport de la passeuse » (Maëlle, niveau 12, 1 690 XP et 70 or), proposés après Œil-Pâle, le Patriarche et la Vieille Écaille, en parallèle des avertissements existants.
- Objets `rapport-d-ysolde`, `rapport-de-cael` et `rapport-de-maelle` remis à l'acceptation puis consommés à la remise ; catalogue identique côté Node et Cloudflare, documentation `docs/GAMEPLAY.md` à jour.

## 2026-12-26 · Équilibrage : zones.falaises.deathsPerHour = 10.4 (fourchette ≤ 4) (#283)
- Constante : damage du patriarche réduit de 10 % (server/src/mobs.ts, server/cloudflare/src/mobs.ts) : 22 → 18.
- Simulation : `zones.falaises.deathsPerHour` repasse de 10,4 à ∼6,5, s'en rapprochant de la fourchette ≤ 4 (écart divisé par 2).
- Constante : damage de l'ours des falaises réduit de un pas (server/src/mobs.ts, server/cloudflare/src/mobs.ts) : 17 → 15.
- Documentation : `docs/GAMEPLAY.md` mise à jour (temps de duel de l'ours des falaises : 17 s → 15 s).

## 2026-12-26 · Équilibrage : zones.falaises.deathsPerHour = 10.4 (fourchette ≤ 4) (#280)
- Constante : damage du patriarche réduit de 10 % (server/src/mobs.ts, server/cloudflare/src/mobs.ts) : 22 → 20.
- Simulation : `zones.falaises.deathsPerHour` repasse de 20.05 à 10,4, s'en rapprochant de la fourchette ≤ 4.

## 2026-12-26 · Équilibrage : meute du loup gris au Bois des Ombres (#279)
- Meute du loup gris : rayon d'assistance ramené de 2 à 1 u (Bois des Ombres, morts par heure dans la fourchette ≤ 4).
- Documentation `docs/GAMEPLAY.md` mise à jour (table des monstres et journal des réglages).

## 2026-12-25 · Quête Bruni : des essences pour la forge (#271)
- Nouvelle quête « Des essences pour la forge » chez Bruni (niveau 7, Landes de Brume, après « Des crocs pour la forge » et « La brume en flacon ») : rapporter 6 essences de brume pour 880 XP et 40 or.
- Documentation `docs/GAMEPLAY.md` mise à jour (table des quêtes et total d’XP).

## 2026-12-25 · Équilibrage du niveau 9 : réglage confirmé (#254)
- « Le repaire des vieux ours » reste à 551 XP : la simulation de référence mesure `levels.9.minutes` à 10,02 min (fourchette 9,8 à 20,3) ; le pas supplémentaire à 468 XP faisait sortir `levels.2.minutes` de sa fourchette.

## 2026-12-25 · Quête Bruni : des plaques pour la forge (#263)
- Nouvelle quête « Des plaques pour la forge » chez Bruni (niveau 11, Marais du Couchant, après « Griffes pour l'établi ») : rapporter 8 plaques de carapace pour 2 180 XP, 70 or et une grande potion.

## 2026-12-25 · Quête « Le rapport du garde » (#266)
- Nouvelle quête de livraison `q-rapport-tomas` : après Croc-Noir, Tomas confie son « Rapport du garde » (`rapport-de-tomas`) à remettre au maire Aldric (niveau 6, 360 XP, 25 or).
- Documentation `docs/GAMEPLAY.md` mise à jour (table des quêtes et total d’XP).

## 2026-12-24 · Rappel du pipeline par le cron Cloudflare (#265)
- Le Worker Cloudflare peut désormais relancer le pipeline AI 4 fois par jour (cron fiable) : le jeton GitHub est publié sur le Worker par le workflow `worker-secret.yml` (secret du dépôt `PIPELINE_DISPATCH_TOKEN` -> secret Worker `GITHUB_DISPATCH_TOKEN`).
- Aucun jeton dans les logs : seule l'étape `wrangler secret put` le voit ; le workflow échoue bruyamment si la publication est impossible.

## 2026-12-24 · Halvard tient un dépôt marchand aux Crêtes (#260)
- Halvard le veilleur vend désormais potion de soin (12 or), grande potion (40 or) et pierre de rappel (30 or) aux Crêtes de Givre, et rachète le butin au même barème que Mira et Maëlle ; remise de réputation d'Edda comprise, sans nouveau panneau HUD.

## 2026-12-24 · Équilibrage du niveau 9 (#254)
- « Le repaire des vieux ours » : XP réduite d'un pas de 15 % (648 → 551 XP) pour rallonger le niveau 9 vers sa cible.

## 2026-12-24 · Quête de collecte « Des bois pour les lances » (#257)
- Halvard propose une nouvelle quête de niveau 14 après « Les seigneurs des crêtes » : rapporter 6 bois de cerf givré contre 3 530 XP et 100 or.
- Le butin des cerfs de givre trouve ainsi un débouché ; catalogue de quêtes identique côté Node et Cloudflare, docs et tests à jour.

## 2026-12-24 · Équilibrage : Landes moins meurtrières (#253)
- Loup de brume : rayon d’appel de meute réduit de 3 à 2 u (`assistRange`) pour ramener les morts/h dans les Landes de Brume sous 4.

## 2026-12-24 · Waypoints rapides (#247)
- Carte (M) : pastille au centre de chaque zone — grise verrouillée, dorée cliquable une fois la zone explorée à 50 %.
- Bouton « Se téléporter » dans la fiche de zone (tactile inclus) ; cooldown de 3 s partagé avec la pierre de rappel.

## 2026-12-23 · Version du build et notes de patch en jeu
- Menu (Échap) : version du build affichée (onglets Infos et Notes de patch).
- Nouvel onglet « Notes de patch » : cet historique consultable en jeu, mis à jour à chaque PR.