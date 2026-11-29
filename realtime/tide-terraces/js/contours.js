// T01 等值线：Marching Squares（二维，区别于三维 Marching Cubes）。
// 输入高度网格 H（宽 w、高 h）和阈值 L；逐个 2×2 单元比较角点符号，在边上线性插值 t = (L - a) / (b - a)，
// 再把线段首尾相连成折线。鞍点固定用「中心值」决定连通方式（等价于 fully_connected 的固定选择），常值边不除零。
// 输出折线坐标是栅格坐标（列 x、行 y，浮点），由调用方换算成米。纯 JS，Node 里可直接测。

export function marchingSquares(H, w, h, L) {
  const segs = [];
  const val = (x, y) => H[y * w + x];
  // 边编号：0 上(x→x+1, y) 1 右(x+1, y→y+1) 2 下(x→x+1, y+1) 3 左(x, y→y+1)
  const edgePt = (x, y, e) => {
    let ax, ay, bx, by;
    if (e === 0) { ax = x; ay = y; bx = x + 1; by = y; }
    else if (e === 1) { ax = x + 1; ay = y; bx = x + 1; by = y + 1; }
    else if (e === 2) { ax = x; ay = y + 1; bx = x + 1; by = y + 1; }
    else { ax = x; ay = y; bx = x; by = y + 1; }
    const a = val(ax, ay), b = val(bx, by), den = b - a;
    const t = Math.abs(den) < 1e-12 ? 0.5 : Math.min(1, Math.max(0, (L - a) / den));
    return [ax + (bx - ax) * t, ay + (by - ay) * t, (Math.min(ay, by) * w + Math.min(ax, bx)) * 4 + (e === 0 || e === 2 ? 0 : 1) + (e === 2 ? 0 : 0)];
  };
  // 每条边用唯一键：横边 key = (y*w + x)*2，竖边 key = (y*w + x)*2 + 1
  const ekey = (x, y, e) => e === 0 ? (y * w + x) * 2 : e === 2 ? ((y + 1) * w + x) * 2 : e === 3 ? (y * w + x) * 2 + 1 : (y * w + x + 1) * 2 + 1;
  const TABLE = { 1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[0, 1]], 6: [[0, 2]], 7: [[3, 0]], 8: [[3, 0]], 9: [[0, 2]], 11: [[0, 1]], 12: [[3, 1]], 13: [[2, 1]], 14: [[3, 2]] };
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const a = val(x, y) >= L, b = val(x + 1, y) >= L, c = val(x + 1, y + 1) >= L, d = val(x, y + 1) >= L;
    const idx = (a ? 8 : 0) | (b ? 4 : 0) | (c ? 2 : 0) | (d ? 1 : 0);
    if (idx === 0 || idx === 15) continue;
    let pairs = TABLE[idx];
    if (idx === 5 || idx === 10) {                                     // 鞍点：用四角平均值决定中心属于哪一侧
      const center = (val(x, y) + val(x + 1, y) + val(x + 1, y + 1) + val(x, y + 1)) / 4 >= L;
      pairs = (idx === 5) === center ? [[3, 0], [2, 1]] : [[3, 2], [0, 1]];
    }
    for (const [e1, e2] of pairs) {
      const p = edgePt(x, y, e1), q = edgePt(x, y, e2);
      segs.push({ a: [p[0], p[1]], b: [q[0], q[1]], ka: ekey(x, y, e1), kb: ekey(x, y, e2) });
    }
  }
  // 拼接：每个边键最多连两段
  const byKey = new Map();
  segs.forEach((s, i) => { for (const k of [s.ka, s.kb]) { const l = byKey.get(k); if (l) l.push(i); else byKey.set(k, [i]); } });
  const used = new Uint8Array(segs.length), lines = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const pts = [segs[i].a, segs[i].b], keys = [segs[i].ka, segs[i].kb];
    // 向两端延伸
    for (const end of [1, 0]) {
      let k = keys[end];
      while (true) {
        const nb = (byKey.get(k) || []).find(j => !used[j]);
        if (nb === undefined) break;
        used[nb] = 1;
        const s = segs[nb], fwd = s.ka === k, np = fwd ? s.b : s.a, nk = fwd ? s.kb : s.ka;
        if (end === 1) pts.push(np); else pts.unshift(np);
        k = nk;
      }
      keys[end] = k;
    }
    const closed = keys[0] === keys[1] && pts.length > 3;
    if (closed) pts.pop();                                              // 首尾同点，去掉重复
    lines.push({ pts, closed });
  }
  return lines;
}

// 按弧长等距重采样（米）
export function resample(pts, closed, step) {
  const P = closed ? [...pts, pts[0]] : pts, acc = [0];
  for (let i = 1; i < P.length; i++) acc.push(acc[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const L = acc[acc.length - 1], n = Math.max(closed ? 6 : 2, Math.round(L / step)), out = [];
  let j = 0;
  for (let i = 0; i < (closed ? n : n + 1); i++) {
    const s = (i / n) * L;
    while (j < acc.length - 2 && acc[j + 1] < s) j++;
    const t = (s - acc[j]) / Math.max(1e-9, acc[j + 1] - acc[j]);
    out.push([P[j][0] + (P[j + 1][0] - P[j][0]) * t, P[j][1] + (P[j + 1][1] - P[j][1]) * t]);
  }
  return { pts: out, length: L };
}

// 折线面积（有向，用于判断绕向）
export function signedArea(pts) { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
