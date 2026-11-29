"""Structural checks for build_scene.py (runs the real CLI, then inspects the saved .blend)."""
import math
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "build_scene.py"


@pytest.fixture(scope="module")
def scene(tmp_path_factory):
    import bpy

    out = tmp_path_factory.mktemp("xianxia") / "scene.blend"
    proc = subprocess.run([sys.executable, str(SCRIPT), "--", "--out", str(out)],
                          capture_output=True, text=True, timeout=600)
    assert proc.returncode == 0, proc.stdout[-2000:] + proc.stderr[-2000:]
    assert out.is_file()
    bpy.ops.wm.open_mainfile(filepath=str(out))
    return bpy.context.scene


def gn_input(obj, name):
    mod = next(m for m in obj.modifiers if m.type == "NODES")
    item = next(i for i in mod.node_group.interface.items_tree
                if getattr(i, "in_out", None) == "INPUT" and i.name == name)
    return mod, item.identifier


def set_gn(obj, name, value):
    mod, ident = gn_input(obj, name)
    mod[ident] = value
    obj.update_tag()


def instances_of(parent_name, frame=1):
    import bpy

    bpy.context.scene.frame_set(frame)
    dg = bpy.context.evaluated_depsgraph_get()
    return [inst.matrix_world.copy() for inst in dg.object_instances
            if inst.is_instance and inst.parent and inst.parent.name == parent_name]


def test_collections_and_assets(scene):
    import bpy

    for name in ("env_stairs", "env_peaks", "hero_taiji", "inst_assets", "vfx_cloud", "lights_cam",
                 "stone_shards", "spirit_swords", "lingqi_pt", "stairs_cells"):
        assert name in bpy.data.collections, name
    assert len(bpy.data.collections["spirit_swords"].objects) == 3
    assert len(bpy.data.collections["lingqi_pt"].objects) == 3
    assert 6 <= len(bpy.data.collections["stone_shards"].objects) <= 8
    cells = bpy.data.collections["stairs_cells"].objects
    assert 50 <= len(cells) <= 600  # Source Limit 600
    assert len(bpy.data.objects["Stairs_Main"].data.polygons) > 0
    for mat in ("Wet_Bluestone", "Ancient_Bronze", "Jade_Core", "Spirit_Sword_Mat", "Cloud_Sea", "Sky_Mist"):
        assert mat in bpy.data.materials, mat


def test_sword_ring_count_and_tips_point_at_array_center(scene):
    import bpy
    from mathutils import Vector

    obj = bpy.data.objects["Sword_Array"]
    assert len(instances_of("Sword_Array")) == 28 + 16
    set_gn(obj, "Jitter", 0.0)
    set_gn(obj, "Resonance", 0.0)
    mats = instances_of("Sword_Array")
    center = obj.matrix_world.translation
    inner = [m for m in mats if abs((m.translation - center).length - 11.5) < 0.05]
    assert len(inner) == 28
    for m in inner:
        tip_dir = (m.to_3x3() @ Vector((0, 0, 1))).normalized()
        to_center = (center - m.translation).normalized()
        assert tip_dir.dot(to_center) > 0.999
        assert abs(m.translation.y - center.y) < 1e-3  # 立起：圆环所在平面正对镜头（法线沿 Y）


def test_floating_shards_keep_camera_corridor_clear(scene):
    import bpy
    from mathutils import Vector, geometry

    obj = bpy.data.objects["Air_Container"]
    set_gn(obj, "Drift Amplitude", 0.0)
    mod, a_id = gn_input(obj, "Avoid Start")
    _, b_id = gn_input(obj, "Avoid End")
    _, r_id = gn_input(obj, "Avoid Radius")
    a, b, radius = Vector(mod[a_id]), Vector(mod[b_id]), mod[r_id]
    mats = instances_of("Air_Container")
    assert 100 < len(mats) < 2000
    for m in mats:
        p = m.translation
        closest, t = geometry.intersect_point_line(p, a, b)
        closest = a if t < 0 else b if t > 1 else closest
        assert (p - closest).length >= radius - 1e-3


def test_animation_keys(scene):
    import bpy

    cam = scene.camera
    scene.frame_set(1)
    y1 = cam.location.y
    scene.frame_set(300)
    assert math.isclose(cam.location.y - y1, 18.0, abs_tol=0.01)
    scene.frame_set(1)
    r0 = {n: bpy.data.objects[n].rotation_euler.z for n in ("Ring_Outer", "Ring_Middle")}
    scene.frame_set(300)
    assert math.isclose(bpy.data.objects["Ring_Outer"].rotation_euler.z - r0["Ring_Outer"], math.radians(-45), abs_tol=1e-4)
    assert math.isclose(bpy.data.objects["Ring_Middle"].rotation_euler.z - r0["Ring_Middle"], math.radians(75), abs_tol=1e-4)
    scene.frame_set(30)  # linear (not Bezier ease-in): proportional progress early in the shot
    assert math.isclose(bpy.data.objects["Ring_Outer"].rotation_euler.z - r0["Ring_Outer"],
                        math.radians(-45) * 29 / 299, abs_tol=1e-3)
    assert math.isclose(cam.location.y - y1, 18.0 * 29 / 299, abs_tol=0.01)


def test_render_world_and_particles(scene):
    import bpy

    assert scene.render.engine == "CYCLES"
    assert scene.cycles.volume_bounces == 2
    assert scene.cycles.samples == 256
    assert scene.render.fps == 30 and scene.frame_end == 300
    assert scene.view_settings.view_transform == "AgX"
    assert scene.view_settings.look == "AgX - Medium High Contrast"
    glare = next(n for n in scene.compositing_node_group.nodes if n.bl_idname == "CompositorNodeGlare")
    assert glare.inputs["Type"].default_value == "Fog Glow"
    assert math.isclose(glare.inputs["Threshold"].default_value, 1.6, abs_tol=1e-6)
    sky = next(n for n in scene.world.node_tree.nodes if n.bl_idname == "ShaderNodeTexSky")
    assert sky.sky_type == "SINGLE_SCATTERING"
    ps = bpy.data.objects["Qi_Emitter"].particle_systems[0].settings
    assert (ps.count, ps.frame_start, ps.frame_end, ps.lifetime) == (2200, -40, 300, 130)
    assert ps.render_type == "COLLECTION" and ps.instance_collection.name == "lingqi_pt"
    assert bpy.data.objects["Vortex_Field"].field.type == "VORTEX"
    assert bpy.data.objects["Turbulence_Field"].field.type == "TURBULENCE"
