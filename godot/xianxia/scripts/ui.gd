class_name XUI
## 界面设计规范（参考 Apple HIG 与 Google Material 3）：
## · 材质：毛玻璃面板（实时模糊背后的画面 + 浅色染色 + 发丝边 + 柔和投影），像 iOS 的控制中心；
## · 触控目标 ≥ 44 pt（HIG）/ 48 dp（M3）；圆角：胶囊按钮全圆角，面板 24，列表行 14；
## · 字号：正文 17、次要 13、标题 20 半粗（HIG 文字层级）；
## · 动效：面板自下而上滑入 280 ms 三次缓出（M3 emphasized decelerate），收起 200 ms 缓入；
## · 层级：顶部只放「场景」和「视角」两个全局控件；功能放底部 Dock；细节放底部面板（bottom sheet）；
##   操作结果用底部提示条（snackbar / toast）反馈，不打断操作。

const LABEL := Color(0.11, 0.11, 0.12)
const LABEL2 := Color(0.24, 0.24, 0.26, 0.62)
const ACCENT := Color(0.72, 0.53, 0.23)       # 仙阶铜金
const ACCENT_DEEP := Color(0.11, 0.17, 0.18)  # 墨青
const RED := Color(1.0, 0.23, 0.19)
const TINT := Color(0.97, 0.97, 0.98, 0.66)
const FILL := Color(0.47, 0.47, 0.5, 0.14)    # 次级填充（分段控件底、列表行按下）

static var _blur_shader: Shader
static var _semibold: FontVariation


static func semibold() -> FontVariation:
	if _semibold == null:
		_semibold = FontVariation.new()
		_semibold.variation_embolden = 0.55
	return _semibold


## 毛玻璃底：放在容器的第一个子节点，铺满父节点
static func glass_bg(radius: float, tint: Color = TINT) -> ColorRect:
	if _blur_shader == null:
		_blur_shader = Shader.new()
		_blur_shader.code = """
shader_type canvas_item;
uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
uniform vec4 tint : source_color;
uniform vec2 rect_size = vec2(100.0);
uniform float radius = 24.0;
float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void fragment() {
	vec2 p = (UV - 0.5) * rect_size;
	float d = rbox(p, rect_size * 0.5, radius);
	float mask = clamp(0.5 - d, 0.0, 1.0);
	vec3 bg = textureLod(screen_tex, SCREEN_UV, 4.0).rgb * 0.6 + textureLod(screen_tex, SCREEN_UV, 5.0).rgb * 0.4;
	vec3 c = mix(bg, tint.rgb, tint.a);
	float edge = smoothstep(1.6, 0.0, abs(d + 0.8)) * 0.35;   // 发丝边
	COLOR = vec4(mix(c, vec3(1.0), edge), mask);
}
"""
	var r := ColorRect.new()
	r.set_anchors_preset(Control.PRESET_FULL_RECT)
	r.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var m := ShaderMaterial.new()
	m.shader = _blur_shader
	m.set_shader_parameter("tint", tint)
	m.set_shader_parameter("radius", radius)
	r.material = m
	r.resized.connect(func(): m.set_shader_parameter("rect_size", r.size))
	r.show_behind_parent = true
	# 容器会把子节点塞进内容区（扣掉内边距）；排版完后把底铺回整个面板
	r.tree_entered.connect(func():
		var par := r.get_parent()
		if par is Container and not par.sort_children.is_connected(_cover.bind(r)):
			par.sort_children.connect(_cover.bind(r)))
	return r


static func _cover(r: ColorRect) -> void:
	var par := r.get_parent() as Control
	if par:
		r.position = Vector2.ZERO
		r.size = par.size


## 玻璃面板容器：投影 + 毛玻璃 + 内边距
static func glass_panel(radius: float = 24.0, pad: float = 16.0) -> PanelContainer:
	var p := PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0, 0, 0, 0)
	sb.set_corner_radius_all(int(radius))
	sb.shadow_color = Color(0, 0, 0, 0.16)
	sb.shadow_size = 18
	sb.shadow_offset = Vector2(0, 6)
	sb.set_content_margin_all(pad)
	p.add_theme_stylebox_override("panel", sb)
	p.add_child(glass_bg(radius))
	return p


static func _flat(bg: Color, radius: float, pad_h: float = 14.0, pad_v: float = 8.0) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.set_corner_radius_all(int(radius))
	sb.content_margin_left = pad_h
	sb.content_margin_right = pad_h
	sb.content_margin_top = pad_v
	sb.content_margin_bottom = pad_v
	sb.anti_aliasing = true
	return sb


## 按钮。style：plain（透明，按下变灰）、tonal（浅灰填充）、filled（主色）、glass（单独悬浮的玻璃胶囊）
static func button(text: String, style: String = "tonal", size: int = 17) -> Button:
	var b := Button.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE
	b.custom_minimum_size = Vector2(44, 44)
	b.add_theme_font_size_override("font_size", size)
	var r := 22.0
	var normal: Color
	var fc := LABEL
	match style:
		"plain": normal = Color(0, 0, 0, 0)
		"filled":
			normal = ACCENT_DEEP
			fc = Color(0.98, 0.97, 0.94)
		"destructive":
			normal = Color(RED, 0.12)
			fc = RED
		"glass": normal = Color(0, 0, 0, 0)
		_: normal = FILL
	var pressed := normal.lerp(Color(0.2, 0.2, 0.22, 0.35), 0.5) if style != "filled" else normal.lightened(0.15)
	b.add_theme_stylebox_override("normal", _flat(normal, r))
	b.add_theme_stylebox_override("hover", _flat(normal, r))
	b.add_theme_stylebox_override("pressed", _flat(pressed, r))
	b.add_theme_stylebox_override("focus", StyleBoxEmpty.new())
	b.add_theme_stylebox_override("disabled", _flat(Color(normal, normal.a * 0.5), r))
	for st in ["font_color", "font_hover_color", "font_pressed_color", "font_focus_color"]:
		b.add_theme_color_override(st, fc)
	b.add_theme_font_override("font", semibold())
	if style == "glass":
		b.add_child(glass_bg(r))
		b.set_meta("glass", true)
	return b


## 悬浮玻璃胶囊（顶部的场景按钮、飞行升降按钮）
static func glass_button(text: String, size: int = 17) -> Button:
	var b := button(text, "glass", size)
	b.custom_minimum_size = Vector2(44, 44)
	return b


static func label(text: String, size: int = 17, secondary: bool = false, bold: bool = false) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", LABEL2 if secondary else LABEL)
	if bold:
		l.add_theme_font_override("font", semibold())
	return l


## 分段控件（HIG Segmented Control / M3 Segmented button）：选中段是白色浮起的胶囊
class Segmented extends PanelContainer:
	signal changed(index: int)
	var buttons: Array[Button] = []
	var index := 0

	func _init(options: Array, sel: int = 0, font_size: int = 15) -> void:
		var sb := StyleBoxFlat.new()
		sb.bg_color = XUI.FILL
		sb.set_corner_radius_all(20)
		sb.set_content_margin_all(3)
		add_theme_stylebox_override("panel", sb)
		var row := HBoxContainer.new()
		row.add_theme_constant_override("separation", 2)
		add_child(row)
		for i in options.size():
			var b := Button.new()
			b.text = options[i]
			b.focus_mode = Control.FOCUS_NONE
			b.custom_minimum_size = Vector2(72, 38)
			b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			b.add_theme_font_size_override("font_size", font_size)
			b.add_theme_font_override("font", XUI.semibold())
			b.pressed.connect(func(): select(i, true))
			row.add_child(b)
			buttons.append(b)
		select(sel, false)

	func select(i: int, emit: bool) -> void:
		index = i
		for k in buttons.size():
			var on := k == i
			var s := StyleBoxFlat.new()
			s.bg_color = Color(1, 1, 1, 0.96) if on else Color(0, 0, 0, 0)
			s.set_corner_radius_all(17)
			s.content_margin_left = 12
			s.content_margin_right = 12
			if on:
				s.shadow_color = Color(0, 0, 0, 0.12)
				s.shadow_size = 4
				s.shadow_offset = Vector2(0, 2)
			for st in ["normal", "hover", "pressed"]:
				buttons[k].add_theme_stylebox_override(st, s)
			buttons[k].add_theme_stylebox_override("focus", StyleBoxEmpty.new())
			for st in ["font_color", "font_hover_color", "font_pressed_color"]:
				buttons[k].add_theme_color_override(st, XUI.LABEL if on else XUI.LABEL2)
		if emit:
			changed.emit(i)


## 开关（HIG Switch / M3 Switch）：胶囊轨道 + 圆形滑块，切换时 180 ms 动画
class Switch extends Control:
	signal toggled(on: bool)
	var on := false
	var t := 0.0

	func _init(initial: bool = false) -> void:
		on = initial
		t = 1.0 if on else 0.0
		custom_minimum_size = Vector2(52, 32)
		mouse_filter = Control.MOUSE_FILTER_STOP

	func set_on(v: bool, emit: bool = true) -> void:
		on = v
		create_tween().tween_property(self, "t", 1.0 if on else 0.0, 0.18).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
		if emit:
			toggled.emit(on)

	func _process(_d: float) -> void:
		queue_redraw()

	func _gui_input(e: InputEvent) -> void:
		# 只认鼠标按下：触屏会同时产生触摸和模拟鼠标两个事件，两个都认会切换两次 = 没反应
		if e is InputEventMouseButton and e.pressed and e.button_index == MOUSE_BUTTON_LEFT:
			set_on(not on)
			accept_event()

	func _draw() -> void:
		var h := 31.0
		var w := 51.0
		var y := (size.y - h) * 0.5
		var track := Color(0.47, 0.47, 0.5, 0.24).lerp(Color(0.2, 0.68, 0.35), t)
		draw_circle(Vector2(h * 0.5, y + h * 0.5), h * 0.5, track)
		draw_circle(Vector2(w - h * 0.5, y + h * 0.5), h * 0.5, track)
		draw_rect(Rect2(h * 0.5, y, w - h, h), track)
		var kx := lerpf(h * 0.5, w - h * 0.5, t)
		draw_circle(Vector2(kx, y + h * 0.5 + 1.0), 13.5, Color(0, 0, 0, 0.12))
		draw_circle(Vector2(kx, y + h * 0.5), 13.5, Color.WHITE)


## 线性矢量图标（SF Symbols / Material Symbols 风格：2 px 圆头描边）
class Icon extends Control:
	var kind := ""
	var color := XUI.LABEL

	func _init(k: String, c: Color = XUI.LABEL) -> void:
		kind = k
		color = c
		custom_minimum_size = Vector2(26, 26)
		mouse_filter = Control.MOUSE_FILTER_IGNORE

	func _draw() -> void:
		var c := size * 0.5
		var s := minf(size.x, size.y) / 26.0
		var w := 2.0 * s
		match kind:
			"cube":   # 放置
				var p := [Vector2(0, -9), Vector2(8, -4.5), Vector2(8, 4.5), Vector2(0, 9), Vector2(-8, 4.5), Vector2(-8, -4.5)]
				for i in 6:
					draw_line(c + p[i] * s, c + p[(i + 1) % 6] * s, color, w, true)
				draw_line(c + Vector2(-8, -4.5) * s, c, color, w, true)
				draw_line(c + Vector2(8, -4.5) * s, c, color, w, true)
				draw_line(c, c + Vector2(0, 9) * s, color, w, true)
			"bookmark":   # 机位
				var q := PackedVector2Array([Vector2(-6, -9), Vector2(6, -9), Vector2(6, 9), Vector2(0, 4), Vector2(-6, 9), Vector2(-6, -9)])
				for i in q.size() - 1:
					draw_line(c + q[i] * s, c + q[i + 1] * s, color, w, true)
			"sun":   # 光照
				draw_arc(c, 4.5 * s, 0, TAU, 24, color, w, true)
				for i in 8:
					var a := i * TAU / 8.0
					draw_line(c + Vector2(cos(a), sin(a)) * 7.5 * s, c + Vector2(cos(a), sin(a)) * 10.0 * s, color, w, true)
			"orbit":   # 环游
				draw_arc(c, 8.5 * s, 0.3, TAU - 0.6, 32, color, w, true)
				var e := c + Vector2(cos(-0.3), sin(-0.3)) * 8.5 * s
				draw_line(e, e + Vector2(-4, -1) * s, color, w, true)
				draw_line(e, e + Vector2(1, -4.5) * s, color, w, true)
				draw_circle(c, 2.2 * s, color)
			"record":   # 录制
				draw_arc(c, 9.0 * s, 0, TAU, 32, color, w, true)
				draw_circle(c, 5.5 * s, XUI.RED)
			"stop":
				draw_arc(c, 9.0 * s, 0, TAU, 32, color, w, true)
				draw_rect(Rect2(c - Vector2(4, 4) * s, Vector2(8, 8) * s), XUI.RED)
			"gear":   # 设置
				draw_arc(c, 3.5 * s, 0, TAU, 20, color, w, true)
				draw_arc(c, 7.5 * s, 0, TAU, 32, color, w, true)
				for i in 8:
					var a := i * TAU / 8.0
					draw_line(c + Vector2(cos(a), sin(a)) * 7.5 * s, c + Vector2(cos(a), sin(a)) * 10.5 * s, color, w * 1.4, true)
			"up":
				draw_line(c + Vector2(-7, 3) * s, c + Vector2(0, -4) * s, color, w * 1.2, true)
				draw_line(c + Vector2(7, 3) * s, c + Vector2(0, -4) * s, color, w * 1.2, true)
			"down":
				draw_line(c + Vector2(-7, -3) * s, c + Vector2(0, 4) * s, color, w * 1.2, true)
				draw_line(c + Vector2(7, -3) * s, c + Vector2(0, 4) * s, color, w * 1.2, true)
			"chevron":
				draw_line(c + Vector2(-4, -2) * s, c + Vector2(0, 2) * s, color, w, true)
				draw_line(c + Vector2(4, -2) * s, c + Vector2(0, 2) * s, color, w, true)
			"close":
				draw_line(c + Vector2(-5, -5) * s, c + Vector2(5, 5) * s, color, w, true)
				draw_line(c + Vector2(5, -5) * s, c + Vector2(-5, 5) * s, color, w, true)


## Dock 按钮：图标在上、文字在下（iOS 标签栏 / M3 导航栏的项目）
static func dock_item(icon: String, text: String) -> Button:
	var b := Button.new()
	b.focus_mode = Control.FOCUS_NONE
	b.custom_minimum_size = Vector2(64, 56)
	var empty := StyleBoxEmpty.new()
	for st in ["normal", "hover", "focus", "disabled"]:
		b.add_theme_stylebox_override(st, empty)
	b.add_theme_stylebox_override("pressed", _flat(FILL, 16))
	var v := VBoxContainer.new()
	v.set_anchors_preset(Control.PRESET_FULL_RECT)
	v.alignment = BoxContainer.ALIGNMENT_CENTER
	v.add_theme_constant_override("separation", 2)
	v.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var ic := Icon.new(icon)
	ic.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	v.add_child(ic)
	var l := label(text, 11)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	v.add_child(l)
	b.add_child(v)
	b.set_meta("icon", ic)
	b.set_meta("label", l)
	return b


## 列表行（HIG 分组列表）：左标题、右侧附件控件
static func row(title: String, accessory: Control = null, sub: String = "") -> HBoxContainer:
	var r := HBoxContainer.new()
	r.custom_minimum_size = Vector2(0, 48)
	r.add_theme_constant_override("separation", 12)
	var v := VBoxContainer.new()
	v.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	v.alignment = BoxContainer.ALIGNMENT_CENTER
	v.add_theme_constant_override("separation", 0)
	v.add_child(label(title, 16))
	if sub != "":
		var s := label(sub, 12, true)
		s.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		v.add_child(s)
	r.add_child(v)
	if accessory:
		accessory.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		r.add_child(accessory)
	return r


static func section(title: String) -> Label:
	var l := label(title.to_upper(), 13, true)
	l.custom_minimum_size = Vector2(0, 26)
	l.vertical_alignment = VERTICAL_ALIGNMENT_BOTTOM
	return l


## 滑条：细轨道 + 白色圆形滑块
static func slider(lo: float, hi: float, step: float, value: float) -> HSlider:
	var s := HSlider.new()
	s.min_value = lo
	s.max_value = hi
	s.step = step
	s.value = value
	s.custom_minimum_size = Vector2(200, 44)
	s.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var track := StyleBoxFlat.new()
	track.bg_color = Color(0.47, 0.47, 0.5, 0.24)
	track.set_corner_radius_all(3)
	track.content_margin_top = 2
	track.content_margin_bottom = 2
	var fill := track.duplicate()
	fill.bg_color = ACCENT_DEEP
	s.add_theme_stylebox_override("slider", track)
	s.add_theme_stylebox_override("grabber_area", fill)
	s.add_theme_stylebox_override("grabber_area_highlight", fill)
	var knob := _knob_texture()
	s.add_theme_icon_override("grabber", knob)
	s.add_theme_icon_override("grabber_highlight", knob)
	return s


static var _knob: ImageTexture
static func _knob_texture() -> ImageTexture:
	if _knob == null:
		var n := 30
		var img := Image.create(n, n, false, Image.FORMAT_RGBA8)
		for y in n:
			for x in n:
				var d := Vector2(x + 0.5 - n * 0.5, y + 0.5 - n * 0.5 + 0.0).length()
				var sh := Vector2(x + 0.5 - n * 0.5, y - 0.5 - n * 0.5).length()
				var a := clampf(12.5 - d, 0.0, 1.0)
				var sa := clampf((14.5 - sh) / 3.0, 0.0, 1.0) * 0.18
				img.set_pixel(x, y, Color(1, 1, 1, a) if a > 0.0 else Color(0, 0, 0, sa))
		_knob = ImageTexture.create_from_image(img)
	return _knob


## 底部面板（bottom sheet）：顶部抓手、标题、右侧「完成」；内容可滚动
class Sheet extends PanelContainer:
	signal closed
	var body: VBoxContainer
	var title_label: Label
	var open := false
	var max_h := 520.0

	func _init(title: String) -> void:
		var sb := StyleBoxFlat.new()
		sb.bg_color = Color(0, 0, 0, 0)
		sb.corner_radius_top_left = 26
		sb.corner_radius_top_right = 26
		sb.corner_radius_bottom_left = 26
		sb.corner_radius_bottom_right = 26
		sb.shadow_color = Color(0, 0, 0, 0.2)
		sb.shadow_size = 24
		sb.content_margin_left = 20
		sb.content_margin_right = 20
		sb.content_margin_top = 8
		sb.content_margin_bottom = 16
		add_theme_stylebox_override("panel", sb)
		add_child(XUI.glass_bg(26, Color(0.97, 0.97, 0.98, 0.78)))
		custom_minimum_size = Vector2(560, 0)
		var col := VBoxContainer.new()
		col.add_theme_constant_override("separation", 6)
		add_child(col)
		var grab := ColorRect.new()
		grab.color = Color(0.24, 0.24, 0.26, 0.3)
		grab.custom_minimum_size = Vector2(36, 5)
		grab.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
		col.add_child(grab)
		var head := HBoxContainer.new()
		title_label = XUI.label(title, 20, false, true)
		title_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		head.add_child(title_label)
		var done := XUI.button("完成", "plain", 17)
		done.add_theme_color_override("font_color", XUI.ACCENT)
		done.add_theme_color_override("font_pressed_color", XUI.ACCENT.darkened(0.2))
		done.pressed.connect(close)
		head.add_child(done)
		col.add_child(head)
		var sc := ScrollContainer.new()
		sc.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
		sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
		col.add_child(sc)
		var pad := MarginContainer.new()
		pad.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		pad.add_theme_constant_override("margin_right", 18)   # 给滚动条留位，右侧控件不被遮住
		sc.add_child(pad)
		body = VBoxContainer.new()
		body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		body.add_theme_constant_override("separation", 4)
		pad.add_child(body)
		visible = false
		sc.custom_minimum_size = Vector2(0, 80)
		sc.set_meta("is_sheet_scroll", true)

	var target_y := 0.0
	var lift := 0.0   # 浮在 Dock 上方的额外高度

	func fit(view: Vector2, bottom_inset: float) -> void:
		custom_minimum_size.x = minf(560.0, view.x - 24.0)
		var sc: ScrollContainer = body.get_parent().get_parent()
		var want := body.get_combined_minimum_size().y
		sc.custom_minimum_size.y = clampf(want, 60.0, minf(max_h, view.y * 0.62))
		size = Vector2(custom_minimum_size.x, 0)
		reset_size()
		size = get_combined_minimum_size()
		target_y = view.y - size.y - 12.0 - bottom_inset
		position = Vector2((view.x - size.x) * 0.5, target_y)

	func show_sheet(view: Vector2, bottom_inset: float) -> void:
		bottom_inset += lift
		open = true
		visible = true
		fit(view, bottom_inset)
		modulate.a = 0.0
		position.y = target_y + 60.0
		var tw := create_tween().set_parallel(true).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
		tw.tween_property(self, "position:y", target_y, 0.28)
		tw.tween_property(self, "modulate:a", 1.0, 0.2)

	func close() -> void:
		if not open:
			return
		open = false
		var tw := create_tween().set_parallel(true).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
		tw.tween_property(self, "position:y", target_y + 60.0, 0.2)
		tw.tween_property(self, "modulate:a", 0.0, 0.2)
		tw.chain().tween_callback(func():
			visible = false
			closed.emit())

	func clear() -> void:
		for c in body.get_children():
			c.queue_free()
