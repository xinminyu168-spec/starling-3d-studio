// 世界函数：确定性地形高度、小径、池塘下挖。纯逻辑，不依赖 three。
import { Simplex2, smoothstep, lerp } from '../core/noise';
import { Pond } from './pond';

export class World {
  readonly n1: Simplex2;
  readonly n2: Simplex2;
  readonly n3: Simplex2;
  ponds: Pond[] = [];
  private nextPondId = 1;

  constructor(public readonly seed: number) {
    this.n1 = new Simplex2(seed);
    this.n2 = new Simplex2(seed ^ 0x9e3779b9);
    this.n3 = new Simplex2(seed ^ 0x85ebca6b);
  }

  /** 原始地形高度（不含池塘）。 */
  baseHeight(x: number, z: number): number {
    const n1 = this.n1, n2 = this.n2;
    let h = n1.fbm(x / 120, z / 120, 4) * 6;
    h += n1.noise(x / 26 + 31.7, z / 26 - 11.3) * 0.7;
    // 台地与悬崖：露出紫色岩石
    const p = n2.fbm(x / 240, z / 240, 3);
    h += smoothstep(0.16, 0.2, p) * 8 + smoothstep(0.36, 0.4, p) * 7;
    // 谷地
    h -= smoothstep(-0.25, -0.45, p) * 4;
    // 出生点附近是一片平缓草甸（像视频里的岛面）
    const r = Math.hypot(x, z);
    const f = smoothstep(22, 52, r);
    const meadow = n1.noise(x / 30, z / 30) * 0.5;
    return lerp(meadow, h, f);
  }

  /** 实际高度：包含池塘下挖。 */
  heightAt(x: number, z: number): number {
    const h = this.baseHeight(x, z);
    if (this.ponds.length === 0) return h;
    let out = h;
    for (const p of this.ponds) {
      if (!p.contains(x, z)) continue;
      const m = p.sample(x, z);
      if (m <= 0.02) continue;
      const bed = p.level - 0.18 - 0.65 * smoothstep(0.5, 1, m);
      const target = Math.min(h, bed);
      out = Math.min(out, lerp(h, target, smoothstep(0.02, 0.55, m)));
    }
    return out;
  }

  /** 池塘蒙版最大值与所在池塘。 */
  pondAt(x: number, z: number): { pond: Pond | null; mask: number } {
    let best: Pond | null = null, bm = 0;
    for (const p of this.ponds) {
      if (!p.contains(x, z)) continue;
      const m = p.sample(x, z);
      if (m > bm) { bm = m; best = p; }
    }
    return { pond: best, mask: bm };
  }

  /** 程序化泥土小径：两条贯穿世界的蜿蜒小路，交于出生点附近。 */
  pathX(z: number): number {
    return 7 * Math.sin(z / 33) + 3.5 * Math.sin(z / 11 + 1.3) + this.n3.noise(z / 60, 3.1) * 6 - 2;
  }

  pathDirt(x: number, z: number): number {
    const n3 = this.n3;
    const d1 = Math.abs(x - this.pathX(z));
    const pz = 40 + 9 * Math.sin(x / 41 + 0.5) + n3.noise(x / 70, 9.7) * 8;
    const d2 = Math.abs(z - pz);
    const w1 = 1.25 + n3.noise(z / 9, 5.5) * 0.35;
    const w2 = 1.1 + n3.noise(x / 9, 7.5) * 0.3;
    const a = 1 - smoothstep(w1 * 0.55, w1, d1);
    const b = 1 - smoothstep(w2 * 0.55, w2, d2);
    return Math.max(a, b);
  }

  newPond(level: number): Pond {
    const p = new Pond(this.nextPondId++, level);
    this.ponds.push(p);
    return p;
  }

  addPond(p: Pond): void {
    if (!this.ponds.includes(p)) this.ponds.push(p);
    this.nextPondId = Math.max(this.nextPondId, p.id + 1);
  }

  removePond(p: Pond): void {
    this.ponds = this.ponds.filter((q) => q !== p);
  }

  /** 找到笔刷范围附近的池塘（用于拓宽）。 */
  pondNear(x: number, z: number, r: number): Pond | null {
    let best: Pond | null = null, bd = Infinity;
    for (const p of this.ponds) {
      const b = p.activeBounds();
      if (!b) continue;
      const dx = Math.max(b.minX - x, 0, x - b.maxX);
      const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
      const d = Math.hypot(dx, dz);
      if (d <= r + 0.5 && d < bd) { bd = d; best = p; }
    }
    return best;
  }
}
