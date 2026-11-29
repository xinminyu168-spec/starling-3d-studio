class_name XScene
extends Node3D
## 场景模块的公共接口：外壳（main.gd）只关心出生点、全局视角、障碍和每帧回调。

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


func build() -> void:
	pass


func tick(_dt: float, _cam: Camera3D) -> void:
	pass
