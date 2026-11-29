// 移植自碎域多层能量方块外壳：域扭曲 Voronoi 亮纹 + 冷暖分区 + 菲涅尔边光（加色混合）
shader_type spatial;
render_mode unshaded, blend_add, cull_disabled, depth_draw_never, fog_disabled;
#include "res://shaders/shattered/common.gdshaderinc"
varying vec3 vp;
void vertex() { vp = VERTEX; }
vec3 h33(vec3 p) { p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return fract(sin(p) * 43758.5453); }
vec2 vor(vec3 x, float t) {
	vec3 i = floor(x), f = fract(x);
	float d1 = 8., d2 = 8.;
	for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) for (int c = -1; c <= 1; c++) {
		vec3 g = vec3(float(a), float(b), float(c));
		vec3 o = .5 + .5 * sin(t * .6 + 6.2831 * h33(i + g));
		vec3 r = g + o - f;
		float d = dot(r, r);
		if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
	}
	return vec2(sqrt(d1), sqrt(d2));
}
void fragment() {
	float fres = pow(1. - abs(dot(normalize(NORMAL), normalize(VIEW))), 2.2);
	vec3 q = vp * .26 + (vec3(fbm(vp * .07), fbm(vp * .07 + 3.), fbm(vp * .07 + 7.)) - .5) * 1.4;
	vec2 v = vor(q, TIME);
	float edge = 1. - smoothstep(0., .075, v.y - v.x);
	float zone = smoothstep(.56, .66, fbm(vp * .05 + vec3(0., TIME * .02, 0.)));
	vec3 cold = mix(vec3(.02, .42, .62), vec3(.42, .12, 1.), fbm(vp * .1));
	vec3 col = mix(cold, vec3(1., .52, .22), zone);
	ALBEDO = col * edge * 2.4 + vec3(.55, .85, 1.) * fres * .55 + col * .06;
}
