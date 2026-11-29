extends Node3D
## Read-only Godot runtime adapter. Android host must verify the path and content hash.
## No writes to the legacy model/project stores.

var active_model: Node3D
var active_id: String = ""
var last_error: int = OK
var pose: Dictionary = {"yaw": 0.0, "pitch": 0.0, "zoom": 1.0, "x": 0.0, "y": 0.0}
var pivot: Node3D
var camera: Camera3D
var touches: Dictionary = {}
var gesture_changed: bool = false
var fit_radius: float = 0.8
var source_parents: PackedInt32Array = []
var mesh_source_ids: Dictionary = {}
var mesh_default_layers: Dictionary = {}
var project_warning: String = ""

func _ready() -> void:
	pivot = Node3D.new()
	add_child(pivot)
	camera = Camera3D.new()
	camera.position = Vector3(0, 0, 4)
	camera.fov = 55.0
	camera.near = 0.02
	camera.far = 100.0
	camera.current = true
	add_child(camera)
	var light := DirectionalLight3D.new()
	light.rotation_degrees = Vector3(-40, -35, 0)
	add_child(light)
	var env := WorldEnvironment.new()
	env.environment = Environment.new()
	env.environment.background_mode = Environment.BG_COLOR
	env.environment.background_color = Color("#171f2b")
	env.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.environment.ambient_light_color = Color.WHITE
	env.environment.ambient_light_energy = 0.6
	add_child(env)
	var args := OS.get_cmdline_user_args()
	if args.size() == 4 and args[0] == "starling-preview":
		var result := open_verified_glb(args[1], args[2])
		if result == OK:
			var parsed: Variant = JSON.parse_string(args[3])
			if parsed is Dictionary:
				apply_pose(parsed)
				if not apply_geometry_state(parsed):
					project_warning = "部件状态暂不兼容；原工程保留"
				if parsed.get("legacy_material_state", false):
					project_warning += " · 旧材质设置仍由原引擎保留"
			print("STARLING_GODOT_ANDROID_MODEL_READY")
		else:
			push_error("STARLING_GODOT_ANDROID_MODEL_FAILED:" + str(result))
		_add_preview_controls()
		if result == OK:
			await RenderingServer.frame_post_draw
			print("STARLING_GODOT_ANDROID_FRAME_READY")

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
	reset.text = "复位"
	reset.custom_minimum_size = Vector2(80, 56)
	reset.pressed.connect(func(): apply_pose({}))
	bar.add_child(reset)
	var title := Label.new()
	title.text = "Godot 预览" if last_error == OK else "模型加载失败"
	bar.add_child(title)
	if not project_warning.is_empty():
		var warning := Label.new()
		warning.text = project_warning
		warning.position = Vector2(12, 84)
		layer.add_child(warning)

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
	last_error = doc.append_from_file(validated_path, state)
	if last_error != OK:
		return last_error
	var candidate := doc.generate_scene(state)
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
	var radius := box.size.length() * 0.5
	if not box.position.is_finite() or not box.size.is_finite() or not is_finite(radius) or radius < 0.00000001:
		source.free()
		last_error = ERR_INVALID_DATA
		return last_error
	# Normalize a wrapper only, leaving every imported node and source GLB unchanged.
	var next_model := Node3D.new()
	var normalize := Node3D.new()
	next_model.add_child(normalize)
	var factor := fit_radius / radius
	normalize.scale = Vector3.ONE * factor
	normalize.position = -box.get_center() * factor
	normalize.add_child(source)
	# Commit only after complete parse and scene generation.
	pivot.add_child(next_model)
	if is_instance_valid(active_model):
		pivot.remove_child(active_model)
		active_model.queue_free()
	active_model = next_model
	_index_source_geometry(source, state)
	active_id = model_id
	apply_pose(pose)
	last_error = OK
	return OK

func _index_source_geometry(source: Node, state: GLTFState) -> void:
	source_parents = PackedInt32Array()
	for item in state.get_nodes():
		source_parents.append(item.parent)
	mesh_source_ids.clear()
	mesh_default_layers.clear()
	var pending: Array[Node] = [source]
	while not pending.is_empty():
		var node: Node = pending.pop_back()
		if node is MeshInstance3D and node.mesh != null:
			mesh_default_layers[node] = node.layers
			mesh_source_ids[node] = state.get_node_index(node)
		for child in node.get_children():
			pending.append(child)

func _source_has_ancestor(id: int, ancestor: int) -> bool:
	var steps := 0
	while id >= 0 and id < source_parents.size() and steps <= source_parents.size():
		if id == ancestor:
			return true
		id = source_parents[id]
		steps += 1
	return false

func apply_geometry_state(project: Dictionary) -> bool:
	# Source indices, not Godot node names. Layer mask zero hides only the mesh.
	var raw: Variant = project.get("hiddenNodes", [])
	var hidden: Array[int] = []
	if not raw is Array:
		return false
	for value in raw:
		if not (value is int or value is float):
			return false
		var index := int(value)
		if index < 0 or index >= source_parents.size() or float(index) != float(value):
			return false
		if not hidden.has(index):
			hidden.append(index)
	var solo_raw: Variant = project.get("soloNode", -1)
	if not (solo_raw is int or solo_raw is float):
		return false
	var solo := int(solo_raw)
	if solo < -1 or solo >= source_parents.size() or float(solo) != float(solo_raw):
		return false
	if not hidden.is_empty() or solo >= 0:
		for mesh in mesh_source_ids:
			if int(mesh_source_ids[mesh]) < 0:
				return false
	for mesh in mesh_source_ids:
		var id := int(mesh_source_ids[mesh])
		var shown := solo < 0 or _source_has_ancestor(id, solo)
		for h in hidden:
			if _source_has_ancestor(id, h):
				shown = false
				break
		mesh.layers = int(mesh_default_layers[mesh]) if shown else 0
	return true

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
				print("STARLING_GODOT_GESTURE_APPLIED")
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
	# Mirror existing schema=1 numeric bounds; physical lens/matrix equivalence is not yet asserted.
	pose = {
		"yaw": _bounded(values, "yaw", 0.0, -360.0, 360.0),
		"pitch": _bounded(values, "pitch", 0.0, -85.0, 85.0),
		"zoom": _bounded(values, "zoom", 1.0, 0.3, 2.5),
		"x": _bounded(values, "x", 0.0, -1.5, 1.5),
		"y": _bounded(values, "y", 0.0, -1.5, 1.5)
	}
	pivot.rotation_degrees = Vector3(pose.pitch, pose.yaw, 0.0)
	pivot.position = Vector3(pose.x, pose.y, 0.0)
	pivot.scale = Vector3.ONE * float(pose.zoom)

func close_model() -> void:
	if is_instance_valid(active_model):
		pivot.remove_child(active_model)
		active_model.queue_free()
	active_model = null
	mesh_source_ids.clear()
	mesh_default_layers.clear()
	source_parents.clear()
	touches.clear()
	gesture_changed = false
	active_id = ""
	last_error = OK
