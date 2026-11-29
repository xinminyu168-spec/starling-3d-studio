// 移植自碎域的程序化星云天空（青→紫→品红星云、主体光晕、斜向星带、星点）
#include "res://shaders/shattered/common.gdshaderinc"
uniform vec3 sub_dir = vec3(0.0, 0.18, -0.98);
void sky() {
	vec3 d = normalize(EYEDIR);
	float n = fbm(d * 2.4 + vec3(0., 0., XK_T * .004));
	vec3 c = mix(vec3(.004, .008, .022), vec3(.01, .03, .08), smoothstep(.3, .5, n));
	c = mix(c, vec3(.02, .42, .62), smoothstep(.52, .66, n));
	c = mix(c, vec3(.42, .12, 1.), smoothstep(.64, .74, n));
	c = mix(c, vec3(1., .18, .62), smoothstep(.74, .86, n));
	float halo = pow(clamp((dot(d, normalize(sub_dir + vec3(0., -.06, 0.))) - .55) / .45, 0., 1.), 2.2);
	float band = exp(-28. * pow(dot(d, normalize(vec3(.85, -.5, .12))), 2.));
	c *= .08 + .95 * (halo + .5 * band);
	vec3 g = floor(d * 320.);
	float r = h31(g);
	vec3 f = fract(d * 320.) - .5;
	float star = step(.985, r) * smoothstep(.22, .0, length(f)) * (.6 + .8 * h31(g + 7.));
	c += vec3(star) * (1.2 + .6 * sin(XK_T * 2. + r * 40.));
	c += vec3(.02, .05, .12) * smoothstep(.2, -.05, d.y);
	COLOR = c;
}
