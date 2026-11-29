// P16 环境介质 · P17 灯光：Preetham 物理天空（复用风蚀之境 Atmosphere 的做法）、低角度太阳 + 阴影、
// 同一片天空烘成 PMREM 作为冷色环境光和反射、B/C 两处暖色引导光。
import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { shared } from "./materials.js";
import { lerp, smoothstep } from "./noise.js";

export function sunColorFor(elevDeg) {
  const t = smoothstep(4, 40, elevDeg);
  return new THREE.Color().setRGB(1.0, lerp(0.7, 0.9, t), lerp(0.48, 0.76, t));
}

export class Atmosphere {
  constructor(renderer, scene, cfg) {
    this.renderer = renderer; this.scene = scene; this.cfg = cfg;
    this.sky = new Sky(); this.sky.scale.setScalar(4500);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 3.2; u.rayleigh.value = 1.25; u.mieCoefficient.value = 0.0045; u.mieDirectionalG.value = 0.82;   // 干净的海边天空
    u.uFogColor = shared.uFogColor; u.uFogSun = shared.uFogSun; u.uHaze = { value: 0.55 };
    const fs = this.sky.material.fragmentShader;
    if (!fs.includes("gl_FragColor = vec4( retColor, 1.0 );")) console.warn("Sky.js 结构变了，地平线雾色未注入");
    // 地平线附近混入和雾完全相同的颜色：远脊、地表和天空在同一种颜色里交汇
    this.sky.material.fragmentShader = fs
      .replace("void main() {", "uniform vec3 uFogColor; uniform vec3 uFogSun; uniform float uHaze;\nvoid main() {")
      .replace("gl_FragColor = vec4( retColor, 1.0 );", `float hz = exp(-max(direction.y, 0.) * 9.);
        vec3 hazeC = mix(uFogColor, uFogSun, pow(max(cosTheta, 0.), 8.) * .6) * 1.0;
        retColor = mix(retColor, hazeC, hz * uHaze);
        gl_FragColor = vec4( retColor, 1.0 );`);
    this.sky.material.depthWrite = false;
    scene.add(this.sky);
    this.skyScene = new THREE.Scene(); const sc2 = new Sky(); sc2.scale.setScalar(4500); sc2.material = this.sky.material; this.skyScene.add(sc2);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.sunDir = new THREE.Vector3();
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true; this.sun.shadow.bias = -0.0003; this.sun.shadow.normalBias = 0.035;
    const s = this.sun.shadow.camera; s.left = -42; s.right = 42; s.top = 42; s.bottom = -42; s.near = 1; s.far = 400;
    scene.add(this.sun, this.sun.target);
    // 暖色引导光：只照 B（晶柱林）和 C（潮井）附近（P17：局部暖光仅引导 B/C）
    this.guides = cfg.nodes.filter(n => n.id === "B" || n.id === "C").map(n => {
      const l = new THREE.PointLight(new THREE.Color(cfg.light.warm), 0, 16, 2); l.position.set(n.p[0], n.p[2] + 2.4, -n.p[1]); scene.add(l); return l;
    });
    this.envRT = null;
  }
  setSun(elevDeg, azimDeg, withEnv = true) {
    this.elev = elevDeg; this.azim = azimDeg;
    this.sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elevDeg), THREE.MathUtils.degToRad(azimDeg));
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    const col = sunColorFor(elevDeg);
    this.sun.color.copy(col); this.sun.intensity = lerp(2.2, 3.6, smoothstep(5, 30, elevDeg));
    shared.uSunDir.value.copy(this.sunDir);
    shared.uSunColor.value.copy(col).multiplyScalar(this.sun.intensity / 3);
    // 雾：海边的灰蓝空气，朝太阳方向偏暖
    shared.uFogColor.value.setRGB(0.42, 0.5, 0.56);
    shared.uFogSun.value.copy(col).multiplyScalar(0.95);
    for (const g of this.guides) g.intensity = 14 * (1 - smoothstep(25, 45, elevDeg));
    if (withEnv) this.bakeEnv();
  }
  bakeEnv() {
    if (this.envRT) this.envRT.dispose();
    const tm = this.renderer.toneMapping; this.renderer.toneMapping = THREE.NoToneMapping;
    this.envRT = this.pmrem.fromScene(this.skyScene, 0.0, 1, 1000);
    this.renderer.toneMapping = tm;
    this.scene.environment = this.envRT.texture;
  }
  follow(target, shadowSize) {
    this.sun.position.copy(target).addScaledVector(this.sunDir, 180); this.sun.target.position.copy(target);
    if (this.sun.shadow.mapSize.x !== shadowSize) {
      this.sun.shadow.mapSize.set(shadowSize, shadowSize);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    const texel = (this.sun.shadow.camera.right - this.sun.shadow.camera.left) / shadowSize;   // 纹素对齐，移动时阴影边缘不闪
    this.sun.position.x = Math.round(this.sun.position.x / texel) * texel; this.sun.position.z = Math.round(this.sun.position.z / texel) * texel;
  }
}
