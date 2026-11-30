class_name XImporter
## 导入入口：把用户的文件变成 App 里能用的东西。
## · .html / .htm             → 网页场景（在内置浏览器里原样运行，见 scenes/web.gd）
## · .glb .gltf .fbx .obj .stl .ply → 模型，进「放置」物品库
## · .png .jpg .jpeg .webp .bmp .tga → 图片板（按图片比例的双面画板），进物品库
## 模型统一转存成 user://imported/models/<名字>.glb：自动把底面中心放到原点，过大或过小（单位不对）时缩放到合理尺寸。
## 安卓文件选择器可能给出没有扩展名的 content:// 路径，这时按文件头识别格式。

const MODEL_EXT := ["glb", "gltf", "fbx", "obj", "stl", "ply"]
const IMAGE_EXT := ["png", "jpg", "jpeg", "webp", "bmp", "tga"]
const WEB_EXT := ["html", "htm"]
const AUDIO_EXT := ["mp3", "ogg", "wav"]
const MODELS := "user://imported/models"


## 按文件头识别格式（扩展名缺失或不可信时）
static func sniff(bytes: PackedByteArray) -> String:
	if bytes.size() < 4:
		return ""
	var head := bytes.slice(0, mini(bytes.size(), 512)).get_string_from_ascii()
	if head.begins_with("glTF"):
		return "glb"
	if head.begins_with("Kaydara FBX"):
		return "fbx"
	if bytes[0] == 0x89 and head.substr(1, 3) == "PNG":
		return "png"
	if bytes[0] == 0xFF and bytes[1] == 0xD8:
		return "jpg"
	if head.begins_with("RIFF") and head.substr(8, 4) == "WEBP":
		return "webp"
	if head.begins_with("BM"):
		return "bmp"
	if head.begins_with("ply"):
		return "ply"
	if head.begins_with("ID3") or (bytes[0] == 0xFF and (bytes[1] & 0xE0) == 0xE0):
		return "mp3"
	if head.begins_with("OggS"):
		return "ogg"
	if head.begins_with("RIFF") and head.substr(8, 4) == "WAVE":
		return "wav"
	var low := head.strip_edges().to_lower()
	if low.begins_with("<!doctype html") or low.begins_with("<html"):
		return "html"
	if low.begins_with("{") and low.contains("\"asset\""):
		return "gltf"
	if low.begins_with("solid"):
		return "stl"
	if low.contains("\nv ") or low.begins_with("v ") or low.begins_with("#") or low.begins_with("mtllib") or low.begins_with("o "):
		return "obj"
	if bytes.size() >= 84:
		var n := bytes.decode_u32(80)
		if 84 + n * 50 == bytes.size():
			return "stl"
	return ""


static func kind_of(ext: String) -> String:
	if ext in WEB_EXT:
		return "web"
	if ext in MODEL_EXT:
		return "model"
	if ext in IMAGE_EXT:
		return "image"
	if ext in AUDIO_EXT:
		return "audio"
	return ""


## 导入一个模型或图片文件，转存为 glb。返回 {ok, path, name, message}
static func import_model(src: String, bytes: PackedByteArray, ext: String, name: String) -> Dictionary:
	DirAccess.make_dir_recursive_absolute(MODELS)
	var tmp := "user://imported/tmp_import." + ext
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	var node: Node3D = null
	match ext:
		"glb", "gltf":
			# .gltf 可能引用同目录的 .bin 和贴图：优先从原位置读
			node = _load_gltf(src if ext == "gltf" and FileAccess.file_exists(src) else tmp, false)
		"fbx":
			node = _load_gltf(tmp, true)
		"obj":
			var mtl := {}
			var dir := src.get_base_dir()
			var text := bytes.get_string_from_utf8()
			for line in text.split("\n", false, 40):
				if line.begins_with("mtllib "):
					var mp := dir.path_join(line.substr(7).strip_edges())
					if FileAccess.file_exists(mp):
						mtl = _parse_mtl(FileAccess.get_file_as_string(mp))
			node = _wrap(parse_obj(text, mtl))
		"stl":
			node = _wrap(parse_stl(bytes))
		"ply":
			node = _wrap(parse_ply(bytes))
		_:
			if ext in IMAGE_EXT:
				node = image_board(bytes, ext)
	DirAccess.remove_absolute(tmp)
	if node == null:
		return {"ok": false, "message": "无法读取这个文件（%s）" % ext}
	var root := _normalize(node)
	var dst := MODELS.path_join(name + ".glb")
	var doc := GLTFDocument.new()
	var st := GLTFState.new()
	var err := doc.append_from_scene(root, st)
	if err == OK:
		err = doc.write_to_filesystem(st, dst)
	root.free()
	if err != OK:
		return {"ok": false, "message": "转存失败（错误 %d）" % err}
	return {"ok": true, "path": dst, "name": name, "message": "已导入模型「%s」，在「放置」里使用" % name}


static func load_glb(path: String) -> Node3D:
	return _load_gltf(path, false)


static func _load_gltf(path: String, fbx: bool) -> Node3D:
	var doc: GLTFDocument = FBXDocument.new() if fbx else GLTFDocument.new()
	var st: GLTFState = FBXState.new() if fbx else GLTFState.new()
	if doc.append_from_file(path, st) != OK:
		return null
	var n := doc.generate_scene(st)
	return n as Node3D


static func _wrap(mesh: ArrayMesh) -> Node3D:
	if mesh == null or mesh.get_surface_count() == 0:
		return null
	var mi := MeshInstance3D.new()
	mi.mesh = mesh
	mi.name = "mesh"
	var r := Node3D.new()
	r.add_child(mi)
	return r


## 底面中心放到原点；最大边超过 60 m 或小于 5 cm（多半是单位不对：毫米、厘米、千米）时缩放到 3 m
static func _normalize(node: Node3D) -> Node3D:
	var box := _aabb(node, Transform3D.IDENTITY)
	var root := Node3D.new()
	root.name = "model"
	root.add_child(node)
	if box.size == Vector3.ZERO:
		return root
	var big := maxf(box.size.x, maxf(box.size.y, box.size.z))
	var s := 1.0
	if big > 60.0 or big < 0.05:
		s = 3.0 / big
	var bottom := Vector3(box.get_center().x, box.position.y, box.get_center().z)
	node.transform = Transform3D(node.transform.basis.scaled(Vector3.ONE * s), (node.transform.origin - bottom) * s)
	return root


static func _aabb(n: Node, xf: Transform3D) -> AABB:
	var out := AABB()
	var first := true
	var t := xf
	if n is Node3D:
		t = xf * (n as Node3D).transform
	if n is MeshInstance3D and (n as MeshInstance3D).mesh:
		out = t * (n as MeshInstance3D).get_aabb()
		first = false
	for c in n.get_children():
		var b := _aabb(c, t)
		if b.size == Vector3.ZERO and b.position == Vector3.ZERO:
			continue
		out = b if first else out.merge(b)
		first = false
	return out


# ---------------------------------------------------------------- 各格式解析
static func _parse_mtl(text: String) -> Dictionary:
	var out := {}
	var cur := ""
	for raw in text.split("\n"):
		var line := raw.strip_edges()
		if line.begins_with("newmtl "):
			cur = line.substr(7).strip_edges()
			out[cur] = Color(0.75, 0.75, 0.75)
		elif line.begins_with("Kd ") and cur != "":
			var v := line.substr(3).split_floats(" ", false)
			if v.size() >= 3:
				out[cur] = Color(v[0], v[1], v[2])
	return out


static func parse_obj(text: String, mtl: Dictionary) -> ArrayMesh:
	var vs := PackedVector3Array()
	var vts := PackedVector2Array()
	var vns := PackedVector3Array()
	var groups := {}   # 材质名 → SurfaceTool
	var cur := ""
	for raw in text.split("\n"):
		var line := raw.strip_edges()
		if line.length() < 2:
			continue
		if line.begins_with("v "):
			var p := line.substr(2).split_floats(" ", false)
			if p.size() >= 3:
				vs.append(Vector3(p[0], p[1], p[2]))
		elif line.begins_with("vt "):
			var t := line.substr(3).split_floats(" ", false)
			if t.size() >= 2:
				vts.append(Vector2(t[0], 1.0 - t[1]))
		elif line.begins_with("vn "):
			var nn := line.substr(3).split_floats(" ", false)
			if nn.size() >= 3:
				vns.append(Vector3(nn[0], nn[1], nn[2]))
		elif line.begins_with("usemtl "):
			cur = line.substr(7).strip_edges()
		elif line.begins_with("f "):
			if not groups.has(cur):
				var st0 := SurfaceTool.new()
				st0.begin(Mesh.PRIMITIVE_TRIANGLES)
				groups[cur] = st0
			var st: SurfaceTool = groups[cur]
			var idx := []
			for tok in line.substr(2).split(" ", false):
				var parts := tok.split("/")
				var vi := int(parts[0])
				vi = vi - 1 if vi > 0 else vs.size() + vi
				var ti := -1
				var ni := -1
				if parts.size() > 1 and parts[1] != "":
					ti = int(parts[1])
					ti = ti - 1 if ti > 0 else vts.size() + ti
				if parts.size() > 2 and parts[2] != "":
					ni = int(parts[2])
					ni = ni - 1 if ni > 0 else vns.size() + ni
				idx.append([vi, ti, ni])
			for k in range(1, idx.size() - 1):
				for c in [idx[0], idx[k + 1], idx[k]]:   # OBJ 逆时针为正面，Godot 顺时针
					if c[1] >= 0 and c[1] < vts.size():
						st.set_uv(vts[c[1]])
					if c[2] >= 0 and c[2] < vns.size():
						st.set_normal(vns[c[2]])
					if c[0] >= 0 and c[0] < vs.size():
						st.add_vertex(vs[c[0]])
	var mesh := ArrayMesh.new()
	for k in groups:
		var st: SurfaceTool = groups[k]
		if vns.is_empty():
			st.generate_normals()
		st.commit(mesh)
		var m := StandardMaterial3D.new()
		m.albedo_color = mtl.get(k, Color(0.75, 0.75, 0.75))
		m.roughness = 0.7
		m.resource_name = str(k) if str(k) != "" else "material"
		mesh.surface_set_material(mesh.get_surface_count() - 1, m)
	return mesh


static func parse_stl(bytes: PackedByteArray) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var n := bytes.decode_u32(80) if bytes.size() >= 84 else 0
	if bytes.size() >= 84 and 84 + n * 50 == bytes.size():
		for i in n:
			var o := 84 + i * 50 + 12
			var tri := []
			for k in 3:
				var q := o + k * 12
				# STL 常为 Z 轴向上：转成 Y 轴向上
				tri.append(Vector3(bytes.decode_float(q), bytes.decode_float(q + 8), -bytes.decode_float(q + 4)))
			for v in [tri[0], tri[2], tri[1]]:
				st.add_vertex(v)
	else:
		var tri := []
		for raw in bytes.get_string_from_utf8().split("\n"):
			var line := raw.strip_edges()
			if line.begins_with("vertex"):
				var p := line.substr(6).split_floats(" ", false)
				tri.append(Vector3(p[0], p[2], -p[1]))
				if tri.size() == 3:
					for v in [tri[0], tri[2], tri[1]]:
						st.add_vertex(v)
					tri.clear()
	st.generate_normals()
	var mesh := st.commit()
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.72, 0.72, 0.74)
	m.roughness = 0.55
	mesh.surface_set_material(0, m)
	return mesh


## PLY：ascii 与 binary_little_endian，读取顶点坐标、可选颜色、多边形面（3D 扫描常用）
static func parse_ply(bytes: PackedByteArray) -> ArrayMesh:
	var hdr_end := -1
	for i in mini(bytes.size() - 10, 65536):
		if bytes[i] == 0x65 and bytes.slice(i, i + 10).get_string_from_ascii() == "end_header":
			hdr_end = i + 10
			break
	if hdr_end < 0:
		return null
	while hdr_end < bytes.size() and bytes[hdr_end] != 0x0A:
		hdr_end += 1
	hdr_end += 1
	var header := bytes.slice(0, hdr_end).get_string_from_ascii().split("\n")
	var fmt := "ascii"
	var elems := []   # [名字, 数量, [[属性名, 类型, 列表计数类型, 列表元素类型]]]
	for line in header:
		var t := line.strip_edges().split(" ", false)
		if t.is_empty():
			continue
		if t[0] == "format":
			fmt = t[1]
		elif t[0] == "element":
			elems.append([t[1], int(t[2]), []])
		elif t[0] == "property" and not elems.is_empty():
			if t[1] == "list":
				elems[-1][2].append([t[4], "list", t[2], t[3]])
			else:
				elems[-1][2].append([t[2], t[1], "", ""])
	if fmt != "ascii" and fmt != "binary_little_endian":
		return null
	var verts := PackedVector3Array()
	var cols := PackedColorArray()
	var faces := []
	var pos := hdr_end
	var words := PackedStringArray()
	var wi := 0
	if fmt == "ascii":
		words = bytes.slice(hdr_end).get_string_from_ascii().replace("\n", " ").replace("\r", " ").split(" ", false)
	var sizes := {"char": 1, "uchar": 1, "int8": 1, "uint8": 1, "short": 2, "ushort": 2, "int16": 2, "uint16": 2,
		"int": 4, "uint": 4, "int32": 4, "uint32": 4, "float": 4, "float32": 4, "double": 8, "float64": 8}
	for e in elems:
		for i in int(e[1]):
			var vals := {}
			for p in e[2]:
				if p[1] == "list":
					var cnt := 0
					if fmt == "ascii":
						cnt = int(words[wi]); wi += 1
					else:
						cnt = int(_rd(bytes, pos, p[2])); pos += sizes.get(p[2], 1)
					var lst := []
					for k in cnt:
						if fmt == "ascii":
							lst.append(int(words[wi])); wi += 1
						else:
							lst.append(int(_rd(bytes, pos, p[3]))); pos += sizes.get(p[3], 4)
					vals[p[0]] = lst
				else:
					if fmt == "ascii":
						vals[p[0]] = float(words[wi]); wi += 1
					else:
						vals[p[0]] = _rd(bytes, pos, p[1]); pos += sizes.get(p[1], 4)
			if e[0] == "vertex":
				verts.append(Vector3(vals.get("x", 0.0), vals.get("y", 0.0), vals.get("z", 0.0)))
				if vals.has("red"):
					cols.append(Color8(int(vals.red), int(vals.green), int(vals.blue)))
			elif e[0] == "face":
				faces.append(vals.get("vertex_indices", vals.get("vertex_index", [])))
	if faces.is_empty():
		return null
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for fc in faces:
		for k in range(1, fc.size() - 1):
			for vi in [fc[0], fc[k + 1], fc[k]]:
				if vi < cols.size():
					st.set_color(cols[vi])
				st.add_vertex(verts[vi])
	st.generate_normals()
	var mesh := st.commit()
	var m := StandardMaterial3D.new()
	m.vertex_color_use_as_albedo = not cols.is_empty()
	m.albedo_color = Color(1, 1, 1) if not cols.is_empty() else Color(0.72, 0.72, 0.74)
	m.roughness = 0.7
	mesh.surface_set_material(0, m)
	return mesh


static func _rd(b: PackedByteArray, o: int, t: String) -> float:
	match t:
		"char", "int8": return b.decode_s8(o)
		"uchar", "uint8": return b.decode_u8(o)
		"short", "int16": return b.decode_s16(o)
		"ushort", "uint16": return b.decode_u16(o)
		"int", "int32": return b.decode_s32(o)
		"uint", "uint32": return b.decode_u32(o)
		"double", "float64": return b.decode_double(o)
	return b.decode_float(o)


## 图片板：高 2 m，宽按图片比例，双面，底边贴地
static func image_board(bytes: PackedByteArray, ext: String) -> Node3D:
	var img := Image.new()
	var err := FAILED
	match ext:
		"png": err = img.load_png_from_buffer(bytes)
		"jpg", "jpeg": err = img.load_jpg_from_buffer(bytes)
		"webp": err = img.load_webp_from_buffer(bytes)
		"bmp": err = img.load_bmp_from_buffer(bytes)
		"tga": err = img.load_tga_from_buffer(bytes)
	if err != OK or img.is_empty():
		return null
	if maxi(img.get_width(), img.get_height()) > 2048:
		var k := 2048.0 / maxi(img.get_width(), img.get_height())
		img.resize(int(img.get_width() * k), int(img.get_height() * k))
	var h := 2.0
	var w := h * img.get_width() / float(img.get_height())
	var q := QuadMesh.new()
	q.size = Vector2(w, h)
	var m := StandardMaterial3D.new()
	m.albedo_texture = ImageTexture.create_from_image(img)
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.roughness = 0.9
	var mi := MeshInstance3D.new()
	mi.mesh = q
	mi.material_override = m
	mi.position.y = h * 0.5
	var r := Node3D.new()
	r.add_child(mi)
	return r
