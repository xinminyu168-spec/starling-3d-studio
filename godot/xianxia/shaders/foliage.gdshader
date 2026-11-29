// 移植自 Blender XK_SH_Foliage：松针逐实例色差 + 背光透射
shader_type spatial;
render_mode cull_disabled;
#include "res://shaders/xk_surface.gdshaderinc"
uniform vec3 needle : source_color = vec3(0.184, 0.353, 0.271);
uniform float variation = 0.35;
varying vec3 obj;
varying float var;
void vertex() { obj = VERTEX; var = INSTANCE_CUSTOM.r; }
void fragment() {
	vec3 col = mix(needle, vec3(0.431, 0.541, 0.29), var * variation);
	col = mix(col, vec3(0.118, 0.227, 0.18), xk_noise(obj, 8.0, 3.0, 0.5) * 0.4);
	ALBEDO = col;
	ROUGHNESS = 0.7;
	BACKLIGHT = col * 0.6;
}
