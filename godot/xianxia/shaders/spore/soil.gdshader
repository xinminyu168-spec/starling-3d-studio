// 移植自孢子之森 soilMaterial：湿土 + 落叶碎屑 + 苔藓覆盖（CUSTOM0 = 湿度, 苔藓）
shader_type spatial;
#include "res://shaders/spore/common.gdshaderinc"
uniform float back_gain = 1.0;
varying vec3 wp; varying vec3 wn; varying vec2 wm;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; wn = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz); wm = CUSTOM0.xy; }
void fragment() {
	vec3 cam = CAMERA_POSITION_WORLD;
	vec4 det = texture(sp_detail, wp.xz * .9);
	vec4 det2 = texture(sp_detail, wp.xz * 3.7 + .37);
	vec3 humus = srgb(vec3(.25, .17, .11)), crumb = srgb(vec3(.42, .3, .19)), litter = srgb(vec3(.5, .34, .18));
	vec3 c = mix(humus, crumb, smoothstep(.45, .8, det.g));
	c = mix(c, litter, smoothstep(.7, .9, det2.a) * .7);
	float g_wet = smoothstep(.35, .95, wm.x + .15 * (det.r - .5));
	c *= mix(1., .55, g_wet);
	float mk = smoothstep(.15, .6, wm.y + .25 * (det2.g - .5));
	vec3 moss = mix(srgb(vec3(.17, .26, .07)), srgb(vec3(.38, .5, .13)), det2.r);
	c = mix(c, moss, mk);
	c *= mix(.45, 1., contact_ao(wp));
	ALBEDO = c;
	ROUGHNESS = mix(mix(.88, .36, g_wet), .78, mk);
	vec3 nw = normalize(wn);
	vec3 dn = texture(sp_detail_n, wp.xz * 3.7 + .37).xyz * 2. - 1.;
	nw = normalize(nw + vec3(dn.x, 0., dn.y) * .35);
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.)).xyz);
	BACKLIGHT = mk * .35 * srgb(vec3(.5, .8, .2)) * c * back_weight(normalize(wn), wp, cam) * back_gain;
	FOG = aerial_fog(wp, cam);
}
