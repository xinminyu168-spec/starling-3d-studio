"""星灵 · 仙侠程序化资产库（Blender 5.0，EEVEE 实时）。

生成一个 .blend：
  * 资产库：7 个基础网格、8 个几何节点生成器、7 个着色器组 + 材质、1 个世界，全部标记为资产并分好目录
  * 示范场景 XK_Showcase：只用上述资产组合出“云海断阶与浮空太极剑阵”，演示一种搭法

用法：
  blender -b --python build_kit.py -- --out xianxia_kit.blend
  blender -b --python build_kit.py -- --out xianxia_kit.blend --preview previews --pct 50 --frames 1,150
  （或 bpy==5.0.1 模块：python build_kit.py -- ...）

把输出目录添加到 “偏好设置 > 文件路径 > 资产库”，即可在资产浏览器里拖用；
也可直接 “文件 > 追加” 节点组 / 材质 / 物体。
"""
import argparse
import math
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

from xk_assets import build_assets  # noqa: E402
from xk_generators import build_generators  # noqa: E402
from xk_materials import PALETTE, build_haze, build_materials, build_world  # noqa: E402
from xk_nodes import NT, set_modifier_input, sock, srgb  # noqa: E402

CATALOGS = ["仙侠", "仙侠/生成器", "仙侠/工具", "仙侠/着色器", "仙侠/材质", "仙侠/基础资产", "仙侠/环境"]


def cat_id(path):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "starling-xianxia-kit/" + path))


def clear_scene():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras,
                 bpy.data.curves, bpy.data.node_groups, bpy.data.worlds, bpy.data.images, bpy.data.volumes):
        for item in list(coll):
            coll.remove(item)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)


def layer_coll(name, root=None):
    root = root or bpy.context.view_layer.layer_collection
    if root.name == name:
        return root
    for ch in root.children:
        hit = layer_coll(name, ch)
        if hit:
            return hit
    return None


def mark_assets(G, M, A, gens, world, sky):
    def mark(idb, catalog, tags=()):
        idb.asset_mark()
        ad = idb.asset_data
        ad.catalog_id = cat_id(catalog)
        desc = getattr(idb, "description", "") or ""
        if desc:
            ad.description = desc
        for t in ("仙侠", "xianxia", *tags):
            ad.tags.new(t, skip_if_exists=True)
        ad.author = "Starling 3D Studio"

    for key, ng in gens.items():
        ng.is_modifier = True
        mark(ng, "仙侠/工具" if key == "drift" else "仙侠/生成器", ("geometry-nodes", "procedural"))
    for ng in list(G.values()) + [sky]:
        mark(ng, "仙侠/着色器", ("shader",))
    for m in M.values():
        mark(m, "仙侠/材质", ("material", "eevee"))
    for ob in A.values():
        mark(ob, "仙侠/基础资产", ("base-mesh",))
    mark(world, "仙侠/环境", ("world", "sky"))


def write_catalogs(directory):
    lines = ["# Blender asset catalog definition file", "VERSION 1", ""]
    for path in CATALOGS:
        lines.append(f"{cat_id(path)}:{path}:{path.replace('/', '-')}")
    with open(os.path.join(directory, "blender_assets.cats.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


# ---------------------------------------------------------------------------
# 示范场景（只组合资产，不新增任何几何）
# ---------------------------------------------------------------------------
def _empty_mesh(name, coll, loc=(0, 0, 0), rot=(0, 0, 0)):
    ob = bpy.data.objects.new(name, bpy.data.meshes.new(name))
    coll.objects.link(ob)
    ob.location, ob.rotation_euler = loc, rot
    return ob


def _box(name, coll, center, size, display="BOUNDS"):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    ob.location = center
    ob.display_type = display
    return ob


def _plane(name, coll, center, size):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    bmesh.ops.scale(bm, vec=(size[0], size[1], 1), verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    ob.location = center
    ob.display_type = "WIRE"
    return ob


def _curve(name, coll, pts, kind="BEZIER"):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    sp = cu.splines.new(kind)
    if kind == "BEZIER":
        sp.bezier_points.add(len(pts) - 1)
        for bp, p in zip(sp.bezier_points, pts):
            bp.co = p
            bp.handle_left_type = bp.handle_right_type = "AUTO"
    else:
        sp.points.add(len(pts) - 1)
        for pt, p in zip(sp.points, pts):
            pt.co = (*p, 1.0)
    cu.resolution_u = 24
    ob = bpy.data.objects.new(name, cu)
    coll.objects.link(ob)
    return ob


def _gn(ob, group, **values):
    mod = ob.modifiers.new(group.name, "NODES")
    mod.node_group = group
    for k, v in values.items():
        set_modifier_input(mod, k, v)
    return mod


def build_showcase(scene, gens, C, world):
    sc = bpy.data.collections.new("XK_Showcase")
    scene.collection.children.link(sc)
    guides = bpy.data.collections.new("XK_Guides")
    sc.children.link(guides)

    taiji_at = Vector((0, 84, 31))
    face_cam = (math.radians(90), 0, 0)  # 环类生成器以 +Z 为朝向：转向 -Y（镜头方向）

    stair_curve = _curve("Stair_Path", sc, [(0, 0, 0), (3.5, 18, 0), (-3.5, 38, 0), (1.5, 56, 0), (0, 72, 0)])
    _gn(stair_curve, gens["stairway"], 种子=3)

    corridor = _curve("Keep_Clear_Corridor", guides, [(0, -20, 3), (0, 72, 18), (0, 84, 31), (0, 120, 40)], "POLY")
    corridor.hide_render = True

    near = _plane("KarstField_Near", guides, (0, 70, -18), (260, 260))
    _gn(near, gens["karst"], 间距=19.0, 最低=40.0, 最高=100.0, 最细=3.2, 最粗=6.5, 避让对象=corridor, 避让半径=30.0, 种子=1)
    far = _plane("KarstField_Far", guides, (0, 420, -40), (900, 500))
    _gn(far, gens["karst"], 间距=42.0, 最低=70.0, 最高=150.0, 最细=10.0, 最粗=20.0, 下沉=30.0,
        避让对象=corridor, 避让半径=55.0, 松树密度=0.012, 松树尺寸=2.2, 种子=7)

    for name, group, kw in (("Taiji_Array", gens["taiji"], {}),
                            ("Sword_Ring", gens["sword_ring"], {"种子": 2}),
                            ("Spirit_Swirl", gens["swirl"], {})):
        _gn(_empty_mesh(name, sc, taiji_at, face_cam), group, **kw)

    rocks_vol = _box("FloatRocks_Volume", guides, (0, 52, 22), (70, 80, 36))
    _gn(rocks_vol, gens["scatter"], 密度=0.0011, 最小尺寸=0.25, 最大尺寸=1.0, 避让对象=corridor, 避让半径=8.0, 种子=4)
    spirit_vol = _box("SpiritMotes_Volume", guides, (0, 45, 18), (60, 100, 34))
    _gn(spirit_vol, gens["scatter"], 实例集合=C["XK_Spirit"], 密度=0.001, 最小尺寸=0.6, 最大尺寸=1.6,
        避让对象=corridor, 避让半径=2.5, 漂浮幅度=1.5, 翻滚=0.6, 种子=9)

    haze = _box("Atmosphere_Haze", guides, (0, 300, 120), (1400, 1400, 420))
    haze.data.materials.append(bpy.data.materials["XK_AirHaze"])
    clouds = _plane("CloudSea_Area", guides, (0, 150, -3), (420, 520))
    _gn(clouds, gens["cloud"], 覆盖率=0.62, 云团尺寸=9.0, 云层厚度=8.0, 体素=1.2)

    # 镜头：低机位仰角，S 形石阶把视线引向上三分之一处的法阵
    cam_data = bpy.data.cameras.new("Camera")
    cam_data.lens = 28
    cam_data.clip_end = 3000
    cam = bpy.data.objects.new("Camera", cam_data)
    sc.objects.link(cam)
    cam.location = (0.6, -14, 4.2)
    cam.rotation_euler = (Vector((0, 84, 22)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    # 灯光：低角度暖阳逆光（与天空太阳方向一致）+ 法阵暖金光照亮云海
    to_sun = Vector((-0.07, 0.97, 0.21)).normalized()
    sun = bpy.data.objects.new("Sun_Dawn", bpy.data.lights.new("Sun_Dawn", "SUN"))
    sc.objects.link(sun)
    sun.data.color = srgb(PALETTE["sun"])[:3]
    sun.data.energy = 5.0
    sun.data.angle = math.radians(1.5)
    sun.rotation_euler = (-to_sun).to_track_quat("-Z", "Y").to_euler()
    fill = bpy.data.objects.new("Sun_SkyFill", bpy.data.lights.new("Sun_SkyFill", "SUN"))
    sc.objects.link(fill)
    fill.data.color = srgb("#BCD3E6")[:3]
    fill.data.energy = 0.9
    fill.data.angle = math.radians(20)
    fill.rotation_euler = Vector((0, 0.7, -0.7)).to_track_quat("-Z", "Y").to_euler()  # 来自镜头后上方的冷色天光
    glow = bpy.data.objects.new("Array_Glow", bpy.data.lights.new("Array_Glow", "POINT"))
    sc.objects.link(glow)
    glow.data.color = srgb("#F2B45A")[:3]
    glow.data.energy = 15000
    glow.data.shadow_soft_size = 3.0
    glow.location = taiji_at
    under = bpy.data.objects.new("Array_CloudLight", bpy.data.lights.new("Array_CloudLight", "AREA"))
    sc.objects.link(under)
    under.data.shape, under.data.size = "DISK", 14
    under.data.color = srgb("#F5B35B")[:3]
    under.data.energy = 30000
    under.location = taiji_at - Vector((0, 0, 12))

    scene.world = world
    sky_node = next(n for n in world.node_tree.nodes if n.bl_idname == "ShaderNodeGroup")
    sock(sky_node.inputs, "太阳方向").default_value = to_sun
    return sc


def setup_render(scene):
    scene.render.engine = "BLENDER_EEVEE"
    ee = scene.eevee
    ee.taa_render_samples = 32
    ee.taa_samples = 16
    ee.use_raytracing = True
    ee.ray_tracing_method = "SCREEN"
    ee.use_shadows = True
    ee.use_fast_gi = True
    ee.volumetric_tile_size = "4"
    ee.volumetric_samples = 64
    ee.volumetric_start = 0.5
    ee.volumetric_end = 800
    ee.use_volumetric_shadows = True
    scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
    scene.render.fps = 30
    scene.frame_start, scene.frame_end = 1, 300
    scene.render.film_transparent = False
    vs = scene.view_settings
    vs.view_transform = "AgX"
    vs.look = "AgX - Medium High Contrast"
    vs.exposure = 0.0

    ng = bpy.data.node_groups.new("XK_Compositing", "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    b = NT(ng)
    rl = b.n("CompositorNodeRLayers")
    rl.scene = scene
    g = b.n("CompositorNodeGlare")
    g.inputs["Type"].default_value = "Bloom"
    for k, v in (("Threshold", 1.0), ("Strength", 0.45), ("Size", 0.7)):
        sock(g.inputs, k).default_value = v
    b.l(rl.outputs["Image"], g.inputs["Image"])
    cb = b.n("CompositorNodeColorBalance")
    sock(cb.inputs, "Color Lift").default_value = (0.97, 1.0, 1.03, 1)
    sock(cb.inputs, "Color Gain").default_value = (1.03, 1.0, 0.97, 1)
    b.l(g.outputs["Image"], cb.inputs["Image"])
    go = b.n("NodeGroupOutput")
    b.l(cb.outputs["Image"], go.inputs[0])
    scene.compositing_node_group = ng
    scene.render.use_compositing = True


def build(showcase=True):
    clear_scene()
    scene = bpy.context.scene
    scene.name = "XK_Showcase"
    G, M = build_materials()
    sky, world = build_world()
    M["haze"] = build_haze()
    lib, colls, A = build_assets(M, scene.collection)
    gens = build_generators(A, colls, M)
    mark_assets(G, M, A, gens, world, sky)
    layer_coll("XK_Library").exclude = True
    if showcase:
        build_showcase(scene, gens, colls, world)
    else:
        scene.world = world
    setup_render(scene)
    scene.frame_set(1)
    return scene


def render(out_dir, frames, pct, samples):
    scene = bpy.context.scene
    scene.render.resolution_percentage = pct
    scene.eevee.taa_render_samples = samples
    os.makedirs(out_dir, exist_ok=True)
    for f in frames:
        scene.frame_set(f)
        scene.render.filepath = os.path.join(os.path.abspath(out_dir), f"showcase_{f:04d}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[xk] rendered {scene.render.filepath}")
    scene.render.resolution_percentage = 100
    scene.eevee.taa_render_samples = 32


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser(description="Build the Starling xianxia procedural asset kit")
    ap.add_argument("--out", default="xianxia_kit.blend")
    ap.add_argument("--no-showcase", action="store_true")
    ap.add_argument("--preview")
    ap.add_argument("--frames", default="1")
    ap.add_argument("--pct", type=int, default=25)
    ap.add_argument("--samples", type=int, default=16)
    args = ap.parse_args(argv)
    build(showcase=not args.no_showcase)
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out)
    write_catalogs(os.path.dirname(out))
    print(f"[xk] saved {out}")
    if args.preview:
        render(args.preview, [int(f) for f in args.frames.split(",")], args.pct, args.samples)


if __name__ == "__main__":
    main()
