import { describe, it, expect } from 'vitest';
import { detectSelfLoop, detectEndClosure, Spacer, polygonArea, pointInPolygon, P2, segmentIntersect } from '../src/core/geom2d';
import { chunkCoord, chunksAround, chunksInRect, chunkKey, parseChunkKey } from '../src/core/chunk';
import { CHUNK } from '../src/core/config';

const circle = (cx: number, cz: number, r: number, n: number, frac = 1): P2[] =>
  Array.from({ length: Math.round(n * frac) + 1 }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r };
  });

describe('石圈闭合检测', () => {
  it('首尾相接的圆形笔迹形成环', () => {
    const pts = circle(0, 0, 4, 24, 0.96);
    const loop = detectEndClosure(pts);
    expect(loop).not.toBeNull();
    expect(Math.abs(polygonArea(loop!))).toBeGreaterThan(40);
  });

  it('半圆（未闭合）不形成环', () => {
    expect(detectEndClosure(circle(0, 0, 4, 24, 0.5))).toBeNull();
  });

  it('太小的圈被忽略', () => {
    expect(detectEndClosure(circle(0, 0, 0.6, 16, 1))).toBeNull();
  });

  it('笔迹自相交时，在交点处切出环', () => {
    // 画一个圈后继续越过起点
    const pts = circle(0, 0, 4, 24, 1.2);
    let loop: P2[] | null = null;
    for (let n = 4; n <= pts.length && !loop; n++) loop = detectSelfLoop(pts.slice(0, n));
    expect(loop).not.toBeNull();
    expect(pointInPolygon({ x: 0, z: 0 }, loop!)).toBe(true);
    expect(pointInPolygon({ x: 9, z: 0 }, loop!)).toBe(false);
  });

  it('fromIndex 之前的点不参与（同一笔可以连续围出多个池塘）', () => {
    const pts = circle(0, 0, 4, 24, 1.2);
    expect(detectSelfLoop(pts, pts.length - 3)).toBeNull();
  });

  it('线段相交', () => {
    expect(segmentIntersect({ x: 0, z: 0 }, { x: 2, z: 2 }, { x: 0, z: 2 }, { x: 2, z: 0 })).not.toBeNull();
    expect(segmentIntersect({ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: 1, z: 1 })).toBeNull();
  });
});

describe('等距落点', () => {
  it('按间距沿折线放置，跨段累计', () => {
    const s = new Spacer(1);
    const out: P2[] = [];
    out.push(...s.push({ x: 0, z: 0 }));
    out.push(...s.push({ x: 0.6, z: 0 }));
    out.push(...s.push({ x: 3.2, z: 0 }));
    expect(out.map((p) => +p.x.toFixed(3))).toEqual([0, 1, 2, 3]);
  });
});

describe('块坐标', () => {
  it('负坐标向下取整', () => {
    expect(chunkCoord(-0.01)).toBe(-1);
    expect(chunkCoord(CHUNK)).toBe(1);
    expect(parseChunkKey(chunkKey(-3, 7))).toEqual([-3, 7]);
  });
  it('周围的块按距离排序，中心最先', () => {
    const a = chunksAround(2, -1, 2);
    expect(a.length).toBe(25);
    expect(a[0]).toEqual([2, -1]);
  });
  it('矩形覆盖', () => {
    expect(chunksInRect(-1, -1, 1, 1).length).toBe(4);
  });
});
