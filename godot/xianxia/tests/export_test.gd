extends SceneTree
## 导出测试（headless）：每个原生场景导出场景包 + GLB，检查 zip 结构，并把 GLB 重新载入核对节点、网格、灯光数量
var main
func _initialize() -> void:
	main = load("res://main.tscn").instantiate()
	root.add_child(main)
	_run.call_deferred()
func _run() -> void:
	for i in 3: await process_frame
	var bad := 0
	var list := range(main.SCENES.size())
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--scenes="):
			list = Array(a.substr(9).split(",")).map(func(s): return int(s))
	for si in list:
		main._load_scene(si)
		for i in 5: await process_frame
		var r: Dictionary = await XExporter.export_scene(main, main.world)
		var info := {"scene": main.world.title, "files": r.files, "dir": r.dir}
		for f in r.files:
			var p: String = r.dir.path_join(f)
			info[f] = FileAccess.get_file_as_bytes(p).size()
			if f.ends_with(".zip"):
				var z := ZIPReader.new()
				z.open(p)
				var names := z.get_files()
				info["zip_has"] = [names.has("project.godot"), names.has("snapshot.json"), Array(names).any(func(n): return n.begins_with("data/")), names.size()]
				if not (names.has("project.godot") and names.has("snapshot.json")):
					bad += 1
			if f.ends_with(".glb"):
				var doc := GLTFDocument.new()
				var st := GLTFState.new()
				if doc.append_from_file(p, st) == OK:
					info["glb"] = {"nodes": st.get_nodes().size(), "meshes": st.get_meshes().size(), "lights": st.get_lights().size(), "materials": st.get_materials().size()}
				else:
					bad += 1
		if r.files.size() < 2:
			bad += 1
		print("[export] ", JSON.stringify(info))
	print("[export] RESULT ", "PASS" if bad == 0 else "FAIL %d" % bad)
	quit(0 if bad == 0 else 1)
