// 每块的绘制层：R=泥土 G=草密度 B=萤火虫暖光 A=草长度。CPU 上保存目标值，
// 显示值逐帧向目标渐变（草「长出来」、泥土淡入），然后上传为 DataTexture。
import * as THREE from 'three';
import { CHUNK, LAYER_RES } from '../core/config';
import { chunkKey, chunksInRect, ChunkKey } from '../core/chunk';
import { smoothstep } from '../core/noise';

export const CH = { DIRT: 0, GRASS: 1, GLOW: 2, LEN: 3 } as const;
const TEXEL = CHUNK / LAYER_RES;

export class Layer {
  data: Uint8Array;
  disp: Uint8Array;
  tex: THREE.DataTexture;
  edited = false;
  animating = false;

  constructor(public key: ChunkKey, public cx: number, public cz: number, data: Uint8Array) {
    this.data = data;
    this.disp = data.slice();
    this.tex = new THREE.DataTexture(this.disp, LAYER_RES, LAYER_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.tex.needsUpdate = true;
  }

  /** 显示值向目标渐变。返回是否仍在变化。 */
  step(rate: number): boolean {
    const d = this.data, s = this.disp;
    let moving = false;
    for (let i = 0; i < d.length; i++) {
      const a = s[i], b = d[i];
      if (a === b) continue;
      const delta = b - a;
      const stepv = Math.sign(delta) * Math.max(1, Math.ceil(Math.abs(delta) * rate));
      s[i] = Math.abs(stepv) >= Math.abs(delta) ? b : a + stepv;
      moving = true;
    }
    if (moving) this.tex.needsUpdate = true;
    return moving;
  }

  snap(): void {
    this.disp.set(this.data);
    this.tex.needsUpdate = true;
  }
}

export type LayerGen = (cx: number, cz: number) => Uint8Array;

export interface LayerTouchListener { (layer: Layer): void }

export class LayerStore {
  map = new Map<ChunkKey, Layer>();
  onTouch: LayerTouchListener | null = null;
  private loaded = new Set<ChunkKey>();

  constructor(private gen: LayerGen) {}

  get(cx: number, cz: number): Layer {
    const k = chunkKey(cx, cz);
    let l = this.map.get(k);
    if (!l) {
      l = new Layer(k, cx, cz, this.gen(cx, cz));
      this.map.set(k, l);
    }
    return l;
  }

  peek(cx: number, cz: number): Layer | undefined {
    return this.map.get(chunkKey(cx, cz));
  }

  markLoaded(k: ChunkKey, loaded: boolean): void {
    if (loaded) this.loaded.add(k);
    else {
      this.loaded.delete(k);
      const l = this.map.get(k);
      // 未编辑的层可以丢弃，之后按种子重新生成
      if (l && !l.edited) { l.tex.dispose(); this.map.delete(k); }
    }
  }

  /**
   * 圆形笔刷：对半径 r 内每个纹素调用 fn(data, idx, falloff, wx, wz)。
   * falloff 为 0..1 的柔和衰减。返回被修改的层。
   */
  paint(x: number, z: number, r: number, hardness: number,
    fn: (d: Uint8Array, i: number, f: number, wx: number, wz: number) => boolean): Layer[] {
    const touched: Layer[] = [];
    for (const [cx, cz] of chunksInRect(x - r, z - r, x + r, z + r)) {
      const layer = this.get(cx, cz);
      const ox = cx * CHUNK, oz = cz * CHUNK;
      const i0 = Math.max(0, Math.floor((x - r - ox) / TEXEL));
      const i1 = Math.min(LAYER_RES - 1, Math.ceil((x + r - ox) / TEXEL));
      const j0 = Math.max(0, Math.floor((z - r - oz) / TEXEL));
      const j1 = Math.min(LAYER_RES - 1, Math.ceil((z + r - oz) / TEXEL));
      let first = true;
      let changed = false;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const wx = ox + (i + 0.5) * TEXEL;
          const wz = oz + (j + 0.5) * TEXEL;
          const d = Math.hypot(wx - x, wz - z);
          if (d > r) continue;
          const f = 1 - smoothstep(r * hardness, r, d);
          if (f <= 0) continue;
          if (first) { this.onTouch?.(layer); first = false; }
          if (fn(layer.data, (j * LAYER_RES + i) * 4, f, wx, wz)) changed = true;
        }
      }
      if (changed) {
        layer.edited = true;
        layer.animating = true;
        touched.push(layer);
      }
    }
    return touched;
  }

  /** 每帧推进显示渐变（只处理正在变化的层）。 */
  update(dt: number): void {
    const rate = Math.min(1, dt * 3.2);
    for (const l of this.map.values()) {
      if (!l.animating) continue;
      l.animating = l.step(rate);
    }
  }

  /** 世界坐标处的层值（目标值），用于逻辑判断。 */
  sample(x: number, z: number, ch: number): number {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const l = this.map.get(chunkKey(cx, cz));
    if (!l) return -1;
    const i = Math.min(LAYER_RES - 1, Math.max(0, Math.floor((x - cx * CHUNK) / TEXEL)));
    const j = Math.min(LAYER_RES - 1, Math.max(0, Math.floor((z - cz * CHUNK) / TEXEL)));
    return l.data[(j * LAYER_RES + i) * 4 + ch] / 255;
  }

  editedLayers(): Layer[] {
    return [...this.map.values()].filter((l) => l.edited);
  }

  /** 恢复层数据（撤销/读档）。 */
  setData(cx: number, cz: number, data: Uint8Array, edited: boolean): void {
    const l = this.get(cx, cz);
    l.data.set(data);
    l.edited = edited;
    l.animating = true;
  }

  clearAll(): void {
    for (const l of this.map.values()) l.tex.dispose();
    this.map.clear();
  }

  isLoaded(k: ChunkKey) { return this.loaded.has(k); }
}

export const TEXEL_SIZE = TEXEL;
