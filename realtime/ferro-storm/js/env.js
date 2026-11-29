// P18 光与环境：程序化「影棚 HDR」
// 液态金属的形体靠反射读出来（A03）。环境里放看不见的大面积光：一块银白柔光箱、一条细长白光带、一条低位暖金光带、冷蓝渐变。
// 背景只显示暗色渐变和雾，光源只出现在反射里 —— 黑银灰为主，暖金只作点缀（A04）。
import * as THREE from "three";
import { shared } from "./materials.js";

const STUDIO = /* glsl */`
uniform float uStudio, uWarm, uCool;
float softRect(vec3 d, vec3 c, vec3 u, vec3 v, vec2 size, float soft){
  float k = dot(d, c); if (k <= 0.) return 0.;
  vec3 p = d / k - c; vec2 q = abs(vec2(dot(p, u), dot(p, v))) / size;
  return (1. - smoothstep(1. - soft, 1., q.x)) * (1. - smoothstep(1. - soft, 1., q.y));
}
vec3 studio(vec3 d, float lights){
  vec3 c = mix(vec3(.004, .006, .01), vec3(.03, .045, .07), smoothstep(-.3, .4, d.y));          // 冷蓝渐变（暗）
  c += vec3(.02, .035, .06) * pow(1. - abs(d.y), 6.) * uCool;                                   // 地平线冷光
  c += vec3(.05, .055, .065) * pow(max(dot(d, normalize(vec3(-.45, .25, .5))), 0.), 3.) * (1. - lights);   // 背景：主光方向一片极淡的亮区，不让天空是死平的
  // 大面积银白柔光箱：左上前方
  vec3 a = normalize(vec3(-.45, .75, .5));
  c += vec3(1.) * 9. * softRect(d, a, normalize(cross(a, vec3(0., 1., 0.))), normalize(cross(cross(a, vec3(0., 1., 0.)), a)), vec2(.55, .32), .35) * lights * uStudio;
  // 细长白光带：头顶横贯，形成沿尖峰连续流动的长高光
  vec3 b = normalize(vec3(.1, 1., -.25));
  c += vec3(.9, .95, 1.) * 5. * softRect(d, b, vec3(1., 0., 0.), normalize(cross(vec3(1., 0., 0.), b)), vec2(1.6, .045), .5) * lights * uStudio;
  // 低位长条柔光：正后方贴着地平线 —— 液海在主体前面反射出一道连续的亮带，尖峰成为亮带前的黑色剪影（A01 + A03）
  vec3 hb = normalize(vec3(-.1, .07, -1.));
  c += vec3(.85, .9, 1.) * 2.6 * softRect(d, hb, vec3(1., 0., 0.), normalize(cross(vec3(1., 0., 0.), hb)), vec2(1.5, .05), .7) * lights * uStudio;
  // 低位暖金光带：右后方，只给轮廓
  vec3 w = normalize(vec3(.75, .12, -.65));
  c += vec3(1., .62, .25) * 4.5 * softRect(d, w, normalize(cross(w, vec3(0., 1., 0.))), vec3(0., 1., 0.), vec2(.9, .06), .5) * lights * uWarm;
  return c;
}`;

export class Env {
  constructor(renderer, scene) {
    this.renderer = renderer; this.scene = scene;
    this.u = { uStudio: { value: 1 }, uWarm: { value: 1 }, uCool: { value: 1 } };
    const mk = lights => new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: this.u,
      vertexShader: "varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }",
      fragmentShader: `varying vec3 vD; ${STUDIO} void main(){ gl_FragColor = vec4(studio(normalize(vD), ${lights.toFixed(1)}), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
    this.backdrop = new THREE.Mesh(new THREE.SphereGeometry(300, 48, 24), mk(0));
    this.backdrop.renderOrder = -10; this.backdrop.frustumCulled = false; scene.add(this.backdrop);
    this.envScene = new THREE.Scene(); this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), mk(1)));
    this.pmrem = new THREE.PMREMGenerator(renderer);
    // 主光与柔光箱同方向；暖金轮廓光从右后低位来，不投影
    this.key = new THREE.DirectionalLight(0xf2f5ff, 2.2); this.key.castShadow = true;
    this.key.shadow.bias = -0.0004; this.key.shadow.normalBias = 0.03;
    const sc = this.key.shadow.camera; sc.left = -16; sc.right = 16; sc.top = 16; sc.bottom = -16; sc.near = 1; sc.far = 120;
    this.rim = new THREE.DirectionalLight(0xffb060, 1.1);
    scene.add(this.key, this.key.target, this.rim, this.rim.target);
    this.keyDir = new THREE.Vector3(-0.45, 0.75, 0.5).normalize();
    this.rimDir = new THREE.Vector3(0.75, 0.25, -0.65).normalize();
    shared.uSunDir.value.copy(this.keyDir);
    this.bake();
  }
  bake() {
    if (this.envRT) this.envRT.dispose();
    const tm = this.renderer.toneMapping; this.renderer.toneMapping = THREE.NoToneMapping;
    this.envRT = this.pmrem.fromScene(this.envScene, 0.0, 0.1, 100);
    this.renderer.toneMapping = tm;
    this.scene.environment = this.envRT.texture;
  }
  follow(center, camPos, size) {
    this.key.position.copy(center).addScaledVector(this.keyDir, 50); this.key.target.position.copy(center);
    this.rim.position.copy(center).addScaledVector(this.rimDir, 50); this.rim.target.position.copy(center);
    if (this.key.shadow.mapSize.x !== size) { this.key.shadow.mapSize.set(size, size); if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; } }
    this.backdrop.position.copy(camPos);
  }
}
