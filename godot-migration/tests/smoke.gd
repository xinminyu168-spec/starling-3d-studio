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
	if box.get_center().length() > 0.0001 or absf(maxf(box.size.x,maxf(box.size.y,box.size.z)) * 0.5 - viewer.fit_half_extent) > 0.0001:
		push_error("normalized wrapper bounds mismatch")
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
	# Check both legacy modes against independently evaluated projection terms.
	viewer.lens_zoom = true
	viewer.apply_pose({"yaw":30.0,"pitch":20.0,"zoom":1.5,"x":0.2,"y":-0.1})
	var expected := Vector3(0.8660254,0.1710101,-0.4698463)
	if (viewer.pivot.transform.basis * Vector3.RIGHT).distance_to(expected) > 0.0001 or viewer.pivot.position.length() > 0.0001 or absf(viewer.pivot.scale.x-1.0)>0.0001:
		push_error("legacy optical pose matrix mismatch")
		quit(1)
		return
	if viewer.camera.position.distance_to(Vector3(0,0,5))>0.0001:
		push_error("legacy orbit eye distance mismatch")
		quit(1)
		return
	var p: Projection = viewer.camera.get_camera_projection()
	if absf(p[1][1] - 3.5) > 0.0001 or absf(p[2][1] - (2.0 * 0.1 * 0.583333333)) > 0.0001:
		push_error("legacy optical projection mismatch: " + str(p))
		quit(1)
		return
	viewer.lens_zoom = false
	viewer.apply_pose({"yaw":30.0,"pitch":20.0,"zoom":1.5,"x":0.2,"y":-0.1})
	p = viewer.camera.get_camera_projection()
	if viewer.pivot.position.distance_to(Vector3(0.2,-0.1,0)) > 0.0001 or absf(viewer.pivot.scale.x-1.5) > 0.0001 or absf(p[1][1] - 28.0/12.0)>0.0001 or absf(p[2][0])+absf(p[2][1])>0.0001:
		push_error("legacy model zoom projection mismatch")
		quit(1)
		return
	viewer.lens_zoom = true
	viewer.apply_pose({})
	var parts_path := path.get_base_dir() + "/starling-parts.glb"
	var parts_hash := FileAccess.get_sha256(parts_path)
	if viewer.open_verified_glb(parts_hash + ".glb", parts_path) != OK or not viewer.visibility_supported or viewer.mesh_index.size() != 3:
		push_error("source node identity mapping failed")
		quit(1)
		return
	if not viewer.apply_legacy_visibility({"hiddenNodes":[0]}) or viewer._mesh_allowed(0) or viewer._mesh_allowed(1) or not viewer._mesh_allowed(2):
		push_error("legacy ancestor visibility mismatch")
		quit(1)
		return
	if not viewer.apply_legacy_visibility({"soloNode":1}) or viewer._mesh_allowed(0) or not viewer._mesh_allowed(1) or viewer._mesh_allowed(2):
		push_error("isolation mismatch")
		quit(1)
		return
	var parent_mesh: MeshInstance3D = viewer.mesh_index[0].mesh
	var child_mesh: MeshInstance3D = viewer.mesh_index[1].mesh
	if parent_mesh.layers != 0 or child_mesh.layers == 0 or not child_mesh.is_visible_in_tree():
		push_error("parent mesh suppression incorrectly hides child")
		quit(1)
		return
	if viewer.apply_legacy_visibility({"hiddenNodes":[99999]}) or viewer.solo_node != 1:
		push_error("invalid geometry state mutated preview")
		quit(1)
		return
	viewer.apply_legacy_visibility({})
	if parent_mesh.layers == 0 or child_mesh.layers == 0 or FileAccess.get_sha256(parts_path) != parts_hash:
		push_error("visibility reset or source preservation failed")
		quit(1)
		return
	if not viewer.material_supported or viewer.material_index.size() != 2 or viewer.material_index[0].size() != 3 or viewer.material_index[1].size() != 3:
		push_error("source material mapping failed")
		quit(1)
		return
	var original_material: Material = parent_mesh.get_active_material(0)
	var other_material: Material = parent_mesh.get_active_material(1)
	if not viewer.apply_legacy_materials({"hiddenLayers":[0]}) or parent_mesh.get_active_material(0) != viewer.invisible_surface or child_mesh.get_active_material(0) != viewer.invisible_surface or parent_mesh.get_active_material(1) != other_material:
		push_error("shared material suppression failed")
		quit(1)
		return
	if viewer.apply_legacy_materials({"hiddenLayers":[2049]}) or not viewer.hidden_materials.has(0):
		push_error("invalid material state mutated preview")
		quit(1)
		return
	viewer.apply_legacy_visibility({"soloNode":1})
	if child_mesh.layers == 0 or child_mesh.get_active_material(0) != viewer.invisible_surface:
		push_error("geometry and material visibility are not independent")
		quit(1)
		return
	viewer.apply_legacy_materials({})
	if parent_mesh.get_active_material(0) != original_material or parent_mesh.get_active_material(1) != other_material or FileAccess.get_sha256(parts_path) != parts_hash:
		push_error("material restoration or source preservation failed")
		quit(1)
		return
	# Verify legacy profile ratios/flat mode and isolated material copies.
	viewer.apply_legacy_look({"flat":true,"key":2.0,"ambient":0.0,"exposure":1.04})
	if viewer.key_light.light_energy != 0.0 or viewer.fill_light.light_energy != 0.0 or viewer.rim_light.light_energy != 0.0 or absf(viewer.studio_environment.ambient_light_energy-1.2)>0.0001:
		push_error("legacy flat light behavior mismatch")
		quit(1)
		return
	viewer.apply_legacy_look({"lightProfile":2,"exposure":1.04,"rough":1.13,"effects":{"0":"metal","1":"skin"},"layerStrengths":{"0":1.0}})
	var tuned: Material = parent_mesh.get_active_material(0)
	if not tuned is StandardMaterial3D or tuned == original_material or absf(tuned.roughness-0.28)>0.0001 or absf(tuned.metallic-1.0)>0.0001 or viewer.tuning_skipped != 1 or parent_mesh.get_active_material(1) != other_material or viewer.rim_light.light_energy <= viewer.fill_light.light_energy:
		push_error("legacy light or material tuning mismatch")
		quit(1)
		return
	if not viewer.apply_legacy_materials({"hiddenLayers":[0]}) or parent_mesh.get_active_material(0) != viewer.invisible_surface or not viewer.apply_legacy_materials({}) or parent_mesh.get_active_material(0) != tuned:
		push_error("tuned material visibility restoration failed")
		quit(1)
		return
	viewer.apply_legacy_look({"effects":{"0":"metal"},"layerStrengths":{"0":1.0}})
	var repeated: Material = parent_mesh.get_active_material(0)
	if not repeated is StandardMaterial3D or absf(repeated.roughness-0.28)>0.0001 or absf(original_material.roughness-0.7)>0.0001:
		push_error("material tuning accumulated or modified source")
		quit(1)
		return
	var result_path := path.get_base_dir() + "/starling-pose-result.json"
	DirAccess.remove_absolute(result_path)
	viewer.apply_pose({"yaw":23.0,"pitch":-12.0,"zoom":1.25,"x":0.2,"y":-0.1})
	if viewer.write_pose_result(result_path, "test-session") != OK or FileAccess.file_exists(result_path + ".part"):
		push_error("explicit pose result write failed")
		quit(1)
		return
	var result: Variant = JSON.parse_string(FileAccess.get_file_as_string(result_path))
	if not result is Dictionary or result.get("model") != viewer.active_id or result.get("session") != "test-session" or result.get("pose", {}).get("yaw") != 23.0 or result.has("hiddenLayers"):
		push_error("pose-only save envelope invalid")
		quit(1)
		return
	# A save without visibility edits must not overwrite old visibility.
	if result.has("visibility"):
		push_error("untouched visibility unexpectedly saved")
		quit(1)
		return
	viewer.apply_legacy_visibility({"hiddenNodes":[0],"soloNode":2})
	viewer.geometry_changed = true
	viewer.apply_legacy_materials({"hiddenLayers":[1]})
	viewer.materials_changed = true
	if viewer.write_pose_result(result_path,"test-session") != OK:
		push_error("project state save failed")
		quit(1)
		return
	var saved: Variant = JSON.parse_string(FileAccess.get_file_as_string(result_path))
	# Godot JSON decodes numeric literals as floats. Validate array length,
	# integer-valued elements and exact source indices instead of Variant array equality.
	if not saved is Dictionary:
		push_error("invalid saved envelope")
		quit(1)
		return
	var patch: Dictionary = saved.get("visibility", {})
	var node_ids: Variant = patch.get("hiddenNodes")
	var layer_ids: Variant = patch.get("hiddenLayers")
	if patch.size() != 3 or not node_ids is Array or node_ids.size() != 1 or node_ids[0] != 0 or patch.get("soloNode") != 2 or not layer_ids is Array or layer_ids.size() != 1 or layer_ids[0] != 1:
		push_error("visibility patch incorrect: " + JSON.stringify(patch))
		quit(1)
		return
	# Only explicitly edited compatible look fields may be written.
	if viewer.edit_look({"exposure":1.5,"unknown":1}) or not viewer.look_patch.is_empty():
		push_error("invalid look patch accepted")
		quit(1)
		return
	if not viewer.edit_look({"exposure":1.5,"rough":0.9,"lightProfile":2,"flat":false}):
		push_error("valid look patch rejected")
		quit(1)
		return
	if viewer.look_source.get("effects",{}).get("0") != "metal" or viewer.look_source.get("layerStrengths",{}).get("0") != 1.0:
		push_error("look edit lost existing effect or strength")
		quit(1)
		return
	if viewer.write_pose_result(result_path,"test-session") != OK:
		push_error("look save failed")
		quit(1)
		return
	var with_look: Variant = JSON.parse_string(FileAccess.get_file_as_string(result_path))
	var edited: Dictionary = with_look.get("look",{})
	if edited.size()!=4 or edited.get("exposure")!=1.5 or edited.get("rough")!=0.9 or edited.get("lightProfile")!=2 or edited.get("flat")!=false:
		push_error("explicit look fields incorrect")
		quit(1)
		return
	# Restore the actual serialized patch against a fresh model instance.
	if viewer.open_verified_glb(parts_hash + ".glb", parts_path) != OK or not viewer.apply_legacy_visibility(patch) or not viewer.apply_legacy_materials(patch):
		push_error("serialized project state restore failed")
		quit(1)
		return
	if viewer._mesh_allowed(0) or viewer._mesh_allowed(1) or not viewer._mesh_allowed(2) or not viewer.hidden_materials.has(1):
		push_error("restored visibility differs from saved project")
		quit(1)
		return
	DirAccess.remove_absolute(result_path)
	var default_path := path.get_base_dir() + "/starling-default.glb"
	var default_hash := FileAccess.get_sha256(default_path)
	if viewer.open_verified_glb(default_hash + ".glb",default_path) != OK or not viewer.material_supported or not viewer.material_index.has(2) or viewer.material_index.has(1) or viewer.material_index[2].size() != 3:
		push_error("default material source mapping failed")
		quit(1)
		return
	var default_mesh: MeshInstance3D = viewer.mesh_index[0].mesh
	var original_default: Material = default_mesh.get_active_material(1)
	var original_explicit: Material = default_mesh.get_active_material(0)
	if not viewer.apply_legacy_materials({"hiddenLayers":[2]}) or default_mesh.get_active_material(1) != viewer.invisible_surface or default_mesh.get_active_material(0) != original_explicit:
		push_error("default material hide failed")
		quit(1)
		return
	if not viewer.apply_legacy_materials({}) or default_mesh.get_active_material(1) != original_default or FileAccess.get_sha256(default_path) != default_hash:
		push_error("default material restore failed")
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
