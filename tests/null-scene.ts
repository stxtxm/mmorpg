import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';

// Sous Node, DynamicTexture n'a ni document ni OffscreenCanvas : un canevas factice dont le
// contexte 2D accepte tout suffit, les tests ne regardent pas les pixels.
const ctx: unknown = new Proxy(() => ctx, { get: () => ctx, set: () => true });
(globalThis as Record<string, unknown>).OffscreenCanvas ??= class { width = 0; height = 0; getContext(): unknown { return ctx; } };

/** Scène Babylon sans GPU ni DOM, pour tester ce que le rendu crée et règle. */
export function nullScene(): Scene {
  return new Scene(new NullEngine());
}
