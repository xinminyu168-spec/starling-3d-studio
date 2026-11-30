// 看不见的林冠（原作 canopyGap）：一张只投影的平面，按同一个噪声函数挖出缝隙。
// Godot 的太阳阴影和体积雾都会被它真实挡住 —— 地面光斑、菌菇明暗、空气里的光柱全部来自这张网格。
shader_type spatial;
render_mode unshaded, cull_disabled;
#include "res://shaders/spore/common.gdshaderinc"
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec2 q = wp.xz;
	float n = c_noise(q * .55) * .6 + c_noise(q * 1.6 + 7.) * .28 + c_noise(q * 4.3 + 3.) * .12;
	float open = smoothstep(sp_canopy_cover, sp_canopy_cover + .07, n);
	float hero = (1. - smoothstep(sp_gap.z * .55, sp_gap.z, length(q - sp_gap.xy))) * sp_gap.w;
	if (max(open, hero) > .5) discard;
	ALBEDO = vec3(0.);
}
