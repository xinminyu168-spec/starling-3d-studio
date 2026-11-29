extends SceneTree
const Viewer = preload("res://viewer.gd")

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1:
		push_error("expected synthetic GLB fixture path")
		quit(1)
		return
	var path := args[0]
	var before := FileAccess.get_sha256(path)
	var viewer := Viewer.new()
	root.add_child(viewer)
	var id := before + ".glb"
	if before.length() != 64 or viewer.open_verified_glb(id, path) != OK or not is_instance_valid(viewer.active_model):
		push_error("runtime GLB load failed")
		quit(1)
		return
	var old: Node3D = viewer.active_model
	if viewer.open_verified_glb(id, path + ".missing.glb") == OK or viewer.active_model != old:
		push_error("failed load did not retain previous scene")
		quit(1)
		return
	viewer.apply_pose({"yaw": 32.0, "pitch": 100.0, "zoom": 5.0, "x": -8.0, "y": "invalid"})
	if viewer.pose.yaw != 32.0 or viewer.pose.pitch != 85.0 or viewer.pose.zoom != 2.5 or viewer.pose.x != -1.5 or viewer.pose.y != 0.0:
		push_error("legacy pose bounds mismatch")
		quit(1)
		return
	if viewer.open_verified_glb(id, path) != OK or viewer.pivot.get_child_count() != 1 or viewer.active_model == old:
		push_error("scene replacement failed")
		quit(1)
		return
	viewer.close_model()
	if viewer.pivot.get_child_count() != 0 or viewer.active_id != "" or FileAccess.get_sha256(path) != before:
		push_error("close or original asset preservation failed")
		quit(1)
		return
	await process_frame
	print("GODOT_MIGRATION_SMOKE_OK")
	quit(0)
