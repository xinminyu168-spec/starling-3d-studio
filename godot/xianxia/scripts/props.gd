class_name XProps
## 内置物品与建筑库：全部用基础几何体程序化拼成（不占安装包体积），单位米，原点在底面中心。
## 配色取自技能 v1.3 的审美规则：低饱和石、木、瓦为主，朱红和铜金只做点缀。

const LIB := [
	["platform", "平台"], ["stairs", "台阶"], ["bridge", "木桥"], ["wall", "石墙"], ["column", "石柱"],
	["pavilion", "亭子"], ["cottage", "小屋"], ["pagoda", "宝塔"], ["gate", "牌坊"],
	["stone_lantern", "石灯"], ["lantern", "灯笼"], ["tree", "树"], ["pine", "松树"], ["rock", "岩石"],
	["crate", "木箱"], ["bench", "长椅"], ["light_orb", "光源"],
]

const C_STONE := Color(0.56, 0.54, 0.5)
const C_STONE_D := Color(0.4, 0.39, 0.37)
const C_WOOD := Color(0.42, 0.29, 0.2)
const C_WOOD_L := Color(0.6, 0.45, 0.3)
const C_ROOF := Color(0.23, 0.25, 0.28)
const C_RED := Color(0.62, 0.23, 0.18)
const C_GOLD := Color(0.72, 0.53, 0.23)
const C_LEAF := Color(0.3, 0.42, 0.23)
const C_PINE := Color(0.2, 0.32, 0.22)
const C_WALL := Color(0.86, 0.83, 0.76)


static func title_of(id: String) -> String:
	for e in LIB:
		if e[0] == id:
			return e[1]
	return id


static func build(id: String) -> Node3D:
	var r := Node3D.new()
	r.name = id
	match id:
		"platform":
			_box(r, Vector3(4, 0.3, 4), Vector3(0, 0.15, 0), C_STONE)
		"stairs":
			for i in 6:
				_box(r, Vector3(2, 0.2 * (i + 1), 0.35), Vector3(0, 0.1 * (i + 1), -0.35 * i), C_STONE)
		"bridge":
			_box(r, Vector3(1.6, 0.12, 8), Vector3(0, 0.06, 0), C_WOOD_L)
			for s in [-1, 1]:
				_box(r, Vector3(0.08, 0.08, 8), Vector3(0.75 * s, 0.9, 0), C_WOOD)
				for k in 5:
					_box(r, Vector3(0.1, 0.9, 0.1), Vector3(0.75 * s, 0.45, -3.8 + k * 1.9), C_WOOD)
		"wall":
			_box(r, Vector3(4, 2.4, 0.4), Vector3(0, 1.2, 0), C_WALL)
			_box(r, Vector3(4.3, 0.18, 0.7), Vector3(0, 2.49, 0), C_ROOF)
		"column":
			_cyl(r, 0.3, 0.3, 3.6, Vector3(0, 1.8, 0), C_STONE, 16)
			_box(r, Vector3(0.8, 0.2, 0.8), Vector3(0, 0.1, 0), C_STONE_D)
			_box(r, Vector3(0.8, 0.2, 0.8), Vector3(0, 3.7, 0), C_STONE_D)
		"pavilion":
			_box(r, Vector3(4.4, 0.4, 4.4), Vector3(0, 0.2, 0), C_STONE)
			for x in [-1.7, 1.7]:
				for z in [-1.7, 1.7]:
					_cyl(r, 0.13, 0.13, 2.8, Vector3(x, 1.8, z), C_RED, 10)
			_box(r, Vector3(4, 0.2, 4), Vector3(0, 3.25, 0), C_WOOD)
			_roof(r, 3.4, 1.6, Vector3(0, 3.35, 0), C_ROOF)
			_cyl(r, 0.0, 0.12, 0.6, Vector3(0, 5.2, 0), C_GOLD, 8)
		"cottage":
			_box(r, Vector3(4, 2.6, 3), Vector3(0, 1.3, 0), C_WALL)
			var roof := _mesh(PrismMesh.new(), C_ROOF)
			roof.position = Vector3(0, 3.4, 0)
			roof.rotation.y = PI / 2
			(roof.mesh as PrismMesh).size = Vector3(3.6, 1.6, 4.6)
			r.add_child(roof)
			_box(r, Vector3(0.9, 1.8, 0.1), Vector3(0, 0.9, 1.52), C_WOOD)
			_box(r, Vector3(0.7, 0.6, 0.1), Vector3(1.2, 1.6, 1.52), C_ROOF)
		"pagoda":
			var y := 0.0
			for i in 5:
				var w := 3.2 - i * 0.45
				_box(r, Vector3(w, 1.5, w), Vector3(0, y + 0.75, 0), C_WALL if i % 2 == 0 else C_WOOD_L)
				_roof(r, w * 0.8 + 0.6, 0.6, Vector3(0, y + 1.5, 0), C_ROOF)
				y += 2.0
			_cyl(r, 0.04, 0.1, 1.4, Vector3(0, y + 0.6, 0), C_GOLD, 8)
		"gate":
			for x in [-2.0, 2.0]:
				_cyl(r, 0.2, 0.2, 4.2, Vector3(x, 2.1, 0), C_RED, 12)
				_box(r, Vector3(0.7, 0.5, 0.7), Vector3(x, 0.25, 0), C_STONE)
			_box(r, Vector3(5.2, 0.32, 0.4), Vector3(0, 3.6, 0), C_RED)
			_box(r, Vector3(6.0, 0.28, 0.7), Vector3(0, 4.35, 0), C_ROOF)
			_box(r, Vector3(1.2, 0.5, 0.06), Vector3(0, 3.95, 0.2), C_GOLD)
		"stone_lantern":
			_box(r, Vector3(0.7, 0.2, 0.7), Vector3(0, 0.1, 0), C_STONE)
			_cyl(r, 0.12, 0.15, 1.0, Vector3(0, 0.7, 0), C_STONE, 8)
			_box(r, Vector3(0.55, 0.45, 0.55), Vector3(0, 1.42, 0), C_STONE_D)
			_glow(r, Vector3(0.4, 0.3, 0.4), Vector3(0, 1.42, 0), Color(1.0, 0.72, 0.4), 1.4)
			_roof(r, 0.55, 0.35, Vector3(0, 1.65, 0), C_STONE)
		"lantern":
			_cyl(r, 0.02, 0.02, 1.8, Vector3(0, 0.9, 0), C_WOOD, 6)
			var s := _mesh(SphereMesh.new(), C_RED)
			(s.mesh as SphereMesh).radius = 0.3
			(s.mesh as SphereMesh).height = 0.7
			s.position = Vector3(0, 2.05, 0)
			var m: StandardMaterial3D = s.material_override
			m.emission_enabled = true
			m.emission = Color(1.0, 0.45, 0.25)
			m.emission_energy_multiplier = 1.6
			r.add_child(s)
			_light(r, Vector3(0, 2.05, 0), Color(1.0, 0.55, 0.3), 1.2, 7.0)
		"tree":
			_cyl(r, 0.14, 0.22, 2.4, Vector3(0, 1.2, 0), C_WOOD, 8)
			for p in [Vector3(0, 3.0, 0), Vector3(0.6, 2.6, 0.3), Vector3(-0.5, 2.7, -0.3)]:
				var b := _mesh(SphereMesh.new(), C_LEAF)
				(b.mesh as SphereMesh).radius = 1.1
				(b.mesh as SphereMesh).height = 1.9
				(b.mesh as SphereMesh).radial_segments = 12
				(b.mesh as SphereMesh).rings = 6
				b.position = p
				r.add_child(b)
		"pine":
			_cyl(r, 0.1, 0.16, 1.4, Vector3(0, 0.7, 0), C_WOOD, 8)
			for i in 4:
				_cyl(r, 0.0, 1.4 - i * 0.28, 1.4, Vector3(0, 1.4 + i * 0.75, 0), C_PINE, 9)
		"rock":
			var k := _mesh(SphereMesh.new(), C_STONE_D)
			(k.mesh as SphereMesh).radius = 1.0
			(k.mesh as SphereMesh).height = 1.4
			(k.mesh as SphereMesh).radial_segments = 7
			(k.mesh as SphereMesh).rings = 4
			k.position = Vector3(0, 0.45, 0)
			k.scale = Vector3(1.3, 1.0, 0.9)
			k.rotation.y = 0.6
			r.add_child(k)
		"crate":
			_box(r, Vector3(1, 1, 1), Vector3(0, 0.5, 0), C_WOOD_L)
			for z in [-0.51, 0.51]:
				_box(r, Vector3(1.02, 0.12, 0.02), Vector3(0, 0.5, z), C_WOOD)
		"bench":
			_box(r, Vector3(1.8, 0.08, 0.45), Vector3(0, 0.45, 0), C_WOOD_L)
			for x in [-0.75, 0.75]:
				_box(r, Vector3(0.1, 0.45, 0.4), Vector3(x, 0.22, 0), C_STONE_D)
		"light_orb":
			var o := _mesh(SphereMesh.new(), Color(1, 0.9, 0.7))
			(o.mesh as SphereMesh).radius = 0.18
			(o.mesh as SphereMesh).height = 0.36
			o.position = Vector3(0, 1.5, 0)
			var om: StandardMaterial3D = o.material_override
			om.emission_enabled = true
			om.emission = Color(1, 0.85, 0.6)
			om.emission_energy_multiplier = 4.0
			r.add_child(o)
			_light(r, Vector3(0, 1.5, 0), Color(1, 0.85, 0.6), 2.0, 10.0)
	var k := 0
	for c in r.get_children():   # 部件命名，导出到 Blender 里好认
		c.name = "%s_%d" % [id, k]
		k += 1
	return r


static func _mat(c: Color) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = 0.82
	return m


static func _mesh(mesh: PrimitiveMesh, c: Color) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.mesh = mesh
	mi.material_override = _mat(c)
	return mi


static func _box(r: Node3D, size: Vector3, pos: Vector3, c: Color) -> void:
	var mi := _mesh(BoxMesh.new(), c)
	(mi.mesh as BoxMesh).size = size
	mi.position = pos
	r.add_child(mi)


static func _cyl(r: Node3D, top: float, bottom: float, h: float, pos: Vector3, c: Color, seg: int) -> void:
	var mi := _mesh(CylinderMesh.new(), c)
	var cm: CylinderMesh = mi.mesh
	cm.top_radius = top
	cm.bottom_radius = bottom
	cm.height = h
	cm.radial_segments = seg
	cm.rings = 1
	mi.position = pos
	r.add_child(mi)


## 四坡屋顶：四棱锥，转 45° 让边对齐墙面
static func _roof(r: Node3D, half: float, h: float, base: Vector3, c: Color) -> void:
	var mi := _mesh(CylinderMesh.new(), c)
	var cm: CylinderMesh = mi.mesh
	cm.top_radius = 0.0
	cm.bottom_radius = half * 1.414
	cm.height = h
	cm.radial_segments = 4
	cm.rings = 1
	mi.position = base + Vector3(0, h * 0.5, 0)
	mi.rotation.y = PI / 4
	r.add_child(mi)


static func _glow(r: Node3D, size: Vector3, pos: Vector3, c: Color, energy: float) -> void:
	var mi := _mesh(BoxMesh.new(), c)
	(mi.mesh as BoxMesh).size = size
	mi.position = pos
	var m: StandardMaterial3D = mi.material_override
	m.emission_enabled = true
	m.emission = c
	m.emission_energy_multiplier = energy * 2.0
	r.add_child(mi)
	_light(r, pos, c, energy, 6.0)


static func _light(r: Node3D, pos: Vector3, c: Color, energy: float, rng: float) -> void:
	var l := OmniLight3D.new()
	l.position = pos
	l.light_color = c
	l.light_energy = energy
	l.omni_range = rng
	l.shadow_enabled = false
	r.add_child(l)
