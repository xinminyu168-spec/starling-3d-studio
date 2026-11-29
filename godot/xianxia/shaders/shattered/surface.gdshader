// 碎域受光材质（石块 / 发光块 / 品红碎片 / 金属内核）+ 与原作完全相同的 FogExp2 雾：1 − exp(−(d·density)²)
shader_type spatial;
uniform vec3 albedo : source_color = vec3(0.05, 0.078, 0.141);
uniform float metallic = 0.45;
uniform float roughness = 0.42;
uniform vec3 emission_c : source_color = vec3(0.0);
uniform float emission_k = 0.0;
uniform vec3 fog_c : source_color = vec3(0.043, 0.11, 0.227);
uniform float fog_density = 0.008;
void fragment() {
	ALBEDO = albedo;
	METALLIC = metallic;
	ROUGHNESS = roughness;
	EMISSION = emission_c * emission_k;
	float d = length(VERTEX);
	float f = 1.0 - exp(-(d * fog_density) * (d * fog_density));
	FOG = vec4(fog_c, f);
}
