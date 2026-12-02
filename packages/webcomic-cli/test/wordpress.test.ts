import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	decodeEntities,
	detectSource,
	htmlToText,
	imagesInHtml,
	planWordPress,
	slugify,
	wpDateToIso,
} from "../src/import/wordpress.js";
import { parseWxr, readWxrFile } from "../src/import/wxr.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

describe("reading a WordPress export", () => {
	it("keeps items, meta, terms, term meta and comments", async () => {
		const wxr = await readWxrFile(fixture("comic-easel.xml"));
		expect(wxr.title).toBe("Moonlight Diner");
		expect(wxr.baseSiteUrl).toBe("https://old.example");
		const comic = wxr.items.find((item) => item.id === 11);
		expect(comic).toMatchObject({
			title: "Open Late",
			postType: "comic",
			status: "publish",
			postName: "open-late",
			postDateGmt: "2019-03-01 14:00:00",
			link: "https://old.example/comic/open-late/",
		});
		expect(comic?.meta.get("_thumbnail_id")).toBe("101");
		expect(comic?.terms).toContainEqual({
			taxonomy: "chapters",
			slug: "the-night-shift",
			name: "The Night Shift",
		});
		expect(comic?.comments.map((c) => [c.id, c.parent, c.approved, c.type])).toEqual([
			[501, 0, "1", "comment"],
			[502, 501, "1", ""],
			[503, 502, "0", "comment"],
			[504, 0, "1", "pingback"],
			[505, 0, "spam", "comment"],
		]);
		const attachment = wxr.items.find((item) => item.id === 104);
		expect(attachment).toMatchObject({ parent: 13, menuOrder: 1, postType: "attachment" });
		expect(wxr.terms.find((term) => term.slug === "the-night-shift")?.parent).toBe("book-one");
		expect(wxr.terms.find((term) => term.slug === "funny")?.taxonomy).toBe("post_tag");

		const toocheke = await readWxrFile(fixture("toocheke.xml"));
		expect(toocheke.title).toBe("Ink & Orbit Studio");
		expect(toocheke.terms.find((term) => term.slug === "launch")?.meta.get("chapter-order")).toBe(
			"2",
		);
	});

	it("rejects something that isn't an export", () => {
		expect(() => parseWxr("<html><body>Hello</body></html>")).toThrow(
			/doesn't look like a WordPress export/,
		);
		expect(() => parseWxr("not xml at all <")).toThrow();
	});
});

describe("helpers", () => {
	it("make slugs, dates and text the way WordPress content needs", () => {
		expect(slugify("Ink & Orbit Studio")).toBe("ink-orbit-studio");
		expect(slugify("Café Noir’s Comic")).toBe("cafe-noirs-comic");
		expect(wpDateToIso("2019-03-01 14:00:00")).toBe("2019-03-01T14:00:00.000Z");
		expect(wpDateToIso("0000-00-00 00:00:00")).toBe("");
		expect(decodeEntities("Coffee&#039;s on &amp; hot&hellip; &#x1F600;")).toBe(
			"Coffee's on & hot… 😀",
		);
		expect(htmlToText("ROSA: Open late.<br />PIP: <em>Again?</em>")).toBe(
			"ROSA: Open late.\nPIP: Again?",
		);
		expect(
			imagesInHtml("<p><img src=\"a.png\" alt=\"A &amp; B\"><img alt='x' src='b.png' /></p>"),
		).toEqual([
			{ src: "a.png", alt: "A & B" },
			{ src: "b.png", alt: "x" },
		]);
	});
});

describe("planning a Comic Easel import", () => {
	it("finds the source and puts the comics in one series named after the site", async () => {
		const wxr = await readWxrFile(fixture("comic-easel.xml"));
		expect(detectSource(wxr)).toBe("comic-easel");
		const plan = planWordPress(wxr);
		expect(plan.sourceName).toBe("Comic Easel");
		expect(plan.series).toEqual([
			{ slug: "moonlight-diner", title: "Moonlight Diner", description: "" },
		]);
		expect(
			plan.comics.map((comic) => [comic.title, comic.number, comic.status, comic.chapter]),
		).toEqual([
			["Open Late", 1, "published", "the-night-shift"],
			["Regulars", 2, "published", "the-night-shift"],
			["Rush Hour", 3, "published", "closing-time"],
			["Unfinished", 4, "draft", undefined],
			["Last Call", 5, "scheduled", "closing-time"],
		]);
		expect(plan.warnings).toEqual([
			"1 comic skipped: no image found.",
			"1 comic skipped: trash status.",
		]);
	});

	it("uses the featured image, or the gallery in menu order", async () => {
		const plan = planWordPress(await readWxrFile(fixture("comic-easel.xml")));
		const byTitle = new Map(plan.comics.map((comic) => [comic.title, comic]));
		expect(byTitle.get("Open Late")?.pages).toEqual([
			{
				url: "https://old.example/wp-content/uploads/2019/03/page-001.png",
				alt: "Rosa unlocks the diner door at midnight.",
			},
		]);
		expect(byTitle.get("Rush Hour")?.pages.map((page) => page.url.split("/").at(-1))).toEqual([
			"rush-b.png",
			"rush-a.png",
		]);
		// The featured image is the comic itself, so it's not also the thumbnail.
		expect(byTitle.get("Open Late")?.thumbnail).toBeUndefined();
		expect(byTitle.get("Open Late")?.notes).toBe("<p>The first page! Thanks for reading.</p>");
	});

	it("brings hover text, transcripts, terms, content warnings, comments and old addresses", async () => {
		const plan = planWordPress(await readWxrFile(fixture("comic-easel.xml")));
		const open = plan.comics[0];
		expect(open).toMatchObject({
			slug: "open-late",
			series: "moonlight-diner",
			date: "2019-03-01T14:00:00.000Z",
			hovertext: "Coffee's on",
			transcript: "ROSA: Open late.\nPIP: Again?",
			legacyUrl: "/comic/open-late/",
			legacyQueries: ["p=11", "comic=open-late"],
		});
		expect(open?.terms).toEqual([
			{ taxonomy: "characters", slug: "rosa", label: "Rosa" },
			{ taxonomy: "locations", slug: "the-diner", label: "The Diner" },
			{ taxonomy: "comic_tags", slug: "funny", label: "Funny" },
		]);
		expect(open?.comments.map((c) => [c.id, c.parent, c.status, c.author])).toEqual([
			["501", undefined, "approved", "Reader One"],
			["502", "501", "approved", "The Artist"],
			["503", "502", "pending", "Reader Two"],
		]);
		expect(plan.comics[1]?.terms).toContainEqual({
			taxonomy: "content_warnings",
			slug: "mild-peril",
			label: "Mild peril",
		});
		expect(plan.comics[1]?.terms).toContainEqual({
			taxonomy: "characters",
			slug: "pip",
			label: "Pip & Co",
		});
		const lastCall = plan.comics.find((comic) => comic.slug === "last-call");
		expect(lastCall?.legacyUrl).toBeUndefined();
		expect(plan.comics.find((comic) => comic.status === "draft")?.slug).toBe("unfinished");
	});

	it("numbers nested chapters by their first comic and keeps the book as the part", async () => {
		const plan = planWordPress(await readWxrFile(fixture("comic-easel.xml")));
		expect(plan.chapters).toEqual([
			{
				slug: "the-night-shift",
				series: "moonlight-diner",
				title: "The Night Shift",
				number: 1,
				part: "Book One",
			},
			{
				slug: "closing-time",
				series: "moonlight-diner",
				title: "Closing Time",
				number: 2,
				part: "Book One",
			},
		]);
	});

	it("takes the series from the options, and can leave comments out", async () => {
		const plan = planWordPress(await readWxrFile(fixture("comic-easel.xml")), {
			series: "diner",
			seriesTitle: "The Diner",
			skipComments: true,
		});
		expect(plan.series).toEqual([{ slug: "diner", title: "The Diner", description: "" }]);
		expect(
			plan.comics.every((comic) => comic.series === "diner" && comic.comments.length === 0),
		).toBe(true);
	});
});

describe("planning a Toocheke import", () => {
	it("reads series posts, images in the content and the blog text from meta", async () => {
		const wxr = await readWxrFile(fixture("toocheke.xml"));
		expect(detectSource(wxr)).toBe("toocheke");
		const plan = planWordPress(wxr);
		expect(plan.series.map((series) => [series.slug, series.title])).toEqual([
			["star-patrol", "Star Patrol"],
			["ink-orbit-studio", "Ink & Orbit Studio"],
		]);
		expect(plan.series[0]?.cover?.url).toBe(
			"https://studio.example/wp-content/uploads/2021/01/cover.png",
		);
		const liftoff = plan.comics[0];
		expect(liftoff).toMatchObject({
			slug: "liftoff",
			series: "star-patrol",
			number: 1,
			notes: "<p>We have <strong>liftoff</strong>.</p>",
			hovertext: "3, 2, 1…",
			buyPrintUrl: "https://shop.example/liftoff",
		});
		// A resized copy is traced back to its original upload and its alt text.
		expect(liftoff?.pages).toEqual([
			{
				url: "https://studio.example/wp-content/uploads/2021/02/sp-1.png",
				alt: "Vega at the helm",
			},
			{
				url: "https://studio.example/wp-content/uploads/2021/02/sp-2.png",
				alt: "The ship clears the dock",
			},
		]);
		expect(liftoff?.terms).toEqual([
			{ taxonomy: "characters", slug: "captain-vega", label: "Captain Vega" },
			{ taxonomy: "comic_tags", slug: "space", label: "Space" },
		]);
		expect(plan.comics[1]?.pages[0]?.url).toBe("/wp-content/uploads/2021/01/prologue.png");
		expect(plan.comics[2]).toMatchObject({
			slug: "a-one-off",
			series: "ink-orbit-studio",
			number: 1,
		});
	});

	it("orders chapters by Toocheke's chapter order", async () => {
		const plan = planWordPress(await readWxrFile(fixture("toocheke.xml")));
		expect(plan.chapters.map((chapter) => [chapter.slug, chapter.number])).toEqual([
			["prologue", 1],
			["launch", 2],
		]);
	});

	it("explains an export with no comics", () => {
		const wxr = parseWxr(
			"<rss><channel><title>Blog</title><item><wp:post_type>post</wp:post_type></item></channel></rss>",
		);
		expect(detectSource(wxr)).toBeNull();
		expect(() => planWordPress(wxr)).toThrow(/No comics found/);
	});
});
