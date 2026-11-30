// 尖峰高度图（原作 SpikeMaps）：每个尖峰一个按核函数抬高的圆盘，俯视正交相机画进离屏视口。
// 原作用 MAX 混合取最大值；Godot 没有 MAX 混合，这里用深度测试：越高离相机越近，深度测试自然留下最高的那一层 —— 结果相同。
// 实例自定义数据 = (中心 x, 中心 z, 半径 R, 随机系数 k)；顶点 VERTEX.xz = 单位圆盘坐标，VERTEX.y = 到中心的距离 d（0–1）
shader_type spatial;
render_mode unshaded, cull_disabled, shadows_disabled, depth_draw_always;
#include "res://shaders/ferro/field.gdshaderinc"
varying float vh;
void vertex() {
	vec4 s = INSTANCE_CUSTOM;
	float vH = min(spike_height(s.xy) * s.w, s.z * 3.4);
	float d = VERTEX.y;
	float k = pow(1. - d, 1.75) * (1. - .18 * exp(-d * d * 60.));
	vh = vH * k;
	vec3 w = vec3(s.x + VERTEX.x * s.z, vh, s.y + VERTEX.z * s.z);
	POSITION = PROJECTION_MATRIX * VIEW_MATRIX * vec4(w, 1.);
	if (vH < .015) POSITION = vec4(2., 2., 2., 1.);
}
void fragment() {
	ALBEDO = vec3(vh * 0.1);  // 高度 / 10，留在 0–1 之间
}
