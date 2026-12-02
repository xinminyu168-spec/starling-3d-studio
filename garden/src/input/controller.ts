// 输入：鼠标/触屏作画、镜头操作、快捷键，以及贴地的笔刷圆环 + 十字准星。
import * as THREE from 'three';
import type { Game } from '../game';
import type { UI } from '../ui/ui';
import { TOOLS } from '../tools/tools';

const RING_SEG = 64;

export class Controller {
  ring: THREE.LineLoop;
  private ringPos: Float32Array;
  private cross: HTMLDivElement;
  private painting = false;
  private paintPointer = -1;
  private camDrag: { id: number; mode: 'pan' | 'rotate'; x: number; y: number } | null = null;
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; a: number; cx: number; cy: number } | null = null;
  private pendingTouch: { id: number; t: number; ev: PointerEvent } | null = null;
  private lastHit: THREE.Vector3 | null = null;
  private hover: { x: number; y: number } | null = null;
  private space = false;
  enabled = true;

  constructor(private game: Game, private ui: UI, private canvas: HTMLCanvasElement) {
    this.ringPos = new Float32Array(RING_SEG * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.ringPos, 3));
    const mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false, fog: false });
    this.ring = new THREE.LineLoop(g, mat);
    this.ring.frustumCulled = false;
    this.ring.renderOrder = 20;
    this.ring.visible = false;
    game.scene.add(this.ring);
    this.cross = document.createElement('div');
    this.cross.className = 'crosshair';
    document.body.append(this.cross);

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.moveEv(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e, true));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.game.rig.zoom(Math.pow(1.0015, e.deltaY)); }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.cross.style.display = 'none'; });
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => { this.game.rig.keys.clear(); this.space = false; });
  }

  private ndc(x: number, y: number) {
    const r = this.canvas.getBoundingClientRect();
    return { x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1 };
  }

  private hit(x: number, y: number): THREE.Vector3 | null {
    const n = this.ndc(x, y);
    return this.game.raycastGround(n.x, n.y);
  }

  private down(e: PointerEvent) {
    if (!this.enabled) return;
    this.canvas.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touches.size === 1) {
        // 稍等一下再开始作画：若第二根手指很快落下，则是镜头手势
        this.pendingTouch = { id: e.pointerId, t: performance.now(), ev: e };
      } else if (this.touches.size === 2) {
        this.pendingTouch = null;
        if (this.painting) { this.game.cancelEdit(); this.painting = false; this.paintPointer = -1; }
        this.pinch = this.pinchState();
      }
      return;
    }
    if (e.button === 2 || (e.button === 0 && (this.space || e.shiftKey))) {
      this.camDrag = { id: e.pointerId, mode: 'pan', x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button === 1) {
      e.preventDefault();
      this.camDrag = { id: e.pointerId, mode: 'rotate', x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button === 0) this.startPaint(e);
  }

  private startPaint(e: PointerEvent) {
    const tool = this.ui.active;
    if (!tool.begin) return;
    const p = this.hit(e.clientX, e.clientY);
    if (!p) return;
    this.painting = true;
    this.paintPointer = e.pointerId;
    this.game.beginEdit(tool.id);
    tool.begin(this.game, p);
    this.lastHit = p;
  }

  private moveEv(e: PointerEvent) {
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pendingTouch && this.pendingTouch.id === e.pointerId) {
        const dx = e.clientX - this.pendingTouch.ev.clientX, dy = e.clientY - this.pendingTouch.ev.clientY;
        if (Math.hypot(dx, dy) > 6 || performance.now() - this.pendingTouch.t > 90) {
          const pe = this.pendingTouch.ev;
          this.pendingTouch = null;
          this.startPaint(pe);
        }
      }
      if (this.touches.size === 2 && this.pinch) {
        const s = this.pinchState();
        this.game.rig.zoom(this.pinch.d / Math.max(1, s.d));
        this.game.rig.rotate(s.a - this.pinch.a);
        this.game.rig.panPixels(s.cx - this.pinch.cx, s.cy - this.pinch.cy, this.canvas.clientHeight);
        this.pinch = s;
        return;
      }
    }
    if (this.camDrag && this.camDrag.id === e.pointerId) {
      const dx = e.clientX - this.camDrag.x, dy = e.clientY - this.camDrag.y;
      this.camDrag.x = e.clientX; this.camDrag.y = e.clientY;
      if (this.camDrag.mode === 'pan') this.game.rig.panPixels(dx, dy, this.canvas.clientHeight);
      else this.game.rig.rotate(-dx * 0.006, dy * 0.004);
      return;
    }
    const overCanvas = e.target === this.canvas || this.painting;
    if (e.pointerType !== 'touch') {
      this.hover = overCanvas ? { x: e.clientX, y: e.clientY } : null;
      this.cross.style.display = overCanvas ? 'block' : 'none';
      this.cross.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    } else {
      this.hover = { x: e.clientX, y: e.clientY };
    }
    if (this.painting && e.pointerId === this.paintPointer) {
      const p = this.hit(e.clientX, e.clientY);
      if (p) {
        // 指针快速移动时插值，保证笔画连续
        const prev = this.lastHit;
        const tool = this.ui.active;
        if (prev && prev.distanceTo(p) > 1.5) {
          const n = Math.ceil(prev.distanceTo(p) / 1.0);
          for (let i = 1; i < n; i++) tool.move?.(this.game, prev.clone().lerp(p, i / n));
        }
        tool.move?.(this.game, p);
        this.lastHit = p;
      }
    }
  }

  private up(e: PointerEvent, cancel = false) {
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId);
      if (this.pendingTouch && this.pendingTouch.id === e.pointerId) {
        // 轻点：立即作一笔（例如点一下种一棵树）
        const pe = this.pendingTouch.ev;
        this.pendingTouch = null;
        if (!cancel) { this.startPaint(pe); this.finishPaint(); }
      }
      if (this.touches.size < 2) this.pinch = null;
      if (this.touches.size === 0) this.hover = null;
    }
    if (this.camDrag && this.camDrag.id === e.pointerId) this.camDrag = null;
    if (this.painting && e.pointerId === this.paintPointer) {
      if (cancel) { this.game.cancelEdit(); this.painting = false; this.paintPointer = -1; }
      else this.finishPaint();
    }
  }

  private finishPaint() {
    if (!this.painting) return;
    this.ui.active.end?.(this.game);
    this.game.endEdit();
    this.painting = false;
    this.paintPointer = -1;
    this.lastHit = null;
  }

  private pinchState() {
    const [a, b] = [...this.touches.values()];
    return {
      d: Math.hypot(a.x - b.x, a.y - b.y),
      a: Math.atan2(b.y - a.y, b.x - a.x),
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
    };
  }

  private key(e: KeyboardEvent, down: boolean) {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key.toLowerCase();
    if (k === ' ') { this.space = down; e.preventDefault(); return; }
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'q', 'e'].includes(k)) {
      if (down) this.game.rig.keys.add(k); else this.game.rig.keys.delete(k);
      if (k.startsWith('arrow')) e.preventDefault();
      return;
    }
    if (!down) return;
    if ((e.ctrlKey || e.metaKey) && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.game.redo(); else this.game.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.game.redo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === '+' || k === '=') { this.game.rig.zoom(0.85); return; }
    if (k === '-') { this.game.rig.zoom(1.18); return; }
    const tool = TOOLS.find((t) => t.key === k);
    if (tool) this.ui.press(tool);
  }

  /** 每帧：更新贴地圆环。 */
  update() {
    const tool = this.ui.active;
    const r = tool.radius?.() ?? 0;
    let p: THREE.Vector3 | null = null;
    if (this.hover && r > 0 && this.enabled) p = this.hit(this.hover.x, this.hover.y);
    if (p) this.lastRing = p;
    const c = p ?? (this.hover ? this.lastRing : null);
    if (!c || r <= 0) { this.ring.visible = false; return; }
    this.ring.visible = true;
    for (let i = 0; i < RING_SEG; i++) {
      const a = (i / RING_SEG) * Math.PI * 2;
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
      this.ringPos[i * 3] = x;
      this.ringPos[i * 3 + 1] = this.game.groundHeight(x, z) + 0.08;
      this.ringPos[i * 3 + 2] = z;
    }
    this.ring.geometry.attributes.position.needsUpdate = true;
  }

  private lastRing: THREE.Vector3 | null = null;
}
