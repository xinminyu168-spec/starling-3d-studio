// 孢子之森：直接运行原作的生成代码（同一种子 1129）→ 与网页版完全相同的地面、碎石、菌菇（8 物种 × 3 档 LOD）、苔藓、孢蒴、落叶、草叶、菌丝、露珠
import fs from "node:fs";
import { Writer, THREE } from "./writer.mjs";
import { Noise, rngOf, lerp, clamp } from "./spore_src/noise.js";
import { TerrainSampler } from "./spore_src/terrain.js";
import { SPECIES, SPECIES_KEYS, buildPrototypeBank } from "./spore_src/fungi.js";
import { rockPrototypes, scatterRocks, colonyScatter, mossPrototypes, sporophytePrototype, leafPrototypes, grassPrototypes,
  scatterMoss, scatterSporophytes, scatterLeaves, scatterGrass, scatterDew } from "./spore_src/scatter.js";
import { buildMycelium } from "./spore_src/mycelium.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

const cfg = JSON.parse(fs.readFileSync(new URL("./spore_src/config.json", import.meta.url)));
const w = new Writer(), inst = {};
const at = (g, name) => g.attributes[name];

// ---- 地面、碎石（与网页版 app.js 同顺序：碎石 → 群落 → 湿点 → 地面网格）----
const terrain = new TerrainSampler(cfg);
const rocks = scatterRocks(cfg, terrain);
const rockProtos = rockPrototypes(cfg.seed);
{ // 前景主石：单独高细分（app.js 同算法、同种子）
  const k = rocks.find(o => o.hero);
  const geo0 = new THREE.IcosahedronGeometry(1, 5), n = new Noise(cfg.seed + 77), p = geo0.attributes.position;
  for (let v = 0; v < p.count; v++) { const x = p.getX(v), y = p.getY(v), z = p.getZ(v), f = 1 + 0.14 * n.fbm3(x * 1.6, y * 1.6, z * 1.6, 4); p.setXYZ(v, x * f * 1.05, y * f * 0.62, z * f * 0.95); }
  geo0.deleteAttribute("normal"); geo0.deleteAttribute("uv");
  const merged = mergeVertices(geo0); merged.computeVertexNormals(); merged.translate(0, -0.1, 0); merged.applyMatrix4(k.matrix);
  w.addG("HeroRock", merged, "WetRock");
  k.skip = true;
}
for (let p = 0; p < 8; p++) for (const lod of ["near", "far"]) {
  const list = rocks.filter(k => !k.skip && k.proto === p && (lod === "near" ? k.size > 0.1 : k.size <= 0.1));
  if (!list.length) continue;
  w.addG(`Rock_${p}_${lod}`, rockProtos[p][lod].clone(), "WetRock");
  inst[`Rock_${p}_${lod}`] = w.instances(list.map(k => [k.matrix]));
}
const bank = buildPrototypeBank(cfg.seed);
const fungi = colonyScatter(cfg, terrain, rocks);
for (const f of fungi) terrain.wet.push({ x: f.x, z: f.z, r: 0.25 + f.R, k: 0.25 });
const ground = terrain.buildMesh(null);
w.addG("Ground", ground.geometry, "Soil", { customs: { 0: [2, (i, g) => [at(g, "aWet").array[i], at(g, "aMoss").array[i]]] } });

// ---- 菌菇：8 物种 × 3 档 LOD；顶点 CUSTOM0 = 闭合时位置 + 部位，CUSTOM1 = 菌柄顶端 + 厚度，CUSTOM2 = 角度/径向 ----
for (const key of SPECIES_KEYS) {
  const b = bank[key];
  for (const lod of ["near", "mid", "far"]) {
    const g = b[lod];
    const rel = at(g, "aCapRel").array, part = at(g, "aPart").array, tip = at(g, "aTip").array, thick = at(g, "aThick").array, cap = at(g, "aCap").array;
    w.addG(`Fungus_${key}_${lod}`, g, `Fungus_${key}`, { customs: {
      0: [4, i => [rel[i * 3], rel[i * 3 + 1], rel[i * 3 + 2], part[i]]],
      1: [4, i => [tip[i * 3], tip[i * 3 + 1], tip[i * 3 + 2], thick[i]]],
      2: [2, i => [cap[i * 2], cap[i * 2 + 1]]],
    } });
  }
  // 实例：颜色 = aInst2（明暗, 轮廓起伏, 摆动, 冷暖），自定义 = aInst（出生, 持续, 种子, 张开度）
  inst[`Fungus_${key}`] = w.instances(fungi.filter(f => f.species === key).map(f => [f.matrix, [f.tint, f.wob, f.sway, f.hue], [f.birth, f.dur, f.seed, f.open]]));
}

// ---- 苔藓 / 孢蒴 / 落叶 / 草叶：CUSTOM0 = aH（根→尖）+ aUV2 ----
const plantG = (key, g, mat) => w.addG(key, g, mat, { customs: { 0: [3, (i, gg) => [at(gg, "aH") ? at(gg, "aH").array[i] : 1,
  at(gg, "aUV2") ? at(gg, "aUV2").array[i * 2] : 0, at(gg, "aUV2") ? at(gg, "aUV2").array[i * 2 + 1] : 0]] } });
const mossAll = scatterMoss(cfg, terrain, rocks, cfg.moss.high), mossProtos = mossPrototypes(cfg.seed);
mossProtos.forEach((g, p) => {
  plantG(`Moss_${p}`, g, "Moss");
  inst[`Moss_${p}`] = w.instances(mossAll.filter(o => o.proto === p).map(o => [new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.yaw), new THREE.Vector3(o.s, o.s * o.sy, o.s)),
    [o.tint * lerp(0.9, 1.08, o.warm), o.tint, o.tint * lerp(1.05, 0.8, o.warm), 1]]));
});
const sporAll = scatterSporophytes(cfg, terrain, mossAll, cfg.sporophytes.high);
plantG("Sporophyte", sporophytePrototype(), "Sporophyte");
inst.Sporophyte = w.instances(sporAll.map(o => [new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.lean, o.yaw, o.lean * 0.5)), new THREE.Vector3(o.s, o.s, o.s))]));
const leaves = scatterLeaves(cfg, terrain, fungi), leafProtos = leafPrototypes(cfg.seed);
leafProtos.forEach((g, p) => {
  const list = leaves.filter(o => o.proto === p); if (!list.length) return;
  plantG(`Leaf_${p}`, g, "Leaf");
  inst[`Leaf_${p}`] = w.instances(list.map(o => { const t = o.tone; return [new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z), o.q, new THREE.Vector3(o.s, o.s, o.s)),
    [lerp(0.85, 1.25, t), lerp(0.8, 1.15, t), lerp(0.75, 0.9, t), 1]]; }));
});
const grass = scatterGrass(cfg, terrain), grassProtos = grassPrototypes(cfg.seed);
grassProtos.forEach((g, p) => {
  const list = grass.filter(o => o.proto === p); if (!list.length) return;
  plantG(`Grass_${p}`, g, "GrassBlade");
  inst[`Grass_${p}`] = w.instances(list.map(o => [new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.yaw), new THREE.Vector3(o.h, o.h, o.h))]));
});

// ---- 菌丝：CUSTOM0 = 生长顺序 + 横向坐标 ----
const myc = buildMycelium(cfg, terrain, fungi);
w.addG("Mycelium", myc.geometry, "Mycelium", { customs: { 0: [2, (i, g) => [at(g, "aOrder").array[i], at(g, "aW").array[i]]] } });

// ---- 露珠（位置、半径、出现时刻）与孢子发射点 ----
const dew = scatterDew(cfg, terrain, rocks, mossAll, fungi, bank);
const dewArr = new Float32Array(dew.length * 5); dew.forEach((d, i) => dewArr.set([d.x, d.y, d.z, d.r, Math.max(d.birth, -1e6)], i * 5));
const emit = fungi.filter(f => ["amber", "glow", "parasol", "inkcap", "chanterelle"].includes(f.species) && Math.hypot(f.x - 0.1, f.z - 1.2) < 9)
  .sort((a, b) => Math.hypot(a.x - 0.1, a.z - 1.6) - Math.hypot(b.x - 0.1, b.z - 1.6)).slice(0, 256);
const emitArr = new Float32Array(emit.length * 4);
emit.forEach((f, i) => { const tip = bank[f.species].tip.clone().applyMatrix4(f.matrix); emitArr.set([tip.x, tip.y - SPECIES[f.species].R * f.s * 0.25, tip.z, f.birth + f.dur * 0.9], i * 4); });

// ---- 程序化细节贴图（与 materials.js bakeDetailTextures 同一公式，CPU 烘 512²）----
const DS = 512;
const fr = x => x - Math.floor(x);
const th = (x, y, P) => { x = ((x % P) + P) % P; y = ((y % P) + P) % P; let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fr((a + b) * c); };
const tn = (x, y, P) => { const i = Math.floor(x), j = Math.floor(y); let fx = x - i, fy = y - j; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  return lerp(lerp(th(i, j, P), th(i + 1, j, P), fx), lerp(th(i, j + 1, P), th(i + 1, j + 1, P), fx), fy); };
const tf = (x, y, P) => { let s = 0, a = 0.5; for (let k = 0; k < 6; k++) { s += a * tn(x, y, P); x *= 2; y *= 2; P *= 2; a *= 0.5; } return s; };
const cellular = (x, y, P) => { const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j; let d = 8;
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ox = th(i + a, j + b, P), oy = th(i + a + 19.7, j + b + 19.7, P); d = Math.min(d, Math.hypot(a + ox - fx, b + oy - fy)); } return d; };
const sm = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const det = new Uint8Array(DS * DS * 4), hgt = new Float32Array(DS * DS);
for (let y = 0; y < DS; y++) for (let x = 0; x < DS; x++) {
  const u = (x + 0.5) / DS, v = (y + 0.5) / DS, px = u * 8, py = v * 8;
  const wx = tf(px + 3.1, py + 3.1, 8), wy = tf(px + 7.7, py + 7.7, 8);
  const h = tf(px + wx * 1.4, py + wy * 1.4, 8), grain = tn(u * 192, v * 192, 192), spots = 1 - sm(0, 0.18, cellular(u * 20, v * 20, 20));
  const r = h * 0.7 + grain * 0.3, g = tf(px * 0.5 + 11, py * 0.5 + 11, 4) * 0.75 + grain * 0.25, bb = 0.5 + 0.5 * tn(u * 32, v * 32, 32);
  const k = (y * DS + x) * 4; hgt[y * DS + x] = r;
  det[k] = Math.round(clamp(r, 0, 1) * 255); det[k + 1] = Math.round(clamp(g, 0, 1) * 255); det[k + 2] = Math.round(clamp(bb, 0, 1) * 255); det[k + 3] = Math.round(clamp(spots, 0, 1) * 255);
}
const detN = new Uint8Array(DS * DS * 4);
for (let y = 0; y < DS; y++) for (let x = 0; x < DS; x++) {
  const H = (i, j) => hgt[((j + DS) % DS) * DS + ((i + DS) % DS)];
  let nx = (H(x - 1, y) - H(x + 1, y)) * 14 * (1024 / DS), ny = (H(x, y - 1) - H(x, y + 1)) * 14 * (1024 / DS), nz = 1; const l = Math.hypot(nx, ny, nz);
  const k = (y * DS + x) * 4; detN[k] = Math.round((nx / l * 0.5 + 0.5) * 255); detN[k + 1] = Math.round((ny / l * 0.5 + 0.5) * 255); detN[k + 2] = Math.round((nz / l * 0.5 + 0.5) * 255); detN[k + 3] = 255;
}

// ---- 接触遮蔽（app.js 同样的斑点叠乘，1024²）与地面高度图（孢子落地用，256²）----
const CB = [-8, -14, 16, 22], CR = 1024, cf = new Float32Array(CR * CR).fill(1);
const blob = (x, z, rad, k) => {
  const px = (x - CB[0]) / CB[2] * CR, py = (z - CB[1]) / CB[3] * CR, rr = Math.max(1.5, rad / CB[2] * CR), lo = 1 - k;
  for (let yy = Math.max(0, Math.floor(py - rr)); yy <= Math.min(CR - 1, Math.ceil(py + rr)); yy++)
    for (let xx = Math.max(0, Math.floor(px - rr)); xx <= Math.min(CR - 1, Math.ceil(px + rr)); xx++) {
      const d = Math.hypot(xx + 0.5 - px, yy + 0.5 - py); if (d > rr) continue;
      cf[yy * CR + xx] *= lerp(lo, 1, clamp((d - rr * 0.25) / (rr * 0.75), 0, 1));
    }
};
for (const f of fungi) { const sp = SPECIES[f.species]; blob(f.x, f.z, (sp.stem ? sp.stem.rBase * 5 : sp.R * 1.4) * f.s, 0.55); if (sp.R * f.s > 0.15) blob(f.x, f.z, sp.R * f.s * 1.3, 0.25); }
for (const k of rocks) blob(k.x, k.z, k.size * 1.7, k.size > 0.05 ? 0.5 : 0.3);
const contact = Uint8Array.from(cf, v => Math.round(clamp(v, 0, 1) * 255));
const G = cfg.ground, HB = [G.xMin - G.pad, G.zMin - G.pad, G.xMax - G.xMin + 2 * G.pad, G.zMax - G.zMin + 2 * G.pad], HR = 256, hmap = new Float32Array(HR * HR);
for (let j = 0; j < HR; j++) for (let i = 0; i < HR; i++) hmap[j * HR + i] = terrain.height(HB[0] + (i + 0.5) / HR * HB[2], HB[1] + (j + 0.5) / HR * HB[3]);

// ---- 自动机位（app.js 同算法）、菌柄碰撞体（第一人称避让）----
const presets = cfg.camera.presets.map(p => ({ ...p }));
{
  const par = fungi.find(f => f.species === "parasol" && f.colony === "parasol") || fungi.find(f => f.species === "parasol");
  const P = presets.find(p => p.auto === "underParasol");
  if (par && P) { const tip = bank.parasol.tip.clone().applyMatrix4(par.matrix); P.position = [par.x + 0.55, terrain.height(par.x + 0.55, par.z + 0.6) + 0.12, par.z + 0.6]; P.target = [tip.x, tip.y - 0.02, tip.z]; }
  const D = presets.find(p => p.auto === "dewClose"), heroRock = rocks.find(k => k.hero);
  const drop = dew.filter(d => Math.hypot(d.x - heroRock.x, d.z - heroRock.z) < heroRock.size).sort((a, b) => b.r - a.r)[0];
  if (D && drop) { D.position = [drop.x + 0.07, drop.y + 0.03, drop.z + 0.11]; D.target = [drop.x, drop.y, drop.z]; }
}
const obstacles = fungi.filter(f => SPECIES[f.species].stem).map(f => {
  const sp = SPECIES[f.species], tip = bank[f.species].tip.clone().applyMatrix4(f.matrix);
  return [f.x, f.z, sp.stem.rBase * f.s * 1.4 + 0.012, tip.y];
});
const fungiInfo = fungi.map(f => [f.species, f.x, f.y, f.z, f.birth, f.dur, SPECIES[f.species].R * f.s]);

w.save(new URL("../data/spore/", import.meta.url).pathname, {
  instances: inst, config: cfg, presets,
  dew: { ...w.raw(dewArr), n: dew.length }, emitters: { ...w.raw(emitArr), n: emit.length },
  detail: { ...w.raw(det), res: DS }, detailN: { ...w.raw(detN), res: DS },
  contact: { ...w.raw(contact), res: CR, bounds: CB }, height: { ...w.raw(hmap), res: HR, bounds: HB },
  obstacles, fungi: fungiInfo, species: Object.fromEntries(SPECIES_KEYS.map(k => [k, { R: SPECIES[k].R, glows: !!SPECIES[k].glows, tip: bank[k].tip.toArray(), capTop: bank[k].capTop }])),
});
console.log(`fungi=${fungi.length} rocks=${rocks.length} moss=${mossAll.length} spor=${sporAll.length} leaves=${leaves.length} grass=${grass.length} dew=${dew.length} emit=${emit.length}`);
