// 移植自孢子之森 spores.js：孢子从成熟菌菇的菌褶下方放出，在统一流场（基础风 + 低频旋涡 + 旋度噪声，限速）里漂移、缓慢沉降，
// 落地或到期就从另一个已成熟的菌菇下方重生。Godot 粒子以固定 60 fps 步进（fixed_fps），30/60 fps 下轨迹一致。
// CUSTOM：x 年龄，y 寿命，z 种子；粒子自身的 LIFETIME 设得很长，回收完全由这里管理。
shader_type particles;
#include "res://shaders/spore/common.gdshaderinc"
uniform sampler2D emit_tex : filter_nearest;
uniform float emit_n = 1.0;
uniform sampler2D height_tex : filter_linear;
uniform vec4 hb;
uniform vec3 base = vec3(0.07, 0.0, -0.035);
uniform float vortex = 0.06;
uniform float noise_k = 0.05;
uniform float max_speed = 0.3;
uniform float tau = 0.7;
uniform float settle = 0.012;
uniform float life0 = 4.0;
uniform float life1 = 12.0;
float ground(vec2 xz) { return texture(height_tex, (xz - hb.xy) / hb.zw).r; }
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
	float life = mix(life0, life1, h2);
	float age = h3 * life1;
	// 开场就是「已经飘了一阵」的状态（原作同样处理）
	TRANSFORM[3].xyz = e.xyz + vec3(base.x * age + (h4 - .5) * .6, -h2 * .3, base.z * age + (h3 - .5) * .6);
	VELOCITY = vec3((h4 - .5) * .04, -.01, (h1 - .5) * .04);
	CUSTOM = vec4(age, life, hash12(vec2(float(INDEX), 21.)), 0.);
}
void process() {
	float dt = DELTA;
	float t = sp_time;
	vec3 p = TRANSFORM[3].xyz;
	CUSTOM.x += dt;
	if (CUSTOM.x >= CUSTOM.y) {
		// 到期：从一个已成熟的菌菇下方重生；还没成熟就继续等待
		vec2 uv = vec2(float(INDEX) * .0137, fract(t * .71));
		vec4 e = emitter(hash12(uv * 913.));
		if (sp_grow_t < e.w) {
			CUSTOM.x = CUSTOM.y;
			VELOCITY = vec3(0.);
			TRANSFORM[3].xyz = vec3(0., -100., 0.);
		} else {
			vec3 j = (vec3(hash12(uv * 17.3), hash12(uv * 5.9), hash12(uv * 29.1)) - .5) * vec3(.05, .01, .05);
			TRANSFORM[3].xyz = e.xyz + j;
			float h = hash12(uv * 731.);
			VELOCITY = vec3((hash12(uv) - .5) * .04, -.015 - h * .02, (hash12(uv * 3.1) - .5) * .04);
			CUSTOM.x = 0.;
			CUSTOM.y = mix(life0, life1, h);
		}
	} else {
		vec3 U = base + vortex * vec3(sin(p.z * .7 + t * .13), .25 * sin(p.x * 1.3 + t * .2), -sin(p.x * .7 - t * .11))
			+ noise_k * curl3(p * 1.4 + vec3(0., t * .03, t * .05));
		float sp = length(U);
		if (sp > max_speed) U *= max_speed / sp;
		float k = 1. - exp(-dt / tau);
		VELOCITY += (U - VELOCITY) * k;
		VELOCITY.y -= settle * k;
		p += VELOCITY * dt;
		if (p.y < ground(p.xz) + .002) CUSTOM.x = CUSTOM.y;  // 落地回收
		TRANSFORM[3].xyz = p;
	}
}
