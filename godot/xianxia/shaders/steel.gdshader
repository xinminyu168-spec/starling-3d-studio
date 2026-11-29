// 移植自 Blender XK_SH_SpiritSteel：寒铁剑身 + 剑脊一线青白光（剑尖朝局部 +Y）
shader_type spatial;
#include "res://shaders/xk_surface.gdshaderinc"
uniform vec3 steel : source_color = vec3(0.722, 0.788, 0.8);
uniform vec3 spine_c : source_color = vec3(0.875, 0.984, 0.965);
uniform float spine_glow = 3.0;
varying vec3 obj;
void vertex() { obj = VERTEX; }
void fragment() {
	float spine = (1.0 - xk_map(abs(obj.x), 0.004, 0.012)) * step(-0.85, obj.y);
	ALBEDO = steel;
	METALLIC = 0.95;
	ROUGHNESS = mix(0.12, 0.24, xk_map(xk_noise(obj, 40.0, 3.0, 0.5), 0.3, 0.7));
	EMISSION = spine_c * spine * spine_glow;
}
