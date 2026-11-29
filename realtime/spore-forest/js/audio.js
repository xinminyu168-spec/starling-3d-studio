// 程序化环境声（可选，默认关）：林下的风声 + 偶尔的水滴声，全部用 WebAudio 现场合成，没有音频文件
export class Ambience {
  constructor() { this.ctx = null; this.on = false; this.timer = 0; }
  start() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      const ctx = this.ctx = new AC();
      this.master = ctx.createGain(); this.master.gain.value = 0; this.master.connect(ctx.destination);
      // 风：褐噪声 → 低通，低频起伏控制音量
      const len = ctx.sampleRate * 4, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      let last = 0; for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.2; }
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 420;
      const wg = ctx.createGain(); wg.gain.value = 0.35;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 0.18; lfo.connect(lg).connect(wg.gain);
      src.connect(lp).connect(wg).connect(this.master); src.start(); lfo.start();
      // 水滴的回声：短延迟 + 反馈
      this.delay = ctx.createDelay(1); this.delay.delayTime.value = 0.23;
      const fb = ctx.createGain(); fb.gain.value = 0.32; this.delay.connect(fb).connect(this.delay); this.delay.connect(this.master);
    }
    this.ctx.resume();
    this.master.gain.setTargetAtTime(0.5, this.ctx.currentTime, 0.6);
    this.on = true; this.scheduleDrip();
    return true;
  }
  stop() { if (!this.ctx) return; this.on = false; clearTimeout(this.timer); this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25); }
  drip() {
    const ctx = this.ctx, t = ctx.currentTime, f = 1100 + Math.random() * 1300;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.12);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g); g.connect(this.master); g.connect(this.delay); o.start(t); o.stop(t + 0.25);
  }
  scheduleDrip() { if (!this.on) return; this.timer = setTimeout(() => { this.drip(); this.scheduleDrip(); }, 1400 + Math.random() * 4200); }
}
