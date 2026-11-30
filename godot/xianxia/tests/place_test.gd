extends SceneTree
## 放置与导入测试（headless）：
## 1. 生成各格式样例（obj、stl、ply、png、glb、gltf，以及 --fbx= 给出的 fbx），逐个走导入入口，检查进了物品库并放进场景；
## 2. 每个原生场景放全部内置物品；平台放好后，漫游的地面检测能踩到平台顶面；
## 3. 存档：切走再切回，物品还在；
## 4. 导出：场景包里有 placed.json 和 models/，GLB 里有物品网格。
var main
var bad := 0


func _initialize() -> void:
	main = load("res://main.tscn").instantiate()
	root.add_child(main)
	_run.call_deferred()


func _check(ok: bool, what: String) -> void:
	print("[place] ", "ok   " if ok else "FAIL ", what)
	if not ok:
		bad += 1


func _run() -> void:
	for i in 3: await process_frame
	DirAccess.remove_absolute("user://placed/desert.json")
	main._load_scene(0)
	for i in 3: await process_frame
	var dir := "user://test_in"
	DirAccess.make_dir_recursive_absolute(dir)
	# --- 样例文件
	var obj := "mtllib none.mtl\no cube\nv -1 0 -1\nv 1 0 -1\nv 1 2 -1\nv -1 2 -1\nv -1 0 1\nv 1 0 1\nv 1 2 1\nv -1 2 1\n"
	obj += "f 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 5 1 4 8\n"
	_write_text(dir + "/方块.obj", obj)
	var stl := PackedByteArray()
	stl.resize(84 + 4 * 50)
	stl.encode_u32(80, 4)
	var tv := [Vector3(0, 0, 0), Vector3(1, 0, 0), Vector3(0, 1, 0), Vector3(0, 0, 1)]
	var tris := [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]
	for t in 4:
		for k in 3:
			var v: Vector3 = tv[tris[t][k]]
			stl.encode_float(84 + t * 50 + 12 + k * 12, v.x * 1000.0)   # 毫米单位：应被自动缩放
			stl.encode_float(84 + t * 50 + 16 + k * 12, v.y * 1000.0)
			stl.encode_float(84 + t * 50 + 20 + k * 12, v.z * 1000.0)
	_write_bytes(dir + "/零件.stl", stl)
	_write_text(dir + "/扫描.ply", "ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 2\nproperty list uchar int vertex_indices\nend_header\n0 0 0 255 0 0\n1 0 0 0 255 0\n1 1 0 0 0 255\n0 1 0 255 255 0\n3 0 1 2\n3 0 2 3\n")
	var img := Image.create(64, 32, false, Image.FORMAT_RGB8)
	img.fill(Color(0.8, 0.3, 0.2))
	img.save_png(dir + "/照片.png")
	var pav := XProps.build("pavilion")
	for ext in ["glb", "gltf"]:
		var doc := GLTFDocument.new()
		var st := GLTFState.new()
		doc.append_from_scene(pav, st)
		doc.write_to_filesystem(st, dir + "/亭子模型." + ext)
	pav.free()
	var files := ["方块.obj", "零件.stl", "扫描.ply", "照片.png", "亭子模型.glb", "亭子模型.gltf"]
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--fbx="):
			var src := a.substr(6)
			_write_bytes(dir + "/fbx样例.fbx", FileAccess.get_file_as_bytes(src))
			files.append("fbx样例.fbx")
	# 无扩展名（模拟安卓 content:// 路径）：按文件头识别
	_write_bytes(dir + "/document_1234", FileAccess.get_file_as_bytes(dir + "/亭子模型.glb"))
	files.append("document_1234")
	for f in files:
		var n0: int = main.placer.items.size()
		await main._on_import_picked(true, PackedStringArray([ProjectSettings.globalize_path(dir + "/" + f)]), 0)
		var n1: int = main.placer.items.size()
		var ok: bool = n1 == n0 + 1
		var info := ""
		if ok:
			var box := XImporter._aabb(main.placer.items[-1].node, Transform3D.IDENTITY)
			info = " 尺寸 %s" % str(box.size.snapped(Vector3.ONE * 0.01))
			ok = box.size.length() > 0.1 and box.size.length() < 120.0
		_check(ok, "导入 %s%s" % [f, info])
	# --- 每个原生场景放全部内置物品
	for si in range(main.SCENES.size()):
		main._load_scene(si)
		for i in 3: await process_frame
		var before: int = main.placer.items.size()
		for e in XProps.LIB:
			main.placer.place(e[0], "")
		_check(main.placer.items.size() == before + XProps.LIB.size(), "%s：放置 %d 个内置物品" % [main.world.title, XProps.LIB.size()])
		while main.placer.items.size() > before:   # 清掉刚放的，免得叠在平台位置上
			main.placer.selected = main.placer.items.size() - 1
			main.placer._delete()
		# 平台：放到正前方后，地面检测应踩到平台顶面
		main.placer.place("platform", "")
		var pn: Node3D = main.placer.items[-1].node
		pn.position.y += 1.0 * main.world.body_scale
		if si == 0:
			pn.position += Vector3(-6.0, 0, 0)   # 第一个场景：前方已堆着导入测试的模型，平台挪开再测
		await physics_frame
		await physics_frame
		var top: float = pn.position.y + 0.3 * main.world.body_scale
		var g: Variant = main._ground_at(Vector3(pn.position.x, top + 0.2 * main.world.body_scale, pn.position.z), 2.0 * main.world.body_scale)
		_check(g != null and absf(float(g) - top) < 0.05 * main.world.body_scale, "%s：平台顶面可站立（地面 %s，顶面 %.3f）" % [main.world.title, str(g), top])
		# 选中 + 编辑
		main.placer.selected = main.placer.items.size() - 1
		main.placer._rot(1)
		main.placer._scale(1.15)
		main.placer._dup()
		main.placer._delete()
	# --- 存档：切走再切回
	main._load_scene(1)
	await process_frame
	main._load_scene(0)
	await process_frame
	_check(main.placer.items.size() == files.size() + 1, "第一个场景：存档恢复 %d 个物品" % main.placer.items.size())
	# --- 导出
	var r: Dictionary = await XExporter.export_scene(main, main.world)
	for f in r.files:
		var p: String = r.dir.path_join(f)
		if f.ends_with(".zip"):
			var z := ZIPReader.new()
			z.open(p)
			var names := Array(z.get_files())
			_check(names.has("placed.json") and names.any(func(n): return n.begins_with("models/")), "场景包含 placed.json 和导入模型")
		if f.ends_with(".glb"):
			var doc := GLTFDocument.new()
			var st := GLTFState.new()
			doc.append_from_file(p, st)
			var names2 := st.get_nodes().map(func(n): return n.original_name)
			_check(names2.any(func(n): return String(n).begins_with("pavilion")), "GLB 含放置的亭子（节点 %d）" % st.get_nodes().size())
	# --- 无法识别的文件
	_write_text(dir + "/说明.docx", "not a model")
	var n2: int = main.placer.items.size()
	main._on_import_picked(true, PackedStringArray([ProjectSettings.globalize_path(dir + "/说明.docx")]), 0)
	_check(main.placer.items.size() == n2, "不支持的格式给出提示、不崩溃")
	print("[place] RESULT ", "PASS" if bad == 0 else "FAIL %d" % bad)
	quit(0 if bad == 0 else 1)


func _write_text(p: String, t: String) -> void:
	var f := FileAccess.open(p, FileAccess.WRITE)
	f.store_string(t)
	f.close()


func _write_bytes(p: String, b: PackedByteArray) -> void:
	var f := FileAccess.open(p, FileAccess.WRITE)
	f.store_buffer(b)
	f.close()
