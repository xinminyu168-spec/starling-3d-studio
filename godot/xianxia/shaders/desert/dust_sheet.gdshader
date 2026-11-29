// 移植自风蚀之境 P13 低空流沙：贴地薄带沿风向流动
shader_type spatial;
render_mode unshaded, depth_draw_never, cull_disabled, blend_mix;
#include "res://shaders/desert/common.gdshaderinc"
uniform vec2 wind_dir = vec2(0.944, 0.330);
uniform float wind_speed = 8.0;
uniform vec2 center;
uniform float offset_y = 0.06;
uniform float spd = 1.0;
uniform float alpha_k = 0.42;
uniform float seed = 0.0;
uniform sampler2D height_tex : filter_linear, repeat_disable;
uniform vec4 hbounds;
uniform vec3 sun_color = vec3(1.0, 0.7, 0.45);
varying vec3 w;
varying vec2 l;
void vertex() {
	vec2 xz = center + VERTEX.xz;
	float gy = texture(height_tex, (xz - hbounds.xy) / hbounds.zw).r;
	w = vec3(xz.x, gy + offset_y, xz.y);
	l = VERTEX.xz;
	POSITION = PROJECTION_MATRIX * VIEW_MATRIX * vec4(w, 1.0);
}
void fragment() {
	vec2 wd = normalize(wind_dir), sd = vec2(-wd.y, wd.x);
	vec2 q = vec2(dot(w.xz, wd), dot(w.xz, sd));
	q.x -= TIME * wind_speed * spd;
	float n = fbm2(vec2(q.x * .08, q.y * .6) + seed);
	float streak = smoothstep(.48, .78, n) * (.6 + .4 * vnoise2(vec2(q.x * .5, q.y * 3.)));
	float edge = 1. - smoothstep(25., 40., length(l));
	ALBEDO = srgb(vec3(.88, .72, .52)) * (.45 + .7 * sun_color);
	ALPHA = streak * edge * alpha_k;
}
