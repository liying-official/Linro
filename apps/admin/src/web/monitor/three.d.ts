// SPDX-License-Identifier: AGPL-3.0-only
// Minimal ambient typings for the subset of Three.js primitives used alongside globe.gl.
declare module 'three' {
  export const SRGBColorSpace: string;

  export class Vector3 {
    x: number;
    y: number;
    z: number;
    constructor(x?: number, y?: number, z?: number);
    set(x: number, y: number, z: number): this;
    clone(): Vector3;
    normalize(): this;
  }

  export class Texture {
    colorSpace: string;
    anisotropy: number;
    needsUpdate: boolean;
    constructor(image?: HTMLImageElement | HTMLCanvasElement);
    dispose(): void;
  }

  export class CanvasTexture extends Texture {
    constructor(canvas: HTMLCanvasElement);
  }

  export class Material {
    dispose(): void;
  }

  export interface ShaderMaterialUniform {
    value: unknown;
  }

  export interface ShaderMaterialParameters {
    uniforms?: Record<string, ShaderMaterialUniform>;
    vertexShader?: string;
    fragmentShader?: string;
  }

  export class ShaderMaterial extends Material {
    uniforms: Record<string, ShaderMaterialUniform>;
    constructor(parameters?: ShaderMaterialParameters);
  }

  export class Object3D {}
  export class Light extends Object3D {}
  export class Scene extends Object3D {}
  export class Camera extends Object3D {}
  export interface WebGLRendererParameters {
    antialias?: boolean;
    alpha?: boolean;
    powerPreference?: 'high-performance' | 'low-power' | 'default';
    [key: string]: unknown;
  }
  export class WebGLRenderer {
    domElement: HTMLCanvasElement;
    setPixelRatio(value: number): void;
    dispose(): void;
  }
}

declare module '@globe-assets/*.jpg' {
  const assetUrl: string;
  export default assetUrl;
}
