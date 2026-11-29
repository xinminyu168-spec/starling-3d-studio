extends XScene
## 碎域：几何由原作生成代码导出（tools/export_shattered.mjs），星云天空 / 能量方块 / 发光颗粒移植自原作着色器

const DIR := "res://data/shattered"
var data: Dictionary
var blob: PackedByteArray
var meshes := {}
var layers := []  # [MultiMesh, 行数组]
var core_layers := []
var subject: Node3D
var t0 := 0.0
const DRIFT := 7.0


func build() -> void:
	title = "碎域"
	var loaded := XLib.load_scene(DIR)
	data = loaded[0]
	blob = loaded[1]
	var stone := StandardMaterial3D.new()
	stone.albedo_color = Color("#0d1424")
	stone.metallic = 0.45
	stone.roughness = 0.42
	var glow := StandardMaterial3D.new()
	glow.albedo_color = Color("#0d1424")
	glow.emission_enabled = true
	glow.emission = Color("#8fd8ff")
	glow.emission_energy_multiplier = 1.5
	var pink := StandardMaterial3D.new()
	pink.albedo_color = Color("#120a1a")
	pink.emission_enabled = true
	pink.emission = Color("#ff4aa8")
	pink.emission_energy_multiplier = 1.1
	meshes = XLib.build_all(data, blob, {"Stone": stone, "Glow": glow}, stone)
	for key in ["Ground", "GroundGlow", "Spikes"]:
		var mi := MeshInstance3D.new()
		mi.mesh = meshes[key]
		add_child(mi)
	XLib.trimesh_body(self, [[meshes["Ground"], Transform3D.IDENTITY], [meshes["GroundGlow"], Transform3D.IDENTITY]])

	# 悬浮碎石三层：大碎石、低空细碎石、少量自发光碎片；6 个碎片母体轮流使用
	for spec in [["big", stone], ["low", stone], ["pink", pink]]:
		var rows: Array = data.layers[spec[0]]
		for k in 6:
			var sub := rows.filter(func(r): return int(r[12]) == k)
			layers.append([_dyn_multimesh(meshes["Shard_%d" % k], sub.size(), self, spec[1]), sub])
	_subject()
	_points()
	_environment()
	_lights()
	cam_fov = 60.0
	cam_far = 2000.0
	fp_feet = Vector3(0.0, 5.0, 10.0)
	fp_yaw = 0.0
	fp_pitch = deg_to_rad(6.0)
	respawn_y = -15.0
	god_target = Vector3(0, 8, -55)
	god_yaw = deg_to_rad(24.0)
	god_pitch = deg_to_rad(-20.0)
	god_dist = 135.0
	god_max_dist = 500.0


func _dyn_multimesh(mesh: Mesh, n: int, parent: Node3D, mat: Material) -> MultiMesh:
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.mesh = mesh
	mm.instance_count = n
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.material_override = mat
	mmi.custom_aabb = AABB(Vector3(-300, -100, -300), Vector3(600, 300, 600))
	parent.add_child(mmi)
	return mm


func _euler_xyz(v: Vector3) -> Basis:
	## three.js Euler 'XYZ'：R = Rx · Ry · Rz
	return Basis(Vector3.RIGHT, v.x) * Basis(Vector3.UP, v.y) * Basis(Vector3(0, 0, 1), v.z)


func _subject() -> void:
	var s: Array = data.subject
	var size := float(data.size)
	subject = Node3D.new()
	subject.position = Vector3(s[0], s[1], s[2])
	add_child(subject)
	var tilt := Node3D.new()
	tilt.basis = _euler_xyz(Vector3(atan(1.0 / sqrt(2.0)), 0, PI / 4))
	subject.add_child(tilt)
	var shell := MeshInstance3D.new()
	var bm := BoxMesh.new()
	bm.size = Vector3.ONE * size
	shell.mesh = bm
	shell.material_override = XLib.sm("res://shaders/shattered/energy.gdshader")
	shell.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	tilt.add_child(shell)
	var inner := MeshInstance3D.new()
	var ib := BoxMesh.new()
	ib.size = Vector3.ONE * size * 0.74
	inner.mesh = ib
	var im := StandardMaterial3D.new()
	im.albedo_color = Color("#140f28")
	im.metallic = 0.918
	im.roughness = 0.05
	inner.material_override = im
	tilt.add_child(inner)
	# 立方体棱线
	var h := size * 1.004 * 0.5
	var c := [Vector3(-h, -h, -h), Vector3(h, -h, -h), Vector3(h, h, -h), Vector3(-h, h, -h),
		Vector3(-h, -h, h), Vector3(h, -h, h), Vector3(h, h, h), Vector3(-h, h, h)]
	var lines := PackedVector3Array()
	for e in [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]:
		lines.append(c[e[0]])
		lines.append(c[e[1]])
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = lines
	var lm := ArrayMesh.new()
	lm.add_surface_from_arrays(Mesh.PRIMITIVE_LINES, arr)
	var lmat := StandardMaterial3D.new()
	lmat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	lmat.albedo_color = Color("#bfe2ff")
	var edges := MeshInstance3D.new()
	edges.mesh = lm
	edges.material_override = lmat
	tilt.add_child(edges)
	# 碎裂发光内核：紫 / 品红 / 橙
	var rows: Array = data.core
	for k in 3:
		var m := StandardMaterial3D.new()
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		m.albedo_color = [Color("#9b6bff"), Color("#ff4aa8"), Color("#ff8a4a")][k] * 3.0
		var sub := rows.filter(func(r): return int(r[12]) == k)
		core_layers.append([_dyn_multimesh(meshes["Shard_%d" % k], sub.size(), tilt, m), sub])


func _point_cloud(info: Dictionary, mode: float, size_k: float, parent: Node3D) -> void:
	var n := int(info.count)
	var raw := XLib.f32(blob, info)
	var v := PackedVector3Array()
	v.resize(n)
	var c0 := PackedFloat32Array()
	c0.resize(n * 3)
	var c1 := PackedFloat32Array()
	c1.resize(n * 4)
	for i in n:
		var o := i * 8
		v[i] = Vector3(raw[o], raw[o + 1], raw[o + 2])
		c0[i * 3] = raw[o + 3]
		c0[i * 3 + 1] = raw[o + 4]
		c0[i * 3 + 2] = raw[o + 5]
		c1[i * 4] = raw[o + 6]
		c1[i * 4 + 1] = raw[o + 7]
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = v
	arr[Mesh.ARRAY_CUSTOM0] = c0
	arr[Mesh.ARRAY_CUSTOM1] = c1
	var am := ArrayMesh.new()
	am.add_surface_from_arrays(Mesh.PRIMITIVE_POINTS, arr, [], {},
		(Mesh.ARRAY_CUSTOM_RGB_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT) | (Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT))
	am.custom_aabb = AABB(Vector3(-300, -100, -300), Vector3(600, 300, 600))
	var mi := MeshInstance3D.new()
	mi.mesh = am
	mi.material_override = XLib.sm("res://shaders/shattered/points.gdshader", {"mode": mode, "size_k": size_k})
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(mi)


func _points() -> void:
	_point_cloud(data.sparks, 0.0, 1.0, self)
	var s: Array = data.subject
	var rt: Array = data.ring_tilt
	var ring := Node3D.new()
	ring.position = Vector3(s[0], s[1], s[2])
	ring.basis = _euler_xyz(Vector3(rt[0], rt[1], rt[2]))
	add_child(ring)
	_point_cloud(data.ring, 1.0, 1.35, ring)


func _environment() -> void:
	var env := Environment.new()
	var sky := Sky.new()
	var s: Array = data.subject
	sky.sky_material = XLib.sm("res://shaders/shattered/sky.gdshader", {"sub_dir": Vector3(s[0], s[1], s[2]).normalized()})
	sky.radiance_size = Sky.RADIANCE_SIZE_128
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("#6f8fd8")
	env.ambient_light_energy = 0.3
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = 1.0
	env.glow_enabled = true
	env.glow_intensity = 0.8
	env.glow_bloom = 0.05
	env.glow_hdr_threshold = 0.95
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	env.fog_enabled = true
	env.fog_light_color = Color("#0b1c3a")
	env.fog_density = 0.0055
	env.fog_sky_affect = 0.0
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)


func _lights() -> void:
	var L: Dictionary = data.lights
	var sun := DirectionalLight3D.new()
	sun.light_color = Color(L.sun[1])
	sun.light_energy = float(L.sun[2]) * 0.45
	add_child(sun)
	sun.look_at_from_position(Vector3(L.sun[0][0], L.sun[0][1], L.sun[0][2]), Vector3.ZERO, Vector3.UP)
	var strip := DirectionalLight3D.new()
	strip.light_color = Color(L.strip[2])
	strip.light_energy = float(L.strip[3]) * 0.45
	add_child(strip)
	strip.look_at_from_position(Vector3(L.strip[0][0], L.strip[0][1], L.strip[0][2]), Vector3(L.strip[1][0], L.strip[1][1], L.strip[1][2]), Vector3.UP)
	# three.js 物理光强（坎德拉）→ Godot 能量：按视觉对齐的经验系数
	for p in L.points:
		var o := OmniLight3D.new()
		o.position = Vector3(p[0][0], p[0][1], p[0][2])
		o.light_color = Color(p[1])
		o.light_energy = sqrt(float(p[2])) * 0.6
		o.omni_range = float(p[3]) * 1.3
		o.omni_attenuation = 1.2
		add_child(o)


func tick(dt: float, _cam: Camera3D) -> void:
	t0 += dt
	var t := t0
	for pair in layers:
		var mm: MultiMesh = pair[0]
		var rows: Array = pair[1]
		for i in rows.size():
			var o: Array = rows[i]
			var w: float = t * 0.3 + o[10] * 0.01
			var amp: float = DRIFT * o[11]
			var pos := Vector3(o[0] + sin(o[0] * 0.11 + w * 0.9 + sin(o[2] * 0.07 + w * 0.4)) * 0.5 * amp,
				o[1] + sin(o[1] * 0.13 + w * 0.7 + cos(o[0] * 0.05 - w * 0.3)) * 0.5 * amp * 0.6,
				o[2] + sin(o[2] * 0.09 + w * 0.8 + sin(o[1] * 0.06 + w * 0.5)) * 0.5 * amp)
			var b := Basis.from_euler(Vector3(o[3] + o[6] * t * 0.15, o[4] + o[7] * t * 0.15, o[5] + o[8] * t * 0.15)).scaled(Vector3.ONE * o[9])
			mm.set_instance_transform(i, Transform3D(b, pos))
	for pair in core_layers:
		var mm: MultiMesh = pair[0]
		var rows: Array = pair[1]
		for i in rows.size():
			var o: Array = rows[i]
			var pos := Vector3(o[0], o[1], o[2]) + Vector3(sin(t * 0.5 + o[10]), cos(t * 0.4 + o[10]), sin(t * 0.45 + o[10] * 2.0)) * 0.8
			var b := Basis.from_euler(Vector3(o[3] + o[6] * t * 0.6, o[4] + o[7] * t * 0.6, o[5] + o[8] * t * 0.6)).scaled(Vector3.ONE * o[9])
			mm.set_instance_transform(i, Transform3D(b, pos))
	subject.rotation.y = -t * deg_to_rad(7.0)
