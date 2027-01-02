// Réglages persistants du joueur (graphismes / caméra / confort) + presets de qualité.
// Module PUR : aucune dépendance Babylon/DOM (sauf localStorage gardé défensivement) -> testable.

export type Quality = 'low' | 'medium' | 'high';

export interface GameSettings {
  quality: Quality;
  shadows: boolean;
  halos: boolean;         // halos lumineux autour des lanternes (remplace le bloom plein écran)
  vignette: boolean;
  cameraDistance: number; // rayon caméra (unités monde), 10..26
  reducedMotion: boolean;
  showFps: boolean;
  dayNight: boolean;      // cycle jour/nuit
  adaptive: boolean;      // allège la qualité automatiquement si les FPS chutent en jeu
}

export interface QualityPreset {
  scale: number;          // hardware scaling level (1 = natif, plus grand = plus flou/rapide)
  dprCap: number;         // plafond de densité de rendu : sur écran HiDPI on rend en dessous du natif
  antialias: boolean;
  view: number;           // distance de vue (u) : plan lointain, brouillard et ciel vont ensemble
  cell: number;           // maille du terrain (u)
  treeRange: number;      // distance d'affichage des arbres (u)
  undergrowth: number;    // 1 = sous-bois plein
  grass: number;          // touffes d'herbe par cellule de 6 u autour du joueur
  atlas: number;          // côté d'une case de l'atlas végétal (px)
  shadowMap: number;      // taille de la shadow map
  halo: number;           // intensité des halos lumineux (0 = aucun) — coût par source, pas par pixel
}

// Presets réglés par la MESURE (docs/PERF_SYNC.md) : le coût suit d'abord les pixels rendus (hardware scaling), puis les
// ombres portées, puis la végétation (découpe alpha). La distance de vue change ce que l'on voit, `treeRange` ce que ça coûte.
// En bas, aucun arbre ne manque (on s'y cogne) : ils se montrent d'un peu moins loin, pour le même nombre à dessiner.
// `dprCap` : mesuré, un écran HiDPI rendait jusqu'ici à 1× CSS (flou) ; on rend
// maintenant entre 1× et `dprCap`× la taille CSS selon le preset, pour que la
// netteté coûte ce que le preset peut se permettre.
export const QUALITY_PRESETS: Record<Quality, QualityPreset> = {
  low: { scale: 1.6, dprCap: 1, antialias: false, view: 190, cell: 3, treeRange: 92, undergrowth: 0.7, grass: 10, atlas: 128, shadowMap: 512, halo: 0.5 },
  medium: { scale: 1.15, dprCap: 1.35, antialias: true, view: 260, cell: 2, treeRange: 165, undergrowth: 1, grass: 40, atlas: 128, shadowMap: 1024, halo: 0.85 },
  high: { scale: 1, dprCap: 1.5, antialias: true, view: 330, cell: 1.5, treeRange: 225, undergrowth: 1, grass: 80, atlas: 256, shadowMap: 1536, halo: 1.25 },
};

/**
 * Niveau de hardware scaling à passer à Babylon pour un preset donné.
 * `dpr` = window.devicePixelRatio. À 1× (écran classique) on retombe sur
 * `scale` ; sur HiDPI on rend plus fin, mais plafonné par le preset.
 */
export function hardwareScaling(quality: Quality, dpr: number): number {
  const p = QUALITY_PRESETS[quality];
  const safe = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const effective = Math.min(Math.max(safe, 1), p.dprCap);
  return p.scale / effective;
}

const KEY = 'mmorpg.settings.v1';

export interface DeviceProfile {
  cores: number;
  coarsePointer: boolean;
  width: number;  // fenêtre, en px CSS
  height: number;
  dpr: number;
}

/** Profil de l'appareil tel qu'observable avant de créer le moteur. */
export function deviceProfile(): DeviceProfile {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { cores: 4, coarsePointer: false, width: 1280, height: 800, dpr: 1 };
  }
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return {
    cores: navigator.hardwareConcurrency ?? 4,
    coarsePointer: coarse,
    width: window.innerWidth || 1280,
    height: window.innerHeight || 800,
    dpr: window.devicePixelRatio || 1,
  };
}

/**
 * Qualité initiale, avant toute mesure réelle. On estime les **pixels rendus** par
 * chaque preset (taille CSS × (DPR plafonné)² / scale²) : mesuré, le temps de frame
 * suit le nombre de mégapixels rendus bien plus que la complexité de la scène.
 * Le DPR compte donc doublement : un écran HiDPI rend jusqu'à 2,25× plus de pixels.
 */
export function defaultQualityFrom(p: DeviceProfile): Quality {
  if (p.coarsePointer || p.cores <= 4) return 'low';
  const dpr = Math.max(Number.isFinite(p.dpr) ? p.dpr : 1, 1);
  const cssMp = (p.width * p.height) / 1e6;
  const renderMp = (q: Quality): number => {
    const preset = QUALITY_PRESETS[q];
    const eff = Math.min(dpr, preset.dprCap);
    return (cssMp * eff * eff) / (preset.scale * preset.scale);
  };
  if (p.cores >= 8 && renderMp('high') <= 1.6) return 'high';
  if (renderMp('medium') <= 2.4) return 'medium';
  return 'low';
}

/** Qualité par défaut selon l'appareil (mobile/perf faible/grand écran -> plus bas). */
export function defaultQuality(): Quality {
  return defaultQualityFrom(deviceProfile());
}

export function defaultSettings(): GameSettings {
  const quality = defaultQuality();
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const p = QUALITY_PRESETS[quality];
  return {
    quality,
    shadows: quality !== 'low',
    halos: p.halo > 0,
    vignette: true,
    cameraDistance: 20,
    reducedMotion: reduced,
    showFps: false,
    dayNight: true,
    adaptive: true,
  };
}

export function sanitizeSettings(raw: unknown): GameSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  // `bloom` (ancien nom, avant les halos) reste lu pour ne pas perdre le réglage.
  const r = raw as Partial<GameSettings> & { bloom?: boolean };
  const quality: Quality = r.quality === 'low' || r.quality === 'medium' || r.quality === 'high' ? r.quality : base.quality;
  const cam = typeof r.cameraDistance === 'number' && Number.isFinite(r.cameraDistance) ? r.cameraDistance : base.cameraDistance;
  return {
    quality,
    shadows: typeof r.shadows === 'boolean' ? r.shadows : base.shadows,
    halos: typeof r.halos === 'boolean' ? r.halos : typeof r.bloom === 'boolean' ? r.bloom : base.halos,
    vignette: typeof r.vignette === 'boolean' ? r.vignette : base.vignette,
    cameraDistance: clampCam(cam),
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : base.reducedMotion,
    showFps: typeof r.showFps === 'boolean' ? r.showFps : base.showFps,
    dayNight: typeof r.dayNight === 'boolean' ? r.dayNight : base.dayNight,
    adaptive: typeof r.adaptive === 'boolean' ? r.adaptive : base.adaptive,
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

/** Des réglages ont-ils déjà été enregistrés ? Alors la qualité a été choisie (menu ou mesure). */
export function hasSavedSettings(): boolean {
  try { return localStorage.getItem(KEY) !== null; } catch { return false; }
}

export function saveSettings(s: GameSettings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* quota / mode privé */ }
}
