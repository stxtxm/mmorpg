import { describe, it, expect } from 'vitest';
import {
  summarizeFrames, recommendQuality, describeSample, MIN_MS, shouldRemeasure, RESIZE_RATIO,
  adaptiveDowngrade, ADAPT_FPS, ADAPT_MIN_MS, ADAPT_COOLDOWN_MS,
  FPS_HIGH, FPS_MEDIUM, P95_HIGH_MS, P95_MEDIUM_MS,
} from '../client/src/perf';
import { hardwareScaling, defaultQualityFrom, sanitizeSettings, defaultSettings, QUALITY_PRESETS } from '../client/src/settings';

const frames = (ms: number, n: number): number[] => new Array(n).fill(ms);

describe('mesure de performance', () => {
  it('summarizeFrames : FPS moyen cohérent', () => {
    const s = summarizeFrames(frames(16.7, 60)); // ~60 fps
    expect(s.frames).toBe(60);
    expect(s.avgFps).toBeCloseTo(59.9, 0);
    expect(s.p95Ms).toBeCloseTo(16.7, 1);
    expect(s.worstMs).toBeCloseTo(16.7, 1);
  });

  it('summarizeFrames : le p95 révèle les à-coups que la moyenne cache', () => {
    const stuttery = [...frames(10, 95), ...frames(120, 5)]; // 5 frames à 120 ms
    const s = summarizeFrames(stuttery);
    expect(s.p95Ms).toBe(120);
    expect(s.worstMs).toBe(120);
    expect(s.avgFps).toBeGreaterThan(40); // la moyenne est trompeuse…
    expect(s.p95Ms).toBeGreaterThan(P95_HIGH_MS); // …le p95 non
  });

  it('summarizeFrames : échantillon vide ou dégénéré', () => {
    expect(summarizeFrames([])).toEqual({ frames: 0, totalMs: 0, avgFps: 0, p95Ms: 0, worstMs: 0 });
    expect(summarizeFrames([0, 0]).avgFps).toBe(0); // division par zéro évitée
  });

  it('recommendQuality : trois paliers cohérents', () => {
    expect(recommendQuality(summarizeFrames(frames(16, 120)), 'low')).toBe('high');
    expect(recommendQuality(summarizeFrames(frames(24, 120)), 'low')).toBe('medium');
    expect(recommendQuality(summarizeFrames(frames(50, 120)), 'high')).toBe('low');
  });

  it('recommendQuality : ne surestime pas quand le matériel rame', () => {
    // 65 fps moyens mais ~7 % de frames à 90 ms -> pas la qualité haute
    const s = summarizeFrames([...frames(10, 112), ...frames(90, 8)]);
    expect(s.avgFps).toBeGreaterThan(FPS_HIGH);
    expect(recommendQuality(s, 'high')).not.toBe('high');
  });

  // Rendre « moyenne » sans mesure faisait MONTER une machine trop lente pour être mesurée
  // (observé : « Qualité adaptée : moyenne (aucune frame mesurée) » depuis « basse »).
  it('recommendQuality : sans mesure exploitable, la qualité ne change pas (et ne monte jamais)', () => {
    const short = summarizeFrames(frames(10, 5)); // 50 ms de mesure : inexploitable
    expect(short.totalMs).toBeLessThan(MIN_MS);
    for (const q of ['low', 'medium', 'high'] as const) {
      expect(recommendQuality(short, q)).toBe(q);
      expect(recommendQuality(summarizeFrames([]), q)).toBe(q);
    }
  });

  it('recommendQuality : très peu de frames sur une vraie durée = machine qui rame', () => {
    // 3 s à ~2 fps : seulement 6 frames, mais la conclusion est claire -> basse
    const slow = summarizeFrames(frames(500, 6));
    expect(slow.totalMs).toBeGreaterThanOrEqual(MIN_MS);
    expect(recommendQuality(slow, 'medium')).toBe('low');
  });

  it('les seuils sont ordonnés (médium entre les deux)', () => {
    expect(FPS_MEDIUM).toBeLessThan(FPS_HIGH);
    expect(P95_MEDIUM_MS).toBeGreaterThan(P95_HIGH_MS);
  });

  it('describeSample : résumé lisible', () => {
    expect(describeSample(summarizeFrames([]))).toMatch(/aucune/);
    expect(describeSample(summarizeFrames(frames(16, 30)))).toMatch(/fps/);
  });

  it('seuils calés sur les budgets 60 Hz / 30 Hz', () => {
    // 55 fps ≈ 18 ms : sous le budget 60 Hz (16,7 ms) avec un peu de marge.
    expect(FPS_HIGH).toBeGreaterThanOrEqual(54);
    expect(P95_HIGH_MS).toBeLessThan(1000 / 45);
    // 40 fps ≈ 25 ms : encore au-dessus des 30 Hz (33 ms).
    expect(FPS_MEDIUM).toBeGreaterThanOrEqual(1000 / 28);
    expect(P95_MEDIUM_MS).toBeLessThan(1000 / 24);
  });

  it('shouldRemeasure : seulement si la taille change vraiment', () => {
    const px = 1280 * 800;
    expect(shouldRemeasure(px, px)).toBe(false);
    expect(shouldRemeasure(px, px * 1.1)).toBe(false); // petite variation : on garde
    expect(shouldRemeasure(px, px * RESIZE_RATIO)).toBe(true); // passage en plein écran
    expect(shouldRemeasure(px, px / 2)).toBe(true); // rotation / petite fenêtre
    expect(shouldRemeasure(0, px)).toBe(false); // pas de base de comparaison
    expect(shouldRemeasure(px, 0)).toBe(false);
  });
});

describe('qualité adaptative en jeu', () => {
  const steady = (ms: number, n = 120): ReturnType<typeof summarizeFrames> => summarizeFrames(new Array<number>(n).fill(ms));
  const NOW = 100000;
  const fresh = { now: NOW, lastChangeAt: 0 }; // répit écoulé

  it('allège quand le FPS reste sous le palier courant', () => {
    expect(adaptiveDowngrade({ quality: 'high', sample: steady(25), ...fresh })).toBe('medium'); // 40 fps < 48
    expect(adaptiveDowngrade({ quality: 'medium', sample: steady(40), ...fresh })).toBe('low'); // 25 fps < 30
  });

  it('allège sur les à-coups même si la moyenne est bonne', () => {
    // 320 frames sur ~4,8 s : moyenne bonne (66 fps) mais 6 % de frames à 90 ms.
    const stuttery = summarizeFrames([...new Array<number>(300).fill(10), ...new Array<number>(20).fill(90)]);
    expect(stuttery.avgFps).toBeGreaterThan(ADAPT_FPS.high);
    expect(stuttery.p95Ms).toBeGreaterThan(P95_HIGH_MS);
    expect(adaptiveDowngrade({ quality: 'high', sample: stuttery, ...fresh })).toBe('medium');
  });

  it('ne touche à rien quand le palier est tenu', () => {
    expect(adaptiveDowngrade({ quality: 'high', sample: steady(16), ...fresh })).toBeNull();
    expect(adaptiveDowngrade({ quality: 'medium', sample: steady(28), ...fresh })).toBeNull(); // ~36 fps
  });

  it('ne descend jamais sous « basse » et ne remonte pas toute seule', () => {
    expect(adaptiveDowngrade({ quality: 'low', sample: steady(500), ...fresh })).toBeNull();
    // 5 fps en haute : une seule marche à la fois (haute -> moyenne)
    expect(adaptiveDowngrade({ quality: 'high', sample: steady(200), ...fresh })).toBe('medium');
  });

  it('allège aussi quand la machine est si lente qu’elle produit peu de frames', () => {
    // 4 frames sur 3 s = ~1,3 fps : peu de frames, mais la durée suffit à conclure.
    const crawl = summarizeFrames([600, 800, 800, 800]);
    expect(crawl.frames).toBeLessThan(10);
    expect(crawl.totalMs).toBeGreaterThanOrEqual(ADAPT_MIN_MS);
    expect(adaptiveDowngrade({ quality: 'high', sample: crawl, ...fresh })).toBe('medium');
  });

  it('respecte le répit et le manque de données', () => {
    const slow = steady(40);
    expect(adaptiveDowngrade({ quality: 'high', sample: slow, now: NOW, lastChangeAt: NOW - ADAPT_COOLDOWN_MS + 1 })).toBeNull();
    const short = steady(10, 5);
    expect(short.totalMs).toBeLessThan(ADAPT_MIN_MS);
    expect(adaptiveDowngrade({ quality: 'high', sample: short, ...fresh })).toBeNull();
    expect(adaptiveDowngrade({ quality: 'high', sample: summarizeFrames([]), ...fresh })).toBeNull();
  });
});

describe('halos lumineux (remplacement du bloom plein écran)', () => {
  it('chaque preset définit une intensité de halo, la haute au-dessus de la moyenne', () => {
    expect(QUALITY_PRESETS.low.halo).toBeGreaterThan(0);
    expect(QUALITY_PRESETS.medium.halo).toBeGreaterThan(QUALITY_PRESETS.low.halo);
    expect(QUALITY_PRESETS.high.halo).toBeGreaterThan(QUALITY_PRESETS.medium.halo);
  });

  it('reprend l’ancien réglage « bloom » sans le perdre', () => {
    expect(sanitizeSettings({ bloom: false }).halos).toBe(false);
    expect(sanitizeSettings({ bloom: true }).halos).toBe(true);
    // le nouveau nom est prioritaire
    expect(sanitizeSettings({ halos: true, bloom: false }).halos).toBe(true);
    expect(sanitizeSettings({ halos: false, bloom: true }).halos).toBe(false);
    expect(sanitizeSettings({}).halos).toBe(defaultSettings().halos);
  });
});

describe('résolution et preset initial', () => {
  it('hardwareScaling : 1× à DPR 1, plafonné sur HiDPI', () => {
    expect(hardwareScaling('high', 1)).toBeCloseTo(1, 5);
    expect(hardwareScaling('high', 3)).toBeCloseTo(1 / QUALITY_PRESETS.high.dprCap, 5);
    expect(hardwareScaling('low', 3)).toBeCloseTo(QUALITY_PRESETS.low.scale, 5); // cap 1
    expect(hardwareScaling('medium', 1.35)).toBeCloseTo(QUALITY_PRESETS.medium.scale / 1.35, 5);
    expect(hardwareScaling('high', Number.NaN)).toBeCloseTo(1, 5); // DPR invalide
  });

  it('defaultQualityFrom : les gros écrans baissent d’un cran', () => {
    const pc = (w: number, h: number, dpr: number, cores = 8) => ({ cores, coarsePointer: false, width: w, height: h, dpr });
    expect(defaultQualityFrom(pc(1280, 800, 1))).toBe('high');
    expect(defaultQualityFrom(pc(1920, 1080, 1))).toBe('medium');
    expect(defaultQualityFrom(pc(2560, 1440, 1))).toBe('low');
    expect(defaultQualityFrom({ ...pc(1280, 800, 1), cores: 4 })).toBe('low');
    expect(defaultQualityFrom({ ...pc(1280, 800, 1), coarsePointer: true })).toBe('low');
    // Écran HiDPI : 2× plus de pixels -> on ne part pas en haute.
    expect(defaultQualityFrom(pc(1280, 800, 2, 16))).not.toBe('high');
  });
});
