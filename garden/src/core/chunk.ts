import { CHUNK } from './config';

export type ChunkKey = string;

export function chunkCoord(v: number): number {
  return Math.floor(v / CHUNK);
}

export function chunkKey(cx: number, cz: number): ChunkKey {
  return `${cx},${cz}`;
}

export function parseChunkKey(k: ChunkKey): [number, number] {
  const [a, b] = k.split(',');
  return [parseInt(a, 10), parseInt(b, 10)];
}

/** 返回以 (cx,cz) 为中心、半径 r 内的所有块坐标，按距离由近及远排序。 */
export function chunksAround(cx: number, cz: number, r: number): Array<[number, number]> {
  const out: Array<[number, number, number]> = [];
  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      out.push([cx + dx, cz + dz, dx * dx + dz * dz]);
    }
  }
  out.sort((a, b) => a[2] - b[2]);
  return out.map(([x, z]) => [x, z]);
}

/** 世界坐标矩形覆盖到的块。 */
export function chunksInRect(minX: number, minZ: number, maxX: number, maxZ: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let cz = chunkCoord(minZ); cz <= chunkCoord(maxZ); cz++) {
    for (let cx = chunkCoord(minX); cx <= chunkCoord(maxX); cx++) out.push([cx, cz]);
  }
  return out;
}
