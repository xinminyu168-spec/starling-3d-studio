// 移植自 Blender XK_SH_Karst：竖向雨痕、横向层理、顶面积苔、底部潮暗（实例局部单位空间，高度 = y）
shader_type spatial;
#include "res://shaders/xk_surface.gdshaderinc"
uniform vec3 light_c : source_color = vec3(0.639, 0.671, 0.635);
uniform vec3 dark_c : source_color = vec3(0.2, 0.251, 0.239);
uniform vec3 moss_c : source_color = vec3(0.275, 0.439, 0.31);
uniform float moss_amount = 0.7;
uniform float streaks = 0.5;
varying vec3 obj;
varying float var;
varying float hgt;
void vertex() { obj = VERTEX; var = INSTANCE_CUSTOM.r; hgt = CUSTOM1.g; }
void fragment() {
	vec3 o = obj + vec3(var * 17.3);
	float body = xk_noise(o * vec3(3.0, 1.2, 3.0), 3.0, 5.0, 0.6);
	vec3 col = mix(dark_c, light_c, body);
	float streak = xk_noise(o * vec3(22.0, 0.8, 22.0), 1.0, 3.0, 0.5);
	col = mix(col, vec3(0.15, 0.19, 0.18), xk_map(streak, 0.45, 0.75) * streaks);
	float strata = xk_noise(o * vec3(0.5, 30.0, 0.5), 1.0, 2.0, 0.5);
	col = mix(col, vec3(0.65, 0.68, 0.63), xk_map(strata, 0.55, 0.7) * 0.35);
	float up = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y;
	float moss = min(xk_map(up, 0.35, 0.8) * moss_amount + xk_map(hgt, 0.85, 1.0) * 0.6, 1.0);
	moss *= xk_map(xk_noise(o, 9.0, 5.0, 0.6), 0.38, 0.6);
	col = mix(col, moss_c, moss);
	col = mix(col, vec3(0.105, 0.141, 0.137), xk_map(hgt, 0.25, 0.0));
	NORMAL = xk_bump(NORMAL, VERTEX, body + streak * 0.5, 0.5 * 0.2 * 0.05);
	ALBEDO = col;
	ROUGHNESS = 0.88;
}
