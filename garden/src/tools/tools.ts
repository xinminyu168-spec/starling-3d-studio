// 全部画笔。每个画笔 2–4 个控件；手感参数（间距、生长时间、随机幅度）集中在这里调。
import * as THREE from 'three';
import type { Game } from '../game';
import { Tool, val } from './types';
import { ICONS } from '../ui/icons';
import { CH } from '../world/layers';
import { Spacer, P2, detectSelfLoop, detectEndClosure } from '../core/geom2d';
import { FLOWER_COLORS, LEAF_COLORS, BUSH_COLORS } from '../core/config';
import { jitterColor } from '../world/scatter';
import type { Pond } from '../world/pond';

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
let rndState = (Date.now() & 0xffff) + 1;
const rnd = () => {
  rndState = (rndState * 16807) % 2147483647;
  return (rndState - 1) / 2147483646;
};

function slope(g: Game, x: number, z: number) {
  const e = 0.6;
  const dx = g.world.heightAt(x + e, z) - g.world.heightAt(x - e, z);
  const dz = g.world.heightAt(x, z + e) - g.world.heightAt(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

const onWater = (g: Game, x: number, z: number) => g.world.pondAt(x, z).mask > 0.35;

// ---------------- 草 ----------------
const grassSpacer = new Spacer(0.5);
const grass: Tool = {
  id: 'grass', key: '1', bg: '#4c8a3a', icon: ICONS.grass,
  name: { zh: '草地', en: 'Grass' },
  controls: [
    { kind: 'slider', id: 'brush', label: { zh: '笔刷', en: 'Brush' }, min: 0.8, max: 9, step: 0.1, value: 3 },
    { kind: 'slider', id: 'length', label: { zh: '叶长', en: 'Length' }, min: 0, max: 1, step: 0.01, value: 0.6 },
  ],
  radius() { return val(this, 'brush'); },
  begin(g, p) { grassSpacer.spacing = Math.max(0.3, val(this, 'brush') * 0.25); grassSpacer.reset(); this.move!(g, p); },
  move(g, p) {
    const r = val(this, 'brush');
    const len = Math.round(val(this, 'length') * 255);
    for (const q of grassSpacer.push({ x: p.x, z: p.z })) {
      g.paintLayer(q.x, q.z, r, 0.45, (d, i, f, wx, wz) => {
        if (onWater(g, wx, wz)) return false;
        const k = f * 0.45;
        d[i + CH.GRASS] = Math.min(255, Math.round(d[i + CH.GRASS] + (255 - d[i + CH.GRASS]) * k));
        d[i + CH.LEN] = Math.round(d[i + CH.LEN] + (len - d[i + CH.LEN]) * Math.min(1, f * 0.6));
        d[i + CH.DIRT] = Math.round(d[i + CH.DIRT] * (1 - k * 0.9));
        return true;
      });
    }
  },
};

// ---------------- 花 ----------------
const flowerSpacer = new Spacer(0.6);
let flowerStagger = 0;
const flower: Tool = {
  id: 'flower', key: '2', bg: '#9a6bc9', icon: ICONS.flower,
  name: { zh: '花朵', en: 'Flowers' },
  controls: [
    { kind: 'slider', id: 'brush', label: { zh: '笔刷', en: 'Brush' }, min: 0.4, max: 5, step: 0.1, value: 1.5 },
    { kind: 'slider', id: 'size', label: { zh: '花朵大小', en: 'Flower size' }, min: 0.5, max: 1.8, step: 0.01, value: 1 },
    {
      kind: 'dots', id: 'colour', label: { zh: '颜色', en: 'Colour' }, value: 0,
      options: FLOWER_COLORS.map((c, i) => ({ value: i, color: hex(c) })),
    },
  ],
  radius() { return val(this, 'brush'); },
  begin(g, p) { flowerSpacer.spacing = Math.max(0.35, val(this, 'brush') * 0.55); flowerSpacer.reset(); flowerStagger = 0; this.move!(g, p); },
  move(g, p) {
    const r = val(this, 'brush'), size = val(this, 'size');
    const color = FLOWER_COLORS[val(this, 'colour')];
    for (const q of flowerSpacer.push({ x: p.x, z: p.z })) {
      const n = Math.max(1, Math.round(r * r * 1.6));
      for (let k = 0; k < n; k++) {
        const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * r;
        const x = q.x + Math.cos(a) * rr, z = q.z + Math.sin(a) * rr;
        if (onWater(g, x, z) || slope(g, x, z) > 0.7) continue;
        if (g.props.nearest(x, z, 0.3 * size, (o) => o.data.kind === 'daisy') < 0.22 * size) continue;
        g.addProp({
          kind: 'daisy', asset: 'daisy', x, z, y: g.world.heightAt(x, z), rot: rnd() * 6.28,
          scale: size * (0.75 + rnd() * 0.5), color: jitterColor(color, rnd, 0.08),
        }, 0.55 + rnd() * 0.3, (flowerStagger++ % 6) * 0.04);
      }
    }
  },
};

// ---------------- 灌木 ----------------
const bushSpacer = new Spacer(1.5);
const bush: Tool = {
  id: 'bush', key: '3', bg: '#3f7d55', icon: ICONS.bush,
  name: { zh: '灌木', en: 'Bushes' },
  controls: [
    { kind: 'slider', id: 'size', label: { zh: '大小', en: 'Size' }, min: 0.5, max: 2.2, step: 0.01, value: 1 },
    { kind: 'dots', id: 'colour', label: { zh: '颜色', en: 'Colour' }, value: 0, options: BUSH_COLORS.map((c, i) => ({ value: i, color: hex(c) })) },
    { kind: 'slider', id: 'density', label: { zh: '茂密', en: 'Density' }, min: 0, max: 1, step: 0.01, value: 0.5 },
  ],
  radius() { return val(this, 'size') * 1.3; },
  begin(g, p) { bushSpacer.spacing = val(this, 'size') * (2.2 - val(this, 'density') * 1.3); bushSpacer.reset(); this.move!(g, p); },
  move(g, p) {
    const s = val(this, 'size');
    for (const q of bushSpacer.push({ x: p.x, z: p.z })) {
      const x = q.x + (rnd() - 0.5) * s * 0.6, z = q.z + (rnd() - 0.5) * s * 0.6;
      if (onWater(g, x, z)) continue;
      g.addProp({
        kind: 'bush', asset: `bush${rnd() < 0.5 ? 0 : 1}`, x, z, y: g.world.heightAt(x, z) - 0.05, rot: rnd() * 6.28,
        scale: s * (0.8 + rnd() * 0.4), color: jitterColor(BUSH_COLORS[val(this, 'colour')], rnd, 0.12),
      }, 0.8);
    }
  },
};

// ---------------- 树 ----------------
const treeSpacer = new Spacer(3);
const tree: Tool = {
  id: 'tree', key: '4', bg: '#d9843b', icon: ICONS.tree,
  name: { zh: '树木', en: 'Trees' },
  controls: [
    { kind: 'slider', id: 'size', label: { zh: '大小', en: 'Size' }, min: 0.5, max: 2.6, step: 0.01, value: 1.2 },
    {
      kind: 'dots', id: 'kind', label: { zh: '种类', en: 'Kind' }, value: 0, options: [
        { value: 0, color: '#2f6e3c', title: { zh: '松树', en: 'Pine' } },
        { value: 1, color: '#58a04a', title: { zh: '阔叶树', en: 'Broadleaf' } },
      ],
    },
    { kind: 'dots', id: 'leaves', label: { zh: '叶色', en: 'Leaves' }, value: 0, options: LEAF_COLORS.map((c, i) => ({ value: i, color: hex(c) })) },
    { kind: 'slider', id: 'fullness', label: { zh: '茂密度', en: 'Fullness' }, min: 0, max: 1, step: 0.01, value: 0.7 },
  ],
  radius() { return val(this, 'size') * 1.4; },
  begin(g, p) { treeSpacer.spacing = val(this, 'size') * 3; treeSpacer.reset(); this.move!(g, p); },
  move(g, p) {
    const s = val(this, 'size');
    const kind = val(this, 'kind') === 0 ? 'pine' : 'broad';
    const full = Math.min(2, Math.floor(val(this, 'fullness') * 3));
    for (const q of treeSpacer.push({ x: p.x, z: p.z })) {
      const x = q.x, z = q.z;
      if (onWater(g, x, z)) continue;
      if (g.props.nearest(x, z, s * 2, (o) => o.data.kind === 'pine' || o.data.kind === 'broad') < s * 1.6) continue;
      g.addProp({
        kind, asset: `${kind}${full}`, x, z, y: g.world.heightAt(x, z) - 0.05, rot: rnd() * 6.28,
        scale: s * (0.88 + rnd() * 0.24), color: jitterColor(LEAF_COLORS[val(this, 'leaves')], rnd, 0.1),
      }, 1.3);
    }
  },
};

// ---------------- 石头（闭合成池塘） ----------------
const stoneSpacer = new Spacer(1);
let stoneTrail: P2[] = [];
let loopFrom = 0;
const stone: Tool = {
  id: 'stone', key: '5', bg: '#8f86b8', icon: ICONS.stone,
  name: { zh: '石头', en: 'Stones' },
  controls: [
    { kind: 'slider', id: 'size', label: { zh: '大小', en: 'Size' }, min: 0.4, max: 2.4, step: 0.01, value: 1 },
  ],
  radius() { return val(this, 'size') * 0.6; },
  begin(g, p) {
    stoneSpacer.spacing = val(this, 'size') * 0.95; stoneSpacer.reset();
    stoneTrail = []; loopFrom = 0;
    this.move!(g, p);
  },
  move(g, p) {
    const s = val(this, 'size');
    for (const q of stoneSpacer.push({ x: p.x, z: p.z })) {
      stoneTrail.push(q);
      const k = 0.8 + rnd() * 0.45;
      g.addProp({
        kind: 'stone', asset: `stone${Math.floor(rnd() * 4)}`, x: q.x + (rnd() - 0.5) * 0.15 * s, z: q.z + (rnd() - 0.5) * 0.15 * s,
        y: g.world.heightAt(q.x, q.z) - 0.06 * s, rot: rnd() * 6.28, scale: s * k,
        color: jitterColor(0xf1e7ef, rnd, 0.12),
      }, 0.45);
      // 笔迹与自己相交 → 石圈闭合 → 立即生成池塘
      // 或者笔尖回到起点附近（画了一个圈）
      const loop = detectSelfLoop(stoneTrail, loopFrom) ?? (stoneTrail.length - loopFrom >= 7 ? detectEndClosure(stoneTrail, loopFrom) : null);
      if (loop) {
        g.makePondFromLoop(loop, s);
        loopFrom = stoneTrail.length - 1;
      }
    }
  },
  end(g) {
    const loop = detectEndClosure(stoneTrail, loopFrom);
    if (loop) g.makePondFromLoop(loop, val(this, 'size'));
    stoneTrail = [];
  },
};

// ---------------- 小径 ----------------
const pathSpacer = new Spacer(0.4);
const path: Tool = {
  id: 'path', key: '6', bg: '#b77440', icon: ICONS.path,
  name: { zh: '小径', en: 'Path' },
  controls: [
    { kind: 'slider', id: 'width', label: { zh: '宽度', en: 'Width' }, min: 0.4, max: 4, step: 0.05, value: 1.1 },
    { kind: 'slider', id: 'soft', label: { zh: '柔和', en: 'Softness' }, min: 0, max: 1, step: 0.01, value: 0.4 },
  ],
  radius() { return val(this, 'width'); },
  begin(g, p) { pathSpacer.spacing = Math.max(0.2, val(this, 'width') * 0.3); pathSpacer.reset(); this.move!(g, p); },
  move(g, p) {
    const r = val(this, 'width'), soft = val(this, 'soft');
    for (const q of pathSpacer.push({ x: p.x, z: p.z })) {
      g.paintLayer(q.x, q.z, r, 0.85 - soft * 0.7, (d, i, f) => {
        const k = Math.min(1, f * 0.8);
        d[i + CH.DIRT] = Math.round(d[i + CH.DIRT] + (255 - d[i + CH.DIRT]) * k);
        d[i + CH.GRASS] = Math.round(d[i + CH.GRASS] * (1 - k));
        return true;
      });
    }
  },
};

// ---------------- 水 ----------------
const waterSpacer = new Spacer(0.8);
let waterPond: Pond | null = null;
const water: Tool = {
  id: 'water', key: '7', bg: '#4a8fd0', icon: ICONS.water,
  name: { zh: '水', en: 'Water' },
  controls: [
    { kind: 'slider', id: 'width', label: { zh: '宽度', en: 'Width' }, min: 0.8, max: 6, step: 0.05, value: 2.2 },
  ],
  radius() { return val(this, 'width'); },
  begin(g, p) { waterSpacer.spacing = Math.max(0.4, val(this, 'width') * 0.4); waterSpacer.reset(); waterPond = null; this.move!(g, p); },
  move(g, p) {
    for (const q of waterSpacer.push({ x: p.x, z: p.z })) waterPond = g.paintWater(q.x, q.z, val(this, 'width'), waterPond);
  },
  end() { waterPond = null; },
};

// ---------------- 橡皮 ----------------
const eraserSpacer = new Spacer(0.5);
const ERASE = { ALL: 0, PLANTS: 1, STONES: 2, WATER: 3, LIGHT: 4 };
const eraser: Tool = {
  id: 'eraser', key: '8', bg: '#e07a9a', icon: ICONS.eraser,
  name: { zh: '橡皮', en: 'Eraser' },
  controls: [
    { kind: 'slider', id: 'size', label: { zh: '大小', en: 'Size' }, min: 0.6, max: 8, step: 0.1, value: 2 },
    {
      kind: 'dots', id: 'target', label: { zh: '擦除', en: 'Erase' }, value: 0, options: [
        { value: ERASE.ALL, color: '#ffffff', title: { zh: '全部', en: 'All' } },
        { value: ERASE.PLANTS, color: '#6fbf4a', title: { zh: '植物', en: 'Plants' } },
        { value: ERASE.STONES, color: '#cfc6e6', title: { zh: '石头', en: 'Stones' } },
        { value: ERASE.WATER, color: '#5fb3e6', title: { zh: '水', en: 'Water' } },
        { value: ERASE.LIGHT, color: '#ffe066', title: { zh: '萤火虫', en: 'Fireflies' } },
      ],
    },
  ],
  radius() { return val(this, 'size'); },
  begin(g, p) { eraserSpacer.spacing = Math.max(0.3, val(this, 'size') * 0.3); eraserSpacer.reset(); this.move!(g, p); },
  move(g, p) {
    const r = val(this, 'size'), t = val(this, 'target');
    for (const q of eraserSpacer.push({ x: p.x, z: p.z })) {
      const plants = t === ERASE.ALL || t === ERASE.PLANTS;
      const stones = t === ERASE.ALL || t === ERASE.STONES;
      for (const pr of g.props.query(q.x, q.z, r)) {
        const isStone = pr.data.kind === 'stone';
        if ((isStone && stones) || (!isStone && plants)) g.removeProp(pr);
      }
      if (t === ERASE.PLANTS) {
        g.paintLayer(q.x, q.z, r, 0.5, (d, i, f) => {
          d[i + CH.GRASS] = Math.round(d[i + CH.GRASS] * (1 - f * 0.6));
          return true;
        });
      }
      if (t === ERASE.ALL || t === ERASE.WATER) g.eraseWater(q.x, q.z, r);
      if (t === ERASE.ALL || t === ERASE.LIGHT) {
        for (const s of g.fireflies.query(q.x, q.z, r)) g.removeSwarm(s);
        g.paintLayer(q.x, q.z, r * 1.3, 0.4, (d, i, f) => {
          if (!d[i + CH.GLOW]) return false;
          d[i + CH.GLOW] = Math.round(d[i + CH.GLOW] * (1 - f));
          return true;
        });
      }
    }
  },
};

// ---------------- 撤销 ----------------
const undo: Tool = {
  id: 'undo', key: 'z', bg: '#d9843b', icon: ICONS.undo, groupStart: true,
  name: { zh: '撤销', en: 'Undo' },
  controls: [],
  action(g) { g.undo(); },
};

// ---------------- 光（萤火虫） ----------------
const lightSpacer = new Spacer(2);
const light: Tool = {
  id: 'light', key: 'l', bg: '#c9902a', icon: ICONS.light, groupStart: true,
  name: { zh: '光', en: 'Light' },
  controls: [
    { kind: 'dial', id: 'dir', label: { zh: '月光方向', en: 'Moonlight' }, value: -0.9 },
    { kind: 'slider', id: 'size', label: { zh: '大小', en: 'Size' }, min: 0.3, max: 2, step: 0.01, value: 1 },
    { kind: 'slider', id: 'bright', label: { zh: '亮度', en: 'Brightness' }, min: 0.2, max: 2, step: 0.01, value: 1 },
    {
      kind: 'button', id: 'reset', label: { zh: '重置', en: 'Reset' }, icon: ICONS.reset, action(t, g) {
        for (const c of t.controls) {
          if (c.id === 'dir' && c.kind === 'dial') c.value = -0.9;
          if (c.id === 'size' && c.kind === 'slider') c.value = 1;
          if (c.id === 'bright' && c.kind === 'slider') c.value = 1;
        }
        t.changed?.(g, 'dir');
      },
    },
  ],
  radius() { return 1.2 + val(this, 'size') * 1.8; },
  changed(g, id) { if (id === 'dir') g.sky.azimuth = val(this, 'dir'); },
  begin(g, p) { lightSpacer.spacing = this.radius!() * 1.4; lightSpacer.reset(); this.move!(g, p); },
  move(g, p) {
    const size = val(this, 'size'), bright = val(this, 'bright');
    const r = this.radius!();
    for (const q of lightSpacer.push({ x: p.x, z: p.z })) {
      g.addSwarm({
        x: q.x, z: q.z, y: g.world.heightAt(q.x, q.z), radius: r * 0.9,
        count: Math.round(6 + r * r * 1.6), size: 0.6 + size * 0.8, bright: 0.5 + bright * 0.9, seed: Math.floor(rnd() * 1e9),
      });
      g.paintLayer(q.x, q.z, r * 1.6, 0.05, (d, i, f) => {
        const target = Math.min(255, Math.round(150 * bright));
        const nv = Math.max(d[i + CH.GLOW], Math.round(target * f));
        if (nv === d[i + CH.GLOW]) return false;
        d[i + CH.GLOW] = nv;
        return true;
      });
    }
  },
};

// ---------------- 风 ----------------
let windStart: THREE.Vector3 | null = null;
const wind: Tool = {
  id: 'wind', key: 'w', bg: '#3aa5a8', icon: ICONS.wind,
  name: { zh: '风', en: 'Wind' },
  controls: [
    { kind: 'slider', id: 'strength', label: { zh: '风力', en: 'Strength' }, min: 0, max: 1, step: 0.01, value: 0.45 },
    { kind: 'dial', id: 'dir', label: { zh: '风向', en: 'Direction' }, value: 0.64 },
  ],
  radius() { return 2.5; },
  changed(g) {
    g.windTarget.strength = val(this, 'strength');
    const a = val(this, 'dir');
    g.windTarget.dir.set(Math.cos(a), Math.sin(a));
  },
  begin(_g, p) { windStart = p.clone(); },
  move(g, p) {
    // 在地上拖动：拖动方向即风向，拖得越长越猛（松手后回落到滑块风力）
    if (!windStart) return;
    const dx = p.x - windStart.x, dz = p.z - windStart.z;
    const L = Math.hypot(dx, dz);
    if (L < 0.5) return;
    const a = Math.atan2(dz, dx);
    const c = this.controls.find((c) => c.id === 'dir');
    if (c && c.kind === 'dial') c.value = a;
    g.windTarget.dir.set(Math.cos(a), Math.sin(a));
    g.windGust = Math.min(1, L / 12);
  },
  end() { windStart = null; },
};

// ---------------- 日夜 ----------------
const daynight: Tool = {
  id: 'daynight', key: 'd', bg: '#5b4fa8', icon: ICONS.moon,
  name: { zh: '日夜', en: 'Day / Night' },
  controls: [],
  action(g) { g.sky.toggle(); },
};

export const TOOLS: Tool[] = [grass, flower, bush, tree, stone, path, water, eraser, undo, light, wind, daynight];

export function toolById(id: string): Tool | undefined {
  return TOOLS.find((t) => t.id === id);
}
