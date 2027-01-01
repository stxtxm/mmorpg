// Menu du jeu (Échap) : reprendre, réglages, touches, état de la partie, notes de patch.
// Même langage visuel que le HUD (hud-styles.ts) ; dialogue accessible (ARIA, focus, clavier).

import type { GameSettings, Quality } from './settings';
import { QUALITY_PRESETS, clampCam } from './settings';
import type { KeyAction, Keymap } from './input';
import { backClose, backOpen, keyLabel } from './input';
import { escapeText, icon, THEME_CSS, useStyle, type IconId } from './hud-styles';
import { leaderboardHtml, type LeaderboardView } from './leaderboard';
import { renderPatchNotes } from './patchnotes';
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
  onLeaderboardRequest(): void; // demande le tableau d'honneur (réponse : setLeaderboard)
  onHome(): void; // ouvre la feuille du foyer
}

const CSS = `
#game-menu{
  position:fixed;inset:0;z-index:40;display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;color:var(--text);font:15px/1.5 var(--sans);
  padding:max(10px,env(safe-area-inset-top)) max(10px,env(safe-area-inset-right)) max(10px,env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));
  background:radial-gradient(90% 90% at 50% 45%,rgba(14,8,4,.66),rgba(6,3,1,.9));
}
#game-menu[hidden]{display:none}
#game-menu .panel{box-sizing:border-box;width:min(880px,100%);height:min(640px,100%);display:grid;grid-template:auto minmax(0,1fr)/auto minmax(0,1fr)}
#game-menu header{grid-column:1/-1;display:flex;align-items:center;gap:12px;padding:2px 4px 10px;border-bottom:1px solid rgba(185,143,69,.5)}
#game-menu header div{flex:1}
#game-menu h2{margin:0;font:700 22px/1.2 var(--serif);color:var(--brass-hi)}
#game-menu .sub{margin:0;font-size:13px;color:var(--dim)}
#game-menu .ui-tabs{flex-direction:column;width:190px;padding:14px 14px 4px 4px;overflow:auto}
#game-menu .ui-tabs button{justify-content:flex-start}
#game-menu #menu-body{min-height:0;overflow:auto;overscroll-behavior:contain;padding:14px 10px 10px 18px;border-left:1px solid rgba(185,143,69,.28);scrollbar-color:var(--brass-lo) transparent;scrollbar-width:thin}
#game-menu fieldset{min-width:0;border:0;padding:0;margin:0 0 22px}
#game-menu :is(legend,h3){padding:0;margin:0 0 4px;font:700 18px/1.3 var(--serif);color:var(--brass-hi)}
#game-menu .note{margin:8px 0 0;font-size:14px;color:var(--dim);max-width:66ch}
#game-menu .board{display:grid;gap:5px;margin:12px 0 0;padding:0;list-style:none}
#game-menu .board-row{display:grid;grid-template-columns:36px minmax(0,1fr) auto;align-items:center;gap:12px;min-height:52px;padding:5px 14px 5px 8px;border-radius:7px;background:rgba(0,0,0,.26);box-shadow:inset 0 0 0 1px rgba(185,143,69,.32)}
#game-menu .board-row.me{background:rgba(255,226,170,.09);box-shadow:inset 0 0 0 2px var(--brass-hi)}
#game-menu .board-rank{display:grid;place-items:center;box-sizing:border-box;height:36px;border:2px solid transparent;border-radius:50%;font:700 17px/1 var(--serif);color:var(--dim)}
#game-menu .board-row:nth-child(-n+3) .board-rank{color:#fff3d6;background:linear-gradient(#33241a,#33241a) padding-box,var(--ring) border-box}
#game-menu .board-who b{font:700 17px/1.2 var(--serif);overflow-wrap:anywhere}
#game-menu .board-who small{display:block;font-size:13px;color:var(--dim)}
#game-menu .board-you{margin-left:4px;padding:1px 8px;border-radius:99px;font-size:12px;font-weight:700;color:#2a1b0f;background:var(--brass-hi)}
#game-menu .board-xp{font-size:13px;color:var(--dim);white-space:nowrap;font-variant-numeric:tabular-nums}
#game-menu .actions{display:grid;gap:10px;width:min(400px,100%);margin:8px auto 0}
#game-menu .actions .ui-btn{min-height:52px;font-size:17px}
#game-menu .actions .danger{margin-top:14px}
/* Réglage : libellé à gauche, contrôle toujours à droite. */
#game-menu .row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 16px;padding:6px 2px;border-bottom:1px solid rgba(185,143,69,.18)}
#game-menu .row label{cursor:pointer}
#game-menu .row small{display:block;font-size:13px;line-height:1.4;color:var(--dim)}
#game-menu input[type=range]{width:min(240px,34vw);height:44px;margin:0;accent-color:#e2b659;cursor:pointer}
#game-menu .keys{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(250px,100%),1fr));gap:0 26px}
#game-menu .keys .ui-btn{min-width:104px;font-family:var(--sans);font-size:14px}
#game-menu .keys .capturing{color:#23160a;text-shadow:none;background:linear-gradient(180deg,#f0cf85,#c4973f)}
#game-menu .stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin:6px 0 0}
#game-menu .stats div{display:flex;flex-direction:column-reverse;padding:8px 12px;border-radius:7px;background:rgba(0,0,0,.26);box-shadow:inset 0 0 0 1px rgba(185,143,69,.3)}
#game-menu .stats dt{font-size:13px;color:var(--dim)}
#game-menu .stats dd{margin:0;font-weight:700;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
#game-menu .combatlog{list-style:none;margin:6px 0 0;padding:0;font-size:14px;font-variant-numeric:tabular-nums}
#game-menu .combatlog li{padding:3px 2px;border-bottom:1px solid rgba(185,143,69,.18)}
#game-menu .patch h3{margin:20px 0 4px;font-size:16px}
#game-menu .patch h3:first-child{display:none} /* le titre du fichier : l'onglet le dit déjà */
#game-menu .patch ul{margin:0;padding-left:20px}
#game-menu .patch li{margin:5px 0;font-size:14px;overflow-wrap:anywhere}
#game-menu code{font-size:.93em;color:#e9c98a}
@media (max-width:699px){
  #game-menu .panel{grid-template:auto auto minmax(0,1fr)/minmax(0,1fr)}
  #game-menu .ui-tabs{flex-direction:row;width:auto;padding:10px 0 0}
  #game-menu .ui-tabs button{padding:0 12px}
  #game-menu .ui-tabs .ic{display:none}
  #game-menu #menu-body{padding:14px 4px 8px;border-left:0}
}
@media (max-width:599px),(max-height:500px){
  #game-menu{padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
  #game-menu .panel{width:100%;height:100%;border-width:12px}
  #game-menu .sub{display:none}
  #game-menu header{padding-bottom:7px}
  #game-menu .actions{margin-top:0}
}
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
  interact: 'Parler, franchir, entrer',
  journal: 'Journal',
  chat: 'Chat',
  map: 'Carte',
  home: 'Foyer',
};

const QUALITY_LABELS: Record<Quality, string> = { low: 'Basse', medium: 'Moyenne', high: 'Haute' };
const MEASURE_LABEL = 'Mesurer et adapter';

export class Menu {
  private root: HTMLElement;
  private tab: 'game' | 'display' | 'controls' | 'honor' | 'info' | 'notes' = 'game';
  private board: LeaderboardView | null = null;
  private boardTimer = 0;
  private stats: MenuStats = { fps: 0, p95Ms: 0, lastMeasure: '', ping: -1, online: false, players: 0, x: 0, z: 0, quality: 'medium', timeOfDay: 'Jour', combatLog: [] };
  private keyCaptureHandler: ((e: KeyboardEvent) => void) | null = null;
  private wasFocused: HTMLElement | null = null;
  private onBack = (): void => this.close();

  constructor(mount: HTMLElement, private opts: MenuOptions) {
    useStyle('ui-theme', THEME_CSS);
    useStyle('menu-styles', CSS);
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
    this.root.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
  }

  close(): void {
    if (this.root.hidden) return;
    this.stopCapture();
    clearInterval(this.boardTimer);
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

  dispose(): void { this.stopCapture(); clearInterval(this.boardTimer); this.root.remove(); }

  /** Tableau d'honneur reçu du serveur. */
  setLeaderboard(entries: LeaderboardView['entries'], online: number): void {
    this.board = { entries, online };
    const host = this.root.querySelector('#menu-honor-host');
    if (host) host.innerHTML = leaderboardHtml(this.board);
  }

  /** Demandé à l'ouverture de l'onglet Honneur, puis toutes les 5 s tant qu'il reste affiché. */
  private syncBoard(): void {
    clearInterval(this.boardTimer);
    if (this.tab !== 'honor') return;
    this.opts.onLeaderboardRequest();
    this.boardTimer = window.setInterval(() => this.opts.onLeaderboardRequest(), 5000);
  }

  // ---------------------------------------------------------------------
  /**
   * `keep` : re-rendu du même onglet (réglage basculé, touche réassignée) : le défilement et le
   * focus sont conservés. Sinon (ouverture, changement d'onglet) on repart du haut.
   */
  private render(keep = false): void {
    const s = this.opts.settings;
    const top = keep ? this.root.querySelector('#menu-body')?.scrollTop ?? 0 : 0;
    const focusId = keep ? document.activeElement?.id : '';
    const tab = (id: Menu['tab'], glyph: IconId, label: string): string => `<button type="button" role="tab" data-tab="${id}" aria-selected="${this.tab === id}" aria-controls="menu-body">${icon(glyph)}${label}</button>`;
    const body = this.tab === 'game' ? this.gameTab() : this.tab === 'display' ? this.displayTab(s) : this.tab === 'controls' ? this.controlsTab() : this.tab === 'honor' ? this.honorTab() : this.tab === 'notes' ? this.notesTab() : this.infoTab();
    this.root.innerHTML = `
      <div class="panel ui-frame">
        <header>
          <div><h2>Menu</h2><p class="sub">La partie continue derrière cette fenêtre.</p></div>
          <button type="button" class="ui-close" id="m-close" aria-label="Fermer le menu">${icon('close')}</button>
        </header>
        <div class="ui-tabs" role="tablist" aria-label="Sections du menu">
          ${tab('game', 'flag', 'Partie')}${tab('display', 'star', 'Affichage')}${tab('controls', 'arrow', 'Touches')}${tab('honor', 'shield', 'Honneur')}${tab('info', 'info', 'Infos')}${tab('notes', 'scroll', 'Notes de patch')}
        </div>
        <div id="menu-body" role="tabpanel" tabindex="-1">${body}</div>
      </div>`;
    this.root.querySelector('#menu-body')!.scrollTop = top;

    this.root.querySelector<HTMLButtonElement>('#m-close')!.addEventListener('click', () => this.close());
    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        this.tab = b.dataset.tab as typeof this.tab;
        this.render();
        this.root.querySelector<HTMLButtonElement>(`[data-tab="${this.tab}"]`)?.focus(); // le focus suit l'onglet choisi
      });
    });

    this.wire();
    this.syncBoard();
    if (focusId) this.root.querySelector<HTMLElement>(`#${focusId}`)?.focus();
  }

  private gameTab(): string {
    return `
      <div class="actions">
        <button class="ui-btn primary" id="m-resume" type="button">Reprendre</button>
        <button class="ui-btn" id="m-home" type="button">Ton foyer</button>
        <button class="ui-btn" id="m-fullscreen" type="button">Plein écran</button>
        <button class="ui-btn" id="m-reconnect" type="button">Se reconnecter au serveur</button>
        <button class="ui-btn danger" id="m-leave" type="button">Changer de personnage</button>
        <p class="note">Changer de personnage quitte la partie. Ta progression est déjà enregistrée.</p>
      </div>`;
  }

  private displayTab(s: GameSettings): string {
    const quality = (id: Quality): string => `<option value="${id}"${s.quality === id ? ' selected' : ''}>${QUALITY_LABELS[id]}</option>`;
    return `
      <fieldset>
        <legend>Graphismes</legend>
        <div class="row">
          <label for="m-quality">Qualité<small>Densité du décor, ombres et effets. Le monde se reconstruit.</small></label>
          <select class="ui-field" id="m-quality">${quality('low')}${quality('medium')}${quality('high')}</select>
        </div>
        ${this.toggleRow('m-shadows', s.shadows, 'Ombres', 'Ce qui coûte le plus.')}
        ${this.toggleRow('m-bloom', s.halos, 'Halos', 'La lueur autour des lanternes.')}
        ${this.toggleRow('m-vignette', s.vignette, 'Vignette', 'Assombrit les bords de l’écran.')}
        ${this.toggleRow('m-adaptive', s.adaptive, 'Qualité adaptative', 'Baisse d’un cran si le jeu saccade. Ne remonte pas seule.')}
      </fieldset>
      <fieldset>
        <legend>Caméra et confort</legend>
        <div class="row">
          <label for="m-cam">Distance de la caméra<small><span id="m-cam-val">${Math.round(s.cameraDistance)}</span> m</small></label>
          <input id="m-cam" type="range" min="10" max="26" step="1" value="${Math.round(s.cameraDistance)}">
        </div>
        ${this.toggleRow('m-motion', s.reducedMotion, 'Réduire les animations', 'Eau, nuages, flammes et bandeaux.')}
        ${this.toggleRow('m-daynight', s.dayNight, 'Cycle du jour et de la nuit')}
        ${this.toggleRow('m-fps', s.showFps, 'Afficher les images par seconde')}
      </fieldset>`;
  }

  /** Ligne « interrupteur » : le libellé est cliquable et l'input (invisible) couvre la pastille. */
  private toggleRow(id: string, checked: boolean, title: string, desc = ''): string {
    return `<div class="row"><label for="${id}">${title}${desc ? `<small>${desc}</small>` : ''}</label>
      <span class="ui-switch"><input id="${id}" type="checkbox"${checked ? ' checked' : ''}><span class="track" aria-hidden="true"></span></span></div>`;
  }

  private controlsTab(): string {
    const rows = (Object.keys(ACTION_LABELS) as KeyAction[]).map((a) => {
      const key = escapeText(keyLabel(this.opts.keymap[a] ?? []));
      return `<div class="row"><span>${ACTION_LABELS[a]}</span><button type="button" class="ui-btn" data-key-action="${a}" aria-label="${ACTION_LABELS[a]} : ${key}. Changer la touche">${key}</button></div>`;
    }).join('');
    return `
      <fieldset>
        <legend>Clavier</legend>
        <p class="note">Choisis une action, puis appuie sur sa nouvelle touche. Échap annule. Les flèches et Espace marchent toujours.</p>
        <div class="keys">${rows}</div>
      </fieldset>
      <fieldset>
        <legend>Écran tactile</legend>
        <p class="note">Le joystick à gauche pour bouger, les actions sous le pouce droit. Appuie sur la mini-carte pour ouvrir la carte de l’île.</p>
      </fieldset>`;
  }

  private honorTab(): string {
    return `
      <fieldset>
        <legend>Tableau d’honneur</legend>
        <div id="menu-honor-host">${leaderboardHtml(this.board)}</div>
      </fieldset>`;
  }

  private infoTab(): string {
    // Le bouton de mesure vit HORS de `#menu-info` : celui-ci est repeint ~2,5 fois/s, et un bouton
    // recréé à ce rythme raterait des clics.
    return `
      <div id="menu-info"></div>
      <fieldset>
        <legend>Adapter la qualité</legend>
        <p class="note">Trois secondes de mesure sur cet appareil, puis le jeu choisit la qualité qui reste fluide.</p>
        <button type="button" id="m-measure" class="ui-btn" style="margin-top:10px">${MEASURE_LABEL}</button>
      </fieldset>`;
  }

  /** Notes de patch : historique PATCH_NOTES.md (racine du repo, à jour à chaque PR) + version du build. */
  private notesTab(): string {
    return `
      <p class="note" style="margin-top:0">Version ${escapeText(__BUILD_INFO__)}. Si le jeu semble ancien, ferme l’onglet puis rouvre-le.</p>
      <div class="patch">${renderPatchNotes(patchNotesMd)}</div>`;
  }

  private paintInfo(): void {
    const host = this.root.querySelector<HTMLElement>('#menu-info');
    if (!host) return;
    const st = this.stats;
    const stats = (list: Array<[string, string]>): string => `<dl class="stats">${list.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeText(v)}</dd></div>`).join('')}</dl>`;
    host.innerHTML = `
      <fieldset>
        <legend>Partie</legend>
        ${stats([
      ['Connexion', st.online ? 'En ligne' : 'Hors ligne'], ['Joueurs', String(st.players)], ['Délai du serveur', st.ping >= 0 ? `${st.ping.toFixed(0)} ms` : 'Inconnu'],
      ['Position (x, z)', `${st.x.toFixed(0)}, ${st.z.toFixed(0)}`], ['Moment', st.timeOfDay],
    ])}
      </fieldset>
      <fieldset>
        <legend>Derniers coups</legend>
        ${st.combatLog.length === 0 ? '<p class="note">Aucun coup pour l’instant.</p>' : `<ul class="combatlog">${st.combatLog.map((l) => `<li>${escapeText(l)}</li>`).join('')}</ul>`}
      </fieldset>
      <fieldset>
        <legend>Performance</legend>
        ${stats([
      ['Images par seconde', st.fps.toFixed(0)], ['Image lente (p95)', st.p95Ms > 0 ? `${st.p95Ms.toFixed(0)} ms` : 'Inconnue'], ['Qualité', QUALITY_LABELS[st.quality]],
      ['Qualité adaptative', st.adaptive ?? 'Inconnue'], ['Dernière mesure', st.lastMeasure || 'Aucune'], ['Écran', st.screen ?? 'Inconnu'],
      ['Cœurs du processeur', String(navigator.hardwareConcurrency ?? 'Inconnu')], ['Carte graphique', st.gpu ?? 'Inconnue'],
    ])}
      </fieldset>`;
  }

  private wire(): void {
    const q = <T extends HTMLElement>(sel: string): T | null => this.root.querySelector<T>(sel);

    q<HTMLButtonElement>('#m-resume')?.addEventListener('click', () => { this.close(); this.opts.onResume(); });
    q<HTMLButtonElement>('#m-leave')?.addEventListener('click', () => { this.opts.onLeaveWorld(); });
    q<HTMLButtonElement>('#m-home')?.addEventListener('click', () => { this.close(); this.opts.onHome(); });
    q<HTMLButtonElement>('#m-fullscreen')?.addEventListener('click', () => this.opts.onFullscreen());
    q<HTMLButtonElement>('#m-reconnect')?.addEventListener('click', () => { this.opts.onReconnect(); this.close(); });
    q<HTMLButtonElement>('#m-measure')?.addEventListener('click', (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = 'Mesure en cours…';
      this.opts.onMeasure();
      // Le bouton est recréé au prochain rendu ; on le réarme quoi qu'il arrive.
      window.setTimeout(() => { btn.disabled = false; btn.textContent = MEASURE_LABEL; }, 4200);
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
    const btn = this.root.querySelector<HTMLButtonElement>(`[data-key-action="${action}"]`);
    btn?.classList.add('capturing');
    if (btn) { btn.textContent = 'Appuie'; btn.setAttribute('aria-label', `${ACTION_LABELS[action]} : appuie sur la nouvelle touche`); }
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
  }
}
