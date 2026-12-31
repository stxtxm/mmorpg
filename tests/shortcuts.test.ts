import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as node from '../server/src/shortcuts';
import * as cf from '../server/cloudflare/src/shortcuts';
import * as client from '../client/src/shortcuts';
import { RECALL_COMBAT_MS, ZONES } from '../server/src/gameplay';
import { zoneIdAt } from '../server/src/zones';

const ROOT = resolve(import.meta.dirname, '..');

describe('raccourcis de terrain : module pur et parité', () => {
  it('trois copies identiques (Node / Cloudflare / client)', () => {
    const ref = readFileSync(resolve(ROOT, 'server/src/shortcuts.ts'), 'utf8');
    expect(readFileSync(resolve(ROOT, 'server/cloudflare/src/shortcuts.ts'), 'utf8')).toBe(ref);
    expect(readFileSync(resolve(ROOT, 'client/src/shortcuts.ts'), 'utf8')).toBe(ref);
    expect(client.SHORTCUTS).toEqual(node.SHORTCUTS);
    expect(cf.SHORTCUTS).toEqual(node.SHORTCUTS);
    expect(client.SHORTCUT_RANGE).toBe(node.SHORTCUT_RANGE);
    expect(cf.SHORTCUT_CHANNEL_MS).toBe(node.SHORTCUT_CHANNEL_MS);
  });

  it('cinq passages bidirectionnels, un par frontière de la chaîne, bouts dans leur zone', () => {
    const chain = [
      ['lisiere', 'bois-sombres'], ['bois-sombres', 'landes'], ['landes', 'falaises'],
      ['falaises', 'marais'], ['marais', 'cretes'],
    ];
    expect(node.SHORTCUTS).toHaveLength(5);
    node.SHORTCUTS.forEach((s, i) => {
      expect([s.a.zone, s.b.zone]).toEqual(chain[i]);
      for (const e of [s.a, s.b]) {
        expect(zoneIdAt(ZONES, e.x, e.z), `${s.id} ${e.zone}`).toBe(e.zone);
        expect(ZONES.find((z) => z.id === e.zone)?.name).toBe(e.zoneName);
      }
      expect(['cairn', 'corde', 'poteaux']).toContain(s.mark);
    });
  });

  it('constantes alignées : canalisation courte 1,5 s, combat récent = RECALL_COMBAT_MS', () => {
    expect(node.SHORTCUT_CHANNEL_MS).toBe(1500);
    expect(node.SHORTCUT_COMBAT_MS).toBe(RECALL_COMBAT_MS);
    expect(node.SHORTCUT_RANGE).toBeGreaterThan(0);
    expect(node.SHORTCUT_PREFIX).toBe('shortcut:');
  });

  it('détection à portée et destination jumelle', () => {
    const s = node.SHORTCUTS[0];
    expect(node.shortcutEndNear(s, s.a.x, s.a.z)).toBe(0);
    expect(node.shortcutEndNear(s, s.b.x, s.b.z)).toBe(1);
    expect(node.shortcutEndNear(s, s.a.x + node.SHORTCUT_RANGE + 0.1, s.a.z)).toBeNull();
    expect(node.shortcutOther(s, 0)).toEqual(s.b);
    expect(node.shortcutOther(s, 1)).toEqual(s.a);
    expect(node.nearestShortcut(s.b.x, s.b.z)).toMatchObject({ shortcut: s, end: 1 });
    expect(node.shortcutById(s.id)).toBe(s);
    expect(node.shortcutById('inconnu')).toBeNull();
  });

  it('refus purs : inconnu, hors portée, mort, zone verrouillée, combat récent, cooldown', () => {
    const s = node.SHORTCUTS[0];
    const base = { shortcut: s, end: 0 as const, dead: false, now: 10_000, readyAt: 0, lastCombatAt: 0, unlocked: ['lisiere', 'bois-sombres'] };
    expect(node.shortcutRefusal({ ...base, shortcut: null })).toBe('Passage inconnu.');
    expect(node.shortcutRefusal({ ...base, end: null })).toBe("Approche-toi d'une entrée du passage.");
    expect(node.shortcutRefusal({ ...base, dead: true })).toBe('Impossible en étant mort.');
    expect(node.shortcutRefusal({ ...base, unlocked: ['lisiere'] })).toBe("Passage verrouillé : débloque d'abord Bois des Ombres.");
    expect(node.shortcutRefusal({ ...base, lastCombatAt: 7_000 })).toBe('Combat récent : passage impossible (2 s).');
    expect(node.shortcutRefusal({ ...base, lastCombatAt: 5_000 })).toBeNull(); // 5 s écoulées : ouvert
    expect(node.shortcutRefusal({ ...base, readyAt: 12_000 })).toBe('Téléportation recharge dans 2 s.');
    expect(node.shortcutRefusal(base)).toBeNull();
    expect(cf.shortcutRefusal(base)).toBeNull();
    expect(client.shortcutRefusal(base)).toBeNull();
  });
});
