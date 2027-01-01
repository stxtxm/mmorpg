import { describe, it, expect } from 'vitest';
import type { Scene } from '@babylonjs/core/scene';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import {
  ball, box, CHARACTER_PRESETS, createCharacter, cyl, DEFAULT_DESIGN, designForAdventurer, gem, hoop, loft, shell, solid, strand, v3,
  type Character, type CharacterAnimInput, type CharacterDesign, type CharacterRig,
} from '../client/src/character';
import { buildQuestMarkers3D, createUniqueNpcModel, NPC_LOOKS } from '../client/src/npc-models';
import { tone } from '../client/src/paint';
import { nullScene } from './null-scene';

/** Triangles affichés : une cape ou une arme masquée ne coûte rien. */
const triangles = (ch: Character): number => ch.root.getChildMeshes(false).reduce((n, m) => n + (m.isEnabled() ? m.getTotalIndices() / 3 : 0), 0);
const BOTS = ['aria', 'borin', 'selene', 'kael', 'nyx', 'orin', 'talia', 'darok'];
const RACES = ['human', 'elf', 'dwarf', 'orc'] as const;

// Un personnage = un corps, une cape et ses armes, cousus dans des meshes déformés par UN squelette, sur les
// matériaux partagés de la scène.
describe('personnages cousus sur un squelette', () => {
  it('chaque classe et chaque habitant tient dans le budget, sans matériau par personnage', () => {
    const scene = nullScene();
    createCharacter(scene, DEFAULT_DESIGN, 'amorce');
    const mats = scene.materials.length;
    const designs: Array<[string, CharacterDesign]> = [...CHARACTER_PRESETS.map((p) => [p.id, p.design] as [string, CharacterDesign]), ...BOTS.map((b) => [b, designForAdventurer(b)] as [string, CharacterDesign])];
    for (const [id, design] of designs) {
      const ch = createCharacter(scene, design, id);
      ch.setMedallion(true);
      expect(ch.root.getChildMeshes(false).length, id).toBeLessThanOrEqual(5); // corps, cape, armes, leur lueur, médaillon
      expect(triangles(ch), `${id} triangles`).toBeLessThanOrEqual(9000);
    }
    expect(scene.materials.length).toBe(mats);
  }, 15_000);

  it('applyDesign recolore les sommets sans matériau neuf ; cape et arme se masquent', () => {
    const scene = nullScene();
    const design = CHARACTER_PRESETS[0].design;
    const ch = createCharacter(scene, design, 'teinte');
    const mats = scene.materials.length;
    const colors = (): number[] => ch.root.getChildMeshes(false).flatMap((m) => Array.from(m.getVerticesData(VertexBuffer.ColorKind) ?? []));
    const before = colors();
    ch.applyDesign({ ...design, outfitColor: '#00ff00', cape: false, weapon: false });
    expect(colors()).not.toEqual(before);
    ch.applyDesign(design);
    expect(colors()).toEqual(before);
    ch.applyDesign({ ...design, cape: false, weapon: false });
    expect(scene.materials.length).toBe(mats);
    expect(ch.root.getChildMeshes(false).filter((m) => !m.isEnabled(false)).map((m) => m.name.replace(/^char_teinte_\d+_/, ''))).toEqual(['cape', 'gear']);
  });

  it('dispose libère meshes, os et géométrie ; les matériaux de la scène restent', () => {
    const scene = nullScene();
    const kept = createCharacter(scene, DEFAULT_DESIGN, 'reste');
    const count = (): number[] => [scene.meshes.length, scene.skeletons.length, scene.transformNodes.length, scene.geometries.length, scene.materials.length];
    const before = count();
    const ch = createCharacter(scene, CHARACTER_PRESETS[4].design, 'parti');
    ch.setMedallion(true);
    ch.dispose();
    expect(count()).toEqual(before);
    expect(kept.root.isDisposed()).toBe(false);
  });

  it('chaque sommet est porté à 100 % par des os existants', () => {
    const scene = nullScene();
    const ch = createCharacter(scene, CHARACTER_PRESETS[4].design, 'poids');
    for (const m of ch.root.getChildMeshes(false)) {
      const ids = m.getVerticesData(VertexBuffer.MatricesIndicesKind)!, w = m.getVerticesData(VertexBuffer.MatricesWeightsKind)!;
      expect(Math.max(...ids.map(Number))).toBeLessThan(m.skeleton!.bones.length);
      let off = 0;
      for (let i = 0; i < w.length; i += 4) off = Math.max(off, Math.abs(w[i] + w[i + 1] + w[i + 2] + w[i + 3] - 1), -Math.min(w[i], w[i + 1], w[i + 2], w[i + 3]));
      expect(off, m.name).toBeLessThan(1e-4);
    }
  });
});

const body = (ch: Character): AbstractMesh => ch.root.getChildMeshes(false).find((m) => m.name.endsWith('_body'))!;
/** Point le plus bas d'un mesh, os appliqués, à la pose courante. */
const lowest = (ch: Character, m = body(ch)): number => {
  for (const n of ch.root.getChildTransformNodes(false)) n.computeWorldMatrix(true);
  m.skeleton!.prepare(true); // sans rendu, l'image n'avance pas
  const p = (m as Mesh).getPositionData(true, false)!;
  let low = Infinity;
  for (let i = 1; i < p.length; i += 3) low = Math.min(low, p[i]);
  return low;
};

describe('pièces du modeleur', () => {
  // Une pièce cousue à l'envers montre son intérieur : cheveux et doigts creux.
  it('toutes montrent leur face extérieure', () => {
    const scene = nullScene();
    const pillar = solid([[0, 0.1, 0.1, 0.1], [1, 0.1, 0.1, 0.1]]);
    const axis = (x: number, z: number) => (p: Vector3): Vector3 => v3(x, p.y, z);
    const shapes: Record<string, [rows: Vector3[][], core: (p: Vector3) => Vector3]> = {
      ball: [ball(0.2), () => v3(0, 0, 0)],
      box: [box(0.2, 0.2, 0.2), () => v3(0, 0, 0)],
      gem: [gem(0.1), () => v3(0, 0, 0)],
      cyl: [cyl(0.2, 0.1, 0.1).slice(2, 4), axis(0, 0)],
      loft: [loft([[0, 0, 0, 0.1, 0.1], [0, 0.5, 0, 0.1, 0.1], [0, 1, 0, 0.1, 0.1]]).slice(1, -1), axis(0, 0)],
      shell: [shell(pillar, 0.1, 0.9, 0.02).slice(1, -1), axis(0, 0)],
      strand: [strand([v3(0, 0, 1), v3(0, 0.5, 1), v3(0, 1, 1)], v3(0, 0, 0), 0.1, 0.1, 6, 1), axis(0, 1)],
      hoop: [hoop(v3(0, 0, 0), 1, 0.1), (p) => v3(p.x, 0, p.z).normalize()],
      'hoop debout': [hoop(v3(0, 0, 0), 1, 0.1, 10, true), (p) => v3(p.x, p.y, 0).normalize()],
    };
    for (const [name, [rows, core]] of Object.entries(shapes)) {
      const build = (f: (r: CharacterRig) => void): AbstractMesh => body(createCharacter(scene, DEFAULT_DESIGN, 'piece', { dress: f }));
      const from = build(() => undefined).getTotalVertices();
      let to = Vector3.Zero();
      const mesh = build((r) => { to = Vector3.TransformCoordinates(Vector3.Zero(), r.body.m); (name === 'box' || name === 'gem' ? r.cut : r.at)(rows, r.body, 0, 0, 0, tone('#ffffff')); });
      const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!, nrm = mesh.getVerticesData(VertexBuffer.NormalKind)!, hipY = 0.43 + 0.41 + 0.085;
      expect(mesh.getTotalVertices(), name).toBeGreaterThan(from);
      for (let i = from; i < mesh.getTotalVertices(); i++) {
        const p = Vector3.FromArray(pos, i * 3).subtractInPlace(to).addInPlaceFromFloats(0, -hipY, 0);
        const out = p.subtract(core(p));
        if (out.length() > 0.03) expect(Vector3.Dot(out.normalize(), Vector3.FromArray(nrm, i * 3)), `${name} sommet ${i - from}`).toBeGreaterThan(0.3);
      }
    }
  });
});

describe('animation des personnages', () => {
  const foot = (scene: Scene, ch: Character, side: 'L' | 'R') => scene.getTransformNodeByName(`${ch.root.name}_foot${side}`)!;
  it('les semelles restent sur le sol tout au long du cycle : jamais dessous, et en l’air seulement en course', () => {
    const scene = nullScene();
    for (const race of RACES) for (const speed of [0, 1.5, 6]) {
      const ch = createCharacter(scene, { ...DEFAULT_DESIGN, race }, race), soles: number[] = [];
      for (let i = 0; i < 60; i++) {
        ch.update(1 / 30, { moving: speed > 0, speed }, (i * 1000) / 30);
        if (i >= 30 && i % 3 === 0) soles.push(lowest(ch)); // un cycle de marche, en dix poses
      }
      expect(Math.min(...soles), `${race} à ${speed} u/s`).toBeGreaterThan(-0.02);
      expect(Math.min(...soles), `${race} à ${speed} u/s`).toBeLessThan(0.02);
      if (speed < 2) expect(Math.max(...soles), `${race} à ${speed} u/s`).toBeLessThan(0.02);
    }
  }, 15_000);

  it('un pied posé ne patine pas, et la cadence suit la vitesse', () => {
    const scene = nullScene();
    for (const race of RACES) {
      const cadence: number[] = [];
      for (const speed of [1.5, 6]) {
        const ch = createCharacter(scene, { ...DEFAULT_DESIGN, race }, `${race}${speed}`), node = foot(scene, ch, 'L'), slips: number[] = [];
        let [ground, y, z, last, strides] = [Infinity, 0, 0, 0, 0];
        for (let i = 0; i < 360; i++) {
          ch.root.position.z += speed / 60;
          ch.update(1 / 60, { moving: true, speed }, (i * 1000) / 60);
          node.computeWorldMatrix(true);
          const at = node.getAbsolutePosition(), ahead = Math.sign(at.z - ch.root.position.z);
          if (i > 60) { ground = Math.min(ground, at.y); if (ahead > 0 && last < 0) strides++; }
          if (i > 90 && Math.max(at.y, y) < ground + 0.02) slips.push(Math.abs((at.z - z) / (speed / 60)));
          [y, z, last] = [at.y, at.z, ahead];
        }
        slips.sort((a, b) => a - b);
        expect(slips.length, `${race} ${speed} : images d’appui`).toBeGreaterThan(30);
        expect(slips[slips.length >> 1], `${race} ${speed} : glissade / avance`).toBeLessThan(0.25);
        cadence.push(strides);
      }
      expect(cadence[1], race).toBeGreaterThan(cadence[0]);
    }
  });

  it('même mouvement à 30, 60 et 144 images par seconde', () => {
    const scene = nullScene();
    const play = (fps: number, input: (t: number) => CharacterAnimInput): number[] => {
      const ch = createCharacter(scene, CHARACTER_PRESETS[0].design, 'cadence');
      // Même départ pour tous : le rythme propre à chaque corps dépend de son rang.
      const rank = Number(ch.root.name.split('_').pop()), seed = ((rank + 1) * 1.618) % 6.283;
      for (let i = 1; i <= fps; i++) ch.update(1 / fps, input(i / fps), (i / fps - seed) * 1000);
      return [ch.armR, ch.elbowR, ch.body, ch.legL].flatMap((n) => [n.rotation.x, n.rotation.y, n.rotation.z]);
    };
    const strike = (t: number): CharacterAnimInput => ({ moving: false, action: t > 0.86 ? 'attack' : 'idle', actionProgress: (t - 0.86) / 0.28 });
    const [slow, mid, fast] = [30, 60, 144].map((fps) => play(fps, strike));
    slow.forEach((v, i) => { expect(Math.abs(v - fast[i])).toBeLessThan(0.45); expect(Math.abs(mid[i] - fast[i])).toBeLessThan(0.25); });
  });

  it('chaque action reste finie et se distingue du repos ; la mort couche le corps', () => {
    const scene = nullScene();
    for (const { id, design } of CHARACTER_PRESETS) {
      const ch = createCharacter(scene, design, id);
      let now = 0;
      const run = (input: CharacterAnimInput, frames: number): number[] => {
        for (let i = 0; i < frames; i++) ch.update(1 / 60, { ...input, actionProgress: i / frames }, (now += 1000 / 60));
        const pose = ch.root.getChildTransformNodes(false).flatMap((n) => [...n.position.asArray(), ...n.rotation.asArray(), ...n.scaling.asArray()]);
        expect(pose.every(Number.isFinite), `${id} ${input.action}`).toBe(true);
        return pose;
      };
      const idle = run({ moving: false, action: 'idle' }, 60);
      for (const action of ['attack', 'skill', 'dodge', 'hurt'] as const) {
        const pose = run({ moving: false, action }, 9);
        expect(Math.max(...pose.map((v, i) => Math.abs(v - idle[i]))), `${id} ${action}`).toBeGreaterThan(0.3);
        run({ moving: false, action: 'idle' }, 60);
      }
      const standing = ch.hips.position.y;
      run({ moving: false, action: 'dead' }, 120);
      expect(ch.hips.position.y, `${id} mort`).toBeLessThan(standing * 0.35);
      expect(ch.hips.rotation.x, `${id} mort`).toBeLessThan(-1.4);
    }
  });
});

describe('PNJ : silhouettes, gestes et marqueurs de quête', () => {
  it('chaque PNJ tient dans 16 meshes et 9 000 triangles, sur ses pieds, sans matériau propre', () => {
    const scene = nullScene();
    createUniqueNpcModel(scene, 'npc-maire');
    const mats = scene.materials.length;
    for (const id of Object.keys(NPC_LOOKS)) {
      const { root, char, update } = createUniqueNpcModel(scene, id);
      const meshes = root.getChildMeshes(false).filter((m) => m.isEnabled());
      expect(meshes.length, id).toBeLessThanOrEqual(16);
      expect(meshes.reduce((n, m) => n + m.getTotalIndices() / 3, 0), `${id} triangles`).toBeLessThanOrEqual(9000);
      for (let now = 0; now < 1500; now += 50) update(0.05, now, false);
      expect(Math.abs(lowest(char)), `${id} : bottes au sol`).toBeLessThan(0.03);
      for (const m of meshes) expect(lowest(char, m as Mesh), `${m.name} sous terre`).toBeGreaterThan(-0.05); // lance, bâton, canne
    }
    expect(scene.materials.length).toBe(mats);
  }, 15_000);

  it('la forgeronne martèle, puis pose son marteau et regarde le joueur qui approche', () => {
    const scene = nullScene();
    const smith = createUniqueNpcModel(scene, 'npc-forgeron');
    let now = 0;
    const sweep = (near: boolean): number => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < 240; i++) {
        smith.update(1 / 60, (now += 1000 / 60), near);
        if (i > 60) { lo = Math.min(lo, smith.char.armR.rotation.x); hi = Math.max(hi, smith.char.armR.rotation.x); }
      }
      return hi - lo;
    };
    expect(sweep(false)).toBeGreaterThan(0.5);
    expect(sweep(true)).toBeLessThan(0.1);
    expect(Math.abs(smith.char.head.rotation.y)).toBeLessThan(0.05);
  });

  it('marqueurs : une géométrie et un matériau par signe pour toute la scène ; retirer un PNJ laisse ceux des autres', () => {
    const scene = nullScene();
    const first = buildQuestMarkers3D(scene, 'a');
    const [meshes, mats] = [scene.meshes.length, scene.materials.length];
    const second = buildQuestMarkers3D(scene, 'b');
    expect(scene.materials.length).toBe(mats);
    expect(scene.meshes.length - meshes).toBe(2);
    for (const node of [second.available, second.turnin]) expect(node.getChildMeshes(false).every((m) => m.isAnInstance)).toBe(true);
    first.dispose();
    expect(scene.meshes.length).toBe(meshes);
    expect(second.available.getChildMeshes(false)[0].getTotalVertices()).toBeGreaterThan(0);
  });
});
