import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Garde-fous des règles de rendu (docs/PERF_SYNC.md, « Règles de rendu ») : une regex sur le
// source suffit à empêcher le retour de défauts mesurés dans le navigateur.
const srcDir = resolve(import.meta.dirname, '../client/src');
const read = (file: string): string => readFileSync(resolve(srcDir, file), 'utf8');
const sources = readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));

describe('règles de rendu du client', () => {
  // Chaque écriture fait relire tous les meshes à tous les matériaux : écrites à chaque image,
  // elles gelaient le jeu pendant tout le crépuscule et toute l'aube.
  it('n’écrit exposure et contrast qu’à l’initialisation, jamais dans la boucle de rendu', () => {
    const write = /\.(exposure|contrast)\s*[-+*/]?=(?!=)/g;
    const writes: string[] = [];
    for (const file of sources) for (const m of read(file).matchAll(write)) writes.push(`${file}:${m[1]}`);
    expect(writes.sort()).toEqual(['main.ts:contrast', 'main.ts:exposure']);

    const main = read('main.ts');
    const start = main.indexOf('async function enterWorld(');
    const end = main.indexOf('\n}\n', start);
    expect(start).toBeGreaterThan(-1);
    for (const m of main.matchAll(write)) {
      expect(m.index).toBeGreaterThan(start);
      expect(m.index).toBeLessThan(end);
    }
  });

  // Intermediate pose alwaysSelectAsActiveMesh sur chaque mesh créé : plus aucun frustum culling
  // (4 800 draw calls au centre du village) ; Aggressive fige en plus les boîtes englobantes.
  it('ne règle jamais scene.performancePriority', () => {
    for (const file of sources) expect(read(file), file).not.toMatch(/performancePriority\s*=/);
  });

  // material.clone() duplique aussi les textures dynamiques, qui ressortent vides : arcs invisibles
  // et ~90 matériaux de plus par seconde en combat. Les effets recyclent une réserve fixe.
  it('les effets de combat ne clonent ni matériau ni texture', () => {
    expect(read('vfx.ts')).not.toMatch(/\.clone\(/);
  });

  // Chaque morceau d'entité inscrit dans la carte d'ombres est un draw call de plus par image
  // (3 015 casters mesurés) pour une ombre invisible : les entités ont une ombre de contact.
  it('seuls le décor et le joueur local projettent une ombre', () => {
    const casters = sources.flatMap((file) => [...read(file).matchAll(/addShadowCaster/g)].map(() => file));
    expect([...new Set(casters)].sort()).toEqual(['main.ts', 'world.ts']);
    expect(casters.filter((f) => f === 'main.ts')).toHaveLength(1);
  });
});
