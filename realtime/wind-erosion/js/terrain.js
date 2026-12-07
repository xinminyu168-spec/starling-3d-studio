// P06 DuneHeight：方向性波形 + 噪声 → 沙丘。同一个函数既生成地形网格，也给颗粒、岩柱、相机做「地面在哪」的查询。
import * as THREE from "three";
import { Noise, rngOf, smoothstep, lerp, clamp, fract } from "./noise.js";

export class DuneField {
  constructor(cfg) {
    this.cfg = cfg;
    const r = rngOf(cfg.seed + 7);
    this.noise = new Noise(cfg.seed + 11);
    const w = new THREE.Vector2(cfg.wind.dir[0], cfg.wind.dir[2]).normalize();
    this.wind = w;
    // 20–40 组低频起伏在手册里是「设计预算」；实时端用 6 组带方向扰动的波，再加噪声扭曲波脊，看起来就不重复
    this.comps = [];
    const [l0, l1] = cfg.dunes.wavelength, [a0, a1] = cfg.dunes.amplitude;
    for (let i = 0; i < cfg.dunes.components; i++) {
      const t = i / Math.max(1, cfg.dunes.components - 1);
      const ang = (r() - 0.5) * 0.5;                        // ±15° 左右的方向扰动
      const c = Math.cos(ang), s = Math.sin(ang);
      this.comps.push({
        dir: new THREE.Vector2(w.x * c - w.y * s, w.x * s + w.y * c),
        lambda: lerp(l1, l0, t) * lerp(0.85, 1.15, r()),
        amp: lerp(a1, a0, t) * lerp(0.7, 1.0, r()) * 0.5,
        phase: r(), warp: lerp(0.15, 0.45, r()),
      });
    }
    this.platform = { cx: cfg.fracture.center[0], cz: cfg.fracture.center[1], rx: cfg.fracture.radii[0], rz: cfg.fracture.radii[1] };
  }

  // 不对称沙丘剖面：迎风面缓（占 78%），背风面陡（占 22%）
  static profile(ph) {
    return ph < 0.78 ? smoothstep(0, 0.78, ph) : 1 - smoothstep(0.78, 1, ph);
  }

  height(x, z) {
    const n = this.noise;
    let h = 0;
    for (const c of this.comps) {
      const s = (x * c.dir.x + z * c.dir.y) / c.lambda;
      const v = (-x * c.dir.y + z * c.dir.x);
      const warp = c.warp * n.n2(v * 0.018 + c.phase * 10, s * 0.15);   // 波脊左右蜿蜒
      h += c.amp * (DuneField.profile(fract(s + c.phase + warp)) - 0.5);
    }
    h += 2.6 * n.fbm2(x * 0.008, z * 0.008, 3);                 // 大尺度起伏
    // 峡谷走廊（|x| < 12）略平，主镜头视线通道清楚
    h *= lerp(0.45, 1.0, smoothstep(6, 28, Math.abs(x)));
    // 远处地势抬高，接远景台地
    h += 5.0 * smoothstep(-90, -160, z);
    // 近景平台下方压平
    const p = this.platform;
    const d = Math.hypot((x - p.cx) / p.rx, (z - p.cz) / p.rz);
    h = lerp(-0.35, h, smoothstep(0.85, 1.35, d));
    return h;
  }

  normal(x, z, e = 0.35) {
    const hx = this.height(x + e, z) - this.height(x - e, z);
    const hz = this.height(x, z + e) - this.height(x, z - e);
    return new THREE.Vector3(-hx, 2 * e, -hz).normalize();
  }

  // 非均匀网格：靠近主镜头的地方密（约 0.5 m 一格），远处稀（约 3 m 一格），整块网格没有接缝
  buildMesh(segX, segZ, material) {
    const { xMin, xMax, zMin, zMax } = this.cfg.scene;
    const pad = 60;
    const cx = 0, cz = 40;                                        // 加密中心：主镜头附近
    const warp = (u, lo, hi, c) => {                              // u ∈ [0,1] → 世界坐标，中心附近更密
      const t = u * 2 - 1, k = Math.sign(t) * Math.pow(Math.abs(t), 1.7);
      return k < 0 ? lerp(c, lo, -k) : lerp(c, hi, k);
    };
    const g = new THREE.PlaneGeometry(1, 1, segX, segZ);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) + 0.5, v = pos.getZ(i) + 0.5;
      const x = warp(u, xMin - pad, xMax + pad, cx), z = warp(v, zMin - pad, zMax + pad, cz);
      pos.setXYZ(i, x, this.height(x, z), z);
    }
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = true;
    return mesh;
  }

  // 高度图贴图：给 GPU 粒子判断「落地」用（单一事实来源：CPU 的 height()）
  heightTexture(res = 256) {
    const { xMin, xMax, zMin, zMax } = this.cfg.scene;
    const data = new Uint16Array(res * res);
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
      const x = lerp(xMin, xMax, i / (res - 1)), z = lerp(zMin, zMax, j / (res - 1));
      data[j * res + i] = THREE.DataUtils.toHalfFloat(this.height(x, z));
    }
    const tex = new THREE.DataTexture(data, res, res, THREE.RedFormat, THREE.HalfFloatType);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    tex.userData.bounds = new THREE.Vector4(xMin, zMin, xMax - xMin, zMax - zMin);
    return tex;
  }

  // 接触阴影 / 遮蔽贴图：岩柱、平台、碎石脚下的暗斑，一次画进 512² 贴图，地面着色器采样
  contactTexture(blobs, res = 512) {
    const { xMin, xMax, zMin, zMax } = this.cfg.scene;
    const cv = document.createElement("canvas"); cv.width = cv.height = res;
    const g = cv.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, res, res);
    g.globalCompositeOperation = "multiply";
    for (const b of blobs) {
      const px = (b.x - xMin) / (xMax - xMin) * res, py = (b.z - zMin) / (zMax - zMin) * res;
      const rr = b.r / (xMax - xMin) * res;
      const grd = g.createRadialGradient(px, py, rr * 0.35, px, py, rr);
      const k = Math.round(255 * (1 - b.strength));
      grd.addColorStop(0, `rgb(${k},${k},${k})`); grd.addColorStop(1, "#fff");
      g.fillStyle = grd; g.beginPath(); g.arc(px, py, rr, 0, Math.PI * 2); g.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    // Canvas rows increase with world Z, just like the shader texture V.
    // Disable the upload-time vertical flip; heightTexture uses the same convention.
    tex.flipY = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.userData.bounds = new THREE.Vector4(xMin, zMin, xMax - xMin, zMax - zMin);
    return tex;
  }
}

export { clamp };
