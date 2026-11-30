// 几何：A01 地形分块（24 块）+ 远处裙边、A02 唇缘扫掠、A03 晶柱、A04 盐壳、A06 廊桥、A07 远脊。
// 所有高度都从 terrain（唯一高度函数）取；散布都过 EDT 净空检查（P07）。
import * as THREE from "three";
import { rngOf, lerp, clamp, smoothstep, Noise } from "./noise.js";

const W = (x, y, z) => new THREE.Vector3(x, z, -y);        // 手册 → 世界

// 高度函数的解析法线（各块共用同一个函数，所以块与块之间法线连续、没有接缝）
function normalAt(T, x, y, e = 0.25) {
  const hx = T.heightM(x + e, y) - T.heightM(x - e, y), hy = T.heightM(x, y + e) - T.heightM(x, y - e);
  // 世界：dX = x，dZ = -y
  return new THREE.Vector3(-hx, 2 * e, hy).normalize();
}

// ---------------- 地形：6×4 = 24 块，每块 20×20 m，0.5 m 一格（手册 A01：0.5 m 采样、24 块）----------------
export function terrainChunks(T, mat, step = 0.5) {
  const group = new THREE.Group(); group.name = "Terrain";
  const [x0, x1] = T.cfg.world.x, [y0, y1] = T.cfg.world.y, cs = 20;
  for (let cy = y0; cy < y1; cy += cs) for (let cx = x0; cx < x1; cx += cs) {
    const n = Math.round(cs / step), pos = [], nor = [], idx = [], uv = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = cx + i * step, y = cy + j * step, h = T.heightM(x, y), nn = normalAt(T, x, y);
      pos.push(x, h, -y); nor.push(nn.x, nn.y, nn.z); uv.push(...T.uvOf(x, y));
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = true; m.name = `chunk_${(cx - x0) / cs}_${(cy - y0) / cs}`;
    group.add(m);
  }
  return group;
}

// 远处裙边：从设计区边界一圈圈向外放大，点数逐步减半（内圈和地形块边缘的点完全重合，无缝）
export function terrainSkirt(T, mat) {
  const [x0, x1] = T.cfg.world.x, [y0, y1] = T.cfg.world.y, step = 0.5, P0 = [];
  for (let x = x0; x < x1; x += step) P0.push([x, y0]);
  for (let y = y0; y < y1; y += step) P0.push([x1, y]);
  for (let x = x1; x > x0; x -= step) P0.push([x, y1]);
  for (let y = y1; y > y0; y -= step) P0.push([x0, y]);
  const rings = [[1, 1], [1.012, 1], [1.03, 2], [1.06, 2], [1.1, 4], [1.18, 4], [1.3, 8], [1.5, 8], [1.85, 16], [2.4, 16], [3.2, 32], [4.4, 32], [6, 32]];
  const pos = [], nor = [], idx = [], start = [], uv = [];
  for (const [s, f] of rings) {
    start.push(pos.length / 3);
    for (let i = 0; i < P0.length; i += f) {
      const x = P0[i][0] * s, y = P0[i][1] * s, h = T.heightM(x, y), nn = normalAt(T, x, y, s > 1.2 ? 2 : 0.25);
      pos.push(x, h, -y); nor.push(nn.x, nn.y, nn.z); uv.push(...T.uvOf(x, y));
    }
  }
  const tri = (a, b, c) => {                                          // 自动保证朝上
    const ay = pos[a * 3 + 1], ax = pos[a * 3], az = pos[a * 3 + 2];
    const ux = pos[b * 3] - ax, uz = pos[b * 3 + 2] - az, vx = pos[c * 3] - ax, vz = pos[c * 3 + 2] - az;
    if (uz * vx - ux * vz > 0) idx.push(a, b, c); else idx.push(a, c, b); void ay;
  };
  for (let r = 0; r < rings.length - 1; r++) {
    const na = P0.length / rings[r][1], nb = P0.length / rings[r + 1][1], A = start[r], B = start[r + 1];
    if (na === nb) for (let i = 0; i < na; i++) { const i1 = (i + 1) % na; tri(A + i, A + i1, B + i); tri(A + i1, B + i1, B + i); }
    else for (let c = 0; c < nb; c++) {
      const f0 = A + 2 * c, f1 = A + (2 * c + 1) % na, f2 = A + (2 * c + 2) % na, c0 = B + c, c1 = B + (c + 1) % nb;
      tri(f0, f1, c0); tri(f1, f2, c0); tri(f2, c1, c0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.name = "TerrainSkirt";
  return m;
}

// ---------------- A02 唇缘：沿等值线扫掠截面（顶面圆拱、内侧外挑、立面垂帘落到下一层）----------------
export function lipMeshes(T, mat, contours) {
  const noise = new Noise(T.cfg.seed + 11), LW = T.cfg.terraces.lipWidth, LH = T.cfg.terraces.lipHeight;
  const pos = [], idx = [];
  let base = 0;
  for (const c of contours) {
    const P = c.pts, n = P.length, drop = c.next - c.level;
    const verts = [];
    let arc = 0;
    for (let i = 0; i < n; i++) {
      const p = P[i], pn = P[(i + 1) % n], pp = P[(i - 1 + n) % n];
      if (i > 0) arc += Math.hypot(p[0] - pp[0], p[1] - pp[1]);
      const g = T.gradU(p[0], p[1]); let gl = Math.hypot(g[0], g[1]) || 1;
      let ox = -g[0] / gl, oy = -g[1] / gl;                            // 指向台面（u 减小）
      if (!Number.isFinite(ox)) { const tx = pn[0] - pp[0], ty = pn[1] - pp[1], tl = Math.hypot(tx, ty) || 1; ox = ty / tl; oy = -tx / tl; }
      const nA = 0.5 + 0.5 * noise.n2(arc * 0.18 + c.k * 7, c.k), nB = 0.5 + 0.5 * noise.n2(arc * 0.31 + 40, c.k * 3);
      const w = lerp(LW[0], LW[1], nA), h = lerp(LH[0] + 0.05, LH[1], nB);
      const lobe = Math.max(0, noise.n2(arc * 0.45, c.k * 5 + 2)) * 0.09;        // 垂帘上的钟乳状起伏
      const prof = [[w * 0.95, -0.07], [w * 0.85, h * 0.55], [w * 0.6, h * 0.93], [w * 0.3, h], [0.02, h * 0.9], [-0.1, h * 0.6], [-0.15 - lobe * 0.5, h * 0.15],
        [-0.2 - lobe, drop * 0.45], [-0.34 - lobe * 0.6, drop - 0.06]];
      for (const [d, y] of prof) verts.push([p[0] + ox * d, p[1] + oy * d, c.level + y]);
    }
    const m = 9;
    for (const v of verts) pos.push(v[0], v[2], -v[1]);
    const segs = c.closed ? n : n - 1;
    // 判断绕向：用一段的叉积看顶面法线朝向
    const a0 = verts[3], a1 = verts[m + 3], b0 = verts[2];
    const e1 = [a1[0] - a0[0], a1[2] - a0[2], -(a1[1] - a0[1])], e2 = [b0[0] - a0[0], b0[2] - a0[2], -(b0[1] - a0[1])];
    const flip = (e1[2] * e2[0] - e1[0] * e2[2]) < 0;
    for (let i = 0; i < segs; i++) {
      const i1 = (i + 1) % n;
      for (let k = 0; k < m - 1; k++) {
        const a = base + i * m + k, b = base + i1 * m + k, cc = base + i * m + k + 1, d = base + i1 * m + k + 1;
        if (flip) idx.push(a, cc, b, b, cc, d); else idx.push(a, b, cc, b, d, cc);
      }
    }
    base += n * m;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, mat); mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = "TerraceLips";
  return mesh;
}

// ---------------- A03 晶柱原型：六棱 / 五棱 × 平顶 / 尖顶，带倒角，平直法线（矿物的硬棱）----------------
function prismProto(sides, tip, bevel = 0.1, bevelY = 0.035) {
  const pos = [], ring = (r, y) => Array.from({ length: sides }, (_, i) => { const a = (i / sides) * Math.PI * 2 + 0.3; return [Math.cos(a) * r, y, Math.sin(a) * r]; });
  const R0 = ring(1, -0.12), R1 = ring(1, 1 - bevelY), R2 = ring(1 - bevel, 1);
  const quad = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    quad(R0[i], R1[i], R1[j], R0[j]);
    quad(R1[i], R2[i], R2[j], R1[j]);
  }
  const top = [0, tip ? 1 + 0.55 * (1 - bevel) : 1, 0];
  for (let i = 0; i < sides; i++) { const j = (i + 1) % sides; pos.push(...R2[i], ...top, ...R2[j]); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  // 统一外向：检查每个三角形，法线朝内的翻过来
  const p = g.attributes.position.array;
  for (let t = 0; t < p.length; t += 9) {
    const ax = p[t], ay = p[t + 1], az = p[t + 2];
    const ux = p[t + 3] - ax, uy = p[t + 4] - ay, uz = p[t + 5] - az, vx = p[t + 6] - ax, vy = p[t + 7] - ay, vz = p[t + 8] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const cx = (ax + p[t + 3] + p[t + 6]) / 3, cy = (ay + p[t + 4] + p[t + 7]) / 3 - 0.5, cz = (az + p[t + 5] + p[t + 8]) / 3;
    if (nx * cx + ny * cy + nz * cz < 0) for (let q = 0; q < 3; q++) { const tmp = p[t + 3 + q]; p[t + 3 + q] = p[t + 6 + q]; p[t + 6 + q] = tmp; }
  }
  g.computeVertexNormals();
  return g;
}

export function crystalColumns(T, mat, maxCount) {
  const C = T.cfg.columns, rnd = rngOf(T.cfg.seed + 303), br = T.cfg.terraces.breaks;
  const protos = [prismProto(6, false), prismProto(6, true), prismProto(5, false), prismProto(5, true)];
  const items = [], groups = [];
  const okSpot = (x, y, r) => {
    if (!T.inGrid(x, y)) return false;
    if (T.clearance(x, y) < T.cfg.path.clearance + r) return false;   // EDT：步道外再留 0.5 m 净空
    const n = T.nearest(x, y);
    if (n.shelf === -2 || n.shelf === 4) return false;                // 立面和池底不长
    for (const b of br) if (Math.abs(n.u - b) < 0.035) return false;  // 不压唇缘线
    return true;
  };
  for (const cl of C.clusters) {
    let made = 0, tries = 0;
    while (made < cl.groups && tries++ < cl.groups * 40) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * cl.r, gx = cl.c[0] + Math.cos(a) * d, gy = cl.c[1] + Math.sin(a) * d;
      if (!okSpot(gx, gy, 0.8)) continue;
      if (groups.some(g => Math.hypot(g.x - gx, g.y - gy) < 1.5)) continue;   // 晶簇中心最小间距 1.5 m
      groups.push({ x: gx, y: gy }); made++;
      const members = 4 + Math.floor(rnd() * 9), scale = lerp(0.55, 1, rnd()) * (0.75 + 0.25 * cl.big);
      for (let m = 0; m < members; m++) {
        const ma = rnd() * Math.PI * 2, md = m === 0 ? 0 : Math.sqrt(rnd()) * 0.55 * scale;
        const x = gx + Math.cos(ma) * md, y = gy + Math.sin(ma) * md;
        const dia = clamp(lerp(C.diameter[0], C.diameter[1], Math.pow(rnd(), 1.4) * scale * (m === 0 ? 1.3 : 1)), C.diameter[0], C.diameter[1]);
        const hgt = clamp(lerp(C.height[0], C.height[1], Math.pow(rnd(), 0.9) * scale * (m === 0 ? 1.25 : 0.85)) * (1 - md * 0.6), C.height[0], C.height[1]);
        if (!okSpot(x, y, dia / 2)) continue;
        if (hgt < dia * 1.8) continue;                                   // 柱状：高至少是直径的 1.8 倍，不长成「金字塔」
        const tilt = (m === 0 ? 0.04 : 0.06 + 0.22 * (md / (0.55 * scale + 1e-3))) + rnd() * 0.05;   // 外围的柱子向外放射
        items.push({ x, y, dia, hgt, tilt, dir: md > 0 ? ma : rnd() * 6.28, spin: rnd() * 6.28, proto: Math.floor(rnd() * 4) });
        if (items.length >= C.max) break;
      }
      if (items.length >= C.max) break;
    }
  }
  const meshes = protos.map((g, i) => {
    const list = items.filter(it => it.proto === i), im = new THREE.InstancedMesh(g, mat, Math.max(1, list.length));
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
    list.forEach((it, k) => {
      const h = T.heightM(it.x, it.y);
      p.set(it.x, h - 0.04, -it.y);
      const axis = new THREE.Vector3(Math.cos(it.dir), 0, -Math.sin(it.dir)).cross(new THREE.Vector3(0, 1, 0)).normalize();
      q.setFromAxisAngle(axis, -it.tilt).multiply(new THREE.Quaternion().setFromEuler(e.set(0, it.spin, 0)));
      s.set(it.dia / 2, it.hgt, it.dia / 2);
      M.compose(p, q, s); im.setMatrixAt(k, M);
    });
    im.count = list.length; im.userData.full = list.length;
    im.castShadow = true; im.receiveShadow = true; im.name = `Crystal_${["hexFlat", "hexTip", "pentFlat", "pentTip"][i]}`;
    im.computeBoundingSphere();
    return im;
  });
  return { meshes, items, groups };
}

// ---------------- A04 盐壳：4 种原型（多边形板、碎块、压力脊、立方晶粒团）----------------
function crustProtos() {
  const plate = new THREE.CylinderGeometry(1, 0.92, 0.12, 7, 1); plate.translate(0, 0.02, 0);
  const pp = plate.attributes.position; for (let i = 0; i < pp.count; i++) { const x = pp.getX(i), z = pp.getZ(i), r = Math.hypot(x, z); if (pp.getY(i) > 0 && r > 0.5) pp.setY(i, pp.getY(i) + 0.08 * r); }   // 边缘上翻
  const chunk = new THREE.BoxGeometry(1, 0.25, 0.7, 1, 1, 1); chunk.rotateZ(0.25); chunk.translate(0, 0.05, 0);
  const ridge = new THREE.CylinderGeometry(1, 1, 1, 3, 1); ridge.rotateZ(Math.PI / 2); ridge.rotateX(-Math.PI / 2); ridge.scale(1.4, 0.28, 0.5); ridge.translate(0, 0.06, 0);   // 低矮的压力脊（三棱，脊线朝上）
  const cubes = []; const r = rngOf(9);
  for (let i = 0; i < 6; i++) { const s = 0.16 + r() * 0.22, b = new THREE.BoxGeometry(s, s, s); b.rotateY(r() * 1.5); b.rotateX((r() - 0.5) * 0.5); b.translate((r() - 0.5) * 0.8, s * 0.35, (r() - 0.5) * 0.8); cubes.push(b.toNonIndexed()); }
  const merged = mergeNonIndexed(cubes);
  return [plate, chunk, ridge, merged].map(g => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute("uv"); n.computeVertexNormals(); return n; });
}
function mergeNonIndexed(list) {
  const total = list.reduce((s, g) => s + g.attributes.position.count, 0), pos = new Float32Array(total * 3); let o = 0;
  for (const g of list) { pos.set(g.attributes.position.array, o); o += g.attributes.position.array.length; }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); return g;
}

export function saltCrust(T, mat, maxCount) {
  const C = T.cfg.crust, rnd = rngOf(T.cfg.seed + 404), protos = crustProtos(), br = T.cfg.terraces.breaks;
  const items = []; let tries = 0;
  const [x0, x1] = T.cfg.world.x, [y0, y1] = T.cfg.world.y;
  while (items.length < C.max && tries++ < C.max * 30) {
    const x = lerp(x0 + 2, x1 - 2, rnd()), y = lerp(y0 + 2, y1 - 2, rnd()), n = T.nearest(x, y);
    // 密度：池岸（u 在 -0.5…0.1）和台面最密，开阔平原稀疏
    const wDen = n.u > -0.5 && n.u < 0.1 ? 1 : n.shelf >= 0 && n.shelf < 4 ? 0.7 : 0.18;
    if (rnd() > wDen) continue;
    if (n.shelf === -2 || n.shelf === 4) continue;
    if (br.some(b => Math.abs(n.u - b) < 0.03)) continue;
    const size = lerp(C.size[0], C.size[1], Math.pow(rnd(), 2.2));
    if (T.clearance(x, y) < T.cfg.path.clearance + size * 0.6) continue;
    items.push({ x, y, size, proto: rnd() < 0.42 ? 0 : rnd() < 0.5 ? 3 : rnd() < 0.6 ? 1 : 2, rot: rnd() * 6.28, tilt: (rnd() - 0.5) * 0.25 });
  }
  const meshes = protos.map((g, i) => {
    const list = items.filter(it => it.proto === i), im = new THREE.InstancedMesh(g, mat, Math.max(1, list.length));
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    list.forEach((it, k) => {
      const nn = normalAt(T, it.x, it.y);
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nn).multiply(new THREE.Quaternion().setFromEuler(e.set(it.tilt, it.rot, 0)));
      const sy = i === 0 ? it.size * 0.6 : it.size;
      M.compose(new THREE.Vector3(it.x, T.heightM(it.x, it.y) - 0.015, -it.y), q, new THREE.Vector3(it.size, sy, it.size)); im.setMatrixAt(k, M);
    });
    im.count = list.length; im.userData.full = list.length; im.castShadow = i !== 0; im.receiveShadow = true; im.name = `Crust_${["plate", "chunk", "ridge", "cubes"][i]}`;
    im.computeBoundingSphere();
    return im;
  });
  return { meshes, items };
}

// ---------------- A06 廊桥：桥面板 + 立柱两种原型，栏杆 1.1 m ----------------
export function bridge(T, mat) {
  const S = T.pathSamples, runs = [];
  let cur = null;
  S.forEach((s, i) => { if (s.bridge) { if (!cur || i !== cur.end + 1) { cur = { start: i, end: i }; runs.push(cur); } else cur.end = i; } });
  const group = new THREE.Group(); group.name = "Bridge";
  const plank = new THREE.BoxGeometry(1, 1, 1), post = new THREE.BoxGeometry(1, 1, 1);
  const pl = [], po = [], half = T.cfg.path.width / 2, rail = T.cfg.path.railing;
  for (const r of runs) {
    // 两端各向外多铺 1.2 m，压在岸上
    const a = Math.max(0, r.start - 6), b = Math.min(S.length - 1, r.end + 6);
    for (let i = a; i < b; i++) {
      const s = S[i], s2 = S[i + 1], dir = Math.atan2(s2.y - s.y, s2.x - s.x), mid = { x: (s.x + s2.x) / 2, y: (s.y + s2.y) / 2, h: (s.h + s2.h) / 2 };
      if (i % 1 === 0) pl.push({ p: W(mid.x, mid.y, mid.h + 0.09), rot: dir, s: [0.17, 0.06, T.cfg.path.width + 0.2] });
      if ((i - a) % 5 === 0) for (const side of [-1, 1]) {            // 纵梁
        const px = -Math.sin(dir) * side * (half - 0.25), py = Math.cos(dir) * side * (half - 0.25);
        pl.push({ p: W(mid.x + px, mid.y + py, mid.h - 0.06), rot: dir, s: [1.05, 0.16, 0.14] });
      }
      if ((i - a) % 9 === 0) for (const side of [-1, 1]) {            // 栏杆立柱 + 扶手
        const px = -Math.sin(dir) * side * half, py = Math.cos(dir) * side * half;
        po.push({ p: W(mid.x + px, mid.y + py, mid.h + 0.06 + rail / 2), rot: dir, s: [0.07, rail, 0.07] });
        po.push({ p: W(mid.x + px, mid.y + py, mid.h + 0.06 + rail), rot: dir, s: [1.85, 0.06, 0.08], off: 0.9 });
        po.push({ p: W(mid.x + px, mid.y + py, mid.h + 0.06 + rail * 0.5), rot: dir, s: [1.85, 0.035, 0.04], off: 0.9 });
      }
      if ((i - a) % 18 === 9 && s.bridge) for (const side of [-1, 1]) { // 桥墩：落到台面
        const px = -Math.sin(dir) * side * (half - 0.25), py = Math.cos(dir) * side * (half - 0.25), gx = mid.x + px, gy = mid.y + py;
        const top = mid.h - 0.1, bot = T.heightM(gx, gy) - 0.2, hh = top - bot;
        if (hh > 0.2) po.push({ p: W(gx, gy, bot + hh / 2), rot: dir, s: [0.22, hh, 0.22] });
      }
    }
  }
  const mk = (geo, list, name) => {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length)), M = new THREE.Matrix4(), q = new THREE.Quaternion();
    list.forEach((it, k) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), it.rot);
      const p = it.p.clone();
      if (it.off) p.add(new THREE.Vector3(Math.cos(it.rot), 0, -Math.sin(it.rot)).multiplyScalar(it.off));
      M.compose(p, q, new THREE.Vector3(...it.s)); im.setMatrixAt(k, M);
    });
    im.count = list.length; im.castShadow = true; im.receiveShadow = true; im.name = name; im.computeBoundingSphere(); return im;
  };
  group.add(mk(plank, pl, "BridgeDeck"), mk(post, po, "BridgePosts"));
  return { group, runs };
}

// ---------------- A07 远脊：4 种低模变体，环绕一圈 ≤40 个 ----------------
export function farRidges(T, mat) {
  const R = T.cfg.ridges, rnd = rngOf(T.cfg.seed + 707), noise = new Noise(T.cfg.seed + 70);
  const variants = [0, 1, 2, 3].map(v => {
    const g = new THREE.PlaneGeometry(1, 1, 40, 10); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), w = p.getZ(i);
      const along = Math.sin(Math.PI * (u + 0.5)) ** (0.6 + v * 0.2);
      const crest = Math.exp(-((w + 0.08 * Math.sin(u * 9 + v)) ** 2) / (0.045 + 0.02 * v));
      const rid = 1 - Math.abs(noise.n2(u * (4 + v) + v * 10, w * 3));
      p.setY(i, Math.max(0, along * crest * (0.65 + 0.45 * rid) + 0.06 * noise.n2(u * 20, w * 20 + v) * crest) - 0.02);
    }
    g.computeVertexNormals(); return g;
  });
  const meshes = variants.map((g, vi) => {
    const im = new THREE.InstancedMesh(g, mat, 10), M = new THREE.Matrix4(), q = new THREE.Quaternion();
    let k = 0;
    for (let i = vi; i < R.max; i += 4) {
      const a = (i / R.max) * Math.PI * 2 + rnd() * 0.12, d = lerp(R.ring[0], R.ring[1], rnd());
      const x = Math.cos(a) * d * 1.25, y = Math.sin(a) * d * 0.95, len = lerp(80, 170, rnd()), hgt = lerp(7, 22, rnd()) * (d / R.ring[1] * 0.6 + 0.5);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a + Math.PI / 2 + (rnd() - 0.5) * 0.5);
      M.compose(new THREE.Vector3(x, T.heightM(x, y) - 1.5, -y), q, new THREE.Vector3(len, hgt, len * lerp(0.35, 0.6, rnd()))); im.setMatrixAt(k++, M);
    }
    im.count = k; im.name = `Ridge_${vi}`; im.computeBoundingSphere(); return im;
  });
  return meshes;
}

// 高度贴图（R 高度、G 积水面、B 池场 u、A 到步道中心线距离），半浮点 + 线性过滤
export function heightTexture(T) {
  const N = T.nx * T.ny, data = new Uint16Array(N * 4), h = THREE.DataUtils.toHalfFloat;
  for (let k = 0; k < N; k++) { data[k * 4] = h(T.H[k]); data[k * 4 + 1] = h(T.P[k]); data[k * 4 + 2] = h(T.U[k]); data[k * 4 + 3] = h(Math.min(T.DC[k], 60)); }
  const tex = new THREE.DataTexture(data, T.nx, T.ny, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  // 纹素中心对齐：uv = (m - x0 + cell/2) / (n·cell)
  const bounds = new THREE.Vector4(T.x0 - T.cell / 2, T.y0 - T.cell / 2, T.nx * T.cell, T.ny * T.cell);
  return { tex, bounds };
}

// 导出用：把地面颜色烘成一张贴图（导出时刻的潮位）。规则和着色器一致：盐壳、阶地奶油色、步道、积水、水下青色、湿痕。
// 盐壳多边形和细裂纹是逐像素着色器细节，这里只烘大尺度颜色（贴图 0.125 m 一像素）。
export function bakeTerrainAlbedo(T, tide, scale = 2) {
  const W = (T.nx - 1) * scale, H = (T.ny - 1) * scale, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d"), img = ctx.createImageData(W, H), d = img.data, half = T.cfg.path.width / 2, noise = new Noise(T.cfg.seed + 5);
  const lin2s = v => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const x = T.x0 + (px + 0.5) / scale * T.cell, y = T.y0 + (py + 0.5) / scale * T.cell;
    const h = T.sampleGrid(T.H, x, y), u = T.sampleGrid(T.U, x, y), dc = T.sampleGrid(T.DC, x, y), pud = T.sampleGrid(T.P, x, y);
    const n = 0.92 + 0.1 * (0.5 + 0.5 * noise.fbm2(x * 0.35, y * 0.35, 3));
    let c = [0.815 * n, 0.76 * n, 0.58 * n];
    const inPool = smoothstep(-0.05, 0.12, u) * 0.5; c = c.map((v, i) => lerp(v, [0.78, 0.7, 0.52][i], inPool));
    const path = 1 - smoothstep(half - 0.15, half + 0.35, dc); c = c.map((v, i) => lerp(v, [0.6, 0.55, 0.45][i], path * 0.9));
    if (pud > -50 && h < pud && pud > tide + 0.01) c = c.map((v, i) => v * [0.72, 0.9, 0.88][i]);
    if (h < tide) { const wd = tide - h; c = c.map((v, i) => v * 0.9 * Math.exp(-wd * [1.1, 0.32, 0.38][i])); }
    else { const wet = 1 - smoothstep(tide, tide + 0.25, h); c = c.map((v, i) => lerp(v, lerp(v * 0.6, [0.178, 0.3, 0.262][i], 0.3), wet)); }
    const k = ((H - 1 - py) * W + px) * 4;                               // 画布第 0 行在上：贴图 v 向上
    d[k] = lin2s(c[0]); d[k + 1] = lin2s(c[1]); d[k + 2] = lin2s(c[2]); d[k + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.name = "TerrainAlbedo";
  return tex;
}
