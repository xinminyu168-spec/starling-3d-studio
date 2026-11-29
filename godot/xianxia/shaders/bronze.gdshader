// 移植自 Blender XK_SH_Bronze：鎏金内外缘、铜绿斑、正反面程序篆纹（xk_polar 随环转动）
shader_type spatial;
#include "res://shaders/xk_surface.gdshaderinc"
uniform vec3 bronze : source_color = vec3(0.29, 0.227, 0.165);
uniform vec3 patina : source_color = vec3(0.31, 0.561, 0.51);
uniform vec3 gold : source_color = vec3(0.914, 0.714, 0.373);
uniform float patina_amount = 0.35;
uniform float rune_glow = 6.0;
uniform float rune_density = 56.0;
varying vec3 polar;
varying float ring;
varying vec3 obj;
void vertex() { polar = CUSTOM0.xyz; ring = CUSTOM1.b; obj = VERTEX; }
void fragment() {
	float u = polar.x / 6.2831853 + 0.5;
	float across = polar.y;
	float cf = u * rune_density;
	float cell_id = floor(cf);
	float lu = fract(cf);
	vec3 cr;
	vec3 seed = xk_hash3(vec3(cell_id, ring * 97.0, 3.1)) * 50.0;
	vec2 vo = xk_voronoi(vec3(lu, across * 1.2, 0.0) * 3.2 + seed, cr);
	float stroke = step(vo.y, 0.05);
	float inside = xk_map(lu, 0.1, 0.16) * xk_map(lu, 0.9, 0.84) * xk_map(across, 0.18, 0.24) * xk_map(across, 0.82, 0.76);
	float front = xk_map(abs(polar.z), 0.42, 0.48);
	float rune = stroke * inside * front;
	float rim = xk_map(abs(across - 0.5), 0.4, 0.47);
	float pat = xk_map(xk_noise(obj, 1.6, 5.0, 0.65), 0.5, 0.7) * patina_amount * (1.0 - rim);
	vec3 col = mix(mix(bronze, gold, rim), patina, pat);
	col = mix(col, gold, rune);
	float rough = mix(mix(mix(0.32, 0.55, xk_map(xk_noise(obj, 14.0, 4.0, 0.5), 0.3, 0.7)), 0.18, rim), 0.75, pat);
	NORMAL = xk_bump(NORMAL, VERTEX, xk_noise(obj, 30.0, 3.0, 0.5) * 0.3 - rune * 0.5, 0.25 * 0.02);
	ALBEDO = col;
	METALLIC = 1.0 - pat;
	ROUGHNESS = rough;
	EMISSION = gold * rune * rune_glow;
}
