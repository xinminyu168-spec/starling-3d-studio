extends XScene
## 风蚀之境：几何由原作生成代码导出（tools/export_desert.mjs，种子 1129），材质/天空/流沙天幕/颗粒移植自原作着色器

const DIR := "res://data/desert"
var data: Dictionary
var blob: PackedByteArray
var grain_mat: ShaderMaterial
var sheet_mats := []
var cfg: Dictionary


func build() -> void:
	title = "风蚀之境"
	var loaded := XLib.load_scene(DIR)
	data = loaded[0]
	blob = loaded[1]
	cfg = data.config
	var wd := Vector2(data.wind[0], data.wind[1])
	var elev := float(cfg.sun.elevation)
	var azim := deg_to_rad(float(cfg.sun.azimuth))
	var phi := deg_to_rad(90.0 - elev)
	var sun_dir := Vector3(sin(phi) * sin(azim), cos(phi), sin(phi) * cos(azim))
	# 太阳色与雾色：与原作 sunColorFor / setSun 相同的公式（线性值）
	var t := smoothstep(4.0, 32.0, elev)
	var sun_lin := Color(1.0, lerp(0.62, 0.86, t), lerp(0.36, 0.7, t))
	var fe := smoothstep(5.0, 30.0, elev)
	var fog_lin := Color(lerp(0.46, 0.64, fe), lerp(0.32, 0.5, fe), lerp(0.2, 0.37, fe))
	var fog_sun := Color(sun_lin.r * 0.95, sun_lin.g * 0.95, sun_lin.b * 0.95)

	var b: Array = data.bounds
	var hb := Vector4(b[0], b[1], b[2], b[3])
	var hres := int(data.height.res)
	var himg := Image.create_from_data(hres, hres, false, Image.FORMAT_RF, blob.slice(int(data.height.off), int(data.height.off) + hres * hres * 4))
	var htex := ImageTexture.create_from_image(himg)
	var cres := int(data.contact.res)
	var cimg := Image.create_from_data(cres, cres, false, Image.FORMAT_L8, blob.slice(int(data.contact.off), int(data.contact.off) + cres * cres))
	var ctex := ImageTexture.create_from_image(cimg)

	var sand := XLib.sm("res://shaders/desert/sand.gdshader", {"wind_dir": wd, "contact": ctex, "contact_bounds": hb,
		"sun_dir": sun_dir, "sun_color": Vector3(sun_lin.r, sun_lin.g, sun_lin.b)})
	var stone := "res://shaders/desert/sandstone.gdshader"
	var mats := {
		"Sand": sand,
		"Pillar": XLib.sm(stone, {"wind_dir": wd, "use_tint": 1.0}),
		"Fracture": XLib.sm(stone, {"wind_dir": wd, "fresh_mode": 1.0}),
		"Debris": XLib.sm(stone, {"wind_dir": wd}),
	}
	var meshes := XLib.build_all(data, blob, mats, mats["Debris"])
	for key in ["Terrain", "Platform"]:
		var mi := MeshInstance3D.new()
		mi.mesh = meshes[key]
		add_child(mi)
	for group in data.instances:
		for key in data.instances[group]:
			var mmi := XLib.multimesh(meshes[key], data.instances[group][key], self)
			if group == "DebrisSmall":
				mmi.visibility_range_end = 30.0
				mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			elif group == "Buttes":
				mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	XLib.trimesh_body(self, [[meshes["Terrain"], Transform3D.IDENTITY], [meshes["Platform"], Transform3D.IDENTITY]])
	for o in data.obstacles:
		obstacles.append([Vector2(o[0], o[1]), float(o[2]), float(o[3])])

	_grains(htex, hb, wd, sun_lin)
	_sheets(htex, hb, wd, sun_lin)
	_dust_wall(wd)
	_environment(sun_dir, sun_lin, fog_lin, fog_sun, wd)
	var sun := DirectionalLight3D.new()
	sun.light_color = sun_lin.linear_to_srgb()
	sun.light_energy = lerp(2.4, 4.2, smoothstep(3.0, 25.0, elev)) * 0.85
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 140.0
	sun.light_volumetric_fog_energy = 1.2
	add_child(sun)
	sun.look_at_from_position(sun_dir * 100.0, Vector3.ZERO, Vector3.UP)

	cam_fov = float(cfg.camera.fov)
	cam_far = 900.0
	fp_feet = Vector3(0.0, 6.0, 58.0)
	fp_yaw = 0.0
	fp_pitch = deg_to_rad(3.0)
	respawn_y = -20.0
	god_target = Vector3(0, 4, -20)
	god_yaw = deg_to_rad(18.0)
	god_pitch = deg_to_rad(-26.0)
	god_dist = 125.0
	god_max_dist = 320.0


func _points_mesh(n: int, seed_val: int) -> ArrayMesh:
	var rng := RandomNumberGenerator.new()
	rng.seed = seed_val
	var verts := PackedVector3Array()
	verts.resize(n)
	var sd := PackedFloat32Array()
	sd.resize(n * 4)
	var cls := PackedFloat32Array()
	cls.resize(n * 3)
	for i in n:
		for k in 4:
			sd[i * 4 + k] = rng.randf()
		var u := rng.randf()
		cls[i * 3] = 0.0 if u < 0.25 else (1.0 if u < 0.7 else 2.0)  # 滚动 25% / 跃移 45% / 悬浮 30%
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = verts
	arr[Mesh.ARRAY_CUSTOM0] = cls
	arr[Mesh.ARRAY_CUSTOM1] = sd
	var am := ArrayMesh.new()
	am.add_surface_from_arrays(Mesh.PRIMITIVE_POINTS, arr, [], {},
		(Mesh.ARRAY_CUSTOM_RGB_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT) | (Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT))
	am.custom_aabb = AABB(Vector3(-500, -100, -500), Vector3(1000, 300, 1000))
	return am


func _grains(htex: Texture2D, hb: Vector4, wd: Vector2, sun_lin: Color) -> void:
	grain_mat = XLib.sm("res://shaders/desert/grains.gdshader", {"wind_dir": wd, "height_tex": htex, "hbounds": hb,
		"gust_period": float(cfg.wind.gustPeriod), "gust_amp": float(cfg.wind.gust),
		"sun_color": Vector3(sun_lin.r, sun_lin.g, sun_lin.b)})
	var mesh := _points_mesh(int(cfg.particles.high), int(cfg.seed) + 707)
	mesh.surface_set_material(0, grain_mat)
	var mi := MeshInstance3D.new()
	mi.mesh = mesh
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mi)


func _sheets(htex: Texture2D, hb: Vector4, wd: Vector2, sun_lin: Color) -> void:
	var pm := PlaneMesh.new()
	pm.size = Vector2(80, 80)
	pm.subdivide_width = 72
	pm.subdivide_depth = 72
	pm.custom_aabb = AABB(Vector3(-500, -100, -500), Vector3(1000, 300, 1000))
	var i := 0
	for spec in [[0.06, 1.0, 0.42], [0.32, 1.35, 0.22]]:
		var m := XLib.sm("res://shaders/desert/dust_sheet.gdshader", {"wind_dir": wd, "height_tex": htex, "hbounds": hb,
			"offset_y": spec[0], "spd": spec[1], "alpha_k": spec[2], "seed": i * 17.3,
			"sun_color": Vector3(sun_lin.r, sun_lin.g, sun_lin.b)})
		var mi := MeshInstance3D.new()
		mi.mesh = pm
		mi.material_override = m
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(mi)
		sheet_mats.append(m)
		i += 1


func _dust_wall(wd: Vector2) -> void:
	var D: Dictionary = cfg.dust
	var z0 := float(D.wallZ[0])
	var z1 := float(D.wallZ[1])
	var fv := FogVolume.new()
	fv.shape = RenderingServer.FOG_VOLUME_SHAPE_BOX
	fv.size = Vector3(420, float(D.height), z1 - z0)
	fv.position = Vector3(0, float(D.height) * 0.5 - 4.0, (z0 + z1) * 0.5)
	fv.material = XLib.sm("res://shaders/desert/dust_wall.gdshader", {"wind_dir": wd, "density": float(D.density), "front_z": z1})
	add_child(fv)


func _environment(sun_dir: Vector3, sun_lin: Color, fog_lin: Color, fog_sun: Color, wd: Vector2) -> void:
	var env := Environment.new()
	var sky := Sky.new()
	sky.sky_material = XLib.sm("res://shaders/desert/sky.gdshader", {"sun_position": sun_dir, "wind_dir": wd,
		"fog_color": Vector3(fog_lin.r, fog_lin.g, fog_lin.b), "fog_sun": Vector3(fog_sun.r, fog_sun.g, fog_sun.b)})
	sky.radiance_size = Sky.RADIANCE_SIZE_128
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = 0.55
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_AGX
	env.glow_enabled = true
	env.glow_intensity = 0.32
	env.glow_hdr_threshold = 3.0
	env.ssao_enabled = true
	env.fog_enabled = true
	env.fog_light_color = fog_lin.linear_to_srgb()
	env.fog_density = 0.0032
	env.fog_sun_scatter = 0.35
	env.fog_sky_affect = 0.0
	env.fog_height = 0.0
	env.fog_height_density = 0.0
	env.volumetric_fog_enabled = true
	env.volumetric_fog_density = 0.0
	env.volumetric_fog_length = 320.0
	env.volumetric_fog_detail_spread = 2.5
	env.volumetric_fog_anisotropy = float(cfg.dust.anisotropy)
	env.volumetric_fog_ambient_inject = 0.5
	env.adjustment_enabled = true
	env.adjustment_saturation = 1.08
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)


func tick(_dt: float, cam: Camera3D) -> void:
	var fwd := -cam.global_transform.basis.z
	fwd.y = 0.0
	fwd = fwd.normalized()
	var p := cam.global_position
	grain_mat.set_shader_parameter("center", Vector2(p.x + fwd.x * 20.0, p.z + fwd.z * 20.0))
	grain_mat.set_shader_parameter("view_h", float(get_viewport().get_visible_rect().size.y))
	for m in sheet_mats:
		m.set_shader_parameter("center", Vector2(p.x + fwd.x * 24.0, p.z + fwd.z * 24.0))
