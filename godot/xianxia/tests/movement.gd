extends SceneTree
## 行走与飞行的行为测试（headless）：godot --headless --path . --fixed-fps 60 -s tests/movement.gd [-- --scenes=0,1,2]
## 每个场景从出生点朝 8 个方向各走 12 秒：统计坠落（下落速度超过 3 m/s）、回到出生点、被边缘挡住的帧数。
## 新外壳下要求：坠落 0、回出生点 0。飞行另测净空与切回漫游。

var main: Node
var log := []


func _initialize() -> void:
	main = load("res://main.tscn").instantiate()
	root.add_child(main)
	_run.call_deferred()


func _frames(n: int) -> void:
	for i in n:
		await physics_frame


func _run() -> void:
	await _frames(3)
	var scenes := range(main.SCENES.size())
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--scenes="):
			scenes = Array(a.substr(9).split(",")).map(func(s): return int(s))
	var bad := 0
	for si in scenes:
		main._load_scene(si)
		await _frames(5)
		var spawn: Vector3 = main.world.fp_feet
		var r := {"scene": main.world.title, "dirs": []}
		for k in 8:
			main.mode = "fp"
			main._apply_mode()
			main._respawn()
			await _frames(30)  # 先落稳
			main.yaw = k * TAU / 8.0
			main.move_vec = Vector2(0, -1)
			var falls := 0
			var respawns := 0
			var travelled := 0.0
			var prev: Vector3 = main.feet
			for f in 720:
				await physics_frame
				var p: Vector3 = main.feet
				if p.distance_to(spawn) < 0.05 and prev.distance_to(spawn) > 3.0:
					respawns += 1
				if main.vel_y < -3.0:
					falls += 1
				travelled += Vector2(p.x - prev.x, p.z - prev.z).length()
				prev = p
			main.move_vec = Vector2.ZERO
			var blocked: int = main.get("blocked_frames") if main.get("blocked_frames") != null else -1
			if main.get("blocked_frames") != null:
				main.blocked_frames = 0
			r.dirs.append({"dir": k, "falls": falls, "respawns": respawns, "moved": snappedf(travelled, 0.1), "blocked": blocked})
			if falls > 0 or respawns > 0:
				bad += 1
		# 飞行：从出生点上升 6 秒、贴地前进 6 秒，然后在当前位置切回漫游
		if main.has_method("_set_mode"):
			main._respawn()
			main._set_mode("fly")
			main.fly_up = 1.0
			await _frames(360)
			main.fly_up = -1.0
			main.move_vec = Vector2(0, -1)
			var min_clear := 1e9
			for f in 360:
				await physics_frame
				var g: Variant = main._ground_at(main.feet, 400.0)
				if g != null:
					min_clear = minf(min_clear, main.feet.y - float(g))
			main.fly_up = 0.0
			main.move_vec = Vector2.ZERO
			main._set_mode("fp")
			await _frames(240)
			var g2: Variant = main._ground_at(main.feet, 2.0)
			r["fly"] = {"min_clearance": snappedf(min_clear, 0.01), "landed": g2 != null, "feet": [snappedf(main.feet.x, 0.1), snappedf(main.feet.y, 0.1), snappedf(main.feet.z, 0.1)]}
			if min_clear < -0.01 or g2 == null:
				bad += 1
			# 飞到虚空上方再切回漫游：应当落回最近的安全落脚点，而不是掉下去
			main._set_mode("fly")
			main.fly_up = 1.0
			await _frames(120)
			main.fly_up = 0.0
			main.yaw += PI * 0.5
			main.pitch = 0.0
			main.move_vec = Vector2(0, -1)
			await _frames(600)
			main.move_vec = Vector2.ZERO
			var below: Variant = main._ground_at(main.feet, 500.0)
			main._set_mode("fp")
			await _frames(300)
			var g3: Variant = main._support(main.feet)
			r["void_switch"] = {"over_void": below == null, "landed": g3 != null and absf(float(g3) - main.feet.y) < 0.05, "y": snappedf(main.feet.y, 0.1)}
			if not r.void_switch.landed:
				bad += 1
		print("[movement] ", JSON.stringify(r))
	print("[movement] RESULT ", "PASS" if bad == 0 else "FAIL %d" % bad)
	quit(0 if bad == 0 else 1)
