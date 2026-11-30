// P19 探索与碰撞：第一人称步行。眼高 1.65 m，胶囊半径 0.35 m，步速 3 m/s，水平视场 75°。
// 可走 = 步道（含桥面）+ 池外的平原；池区不可进（玩家不能跌入深池）；每一步检查台阶 ≤0.25 m、坡度 ≤12°。
// 碰到障碍时沿 x、z 分量分别尝试，贴着边滑过去。
import * as THREE from "three";
import { clamp } from "./noise.js";

export class Walker {
  constructor(camera, T, cfg) {
    this.camera = camera; this.T = T; this.w = cfg.walk; this.path = cfg.path;
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.feet = 0;
    this.move = new THREE.Vector2(); this.keys = new Set(); this.blocked = 0;
    this.flying = false; this.up = 0; this.flyVel = new THREE.Vector3();   // 飞行：无重力，沿视线方向（含俯仰）+ 升降
  }
  place(x, z, yaw = this.yaw) { const wi = this.T.walkInfo(x, z); this.pos.set(x, wi.h, z); this.feet = wi.h; this.yaw = yaw; this.pitch = -0.05; }
  // 能否从当前位置走到 (x, z)
  canStand(x, z, fromH) {
    const r = this.w.radius, c = this.T.walkInfo(x, z);
    if (!c.ok || Math.abs(c.h - fromH) > this.path.maxStep) return null;
    const maxRise = Math.tan(this.path.maxSlopeDeg * Math.PI / 180) * r * 1.6 + 0.04;   // 坡度：胶囊边缘四点的高差
    for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
      const e = this.T.walkInfo(x + dx, z + dz);
      if (!e.ok) return null;
      if (!c.bridge && !e.bridge && Math.abs(e.h - c.h) > maxRise) return null;
    }
    return c.h;
  }
  // 飞行：速度随离地高度加快（3–20 m/s），与地面保持 0.6 m 净空，最高 120 m；切回步行时落到最近的步道点
  fly(dt, f, s) {
    const k = this.keys, up = this.up + (k.has("e") ? 1 : 0) - (k.has("q") ? 1 : 0);
    const cp = Math.cos(this.pitch), dir = new THREE.Vector3(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const want = dir.multiplyScalar(f).addScaledVector(right, s).add(new THREE.Vector3(0, up, 0));
    if (want.length() > 1) want.normalize();
    const g = this.T.heightW(this.pos.x, this.pos.z), alt = this.pos.y - g;
    this.flyVel.lerp(want.multiplyScalar(clamp(3 + alt * 0.35, 3, 20)), 1 - Math.exp(-dt * 5));
    this.pos.addScaledVector(this.flyVel, dt);
    this.pos.x = clamp(this.pos.x, -250, 250); this.pos.z = clamp(this.pos.z, -250, 250);
    this.pos.y = clamp(this.pos.y, this.T.heightW(this.pos.x, this.pos.z) + 0.6, 120);
    const c = this.camera; c.position.copy(this.pos); c.rotation.set(this.pitch, this.yaw, 0, "YXZ"); c.updateMatrixWorld();
  }
  step(dt) {
    const k = this.keys, f = (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0) + this.move.y;
    const s = (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0) + this.move.x;
    if (this.flying) { this.fly(dt, f, s); return; }
    const len = Math.hypot(f, s);
    if (len > 0.01) {
      const m = Math.min(1, len), fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      // 前进方向 = 相机朝向（-z 为 yaw 0 时的前方）
      const vx = (-fx * f + fz * s) / len * m, vz = (-fz * f - fx * s) / len * m;
      const d = this.w.speed * dt, nx = this.pos.x + vx * d, nz = this.pos.z + vz * d;
      let h = this.canStand(nx, nz, this.pos.y);
      if (h !== null) { this.pos.x = nx; this.pos.z = nz; this.pos.y = h; }
      else if ((h = this.canStand(nx, this.pos.z, this.pos.y)) !== null) { this.pos.x = nx; this.pos.y = h; }
      else if ((h = this.canStand(this.pos.x, nz, this.pos.y)) !== null) { this.pos.z = nz; this.pos.y = h; }
      else this.blocked++;
    }
    this.feet += (this.pos.y - this.feet) * Math.min(1, dt * 12);                // 台阶上下时视线平滑
    this.apply();
  }
  apply() {
    const c = this.camera;
    c.position.set(this.pos.x, this.feet + this.w.eye, this.pos.z);
    c.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    c.updateMatrixWorld();
  }
  look(dx, dy) { this.yaw -= dx * 0.0042; this.pitch = clamp(this.pitch - dy * 0.0036, -1.2, 1.1); }
  // 水平视场 75° → 竖直视场；竖屏时限制在 90° 以内
  fovFor(aspect) { const h = this.w.hfov * Math.PI / 180; return clamp(2 * Math.atan(Math.tan(h / 2) / aspect) * 180 / Math.PI, 30, 90); }

  // 自动路线测试：沿步道中心线逐段走（含 C-F 捷径），统计被挡次数；返回每段是否走通
  routeTest(samples) {
    const res = []; let cur = -1, fails = 0, steps = 0;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i], wx = s.x, wz = -s.y;
      if (s.edge !== cur) { if (cur >= 0) res.push({ edge: cur, fails }); cur = s.edge; fails = 0; this.place(wx, wz); continue; }
      const h = this.canStand(wx, wz, this.pos.y); steps++;
      if (h === null) { fails++; this.place(wx, wz); } else this.pos.set(wx, h, wz);
    }
    res.push({ edge: cur, fails });
    return { steps, edges: res, blocked: res.reduce((a, r) => a + r.fails, 0) };
  }
}
