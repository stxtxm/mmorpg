// Raccourcis de terrain : 5 passages fixes et bidirectionnels entre zones voisines. Module PUR,
// identique dans server/src, server/cloudflare/src et client/src (parité testée). Aucun déblocage de zone.
export type ShortcutMark = 'cairn' | 'corde' | 'poteaux';
export interface ShortcutEnd { zone: string; zoneName: string; x: number; z: number; }
export interface ShortcutDef { id: string; name: string; mark: ShortcutMark; a: ShortcutEnd; b: ShortcutEnd; }
// Portée 4 u ; canalisation 1,5 s ; combat récent = RECALL_COMBAT_MS (recopié sans dépendance) ; préfixe `use`.
export const SHORTCUT_RANGE = 4, SHORTCUT_CHANNEL_MS = 1_500, SHORTCUT_COMBAT_MS = 5_000, SHORTCUT_PREFIX = 'shortcut:';
const end = (zone: string, zoneName: string, x: number, z: number): ShortcutEnd => ({ zone, zoneName, x, z });
export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: 'sentier-lisiere-bois', name: 'Sentier des sous-bois', mark: 'poteaux', a: end('lisiere', 'Lisière de Clairière', 11.7, -18.5), b: end('bois-sombres', 'Bois des Ombres', -31.8, -41.6) },
  { id: 'sentier-bois-landes', name: 'Corde des landes', mark: 'corde', a: end('bois-sombres', 'Bois des Ombres', -68.6, -33.4), b: end('landes', 'Landes de Brume', -72.3, -20.7) },
  { id: 'sentier-landes-falaises', name: 'Cairn des falaises', mark: 'cairn', a: end('landes', 'Landes de Brume', -58, 13.1), b: end('falaises', 'Falaises du Sud', -50.2, 32) },
  { id: 'sentier-falaises-marais', name: 'Passerelle du marais', mark: 'poteaux', a: end('falaises', 'Falaises du Sud', -34.3, 51.1), b: end('marais', 'Marais du Couchant', 20.9, 61.1) },
  { id: 'sentier-marais-cretes', name: 'Corde des crêtes', mark: 'corde', a: end('marais', 'Marais du Couchant', 44.4, 34), b: end('cretes', 'Crêtes de Givre', 48.5, -36.2) },
];
export const shortcutById = (id: string): ShortcutDef | null => SHORTCUTS.find((s) => s.id === id) ?? null;
export const shortcutOther = (s: ShortcutDef, at: 0 | 1): ShortcutEnd => (at === 0 ? s.b : s.a);
export function shortcutEndNear(s: ShortcutDef, x: number, z: number): 0 | 1 | null {
  const da = Math.hypot(x - s.a.x, z - s.a.z), db = Math.hypot(x - s.b.x, z - s.b.z);
  return Math.min(da, db) <= SHORTCUT_RANGE ? (da <= db ? 0 : 1) : null;
}
/** Passage le plus proche dont une entrée est à portée (bouton contextuel client). */
export function nearestShortcut(x: number, z: number): { shortcut: ShortcutDef; end: 0 | 1; dist: number } | null {
  let best: { shortcut: ShortcutDef; end: 0 | 1; dist: number } | null = null;
  for (const shortcut of SHORTCUTS) {
    const at = shortcutEndNear(shortcut, x, z); if (at === null) continue;
    const e = at === 0 ? shortcut.a : shortcut.b, dist = Math.hypot(x - e.x, z - e.z);
    if (!best || dist < best.dist) best = { shortcut, end: at, dist };
  }
  return best;
}
/** Refus serveur autoritaire (`null` = canalisation possible) ; la destination jumelle doit être débloquée. */
export function shortcutRefusal(input: { shortcut: ShortcutDef | null; end: 0 | 1 | null; dead: boolean; now: number; readyAt: number; lastCombatAt: number; unlocked: ReadonlyArray<string> }): string | null {
  const { shortcut, end: at, dead, now, readyAt, lastCombatAt, unlocked } = input;
  if (!shortcut) return 'Passage inconnu.';
  if (at === null) return "Approche-toi d'une entrée du passage.";
  if (dead) return 'Impossible en étant mort.';
  const dest = shortcutOther(shortcut, at);
  if (!unlocked.includes(dest.zone)) return `Passage verrouillé : débloque d'abord ${dest.zoneName}.`;
  const since = now - lastCombatAt;
  if (lastCombatAt > 0 && since < SHORTCUT_COMBAT_MS) return `Combat récent : passage impossible (${Math.ceil((SHORTCUT_COMBAT_MS - since) / 1000)} s).`;
  if (now < readyAt) return `Téléportation recharge dans ${Math.ceil((readyAt - now) / 1000)} s.`;
  return null;
}
