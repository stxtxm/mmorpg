// Mesure de performance du rendu : agrégation de durées de frame + choix de qualité.
// Module PUR (aucune dépendance Babylon/DOM) -> testable, et même logique réutilisée
// par le bouton « Mesurer » du menu.

import type { Quality } from './settings';

export interface PerfSample {
  frames: number;
  totalMs: number; // durée réellement couverte par l'échantillon
  avgFps: number;
  p95Ms: number;   // 95 % des frames sont plus rapides que ça : mesure les à-coups
  worstMs: number;
}

/** Agrège des durées de frame (ms) en FPS moyen + queue de distribution. */
export function summarizeFrames(frameMs: number[]): PerfSample {
  const frames = frameMs.length;
  if (frames === 0) return { frames: 0, totalMs: 0, avgFps: 0, p95Ms: 0, worstMs: 0 };
  let total = 0;
  for (const ms of frameMs) total += ms;
  const sorted = [...frameMs].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return {
    frames,
    totalMs: total,
    avgFps: total > 0 ? (1000 * frames) / total : 0,
    p95Ms: p95,
    worstMs: sorted[sorted.length - 1],
  };
}

// Seuils calés sur les budgets de frame : 60 Hz (16,7 ms) et 30 Hz (33 ms).
// - haute : il faut tenir le 60 Hz AVEC de la marge (55 fps) et des à-coups sous
//   22 ms (1,3 budget) ; à 52 fps on voyait déjà des saccades à l'écran.
// - moyenne : au moins 40 fps (25 ms) avec un p95 sous 40 ms, sinon on est déjà
//   sous le seuil des 30 Hz par moments -> basse.
export const FPS_HIGH = 55;
export const FPS_MEDIUM = 40;
export const P95_HIGH_MS = 22;
export const P95_MEDIUM_MS = 40;
/** En dessous, l'échantillon ne couvre pas assez de temps pour conclure (chargement, onglet caché…). */
export const MIN_MS = 1500;

/**
 * Recommande une qualité à partir d'une mesure RÉELLE sur l'appareil.
 * On regarde le FPS moyen ET le p95 : un FPS moyen correct avec des à-coups
 * ne mérite pas la qualité haute. Sans mesure exploitable, on garde `current` :
 * rendre « moyenne » faisait MONTER la qualité d'une machine trop lente pour être mesurée.
 */
export function recommendQuality(sample: PerfSample, current: Quality): Quality {
  // Peu de frames ne veut PAS dire « pas de données » : sur 3 s, 6 frames = ~2 fps -> basse.
  // C'est la DURÉE couverte qui dit si la mesure est exploitable.
  if (sample.frames === 0 || sample.totalMs < MIN_MS) return current;
  if (sample.avgFps >= FPS_HIGH && sample.p95Ms <= P95_HIGH_MS) return 'high';
  if (sample.avgFps >= FPS_MEDIUM && sample.p95Ms <= P95_MEDIUM_MS) return 'medium';
  return 'low';
}

/** Taille de fenêtre de mesure conseillée (ms). */
export const MEASURE_MS = 3000;

// --- Qualité adaptative : surveillance pendant la partie ---------------------
/** Fenêtre minimale pour conclure (évite de réagir à trois frames isolées). */
export const ADAPT_MIN_MS = 2000;
/** Délai après un changement de qualité : le rebuild du monde fausse la mesure. */
export const ADAPT_COOLDOWN_MS = 10000;
/**
 * FPS sous lesquels on allège, par qualité courante. Volontairement plus bas que
 * les seuils d'attribution (55/40) : c'est une marge anti-oscillation — on ne
 * descend que si l'appareil rate franchement le palier en cours.
 */
export const ADAPT_FPS: Record<Quality, number> = { high: 48, medium: 30, low: 0 };
/** Marge de p95 tolérée au-delà du budget du palier courant (ms). */
export const ADAPT_P95_SLACK_MS = 20;

export interface AdaptiveInput {
  quality: Quality;      // palier appliqué actuellement
  sample: PerfSample;    // mesure glissante des dernières secondes
  now: number;           // performance.now()
  lastChangeAt: number;  // dernier changement de qualité (manuel ou auto)
}

/**
 * Palier inférieur à appliquer pendant la partie, ou `null` si tout va bien.
 * Ne remonte JAMAIS automatiquement : remonter demanderait une mesure volontaire
 * (bouton du menu), sinon on oscillerait entre deux paliers à chaque variation.
 */
export function adaptiveDowngrade(input: AdaptiveInput): Quality | null {
  const { quality, sample, now, lastChangeAt } = input;
  if (quality === 'low') return null; // déjà au plancher
  // Peu de frames ne veut pas dire « pas de données » : sur une machine à 2 fps,
  // 3 s ne contiennent que ~6 frames. C'est la DURÉE couverte qui compte (même
  // raisonnement que recommendQuality), sinon on n'allège jamais les pires cas.
  if (sample.frames < 3 || sample.totalMs < ADAPT_MIN_MS) return null;
  if (now - lastChangeAt < ADAPT_COOLDOWN_MS) return null; // on laisse respirer
  const budgetP95 = (quality === 'high' ? P95_HIGH_MS : P95_MEDIUM_MS) + ADAPT_P95_SLACK_MS;
  const tooSlow = sample.avgFps < ADAPT_FPS[quality];
  const stutters = sample.p95Ms > budgetP95;
  if (!tooSlow && !stutters) return null;
  return quality === 'high' ? 'medium' : 'low';
}

/**
 * Faut-il refaire une mesure après un changement de taille ?
 * Le coût suit le nombre de pixels rendus : à taille changée de ±35 % (fenêtre
 * redimensionnée, plein écran, rotation, écran HiDPI différent) l'ancien preset
 * n'est plus pertinent.
 */
export const RESIZE_RATIO = 1.35;
export function shouldRemeasure(beforePixels: number, afterPixels: number, ratio = RESIZE_RATIO): boolean {
  if (!(beforePixels > 0) || !(afterPixels > 0)) return false;
  const r = afterPixels / beforePixels;
  return r >= ratio || r <= 1 / ratio;
}

export function qualityLabel(q: Quality): string {
  return q === 'high' ? 'Haute' : q === 'medium' ? 'Moyenne' : 'Basse';
}

/** Résumé lisible d'une mesure (utilisé dans le menu et la barre de statut). */
export function describeSample(sample: PerfSample): string {
  if (sample.frames === 0) return 'aucune frame mesurée';
  return `${Math.round(sample.avgFps)} fps · p95 ${Math.round(sample.p95Ms)} ms · pire ${Math.round(sample.worstMs)} ms`;
}
