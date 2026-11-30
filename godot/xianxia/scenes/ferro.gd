extends XScene
## 磁暴之域（液态金属）：静态参数由原作生成代码导出（tools/export_ferro.mjs，种子 20261130），动态全部按原作同一套公式每帧计算。
## 与原作的对应：
## · 统一场函数：GDScript 版（本文件）和着色器版（shaders/ferro/field.gdshaderinc）同一套公式。
## · 尖峰高度图：原作用 MAX 混合把 2662 个尖峰核函数画进全局 + 细节两张图；这里在离屏视口里用深度测试取最大值，结果相同。
## · 液柱与液团：原作是 Marching Cubes 等值面；这里对同一个隐式场在代理盒里光线步进，形状相同、边缘更圆滑。
## · 影棚 HDR：天空着色器，光源只出现在反射里（AT_CUBEMAP_PASS），背景是暗色渐变。
## · 微粒：GPUParticles3D，同一个流场，固定 60 fps 步进。

const DIR := "res://data/ferro"
var data: Dictionary
var blob: PackedByteArray
var cfg: Dictionary
var mags := []          # 每个：{x,y,z,m,base,eps,spikeH,mound,period,phase,finger}
var finger := {}
var gain := 1.0
var pulse := 0
var corr := Vector4.ZERO
var corr_w := 4.5
const K := 50.0
var t := 0.0
var field_mats := []
var liquid_near: MeshInstance3D
var liquid_far: MeshInstance3D
var maps := {}
var hd_bounds := Vector4.ZERO
var hg_bounds := Vector4.ZERO
var blobs := []
var drop_mm := []
var chain_mm: MultiMesh
var chain_frame := 0
var lines_mesh: ImmediateMesh
var lines_mi: MeshInstance3D
var motes: GPUParticles3D
var key_light: DirectionalLight3D
var hi := true
var magnet_on := false
var dragging := false
var spikes := PackedFloat32Array()
var detail_center := Vector2(1e9, 0)


func build() -> void:
	title = "磁暴之域"
	var loaded := XLib.load_scene(DIR)
	data = loaded[0]
	blob = loaded[1]
	cfg = data.config
	for m in cfg.magnets:
		mags.append({"x": m.pos[0], "y": m.pos[1], "z": m.pos[2], "m": m.m, "base": m.m, "eps": m.eps, "spikeH": m.spikeH, "mound": m.mound,
			"period": m.period, "phase": m.phase, "finger": false})
	var f: Dictionary = cfg.finger
	finger = {"x": 0.0, "y": f.depth, "z": 0.0, "m": 0.0, "base": f.m, "eps": f.eps, "spikeH": f.spikeH, "mound": f.mound, "finger": true, "target": 0.0, "vel": 0.0}
	mags.append(finger)
	corr = Vector4(cfg.corridor.from[0], cfg.corridor.from[1], cfg.corridor.to[0], cfg.corridor.to[1])
	corr_w = float(cfg.corridor.width)
	spikes = XLib.f32(blob, data.spikes)
	_spike_maps()
	_liquid()
	_objects()
	_environment()
	_motes()
	_field_update(0.0, 1.0 / 60.0)
	cam_fov = float(cfg.camera.fov)
	cam_near = 0.05
	cam_far = 420.0
	eye = 1.65
	walk_speed = 4.0
	analytic_ground = true
	fly_ceiling = 60.0
	respawn_y = -10.0
	var P: Array = cfg.camera.presets
	fp_feet = Vector3(P[3].position[0], 0.0, P[3].position[2])
	var to := Vector3(P[3].target[0], 0, P[3].target[2]) - fp_feet
	fp_yaw = atan2(-to.x, -to.z)
	fp_pitch = deg_to_rad(-6.0)
	god_target = Vector3(P[0].target[0], P[0].target[1], P[0].target[2])
	var d := Vector3(P[0].position[0], P[0].position[1], P[0].position[2]) - god_target
	god_dist = d.length()
	god_yaw = atan2(d.x, d.z)
	god_pitch = -asin(d.y / god_dist)
	god_max_dist = 90.0
	actions = [["磁铁：关", _toggle_magnet], ["脉冲：关", _toggle_pulse], ["场线：关", _toggle_lines]]


# ---------------------------------------------------------------- 统一场函数（与 field.js 相同）
func _dipole(px: float, py: float, pz: float, m: Dictionary) -> Vector3:
	var rx: float = px - m.x
	var ry: float = py - m.y
	var rz: float = pz - m.z
	var r2 := rx * rx + ry * ry + rz * rz
	var e: float = m.eps
	var inv := 1.0 / pow(r2 + e * e, 1.5)
	var r := sqrt(r2)
	if r < 1e-6:
		r = 1e-6
	var nx := rx / r
	var ny := ry / r
	var nz := rz / r
	var mn: float = m.m * ny
	return Vector3(3.0 * mn * nx, 3.0 * mn * ny - m.m, 3.0 * mn * nz) * inv


func field_b(p: Vector3) -> Vector3:
	var b := Vector3.ZERO
	for m in mags:
		if m.m > 1e-4:
			b += _dipole(p.x, p.y, p.z, m)
	return b


static func _sat(s: float) -> float:
	return s / (s + 0.6)


func _corridor(x: float, z: float) -> float:
	var a := Vector2(corr.x, corr.y)
	var dv := Vector2(corr.z, corr.w) - a
	var tt := clampf((Vector2(x, z) - a).dot(dv) / dv.dot(dv), 0.0, 1.0)
	return smoothstep(corr_w * 0.55, corr_w * 1.15, Vector2(x, z).distance_to(a + dv * tt))


func spike_height(x: float, z: float) -> float:
	var h := 0.0
	var cm := _corridor(x, z)
	for m in mags:
		if m.m > 1e-4:
			h = maxf(h, m.spikeH * _sat(_dipole(x, 0, z, m).length() * K * 4.0) * (1.0 if m.finger else cm))
	return h


func mound(x: float, z: float) -> float:
	var h := 0.0
	var cm := lerpf(0.35, 1.0, _corridor(x, z))
	for m in mags:
		if m.m > 1e-4:
			var s := _sat(_dipole(x, 0, z, m).length() * K * 3.0)
			h += m.mound * s * s * (1.0 if m.finger else cm)
	return h


func _field_update(tt: float, dt: float) -> void:
	for m in mags:
		if m.finger:
			continue
		var breathe: float = 0.78 + 0.22 * sin(TAU * tt / m.period + m.phase)
		var pl := 1.0
		if pulse:
			pl = 0.65 + 0.55 * pow(0.5 + 0.5 * sin(TAU * tt / 2.2 + m.phase), 6.0)
		m.m = m.base * breathe * pl * gain
	var w: float = cfg.finger.omega
	var z: float = cfg.finger.zeta
	var h := minf(dt, 1.0 / 30.0)
	for s in 4:
		var a: float = w * w * (finger.target - finger.m) - 2.0 * z * w * finger.vel
		finger.vel += a * h / 4.0
		finger.m += finger.vel * h / 4.0
	finger.m = maxf(0.0, finger.m)
	var mv := []
	var mp := []
	for m in mags:
		mv.append(Vector4(m.x, m.y, m.z, m.m))
		mp.append(Vector4(m.eps, m.spikeH, m.mound, 1.0 if m.finger else 0.0))
	for mat in field_mats:
		mat.set_shader_parameter("mags", mv)
		mat.set_shader_parameter("magp", mp)


func _fmat(path: String, params := {}) -> ShaderMaterial:
	var base := {"corr": corr, "corr_w": corr_w, "field_k": K}
	base.merge(params, true)
	var m := XLib.sm(path, base)
	field_mats.append(m)
	return m


# ---------------------------------------------------------------- 尖峰高度图
func _disc_mesh(rings: int, segs: int) -> ArrayMesh:
	var v := PackedVector3Array()
	var idx := PackedInt32Array()
	v.append(Vector3.ZERO)
	for i in range(1, rings + 1):
		var d := pow(float(i) / rings, 1.3)
		for s in segs:
			var a := TAU * s / segs
			v.append(Vector3(cos(a) * d, d, sin(a) * d))
	for s in segs:
		idx.append_array([0, 1 + s, 1 + (s + 1) % segs])
	for i in range(1, rings):
		var a0 := 1 + (i - 1) * segs
		var a1 := 1 + i * segs
		for s in segs:
			var s1 := (s + 1) % segs
			idx.append_array([a0 + s, a1 + s, a1 + s1, a0 + s, a1 + s1, a0 + s1])
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = v
	arr[Mesh.ARRAY_INDEX] = idx
	var am := ArrayMesh.new()
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	return am


func _map_viewport(size: int, disc: ArrayMesh, count: int) -> Dictionary:
	var vp := SubViewport.new()
	vp.size = Vector2i(size, size)
	vp.own_world_3d = true
	vp.use_hdr_2d = true
	vp.transparent_bg = false
	vp.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	vp.msaa_3d = Viewport.MSAA_DISABLED
	var we := WorldEnvironment.new()
	var e := Environment.new()
	e.background_mode = Environment.BG_COLOR
	e.background_color = Color(0, 0, 0)
	e.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	we.environment = e
	vp.add_child(we)
	var c := Camera3D.new()
	c.projection = Camera3D.PROJECTION_ORTHOGONAL
	c.near = 0.1
	c.far = 200.0
	c.rotation = Vector3(-PI / 2, 0, 0)  # 俯视：相机上方 = 世界 −z，贴图第 0 行 = z 最小
	vp.add_child(c)
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_custom_data = true
	mm.mesh = disc
	mm.instance_count = count
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.material_override = _fmat("res://shaders/ferro/spikemap.gdshader")
	mmi.custom_aabb = AABB(Vector3(-200, -1, -200), Vector3(400, 20, 400))
	vp.add_child(mmi)
	add_child(vp)
	return {"vp": vp, "cam": c, "mm": mm}


func _spike_maps() -> void:
	var n := int(data.spikes.n)
	var H: float = cfg.world.half + 4.0
	hg_bounds = Vector4(-H, -H, 2 * H, 2 * H)
	maps.global = _map_viewport(1024, _disc_mesh(7, 14), n)
	var mm: MultiMesh = maps.global.mm
	for i in n:
		mm.set_instance_custom_data(i, Color(spikes[i * 4], spikes[i * 4 + 1], spikes[i * 4 + 2], spikes[i * 4 + 3]))
	var gc: Camera3D = maps.global.cam
	gc.size = 2 * H
	gc.position = Vector3(0, 100, 0)
	maps.detail = _map_viewport(1024, _disc_mesh(10, 20), n)
	maps.detail.mm.visible_instance_count = 0
	(maps.detail.cam as Camera3D).size = 22.0


## 细节图跟着注视点走（按纹素对齐，移动时尖峰不「游动」），只放细节区附近的尖峰
func _update_detail(focus: Vector3) -> void:
	var span := 22.0
	var tx := span / 1024.0 * 4.0
	var x0 := roundf((focus.x - span / 2) / tx) * tx
	var z0 := roundf((focus.z - span / 2) / tx) * tx
	hd_bounds = Vector4(x0, z0, span, span)
	(maps.detail.cam as Camera3D).position = Vector3(x0 + span / 2, 100, z0 + span / 2)
	var c := Vector2(x0, z0)
	if c.distance_to(detail_center) > 2.0:
		detail_center = c
		var mm: MultiMesh = maps.detail.mm
		var k := 0
		for i in int(data.spikes.n):
			var sx := spikes[i * 4]
			var sz := spikes[i * 4 + 1]
			var r := spikes[i * 4 + 2]
			if sx + r > x0 - 1 and sx - r < x0 + span + 1 and sz + r > z0 - 1 and sz - r < z0 + span + 1:
				mm.set_instance_custom_data(k, Color(sx, sz, r, spikes[i * 4 + 3]))
				k += 1
		mm.visible_instance_count = k
	for mat in [liquid_near.material_override, liquid_far.material_override]:
		mat.set_shader_parameter("u_hd", hd_bounds)
	liquid_near.position = Vector3(x0, 0, z0)


# ---------------------------------------------------------------- 液面
func _liquid() -> void:
	var common := {"t_hg": maps.global.vp.get_texture(), "t_hd": maps.detail.vp.get_texture(), "u_hg": hg_bounds}
	var mn := _fmat("res://shaders/ferro/liquid.gdshader", common.merged({"near_mesh": 1.0, "drop": 0.0}))
	var mf := _fmat("res://shaders/ferro/liquid.gdshader", common.merged({"near_mesh": 0.0, "drop": 0.03}))
	liquid_near = MeshInstance3D.new()
	liquid_near.mesh = _near_plane(288)
	liquid_near.material_override = mn
	liquid_near.custom_aabb = AABB(Vector3(-2, -2, -2), Vector3(26, 20, 26))
	add_child(liquid_near)
	# 远处网格：中心密、外围稀，一直铺到 220 m 外和雾融在一起（原作 liquidMeshes）
	var pm := PlaneMesh.new()
	pm.size = Vector2(1, 1)
	pm.subdivide_width = 159
	pm.subdivide_depth = 159
	var arr := pm.get_mesh_arrays()
	var v: PackedVector3Array = arr[Mesh.ARRAY_VERTEX]
	for i in v.size():
		var u := v[i].x * 2.0
		var w := v[i].z * 2.0
		v[i] = Vector3(signf(u) * pow(absf(u), 1.8) * 220.0, 0.0, signf(w) * pow(absf(w), 1.8) * 220.0)
	arr[Mesh.ARRAY_VERTEX] = v
	var am := ArrayMesh.new()
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	liquid_far = MeshInstance3D.new()
	liquid_far.mesh = am
	liquid_far.material_override = mf
	liquid_far.custom_aabb = AABB(Vector3(-230, -2, -230), Vector3(460, 20, 460))
	add_child(liquid_far)


func _near_plane(seg: int) -> ArrayMesh:
	var pm := PlaneMesh.new()
	pm.size = Vector2(22, 22)
	pm.subdivide_width = seg - 1
	pm.subdivide_depth = seg - 1
	pm.center_offset = Vector3(11, 0, 11)  # 原点在细节区左上角，每帧移动到 hd_bounds.xy
	var am := ArrayMesh.new()
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, pm.get_mesh_arrays())
	return am


# ---------------------------------------------------------------- 液团、液滴、颗粒链、薄片、场线
func _objects() -> void:
	var black := XLib.sm("res://shaders/ferro/metal.gdshader", {"kind": 1})
	var silver := XLib.sm("res://shaders/ferro/metal.gdshader", {"kind": 0, "rough": 0.12})
	var bead := XLib.sm("res://shaders/ferro/metal.gdshader", {"kind": 0, "rough": 0.18})
	var flake := XLib.sm("res://shaders/ferro/metal.gdshader", {"kind": 2})
	var fmeshes := XLib.build_all({"meshes": data.meshes}, blob, {}, flake) if false else {}
	for key in data.meshes:
		fmeshes[key] = XLib.build_mesh_g(data.meshes[key], blob, {"Flake": flake}, flake)
	for key in data.instances:
		XLib.multimesh_buf(fmeshes[key], data.instances[key], blob, self)
	# 液团：每个磁源一个代理盒
	for i in data.blobs.size():
		var b: Dictionary = data.blobs[i]
		var mi := MeshInstance3D.new()
		var bm := BoxMesh.new()
		bm.size = Vector3(2, 2, 2)
		mi.mesh = bm
		mi.material_override = XLib.sm("res://shaders/ferro/blob.gdshader")
		mi.scale = Vector3(b.w / 2.0, b.h / 2.0, b.w / 2.0)
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(mi)
		blobs.append({"mi": mi, "w": b.w, "h": b.h, "balls": b.balls, "mag": mags[i], "built": false})
	# 液滴：银 / 黑两组
	var sm := SphereMesh.new()
	sm.radius = 1.0
	sm.height = 2.0
	sm.radial_segments = 12
	sm.rings = 6
	for k in 2:
		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.mesh = sm.duplicate()
		(mm.mesh as SphereMesh).material = silver if k == 0 else black
		mm.instance_count = data.drops.size()
		mm.visible_instance_count = 0
		var mmi := MultiMeshInstance3D.new()
		mmi.multimesh = mm
		mmi.custom_aabb = AABB(Vector3(-60, -2, -60), Vector3(120, 30, 120))
		add_child(mmi)
		drop_mm.append(mm)
	# 颗粒链
	var bs := SphereMesh.new()
	bs.radius = 1.0
	bs.height = 2.0
	bs.radial_segments = 6
	bs.rings = 3
	bs.material = bead
	chain_mm = MultiMesh.new()
	chain_mm.transform_format = MultiMesh.TRANSFORM_3D
	chain_mm.mesh = bs
	chain_mm.instance_count = data.chains.size() * int(cfg.chains.beads)
	chain_mm.visible_instance_count = 0
	var cmi := MultiMeshInstance3D.new()
	cmi.multimesh = chain_mm
	cmi.custom_aabb = AABB(Vector3(-60, -2, -60), Vector3(120, 30, 120))
	add_child(cmi)
	# 场线
	lines_mesh = ImmediateMesh.new()
	lines_mi = MeshInstance3D.new()
	lines_mi.mesh = lines_mesh
	var lm := StandardMaterial3D.new()
	lm.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	lm.albedo_color = Color(0.37, 0.56, 0.79, 0.35)
	lm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	lm.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	lines_mi.material_override = lm
	lines_mi.visible = false
	lines_mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(lines_mi)


func _update_blobs(tt: float, frozen: bool) -> void:
	for it in blobs:
		var m: Dictionary = it.mag
		var base := mound(m.x, m.z)
		var mi: MeshInstance3D = it.mi
		mi.position = Vector3(m.x, base - 0.6 + it.h / 2.0, m.z)
		if frozen and it.built:
			continue
		var k := clampf(m.m / maxf(1e-3, m.base), 0.2, 1.6)
		var balls := []
		for i in 7:
			var f := i / 6.0
			var y := 0.06 + f * 0.55 * k
			var wob := 0.025 * sin(tt * 0.9 + i * 1.3)
			balls.append(Vector4(0.5 + wob, y, 0.5 + 0.02 * cos(tt * 0.7 + i), lerpf(0.55, 0.22, f) * (0.85 + 0.15 * sin(tt * 1.4 + i))))
		for b in it.balls:
			var a: float = b[0] + tt * b[1]
			var rr: float = b[2] * (0.8 + 0.4 * sin(tt * 0.5 + b[0]))
			var y2 := clampf(b[3] * k + 0.08 * sin(tt * 0.8 + b[0] * 2.0), 0.15, 0.9)
			balls.append(Vector4(0.5 + cos(a) * rr, y2, 0.5 + sin(a) * rr, b[4] * 0.28))
		var mat: ShaderMaterial = mi.material_override
		mat.set_shader_parameter("balls", balls)
		mat.set_shader_parameter("ball_n", balls.size())
		it.built = true


func _update_drops(tt: float) -> void:
	var counts := [0, 0]
	var frac := 1.0 if hi else 0.45
	var lim := int(data.drops.size() * frac)
	for i in lim:
		var d: Array = data.drops[i]
		var m: Dictionary = mags[int(d[0])]
		var k := clampf(m.m / maxf(1e-3, m.base), 0.3, 1.6)
		var ang: float = d[5] + tt * d[4]
		var R: float = d[2] * (0.9 + 0.1 * sin(tt * 0.3 + d[5]))
		var x: float = m.x + cos(ang) * R
		var z: float = m.z + sin(ang) * R
		var y: float = mound(x, z) + 0.2 + d[3] * k + d[6] * sin(tt * 0.9 + d[5] * 3.0)
		var v := Vector3(-sin(ang) * R * d[4], d[6] * 0.9 * cos(tt * 0.9 + d[5] * 3.0), cos(ang) * R * d[4])
		var s := 1.0 + minf(1.5, v.length() * 0.35)
		var sc := Vector3(pow(s, -0.5), s, pow(s, -0.5)) * float(d[1])   # 沿速度拉长 s、横向 s^-0.5：体积不变（P14）
		var q := Quaternion(Vector3.UP, v.normalized()) if v.length() > 1e-5 else Quaternion.IDENTITY
		var tf := Transform3D(Basis(q) * Basis.from_scale(sc), Vector3(x, y, z))
		var which := 0 if int(d[7]) == 1 else 1
		(drop_mm[which] as MultiMesh).set_instance_transform(counts[which], tf)
		counts[which] += 1
	for k2 in 2:
		(drop_mm[k2] as MultiMesh).visible_instance_count = counts[k2]


func _trace(start: Vector3, steps: int, h: float) -> PackedVector3Array:
	var out := PackedVector3Array()
	var p := start
	out.append(p)
	for i in steps:
		var b := field_b(p)
		if b.length_squared() < 1e-12:
			break
		var mid := p + b.normalized() * h * 0.5
		b = field_b(mid)
		if b.length_squared() < 1e-12:
			break
		p += b.normalized() * h
		if p.y < -0.5 or p.y > 30.0:
			break
		out.append(p)
	return out


func _update_chains(tt: float) -> void:
	var beads := int(cfg.chains.beads)
	var lim := int(data.chains.size() * (1.0 if hi else 0.4))
	var k := 0
	for i in lim:
		var c: Array = data.chains[i]
		var m: Dictionary = mags[int(c[0])]
		var a: float = c[1] + 0.04 * sin(tt * 0.4 + c[5])
		var x: float = m.x + cos(a) * c[2]
		var z: float = m.z + sin(a) * c[2]
		var line := _trace(Vector3(x, mound(x, z) + c[3], z), beads * 2, c[4] * 2.3)
		var j := 0
		while j < beads and j * 2 < line.size():
			var s: float = c[4] * (1.0 - j / (beads * 1.6))
			chain_mm.set_instance_transform(k, Transform3D(Basis.from_scale(Vector3(s, s, s)), line[j * 2]))
			k += 1
			j += 1
	chain_mm.visible_instance_count = k


func _update_lines() -> void:
	lines_mesh.clear_surfaces()
	lines_mesh.surface_begin(Mesh.PRIMITIVE_LINES)
	for s in data.lines:
		var m: Dictionary = mags[int(s[0])]
		var start := Vector3(m.x + cos(s[1]) * s[2], mound(m.x, m.z) + 0.3, m.z + sin(s[1]) * s[2])
		var L := _trace(start, int(cfg.fieldLines.steps), 0.6)
		for i in L.size() - 1:
			lines_mesh.surface_add_vertex(L[i])
			lines_mesh.surface_add_vertex(L[i + 1])
	lines_mesh.surface_end()


# ---------------------------------------------------------------- 环境、灯光、微粒
func _environment() -> void:
	env = Environment.new()
	var sky := Sky.new()
	sky.sky_material = XLib.sm("res://shaders/ferro/studio.gdshader")
	sky.radiance_size = Sky.RADIANCE_SIZE_256
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_AGX
	env.tonemap_exposure = 1.15 * 0.8
	env.glow_enabled = true
	env.glow_intensity = 0.3
	env.glow_hdr_threshold = 3.0
	env.adjustment_enabled = true
	env.adjustment_contrast = 1.1
	env.adjustment_saturation = 1.25
	env.fog_enabled = true
	env.fog_light_color = Color(0.02, 0.03, 0.045).linear_to_srgb()
	env.fog_density = float(cfg.fog)
	env.fog_sky_affect = 0.0
	env.fog_sun_scatter = 0.05
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)
	key_light = DirectionalLight3D.new()
	key_light.light_color = Color("#f2f5ff")
	key_light.light_energy = 2.2 * 0.85
	key_light.shadow_enabled = true
	key_light.directional_shadow_max_distance = 60.0
	add_child(key_light)
	key_light.look_at_from_position(Vector3(-0.45, 0.75, 0.5).normalized() * 50.0, Vector3.ZERO, Vector3.UP)
	var rim := DirectionalLight3D.new()
	rim.light_color = Color("#ffb060")
	rim.light_energy = 1.1 * 0.85
	add_child(rim)
	rim.look_at_from_position(Vector3(0.75, 0.25, -0.65).normalized() * 50.0, Vector3.ZERO, Vector3.UP)


func _motes() -> void:
	motes = GPUParticles3D.new()
	var en := int(data.emitters.n)
	var eimg := Image.create_from_data(en, 1, false, Image.FORMAT_RGBAF, XLib.f32(blob, data.emitters).to_byte_array())
	var F: Dictionary = cfg.flow
	motes.process_material = _fmat("res://shaders/ferro/motes_process.gdshader", {"emit_tex": ImageTexture.create_from_image(eimg), "emit_n": float(en),
		"noise_k": F.curl, "curl_scale": F.curlScale, "attract": F.attract, "max_speed": F.maxSpeed, "tau": F.tau,
		"life0": cfg.particles.life[0], "life1": cfg.particles.life[1]})
	var quad := QuadMesh.new()
	quad.size = Vector2(1, 1)
	quad.material = XLib.sm("res://shaders/ferro/motes_draw.gdshader")
	motes.draw_pass_1 = quad
	motes.lifetime = 100000.0
	motes.fixed_fps = 60
	motes.interpolate = true
	motes.local_coords = false
	motes.visibility_aabb = AABB(Vector3(-80, -2, -80), Vector3(160, 30, 160))
	motes.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	motes.amount = int(pow(float(cfg.particles.high), 2.0))
	add_child(motes)


# ---------------------------------------------------------------- 交互：手指磁铁、脉冲、场线
func _toggle_magnet(btn: Button) -> void:
	magnet_on = not magnet_on
	btn.text = "磁铁：开" if magnet_on else "磁铁：关"
	if not magnet_on:
		finger.target = 0.0


func _toggle_pulse(btn: Button) -> void:
	pulse = 1 - pulse
	btn.text = "脉冲：开" if pulse else "脉冲：关"


func _toggle_lines(btn: Button) -> void:
	lines_mi.visible = not lines_mi.visible
	btn.text = "场线：开" if lines_mi.visible else "场线：关"
	if lines_mi.visible:
		_update_lines()


func _unhandled_input(e: InputEvent) -> void:
	if not magnet_on:
		return
	var pos := Vector2.ZERO
	var press := false
	var release := false
	var drag := false
	if e is InputEventScreenTouch or e is InputEventMouseButton:
		pos = e.position
		press = e.pressed
		release = not e.pressed
	elif e is InputEventScreenDrag or (e is InputEventMouseMotion and dragging):
		pos = e.position
		drag = true
	else:
		return
	var cam := get_viewport().get_camera_3d()
	var hit: Variant = Plane(Vector3.UP, 0.4).intersects_ray(cam.project_ray_origin(pos), cam.project_ray_normal(pos))
	if press and hit != null:
		dragging = true
		finger.x = hit.x
		finger.z = hit.z
		finger.target = finger.base * gain
	elif drag and dragging and hit != null:
		finger.x += (hit.x - finger.x) * 0.6
		finger.z += (hit.z - finger.z) * 0.6
	elif release:
		dragging = false
		finger.target = 0.0
	get_viewport().set_input_as_handled()  # 磁铁模式下，手指只用来放磁铁，不转镜头


# ---------------------------------------------------------------- 每帧、画质、地面
func apply_quality(q: bool) -> void:
	super.apply_quality(q)
	hi = q
	env.glow_enabled = q
	liquid_near.mesh = _near_plane(288 if q else 160)
	motes.amount = int(pow(float(cfg.particles.high if q else cfg.particles.low), 2.0))
	(maps.global.vp as SubViewport).size = Vector2i(1024, 1024) if q else Vector2i(512, 512)


func tick(dt: float, cam: Camera3D) -> void:
	t += dt
	RenderingServer.global_shader_parameter_set("fs_time", t)
	_field_update(t, dt)
	var fwd := -cam.global_transform.basis.z
	var focus := cam.global_position + Vector3(fwd.x, 0, fwd.z).normalized() * 9.0
	_update_detail(focus)
	_update_blobs(t, not hi)
	_update_drops(t)
	chain_frame += 1
	if chain_frame % (3 if hi else 6) == 0:
		_update_chains(t)
	if lines_mi.visible and chain_frame % 8 == 0:
		_update_lines()


func ground_height(x: float, z: float) -> Variant:
	if absf(x) > 200 or absf(z) > 200:
		return null
	return mound(x, z) + spike_height(x, z) * 0.9   # 原作相机防穿地：液面 + 尖峰包络


func snapshot() -> Dictionary:
	return {"t": t, "gain": gain, "pulse": pulse, "finger": [finger.x, finger.z, finger.m, finger.target]}


func restore(s: Dictionary) -> void:
	t = float(s.get("t", t))
	gain = float(s.get("gain", 1.0))
	pulse = int(s.get("pulse", 0))
	var f: Array = s.get("finger", [0, 0, 0, 0])
	finger.x = f[0]
	finger.z = f[1]
	finger.m = f[2]
	finger.target = f[3]


# ---------------------------------------------------------------- 导出（烘焙 GLB）
## 液面在 GPU 上由高度图变形：导出时在 CPU 上按同一套公式重建此刻的快照（隆起 + 缓波 + 全部尖峰核函数取最大值），0.4 m 网格覆盖 120×120 m
func export_meshes() -> Array:
	var H: float = cfg.world.half
	var step := 0.4
	var n := int(2 * H / step) + 1
	var hs := PackedFloat32Array()
	hs.resize(n * n)
	for i in int(data.spikes.n):
		var sx := spikes[i * 4]
		var sz := spikes[i * 4 + 1]
		var R := spikes[i * 4 + 2]
		var vH := minf(spike_height(sx, sz) * spikes[i * 4 + 3], R * 3.4)
		if vH < 0.015:
			continue
		for j in range(maxi(0, int((sz - R + H) / step)), mini(n - 1, int(ceil((sz + R + H) / step))) + 1):
			for k in range(maxi(0, int((sx - R + H) / step)), mini(n - 1, int(ceil((sx + R + H) / step))) + 1):
				var d := Vector2(-H + k * step - sx, -H + j * step - sz).length() / R
				if d < 1.0:
					var v := vH * pow(1.0 - d, 1.75) * (1.0 - 0.18 * exp(-d * d * 60.0))
					if v > hs[j * n + k]:
						hs[j * n + k] = v
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for j in n:
		for k in n:
			var x := -H + k * step
			var z := -H + j * step
			var w := 0.06 * sin(x * 0.21 + t * 0.6) * sin(z * 0.17 - t * 0.45) + 0.03 * sin(x * 0.31 - z * 0.27 + t * 0.9)
			st.add_vertex(Vector3(x, mound(x, z) + w + hs[j * n + k], z))
	for j in n - 1:
		for k in n - 1:
			var a := j * n + k
			st.add_index(a); st.add_index(a + 1); st.add_index(a + n)
			st.add_index(a + 1); st.add_index(a + n + 1); st.add_index(a + n)
	st.generate_normals()
	var mi := MeshInstance3D.new()
	mi.mesh = st.commit()
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.03, 0.03, 0.035)
	m.roughness = 0.1
	mi.mesh.surface_set_material(0, m)
	mi.name = "LiquidSurface"
	return [mi]


func export_skip(n: Node) -> bool:
	return n == liquid_near or n == liquid_far or blobs.any(func(b): return b.mi == n)
