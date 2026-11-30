extends XScene
## 孢子之森（微观秘境）：几何由原作生成代码导出（tools/export_spore.mjs，种子 1129），着色器移植自原作 materials.js / lighting.js / dew.js / spores.js。
## 与原作的对应：
## · 林冠缝隙光：原作在着色器里把点投到林冠平面查缝隙；这里放一张只投影的林冠网格（同一个噪声），太阳阴影和体积雾里的光柱都由它真实挡出来。
## · 透光：原作「背光项 × 薄度」→ Godot 的 BACKLIGHT（同样受阴影遮挡），保留原作和视线有关的前向散射权重。
## · 体积光：原作自写的半分辨率步进 → Godot 体积雾（Forward+），密度、颜色、各向异性按原作参数。
## · 孢子：原作 GPGPU 双缓冲 → GPUParticles3D 过程着色器，同一个流场公式，固定 60 fps 步进。
## · 时段：晨光 / 正午 / 黄昏 / 夜光，色温按倒数插值（与原作 Lighting.setTime 相同）。

const DIR := "res://data/spore"
const SPECIES_KEYS := ["amber", "glow", "parasol", "bolete", "chanterelle", "inkcap", "puffball", "bracket"]
const LOOK := {
	"amber": [[0.3, 0.16, 0.07], [0.8, 0.56, 0.3], [0.88, 0.78, 0.62], [0.45, 0.3, 0.18], [0.86, 0.74, 0.56], [0.34, 0.42, 0.5], [1.0, 0.66, 0.3], 1.0],
	"glow": [[0.6, 0.6, 0.48], [0.86, 0.86, 0.74], [0.88, 0.9, 0.8], [0.6, 0.6, 0.5], [0.86, 0.86, 0.76], [0.36, 0.42, 0.5], [0.85, 0.95, 0.7], 1.0],
	"parasol": [[0.42, 0.29, 0.19], [0.9, 0.85, 0.74], [0.95, 0.93, 0.87], [0.5, 0.38, 0.27], [0.88, 0.82, 0.72], [0.46, 0.5, 0.56], [1.0, 0.85, 0.6], 0.55],
	"bolete": [[0.32, 0.17, 0.08], [0.55, 0.33, 0.16], [0.78, 0.7, 0.32], [0.7, 0.6, 0.45], [0.86, 0.78, 0.6], [0.55, 0.62, 0.6], [0.9, 0.5, 0.25], 0.25],
	"chanterelle": [[0.86, 0.5, 0.12], [0.97, 0.68, 0.24], [0.95, 0.64, 0.22], [0.85, 0.55, 0.2], [0.95, 0.66, 0.26], [0.42, 0.46, 0.52], [1.0, 0.6, 0.15], 0.55],
	"inkcap": [[0.62, 0.48, 0.34], [0.94, 0.92, 0.88], [0.2, 0.18, 0.18], [0.82, 0.8, 0.76], [0.94, 0.93, 0.9], [0.5, 0.4, 0.55], [1.0, 0.92, 0.82], 0.6],
	"puffball": [[0.78, 0.72, 0.6], [0.9, 0.86, 0.76], [0.7, 0.62, 0.48], [0.7, 0.62, 0.48], [0.7, 0.62, 0.48], [0.72, 0.72, 0.72], [1.0, 0.9, 0.7], 0.3],
	"bracket": [[0.32, 0.2, 0.11], [0.9, 0.86, 0.76], [0.88, 0.84, 0.72], [0.5, 0.4, 0.3], [0.5, 0.4, 0.3], [0.6, 0.62, 0.6], [1.0, 0.75, 0.45], 0.3],
}
# 林间环境色（线性值）：林冠顶、地平线、地面、散景强度 —— 与原作 lighting.js SKY 相同
const SKY := [
	[[0.03, 0.05, 0.035], [0.1, 0.11, 0.07], [0.03, 0.025, 0.016], 1.0],
	[[0.07, 0.1, 0.07], [0.18, 0.2, 0.14], [0.05, 0.045, 0.03], 0.7],
	[[0.03, 0.025, 0.035], [0.16, 0.085, 0.045], [0.03, 0.02, 0.012], 1.1],
	[[0.003, 0.006, 0.013], [0.014, 0.026, 0.045], [0.004, 0.005, 0.007], 0.35],
]
const TOD_NAMES := ["晨光", "正午", "黄昏", "夜光"]

var data: Dictionary
var blob: PackedByteArray
var cfg: Dictionary
var meshes := {}
var mats := {}
var shared_tex := {}
var sky_mat: ShaderMaterial
var dew_mat: ShaderMaterial
var canopy_mat: ShaderMaterial
var spores: GPUParticles3D
var spore_mat: ShaderMaterial
var sun: DirectionalLight3D
var cam_attr: CameraAttributesPractical
var sim_t := 30.0
var grow_start := -1e4
var tod := 0.0
var tod_target := 0.0
var tod_index := 0
var state := {}
var hi := true
# 菌菇 LOD：每个物种三个 MultiMesh（近 / 中 / 远），按屏幕尺寸挑选（原作 updateFungusLOD，带迟滞）
var fungi_rows := {}
var fungi_lod := {}
var fungi_state := {}
var lod_timer := 0.0
# 苔藓：只画离镜头最近的一批（原作 updateSmall）
var moss_rows := []
var moss_pos := PackedVector3Array()
var moss_proto := PackedInt32Array()
var moss_mm := []
var moss_last := Vector3(1e9, 0, 0)


func build() -> void:
	title = "孢子之森"
	var loaded := XLib.load_scene(DIR)
	data = loaded[0]
	blob = loaded[1]
	cfg = data.config
	_textures()
	_materials()
	for key in data.meshes:
		meshes[key] = XLib.build_mesh_g(data.meshes[key], blob, mats, mats["WetRock"])
	var ground := MeshInstance3D.new()
	ground.mesh = meshes["Ground"]
	add_child(ground)
	var hero := MeshInstance3D.new()
	hero.mesh = meshes["HeroRock"]
	add_child(hero)
	var coll := [[meshes["Ground"], Transform3D.IDENTITY], [meshes["HeroRock"], Transform3D.IDENTITY]]
	for key in data.instances:
		var info: Dictionary = data.instances[key]
		if key.begins_with("Rock_"):
			var mmi := XLib.multimesh_buf(meshes[key], info, blob, self)
			if key.ends_with("_far"):
				mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			else:
				for i in mmi.multimesh.instance_count:
					coll.append([meshes[key], mmi.multimesh.get_instance_transform(i)])
		elif key.begins_with("Leaf_") or key.begins_with("Grass_") or key == "Sporophyte":
			var m2 := XLib.multimesh_buf(meshes[key], info, blob, self)
			if not key.begins_with("Grass_"):
				m2.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	XLib.trimesh_body(self, coll)
	var myc := MeshInstance3D.new()
	myc.mesh = meshes["Mycelium"]
	myc.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(myc)
	_fungi()
	_moss()
	_dew()
	_canopy()
	_environment()
	_spores()
	for o in data.obstacles:
		obstacles.append([Vector2(o[0], o[1]), float(o[2]), float(o[3])])
	_set_tod(0.0)

	cam_fov = float(cfg.camera.fov)
	cam_near = 0.01
	cam_far = 60.0
	body_scale = 0.1
	eye = 0.14
	walk_speed = 0.32
	fly_speed = Vector2(0.25, 2.0)
	fly_ceiling = 5.0
	respawn_y = -2.0
	var hp: Array = data.presets[0].position
	var ht: Array = data.presets[0].target
	fp_feet = Vector3(hp[0], 0.0, hp[2])
	var to := Vector3(ht[0], 0, ht[2]) - fp_feet
	fp_yaw = atan2(-to.x, -to.z)
	fp_pitch = deg_to_rad(4.0)
	var ov: Array = data.presets[4].position
	var ot: Array = data.presets[4].target
	god_target = Vector3(ot[0], ot[1], ot[2])
	var d := Vector3(ov[0], ov[1], ov[2]) - god_target
	god_dist = d.length()
	god_yaw = atan2(d.x, d.z)
	god_pitch = -asin(d.y / god_dist)
	god_max_dist = 14.0
	actions = [["时段：晨光", _cycle_tod], ["重新生长", _regrow]]
	tod_is_cycle = true


func _textures() -> void:
	var ds := int(data.detail.res)
	shared_tex["detail"] = XLib.image_u8(blob, data.detail, ds, ds, Image.FORMAT_RGBA8)
	shared_tex["detail_n"] = XLib.image_u8(blob, data.detailN, ds, ds, Image.FORMAT_RGBA8)
	var cr := int(data.contact.res)
	shared_tex["contact"] = XLib.image_u8(blob, data.contact, cr, cr, Image.FORMAT_L8, false)
	var hr := int(data.height.res)
	var himg := Image.create_from_data(hr, hr, false, Image.FORMAT_RF, XLib.f32(blob, data.height).to_byte_array())
	shared_tex["height"] = ImageTexture.create_from_image(himg)
	var en := int(data.emitters.n)
	var eimg := Image.create_from_data(en, 1, false, Image.FORMAT_RGBAF, XLib.f32(blob, data.emitters).to_byte_array())
	shared_tex["emit"] = ImageTexture.create_from_image(eimg)


func _sm(path: String, params := {}) -> ShaderMaterial:
	var cb: Array = data.contact.bounds
	var base := {"sp_detail": shared_tex["detail"], "sp_detail_n": shared_tex["detail_n"], "sp_contact": shared_tex["contact"],
		"sp_contact_bounds": Vector4(cb[0], cb[1], cb[2], cb[3])}
	base.merge(params, true)
	return XLib.sm(path, base)


func _v3(a: Array) -> Vector3:
	return Vector3(a[0], a[1], a[2])


func _materials() -> void:
	mats["Soil"] = _sm("res://shaders/spore/soil.gdshader")
	mats["WetRock"] = _sm("res://shaders/spore/rock.gdshader")
	for i in SPECIES_KEYS.size():
		var k: String = SPECIES_KEYS[i]
		var L: Array = LOOK[k]
		mats["Fungus_" + k] = _sm("res://shaders/spore/fungus.gdshader", {"species": i, "cap_a": _v3(L[0]), "cap_b": _v3(L[1]), "under_c": _v3(L[2]),
			"stem_a": _v3(L[3]), "stem_b": _v3(L[4]), "roughs": _v3(L[5]), "trans_c": _v3(L[6]), "tk": L[7], "glows": 1.0 if k == "glow" else 0.0})
	var plant := "res://shaders/spore/plant.gdshader"
	mats["Moss"] = _sm(plant, {"base_c": Vector3(0.1, 0.16, 0.04), "tip_c": Vector3(0.46, 0.6, 0.16), "rough": 0.75, "thin": 0.9, "tc": Vector3(0.7, 1.0, 0.3)})
	mats["Sporophyte"] = _sm(plant, {"base_c": Vector3(0.36, 0.14, 0.06), "tip_c": Vector3(0.55, 0.25, 0.09), "rough": 0.4, "thin": 1.0, "sway": 0.18,
		"tc": Vector3(1.0, 0.45, 0.2), "extra": 1})
	mats["Leaf"] = _sm(plant, {"base_c": Vector3(0.45, 0.27, 0.12), "tip_c": Vector3(0.62, 0.42, 0.17), "rough": 0.62, "thin": 0.75,
		"tc": Vector3(1.0, 0.7, 0.3), "extra": 2})
	mats["GrassBlade"] = _sm(plant, {"base_c": Vector3(0.14, 0.24, 0.06), "tip_c": Vector3(0.62, 0.66, 0.26), "rough": 0.5, "thin": 0.85, "sway": 0.9,
		"tc": Vector3(0.8, 1.0, 0.35), "extra": 3})
	mats["Mycelium"] = _sm("res://shaders/spore/mycelium.gdshader")


# ---------------------------------------------------------------- 菌菇 LOD
func _fungi() -> void:
	for k in SPECIES_KEYS:
		var info: Dictionary = data.instances["Fungus_" + k]
		var rows := XLib.f32(blob, info)
		fungi_rows[k] = rows
		var n := int(info.count)
		var st := PackedInt32Array()
		st.resize(n)
		st.fill(-1)
		fungi_state[k] = st
		var trio := []
		for lod in ["near", "mid", "far"]:
			var mm := MultiMesh.new()
			mm.transform_format = MultiMesh.TRANSFORM_3D
			mm.use_colors = true
			mm.use_custom_data = true
			mm.mesh = meshes["Fungus_%s_%s" % [k, lod]]
			mm.instance_count = max(n, 1)
			mm.visible_instance_count = 0
			var mmi := MultiMeshInstance3D.new()
			mmi.multimesh = mm
			mmi.custom_aabb = AABB(Vector3(-20, -2, -25), Vector3(40, 10, 40))  # 生长动画在顶点里改形状：给足包围盒
			if lod == "far":
				mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			add_child(mmi)
			trio.append(mm)
		fungi_lod[k] = trio


func _update_fungi_lod(cam: Camera3D) -> void:
	var th := tan(deg_to_rad(cam.fov * 0.5))
	var near_t: float = cfg.fungi.lodScreen[0]
	var mid_t: float = cfg.fungi.lodScreen[1]
	var hy: float = cfg.fungi.lodHysteresis
	var cp := cam.global_position
	var sp: Dictionary = data.species
	for k in SPECIES_KEYS:
		var rows: PackedFloat32Array = fungi_rows[k]
		var st: PackedInt32Array = fungi_state[k]
		var n := st.size()
		var bufs := [PackedFloat32Array(), PackedFloat32Array(), PackedFloat32Array()]
		var R: float = sp[k].R
		var cap_top: float = sp[k].capTop
		for i in n:
			var o := i * 20
			var scale := Vector3(rows[o], rows[o + 4], rows[o + 8]).length()
			var sy := Vector3(rows[o + 1], rows[o + 5], rows[o + 9]).length()
			var p := Vector3(rows[o + 3], rows[o + 7] + cap_top * sy * 0.8, rows[o + 11])
			var sr := (R * scale * 1.2) / (maxf(0.05, p.distance_to(cp)) * th)
			var cur := st[i]
			var lv := 0
			if cur < 0:
				lv = 0 if sr > near_t else (1 if sr > mid_t else 2)
			elif cur == 0:
				lv = 0 if sr > near_t * (1 - hy) else (1 if sr > mid_t * (1 - hy) else 2)
			elif cur == 1:
				lv = 0 if sr > near_t * (1 + hy) else (1 if sr > mid_t * (1 - hy) else 2)
			else:
				lv = 0 if sr > near_t * (1 + hy) else (1 if sr > mid_t * (1 + hy) else 2)
			st[i] = lv
			bufs[lv].append_array(rows.slice(o, o + 20))
		var trio: Array = fungi_lod[k]
		for l in 3:
			var mm: MultiMesh = trio[l]
			var b: PackedFloat32Array = bufs[l]
			var c := b.size() / 20
			if c > 0:
				b.resize(mm.instance_count * 20)  # 其余位置补零（不可见）
				mm.buffer = b
			mm.visible_instance_count = c


# ---------------------------------------------------------------- 苔藓：最近的 N 簇
func _moss() -> void:
	for p in 6:
		var key := "Moss_%d" % p
		if not data.instances.has(key):
			continue
		var info: Dictionary = data.instances[key]
		var rows := XLib.f32(blob, info)
		for i in int(info.count):
			moss_rows.append(rows.slice(i * 20, i * 20 + 20))
			moss_pos.append(Vector3(rows[i * 20 + 3], rows[i * 20 + 7], rows[i * 20 + 11]))
			moss_proto.append(p)
	for p in 6:
		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.use_colors = true
		mm.use_custom_data = true
		mm.mesh = meshes["Moss_%d" % p]
		mm.instance_count = 3400
		mm.visible_instance_count = 0
		var mmi := MultiMeshInstance3D.new()
		mmi.multimesh = mm
		mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		mmi.custom_aabb = AABB(Vector3(-20, -2, -25), Vector3(40, 6, 40))
		add_child(mmi)
		moss_mm.append(mm)


func _update_moss(cp: Vector3, force := false) -> void:
	if not force and moss_last.distance_squared_to(cp) < 0.16:
		return
	moss_last = cp
	var n := int(cfg.moss.high if hi else cfg.moss.low)
	var d2 := PackedFloat32Array()
	d2.resize(moss_pos.size())
	for i in moss_pos.size():
		var q := moss_pos[i]
		d2[i] = (q.x - cp.x) * (q.x - cp.x) + (q.z - cp.z) * (q.z - cp.z)
	var sorted := d2.duplicate()
	sorted.sort()
	var thr: float = sorted[mini(n, sorted.size()) - 1]
	var bufs := [PackedFloat32Array(), PackedFloat32Array(), PackedFloat32Array(), PackedFloat32Array(), PackedFloat32Array(), PackedFloat32Array()]
	for i in moss_pos.size():
		if d2[i] <= thr:
			bufs[moss_proto[i]].append_array(moss_rows[i])
	for p in 6:
		var mm: MultiMesh = moss_mm[p]
		var b: PackedFloat32Array = bufs[p]
		var c := mini(b.size() / 20, mm.instance_count)
		b.resize(mm.instance_count * 20)
		mm.buffer = b
		mm.visible_instance_count = c


# ---------------------------------------------------------------- 露珠、林冠、环境、孢子
func _dew() -> void:
	var sm := SphereMesh.new()
	sm.radius = 1.0
	sm.height = 2.0
	sm.radial_segments = 16
	sm.rings = 8
	var arr := sm.get_mesh_arrays()
	var v: PackedVector3Array = arr[Mesh.ARRAY_VERTEX]
	for i in v.size():
		v[i] = Vector3(v[i].x, v[i].y * 0.82 - 0.12, v[i].z)  # 略压扁，底部贴在表面上（原作 dropGeo）
	arr[Mesh.ARRAY_VERTEX] = v
	var am := ArrayMesh.new()
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	dew_mat = _sm("res://shaders/spore/dew.gdshader")
	am.surface_set_material(0, dew_mat)
	var n := int(data.dew.n)
	var f := XLib.f32(blob, data.dew)
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_custom_data = true
	mm.mesh = am
	mm.instance_count = n
	for i in n:
		var r := f[i * 5 + 3]
		mm.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3(r, r, r)), Vector3(f[i * 5], f[i * 5 + 1], f[i * 5 + 2])))
		mm.set_instance_custom_data(i, Color(f[i * 5 + 4], 0, 0, 0))
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mmi)


func _canopy() -> void:
	var pm := PlaneMesh.new()
	pm.size = Vector2(70, 70)
	pm.subdivide_width = 1
	pm.subdivide_depth = 1
	canopy_mat = _sm("res://shaders/spore/canopy.gdshader")
	pm.material = canopy_mat
	var mi := MeshInstance3D.new()
	mi.mesh = pm
	mi.position = Vector3(0, 6.0, -3.0)
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_SHADOWS_ONLY
	add_child(mi)


func _environment() -> void:
	env = Environment.new()
	sky = Sky.new()
	sky_mat = XLib.sm("res://shaders/spore/sky.gdshader")
	sky.sky_material = sky_mat
	sky.radiance_size = Sky.RADIANCE_SIZE_128
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = 0.42
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_AGX
	env.glow_enabled = true
	env.glow_intensity = 0.4
	env.glow_hdr_threshold = 2.4
	env.glow_bloom = 0.06
	# 原作 AgX「Punchy」观感（power 1.35、饱和 1.4）的近似：提高对比与饱和
	env.adjustment_enabled = true
	env.adjustment_contrast = 1.12
	env.adjustment_saturation = 1.15
	env.volumetric_fog_anisotropy = 0.55
	env.volumetric_fog_length = 9.0
	env.volumetric_fog_detail_spread = 2.0
	env.volumetric_fog_ambient_inject = 0.0
	env.volumetric_fog_temporal_reprojection_enabled = false
	var we := WorldEnvironment.new()
	we.environment = env
	cam_attr = CameraAttributesPractical.new()
	cam_attr.dof_blur_far_enabled = true
	cam_attr.dof_blur_near_enabled = true
	cam_attr.dof_blur_amount = 0.08
	we.camera_attributes = cam_attr
	add_child(we)
	sun = DirectionalLight3D.new()
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 14.0
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	sun.shadow_bias = 0.004
	sun.shadow_normal_bias = 0.6
	sun.light_volumetric_fog_energy = 1.0
	add_child(sun)


var sky: Sky


func _spores() -> void:
	spores = GPUParticles3D.new()
	spore_mat = XLib.sm("res://shaders/spore/spores_process.gdshader", {"emit_tex": shared_tex["emit"], "emit_n": float(data.emitters.n),
		"height_tex": shared_tex["height"], "hb": Vector4(data.height.bounds[0], data.height.bounds[1], data.height.bounds[2], data.height.bounds[3]),
		"base": _v3(cfg.flow.base), "vortex": cfg.flow.vortex, "noise_k": cfg.flow.noise, "max_speed": cfg.flow.maxSpeed, "tau": cfg.flow.tau,
		"settle": cfg.flow.settle, "life0": cfg.spores.life[0], "life1": cfg.spores.life[1]})
	spores.process_material = spore_mat
	var quad := QuadMesh.new()
	quad.size = Vector2(1, 1)
	quad.material = _sm("res://shaders/spore/spores_draw.gdshader")
	spores.draw_pass_1 = quad
	spores.lifetime = 100000.0
	spores.fixed_fps = 60
	spores.interpolate = true
	spores.local_coords = false
	spores.visibility_aabb = AABB(Vector3(-20, -2, -25), Vector3(40, 12, 40))
	spores.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	spores.amount = int(pow(float(cfg.spores.high), 2.0))
	add_child(spores)


# ---------------------------------------------------------------- 光线时段（原作 Lighting.setTime）
static func kelvin_rgb(K: float) -> Color:
	var t := K / 100.0
	var r := 0.0
	var g := 0.0
	var b := 0.0
	if t <= 66.0:
		r = 255.0
		g = 99.4708025861 * log(t) - 161.1195681661
		b = 0.0 if t <= 19.0 else 138.5177312231 * log(t - 10.0) - 305.0447927307
	else:
		r = 329.698727446 * pow(t - 60.0, -0.1332047592)
		g = 288.1221695283 * pow(t - 60.0, -0.0755148492)
		b = 255.0
	var c := [clampf(r, 0, 255) / 255.0, clampf(g, 0, 255) / 255.0, clampf(b, 0, 255) / 255.0]
	var m: float = max(c[0], max(c[1], c[2]))
	return Color(c[0] / m, c[1] / m, c[2] / m).srgb_to_linear()


func _set_tod(t: float) -> void:
	tod = t
	var P: Array = cfg.light.presets
	var n := P.size() - 1
	var f := clampf(t, 0.0, 1.0) * n
	var i := mini(int(floor(f)), n - 1)
	var k := smoothstep(0.0, 1.0, f - i)
	var a: Dictionary = P[i]
	var b: Dictionary = P[i + 1]
	var mired := lerpf(1e6 / a.kelvin, 1e6 / b.kelvin, k)
	state = {"elev": lerpf(a.elev, b.elev, k), "kelvin": 1e6 / mired, "sun": lerpf(a.sun, b.sun, k), "fog": lerpf(a.fog, b.fog, k),
		"vol": lerpf(a.vol, b.vol, k), "night": lerpf(a.night, b.night, k), "exposure": lerpf(a.exposure, b.exposure, k)}
	var az := deg_to_rad(float(cfg.light.sunAzimuth))
	var el := deg_to_rad(float(state.elev))
	var sd := Vector3(sin(az) * cos(el), sin(el), -cos(az) * cos(el)).normalized()
	var col := kelvin_rgb(state.kelvin)
	sun.light_color = col.linear_to_srgb()
	sun.light_energy = float(state.sun) * 0.8
	sun.look_at_from_position(sd * 20.0, Vector3.ZERO, Vector3.UP)
	var sc: Vector3 = Vector3(col.r, col.g, col.b) * (float(state.sun) / 3.2)
	RenderingServer.global_shader_parameter_set("sp_sun_dir", sd)
	RenderingServer.global_shader_parameter_set("sp_sun_color", sc)
	RenderingServer.global_shader_parameter_set("sp_night", state.night)
	RenderingServer.global_shader_parameter_set("sp_fog_density", state.fog)
	var A: Array = SKY[i]
	var B: Array = SKY[i + 1]
	var top := _v3(A[0]).lerp(_v3(B[0]), k)
	var hor := _v3(A[1]).lerp(_v3(B[1]), k)
	var gnd := _v3(A[2]).lerp(_v3(B[2]), k)
	var bok := lerpf(A[3], B[3], k)
	for m in [sky_mat, dew_mat]:
		m.set_shader_parameter("sky_top", top)
		m.set_shader_parameter("sky_hor", hor)
		m.set_shader_parameter("sky_gnd", gnd)
		m.set_shader_parameter("bokeh", bok)
	RenderingServer.global_shader_parameter_set("sp_fog_color", hor * 0.85)
	RenderingServer.global_shader_parameter_set("sp_fog_sun", Vector3(col.r, col.g, col.b) * lerpf(0.28, 0.08, state.night) * (0.6 + 0.4 * state.sun / 3.2))
	# 林冠上主光斑：从主菌群沿太阳方向投到林冠高度，主角永远站在一道光里
	var hero: Array = cfg.colonies[0].c
	var kk := (6.0 - 0.3) / maxf(sd.y, 0.12)
	var gap := Vector4(hero[0] + sd.x * kk, hero[1] + sd.z * kk, 1.35, 1.0)
	for m in [canopy_mat, dew_mat, spores.draw_pass_1.surface_get_material(0) if spores else null]:
		if m:
			m.set_shader_parameter("sp_gap", gap)
	env.tonemap_exposure = state.exposure * 0.8
	env.volumetric_fog_density = float(state.fog) * 2.6 * 0.9
	env.volumetric_fog_albedo = Color(0.85, 0.85, 0.82)
	sun.light_volumetric_fog_energy = 3.0 * float(state.vol)


func _cycle_tod(btn: Button) -> void:
	tod_index = (tod_index + 1) % 4
	tod_target = tod_index / 3.0
	btn.text = "时段：" + TOD_NAMES[tod_index]


## 光照面板：滑条直接驱动原作的时段插值（0 晨光 → 1/3 正午 → 2/3 黄昏 → 1 夜）；恢复原始 = 回到当前时段按钮的设定
func set_time_of_day(t: float) -> void:
	tod_target = tod_index / 3.0 if t < 0.0 else t


func _regrow(_btn: Button) -> void:
	grow_start = sim_t


func apply_quality(q: bool) -> void:
	super.apply_quality(q)
	hi = q
	env.volumetric_fog_enabled = q
	env.glow_enabled = q
	cam_attr.dof_blur_far_enabled = q
	cam_attr.dof_blur_near_enabled = q
	if spores:
		spores.amount = int(pow(float(cfg.spores.high if q else cfg.spores.low), 2.0))
	_update_moss(moss_last if moss_last.x < 1e8 else Vector3(0.4, 0, 3.2), true)


func tick(dt: float, cam: Camera3D) -> void:
	sim_t += dt
	var gt := sim_t - grow_start
	RenderingServer.global_shader_parameter_set("sp_time", sim_t)
	RenderingServer.global_shader_parameter_set("sp_grow_t", gt)
	var m0: float = cfg.growth.mycelium[0]
	var m1: float = cfg.growth.mycelium[1]
	RenderingServer.global_shader_parameter_set("sp_myc_grow", clampf((gt - m0) / (m1 - m0), 0.0, 1.0001))
	if absf(tod - tod_target) > 1e-4:
		_set_tod(move_toward(tod, tod_target, dt * 0.25))
	lod_timer += dt
	if lod_timer > 0.15:
		lod_timer = 0.0
		_update_fungi_lod(cam)
	_update_moss(cam.global_position)
	# 景深：对焦在视线前方的地面或物体（原作自动对焦跟随旋转中心）
	var focus := clampf(cam.global_position.y * 3.0 + 0.4, 0.3, 6.0)
	cam_attr.dof_blur_far_distance = focus * 1.6
	cam_attr.dof_blur_far_transition = focus * 2.0
	cam_attr.dof_blur_near_distance = focus * 0.35
	cam_attr.dof_blur_near_transition = focus * 0.3


func snapshot() -> Dictionary:
	return {"sim_t": sim_t, "grow_start": grow_start, "tod": tod_target, "tod_index": tod_index}


func restore(s: Dictionary) -> void:
	sim_t = float(s.get("sim_t", sim_t))
	grow_start = float(s.get("grow_start", grow_start))
	tod_index = int(s.get("tod_index", 0))
	tod_target = float(s.get("tod", 0.0))
	_set_tod(tod_target)


func export_skip(n: Node) -> bool:
	return n is MeshInstance3D and (n as MeshInstance3D).cast_shadow == GeometryInstance3D.SHADOW_CASTING_SETTING_SHADOWS_ONLY  # 看不见的林冠遮光网格
