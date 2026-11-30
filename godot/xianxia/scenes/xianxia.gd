extends XScene
## 仙阶：Blender 资产库示范场景（云海断阶与浮空太极剑阵）

const DIR := "res://data/xianxia"
var data: Dictionary
var meshes := {}
var spinners := []
var swirl := []
var swirl_cfg: Dictionary


func build() -> void:
	title = "仙阶"
	var loaded := XLib.load_scene(DIR)
	data = loaded[0]
	var simple := "res://shaders/simple.gdshader"
	var mats := {
		"XK_Bluestone": XLib.sm("res://shaders/stone.gdshader"),
		"XK_KarstRock": XLib.sm("res://shaders/karst.gdshader"),
		"XK_AncientBronze": XLib.sm("res://shaders/bronze.gdshader"),
		"XK_JadeCore": XLib.sm("res://shaders/jade.gdshader"),
		"XK_SpiritSteel": XLib.sm("res://shaders/steel.gdshader"),
		"XK_PineNeedle": XLib.sm("res://shaders/foliage.gdshader"),
		"XK_PineBark": XLib.sm(simple, {"albedo": Color("#2C231D"), "albedo_b": Color("#4A3B32"), "noise_mix": 1.0, "roughness": 0.85}),
		"XK_GildedInlay": XLib.sm(simple, {"albedo": Color("#E9B65F"), "metallic": 1.0, "roughness": 0.22,
			"emission_c": Color("#E9B65F"), "emission": 1.5}),
		"XK_SpiritGlow": XLib.sm(simple, {"albedo": Color.BLACK, "emission_c": Color("#7FDCCB"), "emission_b": Color("#FFD27A"),
			"per_instance_color": 1.0, "emission": 8.0}),
		"XK_Petal": XLib.sm(simple, {"albedo": Color("#F6E4E8"), "roughness": 0.45, "emission_c": Color("#FFE2EA"),
			"emission": 0.6, "backlight": 0.5}),
	}
	meshes = XLib.build_all(data, loaded[1], mats, mats["XK_Bluestone"])
	for group in data.instances:
		if group.begins_with("Sword_Ring"):
			continue
		for key in data.instances[group]:
			var mmi := XLib.multimesh(meshes[key], data.instances[group][key], self)
			if group == "KarstField_Far" and key == "XK_Pine":
				mmi.visibility_range_end = 520.0
	_taiji()
	_sword_ring()
	_swirl()
	_clouds()
	_environment()
	_lights()
	_collision()
	fp_feet = Vector3(1.0, 4.0, -10.0)
	var tc: Array = data.taiji_center
	var to := Vector3(tc[0], tc[1], tc[2]) - fp_feet
	fp_yaw = atan2(-to.x, -to.z)
	fp_pitch = deg_to_rad(8.0)
	god_target = Vector3(0, 10, -45)
	god_yaw = deg_to_rad(28.0)
	god_pitch = deg_to_rad(-24.0)
	god_dist = 175.0
	cam_fov = float(data.camera.fov_deg)


func _taiji() -> void:
	var root := Node3D.new()
	root.transform = XLib.xf(data.taiji.xform)
	add_child(root)
	var sp := deg_to_rad(float(data.taiji.speed_deg))
	var tilt := deg_to_rad(float(data.taiji.tilt_deg))
	var dirs := [1.0, -1.6, 2.3]
	var tilts := [0.0, 1.0, -1.7]
	for k in 3:
		var t := Node3D.new()
		t.rotation.x = tilt * tilts[k]
		root.add_child(t)
		var mi := MeshInstance3D.new()
		mi.mesh = meshes["TaijiRing_%d" % k]
		t.add_child(mi)
		spinners.append([mi, sp * dirs[k]])
	var core := MeshInstance3D.new()
	core.mesh = meshes["TaijiCore"]
	root.add_child(core)
	spinners.append([core, -0.25 * sp])


func _sword_ring() -> void:
	var base := XLib.xf(data.sword_ring.xform)
	var sp := deg_to_rad(float(data.sword_ring.speed_deg))
	for item in [["Sword_Ring_Inner", 1.0], ["Sword_Ring_Outer", -0.6]]:
		var piv := Node3D.new()
		piv.transform = base
		add_child(piv)
		XLib.multimesh(meshes["XK_Sword"], data.instances[item[0]]["XK_Sword"], piv, base)
		spinners.append([piv, sp * item[1]])


func _swirl() -> void:
	## 环绕灵流：与 Blender XK_SpiritSwirl 同一解析公式
	swirl_cfg = data.swirl
	var root := Node3D.new()
	root.transform = XLib.xf(swirl_cfg.xform)
	add_child(root)
	var rng := RandomNumberGenerator.new()
	rng.seed = 7
	for key in ["XK_Mote", "XK_Petal"]:
		var n := int(swirl_cfg.count) / 2
		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.use_custom_data = true
		mm.mesh = meshes[key]
		mm.instance_count = n
		var params := []
		for i in n:
			var b := Basis.from_euler(Vector3(rng.randf() * TAU, rng.randf() * TAU, rng.randf() * TAU))
			params.append([rng.randf() * TAU, rng.randf() * TAU, sqrt(rng.randf()) * float(swirl_cfg.tube),
				float(swirl_cfg.speed) * rng.randf_range(0.5, 1.5), b.scaled(Vector3.ONE * rng.randf_range(0.5, 1.3))])
			mm.set_instance_custom_data(i, Color(rng.randf(), 0, 0, 0))
		var mmi := MultiMeshInstance3D.new()
		mmi.multimesh = mm
		root.add_child(mmi)
		swirl.append([mm, params])


func _clouds() -> void:
	var c: Dictionary = data.clouds
	var fv := FogVolume.new()
	fv.shape = RenderingServer.FOG_VOLUME_SHAPE_BOX
	var size := Vector3(c.size[0], 14.0, c.size[2])
	fv.size = size
	fv.position = Vector3(c.center[0], float(c.center[1]) + size.y * 0.5, c.center[2])
	fv.material = XLib.sm("res://shaders/cloud.gdshader", {"coverage": float(c.coverage), "box_size": size,
		"wind": Vector3(c.wind[0], c.wind[1], c.wind[2])})
	add_child(fv)
	fly_floor = float(c.center[1]) + size.y * 0.8   # 只能掠过云海表层，不能沉进云里


func _environment() -> void:
	env = Environment.new()
	use_ssr = true
	use_ssil = true
	var sky := Sky.new()
	var s: Array = data.sun.dir_to_sun
	sky.sky_material = XLib.sm("res://shaders/sky.gdshader", {"sun_dir": Vector3(s[0], s[1], s[2])})
	sky.radiance_size = Sky.RADIANCE_SIZE_128
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_AGX
	env.glow_enabled = true
	env.glow_intensity = 0.55
	env.glow_bloom = 0.08
	env.glow_hdr_threshold = 1.0
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_SCREEN
	env.ssao_radius = 1.5
	env.fog_enabled = true
	env.fog_light_color = Color("#C8DCE0")
	env.fog_density = 0.0007
	env.fog_sun_scatter = 0.25
	env.fog_aerial_perspective = 0.5
	env.fog_sky_affect = 0.08
	env.volumetric_fog_enabled = true
	env.volumetric_fog_density = 0.0
	env.volumetric_fog_length = 420.0
	env.volumetric_fog_detail_spread = 2.0
	env.volumetric_fog_ambient_inject = 0.9
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)


func _lights() -> void:
	var sd: Array = data.sun.dir_to_sun
	var to_sun := Vector3(sd[0], sd[1], sd[2]).normalized()
	var sun := DirectionalLight3D.new()
	sun.light_color = Color("#FFD9A8")
	sun.light_energy = 2.2
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 380.0
	add_child(sun)
	sun.look_at_from_position(to_sun * 100.0, Vector3.ZERO, Vector3.UP)
	var fill := DirectionalLight3D.new()
	fill.light_color = Color("#BCD3E6")
	fill.light_energy = 0.45
	add_child(fill)
	fill.look_at_from_position(Vector3(0, 0.7, 0.7) * 100.0, Vector3.ZERO, Vector3.UP)
	var tc: Array = data.taiji_center
	var center := Vector3(tc[0], tc[1], tc[2])
	for spec in [[center, Color("#F2B45A"), 5.0, 45.0], [center - Vector3(0, 12, 0), Color("#F5B35B"), 7.0, 40.0]]:
		var o := OmniLight3D.new()
		o.position = spec[0]
		o.light_color = spec[1]
		o.light_energy = spec[2]
		o.omni_range = spec[3]
		o.light_volumetric_fog_energy = 1.5
		add_child(o)


func _collision() -> void:
	var body := StaticBody3D.new()
	add_child(body)
	var slab := Vector3(1.6, 0.32, 0.85)
	for r in data.instances["Stair_Path"]["XK_Slab"]:
		var t := XLib.xf(r)
		var shape := BoxShape3D.new()
		shape.size = slab * t.basis.get_scale()
		var cs := CollisionShape3D.new()
		cs.shape = shape
		cs.transform = Transform3D(t.basis.orthonormalized(), t.origin)
		body.add_child(cs)
	for key in data.instances["KarstField_Near"]:
		if not key.begins_with("KarstPillar"):
			continue
		for r in data.instances["KarstField_Near"][key]:
			var t := XLib.xf(r)
			var sc := t.basis.get_scale()
			obstacles.append([Vector2(t.origin.x, t.origin.z), sc.x * 0.95 + 0.4, t.origin.y + sc.y])


func tick(dt: float, _cam: Camera3D) -> void:
	for s in spinners:
		s[0].rotate_object_local(Vector3.UP, s[1] * dt)
	var t := Time.get_ticks_msec() / 1000.0
	var R := float(swirl_cfg.radius)
	for pair in swirl:
		var mm: MultiMesh = pair[0]
		var params: Array = pair[1]
		for i in params.size():
			var p: Array = params[i]
			var th: float = p[0] + t * p[3]
			var big: float = R + p[2] * cos(p[1])
			var bob := sin(t * 1.3 + p[0] * 3.0) * 0.25
			mm.set_instance_transform(i, Transform3D(p[4], Vector3(big * cos(th), p[2] * sin(p[1]) + bob, -big * sin(th))))
