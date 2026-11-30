extends SceneTree
## v2.3 功能测试（headless）：光照时间、机位书签、自动环游、GIF 编码、音频合成、放置吸附、各面板打开。
var main
var bad := 0


func _initialize() -> void:
	main = load("res://main.tscn").instantiate()
	root.add_child(main)
	_run.call_deferred()


func _check(ok: bool, what: String) -> void:
	print("[feat] ", "ok   " if ok else "FAIL ", what)
	if not ok:
		bad += 1


func _run() -> void:
	for i in 3: await process_frame
	# --- 光照：每个原生场景 日出 / 正午 / 日落 / 恢复
	for si in range(main.SCENES.size()):
		main._load_scene(si)
		for i in 2: await process_frame
		var w = main.world
		var sun: DirectionalLight3D = w._main_light()
		var b0 := sun.global_basis if sun else Basis()
		w.set_time_of_day(0.02)
		await process_frame
		var low := sun.global_basis.z.y if sun else 0.0
		w.set_time_of_day(0.5)
		var noon := sun.global_basis.z.y if sun else 0.0
		w.set_time_of_day(-1.0)
		var back := sun.global_basis.is_equal_approx(b0) if sun else true
		if w.tod_is_cycle:
			w.set_time_of_day(0.66)
			_check(absf(w.tod_target - 0.66) < 1e-6, "%s：滑条驱动原作时段" % w.title)
		else:
			_check(sun != null and noon > low and back, "%s：日出太阳更低（%.2f < %.2f），恢复原样 %s" % [w.title, low, noon, back])
	# --- 面板
	main._load_scene(0)
	for i in 2: await process_frame
	for id in ["scenes", "settings", "light", "bookmarks", "place"]:
		main._toggle_sheet(id)
		for i in 3: await process_frame
		_check(main.sheets[id].open and main.sheets[id].body.get_child_count() > 0, "面板「%s」打开且有内容" % id)
	main._close_sheets()
	# --- 机位书签 + 环游
	main._save_setting("bookmarks", main._scene_key(), [])
	main._fill_bookmark_sheet()
	var add: Button = main.sheets.bookmarks.body.get_child(0)
	add.pressed.emit()
	main.feet += Vector3(5, 0, 5)
	main.yaw += 1.0
	add = main.sheets.bookmarks.body.get_child(0)
	add.pressed.emit()
	_check(main._bookmarks().size() == 2, "保存 2 个机位")
	main._goto_bookmark(main._bookmarks()[0])
	await create_timer(0.4).timeout
	var bf: Array = main._bookmarks()[0].feet
	_check(Vector2(main.feet.x, main.feet.z).distance_to(Vector2(bf[0], bf[2])) < 0.01, "前往机位 1（水平位置一致，高度由物理落地）")
	main._start_tour()
	var p0: Vector3 = main.cam.global_position
	for i in 30: await process_frame
	_check(main.touring and main.cam.global_position.distance_to(p0) > 0.01 and main.tour_path.size() == 2, "环游沿机位移动")
	main._stop_tour()
	_check(not main.touring and main.ui_layer.visible and main.mode == "god", "停止环游，界面恢复")
	main._save_setting("bookmarks", main._scene_key(), [])
	main._start_tour()
	for i in 10: await process_frame
	_check(main.touring, "没有机位时绕场景环游")
	main._stop_tour()
	# --- GIF 编码
	var rec: XRecorder = main.recorder
	var frames: Array[PackedByteArray] = []
	for f in 3:
		var img := Image.create(64, 36, false, Image.FORMAT_RGB8)
		img.fill(Color(f / 2.0, 0.5, 1.0 - f / 2.0))
		frames.append(img.get_data())
	var res: Array = rec._encode(frames, 64, 36)
	_check(res[1] and FileAccess.file_exists(res[0]), "GIF 编码：%s" % res[0])
	print("[feat] gif ", ProjectSettings.globalize_path(res[0]) if not String(res[0]).begins_with("/") else res[0])
	# --- 音频合成
	var t0 := Time.get_ticks_msec()
	var pair: Array = main.audio._synth("desert")
	var ms := Time.get_ticks_msec() - t0
	var mw: AudioStreamWAV = pair[1][0]
	var aw: AudioStreamWAV = pair[1][1]
	_check(mw.get_length() > 15.9 and aw.get_length() > 11.9, "音频：音乐 %.1f s，环境音 %.1f s，合成 %d ms" % [mw.get_length(), aw.get_length(), ms])
	var peak := 0
	for i in range(0, mw.data.size(), 2):
		peak = maxi(peak, absi(mw.data.decode_s16(i)))
	_check(peak > 2000 and peak < 32001, "音乐音量合理（峰值 %d）" % peak)
	# --- 放置吸附
	var pl: XPlacer = main.placer
	pl.snap_grid = true
	pl.align_slope = true
	pl.place("crate", "")
	var n: Node3D = pl.items[-1].node
	var bs: float = main.world.body_scale
	_check(absf(fposmod(n.position.x, bs)) < 1e-3 or absf(fposmod(n.position.x, bs) - bs) < 1e-3, "吸附网格：x = %.3f" % n.position.x)
	pl.selected = pl.items.size() - 1
	pl._delete()
	pl.snap_grid = false
	pl.align_slope = false
	# --- 自己的音乐（wav）
	var tmpw := "user://test_music.wav"
	mw.save_to_wav(tmpw)
	var msg: String = main.audio.set_custom_music(FileAccess.get_file_as_bytes(tmpw), "wav")
	_check(msg.begins_with("已设为") and main.audio.custom != null, "导入自己的音乐：%s" % msg)
	main.audio.clear_custom_music()
	_check(main.audio.custom == null, "换回内置音乐")
	# --- 开关：一次点击只切换一次（触屏会同时产生触摸和模拟鼠标事件）
	var sw: XUI.Switch = main.switches.fps
	var before_on := sw.on
	var mb := InputEventMouseButton.new()
	mb.pressed = true
	mb.button_index = MOUSE_BUTTON_LEFT
	var tt := InputEventScreenTouch.new()
	tt.pressed = true
	sw._gui_input(tt)
	sw._gui_input(mb)
	_check(sw.on != before_on, "开关：触摸 + 模拟鼠标只切换一次")
	sw.set_on(before_on)
	# --- 时间文字
	_check(main._tod_text(0.0) == "06:00" and main._tod_text(1.0) == "18:00", "时间文字 06:00–18:00")
	print("[feat] RESULT ", "PASS" if bad == 0 else "FAIL %d" % bad)
	quit(0 if bad == 0 else 1)
