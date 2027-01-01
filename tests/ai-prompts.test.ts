import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MAX_CONTENT_LINES, MAX_LINES, needsContentRun } from '../scripts/ai/merge-guard.mjs';
import { FICHE_CHARS, parseProposal, planIssues } from '../scripts/ai/triage-publish.mjs';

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

describe('prompts et recettes : ce que les agents lisent est ce que le code applique', () => {
  /** Texte d'un fichier sur une ligne, espaces insécables compris. */
  const flat = (path: string) => read(path).replace(/\s+/g, ' ');
  /** Le gabarit qu'un prompt montre au modèle, entre ses barrières ```markdown. */
  const template = (path: string) => /(`{3,})markdown\n([\s\S]*?)\n\1/.exec(read(path))![2];
  const refused = (item: object) => planIssues({ proposals: { issues: [item] } }).rejected;
  const fr = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ' ');

  it('conception : une fiche qui suit le gabarit est acceptée', () => {
    const body = template('scripts/ai/research.md').replace(/^Identifiants : .*$/m, 'Identifiants : aucun');
    expect(refused(parseProposal(`${body}\n${'x'.repeat(FICHE_CHARS[0])}`, 'extension'))).toEqual([]);
    expect(flat('scripts/ai/research.md')).toContain(`${fr(FICHE_CHARS[0])} à ${fr(FICHE_CHARS[1])} caractères`);
    expect(read('scripts/ai/research.md')).toMatch(/Titan[^\n]*jamais mentionné/);
  });

  it('audit : un bug qui suit le gabarit est accepté ; ne rien trouver l’est aussi', () => {
    const bug = parseProposal(template('scripts/ai/audit.md'), 'bug');
    expect(refused(bug)).toEqual([]);
    expect(bug.files).toEqual(['server/src/engine.ts']);
    expect(bug.body).toMatch(/server\/src\/engine\.ts:\d+/);
    expect(bug.body).toMatch(/```ts\nimport \{[^\n]*\} from 'vitest'/);
    expect(read('scripts/ai/audit.md')).toContain('propositions/rien.md');
  });

  it('dev et review : plan d’une extension, test d’un bug, grille de lecture', () => {
    const [dev, review] = [read('scripts/ai/dev.md'), read('scripts/ai/review.md')];
    for (const mark of ['.git/ai-plan.md', '- [ ] étape', '- [x]', 'Passe `2`']) expect(dev, mark).toContain(mark);
    expect(dev).toMatch(/Commence par le test qui échoue/);
    for (const point of ['Fidélité', 'Complétude', 'Univers', 'Intérêt']) expect(review).toContain(`**${point}**`);
    expect(review).toMatch(/un test échouait avant le correctif/);
  });

  it('plafonds et modules de contenu : mêmes valeurs dans le garde-fou, les consignes et les recettes', () => {
    for (const path of ['scripts/ai/dev.md', 'docs/CONTENU.md', 'docs/AI_PIPELINE.md', 'AGENTS.md']) {
      expect(flat(path), path).toContain(String(MAX_LINES));
      expect(flat(path), path).toContain(fr(MAX_CONTENT_LINES));
    }
    const modules = ['server/src/gameplay.ts', 'server/src/mobs.ts', 'server/src/geography.ts', 'client/src/biomes.ts', 'client/src/npc-models.ts', 'client/src/mob-models.ts'];
    for (const path of modules) {
      expect(needsContentRun([{ filename: path, additions: MAX_LINES + 1, deletions: 0 }]), path).toBe(true);
      expect(read('docs/CONTENU.md'), path).toContain(`\`${path}\``);
      expect(read('scripts/ai/dev.md'), path).toContain(path.split('/').at(-1));
    }
  });

  it('chaque fichier du dépôt cité dans les consignes et les recettes existe', () => {
    for (const doc of ['research', 'audit', 'triage', 'dev', 'review'].map((n) => `scripts/ai/${n}.md`).concat('docs/CONTENU.md', 'docs/UNIVERS.md', 'docs/AI_PIPELINE.md')) {
      const cited = [...read(doc).matchAll(/`((?:client|server|scripts|docs|tests|\.github)\/[\w./-]+\.\w+)(?::\d+)?`/g)].map((m) => m[1]);
      for (const path of cited.filter((c) => c !== 'tests/essai.test.ts')) expect(existsSync(resolve(root, path)), `${doc} cite ${path}`).toBe(true);
    }
  });
});
