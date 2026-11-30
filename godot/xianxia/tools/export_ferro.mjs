// 磁暴之域：直接运行原作的生成代码（同一种子 20261130）→ 与网页版完全相同的泊松尖峰中心、液滴 / 颗粒链 / 场线 / 液团的随机参数、金属薄片
// 动态部分（场函数、尖峰高度、液面、液团、液滴轨迹、颗粒链积分）在 Godot 里每帧按同一套公式计算，这里只导出种子决定的静态参数。
import fs from "node:fs";
import { Writer, THREE } from "./writer.mjs";
import { rngOf, lerp, TAU, Noise } from "./ferro_src/noise.js";
import { Field } from "./ferro_src/field.js";
import { poissonSpikes } from "./ferro_src/surface.js";

const cfg = JSON.parse(fs.readFileSync(new URL("./ferro_src/config.json", import.meta.url)));
const w = new Writer();
const field = new Field(cfg); field.update(0, 1 / 60);
const spikes = poissonSpikes(cfg, field);
const mags = field.mags.filter(m => m.id !== "finger"), magIndex = m => mags.indexOf(m);

// 液滴（objects.js Droplets 同一随机序列）
const rD = rngOf(cfg.seed + 601);
const drops = Array.from({ length: cfg.droplets.count }, () => {
  const u = rD(), size = u < 0.03 ? lerp(0.25, 0.45, rD()) : u < 0.3 ? lerp(0.08, 0.25, rD()) : lerp(0.02, 0.08, rD());
  const m = mags[rD() < 0.55 ? 0 : rD() < 0.5 ? 1 : 2];
  return [magIndex(m), size, lerp(1.2, m.id === "main" ? 9 : 6, Math.sqrt(rD())), lerp(0.4, m.id === "main" ? 9 : 5, rD() ** 1.6),
    lerp(0.15, 0.7, rD()) * (rD() < 0.5 ? -1 : 1), rD() * TAU, lerp(0.2, 1.2, rD()), rD() < 0.62 ? 1 : 0];
});
// 颗粒链起点（Chains）
const rC = rngOf(cfg.seed + 701);
const chains = Array.from({ length: cfg.chains.count }, () => {
  const m = mags[rC() < 0.6 ? 0 : rC() < 0.5 ? 1 : 2], a = rC() * TAU, d = lerp(1.5, m.id === "main" ? 8 : 5, Math.sqrt(rC()));
  return [magIndex(m), a, d, lerp(0.3, 2.2, rC()), lerp(0.05, 0.12, rC()), rC() * TAU];
});
// 场线起点（FieldLines）
const rL = rngOf(cfg.seed + 801);
const lines = Array.from({ length: cfg.fieldLines.count }, () => { const m = mags[Math.floor(rL() * 3)], a = rL() * TAU, d = lerp(0.6, 3.5, Math.sqrt(rL())); return [magIndex(m), a, d]; });
// 液团（Blobs）：每个磁源 9 个聚合球
const rB = rngOf(cfg.seed + 777), sizes = { main: [11, 15], second: [7, 9], far: [9, 12] };
const blobs = mags.map(m => ({ w: sizes[m.id][0], h: sizes[m.id][1],
  balls: Array.from({ length: cfg.blobs.perMagnet }, () => [rB() * TAU, lerp(0.25, 0.6, rB()), lerp(0.08, 0.22, rB()), lerp(0.45, 0.85, rB()), lerp(0.35, 0.9, rB())]) }));
// 金属薄片（flakes）：4 种压扁的碎片原型 + 实例
const rF = rngOf(cfg.seed + 901), nF = new Noise(cfg.seed + 902), inst = {};
for (let k = 0; k < 4; k++) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
  for (let v = 0; v < p.count; v++) { const x = p.getX(v), y = p.getY(v), z = p.getZ(v), f = 1 + 0.3 * nF.n3(x * 1.5 + k, y * 1.5, z * 1.5); p.setXYZ(v, x * f * lerp(1, 1.6, k / 3), y * 0.06, z * f); }
  g.computeVertexNormals(); w.addG(`Flake_${k}`, g, "Flake");
}
const flakeRows = [[], [], [], []];
{
  const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < cfg.flakes.count; i++) {
    const fore = rF() < 0.3, a = rF() * TAU;
    const x = fore ? lerp(-2, 9, rF()) : lerp(-40, 40, rF()), z = fore ? lerp(10, 24, rF()) : lerp(-40, 30, rF());
    if (field.spikeHeight(x, z) > 0.3) continue;
    const s = lerp(0.04, 0.24, rF() ** 2.2);
    e.set((rF() - 0.5) * 0.3, a, (rF() - 0.5) * 0.3);
    flakeRows[i % 4].push([mat.clone().compose(new THREE.Vector3(x, field.mound(x, z) + 0.01, z), q.clone().setFromEuler(e), new THREE.Vector3(s, s, s))]);
  }
}
flakeRows.forEach((rows, k) => { inst[`Flake_${k}`] = w.instances(rows); });
// 微粒发射点（Motes）
const rr = rngOf(cfg.seed + 991), E = 256, emit = new Float32Array(E * 4);
for (let i = 0; i < E; i++) { const m = mags[rr() < 0.55 ? 0 : rr() < 0.5 ? 1 : 2], a = rr() * Math.PI * 2, d = lerp(2, 14, Math.sqrt(rr()));
  emit.set([m.x + Math.cos(a) * d, lerp(0.3, 6, rr() ** 1.5), m.z + Math.sin(a) * d, 0], i * 4); }
const sp = new Float32Array(spikes.length * 4); spikes.forEach((s, i) => sp.set([s.x, s.z, s.R, s.k], i * 4));

w.save(new URL("../data/ferro/", import.meta.url).pathname, {
  config: cfg, instances: inst, spikes: { ...w.raw(sp), n: spikes.length }, emitters: { ...w.raw(emit), n: E },
  drops, chains, lines, blobs,
});
console.log(`spikes=${spikes.length} drops=${drops.length} chains=${chains.length} flakes=${flakeRows.flat().length}`);
