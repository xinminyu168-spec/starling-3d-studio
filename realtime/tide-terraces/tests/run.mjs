// 离线确定性测试（手册 11 章 P1）：等值线、EDT、拓扑与潮位、真实地形上的步道。node tests/run.mjs
import { readFileSync } from "node:fs";
import { marchingSquares, resample } from "../js/contours.js";
import { edt } from "../js/edt.js";
import { topologyCheck, tideLevel } from "../js/topology.js";
import { Terrain } from "../js/terrain.js";

const cfg = JSON.parse(readFileSync(new URL("../config.json", import.meta.url)));
const results = []; const check = (name, ok, info) => { results.push({ name, ok, info }); console.log(`${ok ? "通过" : "失败"}  ${name}  ${JSON.stringify(info)}`); };

// T01 Marching Squares：201×201 网格，半径 6 m 的解析圆
{
  const n = 201, cell = 0.1, H = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = Math.hypot((i - 100) * cell, (j - 100) * cell);
  const lines = marchingSquares(H, n, n, 6);
  const pts = lines[0].pts.map(([x, y]) => [(x - 100) * cell, (y - 100) * cell]);
  const err = pts.reduce((s, [x, y]) => s + Math.abs(Math.hypot(x, y) - 6), 0) / pts.length;
  check("T01 等值线：圆", lines.length === 1 && lines[0].closed && err < 0.05, { contours: lines.length, closed: lines[0].closed, meanErr: +err.toFixed(6) });
  // 鞍点与常值边不出错
  const S = new Float32Array([0, 1, 0, 1, 0, 1, 0, 1, 0]);
  const sl = marchingSquares(S, 3, 3, 0.5); const flat = marchingSquares(new Float32Array(9).fill(0.5), 3, 3, 0.5);
  check("T01 鞍点 / 常值网格", sl.every(l => l.pts.every(p => p.every(Number.isFinite))) && flat.every(l => l.pts.every(p => p.every(Number.isFinite))), { saddleLines: sl.length, flatLines: flat.length });
  const rs = resample(pts, true, 0.35);
  check("T01 重采样", Math.abs(rs.length - 2 * Math.PI * 6) < 0.05, { length: +rs.length.toFixed(4), n: rs.pts.length });
}
// T02 EDT：11×11 单障碍，(5,5) → (8,9) = 5 m
{
  const w = 11, seed = new Uint8Array(w * w); seed[5 * w + 5] = 1;
  const { dist, near } = edt(seed, w, w, 1);
  check("T02 EDT 3-4-5", Math.abs(dist[9 * w + 8] - 5) < 1e-9 && near[9 * w + 8] === 5 * w + 5, { d: dist[9 * w + 8] });
  // 随机点和暴力解对比
  const W = 64, H2 = 48, sd = new Uint8Array(W * H2); let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const P = []; for (let i = 0; i < 25; i++) { const x = Math.floor(r() * W), y = Math.floor(r() * H2); sd[y * W + x] = 1; P.push([x, y]); }
  const e2 = edt(sd, W, H2, 0.25); let maxE = 0;
  for (let y = 0; y < H2; y++) for (let x = 0; x < W; x++) { const b = Math.min(...P.map(([px, py]) => Math.hypot(px - x, py - y))) * 0.25; maxE = Math.max(maxE, Math.abs(b - e2.dist[y * W + x])); }
  check("T02 EDT 对暴力解", maxE < 1e-5, { maxErr: maxE });
}
// T03 拓扑与潮位
{
  const t = topologyCheck(cfg.nodes, cfg.edges, cfg.tide, { minFree: 1.2 });
  check("T03 七点可达、坡度、自由高度", t.ok, t);
  const cut = topologyCheck(cfg.nodes, cfg.edges.filter(e => !e.includes("A")), cfg.tide, { minFree: 1.2 });
  check("T03 反例：断开 A 被拦截", !cut.ok && cut.reach < 7, { reach: cut.reach });
  const low = topologyCheck(cfg.nodes.map(n => n.id === "C" ? { ...n, p: [n.p[0], n.p[1], 2.5] } : n), cfg.edges, cfg.tide, { minFree: 1.2 });
  check("T03 反例：C 降到 2.5 m 被拦截", !low.ok, { freeboard: +low.freeboard.toFixed(2) });
  const hs = Array.from({ length: 361 }, (_, i) => tideLevel(i * 90 / 360, cfg.tide));
  check("潮位 1.4–2.6 m、循环闭合", Math.abs(Math.min(...hs) - 1.4) < 1e-3 && Math.abs(Math.max(...hs) - 2.6) < 1e-3 && Math.abs(hs[0] - hs[360]) < 1e-9, { min: Math.min(...hs), max: Math.max(...hs) });
}
// 真实地形：步道坡度、台阶、池区侵入、自由高度；唇缘轮廓
{
  const t0 = Date.now(); const T = new Terrain(cfg); const ms = Date.now() - t0;
  const r = T.pathReport();
  check("地形步道：坡度 ≤12°、台阶 ≤0.25 m（0.2 m 采样）", r.maxSlope <= 12 && r.maxStep <= 0.25, { maxSlope: +r.maxSlope.toFixed(2), maxStep: +r.maxStep.toFixed(3) });
  check("地形步道：不进池区（桥除外）", r.poolHits === 0, { poolHits: r.poolHits, bridgeSamples: r.bridgeSamples });
  check("地形步道：最低自由高度 ≥1.2 m", r.minFree >= 1.2 - 1e-3, { minFree: +r.minFree.toFixed(2) });
  const lips = T.lipContours();
  const closed = lips.filter(l => l.closed).length;
  check("唇缘等值线", lips.length >= 12, { contours: lips.length, closed, totalLen: Math.round(lips.reduce((s, l) => s + l.length, 0)), buildMs: ms, grid: `${T.nx}×${T.ny}` });
}
const bad = results.filter(r => !r.ok).length;
console.log(bad ? `\n${bad} 项失败` : `\n全部 ${results.length} 项通过`);
process.exit(bad ? 1 : 0);
