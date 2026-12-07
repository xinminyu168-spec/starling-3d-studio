// P14–P17：物理天空、太阳与阴影、环境反射；DustDensity + DustOptics 沙尘天幕（体积光线步进）
import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { shared } from "./materials.js";
import { GLSL_NOISE, lerp, clamp, smoothstep } from "./noise.js";

// 太阳颜色随高度角变化：越低越暖（3500–5000 K 的视觉参考，手册 P17）
export function sunColorFor(elevDeg) {
  const t = smoothstep(4, 32, elevDeg);
  return new THREE.Color().setRGB(1.0, lerp(0.62, 0.86, t), lerp(0.36, 0.7, t));
}

export class Atmosphere {
  constructor(renderer, scene, cfg) {
    this.renderer = renderer; this.scene = scene; this.cfg = cfg;
    this.sky = new Sky(); this.sky.scale.setScalar(4500);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 6; u.rayleigh.value = 1.8; u.mieCoefficient.value = 0.009; u.mieDirectionalG.value = 0.85;   // 偏浑浊的沙漠天空
    // 地平线附近混入和雾完全相同的沙尘色：远处地面和天空在同一种颜色里交汇，没有接缝
    u.uFogColor = shared.uFogColor; u.uFogSun = shared.uFogSun; u.uHaze = { value: 0.8 }; u.uTime = shared.uTime; u.uWindDir = shared.uWindDir;
    const fs = this.sky.material.fragmentShader;
    if (!fs.includes("gl_FragColor = vec4( retColor, 1.0 );")) console.warn("Sky.js 结构变了，地平线沙尘色未注入");
    this.sky.material.fragmentShader = fs
      .replace("void main() {", `uniform vec3 uFogColor; uniform vec3 uFogSun; uniform float uHaze; uniform float uTime; uniform vec2 uWindDir;
		${GLSL_NOISE}
		void main() {`)
      .replace("gl_FragColor = vec4( retColor, 1.0 );", `float hz = exp(-max(direction.y, 0.) * 3.5);
			float sunS = pow(max(cosTheta, 0.), 8.);
			vec3 hazeC = mix(uFogColor, uFogSun, sunS * .7);
			retColor = mix(retColor, hazeC, hz * uHaze);
			// 高空扬尘：沿风向拉长的几缕沙尘，让天幕上方的天空不空
			vec2 sp = direction.xz / max(direction.y, .05);
			vec2 wdir = normalize(uWindDir);
			vec2 su = vec2(dot(sp, wdir), dot(sp, vec2(-wdir.y, wdir.x)));
			float sn = vnoise2(su * vec2(.35, 2.2) + vec2(-uTime * .02, 0.)) * .65 + vnoise2(su * vec2(.9, 5.) + vec2(-uTime * .035, 3.)) * .35;
			float band = smoothstep(.52, .8, sn) * smoothstep(.03, .14, direction.y) * (1. - smoothstep(.3, .7, direction.y));
			retColor = mix(retColor, hazeC * 1.05, band * .5);
			gl_FragColor = vec4( retColor, 1.0 );`);
    scene.add(this.sky);
    this.skyScene = new THREE.Scene(); this.skyClone = new Sky(); this.skyClone.scale.setScalar(4500);
    this.skyClone.material = this.sky.material; this.skyScene.add(this.skyClone);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    // PMREM 要渲染到半精度浮点缓冲；设备不支持时不烘环境反射，只用太阳和天空直射
    this.sunDir = new THREE.Vector3();
    this.sun = new THREE.DirectionalLight(0xffffff, 3.2);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04;
    const sc = this.sun.shadow.camera; sc.left = -55; sc.right = 55; sc.top = 55; sc.bottom = -55; sc.near = 1; sc.far = 320;
    scene.add(this.sun, this.sun.target);
    this.envRT = null;
  }

  setSun(elevDeg, azimDeg, withEnv = true) {
    const phi = THREE.MathUtils.degToRad(90 - elevDeg), th = THREE.MathUtils.degToRad(azimDeg);
    this.sunDir.setFromSphericalCoords(1, phi, th);
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    const col = sunColorFor(elevDeg);
    this.sun.color.copy(col);
    this.sun.intensity = lerp(2.4, 4.2, smoothstep(3, 25, elevDeg));
    shared.uSunDir.value.copy(this.sunDir);
    shared.uSunColor.value.copy(col).multiplyScalar(this.sun.intensity / 3.2);
    // 雾的颜色：地平线附近的天空色；朝太阳方向偏暖
    const fe = smoothstep(5, 30, elevDeg);
    shared.uFogColor.value.setRGB(lerp(0.46, 0.64, fe), lerp(0.32, 0.5, fe), lerp(0.2, 0.37, fe));
    shared.uFogSun.value.copy(col).multiplyScalar(0.95);
    if (withEnv) this.bakeEnv();
  }
  // 环境反射：把同一片天空烘成 PMREM（材质的 IBL）。拖滑杆时不重烘，松手后再烘一次
  bakeEnv() {
    const r = this.renderer.extensions;
    if (!r.has("EXT_color_buffer_float") && !r.has("EXT_color_buffer_half_float")) return;
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.skyScene, 0.0, 1, 1000);
    this.scene.environment = this.envRT.texture;
  }

  // 阴影范围跟着视野中心走，阴影贴图分辨率由画质档决定
  follow(target, shadowSize) {
    this.sun.position.copy(target).addScaledVector(this.sunDir, 160);
    this.sun.target.position.copy(target);
    if (this.sun.shadow.mapSize.x !== shadowSize) {
      this.sun.shadow.mapSize.set(shadowSize, shadowSize);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    // 阴影贴图按纹素对齐，镜头移动时阴影边缘不闪
    const texel = (this.sun.shadow.camera.right - this.sun.shadow.camera.left) / shadowSize;
    this.sun.position.x = Math.round(this.sun.position.x / texel) * texel;
    this.sun.position.z = Math.round(this.sun.position.z / texel) * texel;
  }
}

// ---------------- 流沙天幕：有界盒子里的体积光线步进 ----------------
// DustDensity(p,t) → σ_t；DustOptics：透过率 T = exp(−σ_t·d)，Henyey-Greenstein 相函数算前向散射，
// 再用天上「云缝」遮罩给阳光挖出缝隙 → 沙尘里出现光束。
export function makeDustWall(cfg) {
  const D = cfg.dust;
  const [z0, z1] = D.wallZ;
  const box = new THREE.BoxGeometry(420, D.height, z1 - z0);
  box.translate(0, D.height / 2 - 4, (z0 + z1) / 2);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.FrontSide,
    uniforms: { ...shared, uBoxMin: { value: new THREE.Vector3(-210, -4, z0) }, uBoxMax: { value: new THREE.Vector3(210, D.height - 4, z1) },
      uDensity: { value: D.density }, uG: { value: D.anisotropy }, uSteps: { value: 12 }, uShadowSteps: { value: 2 }, uJitter: { value: 1 }, uFront: { value: z1 } },
    vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }",
    fragmentShader: /* glsl */`
      uniform float uTime, uWindSpeed, uWindDist, uGust, uDensity, uG, uSteps, uShadowSteps, uJitter, uFront, uFogDensity, uFogHeight;
      uniform vec2 uWindDir; uniform vec3 uSunDir, uSunColor, uFogColor, uFogSun, uBoxMin, uBoxMax;
      varying vec3 vW;
      ${GLSL_NOISE}
      vec2 boxHit(vec3 ro, vec3 rd){ vec3 inv = 1./rd; vec3 t0 = (uBoxMin - ro)*inv, t1 = (uBoxMax - ro)*inv;
        vec3 mn = min(t0,t1), mx = max(t0,t1); return vec2(max(max(mn.x,mn.y),mn.z), min(min(mx.x,mx.y),mx.z)); }
      // DustDensity：前沿由低频噪声塑形、沿风向推进；顶部是翻滚的「蘑菇头」轮廓；内部是成团的噪声
      float density(vec3 p){
        vec2 wd = normalize(uWindDir);
        vec3 q = p - vec3(wd.x, 0., wd.y) * uWindDist * .35;
        q.y -= uTime * .4;                                                     // 缓慢翻滚上升
        float b = vnoise3(q*.016)*.6 + vnoise3(q*.045 + 3.1)*.28 + vnoise3(q*.11 + 7.)*.12;
        float front = uFront - 12. - 22.*vnoise2(vec2(p.x*.011, uTime*.015));        // 前沿起伏
        float edge = 1. - smoothstep(front - 12., front + 10., p.z);
        float topH = 28. + 52.*vnoise2(vec2(p.x*.014 + 3.7, uTime*.01));         // 墙顶高度沿 x 起伏（28–80 m）
        float top = 1. - smoothstep(topH - 9., topH + 4., p.y + 22.*(b - .5));   // 顶部边缘更利落：花椰菜状的翻滚轮廓
        float foot = 1. + 1.6*exp(-max(p.y, 0.) / 14.);                          // 贴地处最浓：墙脚完全不透光
        return (.25 + 1.1*smoothstep(.34, .64, b)) * edge * top * foot;
      }
      // 阴影光线用的低配版：只取最低一层噪声（手机上省一半计算）
      float densityLo(vec3 p){
        vec2 wd = normalize(uWindDir);
        vec3 q = p - vec3(wd.x, 0., wd.y) * uWindDist * .35; q.y -= uTime * .4;
        float b = vnoise3(q*.016)*.6 + .2;
        float topH = 28. + 52.*vnoise2(vec2(p.x*.014 + 3.7, uTime*.01));
        return (.25 + 1.1*smoothstep(.28, .72, b)) * (1. - smoothstep(topH - 16., topH + 6., p.y));
      }
      float hg(float c, float g){ float g2 = g*g; return (1. - g2) / (12.566 * pow(1. + g2 - 2.*g*c, 1.5)); }
      // 云缝：把高空的一层噪声沿太阳方向投下来 → 光束
      float cloudGap(vec3 p){ vec2 uv = p.xz + uSunDir.xz / max(uSunDir.y, .08) * (160. - p.y);
        return mix(.18, 1., smoothstep(.42, .62, vnoise2(uv*.012 + uTime*.004) * .7 + vnoise2(uv*.035)*.3)); }
      void main(){
        vec3 ro = cameraPosition, rd = normalize(vW - ro);
        vec2 hit = boxHit(ro, rd);
        float t0 = max(hit.x, 0.), t1 = hit.y;
        if(t1 <= t0) discard;
        int N = int(uSteps);
        float dt = (t1 - t0) / uSteps;
        // 固定屏幕像素的采样相位：避免每帧重抽噪声造成整片天幕闪烁。
        // 低档向步长中点收敛，减少稀疏采样产生的颗粒感；不改变密度、轮廓或光照。
        float jitter = mix(.5, hash12(gl_FragCoord.xy), uJitter);
        float T = 1.; vec3 L = vec3(0.);
        float cosT = dot(rd, uSunDir);
        float phase = hg(cosT, uG) * 12.566;
        vec3 dustAlbedo = pow(vec3(.88,.70,.52), vec3(2.2));
        for(int i = 0; i < 16; i++){
          if(i >= N) break;
          vec3 p = ro + rd * (t0 + (float(i) + jitter) * dt);
          float d0 = density(p);
          float d = d0 * uDensity * uGust;
          if(d < 1e-5) continue;
          // 朝太阳方向估计光学厚度：近处走 1–2 步采样，再用「到盒子出口的距离 × 当前密度」估算剩下那段
          // → 墙体迎着镜头的一面是暗的，只有薄的边缘和顶部被逆光打亮（沙尘暴特有的金边）
          float sd = 0.;
          for(int j = 1; j <= 3; j++){ if(float(j) > uShadowSteps) break; sd += densityLo(p + uSunDir * float(j) * 9.); }
          float exitD = max(boxHit(p, uSunDir).y - uShadowSteps * 9., 0.);
          float Tsun = exp(-(sd * 9. + d0 * .45 * exitD) * uDensity * 1.25);
          vec3 amb = uFogColor * .5 * mix(.28, 1., smoothstep(-4., 60., p.y));    // 墙脚被上方的沙尘挡住天光，更暗
          vec3 Ls = uSunColor * 3.2 * phase * Tsun * cloudGap(p) + amb;
          float a = 1. - exp(-d * dt);
          L += T * a * Ls * dustAlbedo;
          T *= 1. - a;
          if(T < .02) break;
        }
        // 镜头到盒子之间的大气透视：和地面、岩柱用同一个公式（按入口点的距离和高度），远近物体的雾一致
        vec3 pe = ro + rd * t0;
        float f = 1. - exp(-t0 * uFogDensity * exp(-max(pe.y, 0.) * uFogHeight));
        vec3 fogc = mix(uFogColor, uFogSun, pow(max(cosT, 0.), 8.) * .7);
        L = mix(L, fogc * (1. - T), f);
        // 走后期时这里输出线性 HDR（下面两行不起作用）；直接上屏的降级路径里才做色调映射和 sRGB。先去预乘、映射完再乘回去
        float alpha = 1. - T;
        gl_FragColor = vec4(L / max(alpha, 1e-4), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= alpha;
      }`,
  });
  mat.premultipliedAlpha = true;
  mat.blending = THREE.CustomBlending; mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor;
  const mesh = new THREE.Mesh(box, mat);
  mesh.renderOrder = 5; mesh.frustumCulled = false;
  return mesh;
}

export { clamp };
