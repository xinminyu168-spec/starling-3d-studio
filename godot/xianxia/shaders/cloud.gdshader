// 移植自 Blender XK_CloudSea + XK_CloudVolume：噪波覆盖率决定云团位置与堆高，风场循环漂移，微弱自发光补偿多次散射
shader_type fog;
#include "res://shaders/xk_noise.gdshaderinc"
uniform float coverage = 0.62;
uniform float pattern_scale = 0.015;
uniform float thickness = 6.0;
uniform float density = 0.35;
uniform vec3 wind = vec3(0.8, 0.0, -0.3);
uniform vec3 albedo_c : source_color = vec3(0.933, 0.953, 0.941);
uniform vec3 glow_c : source_color = vec3(0.863, 0.91, 0.898);
uniform vec3 box_size = vec3(420.0, 14.0, 520.0);
void fog() {
	vec3 p = WORLD_POSITION - wind * TIME;
	float cov = xk_noise(vec3(p.x, 0.0, p.z) * pattern_scale, 1.0, 4.0, 0.55);
	float thr = 0.68 - 0.36 * coverage;
	float hf = xk_map(cov - thr, 0.0, 0.25);
	float h = UVW.y * box_size.y;
	float top = 1.5 + hf * thickness;
	float body = (1.0 - smoothstep(top - 2.5, top, h)) * step(thr, cov);
	float detail = mix(0.25, 1.0, xk_map(xk_noise(p, 0.12, 4.0, 0.6), 0.35, 0.65));
	vec3 e = min(UVW, 1.0 - UVW);
	float edge = smoothstep(0.0, 0.06, min(e.x, e.z));
	float d = density * body * detail * edge;
	DENSITY = d;
	ALBEDO = albedo_c;
	EMISSION = glow_c * d * 0.35;
}
