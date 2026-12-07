// Integrate the uniform gust field exactly over a time interval (metres).
// The speed argument is held constant only for that interval; changing it
// never rewrites the distance already travelled.
const TAU = 2 * Math.PI;
export function gustFactor(t, period, amp) {
  return 1 + amp * (0.6 * Math.sin(TAU * t / period) +
    0.4 * Math.sin(TAU * t / (period * 0.37) + 1.3));
}
export function windTravel(from, to, speed, period, amp) {
  const w1 = TAU / period, w2 = TAU / (period * 0.37);
  return speed * ((to - from) + amp * (
    0.6 * (Math.cos(w1 * from) - Math.cos(w1 * to)) / w1 +
    0.4 * (Math.cos(w2 * from + 1.3) - Math.cos(w2 * to + 1.3)) / w2));
}
export class WindTravel {
  constructor(period, amp, speed, time = 0) {
    this.period = period; this.amp = amp;
    this.seek(time, speed);
  }
  // Debug time seek: deterministic constant-speed history from t=0.
  seek(time, speed) {
    this.time = time;
    this.distance = windTravel(0, time, speed, this.period, this.amp);
    return this.distance;
  }
  advanceTo(time, speed) {
    this.distance += windTravel(this.time, time, speed, this.period, this.amp);
    this.time = time;
    return this.distance;
  }
}
