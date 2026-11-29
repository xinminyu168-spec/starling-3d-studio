// P14 SporeEmitter + P15 SporeTransport：孢子从成熟菌菇的菌褶下方放出，在统一流场里漂移、缓慢沉降，落地或到期就回收。
// 状态（位置、年龄、速度、寿命）放在两张浮点纹理里，在 GPU 上迭代：固定步长 1/60 s，每帧最多 4 个子步，30/60 fps 下轨迹一致。
import * as THREE from "three";
import { GPUComputationRenderer } from "three/addons/misc/GPUComputationRenderer.js";
import { shared, GLSL_SHADOW } from "./materials.js";
import { GLSL_NOISE, GLSL_CURL, rngOf, lerp } from "./noise.js";
import { SPECIES } from "./fungi.js";

export const STEP = 1 / 60;

export class Spores {
  constructor(renderer, cfg, fungi, bank, heightTex) {
    this.cfg = cfg; this.renderer = renderer;
    const S = cfg.spores.high, N = S * S;
    this.size = S; this.count = N;
    // 发射点：长菌褶的物种，菌盖下方中间一圈；w = 开始放孢子的时刻（成熟后）
    const emit = fungi.filter(f => ["amber", "glow", "parasol", "inkcap", "chanterelle"].includes(f.species) && Math.hypot(f.x - 0.1, f.z - 1.2) < 9)
      .sort((a, b) => Math.hypot(a.x - 0.1, a.z - 1.6) - Math.hypot(b.x - 0.1, b.z - 1.6)).slice(0, 256);
    const E = emit.length || 1;
    const ed = new Float32Array(E * 4);
    emit.forEach((f, i) => {
      const tip = bank[f.species].tip.clone().applyMatrix4(f.matrix);
      ed.set([tip.x, tip.y - SPECIES[f.species].R * f.s * 0.25, tip.z, f.birth + f.dur * 0.9], i * 4);
    });
    this.emitters = emit;
    const emitTex = new THREE.DataTexture(ed, E, 1, THREE.RGBAFormat, THREE.FloatType); emitTex.needsUpdate = true;
    const gpu = new GPUComputationRenderer(S, S, renderer);
    const p0 = gpu.createTexture(), v0 = gpu.createTexture(), r = rngOf(cfg.seed + 990);
    const [l0, l1] = cfg.spores.life;
    for (let i = 0; i < N; i++) {
      const e = Math.floor(r() * E) * 4;
      // 开场就是「已经飘了一阵」的状态：沿基础风向散开，年龄随机
      const age = r() * l1, life = lerp(l0, l1, r());
      p0.image.data.set([ed[e] + cfg.flow.base[0] * age + (r() - 0.5) * 0.6, ed[e + 1] - r() * 0.3, ed[e + 2] + cfg.flow.base[2] * age + (r() - 0.5) * 0.6, age], i * 4);
      v0.image.data.set([(r() - 0.5) * 0.04, -0.01, (r() - 0.5) * 0.04, life], i * 4);
    }
    const F = cfg.flow;
    const common = /* glsl */`
      uniform float uDt, uTime, uGrowT, uEmitN, uLife0, uLife1; uniform sampler2D tEmit, tHeight; uniform vec4 uHB;
      ${GLSL_NOISE}
      float ground(vec2 xz){ return texture2D(tHeight, (xz - uHB.xy) / uHB.zw).r; }`;
    this.vVel = gpu.addVariable("tVel", /* glsl */`
      ${common}
      ${GLSL_CURL}
      uniform vec3 uBase; uniform float uVortex, uNoise, uMax, uTau, uSettle;
      void main(){
        vec2 uv = gl_FragCoord.xy / resolution.xy;
        vec4 P = texture2D(tPos, uv), V = texture2D(tVel, uv);
        if (P.w >= V.w) { gl_FragColor = V; return; }            // 已死亡或在等待：速度不变
        if (P.w < 1e-6) {                                        // 刚重生（位置那一步把年龄置 0）：给一个很小的初速度和新的寿命
          float h = hash12(uv * 731. + uTime);
          gl_FragColor = vec4((hash12(uv + uTime) - .5) * .04, -.015 - h * .02, (hash12(uv * 3.1 + uTime) - .5) * .04, mix(uLife0, uLife1, h));
          return;
        }
        // 统一流场 U(p,t) = 基础风 + 低频旋涡 + 旋度噪声，限制最大风速（P15 步骤 01）
        vec3 p = P.xyz;
        vec3 U = uBase + uVortex * vec3(sin(p.z * .7 + uTime * .13), .25 * sin(p.x * 1.3 + uTime * .2), -sin(p.x * .7 - uTime * .11))
               + uNoise * curl3(p * 1.4 + vec3(0., uTime * .03, uTime * .05));
        float sp = length(U); if (sp > uMax) U *= uMax / sp;
        float k = 1. - exp(-uDt / uTau);
        vec3 v = V.xyz + (U - V.xyz) * k;
        v.y -= uSettle * k;                                       // 缓慢沉降
        gl_FragColor = vec4(v, V.w);
      }`, v0);
    this.vPos = gpu.addVariable("tPos", /* glsl */`
      ${common}
      void main(){
        vec2 uv = gl_FragCoord.xy / resolution.xy;
        vec4 P = texture2D(tPos, uv), V = texture2D(tVel, uv);
        float age = P.w + uDt;
        if (P.w >= V.w) {                                         // 到期：从一个已成熟的菌菇下方重生
          float idx = floor(hash12(uv * 913. + fract(uTime) * 71.) * uEmitN);
          vec4 e = texture2D(tEmit, vec2((idx + .5) / uEmitN, .5));
          if (uGrowT < e.w) { gl_FragColor = vec4(P.xyz, V.w + 1.); return; }   // 还没成熟：继续等待
          vec3 j = (vec3(hash12(uv * 17.3 + uTime), hash12(uv * 5.9 + uTime), hash12(uv * 29.1 + uTime)) - .5) * vec3(.05, .01, .05);
          gl_FragColor = vec4(e.xyz + j, 0.); return;
        }
        vec3 p = P.xyz + V.xyz * uDt;
        if (p.y < ground(p.xz) + .002) age = V.w;                 // 落地回收，不会穿地后无限下落
        gl_FragColor = vec4(p, age);
      }`, p0);
    gpu.setVariableDependencies(this.vVel, [this.vPos, this.vVel]);
    gpu.setVariableDependencies(this.vPos, [this.vPos, this.vVel]);
    for (const v of [this.vVel, this.vPos]) Object.assign(v.material.uniforms, {
      uDt: { value: STEP }, uTime: { value: 0 }, uGrowT: { value: 1e4 }, uEmitN: { value: E }, uLife0: { value: l0 }, uLife1: { value: l1 },
      tEmit: { value: emitTex }, tHeight: { value: heightTex }, uHB: { value: heightTex.userData.bounds },
      uBase: { value: new THREE.Vector3(...F.base) }, uVortex: { value: F.vortex }, uNoise: { value: F.noise }, uMax: { value: F.maxSpeed }, uTau: { value: F.tau }, uSettle: { value: F.settle } });
    const err = gpu.init();
    if (err) throw new Error(`孢子模拟初始化失败：${err}`);
    this.gpu = gpu; this.acc = 0; this.simTime = 0;

    // 画：每个顶点按 aRef 去状态纹理里取位置；在光柱里（阴影贴图判断）更亮
    const ref = new Float32Array(N * 2), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) { ref[i * 2] = ((i % S) + 0.5) / S; ref[i * 2 + 1] = (Math.floor(i / S) + 0.5) / S; seed[i] = r(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute("aRef", new THREE.BufferAttribute(ref, 2));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ...shared, tPos: { value: null }, tVel: { value: null }, uViewH: { value: 800 }, uPx: { value: 1 } },
      vertexShader: /* glsl */`
        #include <packing>
        uniform sampler2D tPos, tVel; uniform float uViewH, uPx, uNight, uFogDensity;
        uniform vec3 uSunColor, uSunDir; attribute vec2 aRef; attribute float aSeed;
        varying float vA; varying vec3 vC;
        ${GLSL_SHADOW}
        void main(){
          vec4 P = texture2D(tPos, aRef), V = texture2D(tVel, aRef);
          float life = V.w, t = P.w / max(life, .01);
          vec4 mv = viewMatrix * vec4(P.xyz, 1.);
          gl_Position = projectionMatrix * mv;
          float size = mix(.0012, .0034, aSeed);
          gl_PointSize = clamp(size * projectionMatrix[1][1] * .5 * uViewH / -mv.z, 1.2 * uPx, 9. * uPx);
          float lit = sunShadow(P.xyz) * canopyGap(P.xyz, uSunDir);
          float phase = .35 + 1.6 * pow(max(dot(normalize(P.xyz - cameraPosition), uSunDir), 0.), 4.);   // 逆光时最亮
          float alive = step(t, 1.) * smoothstep(0., .08, t) * (1. - smoothstep(.8, 1., t));
          float dist = -mv.z;
          vA = alive * (1. - smoothstep(4., 9., dist)) * smoothstep(.05, .2, dist);
          vC = uSunColor * vec3(1., .94, .82) * (lit * phase * 1.6 + .05) + uNight * vec3(.2, .7, .4) * .25 * aSeed;
          // 点尺寸被限制在最小值时，用亮度补偿面积，远处的孢子不会显得一样大一样亮
          vA *= min(1., pow(size * projectionMatrix[1][1] * .5 * uViewH / dist / (1.2 * uPx), 2.) + .25);
        }`,
      fragmentShader: /* glsl */`
        varying float vA; varying vec3 vC;
        void main(){ vec2 d = gl_PointCoord - .5; float r = length(d); if (r > .5) discard;
          gl_FragColor = vec4(vC * vA * (1. - smoothstep(.1, .5, r)), 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.points.frustumCulled = false; this.points.layers.set(2);
  }

  setDrawCount(n) { this.points.geometry.setDrawRange(0, Math.min(n, this.count)); }

  // 固定步长推进：dt 来自模拟时钟（已含暂停和速度倍率）
  update(dt, growT) {
    this.acc += dt;
    let n = 0;
    while (this.acc >= STEP && n < 4) {
      this.simTime += STEP;
      for (const v of [this.vVel, this.vPos]) { v.material.uniforms.uTime.value = this.simTime; v.material.uniforms.uGrowT.value = growT; }
      this.gpu.compute(); this.acc -= STEP; n++;
    }
    if (this.acc > STEP * 4) this.acc = STEP * 4;                // 超过 4 个子步的积压直接丢掉，不追帧
    const u = this.points.material.uniforms;
    u.tPos.value = this.gpu.getCurrentRenderTarget(this.vPos).texture;
    u.tVel.value = this.gpu.getCurrentRenderTarget(this.vVel).texture;
    return n;
  }

  // P15 验收用：读回前 n 个孢子的位置
  readPositions(n = 64) {
    const rt = this.gpu.getCurrentRenderTarget(this.vPos), buf = new Float32Array(this.size * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, this.size, 1, buf);
    return Array.from(buf.slice(0, n * 4));
  }
}
