class_name XExporter
## 导出当前场景（设置 → 导出当前场景）。输出到「下载/仙阶导出/<场景>_<时间>/」（没有权限时退回到应用数据目录）：
## 1. 场景包：效果与 App 完全一致。
##    · 原生场景：<场景>_场景包.zip = 一个最小可运行的 Godot 4.5 工程（同一份外壳、场景脚本、着色器、数据）+ snapshot.json（此刻的机位、视角、时间、场景状态）。
##      用 Godot 4.5 打开 project.godot 运行，就是同一段代码、同一份数据、同一时刻。
##    · 网页场景：<场景>.html 本身就是完整场景，任何浏览器打开都与 App 内一致。
## 2. 烘焙 GLB：<场景>.glb，给 Blender / Unity 等使用。几何是此刻的快照，自写着色器换成标准 PBR 颜色，太阳等灯光写成 KHR_lights_punctual。
##    天空、雾、体积光、后期、粒子、着色器动画进不了 GLB（任何通用格式都做不到），这些只在场景包里。

const NOTE := """仙阶导出说明
- 场景包（.zip 或 .html）：效果与 App 内完全一致。
  · .zip：解压后用 Godot 4.5 打开 project.godot，按运行（F5）。里面是同一份场景代码、着色器和数据，snapshot.json 记录导出那一刻的机位和状态。
  · .html：网页场景本身，双击用浏览器打开即可（需要支持 WebGL2 的浏览器）。
- 烘焙 GLB（.glb）：给 Blender、Unity、在线查看器用。单位米，Y 轴向上。
  · 包含：导出那一刻的几何、标准 PBR 颜色和粗糙度、太阳等灯光（KHR_lights_punctual）。
  · 不包含：天空、雾、体积光、后期、粒子、着色器里的动画和细节纹理 —— 通用模型格式无法携带这些，请使用场景包。
"""


static func _out_dir(title: String) -> String:
	var stamp := Time.get_datetime_string_from_system().replace(":", "").replace("T", "_").replace("-", "")
	var base := OS.get_system_dir(OS.SYSTEM_DIR_DOWNLOADS)
	if base != "":
		var d := base.path_join("仙阶导出").path_join("%s_%s" % [title, stamp])
		if DirAccess.make_dir_recursive_absolute(d) == OK and FileAccess.open(d.path_join(".probe"), FileAccess.WRITE) != null:
			DirAccess.remove_absolute(d.path_join(".probe"))
			return d
	var u := OS.get_user_data_dir().path_join("exports").path_join("%s_%s" % [title, stamp])
	DirAccess.make_dir_recursive_absolute(u)
	return u


static func export_scene(main: Node, world: Node) -> Dictionary:
	var title: String = world.title
	var dir := _out_dir(title)
	var files := []
	# ---- 场景包 ----
	if world.get("html_path") != null:
		var html: PackedByteArray = FileAccess.get_file_as_bytes(world.html_path)
		_write(dir.path_join(title + ".html"), html)
		files.append(title + ".html")
		var glb_pre: String = String(world.html_path).get_basename() + "_glb.bin"  # 原样打包（.glb 会被 Godot 导入转换，不能进 APK）
		if FileAccess.file_exists(glb_pre):
			_write(dir.path_join(title + ".glb"), FileAccess.get_file_as_bytes(glb_pre))
			files.append(title + ".glb")
	else:
		var key: String = String(world.get_script().resource_path).get_file().get_basename()
		var ok := _scene_pack(main, world, key, dir.path_join(title + "_场景包.zip"))
		if ok:
			files.append(title + "_场景包.zip")
		await main.get_tree().process_frame
		var root := build_glb_root(world)
		var doc := GLTFDocument.new()
		var state := GLTFState.new()
		if doc.append_from_scene(root, state) == OK and doc.write_to_filesystem(state, dir.path_join(title + ".glb")) == OK:
			files.append(title + ".glb")
		root.free()
	_write(dir.path_join("说明.txt"), NOTE.to_utf8_buffer())
	return {"dir": dir, "files": files, "message": "已导出 %d 个文件到 %s" % [files.size(), dir]}


static func _write(path: String, bytes: PackedByteArray) -> void:
	var f := FileAccess.open(path, FileAccess.WRITE)
	if f:
		f.store_buffer(bytes)
		f.close()


## 场景包：构建时生成的模板（res://packs/<场景>.zip：工程文件、外壳、脚本、着色器）+ 运行时加入该场景的数据文件和 snapshot.json
static func _scene_pack(main: Node, world: Node, key: String, out: String) -> bool:
	var tpl := "res://packs/%s.zip" % key
	var zr := ZIPReader.new()
	if zr.open(tpl) != OK:
		return false
	var zp := ZIPPacker.new()
	if zp.open(out) != OK:
		return false
	for f in zr.get_files():
		zp.start_file(f)
		zp.write_file(zr.read_file(f))
		zp.close_file()
	zr.close()
	var data_dir := "res://data/%s" % key
	var d := DirAccess.open(data_dir)
	if d:
		for f in d.get_files():
			if f.ends_with(".import") or f.ends_with(".uid"):
				continue
			zp.start_file("data/%s/%s" % [key, f])
			zp.write_file(FileAccess.get_file_as_bytes(data_dir.path_join(f)))
			zp.close_file()
	var cam: Camera3D = main.cam
	var snap := {"scene": "res://scenes/%s.gd" % key, "mode": main.mode, "quality": main.quality,
		"camera": [cam.global_position.x, cam.global_position.y, cam.global_position.z, main.yaw, main.pitch],
		"feet": [main.feet.x, main.feet.y, main.feet.z], "god": [main.g_target.x, main.g_target.y, main.g_target.z, main.g_yaw, main.g_pitch, main.g_dist],
		"state": world.snapshot()}
	zp.start_file("snapshot.json")
	zp.write_file(JSON.stringify(snap, "\t").to_utf8_buffer())
	zp.close_file()
	if main.get("placer") != null:
		main.placer.pack_into(zp)   # 放置的物品和导入模型
	zp.start_file("说明.txt")
	zp.write_file(NOTE.to_utf8_buffer())
	zp.close_file()
	zp.close()
	return true


## 烘焙 GLB：把场景里可见的网格和灯光复制出来；自写着色器材质换成标准 PBR（颜色取着色器参数或按着色器类型的代表色）
static func build_glb_root(world: Node) -> Node3D:
	var root := Node3D.new()
	root.name = String(world.title)
	if world.has_method("export_meshes"):
		for mi in world.export_meshes():
			root.add_child(mi)
	_collect(world, root, world)
	return root


static func _collect(n: Node, root: Node3D, world: Node) -> void:
	for c in n.get_children():
		if c is SubViewport or c is CanvasLayer or c is GPUParticles3D:
			continue
		if c is Node3D and not (c as Node3D).visible:
			continue
		if world.has_method("export_skip") and world.export_skip(c):
			continue
		if c is MultiMeshInstance3D:
			var mmi: MultiMeshInstance3D = c
			var mm := mmi.multimesh
			if mm and mm.mesh:
				var n2 := MultiMeshInstance3D.new()
				var mm2 := MultiMesh.new()
				mm2.transform_format = MultiMesh.TRANSFORM_3D
				mm2.mesh = _convert_mesh(mm.mesh, mmi.material_override)
				var cnt := mm.instance_count if mm.visible_instance_count < 0 else mm.visible_instance_count
				mm2.instance_count = cnt
				for i in cnt:
					mm2.set_instance_transform(i, mm.get_instance_transform(i))
				if cnt == 0 or mm2.mesh.get_surface_count() == 0:
					continue
				n2.multimesh = mm2
				n2.name = c.name
				n2.transform = mmi.global_transform
				root.add_child(n2)
		elif c is MeshInstance3D and (c as MeshInstance3D).mesh:
			var mi: MeshInstance3D = c
			var m2 := MeshInstance3D.new()
			m2.mesh = _convert_mesh(mi.mesh, mi.material_override)
			if m2.mesh.get_surface_count() == 0:
				m2.free()
				_collect(c, root, world)
				continue
			m2.name = c.name
			m2.transform = mi.global_transform
			root.add_child(m2)
		elif c is DirectionalLight3D or c is OmniLight3D or c is SpotLight3D:
			var l: Light3D = c.duplicate()
			l.transform = (c as Node3D).global_transform
			root.add_child(l)
		_collect(c, root, world)


static func _convert_mesh(mesh: Mesh, override: Material) -> Mesh:
	var out := ArrayMesh.new()
	if not (mesh is ArrayMesh or mesh is PrimitiveMesh):
		return out
	for s in mesh.get_surface_count():
		if mesh is ArrayMesh and (mesh as ArrayMesh).surface_get_primitive_type(s) != Mesh.PRIMITIVE_TRIANGLES:
			continue  # 点、线（粒子、场线）不进 GLB
		var arr := mesh.surface_get_arrays(s)
		var keep := []
		keep.resize(Mesh.ARRAY_MAX)
		for k in [Mesh.ARRAY_VERTEX, Mesh.ARRAY_NORMAL, Mesh.ARRAY_TEX_UV, Mesh.ARRAY_COLOR, Mesh.ARRAY_INDEX]:
			keep[k] = arr[k]
		out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, keep)
		var src := override if override else mesh.surface_get_material(s)
		out.surface_set_material(out.get_surface_count() - 1, _pbr(src))
	return out


const SHADER_COLORS := {
	"sand": [Color(0.84, 0.68, 0.47), 0.9, 0.0], "sandstone": [Color(0.72, 0.5, 0.34), 0.85, 0.0],
	"soil": [Color(0.3, 0.2, 0.13), 0.85, 0.0], "rock": [Color(0.42, 0.4, 0.36), 0.6, 0.0], "mycelium": [Color(0.88, 0.85, 0.76), 0.6, 0.0],
	"liquid": [Color(0.03, 0.03, 0.035), 0.1, 0.0], "blob": [Color(0.03, 0.03, 0.035), 0.08, 0.0],
	"stone": [Color(0.62, 0.64, 0.62), 0.8, 0.0], "karst": [Color(0.55, 0.58, 0.55), 0.85, 0.0], "jade": [Color(0.5, 0.75, 0.62), 0.3, 0.0],
	"bronze": [Color(0.55, 0.4, 0.25), 0.4, 0.9], "steel": [Color(0.72, 0.74, 0.78), 0.3, 1.0], "foliage": [Color(0.25, 0.42, 0.2), 0.7, 0.0],
	"surface": [Color(0.18, 0.22, 0.38), 0.6, 0.0], "flat": [Color(0.3, 0.3, 0.42), 0.6, 0.0], "energy": [Color(0.45, 0.85, 1.0), 0.3, 0.0],
	"simple": [Color(0.6, 0.6, 0.6), 0.7, 0.0],
}


static func _pbr(src: Material) -> Material:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.7, 0.7, 0.7)
	m.roughness = 0.7
	if src is StandardMaterial3D or src is ORMMaterial3D:
		return src
	if src is ShaderMaterial and (src as ShaderMaterial).shader:
		var sm: ShaderMaterial = src
		var kind := sm.shader.resource_path.get_file().get_basename()
		m.resource_name = kind
		if SHADER_COLORS.has(kind):
			var c: Array = SHADER_COLORS[kind]
			m.albedo_color = c[0]
			m.roughness = c[1]
			m.metallic = c[2]
		if kind == "energy":
			m.emission_enabled = true
			m.emission = SHADER_COLORS.energy[0]
			m.emission_energy_multiplier = 3.0
		for p in ["cap_b", "tip_c"]:  # 孢子之森：菌盖 / 植物尖端颜色（sRGB）
			var v: Variant = sm.get_shader_parameter(p)
			if v is Vector3:
				m.albedo_color = Color(v.x, v.y, v.z)
		if kind == "metal":
			var k: Variant = sm.get_shader_parameter("kind")
			var ki := int(k) if k != null else 0
			m.albedo_color = [Color(0.86, 0.87, 0.9), Color(0.03, 0.03, 0.035), Color(0.3, 0.31, 0.33)][ki]
			m.metallic = [1.0, 0.0, 0.92][ki]
			m.roughness = [0.12, 0.08, 0.35][ki]
	return m
