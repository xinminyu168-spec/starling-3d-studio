// P21 性能分级：三档画质 + 帧率看门狗（只会自动降档，不会自动升档，避免来回抖动）
// 降档顺序按手册：先减体积步数和尘埃，再减粒子数量，最后降像素比；岩柱结构始终保留。
export const TIERS = {
  high: { label: "高", dpr: 1.5, maxPixels: 2304000, shadow: 2048, dustSteps: 12, dustShadow: 2, dustJitter: 1, particles: "high", msaa: 4, post: true, bloom: true, sheets: true, pillarLOD: 1, smallRange: 30, mediumRange: 95, debrisLOD: 22 },
  mid:  { label: "中", dpr: 1.2, maxPixels: 1440000, shadow: 1536, dustSteps: 8, dustShadow: 1, dustJitter: .85, particles: "mid", msaa: 0, post: true, bloom: true, sheets: true, pillarLOD: .85, smallRange: 24, mediumRange: 80, debrisLOD: 18 },
  low:  { label: "流畅", dpr: 0.85, maxPixels: 810000, shadow: 1024, dustSteps: 5, dustShadow: 1, dustJitter: .65, particles: "low", msaa: 0, post: false, bloom: false, sheets: false, pillarLOD: .65, smallRange: 18, mediumRange: 65, debrisLOD: 14 },
};
export const ORDER = ["high", "mid", "low"];

export function initialTier(search = location.search, touch = matchMedia("(pointer: coarse)").matches) {
  const q = new URLSearchParams(search).get("q");
  if (q && Object.hasOwn(TIERS, q)) return q;
  return touch ? "mid" : "high"; // 手机优先稳定启动；显式画质参数仍优先
}
// 限制实际着色像素数，大屏平板/高分辨率屏不会绕过性能预算。
export function renderPixelRatio(width, height, deviceRatio, tier) {
  return Math.min(deviceRatio || 1, tier.dpr, Math.sqrt(tier.maxPixels / Math.max(1, width * height)));
}

// 每 3 秒统计一次平均帧率；开场前 4 秒不算（着色器编译、贴图上传会卡）
export class Watchdog {
  constructor(onStepDown) {
    this.onStepDown = onStepDown; this.t = 0; this.frames = 0; this.warm = 4; this.cool = 0; this.enabled = true;
    this.fps = 0; this.subStep = 0;
  }
  resetWindow() { this.t = 0; this.frames = 0; this.warm = 4; this.cool = 0; this.fps = 0; }
  tick(realDt) {
    if (!Number.isFinite(realDt) || realDt <= 0) return;
    this.frames++; this.t += realDt;
    if (this.t < 3) return;
    this.fps = this.frames / this.t; this.frames = 0; this.t = 0;
    if (this.warm > 0) { this.warm -= 3; return; }
    if (!this.enabled || this.cool > 0) { this.cool = Math.max(0, this.cool - 3); return; }
    if (this.fps < 40) { this.onStepDown(this.fps); this.cool = 6; }
  }
}
