// 叶片贴图（运行时用 Canvas 程序绘制，不依赖外部素材）与叶卡几何：
// 蕨叶状松枝、成簇阔叶。灰白绘制，颜色由实例色 × 顶点明暗决定。
import * as THREE from 'three';
import { mulberry32 } from '../core/noise';

const SIZE = 256;
/** 贴图左下角一块实心区域，给树冠内部的「体积」网格使用，保证不透明 */
export const SOLID_UV: [number, number] = [0.02, 0.02];

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, SIZE, SIZE);
  g.fillStyle = '#c8c8c8';
  g.fillRect(0, SIZE - 12, 12, 12);
  return [c, g];
}

function finish(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** 蕨叶：中脉 + 两侧细长小叶。v=0 在叶基（贴图下方）。 */
export function frondTexture(): THREE.CanvasTexture {
  const [c, g] = canvas();
  const rnd = mulberry32(3);
  const cx = SIZE / 2;
  g.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const t = i / 26;
    const y = SIZE - 10 - t * (SIZE - 24);
    const len = (SIZE * 0.42) * Math.sin(Math.PI * (0.12 + t * 0.85)) * (0.9 + rnd() * 0.15);
    const shade = 185 + Math.round(t * 60 + rnd() * 10);
    g.strokeStyle = `rgb(${shade},${shade},${shade})`;
    g.lineWidth = 7 - t * 3;
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(cx, y);
      g.quadraticCurveTo(cx + side * len * 0.5, y - 6, cx + side * len, y - 16 - t * 6);
      g.stroke();
    }
  }
  g.strokeStyle = '#a8a8a8';
  g.lineWidth = 5;
  g.beginPath(); g.moveTo(cx, SIZE - 4); g.lineTo(cx, 10); g.stroke();
  return finish(c);
}

/** 叶簇：一团圆润小叶片。 */
export function leafClusterTexture(): THREE.CanvasTexture {
  const [c, g] = canvas();
  const rnd = mulberry32(11);
  for (let i = 0; i < 34; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * SIZE * 0.32;
    const x = SIZE / 2 + Math.cos(a) * r, y = SIZE / 2 + Math.sin(a) * r;
    const L = 30 + rnd() * 22;
    const ang = a + (rnd() - 0.5) * 0.9;
    const shade = 190 + Math.round(rnd() * 65);
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.fillStyle = `rgb(${shade},${shade},${shade})`;
    g.beginPath();
    g.moveTo(-L * 0.5, 0);
    g.quadraticCurveTo(0, -L * 0.34, L * 0.5, 0);
    g.quadraticCurveTo(0, L * 0.34, -L * 0.5, 0);
    g.fill();
    g.strokeStyle = `rgba(90,90,90,0.5)`;
    g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(-L * 0.45, 0); g.lineTo(L * 0.42, 0); g.stroke();
    g.restore();
  }
  return finish(c);
}

// ---------------- 叶卡几何构建器 ----------------

export class CardBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  private v(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, shade: number) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(shade, shade, shade);
    return this.pos.length / 3 - 1;
  }

  /**
   * 下垂的蕨叶条：从 base 沿 dir 伸出 len，宽 width，末端下垂 droop。
   * normal 采用「向外 + 向上」混合，使树冠光照柔和。
   */
  frond(base: THREE.Vector3, dir: THREE.Vector3, len: number, width: number, droop: number, center: THREE.Vector3, shadeBase = 0.5, shadeTip = 1.05) {
    const SEG = 4;
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    if (side.lengthSq() < 0.01) side.set(1, 0, 0);
    const start = this.pos.length / 3;
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG;
      const p = base.clone().addScaledVector(dir, len * t);
      p.y -= droop * t * t;
      const out = p.clone().sub(center);
      out.y = Math.max(out.y, 0) + 0.6;
      const n = out.normalize();
      const shade = shadeBase + (shadeTip - shadeBase) * t;
      const w = width * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.1)));
      this.v(p.clone().addScaledVector(side, -w / 2), n, 0, t, shade);
      this.v(p.clone().addScaledVector(side, w / 2), n, 1, t, shade);
    }
    for (let s = 0; s < SEG; s++) {
      const a = start + s * 2;
      this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  /** 朝外的方形叶簇卡片。 */
  card(center: THREE.Vector3, normal: THREE.Vector3, size: number, roll: number, shade: number, nOverride?: THREE.Vector3) {
    const n = normal.clone().normalize();
    const up = Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const a = new THREE.Vector3().crossVectors(n, up).normalize();
    const b = new THREE.Vector3().crossVectors(a, n).normalize();
    const ca = Math.cos(roll), sa = Math.sin(roll);
    const ax = a.clone().multiplyScalar(ca).addScaledVector(b, sa).multiplyScalar(size / 2);
    const bx = b.clone().multiplyScalar(ca).addScaledVector(a, -sa).multiplyScalar(size / 2);
    const nn = nOverride ?? n;
    const i0 = this.v(center.clone().sub(ax).sub(bx), nn, 0, 0, shade);
    const i1 = this.v(center.clone().add(ax).sub(bx), nn, 1, 0, shade);
    const i2 = this.v(center.clone().add(ax).add(bx), nn, 1, 1, shade);
    const i3 = this.v(center.clone().sub(ax).add(bx), nn, 0, 1, shade);
    this.idx.push(i0, i1, i2, i0, i2, i3);
  }

  /** 实心体积（树冠内部，防止看穿）。 */
  solid(g: THREE.BufferGeometry, shade: number, center: THREE.Vector3) {
    const ni = g.index ? g.toNonIndexed() : g;
    const p = ni.attributes.position as THREE.BufferAttribute;
    const start = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i));
      const n = v.clone().sub(center).normalize();
      this.v(v, n, SOLID_UV[0], SOLID_UV[1], shade);
    }
    for (let i = 0; i < p.count; i++) this.idx.push(start + i);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
