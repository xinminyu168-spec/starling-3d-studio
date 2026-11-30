#!/usr/bin/env python3
"""生成场景包模板 packs/<场景>.zip：最小可运行的 Godot 4.5 工程（外壳、全部脚本、着色器、图标），不含数据。
数据和 snapshot.json 在 App 里导出时再加入（scripts/exporter.gd）。用法：python3 tools/make_packs.py（在 godot/xianxia 下运行）"""
import os, re, zipfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCENES = ["xianxia", "desert", "shattered", "spore", "ferro"]
os.makedirs(os.path.join(ROOT, "packs"), exist_ok=True)
proj = open(os.path.join(ROOT, "project.godot"), encoding="utf-8").read()
for key in SCENES:
    out = os.path.join(ROOT, "packs", key + ".zip")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("project.godot", proj.replace('config/name="仙阶"', f'config/name="仙阶场景包 · {key}"'))
        for rel in ["main.tscn", "icon.svg"]:
            z.write(os.path.join(ROOT, rel), rel)
        for d in ["scripts", "scenes", "shaders"]:
            for base, _, files in os.walk(os.path.join(ROOT, d)):
                for f in files:
                    if f.endswith((".gd", ".gdshader", ".gdshaderinc", ".tscn")):
                        p = os.path.join(base, f)
                        z.write(p, os.path.relpath(p, ROOT))
    print(f"[packs] {out}: {os.path.getsize(out) // 1024} KB")
