class_name XAudio
extends Node
## 背景音乐与环境音：不带音频文件，开场在后台线程合成两段可循环的音频（16 kHz 单声道），合成好就淡入。
## · 音乐：五声音阶的柔和铺底和弦（慢起慢收）+ 偶尔的钟片泛音，16 s 一循环；每个场景用不同的主音和速度。
## · 环境音：随时间起伏的低通噪声（风）。孢子之森加轻微高频虫鸣，磁暴之域换成低沉的电磁嗡鸣。

const RATE := 16000
const PROFILES := {
	"xianxia": {"root": 146.83, "wind": 0.5, "kind": "wind"},    # D
	"desert": {"root": 110.0, "wind": 0.9, "kind": "wind"},      # A
	"shattered": {"root": 130.81, "wind": 0.25, "kind": "wind"}, # C
	"spore": {"root": 164.81, "wind": 0.2, "kind": "forest"},    # E
	"ferro": {"root": 98.0, "wind": 0.0, "kind": "hum"},         # G
}

var music := AudioStreamPlayer.new()
var ambient := AudioStreamPlayer.new()
var music_on := false
var ambient_on := false
var key := ""
var thread: Thread
var cache := {}
var custom: AudioStream = null


func _ready() -> void:
	for p in [music, ambient]:
		p.volume_db = -80.0
		add_child(p)
	_load_custom()


const CUSTOM := "user://music"


## 自己的音乐（.mp3 .ogg .wav）：存一份到 user://music/，之后优先播放它
func set_custom_music(bytes: PackedByteArray, ext: String) -> String:
	var st := _decode(bytes, ext)
	if st == null:
		return "这个音乐文件读不了（支持 .mp3 .ogg .wav）"
	clear_custom_music()
	DirAccess.make_dir_recursive_absolute(CUSTOM)
	var f := FileAccess.open(CUSTOM.path_join("bgm." + ext), FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	custom = st
	music_on = true
	music.stream = null
	_refresh()
	return "已设为背景音乐，循环播放"


func clear_custom_music() -> String:
	var d := DirAccess.open(CUSTOM)
	if d:
		for f in d.get_files():
			d.remove(f)
	custom = null
	music.stream = null
	_refresh()
	return "已换回内置音乐"


static func _decode(bytes: PackedByteArray, ext: String) -> AudioStream:
	match ext:
		"mp3":
			var m := AudioStreamMP3.new()
			m.data = bytes
			m.loop = true
			return m if m.get_length() > 0.0 else null
		"ogg":
			var o := AudioStreamOggVorbis.load_from_buffer(bytes)
			if o:
				o.loop = true
			return o
		"wav":
			var w := AudioStreamWAV.load_from_buffer(bytes)
			if w:
				w.loop_mode = AudioStreamWAV.LOOP_FORWARD
				w.loop_end = int(w.get_length() * w.mix_rate)
			return w
	return null


func _load_custom() -> void:
	var d := DirAccess.open(CUSTOM)
	if d:
		for f in d.get_files():
			custom = _decode(FileAccess.get_file_as_bytes(CUSTOM.path_join(f)), f.get_extension())
			return


func set_scene(k: String) -> void:
	key = k if PROFILES.has(k) else ""
	_refresh()


func set_music(on: bool) -> void:
	music_on = on
	_refresh()


func set_ambient(on: bool) -> void:
	ambient_on = on
	_refresh()


func _refresh() -> void:
	if key == "" or (not music_on and not ambient_on):
		_fade(music, false)
		_fade(ambient, false)
		return
	if cache.has(key):
		_apply(cache[key])
	elif thread == null:
		var k := key
		thread = Thread.new()
		thread.start(_synth.bind(k))


func _process(_d: float) -> void:
	if thread and not thread.is_alive():
		var res: Array = thread.wait_to_finish()
		thread = null
		cache[res[0]] = res[1]
		_refresh()


func _apply(pair: Array) -> void:
	var ms: AudioStream = custom if custom else pair[0]
	if music.stream != ms:
		music.stream = ms
		music.play()
	if ambient.stream != pair[1]:
		ambient.stream = pair[1]
		ambient.play()
	_fade(music, music_on)
	_fade(ambient, ambient_on)


func _fade(p: AudioStreamPlayer, on: bool) -> void:
	if on and not p.playing and p.stream:
		p.play()
	var vol := -8.0 if (p == music and custom) else (-9.0 if p == music else -12.0)
	create_tween().tween_property(p, "volume_db", vol if on else -80.0, 1.5)


func _synth(k: String) -> Array:
	var pr: Dictionary = PROFILES[k]
	return [k, [_music(float(pr.root), hash(k)), _ambient(pr)]]


static func _wav(samples: PackedFloat32Array) -> AudioStreamWAV:
	var data := PackedByteArray()
	data.resize(samples.size() * 2)
	for i in samples.size():
		data.encode_s16(i * 2, int(clampf(samples[i], -1.0, 1.0) * 32000.0))
	var w := AudioStreamWAV.new()
	w.format = AudioStreamWAV.FORMAT_16_BITS
	w.mix_rate = RATE
	w.stereo = false
	w.data = data
	w.loop_mode = AudioStreamWAV.LOOP_FORWARD
	w.loop_begin = 0
	w.loop_end = samples.size()
	return w


## 内置音乐：温暖的慢铺底（长音和弦，低频为主，没有尖锐音色）+ 四路梳状混响，32 s 无缝循环。
## 每个音 = 正弦基音 + 很弱的二次谐波，两路轻微失谐形成合唱感；和弦 8 s 一换，前后各 3 s 交叉淡化。
static func _music(root: float, seed: int) -> AudioStreamWAV:
	var n := RATE * 32
	var s := PackedFloat32Array()
	s.resize(n)
	var chords := [[0, 7, 16], [5, 12, 21], [9, 16, 24], [7, 14, 23]]   # 大和弦开放排列：I、IV、vi、V 的柔和转位
	var rng := RandomNumberGenerator.new()
	rng.seed = seed
	var base := root * 0.5
	for ci in 4:
		var t0 := ci * 8.0 - 3.0
		var dur := 14.0
		for semi in chords[ci]:
			var f: float = base * pow(2.0, float(semi) / 12.0)
			var amp: float = 0.06 / (1.0 + float(semi) / 24.0)
			for det in [0.996, 1.004]:
				var ph := rng.randf() * TAU
				var w: float = TAU * f * float(det) / RATE
				var cnt := int(dur * RATE)
				var start := int(t0 * RATE)
				for j in cnt:
					var x := j / float(cnt)
					var env := sin(PI * x)
					env = env * env * amp
					var a := ph + w * j
					s[posmod(start + j, n)] += (sin(a) + 0.18 * sin(2.0 * a)) * env
	# 混响：四路梳状滤波（首尾相接循环，所以循环点也有尾音）
	var out := PackedFloat32Array()
	out.resize(n)
	for d in [[1557, 0.72], [1617, 0.7], [1491, 0.74], [1422, 0.71]]:
		var buf := PackedFloat32Array()
		buf.resize(n)
		var dl: int = int(d[0] * RATE / 22050.0 * 3.0)
		var g: float = d[1]
		for pass_i in 2:   # 两遍，让循环点的尾音也稳定
			for i in n:
				buf[i] = s[i] + buf[posmod(i - dl, n)] * g
		for i in n:
			out[i] += buf[i] * 0.12
	# 柔和低通
	var lp := 0.0
	for pass_i in 2:
		for i in n:
			lp += (s[i] * 0.6 + out[i] - lp) * 0.18
			if pass_i == 1:
				s[i] = lp
	return _wav(s)


## 环境音：12 s，首尾 1 s 交叉淡化成无缝循环
static func _ambient(pr: Dictionary) -> AudioStreamWAV:
	var n := RATE * 12
	var xf := RATE
	var raw := PackedFloat32Array()
	raw.resize(n + xf)
	var rng := RandomNumberGenerator.new()
	rng.seed = 7
	var lp := 0.0
	var lp2 := 0.0
	var kind: String = pr.kind
	var wind: float = pr.wind
	for i in n + xf:
		var t := i / float(RATE)
		var gust := 0.55 + 0.45 * sin(t * 0.7) * sin(t * 0.23 + 1.0)
		var a := 0.02 + 0.05 * gust
		var x := rng.randf_range(-1.0, 1.0)
		lp += (x - lp) * a
		lp2 += (lp - lp2) * a
		var v := lp2 * 2.2 * wind * (0.4 + gust)
		if kind == "forest":
			var chirp := maxf(0.0, sin(t * TAU * 0.9)) ** 12 * sin(t * TAU * 4200.0) * 0.02
			v += chirp + lp2 * 0.6
		elif kind == "hum":
			v += (sin(t * TAU * 60.0) * 0.05 + sin(t * TAU * 120.0) * 0.025) * (0.8 + 0.2 * sin(t * 0.5)) + lp2 * 0.3
		raw[i] = v
	var s := PackedFloat32Array()
	s.resize(n)
	for i in n:
		s[i] = raw[i]
		if i < xf:
			var k := i / float(xf)
			s[i] = raw[i] * k + raw[n + i] * (1.0 - k)
	return _wav(s)
