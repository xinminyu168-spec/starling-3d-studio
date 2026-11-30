// P04 尖峰群落 · P05 泊松圆盘采样 · P03 连续液面网格
// 尖峰不是插进去的锥体：每帧把所有尖峰的核函数用「取最大值」混合画进高度图，液面顶点再读这张图 → 尖峰和液面是同一张连续表面。
import * as THREE from "three";
import { rngOf, lerp, TAU } from "./noise.js";
import { GLSL_FIELD } from "./field.js";

// ---------------- P05 Bridson 泊松圆盘采样（k 次候选 + 网格加速；跨区用两者较大的最小间距） ----------------
export function poissonSpikes(cfg, field) {
  const r = rngOf(cfg.seed + 501), out = [];
  const cell = 0.3, grid = new Map(), key = (x, z) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  const reach = Math.max(...[...cfg.spikes.zones, cfg.spikes.fore].map(z => z.minR)) + 0.05;   // 邻域搜索半径必须覆盖最大的最小间距
  const far = (x, z, minR) => {
    const n = Math.ceil(reach / cell), gx = Math.floor(x / cell), gz = Math.floor(z / cell);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const a = grid.get(`${gx + i},${gz + j}`); if (!a) continue;
      for (const q of a) if (Math.hypot(q.x - x, q.z - z) < Math.max(minR, q.minR)) return false;
    }
    return true;
  };
  const zones = [...cfg.spikes.zones, cfg.spikes.fore];
  for (const Z of zones) {
    const [cx, cz] = Z.c, inZone = (x, z) => Math.hypot(x - cx, z - cz) < Z.r && Math.abs(x) < cfg.world.half + 8 && Math.abs(z) < cfg.world.half + 8;
    const add = (x, z) => { const p = { x, z, minR: Z.minR, R: lerp(Z.radius[0], Z.radius[1], r() ** 1.4), k: lerp(0.75, 1.0, r()), id: out.length }; out.push(p); (grid.get(key(x, z)) || grid.set(key(x, z), []).get(key(x, z))).push(p); return p; };
    // 种子点：区中心附近
    let active = [];
    for (let t = 0; t < 50 && !active.length; t++) { const a = r() * TAU, d = Math.sqrt(r()) * Z.r * 0.3, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d; if (far(x, z, Z.minR)) active.push(add(x, z)); }
    while (active.length) {
      const i = Math.floor(r() * active.length), p = active[i];
      let found = false;
      for (let k = 0; k < cfg.spikes.k; k++) {                                   // k=30 个候选（P05 建议起点）
        const a = r() * TAU, d = Z.minR * (1 + r());
        const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
        if (!inZone(x, z) || !far(x, z, Z.minR)) continue;   // 通道里也有「潜伏」的尖峰中心：平时被遮罩压平，只有手指磁铁能让它们长出来
        active.push(add(x, z)); found = true; break;
      }
      if (!found) active.splice(i, 1);
    }
  }
  return out;
}

// 逐点最小间距测试（P05 验收）
export function checkMinDistance(points) {
  const cell = 0.5, g = new Map(); let worst = Infinity, viol = 0;
  const n = Math.ceil((Math.max(...points.map(p => p.minR)) + 0.05) / cell);
  for (const p of points) { const k = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`; (g.get(k) || g.set(k, []).get(k)).push(p); }
  for (const p of points) {
    const gx = Math.floor(p.x / cell), gz = Math.floor(p.z / cell);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const q of g.get(`${gx + i},${gz + j}`) || []) {
      if (q.id <= p.id) continue;
      const d = Math.hypot(p.x - q.x, p.z - q.z), need = Math.max(p.minR, q.minR);
      worst = Math.min(worst, d / need); if (d < need - 1e-9) viol++;
    }
  }
  return { violations: viol, worstRatio: worst };
}

// ---------------- 高度图：全局 + 细节两张，每帧重画 ----------------
export class SpikeMaps {
  constructor(renderer, cfg, spikes, fieldU, sizes = { global: 1024, detail: 1024, detailSpan: 22 }) {
    this.r = renderer;
    const opt = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping };
    this.global = new THREE.WebGLRenderTarget(sizes.global, sizes.global, opt);
    this.detail = new THREE.WebGLRenderTarget(sizes.detail, sizes.detail, opt);
    const H = cfg.world.half + 4;
    this.boundsG = new THREE.Vector4(-H, -H, 2 * H, 2 * H);
    this.boundsD = new THREE.Vector4(0, 0, sizes.detailSpan, sizes.detailSpan);
    this.span = sizes.detailSpan; this.texelD = sizes.detailSpan / sizes.detail;
    // 每个尖峰一个四边形实例：中心、半径、随机系数
    const n = spikes.length, quad = new THREE.PlaneGeometry(2, 2); quad.rotateX(-Math.PI / 2);
    const g = new THREE.InstancedBufferGeometry(); g.index = quad.index; g.setAttribute("position", quad.attributes.position);
    const a = new Float32Array(n * 4); spikes.forEach((s, i) => a.set([s.x, s.z, s.R, s.k], i * 4));
    g.setAttribute("aSpike", new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = n;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { ...fieldU },
      vertexShader: /* glsl */`
        ${GLSL_FIELD}
        attribute vec4 aSpike; varying vec2 vL; varying float vH;
        void main(){
          vec2 c = aSpike.xy; float R = aSpike.z;
          // 尖峰高度由该点的场强决定（所以会随磁源呼吸、跟着手指走），并限制高宽比，保持针状而不是塔状
          vH = min(spikeHeight(c) * aSpike.w, R * 3.4);
          vL = position.xz;
          vec3 w = vec3(c.x + position.x * R, 0., c.y + position.z * R);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
          if (vH < .015) gl_Position = vec4(2., 2., 2., 1.);
        }`,
      fragmentShader: /* glsl */`
        varying vec2 vL; varying float vH;
        void main(){
          float d = length(vL); if (d > 1.) discard;
          // 侧面微凹、尖端圆润的磁流体尖峰剖面
          float k = pow(1. - d, 1.75) * (1. - .18 * exp(-d * d * 60.));
          gl_FragColor = vec4(vH * k, 0., 0., 1.);
        }`,
      side: THREE.DoubleSide, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
    this.cam.position.set(0, 5, 0); this.cam.rotation.set(-Math.PI / 2, 0, 0); this.cam.updateMatrixWorld();
  }
  renderRegion(rt, b) {
    const c = this.cam;
    // 俯视正交相机（相机 y 轴 = 世界 −z）。让贴图 v=0 对应 z=b.y，和着色器里 (xz − origin)/size 的取样方式一致：上下边界故意反过来
    c.left = b.x; c.right = b.x + b.z; c.top = -(b.y + b.w); c.bottom = -b.y; c.updateProjectionMatrix();
    const cc = this.r.getClearColor(new THREE.Color()), ca = this.r.getClearAlpha();
    this.r.setClearColor(0x000000, 0); this.r.setRenderTarget(rt); this.r.clear(); this.r.render(this.scene, c);
    this.r.setRenderTarget(null); this.r.setClearColor(cc, ca);
  }
  // 细节区跟着镜头注视点走，按纹素对齐，移动时尖峰不「游动」
  update(focus) {
    const s = this.span, t = this.texelD * 4;
    this.boundsD.set(Math.round((focus.x - s / 2) / t) * t, Math.round((focus.z - s / 2) / t) * t, s, s);
    this.renderRegion(this.global, this.boundsG);
    this.renderRegion(this.detail, this.boundsD);
  }
}

// ---------------- 液面网格：近处细网格跟着细节区，远处粗网格铺满整片海 ----------------
export function liquidMeshes(maps, matNear, matFar, depthNear, depthFar, segNear = 288) {
  const near = new THREE.Mesh(new THREE.PlaneGeometry(maps.span, maps.span, segNear, segNear).rotateX(-Math.PI / 2), matNear);
  near.geometry.translate(maps.span / 2, 0, maps.span / 2);   // 原点在细节区左上角，每帧移动到 boundsD.xy
  const farGeo = new THREE.PlaneGeometry(1, 1, 160, 160).rotateX(-Math.PI / 2);
  const p = farGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {                         // 中心密、外围稀，一直铺到 220 m 外和雾融在一起
    const u = p.getX(i) * 2, v = p.getZ(i) * 2, f = q => Math.sign(q) * Math.pow(Math.abs(q), 1.8) * 220;
    p.setXYZ(i, f(u), 0, f(v));
  }
  const far = new THREE.Mesh(farGeo, matFar);
  for (const [m, d] of [[near, depthNear], [far, depthFar]]) { m.frustumCulled = false; m.receiveShadow = true; m.castShadow = true; m.customDepthMaterial = d; }
  return { near, far, resize(seg) { near.geometry.dispose(); near.geometry = new THREE.PlaneGeometry(maps.span, maps.span, seg, seg).rotateX(-Math.PI / 2).translate(maps.span / 2, 0, maps.span / 2); } };
}
