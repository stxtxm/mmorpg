// HUD accessible : cadres du joueur et de la cible, barre d'action, mini-carte, suivi de quêtes, bandeau de lieu,
// notifications, chat, joystick, et les feuilles (journal, sac, collection, dialogue, carte, foyer).
// Cibles ≥ 44 px, libellés ARIA, rien porté par la couleur seule. Aucune écriture dans le DOM sans changement de valeur.
// Langage visuel et mise en page : hud-styles.ts ; dessin des cartes : worldmap.ts.

import type { InputManager, KeyAction } from './input';
import { backClose, backOpen, keyLabel } from './input';
import { ABILITIES, type AbilityId } from './combat';
import { HUD_LOG_LINES } from './combatlog';
import { escapeText, HUD_CSS, icon, THEME_CSS, useStyle, type IconId } from './hud-styles';
import type { CollectionLogView, GearTierView, HomeCatalogView, HomeView, ItemView, MobTypeView, NpcView, ZoneView } from './protocol';
import { IslandMap, type MapData, type MapLive } from './worldmap';

const ABILITY_ORDER: AbilityId[] = ['basic', 'skill', 'dodge'];
/** Boutons de la barre d'action : les trois capacités, puis la potion rapide. */
type ActionId = AbilityId | 'potion';
const ACTION_ORDER: ActionId[] = [...ABILITY_ORDER, 'potion'];

/** Étiquette de PNJ projetée à l'écran, dessinée au-dessus du décor (jamais masquée par les maisons). */
export interface NpcLabelView {
  id: string; name: string;
  marker: 'available' | 'turnin' | 'none';
  /** Distance au joueur (u). */
  dist: number;
  x: number; y: number;
}

export interface HudOptions {
  /** Nom du personnage, dans le cadre du joueur. */
  name?: string;
  onFullscreen?: () => void;
  onMenu?: () => void;
  onJournal?: () => void;
  onMap?: () => void;
  onPotion?: () => void;
  /** Téléportation demandée depuis la fiche d'une zone. */
  onWaypoint?: (zoneId: string) => void;
}

export type ConnectionState = 'connecting' | 'online' | 'offline';
export type FloatKind = 'hit' | 'hurt' | 'crit';
export type ToastKind = 'quest' | 'loot' | 'level' | 'info' | 'danger' | 'chat';

/** Cible de la prochaine attaque ; `levelDelta` : son niveau moins le tien ; `windup` : elle prépare sa frappe lourde. */
export interface TargetView { name: string; level: number; hp: number; maxHp: number; elite: boolean; levelDelta: number; windup: boolean; }

/** Bandeau du centre : zone ou hameau où l'on entre, danger, lieu découvert, niveau gagné. */
export interface PlaceView { title: string; subtitle: string; tone: 'zone' | 'danger' | 'poi' | 'level'; }

/** Prochain but d'une quête suivie ; `angle` : cap en degrés depuis le nord (null = sur place), `dir` : le même en toutes lettres. */
export interface GoalView { text: string; dir: string; angle: number | null; }

/** Quête complète affichée dans le journal ou un dialogue PNJ. */
export interface QuestFullView {
  id: string;
  title: string;
  summary: string;
  giverName: string;
  turnInName: string;
  objectives: Array<{ label: string; have: number; need: number }>;
  rewards: Array<{ kind: 'xp' | 'gold' | 'item'; text: string }>;
  ready: boolean;
  /** Ligne de plus sous le résumé (contrat du jour : zone et niveau maximal). */
  note?: string;
}

export interface JournalItemView { id: string; name: string; icon: string; description: string; count: number; usable: boolean; /** Prix de revente, à l'unité. */ sell?: number; }

export interface JournalView {
  gold: number;
  active: QuestFullView[];
  completed: QuestFullView[];
  items: JournalItemView[];
  /** Équipement porté : arme puis armure. */
  gear?: ForgeSlotView[];
  clog?: CollectionLogView | null;
  catalog?: { zones: ZoneView[]; mobs: MobTypeView[]; items: ItemView[]; npcs: NpcView[] };
  /** Fleurs cueillies au jardin de Sylvie. */
  herbarium?: ReadonlyArray<{ name: string; icon: string; found: boolean }>;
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
  /** `from` : niveau auquel ils s'ouvrent, si le joueur ne l'a pas encore. */
  contracts?: { offers: QuestFullView[]; resetIn: string; from?: number };
  /** Prime de chasse à prendre (chasseur) ; une fois acceptée, elle se lit comme une quête en cours. */
  bounty?: QuestFullView;
  garden?: GardenView;
}

/** Parcelle du joueur (jardinière) : fleur en terre ('' = vide), attente avant de la cueillir ('' = prête), graines. */
export interface GardenView {
  planted: string;
  ripeIn: string;
  /** Une variété verrouillée s'ouvre contre son panier de butin. */
  seeds: Array<{ id: string; name: string; icon: string; price: number; have: number; unlocked: boolean; basket: Array<{ name: string; have: number; need: number }> }>;
}
export type GardenAction = 'seed' | 'plant' | 'harvest' | 'unlock-seed';

export interface NpcHandlers {
  onAccept(id: string): void;
  onTurnIn(id: string): void;
  onBuy(item: string): void;
  onSell(item: string, count: number): void;
  onUpgrade(slot: 'weapon' | 'armor'): void;
  onGarden(action: GardenAction, seed?: string): void;
}

/** Une pièce ou un meuble du foyer. */
export interface HomeEntryView {
  id: string; name: string; description: string; icon: string;
  /** Pièce qui l'accueille, ou pièce à construire avant elle. */
  room?: string;
  owned: boolean;
  /** Possédé / requis : découvertes, or, puis chaque matériau. */
  cost: Array<{ label: string; have: number; need: number }>;
  /** Raison du refus, la première que le serveur opposerait ; vide = constructible, ou déjà construit. */
  why: string;
}
export interface HomeSheetView {
  rooms: HomeEntryView[]; furniture: HomeEntryView[];
  /** Exploits du joueur, en toutes lettres. */
  trophies: string[];
}

/** État du foyer d'après le catalogue et la progression : mêmes refus, dans le même ordre, que `canBuildHome` (testé). */
export function homeSheetEntries(
  cat: HomeCatalogView, home: HomeView | undefined, level: number, gold: number,
  items: Readonly<Record<string, number>>, discovered: number, itemName: (id: string) => string,
): Pick<HomeSheetView, 'rooms' | 'furniture'> {
  const owned = new Set([...(home?.rooms ?? []), ...(home?.furniture ?? [])]);
  const entry = (d: HomeCatalogView['rooms'][number] & { room?: string; collection?: number }): HomeEntryView => {
    const room = d.room ?? d.requiresRoom;
    const cost = [
      { label: 'Découvertes', have: discovered, need: d.collection ?? 0 }, { label: 'Or', have: gold, need: d.gold },
      ...d.mats.map((m) => ({ label: itemName(m.id), have: items[m.id] ?? 0, need: m.count })),
    ];
    const i = cost.findIndex((c) => c.have < c.need);
    const why = owned.has(d.id) ? ''
      : room && !owned.has(room) ? `Construis d’abord : ${cat.rooms.find((r) => r.id === room)?.name ?? room}.`
        : level < d.minLevel ? `Niveau ${d.minLevel} requis.`
          : i < 0 ? '' : i === 0 ? `Collection : ${d.collection} découvertes requises.`
            : `Il te manque ${cost[i].need - cost[i].have}${i === 1 ? ' or' : ` × ${cost[i].label}`}.`;
    return { id: d.id, name: d.name, description: d.description, icon: d.icon, room, owned: owned.has(d.id), cost: cost.filter((c) => c.need > 0), why };
  };
  return { rooms: cat.rooms.map(entry), furniture: cat.furniture.map(entry) };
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

/** Délai avant les contrats suivants ou la fleur : « 5 h 12 », « 12 min » (minute entamée comptée, 1 min au moins). */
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

/** Étiquette à l'écran : `x` son milieu, `y` son bas, `dy` le décalage qui la dégage des autres (null : effacée). */
interface Tag { x: number; y: number; w: number; h: number; dy: number | null }
/** De la plus proche à la plus lointaine : celle qui en couvrirait une plus proche passe au-dessus ou au-dessous d'elle, sinon s'efface. */
export function spreadTags(tags: readonly Tag[]): void {
  tags.forEach((t, i) => {
    const under = (y: number): Tag | undefined => tags.slice(0, i).find((o) => o.dy !== null && Math.abs(o.x - t.x) < (o.w + t.w) / 2 + 4 && Math.abs(o.y + o.dy - y) < t.h);
    let y = t.y;
    for (let turn = 0; turn < 2; turn++) { const o = under(y); if (o) { const oy = o.y + (o.dy ?? 0); y = y > oy ? oy + t.h : oy - t.h; } }
    t.dy = under(y) ? null : y - t.y;
  });
}

/** Sélecteur stable d'un contrôle de feuille (ses attributs data-*) : lui rendre le focus après un re-rendu. */
const focusKey = (el: Element): string =>
  [...el.attributes].filter((a) => a.name.startsWith('data-') && a.name !== 'data-armed').map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');

const SIGILS: Record<ActionId, IconId> = { basic: 'sword', skill: 'burst', dodge: 'dash', potion: 'potion' };
const TOAST_ICONS: Record<ToastKind, IconId> = { quest: 'scroll', loot: 'bag', level: 'star', info: 'info', danger: 'warn', chat: 'chat' };
const REWARD_ICONS = { xp: 'star', gold: 'coin', item: 'bag' } as const;
/** Textes du prologue : docs/UNIVERS.md en fixe les faits. */
const PROLOGUE = [
  'Une île ronde, un village au milieu, la mer tout autour.',
  'Depuis le printemps, les bêtes quittent leurs bois et descendent vers les maisons. Elles n’attaquent pas. Elles fuient.',
  'Les avant-postes tiennent, mais personne ne sait ce qui les chasse. Le maire Aldric a fait passer le mot : il cherche des bras.',
  'Tu arrives par la route du sud. Le village est juste là.',
];
const PLACE_MS = 5200; // durée de l'animation `placeIn`
const NPC_NEAR = 4; // portée de « Parler » (u)

/** Écrit un texte seulement s'il change. */
const setText = (el: HTMLElement, text: string): void => { if (el.textContent !== text) el.textContent = text; };
/** Remplissage d'une barre (0..1), par transformation : aucune mise en page. */
const setBar = (fill: HTMLElement, ratio: number): void => {
  const t = `scaleX(${Math.max(0, Math.min(1, ratio)).toFixed(3)})`;
  if (fill.style.transform !== t) fill.style.transform = t;
};
/** Nombre arrondi, milliers séparés à la française. */
const num = (n: number): string => Math.round(n).toLocaleString('fr-FR');

export class Hud {
  private readonly map: IslandMap;
  private statusEl: HTMLElement;
  private statusTextEl: HTMLElement;
  private retryEl: HTMLButtonElement;
  private retryHandler: (() => void) | null = null;
  private fpsEl: HTMLElement;
  private floatsEl: HTMLElement;
  private npcLabelsEl: HTMLElement;
  private npcLabelEls = new Map<string, Tag & { el: HTMLElement; marker: string; near: boolean; shift: string; seen: number }>();
  private npcTags: Array<Tag & { el: HTMLElement; shift: string }> = [];
  private npcFrame = 0;
  private logEl: HTMLElement;
  private hurtEl: HTMLElement;
  private hpBar: HTMLElement;
  private hpFill: HTMLElement;
  private hpNum: HTMLElement;
  private xpBar: HTMLElement;
  private xpFill: HTMLElement;
  private xpNum: HTMLElement;
  private levelEl: HTMLElement;
  private goldEl: HTMLElement;
  private targetEl: HTMLElement;
  private targetKey = '';
  private zoneEl: HTMLElement;
  private cdEls: Partial<Record<ActionId, HTMLElement>> = {};
  private btns: Partial<Record<ActionId, HTMLButtonElement>> = {};
  private lastPaint = 0;
  private lastCd: Partial<Record<ActionId, number>> = {};
  /** Potion rapide : dernier état reçu (setPotion) ; le voile de délai est peint avec ceux des capacités. */
  private potion = { count: -1, wait: 0, total: 1, sec: -1 };
  private lastKoSec = -1;
  private opts: HudOptions;
  private mount: HTMLElement;
  private trackerEl: HTMLElement;
  private trackerHtml = '';
  private goalEls: Array<Array<{ text: HTMLElement; dir: HTMLElement; arrow: SVGElement }>> = [];
  private goalAngles: number[] = [];
  private placeEl: HTMLElement;
  private places: PlaceView[] = [];
  private toastsEl: HTMLElement;
  private interactEl: HTMLButtonElement;
  private interactHandler: (() => void) | null = null;
  private lastInteract: string | null = null;
  private chatEl: HTMLFormElement;
  private chatFeedEl: HTMLElement;
  private chatInput: HTMLInputElement;
  private chatSend: ((text: string) => void) | null = null;
  private adviceEl: HTMLElement;
  private advice: string | null = null;
  private chatBtn: HTMLButtonElement;
  private chatBadgeEl: HTMLElement;
  private chatCloseEl: HTMLElement;
  private unread = 0;
  private questBtn: HTMLButtonElement;
  private questBadgeEl: HTMLElement;
  private modalEl: HTMLElement;
  private modalMode: 'journal' | 'npc' | 'map' | 'home' | 'prologue' | null = null;
  private modalReturn: HTMLElement | null = null; // élément à qui rendre le focus à la fermeture
  private journalTab: 'quests' | 'bag' | 'collection' = 'quests';
  private bagItem = '';
  private clogTab: 'bestiary' | 'collection' | 'exploration' = 'bestiary';
  private clogPage = 0;
  private lastJournal: JournalView | null = null;
  private lastNpc: NpcDialogView | null = null;
  private journalHandlers: JournalHandlers | null = null;
  private npcHandlers: NpcHandlers | null = null;
  private onBuild: ((id: string) => void) | null = null;
  private gold = 0;
  private hudEl: HTMLElement;
  private input: InputManager;
  private backModal = (): void => this.closeModal();
  private backChat = (): void => this.closeChat();

  constructor(mount: HTMLElement, input: InputManager, opts?: HudOptions) {
    this.opts = opts ?? {};
    this.mount = mount;
    this.input = input;
    useStyle('ui-theme', THEME_CSS);
    useStyle('hud-styles', HUD_CSS);

    const corner = (id: string, label: string, glyph: IconId, extra = ''): string =>
      `<button type="button" id="${id}" aria-label="${label}">${icon(glyph)}${extra}</button>`;
    mount.innerHTML = `
      <div id="hud" role="region" aria-label="Interface de jeu">
        <div class="frame self" role="group" aria-label="Ton personnage">
          <div class="lvl" id="hud-level" role="img" aria-label="Niveau 1">1</div>
          <div>
            <div class="who"><b id="hud-name">${escapeText(this.opts.name ?? '')}</b><span class="gold" id="hud-gold">0 or</span></div>
            <div class="bar" id="hud-hpbar" role="progressbar" aria-label="Points de vie" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"><i id="hud-hp-fill"></i><span id="hud-hp-num">100 / 100</span></div>
            <div class="bar xp-bar" id="hud-xpbar" role="progressbar" aria-label="Expérience" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="hud-xp-fill"></i><span id="hud-xp-num"></span></div>
          </div>
        </div>
        <div class="frame target" id="hud-target" role="group" aria-label="Cible" hidden>
          <div class="lvl"></div>
          <div><div class="who"><b></b></div><div class="bar"><i></i><span></span></div><small class="note"></small></div>
        </div>

        <div class="mapbox">
          <button type="button" id="btn-map" aria-label="Carte de l’île"><canvas aria-hidden="true"></canvas><span class="k" data-key="map" aria-hidden="true"></span></button>
          <div class="zone" id="hud-zone"><b></b><span></span></div>
          <div class="corner">
            ${corner('btn-quests', 'Journal de quêtes et sac', 'journal', '<span class="badge" id="hud-quest-badge" aria-hidden="true"></span><span class="k" data-key="journal" aria-hidden="true"></span>')}
            ${corner('btn-chat', 'Chat', 'chat', '<span class="badge" id="hud-chat-badge" aria-hidden="true"></span><span class="k" data-key="chat" aria-hidden="true"></span>')}
            ${corner('btn-menu', 'Menu du jeu', 'menu')}
            ${corner('btn-fullscreen', 'Plein écran', 'full')}
          </div>
        </div>

        <div class="tracker" id="hud-tracker" role="region" aria-label="Quêtes suivies" data-empty="true"></div>

        <div class="top">
          <div class="status" id="hud-status" role="status" aria-live="polite"><span id="hud-status-text">Connexion…</span><button type="button" class="ui-btn" id="hud-retry" hidden>Réessayer</button></div>
          <div id="hud-place" role="status" aria-live="polite"></div>
          <div id="hud-advice" role="status" aria-live="polite"></div>
          <div class="toasts" id="hud-toasts" role="status" aria-live="polite"></div>
        </div>

        <form class="chat" id="hud-chat">
          <div class="chat-feed" id="hud-chat-feed" role="log" aria-live="polite" aria-label="Messages des joueurs"></div>
          <div class="chat-form">
            <input class="ui-field" id="hud-chat-input" type="text" maxlength="140" autocomplete="off" enterkeyhint="send" placeholder="Écris à tous" aria-label="Message de chat, Entrée pour envoyer">
            <button type="button" class="ui-close chat-close" id="hud-chat-close" aria-label="Fermer le chat">${icon('close')}</button>
          </div>
        </form>

        <button type="button" class="interact" id="hud-interact"></button>

        <div class="abilities" role="group" aria-label="Compétences">
          ${ACTION_ORDER.map((id) => `
            <button type="button" class="ability" data-ability="${id}" aria-label="${id === 'potion' ? 'Boire une potion : aucune en sac' : escapeText(ABILITIES[id].label)}"${id === 'potion' ? ' aria-disabled="true"' : ''}>
              ${icon(SIGILS[id])}
              <span class="cd" aria-hidden="true"></span>
              ${id === 'potion' ? '<span class="qty" aria-hidden="true">0</span>' : ''}
              <span class="key" data-key="${id === 'basic' ? 'action' : id}" aria-hidden="true"></span>
            </button>`).join('')}
        </div>

        <div class="touch">
          <div class="joystick" id="joystick" role="application" aria-label="Joystick de déplacement">
            <div class="stick" id="stick"></div>
          </div>
        </div>

        <div class="npc-labels" id="hud-npc-labels" aria-hidden="true"></div>
        <div class="floats" id="hud-floats" aria-hidden="true"></div>
        <div class="log" id="hud-log" role="log" aria-live="off" aria-label="Journal de combat"></div>
        <div class="fps" id="hud-fps" aria-hidden="true" hidden>-- FPS</div>
        <div class="hurt" id="hud-hurt" aria-hidden="true"></div>
        <div class="modal" id="hud-modal" hidden></div>
      </div>`;

    const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => mount.querySelector<T>(sel)!;
    this.hudEl = $('#hud');
    this.statusEl = $('#hud-status');
    this.statusTextEl = $('#hud-status-text');
    this.retryEl = $<HTMLButtonElement>('#hud-retry');
    this.fpsEl = $('#hud-fps');
    this.npcLabelsEl = $('#hud-npc-labels');
    this.floatsEl = $('#hud-floats');
    this.logEl = $('#hud-log');
    this.hurtEl = $('#hud-hurt');
    this.hpBar = $('#hud-hpbar');
    this.hpFill = $('#hud-hp-fill');
    this.hpNum = $('#hud-hp-num');
    this.xpBar = $('#hud-xpbar');
    this.xpFill = $('#hud-xp-fill');
    this.xpNum = $('#hud-xp-num');
    this.levelEl = $('#hud-level');
    this.goldEl = $('#hud-gold');
    this.targetEl = $('#hud-target');
    this.zoneEl = $('#hud-zone');
    this.trackerEl = $('#hud-tracker');
    this.placeEl = $('#hud-place');
    this.adviceEl = $('#hud-advice');
    this.toastsEl = $('#hud-toasts');
    this.interactEl = $<HTMLButtonElement>('#hud-interact');
    this.chatEl = $<HTMLFormElement>('#hud-chat');
    this.chatFeedEl = $('#hud-chat-feed');
    this.chatInput = $<HTMLInputElement>('#hud-chat-input');
    this.chatBtn = $<HTMLButtonElement>('#btn-chat');
    this.chatBadgeEl = $('#hud-chat-badge');
    this.chatCloseEl = $('#hud-chat-close');
    this.questBtn = $<HTMLButtonElement>('#btn-quests');
    this.questBadgeEl = $('#hud-quest-badge');
    this.modalEl = $('#hud-modal');
    this.map = new IslandMap(mount.querySelector<HTMLCanvasElement>('#btn-map canvas')!);

    this.retryEl.addEventListener('click', () => this.retryHandler?.());
    $('#btn-fullscreen').addEventListener('click', () => this.opts.onFullscreen?.());
    $('#btn-menu').addEventListener('click', () => this.opts.onMenu?.());
    $('#btn-map').addEventListener('click', () => this.opts.onMap?.());
    this.questBtn.addEventListener('click', () => this.opts.onJournal?.());
    this.chatBtn.addEventListener('click', () => this.toggleChat());
    this.chatCloseEl.addEventListener('click', () => this.closeChat());
    this.interactEl.addEventListener('click', () => this.interactHandler?.());
    this.trackerEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('.tq-toggle');
      if (!b) return;
      const open = this.trackerEl.dataset.open !== 'true';
      this.trackerEl.dataset.open = String(open);
      b.setAttribute('aria-expanded', String(open));
    });
    this.modalEl.addEventListener('click', (e) => this.onModalClick(e)); // un seul écouteur pour toutes les feuilles
    this.modalEl.addEventListener('keydown', (e) => { if (this.modalMode !== 'journal' || this.journalTab !== 'collection' || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return; e.preventDefault(); this.changeClogPage(e.key === 'ArrowRight' ? 1 : -1); });
    // Infobulle d'un objet : au survol et au focus (au doigt, l'appui ouvre la fiche)
    this.modalEl.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') this.tip(e.target as Element); });
    this.modalEl.addEventListener('focusin', (e) => { if ((e.target as Element).matches(':focus-visible')) this.tip(e.target as Element); });
    this.modalEl.addEventListener('focusout', () => this.tip(null));
    this.modalEl.addEventListener('scroll', () => this.tip(null), true);
    this.chatEl.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = this.chatInput.value.trim();
      if (!value) return;
      this.chatSend?.(value.slice(0, 140));
      this.chatInput.value = '';
      // Chat en panneau (petit écran) : on rend l'écran au jeu après l'envoi.
      if (matchMedia('(max-width:599px),(max-height:500px)').matches) this.closeChat();
    });

    for (const id of ACTION_ORDER) {
      const btn = $<HTMLButtonElement>(`[data-ability="${id}"]`);
      this.btns[id] = btn;
      this.cdEls[id] = btn.querySelector<HTMLElement>('.cd')!;
      const act = (): void => { if (id === 'potion') this.opts.onPotion?.(); else input.queueTouchAbility(id); };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        act();
      });
      // Activation sans pointeur (Espace ou Entrée au focus, lecteur d'écran) : `detail` vaut 0.
      btn.addEventListener('click', (e) => { if (e.detail === 0) act(); });
    }

    this.wireJoystick($('#joystick'), $('#stick'), input);
    this.setAbilityKeys();
  }

  setStatus(text: string, state?: ConnectionState): void {
    setText(this.statusTextEl, text);
    if (state) this.statusEl.dataset.state = state;
  }

  /** Affiche (ou masque) le bouton « Réessayer » de la pastille de connexion. */
  setRetry(handler: (() => void) | null): void {
    this.retryHandler = handler;
    this.retryEl.hidden = handler === null;
  }

  setFps(fps: number, visible: boolean): void {
    if (this.fpsEl.hidden === visible) this.fpsEl.hidden = !visible;
    if (visible) setText(this.fpsEl, `${fps.toFixed(0)} FPS`);
  }

  /** PV du joueur (vérité serveur) ; `hp` peut être 0. XP optionnelle (progression serveur). */
  setVitals(hp: number, maxHp: number, level: number, xp?: number, xpToNext?: number): void {
    const max = Math.max(1, Math.round(maxHp)), now = Math.max(0, Math.round(hp));
    setText(this.levelEl, String(level));
    this.levelEl.setAttribute('aria-label', `Niveau ${level}`);
    setBar(this.hpFill, now / max);
    setText(this.hpNum, `${now} / ${max}`);
    this.hpBar.dataset.low = String(now / max <= 0.3);
    this.hpBar.setAttribute('aria-valuenow', String(now));
    this.hpBar.setAttribute('aria-valuemax', String(max));
    this.hpBar.setAttribute('aria-valuetext', `${now} sur ${max} points de vie`);
    const next = Math.round(xpToNext ?? 0), have = Math.max(0, Math.round(xp ?? 0)); // le serveur envoie 0 au niveau maximal, et seulement là
    setBar(this.xpFill, next > 0 ? have / next : 1);
    setText(this.xpNum, xpToNext === 0 ? 'Niveau maximal' : next > 0 ? `${num(have)} / ${num(next)} XP` : '');
    this.xpBar.setAttribute('aria-valuenow', String(next > 0 ? Math.round((have / next) * 100) : 100));
    this.xpBar.setAttribute('aria-valuetext', next > 0 ? `${have} XP sur ${next} avant le niveau suivant` : 'Niveau maximal');
  }

  setGold(gold: number): void {
    this.gold = Math.max(0, Math.round(gold));
    setText(this.goldEl, `${num(this.gold)} or`);
  }

  /** Cadre de la cible, à côté du tien : le monstre que ta prochaine attaque viserait. */
  setTarget(t: TargetView | null): void {
    const key = t ? [t.name, t.level, t.hp, t.maxHp, t.levelDelta, t.windup].join() : '';
    if (key === this.targetKey) return;
    this.targetKey = key;
    this.targetEl.hidden = !t;
    if (!t) return;
    const $ = (sel: string): HTMLElement => this.targetEl.querySelector<HTMLElement>(sel)!;
    this.targetEl.dataset.elite = String(t.elite);
    setText($('.lvl'), String(t.level));
    setText($('b'), t.name);
    setBar($('i'), t.hp / Math.max(1, t.maxHp));
    setText($('.bar span'), `${Math.max(0, Math.round(t.hp))} / ${Math.round(t.maxHp)}`);
    const gap = t.levelDelta >= 3 ? 'bien plus fort que toi' : t.levelDelta <= -6 ? 'ne rapporte plus d’XP' : t.levelDelta <= -4 ? 'rapporte peu d’XP' : '';
    this.targetEl.dataset.windup = String(t.windup);
    setText($('.note'), t.windup ? 'Prépare sa frappe, écarte-toi !' : [t.elite ? 'Élite' : '', gap].filter(Boolean).join(', '));
  }

  // --- Mini-carte et carte ---------------------------------------------------
  /** Contenu des cartes : catalogue, exploration, marqueurs, buts des quêtes suivies. */
  setMap(data: MapData): void { this.map.setData(data); }
  /** Une cellule vient d'être explorée. */
  revealMap(cell: number): void { this.map.reveal(cell); }
  /** Positions vivantes : ~10 Hz suffisent. */
  tickMap(live: MapLive): void {
    if (this.modalMode === 'map') this.map.refresh(live);
    else if (this.modalMode === null) this.map.drawMini(live);
  }
  /** Lieu écrit sous la mini-carte. */
  setZone(name: string, sub: string): void {
    setText(this.zoneEl.firstElementChild as HTMLElement, name);
    setText(this.zoneEl.lastElementChild as HTMLElement, sub);
  }

  /** Bandeau de lieu ; deux au plus attendent leur tour. */
  showPlace(p: PlaceView): void {
    this.places.push(p);
    if (this.places.length > 3) this.places.splice(1, 1);
    if (this.places.length === 1) this.nextPlace();
  }
  private nextPlace(): void {
    const p = this.places[0];
    this.placeEl.innerHTML = p ? `<div class="place" data-tone="${p.tone}"><b>${escapeText(p.title)}</b><span>${escapeText(p.subtitle)}</span></div>` : '';
    if (p) window.setTimeout(() => { this.places.shift(); this.nextPlace(); }, PLACE_MS);
  }

  // --- Barre d'action --------------------------------------------------------
  /** Cooldowns restants (ms) par compétence — rafraîchi au maximum ~20 Hz. */
  setCooldowns(remaining: Record<AbilityId, number>): void {
    const now = performance.now();
    if (now - this.lastPaint < 50) return;
    this.lastPaint = now;
    for (const id of ABILITY_ORDER) {
      if (this.paintCd(id, remaining[id], ABILITIES[id].cooldownMs)) this.btns[id]!.setAttribute('aria-disabled', String(remaining[id] > 0));
    }
    this.paintCd('potion', this.potion.wait, this.potion.total);
  }

  /** Voile de recharge d'un bouton : balayage radial, secondes au centre. Faux si rien n'a bougé. */
  private paintCd(id: ActionId, remainingMs: number, totalMs: number): boolean {
    const ms = Math.max(0, remainingMs), last = this.lastCd[id] ?? 0;
    if (ms === 0 ? last === 0 : last > 0 && Math.abs(last - ms) < Math.min(90, totalMs / 40)) return false;
    this.lastCd[id] = ms;
    const cd = this.cdEls[id]!;
    cd.dataset.on = String(ms > 0);
    cd.style.setProperty('--p', (1 - Math.min(1, ms / (totalMs || 1))).toFixed(3));
    setText(cd, ms > 9500 ? String(Math.ceil(ms / 1000)) : ms > 500 ? (ms / 1000).toFixed(1).replace('.', ',') : '');
    return true;
  }

  /**
   * Potion rapide : `count` potions en sac, `waitMs` avant la prochaine (délai commun de `totalMs`).
   * Sans potion ou pendant le délai, le bouton est grisé ; « Utiliser » du sac suit le même délai.
   */
  setPotion(count: number, waitMs: number, totalMs: number): void {
    const p = this.potion, wait = Math.max(0, waitMs), sec = Math.ceil(wait / 1000), btn = this.btns.potion!;
    if (count !== p.count) {
      setText(btn.querySelector<HTMLElement>('.qty')!, String(count));
      btn.setAttribute('aria-label', count > 0 ? `Boire une potion (${count} en sac)` : 'Boire une potion : aucune en sac');
    }
    if (count !== p.count || sec !== p.sec) {
      btn.setAttribute('aria-disabled', String(count === 0 || sec > 0));
      this.paintBagWait(sec);
    }
    p.count = count; p.wait = wait; p.total = totalMs; p.sec = sec;
  }

  /** « Utiliser » du sac : seules les potions suivent le délai commun ; la pierre de rappel reste active. */
  private paintBagWait(sec: number): void {
    const items = this.lastJournal?.catalog?.items ?? [];
    for (const b of this.modalEl.querySelectorAll<HTMLElement>('[data-use]')) {
      const blocked = (items.find((i) => i.id === b.dataset.use)?.heal ?? 0) > 0 && sec > 0;
      b.setAttribute('aria-disabled', String(blocked));
      if (b.nextElementSibling) b.nextElementSibling.textContent = blocked ? `Prête dans ${sec} s` : '';
    }
  }

  /** Touches affichées sur les boutons (mises à jour après une réassignation). */
  setAbilityKeys(): void {
    const km = this.input.keymap, first = (a: KeyAction): string => keyLabel(km[a].slice(0, 1));
    // aria-keyshortcuts attend un nom de touche (« Space »), pas le libellé traduit affiché.
    const bind = (btn: HTMLElement, el: HTMLElement, label: string): void => { setText(el, label); btn.setAttribute('aria-keyshortcuts', label === 'Espace' ? 'Space' : label); };
    for (const el of this.mount.querySelectorAll<HTMLElement>('[data-key]')) bind(el.closest<HTMLElement>('button')!, el, first(el.dataset.key as KeyAction));
  }

  // --- Combat ----------------------------------------------------------------
  /** Texte flottant à une position écran (px) : dégâts infligés/subis. */
  spawnFloat(x: number, y: number, text: string, kind: FloatKind): void {
    const el = document.createElement('div');
    el.className = 'float';
    el.dataset.kind = kind;
    el.textContent = text;
    // Position projetée parfois hors écran (entité derrière la caméra) : bornée, à une demi-largeur de texte près.
    const half = text.length * 9 + 6;
    el.style.left = `${Math.max(half, Math.min(window.innerWidth - half, x))}px`;
    el.style.top = `${Math.max(60, Math.min(window.innerHeight - 16, y))}px`;
    this.floatsEl.appendChild(el);
    window.setTimeout(() => el.remove(), 1000);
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
      document.body.appendChild(el);
      this.lastKoSec = -1;
    }
    const sec = Math.ceil(Math.max(0, remainingMs) / 1000);
    if (sec === this.lastKoSec) return; // on ne repeint qu'au changement de seconde
    this.lastKoSec = sec;
    el.innerHTML = `<b>À terre</b><span>Tu te relèves au village dans ${sec} s</span>`;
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

  // --- Quêtes suivies, notifications, PNJ --------------------------------------
  /**
   * Quêtes suivies, la plus utile d'abord (petit écran : une ligne qui se déplie), et pastille du journal. `count` :
   * quêtes en cours ; rien en cours, la seule ligne est une piste (qui aller voir).
   */
  setQuestTracker(quests: QuestFullView[], count = quests.length): void {
    const goal = (q: QuestFullView): string => `<span class="goal">${icon('arrow')}<span>${q.ready ? 'À rendre à ' : ''}<span data-goal></span><span class="sr"></span></span></span>`;
    const left = (q: QuestFullView): string => q.objectives.filter((o) => o.have < o.need).map((o) => ` ${o.have}/${o.need}`)[0] ?? '';
    const html = quests.length === 0 ? '' : `
      <button type="button" class="tq-toggle" aria-expanded="${this.trackerEl.dataset.open === 'true'}" aria-controls="hud-tq"><span><b>${escapeText(quests[0].title)}</b>${quests[0].ready ? '' : left(quests[0])}${goal(quests[0])}</span></button>
      <div class="tq-list" id="hud-tq">${quests.slice(0, 4).map((q) => `
        <div class="tq" data-ready="${q.ready}">
          <b>${escapeText(q.title)}</b>
          ${q.ready ? '' : q.objectives.map((o) => `<span data-done="${o.have >= o.need}">${o.have >= o.need ? icon('check') : ''}${escapeText(o.label)}${o.need > 1 ? ` ${o.have}/${o.need}` : ''}</span>`).join('')}
          ${goal(q)}
        </div>`).join('')}</div>`;
    if (html !== this.trackerHtml) {
      this.trackerHtml = html;
      this.trackerEl.dataset.empty = String(quests.length === 0);
      this.trackerEl.innerHTML = html;
      const refs = (el: Element | null): { text: HTMLElement; dir: HTMLElement; arrow: SVGElement } => ({ text: el!.querySelector<HTMLElement>('[data-goal]')!, dir: el!.querySelector<HTMLElement>('.sr')!, arrow: el!.querySelector('svg')! });
      this.goalEls = [...this.trackerEl.querySelectorAll('.tq')].map((el, i) => [refs(el.querySelector('.goal')), ...(i === 0 ? [refs(this.trackerEl.querySelector('.tq-toggle .goal'))] : [])]);
    }
    const ready = quests.filter((q) => q.ready).length;
    setText(this.questBadgeEl, count > 0 ? String(count) : '');
    this.questBadgeEl.dataset.ready = String(ready > 0);
    this.questBtn.setAttribute('aria-label', `Journal de quêtes et sac${count > 0 ? ` (${count} en cours, ${ready} à rendre)` : ''}`);
  }

  /** Prochain but de chaque quête suivie, dans le même ordre : quelques fois par seconde. */
  setGoals(goals: ReadonlyArray<GoalView | null>): void {
    this.goalEls.forEach((els, i) => {
      const g = goals[i], last = this.goalAngles[i] ?? 0;
      // Par le plus court chemin : de 350° à 10°, l'aiguille tourne de 20°
      const angle = g?.angle == null ? last : last + (((Math.round(g.angle / 5) * 5 - last) % 360) + 540) % 360 - 180;
      this.goalAngles[i] = angle;
      for (const { text, dir, arrow } of els) {
        setText(text, g?.text ?? '');
        setText(dir, g?.dir ? ` ${g.dir}` : '');
        const off = g?.angle == null ? 'none' : '', turn = `${angle}deg`;
        if (arrow.style.display !== off) arrow.style.display = off;
        if (arrow.style.rotate !== turn) arrow.style.rotate = turn;
      }
    });
  }

  /** Notification éphémère (quête, butin, niveau, erreur). */
  toast(kind: ToastKind, text: string): void {
    // Même message que le dernier encore affiché (« Trop loin… » à chaque appui) : pas de pile de doublons.
    if (this.toastsEl.lastElementChild?.textContent === text) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.dataset.kind = kind;
    el.innerHTML = `${icon(TOAST_ICONS[kind] ?? 'info')}<span>${escapeText(text)}</span>`;
    this.toastsEl.appendChild(el);
    while (this.toastsEl.childElementCount > 4) this.toastsEl.firstElementChild?.remove();
    window.setTimeout(() => el.remove(), 5200);
  }

  /**
   * Étiquettes de PNJ par-dessus le décor (maisons, rochers, arbres) : nom et marqueur de quête, la plus proche d'abord.
   * Appelé à chaque image : n'écrit que ce qui a changé (`labels` peut être un tableau réutilisé).
   */
  setNpcLabels(labels: ReadonlyArray<NpcLabelView>): void {
    const frame = ++this.npcFrame, tags = this.npcTags;
    tags.length = 0;
    for (const l of labels) {
      let n = this.npcLabelEls.get(l.id);
      if (!n) {
        const el = document.createElement('div');
        el.className = 'npc-label';
        el.innerHTML = `<span class="npc-mark"></span><span class="npc-name">${escapeText(l.name)}</span>`;
        this.npcLabelsEl.appendChild(el);
        this.npcLabelEls.set(l.id, n = { el, marker: '', near: false, shift: '', seen: frame, x: NaN, y: NaN, w: 0, h: 0, dy: 0 });
      }
      n.seen = frame;
      if (n.marker !== l.marker) {
        n.el.dataset.marker = n.marker = l.marker;
        (n.el.firstElementChild as HTMLElement).textContent = l.marker === 'available' ? '!' : l.marker === 'turnin' ? '?' : '';
        n.w = n.el.offsetWidth; n.h = n.el.offsetHeight + 4; // shortcut: mesurée ici seulement (jamais de mise en page par image), à refaire au redimensionnement si --z change en cours de partie
      }
      if (n.near !== l.dist <= NPC_NEAR) n.el.dataset.near = String((n.near = l.dist <= NPC_NEAR));
      if (!(Math.abs(n.x - l.x) < 0.2 && Math.abs(n.y - l.y) < 0.2)) {
        n.x = l.x; n.y = l.y;
        n.el.style.transform = `translate3d(${l.x.toFixed(1)}px,${l.y.toFixed(1)}px,0) translate(-50%,-100%)`;
      }
      tags.push(n);
    }
    spreadTags(tags);
    for (const n of tags) {
      const shift = n.dy === null ? 'off' : n.dy === 0 ? 'none' : `0 ${Math.round(n.dy)}px`;
      if (shift === n.shift) continue;
      n.shift = shift;
      n.el.dataset.off = String(n.dy === null);
      if (n.dy !== null) n.el.style.translate = shift; // animé par la feuille de style, à part de `transform` qui suit la caméra
    }
    for (const [id, n] of this.npcLabelEls) if (n.seen !== frame) { n.el.remove(); this.npcLabelEls.delete(id); }
  }

  /** Bouton contextuel « Parler à X » (null pour le cacher). */
  setInteract(label: string | null, handler?: () => void): void {
    this.interactHandler = handler ?? null;
    if (label === this.lastInteract) return;
    this.lastInteract = label;
    this.interactEl.dataset.on = String(label !== null);
    this.interactEl.innerHTML = label === null ? '' : `<kbd aria-hidden="true">${escapeText(keyLabel(this.input.keymap.interact.slice(0, 1)))}</kbd>${escapeText(label)}`;
  }

  // --- Chat --------------------------------------------------------------------
  addChat(name: string, text: string, self: boolean): void {
    // Fil replié dans un panneau fermé (écran étroit ou bas) : pastille de non-lus sur le bouton Chat.
    if (!self && !this.chatFeedEl.offsetParent) this.setUnread(this.unread + 1);
    const line = document.createElement('div');
    line.className = 'chat-line';
    line.dataset.self = String(self);
    const who = document.createElement('b');
    who.textContent = `${name} : `;
    line.append(who, text);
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
  toggleChat(): void { if (this.isChatOpen) this.closeChat(); else this.openChat(); }

  // --- Feuilles ------------------------------------------------------------------
  get isModalOpen(): boolean { return this.modalMode !== null; }
  get isJournalOpen(): boolean { return this.modalMode === 'journal'; }
  get isNpcOpen(): boolean { return this.modalMode === 'npc'; }
  get isMapOpen(): boolean { return this.modalMode === 'map'; }
  get isHomeOpen(): boolean { return this.modalMode === 'home'; }
  get isPrologueOpen(): boolean { return this.modalMode === 'prologue'; }
  get isChatOpen(): boolean { return this.chatEl.dataset.open === 'true'; }

  /** Première arrivée d'un personnage : où l'on est, ce qui s'y passe, ce qu'on y vient faire. Un seul bouton, à tout moment. */
  openPrologue(): void {
    this.modalMode = 'prologue';
    this.show(`
      <section class="prologue" role="dialog" aria-modal="true" aria-labelledby="t-prologue" aria-describedby="d-prologue">
        <h2 id="t-prologue">Clairière-du-Vent</h2>
        <div id="d-prologue">${PROLOGUE.map((line, i) => `<p style="--i:${i}">${line}</p>`).join('')}</div>
        <button type="button" class="ui-btn primary close">Entrer dans le village</button>
      </section>`, false);
  }

  /** Conseil des premiers pas, affiché tant qu'il sert (tips.ts) ; `{action}` y devient la touche du joueur. */
  setAdvice(text: string | null, onClose?: () => void): void {
    if (text === this.advice) return;
    this.advice = text;
    this.adviceEl.innerHTML = text === null ? '' : `<div class="advice ui-parch"><span>${escapeText(text).replace(/\{(\w+)\}/g, (_, a: KeyAction) => `<kbd>${escapeText(keyLabel(this.input.keymap[a].slice(0, 1)))}</kbd>`)}</span><button type="button" class="ui-close" aria-label="Fermer ce conseil">${icon('close')}</button></div>`;
    this.adviceEl.querySelector('button')?.addEventListener('click', () => onClose?.());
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

  openHome(view: HomeSheetView, onBuild: (id: string) => void): void {
    this.modalMode = 'home';
    this.onBuild = onBuild;
    this.show(this.homeHtml(view), false);
  }

  refreshHome(view: HomeSheetView): void {
    if (this.modalMode === 'home') this.show(this.homeHtml(view), true);
  }

  /** Carte de l'île, avec le contenu donné à `setMap`. */
  openMap(live: MapLive): void {
    this.modalMode = 'map';
    this.show(this.map.html(live), false);
    this.map.open(this.modalEl, live);
  }

  closeModal(): void {
    if (this.modalMode === 'map') this.map.close();
    this.modalMode = null;
    this.lastJournal = null;
    this.lastNpc = null;
    this.modalEl.hidden = true;
    this.modalEl.innerHTML = '';
    backClose(this.backModal);
    this.setInert(false);
    this.modalReturn?.focus({ preventScroll: true });
    this.modalReturn = null;
  }

  /** Le HUD derrière une feuille ouverte sort de l'ordre de tabulation ; statut et notifications restent annoncés. */
  private setInert(on: boolean): void {
    for (const el of this.hudEl.children) if (el !== this.modalEl && !el.classList.contains('top')) (el as HTMLElement).inert = on;
  }

  private renderModal(keep = false): void {
    if (this.modalMode === 'journal' && this.lastJournal) {
      this.show(this.journalHtml(this.lastJournal), keep);
      this.paintBagWait(this.potion.sec);
    } else if (this.modalMode === 'npc' && this.lastNpc) this.show(this.npcHtml(this.lastNpc), keep);
  }

  /**
   * `keep` : rafraîchissement d'une feuille déjà ouverte (un `progress` arrive à chaque monstre tué
   * ou pièce gagnée) : le défilement est conservé. Le focus revient sur le même contrôle s'il existe
   * encore, sinon sur ✕ ; à l'ouverture il part sur ✕ et sera rendu à la fermeture.
   */
  private show(html: string, keep: boolean): void {
    const active = document.activeElement;
    const top = keep ? this.modalEl.querySelector('.body')?.scrollTop ?? 0 : 0;
    const key = active && this.modalEl.contains(active) ? focusKey(active) : '';
    if (this.modalEl.hidden) {
      this.modalReturn = active instanceof HTMLElement ? active : null;
      this.setInert(true);
      backOpen(this.backModal);
    }
    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `${html}<div class="tip" id="hud-tip" role="tooltip" hidden></div>`;
    const body = this.modalEl.querySelector('.body');
    if (body) body.scrollTop = top;
    ((key && this.modalEl.querySelector<HTMLElement>(key)) || this.modalEl.querySelector<HTMLElement>('.close'))?.focus({ preventScroll: true });
  }

  /** Infobulle de l'objet sous le pointeur ou au focus, au-dessus de sa case. */
  private tip(target: Element | null): void {
    const el = this.modalEl.querySelector<HTMLElement>('#hud-tip'), on = target?.closest<HTMLElement>('[data-tip]');
    if (!el) return;
    el.hidden = !on;
    if (!on) return;
    el.innerHTML = `<b>${escapeText(on.dataset.tipName ?? '')}</b>${escapeText(on.dataset.tip ?? '')}`;
    const r = on.getBoundingClientRect();
    const x = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, r.left + r.width / 2 - el.offsetWidth / 2));
    el.style.transform = `translate(${x}px,${r.top - el.offsetHeight - 8 > 8 ? r.top - el.offsetHeight - 8 : r.bottom + 8}px)`;
  }

  /** En-tête commun : titre, sous-titre, bourse, fermer. */
  private head(title: string, sub: string, seal = ''): string {
    return `<header>${seal}<div class="head"><h2>${escapeText(title)}</h2>${sub ? `<span class="sub">${escapeText(sub)}</span>` : ''}</div><span class="purse">${icon('coin')} ${num(this.gold)} or</span><button type="button" class="ui-close close" aria-label="Fermer">${icon('close')}</button></header>`;
  }

  private questCardHtml(q: QuestFullView, action: 'accept' | 'turnin' | 'abandon' | null, acceptLabel = 'Accepter la quête'): string {
    const id = escapeText(q.id);
    const btn = action === 'accept' ? `<button type="button" class="ui-btn primary" data-accept="${id}">${acceptLabel}</button>`
      : action === 'turnin' ? `<button type="button" class="ui-btn primary" data-turnin="${id}">Rendre la quête</button>`
        : action === 'abandon' ? `<button type="button" class="ui-btn" data-abandon="${id}" data-confirm="Confirmer l’abandon">Abandonner</button>` : '';
    const who = action === 'turnin' ? '' : q.ready ? `Prête : va voir ${q.turnInName}` : action === 'accept' && q.giverName === q.turnInName ? '' : `À rendre à ${q.turnInName}`;
    return `
      <article class="qcard ui-parch" data-ready="${q.ready}">
        <h3>${escapeText(q.title)}</h3>
        <p>${escapeText(q.summary)}</p>
        ${objsHtml(q.objectives)}
        <div class="reward">Récompense ${q.rewards.map((r) => `<span class="chip">${icon(REWARD_ICONS[r.kind])}${escapeText(r.text)}</span>`).join('')}</div>
        ${btn || who || q.note ? `<div class="actions"><span class="hint">${escapeText([q.note, who].filter(Boolean).join('. '))}</span>${btn}</div>` : ''}
      </article>`;
  }

  private journalHtml(v: JournalView): string {
    const tab = (id: Hud['journalTab'], glyph: IconId, label: string): string => `<button type="button" data-jtab="${id}" aria-pressed="${this.journalTab === id}">${icon(glyph)}${label}</button>`;
    const quests = `
      <ul class="grid">${v.active.map((q) => `<li>${this.questCardHtml(q, 'abandon')}</li>`).join('')}</ul>
      ${v.active.length ? '' : '<p class="empty">Aucune quête en cours. Parle aux habitants marqués d’un « ! » sur la carte.</p>'}
      ${v.completed.length ? `<h3 class="section-title">Quêtes terminées : ${v.completed.length}</h3><ul class="done">${v.completed.map((q) => `<li>${icon('check')}${escapeText(q.title)}</li>`).join('')}</ul>` : ''}`;
    return `
      <div class="sheet tall ui-frame" role="dialog" aria-modal="true" aria-label="Journal de quêtes et sac">
        ${this.head('Journal', '')}
        <div class="ui-tabs">${tab('quests', 'scroll', `Quêtes (${v.active.length})`)}${tab('bag', 'bag', `Sac (${v.items.length})`)}${tab('collection', 'star', `Collection (${v.clog?.discovered ?? 0}/${v.clog?.entries ?? 0})`)}</div>
        <div class="body">${this.journalTab === 'quests' ? quests : this.journalTab === 'bag' ? this.bagHtml(v) : this.collectionHtml(v)}</div>
      </div>`;
  }

  /** Sac : une case par objet, sa fiche à côté, puis l'équipement porté. */
  private bagHtml(v: JournalView): string {
    const it = v.items.find((i) => i.id === this.bagItem) ?? v.items[0];
    const cells = v.items.map((i) => `<button type="button" class="cell" data-item="${escapeText(i.id)}" aria-pressed="${i === it}" aria-label="${escapeText(i.name)}, ${i.count}" data-tip-name="${escapeText(i.name)}" data-tip="${escapeText(i.description)}">${escapeText(i.icon)}<span class="n" aria-hidden="true">${i.count}</span></button>`).join('')
      + '<span class="cell" data-empty="true"></span>'.repeat(Math.max(0, 24 - v.items.length));
    const detail = it ? `
      <div class="detail ui-parch">
        <h3>${escapeText(it.name)}</h3>
        <p>${escapeText(it.description)}</p>
        ${it.sell ? `<p class="hint">Mira t’en donne ${it.sell} or pièce.</p>` : ''}
        ${it.usable ? `<button type="button" class="ui-btn primary" data-use="${escapeText(it.id)}">Utiliser</button><span class="why"></span>` : ''}
      </div>` : '<p class="empty">Sac vide. Les monstres y laisseront leur butin.</p>';
    const gear = (v.gear ?? []).map((g) => `<div class="ware"><span class="cell" aria-hidden="true">${icon(g.slot === 'weapon' ? 'sword' : 'shield')}</span><span class="txt"><b>${escapeText(g.current?.name ?? (g.slot === 'weapon' ? 'Arme de départ' : 'Tenue de départ'))}</b><small>${g.current ? gearBonus(g.slot, g.current.bonus) : 'Bruni peut l’améliorer'}</small>${tierHtml(g)}</span></div>`).join('');
    return `<div class="bag"><div class="cells">${cells}</div><div class="grid">${detail}${gear ? `<h3 class="section-title">Équipement</h3>${gear}` : ''}</div></div>`;
  }

  private changeClogPage(d: number): void { const n = this.lastJournal?.catalog?.zones.length ?? 0; this.clogPage = Math.max(0, Math.min(Math.max(0, n - 1), this.clogPage + d)); if (this.modalMode === 'journal') this.renderModal(true); }

  private collectionHtml(v: JournalView): string {
    const log = v.clog, cat = v.catalog, zone = cat?.zones[Math.min(this.clogPage, cat.zones.length - 1)];
    if (!log || !cat || !zone) return '<p class="empty">Collection indisponible. Reconnecte-toi pour la charger.</p>';
    const row = (glyph: string, name: string, detail: string, aria: string, extra = ''): string =>
      `<li class="ware" aria-label="${escapeText(aria)}"><span class="cell" aria-hidden="true">${glyph}</span><span class="txt"><b>${escapeText(name)}</b><small>${escapeText(detail)}</small></span>${extra}</li>`;
    const itemName = (id: string): string => cat.items.find((i) => i.id === id)?.name ?? id;
    const section = (aria: string, rows: string[], none: string): string => `<ul class="grid" role="list" aria-label="${escapeText(aria)}">${rows.join('') || `<li class="empty">${none}</li>`}</ul>`;
    let body: string;
    if (this.clogTab === 'bestiary') {
      const seen = zone.mobs.filter((m) => log.bestiary[m.type]?.seen).length;
      body = section(bestiaryAria(zone.name, seen, zone.mobs.length), zone.mobs.map((zm) => {
        const b = log.bestiary[zm.type], m = cat.mobs.find((x) => x.type === zm.type), kind = m?.elite ? 'élite' : 'commun';
        const loots = (b?.loots ?? []).map(itemName).join(', ');
        return b?.seen
          ? row(icon(m?.elite ? 'skull' : 'claws'), zm.name, `Niveau ${zm.level}, ${kind}, ${m?.maxHp ?? '?'} PV. ${loots ? `Butin : ${loots}` : 'Aucun butin connu'}`, `${zm.name}, ${kind}, vaincu ${b.kills} fois${loots ? `, butin : ${loots}` : ''}`, `<b>×${b.kills}</b>`)
          : row('?', 'Monstre inconnu', `Niveau ${zm.level}, ${kind}. À rencontrer`, `Monstre inconnu, niveau ${zm.level}, ${kind}`);
      }), 'Aucun monstre.');
    } else if (this.clogTab === 'collection') {
      const ids = log.zoneItems[zone.id] ?? [], found = ids.filter((id) => log.collection.includes(id)).length;
      body = section(`Collection ${zone.name}, ${found} sur ${ids.length} objets trouvés`, ids.map((id) => {
        const it = cat.items.find((x) => x.id === id), has = log.collection.includes(id), gear = /^(arme|armure)-(\d+)$/.exec(id);
        const name = it?.name ?? (gear ? `${gear[1] === 'arme' ? 'Arme' : 'Armure'} de palier ${gear[2]}` : id);
        return row(has ? escapeText(it?.icon ?? '') || icon(gear?.[1] === 'armure' ? 'shield' : 'sword') : '?', has ? name : 'Objet inconnu', has ? 'Trouvé' : gear ? 'S’obtient à la forge de Bruni' : 'À trouver dans cette zone', `${name}, ${has ? 'trouvé' : 'à trouver'}`, has ? icon('check') : '');
      }), 'Aucun objet à collectionner ici.');
    } else {
      const npcs = cat.npcs.filter((n) => n.zone === zone.id || (zone.id === cat.zones[0].id && !n.zone)), met = npcs.filter((n) => log.npcs.includes(n.id)).length;
      body = section(`Exploration ${zone.name}, ${met} sur ${npcs.length} habitants rencontrés`, npcs.map((n) => (log.npcs.includes(n.id)
        ? row(escapeText(initial(n.name)), n.name, n.role, `${n.name}, rencontré`, icon('check')) : row('?', 'Habitant inconnu', 'À rencontrer', 'Habitant inconnu'))), 'Personne ne vit ici.');
    }
    const pct = Math.round(log.exploration[zone.id] ?? 0), i = cat.zones.indexOf(zone);
    const page = (d: number, label: string, glyph: string, off: boolean): string => `<button type="button" class="ui-btn" data-clog-page="${d}" aria-label="${label}"${off ? ' aria-disabled="true"' : ''}>${glyph}</button>`;
    return `
      <div class="pager">${page(-1, 'Zone précédente', '‹', i === 0)}<h3>${escapeText(zone.name)}<small>Zone ${i + 1} sur ${cat.zones.length}, explorée à ${pct} %</small></h3>${page(1, 'Zone suivante', '›', i === cat.zones.length - 1)}</div>
      <p class="tiers">Paliers ${[25, 50, 75, 100].map((t) => { const done = log.rewards.includes(`${zone.id}:${t}`); return `<span data-done="${done}">${done ? icon('check') : ''} ${t} %</span>`; }).join('')}</p>
      <div class="ui-tabs">${([['bestiary', 'Bestiaire'], ['collection', 'Objets'], ['exploration', 'Habitants']] as const).map(([k, l]) => `<button type="button" data-clog-tab="${k}" aria-pressed="${this.clogTab === k}">${l}</button>`).join('')}</div>
      ${body}
      ${v.herbarium ? `<h3 class="section-title">Herbier : ${v.herbarium.filter((f) => f.found).length} sur ${v.herbarium.length}</h3><p class="tiers">${v.herbarium.map((f) => `<span data-done="${f.found}">${f.found ? icon('check') : ''} ${escapeText(`${f.icon} ${f.name}`)}</span>`).join('')}</p>` : ''}
      ${log.medallion ? `<p class="section-note">${icon('star')} Médaillon du naturaliste : les ${cat.zones.length} zones complètes à 100 %.</p>` : ''}
      ${log.titles.length ? `<p class="section-note">Titre : ${escapeText(log.titles.at(-1)!)}</p>` : ''}`;
  }

  private npcHtml(v: NpcDialogView): string {
    const cards = (list: QuestFullView[], action: 'accept' | 'turnin' | null, label?: string): string => (list.length ? `<ul class="grid">${list.map((q) => `<li>${this.questCardHtml(q, action, label)}</li>`).join('')}</ul>` : '');
    const titled = (title: string, html: string): string => (html ? `<h3 class="section-title">${title}</h3>${html}` : '');
    const shop = v.shop.map((s) => {
      // Trop cher : le bouton reste atteignable au clavier (aria-disabled) et dit pourquoi, en clair.
      const why = s.canAfford ? '' : `Il te manque ${Math.max(1, s.price - this.gold)} or`;
      return ware(s.icon ?? '🧪', s.name, s.description, `<button type="button" class="ui-btn" data-buy="${escapeText(s.item)}" aria-disabled="${!s.canAfford}" aria-label="Acheter ${escapeText(s.name)} pour ${s.price} or${why ? `. ${why}` : ''}">Acheter ${s.price} or</button><span class="why">${why}</span>`);
    }).join('');
    const sell = v.sell.map((s) => ware(s.icon, `${s.name} ×${s.count}`, `${s.price} or pièce`, `
      <button type="button" class="ui-btn" data-sell="${escapeText(s.item)}" data-count="1" aria-label="Vendre 1 ${escapeText(s.name)} pour ${s.price} or">Vendre 1</button>
      ${s.count > 1 ? `<button type="button" class="ui-btn" data-sell="${escapeText(s.item)}" data-count="${s.count}" data-confirm="Confirmer" aria-label="Tout vendre : ${s.count} × ${escapeText(s.name)} pour ${s.count * s.price} or">Tout vendre, ${s.count * s.price} or</button>` : ''}`)).join('');
    // shortcut: délai figé à l'ouverture (re-rendu à chaque `progress`) ; un minuteur s'il doit défiler feuille ouverte.
    const contracts = v.contracts?.from ? `<p class="empty">Des contrats chaque jour, dès le niveau ${v.contracts.from}.</p>` : v.contracts ? `<p class="section-note">De nouveaux contrats arrivent dans ${escapeText(v.contracts.resetIn)}.</p>${cards(v.contracts.offers, 'accept', 'Accepter le contrat') || '<p class="empty">Aucun contrat à prendre aujourd’hui.</p>'}` : '';
    const all = titled('À rendre', cards(v.turnIns, 'turnin')) + titled('Quêtes proposées', cards(v.offers, 'accept')) + titled('Prime de chasse', cards(v.bounty ? [v.bounty] : [], 'accept', 'Accepter la prime'))
      + titled('Contrats du jour', contracts) + titled('En cours', cards(v.inProgress, null)) + (v.garden ? gardenHtml(v.garden, this.gold) : '')
      + (v.shop.length ? titled('Boutique', `<ul class="grid">${shop}</ul>`) + titled('Revente', sell ? `<ul class="grid">${sell}</ul>` : '<p class="empty">Rien à revendre : rapporte ici le butin des monstres.</p>') : '')
      + (v.forge ? titled('Forge', `<ul class="grid">${v.forge.map((f) => `<li>${this.forgeHtml(f)}</li>`).join('')}</ul>`) : '');
    return `
      <div class="sheet ui-frame" role="dialog" aria-modal="true" aria-label="Dialogue avec ${escapeText(v.npc.name)}">
        ${this.head(v.npc.name, v.npc.role, `<span class="seal" aria-hidden="true">${escapeText(initial(v.npc.name))}</span>`)}
        <div class="body">
          <p class="speech ui-parch">${escapeText(v.greeting)}</p>
          ${all}
        </div>
      </div>`;
  }

  /** Un emplacement chez la forgeronne : palier porté, suivant, coût possédé et requis, « Améliorer ». */
  private forgeHtml(f: ForgeSlotView): string {
    const name = f.slot === 'weapon' ? 'l’arme' : 'l’armure';
    const side = (label: string, t: GearTierView | null): string => `<div>${label}<b>${t ? escapeText(t.name) : 'Équipement de départ'}</b>${t ? gearBonus(f.slot, t.bonus) : 'Aucun bonus'}</div>`;
    return `
      <article class="qcard ui-parch">
        <h3>${f.slot === 'weapon' ? 'Arme' : 'Armure'}</h3>
        ${tierHtml(f)}
        ${f.next ? `<div class="step">${side('Portée', f.current)}${icon('arrow')}${side('Suivante', f.next)}</div>
        ${objsHtml(f.cost)}
        <div class="actions"><span class="why">${escapeText(f.why)}</span><button type="button" class="ui-btn primary" data-upgrade="${f.slot}" aria-disabled="${f.why !== ''}" aria-label="Améliorer ${name} : ${escapeText(f.next.name)}${f.why ? `. ${escapeText(f.why)}` : ''}">Améliorer ${name}</button></div>`
    : `<div class="step">${side('Portée', f.current)}</div><p>Bruni ne peut pas faire mieux.</p>`}
      </article>`;
  }

  /** Le foyer : les pièces construites et leurs meubles, puis celles qui restent à bâtir. */
  private homeHtml(v: HomeSheetView): string {
    const card = (e: HomeEntryView, note = ''): string => `
      <li><article class="qcard ui-parch">
        <h3>${escapeText(`${e.icon} ${e.name}`)}</h3>
        <p>${escapeText(e.description)}</p>
        ${e.owned ? `<p class="hint">${icon('check')} Construit</p>` : `${objsHtml(e.cost)}
        <div class="actions"><span class="hint">${escapeText(e.why || note)}</span><button type="button" class="ui-btn primary" data-build="${e.id}" aria-disabled="${e.why !== ''}" aria-label="${escapeText(`Construire : ${e.name}${e.why && `. ${e.why}`}`)}">Construire</button></div>`}
      </article></li>`;
    const todo = v.rooms.filter((r) => !r.owned), inside = (r: HomeEntryView): HomeEntryView[] => v.furniture.filter((f) => f.room === r.id);
    return `
      <div class="sheet tall ui-frame" role="dialog" aria-modal="true" aria-label="Ton foyer">
        ${this.head('Ton foyer', 'La chaumière du village')}
        <div class="body">
          <p class="section-note">Chaque pièce se paie en or et en butin, puis se meuble. Rien ici ne rend plus fort : c’est chez toi, voilà tout.</p>
          ${v.rooms.filter((r) => r.owned).map((r) => `<h3 class="section-title">${escapeText(`${r.icon} ${r.name}`)} : ${inside(r).filter((f) => f.owned).length} sur ${inside(r).length}</h3>
          ${r.id === 'salle-des-trophees' ? `<p class="tiers">${v.trophies.map((t) => `<span>${escapeText(t)}</span>`).join('')}</p>` : ''}<ul class="grid">${inside(r).map((f) => card(f)).join('')}</ul>`).join('')}
          ${todo.length ? `<h3 class="section-title">À construire</h3><ul class="grid">${todo.map((r) => card(r, `${inside(r).length} meubles y trouveront leur place.`)).join('')}</ul>` : ''}
        </div>
      </div>`;
  }

  /** Clics d'une feuille, délégués : fond et ✕ ferment, les boutons data-* agissent. */
  private onModalClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    if (t === this.modalEl || t.closest('.close')) { this.closeModal(); return; }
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
    else if (d.item) { this.bagItem = d.item; this.renderModal(true); }
    else if (d.clogTab === 'bestiary' || d.clogTab === 'collection' || d.clogTab === 'exploration') { this.clogTab = d.clogTab; this.renderModal(true); }
    else if (d.clogPage) this.changeClogPage(Number(d.clogPage) || 0);
    else if (d.waypoint) { this.opts.onWaypoint?.(d.waypoint); this.closeModal(); }
    else if (d.abandon) this.journalHandlers?.onAbandon(d.abandon);
    else if (d.use) this.journalHandlers?.onUse(d.use);
    else if (d.accept) this.npcHandlers?.onAccept(d.accept);
    else if (d.turnin) this.npcHandlers?.onTurnIn(d.turnin);
    else if (d.buy) this.npcHandlers?.onBuy(d.buy);
    else if (d.sell) this.npcHandlers?.onSell(d.sell, Number(d.count) || 1);
    else if (d.upgrade === 'weapon' || d.upgrade === 'armor') this.npcHandlers?.onUpgrade(d.upgrade);
    else if (d.garden) this.npcHandlers?.onGarden(d.garden as GardenAction, d.seed);
    else if (d.build) this.onBuild?.(d.build);
  }

  dispose(): void {
    this.npcLabelEls.clear();
    this.places = [];
    this.closeModal();
    this.map.dispose();
    document.getElementById('hud-boss')?.remove();
    this.mount.innerHTML = '';
  }

  /**
   * Boss (désactivé côté serveur, `BOSS_ENABLED`) : nom, PV, compte à rebours de sa frappe tant que `windupIn` > 0
   * (ms restantes données par le serveur, sans dépendre de l'horloge du client). L'urgence est écrite, pas que colorée.
   */
  setBoss(b: { name: string; hp: number; maxHp: number; level: number; tier: number; marker: string; windupIn?: number; windup?: boolean } | null): void {
    let el = document.getElementById('hud-boss');
    if (!b) { el?.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'hud-boss'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
    const left = Math.max(0, Math.round(b.windupIn ?? 0));
    el.innerHTML = `<b>${escapeText(b.marker)} ${escapeText(b.name)}, niveau ${b.level}, palier ${b.tier}</b>
      <div class="bar" role="progressbar" aria-label="PV du boss" aria-valuenow="${b.hp}" aria-valuemin="0" aria-valuemax="${b.maxHp}"><i style="transform:scaleX(${Math.max(0, Math.min(1, b.hp / b.maxHp)).toFixed(3)})"></i><span>${b.hp} / ${b.maxHp}</span></div>
      ${left > 0 || b.windup ? `<p>${icon('warn')} ${left > 0 ? `Il frappe dans ${left} ms` : 'Il frappe'} : esquive (F) ou sors de la zone</p>` : ''}`;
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
/** Initiale enluminée d'un habitant : celle de son dernier nom propre (« Maire Aldric » → A). */
const initial = (name: string): string => /\p{Lu}(?=[^\s]*$)/u.exec(name)?.[0] ?? name[0];
/** Objectifs ou coût : coche ou losange, libellé, possédé / requis. */
const objsHtml = (list: ReadonlyArray<{ label: string; have: number; need: number }>): string =>
  `<ul class="objs">${list.map((o) => { const done = o.have >= o.need; return `<li data-done="${done}">${icon(done ? 'check' : 'goal')}<span>${escapeText(o.label)}</span><b>${num(o.have)}/${num(o.need)}</b></li>`; }).join('')}</ul>`;
/** Marchandise : icône, nom, détail, boutons. */
const ware = (glyph: string, name: string, text: string, act: string): string =>
  `<li class="ware"><span class="cell" aria-hidden="true">${escapeText(glyph)}</span><span class="txt"><b>${escapeText(name)}</b><small>${escapeText(text)}</small></span><span class="act">${act}</span></li>`;
/** Jardin de Sylvie : la parcelle du joueur, puis les graines à planter, acheter ou débloquer. */
export function gardenHtml(g: GardenView, gold: number): string {
  const ripe = g.planted !== '' && g.ripeIn === '';
  const btn = (action: GardenAction, seed: string, label: string, aria: string, off = ''): string =>
    `<button type="button" class="ui-btn${action === 'plant' ? ' primary' : ''}" data-garden="${action}" data-seed="${seed}" aria-disabled="${off !== ''}" aria-label="${escapeText(off ? `${aria}. ${off}` : aria)}">${label}</button>`;
  const seeds = g.seeds.map((s) => {
    const lack = s.basket.find((b) => b.have < b.need), short = s.price > gold ? `Il te manque ${s.price - gold} or` : '';
    return s.unlocked
      ? ware(s.icon, s.name, `${s.have || 'Aucune'} en sac`, `${s.have > 0 && g.planted === '' ? btn('plant', s.id, 'Planter', `Planter : ${s.name}`) : ''}${btn('seed', s.id, `Acheter ${s.price} or`, `Acheter ${s.name} pour ${s.price} or`, short)}<span class="why">${short}</span>`)
      : ware(s.icon, s.name, `Contre ${s.basket.map((b) => `${b.name} ${b.have}/${b.need}`).join(', ')}`, btn('unlock-seed', s.id, 'Échanger', `Échanger un panier contre : ${s.name}`, lack ? `Il te manque ${lack.need - lack.have} × ${lack.name}` : ''));
  });
  return `<h3 class="section-title">Ta parcelle</h3>
    <article class="qcard ui-parch" data-ready="${ripe}">
      <p>${g.planted === '' ? 'Vide. Plante une graine : la fleur se cueille le lendemain.' : escapeText(ripe ? `${g.planted}, éclose.` : `${g.planted}. Elle pousse encore : à cueillir dans ${g.ripeIn}.`)}</p>
      ${ripe ? '<div class="actions"><button type="button" class="ui-btn primary" data-garden="harvest">Cueillir</button></div>' : ''}
    </article>
    <h3 class="section-title">Graines</h3><ul class="grid">${seeds.join('')}</ul>`;
}
const tierHtml = (g: { tier: number; max: number }): string =>
  `<span class="tier" role="img" aria-label="Palier ${g.tier} sur ${g.max}">${Array.from({ length: g.max }, (_, i) => `<i data-on="${i < g.tier}"></i>`).join('')}</span>`;
