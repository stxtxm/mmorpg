// Contenu RPG du village + règles de progression (objets, PNJ, quêtes, boutique, potions).
// Module PUR (aucune dépendance DOM/Babylon) : testé par vitest.
// IMPORTANT : server/cloudflare/src/gameplay.ts doit rester IDENTIQUE (test de parité).

import { ARMOR_HP, WEAPON_BONUS, awardXp, xpToNext } from './combat.js';
import { CAMPS, OUTPOSTS, ZONE_POLYS, type ZoneId } from './geography.js';
import { UNLOCK_RATIO } from './zones.js';
import type { GardenState } from './protocol.js';

/** Centre du village : point d'apparition (et de réapparition) de tous les joueurs. */
export const VILLAGE_CENTER = { x: 0, z: 0 } as const;
/** Rayon « sûr » du village : les mobs n'y entrent jamais. */
export const VILLAGE_SAFE_RADIUS = 16;
/** Distance maximale pour parler à un PNJ / valider une quête. */
export const NPC_TALK_RANGE = 4;
/** Potion de soin : PV rendus. */
export const POTION_HEAL = 40;
/** PV rendus par potion. */
export const POTIONS: Record<string, number> = { 'potion-soin': POTION_HEAL, 'potion-majeure': 120 };
/** Délai commun de réutilisation des potions : sans lui, une potion annule un combat. */
export const POTION_COOLDOWN_MS = 15_000;
/** Pierre de rappel : retour au village après une canalisation, interrompue par tout dégât ou déplacement. */
export const RECALL_ITEM = 'pierre-rappel';
/** Durée de la canalisation avant le retour au village (ms). */
export const RECALL_CHANNEL_MS = 3_000;
/** Délai après le dernier dégât ou la dernière poursuite pendant lequel le retour est refusé (ms). */
export const RECALL_COMBAT_MS = 5_000;
/** Waypoints rapides : id factice dans `use{item}` (`waypoint:<zoneId>`) demandant un téléport vers une zone. */
export const WAYPOINT_PREFIX = 'waypoint:';
/** Cooldown commun aux waypoints et à la pierre de rappel après une téléportation (ms, anti-spam). */
export const WAYPOINT_COOLDOWN_MS = 3_000;
/** Nombre maximum de quêtes actives simultanément. */
export const MAX_ACTIVE_QUESTS = 6;

// --- Zones ----------------------------------------------------------------
/**
 * Zones de chasse : contours et camps dans geography.ts (chaîne d'exploration `from`). Chaque zone a une fourchette
 * de niveaux ; elle n'héberge QUE des mobs dont le niveau est dans cette fourchette, et
 * ses quêtes de chasse ne ciblent que ses mobs. `spawns` = harde initiale, somme de ses camps.
 */
export interface ZoneSpawn { type: string; count: number; }

export interface ZoneDef {
  id: string;
  name: string;
  description: string;
  levelMin: number;
  levelMax: number;
  /** Contour fermé (x, z) : zone non circulaire. */
  poly: ReadonlyArray<readonly [number, number]>;
  /** Zone à explorer avant celle-ci (absent = ouverte d'emblée). */
  from?: string;
  spawns: ZoneSpawn[];
}

/** Contour et harde d'une zone, tels que la géographie les place. */
function placed(id: ZoneId): Pick<ZoneDef, 'id' | 'poly' | 'spawns'> {
  const count = new Map<string, number>();
  for (const c of CAMPS) if (c.zone === id) for (const s of c.spawns) count.set(s.type, (count.get(s.type) ?? 0) + s.count);
  return { id, poly: ZONE_POLYS[id], spawns: [...count].map(([type, n]) => ({ type, count: n })) };
}

export const ZONES: ZoneDef[] = [
  {
    ...placed('lisiere'), name: 'Lisière de Clairière', description: 'Prairies et sous-bois proches du village. Sangliers paisibles.',
    levelMin: 1, levelMax: 3,
  },
  {
    ...placed('bois-sombres'), name: 'Bois des Ombres', description: 'Forêt dense et froide. Loups en meute et ours solitaires.',
    levelMin: 4, levelMax: 7,
    from: 'lisiere',
  },
  {
    ...placed('landes'), name: 'Landes de Brume', description: 'Bruyères ouvertes et brouillard bas. Des loups de brume y rôdent, plus grands et plus rapides que ceux du bois.',
    levelMin: 6, levelMax: 9,
    from: 'bois-sombres',
  },
  {
    ...placed('falaises'), name: 'Falaises du Sud', description: 'Roches battues par le vent, survolées par les harfangs : qui en frappe un voit fondre les autres. Les vieux ours y ont leur repaire.',
    levelMin: 8, levelMax: 10,
    from: 'landes',
  },
  {
    ...placed('marais'), name: 'Marais du Couchant', description: 'Tourbières noyées et roseaux hauts, au sud-ouest. Les vipères y chassent à vue ; les tortues des vases ne bougent que pour mordre.',
    levelMin: 10, levelMax: 13,
    from: 'falaises',
  },
  {
    ...placed('cretes'), name: 'Crêtes de Givre', description: 'Hauts plateaux du nord-ouest battus par un vent glacé. Les lynx des neiges y guettent, les grands cerfs y règnent.',
    levelMin: 13, levelMax: 16,
    from: 'marais',
  },
  {
    ...placed('ruines'), name: 'Ruines de Valombre', description: 'La cité morte du nord, sous une brume qui ne se lève pas. Ses habitants n’ont jamais quitté leur poste ; leur roi non plus.',
    levelMin: 15, levelMax: 17,
    from: 'cretes',
  },
];

export function zoneById(id: string): ZoneDef | undefined { return ZONES.find((z) => z.id === id); }

// --- Objets ---------------------------------------------------------------
export interface ItemDef {
  id: string;
  name: string;
  icon: string;        // symbole lisible (pas seulement une couleur)
  description: string;
}

export const ITEMS: Record<string, ItemDef> = {
  'lettre-du-maire': {
    id: 'lettre-du-maire', name: 'Lettre cachetée', icon: '✉',
    description: 'Une lettre du maire Aldric pour Mira la marchande.',
  },
  'proclamation-du-maire': {
    id: 'proclamation-du-maire', name: 'Proclamation du maire', icon: '📜',
    description: 'La proclamation d’Aldric à lire à Edda la crieuse, qui affiche les contrats du jour.',
  },
  'avis-d-edda': {
    id: 'avis-d-edda', name: "Avis d'Edda", icon: '📣',
    description: "Un avis de la crieuse à afficher à l'avant-poste de la Lisière.",
  },
  'bon-de-commande': {
    id: 'bon-de-commande', name: 'Bon de commande', icon: '📝',
    description: 'Un bon de commande signé du maire Aldric, à remettre à Bruni la forgeronne.',
  },
  'commande-de-cael': {
    id: 'commande-de-cael', name: 'Commande de Cael', icon: '📦',
    description: 'Une commande scellée de pointes de flèches préparée par Cael la guetteuse, à remettre à Bruni la forgeronne.',
  },
  'couteau-aiguise': {
    id: 'couteau-aiguise', name: 'Couteau aiguisé', icon: '🔪',
    description: 'Un couteau fraîchement aiguisé par Bruni, à remettre à Rowan le chasseur.',
  },
  'colis-de-mira': {
    id: 'colis-de-mira', name: 'Colis de marchandises', icon: '📦',
    description: 'Un colis ficelé par Mira, destiné à Perrin l’éclaireur, sur la Lisière.',
  },
  'defense-sanglier': {
    id: 'defense-sanglier', name: 'Défense de sanglier', icon: '🦷',
    description: 'Une défense brute de sanglier. Bruni la forgeronne en fera bon usage.',
  },
  'potion-soin': {
    id: 'potion-soin', name: 'Potion de soin', icon: '🧪',
    description: `Rend ${POTION_HEAL} PV. À utiliser quand tu es blessé.`,
  },
  'potion-majeure': {
    id: 'potion-majeure', name: 'Grande potion de soin', icon: '⚗️',
    description: `Rend ${POTIONS['potion-majeure']} PV. Même délai que la potion de soin.`,
  },
  'pierre-rappel': {
    id: 'pierre-rappel', name: 'Pierre de rappel', icon: '🪨',
    description: `S’achète chez tout marchand (30 or). Retour au village après ${RECALL_CHANNEL_MS / 1000} s de canalisation, annulé par un dégât ou un déplacement.`,
  },
  'lame-du-village': {
    id: 'lame-du-village', name: 'Lame du village', icon: '🗡️',
    description: 'Une lame forgée par Bruni, à remettre au maire Aldric.',
  },
  'ordre-du-maire': {
    id: 'ordre-du-maire', name: 'Ordre scellé du maire', icon: '✉️',
    description: 'Un ordre scellé du maire Aldric, à remettre au garde Tomas aux Bois des Ombres.',
  },
  'croc-de-loup': {
    id: 'croc-de-loup', name: 'Croc de loup', icon: '🐺',
    description: 'Un croc acéré arraché à un loup gris des Bois des Ombres.',
  },
  'essence-de-brume': {
    id: 'essence-de-brume', name: 'Essence de brume', icon: '🌫️',
    description: 'Un filament de brouillard solidifié, prélevé sur un loup des Landes.',
  },
  'baume-d-ysolde': {
    id: 'baume-d-ysolde', name: 'Baume d’Ysolde', icon: '🌿',
    description: 'Un baume tiède préparé par Ysolde pour apaiser les brûlures du vent, à porter à Cael la guetteuse.',
  },
  'sachet-d-herbes': {
    id: 'sachet-d-herbes', name: 'Sachet d’herbes', icon: '🌿',
    description: 'Un sachet d’herbes séchées confié par Ysolde l’ermite, à remettre à Mira la marchande pour ses grigris.',
  },
  'sachet-de-graines': {
    id: 'sachet-de-graines', name: 'Sachet de graines', icon: '🌱',
    description: 'Un sachet de graines confié par Mira la marchande, à remettre à Sylvie la jardinière pour son jardin.',
  },
  'plume-de-harfang': {
    id: 'plume-de-harfang', name: 'Plume de harfang', icon: '🪶',
    description: 'Une plume lourde et claire, tombée des Falaises du Sud.',
  },
  'griffe-d-ours': {
    id: 'griffe-d-ours', name: 'Griffe d\'ours des falaises', icon: '🐻',
    description: 'Une griffe épaisse, trophée des vieux ours qui hantent les rochers.',
  },
  'ecaille-de-vipere': {
    id: 'ecaille-de-vipere', name: 'Écaille de vipère', icon: '🐍',
    description: 'Une écaille souple et coupante, prélevée dans les roseaux du Marais du Couchant.',
  },
  'plaque-de-carapace': {
    id: 'plaque-de-carapace', name: 'Plaque de carapace', icon: '🐢',
    description: 'Un éclat de carapace de tortue des vases, plus dur que le fer du village.',
  },
  'fourrure-de-givre': {
    id: 'fourrure-de-givre', name: 'Fourrure de givre', icon: '❄️',
    description: 'Un pelage blanc de lynx des neiges, encore froid au toucher.',
  },
  'bois-de-cerf': {
    id: 'bois-de-cerf', name: 'Bois de cerf givré', icon: '🦌',
    description: 'Un andouiller couvert de givre qui ne fond pas, tombé des Crêtes.',
  },
  'pli-scelle': {
    id: 'pli-scelle', name: 'Pli scellé', icon: '✉️',
    description: 'Un pli cacheté par Edda la crieuse, à remettre en main propre aujourd’hui.',
  },
  'avertissement-de-tomas': {
    id: 'avertissement-de-tomas', name: 'Avertissement scellé', icon: '📜',
    description: 'Un avertissement scellé de la garde Tomas, à remettre à Ysolde l’ermite dans les Landes de Brume.',
  },
  'avertissement-de-cael': {
    id: 'avertissement-de-cael', name: 'Avertissement de Cael', icon: '📜',
    description: 'Un avertissement scellé de Cael la guetteuse, à remettre à Maëlle la passeuse au Marais du Couchant.',
  },
  'avertissement-de-maelle': {
    id: 'avertissement-de-maelle', name: 'Avertissement de Maëlle', icon: '📜',
    description: 'Un avertissement scellé de Maëlle la passeuse, à remettre à Halvard le veilleur aux Crêtes de Givre.',
  },
  'rapport-du-veilleur': {
    id: 'rapport-du-veilleur', name: 'Rapport du veilleur', icon: '🧾',
    description: 'Le rapport de Halvard sur les Crêtes de Givre, pour le maire Aldric.',
  },
  'medaille-des-cretes': {
    id: 'medaille-des-cretes', name: 'Médaille des Crêtes', icon: '🎖️',
    description: 'Une médaille frappée par le maire Aldric en l’honneur des veilleurs des Crêtes de Givre, à remettre à Halvard.',
  },
  'rapport-de-perrin': {
    id: 'rapport-de-perrin', name: 'Rapport de Perrin', icon: '🧾',
    description: 'Le compte-rendu de Perrin sur la Lisière, destiné au maire Aldric.',
  },
  'rapport-de-rowan': {
    id: 'rapport-de-rowan', name: 'Rapport de chasse', icon: '🧾',
    description: 'Le rapport de chasse de Rowan sur la Lisière, à remettre au maire Aldric.',
  },
  'huile-de-phare': {
    id: 'huile-de-phare', name: 'Fiole d’huile de lampe', icon: '🫙',
    description: 'Une fiole d’huile épaisse, enveloppée dans un chiffon. Perrin l’a gardée pour le gardien du phare.',
  },
  'croquis-de-rowan': {
    id: 'croquis-de-rowan', name: 'Croquis de Rowan', icon: '🗒️',
    description: 'Un croquis de traces relevées dans la vase, près des Cabanes du Couchant. Quatre pattes, pas de sabot.',
  },
  'rapport-de-tomas': {
    id: 'rapport-de-tomas', name: 'Rapport du garde', icon: '🧾',
    description: 'Le rapport de Tomas sur les Bois des Ombres, destiné au maire Aldric.',
  },
  'rapport-d-ysolde': {
    id: 'rapport-d-ysolde', name: 'Rapport d’Ysolde', icon: '🧾',
    description: 'Le rapport d’Ysolde sur les Landes de Brume, à remettre au maire Aldric.',
  },
  'rapport-de-cael': {
    id: 'rapport-de-cael', name: 'Rapport de Cael', icon: '🧾',
    description: 'Le rapport de Cael sur les Falaises du Sud, à remettre au maire Aldric.',
  },
  'rapport-de-maelle': {
    id: 'rapport-de-maelle', name: 'Rapport de Maëlle', icon: '🧾',
    description: 'Le rapport de Maëlle sur le Marais du Couchant, à remettre au maire Aldric.',
  },
  'sac-de-sel': {
    id: 'sac-de-sel', name: 'Sac de sel', icon: '🧂',
    description: 'Du sel gris mis de côté par Mira, pour Odon l’aubergiste, au Hameau du Gué.',
  },
  'sac-de-farine': {
    id: 'sac-de-farine', name: 'Sac de farine', icon: '🌾',
    description: 'La mouture de Jehanne, encore tiède de la meule. À remettre à Mira la marchande.',
  },
  'tonnelet-de-cidre': {
    id: 'tonnelet-de-cidre', name: 'Tonnelet de cidre', icon: '🛢️',
    description: 'Première presse du Vieux Verger, envoyée par Odon à Maëlle la passeuse.',
  },
  'pli-d-halvard': {
    id: 'pli-d-halvard', name: 'Pli d’Halvard', icon: '✉️',
    description: 'Le veilleur y a noté, nuit après nuit, les lumières qu’il voit dans Valombre. Pour Isaure la chroniqueuse.',
  },
  'chronique-de-valombre': {
    id: 'chronique-de-valombre', name: 'Chronique de Valombre', icon: '📖',
    description: 'Tous les noms de la cité morte, recopiés par Isaure. À remettre au maire Aldric.',
  },
  'os-grave': {
    id: 'os-grave', name: 'Ossement gravé', icon: '🦴',
    description: 'Un os de revenant couvert de lettres serrées : un serment de garde, répété mille fois.',
  },
  'voile-spectral': {
    id: 'voile-spectral', name: 'Voile spectral', icon: '👻',
    description: 'Un pan d’étoffe qui ne pèse rien et ne se mouille pas, laissé par un spectre de Valombre.',
  },
};

export function itemById(id: string): ItemDef | undefined { return ITEMS[id]; }

// --- PNJ ------------------------------------------------------------------
/** Ligne de dialogue débloquée par la réputation d'Edda (purement affichage). */
export interface NpcDialogueLine {
  minReputation: number;
  text: string;
}
/** Réplique qui remplace l'accueil une fois la quête `after` terminée (la dernière débloquée l'emporte). */
export interface NpcStoryLine { after: string; text: string; }

export interface NpcDef {
  id: string;
  name: string;
  role: string;
  x: number;
  z: number;
  greeting: string;
  /** Lignes ajoutées à l'accueil selon la réputation d'Edda du joueur. */
  dialogues?: readonly NpcDialogueLine[];
  /** Le PNJ se souvient de ce que le joueur a fait pour lui (ordre chronologique). */
  story?: readonly NpcStoryLine[];
  /** Avant-poste : PNJ hors du village, dans la zone indiquée. */
  zone?: string;
}

/** Identité et place d'un PNJ d'avant-poste (geography.ts). */
function posted(id: string): Pick<NpcDef, 'id' | 'x' | 'z' | 'zone'> {
  const { x, z, zone } = OUTPOSTS.find((o) => o.npc === id)!;
  return { id, x, z, zone };
}

// Les PNJ du village et du hameau sont hors de toute zone ; les avant-postes sont dans la leur.
export const NPCS: NpcDef[] = [
  {
    id: 'npc-maire', name: 'Maire Aldric', role: 'Bourgmestre', x: 0, z: -4.5,
    greeting: 'Bienvenue, voyageur. Les bêtes descendent vers nous, nul ne sait pourquoi, et le village manque de bras. Tu tombes bien.',
    dialogues: [
      { minReputation: 100, text: 'Edda ne dit que du bien de toi, ce qui ne lui ressemble pas. Le village ajoutera cinq pièces pour cent à tes primes.' },
    ],
    story: [
      { after: 'q-rapport-rowan', text: 'Rowan compte ses bêtes mieux que moi mes écus : six de moins, et le pont redevient sûr. Il te faut une vraie lame, maintenant.' },
      { after: 'q-lame', text: 'Te revoilà. La lame est au mur, et mes plis ont enfin trouvé des jambes. Reste un peu : il y a encore du travail.' },
      { after: 'q-rapport-cael', text: 'Tes rapports remplissent une étagère. Le bois, la lande, les falaises : trois routes que nos marchands osent reprendre.' },
      { after: 'q-noms', text: 'J’ai lu les noms de Valombre sur la place, jusqu’au dernier. Personne n’a bougé. Nous avions vu le feu ; nous le savons, maintenant.' },
    ],
  },
  {
    id: 'npc-marchande', name: 'Mira la marchande', role: 'Marchande', x: -1.8, z: 4.2,
    greeting: 'Des marchandises fraîches, et des histoires encore plus fraîches. Regarde donc mes potions.',
    dialogues: [
      { minReputation: 25, text: 'Avec 25 points de réputation, vos potions coûtent 10 % moins cher chez moi.' },
    ],
    story: [
      { after: 'q-bienvenue', text: 'Aldric écrit que tu as de bons bras. Alors va voir Rowan, à deux pas d’ici : les sangliers ne le laissent plus dormir.' },
      { after: 'q-farine', text: 'Du pain, du vrai ! Tout le village a fait la queue. J’ai raconté que tu l’avais porté seul ; j’ai peut-être ajouté un loup.' },
      { after: 'q-grigris-mira', text: 'Mes gri-gris partent comme des petits pains. Je jure à tout le monde que tu as arraché chaque croc à mains nues. Ne me démens pas.' },
    ],
  },
  {
    id: 'npc-chasseur', name: 'Rowan le chasseur', role: 'Chasseur', x: 6, z: 4.5,
    greeting: 'Les sangliers pullulent à l’ouest, passé le Vif. Ils ne mordent que si on les provoque… mais ils mordent bien.',
    dialogues: [
      { minReputation: 25, text: 'Avec 25 points de réputation, on te sait chasseur fiable : les bêtes de la lisière te craignent désormais.' },
      { minReputation: 50, text: 'Tu chasses propre. Si Perrin te raconte une histoire, demande-moi la mienne avant d’y croire.' },
    ],
    story: [
      { after: 'q-sangliers', text: 'Six, je les ai comptés. La harde respire mieux, et nous aussi. Je ne les déteste pas, tu sais : un sanglier, ça se respecte.' },
      { after: 'q-rapport-rowan', text: 'Aldric a mon compte. Qu’il le lise ou non, les bêtes, elles, savent qu’on est passés.' },
      { after: 'q-couteau-rowan', text: 'Le couteau de Bruni coupe net. Un bon outil ne tremble pas. Le reste, c’est des nerfs.' },
      { after: 'q-piece-au-vif', text: 'Tu as jeté la pièce ? Bien. Je ne crois pas aux vieux gestes, mais je les rate moins que les sangliers.' },
      { after: 'q-compte-rowan', text: 'Alors, tu as lu mon compte ? Bien. Tu peux graver le tien en dessous. Laisse de la place, je n’ai pas fini.' },
      { after: 'q-solitaire', text: 'Le Vieux Solitaire… Trois hivers de suite, je l’ai manqué. Je n’ai rien gravé pour lui : cette encoche-là te revient.' },
      { after: 'q-traces-de-rowan', text: 'Perrin a vu mon croquis. Il dit que ce n’est rien. Moi j’ai compté quatre pattes et pas de sabot. Qu’il compte lui-même.' },
    ],
  },
  {
    id: 'npc-forgeron', name: 'Bruni la forgeronne', role: 'Forgeronne', x: -5, z: -6,
    greeting: 'Apporte-moi des défenses de sanglier et je te forgerai de belles lames.',
    dialogues: [
      { minReputation: 25, text: 'Avec 25 points de réputation, ton butin ne dormira plus au fond du sac : apporte-le, je saurai le mettre à profit.' },
    ],
    story: [
      { after: 'q-lame', text: 'Tes défenses ont fait une bonne lame : dure au cœur, souple au bord. Je n’en dirais pas autant de tout le monde ici.' },
      { after: 'q-lampes-soufflees', text: 'Alors ce n’est pas le vent. J’irai voir moi-même, avec une masse et sans lampe. En attendant, je forge ce que tu rapportes.' },
      { after: 'q-bois-forge', text: 'Écaille, givre, ramure : tu m’as tout apporté, sauf de l’os. S’il en traîne au nord, garde-le-moi. J’ai une idée, et elle ne me plaît pas.' },
      { after: 'q-serment', text: 'Cet os ne casse pas, ne brûle pas, et il murmure quand je le frappe. Apporte-m’en trente et j’en ferai une lame. Une seule.' },
    ],
  },
  {
    id: 'npc-crieuse', name: 'Edda la crieuse', role: 'Crieuse publique', x: 5.5, z: -6,
    greeting: 'Oyez ! Trois contrats par jour pour qui a fait ses preuves, payés rubis sur l’ongle. Et demain, trois autres.',
    dialogues: [
      { minReputation: 25, text: 'Mira, Odon, Maëlle, Halvard : je leur ai crié ton nom. Dix pour cent de moins sur leurs potions, et c’est à moi qu’on dit merci.' },
      { minReputation: 50, text: 'Et pour toi, un quatrième, que je n’affiche pas : demande-moi le défi du jour.' },
      { minReputation: 200, text: 'Compagnon d’Edda, cela ouvre des portes. Surtout les miennes.' },
    ],
    story: [
      { after: 'q-avis-perrin', text: 'Oyez ! Voici les jambes les plus rapides du village ! Jamais mes avis n’ont été lus si loin. Trois contrats t’attendent, comme chaque jour.' },
      { after: 'q-neuf-pierres', text: 'Dix pierres, dont une couchée ! J’avais raison, et lui aussi. Je l’ai crié deux fois sur la place, une fois dans chaque sens.' },
    ],
  },
  {
    id: 'npc-jardiniere', name: 'Sylvie la jardinière', role: 'Jardinière', x: 2.9, z: 7.4,
    greeting: 'Les cultures poussent avec le jour, pas avec l’impatience. Achète une graine, plante-la et reviens demain.',
    story: [
      { after: 'q-verger', text: 'Odon a ses pommes, et moi, des greffons du Vieux Verger. Les sangliers t’en veulent ; mes salades, beaucoup moins.' },
      { after: 'q-fleurs', text: 'Les fleurs du ponton venaient de ce carré. Jehanne les prend toujours blanches. Je ne lui ai jamais demandé pourquoi.' },
      { after: 'q-roi-dechu', text: 'Rien ne poussait à Valombre. On m’a rapporté un brin vert, trouvé entre deux dalles. Un seul. Ça commence toujours comme ça.' },
    ],
  },
  {
    ...posted('npc-eclaireur'), name: 'Perrin l’éclaireur', role: 'Éclaireur',
    greeting: 'Tu tiens la lisière, maintenant. Les sangliers sont nerveux ; reste au vent et frappe avant qu’ils ne chargent.',
    dialogues: [
      { minReputation: 25, text: 'Edda crie ton nom jusqu’ici. Même les sangliers savent qui tu es ; ça ne les rend pas plus malins.' },
      { minReputation: 50, text: 'Tu reviens toujours. C’est bien : la lisière n’aime pas les gens qui passent une seule fois.' },
    ],
    story: [
      { after: 'q-piece-au-vif', text: 'Une pièce dans le Vif, ça ne nourrit personne. Mais les anciens le faisaient, alors je regarde la rivière quand je passe.' },
      { after: 'q-avis-perrin', text: 'L’avis d’Edda est cloué droit. Si les sangliers savaient lire, ils partiraient d’eux-mêmes.' },
      { after: 'q-colis-eclaireur', text: 'Le colis de Mira est arrivé entier. J’ai partagé le pain dur, pas les nouvelles.' },
      { after: 'q-eclaireur', text: 'Dix de moins sur la lisière. Tu frappes propre. Les bêtes ne t’en voudront pas, moi non plus.' },
      { after: 'q-piquets-perrin', text: 'Les piquets tiennent. Avec des défenses de sanglier, la palissade mord plus fort que ce qu’elle garde.' },
      { after: 'q-solitaire', text: 'Deux nuits sans entendre gratter la palissade. J’avais oublié le bruit du vent tout seul. Reste au large de sa bauge : une autre bête la prendra.' },
      { after: 'q-rapport-perrin', text: 'Aldric a mon rapport. Il sait ce que je vois. Pour ce que je tais, il faudra me demander en face.' },
      { after: 'q-huile-pour-remi', text: 'Tu as trouvé Rémi. Bien. Je lui dois plus qu’une fiole, mais l’huile, c’est déjà un aveu.' },
      { after: 'q-traces-de-rowan', text: 'Le croquis de Rowan… Des pattes, pas des sabots. Il a raison sur le dessin. Pas sur le reste.' },
      { after: 'q-route-ouest', text: 'Une flamme sans gardien, des cabanes sans pêcheurs. L’ouest est plus vide que je ne croyais. Je garde un œil dessus, d’ici.' },
    ],
  },
  {
    ...posted('npc-garde'), name: 'Garde Tomas', role: 'Éclaireur',
    greeting: 'Tu as passé la lisière ? Bien. Ici, les loups chassent en meute. Reste groupé et ne les laisse pas t’encercler.',
    story: [
      { after: 'q-lanternes', text: 'Toutes allumées. Il en reste une sans nom, au bout de la branche. Tant que je ne sais pas à qui elle est, elle brûle aussi.' },
      { after: 'q-alpha', text: 'Croc-Noir est tombé. La meute se cherche un chef et ne regarde plus les sentiers. Bon travail. Tu peux souffler, moi pas.' },
    ],
  },
  {
    ...posted('npc-ermite'), name: 'Ysolde l’ermite', role: 'Ermite',
    greeting: 'La brume ne te lâchera pas, ici. Les loups qui la respirent sont devenus autre chose. Méfie-toi de leurs yeux pâles.',
    story: [
      { after: 'q-essence', text: 'Tes flacons sont sur l’étagère. La nuit, ils bougent. Toujours vers le nord. Je me demandais si je devais te le dire.' },
      { after: 'q-oeil-pale', text: 'Tu entends ? Rien. J’avais oublié que la lande savait se taire. Elle ne le fera pas longtemps ; assieds-toi, profite.' },
      { after: 'q-galet', text: 'Le tas a grandi d’un galet. Je dors. Mal, mais je dors. Si les runes s’éclairent encore, là-haut, ne les regarde pas trop longtemps.' },
    ],
  },
  {
    ...posted('npc-guetteur'), name: 'Cael la guetteuse', role: 'Guetteuse',
    greeting: 'Le vent porte des plumes et des cris, par ici. Les harfangs ripostent en piqué ; garde une arme prête et le dos au rocher.',
    story: [
      { after: 'q-patriarche', text: 'Le col est libre. J’ai compté les plumes, les os et les jours : tu es en avance sur l’hiver. N’y prends pas goût.' },
      { after: 'q-crete', text: 'Un dragon mort et une île sans nom. Et moi qui guettais les oiseaux. J’ai tourné ma chaise vers le sud, au cas où.' },
    ],
  },
  {
    ...posted('npc-passeuse'), name: 'Maëlle la passeuse', role: 'Passeuse',
    greeting: 'Ici, la terre ferme ne l’est jamais longtemps. Suis mes piquets, et ne tends pas la main vers ce qui siffle.',
    dialogues: [
      { minReputation: 25, text: 'Edda t’a à la bonne ? Alors tes potions sont à dix pour cent de moins, ici aussi.' },
    ],
    story: [
      { after: 'q-ecailles', text: 'Dix brasses de corde, et pas une fibre de pourrie. Les vipères servent enfin à quelque chose. Toi aussi, note bien.' },
      { after: 'q-tonnelet', text: 'Le tonnelet d’Odon n’a pas passé la nuit. S’il demande, dis-lui qu’il a servi à calfater le bac.' },
      { after: 'q-reine-noyee', text: 'L’eau à la taille, tu dis. Deux brasses avant le diadème : mes piquets restent où ils sont. La reine sait tenir un chenal, au moins.' },
      { after: 'q-vieille-ecaille', text: 'La Vieille Écaille dort pour de bon. J’ai planté un piquet à sa place : c’est le seul du marais qui ne bouge pas.' },
    ],
  },
  {
    ...posted('npc-veilleur'), name: 'Halvard le veilleur', role: 'Veilleur',
    greeting: 'Le givre ne pardonne pas les pas pressés. Les lynx te verront bien avant que tu ne les voies ; garde de quoi te soigner.',
    dialogues: [
      { minReputation: 25, text: 'Même ici, on entend Edda crier ton nom. Tes potions sont à dix pour cent de moins ; ne me fais pas répéter, il fait froid.' },
    ],
    story: [
      { after: 'q-fourrures', text: 'La garnison a chaud. Du coup, elle ronfle. Je ne dors toujours pas, mais ce n’est plus à cause du froid.' },
      { after: 'q-porte-et-source', text: 'La porte tient, l’eau fume encore. Tu as vérifié les deux sans qu’il m’en coûte un pas. L’eau soigne tout, sauf l’ennui ; je reste donc malade.' },
      { after: 'q-griffe-blanche', text: 'Griffe-Blanche ne viendra plus. J’ai regardé la crête toute la nuit, par habitude. Rien. C’est long, une nuit où il n’y a rien.' },
      { after: 'q-medaille-cretes', text: 'Une médaille… Je l’ai clouée à la porte du poste. Quand le vent tourne, elle tinte. C’est mon meilleur guetteur, et elle ne dort pas non plus.' },
      { after: 'q-roi-dechu', text: 'Les lumières de Valombre se sont éteintes l’une après l’autre. Comme des gens qui vont se coucher. J’ai presque bâillé.' },
    ],
  },
  {
    ...posted('npc-chroniqueuse'), name: 'Isaure la chroniqueuse', role: 'Chroniqueuse',
    greeting: 'Doucement. Ici, même les pas ont des oreilles. Je recopie les noms des morts de Valombre ; certains reviennent les corriger.',
    story: [
      { after: 'q-garde-morte', text: 'Je peux traverser le faubourg sans saluer personne. Cela me manque un peu. Ils étaient très ponctuels.' },
      { after: 'q-serment', text: '« Jusqu’à ce que le roi nous relève. » Mille fois la même ligne, et pas une faute. Je connais des vivants moins appliqués.' },
      { after: 'q-roi-dechu', text: 'Ils se sont couchés dans l’ordre des rondes. J’ai vérifié. Il ne reste qu’à porter leurs noms à ceux qui les ont laissés seuls.' },
      { after: 'q-noms', text: 'Les noms sont au village. La brume, elle, n’est pas partie avec le roi : elle vient donc de plus loin. J’ai ouvert un cahier neuf.' },
    ],
  },
  // --- Hameau du Gué
  {
    id: 'npc-aubergiste', name: 'Odon l’aubergiste', role: 'Aubergiste', x: 5, z: 116,
    greeting: 'Entre donc, la route est longue et ma soupe est épaisse. On sert les gens de Clairière, ici, et ceux qui en reviennent.',
    dialogues: [
      { minReputation: 25, text: 'La route m’a parlé de toi, et Edda plus fort que la route : dix pour cent de moins sur les potions, c’est la maison.' },
    ],
    story: [
      { after: 'q-sel-odon', text: 'La soupe est salée ! Assieds-toi, la première écuelle est pour toi. La route parle, ici : écoute-la, et ressers-toi.' },
      { after: 'q-verger', text: 'Le cidre travaille. Dans un mois, il chantera. Les sangliers t’ont laissé de quoi remplir trois tonneaux, c’est une bonne année.' },
      { after: 'q-marie-grise', text: 'Illisibles… Ma sœur écrivait mal, de toute façon. Je garde sa chaise au coin du feu. On ne sait jamais ce que la mer rend.' },
    ],
  },
  {
    id: 'npc-meuniere', name: 'Jehanne la meunière', role: 'Meunière', x: -24, z: 100,
    greeting: 'Attention aux ailes ! Le moulin ne s’arrête pas pour les curieux. Moi non plus, mais je peux parler en travaillant.',
    story: [
      { after: 'q-farine', text: 'Le village a son pain, la charrette a sa roue. Parle, je t’écoute ; mais parle fort, la meule n’a pas d’oreille.' },
      { after: 'q-ormeaux', text: 'La table mise, la porte ouverte… Quand on part, on ferme. On ne laisse ouvert que quand on court.' },
      { after: 'q-traces', text: 'La meute est remontée sur sa lande. J’ai mis une lampe à la fenêtre des Ormeaux. S’ils reviennent, ils verront qu’on les attendait.' },
      { after: 'q-fleurs', text: 'Tu les as posées face au large ? Bien. Il aimait voir venir le temps. Le bac reviendra quand il voudra ; le grain, lui, n’attend pas.' },
    ],
  },
  {
    id: 'npc-gardien-phare', name: 'Rémi le gardien du phare', role: 'Gardien du phare', x: 10, z: 122,
    greeting: 'Le phare brûle encore, si le vent ne ment pas. Je ne suis pas parti par lâcheté : l’eau montait trop vite.',
    dialogues: [
      { minReputation: 25, text: 'On te connaît même ici. Si tu passes par la côte, regarde la flamme : je ne la dois plus qu’au vent.' },
      { minReputation: 50, text: 'Tu as fait plus pour la côte que les gardes du port. Le port n’a plus de gardes, c’est vrai.' },
    ],
    story: [
      { after: 'q-huile-pour-remi', text: 'L’huile de Perrin… Il n’oublie pas ses dettes, lui. Moi, j’ai laissé la flamme seule, et ça me ronge plus que le froid.' },
      { after: 'q-nouvelles-du-phare', text: 'La flamme tient. Alors je peux respirer. Mais les cabanes sont vides pour une raison, et Perrin ne veut pas l’entendre.' },
    ],
  },
];

export function npcById(id: string): NpcDef | undefined { return NPCS.find((n) => n.id === id); }

/** Lignes de dialogue débloquées pour un PNJ à cette réputation d'Edda (dans l'ordre du catalogue). */
export function npcDialogues(npc: NpcDef, reputation = 0): string[] {
  const rep = Number.isFinite(reputation) ? Math.max(0, Math.floor(reputation)) : 0;
  return (npc.dialogues ?? []).filter((d) => rep >= d.minReputation).map((d) => d.text);
}

/** Accueil d'un PNJ (ou `text`, une réplique de `story`), complété des lignes débloquées par la réputation d'Edda. */
export function npcGreeting(npc: NpcDef, reputation = 0, text = npc.greeting): string {
  return [text, ...npcDialogues(npc, reputation)].join(' ');
}

// --- Rencontres itinérantes -------------------------------------------------
/** PNJ temporaire propre à un joueur, hors du village : jamais ajouté au catalogue statique. */
export const ENCOUNTER_NPC = {
  id: 'npc-colporteur',
  name: 'Colporteur égaré',
  role: 'Colporteur itinérant',
  greeting: 'Halte un instant, voyageur : j’ai un conseil ou un petit présent avant de reprendre la route.',
} as const;
/** Durée hors zone sûre et hors combat avant l'apparition (ms). */
export const ENCOUNTER_SPAWN_MS = 8_000;
/** Délai sans dégât ni poursuite exigé pour apparaître ou rester (ms). */
export const ENCOUNTER_CALM_MS = 5_000;
/** Durée de vie avant disparition si le joueur ignore le colporteur (ms). */
export const ENCOUNTER_TTL_MS = 45_000;
/** Délai de réapparition par joueur après un service, une expiration ou un combat (ms). */
export const ENCOUNTER_COOLDOWN_MS = 120_000;
/** Distance d'apparition autour du joueur (unités). */
export const ENCOUNTER_SPAWN_DISTANCE = 2.5;
/** Plafond de potions de soin possédées au-delà duquel le colporteur donne un conseil (pas d'objet). */
export const ENCOUNTER_MAX_POTIONS = 2;
export const ENCOUNTER_GIFT_ITEM = 'potion-soin';

/** Contenu déterministe et borné de la rencontre : petit présent si le sac n'est pas déjà plein, sinon conseil. */
export function encounterOffer(zoneId: string | null, potions: Readonly<Record<string, number>>): { kind: 'gift' | 'tip'; text: string; item?: string } {
  const zone = zoneId ? ZONES.find((z) => z.id === zoneId) : undefined;
  if (zone && countItem(potions, ENCOUNTER_GIFT_ITEM) < ENCOUNTER_MAX_POTIONS) {
    return { kind: 'gift', text: `Tiens, une potion de soin pour la route — ${zone.name} n’est pas tendre.`, item: ENCOUNTER_GIFT_ITEM };
  }
  if (zone) return { kind: 'tip', text: `Conseil pour ${zone.name} : ${zone.description}` };
  return { kind: 'tip', text: 'Garde le village en vue et longe les zones : c’est là que la chasse rapporte.' };
}

// --- Quêtes ---------------------------------------------------------------
export type ObjectiveKind = 'kill' | 'collect' | 'deliver' | 'visit';

export interface QuestObjective {
  kind: ObjectiveKind;
  /** Type de mob (kill), id d'objet (collect/deliver) ou lieu-dit de geography.ts (visit). */
  target: string;
  count: number;
  label: string;
}

export interface QuestRewards {
  xp: number;
  gold: number;
  items?: Array<{ id: string; count: number }>;
}

export interface QuestDef {
  id: string;
  title: string;
  summary: string;
  giver: string;      // id de PNJ
  turnIn: string;     // id de PNJ
  objectives: QuestObjective[];
  rewards: QuestRewards;
  startItems?: Array<{ id: string; count: number }>; // remis à l'acceptation
  requires?: string[]; // quêtes à avoir TERMINÉES
  minLevel?: number;
  zone?: string;      // zone de chasse (obligatoire si la quête tue des mobs)
  /** Contrat du jour : proposé par `dailyOffers`, purgé au changement de jour UTC. */
  daily?: true;
  /** Contrat du jour : niveau au-delà duquel il n'est plus proposé. */
  maxLevel?: number;
}

export interface QuestState {
  id: string;
  progress: number[];
  acceptedAt: number;
  completedAt?: number;
}

// --- Contrats du jour -------------------------------------------------------
// Des quêtes ordinaires marquées `daily` : mêmes règles, même état, même journal. Trois genres
// (chasse, récolte, pli à porter) = les trois genres d'objectif ; un contrat par genre et par jour.
export const DAY_MS = 86_400_000;
/** Jour UTC d'un instant en millisecondes. Un contrat appartient au jour de son `acceptedAt`. */
export function dayIndex(nowMs: number): number { return Math.floor(nowMs / DAY_MS); }

const r5 = (v: number): number => Math.round(v / 5) * 5;

/** Réserve des contrats : trois par zone, récompenses indexées sur le niveau `lvl` de la zone. */
export const DAILY_QUESTS: QuestDef[] = [
  { zone: 'lisiere', min: 3, max: 4, lvl: 3, mob: 'sanglier', mobs: 'sangliers', drop: 'defense-sanglier', drops: 'défenses de sanglier', npc: 'npc-eclaireur', who: 'Perrin' },
  { zone: 'bois-sombres', min: 4, max: 7, lvl: 5, mob: 'loup-gris', mobs: 'loups gris', drop: 'croc-de-loup', drops: 'crocs de loup', npc: 'npc-garde', who: 'Tomas' },
  { zone: 'landes', min: 6, max: 9, lvl: 7, mob: 'loup-de-brume', mobs: 'loups de brume', drop: 'essence-de-brume', drops: 'essences de brume', npc: 'npc-ermite', who: 'Ysolde' },
  { zone: 'falaises', min: 8, max: 11, lvl: 9, mob: 'harfang', mobs: 'harfangs', drop: 'plume-de-harfang', drops: 'plumes de harfang', npc: 'npc-guetteur', who: 'Cael' },
  { zone: 'marais', min: 10, max: 13, lvl: 11, mob: 'vipere-des-roseaux', mobs: 'vipères des roseaux', drop: 'plaque-de-carapace', drops: 'plaques de carapace', npc: 'npc-passeuse', who: 'Maëlle' },
  { zone: 'cretes', min: 13, max: 16, lvl: 14, mob: 'lynx-des-neiges', mobs: 'lynx des neiges', drop: 'bois-de-cerf', drops: 'bois de cerf givré', npc: 'npc-veilleur', who: 'Halvard' },
  { zone: 'ruines', min: 15, max: 16, lvl: 15, mob: 'revenant', mobs: 'revenants', drop: 'voile-spectral', drops: 'voiles spectraux', npc: 'npc-chroniqueuse', who: 'Isaure' },
].flatMap((z): QuestDef[] => {
  const xp = r5(0.08 * xpToNext(z.lvl));
  const gold = 10 + 6 * z.lvl;
  const base = { daily: true as const, giver: 'npc-crieuse', zone: z.zone, minLevel: z.min, maxLevel: z.max };
  return [
    {
      ...base, id: `daily-chasse-${z.zone}`, title: `Contrat : ${z.mobs}`, summary: `Edda paie pour 8 ${z.mobs} abattus aujourd’hui.`, turnIn: 'npc-crieuse',
      objectives: [{ kind: 'kill', target: z.mob, count: 8, label: `Vaincre des ${z.mobs}` }], rewards: { xp, gold },
    },
    {
      ...base, id: `daily-recolte-${z.zone}`, title: `Contrat : ${z.drops}`, summary: `Le village manque de ${z.drops}. Edda en prend 5 au prix fort.`, turnIn: 'npc-crieuse',
      objectives: [{ kind: 'collect', target: z.drop, count: 5, label: `Récupérer des ${z.drops}` }], rewards: { xp, gold },
    },
    {
      ...base, id: `daily-pli-${z.zone}`, title: `Pli pour ${z.who}`, summary: `Edda a un pli scellé pour ${z.who}. À remettre en main propre, aujourd’hui.`, turnIn: z.npc,
      startItems: [{ id: 'pli-scelle', count: 1 }],
      objectives: [{ kind: 'deliver', target: 'pli-scelle', count: 1, label: `Remettre le pli à ${z.who}` }],
      rewards: { xp: r5(xp / 2), gold, items: [{ id: z.lvl >= 9 ? 'potion-majeure' : 'potion-soin', count: 1 }] },
    },
  ];
});

// --- Réputation d'Edda -----------------------------------------------------
// Points gagnés en jouant (monstres, quêtes, contrats du jour), paliers progressifs et effets
// appliqués par le serveur (boutique, quêtes, offres de contrats). Le suivi vit dans l'état du
// joueur côté moteur ; aucun champ de protocole ni de profil n'est ajouté.
export const REPUTATION_EDDA = {
  kill: 1, quest: 5, daily: 3, inactivityDecayPerDay: 1, potionDiscount: 0.1, questGoldBonus: 0.05,
} as const;
/** Alias de compatibilité pour le nom de l'énoncé. */
export const REPUTATION_Edda = REPUTATION_EDDA;

export const REPUTATION_THRESHOLDS: ReadonlyArray<{ level: number; points: number; unlock: string }> = [
  { level: 2, points: 25, unlock: 'potions 10 % moins chères' },
  { level: 3, points: 50, unlock: 'contrat bonus « Défi du jour »' },
  { level: 4, points: 100, unlock: '+5 % d’or sur les quêtes rendues' },
  { level: 5, points: 200, unlock: 'contrat exclusif et titre « Compagnon d’Edda »' },
];

/** Titre de journal débloqué au dernier palier. */
export const REPUTATION_TITLE = 'Compagnon d’Edda';

const repPoints = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);

/** Palier de réputation (1 sans point, 2 à 25, 3 à 50, 4 à 100, 5 à 200). */
export function reputationLevel(points: number): number {
  const p = repPoints(points);
  let level = 1;
  for (const t of REPUTATION_THRESHOLDS) if (p >= t.points) level = t.level;
  return level;
}

/** Titre débloqué au palier 5, sinon rien. */
export const reputationTitle = (points: number): string | undefined => reputationLevel(points) >= 5 ? REPUTATION_TITLE : undefined;
/** Remise sur les potions (10 % au palier 2, sinon 0). */
export const reputationPotionDiscount = (points: number): number => reputationLevel(points) >= 2 ? REPUTATION_EDDA.potionDiscount : 0;
/** Bonus d'or sur les remises de quête (5 % au palier 4, sinon 0). */
export const reputationQuestGoldBonus = (points: number): number => reputationLevel(points) >= 4 ? REPUTATION_EDDA.questGoldBonus : 0;

/** Réputation après `inactiveDays` jours sans connexion (1 point perdu par jour, plancher 0). */
export function applyReputationDecay(points: number, inactiveDays: number): number {
  const days = Number.isFinite(inactiveDays) ? Math.max(0, Math.floor(inactiveDays)) : 0;
  return Math.max(0, repPoints(points) - days * REPUTATION_EDDA.inactivityDecayPerDay);
}

/** Contrats bonus d'Edda, hors réserve ordinaire : proposés selon le palier de réputation. */
export const EDDA_BONUS_DAILIES: QuestDef[] = [
  {
    id: 'daily-defi-edda', title: 'Défi du jour',
    summary: 'Edda lance un défi aux habitués : abats douze sangliers avant la nuit.',
    giver: 'npc-crieuse', turnIn: 'npc-crieuse', zone: 'lisiere', minLevel: 3,
    objectives: [{ kind: 'kill', target: 'sanglier', count: 12, label: 'Vaincre des sangliers' }],
    rewards: { xp: 120, gold: 30 }, daily: true,
  },
  {
    id: 'daily-compagnon-edda', title: REPUTATION_TITLE,
    summary: 'Contrat de confiance réservé aux compagnons d’Edda : rapporte huit défenses de sanglier.',
    giver: 'npc-crieuse', turnIn: 'npc-crieuse', zone: 'lisiere', minLevel: 3,
    objectives: [{ kind: 'collect', target: 'defense-sanglier', count: 8, label: 'Récupérer des défenses de sanglier' }],
    rewards: { xp: 300, gold: 80 }, daily: true,
  },
];

/** Tous les contrats du jour (réserve ordinaire + bonus de réputation). */
export const ALL_DAILY_QUESTS: QuestDef[] = [...DAILY_QUESTS, ...EDDA_BONUS_DAILIES];

// --- Primes de chasse (Rowan) ------------------------------------------------
// Boucle répétable d'endgame : une seule prime active, cible unique, récompense modeste et remise
// auprès de Rowan uniquement. Distincte des contrats du jour d'Edda (pas de créneau quotidien).
export const BOUNTY_NPC = 'npc-chasseur';
/** Délai après un abandon avant d'accepter une nouvelle prime (anti-abus de reroll). */
export const BOUNTY_ABANDON_COOLDOWN_MS = 60_000;
export interface BountyTemplate {
  id: string; zone: string; mob: string; label: string; count: number;
  minLevel: number; maxLevel: number; xp: number; gold: number;
}
export interface BountyState { id: string; progress: number; acceptedAt: number; }
const BOUNTY_ROWS: Array<[string, number, number, number, string, string, number]> = [
  ['lisiere', 3, 4, 3, 'sanglier', 'sangliers', 6],
  ['bois-sombres', 4, 7, 5, 'loup-gris', 'loups gris', 8],
  ['landes', 6, 9, 7, 'loup-de-brume', 'loups de brume', 8],
  ['falaises', 8, 11, 9, 'harfang', 'harfangs', 6],
  ['marais', 10, 13, 11, 'vipere-des-roseaux', 'vipères des roseaux', 6],
  ['cretes', 13, 16, 14, 'lynx-des-neiges', 'lynx des neiges', 8],
  ['ruines', 15, 16, 15, 'revenant', 'revenants de Valombre', 8],
];
/** Primes de chasse : une par zone (6 % de `xpToNext(niveau de la zone)` et 8 + 4 × niveau en or). */
export const BOUNTIES: BountyTemplate[] = BOUNTY_ROWS.map(([zone, minLevel, maxLevel, lvl, mob, mobs, count]) => ({
  id: `prime-${zone}`, zone, mob, label: `Vaincre des ${mobs}`, count, minLevel, maxLevel,
  xp: r5(0.06 * xpToNext(lvl)), gold: 8 + 4 * lvl,
}));
export function bountyTemplate(id: string): BountyTemplate | undefined { return BOUNTIES.find((b) => b.id === id); }
/** Primes possibles pour ce niveau et ces zones déverrouillées. */
export function bountyOffers(level: number, unlocked: readonly string[]): BountyTemplate[] {
  return BOUNTIES.filter((b) => b.minLevel <= level && level <= b.maxLevel && unlocked.includes(b.zone));
}
/** Prime proposée : rotation déterministe par `seq` parmi les zones éligibles. */
export function bountyOffer(level: number, unlocked: readonly string[], seq = 0): BountyTemplate | null {
  const pool = bountyOffers(level, unlocked);
  const n = Number.isFinite(seq) ? Math.abs(Math.floor(seq)) : 0;
  return pool.length > 0 ? pool[n % pool.length] : null;
}
/** Progression d'une prime sur un monstre vaincu : seul le type demandé compte, plafonné à `count`. */
export function recordBountyKill(state: BountyState, mob: string): BountyState {
  const def = bountyTemplate(state.id);
  if (!def || def.mob !== mob || state.progress >= def.count) return state;
  return { ...state, progress: state.progress + 1 };
}

/** Ce qui s'ouvre au village à un niveau donné : le message de montée de niveau l'annonce. */
export const LEVEL_NEWS: Record<number, string> = {
  2: 'Ton foyer t’attend au village : à toi de le meubler.',
  3: 'Edda te confie ses contrats du jour, et Rowan ses primes de chasse.',
};

// Le début se dévoile pas à pas (testé) : une seule piste à la fois jusqu'à la lame du village, qui mène chez Aldric,
// Mira, Rowan puis Bruni ; Edda et Sylvie ensuite, et les routes de Perrin et d'Odon après elles.
export const QUESTS: QuestDef[] = [
  {
    id: 'q-bienvenue',
    title: 'Bienvenue à Clairière-du-Vent',
    summary: 'Porte cette lettre à Mira, la marchande, de l’autre côté de la place. Elle sait qui a besoin de quoi : ici, on commence toujours par elle.',
    giver: 'npc-maire',
    turnIn: 'npc-marchande',
    startItems: [{ id: 'lettre-du-maire', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'lettre-du-maire', count: 1, label: 'Remettre la lettre à Mira' },
    ],
    // Réglage d’équilibrage du niveau 1 (levels.1.minutes) : XP d’introduction ramenée à 15 (un pas de −15 % répété).
    // Le niveau 1 était trop court ; cette baisse d’XP des livraisons d’introduction l’allonge sans sortir doneH de sa fourchette.
    rewards: { xp: 15, gold: 8 },
  },
  {
    id: 'q-proclamation-edda',
    title: 'La voix du village',
    summary: 'Le maire Aldric te confie sa proclamation à porter à Edda la crieuse, qui affiche les contrats du jour.',
    giver: 'npc-maire',
    turnIn: 'npc-crieuse',
    requires: ['q-lame'],
    minLevel: 1,
    startItems: [{ id: 'proclamation-du-maire', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'proclamation-du-maire', count: 1, label: 'Remettre la proclamation à Edda' },
    ],
    // Livraison de début de jeu : même barème que « Bienvenue à Clairière-du-Vent » (réglé à 15 XP pour levels.1.minutes).
    rewards: { xp: 15, gold: 8 },
  },
  {
    id: 'q-graines-sylvie',
    title: 'Des graines pour Sylvie',
    summary: 'Mira la marchande te confie un sachet de graines à porter à Sylvie la jardinière, au village.',
    giver: 'npc-marchande',
    turnIn: 'npc-jardiniere',
    requires: ['q-proclamation-edda'],
    minLevel: 1,
    startItems: [{ id: 'sachet-de-graines', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'sachet-de-graines', count: 1, label: 'Remettre le sachet de graines à Sylvie' },
    ],
    // Livraison de début de jeu : même barème que « Bienvenue à Clairière-du-Vent » (réglé à 15 XP pour levels.1.minutes).
    rewards: { xp: 15, gold: 8 },
  },
  {
    id: 'q-avis-perrin',
    title: 'Avis pour la lisière',
    summary: 'Edda la crieuse confie un avis à afficher à l’avant-poste de la Lisière, à remettre à Perrin l’éclaireur.',
    giver: 'npc-crieuse',
    turnIn: 'npc-eclaireur',
    requires: ['q-proclamation-edda'],
    minLevel: 2,
    startItems: [{ id: 'avis-d-edda', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'avis-d-edda', count: 1, label: "Remettre l'avis à Perrin" },
    ],
    // Livraison : 10 × niveau² = 40 XP, même barème que « Un colis pour l’éclaireur ».
    rewards: { xp: 40, gold: 10 },
  },
  {
    id: 'q-colis-eclaireur',
    title: 'Un colis pour l’éclaireur',
    summary: 'Mira la marchande confie un colis de marchandises à porter à Perrin l’éclaireur, sur la Lisière.',
    giver: 'npc-marchande',
    turnIn: 'npc-eclaireur',
    requires: ['q-graines-sylvie'],
    minLevel: 2,
    startItems: [{ id: 'colis-de-mira', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'colis-de-mira', count: 1, label: 'Remettre le colis à Perrin' },
    ],
    // Livraison : 10 × niveau² = 40 XP, plus une petite somme d'or du village.
    rewards: { xp: 40, gold: 10 },
  },
  {
    id: 'q-sangliers',
    title: 'Sangliers en pagaille',
    summary: 'Rowan veut que tu éclaircisses la harde de la Lisière : passe le Pont des Saules, à l’ouest du village, et choisis bien tes coups.',
    giver: 'npc-chasseur',
    turnIn: 'npc-chasseur',
    requires: ['q-bienvenue'],
    zone: 'lisiere',
    objectives: [
      { kind: 'kill', target: 'sanglier', count: 6, label: 'Vaincre des sangliers' },
    ],
    rewards: { xp: 90, gold: 12, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-rapport-rowan',
    title: 'Le rapport du chasseur',
    summary: 'La harde est éclaircie. Rowan te confie son rapport de chasse, à remettre au maire Aldric.',
    giver: 'npc-chasseur',
    turnIn: 'npc-maire',
    requires: ['q-sangliers'],
    minLevel: 1,
    startItems: [{ id: 'rapport-de-rowan', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'rapport-de-rowan', count: 1, label: 'Remettre le rapport au maire' },
    ],
    // Livraison de début de jeu : même barème que « Bienvenue à Clairière-du-Vent ».
    rewards: { xp: 40, gold: 8 },
  },
  {
    id: 'q-bon-bruni',
    title: 'Un bon pour la forge',
    summary: 'Aldric signe un bon pour Bruni, la forgeronne : chez elle, l’or et le butin des bêtes deviennent de meilleures armes. Porte-le-lui.',
    giver: 'npc-maire',
    turnIn: 'npc-forgeron',
    requires: ['q-rapport-rowan'],
    minLevel: 1,
    startItems: [{ id: 'bon-de-commande', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'bon-de-commande', count: 1, label: 'Remettre le bon à Bruni' },
    ],
    // Livraison de début de jeu : même barème que « Bienvenue à Clairière-du-Vent ».
    rewards: { xp: 40, gold: 8 },
  },
  {
    id: 'q-couteau-rowan',
    title: 'Un couteau pour Rowan',
    summary: 'Bruni la forgeronne te confie un couteau aiguisé à porter à Rowan le chasseur.',
    giver: 'npc-forgeron',
    turnIn: 'npc-chasseur',
    requires: ['q-bon-bruni'],
    minLevel: 1,
    startItems: [{ id: 'couteau-aiguise', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'couteau-aiguise', count: 1, label: 'Remettre le couteau à Rowan' },
    ],
    // Livraison de début de jeu : même barème que « Bienvenue à Clairière-du-Vent ».
    rewards: { xp: 40, gold: 8 },
  },
  {
    id: 'q-defenses',
    title: 'Les défenses du forgeron',
    summary: 'Bruni veut forger une lame pour le village. Il lui faut quatre défenses de sanglier, entières : les bêtes de la Lisière en laissent souvent.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    requires: ['q-bon-bruni'],
    objectives: [
      { kind: 'collect', target: 'defense-sanglier', count: 4, label: 'Récupérer des défenses de sanglier' },
    ],
    rewards: { xp: 90, gold: 18 },
  },
  {
    id: 'q-lame',
    title: 'La lame du village',
    summary: 'La lame du village est prête, encore tiède. Porte-la au maire Aldric : il veut la voir au mur avant ce soir.',
    giver: 'npc-forgeron',
    turnIn: 'npc-maire',
    requires: ['q-defenses'],
    startItems: [{ id: 'lame-du-village', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'lame-du-village', count: 1, label: 'Remettre la lame au maire' },
    ],
    rewards: { xp: 60, gold: 25, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-ordre-tomas',
    title: 'Ordre pour les Bois des Ombres',
    summary: 'Le maire Aldric te confie un ordre scellé pour Tomas, aux Bois des Ombres : le garde doit signaler tout mouvement de meute.',
    giver: 'npc-maire',
    turnIn: 'npc-garde',
    requires: ['q-lame'],
    minLevel: 4,
    startItems: [{ id: 'ordre-du-maire', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'ordre-du-maire', count: 1, label: 'Remettre l’ordre à Tomas' },
    ],
    rewards: { xp: 160, gold: 20 },
  },
  {
    id: 'q-loups',
    title: 'La meute des Ombres',
    summary: 'Tomas l’éclaireur signale une meute de loups gris qui rôde dans les Bois des Ombres.',
    giver: 'npc-garde',
    turnIn: 'npc-garde',
    zone: 'bois-sombres',
    minLevel: 4,
    objectives: [
      { kind: 'kill', target: 'loup-gris', count: 6, label: 'Vaincre des loups gris' },
    ],
    rewards: { xp: 335, gold: 20 },
  },
  {
    id: 'q-renfort',
    title: 'Renfort aux Bois des Ombres',
    summary: 'Tomas l’éclaireur manque de bras : la meute des Bois des Ombres grossit et les loups gris rôdent toujours plus près des sentiers.',
    giver: 'npc-garde',
    turnIn: 'npc-garde',
    zone: 'bois-sombres',
    minLevel: 6,
    requires: ['q-loups'],
    objectives: [
      { kind: 'kill', target: 'loup-gris', count: 8, label: 'Vaincre des loups gris' },
    ],
    rewards: { xp: 650, gold: 35 },
  },
  {
    id: 'q-crocs',
    title: 'Trophées de meute',
    summary: 'Tomas veut des crocs de loup pour jauger la menace. Bruni les paiera au prix fort.',
    giver: 'npc-garde',
    turnIn: 'npc-garde',
    zone: 'bois-sombres',
    minLevel: 4,
    objectives: [
      { kind: 'collect', target: 'croc-de-loup', count: 5, label: 'Récupérer des crocs de loup' },
    ],
    rewards: { xp: 335, gold: 22 },
  },
  {
    id: 'q-ours',
    title: 'Le roi des Ombres',
    summary: 'Un ours brun massif terrorise les sentiers profonds. Tomas demande qu’on le délivre de lui.',
    giver: 'npc-garde',
    turnIn: 'npc-garde',
    zone: 'bois-sombres',
    minLevel: 6,
    requires: ['q-loups'],
    objectives: [
      { kind: 'kill', target: 'ours-brun', count: 4, label: 'Vaincre des ours bruns' },
    ],
    rewards: { xp: 650, gold: 35, items: [{ id: 'potion-soin', count: 2 }] },
  },
  {
    id: 'q-avertissement-tomas',
    title: 'Avertissement pour les Landes',
    summary: 'Tomas te confie un avertissement scellé pour Ysolde l’ermite : la menace des Bois des Ombres gagne les Landes de Brume.',
    giver: 'npc-garde',
    turnIn: 'npc-ermite',
    minLevel: 6,
    requires: ['q-ours'],
    startItems: [{ id: 'avertissement-de-tomas', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'avertissement-de-tomas', count: 1, label: 'Remettre l’avertissement à Ysolde' },
    ],
    rewards: { xp: 300, gold: 25 },
  },
  {
    id: 'q-brume',
    title: 'Les yeux pâles',
    summary: 'Ysolde l’ermite entend les loups de brume se rapprocher. Elle veut qu’on éclaircisse leur meute avant qu’ils ne descendent vers le bois.',
    giver: 'npc-ermite',
    turnIn: 'npc-ermite',
    zone: 'landes',
    minLevel: 6,
    requires: ['q-ours'],
    objectives: [
      { kind: 'kill', target: 'loup-de-brume', count: 6, label: 'Vaincre des loups de brume' },
    ],
    rewards: { xp: 650, gold: 40, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-essence',
    title: 'La brume en flacon',
    summary: 'Ysolde veut étudier l’essence qui s’échappe des loups de brume. Rapporte-lui quelques filaments intacts.',
    giver: 'npc-ermite',
    turnIn: 'npc-ermite',
    zone: 'landes',
    minLevel: 7,
    requires: ['q-brume'],
    objectives: [
      { kind: 'collect', target: 'essence-de-brume', count: 4, label: 'Récupérer des essences de brume' },
    ],
    rewards: { xp: 880, gold: 32 },
  },
  {
    id: 'q-sachet-ysolde',
    title: 'Un sachet pour Mira',
    summary: 'Ysolde l’ermite confie à l’aventurier un sachet d’herbes séchées pour la réserve de Mira la marchande, au village.',
    giver: 'npc-ermite',
    turnIn: 'npc-marchande',
    minLevel: 7,
    requires: ['q-essence'],
    startItems: [{ id: 'sachet-d-herbes', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'sachet-d-herbes', count: 1, label: 'Remettre le sachet d’herbes à Mira' },
    ],
    // Livraison : 10 × niveau² = 490 XP, plus une petite somme d'or du palier.
    rewards: { xp: 490, gold: 30 },
  },
  {
    id: 'q-grigris-mira',
    title: 'Les grigris de Mira',
    summary: 'Mira la marchande fabrique des gri-gris porte-bonheur pour les voyageurs : il lui faut des crocs de loup des Bois des Ombres et des essences de brume des Landes.',
    giver: 'npc-marchande',
    turnIn: 'npc-marchande',
    minLevel: 7,
    requires: ['q-colis-eclaireur', 'q-essence'],
    objectives: [
      { kind: 'collect', target: 'croc-de-loup', count: 3, label: 'Récupérer des crocs de loup' },
      { kind: 'collect', target: 'essence-de-brume', count: 3, label: 'Récupérer des essences de brume' },
    ],
    rewards: { xp: 880, gold: 40 },
  },
  {
    id: 'q-baume-guette',
    title: 'Le baume d’Ysolde',
    summary: 'Ysolde prépare un baume pour les mains gercées de Cael la guetteuse, là-haut sur les Falaises du Sud. Porte-le-lui.',
    giver: 'npc-ermite',
    turnIn: 'npc-guetteur',
    minLevel: 8,
    requires: ['q-essence'],
    startItems: [{ id: 'baume-d-ysolde', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'baume-d-ysolde', count: 1, label: 'Remettre le baume à Cael' },
    ],
    rewards: { xp: 640, gold: 30, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-harfangs',
    title: 'Les messagers du vent',
    summary: 'Cael la guetteuse dit que les harfangs attaquent les voyageurs sur la crête. Abats-en quelques-uns pour rouvrir le sentier.',
    giver: 'npc-guetteur',
    turnIn: 'npc-guetteur',
    zone: 'falaises',
    minLevel: 8,
    requires: ['q-essence'],
    objectives: [
      { kind: 'kill', target: 'harfang', count: 5, label: 'Vaincre des harfangs' },
    ],
    rewards: { xp: 1150, gold: 45, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-falaises',
    title: 'Le repaire des vieux ours',
    summary: 'Les ours des falaises ont élu domicile dans les rochers, non loin de la guette. Cael veut qu’on les en déloge.',
    giver: 'npc-guetteur',
    turnIn: 'npc-guetteur',
    zone: 'falaises',
    minLevel: 9,
    requires: ['q-harfangs'],
    objectives: [
      { kind: 'kill', target: 'ours-des-falaises', count: 4, label: 'Vaincre des ours des falaises' },
    ],
    rewards: { xp: 1458, gold: 60, items: [{ id: 'potion-soin', count: 2 }] },
  },
  // --- Lisière (1-3) : Perrin l'éclaireur
  {
    id: 'q-eclaireur', title: 'Tenir la lisière', summary: 'Perrin l’éclaireur veut une lisière dégagée avant la nuit. Éclaircis encore la harde.',
    giver: 'npc-eclaireur', turnIn: 'npc-eclaireur', zone: 'lisiere', minLevel: 2, requires: ['q-sangliers'],
    objectives: [{ kind: 'kill', target: 'sanglier', count: 10, label: 'Vaincre des sangliers' }],
    rewards: { xp: 265, gold: 15, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-solitaire', title: 'Le Vieux Solitaire', summary: 'Un vieux mâle balafré retourne la lisière chaque nuit. Perrin te prévient : celui-là ne tombe pas en trois coups.',
    giver: 'npc-eclaireur', turnIn: 'npc-eclaireur', zone: 'lisiere', minLevel: 3, requires: ['q-eclaireur'],
    objectives: [{ kind: 'kill', target: 'vieux-solitaire', count: 1, label: 'Vaincre le Vieux Solitaire' }],
    rewards: { xp: 310, gold: 30, items: [{ id: 'potion-soin', count: 2 }] },
  },
  {
    id: 'q-rapport-perrin', title: 'Le rapport de l’éclaireur', summary: 'La lisière est tenue. Perrin te confie son rapport sur la Lisière, à remettre au maire Aldric.',
    giver: 'npc-eclaireur', turnIn: 'npc-maire', minLevel: 3, requires: ['q-solitaire'],
    startItems: [{ id: 'rapport-de-perrin', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'rapport-de-perrin', count: 1, label: 'Remettre le rapport au maire' }],
    rewards: { xp: 90, gold: 15 },
  },
  {
    id: 'q-piquets-perrin', title: 'Piquets pour la lisière', summary: 'Perrin l’éclaireur veut consolider la palissade de l’avant-poste : rapporte-lui des défenses de sanglier pour armer les piquets.',
    giver: 'npc-eclaireur', turnIn: 'npc-eclaireur', zone: 'lisiere', minLevel: 3, requires: ['q-eclaireur'],
    objectives: [{ kind: 'collect', target: 'defense-sanglier', count: 6, label: 'Récupérer des défenses de sanglier' }],
    rewards: { xp: 162, gold: 20 },
  },
  // --- Bois des Ombres (4-7)
  {
    id: 'q-sentiers', title: 'Sentiers sûrs', summary: 'Les bûcherons n’osent plus entrer dans le bois. Tomas veut des sentiers praticables : loups et ours doivent reculer.',
    giver: 'npc-garde', turnIn: 'npc-garde', zone: 'bois-sombres', minLevel: 5, requires: ['q-loups'],
    objectives: [{ kind: 'kill', target: 'loup-gris', count: 8, label: 'Vaincre des loups gris' }, { kind: 'kill', target: 'ours-brun', count: 3, label: 'Vaincre des ours bruns' }],
    rewards: { xp: 450, gold: 30 },
  },
  {
    id: 'q-alpha', title: 'Croc-Noir', summary: 'La meute obéit à un alpha au pelage noir. Tant qu’il vit, les loups reviendront. Tomas conseille de ne pas y aller seul.',
    giver: 'npc-garde', turnIn: 'npc-garde', zone: 'bois-sombres', minLevel: 6, requires: ['q-sentiers'],
    objectives: [{ kind: 'kill', target: 'croc-noir', count: 1, label: 'Vaincre Croc-Noir' }],
    rewards: { xp: 1080, gold: 60, items: [{ id: 'potion-soin', count: 2 }] },
  },
  {
    id: 'q-rapport-tomas', title: 'Le rapport du garde', summary: 'Les Bois des Ombres sont tenus. Tomas te confie son rapport, à remettre au maire Aldric.',
    giver: 'npc-garde', turnIn: 'npc-maire', minLevel: 6, requires: ['q-alpha'],
    startItems: [{ id: 'rapport-de-tomas', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'rapport-de-tomas', count: 1, label: 'Remettre le rapport au maire' }],
    rewards: { xp: 360, gold: 25 },
  },
  // --- Landes de Brume (6-9)
  {
    id: 'q-veillee', title: 'La veillée d’Ysolde', summary: 'Ysolde veut passer une nuit sans hurlement. Repousse les loups de brume et les ours qui rôdent autour de son feu.',
    giver: 'npc-ermite', turnIn: 'npc-ermite', zone: 'landes', minLevel: 7, requires: ['q-brume'],
    objectives: [{ kind: 'kill', target: 'loup-de-brume', count: 8, label: 'Vaincre des loups de brume' }, { kind: 'kill', target: 'ours-brun', count: 4, label: 'Vaincre des ours bruns' }],
    rewards: { xp: 880, gold: 45, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-oeil-pale', title: 'Œil-Pâle', summary: 'Un loup de brume à l’œil délavé règne sur les hautes bruyères. Ysolde ne veut plus l’entendre hurler.',
    giver: 'npc-ermite', turnIn: 'npc-ermite', zone: 'landes', minLevel: 9, requires: ['q-veillee'],
    objectives: [{ kind: 'kill', target: 'oeil-pale', count: 1, label: 'Vaincre Œil-Pâle' }],
    rewards: { xp: 1756, gold: 100, items: [{ id: 'potion-majeure', count: 2 }] },
  },
  {
    id: 'q-rapport-ysolde', title: 'Le rapport de l’ermite', summary: 'Les Landes sont tenues. Ysolde te confie son rapport sur les Landes de Brume, à remettre au maire Aldric.',
    giver: 'npc-ermite', turnIn: 'npc-maire', minLevel: 9, requires: ['q-oeil-pale'],
    startItems: [{ id: 'rapport-d-ysolde', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'rapport-d-ysolde', count: 1, label: 'Remettre le rapport au maire' }],
    rewards: { xp: 880, gold: 40 },
  },
  // --- Falaises du Sud (8-10)
  {
    id: 'q-plumes', title: 'Des plumes pour les flèches', summary: 'Cael empenne ses flèches avec des plumes de harfang. Elle en manque toujours.',
    giver: 'npc-guetteur', turnIn: 'npc-guetteur', zone: 'falaises', minLevel: 8, requires: ['q-harfangs'],
    objectives: [{ kind: 'collect', target: 'plume-de-harfang', count: 6, label: 'Récupérer des plumes de harfang' }],
    rewards: { xp: 1150, gold: 45 },
  },
  {
    id: 'q-commande-cael',
    title: 'Une commande de pointes pour Bruni',
    summary: 'Cael empenne ses flèches et veut des pointes dignes de ses harfangs. Elle confie une commande scellée à porter à Bruni la forgeronne au village.',
    giver: 'npc-guetteur',
    turnIn: 'npc-forgeron',
    zone: 'falaises',
    minLevel: 8,
    requires: ['q-plumes'],
    startItems: [{ id: 'commande-de-cael', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'commande-de-cael', count: 1, label: 'Remettre la commande à Bruni' },
    ],
    // Livraison : 10 × niveau² = 640 XP, même barème que « Le baume d’Ysolde ».
    rewards: { xp: 640, gold: 30, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-gardiens', title: 'Gardiens des falaises', summary: 'Harfangs et ours se disputent la crête. Cael veut une chasse qui rappelle aux deux espèces qui tient le sentier.',
    giver: 'npc-guetteur', turnIn: 'npc-guetteur', zone: 'falaises', minLevel: 9, requires: ['q-harfangs'],
    objectives: [{ kind: 'kill', target: 'harfang', count: 6, label: 'Vaincre des harfangs' }, { kind: 'kill', target: 'ours-des-falaises', count: 3, label: 'Vaincre des ours des falaises' }],
    rewards: { xp: 1300, gold: 55, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-patriarche', title: 'Le Patriarche', summary: 'Le plus vieux des ours des falaises tient le col. Cael veut le passage libre vers l’est avant l’hiver.',
    giver: 'npc-guetteur', turnIn: 'npc-guetteur', zone: 'falaises', minLevel: 9, requires: ['q-falaises'],
    objectives: [{ kind: 'kill', target: 'patriarche', count: 1, label: 'Vaincre le Patriarche des falaises' }],
    rewards: { xp: 1756, gold: 100, items: [{ id: 'potion-majeure', count: 2 }] },
  },
  {
    id: 'q-rapport-cael', title: 'Le rapport de la guetteuse', summary: 'Les Falaises sont tenues. Cael te confie son rapport, à remettre au maire Aldric.',
    giver: 'npc-guetteur', turnIn: 'npc-maire', minLevel: 10, requires: ['q-patriarche'],
    startItems: [{ id: 'rapport-de-cael', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'rapport-de-cael', count: 1, label: 'Remettre le rapport au maire' }],
    rewards: { xp: 1000, gold: 50 },
  },
  {
    id: 'q-avertissement-cael', title: 'Avertissement pour le Marais', summary: 'Cael te confie un avertissement scellé pour Maëlle la passeuse : les falaises sont tenues, mais la menace descend vers le Marais du Couchant.',
    giver: 'npc-guetteur', turnIn: 'npc-passeuse', minLevel: 10, requires: ['q-patriarche'],
    startItems: [{ id: 'avertissement-de-cael', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'avertissement-de-cael', count: 1, label: 'Remettre l’avertissement à Maëlle' }],
    rewards: { xp: 1000, gold: 40 },
  },
  // --- Marais du Couchant (10-13) : chaîne de Maëlle
  {
    id: 'q-sifflantes', title: 'Les eaux qui sifflent', summary: 'Maëlle ne peut plus planter ses piquets : les vipères des roseaux attaquent tout ce qui bouge. Dégage le gué.',
    giver: 'npc-passeuse', turnIn: 'npc-passeuse', zone: 'marais', minLevel: 10, requires: ['q-falaises'],
    objectives: [{ kind: 'kill', target: 'vipere-des-roseaux', count: 8, label: 'Vaincre des vipères des roseaux' }],
    rewards: { xp: 1800, gold: 70, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-ecailles', title: 'Peaux de vipère', summary: 'Les écailles de vipère font des cordages qui ne pourrissent pas. Maëlle en veut pour son bac.',
    giver: 'npc-passeuse', turnIn: 'npc-passeuse', zone: 'marais', minLevel: 10, requires: ['q-sifflantes'],
    objectives: [{ kind: 'collect', target: 'ecaille-de-vipere', count: 6, label: 'Récupérer des écailles de vipère' }],
    rewards: { xp: 1800, gold: 70 },
  },
  {
    id: 'q-dos-de-pierre', title: 'Les dos de pierre', summary: 'Ce que tu prends pour des rochers, ce sont des tortues des vases. Elles ont coulé deux barques ce mois-ci.',
    giver: 'npc-passeuse', turnIn: 'npc-passeuse', zone: 'marais', minLevel: 11, requires: ['q-sifflantes'],
    objectives: [{ kind: 'kill', target: 'tortue-des-vases', count: 6, label: 'Vaincre des tortues des vases' }],
    rewards: { xp: 2180, gold: 85, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-plaques-carapace', title: 'Plaques pour le bac', summary: 'Les plaques des tortues des vases ne se fendent pas. Maëlle veut en renforcer le bac : le passage sera sûr.',
    giver: 'npc-passeuse', turnIn: 'npc-passeuse', zone: 'marais', minLevel: 11, requires: ['q-dos-de-pierre'],
    objectives: [{ kind: 'collect', target: 'plaque-de-carapace', count: 6, label: 'Récupérer des plaques de carapace' }],
    rewards: { xp: 2180, gold: 70 },
  },
  {
    id: 'q-reine-noyee', title: 'La reine sous l’eau', summary: 'Maëlle se repère à la statue noyée pour tenir le chenal. Elle veut savoir si l’eau a monté jusqu’au diadème.',
    giver: 'npc-passeuse', turnIn: 'npc-passeuse', minLevel: 12, requires: ['q-plaques-carapace'],
    objectives: [{ kind: 'visit', target: 'statue-engloutie', count: 1, label: 'Atteindre la statue engloutie' }],
    rewards: { xp: 1440, gold: 50 },
  },
  {
    id: 'q-vieille-ecaille', title: 'La Vieille Écaille', summary: 'Au cœur du marais dort une tortue plus vieille que le village. Maëlle veut traverser sans la réveiller ; il est trop tard pour ça.',
    giver: 'npc-passeuse', turnIn: 'npc-passeuse', zone: 'marais', minLevel: 12, requires: ['q-dos-de-pierre'],
    objectives: [{ kind: 'kill', target: 'vieille-ecaille', count: 1, label: 'Vaincre la Vieille Écaille' }],
    rewards: { xp: 4320, gold: 150, items: [{ id: 'potion-majeure', count: 2 }] },
  },
  {
    id: 'q-rapport-maelle', title: 'Le rapport de la passeuse', summary: 'Le Marais est tenu. Maëlle te confie son rapport, à remettre au maire Aldric.',
    giver: 'npc-passeuse', turnIn: 'npc-maire', minLevel: 12, requires: ['q-vieille-ecaille'],
    startItems: [{ id: 'rapport-de-maelle', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'rapport-de-maelle', count: 1, label: 'Remettre le rapport au maire' }],
    rewards: { xp: 1690, gold: 70 },
  },
  {
    id: 'q-avertissement-maelle', title: 'Avertissement pour les Crêtes', summary: 'Le marais est tenu, mais la menace remonte vers les Crêtes de Givre. Maëlle te confie un pli scellé pour Halvard le veilleur.',
    giver: 'npc-passeuse', turnIn: 'npc-veilleur', minLevel: 13, requires: ['q-vieille-ecaille'],
    startItems: [{ id: 'avertissement-de-maelle', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'avertissement-de-maelle', count: 1, label: 'Remettre l’avertissement à Halvard' }],
    rewards: { xp: 1690, gold: 55 },
  },
  // --- Crêtes de Givre (13-16) : chaîne de Halvard
  {
    id: 'q-ombres-blanches', title: 'Ombres blanches', summary: 'Halvard a perdu trois chèvres et un éclaireur. Les lynx des neiges chassent jusque sous sa tour.',
    giver: 'npc-veilleur', turnIn: 'npc-veilleur', zone: 'cretes', minLevel: 13, requires: ['q-vieille-ecaille'],
    objectives: [{ kind: 'kill', target: 'lynx-des-neiges', count: 8, label: 'Vaincre des lynx des neiges' }],
    rewards: { xp: 3040, gold: 100, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-fourrures', title: 'Fourrures pour l’hiver', summary: 'La garnison grelotte. Rapporte des fourrures de givre : rien d’autre ne tient chaud là-haut.',
    giver: 'npc-veilleur', turnIn: 'npc-veilleur', zone: 'cretes', minLevel: 13, requires: ['q-ombres-blanches'],
    objectives: [{ kind: 'collect', target: 'fourrure-de-givre', count: 6, label: 'Récupérer des fourrures de givre' }],
    rewards: { xp: 3040, gold: 100 },
  },
  {
    id: 'q-porte-et-source',
    title: 'La porte et l’eau chaude',
    summary: 'Halvard ne dort plus, et ce n’est plus la garnison qui le tient éveillé : va voir si la porte de givre tient toujours et si l’eau des sources fume encore.',
    giver: 'npc-veilleur', turnIn: 'npc-veilleur', minLevel: 14, requires: ['q-fourrures'],
    objectives: [
      { kind: 'visit', target: 'sources-fumantes', count: 1, label: 'Atteindre les Sources fumantes' },
      { kind: 'visit', target: 'arche-de-givre', count: 1, label: 'Passer sous l’Arche de Givre' },
    ],
    rewards: { xp: 1960, gold: 60 },
  },
  {
    id: 'q-seigneurs', title: 'Les seigneurs des crêtes', summary: 'Les cerfs de givre chargent quiconque approche du col. Halvard veut le passage ouvert.',
    giver: 'npc-veilleur', turnIn: 'npc-veilleur', zone: 'cretes', minLevel: 14, requires: ['q-ombres-blanches'],
    objectives: [{ kind: 'kill', target: 'cerf-de-givre', count: 6, label: 'Vaincre des cerfs de givre' }],
    rewards: { xp: 3530, gold: 115, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-bois-cerf', title: 'Des bois pour les lances', summary: 'Halvard veut armer les veilleurs de lances solides ; les cerfs de givre fournissent le bois.',
    giver: 'npc-veilleur', turnIn: 'npc-veilleur', zone: 'cretes', minLevel: 14, requires: ['q-seigneurs'],
    objectives: [{ kind: 'collect', target: 'bois-de-cerf', count: 6, label: 'Récupérer des bois de cerf givré' }],
    rewards: { xp: 3530, gold: 100 },
  },
  {
    id: 'q-griffe-blanche', title: 'Griffe-Blanche', summary: 'Une femelle lynx grande comme un poney règne sur la crête. Halvard ne dort plus. Va, et reviens.',
    giver: 'npc-veilleur', turnIn: 'npc-veilleur', zone: 'cretes', minLevel: 15, requires: ['q-seigneurs'],
    objectives: [{ kind: 'kill', target: 'griffe-blanche', count: 1, label: 'Vaincre Griffe-Blanche' }],
    rewards: { xp: 6750, gold: 200, items: [{ id: 'potion-majeure', count: 3 }] },
  },
  {
    id: 'q-rapport', title: 'Le rapport du veilleur', summary: 'Les crêtes sont tenues. Halvard te confie son rapport pour le maire Aldric.',
    giver: 'npc-veilleur', turnIn: 'npc-maire', minLevel: 15, requires: ['q-griffe-blanche'],
    startItems: [{ id: 'rapport-du-veilleur', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'rapport-du-veilleur', count: 1, label: 'Remettre le rapport au maire' }],
    rewards: { xp: 2250, gold: 150 },
  },
  {
    id: 'q-medaille-cretes', title: 'La médaille des Crêtes', summary: 'Le rapport de Halvard est arrivé au village. Le maire Aldric te confie une médaille pour lui porter la reconnaissance de Clairière-du-Vent.',
    giver: 'npc-maire', turnIn: 'npc-veilleur', minLevel: 15, requires: ['q-rapport'],
    startItems: [{ id: 'medaille-des-cretes', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'medaille-des-cretes', count: 1, label: 'Remettre la médaille à Halvard' }],
    rewards: { xp: 2250, gold: 150 },
  },
  // --- Ruines de Valombre (15-17) : chaîne d'Isaure. Moitié du barème d'XP, le niveau maximal est tout près : l'or prend le relais.
  {
    id: 'q-pli-isaure', title: 'Des lumières dans les ruines', summary: 'Depuis que Griffe-Blanche est tombée, Halvard voit des lumières dans Valombre. Il les a notées, nuit après nuit, pour Isaure la chroniqueuse.',
    giver: 'npc-veilleur', turnIn: 'npc-chroniqueuse', minLevel: 15, requires: ['q-griffe-blanche'],
    startItems: [{ id: 'pli-d-halvard', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'pli-d-halvard', count: 1, label: 'Remettre le pli à Isaure' }],
    rewards: { xp: 1125, gold: 70 },
  },
  {
    id: 'q-garde-morte', title: 'La garde qui ne dort pas', summary: 'Les revenants font toujours leur ronde, et leurs pas effacent les noms gravés au sol. Isaure te demande d’en coucher huit, sans haine : ils sont fatigués.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-chroniqueuse', zone: 'ruines', minLevel: 15, requires: ['q-pli-isaure'],
    objectives: [{ kind: 'kill', target: 'revenant', count: 8, label: 'Coucher des revenants' }],
    rewards: { xp: 2250, gold: 130, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-serment', title: 'Le serment gravé', summary: 'Chaque os de garde porte la même phrase, gravée mille fois. Isaure veut la lire en entier : il lui faut six ossements, et une main qui ne tremble pas.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-chroniqueuse', zone: 'ruines', minLevel: 15, requires: ['q-garde-morte'],
    objectives: [{ kind: 'collect', target: 'os-grave', count: 6, label: 'Récupérer des os gravés' }],
    rewards: { xp: 2250, gold: 130 },
  },
  {
    id: 'q-tombes', title: 'Ouvertes de l’intérieur', summary: 'Au cimetière, les dalles ont été repoussées par en dessous. Isaure n’ose plus y aller seule : compte les tombes vides, et reviens avant la nuit.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-chroniqueuse', minLevel: 15, requires: ['q-garde-morte'],
    objectives: [{ kind: 'visit', target: 'cimetiere-de-valombre', count: 1, label: 'Entrer au cimetière de Valombre' }],
    rewards: { xp: 1125, gold: 70 },
  },
  {
    id: 'q-dernier-feu', title: 'Le dernier feu', summary: 'Valombre allumait un feu quand elle était en danger. Clairière pouvait-elle le voir ? Monte à la tour effondrée, et regarde vers le village.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-chroniqueuse', minLevel: 16, requires: ['q-serment', 'q-tombes'],
    objectives: [{ kind: 'visit', target: 'tour-effondree', count: 1, label: 'Atteindre la tour effondrée' }],
    rewards: { xp: 1280, gold: 120 },
  },
  {
    id: 'q-cloitre', title: 'Ceux qui n’ont plus de nom', summary: 'Les spectres du cloître ont oublié leur nom ; ils rôdent autour de ceux des autres. Isaure doit passer pour atteindre la cathédrale : disperse-en huit.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-chroniqueuse', zone: 'ruines', minLevel: 16, requires: ['q-tombes'],
    objectives: [{ kind: 'kill', target: 'spectre', count: 8, label: 'Disperser des spectres' }],
    rewards: { xp: 2560, gold: 180, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-voiles', title: 'L’encre et le voile', summary: 'Un voile de spectre boit l’encre et ne la rend jamais. Isaure en veut six : cette copie des noms sera la dernière, personne ne reviendra la corriger.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-chroniqueuse', zone: 'ruines', minLevel: 16, requires: ['q-cloitre'],
    objectives: [{ kind: 'collect', target: 'voile-spectral', count: 6, label: 'Récupérer des voiles spectraux' }],
    rewards: { xp: 2560, gold: 180 },
  },
  {
    id: 'q-couronne', title: 'La première cérémonie', summary: 'Le roi fut couronné dans la cathédrale, puis enterré sous la même dalle. Va voir si la dalle est encore en place. Isaure parie que non.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-chroniqueuse', minLevel: 16, requires: ['q-cloitre'],
    objectives: [{ kind: 'visit', target: 'cathedrale-sans-toit', count: 1, label: 'Entrer dans la cathédrale' }],
    rewards: { xp: 1280, gold: 120 },
  },
  {
    id: 'q-roi-dechu', title: 'Relever la garde', summary: 'Les gardes ont juré de tenir jusqu’à ce que leur roi les relève. Il ne l’a jamais fait. Va le lui demander l’arme à la main : ils ont assez veillé.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-chroniqueuse', zone: 'ruines', minLevel: 16, requires: ['q-serment', 'q-couronne'],
    objectives: [{ kind: 'kill', target: 'roi-dechu', count: 1, label: 'Vaincre le Roi déchu' }],
    rewards: { xp: 3840, gold: 300, items: [{ id: 'potion-majeure', count: 3 }] },
  },
  {
    id: 'q-noms', title: 'Les noms de Valombre', summary: 'Clairière a vu le feu de la tour, et personne n’est venu. Isaure n’accuse pas : elle te confie sa chronique, pour que le maire lise les noms à voix haute.',
    giver: 'npc-chroniqueuse', turnIn: 'npc-maire', minLevel: 16, requires: ['q-roi-dechu', 'q-voiles', 'q-dernier-feu'],
    startItems: [{ id: 'chronique-de-valombre', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'chronique-de-valombre', count: 1, label: 'Remettre la chronique au maire' }],
    rewards: { xp: 1280, gold: 200 },
  },
  // --- Hameau du Gué (2-11) : Odon et Jehanne
  {
    id: 'q-sel-odon', title: 'Du sel pour l’auberge', summary: 'Odon ne sale plus sa soupe depuis que la Marie-Grise s’est échouée. Mira lui garde un sac de sel : suis la route du sud jusqu’au Hameau du Gué.',
    giver: 'npc-marchande', turnIn: 'npc-aubergiste', minLevel: 3, requires: ['q-colis-eclaireur'],
    startItems: [{ id: 'sac-de-sel', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'sac-de-sel', count: 1, label: 'Remettre le sel à Odon' }],
    rewards: { xp: 90, gold: 15 },
  },
  {
    id: 'q-moulin', title: 'Les ailes du moulin', summary: 'Jehanne la meunière n’a rien livré depuis trois jours. Odon te demande de pousser jusqu’au moulin, voir si les ailes tournent encore.',
    giver: 'npc-aubergiste', turnIn: 'npc-meuniere', minLevel: 3, requires: ['q-sel-odon'],
    objectives: [{ kind: 'visit', target: 'moulin-du-gue', count: 1, label: 'Aller au Moulin du Gué' }],
    rewards: { xp: 90, gold: 15 },
  },
  {
    id: 'q-farine', title: 'Le pain du village', summary: 'La charrette de Jehanne a perdu une roue, et le village attend son pain. Porte un sac de farine à Mira : c’est elle qui paiera le charron.',
    giver: 'npc-meuniere', turnIn: 'npc-marchande', minLevel: 3, requires: ['q-moulin'],
    startItems: [{ id: 'sac-de-farine', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'sac-de-farine', count: 1, label: 'Remettre la farine à Mira' }],
    rewards: { xp: 90, gold: 15 },
  },
  {
    id: 'q-verger', title: 'Le Vieux Verger', summary: 'Les sangliers retournent le Vieux Verger et mangent les pommes avant Odon. Il voudrait refaire du cidre cette année : huit bêtes de moins, et c’est possible.',
    giver: 'npc-aubergiste', turnIn: 'npc-aubergiste', zone: 'lisiere', minLevel: 3, requires: ['q-sel-odon'],
    objectives: [{ kind: 'kill', target: 'sanglier', count: 8, label: 'Vaincre des sangliers' }],
    rewards: { xp: 185, gold: 20, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-ormeaux', title: 'La table des Ormeaux', summary: 'Les Ormeaux apportaient leur grain chaque mois. Plus rien depuis l’automne. Va voir la ferme, au nord-est du moulin : Jehanne veut savoir, même si elle s’en doute.',
    giver: 'npc-meuniere', turnIn: 'npc-meuniere', minLevel: 5, requires: ['q-farine'],
    objectives: [{ kind: 'visit', target: 'ferme-des-ormeaux', count: 1, label: 'Aller à la ferme des Ormeaux' }],
    rewards: { xp: 250, gold: 25 },
  },
  {
    id: 'q-traces', title: 'Des traces qui fument', summary: 'Un loup de brume est descendu jusqu’aux Ormeaux ; ses traces fument encore dans la cour. Renvoie la meute sur sa lande, avant qu’elle ne trouve le moulin.',
    giver: 'npc-meuniere', turnIn: 'npc-meuniere', zone: 'landes', minLevel: 7, requires: ['q-ormeaux', 'q-brume'],
    objectives: [{ kind: 'kill', target: 'loup-de-brume', count: 6, label: 'Vaincre des loups de brume' }],
    rewards: { xp: 880, gold: 40, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-marie-grise', title: 'Du sel et des lettres', summary: 'La sœur d’Odon devait rentrer par la Marie-Grise. Va jusqu’à l’épave, sur la côte ouest, et vois si la mer a laissé quelque chose à lire.',
    giver: 'npc-aubergiste', turnIn: 'npc-aubergiste', minLevel: 7, requires: ['q-verger'],
    objectives: [{ kind: 'visit', target: 'epave-marie-grise', count: 1, label: 'Fouiller l’épave' }],
    rewards: { xp: 490, gold: 30 },
  },
  {
    id: 'q-fleurs', title: 'Des fleurs pour le ponton', summary: 'Le dernier bac a emmené le mari de Jehanne. Elle n’a plus la jambe pour descendre jusqu’au Ponton des Adieux : porte ses fleurs à sa place.',
    giver: 'npc-meuniere', turnIn: 'npc-meuniere', minLevel: 8, requires: ['q-traces'],
    objectives: [{ kind: 'visit', target: 'ponton-des-adieux', count: 1, label: 'Fleurir le ponton des Adieux' }],
    rewards: { xp: 640, gold: 30 },
  },
  {
    id: 'q-tonnelet', title: 'Un tonnelet pour Maëlle', summary: 'Maëlle a passé l’automne dans l’eau jusqu’aux genoux. Odon lui envoie un tonnelet du Vieux Verger ; il dit qu’elle comprendra.',
    giver: 'npc-aubergiste', turnIn: 'npc-passeuse', minLevel: 11, requires: ['q-verger', 'q-ecailles'],
    startItems: [{ id: 'tonnelet-de-cidre', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'tonnelet-de-cidre', count: 1, label: 'Remettre le tonnelet à Maëlle' }],
    rewards: { xp: 1210, gold: 45 },
  },
  // --- Lieux-dits : une raison de parcourir l'île
  {
    id: 'q-piece-au-vif', title: 'Une pièce pour le Vif', summary: 'Les anciens jetaient une pièce au Vif avant la chasse. Rowan n’y croit pas, mais il ne l’oublie jamais. Passe le Pont des Saules, puis va voir Perrin.',
    giver: 'npc-chasseur', turnIn: 'npc-eclaireur', minLevel: 1, requires: ['q-couteau-rowan'],
    objectives: [{ kind: 'visit', target: 'pont-des-saules', count: 1, label: 'Passer le Pont des Saules' }],
    rewards: { xp: 15, gold: 8 },
  },
  {
    id: 'q-compte-rowan', title: 'Le compte de Rowan', summary: 'Rowan tient le compte de ses sangliers au bivouac des chasseurs, passé la Lisière. Il prétend l’avoir oublié. Il veut surtout que tu le voies.',
    giver: 'npc-chasseur', turnIn: 'npc-chasseur', minLevel: 3, requires: ['q-sangliers'],
    objectives: [{ kind: 'visit', target: 'bivouac-des-chasseurs', count: 1, label: 'Trouver le bivouac des chasseurs' }],
    rewards: { xp: 90, gold: 15 },
  },
  {
    id: 'q-neuf-pierres', title: 'Neuf pierres debout', summary: 'Edda a crié que le Cercle des Anciens compte dix pierres ; un colporteur jure qu’il y en a neuf. Pars du Chêne Père, et va les compter toi-même.',
    giver: 'npc-crieuse', turnIn: 'npc-crieuse', minLevel: 5, requires: ['q-proclamation-edda'],
    objectives: [{ kind: 'visit', target: 'chene-pere', count: 1, label: 'Passer au Chêne Père' }, { kind: 'visit', target: 'cercle-des-anciens', count: 1, label: 'Compter les pierres du Cercle' }],
    rewards: { xp: 250, gold: 25 },
  },
  {
    id: 'q-huile-pour-remi', title: 'De l’huile pour la flamme', summary: 'Perrin garde une fiole d’huile pour une lampe qu’il prétend ne pas connaître. Porte-la à Rémi, au Hameau du Gué.',
    giver: 'npc-eclaireur', turnIn: 'npc-gardien-phare', minLevel: 3, requires: ['q-rapport-perrin'],
    startItems: [{ id: 'huile-de-phare', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'huile-de-phare', count: 1, label: 'Remettre l’huile à Rémi' }],
    rewards: { xp: 90, gold: 15 },
  },
  {
    id: 'q-traces-de-rowan', title: 'Des traces dans la vase', summary: 'Rowan a relevé des empreintes près des Cabanes du Couchant. Il te confie un croquis à montrer à Perrin.',
    giver: 'npc-chasseur', turnIn: 'npc-eclaireur', minLevel: 4, requires: ['q-huile-pour-remi'],
    startItems: [{ id: 'croquis-de-rowan', count: 1 }],
    objectives: [{ kind: 'deliver', target: 'croquis-de-rowan', count: 1, label: 'Remettre le croquis à Perrin' }],
    rewards: { xp: 160, gold: 20 },
  },
  {
    id: 'q-nouvelles-du-phare', title: 'La flamme tient encore', summary: 'Rémi veut savoir si sa flamme brûle toujours au Phare du Ponant. Va voir, et reviens lui dire ce que tu as vu.',
    giver: 'npc-gardien-phare', turnIn: 'npc-gardien-phare', minLevel: 5, requires: ['q-huile-pour-remi'],
    objectives: [{ kind: 'visit', target: 'phare-du-ponant', count: 1, label: 'Vérifier le Phare du Ponant' }],
    rewards: { xp: 250, gold: 25 },
  },
  {
    id: 'q-route-ouest', title: 'La route de l’ouest', summary: 'Rémi n’est plus au phare, et Perrin voit pourtant sa flamme chaque nuit. Passe par les cabanes, pousse jusqu’au phare, et dis-lui qui veille.',
    giver: 'npc-eclaireur', turnIn: 'npc-eclaireur', minLevel: 5, requires: ['q-huile-pour-remi'],
    objectives: [{ kind: 'visit', target: 'cabanes-du-couchant', count: 1, label: 'Passer aux Cabanes du Couchant' }, { kind: 'visit', target: 'phare-du-ponant', count: 1, label: 'Atteindre le Phare du Ponant' }],
    rewards: { xp: 250, gold: 25 },
  },
  {
    id: 'q-lanternes', title: 'Une flamme par bûcheron', summary: 'Tomas rallume chaque soir une lanterne par bûcheron perdu. Ce soir, il tient le poste : va à l’Arbre aux Lanternes, et n’en laisse aucune éteinte.',
    giver: 'npc-garde', turnIn: 'npc-garde', minLevel: 5, requires: ['q-loups'],
    objectives: [{ kind: 'visit', target: 'arbre-aux-lanternes', count: 1, label: 'Rallumer les lanternes' }],
    rewards: { xp: 250, gold: 25 },
  },
  {
    id: 'q-lampes-soufflees', title: 'Les lampes soufflées', summary: 'Bruni ne tire plus rien de Fer-Noir : la nuit, les lampes s’éteignent seules. Elle veut savoir jusqu’où.',
    giver: 'npc-forgeron', turnIn: 'npc-forgeron', minLevel: 8, requires: ['q-crocs-forge'],
    objectives: [{ kind: 'visit', target: 'mine-de-fer-noir', count: 1, label: 'Atteindre la mine de Fer-Noir' }],
    rewards: { xp: 640, gold: 30 },
  },
  {
    id: 'q-galet', title: 'Un galet pour le silence', summary: 'Une nuit sans hurlement vaut un galet sur l’Autel de Brume. Dépose celui-ci, puis va voir l’obélisque : Ysolde veut savoir si ses runes dorment aussi.',
    giver: 'npc-ermite', turnIn: 'npc-ermite', minLevel: 9, requires: ['q-oeil-pale'],
    objectives: [{ kind: 'visit', target: 'autel-de-brume', count: 1, label: 'Déposer le galet sur l’autel' }, { kind: 'visit', target: 'obelisque-des-vents', count: 1, label: 'Observer l’obélisque' }],
    rewards: { xp: 810, gold: 35 },
  },
  {
    id: 'q-crete', title: 'Ce qu’on voit du col', summary: 'Depuis que le col est libre, Cael voit deux choses qu’elle ne s’explique pas : des os trop grands, à l’est, et une terre au sud, par temps clair. Va voir de près.',
    giver: 'npc-guetteur', turnIn: 'npc-guetteur', minLevel: 10, requires: ['q-patriarche'],
    objectives: [{ kind: 'visit', target: 'ossements-du-dragon', count: 1, label: 'Approcher les Ossements' }, { kind: 'visit', target: 'vigie-du-sud', count: 1, label: 'Monter à la Vigie du Sud' }],
    rewards: { xp: 1000, gold: 40 },
  },
  ...ALL_DAILY_QUESTS,
  {
    id: 'q-crocs-forge',
    title: 'Des crocs pour la forge',
    summary: 'Bruni veut des crocs de loup pour denteler ses lames. Rapporte-lui-en de quoi travailler.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    minLevel: 5,
    requires: ['q-lame', 'q-sentiers'],
    objectives: [
      { kind: 'collect', target: 'croc-de-loup', count: 6, label: 'Récupérer des crocs de loup' },
    ],
    rewards: { xp: 450, gold: 30 },
  },
  {
    id: 'q-essences-forge',
    title: 'Des essences pour la forge',
    summary: 'Bruni veut tremper ses lames dans l’essence des loups de brume. Rapporte-lui-en six.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    zone: 'landes',
    minLevel: 7,
    requires: ['q-crocs-forge', 'q-essence'],
    objectives: [
      { kind: 'collect', target: 'essence-de-brume', count: 6, label: 'Récupérer des essences de brume' },
    ],
    rewards: { xp: 880, gold: 40 },
  },
  {
    id: 'q-griffes-forge',
    title: 'Griffes pour l\'établi',
    summary: 'Bruni renforce son établi et ses outils avec des griffes d\'ours des falaises. Rapporte-lui-en six.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    minLevel: 9,
    zone: 'falaises',
    requires: ['q-crocs-forge'],
    objectives: [
      { kind: 'collect', target: 'griffe-d-ours', count: 6, label: 'Récupérer des griffes d\'ours' },
    ],
    rewards: { xp: 1150, gold: 45, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-plaques-forge',
    title: 'Des plaques pour la forge',
    summary: 'Bruni veut des plaques de carapace pour éprouver ses cuirasses d\'écailles. Rapporte-lui-en huit.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    zone: 'marais',
    minLevel: 11,
    requires: ['q-griffes-forge'],
    objectives: [
      { kind: 'collect', target: 'plaque-de-carapace', count: 8, label: 'Récupérer des plaques de carapace' },
    ],
    rewards: { xp: 2180, gold: 70, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-fourrures-forge',
    title: 'Des fourrures pour la forge',
    summary: 'Bruni veut doubler ses manteaux de fourrure de givre pour l’hiver des Crêtes. Rapporte-lui-en huit.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    zone: 'cretes',
    minLevel: 13,
    requires: ['q-plaques-forge', 'q-fourrures'],
    objectives: [
      { kind: 'collect', target: 'fourrure-de-givre', count: 8, label: 'Récupérer des fourrures de givre' },
    ],
    rewards: { xp: 3040, gold: 100, items: [{ id: 'potion-majeure', count: 1 }] },
  },
  {
    id: 'q-bois-forge',
    title: 'Des bois pour la forge',
    summary: 'Bruni veut tailler des manches d’outils et des hampes dans le bois des cerfs de givre. Rapporte-lui-en six.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    zone: 'cretes',
    minLevel: 14,
    requires: ['q-fourrures-forge', 'q-bois-cerf'],
    objectives: [
      { kind: 'collect', target: 'bois-de-cerf', count: 6, label: 'Récupérer des bois de cerf givré' },
    ],
    rewards: { xp: 3530, gold: 100, items: [{ id: 'potion-majeure', count: 1 }] },
  },
];

export function questById(id: string): QuestDef | undefined { return QUESTS.find((q) => q.id === id); }

export function isQuestCompleted(q: QuestState | undefined): boolean { return q?.completedAt !== undefined; }

export function activeQuest(quests: readonly QuestState[], id: string): QuestState | undefined {
  return quests.find((q) => q.id === id);
}

export function hasCompleted(quests: readonly QuestState[], id: string): boolean {
  return isQuestCompleted(activeQuest(quests, id));
}

export function countItem(items: Readonly<Record<string, number>>, id: string): number {
  return Math.max(0, Math.floor(items[id] ?? 0));
}

export function addItem(items: Readonly<Record<string, number>>, id: string, count = 1): Record<string, number> {
  return { ...items, [id]: countItem(items, id) + Math.max(0, Math.floor(count)) };
}

export function removeItem(items: Readonly<Record<string, number>>, id: string, count = 1): Record<string, number> {
  const left = countItem(items, id) - Math.max(0, Math.floor(count));
  const next = { ...items };
  if (left > 0) next[id] = left; else delete next[id];
  return next;
}

/** Progression affichée par objectif : kill et visit = état de quête, collect/deliver = inventaire. */
export function objectiveProgress(
  def: QuestDef,
  state: QuestState,
  items: Readonly<Record<string, number>>,
): number[] {
  return def.objectives.map((o, i) => {
    if (o.kind === 'kill' || o.kind === 'visit') return Math.min(o.count, Math.max(0, state.progress[i] ?? 0));
    return Math.min(o.count, countItem(items, o.target));
  });
}

export function questReady(def: QuestDef, state: QuestState | undefined, items: Readonly<Record<string, number>>): boolean {
  if (!state || isQuestCompleted(state)) return false;
  const progress = objectiveProgress(def, state, items);
  return def.objectives.every((o, i) => progress[i] >= o.count);
}

/**
 * Les contrats proposés ce jour-là : au plus UN par genre d'objectif, donc trois par jour. Rotation
 * quotidienne parmi les zones de la tranche de niveau du joueur ET déjà déverrouillées (jamais de
 * contrat infaisable). Un genre déjà pris aujourd'hui (en cours ou terminé) n'est plus proposé,
 * même si le joueur change de tranche de niveau dans la journée. Déterministe : aucun état serveur.
 */
export function dailyOffers(level: number, day: number, unlocked: readonly string[], quests: readonly QuestState[], reputation = 0): QuestDef[] {
  const taken = new Set<string>();
  const takenToday = new Set<string>();
  for (const q of quests) {
    const def = questById(q.id);
    if (def?.daily && dayIndex(q.acceptedAt) === day) {
      if (!EDDA_BONUS_DAILIES.includes(def)) taken.add(def.objectives[0].kind);
      takenToday.add(def.id);
    }
  }
  const offers = (['kill', 'collect', 'deliver'] as const).flatMap((kind, k) => {
    if (taken.has(kind)) return [];
    const pool = DAILY_QUESTS.filter((q) => q.objectives[0].kind === kind && q.minLevel! <= level && level <= q.maxLevel! && unlocked.includes(q.zone!));
    return pool.length > 0 ? [pool[Math.abs(day + k) % pool.length]] : [];
  });
  const tier = reputationLevel(reputation);
  return offers.concat(EDDA_BONUS_DAILIES.filter((q, i) => tier >= [3, 5][i] && level >= q.minLevel! && !takenToday.has(q.id)));
}

/**
 * Changement de jour : retire les contrats d'un autre jour, terminés ou non, et le pli non remis.
 * Les quêtes ordinaires ne sont pas touchées.
 */
export function purgeDailies(
  quests: readonly QuestState[],
  items: Readonly<Record<string, number>>,
  day: number,
): { quests: QuestState[]; items: Record<string, number> } {
  let nextItems = { ...items };
  const kept = quests.filter((q) => {
    const def = questById(q.id);
    if (!def?.daily || dayIndex(q.acceptedAt) === day) return true;
    if (!isQuestCompleted(q)) for (const it of def.startItems ?? []) nextItems = removeItem(nextItems, it.id, it.count);
    return false;
  });
  return { quests: kept, items: nextItems };
}

/**
 * Peut-on accepter cette quête ? Raison lisible sinon (affichée dans l'UI). Un contrat du jour
 * doit en plus figurer dans `offers` (le résultat de `dailyOffers` pour ce joueur, aujourd'hui).
 */
export function canAcceptQuest(
  def: QuestDef,
  quests: readonly QuestState[],
  level: number,
  offers: readonly QuestDef[] = [],
): { ok: boolean; reason?: string } {
  const existing = activeQuest(quests, def.id);
  if (existing) {
    return { ok: false, reason: isQuestCompleted(existing) ? 'Quête déjà terminée.' : 'Quête déjà en cours.' };
  }
  if (def.daily && !offers.includes(def)) return { ok: false, reason: 'Ce contrat n’est pas proposé aujourd’hui.' };
  if ((def.minLevel ?? 1) > level) return { ok: false, reason: `Niveau ${def.minLevel} requis.` };
  for (const req of def.requires ?? []) {
    if (!hasCompleted(quests, req)) {
      const r = questById(req);
      return { ok: false, reason: `Termine d'abord « ${r?.title ?? req} ».` };
    }
  }
  const active = quests.filter((q) => !isQuestCompleted(q)).length;
  if (active >= MAX_ACTIVE_QUESTS) return { ok: false, reason: `Journal plein (${MAX_ACTIVE_QUESTS} quêtes actives).` };
  return { ok: true };
}

/** Accepte une quête : ajoute l'état + les objets de départ. */
export function acceptQuest(
  quests: readonly QuestState[],
  def: QuestDef,
  items: Readonly<Record<string, number>>,
  now: number,
): { quests: QuestState[]; items: Record<string, number> } {
  let nextItems = { ...items };
  for (const it of def.startItems ?? []) nextItems = addItem(nextItems, it.id, it.count);
  const state: QuestState = { id: def.id, progress: def.objectives.map(() => 0), acceptedAt: now };
  return { quests: [...quests.filter((q) => q.id !== def.id || isQuestCompleted(q)), state], items: nextItems };
}

/** Avance d'un cran les objectifs `kind` visant `target` dans les quêtes actives. `touched` = quêtes modifiées. */
function advance(quests: readonly QuestState[], kind: ObjectiveKind, target: string): { quests: QuestState[]; touched: string[] } {
  const touched: string[] = [];
  const next = quests.map((state) => {
    if (isQuestCompleted(state)) return state;
    const def = questById(state.id);
    if (!def) return state;
    let changed = false;
    const progress = state.progress.map((v, i) => {
      const o = def.objectives[i];
      if (!o || o.kind !== kind || o.target !== target) return v;
      if (v >= o.count) return v;
      changed = true;
      return v + 1;
    });
    if (!changed) return state;
    touched.push(state.id);
    return { ...state, progress };
  });
  return { quests: next, touched };
}

/** Monstre vaincu : objectifs « kill » des quêtes actives et réputation d'Edda. */
export function recordKill(quests: readonly QuestState[], mobType: string, reputation = 0): { quests: QuestState[]; touched: string[]; reputation: number } {
  return { ...advance(quests, 'kill', mobType), reputation: repPoints(reputation) + REPUTATION_EDDA.kill };
}

/** Lieu-dit atteint : objectifs « visit » des quêtes actives. */
export function recordVisit(quests: readonly QuestState[], poi: string): { quests: QuestState[]; touched: string[] } { return advance(quests, 'visit', poi); }

/** Valide une quête : consomme les objets des objectifs collect/deliver, la marque terminée et crédite la réputation. */
export function turnInQuest(
  quests: readonly QuestState[],
  def: QuestDef,
  items: Readonly<Record<string, number>>,
  now: number,
  reputation = 0,
): { quests: QuestState[]; items: Record<string, number>; reputation: number } {
  let nextItems = { ...items };
  for (const o of def.objectives) {
    if (o.kind === 'collect' || o.kind === 'deliver') nextItems = removeItem(nextItems, o.target, o.count);
  }
  const questsNext = quests.map((q) => (q.id === def.id ? { ...q, completedAt: now } : q));
  const gain = def.daily ? REPUTATION_EDDA.daily : REPUTATION_EDDA.quest;
  return { quests: questsNext, items: nextItems, reputation: repPoints(reputation) + gain };
}

/** Applique les récompenses d'une quête (XP, or, objets) et résout les montées de niveau. */
export function applyQuestRewards(
  def: QuestDef,
  level: number,
  xp: number,
  gold: number,
  items: Readonly<Record<string, number>>,
  reputation = 0,
): { level: number; xp: number; gold: number; items: Record<string, number>; leveledUp: boolean } {
  const next = awardXp(level, xp, def.rewards.xp);
  let nextItems = { ...items };
  for (const it of def.rewards.items ?? []) nextItems = addItem(nextItems, it.id, it.count);
  const baseGold = Math.max(0, Math.round(def.rewards.gold));
  const bonus = reputationQuestGoldBonus(reputation) > 0 && baseGold > 0
    ? Math.max(1, Math.round(baseGold * REPUTATION_EDDA.questGoldBonus))
    : 0;
  return {
    level: next.level,
    xp: next.xp,
    gold: gold + baseGold + bonus,
    items: nextItems,
    leveledUp: next.level > level,
  };
}

/** Quêtes proposées par un PNJ (acceptables maintenant). */
export function questOffers(npcId: string, quests: readonly QuestState[], level: number): QuestDef[] {
  return QUESTS.filter((q) => q.giver === npcId && canAcceptQuest(q, quests, level).ok);
}

/** Quêtes à rendre à un PNJ (objectifs remplis, pas encore terminées). */
export function questTurnIns(
  npcId: string,
  quests: readonly QuestState[],
  items: Readonly<Record<string, number>>,
): QuestDef[] {
  return QUESTS.filter((q) => q.turnIn === npcId && questReady(q, activeQuest(quests, q.id), items));
}

/** Une quête en cours mais pas encore prête (affichage du dialogue). */
export function questsInProgressAt(npcId: string, quests: readonly QuestState[]): QuestDef[] {
  return QUESTS.filter((q) => (q.giver === npcId || q.turnIn === npcId)
    && (() => { const s = activeQuest(quests, q.id); return s !== undefined && !isQuestCompleted(s); })());
}

// --- Boutique & consommables ----------------------------------------------
export interface ShopEntry { item: string; price: number; }

/** Boutiques par PNJ (or gagné en quêtes / mobs). */
export const SHOPS: Record<string, ShopEntry[]> = {
  'npc-marchande': [
    { item: 'potion-soin', price: 12 },
    { item: 'potion-majeure', price: 40 },
    { item: RECALL_ITEM, price: 30 },
  ],
  'npc-passeuse': [
    { item: 'potion-soin', price: 12 },
    { item: 'potion-majeure', price: 40 },
    { item: RECALL_ITEM, price: 30 },
  ],
  'npc-veilleur': [
    { item: 'potion-soin', price: 12 },
    { item: 'potion-majeure', price: 40 },
    { item: RECALL_ITEM, price: 30 },
  ],
  'npc-aubergiste': [
    { item: 'potion-soin', price: 12 },
    { item: 'potion-majeure', price: 40 },
    { item: RECALL_ITEM, price: 30 },
  ],
};

export function shopFor(npcId: string): ShopEntry[] { return Object.hasOwn(SHOPS, npcId) ? SHOPS[npcId] : []; }

/** Prix d'achat effectif : les potions sont 10 % moins chères au palier 2 de réputation d'Edda. */
export function buyPrice(entry: ShopEntry, reputation = 0): number {
  const discount = reputationPotionDiscount(reputation) > 0 && Object.hasOwn(POTIONS, entry.item)
    ? REPUTATION_EDDA.potionDiscount
    : 0;
  return Math.max(1, Math.round(entry.price * (1 - discount)));
}

export function buyItem(
  npcId: string,
  itemId: string,
  gold: number,
  items: Readonly<Record<string, number>>,
  reputation = 0,
): { ok: boolean; gold: number; items: Record<string, number>; reason?: string } {
  const entry = shopFor(npcId).find((e) => e.item === itemId);
  if (!entry) return { ok: false, gold, items: { ...items }, reason: 'Article indisponible.' };
  const price = buyPrice(entry, reputation);
  if (gold < price) return { ok: false, gold, items: { ...items }, reason: `Il te faut ${price} or.` };
  return { ok: true, gold: gold - price, items: addItem(items, itemId, 1) };
}

/**
 * Prix de rachat par TOUT marchand (absent = invendable : objets de quête). Toujours sous le prix
 * d'achat : acheter puis revendre perd de l'or.
 */

export const SELL: Record<string, number> = {
  'defense-sanglier': 1, 'croc-de-loup': 1, 'essence-de-brume': 2, 'plume-de-harfang': 2, 'griffe-d-ours': 2,
  'ecaille-de-vipere': 3, 'plaque-de-carapace': 3, 'fourrure-de-givre': 4, 'bois-de-cerf': 4, 'os-grave': 5, 'voile-spectral': 5,
  'potion-soin': 4, 'potion-majeure': 13, 'pierre-rappel': 10,
};

/** Revend `count` exemplaires (borné à ce que le joueur possède) à un PNJ qui tient boutique. */
export function sellItem(
  npcId: string,
  itemId: unknown,
  count: unknown,
  gold: number,
  items: Readonly<Record<string, number>>,
): { ok: boolean; gold: number; items: Record<string, number>; sold: number; reason?: string } {
  const no = (reason: string) => ({ ok: false, gold, items: { ...items }, sold: 0, reason });
  if (shopFor(npcId).length === 0) return no('Ce personnage n’achète rien.');
  if (typeof itemId !== 'string' || !Object.hasOwn(SELL, itemId)) return no('Cet objet ne se vend pas.');
  const wanted = count === undefined ? 1 : typeof count === 'number' && Number.isFinite(count) ? Math.floor(count) : 0;
  if (wanted < 1) return no('Quantité invalide.');
  const sold = Math.min(wanted, countItem(items, itemId));
  if (sold < 1) return no('Tu n’en as pas.');
  return { ok: true, gold: gold + sold * SELL[itemId], items: removeItem(items, itemId, sold), sold };
}

// --- Jardin de Clairière -----------------------------------------------------
export const GARDEN_NPC = 'npc-jardiniere';
export interface GardenSeedDef { id: string; zone: string; name: string; seed: string; flower: string; icon: string; price: number; basket: Array<{ id: string; count: number }>; }
export const GARDEN_SEEDS: GardenSeedDef[] = [
  { id: 'prairie', zone: 'lisiere', name: 'de prairie', seed: 'graine-prairie', flower: 'fleur-prairie', icon: '🌼', price: 25, basket: [] },
  { id: 'bois', zone: 'bois-sombres', name: 'des bois', seed: 'graine-bois', flower: 'fleur-bois', icon: '🍄', price: 35, basket: [{ id: 'croc-de-loup', count: 5 }] },
  { id: 'landes', zone: 'landes', name: 'des landes', seed: 'graine-landes', flower: 'fleur-landes', icon: '🪻', price: 45, basket: [{ id: 'essence-de-brume', count: 5 }] },
  { id: 'falaises', zone: 'falaises', name: 'des falaises', seed: 'graine-falaises', flower: 'fleur-falaises', icon: '🌷', price: 60, basket: [{ id: 'plume-de-harfang', count: 5 }, { id: 'griffe-d-ours', count: 5 }] },
  { id: 'marais', zone: 'marais', name: 'du marais', seed: 'graine-marais', flower: 'fleur-marais', icon: '🪷', price: 80, basket: [{ id: 'ecaille-de-vipere', count: 5 }, { id: 'plaque-de-carapace', count: 5 }] },
  { id: 'cretes', zone: 'cretes', name: 'des crêtes', seed: 'graine-cretes', flower: 'fleur-cretes', icon: '❄️', price: 100, basket: [{ id: 'fourrure-de-givre', count: 5 }, { id: 'bois-de-cerf', count: 5 }] },
  { id: 'ruines', zone: 'ruines', name: 'de cendres', seed: 'graine-cendres', flower: 'fleur-cendres', icon: '🥀', price: 120, basket: [{ id: 'os-grave', count: 5 }, { id: 'voile-spectral', count: 5 }] },
];
for (const s of GARDEN_SEEDS) { ITEMS[s.seed] = { id: s.seed, name: `Graine ${s.name}`, icon: '🌱', description: 'À planter chez Sylvie la jardinière ; la fleur se cueille le lendemain.' }; ITEMS[s.flower] = { id: s.flower, name: `Fleur ${s.name}`, icon: s.icon, description: 'Une page de ton herbier. Elle ne soigne rien et ne se vend pas.' }; }
export const emptyGarden = (): GardenState => ({ plot: null, unlocked: ['prairie'], herbarium: [], lastHarvestDay: null });
/** Un jardin intact n'occupe ni le profil ni la progression (anciens joueurs, clients légers). */
export const hasGarden = (g: GardenState): boolean => g.plot !== null || g.unlocked.length > 1 || g.herbarium.length > 0 || g.lastHarvestDay !== null;
export const gardenSeedById = (id: unknown): GardenSeedDef | undefined => typeof id === 'string' ? GARDEN_SEEDS.find((s) => s.id === id || s.seed === id || s.flower === id) : undefined;
export function sanitizeGarden(raw: unknown): GardenState {
  const g = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const ids = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.map((x) => gardenSeedById(x)?.id).filter((x): x is string => x !== undefined))] : [];
  const unlocked = ids(g.unlocked); if (!unlocked.includes('prairie')) unlocked.unshift('prairie');
  const plot = g.plot && typeof g.plot === 'object' ? g.plot as Record<string, unknown> : null, planted = gardenSeedById(plot?.seed);
  const day = typeof plot?.day === 'number' && Number.isFinite(plot.day) ? Math.max(0, Math.floor(plot.day)) : 0;
  const lastHarvestDay = typeof g.lastHarvestDay === 'number' && Number.isFinite(g.lastHarvestDay) ? Math.max(0, Math.floor(g.lastHarvestDay)) : null;
  return { plot: planted ? { seed: planted.id, day } : null, unlocked, herbarium: ids(g.herbarium), lastHarvestDay };
}
export function buyGardenSeed(garden: GardenState, id: unknown, gold: number): { ok: boolean; gold: number; reason?: string } {
  const seed = gardenSeedById(id);
  if (!seed || !garden.unlocked.includes(seed.id)) return { ok: false, gold, reason: 'Variété verrouillée.' };
  if (gold < seed.price) return { ok: false, gold, reason: `Il te faut ${seed.price} or.` };
  return { ok: true, gold: gold - seed.price };
}
export function plantSeed(garden: GardenState, items: Readonly<Record<string, number>>, id: unknown, now: number): { ok: boolean; garden: GardenState; items: Record<string, number>; reason?: string } {
  const seed = gardenSeedById(id), fail = (reason: string) => ({ ok: false, garden, items: { ...items }, reason });
  if (garden.plot) return fail('Ta parcelle est déjà plantée.');
  if (!seed || !garden.unlocked.includes(seed.id)) return fail('Variété verrouillée.');
  if ((items[seed.seed] ?? 0) < 1) return fail('Tu n’as pas cette graine.');
  return { ok: true, garden: { ...garden, plot: { seed: seed.id, day: dayIndex(now) } }, items: removeItem(items, seed.seed, 1) };
}
export function harvestGarden(garden: GardenState, items: Readonly<Record<string, number>>, now: number): { ok: boolean; garden: GardenState; items: Record<string, number>; flower?: string; reason?: string } {
  const day = dayIndex(now), fail = (reason: string) => ({ ok: false, garden, items: { ...items }, reason });
  if (!garden.plot) return fail('Ta parcelle est vide.');
  const seed = gardenSeedById(garden.plot.seed);
  if (!seed) return fail('Rien à récolter.');
  if (garden.plot.day >= day) return fail('La fleur pousse encore : reviens demain.');
  const herbarium = garden.herbarium.includes(seed.id) ? garden.herbarium : [...garden.herbarium, seed.id];
  return { ok: true, garden: { ...garden, plot: null, herbarium, lastHarvestDay: day }, items: addItem(items, seed.flower, 1), flower: seed.flower };
}
export function unlockSeed(garden: GardenState, items: Readonly<Record<string, number>>, id: unknown): { ok: boolean; garden: GardenState; items: Record<string, number>; reason?: string } {
  const seed = gardenSeedById(id), fail = (reason: string) => ({ ok: false, garden, items: { ...items }, reason });
  if (!seed) return fail('Variété inconnue.');
  if (garden.unlocked.includes(seed.id)) return fail('Variété déjà débloquée.');
  const missing = seed.basket.filter((b) => (items[b.id] ?? 0) < b.count);
  if (missing.length > 0) return fail(`Il te manque ${missing.map((b) => `${b.count - (items[b.id] ?? 0)} × ${ITEMS[b.id]?.name ?? b.id}`).join(', ')}.`);
  let next = { ...items };
  for (const b of seed.basket) next = removeItem(next, b.id, b.count);
  return { ok: true, garden: { ...garden, unlocked: [...garden.unlocked, seed.id] }, items: next };
}

// --- Équipement -------------------------------------------------------------
// Deux emplacements, des paliers améliorés DANS L'ORDRE chez la forgeronne, payés en or et en
// butin de la zone du palier. Pas d'objet équipable : deux entiers dans le profil.
export type GearSlot = 'weapon' | 'armor';
export interface Gear { weapon: number; armor: number; }
export interface GearTier {
  tier: number;
  name: string;
  minLevel: number;
  gold: number;
  mats: Array<{ id: string; count: number }>;
  /** Arme : part de dégâts ajoutée (0.1 = +10 %). Armure : PV max ajoutés. */
  bonus: number;
}

export const GEAR_NPC = 'npc-forgeron';

export const GEAR: Record<GearSlot, GearTier[]> = {
  weapon: [
    { tier: 1, name: 'Épieu à défenses', minLevel: 2, gold: 40, mats: [{ id: 'defense-sanglier', count: 6 }] },
    { tier: 2, name: 'Lame à crocs', minLevel: 5, gold: 220, mats: [{ id: 'croc-de-loup', count: 20 }] },
    { tier: 3, name: 'Lame de brume', minLevel: 8, gold: 600, mats: [{ id: 'essence-de-brume', count: 15 }, { id: 'griffe-d-ours', count: 8 }] },
    { tier: 4, name: 'Dard des tourbières', minLevel: 11, gold: 1500, mats: [{ id: 'ecaille-de-vipere', count: 30 }, { id: 'plaque-de-carapace', count: 12 }] },
    { tier: 5, name: 'Ramure de givre', minLevel: 14, gold: 2600, mats: [{ id: 'bois-de-cerf', count: 30 }, { id: 'fourrure-de-givre', count: 15 }] },
    { tier: 6, name: 'Serment de Valombre', minLevel: 16, gold: 3600, mats: [{ id: 'os-grave', count: 30 }, { id: 'voile-spectral', count: 15 }] },
  ].map((g) => ({ ...g, bonus: WEAPON_BONUS[g.tier] })),
  armor: [
    { tier: 1, name: 'Gilet de cuir de sanglier', minLevel: 2, gold: 40, mats: [{ id: 'defense-sanglier', count: 6 }] },
    { tier: 2, name: 'Brigandine de loup', minLevel: 5, gold: 220, mats: [{ id: 'croc-de-loup', count: 20 }] },
    { tier: 3, name: 'Manteau de plumes', minLevel: 8, gold: 600, mats: [{ id: 'plume-de-harfang', count: 15 }, { id: 'griffe-d-ours', count: 8 }] },
    { tier: 4, name: 'Cuirasse d’écailles', minLevel: 11, gold: 1500, mats: [{ id: 'plaque-de-carapace', count: 30 }, { id: 'ecaille-de-vipere', count: 12 }] },
    { tier: 5, name: 'Pelisse de givre', minLevel: 14, gold: 2600, mats: [{ id: 'fourrure-de-givre', count: 30 }, { id: 'bois-de-cerf', count: 15 }] },
    { tier: 6, name: 'Linceul de Valombre', minLevel: 16, gold: 3600, mats: [{ id: 'voile-spectral', count: 30 }, { id: 'os-grave', count: 15 }] },
  ].map((g) => ({ ...g, bonus: ARMOR_HP[g.tier] })),
};

/** Prochain palier d'un emplacement (`tier` = palier actuel, 0 = rien), ou null au maximum. */
export function nextGear(slot: GearSlot, tier: number): GearTier | null { return GEAR[slot][tier] ?? null; }

/** Améliore un emplacement d'un palier : niveau, or et matériaux vérifiés, puis consommés. */
export function upgradeGear(
  slot: unknown,
  gear: Readonly<Gear>,
  level: number,
  gold: number,
  items: Readonly<Record<string, number>>,
): { ok: false; reason: string } | { ok: true; gear: Gear; gold: number; items: Record<string, number>; tier: GearTier } {
  if (slot !== 'weapon' && slot !== 'armor') return { ok: false, reason: 'Équipement inconnu.' };
  const next = nextGear(slot, gear[slot]);
  if (!next) return { ok: false, reason: 'Équipement au maximum.' };
  if (level < next.minLevel) return { ok: false, reason: `Niveau ${next.minLevel} requis.` };
  if (gold < next.gold) return { ok: false, reason: `Il te faut ${next.gold} or.` };
  for (const m of next.mats) {
    if (countItem(items, m.id) < m.count) return { ok: false, reason: `Il te faut ${m.count} × ${ITEMS[m.id]?.name ?? m.id}.` };
  }
  let left: Record<string, number> = { ...items };
  for (const m of next.mats) left = removeItem(left, m.id, m.count);
  return { ok: true, gear: { ...gear, [slot]: next.tier }, gold: gold - next.gold, items: left, tier: next };
}

/**
 * Boit une potion (serveur autoritaire) : rend POTIONS[item] PV sans dépasser le max.
 * `waitMs` = reste du délai commun aux potions (≤ 0 : prête). `item` vient du client.
 */
export function usePotion(
  hp: number,
  maxHp: number,
  items: Readonly<Record<string, number>>,
  item: unknown = 'potion-soin',
  waitMs = 0,
): { ok: boolean; hp: number; items: Record<string, number>; healed: number; reason?: string } {
  const no = (reason: string) => ({ ok: false, hp, items: { ...items }, healed: 0, reason });
  if (typeof item !== 'string' || !Object.hasOwn(POTIONS, item)) return no('Objet inutilisable.');
  if (countItem(items, item) <= 0) return no(`Aucune ${ITEMS[item].name.toLowerCase()}.`);
  if (hp >= maxHp) return no('PV déjà au maximum.');
  if (waitMs > 0) return no(`Potion prête dans ${Math.ceil(waitMs / 1000)} s.`);
  const healed = Math.min(POTIONS[item], maxHp - hp);
  return { ok: true, hp: hp + healed, items: removeItem(items, item, 1), healed };
}

/**
 * Refus d'utilisation de la pierre de rappel (serveur autoritaire) : `null` = canalisation possible.
 * `lastCombatAt` = dernier dégât subi ou dernière poursuite (0 = jamais).
 */
export function recallRefusal(input: {
  hasItem: boolean; dead: boolean; x: number; z: number; now: number; lastCombatAt: number;
}): string | null {
  if (!input.hasItem) return 'Aucune pierre de rappel.';
  if (input.dead) return 'Impossible en étant mort.';
  if (Math.hypot(input.x - VILLAGE_CENTER.x, input.z - VILLAGE_CENTER.z) <= VILLAGE_SAFE_RADIUS) return 'Tu es déjà au village.';
  const since = input.now - input.lastCombatAt;
  if (input.lastCombatAt > 0 && since < RECALL_COMBAT_MS) return `Combat récent : retour impossible (${Math.ceil((RECALL_COMBAT_MS - since) / 1000)} s).`;
  return null;
}

/** Centre d'une zone (moyenne de ses sommets) : point d'arrivée du téléport waypoint. */
export function zoneCenter(z: ZoneDef): { x: number; z: number } {
  const n = Math.max(1, z.poly.length);
  return {
    x: z.poly.reduce((a, p) => a + p[0], 0) / n,
    z: z.poly.reduce((a, p) => a + p[1], 0) / n,
  };
}

/**
 * Refus de téléport waypoint (serveur autoritaire) : `null` = téléport possible.
 * Le waypoint d'une zone s'ouvre quand CETTE zone est explorée à UNLOCK_RATIO (50 %) — état dérivé
 * de la grille d'exploration, aucune persistance dédiée. `readyAt` = fin du cooldown partagé
 * avec la pierre de rappel (téléportation précédente + WAYPOINT_COOLDOWN_MS).
 */
export function waypointRefusal(input: {
  zone: ZoneDef | null; dead: boolean; progress: number; now: number; readyAt: number;
}): string | null {
  if (!input.zone) return 'Zone inconnue.';
  if (input.dead) return 'Impossible en étant mort.';
  if (input.progress < UNLOCK_RATIO) return `Waypoint verrouillé : explore ${input.zone.name} à ${Math.round(UNLOCK_RATIO * 100)} %.`;
  if (input.now < input.readyAt) return `Téléportation recharge dans ${Math.ceil((input.readyAt - input.now) / 1000)} s.`;
  return null;
}

// --- Journal de collection & bestiaire ---
export interface BestiaryEntry { seen: boolean; kills: number; loots: string[]; }
export interface CollectionLog { bestiary: Record<string, BestiaryEntry>; collection: Record<string, true>; exploration: Record<string, number>; npcs: Record<string, true>; rewards: string[]; medallion?: true; }
export type CollectionEvent = { k: 'seen'; mob: string } | { k: 'kill'; mob: string; loots: readonly string[] } | { k: 'item'; id: string } | { k: 'explore'; zone: string; pct: number } | { k: 'npc'; id: string };
export interface CollectionReward { zone: string; tier: number; gold: number; item?: string; title?: string; }
export interface CollectionChange { log: CollectionLog; fresh: boolean; rewards: CollectionReward[]; medallion: boolean; }
export const COLLECTION_TIERS = [25, 50, 75, 100] as const;
export const ZONE_ITEMS: Record<string, string[]> = { lisiere: ['defense-sanglier', 'potion-soin', 'arme-1', 'armure-1', 'lettre-du-maire', 'lame-du-village'], 'bois-sombres': ['croc-de-loup', 'arme-2', 'armure-2', 'pli-scelle'], landes: ['essence-de-brume', 'arme-3', 'armure-3'], falaises: ['plume-de-harfang', 'griffe-d-ours', 'potion-majeure', 'arme-4', 'armure-4'], marais: ['ecaille-de-vipere', 'plaque-de-carapace', 'arme-5', 'armure-5'], cretes: ['fourrure-de-givre', 'bois-de-cerf', 'rapport-du-veilleur'], ruines: ['os-grave', 'voile-spectral', 'arme-6', 'armure-6'] };
export const ZONE_TITLES: Record<string, string> = { lisiere: 'Naturaliste de la Lisière', 'bois-sombres': 'Sentinelle des Ombres', landes: 'Veilleur des Landes', falaises: 'Guetteur des Falaises', marais: 'Passeur du Marais', cretes: 'Veilleur des Crêtes', ruines: 'Mémoire de Valombre' };
const KNOWN_MOBS = new Set(ZONES.flatMap((z) => z.spawns.map((s) => s.type)));
const isCollectible = (id: string): boolean => Object.hasOwn(ITEMS, id) || /^(arme|armure)-[1-6]$/.test(id);
export function emptyCollectionLog(): CollectionLog { return { bestiary: Object.create(null), collection: Object.create(null), exploration: Object.create(null), npcs: Object.create(null), rewards: [] }; }
export function zoneCollection(zoneId: string): { mobs: string[]; items: string[]; total: number } { const mobs = zoneById(zoneId)?.spawns.map((s) => s.type) ?? [], items = ZONE_ITEMS[zoneId] ?? []; return { mobs, items, total: mobs.length + items.length + 1 }; }
export function collectionEntries(): number { return ZONES.reduce((n, z) => n + zoneCollection(z.id).total, 0); }
export function collectionPercent(log: CollectionLog, zoneId: string): number { const { mobs, items, total } = zoneCollection(zoneId), found = mobs.filter((m) => (log.bestiary[m]?.kills ?? 0) > 0).length + items.filter((i) => log.collection[i]).length + ((log.exploration[zoneId] ?? 0) >= 50 ? 1 : 0); return Math.round((found / total) * 100);
}
export function retroCollectionLog(items: Readonly<Record<string, number>>, quests: readonly QuestState[], exploration: Record<string, number>, gear?: Gear): CollectionLog {
  const log = emptyCollectionLog();
  for (const id of Object.keys(items)) if (Object.hasOwn(ITEMS, id)) log.collection[id] = true;
  for (const slot of ['weapon', 'armor'] as const) for (let t = gear?.[slot] ?? 0; t >= 1; t--) log.collection[`${slot === 'weapon' ? 'arme' : 'armure'}-${t}`] = true;
  for (const q of quests) { const def = questById(q.id); if (!def) continue; def.objectives.forEach((o, i) => { const n = Math.max(0, Math.floor(q.progress[i] ?? 0)); if (o.kind !== 'kill' || n <= 0) return; const e = (log.bestiary[o.target] ??= { seen: true, kills: 0, loots: [] }); e.seen = true; e.kills += n; }); }
  for (const [z, pct] of Object.entries(exploration)) if (zoneById(z)) log.exploration[z] = Math.max(0, Math.min(100, Math.round(pct)));
  for (const z of ZONES) for (const tier of COLLECTION_TIERS) if (collectionPercent(log, z.id) >= tier) log.rewards.push(`${z.id}:${tier}`);
  if (ZONES.every((z) => collectionPercent(log, z.id) >= 100)) log.medallion = true;
  return log;
}
export function sanitizeCollectionLog(raw: unknown): CollectionLog | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>, log = emptyCollectionLog(), num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  if (r.bestiary && typeof r.bestiary === 'object') for (const [id, e] of Object.entries(r.bestiary as Record<string, unknown>)) if (e && typeof e === 'object' && KNOWN_MOBS.has(id) && id !== '__proto__' && id !== 'constructor' && id !== 'prototype') {
    const v = e as Record<string, unknown>;
    log.bestiary[id] = { seen: v.seen === true, kills: Math.max(0, Math.floor(num(v.kills))), loots: Array.isArray(v.loots) ? [...new Set(v.loots.filter((x): x is string => typeof x === 'string' && isCollectible(x)))] : [] };
  }
  if (r.collection && typeof r.collection === 'object') for (const [id, on] of Object.entries(r.collection as Record<string, unknown>)) if (on === true && isCollectible(id) && id !== '__proto__' && id !== 'constructor' && id !== 'prototype') log.collection[id] = true;
  if (r.exploration && typeof r.exploration === 'object') for (const [id, pct] of Object.entries(r.exploration as Record<string, unknown>)) if (zoneById(id) && id !== '__proto__' && id !== 'constructor' && id !== 'prototype') log.exploration[id] = Math.max(0, Math.min(100, Math.round(num(pct))));
  if (r.npcs && typeof r.npcs === 'object') for (const [id, on] of Object.entries(r.npcs as Record<string, unknown>)) if (on === true && NPCS.some((n) => n.id === id) && id !== '__proto__' && id !== 'constructor' && id !== 'prototype') log.npcs[id] = true;
  if (Array.isArray(r.rewards)) log.rewards = [...new Set(r.rewards.filter((x): x is string => typeof x === 'string' && /^[a-z-]+:(25|50|75|100)$/.test(x)))];
  if (r.medallion === true) log.medallion = true; return log;
}
export function updateCollectionLog(log: CollectionLog, ev: CollectionEvent, claim = true): CollectionChange {
  let next = log, fresh = false;
  if (ev.k === 'seen') { if (!next.bestiary[ev.mob]?.seen) { const cur = next.bestiary[ev.mob]; next = { ...next, bestiary: { ...next.bestiary, [ev.mob]: { seen: true, kills: cur?.kills ?? 0, loots: cur?.loots ?? [] } } }; fresh = true; } }
  else if (ev.k === 'kill') {
    const cur = next.bestiary[ev.mob] ?? { seen: false, kills: 0, loots: [] }, loots = [...cur.loots], collection = { ...next.collection };
    for (const id of ev.loots) { if (!loots.includes(id)) loots.push(id); if (isCollectible(id) && !collection[id]) { collection[id] = true; fresh = true; } }
    if (!cur.seen) fresh = true; next = { ...next, bestiary: { ...next.bestiary, [ev.mob]: { seen: true, kills: cur.kills + 1, loots } }, collection };
  } else if (ev.k === 'item') { if (isCollectible(ev.id) && !next.collection[ev.id]) { next = { ...next, collection: { ...next.collection, [ev.id]: true } }; fresh = true; } }
  else if (ev.k === 'explore') { if (zoneById(ev.zone)) { const pct = Math.max(0, Math.min(100, Math.round(ev.pct))), old = next.exploration[ev.zone] ?? -1; if (pct !== old) { next = { ...next, exploration: { ...next.exploration, [ev.zone]: pct } }; if (old < 0 || Math.floor(pct / 5) > Math.floor(old / 5)) fresh = true; } } }
  else if (ev.k === 'npc' && NPCS.some((n) => n.id === ev.id) && !next.npcs[ev.id]) { next = { ...next, npcs: { ...next.npcs, [ev.id]: true } }; fresh = true; }
  const rewards: CollectionReward[] = [];
  if (claim) for (const z of ZONES) for (const tier of COLLECTION_TIERS) {
    const key = `${z.id}:${tier}`;
    if (collectionPercent(next, z.id) < tier || next.rewards.includes(key)) continue;
    const gold = tier * 4 * (ZONES.indexOf(z) + 2), r: CollectionReward = { zone: z.id, tier, gold, item: tier === 25 ? 'potion-soin' : tier === 75 ? 'potion-majeure' : undefined, title: tier === 100 ? ZONE_TITLES[z.id] : undefined };
    next = { ...next, rewards: [...next.rewards, key] }; rewards.push(r);
  }
  let medallion = false;
  if (claim && !next.medallion && ZONES.every((z) => collectionPercent(next, z.id) >= 100)) { next = { ...next, medallion: true }; medallion = true; }
  return { log: next, fresh: fresh || rewards.length > 0 || medallion, rewards, medallion };
}
export function collectionView(log: CollectionLog) {
  const discovered = ZONES.reduce((n, z) => { const c = zoneCollection(z.id); return n + c.mobs.filter((m) => log.bestiary[m]?.seen).length + c.items.filter((i) => log.collection[i]).length; }, 0);
  return { zones: ZONES.length, entries: collectionEntries(), discovered, bestiary: log.bestiary, collection: Object.keys(log.collection), exploration: log.exploration, npcs: Object.keys(log.npcs), rewards: log.rewards, medallion: log.medallion === true,
    titles: log.rewards.flatMap((k) => { const [z, t] = k.split(':'); return Number(t) === 100 && ZONE_TITLES[z] ? [ZONE_TITLES[z]] : []; }), zoneItems: Object.fromEntries(ZONES.map((z) => [z.id, ZONE_ITEMS[z.id] ?? []])) };
}

// --- Foyer personnel (V1 cosmétique) ---------------------------------------
/** Préfixe réservé dans `use{item}` : `foyer:<action>:<id>` (aucun nouveau message de protocole). */
export const HOME_PREFIX = 'foyer:';
export const HOME_BUILD_ACTION = 'build';

export interface HomeMat { id: string; count: number; }
export interface HomeDefBase {
  id: string; name: string; description: string; icon: string;
  /** Niveau minimum du personnage. */
  minLevel: number;
  gold: number;
  mats: HomeMat[];
  /** Pièce déjà construite nécessaire (pour une pièce : la précédente ; pour un meuble : sa pièce). */
  requiresRoom?: string;
  /** Entrées de collection découvertes nécessaires (trophées). */
  collection?: number;
}
export interface HomeRoomDef extends HomeDefBase {}
export interface HomeFurnitureDef extends HomeDefBase { /** Pièce qui accueille le meuble. */ room: string; }
export interface HomeState { rooms: string[]; furniture: string[]; }
export interface HomeBuildContext {
  level: number; gold: number; items: Readonly<Record<string, number>>; home: HomeState; collection?: number;
}
export type HomeBuildRefusal = { ok: false; reason: string };
export type HomeBuildCheck = { ok: true; kind: 'room' | 'furniture'; def: HomeRoomDef | HomeFurnitureDef } | HomeBuildRefusal;
export type HomeBuildResult =
  | { ok: true; kind: 'room' | 'furniture'; def: HomeRoomDef | HomeFurnitureDef; home: HomeState; gold: number; items: Record<string, number> }
  | HomeBuildRefusal;

export const HOME_ROOMS: readonly HomeRoomDef[] = [
  { id: 'halte', name: 'Halte accueillante', icon: '🛏️', description: 'Un toit simple pour se poser entre deux chasses.', minLevel: 2, gold: 60, mats: [{ id: 'defense-sanglier', count: 6 }] },
  { id: 'atelier', name: 'Atelier d’artisan', icon: '🔨', description: 'Un banc solide pour bricoler le butin des zones.', minLevel: 6, gold: 220, mats: [{ id: 'croc-de-loup', count: 8 }, { id: 'essence-de-brume', count: 4 }], requiresRoom: 'halte' },
  { id: 'salle-des-trophees', name: 'Salle des trophées', icon: '🏆', description: 'Les murs sont faits pour exposer tes exploits.', minLevel: 10, gold: 420, mats: [{ id: 'plume-de-harfang', count: 6 }, { id: 'griffe-d-ours', count: 4 }, { id: 'ecaille-de-vipere', count: 4 }], requiresRoom: 'atelier' },
  { id: 'jardin', name: 'Jardin de givre', icon: '🌿', description: 'Un coin de paix planté des essences des Crêtes.', minLevel: 14, gold: 650, mats: [{ id: 'fourrure-de-givre', count: 6 }, { id: 'bois-de-cerf', count: 4 }], requiresRoom: 'salle-des-trophees' },
];

export const HOME_FURNITURE: readonly HomeFurnitureDef[] = [
  { id: 'lit-de-paille', room: 'halte', name: 'Lit de paille', icon: '🛌', description: 'Rustique, chaud, et les sangliers l’ont payé.', minLevel: 2, gold: 25, mats: [{ id: 'defense-sanglier', count: 4 }] },
  { id: 'table-rustique', room: 'halte', name: 'Table rustique', icon: '🪑', description: 'Une table de bois clair pour les repas du soir.', minLevel: 4, gold: 50, mats: [{ id: 'croc-de-loup', count: 3 }] },
  { id: 'coffre-a-souvenirs', room: 'halte', name: 'Coffre à souvenirs', icon: '🧰', description: 'Rempli d’essences et d’écailles qui ne servent plus au combat.', minLevel: 8, gold: 120, mats: [{ id: 'essence-de-brume', count: 5 }, { id: 'ecaille-de-vipere', count: 3 }] },
  { id: 'etagere-a-fioles', room: 'halte', name: 'Étagère à fioles', icon: '🧪', description: 'Quelques potions alignées, au cas où.', minLevel: 9, gold: 140, mats: [{ id: 'potion-soin', count: 5 }, { id: 'potion-majeure', count: 2 }] },
  { id: 'etabli-de-fortune', room: 'atelier', name: 'Établi de fortune', icon: '🛠️', description: 'Un établi de plus pour tes projets de bricole.', minLevel: 6, gold: 90, mats: [{ id: 'croc-de-loup', count: 5 }] },
  { id: 'forge-de-campagne', room: 'atelier', name: 'Forge de campagne', icon: '🔥', description: 'Une petite forge à charbon, sans autre usage que le décor.', minLevel: 8, gold: 180, mats: [{ id: 'griffe-d-ours', count: 4 }, { id: 'plaque-de-carapace', count: 4 }] },
  { id: 'ratelier-d-armes', room: 'atelier', name: 'Râtelier d’armes', icon: '⚔️', description: 'Les vieilles lames y reposent, bien alignées.', minLevel: 10, gold: 260, mats: [{ id: 'plaque-de-carapace', count: 6 }] },
  { id: 'trophee-des-elites', room: 'salle-des-trophees', name: 'Trophée des élites', icon: '🏅', description: 'Les dépouilles des seigneurs des zones, exposées.', minLevel: 12, gold: 300, mats: [{ id: 'griffe-d-ours', count: 5 }, { id: 'fourrure-de-givre', count: 4 }], collection: 18 },
  { id: 'tableau-des-quetes', room: 'salle-des-trophees', name: 'Tableau des quêtes', icon: '🗒️', description: 'Les plumes et écailles des contrats accomplis.', minLevel: 12, gold: 280, mats: [{ id: 'plume-de-harfang', count: 8 }, { id: 'ecaille-de-vipere', count: 5 }], collection: 26 },
  { id: 'vitrine-du-naturaliste', room: 'salle-des-trophees', name: 'Vitrine du naturaliste', icon: '🪟', description: 'La collection complète des Crêtes se donne en spectacle.', minLevel: 14, gold: 380, mats: [{ id: 'fourrure-de-givre', count: 6 }, { id: 'bois-de-cerf', count: 4 }], collection: 34 },
  { id: 'banc-de-jardin', room: 'jardin', name: 'Banc de jardin', icon: '🪑', description: 'Un banc tourné vers le ciel de Clairière-du-Vent.', minLevel: 14, gold: 160, mats: [{ id: 'bois-de-cerf', count: 5 }, { id: 'defense-sanglier', count: 8 }] },
  { id: 'fontaine-de-givre', room: 'jardin', name: 'Fontaine de givre', icon: '⛲', description: 'Une eau froide qui ne gèle jamais, pour finir le jardin.', minLevel: 16, gold: 500, mats: [{ id: 'fourrure-de-givre', count: 8 }, { id: 'bois-de-cerf', count: 6 }, { id: 'potion-majeure', count: 2 }] },
];

const HOME_ROOM_IDS = new Set(HOME_ROOMS.map((r) => r.id));
const HOME_ROOM_BY_ID = new Map(HOME_ROOMS.map((r) => [r.id, r]));
const HOME_FURNITURE_BY_ID = new Map(HOME_FURNITURE.map((f) => [f.id, f]));

export function emptyHome(): HomeState { return { rooms: [], furniture: [] }; }

/** Relit un foyer sauvegardé : ids connus, sans doublon, meubles dont la pièce existe. */
export function sanitizeHome(raw: unknown): HomeState {
  const r = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const rooms: string[] = [];
  if (Array.isArray(r.rooms)) for (const id of r.rooms) {
    if (typeof id === 'string' && HOME_ROOM_IDS.has(id) && !rooms.includes(id)) rooms.push(id);
  }
  const furniture: string[] = [];
  if (Array.isArray(r.furniture)) for (const id of r.furniture) {
    if (typeof id !== 'string' || furniture.includes(id)) continue;
    const def = HOME_FURNITURE_BY_ID.get(id);
    if (def && rooms.includes(def.room)) furniture.push(id);
  }
  return { rooms, furniture };
}

/** Vue transmise au client (et sauvegardée) : listes de ids, toujours nettoyées. */
export function homeView(home: HomeState): HomeState {
  return { rooms: [...home.rooms], furniture: [...home.furniture] };
}

/** Catalogue du foyer transmis dans le `welcome` (aucun coût caché côté client). */
export function homeCatalog(): { rooms: HomeRoomDef[]; furniture: HomeFurnitureDef[] } {
  return {
    rooms: HOME_ROOMS.map((r) => ({ ...r, mats: r.mats.map((m) => ({ ...m })) })),
    furniture: HOME_FURNITURE.map((f) => ({ ...f, mats: f.mats.map((m) => ({ ...m })) })),
  };
}

/** Vérifie si `id` (pièce ou meuble) peut être construit ; `ok` = raison du refus sinon. */
export function canBuildHome(id: string, ctx: HomeBuildContext): HomeBuildCheck {
  const room = HOME_ROOM_BY_ID.get(id);
  const furn = room ? undefined : HOME_FURNITURE_BY_ID.get(id);
  const def = room ?? furn;
  if (!def) return { ok: false, reason: 'Élément de foyer inconnu.' };
  const kind: 'room' | 'furniture' = room ? 'room' : 'furniture';
  const home = ctx.home;
  if (home.rooms.includes(id) || home.furniture.includes(id)) return { ok: false, reason: 'Déjà construit.' };
  const neededRoom = room ? def.requiresRoom : (def as HomeFurnitureDef).room;
  if (neededRoom && !home.rooms.includes(neededRoom)) {
    const name = HOME_ROOM_BY_ID.get(neededRoom)?.name ?? neededRoom;
    return { ok: false, reason: `Construis d’abord : ${name}.` };
  }
  if (ctx.level < def.minLevel) return { ok: false, reason: `Niveau ${def.minLevel} requis.` };
  if (def.collection && (ctx.collection ?? 0) < def.collection) {
    return { ok: false, reason: `Collection : ${def.collection} découvertes requises.` };
  }
  if (ctx.gold < def.gold) return { ok: false, reason: `Il te manque ${def.gold - ctx.gold} or.` };
  for (const m of def.mats) {
    const have = Math.max(0, Math.floor(ctx.items[m.id] ?? 0));
    if (have < m.count) return { ok: false, reason: `Il te manque ${m.count - have} × ${ITEMS[m.id]?.name ?? m.id}.` };
  }
  return { ok: true, kind, def };
}

/** Débite tout ou rien : en cas de refus, l'état d'entrée n'est jamais modifié. */
export function applyBuildHome(id: string, ctx: HomeBuildContext): HomeBuildResult {
  const check = canBuildHome(id, ctx);
  if (!check.ok) return check;
  let items: Record<string, number> = { ...ctx.items };
  for (const m of check.def.mats) items = removeItem(items, m.id, m.count);
  const home: HomeState = {
    rooms: check.kind === 'room' ? [...ctx.home.rooms, id] : [...ctx.home.rooms],
    furniture: check.kind === 'furniture' ? [...ctx.home.furniture, id] : [...ctx.home.furniture],
  };
  return { ok: true, kind: check.kind, def: check.def, home, gold: ctx.gold - check.def.gold, items };
}
