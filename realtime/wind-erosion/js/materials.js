// P10–P12：StrataPBR（砂岩分层材质）、DepositMask（积沙遮罩）、SandRipple（动态沙纹）+ 程序化贴图烘焙
// 做法：在 MeshStandardMaterial（真 PBR、会接收阴影和环境反射）里注入自己的着色代码，而不是从零写光照。
import * as THREE from "three";
import { GLSL_NOISE } from "./noise.js";

// 手册封面色卡（sRGB）：深褐 → 赭红 → 砂岩 → 浅沙 → 天空灰蓝
export const PALETTE = { umber: "#2A2420", sienna: "#6B4E3A", ochre: "#B07850", sand: "#D6AE7A", pale: "#F0DCA8", sky: "#7A92A0" };

// 所有自定义材质共享的「全局」uniform：时间、风、太阳、雾、贴图
export const shared = {
  uTime: { value: 0 }, uWindDir: { value: new THREE.Vector2(1, 0) }, uWindSpeed: { value: 8 }, uWindDist: { value: 0 }, uGust: { value: 1 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color(1, 0.85, 0.65) },
  uFogColor: { value: new THREE.Color(0.8, 0.7, 0.6) }, uFogSun: { value: new THREE.Color(1, 0.8, 0.55) },
  uFogDensity: { value: 0.0032 }, uFogHeight: { value: 0.07 },
  uDetail: { value: null }, uDetailN: { value: null }, uContact: { value: null }, uContactBounds: { value: new THREE.Vector4() },
  uGray: { value: 0 }, uRipples: { value: 1 },
};

// ---------------- 程序化贴图烘焙（只在开场做一次） ----------------
// 生成一张可平铺的砂岩细节贴图：R=高度 G=颜色起伏 B=粗糙度 A=孔洞；再由高度算一张法线贴图。
export function bakeDetailTextures(renderer, size = 1024) {
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  const scene = new THREE.Scene(); scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mk = () => new THREE.WebGLRenderTarget(size, size, { type: THREE.UnsignedByteType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false });
  const detail = mk(), normal = mk();
  // 可平铺噪声：哈希坐标对周期取模
  const TILE = /* glsl */`
    float th(vec2 p, float P){ p = mod(p, P); vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float tn(vec2 x, float P){ vec2 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
      return mix(mix(th(i,P), th(i+vec2(1,0),P), f.x), mix(th(i+vec2(0,1),P), th(i+vec2(1,1),P), f.x), f.y); }
    float tf(vec2 p, float P){ float s = 0., a = .5; for(int i=0;i<6;i++){ s += a*tn(p,P); p *= 2.; P *= 2.; a *= .5; } return s; }
    float cellular(vec2 p, float P){ vec2 i = floor(p), f = fract(p); float d = 8.;
      for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g = vec2(x,y); vec2 o = vec2(th(i+g,P), th(i+g+19.7,P)); d = min(d, length(g+o-f)); } return d; }`;
  quad.material = new THREE.ShaderMaterial({
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: /* glsl */`varying vec2 vUv; ${TILE}
      void main(){
        vec2 p = vUv * 8.;
        vec2 w = vec2(tf(p + 3.1, 8.), tf(p + 7.7, 8.));          // 域扭曲：让纹理不像网格
        float h = tf(p + w*1.6, 8.);
        float grains = tn(vUv*256., 256.);                         // 砂粒
        float pits = (1. - smoothstep(.0, .12, cellular(vUv*24., 24.))) * step(.62, tn(vUv*12., 12.));  // 风蚀小孔
        float height = h*.75 + grains*.18 - pits*.35;
        float colorVar = tf(p*.5 + 11., 4.)*.7 + grains*.3;
        float rough = .65 + .25*tn(vUv*32., 32.) + pits*.1;
        gl_FragColor = vec4(height, colorVar, rough, pits);
      }`, depthTest: false, depthWrite: false });
  renderer.setRenderTarget(detail); renderer.render(scene, cam);
  quad.material = new THREE.ShaderMaterial({ uniforms: { tH: { value: detail.texture }, uTexel: { value: 1 / size } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: /* glsl */`varying vec2 vUv; uniform sampler2D tH; uniform float uTexel;
      void main(){ float l = texture2D(tH, vUv - vec2(uTexel,0)).r, r = texture2D(tH, vUv + vec2(uTexel,0)).r;
        float d = texture2D(tH, vUv - vec2(0,uTexel)).r, u = texture2D(tH, vUv + vec2(0,uTexel)).r;
        vec3 n = normalize(vec3((l - r)*18., (d - u)*18., 1.)); gl_FragColor = vec4(n*.5+.5, 1.); }`, depthTest: false, depthWrite: false });
  renderer.setRenderTarget(normal); renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  quad.geometry.dispose();
  shared.uDetail.value = detail.texture; shared.uDetailN.value = normal.texture;
  return { detail, normal };
}

// ---------------- 共享 GLSL ----------------
const COMMON = /* glsl */`
uniform float uTime, uWindSpeed, uWindDist, uGust, uFogDensity, uFogHeight, uGray, uRipples;
uniform vec2 uWindDir; uniform vec3 uSunDir, uSunColor, uFogColor, uFogSun;
uniform sampler2D uDetail, uDetailN, uContact; uniform vec4 uContactBounds;
varying vec3 vWPos; varying vec3 vWNorm;
${GLSL_NOISE}
vec3 srgb(vec3 c){ return pow(c, vec3(2.2)); }
// 三平面投影：按法线方向混合 XY / YZ / XZ 三个方向的贴图，不需要 UV，任何形状都不拉伸
vec4 triplanar(sampler2D t, vec3 p, vec3 n, float scale){
  vec3 w = pow(abs(n), vec3(4.)); w /= (w.x + w.y + w.z);
  return texture2D(t, p.zy*scale)*w.x + texture2D(t, p.xz*scale)*w.y + texture2D(t, p.xy*scale)*w.z;
}
vec3 triplanarNormal(vec3 p, vec3 n, float scale, float strength){
  vec3 w = pow(abs(n), vec3(4.)); w /= (w.x + w.y + w.z);
  vec3 tx = texture2D(uDetailN, p.zy*scale).xyz*2.-1., ty = texture2D(uDetailN, p.xz*scale).xyz*2.-1., tz = texture2D(uDetailN, p.xy*scale).xyz*2.-1.;
  // whiteout 混合：把切线空间扰动转到世界空间
  vec3 nx = vec3(0., tx.yx*strength) * sign(n.x), ny = vec3(ty.x*strength, 0., ty.y*strength) * sign(n.y), nz = vec3(tz.xy*strength, 0.) * sign(n.z);
  return normalize(n + nx*w.x + ny*w.y + nz*w.z);
}
// P16 大气透视：远处按距离和高度变淡；看向太阳方向时雾里带暖色（前向散射）
vec3 aerial(vec3 col, vec3 wp){
  vec3 v = wp - cameraPosition; float d = length(v);
  float hf = exp(-max(wp.y, 0.) * uFogHeight);
  float f = 1. - exp(-d * uFogDensity * hf);
  float s = pow(max(dot(normalize(v), uSunDir), 0.), 8.);
  return mix(col, mix(uFogColor, uFogSun, s*.7), f);
}
// P12 DepositMask：越朝上越积沙，叠低频噪声；背风侧积得多
float depositMask(vec3 wp, vec3 n){
  // 成片分布：有的地方积满，有的地方露出岩面（而不是均匀盖一层）
  float m = smoothstep(.35, .8, n.y) * smoothstep(.38, .72, fbm2(wp.xz*.35) + .15*fbm2(wp.xz*2.1)) * 1.15;
  float lee = .5 + .5*dot(normalize(n.xz + 1e-4), -uWindDir);
  return clamp(m * (.75 + .5*lee), 0., 1.);
}`;

function inject(mat, { vertexDecl = "", vertexMain = "", fragDecl = "", color = "", rough = "", normal = "", emissive = "", ao = "" }) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWPos; varying vec3 vWNorm; ${vertexDecl}`)
      .replace("#include <worldpos_vertex>", `#include <worldpos_vertex>
        vec4 wpos4 = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          wpos4 = instanceMatrix * wpos4;
        #endif
        wpos4 = modelMatrix * wpos4; vWPos = wpos4.xyz;
        vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          // 实例有非均匀缩放（半径 R、高度 H/10）：法线要除以缩放的平方再变换（等价于逆转置），否则顶面法线会歪
          mat3 imN = mat3(instanceMatrix);
          wn = imN * (wn / vec3(dot(imN[0], imN[0]), dot(imN[1], imN[1]), dot(imN[2], imN[2])));
        #endif
        vWNorm = normalize(mat3(modelMatrix) * wn);
        ${vertexMain}`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\n${COMMON}\n${fragDecl}`)
      .replace("#include <map_fragment>", `#include <map_fragment>\n${color}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${rough}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${normal}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${emissive}`)
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>\n${ao}`)
      // 大气透视放在色调映射之前（线性 HDR 空间里混合），直接上屏和走后期两条路径结果一致
      .replace("#include <opaque_fragment>", "outgoingLight = aerial(outgoingLight, vWPos);\n#include <opaque_fragment>")
      .replace("#include <fog_fragment>", "");
  };
  mat.customProgramCacheKey = () => mat.name;
  return mat;
}

// 把世界法线转成视空间（three 的光照在视空间里计算）
const TO_VIEW = "normal = normalize((viewMatrix * vec4(nW, 0.)).xyz);";

// ---------------- StrataPBR：砂岩（岩柱、台地、碎石、平台共用） ----------------
// 地层按「世界高度」分色：整个峡谷的岩层是连续的水平层，所以不同岩柱在同一高度颜色一致——这正是真实地质的样子。
export function sandstoneMaterial({ name = "Sandstone", fresh = false } = {}) {
  const m = new THREE.MeshStandardMaterial({ name, color: 0xffffff, roughness: 0.8, metalness: 0, envMapIntensity: 0.5 });
  return inject(m, {
    vertexDecl: "attribute float aAO; attribute float aHard; attribute float aFresh; attribute float aCell; varying float vAO; varying float vHard; varying float vFresh; varying float vCell;",
    vertexMain: `
      #ifdef HAS_AO
        vAO = aAO; vHard = aHard;
      #else
        vAO = 1.; vHard = .5;
      #endif
      #ifdef HAS_FRESH
        vFresh = aFresh; vCell = aCell;
      #else
        vFresh = 0.; vCell = .5;
      #endif`,
    fragDecl: "varying float vAO; varying float vHard; varying float vFresh; varying float vCell; vec3 gNW; float gDep;",
    color: `
      vec3 nW0 = normalize(vWNorm);
      vec4 det = triplanar(uDetail, vWPos, nW0, .35);
      // 地层色带：高度 + 轻微起伏的层面
      float y = vWPos.y + 1.4*fbm2(vWPos.xz*.03) ;
      float band = y*.42;
      vec3 c0 = srgb(vec3(.42,.31,.23)), c1 = srgb(vec3(.69,.47,.31)), c2 = srgb(vec3(.80,.60,.40)), c3 = srgb(vec3(.86,.70,.50)), c4 = srgb(vec3(.62,.40,.27));
      float k = fract(band); float id = floor(band);
      float pick = fract(sin(id*12.9898)*43758.5453);
      vec3 layerC = pick < .2 ? c0 : pick < .45 ? c1 : pick < .72 ? c2 : pick < .9 ? c3 : c4;
      float pickN = fract(sin((id+1.)*12.9898)*43758.5453);
      vec3 layerN = pickN < .2 ? c0 : pickN < .45 ? c1 : pickN < .72 ? c2 : pickN < .9 ? c3 : c4;
      vec3 rock = mix(layerC, layerN, smoothstep(.82, 1., k));
      // 交错层理：细的深色层线
      float lines = (1. - smoothstep(.0, .06, abs(fract(y*3.1 + .6*fbm2(vWPos.xz*.08)) - .5) - .44));
      rock *= 1. - .18*lines;
      rock *= .78 + .44*det.g;
      rock *= .88 + .24*vCell;                                   // 碎裂平台：每块石板风化程度不同，深浅略有差别
      // 新鲜断面：颜色更浅更饱和
      rock = mix(rock, srgb(vec3(.88,.66,.45)) * (.85 + .3*det.g), vFresh * ${fresh ? "1." : ".9"});
      // 积沙
      gDep = depositMask(vWPos, nW0) * (1. - vFresh*.8);
      vec3 sandC = srgb(vec3(.84,.68,.47)) * (.9 + .2*det.g);
      vec3 col = mix(rock, sandC, gDep);
      diffuseColor.rgb = mix(col, vec3(.55), uGray);`,
    rough: "roughnessFactor = mix(mix(.62, .88, triplanar(uDetail, vWPos, normalize(vWNorm), .35).b), .93, gDep); roughnessFactor = mix(roughnessFactor, .8, uGray);",
    normal: `vec3 nW = triplanarNormal(vWPos, normalize(vWNorm), .35, mix(.32, .12, gDep) * (1. - uGray)); ${TO_VIEW}`,
    ao: "reflectedLight.indirectDiffuse *= vAO; reflectedLight.indirectSpecular *= vAO; reflectedLight.directDiffuse *= mix(1., vAO, .5);",
  });
}

// ---------------- 沙地：SandRipple + 沙粒闪光 + 接触阴影 ----------------
export function sandMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Sand", color: 0xffffff, roughness: 0.92, metalness: 0, envMapIntensity: 0.45 });
  return inject(m, {
    fragDecl: "float gRip; vec2 gRipGrad;",
    color: `
      // P11 SandRipple：沿风向的厘米级波纹 h = A·sin(2π(s/λ − f·t) + noise)
      vec2 wd = normalize(uWindDir);
      float s = dot(vWPos.xz, wd);
      float warp = 1.6*fbm2(vWPos.xz*.25) + .6*vnoise2(vWPos.xz*1.3);
      float lam = .14;
      float ph = (s/lam - .05*uWindDist*.1) + warp*3.;
      // 不对称波形：迎风缓、背风陡（和沙丘一样）
      float fr = fract(ph);
      float rip = fr < .75 ? fr/.75 : (1.-fr)/.25;
      float dr = fr < .75 ? 1./.75 : -1./.25;
      // 远处波纹频率超过像素能表现的极限 → 逐渐关闭，避免摩尔纹
      float pix = fwidth(ph);
      float fade = (1. - smoothstep(.25, .9, pix)) * uRipples * (1. - uGray);
      // 波纹只出现在坡度不大的地方，波谷处颜色稍暗
      vec3 nW0 = normalize(vWNorm);
      float flatK = smoothstep(.75, .95, nW0.y);
      gRip = (rip - .5) * fade * flatK;
      gRipGrad = wd * dr * fade * flatK / lam;
      vec4 det = triplanar(uDetail, vWPos, nW0, .9);
      float big = fbm2(vWPos.xz*.02);
      vec3 sandA = srgb(vec3(.86,.68,.46)), sandB = srgb(vec3(.78,.57,.37)), sandC = srgb(vec3(.92,.79,.60));
      vec3 col = mix(sandB, sandA, smoothstep(.25, .75, big));
      col = mix(col, sandC, smoothstep(.6, 1., nW0.y) * smoothstep(.45, .8, fbm2(vWPos.xz*.05 + 9.)) * .6);   // 波脊被风吹亮
      col *= .9 + .2*det.g;
      col *= 1. - .12*(1. - smoothstep(-.5, .0, gRip));
      // 接触阴影 / 遮蔽贴图
      vec2 cuv = (vWPos.xz - uContactBounds.xy) / uContactBounds.zw;
      float contact = texture2D(uContact, cuv).r;
      col *= mix(.45, 1., contact);
      diffuseColor.rgb = mix(col, vec3(.62), uGray);`,
    normal: `
      vec3 nW = normalize(vWNorm);
      // 波纹法线：用解析梯度直接扰动，不需要顶点细分
      nW = normalize(nW - vec3(gRipGrad.x, 0., gRipGrad.y) * .0045);
      nW = triplanarNormal(vWPos, nW, .9, .18 * (1. - uGray));
      ${TO_VIEW}`,
    rough: "roughnessFactor = mix(.95, .82, smoothstep(.0, .5, gRip));",
    emissive: `
      // 沙粒闪光：极少数朝向合适的沙粒把太阳反射进眼睛，随视角变化闪烁
      vec3 Vw = normalize(cameraPosition - vWPos);
      vec3 Hw = normalize(Vw + uSunDir);
      vec3 cell = floor(vWPos * 55.);
      float rnd = hash13(cell);
      vec3 gN = normalize(vec3(hash13(cell+1.)-.5, 1.2, hash13(cell+2.)-.5));
      float glint = step(.985, rnd) * pow(max(dot(gN, Hw), 0.), 380.);
      float dist = length(cameraPosition - vWPos);
      totalEmissiveRadiance += uSunColor * glint * 14. * (1. - smoothstep(6., 40., dist)) * (1. - uGray);`,
  });
}
