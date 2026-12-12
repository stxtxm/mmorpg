// Cycle jour/nuit PUR (aucune dépendance Babylon/DOM) : dérive l'état du ciel et de la lumière
// à partir d'un temps normalisé, pour que le rendu (Babylon) ne fasse qu'appliquer le résultat.
// Testable -> tests/daynight.test.ts.

export type Rgb = [number, number, number];

export interface SkyState {
  t: number;              // 0..1 (0 = minuit, 0.5 = midi)
  elevation: number;      // -1..1 hauteur du soleil
  day: number;            // 0..1
  night: number;          // 0..1
  sunDirection: Rgb;      // direction de PROPAGATION de la lumière (vers le sol)
  sunColor: Rgb;
  sunIntensity: number;
  moonLight: number;      // part de la lumière venant de la lune (0..1)
  hemiDiffuse: Rgb;
  hemiGround: Rgb;
  hemiIntensity: number;
  skyTint: Rgb;           // multiplie le dégradé de ciel
  fogColor: Rgb;
  stars: number;          // 0..1 opacité des étoiles
  moon: number;           // 0..1 opacité de la lune
  lampBoost: number;      // multiplicateur d'intensité des lanternes
  label: string;          // « Jour », « Aube », « Crépuscule », « Nuit »
}

/** Durée d'un cycle complet (jour + nuit) en secondes. */
export const DAY_CYCLE_SECONDS = 240;

function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a || 1));
  return t * t * (3 - 2 * t);
}
function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

// La nuit doit rester JOUABLE : un clair de lune franc (bleu froid) plutôt qu'un noir
// profond. La compensation se fait ICI, par les intensités de lumière (de simples uniformes :
// lune ~0,85, hémisphérique 0,76), et non par l'exposition : l'écrire à chaque image gelait
// le jeu à chaque crépuscule et à chaque aube.
const NIGHT_HEMI: Rgb = [0.55, 0.63, 0.88];
const DAY_HEMI: Rgb = [0.78, 0.86, 1];
const NIGHT_GROUND: Rgb = [0.16, 0.18, 0.27];
const DAY_GROUND: Rgb = [0.26, 0.3, 0.24];
const NIGHT_SKY: Rgb = [0.3, 0.4, 0.75];
const DAY_SKY: Rgb = [1, 1, 1];
const TWILIGHT_SKY: Rgb = [1.05, 0.72, 0.52];
const NIGHT_FOG: Rgb = [0.15, 0.19, 0.32];
const DAY_FOG: Rgb = [0.55, 0.68, 0.82];
const TWILIGHT_FOG: Rgb = [0.8, 0.58, 0.45];
const SUN_LOW: Rgb = [1, 0.62, 0.36];
const SUN_HIGH: Rgb = [1, 0.96, 0.88];
const MOON_COLOR: Rgb = [0.58, 0.68, 1];

/**
 * État du ciel pour un temps normalisé `t` (modulo 1, valeurs négatives acceptées).
 * Minuit à t=0, midi à t=0.5 : le soleil monte sur [0, 0.5] et descend sur [0.5, 1].
 */
export function skyStateAt(t: number, cycle = 1): SkyState {
  const raw = cycle > 0 ? t / cycle : t;
  const u = ((raw % 1) + 1) % 1;
  const elevation = -Math.cos(u * Math.PI * 2);

  const day = smoothstep(-0.15, 0.28, elevation);
  const night = 1 - day;
  const twilight = clamp01(1 - Math.abs(elevation) / 0.38);

  // direction de propagation : de la position du soleil vers le sol
  const px = Math.cos(u * Math.PI * 2) * 0.55;
  const py = elevation;
  const pz = 0.42;
  const len = Math.hypot(px, py, pz) || 1;
  const sunDirection: Rgb = [-px / len, -py / len, -pz / len];

  const warm = 1 - smoothstep(0.02, 0.45, elevation);
  const sunColor = mix(SUN_HIGH, SUN_LOW, warm);
  const sunIntensity = 0.05 + 1.12 * day;

  // La nuit, la lumière vient de la LUNE (position opposée au soleil, donc au-dessus du sol)
  // -> sinon la direction pointerait vers le haut et éclairerait par-dessous.
  const moonLight = smoothstep(0.35, 0.85, night);
  const lightDir: Rgb = [
    sunDirection[0] + (-sunDirection[0] - sunDirection[0]) * moonLight,
    sunDirection[1] + (-sunDirection[1] - sunDirection[1]) * moonLight,
    sunDirection[2] + (-sunDirection[2] - sunDirection[2]) * moonLight,
  ];
  const dim = Math.hypot(lightDir[0], lightDir[1], lightDir[2]) || 1;
  const finalDir: Rgb = [lightDir[0] / dim, lightDir[1] / dim, lightDir[2] / dim];

  const morning = u < 0.5;
  let label: string;
  if (elevation > 0.35) label = 'Jour';
  else if (elevation > -0.2) label = morning ? 'Aube' : 'Crépuscule';
  else label = 'Nuit';

  return {
    t: u,
    elevation,
    day,
    night,
    sunDirection: finalDir,
    sunColor: mix(sunColor, MOON_COLOR, moonLight),
    sunIntensity: sunIntensity + 0.8 * moonLight, // clair de lune : le monde reste lisible
    moonLight,
    hemiDiffuse: mix(NIGHT_HEMI, DAY_HEMI, day),
    hemiGround: mix(NIGHT_GROUND, DAY_GROUND, day),
    hemiIntensity: 0.76 + 0.16 * day,
    skyTint: mix(mix(NIGHT_SKY, DAY_SKY, day), TWILIGHT_SKY, twilight * 0.7),
    fogColor: mix(mix(NIGHT_FOG, DAY_FOG, day), TWILIGHT_FOG, twilight * 0.45),
    stars: Math.pow(night, 1.6),
    moon: smoothstep(0.3, 0.85, night),
    lampBoost: 0.25 + 1.35 * night,
    label,
  };
}
