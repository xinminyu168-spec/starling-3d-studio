"""把资产库示范场景导出给 Godot App（godot/xianxia）。

为什么不用 glTF：材质要在 Godot 里用移植的程序化着色器还原 Blender 效果，需要原样带出
xk_wear / xk_h / xk_polar / xk_local / xk_ring 等顶点属性和逐实例随机值，glTF 做不到稳定传递。

输出（--out 目录，默认 godot/xianxia/data/xianxia）：
  meshes.bin     所有网格的顶点/索引数据（float32 / uint32，小端）
  scene.json     网格目录（偏移、表面材质）、实例表（Godot 坐标的 3×4 变换 + 随机值）、灯光与参数
坐标：Blender (x, y, z) → Godot (x, z, -y)。

用法：blender -b --python export_godot.py -- [--kit library/xianxia_kit.blend] [--out ../../godot/xianxia/data/xianxia]
"""
import argparse
import json
import math
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

from xk_nodes import set_modifier_input  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
C = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
BASE = ("XK_Slab", "XK_Rock_A", "XK_Rock_B", "XK_Sword", "XK_Pine", "XK_Mote", "XK_Petal")


def g_vec(v):
    return [v[0], v[2], -v[1]]


def g_xform(m):
    g = C @ m @ C.inverted()
    return [g[0][0], g[1][0], g[2][0], g[0][1], g[1][1], g[2][1], g[0][2], g[1][2], g[2][2], g[0][3], g[1][3], g[2][3]]


class MeshWriter:
    def __init__(self):
        self.blob = bytearray()
        self.meshes = {}

    def _f(self, vals):
        off = len(self.blob)
        self.blob += struct.pack(f"<{len(vals)}f", *vals)
        return off

    def add(self, key, me, surface_filter=None, custom0=None, custom1=None):
        """按材质（及可选过滤）拆成表面；每个角一个顶点（保留分裂法线）。"""
        me.calc_loop_triangles()
        attrs = me.attributes
        wear = attrs.get("xk_wear")
        hgt = attrs.get("xk_h")
        c0 = attrs.get(custom0) if custom0 else None
        c1 = attrs.get(custom1) if custom1 else None
        corner_n = me.corner_normals
        groups = {}
        for tri in me.loop_triangles:
            mi = tri.material_index
            tag = surface_filter(me, tri) if surface_filter else mi
            if tag is None:
                continue
            groups.setdefault(tag, []).append(tri)
        surfaces = []
        for tag, tris in groups.items():
            pos, nrm, col, cu0, idx = [], [], [], [], []
            n = 0
            for tri in tris:
                for li, vi in zip(reversed(tri.loops), reversed(tri.vertices)):  # Godot 正面为顺时针
                    pos += g_vec(me.vertices[vi].co)
                    nrm += g_vec(corner_n[li].vector)
                    w = wear.data[vi].value if wear and wear.domain == "POINT" else 0.0
                    h = hgt.data[vi].value if hgt and hgt.domain == "POINT" else 0.0
                    ring = c1.data[vi].value if c1 else 0.0
                    col += [w * 0.5 + 0.5, h, ring, 1.0]  # → Godot CUSTOM1 (RGBA float)
                    if c0:
                        cu0 += list(c0.data[vi].vector)  # → Godot CUSTOM0 (RGB float)
                    idx.append(n)
                    n += 1
            mi = tris[0].material_index
            mat = me.materials[mi].name if mi < len(me.materials) and me.materials[mi] else ""
            s = {"material": mat, "count": n, "pos": self._f(pos), "nrm": self._f(nrm), "col": self._f(col),
                 "tag": tag if isinstance(tag, (int, str)) else str(tag)}
            if c0:
                s["custom0"] = self._f(cu0)
            off = len(self.blob)
            self.blob += struct.pack(f"<{len(idx)}I", *idx)
            s["idx"] = off
            surfaces.append(s)
        lo = [min(v.co[i] for v in me.vertices) for i in range(3)]
        hi = [max(v.co[i] for v in me.vertices) for i in range(3)]
        self.meshes[key] = {"surfaces": surfaces, "aabb_b": [lo, hi]}


def prepare(kit):
    bpy.ops.wm.open_mainfile(filepath=kit)
    # 动画部件在 Godot 里实时转动：导出静止姿态
    for name, vals in (("Taiji_Array", {"转速": 0.0, "倾角": 0.0}),
                       ("Sword_Ring", {"转速": 0.0, "共振": 0.0, "微倾": 0.06})):
        ob = bpy.data.objects[name]
        mod = next(m for m in ob.modifiers if m.type == "NODES")
        for k, v in vals.items():
            set_modifier_input(mod, k, v)
        ob.update_tag()
    bpy.context.scene.frame_set(1)
    return bpy.context.evaluated_depsgraph_get()


def export(kit, out):
    dg = prepare(kit)
    w = MeshWriter()
    for name in BASE:
        w.add(name, bpy.data.objects[name].data)

    instances = {}
    variant_keys = {}
    stair_len = 72.0
    for inst in dg.object_instances:
        if not (inst.is_instance and inst.parent):
            continue
        group = inst.parent.original.name
        if group in ("CloudSea_Area", "Spirit_Swirl"):
            continue  # 云海与灵流在 Godot 中程序生成
        src = inst.object.original.name
        if src not in BASE:
            me = inst.object.data
            co = [0.0] * (len(me.vertices) * 3)
            me.vertices.foreach_get("co", co)
            sig = (len(me.vertices), round(sum(co[0::7]), 4), round(sum(co[1::5]), 4))
            if sig not in variant_keys:
                key = f"KarstPillar_{len(variant_keys)}"
                variant_keys[sig] = key
                w.add(key, me)
            src = variant_keys[sig]
        mw = inst.matrix_world
        var = (inst.random_id & 0xFFFF) / 65535.0
        age = 0.0
        if group == "Stair_Path":
            age = max(0.0, min(1.0, mw.translation.y / stair_len))
        bucket = group
        if group == "Sword_Ring":
            center = bpy.data.objects["Sword_Ring"].matrix_world.translation
            bucket = "Sword_Ring_Inner" if (mw.translation - center).length < 13.5 else "Sword_Ring_Outer"
        instances.setdefault(bucket, {}).setdefault(src, []).append(g_xform(mw) + [var, age])

    # 太极：按材质与环号拆成可独立转动的部件（导出时转速、倾角已清零）
    taiji = bpy.data.objects["Taiji_Array"]
    tme = taiji.evaluated_get(dg).data
    mats = [m.name if m else "" for m in tme.materials]
    ring_attr = tme.attributes.get("xk_ring")
    polar = tme.attributes.get("xk_polar")

    def ring_of(me, tri):
        mat = mats[tri.material_index]
        if mat == "XK_JadeCore":
            return None
        return int(round(ring_attr.data[tri.vertices[0]].value)) if ring_attr else 0

    for k in range(3):
        w.add(f"TaijiRing_{k}", tme, surface_filter=lambda me, tri, k=k: (
            me.materials[tri.material_index].name if ring_of(me, tri) == k else None),
              custom0="xk_polar" if polar else None, custom1="xk_ring")
    w.add("TaijiCore", tme, surface_filter=lambda me, tri: (
        "core" if mats[tri.material_index] == "XK_JadeCore" else None), custom0="xk_local")

    scene = bpy.context.scene
    cam = scene.camera
    fwd = cam.matrix_world.to_3x3() @ Vector((0, 0, -1))
    sun = bpy.data.objects["Sun_Dawn"]
    sky_group = next(n for n in scene.world.node_tree.nodes if n.bl_idname == "ShaderNodeGroup")
    sun_dir = Vector(sky_group.inputs["太阳方向"].default_value).normalized()
    sr_mod = next(m for m in bpy.data.objects["Sword_Ring"].modifiers if m.type == "NODES")

    def gi(mod, name):
        for item in mod.node_group.interface.items_tree:
            if getattr(item, "in_out", None) == "INPUT" and item.name == name:
                return mod[item.identifier]
        raise KeyError(name)

    tj_mod = next(m for m in bpy.data.objects["Taiji_Array"].modifiers if m.type == "NODES")
    taiji_m = bpy.data.objects["Taiji_Array"].matrix_world
    manifest = {
        "version": 1,
        "meshes": w.meshes,
        "instances": instances,
        "taiji": {"xform": g_xform(taiji_m), "speed_deg": 14.0, "tilt_deg": 12.0},
        "sword_ring": {"xform": g_xform(bpy.data.objects["Sword_Ring"].matrix_world), "speed_deg": 6.0,
                       "inner_radius": gi(sr_mod, "内环半径"), "outer_radius": gi(sr_mod, "外环半径")},
        "swirl": {"xform": g_xform(bpy.data.objects["Spirit_Swirl"].matrix_world), "count": 420, "radius": 9.5,
                  "tube": 2.2, "speed": 0.22},
        "clouds": {"center": g_vec(bpy.data.objects["CloudSea_Area"].location), "size": [420.0, 12.0, 520.0],
                   "coverage": 0.62, "puff": 9.0, "wind": g_vec((0.8, 0.3, 0.0))},
        "camera": {"position": g_vec(cam.location), "forward": g_vec(fwd), "fov_deg": math.degrees(cam.data.angle_y)},
        "sun": {"dir_to_sun": g_vec(sun_dir), "color": list(sun.data.color), "energy": sun.data.energy},
        "taiji_center": g_vec(taiji_m.translation),
        "core_radius": gi(tj_mod, "灵核半径"),
    }
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "meshes.bin"), "wb") as fh:
        fh.write(w.blob)
    with open(os.path.join(out, "scene.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, separators=(",", ":"))
    n_inst = sum(len(v) for g in instances.values() for v in g.values())
    print(f"[xk-godot] meshes={len(w.meshes)} instances={n_inst} bin={len(w.blob)} -> {out}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", default=os.path.join(HERE, "library", "xianxia_kit.blend"))
    ap.add_argument("--out", default=os.path.join(HERE, "..", "..", "godot", "xianxia", "data", "xianxia"))
    a = ap.parse_args(argv)
    export(os.path.abspath(a.kit), os.path.abspath(a.out))


if __name__ == "__main__":
    main()
