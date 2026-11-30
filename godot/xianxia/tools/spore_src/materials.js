// P11 OrganicPBR · P12 OrganicSSS · 苔藓/湿石/湿土/落叶/草叶/菌丝材质
// 做法沿用风蚀之境：在 MeshStandardMaterial（真 PBR，接收阴影和环境反射）里注入自己的着色代码。
import * as THREE from "three";
import { GLSL_NOISE } from "./noise.js";
import { SPECIES, SPECIES_KEYS } from "./fungi.js";

// 所有材质共享的全局 uniform
export const shared = {
  uTime: { value: 0 }, uGrowT: { value: 1e4 }, uMycGrow: { value: 1 }, uWind: { value: new THREE.Vector3(0.07, 0, -0.035) },
  uSunDir: { value: new THREE.Vector3(0.5, 0.5, -0.6).normalize() }, uSunColor: { value: new THREE.Color(1, 0.8, 0.6) },
  uFogColor: { value: new THREE.Color(0.3, 0.3, 0.25) }, uFogSun: { value: new THREE.Color(1, 0.8, 0.55) },
  uFogDensity: { value: 0.04 }, uFogHeight: { value: 1.2 },
  uNight: { value: 0 }, uGray: { value: 0 }, uTransK: { value: 1 },
  uDetail: { value: null }, uDetailN: { value: null }, uContact: { value: null }, uContactBounds: { value: new THREE.Vector4(-8, -14, 16, 22) },
  uShadowMap: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 }, uShadowTexel: { value: 1 / 2048 },
  // 看不见的林冠：阳光只从缝隙漏下来（uGap = 林冠平面上主光斑的中心 xz、半径、强度）
  uCanopyH: { value: 6 }, uCanopyCover: { value: 0.62 }, uGap: { value: new THREE.Vector4(0, 0, 1, 1) }, uCanopyOn: { value: 1 },
};

// ---------------- 程序化细节贴图（开场在 GPU 上烘一次） ----------------
// R=细高度 G=颜色起伏 B=粗糙度起伏 A=斑点。再由高度算一张法线贴图。全部可平铺，三平面投影使用。
export function bakeDetailTextures(renderer, size = 1024) {
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  const scene = new THREE.Scene(); scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mk = () => new THREE.WebGLRenderTarget(size, size, { type: THREE.UnsignedByteType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false });
  const detail = mk(), normal = mk();
  const TILE = /* glsl */`
    float th(vec2 p, float P){ p = mod(p, P); vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float tn(vec2 x, float P){ vec2 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
      return mix(mix(th(i,P), th(i+vec2(1,0),P), f.x), mix(th(i+vec2(0,1),P), th(i+vec2(1,1),P), f.x), f.y); }
    float tf(vec2 p, float P){ float s = 0., a = .5; for(int i=0;i<6;i++){ s += a*tn(p,P); p *= 2.; P *= 2.; a *= .5; } return s; }
    float cellular(vec2 p, float P){ vec2 i = floor(p), f = fract(p); float d = 8.;
      for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g = vec2(x,y); vec2 o = vec2(th(i+g,P), th(i+g+19.7,P)); d = min(d, length(g+o-f)); } return d; }`;
  quad.material = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false,
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: /* glsl */`varying vec2 vUv; ${TILE}
      void main(){
        vec2 p = vUv * 8.;
        vec2 w = vec2(tf(p + 3.1, 8.), tf(p + 7.7, 8.));
        float h = tf(p + w*1.4, 8.);
        float grain = tn(vUv*192., 192.);
        float spots = 1. - smoothstep(.0, .18, cellular(vUv*20., 20.));
        gl_FragColor = vec4(h*.7 + grain*.3, tf(p*.5 + 11., 4.)*.75 + grain*.25, .5 + .5*tn(vUv*32., 32.), spots);
      }` });
  renderer.setRenderTarget(detail); renderer.render(scene, cam);
  quad.material = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { tH: { value: detail.texture }, uTexel: { value: 1 / size } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: /* glsl */`varying vec2 vUv; uniform sampler2D tH; uniform float uTexel;
      void main(){ float l = texture2D(tH, vUv - vec2(uTexel,0)).r, r = texture2D(tH, vUv + vec2(uTexel,0)).r;
        float d = texture2D(tH, vUv - vec2(0,uTexel)).r, u = texture2D(tH, vUv + vec2(0,uTexel)).r;
        gl_FragColor = vec4(normalize(vec3((l - r)*14., (d - u)*14., 1.))*.5+.5, 1.); }` });
  renderer.setRenderTarget(normal); renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  shared.uDetail.value = detail.texture; shared.uDetailN.value = normal.texture;
  return { detail, normal };
}

// ---------------- 共享 GLSL ----------------
export const GLSL_SHADOW = /* glsl */`
uniform float uCanopyH, uCanopyCover, uCanopyOn; uniform vec4 uGap;
float cHash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float cNoise(vec2 x){ vec2 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(cHash(i), cHash(i+vec2(1,0)), f.x), mix(cHash(i+vec2(0,1)), cHash(i+vec2(1,1)), f.x), f.y); }
// 林冠缝隙：把点沿太阳方向投到高处的林冠平面上，看那里是叶子还是缝隙 → 地面上的斑驳光斑、空气里的光柱
float canopyGap(vec3 p, vec3 L){
  if (uCanopyOn < .5) return 1.;
  vec2 q = p.xz + L.xz / max(L.y, .12) * (uCanopyH - p.y);
  float n = cNoise(q * .55) * .6 + cNoise(q * 1.6 + 7.) * .28 + cNoise(q * 4.3 + 3.) * .12;
  float open = smoothstep(uCanopyCover, uCanopyCover + .07, n);
  float hero = (1. - smoothstep(uGap.z * .55, uGap.z, length(q - uGap.xy))) * uGap.w;   // 主菌群正上方留一个大缝
  return max(open, hero) * .94 + .06;
}
uniform sampler2D uShadowMap; uniform mat4 uShadowMatrix; uniform float uShadowOn, uShadowTexel;
// 直接读太阳的阴影贴图：透光、体积光、孢子都用它判断「这里有没有被太阳照到」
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
uniform float uTime, uGrowT, uMycGrow, uFogDensity, uFogHeight, uNight, uGray, uTransK;
uniform vec3 uWind, uSunDir, uSunColor, uFogColor, uFogSun;
uniform sampler2D uDetail, uDetailN, uContact; uniform vec4 uContactBounds;
varying vec3 vWPos; varying vec3 vWNorm;
${GLSL_NOISE}
${GLSL_SHADOW}
vec3 srgb(vec3 c){ return pow(c, vec3(2.2)); }
vec4 triplanar(sampler2D t, vec3 p, vec3 n, float scale){
  vec3 w = pow(abs(n), vec3(4.)); w /= (w.x + w.y + w.z);
  return texture2D(t, p.zy*scale)*w.x + texture2D(t, p.xz*scale)*w.y + texture2D(t, p.xy*scale)*w.z;
}
vec3 triplanarNormal(vec3 p, vec3 n, float scale, float strength){
  vec3 w = pow(abs(n), vec3(4.)); w /= (w.x + w.y + w.z);
  vec3 tx = texture2D(uDetailN, p.zy*scale).xyz*2.-1., ty = texture2D(uDetailN, p.xz*scale).xyz*2.-1., tz = texture2D(uDetailN, p.xy*scale).xyz*2.-1.;
  vec3 nx = vec3(0., tx.yx*strength) * sign(n.x), ny = vec3(ty.x*strength, 0., ty.y*strength) * sign(n.y), nz = vec3(tz.xy*strength, 0.) * sign(n.z);
  return normalize(n + nx*w.x + ny*w.y + nz*w.z);
}
// P16 空间雾：按距离和高度衰减；看向太阳时雾带暖色
vec3 aerial(vec3 col, vec3 wp){
  vec3 v = wp - cameraPosition; float d = length(v);
  float f = 1. - exp(-d * uFogDensity * exp(-max(wp.y, 0.) * uFogHeight));
  float s = pow(max(dot(v / max(d, 1e-4), uSunDir), 0.), 6.);
  return mix(col, mix(uFogColor, uFogSun, s * .75), f);
}
// P12 OrganicSSS 的移动端近似：背光项 × 薄度遮罩。只增加「有方向的透亮」，不让物体自发光。
// 阴影从「表面往太阳方向挪一点」的位置查：光能穿过自己这层薄菌肉，但会被别的菌盖挡住。
vec3 translucency(vec3 N, vec3 wp, float thin, float reach){
  vec3 V = normalize(cameraPosition - wp), L = uSunDir;
  float vis = sunShadow(wp + L * reach) * canopyGap(wp, L);
  float back = pow(clamp(dot(V, -normalize(L + N * .3)), 0., 1.), 3.);
  float wrap = clamp(dot(-N, L) * .6 + .4, 0., 1.);
  return uSunColor * vis * (back * 1.7 + .18) * wrap * thin * uTransK * (1. - uGray);
}
float contactAO(vec3 wp){ return texture2D(uContact, (wp.xz - uContactBounds.xy) / uContactBounds.zw).r; }`;

// 注入工具：顶点里拿到世界坐标/世界法线；片元里替换颜色、粗糙度、法线、自发光、遮蔽，雾放在色调映射之前
function inject(mat, { vertexDecl = "", beginVertex = "", vertexMain = "", fragDecl = "", color = "", rough = "", normal = "", emissive = "", ao = "" }) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared, mat.userData.uniforms || {});
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uTime, uGrowT, uMycGrow; uniform vec3 uWind;\nvarying vec3 vWPos; varying vec3 vWNorm; ${vertexDecl}`)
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
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>\n{ float cg = canopyGap(vWPos, uSunDir); reflectedLight.directDiffuse *= cg; reflectedLight.directSpecular *= cg; }\n${ao}`)
      .replace("#include <opaque_fragment>", "outgoingLight = aerial(outgoingLight, vWPos);\n#include <opaque_fragment>")
      .replace("#include <fog_fragment>", "");
  };
  mat.customProgramCacheKey = () => mat.name;
  return mat;
}
const TO_VIEW = "normal = normalize((viewMatrix * vec4(nW, 0.)).xyz);";

// ---------------- P09 GrowthSystem：生长 + 轻摆，主材质和阴影材质共用同一段顶点代码 ----------------
const GROWTH_DECL = /* glsl */`
attribute float aPart; attribute vec3 aCapRel; attribute vec2 aCap; attribute float aThick; attribute vec3 aTip;
attribute vec4 aInst;    // 出生时间, 持续时间, 种子, 最大张开度
attribute vec4 aInst2;   // 明暗, 轮廓起伏, 摆动系数, 冷暖
varying float vPart; varying vec2 vCap; varying float vThick; varying float vG; varying vec4 vI; varying vec3 vLocal;`;
const GROWTH_BEGIN = /* glsl */`
  float gRaw = clamp((uGrowT - aInst.x) / aInst.y, 0., 1.);
  float gg = gRaw * gRaw * (3. - 2. * gRaw);
  float stemG = smoothstep(0., .62, gg);                  // 菌柄：进度前半段伸长
  float openK = smoothstep(.35, .95, gg) * aInst.w;       // 菌盖：0.35–0.95 区间展开（P09 建议参数）
  float capS = mix(.22, 1., smoothstep(0., .75, gg));
  float girth = mix(.45, 1., smoothstep(0., .85, gg));
  float sy = mix(.05, 1., stemG);
  vec3 tipG = aTip * vec3(girth, sy, girth);
  if (aPart < .5) {
    transformed = position * vec3(girth, sy, girth);
  } else {
    vec3 rel = mix(aCapRel, position - aTip, openK);
    float th = aCap.x * 6.2832;
    // 每株一个独特的菌盖轮廓：共享网格，在着色器里按种子加角向起伏
    rel.xz *= 1. + (.07 * sin(3. * th + aInst.z * 6.2832) + .035 * sin(5. * th + aInst.z * 17.)) * aInst2.y * aCap.y;
    transformed = tipG + rel * capS;
  }
  transformed *= smoothstep(0., .04, gRaw);               // 出生前完全不可见
  // 轻摆：沿高度平方加权，根部固定（P17，1–4°）
  vec3 iPos = vec3(0.);
  #ifdef USE_INSTANCING
    iPos = instanceMatrix[3].xyz;
  #endif
  float swH = max(aTip.y, .05);
  float sw = .8 + .6 * sin(uTime * 1.3 + aInst.z * 40. + dot(iPos.xz, vec2(1.7, 2.3))) + .25 * sin(uTime * 2.9 + aInst.z * 13.);
  transformed.xz += uWind.xz * sw * aInst2.z * max(transformed.y, 0.) * max(transformed.y, 0.) / swH;
  vPart = aPart; vCap = aCap; vThick = aThick; vG = gg; vI = vec4(aInst.zw, aInst2.xw); vLocal = position - aTip * step(.5, aPart);`;

// 物种外观（sRGB 色值，着色器里转线性）
export const LOOK = {
  amber:      { capA: [0.3, 0.16, 0.07], capB: [0.8, 0.56, 0.3], under: [0.88, 0.78, 0.62], stemA: [0.45, 0.3, 0.18], stemB: [0.86, 0.74, 0.56], rough: [0.34, 0.42, 0.5], trans: [1.0, 0.66, 0.3], tk: 1.0 },
  glow:       { capA: [0.6, 0.6, 0.48], capB: [0.86, 0.86, 0.74], under: [0.88, 0.9, 0.8], stemA: [0.6, 0.6, 0.5], stemB: [0.86, 0.86, 0.76], rough: [0.36, 0.42, 0.5], trans: [0.85, 0.95, 0.7], tk: 1.0 },
  parasol:    { capA: [0.42, 0.29, 0.19], capB: [0.9, 0.85, 0.74], under: [0.95, 0.93, 0.87], stemA: [0.5, 0.38, 0.27], stemB: [0.88, 0.82, 0.72], rough: [0.46, 0.5, 0.56], trans: [1.0, 0.85, 0.6], tk: 0.55 },
  bolete:     { capA: [0.32, 0.17, 0.08], capB: [0.55, 0.33, 0.16], under: [0.78, 0.7, 0.32], stemA: [0.7, 0.6, 0.45], stemB: [0.86, 0.78, 0.6], rough: [0.55, 0.62, 0.6], trans: [0.9, 0.5, 0.25], tk: 0.25 },
  chanterelle:{ capA: [0.86, 0.5, 0.12], capB: [0.97, 0.68, 0.24], under: [0.95, 0.64, 0.22], stemA: [0.85, 0.55, 0.2], stemB: [0.95, 0.66, 0.26], rough: [0.42, 0.46, 0.52], trans: [1.0, 0.6, 0.15], tk: 0.55 },
  inkcap:     { capA: [0.62, 0.48, 0.34], capB: [0.94, 0.92, 0.88], under: [0.2, 0.18, 0.18], stemA: [0.82, 0.8, 0.76], stemB: [0.94, 0.93, 0.9], rough: [0.5, 0.4, 0.55], trans: [1.0, 0.92, 0.82], tk: 0.6 },
  puffball:   { capA: [0.78, 0.72, 0.6], capB: [0.9, 0.86, 0.76], under: [0.7, 0.62, 0.48], stemA: [0.7, 0.62, 0.48], stemB: [0.7, 0.62, 0.48], rough: [0.72, 0.72, 0.72], trans: [1.0, 0.9, 0.7], tk: 0.3 },
  bracket:    { capA: [0.32, 0.2, 0.11], capB: [0.9, 0.86, 0.76], under: [0.88, 0.84, 0.72], stemA: [0.5, 0.4, 0.3], stemB: [0.5, 0.4, 0.3], rough: [0.6, 0.62, 0.6], trans: [1.0, 0.75, 0.45], tk: 0.3 },
};

// 每个物种的花纹（只在对应物种的程序里编译）
const PATTERN = {
  amber: /* glsl */`
    // 菌盖：中心深、边缘浅琥珀；放射条纹（透出下面的菌褶）
    float stripe = .5 + .5 * cos(vCap.x * 6.2832 * 34.);
    cap = mix(cA, cB, smoothstep(.0, .85, u)) * (1. - .22 * stripe * smoothstep(.35, .95, u));
    thinMul = 1. + .6 * stripe * smoothstep(.4, 1., u);`,
  glow: /* glsl */`
    float stripe = .5 + .5 * cos(vCap.x * 6.2832 * 26.);
    cap = mix(cA, cB, smoothstep(.0, .8, u)) * (1. - .15 * stripe * smoothstep(.35, .95, u));`,
  parasol: /* glsl */`
    // 鳞片：沿同心圆排列的褐色鳞，越往中心越密，中心凸起是整块深褐
    float ring = u * 16.;
    float cell = vnoise2(vec2(vCap.x * 6.2832 * (5. + 30. * u), ring * 1.6));
    float scale = smoothstep(.55, .72, cell) * (1. - smoothstep(.85, 1., u)) * (.35 + .65 * (1. - smoothstep(.15, 1., u)));
    cap = mix(cB, cA, max(scale, 1. - smoothstep(.06, .16, u)));
    bump = scale;
    if (vPart < .5) { float snake = smoothstep(.45, .65, vnoise2(vec2(vCap.x * 14., vCap.y * 46.))) * (1. - smoothstep(.72, .8, vCap.y)) * smoothstep(.05, .2, vCap.y);
      stem = mix(stem, cA * 1.1, snake * .8); }`,
  bolete: /* glsl */`
    // 菌盖绒面；下表面是菌孔；菌柄上部有网纹
    cap = mix(cA, cB, smoothstep(.55, 1., u) * .7) * (.92 + .16 * det.g);
    if (vPart > 1.5) { float pore = vnoise2(vLocal.xz * 260.); under *= .78 + .3 * smoothstep(.35, .7, pore); bump = pore; }
    if (vPart < .5) { float net = vnoise2(vec2(vCap.x * 30., vCap.y * 22.)); stem *= 1. - .2 * smoothstep(.45, .5, net) * (1. - smoothstep(.5, .55, net)) * smoothstep(.45, .85, vCap.y); }`,
  chanterelle: /* glsl */`
    // 假褶：分叉的棱，顺着菌柄往下延伸
    float rid = abs(sin(vCap.x * 6.2832 * 11. + 1.8 * vnoise2(vec2(vCap.x * 30., u * 4.)) + u * 2.));
    if (vPart > 1.5) { under *= .82 + .25 * smoothstep(.2, .9, rid); bump = rid; }
    cap *= .94 + .1 * det.g;`,
  inkcap: /* glsl */`
    // 白色菌盖上翻卷的鳞片，顶端褐色；下缘自溶成墨黑（这种菌的特征）
    float sc = vnoise2(vec2(vCap.x * 6.2832 * 7., vLocal.y * 60.));
    float scale = smoothstep(.55, .75, sc);
    float topBrown = smoothstep(.0, .025, vLocal.y);
    cap = mix(cB, cA, max(scale * .55, topBrown));
    float ink = 1. - smoothstep(-.115, -.07, vLocal.y + .012 * sin(vCap.x * 6.2832 * 9.));
    cap = mix(cap, srgb(vec3(.08, .08, .09)), ink * .9);
    bump = scale; inkK = ink;`,
  puffball: /* glsl */`
    // 小金字塔状的疣，底部偏褐
    float wart = 1. - smoothstep(.0, .25, length(fract(vLocal.xz * 90. + vLocal.y * 40.) - .5));
    cap = mix(cB, cA, 1. - smoothstep(-.05, .0, vLocal.y)) * (1. - .12 * wart);
    bump = wart;`,
  bracket: /* glsl */`
    // 同心环纹：褐、赭、锈色交替，边缘一圈白
    float zone = sin(u * 46. + 2.5 * vnoise2(vec2(vCap.x * 8., u * 5.)));
    vec3 z1 = srgb(vec3(.32,.2,.11)), z2 = srgb(vec3(.62,.42,.2)), z3 = srgb(vec3(.48,.3,.16));
    cap = mix(mix(z1, z2, smoothstep(-.3, .3, zone)), z3, smoothstep(.6, .95, zone) * .6);
    cap = mix(cap, cB, smoothstep(.9, .97, u));
    bump = smoothstep(.7, 1., abs(zone));`,
};

export function mushroomMaterial(key) {
  const L = LOOK[key], col = c => new THREE.Color().setRGB(...c);   // 留在 sRGB，着色器里 srgb() 转线性
  const m = new THREE.MeshStandardMaterial({ name: `Fungus_${key}`, color: 0xffffff, roughness: 0.45, metalness: 0, envMapIntensity: 0.7, side: THREE.FrontSide });
  m.userData.uniforms = {
    uCapA: { value: col(L.capA) }, uCapB: { value: col(L.capB) }, uUnder: { value: col(L.under) }, uStemA: { value: col(L.stemA) }, uStemB: { value: col(L.stemB) },
    uRoughs: { value: new THREE.Vector3(...L.rough) }, uTransC: { value: col(L.trans) }, uTk: { value: L.tk }, uGlows: { value: SPECIES[key].glows ? 1 : 0 },
  };
  return inject(m, {
    vertexDecl: GROWTH_DECL, beginVertex: GROWTH_BEGIN,
    fragDecl: /* glsl */`
      uniform vec3 uCapA, uCapB, uUnder, uStemA, uStemB, uRoughs, uTransC; uniform float uTk, uGlows;
      varying float vPart; varying vec2 vCap; varying float vThick; varying float vG; varying vec4 vI; varying vec3 vLocal;
      float gBump; float gThin; float gInk;`,
    color: /* glsl */`
      vec3 nW0 = normalize(vWNorm);
      vec4 det = triplanar(uDetail, vLocal * 1.0 + vI.x * 7., nW0, 9.);
      vec3 cA = srgb(uCapA), cB = srgb(uCapB);
      float u = vCap.y;
      vec3 cap = mix(cA, cB, smoothstep(.0, .9, u));
      vec3 under = srgb(uUnder) * (.85 + .15 * cos(vCap.x * 6.2832 * 60.));   // 中远景：用着色器画出放射菌褶
      vec3 stem = mix(srgb(uStemA), srgb(uStemB), smoothstep(.0, .7, vCap.y)) * (.9 + .12 * vnoise2(vec2(vCap.x * 40., vCap.y * 3.)));   // 菌柄纵向纤维
      float bump = 0., thinMul = 1., inkK = 0.;
      ${PATTERN[key]}
      vec3 c = vPart < .5 ? stem : vPart < 1.5 ? cap : under;
      c *= .88 + .2 * det.g;
      // 每株的色调变化（深浅 ±、偏暖偏冷）
      c *= vI.z * mix(vec3(1.), vec3(1.06, .98, .9), vI.w);
      gBump = bump; gThin = clamp(vThick * thinMul, 0., 1.); gInk = inkK;
      diffuseColor.rgb = mix(c, vec3(.6), uGray);`,
    rough: "roughnessFactor = vPart < .5 ? uRoughs.z : vPart < 1.5 ? uRoughs.x : uRoughs.y; roughnessFactor = mix(roughnessFactor, .3, gInk * .7);",
    normal: /* glsl */`
      vec3 nW = triplanarNormal(vLocal * 1.0 + vI.x * 7., normalize(vWNorm), 9., .14 * (1. - uGray));
      nW = normalize(nW + (vec3(fract(sin(gBump * 91.7) * 43758.5) - .5, 0., fract(cos(gBump * 51.3) * 23421.6) - .5)) * gBump * .12);
      ${TO_VIEW}`,
    emissive: /* glsl */`
      // P12：背光时薄处透亮
      totalEmissiveRadiance += translucency(normalize(vWNorm), vWPos, gThin, .08) * srgb(uTransC) * uTk * diffuseColor.rgb * 3.2;
      // 夜光：只有夜光小菇，菌褶最亮，缓慢呼吸（克制：不是霓虹）
      float breathe = .65 + .35 * sin(uTime * .7 + vI.x * 6.2832);
      totalEmissiveRadiance += uGlows * uNight * vec3(.32, 1., .55) * breathe * (vPart > 1.5 ? 1.6 : vPart > .5 ? .55 * (.4 + .6 * u) : .12) * smoothstep(.6, 1., vG) * 1.6;`,
    ao: "float cao = mix(1., contactAO(vWPos), .6 * (1. - smoothstep(.0, .12, vWPos.y))); reflectedLight.indirectDiffuse *= cao * (vPart > 1.5 ? .55 : 1.); reflectedLight.directDiffuse *= mix(1., cao, .5);",
  });
}

// 阴影材质：和主材质用同一段生长顶点代码，阴影才会跟着菌菇一起长
export function mushroomDepthMaterial() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: shared.uTime, uGrowT: shared.uGrowT, uWind: shared.uWind });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uTime, uGrowT; uniform vec3 uWind;\n${GROWTH_DECL}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${GROWTH_BEGIN}`);
  };
  m.customProgramCacheKey = () => "FungusDepth";
  return m;
}

export function mushroomMaterials() { return Object.fromEntries(SPECIES_KEYS.map(k => [k, mushroomMaterial(k)])); }

// ---------------- 湿土 + 落叶碎屑 + 苔藓覆盖 ----------------
export function soilMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Soil", color: 0xffffff, roughness: 0.85, metalness: 0, envMapIntensity: 0.55 });
  return inject(m, {
    vertexDecl: "attribute float aWet; attribute float aMoss; varying float vWet; varying float vMoss;",
    vertexMain: "vWet = aWet; vMoss = aMoss;",
    fragDecl: "varying float vWet; varying float vMoss; float gWet; float gMossK;",
    color: /* glsl */`
      vec4 det = texture2D(uDetail, vWPos.xz * .9);
      vec4 det2 = texture2D(uDetail, vWPos.xz * 3.7 + .37);
      vec3 humus = srgb(vec3(.25, .17, .11)), crumb = srgb(vec3(.42, .3, .19)), litter = srgb(vec3(.5, .34, .18));
      vec3 c = mix(humus, crumb, smoothstep(.45, .8, det.g));
      c = mix(c, litter, smoothstep(.7, .9, det2.a) * .7);                         // 碎叶屑
      // 湿度：颜色变深、反光变强（P11 湿土遮罩）
      gWet = smoothstep(.35, .95, vWet + .15 * (det.r - .5));
      c *= mix(1., .55, gWet);
      // 苔藓覆盖：成片的绿，带一点黄
      float mk = smoothstep(.15, .6, vMoss + .25 * (det2.g - .5));
      vec3 moss = mix(srgb(vec3(.17, .26, .07)), srgb(vec3(.38, .5, .13)), det2.r);
      c = mix(c, moss, mk);
      gMossK = mk;
      c *= mix(.45, 1., contactAO(vWPos));
      diffuseColor.rgb = mix(c, vec3(.55), uGray);`,
    rough: "roughnessFactor = mix(mix(.88, .36, gWet), .78, gMossK);",
    normal: /* glsl */`vec3 nW = normalize(vWNorm);
      vec3 dn = texture2D(uDetailN, vWPos.xz * 3.7 + .37).xyz * 2. - 1.;
      nW = normalize(nW + vec3(dn.x, 0., dn.y) * .35 * (1. - uGray));
      ${TO_VIEW}`,
    emissive: "totalEmissiveRadiance += translucency(normalize(vWNorm), vWPos, gMossK * .35, .05) * srgb(vec3(.5,.8,.2)) * diffuseColor.rgb;",
  });
}

// ---------------- 湿石：地衣斑 + 顶部苔藓 + 贴地处更湿 ----------------
export function rockMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "WetRock", color: 0xffffff, roughness: 0.5, metalness: 0, envMapIntensity: 0.9 });
  return inject(m, {
    fragDecl: "float gWetR; float gMossR;",
    color: /* glsl */`
      vec3 nW0 = normalize(vWNorm);
      vec4 det = triplanar(uDetail, vWPos, nW0, 4.);
      vec3 c = mix(srgb(vec3(.3, .29, .27)), srgb(vec3(.48, .45, .4)), det.g);
      float lichen = smoothstep(.62, .7, vnoise3(vWPos * 18.)) * smoothstep(.2, .7, nW0.y + .3);
      c = mix(c, srgb(vec3(.66, .7, .55)), lichen * .8);
      gWetR = 1. - smoothstep(.0, .06, vWPos.y - .01);          // 贴地处湿
      c *= mix(1., .55, gWetR);
      gMossR = smoothstep(.55, .85, nW0.y) * smoothstep(.45, .65, vnoise3(vWPos * 6.) + .1);
      c = mix(c, mix(srgb(vec3(.16,.25,.07)), srgb(vec3(.36,.47,.12)), det.r), gMossR);
      c *= mix(.6, 1., contactAO(vWPos));
      diffuseColor.rgb = mix(c, vec3(.55), uGray);`,
    rough: "roughnessFactor = mix(mix(.62, .34, gWetR), .8, gMossR);",
    normal: `vec3 nW = triplanarNormal(vWPos, normalize(vWNorm), 4., .4 * (1. - uGray)); ${TO_VIEW}`,
    emissive: "totalEmissiveRadiance += translucency(normalize(vWNorm), vWPos, gMossR * .5, .05) * srgb(vec3(.5,.8,.2)) * diffuseColor.rgb;",
  });
}

// ---------------- 苔藓簇 / 孢蒴 / 落叶 / 草叶：都靠 aH（0 根部 → 1 尖端）和透光出效果 ----------------
function plantMaterial(name, { base, tip, rough = 0.7, thin = 0.8, reach = 0.04, side = THREE.FrontSide, sway = 0, extraColor = "", tc = [0.6, 0.9, 0.25] }) {
  const m = new THREE.MeshStandardMaterial({ name, color: 0xffffff, roughness: rough, metalness: 0, envMapIntensity: 0.5, side });
  m.userData.uniforms = { uBase: { value: new THREE.Color().setRGB(...base) }, uTip: { value: new THREE.Color().setRGB(...tip) }, uTc: { value: new THREE.Color().setRGB(...tc) } };
  return inject(m, {
    vertexDecl: "attribute float aH; attribute vec2 aUV2; varying float vH; varying vec2 vUV2;",
    beginVertex: sway ? /* glsl */`
      vec3 ip = vec3(0.);
      #ifdef USE_INSTANCING
        ip = instanceMatrix[3].xyz;
      #endif
      float sw = .7 + .5 * sin(uTime * 1.1 + dot(ip.xz, vec2(2.1, 1.3))) + .3 * sin(uTime * 2.7 + ip.x * 5.);
      transformed.xz += uWind.xz * sw * ${sway.toFixed(3)} * aH * aH;` : "",
    vertexMain: "vH = aH; vUV2 = aUV2;",
    fragDecl: "uniform vec3 uBase, uTip, uTc; varying float vH; varying vec2 vUV2;",
    color: /* glsl */`
      vec3 c = mix(srgb(uBase), srgb(uTip), smoothstep(.0, 1., vH));
      ${extraColor}
      diffuseColor.rgb = mix(c, vec3(.6), uGray);`,
    rough: "",
    normal: "",
    emissive: `totalEmissiveRadiance += translucency(normalize(vWNorm) * (gl_FrontFacing ? 1. : -1.), vWPos, ${thin.toFixed(2)} * (.3 + .7 * vH), ${reach.toFixed(3)}) * srgb(uTc) * diffuseColor.rgb * 1.6;`,
    ao: "reflectedLight.indirectDiffuse *= mix(.35, 1., vH); reflectedLight.directDiffuse *= mix(.55, 1., vH);",
  });
}

export function mossMaterial() {
  return plantMaterial("Moss", { base: [0.1, 0.16, 0.04], tip: [0.46, 0.6, 0.16], rough: 0.75, thin: 0.9, side: THREE.DoubleSide, tc: [0.7, 1.0, 0.3] });
}
export function sporophyteMaterial() {
  // 孢蒴：细红柄 + 金褐色的蒴，逆光时柄会透出红光
  return plantMaterial("Sporophyte", { base: [0.36, 0.14, 0.06], tip: [0.55, 0.25, 0.09], rough: 0.4, thin: 1.0, reach: 0.02, side: THREE.DoubleSide, sway: 0.18, tc: [1.0, 0.45, 0.2],
    extraColor: "c = mix(c, srgb(vec3(.62, .42, .17)), step(.92, vH));" });
}
export function leafMaterial() {
  // 落叶：主脉 + 侧脉 + 霉斑，背光透色
  return plantMaterial("Leaf", { base: [0.45, 0.27, 0.12], tip: [0.62, 0.42, 0.17], rough: 0.62, thin: 0.75, reach: 0.03, side: THREE.DoubleSide, tc: [1.0, 0.7, 0.3],
    extraColor: /* glsl */`
      float mid = 1. - smoothstep(.0, .025, abs(vUV2.x - .5));
      float lat = 1. - smoothstep(.0, .05, abs(fract((vUV2.y - abs(vUV2.x - .5) * 1.2) * 9.) - .5) - .45);
      c *= 1. - .25 * mid - .12 * lat * (1. - mid);
      c = mix(c, srgb(vec3(.22, .14, .08)), smoothstep(.62, .7, vnoise2(vUV2 * 9. + vWPos.xz)) * .7);
      c *= vec3(1.) + (vec3(fract(sin(dot(floor(vWPos.xz * 3.), vec2(12.9, 78.2))) * 43758.5)) - .5) * vec3(.25, .2, .1);` });
}
export function grassMaterial() {
  return plantMaterial("GrassBlade", { base: [0.14, 0.24, 0.06], tip: [0.62, 0.66, 0.26], rough: 0.5, thin: 0.85, reach: 0.06, side: THREE.DoubleSide, sway: 0.9, tc: [0.8, 1.0, 0.35],
    extraColor: "c *= .85 + .3 * smoothstep(.0, .015, abs(vUV2.x - .5));" });
}

// ---------------- P08 菌丝：生长顺序揭示 + 夜里的荧光脉冲 ----------------
export function myceliumMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Mycelium", color: 0xffffff, roughness: 0.6, metalness: 0, envMapIntensity: 0.6, side: THREE.DoubleSide });
  return inject(m, {
    vertexDecl: "attribute float aOrder; attribute float aW; varying float vOrder; varying float vW;",
    vertexMain: "vOrder = aOrder; vW = aW;",
    fragDecl: "varying float vOrder; varying float vW;",
    color: /* glsl */`
      if (vOrder > uMycGrow) discard;                                                   // 生长：按生长顺序逐段出现
      float edge = 1. - smoothstep(.55, 1., abs(vW));
      if (edge < .2) discard;
      vec3 c = srgb(vec3(.88, .85, .76)) * (.75 + .25 * edge);
      diffuseColor.rgb = mix(c, vec3(.6), uGray);`,
    emissive: /* glsl */`
      // 夜光脉冲：沿生长顺序从群落根部往外传，慢而弱
      float wave = smoothstep(.0, .05, fract(vOrder * 3. - uTime * .07)) * (1. - smoothstep(.05, .22, fract(vOrder * 3. - uTime * .07)));
      totalEmissiveRadiance += uNight * vec3(.3, 1., .6) * (.07 + 1.1 * wave) * .9;
      totalEmissiveRadiance += translucency(normalize(vWNorm), vWPos, .5, .02) * diffuseColor.rgb;`,
  });
}
