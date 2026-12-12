import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Garde-fous des règles de rendu (docs/PERF_SYNC.md, « Règles de rendu ») : une regex sur le
// source suffit à empêcher le retour de défauts mesurés dans le navigateur.
const srcDir = resolve(import.meta.dirname, '../client/src');
const read = (file: string): string => readFileSync(resolve(srcDir, file), 'utf8');

describe('règles de rendu du client', () => {
  // Chaque écriture fait relire tous les meshes à tous les matériaux : écrites à chaque image,
  // elles gelaient le jeu pendant tout le crépuscule et toute l'aube.
  it('n’écrit exposure et contrast qu’à l’initialisation, jamais dans la boucle de rendu', () => {
    const write = /\.(exposure|contrast)\s*[-+*/]?=(?!=)/g;
    const writes: string[] = [];
    for (const file of readdirSync(srcDir, { recursive: true, encoding: 'utf8' })) {
      if (file.endsWith('.ts')) for (const m of read(file).matchAll(write)) writes.push(`${file}:${m[1]}`);
    }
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
});
