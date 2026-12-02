// 镜头：默认约 40° 俯视的「玩具」视角；平移/缩放/旋转都带阻尼。
import * as THREE from 'three';

export class CameraRig {
  camera: THREE.PerspectiveCamera;
  focus = new THREE.Vector3(0, 0, 0);
  private goal = new THREE.Vector3(0, 0, 0);
  yaw = 0.35;
  private yawGoal = 0.35;
  pitch = 0.72;
  private pitchGoal = 0.72;
  dist = 46;
  private distGoal = 46;
  minDist = 10;
  maxDist = 120;
  keys = new Set<string>();

  constructor(aspect: number, private groundAt: (x: number, z: number) => number) {
    this.camera = new THREE.PerspectiveCamera(38, aspect, 0.3, 2500);
    this.apply();
  }

  /** 屏幕方向的平移（世界米）。 */
  pan(dx: number, dz: number) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    this.goal.x += dx * c + dz * s;
    this.goal.z += -dx * s + dz * c;
  }

  /** 按像素拖动平移。 */
  panPixels(px: number, py: number, viewH: number) {
    const k = (this.dist * 1.4) / viewH;
    this.pan(-px * k, -py * k / Math.max(0.5, Math.sin(this.pitch)));
  }

  zoom(factor: number) {
    this.distGoal = THREE.MathUtils.clamp(this.distGoal * factor, this.minDist, this.maxDist);
  }

  rotate(dyaw: number, dpitch = 0) {
    this.yawGoal += dyaw;
    this.pitchGoal = THREE.MathUtils.clamp(this.pitchGoal + dpitch, 0.35, 1.25);
  }

  setFocus(x: number, z: number, immediate = false) {
    this.goal.set(x, 0, z);
    if (immediate) { this.focus.x = x; this.focus.z = z; }
  }

  get goalDist() { return this.distGoal; }

  update(dt: number) {
    // 键盘平移
    const sp = this.dist * 0.9 * dt;
    let kx = 0, kz = 0;
    // 字母键留给画笔快捷键（与原作一致：W 风、D 昼夜、L 光），镜头用方向键
    if (this.keys.has('arrowup')) kz -= 1;
    if (this.keys.has('arrowdown')) kz += 1;
    if (this.keys.has('arrowleft')) kx -= 1;
    if (this.keys.has('arrowright')) kx += 1;
    if (kx || kz) this.pan(kx * sp, kz * sp);
    if (this.keys.has('q')) this.yawGoal += dt * 1.4;
    if (this.keys.has('e')) this.yawGoal -= dt * 1.4;
    const k = 1 - Math.pow(0.0015, dt);
    this.focus.x += (this.goal.x - this.focus.x) * k;
    this.focus.z += (this.goal.z - this.focus.z) * k;
    const gy = this.groundAt(this.focus.x, this.focus.z);
    this.focus.y += (gy - this.focus.y) * Math.min(1, dt * 4);
    this.yaw += (this.yawGoal - this.yaw) * k;
    this.pitch += (this.pitchGoal - this.pitch) * k;
    this.dist += (this.distGoal - this.dist) * k;
    this.apply();
  }

  private apply() {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const off = new THREE.Vector3(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp).multiplyScalar(this.dist);
    this.camera.position.copy(this.focus).add(off);
    // 避免镜头钻进山里
    const gy = this.groundAt(this.camera.position.x, this.camera.position.z) + 2;
    if (this.camera.position.y < gy) this.camera.position.y = gy;
    this.camera.lookAt(this.focus);
  }
}
