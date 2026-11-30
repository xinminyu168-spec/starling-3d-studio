extends Node3D
## Read-only Godot runtime adapter. Android host must verify the path and content hash.
## Only an explicit save writes a one-use pose result; Android owns project persistence.

var active_model: Node3D
var active_id: String = ""
var last_error: int = OK
var pose: Dictionary = {"yaw": 0.0, "pitch": 0.0, "zoom": 1.0, "x": 0.0, "y": 0.0}
var pivot: Node3D
var camera: Camera3D
var touches: Dictionary = {}
var gesture_changed: bool = false
# Filament ModelViewer.transformToUnitCube: longest dimension = 2.
var fit_half_extent: float = 1.0
var lens_zoom: bool = true
# Legacy ModelViewer targets (0,0,-4), default OrbitManipulator eye (0,0,1).
# The Godot normalized wrapper is centered at the origin, hence distance 5.
const CAMERA_DISTANCE: float = 5.0
const CAMERA_NEAR: float = 0.05
const CAMERA_FAR: float = 1000.0
const SENSOR_HEIGHT_MM: float = 24.0
const BASE_FOCAL_MM: float = 28.0
var mesh_index: Dictionary = {}
var source_parents: Array[int] = []
var visibility_supported: bool = false
var hidden_nodes: Dictionary = {}
var solo_node: int = -1
var visibility_note: String = ""
var parts_status: Label
var material_index: Dictionary = {}
var hidden_materials: Dictionary = {}
var material_supported: bool = false
var invisible_surface: ShaderMaterial
var pose_result_path: String = ""
var pose_session: String = ""
var save_view: Button
var parts_button: Button
var materials_button: Button
var look_button: Button
var reset_button: Button
var geometry_changed: bool = false
var materials_changed: bool = false
var key_light: DirectionalLight3D
var fill_light: SpotLight3D
var rim_light: SpotLight3D
var studio_environment: Environment
var look: Dictionary = {}
var look_patch: Dictionary = {}
var look_source: Dictionary = {}
const LOOK_RANGES := {"exposure": [0.55,1.7], "key": [0.0,2.0], "ambient": [0.0,2.0], "rough": [0.65,1.6], "normal": [0.0,1.0], "reflect": [0.0,2.0], "lightProfile": [0.0,5.0]}
const LOOK_FLAGS := ["flat", "cinematic", "portraitR4"]
var tuning_skipped: int = 0

# Tag the live importer nodes before Godot replaces ImporterMeshInstance3D.
# The built-in conversion copies node metadata; the old state's scene_nodes
# pointers are not safe to use after generate_scene returns.
class SourceIndexExtension extends GLTFDocumentExtension:
	var source_ids: Dictionary = {}
	var marker: StringName

	func _import_post_parse(state: GLTFState) -> Error:
		source_ids.clear()
		var nodes := state.get_nodes()
		for i in range(nodes.size()):
			source_ids[nodes[i]] = i
		return OK

	func _import_node(_state: GLTFState, gltf_node: GLTFNode, _json: Dictionary, node: Node) -> Error:
		if gltf_node.mesh >= 0 and source_ids.has(gltf_node) and node is ImporterMeshInstance3D:
			node.set_meta(marker, source_ids[gltf_node])
		return OK

func _ready() -> void:
	pivot = Node3D.new()
	add_child(pivot)
	camera = Camera3D.new()
	camera.position = Vector3(0, 0, CAMERA_DISTANCE)
	camera.keep_aspect = Camera3D.KEEP_HEIGHT
	camera.near = CAMERA_NEAR
	camera.far = CAMERA_FAR
	camera.current = true
	add_child(camera)
	get_viewport().size_changed.connect(_apply_camera_projection)
	_apply_camera_projection()
	key_light = DirectionalLight3D.new()
	key_light.light_color = Color(1.0,0.96,0.92)
	add_child(key_light)
	fill_light = _make_studio_spot(Vector3(3,1.2,4),Color(0.97,0.98,1.0))
	rim_light = _make_studio_spot(Vector3(2.3,2.8,-3.6),Color(0.90,0.96,1.0))
	var env := WorldEnvironment.new()
	studio_environment = Environment.new()
	env.environment = studio_environment
	studio_environment.background_mode = Environment.BG_COLOR
	studio_environment.background_color = Color("#171f2b")
	studio_environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	studio_environment.ambient_light_color = Color.WHITE
	add_child(env)
	apply_legacy_look({})
	var args := OS.get_cmdline_user_args()
	if args.size() in [6,7] and args[0] == "starling-preview":
		var preferred := args.size() == 7 and args[6] == "preferred"
		pose_result_path = args[4]
		pose_session = args[5]
		var result := open_verified_glb(args[1], args[2])
		if result == OK:
			var parsed: Variant = JSON.parse_string(args[3])
			if parsed is Dictionary:
				if parsed.get("lensZoom",true) is bool:
					lens_zoom = parsed.get("lensZoom",true)
				apply_pose(parsed)
				apply_legacy_look(parsed)
				# If the original state cannot be restored exactly, do not permit
				# editing that category or overwrite its existing saved values.
				if not apply_legacy_visibility(parsed):
					visibility_supported = false
					visibility_note = "原部件状态无法准确恢复"
				if not apply_legacy_materials(parsed):
					material_supported = false
			print("STARLING_GODOT_ANDROID_MODEL_READY")
		else:
			push_error("STARLING_GODOT_ANDROID_MODEL_FAILED:" + str(result))
		if preferred and (result != OK or not visibility_supported or not material_supported or tuning_skipped > 0):
			print("STARLING_GODOT_PREFERRED_RUNTIME_REJECTED")
			get_tree().quit()
			return
		_add_preview_controls()
		if result == OK:
			await RenderingServer.frame_post_draw
			# Canvas coordinates are logical, not Android physical pixels. The
			# test maps them into the actual screenshot's letterboxed viewport.
			var center := save_view.get_global_transform_with_canvas() * (save_view.size * 0.5)
			var canvas_size := get_viewport().get_visible_rect().size
			print("STARLING_GODOT_SAVE_BUTTON_CANVAS:", roundi(center.x), ",", roundi(center.y), ",", roundi(canvas_size.x), ",", roundi(canvas_size.y))
			_report_control_center("PARTS", parts_button)
			_report_control_center("MATERIALS", materials_button)
			_report_control_center("LOOK", look_button)
			_report_control_center("RESET", reset_button)
			print("STARLING_GODOT_ANDROID_FRAME_READY")

# Compatibility renderer uses normalized energy rather than Filament lux/candela.
# Preserve profile ratios and controls; do not claim identical exposure/IBL.
func _make_studio_spot(position_offset: Vector3, tint: Color) -> SpotLight3D:
	var light := SpotLight3D.new()
	light.light_color = tint
	light.position = position_offset
	light.spot_range = 12.0
	light.spot_angle = rad_to_deg(0.85)
	light.spot_angle_attenuation = 1.0
	light.spot_attenuation = 1.0
	add_child(light)
	light.look_at(Vector3.ZERO)
	return light

func apply_legacy_look(values: Dictionary) -> void:
	look_source = values.duplicate(true)
	look = {
		"exposure": _bounded(values,"exposure",1.04,0.55,1.7),
		"key": _bounded(values,"key",1.0,0.0,2.0),
		"ambient": _bounded(values,"ambient",1.0,0.0,2.0),
		"rough": _bounded(values,"rough",1.13,0.65,1.6),
		"normal": _bounded(values,"normal",0.38,0.0,1.0),
		"reflect": _bounded(values,"reflect",0.85,0.0,2.0),
		"flat": values.get("flat",false) == true,
		"cinematic": values.get("cinematic",true) == true,
		"portraitR4": values.get("portraitR4",false) == true,
		"lightProfile": int(_bounded(values,"lightProfile",4.0,0.0,5.0))
	}
	var flat: bool = look.flat
	var profile: int = look.lightProfile
	var cinematic: bool = look.cinematic
	var r4: bool = look.portraitR4 and cinematic and not flat
	var portrait: bool = profile >= 3 and not flat
	var key: float = 0.0 if flat else float(look.key)
	var exposure_ratio: float = float(look.exposure) / 1.04
	var direction := Vector3(0.32,-0.39,-0.86) if r4 else (Vector3(0.38,-0.43,-0.82) if portrait else Vector3(0.58,-0.58,-0.58))
	key_light.look_at_from_position(Vector3.ZERO,direction.normalized(),Vector3.UP)
	key_light.light_energy = key * exposure_ratio * (1.0 if cinematic else 38000.0/46000.0) * (0.78 if r4 else (0.84 if portrait else 1.0))
	key_light.shadow_enabled = cinematic and not flat
	var fill_cd: Array[float] = [0.0,130000.0,20000.0,0.0,130000.0,80000.0]
	var rim_cd: Array[float] = [0.0,25000.0,160000.0,0.0,240000.0,400000.0]
	# Relative intensities only: no photometric calibration of GLES3 yet.
	fill_light.light_energy = (155000.0 if r4 else fill_cd[profile]) / 46000.0 * key * exposure_ratio
	rim_light.light_energy = (165000.0 if r4 else rim_cd[profile]) / 46000.0 * key * exposure_ratio
	studio_environment.ambient_light_energy = 0.6 * clampf((2.0 if flat else float(look.ambient)) * (1.12 if r4 else 1.0),0.25,2.0) * exposure_ratio
	_position_studio_spots()
	_apply_native_tuning(values)

# Validate the entire explicit edit before applying any change.
func edit_look(patch: Dictionary) -> bool:
	if not is_instance_valid(active_model) or patch.is_empty():
		return false
	var next := look_source.duplicate(true)
	for field in patch:
		var value: Variant = patch[field]
		if LOOK_RANGES.has(field):
			if not (value is int or value is float):
				return false
			var n := float(value)
			var limits: Array = LOOK_RANGES[field]
			if not is_finite(n) or n < limits[0] or n > limits[1]:
				return false
			if field == "lightProfile" and n != floorf(n):
				return false
			if field in ["rough","normal","reflect"] and (not material_supported or tuning_skipped > 0):
				return false
		elif field in LOOK_FLAGS:
			if not value is bool:
				return false
		else:
			return false
		next[field] = value
	apply_legacy_look(next)
	for field in patch:
		look_patch[field] = patch[field]
	return true

func _show_look() -> void:
	var dialog := AcceptDialog.new()
	dialog.title = "灯光与基础材质"
	dialog.get_ok_button().text = "应用"
	var cancel := dialog.add_cancel_button("取消")
	var scroll := ScrollContainer.new()
	scroll.custom_minimum_size = Vector2(420,520)
	dialog.add_child(scroll)
	var column := VBoxContainer.new()
	scroll.add_child(column)
	var controls: Dictionary = {}
	var dirty: Dictionary = {}
	var names := {"exposure":"曝光","key":"主光","ambient":"环境光","rough":"粗糙度","normal":"法线强度","reflect":"反射","lightProfile":"灯光方案","flat":"平光","cinematic":"电影光","portraitR4":"人像光"}
	for field in LOOK_RANGES:
		var label := Label.new()
		label.text = names[field]
		column.add_child(label)
		var slider := HSlider.new()
		var limits: Array = LOOK_RANGES[field]
		slider.min_value = limits[0]
		slider.max_value = limits[1]
		slider.step = 1.0 if field == "lightProfile" else 0.01
		slider.value = float(look[field])
		slider.custom_minimum_size = Vector2(380,42)
		slider.editable = not (field in ["rough","normal","reflect"] and (not material_supported or tuning_skipped > 0))
		column.add_child(slider)
		controls[field] = slider
		slider.value_changed.connect(func(_value: float): dirty[field] = true)
	for field in LOOK_FLAGS:
		var flag := CheckButton.new()
		flag.text = names[field]
		flag.button_pressed = bool(look[field])
		column.add_child(flag)
		controls[field] = flag
		flag.toggled.connect(func(_value: bool): dirty[field] = true)
	if not material_supported or tuning_skipped > 0:
		var note := Label.new()
		note.text = "部分材质不兼容，保留原参数"
		column.add_child(note)
	dialog.confirmed.connect(func():
		var patch: Dictionary = {}
		for field in dirty:
			var control: Control = controls[field]
			if control is HSlider and control.editable and not is_equal_approx(control.value,float(look[field])):
				patch[field] = control.value
			elif control is CheckButton and control.button_pressed != bool(look[field]):
				patch[field] = control.button_pressed
		if not patch.is_empty() and edit_look(patch):
			_report_visibility_frame("LOOK_APPLIED")
		dialog.queue_free()
	)
	dialog.canceled.connect(dialog.queue_free)
	add_child(dialog)
	dialog.popup_centered()
	_report_dialog_control("LOOK_EXPOSURE", controls["exposure"])
	_report_dialog_control("LOOK_APPLY", dialog.get_ok_button())
	_report_dialog_control("LOOK_CANCEL", cancel)

func _position_studio_spots() -> void:
	if not is_instance_valid(fill_light) or not is_instance_valid(rim_light):
		return
	var shift := Vector3.ZERO if lens_zoom else Vector3(pose.x,pose.y,0.0)
	fill_light.position = Vector3(3,1.2,4) + shift
	rim_light.position = Vector3(2.3,2.8,-3.6) + shift

# Keep original material resources intact. Tune private shallow copies, sharing
# textures and reusing one copy per distinct imported material within a layer.
# Skip custom/extension materials and unsupported advanced effects, preserving data.
func _apply_native_tuning(values: Dictionary) -> void:
	tuning_skipped = 0
	if not material_supported:
		return
	var effects: Variant = values.get("effects",{})
	var strengths: Variant = values.get("layerStrengths",{})
	for id in material_index:
		var effect: String = str(effects.get(str(id),"")) if effects is Dictionary else ""
		var strength: float = _bounded(strengths,str(id),0.5,0.0,1.0) if strengths is Dictionary else 0.5
		var copies: Dictionary = {}
		var skipped := false
		for entry in material_index[id]:
			var original: Material = entry.source
			entry.erase("tuned")
			if not original is StandardMaterial3D or entry.definition.has("extensions") or effect not in ["","eye","metal"]:
				skipped = true
				continue
			if not copies.has(original):
				var source := original as StandardMaterial3D
				var tuned := source.duplicate(false) as StandardMaterial3D
				if tuned == null:
					skipped = true
					continue
				var base_rough := source.roughness
				var base_metal := source.metallic
				if effect == "eye":
					base_rough = lerpf(base_rough,0.24,strength)
					base_metal = lerpf(base_metal,0.0,strength)
				elif effect == "metal":
					base_rough = lerpf(base_rough,0.28,strength)
					base_metal = lerpf(base_metal,1.0,strength)
				tuned.roughness = clampf(base_rough * float(look.rough)/1.13,0.0,1.0)
				tuned.metallic = clampf(base_metal,0.0,1.0)
				if source.normal_enabled:
					tuned.normal_scale = clampf(source.normal_scale * float(look.normal)/0.38,-16.0,16.0)
				tuned.metallic_specular = clampf(0.5 * float(look.reflect)/0.85,0.0,1.0)
				copies[original] = tuned
			entry["tuned"] = copies[original]
		if skipped:
			tuning_skipped += 1
	_refresh_material_visibility()

func _refresh_material_visibility() -> void:
	for id in material_index:
		for entry in material_index[id]:
			var mesh: MeshInstance3D = entry.mesh
			var visible_material: Material = entry.get("tuned",entry.original)
			mesh.set_surface_override_material(int(entry.surface),invisible_surface if hidden_materials.has(id) else visible_material)

func _add_preview_controls() -> void:
	var layer := CanvasLayer.new()
	add_child(layer)
	var bar := HBoxContainer.new()
	layer.add_child(bar)
	bar.position = Vector2(12, 16)
	var back := Button.new()
	back.text = "返回工作台"
	back.custom_minimum_size = Vector2(160, 56)
	back.pressed.connect(func(): get_tree().quit())
	bar.add_child(back)
	var reset := Button.new()
	reset_button = reset
	reset.text = "复位"
	reset.custom_minimum_size = Vector2(80, 56)
	reset.pressed.connect(func():
		apply_pose({})
		_report_visibility_frame("POSE_RESET")
	)
	bar.add_child(reset)
	var title := Label.new()
	title.text = "Godot 预览" if last_error == OK else "模型加载失败"
	bar.add_child(title)
	var parts := Button.new()
	parts_button = parts
	parts.text = "部件"
	parts.custom_minimum_size = Vector2(80, 56)
	parts.disabled = not visibility_supported
	parts.pressed.connect(_show_parts)
	bar.add_child(parts)
	parts_status = Label.new()
	parts_status.position = Vector2(12, 80)
	layer.add_child(parts_status)
	var materials := Button.new()
	materials_button = materials
	materials.position = Vector2(12, 114)
	materials.custom_minimum_size = Vector2(160, 56)
	materials.text = "材质层" if material_supported else "材质映射未验证"
	materials.disabled = not material_supported
	materials.pressed.connect(_show_materials)
	layer.add_child(materials)
	var lighting := Button.new()
	look_button = lighting
	lighting.position = Vector2(184,114)
	lighting.custom_minimum_size = Vector2(160,56)
	lighting.text = "灯光材质"
	lighting.disabled = last_error != OK
	lighting.pressed.connect(_show_look)
	layer.add_child(lighting)
	save_view = Button.new()
	save_view.position = Vector2(12, 180)
	save_view.custom_minimum_size = Vector2(260, 56)
	save_view.text = "保存工程并返回"
	save_view.disabled = last_error != OK or pose_result_path.is_empty() or pose_session.is_empty()
	save_view.pressed.connect(func():
		var result := write_pose_result(pose_result_path, pose_session)
		print("STARLING_GODOT_POSE_SAVE_RESULT:", result)
		if result == OK:
			print("STARLING_GODOT_POSE_EXPLICIT_SAVE")
			get_tree().quit()
		else:
			save_view.text = "保存失败，请重试"
	)
	layer.add_child(save_view)
	_update_parts_status()

# Diagnostics only; instrumentation still clicks real controls.
func _report_control_center(tag: String, control: Control) -> void:
	if not is_instance_valid(control) or not control.is_visible_in_tree():
		return
	var center := control.get_global_transform_with_canvas() * (control.size * 0.5)
	var window := control.get_window()
	if window != get_tree().root:
		if not window.is_embedded():
			return
		center += Vector2(window.position)
	var canvas_size := get_tree().root.get_visible_rect().size
	print("STARLING_GODOT_CONTROL_", tag, ":", roundi(center.x), ",", roundi(center.y), ",", roundi(canvas_size.x), ",", roundi(canvas_size.y))

func _report_dialog_control(tag: String, control: Control) -> void:
	await RenderingServer.frame_post_draw
	_report_control_center(tag, control)

func _report_visibility_frame(tag: String) -> void:
	await RenderingServer.frame_post_draw
	print("STARLING_GODOT_VISIBILITY_FRAME:", tag)

# Write a one-use result via same-directory rename. No legacy store access.
# A normal exit never calls this method.
func write_pose_result(path: String, session: String) -> Error:
	if not is_instance_valid(active_model) or active_id.is_empty() or path.is_empty() or session.is_empty():
		return ERR_INVALID_PARAMETER
	var pending := path + ".part"
	var out := FileAccess.open(pending, FileAccess.WRITE)
	if out == null:
		return FileAccess.get_open_error()
	var envelope := {"schema": 1, "session": session, "model": active_id, "pose": pose}
	var visibility: Dictionary = {}
	if geometry_changed and visibility_supported:
		var ids := hidden_nodes.keys()
		ids.sort()
		visibility["hiddenNodes"] = ids
		visibility["soloNode"] = solo_node
	if materials_changed and material_supported:
		var ids := hidden_materials.keys()
		ids.sort()
		visibility["hiddenLayers"] = ids
	if not visibility.is_empty():
		envelope["visibility"] = visibility
	if not look_patch.is_empty():
		envelope["look"] = look_patch
	out.store_string(JSON.stringify(envelope))
	out.flush()
	var result := out.get_error()
	out.close()
	if result != OK:
		DirAccess.remove_absolute(pending)
		return result
	result = DirAccess.rename_absolute(pending, path)
	if result != OK:
		DirAccess.remove_absolute(pending)
	return result

func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_GO_BACK_REQUEST:
		get_tree().quit()

func open_verified_glb(model_id: String, validated_path: String) -> int:
	# Only the host can assert trust; this preliminary adapter checks format and existence.
	if not model_id.ends_with(".glb") or not validated_path.to_lower().ends_with(".glb"):
		last_error = ERR_INVALID_PARAMETER
		return last_error
	if not FileAccess.file_exists(validated_path):
		last_error = ERR_FILE_NOT_FOUND
		return last_error
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	var index_extension := SourceIndexExtension.new()
	# Instance IDs may be negative signed 64-bit values; metadata keys must be identifiers.
	index_extension.marker = StringName("starling_source_" + str(index_extension.get_instance_id()).replace("-", "n"))
	GLTFDocument.register_gltf_document_extension(index_extension, true)
	last_error = doc.append_from_file(validated_path, state)
	if last_error != OK:
		GLTFDocument.unregister_gltf_document_extension(index_extension)
		return last_error
	var candidate := doc.generate_scene(state)
	GLTFDocument.unregister_gltf_document_extension(index_extension)
	if not candidate is Node3D:
		if candidate != null:
			candidate.free()
		last_error = ERR_INVALID_DATA
		return last_error
	var source := candidate as Node3D
	var bounds := _collect_mesh_bounds(source, Transform3D.IDENTITY)
	if bounds.is_empty():
		source.free()
		last_error = ERR_INVALID_DATA
		return last_error
	var box: AABB = bounds["box"]
	var half_extent := maxf(box.size.x,maxf(box.size.y,box.size.z)) * 0.5
	if not box.position.is_finite() or not box.size.is_finite() or not is_finite(half_extent) or half_extent < 0.00000001:
		source.free()
		last_error = ERR_INVALID_DATA
		return last_error
	# Normalize a wrapper only, leaving every imported node and source GLB unchanged.
	var next_model := Node3D.new()
	var normalize := Node3D.new()
	next_model.add_child(normalize)
	var factor := fit_half_extent / half_extent
	normalize.scale = Vector3.ONE * factor
	normalize.position = -box.get_center() * factor
	normalize.add_child(source)
	# Commit only after complete parse and scene generation.
	pivot.add_child(next_model)
	if is_instance_valid(active_model):
		pivot.remove_child(active_model)
		active_model.queue_free()
	active_model = next_model
	active_id = model_id
	_index_source_meshes(state, source, index_extension.marker)
	_index_source_materials(state)
	geometry_changed = false
	materials_changed = false
	look_patch.clear()
	hidden_nodes.clear()
	solo_node = -1
	apply_pose(pose)
	last_error = OK
	return OK

# Use source indices captured in the official import extension, not generated names.
# If a conversion changes the mesh mapping (e.g. some skin hierarchies), refuse
# visibility edits rather than hiding the wrong part.
func _index_source_meshes(state: GLTFState, source: Node3D, marker: StringName) -> void:
	mesh_index.clear()
	source_parents.clear()
	visibility_supported = false
	visibility_note = "当前模型的部件映射未验证"
	var nodes := state.get_nodes()
	if nodes.size() > 16384:
		return
	for node in nodes:
		source_parents.append(node.parent)
	var pending: Array[Node] = [source]
	var expected: Dictionary = {}
	for i in range(nodes.size()):
		if nodes[i].mesh >= 0:
			expected[i] = true
	while not pending.is_empty():
		var node: Node = pending.pop_back()
		for child in node.get_children():
			pending.append(child)
		if not node is MeshInstance3D:
			continue
		var mesh := node as MeshInstance3D
		if not mesh.has_meta(marker):
			mesh_index.clear()
			return
		var id: Variant = mesh.get_meta(marker)
		mesh.remove_meta(marker)
		if not id is int or not expected.has(id) or mesh_index.has(id) or mesh.mesh == null:
			mesh_index.clear()
			return
		mesh_index[id] = {"mesh": mesh, "layers": mesh.layers, "shadow": mesh.cast_shadow, "label": nodes[id].original_name}
	# Fail closed on missing/duplicated or converted/skinned mappings until verified.
	if mesh_index.is_empty() or mesh_index.size() != expected.size():
		mesh_index.clear()
		return
	visibility_supported = true
	visibility_note = ""

# Validate source primitive indices AND the exact imported material resource.
# No matching by name, no geometry duplication, no silent remapping of extensions.
func _index_source_materials(state: GLTFState) -> void:
	material_index.clear()
	hidden_materials.clear()
	material_supported = false
	if not visibility_supported:
		return
	var materials := state.get_materials()
	var source_materials: Array = state.json.get("materials", [])
	var nodes: Array = state.json.get("nodes", [])
	var meshes: Array = state.json.get("meshes", [])
	if materials.size() != source_materials.size() or materials.size() > 2048:
		return
	var candidate: Dictionary = {}
	var imported_meshes := state.get_meshes()
	if imported_meshes.size() != meshes.size():
		return
	for id in mesh_index:
		var mesh: MeshInstance3D = mesh_index[id].mesh
		if id >= nodes.size() or mesh.material_override != null:
			return
		var mesh_id: int = nodes[id].get("mesh", -1)
		if mesh_id < 0 or mesh_id >= meshes.size():
			return
		var primitives: Array = meshes[mesh_id].get("primitives", [])
		var imported: ImporterMesh = imported_meshes[mesh_id].get_mesh()
		if imported == null or imported.get_surface_count() != primitives.size() or mesh.mesh.get_surface_count() != primitives.size():
			return
		for surface in range(primitives.size()):
			var material_id: int = primitives[surface].get("material", -1)
			var label := ""
			var active := mesh.get_active_material(surface)
			if not primitives[surface].has("material"):
				# Legacy namedLocalBuffer appends ONE shared default slot to source IDs.
				# Godot 4.5.1 generates a fresh StandardMaterial3D for each such primitive.
				material_id = source_materials.size()
				if material_id >= 2048 or not active is StandardMaterial3D or materials.has(active):
					return
				label = "默认材质"
			else:
				if material_id < 0 or material_id >= materials.size() or materials[material_id] == null or active != materials[material_id]:
					return
				label = str(source_materials[material_id].get("name", ""))
			# Require the exact importer surface resource even for default materials.
			if active != imported.get_surface_material(surface):
				return
			if not candidate.has(material_id):
				candidate[material_id] = []
			candidate[material_id].append({"mesh": mesh, "surface": surface, "original": mesh.get_surface_override_material(surface), "source": active, "definition": source_materials[material_id] if material_id < source_materials.size() else {}, "label": label})
	if candidate.is_empty():
		return
	material_index = candidate
	if invisible_surface == null:
		var shader := Shader.new()
		shader.code = "shader_type spatial; render_mode unshaded, depth_draw_never, shadows_disabled; void fragment() { discard; }"
		invisible_surface = ShaderMaterial.new()
		invisible_surface.shader = shader
	material_supported = true

func apply_legacy_materials(values: Dictionary) -> bool:
	if not material_supported:
		return false
	var raw: Variant = values.get("hiddenLayers", [])
	if not raw is Array or raw.size() > 2048:
		return false
	var next_hidden: Dictionary = {}
	for value in raw:
		if not (value is int or value is float):
			return false
		if not is_finite(float(value)) or float(value) != floorf(float(value)):
			return false
		var id := int(value)
		if not material_index.has(id):
			return false
		next_hidden[id] = true
	hidden_materials = next_hidden
	_refresh_material_visibility()
	return true

func _show_materials() -> void:
	if not material_supported:
		return
	var dialog := AcceptDialog.new()
	dialog.title = "材质层"
	var column := VBoxContainer.new()
	dialog.add_child(column)
	var all := Button.new()
	all.text = "显示全部材质"
	all.pressed.connect(func():
		if apply_legacy_materials({}):
			materials_changed = true
			_report_visibility_frame("MATERIALS_ALL")
		dialog.hide()
	)
	column.add_child(all)
	var scroll := ScrollContainer.new()
	scroll.custom_minimum_size = Vector2(300, 340)
	column.add_child(scroll)
	var rows := VBoxContainer.new()
	scroll.add_child(rows)
	var ids := material_index.keys()
	ids.sort()
	for id in ids:
		var label := str(material_index[id][0].label)
		var toggle := Button.new()
		toggle.text = ("%s #%d · %s" % ["显示" if hidden_materials.has(id) else "隐藏", id + 1, label if not label.is_empty() else "材质"]).left(48)
		toggle.pressed.connect(func():
			var next := hidden_materials.duplicate()
			if next.has(id):
				next.erase(id)
			else:
				next[id] = true
			if apply_legacy_materials({"hiddenLayers":next.keys()}):
				materials_changed = true
			dialog.hide()
		)
		rows.add_child(toggle)
	add_child(dialog)
	dialog.confirmed.connect(dialog.queue_free)
	dialog.canceled.connect(dialog.queue_free)
	dialog.visibility_changed.connect(func(): if not dialog.visible: dialog.queue_free())
	dialog.popup_centered()
	_report_dialog_control("MATERIALS_ALL", all)

func _is_descendant_or_self(id: int, ancestor: int) -> bool:
	var current := id
	for step in range(source_parents.size()):
		if current == ancestor:
			return true
		if current < 0 or current >= source_parents.size():
			return false
		current = source_parents[current]
	return false

func apply_legacy_visibility(values: Dictionary) -> bool:
	if not visibility_supported:
		_update_parts_status()
		return false
	var next_hidden: Dictionary = {}
	var raw: Variant = values.get("hiddenNodes", [])
	if not raw is Array or raw.size() > 16384:
		return false
	for v in raw:
		if not (v is int or v is float):
			return false
		if not is_finite(float(v)) or float(v) != floorf(float(v)):
			return false
		var id := int(v)
		if id < 0 or id >= source_parents.size():
			return false
		next_hidden[id] = true
	var raw_solo: Variant = values.get("soloNode", -1)
	if not (raw_solo is int or raw_solo is float):
		return false
	if not is_finite(float(raw_solo)) or float(raw_solo) != floorf(float(raw_solo)):
		return false
	var next_solo := int(raw_solo)
	if next_solo < -1 or next_solo >= source_parents.size():
		return false
	hidden_nodes = next_hidden
	solo_node = next_solo
	_refresh_visibility()
	return true

func _mesh_allowed(id: int) -> bool:
	if solo_node >= 0 and not _is_descendant_or_self(id, solo_node):
		return false
	var current := id
	for step in range(source_parents.size()):
		if current < 0 or current >= source_parents.size():
			return true
		if hidden_nodes.has(current):
			return false
		current = source_parents[current]
	return current < 0

func _refresh_visibility() -> void:
	for id in mesh_index:
		var entry: Dictionary = mesh_index[id]
		var mesh: MeshInstance3D = entry.mesh
		var allowed := _mesh_allowed(id)
		# Do not hide a parent Node3D: its renderable child may be isolated.
		mesh.layers = int(entry.layers) if allowed else 0
		mesh.cast_shadow = int(entry.shadow) if allowed else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_update_parts_status()

func _update_parts_status() -> void:
	if not is_instance_valid(parts_status):
		return
	var count := 0
	for id in mesh_index:
		if _mesh_allowed(id):
			count += 1
	parts_status.text = "几何部件 %d / %d" % [count, mesh_index.size()] if visibility_supported else visibility_note

func _show_parts() -> void:
	if not visibility_supported:
		return
	var dialog := AcceptDialog.new()
	dialog.title = "几何部件"
	var column := VBoxContainer.new()
	dialog.add_child(column)
	var all := Button.new()
	all.text = "显示全部"
	all.pressed.connect(func():
		if apply_legacy_visibility({}):
			geometry_changed = true
			_report_visibility_frame("PARTS_ALL")
		dialog.hide()
	)
	column.add_child(all)
	var scroll := ScrollContainer.new()
	scroll.custom_minimum_size = Vector2(300, 340)
	column.add_child(scroll)
	var rows := VBoxContainer.new()
	scroll.add_child(rows)
	for id in mesh_index:
		var entry: Dictionary = mesh_index[id]
		var label := str(entry.label)
		if label.is_empty():
			label = "部件"
		var row := HBoxContainer.new()
		rows.add_child(row)
		var toggle := Button.new()
		toggle.text = ("%s #%d · %s" % ["显示" if not _mesh_allowed(id) else "隐藏", id + 1, label]).left(48)
		toggle.pressed.connect(func():
			if _mesh_allowed(id):
				hidden_nodes[id] = true
			else:
				solo_node = -1
				var parent: int = id
				for step in range(source_parents.size()):
					if parent < 0 or parent >= source_parents.size():
						break
					hidden_nodes.erase(parent)
					parent = source_parents[parent]
			geometry_changed = true
			_refresh_visibility()
			dialog.hide()
		)
		row.add_child(toggle)
		var isolate := Button.new()
		isolate.text = "隔离"
		isolate.pressed.connect(func():
			hidden_nodes.clear()
			solo_node = id
			geometry_changed = true
			_refresh_visibility()
			dialog.hide()
		)
		row.add_child(isolate)
	add_child(dialog)
	dialog.confirmed.connect(dialog.queue_free)
	dialog.canceled.connect(dialog.queue_free)
	dialog.visibility_changed.connect(func(): if not dialog.visible: dialog.queue_free())
	dialog.popup_centered()
	_report_dialog_control("PARTS_ALL", all)

func _collect_mesh_bounds(node: Node, parent: Transform3D) -> Dictionary:
	var transform := parent
	if node is Node3D:
		transform = parent * (node as Node3D).transform
	var result: Dictionary = {}
	if node is MeshInstance3D and (node as MeshInstance3D).mesh != null:
		result["box"] = transform * (node as MeshInstance3D).get_aabb()
	for child in node.get_children():
		var part := _collect_mesh_bounds(child, transform)
		if not part.is_empty():
			var child_box: AABB = part["box"]
			if result.has("box"):
				var current: AABB = result["box"]
				result["box"] = current.merge(child_box)
			else:
				result["box"] = child_box
	return result

func rotate_by(delta: Vector2) -> void:
	var next := pose.duplicate()
	next["yaw"] = wrapf(float(pose.yaw) + delta.x * 0.35, -180.0, 180.0)
	next["pitch"] = float(pose.pitch) + delta.y * 0.35
	apply_pose(next)

func pinch_pan(old_a: Vector2, old_b: Vector2, new_a: Vector2, new_b: Vector2) -> void:
	var next := pose.duplicate()
	var old_distance := old_a.distance_to(old_b)
	var new_distance := new_a.distance_to(new_b)
	if old_distance > 2.0 and new_distance > 2.0:
		next["zoom"] = float(pose.zoom) * new_distance / old_distance
	var center_delta := (new_a + new_b - old_a - old_b) * 0.5
	var view_height := maxf(get_viewport().get_visible_rect().size.y, 1.0)
	next["x"] = float(pose.x) + center_delta.x * 4.0 / view_height
	next["y"] = float(pose.y) - center_delta.y * 4.0 / view_height
	apply_pose(next)

func _unhandled_input(event: InputEvent) -> void:
	if not is_instance_valid(active_model):
		return
	if event is InputEventScreenTouch:
		if event.pressed:
			if touches.is_empty():
				gesture_changed = false
			touches[event.index] = event.position
		else:
			touches.erase(event.index)
			if touches.is_empty() and gesture_changed:
				gesture_changed = false
				print("STARLING_GODOT_GESTURE_APPLIED:",float(pose.yaw),",",float(pose.pitch),",",float(pose.zoom))
				_report_gesture_frame()
	elif event is InputEventScreenDrag and touches.has(event.index):
		var old: Vector2 = touches[event.index]
		var now: Vector2 = event.position
		if touches.size() == 1:
			rotate_by(now - old)
			gesture_changed = true
		elif touches.size() == 2:
			var other: Vector2
			for key in touches:
				if key != event.index:
					other = touches[key]
			pinch_pan(old, other, now, other)
			gesture_changed = true
		touches[event.index] = now

func _report_gesture_frame() -> void:
	# Only emit the rendered marker after the next real frame, not on input receipt.
	await RenderingServer.frame_post_draw
	print("STARLING_GODOT_GESTURE_FRAME_READY")

func _bounded(values: Dictionary, key: String, default_value: float, low: float, high: float) -> float:
	var raw: Variant = values.get(key, default_value)
	if not (raw is float or raw is int):
		return default_value
	var value := float(raw)
	return clampf(value, low, high) if is_finite(value) else default_value

func apply_pose(values: Dictionary) -> void:
	# Keep the five-field saved pose contract. lens_zoom is existing project state,
	# not an implicit write-back; both modes match the original host's math.
	pose = {
		"yaw": _bounded(values, "yaw", 0.0, -360.0, 360.0),
		"pitch": _bounded(values, "pitch", 0.0, -85.0, 85.0),
		"zoom": _bounded(values, "zoom", 1.0, 0.3, 2.5),
		"x": _bounded(values, "x", 0.0, -1.5, 1.5),
		"y": _bounded(values, "y", 0.0, -1.5, 1.5)
	}
	# Android Matrix multiplies Rx then Ry; explicit basis avoids Euler order ambiguity.
	var basis := Basis(Vector3.RIGHT,deg_to_rad(float(pose.pitch))) * Basis(Vector3.UP,deg_to_rad(float(pose.yaw)))
	var scale_factor := 1.0 if lens_zoom else float(pose.zoom)
	pivot.transform = Transform3D(basis.scaled(Vector3.ONE * scale_factor),Vector3.ZERO if lens_zoom else Vector3(pose.x,pose.y,0.0))
	_apply_camera_projection()
	_position_studio_spots()

func _apply_camera_projection() -> void:
	if not is_instance_valid(camera):
		return
	# Filament 1.56 uses a 24 mm vertical sensor and shift*2 in NDC.
	var focal := BASE_FOCAL_MM * (float(pose.zoom) if lens_zoom else 1.0)
	var height := CAMERA_NEAR * SENSOR_HEIGHT_MM / focal
	# Frustum center translation has the opposite sign of image translation.
	# Filament's aspect factor cancels against the horizontal frustum width.
	var offset := Vector2(-float(pose.x),-float(pose.y)) * (height * 0.583333333) if lens_zoom else Vector2.ZERO
	camera.set_frustum(height,offset,CAMERA_NEAR,CAMERA_FAR)

func close_model() -> void:
	if is_instance_valid(active_model):
		pivot.remove_child(active_model)
		active_model.queue_free()
	active_model = null
	material_index.clear()
	hidden_materials.clear()
	material_supported = false
	mesh_index.clear()
	source_parents.clear()
	hidden_nodes.clear()
	solo_node = -1
	visibility_supported = false
	touches.clear()
	gesture_changed = false
	look_patch.clear()
	look_source.clear()
	active_id = ""
	last_error = OK
