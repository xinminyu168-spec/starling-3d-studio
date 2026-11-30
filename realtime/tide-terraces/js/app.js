// 场景组装：config → 高度场（池场、阶梯、步道、EDT）→ 地形块 + 唇缘等值线 → 晶柱 / 盐壳 / 廊桥 / 远脊 → 天空与光 → 水面反射 → 盐尘 → 后期 → 交互
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { clamp } from "./noise.js";
import { Terrain } from "./terrain.js";
import { topologyCheck, tideLevel } from "./topology.js";
import { shared, terrainMaterial, lipMaterial, crystalMaterial, crustMaterial, timberMaterial, ridgeMaterial } from "./materials.js";
import { terrainChunks, terrainSkirt, lipMeshes, crystalColumns, saltCrust, bridge, farRidges, heightTexture, bakeTerrainAlbedo } from "./objects.js";
import { buildExportScene, prototypeLibrary, exportGLB, download, toBase64 } from "./export.js";
import { Atmosphere } from "./sky.js";
import { Water } from "./water.js";
import { Dust } from "./dust.js";
import { Walker } from "./walk.js";
import { Post } from "./post.js";
import { TIERS, ORDER, initialTier, Watchdog } from "./quality.js";

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
// 阶段门禁：1 灰模 → 2 实例 → 3 材质与水 → 4 光雾潮汐 → 5 盐尘 → 6 最终（后期）
const STAGE = clamp(parseInt(params.get("stage") || "6", 10) || 6, 1, 6);
const GRAY = params.get("view") === "gray" || STAGE <= 2;
const DEBUG = params.has("debug");
const yieldUI = () => new Promise(r => setTimeout(r, 0));
function status(text, pct) { const s = $("#load-step"); if (s) s.textContent = text; const b = $("#load-bar"); if (b && pct != null) b.style.width = `${pct}%`; }
function fail(msg) { const e = $("#err"); e.hidden = false; $("#err-msg").textContent = msg; const l = $("#loading"); if (l) l.hidden = true; }
window.addEventListener("error", ev => fail(`出错了：${ev.message}`));
window.addEventListener("unhandledrejection", ev => fail(`出错了：${ev.reason?.message || ev.reason}`));

async function boot() {
  status("读取参数", 3);
  const cfg = await (await fetch("config.json")).json();
  const canvas = $("#c");
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", stencil: false }); }
  catch (e) { fail("这台设备的浏览器打不开 WebGL。换 Chrome 或系统自带浏览器再试。"); return; }
  if (!renderer.capabilities.isWebGL2) { fail("需要 WebGL2。请更新浏览器后再试。"); return; }
  const floatRT = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float");
  const usePost = STAGE >= 6 && !params.has("nopost") && floatRT;
  renderer.toneMapping = usePost ? THREE.NoToneMapping : THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  renderer.debug.onShaderError = (gl, prog, vs, fs) => { const lg = [vs, fs].map(sh => gl.getShaderInfoLog(sh)).filter(Boolean).join(" | "); console.error("shader: " + lg.slice(0, 500)); fail("着色器编译失败（详情在浏览器控制台）。可以加 ?q=low 再试一次。"); };

  let tierName = initialTier(), tier = { ...TIERS[tierName] };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(cfg.camera.fov, innerWidth / innerHeight, cfg.camera.near, cfg.camera.far);
  shared.uGray.value = GRAY ? 1 : 0;
  shared.uFogDensity.value = STAGE <= 2 ? 0 : cfg.light.fog; shared.uFogStart.value = cfg.light.fogStart;
  shared.uWetOn.value = STAGE >= 3 ? 1 : 0; shared.uWetBand.value = cfg.tide.wetBand; shared.uPathHalf.value = cfg.path.width / 2;

  status("高度场：池场、阶梯、步道距离变换", 10); await yieldUI();
  const t0 = performance.now();
  const T = new Terrain(cfg);
  const buildMs = performance.now() - t0;
  const ht = heightTexture(T); shared.tH.value = ht.tex; shared.uHB.value.copy(ht.bounds);

  status("地形 24 块与阶地唇缘", 30); await yieldUI();
  const matTerrain = terrainMaterial();
  const chunks = terrainChunks(T, matTerrain); scene.add(chunks);
  const skirt = terrainSkirt(T, matTerrain); scene.add(skirt);
  const contours = T.lipContours();
  const lips = lipMeshes(T, lipMaterial(), contours); scene.add(lips);
  const br = bridge(T, timberMaterial()); scene.add(br.group);

  status("盐晶柱、盐壳与远脊", 48); await yieldUI();
  const cols = crystalColumns(T, crystalMaterial());
  const crust = saltCrust(T, crustMaterial());
  const ridges = farRidges(T, ridgeMaterial());
  if (STAGE >= 2) { scene.add(...cols.meshes, ...crust.meshes, ...ridges); }
  else { scene.add(...cols.meshes.map(m => { m.count = Math.min(m.count, 40); return m; })); }

  status("天空、太阳与环境光", 62); await yieldUI();
  const atmo = new Atmosphere(renderer, scene, cfg);
  let sunElev = cfg.light.sunElevation, sunAzim = cfg.light.sunAzimuth;
  atmo.setSun(sunElev, sunAzim);
  const water = new Water(renderer, scene, T, cfg);
  if (STAGE < 3) water.meshes.forEach(m => (m.visible = false));
  let dust = null;
  if (STAGE >= 5 && !params.has("nodust")) { dust = new Dust(T, cfg); dust.points.layers.set(2); scene.add(dust.points); }

  const post = usePost ? new Post(renderer, scene, camera) : null;
  if (post) Object.assign(post.p, { volOn: false, aperture: 0.5, maxBlur: 0.006, bloom: 0.045, exposure: 1.0, vig: 0.26, grain: 0.012, ca: 0.0008 });
  else camera.layers.enableAll();

  // ---------- 相机：上帝视角（轨道）+ 步行 ----------
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 1.5; controls.maxDistance = 160; controls.maxPolarAngle = Math.PI * 0.49;
  controls.rotateSpeed = 0.55; controls.zoomSpeed = 0.8; controls.panSpeed = 0.7;
  const walker = new Walker(camera, T, cfg);
  let walking = false;
  const presets = cfg.camera.presets;
  let tween = null, presetIdx = 0;
  function goPreset(i, instant = false) {
    const P = presets[i], to = { p: new THREE.Vector3().fromArray(P.position), t: new THREE.Vector3().fromArray(P.target) };
    if (instant) { camera.position.copy(to.p); controls.target.copy(to.t); controls.update(); tween = null; return; }
    tween = { from: { p: camera.position.clone(), t: controls.target.clone() }, to, k: 0 };
  }
  function collide() {                                                  // 上帝视角不钻进地面
    const p = camera.position, floor = T.heightW(p.x, p.z) + 0.6;
    if (p.y < floor) p.y = floor;
    p.x = clamp(p.x, -260, 260); p.z = clamp(p.z, -260, 260);
  }
  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.fov = walking ? walker.fovFor(camera.aspect) : clamp(cfg.camera.fov / Math.pow(Math.min(1, camera.aspect), 0.5), cfg.camera.fov, 72);
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    const dpr = renderer.getPixelRatio();
    if (post) post.setSize(innerWidth, innerHeight, dpr);
    water.setSize(innerWidth * dpr, innerHeight * dpr);
    if (dust) { dust.mat.uniforms.uViewH.value = innerHeight * dpr; dust.mat.uniforms.uPx.value = dpr; }
  }
  let dofWanted = true;
  function applyTier(name, { manual = false } = {}) {
    tierName = name; tier = { ...TIERS[name] };
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, tier.dpr));
    water.setEnabled(tier.refl > 0 && STAGE >= 3, tier.refl || 0.5);
    for (const m of cols.meshes) m.count = Math.round(m.userData.full * tier.columns);
    for (const m of crust.meshes) m.count = Math.round(m.userData.full * tier.crust);
    if (dust) dust.setCount(cfg.dust[tier.dust]);
    if (post) { post.p.dofN = tier.dof; post.p.dofOn = tier.dof > 0 && dofWanted && !walking; post.p.bloomOn = tier.bloom; }
    resize();
    if (manual && watchdog) watchdog.enabled = false;
  }
  let watchdog = null;
  addEventListener("resize", resize);
  applyTier(tierName);
  goPreset(params.has("preset") ? clamp(parseInt(params.get("preset"), 10) || 0, 0, presets.length - 1) : 0, true);

  // ---------- 时间与潮汐 ----------
  let simT = Number(params.get("t") || 0), paused = params.has("pause"), speed = 1;
  let tideT = simT, tideSpeed = 1, tideHold = false;
  let wetLevel = tideLevel(tideT, cfg.tide);
  watchdog = new Watchdog(() => { const i = ORDER.indexOf(tierName); if (i < ORDER.length - 1) { applyTier(ORDER[i + 1]); toast(`帧率不够，自动切到「${TIERS[ORDER[i + 1]].label}」`); } });
  if (params.get("wd") === "0") watchdog.enabled = false;
  const statsEl = $("#stats");

  // ---------- 界面 ----------
  const toastEl = $("#toast"); let toastTimer = 0;
  function toast(msg) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (toastEl.hidden = true), 2400); }
  const crystalsN = cols.meshes.reduce((s, m) => s + m.userData.full, 0), crustN = crust.meshes.reduce((s, m) => s + m.userData.full, 0);
  $("#view-name").textContent = presets[params.has("preset") ? clamp(parseInt(params.get("preset"), 10) || 0, 0, presets.length - 1) : 0].name;
  $("#units-c").textContent = crystalsN; $("#units-k").textContent = crustN;
  const panels = { tide: [$("#panel-tide"), $("#btn-tide")], set: [$("#panel-set"), $("#btn-set")] };
  function openPanel(key) { for (const [k, [pn, bt]] of Object.entries(panels)) { const on = k === key && pn.hidden; pn.hidden = !on; bt.setAttribute("aria-expanded", on); } }
  $("#btn-tide").addEventListener("click", () => openPanel("tide"));
  $("#btn-set").addEventListener("click", () => openPanel("set"));
  $("#btn-view").addEventListener("click", () => {
    if (walker.flying) setFlying(false);
    if (walking) setWalking(false);
    presetIdx = (presetIdx + 1) % presets.length; goPreset(presetIdx); $("#view-name").textContent = presets[presetIdx].name;
  });
  $("#btn-reset").addEventListener("click", () => {
    if (walking) { const A = cfg.nodes[0].p, B = cfg.nodes[1].p; walker.place(A[0], -A[1], Math.atan2(-(B[0] - A[0]), (B[1] - A[1]))); toast("回到出生点 A · 入口"); return; }
    presetIdx = 0; goPreset(0); $("#view-name").textContent = presets[0].name;
  });
  $("#btn-pause").addEventListener("click", () => { paused = !paused; $("#btn-pause").setAttribute("aria-pressed", paused); $("#pause-label").textContent = paused ? "继续" : "暂停"; });
  const segSel = (root, attr, val) => root.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset[attr] === String(val)));
  $("#seg-tier").addEventListener("click", e => { const t = e.target.closest("button")?.dataset.t; if (!t) return; applyTier(t, { manual: true }); segSel($("#seg-tier"), "t", t); });
  $("#seg-speed").addEventListener("click", e => { const v = e.target.closest("button")?.dataset.s; if (!v) return; tideSpeed = Number(v); segSel($("#seg-speed"), "s", v); });
  const tog = (id, fn) => $(id).addEventListener("click", () => { const b = $(id), on = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", on); fn(on); });
  tog("#tog-hold", on => { tideHold = on; });
  tog("#tog-wet", on => { shared.uWetOn.value = on ? 1 : 0; });
  tog("#tog-dof", on => { dofWanted = on; if (post) post.p.dofOn = on && tier.dof > 0 && !walking; });
  tog("#tog-stats", on => { statsEl.hidden = !on; });
  // 导出 GLB：实例化版（小）、兼容版（展开实例）、原型库
  async function doExport(kind) {
    toast("正在生成 GLB…"); await yieldUI();
    try { const r = await exportScene(kind); download(r.buffer, r.file); toast(`已导出 ${r.file}（${(r.buffer.byteLength / 1048576).toFixed(1)} MB）`); }
    catch (e) { console.error(e); toast("导出失败：" + e.message); }
  }
  $("#seg-export").addEventListener("click", e => { const k = e.target.closest("button")?.dataset.k; if (k) doExport(k); });
  const tideSlider = $("#tide");
  tideSlider.addEventListener("input", e => { tideT = Number(e.target.value) * cfg.tide.period; });
  const showTide = h => { $("#tide-val").textContent = `${h.toFixed(2)} m`; };

  // 步行模式：左下摇杆移动，右侧拖动转向；桌面 WASD + 拖动
  const stick = $("#stick"), knob = $("#stick i");
  function setWalking(on) {
    walking = on; $("#btn-walk").setAttribute("aria-pressed", on); controls.enabled = !on;
    stick.hidden = !(on && matchMedia("(pointer: coarse)").matches);
    if (on) {
      // 从当前视野中心附近最近的步道点进入
      const tgt = controls.target; let best = null, bd = 1e9;
      for (const s of T.pathSamples) { const d = (s.x - tgt.x) ** 2 + (s.y + tgt.z) ** 2; if (d < bd && !s.bridge) { bd = d; best = s; } }
      const dir = new THREE.Vector3().subVectors(controls.target, camera.position);
      walker.place(best.x, -best.y, Math.atan2(-dir.x, -dir.z));
      toast("步行：左下摇杆移动，右侧拖动转向（桌面 WASD）");
    } else { goPreset(presetIdx); }
    if (post) post.p.dofOn = !on && dofWanted && tier.dof > 0;
    resize();
  }
  $("#btn-walk").addEventListener("click", () => { if (walker.flying) setFlying(false); setWalking(!walking); });
  // 飞行：在步行的基础上去掉重力和可走范围限制；切回步行时落到离当前位置最近的步道点（不会掉进池子或掉出地图）
  function setFlying(on) {
    if (on) {
      if (!walking) setWalking(true);
      walker.flying = true; walker.pos.set(camera.position.x, camera.position.y, camera.position.z);
      toast("飞行：左下摇杆飞行，右侧拖动转向，右下「升 / 降」（桌面 WASD + Q / E）");
    } else if (walker.flying) {
      walker.flying = false; walker.up = 0;
      let best = null, bd = 1e9;
      for (const s of T.pathSamples) { const d = (s.x - camera.position.x) ** 2 + (s.y + camera.position.z) ** 2; if (d < bd && !s.bridge) { bd = d; best = s; } }
      walker.place(best.x, -best.y, walker.yaw);
    }
    $("#btn-fly").setAttribute("aria-pressed", walker.flying); $("#fly-ctl").hidden = !walker.flying;
  }
  $("#btn-fly").addEventListener("click", () => setFlying(!walker.flying));
  for (const [id, v] of [["#fly-up", 1], ["#fly-down", -1]]) {
    const b = $(id);
    b.addEventListener("pointerdown", e => { e.preventDefault(); walker.up = v; });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, () => { walker.up = 0; });
  }
  let stickId = null, lookId = null, sx = 0, sy = 0, lx = 0, ly = 0;
  canvas.addEventListener("pointerdown", e => {
    if (!walking) return;
    if (e.pointerType === "touch" && e.clientX < innerWidth * 0.45 && e.clientY > innerHeight * 0.35 && stickId === null) {
      stickId = e.pointerId; sx = e.clientX; sy = e.clientY; stick.style.left = `${sx}px`; stick.style.top = `${sy}px`; stick.classList.add("on");
    } else if (lookId === null) { lookId = e.pointerId; lx = e.clientX; ly = e.clientY; }
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", e => {
    if (e.pointerId === stickId) {
      const dx = clamp((e.clientX - sx) / 48, -1, 1), dy = clamp((e.clientY - sy) / 48, -1, 1);
      walker.move.set(dx, -dy); knob.style.transform = `translate(${dx * 26}px, ${dy * 26}px)`;
    } else if (e.pointerId === lookId) { walker.look(e.clientX - lx, e.clientY - ly); lx = e.clientX; ly = e.clientY; }
  });
  const up = e => {
    if (e.pointerId === stickId) { stickId = null; walker.move.set(0, 0); knob.style.transform = ""; stick.classList.remove("on"); }
    if (e.pointerId === lookId) lookId = null;
  };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  addEventListener("keydown", e => { if (walking) walker.keys.add(e.key.toLowerCase()); });
  addEventListener("keyup", e => walker.keys.delete(e.key.toLowerCase()));

  // 节点信息卡：步行走近 A–G 任一节点（4 m 内）时显示
  const card = $("#card"); let cardNode = null;
  function nodeCard() {
    const p = camera.position; let hit = null;
    for (const n of cfg.nodes) if (Math.hypot(n.p[0] - p.x, -n.p[1] - p.z) < 4) hit = n;
    if (!walking) hit = null;
    if (hit === cardNode) return;
    cardNode = hit; card.hidden = !hit;
    if (hit) { $("#card-name").textContent = `${hit.id} · ${hit.name}`; $("#card-meta").textContent = `步道标高 ${hit.p[2].toFixed(1)} m · 高于最高水位 ${(hit.p[2] - cfg.tide.mean - cfg.tide.amp).toFixed(1)} m`; card.classList.remove("in"); void card.offsetWidth; card.classList.add("in"); }
  }

  segSel($("#seg-tier"), "t", tierName); segSel($("#seg-speed"), "s", 1);
  status("编译着色器", 90); await yieldUI();
  try { await renderer.compileAsync(scene, camera); } catch (e) { /* 首帧再编译 */ }

  const clock = new THREE.Clock();
  let frames = 0, statT = 0, statFrames = 0;
  if (DEBUG) statsEl.hidden = false;
  function frame() {
    const realDt = Math.min(clock.getDelta(), 0.5);
    const dt = paused ? 0 : Math.min(realDt, 0.05) * speed;
    simT += dt;
    shared.uTime.value = simT;
    if (STAGE >= 4 && !tideHold) tideT += dt * tideSpeed;
    const h = tideLevel(tideT, cfg.tide);
    // 退潮留痕：湿痕最高线以 dryRate 的速度慢慢退
    wetLevel = Math.max(h, wetLevel - cfg.tide.dryRate * dt * tideSpeed);
    shared.uTide.value = h; shared.uWetLevel.value = wetLevel;
    water.setLevel(h);
    if (frames % 6 === 0) { showTide(h); if (document.activeElement !== tideSlider) tideSlider.value = ((tideT / cfg.tide.period) % 1 + 1) % 1; }

    if (walking) walker.step(Math.min(realDt, 0.05));
    else {
      if (tween) {
        tween.k = Math.min(1, tween.k + realDt / 1.8);
        const e = tween.k < 0.5 ? 4 * tween.k ** 3 : 1 - (-2 * tween.k + 2) ** 3 / 2;
        camera.position.lerpVectors(tween.from.p, tween.to.p, e); controls.target.lerpVectors(tween.from.t, tween.to.t, e);
        if (tween.k >= 1) tween = null;
      }
      controls.update(); collide();
    }
    camera.updateMatrixWorld();
    const focusPt = walking ? camera.position : controls.target;
    atmo.follow(new THREE.Vector3(focusPt.x, 3, focusPt.z), tier.shadow);
    if (dust && dt > 0) dust.update(dt, camera.position);
    nodeCard();

    renderer.info.reset();
    water.render(camera, dust ? [dust.points] : []);
    if (post) { post.p.focus = walking ? 20 : camera.position.distanceTo(controls.target); post.render(simT); }
    else renderer.render(scene, camera);
    watchdog.tick(realDt);

    statT += realDt; statFrames++;
    if (statT > 0.5 && !statsEl.hidden) {
      const i = renderer.info.render;
      statsEl.textContent = `${(statFrames / statT).toFixed(0)} fps · ${(i.triangles / 1000).toFixed(0)}k 三角形 · ${i.calls} 次绘制 · ${tier.label} · 水位 ${h.toFixed(2)} m`;
      statT = 0; statFrames = 0;
    }
    if (++frames === 3) { $("#loading").hidden = true; document.body.dataset.ready = "1"; }
    requestAnimationFrame(frame);
  }

  // 导出：材质名 → 标准 PBR；地面颜色按当前潮位烘成贴图
  async function exportScene(kind) {
    const h = shared.uTide.value;
    const albedo = bakeTerrainAlbedo(T, h);
    const MATS = {
      Terrain: { color: "#ffffff", rough: 0.78, map: albedo }, Lip: { color: "#e6dcc0", rough: 0.6 }, Crystal: { color: "#e8e3d4", rough: 0.3 },
      Crust: { color: "#dfd6bb", rough: 0.75 }, Timber: { color: "#7a756b", rough: 0.85 }, Ridge: { color: "#7d8d8a", rough: 0.9 },
      Water: { color: "#5fa6a3", rough: 0.05, opacity: 0.78 },
    };
    let root;
    if (kind === "protos") {
      const list = [
        ...cols.meshes.map(m => ({ name: m.name, geometry: m.geometry, material: "Crystal", spec: MATS.Crystal })),
        ...crust.meshes.map(m => ({ name: m.name, geometry: m.geometry, material: "Crust", spec: MATS.Crust })),
        ...br.group.children.map(m => ({ name: m.name + "_unit", geometry: m.geometry, material: "Timber", spec: MATS.Timber })),
        ...ridges.map(m => ({ name: m.name, geometry: m.geometry, material: "Ridge", spec: MATS.Ridge, scale: 3 })),
      ];
      root = prototypeLibrary(list, "TIDE-13_Prototypes");
    } else root = buildExportScene(scene, { materials: MATS, flatten: kind === "flat", name: "TIDE-13", include: o => o.name !== "SaltDust" });
    const buffer = await exportGLB(root);
    albedo.dispose();
    return { buffer, file: `tide-terraces_${kind}.glb`, stats: root.userData.stats, tide: +h.toFixed(3) };
  }

  window.__tide = {
    async exportB64(kind = "instanced") { const r = await exportScene(kind); return { b64: toBase64(r.buffer), file: r.file, bytes: r.buffer.byteLength, stats: r.stats, tide: r.tide }; },
    THREE, renderer, scene, camera, controls, shared, cfg, T, cols, crust, br, ridges, water, atmo, walker, lips, contours, get post() { return post; }, buildMs,
    toggle(name, on) {
      if (post && ["dofOn", "bloomOn", "taa", "fxaa"].includes(name)) { post.p[name] = on ?? !post.p[name]; post.resetHistory(); return post.p[name]; }
      if (name === "post") { post.p.dofOn = !!on; post.p.bloomOn = !!on; post.p.grain = on ? 0.02 : 0; post.p.vig = on ? 0.22 : 0; post.p.ca = on ? 0.0012 : 0; return on; }
      if (name === "fog") { shared.uFogDensity.value = (on ?? shared.uFogDensity.value === 0) ? cfg.light.fog : 0; return shared.uFogDensity.value; }
      if (name === "refl") { water.setEnabled(on ?? !water.enabled); return water.enabled; }
      if (name === "wet") { shared.uWetOn.value = (on ?? !shared.uWetOn.value) ? 1 : 0; return shared.uWetOn.value; }
      if (name === "water") { const v = on ?? !water.meshes[0].visible; water.meshes.forEach(m => (m.visible = v)); return v; }
      if (name === "gray") { shared.uGray.value = (on ?? !shared.uGray.value) ? 1 : 0; return shared.uGray.value; }
      return "未知通道";
    },
    setTide(t) { tideT = t; wetLevel = tideLevel(t, cfg.tide); tideHold = true; },
    setSun(e, a) { sunElev = e; sunAzim = a ?? sunAzim; atmo.setSun(sunElev, sunAzim); },
    walk(on = true, x, z, yaw) { setWalking(on); if (on && x !== undefined) walker.place(x, z, yaw ?? walker.yaw); },
    get tier() { return tierName; }, get walking() { return walking; },
    preset: i => { if (walking) setWalking(false); goPreset(i, true); }, setTime: t => { simT = t; }, pause: p => { paused = p; },
    topology: () => topologyCheck(cfg.nodes, cfg.edges, cfg.tide, { minFree: 1.2 }),
    pathReport: () => T.pathReport(),
    routeTest: () => walker.routeTest(T.pathSamples),
    clearance() {                                                       // 散布净空：所有晶柱、盐壳都离步道边 ≥ 0.5 m + 半径
      let bad = 0, min = 1e9;
      for (const it of cols.items) { const c = T.clearance(it.x, it.y) - it.dia / 2; min = Math.min(min, c); if (c < cfg.path.clearance - 1e-3) bad++; }
      for (const it of crust.items) { const c = T.clearance(it.x, it.y) - it.size * 0.6; min = Math.min(min, c); if (c < cfg.path.clearance - 1e-3) bad++; }
      return { bad, min: +min.toFixed(3), columns: cols.items.length, crust: crust.items.length };
    },
    minDistance() { let bad = 0; const g = cols.groups; for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) if (Math.hypot(g[i].x - g[j].x, g[i].y - g[j].y) < 1.5 - 1e-9) bad++; return { groups: g.length, bad }; },
    mainPass() { const au = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.info.reset(); renderer.render(scene, camera); const r = { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls }; renderer.shadowMap.autoUpdate = au; return r; },
    stats() { const i = renderer.info.render; return { triangles: i.triangles, calls: i.calls, columns: crystalsN, crust: crustN, lips: contours.length, lipTris: lips.geometry.index.count / 3, bridgeRuns: br.runs.length, buildMs: Math.round(buildMs) }; },
  };
  requestAnimationFrame(frame);
}

boot().catch(e => { console.error(e); fail(`启动失败：${e.message}`); });
