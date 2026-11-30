// 移植自磁暴之域 env.js：程序化影棚 HDR。反射与环境光（AT_CUBEMAP_PASS）里有银白柔光箱、头顶细长光带、地平线长条柔光、低位暖金光带；
// 背景只显示暗色渐变 —— 光源只出现在反射里（A04 黑银灰为主，暖金只作点缀），和原作一致。
shader_type sky;
uniform float studio = 1.0;
uniform float warm = 1.0;
uniform float cool = 1.0;
float soft_rect(vec3 d, vec3 c, vec3 u, vec3 v, vec2 size, float soft) {
	float k = dot(d, c); if (k <= 0.) return 0.;
	vec3 p = d / k - c; vec2 q = abs(vec2(dot(p, u), dot(p, v))) / size;
	return (1. - smoothstep(1. - soft, 1., q.x)) * (1. - smoothstep(1. - soft, 1., q.y));
}
vec3 studio_env(vec3 d, float lights) {
	vec3 c = mix(vec3(.004, .006, .01), vec3(.03, .045, .07), smoothstep(-.3, .4, d.y));
	c += vec3(.02, .035, .06) * pow(1. - abs(d.y), 6.) * cool;
	c += vec3(.05, .055, .065) * pow(max(dot(d, normalize(vec3(-.45, .25, .5))), 0.), 3.) * (1. - lights);
	vec3 a = normalize(vec3(-.45, .75, .5));
	c += vec3(1.) * 9. * soft_rect(d, a, normalize(cross(a, vec3(0., 1., 0.))), normalize(cross(cross(a, vec3(0., 1., 0.)), a)), vec2(.55, .32), .35) * lights * studio;
	vec3 b = normalize(vec3(.1, 1., -.25));
	c += vec3(.9, .95, 1.) * 5. * soft_rect(d, b, vec3(1., 0., 0.), normalize(cross(vec3(1., 0., 0.), b)), vec2(1.6, .045), .5) * lights * studio;
	vec3 hb = normalize(vec3(-.1, .07, -1.));
	c += vec3(.85, .9, 1.) * 2.6 * soft_rect(d, hb, vec3(1., 0., 0.), normalize(cross(vec3(1., 0., 0.), hb)), vec2(1.5, .05), .7) * lights * studio;
	vec3 w = normalize(vec3(.75, .12, -.65));
	c += vec3(1., .62, .25) * 4.5 * soft_rect(d, w, normalize(cross(w, vec3(0., 1., 0.))), vec3(0., 1., 0.), vec2(.9, .06), .5) * lights * warm;
	return c;
}
void sky() {
	COLOR = studio_env(EYEDIR, AT_CUBEMAP_PASS ? 1.0 : 0.0);
}
