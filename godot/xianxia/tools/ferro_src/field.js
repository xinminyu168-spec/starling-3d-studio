// P07 统一场函数 + P08 多磁源：几何、尖峰、液滴、颗粒链、微粒、材质全部从这里采样。
// JS 和 GLSL 是同一套公式（单一事实来源）。这是艺术近似：真实磁流体的形态由磁场、表面张力、重力共同决定，这里只用磁场强度去「驱动」造型。
import * as THREE from "three";
import { clamp, smoothstep, lerp } from "./noise.js";

export const MAX_MAG = 4;          // 3 个固定磁源 + 1 个手指磁铁

// 偶极子：B = [3(m·r̂)r̂ − m] / (r² + ε²)^{3/2}（常数 μ0/4π 并进强度归一化）。ε 是软化长度：近源不爆炸
export function dipoleB(p, mag, out) {
  const rx = p.x - mag.x, ry = p.y - mag.y, rz = p.z - mag.z;
  const r2 = rx * rx + ry * ry + rz * rz, inv = 1 / Math.pow(r2 + mag.eps * mag.eps, 1.5);
  const r = Math.sqrt(r2) || 1e-6, nx = rx / r, ny = ry / r, nz = rz / r;
  const mDotN = mag.m * ny;                                     // 磁矩朝上 m = (0, m, 0)
  out.x += (3 * mDotN * nx) * inv; out.y += (3 * mDotN * ny - mag.m) * inv; out.z += (3 * mDotN * nz) * inv;
  return out;
}

export class Field {
  constructor(cfg) {
    this.cfg = cfg;
    this.K = 50;                                                // 强度归一化：主磁源正上方液面 S≈3
    this.mags = cfg.magnets.map(m => ({ ...m, x: m.pos[0], y: m.pos[1], z: m.pos[2], base: m.m, m: m.m, eps: m.eps }));
    const f = cfg.finger;
    // 手指磁铁：强度经过阻尼弹簧（P14：阻尼比 0.7–1），松手后带回弹地回落
    this.finger = { id: "finger", name: "手指磁铁", x: 0, y: f.depth, z: 0, m: 0, eps: f.eps, spikeH: f.spikeH, mound: f.mound, target: 0, vel: 0, base: f.m };
    this.mags.push(this.finger);
    this.gain = 1;                                              // 界面上的「磁场强度」
    this.pulse = 0;                                             // 脉冲模式 0/1
    const c = cfg.corridor; this.corr = { ax: c.from[0], az: c.from[1], bx: c.to[0], bz: c.to[1], w: c.width };
  }

  // 磁源节奏：每个区周期、相位不同，避免全场同相振荡（P10）
  update(t, dt) {
    for (const m of this.mags) {
      if (m === this.finger) continue;
      const breathe = 0.78 + 0.22 * Math.sin((2 * Math.PI * t) / m.period + m.phase);
      const pulse = this.pulse ? 0.65 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin((2 * Math.PI * t) / 2.2 + m.phase), 6) : 1;
      m.m = m.base * breathe * pulse * this.gain;
    }
    // 临界阻尼附近的弹簧：x'' = ω²(target − x) − 2ζω x'
    const f = this.finger, fc = this.cfg.finger, w = fc.omega, z = fc.zeta;
    const h = Math.min(dt, 1 / 30);
    for (let s = 0; s < 4; s++) { const a = w * w * (f.target - f.m) - 2 * z * w * f.vel; f.vel += a * h / 4; f.m += f.vel * h / 4; }
    f.m = Math.max(0, f.m);
  }

  B(p, out = new THREE.Vector3()) { out.set(0, 0, 0); for (const m of this.mags) if (m.m > 1e-4) dipoleB(p, m, out); return out; }
  strength(p, mag) { const o = { x: 0, y: 0, z: 0 }; dipoleB(p, mag, o); return Math.hypot(o.x, o.y, o.z) * this.K; }
  static sat(s) { return s / (s + 0.6); }

  corridorMask(x, z) {
    const { ax, az, bx, bz, w } = this.corr, dx = bx - ax, dz = bz - az;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    return smoothstep(w * 0.55, w * 1.15, d);                   // 0 = 通道中心
  }

  // 尖峰高度（CPU 版，用于预览、测试、相机碰撞）：和 GLSL 的 spikeHeight 一致
  spikeHeight(x, z) {
    const p = { x, y: 0, z }; let h = 0;
    const cm = this.corridorMask(x, z);
    for (const m of this.mags) if (m.m > 1e-4) h = Math.max(h, m.spikeH * Field.sat(this.strength(p, m) * 4) * (m === this.finger ? 1 : cm));   // ×4：尖峰覆盖到磁源外 10–16 m；手指磁铁不受通道遮罩
    return h;
  }
  mound(x, z) {
    const p = { x, y: 0, z }; let h = 0;
    const cm = lerp(0.35, 1, this.corridorMask(x, z));
    for (const m of this.mags) if (m.m > 1e-4) h += m.mound * Math.pow(Field.sat(this.strength(p, m) * 3), 2) * (m === this.finger ? 1 : cm);
    return h;
  }

  // 给着色器：每个磁源一个 vec4(位置, 有效磁矩)，一个 vec4(软化, 尖峰高, 隆起高, 0)
  uniforms() {
    if (!this._u) this._u = { uMag: { value: Array.from({ length: MAX_MAG }, () => new THREE.Vector4()) }, uMagP: { value: Array.from({ length: MAX_MAG }, () => new THREE.Vector4()) },
      uCorr: { value: new THREE.Vector4() }, uCorrW: { value: 1 }, uK: { value: this.K } };
    this.mags.forEach((m, i) => { this._u.uMag.value[i].set(m.x, m.y, m.z, m.m); this._u.uMagP.value[i].set(m.eps, m.spikeH, m.mound, m === this.finger ? 1 : 0); });   // w=1：不受通道遮罩
    this._u.uCorr.value.set(this.corr.ax, this.corr.az, this.corr.bx, this.corr.bz); this._u.uCorrW.value = this.corr.w;
    return this._u;
  }
}

export const GLSL_FIELD = /* glsl */`
#define MAX_MAG ${MAX_MAG}
uniform vec4 uMag[MAX_MAG]; uniform vec4 uMagP[MAX_MAG]; uniform vec4 uCorr; uniform float uCorrW, uK;
vec3 dipoleB(vec3 p, vec4 m, float eps){
  vec3 r = p - m.xyz; float r2 = dot(r, r); float inv = 1. / pow(r2 + eps * eps, 1.5);
  vec3 n = r / max(sqrt(r2), 1e-5); float mn = m.w * n.y;
  return (3. * mn * n - vec3(0., m.w, 0.)) * inv;
}
vec3 fieldB(vec3 p){ vec3 b = vec3(0.); for (int i = 0; i < MAX_MAG; i++) if (uMag[i].w > 1e-4) b += dipoleB(p, uMag[i], uMagP[i].x); return b; }
float satS(float s){ return s / (s + .6); }
float corridorMask(vec2 xz){
  vec2 a = uCorr.xy, d = uCorr.zw - uCorr.xy;
  float t = clamp(dot(xz - a, d) / dot(d, d), 0., 1.);
  return smoothstep(uCorrW * .55, uCorrW * 1.15, length(xz - (a + d * t)));
}
float spikeHeight(vec2 xz){
  float h = 0., cm = corridorMask(xz); vec3 p = vec3(xz.x, 0., xz.y);
  for (int i = 0; i < MAX_MAG; i++) if (uMag[i].w > 1e-4) h = max(h, uMagP[i].y * satS(length(dipoleB(p, uMag[i], uMagP[i].x)) * uK * 4.) * mix(cm, 1., uMagP[i].w));
  return h;
}
float moundHeight(vec2 xz){
  float h = 0., cm = mix(.35, 1., corridorMask(xz)); vec3 p = vec3(xz.x, 0., xz.y);
  for (int i = 0; i < MAX_MAG; i++) if (uMag[i].w > 1e-4) { float s = satS(length(dipoleB(p, uMag[i], uMagP[i].x)) * uK * 3.); h += uMagP[i].z * s * s * mix(cm, 1., uMagP[i].w); }
  return h;
}`;
