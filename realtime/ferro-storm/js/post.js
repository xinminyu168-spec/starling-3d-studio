// 自写后期管线（不用 EffectComposer，为了拿到场景深度）：
// 场景（半浮点 + 深度纹理）→ 不透明画面副本（给露珠折射）→ 露珠、孢子 → 体积光（半分辨率，读太阳阴影贴图）
// → 景深（半分辨率黄金角采样）→ 合成 HDR → TAA（亚像素抖动 + 深度重投影 + 邻域钳制）→ 双重 Kawase 辉光 → AgX、暗角、颗粒
// 体积光和景深每帧换一个抖动偏移，噪点交给 TAA 跨帧平均：采样数可以少，画面反而更干净（见技能「极致画质与动效」第二部分）
import * as THREE from "three";
import { FXAAShader } from "three/addons/shaders/FXAAShader.js";
import { shared, GLSL_SHADOW } from "./materials.js";
import { GLSL_NOISE } from "./noise.js";

const VS = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }";
// three r160 的 AgX，原样搬过来（曝光由我们自己乘）
const AGX = /* glsl */`
const mat3 LIN_REC2020_TO_SRGB = mat3(vec3(1.6605, -.1246, -.0182), vec3(-.5876, 1.1329, -.1006), vec3(-.0728, -.0083, 1.1187));
const mat3 LIN_SRGB_TO_REC2020 = mat3(vec3(.6274, .0691, .0164), vec3(.3293, .9195, .0880), vec3(.0433, .0113, .8956));
vec3 agxContrast(vec3 x){ vec3 x2 = x*x, x4 = x2*x2; return 15.5*x4*x2 - 40.14*x4*x + 31.96*x4 - 6.868*x2*x + .4298*x2 + .1191*x - .00232; }
vec3 agx(vec3 c){
  const mat3 inset = mat3(vec3(.856627153315983, .137318972929847, .11189821299995), vec3(.0951212405381588, .761241990602591, .0767994186031903), vec3(.0482516061458583, .101439036467562, .811302368396859));
  const mat3 outset = mat3(vec3(1.1271005818144368, -.1413297634984383, -.14132976349843826), vec3(-.11060664309660323, 1.157823702216272, -.11060664309660294), vec3(-.016493938717834573, -.016493938717834257, 1.2519364065950405));
  c = LIN_SRGB_TO_REC2020 * c; c = inset * c; c = max(c, 1e-10); c = log2(c);
  c = clamp((c + 12.47393) / 16.5, 0., 1.); c = agxContrast(c);
  // AgX「Punchy」观感（Blender 同名预设：power 1.35、饱和 1.4），去掉 AgX 默认的灰
  c = pow(max(c, 0.), vec3(1.35)); float lw = dot(c, vec3(.2126, .7152, .0722)); c = lw + 1.4 * (c - lw);
  c = outset * c;
  c = pow(max(vec3(0.), c), vec3(2.2)); return LIN_REC2020_TO_SRGB * c;
}
vec3 toSRGB(vec3 c){ c = clamp(c, 0., 1.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }`;

export class Post {
  constructor(renderer, scene, camera) {
    this.r = renderer; this.scene = scene; this.camera = camera;
    this.qScene = new THREE.Scene(); this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.qScene.add(this.quad);
    this.qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const hf = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.rtScene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.rtScene.depthTexture = new THREE.DepthTexture(1, 1); this.rtScene.depthTexture.type = THREE.UnsignedIntType;
    this.rtOpaque = new THREE.WebGLRenderTarget(1, 1, hf);
    this.rtVol = new THREE.WebGLRenderTarget(1, 1, hf);
    this.rtHalf = new THREE.WebGLRenderTarget(1, 1, hf);
    this.rtDof = new THREE.WebGLRenderTarget(1, 1, hf);
    this.down = [0, 1, 2, 3].map(() => new THREE.WebGLRenderTarget(1, 1, hf));
    this.up = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(1, 1, hf));
    this.rtLDR = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.rtCur = new THREE.WebGLRenderTarget(1, 1, hf);
    this.rtHist = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, hf));
    this.frame = 0; this.histValid = 0; this.prevVP = new THREE.Matrix4(); this.curVP = new THREE.Matrix4(); this.invVP = new THREE.Matrix4();
    // 参数
    this.p = { focus: 2.8, aperture: 2.6, maxBlur: 0.011, exposure: 1, vol: 1, volSteps: 14, volMax: 8, dofN: 24, bloom: 0.09, bloomOn: true, dofOn: true, volOn: true, taa: true, fxaa: false, vig: 0.28, grain: 0.03, ca: 0.0018 };
    const depthU = { tDepth: { value: this.rtScene.depthTexture }, uNear: { value: camera.near }, uFar: { value: camera.far } };
    this.mCopy = new THREE.ShaderMaterial({ uniforms: { t: { value: null } }, vertexShader: VS, fragmentShader: "uniform sampler2D t; varying vec2 vUv; void main(){ gl_FragColor = texture2D(t, vUv); }", depthTest: false, depthWrite: false });
    // ---- 体积光：沿视线步进，每一步查太阳阴影贴图 → 光柱被菌盖真实遮挡（P16）----
    this.mVol = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { ...depthU, ...shared, uProjInv: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
        uSteps: { value: 14 }, uMaxDist: { value: 8 }, uFrame: { value: 0 }, uDensity: { value: 0.04 }, uG: { value: 0.55 }, uK: { value: 1 } },
      vertexShader: VS,
      fragmentShader: /* glsl */`
        #include <packing>
        uniform sampler2D tDepth; uniform float uNear, uFar, uSteps, uMaxDist, uDensity, uG, uK, uTime, uFogHeight;
        uniform mat4 uProjInv, uCamWorld; uniform vec3 uCamPos, uSunDir, uSunColor; uniform float uFrame; varying vec2 vUv;
        ${GLSL_SHADOW}
        ${GLSL_NOISE}
        float hgN(float c, float g){ float g2 = g*g; return (1. - g2) / pow(1. + g2 - 2.*g*c, 1.5); }
        void main(){
          float vz = perspectiveDepthToViewZ(texture2D(tDepth, vUv).r, uNear, uFar);
          vec4 p4 = uProjInv * vec4(vUv * 2. - 1., 1., 1.); vec3 dv = normalize(p4.xyz / p4.w);
          float tMax = min(vz / dv.z, uMaxDist);
          vec3 rd = normalize(mat3(uCamWorld) * dv);
          float dt = tMax / uSteps, j = fract(ign(gl_FragCoord.xy) + uFrame * .618034);   // 每帧换抖动，TAA 负责平均
          vec3 L = vec3(0.); float T = 1.;
          for (int i = 0; i < 40; i++) {
            if (float(i) >= uSteps) break;
            vec3 p = uCamPos + rd * ((float(i) + j) * dt);
            float vis = sunShadow(p) * canopyGap(p, uSunDir);
            // 空气里的微粒成团缓慢漂移；越贴地越浓（晨雾）
            float dens = uDensity * (.45 + 1.1 * vnoise3(p * 1.6 + vec3(uTime * .04, 0., -uTime * .025))) * exp(-max(p.y, 0.) * .7);
            L += T * vis * dens * dt;
            T *= exp(-dens * dt * .25);
          }
          gl_FragColor = vec4(L * hgN(dot(rd, uSunDir), uG) * uSunColor * uK, -vz);
        }`,
    });
    // ---- 半分辨率：场景 + 体积光，alpha 存弥散圆 ----
    const cocFn = "float cocOf(float d){ return clamp(uAperture * abs(1. / uFocus - 1. / d) - .03, 0., 1.); }";
    this.mHalf = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { ...depthU, tScene: { value: this.rtScene.texture }, tVol: { value: this.rtVol.texture }, uFocus: { value: 2.8 }, uAperture: { value: 2.6 }, uVolOn: { value: 1 } },
      vertexShader: VS,
      fragmentShader: /* glsl */`
        #include <packing>
        uniform sampler2D tDepth, tScene, tVol; uniform float uNear, uFar, uFocus, uAperture, uVolOn; varying vec2 vUv; ${cocFn}
        void main(){ float d = -perspectiveDepthToViewZ(texture2D(tDepth, vUv).r, uNear, uFar);
          gl_FragColor = vec4(texture2D(tScene, vUv).rgb + texture2D(tVol, vUv).rgb * uVolOn, cocOf(d)); }`,
    });
    // ---- 景深：黄金角螺旋采样；亮点加权 → 圆形散景光斑 ----
    this.mDof = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { tHalf: { value: this.rtHalf.texture }, uTexel: { value: new THREE.Vector2() }, uMaxR: { value: 10 }, uN: { value: 24 }, uRot: { value: 0 } },
      vertexShader: VS,
      fragmentShader: /* glsl */`
        uniform sampler2D tHalf; uniform vec2 uTexel; uniform float uMaxR, uN, uRot; varying vec2 vUv;
        void main(){
          vec4 c0 = texture2D(tHalf, vUv); float r0 = c0.a * uMaxR;
          if (r0 < .6) { gl_FragColor = c0; return; }
          vec3 acc = c0.rgb; float ws = 1.;
          for (int i = 1; i < 48; i++) {
            float fi = float(i); if (fi >= uN) break;
            float rr = sqrt((fi - .5 + fract(uRot * 1.7)) / uN) * r0, a = fi * 2.39996323 + uRot;
            vec4 s = texture2D(tHalf, vUv + vec2(cos(a), sin(a)) * rr * uTexel);
            float w = smoothstep(rr - 1.2, rr + .3, s.a * uMaxR);               // 样本自己的模糊要够得着这里，清晰的前景不会糊进背景
            w *= 1. + 2.2 * smoothstep(1.2, 6., dot(s.rgb, vec3(.2126, .7152, .0722)));
            acc += s.rgb * w; ws += w;
          }
          gl_FragColor = vec4(acc / ws, c0.a);
        }`,
    });
    // ---- 辉光（双重 Kawase）----
    this.mPre = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, uTexel: { value: new THREE.Vector2() }, uThr: { value: 1.4 } }, vertexShader: VS,
      fragmentShader: `uniform sampler2D t; uniform vec2 uTexel; uniform float uThr; varying vec2 vUv;
        void main(){ vec3 c = (texture2D(t, vUv + uTexel * vec2(-1., -1.)).rgb + texture2D(t, vUv + uTexel * vec2(1., -1.)).rgb + texture2D(t, vUv + uTexel * vec2(-1., 1.)).rgb + texture2D(t, vUv + uTexel * vec2(1., 1.)).rgb) * .25;
          float l = max(max(c.r, c.g), c.b); float k = clamp(l - uThr + .5, 0., 1.); k = k * k * .5 / max(l, 1e-4); gl_FragColor = vec4(c * max(k, (l - uThr) / max(l, 1e-4)), 1.); }` });
    this.mDown = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, uTexel: { value: new THREE.Vector2() } }, vertexShader: VS,
      fragmentShader: `uniform sampler2D t; uniform vec2 uTexel; varying vec2 vUv;
        void main(){ vec3 s = texture2D(t, vUv).rgb * 4.; s += texture2D(t, vUv - uTexel).rgb; s += texture2D(t, vUv + uTexel).rgb; s += texture2D(t, vUv + vec2(uTexel.x, -uTexel.y)).rgb; s += texture2D(t, vUv - vec2(uTexel.x, -uTexel.y)).rgb; gl_FragColor = vec4(s / 8., 1.); }` });
    this.mUp = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() } }, vertexShader: VS,
      fragmentShader: `uniform sampler2D t, tAdd; uniform vec2 uTexel; varying vec2 vUv;
        void main(){ vec2 o = uTexel; vec3 s = texture2D(t, vUv + vec2(-o.x * 2., 0.)).rgb + texture2D(t, vUv + vec2(o.x * 2., 0.)).rgb + texture2D(t, vUv + vec2(0., -o.y * 2.)).rgb + texture2D(t, vUv + vec2(0., o.y * 2.)).rgb;
          s += (texture2D(t, vUv + vec2(-o.x, o.y)).rgb + texture2D(t, vUv + vec2(o.x, o.y)).rgb + texture2D(t, vUv + vec2(-o.x, -o.y)).rgb + texture2D(t, vUv + vec2(o.x, -o.y)).rgb) * 2.;
          gl_FragColor = vec4(s / 12. + texture2D(tAdd, vUv).rgb, 1.); }` });
    // ---- 合成 ----
    this.mComp = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { ...depthU, tScene: { value: this.rtScene.texture }, tVol: { value: this.rtVol.texture }, tDof: { value: this.rtDof.texture }, tBloom: { value: null },
        uHalfTexel: { value: new THREE.Vector2() }, uFocus: { value: 2.8 }, uAperture: { value: 2.6 }, uMaxR: { value: 10 }, uExposure: { value: 1 }, uBloom: { value: 0.09 },
        uDofOn: { value: 1 }, uVolOn: { value: 1 }, uTime: { value: 0 }, uVig: { value: 0.28 }, uGrain: { value: 0.03 }, uCA: { value: 0.0018 }, uAspect: { value: 1 } },
      vertexShader: VS,
      fragmentShader: /* glsl */`
        #include <packing>
        uniform sampler2D tDepth, tScene, tVol, tDof, tBloom; uniform vec2 uHalfTexel;
        uniform float uNear, uFar, uFocus, uAperture, uMaxR, uExposure, uBloom, uDofOn, uVolOn, uTime, uVig, uGrain, uCA, uAspect; varying vec2 vUv;
        ${AGX}
        ${cocFn}
        float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        void main(){
          float d = -perspectiveDepthToViewZ(texture2D(tDepth, vUv).r, uNear, uFar);
          vec2 dc = vUv - .5;
          vec3 c = vec3(texture2D(tScene, vUv - dc * uCA).r, texture2D(tScene, vUv).g, texture2D(tScene, vUv + dc * uCA).b);   // 镜头边缘极轻的色散
          // 体积光按深度相近程度加权放大，光柱不会糊到菌盖轮廓外面
          vec3 vol = vec3(0.); float ws = 0.;
          for (int i = 0; i < 4; i++) {
            vec2 o = vec2(i == 1 || i == 3 ? 1. : -1., i >= 2 ? 1. : -1.) * .5 * uHalfTexel;
            vec4 s = texture2D(tVol, vUv + o); float w = 1. / (.02 + abs(s.a - d) / max(d, .05));
            vol += s.rgb * w; ws += w;
          }
          c += vol / ws * uVolOn;
          float coc = cocOf(d) * uMaxR;
          c = mix(c, texture2D(tDof, vUv).rgb, smoothstep(.5, 2., coc) * uDofOn);
          #ifdef FINAL
          c += texture2D(tBloom, vUv).rgb * uBloom;
          c = agx(c * uExposure);
          float vg = length(dc * vec2(uAspect, 1.));
          c *= mix(1. - uVig, 1., 1. - smoothstep(.35, 1.1, vg));
          c = toSRGB(c);
          c += (h(gl_FragCoord.xy + fract(uTime) * 917.) - .5) * uGrain;
          #endif
          gl_FragColor = vec4(c, 1.);
        }`,
    });
    // 合成拆成两半：HDR 合成（进 TAA）和最终显示（色调映射、辉光、暗角）
    this.mCombine = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: this.mComp.uniforms, vertexShader: this.mComp.vertexShader, fragmentShader: this.mComp.fragmentShader });
    this.mComp.defines = { FINAL: "" };
    this.mFinal = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { t: { value: null }, tBloom: { value: null }, uBloom: { value: 0.09 }, uExposure: { value: 1 }, uTime: { value: 0 }, uVig: { value: 0.28 }, uGrain: { value: 0.03 }, uAspect: { value: 1 } },
      vertexShader: VS,
      fragmentShader: /* glsl */`
        uniform sampler2D t, tBloom; uniform float uBloom, uExposure, uTime, uVig, uGrain, uAspect; varying vec2 vUv;
        ${AGX}
        float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        void main(){
          vec3 c = texture2D(t, vUv).rgb + texture2D(tBloom, vUv).rgb * uBloom;
          c = agx(c * uExposure);
          vec2 dc = vUv - .5;
          c *= mix(1. - uVig, 1., 1. - smoothstep(.35, 1.1, length(dc * vec2(uAspect, 1.))));
          c = toSRGB(c) + (h(gl_FragCoord.xy + fract(uTime) * 917.) - .5) * uGrain;
          gl_FragColor = vec4(c, 1.);
        }`,
    });
    // TAA：用深度把这一帧的像素投回上一帧的位置取历史，历史颜色钳制在当前邻域范围内（防拖影），再按 10% 混入新帧
    this.mTAA = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { tCur: { value: this.rtCur.texture }, tHist: { value: null }, tDepth: { value: this.rtScene.depthTexture }, uInvVP: { value: this.invVP }, uPrevVP: { value: this.prevVP },
        uTexel: { value: new THREE.Vector2() }, uBlend: { value: 0.1 }, uValid: { value: 0 } },
      vertexShader: VS,
      fragmentShader: /* glsl */`
        uniform sampler2D tCur, tHist, tDepth; uniform mat4 uInvVP, uPrevVP; uniform vec2 uTexel; uniform float uBlend, uValid; varying vec2 vUv;
        vec3 tm(vec3 c){ return c / (1. + max(max(c.r, c.g), c.b)); }          // 在压缩空间里混合，高光不闪
        vec3 itm(vec3 c){ return c / max(1e-4, 1. - max(max(c.r, c.g), c.b)); }
        void main(){
          vec3 c = tm(texture2D(tCur, vUv).rgb);
          vec3 mn = c, mx = c;
          for (int i = 0; i < 8; i++) {
            vec2 o = vec2(i < 3 ? -1. : i < 5 ? 0. : 1., i == 0 || i == 3 || i == 5 ? -1. : i == 1 || i == 6 ? 0. : 1.);
            if (i == 4) o = vec2(0., 1.);
            vec3 s = tm(texture2D(tCur, vUv + o * uTexel).rgb); mn = min(mn, s); mx = max(mx, s);
          }
          float d = texture2D(tDepth, vUv).r;
          vec4 w = uInvVP * vec4(vUv * 2. - 1., d * 2. - 1., 1.); w /= w.w;
          vec4 pp = uPrevVP * w; vec2 puv = pp.xy / pp.w * .5 + .5;
          float inside = step(0., puv.x) * step(puv.x, 1.) * step(0., puv.y) * step(puv.y, 1.);
          vec3 hcol = clamp(tm(texture2D(tHist, puv).rgb), mn, mx);
          float a = mix(1., uBlend, uValid * inside);
          gl_FragColor = vec4(itm(mix(hcol, c, a)), 1.);
        }`,
    });
    this.mFxaa = new THREE.ShaderMaterial({ ...FXAAShader, uniforms: THREE.UniformsUtils.clone(FXAAShader.uniforms), depthTest: false, depthWrite: false });
    this.size = new THREE.Vector2();
  }

  setSize(w, h, dpr) {
    const W = Math.max(2, Math.floor(w * dpr)), H = Math.max(2, Math.floor(h * dpr));
    this.size.set(W, H);
    this.rtScene.setSize(W, H); this.rtLDR.setSize(W, H); this.rtCur.setSize(W, H); this.rtHist.forEach(rt => rt.setSize(W, H)); this.histValid = 0;
    const hw = Math.ceil(W / 2), hh = Math.ceil(H / 2);
    [this.rtOpaque, this.rtVol, this.rtHalf, this.rtDof].forEach(rt => rt.setSize(hw, hh));
    this.down.forEach((rt, i) => rt.setSize(Math.max(1, W >> (i + 2)), Math.max(1, H >> (i + 2))));
    this.up.forEach((rt, i) => rt.setSize(Math.max(1, W >> (i + 2)), Math.max(1, H >> (i + 2))));
    this.mDof.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.mComp.uniforms.uHalfTexel.value.set(1 / hw, 1 / hh);
    this.mComp.uniforms.uAspect.value = W / H; this.mFinal.uniforms.uAspect.value = W / H; this.mTAA.uniforms.uTexel.value.set(1 / W, 1 / H);
    this.mFxaa.uniforms.resolution.value.set(1 / W, 1 / H);
    // 最大弥散圆按画面高度定，手机和电脑上看起来虚化程度一致（单位：半分辨率像素）
    this.maxR = Math.max(3, this.p.maxBlur * hh);
  }

  blit(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.qScene, this.qCam); }

  resetHistory() { this.histValid = 0; }

  // Halton(2,3) 亚像素抖动序列
  static halton(i, b) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }

  // 场景分三层画：0 不透明（含背景）→ 复制一份给露珠 → 1 露珠 → 2 孢子（加色）
  render(time) {
    const r = this.r, cam = this.camera, p = this.p, W = this.size.x, H = this.size.y;
    this.frame++;
    // 当前帧（未抖动）的视图投影矩阵：TAA 重投影用
    cam.updateMatrixWorld();
    this.curVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.invVP.copy(this.curVP).invert();
    // 亚像素抖动：只在画场景时加到投影矩阵上
    let jx = 0, jy = 0;
    if (p.taa) {
      const k = (this.frame % 8) + 1;
      jx = (Post.halton(k, 2) - 0.5) * 2 / W; jy = (Post.halton(k, 3) - 0.5) * 2 / H;
      cam.projectionMatrix.elements[8] += jx; cam.projectionMatrix.elements[9] += jy;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    const auto = r.autoClear;
    cam.layers.set(0);
    r.setRenderTarget(this.rtScene); r.render(this.scene, cam);
    this.mCopy.uniforms.t.value = this.rtScene.texture; this.blit(this.mCopy, this.rtOpaque);
    r.autoClear = false; const su = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rtScene);
    cam.layers.set(1); r.render(this.scene, cam);
    cam.layers.set(2); r.render(this.scene, cam);
    cam.layers.set(0); r.autoClear = auto; r.shadowMap.autoUpdate = su;

    // 体积光（用抖动后的投影矩阵重建视线，和深度完全对应）
    const V = this.mVol.uniforms;
    if (p.volOn) {
      V.uProjInv.value.copy(cam.projectionMatrixInverse); V.uCamWorld.value.copy(cam.matrixWorld); V.uCamPos.value.setFromMatrixPosition(cam.matrixWorld);
      V.uSteps.value = p.volSteps; V.uMaxDist.value = p.volMax; V.uDensity.value = shared.uFogDensity.value * 2.6; V.uK.value = p.vol;
      V.uNear.value = cam.near; V.uFar.value = cam.far; V.uFrame.value = p.taa ? this.frame % 64 : 0;
      this.blit(this.mVol, this.rtVol);
    }
    if (p.taa) { cam.projectionMatrix.elements[8] -= jx; cam.projectionMatrix.elements[9] -= jy; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); }
    // 景深
    const Hh = this.mHalf.uniforms;
    Hh.uFocus.value = p.focus; Hh.uAperture.value = p.aperture; Hh.uVolOn.value = p.volOn ? 1 : 0; Hh.uNear.value = cam.near; Hh.uFar.value = cam.far;
    this.blit(this.mHalf, this.rtHalf);
    let blurTex = this.rtHalf.texture;
    if (p.dofOn && p.dofN > 0) {
      const D = this.mDof.uniforms; D.uMaxR.value = this.maxR; D.uN.value = p.dofN; D.uRot.value = p.taa ? (this.frame % 16) * 0.3927 : 0;
      this.blit(this.mDof, this.rtDof); blurTex = this.rtDof.texture;
    }
    // 辉光
    if (p.bloomOn) {
      const texel = rt => new THREE.Vector2(1 / rt.width, 1 / rt.height);
      this.mPre.uniforms.t.value = blurTex; this.mPre.uniforms.uTexel.value.copy(texel(this.rtHalf)).multiplyScalar(0.5); this.blit(this.mPre, this.down[0]);
      for (let i = 1; i < 4; i++) { this.mDown.uniforms.t.value = this.down[i - 1].texture; this.mDown.uniforms.uTexel.value.copy(texel(this.down[i - 1])).multiplyScalar(0.5); this.blit(this.mDown, this.down[i]); }
      let src = this.down[3];
      for (let i = 2; i >= 0; i--) { this.mUp.uniforms.t.value = src.texture; this.mUp.uniforms.tAdd.value = this.down[i].texture; this.mUp.uniforms.uTexel.value.copy(texel(src)).multiplyScalar(0.5); this.blit(this.mUp, this.up[i]); src = this.up[i]; }
    }
    const C = this.mComp.uniforms;
    C.tDof.value = blurTex; C.tBloom.value = this.up[0].texture; C.uBloom.value = p.bloomOn ? p.bloom : 0;
    C.uFocus.value = p.focus; C.uAperture.value = p.aperture; C.uMaxR.value = this.maxR; C.uExposure.value = p.exposure;
    C.uDofOn.value = p.dofOn && p.dofN > 0 ? 1 : 0; C.uVolOn.value = p.volOn ? 1 : 0; C.uTime.value = time;
    C.uVig.value = p.vig; C.uGrain.value = p.grain; C.uCA.value = p.ca; C.uNear.value = cam.near; C.uFar.value = cam.far;
    if (p.taa) {
      this.blit(this.mCombine, this.rtCur);
      const read = this.rtHist[this.frame & 1], write = this.rtHist[(this.frame + 1) & 1];
      const T = this.mTAA.uniforms; T.tHist.value = read.texture; T.uValid.value = this.histValid;
      this.blit(this.mTAA, write);
      this.histValid = 1;
      const F = this.mFinal.uniforms;
      F.t.value = write.texture; F.tBloom.value = this.up[0].texture; F.uBloom.value = p.bloomOn ? p.bloom : 0; F.uExposure.value = p.exposure;
      F.uTime.value = time; F.uVig.value = p.vig; F.uGrain.value = p.grain;
      this.blit(this.mFinal, null);
    } else if (p.fxaa) { this.blit(this.mComp, this.rtLDR); this.mFxaa.uniforms.tDiffuse.value = this.rtLDR.texture; this.blit(this.mFxaa, null); }
    else this.blit(this.mComp, null);
    this.prevVP.copy(this.curVP);
  }
}
