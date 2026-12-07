// 开场过渡：镜头从沙暴里压低落到主镜头，同时整屏的沙幕顺着风向被吹散，露出岩柱林
import * as THREE from "three";
import { shared } from "./materials.js";
import { GLSL_NOISE, clamp, smoothstep } from "./noise.js";

export const INTRO_SECONDS = 7;

// 贴在屏幕上的沙幕：沿屏幕上的风向拉长成一缕缕流沙；uProg 0 → 完全遮住、1 → 散尽
export function makeVeil() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { ...shared, uProg: { value: 0 }, uAspect: { value: 1 }, uWindScreen: { value: new THREE.Vector2(1, 0) } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: /* glsl */`
      uniform float uTime, uProg, uAspect; uniform vec2 uWindScreen; uniform vec3 uFogColor, uFogSun;
      varying vec2 vUv;
      ${GLSL_NOISE}
      void main(){
        vec2 p = (vUv - .5) * vec2(uAspect, 1.);
        vec2 wd = normalize(uWindScreen), sd = vec2(-wd.y, wd.x);
        vec2 q = vec2(dot(p, wd), dot(p, sd));
        float n  = fbm2(vec2(q.x * 1.3 - uTime * .9, q.y * 5.));          // 大股沙流
        float n2 = fbm2(vec2(q.x * 3.2 - uTime * 2.4, q.y * 14.) + 7.);    // 细沙丝
        // 散开的前沿从上风侧扫向下风侧，边缘被沙流撕成丝状
        float halfW = .5 * max(uAspect, 1.);
        float front = mix(-halfW - .9, halfW + .9, uProg);
        float d = q.x - front + (n - .5) * .9 + (n2 - .5) * .3;
        float a = smoothstep(-.4, .3, d);
        a = max(a, 1. - smoothstep(0., .1, uProg));                          // 开头整屏都是沙
        float thin = smoothstep(.05, .35, uProg);                           // 刚开始不透光，散开时才出现缝隙
        a *= mix(1., mix(.55, 1., smoothstep(.25, .75, n2)), thin) * (1. - smoothstep(.88, 1., uProg));
        // 沙暴里面是暗的；沙变薄时阳光透进来，亮的沙丝顺着风一缕缕划过
        float lit = mix(.22, 1., smoothstep(.05, .75, uProg));
        float streak = smoothstep(.45, .85, n2) * .9 + smoothstep(.4, .9, n) * .5;
        vec3 c = mix(uFogColor * .55, uFogSun * 1.1, clamp(streak, 0., 1.) * .75) * lit;
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  mesh.frustumCulled = false; mesh.renderOrder = 999;
  return mesh;
}

// 镜头：从主镜头后上方的沙暴里沿弧线落下，落点就是主镜头
export class Intro {
  constructor(camera, controls, veil, endPose, { reducedMotion = false } = {}) {
    this.camera = camera; this.controls = controls; this.veil = veil; this.end = endPose;
    this.reduced = reducedMotion;
    this.k = 0; this.speed = 1; this.done = false;
    const e = endPose.p;
    this.p0 = new THREE.Vector3(e.x - 14, e.y + 32, e.z + 38);
    this.p1 = new THREE.Vector3(e.x - 6, e.y + 12, e.z + 18);          // 弧线的控制点
    this.t0 = new THREE.Vector3(endPose.t.x, endPose.t.y + 14, endPose.t.z - 50);
    controls.enabled = false;
    this.place(0);
  }
  skip() { this.speed = Math.max(this.speed, 6); }
  place(k) {
    const cam = this.camera.position, tgt = this.controls.target;
    if (this.reduced) { cam.copy(this.end.p); tgt.copy(this.end.t); return; }
    const e = k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2, u = 1 - e;
    cam.set(0, 0, 0).addScaledVector(this.p0, u * u).addScaledVector(this.p1, 2 * u * e).addScaledVector(this.end.p, e * e);
    tgt.lerpVectors(this.t0, this.end.t, smoothstep(0, 1, clamp(k * 1.15, 0, 1)));
  }
  // 每帧调用；返回 true 表示过渡结束
  update(dt, windScreen, aspect) {
    const dur = this.reduced ? 1.2 : INTRO_SECONDS;
    this.k = Math.min(1, this.k + dt * this.speed / dur);
    this.place(this.k);
    const u = this.veil.material.uniforms;
    u.uProg.value = this.reduced ? this.k : smoothstep(.1, .92, this.k);
    u.uAspect.value = aspect;
    if (windScreen.lengthSq() > 1e-6) u.uWindScreen.value.copy(windScreen);
    if (this.k >= 1) { this.done = true; this.veil.visible = false; this.controls.enabled = true; }
    return this.done;
  }
}
