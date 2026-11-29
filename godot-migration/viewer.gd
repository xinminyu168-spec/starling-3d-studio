extends Node3D
## Read-only Godot runtime adapter. Android host must verify the path and content hash.
## No writes to the legacy model/project stores.

var active_model: Node3D
var active_id: String = ""
var last_error: int = OK
var pose: Dictionary = {"yaw": 0.0, "pitch": 0.0, "zoom": 1.0, "x": 0.0, "y": 0.0}
var pivot: Node3D
var camera: Camera3D

func _ready() -> void:
	pivot = Node3D.new()
	add_child(pivot)
	camera = Camera3D.new()
	camera.position = Vector3(0, 0, 4)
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
	var title := Label.new()
	title.text = "Godot 预览" if last_error == OK else "模型加载失败"
	bar.add_child(title)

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
	var next_model := candidate as Node3D
	# Commit only after complete parse and scene generation.
	pivot.add_child(next_model)
	if is_instance_valid(active_model):
		pivot.remove_child(active_model)
		active_model.queue_free()
	active_model = next_model
	active_id = model_id
	apply_pose(pose)
	last_error = OK
	return OK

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
	active_id = ""
	last_error = OK
