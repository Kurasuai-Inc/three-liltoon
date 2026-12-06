import { describe, expect, it } from "vitest";
import { LilToonMaterial } from "../../src/material/LilToonMaterial.js";
import { syncPassMaterial } from "../../src/renderer/syncPassMaterial.js";
import {
	LIL_TOON_DITHER_THRESHOLDS,
	withOutputTransform,
} from "../../src/renderer/outputTransform.js";

const DISCARD = ">= uLilToonDitherFade) discard;";

describe("dither fade (Kurasuai fork)", () => {
	it("defaults to 1 with the program that has no dither code", () => {
		const material = new LilToonMaterial();
		expect(material.ditherFade).toBe(1);
		expect(material.fragmentShader).not.toContain("uLilToonDitherFade");
		expect(material.fragmentShader).not.toContain("lilToonDitherThreshold");
	});

	it("switches to the dither variant below 1 and back to the identical program at 1", () => {
		for (const renderMode of ["opaque", "cutout", "transparent"] as const) {
			const material = new LilToonMaterial({ renderMode });
			const plain = material.fragmentShader;
			const version = material.version;
			material.ditherFade = 0.5;
			expect(material.fragmentShader).toContain(DISCARD);
			expect(material.uniforms.uLilToonDitherFade!.value).toBe(0.5);
			expect(material.version).toBeGreaterThan(version);
			material.ditherFade = 0.25;
			expect(material.uniforms.uLilToonDitherFade!.value).toBe(0.25);
			material.ditherFade = 1;
			expect(material.fragmentShader).toBe(plain);
		}
	});

	it("without the variant, the output boundary is the text it was before the fade existed", () => {
		const source =
			"#version 300 es\nstruct type_Globals { float x; };\nvoid main() { }\n";
		for (const cutout of [false, true]) {
			const plain = withOutputTransform(source, cutout);
			expect(withOutputTransform(source, cutout, false)).toBe(plain);
			expect(plain).not.toContain("uLilToonDitherFade");
			const faded = withOutputTransform(source, cutout, true);
			const main = faded.slice(faded.lastIndexOf("void main()"));
			expect(main.indexOf(DISCARD)).toBeGreaterThan(0);
			expect(main.indexOf(DISCARD)).toBeLessThan(
				main.indexOf("lilToonFragmentMain();"),
			);
			// Removing exactly the dither text gives the plain boundary back.
			expect(
				faded
					.replace(/\nuniform float uLilToonDitherFade;[\s\S]*?\n}\n/, "")
					.replace(/ {4}if \(lilToonDitherThreshold[^\n]*\n/, ""),
			).toBe(plain);
		}
	});

	it("never discards at 1 and always at 0, for all 16 thresholds", () => {
		// The shader discards where threshold / 16 >= fade.
		expect([...LIL_TOON_DITHER_THRESHOLDS].sort((a, b) => a - b)).toEqual(
			Array.from({ length: 16 }, (_, i) => i),
		);
		const discarded = (fade: number) =>
			LIL_TOON_DITHER_THRESHOLDS.filter((t) => t / 16 >= fade).length;
		expect(discarded(1)).toBe(0);
		expect(discarded(0)).toBe(16);
		for (let k = 0; k <= 16; k++) expect(16 - discarded(k / 16)).toBe(k);
	});

	it("rejects values outside 0 to 1", () => {
		const material = new LilToonMaterial();
		for (const value of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY])
			expect(() => {
				material.ditherFade = value;
			}).toThrow(RangeError);
		expect(material.ditherFade).toBe(1);
	});

	it("keeps the value and the variant when the program is rebuilt", () => {
		const material = new LilToonMaterial({ renderMode: "opaque" });
		material.ditherFade = 0.5;
		material.setPassSelection("cutout", "normal");
		expect(material.uniforms.uLilToonDitherFade!.value).toBe(0.5);
		expect(material.fragmentShader).toContain(DISCARD);
		material.ditherFade = 1;
		expect(material.fragmentShader).not.toContain("uLilToonDitherFade");
	});

	it("keeps the dither variant at 1 while asked to, for compiling it ahead of a fade", () => {
		const material = new LilToonMaterial({ renderMode: "opaque" });
		const plain = material.fragmentShader;
		material.keepDitherVariant = true;
		expect(material.ditherFade).toBe(1);
		expect(material.fragmentShader).toContain(DISCARD);
		material.ditherFade = 0.5;
		material.ditherFade = 1;
		expect(material.fragmentShader).toContain(DISCARD);
		material.keepDitherVariant = false;
		expect(material.fragmentShader).toBe(plain);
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
		expect(target.fragmentShader).toContain(DISCARD);
		source.ditherFade = 1;
		source.keepDitherVariant = true;
		syncPassMaterial(source, target);
		expect(target.keepDitherVariant).toBe(true);
		expect(target.fragmentShader).toContain(DISCARD);
	});
});
