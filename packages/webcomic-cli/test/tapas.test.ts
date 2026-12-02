import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Io, main } from "../src/cli.js";
import { SqliteDatabase } from "../src/database.js";
import {
	commentDate,
	parseComments,
	parseEpisodeList,
	parseEpisodePage,
	parseSeriesAddress,
	parseSeriesPage,
	planTapas,
} from "../src/import/tapas.js";
import {
	downloadTapasSeries,
	loadTapasArchive,
	readTapasSeries,
	TapasClient,
	TapasRefusedError,
} from "../src/import/tapas-download.js";
import { createFakeSite } from "./fake-site.js";
import { createFakeTapas, episodePage, lanternMoths, seriesPage } from "./fake-tapas.js";

const COMMENTS_TABLE = `CREATE TABLE "_emdash_comments" ("id" text primary key, "collection" text not null, "content_id" text not null, "parent_id" text references "_emdash_comments" ("id") on delete cascade, "author_name" text not null, "author_email" text not null, "author_user_id" text, "body" text not null, "status" text default 'pending' not null, "ip_hash" text, "user_agent" text, "moderation_metadata" text, "created_at" text default (datetime('now')), "updated_at" text default (datetime('now')))`;

let image: Uint8Array<ArrayBuffer>;
beforeAll(async () => {
	image = new Uint8Array(
		await sharp({ create: { width: 40, height: 50, channels: 3, background: "#224466" } })
			.png()
			.toBuffer(),
	);
});

let dir: string;
let dbPath: string;
beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "webcomic-tapas-"));
	writeFileSync(join(dir, "astro.config.mjs"), "export default {}");
	mkdirSync(join(dir, "src/pages"), { recursive: true });
	writeFileSync(join(dir, "src/pages/archive.astro"), "");
	dbPath = join(dir, "data.db");
	await new SqliteDatabase(dbPath).execute(COMMENTS_TABLE);
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const instant = async () => {};
const client = (fetchImpl: typeof fetch, sleeps: number[] = []) =>
	new TapasClient({
		fetch: fetchImpl,
		delay: 0,
		sleep: async (ms) => {
			sleeps.push(ms);
		},
	});

describe("reading Tapas pages", () => {
	const series = lanternMoths();
	const episode = (index: number) => {
		const found = series.episodes[index];
		if (!found) throw new Error(`No episode ${index}`);
		return found;
	};

	it("takes the series name from its address, and only from Tapas", () => {
		expect(parseSeriesAddress("https://tapas.io/series/Lantern-Moths")).toBe("Lantern-Moths");
		expect(parseSeriesAddress("tapas.io/series/Lantern-Moths/info")).toBe("Lantern-Moths");
		expect(parseSeriesAddress("https://m.tapas.io/series/Lantern-Moths/")).toBe("Lantern-Moths");
		expect(parseSeriesAddress("https://tapas.io/episode/9001")).toBeNull();
		expect(parseSeriesAddress("https://example.com/series/Lantern-Moths")).toBeNull();
	});

	it("reads the series page", () => {
		expect(parseSeriesPage(seriesPage(series), "Lantern-Moths")).toEqual({
			id: 4242,
			name: "Lantern-Moths",
			title: "Lantern Moths",
			description: "Two moths keep a lighthouse.\n\nUpdates on Fridays.",
			coverUrl: "https://us-a.tapas.io/sa/4242/cover.png",
			comic: true,
		});
		expect(parseSeriesPage("<html>Uh oh, something went wrong</html>", "x")).toBeNull();
		expect(parseSeriesPage(seriesPage({ ...series, comic: false }), "x")?.comic).toBe(false);
	});

	it("reads an episode page: panels in order, the note and the tags", () => {
		const page = parseEpisodePage(episodePage(series, episode(0)));
		expect(page).toMatchObject({
			id: 9001,
			note: "Welcome aboard!\nThanks for reading.",
			tags: ["moths", "night_shift"],
			locked: false,
			mature: false,
		});
		expect(page?.panels).toEqual([
			{
				url: "https://us-a.tapas.io/c/9001/panel-1.png?__token__=exp=1800000000~acl=/c/*~hmac=abc123",
				width: 40,
				height: 50,
			},
			{
				url: "https://us-a.tapas.io/c/9001/panel-2.png?__token__=exp=1800000000~acl=/c/*~hmac=abc123",
				width: 40,
				height: 50,
			},
		]);
		expect(parseEpisodePage(episodePage(series, episode(2)))).toMatchObject({
			locked: true,
			panels: [],
		});
		expect(parseEpisodePage(episodePage(series, episode(3)))?.mature).toBe(true);
	});

	it("reads the episode list and comments from Tapas's JSON", () => {
		const list = parseEpisodeList({
			code: 200,
			data: {
				pagination: { page: 2, has_next: true },
				episodes: [
					{
						id: 9001,
						scene: 1,
						title: "First Light",
						publish_date: "2024-03-01T15:30:00Z",
						thumb_url: "https://us-a.tapas.io/sa/9001/thumb.png",
						free: true,
						comment_cnt: 4,
					},
				],
			},
		});
		expect(list).toEqual({
			hasNext: true,
			nextPage: 2,
			episodes: [
				expect.objectContaining({
					id: 9001,
					scene: 1,
					publishDate: "2024-03-01T15:30:00.000Z",
					free: true,
					mustPay: false,
					commentCount: 4,
				}),
			],
		});
		expect(() => parseEpisodeList({ code: 200, data: {} })).toThrow(/expected shape/);

		const html = `<div class="comment-row-wrap js-comment-parent-row" id="comment-row-7">
			<div class="body__row" id="comment-box-7"><div class="body__writer"><a class="writer__name" href="/a">A &amp; B</a><p class="writer__date">Jan 02, 2022</p></div>
			<div class="body__comment js-comment-body">Line one<br>line two</div>
			<a class="body__button js-toggle-reply-btn" data-reply-cnt="3" data-id="7"></a></div></div>`;
		expect(parseComments({ data: { html, pagination: { has_next: false } } })).toEqual({
			hasNext: false,
			comments: [
				{ id: "7", author: "A & B", date: "Jan 02, 2022", body: "Line one\nline two", replies: 3 },
			],
		});
	});

	it("turns Tapas's comment dates into ISO dates", () => {
		const fetched = "2026-12-02T14:00:00.000Z";
		expect(commentDate("Feb 25, 2014", fetched, "x")).toBe("2014-02-25T12:00:00.000Z");
		expect(commentDate("3 hours ago", fetched, "x")).toBe("2026-12-02T11:00:00.000Z");
		expect(commentDate("a day ago", fetched, "x")).toBe("2026-12-01T14:00:00.000Z");
		expect(commentDate("Yesterday", fetched, "x")).toBe("2026-12-01T14:00:00.000Z");
		expect(commentDate("sometime", fetched, "fallback")).toBe("fallback");
	});
});

describe("downloading a Tapas series", () => {
	it("saves the free episodes' panels, thumbnails, notes, tags and comments, and leaves the rest", async () => {
		const tapas = createFakeTapas([lanternMoths()], { image, listPageSize: 2, commentPageSize: 2 });
		const tapasClient = client(tapas.fetch);
		const listing = await readTapasSeries(tapasClient, "Lantern-Moths");
		expect(listing.episodes.map((episode) => episode.id)).toEqual([9001, 9002, 9003, 9004]);
		const archiveDir = join(dir, "tapas-4242");
		const result = await downloadTapasSeries({
			client: tapasClient,
			dir: archiveDir,
			listing,
			comments: true,
			now: () => new Date("2026-12-02T14:00:00.000Z"),
		});
		expect(result.failed).toEqual([]);
		expect(result.downloaded).toBe(2);
		// The first episode came with the series page: no second request for it.
		expect(tapas.requests.filter((r) => r === "tapas.io/episode/9001")).toEqual([]);
		expect(tapas.requests.some((r) => r.startsWith("tapas.io/episode/9003"))).toBe(false);

		const archive = loadTapasArchive(archiveDir);
		expect(archive?.series).toMatchObject({
			id: 4242,
			title: "Lantern Moths",
			cover: "media/cover.png",
		});
		const first = archive?.records.get(9001);
		expect(first).toMatchObject({
			panels: [
				{ file: "media/9001-001.png", width: 40, height: 50 },
				{ file: "media/9001-002.png", width: 40, height: 50 },
			],
			thumbnail: "media/9001-thumb.png",
			note: "Welcome aboard!\nThanks for reading.",
			tags: ["moths", "night_shift"],
		});
		expect(first?.comments).toEqual([
			{ id: "501", author: "Reader One", date: "Mar 02, 2024", body: "Lovely colours & mood" },
			{ id: "601", parent: "501", author: "Creator", date: "Mar 03, 2024", body: "Thank you!" },
			{ id: "502", author: "Reader Two", date: "Mar 05, 2024", body: "More please" },
			{ id: "503", author: "Reader Three", date: "2 hours ago", body: "Rereading this" },
		]);
		expect(archive?.records.get(9002)?.comments).toEqual([]);
		expect(archive?.records.has(9003)).toBe(false);
		expect(readdirSync(join(archiveDir, "media")).toSorted()).toEqual([
			"9001-001.png",
			"9001-002.png",
			"9001-thumb.png",
			"9002-001.png",
			"9002-thumb.png",
			"cover.png",
		]);

		// A second run only reads the listing again.
		const before = tapas.requests.length;
		const again = await downloadTapasSeries({
			client: tapasClient,
			dir: archiveDir,
			listing: await readTapasSeries(tapasClient, "Lantern-Moths"),
			comments: true,
		});
		expect(again.downloaded).toBe(0);
		expect(tapas.requests.slice(before).every((r) => r.startsWith("tapas.io/series/"))).toBe(true);
	});

	it("waits when Tapas asks for a pause, and stops after too many", async () => {
		const sleeps: number[] = [];
		const tapas = createFakeTapas([lanternMoths()], { image, refuse: 2, retryAfter: 20 });
		await readTapasSeries(client(tapas.fetch, sleeps), "Lantern-Moths");
		expect(sleeps).toEqual([20_000, 20_000]);

		const stubborn = createFakeTapas([lanternMoths()], { image, refuse: 100 });
		await expect(readTapasSeries(client(stubborn.fetch), "Lantern-Moths")).rejects.toBeInstanceOf(
			TapasRefusedError,
		);
	});

	it("refuses novels and pages that aren't series", async () => {
		const tapas = createFakeTapas([{ ...lanternMoths(), comic: false }], { image });
		await expect(readTapasSeries(client(tapas.fetch), "Lantern-Moths")).rejects.toThrow(
			/is a Tapas novel/,
		);
		await expect(readTapasSeries(client(tapas.fetch), "Nope")).rejects.toThrow(
			/didn't load as a Tapas series/,
		);
	});

	it("plans the import with Tapas's numbers, tags as comic tags and threaded comments", async () => {
		const tapas = createFakeTapas([lanternMoths()], { image });
		const tapasClient = client(tapas.fetch);
		const listing = await readTapasSeries(tapasClient, "Lantern-Moths");
		const { archive } = await downloadTapasSeries({
			client: tapasClient,
			dir: join(dir, "tapas-4242"),
			listing,
			comments: true,
			now: () => new Date("2026-12-02T14:00:00.000Z"),
		});
		const plan = planTapas(archive);
		expect(plan.sourceName).toBe("Tapas");
		expect(plan.series).toEqual([
			{
				slug: "lantern-moths",
				title: "Lantern Moths",
				description: "<p>Two moths keep a lighthouse.</p><p>Updates on Fridays.</p>",
				cover: { url: expect.stringMatching(/^file:.*media\/cover\.png$/), alt: "" },
			},
		]);
		expect(
			plan.comics.map((comic) => [comic.slug, comic.number, comic.status, comic.date]),
		).toEqual([
			["first-light", 1, "published", "2024-03-01T15:30:00.000Z"],
			["second-light", 2, "published", "2024-03-08T15:30:00.000Z"],
		]);
		const first = plan.comics[0];
		expect(first?.pages.map((page) => page.url.split("/").at(-1))).toEqual([
			"9001-001.png",
			"9001-002.png",
		]);
		expect(first?.notes).toBe("<p>Welcome aboard!<br />Thanks for reading.</p>");
		expect(first?.terms).toEqual([
			{ taxonomy: "comic_tags", slug: "moths", label: "moths" },
			{ taxonomy: "comic_tags", slug: "night-shift", label: "night_shift" },
		]);
		expect(first?.sourceUrl).toBe("https://tapas.io/episode/9001");
		expect(first?.comments.map((c) => [c.id, c.parent, c.author, c.date, c.email])).toEqual([
			["501", undefined, "Reader One", "2024-03-02T12:00:00.000Z", ""],
			["601", "501", "Creator", "2024-03-03T12:00:00.000Z", ""],
			["502", undefined, "Reader Two", "2024-03-05T12:00:00.000Z", ""],
			["503", undefined, "Reader Three", "2026-12-02T12:00:00.000Z", ""],
		]);
		expect(plan.warnings).toEqual([
			"1 episode skipped: locked (paid or Wait Until Free).",
			"1 episode skipped: mature (Tapas only shows it to signed-in readers).",
		]);
		expect(planTapas(archive, { series: "moths", skipComments: true }).comics[0]).toMatchObject({
			series: "moths",
			comments: [],
		});
	});
});

describe("import tapas", () => {
	function setup() {
		const site = createFakeSite();
		const tapas = createFakeTapas([lanternMoths()], { image });
		const fetchAll = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input instanceof Request ? input.url : input);
			return url.includes("tapas.io") ? tapas.fetch(input, init) : site.fetch(input, init);
		}) as typeof fetch;
		return { site, tapas, fetchAll };
	}

	async function run(argv: string[], fetchImpl: typeof fetch, token: string) {
		let stdout = "";
		let stderr = "";
		const io: Io = {
			stdout: (text) => {
				stdout += text;
			},
			stderr: (text) => {
				stderr += text;
			},
			interactive: false,
			prompt: async () => "",
			cwd: dir,
			env: { EMDASH_TOKEN: token, XDG_CONFIG_HOME: join(dir, "config") },
			fetch: fetchImpl,
			sleep: instant,
		};
		const code = await main(["--url", "http://localhost:4321", ...argv], io);
		return { code, stdout, stderr };
	}

	const ADDRESS = "https://tapas.io/series/Lantern-Moths";

	it("shows the series with --dry-run, without downloading anything", async () => {
		const { site, tapas, fetchAll } = setup();
		const { code, stdout } = await run(
			["import", "tapas", ADDRESS, "--dry-run"],
			fetchAll,
			site.token,
		);
		expect(code).toBe(0);
		expect(stdout).toContain("Series: Lantern Moths (/lantern-moths), 2 episodes to bring over");
		expect(stdout).toContain("Comments: about 4, by Tapas's count");
		expect(stdout).toContain("! 1 episode left behind: locked (paid or Wait Until Free).");
		expect(tapas.requests.some((r) => r.startsWith("us-a.tapas.io"))).toBe(false);
		expect(site.log).toEqual([]);
	});

	it("needs --confirm-rights, and a Tapas series address", async () => {
		const { site, fetchAll } = setup();
		const refused = await run(["import", "tapas", ADDRESS, "--yes"], fetchAll, site.token);
		expect(refused.code).toBe(1);
		expect(refused.stderr).toContain("Pass --confirm-rights");
		expect(existsSync(join(dir, ".emdash-webcomic"))).toBe(false);

		const wrong = await run(["import", "tapas", "https://example.com/x"], fetchAll, site.token);
		expect(wrong.code).toBe(1);
		expect(wrong.stderr).toContain("isn't a Tapas series address");
	});

	it("downloads the series, imports it with comments, and lists the old addresses", async () => {
		const { site, fetchAll } = setup();
		const argv = ["import", "tapas", ADDRESS, "--confirm-rights", "--yes", "--database", dbPath];
		const { code, stdout, stderr } = await run(argv, fetchAll, site.token);
		expect(stderr).toBe("");
		expect(code).toBe(0);
		expect(stdout).toContain("2 published, 0 scheduled, 0 drafts");
		expect(stdout).toContain("4 comments");
		expect(stdout).not.toContain("redirect");

		const comics = new Map((site.content.get("comics") ?? []).map((entry) => [entry.slug, entry]));
		const first = comics.get("first-light");
		expect(first).toMatchObject({
			status: "published",
			publishedAt: "2024-03-01T15:30:00.000Z",
			data: { title: "First Light", series: "lantern-moths", number: 1 },
		});
		expect((first?.data?.pages as unknown[] | undefined)?.length).toBe(2);
		expect(first?.data?.thumbnail).toMatchObject({ filename: "9001-thumb.png" });
		expect(comics.get("second-light")?.data?.number).toBe(2);
		const series = (site.content.get("series") ?? []).find(
			(entry) => entry.slug === "lantern-moths",
		);
		expect(series).toMatchObject({ status: "published", data: { title: "Lantern Moths" } });

		const rows = await new SqliteDatabase(dbPath).query(
			"SELECT id, parent_id, author_name, author_email, status FROM _emdash_comments ORDER BY created_at",
		);
		expect(rows.map((row) => [row.author_name, row.author_email, row.status])).toEqual([
			["Reader One", "", "approved"],
			["Creator", "", "approved"],
			["Reader Two", "", "approved"],
			["Reader Three", "", "approved"],
		]);
		expect(rows[1]?.parent_id).toBe(rows[0]?.id);

		const imports = join(dir, ".emdash-webcomic", "imports");
		const addressFile = readdirSync(imports).find((name) => name.endsWith("-addresses.json")) ?? "";
		expect(JSON.parse(readFileSync(join(imports, addressFile), "utf8"))).toEqual({
			"https://tapas.io/episode/9001": "/lantern-moths/first-light",
			"https://tapas.io/episode/9002": "/lantern-moths/second-light",
		});
		expect(existsSync(join(imports, "tapas-4242", "media", "9001-001.png"))).toBe(true);
		expect(stdout).toContain(`is in ${join(imports, "tapas-4242")}`);

		const again = await run(argv, fetchAll, site.token);
		expect(again.code).toBe(0);
		expect(again.stdout).toContain("0 published, 0 scheduled, 0 drafts");
		expect(
			site.content.get("comics")?.filter((entry) => entry.data?.series === "lantern-moths"),
		).toHaveLength(2);
		expect(await new SqliteDatabase(dbPath).query("SELECT id FROM _emdash_comments")).toHaveLength(
			4,
		);
	});
});
