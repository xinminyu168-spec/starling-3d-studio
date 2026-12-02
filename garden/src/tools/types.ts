import type * as THREE from 'three';
import type { Game } from '../game';

export type Label = { zh: string; en: string };

export type Control =
  | { kind: 'slider'; id: string; label: Label; min: number; max: number; step: number; value: number }
  | { kind: 'dots'; id: string; label: Label; options: Array<{ value: number; color: string; title?: Label }>; value: number }
  | { kind: 'dial'; id: string; label: Label; value: number }
  | { kind: 'button'; id: string; label: Label; icon: string; action: (t: Tool, g: Game) => void };

export interface StrokeHit {
  point: THREE.Vector3;
  /** 是否为笔画的第一个点 */
  first: boolean;
}

export interface Tool {
  id: string;
  name: Label;
  key: string;
  /** 工具栏圆底色 */
  bg: string;
  icon: string;
  controls: Control[];
  /** 是「动作」按钮（如日夜、撤销），点击即执行，不常驻选中 */
  action?: (g: Game) => void;
  /** 光标圆环半径（米） */
  radius?: () => number;
  begin?: (g: Game, p: THREE.Vector3) => void;
  move?: (g: Game, p: THREE.Vector3) => void;
  end?: (g: Game) => void;
  /** 控件变化回调（例如风、光拨盘立即生效） */
  changed?: (g: Game, id: string) => void;
  /** 分组间隔（工具栏视觉分组） */
  groupStart?: boolean;
}

export function val(t: Tool, id: string): number {
  const c = t.controls.find((c) => c.id === id);
  if (!c || c.kind === 'button') return 0;
  return c.value;
}
