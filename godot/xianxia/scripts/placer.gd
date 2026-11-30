class_name XPlacer
extends Node
## 放置：往当前场景里摆物品、建筑和导入的模型。
## · 右上「放置」打开物品库（底部横条），点一个物品就放到你面前的地面上（全局视角时放到画面中心）。
## · 轻点已放置的物品选中它，底部出现编辑条：旋转、缩放、抬高降低、移到眼前、复制、删除。
## · 物品带碰撞：平台、台阶、木桥可以走上去，也会挡住飞行。
## · 每个场景单独保存在 user://placed/<场景>.json，下次打开还在；导出时一起进场景包和 GLB。

const DIR := "user://placed"
const MODELS := "user://imported/models"

var main: Node
var world: Node3D
var key := ""
var items := []        # [{id, glb, node}]
var selected := -1
var lib_panel: PanelContainer
var lib_box: HBoxContainer
var edit_bar: PanelContainer
var edit_label: Label
var cache := {}        # glb 路径 → 已解析的节点模板


func setup(m: Node, layer: CanvasLayer) -> void:
	main = m
	lib_panel = _panel()
	lib_panel.anchor_top = 1.0
	lib_panel.anchor_bottom = 1.0
	lib_panel.anchor_right = 1.0
	lib_panel.offset_left = 20
	lib_panel.offset_right = -260
	lib_panel.offset_top = -118
	lib_panel.offset_bottom = -20
	var sc := ScrollContainer.new()
	sc.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	lib_panel.add_child(sc)
	lib_box = HBoxContainer.new()
	lib_box.add_theme_constant_override("separation", 8)
	sc.add_child(lib_box)
	lib_panel.visible = false
	layer.add_child(lib_panel)

	edit_bar = _panel()
	edit_bar.anchor_top = 1.0
	edit_bar.anchor_bottom = 1.0
	edit_bar.anchor_left = 0.5
	edit_bar.anchor_right = 0.5
	edit_bar.offset_top = -96
	edit_bar.offset_bottom = -20
	edit_bar.grow_horizontal = Control.GROW_DIRECTION_BOTH
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	edit_bar.add_child(row)
	edit_label = Label.new()
	edit_label.add_theme_color_override("font_color", Color("#1C2B2E"))
	edit_label.add_theme_font_size_override("font_size", 15)
	row.add_child(edit_label)
	for spec in [["↺", func(): _rot(1)], ["↻", func(): _rot(-1)], ["放大", func(): _scale(1.15)], ["缩小", func(): _scale(1 / 1.15)],
			["抬高", func(): _lift(1)], ["降低", func(): _lift(-1)], ["移到眼前", _bring], ["复制", _dup], ["删除", _delete], ["完成", deselect]]:
		var b := _btn(spec[0])
		b.pressed.connect(spec[1])
		row.add_child(b)
	edit_bar.visible = false
	layer.add_child(edit_bar)


func _panel() -> PanelContainer:
	var p := PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.93, 0.95, 0.94, 0.9)
	sb.set_corner_radius_all(16)
	sb.border_color = Color("#B8863B")
	sb.set_border_width_all(1)
	sb.set_content_margin_all(10)
	p.add_theme_stylebox_override("panel", sb)
	return p


func _btn(t: String) -> Button:
	var b := Button.new()
	b.text = t
	b.focus_mode = Control.FOCUS_NONE
	b.custom_minimum_size = Vector2(64, 52)
	b.add_theme_font_size_override("font_size", 16)
	return b


# ---------------------------------------------------------------- 场景切换与存档
func attach(w: Node3D, k: String) -> void:
	deselect()
	lib_panel.visible = false
	items.clear()
	world = w
	key = k
	if world == null or key == "":
		return
	var path := _save_path()
	if not FileAccess.file_exists(path):
		return
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if not (data is Array):
		return
	for d in data:
		var t: Array = d.get("t", [])
		if t.size() != 12:
			continue
		var xf := Transform3D(Basis(Vector3(t[0], t[1], t[2]), Vector3(t[3], t[4], t[5]), Vector3(t[6], t[7], t[8])), Vector3(t[9], t[10], t[11]))
		_spawn(str(d.get("id", "")), _resolve(str(d.get("glb", ""))), xf)


func _save_path() -> String:
	if FileAccess.file_exists("res://snapshot.json"):   # 场景包模式：读包里的摆放
		return "res://placed.json"
	return DIR.path_join(key + ".json")


## 场景包里的模型在 res://models/，App 里的在 user://imported/models/
func _resolve(glb: String) -> String:
	if glb == "" or FileAccess.file_exists(glb):
		return glb
	var alt := "res://models/" + glb.get_file()
	return alt if FileAccess.file_exists(alt) else glb


func to_json() -> Array:
	var out := []
	for it in items:
		var n: Node3D = it.node
		var b := n.transform.basis
		var o := n.transform.origin
		out.append({"id": it.id, "glb": it.glb, "t": [b.x.x, b.x.y, b.x.z, b.y.x, b.y.y, b.y.z, b.z.x, b.z.y, b.z.z, o.x, o.y, o.z]})
	return out


func save() -> void:
	if key == "" or FileAccess.file_exists("res://snapshot.json"):
		return
	DirAccess.make_dir_recursive_absolute(DIR)
	var f := FileAccess.open(DIR.path_join(key + ".json"), FileAccess.WRITE)
	if f:
		f.store_string(JSON.stringify(to_json()))
		f.close()


## 导出场景包时：把摆放和用到的导入模型一起写进 zip
func pack_into(zp: ZIPPacker) -> void:
	if items.is_empty():
		return
	var arr := to_json()
	var done := {}
	for d in arr:
		if d.glb != "":
			var name: String = String(d.glb).get_file()
			if not done.has(name) and FileAccess.file_exists(d.glb):
				zp.start_file("models/" + name)
				zp.write_file(FileAccess.get_file_as_bytes(d.glb))
				zp.close_file()
				done[name] = true
			d.glb = "res://models/" + name
	zp.start_file("placed.json")
	zp.write_file(JSON.stringify(arr, "\t").to_utf8_buffer())
	zp.close_file()


# ---------------------------------------------------------------- 物品库
func toggle_library() -> void:
	if world == null:
		return
	lib_panel.visible = not lib_panel.visible
	if lib_panel.visible:
		_fill_library()


func _fill_library() -> void:
	for c in lib_box.get_children():
		c.queue_free()
	var imp := _btn("＋导入模型")
	imp.pressed.connect(func(): main._import_scene())
	lib_box.add_child(imp)
	var d := DirAccess.open(MODELS)
	if d:
		for f in d.get_files():
			if f.ends_with(".glb"):
				var b := _btn("◆" + f.get_basename())
				var p := MODELS.path_join(f)
				b.pressed.connect(func(): place("", p))
				lib_box.add_child(b)
	for e in XProps.LIB:
		var b := _btn(e[1])
		var id: String = e[0]
		b.pressed.connect(func(): place(id, ""))
		lib_box.add_child(b)


func place(id: String, glb: String) -> void:
	if world == null:
		return
	var bs: float = world.body_scale
	var xf := Transform3D(Basis(Vector3.UP, main.yaw if main.mode != "god" else main.g_yaw).scaled(Vector3.ONE * bs), _front_point([]))
	var n := _spawn(id, glb, xf)
	if n == null:
		main._notice("模型读取失败")
		return
	selected = items.size() - 1
	_show_edit()
	save()


## 你面前的落点：漫游 / 飞行时是视线前方 5 个身位的地面；全局视角时是画面中心看到的表面
func _front_point(exclude: Array) -> Vector3:
	var cam: Camera3D = main.cam
	var bs: float = world.body_scale
	var space: PhysicsDirectSpaceState3D = main.get_world_3d().direct_space_state
	if main.mode == "god":
		var q := PhysicsRayQueryParameters3D.create(cam.global_position, cam.global_position - cam.global_basis.z * 5000.0)
		q.exclude = exclude
		var r := space.intersect_ray(q)
		if r:
			return r.position
		return main.g_target
	var fwd := -cam.global_basis.z
	fwd.y = 0
	fwd = fwd.normalized() if fwd.length() > 0.01 else Vector3.FORWARD
	var p: Vector3 = main.feet + fwd * 5.0 * bs
	var q2 := PhysicsRayQueryParameters3D.create(p + Vector3.UP * 3.0 * bs, p - Vector3.UP * 60.0 * bs)
	q2.exclude = exclude
	var r2 := space.intersect_ray(q2)
	if r2:
		return r2.position
	if world.analytic_ground:
		var h: Variant = world.ground_height(p.x, p.z)
		if h != null:
			p.y = float(h)
	return p


func _spawn(id: String, glb: String, xf: Transform3D) -> Node3D:
	var n: Node3D = null
	if glb != "":
		if not cache.has(glb):
			cache[glb] = XImporter.load_glb(glb)
		var tpl: Node3D = cache[glb]
		if tpl == null:
			return null
		n = tpl.duplicate()
	else:
		n = XProps.build(id)
	n.set_meta("xx_placed", true)
	n.transform = xf
	world.add_child(n)
	_add_collision(n)
	for ap in n.find_children("*", "AnimationPlayer", true, false):   # 导入模型带动画就循环播放第一段
		var apl: AnimationPlayer = ap
		var names := apl.get_animation_list()
		if not names.is_empty():
			apl.get_animation(names[0]).loop_mode = Animation.LOOP_LINEAR
			apl.play(names[0])
	items.append({"id": id, "glb": glb, "node": n})
	return n


func _add_collision(n: Node) -> void:
	for c in n.get_children():
		if c is MeshInstance3D and (c as MeshInstance3D).mesh:
			(c as MeshInstance3D).create_trimesh_collision()
		_add_collision(c)


func _bodies(n: Node) -> Array:
	var out := []
	for b in n.find_children("*", "StaticBody3D", true, false):
		out.append((b as StaticBody3D).get_rid())
	return out


# ---------------------------------------------------------------- 选中与编辑
## 轻点画面：点中已放置的物品就选中它。返回是否点中
func try_select(screen: Vector2) -> bool:
	if world == null or items.is_empty():
		return false
	var cam: Camera3D = main.cam
	var from := cam.project_ray_origin(screen)
	var q := PhysicsRayQueryParameters3D.create(from, from + cam.project_ray_normal(screen) * 3000.0)
	var r: Dictionary = main.get_world_3d().direct_space_state.intersect_ray(q)
	if not r:
		return false
	var n: Node = r.collider
	while n != null and not n.has_meta("xx_placed"):
		n = n.get_parent()
	if n == null:
		return false
	for i in items.size():
		if items[i].node == n:
			selected = i
			_show_edit()
			return true
	return false


func deselect() -> void:
	selected = -1
	if edit_bar:
		edit_bar.visible = false


func _show_edit() -> void:
	var it: Dictionary = items[selected]
	edit_label.text = " " + (XProps.title_of(it.id) if it.glb == "" else String(it.glb).get_file().get_basename()) + " "
	edit_bar.visible = true
	lib_panel.visible = false


func _cur() -> Node3D:
	return items[selected].node if selected >= 0 and selected < items.size() else null


func _rot(dir: int) -> void:
	var n := _cur()
	if n:
		n.rotate_y(dir * PI / 12)
		save()


func _scale(k: float) -> void:
	var n := _cur()
	if n:
		n.scale *= k
		save()


func _lift(dir: int) -> void:
	var n := _cur()
	if n:
		n.position.y += dir * 0.25 * n.scale.y   # scale 里已经含身体尺度
		save()


func _bring() -> void:
	var n := _cur()
	if n:
		n.position = _front_point(_bodies(n))
		save()


func _dup() -> void:
	var n := _cur()
	if n:
		var it: Dictionary = items[selected]
		var xf := n.transform
		xf.origin += n.global_basis.x.normalized() * 2.0 * n.scale.x
		_spawn(it.id, it.glb, xf)
		selected = items.size() - 1
		_show_edit()
		save()


func _delete() -> void:
	var n := _cur()
	if n:
		items.remove_at(selected)
		n.queue_free()
		deselect()
		save()
