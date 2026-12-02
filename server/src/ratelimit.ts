// Rate-limit par connexion (fenêtre glissante) — anti-spam / anti-triche basique. Pur & testable.
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private maxPerWindow: number, private windowMs: number) {}

  /** true si l'action est autorisée. `key` = connexion/id. */
  allow(key: string, now = Date.now()): boolean {
    const arr = this.hits.get(key) ?? [];
    const cutoff = now - this.windowMs;
    // purge ancien
    let i = 0; while (i < arr.length && arr[i] <= cutoff) i++;
    const recent = i > 0 ? arr.slice(i) : arr;
    if (recent.length >= this.maxPerWindow) { this.hits.set(key, recent); return false; }
    recent.push(now); this.hits.set(key, recent); return true;
  }

  reset(key: string): void { this.hits.delete(key); }
  size(): number { return this.hits.size; }
}
