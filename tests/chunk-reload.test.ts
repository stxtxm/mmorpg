import { describe, expect, it } from 'vitest';
import { shouldReload } from '../client/src/chunk-reload';

describe('rechargement après un chunk introuvable (déploiement)', () => {
  it('recharge la première fois, puis au plus une fois par minute', () => {
    expect(shouldReload(0, 1_000_000)).toBe(true);
    expect(shouldReload(1_000_000, 1_030_000)).toBe(false);
    expect(shouldReload(1_000_000, 1_060_000)).toBe(true);
  });
});
