// 2D 几何工具：石圈闭合检测、多边形包含、点到多边形距离。纯函数，便于单元测试。

export interface P2 { x: number; z: number }

export function dist(a: P2, b: P2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function polylineLength(pts: P2[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return L;
}

/** 有向面积（x-z 平面），绝对值为面积。 */
export function polygonArea(pts: P2[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += (pts[j].x * pts[i].z - pts[i].x * pts[j].z);
  }
  return a / 2;
}

export function centroid(pts: P2[]): P2 {
  let x = 0, z = 0;
  for (const p of pts) { x += p.x; z += p.z; }
  return { x: x / pts.length, z: z / pts.length };
}

export function pointInPolygon(p: P2, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.z > p.z) !== (b.z > p.z) &&
        p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function distToSegment(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x, dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

export function distToPolygonEdge(p: P2, poly: P2[]): number {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    d = Math.min(d, distToSegment(p, poly[j], poly[i]));
  }
  return d;
}

/** 线段 ab 与 cd 的交点参数（严格相交时返回 t∈(0,1) 于 ab 上），否则 null。 */
export function segmentIntersect(a: P2, b: P2, c: P2, d: P2): { t: number; u: number } | null {
  const rx = b.x - a.x, rz = b.z - a.z;
  const sx = d.x - c.x, sz = d.z - c.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = c.x - a.x, qz = c.z - a.z;
  const t = (qx * sz - qz * sx) / den;
  const u = (qx * rz - qz * rx) / den;
  if (t > 0 && t < 1 && u > 0 && u < 1) return { t, u };
  return null;
}

export interface LoopOptions {
  /** 闭合时首尾距离阈值（米）。 */
  closeDist: number;
  /** 最小周长。 */
  minPerimeter: number;
  /** 最小面积。 */
  minArea: number;
}

export const DEFAULT_LOOP: LoopOptions = { closeDist: 2.6, minPerimeter: 7, minArea: 5 };

/**
 * 检测「最新一段」是否与更早的线段相交，形成环。
 * 返回环多边形（含交点），或 null。fromIndex 之前的点不参与（已用掉的环）。
 */
export function detectSelfLoop(pts: P2[], fromIndex = 0, opt: LoopOptions = DEFAULT_LOOP): P2[] | null {
  const n = pts.length;
  if (n - fromIndex < 4) return null;
  const a = pts[n - 2], b = pts[n - 1];
  for (let i = fromIndex; i < n - 3; i++) {
    const hit = segmentIntersect(a, b, pts[i], pts[i + 1]);
    if (!hit) continue;
    const ip: P2 = { x: a.x + (b.x - a.x) * hit.t, z: a.z + (b.z - a.z) * hit.t };
    const loop = [ip, ...pts.slice(i + 1, n - 1)];
    if (isValidLoop(loop, opt)) return loop;
  }
  return null;
}

/** 检测笔迹首尾接近而形成的环（抬笔时调用）。 */
export function detectEndClosure(pts: P2[], fromIndex = 0, opt: LoopOptions = DEFAULT_LOOP): P2[] | null {
  const seg = pts.slice(fromIndex);
  if (seg.length < 4) return null;
  const perim = polylineLength(seg);
  const gap = dist(seg[0], seg[seg.length - 1]);
  const closeDist = Math.max(opt.closeDist, perim * 0.12);
  if (gap > closeDist) return null;
  return isValidLoop(seg, opt) ? seg : null;
}

export function isValidLoop(loop: P2[], opt: LoopOptions = DEFAULT_LOOP): boolean {
  if (loop.length < 3) return false;
  const closed = [...loop, loop[0]];
  return polylineLength(closed) >= opt.minPerimeter && Math.abs(polygonArea(loop)) >= opt.minArea;
}

/** 按固定间距重采样折线（用于石头等距落点）。返回新落点，并更新累计长度。 */
export class Spacer {
  private carry = 0;
  private last: P2 | null = null;
  constructor(public spacing: number) {}
  reset() { this.carry = 0; this.last = null; }
  /** 输入新的笔迹点，返回此段需要放置的点（首点立即放置）。 */
  push(p: P2): P2[] {
    const out: P2[] = [];
    if (!this.last) {
      this.last = { ...p };
      out.push({ ...p });
      return out;
    }
    let a = this.last;
    let segLen = dist(a, p);
    let need = this.spacing - this.carry;
    let traveled = 0;
    while (segLen - traveled >= need) {
      traveled += need;
      const t = traveled / segLen;
      out.push({ x: a.x + (p.x - a.x) * t, z: a.z + (p.z - a.z) * t });
      need = this.spacing;
    }
    this.carry = (this.carry + segLen) % this.spacing;
    if (out.length) this.carry = segLen - traveled;
    this.last = { ...p };
    return out;
  }
}
