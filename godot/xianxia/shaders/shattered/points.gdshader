// 移植自碎域发光颗粒（体积散布的星尘 mode=0）与圆环湍流粒子（mode=1）
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, fog_disabled;
uniform float mode = 0.0;
uniform float turb = 5.0;
uniform float size_k = 1.0;
uniform float px = 1.0;
varying vec3 vc;
varying float va;
void vertex() {
	vec3 p = VERTEX;
	float asz = CUSTOM1.x, ph = CUSTOM1.y;
	if (mode < .5) {
		p += vec3(sin(p.y * .12 + TIME * .3 + ph * 9.), sin(p.z * .09 + TIME * .25), cos(p.x * .1 + TIME * .28)) * 1.6;
	} else {
		float ang = atan(p.z, p.x) + TIME * .06;
		float rad = length(p.xz);
		p = vec3(cos(ang) * rad, p.y, sin(ang) * rad);
		vec3 q = p * .11 + TIME * .12;
		p += vec3(sin(q.y * 3.1 + q.z), sin(q.z * 2.7 + q.x * 1.3), sin(q.x * 2.9 + q.y)) * turb * .55;
	}
	vec4 mv = MODELVIEW_MATRIX * vec4(p, 1.);
	POSITION = PROJECTION_MATRIX * mv;
	POINT_SIZE = max(min(asz * size_k * px * (180. / -mv.z), 9. * px), 1.0);
	vc = CUSTOM0.rgb;
	va = smoothstep(2., 9., -mv.z) * (.65 + .35 * sin(TIME * 1.7 + ph * 6.28));
}
void fragment() {
	vec2 d = POINT_COORD - .5;
	float r = length(d);
	if (r > .5) discard;
	float core = smoothstep(.5, .0, r);
	ALBEDO = vc * (core * core * 2.4 + core * .4) * va * core;
}
