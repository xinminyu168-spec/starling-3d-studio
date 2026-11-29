extends Node3D
## 仙阶 App 外壳：三个场景（仙阶 / 风蚀之境 / 碎域）× 两种视角。
## 界面只有两个按钮：左上角切换场景，右上角切换视角（漫游 = 第一人称，全局 = 上帝视角）。
## 漫游：左半屏拖动行走，右半屏拖动环顾；全局：单指旋转，双指缩放与平移。桌面可用 WASD + 鼠标。

const SCENES := ["res://scenes/xianxia.gd", "res://scenes/desert.gd", "res://scenes/shattered.gd"]

var world: XScene
var scene_index := 0
var space: PhysicsDirectSpaceState3D
var cam: Camera3D
var mode := "fp"
var mode_button: Button
var scene_button: Button
var joy: Control
var hint: Label
var veil: ColorRect

var feet := Vector3.ZERO
var vel_y := 0.0
var yaw := 0.0
var pitch := 0.0
var g_target := Vector3.ZERO
var g_yaw := 0.0
var g_pitch := 0.0
var g_dist := 150.0

var touches := {}
var joy_index := -1
var look_index := -1
var joy_center := Vector2.ZERO
var joy_pos := Vector2.ZERO
var move_vec := Vector2.ZERO
var mouse_buttons := 0
var shot_path := ""
var shot_frames := 0
var cam_override := []  # 验证用：--cam=x,y,z,tx,ty,tz 固定机位


func _ready() -> void:
	cam = Camera3D.new()
	cam.near = 0.1
	add_child(cam)
	_setup_ui()
	var start := 0
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--scene="):
			start = clampi(int(a.substr(8)), 0, SCENES.size() - 1)
	_load_scene(start)
	_parse_args()


func _load_scene(i: int) -> void:
	scene_index = i
	if world:
		remove_child(world)
		world.queue_free()
	world = load(SCENES[i]).new()
	add_child(world)
	world.build()
	cam.fov = world.cam_fov
	cam.far = world.cam_far
	scene_button.text = world.title
	_respawn()
	g_target = world.god_target
	g_yaw = world.god_yaw
	g_pitch = world.god_pitch
	g_dist = world.god_dist
	space = null
	_apply_mode()


func _respawn() -> void:
	feet = world.fp_feet
	vel_y = 0.0
	yaw = world.fp_yaw
	pitch = world.fp_pitch


# ---------------------------------------------------------------- 界面
func _pill(text: String) -> Button:
	var b := Button.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.93, 0.95, 0.94, 0.72)
	sb.set_corner_radius_all(23)
	sb.border_color = Color("#B8863B")
	sb.set_border_width_all(1)
	sb.content_margin_left = 18
	sb.content_margin_right = 18
	for st in ["normal", "hover", "pressed", "focus"]:
		b.add_theme_stylebox_override(st, sb)
	for st in ["font_color", "font_hover_color", "font_pressed_color"]:
		b.add_theme_color_override(st, Color("#1C2B2E"))
	b.add_theme_font_size_override("font_size", 18)
	b.offset_top = 20
	b.offset_bottom = 66
	return b


func _setup_ui() -> void:
	var layer := CanvasLayer.new()
	add_child(layer)
	joy = Control.new()
	joy.set_anchors_preset(Control.PRESET_FULL_RECT)
	joy.mouse_filter = Control.MOUSE_FILTER_IGNORE
	joy.draw.connect(_draw_joystick)
	layer.add_child(joy)
	mode_button = _pill("全局")
	mode_button.anchor_left = 1.0
	mode_button.anchor_right = 1.0
	mode_button.offset_left = -132
	mode_button.offset_right = -20
	mode_button.pressed.connect(_toggle_mode)
	layer.add_child(mode_button)
	scene_button = _pill("仙阶")
	scene_button.offset_left = 20
	scene_button.offset_right = 170
	scene_button.pressed.connect(_switch_scene)
	layer.add_child(scene_button)
	hint = Label.new()
	hint.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	hint.offset_top = -64
	hint.offset_left = -240
	hint.offset_right = 240
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hint.add_theme_color_override("font_color", Color(1, 1, 1, 0.85))
	hint.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.35))
	hint.add_theme_font_size_override("font_size", 16)
	layer.add_child(hint)
	veil = ColorRect.new()
	veil.set_anchors_preset(Control.PRESET_FULL_RECT)
	veil.color = Color(0.05, 0.06, 0.08, 0.0)
	veil.mouse_filter = Control.MOUSE_FILTER_IGNORE
	layer.add_child(veil)


func _toggle_mode() -> void:
	mode = "god" if mode == "fp" else "fp"
	_apply_mode()


func _switch_scene() -> void:
	## 淡出 → 换场景 → 淡入，掩盖加载停顿
	var tw := create_tween()
	tw.tween_property(veil, "color:a", 1.0, 0.25)
	tw.tween_callback(func(): _load_scene((scene_index + 1) % SCENES.size()))
	tw.tween_property(veil, "color:a", 0.0, 0.45)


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
				g_dist = clamp(g_dist * 0.9, 6.0, world.god_max_dist)
			elif e.button_index == MOUSE_BUTTON_WHEEL_DOWN:
				g_dist = clamp(g_dist * 1.1, 6.0, world.god_max_dist)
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
			g_dist = clamp(g_dist * before / max(after, 1.0), 6.0, world.god_max_dist)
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
	if mode == "fp":
		cam.global_transform = Transform3D(Basis(Vector3.UP, yaw) * Basis(Vector3.RIGHT, pitch), feet + Vector3(0, world.eye, 0))
	else:
		var b := Basis(Vector3.UP, g_yaw) * Basis(Vector3.RIGHT, g_pitch)
		cam.global_transform = Transform3D(b, g_target + b * Vector3(0, 0, g_dist))
	if cam_override.size() == 6:
		cam.look_at_from_position(Vector3(cam_override[0], cam_override[1], cam_override[2]),
			Vector3(cam_override[3], cam_override[4], cam_override[5]), Vector3.UP)
	world.tick(dt, cam)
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
	var step := (Basis(Vector3.UP, yaw) * Vector3(mv.x, 0, mv.y)) * world.walk_speed * dt
	var next := feet + step
	for o in world.obstacles:
		var c: Vector2 = o[0]
		var d := Vector2(next.x, next.z) - c
		if d.length() < float(o[1]) and next.y < float(o[2]):
			var push: Vector2 = c + d.normalized() * float(o[1])
			next.x = push.x
			next.z = push.y
	var hit: Variant = _ground(next)
	if hit != null and hit - feet.y > 0.6:
		next = feet
		hit = _ground(next)
	feet = next
	if hit != null and hit >= feet.y - 0.7:
		feet.y = move_toward(feet.y, hit, 6.0 * dt) if hit > feet.y else hit
		vel_y = 0.0
	else:
		vel_y -= 9.8 * dt
		feet.y += vel_y * dt
	if feet.y < world.respawn_y:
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
		elif a.begins_with("--cam="):
			cam_override = Array(a.substr(6).split_floats(","))
		elif a.begins_with("--fov="):
			cam.fov = float(a.substr(6))
		elif a == "--god":
			mode = "god"
			_apply_mode()
