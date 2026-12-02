// 游戏核心：把世界、渲染、编辑记录串起来，并提供画笔需要的所有操作。
import * as THREE from 'three';
import { CHUNK, Quality } from './core/config';
import { chunkCoord, chunkKey, chunksInRect, ChunkKey } from './core/chunk';
import { P2 } from './core/geom2d';
import { smoothstep } from './core/noise';
import { World } from './world/world';
import { Pond } from './world/pond';
import { LayerStore, CH } from './world/layers';
import { TerrainManager, makeLayerGenerator } from './world/terrain';
import { GrassManager } from './world/grass';
import { PropStore, Prop, PropData } from './world/props';
import { Fireflies, Swarm } from './world/fireflies';
import { scatterChunk, starterPond } from './world/scatter';
import { WaterRenderer } from './render/water';
import { Sky } from './render/sky';
import { Post } from './render/post';
import { U } from './render/uniforms';
import { CameraRig } from './input/camera';
import { Edit, History } from './state/edit';

export interface GameEvents {
  change: () => void;
  undo: () => void;
}

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  rig: CameraRig;
  sky: Sky;
  post: Post;
  quality: Quality;

  world!: World;
  layers!: LayerStore;
  terrain!: TerrainManager;
  grass!: GrassManager;
  props = new PropStore();
  fireflies = new Fireflies();
  water = new WaterRenderer();
  history = new History();
  removedProc = new Set<string>();
  private procByChunk = new Map<ChunkKey, Set<Prop>>();
  private edit: Edit | null = null;
  private listeners: Record<string, Array<() => void>> = {};
  paused = false;
  /** 风：滑块目标值 + 拖拽产生的阵风 */
  windTarget = { strength: 0.45, dir: new THREE.Vector2(0.8, 0.6).normalize() };
  windGust = 0;
  private ray = new THREE.Raycaster();

  constructor(public canvas: HTMLCanvasElement, quality: Quality, seed: number) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality === 'high', powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === 'high' ? 2 : 1.25));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.rig = new CameraRig(1, (x, z) => this.groundHeight(x, z));
    this.sky = new Sky(this.scene, quality === 'high');
    this.post = new Post(this.renderer, this.scene, this.rig.camera, quality === 'high');
    this.scene.add(this.props.group, this.fireflies.group, this.water.group);
    this.initWorld(seed, true);
  }

  on<K extends keyof GameEvents>(k: K, fn: GameEvents[K]) {
    (this.listeners[k] ||= []).push(fn as () => void);
  }

  private emit(k: keyof GameEvents) {
    for (const fn of this.listeners[k] || []) fn();
  }

  /** 创建（或重建）世界。starter=true 时放置起始花园的池塘与萤火虫。 */
  initWorld(seed: number, starter: boolean) {
    if (this.terrain) {
      this.scene.remove(this.terrain.group, this.grass.group);
      this.grass.dispose();
      this.terrain.dispose();
      this.layers.clearAll();
    }
    this.props.clear();
    this.procByChunk.clear();
    this.fireflies.clear();
    this.removedProc.clear();
    this.history.clear();
    this.world = new World(seed);
    this.layers = new LayerStore(makeLayerGenerator(this.world));
    this.layers.onTouch = (l) => this.edit?.touchLayer(l);
    this.terrain = new TerrainManager(this.world, this.layers);
    this.grass = new GrassManager(this.terrain, this.layers, seed, this.quality);
    this.scene.add(this.terrain.group, this.grass.group);
    this.terrain.onChunkLoaded = (c) => this.spawnProcedural(c.cx, c.cz);
    this.terrain.onChunkUnloaded = (c) => this.despawnProcedural(c.key);
    this.terrain.onChunkRebuilt = (c) => {
      this.grass.markDirty(c.key);
      this.resettleProps(c.cx, c.cz);
    };
    if (starter) {
      const sp = starterPond(this.world);
      const pond = this.world.newPond(0);
      const poly: P2[] = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        poly.push({ x: sp.x + Math.cos(a) * sp.r * 1.15, z: sp.z + Math.sin(a) * sp.r });
      }
      pond.level = Math.min(...poly.map((p) => this.world.baseHeight(p.x, p.z))) - 0.06;
      pond.fillPolygon(poly, 0.2);
      this.fireflies.add({ x: sp.x - 2, y: this.world.baseHeight(sp.x - 2, sp.z + 5), z: sp.z + 5, radius: 4, count: 26, size: 1.1, bright: 1.2, seed: 5 });
      this.fireflies.add({ x: -6, y: this.world.baseHeight(-6, -9), z: -9, radius: 5, count: 22, size: 1, bright: 1, seed: 6 });
    }
    this.rig.setFocus(0, 0, true);
  }

  // ---------------- 程序化道具的流式加载 ----------------

  private spawnProcedural(cx: number, cz: number) {
    const key = chunkKey(cx, cz);
    const set = new Set<Prop>();
    for (const d of scatterChunk(this.world, cx, cz, this.removedProc)) {
      if (this.props.byProcId(d.procId!)) continue;
      set.add(this.props.add(d, false));
    }
    const prev = this.procByChunk.get(key);
    if (prev) for (const p of prev) set.add(p);
    this.procByChunk.set(key, set);
  }

  private despawnProcedural(key: ChunkKey) {
    const set = this.procByChunk.get(key);
    if (!set) return;
    for (const p of set) this.props.remove(p);
    this.procByChunk.delete(key);
  }

  private trackProc(p: Prop) {
    const key = chunkKey(chunkCoord(p.data.x), chunkCoord(p.data.z));
    let s = this.procByChunk.get(key);
    if (!s) { s = new Set(); this.procByChunk.set(key, s); }
    s.add(p);
  }

  /** 地形改变后让道具重新贴地（池塘下挖时）。 */
  private resettleProps(cx: number, cz: number) {
    const x = (cx + 0.5) * CHUNK, z = (cz + 0.5) * CHUNK;
    for (const p of this.props.query(x, z, CHUNK * 0.75)) {
      if (chunkCoord(p.data.x) !== cx || chunkCoord(p.data.z) !== cz) continue;
      const y = this.world.heightAt(p.data.x, p.data.z);
      if (Math.abs(y - p.data.y) > 0.02) this.props.setY(p, y);
    }
  }

  // ---------------- 编辑（一笔） ----------------

  beginEdit(label: string) {
    if (this.edit) this.endEdit();
    this.edit = new Edit(label);
  }

  endEdit() {
    const e = this.edit;
    this.edit = null;
    if (!e) return;
    for (const s of e.layers.values()) {
      const l = this.layers.get(s.cx, s.cz);
      s.after = l.data.slice();
    }
    for (const s of e.ponds.values()) s.after = this.world.ponds.includes(s.pond) ? s.pond.clone() : null;
    if (!e.empty) {
      this.history.push(e);
      this.emit('change');
    }
  }

  /** 撤销当前未结束的一笔（例如触屏上第二根手指落下时）。 */
  cancelEdit() {
    const e = this.edit;
    this.edit = null;
    if (e) this.applyEdit(e, true);
  }

  undo() {
    if (this.edit) this.endEdit();
    const e = this.history.popUndo();
    if (e) { this.applyEdit(e, true); this.emit('change'); this.emit('undo'); }
  }

  redo() {
    if (this.edit) this.endEdit();
    const e = this.history.popRedo();
    if (e) { this.applyEdit(e, false); this.emit('change'); this.emit('undo'); }
  }

  private applyEdit(e: Edit, undo: boolean) {
    const ops = undo ? [...e.ops].reverse() : e.ops;
    for (const op of ops) {
      const adding = (op.t === 'addProp' || op.t === 'addSwarm') !== undo;
      if (op.t === 'addProp' || op.t === 'removeProp') {
        if (adding) {
          if (op.data.procId) {
            this.removedProc.delete(op.data.procId);
            const loaded = this.terrain.chunks.has(chunkKey(chunkCoord(op.data.x), chunkCoord(op.data.z)));
            if (!loaded) { op.prop = null; continue; }
          }
          op.prop = this.props.add({ ...op.data }, true, 0.5);
          if (op.data.procId) this.trackProc(op.prop);
        } else {
          if (op.prop) this.props.remove(op.prop);
          if (op.data.procId) this.removedProc.add(op.data.procId);
          op.prop = null;
        }
      } else {
        if (adding) this.fireflies.restore(op.swarm);
        else this.fireflies.remove(op.swarm);
      }
    }
    for (const s of e.layers.values()) {
      const data = undo ? s.before : s.after;
      if (data) this.layers.setData(s.cx, s.cz, data, undo ? s.beforeEdited : true);
    }
    for (const s of e.ponds.values()) {
      const target = undo ? s.before : s.after;
      const b0 = s.pond.activeBounds();
      if (!target) this.world.removePond(s.pond);
      else { s.pond.copyFrom(target); s.pond.grow = 1; this.world.addPond(s.pond); }
      const b1 = s.pond.activeBounds();
      for (const b of [b0, b1]) if (b) this.terrain.invalidateRect(b.minX, b.minZ, b.maxX, b.maxZ);
    }
  }

  // ---------------- 画笔操作 ----------------

  addProp(d: PropData, growDur = 1, delay = 0): Prop {
    const p = this.props.add(d, true, growDur, delay);
    this.edit?.ops.push({ t: 'addProp', data: { ...d }, prop: p });
    return p;
  }

  removeProp(p: Prop) {
    this.edit?.ops.push({ t: 'removeProp', data: { ...p.data }, prop: null });
    if (p.data.procId) this.removedProc.add(p.data.procId);
    this.props.remove(p);
  }

  addSwarm(s: Omit<Swarm, 'id'>): Swarm {
    const sw = this.fireflies.add(s);
    this.edit?.ops.push({ t: 'addSwarm', swarm: sw });
    return sw;
  }

  removeSwarm(s: Swarm) {
    this.edit?.ops.push({ t: 'removeSwarm', swarm: s });
    this.fireflies.remove(s);
  }

  paintLayer(x: number, z: number, r: number, hardness: number,
    fn: (d: Uint8Array, i: number, f: number, wx: number, wz: number) => boolean) {
    return this.layers.paint(x, z, r, hardness, fn);
  }

  /** 由石圈生成（或并入）池塘。 */
  makePondFromLoop(poly: P2[], stoneSize: number): Pond {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of poly) {
      minX = Math.min(minX, p.x); minZ = Math.min(minZ, p.z);
      maxX = Math.max(maxX, p.x); maxZ = Math.max(maxZ, p.z);
    }
    const level = Math.min(...poly.map((p) => this.world.baseHeight(p.x, p.z))) - 0.06;
    // 与现有池塘重叠则合并
    let pond: Pond | null = null;
    for (const p of this.world.ponds) {
      const b = p.activeBounds();
      if (b && b.minX < maxX && b.maxX > minX && b.minZ < maxZ && b.maxZ > minZ) { pond = p; break; }
    }
    if (pond) {
      this.edit?.touchPond(pond, false);
      pond.level = Math.min(pond.level, level);
    } else {
      pond = this.world.newPond(level);
      this.edit?.touchPond(pond, true);
    }
    pond.fillPolygon(poly, stoneSize * 0.45);
    pond.grow = 0;
    this.afterPondChange(pond);
    return pond;
  }

  /** 水画笔：拓宽附近池塘，或在空地上挖一个新水塘。 */
  paintWater(x: number, z: number, r: number, pondHint: Pond | null): Pond {
    let pond = pondHint && this.world.ponds.includes(pondHint) ? pondHint : this.world.pondNear(x, z, r);
    if (!pond) {
      pond = this.world.newPond(this.world.baseHeight(x, z) - 0.12);
      pond.cx = x; pond.cz = z;
      this.edit?.touchPond(pond, true);
    } else {
      this.edit?.touchPond(pond, false);
    }
    pond.paintCircle(x, z, r, 1);
    this.afterPondChange(pond, { x, z, r });
    return pond;
  }

  /** 橡皮擦掉水。 */
  eraseWater(x: number, z: number, r: number) {
    for (const p of [...this.world.ponds]) {
      if (!p.contains(x, z) && !p.contains(x + r, z) && !p.contains(x - r, z) && !p.contains(x, z + r) && !p.contains(x, z - r)) continue;
      const b0 = p.activeBounds();
      this.edit?.touchPond(p, false);
      if (p.paintCircle(x, z, r, -1)) {
        if (b0) this.terrain.invalidateRect(b0.minX, b0.minZ, b0.maxX, b0.maxZ);
        if (!p.activeBounds()) this.world.removePond(p);
      }
    }
  }

  private afterPondChange(pond: Pond, area?: { x: number; z: number; r: number }) {
    const b = pond.activeBounds();
    if (!b) return;
    const ax = area ? area.x - area.r : b.minX, az = area ? area.z - area.r : b.minZ;
    const bx = area ? area.x + area.r : b.maxX, bz = area ? area.z + area.r : b.maxZ;
    this.terrain.invalidateRect(ax, az, bx, bz);
    // 水下不长草，也不留花和树
    const cx = (ax + bx) / 2, cz = (az + bz) / 2, rr = Math.hypot(bx - ax, bz - az) / 2 + 0.5;
    this.layers.paint(cx, cz, rr, 0.99, (d, i, _f, wx, wz) => {
      const m = pond.sample(wx, wz);
      if (m < 0.2) return false;
      const keep = 1 - smoothstep(0.2, 0.45, m);
      const g = Math.round(d[i + CH.GRASS] * keep);
      const r = Math.round(d[i + CH.DIRT] * keep);
      if (g === d[i + CH.GRASS] && r === d[i + CH.DIRT]) return false;
      d[i + CH.GRASS] = g; d[i + CH.DIRT] = r;
      return true;
    });
    for (const p of this.props.query(cx, cz, rr, (q) => q.data.kind !== 'stone')) {
      if (pond.sample(p.data.x, p.data.z) > 0.35) this.removeProp(p);
    }
  }

  // ---------------- 查询 ----------------

  groundHeight(x: number, z: number): number {
    return this.terrain ? this.terrain.meshHeight(x, z) : 0;
  }

  /** 屏幕坐标（NDC）射向地形：沿射线步进 + 二分。 */
  raycastGround(ndcX: number, ndcY: number): THREE.Vector3 | null {
    this.ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.rig.camera);
    const o = this.ray.ray.origin, d = this.ray.ray.direction;
    const h = (t: number) => o.y + d.y * t - this.groundHeight(o.x + d.x * t, o.z + d.z * t);
    let t0 = 0, f0 = h(0);
    if (f0 < 0) return null;
    const maxT = 700;
    let t = 0;
    while (t < maxT) {
      const step = t < 150 ? 0.5 : 2;
      t += step;
      const f = h(t);
      if (f < 0) {
        let a = t0, b = t;
        for (let i = 0; i < 12; i++) {
          const m = (a + b) / 2;
          if (h(m) > 0) a = m; else b = m;
        }
        const tt = (a + b) / 2;
        return new THREE.Vector3(o.x + d.x * tt, o.y + d.y * tt, o.z + d.z * tt);
      }
      t0 = t; f0 = f;
    }
    return null;
  }

  /** 当前所有已加载块是否都已就绪。 */
  get loading(): number { return this.terrain.pending; }

  // ---------------- 每帧 ----------------

  update(dt: number) {
    U.uTime.value += dt;
    this.windGust *= Math.pow(0.35, dt);
    const ws = Math.min(1.2, this.windTarget.strength + this.windGust);
    U.uWindStrength.value += (ws - U.uWindStrength.value) * Math.min(1, dt * 2);
    U.uWindDir.value.lerp(this.windTarget.dir, Math.min(1, dt * 2)).normalize();
    this.rig.update(dt);
    const f = this.rig.focus;
    U.uFocus.value.copy(f);
    this.terrain.update(f.x, f.z, this.terrain.chunks.size < 9 ? 6 : 2);
    this.grass.update(f.x, f.z, 1);
    this.layers.update(dt);
    this.props.update(dt);
    this.water.sky.copy(this.sky.fogColor);
    this.water.sync(this.world.ponds);
    this.water.update(dt);
    this.fireflies.update();
    this.sky.update(dt, f, this.rig.dist);
    this.renderer.toneMappingExposure = this.sky.exposure;
  }

  render() {
    this.post.render(this.sky.bloom);
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.rig.camera.aspect = w / h;
    // 竖屏时加大视角，保证横向能看到和横屏差不多的范围
    this.rig.camera.fov = w < h ? Math.min(66, 38 * Math.pow(h / w, 0.62)) : 38;
    this.rig.camera.updateProjectionMatrix();
    this.post.setSize(w, h);
    this.fireflies.setPixelRatio(h * this.renderer.getPixelRatio());
  }

  setQuality(q: Quality) {
    if (q === this.quality) return;
    this.quality = q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q === 'high' ? 2 : 1.25));
    if (q === 'high') this.post.enable(); else this.post.disable();
    this.renderer.shadowMap.enabled = q === 'high';
    this.sky.sun.castShadow = q === 'high';
    this.grass.setQuality(q);
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.needsUpdate = true;
    });
  }

  /** 统计（调试与冒烟测试）。 */
  stats() {
    return {
      chunks: this.terrain.chunks.size,
      grass: this.grass.instanceCount,
      props: this.props.count,
      userProps: this.props.userProps().length,
      ponds: this.world.ponds.length,
      pondArea: this.world.ponds.reduce((a, p) => a + p.area(), 0),
      fireflies: this.fireflies.count,
      editedChunks: this.layers.editedLayers().length,
      night: this.sky.target,
      undo: this.history.canUndo,
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }

  chunksOfRect(minX: number, minZ: number, maxX: number, maxZ: number) {
    return chunksInRect(minX, minZ, maxX, maxZ);
  }
}
