// 移植自磁暴之域 field.js GLSL_FIELD：统一场函数（偶极子叠加 + 软化 + 归一化钳制 + 通道遮罩）。GDScript 版在 scenes/ferro.gd，同一套公式。
uniform vec4 mags[4];   // 位置 + 有效磁矩
uniform vec4 magp[4];   // 软化 ε, 尖峰高, 隆起高, 是否不受通道遮罩（手指磁铁）
uniform vec4 corr;
uniform float corr_w = 4.5;
uniform float field_k = 50.0;
vec3 dipole_b(vec3 p, vec4 m, float eps) {
	vec3 r = p - m.xyz; float r2 = dot(r, r); float inv = 1. / pow(r2 + eps * eps, 1.5);
	vec3 n = r / max(sqrt(r2), 1e-5); float mn = m.w * n.y;
	return (3. * mn * n - vec3(0., m.w, 0.)) * inv;
}
vec3 field_b(vec3 p) { vec3 b = vec3(0.); for (int i = 0; i < 4; i++) if (mags[i].w > 1e-4) b += dipole_b(p, mags[i], magp[i].x); return b; }
float sat_s(float s) { return s / (s + .6); }
float corridor_mask(vec2 xz) {
	vec2 a = corr.xy, d = corr.zw - corr.xy;
	float t = clamp(dot(xz - a, d) / dot(d, d), 0., 1.);
	return smoothstep(corr_w * .55, corr_w * 1.15, length(xz - (a + d * t)));
}
float spike_height(vec2 xz) {
	float h = 0., cm = corridor_mask(xz); vec3 p = vec3(xz.x, 0., xz.y);
	for (int i = 0; i < 4; i++) if (mags[i].w > 1e-4) h = max(h, magp[i].y * sat_s(length(dipole_b(p, mags[i], magp[i].x)) * field_k * 4.) * mix(cm, 1., magp[i].w));
	return h;
}
float mound_height(vec2 xz) {
	float h = 0., cm = mix(.35, 1., corridor_mask(xz)); vec3 p = vec3(xz.x, 0., xz.y);
	for (int i = 0; i < 4; i++) if (mags[i].w > 1e-4) { float s = sat_s(length(dipole_b(p, mags[i], magp[i].x)) * field_k * 3.); h += magp[i].z * s * s * mix(cm, 1., magp[i].w); }
	return h;
}
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise2(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
	return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
float vnoise3(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
	return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
	           mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
vec3 srgb(vec3 c) { return pow(c, vec3(2.2)); }
