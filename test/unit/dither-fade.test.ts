import { describe, expect, it } from "vitest";
import { LilToonMaterial } from "../../src/material/LilToonMaterial.js";
import { syncPassMaterial } from "../../src/renderer/syncPassMaterial.js";
import { withOutputTransform } from "../../src/renderer/outputTransform.js";

describe("dither fade (Kurasuai fork)", () => {
	it("defaults to 1 and writes the uniform", () => {
		const material = new LilToonMaterial();
		expect(material.ditherFade).toBe(1);
		expect(material.uniforms.uLilToonDitherFade!.value).toBe(1);
		material.ditherFade = 0.25;
		expect(material.uniforms.uLilToonDitherFade!.value).toBe(0.25);
	});

	it("rejects values outside 0 to 1", () => {
		const material = new LilToonMaterial();
		for (const value of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY])
			expect(() => {
				material.ditherFade = value;
			}).toThrow(RangeError);
		expect(material.ditherFade).toBe(1);
	});

	it("keeps the value when the program is rebuilt", () => {
		const material = new LilToonMaterial({ renderMode: "opaque" });
		material.ditherFade = 0.5;
		material.setPassSelection("cutout", "normal");
		expect(material.uniforms.uLilToonDitherFade!.value).toBe(0.5);
		expect(material.ditherFade).toBe(0.5);
	});

	it("is copied to pass materials", () => {
		const source = new LilToonMaterial({
			renderMode: "transparent",
			transparencyMode: "two-pass",
		});
		const target = new LilToonMaterial({
			renderMode: "transparent",
			transparencyMode: "two-pass",
			pass: "transparent-pre",
			properties: source.lilToonProperties,
		});
		source.ditherFade = 0.75;
		syncPassMaterial(source, target);
		expect(target.ditherFade).toBe(0.75);
		expect(target.uniforms.uLilToonDitherFade!.value).toBe(0.75);
	});

	it("discards before the lilToon fragment main and only below 1", () => {
		const shader = withOutputTransform(
			"#version 300 es\nstruct type_Globals { float x; };\nvoid main() { }\n",
		);
		const main = shader.slice(shader.lastIndexOf("void main()"));
		const discard = main.indexOf("uLilToonDitherFade < 1.0");
		expect(discard).toBeGreaterThan(0);
		expect(discard).toBeLessThan(main.indexOf("lilToonFragmentMain();"));
		expect(shader).toContain("uniform float uLilToonDitherFade;");
	});
});
