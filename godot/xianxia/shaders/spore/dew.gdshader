// 移植自孢子之森 dew.js DewOptics：球透镜（屏幕空间翻转压缩的背景）+ 菲涅尔反射林间环境 + 向阳高光 + 焦散亮斑
// 实例自定义数据 x = 出现时刻（宿主菌菇长成后才出现）
shader_type spatial;
render_mode unshaded, cull_back;
#include "res://shaders/spore/common.gdshaderinc"
uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap, repeat_disable;
uniform vec3 sky_top = vec3(0.03, 0.05, 0.035);
uniform vec3 sky_hor = vec3(0.1, 0.11, 0.07);
uniform vec3 sky_gnd = vec3(0.03, 0.025, 0.016);
uniform float bokeh = 1.0;
varying vec3 wp; varying vec3 wn; varying vec4 vc;
vec3 forest_env(vec3 d, vec3 sd, vec3 sc) {
	vec3 c = mix(sky_gnd, sky_hor, smoothstep(-.25, .06, d.y));
	c = mix(c, sky_top, smoothstep(.06, .75, d.y));
	float s = max(dot(d, sd), 0.);
	return c + sc * (pow(s, 5.) * .35 + pow(s, 48.) * 1.6);
}
void vertex() {
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; wn = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
	vc = PROJECTION_MATRIX * VIEW_MATRIX * vec4(MODEL_MATRIX[3].xyz, 1.0);
	if (sp_grow_t < INSTANCE_CUSTOM.x) VERTEX = vec3(0.0);
}
void fragment() {
	vec3 cam = CAMERA_POSITION_WORLD;
	vec3 N = normalize(wn), V = normalize(cam - wp);
	float nv = max(dot(N, V), 0.);
	float fres = .02 + .98 * pow(1. - nv, 5.);
	vec2 suv = SCREEN_UV;
	vec2 cuv = vc.xy / vc.w * .5 + .5;
	cuv.y = 1.0 - cuv.y;
	vec2 ruv = clamp(cuv - (suv - cuv) * 3.2, .002, .998);
	vec3 refr = textureLod(screen_tex, ruv, 0.0).rgb * vec3(.92, .97, 1.);
	vec3 R = reflect(-V, N);
	vec3 refl = forest_env(R, sp_sun_dir, sp_sun_color);
	float vis = canopy_gap(wp, sp_sun_dir);
	float spec = pow(max(dot(R, sp_sun_dir), 0.), 1400.) * 90. * vis;
	float rim = smoothstep(.45, .95, 1. - nv);
	float caustic = pow(max(dot(N, -sp_sun_dir), 0.), 5.) * .55 * vis;
	vec3 col = mix(refr, refl, fres) * (1. - .6 * rim) + sp_sun_color * (min(spec, 6.) + caustic);
	float d = length(wp - cam);
	col = mix(col, sp_fog_color, 1. - exp(-d * sp_fog_density * exp(-max(wp.y, 0.) * sp_fog_height)));
	ALBEDO = col;
}
