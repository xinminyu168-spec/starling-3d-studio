// 原样移植风蚀之境收尾通道：+8% 饱和度、暗角 0.32、胶片颗粒 0.035（在色调映射之后的显示空间）
shader_type canvas_item;
uniform sampler2D screen : hint_screen_texture, filter_linear;
uniform float grain = 0.035;
uniform float vig = 0.32;
float h(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void fragment() {
	vec4 c = texture(screen, SCREEN_UV);
	float l = dot(c.rgb, vec3(.2126, .7152, .0722));
	c.rgb = mix(vec3(l), c.rgb, 1.08);
	float aspect = SCREEN_PIXEL_SIZE.y / SCREEN_PIXEL_SIZE.x;
	vec2 d = (SCREEN_UV - .5) * vec2(aspect, 1.);
	c.rgb *= mix(1. - vig, 1., 1. - smoothstep(.35, 1.05, length(d)));
	c.rgb += (h(SCREEN_UV * 1789. + fract(TIME) * 91.) - .5) * grain * (1.2 - l);
	COLOR = c;
}
