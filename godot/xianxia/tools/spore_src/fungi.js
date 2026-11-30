// P03–P06：RevolveMesh（菌盖旋转曲面）、StemSweep（菌柄曲线扫掠）、RadialArray（放射菌褶）、PrototypeBank（物种原型 × 3 档 LOD）
// 每个顶点都带「生长」所需的数据：属于菌柄还是菌盖、闭合（幼体）时的位置、菌柄顶端位置 —— 生长动画完全在 GPU 顶点着色器里算，
// 共享同一份网格的 300 多株菌菇各自处在不同的生长阶段（P09）。
import * as THREE from "three";
import { Noise, rngOf, lerp, clamp, smoothstep, periodicNoise, TAU } from "./noise.js";

// ---------------- 物种表：截面控制点（单位半径 R=1，y 向上）+ 尺寸 + 外观 ----------------
// outer：顶面，从轴心到菌盖边缘；under：下表面，从边缘回到菌柄连接处。两条线合起来是一个有厚度的闭合截面（P03 步骤 01）。
export const SPECIES = {
  amber: {
    name: "琥珀小菇", latin: "Mycena 型", R: 0.1, H: 0.42, stem: { rBase: 0.012, rTop: 0.0085, bend: 0.22, bulb: 0.25 },
    outer: [[0, 1.0], [0.18, 0.97], [0.42, 0.84], [0.66, 0.58], [0.86, 0.27], [0.97, 0.05], [1.0, -0.07]],
    under: [[0.95, -0.05], [0.8, 0.16], [0.55, 0.42], [0.3, 0.58], [0.13, 0.63]],
    gills: { type: "gill", n: 34, depth: 0.32 }, opens: true, wob: 0.05, thin: 1.0,
  },
  glow: {
    name: "夜光小菇", latin: "Mycena chlorophos 型", R: 0.045, H: 0.15, stem: { rBase: 0.0055, rTop: 0.004, bend: 0.25, bulb: 0.2 },
    outer: [[0, 0.85], [0.25, 0.8], [0.55, 0.55], [0.82, 0.22], [0.98, 0.0], [1.0, -0.08]],
    under: [[0.95, -0.06], [0.7, 0.18], [0.4, 0.42], [0.15, 0.52]],
    gills: { type: "gill", n: 26, depth: 0.3 }, opens: true, wob: 0.06, thin: 0.9, glows: true,
  },
  parasol: {
    name: "大伞菌", latin: "Macrolepiota 型", R: 0.55, H: 1.55, stem: { rBase: 0.05, rTop: 0.03, bend: 0.08, bulb: 0.6, ring: 0.8 },
    outer: [[0, 0.3], [0.08, 0.32], [0.17, 0.26], [0.4, 0.21], [0.7, 0.13], [0.92, 0.035], [1.0, -0.045]],
    under: [[0.97, -0.035], [0.75, 0.04], [0.45, 0.09], [0.2, 0.11], [0.08, 0.1]],
    gills: { type: "gill", n: 70, depth: 0.075 }, opens: true, wob: 0.035, thin: 0.45,
  },
  bolete: {
    name: "牛肝菌", latin: "Boletus 型", R: 0.26, H: 0.3, stem: { rBase: 0.09, rTop: 0.06, bend: 0.05, bulb: 0.55 },
    outer: [[0, 0.72], [0.3, 0.68], [0.6, 0.52], [0.85, 0.3], [0.98, 0.1], [1.0, 0.0]],
    under: [[0.96, -0.045], [0.85, -0.07], [0.6, -0.07], [0.38, -0.035], [0.24, 0.0]],
    gills: { type: "pore" }, opens: false, wob: 0.03, thin: 0.12,
  },
  chanterelle: {
    name: "鸡油菌", latin: "Cantharellus 型", R: 0.16, H: 0.15, stem: { rBase: 0.03, rTop: 0.042, bend: 0.12, bulb: 0.1 },
    outer: [[0, 0.02], [0.2, 0.06], [0.5, 0.16], [0.8, 0.28], [0.97, 0.33], [1.0, 0.27]],
    under: [[0.96, 0.21], [0.75, 0.11], [0.5, -0.03], [0.32, -0.17], [0.22, -0.3]],
    gills: { type: "ridge", n: 22 }, opens: true, wob: 0.13, thin: 0.35,
  },
  inkcap: {
    name: "毛头鬼伞", latin: "Coprinus 型", R: 0.085, H: 0.5, stem: { rBase: 0.02, rTop: 0.014, bend: 0.1, bulb: 0.3 },
    outer: [[0, 1.55], [0.3, 1.5], [0.62, 1.32], [0.85, 0.95], [0.95, 0.5], [0.98, 0.1], [0.95, -0.16]],
    under: [[0.88, -0.13], [0.84, 0.4], [0.7, 0.95], [0.45, 1.25], [0.12, 1.3]],
    gills: { type: "hidden" }, opens: false, wob: 0.04, thin: 0.4,
  },
  puffball: {
    name: "马勃", latin: "Lycoperdon 型", R: 0.11, H: 0, stem: null,
    outer: [[0, 0.96], [0.35, 0.92], [0.7, 0.74], [0.92, 0.46], [1.0, 0.16], [0.9, -0.12], [0.62, -0.28], [0.32, -0.36], [0.0, -0.38]],
    under: [], gills: { type: "none" }, opens: false, wob: 0.06, thin: 0.15, base: 0.36,
  },
  bracket: {
    name: "层孔菌", latin: "Trametes 型", R: 0.2, H: 0, stem: null, arc: 0.62,
    outer: [[0.02, 0.15], [0.35, 0.145], [0.7, 0.1], [0.93, 0.035], [1.0, -0.01]],
    under: [[0.96, -0.04], [0.6, -0.06], [0.2, -0.07], [0.02, -0.06]],
    gills: { type: "pore" }, opens: false, wob: 0.08, thin: 0.25, tiers: 2,
  },
};
export const SPECIES_KEYS = Object.keys(SPECIES);

// Catmull-Rom 重采样：控制点 → 平滑的截面折线（按弧长均匀取点）
function resample(pts, n) {
  if (pts.length < 2) return pts.slice();
  const dense = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let k = 0; k < 12; k++) {
      const t = k / 12, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  dense.push(pts[pts.length - 1]);
  const L = [0]; for (let i = 1; i < dense.length; i++) L.push(L[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const out = [];
  for (let j = 0; j < n; j++) {
    const s = (j / (n - 1)) * L[L.length - 1];
    let k = 1; while (k < L.length - 1 && L[k] < s) k++;
    const t = (s - L[k - 1]) / Math.max(1e-9, L[k] - L[k - 1]);
    out.push([lerp(dense[k - 1][0], dense[k][0], t), lerp(dense[k - 1][1], dense[k][1], t)]);
  }
  return out;
}

// 幼体（闭合）位置：边缘向下、向内收拢，菌盖像一颗蛋包住菌柄顶端；不会张开的物种只是整体缩小
function closedOf(sp, r, y) {
  if (!sp.opens) return [r * 0.62, y * 0.75];
  return [r * (0.42 + 0.12 * (1 - r)), y * 1.22 - 0.55 * r * r];
}

// 几何收集器：顶点 + 生长属性
class Builder {
  constructor() { this.pos = []; this.part = []; this.rel = []; this.cap = []; this.thick = []; this.idx = []; }
  v(p, part, rel, cap, thick) { this.pos.push(p.x, p.y, p.z); this.part.push(part); this.rel.push(rel.x, rel.y, rel.z); this.cap.push(cap[0], cap[1]); this.thick.push(thick); return this.pos.length / 3 - 1; }
  geometry(tip) {
    const g = new THREE.BufferGeometry();
    const n = this.pos.length / 3;
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("aPart", new THREE.Float32BufferAttribute(this.part, 1));
    g.setAttribute("aCapRel", new THREE.Float32BufferAttribute(this.rel, 3));
    g.setAttribute("aCap", new THREE.Float32BufferAttribute(this.cap, 2));
    g.setAttribute("aThick", new THREE.Float32BufferAttribute(this.thick, 1));
    const t = new Float32Array(n * 3); for (let i = 0; i < n; i++) t.set([tip.x, tip.y, tip.z], i * 3);
    g.setAttribute("aTip", new THREE.BufferAttribute(t, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

// ---------------- StemSweep：贝塞尔中心线 + 平行运输标架 ----------------
function stemCurve(sp, r) {
  const H = sp.H, b = sp.stem.bend * H;
  const a1 = r() * TAU, a2 = a1 + (r() - 0.5) * 2.2;
  const P = [new THREE.Vector3(0, -0.03 * H, 0),
    new THREE.Vector3(Math.cos(a1) * b * 0.5, H * 0.33, Math.sin(a1) * b * 0.5),
    new THREE.Vector3(Math.cos(a2) * b, H * 0.7, Math.sin(a2) * b),
    new THREE.Vector3(Math.cos(a2) * b * 0.8, H, Math.sin(a2) * b * 0.8)];
  return new THREE.CubicBezierCurve3(...P);
}

function buildStem(B, sp, curve, r, { sides, rings }, noise) {
  const st = sp.stem;
  const pts = curve.getSpacedPoints(rings);                     // 按弧长重采样（P04 步骤 02）
  const T = pts.map((_, i) => curve.getTangentAt(i / rings).normalize());
  // 平行运输：上一个标架绕「切线变化」的最小旋转得到下一个标架，菌柄弯曲时截面不会扭转跳变
  let N = new THREE.Vector3(1, 0, 0); N.sub(T[0].clone().multiplyScalar(N.dot(T[0]))).normalize();
  const frames = [N.clone()];
  for (let i = 1; i <= rings; i++) {
    const axis = new THREE.Vector3().crossVectors(T[i - 1], T[i]);
    const s = axis.length();
    if (s > 1e-6) N.applyAxisAngle(axis.normalize(), Math.asin(clamp(s, -1, 1)));
    frames.push(N.clone());
  }
  const base = B.pos.length / 3;
  for (let i = 0; i <= rings; i++) {
    const s = i / rings, t = T[i], n = frames[i], b2 = new THREE.Vector3().crossVectors(t, n);
    let rad = lerp(st.rBase, st.rTop, Math.pow(s, 0.8));
    rad *= 1 + st.bulb * Math.exp(-((s / 0.09) ** 2));          // 底部膨大
    if (st.ring) rad += st.rBase * 0.55 * Math.exp(-(((s - st.ring) / 0.018) ** 2));   // 菌环
    for (let j = 0; j <= sides; j++) {
      const th = (j / sides) * TAU, c = Math.cos(th), sn = Math.sin(th);
      const k = 1 + 0.06 * noise.n3(c * 2, s * 6, sn * 2);
      const p = pts[i].clone().addScaledVector(n, c * rad * k).addScaledVector(b2, sn * rad * k);
      B.v(p, 0, new THREE.Vector3(), [j / sides, s], 0.45);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = base + i * (sides + 1) + j, b = a + 1, c = a + sides + 1, d = c + 1;
    B.idx.push(a, b, c, b, d, c);
  }
  return { start: base, rows: rings + 1, cols: sides };
}

// ---------------- RevolveMesh：截面绕轴旋转 ----------------
function buildCap(B, sp, R, tipPos, qCap, seed, { seg, prof }, arc = 1) {
  const outer = resample(sp.outer, prof[0]);
  const under = sp.under.length ? resample(sp.under, prof[1]) : [];
  const profile = [...outer.map(p => [...p, 1]), ...under.map(p => [...p, 2])];
  // 连接点：下表面最后一个点要落在菌柄顶端（菌盖原点 = 连接点）
  const attachY = under.length ? under[under.length - 1][1] : -(sp.base || 0);
  const wobble = periodicNoise(seed, 4), droopN = periodicNoise(seed + 7, 3);
  const base = B.pos.length / 3, cols = Math.max(6, Math.round(seg * arc));   // 半圈的层孔菌只需要一半的环向分段
  const thMin = -Math.PI * arc, thMax = Math.PI * arc;
  for (let i = 0; i < profile.length; i++) {
    const [r0, y0, part] = profile[i];
    const u = clamp(r0, 0, 1);
    for (let j = 0; j <= cols; j++) {
      const th = lerp(thMin, thMax, j / cols);
      // 角向低频起伏：首尾连续（P03 步骤 03）
      const k = 1 + sp.wob * wobble(th) * u;
      const dy = 0.04 * droopN(th) * u * u;
      const rr = r0 * k, yy = y0 - attachY + dy;
      const [rc, yc] = closedOf(sp, rr, y0 + dy);
      const local = new THREE.Vector3(Math.cos(th) * rr * R, yy * R, Math.sin(th) * rr * R).applyQuaternion(qCap);
      const closed = new THREE.Vector3(Math.cos(th) * rc * R, (yc - attachY * (sp.opens ? 1.22 : 0.75)) * R, Math.sin(th) * rc * R).applyQuaternion(qCap);
      // 透光「薄度」：边缘薄、中心厚；下表面（褶）也薄
      const thin = clamp(sp.thin * (part === 2 ? 0.85 : 1) * (0.25 + 0.75 * smoothstep(0.2, 1.0, u)), 0, 1);
      B.v(local.clone().add(tipPos), part, closed, [j / cols, u], thin);
    }
  }
  for (let i = 0; i < profile.length - 1; i++) for (let j = 0; j < cols; j++) {
    const a = base + i * (cols + 1) + j, b = a + 1, c = a + cols + 1, d = c + 1;
    B.idx.push(a, b, c, b, d, c);
  }
  return { start: base, rows: profile.length, cols, outer, under, attachY };
}

// ---------------- RadialArray：近景真实薄片菌褶 ----------------
function buildGills(B, sp, R, tipPos, qCap, seed, cap, radial) {
  const G = sp.gills, r = rngOf(seed + 31);
  const under = cap.under; if (!under.length) return;
  const rimR = under[0][0], innerR = under[under.length - 1][0];
  const underY = rr => {                                       // 下表面在半径 rr 处的高度（线性插值）
    for (let i = 0; i < under.length - 1; i++) {
      const a = under[i], b = under[i + 1];
      if ((rr <= a[0] && rr >= b[0]) || (rr >= a[0] && rr <= b[0])) return lerp(a[1], b[1], (rr - a[0]) / ((b[0] - a[0]) || 1e-6));
    }
    return under[under.length - 1][1];
  };
  const rimY = Math.min(...cap.outer.slice(-2).map(p => p[1]));
  const half = 0.0035;                                          // 菌褶半厚（弧度，约 1 mm 级）
  for (let k = 0; k < G.n; k++) {
    const th = (k / G.n) * TAU + (r() - 0.5) * 0.02;
    const short = k % 2 === 1;                                  // 每隔一片是短褶（只从中途长出），真实菌褶就是这样长短交替
    const r0 = short ? lerp(innerR, rimR, 0.5) : innerR * 1.08, r1 = rimR * 0.97;
    for (const side of [-1, 1]) {
      const base = B.pos.length / 3;
      for (let j = 0; j <= radial; j++) {
        const t = j / radial, rr = lerp(r0, r1, t);
        const top = underY(rr) + 0.004;
        const depth = G.depth * Math.pow(Math.sin(Math.PI * clamp(t * 0.92 + 0.08, 0, 1)), 0.65) * (1 - 0.25 * t);
        const bot = Math.max(top - depth, rimY + 0.012);
        for (const yy of [top, bot]) {
          const a = th + side * half / Math.max(rr, 0.05);
          const [rc, yc] = closedOf(sp, rr, yy);
          const local = new THREE.Vector3(Math.cos(a) * rr * R, (yy - cap.attachY) * R, Math.sin(a) * rr * R).applyQuaternion(qCap);
          const closed = new THREE.Vector3(Math.cos(a) * rc * R, (yc - cap.attachY * 1.22) * R, Math.sin(a) * rc * R).applyQuaternion(qCap);
          B.v(local.add(tipPos), 2, closed, [(th / TAU + 1) % 1, rr], 1.0);
        }
      }
      for (let j = 0; j < radial; j++) {
        const a = base + j * 2, b = a + 1, c = a + 2, d = a + 3;
        if (side > 0) B.idx.push(a, b, c, b, d, c); else B.idx.push(a, c, b, b, c, d);
      }
    }
  }
}

// ---------------- PrototypeBank：一个物种一个原型，三档细分 ----------------
const LODS = {
  near: { seg: 40, prof: [12, 8], sides: 12, rings: 14, gills: 6 },
  mid: { seg: 16, prof: [6, 4], sides: 7, rings: 6, gills: 0 },
  far: { seg: 10, prof: [5, 3], sides: 5, rings: 4, gills: 0 },
};

export function buildPrototype(key, seed) {
  const sp = SPECIES[key];
  const out = {};
  for (const [lod, L] of Object.entries(LODS)) {
    const r = rngOf(seed), noise = new Noise(seed + 3);         // 同一个种子：三档 LOD 形状完全一致，只是细分不同
    const B = new Builder();
    let tip = new THREE.Vector3(), qCap = new THREE.Quaternion(), stemInfo = null;
    if (sp.stem) {
      const curve = stemCurve(sp, r);
      tip = curve.getPointAt(1).clone().add(new THREE.Vector3(0, -0.006 * sp.H, 0));   // 菌柄略伸进菌盖，接缝不露
      const tan = curve.getTangentAt(1).normalize();
      // 菌盖朝向：介于菌柄切线和竖直之间（菌盖总是倾向朝上）
      qCap.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan.clone().lerp(new THREE.Vector3(0, 1, 0), 0.55).normalize());
      stemInfo = buildStem(B, sp, curve, r, L, noise);
    }
    const tiers = sp.tiers || 1, capInfos = [];
    for (let t = 0; t < tiers; t++) {
      const s = 1 - t * 0.2, R = sp.R * s;
      const off = new THREE.Vector3(-0.08 * t * sp.R, 0.11 * t * sp.R, 0);
      capInfos.push(buildCap(B, sp, R, tip.clone().add(off), qCap, seed + 11 + t, L, sp.arc || 1));
      if (L.gills && sp.gills.type === "gill") buildGills(B, sp, R, tip.clone().add(off), qCap, seed + 13 + t, capInfos[t], L.gills);
    }
    const g = B.geometry(tip);
    // 旋转体接缝：θ=0 与 θ=2π 两列顶点位置相同，把法线取平均，避免出现一条亮线（只对完整一圈的旋转体）
    if (!sp.arc) {
      const nrm = g.attributes.normal;
      const fix = ({ start, rows, cols }) => { for (let i = 0; i < rows; i++) { const a = start + i * (cols + 1), b = a + cols;
        const x = nrm.getX(a) + nrm.getX(b), y = nrm.getY(a) + nrm.getY(b), z = nrm.getZ(a) + nrm.getZ(b), l = Math.hypot(x, y, z) || 1;
        nrm.setXYZ(a, x / l, y / l, z / l); nrm.setXYZ(b, x / l, y / l, z / l); } };
      if (stemInfo) fix(stemInfo);
      capInfos.forEach(fix);
    }
    g.computeBoundingSphere();
    out[lod] = g;
    out.tip = tip; out.capTop = tip.y + (sp.outer[0][1] - (capInfos[0].attachY)) * sp.R;
  }
  out.key = key; out.sp = sp;
  out.tris = Object.fromEntries(Object.keys(LODS).map(l => [l, out[l].index.count / 3]));
  return out;
}

export function buildPrototypeBank(seed) {
  return Object.fromEntries(SPECIES_KEYS.map((k, i) => [k, buildPrototype(k, seed + 100 * (i + 1))]));
}
