// P07 WindField：一个数学风场驱动沙纹、颗粒、碎屑、沙尘墙。JS 与 GLSL 用同一组常数和同一个阵风公式。
import * as THREE from "three";
import { clamp } from "./noise.js";

export const GLSL_GUST = /* glsl */`
// 阵风 G(t)：两个不同周期的正弦叠加，幅度 ±30%
float gustAt(float t, float period, float amp){ return 1. + amp*(.6*sin(6.2832*t/period) + .4*sin(6.2832*t/(period*.37) + 1.3)); }`;

export class WindField {
  constructor(cfg, noise) {
    this.dir = new THREE.Vector2(cfg.wind.dir[0], cfg.wind.dir[2]).normalize();
    this.speed = cfg.wind.speed;               // U：4–12 m/s
    this.gustAmp = cfg.wind.gust;              // ±30%
    this.gustPeriod = cfg.wind.gustPeriod;
    this.noise = noise;
    this.shelters = [];                        // 岩柱背风区：{x, z, R}
  }
  gust(t) { return 1 + this.gustAmp * (0.6 * Math.sin(2 * Math.PI * t / this.gustPeriod) + 0.4 * Math.sin(2 * Math.PI * t / (this.gustPeriod * 0.37) + 1.3)); }

  // 背风区衰减：点在岩柱下风方向 6R 以内时，风速最多减 65%
  shelter(x, z) {
    let k = 1;
    for (const s of this.shelters) {
      const dx = x - s.x, dz = z - s.z;
      const along = dx * this.dir.x + dz * this.dir.y;
      if (along < 0 || along > s.R * 6) continue;
      const across = Math.abs(-dx * this.dir.y + dz * this.dir.x);
      if (across > s.R * 1.6) continue;
      k = Math.min(k, 1 - 0.65 * (1 - along / (s.R * 6)) * (1 - across / (s.R * 1.6)));
    }
    return k;
  }

  // sample(p, t) → 速度（m/s）。主风向 × 阵风 × 背风衰减 + 位置噪声带来的横向扰动
  sample(p, t, out = new THREE.Vector3()) {
    const g = this.gust(t), sh = this.shelter(p.x, p.z);
    const turb = this.noise.n3(p.x * 0.08 - t * 0.6, p.y * 0.15, p.z * 0.08);
    const u = this.speed * g * sh;
    const side = 0.25 * u * turb;
    out.set(this.dir.x * u - this.dir.y * side, 0.6 * this.noise.n3(p.x * 0.1, t * 0.5, p.z * 0.1) * sh, this.dir.y * u + this.dir.x * side);
    return out;
  }
}

export { clamp };
