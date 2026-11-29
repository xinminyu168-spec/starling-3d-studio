#include "res://shaders/xk_noise.gdshaderinc"
// 屏幕空间导数凹凸（等价 Blender Bump：strength × distance）
vec3 xk_bump(vec3 n, vec3 pos_view, float h, float k) {
	vec3 dpdx = dFdx(pos_view), dpdy = dFdy(pos_view);
	float dhdx = dFdx(h), dhdy = dFdy(h);
	vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
	float det = dot(dpdx, r1);
	vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2);
	return normalize(abs(det) * n - k * grad);
}
