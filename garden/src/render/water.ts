// 水面渲染：每个池塘一块平面，着色器读蒙版纹理；从中心径向铺开、水位上涨。
import * as THREE from 'three';
import { COLORS } from '../core/config';
import { Pond, POND_RES } from '../world/pond';
import { U } from './uniforms';

const VERT = /* glsl */`
varying vec3 vWorld; varying vec2 vUv;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform sampler2D uMask; uniform float uTime; uniform float uGrow; uniform vec2 uCenter; uniform float uMaxR;
uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSky; uniform float uNight; uniform vec3 uGlowColor;
varying vec3 vWorld; varying vec2 vUv;
#include <fog_pars_fragment>
float h21(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y);
}
void main() {
  float m = texture2D(uMask, vUv).r;
  float d = length(vWorld.xz - uCenter);
  float reveal = uGrow * (uMaxR * 1.2 + 1.0) - d + (vnoise(vWorld.xz * 1.3) - 0.5) * 1.2;
  if (m < 0.5 || reveal < 0.0) discard;
  float edge = 1.0 - smoothstep(0.5, 0.66, m);
  float front = 1.0 - smoothstep(0.0, 0.9, reveal);
  vec2 p = vWorld.xz;
  float n1 = vnoise(p * 0.55 + vec2(uTime * 0.12, uTime * 0.09));
  float n2 = vnoise(p * 1.2 - vec2(uTime * 0.1, -uTime * 0.13));
  float rip = smoothstep(0.82, 0.9, sin((n1 * 0.7 + n2 * 0.3) * 18.0 + uTime * 0.6) * 0.5 + 0.5) * 0.32 * smoothstep(0.3, 0.7, n2);
  float depthT = smoothstep(0.5, 0.95, m);
  vec3 col = mix(uShallow, uDeep, depthT);
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);
  col = mix(col, uSky, fres * 0.55);
  col += rip * mix(vec3(0.35, 0.55, 0.5), vec3(0.25, 0.3, 0.5), uNight) * (0.6 + 0.4 * depthT);
  col = mix(col, vec3(0.92, 0.98, 0.95), edge * 0.55 + front * 0.6);
  col *= mix(1.0, 0.86, uNight);
  // 月光闪点
  float sp = pow(vnoise(p * 6.0 + uTime * 0.6), 18.0) * 6.0 * uNight;
  col += uGlowColor * sp * 0.25;
  float alpha = mix(0.86, 0.6, edge) ;
  gl_FragColor = vec4(col, alpha);
  #include <fog_fragment>
}`;

interface WaterMesh {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  tex: THREE.DataTexture;
  version: number;
}

export class WaterRenderer {
  group = new THREE.Group();
  private meshes = new Map<Pond, WaterMesh>();
  sky = new THREE.Color();

  constructor() { this.group.name = 'water'; }

  sync(ponds: Pond[]) {
    for (const [p, w] of this.meshes) {
      if (!ponds.includes(p)) {
        this.group.remove(w.mesh);
        w.mesh.geometry.dispose(); w.mat.dispose(); w.tex.dispose();
        this.meshes.delete(p);
      }
    }
    for (const p of ponds) {
      let w = this.meshes.get(p);
      if (!w) {
        w = this.create(p);
        this.meshes.set(p, w);
        this.group.add(w.mesh);
      }
      if (w.version !== p.version) this.refresh(p, w);
    }
  }

  private create(p: Pond): WaterMesh {
    const tex = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uMask: { value: tex },
        uGrow: { value: p.grow },
        uCenter: { value: new THREE.Vector2(p.cx, p.cz) },
        uMaxR: { value: 5 },
        uDeep: { value: new THREE.Color(COLORS.water) },
        uShallow: { value: new THREE.Color(COLORS.waterShallow) },
        uSky: { value: this.sky },
        uGlowColor: { value: new THREE.Color(0xfff6c8) },
      }]),
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    mat.uniforms.uTime = U.uTime;
    mat.uniforms.uNight = U.uNight;
    mat.uniforms.uSky = { value: this.sky };
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.renderOrder = 2;
    mesh.name = 'water:' + p.id;
    return { mesh, mat, tex, version: -1 };
  }

  private refresh(p: Pond, w: WaterMesh) {
    const data = new Uint8Array(p.w * p.h);
    for (let i = 0; i < data.length; i++) data[i] = Math.round(p.mask[i] * 255);
    w.tex.dispose();
    w.tex = new THREE.DataTexture(data, p.w, p.h, THREE.RedFormat, THREE.UnsignedByteType);
    w.tex.magFilter = THREE.LinearFilter;
    w.tex.minFilter = THREE.LinearFilter;
    w.tex.needsUpdate = true;
    w.mat.uniforms.uMask.value = w.tex;
    const sx = p.w * POND_RES, sz = p.h * POND_RES;
    w.mesh.geometry.dispose();
    const g = new THREE.PlaneGeometry(sx, sz);
    g.rotateX(-Math.PI / 2);
    // PlaneGeometry 旋转后 uv.y 方向与 z 相反，翻转 v
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    w.mesh.geometry = g;
    w.mesh.position.set(p.minX + sx / 2, p.level, p.minZ + sz / 2);
    w.mat.uniforms.uCenter.value.set(p.cx, p.cz);
    const b = p.activeBounds();
    const maxR = b ? Math.max(
      Math.hypot(b.minX - p.cx, b.minZ - p.cz), Math.hypot(b.maxX - p.cx, b.maxZ - p.cz),
      Math.hypot(b.minX - p.cx, b.maxZ - p.cz), Math.hypot(b.maxX - p.cx, b.minZ - p.cz)) : 5;
    w.mat.uniforms.uMaxR.value = maxR;
    w.version = p.version;
  }

  update(dt: number) {
    for (const [p, w] of this.meshes) {
      if (p.grow < 1) p.grow = Math.min(1, p.grow + dt / 3);
      const g = p.grow;
      w.mat.uniforms.uGrow.value = g;
      const e = 1 - Math.pow(1 - g, 3);
      w.mesh.position.y = p.level - (1 - e) * 0.45;
    }
  }
}
