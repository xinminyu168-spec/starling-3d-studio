// 原样移植风蚀之境 ErosionEvent 扬尘团：随年龄膨胀、淡出，边缘不规则
shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never, cull_disabled, shadows_disabled;
#include "res://shaders/desert/common.gdshaderinc"
uniform float view_h = 720.0;
uniform vec3 sun_color = vec3(1.0, 0.67, 0.43);
varying float va;
varying float vr;
void vertex() {
	vec3 pa = CUSTOM0.xyz;   // 年龄比例、尺寸、随机数
	vec4 mv = MODELVIEW_MATRIX * vec4(VERTEX, 1.);
	POSITION = PROJECTION_MATRIX * mv;
	float size = pa.y * (1. + 2.2 * pa.x);
	POINT_SIZE = clamp(size * PROJECTION_MATRIX[1][1] * .5 * view_h / -mv.z, 0., 260.);
	va = pa.x < 1. ? (1. - smoothstep(.0, 1., pa.x)) * smoothstep(.0, .08, pa.x) * .4 : 0.;
	vr = pa.z;
}
void fragment() {
	vec2 d = POINT_COORD - .5;
	float r = length(d);
	if (r > .5 || va <= 0.) discard;
	float lump = .75 + .25 * sin(atan(d.y, d.x) * 5. + vr * 30.);
	ALBEDO = srgb(vec3(.84, .66, .46)) * (.4 + .75 * sun_color);
	ALPHA = va * (1. - smoothstep(.12, .5 * lump, r));
}
