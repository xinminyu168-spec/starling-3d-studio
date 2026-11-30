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
