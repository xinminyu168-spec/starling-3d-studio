extends Node3D
## 仙阶 App 外壳：六个场景 × 三种视角（漫游 / 飞行 / 全局）。
## 左上角切换场景（下方是该场景的专属按钮），右上角切换视角、设置（画质、导出）。
## 漫游：左半屏拖动行走，右半屏拖动环顾；走到浮岛、道路的缺口边会被挡住，不会掉下去。
## 飞行：无重力，沿视线方向飞，右下「升 / 降」；与地面保持净空，不穿地。
## 全局：单指旋转，双指缩放与平移。桌面：WASD 移动，Q / E 下降 / 上升，鼠标拖动环顾。

## 场景列表：原生场景是脚本路径；网页场景（导入入口）是 {"web": 单文件 HTML, "title": 名字}，在安卓内置浏览器里原样运行
## v2.4 起移除「仙阶」和「潮痕之境」（真机上仙阶整屏只剩雾色、用户不满意两者的美术）；代码仍在仓库里，潮痕可以通过导入 .html 再加回来
var SCENES := ["res://scenes/desert.gd", "res://scenes/shattered.gd", "res://scenes/spore.gd", "res://scenes/ferro.gd"]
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
var settings_panel: Control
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
		switches.fps.on = fps_label.visible
		switches.fps.t = 1.0 if fps_label.visible else 0.0
		gyro_on = bool(cf2.get_value("view", "gyro", false))
		audio.music_on = bool(cf2.get_value("audio", "music", false))
		audio.ambient_on = bool(cf2.get_value("audio", "ambient", false))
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
	mode_wrap.visible = not is_web
	dock.visible = not is_web          # 网页覆盖在画面上，Dock 会被挡住；网页场景用网页自己的界面
	if is_web:
		mode = "fp"
	var key := "" if is_web else String(entry).get_file().get_basename()
	placer.attach(null if is_web else world, key)
	audio.set_scene(key)
	_close_sheets()
	_save_setting("app", "scene", i)
	for a in world.actions:
		var b := XUI.glass_button(a[0], 15)
		b.custom_minimum_size = Vector2(0, 40)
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


# ---------------------------------------------------------------- 界面（设计规范见 scripts/ui.gd：Apple HIG + Material 3）
## 布局：左上「场景」胶囊（点开是场景列表）+ 场景专属按钮；右上「漫游 / 飞行 / 全局」分段控件；
## 底部居中 Dock：放置、机位、光照、环游、录制、设置；细节都在底部面板里；结果用底部提示条反馈。
var dock: PanelContainer
var dock_items := {}
var sheets := {}
var mode_seg: XUI.Segmented
var mode_wrap: PanelContainer
var quality_seg: XUI.Segmented
var toast: PanelContainer
var top_inset := 0.0
var bottom_inset := 0.0
var side_inset := 0.0
var rec_layer: CanvasLayer
var rec_button: Button
var recorder: XRecorder
var audio: XAudio
var gyro_on := false
var touring := false
var tour_t := 0.0
var tour_path := []        # [[位置, yaw, pitch]]：机位环游的路点
var light_slider: HSlider
var light_label: Label
var switches := {}


func _view() -> Vector2:
	return get_viewport().get_visible_rect().size


## 刘海、状态栏、手势条的安全区（逻辑像素）
func _update_insets() -> void:
	if not OS.has_feature("mobile"):
		top_inset = 0.0
		bottom_inset = 0.0
		side_inset = 0.0
		return
	var win := Vector2(DisplayServer.window_get_size())
	var k := _view().y / maxf(win.y, 1.0)
	var sa := DisplayServer.get_display_safe_area()
	top_inset = maxf(sa.position.y * k, 26.0)
	bottom_inset = maxf((win.y - sa.end.y) * k, 8.0)
	side_inset = maxf(sa.position.x, win.x - sa.end.x) * k


func _setup_ui() -> void:
	_update_insets()
	var layer := CanvasLayer.new()
	ui_layer = layer
	add_child(layer)
	joy = Control.new()
	joy.set_anchors_preset(Control.PRESET_FULL_RECT)
	joy.mouse_filter = Control.MOUSE_FILTER_IGNORE
	joy.draw.connect(_draw_joystick)
	layer.add_child(joy)
	var top := 12.0 + top_inset
	var side := 16.0 + side_inset
	# 左上：场景胶囊
	scene_button = XUI.glass_button("仙阶")
	scene_button.position = Vector2(side, top)
	scene_button.alignment = HORIZONTAL_ALIGNMENT_LEFT
	scene_button.add_theme_constant_override("h_separation", 0)
	var chev := XUI.Icon.new("chevron", XUI.LABEL2)
	chev.custom_minimum_size = Vector2(18, 18)
	chev.set_anchors_preset(Control.PRESET_CENTER_RIGHT)
	chev.position = Vector2(-30, -9)
	scene_button.add_child(chev)
	for st in ["normal", "hover", "pressed"]:
		var sb: StyleBoxFlat = scene_button.get_theme_stylebox(st).duplicate()
		sb.content_margin_left = 18
		sb.content_margin_right = 38
		scene_button.add_theme_stylebox_override(st, sb)
	scene_button.pressed.connect(func(): _toggle_sheet("scenes"))
	layer.add_child(scene_button)
	action_box = VBoxContainer.new()
	action_box.position = Vector2(side, top + 56)
	action_box.add_theme_constant_override("separation", 8)
	layer.add_child(action_box)
	# 右上：视角分段控件
	mode_wrap = XUI.glass_panel(24, 3)
	mode_seg = XUI.Segmented.new(["漫游", "飞行", "全局"], 0)
	mode_seg.add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	mode_seg.changed.connect(func(i): _set_mode(MODES[i]))
	mode_wrap.add_child(mode_seg)
	mode_wrap.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	mode_wrap.grow_horizontal = Control.GROW_DIRECTION_BEGIN
	mode_wrap.position = Vector2(_view().x - side - 236, top)
	mode_wrap.custom_minimum_size = Vector2(236, 0)
	mode_wrap.offset_left = -side - 236
	mode_wrap.offset_right = -side
	mode_wrap.offset_top = top
	layer.add_child(mode_wrap)
	mode_button = Button.new()   # 兼容旧代码：可见性跟随分段控件
	mode_button.visibility_changed.connect(func(): mode_wrap.visible = mode_button.visible)
	# 顶部中间：帧率
	fps_label = XUI.label("", 13, false, true)
	fps_label.add_theme_color_override("font_color", Color(1, 1, 1, 0.92))
	fps_label.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.45))
	fps_label.set_anchors_preset(Control.PRESET_CENTER_TOP)
	fps_label.offset_top = top + 12
	fps_label.offset_left = -60
	fps_label.offset_right = 60
	fps_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	fps_label.visible = false
	layer.add_child(fps_label)
	# 底部 Dock
	dock = XUI.glass_panel(28, 6)
	var drow := HBoxContainer.new()
	drow.add_theme_constant_override("separation", 2)
	dock.add_child(drow)
	for spec in [["place", "cube", "放置"], ["bookmarks", "bookmark", "机位"], ["light", "sun", "光照"],
			["tour", "orbit", "环游"], ["record", "record", "录制"], ["settings", "gear", "设置"]]:
		var b := XUI.dock_item(spec[1], spec[2])
		var id: String = spec[0]
		b.pressed.connect(func(): _dock_pressed(id))
		drow.add_child(b)
		dock_items[id] = b
	dock.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	dock.grow_horizontal = Control.GROW_DIRECTION_BOTH
	dock.grow_vertical = Control.GROW_DIRECTION_BEGIN
	dock.offset_bottom = -(12.0 + bottom_inset)
	dock.offset_top = dock.offset_bottom
	layer.add_child(dock)
	place_button = dock_items.place
	settings_button = dock_items.settings
	# 飞行升降：右下竖排两个圆形玻璃按钮
	fly_panel = HBoxContainer.new()
	var fcol := VBoxContainer.new()
	fcol.add_theme_constant_override("separation", 12)
	fly_panel.add_child(fcol)
	for spec in [["up", 1.0], ["down", -1.0]]:
		var b := XUI.glass_button("")
		b.custom_minimum_size = Vector2(60, 60)
		for st in ["normal", "hover", "pressed"]:
			var sb: StyleBoxFlat = b.get_theme_stylebox(st).duplicate()
			sb.set_corner_radius_all(30)
			b.add_theme_stylebox_override(st, sb)
		(b.get_child(0) as ColorRect).material.set_shader_parameter("radius", 30.0)
		var ic := XUI.Icon.new(spec[0])
		ic.set_anchors_preset(Control.PRESET_FULL_RECT)
		b.add_child(ic)
		b.button_down.connect(func(): fly_up = spec[1])
		b.button_up.connect(func(): fly_up = 0.0)
		fcol.add_child(b)
	fly_panel.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	fly_panel.grow_horizontal = Control.GROW_DIRECTION_BEGIN
	fly_panel.grow_vertical = Control.GROW_DIRECTION_BEGIN
	fly_panel.offset_right = -side
	fly_panel.offset_bottom = -(100.0 + bottom_inset)
	fly_panel.offset_left = fly_panel.offset_right
	fly_panel.offset_top = fly_panel.offset_bottom
	fly_panel.visible = false
	layer.add_child(fly_panel)
	# 提示条
	toast = XUI.glass_panel(20, 0)
	var tsb: StyleBoxFlat = toast.get_theme_stylebox("panel").duplicate()
	tsb.content_margin_left = 18
	tsb.content_margin_right = 18
	tsb.content_margin_top = 10
	tsb.content_margin_bottom = 10
	toast.add_theme_stylebox_override("panel", tsb)
	hint = XUI.label("", 15)
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	toast.add_child(hint)
	toast.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	toast.grow_horizontal = Control.GROW_DIRECTION_BOTH
	toast.grow_vertical = Control.GROW_DIRECTION_BEGIN
	toast.offset_bottom = -(96.0 + bottom_inset)
	toast.offset_top = toast.offset_bottom
	toast.mouse_filter = Control.MOUSE_FILTER_IGNORE
	toast.modulate.a = 0.0
	layer.add_child(toast)
	# 底部面板
	for id in ["scenes", "settings", "light", "bookmarks"]:
		var sh := XUI.Sheet.new({"scenes": "场景", "settings": "设置", "light": "光照与时间", "bookmarks": "机位"}[id])
		sh.closed.connect(_on_sheet_closed)
		layer.add_child(sh)
		sheets[id] = sh
	settings_panel = sheets.settings
	_build_settings_sheet()
	placer = XPlacer.new()
	add_child(placer)
	placer.setup(self, layer)
	sheets["place"] = placer.sheet
	veil = ColorRect.new()
	veil.set_anchors_preset(Control.PRESET_FULL_RECT)
	veil.color = Color(0.05, 0.06, 0.08, 0.0)
	veil.mouse_filter = Control.MOUSE_FILTER_IGNORE
	layer.add_child(veil)
	# 录制中：只留一个红色停止胶囊（单独一层，隐藏主界面时也在）
	rec_layer = CanvasLayer.new()
	rec_layer.layer = 5
	rec_layer.visible = false
	add_child(rec_layer)
	rec_button = XUI.glass_button("●  0:00   停止", 15)
	rec_button.add_theme_color_override("font_color", XUI.RED)
	rec_button.set_anchors_preset(Control.PRESET_CENTER_TOP)
	rec_button.grow_horizontal = Control.GROW_DIRECTION_BOTH
	rec_button.offset_top = top
	rec_button.pressed.connect(_stop_record)
	rec_layer.add_child(rec_button)
	recorder = XRecorder.new()
	add_child(recorder)
	audio = XAudio.new()
	add_child(audio)
	get_viewport().size_changed.connect(func():
		for k in sheets:
			if sheets[k].open:
				sheets[k].fit(_view(), bottom_inset + sheets[k].lift))


func _dock_pressed(id: String) -> void:
	match id:
		"tour":
			_close_sheets()
			_start_tour()
		"record":
			_close_sheets()
			_start_record()
		"place":
			_toggle_sheet("place")
		_:
			_toggle_sheet(id)


func _close_sheets() -> void:
	for k in sheets:
		sheets[k].close()


func _toggle_sheet(id: String) -> void:
	var sh: XUI.Sheet = sheets[id]
	if sh.open:
		sh.close()
		return
	_close_sheets()
	placer.deselect()
	if world.has_method("set_overlay_visible"):
		world.set_overlay_visible(false)   # 网页盖在画面最上层：开面板时先藏起来，否则面板被挡住、无法切换场景
	match id:
		"scenes": _fill_scene_sheet()
		"light": _fill_light_sheet()
		"bookmarks": _fill_bookmark_sheet()
		"place": placer.fill_library()
	await get_tree().process_frame
	sh.lift = dock.size.y + 8.0 if dock.visible else 0.0   # 面板浮在 Dock 上方，Dock 保持可点
	sh.show_sheet(_view(), bottom_inset)


func _on_sheet_closed() -> void:
	if world and world.has_method("set_overlay_visible") and not _any_sheet_open():
		world.set_overlay_visible(true)


func _any_sheet_open() -> bool:
	for k in sheets:
		if sheets[k].open:
			return true
	return false


## 触点是否落在界面上（落在界面上的触摸不驱动摇杆和视角）
func _ui_hit(p: Vector2) -> bool:
	if not ui_layer.visible:
		return rec_layer.visible and rec_button.get_global_rect().has_point(p)
	var ctrls: Array = [dock, scene_button, mode_wrap, fly_panel, action_box, placer.edit_bar]
	for k in sheets:
		ctrls.append(sheets[k])
	for c in ctrls:
		if c is Control and (c as Control).is_visible_in_tree() and (c as Control).get_global_rect().grow(6).has_point(p):
			return true
	return false


func _fill_scene_sheet() -> void:
	var sh: XUI.Sheet = sheets.scenes
	sh.clear()
	for i in SCENES.size():
		var e: Variant = SCENES[i]
		var t: String = e.title if e is Dictionary else _scene_title(e)
		var b := XUI.button(("✓  " if i == scene_index else "     ") + t, "plain", 17)
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.custom_minimum_size = Vector2(0, 50)
		if i == scene_index:
			b.add_theme_color_override("font_color", XUI.ACCENT)
		var idx := i
		b.pressed.connect(func():
			sh.close()
			_switch_to(idx))
		sh.body.add_child(b)


const SCENE_TITLES := {"xianxia": "仙阶", "desert": "风蚀之境", "shattered": "碎域", "spore": "孢子之森", "ferro": "磁暴之域"}
func _scene_title(path: String) -> String:
	return SCENE_TITLES.get(path.get_file().get_basename(), path.get_file().get_basename())


func _build_settings_sheet() -> void:
	var b: VBoxContainer = sheets.settings.body
	b.add_child(XUI.section("画质"))
	quality_seg = XUI.Segmented.new(["高品质", "流畅"], 0 if quality == "high" else 1)
	quality_seg.changed.connect(func(i): _set_quality("high" if i == 0 else "low"))
	b.add_child(quality_seg)
	var qd := XUI.label("高品质：全部效果。流畅：降低分辨率与粒子数量，更省电。", 13, true)
	qd.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	b.add_child(qd)
	b.add_child(XUI.section("场景与文件"))
	var imp := XUI.button("导入…", "tonal", 15)
	imp.pressed.connect(_import_scene)
	b.add_child(XUI.row("导入", imp, "网页 .html · 模型 .glb .gltf .fbx .obj .stl .ply · 图片 .png .jpg .webp · 音乐 .mp3 .ogg .wav"))
	var exp := XUI.button("导出…", "tonal", 15)
	exp.pressed.connect(_export_scene)
	b.add_child(XUI.row("导出当前场景", exp, "场景包（效果一致）+ 烘焙 GLB"))
	b.add_child(XUI.section("画面"))
	var shot := XUI.button("截图", "tonal", 15)
	shot.pressed.connect(_screenshot)
	b.add_child(XUI.row("截图", shot, "存到「图片/仙阶」"))
	var hide := XUI.button("隐藏", "tonal", 15)
	hide.pressed.connect(_hide_ui)
	b.add_child(XUI.row("隐藏界面", hide, "双击画面恢复"))
	b.add_child(XUI.row("显示帧率", _switch("fps", fps_label.visible if fps_label else false, func(on):
		fps_label.visible = on
		_save_setting("view", "fps", on))))
	var sl := XUI.slider(-20, 30, 1, _fov_offset())
	sl.custom_minimum_size.x = 220
	sl.value_changed.connect(func(v: float):
		_save_setting("view", "fov_offset", v)
		if world:
			cam.fov = world.cam_fov + v)
	b.add_child(XUI.row("视野", sl))
	b.add_child(XUI.section("体感与声音"))
	b.add_child(XUI.row("陀螺仪看景", _switch("gyro", _get_setting("view", "gyro", false), func(on):
		gyro_on = on
		_save_setting("view", "gyro", on)), "转动手机环顾四周"))
	b.add_child(XUI.row("背景音乐", _switch("music", _get_setting("audio", "music", false), func(on):
		audio.set_music(on)
		_save_setting("audio", "music", on))))
	var mus := HBoxContainer.new()
	mus.add_theme_constant_override("separation", 8)
	var pick := XUI.button("选择音乐…", "tonal", 15)
	pick.pressed.connect(_import_scene)
	mus.add_child(pick)
	var builtin := XUI.button("内置", "tonal", 15)
	builtin.pressed.connect(func(): _notice(audio.clear_custom_music()))
	mus.add_child(builtin)
	b.add_child(XUI.row("自己的音乐", mus, "支持 .mp3 .ogg .wav，循环播放"))
	b.add_child(XUI.row("环境音", _switch("ambient", _get_setting("audio", "ambient", false), func(on):
		audio.set_ambient(on)
		_save_setting("audio", "ambient", on)), "风声、林间虫鸣、电磁嗡鸣（随场景）"))


func _switch(id: String, initial: bool, cb: Callable) -> XUI.Switch:
	var s := XUI.Switch.new(initial)
	s.toggled.connect(cb)
	switches[id] = s
	return s


func _get_setting(sec: String, k: String, def: Variant) -> Variant:
	var cf := ConfigFile.new()
	if cf.load(SETTINGS) == OK:
		return cf.get_value(sec, k, def)
	return def


func _set_quality(q: String) -> void:
	quality = q
	_save_setting("graphics", "quality", q)
	_apply_quality()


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
	_apply_mode()


func _switch_scene() -> void:
	_switch_to((scene_index + 1) % SCENES.size())


func _switch_to(i: int) -> void:
	## 淡出 → 换场景 → 淡入，掩盖加载停顿
	_stop_tour()
	var tw := create_tween()
	tw.tween_property(veil, "color:a", 1.0, 0.22)
	tw.tween_callback(func(): _load_scene(i))
	tw.tween_property(veil, "color:a", 0.0, 0.4)


func _apply_mode() -> void:
	mode_seg.select(MODES.find(mode), false)
	fly_panel.visible = mode == "fly" and mode_button.visible
	joy_index = -1
	look_index = -1
	move_vec = Vector2.ZERO
	touches.clear()
	if mode_button.visible:
		_notice({"fp": "左侧拖动行走 · 右侧拖动环顾", "fly": "左侧拖动飞行 · 右侧环顾 · 右下升降", "god": "单指旋转 · 双指缩放与平移"}[mode])
	joy.queue_redraw()


func _draw_joystick() -> void:
	if mode == "god" or joy_index == -1:
		return
	joy.draw_circle(joy_center, 64.0, Color(1, 1, 1, 0.12))
	joy.draw_arc(joy_center, 64.0, 0, TAU, 64, Color(1, 1, 1, 0.5), 1.5, true)
	joy.draw_circle(joy_pos + Vector2(0, 2), 27.0, Color(0, 0, 0, 0.12))
	joy.draw_circle(joy_pos, 26.0, Color(1, 1, 1, 0.85))


# ---------------------------------------------------------------- 光照与时间
func _fill_light_sheet() -> void:
	var sh: XUI.Sheet = sheets.light
	sh.clear()
	var v: float = world.get_meta("tod", 0.5)
	light_label = XUI.label("", 15, true)
	light_slider = XUI.slider(0.0, 1.0, 0.005, v)
	light_slider.value_changed.connect(func(t: float):
		world.set_meta("tod", t)
		world.set_time_of_day(t)
		light_label.text = _tod_text(t))
	light_label.text = _tod_text(v) if world.has_meta("tod") else "原始光照"
	sh.body.add_child(XUI.row("时间", light_label))
	sh.body.add_child(light_slider)
	var marks := HBoxContainer.new()
	for m in (["晨光", "正午", "黄昏", "夜"] if world.tod_is_cycle else ["日出", "正午", "日落"]):
		var l := XUI.label(m, 12, true)
		l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		marks.add_child(l)
	sh.body.add_child(marks)
	var reset := XUI.button("恢复原始光照", "tonal", 15)
	reset.pressed.connect(func():
		world.remove_meta("tod")
		world.set_time_of_day(-1.0)
		light_slider.set_value_no_signal(0.5)
		light_label.text = "原始光照")
	sh.body.add_child(reset)


func _tod_text(t: float) -> String:
	if world.tod_is_cycle:
		return ["晨光", "正午", "黄昏", "夜"][clampi(int(round(t * 3.0)), 0, 3)]
	var hrs := 6.0 + t * 12.0
	return "%02d:%02d" % [int(hrs), int(fmod(hrs, 1.0) * 60.0)]


# ---------------------------------------------------------------- 机位书签
func _scene_key() -> String:
	var e: Variant = SCENES[scene_index]
	return "web" if e is Dictionary else String(e).get_file().get_basename()


func _bookmarks() -> Array:
	return _get_setting("bookmarks", _scene_key(), [])


func _fill_bookmark_sheet() -> void:
	var sh: XUI.Sheet = sheets.bookmarks
	sh.clear()
	var add := XUI.button("＋ 保存当前机位", "filled", 16)
	add.custom_minimum_size = Vector2(0, 48)
	add.pressed.connect(func():
		var bm := _bookmarks()
		bm.append({"mode": mode, "feet": [feet.x, feet.y, feet.z], "yaw": yaw, "pitch": pitch,
			"god": [g_target.x, g_target.y, g_target.z, g_yaw, g_pitch, g_dist], "name": "机位 %d" % (bm.size() + 1)})
		_save_setting("bookmarks", _scene_key(), bm)
		_notice("已保存「机位 %d」" % bm.size())
		_fill_bookmark_sheet()
		sheets.bookmarks.fit(_view(), bottom_inset + sheets.bookmarks.lift))
	sh.body.add_child(add)
	var bms := _bookmarks()
	if bms.is_empty():
		var l := XUI.label("还没有机位。走到喜欢的位置、转到喜欢的角度，点上面保存。保存两个以上，「环游」会沿着机位依次飞过。", 13, true)
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		sh.body.add_child(l)
	for i in bms.size():
		var bm: Dictionary = bms[i]
		var go := XUI.button("前往", "tonal", 15)
		var idx := i
		go.pressed.connect(func():
			sh.close()
			_goto_bookmark(_bookmarks()[idx]))
		var del := XUI.button("删除", "destructive", 15)
		del.pressed.connect(func():
			var all := _bookmarks()
			all.remove_at(idx)
			_save_setting("bookmarks", _scene_key(), all)
			_fill_bookmark_sheet()
			sheets.bookmarks.fit(_view(), bottom_inset + sheets.bookmarks.lift))
		var acc := HBoxContainer.new()
		acc.add_theme_constant_override("separation", 8)
		acc.add_child(go)
		acc.add_child(del)
		sh.body.add_child(XUI.row(str(bm.get("name", "机位")), acc, MODE_NAMES.get(str(bm.mode), "")))


func _goto_bookmark(bm: Dictionary) -> void:
	var tw := create_tween()
	tw.tween_property(veil, "color:a", 0.85, 0.18)
	tw.tween_callback(func():
		var f: Array = bm.feet
		feet = Vector3(f[0], f[1], f[2])
		safe_feet = feet
		yaw = bm.yaw
		pitch = bm.pitch
		var g: Array = bm.god
		g_target = Vector3(g[0], g[1], g[2])
		g_yaw = g[3]
		g_pitch = g[4]
		g_dist = g[5]
		_set_mode(str(bm.mode)))
	tw.tween_property(veil, "color:a", 0.0, 0.35)


# ---------------------------------------------------------------- 自动环游
## 有两个以上机位：沿机位依次平滑飞过（每段 7 s，循环）；否则绕场景中心缓慢环绕。轻点画面停止。
func _start_tour() -> void:
	if touring:
		_stop_tour()
		return
	tour_path.clear()
	for bm in _bookmarks():
		var p: Vector3
		var yw: float
		var pt: float
		if str(bm.mode) == "god":
			var g: Array = bm.god
			var b := Basis(Vector3.UP, g[3]) * Basis(Vector3.RIGHT, g[4])
			p = Vector3(g[0], g[1], g[2]) + b * Vector3(0, 0, g[5])
			yw = g[3]
			pt = g[4]
		else:
			var f: Array = bm.feet
			p = Vector3(f[0], f[1], f[2]) + Vector3(0, world.eye, 0)
			yw = bm.yaw
			pt = bm.pitch
		tour_path.append([p, yw, pt])
	touring = true
	tour_t = 0.0
	ui_layer.visible = false
	_toast_now("环游中 · 轻点画面停止")


func _stop_tour() -> void:
	if not touring:
		return
	touring = false
	ui_layer.visible = true
	if tour_path.size() < 2:
		return
	# 停在当前机位：转成全局视角，免得落在半空
	var b := cam.global_basis
	g_yaw = atan2(-b.z.x, -b.z.z) + PI
	g_pitch = clampf(asin(clampf(b.z.y, -1, 1)) * -1.0, deg_to_rad(-88), deg_to_rad(10))
	g_dist = 20.0 * world.body_scale
	g_target = cam.global_position - (Basis(Vector3.UP, g_yaw) * Basis(Vector3.RIGHT, g_pitch)) * Vector3(0, 0, g_dist)
	_set_mode("god")


func _tour_step(dt: float) -> void:
	tour_t += dt
	if tour_path.size() >= 2:
		var seg := 7.0
		var n := tour_path.size()
		var u := fmod(tour_t / seg, float(n))
		var i := int(u)
		var k := smoothstep(0.0, 1.0, u - i)
		var p0: Vector3 = tour_path[(i - 1 + n) % n][0]
		var p1: Vector3 = tour_path[i][0]
		var p2: Vector3 = tour_path[(i + 1) % n][0]
		var p3: Vector3 = tour_path[(i + 2) % n][0]
		var pos := _catmull(p0, p1, p2, p3, u - i)
		var yw := lerp_angle(float(tour_path[i][1]), float(tour_path[(i + 1) % n][1]), k)
		var pt := lerpf(float(tour_path[i][2]), float(tour_path[(i + 1) % n][2]), k)
		cam.global_transform = Transform3D(Basis(Vector3.UP, yw) * Basis(Vector3.RIGHT, pt), pos)
	else:
		var a := world.god_yaw + tour_t * deg_to_rad(5.0)
		var pt2 := world.god_pitch + sin(tour_t * 0.15) * deg_to_rad(6.0)
		var d: float = world.god_dist * (0.85 + 0.1 * sin(tour_t * 0.1))
		var b := Basis(Vector3.UP, a) * Basis(Vector3.RIGHT, pt2)
		cam.global_transform = Transform3D(b, world.god_target + b * Vector3(0, 0, d))


static func _catmull(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3, t: float) -> Vector3:
	var t2 := t * t
	var t3 := t2 * t
	return 0.5 * ((2.0 * p1) + (-p0 + p2) * t + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3)


# ---------------------------------------------------------------- 录制 GIF
func _start_record() -> void:
	if recorder.recording:
		_stop_record()
		return
	ui_layer.visible = false
	rec_layer.visible = true
	recorder.on_tick = func(s: float): rec_button.text = "●  %d:%02d   停止" % [int(s) / 60, int(s) % 60]
	recorder.on_done = _record_done
	recorder.start()


func _stop_record() -> void:
	if not recorder.recording:
		return
	recorder.stop(_record_done)
	rec_layer.visible = false
	ui_layer.visible = true
	_toast_now("正在生成 GIF……", 30.0)


func _record_done(path: String, ok: bool) -> void:
	rec_layer.visible = false
	ui_layer.visible = true
	_notice(("GIF 已保存：%s" % path) if ok else "录制失败")


# ---------------------------------------------------------------- 输入
func _unhandled_input(e: InputEvent) -> void:
	if e is InputEventMouse and e.device == InputEvent.DEVICE_ID_EMULATION:
		return  # 触屏模拟出的鼠标事件，已由触屏分支处理
	if e is InputEventScreenTouch:
		_on_touch(e)
	elif e is InputEventScreenDrag:
		_on_drag(e)
	elif e is InputEventMouseButton:
		if touring and e.pressed:
			_stop_tour()
			return
		if e.double_click and not ui_layer.visible and not recorder.recording:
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
	if touring:
		if e.pressed:
			_stop_tour()   # 环游中轻点画面停止
		return
	if not ui_layer.visible and not recorder.recording:
		if e.double_tap:
			ui_layer.visible = true   # 隐藏界面后，双击画面恢复
		return
	if e.pressed and _ui_hit(e.position):
		return
	if e.pressed and _any_sheet_open():
		_close_sheets()   # 点画面空白处收起面板（HIG：点击面板外关闭）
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
	if gyro_on and mode != "god" and not touring:
		# 陀螺仪：绕屏幕竖轴转 = 左右环顾，绕屏幕横轴转 = 抬头低头（Godot 已按屏幕方向换算）
		var gv := Input.get_gyroscope()
		if gv.length() > 0.02:
			yaw += gv.y * dt
			pitch = clampf(pitch + gv.x * dt, deg_to_rad(-80), deg_to_rad(80))
	if touring:
		_tour_step(dt)
		world.tick(dt, cam)
		return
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
		elif a.begins_with("--sheet="):
			_toggle_sheet.call_deferred(a.substr(8))
		elif a.begins_with("--tod="):
			world.set_meta("tod", float(a.substr(6)))
			world.set_time_of_day(float(a.substr(6)))
		elif a == "--settings":
			_toggle_sheet.call_deferred("settings")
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


const ALL_FILES := "android.permission.MANAGE_EXTERNAL_STORAGE"

## 安卓：系统文件选择器会把选中的文件换成真实路径（/storage/emulated/0/...），
## 读别的 App 下载的文件需要「允许管理所有文件」权限；没有就先引导授权，否则读取会失败。
func _has_file_access() -> bool:
	return OS.get_name() != "Android" or OS.get_granted_permissions().has(ALL_FILES)


func _import_scene() -> void:
	_close_sheets()
	if not _has_file_access():
		_toast_now("请在打开的设置页里打开「允许管理所有文件」，返回后再点一次导入", 6.0)
		await get_tree().create_timer(0.6).timeout
		OS.request_permissions()
		return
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
		_notice("没有拿到文件。请从「文件 / 下载」里选择，不要从相册或聊天记录里选")
		return
	var src := paths[0]
	var bytes := FileAccess.get_file_as_bytes(src)
	if bytes.is_empty():
		_notice("读取失败：%s\n（%s）" % [src, "请确认已允许「管理所有文件」" if not _has_file_access() else error_string(FileAccess.get_open_error())])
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
	if kind == "audio":
		_notice(audio.set_custom_music(bytes, ext))
		return
	if kind != "web":
		_toast_now("正在导入「%s」……" % name, 20.0)
		await get_tree().process_frame
		var res := XImporter.import_model(src, bytes, ext, name)
		if res.ok and placer.world != null:
			placer.cache.erase(res.path)
			placer.place("", res.path)   # 直接放到面前，并选中（底部出现编辑条）
			_notice("已导入「%s」，放在你面前；可以旋转、缩放、移动" % name)
		elif res.ok:
			_notice("已导入「%s」。切到其他场景后，在「放置 → 我的模型」里使用" % name)
		else:
			_notice(res.message)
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
	return float(_get_setting("view", "fov_offset", 0.0))


## 截图：先藏起界面，存到「图片/仙阶」（不能写就退回「下载/仙阶导出」或应用目录）
func _screenshot() -> void:
	_close_sheets()
	await get_tree().create_timer(0.25).timeout
	ui_layer.visible = false
	await RenderingServer.frame_post_draw
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	ui_layer.visible = true
	var stamp := Time.get_datetime_string_from_system().replace(":", "").replace("T", "_").replace("-", "")
	var path := XRecorder.out_dir().path_join("仙阶_%s_%s.png" % [world.title, stamp])
	_notice(("截图已保存：%s" % path) if img.save_png(path) == OK else "截图保存失败")


func _hide_ui() -> void:
	_close_sheets()
	placer.deselect()
	await get_tree().create_timer(0.22).timeout
	ui_layer.visible = false


func _toggle_fps() -> void:
	fps_label.visible = not fps_label.visible
	_save_setting("view", "fps", fps_label.visible)


var _toast_tw: Tween
## 底部提示条：淡入，停留，淡出
func _toast_now(text: String, secs: float = 3.0) -> void:
	hint.text = text
	var w := minf(hint.get_minimum_size().x + 36.0, _view().x - 32.0)
	toast.offset_left = -w * 0.5
	toast.offset_right = w * 0.5
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART if hint.get_minimum_size().x + 36.0 > _view().x - 32.0 else TextServer.AUTOWRAP_OFF
	toast.reset_size()
	if _toast_tw:
		_toast_tw.kill()
	_toast_tw = create_tween()
	_toast_tw.tween_property(toast, "modulate:a", 1.0, 0.18)
	_toast_tw.tween_interval(secs)
	_toast_tw.tween_property(toast, "modulate:a", 0.0, 0.4)


func _notice(text: String) -> void:
	_toast_now(text, 3.2)


func _export_scene() -> void:
	_close_sheets()
	_toast_now("正在导出……", 30.0)
	await get_tree().process_frame
	var r: Dictionary = await XExporter.export_scene(self, world)
	_notice(r.message)
