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
	var fit: Dictionary = viewer._collect_mesh_bounds(old, Transform3D.IDENTITY)
	var box: AABB = fit["box"]
	if box.get_center().length() > 0.0001 or absf(box.size.length() * 0.5 - viewer.fit_radius) > 0.0001:
		push_error("normalized wrapper bounds mismatch")
		quit(1)
		return
	if viewer.mesh_source_ids.is_empty():
		push_error("source mesh mapping empty")
		quit(1)
		return
	var mesh: MeshInstance3D = viewer.mesh_source_ids.keys()[0]
	var source_id := int(viewer.mesh_source_ids[mesh])
	var original_layers := int(viewer.mesh_default_layers[mesh])
	if source_id < 0 or not viewer.apply_geometry_state({"hiddenNodes":[source_id]}) or mesh.layers != 0:
		push_error("source geometry hide failed")
		quit(1)
		return
	if not viewer.apply_geometry_state({"soloNode":source_id}) or mesh.layers != original_layers:
		push_error("source geometry solo failed")
		quit(1)
		return
	if not viewer.apply_geometry_state({}) or mesh.layers != original_layers:
		push_error("source geometry restore failed")
		quit(1)
		return
	if viewer.apply_geometry_state({"hiddenNodes":[999999]}) or mesh.layers != original_layers:
		push_error("invalid source geometry state modified scene")
		quit(1)
		return
	viewer.rotate_by(Vector2(100, 20))
	if not is_equal_approx(viewer.pose.yaw, 35.0) or not is_equal_approx(viewer.pose.pitch, 7.0):
		push_error("rotation failed")
		quit(1)
		return
	viewer.pinch_pan(Vector2(100,100),Vector2(200,100),Vector2(70,120),Vector2(270,120))
	if not is_equal_approx(viewer.pose.zoom, 2.0) or viewer.pose.x <= 0.0 or viewer.pose.y >= 0.0:
		push_error("pinch and pan failed")
		quit(1)
		return
	viewer.apply_pose({})
	if viewer.pose.zoom != 1.0 or viewer.pose.yaw != 0.0 or viewer.pose.x != 0.0:
		push_error("reset failed")
		quit(1)
		return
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
