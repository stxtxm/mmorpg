// HUD accessible : statut, PV, barre de compétences (cooldowns), joystick tactile, menu.
// Cibles tactiles ≥44px, labels ARIA, zone de statut aria-live, pas d'info uniquement par la couleur.
// Zoom navigateur NON bloqué ; seul le canvas a touch-action:none.

import type { InputManager } from './input';
import { ABILITIES, type AbilityId } from './combat';
import { HUD_LOG_LINES } from './combatlog';

const STYLE_ID = 'hud-styles';
const ABILITY_ORDER: AbilityId[] = ['basic', 'skill', 'dodge'];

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
#hud .fps{
  position:absolute;top:max(8px,env(safe-area-inset-top));left:max(8px,env(safe-area-inset-left));
  font-variant-numeric:tabular-nums;font-size:12px;background:rgba(8,12,24,.7);
  border:1px solid rgba(255,255,255,.16);border-radius:8px;padding:4px 8px;
}
#hud .fps[hidden]{display:none}
#hud .corner{
  pointer-events:auto;position:absolute;top:max(8px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));
  display:flex;gap:8px;
}
#hud .corner button{
  min-width:44px;min-height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.3);
  background:rgba(8,12,24,.78);color:#fff;font-size:16px;cursor:pointer;padding:6px 10px;
}
/* --- PV joueur --- */
#hud .vitals{
  position:absolute;left:max(12px,env(safe-area-inset-left));bottom:max(12px,env(safe-area-inset-bottom));
  width:min(240px,44vw);
}
#hud .vitals .who{font-size:12px;opacity:.85;margin-bottom:2px;display:flex;justify-content:space-between;gap:8px}
#hud .hp-bar{height:14px;border-radius:7px;background:rgba(8,12,24,.8);border:1px solid rgba(255,255,255,.28);overflow:hidden}
#hud .hp-fill{height:100%;width:100%;background:linear-gradient(90deg,#3fa34d,#6fdc7a);transition:width .12s linear}
#hud .hp-fill[data-low="true"]{background:linear-gradient(90deg,#b5342b,#e8695c)}
#hud .xp-bar{height:6px;border-radius:3px;background:rgba(8,12,24,.8);border:1px solid rgba(255,255,255,.18);overflow:hidden;margin-top:5px}
#hud .xp-bar[hidden]{display:none}
#hud .xp-fill{height:100%;width:0%;background:linear-gradient(90deg,#6d4bd8,#a78bfa);transition:width .25s ease-out}
/* --- Compétences --- */
#hud .abilities{
  position:absolute;right:max(12px,env(safe-area-inset-right));bottom:max(12px,env(safe-area-inset-bottom));
  display:flex;gap:10px;align-items:flex-end;pointer-events:auto;
}
#hud .ability{
  position:relative;width:68px;height:68px;border-radius:50%;border:2px solid rgba(255,255,255,.55);
  background:radial-gradient(circle at 35% 30%, rgba(90,120,200,.55), rgba(12,18,34,.9));
  color:#fff;cursor:pointer;padding:0;overflow:hidden;touch-action:none;
}
#hud .ability[data-ability="basic"]{border-color:#d9d2c4}
#hud .ability[data-ability="skill"]{border-color:#7aa7ff}
#hud .ability[data-ability="dodge"]{border-color:#8fd6a6}
#hud .ability:active{transform:scale(.96)}
#hud .ability .sigil{font-size:22px;line-height:1;font-weight:700}
#hud .ability .key{position:absolute;left:0;right:0;bottom:5px;font-size:10px;opacity:.85;letter-spacing:.04em}
#hud .ability .cd{
  position:absolute;left:0;right:0;bottom:0;height:0%;background:rgba(6,10,20,.78);
  display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;
  color:#ffd24d;font-variant-numeric:tabular-nums;pointer-events:none;overflow:hidden;
}
#hud .ability[aria-disabled="true"]{filter:saturate(.5)}
/* --- dégâts flottants --- */
#hud .floats{position:absolute;inset:0;overflow:hidden;pointer-events:none}
#hud .float{
  position:absolute;transform:translate(-50%,-50%);font-weight:800;font-size:20px;text-shadow:0 2px 6px rgba(0,0,0,.85);
  animation:floatUp .95s ease-out forwards;white-space:nowrap;
}
#hud .float[data-kind="hit"]{color:#ffd24d}
#hud .float[data-kind="hurt"]{color:#ff6b5e;font-size:18px}
  #hud .float[data-kind="crit"]{color:#fff;background:#e8590c;border-radius:6px;padding:1px 6px;font-size:20px;font-weight:800;box-shadow:0 0 10px rgba(232,89,12,.8)}
@keyframes floatUp{
  0%{opacity:0;transform:translate(-50%,-50%) scale(.7)}
  18%{opacity:1;transform:translate(-50%,-64%) scale(1.12)}
  100%{opacity:0;transform:translate(-50%,-150%) scale(1)}
}
/* --- flash de dégâts reçus --- */
#hud .hurt{
  position:absolute;inset:0;pointer-events:none;opacity:0;
  box-shadow:inset 0 0 120px 30px rgba(190,40,30,.75);transition:opacity .18s ease-out;
}
#hud .hurt[data-on="true"]{opacity:1;transition:none}
/* --- journal de combat --- */
#hud .log{
  position:absolute;right:max(12px,env(safe-area-inset-right));bottom:max(100px,calc(env(safe-area-inset-bottom) + 92px));
  width:min(270px,54vw);display:flex;flex-direction:column;gap:2px;align-items:flex-end;
  font-size:12px;line-height:1.35;text-align:right;pointer-events:none;
}
#hud .log .line{
  max-width:100%;background:rgba(8,12,24,.66);border-radius:6px;padding:2px 7px;
  border-right:3px solid transparent;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
#hud .log .line[data-kind="out"]{border-right-color:#ffd24d}
#hud .log .line[data-kind="in"]{border-right-color:#ff6b5e;color:#ffd9d2}
#hud .log .line[data-kind="crit"]{border-right-color:#e8590c;color:#ffd9c2;font-weight:700}
/* Sur mobile le journal encombrerait l'écran : l'historique complet reste dans le menu. */
@media (pointer:coarse){#hud .log{display:none}}
/* --- tactile --- */
#hud .touch{position:absolute;inset:0;pointer-events:none;display:none}
#hud .joystick{
  pointer-events:auto;position:absolute;left:max(16px,env(safe-area-inset-left));bottom:max(96px,calc(env(safe-area-inset-bottom) + 84px));
  width:128px;height:128px;border-radius:50%;
  background:rgba(255,255,255,.10);border:2px solid rgba(255,255,255,.35);
  touch-action:none;
}
#hud .joystick .stick{
  position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;
  background:rgba(120,170,255,.85);border:2px solid rgba(255,255,255,.9);
}
#hud .hint{
  position:absolute;left:50%;transform:translateX(-50%);bottom:8px;font-size:12px;opacity:.8;
  background:rgba(8,12,24,.6);padding:4px 10px;border-radius:8px;text-align:center;max-width:96vw;
}
/* --- Mobile : layout « app » — joystick pouce gauche, compétences pouce droit,
   vitaux juste au-dessus du joystick. Pas d'info uniquement par la couleur. --- */
@media (pointer:coarse){
  #hud .touch{display:block}#hud .hint{display:none}
  #hud .joystick{
    left:max(14px,env(safe-area-inset-left));bottom:max(14px,env(safe-area-inset-bottom));
    width:150px;height:150px;
    background:radial-gradient(circle at 50% 45%,rgba(255,255,255,.16),rgba(255,255,255,.05) 70%);
    border:2px solid rgba(255,255,255,.42);
    box-shadow:0 10px 28px rgba(0,0,0,.4),inset 0 0 0 6px rgba(255,255,255,.05);
  }
  #hud .joystick .stick{width:64px;height:64px;margin:-32px 0 0 -32px;
    background:radial-gradient(circle at 35% 30%,#bcd6ff,#5f8fe0);border:2px solid rgba(255,255,255,.95);
    box-shadow:0 4px 12px rgba(0,0,0,.45)}
  #hud .vitals{
    left:max(16px,env(safe-area-inset-left));bottom:max(184px,calc(env(safe-area-inset-bottom) + 170px));
    width:min(230px,52vw);
    background:rgba(8,12,24,.55);border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:6px 10px;
    backdrop-filter:blur(6px);
  }
  #hud .abilities{gap:12px;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom))}
  #hud .ability{width:80px;height:80px}
  #hud .ability .sigil{font-size:26px}
  #hud .ability .key{font-size:11px;bottom:6px}
}
@media (pointer:coarse) and (max-height:500px){
  /* paysage phone : vitaux à gauche, au-dessus du joystick */
  #hud .vitals{bottom:auto;top:max(64px,calc(env(safe-area-inset-top) + 56px))}
  #hud .joystick{width:120px;height:120px}
  #hud .joystick .stick{width:52px;height:52px;margin:-26px 0 0 -26px}
  #hud .ability{width:68px;height:68px}
}
@media (max-width:480px){#hud .vitals .who{font-size:11px}#hud .status{font-size:12px;padding:5px 10px}}
@media (prefers-reduced-motion:reduce){
  #hud .ability:active{transform:none}
  #hud .float{animation-duration:.5s}
}
#hud button:focus-visible{outline:3px solid #ffd24d;outline-offset:2px}
`;

export interface HudOptions {
  onFullscreen?: () => void;
  onMenu?: () => void;
}

export type ConnectionState = 'connecting' | 'online' | 'offline';
export type FloatKind = 'hit' | 'hurt' | 'crit';

const SIGILS: Record<AbilityId, string> = { basic: '⚔', skill: '✦', dodge: '⇢' };
const DEFAULT_KEYS: Record<AbilityId, string> = { basic: 'Espace', skill: 'E', dodge: 'F' };

export class Hud {
  private statusEl: HTMLElement;
  private fpsEl: HTMLElement;
  private floatsEl: HTMLElement;
  private logEl: HTMLElement;
  private hurtEl: HTMLElement;
  private hpFill: HTMLElement;
  private hpNum: HTMLElement;
  private xpBar: HTMLElement;
  private xpFill: HTMLElement;
  private levelEl: HTMLElement;
  private cdEls: Partial<Record<AbilityId, HTMLElement>> = {};
  private btns: Partial<Record<AbilityId, HTMLButtonElement>> = {};
  private keyEls: Partial<Record<AbilityId, HTMLElement>> = {};
  private lastPaint = 0;
  private lastCd: Partial<Record<AbilityId, number>> = {};
  private lastKoSec = -1;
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

        <div class="vitals">
          <div class="who"><span id="hud-level">Niv. 1</span><span id="hud-hp-num">100 / 100</span></div>
          <div class="hp-bar" role="progressbar" aria-label="Points de vie" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" id="hud-hpbar">
            <div class="hp-fill" id="hud-hp-fill"></div>
          </div>
          <div class="xp-bar" id="hud-xpbar" role="progressbar" aria-label="Expérience" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" hidden>
            <div class="xp-fill" id="hud-xp-fill"></div>
          </div>
        </div>

        <div class="abilities" role="group" aria-label="Compétences">
          ${ABILITY_ORDER.map((id) => `
            <button type="button" class="ability" data-ability="${id}" aria-label="${escapeText(ABILITIES[id].label)}" aria-keyshortcuts="Space">
              <span class="sigil" aria-hidden="true">${SIGILS[id]}</span>
              <span class="key">${DEFAULT_KEYS[id]}</span>
              <span class="cd" aria-hidden="true" data-cd="${id}"></span>
            </button>`).join('')}
        </div>

        <div class="touch">
          <div class="joystick" id="joystick" role="application" aria-label="Joystick de déplacement">
            <div class="stick" id="stick"></div>
          </div>
        </div>

        <div class="floats" id="hud-floats" aria-hidden="true"></div>
        <div class="log" id="hud-log" role="log" aria-live="polite" aria-label="Journal de combat" aria-relevant="additions"></div>
        <div class="hurt" id="hud-hurt" aria-hidden="true"></div>
        <div class="hint">Z Q S D / flèches · <b>Espace</b> attaque · <b>E</b> compétence · <b>F</b> esquive · <b>Échap</b> menu</div>
      </div>`;

    this.statusEl = mount.querySelector('#hud-status')!;
    this.fpsEl = mount.querySelector('#hud-fps')!;
    this.floatsEl = mount.querySelector('#hud-floats')!;
    this.logEl = mount.querySelector('#hud-log')!;
    this.hurtEl = mount.querySelector('#hud-hurt')!;
    this.hpFill = mount.querySelector('#hud-hp-fill')!;
    this.hpNum = mount.querySelector('#hud-hp-num')!;
    this.xpBar = mount.querySelector('#hud-xpbar')!;
    this.xpFill = mount.querySelector('#hud-xp-fill')!;
    this.levelEl = mount.querySelector('#hud-level')!;

    mount.querySelector<HTMLButtonElement>('#btn-fullscreen')!.addEventListener('click', () => this.opts.onFullscreen?.());
    mount.querySelector<HTMLButtonElement>('#btn-menu')!.addEventListener('click', () => this.opts.onMenu?.());

    for (const id of ABILITY_ORDER) {
      const btn = mount.querySelector<HTMLButtonElement>(`[data-ability="${id}"]`)!;
      this.btns[id] = btn;
      this.cdEls[id] = btn.querySelector<HTMLElement>('.cd')!;
      this.keyEls[id] = btn.querySelector<HTMLElement>('.key')!;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        input.queueTouchAbility(id);
      });
    }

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

  /** PV du joueur (vérité serveur) ; `hp` peut être 0. XP optionnelle (progression serveur). */
  setVitals(hp: number, maxHp: number, level: number, xp?: number, xpToNext?: number): void {
    const max = Math.max(1, maxHp);
    const pct = Math.max(0, Math.min(100, (hp / max) * 100));
    this.hpFill.style.width = `${pct}%`;
    this.hpFill.dataset.low = hp / max <= 0.3 ? 'true' : 'false';
    this.hpNum.textContent = `${Math.max(0, Math.round(hp))} / ${Math.round(max)}`;
    this.levelEl.textContent = xpToNext && xpToNext > 0
      ? `Niv. ${level} · XP ${Math.max(0, Math.round(xp ?? 0))}/${Math.round(xpToNext)}`
      : `Niv. ${level}`;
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
      const ms = Math.max(0, remaining[id]);
      const last = this.lastCd[id];
      // Ne repeint que si ça bouge vraiment (et toujours quand le cooldown retombe à 0).
      const needs = ms === 0 ? (last ?? 0) !== 0 : last === undefined || Math.abs(last - ms) >= 90;
      if (!needs) continue;
      this.lastCd[id] = ms;
      const total = ABILITIES[id].cooldownMs || 1;
      const pct = Math.min(100, (ms / total) * 100);
      const cd = this.cdEls[id];
      if (cd) {
        cd.style.height = `${pct}%`;
        cd.textContent = ms > 120 ? (ms / 1000).toFixed(1) : '';
      }
      this.btns[id]?.setAttribute('aria-disabled', ms > 0 ? 'true' : 'false');
    }
  }

  /** Libellés de touches affichés sur les boutons (mis à jour après remap). */
  setAbilityKeys(labels: Record<AbilityId, string>): void {
    for (const id of ABILITY_ORDER) {
      const el = this.keyEls[id];
      if (el) el.textContent = labels[id] ?? DEFAULT_KEYS[id];
      const label = el?.textContent ?? '';
      this.btns[id]?.setAttribute('aria-keyshortcuts', label);
    }
  }

  /** Texte flottant à une position écran (px) : dégâts infligés/subis. */
  spawnFloat(x: number, y: number, text: string, kind: FloatKind): void {
    const el = document.createElement('div');
    el.className = 'float';
    el.dataset.kind = kind;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    this.floatsEl.appendChild(el);
    el.addEventListener('animationend', () => el.remove(), { once: true });
    // filet de sécurité si l'animation est désactivée (reduced motion / moteur)
    window.setTimeout(() => el.remove(), 1600);
  }

  /**
   * Écran K.O. : `remainingMs` = temps avant réapparition, `null` quand le joueur est vivant.
   * Non interactif (`pointer-events:none`) : le menu et le plein écran restent utilisables.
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
      el.style.cssText = 'position:fixed;inset:0;z-index:25;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;background:rgba(30,4,6,.55);color:#fff;font-family:system-ui,sans-serif;text-align:center;pointer-events:none';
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

  dispose(): void {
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
