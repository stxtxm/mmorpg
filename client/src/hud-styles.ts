// Langage visuel commun (HUD, feuilles, menu Échap, écran de lancement), puis feuille de style du HUD.
// Bois sombre pour les cadres, laiton pour ce qui se presse, parchemin pour ce qui se lit. Aucun fichier externe :
// titres en police système à empattements, icônes et coins de cadre en SVG embarqué.
// Aucune information portée par la couleur seule. Cibles >= 44 px, texte >= 11 px. Pas de `backdrop-filter` : par-dessus
// un canvas animé, il se recalcule à chaque image. scripts/smoke-browser.mjs échoue si deux blocs se recouvrent, si une
// cible fait moins de 44 px ou si un texte de bouton est coupé.

/** Icônes 24 × 24, pleines (evenodd) : en SVG dans le DOM (`icon`), en Path2D sur la carte (worldmap.ts). */
export const ICONS = {
  sword: 'M21.2 2.8 20.2 6 12 14.1 9.9 12 18 3.8ZM8 10.1 13.9 16 12.7 17.2 6.8 11.3ZM9 13.6 10.4 15 6.9 18.5 5.5 17.1ZM5 17.1a1.9 1.9 0 1 0 .01 0Z',
  burst: 'M11 3 13.3 10.7 21 13 13.3 15.3 11 23 8.7 15.3 1 13 8.7 10.7ZM19.2 1.5 20.3 4.7 23.5 5.8 20.3 6.9 19.2 10.1 18.1 6.9 14.9 5.8 18.1 4.7Z',
  dash: 'M12.5 3.5 21 12 12.5 20.5V15.7L16.2 12 12.5 8.3ZM5 3.5 13.5 12 5 20.5V15.7L8.7 12 5 8.3Z',
  potion: 'M8.5 2h7v2.2H14.3v4l4.5 8.2A3.8 3.8 0 0 1 15.5 22h-7a3.8 3.8 0 0 1-3.3-5.6L9.7 8.2v-4H8.5ZM11.3 4.2v4.4L8.9 13h6.2l-2.4-4.4V4.2Z',
  map: 'M2.5 5.5 9 3l6 2.5L21.5 3v15.5L15 21l-6-2.5L2.5 21ZM8.4 5v12.2h1.2V5ZM14.4 6.8V19h1.2V6.8Z',
  journal: 'M12 5.2C9.8 3.7 6.6 3 2.5 3v15.5c4 0 7.2.7 9.5 2.3 2.3-1.6 5.5-2.3 9.5-2.3V3c-4.1 0-7.3.7-9.5 2.2ZM11.4 7v11.3h1.2V7Z',
  bag: 'M8 8V6.5a4 4 0 0 1 8 0V8h3.2l1.6 13H3.2L4.8 8ZM10 8h4V6.5a2 2 0 0 0-4 0Z',
  chat: 'M5 3.5h14A2.5 2.5 0 0 1 21.5 6v8a2.5 2.5 0 0 1-2.5 2.5h-7L7 21v-4.5H5A2.5 2.5 0 0 1 2.5 14V6A2.5 2.5 0 0 1 5 3.5ZM7.3 8.8a1.3 1.3 0 1 0 .01 0ZM12 8.8a1.3 1.3 0 1 0 .01 0ZM16.7 8.8a1.3 1.3 0 1 0 .01 0Z',
  menu: 'M3 4.8h18v2.7H3ZM3 10.6h18v2.7H3ZM3 16.4h18v2.7H3Z',
  full: 'M3 3h7v2.6H5.6V10H3ZM14 3h7v7h-2.6V5.6H14ZM3 14h2.6v4.4H10V21H3ZM18.4 14H21v7h-7v-2.6h4.4Z',
  coin: 'M12 2.5a9.5 9.5 0 1 0 .01 0ZM12 5a7 7 0 1 1-.01 0ZM12 7.3 16.2 12 12 16.7 7.8 12Z',
  close: 'M5.6 3.8 12 10.2l6.4-6.4 1.8 1.8L13.8 12l6.4 6.4-1.8 1.8L12 13.8l-6.4 6.4-1.8-1.8L10.2 12 3.8 5.6Z',
  lock: 'M6.8 10V7.6a5.2 5.2 0 0 1 10.4 0V10h1.6v11H5.2V10ZM9.3 10h5.4V7.6a2.7 2.7 0 0 0-5.4 0ZM12 13.4a1.7 1.7 0 0 0-.9 3.1v2h1.8v-2a1.7 1.7 0 0 0-.9-3.1Z',
  star: 'M12 1.8 15 8.5 22.3 9.2 16.8 14.1 18.4 21.3 12 17.5 5.6 21.3 7.2 14.1 1.7 9.2 9 8.5Z',
  claws: 'M3.5 3c3.3 5 3.6 11.5-.3 18C9.5 15.5 9.3 8 3.5 3ZM10 3c3.3 5 3.6 11.5-.3 18C16 15.5 15.8 8 10 3ZM16.5 3c3.3 5 3.6 11.5-.3 18C22.5 15.5 22.3 8 16.5 3Z',
  skull: 'M12 2.2c-5.2 0-8.8 3.4-8.8 8.2 0 2.9 1.3 5.1 3.6 6.4v4h2.4v-2h1.6v2h2.4v-2h1.6v2h2.4v-4c2.3-1.3 3.6-3.5 3.6-6.4 0-4.8-3.6-8.2-8.8-8.2ZM8.5 9a2.1 2.1 0 1 0 .01 0ZM15.5 9a2.1 2.1 0 1 0 .01 0ZM12 13.2l1.3 2.5h-2.6Z',
  arch: 'M3.5 21.5V10.5a8.5 8.5 0 0 1 17 0v11h-5V10.7a3.5 3.5 0 0 0-7 0v10.8Z',
  flag: 'M4.5 2.5h2.2v1.3c3.8-1.7 7 1.5 12.8 0v9.4c-5.8 1.5-9-1.7-12.8 0v8.3H4.5Z',
  house: 'M12 2.8 22.5 12h-3v9.2h-5.7v-6h-3.6v6H4.5V12h-3Z',
  crystal: 'M12 1.5 17.8 12 12 22.5 6.2 12ZM12 6.2 14.8 12 12 17.8 9.2 12Z',
  goal: 'M12 1.5 22.5 12 12 22.5 1.5 12ZM12 5.5 5.5 12 12 18.5 18.5 12ZM12 9 15 12 12 15 9 12Z',
  locate: 'M10.9 1.8h2.2v3.3a7.1 7.1 0 0 1 5.8 5.8h3.3v2.2h-3.3a7.1 7.1 0 0 1-5.8 5.8v3.3h-2.2v-3.3a7.1 7.1 0 0 1-5.8-5.8H1.8v-2.2h3.3a7.1 7.1 0 0 1 5.8-5.8ZM12 7.2a4.8 4.8 0 1 0 .01 0ZM12 9.7a2.3 2.3 0 1 1-.01 0Z',
  arrow: 'M12 2 19.5 21 12 16.8 4.5 21Z',
  warn: 'M12 2.2 23 21.5H1ZM10.9 9h2.2l-.3 6.2h-1.6ZM12 16.5a1.3 1.3 0 1 0 .01 0Z',
  info: 'M12 2a10 10 0 1 0 .01 0ZM10.9 10.3h2.2V17.5h-2.2ZM12 6.2a1.4 1.4 0 1 0 .01 0Z',
  scroll: 'M6.5 2.5H20a2 2 0 0 1 2 2V8h-4.5v11a2.5 2.5 0 0 1-2.5 2.5H4.5A2.5 2.5 0 0 1 2 19v-1.5h2.5v-13a2 2 0 0 1 2-2ZM7.5 7v1.8h7V7ZM7.5 11v1.8h7V11Z',
  check: 'M9.3 20.2 2.3 13l2.3-2.3 4.7 4.8L19.4 4.3l2.3 2.2Z',
  bow: 'M6 2.2C15.5 3.5 20.5 8.5 21.8 18L19.6 18.3C18.3 9.9 14.1 5.7 5.7 4.4ZM5.4 4.6 6.6 3.4 20.6 17.4 19.4 18.6ZM3 19.6 15 7.6 16.4 9 4.4 21ZM14.2 5.2 19.6 4.4 18.8 9.8Z',
  hammer: 'M9 6 14 1 23 10 18 15ZM12 10.5 13.5 12 4.5 21 3 19.5Z',
  axe: 'M12.5 4.5C15 2 19 1.5 22 3 23 7 22 11 19.5 13.5 18.5 11.5 17.5 10.5 16.5 9.5L14.5 7.5C13.5 6.5 14 6 12.5 4.5ZM4 21.5 2.5 20 13.2 9.3 14.7 10.8Z',
  shield: 'M12 1.8 20.5 4.5V11c0 5.2-3.4 9.2-8.5 11.2C6.9 20.2 3.5 16.2 3.5 11V4.5ZM12 4.6 6 6.5V11c0 3.9 2.3 6.9 6 8.6Z',
} as const;
export type IconId = keyof typeof ICONS;

/** Titres, étiquettes de la carte : une police à empattements du système. */
export const SERIF = '"Palatino Linotype",Palatino,"Book Antiqua","URW Palladio L",P052,"Noto Serif","DejaVu Serif",Georgia,serif';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
/** Texte ou attribut sûr dans un `innerHTML`. */
export const escapeText = (s: string): string => s.replace(/[&<>"]/g, (c) => ENTITIES[c]);

/** Icône décorative (le nom accessible est sur le contrôle qui la porte). */
export const icon = (id: IconId): string =>
  `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="${ICONS[id]}"/></svg>`;

/** Pose une feuille de style une seule fois. */
export function useStyle(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const s = document.createElement('style');
  s.id = id;
  s.textContent = css;
  document.head.appendChild(s);
}

const svgUrl = (svg: string): string => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

// Cadre de laiton à coins creusés, découpé en 9 (border-image) : il s'étire à toute taille de panneau.
const FRAME = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6dc9c"/><stop offset=".45" stop-color="#b98f45"/><stop offset="1" stop-color="#7a5826"/></linearGradient></defs>
<path id="p" d="M17 6H55Q56 16 66 17V55Q56 56 55 66H17Q16 56 6 55V17Q16 16 17 6Z" fill="#20150d" stroke="#080503" stroke-width="6"/>
<path d="M17 6H55Q56 16 66 17V55Q56 56 55 66H17Q16 56 6 55V17Q16 16 17 6Z" fill="none" stroke="url(#b)" stroke-width="2.6"/>
<path d="M19.5 11.5H52.5Q54.5 17.5 60.5 19.5V52.5Q54.5 54.5 52.5 60.5H19.5Q17.5 54.5 11.5 52.5V19.5Q17.5 17.5 19.5 11.5Z" fill="none" stroke="#d9b56c" stroke-opacity=".38"/>
<g fill="url(#b)" stroke="#080503" stroke-width="1.2"><circle cx="8" cy="8" r="4"/><circle cx="64" cy="8" r="4"/><circle cx="8" cy="64" r="4"/><circle cx="64" cy="64" r="4"/></g></svg>`);

const RING = 'conic-gradient(from 210deg,#6a4c20,#f6dc9c 14%,#b98f45 30%,#6a4c20 48%,#e9c87c 66%,#8a6530 82%,#6a4c20)';

export const THEME_CSS = `
:root{
  --wood:#20150d;--wood-hi:#3b291b;--wood-lo:#130c07;--edge:#080503;
  --brass:#b98f45;--brass-hi:#f3d998;--brass-lo:#6a4c20;
  --parch:#e8d6ac;--ink:#2a1b0f;--ink-dim:#5b4124;
  --text:#f5ead4;--dim:#cbb896;--warn:#ffb070;
  --plate:rgba(18,11,6,.76); /* sous tout texte posé sur le monde : --dim y tient 4,8:1 même sur la neige */
  --serif:${SERIF};
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --ring:${RING};
}
.ic{width:1em;height:1em;fill:currentColor;flex:none;vertical-align:-.125em}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
:where(#hud,#game-menu,#launch) :where(button,input,select){font:inherit;color:inherit;-webkit-tap-highlight-color:transparent}
:where(#hud,#game-menu,#launch) :where(button,input,select,summary,[tabindex]):focus-visible{outline:3px solid #ffe39a;outline-offset:2px}
:where(.ui-parch) :where(button,input,select,summary):focus-visible{outline-color:#7a2d12}

.ui-frame{
  border:18px solid transparent;border-image:${FRAME} 24;
  background:
    linear-gradient(180deg,rgba(255,226,170,.06),transparent 30%,rgba(0,0,0,.22)) padding-box,
    repeating-linear-gradient(90deg,rgba(0,0,0,.2) 0 1px,rgba(255,226,170,.03) 1px 2px,transparent 2px 46px) padding-box,
    var(--wood) padding-box;
  box-shadow:0 18px 40px rgba(0,0,0,.6);
}
.ui-parch{
  color:var(--ink);text-shadow:none;border:1px solid #8d6c39;border-radius:3px;
  background:
    radial-gradient(60% 40% at 12% 8%,rgba(255,246,218,.7),transparent),
    radial-gradient(40% 50% at 92% 88%,rgba(120,80,30,.2),transparent),
    radial-gradient(30% 30% at 74% 18%,rgba(120,80,30,.08),transparent),
    var(--parch);
  box-shadow:inset 0 0 22px rgba(96,60,20,.28),0 2px 6px rgba(0,0,0,.45);
}
.ui-btn{
  display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:8px 18px;cursor:pointer;
  border:1px solid var(--edge);border-radius:7px;font:600 15px/1.2 var(--serif);color:var(--text);text-align:center;text-shadow:0 1px 1px rgba(0,0,0,.6);
  background:linear-gradient(180deg,#523b26,#2b1d12);
  box-shadow:inset 0 0 0 1px rgba(243,217,152,.42),inset 0 1px 0 1px rgba(255,240,205,.16),0 2px 4px rgba(0,0,0,.45);
}
.ui-btn:hover{background:linear-gradient(180deg,#664a30,#382617)}
.ui-btn:active{translate:0 1px}
.ui-btn.primary{color:#23160a;font-weight:700;text-shadow:0 1px 0 rgba(255,240,205,.5);background:linear-gradient(180deg,#f0cf85,#c4973f 55%,#a87a2c);box-shadow:inset 0 0 0 1px rgba(255,244,214,.55),0 2px 5px rgba(0,0,0,.5)}
.ui-btn.primary:hover{background:linear-gradient(180deg,#fbe0a0,#d4a94f 55%,#b98a36)}
.ui-btn.danger{background:linear-gradient(180deg,#a5402d,#661f15)}
.ui-btn.danger:hover{background:linear-gradient(180deg,#bb4d38,#7c281c)}
.ui-btn[aria-disabled="true"],.ui-btn:disabled{cursor:not-allowed;color:#d8c9ac;text-shadow:none;background:#4a4036;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
.ui-close{
  flex:none;display:grid;place-items:center;width:44px;height:44px;padding:0;cursor:pointer;border-radius:50%;border:3px solid transparent;font-size:15px;color:var(--brass-hi);
  background:radial-gradient(circle at 50% 35%,#6b2a1e,#35120b) padding-box,var(--ring) border-box;box-shadow:0 0 0 1px var(--edge),0 2px 6px rgba(0,0,0,.5);
}
.ui-close:hover{background:radial-gradient(circle at 50% 35%,#8d3a2a,#4a1a10) padding-box,var(--ring) border-box}
/* Onglets : languettes de bois ; celui qui est ouvert est en laiton et souligné. */
.ui-tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none}
.ui-tabs button{
  flex:none;display:inline-flex;align-items:center;gap:7px;min-height:44px;padding:8px 16px;cursor:pointer;border:1px solid var(--edge);border-radius:7px;
  font:600 15px/1.2 var(--serif);color:var(--dim);background:rgba(0,0,0,.25);
}
.ui-tabs button:focus-visible{outline-offset:-3px} /* la rangée défile : elle rognerait un contour extérieur */
.ui-tabs button:hover{color:var(--text);background:rgba(255,226,170,.08)}
.ui-tabs :is([aria-pressed="true"],[aria-selected="true"]){color:var(--brass-hi);background:linear-gradient(180deg,#523b26,#2f2014);box-shadow:inset 0 0 0 1px rgba(243,217,152,.45),inset 0 -3px 0 var(--brass)}
/* Interrupteur : l'input couvre toute la pastille (44 px de haut), le rail n'est que le visuel. */
.ui-switch{position:relative;flex:none;display:inline-flex;align-items:center;width:54px;height:44px}
.ui-switch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.ui-switch .track{position:relative;width:54px;height:28px;border-radius:15px;border:1px solid var(--edge);background:#120b06;box-shadow:inset 0 0 0 1px rgba(243,217,152,.35),inset 0 2px 5px #000;pointer-events:none}
.ui-switch .track::after{content:"";position:absolute;left:3px;top:2px;width:22px;height:22px;border-radius:50%;background:radial-gradient(circle at 40% 30%,#9c8a6d,#54452f);box-shadow:0 1px 3px #000;transition:left .15s}
.ui-switch input:checked + .track{background:linear-gradient(180deg,#5c7d33,#7fa646)}
.ui-switch input:checked + .track::after{left:27px;background:radial-gradient(circle at 40% 30%,#fff0c8,#c4973f)}
.ui-switch input:focus-visible + .track{outline:3px solid #ffe39a;outline-offset:2px}
.ui-field{min-height:44px;padding:8px 12px;border:1px solid var(--edge);border-radius:6px;font-size:16px;color:var(--text);background:#120b06;box-shadow:inset 0 0 0 1px rgba(243,217,152,.35),inset 0 2px 6px #000}
.ui-field::placeholder{color:#a08d6c;opacity:1}
select.ui-field{cursor:pointer}
select.ui-field option{background:#1a110a;color:var(--text)}
@media (prefers-reduced-motion:reduce){.ui-switch .track::after{transition:none}}
`;

/** Mouvement réduit : mêmes règles pour la préférence du système et pour le réglage du menu. */
const reduced = (hud: string): string => `
  ${hud} :is(.toast,.advice,.prologue p,.place,.status::before,.bar i,.map-zone,.npc-label){animation:none;transition:none}
  ${hud} .float{animation-duration:.5s}
  ${hud} .hurt{display:none} /* pas de flash rouge plein écran : barre de vie, nombre et journal le disent */
`;

export const HUD_CSS = `
#hud{
  position:fixed;inset:0;z-index:10;pointer-events:none;color:var(--text);font:14px/1.35 var(--sans);
  text-shadow:0 1px 2px rgba(0,0,0,.75);user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;
  --t:max(12px,env(safe-area-inset-top));--r:max(12px,env(safe-area-inset-right));--b:max(12px,env(safe-area-inset-bottom));--l:max(12px,env(safe-area-inset-left));
  --mm:158px;      /* diamètre de la mini-carte */
  --self:276px;    /* largeur du cadre du joueur */
  --z:1;           /* grossissement des très grands écrans */
}
#hud *,#hud *::before,#hud *::after{box-sizing:border-box}
#hud :is(.frame,.mapbox,.tracker,.top,.chat,.log,.abilities,.interact,.sheet:not(.map-sheet)){zoom:var(--z)}
@media (min-width:2400px) and (min-height:1200px){#hud{--z:1.25}}
@media (min-width:3400px) and (min-height:1700px){#hud{--z:1.7}}

/* ---------------- Cadres du joueur et de la cible ---------------- */
#hud .frame{
  position:absolute;top:var(--t);display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:0 9px;
  padding:5px 12px 6px 5px;border-radius:38px 11px 11px 38px;border:1px solid var(--edge);
  background:linear-gradient(180deg,rgba(66,46,30,.95),rgba(25,16,10,.95));
  box-shadow:inset 0 0 0 1px rgba(243,217,152,.28),0 0 0 2px var(--brass-lo),0 0 0 3px var(--edge),0 6px 18px rgba(0,0,0,.5);
}
#hud .frame[hidden]{display:none}
#hud .self{left:var(--l);width:var(--self)}
#hud .target{left:calc(var(--l) + var(--self) + 16px);width:236px}
#hud .lvl{
  display:grid;place-items:center;width:62px;height:62px;border-radius:50%;border:5px solid transparent;font:700 24px/1 var(--serif);color:var(--brass-hi);
  background:radial-gradient(circle at 50% 30%,#5a3f28,#1a110a 72%) padding-box,var(--ring) border-box;box-shadow:0 0 0 1px var(--edge),inset 0 0 0 1px var(--edge),inset 0 2px 8px #000;
}
#hud .who{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:3px}
#hud .who b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:700 16px/1.25 var(--serif)}
#hud .gold{flex:none;font-size:13px;font-weight:700;color:var(--brass-hi);font-variant-numeric:tabular-nums}
#hud .bar{position:relative;height:20px;border-radius:4px;overflow:hidden;border:1px solid var(--edge);background:#0f0905;box-shadow:0 0 0 1px rgba(185,143,69,.5)}
#hud .bar i{display:block;height:100%;transform-origin:0 50%;transition:transform .15s linear;background:linear-gradient(180deg,#9ccb74,#4f8b36 55%,#3c6e28)}
#hud .bar span{position:absolute;inset:0;display:grid;place-items:center;font-size:12px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums;text-shadow:0 1px 2px #000,0 0 3px #000}
#hud .bar[data-low="true"]{box-shadow:0 0 0 1px #ff8a70}
#hud .bar[data-low="true"] i,#hud .target .bar i{background:linear-gradient(180deg,#e8745c,#b03022 55%,#8b2118)}
#hud .xp-bar{height:14px;margin-top:4px}
#hud .xp-bar i{background:linear-gradient(180deg,#b79be8,#7a5bc4 55%,#5f43a5)}
#hud .xp-bar span{font-size:11px}
#hud .target .note{display:block;margin-top:3px;font-size:12px;color:var(--dim)}
#hud .target .note:empty{display:none}
#hud .target[data-windup="true"]{outline:2px solid var(--warn);outline-offset:1px}
#hud .target[data-windup="true"] .note{font-size:13px;font-weight:700;color:var(--warn)}
#hud .target[data-elite="true"] .lvl{border-width:6px;color:#ffd9a0;background:radial-gradient(circle at 50% 30%,#7b2f20,#250b06 72%) padding-box,var(--ring) border-box}
#hud .target[data-elite="true"] .who b{color:var(--brass-hi)}

/* ---------------- Mini-carte, nom du lieu, boutons ---------------- */
#hud .mapbox{position:absolute;top:calc(var(--t) + 8px);right:var(--r);width:calc(var(--mm) + 40px);padding-left:40px}
#hud #btn-map{
  position:relative;display:block;width:var(--mm);height:var(--mm);padding:7px;border:0;border-radius:50%;cursor:pointer;pointer-events:auto;
  background:var(--ring);box-shadow:0 0 0 1px var(--edge),inset 0 0 0 1px rgba(0,0,0,.4),0 8px 20px rgba(0,0,0,.5);
}
#hud #btn-map canvas{display:block;width:100%;height:100%;border-radius:50%;background:#33505a;box-shadow:0 0 0 2px var(--edge)}
#hud #btn-map::after{content:"";position:absolute;inset:7px;border-radius:50%;box-shadow:inset 0 0 14px rgba(0,0,0,.55),inset 0 0 0 1px rgba(0,0,0,.6)}
#hud #btn-map::before{ /* le nord, toujours en haut */
  content:"N";position:absolute;z-index:1;left:50%;top:-6px;width:20px;height:20px;margin-left:-10px;border-radius:50%;display:grid;place-items:center;
  font:700 12px/1 var(--serif);color:var(--brass-hi);background:#2b1d12;box-shadow:0 0 0 2px var(--brass),0 0 0 3px var(--edge);
}
#hud .zone{width:fit-content;max-width:100%;margin:9px auto 0;padding:3px 9px 4px;border-radius:7px;text-align:center;line-height:1.25;background:var(--plate)}
#hud .zone:has(b:empty){display:none}
#hud .zone b{display:block;font:700 15px/1.2 var(--serif);color:var(--brass-hi);text-wrap:balance}
#hud .zone span{font-size:12px}
/* Quatre boutons sertis sur le flanc gauche de l'anneau. */
#hud .corner{position:absolute;right:calc(var(--mm)/2);top:calc(var(--mm)/2);width:0;height:0}
#hud .corner button{
  position:absolute;left:-22px;top:-22px;width:44px;height:44px;padding:0;display:grid;place-items:center;border-radius:50%;border:3px solid transparent;
  pointer-events:auto;cursor:pointer;font-size:19px;color:var(--brass-hi);
  background:radial-gradient(circle at 50% 30%,#5d4129,#23170e 75%) padding-box,var(--ring) border-box;box-shadow:0 0 0 1px var(--edge),0 3px 8px rgba(0,0,0,.5);
  transform:translate(calc(cos(var(--a))*(var(--mm)/2 + 16px)*-1),calc(sin(var(--a))*(var(--mm)/2 + 16px)));
}
#hud .corner button:hover{background:radial-gradient(circle at 50% 30%,#7d5a39,#33220f 75%) padding-box,var(--ring) border-box}
#hud .corner button:active{scale:.94}
#hud #btn-quests{--a:-49deg}#hud #btn-chat{--a:-16.5deg}#hud #btn-menu{--a:10.8deg}#hud #btn-fullscreen{--a:41.5deg}
/* Touche clavier d'un bouton, bureau seulement. */
#hud .k{position:absolute;right:-5px;bottom:-5px;min-width:17px;padding:2px 4px;border-radius:5px;font:700 11px/1.1 var(--sans);color:var(--brass-hi);background:#2a1c11;box-shadow:0 0 0 1px var(--brass-lo),0 0 0 2px var(--edge)}
#hud #btn-map .k{right:12px;bottom:8px;z-index:1}
#hud .badge{
  position:absolute;top:-6px;left:-6px;min-width:20px;height:20px;padding:0 4px;border-radius:10px;display:grid;place-items:center;
  font:700 12px/1 var(--sans);color:#fff;background:#a13623;box-shadow:0 0 0 2px var(--edge);text-shadow:none;
}
#hud .badge[data-ready="true"]{color:#23160a;background:#f3c65a}
#hud .badge:empty{display:none}

/* ---------------- Suivi de quêtes ---------------- */
#hud .tracker{position:absolute;right:var(--r);top:calc(var(--t) + var(--mm) + 70px);width:252px}
#hud .tracker[data-empty="true"]{display:none}
#hud .tq-toggle{display:none}
#hud .tq-list{display:grid;gap:5px}
#hud .tq{padding:6px 11px 7px 14px;border-right:3px solid var(--brass);background:linear-gradient(270deg,rgba(22,14,8,.9),rgba(22,14,8,.8) calc(100% - 14px),rgba(22,14,8,.45))}
#hud .tq b{display:block;font:700 14px/1.3 var(--serif);color:var(--brass-hi)}
#hud .tq > span{display:block;font-size:12.5px;line-height:1.4}
#hud .tq > span[data-done="true"]{color:#b5dc92}
#hud .tq[data-ready="true"]{border-right-color:#f7cf6d;box-shadow:inset -14px 0 18px -14px rgba(247,207,109,.8)}
#hud .tracker .goal{display:flex;align-items:center;gap:6px;color:var(--dim)}
#hud .goal > span{min-width:0}
#hud .goal .ic{font-size:13px;color:#ffd76f}
#hud .tq > span[data-done] .ic{margin-right:5px}

/* ---------------- Colonne du centre : connexion, lieu, notifications ---------------- */
#hud .top{
  position:absolute;top:calc(var(--t) + 92px);left:0;right:0;width:min(560px,calc(100vw/var(--z) - 460px));margin:0 auto;
  display:flex;flex-direction:column;align-items:center;gap:8px;
}
#hud .status{
  display:flex;align-items:center;gap:10px;max-width:100%;padding:8px 16px;border-radius:9px;border:1px solid var(--edge);font-size:14px;
  background:rgba(30,20,12,.95);box-shadow:inset 0 0 0 1px rgba(243,217,152,.35),0 6px 18px rgba(0,0,0,.5);
}
#hud .status::before{content:"";flex:none;width:9px;height:9px;border-radius:50%;background:#f0b04c}
#hud .status[data-state="connecting"]::before{animation:hudPulse 1.2s ease-in-out infinite}
#hud .status .ui-btn{pointer-events:auto;flex:none}
#hud .status [hidden]{display:none}
/* En ligne : une ligne discrète, tout en bas à gauche, sous le fil de chat. */
#hud .status[data-state="online"]{position:fixed;left:var(--l);bottom:calc(var(--b) - 4px);padding:1px 8px;gap:7px;border:0;border-radius:5px;background:var(--plate);box-shadow:none;font-size:12px;color:var(--dim)}
#hud .status[data-state="online"]::before{width:7px;height:7px;background:#8fce62}
#hud .place{--fade:60px;display:grid;justify-items:center;gap:3px;padding:5px var(--fade);text-align:center;animation:placeIn 5.2s ease both;background:linear-gradient(90deg,transparent,rgba(16,9,4,.8) var(--fade) calc(100% - var(--fade)),transparent)}
#hud .place b{font:700 clamp(21px,2.6vw,33px)/1.15 var(--serif);color:var(--brass-hi);text-wrap:balance;text-shadow:0 2px 6px #000,0 0 2px #000}
#hud .place span{font-size:15px;max-width:52ch;text-wrap:balance;text-shadow:0 1px 3px #000}
#hud .place::before,#hud .place::after{content:"";width:min(300px,100%);height:7px;background:radial-gradient(circle,var(--brass-hi) 2.5px,transparent 3px),linear-gradient(90deg,transparent,var(--brass) 47%,transparent 47% 53%,var(--brass) 53%,transparent) 50% 50%/100% 1px no-repeat}
#hud .place[data-tone="danger"] b{color:#ffb39c}
#hud .place[data-tone="danger"] span{color:#ffd3c2}
#hud .place[data-tone="level"] b{color:#ffe7a8;text-shadow:0 0 18px rgba(255,205,96,.7),0 2px 4px #000}
@keyframes placeIn{0%{opacity:0;translate:0 -8px}8%,84%{opacity:1;translate:0 0}100%{opacity:0}}
#hud .toasts{display:grid;justify-items:center;gap:5px;max-width:100%}
#hud .toast{
  display:flex;align-items:center;gap:9px;max-width:100%;padding:6px 14px 6px 10px;border-radius:7px;border:1px solid var(--edge);font-size:13.5px;line-height:1.35;
  background:rgba(28,18,11,.93);box-shadow:inset 0 0 0 1px rgba(243,217,152,.26),0 4px 12px rgba(0,0,0,.4);animation:toastIn .18s ease-out;
}
#hud .toast .ic{font-size:16px;color:var(--brass-hi)}
#hud .toast[data-kind="danger"] .ic{color:#ff9a80}
#hud .toast[data-kind="loot"] .ic{color:#b5dc92}
#hud .toast[data-kind="chat"] .ic,#hud .toast[data-kind="info"] .ic{color:#a9d3ea}
@keyframes toastIn{from{opacity:0;translate:0 -6px}}

/* Conseil des premiers pas : un billet épinglé sous le cadre du joueur, qui reste tant qu'il sert. */
#hud .advice{position:fixed;left:var(--l);top:calc(var(--t) + 100px);width:300px;display:flex;align-items:center;gap:10px;padding:9px 8px 9px 15px;font:600 14.5px/1.5 var(--serif);animation:toastIn .25s ease-out}
#hud .advice kbd{display:inline-grid;place-items:center;min-width:23px;height:23px;margin:0 1px;padding:0 6px;border-radius:5px;font:700 12.5px/1 var(--sans);color:var(--brass-hi);background:#33231a;box-shadow:0 2px 0 #160d07}
#hud .advice .ui-close{flex:none;pointer-events:auto}

/* ---------------- Prologue : première arrivée, l'île vue de haut ---------------- */
#hud:has(.prologue) > :not(.modal){visibility:hidden}
#hud .modal:has(.prologue){padding:0;background:none}
#hud .prologue{
  width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:10px;text-align:center;
  padding:max(24px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) max(28px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));
  background:linear-gradient(180deg,rgba(14,8,4,.72),transparent 30% 38%,rgba(14,8,4,.9) 72%);
}
#hud .prologue h2{margin:0 0 auto;font:700 clamp(32px,6vw,62px)/1.1 var(--serif);color:var(--brass-hi);text-shadow:0 3px 14px #000,0 0 3px #000}
#hud .prologue p{max-width:56ch;margin:0 auto 9px;font:500 clamp(16px,1.9vw,20px)/1.45 var(--serif);text-wrap:balance;text-shadow:0 1px 4px #000;animation:verse 1.2s calc(.5s + var(--i)*1.9s) ease-out both}
#hud .prologue .ui-btn{min-height:52px;margin-top:8px;padding:10px 30px;font-size:18px}
@keyframes verse{from{opacity:0;translate:0 10px}}

/* ---------------- Barre d'action ---------------- */
#hud .abilities{
  position:absolute;left:50%;bottom:calc(var(--b) + 4px);translate:-50% 0;display:flex;gap:9px;padding:9px 13px 14px;pointer-events:auto;border-radius:13px;border:1px solid var(--edge);
  background:linear-gradient(180deg,rgba(66,46,30,.96),rgba(22,14,8,.96));
  box-shadow:inset 0 0 0 1px rgba(243,217,152,.28),0 0 0 2px var(--brass-lo),0 0 0 3px var(--edge),0 8px 22px rgba(0,0,0,.5);
}
#hud .ability{
  position:relative;width:60px;height:60px;padding:0;display:grid;place-items:center;border-radius:10px;border:3px solid transparent;cursor:pointer;touch-action:none;font-size:31px;color:#f8e8c4;
  background:radial-gradient(circle at 50% 28%,var(--hue,#7a4a2c),#1a100a 82%) padding-box,var(--ring) border-box;box-shadow:0 0 0 1px var(--edge),inset 0 0 0 1px var(--edge),0 2px 6px rgba(0,0,0,.5);
}
#hud .ability[data-ability="basic"]{--hue:#94492b}
#hud .ability[data-ability="skill"]{--hue:#6a4aa0}
#hud .ability[data-ability="dodge"]{--hue:#3d7a5c}
#hud .ability[data-ability="potion"]{--hue:#a33d3d;margin-left:15px}
#hud .ability[data-ability="potion"]::after{content:"";position:absolute;left:-16px;top:2px;bottom:2px;width:2px;background:linear-gradient(180deg,transparent,var(--brass),transparent)}
#hud .ability:hover{color:#fff}
#hud .ability:active{scale:.95}
#hud .ability .ic{filter:drop-shadow(0 2px 2px rgba(0,0,0,.6))}
#hud .ability .key{
  position:absolute;left:50%;bottom:-11px;translate:-50% 0;min-width:20px;padding:2px 6px;border-radius:5px;font:700 11px/1.2 var(--sans);color:var(--brass-hi);text-align:center;white-space:nowrap;
  background:#2a1c11;box-shadow:0 0 0 1px var(--brass-lo),0 0 0 2px var(--edge);
}
#hud .ability .qty{position:absolute;right:-1px;top:-1px;min-width:19px;padding:2px 4px;border-radius:6px;font:700 12px/1.1 var(--sans);text-align:center;color:#fff;background:rgba(12,7,3,.88);font-variant-numeric:tabular-nums}
/* Recharge : le voile balaie le bouton comme une horloge, --p = part écoulée. */
#hud .ability .cd{
  position:absolute;inset:0;border-radius:7px;display:grid;place-items:center;pointer-events:none;visibility:hidden;
  font:700 19px/1 var(--sans);color:#fff;text-shadow:0 0 4px #000,0 1px 2px #000;font-variant-numeric:tabular-nums;
  background:conic-gradient(transparent calc(var(--p,1)*360deg),rgba(8,4,2,.76) 0);
}
#hud .ability .cd[data-on="true"]{visibility:visible}
#hud .ability[aria-disabled="true"]{color:#b9a98c}

/* ---------------- Bouton contextuel (parler) ---------------- */
#hud .interact{
  position:absolute;left:50%;bottom:calc(var(--b) + 112px);translate:-50% 0;display:none;align-items:center;gap:11px;min-height:48px;padding:7px 22px 7px 14px;pointer-events:auto;cursor:pointer;
  border-radius:26px;border:3px solid transparent;font:700 16px/1.2 var(--serif);color:var(--text);
  background:linear-gradient(180deg,#523921,#281a0f) padding-box,var(--ring) border-box;box-shadow:0 0 0 1px var(--edge),0 8px 20px rgba(0,0,0,.5);
}
#hud .interact[data-on="true"]{display:flex}
#hud .interact:hover{background:linear-gradient(180deg,#6b4b2c,#382514) padding-box,var(--ring) border-box}
#hud .interact kbd{display:inline-grid;place-items:center;min-width:26px;height:26px;padding:0 6px;border-radius:5px;font:700 13px/1 var(--sans);color:#23160a;background:linear-gradient(180deg,#f6e4b8,#cfae6b);box-shadow:0 2px 0 #6a4c20,0 0 0 1px var(--edge);text-shadow:none}

/* ---------------- Étiquettes de PNJ, nombres flottants, coup reçu ---------------- */
#hud .npc-labels,#hud .floats{position:absolute;inset:0;overflow:hidden}
#hud .npc-labels{z-index:-1} /* sous les cadres et les boutons */
#hud .npc-label{
  position:absolute;left:0;top:0;display:flex;align-items:baseline;gap:5px;padding:2px 9px 3px;border-radius:6px;white-space:nowrap;line-height:1.25;
  background:rgba(24,15,9,.8);box-shadow:0 0 0 1px rgba(185,143,69,.6);transition:translate .16s,opacity .16s;
}
#hud .npc-label[data-off="true"]{opacity:0}
#hud .npc-mark{display:none;font:900 19px/1 var(--serif);color:#ffd257;text-shadow:0 0 5px rgba(0,0,0,.9),0 1px 0 #6b3c00}
#hud .npc-label:is([data-marker="available"],[data-marker="turnin"]) .npc-mark{display:inline}
#hud .npc-name{font:700 calc(13.5px*var(--z))/1.25 var(--serif)}
#hud .npc-label[data-near="true"]{z-index:1;background:rgba(70,48,20,.94);box-shadow:0 0 0 2px var(--brass-hi)}
#hud .float{
  position:absolute;translate:-50% -50%;white-space:nowrap;font:900 23px/1 var(--serif);animation:floatUp .95s ease-out forwards;
  text-shadow:1.5px 1.5px 0 #1b0e05,-1.5px 1.5px 0 #1b0e05,1.5px -1.5px 0 #1b0e05,-1.5px -1.5px 0 #1b0e05,0 2px 6px rgba(0,0,0,.9);
}
#hud .float[data-kind="hit"]{color:#ffe9a6}
#hud .float[data-kind="hurt"]{color:#ff9a88;font-size:20px}
#hud .float[data-kind="crit"]{color:#ffb52e;font-size:32px}
@keyframes floatUp{0%{opacity:0;transform:scale(.6)}16%{opacity:1;transform:translateY(-10px) scale(1.18)}100%{opacity:0;transform:translateY(-52px) scale(1)}}
#hud .hurt{position:absolute;inset:0;opacity:0;box-shadow:inset 0 0 120px 30px rgba(170,30,20,.72);transition:opacity .18s ease-out}
#hud .hurt[data-on="true"]{opacity:1;transition:none}
#hud-ko{
  position:fixed;inset:0;z-index:9;display:grid;align-content:center;justify-items:center;gap:8px;pointer-events:none;text-align:center;color:#ffe9dc;font:18px/1.4 var(--sans);
  background:radial-gradient(70% 60% at 50% 50%,rgba(50,8,4,.7),rgba(20,3,2,.86));text-shadow:0 2px 6px #000;
}
#hud-ko b{font:700 clamp(38px,8vw,72px)/1.1 var(--serif);color:#ff9a80}

#hud-boss{position:fixed;top:56px;left:50%;translate:-50% 0;z-index:20;width:min(340px,92vw);padding:8px 14px;text-align:center;border-radius:9px;border:1px solid var(--edge);color:var(--text);font:14px/1.4 var(--sans);background:rgba(30,12,8,.95);box-shadow:inset 0 0 0 1px #c4553f}
#hud-boss b{font:700 16px/1.3 var(--serif)}
#hud-boss .bar{position:relative;height:18px;margin:5px 0;overflow:hidden;border-radius:4px;background:#0f0905}
#hud-boss .bar i{display:block;height:100%;transform-origin:0 50%;background:#b03022}
#hud-boss .bar span{position:absolute;inset:0;font-size:12px;font-weight:700}
#hud-boss p{margin:4px 0 0;font-weight:700;color:var(--warn)}

/* ---------------- Journal de combat, chat, FPS ---------------- */
#hud .log{position:absolute;right:var(--r);bottom:var(--b);width:min(330px,calc(50vw/var(--z) - 190px));display:flex;flex-direction:column;align-items:flex-end;gap:2px;font-size:12.5px;text-align:right}
#hud .log .line{max-width:100%;padding:1px 9px 1px 26px;background:linear-gradient(270deg,var(--plate) calc(100% - 26px),transparent);overflow-wrap:anywhere}
#hud .log .line[data-kind="in"]{color:#ffc2b3}
#hud .log .line[data-kind="crit"]{color:#ffd27a;font-weight:700}
@media (pointer:coarse),(max-width:899px){#hud .log{display:none}} /* l'historique complet reste dans le menu */
#hud .chat{position:absolute;left:var(--l);bottom:calc(var(--b) + 24px);width:min(340px,calc(50vw/var(--z) - 190px));display:flex;flex-direction:column;gap:6px}
#hud .chat-feed{max-height:104px;overflow:hidden;font-size:13px}
#hud .chat-line{
  padding:0 26px 0 9px;line-height:20px;background:linear-gradient(90deg,var(--plate) calc(100% - 26px),transparent);overflow-wrap:anywhere;
  overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2; /* fermé : deux lignes par message au plus */
}
#hud .chat-line b{color:var(--brass-hi)}
#hud .chat-line[data-self="true"] b{color:#a9d3ea}
#hud .chat-form{display:none;gap:6px}
#hud .chat-form input{flex:1;min-width:0;pointer-events:auto}
#hud .chat-close{pointer-events:auto}
#hud .chat[data-open="true"] .chat-form{display:flex}
#hud .chat[data-open="true"] .chat-feed{max-height:220px;overflow:auto;overscroll-behavior:contain;pointer-events:auto;user-select:text}
#hud .chat[data-open="true"] .chat-line{display:block;background:rgba(18,11,6,.86)}
#hud .fps{position:absolute;top:50%;left:var(--l);translate:0 -50%;padding:3px 9px;border-radius:5px;background:var(--plate);font-size:12px;font-variant-numeric:tabular-nums}
#hud .fps[hidden]{display:none}

/* ---------------- Joystick ---------------- */
#hud .touch{position:absolute;inset:0;display:none}
#hud .joystick{
  position:absolute;left:max(14px,env(safe-area-inset-left));bottom:max(14px,env(safe-area-inset-bottom));width:148px;height:148px;border-radius:50%;border:4px solid transparent;touch-action:none;pointer-events:auto;opacity:.9;
  background:radial-gradient(circle,rgba(60,42,26,.5),rgba(20,12,7,.62) 72%) padding-box,var(--ring) border-box;
}
#hud .stick{
  position:absolute;left:50%;top:50%;width:62px;height:62px;margin:-31px 0 0 -31px;border-radius:50%;border:3px solid transparent;
  background:radial-gradient(circle at 40% 28%,#8a6540,#3a2716 78%) padding-box,var(--ring) border-box;box-shadow:0 0 0 1px var(--edge),0 5px 12px rgba(0,0,0,.55);
}

/* =====================================================================
   Feuilles : journal, sac, collection, dialogue, boutique, forge, carte
   ===================================================================== */
#hud .modal{
  position:fixed;inset:0;z-index:30;display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;pointer-events:auto;padding:max(10px,env(safe-area-inset-top)) max(10px,env(safe-area-inset-right)) max(10px,env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));
  background:radial-gradient(90% 90% at 50% 45%,rgba(14,8,4,.62),rgba(6,3,1,.88));
}
#hud .modal[hidden]{display:none}
#hud .sheet{width:min(880px,100%);max-height:min(calc(92vh/var(--z)),860px);min-height:0;display:flex;flex-direction:column;font-size:14px}
#hud .sheet.tall{height:min(100%,660px)} /* même taille d'un onglet à l'autre */
#hud .sheet header{flex:none;display:flex;align-items:center;gap:12px;padding:2px 4px 10px;border-bottom:1px solid rgba(185,143,69,.5);box-shadow:0 1px 0 rgba(0,0,0,.6)}
#hud .sheet h2{margin:0;font:700 22px/1.2 var(--serif);color:var(--brass-hi)}
#hud .sheet header .sub{display:block;font-size:13px;color:var(--dim)}
#hud .sheet header .head{flex:1;min-width:0}
#hud .purse{flex:none;font:700 15px/1 var(--sans);color:var(--brass-hi);font-variant-numeric:tabular-nums}
#hud .sheet .ui-tabs{flex:none;padding:10px 4px 0}
#hud .sheet .body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px 6px 8px 4px;display:grid;align-content:start;gap:12px;scrollbar-color:var(--brass-lo) transparent;scrollbar-width:thin}
#hud .section-title{margin:6px 0 -4px;font:700 17px/1.25 var(--serif);color:var(--brass-hi)}
#hud .section-title:first-child{margin-top:0}
#hud .section-note{margin:0;font-size:13px;color:var(--dim)}
#hud .empty{margin:0;padding:18px 12px;text-align:center;color:var(--dim)}
#hud .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(330px,100%),1fr));gap:12px;margin:0;padding:0;list-style:none}
#hud .grid > :only-child{grid-column:1/-1}
#hud .chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:5px;font-size:13px;font-weight:700;background:rgba(92,58,20,.14);box-shadow:inset 0 0 0 1px rgba(92,58,20,.35)}

/* Quête : une page de parchemin. */
#hud .qcard{display:flex;flex-direction:column;gap:8px;padding:13px 16px 14px}
#hud .qcard h3{margin:0;font:700 18px/1.25 var(--serif)}
#hud .qcard p{margin:0;font:15px/1.45 var(--serif)}
#hud .qcard .hint{font:600 13px/1.4 var(--sans);color:var(--ink-dim)}
#hud .objs{display:grid;gap:4px;margin:0;padding:0;list-style:none}
#hud .objs li{display:grid;grid-template-columns:18px minmax(0,1fr) auto;gap:6px;align-items:center;font-size:14px}
#hud .objs .ic{font-size:14px;color:#8a6a3a}
#hud .objs li[data-done="true"] .ic{color:#3e6b1e}
#hud .objs b{font-variant-numeric:tabular-nums}
#hud .reward{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:13px;font-weight:600}
#hud .qcard .actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:auto;padding-top:4px}
#hud .qcard .actions .hint{flex:1;min-width:140px}
#hud .qcard .ui-btn:not(.primary){color:var(--ink-dim);background:none;border-color:rgba(92,58,20,.6);box-shadow:none;text-shadow:none}
#hud .qcard .ui-btn:not(.primary):hover,#hud .qcard .ui-btn[data-armed="true"]{color:#7a1f0c;border-color:#7a1f0c;background:rgba(122,31,12,.1)}
#hud .qcard[data-ready="true"]{box-shadow:inset 0 0 22px rgba(96,60,20,.28),0 0 0 3px #e2b659,0 2px 6px rgba(0,0,0,.45)}
#hud .done{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(240px,100%),1fr));gap:4px 14px;color:var(--dim)}
#hud .done .ic{color:#9cc873;margin-right:6px}
#hud .why{font-size:13px;color:var(--warn)}
#hud .ui-parch .why{color:#8a2b12;font-weight:600}
#hud .why:empty{display:none}

/* Objets : une case de laiton, le compte dans le coin. */
#hud .cell{
  position:relative;flex:none;width:58px;height:58px;padding:0;display:grid;place-items:center;border-radius:8px;border:2px solid transparent;font-size:28px;line-height:1;color:var(--brass-hi);
  background:radial-gradient(circle at 50% 30%,#4a3421,#170e08 85%) padding-box,linear-gradient(180deg,#8f6d35,#4c3516) border-box;box-shadow:0 0 0 1px var(--edge),inset 0 2px 6px #000;
}
#hud button.cell{cursor:pointer}
#hud button.cell:hover,#hud .cell[aria-pressed="true"]{background:radial-gradient(circle at 50% 30%,#6b4d30,#22150b 85%) padding-box,var(--ring) border-box}
#hud .cell[aria-pressed="true"]{box-shadow:0 0 0 2px var(--brass-hi),inset 0 2px 6px #000}
#hud .cell .n{position:absolute;right:2px;bottom:2px;min-width:18px;padding:2px 4px;border-radius:4px;font:700 12px/1 var(--sans);color:#fff;text-align:right;background:rgba(10,6,3,.85)}
#hud .cell[data-empty="true"]{opacity:.42}
#hud .bag{display:grid;grid-template-columns:minmax(0,1fr) 270px;gap:16px;align-items:start}
#hud .cells{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:8px}
#hud .cells .cell{width:auto;height:auto;aspect-ratio:1}
#hud .detail{padding:14px 16px;display:grid;gap:8px;position:sticky;top:0}
#hud .detail h3{margin:0;font:700 18px/1.25 var(--serif)}
#hud .detail p{margin:0;font:15px/1.45 var(--serif)}
#hud .tip{position:fixed;z-index:2;left:0;top:0;max-width:250px;padding:9px 12px;pointer-events:none;font-size:13px;line-height:1.4;border-radius:6px;border:1px solid var(--edge);background:#1b120b;box-shadow:inset 0 0 0 1px var(--brass),0 8px 20px rgba(0,0,0,.6)}
#hud .tip b{display:block;font:700 15px/1.3 var(--serif);color:var(--brass-hi)}
#hud .tip[hidden]{display:none}
#hud .ware{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:center;padding:9px 12px 9px 9px;border-radius:8px;background:rgba(0,0,0,.26);box-shadow:inset 0 0 0 1px rgba(185,143,69,.3)}
#hud .ware .txt b{display:block;font:700 15px/1.3 var(--serif)}
#hud .ware .txt small{display:block;font-size:13px;line-height:1.4;color:var(--dim)}
#hud .ware .act{display:grid;gap:5px;justify-items:end}

/* Dialogue : l'initiale enluminée de l'habitant, puis sa réplique. */
#hud .seal{flex:none;display:grid;place-items:center;width:60px;height:60px;border-radius:50%;border:4px solid transparent;font:700 32px/1 var(--serif);color:var(--brass-hi);background:radial-gradient(circle at 50% 30%,#7d3423,#2d0f08 78%) padding-box,var(--ring) border-box;box-shadow:0 0 0 1px var(--edge),inset 0 2px 8px #000}
#hud .speech{margin:0;padding:16px 20px;font:17px/1.55 var(--serif)}
#hud .tier{display:flex;gap:5px}
#hud .tier i{width:15px;height:15px;rotate:45deg;scale:.75;background:rgba(92,58,20,.2);box-shadow:inset 0 0 0 2px rgba(92,58,20,.6)}
#hud .tier i[data-on="true"]{background:linear-gradient(135deg,#f0cf85,#a87a2c)}
#hud .step{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:8px;align-items:center;font-size:14px}
#hud .step b{display:block;font:700 15px/1.3 var(--serif)}
#hud .step > .ic{rotate:90deg;color:#8a6a3a}

/* Collection */
#hud .pager{display:flex;align-items:center;gap:12px}
#hud .pager h3{flex:1;margin:0;text-align:center;font:700 18px/1.25 var(--serif);color:var(--brass-hi)}
#hud .pager h3 small{display:block;font:13px/1.4 var(--sans);color:var(--dim)}
#hud .tiers{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin:0;font-size:13px}
#hud .tiers span{padding:3px 10px;border-radius:5px;box-shadow:inset 0 0 0 1px rgba(185,143,69,.5)}
#hud .tiers span[data-done="true"]{color:#23160a;font-weight:700;text-shadow:none;background:linear-gradient(180deg,#f0cf85,#b98a36)}

/* ---------------- Carte du monde ---------------- */
#hud .map-sheet{width:100%;height:100%;max-height:none}
#hud .map-main{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 350px}
#hud .map-view{position:relative;overflow:hidden;min-height:0;cursor:grab;touch-action:none;background:#2f4c57;box-shadow:inset 0 0 0 1px var(--edge)}
#hud .map-view:active{cursor:grabbing}
#hud .map-view:focus-visible{outline-offset:-4px}
#hud .map-view > canvas{position:absolute;inset:0;width:100%;height:100%}
#hud .map-zone{
  position:absolute;left:0;top:0;min-width:64px;min-height:44px;max-width:132px;padding:3px 6px;border:0;border-radius:6px;background:none;cursor:pointer;
  font:700 15px/1.15 var(--serif);color:var(--ink);text-align:center;text-wrap:balance;text-shadow:0 0 3px #f7eac8,0 0 3px #f7eac8,0 0 6px #f7eac8,0 0 8px #f7eac8;
}
#hud .map-zone small{display:block;font:600 12px/1.3 var(--sans);white-space:nowrap}
#hud .map-view[data-far="true"] .lv{display:none}
#hud .map-zone:hover,#hud .map-zone[aria-pressed="true"]{background:rgba(247,234,200,.82);box-shadow:0 0 0 2px var(--brass-lo)}
#hud .map-tools{position:absolute;right:10px;top:10px;display:grid;gap:7px}
#hud .map-tools .ui-btn{width:46px;height:46px;padding:0;font:700 22px/1 var(--sans);color:var(--brass-hi)}
#hud .map-tip{position:absolute;z-index:3;left:0;top:0;max-width:260px;padding:8px 12px;pointer-events:none;font-size:13px;line-height:1.4;border-radius:6px;border:1px solid var(--edge);background:#1b120b;box-shadow:inset 0 0 0 1px var(--brass),0 8px 20px rgba(0,0,0,.6)}
#hud .map-tip b{display:block;font:700 15px/1.3 var(--serif);color:var(--brass-hi)}
#hud .map-tip[hidden]{display:none}
#hud .map-side{min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 8px 10px 14px;display:grid;align-content:start;gap:8px;scrollbar-color:var(--brass-lo) transparent;scrollbar-width:thin}
#hud .map-side h3{margin:8px 0 0;font:700 17px/1.25 var(--serif);color:var(--brass-hi)}
#hud details.zcard{border-radius:7px;background:rgba(0,0,0,.26);box-shadow:inset 0 0 0 1px rgba(185,143,69,.32)}
#hud .zcard summary{display:grid;grid-template-columns:20px minmax(0,1fr) auto;align-items:center;gap:8px;min-height:46px;padding:6px 12px 6px 10px;cursor:pointer;list-style:none;font:700 15px/1.25 var(--serif)}
#hud .zcard summary::-webkit-details-marker{display:none}
#hud .zcard summary small{font:600 12px/1.2 var(--sans);color:var(--dim);white-space:nowrap}
#hud .zcard summary .ic{color:var(--brass)}
#hud .zcard[data-current="true"]{box-shadow:inset 0 0 0 2px var(--brass-hi)}
#hud .zcard[open] summary{color:var(--brass-hi)}
#hud .zcard .in{display:grid;gap:8px;margin:0 8px 8px;padding:12px 14px}
#hud .zcard .in p{margin:0;font-size:14px;line-height:1.45}
#hud .zcard .in .tale{font-family:var(--serif);font-size:15px}
#hud .gauge{position:relative;height:18px;border-radius:4px;overflow:hidden;background:rgba(70,42,14,.35);box-shadow:inset 0 0 0 1px rgba(70,42,14,.6)}
#hud .gauge i{display:block;height:100%;background:linear-gradient(180deg,#e2b659,#b3822f)}
#hud .gauge::after{content:"";position:absolute;left:50%;top:0;bottom:0;width:2px;background:linear-gradient(#2a1b0f 4px,transparent 4px calc(100% - 4px),#2a1b0f calc(100% - 4px))} /* 50 % : la zone suivante et le téléport s'ouvrent */
#hud .gauge span{position:absolute;inset:0;display:grid;place-items:center;font-size:12px;font-weight:700}
#hud .places{display:grid;gap:4px;margin:0;padding:0;list-style:none}
#hud .places button{display:grid;grid-template-columns:20px minmax(0,1fr);gap:8px;align-items:center;width:100%;min-height:44px;padding:5px 10px;border:0;border-radius:6px;cursor:pointer;text-align:left;font-size:14px;background:rgba(0,0,0,.2)}
#hud .places button:hover{background:rgba(255,226,170,.1)}
#hud .places .ic{color:var(--brass)}
#hud .places small{display:block;font-size:12.5px;color:var(--dim)}
#hud .legend{position:absolute;left:10px;bottom:10px;max-width:calc(100% - 20px);border-radius:7px;font-size:13px;background:rgba(27,18,11,.94);box-shadow:inset 0 0 0 1px rgba(185,143,69,.5),0 4px 12px rgba(0,0,0,.4)}
#hud .legend summary{min-height:44px;display:flex;align-items:center;gap:8px;padding:0 14px;cursor:pointer;list-style:none;font:700 14px/1 var(--serif);color:var(--brass-hi)}
#hud .legend summary::-webkit-details-marker{display:none}
#hud .legend ul{display:grid;grid-template-columns:repeat(2,auto);gap:5px 18px;margin:0;padding:2px 14px 12px;list-style:none}
#hud .legend li{display:flex;align-items:center;gap:8px}
#hud .legend .ic{font-size:16px;color:var(--brass-hi)}
#hud .legend li b{width:16px;text-align:center;font:700 19px/1 var(--serif);color:#ffd257}
#hud .legend li b.unknown{font-size:15px;color:var(--text)}

/* =====================================================================
   Trois axes indépendants (une règle ne dépend que de ce qu'elle mesure) :
     tactile (pointer:coarse)   : joystick, boutons d'action en éventail sous le pouce droit ;
     étroit  (max-width:599px)  : feuilles pleine largeur, suivi d'une ligne, chat en panneau, petite mini-carte ;
     bas     (max-height:500px) : idem en paysage, la cible à côté du joueur.
   ===================================================================== */
@media (max-width:759px){
  #hud .target{left:var(--l);top:calc(var(--t) + 88px);width:min(236px,var(--self))}
  #hud .bag{grid-template-columns:minmax(0,1fr)}
  #hud .cells{grid-template-columns:repeat(6,minmax(0,1fr))}
  #hud .detail{position:static}
}
@media (pointer:coarse){
  #hud .touch{display:block}
  #hud #btn-fullscreen{display:none} /* PWA plein écran : inutile sur mobile */
  #hud .key,#hud .k,#hud .interact kbd{display:none}
  #hud .chat{bottom:calc(var(--b) + 176px)}
  #hud .status[data-state="online"]{display:none}
  /* Éventail : l'attaque dans le coin, les autres à portée du même pouce (boîtes disjointes). */
  #hud .abilities{left:auto;right:0;bottom:0;translate:none;width:0;height:0;padding:0;border:0;background:none;box-shadow:none}
  #hud .ability{position:absolute;width:62px;height:62px;border-radius:50%;margin:0!important}
  #hud .ability .cd{border-radius:50%}
  #hud .ability[data-ability="potion"]::after{display:none}
  #hud .ability[data-ability="basic"]{width:90px;height:90px;font-size:44px;right:calc(var(--r) + 2px);bottom:calc(var(--b) + 2px)}
  #hud .ability[data-ability="skill"]{right:calc(var(--r) + 14px);bottom:calc(var(--b) + 102px)}
  #hud .ability[data-ability="dodge"]{right:calc(var(--r) + 94px);bottom:calc(var(--b) + 94px)}
  #hud .ability[data-ability="potion"]{right:calc(var(--r) + 102px);bottom:calc(var(--b) + 14px)}
  #hud .interact{left:auto;right:var(--r);translate:none;bottom:calc(var(--b) + 178px);max-width:min(66vw,280px);font-size:15px}
}
@media (max-width:599px),(max-height:500px){
  #hud{--mm:98px;--t:max(8px,env(safe-area-inset-top));--l:max(8px,env(safe-area-inset-left));--r:max(8px,env(safe-area-inset-right));--self:min(216px,calc(100vw - 138px))}
  #hud .frame{gap:0 7px;padding:4px 9px 5px 4px}
  #hud .lvl{width:50px;height:50px;border-width:4px;font-size:19px}
  #hud .who{margin-bottom:2px}
  #hud .who b{font-size:14px}
  #hud .self > div:last-child{display:grid;grid-template:"name name" "hp hp" "xp gold"/minmax(0,1fr) auto;gap:3px 7px;align-items:center}
  #hud .self .who{display:contents}
  #hud .self b{grid-area:name;line-height:1.1}
  #hud .gold{grid-area:gold;font-size:12px;line-height:1}
  #hud #hud-hpbar{grid-area:hp}
  #hud #hud-xpbar{grid-area:xp;margin:0}
  #hud .bar{height:17px}
  #hud .bar span{font-size:11.5px}
  #hud .xp-bar{height:13px;margin-top:3px}
  #hud .target .note{font-size:11px;margin-top:1px}
  #hud .mapbox{top:calc(var(--t) + 3px);width:auto;padding:0;display:grid;justify-items:end}
  #hud #btn-map{padding:5px}
  #hud #btn-map::after{inset:5px}
  #hud .zone{max-width:calc(var(--mm) + 8px);margin-top:4px;padding:2px 4px 3px}
  #hud .zone b{font-size:13px}
  #hud .zone span{font-size:11px;white-space:nowrap}
  #hud .corner{position:static;width:auto;height:auto;display:flex;flex-direction:column;gap:6px;margin-top:7px}
  #hud .corner button{position:relative;left:auto;top:auto;transform:none;width:46px;height:46px}
  /* Le suivi tient en un bouton : premier objectif et sa direction ; un appui déplie la liste. */
  #hud .tracker{left:var(--l);right:auto;top:calc(var(--t) + 68px);width:calc(100vw - var(--mm) - 32px);max-width:330px}
  #hud .tq-toggle{
    display:flex;align-items:center;gap:7px;width:100%;min-height:44px;padding:5px 11px;pointer-events:auto;cursor:pointer;text-align:left;border:0;border-left:3px solid var(--brass);border-radius:0 7px 7px 0;font-size:12.5px;line-height:1.3;
    background:rgba(22,14,8,.84);color:var(--text);
  }
  #hud .tq-toggle > span{flex:1;min-width:0}
  #hud .tq-toggle b{font:700 14px/1.3 var(--serif);color:var(--brass-hi)}
  #hud .tq-toggle::after{content:"";flex:none;width:7px;height:7px;margin:-4px 2px 0 0;border:solid var(--brass-hi);border-width:0 2px 2px 0;rotate:45deg}
  #hud .tracker[data-open="true"] .tq-toggle::after{rotate:225deg;margin-top:4px}
  #hud .tq-list{display:none;margin-top:4px}
  #hud .tracker[data-open="true"] .tq-list{display:grid}
  #hud .tq{border-right:0;border-left:3px solid var(--brass);background:rgba(22,14,8,.9)}
  #hud .target{top:calc(var(--t) + 68px)}
  /* Une cible prend la place du suivi : en combat, c'est elle qu'on lit. */
  #hud .target:not([hidden]) ~ .tracker{display:none}
  #hud .top{top:calc(var(--t) + 162px);left:var(--l);right:62px;width:auto;margin:0}
  #hud .advice{left:auto;right:var(--r);top:calc(var(--t) + 150px);width:240px;font-size:13.5px;line-height:1.4} /* jamais au milieu en haut : il y cachait le point d'exclamation dont il parle */
  #hud .place{--fade:18px;padding-block:4px}
  #hud .place b{font-size:21px}
  #hud .place span{font-size:13px}
  #hud .toast{font-size:12.5px;padding:5px 11px 5px 9px}

  /* Chat : fermé, rien à l'écran (les non-lus sont comptés sur le bouton) ; ouvert, un panneau en bas. */
  #hud .chat{display:none;left:var(--l);right:var(--r);bottom:var(--b);width:auto;padding:10px;border-radius:9px;background:rgba(27,18,11,.97);box-shadow:inset 0 0 0 1px var(--brass),0 12px 30px rgba(0,0,0,.6)}
  #hud .chat[data-open="true"]{display:flex;pointer-events:auto}
  #hud .chat[data-open="true"] .chat-feed{max-height:120px}
  #hud:has(.chat[data-open="true"]) :is(.touch,.abilities,.interact,.advice){display:none}
  #hud .status[data-state="online"]{display:none}

  /* Feuilles : tout l'écran, cadre affiné ; un dialogue ne prend que sa place, en bas, sous le pouce. */
  #hud .modal{padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
  #hud .sheet{width:100%;max-height:100%;border-width:12px;align-self:end}
  #hud .sheet:is(.tall,.map-sheet){height:100%}
  #hud .sheet header{gap:9px;padding:0 2px 7px}
  #hud .sheet h2{font-size:19px}
  #hud .sheet .ui-tabs{padding:7px 2px 0}
  #hud .sheet .ui-tabs button{padding:0 11px}
  #hud .sheet .ui-tabs .ic{display:none}
  #hud .sheet .body{padding:10px 3px 6px 2px}
  #hud .seal{width:48px;height:48px;font-size:25px}
  #hud .speech{padding:12px 15px;font-size:16px}
  #hud .ware{gap:8px 10px}
  #hud .ware:has(.act){grid-template-columns:auto minmax(0,1fr)}
  #hud .ware .act{grid-column:1/-1;justify-items:stretch}
  #hud .map-main{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,56fr) minmax(0,44fr)}
  #hud .map-side{padding:0 4px 8px 4px}
  #hud .map-zone{font-size:13px;max-width:96px}
  #hud .map-tools{top:auto;bottom:10px;grid-auto-flow:column}
  #hud .map-zone small{font-size:11px}
}
/* Paysage bas : la mini-carte et ses boutons sur une ligne, la cible près du joueur, « Parler » au centre bas. */
@media (max-height:500px){
  #hud .target{left:calc(var(--l) + var(--self) + 12px);top:var(--t);width:200px}
  #hud .target:not([hidden]) ~ .tracker{display:block}
  #hud .corner{position:absolute;right:calc(100% + 8px);top:0;flex-direction:row;margin:0}
  #hud .top{top:calc(var(--t) + 66px);left:258px;right:116px}
  #hud .tracker{max-width:240px}
  #hud .joystick{width:124px;height:124px}
  #hud .stick{width:54px;height:54px;margin:-27px 0 0 -27px}
  #hud .interact{left:50%;right:auto;translate:-50% 0;bottom:calc(var(--b) + 104px)}
  #hud .map-main{grid-template-columns:minmax(0,1fr) min(320px,42vw);grid-template-rows:minmax(0,1fr)}
  #hud .map-side{padding-left:10px}
  #hud .map-tools{top:10px;bottom:auto;grid-auto-flow:row}
}
@media (max-height:500px) and (pointer:coarse){
  #hud .interact{bottom:calc(var(--b) + 6px)}
  #hud .advice{left:calc(var(--l) + 132px);right:calc(var(--r) + 168px);top:auto;bottom:calc(var(--b) + 60px);width:auto} /* entre le joystick et les boutons */
}
/* Écran étroit et haut, comme un téléphone debout : le conseil passe sous le joueur. */
@media (max-width:599px) and (min-height:501px){
  #hud .advice{left:var(--l);top:auto;bottom:calc(var(--b) + 178px);width:auto}
  #hud:has(.interact[data-on="true"]) .advice{bottom:calc(var(--b) + 234px)} /* au-dessus de « Parler » */
}
@media (max-width:359px){
  #hud #hud-xp-num{display:none}
  #hud .cells{gap:4px}
  #hud .joystick{width:118px;height:118px}
  #hud .stick{width:52px;height:52px;margin:-26px 0 0 -26px}
}

@keyframes hudPulse{0%,100%{opacity:.35}50%{opacity:1}}
@media (prefers-reduced-motion:reduce){${reduced('#hud')}}
${reduced('#hud[data-reduced-motion="true"]')}`;
