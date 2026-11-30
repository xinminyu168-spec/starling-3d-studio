class_name XRecorder
extends Node
## 录制 GIF：每 0.1 s 抓一帧（缩到 480 宽），最长 12 s；停止后在后台线程编码，不卡画面。
## 编码：256 色固定调色板（RGB 3-3-2）+ 4×4 有序抖动；LZW 用「不压缩」写法（9 位定长码、每 254 个码重置字典），
## 编码只需一次遍历，GDScript 也够快；文件比压缩 GIF 大一些（约每像素 1.1 字节）。

const FPS := 10
const MAX_SECONDS := 12.0
const WIDTH := 480

var recording := false
var frames: Array[PackedByteArray] = []
var w := 0
var h := 0
var acc := 0.0
var elapsed := 0.0
var thread: Thread
var on_done: Callable    # func(path: String, ok: bool)
var on_tick: Callable    # func(seconds: float)


func start() -> void:
	frames.clear()
	acc = 0.0
	elapsed = 0.0
	recording = true


func stop(done: Callable) -> void:
	if not recording:
		return
	recording = false
	on_done = done
	if frames.is_empty():
		done.call("", false)
		return
	thread = Thread.new()
	thread.start(_encode.bind(frames.duplicate(), w, h))


func _process(dt: float) -> void:
	if thread and not thread.is_alive():
		var res: Array = thread.wait_to_finish()
		thread = null
		on_done.call(res[0], res[1])
	if not recording:
		return
	elapsed += dt
	acc += dt
	if on_tick.is_valid():
		on_tick.call(elapsed)
	if elapsed >= MAX_SECONDS:
		stop(on_done if on_done.is_valid() else func(_p, _o): pass)
		return
	if acc >= 1.0 / FPS:
		acc = 0.0
		await RenderingServer.frame_post_draw
		var img := get_viewport().get_texture().get_image()
		w = WIDTH
		h = int(round(WIDTH * img.get_height() / float(img.get_width()) / 2.0)) * 2
		img.resize(w, h, Image.INTERPOLATE_BILINEAR)
		img.convert(Image.FORMAT_RGB8)
		frames.append(img.get_data())


static func out_dir() -> String:
	for base in [OS.get_system_dir(OS.SYSTEM_DIR_PICTURES).path_join("仙阶"), OS.get_system_dir(OS.SYSTEM_DIR_DOWNLOADS).path_join("仙阶导出")]:
		if not base.is_absolute_path():
			continue   # 系统没有图片 / 下载目录（桌面调试）时得到的是相对路径
		if DirAccess.make_dir_recursive_absolute(base) == OK:
			var probe := FileAccess.open(base.path_join(".probe"), FileAccess.WRITE)
			if probe:
				probe.close()
				DirAccess.remove_absolute(base.path_join(".probe"))
				return base
	var u := OS.get_user_data_dir().path_join("captures")
	DirAccess.make_dir_recursive_absolute(u)
	return u


func _encode(fr: Array, fw: int, fh: int) -> Array:
	var stamp := Time.get_datetime_string_from_system().replace(":", "").replace("T", "_").replace("-", "")
	var path := out_dir().path_join("仙阶_%s.gif" % stamp)
	var f := FileAccess.open(path, FileAccess.WRITE)
	if f == null:
		return ["", false]
	f.store_buffer("GIF89a".to_ascii_buffer())
	f.store_16(fw)
	f.store_16(fh)
	f.store_8(0xF7)   # 全局调色板 256 色
	f.store_8(0)
	f.store_8(0)
	var pal := PackedByteArray()
	pal.resize(768)
	for i in 256:
		pal[i * 3] = int(((i >> 5) & 7) * 255 / 7.0)
		pal[i * 3 + 1] = int(((i >> 2) & 7) * 255 / 7.0)
		pal[i * 3 + 2] = int((i & 3) * 255 / 3.0)
	f.store_buffer(pal)
	f.store_buffer(PackedByteArray([0x21, 0xFF, 0x0B]) + "NETSCAPE2.0".to_ascii_buffer() + PackedByteArray([3, 1, 0, 0, 0]))   # 循环播放
	var bayer := [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
	var n := fw * fh
	for data in fr:
		f.store_buffer(PackedByteArray([0x21, 0xF9, 4, 0, 100 / FPS, 0, 0, 0]))   # 每帧 0.1 s
		f.store_buffer(PackedByteArray([0x2C, 0, 0, 0, 0, fw & 255, fw >> 8, fh & 255, fh >> 8, 0, 8]))
		var out := PackedByteArray()
		out.resize(int(n * 9 / 8.0) + n / 254 * 2 + 16)
		var o := 0
		var bits := 0
		var nb := 0
		# 9 位码，低位在前
		bits = 256
		nb = 9
		var run := 0
		var px: PackedByteArray = data
		for y in fh:
			var row := y * fw * 3
			var by := (y & 3) * 4
			for x in fw:
				var d: int = bayer[by + (x & 3)]
				var i := row + x * 3
				var r := mini(px[i] + d * 2, 255) >> 5
				var g := mini(px[i + 1] + d * 2, 255) >> 5
				var b := mini(px[i + 2] + d * 4, 255) >> 6
				bits |= ((r << 5) | (g << 2) | b) << nb
				nb += 9
				while nb >= 8:
					out[o] = bits & 255
					o += 1
					bits >>= 8
					nb -= 8
				run += 1
				if run == 254:
					run = 0
					bits |= 256 << nb
					nb += 9
					while nb >= 8:
						out[o] = bits & 255
						o += 1
						bits >>= 8
						nb -= 8
		bits |= 257 << nb
		nb += 9
		while nb > 0:
			out[o] = bits & 255
			o += 1
			bits >>= 8
			nb -= 8
		var k := 0
		while k < o:
			var c := mini(255, o - k)
			f.store_8(c)
			f.store_buffer(out.slice(k, k + c))
			k += c
		f.store_8(0)
	f.store_8(0x3B)
	f.close()
	return [path, true]
