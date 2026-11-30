// 场景组装：读 config.json → 同一个种子生成全部资产 → 实例化 → 光、雾、生长、孢子 → 后期 → 交互
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { lerp, clamp, smoothstep } from "./noise.js";
import { TerrainSampler } from "./terrain.js";
import { SPECIES, SPECIES_KEYS, buildPrototypeBank } from "./fungi.js";
import { rockPrototypes, scatterRocks, colonyScatter, mossPrototypes, sporophytePrototype, leafPrototypes, grassPrototypes,
  scatterMoss, scatterSporophytes, scatterLeaves, scatterGrass, scatterDew } from "./scatter.js";
import { buildMycelium } from "./mycelium.js";
import { shared, bakeDetailTextures, mushroomMaterials, mushroomDepthMaterial, soilMaterial, rockMaterial, mossMaterial,
  sporophyteMaterial, leafMaterial, grassMaterial, myceliumMaterial } from "./materials.js";
import { Lighting } from "./lighting.js";
import { TIERS, ORDER, initialTier, Watchdog } from "./quality.js";
import { Post } from "./post.js";
import { makeDew } from "./dew.js";
import { Spores } from "./spores.js";
import { Ambience } from "./audio.js";
import { LOOK } from "./materials.js";
import { buildExportScene, prototypeLibrary, exportGLB, download, toBase64 } from "./export.js";

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
// 阶段门禁（手册 P18）：1 灰模 → 2 实例扩展 → 3 材质 → 4 光与雾 → 5 动态（生长、孢子、露珠）→ 6 最终（后期）
const STAGE = clamp(parseInt(params.get("stage") || "6", 10) || 6, 1, 6);
const GRAY = params.get("view") === "gray" || STAGE <= 2;
const DEBUG = params.has("debug");
const yieldUI = () => new Promise(r => setTimeout(r, 0));

function status(text, pct) {
  const s = $("#load-step"); if (s) s.textContent = text;
  const b = $("#load-bar"); if (b && pct != null) b.style.width = `${pct}%`;
}
function fail(msg) { const e = $("#err"); e.hidden = false; $("#err-msg").textContent = msg; const l = $("#loading"); if (l) l.hidden = true; }
window.addEventListener("error", ev => fail(`出错了：${ev.message}`));
window.addEventListener("unhandledrejection", ev => fail(`出错了：${ev.reason?.message || ev.reason}`));

async function boot() {
  status("读取参数", 3);
  const cfg = await (await fetch("config.json")).json();
  const canvas = $("#c");
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", stencil: false }); }
  catch (e) { fail("这台设备的浏览器打不开 WebGL，没法实时渲染。换 Chrome 或系统自带浏览器再试。"); return; }
  if (!renderer.capabilities.isWebGL2) { fail("需要 WebGL2。请更新浏览器后再试。"); return; }
  const floatRT = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float");
  const usePost = floatRT && !params.has("nopost") && STAGE >= 4;
  const fullFloat = renderer.extensions.has("EXT_color_buffer_float");
  // 走自写后期时，色调映射在最后一步统一做；不支持浮点渲染目标的设备直接上屏，由材质自己做 AgX
  renderer.toneMapping = usePost ? THREE.NoToneMapping : THREE.AgXToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  renderer.debug.onShaderError = () => fail("着色器编译失败（详情在浏览器控制台）。可以加 ?q=low 再试一次。");

  let tierName = initialTier(), tier = { ...TIERS[tierName] };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(cfg.camera.fov, innerWidth / innerHeight, cfg.camera.near, cfg.camera.far);

  // ---------- 生成 ----------
  status("烘焙有机细节贴图", 8); await yieldUI();
  bakeDetailTextures(renderer, tierName === "low" ? 512 : 1024);
  shared.uGray.value = GRAY ? 1 : 0;

  status("地面与湿润碎石", 14); await yieldUI();
  const terrain = new TerrainSampler(cfg);
  const rocks = scatterRocks(cfg, terrain);
  const rockProtos = rockPrototypes(cfg.seed);
  const matRock = rockMaterial();
  const rockMeshes = [];
  // 前景主石离镜头只有半米：单独用高细分（其余石头共享 8 个原型）
  {
    const k = rocks.find(o => o.hero);
    const geo = new THREE.IcosahedronGeometry(1, 5), n = new (await import("./noise.js")).Noise(cfg.seed + 77), p = geo.attributes.position;
    for (let v = 0; v < p.count; v++) { const x = p.getX(v), y = p.getY(v), z = p.getZ(v), f = 1 + 0.14 * n.fbm3(x * 1.6, y * 1.6, z * 1.6, 4); p.setXYZ(v, x * f * 1.05, y * f * 0.62, z * f * 0.95); }
    geo.deleteAttribute("normal"); geo.deleteAttribute("uv");
    const merged = (await import("three/addons/utils/BufferGeometryUtils.js")).mergeVertices(geo); merged.computeVertexNormals(); merged.translate(0, -0.1, 0);
    const m = new THREE.Mesh(merged, matRock); m.applyMatrix4(k.matrix); m.castShadow = m.receiveShadow = true; scene.add(m);
    k.skip = true;
  }
  for (let p = 0; p < 8; p++) for (const lod of ["near", "far"]) {
    const list = rocks.filter(k => !k.skip && k.proto === p && (lod === "near" ? k.size > 0.1 : k.size <= 0.1));
    if (!list.length) continue;
    const m = new THREE.InstancedMesh(rockProtos[p][lod], matRock, list.length);
    list.forEach((k, i) => m.setMatrixAt(i, k.matrix));
    m.castShadow = lod === "near"; m.receiveShadow = true; m.frustumCulled = false;
    scene.add(m); rockMeshes.push(m);
  }

  status("菌菇原型库（8 个物种 × 3 档 LOD）", 24); await yieldUI();
  const bank = buildPrototypeBank(cfg.seed);
  const fungi = colonyScatter(cfg, terrain, rocks);
  for (const f of fungi) terrain.wet.push({ x: f.x, z: f.z, r: 0.25 + f.R, k: 0.25 });

  status("地面网格", 34); await yieldUI();
  const ground = terrain.buildMesh(soilMaterial());
  scene.add(ground);

  status("群落实例化", 42); await yieldUI();
  const fungusMats = mushroomMaterials(), depthMat = mushroomDepthMaterial();
  const LODS = ["near", "mid", "far"];
  const fungusMeshes = {};
  for (const key of SPECIES_KEYS) {
    const n = Math.max(1, fungi.filter(f => f.species === key).length);
    fungusMeshes[key] = {};
    for (const lod of LODS) {
      const geo = bank[key][lod];
      geo.setAttribute("aInst", new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
      geo.setAttribute("aInst2", new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
      const m = new THREE.InstancedMesh(geo, fungusMats[key], n);
      m.customDepthMaterial = depthMat;
      m.castShadow = lod !== "far"; m.receiveShadow = true; m.frustumCulled = false; m.count = 0;   // 远景不投影：它们本来就在阴影范围外
      scene.add(m); fungusMeshes[key][lod] = m;
    }
  }
  // P21 GrowthLOD：按「菌盖在屏幕上占多大」选细分，带迟滞，避免在阈值附近来回跳
  const lodState = new Int8Array(fungi.length).fill(-1);
  const tanHalf = () => Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const tmpV = new THREE.Vector3();
  function updateFungusLOD() {
    const [nearT, midT] = cfg.fungi.lodScreen, hy = cfg.fungi.lodHysteresis, th = tanHalf();
    for (const key of SPECIES_KEYS) for (const lod of LODS) fungusMeshes[key][lod].count = 0;
    fungi.forEach((f, i) => {
      tmpV.set(f.x, f.y + (bank[f.species].capTop * f.s * f.sy) * 0.8, f.z);
      const sr = (f.R * 1.2) / (Math.max(0.05, tmpV.distanceTo(camera.position)) * th);
      // 迟滞：升到更细一档要越过阈值的 (1+hy) 倍，降回去要低于 (1-hy) 倍
      const cur = lodState[i], nE = nearT * (1 + hy), nX = nearT * (1 - hy), mE = midT * (1 + hy), mX = midT * (1 - hy);
      const lv = cur < 0 ? (sr > nearT ? 0 : sr > midT ? 1 : 2)
        : cur === 0 ? (sr > nX ? 0 : sr > mX ? 1 : 2)
        : cur === 1 ? (sr > nE ? 0 : sr > mX ? 1 : 2)
        : (sr > nE ? 0 : sr > mE ? 1 : 2);
      lodState[i] = lv;
      const m = fungusMeshes[f.species][LODS[lv]], k = m.count++;
      m.setMatrixAt(k, f.matrix);
      m.geometry.attributes.aInst.setXYZW(k, f.birth, f.dur, f.seed, f.open);
      m.geometry.attributes.aInst2.setXYZW(k, f.tint, f.wob, f.sway, f.hue);
    });
    for (const key of SPECIES_KEYS) for (const lod of LODS) {
      const m = fungusMeshes[key][lod];
      m.instanceMatrix.needsUpdate = true; m.geometry.attributes.aInst.needsUpdate = true; m.geometry.attributes.aInst2.needsUpdate = true;
    }
  }

  // ---------- 苔藓、孢蒴、落叶、草叶、菌丝 ----------
  status("苔藓、孢蒴与落叶", 52); await yieldUI();
  const extras = new THREE.Group(); scene.add(extras);
  const mossAll = scatterMoss(cfg, terrain, rocks, cfg.moss.high);
  const mossProtos = mossPrototypes(cfg.seed), matMoss = mossMaterial();
  const mossMeshes = mossProtos.map((g, p) => {
    const m = new THREE.InstancedMesh(g, matMoss, Math.max(1, mossAll.filter(o => o.proto === p).length));
    m.castShadow = false; m.receiveShadow = true; m.frustumCulled = false; m.count = 0; extras.add(m); return m;
  });
  const mossMat4 = mossAll.map(o => new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.yaw), new THREE.Vector3(o.s, o.s * o.sy, o.s)));
  const mossCol = mossAll.map(o => new THREE.Color().setRGB(o.tint * lerp(0.9, 1.08, o.warm), o.tint, o.tint * lerp(1.05, 0.8, o.warm)));
  const sporAll = scatterSporophytes(cfg, terrain, mossAll, cfg.sporophytes.high);
  const sporMesh = new THREE.InstancedMesh(sporophytePrototype(), sporophyteMaterial(), Math.max(1, sporAll.length));
  sporMesh.castShadow = false; sporMesh.receiveShadow = true; sporMesh.frustumCulled = false; extras.add(sporMesh);
  const sporMat4 = sporAll.map(o => new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(o.lean, o.yaw, o.lean * 0.5)), new THREE.Vector3(o.s, o.s, o.s)));
  // 只画离镜头最近的那一批（数量随画质档），镜头移动超过 0.4 m 才重排
  const smallPos = new THREE.Vector3(1e9, 0, 0);
  function updateSmall(force = false) {
    if (!force && smallPos.distanceToSquared(camera.position) < 0.16) return;
    smallPos.copy(camera.position);
    const cx = camera.position.x, cz = camera.position.z;
    const pick = (all, n) => all.map((o, i) => [i, (o.x - cx) ** 2 + (o.z - cz) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, n).map(a => a[0]);
    mossMeshes.forEach(m => (m.count = 0));
    for (const i of pick(mossAll, cfg.moss[tier.moss])) { const m = mossMeshes[mossAll[i].proto], k = m.count++; m.setMatrixAt(k, mossMat4[i]); m.setColorAt(k, mossCol[i]); }
    mossMeshes.forEach(m => { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; });
    sporMesh.count = 0;
    for (const i of pick(sporAll, cfg.sporophytes[tier.spor])) sporMesh.setMatrixAt(sporMesh.count++, sporMat4[i]);
    sporMesh.instanceMatrix.needsUpdate = true;
  }
  const leaves = scatterLeaves(cfg, terrain, fungi), leafProtos = leafPrototypes(cfg.seed), matLeaf = leafMaterial();
  leafProtos.forEach((g, p) => {
    const list = leaves.filter(o => o.proto === p); if (!list.length) return;
    const m = new THREE.InstancedMesh(g, matLeaf, list.length);
    list.forEach((o, i) => { m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z), o.q, new THREE.Vector3(o.s, o.s, o.s)));
      const t = o.tone; m.setColorAt(i, new THREE.Color().setRGB(lerp(0.85, 1.25, t), lerp(0.8, 1.15, t), lerp(0.75, 0.9, t))); });
    m.castShadow = false; m.receiveShadow = true; m.frustumCulled = false; extras.add(m);   // 落叶贴地，投影几乎看不见
  });
  const grass = scatterGrass(cfg, terrain), grassProtos = grassPrototypes(cfg.seed), matGrass = grassMaterial();
  grassProtos.forEach((g, p) => {
    const list = grass.filter(o => o.proto === p); if (!list.length) return;
    const m = new THREE.InstancedMesh(g, matGrass, list.length);
    list.forEach((o, i) => m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(o.x, o.y, o.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.yaw), new THREE.Vector3(o.h, o.h, o.h))));
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; extras.add(m);
  });
  status("菌丝网络", 60); await yieldUI();
  const myc = buildMycelium(cfg, terrain, fungi);
  const mycMat = myceliumMaterial(); mycMat.polygonOffset = true; mycMat.polygonOffsetFactor = -2; mycMat.polygonOffsetUnits = -2;
  const mycMesh = new THREE.Mesh(myc.geometry, mycMat); mycMesh.receiveShadow = true; extras.add(mycMesh);
  const dew = scatterDew(cfg, terrain, rocks, mossAll, fungi, bank);
  extras.visible = STAGE >= 2;

  // ---------- 接触遮蔽贴图：菌柄脚下、石头脚下的暗斑 ----------
  status("接触遮蔽", 66); await yieldUI();
  {
    const B = shared.uContactBounds.value, res = 1024;
    const cv = document.createElement("canvas"); cv.width = cv.height = res;
    const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, res, res); g.globalCompositeOperation = "multiply";
    const blob = (x, z, rad, k) => {
      const px = (x - B.x) / B.z * res, py = (z - B.y) / B.w * res, rr = Math.max(1.5, rad / B.z * res);
      const grd = g.createRadialGradient(px, py, rr * 0.25, px, py, rr); const c = Math.round(255 * (1 - k));
      grd.addColorStop(0, `rgb(${c},${c},${c})`); grd.addColorStop(1, "#fff"); g.fillStyle = grd; g.beginPath(); g.arc(px, py, rr, 0, Math.PI * 2); g.fill();
    };
    for (const f of fungi) { const sp = SPECIES[f.species]; blob(f.x, f.z, (sp.stem ? sp.stem.rBase * 5 : sp.R * 1.4) * f.s, 0.55); if (sp.R * f.s > 0.15) blob(f.x, f.z, sp.R * f.s * 1.3, 0.25); }
    for (const k of rocks) blob(k.x, k.z, k.size * 1.7, k.size > 0.05 ? 0.5 : 0.3);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.NoColorSpace;
    shared.uContact.value = tex;
  }

  // ---------- 光 ----------
  status("林间光线与环境反射", 74); await yieldUI();
  const light = new Lighting(renderer, scene, cfg);
  let timeOfDay = Number(params.get("tod") ?? 0);
  light.setTime(timeOfDay);

  // ---------- 露珠、孢子、后期 ----------
  status("露珠、孢子与后期", 82); await yieldUI();
  const dewSys = makeDew(dew, light.sky, cfg.dew.nearHQ);
  let spores = null;
  if (STAGE >= 5) {
    scene.add(dewSys.near, dewSys.far);
    if (fullFloat && !params.has("nospores")) {
      try { spores = new Spores(renderer, cfg, fungi, bank, terrain.heightTexture(256)); scene.add(spores.points); }
      catch (e) { console.warn(e); spores = null; }
    }
  }
  const post = usePost ? new Post(renderer, scene, camera) : null;
  if (post) { dewSys.material.uniforms.tOpaque.value = post.rtOpaque.texture; dewSys.material.uniforms.uHasOpaque.value = 1; }
  else camera.layers.enableAll();                               // 直接上屏：露珠和孢子跟主场景一起画
  if (post && STAGE < 6) { post.p.dofOn = false; post.p.bloomOn = false; post.p.taa = false; post.p.fxaa = true; post.p.grain = 0; post.p.vig = 0; post.p.ca = 0; }
  let focusDist = 2.8, manualFocus = null;

  // ---------- 相机与交互 ----------
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 0.06; controls.maxDistance = 9;
  controls.maxPolarAngle = Math.PI * 0.56;
  controls.rotateSpeed = 0.55; controls.zoomSpeed = 0.8; controls.panSpeed = 0.7;
  const presets = cfg.camera.presets.map(p => ({ ...p }));
  // 两个自动机位：大伞菌下方仰视菌褶、前景主石上的露珠特写
  {
    const par = fungi.find(f => f.species === "parasol" && f.colony === "parasol") || fungi.find(f => f.species === "parasol");
    const P = presets.find(p => p.auto === "underParasol");
    if (par && P) {
      const tip = bank.parasol.tip.clone().applyMatrix4(par.matrix);
      P.position = [par.x + 0.55, terrain.height(par.x + 0.55, par.z + 0.6) + 0.12, par.z + 0.6]; P.target = [tip.x, tip.y - 0.02, tip.z];
    }
    const D = presets.find(p => p.auto === "dewClose"), heroRock = rocks.find(k => k.hero);
    const drop = dew.filter(d => Math.hypot(d.x - heroRock.x, d.z - heroRock.z) < heroRock.size).sort((a, b) => b.r - a.r)[0];
    if (D && drop) { D.position = [drop.x + 0.07, drop.y + 0.03, drop.z + 0.11]; D.target = [drop.x, drop.y, drop.z]; }
  }
  let tween = null, presetIdx = 0;
  function goPreset(i, instant = false) {
    const P = presets[i]; if (!P.position) return;
    const to = { p: new THREE.Vector3().fromArray(P.position), t: new THREE.Vector3().fromArray(P.target) };
    if (instant) { camera.position.copy(to.p); controls.target.copy(to.t); controls.update(); tween = null; return; }
    tween = { from: { p: camera.position.clone(), t: controls.target.clone() }, to, k: 0 };
  }
  // 相机不能钻进地下，也不能穿进菌柄和菌盖
  const colliders = fungi.filter(f => SPECIES[f.species].stem).map(f => {
    const sp = SPECIES[f.species], tip = bank[f.species].tip.clone().applyMatrix4(f.matrix);
    return { x: f.x, z: f.z, rs: sp.stem.rBase * f.s * 1.4 + 0.02, tipY: tip.y, tx: tip.x, tz: tip.z, R: sp.R * f.s + 0.02, top: f.y + bank[f.species].capTop * f.s * f.sy + 0.02 };
  });
  function collide() {
    const p = camera.position, g = cfg.ground;
    p.x = clamp(p.x, g.xMin - 2, g.xMax + 2); p.z = clamp(p.z, g.zMin - 2, g.zMax + 3);
    const floor = terrain.height(p.x, p.z) + 0.035;
    if (p.y < floor) p.y = floor;
    for (const c of colliders) {
      if (Math.abs(p.x - c.x) > c.R + 0.3 || Math.abs(p.z - c.z) > c.R + 0.3) continue;
      if (p.y < c.tipY) { const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz); if (d < c.rs) { p.x = c.x + dx / (d || 1) * c.rs; p.z = c.z + dz / (d || 1) * c.rs; } }
      else if (p.y < c.top) { const dx = p.x - c.tx, dz = p.z - c.tz, d = Math.hypot(dx, dz); if (d < c.R) { p.x = c.tx + dx / (d || 1) * c.R; p.z = c.tz + dz / (d || 1) * c.R; } }
    }
    controls.target.y = Math.max(controls.target.y, terrain.height(controls.target.x, controls.target.z) + 0.01);
  }

  // ---------- 画质 ----------
  function applyTier(name, { manual = false } = {}) {
    tierName = name; tier = { ...TIERS[name] };
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, tier.dpr));
    if (post) {
      post.p.volSteps = tier.vol; post.p.dofN = tier.dof;
      if (STAGE >= 6) post.p.bloomOn = tier.bloom;
    }
    if (spores) spores.setDrawCount(cfg.spores[tier.spores] ** 2);
    resize(); updateSmall(true); dewSys.update(camera.position, tier.dewHQ, true);
    if (manual) watchdog.enabled = false;
  }
  const watchdog = new Watchdog(fps => {
    const i = ORDER.indexOf(tierName);
    if (i < ORDER.length - 1) applyTier(ORDER[i + 1]);
  });
  if (params.get("wd") === "0") watchdog.enabled = false;
  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.fov = clamp(cfg.camera.fov / Math.pow(Math.min(1, camera.aspect), 0.42), cfg.camera.fov, 68);   // 竖屏放宽纵向视角
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    const dpr = renderer.getPixelRatio();
    if (post) { post.setSize(innerWidth, innerHeight, dpr); dewSys.material.uniforms.uRes.value.copy(post.size); }
    else dewSys.material.uniforms.uRes.value.set(innerWidth * dpr, innerHeight * dpr);
    if (spores) { spores.points.material.uniforms.uViewH.value = innerHeight * dpr; spores.points.material.uniforms.uPx.value = dpr; }
  }
  addEventListener("resize", resize);

  // ---------- 模拟时钟 ----------
  let simT = Number(params.get("t") || 30), paused = params.has("pause"), speed = 1;
  let growStart = -1e4;                                       // 默认整片森林已经成熟；「重新生长」把它设成当前时刻
  if (params.has("grow")) growStart = simT - Number(params.get("grow"));

  const statsEl = $("#stats");
  // ---------- 界面 ----------
  const toastEl = $("#toast"); let toastTimer = 0;
  function toast(msg) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (toastEl.hidden = true), 2400); }
  const panels = { light: [$("#panel-light"), $("#btn-light")], set: [$("#panel-set"), $("#btn-set")] };
  function openPanel(key) {
    for (const [k, [pn, bt]] of Object.entries(panels)) { const on = k === key && pn.hidden; pn.hidden = !on; bt.setAttribute("aria-expanded", on); }
  }
  $("#btn-light").addEventListener("click", () => openPanel("light"));
  $("#btn-set").addEventListener("click", () => openPanel("set"));
  $("#btn-view").addEventListener("click", () => { presetIdx = (presetIdx + 1) % presets.length; goPreset(presetIdx); manualFocus = null; $("#view-name").textContent = presets[presetIdx].name; });
  $("#btn-reset").addEventListener("click", () => { presetIdx = 0; goPreset(0); manualFocus = null; $("#view-name").textContent = presets[0].name; toast("对焦回到自动"); });
  $("#btn-pause").addEventListener("click", () => { paused = !paused; $("#btn-pause").setAttribute("aria-pressed", paused); $("#pause-label").textContent = paused ? "继续" : "暂停"; });
  $("#btn-grow").addEventListener("click", () => { growStart = simT; toast("重新生长：菌丝先蔓延，菌菇随后破土、开伞"); });
  const todIn = $("#tod"), todName = $("#tod-name");
  const todLabel = t => cfg.light.presets[Math.round(t * (cfg.light.presets.length - 1))].name;
  todIn.value = timeOfDay; todName.textContent = todLabel(timeOfDay);
  let envTimer = 0;
  todIn.addEventListener("input", () => {
    timeOfDay = Number(todIn.value); light.setTime(timeOfDay, false); todName.textContent = todLabel(timeOfDay);
    clearTimeout(envTimer); envTimer = setTimeout(() => light.bakeEnv(), 200);
  });
  const segSel = (root, attr, val) => root.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset[attr] === String(val)));
  $("#seg-tier").addEventListener("click", e => { const t = e.target.closest("button")?.dataset.t; if (!t) return; applyTier(t, { manual: true }); segSel($("#seg-tier"), "t", t); });
  $("#seg-speed").addEventListener("click", e => { const v = e.target.closest("button")?.dataset.s; if (!v) return; speed = Number(v); segSel($("#seg-speed"), "s", v); });
  const tog = (id, fn) => $(id).addEventListener("click", () => { const b = $(id), on = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", on); fn(on); });
  tog("#tog-dof", on => { if (post) post.p.dofOn = on; });
  const amb = new Ambience();
  tog("#tog-sound", on => { if (on) { if (!amb.start()) toast("这台设备不支持网页音频"); } else amb.stop(); });
  tog("#tog-stats", on => { statsEl.hidden = !on; });

  // 点按：对焦到点中的位置；点到菌菇时显示观察卡（射线 + 每株菌盖的包围球，按稳定 ID 查询）
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), sph = new THREE.Sphere(), hitP = new THREE.Vector3();
  const capCenters = fungi.map(f => {
    const P = bank[f.species], c = P.tip.clone().applyMatrix4(f.matrix);
    return { c, r: SPECIES[f.species].R * f.s * 1.1, base: new THREE.Vector3(f.x, f.y, f.z) };
  });
  let down = null;
  canvas.addEventListener("pointerdown", e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener("pointerup", e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || performance.now() - down.t > 400) { down = null; return; }
    down = null;
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    let best = null;
    capCenters.forEach((cc, i) => {
      const g = clamp((shared.uGrowT.value - fungi[i].birth) / fungi[i].dur, 0, 1); if (g < 0.1) return;
      sph.set(cc.c, cc.r); if (ray.ray.intersectSphere(sph, hitP)) { const d = hitP.distanceTo(camera.position); if (!best || d < best.d) best = { d, i, p: hitP.clone() }; }
    });
    const gh = ray.intersectObject(ground, false)[0];
    if (gh && (!best || gh.distance < best.d)) best = { d: gh.distance, i: -1, p: gh.point };
    if (!best) return;
    manualFocus = best.d;
    const af = $("#af"); af.style.left = `${e.clientX}px`; af.style.top = `${e.clientY}px`;
    af.classList.remove("on"); void af.offsetWidth; af.classList.add("on");
    clearTimeout(af._t); af._t = setTimeout(() => af.classList.remove("on"), 1100);
    if (best.i >= 0) showCard(best.i);
  });
  const card = $("#card"); let cardTimer = 0;
  function showCard(i) {
    const f = fungi[i], sp = SPECIES[f.species];
    const g = clamp((shared.uGrowT.value - f.birth) / f.dur, 0, 1);
    $("#card-name").textContent = sp.name; $("#card-latin").textContent = sp.latin;
    $("#card-meta").textContent = `生长 ${Math.round(g * 100)}% · 菌盖 ${(sp.R * f.s * 200).toFixed(0)} cm · 编号 ${f.id}`;
    $("#card-grow").style.width = `${g * 100}%`;
    card.hidden = false; card.classList.remove("in"); void card.offsetWidth; card.classList.add("in");
    clearTimeout(cardTimer); cardTimer = setTimeout(() => (card.hidden = true), 3200);
  }
  segSel($("#seg-tier"), "t", tierName); segSel($("#seg-speed"), "s", 1);

  applyTier(tierName);
  goPreset(0, true);
  if (params.has("preset")) goPreset(clamp(parseInt(params.get("preset"), 10) || 0, 0, presets.length - 1), true);
  updateFungusLOD(); updateSmall(true);

  status("编译着色器", 90); await yieldUI();
  try { await renderer.compileAsync(scene, camera); } catch (e) { /* 不支持并行编译时首帧再编译 */ }

  const clock = new THREE.Clock(), fwd = new THREE.Vector3(), focus = new THREE.Vector3();
  let frames = 0, statT = 0, statFrames = 0, lodTimer = 0;
  if (DEBUG) { statsEl.hidden = false; $("#tog-stats").setAttribute("aria-pressed", "true"); }
  function frame() {
    const realDt = Math.min(clock.getDelta(), 0.5);
    const dt = paused ? 0 : Math.min(realDt, 0.05) * speed;    // 单帧上限 50 ms（P19：恢复后不跳）
    simT += dt;
    shared.uTime.value = simT;
    const gt = simT - growStart;
    shared.uGrowT.value = gt;
    shared.uMycGrow.value = clamp((gt - cfg.growth.mycelium[0]) / (cfg.growth.mycelium[1] - cfg.growth.mycelium[0]), 0, 1.0001);

    if (tween) {
      tween.k = Math.min(1, tween.k + realDt / 1.8);
      const e = tween.k < 0.5 ? 4 * tween.k ** 3 : 1 - (-2 * tween.k + 2) ** 3 / 2;
      camera.position.lerpVectors(tween.from.p, tween.to.p, e); controls.target.lerpVectors(tween.from.t, tween.to.t, e);
      if (tween.k >= 1) tween = null;
    }
    controls.update(); collide(); camera.updateMatrixWorld();
    camera.getWorldDirection(fwd);
    focus.copy(controls.target);
    light.follow(focus.clone().addScaledVector(fwd.setY(0).normalize(), 1.2), tier.shadow);
    light.backdrop.position.copy(camera.position);
    if ((lodTimer += realDt) > 0.15) { lodTimer = 0; updateFungusLOD(); }
    updateSmall();
    dewSys.update(camera.position, tier.dewHQ);
    if (spores && dt > 0) spores.update(dt, gt); else if (spores && !spores.points.material.uniforms.tPos.value) spores.update(1 / 60, gt);

    renderer.info.reset();
    if (post) {
      // 自动对焦：跟随旋转中心；点按对焦时锁定到点中的距离（平滑过渡，像镜头在找焦）
      const want = manualFocus ?? camera.position.distanceTo(controls.target);
      focusDist += (want - focusDist) * Math.min(1, realDt * 4);
      Object.assign(post.p, { focus: focusDist, exposure: light.state.exposure, vol: light.state.vol });
      post.render(simT);
    } else renderer.render(scene, camera);

    watchdog.tick(realDt);
    statT += realDt; statFrames++;
    if (statT > 0.5 && !statsEl.hidden) {
      const i = renderer.info.render;
      statsEl.textContent = `${(statFrames / statT).toFixed(0)} fps · ${(i.triangles / 1000).toFixed(0)}k 三角形 · ${i.calls} 次绘制 · ${tier.label}`;
      statT = 0; statFrames = 0;
    }
    if (++frames === 3) { $("#loading").hidden = true; document.body.dataset.ready = "1"; }
    requestAnimationFrame(frame);
  }

  // ---------- 导出 GLB ----------
  // 菌菇导出成熟形态（菌盖全开）；颜色按部位（菌柄 / 菌盖 / 菌褶）和物种外观烘进顶点色；苔藓、草、落叶按根→尖烘顶点色。
  // 每株菌盖的轮廓起伏、张开度、摆动、透光、夜光只在实时版里。
  const s2l = v => Math.pow(v, 2.2), mixC = (a, b, t) => a.map((v, i) => s2l(v + (b[i] - v) * t)), sst = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  function fungusColored(geo, key) {
    const L = LOOK[key], g = geo.clone(), n = g.attributes.position.count, col = new Float32Array(n * 3), part = g.attributes.aPart, cap = g.attributes.aCap;
    for (let i = 0; i < n; i++) {
      const pt = part ? part.getX(i) : 1, u = cap ? cap.getY(i) : 0;
      const c = pt < 0.5 ? mixC(L.stemA, L.stemB, sst(0, 0.7, u)) : pt < 1.5 ? mixC(L.capA, L.capB, sst(0, 0.9, u)) : L.under.map(s2l);
      col.set(c, i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3)); return g;
  }
  function plantColored(geo, mat) {
    const u = mat.userData.uniforms, g = geo.clone(), n = g.attributes.position.count, col = new Float32Array(n * 3), aH = g.attributes.aH;
    const base = [u.uBase.value.r, u.uBase.value.g, u.uBase.value.b], tip = [u.uTip.value.r, u.uTip.value.g, u.uTip.value.b];
    for (let i = 0; i < n; i++) col.set(mixC(base, tip, sst(0, 1, aH ? aH.getX(i) : 1)), i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(col, 3)); return g;
  }
  const EXPORT_MATS = { Soil: { color: "#3a2a1e", rough: 0.9 }, WetRock: { color: "#5a5650", rough: 0.55 }, Mycelium: { color: "#e8e2d2", rough: 0.6 },
    Fungus: { color: "#ffffff", rough: 0.45 }, Moss: { color: "#ffffff", rough: 0.75 }, Sporophyte: { color: "#ffffff", rough: 0.6 }, Leaf: { color: "#ffffff", rough: 0.7, doubleSide: true }, GrassBlade: { color: "#ffffff", rough: 0.6, doubleSide: true } };
  function exportSceneSpore(kind) {
    if (kind === "protos") return prototypeLibrary([
      ...SPECIES_KEYS.map(k => ({ name: `Fungus_${k}`, geometry: fungusColored(bank[k].near, k), material: "Fungus", spec: EXPORT_MATS.Fungus, scale: 4 })),
      ...mossProtos.map((g, i) => ({ name: `Moss_${i}`, geometry: plantColored(g, matMoss), material: "Moss", spec: EXPORT_MATS.Moss, scale: 4 })),
      ...rockProtos.map((r, i) => ({ name: `Rock_${i}`, geometry: r.near, material: "WetRock", spec: EXPORT_MATS.WetRock })),
      ...leafProtos.map((g, i) => ({ name: `Leaf_${i}`, geometry: plantColored(g, matLeaf), material: "Leaf", spec: EXPORT_MATS.Leaf, scale: 4 })),
      ...grassProtos.map((g, i) => ({ name: `Grass_${i}`, geometry: plantColored(g, matGrass), material: "GrassBlade", spec: EXPORT_MATS.GrassBlade })),
    ], "SporeForest_Prototypes");
    const tmp = new THREE.Scene(), M = new THREE.Matrix4();
    const inst = (geo, matName, mats, name) => { if (!mats.length) return; const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ name: matName }), mats.length); mats.forEach((x, k) => m.setMatrixAt(k, x)); m.count = mats.length; m.name = name; tmp.add(m); };
    const g0 = ground.clone(); g0.name = "Ground"; tmp.add(g0);
    scene.children.filter(o => o.isMesh && !o.isInstancedMesh && o.material === matRock).forEach((o, i) => { const c = o.clone(); c.name = `HeroRock_${i}`; tmp.add(c); });
    rockMeshes.forEach((m, i) => { const mats = []; for (let k = 0; k < m.count; k++) { m.getMatrixAt(k, M); mats.push(M.clone()); } inst(m.geometry, "WetRock", mats, `Rocks_${i}`); });
    for (const key of SPECIES_KEYS) inst(fungusColored(bank[key].near, key), "Fungus", fungi.filter(f => f.species === key).map(f => f.matrix), `Fungus_${key}`);
    mossProtos.forEach((g, p) => inst(plantColored(g, matMoss), "Moss", mossAll.map((o, i) => o.proto === p ? mossMat4[i] : null).filter(Boolean), `Moss_${p}`));
    inst(plantColored(sporMesh.geometry, sporMesh.material), "Sporophyte", sporMat4, "Sporophytes");
    extras.children.forEach((m, i) => {
      if (!m.isInstancedMesh || mossMeshes.includes(m) || m === sporMesh) return;
      const mats = []; for (let k = 0; k < m.count; k++) { m.getMatrixAt(k, M); mats.push(M.clone()); }
      inst(plantColored(m.geometry, m.material), m.material.name, mats, `${m.material.name}_${i}`);
    });
    const my = mycMesh.clone(); my.name = "Mycelium"; tmp.add(my);
    return buildExportScene(tmp, { materials: EXPORT_MATS, flatten: kind === "flat", name: "SporeForest" });
  }
  async function exportFile(kind) { const root = exportSceneSpore(kind); const buffer = await exportGLB(root); return { buffer, file: `spore-forest_${kind}.glb`, stats: root.userData.stats }; }
  $("#seg-export")?.addEventListener("click", async e => {
    const k = e.target.closest("button")?.dataset.k; if (!k) return;
    toast("正在生成 GLB…");
    try { const r = await exportFile(k); download(r.buffer, r.file); toast(`已导出 ${r.file}（${(r.buffer.byteLength / 1048576).toFixed(1)} MB）`); } catch (err) { console.error(err); toast("导出失败：" + err.message); }
  });

  window.__spore = {
    async exportB64(kind = "instanced") { const r = await exportFile(kind); return { b64: toBase64(r.buffer), file: r.file, bytes: r.buffer.byteLength, stats: r.stats }; },
    THREE, renderer, scene, camera, controls, shared, cfg, terrain, fungi, rocks, bank, light, dew, myc, fungusMeshes, presets,
    get tier() { return tierName; },
    preset: i => goPreset(i, true),
    setTime: t => { simT = t; }, pause: p => { paused = p; },
    regrow: (at = 0) => { growStart = simT - at; },
    setTOD: t => { timeOfDay = t; light.setTime(t); },
    get post() { return post; }, get spores() { return spores; }, dewSys,
    // P15 验收：两份相同初始状态的孢子池，一份按 60 fps 推进，一份按 30 fps 推进，比较 1 秒后的位置
    sporeConsistency() {
      const ht = terrain.heightTexture(256);
      const a = new Spores(renderer, cfg, fungi, bank, ht), b = new Spores(renderer, cfg, fungi, bank, ht);
      for (let i = 0; i < 60; i++) a.update(1 / 60, 1e4);
      for (let i = 0; i < 30; i++) b.update(1 / 30, 1e4);
      const pa = a.readPositions(64), pb = b.readPositions(64);
      let maxErr = 0; for (let i = 0; i < pa.length; i++) if (i % 4 !== 3) maxErr = Math.max(maxErr, Math.abs(pa[i] - pb[i]));
      const moved = Math.max(...pa.map((v, i) => i % 4 === 3 ? 0 : Math.abs(v)));
      return { steps: [a.simTime.toFixed(4), b.simTime.toFixed(4)], maxPosErr: maxErr, sample: pa.slice(0, 4).map(v => +v.toFixed(4)), finite: pa.every(Number.isFinite), moved };
    },
    focus: d => { manualFocus = d; focusDist = d ?? focusDist; },
    // 逐项开关各通道：排查过曝、发灰、噪点
    toggle(name, on) {
      if (post && ["volOn", "dofOn", "bloomOn", "taa", "fxaa"].includes(name)) { post.p[name] = on ?? !post.p[name]; post.resetHistory(); return post.p[name]; }
      if (name === "trans") { shared.uTransK.value = (on ?? shared.uTransK.value === 0) ? 1 : 0; return shared.uTransK.value; }
      if (name === "fog") { shared.uFogDensity.value = (on ?? shared.uFogDensity.value === 0) ? light.state.fog : 0; return shared.uFogDensity.value; }
      if (name === "post") { /* 关后期对照：只留色调映射 */ for (const k of ["volOn", "dofOn", "bloomOn"]) post.p[k] = !!on; post.p.grain = on ? 0.03 : 0; post.p.vig = on ? 0.28 : 0; post.p.ca = on ? 0.0018 : 0; return on; }
      const obj = { spores: spores?.points, dew: dewSys.near, extras }[name];
      if (obj) { obj.visible = on ?? !obj.visible; if (name === "dew") dewSys.far.visible = obj.visible; return obj.visible; }
      return "未知通道";
    },
    mainPass() { const au = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.info.reset(); renderer.render(scene, camera); const r = { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls }; renderer.shadowMap.autoUpdate = au; return r; },
    stats() {
      const i = renderer.info.render, lod = { near: 0, mid: 0, far: 0 };
      lodState.forEach(v => { lod[LODS[v]]++; });
      return { triangles: i.triangles, calls: i.calls, fungi: fungi.length, rocks: rocks.length, moss: mossAll.length, sporophytes: sporAll.length, leaves: leaves.length,
        grass: grass.length, dew: dew.length, mycelium: { branches: myc.branches, segments: myc.segments }, lod,
        bySpecies: Object.fromEntries(SPECIES_KEYS.map(k => [k, fungi.filter(f => f.species === k).length])) };
    },
  };
  requestAnimationFrame(frame);
}

boot().catch(e => { console.error(e); fail(`启动失败：${e.message}`); });
