// MMORPG Web 3D — prototype accessible (Babylon.js + PWA + WS).
// Scène 3D stylisée low-poly PBR, déplacement clavier + tactile, sync serveur autoritaire,
// repli hors-ligne solo si le serveur n'est pas joignable. Cf. README.md.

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
  MeshBuilder,
  PBRMaterial,
  FreeCamera,
  TransformNode,
  type Mesh,
} from '@babylonjs/core';

import { InputManager } from './input';
import { Hud } from './hud';
import type { ClientToServer, ServerPlayer, ServerToClient } from './protocol';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const WORLD_RADIUS_DEFAULT = 50;
const SPEED_DEFAULT = 6; // unités/sec
const PALETTE = {
  self: new Color3(0.25, 0.55, 0.95),
  remote: new Color3(0.95, 0.55, 0.25),
  ground: new Color3(0.16, 0.2, 0.18),
  sky: new Color4(0.04, 0.06, 0.12, 1),
};

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
const hudMount = document.getElementById('hud-root') as HTMLElement;

const engine = new Engine(canvas, true, {
  preserveDrawingBuffer: true,
  stencil: true,
  powerPreference: 'high-performance',
  adaptToDeviceRatio: true,
});
// Pas de sur-consommation GPU sur mobile.
engine.setHardwareScalingLevel(1);

const scene = new Scene(engine);
scene.clearColor = PALETTE.sky;
scene.performancePriority = ScenePerformancePriority.Intermediate;
scene.fogMode = Scene.FOGMODE_EXP2;
scene.fogDensity = reducedMotion ? 0.004 : 0.008;
scene.fogColor = new Color3(0.04, 0.06, 0.12);

const input = new InputManager(window);
const hud = new Hud(hudMount, input, { onFullscreen: toggleFullscreen });

// ---------------------------------------------------------------------------
// Lumières & ombres (rendu 3D qualité)
// ---------------------------------------------------------------------------
const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), scene);
hemi.intensity = 0.65;
hemi.groundColor = new Color3(0.1, 0.12, 0.16);

const sun = new DirectionalLight('sun', new Vector3(-0.6, -1, -0.4), scene);
sun.position = new Vector3(30, 50, 20);
sun.intensity = 1.1;
const shadows = new ShadowGenerator(1024, sun);
shadows.useBlurExponentialShadowMap = !reducedMotion;
shadows.blurKernel = 16;

// ---------------------------------------------------------------------------
// Monde
// ---------------------------------------------------------------------------
let worldRadius = WORLD_RADIUS_DEFAULT;
const world = new TransformNode('world', scene);

const groundMat = new PBRMaterial('groundMat', scene);
groundMat.albedoColor = PALETTE.ground;
groundMat.metallic = 0;
groundMat.roughness = 0.95;

let ground: Mesh = buildGround(worldRadius);

function buildGround(radius: number): Mesh {
  const g = MeshBuilder.CreateGround('ground', { width: radius * 2, height: radius * 2, subdivisions: 1 }, scene);
  g.material = groundMat;
  g.receiveShadows = true;
  g.parent = world;
  return g;
}

function setWorldRadius(radius: number): void {
  if (radius <= 0 || radius === worldRadius) return;
  worldRadius = radius;
  ground.dispose();
  ground = buildGround(worldRadius);
}

// Marqueur de centre (repère spatial, pas d'info uniquement colorée : forme distincte).
const center = MeshBuilder.CreateCylinder('center', { height: 0.2, diameter: 4, tessellation: 6 }, scene);
center.position.y = 0.1;
center.material = makePbr('centerMat', new Color3(0.5, 0.5, 0.55));
center.parent = world;

// ---------------------------------------------------------------------------
// Caméra (suivi top-down doux, pas d'input caméra pour rester simple/accessible)
// ---------------------------------------------------------------------------
const CAM_OFFSET = new Vector3(0, 16, 11);
const camera = new FreeCamera('cam', new Vector3(0, 16, 11), scene);
camera.minZ = 0.1;
camera.inputs.clear(); // pas de contrôle caméra concurrent
scene.activeCamera = camera;

// ---------------------------------------------------------------------------
// Joueurs
// ---------------------------------------------------------------------------
interface Actor {
  root: TransformNode;
  body: Mesh;
  targetPos: Vector3;
  targetRot: number;
  name: string;
}

const remotes = new Map<string, Actor>();

function makePbr(name: string, color: Color3): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = color;
  m.metallic = 0.05;
  m.roughness = 0.6;
  return m;
}

function createActor(name: string, color: Color3, x: number, z: number): Actor {
  const root = new TransformNode(`actor_${name}`, scene);
  root.parent = world;

  const body = MeshBuilder.CreateCapsule(`body_${name}`, { height: 1.8, radius: 0.5, tessellation: 12 }, scene);
  body.position.y = 0.9;
  body.material = makePbr(`mat_${name}`, color);
  body.parent = root;
  body.receiveShadows = true;
  shadows.addShadowCaster(body);

  // Petit "nez" pour lire l'orientation sans dépendre de la couleur seule.
  const nose = MeshBuilder.CreateCylinder(`nose_${name}`, { height: 0.4, diameterBottom: 0.3, diameterTop: 0, tessellation: 8 }, scene);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, 0.9, 0.55);
  nose.material = makePbr(`noseMat_${name}`, new Color3(1, 1, 1));
  nose.parent = root;

  root.position.set(x, 0, z);
  return { root, body, targetPos: root.position.clone(), targetRot: 0, name };
}

// Self
let selfId: string | null = null;
const self = createActor('self', PALETTE.self, 0, 0);
let selfName = 'Joueur';
let localPos = new Vector3(0, 0, 0); // mode hors-ligne
let localRot = 0;

// ---------------------------------------------------------------------------
// Réseau
// ---------------------------------------------------------------------------
let online = false;
let ws: WebSocket | null = null;
let seq = 0;
let speed = SPEED_DEFAULT;
let lastSend = 0;

const wsUrl =
  (import.meta.env.VITE_WS_URL as string | undefined) ??
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:2567`;

function send(msg: ClientToServer): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function connect(): void {
  try {
    ws = new WebSocket(wsUrl);
  } catch {
    goOffline('Mode hors-ligne (solo) — serveur injoignable.');
    return;
  }

  const connectTimeout = window.setTimeout(() => {
    if (!online) {
      try { ws?.close(); } catch { /* noop */ }
      goOffline('Mode hors-ligne (solo) — pas de serveur.');
    }
  }, 1500);

  ws.addEventListener('open', () => {
    window.clearTimeout(connectTimeout);
    online = true;
    send({ t: 'hello', name: selfName });
    hud.setStatus('Connecté. Déplace-toi avec ZQSD / WASD / flèches.');
  });

  ws.addEventListener('message', (ev) => onServerMessage(ev.data));

  ws.addEventListener('close', () => {
    window.clearTimeout(connectTimeout);
    if (online) goOffline('Déconnecté — mode hors-ligne (solo).');
  });

  ws.addEventListener('error', () => {
    // 'close' suit ; on évite de dupliquer.
  });
}

function goOffline(msg: string): void {
  online = false;
  for (const [, a] of remotes) disposeActor(a);
  remotes.clear();
  hud.setStatus(msg);
}

function disposeActor(a: Actor): void {
  a.root.dispose(false, true);
}

function onServerMessage(raw: string): void {
  let msg: ServerToClient;
  try { msg = JSON.parse(raw) as ServerToClient; } catch { return; }

  switch (msg.t) {
    case 'welcome': {
      selfId = msg.id;
      speed = msg.speed;
      setWorldRadius(msg.worldRadius);
      for (const p of msg.players) upsertRemote(p);
      // retire les remotes non listés
      const ids = new Set(msg.players.map((p) => p.id));
      for (const [id, a] of remotes) if (!ids.has(id)) { disposeActor(a); remotes.delete(id); }
      break;
    }
    case 'join':
      upsertRemote(msg.player);
      break;
    case 'leave': {
      const a = remotes.get(msg.id);
      if (a) { disposeActor(a); remotes.delete(msg.id); }
      break;
    }
    case 'state': {
      for (const p of msg.players) {
        if (p.id === selfId) {
          self.targetPos.set(p.x, 0, p.z);
          self.targetRot = p.rot;
        } else {
          upsertRemote(p);
        }
      }
      break;
    }
    case 'pong':
      break;
  }
}

function upsertRemote(p: ServerPlayer): void {
  if (p.id === selfId) return;
  let a = remotes.get(p.id);
  if (!a) {
    a = createActor(p.id, PALETTE.remote, p.x, p.z);
    remotes.set(p.id, a);
  }
  a.name = p.name;
  a.targetPos.set(p.x, 0, p.z);
  a.targetRot = p.rot;
}

// ---------------------------------------------------------------------------
// Compétence (placeholder accessible : indicateur visuel, pas de timing serré)
// TODO gameplay : 2-3 compétences max, portée large, validation serveur.
// ---------------------------------------------------------------------------
interface Effect { mesh: Mesh; life: number; maxLife: number; }
const effects: Effect[] = [];

function castAbility(): void {
  const pos = self.root.position.clone();
  const ring = MeshBuilder.CreateTorus('fx', { diameter: 2, thickness: 0.12, tessellation: 24 }, scene);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(pos.x, 0.1, pos.z);
  ring.material = makePbr('fxMat', new Color3(0.6, 0.8, 1));
  ring.isPickable = false;
  effects.push({ mesh: ring, life: 0, maxLife: reducedMotion ? 0.25 : 0.5 });
  hud.setStatus('Compétence !');
}

// ---------------------------------------------------------------------------
// Boucle de rendu
// ---------------------------------------------------------------------------
scene.onBeforeRenderObservable.add(() => {
  const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);

  const move = input.getMove();
  const moving = Math.hypot(move.x, move.z) > 0.001;

  if (online) {
    // Envoi d'inputs (throttle ~30/s). Le serveur reste autoritaire.
    const now = performance.now();
    if (now - lastSend > 33) {
      seq += 1;
      send({ t: 'input', dx: move.x, dz: move.z, seq });
      lastSend = now;
    }
  } else {
    // Mode hors-ligne : simulation locale.
    if (moving) {
      localPos.x = clamp(localPos.x + move.x * speed * dt, -worldRadius, worldRadius);
      localPos.z = clamp(localPos.z + move.z * speed * dt, -worldRadius, worldRadius);
      localRot = Math.atan2(move.x, move.z);
    }
    self.targetPos.copyFrom(localPos);
    self.targetRot = localRot;
  }

  if (input.consumeAction()) castAbility();

  // Self : smoothing vers cible (serveur ou local).
  smoothActor(self, dt, 14);

  // Remotes : interpolation.
  for (const [, a] of remotes) smoothActor(a, dt, 10);

  // Caméra suit le self.
  const target = self.root.position;
  const desired = target.add(CAM_OFFSET);
  camera.position = Vector3.Lerp(camera.position, desired, reducedMotion ? 1 : Math.min(1, dt * 6));
  camera.setTarget(target.add(new Vector3(0, 1, 0)));

  // Effets.
  for (let i = effects.length - 1; i >= 0; i--) {
    const fx = effects[i];
    fx.life += dt;
    const k = fx.life / fx.maxLife;
    fx.mesh.scaling.setAll(1 + k * 2);
    (fx.mesh.material as PBRMaterial).alpha = 1 - k;
    if (k >= 1) { fx.mesh.dispose(); effects.splice(i, 1); }
  }
});

function smoothActor(a: Actor, dt: number, rate: number): void {
  const k = Math.min(1, dt * rate);
  a.root.position = Vector3.Lerp(a.root.position, a.targetPos, k);
  // interpolation angulaire courte
  let d = a.targetRot - a.root.rotation.y;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  a.root.rotation.y += d * k;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// PWA / plein écran
// ---------------------------------------------------------------------------
function toggleFullscreen(): void {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => undefined);
  } else {
    document.exitFullscreen?.().catch(() => undefined);
  }
}

window.addEventListener('resize', () => engine.resize());
window.addEventListener('orientationchange', () => window.setTimeout(() => engine.resize(), 200));

// Réveil réseau quand on revient au premier plan (mobile/PWA).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') engine.resize();
});

window.addEventListener('beforeunload', () => {
  input.dispose(window);
  try { ws?.close(); } catch { /* noop */ }
  engine.dispose();
});

// ---------------------------------------------------------------------------
// Go
// ---------------------------------------------------------------------------
hud.setStatus('Chargement…');
connect();
engine.runRenderLoop(() => scene.render());

// Expose pour debug (non requis).
if (import.meta.env.DEV) {
  (window as unknown as { __scene: Scene }).__scene = scene;
}
