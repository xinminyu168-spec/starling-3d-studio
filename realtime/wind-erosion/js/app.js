// 场景组装：读 config.json → 用同一个种子生成全部资产 → 实例化 → 风、光、尘 → 后期 → 交互
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { Noise, lerp, clamp, smoothstep } from "./noise.js";
import { DuneField } from "./terrain.js";
import { erosionProfile, scatterPillars, scatterButtes, pillarMatrix, fractureMesh, debrisPrototypes, scatterDebris } from "./rocks.js";
import { shared, bakeDetailTextures, sandstoneMaterial, sandMaterial } from "./materials.js";
import { WindField } from "./wind.js";
import { WindTravel } from "./wind-travel.mjs";
import { makeGrains, makeDustSheets, ErosionEvents } from "./particles.js";
import { Atmosphere, makeDustWall } from "./atmosphere.js";
import { TIERS, ORDER, initialTier, renderPixelRatio, Watchdog } from "./quality.js";
import { makeVeil, Intro } from "./intro.js";
import { buildExportScene, prototypeLibrary, exportGLB, download, toBase64 } from "./export.js";

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
// 阶段门禁（手册 P18）：1 灰模 → 2 实例扩展 → 3 材质 → 4 风尘光照 → 5 最终（后期）
const STAGE = clamp(parseInt(params.get("stage") || "5", 10) || 5, 1, 5);
const GRAY = params.get("view") === "gray" || STAGE <= 2;
const DEBUG = params.has("debug");
const yieldUI = () => new Promise(r => setTimeout(r, 0));

function status(text, pct) {
  const s = $("#load-step"); if (s) s.textContent = text;
  const b = $("#load-bar"); if (b && pct != null) b.style.width = `${pct}%`;
}
function fail(msg) {
  const e = $("#err"); e.hidden = false; $("#err-msg").textContent = msg;
  const l = $("#loading"); if (l) l.hidden = true;
}
window.addEventListener("error", ev => fail(`出错了：${ev.message}`));
window.addEventListener("unhandledrejection", ev => fail(`出错了：${ev.reason?.message || ev.reason}`));

// 收尾通道：暗角 + 胶片颗粒 + 一点饱和度（在显示空间里做，放在色调映射之后）
const FinishShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAspect: { value: 1 }, uGrain: { value: 0.035 }, uVig: { value: 0.32 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }",
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime, uAspect, uGrain, uVig; varying vec2 vUv;
    float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x+p3.y)*p3.z); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(.2126,.7152,.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.08);
      vec2 d = (vUv - .5) * vec2(uAspect, 1.);
      c.rgb *= mix(1. - uVig, 1., (1. - smoothstep(.35, 1.05, length(d))));
      c.rgb += (h(vUv*1789. + fract(uTime)*91.) - .5) * uGrain * (1.2 - l);
      gl_FragColor = c;
    }`,
};

async function boot() {
  status("读取参数", 4);
  const cfg = await (await fetch("config.json")).json();
  const canvas = $("#c");
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
  } catch (e) { fail("这台设备的浏览器打不开 WebGL，没法实时渲染。换 Chrome 或系统自带浏览器再试。"); return; }
  if (!renderer.capabilities.isWebGL2) { fail("需要 WebGL2。这台设备的浏览器只支持 WebGL1，请更新浏览器后再试。"); return; }
  const floatRT = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float");
  const usePost = floatRT && !params.has("nopost") && STAGE >= 3;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  renderer.debug.onShaderError = () => fail("着色器编译失败（详情在浏览器控制台）。可以加 ?q=low 再试一次。");

  let tierName = initialTier();
  let tier = { ...TIERS[tierName] };

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(cfg.camera.fov, innerWidth / innerHeight, cfg.camera.near, cfg.camera.far);
  camera.position.fromArray(cfg.camera.position);

  // ---------- 生成：同一个种子 → 所有资产 ----------
  status("烘焙砂岩细节贴图", 10); await yieldUI();
  bakeDetailTextures(renderer, tierName === "low" ? 512 : 1024);

  status("生成沙丘", 18); await yieldUI();
  const dunes = new DuneField(cfg);
  const wind = new WindField(cfg, new Noise(cfg.seed + 2));
  shared.uWindDir.value.copy(wind.dir); shared.uWindSpeed.value = wind.speed;
  shared.uGray.value = GRAY ? 1 : 0;

  const matSand = sandMaterial();
  const matPillar = sandstoneMaterial({ name: "PillarStone" }); Object.assign(matPillar.defines, { HAS_AO: "" });
  const matFrac = sandstoneMaterial({ name: "FractureStone", fresh: true }); Object.assign(matFrac.defines, { HAS_FRESH: "" });
  const matDebris = sandstoneMaterial({ name: "DebrisStone" });

  const terrain = dunes.buildMesh(180, 220, matSand);
  terrain.castShadow = false;
  scene.add(terrain);
  // 沙丘自投影用一张粗网格「代打」（约 1 万三角形）：只进阴影贴图，主画面里不写颜色也不写深度
  const shadowProxy = dunes.buildMesh(70, 86, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  shadowProxy.position.y = -0.12; shadowProxy.castShadow = true; shadowProxy.receiveShadow = false; shadowProxy.renderOrder = -1;
  scene.add(shadowProxy);

  status("雕刻岩柱母体（8 个）", 30); await yieldUI();
  const PROTO = cfg.pillars.prototypes;
  const protoSeed = i => cfg.seed + 1000 + i * 17;
  const geoNear = [], geoFar = [], geoButte = [];
  for (let i = 0; i < PROTO; i++) {
    geoNear.push(erosionProfile(protoSeed(i), { rings: 34, radial: 28 }).geometry);
    geoFar.push(erosionProfile(protoSeed(i), { rings: 14, radial: 12 }).geometry);
    geoButte.push(erosionProfile(protoSeed(i), { rings: 26, radial: 22 }).geometry);
  }

  status("散布岩柱林", 40); await yieldUI();
  let pillars = scatterPillars(cfg, dunes, PROTO);
  if (STAGE === 1) pillars = pillars.slice(0, PROTO).map((p, i) => ({ ...p, proto: i }));   // 灰模阶段：只摆 8 个母体
  const buttes = STAGE === 1 ? [] : scatterButtes(cfg, dunes, PROTO);
  const pillarMats = pillars.map(p => pillarMatrix(p));
  const mkInst = (geo, mat, n, shadow = true) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    m.count = 0; m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false;
    scene.add(m); return m;
  };
  const perProto = list => Array.from({ length: PROTO }, (_, i) => list.filter(p => p.proto === i).length);
  const pc = perProto(pillars);
  const pillNear = geoNear.map((g, i) => mkInst(g, matPillar, pc[i]));
  const pillFar = geoFar.map((g, i) => mkInst(g, matPillar, pc[i]));
  const tintColor = new THREE.Color();
  // 远景台地：同一批母体，缩放到台地尺寸（少量资产 × 组合变化）
  const bc = perProto(buttes);
  const butteMeshes = geoButte.map((g, i) => mkInst(g, matPillar, bc[i], false));
  buttes.forEach(b => {
    const m = butteMeshes[b.proto];
    m.setMatrixAt(m.count, pillarMatrix(b));
    m.setColorAt(m.count, tintColor.setRGB(b.tint, b.tint * 0.97, b.tint * 0.95));
    m.count++;
  });
  butteMeshes.forEach(m => { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; });

  status("Voronoi 碎裂砂岩平台", 52); await yieldUI();
  const frac = fractureMesh(cfg, dunes);
  const platform = new THREE.Mesh(frac.geometry, matFrac);
  platform.castShadow = platform.receiveShadow = true;
  scene.add(platform);

  status("多尺度碎石", 60); await yieldUI();
  const dprotos = debrisPrototypes(cfg.seed);
  const debris = STAGE === 1 ? [] : scatterDebris(cfg, dunes, pillars, frac.centers);
  const dc = perProto(debris);
  const debNear = dprotos.map((p, i) => mkInst(p.near, matDebris, dc[i]));
  const debFar = dprotos.map((p, i) => mkInst(p.far, matDebris, dc[i]));
  const debSmall = dprotos.map((p, i) => mkInst(p.far, matDebris, dc[i], false));   // 2–15 cm 的小碎石：20 个三角形足够，也不投影
  const debMats = debris.map(d => new THREE.Matrix4().compose(new THREE.Vector3(d.x, d.y, d.z), new THREE.Quaternion().setFromEuler(d.rot), new THREE.Vector3(d.size, d.size, d.size)));

  // LOD：近处用高细分母体，远处用低细分；小碎石离远了直接不画（看不见，省三角形）
  const lodPos = new THREE.Vector3(1e9, 0, 0);
  function updateLOD(force = false) {
    if (!force && lodPos.distanceToSquared(camera.position) < 4) return;
    lodPos.copy(camera.position);
    const cx = camera.position.x, cz = camera.position.z;
    [...pillNear, ...pillFar].forEach(m => (m.count = 0));
    pillars.forEach((p, i) => {
      const near = Math.hypot(p.x - cx, p.z - cz) < cfg.pillars.lodNearDistance * tier.pillarLOD + p.R * 2;
      const m = (near ? pillNear : pillFar)[p.proto];
      m.setMatrixAt(m.count, pillarMats[i]);
      m.setColorAt(m.count, tintColor.setRGB(p.tint, p.tint * 0.98, p.tint * 0.96));
      m.count++;
    });
    [...debNear, ...debFar, ...debSmall].forEach(m => (m.count = 0));
    debris.forEach((d, i) => {
      const dist = Math.hypot(d.x - cx, d.z - cz);
      if (d.cls === 2 && dist > tier.smallRange) return;
      if (d.cls === 1 && dist > tier.mediumRange) return;
      const m = (d.cls === 2 ? debSmall : dist < tier.debrisLOD ? debNear : debFar)[d.proto];
      m.setMatrixAt(m.count++, debMats[i]);
    });
    [...pillNear, ...pillFar, ...debNear, ...debFar, ...debSmall].forEach(m => { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; });
  }

  status("接触阴影贴图", 66); await yieldUI();
  const blobs = [];
  for (const p of pillars) blobs.push({ x: p.x + dunes.wind.x * p.R * 0.5, z: p.z + dunes.wind.y * p.R * 0.5, r: p.R * 2.5, strength: 0.5 });
  for (const b of buttes) blobs.push({ x: b.x, z: b.z, r: b.R * 1.7, strength: 0.35 });
  for (const d of debris) if (d.cls < 2) blobs.push({ x: d.x, z: d.z, r: d.size * (d.cls === 0 ? 2.4 : 1.9), strength: d.cls === 0 ? 0.55 : 0.4 });
  blobs.push({ x: dunes.platform.cx, z: dunes.platform.cz, r: dunes.platform.rx * 1.3, strength: 0.22 });
  const contact = dunes.contactTexture(blobs, 1024);
  shared.uContact.value = contact; shared.uContactBounds.value.copy(contact.userData.bounds);
  wind.shelters = pillars.map(p => ({ x: p.x, z: p.z, R: p.R }));

  status("天空、太阳与环境反射", 74); await yieldUI();
  const atm = new Atmosphere(renderer, scene, cfg);
  let sunElev = cfg.sun.elevation;
  atm.setSun(sunElev, cfg.sun.azimuth);

  status("风场、流沙与沙尘天幕", 82); await yieldUI();
  const heightTex = dunes.heightTexture(256);
  const grains = makeGrains(cfg.particles.high, heightTex, cfg);
  const sheets = makeDustSheets(heightTex);
  const dust = makeDustWall(cfg);
  dust.renderOrder = 1; sheets.children.forEach(m => (m.renderOrder = 2)); grains.renderOrder = 3;
  const erosion = new ErosionEvents(cfg, dunes, wind, pillars, dprotos[0].far, matDebris);
  const windOn = STAGE >= 4;
  if (windOn) scene.add(grains, sheets, dust, erosion.mesh, erosion.puffMesh);

  // ---------- 后期 ----------
  let composer = null, bloom = null, finish = null;
  function buildPost() {
    if (!usePost || !tier.post || composer) return;
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: tier.msaa });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.4, 9.0);   // 阈值很高：只抓太阳圆盘和沙粒闪光，不让天空整片发光
    bloom.enabled = STAGE >= 5 && tier.bloom;
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    finish = new ShaderPass(FinishShader);
    finish.enabled = STAGE >= 5;
    composer.addPass(finish);
  }
  function disposePost() {
    if (!composer) return;
    for (const pass of composer.passes) pass.dispose?.();
    composer.dispose();
    composer = bloom = finish = null;
  }

  // ---------- 相机与交互 ----------
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 2.5; controls.maxDistance = 110;
  controls.maxPolarAngle = Math.PI * 0.535;
  controls.rotateSpeed = 0.6; controls.zoomSpeed = 0.9; controls.panSpeed = 0.8;
  controls.target.fromArray(cfg.camera.target);
  controls.update();

  const presets = cfg.camera.presets;
  let tween = null;
  function presetPose(i) {
    const P = presets[i];
    const to = { p: new THREE.Vector3().fromArray(P.position), t: new THREE.Vector3().fromArray(P.target) };
    if (camera.aspect < 0.8) to.t.y -= 3.5;          // 竖屏：镜头略低头，少一点空天、多一点地面
    return to;
  }
  function goPreset(i, instant = false) {
    const to = presetPose(i);
    if (instant) { camera.position.copy(to.p); controls.target.copy(to.t); controls.update(); tween = null; return; }
    tween = { from: { p: camera.position.clone(), t: controls.target.clone() }, to, k: 0 };
  }

  // 相机不能钻进地下、不能穿进岩柱，也不能走进沙尘墙里
  const { xMin, xMax, zMax } = cfg.scene;
  function collide() {
    const p = camera.position, t = controls.target;
    p.x = clamp(p.x, xMin + 4, xMax - 4); p.z = clamp(p.z, cfg.dust.wallZ[1] + 6, zMax + 30);
    const inPlat = Math.hypot((p.x - dunes.platform.cx) / dunes.platform.rx, (p.z - dunes.platform.cz) / dunes.platform.rz) < 1.05;
    const floor = Math.max(dunes.height(p.x, p.z), inPlat ? 0.3 : -99) + 0.9;
    if (p.y < floor) p.y = floor;
    for (const q of pillars) {
      const dx = p.x - q.x, dz = p.z - q.z, R = q.R * 1.45 + 0.7, d = Math.hypot(dx, dz);
      if (d < R && p.y < q.y + q.H + 1.2) { const k = R / Math.max(d, 1e-3); p.x = q.x + dx * k; p.z = q.z + dz * k; }
    }
    t.y = Math.max(t.y, dunes.height(t.x, t.z) + 0.4);
  }

  // ---------- 画质切换 ----------
  const dustU = dust.material.uniforms;
  function applyTier(name, { manual = false } = {}) {
    tierName = name; tier = { ...TIERS[name] };
    dustU.uSteps.value = tier.dustSteps; dustU.uShadowSteps.value = tier.dustShadow;
    dustU.uJitter.value = tier.dustJitter;
    grains.geometry.setDrawRange(0, cfg.particles[tier.particles]);
    sheets.visible = tier.sheets;
    shadowProxy.castShadow = shadowProxy.visible = name !== "low";
    // 流畅档远处小碎石依旧有烘焙接触阴影，无需重复实时投影。
    debFar.forEach(m => { m.castShadow = name !== "low"; });
    if (usePost && tier.post) {
      buildPost();
      [composer.renderTarget1, composer.renderTarget2].forEach(rt => {
        if (rt.samples !== tier.msaa) { rt.samples = tier.msaa; rt.dispose(); }
      });
      bloom.enabled = STAGE >= 5 && tier.bloom;
    } else {
      disposePost(); // 走已有的直接上屏色调映射路径，释放 HDR/MSAA/辉光缓冲
    }
    updateLOD(true);
    resize();
    $("#tier").textContent = tier.label;
    if (manual) watchdog.enabled = false;           // 手动选过就不再自动降档
  }
  // 看门狗：帧率不够时先减体积步数，再整档下降
  const watchdog = new Watchdog(fps => {
    if (dustU.uSteps.value > TIERS[tierName].dustSteps - 3 && dustU.uSteps.value - 3 >= 4) { dustU.uSteps.value -= 3; toast(`帧率 ${fps.toFixed(0)}，已减少沙尘步数`); return; }
    const i = ORDER.indexOf(tierName);
    if (i < ORDER.length - 1) { applyTier(ORDER[i + 1]); toast(`帧率 ${fps.toFixed(0)}，自动切到「${TIERS[ORDER[i + 1]].label}」`); }
  });
  if (params.get("wd") === "0") watchdog.enabled = false;

  function resize() {
    const w = innerWidth, h = innerHeight;
    camera.aspect = w / h;
    // 竖屏时把纵向视角放宽，横向至少还能看到 ~37°，岩柱林和天幕都留在画面里
    camera.fov = clamp(cfg.camera.fov / Math.pow(Math.min(1, camera.aspect), 0.45), cfg.camera.fov, 72);
    camera.updateProjectionMatrix();
    const dpr = renderPixelRatio(w, h, devicePixelRatio, tier);
    if (renderer.getPixelRatio() !== dpr) renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); }
    finish && (finish.uniforms.uAspect.value = w / h);
    grains.material.uniforms.uPx.value = renderer.getPixelRatio();
    grains.material.uniforms.uViewH.value = h * renderer.getPixelRatio();
    erosion.puffMesh.material.uniforms.uViewH.value = h * renderer.getPixelRatio();
  }
  addEventListener("resize", resize);

  // ---------- 界面 ----------
  let paused = params.has("pause"), simT = Number(params.get("t") || 0), presetIdx = 0;
  // 沙尘墙、流沙带、沙纹按累计风程推进：改风速只改之后的速度，不改已经走过的距离
  let windDist = simT * wind.speed;
  const grainTravel = new WindTravel(wind.gustPeriod, wind.gustAmp, wind.speed, simT);
  grains.material.uniforms.uWindDistance.value = grainTravel.distance;
  const toastEl = $("#toast"); let toastTimer = 0;
  function toast(msg) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (toastEl.hidden = true), 2600); }
  $("#btn-view").addEventListener("click", () => { presetIdx = (presetIdx + 1) % presets.length; goPreset(presetIdx); $("#view-name").textContent = presets[presetIdx].name; });
  $("#btn-reset").addEventListener("click", () => { presetIdx = 0; goPreset(0); $("#view-name").textContent = presets[0].name; });
  $("#btn-pause").addEventListener("click", () => { paused = !paused; $("#btn-pause").setAttribute("aria-pressed", paused); $("#pause-label").textContent = paused ? "继续" : "暂停"; });
  $("#btn-tier").addEventListener("click", () => { const i = (ORDER.indexOf(tierName) + 1) % ORDER.length; applyTier(ORDER[i], { manual: true }); toast(`画质：${TIERS[ORDER[i]].label}`); });
  $("#btn-panel").addEventListener("click", () => { const p = $("#panel"); p.hidden = !p.hidden; $("#btn-panel").setAttribute("aria-expanded", !p.hidden); });
  $("#btn-stats").addEventListener("click", () => { const s = $("#stats"); s.hidden = !s.hidden; $("#btn-stats").setAttribute("aria-pressed", !s.hidden); });
  const sunIn = $("#sun"), windIn = $("#wind");
  sunIn.value = sunElev; windIn.value = wind.speed;
  const sunOut = $("#sun-val"), windOut = $("#wind-val");
  const showVals = () => { sunOut.textContent = `${Number(sunIn.value).toFixed(0)}°`; windOut.textContent = `${Number(windIn.value).toFixed(1)} m/s`; };
  showVals();
  let envTimer = 0;
  sunIn.addEventListener("input", () => { sunElev = Number(sunIn.value); atm.setSun(sunElev, cfg.sun.azimuth, false); showVals(); clearTimeout(envTimer); envTimer = setTimeout(() => atm.bakeEnv(), 220); });
  windIn.addEventListener("input", () => { wind.speed = Number(windIn.value); showVals(); });
  if (DEBUG) $("#stats").hidden = false;
  $("#view-name").textContent = presets[0].name;

  applyTier(tierName);
  goPreset(0, true);
  updateLOD(true);

  status("编译着色器", 92); await yieldUI();
  try { await renderer.compileAsync(scene, camera); } catch (e) { /* 部分浏览器不支持并行编译，首帧再编译 */ }

  // ---------- 开场过渡 ----------
  // 截图、调试和分阶段查看时不播，直接进主镜头
  let intro = null;
  if (STAGE === 5 && !GRAY && !["pause", "t", "preset"].some(k => params.has(k))) {
    const veil = makeVeil(); scene.add(veil);
    intro = new Intro(camera, controls, veil, presetPose(0), { reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches });
    document.body.classList.add("intro");
    canvas.addEventListener("pointerdown", () => intro && intro.skip());
  }
  const windScreen = new THREE.Vector2(), wa = new THREE.Vector3(), wb = new THREE.Vector3();

  // ---------- 主循环 ----------
  const clock = new THREE.Clock();
  const fwd = new THREE.Vector3(), center = new THREE.Vector3();
  let frames = 0, statT = 0, statFrames = 0;
  const statsEl = $("#stats");
  document.addEventListener("visibilitychange", () => {
    clock.getDelta(); // 丢弃后台停留时间，不误触发降档
    watchdog.resetWindow(); statT = 0; statFrames = 0;
  });
  function frame() {
    const realDt = clock.getDelta();
    if (document.hidden) { requestAnimationFrame(frame); return; }
    const dt = paused ? 0 : Math.min(realDt, 0.05);              // 单帧上限 50 ms：切后台回来不会「跳」
    simT += dt;
    grains.material.uniforms.uWindDistance.value = grainTravel.advanceTo(simT, wind.speed);
    shared.uTime.value = simT;
    shared.uGust.value = wind.gust(simT);
    shared.uWindSpeed.value = wind.speed;
    windDist += dt * wind.speed; shared.uWindDist.value = windDist;

    if (intro && frames >= 3) {
      wa.copy(camera.position).addScaledVector(camera.getWorldDirection(wb), 30);
      wb.set(wind.dir.x, 0, wind.dir.y).multiplyScalar(6).add(wa);
      wa.project(camera); wb.project(camera);
      windScreen.set((wb.x - wa.x) * camera.aspect, wb.y - wa.y);
      if (intro.update(Math.min(realDt, 0.05), windScreen, camera.aspect)) { intro = null; document.body.classList.remove("intro"); }
    }
    if (tween) {
      tween.k = Math.min(1, tween.k + Math.min(realDt, 0.5) / 1.6);
      const e = tween.k < 0.5 ? 4 * tween.k ** 3 : 1 - (-2 * tween.k + 2) ** 3 / 2;
      camera.position.lerpVectors(tween.from.p, tween.to.p, e); controls.target.lerpVectors(tween.from.t, tween.to.t, e);
      if (tween.k >= 1) tween = null;
    }
    controls.update();
    collide();
    camera.updateMatrixWorld();

    camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    center.copy(camera.position).addScaledVector(fwd, 30); center.y = dunes.height(center.x, center.z);
    atm.follow(center, tier.shadow);
    const gc = grains.material.uniforms.uCenter.value.set(camera.position.x + fwd.x * 20, camera.position.z + fwd.z * 20);
    sheets.children.forEach(m => m.material.uniforms.uCenter.value.set(camera.position.x + fwd.x * 24, camera.position.z + fwd.z * 24));
    if (windOn && dt > 0) erosion.update(dt, simT, camera.position, fwd);
    updateLOD();
    if (finish) finish.uniforms.uTime.value = simT;

    renderer.info.reset();
    if (composer) composer.render(); else renderer.render(scene, camera);

    watchdog.tick(realDt);
    statT += realDt; statFrames++;
    if (statT > 0.5) {
      if (!statsEl.hidden) {
        const i = renderer.info.render;
        statsEl.textContent = `${(statFrames / statT).toFixed(0)} fps · ${(i.triangles / 1000).toFixed(0)}k 三角形 · ${i.calls} 次绘制 · ${tier.label} · ${renderer.domElement.width}×${renderer.domElement.height}`;
      }
      statT = 0; statFrames = 0;
    }
    if (++frames === 3) { $("#loading").hidden = true; document.body.dataset.ready = "1"; }
    requestAnimationFrame(frame);
  }

  // 导出 GLB：沙丘、碎裂平台、全部岩柱（近景细分）、台地、碎石（近景细分），不受当前 LOD 和视距影响
  const EXPORT_MATS = { Sand: { color: "#d6b285", rough: 0.9 }, PillarStone: { color: "#b98258", rough: 0.85 }, FractureStone: { color: "#c49064", rough: 0.8 }, DebrisStone: { color: "#a8754e", rough: 0.85 } };
  function exportSceneWind(kind) {
    if (kind === "protos") return prototypeLibrary([
      ...geoNear.map((g, i) => ({ name: `Pillar_${i}`, geometry: g, material: "PillarStone", spec: EXPORT_MATS.PillarStone })),
      ...dprotos.map((p, i) => ({ name: `Debris_${i}`, geometry: p.near, material: "DebrisStone", spec: EXPORT_MATS.DebrisStone })),
    ], "WindErosion_Prototypes");
    const tmp = new THREE.Scene();
    const add = (geo, mat, mats, name) => { const m = new THREE.InstancedMesh(geo, mat, Math.max(1, mats.length)); mats.forEach((M, k) => m.setMatrixAt(k, M)); m.count = mats.length; m.name = name; if (mats.length) tmp.add(m); };
    const t = terrain.clone(); t.name = "Dunes"; tmp.add(t);
    const pl = platform.clone(); pl.name = "FracturedPlatform"; tmp.add(pl);
    geoNear.forEach((g, i) => add(g, matPillar, pillars.map((p, k) => p.proto === i ? pillarMats[k] : null).filter(Boolean), `Pillar_${i}`));
    butteMeshes.forEach((m, i) => { const mats = []; for (let k = 0; k < m.count; k++) { const M = new THREE.Matrix4(); m.getMatrixAt(k, M); mats.push(M); } add(geoButte[i], matPillar, mats, `Butte_${i}`); });
    dprotos.forEach((p, i) => add(p.near, matDebris, debris.map((d, k) => d.proto === i ? debMats[k] : null).filter(Boolean), `Debris_${i}`));
    return buildExportScene(tmp, { materials: EXPORT_MATS, flatten: kind === "flat", name: "WindErosion" });
  }
  async function exportFile(kind) { const root = exportSceneWind(kind); const buffer = await exportGLB(root); return { buffer, file: `wind-erosion_${kind}.glb`, stats: root.userData.stats }; }
  document.querySelector("#seg-export")?.addEventListener("click", async e => {
    const k = e.target.closest("button")?.dataset.k; if (!k) return;
    toast("正在生成 GLB…");
    try { const r = await exportFile(k); download(r.buffer, r.file); toast(`已导出 ${r.file}（${(r.buffer.byteLength / 1048576).toFixed(1)} MB）`); } catch (err) { console.error(err); toast("导出失败：" + err.message); }
  });

  // 调试句柄：逐项开关各个通道，排查过曝、发灰
  window.__wind = {
    async exportB64(kind = "instanced") { const r = await exportFile(kind); return { b64: toBase64(r.buffer), file: r.file, bytes: r.buffer.byteLength, stats: r.stats }; },
    THREE, renderer, scene, camera, controls, shared, cfg, dunes, wind, pillars, buttes, debris, erosion, atm, dust, grains, sheets, terrain, platform,
    get composer() { return composer; }, get tier() { return tierName; },
    qualityStats() { return { tier: tierName, post: !!composer, dpr: renderer.getPixelRatio(), width: renderer.domElement.width, height: renderer.domElement.height, nearPillars: pillNear.reduce((a,m)=>a+m.count,0), farPillars: pillFar.reduce((a,m)=>a+m.count,0), smallDebris: debSmall.reduce((a,m)=>a+m.count,0), farDebris: debFar.reduce((a,m)=>a+m.count,0), dustSteps: dustU.uSteps.value, dustJitter: dustU.uJitter.value, shadowProxy: shadowProxy.visible, farDebrisShadows: debFar.some(m=>m.castShadow) }; },
    toggle(name, on) {
      const t = { bloom, finish, dust, grains, sheets, sky: atm.sky, terrain, platform, erosion: erosion.mesh }[name];
      if (name === "shadows") { atm.sun.castShadow = on ?? !atm.sun.castShadow; return atm.sun.castShadow; }
      if (name === "fog") { shared.uFogDensity.value = (on ?? shared.uFogDensity.value === 0) ? 0.0032 : 0; return shared.uFogDensity.value; }
      if (name === "env") { scene.environment = (on ?? !scene.environment) && atm.envRT ? atm.envRT.texture : null; return !!scene.environment; }
      if (!t) return "未知通道";
      const key = "enabled" in t && !t.isObject3D ? "enabled" : "visible";
      t[key] = on ?? !t[key]; return t[key];
    },
    preset: i => goPreset(i, true),
    intro: () => (intro ? intro.k : 1),
    setTier: n => applyTier(n, { manual: true }),
    setSun: e => { sunElev = e; atm.setSun(e, cfg.sun.azimuth); },
    setTime: t => { simT = t; windDist = t * wind.speed; grains.material.uniforms.uWindDistance.value = grainTravel.seek(t, wind.speed); },
    pause: p => { paused = p; },
    // 主画面三角形（不含阴影贴图那一遍）：临时关掉阴影更新、单独渲一次统计
    mainPass() { const au = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.info.reset(); renderer.render(scene, camera); const r = { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls }; renderer.shadowMap.autoUpdate = au; return r; },
    stats() { const i = renderer.info.render; return { triangles: i.triangles, calls: i.calls, dpr: renderer.getPixelRatio(), tier: tierName, pillars: pillars.length, buttes: buttes.length, debris: debris.length, cells: frac.centers.length, lastErosion: erosion.lastSource && { x: +erosion.lastSource.x.toFixed(2), y: +erosion.lastSource.y.toFixed(2), z: +erosion.lastSource.z.toFixed(2) } }; },
  };
  if (params.has("preset")) { presetIdx = clamp(parseInt(params.get("preset"), 10) || 0, 0, presets.length - 1); goPreset(presetIdx, true); $("#view-name").textContent = presets[presetIdx].name; }
  requestAnimationFrame(frame);
}

boot().catch(e => { console.error(e); fail(`启动失败：${e.message}`); });
