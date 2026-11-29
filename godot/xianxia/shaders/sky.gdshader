// 移植自 Blender XK_SH_Sky：天顶→中天→地平三段渐变 + 太阳方向光晕
shader_type sky;
#include "res://shaders/xk_noise.gdshaderinc"
uniform vec3 zenith : source_color = vec3(0.11, 0.227, 0.369);
uniform vec3 mid : source_color = vec3(0.369, 0.592, 0.722);
uniform vec3 horizon : source_color = vec3(0.949, 0.722, 0.502);
uniform vec3 sun_c : source_color = vec3(1.0, 0.851, 0.659);
uniform vec3 sun_dir = vec3(-0.07, 0.21, -0.97);
uniform float halo = 0.9;
uniform float brightness = 0.85;
void sky() {
	vec3 d = EYEDIR;
	float z = d.y;
	vec3 lower = mix(horizon, mid, smoothstep(-0.05, 0.12, z));
	vec3 col = mix(lower, zenith, smoothstep(0.1, 0.75, z));
	col = mix(col, vec3(0.616, 0.702, 0.69), xk_map(z, -0.02, -0.4));
	float s = max(dot(d, normalize(sun_dir)), 0.0);
	col += sun_c * (pow(s, 24.0) * halo * 0.9 + pow(s, 4.0) * halo * 0.35 + step(0.9994, s) * 25.0);
	COLOR = col * brightness;
}
