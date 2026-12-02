// 程序化散布：每块确定性地生成树林、灌木、石头、野花；出生点附近有一座「起始花园」。
import { CHUNK, LEAF_COLORS, FLOWER_COLORS, BUSH_COLORS } from '../core/config';
import { chunkCoord, chunkKey } from '../core/chunk';
import { mulberry32, hashInts, smoothstep } from '../core/noise';
import { World } from './world';
import type { PropData, PropKind } from './props';

function slopeAt(w: World, x: number, z: number): number {
  const e = 0.8;
  const dx = w.baseHeight(x + e, z) - w.baseHeight(x - e, z);
  const dz = w.baseHeight(x, z + e) - w.baseHeight(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

function shade(hex: number, k: number): number {
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
  const b = Math.min(255, Math.round((hex & 255) * k));
  return (r << 16) | (g << 8) | b;
}

export function jitterColor(hex: number, rnd: () => number, amt = 0.12): number {
  return shade(hex, 1 - amt / 2 + rnd() * amt);
}

/** 起始花园：大松树、石圈池塘、雏菊、羽扇豆（世界坐标）。 */
export function starterPond(w: World): { x: number; z: number; r: number } {
  return { x: w.pathX(4) + 9.5, z: 4, r: 3.6 };
}

export function starterProps(w: World): PropData[] {
  const rnd = mulberry32(hashInts(w.seed, 777));
  const out: PropData[] = [];
  const put = (kind: PropKind, asset: string, x: number, z: number, scale: number, color: number, rot = rnd() * 6.28) => {
    out.push({ kind, asset, x, z, y: w.baseHeight(x, z), rot, scale, color });
  };
  put('pine', 'pine2', -6, -9, 2.3, LEAF_COLORS[0], 0.4);
  put('pine', 'pine1', -14, -4, 1.5, LEAF_COLORS[2]);
  put('broad', 'broad1', -15, 8, 1.2, LEAF_COLORS[0]);
  put('broad', 'broad2', 17, -10, 1.35, LEAF_COLORS[1]);
  put('pine', 'pine0', 20, 12, 1.4, LEAF_COLORS[2]);
  for (let i = 0; i < 4; i++) put('bush', `bush${i % 2}`, -9 + i * 1.6, -4 + rnd() * 2, 0.9 + rnd() * 0.5, jitterColor(BUSH_COLORS[0], rnd));
  // 石圈
  const P = starterPond(w);
  const N = 15;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + rnd() * 0.15;
    const rr = P.r + 0.7 + rnd() * 0.4;
    put('stone', `stone${i % 4}`, P.x + Math.cos(a) * rr * 1.15, P.z + Math.sin(a) * rr, 0.9 + rnd() * 0.6, jitterColor(0xf1e7ef, rnd, 0.12));
  }
  // 池边雏菊
  for (let i = 0; i < 40; i++) {
    const a = Math.PI * (0.15 + rnd() * 0.9);
    const rr = P.r + 1.6 + rnd() * 2.2;
    put('daisy', 'daisy', P.x + Math.cos(a) * rr * 1.15, P.z + Math.sin(a) * rr, 0.8 + rnd() * 0.5, jitterColor(FLOWER_COLORS[0], rnd, 0.06));
  }
  // 羽扇豆
  for (let i = 0; i < 26; i++) {
    const x = -4 + rnd() * 7, z = -12 + rnd() * 5;
    put('lupine', 'lupine', x, z, 0.9 + rnd() * 0.6, jitterColor(0x8b5fd6, rnd, 0.2));
  }
  return out;
}

/** 生成某块的程序化道具（不含已被擦除的）。 */
export function scatterChunk(w: World, cx: number, cz: number, removed: Set<string>): PropData[] {
  const key = chunkKey(cx, cz);
  const out: PropData[] = [];
  const ox = cx * CHUNK, oz = cz * CHUNK;
  let n = 0;
  const push = (d: Omit<PropData, 'procId' | 'y'>) => {
    const id = `${key}:${n++}`;
    if (removed.has(id)) return;
    out.push({ ...d, y: w.heightAt(d.x, d.z), procId: id });
  };
  const rnd = mulberry32(hashInts(w.seed, cx, cz, 1));
  const nearSpawn = (x: number, z: number, r: number) => Math.hypot(x, z) < r;
  const blocked = (x: number, z: number) => w.pathDirt(x, z) > 0.05 || w.pondAt(x, z).mask > 0.05;

  // 起始花园（属于其所在块）
  const starters = starterProps(w);
  starters.forEach((d, i) => {
    if (chunkCoord(d.x) === cx && chunkCoord(d.z) === cz) {
      const id = `start:${i}`;
      if (!removed.has(id)) out.push({ ...d, y: w.heightAt(d.x, d.z), procId: id });
    }
  });

  // 树林：森林密度噪声
  const G = 5.5;
  for (let gz = 0; gz < CHUNK / G; gz++) {
    for (let gx = 0; gx < CHUNK / G; gx++) {
      const x = ox + (gx + 0.15 + rnd() * 0.7) * G;
      const z = oz + (gz + 0.15 + rnd() * 0.7) * G;
      const r1 = rnd(), r2 = rnd(), r3 = rnd(), r4 = rnd();
      if (nearSpawn(x, z, 26) || blocked(x, z)) continue;
      const s = slopeAt(w, x, z);
      if (s > 0.55) continue;
      const forest = w.n3.fbm(x / 95, z / 95, 3);
      const pine = smoothstep(0.08, 0.35, forest);
      const broad = smoothstep(-0.15, 0.05, forest) * (1 - smoothstep(0.15, 0.3, forest));
      if (r1 < pine * 0.85) {
        push({ kind: 'pine', asset: `pine${Math.floor(r2 * 3)}`, x, z, rot: r3 * 6.28, scale: 0.9 + r4 * 0.9, color: jitterColor(LEAF_COLORS[r2 < 0.7 ? 0 : 2], rnd) });
      } else if (r1 < pine * 0.85 + broad * 0.35) {
        push({ kind: 'broad', asset: `broad${Math.floor(r2 * 3)}`, x, z, rot: r3 * 6.28, scale: 0.8 + r4 * 0.6, color: jitterColor(LEAF_COLORS[r2 < 0.5 ? 0 : r2 < 0.8 ? 1 : 3], rnd) });
      } else if (r1 > 0.9) {
        push({ kind: 'bush', asset: `bush${r2 < 0.5 ? 0 : 1}`, x, z, rot: r3 * 6.28, scale: 0.7 + r4 * 0.7, color: jitterColor(BUSH_COLORS[r2 < 0.85 ? 0 : 1], rnd) });
      }
    }
  }

  // 石头：陡坡上的紫色大石 + 零散小石
  for (let i = 0; i < 14; i++) {
    const x = ox + rnd() * CHUNK, z = oz + rnd() * CHUNK;
    const r2 = rnd(), r3 = rnd();
    if (nearSpawn(x, z, 20) || blocked(x, z)) continue;
    const s = slopeAt(w, x, z);
    if (s > 0.3 || r2 < 0.25) {
      push({ kind: 'stone', asset: `stone${Math.floor(r3 * 4)}`, x, z, rot: r2 * 6.28, scale: s > 0.3 ? 1.5 + r3 * 2.5 : 0.6 + r3 * 0.8, color: jitterColor(s > 0.3 ? 0x9a84cf : 0xcfc6e6, rnd, 0.18) });
    }
  }

  // 野花：成片的雏菊、羽扇豆
  const F = 1.7;
  for (let gz = 0; gz < CHUNK / F; gz++) {
    for (let gx = 0; gx < CHUNK / F; gx++) {
      const x = ox + (gx + rnd()) * F, z = oz + (gz + rnd()) * F;
      const r1 = rnd(), r2 = rnd();
      const daisy = w.n2.noise(x / 22 + 5, z / 22);
      const lup = w.n1.noise(x / 18 - 9, z / 18 + 4);
      if (nearSpawn(x, z, 24) || blocked(x, z)) continue;
      if (daisy > 0.45 && r1 < (daisy - 0.45) * 2.2) {
        if (slopeAt(w, x, z) > 0.45) continue;
        const ci = r2 < 0.8 ? 0 : r2 < 0.9 ? 3 : 1;
        push({ kind: 'daisy', asset: 'daisy', x, z, rot: r2 * 6.28, scale: 0.8 + r1 * 0.6, color: jitterColor(FLOWER_COLORS[ci], rnd, 0.06) });
      } else if (lup > 0.5 && r1 < (lup - 0.5) * 1.6) {
        if (slopeAt(w, x, z) > 0.45) continue;
        push({ kind: 'lupine', asset: 'lupine', x, z, rot: r2 * 6.28, scale: 0.8 + r1 * 0.7, color: jitterColor(r2 < 0.75 ? 0x8b5fd6 : 0xd77fb8, rnd, 0.2) });
      }
    }
  }
  return out;
}
