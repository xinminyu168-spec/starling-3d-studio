// 守卫：着色器里不能用「当前时间 × 当前风速」算位移，否则拖风速滑杆会把整段历史位移一起改掉、画面瞬移。
// 要随风移动就用累计风程 uWindDist（匀速部分）或 uWindDistance（含阵风，颗粒用）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
const dir = new URL('../js/', import.meta.url);
test('no shader multiplies elapsed time by the live wind speed', () => {
  const bad = /uTime\s*\*\s*uWindSpeed|uWindSpeed\s*\*\s*uTime/;
  for (const f of readdirSync(dir).filter(f => /\.m?js$/.test(f))) {
    readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((line, i) => {
      assert.ok(!bad.test(line), `js/${f}:${i + 1} 用了 uTime×uWindSpeed。改成累计风程 uWindDist（见 app.js 里 windDist）：${line.trim()}`);
    });
  }
});
