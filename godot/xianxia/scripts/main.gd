extends Node3D
## 仙阶 · 实时漫游：加载 Blender 资产库导出的场景（blender/xianxia-kit/export_godot.py），
## 两种视角：第一人称漫游（左半屏摇杆移动、右半屏拖动转向）与全局上帝视角（单指旋转、双指缩放/平移）。

const SCENE_JSON := "res://scene/scene.json"
const SCENE_BIN := "res://scene/meshes.bin"
const EYE := 1.65
const WALK := 4.5

var data: Dictionary
var blob: PackedByteArray
var meshes := {}
var materials := {}
var spinners := []  # [节点, 弧度/秒]
var swirl := []  # [MultiMesh, 参数数组]
var swirl_cfg: Dictionary
var obstacles := []  # [Vector2 xz, 半径, 顶高]
var space: PhysicsDirectSpaceState3D
var cam: Camera3D
var mode := "fp"
var mode_button: Button
var joy: Control
var hint: Label

var feet := Vector3.ZERO
var vel_y := 0.0
var yaw := 0.0
var pitch := 0.0
var start_feet := Vector3.ZERO
var start_yaw := 0.0
var g_target := Vector3(0, 10, -45)
var g_yaw := deg_to_rad(28.0)
var g_pitch := deg_to_rad(-24.0)
var g_dist := 175.0

var touches := {}
var joy_index := -1
var look_index := -1
var joy_center := Vector2.ZERO
var joy_pos := Vector2.ZERO
var move_vec := Vector2.ZERO
var mouse_buttons := 0
var shot_path := ""
var shot_frames := 0


func _ready() -> void:
	data = JSON.parse_string(FileAccess.get_file_as_string(SCENE_JSON))
	blob = FileAccess.get_file_as_bytes(SCENE_BIN)
	_make_materials()
	for key in data.meshes:
		meshes[key] = _build_mesh(data.meshes[key])
	_spawn_instances()
	_spawn_taiji()
	_spawn_sword_ring()
	_spawn_swirl()
	_spawn_clouds()
	_setup_environment()
	_setup_lights()
	_build_collision()
	_setup_camera()
	_setup_ui()
	_parse_args()


# ---------------------------------------------------------------- 资源构建
func _sm(path: String, params := {}) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load(path)
	for k in params:
		m.set_shader_parameter(k, params[k])
	return m


func _make_materials() -> void:
	var simple := "res://shaders/simple.gdshader"
	materials = {
		"XK_Bluestone": _sm("res://shaders/stone.gdshader"),
		"XK_KarstRock": _sm("res://shaders/karst.gdshader"),
		"XK_AncientBronze": _sm("res://shaders/bronze.gdshader"),
		"XK_JadeCore": _sm("res://shaders/jade.gdshader"),
		"XK_SpiritSteel": _sm("res://shaders/steel.gdshader"),
		"XK_PineNeedle": _sm("res://shaders/foliage.gdshader"),
		"XK_PineBark": _sm(simple, {"albedo": Color("#2C231D"), "albedo_b": Color("#4A3B32"), "noise_mix": 1.0, "roughness": 0.85}),
		"XK_GildedInlay": _sm(simple, {"albedo": Color("#E9B65F"), "metallic": 1.0, "roughness": 0.22,
			"emission_c": Color("#E9B65F"), "emission": 1.5}),
		"XK_SpiritGlow": _sm(simple, {"albedo": Color.BLACK, "emission_c": Color("#7FDCCB"), "emission_b": Color("#FFD27A"),
			"per_instance_color": 1.0, "emission": 8.0}),
		"XK_Petal": _sm(simple, {"albedo": Color("#F6E4E8"), "roughness": 0.45, "emission_c": Color("#FFE2EA"),
			"emission": 0.6, "backlight": 0.5}),
	}


func _build_mesh(m: Dictionary) -> ArrayMesh:
	var am := ArrayMesh.new()
	for s in m.surfaces:
		var n := int(s.count)
		var arr := []
		arr.resize(Mesh.ARRAY_MAX)
		arr[Mesh.ARRAY_VERTEX] = blob.slice(int(s.pos), int(s.pos) + n * 12).to_vector3_array()
		arr[Mesh.ARRAY_NORMAL] = blob.slice(int(s.nrm), int(s.nrm) + n * 12).to_vector3_array()
		arr[Mesh.ARRAY_CUSTOM1] = blob.slice(int(s.col), int(s.col) + n * 16).to_float32_array()
		var flags := Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT
		if s.has("custom0"):
			arr[Mesh.ARRAY_CUSTOM0] = blob.slice(int(s.custom0), int(s.custom0) + n * 12).to_float32_array()
			flags |= Mesh.ARRAY_CUSTOM_RGB_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT
		arr[Mesh.ARRAY_INDEX] = blob.slice(int(s.idx), int(s.idx) + n * 4).to_int32_array()
		am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr, [], {}, flags)
		am.surface_set_material(am.get_surface_count() - 1, materials.get(s.material, materials["XK_Bluestone"]))
	return am


func _xf(a: Array) -> Transform3D:
	return Transform3D(Basis(Vector3(a[0], a[1], a[2]), Vector3(a[3], a[4], a[5]), Vector3(a[6], a[7], a[8])),
		Vector3(a[9], a[10], a[11]))


func _multimesh(mesh: Mesh, rows: Array, parent: Node3D, frame := Transform3D.IDENTITY) -> MultiMeshInstance3D:
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_custom_data = true
	mm.mesh = mesh
	mm.instance_count = rows.size()
	var inv := frame.affine_inverse()
	for i in rows.size():
		var r: Array = rows[i]
		mm.set_instance_transform(i, inv * _xf(r))
		mm.set_instance_custom_data(i, Color(r[12], r[13], 0.0, 0.0))
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	parent.add_child(mmi)
	return mmi


func _spawn_instances() -> void:
	for group in data.instances:
		if group.begins_with("Sword_Ring"):
			continue
		for key in data.instances[group]:
			var mmi := _multimesh(meshes[key], data.instances[group][key], self)
			mmi.name = "%s_%s" % [group, key]
			if group == "KarstField_Far" and key == "XK_Pine":
				mmi.visibility_range_end = 520.0


func _spawn_taiji() -> void:
	var root := Node3D.new()
	root.name = "Taiji"
	root.transform = _xf(data.taiji.xform)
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


func _spawn_sword_ring() -> void:
	var base := _xf(data.sword_ring.xform)
	var sp := deg_to_rad(float(data.sword_ring.speed_deg))
	for item in [["Sword_Ring_Inner", 1.0], ["Sword_Ring_Outer", -0.6]]:
		var piv := Node3D.new()
		piv.transform = base
		add_child(piv)
		_multimesh(meshes["XK_Sword"], data.instances[item[0]]["XK_Sword"], piv, base)
		spinners.append([piv, sp * item[1]])


func _spawn_swirl() -> void:
	## 环绕灵流：与 Blender XK_SpiritSwirl 同一解析公式，每帧更新 420 个实例
	swirl_cfg = data.swirl
	var root := Node3D.new()
	root.transform = _xf(swirl_cfg.xform)
	add_child(root)
	var rng := RandomNumberGenerator.new()
	rng.seed = 7
	var total := int(swirl_cfg.count)
	for key in ["XK_Mote", "XK_Petal"]:
		var n := total / 2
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


func _update_swirl(t: float) -> void:
	var R := float(swirl_cfg.radius)
	for pair in swirl:
		var mm: MultiMesh = pair[0]
		var params: Array = pair[1]
		for i in params.size():
			var p: Array = params[i]
			var th: float = p[0] + t * p[3]
			var big: float = R + p[2] * cos(p[1])
			var bob := sin(t * 1.3 + p[0] * 3.0) * 0.25
			# Blender 局部 (x, y, z) → Godot (x, z, -y)
			var pos := Vector3(big * cos(th), p[2] * sin(p[1]) + bob, -big * sin(th))
			mm.set_instance_transform(i, Transform3D(p[4], pos))


func _spawn_clouds() -> void:
	var c: Dictionary = data.clouds
	var fv := FogVolume.new()
	fv.shape = RenderingServer.FOG_VOLUME_SHAPE_BOX
	var size := Vector3(c.size[0], 14.0, c.size[2])
	fv.size = size
	fv.position = Vector3(c.center[0], float(c.center[1]) + size.y * 0.5, c.center[2])
	fv.material = _sm("res://shaders/cloud.gdshader", {"coverage": float(c.coverage), "box_size": size,
		"wind": Vector3(c.wind[0], c.wind[1], c.wind[2])})
	add_child(fv)


func _setup_environment() -> void:
	var env := Environment.new()
	var sky := Sky.new()
	var s: Array = data.sun.dir_to_sun
	sky.sky_material = _sm("res://shaders/sky.gdshader", {"sun_dir": Vector3(s[0], s[1], s[2])})
	sky.radiance_size = Sky.RADIANCE_SIZE_128
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.ambient_light_energy = 1.0
	env.tonemap_mode = Environment.TONE_MAPPER_AGX
	env.tonemap_exposure = 1.0
	env.glow_enabled = true
	env.glow_intensity = 0.55
	env.glow_bloom = 0.08
	env.glow_hdr_threshold = 1.0
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_SCREEN
	env.ssao_enabled = true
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
	env.volumetric_fog_albedo = Color.WHITE
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)


func _setup_lights() -> void:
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


func _build_collision() -> void:
	## 石阶：每块石条一个盒体（仅用于脚下地面探测）；近景峰柱：水平圆形障碍
	var body := StaticBody3D.new()
	add_child(body)
	var slab := Vector3(1.6, 0.32, 0.85)  # Blender (1.6, 0.85, 0.32) → Godot
	for r in data.instances["Stair_Path"]["XK_Slab"]:
		var xf := _xf(r)
		var shape := BoxShape3D.new()
		shape.size = slab * xf.basis.get_scale()
		var cs := CollisionShape3D.new()
		cs.shape = shape
		cs.transform = Transform3D(xf.basis.orthonormalized(), xf.origin)
		body.add_child(cs)
	for group in ["KarstField_Near"]:
		for key in data.instances[group]:
			if not key.begins_with("KarstPillar"):
				continue
			for r in data.instances[group][key]:
				var xf := _xf(r)
				var sc := xf.basis.get_scale()
				obstacles.append([Vector2(xf.origin.x, xf.origin.z), sc.x * 0.95 + 0.4, xf.origin.y + sc.y])


func _setup_camera() -> void:
	cam = Camera3D.new()
	cam.fov = float(data.camera.fov_deg)
	cam.far = 4000.0
	cam.near = 0.1
	add_child(cam)
	start_feet = Vector3(1.0, 4.0, -10.0)  # 第 11 级左右，云面之上
	var tc: Array = data.taiji_center
	var to := Vector3(tc[0], tc[1], tc[2]) - start_feet
	start_yaw = atan2(-to.x, -to.z)
	_respawn()


func _respawn() -> void:
	feet = start_feet
	vel_y = 0.0
	yaw = start_yaw
	pitch = deg_to_rad(8.0)


# ---------------------------------------------------------------- 界面
func _setup_ui() -> void:
	var layer := CanvasLayer.new()
	add_child(layer)
	joy = Control.new()
	joy.set_anchors_preset(Control.PRESET_FULL_RECT)
	joy.mouse_filter = Control.MOUSE_FILTER_IGNORE
	joy.draw.connect(_draw_joystick)
	layer.add_child(joy)
	mode_button = Button.new()
	mode_button.anchor_left = 1.0
	mode_button.anchor_right = 1.0
	mode_button.offset_left = -132
	mode_button.offset_right = -20
	mode_button.offset_top = 20
	mode_button.offset_bottom = 66
	mode_button.focus_mode = Control.FOCUS_NONE
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.93, 0.95, 0.94, 0.72)
	sb.set_corner_radius_all(23)
	sb.border_color = Color("#B8863B")
	sb.set_border_width_all(1)
	for st in ["normal", "hover", "pressed", "focus"]:
		mode_button.add_theme_stylebox_override(st, sb)
	for st in ["font_color", "font_hover_color", "font_pressed_color"]:
		mode_button.add_theme_color_override(st, Color("#1C2B2E"))
	mode_button.add_theme_font_size_override("font_size", 18)
	mode_button.pressed.connect(_toggle_mode)
	layer.add_child(mode_button)
	hint = Label.new()
	hint.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	hint.offset_top = -64
	hint.offset_left = -220
	hint.offset_right = 220
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hint.add_theme_color_override("font_color", Color(1, 1, 1, 0.85))
	hint.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.35))
	hint.add_theme_font_size_override("font_size", 16)
	layer.add_child(hint)
	_apply_mode()


func _toggle_mode() -> void:
	mode = "god" if mode == "fp" else "fp"
	_apply_mode()


func _apply_mode() -> void:
	mode_button.text = "全局" if mode == "fp" else "漫游"
	joy_index = -1
	look_index = -1
	move_vec = Vector2.ZERO
	touches.clear()
	hint.text = "左侧拖动行走 · 右侧拖动环顾" if mode == "fp" else "单指旋转 · 双指缩放与平移"
	hint.modulate.a = 1.0
	var tw := create_tween()
	tw.tween_interval(3.0)
	tw.tween_property(hint, "modulate:a", 0.0, 1.2)
	joy.queue_redraw()


func _draw_joystick() -> void:
	if mode != "fp" or joy_index == -1:
		return
	joy.draw_circle(joy_center, 64.0, Color(1, 1, 1, 0.14))
	joy.draw_arc(joy_center, 64.0, 0, TAU, 48, Color(1, 1, 1, 0.45), 2.0, true)
	joy.draw_circle(joy_pos, 26.0, Color(1, 1, 1, 0.55))


# ---------------------------------------------------------------- 输入
func _unhandled_input(e: InputEvent) -> void:
	if e is InputEventMouse and e.device == InputEvent.DEVICE_ID_EMULATION:
		return  # 触屏模拟出的鼠标事件，已由触屏分支处理
	if e is InputEventScreenTouch:
		_on_touch(e)
	elif e is InputEventScreenDrag:
		_on_drag(e)
	elif e is InputEventMouseButton:
		if e.pressed:
			mouse_buttons |= 1 << e.button_index
		else:
			mouse_buttons &= ~(1 << e.button_index)
		if mode == "god" and e.pressed:
			if e.button_index == MOUSE_BUTTON_WHEEL_UP:
				g_dist = clamp(g_dist * 0.9, 8.0, 900.0)
			elif e.button_index == MOUSE_BUTTON_WHEEL_DOWN:
				g_dist = clamp(g_dist * 1.1, 8.0, 900.0)
	elif e is InputEventMouseMotion:
		if mouse_buttons & (1 << MOUSE_BUTTON_LEFT):
			_rotate_view(e.relative)
		elif mode == "god" and mouse_buttons & ((1 << MOUSE_BUTTON_RIGHT) | (1 << MOUSE_BUTTON_MIDDLE)):
			_pan(e.relative)


func _on_touch(e: InputEventScreenTouch) -> void:
	if e.pressed:
		touches[e.index] = e.position
		if mode == "fp":
			if e.position.x < get_viewport().get_visible_rect().size.x * 0.45 and joy_index == -1:
				joy_index = e.index
				joy_center = e.position
				joy_pos = e.position
			elif look_index == -1:
				look_index = e.index
	else:
		touches.erase(e.index)
		if e.index == joy_index:
			joy_index = -1
			move_vec = Vector2.ZERO
		if e.index == look_index:
			look_index = -1
	joy.queue_redraw()


func _on_drag(e: InputEventScreenDrag) -> void:
	var prev: Vector2 = touches.get(e.index, e.position - e.relative)
	touches[e.index] = e.position
	if mode == "fp":
		if e.index == joy_index:
			var d := e.position - joy_center
			if d.length() > 64.0:
				d = d.normalized() * 64.0
			joy_pos = joy_center + d
			move_vec = d / 64.0
			joy.queue_redraw()
		elif e.index == look_index:
			_rotate_view(e.relative)
		return
	if touches.size() == 1:
		_rotate_view(e.relative)
	elif touches.size() >= 2:
		var keys := touches.keys()
		var other: Vector2 = touches[keys[0] if keys[0] != e.index else keys[1]]
		var before := prev.distance_to(other)
		var after := e.position.distance_to(other)
		if before > 1.0:
			g_dist = clamp(g_dist * before / max(after, 1.0), 8.0, 900.0)
		_pan(e.relative * 0.5)


func _rotate_view(rel: Vector2) -> void:
	if mode == "fp":
		yaw -= rel.x * 0.0045
		pitch = clamp(pitch - rel.y * 0.0045, deg_to_rad(-80), deg_to_rad(80))
	else:
		g_yaw -= rel.x * 0.006
		g_pitch = clamp(g_pitch - rel.y * 0.006, deg_to_rad(-88), deg_to_rad(10))


func _pan(rel: Vector2) -> void:
	var b := Basis(Vector3.UP, g_yaw)
	g_target += (b * Vector3(-rel.x, 0, -rel.y)) * g_dist * 0.0016


# ---------------------------------------------------------------- 每帧
func _process(dt: float) -> void:
	for s in spinners:
		s[0].rotate_object_local(Vector3.UP, s[1] * dt)
	_update_swirl(Time.get_ticks_msec() / 1000.0)
	if mode == "fp":
		cam.global_transform = Transform3D(Basis(Vector3.UP, yaw) * Basis(Vector3.RIGHT, pitch), feet + Vector3(0, EYE, 0))
	else:
		var b := Basis(Vector3.UP, g_yaw) * Basis(Vector3.RIGHT, g_pitch)
		cam.global_transform = Transform3D(b, g_target + b * Vector3(0, 0, g_dist))
	if shot_path != "":
		shot_frames -= 1
		if shot_frames == 0:
			get_viewport().get_texture().get_image().save_png(shot_path)
			print("[xianxia] shot ", shot_path)
			get_tree().quit()


func _physics_process(dt: float) -> void:
	if mode != "fp":
		return
	if space == null:
		space = get_world_3d().direct_space_state
	var mv := move_vec
	var kb := Vector2(float(Input.is_key_pressed(KEY_D)) - float(Input.is_key_pressed(KEY_A)),
		float(Input.is_key_pressed(KEY_S)) - float(Input.is_key_pressed(KEY_W)))
	if kb != Vector2.ZERO:
		mv = kb.normalized()
	var step := (Basis(Vector3.UP, yaw) * Vector3(mv.x, 0, mv.y)) * WALK * dt
	var next := feet + step
	for o in obstacles:
		var d := Vector2(next.x, next.z) - (o[0] as Vector2)
		if d.length() < o[1] and next.y < o[2]:
			var push: Vector2 = (o[0] as Vector2) + d.normalized() * float(o[1])
			next.x = push.x
			next.z = push.y
	var hit: Variant = _ground(next)
	if hit != null and hit - feet.y > 0.6:
		next = Vector3(feet.x, feet.y, feet.z)  # 太高，挡住
		hit = _ground(next)
	feet = next
	if hit != null and hit >= feet.y - 0.7:
		feet.y = move_toward(feet.y, hit, 6.0 * dt) if hit > feet.y else hit
		vel_y = 0.0
	else:
		vel_y -= 9.8 * dt
		feet.y += vel_y * dt
	if feet.y < -30.0:
		_respawn()


func _ground(p: Vector3) -> Variant:
	var q := PhysicsRayQueryParameters3D.create(p + Vector3(0, 1.2, 0), p - Vector3(0, 8, 0))
	var r := space.intersect_ray(q)
	return r.position.y if r else null


# ---------------------------------------------------------------- 截图（验证用）
func _parse_args() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--shot="):
			shot_path = a.substr(7)
			shot_frames = 6
		elif a == "--god":
			mode = "god"
			_apply_mode()
		elif a.begins_with("--walk="):
			feet = start_feet + Basis(Vector3.UP, start_yaw) * Vector3(0, 0, -float(a.substr(7)))
			feet.y = 20.0
