// 孢子的绘制：朝向镜头的小圆片，叠加混合；在林冠缝隙光里（逆光时）最亮，夜里带一点荧光；最小 1.2 像素，并按面积补偿亮度
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled;
#include "res://shaders/spore/common.gdshaderinc"
varying float va; varying vec3 vcol; varying vec2 vq;
void vertex() {
	vec3 p = MODEL_MATRIX[3].xyz;
	vec4 C = INSTANCE_CUSTOM;
	float t = C.x / max(C.y, .01);
	float seed = C.z;
	vec4 mv = VIEW_MATRIX * vec4(p, 1.);
	float dist = -mv.z;
	float size = mix(.0012, .0034, seed);
	float px_world = 2. * dist / (VIEWPORT_SIZE.y * PROJECTION_MATRIX[1][1]);
	float s = max(size, 1.2 * px_world);
	vec3 right = vec3(VIEW_MATRIX[0][0], VIEW_MATRIX[1][0], VIEW_MATRIX[2][0]);
	vec3 up = vec3(VIEW_MATRIX[0][1], VIEW_MATRIX[1][1], VIEW_MATRIX[2][1]);
	vec3 w = p + (right * VERTEX.x + up * VERTEX.y) * s * 2.;
	POSITION = PROJECTION_MATRIX * VIEW_MATRIX * vec4(w, 1.);
	vq = VERTEX.xy;
	float lit = canopy_gap(p, sp_sun_dir);
	float phase = .35 + 1.6 * pow(max(dot(normalize(p - CAMERA_POSITION_WORLD), sp_sun_dir), 0.), 4.);
	float alive = step(t, 1.) * smoothstep(0., .08, t) * (1. - smoothstep(.8, 1., t));
	va = alive * (1. - smoothstep(4., 9., dist)) * smoothstep(.05, .2, dist);
	vcol = sp_sun_color * vec3(1., .94, .82) * (lit * phase * 1.6 + .05) + sp_night * vec3(.2, .7, .4) * .25 * seed;
	va *= min(1., pow(size / (1.2 * px_world), 2.) + .25);
}
void fragment() {
	float r = length(vq);
	if (r > .5) discard;
	ALBEDO = vcol * va * (1. - smoothstep(.1, .5, r));
}
