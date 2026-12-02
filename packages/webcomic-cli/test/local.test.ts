import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveConnection } from "../src/connection.js";
import { chooseDatabase, D1Database, type Runner, SqliteDatabase } from "../src/database.js";
import {
	compareVersions,
	findProjectRoot,
	installedVersion,
	readWranglerConfig,
	stripJsonComments,
	topLevelRoutes,
} from "../src/project.js";
import { navigationIndex } from "../src/requirements.js";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "webcomic-cli-"));
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function write(path: string, content: string) {
	const full = join(dir, path);
	mkdirSync(join(full, ".."), { recursive: true });
	writeFileSync(full, content);
}

describe("the project folder", () => {
	it("is found from a subfolder by its Astro config", () => {
		write("site/astro.config.mjs", "export default {}");
		mkdirSync(join(dir, "site/src/pages"), { recursive: true });
		expect(findProjectRoot(join(dir, "site/src/pages"))).toBe(join(dir, "site"));
		expect(findProjectRoot(dir)).toBeNull();
	});

	it("gives installed package versions, looking up through parent folders", () => {
		write("node_modules/emdash/package.json", JSON.stringify({ version: "1.6.2" }));
		mkdirSync(join(dir, "site"));
		expect(installedVersion(join(dir, "site"), "emdash")).toBe("1.6.2");
		expect(installedVersion(join(dir, "site"), "astro")).toBeNull();
		expect(compareVersions("1.6.0", "1.10.0")).toBe(-1);
		expect(compareVersions("1.6.0-beta.1", "1.6.0")).toBe(0);
		expect(compareVersions("2.0.0", "1.6.0")).toBe(1);
	});

	it("reads wrangler.jsonc with comments, URLs in strings and trailing commas", () => {
		expect(
			JSON.parse(stripJsonComments('{"a": "https://x.test/*y*/", /* b */ "c": [1, 2,],}')),
		).toEqual({ a: "https://x.test/*y*/", c: [1, 2] });
		write(
			"wrangler.jsonc",
			`{
				// Cloudflare build
				"d1_databases": [{ "binding": "DB", "database_name": "comic", "database_id": "abc" }],
				"r2_buckets": [{ "binding": "MEDIA", "bucket_name": "media" }],
				"vars": { "EMDASH_SITE_URL": "https://comic.example" },
				"triggers": { "crons": ["* * * * *"] },
			}`,
		);
		expect(readWranglerConfig(dir)).toMatchObject({
			d1: [{ binding: "DB", database_name: "comic", database_id: "abc" }],
			r2: [{ binding: "MEDIA" }],
			vars: { EMDASH_SITE_URL: "https://comic.example" },
			crons: ["* * * * *"],
		});
	});

	it("reports a wrangler.toml or a broken config instead of guessing", () => {
		write("wrangler.toml", 'name = "x"');
		expect(readWranglerConfig(dir)).toEqual({
			unreadable: expect.stringContaining("wrangler.toml"),
		});
		write("wrangler.jsonc", "{ nope");
		expect(readWranglerConfig(dir)).toEqual({
			unreadable: expect.stringContaining("doesn't parse"),
		});
	});

	it("lists the top-level routes a series slug can't take", () => {
		for (const file of [
			"src/pages/index.astro",
			"src/pages/archive.astro",
			"src/pages/rss.xml.ts",
			"src/pages/[series]/[slug].astro",
			"src/pages/_partial.astro",
			"src/pages/comic/[slug].astro",
			"src/pages/notes.txt",
			"public/favicon.svg",
		]) {
			write(file, "");
		}
		expect(topLevelRoutes(dir)).toEqual(["_emdash", "archive", "comic", "favicon.svg", "rss.xml"]);
	});
});

describe("signing in", () => {
	const now = new Date("2026-12-02T12:00:00Z");
	function store(entries: Record<string, unknown>) {
		write("config/emdash/auth.json", JSON.stringify(entries));
		return { XDG_CONFIG_HOME: join(dir, "config") };
	}

	it("prefers --token, then EMDASH_TOKEN, then a saved login, then the dev bypass", () => {
		const env = {
			...store({
				"https://comic.example": { accessToken: "ec_oat_saved", expiresAt: "2026-12-02T13:00:00Z" },
			}),
			EMDASH_TOKEN: "ec_pat_env",
		};
		const remote = "https://comic.example";
		expect(resolveConnection({ url: remote, token: "ec_pat_flag" }, { env, now })).toMatchObject({
			token: "ec_pat_flag",
			source: "flag",
		});
		expect(resolveConnection({ url: remote }, { env, now })).toMatchObject({ source: "env" });
		const { EMDASH_TOKEN: _, ...withoutToken } = env;
		expect(resolveConnection({ url: remote }, { env: withoutToken, now })).toMatchObject({
			token: "ec_oat_saved",
			source: "login",
		});
		expect(resolveConnection({}, { env: withoutToken, now })).toMatchObject({
			url: "http://localhost:4321",
			devBypass: true,
			source: "dev-bypass",
		});
		expect(
			resolveConnection({ url: "https://other.example" }, { env: withoutToken, now }),
		).toMatchObject({
			source: "none",
			devBypass: false,
		});
	});

	it("uses the project's saved login for a local site and explains an expired one", () => {
		const env = store({
			[`path:${dir}`]: { accessToken: "ec_oat_old", expiresAt: "2026-12-01T00:00:00Z" },
		});
		const connection = resolveConnection(
			{ url: "http://localhost:4321" },
			{ env, now, projectRoot: dir },
		);
		expect(connection.source).toBe("dev-bypass");
		expect(connection.notes[0]).toMatch(/has expired.*npx emdash whoami/);
	});

	it("merges headers from the saved login, EMDASH_HEADERS and --header", () => {
		const env = {
			...store({
				"https://comic.example": {
					accessToken: "t",
					expiresAt: "2027-01-01T00:00:00Z",
					customHeaders: { "CF-Access-Client-Id": "saved", "X-A": "1" },
				},
			}),
			EMDASH_HEADERS: "CF-Access-Client-Id: env\nbroken",
		};
		const { headers } = resolveConnection(
			{ url: "https://comic.example", header: ["X-A: 2"] },
			{ env, now },
		);
		expect(headers).toEqual({ "CF-Access-Client-Id": "env", "X-A": "2" });
	});

	it("rejects an address that isn't a URL", () => {
		expect(() => resolveConnection({ url: "comic.example" }, { env: {} })).toThrow(
			/Not a valid site URL/,
		);
	});
});

describe("the navigation index", () => {
	const index = navigationIndex();

	it("is created in a SQLite file and found again", async () => {
		const path = join(dir, "data.db");
		const db = new SqliteDatabase(path);
		await db.execute(
			"CREATE TABLE ec_comics (id TEXT, series TEXT, number INTEGER, deleted_at TEXT)",
		);
		expect(await db.hasIndex(index.name)).toBe(false);
		await db.execute(index.sql);
		expect(await db.hasIndex(index.name)).toBe(true);
		await db.execute(index.sql);
	});

	it("goes through wrangler for D1, remote unless --local", async () => {
		write("node_modules/.bin/wrangler", "");
		const calls: string[][] = [];
		let results: unknown = [{ results: [{ name: index.name }], success: true }];
		const run: Runner = async (command, args) => {
			calls.push([command, ...args]);
			return { code: 0, stdout: JSON.stringify(results), stderr: "" };
		};
		const d1 = new D1Database(dir, "comic", true, run);
		expect(await d1.hasIndex(index.name)).toBe(true);
		expect(calls[0]?.slice(1, 6)).toEqual(["d1", "execute", "comic", "--remote", "--json"]);
		results = [{ results: [], success: true }];
		expect(await d1.hasIndex(index.name)).toBe(false);
		expect(new D1Database(dir, "comic", false, run).command("x")).toContain("--local");
	});

	it("reports wrangler's own error message", async () => {
		write("node_modules/.bin/wrangler", "");
		const run: Runner = async () => ({
			code: 1,
			stdout: JSON.stringify({ error: { text: "no such table: main.ec_comics" } }),
			stderr: "",
		});
		await expect(new D1Database(dir, "comic", true, run).execute(index.sql)).rejects.toThrow(
			"wrangler d1 execute failed: no such table: main.ec_comics",
		);
		const bare = mkdtempSync(join(tmpdir(), "webcomic-cli-bare-"));
		try {
			await expect(new D1Database(bare, "comic", true, run).execute("x")).rejects.toThrow(
				/wrangler isn't installed/,
			);
		} finally {
			rmSync(bare, { recursive: true, force: true });
		}
	});

	it("is looked for in the right database", () => {
		write("data/data.db", "");
		const wrangler = {
			path: "wrangler.jsonc",
			d1: [{ binding: "DB", database_name: "comic", database_id: "abc" }],
			r2: [],
			vars: {},
			crons: [],
			workerLoaders: [],
		};
		const env = { EMDASH_DATA_DIR: "data" };
		expect(chooseDatabase(dir, {}, { local: true }, wrangler, env)).toMatchObject({
			path: join(dir, "data/data.db"),
		});
		expect(chooseDatabase(dir, {}, { local: false }, wrangler, env)).toMatchObject({
			name: "comic",
			remote: true,
		});
		expect(chooseDatabase(dir, { d1: "other", local: true }, { local: false }, null)).toMatchObject(
			{
				name: "other",
				remote: false,
			},
		);
		expect(chooseDatabase(dir, {}, { local: false }, null)).toMatchObject({
			reason: expect.stringContaining("--d1"),
		});
		expect(chooseDatabase(dir, {}, { local: true }, null, {})).toMatchObject({
			reason: expect.stringContaining("no SQLite file"),
		});
	});
});
