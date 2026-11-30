// 导出 GLB（glTF 2.0 二进制）：把程序化生成的场景整理成通用 3D 文件，Blender / Godot / Unity / 在线查看器都能打开。
// 着色器里现算的效果（裂纹、湿线、潮位、粒子、后期）不能进 GLB：颜色按材质名映射成标准 PBR（可选烘焙贴图），
// 顶点着色器里变形的几何由调用方提供 CPU 快照（geometryFor）。
// 两种版本：
//   实例化版（instanced）：重复物体用 EXT_mesh_gpu_instancing，文件小；需要导入器支持该扩展；
//   兼容版（flat）：实例全部展开合并成普通网格，任何导入器都能读，文件大一些。
// 本模块不依赖具体主题，四个主题共用同一份。
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const KEEP = ["position", "normal", "uv", "color"];
function cleanGeometry(g) {
  const out = new THREE.BufferGeometry();
  // 动态几何（如 Marching Cubes）只画前 drawRange.count 个顶点：按这个数截断
  const n = !g.index && Number.isFinite(g.drawRange.count) ? Math.min(g.drawRange.count, g.attributes.position.count) : null;
  for (const k of KEEP) {
    const a = g.attributes[k]; if (!a) continue;
    out.setAttribute(k, n !== null ? new THREE.BufferAttribute(a.array.slice(0, n * a.itemSize), a.itemSize, a.normalized) : a.clone());
  }
  if (g.index) out.setIndex(g.index.clone());
  if (!out.attributes.normal) out.computeVertexNormals();
  if (out.attributes.uv && !out.attributes.normal) out.deleteAttribute("uv");
  return out;
}
function visibleInScene(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }

const matCache = new Map();
function pbr(name, spec, hasColor) {
  const key = name + (hasColor ? "#vc" : "");
  if (matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshStandardMaterial({
    name, color: new THREE.Color(spec.color || "#cccccc"), roughness: spec.rough ?? 0.7, metalness: spec.metal ?? 0,
    vertexColors: !!hasColor, map: spec.map || null, side: spec.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    transparent: (spec.opacity ?? 1) < 1, opacity: spec.opacity ?? 1,
  });
  if (spec.emissive) { m.emissive = new THREE.Color(spec.emissive); m.emissiveIntensity = spec.emissiveIntensity ?? 1; }
  matCache.set(key, m); return m;
}

// scene → 只含标准网格的导出场景
export function buildExportScene(scene, { materials = {}, include = () => true, geometryFor = new Map(), flatten = false, name = "Scene" } = {}) {
  matCache.clear();
  scene.updateMatrixWorld(true);
  const root = new THREE.Group(); root.name = name;
  const stats = { meshes: 0, instanced: 0, instances: 0, triangles: 0 };
  scene.traverse(o => {
    if (!o.isMesh || !visibleInScene(o) || !include(o)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const mname = mats[0]?.name || "";
    const spec = materials[mname] ?? materials[o.name];
    if (!spec && (mats[0]?.isShaderMaterial || mats[0]?.isRawShaderMaterial)) return;   // 天空、背景、粒子等自写着色器不导出
    const gfun = geometryFor.get(o);
    const geo = cleanGeometry(gfun ? gfun() : o.geometry);
    if (!geo.attributes.position || geo.attributes.position.count === 0) return;
    const mat = pbr(mname || o.name, spec || { color: "#bbbbbb" }, !!geo.attributes.color);
    const tris = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    if (o.isInstancedMesh) {
      if (o.count === 0) return;
      stats.instanced++; stats.instances += o.count; stats.triangles += tris * o.count;
      const M = new THREE.Matrix4();
      if (flatten) {
        const parts = [];
        for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); M.premultiply(o.matrixWorld); const g = geo.clone(); g.applyMatrix4(M); parts.push(g); }                     // 保留索引：展开后的文件小得多
        const merged = mergeGeometries(parts, false); const mesh = new THREE.Mesh(merged, mat); mesh.name = o.name || mname; root.add(mesh);
      } else {
        const im = new THREE.InstancedMesh(geo, mat, o.count);
        for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); im.setMatrixAt(i, M); }
        im.count = o.count; im.name = o.name || mname; o.matrixWorld.decompose(im.position, im.quaternion, im.scale); root.add(im);
      }
    } else {
      stats.meshes++; stats.triangles += tris;
      const mesh = new THREE.Mesh(geo, mat); mesh.name = o.name || mname;
      o.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale); root.add(mesh);
    }
  });
  root.userData.stats = stats;
  return root;
}

// 原型库：每种原型单独一个节点，排成一行，方便在别的工具里二次组合
export function prototypeLibrary(list, name = "Prototypes") {
  matCache.clear();
  const root = new THREE.Group(); root.name = name; let x = 0;
  for (const p of list) {
    const geo = cleanGeometry(p.geometry); geo.computeBoundingBox();
    const bb = geo.boundingBox, w = (bb.max.x - bb.min.x) * (p.scale || 1);
    const mesh = new THREE.Mesh(geo, pbr(p.material || p.name, p.spec || { color: "#cccccc" }, !!geo.attributes.color));
    mesh.name = p.name; mesh.scale.setScalar(p.scale || 1); mesh.position.set(x - bb.min.x * (p.scale || 1), 0, 0);
    x += w + 0.6; root.add(mesh);
  }
  return root;
}

export function exportGLB(object) {
  return new Promise((res, rej) => new GLTFExporter().parse(object, res, rej, { binary: true, onlyVisible: true, maxTextureSize: 2048 }));
}
export function download(buffer, filename) {
  const url = URL.createObjectURL(new Blob([buffer], { type: "model/gltf-binary" }));
  const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export function toBase64(buffer) {
  const b = new Uint8Array(buffer); let s = ""; const C = 0x8000;
  for (let i = 0; i < b.length; i += C) s += String.fromCharCode.apply(null, b.subarray(i, i + C));
  return btoa(s);
}
