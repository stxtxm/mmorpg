// Écran de LANCEMENT accessible : splash + slots de personnage + création/choix + design + aperçu + PWA.
// Slots persistés en localStorage. Pas de secret. Préparé pour sync serveur plus tard.

import { Scene, Vector3, Color4, ArcRotateCamera, HemisphericLight, Engine } from '@babylonjs/core';
import { createCharacter, CHARACTER_PRESETS, DEFAULT_DESIGN, type CharacterDesign, type Character } from './character';

export interface LaunchResult {
  slot: number;
  design: CharacterDesign;
  name: string;
}

const SLOTS_KEY = 'mmorpg.slots';
const SLOT_COUNT = 4;

interface StoredSlot { design: CharacterDesign; name: string; }

function loadSlots(): (StoredSlot | null)[] {
  try {
    const raw = localStorage.getItem(SLOTS_KEY);
    const arr = raw ? (JSON.parse(raw) as (StoredSlot | null)[]) : [];
    return Array.from({ length: SLOT_COUNT }, (_, i) => arr[i] ?? null);
  } catch { return Array.from({ length: SLOT_COUNT }, () => null); }
}
function saveSlots(slots: (StoredSlot | null)[]): void {
  try { localStorage.setItem(SLOTS_KEY, JSON.stringify(slots)); } catch { /* noop */ }
}

const STYLE_ID = 'launch-styles';
const CSS = `
#launch{position:fixed;inset:0;z-index:50;display:grid;grid-template-columns:1fr;gap:12px;
  background:radial-gradient(120% 120% at 50% 0%, #16213e 0%, #0b1020 60%, #05070f 100%);
  color:#f4f6fb;font-family:system-ui,sans-serif;padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));overflow:auto}
#launch h1{margin:.2em 0;font-size:clamp(22px,5vw,34px);text-align:center}
#launch .sub{text-align:center;opacity:.85;margin-top:0}
#launch .wrap{max-width:1000px;margin:0 auto;display:grid;gap:14px}
#launch .slots{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
#launch .slot{border:2px solid rgba(255,255,255,.2);border-radius:12px;background:rgba(255,255,255,.05);padding:10px;cursor:pointer;min-height:120px;text-align:left;color:#fff}
#launch .slot[aria-pressed="true"]{border-color:#4f8cff;background:rgba(79,140,255,.18)}
#launch .slot:focus-visible{outline:3px solid #ffd24d;outline-offset:2px}
#launch .slot .tag{font-size:12px;opacity:.7}
#launch .editor{display:grid;grid-template-columns:1fr;gap:12px;border:1px solid rgba(255,255,255,.15);border-radius:12px;padding:12px;background:rgba(0,0,0,.25)}
#launch .row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
#launch label{font-size:14px;min-width:120px}
#launch input[type=text]{flex:1;min-width:160px;min-height:44px;border-radius:8px;border:1px solid rgba(255,255,255,.3);background:#0b1020;color:#fff;padding:6px 10px}
#launch select{min-height:44px;border-radius:8px;background:#0b1020;color:#fff;border:1px solid rgba(255,255,255,.3);padding:6px}
#launch input[type=color]{width:48px;height:44px;border:none;background:none;padding:0;cursor:pointer}
#launch .preview{width:100%;height:240px;border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.15);background:#0b1020}
#launch .presets{display:flex;flex-wrap:wrap;gap:8px}
#launch .presets button{min-height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.06);color:#fff;padding:6px 10px;cursor:pointer}
#launch .presets button:focus-visible{outline:3px solid #ffd24d}
#launch .play{min-height:52px;font-size:18px;font-weight:700;border-radius:12px;border:none;background:#2e7d32;color:#fff;cursor:pointer;width:100%}
#launch .play:focus-visible{outline:3px solid #ffd24d;outline-offset:2px}
#launch .note{font-size:12px;opacity:.75;text-align:center}
@media (min-width:760px){#launch .editor{grid-template-columns:1.1fr 1fr}.preview{height:320px}}
@media (prefers-reduced-motion:reduce){#launch *{scroll-behavior:auto}}
`;

export class Launch {
  private root: HTMLElement;
  private slots = loadSlots();
  private selected = 0;
  private previewEngine: Engine | null = null;
  private previewScene: Scene | null = null;
  private previewChar: Character | null = null;
  private working: CharacterDesign = { ...DEFAULT_DESIGN };

  constructor(mount: HTMLElement, private onPlay: (r: LaunchResult) => void) {
    if (!document.getElementById(STYLE_ID)) { const s = document.createElement('style'); s.id = STYLE_ID; s.textContent = CSS; document.head.appendChild(s); }
    mount.innerHTML = '<div id="launch"></div>';
    this.root = mount.querySelector('#launch')!;
    this.render();
  }

  dispose(): void { this.stopPreview(); this.root.remove(); }

  private render(): void {
    const s = this.slots[this.selected];
    this.working = { ...(s?.design ?? DEFAULT_DESIGN) };
    const name = s?.name ?? '';

    this.root.innerHTML = `
      <div class="wrap" role="dialog" aria-label="Écran de lancement">
        <h1>MMORPG Web</h1>
        <p class="sub">Monde type World of Warcraft, simplifié &amp; accessible · desktop clavier + mobile tactile · PWA</p>

        <section aria-label="Slots de personnage">
          <h2>Personnages (slots)</h2>
          <div class="slots" role="listbox" aria-label="Slots">${this.slots.map((slot, i) => `
            <button class="slot" role="option" aria-pressed="${i === this.selected}" data-slot="${i}">
              <div><strong>Slot ${i + 1}</strong></div>
              <div class="tag">${slot ? escapeHtml(slot.name || 'Sans nom') : 'Vide — créer'}</div>
              <div class="tag">${slot ? escapeHtml(slot.design.presetId ?? slot.design.race) : 'nouveau personnage'}</div>
            </button>`).join('')}</div>
        </section>

        <section class="editor" aria-label="Création / design">
          <div>
            <div class="row"><label for="pname">Nom</label><input id="pname" type="text" maxlength="24" value="${escapeAttr(name)}" placeholder="Nom du personnage" /></div>
            <div class="row"><span class="label" id="lbl-preset">Personnages prêts</span>
              <div class="presets" aria-labelledby="lbl-preset">${CHARACTER_PRESETS.map((p) => `<button type="button" data-preset="${p.id}">${escapeHtml(p.label)}</button>`).join('')}</div></div>
            <div class="row"><label for="race">Style</label><select id="race">${['human','elf','dwarf','orc'].map((r) => `<option value="${r}" ${this.working.race === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
            <div class="row"><label for="body">Corpulence</label><select id="body">${['slim','stocky'].map((b) => `<option value="${b}" ${this.working.bodyType === b ? 'selected' : ''}>${b}</option>`).join('')}</select></div>
            <div class="row"><label for="skin">Peau</label><input id="skin" type="color" value="${this.working.skinTone}"></div>
            <div class="row"><label for="hair">Cheveux</label><input id="hair" type="color" value="${this.working.hairColor}"></div>
            <div class="row"><label for="outfit">Tenue</label><input id="outfit" type="color" value="${this.working.outfitColor}"></div>
            <div class="row"><label for="accent">Accent</label><input id="accent" type="color" value="${this.working.accentColor}"></div>
            <div class="row"><label><input id="cape" type="checkbox" ${this.working.cape ? 'checked' : ''}> Cape</label>
                       <label><input id="weapon" type="checkbox" ${this.working.weapon ? 'checked' : ''}> Arme</label></div>
          </div>
          <div><div class="preview" id="preview" aria-label="Aperçu 3D du personnage"></div></div>
        </section>

        <button class="play" id="play" type="button">Jouer ce personnage</button>
        <p class="note">Contrôles : clavier ZQSD (AZERTY) / flèches · Espace pour attaquer · Échap pour le menu · mobile joystick + bouton · PWA installable.</p>
      </div>`;

    // slots
    this.root.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((b) => b.addEventListener('click', () => { this.selected = Number(b.dataset.slot); this.render(); }));
    // presets
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.addEventListener('click', () => { const p = CHARACTER_PRESETS.find((x) => x.id === b.dataset.preset); if (p) { this.working = { ...p.design }; this.applyWorkingToDom(); this.refreshPreview(); } }));

    const bind = (id: string, ev: string, fn: (el: HTMLElement) => void) => { const el = this.root.querySelector<HTMLElement>('#' + id); el?.addEventListener(ev, () => fn(el)); };
    bind('race', 'change', (el) => { this.working.race = (el as HTMLSelectElement).value as CharacterDesign['race']; this.refreshPreview(); });
    bind('body', 'change', (el) => { this.working.bodyType = (el as HTMLSelectElement).value as CharacterDesign['bodyType']; this.refreshPreview(); });
    bind('skin', 'input', (el) => { this.working.skinTone = (el as HTMLInputElement).value; this.refreshPreview(); });
    bind('hair', 'input', (el) => { this.working.hairColor = (el as HTMLInputElement).value; this.refreshPreview(); });
    bind('outfit', 'input', (el) => { this.working.outfitColor = (el as HTMLInputElement).value; this.refreshPreview(); });
    bind('accent', 'input', (el) => { this.working.accentColor = (el as HTMLInputElement).value; this.refreshPreview(); });
    bind('cape', 'change', (el) => { this.working.cape = (el as HTMLInputElement).checked; this.refreshPreview(); });
    bind('weapon', 'change', (el) => { this.working.weapon = (el as HTMLInputElement).checked; this.refreshPreview(); });

    this.root.querySelector<HTMLButtonElement>('#play')!.addEventListener('click', () => this.play());
    this.startPreview();
  }

  private applyWorkingToDom(): void {
    const set = (id: string, v: string) => { const el = this.root.querySelector<HTMLInputElement | HTMLSelectElement>('#' + id); if (el) el.value = v; };
    set('race', this.working.race); set('body', this.working.bodyType); set('skin', this.working.skinTone);
    set('hair', this.working.hairColor); set('outfit', this.working.outfitColor); set('accent', this.working.accentColor);
    const cap = this.root.querySelector<HTMLInputElement>('#cape'); if (cap) cap.checked = this.working.cape;
    const wep = this.root.querySelector<HTMLInputElement>('#weapon'); if (wep) wep.checked = this.working.weapon;
  }

  private startPreview(): void {
    this.stopPreview();
    const host = this.root.querySelector<HTMLElement>('#preview'); if (!host) return;
    const canvas = document.createElement('canvas'); canvas.style.width = '100%'; canvas.style.height = '100%'; host.appendChild(canvas);
    const engine = new Engine(canvas, true, { preserveDrawingBuffer: false, antialias: true });
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.04, 0.06, 0.12, 1);
    const cam = new ArcRotateCamera('pc', -Math.PI / 2, Math.PI / 2.6, 4.5, new Vector3(0, 0.9, 0), scene);
    cam.lowerRadiusLimit = 3; cam.upperRadiusLimit = 8; cam.attachControl(canvas, true);
    new HemisphericLight('pl', new Vector3(0, 1, 0), scene).intensity = 1.0;
    const ch = createCharacter(scene, this.working, 'preview');
    ch.root.position.set(0, 0, 0);
    engine.runRenderLoop(() => { ch.update(engine.getDeltaTime() / 1000, false, performance.now()); scene.render(); });
    const ro = new ResizeObserver(() => engine.resize()); ro.observe(host);
    (engine as unknown as { _ro?: ResizeObserver })._ro = ro;
    this.previewEngine = engine; this.previewScene = scene; this.previewChar = ch;
  }

  private refreshPreview(): void { this.previewChar?.applyDesign(this.working); /* race/bodyType reconstruit au play */ this.rebuildPreview(); }

  private rebuildPreview(): void { this.startPreview(); }

  private stopPreview(): void {
    const ro = (this.previewEngine as unknown as { _ro?: ResizeObserver } | null)?._ro; ro?.disconnect();
    this.previewChar?.dispose(); this.previewScene?.dispose(); this.previewEngine?.dispose();
    this.previewChar = null; this.previewScene = null; this.previewEngine = null;
  }

  private play(): void {
    const nameEl = this.root.querySelector<HTMLInputElement>('#pname');
    const name = (nameEl?.value ?? '').trim().slice(0, 24) || `Joueur ${this.selected + 1}`;
    const design: CharacterDesign = { ...this.working, name };
    const slots = [...this.slots]; slots[this.selected] = { design, name }; this.slots = slots; saveSlots(slots);
    this.onPlay({ slot: this.selected, design, name });
  }
}

function escapeHtml(s: string): string { return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c)); }
function escapeAttr(s: string): string { return escapeHtml(s); }
