// Premiers pas : un conseil à la fois, au moment où il sert, une seule fois par navigateur. Pur, testé.

/** Ce que le jeu sait du joueur quand il choisit un conseil. */
export interface Steps {
  /** Distance parcourue (u). */
  walked: number;
  questing: boolean;
  /** Un monstre est tout près. */
  prey: boolean;
  /** Coups portés. */
  hits: number;
  hurt: boolean;
  /** Secondes depuis que le conseil en cours est affiché. */
  shown: number;
}
/** `{action}` : la touche du joueur (input.ts) ; `touch` : le même conseil au doigt. */
export interface Tip { id: string; due(s: Steps): boolean; done(s: Steps): boolean; keys: string; touch: string }

export const TIPS: readonly Tip[] = [
  {
    id: 'marcher', due: (s) => !s.questing, done: (s) => s.questing || s.walked > 8,
    keys: '{forward} {left} {back} {right} pour marcher. Le maire Aldric t’attend sur la place, sous le point d’exclamation.',
    touch: 'Glisse ton pouce sur le disque de gauche pour marcher. Le maire Aldric t’attend sur la place, sous le point d’exclamation.',
  },
  {
    id: 'suivre', due: (s) => s.questing, done: (s) => s.shown > 9,
    keys: 'La flèche dorée, sous le nom de ta quête, montre toujours où aller. {map} ouvre la carte de l’île.',
    touch: 'La flèche dorée, sous le nom de ta quête, montre toujours où aller. Touche la carte ronde pour voir toute l’île.',
  },
  {
    id: 'frapper', due: (s) => s.prey, done: (s) => s.hits >= 3,
    keys: '{action} pour frapper, {skill} pour frapper fort, {dodge} pour esquiver. Une bête ne se défend que si tu la touches : prends-les une par une.',
    touch: 'Le gros bouton frappe, les petits frappent fort ou esquivent. Une bête ne se défend que si tu la touches : prends-les une par une.',
  },
  {
    id: 'souffler', due: (s) => s.hurt, done: (s) => !s.hurt,
    keys: 'Tu faiblis : recule. Après cinq secondes sans combattre, tes forces reviennent. {potion} boit une potion.',
    touch: 'Tu faiblis : recule. Après cinq secondes sans combattre, tes forces reviennent. Le bouton rouge boit une potion.',
  },
];

/** Conseil à montrer maintenant ; celui que le joueur vient de suivre rejoint `seen`. */
export function advise(now: Tip | undefined, seen: Set<string>, s: Steps): Tip | undefined {
  if (now && !seen.has(now.id) && !now.done(s)) return now;
  if (now) seen.add(now.id);
  return TIPS.find((t) => !seen.has(t.id) && t.due(s) && !t.done(s));
}

const SEEN_KEY = 'mmorpg.tips';
export function loadSeen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}
export function saveSeen(seen: ReadonlySet<string>): void {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen])); } catch { /* mode privé : les conseils reviendront */ }
}
