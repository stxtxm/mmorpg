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
 * ne mérite pas la qualité haute.
 */
export function recommendQuality(sample: PerfSample): Quality {
  // Peu de frames ne veut PAS dire « pas de données » : sur 3 s, 6 frames = ~2 fps -> basse.
  // C'est la DURÉE couverte qui dit si la mesure est exploitable.
  if (sample.frames === 0 || sample.totalMs < MIN_MS) return 'medium';
  if (sample.avgFps >= FPS_HIGH && sample.p95Ms <= P95_HIGH_MS) return 'high';
  if (sample.avgFps >= FPS_MEDIUM && sample.p95Ms <= P95_MEDIUM_MS) return 'medium';
  return 'low';
}

/** Taille de fenêtre de mesure conseillée (ms). */
export const MEASURE_MS = 3000;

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
