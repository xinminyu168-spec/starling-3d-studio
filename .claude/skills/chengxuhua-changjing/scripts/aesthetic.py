#!/usr/bin/env python3
"""审美门禁：对截图做可量化的检查（明暗结构、对比、饱和与色彩、雾化、细节、构图重心）。
用法：python3 aesthetic.py 图1.jpg [图2.jpg ...]   （界面区域会被裁掉：上 12%、下 12%）
只是「下限」检查：通过不代表好看，不通过一定有问题。阈值见 references/审美与构图.md。"""
import sys, json
from PIL import Image, ImageFilter
import numpy as np

def srgb_to_lin(c): return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

def analyse(path):
    im = Image.open(path).convert("RGB")
    w, h = im.size
    im = im.crop((0, int(h * 0.12), w, int(h * 0.88)))
    a = np.asarray(im).astype(np.float32) / 255.0
    L = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]          # 感知亮度（sRGB 值域）
    p = np.percentile(L, [2, 5, 50, 95, 98])
    mx, mn = a.max(-1), a.min(-1)
    sat = np.where(mx > 1e-4, (mx - mn) / np.maximum(mx, 1e-4), 0)
    rg = a[..., 0] - a[..., 1]; yb = 0.5 * (a[..., 0] + a[..., 1]) - a[..., 2]
    colorful = float(np.sqrt(rg.std() ** 2 + yb.std() ** 2) + 0.3 * np.sqrt(rg.mean() ** 2 + yb.mean() ** 2))   # Hasler–Süsstrunk
    # 雾化：局部对比低（7×7 标准差 < 0.025）且偏亮的像素占比
    g = Image.fromarray((L * 255).astype(np.uint8))
    blur = np.asarray(g.filter(ImageFilter.BoxBlur(3))).astype(np.float32) / 255
    blur2 = np.asarray(g.point(lambda v: v * v / 255).filter(ImageFilter.BoxBlur(3))).astype(np.float32) / 255
    lstd = np.sqrt(np.maximum(blur2 - blur * blur, 0))
    haze = float(((lstd < 0.025) & (L > 0.45)).mean())
    # 细节：边缘密度
    edges = np.asarray(g.filter(ImageFilter.FIND_EDGES)).astype(np.float32) / 255
    edge = float((edges > 0.08).mean())
    # 明度分组：直方图分 5 档，占比 > 8% 的档数（好画面通常 3–4 个明显的明度块）
    hist, _ = np.histogram(L, bins=5, range=(0, 1)); groups = int((hist / L.size > 0.08).sum())
    # 构图重心：显著性（与平均色差 + 边缘）的重心落在哪里；离画面正中越远越好（三分区附近）
    sal = np.abs(a - a.reshape(-1, 3).mean(0)).sum(-1) + edges
    ys, xs = np.mgrid[0:sal.shape[0], 0:sal.shape[1]]
    cx, cy = float((sal * xs).sum() / sal.sum() / sal.shape[1]), float((sal * ys).sum() / sal.sum() / sal.shape[0])
    # v1.4：写实度三项（用户只认可风蚀之境，见 references/风蚀之境复盘.md）
    # 细腻度：全分辨率边缘密度 ÷ 四分之一分辨率边缘密度。真实表面各尺度都有细节（≈1），CG 感的画面只有大形、表面光滑（<0.7）
    eq = np.asarray(g.resize((max(1, g.size[0] // 4), max(1, g.size[1] // 4))).filter(ImageFilter.FIND_EDGES)).astype(np.float32) / 255
    fine = float(edge / max((eq > 0.08).mean(), 1e-4))
    # 霓虹：高饱和高亮像素占比；色相集中度：有色像素落在主色相 ±30° 内的比例（同一材质家族、配色统一）
    hsv = np.asarray(im.convert("HSV")).astype(np.float32) / 255
    neon = float(((hsv[..., 1] > 0.7) & (hsv[..., 2] > 0.5)).mean())
    m = (hsv[..., 1] > 0.12) & (hsv[..., 2] > 0.12)
    hh = hsv[..., 0][m] * 360
    coh = 1.0
    if hh.size > 100:
        c = (np.argmax(np.histogram(hh, bins=36, range=(0, 360))[0]) * 10 + 5)
        d = np.minimum(np.abs(hh - c), 360 - np.abs(hh - c))
        coh = float((d < 30).mean())
    return {"file": path.split("/")[-1], "fine": round(fine, 2), "neon": round(neon, 3), "hue_coherence": round(coh, 2), "p2": round(p[0], 3), "p50": round(p[2], 3), "p98": round(p[4], 3), "range": round(p[4] - p[0], 3),
            "sat": round(float(sat.mean()), 3), "colorful": round(colorful, 3), "haze": round(haze, 3), "edge": round(edge, 3),
            "groups": groups, "centroid": [round(cx, 2), round(cy, 2)]}

def gate(r):
    """v1.4 按用户的真实评价重新校准（6 张样本：只有风蚀之境被认可，见 references/风蚀之境复盘.md）：
    新增写实度三项（细腻度、霓虹、色相集中度）；「没有真正的暗部」降为提示 —— 风蚀之境是白天的沙尘场景，本来就没有纯黑，
    旧门禁把唯一被认可的场景判为不通过、把被否定的碎域判为通过，说明它量的是「冲不冲」，不是「真不真」。
    样本少（1 个正例），只作下限；最后仍由人拿风蚀之境当参照图判断。"""
    low_key = r["p50"] < 0.2
    rules = [("fine", r["edge"] >= 0.12 and r["fine"] >= 0.7, "表面不够细腻（只有大形、缺少小尺度纹理，看起来像 CG）"),
             ("neon", r["neon"] <= 0.02, "霓虹色太多（高饱和高亮大面积出现）"),
             ("hue_coherence", r["hue_coherence"] >= 0.8, "配色不统一（有色像素分散在多个色相）"),
             ("range", r["range"] >= (0.22 if low_key else 0.38), "明暗跨度不足（画面挤在中灰）"),
             ("haze", r["haze"] <= 0.35, "雾化面积过大（大片低对比的亮区）"),
             ("sat", r["sat"] >= 0.20, "饱和度过低（发灰）"),
             ("edge", r["edge"] >= 0.02, "细节过少（糊）"),
             ("groups", low_key or r["groups"] >= 2, "明度块太少（没有明暗分组）")]
    return [f"{k}: {msg}" for k, ok, msg in rules if not ok]


def hints(r):
    return ["提示 p2：没有真正的暗部（白天的大气场景可以接受；夜景、室内不行）"] if r["p2"] > 0.20 else []

if __name__ == "__main__":
    bad = 0
    for f in sys.argv[1:]:
        r = analyse(f); fails = gate(r); bad += bool(fails)
        r["gate"] = "通过" if not fails else "未通过 → " + "；".join(fails)
        if hints(r):
            r["hint"] = "；".join(hints(r))
        print(json.dumps(r, ensure_ascii=False))
    sys.exit(1 if bad else 0)
