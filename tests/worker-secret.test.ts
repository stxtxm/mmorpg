import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

describe('secret Worker de rappel du pipeline', () => {
  it('le workflow publie le jeton sur le Worker sans jamais le logger', () => {
    const yml = readFileSync(resolve(root, '.github/workflows/worker-secret.yml'), 'utf8');
    // Le jeton arrive par `env:` (jamais dans une ligne `run:`) et part par wrangler.
    expect(yml).toContain('PIPELINE_DISPATCH_TOKEN: ${{ secrets.PIPELINE_DISPATCH_TOKEN }}');
    expect(yml).toContain('wrangler secret put GITHUB_DISPATCH_TOKEN');
    expect(yml).toContain("printf '%s' \"$PIPELINE_DISPATCH_TOKEN\"");
    // Aucun secret GitHub réservé : `GITHUB_*` est refusé par l'API des secrets de dépôt.
    expect(yml).not.toContain('secrets.GITHUB_DISPATCH_TOKEN');
    // Jamais de déploiement du Worker ni de jeton imprimé.
    expect(yml).not.toMatch(/wrangler deploy/);
    expect(yml).not.toMatch(/echo ["']?\$PIPELINE_DISPATCH_TOKEN/);
  });

  it('le Worker sait utiliser le secret publié et le code reste en place', () => {
    const worker = readFileSync(resolve(root, 'server/cloudflare/src/index.ts'), 'utf8');
    expect(worker).toContain('GITHUB_DISPATCH_TOKEN?: string');
    expect(worker).toContain('pingGithubPipeline');
    expect(worker).toContain('isPipelinePingTime');
  });
});
