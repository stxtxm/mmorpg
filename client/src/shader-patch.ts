// Greffon de shader : quelques lignes de GLSL ajoutées à un matériau Babylon standard ou PBR, qui garde ainsi ses
// lumières, ses ombres, son brouillard et ses instances (terrain, eau, végétation, murs qui s'effacent).

import type { Material } from '@babylonjs/core/Materials/material';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';

export interface PatchSpec {
  /** Unique par code GLSL : Babylon met les shaders compilés en cache sous ce nom. */
  name: string;
  textures?: Record<string, BaseTexture>;
  uniforms?: ReadonlyArray<{ name: string; size: number; type: 'float' | 'vec2' | 'vec3' | 'vec4' }>;
  /** Attributs de sommet en plus (`mesh.setVerticesData(nom, …)`). */
  attributes?: readonly string[];
  vertex?: Record<string, string>;
  fragment?: Record<string, string>;
  /** Écrit les uniformes, à chaque dessin (même matériau gelé). */
  bind?(ubo: UniformBuffer, scene: Scene): void;
}

export class ShaderPatch extends MaterialPluginBase {
  constructor(material: Material, private readonly spec: PatchSpec) {
    super(material, spec.name, 200, undefined, false);
    this.registerForExtraEvents = true;
    this.doNotSerialize = true;
    this._pluginManager._addPlugin(this); // après `spec` : l'ajout lit déjà le code
    this._enable(true);
  }

  override getClassName(): string { return this.spec.name; }

  override getAttributes(attributes: string[]): void { attributes.push(...(this.spec.attributes ?? [])); }

  override getSamplers(samplers: string[]): void { samplers.push(...Object.keys(this.spec.textures ?? {})); }

  override getUniforms(): { ubo: Array<{ name: string; size: number; type: string }>; vertex: string; fragment: string } {
    const ubo = [...(this.spec.uniforms ?? [])];
    const plain = ubo.map((u) => `uniform ${u.type} ${u.name};`).join('\n'); // moteurs sans tampon d'uniformes
    return { ubo, vertex: plain, fragment: plain };
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType === 'vertex') return this.spec.vertex ?? null;
    const samplers = Object.keys(this.spec.textures ?? {}).map((n) => `uniform sampler2D ${n};`).join('\n');
    const code = this.spec.fragment ?? {};
    return { ...code, CUSTOM_FRAGMENT_DEFINITIONS: `${samplers}\n${code.CUSTOM_FRAGMENT_DEFINITIONS ?? ''}` };
  }

  override hardBindForSubMesh(ubo: UniformBuffer, scene: Scene): void { this.spec.bind?.(ubo, scene); }

  override bindForSubMesh(_ubo: UniformBuffer, _scene: Scene, _engine: AbstractEngine, subMesh: SubMesh): void {
    for (const [name, tex] of Object.entries(this.spec.textures ?? {})) subMesh.effect?.setTexture(name, tex);
  }

  override hasTexture(texture: BaseTexture): boolean { return Object.values(this.spec.textures ?? {}).includes(texture); }

  override getActiveTextures(list: BaseTexture[]): void { list.push(...Object.values(this.spec.textures ?? {})); }

  override dispose(forceDisposeTextures?: boolean): void {
    if (forceDisposeTextures) for (const t of Object.values(this.spec.textures ?? {})) t.dispose();
  }
}

/** Le joueur (tête), pour le décor qui s'efface devant lui ; écrit par `World.update`. */
export const focusPoint = new Vector3(0, 1.2, 0);

/** Trame de transparence : un pixel sur deux, trois… sans tri ni mélange. */
export const DITHER = 'fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))))';

/** Fenêtre ronde dans les murs entre la caméra et le joueur : rien ne le cache jamais. */
export const SEE_THROUGH = {
  uniforms: [{ name: 'uFocus', size: 3, type: 'vec3' }, { name: 'uEye', size: 3, type: 'vec3' }] as const,
  fragment: {
    CUSTOM_FRAGMENT_MAIN_BEGIN: `{
      vec3 ray = uFocus - uEye, p = vPositionW - uEye;
      float len = length(ray), along = dot(p, ray) / len;
      vec3 gap = (p - ray * (along / len)) / max(along, 0.5); // écart angulaire : une fenêtre fixe à l'écran
      float hole = along < len - 1.6 ? 1.0 - smoothstep(0.15, 0.22, length(gap)) : 0.0;
      hole *= smoothstep(-1.6, -1.2, gap.y * len); // sous ses pieds à l'écran, rien ne le cache : banc ou parterre restent entiers
      hole = max(hole, 1.0 - smoothstep(6.5, 9.0, length(p))); // rien contre l'objectif
      if (hole > 0.01 && ${DITHER} < hole) discard;
    }`,
  },
  bind(ubo: UniformBuffer, scene: Scene): void {
    ubo.updateFloat3('uFocus', focusPoint.x, focusPoint.y, focusPoint.z);
    const eye = scene.activeCamera?.globalPosition ?? focusPoint;
    ubo.updateFloat3('uEye', eye.x, eye.y, eye.z);
  },
};
