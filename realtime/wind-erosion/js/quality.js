// P21 性能分级：三档画质 + 帧率看门狗（只会自动降档，不会自动升档，避免来回抖动）
// 降档顺序按手册：先减体积步数和尘埃，再减粒子数量，最后降像素比；岩柱结构始终保留。
export const TIERS = {
  high: { label: "高", dpr: 1.5, shadow: 2048, dustSteps: 12, dustShadow: 2, particles: "high", msaa: 4, bloom: true, sheets: true },
  mid:  { label: "中", dpr: 1.2, shadow: 1536, dustSteps: 8,  dustShadow: 1, particles: "mid",  msaa: 0, bloom: true, sheets: true },
  low:  { label: "流畅", dpr: 0.85, shadow: 1024, dustSteps: 5, dustShadow: 1, particles: "low", msaa: 0, bloom: false, sheets: false },
};
export const ORDER = ["high", "mid", "low"];

export function initialTier() {
  const q = new URLSearchParams(location.search).get("q");
  if (q && TIERS[q]) return q;
  return "high";      // 手册 P21/P22：默认高画质，再由看门狗按实测帧率安全降档
}

// 每 3 秒统计一次平均帧率；开场前 4 秒不算（着色器编译、贴图上传会卡）
export class Watchdog {
  constructor(onStepDown) {
    this.onStepDown = onStepDown; this.t = 0; this.frames = 0; this.warm = 4; this.cool = 0; this.enabled = true;
    this.fps = 0; this.subStep = 0;
  }
  tick(realDt) {
    this.frames++; this.t += realDt;
    if (this.t < 3) return;
    this.fps = this.frames / this.t; this.frames = 0; this.t = 0;
    if (this.warm > 0) { this.warm -= 3; return; }
    if (!this.enabled || this.cool > 0) { this.cool = Math.max(0, this.cool - 3); return; }
    if (this.fps < 40) { this.onStepDown(this.fps); this.cool = 6; }
  }
}
