// P15 黑色磁流体 · P16 银色液体与连续高光 · 金属薄片。做法沿用工坊模块库：在 MeshStandardMaterial 里注入代码，保留真 PBR、阴影和环境反射。
import * as THREE from "three";
import { GLSL_NOISE } from "./noise.js";
import { GLSL_FIELD } from "./field.js";

export const shared = {
  uTime: { value: 0 }, uGray: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.4, 0.75, 0.5).normalize() }, uSunColor: { value: new THREE.Color(1, 1, 1) },
  uFogColor: { value: new THREE.Color(0.02, 0.03, 0.045) }, uFogSun: { value: new THREE.Color(0.05, 0.06, 0.08) }, uFogDensity: { value: 0.009 }, uFogHeight: { value: 0.04 },
  // 以下几项给复用的后期管线（体积光）用；本主题默认关闭体积光
  uShadowMap: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 }, uShadowTexel: { value: 1 / 2048 },
  uCanopyH: { value: 6 }, uCanopyCover: { value: 0.6 }, uGap: { value: new THREE.Vector4() }, uCanopyOn: { value: 0 },
};

// 复用自孢子之森（体积光、粒子明暗用）；林冠缝隙在本主题关闭
export const GLSL_SHADOW = /* glsl */`
uniform float uCanopyH, uCanopyCover, uCanopyOn; uniform vec4 uGap;
float canopyGap(vec3 p, vec3 L){ return 1.; }
uniform sampler2D uShadowMap; uniform mat4 uShadowMatrix; uniform float uShadowOn, uShadowTexel;
float sunShadow(vec3 wp){
  if(uShadowOn < .5) return 1.;
  vec4 sc = uShadowMatrix * vec4(wp, 1.); vec3 c = sc.xyz / sc.w;
  if(c.x < 0. || c.x > 1. || c.y < 0. || c.y > 1. || c.z > 1.) return 1.;
  float z = c.z - .0015, s = 0.;
  s += step(z, unpackRGBAToDepth(texture2D(uShadowMap, c.xy + vec2(-.5, -.5)*uShadowTexel)));
  s += step(z, unpackRGBAToDepth(texture2D(uShadowMap, c.xy + vec2( .5, -.5)*uShadowTexel)));
  s += step(z, unpackRGBAToDepth(texture2D(uShadowMap, c.xy + vec2(-.5,  .5)*uShadowTexel)));
  s += step(z, unpackRGBAToDepth(texture2D(uShadowMap, c.xy + vec2( .5,  .5)*uShadowTexel)));
  return s * .25;
}`;

const COMMON = /* glsl */`
uniform float uTime, uGray, uFogDensity, uFogHeight; uniform vec3 uSunDir, uSunColor, uFogColor, uFogSun;
varying vec3 vWPos; varying vec3 vWNorm;
${GLSL_NOISE}
vec3 srgb(vec3 c){ return pow(c, vec3(2.2)); }
vec3 aerial(vec3 col, vec3 wp){
  vec3 v = wp - cameraPosition; float d = length(v);
  float f = 1. - exp(-d * uFogDensity * exp(-max(wp.y, 0.) * uFogHeight));
  float s = pow(max(dot(v / max(d, 1e-4), uSunDir), 0.), 6.);
  return mix(col, mix(uFogColor, uFogSun, s * .6), f);
}`;

export function inject(mat, { vertexDecl = "", beginVertex = "", vertexMain = "", fragDecl = "", color = "", rough = "", normal = "", emissive = "", extraUniforms = {} }) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared, extraUniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uTime;\nvarying vec3 vWPos; varying vec3 vWNorm; ${vertexDecl}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${beginVertex}`)
      .replace("#include <worldpos_vertex>", `#include <worldpos_vertex>
        vec4 wpos4 = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          wpos4 = instanceMatrix * wpos4;
        #endif
        wpos4 = modelMatrix * wpos4; vWPos = wpos4.xyz;
        vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          mat3 imN = mat3(instanceMatrix);
          wn = imN * (wn / vec3(dot(imN[0], imN[0]), dot(imN[1], imN[1]), dot(imN[2], imN[2])));
        #endif
        vWNorm = normalize(mat3(modelMatrix) * wn);
        ${vertexMain}`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <packing>", `#include <packing>\n${COMMON}\n${fragDecl}`)
      .replace("#include <map_fragment>", `#include <map_fragment>\n${color}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${rough}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${normal}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${emissive}`)
      .replace("#include <opaque_fragment>", "outgoingLight = aerial(outgoingLight, vWPos);\n#include <opaque_fragment>")
      .replace("#include <fog_fragment>", "");
  };
  mat.customProgramCacheKey = () => mat.name;
  return mat;
}
const TO_VIEW = "normal = normalize((viewMatrix * vec4(nW, 0.)).xyz);";

// ---------------- 液面：顶点读高度图，法线逐像素从高度图求（P03/P11，A03 连续高光） ----------------
// 高度 = 隆起（解析）+ 缓波 + 尖峰（高度图，GPU 每帧画）。近处网格用细节图，靠近边界渐变到全局图，接缝两边取同一个值。
const SURF_DECL = /* glsl */`
uniform sampler2D tHG, tHD; uniform vec4 uHG, uHD; uniform float uNear, uDrop;
${GLSL_FIELD}
float waves(vec2 xz){ return .06 * sin(xz.x * .21 + uTime * .6) * sin(xz.y * .17 - uTime * .45) + .03 * sin(dot(xz, vec2(.31, -.27)) + uTime * .9); }
float spikeMap(vec2 xz){
  vec2 ug = (xz - uHG.xy) / uHG.zw; float g = (ug.x > 0. && ug.x < 1. && ug.y > 0. && ug.y < 1.) ? texture2D(tHG, ug).r : 0.;
  if (uNear < .5) return g;
  vec2 ud = (xz - uHD.xy) / uHD.zw;
  float edge = min(min(ud.x, 1. - ud.x), min(ud.y, 1. - ud.y));          // 0 在细节区边界
  float k = smoothstep(.0, .06, edge);                                   // 靠近边界渐变到全局图 → 近远两张网格在接缝处高度一致
  return mix(g, texture2D(tHD, clamp(ud, 0., 1.)).r, k);
}
float surfH(vec2 xz){ return moundHeight(xz) + waves(xz) + spikeMap(xz); }`;
const SURF_BEGIN = /* glsl */`
  vec4 wp0 = modelMatrix * vec4(position, 1.);
  transformed.y = surfH(wp0.xz) - uDrop;`;

export function liquidMaterial(fieldU, maps, near) {
  const m = new THREE.MeshStandardMaterial({ name: near ? "LiquidNear" : "LiquidFar", color: 0xffffff, roughness: 0.1, metalness: 0, envMapIntensity: 1.0 });
  const u = { ...fieldU, tHG: { value: maps.global.texture }, tHD: { value: maps.detail.texture }, uHG: { value: maps.boundsG }, uHD: { value: maps.boundsD }, uNear: { value: near ? 1 : 0 }, uDrop: { value: near ? 0 : 0.03 } };
  m.userData.uniforms = u;
  inject(m, {
    extraUniforms: u,
    vertexDecl: SURF_DECL, beginVertex: SURF_BEGIN,
    fragDecl: SURF_DECL + /* glsl */`
      float gRip;`,
    color: /* glsl */`
      ${near ? "" : "{ vec2 ud = (vWPos.xz - uHD.xy) / uHD.zw; if (min(min(ud.x, 1. - ud.x), min(ud.y, 1. - ud.y)) > .05) discard; }   // 远处网格让出细节区"}
      // 黑色磁流体：几乎全黑的介电体，形体完全靠反射读出来（P15）
      vec3 c = srgb(vec3(.012, .013, .016));
      diffuseColor.rgb = mix(c, vec3(.5), uGray);`,
    rough: /* glsl */`
      float dist = length(vWPos - cameraPosition);
      roughnessFactor = mix(.06, .14, vnoise2(vWPos.xz * .35)) + .05 * smoothstep(20., 90., dist);   // 粗糙度分区；远处略毛，避免高频闪烁
      roughnessFactor = mix(roughnessFactor, .6, uGray);`,
    normal: /* glsl */`
      // 逐像素法线：高度图中心差分 + 隆起的解析差分 + 近处微波纹（P15「微法线只在近景可见」）
      float e = mix(.04, .25, smoothstep(6., 60., length(vWPos - cameraPosition)));
      vec2 xz = vWPos.xz;
      float hx = surfH(xz + vec2(e, 0.)) - surfH(xz - vec2(e, 0.));
      float hz = surfH(xz + vec2(0., e)) - surfH(xz - vec2(0., e));
      vec3 nW = normalize(vec3(-hx, 2. * e, -hz));
      float near = 1. - smoothstep(4., 18., length(vWPos - cameraPosition));
      vec2 rp = xz * 9. + vec2(uTime * .35, -uTime * .28);
      nW = normalize(nW + vec3(vnoise2(rp) - .5, 0., vnoise2(rp + 17.) - .5) * .05 * near * (1. - uGray));
      ${TO_VIEW}`,
  });
  return m;
}

export function liquidDepthMaterial(fieldU, maps, near) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const u = { ...fieldU, uTime: shared.uTime, tHG: { value: maps.global.texture }, tHD: { value: maps.detail.texture }, uHG: { value: maps.boundsG }, uHD: { value: maps.boundsD }, uNear: { value: near ? 1 : 0 }, uDrop: { value: 0 } };
  m.onBeforeCompile = sh => { Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", `#include <common>\nuniform float uTime;\n${SURF_DECL}`).replace("#include <begin_vertex>", `#include <begin_vertex>\n${SURF_BEGIN}`); };
  m.customProgramCacheKey = () => near ? "LiqDepthN" : "LiqDepthF";
  return m;
}

// ---------------- 银色液体（液团、液滴、颗粒链）：导体，低粗糙度 ----------------
export function silverMaterial(name = "Silver", rough = 0.12) {
  const m = new THREE.MeshStandardMaterial({ name, color: 0xffffff, roughness: rough, metalness: 1, envMapIntensity: 1.0 });
  return inject(m, {
    color: "diffuseColor.rgb = mix(srgb(vec3(.86, .87, .9)), vec3(.5), uGray);",
    rough: `roughnessFactor = mix(${rough.toFixed(3)} + .05 * vnoise3(vWPos * 2.), .6, uGray);`,
  });
}
// 黑液滴（和液面同材质的独立液滴）
export function blackDropMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "BlackDrop", color: 0xffffff, roughness: 0.08, metalness: 0, envMapIntensity: 1.0 });
  return inject(m, { color: "diffuseColor.rgb = mix(srgb(vec3(.012, .013, .016)), vec3(.5), uGray);", rough: "roughnessFactor = mix(.08, .6, uGray);" });
}
// 固态金属薄片：钛灰，粗糙度 0.25–0.5，带细划痕，和液体一眼能分开
export function flakeMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Flake", color: 0xffffff, roughness: 0.35, metalness: 0.92, envMapIntensity: 1.0 });
  return inject(m, {
    color: "diffuseColor.rgb = mix(srgb(vec3(.3, .31, .33)) * (.85 + .3 * vnoise3(vWPos * 6.)), vec3(.5), uGray);",
    rough: "roughnessFactor = mix(.26 + .24 * vnoise3(vWPos * vec3(40., 3., 40.)), .6, uGray);",
  });
}
