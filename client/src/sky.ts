// Ciel : un dôme centré sur la caméra, entièrement peint par son shader (un draw call) : brume d'horizon de la couleur
// du brouillard — le terrain s'y fond sans couture —, dégradé, soleil ou lune, étoiles, nuages et îles lointaines.

import type { Scene } from '@babylonjs/core/scene';
import { Constants } from '@babylonjs/core/Engines/constants';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import type { SkyState } from './daynight';
import { ShaderPatch } from './shader-patch';
import { paintOnce, smoothNoise } from './textures';

export interface Sky { apply(s: SkyState): void; dispose(): void }

const NOISE = 128;
/** Bruit de nuages sans couture : R grandes masses, G détail. */
function paintClouds(): Uint8Array {
  const out = new Uint8Array(NOISE * NOISE * 4);
  for (let y = 0; y < NOISE; y++) {
    for (let x = 0; x < NOISE; x++) {
      const n = (f: number, s: number): number => smoothNoise((x / NOISE) * f, (y / NOISE) * f, s, f);
      const i = (y * NOISE + x) * 4;
      out[i] = 255 * (n(4, 21) * 0.5 + n(9, 22) * 0.3 + n(19, 23) * 0.2);
      out[i + 1] = 255 * (n(12, 24) * 0.5 + n(27, 25) * 0.3 + n(55, 26) * 0.2);
      out[i + 3] = 255;
    }
  }
  return out;
}

const FRAGMENT = `{
  vec3 dir = normalize(vPositionW - vEyePosition.xyz);
  float up = max(dir.y, 0.0), t = uSky.x, night = uSky.y;
  vec3 c = mix(uHaze, mix(vec3(0.62, 0.82, 0.97), vec3(0.27, 0.5, 0.86), smoothstep(0.06, 0.6, up)) * uTint, smoothstep(0.0, 0.2, up));
  float near = max(dot(dir, uOrb), 0.0);
  c += uGlow * (smoothstep(0.99905, 0.9994, near) * (0.75 + 0.25 * texture2D(skyNoise, dir.xy * 9.0).g) + pow(near, 26.0) * 0.22);
  vec3 cell = dir * 110.0, spot = fract(cell) - 0.5; // une étoile par case tirée au sort
  float dice = fract(sin(dot(floor(cell), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  c += vec3(0.85, 0.9, 1.0) * step(0.992, dice) * smoothstep(0.32, 0.05, length(spot)) * night * smoothstep(0.03, 0.2, up);
  vec2 q = dir.xz / (up + 0.13);
  vec2 drift = vec2(t * 0.0011, t * 0.0004);
  float fine = texture2D(skyNoise, q * 0.13 - drift * 1.6).g;
  float mass = texture2D(skyNoise, q * 0.045 + drift).r * 0.68 + fine * 0.32;
  float lee = texture2D(skyNoise, (q + uOrb.xz * 0.9) * 0.045 + drift).r * 0.68 + fine * 0.32; // plus dense côté soleil : à l'ombre
  float body = smoothstep(0.53, 0.7, mass) * smoothstep(0.012, 0.09, up);
  vec3 lit = mix(vec3(1.0, 0.98, 0.94), uHaze * 1.5, night * 0.75);
  c = mix(c, mix(mix(uHaze, c, 0.35), lit, clamp(0.62 + (mass - lee) * 4.5, 0.0, 1.0)), body * 0.88);
  float az = atan(dir.x, -dir.z); // couture derrière la caméra, qui regarde toujours le nord
  float ridge = (texture2D(skyNoise, vec2(az * 0.41, 0.37)).r - 0.44) * 0.2 + (texture2D(skyNoise, vec2(az * 1.9, 0.71)).g - 0.5) * 0.035;
  float back = (texture2D(skyNoise, vec2(az * 0.62 + 0.4, 0.13)).r - 0.42) * 0.24 + (texture2D(skyNoise, vec2(az * 1.3, 0.29)).g - 0.5) * 0.03;
  vec3 far = mix(vec3(0.24, 0.36, 0.5), vec3(0.07, 0.09, 0.17), night);
  c = mix(c, mix(uHaze, far, 0.22), smoothstep(0.0, 0.004, back - dir.y));
  c = mix(c, mix(uHaze, far, 0.44), smoothstep(0.0, 0.004, ridge - dir.y));
  color = vec4(mix(uHaze, c, smoothstep(-0.004, 0.03, dir.y)), 1.0);
}`;

export function createSky(scene: Scene, opts: { radius: number; reducedMotion?: boolean }): Sky {
  const noise = RawTexture.CreateRGBATexture(paintOnce('nuages', paintClouds), NOISE, NOISE, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
  noise.wrapU = noise.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
  const mat = new StandardMaterial('skyMat', scene);
  mat.disableLighting = true;
  mat.emissiveColor = Color3.Black();
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  let state: SkyState | null = null;
  const start = performance.now();
  new ShaderPatch(mat, {
    name: 'SkyPatch',
    textures: { skyNoise: noise },
    uniforms: [{ name: 'uSky', size: 2, type: 'vec2' }, { name: 'uHaze', size: 3, type: 'vec3' }, { name: 'uTint', size: 3, type: 'vec3' }, { name: 'uOrb', size: 3, type: 'vec3' }, { name: 'uGlow', size: 3, type: 'vec3' }],
    fragment: { CUSTOM_FRAGMENT_BEFORE_FOG: FRAGMENT },
    bind: (ubo) => {
      if (!state) return;
      const [x, y, z] = state.sunDirection, k = Math.min(1, state.sunIntensity) * (state.moonLight > 0 ? 0.9 : 1.5);
      ubo.updateFloat2('uSky', opts.reducedMotion ? 0 : (performance.now() - start) / 1000, state.stars);
      ubo.updateFloat3('uHaze', ...state.fogColor);
      ubo.updateFloat3('uTint', ...state.skyTint);
      ubo.updateFloat3('uOrb', -x, -y, -z); // l'astre est à l'opposé de la lumière qu'il envoie
      ubo.updateFloat3('uGlow', state.sunColor[0] * k, state.sunColor[1] * k, state.sunColor[2] * k);
    },
  });
  mat.freeze();
  // Le dôme s'arrête un peu sous l'horizon : la caméra plonge, le reste du ciel ne coûte rien.
  const dome = CreateSphere('sky', { diameter: opts.radius * 2, segments: 12, slice: 0.56 }, scene);
  dome.material = mat;
  dome.infiniteDistance = true;
  dome.alwaysSelectAsActiveMesh = true;
  dome.isPickable = false;
  dome.applyFog = false;
  return {
    apply: (s) => { state = s; },
    dispose: () => { dome.dispose(); mat.dispose(false, false); noise.dispose(); },
  };
}
