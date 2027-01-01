// Géographie du monde : SEULE source des contours de zones, avant-postes, camps de monstres, lieux-dits, maisons,
// routes, eau et obstacles. Le serveur y lit les règles (apparitions, découverte, collisions), le client le décor
// et la carte : ajouter un endroit = une entrée ici.
// Module PUR, sans import, IDENTIQUE dans server/src, server/cloudflare/src et client/src (parité testée).
// +X est à l'OUEST, +Z au SUD (cf. client/src/input.ts) ; le village est au centre, la mer tout autour.

type Pt = readonly [number, number];

/** Rayon de l'île jouable (u) : 50 s de course du village à la côte. */
export const WORLD_RADIUS = 300;

export type ZoneId = 'lisiere' | 'bois-sombres' | 'landes' | 'falaises' | 'marais' | 'cretes' | 'ruines';

/** Contours des zones de chasse (polygones simples, sans recouvrement). */
export const ZONE_POLYS: Record<ZoneId, ReadonlyArray<Pt>> = {
  lisiere: [[38.7, -83.1], [54, -69], [65.7, -53.4], [75.6, -36.9], [84, -19.5], [90, 0], [91.5, 21], [86.1, 42], [74.1, 60], [57, 72.9], [37.5, 80.1], [24, 51.6], [35.1, 45], [44.4, 36], [51.3, 24.9], [55.5, 12.9], [57, 0], [55.5, -12.9], [51.3, -24.9], [44.4, -36], [35.1, -45], [24, -51.6]],
  'bois-sombres': [[-75.9, -150], [-84.3, -120.3], [-105.9, -99.9], [-129, -84.9], [-156, -84.6], [-182.4, -86.7], [-214.2, -91.8], [-228.6, -120], [-219.9, -150], [-217.2, -175.5], [-207.6, -201.6], [-184.2, -218.1], [-156, -228.6], [-127.2, -219.6], [-112.5, -193.5], [-95.4, -175.2]],
  landes: [[-128.4, -6], [-139.2, 28.2], [-166.5, 48.6], [-195.3, 58.5], [-225.3, 61.2], [-254.7, 50.1], [-274.5, 25.2], [-282.6, -6], [-279, -39.3], [-258.6, -67.2], [-225.9, -75.9], [-195.9, -67.8], [-170.4, -55.8], [-143.7, -37.8]],
  falaises: [[-87, 132], [-92.7, 161.7], [-119.7, 174], [-144, 183], [-172.2, 180.9], [-188.7, 157.8], [-201, 132], [-195.3, 102.3], [-168.3, 90], [-144, 81], [-115.8, 83.1], [-99.3, 106.2]],
  marais: [[102, 102], [132, 90], [168, 93], [204, 105], [234, 126], [240, 150], [222, 174], [204, 198], [174, 219], [141, 237], [108, 246], [78, 240], [57, 216], [51, 186], [60, 156], [75, 126]],
  cretes: [[90, -114], [120, -99], [156, -96], [192, -105], [225, -123], [246, -144], [228, -171], [210, -192], [180, -216], [147, -237], [114, -249], [81, -246], [54, -228], [42, -198], [45, -165], [63, -135]],
  ruines: [[-58, -178], [-34, -164], [-2, -160], [20, -172], [26, -200], [28, -232], [22, -262], [2, -280], [-26, -286], [-54, -276], [-70, -250], [-72, -214]],
};

/** PNJ d'avant-poste (hors village) : un petit décor les entoure, une route y mène. */
export const OUTPOSTS: ReadonlyArray<{ npc: string; x: number; z: number; zone: ZoneId }> = [
  { npc: 'npc-eclaireur', x: 57, z: 0, zone: 'lisiere' },
  { npc: 'npc-garde', x: -150, z: -144, zone: 'bois-sombres' },
  { npc: 'npc-ermite', x: -204, z: -6, zone: 'landes' },
  { npc: 'npc-guetteur', x: -144, z: 132, zone: 'falaises' },
  { npc: 'npc-passeuse', x: 93, z: 135, zone: 'marais' },
  { npc: 'npc-veilleur', x: 78, z: -150, zone: 'cretes' },
  { npc: 'npc-chroniqueuse', x: -14, z: -172, zone: 'ruines' },
];

/**
 * Camps : les monstres d'une zone y apparaissent, dans un disque de rayon `r` (« spawns » = harde de base).
 * Un camp d'élite est un repaire : un seul monstre. Entre deux camps, la zone se traverse sans combattre.
 */
export interface Camp { id: string; zone: ZoneId; name: string; x: number; z: number; r: number; spawns: ReadonlyArray<{ type: string; count: number }> }
export const CAMPS: readonly Camp[] = [
  { id: 'souille', zone: 'lisiere', name: 'La Souille', x: 74, z: 22, r: 13, spawns: [{ type: 'sanglier', count: 9 }] },
  { id: 'chenes-rouges', zone: 'lisiere', name: 'Les Chênes rouges', x: 67, z: -28, r: 11, spawns: [{ type: 'sanglier', count: 7 }] },
  { id: 'vieux-verger', zone: 'lisiere', name: 'Le Vieux Verger', x: 55, z: 56, r: 12, spawns: [{ type: 'sanglier', count: 7 }] },
  { id: 'bauge', zone: 'lisiere', name: 'La Bauge du Solitaire', x: 53, z: -57, r: 4, spawns: [{ type: 'vieux-solitaire', count: 1 }] },

  { id: 'taniere-des-loups', zone: 'bois-sombres', name: 'La Tanière des loups', x: -112, z: -128, r: 17, spawns: [{ type: 'loup-gris', count: 8 }] },
  { id: 'hautes-futaies', zone: 'bois-sombres', name: 'Les Hautes Futaies', x: -197, z: -118, r: 17, spawns: [{ type: 'loup-gris', count: 8 }] },
  { id: 'combe-aux-ours', zone: 'bois-sombres', name: 'La Combe aux Ours', x: -178, z: -188, r: 17, spawns: [{ type: 'ours-brun', count: 6 }] },
  { id: 'vieille-coupe', zone: 'bois-sombres', name: 'La Vieille Coupe', x: -128, z: -186, r: 14, spawns: [{ type: 'ours-brun', count: 4 }] },
  { id: 'rocher-noir', zone: 'bois-sombres', name: 'Le Rocher de Croc-Noir', x: -205, z: -158, r: 4, spawns: [{ type: 'croc-noir', count: 1 }] },

  { id: 'cercle-des-brumes', zone: 'landes', name: 'Le Creux des Brumes', x: -238, z: -44, r: 17, spawns: [{ type: 'loup-de-brume', count: 7 }] },
  { id: 'bruyeres-hurlantes', zone: 'landes', name: 'Les Bruyères hurlantes', x: -166, z: 20, r: 17, spawns: [{ type: 'loup-de-brume', count: 7 }] },
  { id: 'tourbiere-aux-ours', zone: 'landes', name: 'La Tourbière aux Ours', x: -226, z: 38, r: 16, spawns: [{ type: 'ours-brun', count: 7 }] },
  { id: 'pierre-qui-veille', zone: 'landes', name: 'La Pierre qui veille', x: -262, z: -2, r: 4, spawns: [{ type: 'oeil-pale', count: 1 }] },

  { id: 'nid-des-harfangs', zone: 'falaises', name: 'Le Nid des Harfangs', x: -112, z: 148, r: 15, spawns: [{ type: 'harfang', count: 6 }] },
  { id: 'corniche-du-vent', zone: 'falaises', name: 'La Corniche du Vent', x: -134, z: 101, r: 14, spawns: [{ type: 'harfang', count: 5 }] },
  { id: 'eboulis-des-ours', zone: 'falaises', name: 'L’Éboulis des Ours', x: -168, z: 158, r: 16, spawns: [{ type: 'ours-des-falaises', count: 6 }] },
  { id: 'surplomb', zone: 'falaises', name: 'Le Surplomb', x: -172, z: 111, r: 12, spawns: [{ type: 'ours-des-falaises', count: 4 }] },
  { id: 'col-du-patriarche', zone: 'falaises', name: 'Le Col du Patriarche', x: -190, z: 134, r: 4, spawns: [{ type: 'patriarche', count: 1 }] },

  { id: 'roseliere', zone: 'marais', name: 'La Roselière aux Vipères', x: 136, z: 114, r: 17, spawns: [{ type: 'vipere-des-roseaux', count: 8 }] },
  { id: 'piquets-noyes', zone: 'marais', name: 'Les Piquets noyés', x: 84, z: 192, r: 17, spawns: [{ type: 'vipere-des-roseaux', count: 8 }] },
  { id: 'vasiere', zone: 'marais', name: 'La Vasière des Tortues', x: 180, z: 134, r: 16, spawns: [{ type: 'tortue-des-vases', count: 6 }] },
  { id: 'fosse-aux-tortues', zone: 'marais', name: 'La Fosse aux Tortues', x: 156, z: 177, r: 15, spawns: [{ type: 'tortue-des-vases', count: 5 }] },
  { id: 'ile-vieille-ecaille', zone: 'marais', name: 'L’Île de la Vieille Écaille', x: 198, z: 174, r: 4, spawns: [{ type: 'vieille-ecaille', count: 1 }] },

  { id: 'ravin-des-lynx', zone: 'cretes', name: 'Le Ravin des Lynx', x: 132, z: -126, r: 17, spawns: [{ type: 'lynx-des-neiges', count: 8 }] },
  { id: 'neve-des-lynx', zone: 'cretes', name: 'Le Névé des Lynx', x: 84, z: -216, r: 17, spawns: [{ type: 'lynx-des-neiges', count: 8 }] },
  { id: 'plateau-des-cerfs', zone: 'cretes', name: 'Le Plateau des Cerfs', x: 196, z: -136, r: 17, spawns: [{ type: 'cerf-de-givre', count: 6 }] },
  { id: 'combe-givree', zone: 'cretes', name: 'La Combe givrée', x: 134, z: -198, r: 15, spawns: [{ type: 'cerf-de-givre', count: 5 }] },
  { id: 'aire-de-griffe-blanche', zone: 'cretes', name: 'L’Aire de Griffe-Blanche', x: 196, z: -184, r: 4, spawns: [{ type: 'griffe-blanche', count: 1 }] },

  { id: 'faubourg-des-morts', zone: 'ruines', name: 'Le Faubourg des Morts', x: 4, z: -200, r: 15, spawns: [{ type: 'revenant', count: 8 }] },
  { id: 'allee-des-tombes', zone: 'ruines', name: 'L’Allée des Tombes', x: -50, z: -222, r: 15, spawns: [{ type: 'revenant', count: 7 }] },
  { id: 'cloitre-des-spectres', zone: 'ruines', name: 'Le Cloître des Spectres', x: 6, z: -246, r: 15, spawns: [{ type: 'spectre', count: 8 }] },
  { id: 'salle-du-trone', zone: 'ruines', name: 'La Salle du Trône', x: -26, z: -268, r: 4, spawns: [{ type: 'roi-dechu', count: 1 }] },
];

/** Lieux-dits à découvrir : `kind` choisit le décor (client/src/places.ts), `solid` le rayon que l'on contourne. */
export type PoiKind = 'pont' | 'croisee' | 'chene' | 'cercle' | 'tour' | 'ferme' | 'phare' | 'epave' | 'cabanes' | 'mine' | 'moulin'
  | 'cimetiere' | 'cathedrale' | 'arche' | 'ossements' | 'autel' | 'sources' | 'lanternes' | 'statue' | 'belvedere' | 'ponton' | 'obelisque' | 'bivouac';
export interface Poi { id: string; name: string; kind: PoiKind; x: number; z: number; text: string; solid?: number }
/** À ±3 u du centre d'une cellule d'exploration (12k + 6) : on découvre un lieu en y arrivant, d'où que l'on vienne. */
export const POIS: readonly Poi[] = [
  { id: 'pont-des-saules', name: 'Pont des Saules', kind: 'pont', x: 41, z: 6, text: 'Trois arches moussues sur le Vif. Les anciens y laissaient une pièce avant la chasse.' },
  { id: 'croisee', name: 'Croisée des Quatre Vents', kind: 'croisee', x: -90, z: -6, text: 'Ici la route se partage : le bois au nord, la lande devant, les falaises au sud.' },
  { id: 'chene-pere', name: 'Le Chêne Père', kind: 'chene', x: -18, z: -90, solid: 1.7, text: 'Dix hommes n’en feraient pas le tour. Le village lui doit son nom, dit-on, et ses poutres.' },
  { id: 'cercle-des-anciens', name: 'Cercle des Anciens', kind: 'cercle', x: 18, z: -114, text: 'Neuf pierres debout, une couchée. Nul ne sait qui les a dressées, ni qui a renversé la dixième.' },
  { id: 'tour-effondree', name: 'Tour effondrée', kind: 'tour', x: -66, z: -66, solid: 2.4, text: 'On y allumait un feu quand Valombre était en danger. Le dernier n’a pas suffi.' },
  { id: 'ferme-des-ormeaux', name: 'Ferme des Ormeaux', kind: 'ferme', x: -54, z: 54, text: 'La table est encore mise. Les Ormeaux sont partis en une nuit, sans fermer la porte.' },
  { id: 'phare-du-ponant', name: 'Phare du Ponant', kind: 'phare', x: 270, z: 18, solid: 2.4, text: 'Sa flamme brûle sans gardien depuis trois hivers.' },
  { id: 'epave-marie-grise', name: 'Épave de la Marie-Grise', kind: 'epave', x: 270, z: -54, text: 'Elle portait du sel et des lettres. Le sel a fondu.' },
  { id: 'cabanes-du-couchant', name: 'Cabanes du Couchant', kind: 'cabanes', x: 162, z: 42, text: 'Filets, nasses et poisson fumé : les pêcheurs ne sont jamais loin, ni jamais là.' },
  { id: 'mine-de-fer-noir', name: 'Mine de Fer-Noir', kind: 'mine', x: -90, z: 66, solid: 3, text: 'Bruni en tirait son meilleur minerai. Quelque chose a soufflé les lampes, au fond.' },
  { id: 'moulin-du-gue', name: 'Moulin du Gué', kind: 'moulin', x: -30, z: 102, solid: 2.4, text: 'Jehanne y moud le grain de toute la vallée. Les ailes chantent quand le vent tourne.' },
  { id: 'cimetiere-de-valombre', name: 'Cimetière de Valombre', kind: 'cimetiere', x: -42, z: -198, text: 'Les tombes sont ouvertes de l’intérieur.' },
  { id: 'cathedrale-sans-toit', name: 'Cathédrale sans toit', kind: 'cathedrale', x: -30, z: -246, text: 'Le roi y fut couronné, puis enterré. Il n’a accepté que la première cérémonie.' },
  { id: 'arche-de-givre', name: 'Arche de Givre', kind: 'arche', x: 162, z: -174, text: 'Le vent y sculpte la même porte chaque hiver.' },
  { id: 'ossements-du-dragon', name: 'Ossements du Dragon', kind: 'ossements', x: -246, z: 102, text: 'Vingt pas du crâne à la queue. Les bergers détournent les yeux.' },
  { id: 'autel-de-brume', name: 'Autel de Brume', kind: 'autel', x: -186, z: -42, text: 'Ysolde y dépose un galet par nuit sans hurlement. Le tas est petit.' },
  { id: 'sources-fumantes', name: 'Sources fumantes', kind: 'sources', x: 102, z: -174, text: 'Une eau chaude sous la neige : Halvard jure qu’elle soigne tout, sauf l’ennui.' },
  { id: 'arbre-aux-lanternes', name: 'Arbre aux Lanternes', kind: 'lanternes', x: -150, z: -210, solid: 1, text: 'Une lanterne par bûcheron perdu. Tomas les rallume chaque soir.' },
  { id: 'statue-engloutie', name: 'Statue engloutie', kind: 'statue', x: 114, z: 174, solid: 1.4, text: 'Une reine de pierre, de l’eau jusqu’à la taille. Son diadème sert de perchoir.' },
  { id: 'vigie-du-sud', name: 'Vigie du Sud', kind: 'belvedere', x: -66, z: 246, solid: 1.8, text: 'Par temps clair, on voit une autre île. Personne n’en est revenu pour dire son nom.' },
  { id: 'ponton-des-adieux', name: 'Ponton des Adieux', kind: 'ponton', x: 30, z: 282, text: 'Le bac ne passe plus. Quelqu’un, pourtant, y dépose des fleurs.' },
  { id: 'obelisque-des-vents', name: 'Obélisque des Vents', kind: 'obelisque', x: -258, z: -114, solid: 1.2, text: 'Ses runes s’éclairent quand le vent vient de Valombre.' },
  { id: 'bivouac-des-chasseurs', name: 'Bivouac des chasseurs', kind: 'bivouac', x: 126, z: -42, text: 'Le feu est encore tiède. Rowan y a gravé son nom, et le compte de ses sangliers.' },
];

/** Maisons du village et du hameau : `style` choisit le bâtiment (client/src/village.ts), `r` le rayon que l'on contourne. */
export type HouseStyle = 'manoir' | 'forge' | 'echoppe' | 'pavillon' | 'chaumiere' | 'poste' | 'auberge' | 'grange' | 'fermette' | 'masure';
export interface House { style: HouseStyle; x: number; z: number; rot: number; r: number }
export const VILLAGE_HOUSES: readonly House[] = [
  { style: 'manoir', x: 6.4, z: -8.6, rot: 2.65, r: 2 },
  { style: 'forge', x: -9.2, z: -7.8, rot: -2.4, r: 1.9 },
  { style: 'echoppe', x: -9.2, z: 7.6, rot: -0.65, r: 1.8 },
  { style: 'pavillon', x: 8.8, z: 7.8, rot: 0.65, r: 1.8 },
  { style: 'chaumiere', x: -4.8, z: 10.4, rot: -0.15, r: 1.7 },
  { style: 'poste', x: 10.4, z: -3.8, rot: -1.45, r: 1.7 },
];

/** Hameaux : terrain aplani dans `r`, maisons, sans monstre (hors de toute zone). */
export const HAMLETS: ReadonlyArray<{ id: string; name: string; x: number; z: number; r: number; houses: readonly House[] }> = [
  {
    id: 'gue', name: 'Hameau du Gué', x: 0, z: 118, r: 17,
    houses: [
      { style: 'auberge', x: 9.5, z: 113, rot: -1.75, r: 2.3 },
      { style: 'grange', x: -9.5, z: 122, rot: 1.3, r: 2.3 },
      { style: 'fermette', x: 6.5, z: 126.5, rot: -2.6, r: 1.8 },
      { style: 'masure', x: -8, z: 111, rot: 0.7, r: 1.6 },
      { style: 'chaumiere', x: -2.5, z: 129, rot: 3, r: 1.7 },
    ],
  },
];

/** Routes de terre : avenues du village, puis des portes vers les avant-postes, le hameau et la côte. */
export const PATHS: ReadonlyArray<ReadonlyArray<Pt>> = [
  [[-14.6, 0], [14.6, 0]],
  [[0, -14.6], [0, 14.6]],
  [[14.6, 0], [28, 3], [41, 6], [50, 5], [57, 0], [68, -2], [84, 6], [106, 20], [134, 34], [162, 38], [200, 30], [238, 24], [266, 20]],
  [[57, 0], [60, -14], [66, -44], [74, -72], [78, -104], [76, -130], [78, -150]],
  [[57, 0], [60, 16], [62, 36], [72, 62], [82, 88], [85, 112], [93, 135]],
  [[84, 6], [98, -14], [116, -34], [126, -42]],
  [[-14.6, 0], [-44, -3], [-68, -8], [-90, -6], [-130, -6], [-170, -12], [-204, -6]],
  [[-90, -6], [-98, -38], [-114, -76], [-134, -112], [-150, -144]],
  [[-90, -6], [-98, 28], [-106, 60], [-122, 92], [-144, 132]],
  [[0, 14.6], [3, 42], [-4, 76], [0, 104], [0, 118], [6, 146], [14, 200], [26, 246], [30, 276]],
  [[0, 118], [24, 126], [52, 132], [74, 137], [93, 135]],
  [[0, 104], [-22, 96], [-40, 74], [-54, 54], [-74, 22], [-90, -6]],
  [[14, 200], [-26, 222], [-62, 243]],
  [[0, -14.6], [-6, -44], [-8, -76], [-10, -102], [-16, -136], [-14, -172], [-16, -204], [-24, -230], [-30, -246]],
  [[-8, -76], [-36, -74], [-62, -66]],
];

export const WATER_LEVEL = -0.35;
/** Étangs creusés sous le niveau de l'eau : source du Vif, étang du Gué, anse du ponton de la passeuse, mare des statues. */
export const POOLS: ReadonlyArray<{ x: number; z: number; r: number }> = [
  { x: 38, z: -138, r: 9 },
  { x: 24, z: 92, r: 12 },
  { x: 106, z: 149, r: 11 },
  { x: 114, z: 174, r: 8 },
];
/** Le Vif : de sa source au nord, entre le village et la Lisière, par l'étang du Gué et le marais, jusqu'à la mer. */
export const STREAM: ReadonlyArray<Pt> = [
  [38, -138], [43, -118], [48, -98], [45, -76], [40, -50], [37, -26], [41, 6], [40, 30], [33, 54], [25, 76], [24, 92], [44, 101], [66, 106], [85, 112],
  [104, 122], [112, 136], [106, 149], [114, 174], [128, 192], [142, 212], [138, 238], [144, 264], [152, 300],
];

export interface Deck { x: number; z: number; rot: number; len: number; width: number; top: number; rise: number }
/** Planchers où l'on marche au-dessus de l'eau : ponts en dos d'âne, pontons. */
export const DECKS: readonly Deck[] = [
  { x: 41, z: 6, rot: Math.PI / 2 - 0.05, len: 11, width: 3, top: 0.62, rise: 0.5 },
  { x: 84.6, z: 111.8, rot: 0.2, len: 9.4, width: 2.4, top: 0.42, rise: 0.35 },
  { x: 96.4, z: 138.8, rot: Math.PI / 4, len: 6, width: 1.5, top: 0.12, rise: 0 },
  { x: 30.6, z: 284, rot: 0.1, len: 16, width: 2, top: 0.6, rise: 0 },
];

/** Obstacles ronds que l'on contourne (maisons, puits, monuments). */
export const SOLIDS: ReadonlyArray<{ x: number; z: number; r: number }> = [
  ...VILLAGE_HOUSES, ...HAMLETS.flatMap((h) => h.houses), { x: -2.8, z: -2.6, r: 0.9 },
  ...POIS.flatMap((p) => (p.solid ? [{ x: p.x, z: p.z, r: p.solid }] : [])),
].map(({ x, z, r }) => ({ x, z, r }));

/** Repousse un point hors des obstacles : on glisse le long d'une maison au lieu de la traverser. */
export function pushOut(x: number, z: number): { x: number; z: number } {
  for (const s of SOLIDS) {
    const dx = x - s.x, dz = z - s.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= s.r * s.r) continue;
    const d = Math.sqrt(d2);
    // Pile au centre (téléporté, sauvegarde d'avant les murs) : on sort vers le sud.
    x = d > 1e-6 ? s.x + (dx / d) * s.r : s.x;
    z = d > 1e-6 ? s.z + (dz / d) * s.r : s.z + s.r;
  }
  return { x, z };
}
