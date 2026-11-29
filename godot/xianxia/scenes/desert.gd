extends XScene
## 风蚀之境：几何由原作生成代码导出（tools/export_desert.mjs，种子 1129），材质/天空/流沙天幕/颗粒/风蚀事件/收尾通道移植自原作。
## 画质分档沿用原作 quality.js：高品质 = 原作「高」档（沙尘 12 步 + 2 步阴影、3000 颗粒、流沙带、辉光、4x MSAA）；
## 流畅 = 原作「流畅」档（沙尘 5 步 + 1 步阴影、1200 颗粒、无流沙带、无辉光、0.75 渲染比例）。

const DIR := "res://data/desert"
var data: Dictionary
var blob: PackedByteArray
var cfg: Dictionary
var meshes := {}
var grain_mat: ShaderMaterial
var grain_mi: MeshInstance3D
var sheet_mis := []
var dust_mat: ShaderMaterial
var sky: Sky
var sky_static: ShaderMaterial
var sky_anim: ShaderMaterial
var finish: CanvasLayer
var hgt: PackedFloat32Array
var hres := 256
var hb := Vector4.ZERO
var wind := Vector2.ZERO
var sun_lin := Color.WHITE
var sim_t := 0.0
# 风蚀事件（原作 ErosionEvents）
var pillars := []
var pool := []
var puffs := []
var debris_mm: MultiMesh
var puff_mesh: ArrayMesh
var puff_mat: ShaderMaterial
var erosion_next := 2.0
var rng := RandomNumberGenerator.new()
var turb := FastNoiseLite.new()


func build() -> void:
	title = "风蚀之境"
	var loaded := XLib.load_scene(DIR)
	data = loaded[0]
	blob = loaded[1]
	cfg = data.config
	wind = Vector2(data.wind[0], data.wind[1])
	var elev := float(cfg.sun.elevation)
	var azim := deg_to_rad(float(cfg.sun.azimuth))
	var phi := deg_to_rad(90.0 - elev)
	var sun_dir := Vector3(sin(phi) * sin(azim), cos(phi), sin(phi) * cos(azim))
	# 太阳色与雾色：与原作 sunColorFor / setSun 相同的公式（线性值）
	var t := smoothstep(4.0, 32.0, elev)
	sun_lin = Color(1.0, lerp(0.62, 0.86, t), lerp(0.36, 0.7, t))
	var fe := smoothstep(5.0, 30.0, elev)
	var fog_lin := Color(lerp(0.46, 0.64, fe), lerp(0.32, 0.5, fe), lerp(0.2, 0.37, fe))
	var fog_sun := Color(sun_lin.r * 0.95, sun_lin.g * 0.95, sun_lin.b * 0.95)
	var sun_v := Vector3(sun_lin.r, sun_lin.g, sun_lin.b)

	var b: Array = data.bounds
	hb = Vector4(b[0], b[1], b[2], b[3])
	hres = int(data.height.res)
	hgt = XLib.f32(blob, data.height)
	var himg := Image.create_from_data(hres, hres, false, Image.FORMAT_RF, hgt.to_byte_array())
	var htex := ImageTexture.create_from_image(himg)
	var cres := int(data.contact.res)
	var cimg := Image.create_from_data(cres, cres, false, Image.FORMAT_L8, blob.slice(int(data.contact.off), int(data.contact.off) + cres * cres))
	var ctex := ImageTexture.create_from_image(cimg)

	var sand := XLib.sm("res://shaders/desert/sand.gdshader", {"wind_dir": wind, "contact": ctex, "contact_bounds": hb,
		"sun_dir": sun_dir, "sun_color": sun_v})
	var stone := "res://shaders/desert/sandstone.gdshader"
	var mats := {
		"Sand": sand,
		"Pillar": XLib.sm(stone, {"wind_dir": wind, "use_tint": 1.0}),
		"Fracture": XLib.sm(stone, {"wind_dir": wind, "fresh_mode": 1.0}),
		"Debris": XLib.sm(stone, {"wind_dir": wind}),
	}
	meshes = XLib.build_all(data, blob, mats, mats["Debris"])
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

	_grains(htex, sun_v)
	_sheets(htex, sun_v)
	_dust_wall(sun_dir, sun_v, fog_lin, fog_sun)
	_erosion(mats["Debris"], sun_v)
	_environment(sun_dir, fog_lin, fog_sun)
	var sun := DirectionalLight3D.new()
	sun.light_color = sun_lin.linear_to_srgb()
	sun.light_energy = lerp(2.4, 4.2, smoothstep(3.0, 25.0, elev)) * 0.85
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 140.0
	add_child(sun)
	sun.look_at_from_position(sun_dir * 100.0, Vector3.ZERO, Vector3.UP)
	finish = CanvasLayer.new()
	finish.layer = 0
	var rect := ColorRect.new()
	rect.set_anchors_preset(Control.PRESET_FULL_RECT)
	rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	rect.material = XLib.sm("res://shaders/desert/finish.gdshader")
	finish.add_child(rect)
	add_child(finish)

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


func apply_quality(hi: bool) -> void:
	super.apply_quality(hi)
	env.glow_enabled = hi  # 原作：流畅档关闭辉光
	sky.sky_material = sky_anim if hi else sky_static
	sky.process_mode = Sky.PROCESS_MODE_INCREMENTAL if hi else Sky.PROCESS_MODE_AUTOMATIC
	dust_mat.set_shader_parameter("steps", 12 if hi else 5)
	dust_mat.set_shader_parameter("shadow_steps", 2 if hi else 1)
	for mi in sheet_mis:
		mi.visible = hi  # 原作：流畅档关闭低空流沙带
	var n := int(cfg.particles.high if hi else cfg.particles.low)
	grain_mi.mesh = _points_mesh(n, int(cfg.seed) + 707)
	grain_mi.mesh.surface_set_material(0, grain_mat)


func _points_mesh(n: int, seed_val: int) -> ArrayMesh:
	var r := RandomNumberGenerator.new()
	r.seed = seed_val
	var verts := PackedVector3Array()
	verts.resize(n)
	var sd := PackedFloat32Array()
	sd.resize(n * 4)
	var cls := PackedFloat32Array()
	cls.resize(n * 3)
	for i in n:
		for k in 4:
			sd[i * 4 + k] = r.randf()
		var u := r.randf()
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


func _grains(htex: Texture2D, sun_v: Vector3) -> void:
	grain_mat = XLib.sm("res://shaders/desert/grains.gdshader", {"wind_dir": wind, "height_tex": htex, "hbounds": hb,
		"gust_period": float(cfg.wind.gustPeriod), "gust_amp": float(cfg.wind.gust), "sun_color": sun_v})
	grain_mi = MeshInstance3D.new()
	grain_mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(grain_mi)


func _sheets(htex: Texture2D, sun_v: Vector3) -> void:
	var pm := PlaneMesh.new()
	pm.size = Vector2(80, 80)
	pm.subdivide_width = 72
	pm.subdivide_depth = 72
	pm.custom_aabb = AABB(Vector3(-500, -100, -500), Vector3(1000, 300, 1000))
	var i := 0
	for spec in [[0.06, 1.0, 0.42], [0.32, 1.35, 0.22]]:
		var m := XLib.sm("res://shaders/desert/dust_sheet.gdshader", {"wind_dir": wind, "height_tex": htex, "hbounds": hb,
			"offset_y": spec[0], "spd": spec[1], "alpha_k": spec[2], "seed": i * 17.3, "sun_color": sun_v})
		var mi := MeshInstance3D.new()
		mi.mesh = pm
		mi.material_override = m
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(mi)
		sheet_mis.append(mi)
		i += 1


func _dust_wall(sun_dir: Vector3, sun_v: Vector3, fog_lin: Color, fog_sun: Color) -> void:
	## 原作的体积光线步进沙尘墙（不是体积雾近似）
	var D: Dictionary = cfg.dust
	var z0 := float(D.wallZ[0])
	var z1 := float(D.wallZ[1])
	var h := float(D.height)
	var box := BoxMesh.new()
	box.size = Vector3(420, h, z1 - z0)
	dust_mat = XLib.sm("res://shaders/desert/dust_ray.gdshader", {"wind_dir": wind, "density_k": float(D.density),
		"g_aniso": float(D.anisotropy), "front_z": z1, "box_min": Vector3(-210, -4, z0), "box_max": Vector3(210, h - 4, z1),
		"sun_dir": sun_dir, "sun_color": sun_v * (lerp(2.4, 4.2, smoothstep(3.0, 25.0, float(cfg.sun.elevation))) / 3.2),
		"fog_color": Vector3(fog_lin.r, fog_lin.g, fog_lin.b), "fog_sun": Vector3(fog_sun.r, fog_sun.g, fog_sun.b)})
	var mi := MeshInstance3D.new()
	mi.mesh = box
	mi.material_override = dust_mat
	mi.position = Vector3(0, h * 0.5 - 4.0, (z0 + z1) * 0.5)
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.sorting_offset = -50.0
	add_child(mi)


func _environment(sun_dir: Vector3, fog_lin: Color, fog_sun: Color) -> void:
	env = Environment.new()
	sky = Sky.new()
	var sp := {"sun_position": sun_dir, "wind_dir": wind,
		"fog_color": Vector3(fog_lin.r, fog_lin.g, fog_lin.b), "fog_sun": Vector3(fog_sun.r, fog_sun.g, fog_sun.b)}
	sky_static = XLib.sm("res://shaders/desert/sky.gdshader", sp)
	sky_anim = XLib.sm("res://shaders/desert/sky_anim.gdshader", sp)
	sky.sky_material = sky_anim
	sky.radiance_size = Sky.RADIANCE_SIZE_128
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = 0.3  # 原作砂岩 envMapIntensity 0.5、沙地 0.45
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_AGX
	env.tonemap_exposure = 0.8  # Godot 的 AgX 比 three.js 同曝光更亮，按同机位对照取值
	env.glow_intensity = 0.32
	env.glow_hdr_threshold = 3.0
	env.fog_enabled = true
	env.fog_light_color = fog_lin.linear_to_srgb()
	env.fog_density = 0.0026  # 原作 0.0032 × 高度衰减 exp(−0.07·y)，取视线高度上的平均值
	env.fog_sun_scatter = 0.35
	env.fog_sky_affect = 0.0
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)


# ---------------------------------------------------------------- 风蚀事件（原作 P09 ErosionEvent）
func _erosion(debris_mat: Material, sun_v: Vector3) -> void:
	rng.seed = int(cfg.seed) + 808
	turb.seed = int(cfg.seed) + 2
	turb.noise_type = FastNoiseLite.TYPE_PERLIN
	turb.frequency = 1.0
	for p in data.pillars:
		pillars.append({"x": float(p[0]), "y": float(p[1]), "z": float(p[2]), "R": float(p[3]), "H": float(p[4]), "cls": int(p[5])})
	var mx := int(cfg.erosionEvent.maxActive)
	for i in mx:
		pool.append({"alive": false, "p": Vector3.ZERO, "v": Vector3.ZERO, "life": 0.0, "s": 0.0, "rot": Vector3.ZERO, "spin": Vector3.ZERO})
	for i in 48:
		puffs.append({"age": 1e9, "life": 1.0, "p": Vector3.ZERO, "v": Vector3.ZERO, "s": 1.0})
	debris_mm = MultiMesh.new()
	debris_mm.transform_format = MultiMesh.TRANSFORM_3D
	debris_mm.mesh = meshes["Debris_0"]
	debris_mm.instance_count = mx
	debris_mm.visible_instance_count = 0
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = debris_mm
	mmi.material_override = debris_mat
	mmi.custom_aabb = AABB(Vector3(-500, -100, -500), Vector3(1000, 300, 1000))
	add_child(mmi)
	puff_mat = XLib.sm("res://shaders/desert/puff.gdshader", {"sun_color": sun_v})
	puff_mesh = ArrayMesh.new()
	var pmi := MeshInstance3D.new()
	pmi.mesh = puff_mesh
	pmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	pmi.custom_aabb = AABB(Vector3(-500, -100, -500), Vector3(1000, 300, 1000))
	add_child(pmi)


func _ground(x: float, z: float) -> float:
	var u := clampf((x - hb.x) / hb.z, 0.0, 1.0) * (hres - 1)
	var v := clampf((z - hb.y) / hb.w, 0.0, 1.0) * (hres - 1)
	var i := mini(int(u), hres - 2)
	var j := mini(int(v), hres - 2)
	var fu := u - i
	var fv := v - j
	var a := lerpf(hgt[j * hres + i], hgt[j * hres + i + 1], fu)
	var b := lerpf(hgt[(j + 1) * hres + i], hgt[(j + 1) * hres + i + 1], fu)
	return lerpf(a, b, fv)


func _gust(t: float) -> float:
	var per := float(cfg.wind.gustPeriod)
	return 1.0 + float(cfg.wind.gust) * (0.6 * sin(TAU * t / per) + 0.4 * sin(TAU * t / (per * 0.37) + 1.3))


func _wind_at(p: Vector3, t: float) -> Vector3:
	## 原作 WindField.sample：主风 × 阵风 × 岩柱背风衰减 + 位置噪声横向扰动
	var sh := 1.0
	for s in pillars:
		var dx: float = p.x - s.x
		var dz: float = p.z - s.z
		var along := dx * wind.x + dz * wind.y
		var R: float = s.R
		if along < 0.0 or along > R * 6.0:
			continue
		var across := absf(-dx * wind.y + dz * wind.x)
		if across > R * 1.6:
			continue
		sh = minf(sh, 1.0 - 0.65 * (1.0 - along / (R * 6.0)) * (1.0 - across / (R * 1.6)))
	var u := float(cfg.wind.speed) * _gust(t) * sh
	var side := 0.25 * u * turb.get_noise_3d(p.x * 0.08 - t * 0.6, p.y * 0.15, p.z * 0.08)
	return Vector3(wind.x * u - wind.y * side, 0.6 * turb.get_noise_3d(p.x * 0.1, t * 0.5, p.z * 0.1) * sh, wind.y * u + wind.x * side)


func _spawn(cam_pos: Vector3, fwd: Vector3) -> void:
	var cand := []
	for P in pillars:
		if P.cls >= 3:
			continue
		var dx: float = P.x - cam_pos.x
		var dz: float = P.z - cam_pos.z
		var d := sqrt(dx * dx + dz * dz)
		var front := (dx * fwd.x + dz * fwd.z) / maxf(d, 1e-3)
		if d > 6.0 and d < 40.0 and front > 0.8:
			cand.append([d, P])
	if cand.is_empty():
		return
	cand.sort_custom(func(a, b): return a[0] < b[0])
	var P: Dictionary = cand[rng.randi_range(0, mini(6, cand.size()) - 1)][1]
	var ang := atan2(-wind.y, -wind.x) + (rng.randf() - 0.5) * 1.2  # 迎风一侧
	var a := Vector3(P.x + cos(ang) * P.R * 0.95, P.y + P.H * lerpf(0.3, 0.85, rng.randf()), P.z + sin(ang) * P.R * 0.95)
	var burst: Array = cfg.erosionEvent.burst
	var n := int(lerpf(burst[0], burst[1], rng.randf()))
	var made := 0
	for g in pool:
		if g.alive or made >= n:
			continue
		made += 1
		g.alive = true
		g.p = a + Vector3((rng.randf() - 0.5) * 0.6, (rng.randf() - 0.5) * 0.8, (rng.randf() - 0.5) * 0.6)
		g.v = Vector3(cos(ang) * lerpf(0.2, 1.2, rng.randf()), lerpf(-0.2, 0.8, rng.randf()), sin(ang) * lerpf(0.2, 1.2, rng.randf()))
		g.life = lerpf(3.0, 6.0, rng.randf())
		g.s = lerpf(0.03, 0.11, rng.randf())
		g.rot = Vector3(rng.randf() * 6, rng.randf() * 6, rng.randf() * 6)
		g.spin = Vector3(rng.randf() * 8 - 4, rng.randf() * 8 - 4, rng.randf() * 8 - 4)
	var pm := 0
	for f in puffs:
		if f.age < f.life or pm >= 8:
			continue
		pm += 1
		f.age = 0.0
		f.life = lerpf(2.0, 3.4, rng.randf())
		f.s = lerpf(0.5, 1.3, rng.randf())
		f.p = a + Vector3((rng.randf() - 0.5) * 0.8, (rng.randf() - 0.5) * 1.0, (rng.randf() - 0.5) * 0.8)
		f.v = Vector3(cos(ang) * 0.6, lerpf(0.05, 0.35, rng.randf()), sin(ang) * 0.6)


func _update_erosion(dt: float, t: float, cam_pos: Vector3, fwd: Vector3) -> void:
	erosion_next -= dt
	if erosion_next <= 0.0:
		_spawn(cam_pos, fwd)
		var iv: Array = cfg.erosionEvent.interval
		erosion_next = lerpf(iv[0], iv[1], rng.randf())
	var k := 0
	for g in pool:
		if not g.alive:
			continue
		var w := _wind_at(g.p, t)
		var drag: float = 1.8 / (0.4 + g.s * 30.0)  # 小颗粒更容易被风带走
		g.v.x += (w.x - g.v.x) * drag * dt
		g.v.z += (w.z - g.v.z) * drag * dt
		g.v.y -= 9.81 * dt
		g.p += g.v * dt
		var gy: float = _ground(g.p.x, g.p.z) + g.s * 0.5
		if g.p.y < gy:  # 落地反弹衰减，不穿地
			g.p.y = gy
			g.v.y = absf(g.v.y) * 0.25
			g.v.x *= 0.6
			g.v.z *= 0.6
		g.rot += g.spin * dt
		g.life -= dt
		if g.life <= 0.0:
			g.alive = false
			continue
		var s: float = g.s * minf(1.0, g.life / 0.6)
		debris_mm.set_instance_transform(k, Transform3D(Basis.from_euler(g.rot).scaled(Vector3.ONE * s), g.p))
		k += 1
	debris_mm.visible_instance_count = k
	var pts := PackedVector3Array()
	var pa := PackedFloat32Array()
	for i in puffs.size():
		var f: Dictionary = puffs[i]
		if f.age < f.life:
			f.age += dt
			var w := _wind_at(f.p, t)
			f.v.x += (w.x * 0.8 - f.v.x) * 1.2 * dt
			f.v.z += (w.z * 0.8 - f.v.z) * 1.2 * dt
			f.v.y *= 1.0 - 0.8 * dt
			f.p += f.v * dt
		pts.append(f.p)
		pa.append_array([minf(f.age / f.life, 1.0001), f.s, fmod(i * 0.618, 1.0)])
	puff_mesh.clear_surfaces()
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = pts
	arr[Mesh.ARRAY_CUSTOM0] = pa
	puff_mesh.add_surface_from_arrays(Mesh.PRIMITIVE_POINTS, arr, [], {}, Mesh.ARRAY_CUSTOM_RGB_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT)
	puff_mesh.surface_set_material(0, puff_mat)


func _debug_flags() -> void:
	## 验证用：逐项关闭以排查画面问题
	for f in OS.get_cmdline_user_args():
		if f == "--nodust":
			dust_mat.set_shader_parameter("density_k", 0.0)
		elif f == "--dustopaque":
			dust_mat.set_shader_parameter("density_k", 20.0)
		elif f == "--nofinish":
			finish.visible = false
		elif f == "--nosky-amb":
			env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR


func tick(dt: float, cam: Camera3D) -> void:
	sim_t += minf(dt, 0.05)
	var fwd := -cam.global_transform.basis.z
	fwd.y = 0.0
	fwd = fwd.normalized()
	var p := cam.global_position
	var vh := float(get_viewport().get_visible_rect().size.y)
	grain_mat.set_shader_parameter("center", Vector2(p.x + fwd.x * 20.0, p.z + fwd.z * 20.0))
	grain_mat.set_shader_parameter("view_h", vh)
	puff_mat.set_shader_parameter("view_h", vh)
	for mi in sheet_mis:
		mi.material_override.set_shader_parameter("center", Vector2(p.x + fwd.x * 24.0, p.z + fwd.z * 24.0))
	dust_mat.set_shader_parameter("gust", _gust(sim_t))
	if sim_t == minf(dt, 0.05):
		_debug_flags()
	_update_erosion(minf(dt, 0.05), sim_t, p, fwd)
