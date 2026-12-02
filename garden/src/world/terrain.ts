// 分块地形：按镜头焦点流式加载/卸载；读取绘制层做泥土、草地底色与萤火虫暖光。
import * as THREE from 'three';
import { CHUNK, TERRAIN_SEG, LAYER_RES, LOAD_RADIUS, COLORS } from '../core/config';
import { chunkKey, chunksAround, chunksInRect, ChunkKey, chunkCoord } from '../core/chunk';
import { smoothstep, clamp } from '../core/noise';
import { World } from './world';
import { LayerStore, Layer } from './layers';
import { U } from '../render/uniforms';

const VN = TERRAIN_SEG + 1;
const STEP = CHUNK / TERRAIN_SEG;

const cGrass = new THREE.Color(COLORS.soil);
const cGrass2 = new THREE.Color(0x5f9441);
const cRock = new THREE.Color(COLORS.rock);
const cRockDark = new THREE.Color(COLORS.rockDark);
const cCliff = new THREE.Color(0x7d7a3e);
const tmpC = new THREE.Color();
const cBank = new THREE.Color(0x56804a);

export class TerrainChunk {
  mesh: THREE.Mesh;
  heights = new Float32Array(VN * VN);
  material: THREE.MeshStandardMaterial;

  constructor(public cx: number, public cz: number, public key: ChunkKey, geo: THREE.BufferGeometry, layer: Layer) {
    this.material = makeTerrainMaterial(layer);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.set(cx * CHUNK, 0, cz * CHUNK);
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
    this.mesh.name = 'terrain:' + key;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

function makeTerrainMaterial(layer: Layer): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const uLayer = { value: layer.tex };
  mat.userData.uLayer = uLayer;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLayer = uLayer;
    shader.uniforms.uDirt = { value: new THREE.Color(COLORS.dirt) };
    shader.uniforms.uGlowColor = U.uGlowColor;
    shader.uniforms.uGlowStrength = U.uGlowStrength;
    shader.uniforms.uTime = U.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec2 vLUv; varying vec3 vWPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vLUv = position.xz / ${CHUNK.toFixed(1)};
vWPos = (modelMatrix * vec4(position, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uLayer; uniform vec3 uDirt; uniform vec3 uGlowColor; uniform float uGlowStrength; uniform float uTime;
varying vec2 vLUv; varying vec3 vWPos;
float tHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(tHash(i), tHash(i+vec2(1,0)), f.x), mix(tHash(i+vec2(0,1)), tHash(i+vec2(1,1)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// 用噪声扰动采样坐标，让小径等边缘自然、不显像素格
vec2 warp = vec2(tNoise(vWPos.xz * 1.7), tNoise(vWPos.xz * 1.7 + 17.3)) - 0.5;
vec4 L = texture2D(uLayer, vLUv + warp * (1.6 / ${LAYER_RES.toFixed(1)}));
float rocky = smoothstep(0.25, 0.6, vColor.a);
// 草密度：密处更深更饱和，稀处偏土绿
diffuseColor.rgb *= mix(0.82, 1.0, L.g * (1.0 - rocky));
float grain = tNoise(vWPos.xz * 2.2) * 0.6 + tNoise(vWPos.xz * 7.0) * 0.4;
vec3 dirt = uDirt * (0.88 + 0.18 * grain);
float dm = smoothstep(0.2, 0.5, L.r + (tNoise(vWPos.xz * 4.0) - 0.5) * 0.12) * (1.0 - rocky * 0.7);
diffuseColor.rgb = mix(diffuseColor.rgb, dirt, dm);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += uGlowColor * L.b * L.b * uGlowStrength * 0.55;`);
  };
  mat.customProgramCacheKey = () => 'terrain-v1';
  return mat;
}

export class TerrainManager {
  chunks = new Map<ChunkKey, TerrainChunk>();
  group = new THREE.Group();
  private queue: Array<[number, number]> = [];
  private dirty = new Set<ChunkKey>();
  private index: THREE.BufferAttribute;
  private lastCenter = '';
  onChunkLoaded: ((c: TerrainChunk) => void) | null = null;
  onChunkUnloaded: ((c: TerrainChunk) => void) | null = null;
  onChunkRebuilt: ((c: TerrainChunk) => void) | null = null;

  constructor(private world: World, private layers: LayerStore) {
    this.group.name = 'terrain';
    const idx: number[] = [];
    for (let j = 0; j < TERRAIN_SEG; j++) {
      for (let i = 0; i < TERRAIN_SEG; i++) {
        const a = j * VN + i, b = a + 1, c = a + VN, d = c + 1;
        // 交替对角线，减少规则的锯齿感
        if ((i + j) % 2 === 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, c, d, a, d, b);
      }
    }
    this.index = new THREE.BufferAttribute(new Uint32Array(idx), 1);
  }

  /** 根据焦点更新需要的块。每帧最多构建 budget 块。 */
  update(fx: number, fz: number, budget: number): void {
    const cx = chunkCoord(fx), cz = chunkCoord(fz);
    const ck = chunkKey(cx, cz);
    if (ck !== this.lastCenter) {
      this.lastCenter = ck;
      const want = chunksAround(cx, cz, LOAD_RADIUS);
      const wantSet = new Set(want.map(([x, z]) => chunkKey(x, z)));
      for (const [k, c] of this.chunks) {
        // 留一圈滞后，避免来回抖动时反复加载
        if (!wantSet.has(k) && Math.max(Math.abs(c.cx - cx), Math.abs(c.cz - cz)) > LOAD_RADIUS + 1) {
          this.unload(c);
        }
      }
      this.queue = want.filter(([x, z]) => !this.chunks.has(chunkKey(x, z)));
    }
    let n = 0;
    while (n < budget && this.queue.length) {
      const [x, z] = this.queue.shift()!;
      if (this.chunks.has(chunkKey(x, z))) continue;
      this.load(x, z);
      n++;
    }
    // 重建被修改（池塘下挖）的块
    for (const k of this.dirty) {
      if (n >= budget + 2) break;
      this.dirty.delete(k);
      const c = this.chunks.get(k);
      if (c) { this.rebuild(c); n++; }
    }
  }

  get pending(): number { return this.queue.length + this.dirty.size; }

  private load(cx: number, cz: number) {
    const k = chunkKey(cx, cz);
    const layer = this.layers.get(cx, cz);
    this.layers.markLoaded(k, true);
    const geo = new THREE.BufferGeometry();
    const c = new TerrainChunk(cx, cz, k, geo, layer);
    this.fillGeometry(c);
    this.chunks.set(k, c);
    this.group.add(c.mesh);
    this.onChunkLoaded?.(c);
  }

  private unload(c: TerrainChunk) {
    this.group.remove(c.mesh);
    this.chunks.delete(c.key);
    this.onChunkUnloaded?.(c);
    c.dispose();
    this.layers.markLoaded(c.key, false);
  }

  private rebuild(c: TerrainChunk) {
    this.fillGeometry(c);
    this.onChunkRebuilt?.(c);
  }

  /** 标记世界矩形内的块需要重建。 */
  invalidateRect(minX: number, minZ: number, maxX: number, maxZ: number): void {
    for (const [cx, cz] of chunksInRect(minX - STEP, minZ - STEP, maxX + STEP, maxZ + STEP)) {
      const k = chunkKey(cx, cz);
      if (this.chunks.has(k)) this.dirty.add(k);
    }
  }

  /** 立即重建所有脏块（撤销等需要即时一致时）。 */
  flushDirty(): void {
    for (const k of this.dirty) {
      const c = this.chunks.get(k);
      if (c) this.rebuild(c);
    }
    this.dirty.clear();
  }

  private fillGeometry(c: TerrainChunk) {
    const w = this.world;
    const ox = c.cx * CHUNK, oz = c.cz * CHUNK;
    // 带一圈边界的高度网格，用于法线
    const BN = VN + 2;
    const hb = new Float32Array(BN * BN);
    for (let j = 0; j < BN; j++) {
      for (let i = 0; i < BN; i++) {
        hb[j * BN + i] = w.heightAt(ox + (i - 1) * STEP, oz + (j - 1) * STEP);
      }
    }
    const pos = new Float32Array(VN * VN * 3);
    const nor = new Float32Array(VN * VN * 3);
    const col = new Float32Array(VN * VN * 4);
    const n = new THREE.Vector3();
    for (let j = 0; j < VN; j++) {
      for (let i = 0; i < VN; i++) {
        const k = j * VN + i;
        const h = hb[(j + 1) * BN + (i + 1)];
        c.heights[k] = h;
        pos[k * 3] = i * STEP;
        pos[k * 3 + 1] = h;
        pos[k * 3 + 2] = j * STEP;
        const hl = hb[(j + 1) * BN + i], hr = hb[(j + 1) * BN + i + 2];
        const hd = hb[j * BN + i + 1], hu = hb[(j + 2) * BN + i + 1];
        n.set(hl - hr, 2 * STEP, hd - hu).normalize();
        const wx = ox + i * STEP, wz = oz + j * STEP;
        nor[k * 3] = n.x; nor[k * 3 + 1] = n.y; nor[k * 3 + 2] = n.z;
        // 颜色：平地草、陡坡紫岩、过渡处土层
        const slope = 1 - n.y;
        // 池塘岸边是湿润的深色泥土，而不是紫色岩壁
        const pm = w.ponds.length ? w.pondAt(wx, wz).mask : 0;
        const rocky = smoothstep(0.16, 0.32, slope) * (1 - smoothstep(0.0, 0.08, pm));
        const v = w.n3.noise(wx / 14, wz / 14) * 0.5 + 0.5;
        tmpC.copy(cGrass).lerp(cGrass2, v * 0.6);
        const band = smoothstep(0.08, 0.18, slope) * (1 - rocky);
        tmpC.lerp(cCliff, band * 0.12);
        const rv = w.n2.noise(wx / 5, wz / 5 + h * 0.4) * 0.5 + 0.5;
        const rockC = cRockDark.clone().lerp(cRock, clamp(rv * 1.2, 0, 1));
        tmpC.lerp(rockC, rocky);
        if (pm > 0.01) tmpC.lerp(cBank, smoothstep(0.02, 0.4, pm) * 0.7);
        col[k * 4] = tmpC.r; col[k * 4 + 1] = tmpC.g; col[k * 4 + 2] = tmpC.b; col[k * 4 + 3] = rocky;
      }
    }
    const g = c.mesh.geometry as THREE.BufferGeometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    g.computeBoundingBox();
  }

  /** 网格插值高度（若块已加载），否则回退到世界函数。 */
  meshHeight(x: number, z: number): number {
    const cx = chunkCoord(x), cz = chunkCoord(z);
    const c = this.chunks.get(chunkKey(cx, cz));
    if (!c) return this.world.heightAt(x, z);
    const fx = (x - cx * CHUNK) / STEP, fz = (z - cz * CHUNK) / STEP;
    const i = Math.min(TERRAIN_SEG - 1, Math.floor(fx)), j = Math.min(TERRAIN_SEG - 1, Math.floor(fz));
    const tx = fx - i, tz = fz - j;
    const H = c.heights;
    const a = H[j * VN + i], b = H[j * VN + i + 1], c0 = H[(j + 1) * VN + i], d = H[(j + 1) * VN + i + 1];
    return (a + (b - a) * tx) * (1 - tz) + (c0 + (d - c0) * tx) * tz;
  }

  dispose() {
    for (const c of this.chunks.values()) { this.group.remove(c.mesh); c.dispose(); }
    this.chunks.clear();
    this.lastCenter = '';
    this.queue = [];
    this.dirty.clear();
  }
}

/** 程序化生成某块的绘制层（泥土小径、草密度、草长）。 */
export function makeLayerGenerator(world: World) {
  const TEX = CHUNK / LAYER_RES;
  return (cx: number, cz: number): Uint8Array => {
    const d = new Uint8Array(LAYER_RES * LAYER_RES * 4);
    const ox = cx * CHUNK, oz = cz * CHUNK;
    // 粗网格算坡度（每 4 纹素一次）
    const G = LAYER_RES / 4 + 1;
    const slope = new Float32Array(G * G);
    for (let j = 0; j < G; j++) {
      for (let i = 0; i < G; i++) {
        const x = ox + i * 4 * TEX, z = oz + j * 4 * TEX;
        const e = 0.75;
        const dx = world.baseHeight(x + e, z) - world.baseHeight(x - e, z);
        const dz = world.baseHeight(x, z + e) - world.baseHeight(x, z - e);
        slope[j * G + i] = Math.hypot(dx, dz) / (2 * e);
      }
    }
    for (let j = 0; j < LAYER_RES; j++) {
      for (let i = 0; i < LAYER_RES; i++) {
        const x = ox + (i + 0.5) * TEX, z = oz + (j + 0.5) * TEX;
        const gi = Math.min(G - 1, Math.round(i / 4)), gj = Math.min(G - 1, Math.round(j / 4));
        const s = slope[gj * G + gi];
        const k = (j * LAYER_RES + i) * 4;
        const dirt = world.pathDirt(x, z);
        const meadow = world.n2.fbm(x / 36, z / 36, 3) * 0.5 + 0.5;
        let grass = clamp(0.35 + meadow * 0.9, 0, 1) * (1 - smoothstep(0.45, 0.75, s));
        grass *= 1 - smoothstep(0.25, 0.7, dirt);
        const pond = world.pondAt(x, z).mask;
        grass *= 1 - smoothstep(0.1, 0.4, pond);
        const len = clamp(0.35 + world.n3.fbm(x / 22, z / 22, 2) * 0.45 + meadow * 0.2, 0.1, 1);
        d[k] = Math.round(dirt * 255);
        d[k + 1] = Math.round(grass * 255);
        d[k + 2] = 0;
        d[k + 3] = Math.round(len * 255);
      }
    }
    return d;
  };
}
