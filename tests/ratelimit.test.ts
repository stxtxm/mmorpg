import { describe, it, expect } from 'vitest';
import { RateLimiter } from '../server/src/ratelimit';

describe('RateLimiter', () => {
  it('autorise jusqu\'à maxPerWindow puis bloque', () => {
    const rl = new RateLimiter(3, 1000);
    expect(rl.allow('a', 0)).toBe(true);
    expect(rl.allow('a', 10)).toBe(true);
    expect(rl.allow('a', 20)).toBe(true);
    expect(rl.allow('a', 30)).toBe(false); // 4e dans la fenêtre
  });
  it('libère après la fenêtre', () => {
    const rl = new RateLimiter(1, 100);
    expect(rl.allow('a', 0)).toBe(true);
    expect(rl.allow('a', 50)).toBe(false);
    expect(rl.allow('a', 150)).toBe(true); // fenêtre passée
  });
  it('clés indépendantes + reset', () => {
    const rl = new RateLimiter(1, 1000);
    expect(rl.allow('a', 0)).toBe(true);
    expect(rl.allow('b', 0)).toBe(true);
    expect(rl.allow('a', 1)).toBe(false);
    rl.reset('a'); expect(rl.allow('a', 2)).toBe(true);
  });
});
