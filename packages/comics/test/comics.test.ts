import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { comics, createPlugin, PLUGIN_ID, VERSION, withTranscript } from "../src/index.js";
import { isAnimatedImage, originalMediaUrl } from "../src/media.js";
import { MAX_TRANSCRIPT_LENGTH, transcriptText } from "../src/transcripts.js";

describe("transcripts", () => {
	it("joins page transcripts in order", () => {
		expect(
			transcriptText([
				{ transcript: " Panel one.\nHello! " },
				{ alt: "no transcript" },
				{ transcript: "" },
				{ transcript: "Panel two." },
				null,
			]),
		).toBe("Panel one.\nHello!\n\nPanel two.");
		expect(transcriptText(undefined)).toBe("");
		expect(transcriptText([{ transcript: "x".repeat(MAX_TRANSCRIPT_LENGTH + 10) }])).toHaveLength(
			MAX_TRANSCRIPT_LENGTH,
		);
	});

	it("copies transcripts only when the pages are saved", () => {
		const fields = { pagesField: "pages", transcriptField: "transcript_text" };
		expect(withTranscript({ title: "Only a title" }, fields)).toBeUndefined();
		expect(withTranscript({ pages: [{ transcript: "Hi" }] }, fields)).toEqual({
			pages: [{ transcript: "Hi" }],
			transcript_text: "Hi",
		});
		expect(
			withTranscript({ pages: [{ transcript: "Hi" }], transcript_text: "Hi" }, fields),
		).toBeUndefined();
		expect(withTranscript({ pages: [], transcript_text: "stale" }, fields)).toMatchObject({
			transcript_text: "",
		});
	});
});

describe("media", () => {
	it("detects GIFs by MIME type, then name", () => {
		expect(isAnimatedImage({ id: "1", mimeType: "image/gif" })).toBe(true);
		expect(isAnimatedImage({ id: "1", mimeType: "image/webp", filename: "a.gif" })).toBe(false);
		expect(isAnimatedImage({ id: "1", filename: "Dance.GIF" })).toBe(true);
		expect(isAnimatedImage("https://cdn.example.com/a.gif?v=2")).toBe(true);
		expect(isAnimatedImage({ id: "1", src: "/a.png" })).toBe(false);
		expect(isAnimatedImage(null)).toBe(false);
	});

	it("builds original URLs like EmDash's image component", () => {
		const resolve = (key: string) => `https://media.example.com/${key}`;
		const stored = { id: "01M", meta: { storageKey: "01M.gif" } };
		expect(originalMediaUrl(stored)).toBe("/_emdash/api/media/file/01M.gif");
		expect(originalMediaUrl(stored, resolve)).toBe("https://media.example.com/01M.gif");
		expect(originalMediaUrl({ id: "01M", src: "/_emdash/api/media/file/k.gif" }, resolve)).toBe(
			"https://media.example.com/k.gif",
		);
		expect(originalMediaUrl({ id: "01M", src: "https://elsewhere.example/a.gif" }, resolve)).toBe(
			"https://elsewhere.example/a.gif",
		);
		expect(originalMediaUrl({ id: "01M" })).toBe("/_emdash/api/media/file/01M");
		expect(originalMediaUrl({ id: "x", meta: { storageKey: "../etc" } })).toBe(
			"/_emdash/api/media/file/x",
		);
	});
});

describe("plugin", () => {
	it("describes itself as a native plugin with block renderers", () => {
		expect(comics({ collection: "strips" })).toMatchObject({
			id: PLUGIN_ID,
			format: "native",
			entrypoint: "@matterandmotion/emdash-comics",
			componentsEntry: "@matterandmotion/emdash-comics/blocks",
			options: { collection: "strips" },
		});
		const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
		expect(VERSION).toBe(pkg.version);
	});

	it("registers the transcript hook and both blocks", async () => {
		const plugin = createPlugin({ collection: "strips" });
		expect(plugin.admin.portableTextBlocks?.map((block) => block.type)).toEqual([
			"comic-embed",
			"character-card",
		]);
		const hook = plugin.hooks["content:beforeSave"] as unknown as {
			handler: (event: unknown, ctx: unknown) => Promise<unknown>;
		};
		const save = (collection: string) =>
			hook.handler({ collection, isNew: true, content: { pages: [{ transcript: "Hi" }] } }, {});
		expect(await save("strips")).toMatchObject({ transcript_text: "Hi" });
		expect(await save("posts")).toBeUndefined();
	});
});
