// P10 潮线湿润 · P11 基础 PBR · P12 盐晶材质 · P13 表面尺度细节。
// 做法沿用工坊模块库：往 MeshStandardMaterial 注入代码，保留真 PBR、阴影和环境反射；雾在色调映射前混合。
// 地面、唇缘、晶柱、盐壳都读同一张高度贴图 tH（R 高度、G 积水面、B 池场 u、A 到步道中心线距离）和同一个潮位 uTide。
import * as THREE from "three";
import { GLSL_NOISE } from "./noise.js";

export const shared = {
  uTime: { value: 0 }, uGray: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color(1, 1, 1) },
  uFogColor: { value: new THREE.Color(0.6, 0.6, 0.6) }, uFogSun: { value: new THREE.Color(1, 0.8, 0.6) }, uFogDensity: { value: 0.0065 }, uFogHeight: { value: 0.05 }, uFogStart: { value: 35 },
  uTide: { value: 2 }, uWetLevel: { value: 2 }, uWetBand: { value: 0.25 }, uWetOn: { value: 1 },
  tH: { value: null }, uHB: { value: new THREE.Vector4() },            // (x0, y0, 宽, 高)：手册平面坐标
  uPathHalf: { value: 1.5 }, uDetail: { value: 1 },
  // 后期管线（复用孢子之森）会读这几项；本主题不开体积光
  uShadowMap: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 }, uShadowTexel: { value: 1 / 2048 },
  uCanopyH: { value: 6 }, uCanopyCover: { value: 0.6 }, uGap: { value: new THREE.Vector4() }, uCanopyOn: { value: 0 },
};
export const GLSL_SHADOW = /* glsl */`
uniform float uCanopyH, uCanopyCover, uCanopyOn; uniform vec4 uGap;
float canopyGap(vec3 p, vec3 L){ return 1.; }
uniform sampler2D uShadowMap; uniform mat4 uShadowMatrix; uniform float uShadowOn, uShadowTexel;
float sunShadow(vec3 wp){ return 1.; }`;

// 高度贴图采样（世界 xz → 手册 xy → 纹理坐标）；同一段代码给地面、唇缘、晶柱、水面
export const GLSL_HMAP = /* glsl */`
uniform sampler2D tH; uniform vec4 uHB;
vec2 hUV(vec2 wxz){ return (vec2(wxz.x, -wxz.y) - uHB.xy) / uHB.zw; }
bool inH(vec2 uv){ return uv.x > 0. && uv.y > 0. && uv.x < 1. && uv.y < 1.; }
vec4 hSample(vec2 wxz){ return texture2D(tH, hUV(wxz)); }`;

const COMMON = /* glsl */`
uniform float uTime, uGray, uFogDensity, uFogHeight, uFogStart; uniform vec3 uSunDir, uSunColor, uFogColor, uFogSun;
uniform float uTide, uWetLevel, uWetBand, uWetOn, uPathHalf, uDetail;
varying vec3 vWPos; varying vec3 vWNorm;
${GLSL_NOISE}
${GLSL_HMAP}
vec3 srgb(vec3 c){ return pow(c, vec3(2.2)); }
// P16：雾只负责空气透视，约 35 m 起
vec3 aerial(vec3 col, vec3 wp){
  vec3 v = wp - cameraPosition; float d = length(v);
  float f = 1. - exp(-max(d - uFogStart, 0.) * uFogDensity * exp(-max(wp.y - 4., 0.) * uFogHeight));
  float s = pow(max(dot(v / max(d, 1e-4), uSunDir), 0.), 8.);
  return mix(col, mix(uFogColor, uFogSun, s * .55), f);
}
// Voronoi：返回 (到最近边界的距离, 单元随机值, 最近边界法向)
vec4 voro(vec2 p){
  vec2 n = floor(p), f = fract(p); vec2 mg, mr; float md = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)); vec2 o = vec2(hash12(n + g), hash12(n + g + 19.7)) * .85 + .075; vec2 r = g + o - f; float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  }
  float id = hash12(n + mg + 3.3); md = 8.; vec2 en = vec2(0.);
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 g = mg + vec2(float(i), float(j)); vec2 o = vec2(hash12(n + g), hash12(n + g + 19.7)) * .85 + .075; vec2 r = g + o - f;
    if (dot(mr - r, mr - r) > 1e-5) { vec2 nn = normalize(r - mr); float d = dot(.5 * (mr + r), nn); if (d < md) { md = d; en = nn; } }
  }
  return vec4(md, id, en);   // en：最近边界的法向；∂md/∂p = -en
}
// 潮线湿润（P10）：s = H − h(t)。水下 → 湿；水线上 0.25 m 带 → 湿到干渐变；退潮留下的区域（h…uWetLevel）→ 正在变干
float wetness(float H){
  if (uWetOn < .5) return 0.;
  float band = 1. - smoothstep(uTide, uTide + uWetBand, H);
  float drying = (1. - smoothstep(uTide, uWetLevel + uWetBand * .6, H)) * .6;
  return max(band, drying);
}
const vec3 SALT = vec3(.815, .76, .58);        // #E9E2C9 的线性值
const vec3 WETMIN = vec3(.178, .30, .262);     // #78958C
`;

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

// ---------------- 地面：盐壳多边形 + 裂纹、阶地层理、步道、积水、潮线湿润 ----------------
export function terrainMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Terrain", color: 0xffffff, roughness: 0.78, metalness: 0, envMapIntensity: 0.45 });
  m.userData.decl = /* glsl */`
    float gWet, gPud, gPath, gRidge, gCrack, gShelf, gH;
    vec3 gN; vec2 gRidgeGrad;
    void terrainSurface(){
      vec2 xz = vWPos.xz, uv = hUV(xz);
      float dist = length(vWPos - cameraPosition);
      if (!inH(uv)) { gH = vWPos.y; gPud = -99.; gPath = 9.; gShelf = -1.; gN = normalize(vWNorm); }
      else {
        vec4 t = texture2D(tH, uv); gH = t.r; gPud = t.g; gShelf = t.b; gPath = t.a;
        float e = .25;                                                     // 逐像素法线：高度贴图中心差分（比 0.5 m 网格细一倍）
        float hx = hSample(xz + vec2(e, 0.)).r - hSample(xz - vec2(e, 0.)).r;
        float hz = hSample(xz + vec2(0., e)).r - hSample(xz - vec2(0., e)).r;
        gN = normalize(vec3(-hx, 2. * e, -hz));
        gN = normalize(mix(gN, normalize(vWNorm), smoothstep(.15, .35, abs(hx) + abs(hz))));   // 立面陡处用几何法线
      }
      gWet = wetness(vWPos.y);
      // 盐壳多边形（2–5 m 一格）：边缘隆起成脊；细裂纹 0.01–0.04 m；远处淡出防摩尔纹（P13）
      float fade = (1. - smoothstep(18., 45., dist)) * uDetail;
      vec4 v1 = voro(xz / 2.6);
      float rw = .12, rmask = (1. - smoothstep(-.25, -.08, gShelf)) * fade;
      gRidge = (1. - smoothstep(.0, rw, v1.x)) * rmask;
      // 盐脊高约 6 cm：h = 0.06·(1 − smoothstep(0, w, d))，∂h/∂p = 0.06·s'(d)·en / 2.6
      float sd = clamp(v1.x / rw, 0., 1.), ds = 6. * sd * (1. - sd) / rw;
      gRidgeGrad = .06 * ds * v1.zw / 2.6 * rmask;
      vec4 v2 = voro(xz / .42 + 7.);
      float cw = mix(.012, .04, hash12(vec2(v2.y, 1.))) / .42;
      gCrack = (1. - smoothstep(cw * .4, cw, v2.x)) * (1. - smoothstep(6., 16., dist)) * uDetail;
      gPath = 1. - smoothstep(uPathHalf - .15, uPathHalf + .35, gPath);
      gRidge *= 1. - gPath;
    }`;
  inject(m, {
    fragDecl: m.userData.decl,
    color: /* glsl */`
      terrainSurface();
      vec3 c = SALT * (.92 + .1 * fbm2(vWPos.xz * .35));
      // 低处（阶地内）偏奶油色的钙华，台阶底部和水边有湿矿物的青灰
      float inPool = smoothstep(-.05, .12, gShelf);
      c = mix(c, vec3(.78, .70, .52), inPool * .5);
      float riser = 1. - smoothstep(.55, .8, gN.y);                      // 立面：露出层理
      float strata = .5 + .5 * sin(vWPos.y * 26. + vnoise2(vWPos.xz * .8) * 4.);
      c = mix(c, mix(vec3(.55, .52, .42), vec3(.36, .42, .38), strata), riser * .75);
      c *= 1. - .1 * gCrack * (1. - gRidge) * smoothstep(.35, .65, vnoise2(vWPos.xz * .4));
      c = mix(c, c * 1.1 + .04, gRidge);
      // 步道：压实的盐，偏暖灰、几乎没有裂纹，中间两道浅浅的踩痕
      c = mix(c, vec3(.6, .55, .45) * (.93 + .1 * vnoise2(vWPos.xz * 3.)), gPath * .9);
      float rim = inH(hUV(vWPos.xz)) ? 1. - smoothstep(.0, .18, abs(texture2D(tH, hUV(vWPos.xz)).a - uPathHalf - .05)) : 0.;
      c = mix(c, SALT * 1.08, rim * .6);                                  // 步道边缘一圈被踩碎、翻起的白盐
      // 潮线湿润：变暗并偏向湿矿物色（干湿对比是本题材的核心）
      // 水下：白色钙华透过浅水仍然很亮，只按水深吸收（青色），不按「湿」压暗
      float sub = smoothstep(uTide + .01, uTide - .03, vWPos.y);
      float wd = max(uTide - vWPos.y, 0.);
      c = mix(c, mix(c * .6, WETMIN, .3), gWet * (1. - sub));
      c = mix(c, c * .9 * exp(-wd * vec3(1.1, .32, .38)), sub);
      // 积水：退潮后台阶上留下的几厘米清水 —— 透出白色钙华底（略偏青），表面是光滑的镜面高光
      float pud = (gPud > -50. && vWPos.y < gPud) ? smoothstep(0., .015, gPud - vWPos.y) : 0.;
      pud *= step(uTide + .01, gPud);
      c = mix(c, c * vec3(.72, .9, .88), pud);
      diffuseColor.rgb = mix(c, vec3(.5), uGray);
      gPud = pud;`,
    rough: /* glsl */`
      roughnessFactor = mix(.66, .86, vnoise2(vWPos.xz * .9)) - .1 * gRidge;
      roughnessFactor = mix(roughnessFactor, .55, gPath);
      roughnessFactor = mix(roughnessFactor, mix(.22, .42, vnoise2(vWPos.xz * 2.1)), gWet);
      roughnessFactor = mix(roughnessFactor, .04, gPud);
      roughnessFactor = mix(roughnessFactor, .8, uGray);`,
    normal: /* glsl */`
      vec3 nW = gN; float dist = length(vWPos - cameraPosition);
      // 盐脊和裂纹的微法线（法线细纹强度 0.2–0.4，P12）
      float rs = .3 * (1. - gPud) * (1. - uGray);
      nW = normalize(nW - vec3(gRidgeGrad.x, 0., gRidgeGrad.y) * (1. - gPath) * .55 * (1. - smoothstep(6., 22., dist)) * (1. - gPud) * (1. - uGray));
      nW = normalize(nW + vec3(vnoise2(vWPos.xz * 6.) - .5, 0., vnoise2(vWPos.xz * 6. + 9.) - .5) * .12 * rs * (1. - gWet * .6));
      // 积水：几乎平的水面，带极细的风纹
      vec2 rp = vWPos.xz * 3. + vec2(uTime * .25, -uTime * .18);
      nW = normalize(mix(nW, normalize(vec3((vnoise2(rp) - .5) * .03, 1., (vnoise2(rp + 5.) - .5) * .03)), gPud));
      ${TO_VIEW}`,
  });
  const ob = m.onBeforeCompile;
  m.onBeforeCompile = sh => { ob(sh); sh.fragmentShader = sh.fragmentShader.replace("#include <lights_fragment_maps>", "#include <lights_fragment_maps>\n radiance *= 1. + gPud * 1.2;   // 积水是镜面：环境反射用满强度（材质整体 envMapIntensity 0.6 是给干盐的）"); };
  return m;
}

// ---------------- 唇缘（钙华边）：奶白、顶部更亮，立面有竖向滴流纹 ----------------
export function lipMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Lip", color: 0xffffff, roughness: 0.6, metalness: 0, envMapIntensity: 0.55 });
  return inject(m, {
    color: /* glsl */`
      float wet = wetness(vWPos.y);
      float drip = vnoise2(vec2(atan(vWNorm.z, vWNorm.x) * 3. + vWPos.x * 1.7 + vWPos.z * 1.3, vWPos.y * .7));
      vec3 c = mix(vec3(.86, .80, .64), vec3(.93, .89, .76), smoothstep(.6, .95, vWNorm.y));
      c *= .9 + .14 * drip;
      c = mix(c, vec3(.62, .58, .45), (1. - smoothstep(.2, .5, vWNorm.y)) * .25 * (1. - drip));
      c = mix(c, mix(c * .45, WETMIN * .9, .4), wet);
      diffuseColor.rgb = mix(c, vec3(.5), uGray);`,
    rough: "roughnessFactor = mix(mix(.5, .72, vnoise3(vWPos * 3.)), .25, wetness(vWPos.y)); roughnessFactor = mix(roughnessFactor, .8, uGray);",
  });
}

// ---------------- 盐晶柱（A03）：矿物而非玻璃 —— 不透明近似，F0≈0.04，生长纹 + 薄边透光 ----------------
export function crystalMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Crystal", color: 0xffffff, roughness: 0.3, metalness: 0, envMapIntensity: 0.75 });
  return inject(m, {
    vertexDecl: "varying float vLY; varying float vSeed;",
    vertexMain: "vLY = position.y; vSeed = 0.;\n#ifdef USE_INSTANCING\n vSeed = fract(instanceMatrix[3].x * 1.37 + instanceMatrix[3].z * 2.11);\n#endif",
    fragDecl: "varying float vLY; varying float vSeed;",
    color: /* glsl */`
      float wet = wetness(vWPos.y);
      float bands = .5 + .5 * sin(vLY * 38. + vSeed * 20.);                // 生长纹（沿柱轴）
      vec3 c = mix(vec3(.9, .86, .74), vec3(.84, .86, .8), vSeed);        // 乳白到微青
      c *= .9 + .1 * bands;
      c = mix(c * .8, c, smoothstep(0., .25, vLY));                         // 根部略暗（积尘）
      c = mix(c, mix(c * .5, WETMIN, .35), wet);
      diffuseColor.rgb = mix(c, vec3(.5), uGray);`,
    rough: "roughnessFactor = mix(mix(.18, .36, vnoise3(vWPos * 9.)), .12, wetness(vWPos.y)); roughnessFactor = mix(roughnessFactor, .8, uGray);",
    emissive: /* glsl */`
      // 薄边透光：逆光时晶柱边缘透出一点暖色（不做真半透明，P12 首期用不透明近似）
      vec3 V = normalize(cameraPosition - vWPos), N = normalize(vWNorm);
      float back = pow(max(dot(-V, uSunDir), 0.), 4.) * pow(1. - abs(dot(N, V)), 2.);
      totalEmissiveRadiance += uSunColor * vec3(1., .86, .66) * back * .35 * (1. - uGray);`,
  });
}

// ---------------- 盐壳碎块（A04）----------------
export function crustMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Crust", color: 0xffffff, roughness: 0.75, metalness: 0, envMapIntensity: 0.5 });
  return inject(m, {
    color: /* glsl */`
      float wet = wetness(vWPos.y);
      vec3 c = vec3(.86, .81, .66) * (.88 + .16 * vnoise3(vWPos * 7.));
      c = mix(c, c * 1.08, smoothstep(.7, .95, vWNorm.y));
      c = mix(c, mix(c * .45, WETMIN * .9, .4), wet);
      diffuseColor.rgb = mix(c, vec3(.5), uGray);`,
    rough: "roughnessFactor = mix(mix(.62, .85, vnoise3(vWPos * 5.)), .3, wetness(vWPos.y)); roughnessFactor = mix(roughnessFactor, .8, uGray);",
  });
}

// ---------------- 廊桥：风化的银灰木板 ----------------
export function timberMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Timber", color: 0xffffff, roughness: 0.8, metalness: 0, envMapIntensity: 0.7 });
  return inject(m, {
    color: /* glsl */`
      vec3 ax = abs(vWNorm);
      vec2 g = ax.y > .5 ? vWPos.xz : (ax.x > ax.z ? vWPos.zy : vWPos.xy);
      float grain = vnoise2(vec2(g.x * 1.2, g.y * 22.)) * .6 + vnoise2(g * vec2(4., 60.)) * .4;
      vec3 c = mix(vec3(.38, .36, .32), vec3(.55, .52, .46), grain);
      diffuseColor.rgb = mix(c, vec3(.5), uGray);`,
    rough: "roughnessFactor = mix(.72, .9, vnoise3(vWPos * 4.)); roughnessFactor = mix(roughnessFactor, .8, uGray);",
  });
}

// ---------------- 远脊（A07）----------------
export function ridgeMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Ridge", color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0.8 });
  return inject(m, {
    color: /* glsl */`
      vec3 c = mix(vec3(.22, .27, .26), vec3(.36, .40, .38), smoothstep(0., 30., vWPos.y)) * (.85 + .25 * fbm2(vWPos.xz * .05));
      c = mix(c, SALT * .8, smoothstep(.85, .97, vWNorm.y) * .5);          // 顶部平缓处积盐
      diffuseColor.rgb = mix(c, vec3(.5), uGray);`,
  });
}
