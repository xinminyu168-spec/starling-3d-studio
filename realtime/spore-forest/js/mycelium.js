// P08 BranchNetwork：限深递归分枝的菌丝网络，沿湿度梯度蔓延，贴着地面；段数有硬上限
// 输出贴地的细带网格，每个顶点带「生长顺序」：生长动画按它逐段出现，夜里的荧光脉冲也沿它传播。
import * as THREE from "three";
import { rngOf, lerp, clamp, TAU } from "./noise.js";

export function buildMycelium(cfg, terrain, fungi) {
  const C = cfg.mycelium, r = rngOf(cfg.seed + 404);
  const branches = [];                                         // 每条分枝是一条折线：[{x,z,w,len}]
  let segBudget = C.maxSegments;
  const occ = new Map(), cell = 0.03;                          // 空间哈希：避免菌丝过度重叠（P08 步骤 03）
  const occKey = (x, z) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;

  const moistGrad = (x, z) => {
    const e = 0.08;
    return [terrain.moisture(x + e, z) - terrain.moisture(x - e, z), terrain.moisture(x, z + e) - terrain.moisture(x, z - e)];
  };

  function grow(x, z, dir, w, depth, len0) {
    const pts = [{ x, z, w, len: len0 }];
    const maxSteps = Math.floor(lerp(14, 34, r()) * (1 - depth * 0.14));
    let len = len0;
    for (let s = 0; s < maxSteps && segBudget > 0; s++) {
      const [gx, gz] = moistGrad(x, z);
      dir += (r() - 0.5) * 0.7 + (Math.hypot(gx, gz) > 1e-4 ? Math.sin(Math.atan2(gz, gx) - dir) * 0.25 : 0);   // 随机转向 + 朝更湿的方向偏
      const step = lerp(C.step[0], C.step[1], r());
      x += Math.cos(dir) * step; z += Math.sin(dir) * step; len += step;
      if (x < cfg.ground.xMin || x > cfg.ground.xMax || z < cfg.ground.zMin || z > cfg.ground.zMax) break;
      const k = occKey(x, z), c = occ.get(k) || 0;
      if (c > 3) break;                                        // 这里已经很密了
      occ.set(k, c + 1);
      w *= 0.985;
      pts.push({ x, z, w, len }); segBudget--;
      if (depth < C.maxDepth && r() < 0.13 && segBudget > 0) {
        const side = r() < 0.5 ? -1 : 1;
        grow(x, z, dir + side * lerp(0.5, 1.05, r()), w * lerp(C.radiusDecay[0], C.radiusDecay[1], r()), depth + 1, len);
      }
    }
    if (pts.length > 1) branches.push(pts);
  }

  // 种子：每个群落中心附近 + 一部分菌菇脚下；离主镜头近的群落多放
  const focus = [0.1, 1.6];
  for (const col of cfg.colonies) {
    const near = Math.hypot(col.c[0] - focus[0], col.c[1] - focus[1]);
    const n = Math.max(1, Math.round(C.seedsPerColony * clamp(1.6 - near * 0.12, 0.35, 1.6)));
    for (let i = 0; i < n; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * col.r * 0.5;
      const x = col.c[0] + Math.cos(a) * d, z = col.c[1] + Math.sin(a) * d;
      const roots = 3 + Math.floor(r() * 3);
      for (let k = 0; k < roots; k++) grow(x, z, r() * TAU, lerp(0.006, 0.012, r()), 0, 0);
    }
  }

  // 折线 → 贴地细带
  const maxLen = Math.max(...branches.flatMap(b => b.map(p => p.len))) || 1;
  const pos = [], order = [], wAttr = [], idx = [], nrm = [];
  for (const b of branches) {
    const base = pos.length / 3;
    for (let i = 0; i < b.length; i++) {
      const p = b[i], q = b[Math.min(i + 1, b.length - 1)], o = b[Math.max(i - 1, 0)];
      let tx = q.x - o.x, tz = q.z - o.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const taper = i === b.length - 1 ? 0.15 : 1;              // 尖端收细
      const y = terrain.height(p.x, p.z) + 0.004;
      for (const side of [-1, 1]) {
        pos.push(p.x - tz * p.w * side * taper, y, p.z + tx * p.w * side * taper);
        order.push(clamp(p.len / maxLen, 0, 1)); wAttr.push(side); nrm.push(0, 1, 0);
      }
    }
    for (let i = 0; i < b.length - 1; i++) { const a = base + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute("aOrder", new THREE.Float32BufferAttribute(order, 1));
  g.setAttribute("aW", new THREE.Float32BufferAttribute(wAttr, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return { geometry: g, branches: branches.length, segments: C.maxSegments - segBudget };
}
