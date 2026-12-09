// Journal de combat : module PUR (aucune dépendance DOM) -> testable.
// Les événements `damage` du serveur (auteur, cible, montant, critique, capacité)
// sont convertis en lignes lisibles, affichées dans le HUD et détaillées dans le menu.

export type DamageAbility = 'basic' | 'skill' | 'dodge' | 'boss' | 'mob';

export interface CombatLogEntry {
  at: number;          // horodatage local (ms)
  attacker: string;    // nom DÉJÀ résolu ('Toi', nom du boss, pseudo…)
  target: string;
  amount: number;
  crit: boolean;
  ability: DamageAbility;
}

/** Nombre d'entrées conservées en mémoire (le menu en affiche une partie). */
export const MAX_LOG = 60;
/** Lignes visibles dans le HUD (les plus récentes). */
export const HUD_LOG_LINES = 5;

const ABILITY_TEXT: Record<DamageAbility, string> = {
  basic: 'attaque',
  skill: 'compétence',
  dodge: 'esquive',
  boss: 'coup du boss',
  mob: 'coup du monstre',
};

/** Ajoute une entrée et ne garde que les `max` plus récentes (retourne un nouveau tableau). */
export function addEntry(
  log: readonly CombatLogEntry[],
  entry: CombatLogEntry,
  max = MAX_LOG,
): CombatLogEntry[] {
  const keep = Math.max(1, max);
  const start = Math.max(0, log.length - (keep - 1));
  const next = log.slice(start);
  next.push(entry);
  return next;
}

/** Ligne lisible : « Toi → Boss · -17 (compétence) » (+ « · CRITIQUE »). */
export function formatEntry(e: CombatLogEntry): string {
  const ability = e.ability === 'boss' ? '' : ` (${ABILITY_TEXT[e.ability]})`;
  const crit = e.crit ? ' · CRITIQUE' : '';
  return `${e.attacker} → ${e.target} · -${Math.round(e.amount)}${ability}${crit}`;
}

/** Les `limit` dernières entrées, de la plus RÉCENTE à la plus ancienne. */
export function recentEntries(log: readonly CombatLogEntry[], limit = MAX_LOG): CombatLogEntry[] {
  const n = Math.max(0, limit);
  return log.slice(Math.max(0, log.length - n)).reverse();
}
