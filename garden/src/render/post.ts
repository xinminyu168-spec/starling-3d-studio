// 后期：bloom（夜里更强）+ 暗角 + 输出（色调映射 / sRGB）。低档位直接渲染。
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const VignetteShader = {
  uniforms: { tDiffuse: { value: null }, uStrength: { value: 0.35 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uStrength; varying vec2 vUv;
void main(){ vec4 c = texture2D(tDiffuse, vUv); vec2 d = vUv - 0.5; float v = 1.0 - dot(d, d) * uStrength * 2.2; gl_FragColor = vec4(c.rgb * v, c.a); }`,
};

export class Post {
  composer: EffectComposer | null = null;
  bloom: UnrealBloomPass | null = null;
  private vignette: ShaderPass | null = null;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.Camera, enabled: boolean) {
    if (enabled) this.enable();
  }

  enable() {
    if (this.composer) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    const c = new EffectComposer(this.renderer);
    c.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.8, 0.55, 0.78);
    c.addPass(this.bloom);
    this.vignette = new ShaderPass(VignetteShader);
    c.addPass(this.vignette);
    c.addPass(new OutputPass());
    this.composer = c;
  }

  disable() {
    this.composer?.dispose();
    this.composer = null;
    this.bloom = null;
  }

  setSize(w: number, h: number) {
    this.composer?.setSize(w, h);
  }

  render(bloomStrength: number) {
    if (this.composer && this.bloom) {
      this.bloom.strength = bloomStrength;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
