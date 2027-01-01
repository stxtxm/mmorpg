// Menu DANS le jeu : reprendre, retour à la sélection de personnages, réglages affichage/caméra,
// remap clavier, infos live (FPS, ping, joueurs, position, boss). Overlay DOM accessible (ARIA, focus).

import type { GameSettings, Quality } from './settings';
import { QUALITY_PRESETS, clampCam } from './settings';
import type { KeyAction, Keymap } from './input';
import { backClose, backOpen, keyLabel } from './input';
import { renderPatchNotes } from './patchnotes';
import { leaderboardHtml, type LeaderboardView } from './leaderboard';
import patchNotesMd from '../../PATCH_NOTES.md?raw';

export interface MenuStats {
  fps: number;
  p95Ms: number;        // durée de frame au 95e percentile (à-coups)
  lastMeasure: string;  // résultat de la dernière mesure de performance (vide = jamais mesuré)
  ping: number;
  online: boolean;
  players: number;
  x: number;
  z: number;
  boss: string | null;
  quality: Quality;
  timeOfDay: string;
  screen?: string;      // taille d'écran + pixel ratio (comparer les mesures entre appareils)
  gpu?: string;         // renderer WebGL exposé par le navigateur
  adaptive?: string;    // état de la qualité adaptative + dernier relevé
  combatLog: string[];  // dernières lignes du journal de combat (plus récentes d'abord)
}

export interface MenuOptions {
  settings: GameSettings;
  keymap: Keymap;
  onResume(): void;
  onLeaveWorld(): void;
  onChange(settings: GameSettings): void;
  onKeymap(keymap: Keymap): void;
  onReconnect(): void;
  onFullscreen(): void;
  onMeasure(): void;   // mesure le FPS réel et adapte la qualité
  onLeaderboardRequest?(): void; // demande le tableau d'honneur (rafraîchi à l'ouverture et lentement)
  onHome?: () => void; // ouvre la feuille du Foyer personnel
}

const STYLE_ID = 'menu-styles';
const CSS = `
#game-menu{position:fixed;inset:0;z-index:40;display:flex;align-items:flex-start;justify-content:center;
  background:radial-gradient(120% 120% at 50% 0%, rgba(12,18,36,.94) 0%, rgba(4,6,14,.97) 100%);
  color:#f4f6fb;font-family:system-ui,sans-serif;overflow:auto;
  padding:max(16px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left))}
#game-menu[hidden]{display:none}
#game-menu .panel{width:min(760px,100%);margin:auto;background:rgba(9,14,28,.96);border:1px solid rgba(255,255,255,.16);
  border-radius:16px;padding:16px;box-shadow:0 24px 60px rgba(0,0,0,.55)}
#game-menu h2{margin:0 0 4px;font-size:22px;text-align:center}
#game-menu .sub{text-align:center;opacity:.75;font-size:13px;margin:0 0 12px}
/* Onglets et ✕ restent visibles quand le contenu défile : on peut fermer depuis n'importe quel onglet. */
#game-menu .bar{position:sticky;top:0;z-index:2;display:flex;align-items:flex-start;gap:8px;
  margin:0 -16px 12px;padding:6px 16px;background:rgba(9,14,28,.97)}
#game-menu .tabs{display:flex;gap:6px;flex-wrap:wrap;flex:1;min-width:0;justify-content:center}
#game-menu .close{flex:none;width:44px;height:44px;border-radius:12px;cursor:pointer;
  border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.06);color:#fff;font-size:18px}
#game-menu .close:hover{background:rgba(255,255,255,.14)}
#game-menu .tabs button{min-height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.22);
  background:rgba(255,255,255,.06);color:#fff;padding:8px 14px;cursor:pointer;font-size:14px}
#game-menu .tabs button[aria-selected="true"]{background:#2e6bff;border-color:#2e6bff;font-weight:700}
#game-menu fieldset{border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:10px 12px;margin:0 0 12px}
#game-menu legend{padding:0 6px;font-size:13px;opacity:.85;letter-spacing:.02em;text-transform:uppercase}
#game-menu .row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0;flex-wrap:wrap}
/* Rangées « libellé + contrôle » : grille, donc le contrôle reste TOUJOURS à droite
   (en flex-wrap, un libellé long le renvoyait seul sur la ligne suivante à gauche). */
#game-menu .row.split,#game-menu .row.toggle{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px}
#game-menu .row.split select{width:auto;min-width:130px}
#game-menu .row > .label{font-size:14px;cursor:pointer;min-width:0}
#game-menu .row small{display:block;opacity:.65;font-size:12px;font-weight:400}
#game-menu select,#game-menu input[type=range]{min-height:44px;border-radius:8px;background:#0b1020;color:#fff;
  border:1px solid rgba(255,255,255,.28);padding:6px 8px;font-size:14px}
#game-menu input[type=range]{min-width:180px;padding:0}
/* Interrupteur : l'input couvre la pastille (≥44px de haut), le rail n'est que le
   visuel — un checkbox natif de 22px était une cible ratée au doigt. */
#game-menu .switch{position:relative;display:inline-flex;align-items:center;justify-content:flex-end;
  flex:none;width:52px;height:44px;justify-self:end}
#game-menu .switch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
#game-menu .switch .track{position:relative;width:46px;height:26px;border-radius:999px;
  background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.3);
  transition:background .15s,border-color .15s}
#game-menu .switch .track::after{content:'';position:absolute;left:3px;top:50%;transform:translateY(-50%);
  width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.45);
  transition:left .15s}
#game-menu .switch input:checked + .track{background:#2e6bff;border-color:#2e6bff}
#game-menu .switch input:checked + .track::after{left:21px}
#game-menu .switch input:focus-visible + .track{outline:3px solid #ffd24d;outline-offset:2px}
#game-menu .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
#game-menu .stat{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:10px;padding:8px 10px}
#game-menu .stat b{display:block;font-size:18px}
#game-menu .stat span{font-size:12px;opacity:.7}
#game-menu .actions{display:grid;gap:8px;grid-template-columns:1fr}
#game-menu .actions button{min-height:48px;border-radius:10px;border:none;font-size:15px;font-weight:600;cursor:pointer;color:#fff}
#game-menu .primary{background:#2e7d32}
#game-menu .danger{background:#a5342c}
#game-menu .neutral{background:#334155}
#game-menu .keys{display:grid;gap:6px}
#game-menu .key-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0}
#game-menu .key-row button{min-height:44px;min-width:96px;border-radius:8px;border:1px solid rgba(255,255,255,.28);
  background:rgba(255,255,255,.07);color:#fff;cursor:pointer;font-size:13px}
#game-menu .key-row button.capturing{background:#b7791f;border-color:#ffd24d}
#game-menu button:focus-visible{outline:3px solid #ffd24d;outline-offset:2px}
#game-menu .note{font-size:12px;opacity:.65;margin:8px 0 0;text-align:center}
#game-menu .measure{width:100%;margin-top:4px;min-height:48px;border-radius:10px;border:none;background:#334155;
  color:#fff;font-weight:600;font-size:15px;cursor:pointer}
#game-menu .measure[disabled]{opacity:.6;cursor:progress}
#game-menu .combatlog{list-style:none;margin:0;padding:0;display:grid;gap:4px;max-height:220px;overflow:auto;
  font-size:13px;font-variant-numeric:tabular-nums}
#game-menu .combatlog li{background:rgba(255,255,255,.05);border-left:3px solid rgba(255,255,255,.25);
  border-radius:6px;padding:4px 8px}
#game-menu .combatlog li:first-child{border-left-color:#ffd24d}
#game-menu .board{list-style:none;margin:0;padding:0;display:grid;gap:6px}
#game-menu .board-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;min-height:48px;
  padding:8px 10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:10px}
#game-menu .board-row.me{border-color:#ffd24d;background:rgba(255,210,77,.1)}
#game-menu .board-rank{min-width:1.5em;text-align:right;font-weight:700;opacity:.7;font-variant-numeric:tabular-nums}
#game-menu .board-who{min-width:0;overflow-wrap:anywhere}
#game-menu .board-who small{display:block;opacity:.72;font-size:12px;font-weight:400}
#game-menu .board-you{display:inline-block;padding:1px 6px;border-radius:999px;background:#ffd24d;color:#1a1a1a;
  font-size:11px;font-weight:700;vertical-align:middle}
#game-menu .board-xp{font-size:12px;opacity:.75;white-space:nowrap;font-variant-numeric:tabular-nums}
@media (min-width:640px){#game-menu .actions{grid-template-columns:1fr 1fr}}
/* --- Étroit (même seuil que les feuilles du HUD) : panneau ancré en bas, pleine largeur.
   À partir de 600 px (paysage, tablette, bureau) : carte centrée, quel que soit le pointeur. --- */
@media (max-width:599px){
  #game-menu{align-items:flex-end;padding:0}
  #game-menu .panel{
    box-sizing:border-box;width:100%;max-height:94vh;overflow:auto;margin:0;
    border-radius:20px 20px 0 0;border-left:none;border-right:none;border-bottom:none;
    padding:16px max(14px,env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) max(14px,env(safe-area-inset-left));
  }
  #game-menu h2{font-size:20px}
  #game-menu .sub{font-size:12px;margin-bottom:8px}
  #game-menu .bar{margin:0 -14px 10px;padding:6px 14px}
  #game-menu .tabs{justify-content:flex-start;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}
  #game-menu .tabs::-webkit-scrollbar{display:none}
  #game-menu .tabs button{flex:none}
}
/* --- Doigt ou petit écran : cibles et textes plus grands --- */
@media (max-width:599px),(pointer:coarse){
  #game-menu .actions button{min-height:52px;font-size:16px}
  #game-menu .row{padding:8px 0;gap:10px}
  #game-menu .row > .label{font-size:15px}
  #game-menu select{font-size:16px;min-width:0;flex:1}
  #game-menu input[type=range]{width:100%;min-width:0}
  #game-menu .grid{grid-template-columns:1fr 1fr}
  #game-menu .combatlog{max-height:38vh;-webkit-overflow-scrolling:touch}
  #game-menu .key-row button{min-height:46px}
}
@media (prefers-reduced-motion:reduce){#game-menu *{transition:none!important;animation:none!important}}
`;

const ACTION_LABELS: Record<KeyAction, string> = {
  forward: 'Avancer',
  back: 'Reculer',
  left: 'Gauche',
  right: 'Droite',
  action: 'Attaque',
  skill: 'Compétence',
  dodge: 'Esquive',
  potion: 'Potion',
  interact: 'Parler',
  journal: 'Journal',
  chat: 'Chat',
  map: 'Carte',
  home: 'Foyer',
};

export class Menu {
  private root: HTMLElement;
  private tab: 'game' | 'display' | 'controls' | 'honor' | 'info' | 'notes' = 'game';
  private board: LeaderboardView | null = null;
  private boardTimer = 0;
  private stats: MenuStats = { fps: 0, p95Ms: 0, lastMeasure: '', ping: -1, online: false, players: 0, x: 0, z: 0, boss: null, quality: 'medium', timeOfDay: 'Jour', combatLog: [] };
  private capturing: KeyAction | null = null;
  private keyCaptureHandler: ((e: KeyboardEvent) => void) | null = null;
  private wasFocused: HTMLElement | null = null;
  private onBack = (): void => this.close();

  constructor(mount: HTMLElement, private opts: MenuOptions) {
    if (!document.getElementById(STYLE_ID)) {
      const s = document.createElement('style'); s.id = STYLE_ID; s.textContent = CSS; document.head.appendChild(s);
    }
    this.root = document.createElement('div');
    this.root.id = 'game-menu';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Menu du jeu');
    this.root.hidden = true;
    this.root.addEventListener('click', (e) => { if (e.target === this.root) this.close(); }); // clic sur le fond
    mount.appendChild(this.root);
    this.applyMotion();
  }

  /** « Réduire les animations » vaut aussi pour le HUD (hud-styles.ts double la préférence du système). */
  private applyMotion(): void {
    document.getElementById('hud')?.setAttribute('data-reduced-motion', String(this.opts.settings.reducedMotion));
  }

  get isOpen(): boolean { return !this.root.hidden; }

  open(): void {
    if (!this.root.hidden) return;
    this.wasFocused = document.activeElement as HTMLElement | null;
    this.root.hidden = false;
    backOpen(this.onBack);
    document.getElementById('hud')?.toggleAttribute('inert', true); // Tab ne sort plus du menu vers le HUD
    this.render();
    if (this.tab === 'honor') this.opts.onLeaderboardRequest?.();
    this.root.querySelector<HTMLButtonElement>('.tabs button')?.focus();
  }

  close(): void {
    if (this.root.hidden) return;
    this.stopCapture();
    this.stopBoardTimer();
    this.root.hidden = true;
    this.root.innerHTML = '';
    backClose(this.onBack);
    document.getElementById('hud')?.toggleAttribute('inert', false);
    this.wasFocused?.focus?.();
  }

  toggle(): void { if (this.isOpen) this.close(); else this.open(); }

  /**
   * Réglages modifiés HORS du menu (mesure auto, qualité adaptative, resize) : on
   * remplace la copie locale, sinon le prochain `emit` d'un contrôle du menu
   * réappliquerait des valeurs périmées (ex. décocher une case remettait la
   * qualité d'avant la mesure automatique).
   */
  syncSettings(settings: GameSettings, qualityChanged = false): void {
    this.opts.settings = settings;
    this.applyMotion();
    // Pas de re-rendu sur un simple changement de valeur (drag du curseur caméra),
    // seulement quand la qualité change : les listes doivent la refléter.
    if (qualityChanged && this.isOpen && this.tab === 'display') this.render(true);
  }

  updateStats(stats: MenuStats): void {
    this.stats = stats;
    if (this.isOpen && this.tab === 'info') this.paintInfo();
  }

  dispose(): void { this.stopCapture(); this.stopBoardTimer(); this.root.remove(); }

  /** Met à jour le tableau d'honneur reçu du serveur (repeint seulement si l'onglet est ouvert). */
  setLeaderboard(entries: LeaderboardView['entries'], online: number): void {
    this.board = { entries, online };
    if (this.isOpen && this.tab === 'honor') this.paintHonor();
  }

  // ---------------------------------------------------------------------
  /**
   * `keep` : re-rendu du même onglet (réglage basculé, touche réassignée) : le défilement et le
   * focus sont conservés. Sinon (ouverture, changement d'onglet) on repart du haut.
   */
  private render(keep = false): void {
    const s = this.opts.settings;
    const top = keep ? this.root.querySelector('.panel')?.scrollTop ?? 0 : 0;
    const focusId = keep ? document.activeElement?.id : '';
    if (!keep) this.root.scrollTop = 0;
    const coarse = matchMedia('(pointer:coarse)').matches;
    this.root.innerHTML = `
      <div class="panel">
        <h2>Menu</h2>
        <p class="sub">${coarse ? '' : 'Échap pour fermer · '}la partie continue en arrière-plan</p>
        <div class="bar">
          <div class="tabs" role="tablist" aria-label="Sections du menu">
            <button role="tab" data-tab="game" aria-selected="${this.tab === 'game'}">Jeu</button>
            <button role="tab" data-tab="display" aria-selected="${this.tab === 'display'}">Affichage</button>
            <button role="tab" data-tab="controls" aria-selected="${this.tab === 'controls'}">Commandes</button>
            <button role="tab" data-tab="honor" aria-selected="${this.tab === 'honor'}">Honneur</button>
            <button role="tab" data-tab="info" aria-selected="${this.tab === 'info'}">Infos</button>
            <button role="tab" data-tab="notes" aria-selected="${this.tab === 'notes'}">Notes de patch</button>
          </div>
          <button type="button" class="close" id="m-close" aria-label="Fermer le menu">✕</button>
        </div>
        <div id="menu-body"></div>
      </div>`;
    this.root.querySelector<HTMLElement>('.panel')!.scrollTop = top;

    this.root.querySelector<HTMLButtonElement>('#m-close')!.addEventListener('click', () => this.close());
    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        this.tab = b.dataset.tab as typeof this.tab;
        this.render();
        if (this.tab === 'honor') this.opts.onLeaderboardRequest?.();
        this.root.querySelector<HTMLButtonElement>(`[data-tab="${this.tab}"]`)?.focus(); // le focus suit l'onglet choisi
      });
    });

    const body = this.root.querySelector<HTMLElement>('#menu-body')!;
    if (this.tab === 'game') body.innerHTML = this.gameTab();
    else if (this.tab === 'display') body.innerHTML = this.displayTab(s);
    else if (this.tab === 'controls') body.innerHTML = this.controlsTab();
    else if (this.tab === 'notes') body.innerHTML = this.notesTab();
    else if (this.tab === 'honor') body.innerHTML = this.honorTab();
    else body.innerHTML = this.infoTab();

    this.wire(s);
    this.syncBoardTimer();
    if (focusId) this.root.querySelector<HTMLElement>(`#${focusId}`)?.focus();
  }

  private gameTab(): string {
    return `
      <fieldset>
        <legend>Partie</legend>
        <div class="actions">
          <button class="primary" id="m-resume" type="button">Reprendre la partie</button>
          <button class="neutral" id="m-home" type="button">Aménager le Foyer</button>
          <button class="neutral" id="m-fullscreen" type="button">Basculer plein écran</button>
          <button class="neutral" id="m-reconnect" type="button">Se reconnecter au serveur</button>
          <button class="danger" id="m-leave" type="button">Retour à la sélection de personnages</button>
        </div>
        <p class="note">Le retour à la sélection ferme la session en cours. Le personnage reste enregistré dans son slot.</p>
      </fieldset>`;
  }

  private displayTab(s: GameSettings): string {
    return `
      <fieldset>
        <legend>Graphismes</legend>
        <div class="row split">
          <label for="m-quality"><span class="label">Qualité<small>Densité, ombres et effets. Reconstruit le monde.</small></span></label>
          <select id="m-quality">
            <option value="low" ${s.quality === 'low' ? 'selected' : ''}>Basse</option>
            <option value="medium" ${s.quality === 'medium' ? 'selected' : ''}>Moyenne</option>
            <option value="high" ${s.quality === 'high' ? 'selected' : ''}>Haute</option>
          </select>
        </div>
        ${this.toggleRow('m-shadows', s.shadows, 'Ombres', 'Plus joli, plus coûteux.')}
        ${this.toggleRow('m-bloom', s.halos, 'Halos lumineux', 'Lueur autour des lanternes (coût par lampe, pas de bloom plein écran).')}
        ${this.toggleRow('m-vignette', s.vignette, 'Vignette', 'Bords assombris, focus au centre.')}
        ${this.toggleRow('m-adaptive', s.adaptive, 'Qualité adaptative', "Allège d'un cran si les FPS restent bas en jeu (ne remonte pas toute seule).")}
      </fieldset>
      <fieldset>
        <legend>Caméra &amp; confort</legend>
        <div class="row">
          <label for="m-cam"><span class="label">Distance caméra<small><span id="m-cam-val">${Math.round(s.cameraDistance)}</span> unités</small></span></label>
          <input id="m-cam" type="range" min="10" max="26" step="1" value="${Math.round(s.cameraDistance)}">
        </div>
        ${this.toggleRow('m-motion', s.reducedMotion, 'Réduire les animations', 'Eau, nuages, flammes.')}
        ${this.toggleRow('m-fps', s.showFps, 'Afficher les FPS')}
        ${this.toggleRow('m-daynight', s.dayNight, 'Cycle jour / nuit', '~4 min, étoiles, lune, lanternes.')}
      </fieldset>`;
  }

  /** Ligne « interrupteur » : le libellé est cliquable et l'input (invisible) couvre la pastille. */
  private toggleRow(id: string, checked: boolean, title: string, desc?: string): string {
    return `<div class="row toggle">
      <label class="label" for="${id}">${escapeHtml(title)}${desc ? `<small>${escapeHtml(desc)}</small>` : ''}</label>
      <span class="switch"><input id="${id}" type="checkbox" ${checked ? 'checked' : ''}><span class="track" aria-hidden="true"></span></span>
    </div>`;
  }

  private controlsTab(): string {
    const rows = (Object.keys(ACTION_LABELS) as KeyAction[]).map((a) => {
      const label = keyLabel(this.opts.keymap[a] ?? []);
      return `<div class="key-row"><span>${ACTION_LABELS[a]}</span>
        <button type="button" data-key-action="${a}" class="${this.capturing === a ? 'capturing' : ''}">${escapeHtml(label)}</button></div>`;
    }).join('');
    return `
      <fieldset>
        <legend>Clavier (remappable)</legend>
        <div class="keys">${rows}</div>
        <p class="note">Clique sur une action puis appuie sur la touche voulue. Les flèches et Espace restent toujours actifs.</p>
      </fieldset>
      <fieldset>
        <legend>Rappel</legend>
        <p class="note">ZQSD (AZERTY) / flèches pour bouger · Espace attaque · E compétence · F esquive · R potion · T parler aux habitants · J journal · M carte · H foyer · C chat · joystick + boutons sur mobile.</p>
      </fieldset>`;
  }

  private infoTab(): string {
    // Le bouton de mesure vit HORS de `#menu-info` : celui-ci est repeint ~2,5 fois/s
    // (FPS live), et un bouton recréé à ce rythme raterait des clics.
    return `<div id="menu-info"></div>
      <fieldset>
        <legend>Mesure de performance</legend>
        <button type="button" id="m-measure" class="measure">Mesurer les FPS et adapter la qualité</button>
        <p class="note">3 s de mesure réelle sur cet appareil, puis la qualité (basse/moyenne/haute) est choisie d'après le FPS moyen et les à-coups (p95).</p>
      </fieldset>`;
  }

  /** Tableau d'honneur : classement de session consultatif (aucun bonus), reçu du serveur. */
  private honorTab(): string {
    return `
      <fieldset>
        <legend>Tableau d'honneur</legend>
        <div id="menu-honor-host">${leaderboardHtml(this.board)}</div>
      </fieldset>`;
  }

  private paintHonor(): void {
    const host = this.root.querySelector<HTMLElement>('#menu-honor-host');
    if (host) host.innerHTML = leaderboardHtml(this.board);
  }

  /** Rafraîchissement lent (5 s) seulement quand l'onglet Honneur est ouvert : pas à chaque frame. */
  private syncBoardTimer(): void {
    this.stopBoardTimer();
    if (!this.isOpen || this.tab !== 'honor' || !this.opts.onLeaderboardRequest) return;
    this.boardTimer = window.setInterval(() => this.opts.onLeaderboardRequest?.(), 5000);
  }

  private stopBoardTimer(): void {
    if (this.boardTimer) window.clearInterval(this.boardTimer);
    this.boardTimer = 0;
  }

  /** Notes de patch : historique PATCH_NOTES.md (racine du repo, à jour à chaque PR) + version du build. */
  private notesTab(): string {
    return `
      <fieldset>
        <legend>Version du build</legend>
        <p class="note">Build en cours : <b>${escapeHtml(__BUILD_INFO__)}</b>. Si le jeu semble ancien, ferme l'onglet puis rouvre-le : la PWA recharge quand une nouvelle version est prête.</p>
      </fieldset>
      <fieldset>
        <legend>Notes de patch</legend>
        ${renderPatchNotes(patchNotesMd)}
      </fieldset>`;
  }

  private paintInfo(): void {
    const host = this.root.querySelector<HTMLElement>('#menu-info');
    if (!host) return;
    const st = this.stats;
    host.innerHTML = `
      <fieldset>
        <legend>Session</legend>
        <div class="grid">
          <div class="stat"><b>${st.online ? 'En ligne' : 'Hors ligne'}</b><span>Connexion</span></div>
          <div class="stat"><b>${st.fps.toFixed(0)}</b><span>FPS</span></div>
          <div class="stat"><b>${st.p95Ms > 0 ? `${st.p95Ms.toFixed(0)} ms` : '—'}</b><span>Frame p95</span></div>
          <div class="stat"><b>${escapeHtml(st.lastMeasure || '—')}</b><span>Dernière mesure</span></div>
          <div class="stat"><b>${st.ping >= 0 ? `${st.ping.toFixed(0)} ms` : '—'}</b><span>Ping</span></div>
          <div class="stat"><b>${st.players}</b><span>Joueurs</span></div>
          <div class="stat"><b>${st.x.toFixed(1)} / ${st.z.toFixed(1)}</b><span>Position X / Z</span></div>
          <div class="stat"><b>${escapeHtml(st.boss ?? 'aucun')}</b><span>Boss</span></div>
          <div class="stat"><b>${escapeHtml(st.timeOfDay)}</b><span>Moment</span></div>
          <div class="stat"><b title="${escapeHtml(__BUILD_INFO__)}">${escapeHtml(__BUILD_INFO__)}</b><span>Build</span></div>
        </div>
      </fieldset>
      <fieldset>
        <legend>Journal de combat</legend>
        ${st.combatLog.length === 0
          ? '<p class="note">Aucun coup pour le moment. Attaque le boss pour remplir le journal.</p>'
          : `<ul class="combatlog">${st.combatLog.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`}
      </fieldset>
      <fieldset>
        <legend>Performance</legend>
        <div class="grid">
          <div class="stat"><b>${qualityLabel(st.quality)}</b><span>Qualité</span></div>
          <div class="stat"><b>${navigator.hardwareConcurrency ?? '?'}</b><span>Cœurs CPU</span></div>
          <div class="stat"><b>${Math.round(window.devicePixelRatio * 100) / 100}</b><span>Pixel ratio</span></div>
          <div class="stat"><b>${escapeHtml(st.screen ?? '—')}</b><span>Écran</span></div>
          <div class="stat"><b>${escapeHtml(st.adaptive ?? '—')}</b><span>Adaptatif</span></div>
          <div class="stat"><b title="${escapeHtml(st.gpu ?? '')}">${escapeHtml(st.gpu ?? '—')}</b><span>GPU</span></div>
        </div>
      </fieldset>`;
  }

  private wire(s: GameSettings): void {
    const q = <T extends HTMLElement>(sel: string): T | null => this.root.querySelector<T>(sel);

    q<HTMLButtonElement>('#m-resume')?.addEventListener('click', () => { this.close(); this.opts.onResume(); });
    q<HTMLButtonElement>('#m-home')?.addEventListener('click', () => { this.close(); this.opts.onHome?.(); });
    q<HTMLButtonElement>('#m-leave')?.addEventListener('click', () => { this.opts.onLeaveWorld(); });
    q<HTMLButtonElement>('#m-fullscreen')?.addEventListener('click', () => this.opts.onFullscreen());
    q<HTMLButtonElement>('#m-reconnect')?.addEventListener('click', () => { this.opts.onReconnect(); this.close(); });
    q<HTMLButtonElement>('#m-measure')?.addEventListener('click', (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = 'Mesure en cours…';
      this.opts.onMeasure();
      // Le bouton est recréé au prochain rendu ; on le réarme quoi qu'il arrive.
      window.setTimeout(() => { btn.disabled = false; btn.textContent = 'Mesurer les FPS et adapter la qualité'; }, 4200);
    });

    q<HTMLSelectElement>('#m-quality')?.addEventListener('change', (e) => {
      const value = (e.target as HTMLSelectElement).value as Quality;
      // Un preset remet ombres et halos à ses valeurs (« Haute » sans ombres n'était pas la haute).
      this.emit({ ...this.opts.settings, quality: value, shadows: value !== 'low', halos: QUALITY_PRESETS[value].halo > 0 });
    });
    q<HTMLInputElement>('#m-shadows')?.addEventListener('change', (e) => this.emit({ ...this.opts.settings, shadows: (e.target as HTMLInputElement).checked }));
    q<HTMLInputElement>('#m-bloom')?.addEventListener('change', (e) => this.emit({ ...this.opts.settings, halos: (e.target as HTMLInputElement).checked }));
    q<HTMLInputElement>('#m-vignette')?.addEventListener('change', (e) => this.emit({ ...this.opts.settings, vignette: (e.target as HTMLInputElement).checked }));
    q<HTMLInputElement>('#m-adaptive')?.addEventListener('change', (e) => this.emit({ ...this.opts.settings, adaptive: (e.target as HTMLInputElement).checked }));
    q<HTMLInputElement>('#m-motion')?.addEventListener('change', (e) => this.emit({ ...this.opts.settings, reducedMotion: (e.target as HTMLInputElement).checked }));
    q<HTMLInputElement>('#m-fps')?.addEventListener('change', (e) => this.emit({ ...this.opts.settings, showFps: (e.target as HTMLInputElement).checked }));
    q<HTMLInputElement>('#m-daynight')?.addEventListener('change', (e) => this.emit({ ...this.opts.settings, dayNight: (e.target as HTMLInputElement).checked }));
    q<HTMLInputElement>('#m-cam')?.addEventListener('input', (e) => {
      const value = clampCam(Number((e.target as HTMLInputElement).value));
      const label = q<HTMLElement>('#m-cam-val');
      if (label) label.textContent = String(Math.round(value));
      this.emit({ ...this.opts.settings, cameraDistance: value }, false);
    });
    void s;

    this.root.querySelectorAll<HTMLButtonElement>('[data-key-action]').forEach((b) => {
      b.addEventListener('click', () => this.startCapture(b.dataset.keyAction as KeyAction));
    });

    if (this.tab === 'info') this.paintInfo();
  }

  private emit(next: GameSettings, rerender = true): void {
    this.opts.settings = next;
    this.applyMotion();
    this.opts.onChange(next);
    if (rerender && this.tab === 'display') this.render(true);
  }

  private startCapture(action: KeyAction): void {
    this.stopCapture();
    this.capturing = action;
    const btn = this.root.querySelector<HTMLButtonElement>(`[data-key-action="${action}"]`);
    btn?.classList.add('capturing');
    if (btn) btn.textContent = 'Appuie…';
    this.keyCaptureHandler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const raw = e.key.toLowerCase();
      const refocus = (): void => this.root.querySelector<HTMLButtonElement>(`[data-key-action="${action}"]`)?.focus();
      if (raw === 'escape') { this.stopCapture(); this.render(true); refocus(); return; }
      const value = e.key.length === 1 ? raw : e.code;
      const next: Keymap = { ...this.opts.keymap, [action]: [value] };
      this.opts.keymap = next;
      this.opts.onKeymap(next);
      this.stopCapture();
      this.render(true);
      refocus();
    };
    window.addEventListener('keydown', this.keyCaptureHandler, true);
  }

  private stopCapture(): void {
    if (this.keyCaptureHandler) window.removeEventListener('keydown', this.keyCaptureHandler, true);
    this.keyCaptureHandler = null;
    this.capturing = null;
  }
}

function qualityLabel(q: Quality): string {
  return q === 'low' ? 'Basse' : q === 'high' ? 'Haute' : 'Moyenne';
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
}
