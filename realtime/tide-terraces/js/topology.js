// T03 拓扑安全 + 时变水位。纯 JS。
// 设计层检查：七个观景节点 + 八段路线的无向图，从入口广度遍历；逐边坡度 atan(|Δz| / 水平距离)；
// 自由高度 = 最低步道标高 − 最高水位。真实路径另由地形采样检查（见 terrain.js 的 pathReport）。

export function tideLevel(t, tide) { return tide.mean + tide.amp * Math.sin((2 * Math.PI * t) / tide.period); }

export function topologyCheck(nodes, edges, tide, { maxSlopeDeg = 12, minFree = 0.6, start = "A" } = {}) {
  const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
  const adj = Object.fromEntries(nodes.map(n => [n.id, []]));
  for (const [a, b] of edges) { if (adj[a] && adj[b]) { adj[a].push(b); adj[b].push(a); } }
  const seen = new Set([start]), q = [start];
  while (q.length) { const u = q.shift(); for (const v of adj[u]) if (!seen.has(v)) { seen.add(v); q.push(v); } }
  let maxSlope = 0;
  for (const [a, b] of edges) {
    const A = byId[a].p, B = byId[b].p;
    maxSlope = Math.max(maxSlope, (Math.atan2(Math.abs(B[2] - A[2]), Math.hypot(B[0] - A[0], B[1] - A[1])) * 180) / Math.PI);
  }
  const hMax = tide.mean + tide.amp;
  const freeboard = Math.min(...nodes.map(n => n.p[2])) - hMax;
  const reach = seen.size;
  return { reach, total: nodes.length, maxSlope, freeboard, ok: reach === nodes.length && maxSlope <= maxSlopeDeg && freeboard >= minFree - 1e-9 };
}
