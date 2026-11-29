// 移植自风蚀之境 DustDensity：沿风向推进、顶部翻滚的流沙天幕；光照与前向散射交给 Godot 体积雾
shader_type fog;
#include "res://shaders/desert/common.gdshaderinc"
uniform vec2 wind_dir = vec2(0.944, 0.330);
uniform float wind_speed = 8.0;
uniform float density = 0.06;
uniform float front_z = -95.0;
void fog() {
	vec3 p = WORLD_POSITION;
	float t = TIME;
	vec2 wd = normalize(wind_dir);
	vec3 q = p - vec3(wd.x, 0., wd.y) * t * wind_speed * .35;
	q.y -= t * .4;
	float b = vnoise3(q * .016) * .6 + vnoise3(q * .045 + 3.1) * .28 + vnoise3(q * .11 + 7.) * .12;
	float front = front_z - 12. - 22. * vnoise2(vec2(p.x * .011, t * .015));
	float edge = 1. - smoothstep(front - 12., front + 10., p.z);
	float top_h = 28. + 52. * vnoise2(vec2(p.x * .014 + 3.7, t * .01));
	float top = 1. - smoothstep(top_h - 9., top_h + 4., p.y + 22. * (b - .5));
	float foot = 1. + 1.6 * exp(-max(p.y, 0.) / 14.);
	DENSITY = (.25 + 1.1 * smoothstep(.34, .64, b)) * edge * top * foot * density;
	ALBEDO = srgb(vec3(.88, .70, .52));
}
