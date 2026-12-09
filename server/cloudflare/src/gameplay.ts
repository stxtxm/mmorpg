// Contenu RPG du village + règles de progression (objets, PNJ, quêtes, boutique, potions).
// Module PUR (aucune dépendance DOM/Babylon) : testé par vitest.
// IMPORTANT : server/cloudflare/src/gameplay.ts doit rester IDENTIQUE (test de parité).

import { awardXp } from './combat.js';

/** Centre du village : point d'apparition (et de réapparition) de tous les joueurs. */
export const VILLAGE_CENTER = { x: 0, z: 0 } as const;
/** Rayon « sûr » du village : les mobs n'y entrent jamais. */
export const VILLAGE_SAFE_RADIUS = 16;
/** Distance maximale pour parler à un PNJ / valider une quête. */
export const NPC_TALK_RANGE = 4;
/** Potion de soin : PV rendus. */
export const POTION_HEAL = 40;
/** Nombre maximum de quêtes actives simultanément. */
export const MAX_ACTIVE_QUESTS = 6;

// --- Zones ----------------------------------------------------------------
/**
 * Zones de chasse : anneaux concentriques autour du village. Chaque zone a une fourchette
 * de niveaux ; elle n'héberge QUE des mobs dont le niveau est dans cette fourchette, et
 * ses quêtes de chasse ne ciblent que ses mobs. `spawns` = harde initiale de la zone.
 */
export interface ZoneSpawn { type: string; count: number; }

export interface ZoneDef {
  id: string;
  name: string;
  description: string;
  levelMin: number;
  levelMax: number;
  rMin: number;        // rayon intérieur de l'anneau (au-delà du village sûr)
  rMax: number;        // rayon extérieur de l'anneau
  spawns: ZoneSpawn[];
}

export const ZONES: ZoneDef[] = [
  {
    id: 'lisiere', name: 'Lisière de Clairière', description: 'Prairies et sous-bois proches du village. Sangliers paisibles.',
    levelMin: 1, levelMax: 3, rMin: 18, rMax: 30,
    spawns: [{ type: 'sanglier', count: 18 }],
  },
  {
    id: 'bois-sombres', name: 'Bois des Ombres', description: 'Forêt dense et froide. Loups en meute et ours solitaires.',
    levelMin: 4, levelMax: 7, rMin: 32, rMax: 40,
    spawns: [{ type: 'loup-gris', count: 12 }, { type: 'ours-brun', count: 8 }],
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
  'defense-sanglier': {
    id: 'defense-sanglier', name: 'Défense de sanglier', icon: '🦷',
    description: 'Une défense brute de sanglier. Bruni la forgeronne en fera bon usage.',
  },
  'potion-soin': {
    id: 'potion-soin', name: 'Potion de soin', icon: '🧪',
    description: `Rend ${POTION_HEAL} PV. À utiliser quand tu es blessé.`,
  },
  'lame-du-village': {
    id: 'lame-du-village', name: 'Lame du village', icon: '🗡️',
    description: 'Une lame forgée par Bruni, à remettre au maire Aldric.',
  },
  'croc-de-loup': {
    id: 'croc-de-loup', name: 'Croc de loup', icon: '🐺',
    description: 'Un croc acéré arraché à un loup gris des Bois des Ombres.',
  },
};

export function itemById(id: string): ItemDef | undefined { return ITEMS[id]; }

// --- PNJ ------------------------------------------------------------------
export interface NpcDef {
  id: string;
  name: string;
  role: string;
  x: number;
  z: number;
  greeting: string;
  /** Avant-poste : PNJ hors du village, dans l'anneau de la zone indiquée. */
  zone?: string;
}

// Les PNJ du village sont dans l'enceinte sûre ; les avant-postes sont dans leur zone.
export const NPCS: NpcDef[] = [
  {
    id: 'npc-maire', name: 'Maire Aldric', role: 'Bourgmestre', x: 0, z: -4.5,
    greeting: 'Bienvenue à Clairière-du-Vent, voyageur. Le village a besoin de bras solides.',
  },
  {
    id: 'npc-marchande', name: 'Mira la marchande', role: 'Marchande', x: -5.5, z: 4,
    greeting: 'Des marchandises fraîches, et des histoires encore plus fraîches. Regarde donc mes potions.',
  },
  {
    id: 'npc-chasseur', name: 'Rowan le chasseur', role: 'Chasseur', x: 6, z: 4.5,
    greeting: 'Les sangliers pullulent autour du village. Ils ne mordent que si on les provoque… mais ils mordent bien.',
  },
  {
    id: 'npc-forgeron', name: 'Bruni la forgeronne', role: 'Forgeronne', x: -5, z: -6,
    greeting: 'Apporte-moi des défenses de sanglier et je te forgerai de belles lames.',
  },
  {
    id: 'npc-garde', name: 'Garde Tomas', role: 'Éclaireur', x: -25, z: -26,
    zone: 'bois-sombres',
    greeting: 'Tu as passé la lisière ? Bien. Ici, les loups chassent en meute. Reste groupé et ne les laisse pas t’encercler.',
  },
];

export function npcById(id: string): NpcDef | undefined { return NPCS.find((n) => n.id === id); }

// --- Quêtes ---------------------------------------------------------------
export type ObjectiveKind = 'kill' | 'collect' | 'deliver';

export interface QuestObjective {
  kind: ObjectiveKind;
  /** Type de mob (kill) ou id d'objet (collect/deliver). */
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
}

export interface QuestState {
  id: string;
  progress: number[];
  acceptedAt: number;
  completedAt?: number;
}

export const QUESTS: QuestDef[] = [
  {
    id: 'q-bienvenue',
    title: 'Bienvenue à Clairière-du-Vent',
    summary: 'Le maire Aldric te remet une lettre cachetée pour Mira la marchande.',
    giver: 'npc-maire',
    turnIn: 'npc-marchande',
    startItems: [{ id: 'lettre-du-maire', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'lettre-du-maire', count: 1, label: 'Remettre la lettre à Mira' },
    ],
    rewards: { xp: 40, gold: 8 },
  },
  {
    id: 'q-sangliers',
    title: 'Sangliers en pagaille',
    summary: 'Rowan le chasseur veut que tu éclaircisses la harde qui entoure le village.',
    giver: 'npc-chasseur',
    turnIn: 'npc-chasseur',
    zone: 'lisiere',
    objectives: [
      { kind: 'kill', target: 'sanglier', count: 6, label: 'Vaincre des sangliers' },
    ],
    rewards: { xp: 90, gold: 12, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'q-defenses',
    title: 'Les défenses du forgeron',
    summary: 'Bruni la forgeronne a besoin de défenses de sanglier pour son travail.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    requires: ['q-sangliers'],
    objectives: [
      { kind: 'collect', target: 'defense-sanglier', count: 4, label: 'Récupérer des défenses de sanglier' },
    ],
    rewards: { xp: 120, gold: 18 },
  },
  {
    id: 'q-lame',
    title: 'La lame du village',
    summary: 'Bruni a forgé une lame pour le maire. Porte-la lui.',
    giver: 'npc-forgeron',
    turnIn: 'npc-maire',
    requires: ['q-defenses'],
    startItems: [{ id: 'lame-du-village', count: 1 }],
    objectives: [
      { kind: 'deliver', target: 'lame-du-village', count: 1, label: 'Remettre la lame au maire' },
    ],
    rewards: { xp: 150, gold: 25, items: [{ id: 'potion-soin', count: 1 }] },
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
    rewards: { xp: 200, gold: 20 },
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
    rewards: { xp: 170, gold: 22 },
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
    rewards: { xp: 320, gold: 35, items: [{ id: 'potion-soin', count: 2 }] },
  },
];

// --- Quêtes quotidiennes --------------------------------------------------------
/** Quêtes quotidiennes disponibles (3 propositions, objectives simples, récompenses fixes). */
export const DAILY_QUESTS: QuestDef[] = [
  {
    id: 'daily-kill-3-sanglier',
    title: 'Tuer 3 sangliers',
    summary: 'Vanquissez 3 sangliers des bois pour le compte du village.',
    giver: 'npc-chasseur',
    turnIn: 'npc-chasseur',
    zone: 'lisiere',
    objectives: [
      { kind: 'kill', target: 'sanglier', count: 3, label: 'Vaincre 3 sangliers' },
    ],
    rewards: { xp: 60, gold: 12 },
  },
  {
    id: 'daily-kill-3-loup',
    title: 'Chasser 3 loups gris',
    summary: 'Tomas veut qu’on éclaircisse la meute des Bois des Ombres.',
    giver: 'npc-garde',
    turnIn: 'npc-garde',
    zone: 'bois-sombres',
    minLevel: 4,
    objectives: [
      { kind: 'kill', target: 'loup-gris', count: 3, label: 'Vaincre 3 loups gris' },
    ],
    rewards: { xp: 110, gold: 18 },
  },
  {
    id: 'daily-collect-1-defense',
    title: 'Récupérer une défense',
    summary: 'Apportez une défense de sanglier à Bruni la forgeronne.',
    giver: 'npc-forgeron',
    turnIn: 'npc-forgeron',
    objectives: [
      { kind: 'collect', target: 'defense-sanglier', count: 1, label: 'Récupérer une défense de sanglier' },
    ],
    rewards: { xp: 50, gold: 10, items: [{ id: 'potion-soin', count: 1 }] },
  },
  {
    id: 'daily-deliver-letter',
    title: 'Remettre un message',
    summary: 'Remettez un message au maire Aldric.',
    giver: 'npc-maire',
    turnIn: 'npc-maire',
    objectives: [
      { kind: 'deliver', target: 'lettre-du-maire', count: 1, label: 'Remettre la lettre au maire' },
    ],
    rewards: { xp: 70, gold: 15 },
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

/** Progression affichée par objectif : kill = état de quête, collect/deliver = inventaire. */
export function objectiveProgress(
  def: QuestDef,
  state: QuestState,
  items: Readonly<Record<string, number>>,
): number[] {
  return def.objectives.map((o, i) => {
    if (o.kind === 'kill') return Math.min(o.count, Math.max(0, state.progress[i] ?? 0));
    return Math.min(o.count, countItem(items, o.target));
  });
}

export function questReady(def: QuestDef, state: QuestState | undefined, items: Readonly<Record<string, number>>): boolean {
  if (!state || isQuestCompleted(state)) return false;
  const progress = objectiveProgress(def, state, items);
  return def.objectives.every((o, i) => progress[i] >= o.count);
}

/** Peut-on accepter cette quête ? Raison lisible sinon (affichée dans l'UI). */
export function canAcceptQuest(
  def: QuestDef,
  quests: readonly QuestState[],
  level: number,
): { ok: boolean; reason?: string } {
  const existing = activeQuest(quests, def.id);
  if (existing) {
    return { ok: false, reason: isQuestCompleted(existing) ? 'Quête déjà terminée.' : 'Quête déjà en cours.' };
  }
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

/** Incrémente les objectifs « kill » des quêtes actives pour un type de mob vaincu. */
export function recordKill(quests: readonly QuestState[], mobType: string): { quests: QuestState[]; touched: string[] } {
  const touched: string[] = [];
  const next = quests.map((state) => {
    if (isQuestCompleted(state)) return state;
    const def = questById(state.id);
    if (!def) return state;
    let changed = false;
    const progress = state.progress.map((v, i) => {
      const o = def.objectives[i];
      if (!o || o.kind !== 'kill' || o.target !== mobType) return v;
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

/** Valide une quête : consomme les objets des objectifs collect/deliver et la marque terminée. */
export function turnInQuest(
  quests: readonly QuestState[],
  def: QuestDef,
  items: Readonly<Record<string, number>>,
  now: number,
): { quests: QuestState[]; items: Record<string, number> } {
  let nextItems = { ...items };
  for (const o of def.objectives) {
    if (o.kind === 'collect' || o.kind === 'deliver') nextItems = removeItem(nextItems, o.target, o.count);
  }
  const questsNext = quests.map((q) => (q.id === def.id ? { ...q, completedAt: now } : q));
  return { quests: questsNext, items: nextItems };
}

/** Applique les récompenses d'une quête (XP, or, objets) et résout les montées de niveau. */
export function applyQuestRewards(
  def: QuestDef,
  level: number,
  xp: number,
  gold: number,
  items: Readonly<Record<string, number>>,
): { level: number; xp: number; gold: number; items: Record<string, number>; leveledUp: boolean } {
  const next = awardXp(level, xp, def.rewards.xp);
  let nextItems = { ...items };
  for (const it of def.rewards.items ?? []) nextItems = addItem(nextItems, it.id, it.count);
  return {
    level: next.level,
    xp: next.xp,
    gold: gold + Math.max(0, Math.round(def.rewards.gold)),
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

// --- Quêtes quotidiennes ------------------------------------------------------
/** Obtient les quêtes quotidiennes accessibles au joueur de given level.
 *  Si une nouvelle journée commence (minuit UTC depuis le dernier reset),
 *  retourne de nouvelles quêtes. Sinon, retourne les quêtes déjà assignées
 *  (non terminées) pour la journée en cours.
 */
export function getDailyQuests(
  level: number,
  now: number,
  quests: readonly QuestState[],
): QuestDef[] {
  // Déterminer la date du dernier reset (basée sur la date UTC du now)
  const today = new Date(now * 1000).toISOString().split('T')[0]; // AAAA-MM-JJ au format UTC

  // Trouver les quêtes quotidiennes déjà acceptées par ce joueur
  const dailyAccepted = quests.filter((q) => q.id.startsWith('daily-'));

  // Si aucune quête quotidienne n'a été acceptée, on considère qu'on doit en proposer de nouvelles
  if (dailyAccepted.length === 0) {
    return DAILY_QUESTS.filter((q) => (q.minLevel ?? 1) <= level);
  }

  // Trouver la date du dernier reset (la plus vieille acceptedAt parmi les daily quests)
  let lastResetDate = today;
  for (const q of dailyAccepted) {
    const acceptedDate = new Date(q.acceptedAt * 1000).toISOString().split('T')[0];
    if (acceptedDate < lastResetDate) {
      lastResetDate = acceptedDate;
    }
  }

  // Si on est passé minuit UTC depuis le reset, proposer de nouvelles quêtes
  if (lastResetDate < today) {
    return DAILY_QUESTS.filter((q) => (q.minLevel ?? 1) <= level);
  }

  // Sinon, retourner les quêtes quotidiennes déjà assignées mais non terminées
  return DAILY_QUESTS.filter((q) => {
    const accepted = dailyAccepted.find((s) => s.id === q.id);
    if (!accepted) return true; // pas encore acceptée (cas défensif)
    const acceptedDate = new Date(accepted.acceptedAt * 1000).toISOString().split('T')[0];
    return acceptedDate === today; // même jour, pas terminée
  });
}

/** Vérifie si le joueur peut accepter une quête quotidienne.
 *  Vérifie qu'il n'en a pas déjà une active et que le niveau est suffisant.
 */
export function canAcceptDailyQuest(
  def: QuestDef,
  quests: readonly QuestState[],
  level: number,
): { ok: boolean; reason?: string } {
  const existing = activeQuest(quests, def.id);
  if (existing) {
    return { ok: false, reason: isQuestCompleted(existing) ? 'Quête déjà terminée.' : 'Quête déjà en cours.' };
  }
  if ((def.minLevel ?? 1) > level) return { ok: false, reason: `Niveau ${def.minLevel} requis.` };
  const active = quests.filter((q) => !isQuestCompleted(q) && q.id.startsWith('daily-')).length;
  // Limite : max 1 quête quotidienne active à la fois par joueur
  if (active >= 1) return { ok: false, reason: 'Vous avez déjà une quête quotidienne active.' };
  return { ok: true };
}

/** Accepte une quête quotidienne : ajoute l'état + tracking du reset. */
export function acceptDailyQuest(
  quests: readonly QuestState[],
  def: QuestDef,
  items: Readonly<Record<string, number>>,
  now: number,
): { quests: QuestState[]; items: Record<string, number> } {
  let nextItems = { ...items };
  for (const it of def.startItems ?? []) nextItems = addItem(nextItems, it.id, it.count);
  const state: QuestState = { id: def.id, progress: def.objectives.map(() => 0), acceptedAt: now };
  return {
    quests: [...quests.filter((q) => q.id !== def.id || isQuestCompleted(q)), state],
    items: nextItems,
  };
}

/** Incrémente les objectifs « kill » des quêtes quotidiennes actives. */
export function recordDailyKill(
  quests: readonly QuestState[],
  mobType: string,
): { quests: QuestState[]; touched: string[] } {
  return recordKill(quests, mobType);
}

/** Valide une quête quotidienne : consomme les objets des objectifs collect/deliver et la marque terminée. */
export function turnInDailyQuest(
  quests: readonly QuestState[],
  def: QuestDef,
  items: Readonly<Record<string, number>>,
  now: number,
): { quests: QuestState[]; items: Record<string, number> } {
  return turnInQuest(quests, def, items, now);
}

// --- Boutique & consommables ----------------------------------------------
export interface ShopEntry { item: string; price: number; }

/** Boutiques par PNJ (or gagné en quêtes / mobs). */
export const SHOPS: Record<string, ShopEntry[]> = {
  'npc-marchande': [
    { item: 'potion-soin', price: 12 },
  ],
};

export function shopFor(npcId: string): ShopEntry[] { return SHOPS[npcId] ?? []; }

export function buyItem(
  npcId: string,
  itemId: string,
  gold: number,
  items: Readonly<Record<string, number>>,
): { ok: boolean; gold: number; items: Record<string, number>; reason?: string } {
  const entry = shopFor(npcId).find((e) => e.item === itemId);
  if (!entry) return { ok: false, gold, items: { ...items }, reason: 'Article indisponible.' };
  if (gold < entry.price) return { ok: false, gold, items: { ...items }, reason: `Il te faut ${entry.price} or.` };
  return { ok: true, gold: gold - entry.price, items: addItem(items, itemId, 1) };
}

/** Utilise une potion de soin (serveur autoritaire) : rend POTION_HEAL PV sans dépasser le max. */
export function usePotion(
  hp: number,
  maxHp: number,
  items: Readonly<Record<string, number>>,
): { ok: boolean; hp: number; items: Record<string, number>; healed: number; reason?: string } {
  if (countItem(items, 'potion-soin') <= 0) return { ok: false, hp, items: { ...items }, healed: 0, reason: 'Aucune potion de soin.' };
  if (hp >= maxHp) return { ok: false, hp, items: { ...items }, healed: 0, reason: 'PV déjà au maximum.' };
  const healed = Math.min(POTION_HEAL, maxHp - hp);
  return { ok: true, hp: hp + healed, items: removeItem(items, 'potion-soin', 1), healed };
}
