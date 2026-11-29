// 移植自风蚀之境 GranularMotion：滚动 / 跃移 / 悬浮三种颗粒，解析轨迹，以镜头为中心循环
shader_type spatial;
render_mode unshaded, depth_draw_never, cull_disabled, blend_mix;
#include "res://shaders/desert/common.gdshaderinc"
uniform vec2 wind_dir = vec2(0.944, 0.330);
uniform float wind_speed = 8.0;
uniform float gust_period = 9.0;
uniform float gust_amp = 0.3;
uniform vec2 center;
uniform float win = 70.0;
uniform sampler2D height_tex : filter_linear, repeat_disable;
uniform vec4 hbounds;
uniform float view_h = 720.0;
uniform vec3 sun_color = vec3(1.0, 0.7, 0.45);
varying float va;
float gust_at(float t) { return 1. + gust_amp * (.6 * sin(6.2832 * t / gust_period) + .4 * sin(6.2832 * t / (gust_period * .37) + 1.3)); }
void vertex() {
	vec4 sd = CUSTOM1;          // 随机种子 xyzw
	float cls = CUSTOM0.x;      // 0 滚动 / 1 跃移 / 2 悬浮
	vec2 wd = normalize(wind_dir);
	float spd = wind_speed * gust_at(TIME);
	float t = TIME + sd.w * 50.;
	float along, lift = 0.;
	if (cls < .5) {
		along = t * spd * .05 * (.5 + sd.z);
	} else if (cls < 1.5) {
		float H = mix(.02, .3, sd.z) * clamp(spd / 8., .3, 1.6);
		float T = 2. * sqrt(2. * H / 9.81) * 2.2;
		float f = fract(t / T);
		lift = 4. * H * f * (1. - f);
		along = t * spd * .32;
	} else {
		along = t * spd * .85;
		lift = mix(.4, 7., sd.z * sd.z) + .6 * sin(t * .7 + sd.x * 20.);
	}
	vec2 base = (sd.xy - .5) * win;
	vec2 rel = mod(base + wd * along - center + win * .5, win) - win * .5;
	vec2 xz = center + rel;
	float gy = texture(height_tex, (xz - hbounds.xy) / hbounds.zw).r;
	vec3 p = vec3(xz.x, gy + .02 + lift, xz.y);
	vec4 mv = VIEW_MATRIX * vec4(p, 1.);
	POSITION = PROJECTION_MATRIX * mv;
	float size = cls < 1.5 ? mix(.012, .03, sd.z) : mix(.008, .02, sd.y);
	POINT_SIZE = clamp(size * PROJECTION_MATRIX[1][1] * view_h / -mv.z, 1.0, 4.0);
	float edge = 1. - smoothstep(.36, .5, max(abs(rel.x), abs(rel.y)) / win);
	va = edge * smoothstep(.5, 3., -mv.z) * (cls > 1.5 ? .45 : .9) * (1. - smoothstep(20., 60., -mv.z));
}
void fragment() {
	vec2 d = POINT_COORD - .5;
	float r = length(d);
	if (r > .5) discard;
	ALBEDO = srgb(vec3(.86, .70, .50)) * (.35 + .75 * sun_color);
	ALPHA = va * (1. - smoothstep(.2, .5, r));
}
