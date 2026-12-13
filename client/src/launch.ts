// Écran de LANCEMENT accessible : splash + slots de personnage + création/choix + design + aperçu 3D + PWA.
// Slots persistés en localStorage. Pas de secret. Préparé pour sync serveur plus tard.
// UI : desktop 2 colonnes (formulaire + aperçu 3D sticky), mobile empilé avec aperçu en premier
// et bouton Jouer fixe en bas. Tous les contrôles ≥44px, safe-area, focus visible, ARIA.

import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import {
  createCharacter, CHARACTER_PRESETS, DEFAULT_DESIGN, resolveArchetype, resolveHairStyle,
  type CharacterDesign, type Character, type RaceStyle, type BodyType, type CharacterArchetype, type HairStyle,
} from './character';
import { cobbleTexture, stoneBlocksTexture } from './textures';
import { loadSettings } from './settings';

export interface LaunchResult {
  slot: number;
  design: CharacterDesign;
  name: string;
  /** Jeton secret du personnage : le serveur y rattache sa progression. */
  token: string;
}

const SLOTS_KEY = 'mmorpg.slots';
const SLOT_COUNT = 4;

interface StoredSlot { design: CharacterDesign; name: string; token?: string; }

/** Jeton aléatoire de 128 bits (base64url), propre à un emplacement de personnage. */
function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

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

const RACE_LABELS: Record<RaceStyle, string> = { human: 'Humain', elf: 'Elfe', dwarf: 'Nain', orc: 'Orc' };
const BODY_LABELS: Record<BodyType, string> = { slim: 'Svelte', stocky: 'Costaud' };
const ARCH_LABELS: Record<CharacterArchetype, string> = {
  warrior: 'Guerrier (Épée & écu)',
  ranger: 'Rôdeur (Arc & carquois)',
  brawler: 'Cogneur (Marteau runique)',
  brute: 'Brute (Hache d’armes)',
  mage: 'Mage (Bâton & grimoire)',
};
const HAIR_LABELS: Record<HairStyle, string> = {
  hero: 'Mèche héroïque',
  braids: 'Tresses & bandeau',
  mohawk: 'Crête guerrière',
  hood: 'Capuche de rôdeur',
  wizard: 'Chapeau de mage',
};

function presetLabel(design: CharacterDesign): string {
  const p = CHARACTER_PRESETS.find((x) => x.id === design.presetId);
  return p?.label ?? `${RACE_LABELS[design.race] ?? 'Héros'} · ${ARCH_LABELS[resolveArchetype(design)].split(' ')[0]}`;
}

const STYLE_ID = 'launch-styles';
const CSS = `
#launch{position:fixed;inset:0;z-index:50;overflow-x:hidden;overflow-y:auto;
  background:
    radial-gradient(90% 50% at 50% -10%, rgba(64,110,220,.28) 0%, transparent 60%),
    radial-gradient(120% 120% at 50% 0%, #16213e 0%, #0b1020 60%, #05070f 100%);
  color:#f4f6fb;font-family:system-ui,sans-serif;
  padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));
  scroll-padding-bottom:120px} /* Tab ne laisse aucun champ sous la barre « Jouer » collante (WCAG 2.4.11) */
#launch ::selection{background:rgba(79,140,255,.4)}
#launch .wrap{max-width:1060px;margin:0 auto;display:flex;flex-direction:column;gap:16px}

/* --- En-tête --- */
#launch .hero{text-align:center;padding:8px 0 4px}
#launch h1{margin:0;font-size:clamp(26px,6vw,40px);font-weight:800;letter-spacing:.5px;
  background:linear-gradient(180deg,#fff 20%,#9db8ff 90%);-webkit-background-clip:text;background-clip:text;color:transparent}
#launch .sub{margin:6px auto 0;max-width:56ch;opacity:.82;font-size:clamp(13px,2.6vw,15px);line-height:1.45}

/* --- Layout --- */
#launch .layout{display:grid;grid-template-columns:1fr;gap:16px;align-items:stretch}
@media (min-width:900px){#launch .layout{grid-template-columns:1.1fr .9fr;align-items:start}}
#launch .col-main{display:grid;gap:14px;min-width:0}

/* --- Cartes génériques --- */
#launch .card{background:rgba(10,15,30,.72);border:1px solid rgba(255,255,255,.13);border-radius:16px;
  padding:14px;backdrop-filter:blur(8px);box-shadow:0 10px 30px rgba(0,0,0,.25);min-width:0}
#launch .card h2{margin:0 0 10px;font-size:15px;letter-spacing:.06em;text-transform:uppercase;opacity:.85}
#launch .card h3{margin:14px 0 8px;font-size:13px;letter-spacing:.05em;text-transform:uppercase;opacity:.7}
#launch .card h3:first-child{margin-top:0}
/* Sections repliables (mobile : fermées par défaut pour éviter le scroll forcé) */
#launch .acc summary{
  cursor:pointer;list-style:none;display:flex;align-items:center;gap:8px;
  font-size:13px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;opacity:.85;
  min-height:46px;user-select:none;border-radius:8px;padding:0 4px;
}
#launch .acc summary::-webkit-details-marker{display:none}
#launch .acc summary::before{content:'▸';font-size:12px;transition:transform .15s;opacity:.8}
#launch .acc[open] summary::before{transform:rotate(90deg)}
#launch .acc summary:hover{opacity:1;background:rgba(255,255,255,.05)}
#launch .acc summary:focus-visible{outline:3px solid #ffd24d;outline-offset:2px}
#launch .acc[open] summary{margin-bottom:4px}
#launch .acc > .row:first-of-type,#launch .acc > .swatches{margin-top:2px}

/* --- Slots : grille desktop, carrousel horizontal sur mobile --- */
#launch .slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;min-width:0;max-width:100%}
#launch .slot{
  position:relative;display:flex;flex-direction:column;gap:4px;text-align:left;
  border:2px solid rgba(255,255,255,.16);border-radius:14px;background:rgba(255,255,255,.045);
  padding:12px;min-height:86px;cursor:pointer;color:#fff;
  transition:border-color .15s,background .15s,transform .1s;
}
#launch .slot:has(.slot-del){padding-right:56px} /* place du ✕, seulement s'il y en a un */
#launch .slot:hover{border-color:rgba(255,255,255,.35);background:rgba(255,255,255,.08)}
#launch .slot:active{transform:scale(.985)}
#launch .slot.sel{border-color:#4f8cff;background:rgba(79,140,255,.16);box-shadow:0 0 0 1px rgba(79,140,255,.4) inset}
/* La remise à zéro vit ici, AVANT la règle de focus : en style en ligne elle effaçait le contour. */
#launch .slot .slot-main{all:unset;display:flex;flex-direction:column;gap:4px;flex:1;min-width:0;cursor:pointer}
#launch .slot .slot-main:focus-visible{outline:3px solid #ffd24d;outline-offset:2px;border-radius:10px}
#launch .slot .s-name{font-weight:700;font-size:15px;overflow-wrap:anywhere;
  overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
#launch .slot .s-meta{font-size:12px;opacity:.72;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#launch .slot .dot{width:10px;height:10px;border-radius:50%;display:inline-block;flex:none;border:1px solid rgba(255,255,255,.35)}
#launch .slot .empty-tag{font-style:italic}
#launch .slot .badge{font-size:11px;font-weight:700;letter-spacing:.05em;flex:none;margin-left:auto;
  background:#2e6bff;color:#fff;border-radius:6px;padding:2px 6px}
/* 44x44 : cible tactile minimum (un 32x32 était raté au doigt sur mobile). */
#launch .slot-del{
  position:absolute;top:4px;right:4px;width:44px;height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.2);
  background:rgba(0,0,0,.3);color:#ffb3ad;font-size:17px;cursor:pointer;line-height:1;
}
#launch .slot-del:hover{background:rgba(168,52,44,.55);color:#fff}
#launch .slot-del:focus-visible{outline:3px solid #ffd24d;outline-offset:1px}

/* --- Éditeur --- */
#launch .row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;padding:5px 0}
#launch .row > label,#launch .row > .lbl{font-size:14px;font-weight:600;min-width:104px;flex:none}
#launch .row .ctl{flex:1;min-width:0;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#launch input[type=text]{flex:1;min-width:150px;min-height:46px;border-radius:10px;
  border:1px solid rgba(255,255,255,.3);background:rgba(5,8,18,.9);color:#fff;padding:8px 12px;font-size:16px}
#launch input[type=text]:focus-visible,#launch select:focus-visible,#launch input[type=color]:focus-visible{outline:3px solid #ffd24d;outline-offset:1px}
#launch select{min-height:46px;flex:1;min-width:130px;border-radius:10px;background:rgba(5,8,18,.9);color:#fff;
  border:1px solid rgba(255,255,255,.3);padding:8px 10px;font-size:15px}
/* Interrupteurs tactiles : la cible est l'input (il couvre toute la pastille, ≥44px),
   le rail n'est que le visuel — un checkbox natif de 28px était raté au doigt. */
#launch .toggles{display:flex;gap:10px;flex-wrap:wrap;padding:10px 0 2px}
#launch .switch{
  position:relative;display:inline-flex;align-items:center;gap:10px;min-height:46px;
  padding:0 14px 0 12px;border-radius:12px;border:1px solid rgba(255,255,255,.2);
  background:rgba(255,255,255,.05);font-size:14px;font-weight:600;cursor:pointer;
  transition:border-color .15s,background .15s;
}
#launch .switch:hover{background:rgba(255,255,255,.09)}
#launch .switch:focus-within{outline:3px solid #ffd24d;outline-offset:2px}
#launch .switch:has(input:checked){border-color:rgba(79,140,255,.6);background:rgba(79,140,255,.16)}
#launch .switch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
#launch .switch .track{
  position:relative;flex:none;width:44px;height:26px;border-radius:999px;
  background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);
  transition:background .15s,border-color .15s;
}
#launch .switch .track::after{
  content:'';position:absolute;left:3px;top:50%;transform:translateY(-50%);
  width:20px;height:20px;border-radius:50%;background:#fff;
  box-shadow:0 1px 3px rgba(0,0,0,.45);transition:left .15s;
}
#launch .switch input:checked + .track{background:#4f8cff;border-color:#4f8cff}
#launch .switch input:checked + .track::after{left:19px}

/* --- Presets : chips avec pastille couleur --- */
#launch .presets{display:flex;flex-wrap:wrap;gap:8px;min-width:0;max-width:100%}
#launch .presets button{
  display:inline-flex;align-items:center;gap:8px;min-height:44px;border-radius:999px;
  border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.06);color:#fff;
  padding:6px 14px 6px 10px;cursor:pointer;font-size:14px;
}
#launch .presets button:hover{background:rgba(255,255,255,.12)}
#launch .presets button[aria-pressed="true"]{border-color:#72a3ff;background:rgba(79,140,255,.22)}
#launch .presets button:focus-visible{outline:3px solid #ffd24d}
#launch .presets .pdot{width:14px;height:14px;border-radius:50%;border:1px solid rgba(255,255,255,.4);flex:none}

/* --- Couleurs : pastilles larges et lisibles --- */
#launch .swatches{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;padding-top:6px}
#launch .swatch{display:flex;flex-direction:column;gap:6px}
#launch .swatch .s-label{font-size:13px;font-weight:600;opacity:.9}
#launch .swatch .s-field{display:flex;align-items:center;gap:8px}
#launch .swatch input[type=color]{
  -webkit-appearance:none;appearance:none;width:52px;height:46px;padding:0;border:1px solid rgba(255,255,255,.35);
  border-radius:10px;background:none;cursor:pointer;flex:none;
}
#launch .swatch input[type=color]::-webkit-color-swatch-wrapper{padding:3px}
#launch .swatch input[type=color]::-webkit-color-swatch{border:none;border-radius:7px}
#launch .swatch input[type=color]::-moz-color-swatch{border:none;border-radius:7px}
#launch .swatch .hex{font-size:12px;font-variant-numeric:tabular-nums;opacity:.7;min-width:64px}

/* --- Aperçu 3D --- */
#launch .preview-stage{position:relative;padding:0;overflow:hidden;min-height:360px;width:100%}
#launch .preview{position:absolute;inset:0;min-height:360px}
/* Deux colonnes : l'aperçu suit le défilement et ne dépasse jamais la hauteur de l'écran (paysage). */
@media (min-width:900px){
  #launch .preview-stage{position:sticky;top:12px;min-height:0;height:min(460px,calc(100vh - 110px))}
  #launch .preview{min-height:0}
}
#launch .preview canvas{display:block;width:100%;height:100%;touch-action:none}
#launch .preview-tag{
  position:absolute;left:12px;bottom:10px;font-size:12px;font-weight:600;letter-spacing:.04em;
  background:rgba(8,12,24,.72);border:1px solid rgba(255,255,255,.2);border-radius:8px;
  padding:4px 10px;pointer-events:none;max-width:calc(100% - 140px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
}
#launch .preview-hint{
  position:absolute;right:12px;top:10px;font-size:11px;opacity:.8;background:rgba(8,12,24,.64);
  border-radius:8px;padding:4px 8px;pointer-events:none;
}
#launch .preview-pose{
  position:absolute;right:12px;bottom:10px;min-height:44px;padding:6px 12px;border-radius:10px;
  border:1px solid rgba(255,255,255,.28);background:rgba(12,18,36,.82);color:#fff;font-size:12px;font-weight:600;cursor:pointer;
}
#launch .preview-pose:hover{background:rgba(46,107,255,.45)}
#launch .preview-pose:focus-visible{outline:3px solid #ffd24d;outline-offset:2px}
#launch .preview-name{
  position:absolute;left:14px;bottom:42px;font-size:clamp(17px,4.5vw,22px);font-weight:800;letter-spacing:.03em;
  text-shadow:0 2px 10px rgba(0,0,0,.9);pointer-events:none;max-width:calc(100% - 140px);
  overflow-wrap:anywhere;line-height:1.15; /* un nom long passe sur deux lignes, il n'est plus coupé */
}

/* --- Bouton jouer : collé en bas de l'écran sur tous les gabarits (il sortait de l'écran sur bureau) --- */
#launch .playbar{
  position:sticky;bottom:0;z-index:2;
  margin-bottom:calc(-1 * max(24px,env(safe-area-inset-bottom)));
  padding:12px 0 max(12px,env(safe-area-inset-bottom));
  background:linear-gradient(180deg,rgba(5,7,15,0) 0%,rgba(5,7,15,.94) 40%,#05070f 100%);
}
#launch .play{
  min-height:56px;font-size:19px;font-weight:800;letter-spacing:.04em;border-radius:14px;border:none;
  background:linear-gradient(180deg,#43a047,#2e7d32);color:#fff;cursor:pointer;width:100%;
  box-shadow:0 8px 22px rgba(46,125,50,.4);transition:transform .08s,filter .15s;
}
#launch .play:hover{filter:brightness(1.08)}
#launch .play:active{transform:scale(.985)}
#launch .play:focus-visible{outline:3px solid #ffd24d;outline-offset:2px}
#launch .note{font-size:12px;opacity:.7;text-align:center;margin:0;line-height:1.5}

/* --- Une colonne (moins de 900 px de large, quel que soit le pointeur) : aperçu en tête, carrousels --- */
@media (max-width:899px){
  #launch .layout{display:flex;flex-direction:column;gap:14px}
  #launch .hero h1{font-size:clamp(24px,7vw,30px)}
  #launch .hero .sub{font-size:13px}
  /* Aperçu = hero visuel en haut d'écran */
  #launch .preview-stage{
    order:-1;min-height:0;height:clamp(220px,32vh,300px);
    border-radius:20px;border:1px solid rgba(255,255,255,.18);
    box-shadow:0 14px 34px rgba(0,0,0,.4);
  }
  #launch .preview{min-height:0}
  #launch .preview-name{bottom:42px;font-size:20px}
  /* Slots : carrousel horizontal avec snap */
  #launch .slots{
    display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;
    padding:2px 2px 10px;margin:0 -2px;
    scrollbar-width:none;
  }
  #launch .slots::-webkit-scrollbar{display:none}
  #launch .slot{min-width:174px;scroll-snap-align:start;flex:none}
  /* Presets : chips scrollables */
  #launch .presets{flex-wrap:nowrap;overflow-x:auto;scroll-snap-type:x proximity;padding-bottom:4px;scrollbar-width:none}
  #launch .presets::-webkit-scrollbar{display:none}
  #launch .presets button{flex:none;scroll-snap-align:start}
}
/* --- Doigt ou petit écran : cibles plus grandes --- */
@media (max-width:899px),(pointer:coarse){
  #launch .swatches{grid-template-columns:repeat(2,1fr);gap:10px}
  #launch .swatch input[type=color]{width:56px;height:50px}
  #launch .play{min-height:58px;font-size:20px;border-radius:16px}
  #launch .note{display:none}
  #launch input[type=text]{font-size:16px} /* évite le zoom iOS */
}
@media (max-width:380px){
  #launch .slot{min-width:160px;min-height:80px}
  #launch .swatches{grid-template-columns:1fr 1fr}
}
/* Téléphone en paysage (hauteur très faible) : ni l'aperçu ni le bouton ne mangent l'écran. */
@media (pointer:coarse) and (max-height:520px){
  #launch .preview-name{font-size:16px;bottom:34px}
  #launch .preview-hint{display:none}
  #launch .playbar{padding-top:8px;padding-bottom:max(8px,env(safe-area-inset-bottom))}
  #launch .play{min-height:46px;font-size:17px}
}
@media (pointer:coarse) and (max-height:520px) and (max-width:899px){#launch .preview-stage{height:132px}}
@media (prefers-reduced-motion:reduce){
  #launch *{scroll-behavior:auto;transition:none!important}
}
`;

type PreviewPose = 'idle' | 'walk' | 'attack';
const POSE_LABELS: Record<PreviewPose, string> = {
  idle: 'Pose : Repos',
  walk: 'Pose : Course',
  attack: 'Pose : Combat',
};

export class Launch {
  private root: HTMLElement;
  private slots = loadSlots();
  private selected = 0;
  private previewEngine: Engine | null = null;
  private previewScene: Scene | null = null;
  private previewChar: Character | null = null;
  private previewTag: HTMLElement | null = null;
  private previewPose: PreviewPose = 'idle';
  private working: CharacterDesign = { ...DEFAULT_DESIGN };
  private workingPresetId: string | undefined;

  constructor(mount: HTMLElement, private onPlay: (r: LaunchResult) => void) {
    if (!document.getElementById(STYLE_ID)) { const s = document.createElement('style'); s.id = STYLE_ID; s.textContent = CSS; document.head.appendChild(s); }
    mount.innerHTML = '<div id="launch"></div>';
    this.root = mount.querySelector('#launch')!;
    this.render();
  }

  dispose(): void { this.stopPreview(); this.root.remove(); }

  private render(): void {
    const compact = window.matchMedia('(max-width:899px),(pointer:coarse)').matches;
    const s = this.slots[this.selected];
    const base = s?.design ?? DEFAULT_DESIGN;
    const arch = resolveArchetype(base);
    const hair = resolveHairStyle(base, arch);
    this.working = { ...DEFAULT_DESIGN, ...base, archetype: arch, hairStyle: hair };
    this.workingPresetId = s?.design.presetId;
    const name = s?.name ?? '';

    this.root.innerHTML = `
      <div class="wrap" role="dialog" aria-label="Écran de lancement">
        <header class="hero">
          <h1>MMORPG Web</h1>
          <p class="sub">Monde heroic-fantasy, simplifié &amp; accessible · clavier ZQSD / tactile · PWA installable</p>
        </header>

        <div class="layout">
          <div class="col-main">
            <section class="card" aria-label="Slots de personnage">
              <h2>Personnages</h2>
              <div class="slots" role="group" aria-label="Slots de personnage">${this.slots.map((slot, i) => this.slotHtml(slot, i)).join('')}</div>
            </section>

            <section class="card" aria-label="Création et design du personnage">
              <h2>Nouveau personnage</h2>

              <details class="acc"${compact ? '' : ' open'}>
                <summary>Identité</summary>
                <div class="row"><label for="pname">Nom</label>
                  <div class="ctl"><input id="pname" type="text" maxlength="24" value="${escapeAttr(name)}" placeholder="Nom du personnage" autocomplete="off" /></div>
                </div>
              </details>

              <details class="acc"${compact ? '' : ' open'}>
                <summary>Modèle</summary>
                <div class="row"><span class="lbl" id="lbl-preset">Personnages prêts</span>
                  <div class="ctl"><div class="presets" role="group" aria-labelledby="lbl-preset">${CHARACTER_PRESETS.map((p) => `
                    <button type="button" data-preset="${p.id}" aria-pressed="${p.id === this.workingPresetId}">
                      <span class="pdot" style="background:${p.design.outfitColor}" aria-hidden="true"></span>${escapeHtml(p.label)}
                    </button>`).join('')}</div></div>
                </div>
                <div class="row"><label for="race">Peuple</label>
                  <div class="ctl"><select id="race">${(Object.keys(RACE_LABELS) as RaceStyle[]).map((r) => `<option value="${r}" ${this.working.race === r ? 'selected' : ''}>${RACE_LABELS[r]}</option>`).join('')}</select></div>
                </div>
                <div class="row"><label for="archetype">Archétype</label>
                  <div class="ctl"><select id="archetype">${(Object.keys(ARCH_LABELS) as CharacterArchetype[]).map((a) => `<option value="${a}" ${arch === a ? 'selected' : ''}>${ARCH_LABELS[a]}</option>`).join('')}</select></div>
                </div>
                <div class="row"><label for="hairstyle">Coiffure</label>
                  <div class="ctl"><select id="hairstyle">${(Object.keys(HAIR_LABELS) as HairStyle[]).map((h) => `<option value="${h}" ${hair === h ? 'selected' : ''}>${HAIR_LABELS[h]}</option>`).join('')}</select></div>
                </div>
                <div class="row"><label for="body">Corpulence</label>
                  <div class="ctl"><select id="body">${(Object.keys(BODY_LABELS) as BodyType[]).map((b) => `<option value="${b}" ${this.working.bodyType === b ? 'selected' : ''}>${BODY_LABELS[b]}</option>`).join('')}</select></div>
                </div>
              </details>

              <details class="acc"${compact ? '' : ' open'}>
                <summary>Apparence</summary>
                <div class="swatches">
                  ${this.swatch('skin', 'Peau', this.working.skinTone)}
                  ${this.swatch('hair', 'Cheveux', this.working.hairColor)}
                  ${this.swatch('outfit', 'Tenue', this.working.outfitColor)}
                  ${this.swatch('accent', 'Accent', this.working.accentColor)}
                </div>
                <div class="toggles">
                  <label class="switch"><input id="cape" type="checkbox" ${this.working.cape ? 'checked' : ''}><span class="track" aria-hidden="true"></span><span>Cape</span></label>
                  <label class="switch"><input id="weapon" type="checkbox" ${this.working.weapon ? 'checked' : ''}><span class="track" aria-hidden="true"></span><span>Arme</span></label>
                </div>
              </details>
            </section>
          </div>

          <aside class="preview-stage card" aria-label="Aperçu 3D du personnage">
            <div class="preview" id="preview"></div>
            <div class="preview-hint">Glisser : pivoter · pincer : zoom</div>
            <div class="preview-name" id="preview-name">${escapeHtml(name || 'Nouveau héros')}</div>
            <div class="preview-tag" id="preview-tag">${escapeHtml(presetLabel(this.working))}</div>
            <button type="button" class="preview-pose" id="preview-pose">${POSE_LABELS[this.previewPose]}</button>
          </aside>
        </div>

        <p class="note">Clavier : Z Q S D / flèches pour bouger · Espace attaque · E compétence · F esquive · T parler · J journal · Échap menu. Mobile : joystick + boutons.</p>
        <div class="playbar">
          <button class="play" id="play" type="button">${name ? `Jouer — ${escapeHtml(name)}` : 'Jouer'}</button>
        </div>
      </div>`;

    this.previewTag = this.root.querySelector('#preview-tag');

    // --- slots ---
    this.root.querySelectorAll<HTMLElement>('.slot[data-slot]').forEach((b) =>
      b.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-slot-del]')) return;
        this.selected = Number(b.dataset.slot);
        this.render();
        // Le rendu recrée la carte : le focus clavier reste sur le slot choisi.
        this.root.querySelector<HTMLElement>(`.slot[data-slot="${this.selected}"] .slot-main`)?.focus();
      }));
    this.root.querySelectorAll<HTMLButtonElement>('[data-slot-del]').forEach((b) =>
      b.addEventListener('click', (e) => { e.stopPropagation(); this.deleteSlot(Number(b.dataset.slotDel)); }));

    // --- presets ---
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        const p = CHARACTER_PRESETS.find((x) => x.id === b.dataset.preset);
        if (!p) return;
        this.working = { ...p.design };
        this.workingPresetId = p.id;
        this.applyWorkingToDom();
        this.syncPresetPressed();
        this.rebuildCharacter();
        this.updateTag();
      }));

    // --- pose preview cycle ---
    const poseBtn = this.root.querySelector<HTMLButtonElement>('#preview-pose');
    poseBtn?.addEventListener('click', () => {
      const order: PreviewPose[] = ['idle', 'walk', 'attack'];
      this.previewPose = order[(order.indexOf(this.previewPose) + 1) % order.length];
      poseBtn.textContent = POSE_LABELS[this.previewPose];
    });

    // --- champs ---
    const bind = (id: string, ev: string, fn: (el: HTMLElement) => void) => {
      const el = this.root.querySelector<HTMLElement>('#' + id);
      el?.addEventListener(ev, () => fn(el));
    };
    bind('race', 'change', (el) => {
      this.working.race = (el as HTMLSelectElement).value as RaceStyle;
      this.workingPresetId = undefined; this.syncPresetPressed();
      this.rebuildCharacter(); this.updateTag();
    });
    bind('archetype', 'change', (el) => {
      this.working.archetype = (el as HTMLSelectElement).value as CharacterArchetype;
      this.workingPresetId = undefined; this.syncPresetPressed();
      this.rebuildCharacter(); this.updateTag();
    });
    bind('hairstyle', 'change', (el) => {
      this.working.hairStyle = (el as HTMLSelectElement).value as HairStyle;
      this.workingPresetId = undefined; this.syncPresetPressed();
      this.rebuildCharacter(); this.updateTag();
    });
    bind('body', 'change', (el) => {
      this.working.bodyType = (el as HTMLSelectElement).value as BodyType;
      this.workingPresetId = undefined; this.syncPresetPressed();
      this.rebuildCharacter(); this.updateTag();
    });
    this.bindColor('skin', 'skinTone');
    this.bindColor('hair', 'hairColor');
    this.bindColor('outfit', 'outfitColor');
    this.bindColor('accent', 'accentColor');
    bind('cape', 'change', (el) => { this.working.cape = (el as HTMLInputElement).checked; this.workingPresetId = undefined; this.syncPresetPressed(); this.applyDesignOnly(); this.updateTag(); });
    bind('weapon', 'change', (el) => { this.working.weapon = (el as HTMLInputElement).checked; this.workingPresetId = undefined; this.syncPresetPressed(); this.applyDesignOnly(); this.updateTag(); });

    const pname = this.root.querySelector<HTMLInputElement>('#pname');
    pname?.addEventListener('input', () => {
      const v = pname.value.trim().slice(0, 24);
      const pn = this.root.querySelector<HTMLElement>('#preview-name');
      if (pn) pn.textContent = v || 'Nouveau héros';
      const pb = this.root.querySelector<HTMLElement>('#play');
      if (pb) pb.textContent = v ? `Jouer — ${v}` : 'Jouer';
    });

    this.root.querySelector<HTMLButtonElement>('#play')!.addEventListener('click', () => this.play());
    this.startPreview();
  }

  private slotHtml(slot: StoredSlot | null, i: number): string {
    const sel = i === this.selected;
    const meta = slot
      ? `<span class="dot" style="background:${slot.design.outfitColor}" aria-hidden="true"></span>${escapeHtml(presetLabel(slot.design))}`
      : '<span class="empty-tag">Nouveau personnage</span>';
    return `
      <div class="slot${sel ? ' sel' : ''}" data-slot="${i}">
        <button type="button" class="slot-main" aria-pressed="${sel}"${slot ? '' : ` aria-label="Slot ${i + 1} : vide, nouveau personnage"`}>
          <span class="s-name">${slot ? escapeHtml(slot.name || `Slot ${i + 1}`) : 'Vide'}</span>
          <span class="s-meta">${meta}${sel ? '<span class="badge">Sélectionné</span>' : ''}</span>
        </button>
        ${slot ? `<button type="button" class="slot-del" data-slot-del="${i}" aria-label="Supprimer le personnage du slot ${i + 1}">✕</button>` : ''}
      </div>`;
  }

  private swatch(id: string, label: string, value: string): string {
    return `<label class="swatch"><span class="s-label">${label}</span>
      <span class="s-field"><input id="${id}" type="color" value="${value}" /><output class="hex" data-hex="${id}">${value}</output></span>
    </label>`;
  }

  private bindColor(id: string, key: 'skinTone' | 'hairColor' | 'outfitColor' | 'accentColor'): void {
    const el = this.root.querySelector<HTMLInputElement>('#' + id);
    el?.addEventListener('input', () => {
      this.working[key] = el.value;
      const hex = this.root.querySelector<HTMLOutputElement>(`.swatch [data-hex="${id}"]`);
      if (hex) hex.textContent = el.value;
      this.applyDesignOnly();
      this.updateTag();
    });
  }

  private deleteSlot(i: number): void {
    const s = [...this.slots];
    s[i] = null;
    this.slots = s;
    saveSlots(s);
    const next = s.findIndex((x) => x !== null);
    this.selected = next === -1 ? 0 : next;
    this.render();
  }

  private syncPresetPressed(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.preset === this.workingPresetId)));
  }

  private updateTag(): void {
    if (this.previewTag) this.previewTag.textContent = presetLabel(this.working);
  }

  private applyWorkingToDom(): void {
    const set = (id: string, v: string) => { const el = this.root.querySelector<HTMLInputElement | HTMLSelectElement>('#' + id); if (el) el.value = v; };
    const arch = resolveArchetype(this.working);
    const hair = resolveHairStyle(this.working, arch);
    set('race', this.working.race);
    set('archetype', arch);
    set('hairstyle', hair);
    set('body', this.working.bodyType);
    set('skin', this.working.skinTone);
    set('hair', this.working.hairColor);
    set('outfit', this.working.outfitColor);
    set('accent', this.working.accentColor);
    const cap = this.root.querySelector<HTMLInputElement>('#cape'); if (cap) cap.checked = this.working.cape;
    const wep = this.root.querySelector<HTMLInputElement>('#weapon'); if (wep) wep.checked = this.working.weapon;
    const colorKeys = { skin: 'skinTone', hair: 'hairColor', outfit: 'outfitColor', accent: 'accentColor' } as const;
    for (const id of Object.keys(colorKeys) as (keyof typeof colorKeys)[]) {
      const hex = this.root.querySelector<HTMLOutputElement>(`.swatch [data-hex="${id}"]`);
      if (hex) hex.textContent = this.working[colorKeys[id]];
    }
  }

  // -------------------------------------------------------------------------
  // Aperçu 3D : caméra face 3/4, socle pavé runique, éclairage 3 points
  // -------------------------------------------------------------------------
  private startPreview(): void {
    this.stopPreview();
    const host = this.root.querySelector<HTMLElement>('#preview');
    if (!host || !host.clientWidth) return;

    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    host.appendChild(canvas);

    const engine = new Engine(canvas, true, { preserveDrawingBuffer: false, antialias: true, adaptToDeviceRatio: true });
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.05, 0.08, 0.16, 1);

    // Socle scénique : dalle pavée octogonale + rebord de pierre + anneau doré
    const stoneMat = new PBRMaterial('pv-stone-mat', scene);
    stoneMat.albedoTexture = stoneBlocksTexture(scene, 31);
    stoneMat.albedoColor = new Color3(0.75, 0.78, 0.84);
    stoneMat.roughness = 0.88;
    stoneMat.freeze();

    const cobbleMat = new PBRMaterial('pv-cobble-mat', scene);
    cobbleMat.albedoTexture = cobbleTexture(scene, 14);
    cobbleMat.albedoColor = new Color3(0.84, 0.82, 0.78);
    cobbleMat.roughness = 0.85;
    cobbleMat.freeze();

    const rimMat = new PBRMaterial('pv-rim-mat', scene);
    rimMat.albedoColor = new Color3(0.45, 0.68, 1);
    rimMat.emissiveColor = new Color3(0.18, 0.36, 0.68);
    rimMat.roughness = 0.3;
    rimMat.freeze();

    const baseRim = CreateCylinder('pv-base', { height: 0.16, diameterTop: 2.9, diameterBottom: 3.3, tessellation: 10 }, scene);
    baseRim.position.y = -0.09; baseRim.material = stoneMat; baseRim.isPickable = false;

    const topDisc = CreateCylinder('pv-top', { height: 0.05, diameter: 2.55, tessellation: 10 }, scene);
    topDisc.position.y = -0.01; topDisc.material = cobbleMat; topDisc.isPickable = false;

    const runeRing = CreateTorus('pv-rune', { diameter: 2.75, thickness: 0.05, tessellation: 24 }, scene);
    runeRing.position.y = 0.01; runeRing.material = rimMat; runeRing.isPickable = false;

    // Caméra orientée FACE 3/4 (+Z est devant le personnage)
    const cam = new ArcRotateCamera('pc', Math.PI * 0.38, Math.PI / 2.38, 2.85, new Vector3(0, 0.94, 0), scene);
    cam.lowerRadiusLimit = 2.0; cam.upperRadiusLimit = 5.5;
    cam.lowerBetaLimit = 0.65; cam.upperBetaLimit = 1.4;
    cam.attachControl(canvas, true);
    // Pas de rotation automatique si le réglage du menu ou la préférence du système demande moins de mouvement.
    cam.useAutoRotationBehavior = !(loadSettings().reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (cam.autoRotationBehavior) {
      cam.autoRotationBehavior.idleRotationSpeed = 0.36;
      cam.autoRotationBehavior.idleRotationWaitTime = 2400;
    }

    const hemi = new HemisphericLight('pl', new Vector3(0.2, 1, 0.4), scene);
    hemi.intensity = 0.82;
    hemi.diffuse = new Color3(0.84, 0.9, 1);
    hemi.groundColor = new Color3(0.26, 0.28, 0.32);

    const keyLight = new DirectionalLight('pk', new Vector3(-0.6, -0.8, -0.9), scene);
    keyLight.intensity = 1.35;
    keyLight.diffuse = new Color3(1, 0.94, 0.84);

    const rimLight = new DirectionalLight('pr', new Vector3(0.9, -0.25, 0.85), scene);
    rimLight.intensity = 0.95;
    rimLight.diffuse = new Color3(0.55, 0.78, 1);

    this.previewChar = createCharacter(scene, this.working, 'preview');
    this.previewChar.root.position.set(0, 0, 0);

    engine.runRenderLoop(() => {
      const now = performance.now();
      const dt = Math.min(0.05, engine.getDeltaTime() / 1000);
      if (this.previewChar) {
        if (this.previewPose === 'walk') {
          this.previewChar.update(dt, { moving: true, action: 'walk' }, now);
        } else if (this.previewPose === 'attack') {
          const cyc = (now % 1100) / 1100;
          this.previewChar.update(dt, { moving: false, action: cyc < 0.6 ? 'attack' : 'idle', actionProgress: Math.min(1, cyc / 0.6) }, now);
        } else {
          this.previewChar.update(dt, false, now);
        }
      }
      scene.render();
    });
    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(host);
    (engine as unknown as { _ro?: ResizeObserver })._ro = ro;
    this.previewEngine = engine; this.previewScene = scene;
  }

  private applyDesignOnly(): void {
    this.previewChar?.applyDesign(this.working);
  }

  private rebuildCharacter(): void {
    if (!this.previewScene || !this.previewChar) { this.startPreview(); return; }
    this.previewChar.dispose();
    this.previewChar = createCharacter(this.previewScene, this.working, 'preview');
    this.previewChar.root.position.set(0, 0, 0);
  }

  private stopPreview(): void {
    const eng = this.previewEngine as unknown as { _ro?: ResizeObserver } | null;
    eng?._ro?.disconnect();
    this.previewChar?.dispose();
    this.previewScene?.dispose();
    this.previewEngine?.dispose();
    this.previewChar = null;
    this.previewScene = null;
    this.previewEngine = null;
  }

  private play(): void {
    const nameEl = this.root.querySelector<HTMLInputElement>('#pname');
    const name = (nameEl?.value ?? '').trim().slice(0, 24) || `Joueur ${this.selected + 1}`;
    const design: CharacterDesign = { ...this.working, presetId: this.workingPresetId, name };
    const slots = [...this.slots];
    // Le jeton suit l'emplacement : supprimer le personnage l'oublie, le suivant repart de zéro.
    const token = slots[this.selected]?.token ?? newToken();
    slots[this.selected] = { design, name, token };
    this.slots = slots;
    saveSlots(slots);
    this.onPlay({ slot: this.selected, design, name, token });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
}
function escapeAttr(s: string): string { return escapeHtml(s); }
