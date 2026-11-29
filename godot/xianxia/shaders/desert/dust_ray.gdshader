// 原样移植风蚀之境 makeDustWall：有界盒内体积光线步进
// DustDensity → σ_t；透过率 exp(−σ_t·d)；Henyey-Greenstein 前向散射；高空「云缝」遮罩在沙尘里切出光束；
// 朝太阳方向的光学厚度估计（近处 1–2 步 + 到盒子出口的剩余段）→ 迎镜面暗、薄边与顶部逆光金边。
// 步数随画质：高品质 12 / 2（原作高档），流畅 5 / 1（原作流畅档）。
shader_type spatial;
render_mode unshaded, blend_premul_alpha, depth_draw_never, cull_back, fog_disabled, shadows_disabled;
#include "res://shaders/desert/common.gdshaderinc"
uniform vec2 wind_dir = vec2(0.944, 0.330);
uniform float wind_speed = 8.0;
uniform float gust = 1.0;
uniform float density_k = 0.06;
uniform float g_aniso = 0.38;
uniform int steps = 12;
uniform int shadow_steps = 2;
uniform float front_z = -95.0;
uniform vec3 box_min;
uniform vec3 box_max;
uniform vec3 sun_dir = vec3(0, 1, 0);
uniform vec3 sun_color = vec3(1.0, 0.67, 0.43);
uniform vec3 fog_color = vec3(0.49, 0.35, 0.23);
uniform vec3 fog_sun = vec3(0.95, 0.63, 0.41);
uniform float fog_density = 0.0032;
uniform float fog_height = 0.07;
varying vec3 vw;
void vertex() { vw = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
vec2 box_hit(vec3 ro, vec3 rd) {
	vec3 inv = 1. / rd;
	vec3 t0 = (box_min - ro) * inv, t1 = (box_max - ro) * inv;
	vec3 mn = min(t0, t1), mx = max(t0, t1);
	return vec2(max(max(mn.x, mn.y), mn.z), min(min(mx.x, mx.y), mx.z));
}
float density(vec3 p, float t) {
	vec2 wd = normalize(wind_dir);
	vec3 q = p - vec3(wd.x, 0., wd.y) * t * wind_speed * .35;
	q.y -= t * .4;
	float b = vnoise3(q * .016) * .6 + vnoise3(q * .045 + 3.1) * .28 + vnoise3(q * .11 + 7.) * .12;
	float front = front_z - 12. - 22. * vnoise2(vec2(p.x * .011, t * .015));
	float edge = 1. - smoothstep(front - 12., front + 10., p.z);
	float top_h = 28. + 52. * vnoise2(vec2(p.x * .014 + 3.7, t * .01));
	float top = 1. - smoothstep(top_h - 9., top_h + 4., p.y + 22. * (b - .5));
	float foot = 1. + 1.6 * exp(-max(p.y, 0.) / 14.);
	return (.25 + 1.1 * smoothstep(.34, .64, b)) * edge * top * foot;
}
float density_lo(vec3 p, float t) {
	vec2 wd = normalize(wind_dir);
	vec3 q = p - vec3(wd.x, 0., wd.y) * t * wind_speed * .35;
	q.y -= t * .4;
	float b = vnoise3(q * .016) * .6 + .2;
	float top_h = 28. + 52. * vnoise2(vec2(p.x * .014 + 3.7, t * .01));
	return (.25 + 1.1 * smoothstep(.28, .72, b)) * (1. - smoothstep(top_h - 16., top_h + 6., p.y));
}
float hg(float c, float g) { float g2 = g * g; return (1. - g2) / (12.566 * pow(1. + g2 - 2. * g * c, 1.5)); }
float cloud_gap(vec3 p, float t) {
	vec2 uv = p.xz + sun_dir.xz / max(sun_dir.y, .08) * (160. - p.y);
	return mix(.18, 1., smoothstep(.42, .62, vnoise2(uv * .012 + t * .004) * .7 + vnoise2(uv * .035) * .3));
}
void fragment() {
	float t = TIME;
	vec3 ro = CAMERA_POSITION_WORLD, rd = normalize(vw - ro);
	vec2 hit = box_hit(ro, rd);
	float t0 = max(hit.x, 0.), t1 = hit.y;
	if (t1 <= t0) discard;
	float n = float(steps);
	float dt = (t1 - t0) / n;
	float jitter = hash12(FRAGCOORD.xy + fract(t) * 37.);
	float T = 1.;
	vec3 L = vec3(0.);
	float cos_t = dot(rd, sun_dir);
	float phase = hg(cos_t, g_aniso) * 12.566;
	vec3 albedo = srgb(vec3(.88, .70, .52));
	for (int i = 0; i < 16; i++) {
		if (i >= steps) break;
		vec3 p = ro + rd * (t0 + (float(i) + jitter) * dt);
		float d0 = density(p, t);
		float d = d0 * density_k * gust;
		if (d < 1e-5) continue;
		float sd = 0.;
		for (int j = 1; j <= 3; j++) { if (j > shadow_steps) break; sd += density_lo(p + sun_dir * float(j) * 9., t); }
		float exit_d = max(box_hit(p, sun_dir).y - float(shadow_steps) * 9., 0.);
		float tsun = exp(-(sd * 9. + d0 * .45 * exit_d) * density_k * 1.25);
		vec3 amb = fog_color * .5 * mix(.28, 1., smoothstep(-4., 60., p.y));
		vec3 ls = sun_color * 3.2 * phase * tsun * cloud_gap(p, t) + amb;
		float a = 1. - exp(-d * dt);
		L += T * a * ls * albedo;
		T *= 1. - a;
		if (T < .02) break;
	}
	vec3 pe = ro + rd * t0;
	float f = 1. - exp(-t0 * fog_density * exp(-max(pe.y, 0.) * fog_height));
	vec3 fogc = mix(fog_color, fog_sun, pow(max(cos_t, 0.), 8.) * .7);
	L = mix(L, fogc * (1. - T), f);
	ALBEDO = L;
	ALPHA = 1. - T;
}
