// 宿主（空境 APP 等）与花园之间的消息协议。纯函数，便于测试。

export const NS = 'kongjing-garden';
export const PROTOCOL_VERSION = 1;

/** 宿主 → 游戏 */
export type HostCommand =
  | { type: 'load'; payload: unknown }
  | { type: 'save' }
  | { type: 'setTimeOfDay'; payload: 'day' | 'night' }
  | { type: 'setTool'; payload: string }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'newWorld'; payload?: { seed?: number } }
  | { type: 'getStats' };

/** 游戏 → 宿主 */
export type GameEvent =
  | { type: 'ready'; payload: { version: string; protocol: number; tools: string[] } }
  | { type: 'saved'; payload: unknown }
  | { type: 'loaded' }
  | { type: 'changed' }
  | { type: 'stats'; payload: unknown }
  | { type: 'error'; payload: { message: string; command?: string } };

export interface Envelope<T> { ns: typeof NS; v: number; id?: string; type: string; payload?: unknown; _t?: T }

const COMMANDS = new Set(['load', 'save', 'setTimeOfDay', 'setTool', 'pause', 'resume', 'newWorld', 'getStats']);

/** 解析宿主消息；不是本协议的消息返回 null，格式错误抛错。 */
export function parseCommand(data: unknown): (HostCommand & { id?: string }) | null {
  let d = data;
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { return null; }
  }
  if (!d || typeof d !== 'object') return null;
  const e = d as Envelope<unknown>;
  if (e.ns !== NS) return null;
  if (e.v !== PROTOCOL_VERSION) throw new Error(`unsupported protocol version ${String(e.v)}`);
  if (typeof e.type !== 'string' || !COMMANDS.has(e.type)) throw new Error(`unknown command ${String(e.type)}`);
  if (e.type === 'setTimeOfDay' && e.payload !== 'day' && e.payload !== 'night') throw new Error('setTimeOfDay expects "day" | "night"');
  if (e.type === 'setTool' && typeof e.payload !== 'string') throw new Error('setTool expects a tool id');
  if (e.type === 'load' && (e.payload === undefined || e.payload === null)) throw new Error('load expects save data');
  return { type: e.type, payload: e.payload, id: typeof e.id === 'string' ? e.id : undefined } as HostCommand & { id?: string };
}

export function envelope(ev: GameEvent, id?: string): Envelope<unknown> {
  const out: Envelope<unknown> = { ns: NS, v: PROTOCOL_VERSION, type: ev.type };
  if ('payload' in ev) out.payload = ev.payload;
  if (id) out.id = id;
  return out;
}
