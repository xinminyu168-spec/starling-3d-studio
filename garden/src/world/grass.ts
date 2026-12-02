// GPU 草地：每块一组草簇实例。实例位置固定（按最大密度预生成），
// 可见性与长度在顶点着色器里读绘制层 → 画草不需要重建实例，草会随渐变「长出来」。
import * as THREE from 'three';
import { CHUNK, COLORS, GRASS_RADIUS, Quality } from '../core/config';
import { chunkKey, chunkCoord, ChunkKey } from '../core/chunk';
import { mulberry32, hashInts } from '../core/noise';
import { U } from '../render/uniforms';
import type { TerrainManager, TerrainChunk } from './terrain';
import type { LayerStore } from './layers';

function clumpGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const BL = 5;
  const SEG = 3;
  const rnd = mulberry32(42);
  for (let b = 0; b < BL; b++) {
    const a = (b / BL) * Math.PI * 2 + rnd() * 0.8;
    const off = b === 0 ? 0 : 0.06 + rnd() * 0.1;
    const bx = Math.cos(a) * off, bz = Math.sin(a) * off;
    const lean = 0.12 + rnd() * 0.2;
    const ld = rnd() * Math.PI * 2;
    const h = 0.42 + rnd() * 0.22;
    const w = 0.06 + rnd() * 0.025;
    const facing = rnd() * Math.PI;
    const fx = Math.cos(facing), fz = Math.sin(facing);
    const base = pos.length / 3;
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG;
      const ww = w * (1 - t * 0.85);
      const cx = bx + Math.cos(ld) * lean * t * t;
      const cz = bz + Math.sin(ld) * lean * t * t;
      const y = h * t;
      pos.push(cx - fx * ww, y, cz - fz * ww, cx + fx * ww, y, cz + fz * ww);
      uv.push(0, t, 1, t);
      nor.push(0, 1, 0, 0, 1, 0);
    }
    for (let s = 0; s < SEG; s++) {
      const a0 = base + s * 2;
      idx.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function makeGrassMaterial(layerTex: THREE.DataTexture, origin: THREE.Vector2): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, side: THREE.DoubleSide });
  const uLayer = { value: layerTex };
  const uOrigin = { value: origin };
  mat.userData.uLayer = uLayer;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uLayer, uOrigin,
      uTime: U.uTime, uWindDir: U.uWindDir, uWindStrength: U.uWindStrength,
      uFocus: U.uFocus, uGrassRadius: U.uGrassRadius,
      uGlowColor: U.uGlowColor, uGlowStrength: U.uGlowStrength,
      uRoot: { value: new THREE.Color(COLORS.bladeRoot) },
      uTip: { value: new THREE.Color(COLORS.bladeTip) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uLayer; uniform vec2 uOrigin; uniform float uTime; uniform vec2 uWindDir; uniform float uWindStrength;
uniform vec3 uFocus; uniform float uGrassRadius;
attribute vec2 aRand;
varying float vH; varying float vTint; varying float vGlow;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vec3 ip = instanceMatrix[3].xyz;
vec4 L = texture2D(uLayer, ip.xz / ${CHUNK.toFixed(1)});
float vis = smoothstep(aRand.x, aRand.x + 0.12, L.g) * (1.0 - smoothstep(0.3, 0.6, L.r));
vec2 wpos = ip.xz + uOrigin;
float fd = length(wpos - uFocus.xz);
vis *= 1.0 - smoothstep(uGrassRadius * 0.75, uGrassRadius, fd);
float len = mix(0.35, 2.4, L.a) * (0.75 + 0.5 * aRand.y);
float k = vis * len;
transformed.y *= k;
transformed.xz *= mix(0.6, 1.0, vis) * (0.8 + 0.4 * L.a);
float t = uv.y;
float ph = dot(wpos, vec2(0.21, 0.17));
float gust = 0.55 + 0.45 * sin(uTime * 0.6 + wpos.x * 0.04 + wpos.y * 0.03);
float sw = (sin(uTime * 2.1 + ph) * 0.5 + sin(uTime * 3.3 + ph * 1.9) * 0.2 + 0.45) * gust * uWindStrength;
vec2 wd = uWindDir * sw * 0.55 * t * t * k;
vec3 ax = normalize(instanceMatrix[0].xyz);
vec3 az = normalize(instanceMatrix[2].xyz);
transformed.x += dot(vec3(wd.x, 0.0, wd.y), ax);
transformed.z += dot(vec3(wd.x, 0.0, wd.y), az);
transformed.y -= length(wd) * 0.35 * t;
vH = t; vTint = aRand.y; vGlow = L.b;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uRoot; uniform vec3 uTip; uniform vec3 uGlowColor; uniform float uGlowStrength;
varying float vH; varying float vTint; varying float vGlow;`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
normal = normalize( vNormal );`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec3 gc = mix(uRoot, uTip, smoothstep(0.0, 1.0, vH));
gc *= 0.85 + vTint * 0.3;
diffuseColor.rgb *= gc;
diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(0.0, 0.5, vH));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += uGlowColor * vGlow * vGlow * uGlowStrength * (0.35 + 0.65 * vH);`);
  };
  mat.customProgramCacheKey = () => 'grass-v1';
  return mat;
}

interface GrassChunk {
  key: ChunkKey;
  cx: number;
  cz: number;
  mesh: THREE.InstancedMesh;
  material: THREE.MeshStandardMaterial;
}

export class GrassManager {
  group = new THREE.Group();
  private chunks = new Map<ChunkKey, GrassChunk>();
  private geo = clumpGeometry();
  private perChunk: number;
  private pendingRebuild = new Set<ChunkKey>();

  constructor(private terrain: TerrainManager, private layers: LayerStore, private seed: number, quality: Quality) {
    this.group.name = 'grass';
    this.perChunk = quality === 'high' ? 9000 : 2600;
    U.uGrassRadius.value = (GRASS_RADIUS + 0.6) * CHUNK;
  }

  setQuality(q: Quality) {
    const n = q === 'high' ? 9000 : 2600;
    if (n === this.perChunk) return;
    this.perChunk = n;
    for (const c of [...this.chunks.values()]) { this.drop(c); }
  }

  /** 按焦点更新草块：中心 3x3 全密度，外圈降密度。 */
  update(fx: number, fz: number, budget: number) {
    const cx = chunkCoord(fx), cz = chunkCoord(fz);
    for (const c of [...this.chunks.values()]) {
      const d = Math.max(Math.abs(c.cx - cx), Math.abs(c.cz - cz));
      if (d > GRASS_RADIUS + 1) this.drop(c);
      else c.mesh.count = this.countFor(d);
    }
    let n = 0;
    for (let r = 0; r <= GRASS_RADIUS && n < budget; r++) {
      for (let dz = -r; dz <= r && n < budget; dz++) {
        for (let dx = -r; dx <= r && n < budget; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const k = chunkKey(cx + dx, cz + dz);
          if (this.chunks.has(k)) continue;
          const t = this.terrain.chunks.get(k);
          if (!t) continue;
          this.build(t, r);
          n++;
        }
      }
    }
    for (const k of this.pendingRebuild) {
      if (n >= budget + 1) break;
      this.pendingRebuild.delete(k);
      const c = this.chunks.get(k);
      const t = this.terrain.chunks.get(k);
      if (c && t) { this.fill(c, t); n++; }
    }
  }

  private countFor(ring: number): number {
    return ring <= 1 ? this.perChunk : Math.floor(this.perChunk * 0.3);
  }

  private build(t: TerrainChunk, ring: number) {
    const layer = this.layers.get(t.cx, t.cz);
    const material = makeGrassMaterial(layer.tex, new THREE.Vector2(t.cx * CHUNK, t.cz * CHUNK));
    const mesh = new THREE.InstancedMesh(this.geo, material, this.perChunk);
    mesh.position.set(t.cx * CHUNK, 0, t.cz * CHUNK);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.name = 'grass:' + t.key;
    const c: GrassChunk = { key: t.key, cx: t.cx, cz: t.cz, mesh, material };
    this.fill(c, t);
    mesh.count = this.countFor(ring);
    this.chunks.set(t.key, c);
    this.group.add(mesh);
  }

  /** 地形变化（池塘下挖）后重新贴地。 */
  markDirty(key: ChunkKey) {
    if (this.chunks.has(key)) this.pendingRebuild.add(key);
  }

  /** 绘制层纹理对象替换后（撤销/读档）重新绑定。 */
  rebind(key: ChunkKey) {
    const c = this.chunks.get(key);
    if (!c) return;
    const layer = this.layers.get(c.cx, c.cz);
    c.material.userData.uLayer.value = layer.tex;
  }

  private fill(c: GrassChunk, t: TerrainChunk) {
    const N = this.perChunk;
    const rnd = mulberry32(hashInts(this.seed, t.cx, t.cz, 9));
    // 分层抖动采样，再打乱顺序 → 前 n 个实例也是均匀分布（用于远处降密度）
    const side = Math.ceil(Math.sqrt(N));
    const cell = CHUNK / side;
    const order = new Uint32Array(side * side);
    for (let i = 0; i < order.length; i++) order[i] = i;
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const axis = new THREE.Vector3(0, 1, 0);
    const rand = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const o = order[i];
      const gx = o % side, gz = Math.floor(o / side);
      const lx = (gx + rnd()) * cell, lz = (gz + rnd()) * cell;
      const y = this.terrain.meshHeight(t.cx * CHUNK + lx, t.cz * CHUNK + lz);
      q.setFromAxisAngle(axis, rnd() * Math.PI * 2);
      const sc = 0.8 + rnd() * 0.5;
      s.set(sc, 1, sc);
      p.set(lx, y - 0.03, lz);
      m.compose(p, q, s);
      c.mesh.setMatrixAt(i, m);
      rand[i * 2] = rnd() * 0.85 + 0.02;
      rand[i * 2 + 1] = rnd();
    }
    // 每块使用独立几何副本以携带自己的 aRand 属性
    const old = c.mesh.geometry;
    const g = this.geo.clone();
    g.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 2));
    c.mesh.geometry = g;
    if (old !== this.geo) old.dispose();
    c.mesh.instanceMatrix.needsUpdate = true;
  }

  private drop(c: GrassChunk) {
    this.group.remove(c.mesh);
    c.mesh.geometry.dispose();
    c.material.dispose();
    c.mesh.dispose();
    this.chunks.delete(c.key);
    this.pendingRebuild.delete(c.key);
  }

  dispose() {
    for (const c of [...this.chunks.values()]) this.drop(c);
  }

  get instanceCount() {
    let n = 0;
    for (const c of this.chunks.values()) n += c.mesh.count;
    return n;
  }
}
