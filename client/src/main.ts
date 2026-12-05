// MMORPG Web 3D — monde type WoW stylisé + personnages + PWA + sync serveur autoritaire.
// LANCEMENT (écran + slots + design) -> monde procédural WoW -> sync + perf. Cf. README/docs.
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
  PointLight,
  type Mesh,
} from '@babylonjs/core';

import { InputManager } from './input';
import { Hud } from './hud';
import { Launch } from './launch';
import { buildWoWWorld } from './world';
import { createCharacter, parseDesign, type Character, type CharacterDesign } from './character';
import type { ClientToServer, ServerPlayer, ServerToClient } from './protocol';
import {
  applyMove, reconcile, pushSnapshot, sampleSnapshot, interpRenderTime, type PendingInput, type Snapshot,
} from './net/sync';
import { registerSW } from 'virtual:pwa-register';

// PWA : enregistrement via virtual:pwa-register (injectRegister désactivé dans vite.config).
// registerType 'autoUpdate' -> reload auto quand un nouveau SW prend la main (corrige le
// script injecté minimal qui laissait la page tourner sur l'ancien précache).
registerSW({ immediate: true });

const WORLD_RADIUS_DEFAULT = 50;
const SPEED_DEFAULT = 6;
const SEND_HZ = 30;
const MAX_PENDING = 120;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const LIGHT_GRAPHICS = true; // on reste PWA + pas gourmand
const lowPerf = LIGHT_GRAPHICS || (navigator.hardwareConcurrency ?? 4) <= 4 || matchMedia('(pointer: coarse)').matches;

const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
const hudMount = document.getElementById('hud-root') as HTMLElement;

// Canvas caché pendant le lancement.
canvas.style.display = 'none';

// ---------------------------------------------------------------------------
// ÉCRAN DE LANCEMENT (amélioré : slots + design + aperçu + PWA)
// ---------------------------------------------------------------------------
const launchMount = document.createElement('div');
document.body.appendChild(launchMount);

let launch: Launch | null = new Launch(launchMount, (res) => {
  launch?.dispose();
  launch = null;
  launchMount.remove();
  void enterWorld(res.design, res.name);
});

// ---------------------------------------------------------------------------
// Monde + rendu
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
let shadows: ShadowGenerator | null = null;
let camera: FreeCamera | null = null;
let hud: Hud | null = null;
let input: InputManager | null = null;

let self: Actor | null = null;
const remotes = new Map<string, Actor>();

let worldRadius = WORLD_RADIUS_DEFAULT;
let speed = SPEED_DEFAULT;
let selfId: string | null = null;

// sync state
let online = false;
let ws: WebSocket | null = null;
let seq = 0;
let lastSend = 0;
let predicted = { x: 0, z: 0 };
let pending: PendingInput[] = [];
let localPos = { x: 0, z: 0 };
let localRot = 0;
let prevTime = performance.now();
let bossMesh: Mesh | null = null;
let bossMarker: TransformNode | null = null;
let bossLight: PointLight | null = null;
let bossInfo: { name: string; hp: number; maxHp: number; level: number; tier: number; marker: string } | null = null;

const wsUrl =
  (import.meta.env.VITE_WS_URL as string | undefined) ??
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:2567`;

async function enterWorld(design: CharacterDesign, name: string): Promise<void> {
  canvas.style.display = 'block';

  // perf
  engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true, powerPreference: 'high-performance', adaptToDeviceRatio: true, antialias: !lowPerf });
  engine.setHardwareScalingLevel(lowPerf ? 1.5 : 1);
  engine.enableOfflineSupport = false;

  scene = new Scene(engine);
  scene.clearColor = new Color4(0.04, 0.06, 0.12, 1);
  scene.performancePriority = ScenePerformancePriority.Intermediate;
  scene.skipPointerMovePicking = true;
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = reducedMotion ? 0.004 : 0.006;
  scene.fogColor = new Color3(0.45, 0.6, 0.78);

  input = new InputManager(window);
  hud = new Hud(hudMount, input, { onFullscreen: toggleFullscreen });

  // lumières + ombres WoW
  const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), scene);
  hemi.intensity = 0.7; hemi.groundColor = new Color3(0.12, 0.14, 0.18);
  const sun = new DirectionalLight('sun', new Vector3(-0.6, -1, -0.4), scene);
  sun.position = new Vector3(40, 70, 30); sun.intensity = 1.15;
  shadows = new ShadowGenerator(512, sun);
  shadows.useBlurExponentialShadowMap = !reducedMotion && !lowPerf; shadows.blurKernel = 16;

  // MONDE WoW procédural
  buildWoWWorld(scene, { radius: worldRadius, reducedMotion, lowPerf, shadows });

  // caméra top-down douce
  const CAM_OFFSET = new Vector3(0, 18, 12);
  camera = new FreeCamera('cam', new Vector3(0, 18, 12), scene);
  camera.minZ = 0.1; camera.inputs.clear(); scene.activeCamera = camera;
  (camera as unknown as { _off: Vector3 })._off = CAM_OFFSET;

  // SELF personnage stylisé + ombre
  const char = createCharacter(scene, design, name);
  char.root.getChildMeshes().forEach((m) => shadows?.addShadowCaster(m));
  self = { root: char.root, char, targetPos: new Vector3(0, 0, 0), targetRot: 0, name };
  predicted = { x: 0, z: 0 }; localPos = { x: 0, z: 0 };

  // boucle
  scene.onBeforeRenderObservable.add(onFrame);
  engine.runRenderLoop(() => scene!.render());

  window.addEventListener('resize', () => engine?.resize());
  window.addEventListener('orientationchange', () => window.setTimeout(() => engine?.resize(), 200));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { engine?.resize(); prevTime = performance.now(); } });

  hud.setStatus('Chargement du monde…');
  connect(name, design);
}

function onFrame(): void {
  if (!scene || !engine || !self || !camera || !input || !hud) return;
  const now = performance.now();
  const dt = Math.min((now - prevTime) / 1000, 0.05);
  prevTime = now;

  const move = input.getMove();
  const moving = Math.hypot(move.x, move.z) > 0.001;

  if (online) {
    if (now - lastSend > 1000 / SEND_HZ) {
      const sendDt = lastSend === 0 ? 1 / SEND_HZ : Math.min((now - lastSend) / 1000, 0.1);
      lastSend = now; seq += 1;
      const pi: PendingInput = { seq, dx: move.x, dz: move.z, dt: sendDt };
      if (moving) { predicted = applyMove(predicted, move.x, move.z, sendDt, speed, worldRadius); pending.push(pi); if (pending.length > MAX_PENDING) pending = pending.slice(-MAX_PENDING); }
      send({ t: 'input', dx: move.x, dz: move.z, seq });
    }
    self.targetPos.set(predicted.x, 0, predicted.z);
  } else {
    if (moving) {
      localPos = applyMove(localPos, move.x, move.z, dt, speed, worldRadius);
      const len = Math.hypot(move.x, move.z) || 1; localRot = Math.atan2(move.x / len, move.z / len);
    }
    self.targetPos.set(localPos.x, 0, localPos.z); self.targetRot = localRot;
  }

  // self smoothing + anim
  smoothActor(self, dt, 14);
  self.char.update(dt, moving, now);

  // remotes interpolation + anim
  const renderTime = interpRenderTime(now);
  for (const [, a] of remotes) {
    if (a.buf) { const s = sampleSnapshot(a.buf, renderTime); if (s) { a.root.position.set(s.x, 0, s.z); a.targetRot = s.rot; } }
    smoothRot(a, dt, 12);
    a.char.update(dt, true, now);
  }

  // caméra
  const target = self.root.position;
  const off = (camera as unknown as { _off: Vector3 })._off;
  camera.position = Vector3.Lerp(camera.position, target.add(off), reducedMotion ? 1 : Math.min(1, dt * 6));
  camera.setTarget(target.add(new Vector3(0, 1.2, 0)));

}

function smoothActor(a: Actor, dt: number, rate: number): void {
  const k = Math.min(1, dt * rate);
  a.root.position = Vector3.Lerp(a.root.position, a.targetPos, k);
  smoothRot(a, dt, rate);
}
function smoothRot(a: Actor, dt: number, rate: number): void {
  let d = a.targetRot - a.root.rotation.y; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
  a.root.rotation.y += d * Math.min(1, dt * rate);
}

// ---------------------------------------------------------------------------
// Réseau (inchangé : autoritaire + ackSeq + serverTime + réconciliation + interp)
// ---------------------------------------------------------------------------
function send(msg: ClientToServer): void { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); }

function connect(name: string, design: CharacterDesign): void {
  let connectTimeout = 0;
  try { ws = new WebSocket(wsUrl); } catch { goOffline('Mode hors-ligne (solo).'); return; }
  connectTimeout = window.setTimeout(() => { if (!online) { try { ws?.close(); } catch { /* noop */ } goOffline('Mode hors-ligne (solo).'); } }, 1500);

  ws.addEventListener('open', () => { window.clearTimeout(connectTimeout); online = true; send({ t: 'hello', name }); hud?.setStatus('Connecté. Déplace-toi avec ZQSD / flèches.'); });
  ws.addEventListener('message', (ev) => onServerMessage(ev.data as string, design));
  ws.addEventListener('close', () => { window.clearTimeout(connectTimeout); if (online) goOffline('Déconnecté — hors-ligne.'); });
  ws.addEventListener('error', () => { /* close suit */ });
}

function goOffline(msg: string): void {
  online = false; pending = [];
  for (const [, a] of remotes) a.root.dispose(false, true); remotes.clear();
  localPos = { ...predicted }; hud?.setStatus(msg);
}

function onServerMessage(raw: string, selfDesign: CharacterDesign): void {
  let msg: ServerToClient; try { msg = JSON.parse(raw) as ServerToClient; } catch { return; }
  if (!scene) return;
  switch (msg.t) {
    case 'welcome': {
      selfId = msg.id; speed = msg.speed; if (msg.worldRadius > 0) worldRadius = msg.worldRadius;
      const me = msg.players.find((p) => p.id === selfId);
      if (me) { predicted = { x: me.x, z: me.z }; self?.targetPos.set(me.x, 0, me.z); self?.root.position.set(me.x, 0, me.z); }
      pending = []; for (const p of msg.players) upsertRemote(p, selfDesign);
      const ids = new Set(msg.players.map((p) => p.id)); for (const [id, a] of remotes) if (!ids.has(id)) { a.root.dispose(false, true); remotes.delete(id); }
      hud?.setStatus('Connecté. Monde chargé.');
      break;
    }
    case 'join': upsertRemote(msg.player, selfDesign); break;
    case 'leave': { const a = remotes.get(msg.id); if (a) { a.root.dispose(false, true); remotes.delete(msg.id); } break; }
    case 'state': {
      const now = performance.now(); let selfAck = -1;
      for (const p of msg.players) { if (p.id === selfId) selfAck = p.ackSeq ?? selfAck; else upsertRemote(p, selfDesign, now); }
      if (selfAck >= 0) { const me = msg.players.find((p) => p.id === selfId); if (me) { const r = reconcile({ x: me.x, z: me.z }, selfAck, pending, speed, worldRadius); predicted = r.pos; pending = r.pending; self?.targetPos.set(predicted.x, 0, predicted.z); } }
      applyBoss(msg.boss ?? null);
      break;
    }
    case 'pong': break;
    case 'bossDefeated': hud?.setStatus(`Boss vaincu ! (tier ${msg.tier}) — un monstre plus fort apparaît…`); break;
  }
}

function upsertRemote(p: ServerPlayer, selfDesign: CharacterDesign, now = performance.now()): void {
  if (p.id === selfId || !scene) return;
  let a = remotes.get(p.id);
  if (!a) {
    const design = parseDesign((p as { design?: string }).design) ?? { ...selfDesign };
    const ch = createCharacter(scene, design, p.id); ch.root.getChildMeshes().forEach((m) => shadows?.addShadowCaster(m));
    a = { root: ch.root, char: ch, targetPos: ch.root.position.clone(), targetRot: 0, name: p.name, buf: [] }; remotes.set(p.id, a);
  }
  a.name = p.name; if (a.buf) pushSnapshot(a.buf, { time: now, x: p.x, z: p.z, rot: p.rot });
}

function applyBoss(b: null | { id: string; name: string; x: number; z: number; hp: number; maxHp: number; level: number; tier: number; marker: string }): void {
  if (!scene) return;
  if (!b || b.hp <= 0) { bossInfo = null; bossMesh?.setEnabled(false); bossMarker?.setEnabled(false); bossLight?.setEnabled(false); return; }
  bossInfo = { name: b.name, hp: b.hp, maxHp: b.maxHp, level: b.level, tier: b.tier, marker: b.marker };
  if (!bossMesh) {
    bossMesh = MeshBuilder.CreateCapsule('boss', { height: 4, radius: 1.4, tessellation: 12 }, scene);
    const m = new PBRMaterial('bossMat', scene); m.albedoColor = new Color3(0.5, 0.1, 0.12); m.roughness = 0.5; m.emissiveColor = new Color3(0.2, 0.02, 0.02); bossMesh.material = m;
    bossMarker = new TransformNode('bossMarker', scene);
    bossLight = new PointLight('bossLight', new Vector3(0, 3, 0), scene); bossLight.diffuse = new Color3(1, 0.3, 0.3); bossLight.intensity = 1.2; bossLight.range = 18;
    shadows?.addShadowCaster(bossMesh);
  }
  bossMesh.setEnabled(true); bossMesh.position.set(b.x, 2, b.z);
  bossMarker?.setEnabled(true); if (bossMarker) bossMarker.position.set(b.x, 0, b.z);
  if (bossLight) { bossLight.setEnabled(true); bossLight.position.set(b.x, 3, b.z); }
  // barre HP + nom + marqueur accessible (texte + symbole + couleur + lumière, pas couleur seule)
  hud?.setBoss(bossInfo);
}

// ---------------------------------------------------------------------------
// PWA / plein écran
// ---------------------------------------------------------------------------
function toggleFullscreen(): void { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => undefined); else document.exitFullscreen?.().catch(() => undefined); }
window.addEventListener('beforeunload', () => { input?.dispose(window); try { ws?.close(); } catch { /* noop */ } engine?.dispose(); });
