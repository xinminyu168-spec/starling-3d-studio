// P02 碎石、P07 ColonyScatter、P10 MossScatter、P13 露珠落点 + 新增资产（孢蒴、落叶、巨草叶）
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { Noise, rngOf, lerp, clamp, smoothstep, TAU } from "./noise.js";
import { SPECIES } from "./fungi.js";

// 空间哈希：最小间距检查只看附近几个格子（P07 步骤 02）
class Hash2 {
  constructor(cell) { this.cell = cell; this.map = new Map(); }
  key(x, z) { return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`; }
  add(item) { const k = this.key(item.x, item.z); (this.map.get(k) || this.map.set(k, []).get(k)).push(item); }
  near(x, z, rad) {
    const out = [], c = this.cell, n = Math.ceil(rad / c);
    const gx = Math.floor(x / c), gz = Math.floor(z / c);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const a = this.map.get(`${gx + i},${gz + j}`); if (a) out.push(...a); }
    return out;
  }
}
const gauss = r => Math.sqrt(-2 * Math.log(Math.max(1e-6, r()))) * Math.cos(TAU * r());
const inChannel = (cfg, x, z) => x > cfg.channel.x[0] && x < cfg.channel.x[1] && z < cfg.channel.zFrom && z > cfg.channel.zTo;

// ---------------- P02 碎石：复用风蚀之境的 8 种多面体原型 ----------------
export function rockPrototypes(seed) {
  const kinds = [
    { name: "扁片", s: [1.3, 0.35, 1.0] }, { name: "薄片", s: [1.6, 0.25, 0.8] },
    { name: "尖块", s: [1.8, 0.7, 0.6], sharp: 0.35 }, { name: "楔块", s: [1.2, 0.8, 0.7], sharp: 0.25 },
    { name: "厚块", s: [1.0, 0.85, 1.0] }, { name: "方块", s: [1.1, 0.75, 0.95], sharp: 0.15 },
    { name: "圆蚀块", s: [1.0, 0.7, 1.0], round: true }, { name: "卵石", s: [1.2, 0.6, 0.9], round: true }];
  return kinds.map((k, i) => {
    const n = new Noise(seed + 950 + i);
    const build = detail => {
      let g = new THREE.IcosahedronGeometry(1, detail);
      const p = g.attributes.position;
      for (let v = 0; v < p.count; v++) {
        const x = p.getX(v), y = p.getY(v), z = p.getZ(v);
        let f = 1 + (k.round ? 0.08 : 0.22) * n.n3(x * 1.7, y * 1.7, z * 1.7);
        if (k.sharp && x > 0.3) f *= 1 + k.sharp * (x - 0.3);
        p.setXYZ(v, x * f * k.s[0], y * f * k.s[1], z * f * k.s[2]);
      }
      if (k.round) { g.deleteAttribute("normal"); g.deleteAttribute("uv"); g = mergeVertices(g); }
      g.computeVertexNormals();
      g.translate(0, -0.15 * k.s[1], 0);
      return g;
    };
    return { ...k, near: build(2), far: build(0) };
  });
}

export function scatterRocks(cfg, terrain) {
  const r = rngOf(cfg.seed + 606), out = [];
  const [hx, hz] = cfg.rocks.hero;
  out.push({ x: hx, z: hz, size: 0.3, proto: 6, rot: new THREE.Euler(0.05, 0.6, -0.04), hero: true });   // 前景主石：露珠、苔藓、夜光小菇都长在它身上
  for (let i = 0; i < cfg.rocks.count * 4 && out.length < cfg.rocks.count; i++) {
    const u = r();
    const size = u < 0.7 ? lerp(0.008, 0.035, r()) : u < 0.95 ? lerp(0.045, 0.13, r()) : lerp(0.16, 0.42, r());
    const x = lerp(cfg.ground.xMin + 0.3, cfg.ground.xMax - 0.3, r()), z = lerp(cfg.ground.zMin + 0.3, cfg.ground.zMax - 0.5, r());
    // 低洼潮湿处多石子；大石头不压住群落中心，也不挡视线通道
    if (r() > 0.35 + 0.65 * (1 - smoothstep(0.02, 0.12, terrain.height(x, z)))) continue;
    if (size > 0.15 && (inChannel(cfg, x, z) || cfg.colonies.some(c => Math.hypot(x - c.c[0], z - c.c[1]) < c.r * 0.8))) continue;
    if (size > 0.15 && Math.hypot(x - 0.4, z - 3.2) < 1.2) continue;
    out.push({ x, z, size, proto: Math.floor(r() * 8), rot: new THREE.Euler((r() - 0.5) * 0.6, r() * TAU, (r() - 0.5) * 0.6) });
  }
  for (const k of out) {
    k.y = terrain.height(k.x, k.z) - k.size * 0.22;
    k.matrix = new THREE.Matrix4().compose(new THREE.Vector3(k.x, k.y, k.z), new THREE.Quaternion().setFromEuler(k.rot), new THREE.Vector3(k.size, k.size, k.size));
    if (k.size > 0.05) terrain.wet.push({ x: k.x, z: k.z, r: k.size * 3, k: 0.45 });   // 石头脚下更湿：苔藓沿石缝长
  }
  return out;
}

// ---------------- P07 ColonyScatter：高斯群落 × 湿度 × 坡度 + 拒绝采样 + 空间哈希 ----------------
export function colonyScatter(cfg, terrain, rocks) {
  const r = rngOf(cfg.seed + 303), out = [], hash = new Hash2(0.25);
  const hero = cfg.colonies[0].c, slopeMin = Math.cos(THREE.MathUtils.degToRad(cfg.fungi.slopeMax));
  const bigRocks = rocks.filter(k => k.size > 0.12);
  cfg.colonies.forEach((col, ci) => {
    const keys = Object.keys(col.mix), w = keys.map(k => col.mix[k]), wsum = w.reduce((a, b) => a + b, 0);
    const pick = () => { let u = r() * wsum; for (let i = 0; i < keys.length; i++) { u -= w[i]; if (u <= 0) return keys[i]; } return keys[keys.length - 1]; };
    const colonyDelay = Math.min(4, Math.hypot(col.c[0] - hero[0], col.c[1] - hero[1]) * 0.35);
    let made = 0;
    for (let t = 0; t < col.n * 80 && made < col.n; t++) {
      const key = pick(), sp = SPECIES[key];
      const d = Math.min(Math.abs(gauss(r)) * col.r * 0.62, col.r * 1.8), a = r() * TAU;
      const x = col.c[0] + Math.cos(a) * d, z = col.c[1] + Math.sin(a) * d;
      if (x < cfg.ground.xMin + 0.2 || x > cfg.ground.xMax - 0.2 || z < cfg.ground.zMin + 0.2 || z > cfg.ground.zMax - 0.3) continue;
      if (terrain.normal(x, z).y < slopeMin) continue;
      const dn = d / col.r;
      // 主菌群：中心高、外围矮，形成有层次的一簇；其他群落按随机大小
      let s = col.id === "hero" ? lerp(1.55, 0.6, clamp(dn, 0, 1)) * lerp(0.85, 1.15, r()) : lerp(0.55, 1.4, r() ** 1.3);
      if (col.scale) s = lerp(col.scale[0], col.scale[1], r());
      const tall = sp.H * s > 0.3;
      if (tall && inChannel(cfg, x, z)) continue;                               // 透光通道里不长高菌菇
      if (bigRocks.some(k => Math.hypot(x - k.x, z - k.z) < k.size * 0.9)) continue;
      const R = sp.R * s;
      // 最小间距：同群落的小菇可以挨得很近（菌盖高低错开），大菌之间要留空
      const gapK = (key === "amber" || key === "glow" || key === "inkcap") ? 0.55 : 0.85;
      if (hash.near(x, z, 1.2).some(o => Math.hypot(o.x - x, o.z - z) < Math.max(cfg.fungi.minGap, (o.R + R) * gapK * (o.species === key && (key === "amber" || key === "glow") ? 0.6 : 1)))) continue;
      const lean = THREE.MathUtils.degToRad(Math.min(cfg.fungi.tiltMax, 3 + dn * 14) * (sp.stem ? 1 : 0.3));   // 外围的菌向外倾
      const item = {
        id: out.length, species: key, colony: col.id, x, z, y: terrain.height(x, z) - 0.008, s, sy: lerp(0.88, 1.15, r()), yaw: r() * TAU, lean, leanDir: a, R,
        birth: clamp(cfg.growth.birth[0] + colonyDelay + dn * 1.6 + r() * 3.5, cfg.growth.birth[0], cfg.growth.birth[1] + 4),
        dur: lerp(cfg.growth.duration[0], cfg.growth.duration[1], r()), seed: r(), open: sp.opens ? lerp(0.86, 1.1, r()) : 1,
        tint: lerp(0.85, 1.12, r()), hue: r(), wob: lerp(0.5, 1.5, r()), sway: sp.stem ? lerp(0.25, 0.45, r()) * (key === "bolete" ? 0.3 : 1) : 0,
      };
      out.push(item); hash.add(item); made++;
    }
  });
  // 层孔菌：长在大石头的侧面，外缘朝外
  const rb = rngOf(cfg.seed + 307);
  for (const k of bigRocks.slice(0, 18)) {
    const n = 1 + Math.floor(rb() * 2);
    for (let i = 0; i < n; i++) {
      const a = rb() * TAU, x = k.x + Math.cos(a) * k.size * 0.95, z = k.z + Math.sin(a) * k.size * 0.95;
      out.push({ id: out.length, species: "bracket", colony: "rock", x, z, y: k.y + k.size * lerp(0.15, 0.45, rb()), s: lerp(0.5, 1.0, rb()) * k.size / 0.3, sy: 1,
        yaw: -a, lean: 0, leanDir: 0, R: SPECIES.bracket.R * k.size / 0.3, birth: lerp(2, 8, rb()), dur: lerp(10, 16, rb()), seed: rb(), open: 1,
        tint: lerp(0.85, 1.1, rb()), hue: rb(), wob: lerp(0.6, 1.4, rb()), sway: 0 });
    }
  }
  for (const m of out) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), m.yaw);
    if (m.lean) q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(-Math.sin(m.leanDir), 0, Math.cos(m.leanDir)), m.lean));
    m.quat = q;
    m.matrix = new THREE.Matrix4().compose(new THREE.Vector3(m.x, m.y, m.z), q, new THREE.Vector3(m.s, m.s * m.sy, m.s));
  }
  return out;
}

// ---------------- 小资产原型 ----------------
// 苔藓簇：几片向外张开的细叶（每簇 8–14 个三角形，P10 步骤 01）
export function mossPrototypes(seed) {
  return Array.from({ length: 6 }, (_, k) => {
    const r = rngOf(seed + 700 + k), pos = [], h = [], idx = [];
    // 垫状苔藓：一簇 16–22 片短叶，从中心向四周铺成半球，远看是一团绒
    const blades = 16 + Math.floor(r() * 7);
    for (let i = 0; i < blades; i++) {
      const a = (i / blades) * TAU * 3.0 + r() * 0.7, tilt = lerp(0.05, 1.25, Math.sqrt(r())), len = lerp(0.45, 0.8, r()), w = lerp(0.1, 0.18, r());
      const dx = Math.cos(a), dz = Math.sin(a), ox = -dz * w * 0.5, oz = dx * w * 0.5;
      const tip = [dx * Math.sin(tilt) * len, Math.cos(tilt) * len, dz * Math.sin(tilt) * len];
      const b = pos.length / 3;
      pos.push(ox, 0, oz, -ox, 0, -oz, ...tip); h.push(0, 0, 1);
      idx.push(b, b + 1, b + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aH", new THREE.Float32BufferAttribute(h, 1));
    g.setIndex(idx); g.computeVertexNormals();
    const n = g.attributes.normal;                                     // 法线偏向上：簇看起来像软的一团，而不是一片片硬纸
    for (let i = 0; i < n.count; i++) { const v = new THREE.Vector3(n.getX(i), Math.abs(n.getY(i)) + 0.9, n.getZ(i)).normalize(); n.setXYZ(i, v.x, v.y, v.z); }
    return g;
  });
}

// 孢蒴：细柄（两片十字交叉的窄带）+ 低垂的蒴
export function sporophytePrototype() {
  const pos = [], h = [], idx = [], segs = 4, w = 0.014;
  const bend = t => [0.12 * t * t, t, 0];
  for (const [ax, az] of [[1, 0], [0, 1]]) {
    const b = pos.length / 3;
    for (let i = 0; i <= segs; i++) { const t = (i / segs) * 0.9, [x, y, z] = bend(t); pos.push(x - ax * w / 2, y, z - az * w / 2, x + ax * w / 2, y, z + az * w / 2); h.push(t, t); }
    for (let i = 0; i < segs; i++) { const a = b + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const top = new THREE.Vector3(...bend(0.9)), cb = pos.length / 3, sides = 5, rings = 3;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, rr = Math.sin(Math.PI * t) * 0.045 * (1 + 0.3 * t);
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * TAU;
      pos.push(top.x + 0.05 + t * 0.13, top.y - t * 0.06 + Math.cos(a) * rr, top.z + Math.sin(a) * rr); h.push(1);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) { const a = cb + i * sides + j, b = cb + i * sides + (j + 1) % sides; idx.push(a, b, a + sides, b, b + sides, a + sides); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aH", new THREE.Float32BufferAttribute(h, 1));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// 落叶：卵形 / 披针形 / 浅裂三种轮廓，略微卷曲
export function leafPrototypes(seed) {
  const shapes = [v => Math.sin(Math.PI * Math.pow(v, 0.8)) * 0.62, v => Math.sin(Math.PI * v) * 0.3,
    v => Math.sin(Math.PI * v) * (0.5 + 0.12 * Math.sin(v * 22)) ];
  return shapes.map((wf, k) => {
    const r = rngOf(seed + 800 + k), U = 4, V = 10, pos = [], uv = [], h = [], idx = [];
    const cup = lerp(0.08, 0.2, r()), curl = lerp(-0.12, 0.12, r());
    for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
      const u = i / U, v = j / V, w = wf(v) + 0.012;
      const x = (u - 0.5) * w, z = v - 0.5;
      const y = cup * (u - 0.5) ** 2 * 4 * w + curl * v * v + 0.03 * Math.sin(v * 9 + k);
      pos.push(x, y, z); uv.push(u, v); h.push(v);
    }
    for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) { const a = j * (U + 1) + i, b = a + 1, c = a + U + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aUV2", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("aH", new THREE.Float32BufferAttribute(h, 1));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  });
}

// 巨草叶：微观尺度下一片草叶就是一棵「树」，强调人眼的尺度感
export function grassPrototypes(seed) {
  return Array.from({ length: 3 }, (_, k) => {
    const r = rngOf(seed + 850 + k), S = 12, pos = [], uv = [], h = [], idx = [];
    const bend = lerp(0.18, 0.45, r()), twist = lerp(-0.8, 0.8, r());
    for (let i = 0; i <= S; i++) {
      const t = i / S, w = 0.05 * (1 - t) ** 0.8 + 0.002, tw = twist * t;
      const cx = bend * t * t, cy = t;
      for (const side of [-1, 1]) { pos.push(cx + side * w * Math.sin(tw) * 0.3, cy, side * w * Math.cos(tw)); uv.push(side < 0 ? 0 : 1, t); h.push(t); }
    }
    for (let i = 0; i < S; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aUV2", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("aH", new THREE.Float32BufferAttribute(h, 1));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  });
}

// ---------------- 散布：苔藓（近处密）、孢蒴、落叶、草叶 ----------------
const FOCUS = [0.1, 1.9];   // 主镜头注视的区域：细节集中在这里
export function scatterMoss(cfg, terrain, rocks, count) {
  const r = rngOf(cfg.seed + 701), out = [];
  for (let t = 0; t < count * 30 && out.length < count; t++) {
    const near = r() < 0.75, rad = near ? 1.9 : cfg.moss.radius;
    const a = r() * TAU, d = rad * Math.sqrt(r());
    const x = FOCUS[0] + Math.cos(a) * d, z = FOCUS[1] + Math.sin(a) * d - (near ? 0 : 2.5);
    const m = terrain.moss(x, z);
    if (r() > smoothstep(0.25, 0.7, m)) continue;                        // 只长在成片的苔藓区里
    const sc = lerp(0.022, 0.055, r() ** 1.3);
    out.push({ x, z, y: terrain.height(x, z) - 0.003, s: sc, sy: lerp(0.6, 1.4, r()), yaw: r() * TAU, proto: Math.floor(r() * 6), tint: lerp(0.8, 1.15, r()), warm: r() });
  }
  // 大石头顶上长一层苔藓
  for (const k of rocks.filter(k => k.size > 0.12)) {
    const n = Math.floor(k.size * 260);
    for (let i = 0; i < n; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * k.size * 0.75;
      const x = k.x + Math.cos(a) * d, z = k.z + Math.sin(a) * d;
      out.push({ x, z, y: k.y + k.size * 0.38 * Math.sqrt(Math.max(0, 1 - (d / (k.size * 0.95)) ** 2)) + k.size * 0.05, s: lerp(0.014, 0.035, r()), sy: lerp(0.6, 1.2, r()), yaw: r() * TAU, proto: Math.floor(r() * 6), tint: lerp(0.85, 1.15, r()), warm: r() });
    }
  }
  return out;
}

export function scatterSporophytes(cfg, terrain, moss, count) {
  const r = rngOf(cfg.seed + 702), out = [];
  const cand = moss.filter(m => Math.hypot(m.x - FOCUS[0], m.z - FOCUS[1]) < 2.0 && terrain.moss(m.x, m.z) > 0.55);
  for (let i = 0; i < count && cand.length; i++) {
    const m = cand[Math.floor(r() * cand.length)];
    out.push({ x: m.x + (r() - 0.5) * 0.03, z: m.z + (r() - 0.5) * 0.03, y: m.y, s: lerp(0.035, 0.1, r() ** 1.4), yaw: r() * TAU, lean: (r() - 0.5) * 0.4 });
  }
  return out;
}

export function scatterLeaves(cfg, terrain, fungi) {
  const r = rngOf(cfg.seed + 801), out = [];
  for (let t = 0; t < cfg.leaves.count * 20 && out.length < cfg.leaves.count; t++) {
    const x = lerp(cfg.ground.xMin - 1, cfg.ground.xMax + 1, r()), z = lerp(cfg.ground.zMin - 1, cfg.ground.zMax + 1, r());
    if (cfg.colonies.some(c => Math.hypot(x - c.c[0], z - c.c[1]) < c.r * 0.6)) continue;
    if (r() < terrain.moss(x, z) * 0.9) continue;
    if (Math.hypot(x - 0.4, z - 3.25) < 0.5) continue;                   // 镜头脚下不放
    const s = lerp(0.32, 0.8, r() ** 1.2);
    const n = terrain.normal(x, z);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * TAU));
    out.push({ x, z, y: terrain.height(x, z) + 0.012, s, q, proto: Math.floor(r() * 3), tone: r() });
  }
  return out;
}

export function scatterGrass(cfg, terrain) {
  const r = rngOf(cfg.seed + 851), out = [];
  // 两片前景框景的草叶（会落在焦外）+ 外围一圈
  const frame = [[1.55, 2.55, 1.7], [-1.7, 2.35, 2.1], [2.4, 1.2, 2.6]];
  for (const [x, z, h] of frame) out.push({ x, z, h, yaw: r() * TAU, proto: out.length % 3 });
  for (let t = 0; t < cfg.grass.count * 40 && out.length < cfg.grass.count; t++) {
    const x = lerp(-8, 8, r()), z = lerp(-14, 5, r());
    const ring = Math.abs(x) > 3.3 || z < -6.5;
    if (!ring || inChannel(cfg, x, z)) continue;
    out.push({ x, z, h: lerp(1.4, 3.4, r()), yaw: r() * TAU, proto: Math.floor(r() * 3) });
  }
  for (const g of out) g.y = terrain.height(g.x, g.z) - 0.02;
  return out;
}

// ---------------- P13 露珠落点：朝上、潮湿的表面 ----------------
export function scatterDew(cfg, terrain, rocks, moss, fungi, bank) {
  const r = rngOf(cfg.seed + 901), out = [], N = cfg.dew.count;
  const add = (x, y, z, rad, birth = -1e9) => out.push({ x, y, z, r: rad, birth });
  const dropR = () => lerp(0.004, 0.022, r() ** 2.2);
  // 前景主石
  const hero = rocks.find(k => k.hero);
  for (let i = 0; i < 26; i++) { const a = r() * TAU, d = Math.sqrt(r()) * hero.size * 0.7, rad = dropR();
    add(hero.x + Math.cos(a) * d, hero.y + hero.size * 0.42 * Math.sqrt(Math.max(0, 1 - (d / (hero.size * 0.95)) ** 2)) + hero.size * 0.05 + rad * 0.6, hero.z + Math.sin(a) * d, rad); }
  // 菌盖顶上（只在成熟后出现）
  const capHosts = fungi.filter(m => (m.species === "amber" || m.species === "parasol" || m.species === "bolete") && Math.hypot(m.x - FOCUS[0], m.z - FOCUS[1]) < 3.2);
  for (const m of capHosts) {
    const sp = SPECIES[m.species], P = bank[m.species], n = m.species === "parasol" ? 10 : 2;
    for (let i = 0; i < n; i++) {
      const u = lerp(0.15, 0.6, r()), th = r() * TAU;
      const prof = sp.outer; let y = prof[0][1];
      for (let j = 0; j < prof.length - 1; j++) if (u >= prof[j][0] && u <= prof[j + 1][0]) y = lerp(prof[j][1], prof[j + 1][1], (u - prof[j][0]) / (prof[j + 1][0] - prof[j][0]));
      const attach = sp.under.length ? sp.under[sp.under.length - 1][1] : 0;
      const rad = dropR() * (m.species === "parasol" ? 1.2 : 0.6);
      const local = new THREE.Vector3(Math.cos(th) * u * sp.R, (y - attach) * sp.R + rad * 0.5 / m.s, Math.sin(th) * u * sp.R).add(P.tip);
      local.applyMatrix4(m.matrix);
      add(local.x, local.y, local.z, rad, m.birth + m.dur);
    }
  }
  // 苔藓尖上
  const near = moss.filter(m => Math.hypot(m.x - FOCUS[0], m.z - FOCUS[1]) < 2.2);
  while (out.length < N && near.length) {
    const m = near[Math.floor(r() * near.length)], rad = dropR() * 0.8;
    add(m.x + (r() - 0.5) * m.s, m.y + m.s * m.sy * 0.9 + rad * 0.4, m.z + (r() - 0.5) * m.s, rad);
  }
  return out;
}
