// P02 TerrainSampler：地面高度、法线、湿度、苔藓覆盖度 —— 同一个函数给网格、散布、菌丝、孢子落地、相机防穿地共用
import * as THREE from "three";
import { Noise, lerp, clamp, smoothstep } from "./noise.js";

export class TerrainSampler {
  constructor(cfg) {
    this.cfg = cfg;
    this.n = new Noise(cfg.seed + 21);
    this.m = new Noise(cfg.seed + 22);
    this.g = cfg.ground;
    this.mounds = cfg.colonies.filter(c => c.n > 3).map(c => ({ x: c.c[0], z: c.c[1], r: c.r * 1.4 + 0.3, h: 0.05 + 0.02 * c.r }));
    this.wet = [];                    // 湿点：岩石脚下、群落中心（散布完成后再补进来）
  }

  height(x, z) {
    const n = this.n;
    let h = 0.07 * n.fbm2(x * 0.22, z * 0.22, 3) + 0.035 * n.fbm2(x * 0.95 + 4, z * 0.95 - 2, 3);
    for (const m of this.mounds) { const d2 = ((x - m.x) ** 2 + (z - m.z) ** 2) / (m.r * m.r); if (d2 < 9) h += m.h * Math.exp(-d2); }
    // 四周和远处缓缓抬起：微观世界像一只浅碗，视线收在中间
    h += 0.35 * smoothstep(5.5, 10, Math.abs(x)) + 0.5 * smoothstep(-9, -15, z) + 0.25 * smoothstep(6, 11, z);
    // 主镜头前的视线通道略低一点
    const ch = this.cfg.channel;
    if (x > ch.x[0] - 0.4 && x < ch.x[1] + 0.4) h -= 0.025 * smoothstep(ch.x[0] - 0.4, ch.x[0] + 0.2, x) * (1 - smoothstep(ch.x[1] - 0.2, ch.x[1] + 0.4, x));
    return h;
  }

  normal(x, z, e = 0.03) {
    const hx = this.height(x + e, z) - this.height(x - e, z);
    const hz = this.height(x, z + e) - this.height(x, z - e);
    return new THREE.Vector3(-hx, 2 * e, -hz).normalize();
  }

  // 湿度 0–1：低洼处、岩石脚下、群落中心更湿
  moisture(x, z) {
    let w = 0.45 + 0.55 * this.m.fbm2(x * 0.35 + 9, z * 0.35 - 3, 3) - 2.2 * (this.height(x, z) - 0.03);
    for (const s of this.wet) { const d2 = ((x - s.x) ** 2 + (z - s.z) ** 2) / (s.r * s.r); if (d2 < 4) w += s.k * Math.exp(-d2); }
    return clamp(w, 0, 1);
  }

  // 苔藓覆盖度：湿度 × 平缓度 × 一层成片的噪声，避免整片均匀的绿
  moss(x, z) {
    const slope = 1 - this.normal(x, z).y;
    const patch = smoothstep(-0.06, 0.22, this.m.fbm2(x * 0.7 - 5, z * 0.7 + 2, 3) + 0.08 * this.m.n2(x * 4, z * 4));
    return clamp(patch * (0.3 + 0.7 * smoothstep(0.3, 0.62, this.moisture(x, z))) * (1 - smoothstep(0.25, 0.6, slope)), 0, 1);
  }

  // 非均匀网格：主菌群附近约 3 cm 一格，远处稀疏，整块没有接缝
  buildMesh(material) {
    const g = this.g, [sx, sz] = g.segments;
    const x0 = g.xMin - g.pad, x1 = g.xMax + g.pad, z0 = g.zMin - g.pad, z1 = g.zMax + g.pad;
    const cx = -0.2, cz = 1.4;
    const warp = (u, lo, hi, c) => { const t = u * 2 - 1, k = Math.sign(t) * Math.pow(Math.abs(t), 1.9); return k < 0 ? lerp(c, lo, -k) : lerp(c, hi, k); };
    const geo = new THREE.PlaneGeometry(1, 1, sx, sz);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position, wet = new Float32Array(p.count), moss = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const x = warp(p.getX(i) + 0.5, x0, x1, cx), z = warp(p.getZ(i) + 0.5, z0, z1, cz);
      p.setXYZ(i, x, this.height(x, z), z);
      wet[i] = this.moisture(x, z); moss[i] = this.moss(x, z);
    }
    geo.setAttribute("aWet", new THREE.BufferAttribute(wet, 1));
    geo.setAttribute("aMoss", new THREE.BufferAttribute(moss, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true; mesh.castShadow = false;            // 地面起伏只有几厘米，不需要自投影（省掉 5 万三角形的阴影绘制）
    return mesh;
  }

  // 高度图：GPU 上的孢子用它判断「落地」
  heightTexture(res = 256) {
    const g = this.g, x0 = g.xMin - 2, x1 = g.xMax + 2, z0 = g.zMin - 2, z1 = g.zMax + 2;
    const data = new Uint16Array(res * res);
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++)
      data[j * res + i] = THREE.DataUtils.toHalfFloat(this.height(lerp(x0, x1, i / (res - 1)), lerp(z0, z1, j / (res - 1))));
    const tex = new THREE.DataTexture(data, res, res, THREE.RedFormat, THREE.HalfFloatType);
    tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
    tex.userData.bounds = new THREE.Vector4(x0, z0, x1 - x0, z1 - z0);
    return tex;
  }
}
