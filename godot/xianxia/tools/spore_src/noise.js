// 可复现的随机数与噪声。CPU 端（生成几何）和 GPU 端（着色器）各一份。
// 同一个种子 → 同一片森林：这是「程序化生成」可追溯、可复现的基础。（复用自 wind-erosion，增补了周期噪声和 curl 噪声）

export function rngOf(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const fract = x => x - Math.floor(x);
export const TAU = Math.PI * 2;

// 周期噪声：绕一圈（θ 从 0 到 2π）首尾完全接上，用于旋转曲面的角向起伏，菌盖不会出现接缝
export function periodicNoise(seed, harmonics = 4) {
  const r = rngOf(seed), terms = [];
  for (let k = 1; k <= harmonics; k++) terms.push({ k: k + Math.floor(r() * 2), a: (r() * 2 - 1) / k, ph: r() * TAU });
  const norm = terms.reduce((s, t) => s + Math.abs(t.a), 0) || 1;
  return th => terms.reduce((s, t) => s + t.a * Math.sin(t.k * th + t.ph), 0) / norm;
}

// 三维梯度噪声（Perlin 改进版），值域约 −1…1
export class Noise {
  constructor(seed) {
    const r = rngOf(seed);
    const p = [...Array(256).keys()];
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    this.p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.p[i] = p[i & 255];
  }
  static fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  static grad(h, x, y, z) {
    const u = h < 8 ? x : y, v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
  }
  n3(x, y, z) {
    const P = this.p, X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
    x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
    const u = Noise.fade(x), v = Noise.fade(y), w = Noise.fade(z);
    const A = P[X] + Y, AA = P[A] + Z, AB = P[A + 1] + Z, B = P[X + 1] + Y, BA = P[B] + Z, BB = P[B + 1] + Z, g = Noise.grad;
    return lerp(lerp(lerp(g(P[AA] & 15, x, y, z), g(P[BA] & 15, x - 1, y, z), u),
                     lerp(g(P[AB] & 15, x, y - 1, z), g(P[BB] & 15, x - 1, y - 1, z), u), v),
                lerp(lerp(g(P[AA + 1] & 15, x, y, z - 1), g(P[BA + 1] & 15, x - 1, y, z - 1), u),
                     lerp(g(P[AB + 1] & 15, x, y - 1, z - 1), g(P[BB + 1] & 15, x - 1, y - 1, z - 1), u), v), w);
  }
  n2(x, y) { return this.n3(x, y, 0.5); }
  fbm2(x, y, oct = 4) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += a * this.n2(x * f, y * f); f *= 2.03; a *= 0.5; } return s; }
  fbm3(x, y, z, oct = 3) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += a * this.n3(x * f, y * f, z * f); f *= 2.03; a *= 0.5; } return s; }
}

// GPU 端的噪声：哈希值噪声 + 分形叠加。只用于外观细节，不参与几何，所以不必和 CPU 完全一致。
export const GLSL_NOISE = /* glsl */`
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash13(i), hash13(i+vec3(1,0,0)), f.x), mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), f.x), mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), f.x), f.y), f.z); }
float vnoise2(vec2 x){ vec2 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), f.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), f.x), f.y); }
float fbm3(vec3 p){ float s = 0., a = .5; for(int i = 0; i < 4; i++){ s += a*vnoise3(p); p = p*2.03 + 7.1; a *= .5; } return s; }
float fbm2(vec2 p){ float s = 0., a = .5; for(int i = 0; i < 4; i++){ s += a*vnoise2(p); p = p*2.03 + 7.1; a *= .5; } return s; }
// 交错梯度噪声：给光线步进的起点做抖动，比白噪声更均匀
float ign(vec2 px){ return fract(52.9829189 * fract(dot(px, vec2(.06711056, .00583715)))); }
`;

// 旋度噪声（curl noise）：无散度的流场，孢子会打旋但不会聚成一团或散成真空
export const GLSL_CURL = /* glsl */`
vec3 vnoise3v(vec3 p){ return vec3(vnoise3(p), vnoise3(p + vec3(31.4, 17.1, 9.2)), vnoise3(p + vec3(-11.7, 41.3, 23.8))); }
vec3 curl3(vec3 p){
  const float e = .1;
  vec3 dx = vec3(e, 0., 0.), dy = vec3(0., e, 0.), dz = vec3(0., 0., e);
  vec3 px0 = vnoise3v(p - dx), px1 = vnoise3v(p + dx), py0 = vnoise3v(p - dy), py1 = vnoise3v(p + dy), pz0 = vnoise3v(p - dz), pz1 = vnoise3v(p + dz);
  return vec3((py1.z - py0.z) - (pz1.y - pz0.y), (pz1.x - pz0.x) - (px1.z - px0.z), (px1.y - px0.y) - (py1.x - py0.x)) / (2. * e);
}`;
