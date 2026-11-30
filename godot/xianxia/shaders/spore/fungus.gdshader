// 移植自孢子之森 materials.js mushroomMaterial：生长顶点动画（P09）+ 8 个物种的花纹 + 透光（P12）+ 夜光
// 实例数据：INSTANCE_CUSTOM = aInst（出生, 持续, 种子, 张开度），COLOR = aInst2（明暗, 轮廓起伏, 摆动, 冷暖）
// 顶点：CUSTOM0 = 闭合时位置 + 部位（0 菌柄 1 菌盖 2 菌褶），CUSTOM1 = 菌柄顶端 + 厚度，CUSTOM2 = 角度/径向
shader_type spatial;
render_mode cull_back;
#include "res://shaders/spore/common.gdshaderinc"
uniform int species = 0;  // 0 amber 1 glow 2 parasol 3 bolete 4 chanterelle 5 inkcap 6 puffball 7 bracket
uniform vec3 cap_a; uniform vec3 cap_b; uniform vec3 under_c; uniform vec3 stem_a; uniform vec3 stem_b;
uniform vec3 roughs; uniform vec3 trans_c; uniform float tk = 1.0; uniform float glows = 0.0;
uniform float back_gain = 2.5;
varying float v_part; varying vec2 v_cap; varying float v_thick; varying float v_g; varying vec4 v_i; varying vec3 v_local;
varying vec3 wp; varying vec3 wn;

void vertex() {
	vec4 inst = INSTANCE_CUSTOM;
	vec4 inst2 = COLOR;
	vec3 pos = VERTEX;
	float a_part = CUSTOM0.w; vec3 cap_rel = CUSTOM0.xyz; vec3 tip = CUSTOM1.xyz; vec2 acap = CUSTOM2.xy;
	float g_raw = clamp((sp_grow_t - inst.x) / inst.y, 0., 1.);
	float gg = g_raw * g_raw * (3. - 2. * g_raw);
	float stem_g = smoothstep(0., .62, gg);
	float open_k = smoothstep(.35, .95, gg) * inst.w;
	float cap_s = mix(.22, 1., smoothstep(0., .75, gg));
	float girth = mix(.45, 1., smoothstep(0., .85, gg));
	float sy = mix(.05, 1., stem_g);
	vec3 tip_g = tip * vec3(girth, sy, girth);
	vec3 t;
	if (a_part < .5) {
		t = pos * vec3(girth, sy, girth);
	} else {
		vec3 rel = mix(cap_rel, pos - tip, open_k);
		float th = acap.x * 6.2832;
		rel.xz *= 1. + (.07 * sin(3. * th + inst.z * 6.2832) + .035 * sin(5. * th + inst.z * 17.)) * inst2.y * acap.y;
		t = tip_g + rel * cap_s;
	}
	t *= smoothstep(0., .04, g_raw);
	vec3 ipos = MODEL_MATRIX[3].xyz;
	float sw_h = max(tip.y, .05);
	float sw = .8 + .6 * sin(sp_time * 1.3 + inst.z * 40. + dot(ipos.xz, vec2(1.7, 2.3))) + .25 * sin(sp_time * 2.9 + inst.z * 13.);
	t.xz += sp_wind.xz * sw * inst2.z * max(t.y, 0.) * max(t.y, 0.) / sw_h;
	VERTEX = t;
	v_part = a_part; v_cap = acap; v_thick = CUSTOM1.w; v_g = gg; v_i = vec4(inst.zw, inst2.xw); v_local = pos - tip * step(.5, a_part);
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wn = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

void fragment() {
	vec3 cam = CAMERA_POSITION_WORLD;
	vec3 n0 = normalize(wn);
	vec4 det = triplanar(sp_detail, v_local * 1.0 + v_i.x * 7., n0, 9.);
	vec3 ca = srgb(cap_a), cb = srgb(cap_b);
	float u = v_cap.y;
	vec3 cap = mix(ca, cb, smoothstep(.0, .9, u));
	vec3 und = srgb(under_c) * (.85 + .15 * cos(v_cap.x * 6.2832 * 60.));
	vec3 stem = mix(srgb(stem_a), srgb(stem_b), smoothstep(.0, .7, v_cap.y)) * (.9 + .12 * vnoise2(vec2(v_cap.x * 40., v_cap.y * 3.)));
	float bump = 0., thin_mul = 1., ink_k = 0.;
	if (species == 0) {
		float stripe = .5 + .5 * cos(v_cap.x * 6.2832 * 34.);
		cap = mix(ca, cb, smoothstep(.0, .85, u)) * (1. - .22 * stripe * smoothstep(.35, .95, u));
		thin_mul = 1. + .6 * stripe * smoothstep(.4, 1., u);
	} else if (species == 1) {
		float stripe = .5 + .5 * cos(v_cap.x * 6.2832 * 26.);
		cap = mix(ca, cb, smoothstep(.0, .8, u)) * (1. - .15 * stripe * smoothstep(.35, .95, u));
	} else if (species == 2) {
		float ring = u * 16.;
		float cell = vnoise2(vec2(v_cap.x * 6.2832 * (5. + 30. * u), ring * 1.6));
		float sc = smoothstep(.55, .72, cell) * (1. - smoothstep(.85, 1., u)) * (.35 + .65 * (1. - smoothstep(.15, 1., u)));
		cap = mix(cb, ca, max(sc, 1. - smoothstep(.06, .16, u)));
		bump = sc;
		if (v_part < .5) { float snake = smoothstep(.45, .65, vnoise2(vec2(v_cap.x * 14., v_cap.y * 46.))) * (1. - smoothstep(.72, .8, v_cap.y)) * smoothstep(.05, .2, v_cap.y);
			stem = mix(stem, ca * 1.1, snake * .8); }
	} else if (species == 3) {
		cap = mix(ca, cb, smoothstep(.55, 1., u) * .7) * (.92 + .16 * det.g);
		if (v_part > 1.5) { float pore = vnoise2(v_local.xz * 260.); und *= .78 + .3 * smoothstep(.35, .7, pore); bump = pore; }
		if (v_part < .5) { float net = vnoise2(vec2(v_cap.x * 30., v_cap.y * 22.)); stem *= 1. - .2 * smoothstep(.45, .5, net) * (1. - smoothstep(.5, .55, net)) * smoothstep(.45, .85, v_cap.y); }
	} else if (species == 4) {
		float rid = abs(sin(v_cap.x * 6.2832 * 11. + 1.8 * vnoise2(vec2(v_cap.x * 30., u * 4.)) + u * 2.));
		if (v_part > 1.5) { und *= .82 + .25 * smoothstep(.2, .9, rid); bump = rid; }
		cap *= .94 + .1 * det.g;
	} else if (species == 5) {
		float scn = vnoise2(vec2(v_cap.x * 6.2832 * 7., v_local.y * 60.));
		float sc = smoothstep(.55, .75, scn);
		float top_brown = smoothstep(.0, .025, v_local.y);
		cap = mix(cb, ca, max(sc * .55, top_brown));
		float ink = 1. - smoothstep(-.115, -.07, v_local.y + .012 * sin(v_cap.x * 6.2832 * 9.));
		cap = mix(cap, srgb(vec3(.08, .08, .09)), ink * .9);
		bump = sc; ink_k = ink;
	} else if (species == 6) {
		float wart = 1. - smoothstep(.0, .25, length(fract(v_local.xz * 90. + v_local.y * 40.) - .5));
		cap = mix(cb, ca, 1. - smoothstep(-.05, .0, v_local.y)) * (1. - .12 * wart);
		bump = wart;
	} else {
		float zone = sin(u * 46. + 2.5 * vnoise2(vec2(v_cap.x * 8., u * 5.)));
		vec3 z1 = srgb(vec3(.32, .2, .11)), z2 = srgb(vec3(.62, .42, .2)), z3 = srgb(vec3(.48, .3, .16));
		cap = mix(mix(z1, z2, smoothstep(-.3, .3, zone)), z3, smoothstep(.6, .95, zone) * .6);
		cap = mix(cap, cb, smoothstep(.9, .97, u));
		bump = smoothstep(.7, 1., abs(zone));
	}
	vec3 c = v_part < .5 ? stem : v_part < 1.5 ? cap : und;
	c *= .88 + .2 * det.g;
	c *= v_i.z * mix(vec3(1.), vec3(1.06, .98, .9), v_i.w);
	ALBEDO = c;
	ROUGHNESS = v_part < .5 ? roughs.z : v_part < 1.5 ? roughs.x : roughs.y;
	ROUGHNESS = mix(ROUGHNESS, .3, ink_k * .7);
	vec3 nw = triplanar_normal(v_local * 1.0 + v_i.x * 7., n0, 9., .14);
	nw = normalize(nw + (vec3(fract(sin(bump * 91.7) * 43758.5) - .5, 0., fract(cos(bump * 51.3) * 23421.6) - .5)) * bump * .12);
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.)).xyz);
	float thin = clamp(v_thick * thin_mul, 0., 1.);
	BACKLIGHT = srgb(trans_c) * tk * c * 3.2 * thin * back_weight(n0, wp, cam) * back_gain;
	float breathe = .65 + .35 * sin(sp_time * .7 + v_i.x * 6.2832);
	EMISSION = glows * sp_night * vec3(.32, 1., .55) * breathe * (v_part > 1.5 ? 1.6 : v_part > .5 ? .55 * (.4 + .6 * u) : .12) * smoothstep(.6, 1., v_g) * 1.6;
	float cao = mix(1., contact_ao(wp), .6 * (1. - smoothstep(.0, .12, wp.y)));
	AO = cao * (v_part > 1.5 ? .55 : 1.);
	AO_LIGHT_AFFECT = .5;
	FOG = aerial_fog(wp, cam);
}
