// 移植自孢子之森 lighting.js GLSL_FOREST_ENV：林间环境（暗林冠、地平线天光、太阳方向暖晕、高处散景光斑）
// 同一个函数同时是背景、环境光和反射（Godot 的天空本来就同时提供三者），和原作「背景 + PMREM」一致
shader_type sky;
#include "res://shaders/spore/common.gdshaderinc"
uniform vec3 sky_top = vec3(0.03, 0.05, 0.035);
uniform vec3 sky_hor = vec3(0.1, 0.11, 0.07);
uniform vec3 sky_gnd = vec3(0.03, 0.025, 0.016);
uniform float bokeh = 1.0;
vec3 forest_env(vec3 d, vec3 sd, vec3 sc) {
	vec3 c = mix(sky_gnd, sky_hor, smoothstep(-.25, .06, d.y));
	c = mix(c, sky_top, smoothstep(.06, .75, d.y));
	float s = max(dot(d, sd), 0.);
	c += sc * (pow(s, 5.) * .35 + pow(s, 48.) * 1.6);
	vec2 sp = vec2(atan(d.z, d.x), asin(clamp(d.y, -1., 1.))) * 6.;
	vec2 id = floor(sp), f = fract(sp) - .5;
	float h = hash12(id), rr = mix(.08, .22, hash12(id + 7.1));
	float blob = (1. - smoothstep(rr * .55, rr * .75, length(f + (vec2(hash12(id + 3.3), hash12(id + 5.7)) - .5) * .4))) * step(.7, h);
	float band = smoothstep(.04, .2, d.y) * (1. - smoothstep(.35, .6, d.y));
	vec3 bc = mix(vec3(.55, .75, .3), vec3(1., .82, .5), hash12(id + 1.9)) * (.35 + .9 * pow(s, 2.));
	c += bc * blob * band * bokeh * 1.1;
	return c;
}
void sky() {
	vec3 c = forest_env(EYEDIR, sp_sun_dir, sp_sun_color);
	// 原作 PMREM 烘焙时去掉了强太阳点（只在背景里），反射中保留柔和部分
	COLOR = c;
}
