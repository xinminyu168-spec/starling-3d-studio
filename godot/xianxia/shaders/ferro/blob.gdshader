// 液柱与聚合液团（原作 Blobs：three 的 Marching Cubes，isolation 80）。同一个隐式场 F = Σ 球 + 底平面，
// 这里在代理盒里光线步进求等值面（不先网格化），形状与原作相同、边缘更圆滑；写入深度，和液面正确遮挡。
// 坐标：盒内归一化 u ∈ [0,1]³（与 MarchingCubes 的 addBall / addPlaneY 参数一致）
shader_type spatial;
render_mode cull_front;
#include "res://shaders/ferro/field.gdshaderinc"
uniform vec4 balls[16];   // xyz = 球心（u 空间），w = 强度
uniform int ball_n = 0;
uniform float iso = 80.0;
uniform float subtract = 12.0;
uniform float plane_s = 2.2;
varying vec3 v_obj;
float F(vec3 u) {
	// 底面（原作 addPlaneY）：让液柱和液面接上。只在柱脚附近起作用，不在盒子里形成一整块平台
	vec2 c = u.xz - vec2(.5);
	float f = max(0., plane_s / (.0001 + u.y * u.y) - subtract) * exp(-dot(c, c) / .012);
	for (int i = 0; i < 16; i++) {
		if (i >= ball_n) break;
		vec3 d = u - balls[i].xyz;
		f += max(0., balls[i].w / (1e-6 + dot(d, d)) - subtract);
	}
	return f;
}
void vertex() { v_obj = VERTEX; }
void fragment() {
	// 视线在物体空间里与单位盒 [-1,1]³ 求交，再换到 u = (obj + 1) / 2
	mat4 inv = inverse(MODEL_MATRIX);
	vec3 ro = (inv * vec4(CAMERA_POSITION_WORLD, 1.)).xyz;
	vec3 rd = normalize(v_obj - ro);
	vec3 t0 = (-1. - ro) / rd, t1 = (1. - ro) / rd;
	vec3 tmn = min(t0, t1), tmx = max(t0, t1);
	float a = max(max(tmn.x, tmn.y), max(tmn.z, 0.)), b = min(min(tmx.x, tmx.y), tmx.z);
	if (a >= b) discard;
	float t = a, dt = (b - a) / 56.;
	float prev = F((ro + rd * t + 1.) * .5) - iso;
	bool hit = false;
	for (int i = 0; i < 56; i++) {
		float tn = t + dt;
		float cur = F((ro + rd * tn + 1.) * .5) - iso;
		if (cur > 0.) {
			float lo = t, hi = tn;
			for (int k = 0; k < 6; k++) { float m = (lo + hi) * .5; if (F((ro + rd * m + 1.) * .5) > iso) hi = m; else lo = m; }
			t = hi; hit = true; break;
		}
		t = tn; prev = cur;
	}
	if (!hit) discard;
	vec3 po = ro + rd * t;
	vec3 u = (po + 1.) * .5;
	float e = .004;
	vec3 g = vec3(F(u + vec3(e, 0, 0)) - F(u - vec3(e, 0, 0)), F(u + vec3(0, e, 0)) - F(u - vec3(0, e, 0)), F(u + vec3(0, 0, e)) - F(u - vec3(0, 0, e)));
	vec3 no = -normalize(g);
	vec3 nw = normalize((transpose(inv) * vec4(no, 0.)).xyz);
	vec3 pw = (MODEL_MATRIX * vec4(po, 1.)).xyz;
	vec4 clip = PROJECTION_MATRIX * VIEW_MATRIX * vec4(pw, 1.);
	DEPTH = clip.z / clip.w;
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.)).xyz);
	ALBEDO = srgb(vec3(.012, .013, .016));
	METALLIC = 0.;
	ROUGHNESS = .08;
}
