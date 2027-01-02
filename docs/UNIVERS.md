# Univers de Clairière-du-Vent

La bible du monde : ce qui est établi, ce qui reste ouvert, la voix de chacun. Une quête, un lieu, un
dialogue s'y conforme. **Une PR qui ajoute un personnage, un lieu ou un fait l'écrit ici, à sa place, en une
ou deux lignes.** Pour l'ajouter au jeu : `docs/CONTENU.md`. Noms et identifiants déjà pris :
`node scripts/ai/directive.mjs`.

## Ton

- Un monde rural, rude, concret. On y parle de bêtes, de météo, d'outils, de passages coupés. Le merveilleux
  est rare et froid ; il vient presque toujours de la brume ou de Valombre.
- Phrases courtes. Un détail précis plutôt qu'un adjectif : « La table est encore mise », « Halvard a perdu
  trois chèvres et un éclaireur ».
- Humour sec, jamais de clin d'œil au joueur ni au monde réel. Pas d'anachronisme, pas de prophétie, pas
  d'élu : le joueur est de passage, on le respecte parce qu'il fait le travail.
- Chaque texte dit **ce qu'il faut faire** et **à qui cela manque**. Personne ne demande dix peaux sans raison.
- Les bêtes ne sont pas méchantes, elles sont dérangées : elles se défendent. Seuls la vipère des roseaux et
  le lynx des neiges attaquent à vue. Un dialogue ne dit jamais le contraire.
- On tutoie. Apostrophe `’`, guillemets « », nombres en lettres dans les dialogues.
- Longueurs de l'existant : titre de quête 8 à 34 caractères, résumé 50 à 165, accueil d'un PNJ 70 à 125,
  réplique `story` 95 à 145, texte d'un lieu 40 à 95, libellé d'objectif 34 au plus.
- Chaque joueur en est à un autre moment de l'histoire : ce qu'une quête a changé se dit dans une réplique `story`,
  jamais dans un accueil, un lieu ou une description que tous lisent.

## Le monde

Une île ronde, 300 u de rayon, le village au centre, la mer autour. `+X` est à l'**ouest**, `+Z` au **sud**.

| Où | Lieu | Niv. | Ce qu'on en sait |
|---|---|---|---|
| Centre | **Clairière-du-Vent** | — | Le village d'Aldric. Aucun monstre n'y entre |
| Ouest | **Lisière de Clairière** | 1-3 | Prairies, sangliers nerveux. Perrin y tient la palissade |
| Nord-est | **Bois des Ombres** | 4-7 | Forêt froide. La meute y obéit à un alpha ; les bûcherons n'osent plus entrer |
| Est | **Landes de Brume** | 6-9 | Bruyères et brouillard bas. Les loups qui le respirent « sont devenus autre chose » |
| Sud-est | **Falaises du Sud** | 8-10 | Roche et vent. Harfangs et vieux ours s'y disputent la crête |
| Sud-ouest | **Marais du Couchant** | 10-13 | Tourbe, roseaux, piquets. On y passe en bac, quand le bac passe |
| Nord-ouest | **Crêtes de Givre** | 13-16 | Plateaux glacés, une tour, une garnison qui grelotte |
| Nord | **Ruines de Valombre** | 15-17 | La cité morte, sous une brume qui ne se lève pas |
| Sud | **Hameau du Gué** | — | Une auberge, un moulin, quelques toits : l'étape des voyageurs, sans monstre |

Le **Vif** descend du nord, passe entre le village et la Lisière, traverse l'étang du Gué et le marais, et
finit à la mer.

## Ce qui est établi

- **Valombre est morte.** On allumait un feu à la tour effondrée quand la cité était en danger. La dernière fois,
  Clairière l'a vu, et personne n'est venu. Le roi fut couronné puis enterré dans la même cathédrale : il n'a accepté
  que la première cérémonie. Les tombes sont ouvertes de l'intérieur.
- **Ses gardes tiennent toujours leur poste**, « jusqu'à ce que le roi nous relève » : le serment est gravé mille fois
  dans leurs os. Le roi tombé, ils se couchent dans l'ordre des rondes ; Isaure fait lire leurs noms sur la place de
  Clairière. C'est la fin de l'histoire principale, au niveau 16.
- **La brume change ce qui la respire.** Ysolde l'étudie : l'essence des loups de brume est du brouillard devenu
  solide ; la nuit, ses flacons bougent vers le nord. L'obélisque des Vents s'éclaire quand le vent vient de Valombre.
  Mais elle n'est pas partie avec le roi : elle vient de plus loin.
- **Quelque chose déplace les bêtes**, depuis le printemps. Bois, Landes, Falaises, Marais, Crêtes : chaque avant-poste
  tenu envoie un avertissement au suivant, et un rapport à Aldric. Personne n'a encore dit pourquoi.
- **Le joueur arrive à pied, par la route du sud**, parce qu'Aldric a fait passer le mot qu'il cherche des bras. D'où il
  vient, personne ne le demande (prologue : `PROLOGUE`, `client/src/hud.ts`).
- **L'île a eu plus de monde.** Les Ormeaux sont partis en courant, une nuit d'automne. La Marie-Grise s'est échouée ;
  la sœur d'Odon devait être à bord, et les lettres sont illisibles. Le dernier bac du ponton des Adieux a emmené le mari
  de Jehanne : les fleurs sont d'elle.
- **Le Phare du Ponant avait un gardien.** Rémi l'a quitté il y a trois hivers, quand l'eau est montée trop vite autour
  des cabanes, et vit depuis au Hameau du Gué ; il doit la vie à Perrin, qui l'a tiré du Vif autrefois. Perrin le savait
  et n'en disait rien, pour tenir sa promesse ; il trouve que Rémi s'entête. La flamme, elle, brûle encore.
- **Rowan a relevé des empreintes près des Cabanes du Couchant** : quatre pattes, pas de sabot. Il pense que Perrin
  enjolive le danger. L'eau est montée anormalement autour des cabanes, mais ce qui a fait fuir les pêcheurs reste ouvert.

## Fils ouverts

Chacun mérite une chaîne de quêtes, pas une phrase au détour d'un dialogue. Un fil résolu passe dans « Ce qui
est établi ».

| Fil | Ce que le jeu en dit | À écrire |
|---|---|---|
| La menace qui descend | avertissements de poste en poste, rapports empilés chez Aldric | ce qui chasse les bêtes de chez elles |
| D'où vient la brume | les flacons d'Ysolde vont vers le nord ; Isaure a ouvert un cahier neuf | sa source, au-delà de Valombre |
| Mine de Fer-Noir | « ce n'est pas le vent » ; Bruni ira avec une masse, et sans lampe | ce qui souffle les lampes, et le minerai qui lui manque |
| Ferme des Ormeaux | la table mise, la porte ouverte, des traces de loup de brume ; une lampe à la fenêtre | où ils sont, et ce qu'ils ont entendu |
| Phare du Ponant | Rémi a laissé la flamme seule depuis trois hivers, et elle brûle encore | qui la nourrit |
| Cabanes du Couchant | des pêcheurs jamais loin, ni jamais là ; des traces à quatre pattes dans la vase, pas de sabot ; l'eau est montée trop vite | ce qui les fait fuir |
| Épave de la Marie-Grise | Odon garde la chaise de sa sœur au coin du feu | si elle était à bord |
| Vigie du Sud | une autre île ; Cael a tourné sa chaise vers le sud | son nom, et qui y vit |
| Ossements du Dragon | vingt pas du crâne à la queue ; les bergers détournent les yeux | ce qui l'a tué |
| Cercle des Anciens | neuf pierres debout, une couchée | qui l'a renversée |
| Arbre aux Lanternes | la dernière lanterne, au bout de la branche, n'a pas de nom | à qui elle est |
| Statue engloutie | une reine de pierre, son diadème pour perchoir ; Maëlle y lit la hauteur de l'eau | son lien avec Valombre |
| Arche de Givre, Sources fumantes | la même porte chaque hiver ; une eau qui soigne tout, sauf l'ennui ; Halvard y envoie le joueur voir si la porte tient et si l'eau fume | ce que la porte garde, et d'où vient cette eau |

## Personnages

| Qui | Où | Voix | Ce qui l'occupe |
|---|---|---|---|
| **Aldric**, bourgmestre | village | courtois, posé, un pli à porter dans chaque main | reçoit les rapports ; tient la carte de l'île |
| **Mira**, marchande | village | bavarde, chaleureuse, vend ses histoires avec ses fioles | potions et grigris ; troque des herbes avec Ysolde |
| **Rowan**, chasseur | village | prudent, respecte les bêtes, compte tout | la harde ; il grave ses comptes au bivouac ; le Vieux Solitaire lui échappe |
| **Bruni**, forgeronne naine | village | directe, parle matière et trempe | éprouver chaque butin, os de Valombre compris ; le bon minerai lui manque |
| **Edda**, crieuse | village | théâtrale, « Oyez ! », paie rubis sur l'ongle | les contrats du jour ; sa réputation est la seule du jeu |
| **Sylvie**, jardinière | village | patiente, plante d'abord, parle ensuite | une fleur de chaque région ; un brin vert trouvé entre deux dalles de Valombre |
| **Perrin**, éclaireur | Lisière | vif, parle de vent et de distance | une palissade à tenir avant la nuit ; il cache Rémi et sa dette |
| **Tomas**, garde | Bois | sec, militaire, protecteur | la meute, et les lanternes des bûcherons |
| **Ysolde**, ermite | Landes | lente, à demi-mot | la brume ; un galet sur l'autel par nuit sans hurlement |
| **Cael**, guetteuse | Falaises | brève, ironique | ses flèches, et le col à rouvrir avant l'hiver |
| **Maëlle**, passeuse | Marais | pragmatique, mesure tout en cordages | ses piquets et son bac |
| **Halvard**, veilleur | Crêtes | las, laconique, drôle sans le vouloir | une garnison qui a froid ; il ne dort plus |
| **Isaure**, chroniqueuse | Ruines | voix basse, exacte, humour noir | recopier les noms des morts de Valombre |
| **Odon**, aubergiste | Gué | rond, généreux, entend passer toute la route | sa soupe, son cidre du Vieux Verger, la chaise vide de sa sœur |
| **Jehanne**, meunière | Gué | parle en travaillant, pas de temps pour les curieux ; tendre par accident | le grain de la vallée ; son mari, parti par le dernier bac |
| **Rémi**, gardien du phare | Gué | sec, sur la défensive, ne dit pas tout | la flamme du Phare du Ponant, qu'il a laissée seule ; les cabanes vides |

**Liens.** Aldric et ses avant-postes (ordres, rapports). Tomas → Ysolde → Cael → Maëlle → Halvard : la chaîne
des avertissements. Ysolde et Mira (herbes), Ysolde et Cael (baume), Cael et Bruni (pointes), Bruni et Rowan
(couteaux), Aldric et Halvard (la médaille), Halvard et Isaure (les lumières de Valombre), Isaure et Aldric (les noms),
Odon et Mira (le sel), Odon et Maëlle (le cidre), Jehanne et les Ormeaux (le grain), Sylvie et Jehanne (les fleurs du
ponton). Perrin et Rémi (une dette, le Vif, l'huile du phare), Perrin et Rowan (le croquis des traces), Rowan et Rémi
(les Cabanes du Couchant).

## Qui vit là

- **Clairière et ses avant-postes** : un village et sept postes isolés, tenus par une seule personne chacun.
- **Les gens du Gué** : ils nourrissent tout le monde et ne prennent parti pour personne.
- **Les bêtes** : sangliers, loups, ours, harfangs, vipères, tortues, lynx, cerfs. L'élite d'une zone est la
  plus vieille ou la plus forte des siennes, jamais un démon.
- **Les morts de Valombre** : revenants (gardes), spectres (les autres), et le Roi déchu.

Le **Titan** (boss mondial) est désactivé par décision du propriétaire : aucun texte n'y fait allusion.

## Nommer

- **Personnage** : un prénom français ancien, court, encore libre, puis son métier (« Odon l’aubergiste »).
  Identifiant `npc-<métier>`.
- **Lieu** : un nom commun et un détail qui se voit (« Pont des Saules », « La Vieille Coupe »).
- **Élite** : un surnom que les gens du coin lui donnent (« Croc-Noir », « La Vieille Écaille »).
- **Quête** : ce qu'on raconterait en rentrant (« Les eaux qui sifflent »), pas l'objectif (« Tuer 8 vipères »).
- Aucun nom ni personnage repris d'un autre jeu, d'un film ou d'un livre.
