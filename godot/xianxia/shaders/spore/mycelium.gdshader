// 移植自孢子之森 myceliumMaterial：按生长顺序逐段出现 + 夜里沿生长顺序向外传的荧光脉冲（CUSTOM0 = 顺序, 横向坐标）
shader_type spatial;
render_mode cull_disabled;
#include "res://shaders/spore/common.gdshaderinc"
uniform float back_gain = 1.0;
varying vec3 wp; varying vec3 wn; varying vec2 ow;
void vertex() { VERTEX.y += 0.0008; wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; wn = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz); ow = CUSTOM0.xy; }
void fragment() {
	if (ow.x > sp_myc_grow) discard;
	float edge = 1. - smoothstep(.55, 1., abs(ow.y));
	if (edge < .2) discard;
	vec3 cam = CAMERA_POSITION_WORLD;
	vec3 c = srgb(vec3(.88, .85, .76)) * (.75 + .25 * edge);
	ALBEDO = c;
	ROUGHNESS = .6;
	float wave = smoothstep(.0, .05, fract(ow.x * 3. - sp_time * .07)) * (1. - smoothstep(.05, .22, fract(ow.x * 3. - sp_time * .07)));
	EMISSION = sp_night * vec3(.3, 1., .6) * (.07 + 1.1 * wave) * .9;
	BACKLIGHT = .5 * c * back_weight(normalize(wn), wp, cam) * back_gain;
	FOG = aerial_fog(wp, cam);
}
