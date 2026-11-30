// 与 blender/xianxia-kit/export_godot.py 相同的数据格式：meshes.bin（float32/uint32 小端）+ scene.json
// three.js 与 Godot 都是 Y 轴向上的右手坐标，坐标无需转换；只需把三角形绕序改为 Godot 的顺时针正面。
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";

export class Writer {
  constructor() { this.chunks = []; this.len = 0; this.meshes = {}; }
  push(typed) {
    const off = this.len;
    this.chunks.push(Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength));
    this.len += typed.byteLength;
    return off;
  }
  // custom1(i) → [r,g,b,a]：每个顶点 4 个浮点（材质用的属性，如 AO / 硬度 / 新鲜断面 / 碎块随机值）
  add(key, geo, material, custom1 = () => [1, 0.5, 0, 0.5], custom0 = null) {
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const pos = geo.attributes.position, nrm = geo.attributes.normal, n = pos.count;
    const c1 = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) c1.set(custom1(i, geo), i * 4);
    let idx;
    if (geo.index) idx = Uint32Array.from(geo.index.array);
    else idx = Uint32Array.from({ length: n }, (_, i) => i);
    for (let t = 0; t + 2 < idx.length; t += 3) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
    const s = { material, count: n, icount: idx.length,
      pos: this.push(new Float32Array(pos.array)), nrm: this.push(new Float32Array(nrm.array)), col: this.push(c1) };
    if (custom0) { const c0 = new Float32Array(n * 3); for (let i = 0; i < n; i++) c0.set(custom0(i, geo), i * 3); s.custom0 = this.push(c0); }
    s.idx = this.push(idx);
    (this.meshes[key] ||= { surfaces: [] }).surfaces.push(s);
  }
  // 通用版（孢子之森 / 磁暴之域 / 潮痕之境新增）：任意几个 CUSTOMn 顶点通道（1–4 个分量）+ 可选 UV。
  // customs = { 0: [分量数, (i, geo) => [...]], 1: [...], ... }；uv = (i, geo) => [u, v]
  addG(key, geo, material, { customs = {}, uv = null } = {}) {
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const pos = geo.attributes.position, nrm = geo.attributes.normal, n = pos.count;
    let idx = geo.index ? Uint32Array.from(geo.index.array) : Uint32Array.from({ length: n }, (_, i) => i);
    for (let t = 0; t + 2 < idx.length; t += 3) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
    const s = { material, count: n, icount: idx.length, pos: this.push(new Float32Array(pos.array)), nrm: this.push(new Float32Array(nrm.array)), customs: [] };
    for (const [slot, [comps, fn]] of Object.entries(customs)) {
      const a = new Float32Array(n * comps); for (let i = 0; i < n; i++) a.set(fn(i, geo), i * comps);
      s.customs.push([Number(slot), comps, this.push(a)]);
    }
    if (uv) { const a = new Float32Array(n * 2); for (let i = 0; i < n; i++) a.set(uv(i, geo), i * 2); s.uv = this.push(a); }
    s.idx = this.push(idx);
    (this.meshes[key] ||= { surfaces: [] }).surfaces.push(s);
  }
  // 实例数据，直接是 Godot MultiMesh.buffer 的布局：每个实例 12 个变换（3×4 按行）+ 4 个颜色 + 4 个自定义 = 20 个浮点
  instances(list) {
    const a = new Float32Array(list.length * 20);
    list.forEach(([m, color = [1, 1, 1, 1], custom = [0, 0, 0, 0]], i) => {
      const e = m.elements;
      a.set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14], ...color, ...custom], i * 20);
    });
    return { ...this.raw(a), count: list.length };
  }
  // 原始数组（高度图、接触阴影、粒子数据等）
  raw(typed) { return { off: this.push(typed), length: typed.length }; }
  save(dir, manifest) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "meshes.bin"), Buffer.concat(this.chunks));
    fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify({ version: 1, meshes: this.meshes, ...manifest }));
    console.log(`[export] ${dir}: meshes=${Object.keys(this.meshes).length} bin=${this.len}`);
  }
}

// three Matrix4（列主序）→ [基 x 列, y 列, z 列, 原点, a, b]
export function row(m, a = 0, b = 0) {
  const e = m.elements;
  return [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10], e[12], e[13], e[14], a, b];
}
export { THREE };
