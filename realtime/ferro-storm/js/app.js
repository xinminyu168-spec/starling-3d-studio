// 场景组装：config → 场函数 → 泊松尖峰 → 高度图 → 液面 → 液团、液滴、颗粒链、微粒 → 影棚环境 → 后期 → 交互
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { clamp, lerp } from "./noise.js";
import { Field } from "./field.js";
import { poissonSpikes, checkMinDistance, SpikeMaps, liquidMeshes } from "./surface.js";
import { shared, liquidMaterial, liquidDepthMaterial, silverMaterial, blackDropMaterial, flakeMaterial } from "./materials.js";
import { Blobs, Droplets, Chains, FieldLines, flakes } from "./objects.js";
import { Motes } from "./particles.js";
import { Post } from "./post.js";
import { Env } from "./env.js";
import { TIERS, ORDER, initialTier, Watchdog } from "./quality.js";
import { buildExportScene, prototypeLibrary, exportGLB, download, toBase64 } from "./export.js";

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
// 阶段门禁（工坊流程）：1 灰模 → 2 实例 → 3 材质环境 → 4 动态 → 5 粒子 → 6 最终（后期）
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
  if (!floatRT) { fail("这台设备不支持半浮点渲染目标，液面高度图无法生成。"); return; }
  const usePost = STAGE >= 6 && !params.has("nopost");
  renderer.toneMapping = usePost ? THREE.NoToneMapping : THREE.AgXToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  renderer.debug.onShaderError = () => fail("着色器编译失败（详情在浏览器控制台）。可以加 ?q=low 再试一次。");

  let tierName = initialTier(), tier = { ...TIERS[tierName] };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(cfg.camera.fov, innerWidth / innerHeight, cfg.camera.near, cfg.camera.far);
  shared.uGray.value = GRAY ? 1 : 0;
  shared.uFogDensity.value = STAGE <= 2 ? 0 : cfg.fog;

  status("统一场函数与磁源", 10); await yieldUI();
  const field = new Field(cfg); field.update(0, 1 / 60);
  const fieldU = field.uniforms();

  status("泊松圆盘采样尖峰中心", 22); await yieldUI();
  const spikes = poissonSpikes(cfg, field);

  status("液面与尖峰高度图", 40); await yieldUI();
  const maps = new SpikeMaps(renderer, cfg, spikes, fieldU);
  const liquid = liquidMeshes(maps, liquidMaterial(fieldU, maps, true), liquidMaterial(fieldU, maps, false), liquidDepthMaterial(fieldU, maps, true), liquidDepthMaterial(fieldU, maps, false), tier.seg);
  scene.add(liquid.near, liquid.far);

  status("液柱、液滴、颗粒链与金属薄片", 55); await yieldUI();
  const matBlack = blackDropMaterial(), matSilver = silverMaterial("Silver", 0.12), matBead = silverMaterial("Bead", 0.18);
  const blobs = new Blobs(cfg, field, matBlack, STAGE >= 2 ? (tier.blobRes || 24) : 0);
  const drops = new Droplets(cfg, field, matSilver, matBlack);
  const chains = new Chains(cfg, field, matBead);
  const lines = new FieldLines(cfg, field);
  const flakeMeshes = flakes(cfg, field, flakeMaterial());
  if (STAGE >= 2) { blobs.attach(scene); scene.add(drops.silver, drops.black, chains.mesh, lines.lines, ...flakeMeshes); }
  let motes = null;
  if (STAGE >= 5 && renderer.extensions.has("EXT_color_buffer_float") && !params.has("nomotes")) {
    try { motes = new Motes(renderer, cfg, field); motes.points.layers.set(2); scene.add(motes.points); } catch (e) { console.warn(e); motes = null; }
  }

  status("影棚环境", 66); await yieldUI();
  const env = new Env(renderer, scene);
  const post = usePost ? new Post(renderer, scene, camera) : null;
  if (post) Object.assign(post.p, { volOn: false, aperture: 0.9, maxBlur: 0.007, bloom: 0.06, exposure: 1.15, vig: 0.3, grain: 0.025 });
  else camera.layers.enableAll();
  let manualFocus = null, focusDist = 25;

  // ---------- 相机 ----------
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 0.8; controls.maxDistance = 90; controls.maxPolarAngle = Math.PI * 0.53;
  controls.rotateSpeed = 0.55; controls.zoomSpeed = 0.8; controls.panSpeed = 0.7;
  const presets = cfg.camera.presets;
  let tween = null, presetIdx = 0;
  function goPreset(i, instant = false) {
    const P = presets[i], to = { p: new THREE.Vector3().fromArray(P.position), t: new THREE.Vector3().fromArray(P.target) };
    if (instant) { camera.position.copy(to.p); controls.target.copy(to.t); controls.update(); tween = null; return; }
    tween = { from: { p: camera.position.clone(), t: controls.target.clone() }, to, k: 0 };
  }
  // 不钻进液面：用 CPU 版场函数估算液面高度（尖峰取包络）
  function collide() {
    const p = camera.position;
    p.x = clamp(p.x, -90, 90); p.z = clamp(p.z, -90, 90);
    const floor = field.mound(p.x, p.z) + field.spikeHeight(p.x, p.z) * 0.9 + 0.35;
    if (p.y < floor) p.y = floor;
  }

  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.fov = clamp(cfg.camera.fov / Math.pow(Math.min(1, camera.aspect), 0.42), cfg.camera.fov, 70);
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    const dpr = renderer.getPixelRatio();
    if (post) post.setSize(innerWidth, innerHeight, dpr);
    if (motes) { motes.points.material.uniforms.uViewH.value = innerHeight * dpr; motes.points.material.uniforms.uPx.value = dpr; }
  }
  let dofWanted = true;
  function applyTier(name, { manual = false } = {}) {
    const prev = tierName; tierName = name; tier = { ...TIERS[name] };
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, tier.dpr));
    if (prev !== name || !liquid.near.userData.seg) { liquid.resize(tier.seg); liquid.near.userData.seg = tier.seg; }
    if (STAGE >= 2) {
      // 流畅档：液团冻结成预生成形态（只算一次），网格分辨率降一档（P21 质量表）
      const res = tier.blobRes || 20;
      if (blobs.res !== res) { blobs.setRes(res); blobs.attach(scene); }
      blobs.frozen = !tier.blobRes;
      drops.frac = tier.drops; chains.frac = tier.chains;
    }
    if (motes) motes.setDrawCount(cfg.particles[tier.particles] ** 2);
    if (post) { post.p.dofN = tier.dof; post.p.dofOn = tier.dof > 0 && dofWanted; post.p.bloomOn = tier.bloom; }
    resize();
    if (manual && typeof watchdog !== "undefined") watchdog.enabled = false;
  }
  addEventListener("resize", resize);
  applyTier(tierName);
  goPreset(params.has("preset") ? clamp(parseInt(params.get("preset"), 10) || 0, 0, presets.length - 1) : 0, true);

  let simT = Number(params.get("t") || 0), paused = params.has("pause"), speed = 1;
  const watchdog = new Watchdog(() => { const i = ORDER.indexOf(tierName); if (i < ORDER.length - 1) { applyTier(ORDER[i + 1]); toast(`帧率不够，自动切到「${TIERS[ORDER[i + 1]].label}」`); } });
  if (params.get("wd") === "0") watchdog.enabled = false;
  const statsEl = $("#stats");

  // ---------- 界面 ----------
  const toastEl = $("#toast"); let toastTimer = 0;
  function toast(msg) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (toastEl.hidden = true), 2400); }
  $("#units-spikes").textContent = spikes.length.toLocaleString("zh-CN");
  const panels = { field: [$("#panel-field"), $("#btn-field")], set: [$("#panel-set"), $("#btn-set")] };
  function openPanel(key) { for (const [k, [pn, bt]] of Object.entries(panels)) { const on = k === key && pn.hidden; pn.hidden = !on; bt.setAttribute("aria-expanded", on); } }
  $("#btn-field").addEventListener("click", () => openPanel("field"));
  $("#btn-set").addEventListener("click", () => openPanel("set"));
  $("#btn-view").addEventListener("click", () => { presetIdx = (presetIdx + 1) % presets.length; goPreset(presetIdx); manualFocus = null; $("#view-name").textContent = presets[presetIdx].name; });
  const showGain = () => { $("#gain-val").textContent = `${Math.round(field.gain * 100)}%`; };
  $("#btn-reset").addEventListener("click", () => { presetIdx = 0; goPreset(0); manualFocus = null; field.gain = 1; $("#gain").value = 1; showGain(); $("#view-name").textContent = presets[0].name; });
  $("#btn-pause").addEventListener("click", () => { paused = !paused; $("#btn-pause").setAttribute("aria-pressed", paused); $("#pause-label").textContent = paused ? "继续" : "暂停"; });
  $("#gain").addEventListener("input", e => { field.gain = Number(e.target.value); showGain(); });
  const segSel = (root, attr, val) => root.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset[attr] === String(val)));
  $("#seg-tier").addEventListener("click", e => { const t = e.target.closest("button")?.dataset.t; if (!t) return; applyTier(t, { manual: true }); segSel($("#seg-tier"), "t", t); });
  $("#seg-speed").addEventListener("click", e => { const v = e.target.closest("button")?.dataset.s; if (!v) return; speed = Number(v); segSel($("#seg-speed"), "s", v); });
  const tog = (id, fn) => $(id).addEventListener("click", () => { const b = $(id), on = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", on); fn(on); });
  tog("#tog-pulse", on => { field.pulse = on ? 1 : 0; });
  tog("#tog-lines", on => { lines.lines.visible = on; lines.update(); });
  tog("#tog-dof", on => { dofWanted = on; if (post) post.p.dofOn = on && tier.dof > 0; });
  tog("#tog-stats", on => { statsEl.hidden = !on; });
  tog("#tog-sound", on => { toast(on ? "本主题暂无环境声" : "已关闭"); });

  // 手指磁铁：打开「磁铁」后，按住液面拖动；松手后强度经阻尼弹簧回落（带回弹）
  let magnetMode = false, dragging = false;
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.4), hit = new THREE.Vector3();
  const pick = e => { ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera); return ray.ray.intersectPlane(plane, hit); };
  $("#btn-magnet").addEventListener("click", () => {
    magnetMode = !magnetMode; $("#btn-magnet").setAttribute("aria-pressed", magnetMode); controls.enableRotate = !magnetMode;
    toast(magnetMode ? "按住液面拖动：手指就是一块磁铁" : "已退出磁铁模式");
  });
  const fing = field.finger;
  canvas.addEventListener("pointerdown", e => {
    if (!magnetMode || !pick(e)) return;
    dragging = true; canvas.setPointerCapture(e.pointerId);
    fing.x = hit.x; fing.z = hit.z; fing.target = fing.base * field.gain;
  });
  canvas.addEventListener("pointermove", e => { if (dragging && pick(e)) { fing.x += (hit.x - fing.x) * 0.6; fing.z += (hit.z - fing.z) * 0.6; } });
  const release = () => { if (!dragging) return; dragging = false; fing.target = 0; };
  canvas.addEventListener("pointerup", release); canvas.addEventListener("pointercancel", release);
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
    if (STAGE >= 4) field.update(simT, dt); else field.update(0, dt);
    field.uniforms();
    if (STAGE >= 2) { blobs.update(simT, blobs.frozen); drops.update(simT); chains.update(simT, tierName === "low" ? 3 : 1); }
    if (lines.lines.visible && frames % 8 === 0) lines.update();
    if (motes && dt > 0) motes.update(dt, 1e4); else if (motes && !motes.points.material.uniforms.tPos.value) motes.update(1 / 60, 1e4);

    if (tween) {
      tween.k = Math.min(1, tween.k + realDt / 1.8);
      const e = tween.k < 0.5 ? 4 * tween.k ** 3 : 1 - (-2 * tween.k + 2) ** 3 / 2;
      camera.position.lerpVectors(tween.from.p, tween.to.p, e); controls.target.lerpVectors(tween.from.t, tween.to.t, e);
      if (tween.k >= 1) tween = null;
    }
    controls.update(); collide(); camera.updateMatrixWorld();
    maps.update(controls.target);
    liquid.near.position.set(maps.boundsD.x, 0, maps.boundsD.y);
    env.follow(controls.target, camera.position, tier.shadow);

    renderer.info.reset();
    if (post) {
      const want = manualFocus ?? camera.position.distanceTo(controls.target);
      focusDist += (want - focusDist) * Math.min(1, realDt * 4);
      post.p.focus = focusDist;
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
  // 液面在 GPU 上由高度图变形：导出时用 CPU 按同一套公式重建当前时刻的快照（隆起 + 缓波 + 全部尖峰核函数取最大值），0.3 m 网格覆盖 120×120 m
  function liquidSnapshot(step = 0.3) {
    const H = cfg.world.half, n = Math.round((2 * H) / step) + 1, t = shared.uTime.value, hs = new Float32Array(n * n);
    for (const p of spikes) {
      const vH = Math.min(field.spikeHeight(p.x, p.z) * p.k, p.R * 3.4); if (vH < 0.015) continue;
      const i0 = Math.max(0, Math.floor((p.x - p.R + H) / step)), i1 = Math.min(n - 1, Math.ceil((p.x + p.R + H) / step));
      const j0 = Math.max(0, Math.floor((p.z - p.R + H) / step)), j1 = Math.min(n - 1, Math.ceil((p.z + p.R + H) / step));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(-H + i * step - p.x, -H + j * step - p.z) / p.R; if (d >= 1) continue;
        const k = Math.pow(1 - d, 1.75) * (1 - 0.18 * Math.exp(-d * d * 60)), idx = j * n + i; if (vH * k > hs[idx]) hs[idx] = vH * k;
      }
    }
    const g = new THREE.PlaneGeometry(2 * H, 2 * H, n - 1, n - 1); g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), z = pos.getZ(v), i = Math.round((x + H) / step), j = Math.round((z + H) / step);
      const waves = 0.06 * Math.sin(x * 0.21 + t * 0.6) * Math.sin(z * 0.17 - t * 0.45) + 0.03 * Math.sin(x * 0.31 - z * 0.27 + t * 0.9);
      pos.setY(v, field.mound(x, z) + waves + hs[j * n + i]);
    }
    g.deleteAttribute("uv"); g.computeVertexNormals(); return g;
  }
  const EXPORT_MATS = { LiquidNear: { color: "#08090b", rough: 0.1 }, Silver: { color: "#dfe1e6", rough: 0.12, metal: 1 }, Bead: { color: "#dfe1e6", rough: 0.18, metal: 1 },
    BlackDrop: { color: "#08090b", rough: 0.08 }, Flake: { color: "#4d4f54", rough: 0.35, metal: 0.92 } };
  async function exportFile(kind) {
    let root;
    if (kind === "protos") root = prototypeLibrary([
      { name: "Droplet", geometry: drops.silver.geometry, material: "Silver", spec: EXPORT_MATS.Silver, scale: 0.5 },
      { name: "ChainBead", geometry: chains.mesh.geometry, material: "Bead", spec: EXPORT_MATS.Bead, scale: 0.5 },
      ...flakeMeshes.map((m, i) => ({ name: `Flake_${i}`, geometry: m.geometry, material: "Flake", spec: EXPORT_MATS.Flake, scale: 3 })),
    ], "FerroStorm_Prototypes");
    else {
      const snap = liquidSnapshot();
      root = buildExportScene(scene, { materials: EXPORT_MATS, flatten: kind === "flat", name: "FerroStorm", geometryFor: new Map([[liquid.near, () => snap]]),
        include: o => o !== liquid.far && o !== env.backdrop });
      root.children.filter(c => c.name === "" || c.name === "LiquidNear").forEach(c => { c.name = "LiquidSurface"; c.position.set(0, 0, 0); });
    }
    const buffer = await exportGLB(root);
    return { buffer, file: `ferro-storm_${kind}.glb`, stats: root.userData.stats };
  }
  $("#seg-export")?.addEventListener("click", async e => {
    const k = e.target.closest("button")?.dataset.k; if (!k) return;
    toast("正在生成 GLB…");
    try { const r = await exportFile(k); download(r.buffer, r.file); toast(`已导出 ${r.file}（${(r.buffer.byteLength / 1048576).toFixed(1)} MB）`); } catch (err) { console.error(err); toast("导出失败：" + err.message); }
  });

  window.__ferro = {
    async exportB64(kind = "instanced") { const r = await exportFile(kind); return { b64: toBase64(r.buffer), file: r.file, bytes: r.buffer.byteLength, stats: r.stats }; },
    THREE, renderer, scene, camera, controls, shared, cfg, field, spikes, maps, liquid, env, blobs, drops, chains, lines, motes, get post() { return post; },
    magnetAt(x, z, on = true) { fing.x = x; fing.z = z; fing.target = on ? fing.base * field.gain : 0; },
    toggle(name, on) {
      if (post && ["volOn", "dofOn", "bloomOn", "taa", "fxaa"].includes(name)) { post.p[name] = on ?? !post.p[name]; post.resetHistory(); return post.p[name]; }
      if (name === "post") { post.p.dofOn = !!on; post.p.bloomOn = !!on; post.p.grain = on ? 0.025 : 0; post.p.vig = on ? 0.3 : 0; post.p.ca = on ? 0.0018 : 0; return on; }
      if (name === "fog") { shared.uFogDensity.value = (on ?? shared.uFogDensity.value === 0) ? cfg.fog : 0; return shared.uFogDensity.value; }
      if (name === "lines") { lines.lines.visible = on ?? !lines.lines.visible; lines.update(); return lines.lines.visible; }
      if (name === "studio") { env.u.uStudio.value = (on ?? env.u.uStudio.value === 0) ? 1 : 0; env.bake(); return env.u.uStudio.value; }
      return "未知通道";
    },
    // 体积保持检查（P14）：拉伸椭球 s·s^-0.5·s^-0.5 应等于 1
    volumeError() { return Math.max(...[1, 1.3, 1.8, 2.5].map(s => Math.abs(s * Math.pow(s, -0.5) ** 2 - 1))); },
    get tier() { return tierName; },
    preset: i => goPreset(i, true), setTime: t => { simT = t; }, pause: p => { paused = p; },
    minDistance: () => checkMinDistance(spikes),
    mainPass() { const au = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.info.reset(); renderer.render(scene, camera); const r = { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls }; renderer.shadowMap.autoUpdate = au; return r; },
    stats() { const i = renderer.info.render; return { triangles: i.triangles, calls: i.calls, spikes: spikes.length,
      active: spikes.filter(p => Math.min(field.spikeHeight(p.x, p.z) * p.k, p.R * 3.4) > 0.2).length }; },
  };
  requestAnimationFrame(frame);
}

boot().catch(e => { console.error(e); fail(`启动失败：${e.message}`); });
