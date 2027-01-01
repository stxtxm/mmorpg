// HUD accessible : statut, PV, barre de compétences (cooldowns), joystick tactile, menu.
// Cibles tactiles ≥44px, labels ARIA, zone de statut aria-live, pas d'info uniquement par la couleur.
// Zoom navigateur NON bloqué ; seul le canvas a touch-action:none.

import type { InputManager, KeyAction } from './input';
import { backClose, backOpen, keyLabel } from './input';
import { ABILITIES, type AbilityId } from './combat';
import { HUD_LOG_LINES } from './combatlog';
import { HUD_CSS } from './hud-styles';
import type { GearTierView } from './protocol';
import type { BountyView, CollectionLogView, HomeCatalogView, HomeView as HomeStateView, ItemView, MobTypeView, NpcView, ZoneView } from './protocol';
import { pointInPolygon } from './zones';
import { SHORTCUTS, shortcutOther } from './shortcuts';

const STYLE_ID = 'hud-styles';
const ABILITY_ORDER: AbilityId[] = ['basic', 'skill', 'dodge'];
/** Boutons de la barre d'action : les trois capacités, puis la potion rapide. */
type ActionId = AbilityId | 'potion';
const ACTION_ORDER: ActionId[] = [...ABILITY_ORDER, 'potion'];


/** Étiquette de PNJ projetée à l'écran, dessinée au-dessus du décor (jamais masquée par les maisons). */
export interface NpcLabelView {
  id: string; name: string; role: string;
  marker: 'available' | 'turnin' | 'none';
  near: boolean;
  x: number; y: number;
}

export interface HudOptions {
  onFullscreen?: () => void;
  onMenu?: () => void;
  onJournal?: () => void;
  onMap?: () => void;
  onPotion?: () => void;
  /** Téléport waypoint demandé depuis la carte (icône dorée ou bouton « Se téléporter »). */
  onWaypoint?: (zoneId: string) => void;
  /** Ouvre la feuille du Foyer personnel (bouton contextuel au village). */
  onHome?: () => void;
}

export type ConnectionState = 'connecting' | 'online' | 'offline';
export type FloatKind = 'hit' | 'hurt' | 'crit';
export type ToastKind = 'quest' | 'loot' | 'level' | 'info' | 'danger' | 'chat';

/** Quête suivie dans le tracker compact (desktop). */
export interface TrackedQuest { id: string; title: string; lines: string[]; ready: boolean; }

/** Quête complète affichée dans le journal ou un dialogue PNJ. */
export interface QuestFullView {
  id: string;
  title: string;
  summary: string;
  giverName: string;
  turnInName: string;
  objectives: Array<{ label: string; have: number; need: number }>;
  rewards: string;
  ready: boolean;
  /** Ligne de plus sous le résumé (contrat du jour : zone et niveau maximal). */
  note?: string;
}

export interface JournalItemView { id: string; name: string; icon: string; description: string; count: number; usable: boolean; }
export interface GardenSeedOption { id: string; name: string; seed: string; icon: string; price: number; unlocked: boolean; planted: boolean; ready: boolean; have: number; canBuy: boolean; canPlant: boolean; canUnlock: boolean; basket: Array<{ name: string; have: number; need: number }>; }
export interface GardenNpcView { plot: string; ready: boolean; seeds: GardenSeedOption[]; herbarium: number; resetIn?: string; }

/** Prime de Rowan, avec l'attente restante (s) après un abandon. */
export interface BountyCardView extends BountyView { waitS: number; }

export interface JournalView {
  gold: number;
  active: QuestFullView[];
  completed: QuestFullView[];
  items: JournalItemView[];
  clog?: CollectionLogView | null;
  catalog?: { zones: ZoneView[]; mobs: MobTypeView[]; items: ItemView[]; npcs: NpcView[] };
  /** Prime de chasse de Rowan (affichée dans l'onglet Quêtes). */
  bounty?: BountyCardView | null;
  herbarium?: { found: number; entries: Array<{ name: string; icon: string; found: boolean }> };
}

export interface JournalHandlers {
  onAbandon(id: string): void;
  onUse(item: string): void;
}

export interface NpcDialogView {
  npc: { id: string; name: string; role: string };
  greeting: string;
  offers: QuestFullView[];
  turnIns: QuestFullView[];
  inProgress: QuestFullView[];
  shop: Array<{ item: string; name: string; description: string; price: number; canAfford: boolean; icon?: string }>;
  /** Revente (marchands) : objets du sac que le marchand rachète, `price` à l'unité. */
  sell: Array<{ item: string; name: string; icon: string; count: number; price: number }>;
  /** Forge (forgeronne) : arme puis armure. */
  forge?: ForgeSlotView[];
  /** Contrats du jour (crieuse) : ceux acceptables aujourd'hui et le délai avant les suivants (« 5 h 12 »). */
  contracts?: { offers: QuestFullView[]; resetIn: string };
  /** Prime de chasse (Rowan) : active ou proposée, avec ses boutons d'action. */
  bounty?: BountyCardView | null;
  garden?: GardenNpcView;
}

export interface NpcHandlers {
  onAccept(id: string): void;
  onTurnIn(id: string): void;
  onBuy(item: string): void;
  onSell(item: string, count: number): void;
  onUpgrade(slot: 'weapon' | 'armor'): void;
  onBounty(action: 'accept' | 'turnin' | 'abandon'): void;
  onPlant(seed: string): void; onHarvest(): void; onUnlock(seed: string): void;
}

/** Un emplacement du Foyer, prêt à afficher : possédé, ou constructible, ou grisé avec sa raison. */
export interface HomeEntryView {
  id: string; name: string; description: string; icon: string;
  kind: 'room' | 'furniture';
  minLevel: number; gold: number;
  mats: Array<{ id: string; name: string; have: number; count: number }>;
  requiresRoom?: string; collection?: number;
  owned: boolean;
  /** Raison du refus, la première que le serveur opposerait ; vide = constructible (ou déjà construit). */
  why: string;
}
export interface HomeSheetView {
  gold: number; level: number; discovered: number;
  /** Compteurs déjà connus affichés dans la salle des trophées. */
  counts: { elites: number; quests: number; zones: number };
  rooms: HomeEntryView[];
  furniture: HomeEntryView[];
}
export interface HomeHandlers { onBuild(id: string): void; }

/**
 * Construit la vue de la feuille Foyer à partir du catalogue et de la progression.
 * Même ordre de refus et mêmes libellés que `canBuildHome` côté serveur : le bouton n'est
 * actif que si le serveur accepterait (testé).
 */
export function homeSheetEntries(
  cat: HomeCatalogView,
  home: HomeStateView | undefined,
  level: number,
  gold: number,
  items: Readonly<Record<string, number>>,
  discovered: number,
  itemName: (id: string) => string,
): { rooms: HomeEntryView[]; furniture: HomeEntryView[] } {
  const ownedRooms = new Set(home?.rooms ?? []);
  const ownedFurniture = new Set(home?.furniture ?? []);
  const roomName = (id: string): string => cat.rooms.find((r) => r.id === id)?.name ?? id;
  const entry = (def: HomeCatalogView['rooms'][number] & { collection?: number; room?: string }, kind: 'room' | 'furniture', owned: boolean, requiredRoom: string | undefined): HomeEntryView => {
    let why = '';
    if (owned) why = '';
    else if (requiredRoom && !ownedRooms.has(requiredRoom)) why = `Construis d’abord : ${roomName(requiredRoom)}.`;
    else if (level < def.minLevel) why = `Niveau ${def.minLevel} requis.`;
    else if (def.collection !== undefined && discovered < def.collection) why = `Collection : ${def.collection} découvertes requises.`;
    else if (gold < def.gold) why = `Il te manque ${def.gold - gold} or.`;
    else {
      for (const m of def.mats) {
        const have = Math.max(0, Math.floor(items[m.id] ?? 0));
        if (have < m.count) { why = `Il te manque ${m.count - have} × ${itemName(m.id)}.`; break; }
      }
    }
    return {
      id: def.id, name: def.name, description: def.description, icon: def.icon, kind,
      minLevel: def.minLevel, gold: def.gold,
      mats: def.mats.map((m) => ({ id: m.id, name: itemName(m.id), have: Math.max(0, Math.floor(items[m.id] ?? 0)), count: m.count })),
      requiresRoom: kind === 'furniture' ? (def as { room?: string }).room : def.requiresRoom,
      collection: def.collection, owned, why,
    };
  };
  return {
    rooms: cat.rooms.map((r) => entry(r, 'room', ownedRooms.has(r.id), r.requiresRoom)),
    furniture: cat.furniture.map((f) => entry(f, 'furniture', ownedFurniture.has(f.id), f.room)),
  };
}

/** Un emplacement d'équipement chez la forgeronne. */
export interface ForgeSlotView {
  slot: 'weapon' | 'armor';
  /** Paliers possédés (0 = rien) et nombre de paliers. */
  tier: number;
  max: number;
  current: GearTierView | null;
  /** null : palier maximal. */
  next: GearTierView | null;
  /** Coût du palier suivant, possédés / requis : niveau, or, puis chaque matériau. */
  cost: Array<{ label: string; have: number; need: number }>;
  /** Raison du refus, la première que le serveur opposerait (niveau, or, matériaux) ; vide = possible. */
  why: string;
}

/** État d'un emplacement chez la forgeronne, d'après le catalogue (`tiers`) et la progression du joueur. */
export function forgeSlot(
  slot: 'weapon' | 'armor',
  tiers: readonly GearTierView[],
  tier: number,
  level: number,
  gold: number,
  items: Readonly<Record<string, number>>,
  itemName: (id: string) => string,
): ForgeSlotView {
  const next = tiers[tier] ?? null;
  const cost = next
    ? [{ label: 'Niveau', have: level, need: next.minLevel }, { label: 'Or', have: gold, need: next.gold },
      ...next.mats.map((m) => ({ label: itemName(m.id), have: items[m.id] ?? 0, need: m.count }))]
    : [];
  const i = cost.findIndex((c) => c.have < c.need);
  const why = i < 0 ? '' : i === 0 ? `Niveau ${cost[0].need} requis`
    : `Il te manque ${cost[i].need - cost[i].have}${i === 1 ? ' or' : ` × ${cost[i].label}`}`;
  return { slot, tier, max: tiers.length, current: tiers[tier - 1] ?? null, next, cost, why };
}

/** Bonus d'un palier : part de dégâts pour l'arme, PV pour l'armure. */
export const gearBonus = (slot: 'weapon' | 'armor', bonus: number): string =>
  slot === 'weapon' ? `+${Math.round(bonus * 100)} % de dégâts` : `+${bonus} PV`;

/** Délai avant les contrats suivants : « 5 h 12 », « 12 min » (minute entamée comptée, 1 min au moins). */
export function untilReset(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`;
}

/** Potion à boire : parmi celles du sac, le soin le plus proche des PV manquants (le plus petit à égalité). */
export function pickPotion(items: Readonly<Record<string, number>>, heals: Readonly<Record<string, number>>, missing: number): string | null {
  let best: string | null = null;
  for (const [id, heal] of Object.entries(heals)) {
    if ((items[id] ?? 0) <= 0) continue;
    const d = best === null ? -1 : Math.abs(heal - missing) - Math.abs(heals[best] - missing);
    if (d < 0 || (d === 0 && heal < heals[best!])) best = id;
  }
  return best;
}

/** Carte du monde : données statiques fixées à l'ouverture (zones, repères). */
export interface MapMob { type: string; name: string; level: number; }
export interface MapZone { id: string; name: string; description: string; levelMin: number; levelMax: number; poly: Array<[number, number]>; from?: string; mobs: MapMob[]; }
export interface MapQuest { id: string; title: string; minLevel: number; zone: string; }
export interface MapPoint { id: string; name: string; where: string; x: number; z: number; }
export interface MapData { zones: MapZone[]; npcs: MapPoint[]; quests: MapQuest[]; safeRadius: number; worldRadius: number; unlocked: string[]; /** Zones dont le waypoint est ouvert (exploration ≥ 50 %). */ waypoints: string[]; }
/** Positions vivantes (joueur, monstres proches), rafraîchies pendant l'ouverture. */
export interface MapLive { player: { x: number; z: number }; mobs: { id: string; x: number; z: number }[]; }

/** Monde -> écran : écran-droite = -X, écran-bas = +Z (cf. input.ts). */
const mapPos = (x: number, z: number): [number, number] => [-x, z];
const circlePath = (r: number): string => `M${-r} 0a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const polyPath = (poly: ReadonlyArray<readonly [number, number]>): string =>
  `M${poly.map(([x, z]) => `${(-x).toFixed(1)} ${z.toFixed(1)}`).join('L')}Z`;
const zoneCenter = (poly: ReadonlyArray<readonly [number, number]>): [number, number] => {
  const n = Math.max(1, poly.length);
  return [poly.reduce((a, p) => a + p[0], 0) / n, poly.reduce((a, p) => a + p[1], 0) / n];
};
/** Demi-taille d'une étiquette de zone en unités de carte (environ 76 × 44 px sur un téléphone de 360 px). */
const LABEL_W = 19, LABEL_H = 11;

/**
 * Cadrage et étiquettes de la carte, calculés depuis les zones reçues (rien de codé en dur : une zone
 * ajoutée au catalogue agrandit le cadre). Coordonnées de carte, cf. mapPos.
 *  - `labels` : centre de l'étiquette de chaque zone, dans l'ordre reçu, glissé hors du village ;
 *  - `view` : carré contenant zones, village (et son nom au-dessus), habitants et étiquettes, marge de 4.
 */
export function mapLayout(
  zones: ReadonlyArray<{ poly: ReadonlyArray<readonly [number, number]> }>,
  safeRadius: number,
  npcs: ReadonlyArray<{ x: number; z: number }> = [],
): { view: { x: number; y: number; size: number }; labels: Array<{ x: number; y: number }> } {
  let x0 = -safeRadius, x1 = safeRadius, y0 = -safeRadius - 8, y1 = safeRadius;
  const grow = (ax: number, ay: number, bx = ax, by = ay): void => {
    x0 = Math.min(x0, ax); x1 = Math.max(x1, bx); y0 = Math.min(y0, ay); y1 = Math.max(y1, by);
  };
  const labels = zones.map((z) => {
    for (const [px, pz] of z.poly) grow(...mapPos(px, pz));
    let [x, y] = mapPos(...zoneCenter(z.poly));
    // Une zone qui épouse le village a son centre dans le creux : l'étiquette glisse vers l'extérieur,
    // le long du rayon village → zone, jusqu'à ne plus toucher le disque du village.
    const d = Math.hypot(x, y);
    const [ux, uy] = d > 0.01 ? [x / d, y / d] : [0, 1];
    for (let i = 0; i < 200 && Math.hypot(Math.max(Math.abs(x) - LABEL_W, 0), Math.max(Math.abs(y) - LABEL_H, 0)) < safeRadius; i++) {
      x += ux; y += uy;
    }
    grow(x - LABEL_W, y - LABEL_H, x + LABEL_W, y + LABEL_H);
    return { x, y };
  });
  for (const n of npcs) grow(...mapPos(n.x, n.z));
  const size = Math.max(x1 - x0, y1 - y0) + 8;
  return { view: { x: (x0 + x1 - size) / 2, y: (y0 + y1 - size) / 2, size }, labels };
}

const mapWhere = (d: MapData, live: MapLive): string => {
  const r = Math.hypot(live.player.x, live.player.z);
  if (r <= d.safeRadius) return 'Vous êtes au village (zone sûre).';
  const zone = d.zones.find((z) => pointInPolygon(live.player.x, live.player.z, z.poly));
  return zone
    ? `Vous êtes dans ${zone.name} (niveaux ${zone.levelMin} à ${zone.levelMax}).`
    : 'Vous êtes hors des zones de chasse.';
};

/** Sélecteur stable d'un contrôle de feuille (ses attributs data-*) : lui rendre le focus après un re-rendu. */
const focusKey = (el: Element): string =>
  [...el.attributes].filter((a) => a.name.startsWith('data-') && a.name !== 'data-armed').map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');

const SIGILS: Record<AbilityId, string> = { basic: '⚔', skill: '✦', dodge: '⇢' };
const DEFAULT_KEYS: Record<ActionId, string> = { basic: 'Espace', skill: 'E', dodge: 'F', potion: 'R' };

export class Hud {
  private statusEl: HTMLElement;
  private statusTextEl: HTMLElement;
  private retryEl: HTMLButtonElement;
  private retryHandler: (() => void) | null = null;
  private fpsEl: HTMLElement;
  private floatsEl: HTMLElement;
  private npcLabelsEl: HTMLElement;
  private npcLabelEls = new Map<string, { el: HTMLElement; mark: HTMLElement; name: HTMLElement; role: HTMLElement }>();
  private logEl: HTMLElement;
  private hurtEl: HTMLElement;
  private hpFill: HTMLElement;
  private hpNum: HTMLElement;
  private xpBar: HTMLElement;
  private xpFill: HTMLElement;
  private levelEl: HTMLElement;
  private xpNumEl: HTMLElement;
  private cdEls: Partial<Record<ActionId, HTMLElement>> = {};
  private btns: Partial<Record<ActionId, HTMLButtonElement>> = {};
  private keyEls: Partial<Record<ActionId, HTMLElement>> = {};
  private lastPaint = 0;
  private lastCd: Partial<Record<ActionId, number>> = {};
  /** Potion rapide : dernier état reçu (setPotion) ; le voile de délai est peint avec ceux des capacités. */
  private potion = { count: -1, wait: 0, total: 1, sec: -1 };
  private potionQty: HTMLElement;
  private lastKoSec = -1;
  private opts: HudOptions;
  private mount: HTMLElement;
  // --- RPG : or, suivi de quêtes, notifications, interaction, chat, modale ---
  private goldEl: HTMLElement;
  private trackerEl: HTMLElement;
  private toastsEl: HTMLElement;
  private interactEl: HTMLButtonElement;
  private chatEl: HTMLElement;
  private chatFeedEl: HTMLElement;
  private chatInput: HTMLInputElement;
  private chatForm: HTMLFormElement;
  private modalEl: HTMLElement;
  private questBadgeEl: HTMLElement;
  private interactHandler: (() => void) | null = null;
  private modalMode: 'journal' | 'npc' | 'map' | 'home' | null = null;
  private mapData: MapData | null = null;
  private mapLive: MapLive | null = null;
  private journalTab: 'quests' | 'bag' | 'collection' = 'quests';
  private clogTab: 'bestiary' | 'collection' | 'exploration' = 'bestiary';
  private clogPage = 0;
  private lastJournal: JournalView | null = null;
  private lastNpc: NpcDialogView | null = null;
  private lastHome: HomeSheetView | null = null;
  private journalHandlers: JournalHandlers | null = null;
  private npcHandlers: NpcHandlers | null = null;
  private homeHandlers: HomeHandlers | null = null;
  private chatSend: ((text: string) => void) | null = null;
  private chatBtn: HTMLButtonElement;
  private chatBadgeEl: HTMLElement;
  private chatCloseEl: HTMLElement;
  private unread = 0;
  private gold = 0;
  private hudEl: HTMLElement;
  private input: InputManager;
  private modalReturn: HTMLElement | null = null; // élément à qui rendre le focus à la fermeture
  private backModal = (): void => this.closeModal();
  private backChat = (): void => this.closeChat();
  private lastInteractLabel: string | null = null;

  constructor(mount: HTMLElement, input: InputManager, opts?: HudOptions) {
    this.opts = opts ?? {};
    this.mount = mount;
    this.input = input;

    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = HUD_CSS;
      document.head.appendChild(style);
    }

    mount.innerHTML = `
      <div id="hud" role="region" aria-label="Interface de jeu">
        <div class="status" id="hud-status" role="status" aria-live="polite"><span id="hud-status-text">Connexion…</span><button type="button" id="hud-retry" hidden>Réessayer</button></div>
        <div class="fps" id="hud-fps" aria-hidden="true" hidden>-- FPS</div>
        <div class="corner">
          <button type="button" id="btn-home" aria-label="Foyer personnel" aria-keyshortcuts="H" hidden>🏠</button>
          <button type="button" id="btn-map" aria-label="Carte du monde" aria-keyshortcuts="M">🗺</button>
          <button type="button" id="btn-quests" aria-label="Journal de quêtes et sac">📜<span id="hud-quest-badge" aria-hidden="true"></span></button>
          <button type="button" id="btn-chat" aria-label="Chat">💬<span id="hud-chat-badge" aria-hidden="true"></span></button>
          <button type="button" id="btn-menu" aria-label="Menu du jeu">☰</button>
          <button type="button" id="btn-fullscreen" aria-label="Plein écran">⛶</button>
        </div>

        <div class="vitals">
          <div class="who"><span id="hud-level">Niv. 1</span><span id="hud-hp-num">100 / 100</span></div>
          <div class="hp-bar" role="progressbar" aria-label="Points de vie" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" id="hud-hpbar">
            <div class="hp-fill" id="hud-hp-fill"></div>
          </div>
          <div class="xp-bar" id="hud-xpbar" role="progressbar" aria-label="Expérience" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" hidden>
            <div class="xp-fill" id="hud-xp-fill"></div>
          </div>
          <div class="foot"><span class="gold" id="hud-gold">0 or</span><span class="xp-num" id="hud-xp-num"></span></div>
        </div>

        <div class="tracker" id="hud-tracker" aria-label="Quêtes suivies"></div>
        <div class="toasts" id="hud-toasts" role="status" aria-live="polite"></div>

        <form class="chat" id="hud-chat">
          <div class="chat-feed" id="hud-chat-feed" role="log" aria-live="polite" aria-label="Chat du village"></div>
          <input class="chat-input" id="hud-chat-input" type="text" maxlength="140" autocomplete="off" placeholder="Message… (Entrée pour envoyer)" aria-label="Message de chat">
          <button type="button" class="chat-close" id="hud-chat-close" aria-label="Fermer le chat">✕</button>
        </form>

        <button type="button" class="interact" id="hud-interact"></button>

        <div class="abilities" role="group" aria-label="Compétences">
          ${ABILITY_ORDER.map((id) => `
            <button type="button" class="ability" data-ability="${id}" aria-label="${escapeText(ABILITIES[id].label)}">
              <span class="sigil" aria-hidden="true">${SIGILS[id]}</span>
              <span class="key">${DEFAULT_KEYS[id]}</span>
              <span class="cd" aria-hidden="true" data-cd="${id}"></span>
            </button>`).join('')}
          <button type="button" class="ability" data-ability="potion" aria-label="Boire une potion : aucune en sac" aria-disabled="true">
            <span class="sigil" aria-hidden="true">🧪</span>
            <span class="qty" aria-hidden="true">×0</span>
            <span class="key">${DEFAULT_KEYS.potion}</span>
            <span class="cd" aria-hidden="true" data-cd="potion"></span>
          </button>
        </div>

        <div class="touch">
          <div class="joystick" id="joystick" role="application" aria-label="Joystick de déplacement">
            <div class="stick" id="stick"></div>
          </div>
        </div>

        <div class="npc-labels" id="hud-npc-labels" aria-hidden="true"></div>
        <div class="floats" id="hud-floats" aria-hidden="true"></div>
        <div class="log" id="hud-log" role="log" aria-live="off" aria-label="Journal de combat"></div>
        <div class="hurt" id="hud-hurt" aria-hidden="true"></div>
        <div class="modal" id="hud-modal" hidden></div>
        <div class="hint" id="hud-hint"></div>
      </div>`;

    this.hudEl = mount.querySelector('#hud')!;
    this.statusEl = mount.querySelector('#hud-status')!;
    this.statusTextEl = mount.querySelector('#hud-status-text')!;
    this.retryEl = mount.querySelector('#hud-retry')!;
    this.retryEl.addEventListener('click', () => this.retryHandler?.());
    this.fpsEl = mount.querySelector('#hud-fps')!;
    this.npcLabelsEl = mount.querySelector('#hud-npc-labels')!;
    this.floatsEl = mount.querySelector('#hud-floats')!;
    this.logEl = mount.querySelector('#hud-log')!;
    this.hurtEl = mount.querySelector('#hud-hurt')!;
    this.hpFill = mount.querySelector('#hud-hp-fill')!;
    this.hpNum = mount.querySelector('#hud-hp-num')!;
    this.xpBar = mount.querySelector('#hud-xpbar')!;
    this.xpFill = mount.querySelector('#hud-xp-fill')!;
    this.levelEl = mount.querySelector('#hud-level')!;
    this.xpNumEl = mount.querySelector('#hud-xp-num')!;
    this.goldEl = mount.querySelector('#hud-gold')!;
    this.trackerEl = mount.querySelector('#hud-tracker')!;
    this.toastsEl = mount.querySelector('#hud-toasts')!;
    this.interactEl = mount.querySelector('#hud-interact')!;
    this.chatEl = mount.querySelector('#hud-chat')!;
    this.chatFeedEl = mount.querySelector('#hud-chat-feed')!;
    this.chatInput = mount.querySelector('#hud-chat-input')!;
    this.chatForm = mount.querySelector('#hud-chat')! as HTMLFormElement;
    this.modalEl = mount.querySelector('#hud-modal')!;
    this.questBadgeEl = mount.querySelector('#hud-quest-badge')!;
    this.chatBtn = mount.querySelector('#btn-chat')!;
    this.chatBadgeEl = mount.querySelector('#hud-chat-badge')!;
    this.chatCloseEl = mount.querySelector('#hud-chat-close')!;

    mount.querySelector<HTMLButtonElement>('#btn-fullscreen')!.addEventListener('click', () => this.opts.onFullscreen?.());
    mount.querySelector<HTMLButtonElement>('#btn-menu')!.addEventListener('click', () => this.opts.onMenu?.());
    mount.querySelector<HTMLButtonElement>('#btn-map')!.addEventListener('click', () => this.opts.onMap?.());
    mount.querySelector<HTMLButtonElement>('#btn-home')!.addEventListener('click', () => this.opts.onHome?.());
    mount.querySelector<HTMLButtonElement>('#btn-quests')!.addEventListener('click', () => this.opts.onJournal?.());
    this.chatBtn.addEventListener('click', () => this.toggleChat());
    this.chatCloseEl.addEventListener('click', () => this.closeChat());
    this.interactEl.addEventListener('click', () => this.interactHandler?.());
    this.modalEl.addEventListener('click', (e) => this.onModalClick(e)); // un seul écouteur pour toutes les feuilles
    this.modalEl.addEventListener('keydown', (e) => { if (this.modalMode !== 'journal' || this.journalTab !== 'collection' || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return; e.preventDefault(); this.changeClogPage(e.key === 'ArrowRight' ? 1 : -1); });
    this.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = this.chatInput.value.trim();
      if (!value) return;
      this.chatSend?.(value.slice(0, 140));
      this.chatInput.value = '';
      // Chat en panneau (le ✕ n'est affiché que là) : on rend l'écran au jeu après l'envoi.
      if (this.chatCloseEl.offsetParent) this.closeChat();
    });

    for (const id of ACTION_ORDER) {
      const btn = mount.querySelector<HTMLButtonElement>(`[data-ability="${id}"]`)!;
      this.btns[id] = btn;
      this.cdEls[id] = btn.querySelector<HTMLElement>('.cd')!;
      this.keyEls[id] = btn.querySelector<HTMLElement>('.key')!;
      const act = (): void => { if (id === 'potion') this.opts.onPotion?.(); else input.queueTouchAbility(id); };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        act();
      });
      // Activation sans pointeur (Espace ou Entrée au focus, lecteur d'écran) : `detail` vaut 0.
      btn.addEventListener('click', (e) => { if (e.detail === 0) act(); });
    }
    this.potionQty = this.btns.potion!.querySelector<HTMLElement>('.qty')!;

    this.wireJoystick(mount.querySelector<HTMLElement>('#joystick')!, mount.querySelector<HTMLElement>('#stick')!, input);
  }

  setStatus(text: string, state?: ConnectionState): void {
    this.statusTextEl.textContent = text;
    if (state) this.statusEl.dataset.state = state;
  }

  /** Affiche (ou masque) le bouton « Réessayer » de la pastille de connexion. */
  setRetry(handler: (() => void) | null): void {
    this.retryHandler = handler;
    this.retryEl.hidden = handler === null;
  }

  setFps(fps: number, visible: boolean): void {
    this.fpsEl.hidden = !visible;
    if (visible) this.fpsEl.textContent = `${fps.toFixed(0)} FPS`;
  }

  /** PV du joueur (vérité serveur) ; `hp` peut être 0. XP optionnelle (progression serveur). */
  setVitals(hp: number, maxHp: number, level: number, xp?: number, xpToNext?: number): void {
    const max = Math.max(1, maxHp);
    const pct = Math.max(0, Math.min(100, (hp / max) * 100));
    this.hpFill.style.width = `${pct}%`;
    this.hpFill.dataset.low = hp / max <= 0.3 ? 'true' : 'false';
    this.hpNum.textContent = `${Math.max(0, Math.round(hp))} / ${Math.round(max)}`;
    this.levelEl.textContent = `Niv. ${level}`;
    this.xpNumEl.textContent = xpToNext === 0 ? 'Niveau max' // le serveur envoie 0 au niveau maximal, et seulement là
      : xpToNext && xpToNext > 0 ? `${Math.max(0, Math.round(xp ?? 0))} / ${Math.round(xpToNext)} XP`
        : '';
    if (xpToNext && xpToNext > 0) {
      const pct = Math.max(0, Math.min(100, ((xp ?? 0) / xpToNext) * 100));
      this.xpBar.hidden = false;
      this.xpFill.style.width = `${pct}%`;
      this.xpBar.setAttribute('aria-valuenow', String(Math.round(pct)));
      this.xpBar.setAttribute('aria-valuetext', `${Math.round(xp ?? 0)} XP sur ${Math.round(xpToNext)} avant le niveau suivant`);
    } else {
      this.xpBar.hidden = true;
    }
    const bar = this.mount.querySelector<HTMLElement>('#hud-hpbar');
    if (bar) {
      bar.setAttribute('aria-valuenow', String(Math.round(hp)));
      bar.setAttribute('aria-valuemax', String(Math.round(max)));
      bar.setAttribute('aria-valuetext', `${Math.round(hp)} sur ${Math.round(max)} points de vie`);
    }
  }

  /** Cooldowns restants (ms) par compétence — rafraîchi au maximum ~20 Hz. */
  setCooldowns(remaining: Record<AbilityId, number>): void {
    const now = performance.now();
    if (now - this.lastPaint < 50) return;
    this.lastPaint = now;
    for (const id of ABILITY_ORDER) {
      if (this.paintCd(id, remaining[id], ABILITIES[id].cooldownMs)) this.btns[id]?.setAttribute('aria-disabled', remaining[id] > 0 ? 'true' : 'false');
    }
    this.paintCd('potion', this.potion.wait, this.potion.total);
  }

  /** Voile de délai d'un bouton d'action : hauteur = part restante, secondes dedans. Faux si rien n'a bougé. */
  private paintCd(id: ActionId, remainingMs: number, totalMs: number): boolean {
    const ms = Math.max(0, remainingMs);
    const last = this.lastCd[id];
    // Ne repeint que si ça bouge vraiment (et toujours quand le délai retombe à 0).
    if (ms === 0 ? (last ?? 0) === 0 : last !== undefined && Math.abs(last - ms) < 90) return false;
    this.lastCd[id] = ms;
    const pct = Math.min(100, (ms / (totalMs || 1)) * 100);
    const cd = this.cdEls[id];
    if (cd) {
      cd.style.height = `${pct}%`;
      // Sous le quart de la hauteur, une ligne de chiffres n'y tient plus : retirée plutôt que coupée.
      cd.textContent = ms > 120 && pct >= 25 ? (ms / 1000).toFixed(1) : '';
    }
    return true;
  }

  /**
   * Potion rapide : `count` potions en sac, `waitMs` avant la prochaine (délai commun de `totalMs`).
   * Sans potion ou pendant le délai, le bouton est grisé ; « Utiliser » du sac suit le même délai.
   */
  setPotion(count: number, waitMs: number, totalMs: number): void {
    const wait = Math.max(0, waitMs);
    const sec = Math.ceil(wait / 1000);
    const btn = this.btns.potion!;
    if (count !== this.potion.count) {
      this.potionQty.textContent = `×${count}`;
      btn.setAttribute('aria-label', count > 0 ? `Boire une potion (${count} en sac)` : 'Boire une potion : aucune en sac');
    }
    if (count !== this.potion.count || sec !== this.potion.sec) {
      btn.setAttribute('aria-disabled', String(count === 0 || sec > 0));
      this.paintBagWait(sec);
    }
    this.potion = { count, wait, total: totalMs, sec };
  }

  /** « Utiliser » du sac : seules les potions suivent le délai commun ; la pierre de rappel reste active. */
  private paintBagWait(sec: number): void {
    const items = this.lastJournal?.catalog?.items ?? [];
    for (const b of this.modalEl.querySelectorAll<HTMLElement>('[data-use]')) {
      const id = b.dataset.use;
      const potion = (items.find((i) => i.id === id)?.heal ?? 0) > 0;
      const blocked = potion && sec > 0;
      b.setAttribute('aria-disabled', String(blocked));
      if (b.nextElementSibling) b.nextElementSibling.textContent = blocked ? `Prête dans ${sec} s` : '';
    }
  }

  /** Libellés de touches affichés sur les boutons (mis à jour après remap). */
  setAbilityKeys(labels: Record<AbilityId, string>): void {
    const km = this.input.keymap;
    const all: Record<ActionId, string> = { ...labels, potion: keyLabel(km.potion.slice(0, 1)) };
    for (const id of ACTION_ORDER) {
      const el = this.keyEls[id];
      if (el) el.textContent = all[id] ?? DEFAULT_KEYS[id];
      const label = el?.textContent ?? '';
      // aria-keyshortcuts attend un nom de touche (« Space »), pas le libellé traduit affiché.
      this.btns[id]?.setAttribute('aria-keyshortcuts', label === 'Espace' ? 'Space' : label);
    }
    // Rappel clavier (bureau large) écrit depuis le keymap : il suit les touches réassignées.
    const k = (a: KeyAction): string => escapeText(keyLabel(km[a].slice(0, 1)));
    const acts: Array<[KeyAction, string]> = [['action', 'attaque'], ['skill', 'compétence'], ['dodge', 'esquive'], ['potion', 'potion'], ['interact', 'parler'], ['journal', 'journal'], ['chat', 'chat'], ['map', 'carte']];
    this.mount.querySelector('#hud-hint')!.innerHTML = `${k('forward')} ${k('left')} ${k('back')} ${k('right')}${km.forward.includes('ArrowUp') ? ' / flèches' : ''}`
      + acts.map(([a, label]) => ` · <b>${k(a)}</b> ${label}`).join('') + ' · <b>Échap</b> menu';
  }

  /** Texte flottant à une position écran (px) : dégâts infligés/subis. */
  spawnFloat(x: number, y: number, text: string, kind: FloatKind): void {
    const el = document.createElement('div');
    el.className = 'float';
    el.dataset.kind = kind;
    el.textContent = text;
    // Position projetée parfois hors écran (entité derrière la caméra) : on borne en
    // tenant compte de la largeur du texte (le nombre est centré via translate(-50%)).
    this.floatsEl.appendChild(el);
    const half = el.offsetWidth / 2 + 6;
    const cx = Math.max(half, Math.min(window.innerWidth - half, x));
    const cy = Math.max(16, Math.min(window.innerHeight - 16, y));
    el.style.left = `${cx}px`;
    el.style.top = `${cy}px`;
    el.addEventListener('animationend', () => el.remove(), { once: true });
    // filet de sécurité si l'animation est désactivée (reduced motion / moteur)
    window.setTimeout(() => el.remove(), 1600);
  }

  /**
   * Écran K.O. : `remainingMs` = temps avant réapparition, `null` quand le joueur est vivant.
   * Non interactif (`pointer-events:none`) : le menu et le plein écran restent utilisables.
   * Sous le HUD (z-index 9 < 10) : une feuille ouverte, même à terre, reste lisible par-dessus le voile.
   */
  setDead(remainingMs: number | null): void {
    let el = document.getElementById('hud-ko');
    if (remainingMs === null) {
      el?.remove();
      this.lastKoSec = -1;
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'hud-ko';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'assertive');
      el.style.cssText = 'position:fixed;inset:0;z-index:9;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;background:rgba(30,4,6,.55);color:#fff;font-family:system-ui,sans-serif;text-align:center;pointer-events:none';
      document.body.appendChild(el);
      this.lastKoSec = -1;
    }
    const sec = Math.ceil(Math.max(0, remainingMs) / 1000);
    if (sec === this.lastKoSec) return; // on ne repeint qu'au changement de seconde
    this.lastKoSec = sec;
    el.innerHTML =
      '<div style="font-size:54px;font-weight:800;letter-spacing:4px;color:#ff6b5e">K.O.</div>' +
      `<div style="font-size:18px">Réapparition dans ${sec} s</div>`;
  }

  /**
   * Ajoute une ligne au journal de combat affiché (les plus anciennes sortent).
   * `kind` : coup porté, coup subi, ou critique.
   */
  pushCombatLine(text: string, kind: 'out' | 'in' | 'crit'): void {
    const line = document.createElement('div');
    line.className = 'line';
    line.dataset.kind = kind;
    line.textContent = text;
    this.logEl.appendChild(line);
    while (this.logEl.childElementCount > HUD_LOG_LINES) this.logEl.firstElementChild?.remove();
  }

  /** Flash rouge quand le joueur encaisse. */
  flashHurt(): void {
    this.hurtEl.dataset.on = 'true';
    window.setTimeout(() => { this.hurtEl.dataset.on = 'false'; }, 140);
  }

  // -------------------------------------------------------------------------
  // RPG : or, quêtes, notifications, PNJ, sac, chat
  // -------------------------------------------------------------------------
  setGold(gold: number): void {
    this.gold = Math.max(0, Math.round(gold));
    this.goldEl.textContent = `${this.gold} or`;
  }

  /** Tracker compact des quêtes suivies + pastille sur le bouton Journal. */
  setQuestTracker(entries: TrackedQuest[]): void {
    this.trackerEl.innerHTML = entries.slice(0, 3).map((q) => `
      <div class="tq" data-ready="${q.ready}">
        <b>${escapeText(q.title)}</b>
        ${q.lines.map((l) => `<span>${escapeText(l)}</span>`).join('')}
      </div>`).join('');
    const ready = entries.filter((q) => q.ready).length;
    const active = entries.length;
    this.questBadgeEl.textContent = active > 0 ? String(active) : '';
    this.questBadgeEl.style.background = ready > 0 ? '#e8590c' : '#2e6bff';
    const btn = this.mount.querySelector<HTMLButtonElement>('#btn-quests');
    if (btn) btn.setAttribute('aria-label', active > 0 ? `Journal de quêtes et sac (${active} active(s), ${ready} à rendre)` : 'Journal de quêtes et sac');
  }

  /** Notification éphémère (quête, butin, niveau, erreur). */
  toast(kind: ToastKind, text: string): void {
    // Même message que le dernier encore affiché (« Trop loin… » à chaque appui) : pas de pile de doublons.
    if (this.toastsEl.lastElementChild?.textContent === text) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.dataset.kind = kind;
    el.textContent = text;
    this.toastsEl.appendChild(el);
    while (this.toastsEl.childElementCount > 4) this.toastsEl.firstElementChild?.remove();
    window.setTimeout(() => el.remove(), 5200);
  }

  /**
   * Étiquettes de PNJ toujours visibles par-dessus le décor (maisons, rochers, arbres) : nom, rôle
   * et marqueur de quête. Reconstruit uniquement les entrées nouvelles/disparues ; la position ne
   * fait que bouger le transform (pas de churn DOM).
   */
  setNpcLabels(labels: ReadonlyArray<NpcLabelView>): void {
    const seen = new Set<string>();
    for (const l of labels) {
      seen.add(l.id);
      let n = this.npcLabelEls.get(l.id);
      if (!n) {
        const el = document.createElement('div');
        el.className = 'npc-label';
        const mark = document.createElement('span'); mark.className = 'npc-mark';
        const name = document.createElement('span'); name.className = 'npc-name';
        const role = document.createElement('span'); role.className = 'npc-role';
        el.append(mark, name, role);
        this.npcLabelsEl.appendChild(el);
        n = { el, mark, name, role };
        this.npcLabelEls.set(l.id, n);
      }
      if (n.name.textContent !== l.name) n.name.textContent = l.name;
      if (n.role.textContent !== l.role) n.role.textContent = l.role;
      const mark = l.marker === 'available' ? '!' : l.marker === 'turnin' ? '?' : '';
      if (n.mark.textContent !== mark) n.mark.textContent = mark;
      n.el.dataset.marker = l.marker;
      n.el.dataset.near = String(l.near);
      n.el.style.transform = `translate3d(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    }
    for (const [id, n] of this.npcLabelEls) {
      if (!seen.has(id)) { n.el.remove(); this.npcLabelEls.delete(id); }
    }
  }

  /** Bouton contextuel « Parler à X » (null pour le cacher). */
  setInteract(label: string | null, handler?: () => void): void {
    this.interactHandler = handler ?? null;
    if (label === this.lastInteractLabel) return; // pas de churn DOM à chaque frame
    this.lastInteractLabel = label;
    if (!label) {
      this.interactEl.dataset.on = 'false';
      this.interactEl.textContent = '';
      this.interactEl.removeAttribute('aria-label');
      return;
    }
    this.interactEl.dataset.on = 'true';
    this.interactEl.textContent = label;
    this.interactEl.setAttribute('aria-label', label.replace(/\s*\([^)]*\)$/, ''));
  }

  addChat(name: string, text: string, self: boolean): void {
    // Fil replié dans un panneau fermé (écran étroit ou bas) : pastille de non-lus sur le bouton Chat.
    if (!self && !this.chatFeedEl.offsetParent) this.setUnread(this.unread + 1);
    const line = document.createElement('div');
    line.className = 'chat-line';
    line.dataset.self = String(self);
    const who = document.createElement('b');
    who.textContent = `${name} : `;
    line.appendChild(who);
    line.appendChild(document.createTextNode(text));
    this.chatFeedEl.appendChild(line);
    while (this.chatFeedEl.childElementCount > 30) this.chatFeedEl.firstElementChild?.remove();
    this.chatFeedEl.scrollTop = this.chatFeedEl.scrollHeight; // toujours calé sur le dernier message
  }

  private setUnread(n: number): void {
    this.unread = n;
    this.chatBadgeEl.textContent = n > 9 ? '9+' : n > 0 ? String(n) : '';
    this.chatBtn.setAttribute('aria-label', n > 0 ? `Chat (${n} non lu${n > 1 ? 's' : ''})` : 'Chat');
  }

  bindChat(send: (text: string) => void): void { this.chatSend = send; }

  openChat(): void {
    if (!this.isChatOpen) backOpen(this.backChat);
    this.chatEl.dataset.open = 'true';
    this.setUnread(0);
    this.chatFeedEl.scrollTop = this.chatFeedEl.scrollHeight;
    this.chatInput.focus();
  }
  closeChat(): void {
    backClose(this.backChat);
    this.chatEl.dataset.open = 'false';
    this.chatInput.blur();
  }
  toggleChat(): void {
    if (this.chatEl.dataset.open === 'true') this.closeChat(); else this.openChat();
  }

  get isModalOpen(): boolean { return this.modalMode !== null; }
  get isJournalOpen(): boolean { return this.modalMode === 'journal'; }
  get isNpcOpen(): boolean { return this.modalMode === 'npc'; }
  get isMapOpen(): boolean { return this.modalMode === 'map'; }
  get isHomeOpen(): boolean { return this.modalMode === 'home'; }
  get isChatOpen(): boolean { return this.chatEl.dataset.open === 'true'; }

  /** Bouton « Foyer » contextuel : visible seulement au village. */
  setHomeAvailable(on: boolean): void {
    const btn = this.mount.querySelector<HTMLButtonElement>('#btn-home');
    if (btn && btn.hidden !== !on) btn.hidden = !on;
  }

  openJournal(view: JournalView, handlers: JournalHandlers): void {
    this.modalMode = 'journal';
    this.journalTab = 'quests';
    try { const t = localStorage.getItem('mmo-journal-tab'); this.journalTab = t === 'bag' || t === 'collection' ? t : 'quests'; } catch { /* noop */ }
    this.lastJournal = view;
    this.journalHandlers = handlers;
    this.renderModal();
  }

  refreshJournal(view: JournalView): void {
    this.lastJournal = view;
    if (this.modalMode === 'journal') this.renderModal(true);
  }

  openNpcDialog(view: NpcDialogView, handlers: NpcHandlers): void {
    this.modalMode = 'npc';
    this.lastNpc = view;
    this.npcHandlers = handlers;
    this.renderModal();
  }

  refreshNpcDialog(view: NpcDialogView): void {
    this.lastNpc = view;
    if (this.modalMode === 'npc') this.renderModal(true);
  }

  openMap(data: MapData, live: MapLive): void {
    this.modalMode = 'map';
    this.mapData = data;
    this.mapLive = live;
    this.renderModal();
  }

  openHome(view: HomeSheetView, handlers: HomeHandlers): void {
    this.modalMode = 'home';
    this.lastHome = view;
    this.homeHandlers = handlers;
    this.renderModal();
  }

  refreshHome(view: HomeSheetView): void {
    this.lastHome = view;
    if (this.modalMode === 'home') this.renderModal(true);
  }

  /** Met à jour seulement la couche vivante (joueur, monstres) sans reconstruire la modale. */
  refreshMap(live: MapLive): void {
    this.mapLive = live;
    if (this.modalMode === 'map') this.applyMapLive();
  }

  closeModal(): void {
    this.modalMode = null;
    this.lastJournal = null;
    this.lastNpc = null;
    this.lastHome = null;
    this.mapData = null;
    this.mapLive = null;
    this.modalEl.hidden = true;
    this.modalEl.innerHTML = '';
    backClose(this.backModal);
    this.setInert(false);
    this.modalReturn?.focus({ preventScroll: true });
    this.modalReturn = null;
  }

  /** Le HUD derrière une feuille ouverte sort de l'ordre de tabulation ; statut et notifications restent annoncés. */
  private setInert(on: boolean): void {
    for (const el of this.hudEl.children) {
      if (el !== this.modalEl && el !== this.statusEl && el !== this.toastsEl) (el as HTMLElement).inert = on;
    }
  }

  /**
   * `keep` : rafraîchissement d'une feuille déjà ouverte (un `progress` arrive à chaque monstre tué
   * ou pièce gagnée) : le défilement est conservé. Le focus revient sur le même contrôle s'il existe
   * encore, sinon sur ✕ ; à l'ouverture il part sur ✕ et sera rendu à la fermeture.
   */
  private renderModal(keep = false): void {
    if (!this.modalMode) { this.modalEl.hidden = true; this.modalEl.innerHTML = ''; return; }
    const active = document.activeElement;
    const top = keep ? this.modalEl.querySelector('.body')?.scrollTop ?? 0 : 0;
    const key = active && this.modalEl.contains(active) ? focusKey(active) : '';
    if (this.modalEl.hidden) {
      this.modalReturn = active instanceof HTMLElement ? active : null;
      this.setInert(true);
      backOpen(this.backModal);
    }
    this.modalEl.hidden = false;
    if (this.modalMode === 'journal' && this.lastJournal) {
      this.modalEl.innerHTML = this.journalHtml(this.lastJournal);
      this.paintBagWait(this.potion.sec);
    } else if (this.modalMode === 'npc' && this.lastNpc) this.modalEl.innerHTML = this.npcHtml(this.lastNpc);
    else if (this.modalMode === 'home' && this.lastHome) this.modalEl.innerHTML = this.homeHtml(this.lastHome);
    else if (this.modalMode === 'map' && this.mapData) {
      this.modalEl.innerHTML = this.mapHtml(this.mapData);
      this.applyMapLive();
    }
    const body = this.modalEl.querySelector<HTMLElement>('.body');
    if (body) body.scrollTop = top;
    ((key && this.modalEl.querySelector<HTMLElement>(key)) || this.modalEl.querySelector<HTMLElement>('.close'))?.focus({ preventScroll: true });
  }

  private applyMapLive(): void {
    if (!this.mapData || !this.mapLive) return;
    const layer = this.modalEl.querySelector('[data-map-live]');
    if (layer) {
      const mobs = this.mapLive.mobs.map((m) => {
        const [x, y] = mapPos(m.x, m.z);
        return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="1.1" class="map-mob"/>`;
      }).join('');
      const [px, py] = mapPos(this.mapLive.player.x, this.mapLive.player.z);
      layer.innerHTML = `${mobs}<circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="2.2" class="map-player"/>`;
    }
    const zid = this.mapData.zones.find((z) => pointInPolygon(this.mapLive!.player.x, this.mapLive!.player.z, z.poly))?.id ?? null;
    for (const el of this.modalEl.querySelectorAll('[data-zone-id]')) {
      el.setAttribute('data-current', String(el.getAttribute('data-zone-id') === zid));
    }
    const where = this.modalEl.querySelector('[data-map-where]');
    if (where) where.textContent = mapWhere(this.mapData, this.mapLive);
  }

  private mapHtml(d: MapData): string {
    const unlocked = new Set(d.unlocked);
    const waypoints = new Set(d.waypoints);
    const zones = [...d.zones].sort((a, b) => a.levelMin - b.levelMin);
    const { view, labels } = mapLayout(zones, d.safeRadius, d.npcs);
    const zonePaths = zones.map((z, i) => {
      const locked = !unlocked.has(z.id);
      return `<path d="${polyPath(z.poly)}" class="map-zone" data-style="${i % 4}" data-zone-id="${escapeText(z.id)}" data-locked="${locked}"><title>${escapeText(z.name)} · niv. ${z.levelMin}–${z.levelMax}${locked ? ' (verrouillée)' : ''}</title></path>`;
    }).join('');
    // Étiquettes en HTML par-dessus le dessin, placées en pourcentage du cadre : leur texte reste à
    // 12 et 11 px quel que soit le cadrage (dans le SVG il rétrécirait avec chaque zone ajoutée).
    const tag = (x: number, y: number, html: string): string =>
      `<span class="map-tag" style="left:${(((x - view.x) / view.size) * 100).toFixed(2)}%;top:${(((y - view.y) / view.size) * 100).toFixed(2)}%">${html}</span>`;
    const tags = zones.map((z, i) =>
      tag(labels[i].x, labels[i].y, `<b>${escapeText(z.name)}</b>${unlocked.has(z.id) ? '' : '🔒 '}<span class="lv">niv. ${z.levelMin}–${z.levelMax}</span>`)).join('')
      + tag(0, -d.safeRadius - 4, 'Village');
    const npcs = d.npcs.map((n) => {
      const [x, y] = mapPos(n.x, n.z);
      return `<path d="M${x} ${y - 2.4}L${x + 2.4} ${y}L${x} ${y + 2.4}L${x - 2.4} ${y}Z" class="map-npc"><title>${escapeText(n.name)} · ${escapeText(n.where)}</title></path>`;
    }).join('');
    // Waypoints : pastille au centre de CHAQUE zone — grise verrouillée (exploration < 50 %),
    // dorée cliquable quand le waypoint est ouvert. Le joueur voit la mécanique dès la première carte.
    const wps = zones.map((z) => {
      const [x, y] = mapPos(...zoneCenter(z.poly));
      const open = waypoints.has(z.id);
      const title = open
        ? `Waypoint · ${z.name} — clic pour téléporter`
        : `Waypoint verrouillé · ${z.name} : explore la zone à 50 %`;
      return open
        ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.4" class="map-waypoint" data-waypoint="${escapeText(z.id)}"><title>${escapeText(title)}</title></circle>`
        : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2" class="map-waypoint" data-locked="true"><title>${escapeText(title)}</title></circle>`;
    }).join('');
    const zoneName = (id: string): string => zones.find((z) => z.id === id)?.name ?? id;
    const passages = SHORTCUTS.flatMap((sc) => ([0, 1] as const).map((at) => {
      const here = at === 0 ? sc.a : sc.b, [x, y] = mapPos(here.x, here.z), other = shortcutOther(sc, at);
      const open = unlocked.has(other.zone), aria = `Passage vers ${zoneName(other.zone)} — ${open ? 'ouvert' : 'verrouillé'}`;
      return `<g class="map-shortcut" role="img" aria-label="${escapeText(aria)}" data-shortcut="${escapeText(sc.id)}" data-locked="${!open}">`
        + `<path class="map-shortcut-mark" d="M${x.toFixed(1)} ${(y - 1.8).toFixed(1)}L${(x + 1.8).toFixed(1)} ${y.toFixed(1)}L${x.toFixed(1)} ${(y + 1.8).toFixed(1)}L${(x - 1.8).toFixed(1)} ${y.toFixed(1)}Z"/>`
        + `<text class="map-shortcut-text" x="${(x + 2.5).toFixed(1)}" y="${(y + 1).toFixed(1)}">${escapeText(sc.name)}</text><title>${escapeText(aria)}</title></g>`;
    })).join('');
    const levels = zones.map((z) => z.levelMin);
    const maxLevel = Math.max(...zones.map((z) => z.levelMax));
    const svg = `
      <svg class="map-svg" viewBox="${view.x.toFixed(1)} ${view.y.toFixed(1)} ${view.size.toFixed(1)} ${view.size.toFixed(1)}" role="img" aria-label="Carte du monde, le nord en haut : le village, les zones de chasse en couleur autour, les habitants en losange, les monstres proches de vous en rouge, les waypoints (dorés ouverts, gris verrouillés), les passages de terrain (verts ouverts, gris verrouillés), et vous en blanc.">
        <defs>
          <pattern id="map-locked" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
            <rect width="7" height="7" fill="rgba(14,20,38,.72)"/>
            <line x1="0" y1="0" x2="0" y2="7" stroke="rgba(255,255,255,.2)" stroke-width="2.4"/>
          </pattern>
        </defs>
        <rect x="${-d.worldRadius}" y="${-d.worldRadius}" width="${2 * d.worldRadius}" height="${2 * d.worldRadius}" class="map-world"/>
        ${zonePaths}
        <path d="${circlePath(d.safeRadius)}" class="map-village"/>
        ${npcs}
        ${wps}
        ${passages}
        <g data-map-live></g>
      </svg>`;
    const zoneList = zones.map((z) => {
      const locked = !unlocked.has(z.id);
      const wp = waypoints.has(z.id);
      const parent = z.from ? zones.find((p) => p.id === z.from) : undefined;
      const mobs = (z.mobs ?? []).map((m) => `${escapeText(m.name)} · niv. ${m.level}`).join(', ');
      const quests = d.quests.filter((q) => q.zone === z.id);
      return `
        <li data-zone-card data-zone-id="${escapeText(z.id)}" data-locked="${locked}">
          <div class="map-zone-head"><b>${escapeText(z.name)}</b><span class="map-badge">niv. ${z.levelMin}–${z.levelMax}</span></div>
          <p class="map-note">${escapeText(z.description)}</p>
          <p class="map-note"><span class="map-k">Monstres</span> ${escapeText(mobs || 'aucun')}</p>
          <p class="map-note"><span class="map-k">Quêtes</span> ${escapeText(quests.map((q) => q.title).join(' · ') || 'aucune')}</p>
          ${locked ? `<p class="map-lock">🔒 À débloquer : explore <b>${escapeText(parent?.name ?? z.from ?? 'la zone précédente')}</b> à 50 %.</p>` : wp
            ? `<p class="map-note"><button type="button" class="btn primary" data-waypoint="${escapeText(z.id)}">Se téléporter au centre de ${escapeText(z.name)}</button></p>`
            : `<p class="map-note"><span class="map-k">Waypoint</span> explore cette zone à 50 % pour le débloquer.</p>`}
        </li>`;
    }).join('');
    const npcList = d.npcs.map((n) => `<li><b>${escapeText(n.name)}</b> · ${escapeText(n.where)}</li>`).join('');
    return `
      <div class="sheet map-sheet" role="dialog" aria-modal="true" aria-label="Carte du monde">
        <header>
          <div class="map-title"><h2>Carte du monde</h2><span class="sub">${zones.length} zones · niveaux ${Math.min(...levels)} à ${maxLevel}</span></div>
          <button type="button" class="close" aria-label="Fermer">✕</button>
        </header>
        <div class="body">
          <div class="map-fig">${svg}<div aria-hidden="true">${tags}<span class="map-north">N</span></div></div>
          <p class="map-where" data-map-where aria-live="polite"></p>
          <p class="map-legend"><span>◆ habitants</span><span>● monstres proches</span><span>◉ vous</span><span>▨ zone verrouillée</span><span>✦ waypoint ouvert (clic pour téléporter)</span><span>○ waypoint verrouillé (explore la zone à 50 %)</span><span>◇ passage de terrain (ouvert / verrouillé)</span><span>50 % d'exploration ouvre la zone suivante</span></p>
          <h3>Zones de chasse</h3>
          <ul class="map-list map-zones">${zoneList}</ul>
          <h3>Repères</h3>
          <ul class="map-list">${npcList}</ul>
        </div>
      </div>`;
  }

  /** Carte de la prime de chasse de Rowan : état lisible, récompense, lieu et boutons larges. */
  private bountyHtml(b: BountyCardView, actions: boolean): string {
    const btns: string[] = [];
    if (actions && !b.accepted) btns.push(`<button type="button" class="btn primary" data-bounty="accept">Accepter la prime</button>`);
    if (actions && b.accepted && b.ready) btns.push(`<button type="button" class="btn primary" data-bounty="turnin">Rendre la prime</button>`);
    if (actions && b.accepted) btns.push(`<button type="button" class="btn" data-bounty="abandon" data-confirm="Confirmer l'abandon">Abandonner la prime</button>`);
    const state = b.accepted
      ? (b.ready ? `Prime terminée : ${actions ? 'ta récompense t’attend.' : 'retourne voir Rowan pour toucher la récompense.'}` : `Progression : ${b.progress}/${b.count} · reste ${Math.max(0, b.count - b.progress)}.`)
      : 'Rowan te propose cette chasse.';
    const wait = !b.accepted && b.waitS > 0 ? `<p class="section-note">Nouvelle prime disponible dans ${b.waitS} s.</p>` : '';
    return `
      <article class="qcard" data-ready="${b.ready}">
        <h3>Prime de chasse · ${escapeText(b.label)}</h3>
        <p>${escapeText(state)}</p>
        <div class="obj" data-done="${b.ready}"><span>${escapeText(b.label)}</span><span>${b.progress}/${b.count}</span></div>
        <div class="reward">Récompense : ${b.xp} XP · ${b.gold} or</div>
        <p>Lieu : ${escapeText(b.zoneName)}</p>${wait}
        ${btns.length ? `<div class="actions">${btns.join('')}</div>` : ''}
      </article>`;
  }

  private questCardHtml(q: QuestFullView, action: 'accept' | 'turnin' | 'abandon' | null, acceptLabel = 'Accepter la quête'): string {
    const objectives = q.objectives.map((o) => `
      <div class="obj" data-done="${o.have >= o.need}"><span>${escapeText(o.label)}</span><span>${o.have}/${o.need}</span></div>`).join('');
    const btn = action === 'accept'
      ? `<button type="button" class="btn primary" data-accept="${escapeText(q.id)}">${acceptLabel}</button>`
      : action === 'turnin'
        ? `<button type="button" class="btn primary" data-turnin="${escapeText(q.id)}">Remettre la quête</button>`
        : action === 'abandon'
          ? `<button type="button" class="btn" data-abandon="${escapeText(q.id)}" data-confirm="Confirmer l'abandon">Abandonner</button>`
          : '';
    return `
      <article class="qcard" data-ready="${q.ready}">
        <h3>${escapeText(q.title)}</h3>
        <p>${escapeText(q.summary)}</p>
        ${q.note ? `<p>${escapeText(q.note)}</p>` : ''}
        ${objectives}
        <div class="reward">Récompense : ${escapeText(q.rewards)}</div>
        ${q.giverName ? `<p>Donneur : ${escapeText(q.giverName)} · À rendre à : ${escapeText(q.turnInName)}</p>` : ''}
        ${btn ? `<div class="actions">${btn}</div>` : ''}
      </article>`;
  }

  private journalHtml(v: JournalView): string {
    const quests = this.journalTab === 'quests'
      ? `<div class="empty">Aucune quête active. Parle aux habitants du village (bouton « Parler »).</div>`
      : '';
    const questBody = (v.bounty?.accepted ? this.bountyHtml(v.bounty, false) : '')
      + (v.active.length > 0 ? v.active.map((q) => this.questCardHtml(q, 'abandon')).join('') : quests);
    const completed = v.completed.length > 0
      ? `<h3 class="section-title">Quêtes terminées</h3>` + v.completed.map((q) => `
        <div class="qcard"><h3>✓ ${escapeText(q.title)}</h3><p>${escapeText(q.summary)}</p></div>`).join('')
      : '';
    const bag = v.items.length > 0
      ? v.items.map((it) => `
        <div class="inv-item">
          <span class="ico" aria-hidden="true">${escapeText(it.icon)}</span>
          <div class="txt"><b>${escapeText(it.name)} ×${it.count}</b><small>${escapeText(it.description)}</small></div>
          ${it.usable ? `<div class="act"><button type="button" class="btn primary" data-use="${escapeText(it.id)}">Utiliser</button><small class="why"></small></div>` : ''}
        </div>`).join('')
      : '<div class="empty">Sac vide. Les sangliers lâchent parfois des défenses et des potions.</div>';
    return `
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Journal de quêtes et sac">
        <header><h2>Journal <span class="sub">${v.gold} or</span></h2><button type="button" class="close" aria-label="Fermer">✕</button></header>
        <div class="tabs">
          <button type="button" data-jtab="quests" aria-pressed="${this.journalTab === 'quests'}">Quêtes (${v.active.length})</button>
          <button type="button" data-jtab="bag" aria-pressed="${this.journalTab === 'bag'}">Sac (${v.items.length})</button>
          <button type="button" data-jtab="collection" aria-pressed="${this.journalTab === 'collection'}">Collection (${v.clog?.discovered ?? 0}/${v.clog?.entries ?? 0})</button>
        </div>
        <div class="body">${this.journalTab === 'quests' ? questBody + completed : this.journalTab === 'bag' ? bag : this.collectionHtml(v)}</div>
      </div>`;
  }

  private changeClogPage(d: number): void { const n = this.lastJournal?.catalog?.zones.length ?? 0; this.clogPage = Math.max(0, Math.min(Math.max(0, n - 1), this.clogPage + d)); if (this.modalMode === 'journal') this.renderModal(true); }
  private collectionHtml(v: JournalView): string {
    const log = v.clog, cat = v.catalog;
    if (!log || !cat) return '<div class="empty">Collection indisponible : reconnecte-toi pour charger le journal.</div>';
    const zones = cat.zones, zi = Math.max(0, Math.min(zones.length - 1, this.clogPage)), zone = zones[zi];
    if (!zone) return '<div class="empty">Aucune zone.</div>';
    const tabs = `<div class="tabs clog-tabs" role="tablist" aria-label="Sections de la collection">${([['bestiary', 'Bestiaire'], ['collection', 'Collection'], ['exploration', 'Exploration']] as const).map(([k, l]) => `<button type="button" role="tab" data-clog-tab="${k}" aria-selected="${this.clogTab === k}" aria-pressed="${this.clogTab === k}">${l}</button>`).join('')}</div>`;
    const mobs = zone.mobs.map((zm) => {
      const b = log.bestiary[zm.type], m = cat.mobs.find((x) => x.type === zm.type), seen = b?.seen === true;
      const rare = m?.elite ? 'élite' : zm.level >= zone.levelMin + 2 ? 'rare' : 'commun', ico = m?.elite ? '★' : rare === 'rare' ? '◆' : '●';
      const loots = b?.loots ?? [], detail = seen ? `Niv. ${zm.level} · ${rare}${m ? ` · PV ${m.maxHp}` : ''}${loots.length ? ` · Butins : ${loots.map((id) => escapeText(cat.items.find((i) => i.id === id)?.name ?? id)).join(', ')}` : ' · Aucun butin découvert'}` : `Niv. ${zm.level} · ${rare} · À découvrir`;
      const label = seen ? `${zm.name}, ${rare}, vaincu ${b.kills} fois${loots.length ? `, butins : ${loots.join(', ')}` : ''}` : `${zm.name}, ${rare}, non découvert`;
      return `<li class="inv-item clog-entry" aria-label="${escapeText(label)}"><span class="ico" aria-hidden="true">${ico}</span><div class="txt"><b>${escapeText(seen ? zm.name : '???')}${seen ? ` ×${b.kills}` : ''}</b><small>${escapeText(detail)}</small></div></li>`;
    }).join('');
    const seenCount = zone.mobs.filter((zm) => log.bestiary[zm.type]?.seen).length;
    const zItems = log.zoneItems[zone.id] ?? [], foundItems = zItems.filter((id) => log.collection.includes(id)).length;
    const items = zItems.map((id) => {
      const it = cat.items.find((x) => x.id === id), has = log.collection.includes(id), gear = /^(arme|armure)-/.test(id);
      const name = it?.name ?? (gear ? `${id.startsWith('arme') ? 'Arme' : 'Armure'} palier ${id.slice(-1)}` : id), icon = it?.icon ?? (id.startsWith('arme') ? '⚔️' : '🛡️');
      return `<li class="inv-item clog-entry" aria-label="${escapeText(`${name}, ${has ? 'trouvé' : 'non trouvé'}`)}"><span class="ico" aria-hidden="true">${icon}</span><div class="txt"><b>${escapeText(has ? name : '???')}</b><small>${has ? 'Objet unique découvert' : 'À découvrir'}</small></div><span class="clog-count">${has ? '✓' : '—'}</span></li>`;
    }).join('');
    const pct = Math.round(log.exploration[zone.id] ?? 0), zNpcs = cat.npcs.filter((n) => n.zone === zone.id || (zone.id === 'lisiere' && !n.zone));
    const metNpcs = zNpcs.filter((n) => log.npcs.includes(n.id)).length;
    const npcs = zNpcs.map((n) => {
      const met = log.npcs.includes(n.id);
      return `<li class="inv-item clog-entry" aria-label="${escapeText(`${n.name}, ${met ? 'rencontré' : 'non rencontré'}`)}"><span class="ico" aria-hidden="true">${met ? '👤' : '?'}</span><div class="txt"><b>${escapeText(met ? n.name : '???')}</b><small>${escapeText(met ? n.role : 'PNJ à rencontrer')}</small></div></li>`;
    }).join('');
    const zname = escapeText(zone.name.split(' ')[0]);
    const tiers = [25, 50, 75, 100].map((t) => `<span class="clog-tier" data-done="${log.rewards.includes(`${zone.id}:${t}`)}">${t} %</span>`).join('');
    const body = this.clogTab === 'bestiary'
      ? `<section role="group" aria-label="${bestiaryAria(zone.name, seenCount, zone.mobs.length)}"><h3 class="section-title">Bestiaire · ${escapeText(zone.name)} (${seenCount}/${zone.mobs.length})</h3><ul class="clog-list">${mobs || '<li class="empty">Aucun monstre.</li>'}</ul></section>`
      : this.clogTab === 'collection'
        ? `<section role="group" aria-label="Collection ${zname}, ${foundItems} sur ${zItems.length} objets uniques trouvés"><h3 class="section-title">Objets uniques · ${escapeText(zone.name)} (${foundItems}/${zItems.length})</h3><ul class="clog-list">${items || '<li class="empty">Aucun objet référencé.</li>'}</ul></section>`
        : `<section role="group" aria-label="Exploration ${zname}, ${pct} % découverte, ${metNpcs} sur ${zNpcs.length} PNJ rencontrés"><h3 class="section-title">Exploration · ${escapeText(zone.name)}</h3><p class="reward">${pct} % de la zone découverte · ${metNpcs}/${zNpcs.length} PNJ rencontrés</p><ul class="clog-list">${npcs}</ul></section>`;
    const herb = v.herbarium ? `<section class="qcard" aria-label="Herbier ${v.herbarium.found} sur 6 fleurs"><h3 class="section-title">Herbier · ${v.herbarium.found}/6${v.herbarium.found === 6 ? ' 🏅' : ''}</h3><ul class="clog-list">${v.herbarium.entries.map((e) => `<li class="inv-item clog-entry"><span class="ico" aria-hidden="true">${e.found ? e.icon : '?'}</span><div class="txt"><b>${escapeText(e.found ? e.name : '???')}</b><small>${e.found ? 'Fleur de l’Herbier' : 'À récolter au jardin'}</small></div><span class="clog-count">${e.found ? '✓' : '—'}</span></li>`).join('')}</ul></section>` : '';
    return `${tabs}${herb}<div class="clog-head"><b>${escapeText(zone.name)}</b> <span class="sub">${escapeText(zone.description)}</span></div><p class="clog-pager"><button type="button" class="btn" data-clog-page="-1" aria-label="Zone précédente"${zi === 0 ? ' aria-disabled="true"' : ''}>←</button> Zone ${zi + 1} / ${zones.length} <button type="button" class="btn" data-clog-page="1" aria-label="Zone suivante"${zi === zones.length - 1 ? ' aria-disabled="true"' : ''}>→</button></p><p class="clog-rewards">Complétion ${tiers}</p>${body}${log.medallion ? '<p class="reward">🏅 Médaillon du naturaliste — 6 zones complètes à 100 %.</p>' : ''}${log.titles.length ? `<p class="section-note">Titre : ${escapeText(log.titles.at(-1)!)}</p>` : ''}`;
  }
  private gardenHtml(g: GardenNpcView): string {
    const rows = g.seeds.map((s) => {
      const detail = s.unlocked ? `Graines en sac : ${s.have}${s.planted ? ` · ${s.ready ? 'prête à récolter' : 'pousse encore'}` : ''}` : s.basket.map((b) => `${b.name} ${b.have}/${b.need}`).join(' · ');
      const act = s.unlocked
        ? `<button type="button" class="btn buy" data-buy="${s.seed}" aria-disabled="${!s.canBuy}" aria-label="Acheter ${escapeText(s.name)} pour ${s.price} or">Acheter · ${s.price} or</button><button type="button" class="btn primary" data-plant="${s.id}" aria-disabled="${!s.canPlant}" aria-label="Planter ${escapeText(s.name)}">Planter</button>`
        : `<button type="button" class="btn" data-unlock="${s.id}" aria-disabled="${!s.canUnlock}" aria-label="Débloquer ${escapeText(s.name)} avec le panier">Échanger le panier</button>`;
      return `<div class="inv-item"><span class="ico" aria-hidden="true">${s.icon}</span><div class="txt"><b>${escapeText(s.name)}${s.planted ? ` · ${s.ready ? 'prête à récolter' : 'pousse encore'}` : ''}</b><small>${escapeText(detail)}</small></div><div class="act">${act}</div></div>`;
    }).join('');
    return `<h3 class="section-title">Jardin · Herbier ${g.herbarium}/6${g.herbarium === 6 ? ' 🏅' : ''}</h3><p class="section-note">Parcelle : <b>${escapeText(g.plot)}</b>${g.resetIn ? ` · prochain minuit UTC dans ${escapeText(g.resetIn)}` : ''}</p>${g.seeds.some((x) => x.planted) ? `<div class="actions"><button type="button" class="btn primary" data-harvest aria-disabled="${!g.ready}" aria-label="Récolter la parcelle">${g.ready ? 'Récolter' : 'Pas encore prête'}</button></div>` : ''}${rows}`;
  }
  /** Feuille Foyer : pièces puis meubles, coût possédé / requis et raison de refus explicite. */
  private homeHtml(v: HomeSheetView): string {
    const card = (e: HomeEntryView): string => {
      const mats = e.mats.map((m) => `<div class="obj" data-done="${m.have >= m.count}"><span>${escapeText(m.name)}</span><span>${m.have}/${m.count}</span></div>`).join('');
      const action = e.owned
        ? '<span class="reward">✓ Construit</span>'
        : `<button type="button" class="btn primary" data-build="${escapeText(e.id)}" aria-disabled="${e.why !== ''}" aria-label="Construire ${escapeText(e.name)}${e.why ? ` — ${escapeText(e.why)}` : ''}">Construire</button>${e.why ? `<small class="why">${escapeText(e.why)}</small>` : ''}`;
      return `
        <article class="qcard" data-owned="${e.owned}">
          <h3>${escapeText(e.icon)} ${escapeText(e.name)}${e.owned ? ' ✓' : ''}</h3>
          <p>${escapeText(e.description)}</p>
          <div class="obj" data-done="${e.owned || v.gold >= e.gold}"><span>Or</span><span>${v.gold}/${e.gold}</span></div>
          ${mats}
          ${e.collection !== undefined ? `<div class="obj" data-done="${v.discovered >= e.collection}"><span>Découvertes de collection</span><span>${v.discovered}/${e.collection}</span></div>` : ''}
          <div class="actions">${action}</div>
        </article>`;
    };
    return `
      <div class="sheet home-sheet" role="dialog" aria-modal="true" aria-label="Foyer personnel">
        <header><h2>Foyer <span class="sub">${v.gold} or · niveau ${v.level}</span></h2><button type="button" class="close" aria-label="Fermer">✕</button></header>
        <div class="body">
          <p class="section-note">Aménage ton foyer à Clairière-du-Vent avec ton or et le butin des zones. Purement décoratif : aucun bonus de combat. Trophées : ${v.counts.elites} élite(s) vaincue(s) · ${v.counts.quests} quête(s) rendue(s) · ${v.counts.zones} zone(s) explorée(s) · ${v.discovered} découverte(s) de collection.</p>
          <section aria-label="Pièces du foyer"><h3 class="section-title">Pièces (${v.rooms.filter((r) => r.owned).length}/${v.rooms.length})</h3>${v.rooms.map(card).join('')}</section>
          <section aria-label="Meubles et trophées"><h3 class="section-title">Meubles et trophées (${v.furniture.filter((f) => f.owned).length}/${v.furniture.length})</h3>${v.furniture.map(card).join('')}</section>
        </div>
      </div>`;
  }

  private npcHtml(v: NpcDialogView): string {
    const turnIns = v.turnIns.map((q) => this.questCardHtml(q, 'turnin')).join('');
    const offers = v.offers.map((q) => this.questCardHtml(q, 'accept')).join('');
    const ongoing = v.inProgress.map((q) => this.questCardHtml(q, null)).join('');
    const shop = v.shop.length > 0
      ? `<h3 class="section-title">Boutique</h3>` + v.shop.map((s) => {
        // Trop cher : le bouton reste atteignable au clavier (aria-disabled) et dit pourquoi, en clair.
        const why = s.canAfford ? '' : `Il te manque ${Math.max(1, s.price - this.gold)} or`;
        return `
        <div class="inv-item">
          <span class="ico" aria-hidden="true">${escapeText(s.icon ?? '🧪')}</span>
          <div class="txt"><b>${escapeText(s.name)}</b><small>${escapeText(s.description)}</small></div>
          <div class="act">
            <button type="button" class="btn buy" data-buy="${escapeText(s.item)}" aria-disabled="${!s.canAfford}" aria-label="Acheter ${escapeText(s.name)} pour ${s.price} or${why ? ` — ${why.toLowerCase()}` : ''}">Acheter · ${s.price} or</button>
            ${why ? `<small class="why">${why}</small>` : ''}
          </div>
        </div>`;
      }).join('')
      : '';
    const resale = v.shop.length > 0
      ? `<h3 class="section-title">Revente</h3>` + (v.sell.map((s) => `
        <div class="inv-item">
          <span class="ico" aria-hidden="true">${escapeText(s.icon)}</span>
          <div class="txt"><b>${escapeText(s.name)} ×${s.count}</b><small>Rachat : ${s.price} or pièce</small></div>
          <div class="act">
            <button type="button" class="btn" data-sell="${escapeText(s.item)}" data-count="1" aria-label="Vendre 1 ${escapeText(s.name)} pour ${s.price} or">Vendre 1</button>
            ${s.count > 1 ? `<button type="button" class="btn" data-sell="${escapeText(s.item)}" data-count="${s.count}" data-confirm="Confirmer" aria-label="Tout vendre : ${s.count} × ${escapeText(s.name)} pour ${s.count * s.price} or">Tout vendre (${s.count})</button>` : ''}
          </div>
        </div>`).join('') || '<div class="empty">Rien à revendre : le butin des monstres se revend ici.</div>')
      : '';
    const forge = v.forge ? `<h3 class="section-title">Forge</h3>` + v.forge.map((f) => this.forgeHtml(f)).join('') : '';
    // shortcut: délai figé à l'ouverture (re-rendu à chaque `progress`) ; un minuteur s'il doit défiler feuille ouverte.
    const contracts = v.contracts
      ? `<h3 class="section-title">Contrats du jour</h3><p class="section-note">Nouveaux contrats dans ${v.contracts.resetIn}.</p>`
        + (v.contracts.offers.map((q) => this.questCardHtml(q, 'accept', 'Accepter le contrat')).join('') || '<div class="empty">Aucun contrat à prendre aujourd\'hui.</div>')
      : '';
    const bounty = v.bounty ? `<h3 class="section-title">Prime de chasse</h3>${this.bountyHtml(v.bounty, true)}` : '';
    const garden = v.garden ? this.gardenHtml(v.garden) : '';
    const all = turnIns + offers + bounty + contracts + garden + ongoing + shop + resale + forge;
    return `
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Dialogue avec ${escapeText(v.npc.name)}">
        <header><h2>${escapeText(v.npc.name)} <span class="sub">${escapeText(v.npc.role)} · ${this.gold} or</span></h2><button type="button" class="close" aria-label="Fermer">✕</button></header>
        <div class="body">
          <p>« ${escapeText(v.greeting)} »</p>
          ${all || '<div class="empty">Rien à faire ici pour le moment.</div>'}
        </div>
      </div>`;
  }

  /** Carte d'un emplacement chez la forgeronne : palier actuel, suivant, coût possédé / requis, « Améliorer ». */
  private forgeHtml(f: ForgeSlotView): string {
    const tier = (t: GearTierView): string => `${escapeText(t.name)} · ${gearBonus(f.slot, t.bonus)}`;
    const body = !f.next
      ? `<p>Palier maximal${f.current ? ` : ${tier(f.current)}` : ''}</p>`
      : `<p>Actuelle : ${f.current ? tier(f.current) : 'aucune'}</p>
        <p>Suivante : ${tier(f.next)}</p>
        ${f.cost.map((c) => `<div class="obj" data-done="${c.have >= c.need}"><span>${escapeText(c.label)}</span><span>${c.have}/${c.need}</span></div>`).join('')}
        <div class="actions">
          <button type="button" class="btn primary" data-upgrade="${f.slot}" aria-disabled="${f.why !== ''}" aria-label="Améliorer ${f.slot === 'weapon' ? 'l\'arme' : 'l\'armure'} : ${escapeText(f.next.name)}${f.why ? ` — ${escapeText(f.why)}` : ''}">Améliorer</button>
          ${f.why ? `<small class="why">${escapeText(f.why)}</small>` : ''}
        </div>`;
    return `
      <article class="qcard">
        <h3>${f.slot === 'weapon' ? 'Arme' : 'Armure'} · palier ${f.tier} sur ${f.max}</h3>
        ${body}
      </article>`;
  }

  /** Clics d'une feuille, délégués : fond et ✕ ferment, les boutons data-* agissent. */
  private onModalClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    if (t === this.modalEl || t.closest('.close')) { this.closeModal(); return; }
    // Waypoint (icône dorée de la carte ou bouton « Se téléporter ») : téléport puis fermeture de la carte.
    const wp = t.closest<HTMLElement>('[data-waypoint]');
    if (wp?.dataset.waypoint) { this.opts.onWaypoint?.(wp.dataset.waypoint); this.closeModal(); return; }
    const b = t.closest<HTMLButtonElement>('button');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    const d = b.dataset;
    // Confirmation par second appui (data-confirm) : le premier arme le bouton et change son libellé 4 s.
    if (d.confirm && d.armed !== 'true') {
      const label = b.textContent;
      const aria = b.getAttribute('aria-label'); // sinon le lecteur d'écran n'entend pas que le bouton attend un second appui
      d.armed = 'true';
      b.textContent = d.confirm;
      if (aria) b.setAttribute('aria-label', `${d.confirm} : ${aria}`);
      window.setTimeout(() => { d.armed = 'false'; b.textContent = label; if (aria) b.setAttribute('aria-label', aria); }, 4000);
      return;
    }
    if (d.jtab) { this.journalTab = d.jtab === 'collection' ? 'collection' : d.jtab === 'bag' ? 'bag' : 'quests'; try { localStorage.setItem('mmo-journal-tab', this.journalTab); } catch { /* noop */ } this.renderModal(); }
    else if (d.clogTab === 'bestiary' || d.clogTab === 'collection' || d.clogTab === 'exploration') { this.clogTab = d.clogTab; this.renderModal(true); }
    else if (d.clogPage) this.changeClogPage(Number(d.clogPage) || 0);
    else if (d.abandon) this.journalHandlers?.onAbandon(d.abandon);
    else if (d.use) this.journalHandlers?.onUse(d.use);
    else if (d.bounty === 'accept' || d.bounty === 'turnin' || d.bounty === 'abandon') this.npcHandlers?.onBounty(d.bounty);
    else if (d.accept) this.npcHandlers?.onAccept(d.accept);
    else if (d.turnin) this.npcHandlers?.onTurnIn(d.turnin);
    else if (d.buy) this.npcHandlers?.onBuy(d.buy);
    else if (d.sell) this.npcHandlers?.onSell(d.sell, Number(d.count) || 1);
    else if (d.upgrade === 'weapon' || d.upgrade === 'armor') this.npcHandlers?.onUpgrade(d.upgrade);
    else if (d.plant) this.npcHandlers?.onPlant(d.plant);
    else if (d.harvest !== undefined) this.npcHandlers?.onHarvest();
    else if (d.unlock) this.npcHandlers?.onUnlock(d.unlock);
    else if (d.build) this.homeHandlers?.onBuild(d.build);
  }

  dispose(): void {
    this.npcLabelEls.clear();
    this.closeModal();
    document.getElementById('hud-boss')?.remove();
    this.mount.innerHTML = '';
  }

  /** Affichage de la durée windup du boss dans le HUD.
   * Affiche un compte à rebours "Attaque dans X ms" quand windupIn > 0.
   * Le serveur envoie windupIn (ms restantes, insensible au décalage d'horloge) ;
   * le compteur diminue au rythme des ticks serveur (~20 Hz / 50 ms).
   * L'indicateur disparaît quand le windup se termine (windupIn absent ou 0).
   */
  setBoss(b: { name: string; hp: number; maxHp: number; level: number; tier: number; marker: string; windupIn?: number; windup?: boolean } | null): void {
    let el = document.getElementById('hud-boss');
    if (!b) { el?.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'hud-boss'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
    const pct = Math.max(0, Math.min(100, Math.round((b.hp / b.maxHp) * 100)));
    const windupIn = b.windupIn !== undefined && b.windupIn > 0 ? Math.max(0, Math.round(b.windupIn)) : 0;
    // Couleur d'urgence (info non portée uniquement par la couleur : le texte reste explicite).
    const windupColor = windupIn > 1500 ? '#2f9e44' : windupIn > 500 ? '#f08c00' : '#e8590c';
    const windupBg = windupIn > 1500 ? '#163b22' : windupIn > 500 ? '#3a2a08' : '#5a1a06';
    el.innerHTML =
      `<div class="boss-name">${b.marker} <strong>${escapeText(b.name)}</strong> · Niv. ${b.level} · Tier ${b.tier}</div>` +
      `<div class="boss-bar" role="progressbar" aria-label="PV boss" aria-valuenow="${b.hp}" aria-valuemin="0" aria-valuemax="${b.maxHp}">` +
      `<div class="boss-fill" style="width:${pct}%"></div></div><div class="boss-num">${b.hp}/${b.maxHp}</div>` +
      // Pas d'information uniquement par la couleur : le télégraphe est aussi ANNONCÉ en texte.
      (windupIn > 0
        ? `<div class="boss-windup" style="color:#fff;background:${windupBg};border:1px solid ${windupColor}">⚠ Attaque dans ${windupIn} ms — esquive (F) ou sors de la zone</div>`
        : b.windup ? '<div class="boss-windup">⚠ Attaque imminente — esquive (F) ou sors de la zone</div>' : '');
    el.style.cssText = 'position:fixed;top:56px;left:50%;transform:translateX(-50%);z-index:20;min-width:240px;max-width:92vw;background:rgba(8,12,24,.85);border:2px solid #e74c3c;border-radius:10px;padding:6px 12px;color:#fff;font-family:system-ui,sans-serif;text-align:center';
    const styleId = 'hud-boss-style';
    if (!document.getElementById(styleId)) {
      const st = document.createElement('style');
      st.id = styleId;
      st.textContent = '#hud-boss .boss-bar{height:12px;background:#333;border-radius:6px;overflow:hidden;margin:4px 0}'
        + '#hud-boss .boss-fill{height:100%;background:#e74c3c;transition:width .15s}'
        + '#hud-boss .boss-num{font-size:12px;opacity:.85}'
        + '#hud-boss .boss-windup{margin-top:4px;font-size:12px;font-weight:700;color:#ffd9c2;background:#e8590c;border-radius:6px;padding:2px 6px}'
        + '@media (prefers-reduced-motion:no-preference){#hud-boss .boss-windup{animation:windupPulse .35s ease-in-out infinite alternate}}'
        + '@keyframes windupPulse{from{opacity:.75}to{opacity:1}}';
      document.head.appendChild(st);
    }
  }

  private wireJoystick(pad: HTMLElement, stick: HTMLElement, input: InputManager): void {
    let radius = 48; // px max de course (recalculée au pointerdown selon la taille du pad)
    let activeId: number | null = null;
    let originX = 0;
    let originY = 0;

    const reset = (): void => {
      stick.style.transform = 'translate(0,0)';
      input.setTouchMove({ x: 0, z: 0 });
    };

    const update = (e: PointerEvent): void => {
      if (activeId !== e.pointerId) return;
      let dx = e.clientX - originX;
      let dy = e.clientY - originY;
      const len = Math.hypot(dx, dy);
      if (len > radius) {
        dx = (dx / len) * radius;
        dy = (dy / len) * radius;
      }
      stick.style.transform = `translate(${dx}px, ${dy}px)`;
      // y écran vers le bas -> inverser pour "avancer" = haut
      const nx = dx / radius;
      const nz = dy / radius;
      const l = Math.hypot(nx, nz);
      input.setTouchMove(l > 1 ? { x: nx / l, z: nz / l } : { x: nx, z: nz });
    };

    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activeId = e.pointerId;
      pad.setPointerCapture(e.pointerId);
      const r = pad.getBoundingClientRect();
      originX = r.left + r.width / 2;
      originY = r.top + r.height / 2;
      // Course = rayon du pad moins le rayon du stick : le pouce ne sort jamais de la zone
      // (et le stick reste visuellement centré, quelle que soit la taille du pad).
      radius = Math.max(24, r.width / 2 - stick.offsetWidth / 2);
      update(e);
    });

    pad.addEventListener('pointermove', update);
    const end = (e: PointerEvent): void => {
      if (activeId !== e.pointerId) return;
      activeId = null;
      reset();
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
    pad.addEventListener('lostpointercapture', end);
  }
}

export function bestiaryAria(name: string, seen: number, total: number): string { return `Bestiaire ${name.split(' ')[0]}, ${seen} sur ${total} monstres découverts`; }
function escapeText(s: string): string { return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] ?? c)); }
