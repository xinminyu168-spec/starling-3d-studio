// 移植自风蚀之境 SandRipple 沙地：沿风向的不对称沙纹、远处淡出、沙粒闪光、接触阴影
shader_type spatial;
#include "res://shaders/desert/common.gdshaderinc"
uniform vec2 wind_dir = vec2(0.944, 0.330);
uniform float wind_speed = 8.0;
uniform sampler2D contact : filter_linear, repeat_disable;
uniform vec4 contact_bounds;
uniform vec3 sun_dir = vec3(0, 1, 0);
uniform vec3 sun_color = vec3(1.0, 0.7, 0.45);
varying vec3 wp;
varying vec3 wn;
void vertex() {
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wn = normalize(MODEL_NORMAL_MATRIX * NORMAL);
}
void fragment() {
	vec2 wd = normalize(wind_dir);
	float s = dot(wp.xz, wd);
	float warp = 1.6 * fbm2(wp.xz * .25) + .6 * vnoise2(wp.xz * 1.3);
	float lam = .14;
	float ph = (s / lam - .05 * TIME * wind_speed * .1) + warp * 3.;
	float fr = fract(ph);
	float rip = fr < .75 ? fr / .75 : (1. - fr) / .25;
	float dr = fr < .75 ? 1. / .75 : -1. / .25;
	float fade = 1. - smoothstep(.25, .9, fwidth(ph));
	vec3 n0 = normalize(wn);
	float flatk = smoothstep(.75, .95, n0.y);
	float g_rip = (rip - .5) * fade * flatk;
	vec2 grad = wd * dr * fade * flatk / lam;
	vec4 det = detail(wp * 2.57);
	float big = fbm2(wp.xz * .02);
	vec3 col = mix(srgb(vec3(.78, .57, .37)), srgb(vec3(.86, .68, .46)), smoothstep(.25, .75, big));
	col = mix(col, srgb(vec3(.92, .79, .60)), smoothstep(.6, 1., n0.y) * smoothstep(.45, .8, fbm2(wp.xz * .05 + 9.)) * .6);
	col *= .9 + .2 * det.g;
	col *= 1. - .12 * (1. - smoothstep(-.5, .0, g_rip));
	vec2 cuv = (wp.xz - contact_bounds.xy) / contact_bounds.zw;
	col *= mix(.45, 1., texture(contact, cuv).r);
	ALBEDO = col;
	ROUGHNESS = mix(.95, .82, smoothstep(.0, .5, g_rip));
	vec3 nw = normalize(n0 - vec3(grad.x, 0., grad.y) * .0045);
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.0)).xyz);
	// 沙粒闪光
	vec3 V = normalize(CAMERA_POSITION_WORLD - wp);
	vec3 H = normalize(V + sun_dir);
	vec3 cell = floor(wp * 55.);
	vec3 gn = normalize(vec3(hash13(cell + 1.) - .5, 1.2, hash13(cell + 2.) - .5));
	float glint = step(.985, hash13(cell)) * pow(max(dot(gn, H), 0.), 380.);
	EMISSION = sun_color * glint * 14. * (1. - smoothstep(6., 40., length(CAMERA_POSITION_WORLD - wp)));
}
