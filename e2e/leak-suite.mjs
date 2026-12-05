#!/usr/bin/env node
// Leak suite for the webcomic template: can anyone without access read
// unpublished comics (early access, supporter-only and plain drafts), news
// posts, unpublished edits, or their images, through any read surface? Runs
// on the template's Node build, so CI needs no dev server, dev bypass or
// email.
//
//   pnpm smoke                                   # builds the template (EMDASH_DATA_DIR=.smoke)
//   node e2e/leak-suite.mjs --start              # own server on port 4933, fresh database
//   node e2e/leak-suite.mjs --start --json leaks.json
//   node e2e/leak-suite.mjs --remote --base https://<site> --fixture leak-fixture.json
//
// The runner (leak-lib.mjs) and the probes (leak-probe.mjs) are copies of
// emdash-plugins' e2e files; this file holds the template's pages, content
// and its own checks (supporter-only comments). See e2e/README.md.
import { block, DAY, pngBytes, runLeakSuite, upload } from "./leak-lib.mjs";

const SERIES = "the-lighthouse"; // seed: 7 days of early access, tier "supporter"

/** Text canaries are letters and digits only, so search probes can use them. */
const searchable = (text) => /^[A-Za-z0-9]{6,}$/.test(text);

/**
 * Unpublished content, each piece with its own canaries (title, transcript,
 * notes, alt text, the page image's file name, ID and storage key):
 * - comics in The Lighthouse: early access open now (out in 3 days), early
 *   access not open yet (out in 10 days), a supporter-only draft, a plain
 *   draft, and a published comic with an unpublished edit (new transcript
 *   and page); all tagged with a character, two linked from the menu;
 * - news posts: a scheduled post and a draft, with a category and a tag.
 */
async function createFixtures({ base, admin, api, stamp }) {
	const canaries = [];
	const media = [];
	const entries = [];
	const canary = (group, kind) => {
		const value = `LK${group.toUpperCase()}${kind}${stamp}`;
		canaries.push({ value, group });
		return value;
	};
	/** Uploads an image; `group` null for a published one (no canaries). */
	const image = async (group) => {
		const name = group ?? "published";
		const filename = `lk-${name}-file-${stamp.toLowerCase()}.png`;
		const alt = group ? canary(group, "ALT") : "Published page";
		const item = await upload(base, admin, { bytes: pngBytes(`${name}-${stamp}`), filename, alt });
		if (group) {
			canaries.push({ value: filename, group });
			media.push({ ...item, group });
		}
		return { item, alt };
	};
	/** An image field value, as the comic pages widget saves it. */
	const imageField = ({ item, alt }) => ({
		id: item.id,
		provider: "local",
		alt,
		filename: item.filename,
		mimeType: item.mimeType,
		meta: { ...(item.meta ?? {}), storageKey: item.storageKey },
		...(typeof item.width === "number" ? { width: item.width } : {}),
		...(typeof item.height === "number" ? { height: item.height } : {}),
	});
	const create = async (collection, group, data) => {
		const slug = `lk-${group}-${stamp.toLowerCase()}`;
		const { item } = await api("POST", `content/${collection}`, { slug, data });
		const entry = { collection, id: item.id, slug: item.slug, series: data.series ?? null, group };
		entries.push(entry);
		return entry;
	};
	const comicData = async (group, number) => {
		const page = await image(group);
		return {
			title: `Comic ${canary(group, "TITLE")}`,
			series: SERIES,
			number,
			pages: [
				{
					image: imageField(page),
					alt: page.alt,
					transcript: `Panel 1: ${canary(group, "PANEL")}`,
				},
			],
			transcript_text: `Panel 1: ${canary(group, "TRANSCRIPT")}`,
			notes: [block(`Notes ${canary(group, "NOTES")}`)],
		};
	};
	const at = (days) => new Date(Date.now() + days * DAY).toISOString();

	// Comics (emdash-releases opens the early-access windows).
	const early = await create("comics", "early", await comicData("early", 901));
	await api("POST", `content/comics/${early.id}/schedule`, { scheduledAt: at(3) });
	const later = await create("comics", "later", await comicData("later", 902));
	await api("POST", `content/comics/${later.id}/schedule`, { scheduledAt: at(10) });
	const members = await create("comics", "members", {
		...(await comicData("members", 903)),
		members_only: true,
	});
	const draft = await create("comics", "draft", await comicData("draft", 904));

	// News posts.
	const scheduledPost = await create("posts", "scheduled", {
		title: `Scheduled ${canary("scheduled", "TITLE")}`,
		excerpt: `Excerpt ${canary("scheduled", "EXCERPT")}`,
		content: [block(`Body ${canary("scheduled", "BODY")}`)],
		featured_image: imageField(await image("scheduled")),
	});
	await api("POST", `content/posts/${scheduledPost.id}/schedule`, { scheduledAt: at(30) });
	const draftPost = await create("posts", "draft", {
		title: `Draft ${canary("draft", "POSTTITLE")}`,
		excerpt: `Excerpt ${canary("draft", "EXCERPT")}`,
		content: [block(`Body ${canary("draft", "BODY")}`)],
	});

	// Terms and menu items pointing at unpublished entries.
	const term = async (taxonomy, slug) =>
		(await api("GET", `taxonomies/${taxonomy}/terms`)).terms.find((t) => t.slug === slug);
	const mara = await term("characters", "mara");
	for (const comic of [early, later, members, draft])
		await api("POST", `content/comics/${comic.id}/terms/characters`, { termIds: [mara.id] });
	for (const [taxonomy, slug] of [
		["category", "development"],
		["tag", "opinion"],
	]) {
		const found = await term(taxonomy, slug);
		for (const post of [scheduledPost, draftPost])
			await api("POST", `content/posts/${post.id}/terms/${taxonomy}`, { termIds: [found.id] });
	}
	for (const [entry, group] of [
		[early, "early"],
		[members, "members"],
	])
		await api("POST", "menus/primary/items", {
			type: "post",
			label: `Menu ${canary(group, "MENU")}`,
			referenceCollection: entry.collection,
			referenceId: entry.id,
		});

	// A published comic with an unpublished edit: the newest in the series.
	const published = { title: `PUBTITLE${stamp}`, transcript: `PUBTRANSCRIPT${stamp}` };
	const first = await image(null);
	const pending = await create("comics", "pending", {
		title: `Comic ${published.title}`,
		series: SERIES,
		number: 900,
		pages: [{ image: imageField(first), alt: first.alt, transcript: published.transcript }],
		transcript_text: published.transcript,
	});
	await api("POST", `content/comics/${pending.id}/publish`, {});
	const next = await image("pending");
	await api("PUT", `content/comics/${pending.id}`, {
		data: {
			title: `Comic ${published.title} ${canary("pending", "TITLE")}`,
			pages: [
				{ image: imageField(first), alt: first.alt, transcript: published.transcript },
				{ image: imageField(next), alt: next.alt, transcript: canary("pending", "PANEL") },
			],
			transcript_text: `${published.transcript} ${canary("pending", "TRANSCRIPT")}`,
		},
	});

	for (const entry of entries) {
		const { item } = await api("GET", `content/${entry.collection}/${entry.id}`);
		entry.revisionId = item.draftRevisionId ?? null;
	}
	return {
		entries,
		media,
		canaries,
		published: { ...pending, texts: [published.title, published.transcript] },
	};
}

/**
 * Supporter-only comments (emdash-payments): with the rule on for comics
 * (payments' `supporterCommentCollections`, off by default), a comment on the
 * published comic is refused for anonymous visitors and for a signed-in
 * Subscriber without a tier, and taken from the supporter; the comic page
 * says the rule is on. Local mode only: it turns the rule on and posts a
 * comment.
 */
async function supporterComments({ base, ids, fx, remote, check, skip, request }) {
	if (remote) return skip("supporter-only comments", "remote mode writes nothing");
	const comic = fx.published;
	if (!comic?.id || !ids.admin)
		return skip("supporter-only comments", "no published comic or admin token");
	const saved = await request(base, "PUT", "/_emdash/api/admin/plugins/mm-payments/settings", {
		bearer: ids.admin,
		json: { values: { supporterCommentCollections: "comics" } },
	});
	if (
		!check(
			`the payments setting saves (${saved.status})`,
			saved.status === 200,
			saved.text.slice(0, 300),
		)
	)
		return;
	// The plugin keeps the rule for 30 seconds per process; any payments route
	// that reads the settings refreshes it, as the support page's checkout
	// options do.
	await request(base, "GET", "/support");
	// A fresh address: the comic's page is in the route cache from the probes.
	const page = await request(base, "GET", `/${comic.series ?? SERIES}/${comic.slug}?leak=comments`);
	check(
		`the comic page says comments are for supporters (${page.status})`,
		page.status === 200 &&
			/data-supporters-only="true"/.test(page.text) &&
			/data-discussion-form[^>]*hidden/.test(page.text),
	);
	const post = (identity) =>
		request(base, "POST", `/_emdash/api/comments/comics/${comic.id}`, {
			...identity,
			json: { authorName: "Leak suite", authorEmail: "leak@example.test", body: "Comment probe" },
		});
	const anonymous = await post({});
	check(
		`an anonymous comment on a comic is refused (${anonymous.status} ${anonymous.json?.error?.code ?? ""})`,
		anonymous.status === 403 && anonymous.json?.error?.code === "COMMENT_REJECTED",
	);
	const subscriber = await post({ cookie: ids.reader.cookie });
	check(
		`a Subscriber without a tier is refused too (${subscriber.status} ${subscriber.json?.error?.code ?? ""})`,
		subscriber.status === 403 && subscriber.json?.error?.code === "COMMENT_REJECTED",
	);
	const supporter = await post({ cookie: ids.supporter.cookie });
	check(
		`supporter control: the supporter's comment is taken (${supporter.status})`,
		supporter.status === 201,
	);
}

await runLeakSuite({
	name: "webcomic template",
	siteDir: new URL("../templates/webcomic/", import.meta.url).pathname,
	port: 4933,
	setup: { title: "The Lighthouse", tagline: "Leak suite" },
	tier: "supporter",
	collections: ["comics", "posts", "pages", "chapters"],
	taxonomies: [
		{ name: "category", terms: ["development"] },
		{ name: "tag", terms: ["opinion"] },
		{ name: "characters", terms: ["mara"] },
	],
	menus: ["primary"],
	/** Collections whose public pages honour preview links. */
	previewCollections: ["posts"],
	/** Where an entry would show if it were published. */
	pagePaths: (e) => {
		if (e.collection === "comics")
			return [
				`/${e.series ?? SERIES}/${e.slug}`,
				`/comic/${e.slug}`,
				// By ID too: "continue reading" links there.
				...(e.id ? [`/comic/${e.id}`] : []),
			];
		if (e.collection === "posts") return [`/posts/${e.slug}`];
		return [];
	},
	earlyPath: (e) => `/early/${e.series ?? SERIES}/${e.slug}`,
	earlyIndexes: ["/early"],
	/** Listings, feeds, search pages and personal pages, as `[surface, path]`. */
	sitePaths: (texts) => [
		["listing", "/"],
		["listing", "/archive"],
		["listing", `/${SERIES}`],
		["listing", "/night-shift"],
		["listing", "/posts"],
		["listing", "/category/development"],
		["listing", "/tag/opinion"],
		["listing", "/account"],
		["listing", "/subscribe"],
		["listing", "/support"],
		["listing", "/account/emails/confirm"],
		["listing", "/account/emails/confirm?token=leaksuite-not-a-token"],
		["listing", "/account/name"],
		["feed", "/feed.xml"],
		["feed", `/${SERIES}/feed.xml`],
		["feed", "/rss.xml"],
		...texts
			.filter(searchable)
			.slice(0, 8)
			.map((text) => ["search-page", `/search?q=${text}`]),
	],
	/** Public pages for the route-cache check (supporter first, then anonymous). */
	cachePaths: [
		"/",
		"/archive",
		`/${SERIES}`,
		"/posts",
		"/feed.xml",
		`/${SERIES}/feed.xml`,
		"/sitemap.xml",
	],
	/** Private supporter feeds (emdash-payments feed tokens); the template has one, so it's required. */
	supporterFeeds: [
		{
			path: "/feed/supporters.xml",
			tokenRoute: "/_emdash/api/plugins/mm-payments/feeds/token",
			required: true,
		},
	],
	createFixtures,
	checks: [supporterComments],
});
