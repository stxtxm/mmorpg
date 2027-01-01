// MMORPG Web 3D — monde type WoW stylisé + personnages + PWA + sync serveur autoritaire.
// LANCEMENT (écran + slots + design) -> monde procédural WoW -> sync + perf -> menu en jeu.
// Vérifié tsc + build (pas de rendu visuel ici).

// Imports PROFONDS uniquement (jamais le barrel '@babylonjs/core') : le tree-shaking en dépend.
// Convention + test : docs/ARCHITECTURE.md, tests/bundle-imports.test.ts.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline';

import { InputManager } from './input';
import type { CollectionLogView } from './protocol';
import { Hud, forgeSlot, homeSheetEntries, pickPotion, untilReset, type BountyCardView, type HomeSheetView, type JournalView, type MapData, type MapLive, type NpcDialogView, type NpcLabelView, type QuestFullView, type TrackedQuest } from './hud';
import { Launch } from './launch';
import { Menu } from './menu';
import { summarizeFrames, recommendQuality, describeSample, qualityLabel, shouldRemeasure, adaptiveDowngrade, MEASURE_MS } from './perf';
import { addEntry, formatEntry, recentEntries, type CombatLogEntry } from './combatlog';
import { buildWoWWorld, type World } from './world';
import { cameraOffsetFor } from './camera';
import { addContactShadow, createMobSystem, createNpcSystem, type MobSystem, type NpcSystem, type MarkerState } from './entities';
import {
  createCharacter, parseDesign, designForAdventurer, resolveArchetype,
  type Character, type CharacterDesign, type CharacterAction,
} from './character';
import { createBossRenderer, type BossRenderer } from './boss';
import { createVfxSystem, type VfxSystem } from './vfx';
import { QUALITY_PRESETS, hardwareScaling, hasSavedSettings, loadSettings, saveSettings, sanitizeSettings, type GameSettings, loadPlayerProgress, savePlayerProgress } from './settings';
import { ABILITIES, type AbilityId } from './combat';
import { skyStateAt, DAY_CYCLE_SECONDS } from './daynight';
import {
  DAMAGE_ABILITIES_V2, MOB_STATES_V2,
  type ClientToServer, type DamageEvent, type GameCatalog, type MobView, type NpcView, type PlayerProgress, type QuestStateView,
  type SelfV2, type ServerBoss, type ServerPlayer, type ServerToClient,
} from './protocol';
import {
  applyMove, reconcile, pushSnapshot, sampleSnapshot, interpRenderTime, type PendingInput, type Snapshot,
  clockOffset, integrateMove, pushSample, quantizeIntent, reconcileIntents, shouldSendIntent,
  INTERP_DELAY_V2_MS, SNAP_DISTANCE, type ClockSample, type IntentEntry,
} from './net/sync';
import { lockedAtFrom } from './zones';
import { SHORTCUT_PREFIX, nearestShortcut } from './shortcuts';
import { registerSW } from 'virtual:pwa-register';
import { installChunkReload } from './chunk-reload';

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
installChunkReload();

const WORLD_RADIUS_DEFAULT = 100;
const SPEED_DEFAULT = 6;
const SEND_HZ = 30;
const MAX_PENDING = 120;
const HANDSHAKE_TIMEOUT_MS = 20_000; // cold start Durable Object + réseau mobile : peut dépasser 1,5 s
const MAX_RETRY_DELAY_MS = 8_000;
// 1 Hz, même direction tenue (v2 : aucun `input` ne part alors) : sur Cloudflare, chaque message
// entrant recharge le budget CPU du Durable Object. Ne pas descendre sous 1 Hz.
const PING_INTERVAL_MS = 1_000;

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
    void enterWorld(res.design, res.name, res.token);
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
  dead?: boolean;
  moving?: boolean;
  lastX?: number;
  lastZ?: number;
  actionType?: Exclude<CharacterAction, 'idle' | 'walk' | 'dead'>;
  actionStart?: number;
  actionUntil?: number;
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
let bossRenderer: BossRenderer | null = null;
let vfxSystem: VfxSystem | null = null;
let teardown: Array<() => void> = [];

let self: Actor | null = null;
let inWorld = false;
const remotes = new Map<string, Actor>();
const pendingRemotes = new Map<string, ServerPlayer>();

let worldRadius = WORLD_RADIUS_DEFAULT;
let selfId: string | null = null;
let selfName = '';
/** Jeton du personnage joué (emplacement de l'écran de lancement) : envoyé dans `hello`. */
let selfToken = '';

// sync state
let online = false;
let ws: WebSocket | null = null;
let seq = 0;
let lastSend = 0;
let lastInputMoving = false;
let predicted = { x: 0, z: 0 };
let pending: PendingInput[] = [];
// Protocole v2 (welcome.v = 2) : intention envoyée au changement, snapshots `s` par zone d'intérêt.
let protoV2 = false;
/** Dernière intention ENVOYÉE (celle que le serveur intègre) et historique pour la réconciliation. */
let sentIntent = { x: 0, z: 0 };
let intents: IntentEntry[] = [];
/** Instant (horloge client) jusqu'auquel `predicted` est intégrée. */
let predictedAt = 0;
/** Horloge client − horloge serveur (minimum glissant), et horodatage du dernier snapshot reçu. */
let clockSamples: ClockSample[] = [];
let clockDelta = 0;
let lastTs = 0;
/** Ce que les snapshots ont annoncé dans la zone d'intérêt (champs lents + dernier état). */
const playersV2 = new Map<string, ServerPlayer>();
const mobsV2 = new Map<string, MobView>();
let prevTime = performance.now();
let pingMs = -1;
let attempts = 0;
let retryTimer = 0;
let handshakeTimer = 0;
let pingTimer = 0;

// boss
let bossInfo: { name: string; hp: number; maxHp: number; level: number; tier: number; marker: string } | null = null;
let bossPos = new Vector3(0, 0, 0);
let bossRange = 3.5;

// combat (le serveur reste autoritaire : on ne fait qu'envoyer l'intention)
const cooldowns: Record<AbilityId, number> = { basic: 0, skill: 0, dodge: 0 };
let bossFlashUntil = 0;
let lastAttackAt = 0;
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
/** Dernière progression reçue : équipement, contrats du jour, délai de potion (heures serveur). */
let myProgress: PlayerProgress | null = null;
let myClog: CollectionLogView | null = null;
let lastMobs: MobView[] = [];
let currentNpcId: string | null = null;
/** Rencontre itinérante active du joueur (PNJ temporaire hors catalogue statique). */
let myEncounter: NpcView | null = null;
let lastPromptAt = 0;
/** Marqueurs de quête des PNJ (! / ?), recalculés avec la progression et réutilisés par les étiquettes. */
let npcMarkers: Record<string, MarkerState> = {};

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
async function enterWorld(design: CharacterDesign, name: string, token: string): Promise<void> {
  inWorld = true;
  selfName = name;
  selfToken = token;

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
  // Pas de ScenePerformancePriority.Intermediate : il pose alwaysSelectAsActiveMesh sur chaque
  // mesh créé, donc plus aucun frustum culling. On n'en garde que les effets utiles, plus les
  // deux autres pickings (le client n'en fait aucun).
  scene.autoClear = false;
  scene.skipPointerMovePicking = true;
  scene.skipPointerDownPicking = true;
  scene.skipPointerUpPicking = true;
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = settings.reducedMotion ? 0.0035 : 0.0055;
  scene.fogColor = new Color3(0.55, 0.68, 0.82);

  input = new InputManager(window);
  hud = new Hud(hudMount, input, {
    onFullscreen: toggleFullscreen,
    onMenu: () => menu?.toggle(),
    onJournal: () => toggleJournal(),
    onMap: () => toggleMap(),
    onPotion: () => drinkPotion(),
    // Waypoint : id factice dans le message `use` existant (aucun changement de protocole).
    onWaypoint: (zoneId) => send({ t: 'use', item: `waypoint:${zoneId}` }),
    onHome: () => toggleHome(),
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
    onLeaderboardRequest: () => send({ t: 'leaderboard' }),
    onHome: () => { menu?.close(); toggleHome(); },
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
  // Écrits UNE fois (valeurs de jour) : chaque écriture fait relire tous les meshes à tous les
  // matériaux. La nuit se compense par les intensités de lumière (daynight.ts).
  pipeline.imageProcessing.contrast = 1.09;
  pipeline.imageProcessing.exposure = 1.05;
  pipeline.imageProcessing.vignetteWeight = 1.6;
  pipeline.imageProcessing.vignetteStretch = 0.4;
  pipeline.imageProcessing.vignetteColor = new Color4(0, 0, 0, 0);

  // personnage + systèmes VFX/boss
  const char = createCharacter(scene, design, name);
  self = { root: char.root, char, targetPos: new Vector3(0, 0, 0), targetRot: 0, name };
  addContactShadow(scene, char.root, 1.3);
  predicted = { x: 0, z: 0 };
  vfxSystem = createVfxSystem(scene);
  bossRenderer = createBossRenderer(scene);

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
  );

  // Le preset par défaut n'est qu'une estimation (cœurs / pixels) : on la confirme par une mesure
  // réelle, sauf si une qualité a déjà été choisie (menu ou mesure d'une session précédente).
  // Lue avant applySettings, qui enregistre. Le bouton du menu refait la mesure à la demande.
  autoMeasureIn = hasSavedSettings() ? 0 : 30;
  applySettings(settings, false);
  renderPixels = engine.getRenderWidth() * engine.getRenderHeight();
  lastQualityChangeAt = performance.now(); // laisse le monde se stabiliser avant d'adapter
  adaptCheckAt = 0;
  adaptText = '—';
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
    shadows.blurKernel = 14;
    shadows.bias = 0.0012;
    shadows.normalBias = 0.02;
    // Bornes Z serrées sur les casters : sans elles, la précision de profondeur de l'ESM noircissait
    // les murs (essai G de l'audit visuel).
    sun.autoCalcShadowZBounds = true;
  }

  world = buildWoWWorld(scene, {
    radius: worldRadius,
    reducedMotion: settings.reducedMotion,
    lowPerf: settings.quality === 'low',
    shadows: shadows ?? undefined,
    quality: settings.quality,
  });

  // Ombres portées : décor (world.ts) et joueur local seulement ; les autres entités ont une ombre
  // de contact (addContactShadow).
  if (shadows) self?.root.getChildMeshes().forEach((m) => shadows?.addShadowCaster(m));

  // Entités RPG (recréées avec le monde : elles dépendent du terrain).
  ensureRpgSystems();
  if (catalog) {
    updateQuestUi();
    if (lastMobs.length > 0) mobSystem?.sync(lastMobs);
  }
}

function cameraOffset(): Vector3 {
  // Plongée fonction du zoom (camera.ts) : horizon visible de près, plus de sol en reculant.
  const o = cameraOffsetFor(settings.cameraDistance, window.innerWidth / Math.max(1, window.innerHeight));
  return new Vector3(0, o.y, o.z);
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
  autoMeasureIn = 0;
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
  bossRenderer?.dispose();
  bossRenderer = null;
  vfxSystem?.dispose();
  vfxSystem = null;
  bossInfo = null;
  mobSystem?.dispose(); mobSystem = null;
  npcSystem?.dispose(); npcSystem = null;
  catalog = null; myGold = 0; myItems = {}; myQuests = []; myProgress = null; myClog = null; lastMobs = []; currentNpcId = null; myEncounter = null; npcMarkers = {};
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
  resetV2(false);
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
    if (input.consumeUi('map')) toggleMap();
    if (input.consumeUi('home')) { if (hud.isHomeOpen) hud.closeModal(); else if (!modalOpen) toggleHome(); }
    if (hud.isMapOpen && now - lastMapPaint > 200) { lastMapPaint = now; hud.refreshMap(mapLive()); }
    if (input.consumeUi('interact') && !blocked) interactNearest();
    if (input.consumeUi('potion') && !blocked) drinkPotion();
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
  hud.setPotion(potionCount(), potionWaitMs(), catalog?.potionCooldownMs ?? 0);
  // Bouton « Foyer » contextuel : proposé seulement dans l'enceinte du village.
  hud.setHomeAvailable(Math.hypot(predicted.x, predicted.z) <= (catalog?.village.safeRadius ?? 16));

  if (online && protoV2) {
    // v2 : l'intention quantifiée ne part qu'à son changement (10 fois/s au plus, arrêt immédiat) ;
    // la prédiction applique la dernière intention envoyée, comme le serveur.
    const want = quantizeIntent(move.x, move.z);
    if (shouldSendIntent(sentIntent, want, now, lastSend)) {
      advancePrediction(now);
      sentIntent = want;
      lastSend = now;
      seq += 1;
      intents.push({ seq, dx: want.x, dz: want.z, t0: now });
      if (intents.length > MAX_PENDING) intents.shift();
      send({ t: 'input', dx: want.x, dz: want.z, seq });
    }
    advancePrediction(now);
  } else if (online) {
    // compat v1 : à supprimer quand plus aucun serveur v1 n'est déployé
    if ((moving || lastInputMoving) && now - lastSend > 1000 / SEND_HZ) {
      const sendDt = lastSend === 0 ? 1 / SEND_HZ : Math.min((now - lastSend) / 1000, 0.1);
      lastSend = now;
      seq += 1;
      if (moving) {
        predicted = applyMove(predicted, move.x, move.z, sendDt, SPEED_DEFAULT, worldRadius, (x, z) => isLockedAtFrom(predicted.x, predicted.z, x, z));
        pending.push({ seq, dx: move.x, dz: move.z, dt: sendDt });
        if (pending.length > MAX_PENDING) pending = pending.slice(-MAX_PENDING);
      }
      send({ t: 'input', dx: move.x, dz: move.z, seq });
      lastInputMoving = moving;
    }
  } else if (moving) {
    // mode solo local (la reconnexion continue en tâche de fond)
    predicted = applyMove(predicted, move.x, move.z, dt, SPEED_DEFAULT, worldRadius, (x, z) => isLockedAtFrom(predicted.x, predicted.z, x, z));
  }

  // v2 : le personnage suit l'intention envoyée (ce que le serveur applique), pas l'entrée brute.
  const heading = online && protoV2 ? sentIntent : move;
  const walking = Math.hypot(heading.x, heading.z) > 0.001;
  if (walking) self.targetRot = Math.atan2(heading.x, heading.z);
  self.targetPos.set(predicted.x, groundY(predicted.x, predicted.z), predicted.z);
  smoothActor(self, dt, 14);
  self.dead = isDead;
  self.moving = walking;
  updateActorAnim(self, dt, now);

  // v2 : échantillons horodatés par le serveur, rendus 150 ms en arrière et sans extrapolation
  // (une entité absente d'un snapshot n'a pas bougé).
  const v2 = online && protoV2;
  const renderTime = v2 ? now - clockDelta - INTERP_DELAY_V2_MS : interpRenderTime(now);
  spawnPendingRemote();
  for (const [, a] of remotes) {
    if (a.buf) {
      const s = sampleSnapshot(a.buf, renderTime, v2 ? 0 : undefined);
      if (s) {
        const moveD = a.lastX !== undefined && a.lastZ !== undefined ? Math.hypot(s.x - a.lastX, s.z - a.lastZ) : 0;
        a.moving = dt > 0 ? (moveD / dt) > 0.25 : false;
        a.lastX = s.x;
        a.lastZ = s.z;
        a.root.position.set(s.x, groundY(s.x, s.z), s.z);
        a.targetRot = s.rot;
      }
    }
    smoothRot(a, dt, 12);
    updateActorAnim(a, dt, now);
  }

  // caméra
  const target = self.root.position;
  const off = (camera as unknown as { _off: Vector3 })._off;
  camera.position = Vector3.Lerp(camera.position, target.add(off), settings.reducedMotion ? 1 : Math.min(1, dt * 6));
  camera.setTarget(target.add(new Vector3(0, 1.25, 0)));

  // étiquettes de PNJ : projetées en 2D au-dessus du canvas, jamais cachées par les maisons
  updateNpcLabels();

  // ambiance
  world?.update(dt, now);
  mobSystem?.update(dt, now);
  // Mesure automatique 30 images après l'apparition des monstres et des joueurs : pendant les
  // apparitions et la compilation des shaders, elle concluait « basse » sur toute machine.
  if (autoMeasureIn > 0 && lastMobs.length > 0 && !mobSystem?.spawning() && pendingRemotes.size === 0 && --autoMeasureIn === 0) measurePerformance();
  npcSystem?.update(dt, now, self.root.position.x, self.root.position.z);
  vfxSystem?.update(now, settings.reducedMotion, self.root.position);

  // Bouton contextuel « Parler à X » (PNJ le plus proche), throttlé.
  if (now - lastPromptAt > 150) {
    lastPromptAt = now;
    if (blocked) hud.setInteract(null);
    else {
      const near = nearestNpc();
      const sc = near ? null : nearestShortcut(predicted.x, predicted.z);
      if (near) hud.setInteract(COARSE_POINTER ? `Parler à ${near.name}` : `Parler à ${near.name} (T)`, () => openNpc(near.id));
      else if (sc) hud.setInteract(COARSE_POINTER ? 'Franchir le passage' : 'Franchir le passage (T)', () => send({ t: 'use', item: `${SHORTCUT_PREFIX}${sc.shortcut.id}` }));
      else hud.setInteract(null);
    }
  }

  // cycle jour/nuit
  if (settings.dayNight) cycleT = (cycleT + dt / DAY_CYCLE_SECONDS) % 1;
  applyTimeOfDay(cycleT);

  // boss : animation articulée, halos et télégraphe
  bossRenderer?.update(now, settings.halos ? QUALITY_PRESETS[settings.quality].halo : 0, bossFlashUntil);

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
let autoMeasureIn = 0;         // images restantes avant la mesure automatique (0 : aucune prévue)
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
  hud?.toast('info', `Qualité graphique : ${qualityLabel(next).toLowerCase()}`);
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
    const rec = recommendQuality(sample, settings.quality);
    const detail = describeSample(sample);
    // Un changement de preset change la résolution de rendu : la nouvelle base
    // de comparaison doit être relue après application (sinon on re-mesure en boucle).
    lastMeasureText = `${detail} → ${qualityLabel(rec)}`;
    measuring = false;
    statsTimer = 0; // on force un rafraîchissement immédiat du panneau Infos
    updateMenuStats();

    if (rec !== settings.quality) {
      applySettings({ ...settings, quality: rec, shadows: rec !== 'low', halos: QUALITY_PRESETS[rec].halo > 0 });
      hud?.toast('info', `Qualité graphique : ${qualityLabel(rec).toLowerCase()}`);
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
}

function updateActorAnim(a: Actor, dt: number, now: number): void {
  if (a.dead) {
    a.char.update(dt, { moving: false, action: 'dead' }, now);
    return;
  }
  if (a.actionType && a.actionStart !== undefined && a.actionUntil !== undefined && now < a.actionUntil) {
    const dur = Math.max(1, a.actionUntil - a.actionStart);
    const progress = Math.max(0, Math.min(1, (now - a.actionStart) / dur));
    a.char.update(dt, { moving: Boolean(a.moving), action: a.actionType, actionProgress: progress }, now);
    return;
  }
  a.char.update(dt, Boolean(a.moving), now);
}

function triggerActorAction(
  a: Actor,
  type: Exclude<CharacterAction, 'idle' | 'walk' | 'dead'>,
  durationMs: number,
  now: number,
): void {
  a.actionType = type;
  a.actionStart = now;
  a.actionUntil = now + durationMs;
}

/** Projette un point du monde à l'écran et y fait apparaître un nombre flottant. */
const identityMatrix = Matrix.Identity();
function spawnWorldFloat(worldPos: Vector3, text: string, kind: 'hit' | 'hurt' | 'crit'): void {
  if (!scene || !camera || !engine || !hud) return;
  // Taille CSS du canvas, pas celle du tampon de rendu (réduit en qualité basse) : le HUD place en pixels CSS.
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const viewport = camera.viewport.toGlobal(w, h);
  const p = Vector3.Project(worldPos, identityMatrix, scene.getTransformMatrix(), viewport);
  // Hors champ ou derrière la caméra (profondeur hors de 0..1) : rien à afficher.
  if (p.z < 0 || p.z > 1 || p.x < 0 || p.x > w || p.y < 0 || p.y > h) return;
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
    send({ t: 'hello', name: selfName, token: selfToken, v: 2 });
    pingMs = -1;
  });

  socket.addEventListener('message', (ev) => {
    if (ws !== socket) return;
    onServerMessage(typeof ev.data === 'string' ? ev.data : String(ev.data));
  });

  socket.addEventListener('close', (ev) => {
    if (ws !== socket) return;
    ws = null;
    online = false;
    lastInputMoving = false;
    clearInterval(pingTimer);
    for (const [, a] of remotes) a.char.dispose();
    remotes.clear();
    pendingRemotes.clear();
    hud?.setBoss(null);
    bossInfo = null;
    // 4001 : ce personnage vient de se connecter ailleurs. Se reconnecter tout seul
    // éjecterait l'autre fenêtre à son tour, sans fin.
    if (ev.code === 4001) {
      hud?.setStatus('Connecté ailleurs', 'offline');
      hud?.toast('danger', 'Ce personnage joue dans une autre fenêtre. Menu : « Se reconnecter au serveur » pour reprendre ici.');
      return;
    }
    scheduleRetry('Connexion perdue.');
  });

  socket.addEventListener('error', () => { /* 'close' suit toujours */ });
}

function scheduleRetry(reason: string): void {
  if (!inWorld) return;
  const delay = Math.min(1000 * Math.pow(2, Math.min(attempts, 3)), MAX_RETRY_DELAY_MS);
  attempts += 1;
  hud?.setStatus(`Hors ligne — essai ${attempts} dans ${Math.round(delay / 1000)} s`, 'offline');
  if (attempts === 1) hud?.toast('danger', `${reason} Mode solo, reconnexion automatique.`);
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
      lastInputMoving = false;
      selfId = msg.id;
      // Le serveur a accepté le protocole v2 ; sinon (ancien serveur) on reste sur le chemin v1.
      resetV2(msg.v === 2);
      // Premier échantillon d'horloge (délai de potion, contrats) avant le premier snapshot.
      if (msg.serverTime) clockDelta = clockOffset(clockSamples, performance.now(), msg.serverTime);
      if (msg.worldRadius > 0 && msg.worldRadius !== worldRadius) {
        worldRadius = msg.worldRadius;
      }
      // Contenu RPG fourni par le serveur (source de vérité unique) + progression perso.
      if (msg.catalog) { catalog = msg.catalog; ensureRpgSystems(); }
      if (msg.me) applyProgress(msg.me);
      if (msg.clog) { myClog = msg.clog; applyClog(); }
      if (msg.mobs) { lastMobs = msg.mobs; mobSystem?.sync(msg.mobs); }
      const me = msg.players.find((p) => p.id === selfId);
      if (me) {
        const y0 = groundY(me.x, me.z);
        predicted = { x: me.x, z: me.z };
        self?.targetPos.set(me.x, y0, me.z);
        self?.root.position.set(me.x, y0, me.z);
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
      for (const id of pendingRemotes.keys()) if (!ids.has(id)) pendingRemotes.delete(id);
      const count = msg.online ?? msg.players.length;
      hud?.setStatus(`En ligne — ${count} joueur(s)`, 'online');
      if (!COARSE_POINTER) hud?.toast('info', 'ZQSD / flèches pour bouger, Échap pour le menu.'); // la pastille ne dit que la connexion
      if (msg.boss) applyBoss(msg.boss);
      startPing();
      break;
    }
    case 'join': upsertRemote(msg.player); break;
    case 'leave': removeRemote(msg.id); break;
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
          const r = reconcile({ x: me.x, z: me.z }, selfAck, pending, SPEED_DEFAULT, worldRadius, (x, z) => isLockedAtFrom(me.x, me.z, x, z));
          predicted = r.pos;
          pending = r.pending;
        }
        applySelfState(me);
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
    case 'damage': showDamage(msg.events); break;
    case 's': {
      const now = performance.now();
      clockDelta = clockOffset(clockSamples, now, msg.ts);
      lastTs = msg.ts;
      for (const [id, name, level, maxHp, bot] of msg.pn ?? []) {
        playersV2.set(id, { x: 0, z: 0, rot: 0, hp: maxHp, ...playersV2.get(id), id, name, level, maxHp, bot: bot === 1 });
      }
      // Dégâts avant les états, comme en v1 : la cible d'un coup fatal est encore affichée.
      if (msg.d) {
        showDamage(msg.d.map(([attacker, target, amount, crit, ability, x, z]) => (
          { attacker, target, amount, crit: crit === 1, ability: DAMAGE_ABILITIES_V2[ability] ?? 'basic', x, z })));
      }
      for (const [id, x, z, rot, hp] of msg.p ?? []) {
        const p = playersV2.get(id);
        if (!p) continue;
        p.x = x;
        p.z = z;
        // Tuple court [id, x, z] : seule la position a changé.
        if (rot !== undefined && hp !== undefined) { p.rot = rot; p.hp = hp; p.dead = hp <= 0; }
        upsertRemote(p, msg.ts);
      }
      for (const id of msg.pg ?? []) { playersV2.delete(id); removeRemote(id); }

      for (const [id, type, level, maxHp] of msg.mn ?? []) {
        mobsV2.set(id, { x: 0, z: 0, hp: maxHp, state: 'idle', ...mobsV2.get(id), id, type, level, maxHp });
      }
      for (const [id, x, z, hp, state] of msg.m ?? []) {
        const m = mobsV2.get(id);
        if (!m) continue;
        m.x = x;
        m.z = z;
        if (hp !== undefined && state !== undefined) { m.hp = hp; m.state = MOB_STATES_V2[state] ?? 'idle'; }
      }
      for (const id of msg.mg ?? []) {
        // Sorti du champ sans être mort : masqué tout de suite (absent de `sync`, il jouerait sa mort).
        if ((mobsV2.get(id)?.hp ?? 0) > 0) mobSystem?.hide(id);
        mobsV2.delete(id);
      }
      if (msg.mn || msg.m || msg.mg) {
        lastMobs = [...mobsV2.values()];
        mobSystem?.sync(lastMobs);
      }

      if (msg.cl) { myClog = msg.cl; applyClog(); }
      if (msg.me) applySelfV2(msg.me, now);
      if (msg.boss !== undefined) applyBoss(msg.boss);
      break;
    }
    case 'leaderboard': menu?.setLeaderboard(msg.entries, msg.online); break;
    case 'progress': applyProgress(msg.progress); break;
    case 'toast': {
      hud?.toast(msg.kind, msg.text);
      if (msg.kind === 'level' && self) {
        vfxSystem?.spawnLevelUp(self.root.position.x, self.root.position.y, self.root.position.z);
      }
      break;
    }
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
      hud?.toast('level', `Boss vaincu ! (tier ${msg.tier})${gain}${savedTag} Un monstre plus fort apparaît…`);
      break;
    }
  }
}

/** PV, niveau, mort et réapparition du joueur : le serveur est la seule vérité (`state` v1 ou bloc `me` v2). */
function applySelfState(me: ServerPlayer): void {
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
      self?.root.position.set(me.x, groundY(me.x, me.z), me.z);
      hud?.toast('info', 'De retour en jeu.');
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

/** v2 : avance la position prédite jusqu'à `now` avec la dernière intention envoyée. */
function advancePrediction(now: number): void {
  // Au-delà de 250 ms (onglet en arrière-plan), le prochain bloc `me` recale la position.
  predicted = integrateMove(predicted, sentIntent.x, sentIntent.z, Math.min(now - predictedAt, 250), SPEED_DEFAULT, worldRadius, isLockedAtFrom);
  predictedAt = now;
}

/** v2 : bloc `me` d'un snapshot — position autoritaire, entrée accusée et durée déjà appliquée par le serveur. */
function applySelfV2(me: SelfV2, now: number): void {
  const [x, z, ackSeq, ackMs, hp, maxHp, level, xp, xpToNext, , respawnIn] = me;
  const dead = hp <= 0;
  // Mort ou réapparition : le serveur a remis la direction à zéro. Historique vidé ; si une
  // touche est encore tenue, l'image suivante renvoie une entrée.
  if (dead !== isDead) { intents = []; sentIntent = { x: 0, z: 0 }; }
  advancePrediction(now);
  const r = reconcileIntents({ x, z }, ackSeq, ackMs, intents, now, SPEED_DEFAULT, worldRadius, isLockedAtFrom);
  intents = r.history;
  // Écart trop grand pour être lissé (réapparition) : l'affichage est recalé d'un coup.
  if (Math.hypot(r.pos.x - predicted.x, r.pos.z - predicted.z) > SNAP_DISTANCE) {
    self?.root.position.set(r.pos.x, groundY(r.pos.x, r.pos.z), r.pos.z);
  }
  predicted = r.pos;
  applySelfState({ id: selfId ?? '', name: selfName, x: r.pos.x, z: r.pos.z, rot: 0, hp, maxHp, level, xp, xpToNext, dead, respawnIn });
}

/** (Ré)initialise l'état du protocole v2 à chaque `welcome` : rien de l'ancienne session ne vaut plus. */
function resetV2(enabled: boolean): void {
  // Les acteurs distants d'une session v2 portent des échantillons en heure serveur : la session
  // suivante (v2 : ré-annoncés par les snapshots ; v1 : heure client) repart sans eux.
  if (protoV2) { for (const id of [...remotes.keys()]) removeRemote(id); pendingRemotes.clear(); }
  protoV2 = enabled;
  sentIntent = { x: 0, z: 0 };
  intents = [];
  predictedAt = performance.now();
  lastSend = 0;
  clockSamples = [];
  playersV2.clear();
  mobsV2.clear();
  if (!enabled) return;
  // Le monde arrive par les snapshots : les monstres connus sont masqués en attendant d'être ré-annoncés.
  for (const m of lastMobs) mobSystem?.hide(m.id);
  lastMobs = [];
  serverDamageSeen = true; // un serveur v2 envoie toujours les dégâts (`d`)
}

/** Affiche des dégâts décidés par le serveur (`damage` v1 ou champ `d` v2) : journal, nombres flottants, animations. */
function showDamage(events: DamageEvent[]): void {
  // Le serveur dit QUI frappe QUI, combien, et si c'est un critique : plus d'estimation côté client.
  serverDamageSeen = true;
  const now = performance.now();
  for (const e of events) {
    // Journal de combat : une ligne par coup (HUD + historique du menu).
    const entry: CombatLogEntry = {
      at: Date.now(),
      attacker: actorName(e.attacker),
      target: actorName(e.target),
      amount: e.amount,
      crit: e.crit,
      ability: e.ability,
    };
    const mine = e.attacker === selfId || e.target === selfId; // seuls les coups du joueur, pas ceux de tout le serveur
    if (mine) combatLog = addEntry(combatLog, entry);
    if (mine) hud?.pushCombatLine(formatEntry(entry), e.target === selfId ? 'in' : e.crit ? 'crit' : 'out');

    if (e.attacker === 'mob' || e.ability === 'mob') {
      mobSystem?.triggerAttack(e.attacker);
    } else {
      const att = remotes.get(e.attacker);
      if (att && (e.ability === 'basic' || e.ability === 'skill')) {
        const dx = e.x - att.root.position.x, dz = e.z - att.root.position.z;
        if (Math.hypot(dx, dz) > 0.1) att.targetRot = Math.atan2(dx, dz);
        const dur = e.ability === 'skill' ? 420 : 280;
        triggerActorAction(att, e.ability === 'skill' ? 'skill' : 'attack', dur, now);
        vfxSystem?.spawnSlash(
          att.root.position.x,
          att.root.position.y,
          att.root.position.z,
          att.targetRot,
          resolveArchetype(att.char.design),
          e.ability === 'skill',
        );
      }
    }

    if (e.target === 'boss') {
      spawnWorldFloat(new Vector3(e.x, 5.2, e.z), e.crit ? `${e.amount} CRIT` : `-${e.amount}`, e.crit ? 'crit' : 'hit');
      bossFlashUntil = Math.max(bossFlashUntil, now + (e.crit ? 220 : 140));
      vfxSystem?.spawnHit(e.x, groundY(e.x, e.z) + 1.4, e.z, e.crit);
    } else if (e.target === selfId) {
      spawnWorldFloat(new Vector3(predicted.x, groundY(predicted.x, predicted.z) + 2.6, predicted.z), `-${e.amount}`, 'hurt');
      hud?.flashHurt();
      if (self && !isDead) triggerActorAction(self, 'hurt', 220, now);
      vfxSystem?.spawnHit(predicted.x, groundY(predicted.x, predicted.z), predicted.z, e.crit);
    } else if (mobSystem?.positionOf(e.target)) {
      // Coup porté à un mob : nombre flottant au-dessus de lui + flash du modèle + étincelles + recul visuel.
      const pos = mobSystem.positionOf(e.target)!;
      spawnWorldFloat(pos.add(new Vector3(0, 1.9, 0)), e.crit ? `${e.amount} CRIT` : `-${e.amount}`, e.crit ? 'crit' : 'hit');
      mobSystem.flash(e.target);
      const kx = pos.x - predicted.x;
      const kz = pos.z - predicted.z;
      const kd = Math.hypot(kx, kz) || 1;
      mobSystem.kick(e.target, kx / kd, kz / kd);
      vfxSystem?.spawnHit(pos.x, pos.y, pos.z, e.crit);
    } else {
      // Dégâts subis par un autre joueur : visible au-dessus de sa position autoritaire.
      const other = remotes.get(e.target);
      const pos = other ? other.root.position : new Vector3(e.x, groundY(e.x, e.z), e.z);
      if (other && !other.dead) triggerActorAction(other, 'hurt', 220, now);
      spawnWorldFloat(pos.add(new Vector3(0, 2.6, 0)), `-${e.amount}`, 'hurt');
      vfxSystem?.spawnHit(pos.x, pos.y, pos.z, e.crit);
    }
  }
}

/** Nom lisible d'un acteur (soi, boss, mob, autre joueur) pour le journal de combat. */
function actorName(id: string): string {
  if (id === selfId) return 'Toi';
  if (id === 'boss') return 'Boss';
  if (lastMobs.some((m) => m.id === id)) return mobName(id);
  return remotes.get(id)?.name ?? playersV2.get(id)?.name ?? id.slice(0, 6);
}

function upsertRemote(p: ServerPlayer, now = performance.now()): void {
  if (p.id === selfId || !scene || !self) return;
  const a = remotes.get(p.id);
  if (!a) {
    pendingRemotes.set(p.id, p);
    return;
  }
  a.name = p.name;
  a.dead = Boolean(p.dead);
  // v2 : `now` est l'horodatage serveur du snapshot, et un silence vaut « n'a pas bougé ».
  if (a.buf) (protoV2 ? pushSample : pushSnapshot)(a.buf, { time: now, x: p.x, z: p.z, rot: p.rot });
}

function removeRemote(id: string): void {
  pendingRemotes.delete(id);
  const a = remotes.get(id);
  if (a) { a.char.dispose(); remotes.delete(id); }
}

function spawnPendingRemote(): void {
  if (!scene || !self || pendingRemotes.size === 0) return;
  const next = pendingRemotes.entries().next();
  if (next.done) return;
  const [id, p] = next.value;
  pendingRemotes.delete(id);
  if (p.id === selfId || remotes.has(p.id)) return;

  const rawDesign = (p as { design?: string }).design;
  const design = rawDesign ? parseDesign(rawDesign) : designForAdventurer(p.name || p.id);
  const ch = createCharacter(scene, design, p.id);
  addContactShadow(scene, ch.root, 1.3);
  ch.root.position.set(p.x, groundY(p.x, p.z), p.z);
  makeNameplate(ch.root, p.bot ? `🤖 ${p.name}` : p.name, p.bot ? '#7ad0ff' : '#ffd24d');
  const actor: Actor = {
    root: ch.root,
    char: ch,
    targetPos: ch.root.position.clone(),
    targetRot: p.rot ?? 0,
    name: p.name,
    buf: [],
    dead: Boolean(p.dead),
    lastX: p.x,
    lastZ: p.z,
  };
  remotes.set(p.id, actor);
  if (actor.buf) pushSnapshot(actor.buf, { time: protoV2 ? lastTs : performance.now(), x: p.x, z: p.z, rot: p.rot });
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
  const plane = CreatePlane(`nameplate_${text}`, { width: 1.9, height: 0.48 }, scene);
  plane.parent = root;
  plane.position.y = 2.74;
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

  // L'esquive ne cible personne ; les attaques exigent une cible à portée (monstre ou boss).
  // Cible : le monstre en combat le plus proche, sinon le plus proche ; la compétence frappe
  // autour de LUI. Le serveur décide : sans cible valide, il applique la même règle.
  let target: MobView | undefined;
  if (id !== 'dodge') {
    const mobReach = ability.range + 0.9;
    const distTo = (m: MobView): number => Math.hypot(m.x - predicted.x, m.z - predicted.z);
    const inReach = lastMobs.filter((m) => m.state !== 'dead' && distTo(m) <= mobReach).sort((a, b) => distTo(a) - distTo(b));
    target = inReach.find((m) => m.state === 'chase') ?? inReach[0];
    const bossReach = bossInfo
      ? Math.hypot(predicted.x - bossPos.x, predicted.z - bossPos.z) <= ability.range + bossRange + 0.5
      : false;
    if (!target && !bossReach) {
      hud?.toast('info', `Trop loin pour ${id === 'skill' ? 'la compétence' : 'frapper'} — approche-toi d'un ennemi.`);
      if (self) {
        triggerActorAction(self, id === 'skill' ? 'skill' : 'attack', 240, now);
        vfxSystem?.spawnSlash(
          self.root.position.x,
          self.root.position.y,
          self.root.position.z,
          self.targetRot,
          resolveArchetype(self.char.design),
          id === 'skill',
        );
      }
      return;
    }
    // Oriente le personnage vers la cible visée (retour visuel).
    if (target && self) self.targetRot = Math.atan2(target.x - predicted.x, target.z - predicted.z);
  }

  send({ t: 'attack', ability: id, target: target?.id });
  cooldowns[id] = now + ability.cooldownMs;
  if (self) {
    const arch = resolveArchetype(self.char.design);
    if (id === 'dodge') {
      triggerActorAction(self, 'dodge', ability.iframesMs ?? 450, now);
      vfxSystem?.spawnDodge(self.root.position.x, self.root.position.y, self.root.position.z);
    } else {
      const dur = id === 'skill' ? 420 : 280;
      triggerActorAction(self, id === 'skill' ? 'skill' : 'attack', dur, now);
      vfxSystem?.spawnSlash(
        self.root.position.x,
        self.root.position.y,
        self.root.position.z,
        self.targetRot,
        arch,
        id === 'skill',
      );
      lastAttackAt = now;
    }
  }
}

// ---------------------------------------------------------------------------
// RPG : quêtes, PNJ, sac, chat (les données viennent du serveur autoritaire)
// ---------------------------------------------------------------------------
function groundY(x: number, z: number): number {
  // Le sol tel qu'il est maillé (et les planchers) : les pieds ne s'enfoncent pas entre deux sommets.
  return world ? world.heightAt(x, z) : 0;
}

function ensureRpgSystems(): void {
  if (!scene) return;
  if (!mobSystem) mobSystem = createMobSystem(scene, groundY);
  if (!npcSystem && catalog) {
    npcSystem = createNpcSystem(scene, catalog.npcs, groundY);
    npcSystem.setTransient(myEncounter);
  }
}

function resetRpgSystems(): void {
  mobSystem?.dispose(); mobSystem = null;
  npcSystem?.dispose(); npcSystem = null;
}

function questDef(id: string) { return catalog?.quests.find((q) => q.id === id) ?? catalog?.dailies?.find((q) => q.id === id); }
function itemDef(id: string) { return catalog?.items.find((i) => i.id === id); }
function npcDef(id: string) {
  return catalog?.npcs.find((n) => n.id === id) ?? (myEncounter?.id === id ? myEncounter : undefined);
}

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
    // Un objectif « remettre » n'est atteint qu'une fois la quête rendue : l'objet en sac ne le coche pas.
    objectives: objectives.map((o, i) => (def.objectives[i].kind === 'deliver' && state?.completedAt === undefined ? { ...o, have: 0 } : o)),
    rewards: rewardText(def),
    ready: state !== undefined && state.completedAt === undefined && objectives.every((o) => o.have >= o.need),
    note: def.maxLevel ? `${catalog?.zones.find((z) => z.id === def.zone)?.name ?? def.zone} · jusqu'au niveau ${def.maxLevel}` : undefined,
  };
}

function applyClog(): void { self?.char.setMedallion(myClog?.medallion === true); if (hud?.isJournalOpen) hud.refreshJournal(journalView()); }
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
      return { id, name: d?.name ?? id, icon: d?.icon ?? '•', description: d?.description ?? '', count, usable: (d?.heal ?? 0) > 0 || d?.recall === true };
    });
  const herbarium = catalog?.garden ? {
    found: myProgress?.garden?.herbarium.length ?? 0,
    entries: catalog.garden.map((s) => ({
      name: itemDef(s.flower)?.name ?? s.name,
      icon: itemDef(s.flower)?.icon ?? '🌱',
      found: (myProgress?.garden?.herbarium ?? []).includes(s.id),
    })),
  } : undefined;
  return { gold: myGold, active, completed, items, clog: myClog, bounty: bountyCard(), herbarium, catalog: catalog ? { zones: catalog.zones, mobs: catalog.mobs, items: catalog.items, npcs: catalog.npcs } : undefined };
}

function bountyCard(): BountyCardView | null {
  const b = myProgress?.bounty;
  return b ? { ...b, waitS: Math.max(0, Math.ceil(((b.readyAt ?? 0) - serverNow()) / 1000)) } : null;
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
  // Tout marchand rachète ce qui a un prix de revente.
  const sell = shop.length === 0 ? [] : Object.entries(myItems).flatMap(([id, count]) => {
    const d = itemDef(id);
    return count > 0 && d?.sell ? [{ item: id, name: d.name, icon: d.icon, count, price: d.sell }] : [];
  });
  const gear = catalog?.gear?.npc === npcId ? catalog.gear : undefined;
  const forge = gear && (['weapon', 'armor'] as const).map((slot) =>
    forgeSlot(slot, gear[slot], myProgress?.gear?.[slot] ?? 0, myLevel, myGold, myItems, (id) => itemDef(id)?.name ?? id));
  const daily = (catalog?.dailies ?? []).filter((d) => d.giver === npcId);
  const contracts = daily.length === 0 ? undefined : {
    offers: daily.filter((d) => myProgress?.dailies?.includes(d.id)).map((d) => questViewFrom(d)),
    resetIn: untilReset((myProgress?.dailyResetAt ?? 0) - serverNow()),
  };
  const garden = catalog?.garden && npcId === 'npc-jardiniere' ? (() => {
    const g = myProgress?.garden ?? { plot: null, unlocked: ['prairie'], herbarium: [], lastHarvestDay: null };
    const today = dayIndexNow();
    const seedName = (id: string) => itemDef(catalog!.garden!.find((s) => s.id === id)?.flower ?? '')?.name ?? id;
    const plotName = g.plot
      ? `${seedName(g.plot.seed)} · ${g.plot.day >= today ? 'pousse encore' : 'prête à récolter'}`
      : (g.lastHarvestDay === today ? 'vide · récolte déjà faite aujourd\'hui' : 'vide');
    const ready = !!g.plot && g.plot.day < today;
    const now = serverNow();
    return {
      plot: plotName, ready,
      resetIn: untilReset(Math.ceil(now / 86_400_000) * 86_400_000 - now),
      herbarium: g.herbarium.length,
      seeds: catalog!.garden!.map((s) => {
        const unlocked = g.unlocked.includes(s.id);
        const planted = g.plot?.seed === s.id;
        const basket = s.basket.map((b) => ({ name: itemDef(b.id)?.name ?? b.id, have: myItems[b.id] ?? 0, need: b.count }));
        return {
          id: s.id, name: s.name, seed: s.seed, icon: itemDef(s.flower)?.icon ?? '🌱',
          price: s.price, unlocked, planted, ready: planted && ready,
          have: myItems[s.seed] ?? 0,
          canBuy: unlocked && s.price > 0 && myGold >= s.price,
          canPlant: unlocked && !g.plot && (myItems[s.seed] ?? 0) > 0,
          canUnlock: !unlocked && basket.length > 0 && basket.every((b) => b.have >= b.need),
          basket,
        };
      }),
    };
  })() : undefined;
  return {
    npc: { id: npc.id, name: npc.name, role: npc.role },
    greeting: npc.greeting,
    offers, turnIns, inProgress, shop, sell, forge, contracts, garden,
    bounty: npcId === 'npc-chasseur' ? bountyCard() : undefined,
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
    let turnIn = myQuests.some((q) => {
      if (q.completedAt !== undefined) return false;
      const d = questDef(q.id);
      if (!d) return false;
      return d.turnIn === npc.id && questViewFrom(d, q).ready;
    });
    let offer = catalog.quests.some((d) => d.giver === npc.id
      && !myQuests.some((q) => q.id === d.id)
      && (d.requires ?? []).every((r) => myQuests.some((q) => q.id === r && q.completedAt !== undefined))
      && (d.minLevel ?? 1) <= myLevel)
      || (catalog.dailies ?? []).some((d) => d.giver === npc.id && (myProgress?.dailies ?? []).includes(d.id));
    const bounty = npc.id === 'npc-chasseur' ? bountyCard() : null;
    if (bounty?.ready) turnIn = true;
    else if (bounty && !bounty.accepted && bounty.waitS === 0) offer = true;
    markers[npc.id] = turnIn ? 'turnin' : offer ? 'available' : 'none';
  }
  if (myEncounter) markers[myEncounter.id] = 'available';
  npcMarkers = markers;
  npcSystem?.setMarkers(markers);
}

/**
 * Projette les PNJ proches à l'écran pour dessiner leurs étiquettes dans le HUD (au-dessus du décor).
 * Une étiquette reste visible même si le corps du PNJ est masqué par une maison ou un rocher.
 */
function updateNpcLabels(): void {
  if (!scene || !camera || !hud || !catalog || !self) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (w <= 0 || h <= 0) return;
  const viewport = camera.viewport.toGlobal(w, h);
  const matrix = scene.getTransformMatrix();
  const labels: NpcLabelView[] = [];
  const visible = myEncounter ? [...catalog.npcs, myEncounter] : catalog.npcs;
  for (const npc of visible) {
    const d = Math.hypot(npc.x - predicted.x, npc.z - predicted.z);
    if (d > 34) continue;
    const p = Vector3.Project(new Vector3(npc.x, groundY(npc.x, npc.z) + 3.05, npc.z), identityMatrix, matrix, viewport);
    if (p.z < 0 || p.z > 1 || p.x < -40 || p.x > w + 40 || p.y < -40 || p.y > h + 40) continue;
    labels.push({
      id: npc.id, name: npc.name, role: npc.role,
      marker: npcMarkers[npc.id] ?? 'none',
      near: d <= 4,
      x: p.x, y: p.y,
    });
  }
  hud.setNpcLabels(labels);
}

/** Zones accessibles (exploration) : reçues du serveur, bloquent la prédiction comme le serveur. */
let unlockedZoneIds: string[] | null = null;
/** Blocage de zone orienté départ : jamais bloqué dans sa zone courante (cf. zones.ts). */
const isLockedAtFrom = (fromX: number, fromZ: number, x: number, z: number): boolean =>
  unlockedZoneIds && catalog ? lockedAtFrom(catalog.zones, unlockedZoneIds, fromX, fromZ)(x, z) : false;

function applyProgress(progress: PlayerProgress): void {
  myProgress = progress;
  if (progress.unlocked) unlockedZoneIds = progress.unlocked;
  myGold = progress.gold;
  myItems = progress.items;
  myQuests = progress.quests;
  myEncounter = progress.encounter ?? null;
  npcSystem?.setTransient(myEncounter);
  updateQuestUi();
  if (hud?.isJournalOpen) hud.refreshJournal(journalView());
  if (hud?.isHomeOpen) { const v = homeSheetView(); if (v) hud.refreshHome(v); }
  if (hud?.isNpcOpen && currentNpcId) {
    const view = npcDialogView(currentNpcId);
    if (view) hud.refreshNpcDialog(view);
  }
}

function nearestNpc(): { id: string; name: string } | null {
  if (!catalog) return null;
  let best: { id: string; name: string; dist: number } | null = null;
  for (const n of myEncounter ? [...catalog.npcs, myEncounter] : catalog.npcs) {
    const d = Math.hypot(n.x - predicted.x, n.z - predicted.z);
    if (!best || d < best.dist) best = { id: n.id, name: n.name, dist: d };
  }
  return best && best.dist <= 4 ? { id: best.id, name: best.name } : null;
}

function openNpc(npcId: string): void {
  const view = npcDialogView(npcId);
  if (!view || !hud) return;
  currentNpcId = npcId;
  if (myEncounter?.id === npcId) send({ t: 'encounter', id: npcId });
  hud.openNpcDialog(view, {
    onAccept: (id) => send({ t: 'quest', action: 'accept', id, npc: npcId }),
    onTurnIn: (id) => send({ t: 'quest', action: 'turnin', id, npc: npcId }),
    onBuy: (item) => send({ t: 'shop', action: 'buy', item, npc: npcId }),
    onSell: (item, count) => send({ t: 'shop', action: 'sell', item, count, npc: npcId }),
    onUpgrade: (slot) => send({ t: 'shop', action: 'upgrade', slot }),
    onBounty: (action) => send({ t: 'bounty', action }),
    onPlant: (seed) => send({ t: 'shop', action: 'plant', seed, npc: npcId }),
    onHarvest: () => send({ t: 'shop', action: 'harvest', npc: npcId }),
    onUnlock: (seed) => send({ t: 'shop', action: 'unlock-seed', seed, npc: npcId }),
  });
}

/** Heure serveur estimée (ms) : horloge client moins le décalage suivi (welcome, puis chaque snapshot v2). */
const serverNow = (): number => performance.now() - clockDelta;
const dayIndexNow = (): number => Math.floor(serverNow() / 86_400_000);
const potionWaitMs = (): number => Math.max(0, (myProgress?.potionReadyAt ?? 0) - serverNow());
function potionCount(): number {
  let n = 0;
  for (const id in myItems) if (itemDef(id)?.heal) n += myItems[id];
  return n;
}

/** Potion rapide (touche R ou bouton) : rien ne part sans potion ni pendant le délai, le bouton grisé le dit. */
function drinkPotion(): void {
  const heals: Record<string, number> = {};
  for (const i of catalog?.items ?? []) if (i.heal) heals[i.id] = i.heal;
  const item = pickPotion(myItems, heals, myMaxHp - myHp);
  if (item && potionWaitMs() === 0) send({ t: 'use', item });
}

function interactNearest(): void {
  const near = nearestNpc();
  if (near) { openNpc(near.id); return; }
  const sc = nearestShortcut(predicted.x, predicted.z);
  if (sc) { send({ t: 'use', item: `${SHORTCUT_PREFIX}${sc.shortcut.id}` }); return; }
  hud?.toast('info', 'Aucun habitant ni passage à portée.');
}

let lastMapPaint = 0;

/** Données statiques de la carte (zones, avant-postes, village) depuis le catalogue serveur. */
function mapData(): MapData | null {
  if (!catalog) return null;
  const cat = catalog;
  return {
    zones: cat.zones,
    npcs: cat.npcs.map((n) => ({
      id: n.id,
      name: n.name,
      x: n.x,
      z: n.z,
      where: n.zone ? `avant-poste · ${cat.zones.find((z) => z.id === n.zone)?.name ?? n.zone}` : 'village',
    })),
    quests: cat.quests
      .filter((q) => q.zone)
      .map((q) => ({ id: q.id, title: q.title, minLevel: q.minLevel ?? 1, zone: q.zone! })),
    safeRadius: cat.village.safeRadius,
    worldRadius,
    unlocked: unlockedZoneIds ?? cat.zones.filter((z) => !z.from).map((z) => z.id),
    // Waypoints ouverts : la zone elle-même explorée à 50 % (journal de collection, déjà envoyé).
    waypoints: cat.zones.filter((z) => (myClog?.exploration[z.id] ?? 0) >= 50).map((z) => z.id),
  };
}

/** Positions vivantes : joueur et monstres vivants (v2 : ceux de la zone d'intérêt, les seuls que le serveur envoie). */
function mapLive(): MapLive {
  return {
    player: { x: predicted.x, z: predicted.z },
    mobs: lastMobs.filter((m) => m.state !== 'dead').map((m) => ({ id: m.id, x: m.x, z: m.z })),
  };
}

function toggleMap(): void {
  if (!hud) return;
  if (hud.isMapOpen) { hud.closeModal(); return; }
  if (hud.isModalOpen) return;
  const data = mapData();
  if (!data) { hud.toast('info', 'Carte indisponible : monde pas encore chargé.'); return; }
  hud.openMap(data, mapLive());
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

/** Feuille du Foyer personnel : catalogue + progression + compteurs de trophées déjà connus. */
function homeSheetView(): HomeSheetView | null {
  const cat = catalog?.home;
  if (!cat) return null;
  const elites = new Set((catalog?.mobs ?? []).filter((m) => m.elite).map((m) => m.type));
  let eliteKills = 0;
  for (const [type, entry] of Object.entries(myClog?.bestiary ?? {})) if (elites.has(type)) eliteKills += entry.kills;
  const zones = Object.values(myClog?.exploration ?? {}).filter((pct) => pct > 0).length;
  const quests = myQuests.filter((q) => q.completedAt !== undefined).length;
  const discovered = myClog?.discovered ?? 0;
  const entries = homeSheetEntries(cat, myProgress?.home, myLevel, myGold, myItems, discovered, (id) => itemDef(id)?.name ?? id);
  return { gold: myGold, level: myLevel, discovered, counts: { elites: eliteKills, quests, zones }, ...entries };
}

function toggleHome(): void {
  if (!hud) return;
  if (hud.isHomeOpen) { hud.closeModal(); return; }
  if (hud.isModalOpen) return;
  if (!catalog) { hud.toast('info', 'Foyer indisponible : monde pas encore chargé.'); return; }
  if (!catalog.home) { hud.toast('info', 'Foyer indisponible : serveur à mettre à jour.'); return; }
  const view = homeSheetView();
  if (!view) { hud.toast('info', 'Foyer indisponible : monde pas encore chargé.'); return; }
  hud.openHome(view, {
    onBuild: (id) => send({ t: 'use', item: `foyer:build:${id}` }),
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
  if (!scene || !bossRenderer) return;
  if (!b || b.hp <= 0) {
    bossInfo = null;
    bossRenderer.apply({ enabled: false, x: 0, z: 0, range: bossRange, windupMs: 0, windupRadius: 0, windupX: 0, windupZ: 0 });
    hud?.setBoss(null);
    return;
  }
  bossInfo = { name: b.name, hp: b.hp, maxHp: b.maxHp, level: b.level, tier: b.tier, marker: b.marker };
  bossPos.set(b.x, 0, b.z);
  bossRange = b.range > 0 ? b.range : bossRange;

  const windupMs = b.state === 'windup' ? (b.windupIn ?? 0) : 0;
  bossRenderer.apply({
    enabled: true,
    x: b.x,
    z: b.z,
    range: bossRange,
    windupMs,
    windupRadius: b.windupRadius ?? 0,
    windupX: typeof b.windupX === 'number' ? b.windupX : b.x,
    windupZ: typeof b.windupZ === 'number' ? b.windupZ : b.z,
  });
  hud?.setBoss({ ...bossInfo, windupIn: windupMs, windup: windupMs > 0 });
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
