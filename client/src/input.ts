// Gestion d'entrées accessible & remappable.
// - Clavier : **ZQSD (AZERTY, France)** + flèches. Matching sur la LETTRE PRODUITE (event.key),
//   pas la touche physique QWERTY (event.code) -> fonctionne sur clavier AZERTY. WASD retiré.
//   event.code réservé aux touches sans lettre (flèches, Espace, Entrée). Pas de timing serré.
// - Tactile : joystick virtuel (pointer events) + bouton d'action, cibles ≥44px.
// - Souris/desktop : bouger au clavier ; (clic-sol à ajouter). Compétence via touche remappable.
//
// Orientation (vérifié Babylon LEFT-HANDED + caméra top-down) : écran-haut=-Z, écran-droite=-X.
// Le horizontal est inversé pour que écran-droite == droite. Vertical déjà correct.

import type { AbilityId } from './combat';

export type MoveInput = { x: number; z: number }; // -1..1, normalisé (x=écran-droite, z=écran-bas)

export type KeyAction = 'forward' | 'back' | 'left' | 'right' | 'action' | 'skill' | 'dodge' | 'potion' | 'interact' | 'journal' | 'chat' | 'map' | 'home';

type UiAction = 'potion' | 'interact' | 'journal' | 'chat' | 'map' | 'home';

// Remapping-ready : lettres (event.key) + codes (event.code) pour touches sans lettre, insensible à la casse.
export type Keymap = Record<KeyAction, string[]>;

export const DEFAULT_KEYMAP: Keymap = {
  // ZQSD AZERTY (lettres) + flèches. (WASD retiré.)
  forward: ['z', 'ArrowUp'],
  back: ['s', 'ArrowDown'],
  left: ['q', 'ArrowLeft'],
  right: ['d', 'ArrowRight'],
  action: ['Space', 'Enter', ' ', 'space', 'enter'], // attaque de base
  skill: ['e'],   // compétence (cooldown long)
  dodge: ['f'],   // esquive (i-frames)
  potion: ['r'],  // potion rapide (même place en AZERTY et en QWERTY, à côté de E et F)
  interact: ['t'], // parler au PNJ le plus proche
  journal: ['j'],  // journal de quêtes / sac
  chat: ['c'],     // chat
  map: ['m'],      // carte du monde
  home: ['h'],     // foyer personnel
};

/** Action clavier -> capacité envoyée au serveur. */
export const ABILITY_BY_ACTION: Record<'action' | 'skill' | 'dodge', AbilityId> = {
  action: 'basic',
  skill: 'skill',
  dodge: 'dodge',
};

const KEY_NAMES: Record<string, string> = {
  ' ': 'Espace', space: 'Espace', enter: 'Entrée', numpadenter: 'Entrée', escape: 'Échap',
  arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→',
  shiftleft: 'Maj gauche', shiftright: 'Maj droite', controlleft: 'Ctrl gauche', controlright: 'Ctrl droite',
  altleft: 'Alt gauche', altright: 'Alt droite', backspace: 'Retour arrière', delete: 'Suppr',
};

/** Libellé lisible des touches d'une action : traduit et sans doublon (« Espace / Entrée », « Z / ↑ »). */
export function keyLabel(keys: string[]): string {
  const names = keys.map((k) => KEY_NAMES[k.toLowerCase()] ?? (k.length === 1 ? k.toUpperCase() : k));
  return [...new Set(names)].join(' / ');
}

// --- Geste « retour » (Android, bouton Précédent) -----------------------------------------
// Une surcouche ouverte (feuille, menu, chat) empile une entrée d'historique : le retour système
// la referme au lieu de quitter le jeu. Fermée autrement (✕, Échap), elle rend son entrée.
const backClosers: Array<() => void> = [];
let backSpare = 0; // entrées libérées par une fermeture, rendues au tour de boucle suivant si rien ne les reprend
let backOwn = 0;   // retours que nous avons nous-mêmes demandés : à ne pas prendre pour un geste

export function backOpen(close: () => void): void {
  backClosers.push(close);
  // Fermer une feuille pour en ouvrir une autre dans la même tâche : l'entrée libérée est reprise
  // (un back() suivi d'un pushState immédiat pourrait laisser la nouvelle feuille sans entrée).
  if (backSpare > 0) backSpare -= 1;
  else history.pushState(null, '');
}
export function backClose(close: () => void): void {
  const i = backClosers.lastIndexOf(close);
  if (i < 0) return; // déjà refermée par le retour système
  backClosers.splice(i, 1);
  backSpare += 1;
  setTimeout(() => {
    if (backSpare === 0) return;
    backSpare -= 1;
    backOwn += 1;
    history.back();
  }, 0);
}
/** Écouteur `popstate` (posé par InputManager). */
export function backPop(): void {
  if (backOwn > 0) backOwn -= 1;
  else backClosers.pop()?.();
}

/**
 * Espace et Entrée : la touche va-t-elle au contrôle qui a le focus plutôt qu'au jeu ?
 * Un champ de saisie la garde toujours. Un bouton ou un lien la garde quand on navigue au clavier
 * (`nav` : Tab pressé, ou focus dans une feuille ou le menu) ; laissé au focus par un simple clic
 * de souris sur le HUD, il ne la garde pas : Espace reste l'attaque.
 */
export function keyGoesToControl(key: string, tag: string, nav: boolean): boolean {
  if (key !== ' ' && key !== 'Enter') return false;
  return /^(INPUT|SELECT|TEXTAREA)$/.test(tag) || (nav && /^(BUTTON|A)$/.test(tag));
}

const KEYMAP_KEY = 'mmorpg.keymap.v1';

/** Charge le keymap persistant (remap), en gardant des valeurs sûres. */
export function loadKeymap(): Keymap {
  try {
    const raw = localStorage.getItem(KEYMAP_KEY);
    if (!raw) return structuredClone(DEFAULT_KEYMAP);
    const parsed = JSON.parse(raw) as Partial<Keymap>;
    const out = structuredClone(DEFAULT_KEYMAP);
    for (const action of Object.keys(DEFAULT_KEYMAP) as KeyAction[]) {
      const v = parsed[action];
      if (Array.isArray(v) && v.length > 0 && v.every((k) => typeof k === 'string' && k.length > 0)) out[action] = v.slice(0, 4);
    }
    return out;
  } catch { return structuredClone(DEFAULT_KEYMAP); }
}

export function saveKeymap(k: Keymap): void {
  try { localStorage.setItem(KEYMAP_KEY, JSON.stringify(k)); } catch { /* quota / mode privé */ }
}

export class InputManager {
  keymap: Keymap = loadKeymap();

  private pressedCodes = new Set<string>();
  private pressedKeys = new Set<string>(); // event.key normalisé
  private queuedAbilities: AbilityId[] = [];
  private queuedUi = new Set<UiAction>();
  private tabbing = false; // navigation au clavier en cours : Tab l'ouvre, un clic ou un toucher la ferme

  // Joystick tactile : vecteur -1..1
  touchMove: MoveInput = { x: 0, z: 0 };

  readonly touchEnabled: boolean;

  constructor(target: Window = window) {
    this.touchEnabled =
      'ontouchstart' in target || (navigator.maxTouchPoints ?? 0) > 0 || matchMedia('(pointer: coarse)').matches;

    target.addEventListener('keydown', this.onKeyDown, { passive: false });
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.clear);
    target.addEventListener('popstate', backPop);
    target.addEventListener('pointerdown', this.onPointerDown);
  }

  dispose(target: Window = window): void {
    target.removeEventListener('keydown', this.onKeyDown);
    target.removeEventListener('keyup', this.onKeyUp);
    target.removeEventListener('blur', this.clear);
    target.removeEventListener('popstate', backPop);
    target.removeEventListener('pointerdown', this.onPointerDown);
  }

  // --- Clavier -------------------------------------------------------------
  private onKeyDown = (e: KeyboardEvent): void => {
    // On ne bloque pas les raccourcis navigateur avec modificateurs.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Tab') this.tabbing = true;
    const el = e.target instanceof Element ? e.target : null;
    const tag = el?.tagName ?? '';
    if (keyGoesToControl(e.key, tag, this.tabbing || !!el?.closest('[role="dialog"]'))) return; // le contrôle s'active, pas d'attaque
    // Bouton du HUD gardé au focus par un clic de souris : la touche reste au jeu, il ne se réactive pas.
    if (keyGoesToControl(e.key, tag, true)) e.preventDefault();
    this.pressedCodes.add(e.code);
    this.pressedKeys.add(e.key.toLowerCase());
    // Une frappe = une intention (pas de répétition auto tant que la touche reste enfoncée).
    if (!e.repeat) {
      for (const action of ['action', 'skill', 'dodge'] as const) {
        if (this.matches(action, e.code, e.key)) this.queueAbility(ABILITY_BY_ACTION[action]);
      }
      for (const ui of ['potion', 'interact', 'journal', 'chat', 'map', 'home'] as const) {
        if (this.matches(ui, e.code, e.key)) this.queuedUi.add(ui);
      }
    }
    if (this.matches('action', e.code, e.key)) {
      // Empêche le scroll Space sans bloquer le reste.
      if (e.code === 'Space' || e.key === ' ') e.preventDefault();
    }
    if (e.code.startsWith('Arrow')) e.preventDefault();
  };

  private onPointerDown = (): void => { this.tabbing = false; };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.pressedCodes.delete(e.code);
    this.pressedKeys.delete(e.key.toLowerCase());
  };

  private clear = (): void => {
    this.pressedCodes.clear();
    this.pressedKeys.clear();
  };

  private matches(action: KeyAction, code: string, key: string): boolean {
    const keys = this.keymap[action];
    const c = code.toLowerCase();
    const k = key.toLowerCase();
    return keys.includes(code) || keys.includes(c) || keys.includes(k) || keys.some((x) => x.toLowerCase() === k || x.toLowerCase() === c);
  }

  private isDown(action: KeyAction): boolean {
    const keys = this.keymap[action];
    for (const k of keys) {
      const lk = k.toLowerCase();
      // lettre produite (AZERTY-safe) + code physique (flèches/touches sans lettre)
      if (this.pressedKeys.has(lk)) return true;
      if (this.pressedCodes.has(k) || this.pressedCodes.has(lk)) return true;
    }
    return false;
  }

  // --- Lecture -------------------------------------------------------------
  getMove(): MoveInput {
    let x = 0;
    let z = 0;

    // Vertical (écran-haut=-Z) : déjà correct.
    if (this.isDown('forward')) z -= 1;
    if (this.isDown('back')) z += 1;

    // Horizontal INVERSÉ : Babylon left-handed + caméra top-down -> écran-droite = monde -X.
    // écran-gauche => monde +X ; écran-droite => monde -X.
    if (this.isDown('left')) x += 1;
    if (this.isDown('right')) x -= 1;

    // Combine clavier + joystick tactile (additif, borné). Horizontal joystick inversé aussi.
    x -= this.touchMove.x;
    z += this.touchMove.z;

    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  /** Capacité demandée depuis le dernier appel (priorité : attaque > compétence > esquive), sinon null. */
  consumeAbility(): AbilityId | null {
    if (this.queuedAbilities.length === 0) return null;
    const priority: AbilityId[] = ['basic', 'skill', 'dodge'];
    const next = priority.find((a) => this.queuedAbilities.includes(a)) ?? this.queuedAbilities[0];
    this.queuedAbilities = [];
    return next;
  }

  /** Vide la file d'intentions (ex. menu ouvert). */
  clearQueuedAbility(): void {
    this.queuedAbilities = [];
    this.queuedUi.clear();
  }

  /** Consomme une action d'UI (potion / parler / journal / chat / carte) si elle a été demandée. */
  consumeUi(action: UiAction): boolean {
    if (!this.queuedUi.has(action)) return false;
    this.queuedUi.delete(action);
    return true;
  }

  /** Applique un keymap remappé (menu) + persiste. */
  setKeymap(k: Keymap): void {
    this.keymap = structuredClone(k);
    saveKeymap(this.keymap);
  }

  // --- Tactile (appelé par le HUD) ----------------------------------------
  setTouchMove(v: MoveInput): void {
    this.touchMove = v;
  }

  queueTouchAbility(ability: AbilityId): void {
    this.queueAbility(ability);
  }

  private queueAbility(ability: AbilityId): void {
    if (this.queuedAbilities.length >= 4) this.queuedAbilities.shift();
    this.queuedAbilities.push(ability);
  }
}
