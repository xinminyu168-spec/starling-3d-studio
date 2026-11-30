// 移植自磁暴之域 particles.js Motes：流场 = 旋度噪声 + 朝最近磁源轴线的吸引 + 绕轴旋转；落回液面或飞出范围就回收。固定 60 fps 步进。
shader_type particles;
#include "res://shaders/ferro/field.gdshaderinc"
uniform sampler2D emit_tex : filter_nearest;
uniform float emit_n = 256.0;
uniform float noise_k = 0.35;
uniform float curl_scale = 0.22;
uniform float attract = 0.6;
uniform float max_speed = 0.9;
uniform float tau = 0.6;
uniform float life0 = 5.0;
uniform float life1 = 12.0;
global uniform float fs_time;
vec3 vnoise3v(vec3 p) { return vec3(vnoise3(p), vnoise3(p + vec3(31.4, 17.1, 9.2)), vnoise3(p + vec3(-11.7, 41.3, 23.8))); }
vec3 curl3(vec3 p) {
	const float e = .1;
	vec3 dx = vec3(e, 0., 0.), dy = vec3(0., e, 0.), dz = vec3(0., 0., e);
	vec3 px0 = vnoise3v(p - dx), px1 = vnoise3v(p + dx), py0 = vnoise3v(p - dy), py1 = vnoise3v(p + dy), pz0 = vnoise3v(p - dz), pz1 = vnoise3v(p + dz);
	return vec3((py1.z - py0.z) - (pz1.y - pz0.y), (pz1.x - pz0.x) - (px1.z - px0.z), (px1.y - px0.y) - (py1.x - py0.x)) / (2. * e);
}
vec4 emitter(float k) { return texture(emit_tex, vec2((floor(k * emit_n) + .5) / emit_n, .5)); }
void start() {
	float h1 = hash12(vec2(float(INDEX), 1.7)), h2 = hash12(vec2(float(INDEX), 5.3)), h3 = hash12(vec2(float(INDEX), 9.1)), h4 = hash12(vec2(float(INDEX), 13.9));
	vec4 e = emitter(h1);
	TRANSFORM[3].xyz = e.xyz + vec3((h4 - .5) * 2., h2 - .5, (h3 - .5) * 2.);
	VELOCITY = vec3((h4 - .5) * .04, -.01, (h1 - .5) * .04);
	CUSTOM = vec4(h3 * life1, mix(life0, life1, h2), hash12(vec2(float(INDEX), 21.)), 0.);
}
void process() {
	float dt = DELTA;
	vec3 p = TRANSFORM[3].xyz;
	CUSTOM.x += dt;
	if (CUSTOM.x >= CUSTOM.y) {
		vec2 uv = vec2(float(INDEX) * .0137, fract(fs_time * .71));
		vec4 e = emitter(hash12(uv * 913.));
		vec3 j = (vec3(hash12(uv * 17.3), hash12(uv * 5.9), hash12(uv * 29.1)) - .5) * vec3(2., 1., 2.);
		TRANSFORM[3].xyz = e.xyz + j;
		float h = hash12(uv * 731.);
		VELOCITY = vec3((hash12(uv) - .5) * .04, -.015 - h * .02, (hash12(uv * 3.1) - .5) * .04);
		CUSTOM.x = 0.;
		CUSTOM.y = mix(life0, life1, h);
	} else {
		vec3 U = noise_k * curl3(p * curl_scale + vec3(0., fs_time * .03, fs_time * .05));
		for (int i = 0; i < 4; i++) {
			if (mags[i].w >= 1e-3) {
				vec3 d = vec3(mags[i].x - p.x, 0., mags[i].z - p.z); float r = length(d) + .5;
				float wgt = mags[i].w * attract / (1. + r * r * .02);
				U += normalize(d) * wgt * .6 + normalize(vec3(-d.z, 0., d.x)) * wgt * .9 + vec3(0., (mags[i].y + 6. - p.y) * .02 * wgt, 0.);
			}
		}
		float sp = length(U); if (sp > max_speed) U *= max_speed / sp;
		VELOCITY += (U - VELOCITY) * (1. - exp(-dt / tau));
		p += VELOCITY * dt;
		if (p.y < .05 || p.y > 18.) CUSTOM.x = CUSTOM.y;
		TRANSFORM[3].xyz = p;
	}
}
