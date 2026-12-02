// 程序化资产几何：树、灌木、石头、花。全部低多边形、风格化。
// 资产登记在 ASSETS 中，第二版建造模式与 GLB 导入沿用同一注册表。
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, Simplex2 } from '../core/noise';
import { CardBuilder, frondTexture, leafClusterTexture } from './foliage';

export type PartMat = 'trunk' | 'frond' | 'leaf' | 'stone' | 'petal' | 'center' | 'stem' | 'lupine';

export interface PartDef {
  geo: THREE.BufferGeometry;
  mat: PartMat;
  /** 是否使用实例颜色（叶色、花色、石色） */
  tinted: boolean;
  castShadow: boolean;
  /** 风摆幅度与参考高度 */
  sway: number;
  height: number;
}

export interface AssetDef {
  id: string;
  parts: PartDef[];
}

function jitter(g: THREE.BufferGeometry, amt: number, seed: number): THREE.BufferGeometry {
  const merged = mergeVertices(g.deleteAttribute('normal').deleteAttribute('uv') as THREE.BufferGeometry, 1e-4);
  const p = merged.attributes.position as THREE.BufferAttribute;
  const rnd = mulberry32(seed);
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, p.getX(i) + (rnd() - 0.5) * amt, p.getY(i) + (rnd() - 0.5) * amt, p.getZ(i) + (rnd() - 0.5) * amt);
  }
  const ni = merged.toNonIndexed();
  ni.computeVertexNormals();
  return ni;
}

function prep(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = g.index ? g.toNonIndexed() : g;
  if (ni.attributes.uv) ni.deleteAttribute('uv');
  ni.computeVertexNormals();
  return ni;
}

function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n.attributes.uv) n.deleteAttribute('uv');
    if (!n.attributes.normal) n.computeVertexNormals();
    return n;
  });
  const m = mergeGeometries(prepared, false)!;
  return m;
}

// ---------- 树 ----------
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** 松树冠：一层层下垂的蕨叶枝 + 内部深色锥体。fullness 0..2 */
function pineCrown(fullness: number, seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const b = new CardBuilder();
  const tiers = 6 + fullness * 2;
  const top = 5.4;
  const bottom = 1.3;
  const center = V(0, 3.2, 0);
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1);
    const y = bottom + k * (top - bottom - 0.6);
    const R = (1 - k) * 2.0 + 0.45;
    const K = 7 + fullness * 2 - Math.floor(k * 3);
    const off = rnd() * Math.PI * 2;
    for (let i = 0; i < K; i++) {
      const a = off + (i / K) * Math.PI * 2 + (rnd() - 0.5) * 0.3;
      const dir = V(Math.cos(a), 0.12 + rnd() * 0.12, Math.sin(a)).normalize();
      b.frond(V(Math.cos(a) * 0.12, y, Math.sin(a) * 0.12), dir, R * (0.85 + rnd() * 0.3), R * 0.62, 0.35 + R * 0.25, center, 0.6, 1.2);
    }
  }
  // 顶梢
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rnd();
    b.frond(V(0, top - 0.9, 0), V(Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35).normalize(), 1.1, 0.5, 0.05, center, 0.9, 1.2);
  }
  const core = new THREE.ConeGeometry(1.15, top - bottom - 0.3, 7, 1, true);
  core.translate(0, (top + bottom) / 2 - 0.2, 0);
  b.solid(core, 0.42, center);
  return b.build();
}

/** 阔叶树冠：若干叶团，每团由朝外的叶簇卡片组成；法线取球面方向使光照柔和。 */
function broadCrown(fullness: number, seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const b = new CardBuilder();
  const blobs = 4 + fullness * 2;
  const crownC = V(0, 3.3, 0);
  for (let i = 0; i < blobs; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = i === 0 ? 0 : 0.55 + rnd() * 0.6;
    const c = V(Math.cos(a) * rr, 2.7 + rnd() * 1.2 + (i === 0 ? 0.5 : 0), Math.sin(a) * rr);
    const r = 0.8 + rnd() * 0.35 + fullness * 0.08;
    const n = 16 + fullness * 6;
    for (let k = 0; k < n; k++) {
      // 球面上近似均匀分布
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const d = V(s * Math.cos(th), u * 0.9 + 0.1, s * Math.sin(th)).normalize();
      const p = c.clone().addScaledVector(d, r * (0.75 + rnd() * 0.3));
      const sn = p.clone().sub(crownC).normalize();
      const shade = 0.72 + Math.max(0, d.y) * 0.4 + rnd() * 0.12;
      b.card(p, d.clone().lerp(V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5), 0.35), r * (0.95 + rnd() * 0.4), rnd() * 6.28, shade, sn);
    }
    const ico = new THREE.IcosahedronGeometry(r * 0.78, 1);
    ico.translate(c.x, c.y, c.z);
    b.solid(ico, 0.45, crownC);
  }
  return b.build();
}

function trunk(height: number, r: number, seed: number, branches: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const t = new THREE.CylinderGeometry(r * 0.6, r, height, 6, 2);
  t.translate(0, height / 2, 0);
  parts.push(jitter(t, 0.04, seed));
  if (branches) {
    const rnd = mulberry32(seed);
    for (let i = 0; i < 2; i++) {
      const b = new THREE.CylinderGeometry(r * 0.25, r * 0.4, 1.1, 5);
      b.translate(0, 0.55, 0);
      b.rotateZ((i ? -1 : 1) * (0.7 + rnd() * 0.3));
      b.rotateY(rnd() * Math.PI);
      b.translate(0, height * (0.55 + i * 0.15), 0);
      parts.push(prep(b));
    }
  }
  return merge(parts);
}

// ---------- 灌木 ----------
function bushGeo(seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const b = new CardBuilder();
  const center = V(0, 0.4, 0);
  for (let i = 0; i < 4; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = i === 0 ? 0 : 0.3 + rnd() * 0.3;
    const c = V(Math.cos(a) * rr, 0.42 + rnd() * 0.2, Math.sin(a) * rr);
    const r = 0.42 + rnd() * 0.18;
    for (let k = 0; k < 12; k++) {
      const u = rnd() * 1.6 - 0.6, th = rnd() * Math.PI * 2;
      const s = Math.sqrt(1 - Math.min(1, u * u));
      const d = V(s * Math.cos(th), u, s * Math.sin(th)).normalize();
      const p = c.clone().addScaledVector(d, r * 0.85);
      b.card(p, d, r * 1.25, rnd() * 6.28, 0.7 + Math.max(0, d.y) * 0.45, p.clone().sub(center).normalize());
    }
    const ico = new THREE.IcosahedronGeometry(r * 0.75, 1);
    ico.translate(c.x, c.y, c.z);
    b.solid(ico, 0.38, center);
  }
  return b.build();
}

// ---------- 石头 ----------
/** 圆润卵石：低频噪声变形的细分二十面体，平滑法线。 */
function stoneGeo(seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const n = new Simplex2(seed);
  const g = mergeVertices(new THREE.IcosahedronGeometry(0.5, 3).deleteAttribute('normal').deleteAttribute('uv') as THREE.BufferGeometry);
  const p = g.attributes.position as THREE.BufferAttribute;
  const sx = 1 + rnd() * 0.4, sy = 0.55 + rnd() * 0.2, sz = 0.85 + rnd() * 0.3;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i));
    const k = 1 + n.noise(v.x * 2.2 + 3, v.z * 2.2 + v.y * 1.7) * 0.13 + n.noise(v.x * 5, v.y * 5 + v.z * 3) * 0.035;
    v.multiplyScalar(k);
    // 底部压平，更像落在地上的石头
    if (v.y < -0.15) v.y = -0.15 + (v.y + 0.15) * 0.3;
    p.setXYZ(i, v.x * sx, v.y * sy + 0.1, v.z * sz);
  }
  g.computeVertexNormals();
  return g;
}

// ---------- 花 ----------
function daisyHead(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const N = 9;
  for (let i = 0; i < N; i++) {
    const p = new THREE.PlaneGeometry(0.075, 0.2, 1, 2);
    // 花瓣微微上翘
    const pos = p.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      const y = pos.getY(v) + 0.1; // 0..0.2
      pos.setXYZ(v, pos.getX(v), y, y * y * 1.4);
    }
    p.rotateX(-Math.PI / 2);
    p.translate(0, 0, 0);
    p.rotateY((i / N) * Math.PI * 2);
    parts.push(p);
  }
  const m = merge(parts);
  // 让花瓣法线朝上，夜里也明亮
  const n = m.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  m.translate(0, 0.42, 0);
  return m;
}

function daisyCenter(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.055, 6, 4);
  g.scale(1, 0.6, 1);
  g.translate(0, 0.43, 0);
  return prep(g);
}

function stemGeo(h: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const s = new THREE.CylinderGeometry(0.012, 0.018, h, 4);
  s.translate(0, h / 2, 0);
  parts.push(prep(s));
  const leaf = new THREE.PlaneGeometry(0.06, 0.18);
  leaf.translate(0, 0.09, 0);
  leaf.rotateZ(0.7);
  leaf.translate(0, h * 0.25, 0);
  parts.push(prep(leaf));
  return merge(parts);
}

function lupineSpike(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const r = 0.07 * (1 - i / 11);
    const s = new THREE.IcosahedronGeometry(r, 0);
    const a = i * 2.4;
    s.translate(Math.cos(a) * 0.04, 0.45 + i * 0.06, Math.sin(a) * 0.04);
    parts.push(prep(s));
  }
  return merge(parts);
}

// ---------- 注册表 ----------
export const ASSETS = new Map<string, AssetDef>();

function reg(id: string, parts: PartDef[]) {
  ASSETS.set(id, { id, parts });
}

export function buildAssets(): void {
  if (ASSETS.size) return;
  for (let f = 0; f < 3; f++) {
    reg(`pine${f}`, [
      { geo: trunk(1.8, 0.22, 11 + f, false), mat: 'trunk', tinted: false, castShadow: true, sway: 0.05, height: 2 },
      { geo: pineCrown(f, 101 + f), mat: 'frond', tinted: true, castShadow: true, sway: 0.18, height: 5 },
    ]);
    reg(`broad${f}`, [
      { geo: trunk(2.6, 0.2, 21 + f, true), mat: 'trunk', tinted: false, castShadow: true, sway: 0.05, height: 3 },
      { geo: broadCrown(f, 201 + f), mat: 'leaf', tinted: true, castShadow: true, sway: 0.22, height: 4 },
    ]);
  }
  for (let v = 0; v < 2; v++) {
    reg(`bush${v}`, [{ geo: bushGeo(301 + v), mat: 'leaf', tinted: true, castShadow: true, sway: 0.08, height: 1 }]);
  }
  for (let v = 0; v < 4; v++) {
    reg(`stone${v}`, [{ geo: stoneGeo(401 + v), mat: 'stone', tinted: true, castShadow: true, sway: 0, height: 1 }]);
  }
  reg('daisy', [
    { geo: stemGeo(0.42), mat: 'stem', tinted: false, castShadow: false, sway: 0.08, height: 0.45 },
    { geo: daisyHead(), mat: 'petal', tinted: true, castShadow: false, sway: 0.08, height: 0.45 },
    { geo: daisyCenter(), mat: 'center', tinted: false, castShadow: false, sway: 0.08, height: 0.45 },
  ]);
  reg('lupine', [
    { geo: stemGeo(0.55), mat: 'stem', tinted: false, castShadow: false, sway: 0.1, height: 0.9 },
    { geo: lupineSpike(), mat: 'lupine', tinted: true, castShadow: false, sway: 0.1, height: 0.9 },
  ]);
}

let frondTex: THREE.Texture | null = null;
let leafTex: THREE.Texture | null = null;

export function foliageTexture(kind: 'frond' | 'leaf'): THREE.Texture {
  if (kind === 'frond') return (frondTex ||= frondTexture());
  return (leafTex ||= leafClusterTexture());
}

export function makePartMaterial(kind: PartMat): THREE.MeshStandardMaterial {
  switch (kind) {
    case 'trunk': return new THREE.MeshStandardMaterial({ color: 0x7d4a3a, roughness: 0.9, flatShading: true });
    case 'frond':
    case 'leaf':
      return new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.85, map: foliageTexture(kind), alphaTest: 0.42,
        side: THREE.DoubleSide, vertexColors: true, emissive: 0x16240f,
      });
    case 'stone': return new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, emissive: 0x1a1626 });
    case 'petal': return new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, side: THREE.DoubleSide, emissive: 0x222222 });
    case 'center': return new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6, emissive: 0x332200 });
    case 'stem': return new THREE.MeshStandardMaterial({ color: 0x3f7a35, roughness: 0.9, side: THREE.DoubleSide });
    case 'lupine': return new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, flatShading: true, emissive: 0x110022 });
  }
}
