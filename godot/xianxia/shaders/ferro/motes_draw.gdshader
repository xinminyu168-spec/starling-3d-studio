// 金属微粒：朝向主光时闪一下（随种子相位），其余时间是暗银色；最小 1.2 像素，按面积补偿亮度
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled;
global uniform float fs_time;
varying float va; varying vec3 vcol; varying vec2 vq;
void vertex() {
	vec3 p = MODEL_MATRIX[3].xyz;
	vec4 C = INSTANCE_CUSTOM;
	float t = C.x / max(C.y, .01), seed = C.z;
	vec4 mv = VIEW_MATRIX * vec4(p, 1.);
	float dist = -mv.z;
	float size = mix(.012, .035, seed);
	float pxw = 2. * dist / (VIEWPORT_SIZE.y * PROJECTION_MATRIX[1][1]);
	float s = max(size, 1.2 * pxw);
	vec3 right = vec3(VIEW_MATRIX[0][0], VIEW_MATRIX[1][0], VIEW_MATRIX[2][0]);
	vec3 up = vec3(VIEW_MATRIX[0][1], VIEW_MATRIX[1][1], VIEW_MATRIX[2][1]);
	POSITION = PROJECTION_MATRIX * VIEW_MATRIX * vec4(p + (right * VERTEX.x + up * VERTEX.y) * s * 2., 1.);
	vq = VERTEX.xy;
	float glint = pow(max(sin(fs_time * (2. + 5. * seed) + seed * 40.), 0.), 18.);
	float alive = step(t, 1.) * smoothstep(0., .08, t) * (1. - smoothstep(.8, 1., t));
	va = alive * (1. - smoothstep(30., 70., dist)) * smoothstep(.3, 1., dist) * min(1., pow(size / (1.2 * pxw), 2.) + .25);
	vcol = vec3(.55, .6, .68) * (.25 + 3.5 * glint);
}
void fragment() {
	float r = length(vq);
	if (r > .5) discard;
	ALBEDO = vcol * va * (1. - smoothstep(.1, .5, r));
}
