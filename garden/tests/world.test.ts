import { describe, it, expect } from 'vitest';
import { World } from '../src/world/world';
import { Pond } from '../src/world/pond';
import { P2 } from '../src/core/geom2d';
import { scatterChunk, starterProps } from '../src/world/scatter';
import { validate, SAVE_FORMAT } from '../src/state/save';
import { parseCommand, envelope, NS } from '../src/embed/protocol';

const ring = (cx: number, cz: number, r: number): P2[] =>
  Array.from({ length: 20 }, (_, i) => ({ x: cx + Math.cos((i / 20) * Math.PI * 2) * r, z: cz + Math.sin((i / 20) * Math.PI * 2) * r }));

describe('世界', () => {
  it('同一种子的地形可复现，不同种子不同', () => {
    const a = new World(1), b = new World(1), c = new World(2);
    expect(a.baseHeight(123.4, -56.7)).toBe(b.baseHeight(123.4, -56.7));
    expect(a.baseHeight(123.4, -56.7)).not.toBe(c.baseHeight(123.4, -56.7));
  });

  it('出生点附近是平缓草甸', () => {
    const w = new World(7);
    for (const [x, z] of [[0, 0], [5, 5], [-8, 3]]) expect(Math.abs(w.baseHeight(x, z))).toBeLessThan(1);
  });

  it('程序化散布是确定的，并尊重已擦除列表', () => {
    const w = new World(3);
    const a = scatterChunk(w, 2, -1, new Set());
    const b = scatterChunk(w, 2, -1, new Set());
    expect(a.length).toBeGreaterThan(10);
    expect(a.map((p) => p.procId)).toEqual(b.map((p) => p.procId));
    const removed = new Set([a[0].procId!, a[1].procId!]);
    const c = scatterChunk(w, 2, -1, removed);
    expect(c.length).toBe(a.length - 2);
    expect(c.some((p) => removed.has(p.procId!))).toBe(false);
  });

  it('起始花园有大松树和石圈', () => {
    const s = starterProps(new World(1));
    expect(s.some((p) => p.kind === 'pine' && p.scale > 2)).toBe(true);
    expect(s.filter((p) => p.kind === 'stone').length).toBeGreaterThanOrEqual(12);
  });
});

describe('池塘', () => {
  it('石圈多边形填充为水，圈外为干地', () => {
    const p = new Pond(1, 0);
    p.fillPolygon(ring(10, 10, 4), 0.4);
    expect(p.sample(10, 10)).toBeGreaterThan(0.9);
    expect(p.sample(20, 10)).toBe(0);
    expect(p.area()).toBeGreaterThan(25);
    expect(p.area()).toBeLessThan(Math.PI * 16);
  });

  it('水画笔可以拓宽水面（越界时自动扩展蒙版）', () => {
    const p = new Pond(1, 0);
    p.fillPolygon(ring(0, 0, 3), 0.3);
    const a0 = p.area();
    const w0 = p.w;
    p.paintCircle(6, 0, 2.5, 1);
    expect(p.area()).toBeGreaterThan(a0 + 5);
    expect(p.w).toBeGreaterThan(w0);
    expect(p.sample(0, 0)).toBeGreaterThan(0.9); // 原有水面在扩展后保持不变
  });

  it('池塘内地形下挖到水位以下', () => {
    const w = new World(5);
    const pond = w.newPond(w.baseHeight(0, 0));
    pond.fillPolygon(ring(0, 0, 4), 0.3);
    expect(w.heightAt(0, 0)).toBeLessThan(pond.level - 0.2);
    expect(w.heightAt(12, 0)).toBe(w.baseHeight(12, 0));
  });

  it('序列化往返一致', () => {
    const p = new Pond(3, 1.25);
    p.fillPolygon(ring(5, -5, 3), 0.3);
    const q = Pond.fromJSON(JSON.parse(JSON.stringify(p.toJSON())));
    expect(q.level).toBe(1.25);
    expect(Math.abs(q.area() - p.area())).toBeLessThan(0.5);
    expect(Math.abs(q.sample(5, -5) - p.sample(5, -5))).toBeLessThan(0.01);
  });
});

describe('存档校验', () => {
  const ok = { format: SAVE_FORMAT, version: 1, seed: 1, layers: [], ponds: [], props: [], removed: [], swarms: [] };
  it('接受合法存档', () => { expect(() => validate(ok)).not.toThrow(); });
  it('拒绝错误格式与未来版本', () => {
    expect(() => validate({ ...ok, format: 'x' })).toThrow();
    expect(() => validate({ ...ok, version: 99 })).toThrow();
    expect(() => validate({ ...ok, props: undefined })).toThrow();
    expect(() => validate(null)).toThrow();
  });
});

describe('嵌入协议', () => {
  it('忽略不属于本协议的消息', () => {
    expect(parseCommand({ hello: 1 })).toBeNull();
    expect(parseCommand('not json')).toBeNull();
  });
  it('解析合法命令（对象或 JSON 字符串）', () => {
    expect(parseCommand({ ns: NS, v: 1, type: 'save', id: 'a1' })).toMatchObject({ type: 'save', id: 'a1' });
    expect(parseCommand(JSON.stringify({ ns: NS, v: 1, type: 'setTimeOfDay', payload: 'day' }))).toMatchObject({ type: 'setTimeOfDay', payload: 'day' });
  });
  it('拒绝非法命令', () => {
    expect(() => parseCommand({ ns: NS, v: 1, type: 'rm -rf' })).toThrow();
    expect(() => parseCommand({ ns: NS, v: 2, type: 'save' })).toThrow();
    expect(() => parseCommand({ ns: NS, v: 1, type: 'setTimeOfDay', payload: 'noon' })).toThrow();
    expect(() => parseCommand({ ns: NS, v: 1, type: 'load' })).toThrow();
  });
  it('事件信封带命名空间与回执 id', () => {
    expect(envelope({ type: 'changed' }, 'x')).toEqual({ ns: NS, v: 1, type: 'changed', id: 'x' });
  });
});
