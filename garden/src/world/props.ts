// 道具（树、灌木、石头、花）：全局 InstancedMesh 池 + 空间哈希 + 生长动画。
import * as THREE from 'three';
import { ASSETS, buildAssets, makePartMaterial, PartDef, foliageTexture } from './procAssets';
import { addWindSway } from '../render/uniforms';

export type PropKind = 'pine' | 'broad' | 'bush' | 'stone' | 'daisy' | 'lupine';

export interface PropData {
  kind: PropKind;
  /** 资产变体 id，如 pine2 / stone1 */
  asset: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  color: number;
  /** 程序化道具的稳定 id（块:序号）；用户放置的为空 */
  procId?: string;
}

interface Handle { pool: InstancePool; index: number }

export class Prop {
  handles: Handle[] = [];
  growT = 1;
  growDur = 1;
  constructor(public id: number, public data: PropData) {}
}

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const v3 = new THREE.Vector3();
const s3 = new THREE.Vector3();
const col = new THREE.Color();

class InstancePool {
  mesh: THREE.InstancedMesh;
  owners: Handle[] = [];
  cap: number;

  constructor(public part: PartDef, public material: THREE.Material, private parent: THREE.Object3D, cap = 64) {
    this.cap = cap;
    this.mesh = this.make(cap);
    parent.add(this.mesh);
  }

  private make(cap: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.part.geo, this.material, cap);
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = this.part.castShadow;
    if (this.part.mat === 'frond' || this.part.mat === 'leaf') {
      // 镂空叶片的阴影也要镂空
      m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: foliageTexture(this.part.mat), alphaTest: 0.42 });
    }
    m.receiveShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (this.part.tinted) {
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    return m;
  }

  private grow() {
    const nc = this.cap * 2;
    const nm = this.make(nc);
    (nm.instanceMatrix.array as Float32Array).set(this.mesh.instanceMatrix.array as Float32Array);
    if (this.part.tinted && this.mesh.instanceColor && nm.instanceColor) {
      (nm.instanceColor.array as Float32Array).set(this.mesh.instanceColor.array as Float32Array);
    }
    nm.count = this.mesh.count;
    this.parent.remove(this.mesh);
    this.mesh.dispose();
    this.parent.add(nm);
    this.mesh = nm;
    this.cap = nc;
  }

  add(matrix: THREE.Matrix4, color: THREE.Color | null): Handle {
    if (this.mesh.count >= this.cap) this.grow();
    const i = this.mesh.count++;
    const h: Handle = { pool: this, index: i };
    this.owners[i] = h;
    this.mesh.setMatrixAt(i, matrix);
    if (color && this.mesh.instanceColor) this.mesh.setColorAt(i, color);
    this.dirty();
    return h;
  }

  remove(h: Handle) {
    const last = this.mesh.count - 1;
    const i = h.index;
    if (i !== last) {
      this.mesh.getMatrixAt(last, m4);
      this.mesh.setMatrixAt(i, m4);
      if (this.mesh.instanceColor) {
        this.mesh.getColorAt(last, col);
        this.mesh.setColorAt(i, col);
      }
      const moved = this.owners[last];
      moved.index = i;
      this.owners[i] = moved;
    }
    this.owners.length = last;
    this.mesh.count = last;
    h.index = -1;
    this.dirty();
  }

  set(h: Handle, matrix: THREE.Matrix4) {
    this.mesh.setMatrixAt(h.index, matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dirty() {
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

const CELL = 4;

function easeOutBack(t: number): number {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export class PropStore {
  group = new THREE.Group();
  props = new Map<number, Prop>();
  private pools = new Map<string, InstancePool[]>();
  private hash = new Map<string, Set<Prop>>();
  private growing = new Set<Prop>();
  private procIndex = new Map<string, Prop>();
  private nextId = 1;
  private materials = new Map<string, THREE.MeshStandardMaterial>();
  onChange: (() => void) | null = null;

  constructor() {
    buildAssets();
    this.group.name = 'props';
  }

  private poolsFor(asset: string): InstancePool[] {
    let p = this.pools.get(asset);
    if (p) return p;
    const def = ASSETS.get(asset);
    if (!def) throw new Error('unknown asset ' + asset);
    p = def.parts.map((part, i) => {
      const key = `${part.mat}-${part.sway}-${part.height}`;
      let mat = this.materials.get(key);
      if (!mat) {
        mat = makePartMaterial(part.mat);
        if (part.sway > 0) addWindSway(mat, part.sway, part.height, key);
        this.materials.set(key, mat);
      }
      return new InstancePool(part, mat, this.group, i === 0 ? 64 : 64);
    });
    this.pools.set(asset, p);
    return p;
  }

  private matrixFor(d: PropData, k: number): THREE.Matrix4 {
    q.setFromAxisAngle(up, d.rot);
    const s = d.scale * Math.max(0.001, k);
    // 生长时纵向略快于横向，更像「长出来」
    s3.set(s, d.scale * Math.max(0.001, Math.min(1.15, k * 1.05)), s);
    v3.set(d.x, d.y, d.z);
    return m4.compose(v3, q, s3);
  }

  add(d: PropData, animate = true, growDur = 1, delay = 0): Prop {
    const p = new Prop(this.nextId++, d);
    const pools = this.poolsFor(d.asset);
    col.setHex(d.color);
    p.growT = animate ? -delay / growDur : 1;
    p.growDur = growDur;
    const mtx = this.matrixFor(d, animate ? 0.001 : 1);
    for (const pool of pools) p.handles.push(pool.add(mtx, pool.part.tinted ? col : null));
    this.props.set(p.id, p);
    if (d.procId) this.procIndex.set(d.procId, p);
    this.hashAdd(p);
    if (animate) this.growing.add(p);
    this.onChange?.();
    return p;
  }

  remove(p: Prop) {
    if (!this.props.has(p.id)) return;
    for (const h of p.handles) if (h.index >= 0) h.pool.remove(h);
    p.handles = [];
    this.props.delete(p.id);
    if (p.data.procId) this.procIndex.delete(p.data.procId);
    this.hashRemove(p);
    this.growing.delete(p);
    this.onChange?.();
  }

  /** 修改位置（例如地形下挖后贴地）。 */
  setY(p: Prop, y: number) {
    p.data.y = y;
    const mtx = this.matrixFor(p.data, p.growT >= 1 ? 1 : p.growT <= 0 ? 0.001 : easeOutBack(p.growT));
    for (const h of p.handles) h.pool.set(h, mtx);
  }

  update(dt: number) {
    for (const p of this.growing) {
      p.growT = Math.min(1, p.growT + dt / p.growDur);
      // growT < 0 表示排队等待（一笔撒出的花会错开依次冒出来）
      const k = p.growT >= 1 ? 1 : p.growT <= 0 ? 0.001 : easeOutBack(p.growT);
      const mtx = this.matrixFor(p.data, k);
      for (const h of p.handles) h.pool.set(h, mtx);
      if (p.growT >= 1) this.growing.delete(p);
    }
  }

  private cellKey(x: number, z: number) { return `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`; }

  private hashAdd(p: Prop) {
    const k = this.cellKey(p.data.x, p.data.z);
    let s = this.hash.get(k);
    if (!s) { s = new Set(); this.hash.set(k, s); }
    s.add(p);
  }

  private hashRemove(p: Prop) {
    const k = this.cellKey(p.data.x, p.data.z);
    const s = this.hash.get(k);
    if (s) { s.delete(p); if (!s.size) this.hash.delete(k); }
  }

  query(x: number, z: number, r: number, filter?: (p: Prop) => boolean): Prop[] {
    const out: Prop[] = [];
    const c0x = Math.floor((x - r) / CELL), c1x = Math.floor((x + r) / CELL);
    const c0z = Math.floor((z - r) / CELL), c1z = Math.floor((z + r) / CELL);
    for (let cz = c0z; cz <= c1z; cz++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        const s = this.hash.get(`${cx},${cz}`);
        if (!s) continue;
        for (const p of s) {
          if (Math.hypot(p.data.x - x, p.data.z - z) <= r && (!filter || filter(p))) out.push(p);
        }
      }
    }
    return out;
  }

  /** 最近的同类道具距离（用于避免重叠）。 */
  nearest(x: number, z: number, r: number, filter?: (p: Prop) => boolean): number {
    let best = Infinity;
    for (const p of this.query(x, z, r, filter)) best = Math.min(best, Math.hypot(p.data.x - x, p.data.z - z));
    return best;
  }

  byProcId(procId: string): Prop | undefined {
    return this.procIndex.get(procId);
  }

  userProps(): Prop[] {
    return [...this.props.values()].filter((p) => !p.data.procId);
  }

  clear() {
    for (const p of [...this.props.values()]) this.remove(p);
  }

  get count() { return this.props.size; }
}
