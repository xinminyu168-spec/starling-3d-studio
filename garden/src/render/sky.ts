// 天空、灯光、雾与昼夜过渡（约 1.5 秒渐变），以及远方漂浮的小岛。
import * as THREE from 'three';
import { PALETTE } from '../core/config';
import { mulberry32 } from '../core/noise';
import { U } from './uniforms';

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */`
uniform vec3 uTop; uniform vec3 uBottom; uniform float uNight; uniform float uTime;
varying vec3 vDir;
float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
void main(){
  float t = smoothstep(0.02, 0.7, vDir.y);
  vec3 c = mix(uBottom, uTop, t);
  // 稀疏星点（只在夜里、天空上半部）
  vec3 q = floor(vDir * 260.0);
  float s = step(0.9965, h(q)) * smoothstep(0.05, 0.4, vDir.y);
  float tw = 0.6 + 0.4 * sin(uTime * 2.0 + h(q + 1.0) * 30.0);
  c += vec3(0.85, 0.85, 1.0) * s * tw * uNight * 0.7;
  gl_FragColor = vec4(c, 1.0);
}`;

const lerpColor = (a: number, b: number, t: number, out: THREE.Color) =>
  out.setHex(a).lerp(new THREE.Color(b), t);

export class Sky {
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  fog: THREE.Fog;
  dome: THREE.Mesh;
  islands = new THREE.Group();
  /** 当前 0=昼 1=夜；目标值 */
  night = 1;
  target = 1;
  /** 月光/日光方位角（弧度），由光照拨盘控制 */
  azimuth = -0.9;
  elevation = 0.95;
  private skyMat: THREE.ShaderMaterial;
  bloom = PALETTE.night.bloom;
  fogColor = new THREE.Color();
  exposure = 1;

  constructor(scene: THREE.Scene, shadows: boolean) {
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = shadows;
    if (shadows) {
      const s = this.sun.shadow;
      s.mapSize.set(2048, 2048);
      const R = 45;
      s.camera.left = -R; s.camera.right = R; s.camera.top = R; s.camera.bottom = -R;
      s.camera.near = 1; s.camera.far = 220;
      s.bias = -0.0008;
      s.normalBias = 0.04;
      s.radius = 3;
    }
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.fog = new THREE.Fog(0x000000, 60, 160);
    scene.fog = this.fog;
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
      uniforms: { uTop: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() }, uNight: U.uNight, uTime: U.uTime },
      side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), this.skyMat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome);
    this.buildIslands();
    scene.add(this.islands);
    this.apply();
  }

  /** 远方漂浮小岛：紫色岩石锥 + 草顶，保留原作浮岛的美术语言。 */
  private buildIslands() {
    const rnd = mulberry32(7);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x6d55a8, flatShading: true, roughness: 0.9, fog: false });
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x5f9a45, flatShading: true, roughness: 0.9, fog: false });
    for (let i = 0; i < 9; i++) {
      const g = new THREE.Group();
      const r = 6 + rnd() * 14;
      const rock = new THREE.ConeGeometry(r, r * 1.6, 7, 2);
      rock.rotateX(Math.PI);
      rock.translate(0, -r * 0.8, 0);
      const top = new THREE.CylinderGeometry(r * 1.02, r * 0.95, r * 0.25, 7);
      g.add(new THREE.Mesh(rock, rockMat), new THREE.Mesh(top, grassMat));
      const a = rnd() * Math.PI * 2;
      const d = 330 + rnd() * 260;
      g.position.set(Math.cos(a) * d, 45 + rnd() * 90, Math.sin(a) * d);
      g.rotation.y = rnd() * 6;
      g.userData.phase = rnd() * 6;
      this.islands.add(g);
    }
  }

  setNight(isNight: boolean) { this.target = isNight ? 1 : 0; }
  toggle() { this.setNight(this.target < 0.5); }

  update(dt: number, focus: THREE.Vector3, camDist: number) {
    if (this.night !== this.target) {
      const step = dt / 1.5;
      this.night = this.target > this.night ? Math.min(this.target, this.night + step) : Math.max(this.target, this.night - step);
    }
    this.apply();
    // 雾随镜头距离变化：近处清晰，块边界被雾隐藏
    // 远端必须在已加载地形（约 150m）之内淡入天色，否则会看到世界边缘
    this.fog.far = Math.min(camDist * 2.4 + 70, camDist * 0.85 + 150);
    this.fog.near = Math.min(camDist * 1.1 + 20, this.fog.far * 0.55);
    // 阴影相机跟随焦点
    const el = this.elevation, az = this.azimuth;
    const dir = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    this.sun.position.copy(focus).addScaledVector(dir, 100);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
    this.dome.position.copy(focus);
    this.islands.position.set(focus.x * 0.85, 0, focus.z * 0.85);
    for (const isl of this.islands.children) {
      isl.position.y += Math.sin(U.uTime.value * 0.2 + isl.userData.phase) * 0.01;
    }
  }

  private apply() {
    const t = this.night;
    const s = t * t * (3 - 2 * t);
    const D = PALETTE.day, N = PALETTE.night;
    lerpColor(D.skyTop, N.skyTop, s, this.skyMat.uniforms.uTop.value);
    lerpColor(D.skyBottom, N.skyBottom, s, this.skyMat.uniforms.uBottom.value);
    lerpColor(D.fog, N.fog, s, this.fog.color);
    this.skyMat.uniforms.uBottom.value.copy(this.fog.color);
    this.fogColor.copy(this.fog.color);
    lerpColor(D.hemiSky, N.hemiSky, s, this.hemi.color);
    lerpColor(D.hemiGround, N.hemiGround, s, this.hemi.groundColor);
    this.hemi.intensity = D.hemiIntensity + (N.hemiIntensity - D.hemiIntensity) * s;
    lerpColor(D.sun, N.sun, s, this.sun.color);
    this.sun.intensity = D.sunIntensity + (N.sunIntensity - D.sunIntensity) * s;
    this.bloom = D.bloom + (N.bloom - D.bloom) * s;
    this.exposure = D.exposure + (N.exposure - D.exposure) * s;
    U.uNight.value = s;
    U.uGlowStrength.value = D.glow + (N.glow - D.glow) * s;
    for (const isl of this.islands.children) {
      for (const m of isl.children) {
        const mat = (m as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.emissive.copy(this.fog.color).multiplyScalar(0.55);
      }
    }
  }
}
