extends Node3D
## 仙阶 App 外壳：六个场景 × 三种视角（漫游 / 飞行 / 全局）。
## 左上角切换场景（下方是该场景的专属按钮），右上角切换视角、设置（画质、导出）。
## 漫游：左半屏拖动行走，右半屏拖动环顾；走到浮岛、道路的缺口边会被挡住，不会掉下去。
## 飞行：无重力，沿视线方向飞，右下「升 / 降」；与地面保持净空，不穿地。
## 全局：单指旋转，双指缩放与平移。桌面：WASD 移动，Q / E 下降 / 上升，鼠标拖动环顾。

## 场景列表：原生场景是脚本路径；网页场景（导入入口）是 {"web": 单文件 HTML, "title": 名字}，在安卓内置浏览器里原样运行
var SCENES := ["res://scenes/xianxia.gd", "res://scenes/desert.gd", "res://scenes/shattered.gd",
	"res://scenes/spore.gd", "res://scenes/ferro.gd", {"web": "res://data/web/tide.html", "title": "潮痕之境"}]
const IMPORTED := "user://imported"
const MODES := ["fp", "fly", "god"]
const MODE_NAMES := {"fp": "漫游", "fly": "飞行", "god": "全局"}
const RADIUS := 0.35     # 胶囊半径
const MAX_RISE := 0.6    # 一步能迈上的高度
const MAX_DROP := 1.2    # 一步能走下的落差；更深就是悬崖，挡住
const FLY_CLEAR := 0.6   # 飞行时与地面、障碍保持的净空

var world: XScene
var scene_index := 0
var space: PhysicsDirectSpaceState3D
var cam: Camera3D
var mode := "fp"
var mode_button: Button
var scene_button: Button
var settings_button: Button
var settings_panel: PanelContainer
var quality_buttons := {}
var quality := "high"
const SETTINGS := "user://settings.cfg"
var joy: Control
var hint: Label
var veil: ColorRect
var ui_layer: CanvasLayer
var placer: XPlacer
var place_button: Button
var fps_label: Label
var tap_start := {}             # 触点 → [位置, 时间]：识别「轻点」用于选中放置的物品

var feet := Vector3.ZERO
var vel_y := 0.0
var safe_feet := Vector3.ZERO   # 最近一个四周都有地面的落脚点
var blocked_frames := 0         # 测试用：被悬崖边挡住的帧数
var fly_vel := Vector3.ZERO
var fly_up := 0.0               # 飞行升降：1 升、-1 降
var fly_panel: HBoxContainer
var action_box: VBoxContainer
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
	var cf := ConfigFile.new()
	if cf.load(SETTINGS) == OK:
		quality = str(cf.get_value("graphics", "quality", "high"))
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--quality="):
			quality = a.substr(10)
	_load_imported()
	var snap: Variant = null
	if FileAccess.file_exists("res://snapshot.json"):   # 场景包模式：只有导出的那个场景，并恢复导出那一刻的状态
		snap = JSON.parse_string(FileAccess.get_file_as_string("res://snapshot.json"))
		SCENES = [snap.scene]
		quality = str(snap.get("quality", quality))
	_setup_ui()
	var start := 0
	var cf2 := ConfigFile.new()
	if snap == null and cf2.load(SETTINGS) == OK:   # 记住上次看的场景
		start = clampi(int(cf2.get_value("app", "scene", 0)), 0, SCENES.size() - 1)
		fps_label.visible = bool(cf2.get_value("view", "fps", false))
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--scene="):
			start = clampi(int(a.substr(8)), 0, SCENES.size() - 1)
	_load_scene(start)
	if snap != null:
		world.restore(snap.get("state", {}))
		var f: Array = snap.feet
		feet = Vector3(f[0], f[1], f[2])
		yaw = snap.camera[3]
		pitch = snap.camera[4]
		var g: Array = snap.god
		g_target = Vector3(g[0], g[1], g[2])
		g_yaw = g[3]
		g_pitch = g[4]
		g_dist = g[5]
		_set_mode(str(snap.mode))
	_parse_args()


func _load_scene(i: int) -> void:
	scene_index = i
	if world:
		remove_child(world)
		world.queue_free()
	var entry: Variant = SCENES[i]
	if entry is Dictionary:
		world = load("res://scenes/web.gd").new()
		world.html_path = entry.web
		world.title = entry.title
	else:
		world = load(entry).new()
	if action_box:
		for c in action_box.get_children():
			c.queue_free()
	add_child(world)
	world.build()
	_apply_quality()
	cam.fov = world.cam_fov + _fov_offset()
	cam.far = world.cam_far
	cam.near = world.cam_near
	scene_button.text = world.title
	var is_web := entry is Dictionary
	mode_button.visible = not is_web   # 网页场景的视角、步行、飞行都在网页自己的界面里
	place_button.visible = not is_web
	if is_web:
		mode = "fp"
	var key := "" if is_web else String(entry).get_file().get_basename()
	placer.attach(null if is_web else world, key)
	_save_setting("app", "scene", i)
	for a in world.actions:
		var b := _pill(a[0])
		b.custom_minimum_size = Vector2(0, 40)
		b.add_theme_font_size_override("font_size", 15)
		b.pressed.connect(a[1].bind(b))
		action_box.add_child(b)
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
	fly_vel = Vector3.ZERO
	yaw = world.fp_yaw
	pitch = world.fp_pitch
	if is_inside_tree() and get_world_3d():
		space = get_world_3d().direct_space_state
		var g: Variant = _ground_at(feet, 60.0)
		if g != null:
			feet.y = g  # 出生点直接落在地面上
	safe_feet = feet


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
	ui_layer = layer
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
	settings_button = _pill("设置")
	settings_button.anchor_left = 1.0
	settings_button.anchor_right = 1.0
	settings_button.offset_left = -244
	settings_button.offset_right = -144
	settings_button.pressed.connect(func(): settings_panel.visible = not settings_panel.visible)
	layer.add_child(settings_button)
	_setup_settings(layer)
	place_button = _pill("放置")
	place_button.anchor_left = 1.0
	place_button.anchor_right = 1.0
	place_button.offset_left = -356
	place_button.offset_right = -256
	place_button.pressed.connect(func():
		settings_panel.visible = false
		placer.toggle_library())
	layer.add_child(place_button)
	placer = XPlacer.new()
	add_child(placer)
	placer.setup(self, layer)
	fps_label = Label.new()
	fps_label.anchor_left = 0.5
	fps_label.anchor_right = 0.5
	fps_label.offset_top = 30
	fps_label.offset_left = -60
	fps_label.offset_right = 60
	fps_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	fps_label.add_theme_color_override("font_color", Color(1, 1, 1, 0.9))
	fps_label.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.5))
	fps_label.add_theme_font_size_override("font_size", 15)
	fps_label.visible = false
	layer.add_child(fps_label)
	action_box = VBoxContainer.new()
	action_box.offset_left = 20
	action_box.offset_top = 76
	action_box.add_theme_constant_override("separation", 8)
	layer.add_child(action_box)
	fly_panel = HBoxContainer.new()
	fly_panel.anchor_left = 1.0
	fly_panel.anchor_right = 1.0
	fly_panel.anchor_top = 1.0
	fly_panel.anchor_bottom = 1.0
	fly_panel.offset_left = -236
	fly_panel.offset_right = -20
	fly_panel.offset_top = -150
	fly_panel.offset_bottom = -82
	fly_panel.add_theme_constant_override("separation", 16)
	for spec in [["降", -1.0], ["升", 1.0]]:
		var b := _pill(spec[0])
		b.custom_minimum_size = Vector2(100, 64)
		b.add_theme_font_size_override("font_size", 22)
		b.button_down.connect(func(): fly_up = spec[1])
		b.button_up.connect(func(): fly_up = 0.0)
		fly_panel.add_child(b)
	fly_panel.visible = false
	layer.add_child(fly_panel)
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


func _setup_settings(layer: CanvasLayer) -> void:
	## 设置面板：画质两档。高品质 = 所有效果全开；流畅 = 降低分辨率与特效数量、更省电。
	settings_panel = PanelContainer.new()
	settings_panel.anchor_left = 1.0
	settings_panel.anchor_right = 1.0
	settings_panel.offset_left = -380
	settings_panel.offset_right = -20
	settings_panel.offset_top = 78
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.93, 0.95, 0.94, 0.92)
	sb.set_corner_radius_all(18)
	sb.border_color = Color("#B8863B")
	sb.set_border_width_all(1)
	sb.set_content_margin_all(16)
	settings_panel.add_theme_stylebox_override("panel", sb)
	settings_panel.visible = false
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 10)
	settings_panel.add_child(box)
	var title := Label.new()
	title.text = "画质"
	title.add_theme_color_override("font_color", Color("#1C2B2E"))
	title.add_theme_font_size_override("font_size", 18)
	box.add_child(title)
	for spec in [["high", "高品质", "所有效果全开：动态天空、体积沙尘与光束、风蚀掉渣、全部粒子、阴影与屏幕空间反射"],
			["low", "流畅", "降低渲染分辨率与粒子数量、沙尘步数，关闭部分后期，更省电不卡顿"]]:
		var b := Button.new()
		b.text = "%s\n%s" % [spec[1], spec[2]]
		b.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.focus_mode = Control.FOCUS_NONE
		b.custom_minimum_size = Vector2(320, 0)
		b.add_theme_font_size_override("font_size", 15)
		b.pressed.connect(func(): _set_quality(spec[0]))
		box.add_child(b)
		quality_buttons[spec[0]] = b
	var t2 := Label.new()
	t2.text = "场景"
	t2.add_theme_color_override("font_color", Color("#1C2B2E"))
	t2.add_theme_font_size_override("font_size", 18)
	box.add_child(t2)
	for spec2 in [["导入（网页场景 / 模型 / 图片）", _import_scene], ["导出当前场景（场景包 + GLB）", _export_scene]]:
		var b2 := Button.new()
		b2.text = spec2[0]
		b2.focus_mode = Control.FOCUS_NONE
		b2.custom_minimum_size = Vector2(320, 44)
		b2.add_theme_font_size_override("font_size", 15)
		b2.pressed.connect(spec2[1])
		box.add_child(b2)
	var hint2 := Label.new()
	hint2.text = "网页 .html　模型 .glb .gltf .fbx .obj .stl .ply\n图片 .png .jpg .webp .bmp .tga"
	hint2.add_theme_color_override("font_color", Color(0.11, 0.17, 0.18, 0.7))
	hint2.add_theme_font_size_override("font_size", 12)
	hint2.custom_minimum_size = Vector2(320, 0)
	box.add_child(hint2)
	var t3 := Label.new()
	t3.text = "工具"
	t3.add_theme_color_override("font_color", Color("#1C2B2E"))
	t3.add_theme_font_size_override("font_size", 18)
	box.add_child(t3)
	var grid := GridContainer.new()
	grid.columns = 3
	grid.add_theme_constant_override("h_separation", 8)
	grid.add_theme_constant_override("v_separation", 8)
	box.add_child(grid)
	for spec3 in [["截图", _screenshot], ["隐藏界面\n(双击恢复)", _hide_ui], ["帧率", _toggle_fps]]:
		var b3 := Button.new()
		b3.text = spec3[0]
		b3.focus_mode = Control.FOCUS_NONE
		b3.custom_minimum_size = Vector2(100, 44)
		b3.add_theme_font_size_override("font_size", 15)
		b3.pressed.connect(spec3[1])
		grid.add_child(b3)
	var fov_row := HBoxContainer.new()
	var fl := Label.new()
	fl.text = "视野"
	fl.add_theme_color_override("font_color", Color("#1C2B2E"))
	fov_row.add_child(fl)
	var sl := HSlider.new()
	sl.min_value = -20
	sl.max_value = 30
	sl.step = 1
	sl.value = _fov_offset()
	sl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sl.custom_minimum_size = Vector2(240, 36)
	sl.value_changed.connect(func(v: float):
		_save_setting("view", "fov_offset", v)
		if world:
			cam.fov = world.cam_fov + v)
	fov_row.add_child(sl)
	box.add_child(fov_row)
	layer.add_child(settings_panel)
	_style_quality_buttons()


func _style_quality_buttons() -> void:
	for k in quality_buttons:
		var b: Button = quality_buttons[k]
		var sb := StyleBoxFlat.new()
		var on: bool = k == quality
		sb.bg_color = Color("#1C2B2E") if on else Color(1, 1, 1, 0.6)
		sb.set_corner_radius_all(12)
		sb.set_content_margin_all(12)
		for st in ["normal", "hover", "pressed", "focus"]:
			b.add_theme_stylebox_override(st, sb)
		var fc := Color("#F2EFE6") if on else Color("#1C2B2E")
		for st in ["font_color", "font_hover_color", "font_pressed_color"]:
			b.add_theme_color_override(st, fc)


func _set_quality(q: String) -> void:
	quality = q
	var cf := ConfigFile.new()
	cf.set_value("graphics", "quality", q)
	cf.save(SETTINGS)
	_style_quality_buttons()
	_apply_quality()
	settings_panel.visible = false


func _apply_quality() -> void:
	var hi := quality == "high"
	var vp := get_viewport()
	vp.msaa_3d = Viewport.MSAA_4X if hi else Viewport.MSAA_DISABLED
	vp.screen_space_aa = Viewport.SCREEN_SPACE_AA_DISABLED if hi else Viewport.SCREEN_SPACE_AA_FXAA
	vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_BILINEAR if hi else Viewport.SCALING_3D_MODE_FSR
	vp.scaling_3d_scale = 1.0 if hi else 0.75
	RenderingServer.directional_shadow_atlas_set_size(4096 if hi else 1024, true)
	RenderingServer.directional_soft_shadow_filter_set_quality(
		RenderingServer.SHADOW_QUALITY_SOFT_HIGH if hi else RenderingServer.SHADOW_QUALITY_HARD)
	RenderingServer.environment_set_volumetric_fog_volume_size(128 if hi else 64, 128 if hi else 64)
	RenderingServer.global_shader_parameter_set("xk_max_octaves", 8.0 if hi else 4.0)
	if world:
		world.apply_quality(hi)


func _toggle_mode() -> void:
	_set_mode(MODES[(MODES.find(mode) + 1) % MODES.size()])


func _set_mode(m: String) -> void:
	var prev := mode
	mode = m
	fly_up = 0.0
	fly_vel = Vector3.ZERO
	if m == "fp" and prev == "fly":
		vel_y = 0.0  # 从飞行落回地面：下面有地就落下去，没有就回到最近的安全点（见 _walk）
	elif m == "fly" and prev == "god":
		pass
	_apply_mode()


func _switch_scene() -> void:
	## 淡出 → 换场景 → 淡入，掩盖加载停顿
	var tw := create_tween()
	tw.tween_property(veil, "color:a", 1.0, 0.25)
	tw.tween_callback(func(): _load_scene((scene_index + 1) % SCENES.size()))
	tw.tween_property(veil, "color:a", 0.0, 0.45)


func _apply_mode() -> void:
	mode_button.text = MODE_NAMES[mode] + " ›"
	fly_panel.visible = mode == "fly"
	joy_index = -1
	look_index = -1
	move_vec = Vector2.ZERO
	touches.clear()
	hint.text = {"fp": "左侧拖动行走 · 右侧拖动环顾", "fly": "左侧拖动飞行 · 右侧环顾 · 右下升降", "god": "单指旋转 · 双指缩放与平移"}[mode]
	hint.modulate.a = 1.0
	var tw := create_tween()
	tw.tween_interval(3.0)
	tw.tween_property(hint, "modulate:a", 0.0, 1.2)
	joy.queue_redraw()


func _draw_joystick() -> void:
	if mode == "god" or joy_index == -1:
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
		if e.double_click and not ui_layer.visible:
			ui_layer.visible = true
		if e.button_index == MOUSE_BUTTON_LEFT:
			if e.pressed:
				tap_start[-1] = [e.position, Time.get_ticks_msec()]
			elif tap_start.has(-1):
				var ts: Array = tap_start[-1]
				tap_start.erase(-1)
				if e.position.distance_to(ts[0]) < 6.0:
					placer.try_select(e.position)
		if e.pressed:
			mouse_buttons |= 1 << e.button_index
		else:
			mouse_buttons &= ~(1 << e.button_index)
		if mode == "god" and e.pressed:
			if e.button_index == MOUSE_BUTTON_WHEEL_UP:
				g_dist = clamp(g_dist * 0.9, 6.0 * world.body_scale, world.god_max_dist)
			elif e.button_index == MOUSE_BUTTON_WHEEL_DOWN:
				g_dist = clamp(g_dist * 1.1, 6.0 * world.body_scale, world.god_max_dist)
	elif e is InputEventMouseMotion:
		if mouse_buttons & (1 << MOUSE_BUTTON_LEFT):
			_rotate_view(e.relative)
		elif mode == "god" and mouse_buttons & ((1 << MOUSE_BUTTON_RIGHT) | (1 << MOUSE_BUTTON_MIDDLE)):
			_pan(e.relative)


func _on_touch(e: InputEventScreenTouch) -> void:
	if not ui_layer.visible:
		if e.double_tap:
			ui_layer.visible = true   # 隐藏界面后，双击画面恢复
		return
	if e.pressed:
		tap_start[e.index] = [e.position, Time.get_ticks_msec()]
	elif tap_start.has(e.index):
		var ts: Array = tap_start[e.index]
		tap_start.erase(e.index)
		if e.position.distance_to(ts[0]) < 14.0 and Time.get_ticks_msec() - int(ts[1]) < 350:
			placer.try_select(e.position)
	if e.pressed:
		touches[e.index] = e.position
		if mode != "god":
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
	if mode != "god":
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
			g_dist = clamp(g_dist * before / max(after, 1.0), 6.0 * world.body_scale, world.god_max_dist)
		_pan(e.relative * 0.5)


func _rotate_view(rel: Vector2) -> void:
	if mode != "god":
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
	if mode != "god":
		cam.global_transform = Transform3D(Basis(Vector3.UP, yaw) * Basis(Vector3.RIGHT, pitch), feet + Vector3(0, world.eye, 0))
	else:
		var b := Basis(Vector3.UP, g_yaw) * Basis(Vector3.RIGHT, g_pitch)
		cam.global_transform = Transform3D(b, g_target + b * Vector3(0, 0, g_dist))
	if cam_override.size() == 6:
		cam.look_at_from_position(Vector3(cam_override[0], cam_override[1], cam_override[2]),
			Vector3(cam_override[3], cam_override[4], cam_override[5]), Vector3.UP)
	world.tick(dt, cam)
	if fps_label.visible:
		fps_label.text = "%d FPS" % Engine.get_frames_per_second()
	if shot_path != "":
		shot_frames -= 1
		if shot_frames == 0:
			get_viewport().get_texture().get_image().save_png(shot_path)
			print("[xianxia] shot ", shot_path)
			get_tree().quit()


func _physics_process(dt: float) -> void:
	if mode == "god":
		return
	if space == null:
		space = get_world_3d().direct_space_state
	var mv := move_vec
	var kb := Vector2(float(Input.is_key_pressed(KEY_D)) - float(Input.is_key_pressed(KEY_A)),
		float(Input.is_key_pressed(KEY_S)) - float(Input.is_key_pressed(KEY_W)))
	if kb != Vector2.ZERO:
		mv = kb.normalized()
	if mode == "fly":
		var up := fly_up
		if Input.is_key_pressed(KEY_E):
			up = 1.0
		elif Input.is_key_pressed(KEY_Q):
			up = -1.0
		_fly(dt, mv, up)
	else:
		_walk(dt, mv)


## 漫游：每一步先确认落脚点和胶囊四周都有地面；悬崖边、缺口边直接挡住，并沿 x / z 分量尝试贴边滑过。
func _walk(dt: float, mv: Vector2) -> void:
	var grounded := false
	var here: Variant = _support(feet)   # 窄缝上方也算踩在地上
	if here != null and float(here) >= feet.y - 0.7 * world.body_scale:
		grounded = true
	if grounded and mv != Vector2.ZERO:
		var step := (Basis(Vector3.UP, yaw) * Vector3(mv.x, 0, mv.y)) * world.walk_speed * dt
		var moved := false
		for s in [step, Vector3(step.x, 0, 0), Vector3(0, 0, step.z)]:
			if s.length() < 1e-5:
				continue
			var nxt: Variant = _try_step(feet, feet + s)
			if nxt != null:
				feet = nxt
				moved = true
				break
		if not moved:
			blocked_frames += 1
	here = _support(feet)
	if here != null and float(here) >= feet.y - 0.7 * world.body_scale:
		feet.y = move_toward(feet.y, float(here), 6.0 * world.body_scale * dt) if float(here) > feet.y else float(here)
		vel_y = 0.0
		safe_feet = feet
	else:
		# 脚下暂时没地（例如从飞行切回漫游）：下方有地就自由落下，没有地就回到最近的安全落脚点
		if _ground_at(feet, 500.0) == null:
			feet = safe_feet
			vel_y = 0.0
			return
		vel_y -= 9.8 * world.body_scale * dt
		feet.y += vel_y * dt
	if feet.y < world.respawn_y:
		feet = safe_feet
		vel_y = 0.0


func _try_step(from: Vector3, to: Vector3) -> Variant:
	for o in world.obstacles:
		var c: Vector2 = o[0]
		var d := Vector2(to.x, to.z) - c
		if d.length() < float(o[1]) and to.y < float(o[2]):
			return null
	if not world.walkable(to.x, to.z):
		return null
	var h: Variant = _support(Vector3(to.x, from.y, to.z))
	if h == null:
		return null
	var hf := float(h)
	var bs: float = world.body_scale
	if hf - from.y > MAX_RISE * bs or from.y - hf > MAX_DROP * bs:
		return null
	# 往前多看 0.35 m：短距离内升高超过一级台阶的高度，说明前面是墙、尖峰或陡坡，不能硬爬
	var dir := Vector3(to.x - from.x, 0, to.z - from.z)
	if dir.length() > 1e-6:
		var ahead: Variant = _ground_at(Vector3(to.x, hf, to.z) + dir.normalized() * 0.35 * bs, MAX_DROP * bs)
		if ahead != null and float(ahead) - from.y > MAX_RISE * bs:
			return null
	return Vector3(to.x, hf, to.z)


## 胶囊支撑：判定像人走路。
## · 圆周 8 个方向，从 0.35 m（胶囊半径）往外看到 0.9 m：只要这一段内有地，就不算悬空 —— 石板缝、碎片缝（≤ 约 0.6 m）跨得过去；
## · 连续一整侧（≥4 个相邻方向）都悬空，说明是悬崖或大缺口的边缘，挡住；
## · 中心正好在缝上方时，要求某一条直线的两头都有地（缝的两岸），高度取两岸的平均。
## 返回脚下高度或 null（站不住）。
const RING_REACH := [0.35, 0.6, 0.9]

func _support(p: Vector3) -> Variant:
	var bs: float = world.body_scale
	var c: Variant = _ground_at(p, MAX_DROP * bs)
	var ref := float(c) if c != null else p.y
	var hit := []
	for k in 8:
		var a := k * TAU / 8.0
		var d := Vector3(cos(a), 0, sin(a))
		var g: Variant = null
		for r in RING_REACH:
			var gg: Variant = _ground_at(Vector3(p.x, ref, p.z) + d * r * bs, MAX_DROP * bs)
			if gg != null and absf(float(gg) - ref) <= MAX_DROP * bs:
				g = gg
				break
		hit.append(g)
	var longest := 0
	for k in 8:
		if hit[k] == null and hit[(k + 7) % 8] != null:
			var n := 0
			while n < 8 and hit[(k + n) % 8] == null:
				n += 1
			longest = maxi(longest, n)
	if hit.count(null) == 8:
		longest = 8
	if longest >= 4:
		return null
	if c != null:
		return c
	for k in 4:  # 中心在缝上：找一条两岸都有地的直线
		var a1: Variant = hit[k]
		var a2: Variant = hit[k + 4]
		if a1 != null and a2 != null and absf(float(a1) - float(a2)) <= MAX_RISE * bs:
			return (float(a1) + float(a2)) * 0.5
	return null


## 飞行：沿视线方向（含俯仰）移动 + 升降；速度随离地高度加快；沿运动方向射线检测，保持净空不穿地、不穿岩柱。
func _fly(dt: float, mv: Vector2, up: float) -> void:
	var b := Basis(Vector3.UP, yaw) * Basis(Vector3.RIGHT, pitch)
	var dir := b * Vector3(mv.x, 0, mv.y) + Vector3.UP * up
	var g: Variant = _ground_at(feet, 400.0)
	var fs: Vector2 = world.fly_speed
	var alt := feet.y - float(g) if g != null else 30.0 * world.body_scale
	var speed := clampf(fs.x + alt * 0.35, fs.x, fs.y)
	var want := dir.limit_length(1.0) * speed
	fly_vel = fly_vel.lerp(want, 1.0 - exp(-dt * 5.0))
	var delta := fly_vel * dt
	if delta.length() < 1e-6:
		return
	var eye := Vector3(0, world.eye, 0)
	var clear: float = FLY_CLEAR * world.body_scale
	var q := PhysicsRayQueryParameters3D.create(feet + eye, feet + eye + delta + delta.normalized() * clear)
	var hit := space.intersect_ray(q)
	if hit:
		var n: Vector3 = hit.normal
		delta -= n * delta.dot(n)  # 撞到面：沿面滑动
	var nxt := feet + delta
	for o in world.obstacles:
		var c: Vector2 = o[0]
		var d := Vector2(nxt.x, nxt.z) - c
		var rr := float(o[1]) + clear
		if d.length() < rr and nxt.y < float(o[2]):
			var push: Vector2 = c + d.normalized() * rr
			nxt.x = push.x
			nxt.z = push.y
	var gn: Variant = _ground_at(nxt, 400.0)
	if gn != null and nxt.y < float(gn):
		nxt.y = float(gn)  # 眼睛始终在地面以上 eye 米
	nxt.y = clampf(nxt.y, maxf(world.fly_floor, world.respawn_y + 2.0 * world.body_scale), world.fly_ceiling)
	# 水平范围：不飞出场景（离场景中心超过全局视角最大距离的 0.8 倍就挡住）
	var c0: Vector3 = world.god_target
	var off := Vector2(nxt.x - c0.x, nxt.z - c0.z)
	var lim: float = world.god_max_dist * 0.8
	if off.length() > lim:
		off = off.normalized() * lim
		nxt.x = c0.x + off.x
		nxt.z = c0.z + off.y
	feet = nxt


## 地面高度：场景提供解析高度时用解析值（液面、潮痕高度场），否则向下打射线。depth = 往下找多深
func _ground_at(p: Vector3, depth: float) -> Variant:
	var best: Variant = null
	if world.analytic_ground:
		var h: Variant = world.ground_height(p.x, p.z)
		if h != null and float(h) >= p.y - depth and float(h) <= p.y + 1.2 * world.body_scale:
			best = h
		if placer.items.is_empty():
			return best
	if space == null:
		return best
	# 物理射线：场景本身的地面，以及放置的平台、台阶、建筑
	var q := PhysicsRayQueryParameters3D.create(p + Vector3(0, 1.2 * world.body_scale, 0), p - Vector3(0, depth, 0))
	var r := space.intersect_ray(q)
	if r and (best == null or r.position.y > float(best)):
		return r.position.y
	return best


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
		elif a == "--settings":
			settings_panel.visible = true
		elif a == "--god":
			_set_mode("god")
		elif a == "--fly":
			_set_mode("fly")


# ---------------------------------------------------------------- 导入入口：网页场景
## 导入过的网页场景存在 user://imported/，下次启动自动出现在场景列表里
func _load_imported() -> void:
	var d := DirAccess.open(IMPORTED)
	if d == null:
		return
	for f in d.get_files():
		if f.ends_with(".html") or f.ends_with(".htm"):
			SCENES.append({"web": IMPORTED + "/" + f, "title": f.get_basename()})


func _import_scene() -> void:
	settings_panel.visible = false
	if DisplayServer.has_feature(DisplayServer.FEATURE_NATIVE_DIALOG_FILE):
		# 不设过滤：安卓上 .glb / .fbx 等没有标准 MIME 类型，设了反而选不中；选中后按扩展名或文件头识别
		DisplayServer.file_dialog_show("导入网页场景 / 模型 / 图片", "", "", false, DisplayServer.FILE_DIALOG_MODE_OPEN_FILE,
			PackedStringArray(), _on_import_picked)
		return
	# 退路：系统没有文件选择器时，读取「下载/仙阶场景」文件夹里的全部可导入文件
	var dir := OS.get_system_dir(OS.SYSTEM_DIR_DOWNLOADS).path_join("仙阶场景")
	var d := DirAccess.open(dir)
	var paths := PackedStringArray()
	if d:
		for f in d.get_files():
			if XImporter.kind_of(f.get_extension().to_lower()) != "":
				paths.append(dir.path_join(f))
	if paths.is_empty():
		_notice("把文件放进「下载/仙阶场景」文件夹，再点一次导入")
		return
	for p in paths:
		_on_import_picked(true, PackedStringArray([p]), 0)


func _on_import_picked(ok: bool, paths: PackedStringArray, _filter: int) -> void:
	if not ok or paths.is_empty():
		return
	var src := paths[0]
	var bytes := FileAccess.get_file_as_bytes(src)
	if bytes.is_empty():
		_notice("读取失败：%s" % src)
		return
	DirAccess.make_dir_recursive_absolute(IMPORTED)
	var ext := src.get_extension().to_lower()
	if XImporter.kind_of(ext) == "":
		ext = XImporter.sniff(bytes)
	var kind := XImporter.kind_of(ext)
	if kind == "":
		_notice("不支持这种文件。支持：网页 .html，模型 .glb .gltf .fbx .obj .stl .ply，图片 .png .jpg .webp")
		return
	var name := src.get_file().get_basename().uri_decode()
	if name.is_empty() or name.contains("/") or name.contains(":") or name.contains("%"):
		name = "导入_%d" % Time.get_unix_time_from_system()
	if kind != "web":
		var res := XImporter.import_model(src, bytes, ext, name)
		_notice(res.message)
		if res.ok and placer.world != null:
			placer.cache.erase(res.path)
			placer.place("", res.path)   # 直接放到面前
		return
	var dst := IMPORTED + "/" + name + ".html"
	var f := FileAccess.open(dst, FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	var found := -1
	for i in SCENES.size():
		if SCENES[i] is Dictionary and SCENES[i].web == dst:
			found = i
	if found < 0:
		SCENES.append({"web": dst, "title": name})
		found = SCENES.size() - 1
	_notice("已导入「%s」" % name)
	_load_scene(found)


func _save_setting(sec: String, k: String, v: Variant) -> void:
	var cf := ConfigFile.new()
	cf.load(SETTINGS)
	cf.set_value(sec, k, v)
	cf.save(SETTINGS)


func _fov_offset() -> float:
	var cf := ConfigFile.new()
	if cf.load(SETTINGS) == OK:
		return float(cf.get_value("view", "fov_offset", 0.0))
	return 0.0


## 截图：先藏起界面，存到「图片/仙阶」（不能写就退回「下载/仙阶导出」或应用目录）
func _screenshot() -> void:
	settings_panel.visible = false
	ui_layer.visible = false
	await RenderingServer.frame_post_draw
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	ui_layer.visible = true
	var stamp := Time.get_datetime_string_from_system().replace(":", "").replace("T", "_").replace("-", "")
	var fname := "仙阶_%s_%s.png" % [world.title, stamp]
	for base in [OS.get_system_dir(OS.SYSTEM_DIR_PICTURES).path_join("仙阶"), OS.get_system_dir(OS.SYSTEM_DIR_DOWNLOADS).path_join("仙阶导出"), OS.get_user_data_dir().path_join("screenshots")]:
		if base.begins_with("/仙阶") or base == "仙阶":
			continue
		DirAccess.make_dir_recursive_absolute(base)
		if img.save_png(base.path_join(fname)) == OK:
			_notice("截图已保存：%s" % base.path_join(fname))
			return
	_notice("截图保存失败")


func _hide_ui() -> void:
	settings_panel.visible = false
	ui_layer.visible = false
	placer.deselect()


func _toggle_fps() -> void:
	fps_label.visible = not fps_label.visible
	_save_setting("view", "fps", fps_label.visible)
	settings_panel.visible = false


func _notice(text: String) -> void:
	hint.text = text
	hint.modulate.a = 1.0
	var tw := create_tween()
	tw.tween_interval(3.5)
	tw.tween_property(hint, "modulate:a", 0.0, 1.0)


func _export_scene() -> void:
	settings_panel.visible = false
	_notice("正在导出……")
	await get_tree().process_frame
	var r: Dictionary = await XExporter.export_scene(self, world)
	_notice(r.message)
