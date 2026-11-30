// 移植自孢子之森 rockMaterial：湿石 + 地衣斑 + 顶部苔藓 + 贴地处更湿
shader_type spatial;
#include "res://shaders/spore/common.gdshaderinc"
uniform float back_gain = 1.0;
varying vec3 wp; varying vec3 wn;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; wn = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz); }
void fragment() {
	vec3 cam = CAMERA_POSITION_WORLD;
	vec3 n0 = normalize(wn);
	vec4 det = triplanar(sp_detail, wp, n0, 4.);
	vec3 c = mix(srgb(vec3(.3, .29, .27)), srgb(vec3(.48, .45, .4)), det.g);
	float lichen = smoothstep(.62, .7, vnoise3(wp * 18.)) * smoothstep(.2, .7, n0.y + .3);
	c = mix(c, srgb(vec3(.66, .7, .55)), lichen * .8);
	float wet = 1. - smoothstep(.0, .06, wp.y - .01);
	c *= mix(1., .55, wet);
	float mossr = smoothstep(.55, .85, n0.y) * smoothstep(.45, .65, vnoise3(wp * 6.) + .1);
	c = mix(c, mix(srgb(vec3(.16, .25, .07)), srgb(vec3(.36, .47, .12)), det.r), mossr);
	c *= mix(.6, 1., contact_ao(wp));
	ALBEDO = c;
	ROUGHNESS = mix(mix(.62, .34, wet), .8, mossr);
	NORMAL = normalize((VIEW_MATRIX * vec4(triplanar_normal(wp, n0, 4., .4), 0.)).xyz);
	BACKLIGHT = mossr * .5 * srgb(vec3(.5, .8, .2)) * c * back_weight(n0, wp, cam) * back_gain;
	FOG = aerial_fog(wp, cam);
}
