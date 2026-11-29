// P21 安卓实时引擎与分级：三档画质 + 帧率看门狗（只自动降档，不自动升档，避免来回抖动）
// 降档顺序：先减体积光步数和景深采样，再减透明物（孢子、苔藓、露珠），最后降像素比；菌菇结构始终保留。
export const TIERS = {
  high: { label: "高", dpr: 1.5, shadow: 2048, vol: 22, dof: 28, bloom: true, spores: "high", moss: "high", spor: "high", dewHQ: 60, fxaa: true },
  mid:  { label: "中", dpr: 1.15, shadow: 1536, vol: 14, dof: 18, bloom: true, spores: "mid", moss: "mid", spor: "mid", dewHQ: 30, fxaa: true },
  low:  { label: "流畅", dpr: 0.85, shadow: 1024, vol: 8, dof: 0, bloom: false, spores: "low", moss: "low", spor: "low", dewHQ: 0, fxaa: false },
};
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
