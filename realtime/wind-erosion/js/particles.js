// P08 GranularMotion（滚动 / 跃移 / 悬浮）+ P13 低空流沙 + P09 ErosionEvent（局部风蚀脱粒）
import * as THREE from "three";
import { rngOf, lerp } from "./noise.js";
import { shared } from "./materials.js";
import { GLSL_NOISE } from "./noise.js";
import { GLSL_GUST } from "./wind.js";
import { gustFactor } from "./wind-travel.mjs";

const AERIAL = /* glsl */`
vec3 aerial(vec3 col, vec3 wp){ vec3 v = wp - cameraPosition; float d = length(v);
  float f = 1. - exp(-d * uFogDensity * exp(-max(wp.y,0.)*uFogHeight)); float s = pow(max(dot(normalize(v), uSunDir), 0.), 8.);
  return mix(col, mix(uFogColor, uFogSun, s*.7), f); }`;

// ---------------- 颗粒三种运动：全部在顶点着色器里用解析轨迹算，不做逐粒物理 ----------------
export function makeGrains(count, heightTex, cfg) {
  const r = rngOf(cfg.seed + 707);
  const seed = new Float32Array(count * 4), cls = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seed.set([r(), r(), r(), r()], i * 4);
    const u = r(); cls[i] = u < 0.25 ? 0 : u < 0.7 ? 1 : 2;           // 滚动 25% / 跃移 45% / 悬浮 30%
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  g.setAttribute("aClass", new THREE.BufferAttribute(cls, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ...shared, uHeight: { value: heightTex }, uHBounds: { value: heightTex.userData.bounds },
      uCenter: { value: new THREE.Vector2() }, uWin: { value: 70 }, uPx: { value: 1 }, uViewH: { value: 400 }, uGustPeriod: { value: cfg.wind.gustPeriod }, uGustAmp: { value: cfg.wind.gust },
      uWindDistance: { value: 0 }, uSeedTravel: { value: 50 * cfg.wind.speed * gustFactor(0, cfg.wind.gustPeriod, cfg.wind.gust) } },
    vertexShader: /* glsl */`
      uniform float uTime, uWindSpeed, uPx, uWin, uGustPeriod, uGustAmp, uViewH, uWindDistance, uSeedTravel; uniform vec2 uWindDir, uCenter;
      uniform sampler2D uHeight; uniform vec4 uHBounds;
      attribute vec4 aSeed; attribute float aClass;
      varying float vA; varying vec3 vW; varying float vCls;
      ${GLSL_GUST}
      float ground(vec2 xz){ return texture2D(uHeight, (xz - uHBounds.xy)/uHBounds.zw).r; }
      void main(){
        vec2 wd = normalize(uWindDir);
        float spd = uWindSpeed * gustAt(uTime, uGustPeriod, uGustAmp);
        float t = uTime + aSeed.w*50.;
        // 随机初相只改变起点，不把过去的路程乘上此刻的阵风速度。
        float travel = uWindDistance + aSeed.w*uSeedTravel;
        float along, y0, lift = 0.;
        if(aClass < .5){                       // 滚动：贴地，速度最慢
          along = travel * .05 * (.5 + aSeed.z);
        } else if(aClass < 1.5){               // 跃移：抛物线跳跃，落地后再起跳
          float baseH = mix(.02, .3, aSeed.z);                       // P08 基准起跳高度（8 m/s）
          float H = baseH * clamp(spd/8., .3, 1.6);                    // 阵风只改变跳跃幅度
          // 固定每粒沙的基准飞行周期（视觉放慢 2.2 倍）。
          // 用当前 H 计算 T 会把整个历史时间重新除以瞬时周期，随场景年龄产生高频闪烁。
          float T = 2.*sqrt(2.*baseH/9.81) * 2.2;
          float f = fract(t/T);
          lift = 4.*H*f*(1.-f);
          along = travel * .32;
        } else {                               // 悬浮：细沙跟着风飘，带一点上下起伏
          along = travel * .85;
          lift = mix(.4, 7., aSeed.z*aSeed.z) + .6*sin(t*.7 + aSeed.x*20.);
        }
        vec2 base = (aSeed.xy - .5) * uWin;
        // 以镜头为中心的移动窗口：粒子在窗口里循环，永远围在观察者周围
        vec2 rel = mod(base + wd*along - uCenter + uWin*.5, uWin) - uWin*.5;
        vec2 xz = uCenter + rel;
        float gy = ground(xz);
        vec3 p = vec3(xz.x, gy + .02 + lift, xz.y);
        vec4 mv = viewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * mv;
        float size = aClass < 1.5 ? mix(.012, .03, aSeed.z) : mix(.008, .02, aSeed.y);
        gl_PointSize = clamp(size * projectionMatrix[1][1] * uViewH / -mv.z, 0., 4.*uPx);   // 世界尺寸 → 屏幕像素
        float edge = 1. - smoothstep(.36, .5, max(abs(rel.x), abs(rel.y))/uWin);
        vA = edge * smoothstep(.5, 3., -mv.z) * (aClass > 1.5 ? .45 : .9) * (1. - smoothstep(20., 60., -mv.z));
        vW = p; vCls = aClass;
      }`,
    fragmentShader: /* glsl */`
      uniform float uFogDensity, uFogHeight; uniform vec3 uSunDir, uSunColor, uFogColor, uFogSun;
      varying float vA; varying vec3 vW; varying float vCls;
      ${AERIAL}
      void main(){ vec2 d = gl_PointCoord - .5; float r = length(d); if(r > .5) discard;
        vec3 c = pow(vec3(.86,.70,.50), vec3(2.2)) * (.35 + .75*uSunColor);
        gl_FragColor = vec4(aerial(c, vW), vA * (1. - smoothstep(.2, .5, r)));
          #include <tonemapping_fragment>
          #include <colorspace_fragment> }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  return pts;
}

// ---------------- P13 低空流沙：贴地两层薄带，沿风向流动，透明度随高度下降 ----------------
export function makeDustSheets(heightTex) {
  const group = new THREE.Group();
  const geo = new THREE.PlaneGeometry(80, 80, 72, 72); geo.rotateX(-Math.PI / 2);
  [[0.06, 1.0, 0.42], [0.32, 1.35, 0.22]].forEach(([off, spd, alpha], i) => {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...shared, uHeight: { value: heightTex }, uHBounds: { value: heightTex.userData.bounds }, uCenter: { value: new THREE.Vector2() },
        uOff: { value: off }, uSpd: { value: spd }, uAlpha: { value: alpha }, uSeed: { value: i * 17.3 } },
      vertexShader: /* glsl */`
        uniform sampler2D uHeight; uniform vec4 uHBounds; uniform vec2 uCenter; uniform float uOff;
        varying vec3 vW; varying vec2 vL;
        void main(){ vec2 xz = uCenter + position.xz; float gy = texture2D(uHeight, (xz - uHBounds.xy)/uHBounds.zw).r;
          vW = vec3(xz.x, gy + uOff, xz.y); vL = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
      fragmentShader: /* glsl */`
        uniform float uTime, uWindSpeed, uWindDist, uSpd, uAlpha, uSeed, uFogDensity, uFogHeight, uGust; uniform vec2 uWindDir;
        uniform vec3 uSunDir, uSunColor, uFogColor, uFogSun;
        varying vec3 vW; varying vec2 vL;
        ${GLSL_NOISE}
        ${AERIAL}
        void main(){
          vec2 wd = normalize(uWindDir), sd = vec2(-wd.y, wd.x);
          vec2 q = vec2(dot(vW.xz, wd), dot(vW.xz, sd));
          q.x -= uWindDist * uSpd;                             // 沿风向流动
          float n = fbm2(vec2(q.x*.08, q.y*.6) + uSeed);           // 沿风向拉长 → 一条条流沙
          float streak = smoothstep(.48, .78, n) * (.6 + .4*vnoise2(vec2(q.x*.5, q.y*3.)));
          float edge = 1. - smoothstep(25., 40., length(vL));
          float a = streak * edge * uAlpha * clamp(uGust*uWindSpeed/8., .4, 1.4);
          vec3 c = pow(vec3(.88,.72,.52), vec3(2.2)) * (.45 + .7*uSunColor);
          gl_FragColor = vec4(aerial(c, vW), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 2; group.add(m);
  });
  return group;
}

// ---------------- P09 ErosionEvent：岩柱迎风面局部脱粒（CPU 小粒子池，最多 100 粒） ----------------
export class ErosionEvents {
  constructor(cfg, dunes, wind, pillars, debrisGeo, material) {
    this.cfg = cfg; this.dunes = dunes; this.wind = wind; this.pillars = pillars;
    this.r = rngOf(cfg.seed + 808);
    this.max = cfg.erosionEvent.maxActive;
    this.pool = Array.from({ length: this.max }, () => ({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, s: 0, rot: new THREE.Euler(), spin: new THREE.Vector3() }));
    this.mesh = new THREE.InstancedMesh(debrisGeo, material, this.max);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false; this.mesh.count = 0;
    // 扬尘团：每次脱粒同时喷出一小团沙尘，随风散开 —— 远处看不见几厘米的碎屑，但看得见这团尘
    this.puffMax = 48; this.puffs = Array.from({ length: this.puffMax }, () => ({ age: 1e9, life: 1, p: new THREE.Vector3(), v: new THREE.Vector3(), s: 1 }));
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.puffMax * 3), 3));
    pg.setAttribute("aPuff", new THREE.BufferAttribute(new Float32Array(this.puffMax * 3), 3));   // 年龄比例、尺寸、随机数
    this.puffMesh = new THREE.Points(pg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...shared, uViewH: { value: 800 } },
      vertexShader: /* glsl */`
        uniform float uViewH; attribute vec3 aPuff; varying float vA; varying vec3 vW; varying float vR;
        void main(){ vec4 mv = viewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv;
          float k = aPuff.x; float size = aPuff.y * (1. + 2.2*k);
          gl_PointSize = clamp(size * projectionMatrix[1][1] * .5 * uViewH / -mv.z, 0., 260.);
          vA = k < 1. ? (1. - smoothstep(.0, 1., k)) * smoothstep(.0, .08, k) * .4 : 0.; vW = position; vR = aPuff.z; }`,
      fragmentShader: /* glsl */`
        uniform float uFogDensity, uFogHeight; uniform vec3 uSunDir, uSunColor, uFogColor, uFogSun;
        varying float vA; varying vec3 vW; varying float vR;
        ${AERIAL}
        void main(){ vec2 d = gl_PointCoord - .5; float r = length(d); if(r > .5 || vA <= 0.) discard;
          float lump = .75 + .25*sin(atan(d.y, d.x)*5. + vR*30.);                       // 边缘不规则，不像一个圆片
          float a = vA * (1. - smoothstep(.12, .5*lump, r));
          vec3 c = pow(vec3(.84,.66,.46), vec3(2.2)) * (.4 + .75*uSunColor);
          gl_FragColor = vec4(aerial(c, vW), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment> }`,
    }));
    this.puffMesh.frustumCulled = false; this.puffMesh.renderOrder = 3;
    this.next = 2; this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.sv = new THREE.Vector3(); this.tmp = new THREE.Vector3();
    this.lastSource = null;
  }
  // 依据风速和暴露面选锚点：镜头附近、迎风面、中上部（软层）
  spawn(t, camPos, camDir) {
    // 选镜头前方、最近的几根岩柱之一：事件要发生在看得见的地方
    const cand = this.pillars.filter(p => p.cls < 3).map(p => {
      const dx = p.x - camPos.x, dz = p.z - camPos.z, d = Math.hypot(dx, dz);
      const front = camDir ? (dx * camDir.x + dz * camDir.z) / Math.max(d, 1e-3) : 1;
      return { p, d, front };
    }).filter(c => c.d > 6 && c.d < 40 && c.front > 0.8).sort((a, b) => a.d - b.d).slice(0, 6);
    if (!cand.length) return;
    const P = cand[Math.floor(this.r() * cand.length)].p;
    const yRel = lerp(0.3, 0.85, this.r());
    const ang = Math.atan2(-this.wind.dir.y, -this.wind.dir.x) + (this.r() - 0.5) * 1.2;   // 迎风一侧
    const ax = P.x + Math.cos(ang) * P.R * 0.95, az = P.z + Math.sin(ang) * P.R * 0.95, ay = P.y + P.H * yRel;
    const n = Math.floor(lerp(this.cfg.erosionEvent.burst[0], this.cfg.erosionEvent.burst[1], this.r()));
    let made = 0;
    for (const g of this.pool) {
      if (g.alive || made >= n) continue;
      g.alive = true; made++;
      g.p.set(ax, ay, az).add(this.tmp.set((this.r() - 0.5) * 0.6, (this.r() - 0.5) * 0.8, (this.r() - 0.5) * 0.6));
      g.v.set(Math.cos(ang) * lerp(0.2, 1.2, this.r()), lerp(-0.2, 0.8, this.r()), Math.sin(ang) * lerp(0.2, 1.2, this.r()));
      g.life = lerp(3, 6, this.r()); g.s = lerp(0.03, 0.11, this.r());
      g.rot.set(this.r() * 6, this.r() * 6, this.r() * 6); g.spin.set(this.r() * 8 - 4, this.r() * 8 - 4, this.r() * 8 - 4);
    }
    let pm = 0;
    for (const f of this.puffs) {
      if (f.age < f.life || pm >= 8) continue;
      pm++; f.age = 0; f.life = lerp(2, 3.4, this.r()); f.s = lerp(0.5, 1.3, this.r());
      f.p.set(ax, ay, az).add(this.tmp.set((this.r() - 0.5) * 0.8, (this.r() - 0.5) * 1.0, (this.r() - 0.5) * 0.8));
      f.v.set(Math.cos(ang) * 0.6, lerp(0.05, 0.35, this.r()), Math.sin(ang) * 0.6);
    }
    this.lastSource = { x: ax, y: ay, z: az, pillar: P };      // 释放源可追溯（手册 P09 验收）
  }
  update(dt, t, camPos, camDir) {
    this.next -= dt;
    if (this.next <= 0) { this.spawn(t, camPos, camDir); this.next = lerp(this.cfg.erosionEvent.interval[0], this.cfg.erosionEvent.interval[1], this.r()); }
    let k = 0;
    for (const g of this.pool) {
      if (!g.alive) continue;
      const w = this.wind.sample(g.p, t, this.tmp);
      const drag = 1.8 / (0.4 + g.s * 30);                    // 小颗粒更容易被风带走（真实尺度：大石块吹不动）
      g.v.x += (w.x - g.v.x) * drag * dt; g.v.z += (w.z - g.v.z) * drag * dt; g.v.y -= 9.81 * dt;
      g.p.addScaledVector(g.v, dt);
      const gy = this.dunes.height(g.p.x, g.p.z) + g.s * 0.5;
      if (g.p.y < gy) { g.p.y = gy; g.v.y = Math.abs(g.v.y) * 0.25; g.v.x *= 0.6; g.v.z *= 0.6; }   // 落地反弹衰减，不穿地
      g.rot.x += g.spin.x * dt; g.rot.y += g.spin.y * dt;
      g.life -= dt;
      if (g.life <= 0) { g.alive = false; continue; }
      const s = g.s * Math.min(1, g.life / 0.6);
      this.m.compose(g.p, this.q.setFromEuler(g.rot), this.sv.set(s, s, s));
      this.mesh.setMatrixAt(k++, this.m);
    }
    this.mesh.count = k;
    this.mesh.instanceMatrix.needsUpdate = true;
    const pos = this.puffMesh.geometry.attributes.position, pa = this.puffMesh.geometry.attributes.aPuff;
    this.puffs.forEach((f, i) => {
      if (f.age < f.life) {
        f.age += dt;
        const w = this.wind.sample(f.p, t, this.tmp);
        f.v.x += (w.x * 0.8 - f.v.x) * 1.2 * dt; f.v.z += (w.z * 0.8 - f.v.z) * 1.2 * dt; f.v.y *= 1 - 0.8 * dt;
        f.p.addScaledVector(f.v, dt);
      }
      pos.setXYZ(i, f.p.x, f.p.y, f.p.z);
      pa.setXYZ(i, Math.min(f.age / f.life, 1.0001), f.s, (i * 0.618) % 1);
    });
    pos.needsUpdate = true; pa.needsUpdate = true;
  }
}
