import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';

// Garde-fou de taille de bundle : un seul import du barrel '@babylonjs/core' (ou de l'index d'un de
// ses dossiers) annule le tree-shaking — chunk principal de 7,4 Mo au lieu de 1,8 Mo.
// Convention et effets de bord à connaître : docs/ARCHITECTURE.md (« Imports Babylon.js »).
const root = resolve(import.meta.dirname, '..');
const srcDir = resolve(root, 'client/src');
const clientRequire = createRequire(resolve(root, 'client/package.json'));

describe('imports Babylon.js du client', () => {
  it('n’importe que des modules profonds, jamais le barrel @babylonjs/core', () => {
    const fautifs: string[] = [];
    let imports = 0;
    for (const file of readdirSync(srcDir, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.ts')) continue;
      const src = readFileSync(resolve(srcDir, file), 'utf8');
      for (const [, spec] of src.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"](@babylonjs\/core[^'"]*)['"]/g)) {
        imports++;
        // Profond = résout vers un fichier de module, pas vers un index.js (barrel du paquet ou d'un dossier).
        if (basename(clientRequire.resolve(spec)) === 'index.js') fautifs.push(`${file} : '${spec}'`);
      }
    }
    expect(imports).toBeGreaterThan(0); // la détection elle-même fonctionne
    expect(fautifs).toEqual([]);
  });
});
