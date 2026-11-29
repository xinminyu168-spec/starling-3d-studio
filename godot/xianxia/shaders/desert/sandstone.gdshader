// 移植自风蚀之境 StrataPBR：按世界高度分层的砂岩（岩柱、台地、碎石、碎裂平台共用）
shader_type spatial;
#include "res://shaders/desert/common.gdshaderinc"
uniform vec2 wind_dir = vec2(0.944, 0.330);
uniform float fresh_mode = 0.0;   // 碎裂平台：新鲜断面更浅更饱和
uniform float use_tint = 0.0;     // 岩柱/台地：逐实例色调
varying vec3 wp;
varying vec3 wn;
varying vec4 attr;   // AO, 硬度, 新鲜断面, 碎块随机值
varying float tint;
void vertex() {
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wn = normalize(MODEL_NORMAL_MATRIX * NORMAL);
	attr = CUSTOM1;
	tint = mix(1.0, INSTANCE_CUSTOM.r, use_tint);
}
void fragment() {
	vec3 n0 = normalize(wn);
	vec4 det = detail(wp);
	float y = wp.y + 1.4 * fbm2(wp.xz * .03);
	float band = y * .42;
	vec3 c0 = srgb(vec3(.42, .31, .23)), c1 = srgb(vec3(.69, .47, .31)), c2 = srgb(vec3(.80, .60, .40)), c3 = srgb(vec3(.86, .70, .50)), c4 = srgb(vec3(.62, .40, .27));
	float k = fract(band), id = floor(band);
	float pick = fract(sin(id * 12.9898) * 43758.5453), pickN = fract(sin((id + 1.) * 12.9898) * 43758.5453);
	vec3 layerC = pick < .2 ? c0 : pick < .45 ? c1 : pick < .72 ? c2 : pick < .9 ? c3 : c4;
	vec3 layerN = pickN < .2 ? c0 : pickN < .45 ? c1 : pickN < .72 ? c2 : pickN < .9 ? c3 : c4;
	vec3 rock = mix(layerC, layerN, smoothstep(.82, 1., k));
	float lines = 1. - smoothstep(.0, .06, abs(fract(y * 3.1 + .6 * fbm2(wp.xz * .08)) - .5) - .44);
	rock *= 1. - .18 * lines;
	rock *= .78 + .44 * det.g;
	rock *= .88 + .24 * attr.a;
	rock *= vec3(tint, tint * .98, tint * .96);
	rock = mix(rock, srgb(vec3(.88, .66, .45)) * (.85 + .3 * det.g), attr.b * mix(.9, 1.0, fresh_mode));
	float dep = deposit_mask(wp, n0, wind_dir) * (1. - attr.b * .8);
	vec3 sand = srgb(vec3(.84, .68, .47)) * (.9 + .2 * det.g);
	ALBEDO = mix(rock, sand, dep) * mix(1.0, attr.r, 0.5);
	AO = attr.r;
	ROUGHNESS = mix(mix(.62, .88, det.b), .93, dep);
	// 细节法线：程序高度的屏幕空间导数凹凸
	float h = det.r;
	vec3 dpdx = dFdx(VERTEX), dpdy = dFdy(VERTEX);
	float dhdx = dFdx(h), dhdy = dFdy(h);
	vec3 r1 = cross(dpdy, NORMAL), r2 = cross(NORMAL, dpdx);
	float detv = dot(dpdx, r1);
	NORMAL = normalize(abs(detv) * NORMAL - sign(detv) * (dhdx * r1 + dhdy * r2) * mix(.06, .02, dep));
}
