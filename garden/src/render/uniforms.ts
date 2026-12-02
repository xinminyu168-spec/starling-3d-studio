import * as THREE from 'three';
import { COLORS } from '../core/config';

/** 所有着色器共享的全局 uniform（时间、风、昼夜、萤火虫暖光）。 */
export const U = {
  uTime: { value: 0 },
  /** 风向（单位向量） */
  uWindDir: { value: new THREE.Vector2(0.8, 0.6).normalize() },
  /** 风力 0..1 */
  uWindStrength: { value: 0.45 },
  /** 1 = 夜，0 = 昼 */
  uNight: { value: 1 },
  uGlowColor: { value: new THREE.Color(COLORS.glow) },
  uGlowStrength: { value: 1 },
  /** 镜头焦点（世界坐标），用于草的远处淡出 */
  uFocus: { value: new THREE.Vector3() },
  uGrassRadius: { value: 90 },
};

/** 给 InstancedMesh 用的标准材质注入风摆。swayScale 控制摆幅，heightRef 为模型高度。 */
export function addWindSway(mat: THREE.MeshStandardMaterial, swayScale: number, heightRef: number, key: string): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = U.uTime;
    shader.uniforms.uWindDir = U.uWindDir;
    shader.uniforms.uWindStrength = U.uWindStrength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime; uniform vec2 uWindDir; uniform float uWindStrength;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 iOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#else
  vec3 iOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#endif
  float hN = clamp(position.y / ${heightRef.toFixed(3)}, 0.0, 1.5);
  float ph = dot(iOrigin.xz, vec2(0.17, 0.23));
  float gust = 0.6 + 0.4 * sin(uTime * 0.7 + iOrigin.x * 0.05);
  float sway = (sin(uTime * 1.6 + ph) * 0.6 + sin(uTime * 2.7 + ph * 1.7) * 0.25 + 0.35) * gust;
  vec2 wd = uWindDir * sway * uWindStrength * ${swayScale.toFixed(3)} * hN * hN;
  // 风向从世界空间转到实例局部空间（实例只有绕 Y 旋转与均匀缩放）
#ifdef USE_INSTANCING
  vec3 ax = normalize(instanceMatrix[0].xyz);
  vec3 az = normalize(instanceMatrix[2].xyz);
  transformed.x += dot(vec3(wd.x, 0.0, wd.y), ax);
  transformed.z += dot(vec3(wd.x, 0.0, wd.y), az);
#else
  transformed.xz += wd;
#endif`);
  };
  // 双面叶片/花瓣：背面不翻转法线，否则从背后看会发黑
  if (mat.side === THREE.DoubleSide) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, r) => {
      prev.call(mat, shader, r);
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
  normal = normalize( vNormal );`);
    };
  }
  mat.customProgramCacheKey = () => 'sway-' + key + (mat.side === THREE.DoubleSide ? '-ds' : '');
}
