// Réglages persistants du joueur (graphismes / caméra / confort) + presets de qualité.
// Module PUR : aucune dépendance Babylon/DOM (sauf localStorage gardé défensivement) -> testable.

export type Quality = 'low' | 'medium' | 'high';

export interface GameSettings {
  quality: Quality;
  shadows: boolean;
  bloom: boolean;
  vignette: boolean;
  cameraDistance: number; // rayon caméra (unités monde), 10..26
  reducedMotion: boolean;
  showFps: boolean;
  dayNight: boolean;      // cycle jour/nuit
}

export interface QualityPreset {
  scale: number;          // hardware scaling level (1 = natif, plus grand = plus flou/rapide)
  antialias: boolean;
  subdivisions: number;   // subdivisions du terrain
  trees: number;
  rocks: number;
  grass: number;
  flowers: number;
  shadowMap: number;      // taille de la shadow map
  bloom: boolean;
  bloomScale: number;     // résolution du pass de bloom (mesuré : coûteux, ~25 % du frame)
  glow: boolean;
  clouds: number;
  mountains: number;
}

// Presets ajustés après MESURE dans le navigateur (voir docs/PERF_SYNC.md) :
// - le coût est dominé par les pixels (hardware scaling) puis le bloom ;
// - la shadow map 2048 coûtait très cher pour un gain visuel faible -> 1536 ;
// - l'herbe est plafonnée (coût CPU par instance + vent à 30 Hz).
export const QUALITY_PRESETS: Record<Quality, QualityPreset> = {
  low: { scale: 1.6, antialias: false, subdivisions: 32, trees: 22, rocks: 12, grass: 140, flowers: 40, shadowMap: 512, bloom: false, bloomScale: 0.4, glow: false, clouds: 4, mountains: 8 },
  medium: { scale: 1.15, antialias: true, subdivisions: 56, trees: 48, rocks: 24, grass: 420, flowers: 120, shadowMap: 1024, bloom: true, bloomScale: 0.5, glow: true, clouds: 7, mountains: 12 },
  high: { scale: 1, antialias: true, subdivisions: 72, trees: 72, rocks: 34, grass: 640, flowers: 200, shadowMap: 1536, bloom: true, bloomScale: 0.65, glow: true, clouds: 10, mountains: 16 },
};

const KEY = 'mmorpg.settings.v1';

/** Qualité par défaut selon l'appareil (mobile/perf faible -> low). */
export function defaultQuality(): Quality {
  if (typeof navigator === 'undefined') return 'medium';
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (coarse || cores <= 4) return 'low';
  if (cores >= 8) return 'high';
  return 'medium';
}

export function defaultSettings(): GameSettings {
  const quality = defaultQuality();
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const p = QUALITY_PRESETS[quality];
  return {
    quality,
    shadows: quality !== 'low',
    bloom: p.bloom,
    vignette: true,
    cameraDistance: 20,
    reducedMotion: reduced,
    showFps: false,
    dayNight: true,
  };
}

export function sanitizeSettings(raw: unknown): GameSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<GameSettings>;
  const quality: Quality = r.quality === 'low' || r.quality === 'medium' || r.quality === 'high' ? r.quality : base.quality;
  const cam = typeof r.cameraDistance === 'number' && Number.isFinite(r.cameraDistance) ? r.cameraDistance : base.cameraDistance;
  return {
    quality,
    shadows: typeof r.shadows === 'boolean' ? r.shadows : base.shadows,
    bloom: typeof r.bloom === 'boolean' ? r.bloom : base.bloom,
    vignette: typeof r.vignette === 'boolean' ? r.vignette : base.vignette,
    cameraDistance: clampCam(cam),
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : base.reducedMotion,
    showFps: typeof r.showFps === 'boolean' ? r.showFps : base.showFps,
    dayNight: typeof r.dayNight === 'boolean' ? r.dayNight : base.dayNight,
  };
}

export function clampCam(v: number): number {
  return v < 10 ? 10 : v > 26 ? 26 : v;
}

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(KEY);
    return sanitizeSettings(raw ? (JSON.parse(raw) as unknown) : null);
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(s: GameSettings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* quota / mode privé */ }
}
