// 移植自 three.js Sky.js（Preetham 大气散射，turbidity 6 / rayleigh 1.8 / mie 0.009 / g 0.85）
// + 风蚀之境的地平线沙尘色与沿风向拉长的高空扬尘。由 sky.gdshader（静态）/ sky_anim.gdshader（扬尘随时间漂移）包含
#include "res://shaders/desert/common.gdshaderinc"
uniform vec3 sun_position = vec3(0, 1, 0);
uniform float rayleigh = 1.8;
uniform float turbidity = 6.0;
uniform float mie_coefficient = 0.009;
uniform float mie_g = 0.85;
uniform vec3 fog_color = vec3(0.49, 0.35, 0.23);
uniform vec3 fog_sun = vec3(0.95, 0.63, 0.41);
uniform vec2 wind_dir = vec2(0.944, 0.330);
uniform float haze = 0.8;

const vec3 total_rayleigh = vec3(5.804542996261093E-6, 1.3562911419845635E-5, 3.0265902468824876E-5);
const vec3 MIE_CONST = vec3(1.8399918514433978E14, 2.7798023919660528E14, 4.0790479543861094E14);
void sky() {
	vec3 up = vec3(0, 1, 0);
	vec3 sd = normalize(sun_position);
	float zc = clamp(dot(sd, up), -1., 1.);
	float sun_e = 1000.0 * max(0.0, 1.0 - exp(-((1.6110731556870734 - acos(zc)) / 1.5)));
	float sunfade = 1.0 - clamp(1.0 - exp(sun_position.y / 450000.0), 0.0, 1.0);
	vec3 beta_r = total_rayleigh * (rayleigh - (1.0 - sunfade));
	vec3 beta_m = 0.434 * (0.2 * turbidity) * 10E-18 * MIE_CONST * mie_coefficient;
	vec3 dir = EYEDIR;
	float zen = acos(max(0.0, dot(up, dir)));
	float inv = 1.0 / (cos(zen) + 0.15 * pow(93.885 - ((zen * 180.0) / 3.141592653589793), -1.253));
	vec3 fex = exp(-(beta_r * 8.4E3 * inv + beta_m * 1.25E3 * inv));
	float cos_t = dot(dir, sd);
	float r_phase = 0.05968310365946075 * (1.0 + pow(cos_t * 0.5 + 0.5, 2.0));
	float g2 = mie_g * mie_g;
	float m_phase = 0.07957747154594767 * ((1.0 - g2) / pow(1.0 - 2.0 * mie_g * cos_t + g2, 1.5));
	vec3 ratio = (beta_r * r_phase + beta_m * m_phase) / (beta_r + beta_m);
	vec3 lin = pow(sun_e * ratio * (1.0 - fex), vec3(1.5));
	lin *= mix(vec3(1.0), pow(sun_e * ratio * fex, vec3(0.5)), clamp(pow(1.0 - dot(up, sd), 5.0), 0.0, 1.0));
	vec3 l0 = vec3(0.1) * fex;
	l0 += (sun_e * 19000.0 * fex) * smoothstep(0.999956676946448, 0.999956676946448 + 0.00002, cos_t);
	vec3 tex = (lin + l0) * 0.04 + vec3(0.0, 0.0003, 0.00075);
	vec3 ret = pow(tex, vec3(1.0 / (1.2 + 1.2 * sunfade)));
	float hz = exp(-max(dir.y, 0.) * 3.5);
	vec3 hazec = mix(fog_color, fog_sun, pow(max(cos_t, 0.), 8.) * .7);
	ret = mix(ret, hazec, hz * haze);
	vec2 sp = dir.xz / max(dir.y, .05);
	vec2 w = normalize(wind_dir);
	vec2 su = vec2(dot(sp, w), dot(sp, vec2(-w.y, w.x)));
	float sn = vnoise2(su * vec2(.35, 2.2) + vec2(-XK_T * .02, 0.)) * .65 + vnoise2(su * vec2(.9, 5.) + vec2(-XK_T * .035, 3.)) * .35;
	float band = smoothstep(.52, .8, sn) * smoothstep(.03, .14, dir.y) * (1. - smoothstep(.3, .7, dir.y));
	COLOR = mix(ret, hazec * 1.05, band * .5);
}
