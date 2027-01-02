// Écran de lancement : choisir ou créer un personnage, le voir en 3D devant l'île, entrer en jeu.
// Trois colonnes (personnages, aperçu, apparence) ; empilé sur un petit écran, « Jouer » toujours visible.
// Personnages gardés en localStorage : le jeton d'un personnage est secret, il ne s'affiche ni ne se journalise.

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
  createCharacter, CHARACTER_PRESETS, DEFAULT_DESIGN, parseDesign, resolveArchetype,
  type CharacterDesign, type Character, type RaceStyle, type BodyType, type CharacterArchetype, type HairStyle,
} from './character';
import { addContactShadow } from './entities';
import { escapeText, icon, THEME_CSS, useStyle, type IconId } from './hud-styles';
import { cobbleTexture, mulberry32, stoneBlocksTexture } from './textures';

export interface LaunchResult {
  slot: number;
  design: CharacterDesign;
  name: string;
  /** Jeton secret du personnage : le serveur y rattache sa progression. */
  token: string;
}

const SLOTS_KEY = 'mmorpg.slots';
const SLOT_COUNT = 4;

interface StoredSlot { design: CharacterDesign; name: string; token?: string; level?: number; }

/** Jeton aléatoire de 128 bits (base64url), propre à un emplacement de personnage. */
function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function loadSlots(): (StoredSlot | null)[] {
  try {
    const raw = localStorage.getItem(SLOTS_KEY);
    const arr = raw ? (JSON.parse(raw) as (StoredSlot | null)[]) : [];
    // Un personnage gardé par une version plus ancienne n'a pas tous les champs d'aujourd'hui : parseDesign les complète.
    return Array.from({ length: SLOT_COUNT }, (_, i) => arr[i] && { ...arr[i], design: parseDesign(JSON.stringify(arr[i].design)) });
  } catch { return Array.from({ length: SLOT_COUNT }, () => null); }
}
function saveSlots(slots: (StoredSlot | null)[]): void {
  try { localStorage.setItem(SLOTS_KEY, JSON.stringify(slots)); } catch { /* noop */ }
}

/** Dernier niveau connu d'un personnage, montré sur son emplacement (la progression, elle, vit sur le serveur). */
export function rememberLevel(token: string, level: number): void {
  const slots = loadSlots(), mine = slots.find((s) => s?.token === token);
  if (!mine || mine.level === level) return;
  mine.level = level;
  saveSlots(slots);
}

const RACE_LABELS: Record<RaceStyle, string> = { human: 'Humain', elf: 'Elfe', dwarf: 'Nain', orc: 'Orc' };
const BODY_LABELS: Record<BodyType, string> = { slim: 'Svelte', stocky: 'Costaud' };
const ARCH_LABELS: Record<CharacterArchetype, string> = { warrior: 'Guerrier', ranger: 'Rôdeur', brawler: 'Cogneur', brute: 'Brute', mage: 'Mage' };
const ARCH_ICONS: Record<CharacterArchetype, IconId> = { warrior: 'sword', ranger: 'bow', brawler: 'hammer', brute: 'axe', mage: 'burst' };
const HAIR_LABELS: Record<HairStyle, string> = { hero: 'Mèche', braids: 'Tresses', mohawk: 'Crête', hood: 'Capuche', wizard: 'Chapeau de mage' };

function presetLabel(design: CharacterDesign): string {
  return CHARACTER_PRESETS.find((x) => x.id === design.presetId)?.label
    ?? `${RACE_LABELS[design.race] ?? 'Humain'}, ${ARCH_LABELS[resolveArchetype(design)].toLowerCase()}`;
}

/** Médaillon : arme de la classe sur la couleur de la tenue. */
const crest = (d: CharacterDesign): string => `<span class="crest" style="--tone:${escapeText(d.outfitColor)}">${icon(ARCH_ICONS[resolveArchetype(d)])}</span>`;

/** Champ du formulaire → propriété de l'apparence. */
const FIELDS: Record<string, keyof CharacterDesign> = {
  race: 'race', archetype: 'archetype', hairstyle: 'hairStyle', body: 'bodyType',
  feminine: 'feminine', skin: 'skinTone', hair: 'hairColor', outfit: 'outfitColor', accent: 'accentColor', cape: 'cape', weapon: 'weapon',
};
const REBUILD = ['race', 'archetype', 'hairstyle', 'body', 'feminine']; // changent la silhouette, pas seulement les couleurs

/**
 * L'île au couchant, du plus lointain au plus proche : montagnes, mer, village, sapins. Tout est tracé d'une graine
 * fixe, sans image ni animation.
 */
function landscape(): string {
  const rnd = mulberry32(21), W = 1600, H = 900, n = (v: number): string => v.toFixed(0);
  /** Crête par milieux déplacés ; `side` : ce que les bords ont de plus haut que le centre, laissé au personnage. */
  const ridge = (y: number, amp: number, side: number): number[] => {
    let p = [0, 0, 0, 0, 0, 0];
    for (let a = amp; p.length < 150; a *= 0.52) p = p.flatMap((v, i) => (i ? [(p[i - 1] + v) / 2 + (rnd() - 0.5) * a, v] : [v]));
    return p.map((v, i) => y - v - side * Math.abs((2 * i) / (p.length - 1) - 1) ** 1.6);
  };
  const land = (r: number[]): string => `M0 ${H}${r.map((y, i) => `L${n((i * W) / (r.length - 1))} ${n(y)}`).join('')}V${H}Z`;
  const on = (r: number[], x: number): number => r[Math.round((x / W) * (r.length - 1))];
  const pine = (x: number, y: number, h: number): string => {
    const w = h * 0.23, l = (a: number, b: number): string => `l${(a * w).toFixed(1)} ${(b * h).toFixed(1)}`;
    return `M${n(x)} ${n(y - h)}${l(0.5, 0.38)}${l(-0.2, 0)}${l(0.45, 0.32)}${l(-0.25, 0)}${l(0.5, 0.3)}${l(-2, 0)}${l(0.5, -0.3)}${l(-0.25, 0)}${l(0.45, -0.32)}${l(-0.2, 0)}Z`;
  };
  const wood = (r: number[], count: number, h: number, clear: number): string => Array.from({ length: count }, () => {
    const x = rnd() * W, c = Math.abs(x - W / 2) / (W / 2);
    return c < clear ? '' : pine(x, on(r, x) + 6, h * (0.55 + rnd() * 0.75) * (0.7 + c * 0.5));
  }).join('');
  let walls = '', panes = '';
  const town = ridge(668, 34, 26);
  for (const x of [250, 322, 398, 462, 540, 1050, 1128, 1212, 1290, 1368]) {
    const w = 46 + rnd() * 26, h = 24 + rnd() * 16, y = on(town, x) + 6, r = 24 + rnd() * 16;
    walls += `M${n(x)} ${n(y)}v${n(-h)}l${n(w / 2 - 4)} ${n(-r)}h8l${n(w / 2 - 4)} ${n(r)}v${n(h)}ZM${n(x + w * 0.7)} ${n(y - h - r * 0.4)}v${n(-r * 0.75)}h7v${n(r)}Z`;
    for (let i = 0; i < 2; i++) if (rnd() < 0.8) panes += `M${n(x + 8 + i * (w - 26))} ${n(y - h * 0.72)}h8v10h-8Z`;
  }
  const mill = `M1452 ${n(on(town, 1460) + 8)}l8-74h26l8 74ZM1456 ${n(on(town, 1460) - 64)}l17-18 17 18Z`, hub = `translate(1473 ${n(on(town, 1460) - 62)}) rotate(24)`;
  const far = ridge(470, 250, 170), mid = ridge(560, 130, 110), near = ridge(640, 46, 40), front = ridge(770, 60, 150);
  return `<svg class="scene" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="ls" x2="0" y2="1"><stop offset="0" stop-color="#16283a"/><stop offset=".34" stop-color="#4b6169"/><stop offset=".53" stop-color="#c89a6b"/><stop offset=".64" stop-color="#f4cf92"/></linearGradient>
      <radialGradient id="lg"><stop offset="0" stop-color="#fff3d2"/><stop offset=".14" stop-color="#ffe2a4" stop-opacity=".85"/><stop offset=".5" stop-color="#f3b766" stop-opacity=".28"/><stop offset="1" stop-color="#f3b766" stop-opacity="0"/></radialGradient>
      <linearGradient id="lf" gradientUnits="userSpaceOnUse" y1="210" x2="0" y2="600"><stop offset="0" stop-color="#e3e4dc"/><stop offset=".45" stop-color="#8b989b"/><stop offset="1" stop-color="#cfae87"/></linearGradient>
      <linearGradient id="lm" gradientUnits="userSpaceOnUse" y1="400" x2="0" y2="660"><stop offset="0" stop-color="#55686d"/><stop offset="1" stop-color="#a8967a"/></linearGradient>
      <linearGradient id="lw" x2="0" y2="1"><stop offset="0" stop-color="#ffe0a3"/><stop offset="1" stop-color="#7f8674"/></linearGradient>
      <linearGradient id="lb" x2="0" y2="1"><stop offset="0" stop-color="#120c07" stop-opacity="0"/><stop offset=".92" stop-color="#120c07"/></linearGradient>
      <radialGradient id="lv" cy=".42" r=".75"><stop offset=".45" stop-color="#0c0704" stop-opacity="0"/><stop offset="1" stop-color="#0c0704" stop-opacity=".78"/></radialGradient>
    </defs>
    <path fill="url(#ls)" d="M0 0H${W}V${H}H0Z"/>
    <circle cx="800" cy="545" r="470" fill="url(#lg)"/>
    <g fill="#ffe6bd" opacity=".34"><ellipse cx="430" cy="372" rx="260" ry="7"/><ellipse cx="560" cy="398" rx="190" ry="5"/><ellipse cx="1180" cy="352" rx="300" ry="8"/><ellipse cx="1060" cy="384" rx="170" ry="5"/><ellipse cx="820" cy="318" rx="240" ry="5"/></g>
    <path fill="url(#lf)" d="${land(far)}"/>
    <path fill="url(#lm)" d="${land(mid)}"/>
    <path fill="url(#lw)" d="M0 602H${W}V700H0Z"/>
    <path fill="#4c5d50" d="${land(near)}${wood(near, 150, 40, 0)}"/>
    <path fill="#2d3a32" d="${land(town)}${walls}${mill}"/>
    <path fill="none" stroke="#2d3a32" stroke-width="5" transform="${hub}" d="M-52 0H52M0-52V52"/>
    <path fill="#ffd27c" d="${panes}"/>
    <path fill="#17201a" d="${land(front)}${wood(front, 90, 128, 0.42)}"/>
    <path fill="#120c07" d="M0 ${H}V838Q420 812 800 776T${W} 838V${H}Z"/>
    <path fill="url(#lv)" d="M0 0H${W}V${H}H0Z"/>
    <path fill="url(#lb)" d="M0 780H${W}V${H}H0Z"/>
  </svg>`;
}
let scenery = '';

const WIDE = '(min-width:900px),(min-width:700px) and (max-height:520px)'; // trois colonnes
const CSS = `
#launch{position:fixed;inset:0;z-index:50;overflow:hidden auto;color:var(--text);font:15px/1.5 var(--sans);background:#120c07;scrollbar-color:var(--brass-lo) #120c07;scroll-padding-bottom:110px} /* Tab ne laisse aucun champ sous « Jouer » */
#launch .wrap{
  position:relative;box-sizing:border-box;min-height:100%;max-width:640px;margin:0 auto;display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-content:start;
  padding:0 max(12px,env(safe-area-inset-right)) 0 max(12px,env(safe-area-inset-left));
}
#launch .hero{z-index:1;pointer-events:none;text-align:center;text-shadow:0 2px 14px rgba(8,4,2,.85),0 0 3px rgba(8,4,2,.7)}
#launch h1{margin:0;font:700 clamp(29px,8vw,40px)/1.1 var(--serif);color:#fbe6b4}
#launch .sub{margin:3px 0 0;font-size:15px}
#launch h2{margin:0 0 10px;font:700 20px/1.2 var(--serif);color:var(--brass-hi)}

/* Aperçu : le personnage se tient dans le paysage, pas dans une boîte. */
#launch .view{position:relative;z-index:1;display:grid;gap:12px;margin:0 -12px;padding:max(12px,env(safe-area-inset-top)) 12px 14px}
#launch .view > *{position:relative}
#launch .view > .scene{position:absolute;top:0;left:calc(50% - 50vw);width:100vw;height:100%} /* d'un bord à l'autre de l'écran */
#launch .preview-stage{position:relative;min-height:0;height:clamp(250px,40vh,380px)}
#launch .preview{position:absolute;inset:-76px 0 0} /* passe derrière le titre : une épée levée n'est pas coupée */
#launch .preview canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab;-webkit-mask-image:linear-gradient(#000 82%,transparent);mask-image:linear-gradient(#000 82%,transparent)}
#launch .preview canvas:not(:focus-visible){outline:none}
#launch .preview canvas:active{cursor:grabbing!important}
#launch .nogl{position:absolute;inset:auto 0 90px;margin:0 auto;max-width:420px;text-align:center}
#launch .under{position:absolute;left:0;right:0;bottom:0;display:grid;justify-items:center;gap:6px;pointer-events:none}
#launch #preview-tag{margin:0;font:700 17px/1.2 var(--serif);text-shadow:0 1px 4px #000,0 0 10px #000}
#launch .ui-tabs{pointer-events:auto;padding:3px;border-radius:9px;background:rgba(18,12,7,.8)}
#launch .ui-tabs button{padding:0 14px;font-size:14px}

/* Emplacements : une plaque par personnage. */
#launch .slots{display:flex;gap:9px;overflow-x:auto;padding:3px;margin:-3px;scrollbar-width:none}
#launch .slot{position:relative;flex:none;width:min(256px,84%);display:flex;border-radius:8px;background:rgba(0,0,0,.3);box-shadow:inset 0 0 0 1px rgba(185,143,69,.35)}
#launch .slot:hover{background:rgba(255,226,170,.08)}
#launch .slot[data-sel="true"]{background:linear-gradient(180deg,#523b26,#2f2014);box-shadow:inset 0 0 0 2px var(--brass-hi)}
#launch .slot[data-empty="true"]:not([data-sel="true"]){background:none;box-shadow:none;outline:1px dashed rgba(203,184,150,.55);outline-offset:-1px}
#launch .slot-main{flex:1;min-width:0;display:grid;grid-template-columns:46px minmax(0,1fr);gap:11px;align-items:center;min-height:66px;padding:9px 8px 9px 10px;border:0;border-radius:8px;background:none;text-align:left;cursor:pointer}
#launch .crest{display:grid;place-items:center;width:46px;height:46px;border-radius:50%;border:3px solid transparent;font-size:23px;color:#fff3d6;background:linear-gradient(180deg,rgba(0,0,0,.1),rgba(0,0,0,.5)) padding-box,linear-gradient(var(--tone,#33241a),var(--tone,#33241a)) padding-box,var(--ring) border-box;box-shadow:0 0 0 1px var(--edge)}
#launch .crest .ic{filter:drop-shadow(0 1px 1px #000)}
#launch .slot b{display:block;font:700 17px/1.2 var(--serif);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#launch .slot small{display:block;font-size:13px;line-height:1.35;color:var(--dim)}
#launch .slot-del{align-self:center;flex:none;min-width:44px;height:44px;margin-right:4px;padding:0 8px;border:0;border-radius:7px;font-size:14px;color:var(--dim);background:none;cursor:pointer}
#launch .slot-del:hover{color:#ffc2b3;background:rgba(160,54,35,.35)}
#launch .slot-del[data-armed="true"]{font-weight:700;color:#fff;background:#8f2f1e}

#launch .pitch{display:grid;gap:11px;margin:0;padding:0;list-style:none}
#launch .pitch li{display:grid;grid-template-columns:34px minmax(0,1fr);gap:10px;font-size:14px;line-height:1.4;color:var(--dim)}
#launch .pitch .ic{font-size:26px;margin-top:3px;color:var(--brass)}
#launch .pitch b{display:block;font:700 16px/1.3 var(--serif);color:var(--text)}
#launch .slots:has(.pitch){display:block}
#launch .promise{margin:12px 2px 0;font:600 14px/1.4 var(--serif);color:var(--brass-hi)}

/* Apparence. */
#launch .acc summary{display:flex;align-items:center;gap:9px;min-height:44px;cursor:pointer;list-style:none;font:700 16px/1.2 var(--serif);color:var(--brass-hi)}
#launch .acc summary::-webkit-details-marker{display:none}
#launch .acc summary::before{content:"";width:7px;height:7px;margin:0 3px;border:solid currentColor;border-width:0 2px 2px 0;rotate:-45deg}
#launch .acc[open] summary::before{rotate:45deg}
#launch .acc + .acc{border-top:1px solid rgba(185,143,69,.28)}
#launch .acc[open]{padding-bottom:12px}
#launch .presets{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2px}
#launch .presets button{display:grid;align-content:start;justify-items:center;gap:5px;padding:7px 2px 6px;border:0;border-radius:8px;font-size:13px;line-height:1.25;color:var(--dim);background:none;cursor:pointer}
#launch .presets button:hover{background:rgba(255,226,170,.08)}
#launch .presets [aria-pressed="true"]{color:var(--brass-hi);background:rgba(255,226,170,.1);box-shadow:inset 0 0 0 2px var(--brass-hi)}
#launch .fields{display:grid;grid-template-columns:1fr 1fr;gap:9px}
#launch .fields label{display:grid;gap:3px;font-size:13px;font-weight:600;color:var(--dim)}
#launch .fields select{width:100%;padding:8px 9px;font-weight:400}
#launch .swatches{display:grid;grid-template-columns:repeat(4,1fr);gap:9px;margin-bottom:6px}
#launch .swatches label{display:grid;gap:4px;font-size:13px;text-align:center;cursor:pointer}
#launch input[type=color]{-webkit-appearance:none;appearance:none;width:100%;height:46px;padding:0;border:2px solid var(--brass);border-radius:8px;overflow:hidden;background:none;cursor:pointer;box-shadow:0 0 0 1px var(--edge)}
#launch input[type=color]::-webkit-color-swatch-wrapper{padding:0}
#launch input[type=color]::-webkit-color-swatch{border:0}
#launch input[type=color]::-moz-color-swatch{border:0}
#launch .toggle{display:flex;align-items:center;justify-content:space-between;cursor:pointer}

/* Nom et entrée en jeu. */
#launch .playbar{
  position:sticky;bottom:0;z-index:2;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:9px;margin:0 -12px;
  padding:12px 12px max(12px,env(safe-area-inset-bottom));background:linear-gradient(180deg,rgba(18,12,7,0),rgba(18,12,7,.94) 30%);
}
#launch #pname{min-width:0;min-height:56px;padding:0 16px;font:700 19px/1 var(--serif);color:var(--brass-hi)}
#launch #play{min-width:clamp(120px,34vw,190px);min-height:56px;font-size:21px}
#launch .note{margin:12px 2px 0;font-size:13px;color:var(--dim)}
@media (pointer:coarse){#launch .note{display:none}}
@media (min-height:700px){ /* téléphone : le titre défile, le personnage reste sous les yeux pendant qu'on le change */
  #launch{scroll-padding-top:max(40vh,250px)}
  #launch .view{position:sticky;top:-74px}
}
@media ${WIDE}{
  #launch{overflow:hidden}
  #launch .view{display:contents}
  #launch .view > .scene{position:fixed;left:0;z-index:-1}
  #launch .wrap{
    height:100%;max-width:1760px;gap:8px 18px;padding-top:max(12px,env(safe-area-inset-top));padding-bottom:max(12px,env(safe-area-inset-bottom));
    grid-template:"roster hero editor" auto "roster stage editor" minmax(0,1fr) "roster play editor" auto/300px minmax(0,1fr) 344px;
  }
  #launch .hero{grid-area:hero;padding-top:6px}
  #launch h1{font-size:clamp(30px,4vw,60px)}
  #launch .roster{grid-area:roster;align-self:start;max-height:100%;box-sizing:border-box;display:flex;flex-direction:column}
  #launch .preview-stage{grid-area:stage;height:auto}
  #launch .editor{grid-area:editor;align-self:start;max-height:100%;box-sizing:border-box;display:flex;flex-direction:column}
  #launch .playbar{grid-area:play;position:static;margin:0 auto;width:min(560px,100%);padding:4px 0 0;background:none}
  #launch .slots{flex-direction:column;overflow:hidden auto}
  #launch .slot{width:auto}
  #launch .scroll{min-height:0;overflow:hidden auto;padding-right:6px;margin-right:-6px;scrollbar-color:var(--brass-lo) transparent;scrollbar-width:thin}
}
@media (min-width:700px) and (max-height:520px){
  #launch .wrap{gap:4px 10px;grid-template-columns:222px minmax(0,1fr) 264px}
  #launch .sub{display:none}
  #launch .preview{top:-32px}
  #launch #preview-tag{position:absolute;clip-path:inset(50%)} /* pas la place sous les pieds ; toujours annoncé */
  #launch h1{font-size:23px}
  #launch .ui-frame{border-width:12px}
  #launch h2{font-size:17px;margin-bottom:6px}
  #launch .slot-main{grid-template-columns:36px minmax(0,1fr);gap:8px;min-height:54px;padding:5px 4px 5px 7px}
  #launch .crest{width:36px;height:36px;font-size:18px}
  #launch .slot b{font-size:15px}
  #launch :is(#pname,#play){min-height:46px;font-size:17px}
  #launch #play{min-width:110px}
  #launch .fields{grid-template-columns:1fr}
  #launch .presets{grid-template-columns:repeat(3,minmax(0,1fr))}
}
@media (min-width:3400px) and (min-height:1700px){#launch .wrap{zoom:1.7}}
`;

/** Première visite : ce que le jeu propose, à la place d'emplacements vides. */
const PITCH = `<ul class="pitch">${([
  ['map', 'Une île à parcourir à pied', 'Forêts, landes, marais, neiges : chaque région se découvre en marchant.'],
  ['scroll', 'Des gens à aider', 'Ils ont un nom, un métier et un souci. Tu suis leurs histoires une par une.'],
  ['sword', 'Des bêtes à repousser', 'Trois gestes suffisent : frapper, frapper fort, esquiver.'],
  ['flag', 'Une île partagée', 'Les autres voyageurs y marchent en même temps que toi.'],
] as Array<[IconId, string, string]>).map(([id, name, text]) => `<li>${icon(id)}<span><b>${name}</b>${text}</span></li>`).join('')}
</ul><p class="promise">Ni compte ni installation : donne un nom à ton personnage et entre.</p>`;

type PreviewPose = 'idle' | 'walk' | 'attack';
const POSE_LABELS: Record<PreviewPose, string> = { idle: 'Repos', walk: 'Course', attack: 'Combat' };

export class Launch {
  private root: HTMLElement;
  private slots = loadSlots();
  private selected = 0;
  private engine: Engine | null = null;
  private scene: Scene | null = null;
  private char: Character | null = null;
  private sizes: ResizeObserver | null = null;
  private pose: PreviewPose = 'idle';
  private working: CharacterDesign = { ...DEFAULT_DESIGN };

  constructor(mount: HTMLElement, private onPlay: (r: LaunchResult) => void) {
    useStyle('ui-theme', THEME_CSS);
    useStyle('launch-styles', CSS);
    mount.innerHTML = '<div id="launch"></div>';
    this.root = mount.querySelector('#launch')!;
    this.build();
    this.select(Math.max(0, this.slots.findIndex((s) => s !== null)));
    try { this.startPreview(); } catch { // pas de WebGL : le jeu ne peut pas tourner, autant dire pourquoi
      this.$('#preview').innerHTML = '<p class="nogl ui-frame">Ton navigateur n’affiche pas la 3D (WebGL). Active l’accélération matérielle dans ses réglages, ou essaie un autre navigateur.</p>';
      this.$<HTMLButtonElement>('#play').disabled = true;
    }
  }

  dispose(): void { this.stopPreview(); this.root.remove(); }

  private $<T extends HTMLElement = HTMLElement>(sel: string): T { return this.root.querySelector<T>(sel)!; }

  private build(): void {
    const open = matchMedia(WIDE).matches ? ' open' : '';
    const choice = (id: string, label: string, options: Record<string, string>): string =>
      `<label>${label}<select class="ui-field" id="${id}">${Object.entries(options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>`;
    const color = (id: string, label: string): string => `<label><input id="${id}" type="color">${label}</label>`;
    const toggle = (id: string, label: string): string => `<label class="toggle">${label}<span class="ui-switch"><input id="${id}" type="checkbox"><span class="track" aria-hidden="true"></span></span></label>`;
    this.root.innerHTML = `
      <main class="wrap">
        <div class="view">
        ${(scenery ||= landscape())}
        <header class="hero">
          <h1>Clairière-du-Vent</h1>
          <p class="sub">Les bêtes fuient. Aldric cherche des bras.</p>
        </header>
        <section class="preview-stage" aria-label="Aperçu du personnage">
          <div class="preview" id="preview"></div>
          <div class="under">
            <p id="preview-tag" aria-live="polite"></p>
            <div class="ui-tabs" role="group" aria-label="Pose">${(Object.keys(POSE_LABELS) as PreviewPose[]).map((p) => `<button type="button" data-pose="${p}" aria-pressed="${p === this.pose}">${POSE_LABELS[p]}</button>`).join('')}</div>
          </div>
        </section>
        </div>
        <section class="roster ui-frame" aria-labelledby="t-roster">
          <h2 id="t-roster">Tes personnages</h2>
          <div class="slots"></div>
          <p class="note">Z Q S D ou les flèches pour bouger, Espace pour attaquer, T pour parler. Tout se règle dans le menu, avec Échap.</p>
        </section>
        <section class="editor ui-frame" aria-labelledby="t-editor">
          <h2 id="t-editor">Apparence</h2>
          <div class="scroll">
            <details class="acc"${open}><summary>Modèles prêts</summary>
              <div class="presets">${CHARACTER_PRESETS.map((p) => `<button type="button" data-preset="${p.id}">${crest(p.design)}<span>${escapeText(p.label)}</span></button>`).join('')}</div>
            </details>
            <details class="acc"${open}><summary>Peuple et classe</summary>
              <div class="fields">${choice('race', 'Peuple', RACE_LABELS)}${choice('archetype', 'Classe', ARCH_LABELS)}${choice('hairstyle', 'Coiffure', HAIR_LABELS)}${choice('body', 'Carrure', BODY_LABELS)}</div>
              ${toggle('feminine', 'Traits féminins')}
            </details>
            <details class="acc"${open}><summary>Couleurs et tenue</summary>
              <div class="swatches">${color('skin', 'Peau')}${color('hair', 'Cheveux')}${color('outfit', 'Tenue')}${color('accent', 'Détails')}</div>
              ${toggle('cape', 'Cape')}${toggle('weapon', 'Arme visible')}
            </details>
          </div>
        </section>
        <form class="playbar">
          <input class="ui-field" id="pname" type="text" maxlength="24" placeholder="Nom du personnage" aria-label="Nom du personnage" autocomplete="off" enterkeyhint="go">
          <button class="ui-btn primary" id="play" type="submit">Jouer</button>
        </form>
      </main>`;

    this.root.addEventListener('click', (e) => this.onClick(e.target as HTMLElement));
    this.root.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement, key = FIELDS[el.id];
      if (!key) return;
      const shape = REBUILD.includes(el.id);
      this.working = { ...this.working, [key]: el.type === 'checkbox' ? el.checked : el.value };
      if (shape) delete this.working.presetId;
      if (shape) this.rebuildCharacter(); else this.char?.applyDesign(this.working);
      this.syncForm();
    });
    this.$('.playbar').addEventListener('submit', (e) => { e.preventDefault(); this.play(); });
  }

  private onClick(t: HTMLElement): void {
    const slot = t.closest<HTMLElement>('.slot'), del = t.closest<HTMLButtonElement>('.slot-del');
    const preset = CHARACTER_PRESETS.find((p) => p.id === t.closest<HTMLElement>('[data-preset]')?.dataset.preset);
    const pose = t.closest<HTMLElement>('[data-pose]')?.dataset.pose as PreviewPose | undefined;
    if (del) this.deleteSlot(Number(slot!.dataset.slot), del);
    else if (slot) {
      this.select(Number(slot.dataset.slot));
      this.$(`[data-slot="${this.selected}"] .slot-main`).focus(); // la liste est repeinte : le focus reste sur la plaque
    } else if (preset) {
      this.working = { ...preset.design, presetId: preset.id };
      this.rebuildCharacter();
      this.syncForm();
    } else if (pose) {
      this.pose = pose;
      for (const b of this.root.querySelectorAll<HTMLElement>('[data-pose]')) b.setAttribute('aria-pressed', String(b.dataset.pose === pose));
    }
  }

  /** Charge un emplacement : son personnage, ou un nouveau. */
  private select(i: number): void {
    this.selected = i;
    const s = this.slots[i];
    this.working = { ...(s?.design ?? DEFAULT_DESIGN) };
    this.$<HTMLInputElement>('#pname').value = s?.name ?? '';
    const first = this.slots.every((o) => !o); // première visite : quatre emplacements vides n'apprennent rien
    this.$('#t-roster').textContent = first ? 'Ce qui t’attend' : 'Tes personnages';
    this.$('.slots').innerHTML = first ? PITCH : this.slots.map((o, k) => this.slotHtml(o, k)).join('');
    this.rebuildCharacter();
    this.syncForm();
  }

  private slotHtml(s: StoredSlot | null, i: number): string {
    const name = s?.name || `Personnage ${i + 1}`;
    return `
      <div class="slot" data-slot="${i}" data-sel="${i === this.selected}" data-empty="${!s}">
        <button type="button" class="slot-main" aria-pressed="${i === this.selected}">
          ${s ? crest(s.design) : '<span class="crest">+</span>'}
          <span><b>${s ? escapeText(name) : 'Nouveau'}</b><small>${s ? `${escapeText(presetLabel(s.design))}${s.level ? `, niveau ${Number(s.level)}` : ''}` : 'Emplacement libre'}</small></span>
        </button>
        ${s ? `<button type="button" class="slot-del" aria-label="Effacer ${escapeText(name)}">${icon('close')}</button>` : ''}
      </div>`;
  }

  /** Effacer perd le jeton, donc la progression : un second appui, dans les 4 s, confirme. */
  private deleteSlot(i: number, btn: HTMLButtonElement): void {
    if (btn.dataset.armed !== 'true') {
      const label = btn.getAttribute('aria-label')!;
      btn.dataset.armed = 'true';
      btn.textContent = 'Effacer ?';
      btn.setAttribute('aria-label', `Confirmer : ${label} et sa progression`);
      window.setTimeout(() => { btn.dataset.armed = 'false'; btn.innerHTML = icon('close'); btn.setAttribute('aria-label', label); }, 4000);
      return;
    }
    this.slots = this.slots.map((s, k) => (k === i ? null : s));
    saveSlots(this.slots);
    this.select(this.selected);
    (this.root.querySelector<HTMLElement>(`[data-slot="${i}"] .slot-main`) ?? this.$('#pname')).focus(); // le dernier effacé laisse place à la présentation
  }

  /** Reporte l'apparence en cours dans le formulaire. */
  private syncForm(): void {
    for (const [id, key] of Object.entries(FIELDS)) {
      const el = this.$<HTMLInputElement>(`#${id}`), v = this.working[key];
      if (el.type === 'checkbox') el.checked = v === true; else el.value = String(v);
    }
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-preset]')) b.setAttribute('aria-pressed', String(b.dataset.preset === this.working.presetId));
    this.$('#preview-tag').textContent = presetLabel(this.working);
  }

  // -------------------------------------------------------------------------
  // Aperçu 3D sur fond transparent : le paysage de la page passe derrière
  // -------------------------------------------------------------------------
  private startPreview(): void {
    const host = this.$('#preview');
    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0; // les flèches tournent le personnage, comme la souris et le doigt
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Ton personnage en 3D : les flèches le font tourner');
    host.appendChild(canvas);
    const engine = (this.engine = new Engine(canvas, true, { antialias: true, alpha: true }));
    engine.setHardwareScalingLevel(1 / Math.min(2, window.devicePixelRatio || 1));
    engine.canvasTabIndex = 0; // sinon Babylon remet 1 (premier de la page) au premier mouvement de souris
    const scene = (this.scene = new Scene(engine));
    scene.clearColor = new Color4(0, 0, 0, 0);
    scene.defaultCursor = 'grab';

    const mat = (name: string, rough: number, metal: number, tint: Color3): PBRMaterial => {
      const m = new PBRMaterial(name, scene);
      m.albedoColor = tint; m.roughness = rough; m.metallic = metal;
      return m;
    };
    const stone = mat('pv-stone', 0.9, 0, new Color3(0.8, 0.76, 0.7)), cobble = mat('pv-cobble', 0.88, 0, new Color3(0.86, 0.82, 0.76)), brass = mat('pv-brass', 0.42, 0.25, new Color3(0.8, 0.58, 0.25));
    stone.albedoTexture = stoneBlocksTexture(scene, 31);
    cobble.albedoTexture = cobbleTexture(scene, 14);
    brass.emissiveColor = new Color3(0.16, 0.1, 0.03);
    const step = (name: string, y: number, height: number, top: number, bottom: number, m: PBRMaterial): void => {
      const c = CreateCylinder(name, { height, diameterTop: top, diameterBottom: bottom, tessellation: 40 }, scene);
      c.position.y = y; c.material = m;
    };
    step('pv-base', -0.17, 0.14, 1.72, 1.84, stone);
    step('pv-top', -0.05, 0.1, 1.46, 1.52, cobble);
    const ring = CreateTorus('pv-ring', { diameter: 1.48, thickness: 0.035, tessellation: 48 }, scene);
    ring.position.y = -0.01; ring.material = brass;

    const cam = new ArcRotateCamera('pc', Math.PI * 0.41, Math.PI / 2.25, 3.75, new Vector3(0, 1.02, 0), scene);
    cam.lowerRadiusLimit = 2.4; cam.upperRadiusLimit = 5;
    cam.lowerBetaLimit = 0.65; cam.upperBetaLimit = 1.45;
    cam.attachControl(canvas, true);

    // Le soleil bas est derrière lui, dans le paysage : contre-jour chaud, visage éclairé d'une lumière douce
    const sky = new HemisphericLight('pl', new Vector3(0.1, 1, 0.3), scene);
    sky.intensity = 0.9; sky.diffuse = new Color3(0.86, 0.88, 0.95); sky.groundColor = new Color3(0.42, 0.34, 0.27);
    const key = new DirectionalLight('pk', new Vector3(-0.5, -0.8, -0.9), scene);
    key.intensity = 1.5; key.diffuse = new Color3(1, 0.93, 0.82);
    const back = new DirectionalLight('pr', new Vector3(0.6, -0.35, 0.9), scene);
    back.intensity = 1.6; back.diffuse = new Color3(1, 0.74, 0.42);

    this.rebuildCharacter();
    engine.runRenderLoop(() => {
      const now = performance.now(), dt = Math.min(0.05, engine.getDeltaTime() / 1000), beat = (now % 1100) / 1100;
      if (this.pose === 'walk') this.char?.update(dt, { moving: true, action: 'walk' }, now);
      else if (this.pose === 'attack') this.char?.update(dt, { moving: false, action: beat < 0.6 ? 'attack' : 'idle', actionProgress: Math.min(1, beat / 0.6) }, now);
      else this.char?.update(dt, false, now);
      scene.render();
    });
    this.sizes = new ResizeObserver(() => engine.resize());
    this.sizes.observe(host);
  }

  private rebuildCharacter(): void {
    if (!this.scene) return;
    this.char?.dispose();
    this.char = createCharacter(this.scene, this.working, 'preview');
    addContactShadow(this.scene, this.char.root, 1.25);
  }

  private stopPreview(): void {
    this.sizes?.disconnect();
    this.char?.dispose();
    this.scene?.dispose();
    this.engine?.dispose();
    this.sizes = this.char = this.scene = this.engine = null;
  }

  private play(): void {
    const name = this.$<HTMLInputElement>('#pname').value.trim().slice(0, 24) || `Joueur ${this.selected + 1}`;
    const design: CharacterDesign = { ...this.working, name };
    // Le jeton suit l'emplacement : effacer le personnage l'oublie, le suivant repart de zéro.
    const old = this.slots[this.selected], token = old?.token ?? newToken();
    this.slots = this.slots.map((s, i) => (i === this.selected ? { ...old, design, name, token } : s));
    saveSlots(this.slots);
    this.onPlay({ slot: this.selected, design, name, token });
  }
}
