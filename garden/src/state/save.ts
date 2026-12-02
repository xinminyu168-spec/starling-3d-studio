// 存档：种子 + 被编辑过的块的绘制层 + 池塘 + 用户道具 + 被擦掉的程序化道具 + 萤火虫 + 设置。
// 只是 JSON，可在宿主（空境 APP）与游戏之间传递。
import type { Game } from '../game';
import { Pond, PondJSON, bytesToB64, b64ToBytes } from '../world/pond';
import type { PropData } from '../world/props';
import type { Swarm } from '../world/fireflies';
import { LAYER_RES } from '../core/config';

export const SAVE_FORMAT = 'kongjing-garden';
export const SAVE_VERSION = 1;

export interface SaveData {
  format: typeof SAVE_FORMAT;
  version: number;
  seed: number;
  savedAt: string;
  night: boolean;
  wind: { strength: number; dir: number };
  light: { azimuth: number };
  camera: { x: number; z: number; yaw: number; dist: number };
  layers: Array<{ cx: number; cz: number; enc: 'raw' | 'deflate'; data: string }>;
  ponds: PondJSON[];
  props: PropData[];
  removed: string[];
  swarms: Swarm[];
}

async function deflate(u8: Uint8Array): Promise<{ enc: 'raw' | 'deflate'; data: string }> {
  if (typeof CompressionStream === 'undefined') return { enc: 'raw', data: bytesToB64(u8) };
  const cs = new CompressionStream('deflate-raw');
  const out = await new Response(new Blob([u8 as BlobPart]).stream().pipeThrough(cs)).arrayBuffer();
  return { enc: 'deflate', data: bytesToB64(new Uint8Array(out)) };
}

async function inflate(enc: 'raw' | 'deflate', b64: string): Promise<Uint8Array> {
  const bytes = b64ToBytes(b64);
  if (enc === 'raw') return bytes;
  const ds = new DecompressionStream('deflate-raw');
  const out = await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(out);
}

export async function serialize(g: Game): Promise<SaveData> {
  const layers = [];
  for (const l of g.layers.editedLayers()) {
    layers.push({ cx: l.cx, cz: l.cz, ...(await deflate(l.data)) });
  }
  const dir = g.windTarget.dir;
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    seed: g.world.seed,
    savedAt: new Date().toISOString(),
    night: g.sky.target > 0.5,
    wind: { strength: g.windTarget.strength, dir: Math.atan2(dir.y, dir.x) },
    light: { azimuth: g.sky.azimuth },
    camera: { x: g.rig.focus.x, z: g.rig.focus.z, yaw: g.rig.yaw, dist: g.rig.dist },
    layers,
    ponds: g.world.ponds.filter((p) => p.activeBounds()).map((p) => p.toJSON()),
    props: g.props.userProps().map((p) => ({ ...p.data })),
    removed: [...g.removedProc],
    swarms: g.fireflies.swarms.map((s) => ({ ...s })),
  };
}

/** 校验存档结构；不合法时抛错。 */
export function validate(d: unknown): SaveData {
  const s = d as SaveData;
  if (!s || typeof s !== 'object') throw new Error('not an object');
  if (s.format !== SAVE_FORMAT) throw new Error('wrong format');
  if (typeof s.version !== 'number' || s.version > SAVE_VERSION) throw new Error('unsupported version');
  if (typeof s.seed !== 'number' || !Number.isFinite(s.seed)) throw new Error('bad seed');
  for (const k of ['layers', 'ponds', 'props', 'removed', 'swarms'] as const) {
    if (!Array.isArray(s[k])) throw new Error('missing ' + k);
  }
  return s;
}

export async function applySave(g: Game, raw: unknown): Promise<void> {
  const s = validate(raw);
  g.initWorld(s.seed >>> 0, false);
  for (const id of s.removed) g.removedProc.add(id);
  for (const pj of s.ponds) { const p = Pond.fromJSON(pj); p.grow = 1; g.world.addPond(p); }
  for (const l of s.layers) {
    const data = await inflate(l.enc, l.data);
    if (data.length !== LAYER_RES * LAYER_RES * 4) continue;
    g.layers.setData(l.cx, l.cz, data, true);
    g.layers.get(l.cx, l.cz).snap();
  }
  for (const p of s.props) g.props.add(p, false);
  for (const sw of s.swarms) g.fireflies.restore(sw);
  g.sky.setNight(s.night);
  g.sky.night = s.night ? 1 : 0;
  g.sky.azimuth = s.light?.azimuth ?? g.sky.azimuth;
  if (s.wind) {
    g.windTarget.strength = s.wind.strength;
    g.windTarget.dir.set(Math.cos(s.wind.dir), Math.sin(s.wind.dir));
  }
  if (s.camera) {
    g.rig.setFocus(s.camera.x, s.camera.z, true);
  }
}

// ---------- IndexedDB 自动存档 ----------
const DB = 'kongjing-garden';
const STORE = 'saves';

function openDB(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function storeSave(slot: string, data: SaveData): Promise<void> {
  const db = await openDB();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(data, slot);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

export async function loadStored(slot: string): Promise<SaveData | null> {
  try {
    const db = await openDB();
    const v = await new Promise<SaveData | null>((res, rej) => {
      const tx = db.transaction(STORE, 'readonly');
      const r = tx.objectStore(STORE).get(slot);
      r.onsuccess = () => res((r.result as SaveData) ?? null);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return v;
  } catch {
    return null;
  }
}
