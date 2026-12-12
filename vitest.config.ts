import { defineConfig } from 'vitest/config';

// Uniquement les tests du dépôt : sans cela, vitest lancé à la racine rejoue aussi ceux des
// worktrees imbriqués (.claude/worktrees, créés par les agents de dev).
export default defineConfig({ test: { include: ['tests/**/*.test.ts'] } });
