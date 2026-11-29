"""节点图构建小工具（几何节点 / 着色器节点通用）。"""
import bpy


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


def srgb(hex_str, alpha=1.0):
    h = hex_str.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, alpha)


def _is_socket(v):
    return isinstance(v, bpy.types.NodeSocket)


class NT:
    """n() 建节点，l() 连线；math/vmath/rnd 等返回输出接口，常量与接口可混用。"""

    def __init__(self, tree):
        self.t = tree
        self.k = 0

    # -- 基础 --
    def n(self, kind, inputs=None, **props):
        node = self.t.nodes.new(kind)
        for k, v in props.items():
            setattr(node, k, v)
        for k, v in (inputs or {}).items():
            self.set(sock(node.inputs, k), v)
        node.location = ((self.k % 12) * 220, -(self.k // 12) * 260)
        self.k += 1
        return node

    def l(self, a, b):
        self.t.links.new(a, b)

    def set(self, target, v):
        if v is None:
            return
        if _is_socket(v):
            self.l(v, target)
        else:
            target.default_value = v

    def group(self, tree, inputs=None):
        node = self.n("GeometryNodeGroup" if tree.bl_idname == "GeometryNodeTree" else "ShaderNodeGroup")
        node.node_tree = tree
        for k, v in (inputs or {}).items():
            self.set(sock(node.inputs, k), v)
        return node

    # -- 数学 --
    def math(self, op, a, b=None, c=None, clamp=False):
        m = self.n("ShaderNodeMath", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b, c)):
            self.set(m.inputs[i], v)
        return m.outputs[0]

    def add(self, a, b):
        return self.math("ADD", a, b)

    def sub(self, a, b):
        return self.math("SUBTRACT", a, b)

    def mul(self, a, b):
        return self.math("MULTIPLY", a, b)

    def madd(self, a, b, c):
        return self.math("MULTIPLY_ADD", a, b, c)

    def vmath(self, op, a, b=None, scale=None):
        m = self.n("ShaderNodeVectorMath", operation=op)
        self.set(m.inputs[0], a)
        if b is not None:
            self.set(m.inputs[1], b)
        if scale is not None:
            self.set(sock(m.inputs, "Scale"), scale)
        return m.outputs["Value"] if op in ("DOT_PRODUCT", "LENGTH", "DISTANCE") else m.outputs["Vector"]

    def vscale(self, v, s):
        return self.vmath("SCALE", v, scale=s)

    def xyz(self, x=0.0, y=0.0, z=0.0):
        c = self.n("ShaderNodeCombineXYZ")
        for i, v in enumerate((x, y, z)):
            self.set(c.inputs[i], v)
        return c.outputs[0]

    def sep(self, v):
        s = self.n("ShaderNodeSeparateXYZ")
        self.set(s.inputs[0], v)
        return s.outputs

    def maprange(self, v, a, b, c=0.0, d=1.0, clamp=True, interp="LINEAR"):
        m = self.n("ShaderNodeMapRange", interpolation_type=interp, clamp=clamp)
        for k, val in (("Value", v), ("From Min", a), ("From Max", b), ("To Min", c), ("To Max", d)):
            self.set(sock(m.inputs, k), val)
        return m.outputs[0]

    def ramp(self, fac, stops, interp="LINEAR"):
        r = self.n("ShaderNodeValToRGB")
        cr = r.color_ramp
        cr.interpolation = interp
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for el, (pos, col) in zip(cr.elements, stops):
            el.position = pos
            el.color = srgb(col) if isinstance(col, str) else col
        self.set(r.inputs[0], fac)
        return r.outputs["Color"]

    def mixc(self, fac, a, b, blend="MIX"):
        m = self.n("ShaderNodeMix", data_type="RGBA", blend_type=blend)
        self.set(sock(m.inputs, "Factor_Float"), fac)
        self.set(sock(m.inputs, "A_Color"), srgb(a) if isinstance(a, str) else a)
        self.set(sock(m.inputs, "B_Color"), srgb(b) if isinstance(b, str) else b)
        return sock(m.outputs, "Result_Color")

    def mixf(self, fac, a, b):
        m = self.n("ShaderNodeMix", data_type="FLOAT")
        self.set(sock(m.inputs, "Factor_Float"), fac)
        self.set(sock(m.inputs, "A_Float"), a)
        self.set(sock(m.inputs, "B_Float"), b)
        return sock(m.outputs, "Result_Float")

    def noise(self, vec, scale, detail=2.0, rough=0.5, w=None, distortion=0.0, out="Factor"):
        nz = self.n("ShaderNodeTexNoise", noise_dimensions="4D" if w is not None else "3D")
        self.set(sock(nz.inputs, "Vector"), vec)
        self.set(sock(nz.inputs, "Scale"), scale)
        self.set(sock(nz.inputs, "Detail"), detail)
        self.set(sock(nz.inputs, "Roughness"), rough)
        self.set(sock(nz.inputs, "Distortion"), distortion)
        if w is not None:
            self.set(sock(nz.inputs, "W"), w)
        return nz.outputs[0] if out == "Factor" else nz.outputs[1]

    # -- 几何节点专用 --
    def rnd(self, dtype, lo, hi, seed, off=0, ident=None):
        r = self.n("FunctionNodeRandomValue", data_type=dtype)
        i_lo, i_hi, i_out = {"FLOAT_VECTOR": (0, 1, 0), "FLOAT": (2, 3, 1), "INT": (4, 5, 2)}[dtype]
        self.set(r.inputs[i_lo], lo)
        self.set(r.inputs[i_hi], hi)
        self.set(sock(r.inputs, "Seed"), self.add(seed, off) if off else seed)
        if ident is not None:
            self.set(sock(r.inputs, "ID"), ident)
        return r.outputs[i_out]

    def chance(self, prob, seed, off=0):
        r = self.n("FunctionNodeRandomValue", data_type="BOOLEAN")
        self.set(sock(r.inputs, "Probability"), prob)
        self.set(sock(r.inputs, "Seed"), self.add(seed, off) if off else seed)
        return r.outputs[3]

    def time(self):
        return self.n("GeometryNodeInputSceneTime").outputs["Seconds"]

    def pos(self):
        return self.n("GeometryNodeInputPosition").outputs[0]

    def index(self):
        return self.n("GeometryNodeInputIndex").outputs[0]

    def named(self, name, dtype="FLOAT"):
        a = self.n("GeometryNodeInputNamedAttribute", data_type=dtype)
        sock(a.inputs, "Name").default_value = name
        return a.outputs["Attribute"]

    def store(self, geo, name, value, dtype="FLOAT", domain="POINT"):
        s = self.n("GeometryNodeStoreNamedAttribute", data_type=dtype, domain=domain)
        self.set(s.inputs["Geometry"], geo)
        sock(s.inputs, "Name").default_value = name
        self.set(sock(s.inputs, "Value"), value)
        return s.outputs[0]

    def euler(self, v):
        e = self.n("FunctionNodeEulerToRotation")
        self.set(e.inputs[0], v)
        return e.outputs[0]

    def transform(self, geo, translation=None, rotation_euler=None, scale=None):
        t = self.n("GeometryNodeTransform")
        self.set(t.inputs["Geometry"], geo)
        self.set(sock(t.inputs, "Translation"), translation)
        if rotation_euler is not None:
            self.set(sock(t.inputs, "Rotation"), self.euler(rotation_euler) if _is_socket(rotation_euler) else rotation_euler)
        self.set(sock(t.inputs, "Scale"), scale)
        return t.outputs[0]

    def delete(self, geo, selection, domain="POINT"):
        d = self.n("GeometryNodeDeleteGeometry", domain=domain)
        self.set(d.inputs["Geometry"], geo)
        self.set(d.inputs["Selection"], selection)
        return d.outputs[0]

    def join(self, *geos):
        j = self.n("GeometryNodeJoinGeometry")
        for g in reversed(geos):
            self.l(g, j.inputs[0])
        return j.outputs[0]

    def set_material(self, geo, mat):
        m = self.n("GeometryNodeSetMaterial")
        self.set(m.inputs["Geometry"], geo)
        self.set(sock(m.inputs, "Material"), mat)
        return m.outputs[0]


def new_group(name, kind, inputs, outputs, description=""):
    """inputs/outputs: [(名称, 接口类型, 默认值, 最小, 最大, 说明)]。返回 (树, 构建器, 组输入, 组输出)。"""
    ng = bpy.data.node_groups.new(name, kind)
    ng.description = description
    for spec in inputs:
        _add_socket(ng, "INPUT", *spec)
    for spec in outputs:
        _add_socket(ng, "OUTPUT", *spec)
    b = NT(ng)
    gi = b.n("NodeGroupInput")
    go = b.n("NodeGroupOutput")
    return ng, b, gi.outputs, go.inputs


def _add_socket(ng, io, name, stype, default=None, lo=None, hi=None, desc=""):
    s = ng.interface.new_socket(name, in_out=io, socket_type=stype)
    if default is not None and hasattr(s, "default_value"):
        s.default_value = default
    if lo is not None and hasattr(s, "min_value"):
        s.min_value = lo
    if hi is not None and hasattr(s, "max_value"):
        s.max_value = hi
    if desc:
        s.description = desc
    return s


def set_modifier_input(mod, name, value):
    for item in mod.node_group.interface.items_tree:
        if getattr(item, "in_out", None) == "INPUT" and item.name == name:
            mod[item.identifier] = value
            return
    raise KeyError(name)
