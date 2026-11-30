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


var sheet: XUI.Sheet
var snap_grid := false     # 吸附网格：落点对齐 1 m（按身体尺度缩放）网格，旋转按 15° 一档
var align_slope := false   # 贴合坡度：物品的竖直方向对齐地面法线


func setup(m: Node, layer: CanvasLayer) -> void:
	main = m
	sheet = XUI.Sheet.new("放置")
	sheet.max_h = 420.0
	layer.add_child(sheet)
	snap_grid = bool(main._get_setting("place", "grid", false))
	align_slope = bool(main._get_setting("place", "slope", false))
	edit_bar = XUI.glass_panel(26, 8)
	edit_bar.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	edit_bar.grow_horizontal = Control.GROW_DIRECTION_BOTH
	edit_bar.grow_vertical = Control.GROW_DIRECTION_BEGIN
	edit_bar.offset_bottom = -(12.0 + main.bottom_inset)
	edit_bar.offset_top = edit_bar.offset_bottom
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 4)
	edit_bar.add_child(row)
	edit_label = XUI.label("", 15, false, true)
	edit_label.custom_minimum_size = Vector2(0, 44)
	edit_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	row.add_child(edit_label)
	for spec in [["↺", func(): _rot(1)], ["↻", func(): _rot(-1)], ["放大", func(): _scale(1.15)], ["缩小", func(): _scale(1 / 1.15)],
			["抬高", func(): _lift(1)], ["降低", func(): _lift(-1)], ["移到眼前", _bring], ["复制", _dup]]:
		var b := XUI.button(spec[0], "plain", 15)
		b.pressed.connect(spec[1])
		row.add_child(b)
	var del := XUI.button("删除", "destructive", 15)
	del.pressed.connect(_delete)
	row.add_child(del)
	var done := XUI.button("完成", "filled", 15)
	done.pressed.connect(deselect)
	row.add_child(done)
	edit_bar.visible = false
	layer.add_child(edit_bar)


func _btn(t: String) -> Button:
	var b := XUI.button(t, "tonal", 15)
	b.custom_minimum_size = Vector2(88, 48)
	return b


# ---------------------------------------------------------------- 场景切换与存档
func attach(w: Node3D, k: String) -> void:
	deselect()
	if sheet:
		sheet.close()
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
func fill_library() -> void:
	sheet.clear()
	var opts := HBoxContainer.new()
	opts.add_theme_constant_override("separation", 16)
	var g := XUI.Switch.new(snap_grid)
	g.toggled.connect(func(on):
		snap_grid = on
		main._save_setting("place", "grid", on))
	var r1 := XUI.row("吸附网格", g)
	r1.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	opts.add_child(r1)
	var sl := XUI.Switch.new(align_slope)
	sl.toggled.connect(func(on):
		align_slope = on
		main._save_setting("place", "slope", on))
	var r2 := XUI.row("贴合坡度", sl)
	r2.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	opts.add_child(r2)
	sheet.body.add_child(opts)
	sheet.body.add_child(XUI.section("建筑与物品 · 点一下放到面前"))
	var grid := GridContainer.new()
	grid.columns = 5
	grid.add_theme_constant_override("h_separation", 8)
	grid.add_theme_constant_override("v_separation", 8)
	sheet.body.add_child(grid)
	for e in XProps.LIB:
		var b := _btn(e[1])
		var id: String = e[0]
		b.pressed.connect(func():
			sheet.close()
			place(id, ""))
		grid.add_child(b)
	sheet.body.add_child(XUI.section("我的模型"))
	var grid2 := GridContainer.new()
	grid2.columns = 3
	grid2.add_theme_constant_override("h_separation", 8)
	grid2.add_theme_constant_override("v_separation", 8)
	sheet.body.add_child(grid2)
	var imp := XUI.button("＋ 导入模型或图片", "filled", 15)
	imp.custom_minimum_size = Vector2(0, 48)
	imp.pressed.connect(func():
		sheet.close()
		main._import_scene())
	grid2.add_child(imp)
	var d := DirAccess.open(MODELS)
	if d:
		for f in d.get_files():
			if f.ends_with(".glb"):
				var b := _btn(f.get_basename())
				b.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
				b.custom_minimum_size = Vector2(150, 48)
				var p := MODELS.path_join(f)
				b.pressed.connect(func():
					sheet.close()
					place("", p))
				grid2.add_child(b)


func place(id: String, glb: String) -> void:
	if world == null:
		return
	var bs: float = world.body_scale
	var yw: float = main.yaw if main.mode != "god" else main.g_yaw
	if snap_grid:
		yw = snappedf(yw, PI / 12.0)
	var hit := _front_hit([])
	var xf := Transform3D(_orient(Basis(Vector3.UP, yw), hit[1]).scaled(Vector3.ONE * bs), hit[0])
	var n := _spawn(id, glb, xf)
	if n == null:
		main._notice("模型读取失败")
		return
	selected = items.size() - 1
	_show_edit()
	save()


## 贴合坡度：把竖直方向转到地面法线（只在打开「贴合坡度」时）
func _orient(b: Basis, normal: Vector3) -> Basis:
	if not align_slope or normal.length() < 0.5 or normal.dot(Vector3.UP) < 0.2:
		return b
	return Basis(Quaternion(Vector3.UP, normal.normalized())) * b


## 落点 + 法线；吸附网格时把落点对齐网格后重新找地面
func _front_hit(exclude: Array) -> Array:
	var p := _front_point(exclude)
	var n := _last_normal
	if snap_grid:
		var g: float = world.body_scale
		var q := Vector3(snappedf(p.x, g), p.y, snappedf(p.z, g))
		var space: PhysicsDirectSpaceState3D = main.get_world_3d().direct_space_state
		var rq := PhysicsRayQueryParameters3D.create(q + Vector3.UP * 3.0 * g, q - Vector3.UP * 6.0 * g)
		rq.exclude = exclude
		var r := space.intersect_ray(rq)
		if r:
			q.y = r.position.y
			n = r.normal
		p = q
	return [p, n]


var _last_normal := Vector3.UP

## 你面前的落点：漫游 / 飞行时是视线前方 5 个身位的地面；全局视角时是画面中心看到的表面
func _front_point(exclude: Array) -> Vector3:
	_last_normal = Vector3.UP
	var cam: Camera3D = main.cam
	var bs: float = world.body_scale
	var space: PhysicsDirectSpaceState3D = main.get_world_3d().direct_space_state
	if main.mode == "god":
		var q := PhysicsRayQueryParameters3D.create(cam.global_position, cam.global_position - cam.global_basis.z * 5000.0)
		q.exclude = exclude
		var r := space.intersect_ray(q)
		if r:
			_last_normal = r.normal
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
		_last_normal = r2.normal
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
		if edit_bar.visible and main.world and main.world.get("html_path") == null:
			main.dock.visible = true
		edit_bar.visible = false


func _show_edit() -> void:
	var it: Dictionary = items[selected]
	edit_label.text = "  " + (XProps.title_of(it.id) if it.glb == "" else String(it.glb).get_file().get_basename()) + "  "
	edit_bar.visible = true
	sheet.close()
	main.dock.visible = false   # 编辑时底部换成编辑条（同一位置，避免两排按钮）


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
		var hit := _front_hit(_bodies(n))
		n.position = hit[0]
		if align_slope:
			var s0 := n.scale
			var yb := Basis(Vector3.UP, atan2(n.basis.z.x, n.basis.z.z))
			n.basis = _orient(yb, hit[1]).scaled(s0)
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
