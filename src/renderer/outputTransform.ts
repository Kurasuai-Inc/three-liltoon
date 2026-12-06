import {
	ACESFilmicToneMapping,
	AgXToneMapping,
	CineonToneMapping,
	CustomToneMapping,
	LinearToneMapping,
	NeutralToneMapping,
	NoToneMapping,
	ReinhardToneMapping,
	ShaderChunk,
	SRGBColorSpace,
	type IUniform,
	type Material,
	type WebGLRenderer,
} from "three";

const toneFunctions = [
	[LinearToneMapping, "LinearToneMapping"],
	[ReinhardToneMapping, "ReinhardToneMapping"],
	[CineonToneMapping, "CineonToneMapping"],
	[ACESFilmicToneMapping, "ACESFilmicToneMapping"],
	[AgXToneMapping, "AgXToneMapping"],
	[NeutralToneMapping, "NeutralToneMapping"],
	[CustomToneMapping, "CustomToneMapping"],
] as const;

/**
 * 4x4 ordered (Bayer) thresholds in sixteenths, 0/16 to 15/16: a fade value f keeps the screen
 * pixels whose threshold is below f, so f = 0.5 keeps 8 of every 16 and f = 0 keeps none.
 */
export const LIL_TOON_DITHER_THRESHOLDS = [
	0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5,
] as const;
const LIL_TOON_DITHER_HELPERS = `
uniform float uLilToonDitherFade;
float lilToonDitherThreshold(vec2 fragCoord) {
    ivec2 p = ivec2(mod(floor(fragCoord), 4.0));
    int bayer[16] = int[16](${LIL_TOON_DITHER_THRESHOLDS.join(", ")});
    return float(bayer[p.x + p.y * 4]) / 16.0;
}
`;
const LIL_TOON_DITHER_DISCARD =
	"    if (lilToonDitherThreshold(gl_FragCoord.xy) >= uLilToonDitherFade) discard;\n";

export function outputUniforms(): Record<string, IUniform> {
	return {
		uLilToonOutputSrgb: { value: 0 },
		uLilToonToneMapping: { value: NoToneMapping },
		toneMappingExposure: { value: 1 },
		uLilToonPremultipliedOutput: { value: 0 },
		uLilToonDitherFade: { value: 1 },
	};
}

/**
 * Raw shaders need an explicit output boundary. Reuse the installed Three peer's curves.
 * Kurasuai fork: with `ditherFade` the boundary also carries the dither fade
 * (`uLilToonDitherFade`, see `LilToonMaterial.ditherFade`), because every pass of every mode
 * (surface, outline, transparent pre-pass, fur) goes through it. Without it the text is
 * exactly the boundary without the fade: a material that is not fading runs the same program
 * as before, pixel for pixel (any added code changed the compiled output of an opaque
 * material by up to 3/255 on the 4090, 2026-12-06).
 * Kurasuai fork: `forceOpaqueAlpha` (cutout) writes alpha 1 for every fragment that passed
 * the alpha test, before any early return: glTF MASK semantics, and cutout stays opaque on
 * a transparent WebGL canvas.
 */
export function withOutputTransform(
	source: string,
	forceOpaqueAlpha = false,
	ditherFade = false,
): string {
	const globals = source.indexOf("struct type_Globals");
	if (globals < 0 || !source.includes("void main()"))
		throw new Error(
			"[three-liltoon] Missing fragment output integration point.",
		);
	const helpers = `
uniform uint uLilToonOutputSrgb;
uniform int uLilToonToneMapping;
uniform uint uLilToonPremultipliedOutput;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
vec3 lilToonToneMap(vec3 color) {
${toneFunctions.map(([mode, fn]) => `    if (uLilToonToneMapping == ${mode}) return ${fn}(color);`).join("\n")}
    return color;
}
`;
	// Resolve the exported chunks here to keep this boundary independent of shader
	// specialization and to use the consumer's Three implementation, not a copied curve.
	const prefix = helpers
		.replace(
			"#include <tonemapping_pars_fragment>",
			ShaderChunk.tonemapping_pars_fragment,
		)
		.replace(
			"#include <colorspace_pars_fragment>",
			ShaderChunk.colorspace_pars_fragment,
		);
	return (
		(
			source.slice(0, globals) +
			prefix +
			(ditherFade ? LIL_TOON_DITHER_HELPERS : "") +
			source.slice(globals)
		).replace(
			"void main()",
			"void lilToonFragmentMain()",
		) +
		`
void main() {
${ditherFade ? LIL_TOON_DITHER_DISCARD : ""}    lilToonFragmentMain();
${forceOpaqueAlpha ? "    out_var_SV_Target.a = 1.0;\n" : ""}    if (uLilToonToneMapping == ${NoToneMapping} && uLilToonOutputSrgb == 0u) return;
    vec3 color = out_var_SV_Target.rgb;
    float alpha = out_var_SV_Target.a;
    // Ordinary lilToon transparency already premultiplies in its upstream shader.
    // Transform straight RGB, then restore the blend representation exactly once.
    bool premultiplied = uLilToonPremultipliedOutput != 0u && alpha > 0.0;
    if (premultiplied) color /= alpha;
    color = lilToonToneMap(color);
    if (uLilToonOutputSrgb != 0u) color = sRGBTransferOETF(vec4(color, alpha)).rgb;
    if (premultiplied) color *= alpha;
    out_var_SV_Target.rgb = color;
}
`
	);
}

export function updateOutputTransform(
	material: Material & { uniforms: Record<string, IUniform> },
	renderer: WebGLRenderer,
	premultiplied: boolean,
): void {
	const target = renderer.getRenderTarget();
	const display =
		target === null ||
		("isXRRenderTarget" in target && target.isXRRenderTarget === true);
	// Match Three's ordinary render-target contract: linear output, including
	// sRGB texture attachments where the framebuffer performs the storage encoding.
	material.uniforms.uLilToonOutputSrgb!.value = Number(
		display &&
			(target?.texture.colorSpace ?? renderer.outputColorSpace) ===
				SRGBColorSpace,
	);
	material.uniforms.uLilToonToneMapping!.value =
		display && material.toneMapped
			? (renderer.toneMapping ?? NoToneMapping)
			: NoToneMapping;
	material.uniforms.toneMappingExposure!.value =
		renderer.toneMappingExposure ?? 1;
	material.uniforms.uLilToonPremultipliedOutput!.value = Number(premultiplied);
}
