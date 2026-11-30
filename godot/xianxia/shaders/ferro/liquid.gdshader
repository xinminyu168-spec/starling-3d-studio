// 移植自磁暴之域 liquidMaterial：黑色磁流体液面。顶点读高度图（隆起 + 缓波 + 尖峰），法线逐像素从高度图求（A03 连续高光）。
// 近处细网格用细节图，靠近边界渐变到全局图，接缝两边取同一个值；远处网格让出细节区。
shader_type spatial;
render_mode cull_back;
#include "res://shaders/ferro/field.gdshaderinc"
uniform sampler2D t_hg : filter_linear, repeat_disable;
uniform sampler2D t_hd : filter_linear, repeat_disable;
uniform vec4 u_hg;
uniform vec4 u_hd;
uniform float near_mesh = 1.0;
uniform float drop = 0.0;
global uniform float fs_time;
varying vec3 wp;
float waves(vec2 xz) { return .06 * sin(xz.x * .21 + fs_time * .6) * sin(xz.y * .17 - fs_time * .45) + .03 * sin(dot(xz, vec2(.31, -.27)) + fs_time * .9); }
float spike_map(vec2 xz) {
	vec2 ug = (xz - u_hg.xy) / u_hg.zw;
	float g = (ug.x > 0. && ug.x < 1. && ug.y > 0. && ug.y < 1.) ? textureLod(t_hg, ug, 0.).r * 10. : 0.;
	if (near_mesh < .5) return g;
	vec2 ud = (xz - u_hd.xy) / u_hd.zw;
	float edge = min(min(ud.x, 1. - ud.x), min(ud.y, 1. - ud.y));
	float k = smoothstep(.0, .06, edge);
	return mix(g, textureLod(t_hd, clamp(ud, 0., 1.), 0.).r * 10., k);
}
float surf_h(vec2 xz) { return mound_height(xz) + waves(xz) + spike_map(xz); }
void vertex() {
	vec3 w0 = (MODEL_MATRIX * vec4(VERTEX, 1.)).xyz;
	VERTEX.y = surf_h(w0.xz) - drop;
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.)).xyz;
}
void fragment() {
	if (near_mesh < .5) {
		vec2 ud = (wp.xz - u_hd.xy) / u_hd.zw;
		if (min(min(ud.x, 1. - ud.x), min(ud.y, 1. - ud.y)) > .05) discard;   // 远处网格让出细节区
	}
	vec3 cam = CAMERA_POSITION_WORLD;
	float dist = length(wp - cam);
	ALBEDO = srgb(vec3(.012, .013, .016));
	METALLIC = 0.;
	ROUGHNESS = mix(.06, .14, vnoise2(wp.xz * .35)) + .05 * smoothstep(20., 90., dist);
	float e = mix(.04, .25, smoothstep(6., 60., dist));
	vec2 xz = wp.xz;
	float hx = surf_h(xz + vec2(e, 0.)) - surf_h(xz - vec2(e, 0.));
	float hz = surf_h(xz + vec2(0., e)) - surf_h(xz - vec2(0., e));
	vec3 nw = normalize(vec3(-hx, 2. * e, -hz));
	float nr = 1. - smoothstep(4., 18., dist);
	vec2 rp = xz * 9. + vec2(fs_time * .35, -fs_time * .28);
	nw = normalize(nw + vec3(vnoise2(rp) - .5, 0., vnoise2(rp + 17.) - .5) * .05 * nr);
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.)).xyz);
}
