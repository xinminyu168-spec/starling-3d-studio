// 全局常量与色板。

export const CHUNK = 48; // 块边长（米）
export const TERRAIN_SEG = 64; // 每块地形网格分段
export const LAYER_RES = 128; // 每块绘制层分辨率
export const LOAD_RADIUS = 3; // 地形加载半径（块）
export const GRASS_RADIUS = 2; // 草加载半径（块）

export type Quality = 'high' | 'low';

export const PALETTE = {
  night: {
    skyTop: 0x17153a,
    skyBottom: 0x302a5e,
    fog: 0x2a2650,
    hemiSky: 0xb4b0f6,
    hemiGround: 0x55487a,
    hemiIntensity: 2.0,
    sun: 0xe4dcff,
    sunIntensity: 1.9,
    bloom: 0.85,
    fireflies: 1,
    glow: 1,
    exposure: 1.0,
  },
  day: {
    skyTop: 0x7d79b8,
    skyBottom: 0xc2bde0,
    fog: 0xa9a4d2,
    hemiSky: 0xfff6e8,
    hemiGround: 0x7a76a0,
    hemiIntensity: 1.9,
    sun: 0xfff2d8,
    sunIntensity: 3.0,
    bloom: 0.22,
    fireflies: 0.08,
    glow: 0.15,
    exposure: 1.05,
  },
};

export const COLORS = {
  grassLow: 0x2c6234,
  grassHigh: 0x6aa13f,
  soil: 0x5f9a40,
  dirt: 0xb0703f,
  rock: 0x7a62b0,
  rockDark: 0x4e3f80,
  cliffSoil: 0x86593e,
  bladeRoot: 0x3c8636,
  bladeTip: 0xc2e562,
  glow: 0xd8ff7a,
  water: 0x3f9a8c,
  waterShallow: 0x8fd4bb,
};

export const LEAF_COLORS = [0x4a9a42, 0xb4d84e, 0x2c6e46, 0xc9a24e];
export const FLOWER_COLORS = [0xf7f4ea, 0xf3a5c8, 0xa58be8, 0xf4d55a];
export const BUSH_COLORS = [0x5aa64e, 0x8cba48, 0x9a7bd0];
