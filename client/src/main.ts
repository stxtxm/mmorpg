// MMORPG Web 3D — monde type WoW stylisé + personnages + PWA + sync serveur autoritaire.
// LANCEMENT (écran + slots + design) -> monde procédural WoW -> sync + perf -> menu en jeu.
// Vérifié tsc + build (pas de rendu visuel ici).

import {
  Engine,
  Scene,
  ScenePerformancePriority,
  Vector3,
  Color3,
  Color4,
  HemisphericLight,
  DirectionalLight,
  ShadowGenerator,
  FreeCamera,
  TransformNode,
  MeshBuilder,
  PBRMaterial,
  StandardMaterial,
  PointLight,
  DefaultRenderingPipeline,
  ImageProcessingConfiguration,
  Matrix,
  DynamicTexture,
  Mesh,
} from '@babylonjs/core';

import { InputManager } from './input';
import { Hud, type JournalView, type NpcDialogView, type QuestFullView, type TrackedQuest } from './hud';
import { Launch } from './launch';
import { Menu } from './menu';
import { summarizeFrames, recommendQuality, describeSample, qualityLabel, shouldRemeasure, adaptiveDowngrade, MEASURE_MS } from './perf';
import { addEntry, formatEntry, recentEntries, type CombatLogEntry } from './combatlog';
import { buildWoWWorld, glowMaterial, terrainHeight, type World } from './world';
import { createMobSystem, createNpcSystem, type MobSystem, type NpcSystem, type MarkerState } from './entities';
import { createCharacter, parseDesign, type Character, type CharacterDesign } from './character';
import { QUALITY_PRESETS, hardwareScaling, loadSettings, saveSettings, sanitizeSettings, type GameSettings, loadPlayerProgress, savePlayerProgress } from './settings';
import { ABILITIES, BOSS_TELEGRAPH_MS, type AbilityId } from './combat';
import { skyStateAt, DAY_CYCLE_SECONDS } from './daynight';
import type { ClientToServer, GameCatalog, MobView, PlayerProgress, QuestStateView, ServerBoss, ServerPlayer, ServerToClient } from './protocol';
import {
  applyMove, reconcile, pushSnapshot, sampleSnapshot, interpRenderTime, type PendingInput, type Snapshot,
} from './net/sync';
import { registerSW } from 'virtual:pwa-register';

// PWA : enregistrement via virtual:pwa-register (injectRegister désactivé dans vite.config).
// registerType 'autoUpdate' -> reload auto quand un nouveau SW prend la main (corrige le
// script injecté minimal qui laissait la page tourner sur l'ancien précache).
registerSW({
  immediate: true,
  // Un client resté ouvert des jours peut servir un vieux précache (sans les mobs/quêtes).
  // On re-vérifie au retour d'onglet et toutes les 30 min ; autoUpdate recharge ensuite.
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    const check = (): void => {
      if (document.visibilityState === 'visible') registration.update().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', check);
    window.setInterval(check, 30 * 60 * 1000);
  },
});

const WORLD_RADIUS_DEFAULT = 50;
const SPEED_DEFAULT = 6;
const SEND_HZ = 30;
const MAX_PENDING = 120;
const HANDSHAKE_TIMEOUT_MS = 20_000; // cold start Durable Object + réseau mobile : peut dépasser 1,5 s
const MAX_RETRY_DELAY_MS = 8_000;
const PING_INTERVAL_MS = 4_000;

const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
const hudMount = document.getElementById('hud-root') as HTMLElement;
// Pointeur grossier (téléphone/tablette) : les rappels clavier n'ont pas leur place à l'écran.
const COARSE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;

// ---------------------------------------------------------------------------
// Écran de chargement : la construction du monde Babylon est synchrone et peut
// prendre plusieurs secondes sur mobile -> sans voile, on voit un canvas gris.
// ---------------------------------------------------------------------------
function showLoading(text: string): void {
  let el = document.getElementById('mmo-loading');
  if (!el) {
    el = document.createElement('div');
    el.id = 'mmo-loading';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.style.cssText = 'position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:radial-gradient(120% 120% at 50% 0%,#16213e 0%,#0b1020 60%,#05070f 100%);color:#f4f6fb;font-family:system-ui,sans-serif;font-size:16px;text-align:center;padding:24px';
    el.innerHTML = '<div aria-hidden="true" style="width:42px;height:42px;border-radius:50%;border:4px solid rgba(255,255,255,.18);border-top-color:#7aa7ff;animation:mmoSpin 1s linear infinite"></div><div id="mmo-loading-text"></div>';
    const st = document.createElement('style');
    st.textContent = '@keyframes mmoSpin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){#mmo-loading div[aria-hidden]{animation:none!important}}';
    document.head.appendChild(st);
    document.body.appendChild(el);
  }
  const label = document.getElementById('mmo-loading-text');
  if (label) label.textContent = text;
}
function hideLoading(): void { document.getElementById('mmo-loading')?.remove(); }

let settings: GameSettings = loadSettings();

// ---------------------------------------------------------------------------
// ÉCRAN DE LANCEMENT
// ---------------------------------------------------------------------------
let launch: Launch | null = null;
let launchHost: HTMLElement | null = null;

function showLaunch(): void {
  canvas.style.display = 'none';
  if (hudMount) hudMount.innerHTML = '';
  if (!launchHost) {
    launchHost = document.createElement('div');
    document.body.appendChild(launchHost);
  }
  launch?.dispose();
  launch = new Launch(launchHost, (res) => {
    launch?.dispose();
    launch = null;
    launchHost?.remove();
    launchHost = null;
    void enterWorld(res.design, res.name);
  });
}

// ---------------------------------------------------------------------------
// État monde + rendu
// ---------------------------------------------------------------------------
interface Actor {
  root: TransformNode;
  char: Character;
  targetPos: Vector3;
  targetRot: number;
  name: string;
  buf?: Snapshot[];
}

let engine: Engine | null = null;
let scene: Scene | null = null;
let sun: DirectionalLight | null = null;
let shadows: ShadowGenerator | null = null;
let pipeline: DefaultRenderingPipeline | null = null;
let camera: FreeCamera | null = null;
let hud: Hud | null = null;
let menu: Menu | null = null;
let input: InputManager | null = null;
let world: World | null = null;
let teardown: Array<() => void> = [];

let self: Actor | null = null;
let inWorld = false;
const remotes = new Map<string, Actor>();

let worldRadius = WORLD_RADIUS_DEFAULT;
let selfId: string | null = null;
let selfName = '';

// sync state
let online = false;
let ws: WebSocket | null = null;
let seq = 0;
let lastSend = 0;
let predicted = { x: 0, z: 0 };
let pending: PendingInput[] = [];
let prevTime = performance.now();
let pingMs = -1;
let attempts = 0;
let retryTimer = 0;
let handshakeTimer = 0;
let pingTimer = 0;

// boss
let bossMesh: Mesh | null = null;
let bossRing: Mesh | null = null;
let bossLight: PointLight | null = null;
let bossInfo: { name: string; hp: number; maxHp: number; level: number; tier: number; marker: string } | null = null;
let bossPos = new Vector3(0, 0, 0);
let bossRange = 3.5;

// combat (le serveur reste autoritaire : on ne fait qu'envoyer l'intention)
const cooldowns: Record<AbilityId, number> = { basic: 0, skill: 0, dodge: 0 };
let swingUntil = 0;
let dodgeUntil = 0;
let bossFlashUntil = 0;
// Halo + éclat sur les yeux du boss (remplacent le GlowLayer plein écran).
let bossEyeHalos: Mesh[] = [];
let bossEyeCores: Mesh[] = [];
let bossGlowMats: StandardMaterial[] = [];
// Télégraphe de l'attaque du boss : disque au sol rempli jusqu'à l'impact.
let bossTelegraph: Mesh | null = null;
let telegraphUntil = 0;
let telegraphRadius = 4;
let lastAttackAt = 0;
// Vrai dès qu'un `{t:'damage'}` est reçu : le serveur décrit alors les coups exactement.
// Tant qu'il est faux (vieux Worker pas encore redéployé), on retombe sur l'estimation par delta de PV.
let serverDamageSeen = false;

// PV du joueur (vérité serveur)
let myHp = 100;
let myMaxHp = 100;
let myLevel = 1;
let myXp = 0;
let myXpToNext = 100;
// Mort : le serveur décide (PV à 0 -> réapparition après un délai), le client affiche et gèle l'input.
let isDead = false;
// Journal de combat (borné) : derniers coups, critiques et auteurs.
let combatLog: CombatLogEntry[] = [];

// RPG : catalogue statique fourni par le serveur, progression personnelle et entités.
let mobSystem: MobSystem | null = null;
let npcSystem: NpcSystem | null = null;
let catalog: GameCatalog | null = null;
let myGold = 0;
let myItems: Record<string, number> = {};
let myQuests: QuestStateView[] = [];
let lastMobs: MobView[] = [];
let currentNpcId: string | null = null;
let lastPromptAt = 0;

// cycle jour/nuit
let hemiLight: HemisphericLight | null = null;
let cycleT = 0.28;
let currentSkyLabel = 'Jour';

// ---------------------------------------------------------------------------
// URL du socket
// ---------------------------------------------------------------------------
function resolveWsUrl(): string {
  const fromEnv = import.meta.env.VITE_WS_URL as string | undefined;
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  const host = location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  // En dev/local : serveur Node. Partout ailleurs (Pages, LAN, PWA) : socket Cloudflare déployé.
  return local ? 'ws://localhost:2567' : 'wss://mmorpg-socket.sitizstorm.workers.dev';
}

// ---------------------------------------------------------------------------
// Entrée / sortie du monde
// ---------------------------------------------------------------------------
async function enterWorld(design: CharacterDesign, name: string): Promise<void> {
  inWorld = true;
  selfName = name;

  // Restauration de la progression locale (level/xp) depuis la session précédente.
  const saved = loadPlayerProgress(selfName ?? 'unknown');
  if (saved) {
    myLevel = saved.level;
    myXp = saved.xp;
  }
  // myXpToNext reste calculé depuis myLevel par setVitals / pub serveur.
  attempts = 0;
  // Voile peint AVANT le travail synchrone (sinon canvas gris au premier rendu).
  showLoading('Chargement du monde…');
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  // Le canvas est masqué par l'écran de lancement : sans ça, la 3D reste invisible
  // (régression introduite par #82, attrapée par le smoke navigateur).
  canvas.style.display = 'block';

  const q = QUALITY_PRESETS[settings.quality];
  engine = new Engine(canvas, q.antialias, {
    preserveDrawingBuffer: false,
    stencil: true,
    powerPreference: 'high-performance',
    adaptToDeviceRatio: true,
    antialias: q.antialias,
  });
  engine.setHardwareScalingLevel(hardwareScaling(settings.quality, window.devicePixelRatio || 1));

  scene = new Scene(engine);
  scene.clearColor = new Color4(0.05, 0.08, 0.16, 1);
  scene.performancePriority = ScenePerformancePriority.Intermediate;
  scene.skipPointerMovePicking = true;
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = settings.reducedMotion ? 0.0035 : 0.0055;
  scene.fogColor = new Color3(0.55, 0.68, 0.82);

  input = new InputManager(window);
  hud = new Hud(hudMount, input, {
    onFullscreen: toggleFullscreen,
    onMenu: () => menu?.toggle(),
    onJournal: () => toggleJournal(),
  });
  hud.bindChat((text) => send({ t: 'chat', text }));

  menu = new Menu(hudMount, {
    settings,
    keymap: input.keymap,
    onResume: () => menu?.close(),
    onLeaveWorld: () => leaveWorld(),
    onChange: (next) => applySettings(next),
    onKeymap: (k) => { input?.setKeymap(k); updateAbilityKeys(); },
    onReconnect: () => { attempts = 0; connect(); },
    onFullscreen: () => toggleFullscreen(),
    onMeasure: () => measurePerformance(),
  });

  // lumières : ciel + soleil chaud + ombres
  hemiLight = new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), scene);
  hemiLight.intensity = 0.85;
  hemiLight.groundColor = new Color3(0.26, 0.3, 0.24);
  hemiLight.diffuse = new Color3(0.78, 0.86, 1);
  sun = new DirectionalLight('sun', new Vector3(-0.55, -1, -0.4), scene);
  sun.position = new Vector3(60, 90, 40);
  sun.intensity = 1.15;
  sun.diffuse = new Color3(1, 0.95, 0.82);
  sun.specular = new Color3(1, 0.96, 0.85);

  // caméra top-down douce
  const CAM_OFFSET = cameraOffset();
  camera = new FreeCamera('cam', CAM_OFFSET.clone(), scene);
  camera.minZ = 0.1;
  camera.inputs.clear();
  scene.activeCamera = camera;
  (camera as unknown as { _off: Vector3 })._off = CAM_OFFSET;

  // post-process (AA + tone mapping + vignette) — plus de bloom plein écran :
  // les halos lumineux du monde le remplacent (voir world.setHalos).
  pipeline = new DefaultRenderingPipeline('pipeline', true, scene, [camera]);
  pipeline.samples = 1;
  pipeline.fxaaEnabled = settings.quality !== 'low';
  pipeline.imageProcessingEnabled = true;
  pipeline.imageProcessing.toneMappingEnabled = true;
  pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  pipeline.imageProcessing.contrast = 1.14;
  pipeline.imageProcessing.exposure = 1.06;
  pipeline.imageProcessing.vignetteWeight = 1.6;
  pipeline.imageProcessing.vignetteStretch = 0.4;
  pipeline.imageProcessing.vignetteColor = new Color4(0, 0, 0, 0);

  // personnage
  const char = createCharacter(scene, design, name);
  self = { root: char.root, char, targetPos: new Vector3(0, 0, 0), targetRot: 0, name };
  predicted = { x: 0, z: 0 };

  buildWorld();

  scene.onBeforeRenderObservable.add(onFrame);
  // Le voile tombe dès la première image réellement rendue.
  scene.onAfterRenderObservable.addOnce(() => hideLoading());
  engine.runRenderLoop(() => scene?.render());

  // Redimensionnement : la résolution change le coût (le temps de frame suit le
  // nombre de pixels). Au-delà de ±35 % de pixels rendus, on re-mesure au lieu de
  // garder un preset choisi pour une autre taille.
  const onResize = (): void => {
    engine?.resize();
    // Rotation / changement de fenêtre : le recul portrait de la caméra est recalculé.
    if (camera) (camera as unknown as { _off: Vector3 })._off = cameraOffset();
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = 0;
      if (!engine) return;
      const px = engine.getRenderWidth() * engine.getRenderHeight();
      const changed = shouldRemeasure(renderPixels, px);
      renderPixels = px;
      if (changed) measurePerformance();
    }, 900);
  };
  const onOrient = (): void => { window.setTimeout(onResize, 200); };
  const onVisibility = (): void => { if (document.visibilityState === 'visible') { engine?.resize(); prevTime = performance.now(); } };
  const onEscape = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    // Priorité : modale (journal/dialogue) > chat > menu.
    if (hud?.isModalOpen) hud.closeModal();
    else if (document.activeElement?.id === 'hud-chat-input') hud?.closeChat();
    else menu?.toggle();
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onOrient);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('keydown', onEscape);
  teardown.push(
    () => window.removeEventListener('resize', onResize),
    () => window.removeEventListener('orientationchange', onOrient),
    () => document.removeEventListener('visibilitychange', onVisibility),
    () => window.removeEventListener('keydown', onEscape),
    () => window.clearTimeout(resizeTimer),
    () => window.clearTimeout(autoMeasureTimer),
  );

  applySettings(settings, false);
  renderPixels = engine.getRenderWidth() * engine.getRenderHeight();
  lastQualityChangeAt = performance.now(); // laisse le monde se stabiliser avant d'adapter
  adaptCheckAt = 0;
  adaptText = '—';
  // Le preset par défaut n'est qu'une estimation (cœurs / pixels) : on la confirme
  // par une mesure réelle une fois le monde affiché. Le bouton du menu refait la
  // même mesure à la demande.
  window.clearTimeout(autoMeasureTimer);
  autoMeasureTimer = window.setTimeout(() => { autoMeasureTimer = 0; measurePerformance(); }, 2500);
  hud.setVitals(myHp, myMaxHp, myLevel, myXp, myXpToNext);
  updateAbilityKeys();
  hud.setStatus('Connexion au serveur…', 'connecting');
  connect();
}

/** Libellés de touches sur la barre de compétences (mis à jour après remap). */
function abilityKeyLabel(action: 'action' | 'skill' | 'dodge', fallback: string): string {
  const k = input?.keymap[action]?.[0];
  if (!k) return fallback;
  if (k === 'Space') return 'Espace';
  return k.length === 1 ? k.toUpperCase() : k;
}
function updateAbilityKeys(): void {
  hud?.setAbilityKeys({
    basic: abilityKeyLabel('action', 'Espace'),
    skill: abilityKeyLabel('skill', 'E'),
    dodge: abilityKeyLabel('dodge', 'F'),
  });
}

/** (Re)construit le monde pour la qualité courante et réinstalle les ombres. */
function buildWorld(): void {
  if (!scene) return;
  resetRpgSystems();
  world?.dispose();
  world = null;
  shadows?.dispose();
  shadows = null;

  const q = QUALITY_PRESETS[settings.quality];
  if (settings.shadows && sun && settings.quality !== 'low') {
    shadows = new ShadowGenerator(q.shadowMap, sun);
    shadows.useBlurExponentialShadowMap = !settings.reducedMotion;
    shadows.blurKernel = 16;
    shadows.bias = 0.0025;
  }

  world = buildWoWWorld(scene, {
    radius: worldRadius,
    reducedMotion: settings.reducedMotion,
    lowPerf: settings.quality === 'low',
    shadows: shadows ?? undefined,
    quality: settings.quality,
  });

  if (shadows) {
    self?.root.getChildMeshes().forEach((m) => shadows?.addShadowCaster(m));
    for (const a of remotes.values()) a.root.getChildMeshes().forEach((m) => shadows?.addShadowCaster(m));
    if (bossMesh) shadows.addShadowCaster(bossMesh);
  }

  // Entités RPG (recréées avec le monde : elles dépendent des ombres/du terrain).
  ensureRpgSystems();
  if (catalog) {
    updateQuestUi();
    if (lastMobs.length > 0) mobSystem?.sync(lastMobs);
  }
}

function cameraOffset(): Vector3 {
  // ~38° d'inclinaison : on voit le sol, les bâtiments ET l'horizon (plus « WoW » que la vue à plat).
  const d = settings.cameraDistance;
  // En portrait (téléphone tenu droit), le champ horizontal est très étroit : on recule
  // un peu la caméra pour garder le village et les ennemis dans le cadre.
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const portrait = aspect < 0.85 ? 1 + Math.min(0.35, (0.85 - aspect) * 0.6) : 1;
  return new Vector3(0, d * 0.62 * portrait, d * 0.78 * portrait);
}

function applySettings(next: GameSettings, rebuild = true): void {
  const previousQuality = settings.quality;
  const previousShadows = settings.shadows;
  settings = sanitizeSettings(next);
  saveSettings(settings);
  // Un changement de palier (menu, mesure ou adaptatif) remet le compteur de
  // répit à zéro : pas de nouvelle décision avant ADAPT_COOLDOWN_MS.
  if (previousQuality !== settings.quality) lastQualityChangeAt = performance.now();

  if (engine) engine.setHardwareScalingLevel(hardwareScaling(settings.quality, window.devicePixelRatio || 1));
  if (scene) scene.shadowsEnabled = settings.shadows;
  if (pipeline) {
    pipeline.imageProcessing.vignetteEnabled = settings.vignette;
    pipeline.fxaaEnabled = settings.quality !== 'low';
  }
  if (camera) (camera as unknown as { _off: Vector3 })._off = cameraOffset();
  scene && (scene.fogDensity = settings.reducedMotion ? 0.0035 : 0.0055);
  hud?.setFps(engine?.getFps() ?? 0, settings.showFps);

  if (rebuild && (previousQuality !== settings.quality || previousShadows !== settings.shadows)) buildWorld();
  // Halos lumineux (après le rebuild : le monde recréé part sans halo visible).
  world?.setHalos(settings.halos ? QUALITY_PRESETS[settings.quality].halo : 0);
  // Le menu garde une copie des réglages : sans ça, son prochain changement de
  // contrôle réappliquerait la qualité d'avant une mesure/adaptation automatique.
  menu?.syncSettings(settings, previousQuality !== settings.quality);
}

function leaveWorld(): void {
  inWorld = false;
  window.clearTimeout(autoMeasureTimer);
  window.clearTimeout(resizeTimer);
  measuring = false;
  disconnect();
  for (const fn of teardown) { try { fn(); } catch { /* noop */ } }
  teardown = [];
  menu?.close();
  menu?.dispose();
  menu = null;
  hud?.dispose();
  hud = null;
  self?.char.dispose();
  self = null;
  for (const [, a] of remotes) a.char.dispose();
  remotes.clear();
  bossMesh?.dispose();
  bossRing?.dispose();
  bossLight?.dispose();
  bossTelegraph?.dispose();
  // Matériaux des halos du boss : ils ne sont pas attachés au mesh, on les libère à part.
  for (const m of bossGlowMats) m.dispose(true, true);
  bossGlowMats = [];
  bossEyeHalos = [];
  bossEyeCores = [];
  bossMesh = null; bossRing = null; bossLight = null; bossInfo = null; bossTelegraph = null; telegraphUntil = 0;
  mobSystem?.dispose(); mobSystem = null;
  npcSystem?.dispose(); npcSystem = null;
  catalog = null; myGold = 0; myItems = {}; myQuests = []; lastMobs = []; currentNpcId = null;
  world?.dispose();
  world = null;
  pipeline?.dispose();
  pipeline = null;
  shadows = null;
  input?.dispose(window);
  input = null;
  camera = null;
  sun = null;
  scene?.dispose();
  scene = null;
  engine?.dispose();
  engine = null;
  selfId = null;
  pending = [];
  myHp = 100; myMaxHp = 100; myLevel = 1; myXp = 0; myXpToNext = 100; isDead = false;
  combatLog = [];
  cooldowns.basic = 0; cooldowns.skill = 0; cooldowns.dodge = 0;
  cycleT = 0.28; currentSkyLabel = 'Jour'; bossFlashUntil = 0; hemiLight = null;
  prevTime = performance.now();
  showLaunch();
}

// ---------------------------------------------------------------------------
// Boucle
// ---------------------------------------------------------------------------
function onFrame(): void {
  if (!scene || !engine || !self || !camera || !input || !hud) return;
  const now = performance.now();
  const rawFrameMs = now - prevTime; // durée réelle (non bornée) -> stats et mesure honnêtes
  const dt = Math.min(rawFrameMs / 1000, 0.05);
  prevTime = now;

  // Menu, modale (journal/dialogue), saisie de chat ou joueur à terre : on gèle les entrées.
  const menuOpen = menu?.isOpen ?? false;
  const modalOpen = hud.isModalOpen;
  const chatTyping = document.activeElement?.id === 'hud-chat-input';
  const blocked = menuOpen || isDead || modalOpen || chatTyping;
  const move = blocked ? { x: 0, z: 0 } : input.getMove();
  const moving = Math.hypot(move.x, move.z) > 0.001;

  // Actions d'UI (clavier) : chat, journal, interaction. Jamais pendant une saisie de chat.
  if (chatTyping) input.clearQueuedAbility();
  else {
    if (input.consumeUi('chat')) { if (hud.isChatOpen) hud.closeChat(); else hud.openChat(); }
    if (input.consumeUi('journal')) { if (hud.isJournalOpen) hud.closeModal(); else if (!modalOpen) toggleJournal(); }
    if (input.consumeUi('interact') && !blocked) interactNearest();
  }

  // Compétences : Espace / E / F (clavier) ou boutons tactiles -> intention envoyée au serveur autoritaire.
  const ability = input.consumeAbility();
  if (blocked) input.clearQueuedAbility();
  else if (ability) tryAbility(ability, now);

  hud.setCooldowns({
    basic: Math.max(0, cooldowns.basic - now),
    skill: Math.max(0, cooldowns.skill - now),
    dodge: Math.max(0, cooldowns.dodge - now),
  });

  if (online) {
    if (now - lastSend > 1000 / SEND_HZ) {
      const sendDt = lastSend === 0 ? 1 / SEND_HZ : Math.min((now - lastSend) / 1000, 0.1);
      lastSend = now;
      seq += 1;
      if (moving) {
        predicted = applyMove(predicted, move.x, move.z, sendDt, SPEED_DEFAULT, worldRadius);
        pending.push({ seq, dx: move.x, dz: move.z, dt: sendDt });
        if (pending.length > MAX_PENDING) pending = pending.slice(-MAX_PENDING);
      }
      send({ t: 'input', dx: move.x, dz: move.z, seq });
    }
  } else if (moving) {
    // mode solo local (la reconnexion continue en tâche de fond)
    predicted = applyMove(predicted, move.x, move.z, dt, SPEED_DEFAULT, worldRadius);
  }

  if (moving) {
    const len = Math.hypot(move.x, move.z) || 1;
    self.targetRot = Math.atan2(move.x / len, move.z / len);
  }
  self.targetPos.set(predicted.x, 0, predicted.z);
  smoothActor(self, dt, 14);
  self.char.update(dt, moving, now);

  // Feedback visuel du coup (le personnage est animé après update -> on écrase le bras droit).
  if (now < swingUntil) {
    const t = 1 - (swingUntil - now) / 240; // 0 -> 1
    self.char.armR.rotation.x = -1.5 + t * 2.2;
  }

  const renderTime = interpRenderTime(now);
  for (const [, a] of remotes) {
    if (a.buf) {
      const s = sampleSnapshot(a.buf, renderTime);
      if (s) { a.root.position.set(s.x, 0, s.z); a.targetRot = s.rot; }
    }
    smoothRot(a, dt, 12);
    a.char.update(dt, true, now);
  }

  // caméra
  const target = self.root.position;
  const off = (camera as unknown as { _off: Vector3 })._off;
  camera.position = Vector3.Lerp(camera.position, target.add(off), settings.reducedMotion ? 1 : Math.min(1, dt * 6));
  camera.setTarget(target.add(new Vector3(0, 1.2, 0)));

  // esquive : petit retrait du buste
  self.char.body.rotation.x = now < dodgeUntil ? -0.32 : 0;

  // ambiance
  world?.update(dt, now);
  mobSystem?.update(dt, now);
  npcSystem?.update(dt, now);

  // Bouton contextuel « Parler à X » (PNJ le plus proche), throttlé.
  if (now - lastPromptAt > 150) {
    lastPromptAt = now;
    if (blocked) hud.setInteract(null);
    else {
      const near = nearestNpc();
      if (near) hud.setInteract(COARSE_POINTER ? `Parler à ${near.name}` : `Parler à ${near.name} (T)`, () => openNpc(near.id));
      else hud.setInteract(null);
    }
  }

  // cycle jour/nuit
  if (settings.dayNight) cycleT = (cycleT + dt / DAY_CYCLE_SECONDS) % 1;
  applyTimeOfDay(cycleT);

  // boss : flottement + anneau + impact quand il encaisse
  if (bossMesh?.isEnabled()) {
    bossMesh.position.y = 2.1 + Math.sin(now / 620) * 0.12;
    const impact = now < bossFlashUntil ? 1 - (bossFlashUntil - now) / 140 : 0;
    // pendant le télégraphe il « charge » : léger battement, lisible même de loin
    const charging = now < telegraphUntil ? 0.05 * Math.max(0, Math.sin(now / 55)) : 0;
    bossMesh.scaling.setAll(1 + impact * 0.07 + charging);
    if (bossRing) {
      bossRing.rotation.y = now / 2600;
      bossRing.scaling.setAll(1 + Math.sin(now / 900) * 0.03 + impact * 0.12);
    }
    // Halo + éclat des yeux : discrets au repos, ils montent pendant le télégraphe
    // et flashent à l'impact — lisibles de loin sans pass plein écran.
    const glowBase = settings.halos ? QUALITY_PRESETS[settings.quality].halo : 0;
    const windup = now < telegraphUntil ? 0.35 + 0.3 * Math.max(0, Math.sin(now / 70)) : 0;
    const eyeVis = Math.min(1, glowBase * (0.55 + 0.9 * impact + windup));
    for (const h of bossEyeHalos) h.visibility = eyeVis;
    const coreScale = 1 + impact * 0.9 + (now < telegraphUntil ? 0.25 : 0);
    for (const c of bossEyeCores) { c.visibility = eyeVis; c.scaling.setAll(coreScale); }
  }

  // télégraphe du boss : disque qui se remplit jusqu'à l'impact (animation fluide, pas à 20 Hz)
  if (bossTelegraph?.isEnabled()) {
    const remain = telegraphUntil - now;
    if (remain <= 0) bossTelegraph.setEnabled(false);
    else {
      const progress = 1 - Math.min(1, remain / BOSS_TELEGRAPH_MS);
      bossTelegraph.scaling.setAll(telegraphRadius * (0.92 + 0.08 * progress));
      const mat = bossTelegraph.material as StandardMaterial | null;
      if (mat) mat.alpha = 0.14 + 0.36 * progress;
    }
  }

  if (settings.showFps) hud.setFps(engine.getFps(), true);
  else if (hud) hud.setFps(0, false);

  // Fenêtre glissante des durées de frame sur les 3 dernières secondes (infos du menu).
  frameBuf.push({ t: now, ms: rawFrameMs });
  while (frameBuf.length > 0 && frameBuf[0].t < now - FRAME_WINDOW_MS) frameBuf.shift();

  adaptiveTick(now);
  updateMenuStats();
}

const FRAME_WINDOW_MS = 3000;
const frameBuf: Array<{ t: number; ms: number }> = [];

// ---------------------------------------------------------------------------
// Mesure de performance RÉELLE (bouton du menu) : on échantillonne des durées
// de frame puis on applique la qualité recommandée par ce que la machine fait.
// ---------------------------------------------------------------------------
let measuring = false;
let lastMeasureText = '';
let autoMeasureTimer = 0;
let resizeTimer = 0;
let lastQualityChangeAt = 0;   // dernier changement de palier (manuel, mesure ou adaptatif)
let adaptCheckAt = 0;          // throttle des contrôles adaptatifs
let adaptText = '—';           // dernier relevé affiché dans le menu

/**
 * Qualité adaptative : on surveille le FPS GLISSANT pendant la partie et on
 * allège d'un cran si l'appareil rate son palier (combat chargé, joueurs
 * nombreux, onglet qui revient…). Jamais de remontée automatique.
 */
function adaptiveTick(now: number): void {
  if (!settings.adaptive || !inWorld || measuring || document.hidden) return;
  if (now - adaptCheckAt < 1000) return;       // un contrôle par seconde suffit
  adaptCheckAt = now;
  if (frameBuf.length < 3) return; // la fenêtre de 3 s suffit même à très bas FPS
  const sample = summarizeFrames(frameBuf.map((f) => f.ms));
  adaptText = `${Math.round(sample.avgFps)} fps · p95 ${Math.round(sample.p95Ms)} ms`;
  const next = adaptiveDowngrade({ quality: settings.quality, sample, now, lastChangeAt: lastQualityChangeAt });
  if (!next) return;
  applySettings({ ...settings, quality: next, shadows: next !== 'low', halos: QUALITY_PRESETS[next].halo > 0 });
  hud?.setStatus(`Qualité allégée automatiquement : ${qualityLabel(next).toLowerCase()} (${adaptText}).`, online ? 'online' : 'offline');
  window.clearTimeout(resizeTimer);
  window.setTimeout(() => {
    if (engine) renderPixels = engine.getRenderWidth() * engine.getRenderHeight();
  }, 400);
}
/** Pixels réellement rendus (backbuffer) : base de comparaison après un resize. */
let renderPixels = 0;

function measurePerformance(): void {
  if (measuring) return;
  measuring = true;
  const frameMs: number[] = [];
  let last = performance.now();
  const started = last;

  const step = (): void => {
    const now = performance.now();
    frameMs.push(now - last);
    last = now;
    if (now - started < MEASURE_MS) { requestAnimationFrame(step); return; }

    // La première frame inclut l'attente après le clic : on l'écarte.
    const sample = summarizeFrames(frameMs.slice(1));
    const rec = recommendQuality(sample);
    const detail = describeSample(sample);
    // Un changement de preset change la résolution de rendu : la nouvelle base
    // de comparaison doit être relue après application (sinon on re-mesure en boucle).
    lastMeasureText = `${detail} → ${qualityLabel(rec)}`;
    measuring = false;
    statsTimer = 0; // on force un rafraîchissement immédiat du panneau Infos
    updateMenuStats();

    if (rec !== settings.quality) {
      applySettings({ ...settings, quality: rec, shadows: rec !== 'low', halos: QUALITY_PRESETS[rec].halo > 0 });
      hud?.setStatus(`Qualité adaptée : ${qualityLabel(rec).toLowerCase()} (${detail}).`, online ? 'online' : 'offline');
    } else {
      hud?.setStatus(`Qualité conservée : ${qualityLabel(rec).toLowerCase()} (${detail}).`, online ? 'online' : 'offline');
    }
    window.setTimeout(() => {
      if (engine) renderPixels = engine.getRenderWidth() * engine.getRenderHeight();
    }, 400);
  };
  requestAnimationFrame(step);
}

/** Nom du GPU tel que le navigateur l'expose (utile pour comparer les mesures). */
function gpuLabel(): string {
  try {
    const info = (engine as unknown as { getGlInfo?: () => { renderer?: string } } | null)?.getGlInfo?.();
    const r = info?.renderer ?? '';
    return r ? r.slice(0, 30) : '—';
  } catch {
    return '—';
  }
}

let statsTimer = 0;
function updateMenuStats(): void {
  const now = performance.now();
  if (!menu?.isOpen || now - statsTimer < 400) return;
  statsTimer = now;
  menu.updateStats({
    fps: engine?.getFps() ?? 0,
    p95Ms: frameBuf.length > 1 ? summarizeFrames(frameBuf.map((f) => f.ms)).p95Ms : 0,
    lastMeasure: lastMeasureText,
    combatLog: recentEntries(combatLog, 20).map(formatEntry),
    ping: pingMs,
    online,
    players: remotes.size + (selfId ? 1 : 0),
    x: predicted.x,
    z: predicted.z,
    boss: bossInfo ? bossInfo.name : 'désactivé (quêtes & mobs)',
    quality: settings.quality,
    timeOfDay: currentSkyLabel,
    screen: `${window.innerWidth}×${window.innerHeight} @${Math.round((window.devicePixelRatio || 1) * 100) / 100}`,
    gpu: gpuLabel(),
    adaptive: settings.adaptive ? `actif · ${adaptText}` : 'désactivée',
  });
}

// ---------------------------------------------------------------------------
// Cycle jour/nuit (l'état du ciel est pur : skyStateAt -> on ne fait qu'appliquer)
// ---------------------------------------------------------------------------
function applyTimeOfDay(t: number): void {
  const s = skyStateAt(t);
  currentSkyLabel = s.label;
  world?.applySky(s);
  if (sun) {
    sun.direction.set(s.sunDirection[0], s.sunDirection[1], s.sunDirection[2]);
    sun.intensity = s.sunIntensity;
    sun.diffuse.set(s.sunColor[0], s.sunColor[1], s.sunColor[2]);
  }
  if (hemiLight) {
    hemiLight.intensity = s.hemiIntensity;
    hemiLight.diffuse.set(s.hemiDiffuse[0], s.hemiDiffuse[1], s.hemiDiffuse[2]);
    hemiLight.groundColor.set(s.hemiGround[0], s.hemiGround[1], s.hemiGround[2]);
  }
  if (scene) {
    scene.fogColor.set(s.fogColor[0], s.fogColor[1], s.fogColor[2]);
    scene.clearColor.set(s.fogColor[0] * 0.55, s.fogColor[1] * 0.6, s.fogColor[2] * 0.8, 1);
  }
  // La nuit, on compense la lumière plus faible par le tone mapping : monter
  // l'exposition et baisser un peu le contraste garde les noirs lisibles (terrain,
  // mobs, PNJ) au lieu de l'écran quasi noir qui rendait le jeu injouable.
  if (pipeline) {
    pipeline.imageProcessing.exposure = 1.06 + 0.5 * s.night;
    pipeline.imageProcessing.contrast = 1.14 - 0.14 * s.night;
  }
}

/** Disque au sol annonçant la zone de l'attaque du boss (créé une seule fois). */
function ensureTelegraph(): void {
  if (bossTelegraph || !scene) return;
  const disc = MeshBuilder.CreateDisc('bossTelegraph', { radius: 1, tessellation: 64 }, scene);
  disc.rotation.x = Math.PI / 2;
  disc.isPickable = false;
  // Légèrement au-dessus du sol : le relief bosselé ne doit pas rogner la zone.
  disc.position.y = 0.35;
  const mat = new StandardMaterial('bossTelegraphMat', scene);
  mat.disableLighting = true;
  mat.zOffset = -4; // lisible même en terrain inégal (polygon offset)
  mat.backFaceCulling = false; // visible quel que soit le sens du disque
  mat.diffuseColor = new Color3(0, 0, 0);
  mat.specularColor = new Color3(0, 0, 0);
  mat.emissiveColor = new Color3(1, 0.28, 0.1);
  mat.alpha = 0.14;
  disc.material = mat;
  disc.setEnabled(false);
  bossTelegraph = disc;
}

/** Projette un point du monde à l'écran et y fait apparaître un nombre flottant. */
const identityMatrix = Matrix.Identity();
function spawnWorldFloat(worldPos: Vector3, text: string, kind: 'hit' | 'hurt' | 'crit'): void {
  if (!scene || !camera || !engine || !hud) return;
  const viewport = camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
  const p = Vector3.Project(worldPos, identityMatrix, scene.getTransformMatrix(), viewport);
  hud.spawnFloat(p.x, p.y, text, kind);
}

function smoothActor(a: Actor, dt: number, rate: number): void {
  const k = Math.min(1, dt * rate);
  a.root.position = Vector3.Lerp(a.root.position, a.targetPos, k);
  smoothRot(a, dt, rate);
}
function smoothRot(a: Actor, dt: number, rate: number): void {
  let d = a.targetRot - a.root.rotation.y;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  a.root.rotation.y += d * Math.min(1, dt * rate);
}

// ---------------------------------------------------------------------------
// Réseau : handshake tolérant + reconnexion automatique avec backoff
// ---------------------------------------------------------------------------
function send(msg: ClientToServer): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function connect(): void {
  if (!inWorld) return;
  clearTimeout(retryTimer);
  clearTimeout(handshakeTimer);
  clearInterval(pingTimer);
  if (ws) { try { ws.close(); } catch { /* noop */ } ws = null; }

  online = false;
  hud?.setStatus(attempts === 0 ? 'Connexion au serveur…' : `Reconnexion… (essai ${attempts + 1})`, 'connecting');

  let socket: WebSocket;
  try {
    socket = new WebSocket(resolveWsUrl());
  } catch {
    scheduleRetry('Connexion impossible.');
    return;
  }
  ws = socket;

  handshakeTimer = window.setTimeout(() => {
    if (ws === socket && !online) {
      try { socket.close(); } catch { /* noop */ }
      scheduleRetry('Serveur injoignable.');
    }
  }, HANDSHAKE_TIMEOUT_MS);

  socket.addEventListener('open', () => {
    if (ws !== socket) return;
    send({ t: 'hello', name: selfName });
    pingMs = -1;
  });

  socket.addEventListener('message', (ev) => {
    if (ws !== socket) return;
    onServerMessage(typeof ev.data === 'string' ? ev.data : String(ev.data));
  });

  socket.addEventListener('close', () => {
    if (ws !== socket) return;
    ws = null;
    online = false;
    clearInterval(pingTimer);
    for (const [, a] of remotes) a.char.dispose();
    remotes.clear();
    hud?.setBoss(null);
    bossInfo = null;
    scheduleRetry('Connexion perdue.');
  });

  socket.addEventListener('error', () => { /* 'close' suit toujours */ });
}

function scheduleRetry(reason: string): void {
  if (!inWorld) return;
  const delay = Math.min(1000 * Math.pow(2, Math.min(attempts, 3)), MAX_RETRY_DELAY_MS);
  attempts += 1;
  hud?.setStatus(`${reason} Mode solo — reconnexion dans ${Math.round(delay / 1000)} s (essai ${attempts}).`, 'offline');
  clearTimeout(retryTimer);
  retryTimer = window.setTimeout(() => connect(), delay);
}

function disconnect(): void {
  // Sauvegarde avant déconnexion / fermeture fenètre (beforeunload capte aussi ça).
  savePlayerProgress(selfId ?? 'unknown', myLevel, myXp);
  clearTimeout(retryTimer);
  clearTimeout(handshakeTimer);
  clearInterval(pingTimer);
  const socket = ws;
  ws = null;
  online = false;
  if (socket) { try { socket.close(); } catch { /* noop */ } }
}

function startPing(): void {
  clearInterval(pingTimer);
  pingTimer = window.setInterval(() => {
    if (!online) return;
    lastPingSentAt = performance.now();
    send({ t: 'ping', ts: lastPingSentAt });
  }, PING_INTERVAL_MS);
}
let lastPingSentAt = 0;

function onServerMessage(raw: string): void {
  let msg: ServerToClient;
  try { msg = JSON.parse(raw) as ServerToClient; } catch { return; }
  if (!scene) return;

  switch (msg.t) {
    case 'welcome': {
      clearTimeout(handshakeTimer);
      online = true;
      attempts = 0;
      selfId = msg.id;
      if (msg.worldRadius > 0) worldRadius = msg.worldRadius;
      // Contenu RPG fourni par le serveur (source de vérité unique) + progression perso.
      if (msg.catalog) { catalog = msg.catalog; ensureRpgSystems(); }
      if (msg.me) applyProgress(msg.me);
      if (msg.mobs) { lastMobs = msg.mobs; mobSystem?.sync(msg.mobs); }
      const me = msg.players.find((p) => p.id === selfId);
      if (me) {
        predicted = { x: me.x, z: me.z };
        self?.targetPos.set(me.x, 0, me.z);
        self?.root.position.set(me.x, 0, me.z);
        myHp = me.hp ?? myHp;
        myMaxHp = me.maxHp ?? myMaxHp;
        myLevel = me.level ?? myLevel;
        myXp = me.xp ?? myXp;
        myXpToNext = me.xpToNext ?? myXpToNext;
        hud?.setVitals(myHp, myMaxHp, myLevel, myXp, myXpToNext);
      }
      pending = [];
      for (const p of msg.players) upsertRemote(p);
      const ids = new Set(msg.players.map((p) => p.id));
      for (const [id, a] of remotes) if (!ids.has(id)) { a.char.dispose(); remotes.delete(id); }
      hud?.setStatus(COARSE_POINTER
        ? `En ligne — ${msg.players.length} joueur(s)`
        : `En ligne — ${msg.players.length} joueur(s). ZQSD / flèches pour bouger, Échap pour le menu.`, 'online');
      if (msg.boss) applyBoss(msg.boss);
      startPing();
      break;
    }
    case 'join': upsertRemote(msg.player); break;
    case 'leave': { const a = remotes.get(msg.id); if (a) { a.char.dispose(); remotes.delete(msg.id); } break; }
    case 'state': {
      const now = performance.now();
      let selfAck = -1;
      for (const p of msg.players) {
        if (p.id === selfId) selfAck = p.ackSeq ?? selfAck;
        else upsertRemote(p, now);
      }
      const me = msg.players.find((p) => p.id === selfId);
      if (me) {
        if (selfAck >= 0) {
          const r = reconcile({ x: me.x, z: me.z }, selfAck, pending, SPEED_DEFAULT, worldRadius);
          predicted = r.pos;
          pending = r.pending;
        }
        // PV : le serveur est la seule vérité. Les nombres de dégâts viennent de `damage`.
        const hp = me.hp ?? myHp;
        const maxHp = me.maxHp ?? myMaxHp;
        const level = me.level ?? myLevel;
        const xp = me.xp ?? myXp;
        const xpToNext = me.xpToNext ?? myXpToNext;
        // Mort / réapparition : info autoritaire du serveur.
        const dead = me.dead ?? false;
        if (dead !== isDead) {
          isDead = dead;
          if (!dead) {
            // Réapparu : on recale la prédiction sur la position serveur et on purge l'attente.
            predicted = { x: me.x, z: me.z };
            pending = [];
            self?.root.position.set(me.x, 0, me.z);
            hud?.setStatus('De retour en jeu.', online ? 'online' : 'offline');
          }
        }
        hud?.setDead(dead ? (me.respawnIn ?? 0) : null);
        if (!serverDamageSeen && hp < myHp) {
          spawnWorldFloat(new Vector3(predicted.x, 2.6, predicted.z), `-${Math.round(myHp - hp)}`, 'hurt');
          hud?.flashHurt();
        }
        if (hp !== myHp || maxHp !== myMaxHp || level !== myLevel || xp !== myXp || xpToNext !== myXpToNext) {
          myHp = hp; myMaxHp = maxHp; myLevel = level; myXp = xp; myXpToNext = xpToNext;
          hud?.setVitals(myHp, myMaxHp, myLevel, myXp, myXpToNext);
        }
      }

      const prevBossHp = bossInfo?.hp ?? null;
      applyBoss(msg.boss ?? null);
      // Mobs : le serveur envoie la liste à 10 Hz (absente les ticks impairs).
      if (msg.mobs) { lastMobs = msg.mobs; mobSystem?.sync(msg.mobs); }
      // Repli (serveur sans `damage`) : dégâts déduits du delta de PV, attribués au joueur
      // s'il vient de frapper. Approximatif, mais on ne perd pas le retour visuel.
      if (!serverDamageSeen && prevBossHp !== null && bossInfo && bossInfo.hp < prevBossHp && now - lastAttackAt < 800) {
        spawnWorldFloat(bossPos.add(new Vector3(0, 4.8, 0)), `-${prevBossHp - bossInfo.hp}`, 'hit');
        bossFlashUntil = now + 140;
      }
      break;
    }
    case 'damage': {
      // Le serveur dit QUI frappe QUI, combien, et si c'est un critique : plus d'estimation côté client.
      serverDamageSeen = true;
      const now = performance.now();
      for (const e of msg.events) {
        // Journal de combat : une ligne par coup (HUD + historique du menu).
        const entry: CombatLogEntry = {
          at: Date.now(),
          attacker: actorName(e.attacker),
          target: actorName(e.target),
          amount: e.amount,
          crit: e.crit,
          ability: e.ability,
        };
        combatLog = addEntry(combatLog, entry);
        hud?.pushCombatLine(formatEntry(entry), e.target === selfId ? 'in' : e.crit ? 'crit' : 'out');

        if (e.target === 'boss') {
          spawnWorldFloat(new Vector3(e.x, 5.2, e.z), e.crit ? `${e.amount} CRIT` : `-${e.amount}`, e.crit ? 'crit' : 'hit');
          bossFlashUntil = Math.max(bossFlashUntil, now + (e.crit ? 220 : 140));
        } else if (e.target === selfId) {
          spawnWorldFloat(new Vector3(predicted.x, 2.6, predicted.z), `-${e.amount}`, 'hurt');
          hud?.flashHurt();
        } else if (mobSystem?.positionOf(e.target)) {
          // Coup porté à un mob : nombre flottant au-dessus de lui + flash du modèle.
          const pos = mobSystem.positionOf(e.target)!;
          spawnWorldFloat(pos.add(new Vector3(0, 1.9, 0)), e.crit ? `${e.amount} CRIT` : `-${e.amount}`, e.crit ? 'crit' : 'hit');
          mobSystem.flash(e.target);
        } else {
          // Dégâts subis par un autre joueur : visible au-dessus de sa position autoritaire.
          const other = remotes.get(e.target);
          const pos = other ? other.root.position : new Vector3(e.x, 0, e.z);
          spawnWorldFloat(pos.add(new Vector3(0, 2.6, 0)), `-${e.amount}`, 'hurt');
        }
      }
      break;
    }
    case 'progress': applyProgress(msg.progress); break;
    case 'toast': hud?.toast(msg.kind, msg.text); break;
    case 'chat': hud?.addChat(msg.name, msg.text, msg.from === selfId); break;
    case 'pong': pingMs = Math.max(0, performance.now() - lastPingSentAt); break;
    case 'bossDefeated': {
      const mine = msg.rewards?.find((r) => r.id === selfId);
      // Sauvegarde locale de la progression après une défaite de boss.
      if (mine) {
        savePlayerProgress(selfId ?? 'unknown', mine.level, mine.xp);
      }
      const gain = mine
        ? (mine.leveledUp ? ` Niveau ${mine.level} atteint !` : ` +${mine.xp} XP.`)
        : '';
      const savedTag = mine ? ' Progrès sauvegardé' : '';
      hud?.setStatus(`Boss vaincu ! (tier ${msg.tier})${gain}${savedTag} Un monstre plus fort apparaît…`, 'online');
      break;
    }
  }
}

/** Nom lisible d'un acteur (soi, boss, mob, autre joueur) pour le journal de combat. */
function actorName(id: string): string {
  if (id === selfId) return 'Toi';
  if (id === 'boss') return 'Boss';
  if (lastMobs.some((m) => m.id === id)) return mobName(id);
  return remotes.get(id)?.name ?? id.slice(0, 6);
}

function upsertRemote(p: ServerPlayer, now = performance.now()): void {
  if (p.id === selfId || !scene || !self) return;
  let a = remotes.get(p.id);
  if (!a) {
    const design = parseDesign((p as { design?: string }).design) ?? { ...self.char.design };
    const ch = createCharacter(scene, design, p.id);
    if (shadows) ch.root.getChildMeshes().forEach((m) => shadows?.addShadowCaster(m));
    // Étiquette de nom : on distingue les bots habitants des autres joueurs.
    makeNameplate(ch.root, p.bot ? `🤖 ${p.name}` : p.name, p.bot ? '#7ad0ff' : '#ffd24d');
    a = { root: ch.root, char: ch, targetPos: ch.root.position.clone(), targetRot: 0, name: p.name, buf: [] };
    remotes.set(p.id, a);
  }
  a.name = p.name;
  if (a.buf) pushSnapshot(a.buf, { time: now, x: p.x, z: p.z, rot: p.rot });
}

/** Étiquette de nom lisible au-dessus d'un personnage distant (bot = teinte distincte). */
function makeNameplate(root: TransformNode, text: string, color: string): void {
  if (!scene) return;
  const tex = new DynamicTexture(`nameplate_${text}`, { width: 256, height: 64 }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 256, 64);
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 7;
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.strokeText(text, 128, 34);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 34);
  tex.update();
  tex.hasAlpha = true;
  const mat = new StandardMaterial(`nameplateMat_${text}`, scene);
  mat.diffuseTexture = tex;
  mat.emissiveTexture = tex;
  mat.opacityTexture = tex;
  mat.emissiveColor = Color3.White();
  mat.diffuseColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  const plane = MeshBuilder.CreatePlane(`nameplate_${text}`, { width: 1.9, height: 0.48 }, scene);
  plane.parent = root;
  plane.position.y = 2.55;
  plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
  plane.material = mat;
  plane.isPickable = false;
  plane.applyFog = false;
}

// ---------------------------------------------------------------------------
// Combat (client léger : intention + feedback ; dégâts et PV = serveur)
// ---------------------------------------------------------------------------
function tryAbility(id: AbilityId, now: number): void {
  if (now < cooldowns[id]) return;
  const ability = ABILITIES[id];

  // L'esquive ne cible personne ; les attaques exigent une portée (mob le plus proche ou boss).
  if (id !== 'dodge') {
    const near = mobSystem?.nearest(predicted.x, predicted.z) ?? null;
    const mobReach = ability.range + 0.9 + (id === 'skill' ? (ability.aoe ?? 0) : 0);
    const bossReach = bossInfo
      ? Math.hypot(predicted.x - bossPos.x, predicted.z - bossPos.z) <= ability.range + bossRange + 0.5
      : false;
    if (!(near && near.dist <= mobReach) && !bossReach) {
      hud?.setStatus(`Trop loin pour ${id === 'skill' ? 'la compétence' : 'frapper'} — approche-toi d'un ennemi.`, online ? 'online' : 'offline');
      swingUntil = now + 160; // retour visuel même hors de portée
      return;
    }
    // Oriente le personnage vers la cible visée (retour visuel).
    if (near && near.dist <= mobReach && self) self.targetRot = Math.atan2(near.x - predicted.x, near.z - predicted.z);
  }

  send({ t: 'attack', ability: id });
  cooldowns[id] = now + ability.cooldownMs;
  swingUntil = now + (id === 'skill' ? 320 : 240);
  if (id === 'dodge') dodgeUntil = now + (ability.iframesMs ?? 450);
  else lastAttackAt = now;
}

// ---------------------------------------------------------------------------
// RPG : quêtes, PNJ, sac, chat (les données viennent du serveur autoritaire)
// ---------------------------------------------------------------------------
function groundY(x: number, z: number): number {
  return terrainHeight(x, z, 1337, worldRadius);
}

function ensureRpgSystems(): void {
  if (!scene) return;
  if (!mobSystem) mobSystem = createMobSystem(scene, groundY, shadows);
  if (!npcSystem && catalog) npcSystem = createNpcSystem(scene, catalog.npcs, groundY, shadows);
}

function resetRpgSystems(): void {
  mobSystem?.dispose(); mobSystem = null;
  npcSystem?.dispose(); npcSystem = null;
}

function questDef(id: string) { return catalog?.quests.find((q) => q.id === id); }
function itemDef(id: string) { return catalog?.items.find((i) => i.id === id); }
function npcDef(id: string) { return catalog?.npcs.find((n) => n.id === id); }

function objectiveHave(state: QuestStateView, index: number, target: string, kind: 'kill' | 'collect' | 'deliver'): number {
  if (kind === 'kill') return Math.max(0, state.progress[index] ?? 0);
  return Math.max(0, myItems[target] ?? 0);
}

function rewardText(def: { rewards: { xp: number; gold: number; items?: Array<{ id: string; count: number }> } }): string {
  const parts = [`${def.rewards.xp} XP`, `${def.rewards.gold} or`];
  for (const it of def.rewards.items ?? []) parts.push(`${itemDef(it.id)?.name ?? it.id} ×${it.count}`);
  return parts.join(' · ');
}

/** Vue d'une quête (active avec état, ou simplement proposée). */
function questViewFrom(def: NonNullable<ReturnType<typeof questDef>>, state?: QuestStateView): QuestFullView {
  const objectives = def.objectives.map((o, i) => ({
    label: o.label,
    have: state
      ? Math.min(o.count, objectiveHave(state, i, o.target, o.kind))
      : Math.min(o.count, o.kind === 'kill' ? 0 : (myItems[o.target] ?? 0)),
    need: o.count,
  }));
  return {
    id: def.id,
    title: def.title,
    summary: def.summary,
    giverName: npcDef(def.giver)?.name ?? def.giver,
    turnInName: npcDef(def.turnIn)?.name ?? def.turnIn,
    objectives,
    rewards: rewardText(def),
    ready: state !== undefined && state.completedAt === undefined && objectives.every((o) => o.have >= o.need),
  };
}

function journalView(): JournalView {
  const active = myQuests.filter((q) => q.completedAt === undefined)
    .map((q) => { const d = questDef(q.id); return d ? questViewFrom(d, q) : null; })
    .filter((v): v is QuestFullView => v !== null);
  const completed = myQuests.filter((q) => q.completedAt !== undefined)
    .map((q) => { const d = questDef(q.id); return d ? questViewFrom(d, q) : null; })
    .filter((v): v is QuestFullView => v !== null);
  const items = Object.entries(myItems)
    .filter(([, count]) => count > 0)
    .map(([id, count]) => {
      const d = itemDef(id);
      return { id, name: d?.name ?? id, icon: d?.icon ?? '•', description: d?.description ?? '', count, usable: id === 'potion-soin' };
    });
  return { gold: myGold, active, completed, items };
}

function npcDialogView(npcId: string): NpcDialogView | null {
  const npc = npcDef(npcId);
  if (!npc) return null;
  const activeStates = myQuests.filter((q) => q.completedAt === undefined);
  const views = activeStates
    .map((q) => { const d = questDef(q.id); return d ? { def: d, view: questViewFrom(d, q) } : null; })
    .filter((v): v is { def: NonNullable<ReturnType<typeof questDef>>; view: QuestFullView } => v !== null);
  const turnIns = views.filter((v) => v.def.turnIn === npcId && v.view.ready).map((v) => v.view);
  const inProgress = views.filter((v) => (v.def.giver === npcId || v.def.turnIn === npcId) && !(v.def.turnIn === npcId && v.view.ready)).map((v) => v.view);
  const offers = (catalog?.quests ?? [])
    .filter((d) => d.giver === npcId
      && !myQuests.some((q) => q.id === d.id)
      && (d.requires ?? []).every((r) => myQuests.some((q) => q.id === r && q.completedAt !== undefined))
      && (d.minLevel ?? 1) <= myLevel)
    .map((d) => questViewFrom(d));
  const shop = (catalog?.shops.find((s) => s.npc === npcId)?.items ?? []).map((e) => ({
    item: e.item,
    name: itemDef(e.item)?.name ?? e.item,
    description: itemDef(e.item)?.description ?? '',
    price: e.price,
    canAfford: myGold >= e.price,
  }));
  return {
    npc: { id: npc.id, name: npc.name, role: npc.role },
    greeting: npc.greeting,
    offers, turnIns, inProgress, shop,
  };
}

function updateQuestUi(): void {
  hud?.setGold(myGold);
  const tracked: TrackedQuest[] = [];
  for (const q of myQuests) {
    if (q.completedAt !== undefined) continue;
    const def = questDef(q.id);
    if (!def) continue;
    const view = questViewFrom(def, q);
    tracked.push({ id: view.id, title: view.title, lines: view.objectives.map((o) => `${o.label} ${o.have}/${o.need}`), ready: view.ready });
  }
  hud?.setQuestTracker(tracked);

  if (!catalog) return;
  const markers: Record<string, MarkerState> = {};
  for (const npc of catalog.npcs) {
    const turnIn = myQuests.some((q) => {
      if (q.completedAt !== undefined) return false;
      const d = questDef(q.id);
      if (!d) return false;
      return d.turnIn === npc.id && questViewFrom(d, q).ready;
    });
    const offer = catalog.quests.some((d) => d.giver === npc.id
      && !myQuests.some((q) => q.id === d.id)
      && (d.requires ?? []).every((r) => myQuests.some((q) => q.id === r && q.completedAt !== undefined))
      && (d.minLevel ?? 1) <= myLevel);
    markers[npc.id] = turnIn ? 'turnin' : offer ? 'available' : 'none';
  }
  npcSystem?.setMarkers(markers);
}

function applyProgress(progress: PlayerProgress): void {
  myGold = progress.gold;
  myItems = progress.items;
  myQuests = progress.quests;
  updateQuestUi();
  if (hud?.isJournalOpen) hud.refreshJournal(journalView());
  if (hud?.isNpcOpen && currentNpcId) {
    const view = npcDialogView(currentNpcId);
    if (view) hud.refreshNpcDialog(view);
  }
}

function nearestNpc(): { id: string; name: string } | null {
  if (!catalog) return null;
  let best: { id: string; name: string; dist: number } | null = null;
  for (const n of catalog.npcs) {
    const d = Math.hypot(n.x - predicted.x, n.z - predicted.z);
    if (!best || d < best.dist) best = { id: n.id, name: n.name, dist: d };
  }
  return best && best.dist <= 4 ? { id: best.id, name: best.name } : null;
}

function openNpc(npcId: string): void {
  const view = npcDialogView(npcId);
  if (!view || !hud) return;
  currentNpcId = npcId;
  hud.openNpcDialog(view, {
    onAccept: (id) => send({ t: 'quest', action: 'accept', id, npc: npcId }),
    onTurnIn: (id) => send({ t: 'quest', action: 'turnin', id, npc: npcId }),
    onBuy: (item) => send({ t: 'shop', action: 'buy', item, npc: npcId }),
  });
}

function interactNearest(): void {
  const near = nearestNpc();
  if (near) openNpc(near.id);
  else hud?.toast('info', 'Aucun habitant à portée.');
}

function toggleJournal(): void {
  if (!hud) return;
  if (hud.isJournalOpen) { hud.closeModal(); return; }
  if (hud.isNpcOpen) hud.closeModal();
  hud.openJournal(journalView(), {
    onAbandon: (id) => send({ t: 'quest', action: 'abandon', id }),
    onUse: (item) => send({ t: 'use', item }),
  });
}

function mobName(id: string): string {
  const mob = lastMobs.find((m) => m.id === id);
  if (!mob) return 'Monstre';
  return catalog?.mobs.find((m) => m.type === mob.type)?.name ?? 'Monstre';
}


// ---------------------------------------------------------------------------
// BOSS (rendu client ; la vérité reste serveur)
// ---------------------------------------------------------------------------
function applyBoss(b: ServerBoss | null): void {
  if (!scene) return;
  if (!b || b.hp <= 0) {
    bossInfo = null;
    bossMesh?.setEnabled(false);
    bossRing?.setEnabled(false);
    bossLight?.setEnabled(false);
    hud?.setBoss(null);
    bossTelegraph?.setEnabled(false);
    return;
  }
  bossInfo = { name: b.name, hp: b.hp, maxHp: b.maxHp, level: b.level, tier: b.tier, marker: b.marker };
  bossPos.set(b.x, 0, b.z);
  bossRange = b.range > 0 ? b.range : bossRange;

  // Télégraphe : le serveur annonce le coup 650 ms avant l'impact, zone figée sur la cible.
  const windupMs = b.state === 'windup' ? (b.windupIn ?? 0) : 0;
  if (windupMs > 0) {
    ensureTelegraph();
    telegraphUntil = performance.now() + windupMs;
    telegraphRadius = b.windupRadius && b.windupRadius > 0 ? b.windupRadius : bossRange + 0.6;
    const tx = typeof b.windupX === 'number' ? b.windupX : b.x;
    const tz = typeof b.windupZ === 'number' ? b.windupZ : b.z;
    if (bossTelegraph) {
      bossTelegraph.setEnabled(true);
      bossTelegraph.position.set(tx, 0.35, tz);
    }
  } else {
    bossTelegraph?.setEnabled(false);
  }

  if (!bossMesh) {
    const body = MeshBuilder.CreateCapsule('boss', { height: 4.2, radius: 1.15, tessellation: 18 }, scene);
    const mat = new PBRMaterial('bossMat', scene);
    mat.albedoColor = new Color3(0.28, 0.07, 0.1);
    mat.roughness = 0.62;
    mat.emissiveColor = new Color3(0.12, 0.015, 0.02);
    body.material = mat;
    bossMesh = body;

    // piques qui DÉPASSENT du corps -> silhouette menaçante lisible de loin
    const spikeMat = new PBRMaterial('bossSpikeMat', scene);
    spikeMat.albedoColor = new Color3(0.12, 0.05, 0.06);
    spikeMat.roughness = 0.8;
    for (let i = 0; i < 9; i++) {
      const spike = MeshBuilder.CreateCylinder(`bossSpike${i}`, { height: 1.3, diameterTop: 0, diameterBottom: 0.42, tessellation: 5 }, scene);
      spike.parent = body;
      const a = (i / 9) * Math.PI * 2;
      const y = 0.5 + (i % 3) * 0.55;
      spike.position.set(Math.cos(a) * 1.25, y, Math.sin(a) * 1.25);
      spike.rotation.z = -Math.cos(a) * 1.2;
      spike.rotation.x = Math.sin(a) * 1.2;
      spike.material = spikeMat;
    }
    // yeux lumineux : sphère émissive + halo + éclat additifs (remplacent le GlowLayer)
    const eyeMat = new PBRMaterial('bossEyeMat', scene);
    eyeMat.albedoColor = new Color3(1, 0.35, 0.2);
    eyeMat.emissiveColor = new Color3(1, 0.3, 0.15);
    eyeMat.roughness = 1;
    // Halo rougeoyant (comme l'œil) + éclat blanc plus petit au centre.
    const eyeHaloMat = glowMaterial(scene, 'bossEyeHalo', [255, 138, 78], [255, 60, 24, 0]);
    const eyeCoreMat = glowMaterial(scene, 'bossEyeCore', [255, 248, 226], [255, 160, 70, 0]);
    bossGlowMats.push(eyeHaloMat, eyeCoreMat);
    for (const sx of [-1, 1]) {
      const eye = MeshBuilder.CreateSphere(`bossEye${sx}`, { diameter: 0.34, segments: 8 }, scene);
      eye.parent = body;
      eye.position.set(sx * 0.4, 0.85, 1.2);
      eye.material = eyeMat;

      const halo = MeshBuilder.CreatePlane(`bossEyeHalo${sx}`, { size: 1.25 }, scene);
      halo.parent = body;
      halo.position.set(sx * 0.4, 0.85, 1.34);
      halo.billboardMode = 7;
      halo.material = eyeHaloMat;
      halo.isPickable = false;
      halo.applyFog = false;
      halo.visibility = 0; // réglé chaque frame (preset + télégraphe + impact)
      bossEyeHalos.push(halo);

      const core = MeshBuilder.CreatePlane(`bossEyeCore${sx}`, { size: 0.42 }, scene);
      core.parent = body;
      core.position.set(sx * 0.4, 0.85, 1.4);
      core.billboardMode = 7;
      core.material = eyeCoreMat;
      core.isPickable = false;
      core.applyFog = false;
      core.visibility = 0;
      bossEyeCores.push(core);
    }

    // anneau au sol : marqueur lisible sans couleur seule
    const ring = MeshBuilder.CreateTorus('bossRing', { diameter: 7.5, thickness: 0.18, tessellation: 40 }, scene);
    const ringMat = new PBRMaterial('bossRingMat', scene);
    ringMat.albedoColor = new Color3(0.9, 0.2, 0.2);
    ringMat.emissiveColor = new Color3(0.8, 0.12, 0.12);
    ringMat.roughness = 1;
    ring.material = ringMat;
    ring.isPickable = false;
    bossRing = ring;

    bossLight = new PointLight('bossLight', new Vector3(0, 3, 0), scene);
    bossLight.diffuse = new Color3(1, 0.35, 0.3);
    bossLight.intensity = 1.1;
    bossLight.range = 20;

    if (shadows) shadows.addShadowCaster(body);
  }

  bossMesh.setEnabled(true);
  bossMesh.position.set(bossPos.x, 2.1, bossPos.z);
  bossRing?.setEnabled(true);
  if (bossRing) bossRing.position.set(bossPos.x, 0.1, bossPos.z);
  if (bossLight) { bossLight.setEnabled(true); bossLight.position.set(bossPos.x, 3, bossPos.z); }
  if (bossInfo) hud?.setBoss({ ...bossInfo, windupIn: windupMs, windup: windupMs > 0 });
}

// ---------------------------------------------------------------------------
// PWA / plein écran
// ---------------------------------------------------------------------------
function toggleFullscreen(): void {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => undefined);
  else document.exitFullscreen?.().catch(() => undefined);
}

window.addEventListener('beforeunload', () => { disconnect(); engine?.dispose(); });

showLaunch();
