import { describe, expect, it } from 'vitest';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { mergePainted, paintMaterials, partKit, repaint, tone } from '../client/src/paint';
import { nullScene } from './null-scene';

/** Pour chaque triangle : signe de (normale géométrique · normale du sommet), hors triangles plats. */
function windings(m: Mesh): Set<number> {
  const p = m.getVerticesData(VertexBuffer.PositionKind)!;
  const n = m.getVerticesData(VertexBuffer.NormalKind)!;
  const idx = m.getIndices()!;
  const out = new Set<number>();
  for (let t = 0; t < idx.length; t += 3) {
    const v = [0, 1, 2].map((k) => [p[idx[t + k] * 3], p[idx[t + k] * 3 + 1], p[idx[t + k] * 3 + 2]]);
    const [e1, e2] = [v[1].map((c, k) => c - v[0][k]), v[2].map((c, k) => c - v[0][k])];
    const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const d = g[0] * n[idx[t] * 3] + g[1] * n[idx[t] * 3 + 1] + g[2] * n[idx[t] * 3 + 2];
    if (Math.abs(d) > 1e-7) out.add(Math.sign(d));
  }
  return out;
}

describe('atelier de pièces : corps organiques', () => {
  const scene = nullScene();
  const k = partKit(scene, 'test');

  it('loft : faces tournées vers l’extérieur, comme les formes de Babylon', () => {
    const cylinder = windings(k.cyl(1, 1, 1, 8));
    expect(cylinder.size).toBe(1);
    const body = k.loft([[0, 0, -1, 0.1, 0.1], [0, 0.1, 0, 0.5, 0.4], [0, 0.4, 1, 0.1, 0.1]]);
    const torso = k.loft([[0, 0, 0, 0.3, 0.2], [0, 0.6, 0.05, 0.4, 0.25], [0, 1, 0, 0.1, 0.1]], 12, 0.6);
    const leg = k.loft([[0, 1, 0, 0.2, 0.2], [0, 0, 0, 0.1, 0.1]]);
    for (const m of [body, torso, leg]) {
      expect(windings(m)).toEqual(cylinder);
      // Vers l'extérieur : au milieu du corps, la normale s'éloigne de l'axe.
      const p = m.getVerticesData(VertexBuffer.PositionKind)!;
      const n = m.getVerticesData(VertexBuffer.NormalKind)!;
      expect(p[0] * n[0]).toBeGreaterThan(0);
    }
  });

  it('lumière peinte : dessus plus clair que dessous, et la recoloration la garde', () => {
    const root = new TransformNode('r', scene);
    const painted = mergePainted('boule', [k.at(k.ball(1), root, 0, 0, 0, tone('#808080'))], root, paintMaterials(scene).lit)!;
    const lit = (): number[] => {
      const p = painted.mesh.getVerticesData(VertexBuffer.PositionKind)!;
      const c = painted.mesh.getVerticesData(VertexBuffer.ColorKind)!;
      const at = (y: number): number => { let best = 0; for (let i = 0; i < p.length / 3; i++) if (Math.abs(p[i * 3 + 1] - y) < Math.abs(p[best * 3 + 1] - y)) best = i; return c[best * 4 + 1]; };
      return [at(-0.5), at(0.5)];
    };
    const [low, high] = lit();
    expect(high).toBeGreaterThan(low * 1.3);
    painted.ranges[0].paint.color = new Color3(0.8, 0.2, 0.2);
    repaint(painted);
    const [low2, high2] = lit();
    expect(high2).toBeGreaterThan(low2 * 1.3);
    expect(high2).toBeLessThan(high);
  });
});
