// P06 液滴与薄片 · P10 场线积分 · P12/P13 SDF 融合 + Marching Cubes 液团 · P14 体积保持 · P17 颗粒链
import * as THREE from "three";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { rngOf, lerp, clamp, TAU, Noise } from "./noise.js";

// ---------------- 液柱与聚合液团：每个磁源一个等值面体 ----------------
// 液柱从液面长出（底部用平面并入液面），柱身由一串球平滑融合；上方的聚合液团绕柱升降，靠近时融合、拉开时分离（滞回由距离决定，不突变）。
export class Blobs {
  constructor(cfg, field, material, res) {
    this.cfg = cfg; this.field = field; this.material = material;
    this.r = rngOf(cfg.seed + 777);
    const sizes = { main: [11, 15], second: [7, 9], far: [9, 12] };
    this.items = field.mags.filter(m => m.id !== "finger").map(m => {
      const [w, h] = sizes[m.id];
      const it = { mag: m, w, h, balls: Array.from({ length: cfg.blobs.perMagnet }, (_, i) => ({ ph: this.r() * TAU, sp: lerp(0.25, 0.6, this.r()), rad: lerp(0.08, 0.22, this.r()), y: lerp(0.45, 0.85, this.r()), s: lerp(0.35, 0.9, this.r()) })) };
      return it;
    });
    this.setRes(res);
  }
  setRes(res) {
    for (const it of this.items) { if (it.mc) { it.mc.parent?.remove(it.mc); it.mc.geometry.dispose(); } it.mc = null; }
    this.res = res;
    if (!res) return;
    for (const it of this.items) {
      const mc = new MarchingCubes(res, this.material, false, false, 60000);
      mc.isolation = 80; mc.frustumCulled = false; mc.castShadow = true; mc.receiveShadow = true;
      mc.scale.set(it.w / 2, it.h / 2, it.w / 2);
      it.mc = mc;
    }
  }
  attach(scene) { for (const it of this.items) if (it.mc) scene.add(it.mc); }
  // 液面高度（CPU 版场函数）→ 放置液柱，使它从液面长出来
  update(t, frozen = false) {
    for (const it of this.items) {
      const mc = it.mc; if (!mc) continue;
      const m = it.mag, base = this.field.mound(m.x, m.z);
      mc.position.set(m.x, base - 0.6 + it.h / 2, m.z);
      if (frozen && it.built) continue;
      const k = clamp(m.m / Math.max(1e-3, m.base), 0.2, 1.6);        // 磁源越强，液柱越高
      mc.reset();
      mc.addPlaneY(2.2, 12);                                          // 底面：和液面接上
      const N = 7;
      for (let i = 0; i < N; i++) {                                    // 柱身：一串逐渐变细的球，轻微扭动
        const f = i / (N - 1), y = 0.06 + f * 0.55 * k;
        const wob = 0.025 * Math.sin(t * 0.9 + i * 1.3);
        mc.addBall(0.5 + wob, y, 0.5 + 0.02 * Math.cos(t * 0.7 + i), lerp(0.55, 0.22, f) * (0.85 + 0.15 * Math.sin(t * 1.4 + i)), 12);
      }
      for (const b of it.balls) {                                      // 聚合液团：绕柱旋转升降，距离近时自然融合
        const a = b.ph + t * b.sp, rr = b.rad * (0.8 + 0.4 * Math.sin(t * 0.5 + b.ph));
        const y = clamp(b.y * k + 0.08 * Math.sin(t * 0.8 + b.ph * 2), 0.15, 0.9);
        mc.addBall(0.5 + Math.cos(a) * rr, y, 0.5 + Math.sin(a) * rr, b.s * 0.28, 12);
      }
      mc.update();
      it.built = true;
    }
  }
}

// ---------------- 液滴：绕磁源运动，沿速度方向拉长并保持体积（拉伸 s，横向 s^-0.5 → 体积 s·s^-0.5·s^-0.5 = 1） ----------------
export function stretchScales(s) { return [Math.pow(s, -0.5), s, Math.pow(s, -0.5)]; }
export class Droplets {
  constructor(cfg, field, matSilver, matBlack) {
    const r = rngOf(cfg.seed + 601), n = cfg.droplets.count;
    const geo = (() => { let g = new THREE.IcosahedronGeometry(1, 1); g.deleteAttribute("normal"); g.deleteAttribute("uv"); g = mergeVertices(g); g.computeVertexNormals(); return g; })();
    const mags = field.mags.filter(m => m.id !== "finger");
    this.items = Array.from({ length: n }, (_, i) => {
      const u = r(), size = u < 0.03 ? lerp(0.25, 0.45, r()) : u < 0.3 ? lerp(0.08, 0.25, r()) : lerp(0.02, 0.08, r());    // 大中小微比例
      const m = mags[r() < 0.55 ? 0 : r() < 0.5 ? 1 : 2];
      return { m, size, R: lerp(1.2, m.id === "main" ? 9 : 6, Math.sqrt(r())), y: lerp(0.4, m.id === "main" ? 9 : 5, r() ** 1.6), w: lerp(0.15, 0.7, r()) * (r() < 0.5 ? -1 : 1), ph: r() * TAU, bob: lerp(0.2, 1.2, r()), silver: r() < 0.62 };
    });
    const cs = this.items.filter(d => d.silver).length;
    this.silver = new THREE.InstancedMesh(geo, matSilver, Math.max(1, cs));
    this.black = new THREE.InstancedMesh(geo, matBlack, Math.max(1, n - cs));
    for (const m of [this.silver, this.black]) { m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; }
    this.field = field; this.mat = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.p = new THREE.Vector3(); this.sc = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0); this.frac = 1;
  }
  update(t) {
    let a = 0, b = 0; const lim = Math.floor(this.items.length * this.frac);
    for (let i = 0; i < lim; i++) {
      const d = this.items[i], m = d.m, k = clamp(m.m / Math.max(1e-3, m.base), 0.3, 1.6);
      const ang = d.ph + t * d.w, R = d.R * (0.9 + 0.1 * Math.sin(t * 0.3 + d.ph));
      const x = m.x + Math.cos(ang) * R, z = m.z + Math.sin(ang) * R;
      const y = this.field.mound(x, z) + 0.2 + d.y * k + d.bob * Math.sin(t * 0.9 + d.ph * 3);
      // 速度方向 = 切向 + 起伏；速度越快拉得越长
      this.v.set(-Math.sin(ang) * R * d.w, d.bob * 0.9 * Math.cos(t * 0.9 + d.ph * 3), Math.cos(ang) * R * d.w);
      const spd = this.v.length(), s = 1 + Math.min(1.5, spd * 0.35);
      const [sx, sy, sz] = stretchScales(s);
      this.q.setFromUnitVectors(this.up, this.v.normalize());
      this.mat.compose(this.p.set(x, y, z), this.q, this.sc.set(sx * d.size, sy * d.size, sz * d.size));
      if (d.silver) this.silver.setMatrixAt(a++, this.mat); else this.black.setMatrixAt(b++, this.mat);
    }
    this.silver.count = a; this.black.count = b;
    this.silver.instanceMatrix.needsUpdate = true; this.black.instanceMatrix.needsUpdate = true;
  }
}

// ---------------- 场线积分（P10）：中点法，固定步长，沿归一化 B 走 ----------------
export function traceLine(field, start, steps, h, out = []) {
  const p = start.clone(), b = new THREE.Vector3(), mid = new THREE.Vector3();
  out.length = 0; out.push(p.clone());
  for (let i = 0; i < steps; i++) {
    field.B(p, b); if (b.lengthSq() < 1e-12) break; b.normalize();
    mid.copy(p).addScaledVector(b, h * 0.5); field.B(mid, b); if (b.lengthSq() < 1e-12) break; b.normalize();
    p.addScaledVector(b, h);
    if (p.y < -0.5 || p.y > 30) break;
    out.push(p.clone());
  }
  return out;
}

// 颗粒链：沿场线排的一串小珠（磁性颗粒在场里连成链的样子），随磁源呼吸重新积分
export class Chains {
  constructor(cfg, field, material) {
    const r = rngOf(cfg.seed + 701), mags = field.mags.filter(m => m.id !== "finger");
    this.field = field; this.beads = cfg.chains.beads;
    this.starts = Array.from({ length: cfg.chains.count }, () => {
      const m = mags[r() < 0.6 ? 0 : r() < 0.5 ? 1 : 2], a = r() * TAU, d = lerp(1.5, m.id === "main" ? 8 : 5, Math.sqrt(r()));
      return { m, a, d, h0: lerp(0.3, 2.2, r()), size: lerp(0.05, 0.12, r()), ph: r() * TAU };
    });
    const geo = new THREE.IcosahedronGeometry(1, 0);
    this.mesh = new THREE.InstancedMesh(geo, material, cfg.chains.count * this.beads);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    this.tmp = []; this.mat = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.s = new THREE.Vector3(); this.frac = 1; this.next = 0;
  }
  update(t, every = 1) {
    if (++this.next % every) return;
    let k = 0; const lim = Math.floor(this.starts.length * this.frac);
    for (let i = 0; i < lim; i++) {
      const c = this.starts[i], m = c.m, a = c.a + 0.04 * Math.sin(t * 0.4 + c.ph);
      const x = m.x + Math.cos(a) * c.d, z = m.z + Math.sin(a) * c.d;
      const start = new THREE.Vector3(x, this.field.mound(x, z) + c.h0, z);
      const line = traceLine(this.field, start, this.beads * 2, c.size * 2.3, this.tmp);
      for (let j = 0; j < this.beads && j * 2 < line.length; j++) {
        const p = line[j * 2], s = c.size * (1 - j / (this.beads * 1.6));
        this.mesh.setMatrixAt(k++, this.mat.compose(p, this.q, this.s.set(s, s, s)));
      }
    }
    this.mesh.count = k; this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// 场线（观察模式，可选）：细线，冷蓝色
export class FieldLines {
  constructor(cfg, field) {
    const r = rngOf(cfg.seed + 801), mags = field.mags.filter(m => m.id !== "finger");
    this.field = field; this.steps = cfg.fieldLines.steps;
    this.starts = Array.from({ length: cfg.fieldLines.count }, () => { const m = mags[Math.floor(r() * 3)], a = r() * TAU, d = lerp(0.6, 3.5, Math.sqrt(r())); return { m, a, d }; });
    const n = this.starts.length * this.steps;
    this.geo = new THREE.BufferGeometry(); this.geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    this.lines = new THREE.LineSegments(this.geo, new THREE.LineBasicMaterial({ color: 0x5f8fc9, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.lines.frustumCulled = false; this.lines.visible = false; this.tmp = [];
  }
  update() {
    if (!this.lines.visible) return;
    const pos = this.geo.attributes.position; let k = 0;
    for (const s of this.starts) {
      const m = s.m, start = new THREE.Vector3(m.x + Math.cos(s.a) * s.d, this.field.mound(m.x, m.z) + 0.3, m.z + Math.sin(s.a) * s.d);
      const L = traceLine(this.field, start, this.steps, 0.6, this.tmp);
      for (let i = 0; i < L.length - 1; i++) { pos.setXYZ(k++, L[i].x, L[i].y, L[i].z); pos.setXYZ(k++, L[i + 1].x, L[i + 1].y, L[i + 1].z); }
    }
    this.geo.setDrawRange(0, k); pos.needsUpdate = true;
  }
}

// ---------------- 固态金属薄片（G08）：压扁的碎片原型，浮在液面上 ----------------
export function flakes(cfg, field, material) {
  const r = rngOf(cfg.seed + 901), n = new Noise(cfg.seed + 902), protos = [];
  for (let k = 0; k < 4; k++) {
    let g = new THREE.IcosahedronGeometry(1, 1); const p = g.attributes.position;
    for (let v = 0; v < p.count; v++) { const x = p.getX(v), y = p.getY(v), z = p.getZ(v), f = 1 + 0.3 * n.n3(x * 1.5 + k, y * 1.5, z * 1.5); p.setXYZ(v, x * f * lerp(1, 1.6, k / 3), y * 0.06, z * f); }
    g.computeVertexNormals(); protos.push(g);
  }
  const meshes = protos.map(g => { const m = new THREE.InstancedMesh(g, material, cfg.flakes.count); m.count = 0; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; return m; });
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < cfg.flakes.count; i++) {
    const fore = r() < 0.3, a = r() * TAU;
    const x = fore ? lerp(-2, 9, r()) : lerp(-40, 40, r()), z = fore ? lerp(10, 24, r()) : lerp(-40, 30, r());
    if (field.spikeHeight(x, z) > 0.3) continue;                    // 不放在尖峰群里
    const s = lerp(0.04, 0.24, r() ** 2.2);
    e.set((r() - 0.5) * 0.3, a, (r() - 0.5) * 0.3);
    const m = meshes[i % 4]; m.setMatrixAt(m.count++, mat.compose(new THREE.Vector3(x, field.mound(x, z) + 0.01, z), q.setFromEuler(e), new THREE.Vector3(s, s, s)));
  }
  return meshes;
}
