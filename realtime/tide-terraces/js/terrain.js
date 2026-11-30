// A01 地形 + A02 阶地 + A06 步道：唯一的高度函数（单一事实来源）。纯 JS，不依赖 three，Node 里可以直接测。
// 坐标：手册平面坐标 (x, y)，高度 z。世界坐标 = (x, z, -y)，Y 向上。栅格 0.25 m，按手册 P07。
// 流程：池场 u（每个池的「向内距离 / 尺度」，取并集）→ 阶梯量化成 4 层台阶 → 步道中心线栅格化 →
//       EDT 得到「到步道中心线的距离」和「最近步道点」→ 步道压平到设计标高（桥段不压）→ 高度栅格 H。
// 同一张 H 同时服务：地面网格、唇缘等值线、散布净空、湿线着色、水深、行走碰撞。
import { Noise, rngOf, smoothstep, clamp, lerp } from "./noise.js";
import { edt } from "./edt.js";
import { marchingSquares, resample } from "./contours.js";
import { tideLevel } from "./topology.js";

export const m2w = (x, y, z = 0) => [x, z, -y];          // 手册 → 世界

export class Terrain {
  constructor(cfg) {
    this.cfg = cfg;
    const W = cfg.world, cell = W.grid, mg = W.margin;
    this.cell = cell;
    this.x0 = W.x[0] - mg; this.y0 = W.y[0] - mg;
    this.nx = Math.round((W.x[1] - W.x[0] + 2 * mg) / cell) + 1;
    this.ny = Math.round((W.y[1] - W.y[0] + 2 * mg) / cell) + 1;
    this.noise = new Noise(cfg.seed);
    this.T = cfg.terraces;
    this.tide = cfg.tide;
    this.hMax = cfg.tide.mean + cfg.tide.amp;
    this.buildPath();
    this.buildHeight();
  }

  // ---------- 池场：u = 向内距离 / 尺度（0 = 池缘，越大越深）----------
  poolU(x, y) {
    const T = this.T, warp = T.warp * this.noise.fbm2(x * 0.11 + 3.1, y * 0.11 - 7.7, 3) + 0.25 * this.noise.n2(x * 0.45, y * 0.45);
    let best = -9, deep = 0;
    for (const p of this.cfg.pools) {
      const dx = x - p.c[0], dy = y - p.c[1], cs = Math.cos(p.rot), sn = Math.sin(p.rot);
      const lx = dx * cs + dy * sn, ly = -dx * sn + dy * cs;
      const r = Math.hypot(lx / p.a, ly / p.b);
      const g = Math.hypot(lx / (p.a * p.a), ly / (p.b * p.b)) / Math.max(r, 1e-6);
      const s = r < 1e-6 ? p.b : -(r - 1) / Math.max(g, 1e-6);                // 一阶椭圆距离（向内为正）
      const u = (s + warp * (p.deep ? 0.35 : 1)) / p.b;
      if (u > best) { best = u; deep = p.deep ? 1 : 0; }
    }
    const ch = this.cfg.channel;
    if (ch) {
      const ax = ch.from[0], ay = ch.from[1], bx = ch.to[0], by = ch.to[1];
      const vx = bx - ax, vy = by - ay, t = clamp(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy), 0, 1);
      const d = Math.hypot(x - ax - vx * t, y - ay - vy * t);
      const u = (ch.half - d + warp * 0.8) / (ch.half / 0.8);
      // 平滑并集：交汇处唇缘不出尖角
      const k = 0.08, hm = clamp(0.5 + 0.5 * (u - best) / k, 0, 1);
      const merged = lerp(best, u, hm) + k * hm * (1 - hm);
      if (u > best && deep && best > 0.2) { /* 潮井内部保持深底 */ } else if (hm > 0.5) deep = 0;
      best = merged;
    }
    return { u: best, deep };
  }

  // 平原底高：节点标高的反距离加权 + 低频起伏，向外缘缓缓抬升
  baseH(x, y) {
    let sw = 0, sh = 0;
    for (const n of this.cfg.nodes) { const d2 = (x - n.p[0]) ** 2 + (y - n.p[1]) ** 2 + 30; const w = 1 / (d2 * d2); sw += w; sh += w * n.p[2]; }
    const out = Math.max(0, Math.hypot(x / 62, y / 42) - 0.85);
    // 盐原本身也是一级级的浅阶（错位阶地，方案 B）：连续起伏按 0.32 m 软量化 → 平台 + 短立面
    const v = sh / sw + 0.9 * this.noise.fbm2(x * 0.03 + 5, y * 0.03 - 2, 4) + 0.35;
    const st = 0.32, q = v / st, fl = Math.floor(q), fr = q - fl;
    const stepped = st * (fl + smoothstep(0.78, 1, fr)) + 0.04 * fr;
    return stepped + 0.06 * this.noise.n2(x * 0.6, y * 0.6) + out * out * 9;
  }

  // 阶梯量化：u → 高度 + 积水面高度
  terraceH(u, deep, x, y, B) {
    const T = this.T, br = T.breaks, L = T.levels;
    if (u < -0.15) return { h: B, puddle: -99, shelf: -1 };
    if (u < br[0]) { const k = smoothstep(-0.15, br[0], u); return { h: lerp(B, L[0] + 0.12, k), puddle: -99, shelf: -1 }; }
    const rise = 0.3 / 8;                                                     // 立面宽约 0.3 m（以 b=8 的池为准，换算成 u）
    // 立面放在唇缘壳体正下方（等值线外侧 0.3 m 内）：0.5 m 地形网格在立面处的斜三角形会被唇缘几何盖住，不露锯齿
    for (let k = 0; k < 4; k++) {
      const edge = br[k + 1] - rise;
      if (u < edge) {
        const f = (u - br[k]) / (edge - br[k]);
        const n = this.noise.n2(x * 0.35 + k * 11, y * 0.35);
        const dish = (0.03 + 0.06 * (0.5 + 0.5 * n)) * Math.sin(Math.PI * clamp(f * 1.05, 0, 1));
        return { h: L[k] - dish, puddle: L[k] + 0.012 + 0.03 * n, shelf: k };
      }
      if (u < br[k + 1] + 0.004) {                                            // 立面：从本层落到下一层
        const nextL = k < 3 ? L[k + 1] : (deep ? T.wellFloor : T.floor);
        const f = smoothstep(edge, br[k + 1] + 0.004, u);
        return { h: lerp(L[k], nextL, f), puddle: -99, shelf: -2 };
      }
    }
    const fl = deep ? T.wellFloor : T.floor;
    return { h: fl - 0.25 * smoothstep(br[4], br[4] + 0.4, u) + 0.06 * this.noise.n2(x * 0.3, y * 0.3), puddle: -99, shelf: 4 };
  }

  // ---------- 步道：8 段，中心线加缓弯，标高沿弧长线性插值 ----------
  buildPath() {
    const cfg = this.cfg, byId = Object.fromEntries(cfg.nodes.map(n => [n.id, n]));
    const S = [];                                                             // {x, y, h, edge, t}
    cfg.edges.forEach(([a, b, bend], ei) => {
      const A = byId[a].p, B = byId[b].p, len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const px = -(B[1] - A[1]) / len, py = (B[0] - A[0]) / len, n = Math.ceil(len / 0.2);
      for (let i = 0; i <= n; i++) {
        const t = i / n, off = (bend || 0) * Math.sin(Math.PI * t) + 0.6 * Math.sin(Math.PI * t) * this.noise.n2(ei * 3.7, t * 4);
        S.push({ x: lerp(A[0], B[0], t) + px * off, y: lerp(A[1], B[1], t) + py * off, h: lerp(A[2], B[2], t), edge: ei, t, bridge: false });
      }
    });
    this.pathSamples = S;
  }

  buildHeight() {
    const { nx, ny, cell, x0, y0 } = this, N = nx * ny;
    this.U = new Float32Array(N); this.deep = new Uint8Array(N);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const r = this.poolU(x0 + i * cell, y0 + j * cell), k = j * nx + i;
      this.U[k] = r.u; this.deep[k] = r.deep;
    }
    // 桥：落在池区（u > -0.12）里的步道点
    for (const s of this.pathSamples) s.bridge = this.sampleGrid(this.U, s.x, s.y) > -0.2;
    // 栅格化中心线 → EDT
    const seed = new Uint8Array(N), owner = new Int32Array(N).fill(-1);
    this.pathSamples.forEach((s, si) => {
      const i = Math.round((s.x - x0) / cell), j = Math.round((s.y - y0) / cell);
      if (i >= 0 && j >= 0 && i < nx && j < ny) { seed[j * nx + i] = 1; owner[j * nx + i] = si; }
    });
    const { dist, near } = edt(seed, nx, ny, cell);
    this.DC = dist; this.nearSample = new Int32Array(N);
    for (let k = 0; k < N; k++) this.nearSample[k] = near[k] >= 0 ? owner[near[k]] : -1;
    // 高度
    const half = this.cfg.path.width / 2;
    this.H = new Float32Array(N); this.P = new Float32Array(N); this.shelf = new Int8Array(N);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = x0 + i * cell, y = y0 + j * cell;
      const B = this.baseH(x, y);
      const t = this.terraceH(this.U[k], this.deep[k], x, y, B);
      let h = t.h;
      const s = this.pathSamples[this.nearSample[k]];
      if (s && (!s.bridge || this.U[k] < -0.06)) {
        const w = 1 - smoothstep(half + 0.25, half + 2.4, this.DC[k]);
        h = lerp(h, s.h, w);
      }
      this.H[k] = h; this.P[k] = t.puddle; this.shelf[k] = t.shelf;
    }
  }

  // ---------- 采样 ----------
  sampleGrid(G, x, y) {
    const fx = clamp((x - this.x0) / this.cell, 0, this.nx - 1.001), fy = clamp((y - this.y0) / this.cell, 0, this.ny - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, nx = this.nx, k = j * nx + i;
    return lerp(lerp(G[k], G[k + 1], tx), lerp(G[k + nx], G[k + nx + 1], tx), ty);
  }
  inGrid(x, y) { return x >= this.x0 && y >= this.y0 && x <= this.x0 + (this.nx - 1) * this.cell && y <= this.y0 + (this.ny - 1) * this.cell; }
  // 网格外：远处盐原，向外抬升成缓丘（只给远景网格用）
  heightM(x, y) {
    if (this.inGrid(x, y)) return this.sampleGrid(this.H, x, y);
    const out = Math.max(0, Math.hypot(x / 62, y / 42) - 0.85);
    return 4.3 + 0.28 * this.noise.fbm2(x * 0.045, y * 0.045, 4) + Math.min(out * out * 9, 6 + out * 2);
  }
  heightW(wx, wz) { return this.heightM(wx, -wz); }
  nearest(x, y) {
    const i = Math.round(clamp((x - this.x0) / this.cell, 0, this.nx - 1)), j = Math.round(clamp((y - this.y0) / this.cell, 0, this.ny - 1));
    const k = j * this.nx + i;
    return { k, dc: this.DC[k], u: this.U[k], s: this.pathSamples[this.nearSample[k]], shelf: this.shelf[k] };
  }
  // 地面贴图坐标（导出用）：覆盖高度栅格，网格外夹到边缘
  uvOf(x, y) { const W = (this.nx - 1) * this.cell, H = (this.ny - 1) * this.cell; return [clamp((x - this.x0) / W, 0, 1), clamp((y - this.y0) / H, 0, 1)]; }
  // 行走：步道桥面优先，其余取地形；池区不可走（防跌入深池）
  walkInfo(wx, wz) {
    const x = wx, y = -wz, n = this.nearest(x, y), half = this.cfg.path.width / 2;
    if (n.s && n.s.bridge && n.dc <= half) return { h: n.s.h + 0.12, ok: true, bridge: true };
    const h = this.heightM(x, y);
    if (n.u > -0.1 && !(n.s && n.dc <= half)) return { h, ok: false, bridge: false };
    return { h, ok: this.inGrid(x, y), bridge: false };
  }
  // 净空：到步道边缘的距离（米），步道外再留 clearance
  clearance(x, y) { return this.sampleGrid(this.DC, x, y) - this.cfg.path.width / 2; }

  // ---------- 唇缘等值线（T01）：每层台阶内沿 u = breaks[k+1] ----------
  lipContours(step = 0.35) {
    const out = [], br = this.T.breaks, L = this.T.levels;
    for (let k = 0; k < 4; k++) {
      const lines = marchingSquares(this.U, this.nx, this.ny, br[k + 1]);
      for (const ln of lines) {
        const m = ln.pts.map(([gx, gy]) => [this.x0 + gx * this.cell, this.y0 + gy * this.cell]);
        const rs = resample(m, ln.closed, step);
        if (rs.length < 3) continue;
        out.push({ k, level: L[k], next: k < 3 ? L[k + 1] : this.T.floor, closed: ln.closed, pts: rs.pts, length: rs.length });
      }
    }
    return out;
  }
  // u 的梯度（指向池内）
  gradU(x, y) {
    const e = this.cell;
    return [(this.sampleGrid(this.U, x + e, y) - this.sampleGrid(this.U, x - e, y)) / (2 * e), (this.sampleGrid(this.U, x, y + e) - this.sampleGrid(this.U, x, y - e)) / (2 * e)];
  }

  // ---------- 步道验收（真实地形采样，不只看设计图）----------
  pathReport() {
    const S = this.pathSamples, half = this.cfg.path.width / 2;
    let maxSlope = 0, maxStep = 0, poolHits = 0, minFree = Infinity, bridgeSamples = 0;
    for (let i = 1; i < S.length; i++) {
      const a = S[i - 1], b = S[i];
      if (a.edge !== b.edge) continue;
      const ha = a.bridge ? a.h : this.heightM(a.x, a.y), hb = b.bridge ? b.h : this.heightM(b.x, b.y);
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      maxSlope = Math.max(maxSlope, Math.atan2(Math.abs(hb - ha), d) * 180 / Math.PI);
      maxStep = Math.max(maxStep, Math.abs(hb - ha));
      minFree = Math.min(minFree, hb - this.hMax);
      if (b.bridge) { bridgeSamples++; continue; }
      // 步道宽度范围内是否碰到池区
      const len = Math.hypot(b.x - a.x, b.y - a.y), px = -(b.y - a.y) / len, py = (b.x - a.x) / len;
      for (const o of [-half, 0, half]) if (this.sampleGrid(this.U, b.x + px * o, b.y + py * o) > -0.02) { poolHits++; break; }
    }
    return { samples: S.length, maxSlope, maxStep, poolHits, minFree, bridgeSamples };
  }
  tideAt(t) { return tideLevel(t, this.tide); }
}
