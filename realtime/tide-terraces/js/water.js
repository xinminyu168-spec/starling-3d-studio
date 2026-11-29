// P14 水面光学（A05）。三池同相，水面是同一个平面 y = h(t) → 只需要一次平面反射。
// 高档：半分辨率镜像渲染（斜裁剪面，水下的东西不进反射），把它替换进 MeshStandardMaterial 的环境反射项，
//       菲涅尔和 BRDF 交给 three 的标准光照 —— 物理上和其他材质一致。流畅档：直接用天空 PMREM。
// 水深 = h − H（读同一张高度贴图），浅水 #79B7B3 → 深水 #376F76，0–1.5 m 渐变；近岸软边。
import * as THREE from "three";
import { shared, inject } from "./materials.js";

export class Water {
  constructor(renderer, scene, T, cfg) {
    this.renderer = renderer; this.scene = scene;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.virtual = new THREE.PerspectiveCamera(); this.virtual.matrixAutoUpdate = true;
    this.texMat = new THREE.Matrix4();
    this.u = { tRefl: { value: this.rt.texture }, uReflMat: { value: this.texMat }, uReflOn: { value: 1 } };
    this.scale = 0.5; this.enabled = true;
    const m = new THREE.MeshStandardMaterial({ name: "Water", color: 0xffffff, roughness: 0.035, metalness: 0, transparent: true, envMapIntensity: 1, depthWrite: false });
    inject(m, {
      extraUniforms: this.u,
      fragDecl: /* glsl */`
        uniform sampler2D tRefl; uniform mat4 uReflMat; uniform float uReflOn;
        vec3 gWN; float gDepth;`,
      color: /* glsl */`
        vec2 uvh = hUV(vWPos.xz);
        float Hb = inH(uvh) ? texture2D(tH, uvh).r : -5.;
        gDepth = max(vWPos.y - Hb, 0.);
        vec3 shallow = vec3(.19, .47, .45), deep = vec3(.04, .16, .18);           // #79B7B3 / #376F76 线性值（偏暗一点，反射才读得出）
        vec3 c = mix(shallow, deep, smoothstep(0., 1.5, gDepth));
        diffuseColor.rgb = mix(c * .55, vec3(.5), uGray);
        // 近岸软边：最浅处透明，看得见湿底；越深越不透明
        diffuseColor.a = mix(.0, 1., smoothstep(0., .06, gDepth)) * mix(.55, .97, smoothstep(.05, 1.1, gDepth));
        // 两组移动波纹叠加（幅度 0.01–0.04 m 的视觉等效）
        vec2 p1 = vWPos.xz * .9 + vec2(uTime * .05, uTime * .03), p2 = vWPos.xz * 2.7 + vec2(-uTime * .08, uTime * .06);
        float a = vnoise2(p1), b = vnoise2(p1 + vec2(.13, 0.)), c2 = vnoise2(p1 + vec2(0., .13));
        float d = vnoise2(p2), e = vnoise2(p2 + vec2(.13, 0.)), f = vnoise2(p2 + vec2(0., .13));
        float amp = mix(.6, 1., smoothstep(.0, .5, gDepth));
        gWN = normalize(vec3((a - b) * .5 + (d - e) * .25, 1., (a - c2) * .5 + (d - f) * .25) * vec3(amp, 1., amp));`,
      rough: "roughnessFactor = .035;",
      normal: "vec3 nW = gWN; normal = normalize((viewMatrix * vec4(nW, 0.)).xyz);",
    });
    // 把平面反射替换进环境反射项（three r160：lights_fragment_maps 里算 radiance）
    const ob = m.onBeforeCompile;
    m.onBeforeCompile = sh => {
      ob(sh);
      sh.fragmentShader = sh.fragmentShader.replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>
        if (uReflOn > .5) {
          vec4 rc = uReflMat * vec4(vWPos, 1.);
          rc.xy += gWN.xz * .06 * rc.w;
          radiance = texture2DProj(tRefl, rc).rgb;
        }
        // 浅滩的散射：太阳从水里透出一点青色
        irradiance += vec3(.02, .05, .05) * uSunColor * smoothstep(.1, 1., gDepth);`);
    };
    m.customProgramCacheKey = () => "Water";
    this.mat = m;
    // 两块水面：P1 + 联通渠 + P2 + 潮井；P3 单独一块（手册 A05 为 3 个水面，P1/P2 由渠相连合成一块）
    this.meshes = [[-40, 30, -10, 20], [16, 42, -33, -14]].map(([x0, x1, y0, y1], i) => {
      const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0, 1, 1); g.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(g, m); mesh.position.set((x0 + x1) / 2, 2, -(y0 + y1) / 2); mesh.name = `Water_${i}`; mesh.renderOrder = 2;
      mesh.userData.isWater = true; scene.add(mesh); return mesh;
    });
    this.level = 2;
    this.plane = new THREE.Plane(); this.clip = new THREE.Vector4(); this.q = new THREE.Vector4();
  }
  setLevel(h) { this.level = h; for (const m of this.meshes) m.position.y = h; }
  setSize(w, h) { this.rt.setSize(Math.max(1, Math.round(w * this.scale)), Math.max(1, Math.round(h * this.scale))); }
  setEnabled(on, scale) { this.enabled = on; this.u.uReflOn.value = on ? 1 : 0; if (scale) this.scale = scale; }

  // 平面反射：移植自 three 的 Reflector（虚拟相机 + 斜裁剪投影）
  render(camera, hide = []) {
    if (!this.enabled) return;
    const r = this.renderer, cam = this.virtual, n = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(0, this.level, 0);
    const camPos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const view = P.clone().sub(camPos);
    if (view.dot(n) > 0) return;                                      // 镜头在水面以下
    view.reflect(n).negate().add(P);
    const rot = new THREE.Matrix4().extractRotation(camera.matrixWorld);
    const look = new THREE.Vector3(0, 0, -1).applyMatrix4(rot).add(camPos);
    const target = P.clone().sub(look).reflect(n).negate().add(P);
    cam.position.copy(view); cam.up.set(0, 1, 0).applyMatrix4(rot).reflect(n); cam.lookAt(target);
    cam.far = camera.far; cam.near = camera.near; cam.updateMatrixWorld(); cam.projectionMatrix.copy(camera.projectionMatrix);
    this.texMat.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    this.plane.setFromNormalAndCoplanarPoint(n, P).applyMatrix4(cam.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const e = cam.projectionMatrix.elements;
    this.q.set((Math.sign(this.clip.x) + e[8]) / e[0], (Math.sign(this.clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    e[2] = this.clip.x; e[6] = this.clip.y; e[10] = this.clip.z + 1 - 0.003; e[14] = this.clip.w;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.layers.mask = camera.layers.mask; cam.layers.enable(0);
    const vis = [...this.meshes, ...hide].map(o => [o, o.visible]); vis.forEach(([o]) => (o.visible = false));
    const su = r.shadowMap.autoUpdate, tm = r.toneMapping; r.shadowMap.autoUpdate = false; r.toneMapping = THREE.NoToneMapping;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.rt); r.clear(); r.render(this.scene, cam);
    r.setRenderTarget(prev); r.shadowMap.autoUpdate = su; r.toneMapping = tm;
    vis.forEach(([o, v]) => (o.visible = v));
  }
}
