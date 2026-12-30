// SPDX-License-Identifier: AGPL-3.0-only
/// <reference path="./three.d.ts" />
import { CanvasTexture, ShaderMaterial, Texture, Vector3 } from 'three';
import earthDayUrl from '@globe-assets/earth-day.jpg';
import earthNightUrl from '@globe-assets/earth-night.jpg';
export { getSubsolarPoint } from './solar-math';

function solidTexture(color: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
  }
  return new CanvasTexture(canvas);
}

/** Render a neutral globe while the bundled images load, including on image failure. */
export function createDayNightTextures(): {
  dayTexture: CanvasTexture;
  nightTexture: CanvasTexture;
} {
  return { dayTexture: solidTexture('#1b4f7a'), nightTexture: solidTexture('#0e192c') };
}

function loadImageTexture(url: string): Promise<Texture> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const tex = new Texture(img);
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      resolve(tex);
    };
    img.onerror = () => reject(new Error(`Failed to load globe texture: ${url}`));
    img.src = url;
  });
}

/**
 * Load the two three-globe example textures from the local build via <img>.
 * See docs/SOURCES.md for asset provenance.
 */
export async function loadSatelliteDayNightTextures(): Promise<{
  dayTexture: Texture;
  nightTexture: Texture;
}> {
  const [dayTexture, nightTexture] = await Promise.all([
    loadImageTexture(earthDayUrl),
    loadImageTexture(earthNightUrl),
  ]);
  return { dayTexture, nightTexture };
}

const DAY_NIGHT_VS = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    // world-space normal 自动包含 three-globe 内部 globeObj.rotation.y = -PI/2 旋转
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const DAY_NIGHT_FS = /* glsl */ `
  uniform sampler2D uDayTexture;
  uniform sampler2D uNightTexture;
  uniform vec3 uSunDir;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 S = normalize(uSunDir);

    float sunDot = dot(N, S);
    // 真实晨昏线平滑过渡带（±8° 曙暮光区）
    float dayFactor = smoothstep(-0.14, 0.14, sunDot);

    vec3 dayCol = texture2D(uDayTexture, vUv).rgb;
    vec3 nightCol = texture2D(uNightTexture, vUv).rgb;

    // 日间真实漫反射太阳光照层次
    float sunDiffuse = 0.72 + 0.34 * clamp(sunDot, 0.0, 1.0);
    vec3 litDay = clamp(dayCol * sunDiffuse, 0.0, 1.0);

    // Increase the contrast of city lights in the night texture.
    vec3 litNight = clamp(nightCol * 1.12, 0.0, 1.0);

    // 柔和晨昏暖橙-天蓝曙暮散射光带
    float twilight = exp(-pow((sunDot + 0.01) * 9.5, 2.0));
    vec3 twilightTint = vec3(0.45, 0.56, 0.72);

    vec3 surface = mix(litNight, litDay, dayFactor);
    surface = mix(surface, twilightTint, twilight * 0.18);

    // 边缘天蓝色菲涅尔大气光泽（呼应 Linro #87CEEB）
    float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4);
    vec3 rimCol = mix(vec3(0.18, 0.45, 0.68), vec3(0.529, 0.808, 0.922), dayFactor);
    surface = mix(surface, rimCol, clamp(fresnel * 0.48, 0.0, 0.55));

    gl_FragColor = vec4(surface, 1.0);
  }
`;

/** 创建 globe.gl 自定义实时昼夜着色器材质（与 three-globe 世界坐标精准同步） */
export function createDayNightMaterial(
  dayTexture: Texture,
  nightTexture: Texture,
  initialSunDir: Vector3 = new Vector3(0, 0, 1),
): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uDayTexture: { value: dayTexture },
      uNightTexture: { value: nightTexture },
      uSunDir: { value: initialSunDir.clone().normalize() },
    },
    vertexShader: DAY_NIGHT_VS,
    fragmentShader: DAY_NIGHT_FS,
  });
}

/** 实时更新昼夜着色器中的太阳方向单位向量 */
export function updateDayNightSunDirection(
  material: ShaderMaterial,
  x: number,
  y: number,
  z: number,
): void {
  const uniform = material.uniforms.uSunDir;
  if (uniform && uniform.value instanceof Vector3) {
    uniform.value.set(x, y, z).normalize();
  }
}

/** 将异步加载完成的真实卫星昼夜纹理热替换到着色器材质 */
export function applyDayNightTextures(
  material: ShaderMaterial,
  dayTexture: Texture,
  nightTexture: Texture,
): void {
  if (material.uniforms.uDayTexture) material.uniforms.uDayTexture.value = dayTexture;
  if (material.uniforms.uNightTexture) material.uniforms.uNightTexture.value = nightTexture;
}
