// 松皮 / 鎏金饰 / 花瓣 / 灵光：参数化的简单材质（与 Blender 同参数）
shader_type spatial;
#include "res://shaders/xk_surface.gdshaderinc"
uniform vec3 albedo : source_color = vec3(0.5);
uniform vec3 albedo_b : source_color = vec3(0.5);
uniform float noise_mix = 0.0;
uniform float metallic = 0.0;
uniform float roughness = 0.5;
uniform vec3 emission_c : source_color = vec3(0.0);
uniform vec3 emission_b : source_color = vec3(0.0);
uniform float emission = 0.0;
uniform float per_instance_color = 0.0;
uniform float backlight = 0.0;
varying vec3 obj;
varying float var;
void vertex() { obj = VERTEX; var = INSTANCE_CUSTOM.r; }
void fragment() {
	vec3 col = mix(albedo, albedo_b, xk_noise(obj * vec3(20.0, 2.0, 20.0), 2.0, 4.0, 0.5) * noise_mix);
	vec3 em = mix(emission_c, emission_b, step(0.55, var) * per_instance_color);
	ALBEDO = col;
	METALLIC = metallic;
	ROUGHNESS = roughness;
	EMISSION = em * emission;
	BACKLIGHT = col * backlight;
}
