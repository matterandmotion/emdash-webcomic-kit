import { describe, expect, it } from "vitest";
import { FINGERPRINT, fingerprint } from "../src/admin/fingerprint.js";
import { previewUrl, readPages, toImageValue } from "../src/admin/media.js";
import { planSegments, segmentFilename } from "../src/admin/segments.js";
import { stringOption } from "../src/admin/types.js";

describe("tall strip segments", () => {
	it("leaves images up to the limit whole", () => {
		expect(planSegments(4000)).toEqual([{ y: 0, height: 4000 }]);
		expect(planSegments(1200)).toEqual([{ y: 0, height: 1200 }]);
		expect(planSegments(0)).toEqual([]);
	});

	it("splits taller images into equal segments of at most 4000 px", () => {
		expect(planSegments(6000)).toEqual([
			{ y: 0, height: 3000 },
			{ y: 3000, height: 3000 },
		]);
		const odd = planSegments(10_001);
		expect(odd).toHaveLength(3);
		expect(odd.map((s) => s.height)).toEqual([3333, 3333, 3335]);
		expect(odd.every((s) => s.height <= 4000)).toBe(true);
		expect(odd.reduce((sum, s) => sum + s.height, 0)).toBe(10_001);
		expect(odd[2]?.y).toBe(6666);
	});

	it("names segments after the original file", () => {
		expect(segmentFilename("ep-12.png", 1, 3)).toBe("ep-12-2-of-3.png");
		expect(segmentFilename("strip", 0, 2)).toBe("strip-1-of-2");
	});
});

describe("image values", () => {
	it("matches EmDash's image field value for local uploads", () => {
		expect(
			toImageValue({
				id: "01M",
				filename: "p1.png",
				mimeType: "image/png",
				url: "/_emdash/api/media/file/01M.png",
				storageKey: "01M.png",
				width: 800,
				height: 1200,
				blurhash: "LKO2",
			}),
		).toEqual({
			id: "01M",
			provider: "local",
			alt: "",
			filename: "p1.png",
			mimeType: "image/png",
			meta: { storageKey: "01M.png" },
			width: 800,
			height: 1200,
			blurhash: "LKO2",
		});
	});

	it("keeps provider URLs for external media", () => {
		const value = toImageValue({
			id: "x",
			filename: "a.jpg",
			mimeType: "image/jpeg",
			url: "https://images.example/a.jpg",
			provider: "cloudflare-images",
		});
		expect(value.previewUrl).toBe("https://images.example/a.jpg");
		expect(previewUrl(value)).toBe("https://images.example/a.jpg");
	});

	it("builds admin thumbnails and reads stored pages", () => {
		expect(previewUrl({ id: "01M", meta: { storageKey: "01M.png" } })).toBe(
			"/_emdash/api/media/file/01M.png",
		);
		expect(previewUrl(null)).toBeUndefined();
		expect(
			readPages([
				{ image: { id: "1" }, alt: "A", transcript: 3 },
				null,
				"junk",
				{ hovertext: "h" },
			]),
		).toEqual([
			{ image: { id: "1" }, alt: "A", transcript: "", hovertext: "" },
			{ image: null, alt: "", transcript: "", hovertext: "h" },
		]);
		expect(readPages(undefined)).toEqual([]);
		const hash = `sha1:${"a".repeat(40)}`;
		expect(
			readPages([
				{ image: null, sourceHash: hash },
				{ image: null, sourceHash: "md5:x" },
			]).map((page) => page.sourceHash),
		).toEqual([hash, undefined]);
	});

	it("fingerprints files like EmDash's media library", async () => {
		expect(await fingerprint(new Blob(["abc"]))).toBe(
			"sha1:a9993e364706816aba3e25717850c26c9cd0d89d",
		);
		expect(FINGERPRINT.test(await fingerprint(new Blob([])))).toBe(true);
	});

	it("reads widget options", () => {
		expect(stringOption({ collection: "issues" }, "collection")).toBe("issues");
		expect(stringOption([{ value: "a", label: "A" }], "collection")).toBeUndefined();
		expect(stringOption(undefined, "collection")).toBeUndefined();
	});
});
