import { createHash } from "node:crypto";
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
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { planSegments as comicsPlanSegments } from "../../comics/src/admin/segments.js";
import { type Io, main } from "../src/cli.js";
import { type Database, SqliteDatabase } from "../src/database.js";
import { stableUlid } from "../src/import/comments.js";
import { MediaFetcher, planSegments } from "../src/import/media.js";
import { runImport } from "../src/import/run.js";
import { StateFile } from "../src/import/state.js";
import { planWordPress } from "../src/import/wordpress.js";
import { readWxrFile } from "../src/import/wxr.js";
import { Site } from "../src/site.js";
import { createFakeSite, type FakeEntry } from "./fake-site.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/comic-easel.xml", import.meta.url));

// EmDash 1.6's comments table.
const COMMENTS_TABLE = `CREATE TABLE "_emdash_comments" ("id" text primary key, "collection" text not null, "content_id" text not null, "parent_id" text references "_emdash_comments" ("id") on delete cascade, "author_name" text not null, "author_email" text not null, "author_user_id" text, "body" text not null, "status" text default 'pending' not null, "ip_hash" text, "user_agent" text, "moderation_metadata" text, "created_at" text default (datetime('now')), "updated_at" text default (datetime('now')))`;

let small: Uint8Array<ArrayBuffer>;
let tall: Uint8Array<ArrayBuffer>;
beforeAll(async () => {
	const image = (height: number) =>
		sharp({ create: { width: 40, height, channels: 3, background: "#336699" } })
			.png()
			.toBuffer();
	small = new Uint8Array(await image(50));
	tall = new Uint8Array(await image(9000));
});

let dir: string;
let dbPath: string;
beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "webcomic-import-"));
	writeFileSync(join(dir, "astro.config.mjs"), "export default {}");
	mkdirSync(join(dir, "src/pages"), { recursive: true });
	writeFileSync(join(dir, "src/pages/archive.astro"), "");
	dbPath = join(dir, "data.db");
	await new SqliteDatabase(dbPath).execute(COMMENTS_TABLE);
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const sha1 = (bytes: Uint8Array) => `sha1:${createHash("sha1").update(bytes).digest("hex")}`;

function setup(options: { missing?: Set<string> } = {}) {
	const site = createFakeSite();
	const fetched: string[] = [];
	const fetchAll = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		if (url.startsWith("https://old.example/")) {
			fetched.push(url);
			const name = url.split("/").at(-1) ?? "";
			if (options.missing?.has(name)) return new Response("gone", { status: 404 });
			return new Response(name === "last-call.png" ? tall : small, {
				headers: { "Content-Type": "image/png" },
			});
		}
		return site.fetch(input, init);
	}) as typeof fetch;
	return { site, fetched, fetchAll };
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
	};
	const code = await main(["--url", "http://localhost:4321", ...argv], io);
	return { code, stdout, stderr };
}

const entries = (site: ReturnType<typeof createFakeSite>, collection: string): FakeEntry[] =>
	site.content.get(collection) ?? [];

describe("import wordpress", () => {
	it("shows a summary with --dry-run and doesn't touch the site", async () => {
		const { site, fetchAll, fetched } = setup();
		const { code, stdout } = await run(
			["import", "wordpress", FIXTURE, "--dry-run"],
			fetchAll,
			site.token,
		);
		expect(code).toBe(0);
		expect(stdout).toContain("From: Comic Easel");
		expect(stdout).toContain("Series: Moonlight Diner (/moonlight-diner), 5 comics");
		expect(stdout).toContain("Comics: 3 published, 1 scheduled, 1 drafts");
		expect(stdout).toContain("Images: 6");
		expect(stdout).toContain("Comments: 3");
		expect(stdout).toContain("! 1 comic skipped: no image found.");
		expect(site.log).toEqual([]);
		expect(fetched).toEqual([]);
	});

	it("refuses a series address that one of the site's pages uses", async () => {
		const { site, fetchAll } = setup();
		const { code, stderr } = await run(
			["import", "wordpress", FIXTURE, "--series", "archive", "--dry-run"],
			fetchAll,
			site.token,
		);
		expect(code).toBe(1);
		expect(stderr).toContain("/archive is one of the site's own pages");
	});

	it("imports series, chapters, comics, terms, comments and redirects", async () => {
		const { site, fetchAll } = setup();
		const { code, stdout, stderr } = await run(
			["import", "wordpress", FIXTURE, "--yes", "--database", dbPath],
			fetchAll,
			site.token,
		);
		expect(stderr).toBe("");
		expect(code).toBe(0);
		expect(stdout).toContain("3 published, 1 scheduled, 1 drafts");

		const series = entries(site, "series").find((entry) => entry.slug === "moonlight-diner");
		expect(series).toMatchObject({ status: "published", data: { title: "Moonlight Diner" } });

		expect(
			entries(site, "chapters")
				.filter((entry) => entry.data?.series === "moonlight-diner")
				.map((entry) => [entry.slug, entry.data?.number, entry.data?.part, entry.status]),
		).toEqual([
			["the-night-shift", 1, "Book One", "published"],
			["closing-time", 2, "Book One", "published"],
		]);

		const comics = new Map(entries(site, "comics").map((entry) => [entry.slug, entry]));
		const open = comics.get("open-late");
		expect(open).toMatchObject({
			status: "published",
			publishedAt: "2019-03-01T14:00:00.000Z",
			data: {
				title: "Open Late",
				series: "moonlight-diner",
				chapter: "the-night-shift",
				number: 1,
			},
		});
		expect(open?.data?.pages).toEqual([
			{
				image: expect.objectContaining({
					provider: "local",
					filename: "page-001.png",
					alt: "Rosa unlocks the diner door at midnight.",
				}),
				alt: "Rosa unlocks the diner door at midnight.",
				transcript: "ROSA: Open late.\nPIP: Again?",
				hovertext: "Coffee's on",
				sourceHash: sha1(small),
			},
		]);
		expect(open?.data?.notes).toEqual([
			expect.objectContaining({
				_type: "block",
				children: [expect.objectContaining({ text: "The first page! Thanks for reading." })],
			}),
		]);
		const rushPages = (comics.get("rush-hour")?.data?.pages ?? []) as Array<{
			image: { filename: string };
		}>;
		expect(rushPages.map((page) => page.image.filename)).toEqual(["rush-b.png", "rush-a.png"]);

		// The 9000 px strip is split into three 3000 px pages that share its fingerprint.
		const lastCall = comics.get("last-call");
		expect(lastCall).toMatchObject({
			status: "scheduled",
			scheduledAt: "2099-01-01T14:00:00.000Z",
		});
		const segments = lastCall?.data?.pages as Array<{
			image: { filename: string };
			sourceHash: string;
		}>;
		expect(segments.map((page) => page.image.filename)).toEqual([
			"last-call-1-of-3.png",
			"last-call-2-of-3.png",
			"last-call-3-of-3.png",
		]);
		expect(new Set(segments.map((page) => page.sourceHash))).toEqual(new Set([sha1(tall)]));
		expect(comics.get("unfinished")).toMatchObject({ status: "draft", data: { number: 4 } });

		const termId = (taxonomy: string, slug: string) =>
			site.terms.get(taxonomy)?.find((term) => term.slug === slug)?.id;
		expect(open?.terms).toEqual({
			characters: [termId("characters", "rosa")],
			locations: [termId("locations", "the-diner")],
			comic_tags: [termId("comic_tags", "funny")],
		});
		expect(site.terms.get("characters")?.find((t) => t.slug === "pip")?.label).toBe("Pip & Co");
		expect(comics.get("regulars")?.terms?.content_warnings).toEqual([
			termId("content_warnings", "mild-peril"),
		]);

		const rows = await new SqliteDatabase(dbPath).query(
			"SELECT id, content_id, parent_id, author_name, status, created_at, body FROM _emdash_comments ORDER BY created_at",
		);
		expect(rows.map((row) => [row.author_name, row.status, row.created_at])).toEqual([
			["Reader One", "approved", "2019-03-01T15:00:00.000Z"],
			["The Artist", "approved", "2019-03-01T16:00:00.000Z"],
			["Reader Two", "pending", "2019-03-02T15:00:00.000Z"],
		]);
		expect(rows.every((row) => row.content_id === open?.id)).toBe(true);
		// Replies hang off the thread's first comment, as in EmDash's own import.
		expect(rows[1]?.parent_id).toBe(rows[0]?.id);
		expect(rows[2]?.parent_id).toBe(rows[0]?.id);
		expect(rows[1]?.body).toBe("Thank you! It's 'Diner Blue'.");

		expect(site.redirects).toEqual([
			{
				source: "/2019/03/08/regulars/",
				destination: "/moonlight-diner/regulars",
				type: 301,
				groupName: "Comic Easel import",
			},
		]);
		const imports = join(dir, ".emdash-webcomic", "imports");
		const mapName = readdirSync(imports).find((f) => f.endsWith("-redirects.json")) ?? "";
		const mapFile = readFileSync(join(imports, mapName), "utf8");
		expect(JSON.parse(mapFile)).toMatchObject({
			"?p=11": "/moonlight-diner/open-late",
			"?comic=open-late": "/moonlight-diner/open-late",
		});
	});

	it("adds old query-string addresses to the site's map, once", async () => {
		const { site, fetchAll } = setup();
		mkdirSync(join(dir, "src"), { recursive: true });
		const siteMap = join(dir, "src", "legacy-redirects.json");
		writeFileSync(siteMap, `${JSON.stringify({ "?p=1": "/older/comic" })}\n`);
		const argv = ["import", "wordpress", FIXTURE, "--yes", "--database", dbPath];

		const first = await run(argv, fetchAll, site.token);
		expect(first.code).toBe(0);
		expect(first.stdout).toMatch(
			/\d+ old query-string addresses \(\?p=…\) added to src\/legacy-redirects\.json\. Commit it/,
		);
		const map = JSON.parse(readFileSync(siteMap, "utf8"));
		expect(map).toMatchObject({
			"?p=1": "/older/comic",
			"?p=11": "/moonlight-diner/open-late",
			"?comic=open-late": "/moonlight-diner/open-late",
		});

		const second = await run(argv, fetchAll, site.token);
		expect(second.stdout).toContain(
			"Old query-string addresses (?p=…) were already in src/legacy-redirects.json.",
		);
		expect(JSON.parse(readFileSync(siteMap, "utf8"))).toEqual(map);
	});

	it("says where the addresses are when the site has no map, or a broken one", async () => {
		const { site, fetchAll } = setup();
		const argv = ["import", "wordpress", FIXTURE, "--yes", "--database", dbPath];
		const first = await run(argv, fetchAll, site.token);
		expect(first.stdout).toContain(
			"A site built from the webcomic template redirects the ones listed in src/legacy-redirects.json.",
		);

		mkdirSync(join(dir, "src"), { recursive: true });
		writeFileSync(join(dir, "src", "legacy-redirects.json"), "{ not json");
		const second = await run(argv, fetchAll, site.token);
		expect(second.stdout).toContain(
			"Old query-string addresses (?p=…) weren't added to the site: src/legacy-redirects.json isn't valid JSON",
		);
		expect(readFileSync(join(dir, "src", "legacy-redirects.json"), "utf8")).toBe("{ not json");
	});

	it("runs again without duplicating anything", async () => {
		const { site, fetchAll } = setup();
		await run(
			["import", "wordpress", FIXTURE, "--yes", "--database", dbPath],
			fetchAll,
			site.token,
		);
		const mediaCount = site.media.length;
		const second = await run(
			["import", "wordpress", FIXTURE, "--yes", "--database", dbPath],
			fetchAll,
			site.token,
		);
		expect(second.code).toBe(0);
		expect(second.stdout).toContain("Carrying on from the last run");
		expect(second.stdout).toContain("0 published, 0 scheduled, 0 drafts");
		expect(
			entries(site, "comics").filter((entry) => entry.data?.series === "moonlight-diner"),
		).toHaveLength(5);
		expect(site.media).toHaveLength(mediaCount);
		const rows = await new SqliteDatabase(dbPath).query("SELECT id FROM _emdash_comments");
		expect(rows).toHaveLength(3);
	});

	it("reports a comic that fails and picks it up on the next run", async () => {
		const missing = new Set(["rush-a.png"]);
		const { site, fetchAll } = setup({ missing });
		const first = await run(
			["import", "wordpress", FIXTURE, "--yes", "--database", dbPath],
			fetchAll,
			site.token,
		);
		expect(first.code).toBe(1);
		expect(first.stdout).toContain(
			"✗ Rush Hour: https://old.example/wp-content/uploads/2019/03/rush-a.png is gone (404)",
		);
		expect(first.stdout).toContain("1 comic failed. Run the same command again to retry them.");
		expect(entries(site, "comics").some((entry) => entry.slug === "rush-hour")).toBe(false);

		missing.clear();
		const second = await run(
			["import", "wordpress", FIXTURE, "--yes", "--database", dbPath],
			fetchAll,
			site.token,
		);
		expect(second.code).toBe(0);
		expect(second.stdout).toContain("1 published, 0 scheduled, 0 drafts");
		expect(entries(site, "comics").find((entry) => entry.slug === "rush-hour")?.data?.number).toBe(
			3,
		);
	});

	it("skips comics whose slug the site already has, and numbers after the series' highest", async () => {
		const { site, fetchAll } = setup();
		site.content.set("comics", [
			{ id: "old1", slug: "regulars", status: "published", data: { series: "other", number: 1 } },
			{
				id: "old2",
				slug: "earlier",
				status: "published",
				data: { series: "moonlight-diner", number: 7 },
			},
		]);
		const { code, stdout } = await run(
			["import", "wordpress", FIXTURE, "--yes", "--no-comments", "--database", dbPath],
			fetchAll,
			site.token,
		);
		expect(code).toBe(0);
		expect(stdout).toContain("1 comic skipped because the site already has that slug: regulars");
		expect(entries(site, "comics").find((entry) => entry.slug === "open-late")?.data?.number).toBe(
			8,
		);
		expect(await new SqliteDatabase(dbPath).query("SELECT id FROM _emdash_comments")).toEqual([]);
	});

	it("leaves comments out, with the reason, when it can't reach the database", async () => {
		const { site, fetchAll } = setup();
		rmSync(dbPath);
		const { code, stdout } = await run(
			["import", "wordpress", FIXTURE, "--yes"],
			fetchAll,
			site.token,
		);
		expect(code).toBe(0);
		expect(stdout).toMatch(
			/! Comments left out: No database to write them to: There's no SQLite file/,
		);
		expect(existsSync(join(dir, ".emdash-webcomic"))).toBe(true);
	});
});

describe("import order", () => {
	/** The SQLite file, noting each comic's status when its comments were written. */
	function watchedDatabase(site: ReturnType<typeof createFakeSite>, failFirst = false) {
		const sqlite = new SqliteDatabase(dbPath);
		const statuses: string[] = [];
		let fail = failFirst;
		const database: Database = {
			description: "test database",
			hasIndex: (name) => sqlite.hasIndex(name),
			execute: (sql) => sqlite.execute(sql),
			query: (sql) => sqlite.query(sql),
			executeBatch: async (statements) => {
				if (fail) {
					fail = false;
					throw new Error("database is locked");
				}
				for (const entry of entries(site, "comics")) {
					if (statements.some((sql) => sql.includes(`'${entry.id}'`))) {
						statuses.push(`${entry.slug} ${entry.status}`);
					}
				}
				await sqlite.executeBatch(statements);
			},
		};
		return { database, statuses };
	}

	async function importWith(
		site: ReturnType<typeof createFakeSite>,
		fetchAll: typeof fetch,
		database: Database,
	) {
		const plan = planWordPress(await readWxrFile(FIXTURE));
		const { file } = StateFile.open(join(dir, "state.json"), "http://localhost:4321");
		return runImport(plan, {
			site: new Site({ url: "http://localhost:4321", token: site.token, fetch: fetchAll }),
			fetcher: new MediaFetcher({ fetch: fetchAll }),
			database,
			state: file,
			importKey: "test",
		});
	}

	it("writes comments before the comic is published, so no cache predates them", async () => {
		const { site, fetchAll } = setup();
		const { database, statuses } = watchedDatabase(site);
		const result = await importWith(site, fetchAll, database);
		expect(result.comments).toEqual({ imported: 3 });
		expect(statuses).toEqual(["open-late draft"]);
		expect(entries(site, "comics").find((entry) => entry.slug === "open-late")?.status).toBe(
			"published",
		);
	});

	it("still publishes when comments can't be written, and adds them on the next run", async () => {
		const { site, fetchAll } = setup();
		const { database } = watchedDatabase(site, true);
		const first = await importWith(site, fetchAll, database);
		expect(first.comments.skipped).toBe(
			"Some couldn't be written (database is locked). Run the same command again to add them.",
		);
		expect(first.comics).toEqual({ published: 3, scheduled: 1, drafts: 1 });
		expect(await new SqliteDatabase(dbPath).query("SELECT id FROM _emdash_comments")).toEqual([]);

		const second = await importWith(site, fetchAll, database);
		expect(second.comments).toEqual({ imported: 3 });
		expect(second.comics).toEqual({ published: 0, scheduled: 0, drafts: 0 });
	});
});

describe("import helpers", () => {
	it("splits strips exactly as the comics package does", () => {
		for (const height of [1, 3999, 4000, 4001, 8000, 9000, 12_345, 40_001]) {
			expect(planSegments(height)).toEqual(comicsPlanSegments(height));
		}
	});

	it("gives each comment a stable, valid ULID", () => {
		const id = stableUlid(Date.parse("2019-03-01T15:00:00Z"), "import:comment:501");
		expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
		expect(stableUlid(Date.parse("2019-03-01T15:00:00Z"), "import:comment:501")).toBe(id);
		expect(stableUlid(Date.parse("2019-03-01T15:00:00Z"), "import:comment:502")).not.toBe(id);
		expect(id.slice(0, 10)).toBe(stableUlid(Date.parse("2019-03-01T15:00:00Z"), "x").slice(0, 10));
	});
});
