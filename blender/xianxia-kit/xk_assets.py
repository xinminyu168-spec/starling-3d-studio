"""基础资产（仅 7 个低面数网格）。所有场景中的石阶、峰林、碎石、剑阵、松林、灵粒都由它们组合而成。

每个网格写入顶点属性 xk_wear（凸凹度），供材质做棱角磨亮 / 凹缝积苔，无需 UV 与贴图。
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise


def _wear(me):
    bm = bmesh.new()
    bm.from_mesh(me)
    vals = []
    for v in bm.verts:
        angs = [e.calc_face_angle_signed(0.0) for e in v.link_edges if len(e.link_faces) == 2]
        vals.append(sum(angs) / len(angs) if angs else 0.0)
    bm.free()
    attr = me.attributes.get("xk_wear") or me.attributes.new("xk_wear", "FLOAT", "POINT")
    peak = max(1e-6, max(abs(a) for a in vals))
    for i, a in enumerate(vals):
        attr.data[i].value = a / peak


def _obj(name, bm, coll, mats, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    for m in mats:
        me.materials.append(m)
    _wear(me)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def _jitter(bm, amp, scale, seed):
    off = Vector((seed * 3.1, seed * 1.7, seed * 2.3))
    for v in bm.verts:
        v.co += Vector(noise.noise_vector(v.co * scale + off)) * amp


def _chop(bm, rng, cuts):
    """平面劈切出岩石断面（类似 Cell Fracture 的一刀）。"""
    for _ in range(cuts):
        nrm = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))).normalized()
        co = nrm * rng.uniform(0.18, 0.32)
        geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
        bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=co, plane_no=nrm, clear_outer=True)
        edges = [e for e in bm.edges if e.is_boundary]
        if edges:
            bmesh.ops.holes_fill(bm, edges=edges, sides=0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)


def slab(coll, mat):
    """XK_Slab：1.6 × 0.85 × 0.32 m 青石条，倒角 + 微崩角。"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(1.6, 0.85, 0.32), verts=bm.verts)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.035, segments=3, affect="EDGES", profile=0.5)
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > 0.3], cuts=2, use_grid_fill=True)
    _jitter(bm, 0.012, 3.0, 1)
    return _obj("XK_Slab", bm, coll, [mat])


def rock(name, coll, mat, seed):
    """XK_Rock_*：约 1 m 劈裂岩块，用于残阶碎石、悬浮碎石。"""
    rng = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.5)
    _jitter(bm, 0.12, 1.6, seed)
    bmesh.ops.scale(bm, vec=(1.0, 0.82, 0.62), verts=bm.verts)
    _chop(bm, rng, 5)
    return _obj(name, bm, coll, [mat], smooth=False)


def sword(coll, mat):
    """XK_Sword：长 2.4 m，剑尖朝 +Z，原点居中。"""
    L, w, t = 2.4, 0.17, 0.045
    bm = bmesh.new()
    z0, z1 = 0.35, L - 0.32
    s0 = [bm.verts.new(p) for p in ((w / 2, 0, z0), (0, t / 2, z0), (-w / 2, 0, z0), (0, -t / 2, z0))]
    s1 = [bm.verts.new(p) for p in ((w / 2 * 0.9, 0, z1), (0, t / 2, z1), (-w / 2 * 0.9, 0, z1), (0, -t / 2, z1))]
    tip = bm.verts.new((0, 0, L))
    for i in range(4):
        bm.faces.new((s0[i], s0[(i + 1) % 4], s1[(i + 1) % 4], s1[i]))
        bm.faces.new((s1[i], s1[(i + 1) % 4], tip))
    bm.faces.new(list(reversed(s0)))
    g = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    bmesh.ops.scale(bm, vec=(0.5, 0.09, 0.07), verts=g)
    bmesh.ops.translate(bm, vec=(0, 0, 0.31), verts=g)
    grip = bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=0.03, radius2=0.028, depth=0.28)["verts"]
    bmesh.ops.translate(bm, vec=(0, 0, 0.13), verts=grip)
    pm = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.045)["verts"]
    bmesh.ops.translate(bm, vec=(0, 0, -0.02), verts=pm)
    bmesh.ops.translate(bm, vec=(0, 0, -L / 2), verts=bm.verts)
    return _obj("XK_Sword", bm, coll, [mat], smooth=False)


def pine(coll, bark, needle):
    """XK_Pine：黄山松式迎客松——弯折树干 + 层叠平展的云片状树冠，约 5 m 高。"""
    bm = bmesh.new()
    pts = [Vector((0, 0, 0)), Vector((0.15, 0, 1.2)), Vector((0.55, 0.1, 2.4)), Vector((0.5, 0.15, 3.6)),
           Vector((0.2, 0.1, 4.6))]
    rad = [0.22, 0.18, 0.14, 0.1, 0.06]
    rings = []
    for p, r in zip(pts, rad):
        rings.append([bm.verts.new(p + Vector((math.cos(a) * r, math.sin(a) * r, 0)))
                      for a in (2 * math.pi * k / 8 for k in range(8))])
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(8):
            f = bm.faces.new((r0[k], r0[(k + 1) % 8], r1[(k + 1) % 8], r1[k]))
            f.material_index = 0
    pads = [((0.9, 0.2, 2.5), (2.4, 1.6, 0.45)), ((-0.5, -0.1, 3.2), (2.0, 1.4, 0.4)),
            ((0.6, 0.3, 4.0), (1.8, 1.3, 0.38)), ((0.2, 0.1, 4.7), (1.2, 1.0, 0.35)),
            ((1.6, 0.4, 3.4), (1.4, 1.0, 0.32))]
    for k, (c, s) in enumerate(pads):
        before = set(bm.faces)
        res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.5)
        vs = res["verts"]
        for v in vs:
            v.co += Vector(noise.noise_vector(v.co * 2.5 + Vector((k, 0, 0)))) * 0.12
        bmesh.ops.scale(bm, vec=s, verts=vs)
        bmesh.ops.translate(bm, vec=c, verts=vs)
        for f in set(bm.faces) - before:
            f.material_index = 1
    return _obj("XK_Pine", bm, coll, [bark, needle])


def mote(coll, mat):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.06)
    return _obj("XK_Mote", bm, coll, [mat])


def petal(coll, mat):
    bm = bmesh.new()
    rows = []
    for j in range(4):
        v = j / 3
        row = []
        for i in range(3):
            u = i / 2 - 0.5
            w = math.sin(math.pi * (0.15 + 0.7 * v)) * 0.07
            row.append(bm.verts.new((u * w * 2, v * 0.16 - 0.08, 0.03 * (u * u * 4 + v * v))))
        rows.append(row)
    for a, b in zip(rows, rows[1:]):
        for i in range(2):
            bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
    return _obj("XK_Petal", bm, coll, [mat])


def build_assets(M, root):
    """返回各实例源集合。资产集合在视图层中排除（仍可被几何节点引用）。"""
    lib = bpy.data.collections.new("XK_Library")
    root.children.link(lib)
    colls = {}
    for key in ("XK_Stone", "XK_Rocks", "XK_Swords", "XK_Flora", "XK_Spirit"):
        c = bpy.data.collections.new(key)
        lib.children.link(c)
        colls[key] = c
    A = {
        "slab": slab(colls["XK_Stone"], M["stone"]),
        "rock_a": rock("XK_Rock_A", colls["XK_Rocks"], M["stone"], 3),
        "rock_b": rock("XK_Rock_B", colls["XK_Rocks"], M["stone"], 8),
        "sword": sword(colls["XK_Swords"], M["steel"]),
        "pine": pine(colls["XK_Flora"], M["bark"], M["needle"]),
        "mote": mote(colls["XK_Spirit"], M["glow"]),
        "petal": petal(colls["XK_Spirit"], M["petal"]),
    }
    return lib, colls, A


__all__ = ["build_assets", "Matrix"]
