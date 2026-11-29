// 碎域不受光材质（棱线、发光内核碎片）+ 原作 FogExp2 雾
shader_type spatial;
render_mode unshaded;
uniform vec3 color : source_color = vec3(1.0);
uniform float energy = 1.0;
uniform vec3 fog_c : source_color = vec3(0.043, 0.11, 0.227);
uniform float fog_density = 0.008;
void fragment() {
	ALBEDO = color * energy;
	float d = length(VERTEX);
	FOG = vec4(fog_c, 1.0 - exp(-(d * fog_density) * (d * fog_density)));
}
