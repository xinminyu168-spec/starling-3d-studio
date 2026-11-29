class_name XLib
## 场景数据加载与通用构建工具（三个场景共用）。数据格式见 blender/xianxia-kit/export_godot.py 与 tools/writer.mjs。


static func load_scene(dir: String) -> Array:
	var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir + "/scene.json"))
	var blob := FileAccess.get_file_as_bytes(dir + "/meshes.bin")
	return [data, blob]


static func sm(path: String, params := {}) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load(path)
	for k in params:
		m.set_shader_parameter(k, params[k])
	return m


static func f32(blob: PackedByteArray, info: Dictionary) -> PackedFloat32Array:
	var off := int(info.off)
	return blob.slice(off, off + int(info.length) * 4).to_float32_array()


static func build_mesh(m: Dictionary, blob: PackedByteArray, materials: Dictionary, fallback: Material) -> ArrayMesh:
	var am := ArrayMesh.new()
	for s in m.surfaces:
		var n := int(s.count)
		var ni := int(s.get("icount", n))
		var arr := []
		arr.resize(Mesh.ARRAY_MAX)
		arr[Mesh.ARRAY_VERTEX] = blob.slice(int(s.pos), int(s.pos) + n * 12).to_vector3_array()
		arr[Mesh.ARRAY_NORMAL] = blob.slice(int(s.nrm), int(s.nrm) + n * 12).to_vector3_array()
		arr[Mesh.ARRAY_CUSTOM1] = blob.slice(int(s.col), int(s.col) + n * 16).to_float32_array()
		var flags := Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT
		if s.has("custom0"):
			arr[Mesh.ARRAY_CUSTOM0] = blob.slice(int(s.custom0), int(s.custom0) + n * 12).to_float32_array()
			flags |= Mesh.ARRAY_CUSTOM_RGB_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT
		arr[Mesh.ARRAY_INDEX] = blob.slice(int(s.idx), int(s.idx) + ni * 4).to_int32_array()
		am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr, [], {}, flags)
		am.surface_set_material(am.get_surface_count() - 1, materials.get(s.material, fallback))
	return am


static func build_all(data: Dictionary, blob: PackedByteArray, materials: Dictionary, fallback: Material) -> Dictionary:
	var out := {}
	for key in data.meshes:
		out[key] = build_mesh(data.meshes[key], blob, materials, fallback)
	return out


static func xf(a: Array) -> Transform3D:
	return Transform3D(Basis(Vector3(a[0], a[1], a[2]), Vector3(a[3], a[4], a[5]), Vector3(a[6], a[7], a[8])),
		Vector3(a[9], a[10], a[11]))


static func multimesh(mesh: Mesh, rows: Array, parent: Node3D, frame := Transform3D.IDENTITY) -> MultiMeshInstance3D:
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_custom_data = true
	mm.mesh = mesh
	mm.instance_count = rows.size()
	var inv := frame.affine_inverse()
	for i in rows.size():
		var r: Array = rows[i]
		mm.set_instance_transform(i, inv * xf(r))
		mm.set_instance_custom_data(i, Color(r[12], r[13], 0.0, 0.0))
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	parent.add_child(mmi)
	return mmi


## 把若干网格实例的三角形合成一个凹多边形碰撞体（只用于脚下地面探测）
static func trimesh_body(parent: Node3D, items: Array) -> StaticBody3D:
	var body := StaticBody3D.new()
	parent.add_child(body)
	for it in items:
		var mesh: Mesh = it[0]
		var t: Transform3D = it[1]
		var cs := CollisionShape3D.new()
		cs.shape = mesh.create_trimesh_shape()
		cs.transform = t
		body.add_child(cs)
	return body


static func lin(hex: String) -> Color:
	## three.js 的 0xRRGGBB 是 sRGB；Godot 的 Color 也按 sRGB 解释，直接用即可
	return Color(hex)
