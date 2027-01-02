# Ajouter du contenu

Recettes pas à pas : quête, dialogue, PNJ, objet, monstre, élite, camp, lieu, hameau, zone, fonctionnalité. Le
monde, le ton et les noms : `docs/UNIVERS.md`. Les règles vues par le joueur : `docs/GAMEPLAY.md`.

## Règles communes

**Trois modules de données**, modifiés dans `server/src` puis recopiés à l'octet près :

| Module | Contient | Copies |
|---|---|---|
| `server/src/geography.ts` | contours de zones, avant-postes, camps, lieux-dits, hameaux, routes, eau | `cloudflare/src` **et** `client/src` |
| `server/src/gameplay.ts` | zones, objets, PNJ, dialogues, quêtes, contrats du jour, boutiques, équipement | `cloudflare/src` |
| `server/src/mobs.ts` | types de monstres et butin | `cloudflare/src` |

```
cp server/src/gameplay.ts server/src/mobs.ts server/src/geography.ts server/cloudflare/src/
cp server/src/geography.ts client/src/
npx vitest run tests/solids.test.ts -u
```

**Obstacles** : tout ce qui se voit est solide, et rien d'autre. La dernière commande taille le décor (village, hameaux,
lieux, camps), plante les arbres et écrit leurs empreintes dans les trois copies de `solids-data.ts` : à relancer dès qu'un
lieu, une route, un camp, un PNJ ou un décor change, jamais à modifier à la main. Les arbres de chaque région sont dans
`WOODS` (`tests/bake-solids.ts`), le sous-bois qui se traverse dans `UNDERGROWTH` (`client/src/flora.ts`).

**Modules de contenu** : ces trois-là et leurs copies, plus `client/src/biomes.ts`, `client/src/npc-models.ts` et
`client/src/mob-models.ts`. Une PR de l'agent qui ne touche qu'à eux (tests et docs à part) peut fusionner seule jusqu'à
1 500 lignes. Une ligne ailleurs dans le code (moteur, interface, genre de lieu ou de maison neuf) et un humain relit au-delà
de 200.

- **Identifiants** en minuscules à tirets, uniques, jamais renommés ni supprimés : ils sont dans les sauvegardes
  des joueurs. `node scripts/ai/directive.mjs` liste ceux qui existent.
- **Règles du propriétaire.** Tout monstre est passif (`aggroRange: 0`), élites comprises, sauf la vipère des
  roseaux et le lynx des neiges. Le Titan (boss mondial) reste désactivé.
- Modules **purs** : ni `Math.random()`, ni `Date.now()`, ni état global.
- Repères : `+X` à l'**ouest**, `+Z` au **sud**, village en (0, 0), île de 300 u de rayon.
- Le client n'a rien à savoir d'une quête, d'un objet ou d'une réplique : le serveur lui envoie le catalogue. Il
  lui faut un modèle pour un PNJ, un monstre, un nouveau genre de lieu ou de maison : le typecheck ou un test échoue
  s'il manque.
- Dans la même PR : tests, `docs/GAMEPLAY.md` (tableaux et totaux), `docs/UNIVERS.md` (noms, lieux, faits),
  `PATCH_NOTES.md`.

## Barèmes

Échelle des récompenses : `100 × n²`, où `n` est le niveau requis de la quête. Valeurs arrondies à 5 près. (Le coût d'un
niveau, `xpToNext`, a son propre coefficient dans `combat.ts` : c'est l'équilibrage qui le règle.)

| Quête | XP | Or | Objet offert |
|---|---|---|---|
| Vaincre, rapporter | 18 % = `18 × n²` | 20 au niv. 4, 35 au 6, 45 au 8, 70 au 10, 100 au 13 | une potion si l'on se bat |
| Vaincre l'élite | 30 % = `30 × n²` | 30 au niv. 3, 60 au 6, 100 au 9, 150 au 12, 200 au 15 | 2 ou 3 potions |
| Remettre, visiter | 10 % = `10 × n²` | 10 au niv. 2, 20 au 4, 30 au 8, 40 au 10, 55 au 13 | — |

**Dans les Ruines (15-16), la moitié de l'XP** : le niveau maximal est tout près, l'or prend le relais. `potion-soin`
jusqu'au niveau 8, `potion-majeure` ensuite. Découvrir un lieu-dit donne 5 % du niveau en cours, et les contrats du jour
calculent leurs récompenses : rien à écrire.

**L'XP s'additionne.** La simulation mesure la durée de chaque niveau (±35 %) et la part des quêtes dans l'XP
(20 à 45 %). Trois quêtes ordinaires de plus au même niveau suffisent à en sortir : étale une chaîne sur
plusieurs niveaux, au plus `30 × n²` d'XP de quêtes ajoutés par niveau `n`.

**Monstres** : pars du voisin de même niveau dans `MOB_TYPES` et bouge d'au plus 15 %. Combat visé contre un
monstre ordinaire de son niveau : 5 à 10 s et 15 à 35 % des PV ; contre une élite : 10 à 25 s et 40 à 95 %.

## Une quête

Une entrée dans `QUESTS` (`gameplay.ts`), à côté de ses voisines de zone :

```ts
{
  id: 'q-lampes-soufflees', title: 'Les lampes soufflées', summary: 'Bruni ne tire plus rien de Fer-Noir : la nuit, les lampes s’éteignent seules. Elle veut savoir jusqu’où.',
  giver: 'npc-forgeron', turnIn: 'npc-forgeron', minLevel: 8, requires: ['q-crocs-forge'],
  objectives: [{ kind: 'visit', target: 'mine-de-fer-noir', count: 1, label: 'Atteindre la mine de Fer-Noir' }],
  rewards: { xp: 640, gold: 30 },
},
```

| `kind` | `target` | À savoir |
|---|---|---|
| `kill` | type de monstre | présent dans la zone de la quête |
| `collect` | objet | lâché par un monstre de la zone ; jamais dans `startItems` |
| `deliver` | objet | **toujours** dans `startItems`, même quantité ; jamais dans `SELL` |
| `visit` | id d'un lieu-dit (`POIS`) | se valide en y arrivant |

- `zone` : à mettre quand on chasse dans une seule zone ; `minLevel` est alors dans sa fourchette.
- `requires` : sans cycle, et le niveau requis ne baisse jamais le long d'une chaîne.
- **Niveaux 1 à 3** : le début se dévoile pas à pas. Une quête offerte au niveau 1, quatre au niveau 2, cinq au niveau 3, tous
  PNJ confondus (testé). Une quête de plus s'accroche au bout d'une chaîne, jamais à « Bienvenue à Clairière-du-Vent ».
- `visit` : le lieu s'atteint à pied avec les seules zones ouvertes au niveau de la quête.
- Un récit = 3 à 6 quêtes de genres **différents** : on apprend, on va voir, on agit, on rapporte. Deux « tue N »
  d'affilée n'en sont pas un.

## Un dialogue

Sur le `NpcDef` du PNJ (`NPCS`, `gameplay.ts`) :

- `greeting` : l'accueil. Vrai à tout moment du jeu.
- `story: [{ after: 'q-…', text: '…' }]` : la réplique qui **remplace** l'accueil une fois la quête `after` rendue ;
  la dernière débloquée l'emporte. Deux au moins par PNJ, par niveau de quête croissant, 160 caractères au plus. Le PNJ
  se souvient de ce qu'on a fait pour lui.
- `dialogues: [{ minReputation: 25, text: '…' }]` : ligne **ajoutée** à l'accueil selon la réputation d'Edda. Paliers
  existants seulement : 25, 50, 100, 200. Qui tient boutique annonce sa remise à 25.

Toute chaîne de quêtes se termine par une réplique `story` chez son donneur, et chez ceux qu'elle a touchés.

## Un PNJ

1. **Sa place.** Avant-poste : une ligne dans `OUTPOSTS` (`geography.ts`), puis `...posted('npc-…')` dans `NPCS`.
   Village ou hameau : `x`, `z` dans `NPCS`, sans `zone`, et son id dans la liste de `gameplay.test.ts` (« au hameau »).
   À plus de 3 u de tout autre PNJ, hors d'une maison ; un test vérifie qu'on l'approche à moins de 1,1 u.
2. **Sa voix** : `name`, `role`, `greeting`, deux ou trois lignes `story`, au moins une quête.
3. **Son corps** : une entrée `NPC_LOOKS[id]` dans `client/src/npc-models.ts` : `design`, et `dress` qui l'habille de la
   tête aux pieds (`buildBody` pour le corps). Silhouette reconnaissable, 9 000 triangles au plus, aucun matériau neuf.
4. **S'il tient boutique** : `SHOPS`. Les prix existants, pas un barème de plus.

## Un objet

`ITEMS` (`gameplay.ts`) : `id`, `name`, `icon` (un emoji), `description`.

- **De quête** : c'est tout. Jamais dans `SELL`.
- **Matériau** : `drops` d'un monstre, prix dans `SELL` (1 à 5 or selon la zone), et sa zone dans `ZONE_ITEMS` pour le
  journal de collection. Un matériau sert à quelque chose : quête, forge, contrat, panier de graine ou meuble
  du foyer (`HOME_FURNITURE`).

## Un monstre

1. `MOB_TYPES` (`mobs.ts`) : niveau dans la fourchette de sa zone, `aggroRange: 0`, butin connu, jamais de potion.
   `assistRange` = rayon où ses congénères viennent l'aider (0 à 10 u).
2. Un **camp** qui l'héberge : sans camp, il n'apparaît pas.
3. `MOB_LOOKS[type]` (`client/src/mob-models.ts`) : une famille existante et ses teintes. Une famille neuve est un
   modèle à construire : 7 meshes au plus.
4. Le tableau des monstres de `docs/GAMEPLAY.md`.

## Une élite ou un boss de zone

Un monstre, plus :

- `elite: true` ; PV et XP au moins doubles du plus gros monstre ordinaire de la zone ; réapparition de 90 s à 4 min.
- Butin toujours garanti (`chance: 1`), avec les potions du niveau. Ce sont les seuls monstres qui en lâchent.
- `slam` : rayon de sa frappe lourde (4,5 à 6 u, plus que sa portée). Toutes les 9 s, l'élite se fige 1,1 s, le sol
  s'allume, puis tous ceux du rayon prennent 1,8 coup. C'est ce qui en fait un combat et non un sac de PV : le joueur lit,
  s'écarte, revient. Obligatoire, et réservée aux élites.
- **Son repaire** : un camp de `r: 4` à lui seul, `count: 1`, au bout de la zone.
- **Son look** : l'échelle 1,3 à 1,7, une teinte absente de sa famille, une marque `elite` qui se voit de loin.
- **Son histoire** : une quête d'élite (30 %) en fin de chaîne, des indices avant, une réplique `story` après.
- **La seconde d'une zone** est permise, chacune seule dans son repaire.

## Un camp

Une ligne dans `CAMPS` (`geography.ts`) ; l'effectif de la zone s'en déduit.

```ts
{ id: 'vieille-coupe', zone: 'bois-sombres', name: 'La Vieille Coupe', x: -128, z: -186, r: 14, spawns: [{ type: 'ours-brun', count: 4 }] },
```

Disque entier dans le contour de sa zone, à 8 u au moins d'un avant-poste et 2 u d'un autre camp : entre deux camps, on
traverse sans se battre. Centre hors de tout obstacle (les gîtes se posent seuls à côté des arbres). Compte un monstre pour
60 à 150 u² (rayon 17 : 6 à 8 monstres).

## Un lieu-dit

Une ligne dans `POIS` (`geography.ts`) : il apparaît sur la carte, se découvre en y arrivant et peut être la cible
d'une quête `visit`.

```ts
{ id: 'mine-de-fer-noir', name: 'Mine de Fer-Noir', kind: 'mine', x: -90, z: 66, text: 'Bruni en tirait son meilleur minerai. Quelque chose a soufflé les lampes, au fond.' },
```

- `x` et `z` à 3 u au plus du centre d'une cellule d'exploration, soit `12 × k + 6` (…, −18, −6, 6, 18, 30, 42, …) ; un
  seul lieu par cellule.
- `kind` : le décor (`client/src/places.ts`). Un genre existant ne demande aucun code client ; un genre neuf s'ajoute à
  `PoiKind` et se construit là-bas (`tests/places.test.ts` refuse ce qui flotte ou dépasse le budget de sommets).
  Il doit rester de quoi arriver à moins de 6 u de son centre, et rien de solide sur une route (`PATHS`).
- `text` : une phrase ou deux, 95 caractères au plus, qui donne envie de savoir la suite.

## Un hameau

`HAMLETS` (`geography.ts`) : un centre, un rayon de terrain aplani, des maisons par `style` (`client/src/village.ts`).
Le disque entier hors de toute zone, donc sans monstre. Puis une route (`PATHS`) qui le relie, un ou deux PNJ, un lieu-dit
tout près, et une raison d'y passer : une boutique, une chaîne de quêtes, une étape entre deux zones.

## Une zone

La plus grosse recette : compte trois étapes, et l'arbre reste cohérent après chacune.

1. **Le terrain** (`geography.ts`) : l'id dans `ZoneId`, le contour dans `ZONE_POLYS` (polygone simple, qui ne touche ni
   une autre zone, ni le village, ni la mer), son avant-poste, trois ou quatre camps ordinaires et le repaire de son
   élite, deux ou trois lieux-dits, une route jusqu'à l'avant-poste. Sa teinte de sol : `client/src/biomes.ts` ;
   `npm run typecheck` montre les autres tables du client qui veulent leur ligne (`Record<ZoneId, …>`).
2. **Ses habitants** : deux monstres ordinaires, une élite, leurs matériaux ; `ZONES` (`...placed('id')`, `name`,
   `description`, `levelMin`, `levelMax`, `from`) ; une ligne dans la table des contrats du jour, dans `BOUNTY_ROWS` (prime
   de Rowan), `GARDEN_SEEDS` (graine de Sylvie et son panier), `ZONE_ITEMS` et `ZONE_TITLES`.
3. **Son histoire** : le PNJ, cinq à sept quêtes (arriver, chasser, rapporter, visiter, l'élite, le rapport à Aldric), le
   lien avec la zone d'avant et un fil de `docs/UNIVERS.md`.

`from` est la zone à explorer à 50 % avant d'entrer. Une zone parallèle à une autre (même `from`, mêmes niveaux) enrichit
le milieu du jeu sans toucher au niveau maximal. La description ne contredit pas la carte : « ouest » veut dire `x > 0`.
Les fourchettes de `scripts/bots/balance-targets.json` sont protégées : signale dans le résumé de la PR la ligne à ajouter.

## Une fonctionnalité de jeu

- La règle vit dans `server/src/engine.ts` (moteur pur : `now`, `rng` et l'hôte), ses calculs et ses données dans
  `gameplay.ts`. Même copie Cloudflare.
- Un champ de plus dans le profil passe par sa fonction de nettoyage : une ancienne sauvegarde se charge toujours.
- Aucun message par tick, aucune alarme, aucune écriture périodique : le quota gratuit de Cloudflare ne le permet pas.
- `protocol.ts` (trois copies) ne change que par champs **facultatifs**, ignorés par un ancien client.
- Côté joueur : clavier et tactile, cibles de 44 px, texte lisible à côté de toute couleur, réutilise les panneaux du
  HUD. Rien qu'on ne puisse faire à une main sur un téléphone.

## Vérifier

```
npx vitest run tests/gameplay.test.ts tests/geography.test.ts tests/mobs.test.ts tests/content-models.test.ts tests/parity.test.ts tests/solids.test.ts
npm run typecheck && npx vitest run
npm run sim -- --worlds 2 --hours 2
```

| Test | Ce qu'il garde |
|---|---|
| `gameplay.test.ts` | ids, références, chaînes sans cycle et jouables de bout en bout, répliques, prix, objets de quête invendables |
| `geography.test.ts` | zones disjointes, camps et lieux à leur place, routes dégagées, personne ne reste coincé, visites atteignables |
| `solids.test.ts` | obstacles à jour avec le décor, aucun recoin sans issue, gîtes des monstres hors des obstacles |
| `mobs.test.ts` | monstres passifs, élites et leur frappe lourde, densité, ciblage |
| `content-models.test.ts` | un modèle par PNJ et par monstre |
| `biomes.test.ts`, `map-layout.test.ts` | terrain, routes, carte |
| `parity.test.ts` | copies identiques |

Une chaîne neuve a son test : on l'accepte dans l'ordre, on la rend, les objets et l'XP sont ceux de la fiche. Une chaîne
que l'on prolonge a parfois le sien, qui compte ses quêtes : il se met à jour. La simulation est plus bruitée en essai
court ; la revue la rejoue en entier, avant et après la PR : aucun indicateur dans sa fourchette ne doit en sortir.
