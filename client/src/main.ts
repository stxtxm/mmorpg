// MMORPG Web 3D — monde type WoW stylisé + personnages + PWA + sync serveur autoritaire.
// LANCEMENT (écran + slots + design) -> monde procédural WoW -> sync + perf -> menu en jeu.
// Vérifié tsc + build (pas de rendu visuel ici).

// Imports PROFONDS uniquement (jamais le barrel '@babylonjs/core') : le tree-shaking en dépend.
// Convention + test : docs/ARCHITECTURE.md, tests/bundle-imports.test.ts.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector';
import { Viewport } from '@babylonjs/core/Maths/math.viewport';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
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
import { Hud, forgeSlot, homeSheetEntries, pickPotion, untilReset, type ForgeSlotView, type GardenView, type HomeSheetView, type JournalView, type NpcDialogView, type NpcLabelView, type QuestFullView } from './hud';
import { goalView, placeAt, questGoal, type Goal, type MapData, type MapLive } from './worldmap';
import { POIS, VILLAGE_HOUSES, WATER_LEVEL, WORLD_RADIUS } from './geography';
import { Launch, rememberLevel } from './launch';
import { Menu } from './menu';
import { advise, loadSeen, saveSeen, type Tip } from './tips';
import { summarizeFrames, recommendQuality, describeSample, qualityLabel, shouldRemeasure, adaptiveDowngrade, MEASURE_MS } from './perf';
import { addEntry, formatEntry, recentEntries, type CombatLogEntry } from './combatlog';
import { createWorld, type World } from './world';
import { CAMERA_FOV, cameraOffsetFor, clearView } from './camera';
import { addContactShadow, createMobSystem, createNpcSystem, growIn, type MobSystem, type NpcSystem, type MarkerState } from './entities';
import {
  createCharacter, parseDesign, designForAdventurer, resolveArchetype,
  type Character, type CharacterDesign, type CharacterAction,
} from './character';
import { createBossRenderer, type BossRenderer } from './boss';
import { createVfxSystem, type VfxSystem } from './vfx';
import { QUALITY_PRESETS, hardwareScaling, hasSavedSettings, loadSettings, saveSettings, sanitizeSettings, type GameSettings } from './settings';
import { ABILITIES, type AbilityId } from './combat';
import { dayTimeAt, skyStateAt } from './daynight';
import {
  DAMAGE_ABILITIES_V2, MOB_STATES_V2,
  type BountyView, type ClientToServer, type DamageEvent, type GameCatalog, type MobView, type NpcView, type PlayerProgress, type QuestStateView, type QuestView,
  type SelfV2, type ServerBoss, type ServerPlayer, type ServerToClient,
} from './protocol';
import {
  applyMove, reconcile, pushSnapshot, sampleSnapshot, interpRenderTime, type PendingInput, type Snapshot,
  clockOffset, damp, glideDelay, integrateMove, noteLate, pushSample, quantizeIntent, reconcileIntents, shouldSendIntent, steer,
  INTERP_DELAY_V2_MS, SNAP_DISTANCE, type Body, type ClockSample, type IntentEntry, type RenderDelay,
} from './net/sync';
import { UNLOCK_RATIO, cellIndexAt, decodeBits, discoverAt, exploreBitsSize, lockedAtFrom, makeExploreGrid, zoneIdAt, zoneProgress, type ExploreGrid } from './zones';
import { SHORTCUT_PREFIX, nearestShortcut } from './shortcuts';
import { BODY } from './solids';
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
// Voile de chargement (index.html) : affiché dès la page, avant ce script ; puis pendant la construction du monde,
// synchrone et longue de plusieurs secondes sur mobile.
// ---------------------------------------------------------------------------
const loadingEl = document.getElementById('mmo-loading') as HTMLElement;
function showLoading(text: string): void {
  loadingEl.hidden = false;
  loadingEl.querySelector('[role="status"]')!.textContent = text;
}
function hideLoading(): void {
  if (loadingEl.hidden) return;
  loadingEl.hidden = true;
  if (altitude === 1) hud?.openPrologue(); // avec le voile : le texte commence quand on voit l'île
}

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
  hideLoading();
}

// ---------------------------------------------------------------------------
// État monde + rendu
// ---------------------------------------------------------------------------
interface Actor {
  root: TransformNode;
  char: Character;
  targetRot: number;
  name: string;
  buf?: Snapshot[];
  dead?: boolean;
  moving?: boolean;
  /** Vitesse affichée (u/s) : règle la foulée. */
  speed?: number;
  /** Instant de l'entrée en scène, tant qu'elle dure. */
  born?: number;
  lastX?: number;
  lastZ?: number;
  actionType?: Exclude<CharacterAction, 'idle' | 'walk' | 'dead'>;
  actionStart?: number;
  actionUntil?: number;
}

let engine: Engine | null = null;
let scene: Scene | null = null;
let sun: DirectionalLight | null = null;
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

let worldRadius: number = WORLD_RADIUS;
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
let renderDelay: RenderDelay = { peak: 0, delay: INTERP_DELAY_V2_MS };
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
let currentSkyLabel = 'Jour';
let lastSkyAt = 0;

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
  // mesh créé, donc plus aucun frustum culling. On n'en garde que les pickings coupés (le client n'en fait aucun).
  scene.skipPointerMovePicking = true;
  scene.skipPointerDownPicking = true;
  scene.skipPointerUpPicking = true;
  scene.fogMode = Scene.FOGMODE_EXP2; // densité et couleur : world.ts, selon la distance de vue et la région

  input = new InputManager(window);
  hud = new Hud(hudMount, input, {
    name,
    onFullscreen: toggleFullscreen,
    onMenu: () => menu?.toggle(),
    onJournal: () => toggleJournal(),
    onMap: () => toggleMap(),
    onPotion: () => drinkPotion(),
    // Waypoint : id factice dans le message `use` existant (aucun changement de protocole).
    onWaypoint: (zoneId) => send({ t: 'use', item: `waypoint:${zoneId}` }),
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
    onHome: toggleHome,
  });

  // lumières : ciel + soleil chaud + ombres
  hemiLight = new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), scene);
  sun = new DirectionalLight('sun', new Vector3(-0.55, -1, -0.4), scene);
  sun.specular = new Color3(1, 0.96, 0.85); // couleurs et intensités : applyTimeOfDay

  camera = new FreeCamera('cam', Vector3.Zero(), scene);
  camera.fov = CAMERA_FOV;
  camera.minZ = 0.5; // le plan lointain suit la distance de vue (world.ts)
  camera.inputs.clear();
  scene.activeCamera = camera;
  aimCamera();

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
  self = { root: char.root, char, targetRot: 0, name };
  addContactShadow(scene, char.root, 1.3);
  predicted = { x: 0, z: 0 };
  vfxSystem = createVfxSystem(scene);
  bossRenderer = createBossRenderer(scene);

  // Le monde se construit autour du joueur : on attend de savoir où il est. Serveur muet : au village.
  connect();
  const entered = scene;
  await new Promise<void>((resolve) => { located = resolve; window.setTimeout(resolve, 3000); });
  if (scene !== entered || !engine || !hud) return; // reparti entre-temps
  rebuildWorld();

  scene.onBeforeRenderObservable.add(onFrame);
  // Le voile tombe quand tout ce qui entoure le joueur peut s'afficher (shaders compilés), au plus tard après 5 s.
  scene.executeWhenReady(hideLoading);
  window.setTimeout(hideLoading, 5000);
  engine.runRenderLoop(() => scene?.render());

  // Redimensionnement : la résolution change le coût (le temps de frame suit le
  // nombre de pixels). Au-delà de ±35 % de pixels rendus, on re-mesure au lieu de
  // garder un preset choisi pour une autre taille.
  const onResize = (): void => {
    engine?.resize();
    // Rotation / changement de fenêtre : le recul portrait de la caméra est recalculé.
    aimCamera();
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
}
/** Résolue dès que la position du joueur est connue, ou que la connexion échoue ; `null` une fois le serveur entendu. */
let located: (() => void) | null = null;

/** Libellés de touches sur la barre de compétences (mis à jour après remap). */
function updateAbilityKeys(): void { hud?.setAbilityKeys(); }

/** (Re)construit le monde pour la qualité courante, autour du joueur d'abord. */
function rebuildWorld(): void {
  if (!scene) return;
  world?.dispose();
  world = createWorld(scene, {
    quality: settings.quality,
    at: predicted,
    reducedMotion: settings.reducedMotion,
    // Seuls le décor et le joueur local projettent une ombre ; les autres ont une ombre de contact (addContactShadow).
    sun: settings.shadows && settings.quality !== 'low' ? sun ?? undefined : undefined,
    hero: self?.root.getChildMeshes(),
  });
  ensureRpgSystems();
}

/** Décalage caméra → joueur, selon le zoom et le format de l'écran (camera.ts). */
const cameraOff = { y: 0, z: 0 };
/** Point suivi par la caméra : le joueur, lissé. Elle se translate sans jamais pivoter : l'horizon reste immobile. */
const cameraFocus = new Vector3(Infinity, 0, 0);
function aimCamera(): void {
  Object.assign(cameraOff, cameraOffsetFor(settings.cameraDistance, window.innerWidth / Math.max(1, window.innerHeight)));
}
function followPlayer(dt: number): void {
  if (!camera || !self) return;
  const p = self.root.position, jump = Math.hypot(p.x - cameraFocus.x, p.z - cameraFocus.z);
  const snap = !(jump < 25) || settings.reducedMotion; // arrivée, réapparition, pierre de voyage
  if (snap) cameraFocus.copyFrom(p);
  else {
    const k = damp(9, dt);
    cameraFocus.x += (p.x - cameraFocus.x) * k;
    cameraFocus.z += (p.z - cameraFocus.z) * k;
    cameraFocus.y += (p.y - cameraFocus.y) * damp(5, dt); // le relief se lisse davantage que la course
  }
  const { x, y, z } = cameraFocus;
  aimPoint.set(x, y + 1.25, z);
  const lift = clearView(aimPoint.y, y + cameraOff.y, (f) => groundY(x, z + cameraOff.z * f)) - y - cameraOff.y;
  cameraLift = snap ? lift : cameraLift + (lift - cameraLift) * damp(6, dt);
  if (altitude > 0 && !hud?.isPrologueOpen && loadingEl.hidden) altitude = settings.reducedMotion ? 0 : Math.max(0, altitude - scene!.getEngine().getDeltaTime() / 2800); // `dt` est borné : trop lent sur une machine qui rame
  const high = altitude * altitude * (3 - 2 * altitude);
  camera.position.set(x + 16 * high, y + cameraOff.y + cameraLift + 30 * high, z + cameraOff.z + 18 * high);
  aimPoint.z -= 10 * high; // de là-haut, on regarde le village, au-dessus du texte
  camera.setTarget(aimPoint);
}
/** Arrivée d'un nouveau venu : 1 = vue de haut, tant que le prologue est ouvert ; 0 = caméra de jeu. */
let altitude = 0;
const aimPoint = new Vector3();
let cameraLift = 0; // hauteur ajoutée pour passer au-dessus d'une butte

function applySettings(next: GameSettings, rebuild = true): void {
  const previousQuality = settings.quality;
  const previousShadows = settings.shadows;
  settings = sanitizeSettings(next);
  saveSettings(settings);
  // Un changement de palier (menu, mesure ou adaptatif) remet le compteur de
  // répit à zéro : pas de nouvelle décision avant ADAPT_COOLDOWN_MS.
  if (previousQuality !== settings.quality) lastQualityChangeAt = performance.now();

  if (engine) engine.setHardwareScalingLevel(hardwareScaling(settings.quality, window.devicePixelRatio || 1));
  if (pipeline) {
    pipeline.imageProcessing.vignetteEnabled = settings.vignette;
    pipeline.fxaaEnabled = settings.quality !== 'low';
  }
  aimCamera();
  hud?.setFps(engine?.getFps() ?? 0, settings.showFps);

  if (rebuild && (previousQuality !== settings.quality || previousShadows !== settings.shadows)) rebuildWorld();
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
  catalog = null; myGold = 0; myItems = {}; myQuests = []; myProgress = null; myClog = null; lastMobs = []; currentNpcId = null; myEncounter = null; npcMarkers = {}; altitude = 0;
  exploreGrid = null; explored = new Uint8Array(0); trackedGoals = []; npcLabels = []; place = '-'; placeShown.clear(); rememberedLevel = 0;
  world?.dispose();
  world = null;
  pipeline?.dispose();
  pipeline = null;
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
  currentSkyLabel = 'Jour'; bossFlashUntil = 0; hemiLight = null; cameraFocus.x = Infinity;
  prevTime = performance.now();
  showLaunch();
}

// ---------------------------------------------------------------------------
// Boucle
// ---------------------------------------------------------------------------
const sampled: Snapshot = { time: 0, x: 0, z: 0, rot: 0 };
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
  const held = blocked ? { x: 0, z: 0 } : input.getMove();
  const move = held.x || held.z ? steer(predicted, held.x, held.z, bodies()) : held;
  const moving = Math.hypot(move.x, move.z) > 0.001;

  // Actions d'UI (clavier) : chat, journal, interaction. Jamais pendant une saisie de chat.
  if (chatTyping) input.clearQueuedAbility();
  else {
    if (input.consumeUi('chat')) { if (hud.isChatOpen) hud.closeChat(); else hud.openChat(); }
    if (input.consumeUi('journal')) { if (hud.isJournalOpen) hud.closeModal(); else if (!modalOpen) toggleJournal(); }
    if (input.consumeUi('map')) toggleMap();
    if (input.consumeUi('home')) toggleHome();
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
  // Affiché là où il est prédit, sans retard ; une correction du serveur se résorbe en une fraction de seconde.
  const settle = settings.reducedMotion ? 1 : damp(12, dt);
  drift.x -= drift.x * settle; drift.z -= drift.z * settle;
  const sx = predicted.x + drift.x, sz = predicted.z + drift.z;
  self.root.position.set(sx, groundY(sx, sz), sz);
  smoothRot(self, dt, 14);
  self.dead = isDead;
  self.moving = walking;
  self.speed = Math.hypot(heading.x, heading.z) * SPEED_DEFAULT;
  updateActorAnim(self, dt, now);

  // v2 : échantillons horodatés par le serveur, rendus un peu en arrière (selon la gigue) et sans extrapolation
  // (une entité absente d'un snapshot n'a pas bougé).
  const v2 = online && protoV2;
  const renderTime = v2 ? now - clockDelta - glideDelay(renderDelay, dt) : interpRenderTime(now);
  spawnPendingRemote();
  for (const [, a] of remotes) {
    if (a.buf) {
      const s = sampleSnapshot(a.buf, renderTime, v2 ? 0 : undefined, sampled);
      if (s) {
        const moveD = a.lastX !== undefined && a.lastZ !== undefined ? Math.hypot(s.x - a.lastX, s.z - a.lastZ) : 0;
        a.speed = dt > 0 ? moveD / dt : 0;
        a.moving = a.speed > 0.25;
        a.lastX = s.x;
        a.lastZ = s.z;
        a.root.position.set(s.x, groundY(s.x, s.z), s.z);
        a.targetRot = s.rot;
      }
    }
    if (a.born) { const g = growIn(a.born, now); a.root.scaling.setAll(g); if (g === 1) a.born = 0; }
    smoothRot(a, dt, 12);
    updateActorAnim(a, dt, now);
  }

  followPlayer(dt);

  // étiquettes de PNJ : projetées en 2D au-dessus du canvas, jamais cachées par les maisons
  updateNpcLabels();
  updateLiveHud(now);

  // ambiance
  const buildMs = lastBuildMs, t0 = performance.now(); // le chantier du monde ne dure pas : il ne compte pas dans l'adaptation
  world?.update(dt, self.root.position);
  lastBuildMs = world?.building() ? performance.now() - t0 : 0;
  mobSystem?.update(dt, now, v2 ? renderTime : undefined, predicted);
  // Mesure automatique 30 images après l'apparition des monstres et des joueurs : pendant les
  // apparitions, le chantier du monde et la compilation des shaders, elle concluait « basse » sur toute machine.
  if (autoMeasureIn > 0 && !world?.building() && lastMobs.length > 0 && !mobSystem?.spawning() && pendingRemotes.size === 0 && --autoMeasureIn === 0) measurePerformance();
  npcSystem?.update(dt, now, self.root.position.x, self.root.position.z);
  vfxSystem?.update(now, settings.reducedMotion, self.root.position);

  // Bouton contextuel « Parler à X » (PNJ le plus proche), throttlé.
  if (now - lastPromptAt > 150) {
    lastPromptAt = now;
    if (blocked) hud.setInteract(null);
    else {
      const near = nearestNpc();
      if (near) hud.setInteract(`Parler à ${near.name}`, () => openNpc(near.id));
      else if (nearestShortcut(predicted.x, predicted.z)) hud.setInteract('Franchir le passage', interactNearest);
      else if (atHome()) hud.setInteract('Entrer dans ton foyer', interactNearest);
      else hud.setInteract(null);
    }
  }

  // cycle jour/nuit sur l'horloge du serveur : il fait nuit pour tout le monde en même temps
  if (now - lastSkyAt > 100) { lastSkyAt = now; applyTimeOfDay(settings.dayNight ? dayTimeAt((now - clockDelta) / 1000) : 0.42); }

  // boss : animation articulée, halos et télégraphe
  bossRenderer?.update(now, settings.halos ? QUALITY_PRESETS[settings.quality].halo : 0, bossFlashUntil);

  if (settings.showFps) hud.setFps(engine.getFps(), true);
  else if (hud) hud.setFps(0, false);

  // Fenêtre glissante des durées de frame sur les 3 dernières secondes (infos du menu).
  frameBuf.push({ t: now, ms: rawFrameMs - buildMs });
  while (frameBuf.length > 0 && frameBuf[0].t < now - FRAME_WINDOW_MS) frameBuf.shift();

  adaptiveTick(now);
  updateMenuStats();
}

const FRAME_WINDOW_MS = 3000;
let lastBuildMs = 0;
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
    quality: settings.quality,
    timeOfDay: currentSkyLabel,
    screen: `${window.innerWidth}×${window.innerHeight} @${Math.round((window.devicePixelRatio || 1) * 100) / 100}`,
    gpu: gpuLabel(),
    adaptive: settings.adaptive ? `active, ${adaptText}` : 'désactivée',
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
}

function updateActorAnim(a: Actor, dt: number, now: number): void {
  if (a.dead) {
    a.char.update(dt, { moving: false, action: 'dead' }, now);
    return;
  }
  if (a.actionType && a.actionStart !== undefined && a.actionUntil !== undefined && now < a.actionUntil) {
    const dur = Math.max(1, a.actionUntil - a.actionStart);
    const progress = Math.max(0, Math.min(1, (now - a.actionStart) / dur));
    a.char.update(dt, { moving: Boolean(a.moving), action: a.actionType, actionProgress: progress, speed: a.speed }, now);
    return;
  }
  a.char.update(dt, { moving: Boolean(a.moving), action: a.moving ? 'walk' : 'idle', speed: a.speed }, now);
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

function smoothRot(a: Actor, dt: number, rate: number): void {
  let d = a.targetRot - a.root.rotation.y;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  a.root.rotation.y += d * damp(rate, dt);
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
  located?.();
  const delay = Math.min(1000 * Math.pow(2, Math.min(attempts, 3)), MAX_RETRY_DELAY_MS);
  attempts += 1;
  hud?.setStatus(`Hors ligne — essai ${attempts} dans ${Math.round(delay / 1000)} s`, 'offline');
  if (attempts === 1) hud?.toast('danger', `${reason} Mode solo, reconnexion automatique.`);
  clearTimeout(retryTimer);
  retryTimer = window.setTimeout(() => connect(), delay);
}

function disconnect(): void {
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
      if (msg.catalog) {
        catalog = msg.catalog;
        ensureRpgSystems();
        exploreGrid = makeExploreGrid(catalog.zones, worldRadius);
        explored = decodeBits(msg.explored, exploreBitsSize(exploreGrid));
      }
      if (msg.me) applyProgress(msg.me);
      if (msg.clog) { myClog = msg.clog; applyClog(); updateQuestUi(); }
      if (msg.mobs) { lastMobs = msg.mobs; mobSystem?.sync(msg.mobs); }
      const me = msg.players.find((p) => p.id === selfId);
      if (me) {
        predicted = { x: me.x, z: me.z };
        drift.x = drift.z = 0;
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
      hud?.setStatus(`En ligne, ${count} joueur${count > 1 ? 's' : ''}`, 'online');
      if (msg.boss) applyBoss(msg.boss);
      startPing();
      // Première réponse à un nouveau venu : l'île vue de haut et le prologue, puis la caméra descend jusqu'à lui.
      if (located && myLevel === 1 && myXp === 0 && myQuests.length === 0) {
        altitude = 1;
        if (loadingEl.hidden) hud?.openPrologue(); // réponse tardive : le voile est déjà tombé
      }
      located?.();
      located = null;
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
          correct(r.pos);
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
      noteLate(renderDelay, now - msg.ts - clockDelta);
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
        mobSystem?.sync(lastMobs, msg.ts);
      }

      if (msg.cl) { myClog = msg.cl; applyClog(); }
      if (msg.me) applySelfV2(msg.me, now);
      if (msg.boss !== undefined) applyBoss(msg.boss);
      break;
    }
    case 'leaderboard': menu?.setLeaderboard(msg.entries, msg.online); break;
    case 'progress': applyProgress(msg.progress); break;
    case 'toast': {
      if (msg.kind !== 'level') hud?.toast(msg.kind, msg.text);
      else if (self) {
        const [title, subtitle = ''] = msg.text.split(' ! ');
        hud?.showPlace({ title, subtitle, tone: 'level' });
        vfxSystem?.spawnLevelUp(self.root.position.x, self.root.position.y, self.root.position.z);
      }
      break;
    }
    case 'chat': hud?.addChat(msg.name, msg.text, msg.from === selfId); break;
    case 'pong': pingMs = Math.max(0, performance.now() - lastPingSentAt); break;
    case 'bossDefeated': {
      const mine = msg.rewards?.find((r) => r.id === selfId);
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
      drift.x = drift.z = 0;
      pending = [];
      hud?.toast('info', 'De retour en jeu.');
    }
  }
  hud?.setDead(dead ? (me.respawnIn ?? 0) : null);
  if (!serverDamageSeen && hp < myHp) {
    spawnWorldFloat(new Vector3(predicted.x, 2.6, predicted.z), `-${Math.round(myHp - hp)}`, 'hurt');
    hud?.flashHurt();
  }
  if (hp !== myHp || maxHp !== myMaxHp || level !== myLevel || xp !== myXp || xpToNext !== myXpToNext) {
    const leveled = level !== myLevel;
    myHp = hp; myMaxHp = maxHp; myLevel = level; myXp = xp; myXpToNext = xpToNext;
    hud?.setVitals(myHp, myMaxHp, myLevel, myXp, myXpToNext);
    if (leveled && myProgress) applyProgress(myProgress); // `progress` arrive avant le niveau, qui ouvre d'autres quêtes
  }
}

/** Ce que le joueur contourne en plus du décor : monstres, autres joueurs, colporteur de passage. */
function bodies(): Body[] {
  const people: Array<{ x: number; z: number }> = [...remotes.values()].filter((a) => !a.dead).map((a) => a.root.position);
  if (myEncounter) people.push(myEncounter);
  return [...(mobSystem?.bodies() ?? []), ...people.map(({ x, z }) => ({ x, z, r: 2 * BODY }))];
}

/** v2 : avance la position prédite jusqu'à `now` avec la dernière intention envoyée. */
function advancePrediction(now: number): void {
  // Au-delà de 250 ms (onglet en arrière-plan), le prochain bloc `me` recale la position.
  predicted = integrateMove(predicted, sentIntent.x, sentIntent.z, Math.min(now - predictedAt, 250), SPEED_DEFAULT, worldRadius, isLockedAtFrom);
  predictedAt = now;
}

/** Écart entre la position affichée et la position prédite, laissé par la dernière correction du serveur. */
const drift = { x: 0, z: 0 };
/** Nouvelle position prédite : l'affichage la rejoint en douceur, ou d'un coup si l'écart est trop grand (réapparition). */
function correct(pos: { x: number; z: number }): void {
  drift.x += predicted.x - pos.x;
  drift.z += predicted.z - pos.z;
  if (Math.hypot(drift.x, drift.z) > SNAP_DISTANCE) drift.x = drift.z = 0;
  predicted = pos;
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
  correct(r.pos);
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
  renderDelay = { peak: 0, delay: INTERP_DELAY_V2_MS };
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
    if (e.attacker === selfId) hits += 1;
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
    targetRot: p.rot ?? 0,
    born: performance.now(),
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
  ctx.strokeText(text, 128, 34, 246); // un nom long (24 signes au plus) se resserre au lieu d'être coupé
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 34, 246);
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
/** Monstre que viserait une attaque de portée `range` : le plus proche en combat, sinon le plus proche (règle du serveur). */
function aimedMob(range: number): MobView | undefined {
  let best: MobView | undefined, bestD = range + 0.9, fighting = false;
  for (const m of lastMobs) {
    if (m.state === 'dead') continue;
    const d = Math.hypot(m.x - predicted.x, m.z - predicted.z), f = m.state === 'chase' || m.state === 'windup';
    if (d > range + 0.9 || (fighting && !f) || (f === fighting && d > bestD)) continue;
    best = m; bestD = d; fighting = f;
  }
  return best;
}

function tryAbility(id: AbilityId, now: number): void {
  if (now < cooldowns[id]) return;
  const ability = ABILITIES[id];

  // L'esquive ne cible personne ; les attaques exigent une cible à portée (monstre ou boss).
  // Cible : le monstre en combat le plus proche, sinon le plus proche ; la compétence frappe
  // autour de LUI. Le serveur décide : sans cible valide, il applique la même règle.
  let target: MobView | undefined;
  if (id !== 'dodge') {
    target = aimedMob(ability.range);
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
  // Dans l'eau, un monstre nage en surface : au fond, on ne le verrait plus.
  if (!mobSystem) mobSystem = createMobSystem(scene, (x, z) => Math.max(groundY(x, z), WATER_LEVEL - 0.2), (type) => catalog?.mobs.find((m) => m.type === type)?.slam);
  if (!npcSystem && catalog) npcSystem = createNpcSystem(scene, catalog.npcs, groundY);
}

const BOUNTY_NPC = 'npc-chasseur', GARDEN_NPC = 'npc-jardiniere'; // gameplay.ts

/** La prime de Rowan se lit comme une quête : même fiche, même suivi, même but sur la carte. */
function bountyDef(b: BountyView): QuestView {
  return {
    id: b.id, title: `Prime : ${b.zoneName}`, summary: 'Rowan paie à la bête, sans poser de question. Le compte fait, reviens le voir : il y en aura une autre.',
    giver: BOUNTY_NPC, turnIn: BOUNTY_NPC, objectives: [{ kind: 'kill', target: b.target, count: b.count, label: b.label }], rewards: { xp: b.xp, gold: b.gold },
  };
}
/** Derrière les mêmes boutons qu'une quête, une prime a son propre message. */
function sendQuest(action: 'accept' | 'turnin' | 'abandon', id: string, npc?: string): void {
  send(id === myProgress?.bounty?.id ? { t: 'bounty', action } : { t: 'quest', action, id, npc });
}
function questDef(id: string): QuestView | undefined {
  const b = myProgress?.bounty;
  return b?.id === id ? bountyDef(b) : catalog?.quests.find((q) => q.id === id) ?? catalog?.dailies?.find((q) => q.id === id);
}
function itemDef(id: string) { return catalog?.items.find((i) => i.id === id); }
/** Habitants du catalogue, plus le colporteur de passage. */
function npcsNow(): NpcView[] { return [...(catalog?.npcs ?? []), ...(myEncounter ? [myEncounter] : [])]; }
function npcDef(id: string) { return npcsNow().find((n) => n.id === id); }

/** Avancement d'un objectif : `kill` et `visit` sont comptés par le serveur, le reste se lit dans le sac. */
function objectiveHave(state: QuestStateView | undefined, index: number, o: { target: string; kind: string }): number {
  return Math.max(0, (o.kind === 'kill' || o.kind === 'visit' ? state?.progress[index] : myItems[o.target]) ?? 0);
}

function rewardsOf(def: { rewards: { xp: number; gold: number; items?: Array<{ id: string; count: number }> } }): QuestFullView['rewards'] {
  return [
    { kind: 'xp', text: `${def.rewards.xp} XP` }, { kind: 'gold', text: `${def.rewards.gold} or` },
    ...(def.rewards.items ?? []).map((it) => ({ kind: 'item' as const, text: `${itemDef(it.id)?.name ?? it.id} ×${it.count}` })),
  ];
}

/** Vue d'une quête (active avec état, ou simplement proposée). */
function questViewFrom(def: NonNullable<ReturnType<typeof questDef>>, state?: QuestStateView): QuestFullView {
  const objectives = def.objectives.map((o, i) => ({
    label: o.label,
    have: Math.min(o.count, objectiveHave(state, i, o)),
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
    rewards: rewardsOf(def),
    ready: state !== undefined && state.completedAt === undefined && objectives.every((o) => o.have >= o.need),
    note: def.maxLevel ? `${catalog?.zones.find((z) => z.id === def.zone)?.name ?? def.zone}, jusqu’au niveau ${def.maxLevel}` : undefined,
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
      return { id, name: d?.name ?? id, icon: d?.icon ?? '•', description: d?.description ?? '', count, usable: (d?.heal ?? 0) > 0 || d?.recall === true, sell: d?.sell };
    });
  const herbarium = catalog?.garden?.map((s) => ({ name: itemDef(s.flower)?.name ?? s.name, icon: itemDef(s.flower)?.icon ?? '🌱', found: myProgress?.garden?.herbarium.includes(s.id) ?? false }));
  return { gold: myGold, active, completed, items, gear: gearSlots(), herbarium, clog: myClog, catalog: catalog ? { zones: catalog.zones, mobs: catalog.mobs, items: catalog.items, npcs: catalog.npcs } : undefined };
}

/** Arme et armure : palier porté, suivant et son coût. */
function gearSlots(): ForgeSlotView[] {
  const gear = catalog?.gear;
  return gear ? (['weapon', 'armor'] as const).map((slot) =>
    forgeSlot(slot, gear[slot], myProgress?.gear?.[slot] ?? 0, myLevel, myGold, myItems, (id) => itemDef(id)?.name ?? id)) : [];
}

/** Jardin de Sylvie. Parcelle absente de la progression : jamais jardiné, seule la graine sans panier est ouverte. */
function gardenView(): GardenView | undefined {
  const DAY = 86_400_000, now = serverNow(), garden = myProgress?.garden, plot = garden?.plot;
  const planted = plot && catalog?.garden?.find((s) => s.id === plot.seed);
  return catalog?.garden && {
    planted: planted ? itemDef(planted.flower)?.name ?? planted.name : '',
    ripeIn: plot && now < (plot.day + 1) * DAY ? untilReset((plot.day + 1) * DAY - now) : '',
    seeds: catalog.garden.map((s) => ({
      id: s.id, name: itemDef(s.seed)?.name ?? s.name, icon: itemDef(s.flower)?.icon ?? '🌱', price: s.price, have: myItems[s.seed] ?? 0,
      unlocked: garden ? garden.unlocked.includes(s.id) : s.basket.length === 0,
      basket: s.basket.map((b) => ({ name: itemDef(b.id)?.name ?? b.id, have: myItems[b.id] ?? 0, need: b.count })),
    })),
  };
}

const questDone = (id: string): boolean => myQuests.some((q) => q.id === id && q.completedAt !== undefined);
/** À prendre en ce moment : ni prise ni faite, au niveau du joueur, ses préalables terminés. */
const offered = (q: QuestView): boolean => !myQuests.some((s) => s.id === q.id) && (q.minLevel ?? 1) <= myLevel && (q.requires ?? []).every(questDone);

function npcDialogView(npcId: string): NpcDialogView | null {
  const npc = npcDef(npcId);
  if (!npc) return null;
  const activeStates = myQuests.filter((q) => q.completedAt === undefined);
  const views = activeStates
    .map((q) => { const d = questDef(q.id); return d ? { def: d, view: questViewFrom(d, q) } : null; })
    .filter((v): v is { def: NonNullable<ReturnType<typeof questDef>>; view: QuestFullView } => v !== null);
  const turnIns = views.filter((v) => v.def.turnIn === npcId && v.view.ready).map((v) => v.view);
  const inProgress = views.filter((v) => (v.def.giver === npcId || v.def.turnIn === npcId) && !(v.def.turnIn === npcId && v.view.ready)).map((v) => v.view);
  const offers = (catalog?.quests ?? []).filter((d) => d.giver === npcId && offered(d)).map((d) => questViewFrom(d));
  const shop = (catalog?.shops.find((s) => s.npc === npcId)?.items ?? []).map((e) => ({
    item: e.item,
    name: itemDef(e.item)?.name ?? e.item,
    description: itemDef(e.item)?.description ?? '',
    price: e.price,
    canAfford: myGold >= e.price,
    icon: itemDef(e.item)?.icon,
  }));
  // Tout marchand rachète ce qui a un prix de revente.
  const sell = shop.length === 0 ? [] : Object.entries(myItems).flatMap(([id, count]) => {
    const d = itemDef(id);
    return count > 0 && d?.sell ? [{ item: id, name: d.name, icon: d.icon, count, price: d.sell }] : [];
  });
  const forge = catalog?.gear?.npc === npcId ? gearSlots() : undefined;
  const daily = (catalog?.dailies ?? []).filter((d) => d.giver === npcId);
  const from = Math.min(...daily.map((d) => d.minLevel ?? 1));
  const contracts = daily.length === 0 ? undefined : {
    from: from > myLevel ? from : undefined,
    offers: daily.filter((d) => myProgress?.dailies?.includes(d.id)).map((d) => questViewFrom(d)),
    resetIn: untilReset((myProgress?.dailyResetAt ?? 0) - serverNow()),
  };
  const prime = npcId === BOUNTY_NPC ? myProgress?.bounty : undefined, rest = Math.ceil(((prime?.readyAt ?? 0) - serverNow()) / 1000);
  const bounty = prime && !prime.accepted ? { ...questViewFrom(bountyDef(prime)), note: rest > 0 ? `À prendre dans ${rest} s` : undefined } : undefined;
  return {
    npc: { id: npc.id, name: npc.name, role: npc.role },
    greeting: npc.lines?.filter((l) => questDone(l.after)).at(-1)?.text ?? npc.greeting,
    offers, turnIns, inProgress, shop, sell, forge, contracts, bounty,
    garden: npcId === GARDEN_NPC ? gardenView() : undefined,
  };
}

function updateQuestUi(): void {
  hud?.setGold(myGold);
  if (!catalog) return;
  const markers: Record<string, MarkerState> = {};
  for (const npc of catalog.npcs) {
    const ripe = npc.id === GARDEN_NPC && !!myProgress?.garden?.plot && gardenView()?.ripeIn === ''; // fleur à cueillir
    const turnIn = ripe || myQuests.some((q) => {
      if (q.completedAt !== undefined) return false;
      const d = questDef(q.id);
      if (!d) return false;
      return d.turnIn === npc.id && questViewFrom(d, q).ready;
    });
    const offer = catalog.quests.some((d) => d.giver === npc.id && offered(d))
      || (catalog.dailies ?? []).some((d) => d.giver === npc.id && (myProgress?.dailies ?? []).includes(d.id))
      || (npc.id === BOUNTY_NPC && myProgress?.bounty?.accepted === false && (myProgress.bounty.readyAt ?? 0) <= serverNow());
    markers[npc.id] = turnIn ? 'turnin' : offer ? 'available' : 'none';
  }
  // Quêtes suivies : la plus proche d'abord, avec l'endroit où l'avancer
  const loots = Object.fromEntries(Object.entries(myClog?.bestiary ?? {}).map(([type, b]) => [type, b.loots]));
  const tracked: Array<{ view: QuestFullView; goal: Goal | null }> = [];
  for (const q of myQuests) {
    const def = q.completedAt === undefined ? questDef(q.id) : undefined;
    if (!def) continue;
    const goal = questGoal(def, def.objectives.map((o, i) => objectiveHave(q, i, o)), predicted, catalog.npcs, loots);
    tracked.push({ view: questViewFrom(def, q), goal });
  }
  const far = (g: { x: number; z: number } | null): number => (g ? Math.hypot(g.x - predicted.x, g.z - predicted.z) : Infinity);
  tracked.sort((a, b) => far(a.goal) - far(b.goal));
  const count = tracked.length;
  if (count === 0) { // rien en cours : qui aller voir, au plus près, une quête avant un contrat ou une prime
    const open = catalog.npcs.filter((n) => !isLockedAtFrom(predicted.x, predicted.z, n.x, n.z)).sort((a, b) => far(a) - far(b));
    const to = open.find((n) => catalog!.quests.some((q) => q.giver === n.id && offered(q))) ?? open.find((n) => markers[n.id] !== 'none');
    const title = 'On a besoin de toi';
    if (to) tracked.push({ goal: { x: to.x, z: to.z, r: 0, label: to.name, quest: title }, view: { id: '', title, summary: '', giverName: '', turnInName: '', objectives: [], rewards: [], ready: false } });
  }
  trackedGoals = tracked.map((t) => t.goal);
  hud?.setQuestTracker(tracked.map((t) => t.view), count);

  if (myEncounter) markers[myEncounter.id] = 'available';
  npcMarkers = markers;
  npcSystem?.setMarkers(markers);
  const map = mapData();
  if (map) hud?.setMap(map);
}

/**
 * Projette les PNJ proches à l'écran pour dessiner leurs étiquettes dans le HUD (au-dessus du décor).
 * Une étiquette reste visible même si le corps du PNJ est masqué par une maison ou un rocher.
 */
function updateNpcLabels(): void {
  if (!scene || !camera || !hud || !catalog || !self) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (w <= 0 || h <= 0) return;
  camera.viewport.toGlobalToRef(w, h, labelViewport); // renvoie la vue d'origine (0..1), pas le résultat
  const matrix = scene.getTransformMatrix();
  shownLabels.length = 0;
  for (const l of npcLabels) {
    const d = Math.hypot(l.at.x - predicted.x, l.at.z - predicted.z);
    l.marker = npcMarkers[l.id] ?? 'none';
    if (d > (l.marker === 'none' ? 12 : 34) || (l.id === 'foyer' && !homeOpen())) continue; // de loin, seuls ceux qui ont à faire avec toi
    l.at.y = groundY(l.at.x, l.at.z) + 3.05; // la progression arrive avant que le monde soit construit
    const p = Vector3.ProjectToRef(l.at, identityMatrix, matrix, labelViewport, labelPoint);
    if (p.z < 0 || p.z > 1 || p.x < -40 || p.x > w + 40 || p.y < -40 || p.y > h + 40) continue;
    l.dist = d;
    l.x = p.x; l.y = p.y;
    shownLabels.push(l);
  }
  hud.setNpcLabels(shownLabels.sort((a, b) => a.dist - b.dist));
}
let npcLabels: Array<NpcLabelView & { at: Vector3 }> = [];
const shownLabels: NpcLabelView[] = [];
const labelViewport = new Viewport(0, 0, 0, 0), labelPoint = new Vector3();

// ---------------------------------------------------------------------------
// HUD vivant : exploration, mini-carte, cible, lieu, buts des quêtes. 5 à 10 fois par seconde, jamais par image.
// ---------------------------------------------------------------------------
let exploreGrid: ExploreGrid | null = null;
let explored: Uint8Array = new Uint8Array(0);
let trackedGoals: Array<Goal | null> = [];
let rememberedLevel = 0; // niveau déjà noté sur l'écran de lancement
let lastLiveHud = 0, liveTurn = 0;
let place = '-', placeSince = 0;
const placeShown = new Map<string, number>(); // dernier bandeau de chaque lieu

/** Bandeau d'un lieu, une fois par `every` ms au plus : on passe et repasse une lisière. */
function announce(key: string, every: number, view: Parameters<Hud['showPlace']>[0]): void {
  const now = performance.now();
  if (now - (placeShown.get(key) ?? -Infinity) < every) return;
  placeShown.set(key, now);
  hud?.showPlace(view);
}

function updateLiveHud(now: number): void {
  if (!hud || !catalog || !exploreGrid || !self || now - lastLiveHud < 100) return;
  lastLiveHud = now;
  const { x, z } = predicted;
  // Mêmes cellules que le serveur : la carte se découvre sans attendre de message.
  const cell = discoverAt(exploreGrid, explored, x, z);
  if (cell >= 0) {
    hud.revealMap(cell);
    const poi = POIS.find((p) => cellIndexAt(exploreGrid!, p.x, p.z) === cell);
    if (poi) hud.showPlace({ title: poi.name, subtitle: poi.text, tone: 'poi' });
  }
  hud.tickMap(mapLive());
  if (++liveTurn % 2) return;
  if (myLevel !== rememberedLevel) rememberLevel(selfToken, (rememberedLevel = myLevel));

  const aim = isDead ? undefined : aimedMob(ABILITIES.basic.range) ?? aimedMob(ABILITIES.skill.range);
  const type = aim && catalog.mobs.find((m) => m.type === aim.type);
  hud.setTarget(aim ? { name: type?.name ?? 'Monstre', level: aim.level, hp: aim.hp, maxHp: aim.maxHp, elite: type?.elite === true, levelDelta: aim.level - myLevel, windup: aim.state === 'windup' } : null);
  hud.setGoals(trackedGoals.map((g) => g && goalView(predicted, g)));
  guide();

  const here = placeAt(catalog.zones, catalog.village.safeRadius, x, z);
  if (here.id !== place) { place = here.id; placeSince = now; }
  else if (placeSince > 0 && now - placeSince > 500) {
    placeSince = 0;
    hud.setZone(here.name, here.sub);
    updateQuestUi(); // les quêtes d'ici passent en tête
    const hard = here.levelMin > myLevel + 2;
    if (here.id) announce(here.id, 120_000, { title: here.name, subtitle: hard ? `${here.sub}, bien au-dessus du tien` : here.sub, tone: hard ? 'danger' : 'zone' });
  }
  // Arrêté par la lisière d'une zone verrouillée : dire laquelle, et ce qui l'ouvre
  const ax = x + Math.sin(self.targetRot) * 1.5, az = z + Math.cos(self.targetRot) * 1.5;
  const wall = self.moving && isLockedAtFrom(x, z, ax, az) ? catalog.zones.find((v) => v.id === zoneIdAt(catalog!.zones, ax, az)) : undefined;
  if (wall?.from) {
    const from = catalog.zones.find((v) => v.id === wall.from);
    announce(`!${wall.id}`, 20_000, { title: wall.name, subtitle: `Verrouillée : explore ${from?.name ?? wall.from} à ${UNLOCK_RATIO * 100} % (${Math.floor(zoneProgress(exploreGrid, explored, wall.from) * 100)} % pour l’instant).`, tone: 'danger' });
  }
}

/** Premiers pas (tips.ts) : un conseil à la fois, jusqu'au niveau 3. Cinq fois par seconde, jamais derrière une feuille. */
function guide(): void {
  if (!hud || hud.isModalOpen || altitude > 0) return;
  walked += Math.min(2, Math.hypot(predicted.x - lastStep.x, predicted.z - lastStep.z)); // un transport n'est pas une marche
  lastStep.x = predicted.x; lastStep.z = predicted.z;
  tipShown += 0.2;
  const next = myLevel > 2 ? undefined : advise(tip, tipsSeen, {
    walked, hits, shown: tipShown,
    questing: myQuests.some((q) => q.completedAt === undefined),
    prey: lastMobs.some((m) => m.hp > 0 && Math.hypot(m.x - predicted.x, m.z - predicted.z) < 12),
    hurt: !isDead && myHp < myMaxHp / 2,
  });
  if (next !== tip) { tip = next; tipShown = 0; saveSeen(tipsSeen); }
  hud.setAdvice(tip ? (COARSE_POINTER ? tip.touch : tip.keys) : null, () => { if (tip) tipsSeen.add(tip.id); });
}
const tipsSeen = loadSeen(), lastStep = { x: 0, z: 0 };
let tip: Tip | undefined, tipShown = 0, walked = 0, hits = 0;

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
  const prime = progress.bounty;
  myQuests = prime?.accepted ? [...progress.quests, { id: prime.id, progress: [prime.progress], acceptedAt: 0 }] : progress.quests;
  myEncounter = progress.encounter ?? null;
  npcSystem?.setTransient(myEncounter);
  npcLabels = [...npcsNow(), ...(catalog?.home ? [{ ...HOME, id: 'foyer', name: 'Ton foyer' }] : [])]
    .map((n) => ({ id: n.id, name: n.name, marker: 'none', dist: 0, x: 0, y: 0, at: new Vector3(n.x, 0, n.z) }));
  updateQuestUi();
  if (hud?.isJournalOpen) hud.refreshJournal(journalView());
  const home = hud?.isHomeOpen ? homeSheetView() : null;
  if (home) hud?.refreshHome(home);
  if (hud?.isNpcOpen && currentNpcId) {
    const view = npcDialogView(currentNpcId);
    if (view) hud.refreshNpcDialog(view);
  }
}

function nearestNpc(): { id: string; name: string } | null {
  let best: { id: string; name: string; dist: number } | null = null;
  for (const n of npcsNow()) {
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
    onAccept: (id) => sendQuest('accept', id, npcId),
    onTurnIn: (id) => sendQuest('turnin', id, npcId),
    onBuy: (item) => send({ t: 'shop', action: 'buy', item, npc: npcId }),
    onSell: (item, count) => send({ t: 'shop', action: 'sell', item, count, npc: npcId }),
    onUpgrade: (slot) => send({ t: 'shop', action: 'upgrade', slot }),
    onGarden: (action, seed) => send({ t: 'shop', action, seed, npc: npcId }),
  });
}

/** Heure serveur estimée (ms) : horloge client moins le décalage suivi (welcome, puis chaque snapshot v2). */
const serverNow = (): number => performance.now() - clockDelta;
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
  const near = nearestNpc(), passage = near ? null : nearestShortcut(predicted.x, predicted.z);
  if (near) openNpc(near.id);
  else if (passage) send({ t: 'use', item: `${SHORTCUT_PREFIX}${passage.shortcut.id}` });
  else if (atHome()) toggleHome();
  else hud?.toast('info', 'Aucun habitant ni passage à portée.');
}

/** Contenu des cartes : catalogue, exploration, marqueurs et buts, d'après la dernière progression. */
function mapData(): MapData | null {
  if (!catalog || !exploreGrid) return null;
  const cat = catalog;
  return {
    zones: cat.zones,
    npcs: cat.npcs.map((n) => ({ id: n.id, name: n.name, role: n.role, x: n.x, z: n.z, marker: npcMarkers[n.id] ?? 'none' })),
    quests: cat.quests.map((q) => ({
      title: q.title, zone: q.zone,
      state: questDone(q.id) ? 'done' : myQuests.some((o) => o.id === q.id) ? 'active' : offered(q) ? 'open' : 'later',
    })),
    visitor: myEncounter,
    goals: trackedGoals.filter((g) => g !== null),
    safeRadius: cat.village.safeRadius,
    unlocked: unlockedZoneIds ?? cat.zones.filter((z) => !z.from).map((z) => z.id),
    grid: exploreGrid,
    explored,
    elites: new Set(cat.mobs.filter((m) => m.elite).map((m) => m.type)),
  };
}

/** Positions vivantes : joueur, voisins et monstres (v2 : ceux de la zone d'intérêt, les seuls que le serveur envoie). */
function mapLive(): MapLive {
  return { x: predicted.x, z: predicted.z, rot: self?.targetRot ?? 0, mobs: lastMobs, players: Array.from(remotes.values(), (a) => a.root.position) };
}

function toggleMap(): void {
  if (!hud) return;
  if (hud.isMapOpen) { hud.closeModal(); return; }
  if (hud.isModalOpen) return;
  if (!exploreGrid) { hud.toast('info', 'La carte arrive avec la connexion au serveur.'); return; }
  hud.openMap(mapLive());
}

function toggleJournal(): void {
  if (!hud) return;
  if (hud.isJournalOpen) { hud.closeModal(); return; }
  if (hud.isNpcOpen) hud.closeModal();
  hud.openJournal(journalView(), {
    onAbandon: (id) => sendQuest('abandon', id),
    onUse: (item) => send({ t: 'use', item }),
  });
}

/** La chaumière du village est le foyer du joueur : sa feuille s'ouvre à sa porte, au clavier ou depuis le menu. */
const HOME = VILLAGE_HOUSES.find((h) => h.style === 'chaumiere')!;
/** Rien à y faire avant le niveau de sa première pièce : ni étiquette ni bouton. */
const homeOpen = (): boolean => (catalog?.home?.rooms[0]?.minLevel ?? Infinity) <= myLevel;
const atHome = (): boolean => homeOpen() && Math.hypot(predicted.x - HOME.x, predicted.z - HOME.z) < HOME.r + 2;

function homeSheetView(): HomeSheetView | null {
  if (!catalog?.home) return null;
  const count = (n: number, what: string): string => `${n} ${n > 1 ? what.replace(/\S+/g, '$&s') : what}`;
  const found = myClog?.discovered ?? 0;
  return {
    ...homeSheetEntries(catalog.home, myProgress?.home, myLevel, myGold, myItems, found, (id) => itemDef(id)?.name ?? id),
    trophies: [
      count(catalog.mobs.reduce((n, m) => n + (m.elite ? myClog?.bestiary[m.type]?.kills ?? 0 : 0), 0), 'élite vaincue'),
      count(myQuests.filter((q) => q.completedAt !== undefined).length, 'quête rendue'),
      count(Object.values(myClog?.exploration ?? {}).filter((pct) => pct > 0).length, 'zone explorée'),
      count(found, 'découverte'),
    ],
  };
}

function toggleHome(): void {
  if (!hud) return;
  if (hud.isHomeOpen) { hud.closeModal(); return; }
  if (hud.isModalOpen) return;
  const view = homeSheetView();
  if (view) hud.openHome(view, (id) => send({ t: 'use', item: `foyer:build:${id}` }));
  else hud.toast('info', 'Ton foyer arrive avec la connexion au serveur.');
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
