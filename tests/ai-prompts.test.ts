import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Le pipeline doit proposer des issues chaque jour : un rapport de bots sain ne doit pas
// produire une liste vide (cause des runs de triage muets et de l'alerte « Pipeline AI muet » #172).
const root = resolve(import.meta.dirname, '..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

describe('prompts du pipeline : cadence quotidienne malgré un rapport sain', () => {
  it('triage : impose une proposition sur un rapport sain, avec lecture du jeu et sans doublon', () => {
    const prompt = read('scripts/ai/triage.md');
    expect(prompt).toContain('triage-output.json');
    expect(prompt).toMatch(/Rapport sain[^\n]*proposer quand même/i);
    expect(prompt).toMatch(/n'est PAS une raison de rendre[^\n]*issues[^\n]*\[\]/i);
    expect(prompt).toMatch(/au moins une/i);
    expect(prompt).toContain('docs/GAMEPLAY.md');
    expect(prompt).toMatch(/absente des issues ouvertes/i);
  });

  it('recherche : exige au moins une proposition concrète hors repli exceptionnel', () => {
    const prompt = read('scripts/ai/research.md');
    expect(prompt).toContain('research-output.json');
    expect(prompt).toMatch(/au moins une/i);
    expect(prompt).toContain('docs/GAMEPLAY.md');
    expect(prompt).toMatch(/repli exceptionnel/i);
  });

  it('la documentation de la pipeline explique le garde-fou de cadence', () => {
    const doc = read('docs/AI_PIPELINE.md');
    expect(doc).toMatch(/Rapport sain[^\n]*propose quand même/i);
    expect(doc).toContain('triage-output.json');
    expect(doc).toMatch(/Pipeline AI muet/i);
  });
});
