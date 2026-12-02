// 萤火虫：画笔放置的萤火虫群 + 镜头周围的环境萤火虫。Points + 加法混合 + bloom。
import * as THREE from 'three';
import { mulberry32 } from '../core/noise';
import { U } from '../render/uniforms';

export interface Swarm {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  count: number;
  size: number;
  bright: number;
  seed: number;
}

const VERT = /* glsl */`
uniform float uTime; uniform float uNight; uniform float uPixel; uniform vec3 uFocus; uniform float uAmbient;
attribute vec4 aParams; // seed, size, bright, radius
varying float vAlpha; varying float vBright;
void main() {
  float seed = aParams.x;
  vec3 p = position;
  if (uAmbient > 0.5) {
    // 环境萤火虫：在焦点周围的 80m 方框内循环
    p.xz = uFocus.xz + mod(p.xz - uFocus.xz + 40.0, 80.0) - 40.0;
    p.y += uFocus.y;
  }
  float t = uTime * (0.25 + fract(seed * 7.13) * 0.35);
  float r = aParams.w;
  p.x += sin(t + seed * 6.28) * r + sin(t * 2.3 + seed * 3.1) * r * 0.25;
  p.z += cos(t * 0.8 + seed * 4.1) * r + cos(t * 1.9 + seed * 9.7) * r * 0.25;
  p.y += sin(t * 1.3 + seed * 12.0) * 0.45 + 0.2;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float blink = 0.55 + 0.45 * sin(uTime * (1.5 + fract(seed * 3.7) * 2.0) + seed * 20.0);
  vBright = aParams.z * blink;
  vAlpha = mix(0.03, 1.0, uNight * uNight);
  gl_PointSize = aParams.y * uPixel * (0.7 + 0.3 * blink) / max(1.0, -mv.z);
}`;

const FRAG = /* glsl */`
uniform vec3 uColor;
varying float vAlpha; varying float vBright;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float core = smoothstep(0.18, 0.0, d);
  float halo = smoothstep(0.5, 0.0, d) * 0.35;
  float a = (core + halo) * vAlpha;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor * (core * 3.2 + halo) * vBright, a);
}`;

function makeMaterial(ambient: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: U.uTime,
      uNight: U.uNight,
      uFocus: U.uFocus,
      uPixel: { value: 300 },
      uAmbient: { value: ambient ? 1 : 0 },
      uColor: { value: new THREE.Color(0xe6ff8c) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export class Fireflies {
  group = new THREE.Group();
  swarms: Swarm[] = [];
  private points: THREE.Points;
  private ambient: THREE.Points;
  private mat = makeMaterial(false);
  private ambMat = makeMaterial(true);
  private nextId = 1;
  private dirty = true;

  constructor(ambientCount = 260) {
    this.group.name = 'fireflies';
    this.points = new THREE.Points(new THREE.BufferGeometry(), this.mat);
    this.points.frustumCulled = false;
    this.group.add(this.points);
    // 环境萤火虫
    const rnd = mulberry32(99);
    const pos = new Float32Array(ambientCount * 3);
    const par = new Float32Array(ambientCount * 4);
    for (let i = 0; i < ambientCount; i++) {
      pos[i * 3] = rnd() * 80 - 40;
      pos[i * 3 + 1] = 0.6 + rnd() * 3.5;
      pos[i * 3 + 2] = rnd() * 80 - 40;
      par.set([rnd(), 0.7 + rnd() * 0.6, 0.5 + rnd() * 0.6, 0.6 + rnd() * 1.5], i * 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aParams', new THREE.BufferAttribute(par, 4));
    this.ambient = new THREE.Points(g, this.ambMat);
    this.ambient.frustumCulled = false;
    this.group.add(this.ambient);
  }

  setPixelRatio(heightPx: number) {
    this.mat.uniforms.uPixel.value = heightPx * 0.9;
    this.ambMat.uniforms.uPixel.value = heightPx * 0.8;
  }

  add(s: Omit<Swarm, 'id'>): Swarm {
    const sw: Swarm = { ...s, id: this.nextId++ };
    this.swarms.push(sw);
    this.dirty = true;
    return sw;
  }

  restore(s: Swarm) {
    if (!this.swarms.includes(s)) this.swarms.push(s);
    this.nextId = Math.max(this.nextId, s.id + 1);
    this.dirty = true;
  }

  remove(s: Swarm) {
    this.swarms = this.swarms.filter((x) => x !== s);
    this.dirty = true;
  }

  query(x: number, z: number, r: number): Swarm[] {
    return this.swarms.filter((s) => Math.hypot(s.x - x, s.z - z) <= r + s.radius * 0.5);
  }

  clear() { this.swarms = []; this.dirty = true; }

  update() {
    if (!this.dirty) return;
    this.dirty = false;
    let n = 0;
    for (const s of this.swarms) n += s.count;
    const pos = new Float32Array(n * 3);
    const par = new Float32Array(n * 4);
    let i = 0;
    for (const s of this.swarms) {
      const rnd = mulberry32(s.seed);
      for (let k = 0; k < s.count; k++, i++) {
        const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * s.radius;
        pos[i * 3] = s.x + Math.cos(a) * rr;
        pos[i * 3 + 1] = s.y + 0.3 + rnd() * 1.6;
        pos[i * 3 + 2] = s.z + Math.sin(a) * rr;
        par[i * 4] = rnd();
        par[i * 4 + 1] = s.size * (0.7 + rnd() * 0.6);
        par[i * 4 + 2] = s.bright * (0.6 + rnd() * 0.6);
        par[i * 4 + 3] = 0.3 + rnd() * Math.min(1.6, s.radius * 0.35);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aParams', new THREE.BufferAttribute(par, 4));
    this.points.geometry.dispose();
    this.points.geometry = g;
  }

  get count() {
    return this.swarms.reduce((a, s) => a + s.count, 0);
  }
}
