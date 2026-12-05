// HUD accessible + contrôles tactiles (joystick + bouton d'action) + accès menu.
// Cibles tactiles ≥44px, labels ARIA, zone de statut aria-live, pas d'info uniquement au son.
// Zoom navigateur NON bloqué ; seul le canvas a touch-action:none.

import type { InputManager } from './input';

const STYLE_ID = 'hud-styles';

const CSS = `
#hud{position:fixed;inset:0;pointer-events:none;font-family:system-ui,sans-serif;color:#f4f6fb;z-index:10}
#hud .status{
  position:absolute;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);
  background:rgba(8,12,24,.78);border:1px solid rgba(255,255,255,.18);border-radius:10px;
  padding:6px 12px;font-size:14px;line-height:1.3;max-width:92vw;text-align:center;
  backdrop-filter:blur(6px);
}
#hud .status[data-state="offline"]{border-color:#c98a2b;box-shadow:0 0 0 1px rgba(201,138,43,.35) inset}
#hud .status[data-state="online"]{border-color:#3f8f4f}
#hud .touch{position:absolute;inset:0;pointer-events:none}
#hud .joystick{
  pointer-events:auto;position:absolute;left:max(16px,env(safe-area-inset-left));bottom:max(16px,env(safe-area-inset-bottom));
  width:128px;height:128px;border-radius:50%;
  background:rgba(255,255,255,.10);border:2px solid rgba(255,255,255,.35);
  touch-action:none;
}
#hud .joystick .stick{
  position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;
  background:rgba(120,170,255,.85);border:2px solid rgba(255,255,255,.9);
}
#hud .action-btn{
  pointer-events:auto;position:absolute;right:max(20px,env(safe-area-inset-right));bottom:max(24px,env(safe-area-inset-bottom));
  width:88px;height:88px;border-radius:50%;
  background:#c0392b;border:3px solid #fff;color:#fff;font-size:26px;font-weight:700;
  touch-action:none;cursor:pointer;
}
#hud .action-btn:active{background:#e74c3c;transform:scale(.96)}
#hud .corner{
  pointer-events:auto;position:absolute;top:max(8px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));
  display:flex;gap:8px;
}
#hud .corner button{
  min-width:44px;min-height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.3);
  background:rgba(8,12,24,.78);color:#fff;font-size:16px;cursor:pointer;padding:6px 10px;
}
#hud .corner button:hover{background:rgba(30,44,80,.9)}
#hud .fps{
  position:absolute;top:max(8px,env(safe-area-inset-top));left:max(8px,env(safe-area-inset-left));
  font-variant-numeric:tabular-nums;font-size:12px;background:rgba(8,12,24,.7);
  border:1px solid rgba(255,255,255,.16);border-radius:8px;padding:4px 8px;
}
#hud .fps[hidden]{display:none}
#hud .hint{
  position:absolute;left:50%;transform:translateX(-50%);bottom:8px;font-size:12px;opacity:.8;
  background:rgba(8,12,24,.6);padding:4px 10px;border-radius:8px;text-align:center;max-width:96vw;
}
/* Tactile : on n'affiche les contrôles tactiles que sur pointeur coarse / écran tactile. */
#hud .touch{display:none}
@media (pointer:coarse){#hud .touch{display:block}#hud .hint{display:none}}
@media (prefers-reduced-motion:reduce){#hud .action-btn:active{transform:none}}
#hud button:focus-visible{outline:3px solid #ffd24d;outline-offset:2px}
`;

export interface HudOptions {
  onFullscreen?: () => void;
  onMenu?: () => void;
}

export type ConnectionState = 'connecting' | 'online' | 'offline';

export class Hud {
  private statusEl: HTMLElement;
  private fpsEl: HTMLElement;
  private opts: HudOptions;
  private mount: HTMLElement;

  constructor(mount: HTMLElement, input: InputManager, opts?: HudOptions) {
    this.opts = opts ?? {};
    this.mount = mount;

    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    mount.innerHTML = `
      <div id="hud" role="region" aria-label="Interface de jeu">
        <div class="status" id="hud-status" role="status" aria-live="polite">Connexion…</div>
        <div class="fps" id="hud-fps" aria-hidden="true" hidden>-- FPS</div>
        <div class="corner">
          <button type="button" id="btn-menu" aria-label="Menu du jeu">☰</button>
          <button type="button" id="btn-fullscreen" aria-label="Plein écran">⛶</button>
        </div>
        <div class="touch" aria-hidden="false">
          <div class="joystick" id="joystick" role="application" aria-label="Joystick de déplacement">
            <div class="stick" id="stick"></div>
          </div>
          <button type="button" class="action-btn" id="btn-action" aria-label="Compétence">A</button>
        </div>
        <div class="hint">Clavier : <b>Z Q S D</b> (AZERTY) / flèches · <b>Espace</b> compétence · <b>Échap</b> menu</div>
      </div>`;

    this.statusEl = mount.querySelector('#hud-status')!;
    this.fpsEl = mount.querySelector('#hud-fps')!;

    mount.querySelector<HTMLButtonElement>('#btn-fullscreen')!.addEventListener('click', () => this.opts.onFullscreen?.());
    mount.querySelector<HTMLButtonElement>('#btn-menu')!.addEventListener('click', () => this.opts.onMenu?.());
    mount.querySelector<HTMLButtonElement>('#btn-action')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      input.queueTouchAction();
    });

    this.wireJoystick(mount.querySelector<HTMLElement>('#joystick')!, mount.querySelector<HTMLElement>('#stick')!, input);
  }

  setStatus(text: string, state?: ConnectionState): void {
    this.statusEl.textContent = text;
    if (state) this.statusEl.dataset.state = state;
  }

  setFps(fps: number, visible: boolean): void {
    this.fpsEl.hidden = !visible;
    if (visible) this.fpsEl.textContent = `${fps.toFixed(0)} FPS`;
  }

  dispose(): void {
    document.getElementById('hud-boss')?.remove();
    this.mount.innerHTML = '';
  }

  /** Barre BOSS accessible (nom + marqueur texte + symbole + HP + niveau, pas couleur seule). null = cacher. */
  setBoss(b: { name: string; hp: number; maxHp: number; level: number; tier: number; marker: string } | null): void {
    let el = document.getElementById('hud-boss');
    if (!b) { el?.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'hud-boss'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
    const pct = Math.max(0, Math.min(100, Math.round((b.hp / b.maxHp) * 100)));
    el.innerHTML =
      `<div class="boss-name">${b.marker} <strong>${escapeText(b.name)}</strong> · Niv. ${b.level} · Tier ${b.tier}</div>` +
      `<div class="boss-bar" role="progressbar" aria-label="PV boss" aria-valuenow="${b.hp}" aria-valuemin="0" aria-valuemax="${b.maxHp}">` +
      `<div class="boss-fill" style="width:${pct}%"></div></div><div class="boss-num">${b.hp}/${b.maxHp}</div>`;
    el.style.cssText = 'position:fixed;top:56px;left:50%;transform:translateX(-50%);z-index:20;min-width:240px;max-width:92vw;background:rgba(8,12,24,.85);border:2px solid #e74c3c;border-radius:10px;padding:6px 12px;color:#fff;font-family:system-ui,sans-serif;text-align:center';
    const styleId = 'hud-boss-style';
    if (!document.getElementById(styleId)) { const st = document.createElement('style'); st.id = styleId; st.textContent = '#hud-boss .boss-bar{height:12px;background:#333;border-radius:6px;overflow:hidden;margin:4px 0}#hud-boss .boss-fill{height:100%;background:#e74c3c;transition:width .15s}#hud-boss .boss-num{font-size:12px;opacity:.85}'; document.head.appendChild(st); }
  }

  private wireJoystick(pad: HTMLElement, stick: HTMLElement, input: InputManager): void {
    const radius = 48; // px max de course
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

function escapeText(s: string): string { return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] ?? c)); }
