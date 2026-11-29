// 移植自 Blender XK_SH_Jade：次表面青玉 + 阴阳太极纹（xk_local）+ 菲涅尔灵光
shader_type spatial;
#include "res://shaders/xk_surface.gdshaderinc"
uniform vec3 light_jade : source_color = vec3(0.749, 0.949, 0.902);
uniform vec3 deep_jade : source_color = vec3(0.18, 0.549, 0.486);
uniform vec3 glow_c : source_color = vec3(0.498, 0.863, 0.796);
uniform float glow = 1.0;
uniform float contrast = 0.85;
varying vec3 loc;
void vertex() { loc = CUSTOM0.xyz; }
float disc(vec2 p, float cy, float r) { return step(length(p - vec2(0.0, cy)), r); }
void fragment() {
	vec2 p = loc.xy;
	float m = step(0.0, p.x);
	m *= 1.0 - disc(p, 0.5, 0.5);
	m = max(m, disc(p, -0.5, 0.5));
	m = max(m, disc(p, 0.5, 0.13));
	m *= 1.0 - disc(p, -0.5, 0.13);
	float yang = mix(0.5, m, contrast);
	vec3 col = mix(deep_jade, light_jade, yang);
	col = mix(col, vec3(1.0), xk_noise(loc, 2.5, 5.0, 0.6) * 0.25);
	float facing = 1.0 - pow(clamp(dot(NORMAL, VIEW), 0.0, 1.0), 0.65);
	ALBEDO = col;
	ROUGHNESS = 0.12;
	SSS_STRENGTH = 0.6;
	EMISSION = glow_c * glow * (yang * 0.7 + facing * 1.2);
}
