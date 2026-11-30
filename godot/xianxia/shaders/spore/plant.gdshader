// 移植自孢子之森 plantMaterial：苔藓簇 / 孢蒴 / 落叶 / 草叶。CUSTOM0 = aH（0 根部 → 1 尖端）+ aUV2；实例颜色 = 明暗/冷暖
shader_type spatial;
render_mode cull_disabled;
#include "res://shaders/spore/common.gdshaderinc"
uniform vec3 base_c; uniform vec3 tip_c; uniform vec3 tc = vec3(0.6, 0.9, 0.25);
uniform float rough = 0.7; uniform float thin = 0.8; uniform float sway = 0.0;
uniform int extra = 0;  // 0 无 1 孢蒴 2 落叶 3 草叶
uniform float back_gain = 1.0;
varying vec3 wp; varying vec3 wn; varying float vh; varying vec2 vuv2; varying vec3 vtint;
void vertex() {
	vec3 ip = MODEL_MATRIX[3].xyz;
	float h = CUSTOM0.x;
	if (sway > 0.0) {
		float sw = .7 + .5 * sin(sp_time * 1.1 + dot(ip.xz, vec2(2.1, 1.3))) + .3 * sin(sp_time * 2.7 + ip.x * 5.);
		VERTEX.xz += sp_wind.xz * sw * sway * h * h;
	}
	vh = h; vuv2 = CUSTOM0.yz; vtint = COLOR.rgb;
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; wn = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}
void fragment() {
	vec3 cam = CAMERA_POSITION_WORLD;
	vec3 c = mix(srgb(base_c), srgb(tip_c), smoothstep(.0, 1., vh));
	if (extra == 1) {
		c = mix(c, srgb(vec3(.62, .42, .17)), step(.92, vh));
	} else if (extra == 2) {
		float mid = 1. - smoothstep(.0, .025, abs(vuv2.x - .5));
		float lat = 1. - smoothstep(.0, .05, abs(fract((vuv2.y - abs(vuv2.x - .5) * 1.2) * 9.) - .5) - .45);
		c *= 1. - .25 * mid - .12 * lat * (1. - mid);
		c = mix(c, srgb(vec3(.22, .14, .08)), smoothstep(.62, .7, vnoise2(vuv2 * 9. + wp.xz)) * .7);
		c *= vec3(1.) + (vec3(fract(sin(dot(floor(wp.xz * 3.), vec2(12.9, 78.2))) * 43758.5)) - .5) * vec3(.25, .2, .1);
	} else if (extra == 3) {
		c *= .85 + .3 * smoothstep(.0, .015, abs(vuv2.x - .5));
	}
	c *= vtint;  // 原作 instanceColor 在着色之后相乘
	ALBEDO = c;
	ROUGHNESS = rough;
	vec3 n = normalize(wn) * (FRONT_FACING ? 1. : -1.);
	BACKLIGHT = thin * (.3 + .7 * vh) * srgb(tc) * c * 1.6 * back_weight(n, wp, cam) * back_gain;
	AO = mix(.35, 1., vh);
	AO_LIGHT_AFFECT = .69;  // 原作：间接光 × mix(.35,1,h)，直接光 × mix(.55,1,h)
	FOG = aerial_fog(wp, cam);
}
