// 移植自风蚀之境 noise.js 的 GPU 噪声 + materials.js 的公共函数（三平面细节改为程序噪声，无需烘焙贴图）
float hash13(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise3(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
	return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
	           mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float vnoise2(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
	return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
float fbm3(vec3 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * vnoise3(p); p = p * 2.03 + 7.1; a *= .5; } return s; }
float fbm2(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * vnoise2(p); p = p * 2.03 + 7.1; a *= .5; } return s; }
vec3 srgb(vec3 c) { return pow(c, vec3(2.2)); }
// 原作烘焙的砂岩细节贴图（R 高度 G 颜色起伏 B 粗糙度 A 孔洞），这里直接按世界坐标求值
vec4 detail(vec3 p) {
	vec3 q = p * 0.35 * 8.0;
	vec3 w = vec3(fbm3(q + 3.1), fbm3(q + 7.7), 0.0);
	float h = fbm3(q + w * 1.6);
	float grains = vnoise3(p * 90.0);
	float pits = (1.0 - smoothstep(0.0, 0.12, vnoise3(p * 8.4))) * step(0.62, vnoise3(p * 4.2));
	return vec4(h * .75 + grains * .18 - pits * .35, fbm3(q * .5 + 11.) * .7 + grains * .3, .65 + .25 * vnoise3(p * 11.2) + pits * .1, pits);
}
// P12 DepositMask：越朝上越积沙，成片分布；背风侧积得多
float deposit_mask(vec3 wp, vec3 n, vec2 wind_dir) {
	float m = smoothstep(.35, .8, n.y) * smoothstep(.38, .72, fbm2(wp.xz * .35) + .15 * fbm2(wp.xz * 2.1)) * 1.15;
	float lee = .5 + .5 * dot(normalize(n.xz + 1e-4), -wind_dir);
	return clamp(m * (.75 + .5 * lee), 0., 1.);
}
