"""程序化生成器：几何节点组（XK_*），全部作为资产标记，可在“添加修改器 > 几何节点”或资产浏览器中直接使用。

设计约定
  * 只引用少量基础资产（XK_Slab / XK_Rock_* / XK_Sword / XK_Pine / XK_Mote / XK_Petal），输出保持“实例”，不实化。
  * 动画用“场景时间（秒）”驱动，无关键帧、无驱动器，拷到任何工程都能动。
  * 环/阵类生成器以物体局部 +Z 为朝向轴（把物体转向镜头即可）。
  * 给实例写入 xk_var / xk_t 等属性，材质据此做逐实例变化。
"""
import math

from xk_nodes import new_group, sock

GEO, OBJ, COL, MAT = "NodeSocketGeometry", "NodeSocketObject", "NodeSocketCollection", "NodeSocketMaterial"
F, I, V, B = "NodeSocketFloat", "NodeSocketInt", "NodeSocketVector", "NodeSocketBool"
OUT = [("Geometry", GEO)]
TAU = 2 * math.pi


# ---------------------------------------------------------------------------
# 公共片段
# ---------------------------------------------------------------------------
def obj_geo(b, obj):
    n = b.n("GeometryNodeObjectInfo", {"As Instance": True}, transform_space="ORIGINAL")
    b.set(sock(n.inputs, "Object"), obj)
    return n.outputs["Geometry"]


def coll_geo(b, coll):
    n = b.n("GeometryNodeCollectionInfo", {"Separate Children": True, "Reset Children": True},
            transform_space="ORIGINAL")
    b.set(sock(n.inputs, "Collection"), coll)
    return n.outputs["Instances"]


def iop(b, points, inst, rotation=None, scale=None, pick=False, index=None, selection=None):
    n = b.n("GeometryNodeInstanceOnPoints", {"Pick Instance": pick})
    b.set(n.inputs["Points"], points)
    b.set(n.inputs["Instance"], inst)
    b.set(sock(n.inputs, "Instance Index"), index)
    b.set(sock(n.inputs, "Rotation"), rotation)
    b.set(sock(n.inputs, "Scale"), scale)
    b.set(sock(n.inputs, "Selection"), selection)
    return n.outputs[0]


def set_pos(b, geo, position=None, offset=None, selection=None):
    n = b.n("GeometryNodeSetPosition")
    b.set(n.inputs["Geometry"], geo)
    b.set(sock(n.inputs, "Position"), position)
    b.set(sock(n.inputs, "Offset"), offset)
    b.set(sock(n.inputs, "Selection"), selection)
    return n.outputs[0]


def rotate_rot(b, rot, by, space="LOCAL"):
    n = b.n("FunctionNodeRotateRotation", rotation_space=space)
    b.set(n.inputs[0], rot)
    b.set(n.inputs[1], by)
    return n.outputs[0]


def rotate_vec(b, vec, rot):
    n = b.n("FunctionNodeRotateVector")
    b.set(n.inputs[0], vec)
    b.set(n.inputs[1], rot)
    return n.outputs[0]


def bool_op(b, op, a, c=None):
    n = b.n("FunctionNodeBooleanMath", operation=op)
    b.set(n.inputs[0], a)
    if c is not None:
        b.set(n.inputs[1], c)
    return n.outputs[0]


def clear_mask(b, keep_clear_obj, radius, flat=False):
    """位于“避让对象”（曲线或网格）radius 范围内为真；未指定对象时为假。flat=True 时只算水平距离。"""
    info = b.n("GeometryNodeObjectInfo", transform_space="RELATIVE")
    b.set(sock(info.inputs, "Object"), keep_clear_obj)
    geo = info.outputs["Geometry"]
    c2m = b.n("GeometryNodeCurveToMesh")
    b.set(c2m.inputs["Curve"], geo)
    target = b.join(geo, c2m.outputs[0])
    prox = b.n("GeometryNodeProximity", target_element="EDGES")
    if flat:
        target = b.transform(target, scale=(1.0, 1.0, 0.0))
        x, y, _ = b.sep(b.pos())
        b.set(sock(prox.inputs, "Source Position"), b.xyz(x, y, 0))
    b.set(sock(prox.inputs, "Target"), target)
    near = b.math("LESS_THAN", prox.outputs["Distance"], radius)
    return bool_op(b, "AND", prox.outputs["Is Valid"], near)


def store_var(b, geo, seed, off=7):
    return b.store(geo, "xk_var", b.rnd("FLOAT", 0.0, 1.0, seed, off), "FLOAT", "INSTANCE")


# ---------------------------------------------------------------------------
# XK_Drift：4D 噪波漂浮（上篇 08 的可复用版）
# ---------------------------------------------------------------------------
def gn_drift():
    ng, b, i, o = new_group("XK_Drift", "GeometryNodeTree", [
        ("Geometry", GEO), ("幅度", F, 0.5, 0, 20, "漂浮位移幅度（米）"),
        ("速度", F, 1.0, 0, 20), ("种子", I, 0),
    ], OUT, "让实例随 4D 噪波缓慢漂浮（场景时间驱动）。")
    w = b.add(b.mul(b.time(), b.mul(i["速度"], 0.12)), b.mul(i["种子"], 1.37))
    nz = b.noise(b.vscale(b.pos(), 0.08), 1.0, 2.0, 0.5, w=w, out="Color")
    off = b.vscale(b.vmath("SUBTRACT", nz, (0.5, 0.5, 0.5)), b.mul(i["幅度"], 2.0))
    tr = b.n("GeometryNodeTranslateInstances")
    b.set(tr.inputs["Instances"], i["Geometry"])
    b.set(sock(tr.inputs, "Translation"), off)
    b.l(tr.outputs[0], o["Geometry"])
    return ng


# ---------------------------------------------------------------------------
# XK_Stairway：沿曲线生成登仙石阶（上篇 01–03）
# ---------------------------------------------------------------------------
def gn_stairway(A, C):
    ng, b, i, o = new_group("XK_Stairway", "GeometryNodeTree", [
        ("Geometry", GEO),
        ("石条", OBJ, A["slab"], None, None, "单块石条资产（默认 XK_Slab）"),
        ("碎石集合", COL, C["XK_Rocks"]),
        ("台阶宽度", F, 4.8, 0.5, 30), ("踏步深度", F, 0.9, 0.3, 4), ("每级抬升", F, 0.22, 0, 2),
        ("每级石条数", I, 3, 1, 12), ("残破起点", F, 0.62, 0, 1, "沿曲线 0–1，之后逐渐残破"),
        ("残破强度", F, 1.0, 0, 3), ("碎石量", F, 0.6, 0, 1), ("种子", I, 0),
    ], OUT, "把任意曲线变成石阶：每级由多块石条错缝拼成，远端渐次沉降、缺失、歪斜，并在两侧散落碎石。")
    seed = i["种子"]
    c2p = b.n("GeometryNodeCurveToPoints", mode="LENGTH")
    b.set(c2p.inputs["Curve"], i["Geometry"])
    b.set(sock(c2p.inputs, "Length"), i["踏步深度"])
    pts = c2p.outputs["Points"]
    size = b.n("GeometryNodeAttributeDomainSize", component="POINTCLOUD")
    b.set(size.inputs[0], pts)
    idx = b.index()
    t = b.math("DIVIDE", idx, b.math("MAXIMUM", b.sub(size.outputs["Point Count"], 1.0), 1.0))
    al = b.n("FunctionNodeAlignRotationToVector", axis="Y", pivot_axis="Z")
    b.set(sock(al.inputs, "Vector"), c2p.outputs["Tangent"])
    pts = b.store(pts, "xk_t", t)
    pts = b.store(pts, "xk_i", idx)
    pts = b.store(pts, "xk_yaw", al.outputs[0], "QUATERNION")
    pts = set_pos(b, pts, offset=b.xyz(0, 0, b.mul(idx, i["每级抬升"])))

    def broken():
        return b.mul(b.maprange(b.named("xk_t"), i["残破起点"], 1.0), i["残破强度"])

    yaw = b.named("xk_yaw", "QUATERNION")
    # 石条：每级 K 块，奇偶级错缝
    dup = b.n("GeometryNodeDuplicateElements", domain="POINT")
    b.set(dup.inputs["Geometry"], pts)
    b.set(sock(dup.inputs, "Amount"), i["每级石条数"])
    d = dup.outputs["Duplicate Index"]
    s = broken()
    w = b.math("DIVIDE", i["台阶宽度"], i["每级石条数"])
    stagger = b.mul(b.sub(b.math("MODULO", b.named("xk_i"), 2.0), 0.5), 0.35)
    lx = b.mul(b.add(b.add(d, 0.5), b.add(stagger, b.rnd("FLOAT", -0.08, 0.08, seed, 1))), w)
    lx = b.sub(lx, b.mul(i["台阶宽度"], 0.5))
    lx = b.mul(lx, b.add(1.0, b.mul(s, b.rnd("FLOAT", 0.0, 0.3, seed, 2))))
    lz = b.mul(b.mul(s, s), b.rnd("FLOAT", -1.8, 0.0, seed, 3))
    local = b.xyz(lx, b.rnd("FLOAT", -0.05, 0.05, seed, 4), lz)
    geo = set_pos(b, dup.outputs["Geometry"], offset=rotate_vec(b, local, yaw))
    geo = b.delete(geo, b.chance(b.mul(s, 0.42), seed, 5))
    tilt = b.euler(b.vscale(b.rnd("FLOAT_VECTOR", (-1, -1, -1), (1, 1, 1), seed, 6), b.add(0.015, b.mul(broken(), 0.4))))
    rot = rotate_rot(b, b.named("xk_yaw", "QUATERNION"), tilt)
    sc = b.xyz(b.mul(b.math("DIVIDE", w, 1.6), b.rnd("FLOAT", 0.94, 1.06, seed, 8)),
               b.mul(b.math("DIVIDE", i["踏步深度"], 0.85), b.rnd("FLOAT", 0.96, 1.08, seed, 9)),
               b.rnd("FLOAT", 0.85, 1.15, seed, 10))
    slabs = store_var(b, iop(b, geo, obj_geo(b, i["石条"]), rotation=rot, scale=sc), seed)

    # 碎石：两侧散落，越远越多、越低
    dd = b.n("GeometryNodeDuplicateElements", domain="POINT")
    b.set(dd.inputs["Geometry"], pts)
    b.set(sock(dd.inputs, "Amount"), 3)
    sd = broken()
    keep = b.chance(b.mul(i["碎石量"], b.add(0.12, b.mul(b.math("MINIMUM", sd, 1.0), 0.88))), seed, 12)
    geo2 = b.delete(dd.outputs["Geometry"], bool_op(b, "NOT", keep))
    side = b.math("SIGN", b.rnd("FLOAT", -1.0, 1.0, seed, 13))
    lx2 = b.mul(side, b.add(b.mul(i["台阶宽度"], 0.5), b.rnd("FLOAT", 0.1, 1.8, seed, 14)))
    lz2 = b.sub(b.rnd("FLOAT", -0.35, 0.1, seed, 15), b.mul(broken(), b.rnd("FLOAT", 0.0, 2.5, seed, 16)))
    geo2 = set_pos(b, geo2, offset=rotate_vec(b, b.xyz(lx2, b.rnd("FLOAT", -0.6, 0.6, seed, 17), lz2),
                                              b.named("xk_yaw", "QUATERNION")))
    rocks = iop(b, geo2, coll_geo(b, i["碎石集合"]), pick=True,
                index=b.rnd("INT", 0, 99, seed, 18),
                rotation=b.euler(b.rnd("FLOAT_VECTOR", (0, 0, 0), (TAU, TAU, TAU), seed, 19)),
                scale=b.mul(b.rnd("FLOAT", 0.15, 0.5, seed, 20), b.add(1.0, b.mul(broken(), 0.8))))
    rocks = store_var(b, rocks, seed, 21)
    b.l(b.join(slabs, rocks), o["Geometry"])
    return ng


# ---------------------------------------------------------------------------
# XK_KarstField：喀斯特峰林（上篇 03）
# ---------------------------------------------------------------------------
def gn_karst(C, M):
    ng, b, i, o = new_group("XK_KarstField", "GeometryNodeTree", [
        ("Geometry", GEO),
        ("间距", F, 16.0, 2, 200, "峰柱之间的最小距离（米）"),
        ("最低", F, 45.0, 1, 500), ("最高", F, 110.0, 1, 800),
        ("最细", F, 4.5, 0.5, 80), ("最粗", F, 9.0, 0.5, 120), ("下沉", F, 12.0, 0, 200),
        ("避让对象", OBJ, None, None, None, "曲线或网格：其附近不生成峰柱（给石阶/镜头留出通道）"),
        ("避让半径", F, 22.0, 0, 500),
        ("松树集合", COL, C["XK_Flora"]), ("松树密度", F, 0.035, 0, 2), ("松树尺寸", F, 1.0, 0.1, 10),
        ("材质", MAT, M["karst"]), ("种子", I, 0),
    ], OUT, "在平面区域内泊松分布张家界式孤峰：3 个程序变体 × 随机缩放旋转；顶面与台缘自动长出迎客松。")
    seed = i["种子"]
    variants = []
    for v in range(3):
        cyl = b.n("GeometryNodeMeshCylinder", {"Vertices": 40, "Side Segments": 60, "Fill Segments": 2,
                                                "Radius": 1.0, "Depth": 1.0}, fill_type="TRIANGLE_FAN")
        p = b.pos()
        x, y, z0 = b.sep(p)
        z = b.add(z0, 0.5)
        w = b.add(v * 3.7, b.mul(seed, 0.131))
        n1 = b.sub(b.noise(b.xyz(b.mul(x, 1.1), b.mul(y, 1.1), b.mul(z, 5.0)), 1.0, 4, 0.55, w=w), 0.5)
        n2 = b.sub(b.noise(b.xyz(b.mul(x, 4.0), b.mul(y, 4.0), b.mul(z, 2.5)), 1.0, 3, 0.5, w=w), 0.5)
        ledge = b.sub(b.math("DIVIDE", b.math("ROUND", b.mul(b.noise(b.xyz(0, 0, b.mul(z, 9.0)), 1.0, 1, 0.5, w=w), 4.0)), 4.0), 0.5)
        taper = b.add(b.sub(1.0, b.mul(b.math("POWER", z, 1.5), 0.3)), b.mul(b.math("POWER", b.sub(1.0, z), 8.0), 0.25))
        cap = b.sub(1.0, b.mul(b.maprange(z, 0.93, 1.0, interp="SMOOTHSTEP"), 0.45))
        rad = b.mul(b.mul(taper, cap), b.add(1.0, b.add(b.mul(n1, 0.62), b.add(b.mul(n2, 0.3), b.mul(ledge, 0.18)))))
        lean = b.mul(b.mul(z, z), (v - 1) * 0.35 + 0.1)  # 每个变体不同的倾斜
        geo = set_pos(b, cyl.outputs["Mesh"], position=b.xyz(b.add(b.mul(x, rad), lean), b.mul(y, rad), z))
        geo = b.store(geo, "xk_h", z)
        sm = b.n("GeometryNodeSetShadeSmooth")
        b.set(sm.inputs["Geometry"], geo)
        variants.append(b.set_material(sm.outputs[0], i["材质"]))
    g2i = b.n("GeometryNodeGeometryToInstance")
    for g in variants:
        b.l(g, g2i.inputs[0])

    dist = b.n("GeometryNodeDistributePointsOnFaces", distribute_method="POISSON")
    b.set(dist.inputs["Mesh"], i["Geometry"])
    b.set(sock(dist.inputs, "Distance Min"), i["间距"])
    b.set(sock(dist.inputs, "Density Max"), b.math("DIVIDE", 2.0, b.mul(i["间距"], i["间距"])))
    b.set(sock(dist.inputs, "Seed"), seed)
    pts = b.delete(dist.outputs["Points"],
                   clear_mask(b, i["避让对象"], b.mul(i["避让半径"], b.rnd("FLOAT", 0.85, 1.3, seed, 1)), flat=True))
    pts = set_pos(b, pts, offset=b.xyz(0, 0, b.mul(i["下沉"], b.rnd("FLOAT", -1.0, 0.0, seed, 2))))
    r = b.rnd("FLOAT", i["最细"], i["最粗"], seed, 3)
    pillars = iop(b, pts, g2i.outputs[0], pick=True, index=b.rnd("INT", 0, 99, seed, 4),
                  rotation=b.euler(b.xyz(0, 0, b.rnd("FLOAT", 0.0, TAU, seed, 5))),
                  scale=b.xyz(r, b.mul(r, b.rnd("FLOAT", 0.75, 1.25, seed, 6)), b.rnd("FLOAT", i["最低"], i["最高"], seed, 7)))
    pillars = store_var(b, pillars, seed, 8)

    real = b.n("GeometryNodeRealizeInstances")
    b.set(real.inputs[0], pillars)
    nrm_z = b.sep(b.n("GeometryNodeInputNormal").outputs[0])[2]
    on_top = bool_op(b, "AND", b.math("GREATER_THAN", nrm_z, 0.55), b.math("GREATER_THAN", b.named("xk_h"), 0.3))
    pd = b.n("GeometryNodeDistributePointsOnFaces", distribute_method="RANDOM")
    b.set(pd.inputs["Mesh"], real.outputs[0])
    b.set(sock(pd.inputs, "Selection"), on_top)
    b.set(sock(pd.inputs, "Density"), i["松树密度"])
    b.set(sock(pd.inputs, "Seed"), seed)
    al = b.n("FunctionNodeAlignRotationToVector", {"Factor": 0.35}, axis="Z")
    b.set(sock(al.inputs, "Vector"), pd.outputs["Normal"])
    prot = rotate_rot(b, al.outputs[0], b.euler(b.xyz(0, 0, b.rnd("FLOAT", 0.0, TAU, seed, 9))))
    pines = iop(b, pd.outputs["Points"], coll_geo(b, i["松树集合"]), pick=True,
                index=b.rnd("INT", 0, 99, seed, 10), rotation=prot,
                scale=b.mul(b.rnd("FLOAT", 0.6, 1.4, seed, 11), i["松树尺寸"]))
    pines = store_var(b, pines, seed, 12)
    b.l(b.join(pillars, pines), o["Geometry"])
    return ng


# ---------------------------------------------------------------------------
# XK_SwordRing：御剑环阵（上篇 06–07）
# ---------------------------------------------------------------------------
def gn_sword_ring(A, drift):
    ng, b, i, o = new_group("XK_SwordRing", "GeometryNodeTree", [
        ("Geometry", GEO), ("剑", OBJ, A["sword"]),
        ("内环半径", F, 11.5, 0, 500), ("内环数量", I, 28, 0, 1000),
        ("外环半径", F, 16.0, 0, 500), ("外环数量", I, 16, 0, 1000), ("外环后移", F, 4.0, -100, 100),
        ("最小缩放", F, 0.8, 0, 10), ("最大缩放", F, 1.25, 0, 10), ("微倾", F, 0.08, 0, 1),
        ("共振", F, 0.35, 0, 5, "剑鸣共振漂浮幅度"), ("转速", F, 6.0, -360, 360, "度/秒，内外环反向"),
        ("种子", I, 0),
    ], OUT, "百剑朝宗：双层圆环，剑尖精确指向阵心，随机缩放微倾，内外环反向缓转。环面法线 = 物体 +Z。")
    seed = i["种子"]
    sword = obj_geo(b, i["剑"])

    def ring(radius, count, off, back, direction):
        circ = b.n("GeometryNodeCurvePrimitiveCircle", {"Resolution": 64})
        b.set(sock(circ.inputs, "Radius"), radius)
        c2p = b.n("GeometryNodeCurveToPoints", mode="COUNT")
        b.set(c2p.inputs["Curve"], circ.outputs["Curve"])
        b.set(sock(c2p.inputs, "Count"), count)
        al = b.n("FunctionNodeAlignRotationToVector", axis="Z")
        b.set(sock(al.inputs, "Vector"), b.vscale(b.pos(), -1.0))
        neg = b.mul(i["微倾"], -1.0)
        jit = b.rnd("FLOAT_VECTOR", b.xyz(neg, neg, neg), b.xyz(i["微倾"], i["微倾"], i["微倾"]), seed, off)
        rot = rotate_rot(b, al.outputs[0], b.euler(jit))
        g = iop(b, c2p.outputs["Points"], sword, rotation=rot,
                scale=b.rnd("FLOAT", i["最小缩放"], i["最大缩放"], seed, off + 1))
        ang = b.mul(b.mul(b.time(), b.math("RADIANS", i["转速"])), direction)
        return b.transform(g, translation=b.xyz(0, 0, b.mul(back, -1.0)), rotation_euler=b.xyz(0, 0, ang))

    g = b.join(ring(i["内环半径"], i["内环数量"], 0, 0.0, 1.0),
               ring(i["外环半径"], i["外环数量"], 17, i["外环后移"], -0.6))
    g = store_var(b, g, seed, 40)
    dr = b.group(drift, {"Geometry": g, "幅度": i["共振"], "速度": 1.5, "种子": seed})
    b.l(dr.outputs[0], o["Geometry"])
    return ng


# ---------------------------------------------------------------------------
# XK_TaijiArray：三层青铜法环 + 八卦爻象 + 太极灵核（上篇 09）
# ---------------------------------------------------------------------------
def gn_taiji(M):
    ng, b, i, o = new_group("XK_TaijiArray", "GeometryNodeTree", [
        ("Geometry", GEO), ("外环半径", F, 6.8, 0.1, 500), ("环间比", F, 0.75, 0.3, 0.95),
        ("环宽", F, 0.7, 0.05, 20), ("环厚", F, 0.5, 0.02, 20), ("灵核半径", F, 2.4, 0, 200),
        ("转速", F, 14.0, -360, 360, "度/秒"), ("倾角", F, 12.0, -90, 90, "中/内环倾斜（度）"),
        ("八卦", B, True), ("青铜材质", MAT, M["bronze"]), ("灵核材质", MAT, M["jade"]),
        ("金饰材质", MAT, M["gold"]),
    ], OUT, "法阵主体：三层圆角青铜环（正反面程序篆纹）反向自转，外圈八卦爻象按先天八卦排列，中央太极青玉核。环面法线 = 物体 +Z。")
    R, W, T = i["外环半径"], i["环宽"], i["环厚"]
    t = b.time()
    spin = b.math("RADIANS", i["转速"])
    parts = []
    radius = R
    for k, (direction, tilt_k) in enumerate(((1.0, 0.0), (-1.6, 1.0), (2.3, -1.7))):
        if k:
            radius = b.mul(radius, i["环间比"])
        width = b.mul(W, 1.0 - 0.12 * k)
        circ = b.n("GeometryNodeCurvePrimitiveCircle", {"Resolution": 192})
        b.set(sock(circ.inputs, "Radius"), radius)
        quad = b.n("GeometryNodeCurvePrimitiveQuadrilateral", mode="RECTANGLE")
        b.set(sock(quad.inputs, "Width"), width)
        b.set(sock(quad.inputs, "Height"), T)
        fil = b.n("GeometryNodeFilletCurve", {"Count": 3, "Limit Radius": True})
        sock(fil.inputs, "Mode").default_value = "Poly"
        b.set(fil.inputs["Curve"], quad.outputs[0])
        b.set(sock(fil.inputs, "Radius"), b.mul(b.math("MINIMUM", width, T), 0.12))
        c2m = b.n("GeometryNodeCurveToMesh")
        b.set(c2m.inputs["Curve"], circ.outputs["Curve"])
        b.set(sock(c2m.inputs, "Profile Curve"), fil.outputs[0])
        x, y, z = b.sep(b.pos())
        across = b.add(b.math("DIVIDE", b.sub(b.vmath("LENGTH", b.xyz(x, y, 0)), radius), width), 0.5)
        geo = b.store(c2m.outputs[0], "xk_polar", b.xyz(b.math("ARCTAN2", y, x), across, b.math("DIVIDE", z, T)), "FLOAT_VECTOR")
        geo = b.store(geo, "xk_ring", float(k))
        sm = b.n("GeometryNodeSetShadeSmooth")
        b.set(sm.inputs["Geometry"], geo)
        geo = b.set_material(sm.outputs[0], i["青铜材质"])
        if k == 0:
            geo = b.join(geo, _bagua(b, R, W, T, i["八卦"], i["金饰材质"]))
        geo = b.transform(geo, rotation_euler=b.xyz(0, 0, b.mul(b.mul(t, spin), direction)))
        geo = b.transform(geo, rotation_euler=b.xyz(b.mul(b.math("RADIANS", i["倾角"]), tilt_k), 0, 0))
        parts.append(geo)
    core = b.n("GeometryNodeMeshUVSphere", {"Segments": 64, "Rings": 32})
    b.set(sock(core.inputs, "Radius"), i["灵核半径"])
    cg = b.store(core.outputs["Mesh"], "xk_local",
                 b.vscale(b.pos(), b.math("DIVIDE", 1.0, b.math("MAXIMUM", i["灵核半径"], 1e-4))), "FLOAT_VECTOR")
    sm = b.n("GeometryNodeSetShadeSmooth")
    b.set(sm.inputs["Geometry"], cg)
    cg = b.set_material(sm.outputs[0], i["灵核材质"])
    cg = b.transform(cg, rotation_euler=b.xyz(0, 0, b.mul(b.mul(t, spin), -0.25)))
    b.l(b.join(*parts, cg), o["Geometry"])
    return ng


def _bagua(b, R, W, T, show, mat):
    """先天八卦：乾兑离震巽坎艮坤，每卦三爻（阳爻整条，阴爻断开）。由索引运算生成，无外部资产。"""
    line = b.n("GeometryNodeMeshLine", {"Count": 48})
    pts = b.n("GeometryNodeMeshToPoints")
    b.set(pts.inputs["Mesh"], line.outputs[0])
    idx = b.index()
    k = b.math("FLOOR", b.math("DIVIDE", idx, 6.0))  # 卦序
    lvl = b.math("FLOOR", b.math("DIVIDE", b.math("MODULO", idx, 6.0), 2.0))  # 爻位
    seg = b.math("MODULO", idx, 2.0)
    code = b.sub(7.0, k)  # 乾(111) 在前
    bit = b.math("MODULO", b.math("FLOOR", b.math("DIVIDE", code, b.math("POWER", 2.0, lvl))), 2.0)
    drop = b.math("GREATER_THAN", b.mul(bit, seg), 0.5)
    hide = bool_op(b, "OR", drop, bool_op(b, "NOT", show))
    geo = b.delete(pts.outputs[0], hide)
    L = b.mul(W, 1.6)
    a = b.add(b.mul(k, math.pi / 4), math.pi / 2)
    rr = b.add(b.add(R, b.mul(W, 0.75)), b.mul(lvl, b.mul(W, 0.42)))
    off = b.mul(b.mul(b.sub(1.0, bit), b.sub(b.mul(seg, 2.0), 1.0)), b.mul(L, 0.29))
    ca, sa = b.math("COSINE", a), b.math("SINE", a)
    px = b.sub(b.mul(rr, ca), b.mul(off, sa))
    py = b.add(b.mul(rr, sa), b.mul(off, ca))
    geo = set_pos(b, geo, position=b.xyz(px, py, 0))
    cube = b.n("GeometryNodeMeshCube", {"Size": (1.0, 1.0, 1.0)})
    length = b.mul(L, b.add(0.42, b.mul(bit, 0.58)))
    bars = iop(b, geo, cube.outputs["Mesh"], rotation=b.euler(b.xyz(0, 0, b.add(a, math.pi / 2))),
               scale=b.xyz(length, b.mul(W, 0.24), b.mul(T, 0.5)))
    real = b.n("GeometryNodeRealizeInstances")
    b.set(real.inputs[0], bars)
    return b.set_material(real.outputs[0], mat)


# ---------------------------------------------------------------------------
# XK_SpiritSwirl：环绕灵流（下篇 10，粒子系统的实时可复用替代）
# ---------------------------------------------------------------------------
def gn_swirl(C):
    ng, b, i, o = new_group("XK_SpiritSwirl", "GeometryNodeTree", [
        ("Geometry", GEO), ("灵粒集合", COL, C["XK_Spirit"]), ("数量", I, 420, 0, 100000),
        ("环半径", F, 9.5, 0, 500), ("截面半径", F, 2.2, 0, 100), ("速度", F, 0.22, -10, 10, "弧度/秒"),
        ("最小尺寸", F, 0.5, 0, 20), ("最大尺寸", F, 1.3, 0, 20), ("种子", I, 0),
    ], OUT, "灵粒沿环面盘旋：解析公式驱动（无粒子缓存、无需烘焙），任何帧可直接求值。环面法线 = 物体 +Z。")
    seed = i["种子"]
    line = b.n("GeometryNodeMeshLine")
    b.set(sock(line.inputs, "Count"), i["数量"])
    pts = b.n("GeometryNodeMeshToPoints")
    b.set(pts.inputs["Mesh"], line.outputs[0])
    t = b.time()
    th0 = b.rnd("FLOAT", 0.0, TAU, seed, 1)
    phi = b.rnd("FLOAT", 0.0, TAU, seed, 2)
    rr = b.mul(b.math("SQRT", b.rnd("FLOAT", 0.0, 1.0, seed, 3)), i["截面半径"])
    th = b.add(th0, b.mul(t, b.mul(i["速度"], b.rnd("FLOAT", 0.5, 1.5, seed, 4))))
    big = b.add(i["环半径"], b.mul(rr, b.math("COSINE", phi)))
    bob = b.mul(b.math("SINE", b.add(b.mul(t, 1.3), b.mul(th0, 3.0))), 0.25)
    p = b.xyz(b.mul(big, b.math("COSINE", th)), b.mul(big, b.math("SINE", th)),
              b.add(b.mul(rr, b.math("SINE", phi)), bob))
    geo = set_pos(b, pts.outputs[0], position=p)
    g = iop(b, geo, coll_geo(b, i["灵粒集合"]), pick=True, index=b.rnd("INT", 0, 99, seed, 5),
            rotation=b.euler(b.rnd("FLOAT_VECTOR", (0, 0, 0), (TAU, TAU, TAU), seed, 6)),
            scale=b.rnd("FLOAT", i["最小尺寸"], i["最大尺寸"], seed, 7))
    b.l(store_var(b, g, seed, 8), o["Geometry"])
    return ng


# ---------------------------------------------------------------------------
# XK_FloatScatter：体积内悬浮散布（上篇 07–08、下篇 05/09）
# ---------------------------------------------------------------------------
def gn_scatter(C, drift):
    ng, b, i, o = new_group("XK_FloatScatter", "GeometryNodeTree", [
        ("Geometry", GEO), ("实例集合", COL, C["XK_Rocks"]), ("密度", F, 0.002, 0, 10, "每立方米点数"),
        ("最小尺寸", F, 0.2, 0, 50), ("最大尺寸", F, 0.9, 0, 50),
        ("避让对象", OBJ, None, None, None, "其附近不散布（镜头通道 / 主体）"), ("避让半径", F, 7.0, 0, 500),
        ("漂浮幅度", F, 1.0, 0, 50), ("漂浮速度", F, 1.0, 0, 20), ("翻滚", F, 0.12, 0, 5, "弧度/秒"),
        ("种子", I, 0),
    ], OUT, "在网格包围的体积内散布实例（碎石、灵粒、花瓣），带避让通道、缓慢翻滚与 4D 噪波漂浮。")
    seed = i["种子"]
    vol = b.n("GeometryNodeMeshToVolume", {"Voxel Amount": 48.0, "Interior Band Width": 0.5})
    b.set(vol.inputs["Mesh"], i["Geometry"])
    dist = b.n("GeometryNodeDistributePointsInVolume")
    b.set(dist.inputs["Volume"], vol.outputs[0])
    b.set(sock(dist.inputs, "Density"), i["密度"])
    b.set(sock(dist.inputs, "Seed"), seed)
    pts = b.delete(dist.outputs[0], clear_mask(b, i["避让对象"], i["避让半径"]))
    spin = b.vscale(b.rnd("FLOAT_VECTOR", (-1, -1, -1), (1, 1, 1), seed, 1), b.mul(b.time(), i["翻滚"]))
    rot = b.euler(b.vmath("ADD", b.rnd("FLOAT_VECTOR", (0, 0, 0), (TAU, TAU, TAU), seed, 2), spin))
    g = iop(b, pts, coll_geo(b, i["实例集合"]), pick=True, index=b.rnd("INT", 0, 99, seed, 3),
            rotation=rot, scale=b.rnd("FLOAT", i["最小尺寸"], i["最大尺寸"], seed, 4))
    g = store_var(b, g, seed, 5)
    dr = b.group(drift, {"Geometry": g, "幅度": i["漂浮幅度"], "速度": i["漂浮速度"], "种子": seed})
    b.l(dr.outputs[0], o["Geometry"])
    return ng


# ---------------------------------------------------------------------------
# XK_CloudSea：程序化云海（上篇 10 / 下篇 03，EEVEE 实时体积）
# ---------------------------------------------------------------------------
def gn_cloud(M):
    ng, b, i, o = new_group("XK_CloudSea", "GeometryNodeTree", [
        ("Geometry", GEO), ("覆盖率", F, 0.6, 0, 1), ("云团尺寸", F, 7.0, 0.5, 200),
        ("云层厚度", F, 6.0, 0, 200), ("体素", F, 0.9, 0.1, 20, "越小越细腻、越慢"),
        ("风", V, (0.8, 0.3, 0.0), None, None, "米/秒，云团在区域内循环漂移"),
        ("形态尺度", F, 0.015, 0.0005, 1), ("材质", MAT, M["cloud"]), ("种子", I, 0),
    ], OUT, "在平面区域上生成棉团状云海体积：噪波决定覆盖与高低起伏，风场驱动循环漂移。")
    seed = i["种子"]
    puff = i["云团尺寸"]
    dist = b.n("GeometryNodeDistributePointsOnFaces", distribute_method="POISSON")
    b.set(dist.inputs["Mesh"], i["Geometry"])
    b.set(sock(dist.inputs, "Distance Min"), b.mul(puff, 0.5))
    b.set(sock(dist.inputs, "Density Max"), b.math("DIVIDE", 4.0, b.mul(puff, puff)))
    b.set(sock(dist.inputs, "Seed"), seed)
    bb = b.n("GeometryNodeBoundBox")
    b.set(bb.inputs[0], i["Geometry"])
    lo, hi = b.sep(bb.outputs["Min"]), b.sep(bb.outputs["Max"])
    p = b.pos()
    x, y, z = b.sep(p)
    cov = b.noise(b.vscale(p, i["形态尺度"]), 1.0, 4, 0.55, w=b.mul(seed, 0.7))
    thr = b.sub(0.68, b.mul(i["覆盖率"], 0.36))
    pts = b.delete(dist.outputs["Points"], b.math("LESS_THAN", cov, thr))
    hf = b.maprange(b.sub(cov, thr), 0.0, 0.25)
    moved = b.vmath("ADD", p, b.vscale(i["风"], b.time()))
    mx, my, _ = b.sep(moved)
    nz = b.add(z, b.mul(b.mul(hf, i["云层厚度"]), b.rnd("FLOAT", 0.3, 1.0, seed, 1)))
    pts = set_pos(b, pts, position=b.xyz(b.math("WRAP", mx, hi[0], lo[0]), b.math("WRAP", my, hi[1], lo[1]), nz))
    radius = b.mul(b.mul(puff, b.rnd("FLOAT", 0.55, 1.25, seed, 2)), b.add(0.5, b.mul(hf, 0.8)))
    vol = b.n("GeometryNodePointsToVolume", {"Density": 1.0})
    sock(vol.inputs, "Resolution Mode").default_value = "Size"
    b.set(vol.inputs["Points"], pts)
    b.set(sock(vol.inputs, "Voxel Size"), i["体素"])
    b.set(sock(vol.inputs, "Radius"), radius)
    b.l(b.set_material(vol.outputs[0], i["材质"]), o["Geometry"])
    return ng


def build_generators(A, C, M):
    drift = gn_drift()
    return {
        "drift": drift,
        "stairway": gn_stairway(A, C),
        "karst": gn_karst(C, M),
        "sword_ring": gn_sword_ring(A, drift),
        "taiji": gn_taiji(M),
        "swirl": gn_swirl(C),
        "scatter": gn_scatter(C, drift),
        "cloud": gn_cloud(M),
    }
