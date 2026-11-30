// 移植自孢子之森 materials.js 的 COMMON / GLSL_SHADOW / noise.js：共享全局量、噪声、三平面细节、空间雾、接触遮蔽
global uniform float sp_time;
global uniform float sp_grow_t;
global uniform float sp_myc_grow;
global uniform vec3 sp_wind;
global uniform float sp_night;
global uniform vec3 sp_sun_dir;
global uniform vec3 sp_sun_color;
global uniform vec3 sp_fog_color;
global uniform vec3 sp_fog_sun;
global uniform float sp_fog_density;
global uniform float sp_fog_height;
global uniform float sp_trans_k;
uniform sampler2D sp_detail : filter_linear_mipmap, repeat_enable;
uniform sampler2D sp_detail_n : filter_linear_mipmap, repeat_enable;
uniform sampler2D sp_contact : filter_linear, repeat_disable;
uniform vec4 sp_contact_bounds = vec4(-8.0, -14.0, 16.0, 22.0);

float hash13(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise3(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
	return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
	           mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float vnoise2(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
	return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
vec3 srgb(vec3 c) { return pow(c, vec3(2.2)); }
vec4 triplanar(sampler2D t, vec3 p, vec3 n, float scale) {
	vec3 w = pow(abs(n), vec3(4.)); w /= (w.x + w.y + w.z);
	return texture(t, p.zy * scale) * w.x + texture(t, p.xz * scale) * w.y + texture(t, p.xy * scale) * w.z;
}
vec3 triplanar_normal(vec3 p, vec3 n, float scale, float strength) {
	vec3 w = pow(abs(n), vec3(4.)); w /= (w.x + w.y + w.z);
	vec3 tx = texture(sp_detail_n, p.zy * scale).xyz * 2. - 1., ty = texture(sp_detail_n, p.xz * scale).xyz * 2. - 1., tz = texture(sp_detail_n, p.xy * scale).xyz * 2. - 1.;
	vec3 nx = vec3(0., tx.yx * strength) * sign(n.x), ny = vec3(ty.x * strength, 0., ty.y * strength) * sign(n.y), nz = vec3(tz.xy * strength, 0.) * sign(n.z);
	return normalize(n + nx * w.x + ny * w.y + nz * w.z);
}
// P16 空间雾：按距离和高度衰减，看向太阳时偏暖（Godot 的 FOG 输出在色调映射前混合，和原作 aerial() 相同）
vec4 aerial_fog(vec3 wp, vec3 cam) {
	vec3 v = wp - cam; float d = length(v);
	float f = 1. - exp(-d * sp_fog_density * exp(-max(wp.y, 0.) * sp_fog_height));
	float s = pow(max(dot(v / max(d, 1e-4), sp_sun_dir), 0.), 6.);
	return vec4(mix(sp_fog_color, sp_fog_sun, s * .75), f);
}
float contact_ao(vec3 wp) { return texture(sp_contact, (wp.xz - sp_contact_bounds.xy) / sp_contact_bounds.zw).r; }
// 透光（P12 OrganicSSS）：原作是「背光项 × 薄度」，阴影由阴影贴图判断；这里交给 Godot 的 BACKLIGHT（同样受阴影和林冠遮挡），
// 只保留原作里和视线有关的前向散射权重
float back_weight(vec3 N, vec3 wp, vec3 cam) {
	vec3 V = normalize(cam - wp);
	float back = pow(clamp(dot(V, -normalize(sp_sun_dir + N * .3)), 0., 1.), 3.);
	return (back * 1.7 + .18) * sp_trans_k;
}
// 林冠缝隙（孢子、露珠的亮度判断用；地面和菌菇的光斑由真实的林冠遮光网格投影产生）
uniform float sp_canopy_h = 6.0;
uniform float sp_canopy_cover = 0.62;
uniform vec4 sp_gap = vec4(0.0, 0.0, 1.35, 1.0);
float c_noise(vec2 x) { return vnoise2(x); }
float canopy_gap(vec3 p, vec3 L) {
	vec2 q = p.xz + L.xz / max(L.y, .12) * (sp_canopy_h - p.y);
	float n = c_noise(q * .55) * .6 + c_noise(q * 1.6 + 7.) * .28 + c_noise(q * 4.3 + 3.) * .12;
	float open = smoothstep(sp_canopy_cover, sp_canopy_cover + .07, n);
	float hero = (1. - smoothstep(sp_gap.z * .55, sp_gap.z, length(q - sp_gap.xy))) * sp_gap.w;
	return max(open, hero) * .94 + .06;
}
