# Gameplay

Vue joueur des mécaniques implémentées. Tout est **décidé par le serveur** (autoritaire) ;
le client affiche, prédit son déplacement et envoie des intentions.

## Le village et l'apparition

- **Apparition TOUJOURS au centre du village** `(0, 0)` (et réapparition après une mort).
- Le village est une **zone sûre** (rayon 16) : les mobs n'y entrent jamais, même poursuivis.
- Habitants (PNJ) : **Maire Aldric**, **Mira la marchande**, **Rowan le chasseur**, **Bruni la forgeronne**.
  Un marqueur flotte au-dessus d'eux : `!` = quête disponible, `?` = quête à rendre.
- Autour : une **harde de sangliers** (18 par défaut) apparaît en anneau (rayon 18 à 32).

## Contrôles

**Desktop** (remappables dans le menu → Commandes) :
- Se déplacer : **Z Q S D** (AZERTY) ou flèches.
- **Espace** attaque de base · **E** compétence · **F** esquive (i-frames).
- **T** parler au PNJ le plus proche · **J** journal de quêtes / sac · **C** chat · **Échap** menu.

**Mobile** (PWA, boutons ≥ 44 px, safe-area) :
- Joystick de déplacement à gauche, boutons de compétence à droite.
- Bouton contextuel **« Parler à … »** quand un PNJ est proche.
- Boutons 📜 (journal/sac), 💬 (chat), ☰ (menu), ⛶ (plein écran).
- Le journal et les dialogues s'ouvrent en **feuille plein écran** (bottom sheet).

## Les mobs

- **Sanglier des bois** : niveau 2, 36 PV, passif au repos.
- **Ils ne sont PAS agressifs tant qu'on ne les attaque pas.** Un coup reçu déclenche leur riposte.
- Une fois provoqué, le mob poursuit son attaquant, mord à portée (7 dégâts, 1,3 s), **puis rentre
  chez lui et se soigne** s'il dépasse son leash (14) ou si la cible se réfugie au village.
- À sa mort : **XP**, or et butin possibles (défense de sanglier 65 %, potion 8 %), puis **respawn**
  à son point d'origine après 12 s. La harde reste donc dense.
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

## Quêtes (première série)

Journal limité à 6 quêtes actives. On accepte/rend les quêtes **en parlant au bon PNJ** (portée 4).

| Quête | Type | Donneur → Rendeur | Objectif | Récompense |
|---|---|---|---|---|
| Bienvenue à Clairière-du-Vent | fedex | Aldric → Mira | Remettre la lettre | 40 XP, 8 or |
| Sangliers en pagaille | chasse | Rowan → Rowan | Vaincre 6 sangliers | 90 XP, 12 or, potion |
| Les défenses du forgeron | collecte (débloquée par la précédente) | Bruni → Bruni | 4 défenses de sanglier | 120 XP, 18 or |
| La lame du village | fedex (débloquée par la précédente) | Bruni → Aldric | Remettre la lame | 150 XP, 25 or, potion |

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
    progression après hibernation et continuent de vivre, **même sans workflow GitHub**.
  - Côté Node, ils vivent tant que le serveur tourne.
  - Leur rapport est publié en continu : `GET /bots/report` sur le serveur Node,
    `https://mmorpg-socket.sitizstorm.workers.dev/bots/report` côté Cloudflare.

## Boss

Le **boss est désactivé pour le moment** (`BOSS_ENABLED = false` dans `server/src/index.ts` et
`server/cloudflare/src/index.ts`). Le code (télégraphe, tiers, télégraphe au sol, récompenses)
reste en place et testé : repasser le drapeau à `true` puis redéployer pour le réactiver.

## Limites connues

- Pas de collision avec les bâtiments (on peut les traverser) : les positions restent bornées au monde.
- Pas de persistance des personnages joueurs (comptes/inventaire) : seule celle des bots CF existe.
- Un seul type de mob et une seule zone (le village et sa clairière).
- Pas d'anti-triche avancé, pas de groupes/guilde/économie entre joueurs.
- Rendus et ressenti non mesurés dans un navigateur ici (tests automatisés + build seulement).
