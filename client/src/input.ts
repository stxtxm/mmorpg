// Gestion d'entrées accessible & remappable.
// - Clavier : **ZQSD (AZERTY, France)** + flèches. Matching sur la LETTRE PRODUITE (event.key),
//   pas la touche physique QWERTY (event.code) -> fonctionne sur clavier AZERTY. WASD retiré.
//   event.code réservé aux touches sans lettre (flèches, Espace, Entrée). Pas de timing serré.
// - Tactile : joystick virtuel (pointer events) + bouton d'action, cibles ≥44px.
// - Souris/desktop : bouger au clavier ; (clic-sol à ajouter). Compétence via touche remappable.
//
// Orientation (vérifié Babylon LEFT-HANDED + caméra top-down) : écran-haut=-Z, écran-droite=-X.
// Le horizontal est inversé pour que écran-droite == droite. Vertical déjà correct.

export type MoveInput = { x: number; z: number }; // -1..1, normalisé (x=écran-droite, z=écran-bas)

export type KeyAction = 'forward' | 'back' | 'left' | 'right' | 'action';

// Remapping-ready : lettres (event.key) + codes (event.code) pour touches sans lettre, insensible à la casse.
export type Keymap = Record<KeyAction, string[]>;

export const DEFAULT_KEYMAP: Keymap = {
  // ZQSD AZERTY (lettres) + flèches. (WASD retiré.)
  forward: ['z', 'ArrowUp'],
  back: ['s', 'ArrowDown'],
  left: ['q', 'ArrowLeft'],
  right: ['d', 'ArrowRight'],
  action: ['Space', 'Enter', ' ', 'space', 'enter'],
};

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
  private actionQueued = false;

  // Joystick tactile : vecteur -1..1
  touchMove: MoveInput = { x: 0, z: 0 };
  // Bouton d'action tactile
  private touchActionQueued = false;

  readonly touchEnabled: boolean;

  constructor(target: Window = window) {
    this.touchEnabled =
      'ontouchstart' in target || (navigator.maxTouchPoints ?? 0) > 0 || matchMedia('(pointer: coarse)').matches;

    target.addEventListener('keydown', this.onKeyDown, { passive: false });
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.clear);
  }

  dispose(target: Window = window): void {
    target.removeEventListener('keydown', this.onKeyDown);
    target.removeEventListener('keyup', this.onKeyUp);
    target.removeEventListener('blur', this.clear);
  }

  // --- Clavier -------------------------------------------------------------
  private onKeyDown = (e: KeyboardEvent): void => {
    // On ne bloque pas les raccourcis navigateur avec modificateurs.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    this.pressedCodes.add(e.code);
    this.pressedKeys.add(e.key.toLowerCase());
    if (this.matches('action', e.code, e.key)) {
      this.actionQueued = true;
      // Empêche le scroll Space sans bloquer le reste.
      if (e.code === 'Space' || e.key === ' ') e.preventDefault();
    }
    if (e.code.startsWith('Arrow')) e.preventDefault();
  };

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

  consumeAction(): boolean {
    const queued = this.actionQueued || this.touchActionQueued;
    this.actionQueued = false;
    this.touchActionQueued = false;
    return queued;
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

  queueTouchAction(): void {
    this.touchActionQueued = true;
  }
}
