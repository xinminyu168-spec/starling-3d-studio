"""Checks for the xianxia procedural kit: asset structure, reuse, generator correctness, real-time constraints."""
import math
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "build_kit.py"
sys.path.insert(0, str(ROOT))


@pytest.fixture(scope="module")
def kit(tmp_path_factory):
    import bpy

    out = tmp_path_factory.mktemp("kit") / "xianxia_kit.blend"
    proc = subprocess.run([sys.executable, str(SCRIPT), "--", "--out", str(out)],
                          capture_output=True, text=True, timeout=600)
    assert proc.returncode == 0, proc.stdout[-2000:] + proc.stderr[-2000:]
    bpy.ops.wm.open_mainfile(filepath=str(out))
    return out


def instances(parent_name=None, frame=1):
    import bpy

    bpy.context.scene.frame_set(frame)
    dg = bpy.context.evaluated_depsgraph_get()
    return [(inst.object.original.name, inst.matrix_world.copy()) for inst in dg.object_instances
            if inst.is_instance and inst.parent and (parent_name is None or inst.parent.original.name == parent_name)]


def set_input(obj, name, value):
    from xk_nodes import set_modifier_input

    set_modifier_input(next(m for m in obj.modifiers if m.type == "NODES"), name, value)
    obj.update_tag()


def test_asset_library_structure(kit):
    import bpy

    base = [o for o in bpy.data.objects if o.asset_data]
    assert sorted(o.name for o in base) == ["XK_Mote", "XK_Petal", "XK_Pine", "XK_Rock_A", "XK_Rock_B",
                                             "XK_Slab", "XK_Sword"]
    gens = [g for g in bpy.data.node_groups if g.asset_data and g.bl_idname == "GeometryNodeTree"]
    assert {g.name for g in gens} == {"XK_Drift", "XK_Stairway", "XK_KarstField", "XK_SwordRing",
                                      "XK_TaijiArray", "XK_SpiritSwirl", "XK_FloatScatter", "XK_CloudSea"}
    assert all(g.is_modifier and g.description for g in gens)
    shaders = [g for g in bpy.data.node_groups if g.asset_data and g.bl_idname == "ShaderNodeTree"]
    assert len(shaders) == 7
    assert len([m for m in bpy.data.materials if m.asset_data]) >= 12
    assert bpy.data.worlds["XK_World_Dawn"].asset_data is not None
    cats = (kit.parent / "blender_assets.cats.txt").read_text(encoding="utf-8")
    for idb in base + gens + shaders:
        assert idb.asset_data.catalog_id in cats


def test_showcase_is_assembled_from_few_base_assets(kit):
    insts = instances()
    used = {name for name, _ in insts}
    base = {"XK_Mote", "XK_Petal", "XK_Pine", "XK_Rock_A", "XK_Rock_B", "XK_Slab", "XK_Sword"}
    assert base <= used, base - used
    # 视觉复杂度来自组合：数千个实例，只引用 7 个基础网格 + 生成器内的程序几何
    assert len(insts) > 2000
    base_refs = sum(1 for name, _ in insts if name in base)
    assert base_refs / len(base) > 200  # 实测约 265 次/资产（1857 实例 / 7 网格）


def test_no_keyframes_animation_is_procedural(kit):
    import bpy

    assert len(bpy.data.actions) == 0
    a = [m.translation.copy() for _, m in instances("Sword_Ring", 1)]
    b = [m.translation.copy() for _, m in instances("Sword_Ring", 150)]
    assert len(a) == len(b) == 44
    assert max((p - q).length for p, q in zip(a, b)) > 0.5


def test_sword_tips_point_at_center(kit):
    import bpy
    from mathutils import Vector

    obj = bpy.data.objects["Sword_Ring"]
    for k, v in (("微倾", 0.0), ("共振", 0.0), ("转速", 0.0)):
        set_input(obj, k, v)
    center = obj.matrix_world.translation
    for _, m in instances("Sword_Ring"):
        if abs((m.translation - center).length - 11.5) > 0.05:
            continue
        tip = (m.to_3x3() @ Vector((0, 0, 1))).normalized()
        assert tip.dot((center - m.translation).normalized()) > 0.999


def test_karst_keeps_corridor_clear(kit):
    import bpy
    from mathutils import Vector, geometry

    corridor = bpy.data.objects["Keep_Clear_Corridor"]
    pts = [corridor.matrix_world @ p.co.xyz for p in corridor.data.splines[0].points]
    flat = [Vector((p.x, p.y, 0)) for p in pts]
    pillars = [m.translation for name, m in instances("KarstField_Near") if name.startswith("KarstField")]
    assert len(pillars) > 10
    for p in pillars:
        q = Vector((p.x, p.y, 0))
        best = min((q - (a if t < 0 else b if t > 1 else c)).length
                   for a, b in zip(flat, flat[1:]) for c, t in [geometry.intersect_point_line(q, a, b)])
        assert best >= 30.0 * 0.85 - 1e-3


def test_stairway_reuses_on_any_curve(kit):
    """把生成器挂到一条新曲线上：无残破时，每级恰好 N 块石条。"""
    import bpy

    cu = bpy.data.curves.new("T", "CURVE")
    cu.dimensions = "3D"
    sp = cu.splines.new("POLY")
    sp.points.add(1)
    sp.points[0].co, sp.points[1].co = (0, 0, 0, 1), (0, 9, 0, 1)
    ob = bpy.data.objects.new("T_Stairs", cu)
    bpy.context.scene.collection.objects.link(ob)
    mod = ob.modifiers.new("s", "NODES")
    mod.node_group = bpy.data.node_groups["XK_Stairway"]
    for k, v in (("残破强度", 0.0), ("碎石量", 0.0), ("每级石条数", 4)):
        set_input(ob, k, v)
    names = [n for n, _ in instances("T_Stairs")]
    assert names and set(names) == {"XK_Slab"}
    assert len(names) % 4 == 0 and len(names) // 4 in (10, 11)


def test_taiji_bagua_trigrams(kit):
    """先天八卦共 12 条阳爻（整条）+ 12 条阴爻（各断成两段）= 36 段金饰。"""
    import bpy

    obj = bpy.data.objects["Taiji_Array"]
    me = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    gold = next(i for i, m in enumerate(me.materials) if m and m.name == "XK_GildedInlay")
    assert sum(1 for p in me.polygons if p.material_index == gold) == 36 * 6


def test_materials_are_eevee_compatible(kit):
    import bpy

    trees = [m.node_tree for m in bpy.data.materials if m.node_tree] + \
            [g for g in bpy.data.node_groups if g.bl_idname == "ShaderNodeTree"]
    for t in trees:
        for n in t.nodes:
            assert n.bl_idname != "ShaderNodeBevel", t.name
            if n.bl_idname == "ShaderNodeNewGeometry":
                assert not n.outputs["Pointiness"].is_linked, t.name
    scene = bpy.context.scene
    assert scene.render.engine == "BLENDER_EEVEE"
    out = next(n for n in scene.world.node_tree.nodes if n.bl_idname == "ShaderNodeOutputWorld")
    assert not out.inputs["Volume"].is_linked  # EEVEE 世界体积会吞掉天空
    assert math.isclose(scene.render.fps, 30)
