// 池塘数据（纯数据，不依赖 three）：局部水面蒙版 + 水位。
import { P2, pointInPolygon, distToPolygonEdge, centroid } from '../core/geom2d';
import { smoothstep } from '../core/noise';

export const POND_RES = 0.25; // 蒙版格子（米）
const MARGIN = 3;

export interface PondJSON {
  id: number;
  level: number;
  minX: number;
  minZ: number;
  w: number;
  h: number;
  cx: number;
  cz: number;
  mask: string; // base64 Uint8
}

export class Pond {
  minX = 0;
  minZ = 0;
  w = 0;
  h = 0;
  mask = new Float32Array(0);
  /** 0→1 生长动画（新建时从 0 开始） */
  grow = 1;
  /** 递增版本号：变化时 GPU 纹理需要更新 */
  version = 0;
  /** 中心（用于径向铺水动画） */
  cx = 0;
  cz = 0;

  constructor(public id: number, public level: number) {}

  get maxX() { return this.minX + this.w * POND_RES; }
  get maxZ() { return this.minZ + this.h * POND_RES; }

  /** 保证覆盖给定矩形（含边距），必要时重新分配并拷贝。 */
  ensureBounds(minX: number, minZ: number, maxX: number, maxZ: number): void {
    minX -= MARGIN; minZ -= MARGIN; maxX += MARGIN; maxZ += MARGIN;
    if (this.w > 0 && minX >= this.minX && minZ >= this.minZ && maxX <= this.maxX && maxZ <= this.maxZ) return;
    const nMinX = this.w > 0 ? Math.min(minX, this.minX) : minX;
    const nMinZ = this.w > 0 ? Math.min(minZ, this.minZ) : minZ;
    const nMaxX = this.w > 0 ? Math.max(maxX, this.maxX) : maxX;
    const nMaxZ = this.w > 0 ? Math.max(maxZ, this.maxZ) : maxZ;
    // 对齐到格子，避免拷贝时错位
    const ax = Math.floor(nMinX / POND_RES) * POND_RES;
    const az = Math.floor(nMinZ / POND_RES) * POND_RES;
    const nw = Math.ceil((nMaxX - ax) / POND_RES);
    const nh = Math.ceil((nMaxZ - az) / POND_RES);
    const next = new Float32Array(nw * nh);
    if (this.w > 0) {
      const ox = Math.round((this.minX - ax) / POND_RES);
      const oz = Math.round((this.minZ - az) / POND_RES);
      for (let j = 0; j < this.h; j++) {
        next.set(this.mask.subarray(j * this.w, (j + 1) * this.w), (j + oz) * nw + ox);
      }
    }
    this.minX = ax; this.minZ = az; this.w = nw; this.h = nh; this.mask = next;
    this.version++;
  }

  contains(x: number, z: number): boolean {
    return x >= this.minX && z >= this.minZ && x < this.maxX && z < this.maxZ;
  }

  /** 双线性采样蒙版，0..1。 */
  sample(x: number, z: number): number {
    if (!this.contains(x, z)) return 0;
    const fx = (x - this.minX) / POND_RES - 0.5;
    const fz = (z - this.minZ) / POND_RES - 0.5;
    const x0 = Math.max(0, Math.min(this.w - 1, Math.floor(fx)));
    const z0 = Math.max(0, Math.min(this.h - 1, Math.floor(fz)));
    const x1 = Math.min(this.w - 1, x0 + 1);
    const z1 = Math.min(this.h - 1, z0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0));
    const tz = Math.max(0, Math.min(1, fz - z0));
    const m = this.mask, w = this.w;
    const a = m[z0 * w + x0] + (m[z0 * w + x1] - m[z0 * w + x0]) * tx;
    const b = m[z1 * w + x0] + (m[z1 * w + x1] - m[z1 * w + x0]) * tx;
    return a + (b - a) * tz;
  }

  /** 用圆形笔刷加（或减）水。返回是否有变化。 */
  paintCircle(x: number, z: number, r: number, strength: number): boolean {
    if (strength > 0) this.ensureBounds(x - r, z - r, x + r, z + r);
    const i0 = Math.max(0, Math.floor((x - r - this.minX) / POND_RES));
    const i1 = Math.min(this.w - 1, Math.ceil((x + r - this.minX) / POND_RES));
    const j0 = Math.max(0, Math.floor((z - r - this.minZ) / POND_RES));
    const j1 = Math.min(this.h - 1, Math.ceil((z + r - this.minZ) / POND_RES));
    let changed = false;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = this.minX + (i + 0.5) * POND_RES;
        const pz = this.minZ + (j + 0.5) * POND_RES;
        const d = Math.hypot(px - x, pz - z);
        if (d > r) continue;
        const f = 1 - smoothstep(r * 0.55, r, d);
        const k = j * this.w + i;
        const old = this.mask[k];
        const nv = strength > 0 ? Math.max(old, f * strength) : Math.max(0, old - f * -strength);
        if (nv !== old) { this.mask[k] = Math.min(1, nv); changed = true; }
      }
    }
    if (changed) this.version++;
    return changed;
  }

  /** 由石圈多边形生成：内缩 inset 米后为水。 */
  fillPolygon(poly: P2[], inset: number): void {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of poly) {
      minX = Math.min(minX, p.x); minZ = Math.min(minZ, p.z);
      maxX = Math.max(maxX, p.x); maxZ = Math.max(maxZ, p.z);
    }
    this.ensureBounds(minX, minZ, maxX, maxZ);
    for (let j = 0; j < this.h; j++) {
      for (let i = 0; i < this.w; i++) {
        const p = { x: this.minX + (i + 0.5) * POND_RES, z: this.minZ + (j + 0.5) * POND_RES };
        if (!pointInPolygon(p, poly)) continue;
        const d = distToPolygonEdge(p, poly);
        const v = smoothstep(inset * 0.2 - 0.6, inset + 1.2, d);
        const k = j * this.w + i;
        if (v > this.mask[k]) this.mask[k] = v;
      }
    }
    const c = centroid(poly);
    this.cx = c.x; this.cz = c.z;
    this.version++;
  }

  /** 水面面积（平方米，mask>0.5）。 */
  area(): number {
    let n = 0;
    for (let i = 0; i < this.mask.length; i++) if (this.mask[i] > 0.5) n++;
    return n * POND_RES * POND_RES;
  }

  /** 蒙版 >0.05 的实际范围。 */
  activeBounds(): { minX: number; minZ: number; maxX: number; maxZ: number } | null {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let j = 0; j < this.h; j++) {
      for (let i = 0; i < this.w; i++) {
        if (this.mask[j * this.w + i] > 0.05) {
          a = Math.min(a, i); b = Math.min(b, j); c = Math.max(c, i); d = Math.max(d, j);
        }
      }
    }
    if (a === Infinity) return null;
    return {
      minX: this.minX + a * POND_RES, minZ: this.minZ + b * POND_RES,
      maxX: this.minX + (c + 1) * POND_RES, maxZ: this.minZ + (d + 1) * POND_RES,
    };
  }

  clone(): Pond {
    const p = new Pond(this.id, this.level);
    p.minX = this.minX; p.minZ = this.minZ; p.w = this.w; p.h = this.h;
    p.mask = this.mask.slice(); p.cx = this.cx; p.cz = this.cz; p.grow = this.grow;
    p.version = this.version + 1;
    return p;
  }

  copyFrom(o: Pond): void {
    this.level = o.level; this.minX = o.minX; this.minZ = o.minZ; this.w = o.w; this.h = o.h;
    this.mask = o.mask.slice(); this.cx = o.cx; this.cz = o.cz; this.grow = o.grow;
    this.version++;
  }

  toJSON(): PondJSON {
    const u8 = new Uint8Array(this.mask.length);
    for (let i = 0; i < u8.length; i++) u8[i] = Math.round(this.mask[i] * 255);
    return { id: this.id, level: this.level, minX: this.minX, minZ: this.minZ, w: this.w, h: this.h, cx: this.cx, cz: this.cz, mask: bytesToB64(u8) };
  }

  static fromJSON(j: PondJSON): Pond {
    const p = new Pond(j.id, j.level);
    p.minX = j.minX; p.minZ = j.minZ; p.w = j.w; p.h = j.h; p.cx = j.cx; p.cz = j.cz;
    const u8 = b64ToBytes(j.mask);
    p.mask = new Float32Array(p.w * p.h);
    for (let i = 0; i < p.mask.length && i < u8.length; i++) p.mask[i] = u8[i] / 255;
    return p;
  }
}

export function bytesToB64(u8: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode(...u8.subarray(i, i + CH));
  return btoa(s);
}

export function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}
