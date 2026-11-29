// P21 安卓实时引擎与分级：三档画质 + 帧率看门狗（只自动降档，不自动升档，避免来回抖动）
// 降档顺序：先减体积光步数和景深采样，再减透明物（孢子、苔藓、露珠），最后才降像素比；菌菇结构始终保留。
// 有 TAA 跨帧累积，采样数比没有 TAA 时少一半也看不出噪点；像素比只在「流畅」档才降到 1，而且仍然经过 TAA。
export const TIERS = {
  high: { label: "最高", dpr: 1.5, shadow: 2048, seg: 256, blobRes: 32, vol: 10, dof: 20, bloom: true, particles: "high", drops: 1.0, chains: 1.0 },
  mid:  { label: "中", dpr: 1.25, shadow: 1536, seg: 200, blobRes: 24, vol: 8, dof: 14, bloom: true, particles: "mid", drops: 0.7, chains: 0.7 },
  low:  { label: "流畅", dpr: 1.0, shadow: 1024, seg: 160, blobRes: 0, vol: 0, dof: 0, bloom: false, particles: "low", drops: 0.45, chains: 0.4 },
};
// 手册 P21 质量档：最高 = 高密度局部网格 + 实时等值面 + GPU 双缓冲微粒；流畅 = 低密度分块 + 预生成（冻结）液团 + 少量微粒
export const ORDER = ["high", "mid", "low"];

export function initialTier() {
  const q = new URLSearchParams(location.search).get("q");
  return q && TIERS[q] ? q : "high";      // 默认高画质，再由看门狗按实测帧率安全降档
}

// 每 3 秒统计一次平均帧率；开场前 4 秒不算（着色器编译、贴图上传会卡）
export class Watchdog {
  constructor(onStepDown) { this.onStepDown = onStepDown; this.t = 0; this.frames = 0; this.warm = 4; this.cool = 0; this.enabled = true; this.fps = 0; }
  tick(realDt) {
    this.frames++; this.t += realDt;
    if (this.t < 3) return;
    this.fps = this.frames / this.t; this.frames = 0; this.t = 0;
    if (this.warm > 0) { this.warm -= 3; return; }
    if (!this.enabled || this.cool > 0) { this.cool = Math.max(0, this.cool - 3); return; }
    if (this.fps < 28) { this.onStepDown(this.fps); this.cool = 6; }
  }
}
