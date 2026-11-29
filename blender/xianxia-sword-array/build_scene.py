"""云海断阶与浮空太极剑阵 —— Blender 5.0 全流程自动搭建脚本。

对应《BLENDER 5.0 完整实战操作手册 · 东方仙侠全流程重构版》上篇 10 章 + 下篇 12 章。
每个 build_* 函数注释标明对应章节。参数集中在 P 字典，便于按手册微调。

用法：
  blender -b --python build_scene.py -- --out xianxia_sword_array.blend
  blender -b --python build_scene.py -- --out scene.blend --preview DIR --preview-scale 25 --preview-samples 16
  （或使用 bpy==5.0.1 模块：python build_scene.py -- ...）

与手册的已知差异（均为 5.0 API 或无界面自动化所需，详见 README）：
  * Cell Fracture 是扩展插件，无界面环境不保证可用 → 内置等效的凸 Voronoi 平面切分。
  * 石阶按曲线解析摆放（等价于 阵列 + 曲线修改器 应用后的结果），可逐块碎裂。
  * Nishita 天空在 5.0 中名为 Single Scattering；Glare 节点参数已改为接口（强度/相对大小）。
  * 4D 噪波时间用“场景时间”节点代替 #frame/150 驱动器，无需允许自动运行脚本。
"""

import argparse
import math
import os
import random
import sys

import bpy  # noqa: I001 - bpy 模块须先于 bmesh 导入
import bmesh
from mathutils import Matrix, Vector, noise

# ---------------------------------------------------------------------------
# 参数（与手册附录速查表一致；括号内为章节）
# ---------------------------------------------------------------------------
P = {
    # 上篇 01：单阶 4.8 × 0.85 × 0.32 m，64 级，相对偏移 (0, 1.02, 0.58)
    "step_size": (4.8, 0.85, 0.32),
    "step_bevel": (0.03, 2),
    "step_count": 64,
    "step_offset": (0.0, 1.02, 0.58),
    "curve_amplitude": 3.2,  # S 形弧度（米）
    # 上篇 02：远端 1/3 碎裂；Source Limit 600（总碎块上限）；Margin 0.005
    "fracture_from": 2 / 3,
    "fracture_cells_per_step": (6, 9),
    "fracture_source_limit": 600,
    "fracture_margin": 0.005,
    "fracture_seed": 7,
    # 上篇 03：断阶起伏 + 外围碎块随机化 (0.6,0.6,0.8) / (18°,18°,25°)，缩小 0.65
    "edge_scale": 0.65,
    "edge_rand_loc": (0.6, 0.6, 0.8),
    "edge_rand_rot": (18.0, 18.0, 25.0),
    "peak_z_scale": 3.5,
    # 上篇 04：相机焦距 26 mm，裁剪 1500 m，外框遮罩 0.85
    "lens": 26.0,
    "clip_end": 1500.0,
    "passepartout": 0.85,
    # 上篇 05：飞剑长 2.4 m，空间容器 45 × 55 × 35 m
    "sword_length": 2.4,
    "air_container": (45.0, 55.0, 35.0),
    # 上篇 06/07：主环 11.5 m × 28，副环 16 m × 16 后移 4 m，缩放 0.80–1.25，微倾 ±0.08
    "ring_radius": 11.5,
    "ring_count": 28,
    "outer_radius": 16.0,
    "outer_count": 16,
    "outer_back": 4.0,
    "sword_scale": (0.80, 1.25),
    "sword_jitter": 0.08,
    # 上篇 07/08：碎石体积散布 + 4D 噪波
    "shard_voxels": 64,
    "shard_band": 0.2,
    "shard_density": 0.004,  # 手册 0.015–0.020 起步；实测 0.015 约 1100 块，满屏遮挡阵眼
    "shard_scale": (0.15, 0.85),
    "shard_drift": 3.2,
    "sword_drift": 0.35,
    "noise_period": 150.0,  # W = frame / 150
    "avoid_radius": 8.0,  # 下篇 05 防遮挡：镜头→阵眼通道内不散布碎石
    # 上篇 09：300 帧 / 30 fps，推进 18 m；三环 6.8/5.1/3.5，灵核 2.6
    "fps": 30,
    "frames": 300,
    "dolly": 18.0,
    "rings": (6.8, 5.1, 3.5),
    "ring_section": (0.7, 0.6),  # 径向宽度 × 厚度
    "ring_spin": (45.0, -75.0, 120.0),
    "core_radius": 2.6,
    # 上篇 10 / 下篇 03：云海 160 × 180 × 18 m
    "cloud_size": (160.0, 180.0, 18.0),
    "cloud_top": 1.2,  # 前约 6 级石阶与山腰没入云海；镜头起点抬到云面之上
    "cloud_density": 0.085,
    # 下篇 04：天空
    "sun_elevation": 3.5,
    "sun_rotation": 35.0,  # 手册 145°；本场景镜头朝 +Y，35° 才是灵盘斜侧后方逆光（145° 为顺光）
    "air": 1.6,
    "dust": 2.4,
    "ozone": 4.5,
    "world_strength": 0.18,
    "mist_density": 0.0025,
    # 下篇 07/11：灯光
    "rim_light": ((65.0, 2.5), "#7DD3FC", 3200.0, 65.0),
    "gold_light": (8.0, "#F59E0B", 6500.0),
    "fill_light": (4.0, "#E6F7FF", 600.0),
    # 下篇 09：灵气微粒
    "lingqi_voxel_density": 0.08,
    "lingqi_density": 0.02,  # 手册 0.15（约 1.2 万点）在 AgX 下过亮成片，取 0.02
    "lingqi_seed": 2,
    "lingqi_scale": (0.25, 0.90),
    # 下篇 10：环阵粒子
    "emitter_torus": (9.5, 1.8),
    "particles": dict(count=2200, start=-40, end=300, life=130, gravity=-0.05, size=0.18, rand=0.75),
    "vortex": (3.5, 0.35),
    "turbulence": (4.2, 28.0, 0.5),
    # 下篇 11/12：渲染
    "resolution": (1920, 1080),
    "samples": 256,
    "adaptive_threshold": 0.02,
    "volume_bounces": 2,
    "glare": dict(threshold=1.6, size=0.5, strength=0.4),
}

COLLECTIONS = ["env_stairs", "env_peaks", "hero_taiji", "inst_assets", "vfx_cloud", "lights_cam"]


# ---------------------------------------------------------------------------
# 通用工具
# ---------------------------------------------------------------------------
def srgb(hex_str, alpha=1.0):
    h = hex_str.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, alpha)


def clear_scene():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights,
                 bpy.data.cameras, bpy.data.curves, bpy.data.particles, bpy.data.textures,
                 bpy.data.node_groups, bpy.data.worlds, bpy.data.actions, bpy.data.images):
        for item in list(coll):
            coll.remove(item)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)


def collection(name, parent=None):
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    return c


def layer_collection(name, root=None):
    root = root or bpy.context.view_layer.layer_collection
    if root.name == name:
        return root
    for ch in root.children:
        found = layer_collection(name, ch)
        if found:
            return found
    return None


def obj_from_bm(name, bm, coll, mat=None, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    if mat:
        me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def look_at(src, dst, roll_up=Vector((0, 0, 1))):
    d = (Vector(dst) - Vector(src)).normalized()
    return d.to_track_quat("-Z", "Y").to_euler()


def make_linear(ob):
    """上篇 09：全选关键帧按 T → 线性。5.0 动作为分层结构（layers/strips/channelbags）。"""
    action = ob.animation_data.action
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                for fc in bag.fcurves:
                    for kp in fc.keyframe_points:
                        kp.interpolation = "LINEAR"


def set_socket(mod, group, name, value):
    for item in group.interface.items_tree:
        if getattr(item, "in_out", None) == "INPUT" and item.name == name:
            mod[item.identifier] = value
            return
    raise KeyError(name)


# ---------------------------------------------------------------------------
# 节点小工具
# ---------------------------------------------------------------------------
def sock(coll, key):
    """按 identifier 或显示名查找接口（5.0 中部分接口同名）。"""
    if isinstance(key, int):
        return coll[key]
    for s in coll:
        if s.identifier == key:
            return s
    for s in coll:
        if s.name == key:
            return s
    raise KeyError(key)


class NT:
    """简化的节点树构建器：n() 建节点，l() 连线。"""

    def __init__(self, tree):
        self.t = tree
        self.x = 0

    def n(self, kind, inputs=None, **props):
        node = self.t.nodes.new(kind)
        for k, v in props.items():
            setattr(node, k, v)
        for k, v in (inputs or {}).items():
            sock(node.inputs, k).default_value = v
        node.location = (self.x, 0)
        self.x += 200
        return node

    def l(self, a, b):
        self.t.links.new(a, b)

    def math(self, op, a, b=None, clamp=False):
        m = self.n("ShaderNodeMath", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                m.inputs[i].default_value = v
            else:
                self.l(v, m.inputs[i])
        return m.outputs[0]

    def vmath(self, op, a, b=None):
        m = self.n("ShaderNodeVectorMath", operation=op)
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (tuple, list, Vector)):
                m.inputs[i].default_value = v
            elif isinstance(v, (int, float)):
                m.inputs["Scale"].default_value = v
            else:
                self.l(v, m.inputs[i])
        return m.outputs["Value"] if op in ("DOT_PRODUCT", "LENGTH", "DISTANCE") else m.outputs["Vector"]

    def ramp(self, fac, stops, interp="LINEAR"):
        r = self.n("ShaderNodeValToRGB")
        cr = r.color_ramp
        cr.interpolation = interp
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for el, (pos, col) in zip(cr.elements, stops):
            el.position = pos
            el.color = srgb(col) if isinstance(col, str) else col
        self.l(fac, r.inputs[0])
        return r

    def mix(self, fac, a, b, blend="MIX"):
        m = self.n("ShaderNodeMix", data_type="RGBA", blend_type=blend)
        for key, v in (("Factor_Float", fac), ("A_Color", a), ("B_Color", b)):
            if isinstance(v, (tuple, list, int, float)):
                sock(m.inputs, key).default_value = v
            else:
                self.l(v, sock(m.inputs, key))
        return sock(m.outputs, "Result_Color")


def new_material(name):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    for nd in list(nt.nodes):
        nt.nodes.remove(nd)
    b = NT(nt)
    out = b.n("ShaderNodeOutputMaterial")
    return mat, b, out


# ---------------------------------------------------------------------------
# 下篇 01/02/06/08 等：材质
# ---------------------------------------------------------------------------
def build_materials():
    M = {}

    # 下篇 06：湿润青石（Wet_Bluestone）
    mat, b, out = new_material("Wet_Bluestone")
    tc = b.n("ShaderNodeTexCoord")
    n65 = b.n("ShaderNodeTexNoise", {"Scale": 6.5, "Detail": 8.0, "Roughness": 0.6})
    b.l(tc.outputs["Object"], n65.inputs["Vector"])
    base = b.mix(n65.outputs["Fac"] if "Fac" in n65.outputs else n65.outputs[0], srgb("#283336"), srgb("#141A1C"))
    ao = b.n("ShaderNodeAmbientOcclusion", {"Distance": 0.4})
    moss_fac = b.math("SUBTRACT", 1.0, ao.outputs["AO"], clamp=True)
    moss_fac = b.math("POWER", moss_fac, 0.7)
    col = b.mix(moss_fac, base, srgb("#1D3326"))
    n28 = b.n("ShaderNodeTexNoise", {"Scale": 2.8, "Detail": 4.0})
    b.l(tc.outputs["Object"], n28.inputs["Vector"])
    rough = b.n("ShaderNodeMapRange", {"To Min": 0.14, "To Max": 0.62})
    b.l(n28.outputs[0], rough.inputs["Value"])
    vor = b.n("ShaderNodeTexVoronoi", {"Scale": 14.0})
    b.l(tc.outputs["Object"], vor.inputs["Vector"])
    bump = b.n("ShaderNodeBump", {"Strength": 0.35, "Distance": 0.05})
    b.l(vor.outputs["Distance"], bump.inputs["Height"])
    bsdf = b.n("ShaderNodeBsdfPrincipled")
    b.l(col, bsdf.inputs["Base Color"])
    b.l(rough.outputs["Result"], bsdf.inputs["Roughness"])
    b.l(bump.outputs["Normal"], bsdf.inputs["Normal"])
    b.l(bsdf.outputs["BSDF"], out.inputs["Surface"])
    M["stone"] = mat

    # 喀斯特峰林岩石（手册未单列参数，按青石色系 + 顶面苔绿）
    mat, b, out = new_material("Karst_Rock")
    tc = b.n("ShaderNodeTexCoord")
    mp = b.n("ShaderNodeMapping", {"Scale": (1.0, 1.0, 0.25)})
    b.l(tc.outputs["Object"], mp.inputs["Vector"])
    nz = b.n("ShaderNodeTexNoise", {"Scale": 0.35, "Detail": 10.0, "Roughness": 0.65})
    b.l(mp.outputs["Vector"], nz.inputs["Vector"])
    rock = b.mix(nz.outputs[0], srgb("#4A5752"), srgb("#1E2725"))
    geo = b.n("ShaderNodeNewGeometry")
    sep = b.n("ShaderNodeSeparateXYZ")
    b.l(geo.outputs["Normal"], sep.inputs["Vector"])
    top = b.n("ShaderNodeMapRange", {"From Min": 0.35, "From Max": 0.75})
    b.l(sep.outputs["Z"], top.inputs["Value"])
    col = b.mix(top.outputs["Result"], rock, srgb("#24402A"))
    vor = b.n("ShaderNodeTexVoronoi", {"Scale": 0.9})
    b.l(mp.outputs["Vector"], vor.inputs["Vector"])
    bump = b.n("ShaderNodeBump", {"Strength": 0.6, "Distance": 0.6})
    b.l(vor.outputs["Distance"], bump.inputs["Height"])
    bsdf = b.n("ShaderNodeBsdfPrincipled", {"Roughness": 0.85})
    b.l(col, bsdf.inputs["Base Color"])
    b.l(bump.outputs["Normal"], bsdf.inputs["Normal"])
    b.l(bsdf.outputs["BSDF"], out.inputs["Surface"])
    M["rock"] = mat

    # 下篇 01/02/08：古青铜（Ancient_Bronze）+ 鎏金铭文 + 尖锐度磨边
    mat, b, out = new_material("Ancient_Bronze")
    tc = b.n("ShaderNodeTexCoord")
    nz = b.n("ShaderNodeTexNoise", {"Scale": 12.0, "Detail": 6.0})
    b.l(tc.outputs["Object"], nz.inputs["Vector"])
    rough = b.n("ShaderNodeMapRange", {"To Min": 0.22, "To Max": 0.52})
    b.l(nz.outputs[0], rough.inputs["Value"])
    mp = b.n("ShaderNodeMapping")
    b.l(tc.outputs["Object"], mp.inputs["Vector"])
    drv = mp.inputs["Rotation"].driver_add("default_value", 2).driver
    drv.type = "SCRIPTED"
    drv.expression = "frame/80"  # 简单表达式，无需开启自动运行脚本
    # 铭文 = 正反平面 × 细笔画（Voronoi 边缘）× 随机字块（砖格式分组）；约覆盖 3–5% 表面
    front = b.n("ShaderNodeSeparateXYZ")
    b.l(tc.outputs["Normal"], front.inputs["Vector"])
    front = b.math("GREATER_THAN", b.math("ABSOLUTE", front.outputs["Z"]), 0.9)
    edge = b.n("ShaderNodeTexVoronoi", {"Scale": 7.0}, feature="DISTANCE_TO_EDGE")
    b.l(mp.outputs["Vector"], edge.inputs["Vector"])
    glyph = b.math("LESS_THAN", edge.outputs["Distance"], 0.03)
    pick = b.n("ShaderNodeTexVoronoi", {"Scale": 7.0}, feature="F1")
    b.l(mp.outputs["Vector"], pick.inputs["Vector"])
    pick_sep = b.n("ShaderNodeSeparateColor")
    b.l(pick.outputs["Color"], pick_sep.inputs[0])
    group = b.n("ShaderNodeTexVoronoi", {"Scale": 1.8}, feature="F1")
    b.l(mp.outputs["Vector"], group.inputs["Vector"])
    group_sep = b.n("ShaderNodeSeparateColor")
    b.l(group.outputs["Color"], group_sep.inputs[0])
    rune_raw = b.math("MULTIPLY", front, glyph)
    rune_raw = b.math("MULTIPLY", rune_raw, b.math("GREATER_THAN", pick_sep.outputs[0], 0.36))
    rune_raw = b.math("MULTIPLY", rune_raw, b.math("GREATER_THAN", group_sep.outputs[1], 0.62))
    geo = b.n("ShaderNodeNewGeometry")
    point = b.ramp(geo.outputs["Pointiness"], [(0.48, (0, 0, 0, 1)), (0.56, (1, 1, 1, 1))])
    base = b.mix(point.outputs["Color"], srgb("#2D281E"), srgb("#B89352"))
    base = b.mix(rune_raw, base, srgb("#FFB84D"))
    rmix = b.n("ShaderNodeMix", data_type="FLOAT")
    b.l(point.outputs["Color"], sock(rmix.inputs, "Factor_Float"))
    b.l(rough.outputs["Result"], sock(rmix.inputs, "A_Float"))
    sock(rmix.inputs, "B_Float").default_value = 0.14
    bump_h = b.math("ADD", b.math("MULTIPLY", nz.outputs[0], 0.5), b.math("MULTIPLY", rune_raw, -0.6))
    bump = b.n("ShaderNodeBump", {"Strength": 0.15, "Distance": 0.02})
    b.l(bump_h, bump.inputs["Height"])
    bsdf = b.n("ShaderNodeBsdfPrincipled", {"Metallic": 0.9, "Emission Color": srgb("#FFB84D")})
    b.l(base, bsdf.inputs["Base Color"])
    b.l(sock(rmix.outputs, "Result_Float"), bsdf.inputs["Roughness"])
    b.l(b.math("MULTIPLY", rune_raw, 16.0), bsdf.inputs["Emission Strength"])
    b.l(bump.outputs["Normal"], bsdf.inputs["Normal"])
    b.l(bsdf.outputs["BSDF"], out.inputs["Surface"])
    M["bronze"] = mat

    # 下篇 01/02：半透明青玉内核（Jade_Core）+ 流转灵气
    mat, b, out = new_material("Jade_Core")
    tc = b.n("ShaderNodeTexCoord")
    nz = b.n("ShaderNodeTexNoise", {"Scale": 3.2, "Distortion": 2.2, "Detail": 4.0}, noise_dimensions="4D")
    b.l(tc.outputs["Object"], nz.inputs["Vector"])
    wdrv = nz.inputs["W"].driver_add("default_value").driver
    wdrv.type = "SCRIPTED"
    wdrv.expression = "frame/120"
    em = b.ramp(nz.outputs[0], [(0.3, "#0F766E"), (0.75, "#99F6E4")])
    bsdf = b.n("ShaderNodeBsdfPrincipled", {
        "Base Color": srgb("#5EEAD4"), "Metallic": 0.0, "Roughness": 0.12,
        "Transmission Weight": 0.65, "IOR": 1.66, "Subsurface Weight": 0.45,
        "Emission Strength": 6.0})  # 手册 18–24；AgX 下会过曝成白球，取 6 并交给 Glare
    b.l(em.outputs["Color"], bsdf.inputs["Emission Color"])
    b.l(bsdf.outputs["BSDF"], out.inputs["Surface"])
    M["jade"] = mat

    # 下篇 08：寒铁剑身（Spirit_Sword_Mat）+ 剑脊青白发光线
    mat, b, out = new_material("Spirit_Sword_Mat")
    tc = b.n("ShaderNodeTexCoord")
    sep = b.n("ShaderNodeSeparateXYZ")
    b.l(tc.outputs["Object"], sep.inputs["Vector"])
    ax = b.math("ABSOLUTE", sep.outputs["X"])
    spine = b.n("ShaderNodeMapRange", {"From Min": 0.004, "From Max": 0.012, "To Min": 1.0, "To Max": 0.0})
    b.l(ax, spine.inputs["Value"])
    blade = b.math("GREATER_THAN", sep.outputs["Z"], -0.85)
    glow = b.math("MULTIPLY", b.math("MULTIPLY", spine.outputs["Result"], blade), 8.0)
    bsdf = b.n("ShaderNodeBsdfPrincipled", {
        "Base Color": srgb("#B8D4D8"), "Metallic": 0.95, "Roughness": 0.16,
        "Emission Color": srgb("#E0FBFF")})
    b.l(glow, bsdf.inputs["Emission Strength"])
    b.l(bsdf.outputs["BSDF"], out.inputs["Surface"])
    M["sword"] = mat

    # 下篇 09：灵气微粒
    for key, name, hexc in (("gold", "Lingqi_Gold", "#FCD34D"), ("cyan", "Lingqi_Cyan", "#5EEAD4")):
        mat, b, out = new_material(name)
        em = b.n("ShaderNodeEmission", {"Color": srgb(hexc), "Strength": 30.0})
        b.l(em.outputs[0], out.inputs["Surface"])
        M[key] = mat
    mat, b, out = new_material("Lingqi_Petal")
    bsdf = b.n("ShaderNodeBsdfPrincipled", {
        "Base Color": srgb("#FBE7EC"), "Roughness": 0.4, "Transmission Weight": 0.5,
        "Emission Color": srgb("#FDE68A"), "Emission Strength": 2.0, "Alpha": 0.85})
    b.l(bsdf.outputs["BSDF"], out.inputs["Surface"])
    M["petal"] = mat

    # 下篇 03：翻涌云海体积（高度衰减 × 3D 噪波云团 × 0.085）
    mat, b, out = new_material("Cloud_Sea")
    tc = b.n("ShaderNodeTexCoord")
    sep = b.n("ShaderNodeSeparateXYZ")
    b.l(tc.outputs["Generated"], sep.inputs["Vector"])
    hmask = b.n("ShaderNodeMapRange", {"From Min": 0.15, "From Max": 0.72, "To Min": 1.0, "To Max": 0.0}, clamp=True)
    b.l(sep.outputs["Z"], hmask.inputs["Value"])
    mp = b.n("ShaderNodeMapping", {"Scale": (1.0, 1.0, 0.35)})
    b.l(tc.outputs["Object"], mp.inputs["Vector"])
    nz = b.n("ShaderNodeTexNoise", {"Scale": 3.2 / 50.0, "Detail": 6.0, "Roughness": 0.58})
    b.l(mp.outputs["Vector"], nz.inputs["Vector"])
    cl = b.ramp(nz.outputs[0], [(0.42, (0, 0, 0, 1)), (0.62, (1, 1, 1, 1))])  # 手册白标 0.78，收窄以拉开云团
    dens = b.math("MULTIPLY", b.math("MULTIPLY", hmask.outputs["Result"], cl.outputs["Color"]), P["cloud_density"])
    vol = b.n("ShaderNodeVolumePrincipled", {"Color": srgb("#E6F0F2"), "Anisotropy": 0.35})
    b.l(dens, vol.inputs["Density"])
    b.l(vol.outputs[0], out.inputs["Volume"])
    M["cloud"] = mat

    # 下篇 04：高空薄雾（仅相机射线）
    mat, b, out = new_material("Sky_Mist")
    lp = b.n("ShaderNodeLightPath")
    dens = b.math("MULTIPLY", lp.outputs["Is Camera Ray"], P["mist_density"])
    vol = b.n("ShaderNodeVolumePrincipled", {"Color": srgb("#A7C4C8")})
    b.l(dens, vol.inputs["Density"])
    b.l(vol.outputs[0], out.inputs["Volume"])
    M["mist"] = mat
    return M


# ---------------------------------------------------------------------------
# 网格生成
# ---------------------------------------------------------------------------
def box_bm(size, bevel=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel[0], segments=bevel[1],
                        affect="EDGES", profile=0.5)
    return bm


def voronoi_cells(size, bevel, n_cells, rng, margin):
    """上篇 02 等效：在凸石板内按 Voronoi 平分面切分（同 Cell Fracture 的 Own Verts 思路）。"""
    hx, hy, hz = (s / 2 for s in size)
    seeds = [Vector((rng.uniform(-hx, hx) * 0.95, rng.uniform(-hy, hy) * 0.9, rng.uniform(-hz, hz) * 0.6))
             for _ in range(n_cells)]
    cells = []
    for i, si in enumerate(seeds):
        bm = box_bm(size, bevel)
        for j, sj in enumerate(seeds):
            if i == j:
                continue
            nrm = (sj - si).normalized()
            co = (si + sj) / 2 - nrm * (margin / 2)
            geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
            bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=co, plane_no=nrm, clear_outer=True)
            boundary = [e for e in bm.edges if e.is_boundary]
            if boundary:
                bmesh.ops.holes_fill(bm, edges=boundary, sides=0)
            if not bm.verts:
                break
        if len(bm.faces) < 4:
            bm.free()
            continue
        center = sum((v.co for v in bm.verts), Vector()) / len(bm.verts)
        bmesh.ops.translate(bm, vec=-center, verts=bm.verts)  # Recenter
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        cells.append((bm, center))
    return cells


def stair_frame(i):
    """上篇 01：阵列 64 级 + 贝塞尔 S 形曲线（解析等价）。返回该级的世界矩阵。"""
    w, d, h = P["step_size"]
    _, oy, oz = P["step_offset"]
    y = i * d * oy
    z = i * h * oz
    length = P["step_count"] * d * oy
    x = P["curve_amplitude"] * math.sin(math.pi * y / (length / 2))
    dx = P["curve_amplitude"] * math.pi / (length / 2) * math.cos(math.pi * y / (length / 2))
    yaw = -math.atan(dx)
    return Matrix.Translation((x, y, z + h / 2)) @ Matrix.Rotation(yaw, 4, "Z")


def build_stairs(C, M):
    """上篇 01–03：古石阶基底、远端碎裂、断阶起伏与外围碎块随机化。"""
    rng = random.Random(P["fracture_seed"])
    size = P["step_size"]
    n = P["step_count"]
    first_broken = int(n * P["fracture_from"])
    stairs = C["env_stairs"]
    cells_coll = collection("stairs_cells", stairs)

    # 参考曲线（便于在界面中继续手动编辑）
    cu = bpy.data.curves.new("Stair_Guide", "CURVE")
    cu.dimensions = "3D"
    sp = cu.splines.new("POLY")
    sp.points.add(n - 1)
    for i in range(n):
        sp.points[i].co = (*stair_frame(i).translation, 1.0)
    guide = bpy.data.objects.new("Stair_Guide", cu)
    stairs.objects.link(guide)
    guide.hide_render = True

    # 完整主阶合并为一个网格
    main = bmesh.new()
    block = box_bm(size, P["step_bevel"])
    tmp = bpy.data.meshes.new("_blk")
    block.to_mesh(tmp)
    block.free()
    for i in range(first_broken):
        jitter = Matrix.Rotation(rng.uniform(-0.01, 0.01), 4, "Z")
        tmp.transform(stair_frame(i) @ jitter)
        main.from_mesh(tmp)
        tmp.transform((stair_frame(i) @ jitter).inverted())
    bpy.data.meshes.remove(tmp)
    obj_from_bm("Stairs_Main", main, stairs, M["stone"])

    # 远端 1/3 逐级碎裂
    budget = P["fracture_source_limit"]
    total = 0
    shards = []
    for i in range(first_broken, n):
        if total >= budget:
            break
        k = rng.randint(*P["fracture_cells_per_step"])
        cells = voronoi_cells(size, P["step_bevel"], k, rng, P["fracture_margin"])
        mw = stair_frame(i)
        t = (i - first_broken) / max(1, n - first_broken - 1)
        for c_idx, (bm, center) in enumerate(cells):
            # 上篇 03-01：比例编辑式平滑起伏（越远越沉降 / 错落）
            sag = -0.9 * t * t + 0.35 * math.sin(i * 0.9)
            loc = mw @ center + Vector((0, 0, sag * (0.4 + 0.6 * t)))
            rot = mw.to_euler()
            scale = 1.0
            is_edge = abs(center.x) > size[0] * 0.28
            if is_edge:
                # 上篇 03-02：外围碎块外拉、缩小并随机化变换
                side = math.copysign(1.0, center.x)
                outward = (mw.to_3x3() @ Vector((side, 0, 0))) * rng.uniform(0.4, 1.6)
                rl, rr = P["edge_rand_loc"], P["edge_rand_rot"]
                loc += outward + Vector([rng.uniform(-a, a) for a in rl])
                rot.x += math.radians(rng.uniform(-rr[0], rr[0]))
                rot.y += math.radians(rng.uniform(-rr[1], rr[1]))
                rot.z += math.radians(rng.uniform(-rr[2], rr[2]))
                scale = P["edge_scale"]
            # 断口：部分远端碎块缺失，形成残阶
            if t > 0.55 and rng.random() < 0.25 * t:
                bm.free()
                continue
            ob = obj_from_bm(f"Stair_Cell_{i:02d}_{c_idx}", bm, cells_coll, M["stone"])
            ob.location = loc
            ob.rotation_euler = rot
            ob.scale = (scale,) * 3
            shards.append(ob)
            total += 1
    return shards


def build_peak(name, coll, mat, loc, radius, height, seed):
    """上篇 03-03：程序化喀斯特孤峰（细分柱体 + Voronoi/Clouds 置换）。"""
    rings, segs = 48, 40
    bm = bmesh.new()
    off = Vector((seed * 13.1, seed * 7.7, 0))
    grid = []
    for k in range(rings + 1):
        v = k / rings
        z = v * height
        taper = 1.0 - 0.35 * v ** 1.6
        cap = 1.0 if v < 0.96 else math.sqrt(max(0.0, 1 - ((v - 0.96) / 0.04) ** 2))
        row = []
        for s in range(segs):
            a = 2 * math.pi * s / segs
            d = Vector((math.cos(a), math.sin(a), 0))
            # 竖向刀劈斧凿：沿 Z 拉伸的噪波（对应 Z 轴拉高 3.5 倍）
            q = off + Vector((d.x * 1.3, d.y * 1.3, z / (P["peak_z_scale"] * radius)))
            crack = noise.noise(off + Vector((d.x * 6.0, d.y * 6.0, z / (P["peak_z_scale"] * radius * 2.5))))
            ledge = 0.06 * math.floor(noise.noise(Vector((seed, z / 6.0, 0))) * 3)  # 横向层理台阶
            r = radius * taper * cap * (1 + 0.24 * noise.noise(q) + 0.10 * crack + ledge)
            row.append(bm.verts.new((d.x * r, d.y * r, z)))
        grid.append(row)
    for k in range(rings):
        for s in range(segs):
            a, b2 = grid[k][s], grid[k][(s + 1) % segs]
            c, d = grid[k + 1][(s + 1) % segs], grid[k + 1][s]
            bm.faces.new((a, b2, c, d))
    bm.faces.new(list(reversed(grid[0])))
    top = bm.verts.new((0, 0, height * 1.005))
    for s in range(segs):
        bm.faces.new((grid[-1][s], grid[-1][(s + 1) % segs], top))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = obj_from_bm(name, bm, coll, mat, smooth=True)
    ob.location = loc
    ob.rotation_euler.z = seed
    sub = ob.modifiers.new("Subdivision", "SUBSURF")
    sub.levels, sub.render_levels = 1, 2
    for tex_kind, size, strength in (("VORONOI", 1.6, 1.4), ("CLOUDS", 4.0, 1.0)):
        tex = bpy.data.textures.get(f"Peak_{tex_kind}") or bpy.data.textures.new(f"Peak_{tex_kind}", tex_kind)
        tex.noise_scale = size
        dm = ob.modifiers.new(f"Displace_{tex_kind}", "DISPLACE")
        dm.texture = tex
        dm.texture_coords = "LOCAL"
        dm.strength = strength
        dm.mid_level = 0.5
    return ob


def build_peaks(C, M):
    rng = random.Random(11)
    peaks = []
    idx = 0
    # 两侧前中景：近大远小、中央留出云海通道（三远法：高远 + 深远）
    for side in (-1, 1):
        for k in range(7):
            y = -10 + k * 22 + rng.uniform(-6, 6)
            x = side * (20 + k * 3.5 + rng.uniform(0, 12))
            h = rng.uniform(55, 95) * (1.15 if k < 2 else 1.0)
            r = rng.uniform(5.5, 9.5)
            peaks.append(build_peak(f"Peak_{idx:02d}", C["env_peaks"], M["rock"],
                                    (x, y, -40), r, h, idx + 1))
            idx += 1
    # 远景：留白承接太极灵盘
    for k in range(6):
        x = (-1) ** k * rng.uniform(45, 120)
        y = rng.uniform(170, 320)
        peaks.append(build_peak(f"Peak_Far_{k}", C["env_peaks"], M["rock"],
                                (x, y, -45), rng.uniform(10, 18), rng.uniform(90, 140), 40 + k))
    return peaks


def sword_bm(variant):
    """上篇 05-02：低面数飞剑，剑尖严格指向 +Z，原点位于几何中心。"""
    L = P["sword_length"]
    w = (0.17, 0.13, 0.2)[variant]
    t = 0.045
    guard_w = (0.52, 0.4, 0.62)[variant]
    bm = bmesh.new()
    z0, z1, ztip = 0.35, L - 0.32, L
    sec0 = [bm.verts.new(p) for p in ((w / 2, 0, z0), (0, t / 2, z0), (-w / 2, 0, z0), (0, -t / 2, z0))]
    sec1 = [bm.verts.new(p) for p in ((w / 2 * 0.92, 0, z1), (0, t / 2, z1), (-w / 2 * 0.92, 0, z1), (0, -t / 2, z1))]
    tip = bm.verts.new((0, 0, ztip))
    for i in range(4):
        bm.faces.new((sec0[i], sec0[(i + 1) % 4], sec1[(i + 1) % 4], sec1[i]))
        bm.faces.new((sec1[i], sec1[(i + 1) % 4], tip))
    bm.faces.new(list(reversed(sec0)))
    guard = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    bmesh.ops.scale(bm, vec=(guard_w, 0.09, 0.07), verts=guard)
    bmesh.ops.translate(bm, vec=(0, 0, 0.31), verts=guard)
    grip = bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=0.03, radius2=0.028, depth=0.28)["verts"]
    bmesh.ops.translate(bm, vec=(0, 0, 0.13), verts=grip)
    pommel = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.045)["verts"]
    bmesh.ops.translate(bm, vec=(0, 0, -0.02), verts=pommel)
    bmesh.ops.translate(bm, vec=(0, 0, -L / 2), verts=bm.verts)
    return bm


def build_assets(C, M, stair_cells):
    """上篇 05：三类实例源集合（stone_shards / spirit_swords / lingqi_pt）+ Air_Container。"""
    inst = C["inst_assets"]
    shards_c = collection("stone_shards", inst)
    swords_c = collection("spirit_swords", inst)
    lingqi_c = collection("lingqi_pt", inst)

    rng = random.Random(5)
    pool = [o for o in stair_cells if 0.15 < o.dimensions.x < 3.0]
    for k, src in enumerate(rng.sample(pool, min(8, len(pool)))):
        ob = bpy.data.objects.new(f"Shard_{k}", src.data.copy())  # 原点已在几何中心，归零世界坐标
        shards_c.objects.link(ob)
    for v in range(3):
        obj_from_bm(f"Spirit_Sword_{v}", sword_bm(v), swords_c, M["sword"])

    for key in ("gold", "cyan"):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.06)
        obj_from_bm(f"Lingqi_{key}", bm, lingqi_c, M[key], smooth=True)
    bm = bmesh.new()  # 弯曲菱形薄片花瓣
    vs = [bm.verts.new(p) for p in ((0, -0.12, 0), (0.05, 0, 0.02), (0, 0.12, 0), (-0.05, 0, 0.02))]
    bm.faces.new(vs)
    obj_from_bm("Lingqi_Petal", bm, lingqi_c, M["petal"], smooth=True)

    for name in ("stone_shards", "spirit_swords", "lingqi_pt"):
        layer_collection(name).exclude = True  # 隐藏源物体（实例仍可引用）
    return shards_c, swords_c, lingqi_c


# ---------------------------------------------------------------------------
# 上篇 06–08：几何节点
# ---------------------------------------------------------------------------
def gn_group(name, inputs):
    ng = bpy.data.node_groups.new(name, "GeometryNodeTree")
    ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    for sname, stype, default in inputs:
        s = ng.interface.new_socket(sname, in_out="INPUT", socket_type=stype)
        if default is not None:
            s.default_value = default
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    b = NT(ng)
    gi = b.n("NodeGroupInput")
    go = b.n("NodeGroupOutput")
    return ng, b, gi, go


def gn_random(b, dtype, lo, hi, seed_sock=None, seed=0):
    r = b.n("FunctionNodeRandomValue", data_type=dtype)
    idx = {"FLOAT_VECTOR": (0, 1, 0), "FLOAT": (2, 3, 1), "INT": (4, 5, 2)}[dtype]
    r.inputs[idx[0]].default_value = lo
    r.inputs[idx[1]].default_value = hi
    if seed_sock is not None:
        b.l(seed_sock, r.inputs["Seed"])
    else:
        r.inputs["Seed"].default_value = seed
    return r.outputs[idx[2]]


def gn_noise_drift(b, geo, amplitude_sock, period_sock):
    """上篇 08：4D 噪波 W=帧/150，减 (0.5,0.5,0.35) 后缩放，平移实例。"""
    pos = b.n("GeometryNodeInputPosition")
    t = b.n("GeometryNodeInputSceneTime")
    w = b.math("DIVIDE", t.outputs["Frame"], period_sock)
    nz = b.n("ShaderNodeTexNoise", {"Scale": 0.4, "Detail": 2.0, "Roughness": 0.5, "Distortion": 0.0},
             noise_dimensions="4D")
    b.l(pos.outputs["Position"], nz.inputs["Vector"])
    b.l(w, nz.inputs["W"])
    centered = b.vmath("SUBTRACT", nz.outputs["Color"], (0.5, 0.5, 0.35))
    sc = b.n("ShaderNodeVectorMath", operation="SCALE")
    b.l(centered, sc.inputs[0])
    b.l(amplitude_sock, sc.inputs["Scale"])
    tr = b.n("GeometryNodeTranslateInstances")
    b.l(geo, tr.inputs["Instances"])
    b.l(sc.outputs["Vector"], tr.inputs["Translation"])
    return tr.outputs["Instances"]


def build_xianxia_array_group():
    """上篇 07-03 + 08：体积散布悬浮碎石 / 灵粒，打包为可复用节点组 xianxia_array。"""
    ng, b, gi, go = gn_group("xianxia_array", [
        ("Instance Collection", "NodeSocketCollection", None),
        ("Voxel Amount", "NodeSocketFloat", float(P["shard_voxels"])),
        ("Interior Band", "NodeSocketFloat", P["shard_band"]),
        ("Density", "NodeSocketFloat", P["shard_density"]),
        ("Seed", "NodeSocketInt", 0),
        ("Scale Min", "NodeSocketFloat", P["shard_scale"][0]),
        ("Scale Max", "NodeSocketFloat", P["shard_scale"][1]),
        ("Drift Amplitude", "NodeSocketFloat", P["shard_drift"]),
        ("Drift Period", "NodeSocketFloat", P["noise_period"]),
        ("Avoid Start", "NodeSocketVector", (0, 0, 0)),
        ("Avoid End", "NodeSocketVector", (0, 0, 0)),
        ("Avoid Radius", "NodeSocketFloat", P["avoid_radius"]),
    ])
    vol = b.n("GeometryNodeMeshToVolume")
    b.l(gi.outputs["Geometry"], vol.inputs["Mesh"])
    b.l(gi.outputs["Voxel Amount"], vol.inputs["Voxel Amount"])
    b.l(gi.outputs["Interior Band"], vol.inputs["Interior Band Width"])
    pts = b.n("GeometryNodeDistributePointsInVolume")
    b.l(vol.outputs["Volume"], pts.inputs["Volume"])
    b.l(gi.outputs["Density"], pts.inputs["Density"])
    b.l(gi.outputs["Seed"], pts.inputs["Seed"])

    # 下篇 05 防遮挡：删除落在“镜头→阵眼”胶囊体内的点
    pos = b.n("GeometryNodeInputPosition").outputs["Position"]
    a, e = gi.outputs["Avoid Start"], gi.outputs["Avoid End"]
    d = b.vmath("SUBTRACT", e, a)
    ap = b.vmath("SUBTRACT", pos, a)
    tt = b.math("DIVIDE", b.vmath("DOT_PRODUCT", ap, d), b.math("MAXIMUM", b.vmath("DOT_PRODUCT", d, d), 1e-6))
    tt = b.math("ADD", tt, 0.0, clamp=True)
    sc = b.n("ShaderNodeVectorMath", operation="SCALE")
    b.l(d, sc.inputs[0])
    b.l(tt, sc.inputs["Scale"])
    closest = b.vmath("ADD", a, sc.outputs["Vector"])
    dist = b.vmath("DISTANCE", pos, closest)
    inside = b.math("LESS_THAN", dist, gi.outputs["Avoid Radius"])
    dele = b.n("GeometryNodeDeleteGeometry")
    b.l(pts.outputs["Points"], dele.inputs["Geometry"])
    b.l(inside, dele.inputs["Selection"])

    ci = b.n("GeometryNodeCollectionInfo", {"Separate Children": True, "Reset Children": True})
    b.l(gi.outputs["Instance Collection"], ci.inputs["Collection"])
    iop = b.n("GeometryNodeInstanceOnPoints", {"Pick Instance": True})
    b.l(dele.outputs["Geometry"], iop.inputs["Points"])
    b.l(ci.outputs["Instances"], iop.inputs["Instance"])
    b.l(gn_random(b, "INT", 0, 999, gi.outputs["Seed"]), iop.inputs["Instance Index"])
    b.l(gn_random(b, "FLOAT_VECTOR", (0, 0, 0), (6.28, 6.28, 6.28), gi.outputs["Seed"]), iop.inputs["Rotation"])
    sr = b.n("FunctionNodeRandomValue", data_type="FLOAT")
    b.l(gi.outputs["Scale Min"], sr.inputs[2])
    b.l(gi.outputs["Scale Max"], sr.inputs[3])
    b.l(gi.outputs["Seed"], sr.inputs["Seed"])
    b.l(sr.outputs[1], iop.inputs["Scale"])
    out = gn_noise_drift(b, iop.outputs["Instances"], gi.outputs["Drift Amplitude"], gi.outputs["Drift Period"])
    b.l(out, go.inputs["Geometry"])
    return ng


def build_sword_ring_group():
    """上篇 06–07：曲线圆环布点 + 对齐旋转到矢量（剑尖朝心）+ 双层剑环 + 剑鸣共振。"""
    ng, b, gi, go = gn_group("Sword_Ring", [
        ("Sword Collection", "NodeSocketCollection", None),
        ("Radius", "NodeSocketFloat", P["ring_radius"]),
        ("Count", "NodeSocketInt", P["ring_count"]),
        ("Outer Radius", "NodeSocketFloat", P["outer_radius"]),
        ("Outer Count", "NodeSocketInt", P["outer_count"]),
        ("Outer Back Offset", "NodeSocketFloat", P["outer_back"]),
        ("Scale Min", "NodeSocketFloat", P["sword_scale"][0]),
        ("Scale Max", "NodeSocketFloat", P["sword_scale"][1]),
        ("Jitter", "NodeSocketFloat", P["sword_jitter"]),
        ("Resonance", "NodeSocketFloat", P["sword_drift"]),
        ("Drift Period", "NodeSocketFloat", P["noise_period"]),
        ("Seed", "NodeSocketInt", 0),
    ])
    ci = b.n("GeometryNodeCollectionInfo", {"Separate Children": True, "Reset Children": True})
    b.l(gi.outputs["Sword Collection"], ci.inputs["Collection"])

    def ring(radius_s, count_s, seed_off, back=None):
        circ = b.n("GeometryNodeCurvePrimitiveCircle", {"Resolution": 36})
        b.l(radius_s, circ.inputs["Radius"])
        c2p = b.n("GeometryNodeCurveToPoints", mode="COUNT")
        b.l(circ.outputs["Curve"], c2p.inputs["Curve"])
        b.l(count_s, c2p.inputs["Count"])
        pos = b.n("GeometryNodeInputPosition")
        inward = b.vmath("SCALE", pos.outputs["Position"], -1.0)
        al = b.n("FunctionNodeAlignRotationToVector", axis="Z")
        b.l(inward, al.inputs["Vector"])
        seed = b.math("ADD", gi.outputs["Seed"], seed_off)
        neg = b.math("MULTIPLY", gi.outputs["Jitter"], -1.0)
        jr = b.n("FunctionNodeRandomValue", data_type="FLOAT_VECTOR")
        cmb_lo = b.n("ShaderNodeCombineXYZ")
        cmb_hi = b.n("ShaderNodeCombineXYZ")
        for k in "XYZ":
            b.l(neg, cmb_lo.inputs[k])
            b.l(gi.outputs["Jitter"], cmb_hi.inputs[k])
        b.l(cmb_lo.outputs[0], jr.inputs[0])
        b.l(cmb_hi.outputs[0], jr.inputs[1])
        b.l(seed, jr.inputs["Seed"])
        e2r = b.n("FunctionNodeEulerToRotation")
        b.l(jr.outputs[0], e2r.inputs["Euler"])
        rr = b.n("FunctionNodeRotateRotation", rotation_space="LOCAL")
        b.l(al.outputs["Rotation"], rr.inputs["Rotation"])
        b.l(e2r.outputs["Rotation"], rr.inputs["Rotate By"])
        iop = b.n("GeometryNodeInstanceOnPoints", {"Pick Instance": True})
        b.l(c2p.outputs["Points"], iop.inputs["Points"])
        b.l(ci.outputs["Instances"], iop.inputs["Instance"])
        ri = b.n("FunctionNodeRandomValue", data_type="INT")
        ri.inputs[5].default_value = 999
        b.l(seed, ri.inputs["Seed"])
        b.l(ri.outputs[2], iop.inputs["Instance Index"])
        b.l(rr.outputs["Rotation"], iop.inputs["Rotation"])
        sr = b.n("FunctionNodeRandomValue", data_type="FLOAT")
        b.l(gi.outputs["Scale Min"], sr.inputs[2])
        b.l(gi.outputs["Scale Max"], sr.inputs[3])
        b.l(seed, sr.inputs["Seed"])
        b.l(sr.outputs[1], iop.inputs["Scale"])
        geo = iop.outputs["Instances"]
        if back is not None:
            off = b.n("ShaderNodeCombineXYZ")
            b.l(b.math("MULTIPLY", back, -1.0), off.inputs["Z"])
            tr = b.n("GeometryNodeTranslateInstances")
            b.l(geo, tr.inputs["Instances"])
            b.l(off.outputs[0], tr.inputs["Translation"])
            geo = tr.outputs["Instances"]
        return geo

    inner = ring(gi.outputs["Radius"], gi.outputs["Count"], 0)
    outer = ring(gi.outputs["Outer Radius"], gi.outputs["Outer Count"], 17, gi.outputs["Outer Back Offset"])
    join = b.n("GeometryNodeJoinGeometry")
    b.l(outer, join.inputs["Geometry"])
    b.l(inner, join.inputs["Geometry"])
    tf = b.n("GeometryNodeTransform", {"Rotation": (math.radians(90), 0, 0)})
    b.l(join.outputs["Geometry"], tf.inputs["Geometry"])
    out = gn_noise_drift(b, tf.outputs["Geometry"], gi.outputs["Resonance"], gi.outputs["Drift Period"])
    b.l(out, go.inputs["Geometry"])
    return ng


def box_object(name, coll, center, size, display_wire=True):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    ob = obj_from_bm(name, bm, coll)
    if display_wire:
        ob.display_type = "WIRE"
    return ob


# ---------------------------------------------------------------------------
# 上篇 09：太极灵盘 + 镜头
# ---------------------------------------------------------------------------
def band_ring_bm(radius, width, thick, segs=160):
    bm = bmesh.new()
    prof = [(-width / 2, thick / 2), (width / 2, thick / 2), (width / 2, -thick / 2), (-width / 2, -thick / 2)]
    rings = []
    for s in range(segs):
        a = 2 * math.pi * s / segs
        c, sn = math.cos(a), math.sin(a)
        rings.append([bm.verts.new(((radius + dr) * c, (radius + dr) * sn, dz)) for dr, dz in prof])
    for s in range(segs):
        r0, r1 = rings[s], rings[(s + 1) % segs]
        for k in range(4):
            bm.faces.new((r0[k], r0[(k + 1) % 4], r1[(k + 1) % 4], r1[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def torus_bm(major, minor, segs=96, sides=16):
    bm = bmesh.new()
    rings = []
    for s in range(segs):
        a = 2 * math.pi * s / segs
        ring = []
        for k in range(sides):
            b2 = 2 * math.pi * k / sides
            r = major + minor * math.cos(b2)
            ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), minor * math.sin(b2))))
        rings.append(ring)
    for s in range(segs):
        for k in range(sides):
            bm.faces.new((rings[s][k], rings[s][(k + 1) % sides],
                          rings[(s + 1) % segs][(k + 1) % sides], rings[(s + 1) % segs][k]))
    return bm


def build_taiji(C, M, center):
    hero = C["hero_taiji"]
    root = bpy.data.objects.new("Taiji_Root", None)
    hero.objects.link(root)
    root.location = center
    root.rotation_euler = (math.radians(90), 0, 0)  # 环面正对镜头（法线沿 Y）
    root.empty_display_size = 8

    cutters = collection("taiji_cutters", hero)
    rings = []
    names = ("Ring_Outer", "Ring_Middle", "Ring_Inner")
    for k, (radius, name) in enumerate(zip(P["rings"], names)):
        width, thick = P["ring_section"]
        ob = obj_from_bm(name, band_ring_bm(radius, width, thick), hero, M["bronze"], smooth=True)
        ob.parent = root
        # 八卦方位凹槽：8 组对称布尔切口
        cbm = bmesh.new()
        for j in range(8):
            a = 2 * math.pi * j / 8
            vs = bmesh.ops.create_cube(cbm, size=1.0)["verts"]
            bmesh.ops.scale(cbm, vec=(0.35, 0.12, 0.25), verts=vs)
            bmesh.ops.translate(cbm, vec=(radius + width / 2, 0, thick / 2), verts=vs)
            bmesh.ops.rotate(cbm, cent=(0, 0, 0), matrix=Matrix.Rotation(a, 3, "Z"), verts=vs)
        cut = obj_from_bm(f"{name}_Bagua_Cut", cbm, cutters)
        cut.parent = ob
        cut.hide_render = True
        cut.display_type = "WIRE"
        bo = ob.modifiers.new("Bagua_Grooves", "BOOLEAN")
        bo.operation = "DIFFERENCE"
        bo.solver = "EXACT"
        bo.object = cut
        bv = ob.modifiers.new("Bevel", "BEVEL")
        bv.width, bv.segments = 0.04, 2
        bv.limit_method = "ANGLE"
        bv.harden_normals = True
        rings.append(ob)
    rings[1].rotation_euler.x = math.radians(12)  # 下篇 08：中环初始倾斜 12°
    rings[2].rotation_euler.x = math.radians(24)
    layer_collection("taiji_cutters").exclude = False
    for c in cutters.objects:
        c.hide_set(True)

    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=32, radius=P["core_radius"])
    core = obj_from_bm("Jade_Core", bm, hero, M["jade"], smooth=True)
    core.parent = root

    # 反向自转：外环顺时针 45°、中环逆时针 -75°、内环倾斜公转
    f0, f1 = 1, P["frames"]
    for ob, spin in zip(rings, P["ring_spin"]):
        ob.keyframe_insert("rotation_euler", frame=f0)
        ob.rotation_euler.z += math.radians(-spin)  # 外环顺时针、中环逆时针
        if ob is rings[2]:
            ob.rotation_euler.y += math.radians(30)
        ob.keyframe_insert("rotation_euler", frame=f1)
        make_linear(ob)
    return root, rings, core


def build_camera(C, target):
    cam_data = bpy.data.cameras.new("Camera")
    cam_data.lens = P["lens"]
    cam_data.clip_end = P["clip_end"]
    cam_data.show_passepartout = True
    cam_data.passepartout_alpha = P["passepartout"]
    cam = bpy.data.objects.new("Camera", cam_data)
    C["lights_cam"].objects.link(cam)
    bpy.context.scene.camera = cam

    start = stair_frame(0).translation + Vector((0, -7.0, 3.0))
    end_step = stair_frame(int(P["dolly"] / (P["step_size"][1] * P["step_offset"][1]))).translation
    end = Vector((end_step.x * 0.6, start.y + P["dolly"], end_step.z + 1.5))
    aim0 = Vector(target) + Vector((0, 0, -5.0))
    aim1 = Vector(target) + Vector((0, 0, -2.0))  # 推进中略抬高仰角
    for frame, loc, aim in ((1, start, aim0), (P["frames"], end, aim1)):
        cam.location = loc
        cam.rotation_euler = look_at(loc, aim)
        cam.keyframe_insert("location", frame=frame)
        cam.keyframe_insert("rotation_euler", frame=frame)
    make_linear(cam)
    return cam, start


def build_lights(C, taiji_center):
    lc = C["lights_cam"]

    def area(name, shape, size, hexc, power, loc, target, size_y=None, spread=None, x_hint=None):
        ld = bpy.data.lights.new(name, "AREA")
        ld.shape = shape
        ld.size = size
        if size_y is not None:
            ld.size_y = size_y
        ld.color = srgb(hexc)[:3]
        ld.energy = power
        if spread is not None:
            ld.spread = math.radians(spread)
        ob = bpy.data.objects.new(name, ld)
        lc.objects.link(ob)
        ob.location = loc
        z = -(Vector(target) - Vector(loc)).normalized()
        x = Vector(x_hint or (1, 0, 0))
        x = (x - z * x.dot(z)).normalized()
        y = z.cross(x)
        ob.matrix_world = Matrix.Translation(loc) @ Matrix((x, y, z)).transposed().to_4x4()
        return ob

    # 下篇 07：狭长天青轮廓面光，长轴沿石阶方向
    (sx, sy), hexc, power, spread = P["rim_light"]
    area("Rim_Skyblue", "RECTANGLE", sx, hexc, power, (-16, 30, 26), (0, 30, 4),
         size_y=sy, spread=spread, x_hint=(0, 1, 0))
    # 下篇 07：阵眼暖金圆盘光，灵盘正下方朝下照射云海
    size, hexc, power = P["gold_light"]
    below = Vector(taiji_center) - Vector((0, 0, P["rings"][0] + 3.0))
    area("Gold_Array", "DISK", size, hexc, power, below, below - Vector((0, 0, 10)))
    # 下篇 11：石阶中段柔和补光
    size, hexc, power = P["fill_light"]
    mid = stair_frame(P["step_count"] // 2).translation
    area("Fill_Mid", "SQUARE", size, hexc, power, mid + Vector((0, -4, 12)), mid)


def build_world():
    """下篇 04：低太阳角物理天空（5.0：Nishita → Single Scattering）。"""
    scene = bpy.context.scene
    world = bpy.data.worlds.new("Xianxia_Sky")
    scene.world = world
    nt = world.node_tree
    bg = next(n for n in nt.nodes if n.bl_idname == "ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "SINGLE_SCATTERING"
    sky.sun_elevation = math.radians(P["sun_elevation"])
    sky.sun_rotation = math.radians(P["sun_rotation"])
    sky.air_density = P["air"]
    sky.aerosol_density = P["dust"]
    sky.ozone_density = P["ozone"]
    sky.sun_disc = True
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = P["world_strength"]
    return world


def build_particles(C, lingqi_c, taiji_center):
    """下篇 10：环阵发射器 + 涡流/湍流双力场。"""
    vfx = C["vfx_cloud"]
    ob = obj_from_bm("Qi_Emitter", torus_bm(*P["emitter_torus"]), vfx)
    ob.location = taiji_center
    ob.rotation_euler = (math.radians(90), 0, 0)
    ob.show_instancer_for_render = False
    ob.show_instancer_for_viewport = False
    pm = ob.modifiers.new("Qi_Stream", "PARTICLE_SYSTEM")
    ps = pm.particle_system.settings
    ps.name = "Qi_Stream"
    q = P["particles"]
    ps.count = q["count"]
    ps.frame_start = q["start"]
    ps.frame_end = q["end"]
    ps.lifetime = q["life"]
    ps.emit_from = "FACE"
    ps.normal_factor = 0.3
    ps.effector_weights.gravity = q["gravity"]
    ps.render_type = "COLLECTION"
    ps.instance_collection = lingqi_c
    ps.use_collection_pick_random = True
    ps.particle_size = q["size"]
    ps.size_random = q["rand"]
    ps.display_percentage = 30

    def field(name, kind):
        e = bpy.data.objects.new(name, None)
        vfx.objects.link(e)
        e.location = taiji_center
        e.rotation_euler = (math.radians(90), 0, 0)  # 轴向对准镜头
        with bpy.context.temp_override(object=e, active_object=e, selected_objects=[e]):
            bpy.ops.object.forcefield_toggle()
        e.field.type = kind
        return e

    vx = field("Vortex_Field", "VORTEX")
    vx.field.strength, vx.field.inflow = P["vortex"]
    tb = field("Turbulence_Field", "TURBULENCE")
    tb.field.strength, tb.field.size, tb.field.flow = P["turbulence"]
    return ob


def build_render_settings():
    """上篇 10 + 下篇 03/11/12：Cycles、体积反弹、AgX、合成器。"""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    cy = scene.cycles
    cy.device = "CPU"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for kind in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
            try:
                prefs.compute_device_type = kind
            except TypeError:
                continue
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == kind]
            if gpus:
                for d in gpus:
                    d.use = True
                cy.device = "GPU"
                break
    except Exception as exc:  # noqa: BLE001 - GPU 探测失败时保留 CPU
        print(f"[xianxia] GPU 探测失败，使用 CPU：{exc}")
    print(f"[xianxia] Cycles device = {cy.device}")
    cy.samples = P["samples"]
    cy.preview_samples = 32
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = P["adaptive_threshold"]
    cy.use_denoising = True
    cy.denoiser = "OPENIMAGEDENOISE"
    cy.use_preview_denoising = True
    cy.volume_bounces = P["volume_bounces"]
    scene.render.resolution_x, scene.render.resolution_y = P["resolution"]
    scene.render.resolution_percentage = 100
    scene.render.fps = P["fps"]
    scene.frame_start, scene.frame_end = 1, P["frames"]
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = "//render/xianxia_####"

    vs = scene.view_settings
    try:
        vs.view_transform = "AgX"
        vs.look = "AgX - Medium High Contrast"
    except TypeError as exc:
        print(f"[xianxia] 色彩管理未设置：{exc}")

    # 下篇 12：5.0 合成器为节点组；Glare 参数为接口（强度/相对大小）
    ng = bpy.data.node_groups.new("Xianxia_Compositing", "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    b = NT(ng)
    rl = b.n("CompositorNodeRLayers")
    rl.scene = scene
    g = b.n("CompositorNodeGlare")
    g.inputs["Type"].default_value = "Fog Glow"
    g.inputs["Threshold"].default_value = P["glare"]["threshold"]
    g.inputs["Size"].default_value = P["glare"]["size"]
    g.inputs["Strength"].default_value = P["glare"]["strength"]
    b.l(rl.outputs["Image"], g.inputs["Image"])
    cb = b.n("CompositorNodeColorBalance")
    sock(cb.inputs, "Color Lift").default_value = (0.96, 1.01, 1.03, 1.0)  # 暗部偏青黛
    sock(cb.inputs, "Color Gain").default_value = (1.04, 1.01, 0.96, 1.0)  # 亮部偏暖金
    b.l(g.outputs["Image"], cb.inputs["Image"])
    go = b.n("NodeGroupOutput")
    b.l(cb.outputs["Image"], go.inputs["Image"])
    scene.compositing_node_group = ng
    scene.render.use_compositing = True


# ---------------------------------------------------------------------------
# 总装
# ---------------------------------------------------------------------------
def build():
    clear_scene()
    scene = bpy.context.scene
    scene.name = "Xianxia_Sword_Array"
    C = {name: collection(name) for name in COLLECTIONS}
    M = build_materials()

    cells = build_stairs(C, M)
    build_peaks(C, M)
    top = stair_frame(P["step_count"] - 1).translation
    taiji_center = Vector((0.0, top.y + 10.0, top.z + 12.0))
    shards_c, swords_c, lingqi_c = build_assets(C, M, cells)
    build_taiji(C, M, taiji_center)
    cam, cam_start = build_camera(C, taiji_center)

    xa = build_xianxia_array_group()
    sr = build_sword_ring_group()

    # 上篇 06：Sword_Array（阵心于太极灵盘）
    sword_obj = obj_from_bm("Sword_Array", bmesh.new(), C["hero_taiji"])
    sword_obj.location = taiji_center
    mod = sword_obj.modifiers.new("Sword_Ring", "NODES")
    mod.node_group = sr
    set_socket(mod, sr, "Sword Collection", swords_c)

    # 上篇 05-03 / 07-03：Air_Container（碎石）与下篇 09 Air_Lingqi（灵粒）
    sx, sy, sz = P["air_container"]
    air_center = (0.0, taiji_center.y - sy / 2 + 6, taiji_center.z - 4)
    for name, coll_src, dens, seed, smin, smax, voxels in (
            ("Air_Container", shards_c, P["shard_density"], 0, *P["shard_scale"], P["shard_voxels"]),
            ("Air_Lingqi", lingqi_c, P["lingqi_density"], P["lingqi_seed"], *P["lingqi_scale"], 1.0 / P["lingqi_voxel_density"] * 8)):
        ob = box_object(name, C["inst_assets"], air_center, (sx, sy, sz))
        ob.hide_render = False
        m = ob.modifiers.new("xianxia_array", "NODES")
        m.node_group = xa
        set_socket(m, xa, "Instance Collection", coll_src)
        set_socket(m, xa, "Density", dens)
        set_socket(m, xa, "Seed", seed)
        set_socket(m, xa, "Scale Min", smin)
        set_socket(m, xa, "Scale Max", smax)
        set_socket(m, xa, "Voxel Amount", float(voxels))
        set_socket(m, xa, "Avoid Start", tuple(cam_start))
        set_socket(m, xa, "Avoid End", tuple(taiji_center))
        if name == "Air_Lingqi":
            set_socket(m, xa, "Drift Amplitude", 1.2)
            set_socket(m, xa, "Avoid Radius", 2.5)

    # 上篇 10 / 下篇 03：云海；下篇 04：高空薄雾
    cw, cl, ch = P["cloud_size"]
    cloud = box_object("cloud_sea", C["vfx_cloud"],
                       (0, cl / 2 - 40, P["cloud_top"] - ch / 2), (cw, cl, ch))
    cloud.data.materials.append(M["cloud"])
    mist = box_object("sky_mist", C["vfx_cloud"], (0, 110, 50), (320, 300, 160))
    mist.data.materials.append(M["mist"])

    build_lights(C, taiji_center)
    build_world()
    build_particles(C, lingqi_c, taiji_center)
    build_render_settings()
    scene.frame_set(1)
    return scene


def step_to(scene, frame):
    """粒子未烘焙时，逐帧推进以获得正确的粒子状态。"""
    start = min(scene.frame_start, P["particles"]["start"])
    for f in range(start, frame + 1):
        scene.frame_set(f)


def render_previews(out_dir, frames, scale, samples):
    scene = bpy.context.scene
    scene.render.resolution_percentage = scale
    scene.cycles.samples = samples
    os.makedirs(out_dir, exist_ok=True)
    for f in frames:
        step_to(scene, f)
        scene.render.filepath = os.path.join(os.path.abspath(out_dir), f"preview_{f:04d}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[xianxia] rendered {scene.render.filepath}")
    scene.render.resolution_percentage = 100
    scene.cycles.samples = P["samples"]
    scene.render.filepath = "//render/xianxia_####"


def parse_args(argv):
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    ap = argparse.ArgumentParser(description="Build the xianxia sword array scene")
    ap.add_argument("--out", default="xianxia_sword_array.blend")
    ap.add_argument("--preview", help="渲染预览帧到此目录")
    ap.add_argument("--frames", default="1,150,300")
    ap.add_argument("--preview-scale", type=int, default=25)
    ap.add_argument("--preview-samples", type=int, default=16)
    ap.add_argument("--cpu", action="store_true", help="强制 CPU 渲染")
    return ap.parse_args(argv)


def main():
    args = parse_args(sys.argv)
    scene = build()
    if args.cpu:
        scene.cycles.device = "CPU"
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=out)
    print(f"[xianxia] saved {out}")
    if args.preview:
        render_previews(args.preview, [int(f) for f in args.frames.split(",")],
                        args.preview_scale, args.preview_samples)


if __name__ == "__main__":
    main()
