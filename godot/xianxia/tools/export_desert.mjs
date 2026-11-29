// 风蚀之境：直接运行原作的生成代码（同一种子 1129）→ 与网页版完全相同的沙丘、岩柱、台地、碎裂平台、碎石
import fs from "node:fs";
import { Writer, row, THREE } from "./writer.mjs";
import { Noise, lerp } from "./desert_src/noise.js";
import { DuneField } from "./desert_src/terrain.js";
import { erosionProfile, scatterPillars, scatterButtes, pillarMatrix, fractureMesh, debrisPrototypes, scatterDebris } from "./desert_src/rocks.js";

const cfg = JSON.parse(fs.readFileSync(new URL("./desert_src/config.json", import.meta.url)));
const w = new Writer();
const dunes = new DuneField(cfg);

// 沙丘地形（与网页版同网格 180×220，中心加密）
const terrain = dunes.buildMesh(180, 220, null);
w.add("Terrain", terrain.geometry, "Sand");

// 岩柱母体 8 个（近景细分）与台地母体（同一批母体，另一种细分）
const PROTO = cfg.pillars.prototypes, protoSeed = i => cfg.seed + 1000 + i * 17;
for (let i = 0; i < PROTO; i++) {
  for (const [key, rings, radial] of [[`Pillar_${i}`, 34, 28], [`Butte_${i}`, 26, 22]]) {
    const g = erosionProfile(protoSeed(i), { rings, radial }).geometry;
    const ao = g.attributes.aAO.array, hard = g.attributes.aHard.array;
    w.add(key, g, "Pillar", k => [ao[k], hard[k], 0, 0.5]);
  }
}
const pillars = scatterPillars(cfg, dunes, PROTO);
const buttes = scatterButtes(cfg, dunes, PROTO);
const inst = {};
const put = (group, key, r) => ((inst[group] ||= {})[key] ||= []).push(r);
pillars.forEach(p => put("Pillars", `Pillar_${p.proto}`, row(pillarMatrix(p), p.tint, 0)));
buttes.forEach(b => put("Buttes", `Butte_${b.proto}`, row(pillarMatrix(b), b.tint, 0)));

// Voronoi 碎裂平台
const frac = fractureMesh(cfg, dunes);
const fr = frac.geometry.attributes.aFresh.array, cell = frac.geometry.attributes.aCell.array;
w.add("Platform", frac.geometry, "Fracture", k => [1, 0.5, fr[k], cell[k]]);

// 碎石：8 种原型 × 2000 块
const dprotos = debrisPrototypes(cfg.seed);
dprotos.forEach((p, i) => w.add(`Debris_${i}`, p.near, "Debris"));
const debris = scatterDebris(cfg, dunes, pillars, frac.centers);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
debris.forEach(d => put(d.cls === 2 ? "DebrisSmall" : "Debris", `Debris_${d.proto}`,
  row(m4.compose(v.set(d.x, d.y, d.z), q.setFromEuler(d.rot), s.setScalar(d.size)), d.cls, 0)));

// 高度图（颗粒落地用，256²）与接触阴影（1024²，与网页版同样的斑点叠乘）
const { xMin, xMax, zMin, zMax } = cfg.scene;
const HR = 256, hgt = new Float32Array(HR * HR);
for (let j = 0; j < HR; j++) for (let i = 0; i < HR; i++) hgt[j * HR + i] = dunes.height(lerp(xMin, xMax, i / (HR - 1)), lerp(zMin, zMax, j / (HR - 1)));
const blobs = [];
for (const p of pillars) blobs.push({ x: p.x + dunes.wind.x * p.R * 0.5, z: p.z + dunes.wind.y * p.R * 0.5, r: p.R * 2.5, k: 0.5 });
for (const b of buttes) blobs.push({ x: b.x, z: b.z, r: b.R * 1.7, k: 0.35 });
for (const d of debris) if (d.cls < 2) blobs.push({ x: d.x, z: d.z, r: d.size * (d.cls === 0 ? 2.4 : 1.9), k: d.cls === 0 ? 0.55 : 0.4 });
blobs.push({ x: dunes.platform.cx, z: dunes.platform.cz, r: dunes.platform.rx * 1.3, k: 0.22 });
const CR = 1024, contact = new Uint8Array(CR * CR).fill(255);
const cf = new Float32Array(CR * CR).fill(1);
for (const b of blobs) {
  const px = (b.x - xMin) / (xMax - xMin) * CR, py = (b.z - zMin) / (zMax - zMin) * CR, rr = b.r / (xMax - xMin) * CR;
  const lo = 1 - b.k;
  for (let y = Math.max(0, Math.floor(py - rr)); y <= Math.min(CR - 1, Math.ceil(py + rr)); y++)
    for (let x = Math.max(0, Math.floor(px - rr)); x <= Math.min(CR - 1, Math.ceil(px + rr)); x++) {
      const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
      if (d > rr) continue;
      const t = Math.min(1, Math.max(0, (d - rr * 0.35) / (rr * 0.65)));
      cf[y * CR + x] *= lerp(lo, 1, t);
    }
}
for (let i = 0; i < CR * CR; i++) contact[i] = Math.round(cf[i] * 255);

// 第一人称避让：岩柱圆柱（半径含宽檐）
const obstacles = pillars.map(p => [p.x, p.z, p.R * 1.45 + 0.4, p.y + p.H]);
w.save(new URL("../data/desert/", import.meta.url).pathname, {
  instances: inst, config: cfg,
  height: { ...w.raw(hgt), res: HR }, contact: { ...w.raw(contact), res: CR },
  bounds: [xMin, zMin, xMax - xMin, zMax - zMin], obstacles,
  pillars: pillars.map(p => [p.x, p.y, p.z, p.R, p.H, p.cls]),
  platform: dunes.platform, wind: [dunes.wind.x, dunes.wind.y],
});
console.log(`pillars=${pillars.length} buttes=${buttes.length} debris=${debris.length} cells=${frac.centers.length}`);
