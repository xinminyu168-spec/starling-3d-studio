class_name XScene
extends Node3D
## 场景模块的公共接口：外壳（main.gd）只关心出生点、全局视角、障碍、画质和每帧回调。

var title := ""
var obstacles := []  # [Vector2 xz, 半径, 顶高]
var fp_feet := Vector3.ZERO
var fp_yaw := 0.0
var fp_pitch := 0.0
var eye := 1.65
var walk_speed := 4.5
var respawn_y := -30.0
var god_target := Vector3.ZERO
var god_yaw := 0.0
var god_pitch := deg_to_rad(-25.0)
var god_dist := 150.0
var god_max_dist := 900.0
var cam_fov := 50.0
var cam_far := 4000.0
var fly_ceiling := 400.0
var fly_floor := -INF          # 飞行最低高度：下面是云海、虚空的场景用它挡住，免得飞进去满屏只剩雾色
var body_scale := 1.0          # 漫游身体尺度：微观场景（孢子之森）里人只有几厘米高，半径、台阶、落差都按它缩放
var cam_near := 0.1
var fly_speed := Vector2(3.0, 20.0)  # 飞行速度范围（随离地高度变化）
var actions := []  # [[按钮文字, Callable(按钮)]]：场景专属操作，显示在左上角场景按钮下方
var analytic_ground := false  # true：外壳用 ground_height() 代替物理射线（液面、高度场）
var env: Environment
var use_ssr := false
var use_ssil := false  # 只有原作本身有间接光的场景才开（仙阶对应 EEVEE 的全局光照）


func build() -> void:
	pass


## 高品质：所有效果全开；流畅：降低开销。各场景在此基础上覆盖自己的特效开关。
func apply_quality(hi: bool) -> void:
	if env:
		env.ssao_enabled = hi
		env.ssil_enabled = hi and use_ssil
		env.ssr_enabled = hi and use_ssr


func tick(_dt: float, _cam: Camera3D) -> void:
	pass


## 解析地面高度（analytic_ground 为 true 时使用）。返回 null 表示这里没有地面。
func ground_height(_x: float, _z: float) -> Variant:
	return null


## 漫游时这一点能不能站（例如潮痕之境的池区不可进）
func walkable(_x: float, _z: float) -> bool:
	return true


## 导出：场景状态快照（写进场景包 snapshot.json），各场景覆盖
func snapshot() -> Dictionary:
	return {}


func restore(_s: Dictionary) -> void:
	pass


# ---------------------------------------------------------------- 光照与时间（界面「光照」面板）
var tod_is_cycle := false   # true：场景自带「晨光 → 正午 → 黄昏 → 夜」循环（孢子之森），滑条直接驱动它
var _sun0 := {}


## t：0 日出 → 0.5 正午 → 1 日落；t < 0 恢复原始光照。
## 通用做法：找场景里最亮的平行光，按时间设高度角（3°–68°）和方位（以原方位为正午，±75°），
## 低角度时偏暖、变暗，环境光同步减弱；天空着色器有 sun_dir / sun_position 参数的一并更新（天空颜色随之变化）。
func set_time_of_day(t: float) -> void:
	var sun: DirectionalLight3D = _sun0.l if not _sun0.is_empty() else _main_light()   # 记住第一次找到的主光：调暗后别换成别的灯
	if sun == null:
		return
	if _sun0.is_empty():
		_sun0 = {"l": sun, "b": sun.global_basis, "c": sun.light_color, "e": sun.light_energy,
			"amb": env.ambient_light_energy if env else 1.0, "sky": _sky_sun()}
	if t < 0.0:
		sun.global_basis = _sun0.b
		sun.light_color = _sun0.c
		sun.light_energy = _sun0.e
		if env:
			env.ambient_light_energy = _sun0.amb
		_set_sky_sun(_sun0.sky)
		return
	var to0: Vector3 = (_sun0.b as Basis).z
	var az0 := atan2(to0.x, to0.z)
	var el := deg_to_rad(lerpf(3.0, 68.0, sin(t * PI)))
	var az := az0 + (t - 0.5) * deg_to_rad(150.0)
	var to_sun := Vector3(sin(az) * cos(el), sin(el), cos(az) * cos(el))
	sun.global_basis = Basis.looking_at(-to_sun, Vector3.UP)
	var high := smoothstep(0.03, 0.75, sin(el))
	sun.light_color = (_sun0.c as Color).lerp(Color(1.0, 0.56, 0.3), (1.0 - high) * 0.85)
	sun.light_energy = float(_sun0.e) * lerpf(0.45, 1.05, high)
	if env:
		env.ambient_light_energy = float(_sun0.amb) * lerpf(0.55, 1.0, high)
	_set_sky_sun(to_sun)


func _main_light() -> DirectionalLight3D:
	var best: DirectionalLight3D = null
	for l in find_children("*", "DirectionalLight3D", true, false):
		if l.get_parent() and l.get_parent().has_meta("xx_placed"):
			continue
		if best == null or (l as DirectionalLight3D).light_energy > best.light_energy:
			best = l
	return best


func _sky_sun() -> Variant:
	if env and env.sky and env.sky.sky_material is ShaderMaterial:
		var m: ShaderMaterial = env.sky.sky_material
		for p in ["sun_dir", "sun_position"]:
			var v: Variant = m.get_shader_parameter(p)
			if v is Vector3:
				return v
	return null


func _set_sky_sun(v: Variant) -> void:
	if v == null or not (env and env.sky and env.sky.sky_material is ShaderMaterial):
		return
	var m: ShaderMaterial = env.sky.sky_material
	for p in ["sun_dir", "sun_position"]:
		if m.get_shader_parameter(p) is Vector3:
			m.set_shader_parameter(p, v)
