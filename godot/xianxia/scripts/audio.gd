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


func _ready() -> void:
	for p in [music, ambient]:
		p.volume_db = -80.0
		add_child(p)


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
	if music.stream != pair[0]:
		music.stream = pair[0]
		ambient.stream = pair[1]
		music.play()
		ambient.play()
	_fade(music, music_on)
	_fade(ambient, ambient_on)


func _fade(p: AudioStreamPlayer, on: bool) -> void:
	if on and not p.playing and p.stream:
		p.play()
	create_tween().tween_property(p, "volume_db", -10.0 if on else -80.0, 1.2)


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


## 铺底：四个和弦各 4 s，每个和弦 3 个音、每音两个略微失谐的正弦；首尾相接无缝（和弦包络在循环点为零交叉淡化）
static func _music(root: float, seed: int) -> AudioStreamWAV:
	var n := RATE * 16
	var s := PackedFloat32Array()
	s.resize(n)
	var penta := [0, 2, 4, 7, 9, 12, 14, 16]
	var chords := [[0, 4, 7], [5, 7, 12], [3, 7, 9], [0, 4, 9]]   # 五声音阶里的级数
	var rng := RandomNumberGenerator.new()
	rng.seed = seed
	for ci in 4:
		var t0 := ci * 4.0
		for deg in chords[ci]:
			var f := root * pow(2.0, penta[deg % penta.size()] / 12.0)
			for det in [0.997, 1.003]:
				var ph := rng.randf() * TAU
				var w: float = TAU * f * float(det) / RATE
				# 和弦覆盖 t0-1 .. t0+5（与前后和弦交叉），按循环取模
				for j in int(6.0 * RATE):
					var tt := (t0 - 1.0) + j / float(RATE)
					var env := sin(PI * j / (6.0 * RATE))
					env = env * env * 0.05
					var idx := posmod(int(tt * RATE), n)
					s[idx] += sin(ph + w * j) * env
	# 钟片：随机五声音阶高音，指数衰减
	for b in 7:
		var t := rng.randf_range(0.5, 15.0)
		var f := root * 4.0 * pow(2.0, penta[rng.randi() % penta.size()] / 12.0)
		var w := TAU * f / RATE
		for j in int(2.5 * RATE):
			var idx := posmod(int(t * RATE) + j, n)
			s[idx] += sin(w * j) * exp(-j / (0.5 * RATE)) * 0.045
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
