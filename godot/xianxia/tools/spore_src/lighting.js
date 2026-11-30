// P16 微距照明与空间雾 + 光线时段（晨光 / 正午 / 黄昏 / 夜光）
// 暖色主光（3800–4500 K）穿过菌盖缝隙，冷色补光来自林冠（6500–8500 K）；同一个「林间环境」函数同时生成背景、环境反射和雾色。
import * as THREE from "three";
import { shared } from "./materials.js";
import { GLSL_NOISE, lerp, clamp, smoothstep } from "./noise.js";

// 色温 → RGB（Tanner Helland 近似），归一化到最亮通道 = 1
export function kelvinToRGB(K) {
  const t = K / 100; let r, g, b;
  if (t <= 66) { r = 255; g = 99.4708025861 * Math.log(t) - 161.1195681661; b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307; }
  else { r = 329.698727446 * Math.pow(t - 60, -0.1332047592); g = 288.1221695283 * Math.pow(t - 60, -0.0755148492); b = 255; }
  const c = [r, g, b].map(v => clamp(v, 0, 255) / 255), m = Math.max(...c);
  return new THREE.Color().setRGB(...c.map(v => v / m)).convertSRGBToLinear();
}

// 各时段的林间环境色（线性值）：林冠顶、地平线、地面
const SKY = [
  { top: [0.03, 0.05, 0.035], hor: [0.1, 0.11, 0.07], gnd: [0.03, 0.025, 0.016], bokeh: 1.0 },
  { top: [0.07, 0.1, 0.07], hor: [0.18, 0.2, 0.14], gnd: [0.05, 0.045, 0.03], bokeh: 0.7 },
  { top: [0.03, 0.025, 0.035], hor: [0.16, 0.085, 0.045], gnd: [0.03, 0.02, 0.012], bokeh: 1.1 },
  { top: [0.003, 0.006, 0.013], hor: [0.014, 0.026, 0.045], gnd: [0.004, 0.005, 0.007], bokeh: 0.35 },
];

export const GLSL_FOREST_ENV = /* glsl */`
uniform vec3 uSkyTop, uSkyHor, uSkyGnd; uniform float uBokeh;
${GLSL_NOISE}
// 林间环境：上方是暗的林冠，地平线附近是透进来的天光，太阳方向有暖色光晕，高处散着柔和的光斑（景深一虚就是散景）
vec3 forestEnv(vec3 d, vec3 sunDir, vec3 sunCol){
  vec3 c = mix(uSkyGnd, uSkyHor, smoothstep(-.25, .06, d.y));
  c = mix(c, uSkyTop, smoothstep(.06, .75, d.y));
  float s = max(dot(d, sunDir), 0.);
  c += sunCol * (pow(s, 5.) * .35 + pow(s, 48.) * 1.6);
  vec2 sp = vec2(atan(d.z, d.x), asin(clamp(d.y, -1., 1.))) * 6.;        // 等角度网格：光斑是圆的
  vec2 id = floor(sp), f = fract(sp) - .5;
  float h = hash12(id), rr = mix(.08, .22, hash12(id + 7.1));
  float blob = (1. - smoothstep(rr * .55, rr * .75, length(f + (vec2(hash12(id + 3.3), hash12(id + 5.7)) - .5) * .4))) * step(.7, h);
  float band = smoothstep(.04, .2, d.y) * (1. - smoothstep(.35, .6, d.y));
  vec3 bc = mix(vec3(.55, .75, .3), vec3(1., .82, .5), hash12(id + 1.9)) * (.35 + .9 * pow(s, 2.));
  c += bc * blob * band * uBokeh * 1.1;
  return c;
}`;

export class Lighting {
  constructor(renderer, scene, cfg) {
    this.renderer = renderer; this.scene = scene; this.cfg = cfg;
    this.sunDir = new THREE.Vector3();
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.012;
    const sc = this.sun.shadow.camera; sc.left = -5; sc.right = 5; sc.top = 5; sc.bottom = -5; sc.near = 0.1; sc.far = 40;
    scene.add(this.sun, this.sun.target);
    this.sky = { uSkyTop: { value: new THREE.Color() }, uSkyHor: { value: new THREE.Color() }, uSkyGnd: { value: new THREE.Color() }, uBokeh: { value: 1 } };
    // 背景球：就是林间环境本身（不受雾影响，雾色和它的地平线一致）
    this.backdrop = new THREE.Mesh(new THREE.SphereGeometry(45, 48, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { ...this.sky, uSunDir: shared.uSunDir, uSunColor: shared.uSunColor },
      vertexShader: "varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }",
      fragmentShader: /* glsl */`uniform vec3 uSunDir, uSunColor; varying vec3 vD; ${GLSL_FOREST_ENV}
        void main(){ gl_FragColor = vec4(forestEnv(normalize(vD), uSunDir, uSunColor), 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.backdrop.renderOrder = -10; this.backdrop.frustumCulled = false;
    scene.add(this.backdrop);
    // 环境反射：同一个函数烘进 PMREM
    this.envScene = new THREE.Scene();
    this.envMesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), this.backdrop.material);
    this.envScene.add(this.envMesh);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.state = {};
  }

  // t ∈ [0,1]：0 晨光 → 1/3 正午 → 2/3 黄昏 → 1 夜光，相邻两档之间平滑插值
  setTime(t, withEnv = true) {
    const P = this.cfg.light.presets, n = P.length - 1;
    const f = clamp(t, 0, 1) * n, i = Math.min(Math.floor(f), n - 1), k = smoothstep(0, 1, f - i);
    const a = P[i], b = P[i + 1], A = SKY[i], B = SKY[i + 1];
    const mix = (x, y) => lerp(x, y, k);
    const mired = lerp(1e6 / a.kelvin, 1e6 / b.kelvin, k);                    // 色温按倒数（mired）插值才均匀
    const s = { elev: mix(a.elev, b.elev), kelvin: 1e6 / mired, sun: mix(a.sun, b.sun), fill: mix(a.fill, b.fill), fog: mix(a.fog, b.fog),
      vol: mix(a.vol, b.vol), night: mix(a.night, b.night), exposure: mix(a.exposure, b.exposure), t };
    this.state = s;
    const az = THREE.MathUtils.degToRad(this.cfg.light.sunAzimuth), el = THREE.MathUtils.degToRad(s.elev);
    // 方位角从 -Z（镜头看去的方向）往 +X（右侧）量：太阳在右后上方，逆光穿过菌群
    this.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    const col = kelvinToRGB(s.kelvin);
    this.sun.color.copy(col); this.sun.intensity = s.sun;
    shared.uSunDir.value.copy(this.sunDir);
    shared.uSunColor.value.copy(col).multiplyScalar(s.sun / 3.2);
    shared.uNight.value = s.night;
    shared.uFogDensity.value = s.fog;
    const sky = ["top", "hor", "gnd"].map(key => new THREE.Color().setRGB(...A[key].map((v, j) => lerp(v, B[key][j], k))));
    this.sky.uSkyTop.value.copy(sky[0]); this.sky.uSkyHor.value.copy(sky[1]); this.sky.uSkyGnd.value.copy(sky[2]);
    this.sky.uBokeh.value = lerp(A.bokeh, B.bokeh, k);
    // 雾色 = 地平线环境色；朝太阳方向的雾 = 主光色
    shared.uFogColor.value.copy(sky[1]).multiplyScalar(0.85);
    shared.uFogSun.value.copy(col).multiplyScalar(lerp(0.28, 0.08, s.night) * (0.6 + 0.4 * s.sun / 3.2));
    this.fillK = s.fill;
    // 林冠上主光斑的位置：从主菌群沿太阳方向投到林冠高度，主角永远站在一道光里
    const ch = shared.uCanopyH.value, hero = this.cfg.colonies[0].c, L = this.sunDir, kk = (ch - 0.3) / Math.max(L.y, 0.12);
    shared.uGap.value.set(hero[0] + L.x * kk, hero[1] + L.z * kk, 1.35, 1);
    if (withEnv) this.bakeEnv();
  }

  bakeEnv() {
    if (this.envRT) this.envRT.dispose();
    const tm = this.renderer.toneMapping; this.renderer.toneMapping = THREE.NoToneMapping;
    this.envRT = this.pmrem.fromScene(this.envScene, 0.035, 0.1, 100);
    this.renderer.toneMapping = tm;
    this.scene.environment = this.envRT.texture;
  }

  // 阴影范围跟着镜头注视点走，阴影贴图按纹素对齐，移动时边缘不闪
  follow(center, size) {
    this.sun.position.copy(center).addScaledVector(this.sunDir, 18);
    this.sun.target.position.copy(center);
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    shared.uShadowTexel.value = 1 / size;
    const sm = this.sun.shadow;
    // 先自己算好这一帧的阴影矩阵：自写着色器（透光、体积光、孢子）读阴影贴图时和 three 的阴影完全对齐，不差一帧
    this.sun.updateMatrixWorld(); this.sun.target.updateMatrixWorld(); sm.updateMatrices(this.sun);
    if (sm.map) { shared.uShadowMap.value = sm.map.texture; shared.uShadowMatrix.value.copy(sm.matrix); shared.uShadowOn.value = 1; }
  }
}
