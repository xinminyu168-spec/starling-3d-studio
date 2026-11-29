// 碎域：原作 HTML 里的生成代码原样移植（同一种子 7 / 11 / 1 / 5 / 31 / 3），导出地面、冰晶尖峰、碎片母体、散布层、发光颗粒、内核碎片
import { Writer, row, THREE } from "./writer.mjs";

const B = (x, y, z) => new THREE.Vector3(x, z, -y);
const CFG = { gx: [-38, 38], gy: [-16, 118], wNear: 9.5, wFar: 4.0, lift: 1.7, subject: B(0, 100, 19), size: 13, frames: 300 };
const Q = 1.0, isSmall = false;
function rngOf(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const roadHalfWidth = y => lerp(CFG.wNear, CFG.wFar, smooth(CFG.gy[0], CFG.gy[1], y));
function clip(poly, s, o) {
  const mx = (s[0] + o[0]) / 2, my = (s[1] + o[1]) / 2, nx = o[0] - s[0], ny = o[1] - s[1], out = [];
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length];
    const dp = (p[0] - mx) * nx + (p[1] - my) * ny, dq = (q[0] - mx) * nx + (q[1] - my) * ny;
    if (dp <= 0) out.push(p);
    if ((dp <= 0) !== (dq <= 0)) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
function prism(arr, poly, thick, mat4) {
  const v = new THREE.Vector3(), T = poly.map(([x, y]) => v.set(x, 0, -y).applyMatrix4(mat4).toArray()),
    Bt = poly.map(([x, y]) => v.set(x, -thick, -y).applyMatrix4(mat4).toArray());
  const push = (...ps) => ps.forEach(p => arr.push(p[0], p[1], p[2]));
  for (let k = 1; k < poly.length - 1; k++) { push(T[0], T[k], T[k + 1]); push(Bt[0], Bt[k + 1], Bt[k]); }
  for (let k = 0; k < poly.length; k++) { const n = (k + 1) % poly.length; push(Bt[k], Bt[n], T[n]); push(Bt[k], T[n], T[k]); }
}
function geomFrom(arr) { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals(); return g; }

function buildGround(seed) {
  const rnd = rngOf(seed), sites = [];
  let tries = 0; const target = Math.round(2300 * (isSmall ? 0.7 : 1));
  while (sites.length < target && tries++ < target * 40) {
    const x = lerp(CFG.gx[0], CFG.gx[1], rnd()), y = lerp(CFG.gy[0], CFG.gy[1], rnd()), w = roadHalfWidth(y);
    const sp = lerp(3.1, 1.45, smooth(w * 0.4, w * 1.6, Math.abs(x)));
    if (rnd() < (1.45 / sp) ** 2) sites.push([x, y]);
  }
  const grid = new Map(), K = 4, key = (a, b) => a * 10007 + b;
  sites.forEach((s, i) => { const k = key(Math.floor(s[0] / K), Math.floor(s[1] / K)); (grid.get(k) || grid.set(k, []).get(k)).push(i); });
  const stone = [], glow = [], m4 = new THREE.Matrix4(), e = new THREE.Euler(), q = new THREE.Quaternion();
  sites.forEach((s, i) => {
    const bx = Math.floor(s[0] / K), by = Math.floor(s[1] / K); let cand = [];
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) cand = cand.concat(grid.get(key(bx + dx, by + dy)) || []);
    cand = cand.filter(j => j !== i).sort((a, b) => ((sites[a][0] - s[0]) ** 2 + (sites[a][1] - s[1]) ** 2) - ((sites[b][0] - s[0]) ** 2 + (sites[b][1] - s[1]) ** 2)).slice(0, 18);
    let poly = [[CFG.gx[0], CFG.gy[0]], [CFG.gx[1], CFG.gy[0]], [CFG.gx[1], CFG.gy[1]], [CFG.gx[0], CFG.gy[1]]];
    for (const j of cand) { poly = clip(poly, s, sites[j]); if (poly.length < 3) return; }
    const [sx, sy] = s, w = roadHalfWidth(sy), ax = Math.abs(sx), outer = smooth(w * 0.85, w * 3.2, ax);
    if (rnd() < outer * 0.82) return;
    if (sy > 102 && ax < 14) return;
    const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length, cy = poly.reduce((a, p) => a + p[1], 0) / poly.length;
    const gap = lerp(0.1, 0.3, outer) + rnd() * 0.06, shrink = lerp(0.97, 0.62, outer * rnd());
    const local = poly.map(([x, y]) => { const vx = x - cx, vy = y - cy, L = Math.hypot(vx, vy) || 1, f = Math.max(0.05, (L - gap) / L) * shrink; return [vx * f, vy * f]; });
    let z = CFG.lift * Math.exp(-((sx / (w * 0.95)) ** 2)) + 0.9 * smooth(60, 115, sy) * Math.exp(-((sx / w) ** 2)) + lerp(-0.18, 0.22, rnd());
    const tilt = lerp(3, 38, outer) * (0.4 + rnd()) * Math.PI / 180;
    if (outer > 0.25 && rnd() < 0.35) z += lerp(0.3, 3, rnd()) * outer;
    e.set(lerp(-tilt, tilt, rnd()), lerp(-6, 6, rnd()) * (1 + outer * 4) * Math.PI / 180, lerp(-tilt, tilt, rnd()));
    m4.compose(B(cx, cy, z), q.setFromEuler(e), new THREE.Vector3(1, 1, 1));
    const thick = lerp(1.1, 0.35, outer) * lerp(0.6, 1.25, rnd());
    const isGlow = rnd() < lerp(0.045, 0.02, outer) && sy > 12;
    prism(isGlow ? glow : stone, local, thick, m4);
  });
  const sp = [];
  for (let n = 0; n < 44;) {
    const side = rnd() < 0.5 ? -1 : 1, x = side * lerp(26, 85, rnd()), y = lerp(25, 175, rnd());
    if (Math.abs(x) < 30 && y > 95) continue;
    const h = lerp(4, 15, rnd()) * (0.5 + y / 150), r = h * lerp(0.18, 0.32, rnd()), seg = 4 + Math.floor(rnd() * 3);
    const g = new THREE.ConeGeometry(r, h, seg, 1).toNonIndexed();
    g.rotateY(rnd() * 6.28); g.rotateX(lerp(-0.15, 0.15, rnd())); g.rotateZ(lerp(-0.15, 0.15, rnd()));
    g.translate(x, -1.5 + h * 0.5, -y);
    sp.push(...g.attributes.position.array); g.dispose(); n++;
  }
  return { stone: geomFrom(stone), glow: geomFrom(glow), spikes: geomFrom(sp) };
}
function convexHull(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of pts.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
const srnd = rngOf(11), shardGeos = [];
for (let i = 0; i < 6; i++) {
  const n = 4 + Math.floor(srnd() * 4), pts = [];
  for (let k = 0; k < n; k++) { const a = srnd() * 6.283, r = lerp(0.55, 1.25, srnd()); pts.push([Math.cos(a) * r * lerp(0.8, 1.6, srnd()), Math.sin(a) * r]); }
  const arr = []; const thick = lerp(0.25, 0.8, srnd());
  prism(arr, convexHull(pts), thick, new THREE.Matrix4().makeTranslation(0, thick / 2, 0));
  shardGeos.push(geomFrom(arr));
}
function scatterPoints(seed, n, box, corridor, corridorTop) {
  const r = rngOf(seed), out = [];
  while (out.length < n) {
    const p = new THREE.Vector3(lerp(box[0][0], box[1][0], r()), lerp(box[0][1], box[1][1], r()), lerp(box[0][2], box[1][2], r()));
    if (Math.abs(p.x) < corridor && p.y < corridorTop) continue;
    out.push({ p, rot: new THREE.Vector3(r() * 4, r() * 4, r() * 4), spin: new THREE.Vector3(r() - .5, r() - .5, r() - .5), s: 0, tint: r(), ph: r() * 100 });
  }
  return out;
}
// 每个实例一行：[px,py,pz, rx,ry,rz, sx,sy,sz(自转), 缩放, 相位, 漂移系数, 原型]
function layer(seed, total, box, smin, smax, corridor, top, amp) {
  const pts = scatterPoints(seed, total, box, corridor, top), r = rngOf(seed + 99);
  pts.forEach(o => o.s = lerp(smin, smax, r()));
  return pts.map((o, i) => [o.p.x, o.p.y, o.p.z, o.rot.x, o.rot.y, o.rot.z, o.spin.x, o.spin.y, o.spin.z, o.s, o.ph, amp, i % 6]);
}
const PCOL = [new THREE.Color(0x8fd8ff), new THREE.Color(0x9b6bff), new THREE.Color(0xff8a4a)];
function cloud(n, place) {   // 每点：位置 3、颜色 3、尺寸 1、相位 1
  const r = rngOf(n + 7), out = new Float32Array(n * 8);
  for (let i = 0; i < n; i++) {
    const p = place(r), c = PCOL[Math.floor(r() * 3)];
    out.set([p.x, p.y, p.z, c.r * 1.3, c.g * 1.3, c.b * 1.3, lerp(0.35, 1.0, r()) * (1 + 0.759 * (r() - .5)), r()], i * 8);
  }
  return out;
}

const w = new Writer();
const g = buildGround(7);
w.add("Ground", g.stone, "Stone");
w.add("GroundGlow", g.glow, "Glow");
w.add("Spikes", g.spikes, "Stone");
shardGeos.forEach((sg, i) => w.add(`Shard_${i}`, sg, "Stone"));
const layers = {
  big: layer(1, Math.round(760 * Q), [[-40, -1, -124], [40, 29, 20]], 0.1, 1.3, 9, 18, 1.0),
  low: layer(5, Math.round(440 * Q), [[-32, 1.4, -112], [32, 7, 12]], 0.06, 0.45, 5, 5.2, 0.35),
  pink: layer(31, Math.round(40 * Q), [[-36, 2, -120], [36, 28, 10]], 0.2, 0.9, 9, 18, 1.0),
};
const sparks = cloud(Math.round(4200 * Q), r => { let p; do { p = new THREE.Vector3(lerp(-42, 42, r()), lerp(-1, 29, r()), lerp(-128, 4, r())); } while (Math.abs(p.x) < 6 && p.y < 14); return p; });
const ring = cloud(Math.round(2600 * Q), r => {
  const a = r() * 6.2832, R = CFG.size * 1.15, rr = 2.6 * Math.sqrt(r()), b = r() * 6.2832;
  return new THREE.Vector3((R + rr * Math.cos(b)) * Math.cos(a), rr * Math.sin(b), (R + rr * Math.cos(b)) * Math.sin(a));
});
const core = [];
{ const r = rngOf(3), n = Math.round(520 * Q);
  for (let i = 0; i < n; i++) {
    const p = new THREE.Vector3(lerp(-1, 1, r()), lerp(-1, 1, r()), lerp(-1, 1, r())).multiplyScalar(CFG.size * .45);
    core.push([p.x, p.y, p.z, r() * 4, r() * 4, r() * 4, r() - .5, r() - .5, r() - .5, lerp(.1, .5, r()), r() * 100, 0, Math.floor(r() * 3)]);
  } }
const ringTilt = new THREE.Euler(-68 * Math.PI / 180, 0, 12 * Math.PI / 180);
w.save(new URL("../data/shattered/", import.meta.url).pathname, {
  layers, core,
  sparks: { ...w.raw(sparks), count: sparks.length / 8 }, ring: { ...w.raw(ring), count: ring.length / 8 },
  subject: CFG.subject.toArray(), size: CFG.size, ring_tilt: [ringTilt.x, ringTilt.y, ringTilt.z],
  camera: { k0: { pos: B(0, -10, 3.6).toArray(), tgt: B(0, 60, 8).toArray() }, k1: { pos: B(0.6, 54, 5.6).toArray(), tgt: B(0, 100, 15.5).toArray() } },
  lights: {
    sun: [B(0, 140, 150).toArray(), "#8fd8ff", 1.6], strip: [B(0, 78, 30).toArray(), B(0, 30, 0).toArray(), "#5a9aff", 0.8],
    points: [[B(26, 30, 5).toArray(), "#ff2040", 60, 50], [B(-30, 40, 24).toArray(), "#8a5cff", 320, 80], [CFG.subject.toArray(), "#ff5a8c", 1000, 140]],
  },
});
console.log(`layers big=${layers.big.length} low=${layers.low.length} pink=${layers.pink.length} sparks=${sparks.length / 8} ring=${ring.length / 8} core=${core.length}`);
