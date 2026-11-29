// P15 / A08 局部盐尘：镜头附近少量颗粒，低速水平漂移（0.1–0.35 m/s），寿命 2–4 s，随距离衰减，禁止全屏亮点。
// 只有 ≤180 个，CPU 更新就够；固定步长 1/60 s、每帧最多 4 个子步（30/60 fps 结果一致）。
import * as THREE from "three";
import { rngOf, lerp } from "./noise.js";
import { shared } from "./materials.js";

export class Dust {
  constructor(T, cfg) {
    this.T = T; this.cfg = cfg.dust; this.max = cfg.dust.high; this.rnd = rngOf(cfg.seed + 99);
    this.p = new Float32Array(this.max * 3); this.v = new Float32Array(this.max * 3); this.age = new Float32Array(this.max); this.life = new Float32Array(this.max);
    this.alpha = new Float32Array(this.max);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.p, 3)); g.setAttribute("aAlpha", new THREE.BufferAttribute(this.alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uSunColor: shared.uSunColor, uSunDir: shared.uSunDir, uPx: { value: 1 }, uViewH: { value: 800 } },
      vertexShader: /* glsl */`
        attribute float aAlpha; uniform float uPx, uViewH; uniform vec3 uSunDir; varying float vA; varying float vF;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv;
          float d = -mv.z; gl_PointSize = clamp(.035 * uViewH * projectionMatrix[1][1] / max(d, .1), 1., 6. * uPx);
          vA = aAlpha * (1. - smoothstep(6., 14., d)) * smoothstep(.4, 1.2, d);
          vec3 V = normalize(cameraPosition - (modelMatrix * vec4(position, 1.)).xyz); vF = .35 + 1.6 * pow(max(dot(-V, uSunDir), 0.), 6.); }`,
      fragmentShader: /* glsl */`
        uniform vec3 uSunColor; varying float vA; varying float vF;
        void main(){ vec2 q = gl_PointCoord - .5; float r = dot(q, q); if (r > .25) discard;
          gl_FragColor = vec4(uSunColor * vec3(1., .93, .8) * vF * .5 * vA * (1. - r * 4.), 1.); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.name = "SaltDust";
    this.count = this.max; this.acc = 0; this.wind = new THREE.Vector2(0.8, 0.6).normalize();
    for (let i = 0; i < this.max; i++) this.spawn(i, new THREE.Vector3(), true);
  }
  setCount(n) { this.count = Math.min(n, this.max); this.points.geometry.setDrawRange(0, this.count); }
  spawn(i, c, fresh) {
    const r = this.rnd, a = r() * Math.PI * 2, d = lerp(0.6, 11, Math.sqrt(r()));
    const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d, h = this.T.heightW(x, z);
    this.p[i * 3] = x; this.p[i * 3 + 1] = h + lerp(0.05, 1.7, r() ** 1.6); this.p[i * 3 + 2] = z;
    const sp = lerp(this.cfg.speed[0], this.cfg.speed[1], r());
    this.v[i * 3] = this.wind.x * sp; this.v[i * 3 + 1] = (r() - 0.5) * 0.04; this.v[i * 3 + 2] = this.wind.y * sp;
    this.life[i] = lerp(this.cfg.life[0], this.cfg.life[1], r()); this.age[i] = fresh ? r() * this.life[i] : 0;
  }
  update(dt, camPos) {
    this.acc = Math.min(this.acc + dt, 4 / 60);
    while (this.acc >= 1 / 60) {
      this.acc -= 1 / 60; const h = 1 / 60;
      for (let i = 0; i < this.count; i++) {
        this.age[i] += h;
        if (this.age[i] > this.life[i]) { this.spawn(i, camPos, false); continue; }
        const k = i * 3;
        this.p[k] += this.v[k] * h; this.p[k + 1] += this.v[k + 1] * h; this.p[k + 2] += this.v[k + 2] * h;
        this.v[k + 1] += Math.sin(this.age[i] * 2.3 + i) * 0.01 * h;
      }
    }
    for (let i = 0; i < this.count; i++) { const t = this.age[i] / this.life[i]; this.alpha[i] = Math.sin(Math.PI * Math.min(1, t)) ** 1.5; }
    this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.aAlpha.needsUpdate = true;
  }
}
