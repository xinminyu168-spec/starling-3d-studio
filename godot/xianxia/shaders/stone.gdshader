// 移植自 Blender XK_SH_Stone：逐实例色差、棱角磨亮、凹缝积苔（随“年代”增多）、晨露湿润
shader_type spatial;
#include "res://shaders/xk_surface.gdshaderinc"
uniform vec3 light_c : source_color = vec3(0.639, 0.651, 0.612);
uniform vec3 dark_c : source_color = vec3(0.298, 0.329, 0.314);
uniform vec3 moss_c : source_color = vec3(0.357, 0.498, 0.337);
uniform float moss_amount = 0.55;
uniform float wetness = 0.45;
uniform float tex_scale = 1.0;
varying vec3 obj;
varying vec4 icd;
varying float wear;
void vertex() { obj = VERTEX; icd = INSTANCE_CUSTOM; wear = CUSTOM1.r * 2.0 - 1.0; }
void fragment() {
	vec3 ps = obj * tex_scale;
	float var = icd.r, age = icd.g;
	vec3 base = mix(dark_c, light_c, xk_noise(ps, 2.2, 5.0, 0.62));
	vec3 tint = mix(vec3(0.33, 0.36, 0.34), vec3(0.58, 0.54, 0.45), var);
	base = mix(base, base * tint * 2.4, 0.35);
	base *= mix(0.82, 1.12, var);
	base = mix(base, vec3(0.48, 0.54, 0.50), xk_map(wear, 0.15, 0.6) * 0.45);
	float up = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y;
	float mask = xk_map(up, 0.7, 1.0) * 0.3 + xk_map(wear, -0.05, -0.4);
	mask *= moss_amount * (0.25 + age * 1.5);
	float moss = min(mask * xk_map(xk_noise(ps, 5.5, 5.0, 0.6), 0.42, 0.62), 1.0);
	vec3 col = mix(base, moss_c, moss);
	float wet = wetness * xk_map(xk_noise(ps, 1.3, 3.0, 0.5), 0.4, 0.65);
	vec3 cell;
	vec2 v = xk_voronoi(ps * 3.0, cell);
	float h = v.x * 0.6 + xk_noise(ps, 18.0, 3.0, 0.5) * 0.4;
	NORMAL = xk_bump(NORMAL, VERTEX, h, 0.35 * 0.05);
	ALBEDO = col;
	ROUGHNESS = mix(mix(0.82, 0.22, wet), 0.9, moss);
}
