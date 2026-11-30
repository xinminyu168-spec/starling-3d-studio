extends XScene
## 网页场景（导入入口）：在安卓内置浏览器（WebView）里直接运行原作网页（tools/build_web_scene.mjs 打成的离线单文件 HTML）。
## 效果与网页版同源，不经过移植；视角、步行、飞行、潮汐等操作都在网页自己的界面里。
## 实现：Godot 4.5 的 AndroidRuntime + JavaClassWrapper 在界面线程里创建 WebView，盖在 Godot 画面上，顶部留出仙阶的按钮栏。
## 非安卓平台（桌面调试、容器截图）没有 WebView，只显示提示。

var html_path := ""
var webview: Variant = null
var note: Label


func build() -> void:
	env = Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color(0.05, 0.08, 0.09)
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)
	fp_feet = Vector3.ZERO
	analytic_ground = true
	var layer := CanvasLayer.new()
	layer.layer = -1
	note = Label.new()
	note.set_anchors_preset(Control.PRESET_CENTER)
	note.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	note.add_theme_font_size_override("font_size", 20)
	note.add_theme_color_override("font_color", Color(1, 1, 1, 0.8))
	note.text = "正在打开「%s」……" % title
	layer.add_child(note)
	add_child(layer)
	_open.call_deferred()


func ground_height(_x: float, _z: float) -> Variant:
	return 0.0


func _open() -> void:
	if OS.get_name() != "Android" or not Engine.has_singleton("AndroidRuntime"):
		note.text = "「%s」是网页场景，在安卓手机上用内置浏览器运行。\n桌面调试请直接用浏览器打开：%s" % [title, ProjectSettings.globalize_path(html_path)]
		return
	var html := FileAccess.get_file_as_string(html_path)
	if html.is_empty():
		note.text = "场景文件读取失败：%s" % html_path
		return
	var rt: Object = Engine.get_singleton("AndroidRuntime")
	var activity: Variant = rt.getActivity()
	# 顶部留出仙阶按钮栏（逻辑 80 px，按实际缩放换算成像素，再加刘海安全区）
	var scale := float(DisplayServer.window_get_size().y) / get_viewport().get_visible_rect().size.y
	var top := int(80.0 * scale) + DisplayServer.get_display_safe_area().position.y
	# 注意（已对照 Godot 4.5.1 java_class_wrapper.cpp 核实）：
	# · 构造函数名 = 类全名按「.」切开的最后一段：WebView 是 "WebView"，嵌套类是 "FrameLayout$LayoutParams"；
	# · 字符串参数不接受 null（参数匹配要求 is_string），historyUrl 传空串；
	# · 只有类里自己声明的方法被包装，继承来的方法由 JavaObject 沿父类逐级查找。
	activity.runOnUiThread(rt.createRunnableFromGodotCallable(func():
		var WebView := JavaClassWrapper.wrap("android.webkit.WebView")
		var wv: Variant = WebView.call("WebView", activity) if WebView else null
		if wv == null:
			_fail.call_deferred("创建浏览器", _java_error())
			return
		var st: Variant = wv.getSettings()
		if st != null:
			st.setJavaScriptEnabled(true)
			st.setDomStorageEnabled(true)
			st.setMediaPlaybackRequiresUserGesture(false)
		var LP := JavaClassWrapper.wrap("android.widget.FrameLayout$LayoutParams")
		var lp: Variant = LP.call("FrameLayout$LayoutParams", -1, -1) if LP else null
		if lp == null:
			_fail.call_deferred("布局参数", _java_error())
			return
		lp.setMargins(0, top, 0, 0)
		activity.addContentView(wv, lp)
		var e1 := _java_error()
		if e1 != "":
			_fail.call_deferred("加入画面", e1)
			return
		wv.loadDataWithBaseURL("https://xianxia.local/", html, "text/html", "utf-8", "")
		var e2 := _java_error()
		if e2 != "":
			_fail.call_deferred("载入场景", e2)
			return
		webview = wv
		_ok.call_deferred()
	))


func _java_error() -> String:
	var ex: Variant = JavaClassWrapper.get_exception()
	return "" if ex == null else str(ex)


func _ok() -> void:
	note.text = ""


## 失败时在画面中央显示失败的步骤和 Java 异常，方便截图反馈
func _fail(step: String, err: String) -> void:
	note.text = "「%s」打开失败（%s）\n%s" % [title, step, err if err != "" else "没有返回对象"]


func _exit_tree() -> void:
	if webview == null or not Engine.has_singleton("AndroidRuntime"):
		return
	var rt: Object = Engine.get_singleton("AndroidRuntime")
	var wv: Variant = webview
	webview = null
	rt.getActivity().runOnUiThread(rt.createRunnableFromGodotCallable(func():
		var p: Variant = wv.getParent()
		if p != null:
			p.removeView(wv)
		wv.destroy()
	))


func snapshot() -> Dictionary:
	return {"html": html_path}


## 打开底部面板时先把网页藏起来（网页在 Godot 画面之上，会挡住面板），收起后再显示
func set_overlay_visible(v: bool) -> void:
	if webview == null or not Engine.has_singleton("AndroidRuntime"):
		return
	var rt: Object = Engine.get_singleton("AndroidRuntime")
	var wv: Variant = webview
	rt.getActivity().runOnUiThread(rt.createRunnableFromGodotCallable(func():
		wv.setVisibility(0 if v else 8)))   # View.VISIBLE = 0，View.GONE = 8
