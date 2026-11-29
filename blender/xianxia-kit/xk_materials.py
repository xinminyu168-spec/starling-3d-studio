"""材质：每种材质 = 一个可复用的着色器节点组（XK_SH_*）+ 一个使用它的材质（XK_*）。

全部 EEVEE 兼容（不用尖锐度 / 倒角节点）。逐实例变化读取几何节点写入的属性：
  xk_var  (实例) 0–1 随机，用于色相/明度微差
  xk_t    (实例) 沿石阶的进度，越远越旧（苔藓更多）
  xk_wear (网格) 顶点凸凹度：>0 棱角磨亮，<0 凹缝积苔
  xk_h    (网格) 峰柱归一化高度
  xk_polar / xk_local (网格) 法环极坐标、灵核局部坐标
"""
import math

import bpy

from xk_nodes import NT, new_group, sock, srgb

# ---- 调色板（审美方案：青绿山水 · 晨曦）----
PALETTE = {
    "stone_light": "#A3A69C", "stone_dark": "#4C5450", "moss": "#5B7F56",
    "rock_light": "#A3ABA2", "rock_dark": "#33403D", "rock_moss": "#46704F",
    "bronze": "#4A3A2A", "patina": "#4F8F82", "gold": "#E9B65F",
    "jade_light": "#BFF2E6", "jade_deep": "#2E8C7C", "jade_glow": "#7FDCCB",
    "steel": "#B8C9CC", "spine": "#DFFBF6",
    "needle": "#2F5A45", "bark": "#4A3B32",
    "cloud": "#EEF3F0", "petal": "#F6E4E8",
    "sky_zenith": "#1C3A5E", "sky_mid": "#5E97B8", "sky_horizon": "#F2B880", "sun": "#FFD9A8",
}

C = "NodeSocketColor"
F = "NodeSocketFloat"
S_OUT = [("Shader", "NodeSocketShader")]


def _attr(b, name, kind="GEOMETRY"):
    a = b.n("ShaderNodeAttribute", attribute_type=kind, attribute_name=name)
    return a.outputs


def _obj(b):
    return b.n("ShaderNodeTexCoord").outputs["Object"]


def _bump(b, height, strength, distance=0.1):
    bp = b.n("ShaderNodeBump", {"Strength": strength, "Distance": distance})
    b.set(sock(bp.inputs, "Height"), height)
    return bp.outputs[0]


def _principled(b, **kw):
    p = b.n("ShaderNodeBsdfPrincipled")
    names = {"base": "Base Color", "metal": "Metallic", "rough": "Roughness", "normal": "Normal",
             "ior": "IOR", "sss": "Subsurface Weight", "trans": "Transmission Weight",
             "em_color": "Emission Color", "em": "Emission Strength", "alpha": "Alpha", "coat": "Coat Weight"}
    for k, v in kw.items():
        b.set(sock(p.inputs, names[k]), srgb(v) if isinstance(v, str) else v)
    return p.outputs[0]


def sh_stone():
    ng, b, i, o = new_group("XK_SH_Stone", "ShaderNodeTree", [
        ("亮色", C, srgb(PALETTE["stone_light"])), ("暗色", C, srgb(PALETTE["stone_dark"])),
        ("苔色", C, srgb(PALETTE["moss"])), ("苔量", F, 0.55, 0, 1),
        ("湿润", F, 0.45, 0, 1), ("纹理尺度", F, 1.0, 0.1, 10),
    ], S_OUT, "青石：逐实例色差、棱角磨亮、凹缝与顶面积苔、晨露湿润。")
    p = _obj(b)
    ps = b.vscale(p, i["纹理尺度"])
    var = _attr(b, "xk_var", "INSTANCER")["Fac"]
    age = _attr(b, "xk_t", "INSTANCER")["Fac"]
    wear = _attr(b, "xk_wear")["Fac"]
    n1 = b.noise(ps, 2.2, 8, 0.62)
    base = b.mixc(n1, i["暗色"], i["亮色"])
    tint = b.mixc(var, "#9AA39C", "#C9C2B2")  # 冷暖微差
    base = b.mixc(0.35, base, tint, "MULTIPLY")
    base = b.mixc(b.maprange(var, 0, 1, 0.82, 1.12), (0, 0, 0, 1), base)  # 明度随机
    edge = b.maprange(wear, 0.15, 0.6)
    base = b.mixc(b.mul(edge, 0.45), base, "#B9C2BC")
    up = b.sep(b.n("ShaderNodeNewGeometry").outputs["Normal"])[2]
    # 踏面只薄薄一层；苔藓主要长在凹缝，并随“年代”（越往远端越旧）增多
    moss_mask = b.add(b.mul(b.maprange(up, 0.7, 1.0), 0.3), b.maprange(wear, -0.05, -0.4))
    moss_mask = b.mul(moss_mask, b.mul(i["苔量"], b.add(0.25, b.mul(age, 1.5))))
    breakup = b.maprange(b.noise(ps, 5.5, 6, 0.6), 0.42, 0.62)
    moss = b.math("MINIMUM", b.mul(moss_mask, breakup), 1.0)
    col = b.mixc(moss, base, i["苔色"])
    wet = b.mul(i["湿润"], b.maprange(b.noise(ps, 1.3, 3), 0.4, 0.65))
    rough = b.maprange(wet, 0, 1, 0.82, 0.22)
    rough = b.mixf(moss, rough, 0.9)
    vor = b.n("ShaderNodeTexVoronoi", {"Scale": 3.0})
    b.l(ps, vor.inputs["Vector"])
    h = b.add(b.mul(vor.outputs["Distance"], 0.6), b.mul(b.noise(ps, 18, 4), 0.4))
    b.l(
        _principled(b, base=col, rough=rough, normal=_bump(b, h, 0.35, 0.05)), o["Shader"])
    return ng


def sh_karst():
    ng, b, i, o = new_group("XK_SH_Karst", "ShaderNodeTree", [
        ("亮色", C, srgb(PALETTE["rock_light"])), ("暗色", C, srgb(PALETTE["rock_dark"])),
        ("苔色", C, srgb(PALETTE["rock_moss"])), ("苔量", F, 0.7, 0, 1),
        ("雨痕", F, 0.5, 0, 1),
    ], S_OUT, "喀斯特峰柱：竖向雨痕、横向层理、顶面与台缘积苔、底部潮暗。坐标为实例局部单位空间。")
    p = _obj(b)
    hgt = _attr(b, "xk_h")["Fac"]
    var = _attr(b, "xk_var", "INSTANCER")["Fac"]
    body = b.noise(b.vmath("MULTIPLY", p, (3, 3, 1.2)), 3.0, 8, 0.6, w=var)
    col = b.mixc(body, i["暗色"], i["亮色"])
    streak = b.noise(b.vmath("MULTIPLY", p, (22, 22, 0.8)), 1.0, 3, 0.5, w=var)
    col = b.mixc(b.mul(b.maprange(streak, 0.45, 0.75), i["雨痕"]), col, "#26302F")
    strata = b.noise(b.vmath("MULTIPLY", p, (0.5, 0.5, 30)), 1.0, 2, 0.5, w=var)
    col = b.mixc(b.mul(b.maprange(strata, 0.55, 0.7), 0.35), col, "#A6ACA2")
    up = b.sep(b.n("ShaderNodeNewGeometry").outputs["Normal"])[2]
    moss = b.mul(b.maprange(up, 0.35, 0.8), i["苔量"])
    moss = b.math("MINIMUM", b.add(moss, b.mul(b.maprange(hgt, 0.85, 1.0), 0.6)), 1.0)
    moss = b.mul(moss, b.maprange(b.noise(p, 9, 5, 0.6, w=var), 0.38, 0.6))
    col = b.mixc(moss, col, i["苔色"])
    col = b.mixc(b.maprange(hgt, 0.25, 0.0), col, "#1B2423")  # 底部潮暗
    h = b.add(body, b.mul(streak, 0.5))
    b.l(
        _principled(b, base=col, rough=0.88, normal=_bump(b, h, 0.5, 0.2)), o["Shader"])
    return ng


def sh_bronze():
    ng, b, i, o = new_group("XK_SH_Bronze", "ShaderNodeTree", [
        ("青铜", C, srgb(PALETTE["bronze"])), ("铜绿", C, srgb(PALETTE["patina"])),
        ("鎏金", C, srgb(PALETTE["gold"])), ("铜绿量", F, 0.35, 0, 1),
        ("铭文色", C, srgb(PALETTE["gold"])), ("铭文亮度", F, 6.0, 0, 50),
        ("铭文密度", F, 56.0, 4, 200),
    ], S_OUT, "古青铜法环：鎏金内外缘、铜绿斑、正反面程序化篆纹（读取 xk_polar，随环转动）。")
    pol = _attr(b, "xk_polar")["Vector"]
    ang, across, hz = b.sep(pol)
    ring = _attr(b, "xk_ring")["Fac"]
    u = b.add(b.math("DIVIDE", ang, 2 * math.pi), 0.5)
    cell_f = b.mul(u, i["铭文密度"])
    cell = b.math("FLOOR", cell_f)
    local_u = b.math("FRACT", cell_f)
    glyph_uv = b.xyz(b.mul(local_u, 1.0), b.mul(across, 1.2), 0)
    vo = b.n("ShaderNodeTexVoronoi", {"Scale": 3.2}, feature="DISTANCE_TO_EDGE", voronoi_dimensions="4D")
    b.l(glyph_uv, sock(vo.inputs, "Vector"))
    b.l(b.add(cell, b.mul(ring, 97.0)), sock(vo.inputs, "W"))
    stroke = b.math("LESS_THAN", vo.outputs["Distance"], 0.05)
    inside = b.mul(b.maprange(local_u, 0.1, 0.16), b.maprange(local_u, 0.9, 0.84))
    inside = b.mul(inside, b.mul(b.maprange(across, 0.18, 0.24), b.maprange(across, 0.82, 0.76)))
    front = b.maprange(b.math("ABSOLUTE", hz), 0.42, 0.48)
    rune = b.mul(b.mul(stroke, inside), front)
    rim = b.maprange(b.math("ABSOLUTE", b.sub(across, 0.5)), 0.4, 0.47)
    p = _obj(b)
    pat = b.mul(b.maprange(b.noise(p, 1.6, 6, 0.65), 0.5, 0.7), i["铜绿量"])
    pat = b.mul(pat, b.sub(1.0, rim))
    col = b.mixc(rim, i["青铜"], i["鎏金"])
    col = b.mixc(pat, col, i["铜绿"])
    col = b.mixc(rune, col, i["铭文色"])
    metal = b.sub(1.0, pat)
    rough = b.mixf(rim, b.maprange(b.noise(p, 14, 4), 0.3, 0.7, 0.32, 0.55), 0.18)
    rough = b.mixf(pat, rough, 0.75)
    em = b.mul(rune, i["铭文亮度"])
    h = b.sub(b.mul(b.noise(p, 30, 3), 0.3), b.mul(rune, 0.5))
    b.l(
        _principled(b, base=col, metal=metal, rough=rough, em_color=i["铭文色"], em=em,
                    normal=_bump(b, h, 0.25, 0.02)), o["Shader"])
    return ng


def sh_jade():
    ng, b, i, o = new_group("XK_SH_Jade", "ShaderNodeTree", [
        ("浅玉", C, srgb(PALETTE["jade_light"])), ("深玉", C, srgb(PALETTE["jade_deep"])),
        ("灵光色", C, srgb(PALETTE["jade_glow"])), ("灵光", F, 1.0, 0, 30),
        ("太极对比", F, 0.85, 0, 1),
    ], S_OUT, "青玉灵核：半透次表面 + 正面阴阳太极纹（读取 xk_local，随核转动）+ 边缘菲涅尔辉光。")
    loc = _attr(b, "xk_local")["Vector"]
    x, y, _ = b.sep(loc)

    def disc(cy, r):
        d = b.vmath("LENGTH", b.vmath("SUBTRACT", b.xyz(x, y, 0), (0, cy, 0)))
        return b.math("LESS_THAN", d, r)

    m = b.math("GREATER_THAN", x, 0.0)
    m = b.mul(m, b.sub(1.0, disc(0.5, 0.5)))
    m = b.math("MAXIMUM", m, disc(-0.5, 0.5))
    m = b.math("MAXIMUM", m, disc(0.5, 0.13))
    m = b.mul(m, b.sub(1.0, disc(-0.5, 0.13)))
    yang = b.mixf(i["太极对比"], 0.5, m)
    cloud = b.noise(loc, 2.5, 6, 0.6, distortion=1.2)
    col = b.mixc(yang, i["深玉"], i["浅玉"])
    col = b.mixc(b.mul(cloud, 0.25), col, "#FFFFFF")
    fres = b.n("ShaderNodeLayerWeight", {"Blend": 0.35}).outputs["Facing"]
    em = b.mul(i["灵光"], b.add(b.mul(yang, 0.7), b.mul(fres, 1.2)))
    b.l(
        _principled(b, base=col, rough=0.12, sss=0.6, trans=0.25, ior=1.62,
                    em_color=i["灵光色"], em=em), o["Shader"])
    return ng


def sh_steel():
    ng, b, i, o = new_group("XK_SH_SpiritSteel", "ShaderNodeTree", [
        ("剑身", C, srgb(PALETTE["steel"])), ("剑脊光", C, srgb(PALETTE["spine"])),
        ("剑脊亮度", F, 3.0, 0, 30),
    ], S_OUT, "寒铁剑身：高金属低粗糙，剑脊一线青白光（物体坐标 X≈0，剑尖朝 +Z）。")
    x, _, z = b.sep(_obj(b))
    spine = b.mul(b.maprange(b.math("ABSOLUTE", x), 0.004, 0.012, 1.0, 0.0), b.math("GREATER_THAN", z, -0.85))
    rough = b.maprange(b.noise(_obj(b), 40, 3), 0.3, 0.7, 0.12, 0.24)
    b.l(
        _principled(b, base=i["剑身"], metal=0.95, rough=rough, em_color=i["剑脊光"],
                    em=b.mul(spine, i["剑脊亮度"])), o["Shader"])
    return ng


def sh_foliage():
    ng, b, i, o = new_group("XK_SH_Foliage", "ShaderNodeTree", [
        ("针叶", C, srgb(PALETTE["needle"])), ("色差", F, 0.35, 0, 1),
    ], S_OUT, "松针：逐实例黄绿/青绿色差，背光透射。")
    var = _attr(b, "xk_var", "INSTANCER")["Fac"]
    rnd = b.n("ShaderNodeObjectInfo").outputs["Random"]
    v = b.mixf(0.5, var, rnd)
    col = b.mixc(b.mul(v, i["色差"]), i["针叶"], "#6E8A4A")
    col = b.mixc(b.mul(b.noise(_obj(b), 8, 3), 0.4), col, "#1E3A2E")
    b.l(_principled(b, base=col, rough=0.7, sss=0.15), o["Shader"])
    return ng


def material(name, group, values=None, slot_fn=None):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    for nd in list(nt.nodes):
        nt.nodes.remove(nd)
    b = NT(nt)
    out = b.n("ShaderNodeOutputMaterial")
    if group is not None:
        g = b.group(group, values)
        b.l(g.outputs[0], out.inputs["Surface"])
    if slot_fn:
        slot_fn(b, out)
    return mat


def build_materials():
    G = {k: f() for k, f in (("stone", sh_stone), ("karst", sh_karst), ("bronze", sh_bronze),
                             ("jade", sh_jade), ("steel", sh_steel), ("foliage", sh_foliage))}
    M = {
        "stone": material("XK_Bluestone", G["stone"]),
        "karst": material("XK_KarstRock", G["karst"]),
        "bronze": material("XK_AncientBronze", G["bronze"]),
        "jade": material("XK_JadeCore", G["jade"]),
        "steel": material("XK_SpiritSteel", G["steel"]),
        "needle": material("XK_PineNeedle", G["foliage"]),
    }

    def bark(b, out):
        n = b.noise(b.vmath("MULTIPLY", _obj(b), (20, 20, 2)), 2.0, 4)
        b.l(_principled(b, base=b.mixc(n, "#2C231D", PALETTE["bark"]), rough=0.85), out.inputs["Surface"])
    M["bark"] = material("XK_PineBark", None, slot_fn=bark)

    def gold(b, out):
        b.l(_principled(b, base=PALETTE["gold"], metal=1.0, rough=0.22, em_color=PALETTE["gold"], em=1.5),
            out.inputs["Surface"])
    M["gold"] = material("XK_GildedInlay", None, slot_fn=gold)

    def glow(b, out):
        rnd = b.n("ShaderNodeObjectInfo").outputs["Random"]
        col = b.mixc(b.math("GREATER_THAN", rnd, 0.55), "#FFD27A", PALETTE["jade_glow"])
        em = b.n("ShaderNodeEmission", {"Strength": 8.0})
        b.l(col, em.inputs["Color"])
        b.l(em.outputs[0], out.inputs["Surface"])
    M["glow"] = material("XK_SpiritGlow", None, slot_fn=glow)

    def petal(b, out):
        b.l(_principled(b, base=PALETTE["petal"], rough=0.45, sss=0.4, em_color="#FFE2EA", em=0.6),
            out.inputs["Surface"])
    M["petal"] = material("XK_Petal", None, slot_fn=petal)

    def cloud(b, out):
        dens_attr = b.n("ShaderNodeAttribute", attribute_type="GEOMETRY", attribute_name="density").outputs["Fac"]
        n = b.noise(_obj(b), 0.12, 6, 0.6)
        detail = b.maprange(n, 0.35, 0.65, 0.25, 1.0)
        dens = b.mul(b.mul(dens_attr, detail), 0.55)
        # 实时体积缺少多次散射：用随密度变化的微弱自发光补偿，避免逆光一侧发脏发黑
        v = b.n("ShaderNodeVolumePrincipled", {"Color": srgb(PALETTE["cloud"]), "Anisotropy": 0.45,
                                                "Emission Color": srgb("#DCE8E5")})
        b.l(dens, sock(v.inputs, "Density"))
        b.l(b.mul(dens, 0.35), sock(v.inputs, "Emission Strength"))
        sock(v.inputs, "Density Attribute").default_value = ""
        b.l(v.outputs[0], out.inputs["Volume"])
    M["cloud"] = material("XK_CloudVolume", None, slot_fn=cloud)
    return G, M


def build_world():
    """XK_SH_Sky：可调色渐变天空 + 太阳光晕；世界体积提供空气透视（EEVEE 实时）。"""
    V = "NodeSocketVector"
    ng, b, i, o = new_group("XK_SH_Sky", "ShaderNodeTree", [
        ("天顶", C, srgb(PALETTE["sky_zenith"])), ("中天", C, srgb(PALETTE["sky_mid"])),
        ("地平", C, srgb(PALETTE["sky_horizon"])), ("太阳色", C, srgb(PALETTE["sun"])),
        ("太阳方向", V, (-0.07, 0.97, 0.21)), ("光晕", F, 0.9, 0, 5), ("亮度", F, 0.85, 0, 10),
    ], [("Color", C)], "艺术可控天空：天顶→中天→地平三段渐变 + 太阳方向光晕。与 Sun 灯方向保持一致。")
    d = b.vmath("NORMALIZE", b.n("ShaderNodeTexCoord").outputs["Generated"])
    z = b.sep(d)[2]
    lower = b.mixc(b.maprange(z, -0.05, 0.12, 0, 1, interp="SMOOTHSTEP"), i["地平"], i["中天"])
    col = b.mixc(b.maprange(z, 0.1, 0.75, 0, 1, interp="SMOOTHSTEP"), lower, i["天顶"])
    col = b.mixc(b.maprange(z, -0.02, -0.4), col, "#9DB3B0")  # 地平线下为云海漫反色
    sd = b.vmath("NORMALIZE", i["太阳方向"])
    dot = b.vmath("DOT_PRODUCT", d, sd)
    halo = b.mul(b.math("POWER", b.math("MAXIMUM", dot, 0.0), 24.0), b.mul(i["光晕"], 0.9))
    wide = b.mul(b.math("POWER", b.math("MAXIMUM", dot, 0.0), 4.0), b.mul(i["光晕"], 0.35))
    disc = b.mul(b.math("GREATER_THAN", dot, 0.9994), 25.0)
    glow = b.add(b.add(halo, wide), disc)
    sun = b.vmath("SCALE", i["太阳色"], scale=glow)
    col = b.vmath("ADD", col, sun)
    b.l(b.vmath("SCALE", col, scale=i["亮度"]), o["Color"])

    world = bpy.data.worlds.new("XK_World_Dawn")
    nt = world.node_tree
    for nd in list(nt.nodes):
        nt.nodes.remove(nd)
    w = NT(nt)
    out = w.n("ShaderNodeOutputWorld")
    sky = w.group(ng)
    bg = w.n("ShaderNodeBackground", {"Strength": 1.0})
    w.l(sky.outputs[0], bg.inputs["Color"])
    w.l(bg.outputs[0], out.inputs["Surface"])
    # 注意：EEVEE 中世界体积被视为无限远，会吞掉天空；空气透视改用有限的雾盒（XK_AirHaze）。
    return ng, world


def build_haze():
    """XK_AirHaze：空气透视雾盒材质，贴在包住场景的立方体上；越高越淡。"""
    mat = bpy.data.materials.new("XK_AirHaze")
    nt = mat.node_tree
    for nd in list(nt.nodes):
        nt.nodes.remove(nd)
    b = NT(nt)
    out = b.n("ShaderNodeOutputMaterial")
    z = b.sep(b.n("ShaderNodeTexCoord").outputs["Generated"])[2]
    dens = b.mul(b.maprange(z, 0.0, 0.7, 1.0, 0.15), 0.00035)
    v = b.n("ShaderNodeVolumePrincipled", {"Color": srgb("#C8DCE0"), "Anisotropy": 0.5})
    b.l(dens, sock(v.inputs, "Density"))
    b.l(v.outputs[0], out.inputs["Volume"])
    return mat
