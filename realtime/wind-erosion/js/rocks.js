// P02–P05：岩柱母体（ErosionProfile）、岩林散布（SpatialScatter）、碎裂砂岩（FractureMesh）、多尺度碎石
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { Noise, rngOf, lerp, clamp, smoothstep } from "./noise.js";

// ---------------- P02 ErosionProfile：分层截面 → 差异侵蚀 ----------------
// 母体以「半径 1、高 10」生成，实例再缩放。地层（软硬层）决定哪里收颈、哪里留宽檐。
export function erosionProfile(seed, { rings, radial }) {
  const r = rngOf(seed), n = new Noise(seed + 101);
  const H = 10;
  // 地层：从下到上若干层，每层厚度随机；顶部是坚硬的盖层，中下部有一层最软的「颈」
  const layers = []; let y = 0;
  while (y < H) { const th = lerp(0.6, 2.0, r()); layers.push({ y0: y, y1: Math.min(H, y + th), hard: r() }); y += th; }
  const neckAt = lerp(0.25, 0.55, r()) * H, capAt = lerp(0.72, 0.86, r()) * H;
  const capWiden = lerp(1.05, 1.35, r()), neckDepth = lerp(0.22, 0.5, r()), taper = lerp(0.05, 0.2, r());
  const noiseAmp = lerp(0.08, 0.22, r()), lean = (r() - 0.5) * 0.12;
  const hardAt = yy => { for (const L of layers) if (yy <= L.y1) return L.hard; return 1; };
  const profile = yy => {
    const t = yy / H;
    let rad = 1.05 - taper * t;                                          // 整体略收
    const soft = 1 - hardAt(yy);
    // 层与层之间用 smoothstep 过渡，软层缩进、硬层外凸 → 台阶状层理
    rad *= 1 - 0.16 * soft;
    rad *= 1 - neckDepth * Math.exp(-(((yy - neckAt) / (0.11 * H)) ** 2)); // 风蚀颈
    if (yy > capAt) rad *= lerp(1, capWiden, smoothstep(capAt, capAt + 0.35, yy)); // 硬盖层宽檐
    rad *= 1 + 0.18 * smoothstep(0.08 * H, 0, yy);                       // 底部堆积的裙边
    return rad;
  };
  const pos = [], ao = [], layer = [], idx = [];
  const yBottom = -0.6;
  const ringR = [];
  for (let i = 0; i <= rings; i++) {
    const yy = lerp(yBottom, H, i / rings);
    const base = profile(Math.max(0, yy));
    ringR.push(base);
    const cx = lean * yy, cz = lean * 0.4 * yy;
    for (let j = 0; j < radial; j++) {
      const th = (j / radial) * Math.PI * 2;
      const c = Math.cos(th), s = Math.sin(th);
      const k = 1 + noiseAmp * n.fbm3(c * 1.4, yy * 0.45, s * 1.4, 3) + 0.05 * n.n3(c * 4, yy * 2.2, s * 4);
      const rr = base * k;
      pos.push(cx + c * rr, yy, cz + s * rr);
      layer.push(hardAt(Math.max(0, yy)));
      ao.push(1);
    }
  }
  // 顶部：内收一圈做倒角，再收成微隆的顶
  const topY = H, topBase = pos.length / 3;
  const capR = profile(H);
  for (let j = 0; j < radial; j++) {
    const th = (j / radial) * Math.PI * 2;
    pos.push(lean * topY + Math.cos(th) * capR * 0.82, topY + 0.18, lean * 0.4 * topY + Math.sin(th) * capR * 0.82);
    layer.push(1); ao.push(1);
  }
  const apex = pos.length / 3;
  pos.push(lean * topY, topY + 0.35 + 0.3 * r(), lean * 0.4 * topY); layer.push(1); ao.push(1);
  for (let i = 0; i < rings; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial;
    idx.push(a, c, b, b, c, d);
  }
  const last = rings * radial;
  for (let j = 0; j < radial; j++) {
    const a = last + j, b = last + (j + 1) % radial, c = topBase + j, d = topBase + (j + 1) % radial;
    idx.push(a, c, b, b, c, d, c, apex, d);
  }
  // 顶点遮蔽（烘在顶点里）：比上下邻居更「凹」的环更暗；宽檐下方更暗；贴地处更暗
  for (let i = 0; i <= rings; i++) {
    const rPrev = ringR[Math.max(0, i - 1)], rNext = ringR[Math.min(rings, i + 1)], rAbove = Math.max(...ringR.slice(i, Math.min(rings + 1, i + 6)));
    const cav = clamp((Math.max(rPrev, rNext) - ringR[i]) * 6, 0, 0.35) + clamp((rAbove - ringR[i]) * 0.9, 0, 0.35);
    const yy = lerp(yBottom, H, i / rings);
    const ground = 0.35 * smoothstep(1.2, 0, yy);
    for (let j = 0; j < radial; j++) ao[i * radial + j] = clamp(1 - cav - ground, 0.35, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aAO", new THREE.Float32BufferAttribute(ao, 1));
  g.setAttribute("aHard", new THREE.Float32BufferAttribute(layer, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return { geometry: g, profile, H, capR };
}

// ---------------- P03 岩林散布：主柱/次柱/残柱 + 最小间距 + 沿风偏斜 ----------------
export function scatterPillars(cfg, dunes, protoCount) {
  const r = rngOf(cfg.seed + 303), n = new Noise(cfg.seed + 304);
  const wind = dunes.wind;
  const out = [], grid = new Map(), cell = 6;
  const want = cfg.pillars.count;
  const key = (x, z) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  const p = dunes.platform;
  let tries = 0;
  while (out.length < want && tries++ < want * 400) {
    const x = lerp(-72, 72, r()), z = lerp(-88, 34, r());            // 不进沙尘墙的体积盒（z < -95）
    const ax = Math.abs(x);
    // 视线通道：主镜头前方的走廊留空，越近越宽
    const corridor = lerp(6, 14, smoothstep(-80, 30, z));
    if (ax < corridor) continue;
    if (Math.hypot((x - p.cx) / (p.rx + 4), (z - p.cz) / (p.rz + 4)) < 1) continue;
    // 成簇：噪声高处密、低处空
    const dens = 0.15 + 0.85 * smoothstep(-0.1, 0.35, n.fbm2(x * 0.025 + 3, z * 0.025 - 7, 3));
    if (r() > dens) continue;
    const u = r();
    const cls = u < 0.22 ? 0 : u < 0.6 ? 1 : 2;                       // 主柱 22% / 次柱 38% / 残柱 40%
    const R = [lerp(1.6, 3.0, r()), lerp(1.0, 1.8, r()), lerp(0.5, 1.1, r())][cls];
    const Hh = [lerp(9, 16, r()), lerp(5, 9.5, r()), lerp(3, 5, r())][cls] * lerp(0.9, 1.1, smoothstep(-100, 0, z));
    let ok = true;
    for (let dx = -2; dx <= 2 && ok; dx++) for (let dz = -2; dz <= 2 && ok; dz++) {
      for (const q of grid.get(`${Math.floor(x / cell) + dx},${Math.floor(z / cell) + dz}`) || []) {
        if (Math.hypot(q.x - x, q.z - z) < (q.R + R) * cfg.pillars.minGapFactor * 1.6) { ok = false; break; }   // 半径和 ×0.8（截面含宽檐，再乘 1.6 留出檐口）
      }
    }
    if (!ok) continue;
    const tilt = THREE.MathUtils.degToRad(lerp(0, cfg.pillars.tiltMax, r() ** 2));
    const yaw = r() * Math.PI * 2;
    const y = dunes.height(x, z) - lerp(0.3, 0.9, r());               // 柱底埋入沙中
    const item = { x, y, z, R, H: Hh, cls, proto: Math.floor(r() * protoCount), yaw, tilt,
      tint: lerp(0.9, 1.08, r()), windLean: new THREE.Vector2(wind.x, wind.y) };
    out.push(item);
    const k = key(x, z); (grid.get(k) || grid.set(k, []).get(k)).push(item);
  }
  return out;
}

// 远景台地：复用同一批母体，放大成台地 —— 「少量资产 × 组合变化」。
// 整体放在沙尘墙体积的后面（z < -178）：沙尘自然盖在它们前面，墙低的地方台地顶部探出来，不需要任何遮挡判断
export function scatterButtes(cfg, dunes, protoCount) {
  const r = rngOf(cfg.seed + 404), out = [];
  for (let i = 0; i < cfg.buttes.count; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * lerp(8, 150, r() ** 1.2), z = lerp(-182, -210, r());   // 偏向中间：从视线通道里能看到台地剪影
    out.push({ x, y: dunes.height(x, z) - 2, z, R: lerp(8, 16, r()), H: lerp(30, 60, r()), cls: 3,
      proto: Math.floor(r() * protoCount), yaw: r() * 6.28, tilt: 0, tint: lerp(0.92, 1.04, r()) });
  }
  return out;
}

export function pillarMatrix(p, m = new THREE.Matrix4()) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.yaw, 0));
  if (p.tilt) {
    const axis = new THREE.Vector3(-(p.windLean?.y ?? 0), 0, p.windLean?.x ?? 1).normalize();   // 顺风倾斜
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, p.tilt));
  }
  return m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.R, p.H / 10, p.R));
}

// ---------------- P04 FractureMesh：平台 Voronoi 碎裂 ----------------
function clipHalf(poly, s, o) {
  const mx = (s[0] + o[0]) / 2, mz = (s[1] + o[1]) / 2, nx = o[0] - s[0], nz = o[1] - s[1], out = [];
  for (let k = 0; k < poly.length; k++) {
    const P = poly[k], Q = poly[(k + 1) % poly.length];
    const dp = (P[0] - mx) * nx + (P[1] - mz) * nz, dq = (Q[0] - mx) * nx + (Q[1] - mz) * nz;
    if (dp <= 0) out.push(P);
    if ((dp <= 0) !== (dq <= 0)) { const t = dp / (dp - dq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
  }
  return out;
}

export function fractureMesh(cfg, dunes) {
  const r = rngOf(cfg.seed + 505), n = new Noise(cfg.seed + 506);
  const F = cfg.fracture, [cx, cz] = F.center, [rx, rz] = F.radii;
  const sites = [];
  while (sites.length < F.cells) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r());
    // 不规则边界：半径带噪声
    const edge = 1 + 0.18 * n.n2(Math.cos(a) * 2, Math.sin(a) * 2);
    sites.push([cx + Math.cos(a) * rx * d * edge, cz + Math.sin(a) * rz * d * edge, d]);
  }
  const grid = new Map(), cell = 3;
  sites.forEach((s, i) => { const k = `${Math.floor(s[0] / cell)},${Math.floor(s[1] / cell)}`; (grid.get(k) || grid.set(k, []).get(k)).push(i); });
  const pos = [], nor = [], fresh = [], cellId = [], centers = [];
  const top0 = 0.25;                                                    // 平台顶面高度
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const tri = (a, b, c, f, id) => {
    const nrm = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    for (const v of [a, b, c]) { pos.push(v.x, v.y, v.z); nor.push(nrm.x, nrm.y, nrm.z); fresh.push(f); cellId.push(id); }
  };
  sites.forEach((s, i) => {
    let cand = [];
    const gx = Math.floor(s[0] / cell), gz = Math.floor(s[1] / cell);
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) cand = cand.concat(grid.get(`${gx + dx},${gz + dz}`) || []);
    cand = cand.filter(j => j !== i).sort((a, b) => ((sites[a][0] - s[0]) ** 2 + (sites[a][1] - s[1]) ** 2) - ((sites[b][0] - s[0]) ** 2 + (sites[b][1] - s[1]) ** 2)).slice(0, 14);
    let poly = [[s[0] - 6, s[1] - 6], [s[0] + 6, s[1] - 6], [s[0] + 6, s[1] + 6], [s[0] - 6, s[1] + 6]];
    for (const j of cand) { poly = clipHalf(poly, s, sites[j]); if (poly.length < 3) return; }
    const mx = poly.reduce((a, p) => a + p[0], 0) / poly.length, mz = poly.reduce((a, p) => a + p[1], 0) / poly.length;
    const edgeT = s[2];                                                 // 0 中心 → 1 边缘
    const gap = lerp(F.gap[0], F.gap[1], edgeT ** 1.5) + 0.01 * r();    // 越往外缝越宽
    const shrinkPoly = poly.map(([x, z]) => { const dx = x - mx, dz = z - mz, L = Math.hypot(dx, dz) || 1, f = Math.max(0.2, (L - gap) / L); return [mx + dx * f, mz + dz * f]; });
    const th = lerp(F.thickness[0], F.thickness[1], r());
    // 错层：每块高低略有不同，边缘的块更多下沉、倾斜
    const yTop = top0 + (r() - 0.5) * 0.12 - 0.35 * edgeT ** 3 + dunes.height(mx, mz) * 0.0;
    const tx = (r() - 0.5) * 0.06 * (0.3 + edgeT), tz = (r() - 0.5) * 0.06 * (0.3 + edgeT);
    const yAt = (x, z) => yTop + (x - mx) * tx + (z - mz) * tz;
    const chamfer = 0.035;
    const inner = shrinkPoly.map(([x, z]) => { const dx = x - mx, dz = z - mz, L = Math.hypot(dx, dz) || 1; return [x - dx / L * chamfer, z - dz / L * chamfer]; });
    const T = inner.map(([x, z]) => V(x, yAt(x, z), z));
    const E = shrinkPoly.map(([x, z]) => V(x, yAt(x, z) - chamfer, z));
    const Bt = shrinkPoly.map(([x, z]) => V(x, yAt(x, z) - th, z));
    for (let k = 1; k < T.length - 1; k++) tri(T[0], T[k + 1], T[k], 0, r());           // 顶面（风化面）
    for (let k = 0; k < T.length; k++) {
      const m = (k + 1) % T.length;
      tri(E[k], T[k], T[m], 0.4, 0); tri(E[k], T[m], E[m], 0.4, 0);                      // 倒角
      tri(Bt[k], E[k], E[m], 1, 0); tri(Bt[k], E[m], Bt[m], 1, 0);                       // 侧面（新鲜断面）
    }
    centers.push({ x: mx, z: mz, y: yTop, r: Math.sqrt(Math.abs(polyArea(shrinkPoly)) / Math.PI) });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aFresh", new THREE.Float32BufferAttribute(fresh, 1));
  g.setAttribute("aCell", new THREE.Float32BufferAttribute(cellId, 1));
  g.computeBoundingSphere();
  return { geometry: g, centers };
}
function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }

// ---------------- P05 多尺度碎石：8 种原型 ----------------
export function debrisPrototypes(seed) {
  const kinds = [
    { name: "扁片", s: [1.3, 0.35, 1.0] }, { name: "薄片", s: [1.6, 0.25, 0.8] },
    { name: "尖块", s: [1.8, 0.7, 0.6], sharp: 0.35 }, { name: "楔块", s: [1.2, 0.8, 0.7], sharp: 0.25 },
    { name: "厚块", s: [1.0, 0.85, 1.0] }, { name: "方块", s: [1.1, 0.75, 0.95], sharp: 0.15 },
    { name: "圆蚀块", s: [1.0, 0.7, 1.0], round: true }, { name: "卵石", s: [1.2, 0.6, 0.9], round: true }];
  return kinds.map((k, i) => {
    const r = rngOf(seed + 900 + i), n = new Noise(seed + 950 + i);
    const build = detail => {
      let g = new THREE.IcosahedronGeometry(1, detail);
      const p = g.attributes.position;
      for (let v = 0; v < p.count; v++) {
        const x = p.getX(v), y = p.getY(v), z = p.getZ(v);
        let f = 1 + (k.round ? 0.08 : 0.22) * n.n3(x * 1.7, y * 1.7, z * 1.7);
        if (k.sharp && x > 0.3) f *= 1 + k.sharp * (x - 0.3);
        p.setXYZ(v, x * f * k.s[0], y * f * k.s[1], z * f * k.s[2]);
      }
      // 二十面体本身是「不共享顶点」的：直接算法线 = 硬边（适合有棱角的碎块）；圆蚀块先焊接顶点再算 → 圆滑
      if (k.round) { g.deleteAttribute("normal"); g.deleteAttribute("uv"); g = mergeVertices(g); }
      g.computeVertexNormals();
      g.translate(0, -0.15 * k.s[1], 0);                                    // 原点略高于底部 → 实例放下去会埋一点
      return g;
    };
    return { ...k, near: build(1), far: build(0) };
  });
}

export function scatterDebris(cfg, dunes, pillars, platformCenters) {
  const r = rngOf(cfg.seed + 606), out = [];
  const N = cfg.debris.count, [pBig, pMid] = cfg.debris.sizeMix;
  const p = dunes.platform;
  for (let i = 0; i < N * 6 && out.length < N; i++) {
    const u = r();
    const cls = u < pBig ? 0 : u < pBig + pMid ? 1 : 2;                  // 大 3% / 中 17% / 小 80%
    const size = cls === 0 ? lerp(0.6, 1.5, r()) : cls === 1 ? lerp(0.15, 0.6, r()) : lerp(0.02, 0.15, r());
    let x, z;
    const mode = r();
    if (mode < 0.55 && pillars.length) {                                 // 崖脚：岩柱周围，背风侧更多
      const P = pillars[Math.floor(r() * pillars.length)];
      const a = r() * Math.PI * 2, d = P.R * lerp(1.0, 2.6, r() ** 0.7);
      x = P.x + Math.cos(a) * d + dunes.wind.x * d * 0.4; z = P.z + Math.sin(a) * d + dunes.wind.y * d * 0.4;
    } else if (mode < 0.75) {                                             // 平台边缘
      const a = r() * Math.PI * 2, d = lerp(0.85, 1.3, r());
      x = p.cx + Math.cos(a) * p.rx * d; z = p.cz + Math.sin(a) * p.rz * d;
    } else {                                                              // 风道里零星散落
      x = lerp(-70, 70, r()); z = lerp(-95, 60, r());
    }
    if (cls < 2 && Math.abs(x) < 8 && z > -60 && z < 40) continue;      // 大中块不挡主视野
    if (cls === 2 && Math.hypot(x - 0, z - 50) > 70) continue;           // 小颗粒只放在镜头附近（远处看不见，省三角形）
    const y = dunes.height(x, z);
    out.push({ x, y: y - size * 0.15, z, size, cls, proto: Math.floor(r() * 8),
      rot: new THREE.Euler(r() * 0.5, r() * 6.28, r() * 0.5) });
  }
  return out;
}
