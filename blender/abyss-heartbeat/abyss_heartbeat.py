"""深海心跳 / Abyssal Heartbeat —— 基于《深海之眼·潮汐裂谷》教程的原创版本（Blender 5.0）

教程主体（P01–P18）全部保留，并新增教程里没有的三样东西：
  1. 节奏：全局 66 BPM 节拍时钟，所有动画的周期都是「拍」的整数倍，循环 = 16 小节 ≈ 58 秒，首尾无缝。
  2. 心跳光波：潮汐眼每小节第 1 拍发出一圈光环，扫到哪根岩柱，哪根岩柱的描边就亮起来。
  3. 描边：两种风格一键切换 —— glow（生物发光描边）/ illustration（插画风：卡通明暗 + 深色勾线）。
  另外还有远景巨型蝠鲼剪影（只用一块平面 + 正弦形变）。

用法
  GUI：打开 Blender →「脚本」工作区 → 打开本文件 → 运行。会新建一个场景，不影响已有场景。
  无头：
    blender -b --python abyss_heartbeat.py -- --save abyss.blend
    blender -b --python abyss_heartbeat.py -- --render out.png --frame 120 --style glow
    blender -b --python abyss_heartbeat.py -- --render out.png --frame 120 --style illustration
    blender -b --python abyss_heartbeat.py -- --gray --render gray.png --frame 1
参数
  --style glow|illustration   描边风格（默认 glow）
  --gray                      灰模（教程 P01：先用灰模确认构图）
  --quality preview|final     预览 / 正式（默认 preview）
  --frame N --resolution WxH --samples N --seed N --save PATH --render PATH
"""
import bpy
import bmesh
import math
import random
import sys
from mathutils import Vector, Matrix, Euler

# ======================================================================================
# 0. 节拍时钟（全片唯一的时间源）—— 改 BPM，整部作品的呼吸快慢一起变
# ======================================================================================
BPM = 66
FPS = 30
BEAT = 60.0 / BPM              # 1 拍 ≈ 0.909 s
BAR = 4 * BEAT                 # 1 小节 = 4 拍 ≈ 3.636 s
LOOP_BARS = 16
LOOP = LOOP_BARS * BAR         # 一个循环 ≈ 58.2 s
FRAME_END = round(LOOP * FPS)  # 1745 帧
FPB = FPS * BEAT               # 每拍多少帧（≈27.27，不是整数没关系，表达式里用小数）
FBAR = FPS * BAR

# 调色板（sRGB 十六进制 → 线性），60% 深海蓝 / 30% 青绿 / 5–10% 暖橙
def hex_lin(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)

COL = dict(
    abyss=hex_lin("#041622"),      # 环境（P18）
    deep=hex_lin("#09394F"),       # 雾色（P17）
    teal=hex_lin("#087E91"),       # 主光色（P18）
    glow=hex_lin("#43DED6"),       # 荧光主色（P14）
    hi=hex_lin("#D4FFF4"),         # 高光（P14）
    warm=hex_lin("#F5AB62"),       # 暖点缀（P14）
    sediment=hex_lin("#1E3B40"),
    basalt=hex_lin("#26343B"),
    ink=hex_lin("#06121C"),        # 插画风勾线色
)

# 插画风用浅一档的配色：色块更平、更亮，深墨勾线才看得清
COL_ILL = dict(
    sediment=hex_lin("#5E9C9A"),
    basalt=hex_lin("#3D6470"),
    deep=hex_lin("#2C7A8C"),
)

CAM_POS = (0.0, -52.0, 15.0)   # P01 建议机位
CAM_TGT = (0.0, 0.0, -4.0)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    o = dict(style="glow", gray=False, quality="preview", frame=1, resolution=None,
             samples=None, seed=66, save=None, render=None)
    i = 0
    while i < len(argv):
        k = argv[i][2:]
        if k == "gray":
            o["gray"] = True; i += 1; continue
        if k not in o or i + 1 >= len(argv):
            raise SystemExit(f"未知参数：{argv[i]}")
        v = argv[i + 1]
        o[k] = int(v) if k in ("frame", "samples", "seed") else v
        i += 2
    if o["style"] not in ("glow", "illustration"):
        raise SystemExit("--style 只能是 glow 或 illustration")
    return o


# ======================================================================================
# 工具：噪声、网格构建、反向外壳描边
# ======================================================================================
def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


class ValueNoise:
    """可复现的 2D 值噪声（固定种子）。教程 P02：在基础高度上叠加两级噪声。"""

    def __init__(self, seed):
        r = random.Random(seed)
        self.p = list(range(256)); r.shuffle(self.p); self.p += self.p
        self.v = [r.random() * 2 - 1 for _ in range(256)]

    def _h(self, x, y):
        return self.v[self.p[self.p[x & 255] + (y & 255)]]

    def __call__(self, x, y):
        xi, yi = math.floor(x), math.floor(y)
        fx, fy = x - xi, y - yi
        u, w = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
        a = self._h(xi, yi) + (self._h(xi + 1, yi) - self._h(xi, yi)) * u
        b = self._h(xi, yi + 1) + (self._h(xi + 1, yi + 1) - self._h(xi, yi + 1)) * u
        return a + (b - a) * w


class MeshBuilder:
    """把很多块小几何拼进一个网格（静态物体合并 = 少绘制调用），并给每个顶点挂自定义属性。"""

    def __init__(self, attrs=()):
        self.v, self.f, self.mat = [], [], []
        self.attrs = {a: [] for a in attrs}

    def add(self, verts, faces, mat=0, **vals):
        base = len(self.v)
        self.v.extend(verts)
        for face in faces:
            self.f.append([base + i for i in face])
            self.mat.append(mat)
        for k in self.attrs:
            val = vals.get(k, 0.0)
            self.attrs[k].extend(val if isinstance(val, list) else [val] * len(verts))
        return base

    def build(self, name, materials, coll, smooth=False):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        me.update()
        for m in materials:
            me.materials.append(m)
        me.polygons.foreach_set("material_index", self.mat)
        if smooth:
            me.polygons.foreach_set("use_smooth", [True] * len(self.f))
        for k, vals in self.attrs.items():
            a = me.attributes.new(k, "FLOAT", "POINT")
            a.data.foreach_set("value", vals)
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        return ob


def with_hull(verts, faces, thickness):
    """反向外壳描边（inverted hull）：
    复制一层、沿顶点法线向外推 thickness、把面翻过来。
    材质只显示这层外壳的「正面」——它们恰好在物体轮廓外侧露出一圈，就是描边。
    返回 (全部顶点, 原始面, 外壳面)。"""
    n = [Vector((0, 0, 0)) for _ in verts]
    V = [Vector(p) for p in verts]
    for face in faces:
        # Newell 法求面法线（任意多边形都适用）
        fn = Vector((0, 0, 0))
        for i in range(len(face)):
            a, b = V[face[i]], V[face[(i + 1) % len(face)]]
            fn.x += (a.y - b.y) * (a.z + b.z)
            fn.y += (a.z - b.z) * (a.x + b.x)
            fn.z += (a.x - b.x) * (a.y + b.y)
        for i in face:
            n[i] += fn
    shell = [tuple(V[i] + (n[i].normalized() if n[i].length > 1e-9 else Vector((0, 0, 1))) * thickness)
             for i in range(len(V))]
    off = len(verts)
    hull_faces = [[off + i for i in reversed(face)] for face in faces]
    return list(verts) + shell, faces, hull_faces


def new_coll(scene, name):
    c = bpy.data.collections.new(name)
    scene.collection.children.link(c)
    return c


# ======================================================================================
# 着色器小工具：节拍时钟节点组、心跳光波节点组
# ======================================================================================
class SN:
    """着色器节点搭建器：链式写数学运算，避免几百行 nodes.new。"""

    def __init__(self, tree):
        self.t = tree; self.N = tree.nodes; self.L = tree.links; self.x = 0

    def node(self, kind, **props):
        n = self.N.new(kind)
        n.location = (self.x * 200, 0); self.x += 1
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, src, dst):
        if isinstance(src, (int, float)):
            dst.default_value = src
        elif isinstance(src, tuple):
            dst.default_value = src
        else:
            self.L.new(src, dst)

    def math(self, op, a, b=None, c=None):
        n = self.node("ShaderNodeMath", operation=op)
        self.link(a, n.inputs[0])
        if b is not None:
            self.link(b, n.inputs[1])
        if c is not None:
            self.link(c, n.inputs[2])
        return n.outputs[0]

    def mix_rgb(self, fac, a, b, blend="MIX"):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type=blend)
        self.link(fac, n.inputs[0]); self.link(a, n.inputs[6]); self.link(b, n.inputs[7])
        return n.outputs[2]

    def group(self, tree):
        n = self.node("ShaderNodeGroup"); n.node_tree = tree
        return n


def fcurves_of(idblock):
    """取出一个数据块上的所有 F 曲线（兼容 Blender 5.0 的分层动作结构）。"""
    ad = idblock.animation_data
    act = ad.action if ad else None
    if act is None:
        return []
    if getattr(act, "fcurves", None):
        return list(act.fcurves)
    out = []
    for layer in act.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                out.extend(bag.fcurves)
    return out


def make_linear(idblock):
    """把关键帧改成线性插值 + 线性外推 → 匀速、永不停的秒表。
    （注意：Blender 5.0 不会采纳「新关键帧默认插值」偏好，必须逐个设置。）"""
    for fc in fcurves_of(idblock):
        fc.extrapolation = "LINEAR"
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"


def build_clock_group():
    """节拍时钟：输出 秒 / 拍内进度(0→1) / 小节内进度(0→1)。
    用两个线性关键帧做「秒表」，不依赖 Python 自动运行，任何电脑打开都会动。"""
    g = bpy.data.node_groups.new("BeatClock", "ShaderNodeTree")
    for name in ("Seconds", "BeatFrac", "BarFrac", "BeatIndex"):
        g.interface.new_socket(name, in_out="OUTPUT", socket_type="NodeSocketFloat")
    s = SN(g)
    v = s.node("ShaderNodeValue"); v.name = "seconds"
    v.outputs[0].default_value = 0.0
    v.outputs[0].keyframe_insert("default_value", frame=0)
    v.outputs[0].default_value = 1.0
    v.outputs[0].keyframe_insert("default_value", frame=FPS)   # 30 帧 = 1 秒
    make_linear(g)
    out = s.node("NodeGroupOutput")
    beats = s.math("DIVIDE", v.outputs[0], BEAT)
    s.link(v.outputs[0], out.inputs["Seconds"])
    s.link(s.math("FRACT", beats), out.inputs["BeatFrac"])
    s.link(s.math("FRACT", s.math("DIVIDE", v.outputs[0], BAR)), out.inputs["BarFrac"])
    s.link(s.math("FLOOR", beats), out.inputs["BeatIndex"])
    return g


def build_wave_group(clock):
    """心跳光波：输入「到潮汐眼中心的距离 R」，输出该处此刻被光波照亮的强度。
    光环半径 r_w = 5 + 70·(1−(1−f)²)（先快后慢，像水波），强度 (1−f)^1.5 逐渐熄灭，f = 小节内进度。"""
    g = bpy.data.node_groups.new("HeartbeatWave", "ShaderNodeTree")
    g.interface.new_socket("R", in_out="INPUT", socket_type="NodeSocketFloat")
    g.interface.new_socket("Glow", in_out="OUTPUT", socket_type="NodeSocketFloat")
    s = SN(g)
    gi = s.node("NodeGroupInput"); go = s.node("NodeGroupOutput")
    c = s.group(clock)
    f = c.outputs["BarFrac"]
    one_minus = s.math("SUBTRACT", 1.0, f)
    rw = s.math("MULTIPLY_ADD", s.math("SUBTRACT", 1.0, s.math("POWER", one_minus, 2.0)), 70.0, 5.0)
    d = s.math("DIVIDE", s.math("SUBTRACT", gi.outputs["R"], rw), 2.6)
    band = s.math("EXPONENT", s.math("MULTIPLY", s.math("MULTIPLY", d, d), -1.0))
    fade = s.math("POWER", one_minus, 1.5)
    s.link(s.math("MULTIPLY", band, fade), go.inputs["Glow"])
    return g


def build_caustics_group(clock):
    """水下焦散（P15）：两层 Voronoi 光网朝不同方向缓慢移动，取乘积形成变化的光斑。
    只照亮朝上的面，随深度衰减。"""
    g = bpy.data.node_groups.new("Caustics", "ShaderNodeTree")
    g.interface.new_socket("Caustic", in_out="OUTPUT", socket_type="NodeSocketFloat")
    s = SN(g)
    go = s.node("NodeGroupOutput")
    c = s.group(clock)
    geo = s.node("ShaderNodeNewGeometry")
    sep = s.node("ShaderNodeSeparateXYZ"); s.link(geo.outputs["Position"], sep.inputs[0])
    layers = []
    for scale, vx, vy in ((0.33, 0.12, 0.05), (0.21, -0.07, 0.10)):
        off = s.node("ShaderNodeCombineXYZ")
        s.link(s.math("MULTIPLY", c.outputs["Seconds"], vx), off.inputs[0])
        s.link(s.math("MULTIPLY", c.outputs["Seconds"], vy), off.inputs[1])
        add = s.node("ShaderNodeVectorMath", operation="ADD")
        s.link(geo.outputs["Position"], add.inputs[0]); s.link(off.outputs[0], add.inputs[1])
        vor = s.node("ShaderNodeTexVoronoi", feature="DISTANCE_TO_EDGE")
        vor.inputs["Scale"].default_value = scale
        s.link(add.outputs[0], vor.inputs["Vector"])
        layers.append(s.math("POWER", s.math("SUBTRACT", 1.0, s.math("MINIMUM", s.math("MULTIPLY", vor.outputs["Distance"], 9.0), 1.0)), 3.0))
    caus = s.math("MAXIMUM", s.math("MULTIPLY", layers[0], 1.4), s.math("MULTIPLY", layers[1], 1.0))
    nz = s.node("ShaderNodeSeparateXYZ"); s.link(geo.outputs["Normal"], nz.inputs[0])
    up = s.math("POWER", s.math("MAXIMUM", nz.outputs["Z"], 0.0), 2.0)
    depth = s.math("EXPONENT", s.math("MULTIPLY", s.math("MAXIMUM", s.math("SUBTRACT", 4.0, sep.outputs["Z"]), 0.0), -0.05))
    s.link(s.math("MULTIPLY", s.math("MULTIPLY", caus, up), depth), go.inputs["Caustic"])
    return g


# ======================================================================================
# 材质
# ======================================================================================
class Mats:
    def __init__(self, style, gray):
        self.style, self.gray = style, gray
        self.clock = build_clock_group()
        self.wave = build_wave_group(self.clock)
        self.caustics = build_caustics_group(self.clock)
        self.cache = {}

    # ---- 通用：表面（岩石、海床） ----
    def surface(self, name, color, rough=0.7, wave_attr=None, caustic=0.35, color2=None, slope_mix=False):
        m = bpy.data.materials.new(name)
        t = m.node_tree; s = SN(t)
        out = t.nodes["Material Output"]
        t.nodes.remove(t.nodes["Principled BSDF"])
        if self.gray:
            d = s.node("ShaderNodeBsdfDiffuse"); d.inputs["Color"].default_value = (0.5, 0.5, 0.5, 1)
            s.link(d.outputs[0], out.inputs["Surface"]); return m
        if self.style == "illustration":
            color = COL_ILL["sediment"] if color == COL["sediment"] else COL_ILL["basalt"] if color == COL["basalt"] else color
            color2 = COL_ILL["basalt"] if color2 == COL["basalt"] else color2
        base = (*color, 1)
        if slope_mix and color2:
            geo = s.node("ShaderNodeNewGeometry")
            sep = s.node("ShaderNodeSeparateXYZ"); s.link(geo.outputs["Normal"], sep.inputs[0])
            noise = s.node("ShaderNodeTexNoise"); noise.inputs["Scale"].default_value = 0.08
            fac = s.math("MULTIPLY_ADD", s.math("SUBTRACT", 1.0, sep.outputs["Z"]), 2.2, s.math("MULTIPLY", noise.outputs["Fac"], 0.5))
            col = s.mix_rgb(s.math("MINIMUM", fac, 1.0), (*color2, 1), base)
        else:
            col = base
        if self.style == "illustration":
            # 插画风：Toon BSDF 把明暗压成少数几个色阶（卡通着色）
            sh = s.node("ShaderNodeBsdfToon", component="DIFFUSE")
            sh.inputs["Size"].default_value = 0.62; sh.inputs["Smooth"].default_value = 0.04
            s.link(col, sh.inputs["Color"])
        else:
            sh = s.node("ShaderNodeBsdfPrincipled")
            s.link(col, sh.inputs["Base Color"])
            sh.inputs["Roughness"].default_value = rough
            sh.inputs["Metallic"].default_value = 0.0      # P11：海底岩石不用金属度
        emit_terms = []
        if caustic > 0:
            cg = s.group(self.caustics)
            emit_terms.append(s.math("MULTIPLY", cg.outputs[0], caustic))
        shader_out = sh.outputs[0]
        if emit_terms or wave_attr is not None:
            strength = emit_terms[0] if emit_terms else 0.0
            if wave_attr is not None:
                wg = s.group(self.wave)
                if wave_attr == "position":
                    geo2 = s.node("ShaderNodeNewGeometry")
                    sep2 = s.node("ShaderNodeSeparateXYZ"); s.link(geo2.outputs["Position"], sep2.inputs[0])
                    r = s.math("SQRT", s.math("ADD", s.math("MULTIPLY", sep2.outputs["X"], sep2.outputs["X"]),
                                              s.math("MULTIPLY", sep2.outputs["Y"], sep2.outputs["Y"])))
                else:
                    at = s.node("ShaderNodeAttribute", attribute_name=wave_attr); r = at.outputs["Fac"]
                s.link(r, wg.inputs["R"])
                strength = s.math("MULTIPLY_ADD", wg.outputs["Glow"], 0.35, strength) if emit_terms else s.math("MULTIPLY", wg.outputs["Glow"], 0.35)
            em = s.node("ShaderNodeEmission"); em.inputs["Color"].default_value = (*COL["glow"], 1)
            s.link(strength, em.inputs["Strength"])
            add = s.node("ShaderNodeAddShader")
            s.link(shader_out, add.inputs[0]); s.link(em.outputs[0], add.inputs[1])
            shader_out = add.outputs[0]
        s.link(shader_out, out.inputs["Surface"])
        return m

    # ---- 描边材质（反向外壳）：只显示外壳的正面 ----
    def outline(self, name, color=None, base=1.2, wave_attr=None, pulse_beats=None):
        m = bpy.data.materials.new(name)
        t = m.node_tree; s = SN(t)
        out = t.nodes["Material Output"]; t.nodes.remove(t.nodes["Principled BSDF"])
        geo = s.node("ShaderNodeNewGeometry")
        tr = s.node("ShaderNodeBsdfTransparent")
        em = s.node("ShaderNodeEmission")
        if self.gray:
            em.inputs["Color"].default_value = (0.08, 0.08, 0.08, 1); em.inputs["Strength"].default_value = 1.0
        elif self.style == "illustration":
            # 插画风：深墨色勾线，不受光照影响；被心跳光波扫到时由墨色变成青色
            if wave_attr:
                at = s.node("ShaderNodeAttribute", attribute_name=wave_attr)
                wg = s.group(self.wave); s.link(at.outputs["Fac"], wg.inputs["R"])
                k = s.math("MINIMUM", s.math("MULTIPLY", wg.outputs["Glow"], 2.5), 1.0)
                s.link(s.mix_rgb(k, (*COL["ink"], 1), (*COL["glow"], 1)), em.inputs["Color"])
                s.link(s.math("MULTIPLY_ADD", k, 5.0, 1.0), em.inputs["Strength"])
            else:
                em.inputs["Color"].default_value = (*COL["ink"], 1); em.inputs["Strength"].default_value = 1.0
        else:
            em.inputs["Color"].default_value = (*(color or COL["glow"]), 1)
            strength = base
            if wave_attr:
                at = s.node("ShaderNodeAttribute", attribute_name=wave_attr)
                wg = s.group(self.wave); s.link(at.outputs["Fac"], wg.inputs["R"])
                strength = s.math("MULTIPLY_ADD", wg.outputs["Glow"], 14.0, base)
            if pulse_beats:
                c = s.group(self.clock)
                ph = s.math("FRACT", s.math("DIVIDE", c.outputs["Seconds"], BEAT * pulse_beats))
                pulse = s.math("POWER", s.math("SUBTRACT", 1.0, ph), 3.0)
                strength = s.math("MULTIPLY", strength if not isinstance(strength, float) else strength,
                                  s.math("MULTIPLY_ADD", pulse, 1.4, 0.6))
            s.link(strength, em.inputs["Strength"])
        mix = s.node("ShaderNodeMixShader")
        # Backfacing=1（外壳朝向镜头的那一半）→ 透明；Backfacing=0（轮廓外露的一圈）→ 描边色
        s.link(geo.outputs["Backfacing"], mix.inputs[0])
        s.link(em.outputs[0], mix.inputs[1]); s.link(tr.outputs[0], mix.inputs[2])
        s.link(mix.outputs[0], out.inputs["Surface"])
        return m

    # ---- 发光 + 透明（光带、光束、水母伞缘…） ----
    def glow(self, name, color, strength, alpha=1.0, fresnel=False, flow=None, fade_v=False,
             beam=False, pulse=None):
        m = bpy.data.materials.new(name)
        t = m.node_tree; s = SN(t)
        out = t.nodes["Material Output"]; t.nodes.remove(t.nodes["Principled BSDF"])
        tr = s.node("ShaderNodeBsdfTransparent")
        em = s.node("ShaderNodeEmission")
        if self.gray:
            d = s.node("ShaderNodeBsdfDiffuse"); d.inputs["Color"].default_value = (0.75, 0.75, 0.75, 1)
            mix = s.node("ShaderNodeMixShader"); mix.inputs[0].default_value = 0.5 if alpha < 1 else 1.0
            s.link(tr.outputs[0], mix.inputs[1]); s.link(d.outputs[0], mix.inputs[2])
            s.link(mix.outputs[0], out.inputs["Surface"]); return m
        em.inputs["Color"].default_value = (*color, 1)
        k = strength * (0.7 if self.style == "illustration" else 1.0)
        a = alpha
        if flow:
            # P12 潮汐流动着色器：U 坐标随时间偏移 → 条纹沿螺旋流动；V 方向两侧淡出
            speed, seed = flow
            c = s.group(self.clock)
            uvm = s.node("ShaderNodeUVMap")
            sep = s.node("ShaderNodeSeparateXYZ"); s.link(uvm.outputs[0], sep.inputs[0])
            u = s.math("ADD", sep.outputs["X"], s.math("MULTIPLY", c.outputs["Seconds"], -speed))
            comb = s.node("ShaderNodeCombineXYZ")
            s.link(s.math("MULTIPLY", u, 6.0), comb.inputs[0]); s.link(s.math("MULTIPLY", sep.outputs["Y"], 1.5), comb.inputs[1])
            comb.inputs[2].default_value = seed
            noise = s.node("ShaderNodeTexNoise"); noise.inputs["Scale"].default_value = 2.4; noise.inputs["Detail"].default_value = 3
            s.link(comb.outputs[0], noise.inputs["Vector"])
            stripes = s.math("POWER", s.math("SUBTRACT", 1.0, s.math("ABSOLUTE", s.math("SUBTRACT", s.math("FRACT", s.math("MULTIPLY", u, 14.0)), 0.5))), 6.0)
            edge = s.math("POWER", s.math("SINE", s.math("MULTIPLY", sep.outputs["Y"], math.pi)), 1.6)
            rim = s.math("POWER", s.math("ABSOLUTE", s.math("SUBTRACT", sep.outputs["Y"], 0.5)), 8.0)  # 两侧亮边 = 光带自带的描边
            body = s.math("MULTIPLY", s.math("MULTIPLY_ADD", noise.outputs["Fac"], 1.2, s.math("MULTIPLY", stripes, 0.8)), edge)
            heart = s.math("POWER", s.math("SUBTRACT", 1.0, c.outputs["BarFrac"]), 4.0)
            lum = s.math("MULTIPLY", s.math("ADD", body, s.math("MULTIPLY", rim, 90.0)), s.math("MULTIPLY_ADD", heart, 1.2, 0.8))
            s.link(s.math("MULTIPLY", lum, k), em.inputs["Strength"])
            a = s.math("MINIMUM", s.math("MULTIPLY", lum, alpha), 1.0)
        elif beam:
            # 光束：沿长度方向（Generated Z）淡出，侧面用菲涅尔软化，避免硬边
            tc = s.node("ShaderNodeTexCoord")
            sep = s.node("ShaderNodeSeparateXYZ"); s.link(tc.outputs["Generated"], sep.inputs[0])
            lw = s.node("ShaderNodeLayerWeight"); lw.inputs["Blend"].default_value = 0.5
            soft = s.math("POWER", s.math("SUBTRACT", 1.0, lw.outputs["Facing"]), 2.5)
            along = s.math("POWER", s.math("SINE", s.math("MULTIPLY", sep.outputs["Z"], math.pi)), 1.5)   # 中段最亮，两端淡出
            a = s.math("MULTIPLY", s.math("MULTIPLY", soft, along), alpha)
            s.link(s.math("MULTIPLY", a, k), em.inputs["Strength"])
            em.name = "beam_emit"
        elif fresnel:
            lw = s.node("ShaderNodeLayerWeight"); lw.inputs["Blend"].default_value = 0.35
            rim = s.math("POWER", lw.outputs["Facing"], 2.0)
            a = s.math("MINIMUM", s.math("MULTIPLY_ADD", rim, 0.9, alpha), 1.0)
            strength_sock = s.math("MULTIPLY_ADD", rim, k * 1.6, k * 0.35)
            if pulse:
                c = s.group(self.clock)
                ph = s.math("FRACT", s.math("ADD", s.math("DIVIDE", c.outputs["Seconds"], BEAT), pulse))
                p = s.math("POWER", s.math("SUBTRACT", 1.0, ph), 3.0)
                strength_sock = s.math("MULTIPLY", strength_sock, s.math("MULTIPLY_ADD", p, 1.2, 0.7))
            s.link(strength_sock, em.inputs["Strength"])
        else:
            em.inputs["Strength"].default_value = k
            if fade_v:
                uvm = s.node("ShaderNodeUVMap")
                sep = s.node("ShaderNodeSeparateXYZ"); s.link(uvm.outputs[0], sep.inputs[0])
                a = s.math("MULTIPLY", s.math("SUBTRACT", 1.0, sep.outputs["Y"]), alpha)
        mix = s.node("ShaderNodeMixShader")
        s.link(a, mix.inputs[0])
        s.link(tr.outputs[0], mix.inputs[1]); s.link(em.outputs[0], mix.inputs[2])
        s.link(mix.outputs[0], out.inputs["Surface"])
        return m

    def seaweed(self):
        m = bpy.data.materials.new("Seaweed")
        t = m.node_tree; s = SN(t)
        out = t.nodes["Material Output"]; p = t.nodes["Principled BSDF"]
        if self.gray:
            p.inputs["Base Color"].default_value = (0.5, 0.5, 0.5, 1); return m
        at = s.node("ShaderNodeAttribute", attribute_name="s")
        col = s.mix_rgb(at.outputs["Fac"], (0.006, 0.05, 0.04, 1), (0.03, 0.30, 0.22, 1))
        if self.style == "illustration":
            t.nodes.remove(p)
            sh = s.node("ShaderNodeBsdfToon", component="DIFFUSE"); sh.inputs["Size"].default_value = 0.6
            s.link(col, sh.inputs["Color"]); s.link(sh.outputs[0], out.inputs["Surface"])
            return m
        s.link(col, p.inputs["Base Color"])
        p.inputs["Roughness"].default_value = 0.55
        p.inputs["Transmission Weight"].default_value = 0.25
        s.link(s.math("MULTIPLY", s.math("POWER", at.outputs["Fac"], 6.0), 2.5), p.inputs["Emission Strength"])
        p.inputs["Emission Color"].default_value = (*COL["glow"], 1)
        return m

    def dark(self, name, color):
        m = bpy.data.materials.new(name)
        p = m.node_tree.nodes["Principled BSDF"]
        p.inputs["Base Color"].default_value = (0.5, 0.5, 0.5, 1) if self.gray else (*color, 1)
        p.inputs["Roughness"].default_value = 0.8
        return m

    def water(self):
        """P17 水下吸收：红光衰减最快、蓝绿最慢 → 越远越蓝。
        Cycles 里吸收系数 σ = 密度 × (1 − 颜色)，按教程 kRGB=(0.055,0.026,0.018) 反算颜色。"""
        m = bpy.data.materials.new("Water")
        t = m.node_tree; s = SN(t)
        out = t.nodes["Material Output"]; t.nodes.remove(t.nodes["Principled BSDF"])
        k = (0.055, 0.026, 0.018); dens = 0.06
        ab = s.node("ShaderNodeVolumeAbsorption")
        ab.inputs["Color"].default_value = (*[1 - x / dens for x in k], 1)
        # 只让「视线」被吸收（距离雾），阳光照下来的路上不吸收 —— 否则海底几乎全黑
        lp = s.node("ShaderNodeLightPath")
        s.link(s.math("MULTIPLY", lp.outputs["Is Camera Ray"], dens), ab.inputs["Density"])
        sc = s.node("ShaderNodeVolumeScatter")
        sc.inputs["Color"].default_value = (*(COL["deep"] if self.style == "glow" else COL_ILL["deep"]), 1)
        sc.inputs["Density"].default_value = 0.022 if self.style == "glow" else 0.014   # 散射让远处泛起幽蓝，也让光束可见
        sc.inputs["Anisotropy"].default_value = 0.6     # 前向散射：逆着光看更亮，光束更明显
        add = s.node("ShaderNodeAddShader")
        s.link(ab.outputs[0], add.inputs[0]); s.link(sc.outputs[0], add.inputs[1])
        s.link(add.outputs[0], out.inputs["Volume"])
        return m


# ======================================================================================
# P02 海床地形：一个高度函数生成完整海床
# ======================================================================================
NOISE = None


def height(x, y):
    r = math.hypot(x, y)
    h = -12.0 * (1 - smoothstep(26, 42, r))          # 环形裂谷：谷底约 −12 m，外侧坡面升到 0
    h += -5.0 * math.exp(-(r / 4.6) ** 2)            # 中央暗核：再深 5 m
    h += 7.0 * smoothstep(48, 78, r)                 # 外圈抬升成远景崖壁的底座
    amp = smoothstep(6, 14, r)                       # 中心保持平滑
    h += amp * (1.1 * NOISE(x * 0.045, y * 0.045) + 0.45 * NOISE(x * 0.13 + 50, y * 0.13 + 50))
    return h


def build_seabed(coll, mats):
    n, size = 181, 160.0
    verts, faces = [], []
    for j in range(n):
        for i in range(n):
            x = -size / 2 + size * i / (n - 1); y = -size / 2 + size * j / (n - 1)
            verts.append((x, y, height(x, y)))
    for j in range(n - 1):
        for i in range(n - 1):
            a = j * n + i
            faces.append([a, a + 1, a + n + 1, a + n])
    me = bpy.data.meshes.new("Seabed")
    me.from_pydata(verts, [], faces)
    me.polygons.foreach_set("use_smooth", [True] * len(faces))
    me.materials.append(mats.surface("Seabed", COL["sediment"], 0.85, wave_attr="position",
                                     caustic=0.45, color2=COL["basalt"], slope_mix=True))
    ob = bpy.data.objects.new("Seabed", me); coll.objects.link(ob)
    return ob


# ======================================================================================
# P03–P04 玄武岩柱：6 种原型 × 数百根，合并成一个网格，带反向外壳描边
# ======================================================================================
PROTOTYPES = [  # (底部放大, 顶面倒角, 顶面倾斜度) —— 6 种性格不同的柱子
    (1.06, 0.06, 0.04), (1.02, 0.10, 0.00), (1.10, 0.04, 0.09),
    (1.04, 0.12, 0.02), (1.08, 0.03, 0.12), (1.00, 0.08, 0.06)]


def hex_column(radius, h, proto, rng):
    widen, chamfer, tilt = PROTOTYPES[proto]
    ang0 = rng.uniform(0, math.pi / 3)
    tx, ty = rng.uniform(-tilt, tilt), rng.uniform(-tilt, tilt)
    v, f = [], []
    for k in range(6):
        a = ang0 + k * math.pi / 3
        v.append((math.cos(a) * radius * widen, math.sin(a) * radius * widen, 0.0))
    for k in range(6):
        a = ang0 + k * math.pi / 3
        x, y = math.cos(a) * radius, math.sin(a) * radius
        v.append((x, y, h - chamfer + x * tx + y * ty))
    for k in range(6):
        a = ang0 + k * math.pi / 3
        x, y = math.cos(a) * (radius - chamfer), math.sin(a) * (radius - chamfer)
        v.append((x, y, h + x * tx + y * ty))
    f.append([5, 4, 3, 2, 1, 0])
    for k in range(6):
        n = (k + 1) % 6
        f.append([k, n, 6 + n, 6 + k])
        f.append([6 + k, 6 + n, 12 + n, 12 + k])
    f.append([12, 13, 14, 15, 16, 17])
    return v, f


def poisson_columns(rng, count):
    """带最小间距的随机采样（P04）：柱子不重叠，也不会排成均匀蜂窝。"""
    pts, grid, cell = [], {}, 3.0
    tries = 0
    while len(pts) < count and tries < count * 60:
        tries += 1
        r = rng.uniform(7.5, 72)
        a = rng.uniform(0, math.tau)
        x, y = r * math.cos(a), r * math.sin(a)
        # 密度带：谷底外侧坡面（28–50 m）最密，外圈稀疏高大，内圈一小圈矮柱
        dens = (0.03 + 0.97 * math.exp(-((r - 38) / 8) ** 2) + 0.45 * math.exp(-((r - 10) / 1.4) ** 2)
                + 0.3 * smoothstep(52, 68, r))   # 谷底（13–28 m）几乎留空，让环形裂谷读得出来
        # 主镜头前方的视线走廊留空（只保留少量做前景遮挡，P01-03）
        front = math.exp(-((math.atan2(y, x) + math.pi / 2) / 0.42) ** 2) * (1 - smoothstep(30, 52, r))
        dens *= 1 - 0.92 * front
        dens *= 0.15 + 1.6 * max(0.0, NOISE(x * 0.05 + 9, y * 0.05 - 4))  # 成簇：噪声高处密、低处空
        if rng.random() > dens:
            continue
        rad = rng.uniform(0.45, 1.4) * (0.7 if r < 13 else 1.0)
        key = (int(x // cell), int(y // cell))
        ok = True
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for (px, py, pr) in grid.get((key[0] + dx, key[1] + dy), ()):
                    if math.hypot(px - x, py - y) < (pr + rad) * 1.08:
                        ok = False
        if ok:
            pts.append((x, y, rad))
            grid.setdefault(key, []).append((x, y, rad))
    return pts


def build_columns(coll, mats, rng):
    mb = MeshBuilder(attrs=("col_r",))
    pts = poisson_columns(rng, 560)
    for x, y, rad in pts:
        r = math.hypot(x, y)
        tall = 1.0 + 5.0 * (0.25 + 0.75 * rng.random()) * (0.45 + 0.55 * smoothstep(20, 60, r))
        if r < 13:
            tall *= 0.45
        v, f = hex_column(rad, tall, rng.randrange(6), rng)
        z0 = height(x, y) - rng.uniform(0.3, 0.8)    # 柱底埋入海床（P04：避免悬空）
        rot = rng.uniform(0, math.tau)
        lean = Euler((rng.uniform(-0.05, 0.05), rng.uniform(-0.05, 0.05), rot)).to_matrix()
        wv = [tuple(lean @ Vector(p) + Vector((x, y, z0))) for p in v]
        allv, base_f, hull_f = with_hull(wv, f, 0.05 + 0.02 * rad)
        b = mb.add(allv, [], col_r=r)
        for face in base_f:
            mb.f.append([b + i for i in face]); mb.mat.append(0)
        for face in hull_f:
            mb.f.append([b + i for i in face]); mb.mat.append(1)
    m_rock = mats.surface("Basalt", COL["basalt"], 0.6, wave_attr="col_r", caustic=0.5)
    m_line = mats.outline("Outline_Basalt", base=0.25, wave_attr="col_r")
    ob = mb.build("BasaltColumns", [m_rock, m_line], coll)
    return ob, len(pts)


def build_cliffs(coll, mats, rng):
    """P04 远景崖壁：低模大块，只负责轮廓。"""
    mb = MeshBuilder()
    for i in range(16):
        a = i / 16 * math.tau + rng.uniform(-0.1, 0.1)
        if abs(((a + math.pi / 2) + math.pi) % math.tau - math.pi) < 0.5:
            continue  # 镜头背后不需要
        r = rng.uniform(74, 84)
        cx, cy = r * math.cos(a), r * math.sin(a)
        w, d, h = rng.uniform(10, 18), rng.uniform(6, 10), rng.uniform(16, 30)
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= w; v.co.y *= d; v.co.z = (v.co.z + 0.5) * h
            v.co.x += rng.uniform(-1.5, 1.5); v.co.y += rng.uniform(-1.5, 1.5)
        rot = Matrix.Rotation(a + math.pi / 2, 4, "Z")
        verts = [tuple(rot @ v.co + Vector((cx, cy, height(cx, cy) - 2))) for v in bm.verts]
        faces = [[v.index for v in fa.verts] for fa in bm.faces]
        bm.free()
        mb.add(verts, faces)
    return mb.build("FarCliffs", [mats.dark("Cliff", (0.01, 0.025, 0.035))], coll)


# ======================================================================================
# P05 破碎海床与碎石：10 个原型 → 上千块（静态合并）+ 裂谷边缘一圈 Voronoi 岩板
# ======================================================================================
def rock_proto(rng):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
    for v in bm.verts:
        v.co *= rng.uniform(0.7, 1.25)   # 沿法线随机扰动顶点
    v = [tuple(x.co) for x in bm.verts]; f = [[x.index for x in fa.verts] for fa in bm.faces]
    bm.free()
    return v, f


def build_debris(coll, mats, rng):
    protos = [rock_proto(rng) for _ in range(10)]
    mb = MeshBuilder()
    placed = 0
    while placed < 750:
        r = rng.uniform(7, 55); a = rng.uniform(0, math.tau)
        x, y = r * math.cos(a), r * math.sin(a)
        size = rng.uniform(0.06, 0.45) * (0.6 if r < 14 else 1.0)   # 谷底用小颗粒
        v, f = protos[rng.randrange(10)]
        rot = Euler((rng.random() * 6, rng.random() * 6, rng.random() * 6)).to_matrix()
        sc = Vector((size, size * rng.uniform(0.6, 1.0), size * rng.uniform(0.4, 0.8)))
        z = height(x, y) - size * 0.25
        mb.add([tuple(rot @ Vector((p[0] * sc.x, p[1] * sc.y, p[2] * sc.z)) + Vector((x, y, z))) for p in v], f)
        placed += 1
    ob = mb.build("SeabedDebris", [mats.surface("Debris", COL["basalt"], 0.7, caustic=0.4)], coll)
    return ob, protos


def clip_halfplane(poly, s, o):
    mx, my = (s[0] + o[0]) / 2, (s[1] + o[1]) / 2
    nx, ny = o[0] - s[0], o[1] - s[1]
    out = []
    for k in range(len(poly)):
        p, q = poly[k], poly[(k + 1) % len(poly)]
        dp = (p[0] - mx) * nx + (p[1] - my) * ny
        dq = (q[0] - mx) * nx + (q[1] - my) * ny
        if dp <= 0:
            out.append(p)
        if (dp <= 0) != (dq <= 0):
            t = dp / (dp - dq)
            out.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
    return out


def build_crack_ring(coll, mats, rng):
    """P05-02：裂谷边缘的岩板做二维 Voronoi 分割，挤出厚度 —— 潮汐眼外的一圈碎裂岩环。"""
    sites = []
    while len(sites) < 90:
        r = rng.uniform(5.6, 11.5); a = rng.uniform(0, math.tau)
        sites.append((r * math.cos(a), r * math.sin(a)))
    mb = MeshBuilder(attrs=("col_r",))
    for i, s in enumerate(sites):
        poly = [(-13, -13), (13, -13), (13, 13), (-13, 13)]
        near = sorted(sites, key=lambda o: (o[0] - s[0]) ** 2 + (o[1] - s[1]) ** 2)[1:16]
        for o in near:
            poly = clip_halfplane(poly, s, o)
        if len(poly) < 3:
            continue
        cx = sum(p[0] for p in poly) / len(poly); cy = sum(p[1] for p in poly) / len(poly)
        rc = math.hypot(cx, cy)
        if not 5.4 < rc < 11.8:
            continue
        shrink = 0.86 - 0.08 * rng.random()
        loc = [((p[0] - cx) * shrink, (p[1] - cy) * shrink) for p in poly]
        th = rng.uniform(0.2, 0.6)
        z = height(cx, cy) + rng.uniform(0.0, 0.5) * smoothstep(7, 11, rc)
        tilt = Euler((rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12), 0)).to_matrix()
        top = [tuple(tilt @ Vector((x, y, 0)) + Vector((cx, cy, z))) for x, y in loc]
        bot = [tuple(tilt @ Vector((x, y, -th)) + Vector((cx, cy, z))) for x, y in loc]
        n = len(loc)
        f = [list(range(n)), list(reversed(range(n, 2 * n)))]
        f += [[k, (k + 1) % n, n + (k + 1) % n, n + k][::-1] for k in range(n)]
        allv, bf, hf = with_hull(top + bot, f, 0.04)
        b = mb.add(allv, [], col_r=rc)
        for face in bf:
            mb.f.append([b + q for q in face]); mb.mat.append(0)
        for face in hf:
            mb.f.append([b + q for q in face]); mb.mat.append(1)
    m_rock = bpy.data.materials["Basalt"]
    m_line = bpy.data.materials["Outline_Basalt"]
    return mb.build("CrackRing", [m_rock, m_line], coll)


# ======================================================================================
# 几何节点小工具
# ======================================================================================
class GN:
    def __init__(self, name):
        self.t = bpy.data.node_groups.new(name, "GeometryNodeTree")
        self.t.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
        self.t.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
        self.N = self.t.nodes; self.L = self.t.links; self.x = 0
        self.gi = self.node("NodeGroupInput"); self.go = self.node("NodeGroupOutput")
        self.time = self.node("GeometryNodeInputSceneTime").outputs["Seconds"]

    def node(self, kind, **props):
        n = self.N.new(kind); n.location = (self.x * 180, 0); self.x += 1
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, a, b):
        if isinstance(a, (int, float)):
            b.default_value = a
        else:
            self.L.new(a, b)

    def math(self, op, a, b=None, c=None):
        n = self.node("ShaderNodeMath", operation=op)
        self.link(a, n.inputs[0])
        if b is not None:
            self.link(b, n.inputs[1])
        if c is not None:
            self.link(c, n.inputs[2])
        return n.outputs[0]

    def attr(self, name):
        n = self.node("GeometryNodeInputNamedAttribute", data_type="FLOAT")
        n.inputs["Name"].default_value = name
        return n.outputs["Attribute"]

    def xyz(self):
        p = self.node("GeometryNodeInputPosition")
        s = self.node("ShaderNodeSeparateXYZ"); self.link(p.outputs[0], s.inputs[0])
        return s.outputs["X"], s.outputs["Y"], s.outputs["Z"]

    def combine(self, x, y, z):
        c = self.node("ShaderNodeCombineXYZ")
        for i, v in enumerate((x, y, z)):
            self.link(v, c.inputs[i])
        return c.outputs[0]

    def input_float(self, name, default):
        s = self.t.interface.new_socket(name, in_out="INPUT", socket_type="NodeSocketFloat")
        s.default_value = default
        return self.gi.outputs[name]

    def offset(self, vec, geo=None):
        sp = self.node("GeometryNodeSetPosition")
        self.link(geo or self.gi.outputs["Geometry"], sp.inputs["Geometry"])
        self.link(vec, sp.inputs["Offset"])
        return sp.outputs["Geometry"]


def add_gn(obj, tree, **inputs):
    mod = obj.modifiers.new(tree.name, "NODES"); mod.node_group = tree
    for item in tree.interface.items_tree:
        if item.item_type == "SOCKET" and item.in_out == "INPUT" and item.name in inputs:
            mod[item.identifier] = inputs[item.name]
    return mod


def beat_pulse(g, t, beats, phase=0.0):
    """拍子脉冲（0→1）：落在拍点时快速升起，随后缓慢回落 —— 像心跳和呼吸，比 sin 更有「拍感」。"""
    p = g.math("FRACT", g.math("ADD", g.math("DIVIDE", t, BEAT * beats), phase))
    attack = g.math("MINIMUM", g.math("MULTIPLY", p, 14.0), 1.0)
    return g.math("MULTIPLY", attack, g.math("POWER", g.math("SUBTRACT", 1.0, p), 2.5))


# ======================================================================================
# P06 海草：曲线带 + 几何节点摆动（摆幅 A·s²，周期 = 2 拍）
# ======================================================================================
def build_seaweed(coll, mats, rng):
    mb = MeshBuilder(attrs=("s", "phase", "amp"))
    count = 0
    while count < 380:
        r = rng.uniform(9, 48); a = rng.uniform(0, math.tau)
        x, y = r * math.cos(a), r * math.sin(a)
        if NOISE(x * 0.09 - 3, y * 0.09 + 7) < -0.05:
            continue  # 成片生长，留出空地
        hgt = rng.uniform(0.4, 2.0)
        w0 = rng.uniform(0.06, 0.12)
        seg = rng.randint(6, 10)
        bend = rng.uniform(-0.25, 0.25)
        face_a = rng.uniform(0, math.tau)
        side = Vector((math.cos(face_a), math.sin(face_a), 0))
        z0 = height(x, y) - 0.05
        v, s_vals = [], []
        for k in range(seg + 1):
            s = k / seg
            w = w0 * (1 - s) ** 0.8 + 0.004
            c = Vector((x + bend * s * s * side.y, y - bend * s * s * side.x, z0 + hgt * s))
            v += [tuple(c - side * w), tuple(c + side * w)]
            s_vals += [s, s]
        f = [[2 * k, 2 * k + 1, 2 * k + 3, 2 * k + 2] for k in range(seg)]
        mb.add(v, f, s=s_vals, phase=(math.atan2(y, x) * 2 + r * 0.15), amp=0.18 * hgt + 0.05)
        count += 1
    ob = mb.build("Seaweed", [mats.seaweed()], coll, smooth=True)
    g = GN("SeaweedSway")
    X, Y, Z = g.xyz()
    r = g.math("MAXIMUM", g.math("SQRT", g.math("ADD", g.math("MULTIPLY", X, X), g.math("MULTIPLY", Y, Y))), 0.1)
    tx = g.math("DIVIDE", g.math("MULTIPLY", Y, -1.0), r); ty = g.math("DIVIDE", X, r)   # 流场切向（P09）
    s = g.attr("s")
    wave = g.math("SINE", g.math("ADD", g.math("MULTIPLY", g.time, math.tau / (2 * BEAT)), g.attr("phase")))
    k = g.math("MULTIPLY", g.math("MULTIPLY", g.attr("amp"), g.math("MULTIPLY", s, s)),
               g.math("ADD", wave, 0.35))    # +0.35：整体顺流方向偏一点，像被水流带着
    g.link(g.offset(g.combine(g.math("MULTIPLY", tx, k), g.math("MULTIPLY", ty, k), 0.0)), g.go.inputs[0])
    add_gn(ob, g.t)
    return ob, count


# ======================================================================================
# P07 发光水母：半球伞 + 发光伞缘 + 曲线触须；一拍一次呼吸，相位按位置错开（轮唱）
# ======================================================================================
def jelly_proto(name, bell_r, tentacles, mats, warm):
    bm = bmesh.new()
    rings, segs = 6, 20
    verts = []
    for i in range(rings + 1):
        th = (math.pi / 2) * i / rings
        row = []
        for j in range(segs):
            ph = math.tau * j / segs
            rr = bell_r * math.sin(th) * (1 + 0.06 * math.sin(ph * 4) * (i / rings))
            row.append(bm.verts.new((rr * math.cos(ph), rr * math.sin(ph), bell_r * 0.75 * math.cos(th))))
        verts.append(row)
    for i in range(rings):
        for j in range(segs):
            n = (j + 1) % segs
            if i == 0:
                continue
            bm.faces.new((verts[i + 1][j], verts[i + 1][n], verts[i][n], verts[i][j]))   # 法线朝外
    cap = bm.verts.new((0, 0, bell_r * 0.75))
    for j in range(segs):
        bm.faces.new((cap, verts[1][j], verts[1][(j + 1) % segs]))
    v = [tuple(x.co) for x in bm.verts]; f = [[x.index for x in fa.verts] for fa in bm.faces]
    bm.free()
    mb = MeshBuilder(attrs=("bell", "s"))
    allv, bf, hf = with_hull(v, f, 0.025)
    b = mb.add(allv, [], bell=1.0, s=0.0)
    for face in bf:
        mb.f.append([b + q for q in face]); mb.mat.append(0)
    for face in hf:
        mb.f.append([b + q for q in face]); mb.mat.append(1)
    # 伞缘发光环
    rim_v, rim_f = [], []
    for j in range(segs * 2):
        ph = math.tau * j / (segs * 2)
        for dr, dz in ((-0.03, 0.02), (0.04, -0.02)):
            rim_v.append(((bell_r + dr) * math.cos(ph), (bell_r + dr) * math.sin(ph), dz))
    for j in range(segs * 2):
        n = (j + 1) % (segs * 2)
        rim_f.append([2 * j, 2 * j + 1, 2 * n + 1, 2 * n])
    mb.add(rim_v, rim_f, mat=2, bell=1.0, s=0.0)
    # 触须：6–8 条细长带，s=沿触须的长度比例
    for k in range(tentacles):
        ph = math.tau * k / tentacles
        bx, by = 0.75 * bell_r * math.cos(ph), 0.75 * bell_r * math.sin(ph)
        L = bell_r * random.Random(k).uniform(2.2, 3.6)
        tv, sv = [], []
        n = 12
        for i in range(n + 1):
            s = i / n
            w = 0.03 * (1 - s) + 0.004
            tv += [(bx - w * math.sin(ph), by + w * math.cos(ph), -L * s),
                   (bx + w * math.sin(ph), by - w * math.cos(ph), -L * s)]
            sv += [s, s]
        tf = [[2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2] for i in range(n)]
        mb.add(tv, tf, mat=3, bell=0.0, s=sv)
    tint = COL["warm"] if warm else COL["glow"]
    m_bell = mats.glow(f"JellyBell_{name}", tint, 2.2, alpha=0.12, fresnel=True)
    m_line = mats.outline(f"Outline_Jelly_{name}", color=COL["hi"], base=1.6, pulse_beats=1)
    m_rim = mats.glow(f"JellyRim_{name}", tint, 9.0)
    m_ten = mats.glow(f"JellyTentacle_{name}", tint, 2.0, alpha=0.5, fade_v=False)
    me_obj = mb.build(f"JellyProto_{name}", [m_bell, m_line, m_rim, m_ten], bpy.context.scene.collection)
    me = me_obj.data
    bpy.data.objects.remove(me_obj)
    return me


def jelly_gn():
    g = GN("JellyBreath")
    phase = g.input_float("Phase", 0.0)
    X, Y, Z = g.xyz()
    pulse = beat_pulse(g, g.time, 1, phase)             # 一拍一次呼吸
    bell = g.attr("bell"); s = g.attr("s")
    # 伞体：拍点上横向收缩、纵向拉长（喷水推进的样子）
    kx = g.math("MULTIPLY", g.math("MULTIPLY", pulse, -0.16), bell)
    kz = g.math("MULTIPLY", g.math("MULTIPLY", pulse, 0.10), bell)
    # 触须：沿长度传播的波，越靠末端摆得越大
    wave = g.math("SINE", g.math("SUBTRACT", g.math("MULTIPLY", g.time, math.tau / (2 * BEAT)),
                                 g.math("MULTIPLY", s, 5.0)))
    tw = g.math("MULTIPLY", g.math("MULTIPLY", wave, s), 0.22)
    lift = g.math("MULTIPLY", g.math("MULTIPLY", pulse, s), 0.25)
    off = g.combine(g.math("ADD", g.math("MULTIPLY", X, kx), tw),
                    g.math("ADD", g.math("MULTIPLY", Y, kx), g.math("MULTIPLY", tw, 0.6)),
                    g.math("ADD", g.math("MULTIPLY", Z, kz), lift))
    g.link(g.offset(off), g.go.inputs[0])
    return g.t


def loop_speed(omega):
    """把角速度量化成「一个循环正好转整数圈」→ 58 秒后无缝回到起点（节奏原则：循环取整数小节）。"""
    k = max(1, round(omega * LOOP / math.tau))
    return k * math.tau / LOOP


def drive(obj, path, index, expr):
    fc = obj.driver_add(path, index)
    fc.driver.type = "SCRIPTED"
    fc.driver.expression = expr
    return fc


def orbit(obj, r, a0, z0, omega, bob=0.3, bob_beats=8, bob_phase=0.0):
    """P09 统一潮汐流场：所有漂浮物绕潮汐眼旋转，切向速度 vθ = ωr/(1+(r/14)²)。
    用驱动器的「简单表达式」写运动 —— 打开文件不需要允许 Python 自动运行。"""
    w = loop_speed(omega)
    t = f"frame/{FPS}"
    drive(obj, "location", 0, f"{r:.3f}*cos({a0:.4f}+{w:.6f}*{t})")
    drive(obj, "location", 1, f"{r:.3f}*sin({a0:.4f}+{w:.6f}*{t})")
    drive(obj, "location", 2, f"{z0:.3f}+{bob:.3f}*sin(2*pi*frame/{FPB * bob_beats:.4f}+{bob_phase:.3f})")


def build_jellies(coll, mats, rng):
    protos = [jelly_proto("A", 0.9, 8, mats, False), jelly_proto("B", 0.6, 6, mats, False),
              jelly_proto("W", 0.7, 7, mats, True)]
    tree = jelly_gn()
    objs = []
    for i in range(20):
        r = rng.uniform(12, 30); a0 = rng.uniform(0, math.tau)
        if abs(((a0 + math.pi / 2) + math.pi) % math.tau - math.pi) < 0.3 and r > 20:
            a0 += 0.5   # 别挡在镜头正前方
        me = protos[2] if i in (3, 11) else protos[i % 2]   # 2/20 = 10% 暖色水母
        ob = bpy.data.objects.new(f"Jelly_{i:02d}", me); coll.objects.link(ob)
        sc = rng.uniform(1.3, 2.4)   # 比教程大一些：中景主角之一
        ob.scale = (sc, sc, sc)
        omega = 0.18 / (1 + (r / 14) ** 2)
        orbit(ob, r, a0, rng.uniform(-5, 6), omega, bob=0.6, bob_beats=16, bob_phase=a0)
        # 轮唱：呼吸相位 = 绕潮汐眼的角度 → 呼吸像一圈波沿着水母群传过去
        add_gn(ob, tree, Phase=a0 / math.tau)
        objs.append(ob)
    return objs


# ======================================================================================
# P08 + P12 潮汐眼：中央暗核 + 三层螺旋光带（各自 UV：U=沿螺旋，V=横跨）
# ======================================================================================
def spiral_ribbon(r0, r1, turns, z, width, arms, segs, lift):
    v, f, uv = [], [], []
    for arm in range(arms):
        base = len(v)
        a0 = arm * math.tau / arms
        for i in range(segs + 1):
            s = i / segs
            ang = a0 + s * turns * math.tau
            r = r1 + (r0 - r1) * s                     # 从外向内收
            w = width * (0.35 + 0.65 * math.sin(math.pi * min(1, s * 1.15)))
            zz = z + lift * (1 - s)
            c = Vector((r * math.cos(ang), r * math.sin(ang), zz))
            radial = Vector((math.cos(ang), math.sin(ang), 0))
            v += [tuple(c - radial * w / 2), tuple(c + radial * w / 2)]
            uv += [(s, 0.0), (s, 1.0)]
        for i in range(segs):
            q = base + 2 * i
            f.append([q, q + 2, q + 3, q + 1])
    return v, f, uv


def build_tidal_eye(coll, mats):
    objs = []
    layers = [  # (内半径, 外半径, 圈数, 高度, 宽度, 臂数, 抬升, 颜色, 速度, 旋转圈数/循环)
        (6.5, 13, 1.25, -11.2, 1.1, 3, 0.6, COL["hi"], 0.15, 3),
        (9, 19, 1.0, -10.3, 1.6, 3, 1.2, COL["glow"], 0.10, 2),
        (14, 26, 0.85, -8.9, 2.2, 2, 2.0, COL["teal"], 0.06, 1)]
    for i, (r0, r1, turns, z, w, arms, lift, col, speed, k) in enumerate(layers):
        v, f, uv = spiral_ribbon(r0, r1, turns, z, w, arms, 160, lift)
        me = bpy.data.meshes.new(f"TidalSpiral_{i}")
        me.from_pydata(v, [], f)
        uvl = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl.data[li].uv = uv[me.loops[li].vertex_index]
        me.materials.append(mats.glow(f"TidalFlow_{i}", col, 3.0 - 0.5 * i,
                                      alpha=0.55 - 0.12 * i, flow=(speed, i * 3.1)))
        ob = bpy.data.objects.new(f"TidalSpiral_{i}", me); coll.objects.link(ob)
        # 同一方向、内快外慢的差速旋转 —— 每层每循环转整数圈，首尾无缝
        drive(ob, "rotation_euler", 2, f"2*pi*{k}*frame/{LOOP * FPS:.3f}")
        objs.append(ob)
    # 瞳孔：一圈发光细环（带心跳脉冲）
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=False, segments=96, radius=5.2)
    ring = bm.verts[:]
    out_ring = [bm.verts.new(v.co * 1.06) for v in ring]
    for k in range(96):
        n = (k + 1) % 96
        bm.faces.new((ring[k], ring[n], out_ring[n], out_ring[k]))
    me = bpy.data.meshes.new("EyeRim"); bm.to_mesh(me); bm.free()
    me.materials.append(mats.glow("EyeRim", COL["hi"], 6.0))
    ob = bpy.data.objects.new("EyeRim", me); coll.objects.link(ob)
    ob.location.z = height(5.2, 0) + 0.15
    objs.append(ob)
    return objs


def build_heartbeat_ring(coll, mats):
    """心跳光波（新增）：每小节第 1 拍从瞳孔发出一圈光环，先快后慢扩散、逐渐熄灭。
    海床、岩柱、岩柱描边的材质里用同一个公式（HeartbeatWave 节点组），所以光环扫到哪里，哪里就亮。"""
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=False, segments=160, radius=1.0)
    inner = bm.verts[:]
    outer = [bm.verts.new(v.co * 1.035) for v in inner]
    for k in range(160):
        n = (k + 1) % 160
        bm.faces.new((inner[k], inner[n], outer[n], outer[k]))
    me = bpy.data.meshes.new("HeartbeatRing"); bm.to_mesh(me); bm.free()
    m = mats.glow("HeartbeatRing", COL["glow"], 12.0)
    if not mats.gray:
        # 亮度随小节进度熄灭：驱动器写在发光节点上
        em = next(n for n in m.node_tree.nodes if n.type == "EMISSION")
        fc = em.inputs["Strength"].driver_add("default_value")
        f = f"(frame/{FBAR:.4f}-floor(frame/{FBAR:.4f}))"
        fc.driver.expression = f"10*pow(1-{f},1.5)"
    me.materials.append(m)
    ob = bpy.data.objects.new("HeartbeatRing", me); coll.objects.link(ob)
    f = f"(frame/{FBAR:.4f}-floor(frame/{FBAR:.4f}))"
    for axis in (0, 1):
        drive(ob, "scale", axis, f"5+70*(1-pow(1-{f},2))")
    ob.location.z = -11.0
    return ob


def fade_by_object_alpha(mat):
    """让材质整体随「物体颜色的 Alpha」淡入淡出（驱动器控制物体 Alpha）。"""
    t = mat.node_tree
    out = t.nodes["Material Output"]
    link = out.inputs["Surface"].links[0]
    src = link.from_socket
    oi = t.nodes.new("ShaderNodeObjectInfo")
    tr = t.nodes.new("ShaderNodeBsdfTransparent")
    mix = t.nodes.new("ShaderNodeMixShader")
    t.links.new(oi.outputs["Alpha"], mix.inputs[0])
    t.links.new(tr.outputs[0], mix.inputs[1])
    t.links.new(src, mix.inputs[2])
    t.links.new(mix.outputs[0], out.inputs["Surface"])


# ======================================================================================
# 新增：远景巨型蝠鲼剪影 —— 一块平面 + 正弦形变，每 2 小节扇一次翅膀
# ======================================================================================
def build_manta(coll, mats):
    W, L = 9.0, 6.5
    nx, ny = 36, 14
    v, f = [], []
    for j in range(ny + 1):
        for i in range(nx + 1):
            u = -1 + 2 * i / nx          # 翼展方向 −1…1
            t = j / ny                   # 头 0 … 尾 1
            chord = (1 - abs(u) ** 1.7)  # 越往翼尖越窄
            x = u * W
            y = L * (0.45 - t) * (0.25 + 0.75 * chord) - 0.8 * abs(u) ** 2 * W * 0.25
            v.append((x, y, 0.0))
    for j in range(ny):
        for i in range(nx):
            a = j * (nx + 1) + i
            f.append([a, a + 1, a + nx + 2, a + nx + 1])
    # 尾巴：一条细长带
    base = len(v)
    for k in range(13):
        tt = k / 12
        y = -L * 0.55 - tt * 9
        w = 0.18 * (1 - tt) + 0.02
        v += [(-w, y, 0), (w, y, 0)]
    for k in range(12):
        q = base + 2 * k
        f.append([q, q + 1, q + 3, q + 2])
    # 做一点厚度（下层法线朝下、上层朝上）
    top = [(x, y, z + 0.12) for x, y, z in v]
    n = len(v)
    body_f = [list(face) for face in f] + [[i + n for i in reversed(face)] for face in f]
    # 蝠鲼是薄片，沿法线外推看不到侧面轮廓 → 外壳改为整体放大 4% 并上下各加厚 0.2 m
    shell = [(x * 1.06, y * 1.06 - 0.1, z - 0.25) for x, y, z in v] + [(x * 1.06, y * 1.06 - 0.1, z + 0.37) for x, y, z in top]
    off = 2 * n
    hull_f = [[off + i for i in reversed(face)] for face in body_f]
    mb = MeshBuilder()
    b = mb.add(v + top + shell, [])
    for face in body_f:
        mb.f.append([b + q for q in face]); mb.mat.append(0)
    for face in hull_f:
        mb.f.append([b + q for q in face]); mb.mat.append(1)
    ob = mb.build("Manta", [mats.dark("MantaBody", (0.004, 0.012, 0.018)),
                            mats.outline("Outline_Manta", color=COL["glow"], base=3.0, pulse_beats=8)], coll)
    g = GN("MantaFlap")
    X, Y, Z = g.xyz()
    ax = g.math("DIVIDE", g.math("ABSOLUTE", X), W)
    flap = g.math("SINE", g.math("SUBTRACT", g.math("MULTIPLY", g.time, math.tau / (2 * BAR)),
                                 g.math("MULTIPLY", ax, 1.4)))   # 翅膀的波从身体传向翼尖
    dz = g.math("MULTIPLY", g.math("MULTIPLY", flap, g.math("MULTIPLY", ax, ax)), W * 0.33)
    g.link(g.offset(g.combine(0.0, 0.0, dz)), g.go.inputs[0])
    add_gn(ob, g.t)
    # 每个循环从远处深水里「浮现」，斜着朝镜头方向游来：翅膀横跨画面，从斜上方看是经典的大鸟剪影。
    # 循环开头 12% 淡入、结尾 12% 淡出，所以循环衔接处不会突然跳变。
    f = f"(frame/{LOOP * FPS:.3f}-floor(frame/{LOOP * FPS:.3f}))"
    drive(ob, "location", 0, f"40-70*{f}")
    drive(ob, "location", 1, f"95-70*{f}")
    drive(ob, "location", 2, f"13-9*{f}")          # 由高向低，朝潮汐眼俯冲
    # 低头前倾 35°：背部朝向镜头，剪影面积大；头（本地 +Y）指向前进方向 (−1,−1)
    ob.rotation_euler = (math.radians(-35), 0.0, math.radians(135))
    ob.scale = (1.5, 1.5, 1.5)      # 翼展约 27 m —— 巨大，但在雾里只剩轮廓
    drive(ob, "color", 3, f"clamp(min({f}/0.12,(1-{f})/0.12),0,1)")
    for m in ob.data.materials:
        fade_by_object_alpha(m)
    return ob


# ======================================================================================
# P10 漂浮碎石 + P13/P14 气泡与浮游微粒
# ======================================================================================
def build_floating(coll, mats, rng, protos):
    m = mats.surface("FloatRock", COL["basalt"], 0.6, caustic=0.0)
    m_line = mats.outline("Outline_Float", base=0.5)
    objs = []
    for i in range(120):
        r = rng.uniform(8, 30); a0 = rng.uniform(0, math.tau)
        v, f = protos[rng.randrange(len(protos))]
        size = rng.uniform(0.08, 0.42) * (1.0 if r > 14 else 0.6)
        allv, bf, hf = with_hull([(x * size, y * size * 0.8, z * size * 0.6) for x, y, z in v], f, 0.03)
        mb = MeshBuilder()
        b = mb.add(allv, [])
        for face in bf:
            mb.f.append([b + q for q in face]); mb.mat.append(0)
        for face in hf:
            mb.f.append([b + q for q in face]); mb.mat.append(1)
        ob = mb.build(f"Float_{i:03d}", [m, m_line], coll)
        omega = 0.18 / (1 + (r / 14) ** 2) * (0.6 if size > 0.5 else 1.0)   # 大块更慢（P10）
        z0 = height(r * math.cos(a0), r * math.sin(a0)) + rng.uniform(0.5, 8)
        orbit(ob, r, a0, z0, omega, bob=0.25, bob_beats=8, bob_phase=a0 * 3)
        spin = loop_speed(rng.uniform(0.05, 0.25))
        drive(ob, "rotation_euler", 2, f"{rng.uniform(0, 6):.3f}+{spin:.5f}*frame/{FPS}")
        drive(ob, "rotation_euler", 0, f"{rng.uniform(0, 6):.3f}+{spin * 0.5:.5f}*frame/{FPS}")
        objs.append(ob)
    return objs


def build_particles(coll, mats, gray):
    """气泡：上升速度 = 高度 × k / 循环时长（k 为整数）→ 循环结束时每个气泡正好回到原处。"""
    holder = bpy.data.objects.new("MarineSnow", bpy.data.meshes.new("MarineSnow")); coll.objects.link(holder)
    g = GN("MarineSnow")
    H = 26.0

    def cloud(count, seed, size_lo, size_hi, mat, rising, z_lo):
        pts = g.node("GeometryNodePoints"); pts.inputs["Count"].default_value = count
        rv = g.node("FunctionNodeRandomValue", data_type="FLOAT_VECTOR")
        rv.inputs[0].default_value = (-55, -40, 0); rv.inputs[1].default_value = (55, 40, H)
        rv.inputs["Seed"].default_value = seed
        g.link(rv.outputs[0], pts.inputs["Position"])
        geo = pts.outputs[0]
        X, Y, Z = g.xyz()
        if rising:
            k = g.node("FunctionNodeRandomValue", data_type="INT")
            k.inputs[4].default_value = 1; k.inputs[5].default_value = 2; k.inputs["Seed"].default_value = seed + 1
            rise = g.math("MULTIPLY", g.time, g.math("MULTIPLY", k.outputs[2], H / LOOP))
            zz = g.math("ADD", g.math("MULTIPLY", g.math("FRACT", g.math("DIVIDE", g.math("ADD", Z, rise), H)), H), z_lo)
            sway = g.math("MULTIPLY", g.math("SINE", g.math("ADD", g.math("MULTIPLY", g.time, math.tau / (4 * BEAT)), X)), 0.25)
            sp = g.node("GeometryNodeSetPosition"); g.link(geo, sp.inputs["Geometry"])
            g.link(g.combine(g.math("ADD", X, sway), Y, zz), sp.inputs["Position"])
            geo = sp.outputs[0]
        else:
            drift = g.math("MULTIPLY", g.math("SINE", g.math("ADD", g.math("MULTIPLY", g.time, math.tau / (16 * BEAT)), Y)), 0.6)
            sp = g.node("GeometryNodeSetPosition"); g.link(geo, sp.inputs["Geometry"])
            g.link(g.combine(g.math("ADD", X, drift), Y, g.math("ADD", Z, z_lo)), sp.inputs["Position"])
            geo = sp.outputs[0]
        ico = g.node("GeometryNodeMeshIcoSphere"); ico.inputs["Radius"].default_value = 1.0; ico.inputs["Subdivisions"].default_value = 1
        sm = g.node("GeometryNodeSetMaterial"); g.link(ico.outputs[0], sm.inputs["Geometry"]); sm.inputs["Material"].default_value = mat
        iop = g.node("GeometryNodeInstanceOnPoints"); g.link(geo, iop.inputs["Points"]); g.link(sm.outputs[0], iop.inputs["Instance"])
        rs = g.node("FunctionNodeRandomValue", data_type="FLOAT")
        rs.inputs[2].default_value = size_lo; rs.inputs[3].default_value = size_hi; rs.inputs["Seed"].default_value = seed + 2
        g.link(rs.outputs[1], iop.inputs["Scale"])
        return iop.outputs[0]

    m_bub = mats.glow("Bubble", COL["hi"], 0.8, alpha=0.05, fresnel=True)
    m_pl = mats.glow("Plankton", COL["glow"], 6.0)
    m_warm = mats.glow("PlanktonWarm", COL["warm"], 8.0, pulse=0.0)
    parts = [cloud(420, 1, 0.025, 0.09, m_bub, True, -14.0),
             cloud(1700, 7, 0.012, 0.035, m_pl, False, -13.0),
             cloud(150, 13, 0.02, 0.05, m_warm, False, -12.0)]   # 暖色只占约 7%
    join = g.node("GeometryNodeJoinGeometry")
    for p in parts:
        g.link(p, join.inputs[0])
    g.link(join.outputs[0], g.go.inputs[0])
    add_gn(holder, g.t)
    return holder


# ======================================================================================
# P15–P18 光学：光束、雾、照明、色彩分区
# ======================================================================================
def build_light(scene, coll, mats, gray, style):
    sun_dir = (Vector((0, 0, -4)) - Vector((-25, -15, 45))).normalized()   # P16：方向光从 (-25,-15,45) 指向中心
    d = bpy.data.lights.new("SunKey", "SUN")
    d.energy = (4.5 if style == "glow" else 7.0) if not gray else 3.0
    d.color = (0.70, 0.93, 1.0) if not gray else (1, 1, 1)
    d.angle = math.radians(2.0)
    ob = bpy.data.objects.new("SunKey", d); coll.objects.link(ob)
    ob.rotation_euler = sun_dir.to_track_quat("-Z", "Y").to_euler()
    if gray:
        return
    # 潮汐眼附近少量青绿局部光（P18）
    for i, (x, y, z, e) in enumerate(((0, 0, -9, 4000), (8, -6, -8, 1500), (-9, 4, -7, 1500))):
        p = bpy.data.lights.new(f"EyeFill_{i}", "POINT")
        p.energy = e; p.color = COL["glow"]; p.shadow_soft_size = 2.0
        o = bpy.data.objects.new(f"EyeFill_{i}", p); coll.objects.link(o); o.location = (x, y, z)
        # 主补光也跟着心跳：每小节第 1 拍亮一下
        if i == 0:
            f = f"(frame/{FBAR:.4f}-floor(frame/{FBAR:.4f}))"
            fc = p.driver_add("energy"); fc.driver.expression = f"{e}*(0.55+1.2*pow(1-{f},3))"
    # 暖色点缀光：只照一小片（5–10% 的暖色）
    w = bpy.data.lights.new("WarmAccent", "POINT"); w.energy = 900; w.color = COL["warm"]; w.shadow_soft_size = 1.5
    o = bpy.data.objects.new("WarmAccent", w); coll.objects.link(o); o.location = (-16, -10, -5)
    # P16 光束代理：4 根斜向锥体，亮度 8 拍一个周期、相位错开
    for i, (tx, ty) in enumerate(((-14, 8), (6, 14), (16, -4), (-4, -10))):
        L = 62.0
        top = Vector((tx, ty, -8)) - sun_dir * L
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=False, segments=24, radius1=5.0 + i, radius2=0.8, depth=L)
        me = bpy.data.meshes.new(f"LightBeam_{i}"); bm.to_mesh(me); bm.free()
        m = mats.glow(f"LightBeam_{i}", (0.55, 0.9, 1.0), 1.4 if style == "glow" else 0.9, alpha=0.28, beam=True)
        em = next(n for n in m.node_tree.nodes if n.type == "EMISSION")
        mix_links = [l for l in m.node_tree.links if l.to_node == em and l.to_socket.name == "Strength"]
        me.materials.append(m)
        o = bpy.data.objects.new(f"LightBeam_{i}", me); coll.objects.link(o)
        mid = (top + Vector((tx, ty, -8))) / 2
        o.location = mid
        o.rotation_euler = (-sun_dir).to_track_quat("Z", "Y").to_euler()
        # 光束呼吸：给物体的发光强度乘一个驱动的系数（用 Object Info 不方便，直接缩放 alpha 用 scale 不合适）
        fc = o.driver_add("color", 3)
        fc.driver.expression = f"0.55+0.45*pow(0.5+0.5*cos(2*pi*(frame/{FPB * 8:.4f}+{i * 0.25})),2)"
    # 让光束材质读取物体颜色的 alpha 作为呼吸系数
    for i in range(4):
        m = bpy.data.materials[f"LightBeam_{i}"]
        t = m.node_tree
        oi = t.nodes.new("ShaderNodeObjectInfo")
        em = next(n for n in t.nodes if n.type == "EMISSION")
        mix = next(n for n in t.nodes if n.type == "MIX_SHADER")
        mul = t.nodes.new("ShaderNodeMath"); mul.operation = "MULTIPLY"
        src = mix.inputs[0].links[0].from_socket
        t.links.new(src, mul.inputs[0]); t.links.new(oi.outputs["Alpha"], mul.inputs[1])
        t.links.new(mul.outputs[0], mix.inputs[0])
        mul2 = t.nodes.new("ShaderNodeMath"); mul2.operation = "MULTIPLY"
        s2 = em.inputs["Strength"].links[0].from_socket
        t.links.new(s2, mul2.inputs[0]); t.links.new(oi.outputs["Alpha"], mul2.inputs[1])
        t.links.new(mul2.outputs[0], em.inputs["Strength"])


def build_world(scene, gray, style="glow"):
    w = bpy.data.worlds.new("AbyssWorld")
    scene.world = w
    if w.node_tree is None:
        w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    if gray:
        bg.inputs["Color"].default_value = (0.05, 0.055, 0.06, 1); bg.inputs["Strength"].default_value = 1.0
        return
    # 向上看稍亮（海面透下来的光），向下看几乎全黑
    t = w.node_tree
    tc = t.nodes.new("ShaderNodeTexCoord")
    sep = t.nodes.new("ShaderNodeSeparateXYZ"); t.links.new(tc.outputs["Generated"], sep.inputs[0])
    nm = t.nodes.new("ShaderNodeVectorMath"); nm.operation = "NORMALIZE"
    t.links.new(tc.outputs["Generated"], nm.inputs[0])
    sep2 = t.nodes.new("ShaderNodeSeparateXYZ"); t.links.new(nm.outputs[0], sep2.inputs[0])
    ramp = t.nodes.new("ShaderNodeValToRGB")
    cr = ramp.color_ramp
    cr.elements[0].position = 0.45; cr.elements[0].color = (*COL["abyss"], 1)
    cr.elements[1].position = 1.0; cr.elements[1].color = (*COL["teal"], 1)
    mr = t.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = -1; mr.inputs["From Max"].default_value = 1
    t.links.new(sep2.outputs["Z"], mr.inputs["Value"]); t.links.new(mr.outputs["Result"], ramp.inputs["Fac"])
    t.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 1.4 if style == "glow" else 3.2


def build_water(coll, mats):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= 210; v.co.y *= 210; v.co.z = v.co.z * 90 + 10
    me = bpy.data.meshes.new("WaterVolume"); bm.to_mesh(me); bm.free()
    me.materials.append(mats.water())
    ob = bpy.data.objects.new("WaterVolume", me); coll.objects.link(ob)
    ob.display_type = "WIRE"
    return ob


# ======================================================================================
# P19 相机：主镜头 + 节奏化运镜（8 小节一次缓慢摆动，每 4 小节第 1 拍轻微推近）
# ======================================================================================
def build_camera(scene, coll):
    pivot = bpy.data.objects.new("CamPivot", None); coll.objects.link(pivot)
    target = bpy.data.objects.new("CamTarget", None); coll.objects.link(target)
    target.location = CAM_TGT
    cd = bpy.data.cameras.new("Camera")
    cd.lens = 24; cd.clip_start = 0.1; cd.clip_end = 400
    cd.dof.use_dof = True; cd.dof.focus_object = target; cd.dof.aperture_fstop = 5.6
    cam = bpy.data.objects.new("Camera", cd); coll.objects.link(cam)
    cam.parent = pivot
    cam.location = CAM_POS
    tc = cam.constraints.new("TRACK_TO"); tc.target = target; tc.track_axis = "TRACK_NEGATIVE_Z"; tc.up_axis = "UP_Y"
    scene.camera = cam
    drive(pivot, "rotation_euler", 2, f"radians(16)*sin(2*pi*frame/{FBAR * 8:.4f})")
    f4 = f"(frame/{FBAR * 4:.4f})"
    # 呼吸式推近：峰值落在每 4 小节的第 1 拍（cos 在 0 处最大），过程平滑没有跳变
    drive(cam, "location", 1, f"{CAM_POS[1]}+2.2*pow(0.5+0.5*cos(2*pi*{f4}),6)")
    drive(cam, "location", 2, f"{CAM_POS[2]}-0.6*pow(0.5+0.5*cos(2*pi*{f4}),6)")
    return cam


# ======================================================================================
# 后期（Blender 5.0 合成器）+ 插画风勾线（Freestyle）
# ======================================================================================
def build_compositor(scene, style):
    tree = bpy.data.node_groups.new("AbyssGrade", "CompositorNodeTree")
    tree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = tree
    N, L = tree.nodes, tree.links
    rl = N.new("CompositorNodeRLayers"); out = N.new("NodeGroupOutput")
    cur = rl.outputs["Image"]
    # 注意：不要在这里做 Posterize（色阶量化）。合成器拿到的是线性亮度，深海画面大多只有 0.02–0.1，
    # 量化会把它们全部压成黑色。插画风的「明暗分层」已经由材质里的 Toon BSDF 完成。
    g = N.new("CompositorNodeGlare")
    g.inputs["Type"].default_value = "Bloom"
    g.inputs["Threshold"].default_value = 0.9
    g.inputs["Strength"].default_value = 0.75 if style == "glow" else 0.4
    g.inputs["Size"].default_value = 0.7
    L.new(cur, g.inputs["Image"]); cur = g.outputs["Image"]
    if style == "glow":
        ld = N.new("CompositorNodeLensdist")
        ld.inputs["Dispersion"].default_value = 0.012
        L.new(cur, ld.inputs["Image"]); cur = ld.outputs["Image"]
    ell = N.new("CompositorNodeEllipseMask"); ell.inputs["Size"].default_value = (0.95, 0.85)
    bl = N.new("CompositorNodeBlur")
    try:
        bl.inputs["Size"].default_value = (260, 260)
    except TypeError:
        bl.inputs["Size"].default_value = 260
    L.new(ell.outputs["Mask"], bl.inputs["Image"])
    vb = N.new("ShaderNodeMix"); vb.data_type = "RGBA"
    vb.inputs["A"].default_value = (0.35, 0.38, 0.45, 1); vb.inputs["B"].default_value = (1, 1, 1, 1)
    L.new(bl.outputs["Image"], vb.inputs["Factor"])
    vm = N.new("ShaderNodeMix"); vm.data_type = "RGBA"; vm.blend_type = "MULTIPLY"
    vm.inputs["Factor"].default_value = 1.0
    L.new(cur, vm.inputs["A"]); L.new(vb.outputs["Result"], vm.inputs["B"])
    L.new(vm.outputs["Result"], out.inputs[0])


def setup_freestyle(scene, view_layer, ink):
    """插画风勾线：Freestyle 在渲染时沿轮廓、折痕画线（只在 illustration 风格开启）。"""
    scene.render.use_freestyle = True
    view_layer.use_freestyle = True
    scene.render.line_thickness_mode = "ABSOLUTE"
    scene.render.line_thickness = 1.2
    fs = view_layer.freestyle_settings
    fs.crease_angle = math.radians(120)
    ls = fs.linesets[0] if fs.linesets else fs.linesets.new("Lines")
    ls.select_by_visibility = True
    # 只给「实体」勾线：光束、水体、粒子、光带如果也画线，会出现穿过画面的长直线
    ls.select_by_collection = True
    ls.collection = ink
    ls.select_silhouette = True; ls.select_border = False; ls.select_crease = True
    if ls.linestyle is None:
        ls.linestyle = bpy.data.linestyles.new("InkLine")
    ls.linestyle.color = COL["ink"]
    ls.linestyle.thickness = 1.3
    ls.linestyle.alpha = 0.85


def configure_render(scene, o):
    r = scene.render
    res = o["resolution"] or ("960x540" if o["quality"] == "preview" else "1280x720")
    r.resolution_x, r.resolution_y = (int(v) for v in res.split("x"))
    r.resolution_percentage = 100
    r.engine = "CYCLES"
    c = scene.cycles
    c.samples = o["samples"] or (24 if o["quality"] == "preview" else 64)
    c.use_denoising = True
    c.max_bounces = 4
    c.transparent_max_bounces = 24
    c.volume_bounces = 0
    c.volume_step_rate = 3.0 if o["quality"] == "preview" else 1.5
    c.caustics_reflective = c.caustics_refractive = False
    scene.view_settings.view_transform = "AgX"
    for look in ("AgX - Medium High Contrast", "Medium High Contrast"):
        try:
            scene.view_settings.look = look; break
        except TypeError:
            pass
    scene.view_settings.exposure = 0.0
    r.image_settings.file_format = "PNG"


# ======================================================================================
# 主流程
# ======================================================================================
def build(o):
    global NOISE
    NOISE = ValueNoise(o["seed"])
    rng = random.Random(o["seed"])
    if bpy.app.background:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene; scene.name = "AbyssHeartbeat"
    else:
        scene = bpy.data.scenes.new("AbyssHeartbeat"); bpy.context.window.scene = scene
    scene.unit_settings.system = "METRIC"           # P01：米制、Z 向上
    scene.render.fps = FPS
    scene.frame_start, scene.frame_end = 1, FRAME_END
    gray = o["gray"]
    style = "illustration" if o["style"] == "illustration" and not gray else o["style"]
    mats = Mats(style, gray)

    C = {n: new_coll(scene, n) for n in ("Terrain", "Vortex", "Life", "FX", "Light")}   # P01 分组
    build_seabed(C["Terrain"], mats)
    _, ncol = build_columns(C["Terrain"], mats, rng)
    build_cliffs(C["Terrain"], mats, rng)
    _, protos = build_debris(C["Terrain"], mats, rng)
    build_crack_ring(C["Terrain"], mats, rng)
    _, nweed = build_seaweed(C["Life"], mats, rng)
    build_jellies(C["Life"], mats, rng)
    build_manta(C["Life"], mats)
    build_tidal_eye(C["Vortex"], mats)
    build_heartbeat_ring(C["Vortex"], mats)
    build_floating(C["FX"], mats, rng, protos)
    build_particles(C["FX"], mats, gray)
    build_light(scene, C["Light"], mats, gray, style)
    build_world(scene, gray, style)
    if not gray:
        build_water(C["FX"], mats)
        build_compositor(scene, style)
    if style == "illustration":
        ink = bpy.data.collections.new("Ink")
        scene.collection.children.link(ink)
        for name in ("Seabed", "CrackRing", "FarCliffs", "Manta", "SeabedDebris"):
            ink.objects.link(bpy.data.objects[name])
        setup_freestyle(scene, scene.view_layers[0], ink)
    build_camera(scene, C["Light"])
    configure_render(scene, o)
    print(f"[深海心跳] 岩柱 {ncol} 根，海草 {nweed} 株，风格 {style}{'（灰模）' if gray else ''}；"
          f"{BPM} BPM，循环 {LOOP_BARS} 小节 = {FRAME_END} 帧")
    return scene


def main():
    o = parse_args()
    scene = build(o)
    if o["save"]:
        bpy.ops.wm.save_as_mainfile(filepath=bpy.path.abspath(o["save"]))
    if o["render"]:
        scene.frame_set(o["frame"])
        scene.render.filepath = o["render"]
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
