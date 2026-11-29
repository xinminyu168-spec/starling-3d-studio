// 与 Blender 程序纹理同构的噪波工具：梯度噪波 fBm（0–1，0.5 居中）、Voronoi F1/边缘距离、凹凸、区间映射。
vec3 xk_hash3(vec3 p) {
	p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
	return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float xk_grad(vec3 p) {
	vec3 i = floor(p);
	vec3 f = fract(p);
	vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	return mix(mix(mix(dot(xk_hash3(i), f), dot(xk_hash3(i + vec3(1, 0, 0)), f - vec3(1, 0, 0)), u.x),
	               mix(dot(xk_hash3(i + vec3(0, 1, 0)), f - vec3(0, 1, 0)), dot(xk_hash3(i + vec3(1, 1, 0)), f - vec3(1, 1, 0)), u.x), u.y),
	           mix(mix(dot(xk_hash3(i + vec3(0, 0, 1)), f - vec3(0, 0, 1)), dot(xk_hash3(i + vec3(1, 0, 1)), f - vec3(1, 0, 1)), u.x),
	               mix(dot(xk_hash3(i + vec3(0, 1, 1)), f - vec3(0, 1, 1)), dot(xk_hash3(i + vec3(1, 1, 1)), f - vec3(1, 1, 1)), u.x), u.y), u.z);
}
// Blender Noise Texture 近似：scale / detail（倍频数）/ roughness。倍频上限由画质设置决定（高品质 8 = Blender 原值）
global uniform float xk_max_octaves;
float xk_noise(vec3 p, float scale, float detail, float rough) {
	p *= scale;
	float sum = 0.0, amp = 1.0, norm = 0.0;
	int oct = min(int(detail) + 1, int(xk_max_octaves));
	for (int i = 0; i < 9; i++) {
		if (i >= oct) break;
		sum += xk_grad(p) * amp;
		norm += amp;
		amp *= rough;
		p *= 2.0;
	}
	return clamp(0.5 + 0.75 * sum / norm, 0.0, 1.0);
}
// 返回 (F1 距离, 边缘距离≈(F2-F1)/2)，cell 输出该格随机值
vec2 xk_voronoi(vec3 p, out vec3 cell) {
	vec3 i = floor(p);
	vec3 f = fract(p);
	float d1 = 8.0, d2 = 8.0;
	cell = vec3(0.0);
	for (int z = -1; z <= 1; z++)
	for (int y = -1; y <= 1; y++)
	for (int x = -1; x <= 1; x++) {
		vec3 g = vec3(float(x), float(y), float(z));
		vec3 h = xk_hash3(i + g) * 0.5 + 0.5;
		float d = length(g + h - f);
		if (d < d1) { d2 = d1; d1 = d; cell = xk_hash3(i + g + 17.0) * 0.5 + 0.5; }
		else if (d < d2) { d2 = d; }
	}
	return vec2(d1, (d2 - d1) * 0.5);
}
float xk_map(float v, float a, float b) { return clamp((v - a) / (b - a), 0.0, 1.0); }
