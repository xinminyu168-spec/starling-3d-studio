// P21 质量档：最高 = 平面反射 + 2K 阴影 + 全量晶柱/盐壳 + 180 盐尘；流畅 = 环境探针反射 + 1K 阴影 + 减量 + 40 盐尘。
// 看门狗只自动降档，不自动升档。降档先关反射和粒子，再减散布数量，最后才降像素比；地形和远景始终保留（P21：不删外围）。
export const TIERS = {
  high: { label: "最高", dpr: 1.5, shadow: 2048, refl: 0.5, columns: 1.0, crust: 1.0, dust: "high", bloom: true, dof: 14 },
  mid:  { label: "中", dpr: 1.25, shadow: 1536, refl: 0.35, columns: 0.8, crust: 0.7, dust: "mid", bloom: true, dof: 10 },
  low:  { label: "流畅", dpr: 1.0, shadow: 1024, refl: 0, columns: 0.6, crust: 0.45, dust: "low", bloom: false, dof: 0 },
};
export const ORDER = ["high", "mid", "low"];
export function initialTier() { const q = new URLSearchParams(location.search).get("q"); return q && TIERS[q] ? q : "high"; }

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
