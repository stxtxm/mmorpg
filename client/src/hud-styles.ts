// Feuille de style du HUD (injectée par hud.ts).
// Un seul jeu de tokens (couleurs, rayons, ombres) ; la base décrit le bureau (vitaux bas-gauche,
// compétences bas-droite, fil de chat, suivi), puis trois axes indépendants l'adaptent :
// tactile (joystick, actions au pouce), étroit (feuilles basses, chat en panneau), bas (paysage).
// Aucune information portée uniquement par la couleur.
// Cibles >= 44 px, texte >= 11 px. scripts/smoke-browser.mjs échoue si deux blocs se recouvrent,
// si une cible fait moins de 44 px ou si un texte de bouton est coupé.

/** Mouvement réduit : mêmes règles pour la préférence du système et pour le réglage du menu. */
const reduced = (hud: string): string => `
  ${hud} .ability:active,${hud} .corner button:active,${hud} .interact:active{transform:none}
  ${hud} .float{animation-duration:.5s}
  ${hud} .toast{animation:none}
  ${hud} .status::before,${hud} .hp-fill{animation:none}
  ${hud} .hurt{display:none} /* pas de flash rouge plein écran : barre de vie, nombre et journal le disent */
`;

export const HUD_CSS = `
#hud{
  --bg:rgba(10,15,28,.76);
  --bg-strong:rgba(9,14,26,.94);
  --line:rgba(150,180,255,.22);
  --line-strong:rgba(150,180,255,.5);
  --text:#eef3ff;
  --dim:rgba(238,243,255,.68);
  --gold:#f7c85a;
  --blue:#6ea8ff;
  --green:#56d98c;
  --red:#ff6f61;
  position:fixed;inset:0;pointer-events:none;z-index:10;color:var(--text);
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:14px;line-height:1.35;
  -webkit-tap-highlight-color:transparent;text-shadow:0 1px 2px rgba(0,0,0,.5);
  user-select:none;-webkit-user-select:none;
}
#hud *,#hud *::before,#hud *::after{box-sizing:border-box}
#hud button{font:inherit;color:inherit;-webkit-tap-highlight-color:transparent}
#hud button:focus-visible,#hud input:focus-visible{outline:3px solid var(--gold);outline-offset:2px}

/* ---------------- Barre de statut / connexion ---------------- */
/* État de connexion seulement, à gauche, deux lignes au plus : les boutons de coin
   occupent 309 px à droite (6 boutons, Foyer compris), d'où la réserve de 327 px. */
#hud .status{
  position:absolute;top:max(10px,env(safe-area-inset-top));left:max(10px,env(safe-area-inset-left));
  display:flex;align-items:center;gap:9px;
  max-width:calc(100vw - 327px);
  padding:7px 14px;border-radius:13px;
  background:var(--bg);border:1px solid var(--line);
  box-shadow:0 8px 26px rgba(0,0,0,.4);backdrop-filter:blur(10px);
  font-size:13px;
}
#hud .status::before{
  content:"";flex:none;width:8px;height:8px;border-radius:50%;
  background:#8b9cc0;box-shadow:0 0 9px currentColor;color:#8b9cc0;
}
#hud .status[data-state="online"]{border-color:rgba(86,217,140,.42)}
#hud .status[data-state="online"]::before{background:var(--green);color:var(--green)}
#hud .status[data-state="offline"]{border-color:rgba(240,163,60,.5)}
#hud .status[data-state="offline"]::before{background:#f0a33c;color:#f0a33c}
#hud .status[data-state="connecting"]::before{background:var(--blue);color:var(--blue);animation:hudPulse 1.2s ease-in-out infinite}
#hud #hud-status-text{min-width:0;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
#hud .status button{
  pointer-events:auto;flex:none;min-height:36px;padding:5px 12px;border-radius:999px;
  border:1px solid rgba(240,163,60,.7);background:rgba(120,80,12,.5);color:#ffe6b8;
  font-size:12px;font-weight:800;cursor:pointer;
}
#hud .status button[hidden]{display:none}

/* ---------------- FPS (optionnel) ---------------- */
/* Bord gauche à mi-hauteur : libre sur tous les gabarits (statut, chat et vitaux tiennent le haut et le bas). */
#hud .fps{
  position:absolute;top:50%;left:max(12px,env(safe-area-inset-left));transform:translateY(-50%);
  padding:4px 9px;border-radius:10px;background:var(--bg);border:1px solid var(--line);
  font-size:12px;font-variant-numeric:tabular-nums;color:var(--dim);
}
#hud .fps[hidden]{display:none}
/* Bureau large : pastille centrée sur une ligne (2 × 317 px réservés aux boutons de coin), FPS en haut à gauche. */
@media (pointer:fine) and (min-width:1080px){
  #hud .status{left:50%;transform:translateX(-50%);max-width:min(560px,calc(100vw - 634px));border-radius:999px;text-align:center}
  #hud .fps{top:max(12px,calc(env(safe-area-inset-top) + 2px));transform:none}
}

/* ---------------- Boutons de coin (journal / chat / menu) ---------------- */
#hud .corner{
  pointer-events:auto;position:absolute;top:max(10px,env(safe-area-inset-top));
  right:max(10px,env(safe-area-inset-right));display:flex;gap:5px;padding:4px;
  border-radius:17px;background:var(--bg);border:1px solid var(--line);
  box-shadow:0 8px 26px rgba(0,0,0,.4);backdrop-filter:blur(10px);
}
#hud .corner button{
  position:relative;width:44px;height:44px;border-radius:13px;border:1px solid transparent;
  background:rgba(255,255,255,.055);color:#fff;font-size:17px;line-height:1;cursor:pointer;
  display:flex;align-items:center;justify-content:center;
  transition:background .15s,border-color .15s,transform .1s;
}
#hud .corner button[hidden]{display:none}
#hud .corner button:hover{background:rgba(255,255,255,.13);border-color:rgba(255,255,255,.14)}
#hud .corner button:active{transform:scale(.94)}
#hud #hud-quest-badge,#hud #hud-chat-badge{
  position:absolute;top:-2px;right:-2px;min-width:18px;height:18px;padding:0 4px;border-radius:9px;
  background:#e8590c;border:2px solid #0a0f1c;color:#fff;font-size:11px;font-weight:800;
  display:flex;align-items:center;justify-content:center;
}
#hud #hud-quest-badge:empty,#hud #hud-chat-badge:empty{display:none}

/* ---------------- Vitaux (PV / XP / or) ---------------- */
#hud .vitals{
  position:absolute;left:max(14px,env(safe-area-inset-left));bottom:max(14px,env(safe-area-inset-bottom));
  width:min(268px,42vw);padding:9px 12px 10px;border-radius:16px;
  background:linear-gradient(180deg,rgba(20,28,52,.86),rgba(8,12,24,.9));
  border:1px solid var(--line);box-shadow:0 12px 30px rgba(0,0,0,.42);backdrop-filter:blur(10px);
}
#hud .vitals .who{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
#hud #hud-level{
  font-size:12px;font-weight:800;letter-spacing:.02em;padding:2px 9px;border-radius:999px;
  background:rgba(110,168,255,.18);border:1px solid rgba(110,168,255,.42);color:#cfe1ff;
}
#hud #hud-hp-num{font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--dim)}
#hud .hp-bar{
  position:relative;height:16px;border-radius:999px;overflow:hidden;
  background:rgba(3,6,14,.88);border:1px solid rgba(255,255,255,.14);
  box-shadow:inset 0 1px 3px rgba(0,0,0,.6);
}
#hud .hp-fill{
  height:100%;width:100%;border-radius:999px;
  background:linear-gradient(90deg,#2f9e5a,#66e39a);
  box-shadow:0 0 12px rgba(86,217,140,.5) inset;transition:width .14s linear;
}
#hud .hp-fill[data-low="true"]{
  background:linear-gradient(90deg,#c0392b,#ff7b6b);
  box-shadow:0 0 12px rgba(255,111,97,.55) inset;animation:hudLowAlert 1.1s ease-in-out infinite;
}
#hud .xp-bar{
  height:6px;margin-top:7px;border-radius:999px;overflow:hidden;
  background:rgba(3,6,14,.88);border:1px solid rgba(255,255,255,.1);
}
#hud .xp-bar[hidden]{display:none}
#hud .xp-fill{height:100%;width:0%;background:linear-gradient(90deg,#6d4bd8,#a78bfa);transition:width .25s ease-out}
#hud .vitals .foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px}
#hud .gold{font-size:12px;font-weight:800;letter-spacing:.02em;color:var(--gold)}
#hud .xp-num{font-size:11px;color:var(--dim);font-variant-numeric:tabular-nums}

/* ---------------- Compétences ---------------- */
#hud .abilities{
  position:absolute;right:max(14px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));
  display:flex;gap:10px;align-items:flex-end;pointer-events:auto;
}
#hud .ability{
  position:relative;width:64px;height:64px;padding:0;border-radius:50%;overflow:hidden;cursor:pointer;
  touch-action:none;display:flex;flex-direction:column;align-items:center;justify-content:center;
  border:2px solid rgba(200,220,255,.45);
  background:radial-gradient(circle at 34% 26%,rgba(112,152,236,.52),rgba(9,14,28,.95) 74%);
  box-shadow:0 6px 18px rgba(0,0,0,.45),inset 0 0 0 3px rgba(255,255,255,.05);
  transition:transform .1s,border-color .15s,box-shadow .15s;
}
#hud .ability[data-ability="basic"]{border-color:#e9dcc2}
#hud .ability[data-ability="skill"]{border-color:#7aa7ff}
#hud .ability[data-ability="dodge"]{border-color:#8fd6a6}
#hud .ability[data-ability="potion"]{border-color:#f09cc0}
#hud .ability:hover{box-shadow:0 8px 22px rgba(0,0,0,.5),inset 0 0 0 3px rgba(255,255,255,.1)}
#hud .ability:active{transform:scale(.95)}
#hud .ability .sigil{font-size:22px;line-height:1;filter:drop-shadow(0 1px 3px rgba(0,0,0,.6))}
#hud .ability .key{
  margin-top:2px;font-size:11px;letter-spacing:.03em;text-transform:uppercase;opacity:.72;
}
#hud .ability .qty{font-size:11px;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums} /* potions en sac */
#hud .ability .cd{
  position:absolute;left:0;right:0;bottom:0;height:0%;overflow:hidden;
  background:rgba(4,8,18,.82);color:var(--gold);
  display:flex;align-items:center;justify-content:center;
  font-size:13px;font-weight:800;line-height:1;font-variant-numeric:tabular-nums;pointer-events:none;
}
#hud .ability[aria-disabled="true"]{filter:saturate(.55) brightness(.92)}

/* ---------------- Dégâts flottants ---------------- */
/* ---------------- Étiquettes de PNJ (toujours au-dessus du décor) ---------------- */
#hud .npc-labels{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2}
#hud .npc-label{
  position:absolute;left:0;top:0;display:flex;align-items:center;gap:4px;
  padding:2px 7px;border-radius:999px;background:rgba(8,12,24,.74);
  border:1px solid rgba(255,255,255,.2);color:#fff;font-size:11px;font-weight:700;line-height:1.2;
  white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.85);box-shadow:0 3px 10px rgba(0,0,0,.35);
  transition:opacity .15s ease,border-color .15s ease;
}
#hud .npc-label .npc-mark{display:none;font-size:13px;font-weight:900;line-height:1}
#hud .npc-label[data-marker="available"] .npc-mark{display:inline;color:#ffd24d}
#hud .npc-label[data-marker="turnin"] .npc-mark{display:inline;color:#7ad0ff}
#hud .npc-label .npc-role{font-size:11px;font-weight:600;color:var(--dim)}
#hud .npc-label[data-near="true"]{border-color:rgba(247,200,90,.9);background:rgba(46,34,8,.9)}
@media (max-width:640px){#hud .npc-label .npc-role{display:none}#hud .npc-label{font-size:11px;padding:1px 6px}}

#hud .floats{position:absolute;inset:0;overflow:hidden;pointer-events:none}
#hud .float{
  position:absolute;transform:translate(-50%,-50%);white-space:nowrap;
  font-weight:900;font-size:20px;
  /* Contour sombre net (quatre ombres dures) puis halo : lisible sur l'herbe claire comme sur la pierre. */
  text-shadow:1px 1px 0 #0b1020,-1px 1px 0 #0b1020,1px -1px 0 #0b1020,-1px -1px 0 #0b1020,0 2px 6px rgba(0,0,0,.9);
  animation:floatUp .95s ease-out forwards;
}
#hud .float[data-kind="hit"]{color:#ffe08a}
#hud .float[data-kind="hurt"]{color:#ff8d82;font-size:18px}
#hud .float[data-kind="crit"]{
  color:#fff;background:#e8590c;border-radius:7px;padding:1px 7px;
  box-shadow:0 0 12px rgba(232,89,12,.85);
}
@keyframes floatUp{
  0%{opacity:0;transform:translate(-50%,-50%) scale(.7)}
  18%{opacity:1;transform:translate(-50%,-64%) scale(1.12)}
  100%{opacity:0;transform:translate(-50%,-150%) scale(1)}
}

/* ---------------- Flash de dégâts reçus ---------------- */
#hud .hurt{
  position:absolute;inset:0;pointer-events:none;opacity:0;
  box-shadow:inset 0 0 120px 30px rgba(190,40,30,.72);transition:opacity .18s ease-out;
}
#hud .hurt[data-on="true"]{opacity:1;transition:none}

/* ---------------- Journal de combat (desktop) ---------------- */
#hud .log{
  position:absolute;right:max(14px,env(safe-area-inset-right));
  bottom:max(96px,calc(env(safe-area-inset-bottom) + 88px));
  width:min(340px,30vw);display:flex;flex-direction:column;gap:3px;align-items:flex-end; /* 30vw : libre des vitaux dès 600 px */
  font-size:12px;line-height:1.35;text-align:right;pointer-events:none;
}
/* « Parler » (bas centre) s'affiche au village, loin des combats : le journal s'efface (historique dans le menu). */
#hud:has(.interact[data-on="true"]) .log{display:none}
#hud .log .line{
  max-width:100%;padding:2px 8px;border-radius:7px;background:rgba(8,12,24,.62);
  border-right:3px solid transparent;overflow-wrap:anywhere; /* une ligne longue passe à la ligne, jamais coupée */
}
#hud .log .line[data-kind="out"]{border-right-color:#ffd24d}
#hud .log .line[data-kind="in"]{border-right-color:var(--red);color:#ffd9d2}
#hud .log .line[data-kind="crit"]{border-right-color:#e8590c;color:#ffd9c2;font-weight:700}
/* Mobile : l'historique complet reste dans le menu -> pas d'encombrement. */
@media (pointer:coarse){#hud .log{display:none}}

/* ---------------- Joystick ---------------- */
#hud .touch{position:absolute;inset:0;pointer-events:none;display:none}
#hud .joystick{
  pointer-events:auto;position:absolute;left:max(14px,env(safe-area-inset-left));
  bottom:max(14px,env(safe-area-inset-bottom));
  width:148px;height:148px;border-radius:50%;touch-action:none;
  background:radial-gradient(circle at 50% 42%,rgba(140,175,255,.17),rgba(10,16,32,.3) 72%);
  border:2px solid rgba(160,190,255,.34);
  box-shadow:0 12px 30px rgba(0,0,0,.42),inset 0 0 0 8px rgba(255,255,255,.03);
}
#hud .joystick::before{
  content:"";position:absolute;left:50%;top:50%;width:32%;height:32%;transform:translate(-50%,-50%);
  border-radius:50%;border:1px dashed rgba(255,255,255,.2);
}
#hud .joystick .stick{
  position:absolute;left:50%;top:50%;width:62px;height:62px;margin:-31px 0 0 -31px;border-radius:50%;
  background:radial-gradient(circle at 34% 28%,#d9e7ff,#5f8fe0 72%);
  border:2px solid rgba(255,255,255,.92);box-shadow:0 6px 16px rgba(0,0,0,.5);
}
#hud .hint{
  position:absolute;left:50%;transform:translateX(-50%);bottom:10px;max-width:min(720px,48vw);
  padding:5px 12px;border-radius:10px;background:rgba(8,12,24,.66);
  border:1px solid rgba(255,255,255,.1);font-size:12px;opacity:.85;text-align:center;
}
/* Fenêtre étroite ou basse : le rappel clavier chevaucherait vitaux et compétences.
   Il reste disponible dans le menu (onglet Commandes). */
@media (max-width:1180px),(max-height:620px){#hud .hint{display:none}}

/* ---------------- Suivi de quêtes (desktop) ---------------- */
#hud .tracker{
  position:absolute;right:max(14px,env(safe-area-inset-right));
  top:max(72px,calc(env(safe-area-inset-top) + 64px));
  width:min(252px,30vw);display:flex;flex-direction:column;gap:6px;
  pointer-events:none;text-align:right;
}
#hud .tracker .tq{
  padding:6px 10px;border-radius:10px;background:rgba(8,12,24,.64);
  border:1px solid rgba(255,255,255,.1);border-right:3px solid var(--blue);
}
#hud .tracker .tq[data-ready="true"]{
  border-right-color:#7ad0ff;box-shadow:0 0 0 1px rgba(122,208,255,.3) inset;
}
#hud .tracker .tq b{display:block;font-size:12px;color:#fff}
#hud .tracker .tq span{display:block;font-size:11px;opacity:.85}

/* ---------------- Notifications ---------------- */
#hud .toasts{
  position:absolute;top:max(70px,calc(env(safe-area-inset-top) + 62px));left:50%;transform:translateX(-50%);
  display:flex;flex-direction:column;gap:6px;align-items:center;
  max-width:min(520px,calc(100vw - 2*min(340px,30vw) - 52px));pointer-events:none; /* colonne du centre, entre le fil de chat et le suivi */
}
#hud .toast{
  padding:7px 13px;border-radius:10px;text-align:center;font-size:13px;line-height:1.3;
  background:rgba(8,12,24,.92);border:1px solid rgba(255,255,255,.18);border-left:4px solid var(--blue);
  box-shadow:0 8px 22px rgba(0,0,0,.4);animation:toastIn .18s ease-out;
}
#hud .toast[data-kind="quest"]{border-left-color:#ffd24d}
#hud .toast[data-kind="loot"]{border-left-color:#6fdc7a}
#hud .toast[data-kind="level"]{border-left-color:#a78bfa;font-weight:700}
#hud .toast[data-kind="danger"]{border-left-color:var(--red)}
#hud .toast[data-kind="chat"]{border-left-color:#7ad0ff}
@keyframes toastIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}

/* ---------------- Bouton contextuel (parler) ---------------- */
#hud .interact{
  pointer-events:auto;position:absolute;left:50%;transform:translateX(-50%);
  bottom:max(122px,calc(env(safe-area-inset-bottom) + 114px));display:none; /* au-dessus des vitaux (100 px + 14), même quand une fenêtre étroite les rapproche */
  min-height:48px;padding:10px 20px;border-radius:999px;cursor:pointer;
  border:2px solid rgba(247,200,90,.85);color:#fff;font-size:14px;font-weight:800;
  background:linear-gradient(180deg,rgba(72,52,10,.94),rgba(30,22,4,.94));
  box-shadow:0 10px 26px rgba(0,0,0,.45),0 0 0 1px rgba(247,200,90,.2) inset;
}
#hud .interact[data-on="true"]{display:block}
#hud .interact:active{transform:translateX(-50%) scale(.97)}

/* ---------------- Chat ---------------- */
#hud .chat{
  position:absolute;left:max(12px,env(safe-area-inset-left));
  top:max(64px,calc(env(safe-area-inset-top) + 56px)); /* sous une pastille de statut de deux lignes */
  width:min(340px,30vw);display:flex;flex-direction:column;gap:5px;pointer-events:none;
}
/* 30 lignes gardées ; fermé : les dernières, deux lignes par message au plus ; ouvert : tout, défilable. */
#hud .chat-feed{max-height:100px;overflow:hidden;font-size:12px}
#hud .chat-line{
  /* Marge verticale portée par l'interligne : un rembourrage laisserait dépasser le haut de la 3e ligne coupée. */
  padding:0 9px;line-height:20px;border-radius:8px;background:rgba(8,12,24,.62);
  border:1px solid rgba(255,255,255,.08);overflow-wrap:anywhere;
  overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;
}
#hud .chat-line + .chat-line{margin-top:3px}
#hud .chat[data-open="true"] .chat-feed{max-height:124px;overflow:auto;overscroll-behavior:contain;pointer-events:auto}
#hud .chat[data-open="true"] .chat-line{display:block}
#hud .chat-line b{color:#ffd24d;font-weight:800}
#hud .chat-line[data-self="true"] b{color:#7ad0ff}
#hud .chat-input{
  pointer-events:auto;display:none;min-height:44px;border-radius:12px;
  border:1px solid rgba(255,255,255,.28);background:rgba(5,8,18,.94);color:#fff;
  padding:9px 12px;font-size:16px;
}
#hud .chat[data-open="true"] .chat-input{display:block}
#hud .chat-close{display:none}
#hud .chat-input:focus-visible{outline:3px solid var(--gold);outline-offset:1px}

/* ---------------- Modale journal / dialogue PNJ ---------------- */
#hud .modal{
  position:fixed;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;
  padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));
  pointer-events:auto;
  background:radial-gradient(120% 100% at 50% 0%,rgba(8,12,24,.7),rgba(2,4,10,.88));
  backdrop-filter:blur(3px);
}
#hud .modal[hidden]{display:none}
#hud .sheet{
  width:min(620px,100%);max-height:min(84vh,760px);display:flex;flex-direction:column;overflow:hidden;
  color:var(--text);border:1px solid rgba(150,180,255,.24);border-radius:20px;
  background:linear-gradient(180deg,rgba(16,24,46,.98),rgba(8,12,24,.99));
  box-shadow:0 30px 80px rgba(0,0,0,.62);
}
#hud .sheet header{
  display:flex;align-items:center;justify-content:space-between;gap:10px;
  padding:14px 16px;border-bottom:1px solid rgba(255,255,255,.1);
  background:rgba(12,18,36,.8);backdrop-filter:blur(8px);
}
#hud .sheet header h2{margin:0;font-size:17px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
#hud .sheet header .sub{font-size:12px;font-weight:400;opacity:.72;color:var(--gold)}
#hud .sheet .close{
  flex:none;width:44px;height:44px;border-radius:12px;cursor:pointer;
  border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.06);color:#fff;font-size:18px;
}
#hud .sheet .close:hover{background:rgba(255,255,255,.14)}
#hud .sheet .tabs{display:flex;gap:8px;padding:12px 16px 6px;overflow-x:auto;scrollbar-width:none} /* au-delà de trois onglets : défilement */
#hud .sheet .tabs button{
  flex:none;min-height:44px;padding:8px 18px;border-radius:999px;cursor:pointer;font-size:14px;
  border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.05);color:#fff;
}
#hud .sheet .tabs button[aria-pressed="true"]{
  background:linear-gradient(180deg,#3b7bff,#2e5fd8);border-color:#4b86ff;font-weight:800;
  box-shadow:0 6px 16px rgba(46,95,216,.4);
}
#hud .sheet .body{
  padding:14px 16px max(18px,env(safe-area-inset-bottom));overflow:auto;
  display:grid;gap:10px;overscroll-behavior:contain;
}
/* ---------------- Foyer personnel ---------------- */
#hud .home-sheet{width:min(720px,100%)}
#hud .home-sheet section{display:grid;gap:10px}
#hud .qcard[data-owned="true"]{border-color:rgba(58,168,92,.55)}
/* ---------------- Carte du monde (SVG) ---------------- */
#hud .map-sheet{width:min(840px,100%)}
#hud .map-sheet .body{display:flex;flex-direction:column;gap:12px}
#hud .map-sheet .body > *{flex:none}
#hud .map-title{display:flex;flex-direction:column;gap:2px;min-width:0}
#hud .map-title h2{font-size:17px}
#hud .map-title .sub{font-size:12px;font-weight:400;opacity:.72;color:var(--gold)}
#hud .map-fig{position:relative;align-self:center;width:min(100%,64vh,560px)}
#hud .map-svg{
  display:block;width:100%;height:auto;aspect-ratio:1;border-radius:16px;
  background:radial-gradient(circle at 50% 50%,rgba(40,70,60,.5),rgba(8,12,24,.92));
  border:1px solid rgba(150,180,255,.2);
}
#hud .map-world{fill:none;stroke:rgba(255,255,255,.42);stroke-width:.45;stroke-dasharray:1.4 1.1}
#hud .map-zone{
  stroke:rgba(255,255,255,.55);stroke-width:.5;fill:rgba(120,200,120,.16);
  transition:fill .15s ease,stroke .15s ease;
}
#hud .map-zone[data-style="1"]{fill:rgba(70,160,150,.2)}
#hud .map-zone[data-style="2"]{fill:rgba(214,150,60,.2)}
#hud .map-zone[data-style="3"]{fill:rgba(150,120,210,.2)}
#hud .map-zone[data-locked="true"]{fill:url(#map-locked);stroke:rgba(255,255,255,.3);stroke-dasharray:1.6 1.2}
#hud .map-zone[data-current="true"]{stroke:#ffe08a;stroke-width:1.1;filter:drop-shadow(0 0 2px rgba(255,224,138,.7))}
#hud .map-village{fill:rgba(240,200,90,.22);stroke:#f0c85a;stroke-width:.65}
/* Étiquettes (nom de zone, niveaux, « Village », nord) : HTML par-dessus le dessin, taille en pixels. */
#hud .map-tag,#hud .map-north{
  position:absolute;color:#fff;font-size:11px;font-weight:600;line-height:1.2;text-align:center;pointer-events:none;
  text-shadow:1px 1px 0 #0b1020,-1px 1px 0 #0b1020,1px -1px 0 #0b1020,-1px -1px 0 #0b1020,0 0 4px #0b1020;
}
#hud .map-tag{transform:translate(-50%,-50%);max-width:76px}
#hud .map-tag b{display:block;font-size:12px;font-weight:800;text-wrap:balance}
#hud .map-tag .lv{white-space:nowrap} /* « niv. 6–9 » jamais coupé après le tiret */
#hud .map-north{top:8px;right:10px;display:grid;justify-items:center;font-size:12px;font-weight:800}
#hud .map-north::before{content:"▲";font-size:9px}
#hud .map-npc{fill:#f0c85a;stroke:#2a1e04;stroke-width:.35}
#hud .map-waypoint{fill:var(--gold,#f0c85a);stroke:#2a1e04;stroke-width:.4;cursor:pointer;filter:drop-shadow(0 0 2px rgba(240,200,90,.8));animation:map-waypoint-pulse 2.4s ease-in-out infinite}
#hud .map-waypoint[data-locked="true"]{fill:rgba(160,170,190,.45);stroke:rgba(20,26,44,.8);cursor:default;filter:none;animation:none}
#hud .map-shortcut-mark{fill:none;stroke:#8fd8c4;stroke-width:.55}
#hud .map-shortcut[data-locked="true"] .map-shortcut-mark{stroke:rgba(160,170,190,.65);stroke-dasharray:1 0.7}
#hud .map-shortcut-text{fill:#dcfff4;stroke:#0b1020;stroke-width:.75;paint-order:stroke;font-size:2.9px;font-weight:700}
#hud .map-shortcut[data-locked="true"] .map-shortcut-text{fill:rgba(210,220,235,.75)}
@keyframes map-waypoint-pulse{0%,100%{filter:drop-shadow(0 0 1px rgba(240,200,90,.5))}50%{filter:drop-shadow(0 0 4px rgba(240,200,90,.95))}}
#hud .map-mob{fill:#ff6b5a;stroke:#2a0606;stroke-width:.35}
#hud .map-player{fill:#fff;stroke:#0b1020;stroke-width:.8}
#hud .map-where{display:flex;align-items:center;gap:7px;margin:0;font-size:13px;font-weight:700;min-height:18px}
#hud .map-where::before{content:"";flex:none;width:8px;height:8px;border-radius:50%;background:var(--gold);box-shadow:0 0 8px rgba(240,200,90,.7)}
#hud .map-legend{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0;font-size:12px;opacity:.85}
#hud .map-sheet h3{margin:4px 0 0;font-size:13px;opacity:.8}
#hud .map-list{margin:0;padding:0;list-style:none;display:grid;gap:6px;font-size:13px}
#hud .map-list li{padding:8px 10px;border-radius:12px;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.1)}
#hud .map-zones{grid-template-columns:repeat(auto-fit,minmax(248px,1fr));align-items:start}
/* Feuille d'au moins 720 px de large (fenêtre de 752 px) : carte à gauche, toujours en vue ; listes à droite. */
@media (min-width:752px){
  #hud .map-sheet .body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px 18px;align-items:start}
  #hud .map-sheet .body > *{grid-column:2}
  /* align-self:start : le center de la colonne unique centrerait ici la carte sur la hauteur des six lignes. */
  #hud .map-sheet .map-fig{grid-column:1;grid-row:1 / span 6;position:sticky;top:0;justify-self:center;align-self:start}
}
#hud .map-zones li{display:grid;gap:4px;padding:10px 12px;border-radius:14px}
#hud .map-zones li[data-locked="true"]{
  background:repeating-linear-gradient(135deg,rgba(255,255,255,.03) 0 6px,rgba(255,255,255,.065) 6px 12px);
  border-style:dashed;
}
#hud .map-zones li[data-current="true"]{border-color:rgba(240,200,90,.75);box-shadow:0 0 0 1px rgba(240,200,90,.3) inset}
#hud .map-zone-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#hud .map-zone-head b{font-size:14px}
#hud .map-badge{
  flex:none;font-size:11px;font-weight:800;padding:2px 7px;border-radius:999px;
  color:#0b1020;background:linear-gradient(180deg,#f6d47a,#d9a83a);
}
#hud .map-note{font-size:12px;opacity:.8;line-height:1.35}
#hud .map-note .map-k{font-weight:800;color:var(--gold);opacity:.9;margin-right:4px}
#hud .map-lock{font-size:12px;color:#ffd98a;opacity:.95;line-height:1.35}

#hud .qcard{
  display:grid;gap:7px;padding:12px;border-radius:14px;
  background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.12);
}
#hud .qcard[data-ready="true"]{border-color:rgba(122,208,255,.6);box-shadow:0 0 0 1px rgba(122,208,255,.25) inset}
#hud .qcard h3{margin:0;font-size:14px}
#hud .qcard p{margin:0;font-size:12px;line-height:1.45;opacity:.82}
#hud .qcard .obj{
  display:flex;justify-content:space-between;gap:8px;font-size:13px;
  border-top:1px dashed rgba(255,255,255,.12);padding-top:6px;
}
#hud .qcard .obj[data-done="true"]{color:#9be7a8}
#hud .qcard .reward{font-size:12px;font-weight:700;color:var(--gold)}
#hud .qcard .actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#hud .sheet .btn{
  min-height:44px;padding:8px 16px;border-radius:12px;cursor:pointer;font-size:14px;
  border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.07);color:#fff;
}
#hud .sheet .btn:hover{background:rgba(255,255,255,.13)}
#hud .sheet .btn.primary{
  background:linear-gradient(180deg,#3aa85c,#237a41);border-color:#3fb96a;font-weight:800;
}
#hud .sheet .btn.buy{background:linear-gradient(180deg,#8a6414,#5e440c);border-color:#b98a22}
#hud .sheet .btn[aria-disabled="true"]{opacity:.45;cursor:not-allowed}
/* Bouton à confirmation (data-confirm), armé par un premier appui : le libellé change, pas seulement la couleur. */
#hud .sheet .btn[data-armed="true"]{background:linear-gradient(180deg,#b3382c,#7d241b);border-color:#e0594b;font-weight:800}
#hud .sheet .section-title{margin:6px 0 0;font-size:13px;opacity:.8}
#hud .sheet .section-note{margin:-4px 0 0;font-size:12px;opacity:.8}
#hud .inv-item{
  display:flex;align-items:center;gap:10px;padding:9px 11px;border-radius:14px;
  background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.11);
}
#hud .inv-item .ico{flex:none;font-size:22px}
#hud .inv-item .txt{flex:1;min-width:0}
#hud .inv-item b{display:block;font-size:13px}
#hud .inv-item small{display:block;margin-top:1px;font-size:12px;line-height:1.35;opacity:.72}
#hud .inv-item .act{flex:none;display:grid;gap:3px;justify-items:end}
#hud .sheet .why{display:block;font-size:12px;line-height:1.35;color:#ffd98a;opacity:1} /* raison d'un bouton grisé (achat, forge, potion) */
#hud .sheet .why:empty{display:none}
#hud .empty{padding:10px;text-align:center;font-size:12px;opacity:.72}
#hud .clog-tabs{padding:0;border-top:1px solid rgba(255,255,255,.08);padding-top:8px}
#hud .clog-list{list-style:none;margin:0;padding:0;display:grid;gap:6px}
#hud .clog-entry .clog-count{flex:none;font-size:12px;font-weight:800;color:var(--gold)}
#hud .clog-pager{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0}
#hud .clog-tier{display:inline-block;margin-left:6px;padding:2px 7px;border-radius:999px;border:1px solid rgba(255,255,255,.22);font-size:12px}
#hud .clog-tier[data-done="true"]{background:rgba(58,168,92,.25);border-color:#3fb96a;font-weight:700}

/* =====================================================================
   Trois axes indépendants (une règle ne dépend que de ce qu'elle mesure) :
     tactile (pointer:coarse)   : joystick, boutons d'action au pouce droit, vitaux au-dessus du joystick ;
     étroit  (max-width:599px)  : feuilles basses pleine largeur, suivi d'une ligne, chat en panneau ;
     bas     (max-height:500px) : chat en panneau, pas de suivi ; sur tactile, vitaux en haut et rangée d'actions.
   Une tablette (tactile, ni étroite ni basse) garde donc le fil de chat, le suivi et les feuilles centrées.
   ===================================================================== */
@media (pointer:coarse){
  #hud{font-size:13px}
  #hud .hint{display:none}
  #hud .touch{display:block}

  /* Les 5 boutons de coin occupent 260 px à droite : réserve de 278 px (marge gauche et écart compris). */
  #hud .status{
    max-width:min(360px,calc(100vw - 278px - env(safe-area-inset-left) - env(safe-area-inset-right)));
    padding:6px 12px;font-size:12px;
  }
  #hud .status button{min-height:44px;padding:6px 12px}
  #hud #btn-fullscreen{display:none} /* PWA plein écran : inutile sur mobile */

  /* Vitaux empilés juste au-dessus du joystick. */
  #hud .vitals{
    left:max(12px,env(safe-area-inset-left));
    bottom:max(178px,calc(env(safe-area-inset-bottom) + 170px));
    padding:8px 11px 9px;border-radius:14px;
  }
  #hud .vitals .who{margin-bottom:5px}
  #hud #hud-level,#hud #hud-hp-num,#hud .gold{font-size:11px}
  #hud .xp-num{font-size:11px}
  #hud .hp-bar{height:14px}

  /* Colonne d'action au pouce droit : attaque large en bas, puis compétence, esquive. */
  #hud .abilities{
    right:max(12px,env(safe-area-inset-right));
    bottom:max(14px,env(safe-area-inset-bottom));
    flex-direction:column-reverse;align-items:flex-end;gap:10px;
  }
  #hud .ability{width:66px;height:66px}
  #hud .ability .sigil{font-size:23px}
  #hud .ability .key{display:none}
  #hud .ability[data-ability="basic"]{width:84px;height:84px}
  #hud .ability[data-ability="basic"] .sigil{font-size:29px}
  /* Potion à gauche de l'attaque (38 px du joystick à 360 px) : en haut de la colonne, elle toucherait « Parler ». */
  #hud .ability[data-ability="potion"]{position:absolute;right:calc(100% + 10px);bottom:0}

  /* Bouton contextuel au-dessus de la colonne d'actions, jamais sur le joystick ni sur les
     vitaux (dont le haut est à 271 px du bas) : 284 px. */
  #hud .interact{
    left:auto;right:max(12px,env(safe-area-inset-right));transform:none;
    bottom:calc(env(safe-area-inset-bottom) + 284px);
    max-width:min(62vw,230px);min-height:48px;padding:10px 16px;font-size:13px;
  }
  #hud .interact:active{transform:scale(.97)}
  #hud .toast{font-size:12px;padding:6px 10px}
}

/* ---------------- Étroit : moins de 600 px de large ---------------- */
@media (max-width:599px){
  #hud .vitals{width:min(238px,58vw)}

  /* Suivi réduit à une ligne sous les boutons de coin : premier objectif de la première quête
     (titres et autres quêtes sont dans le journal). Les notifications passent dessous. */
  #hud .tracker{
    top:max(70px,calc(env(safe-area-inset-top) + 62px));right:max(10px,env(safe-area-inset-right));
    width:auto;max-width:calc(100vw - 20px);
  }
  #hud .tracker .tq:not(:first-child),#hud .tracker .tq b,#hud .tracker .tq span:not(:first-of-type){display:none}
  #hud .tracker .tq{padding:4px 9px}
  #hud .tracker .tq span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #hud .toasts{top:max(106px,calc(env(safe-area-inset-top) + 98px));max-width:calc(100vw - 24px)}

  /* Feuille basse pleine largeur, poignée visible, contenu défilant, encoches respectées. */
  #hud .modal{align-items:flex-end;padding:0}
  #hud .sheet{
    width:100%;min-height:min(52vh,520px);max-height:88vh;border-radius:22px 22px 0 0;border-bottom:none;
    padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
  #hud .sheet::before{
    content:"";display:block;width:44px;height:5px;margin:8px auto 0;border-radius:999px;
    background:rgba(255,255,255,.28);flex:none;
  }
  #hud .sheet header{padding:10px 16px 12px}
  #hud .sheet .body{padding-bottom:max(20px,env(safe-area-inset-bottom))}
}

/* ---------------- Étroit ou bas : le fil de chat devient un panneau ---------------- */
@media (max-width:599px),(max-height:500px){
  /* Fermé : rien à l'écran, les non-lus sont comptés sur le bouton 💬. */
  #hud .chat{
    display:none;left:max(10px,env(safe-area-inset-left));
    right:max(10px,env(safe-area-inset-right));top:auto;
    bottom:calc(env(safe-area-inset-bottom) + 10px);width:auto;
    padding:9px;border-radius:16px;gap:7px;
    background:var(--bg-strong);border:1px solid var(--line);
    box-shadow:0 18px 44px rgba(0,0,0,.55);backdrop-filter:blur(12px);
  }
  /* Ouvert : le panneau prend les touchers (✕, fil défilable) et reste sous les vitaux (fil de 88 px) ;
     ce qui se peignait par-dessus (joystick, capacités, « Parler », journal de combat) est retiré
     le temps de la saisie. Sans écran tactile, les vitaux sont en bas à gauche : retirés aussi. */
  #hud .chat[data-open="true"]{display:flex;pointer-events:auto}
  #hud .chat[data-open="true"] .chat-feed{max-height:88px}
  #hud:has(.chat[data-open="true"]) :is(.touch,.abilities,.interact,.log){display:none}
  @media not all and (pointer:coarse){#hud:has(.chat[data-open="true"]) .vitals{display:none}} /* souris, clavier seul (pointer:none) */
  #hud .chat[data-open="true"] .chat-close{
    display:flex;align-items:center;justify-content:center;
    position:absolute;top:-52px;right:0;width:44px;height:44px;border-radius:50%; /* au-dessus du panneau : ne couvre aucun message */
    border:1px solid rgba(255,255,255,.25);background:#1b2440;color:#fff;font-size:16px;cursor:pointer;
    box-shadow:0 6px 16px rgba(0,0,0,.5);
  }
}

/* ---------------- Bas : 500 px de haut ou moins ---------------- */
@media (max-height:500px){
  /* Pas la place pour le suivi (il est dans le journal) ; notifications à droite, sous les boutons. */
  #hud .tracker{display:none}
  #hud .toasts{
    top:max(70px,calc(env(safe-area-inset-top) + 62px));max-width:min(56vw,340px);
    right:max(10px,env(safe-area-inset-right));left:auto;transform:none;align-items:flex-end;
  }
  #hud .toast{text-align:right}
}
/* Téléphone en paysage : vitaux en haut à gauche sous le statut, actions en rangée. */
@media (pointer:coarse) and (max-height:500px){
  #hud .vitals{
    bottom:auto;top:max(58px,calc(env(safe-area-inset-top) + 50px));
    left:max(10px,env(safe-area-inset-left));width:min(224px,38vw);
  }
  #hud .joystick{width:118px;height:118px}
  #hud .joystick .stick{width:54px;height:54px;margin:-27px 0 0 -27px}
  /* Rangée inversée : l'attaque, la plus utilisée, est dans le coin, sous le pouce. */
  #hud .abilities{flex-direction:row-reverse;align-items:flex-end;gap:8px}
  #hud .ability{width:62px;height:62px}
  #hud .ability[data-ability="basic"]{width:70px;height:70px}
  #hud .ability[data-ability="potion"]{position:relative;right:auto} /* rangée : à la suite de l'esquive, 20 px sous « Parler » */
  /* « Parler » reste à droite, juste au-dessus de la rangée (84 px de haut). */
  #hud .interact{bottom:calc(env(safe-area-inset-bottom) + 96px);max-width:240px}
}

@media (max-width:400px){
  #hud .status{font-size:11px}
  #hud .vitals{width:min(224px,60vw)}
  #hud .ability{width:62px;height:62px}
  #hud .ability[data-ability="basic"]{width:76px;height:76px}
  #hud .sheet header h2{font-size:15px}
}

@keyframes hudPulse{0%,100%{opacity:.35}50%{opacity:1}}
@keyframes hudLowAlert{0%,100%{filter:brightness(1)}50%{filter:brightness(1.35)}}

@media (prefers-reduced-motion:reduce){${reduced('#hud')}}
${reduced('#hud[data-reduced-motion="true"]')}`;
