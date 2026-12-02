// 一笔 = 一次可撤销的编辑。记录绘制层快照、池塘快照、道具与萤火虫的增删。
import type { PropData, Prop } from '../world/props';
import type { Pond } from '../world/pond';
import type { Swarm } from '../world/fireflies';
import type { Layer } from '../world/layers';

export type Op =
  | { t: 'addProp'; data: PropData; prop: Prop | null }
  | { t: 'removeProp'; data: PropData; prop: Prop | null }
  | { t: 'addSwarm'; swarm: Swarm }
  | { t: 'removeSwarm'; swarm: Swarm };

export interface LayerSnap { cx: number; cz: number; before: Uint8Array; beforeEdited: boolean; after: Uint8Array | null }
export interface PondSnap { pond: Pond; before: Pond | null; after: Pond | null }

export class Edit {
  ops: Op[] = [];
  layers = new Map<string, LayerSnap>();
  ponds = new Map<Pond, PondSnap>();
  label: string;

  constructor(label: string) { this.label = label; }

  touchLayer(l: Layer) {
    if (this.layers.has(l.key)) return;
    this.layers.set(l.key, { cx: l.cx, cz: l.cz, before: l.data.slice(), beforeEdited: l.edited, after: null });
  }

  touchPond(p: Pond, isNew: boolean) {
    if (this.ponds.has(p)) return;
    this.ponds.set(p, { pond: p, before: isNew ? null : p.clone(), after: null });
  }

  get empty() {
    return this.ops.length === 0 && this.layers.size === 0 && this.ponds.size === 0;
  }
}

export class History {
  private undoStack: Edit[] = [];
  private redoStack: Edit[] = [];
  constructor(private limit = 40) {}

  push(e: Edit) {
    if (e.empty) return;
    this.undoStack.push(e);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  popUndo(): Edit | undefined {
    const e = this.undoStack.pop();
    if (e) this.redoStack.push(e);
    return e;
  }

  popRedo(): Edit | undefined {
    const e = this.redoStack.pop();
    if (e) this.undoStack.push(e);
    return e;
  }

  clear() { this.undoStack = []; this.redoStack = []; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
}
