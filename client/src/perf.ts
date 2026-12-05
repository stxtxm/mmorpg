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

// Seuils : viser 60 fps stable (avec marge), tolérer 30 fps, en dessous on allège.
export const FPS_HIGH = 52;
export const FPS_MEDIUM = 34;
export const P95_HIGH_MS = 26;
export const P95_MEDIUM_MS = 45;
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

export function qualityLabel(q: Quality): string {
  return q === 'high' ? 'Haute' : q === 'medium' ? 'Moyenne' : 'Basse';
}

/** Résumé lisible d'une mesure (utilisé dans le menu et la barre de statut). */
export function describeSample(sample: PerfSample): string {
  if (sample.frames === 0) return 'aucune frame mesurée';
  return `${Math.round(sample.avgFps)} fps · p95 ${Math.round(sample.p95Ms)} ms · pire ${Math.round(sample.worstMs)} ms`;
}
