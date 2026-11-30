// 移植自磁暴之域 silverMaterial / blackDropMaterial / flakeMaterial：银液（导体）、黑液滴（介电体）、钛灰薄片（细划痕）
shader_type spatial;
#include "res://shaders/ferro/field.gdshaderinc"
uniform int kind = 0;   // 0 银液 1 黑液滴 2 金属薄片
uniform float rough = 0.12;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.)).xyz; }
void fragment() {
	if (kind == 0) {
		ALBEDO = srgb(vec3(.86, .87, .9)); METALLIC = 1.; ROUGHNESS = rough + .05 * vnoise3(wp * 2.);
	} else if (kind == 1) {
		ALBEDO = srgb(vec3(.012, .013, .016)); METALLIC = 0.; ROUGHNESS = .08;
	} else {
		ALBEDO = srgb(vec3(.3, .31, .33)) * (.85 + .3 * vnoise3(wp * 6.)); METALLIC = .92; ROUGHNESS = .26 + .24 * vnoise3(wp * vec3(40., 3., 40.));
	}
}
