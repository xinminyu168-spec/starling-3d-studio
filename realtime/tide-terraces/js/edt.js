// T02 欧氏距离变换（EDT）：Felzenszwalb–Huttenlocher 精确算法，两遍一维下包络，O(网格数)。
// 输入：宽 w、高 h 的布尔栅格（seed[i] = 1 表示「零点」，例如步道中心线），采样间距 cell（米）。
// 输出：dist（米）和 near（最近零点的栅格下标）—— 后者让我们顺带知道最近的步道点高度、是否在桥上。
// 纯 JS，不依赖 three，Node 里可以直接测。

const INF = 1e20;

// 一维平方距离变换：f 是代价，返回 d（平方距离）和 arg（取到最小值的位置）
function dt1(f, n, d, arg, v, z) {
  let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    if (f[q] >= INF) continue;
    if (f[v[0]] >= INF) { v[0] = q; z[0] = -INF; z[1] = INF; continue; }   // 前面全是无穷，直接换掉
    let s;
    while (true) {
      const p = v[k];
      s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
      if (s <= z[k] && k > 0) { k--; continue; }
      break;
    }
    if (s <= z[k]) { v[k] = q; z[k] = -INF; z[k + 1] = INF; continue; }      // k = 0 且新抛物线完全占优
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    if (f[p] >= INF) { d[q] = INF; arg[q] = -1; } else { d[q] = (q - p) * (q - p) + f[p]; arg[q] = p; }
  }
}

export function edt(seed, w, h, cell = 1) {
  const n = Math.max(w, h);
  const f = new Float64Array(n), d = new Float64Array(n), arg = new Int32Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const colD = new Float64Array(w * h), colArg = new Int32Array(w * h);
  // 第一遍：每一列（沿 y）
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = seed[y * w + x] ? 0 : INF;
    dt1(f, h, d, arg, v, z);
    for (let y = 0; y < h; y++) { colD[y * w + x] = d[y]; colArg[y * w + x] = arg[y]; }
  }
  // 第二遍：每一行（沿 x），代价取第一遍的结果
  const dist = new Float32Array(w * h), near = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = colD[y * w + x];
    dt1(f, w, d, arg, v, z);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (arg[x] < 0) { dist[i] = Infinity; near[i] = -1; continue; }
      dist[i] = Math.sqrt(d[x]) * cell;
      const sx = arg[x], sy = colArg[y * w + sx];
      near[i] = sy * w + sx;
    }
  }
  return { dist, near };
}
