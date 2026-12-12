import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Io, main } from "../src/cli.js";
import { SqliteDatabase } from "../src/database.js";
import { Site, SiteError } from "../src/site.js";
import { createFakeSite } from "./fake-site.js";

let dir: string;
beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "webcomic-cli-"));
	writeFileSync(join(dir, "astro.config.mjs"), "export default {}");
	mkdirSync(join(dir, "src/pages"), { recursive: true });
	for (const page of ["index.astro", "archive.astro", "search.astro"]) {
		writeFileSync(join(dir, "src/pages", page), "");
	}
	mkdirSync(join(dir, "node_modules/emdash"), { recursive: true });
	writeFileSync(
		join(dir, "node_modules/emdash/package.json"),
		JSON.stringify({ version: "1.6.0" }),
	);
	const db = new SqliteDatabase(join(dir, "data.db"));
	await db.execute(
		"CREATE TABLE ec_comics (id TEXT, series TEXT, number INTEGER, deleted_at TEXT)",
	);
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function run(argv: string[], site: ReturnType<typeof createFakeSite>, answer = "") {
	let stdout = "";
	let stderr = "";
	const io: Io = {
		stdout: (text) => {
			stdout += text;
		},
		stderr: (text) => {
			stderr += text;
		},
		interactive: answer !== "",
		prompt: async (question) => {
			stdout += question;
			return answer;
		},
		cwd: dir,
		env: { EMDASH_TOKEN: site.token, XDG_CONFIG_HOME: join(dir, "config") },
		fetch: site.fetch,
	};
	return main(["--url", "http://localhost:4321", ...argv], io).then((code) => ({
		code,
		stdout,
		stderr,
	}));
}

describe("doctor", () => {
	it("passes a freshly seeded site except for what migrate adds", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series"] });
		const { code, stdout } = await run(["doctor", "--json"], site);
		expect(code).toBe(0);
		const { checks } = JSON.parse(stdout) as { checks: Array<{ id: string; status: string }> };
		expect(Object.fromEntries(checks.map((check) => [check.id, check.status]))).toEqual({
			project: "ok",
			connection: "ok",
			plugins: "ok",
			schema: "ok",
			taxonomies: "ok",
			settings: "warn",
			"series-slugs": "ok",
			"navigation-index": "warn",
		});
		expect(site.log.every((entry) => entry.startsWith("GET "))).toBe(true);
	});

	it("fails without emdash-comics and when a series takes a page's address", async () => {
		const site = createFakeSite({ plugins: [] });
		site.content.set("series", [{ id: "s1", slug: "Archive", status: "published" }]);
		const { code, stdout } = await run(["doctor"], site);
		expect(code).toBe(1);
		expect(stdout).toContain("✗ Plugins");
		expect(stdout).toContain("mm-comics: not installed");
		expect(stdout).toContain('The series "Archive" has the same address as the site\'s /Archive.');
		expect(stdout).not.toContain("\u001b[");
	});

	it("explains a missing sign-in", async () => {
		const site = createFakeSite();
		const { code, stdout } = await run(["doctor", "--token", "ec_pat_wrong"], site);
		expect(code).toBe(1);
		expect(stdout).toContain("Not signed in. Pass --token, or run `npx emdash login`.");
	});
});

describe("migrate", () => {
	function breakSite(site: ReturnType<typeof createFakeSite>) {
		const comics = site.collections.get("comics");
		if (!comics) throw new Error("no comics");
		comics.fields = comics.fields.filter((field) => field.slug !== "buy_print_url");
		site.taxonomies = site.taxonomies.filter((taxonomy) => taxonomy.name !== "locations");
	}

	it("lists the changes with --dry-run and makes none", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series"] });
		breakSite(site);
		const { code, stdout } = await run(["migrate", "--dry-run"], site);
		expect(code).toBe(0);
		expect(stdout).toContain("1. Add comics.buy_print_url (url)");
		expect(stdout).toContain("2. Create the locations taxonomy for comics");
		expect(stdout).toContain(
			'Set mm-series schemaProfile from "creative-work" to "periodical-art"',
		);
		expect(stdout).toContain(
			'Set mm-series reservedSlugs from (empty) to "_emdash, archive, search"',
		);
		expect(stdout).toContain("Create the navigation index mm_series_nav_comics");
		expect(site.log.every((entry) => entry.startsWith("GET "))).toBe(true);
	});

	it("asks before changing anything, and needs --yes when it can't ask", async () => {
		const site = createFakeSite();
		breakSite(site);
		const declined = await run(["migrate"], site, "n");
		expect(declined.code).toBe(1);
		expect(declined.stdout).toContain("Make these 3 changes to http://localhost:4321? [y/N]");
		expect(declined.stdout).toContain("Nothing changed.");
		const unattended = await run(["migrate"], site);
		expect(unattended.code).toBe(1);
		expect(unattended.stderr).toContain("Pass --yes");
		expect(site.log.every((entry) => entry.startsWith("GET "))).toBe(true);
	});

	it("applies the plan, after which there's nothing left to do", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series"] });
		breakSite(site);
		const first = await run(["migrate"], site, "y");
		expect(first.code).toBe(0);
		expect(first.stdout).toContain("Done: 5 changes made.");
		expect(site.collections.get("comics")?.fields.at(-1)).toMatchObject({
			slug: "buy_print_url",
			type: "url",
		});
		expect(site.taxonomies.find((t) => t.name === "locations")?.collections).toEqual(["comics"]);
		expect(site.settings.get("mm-series")?.values).toMatchObject({
			schemaProfile: "periodical-art",
			reservedSlugs: "_emdash, archive, search",
		});
		expect(await new SqliteDatabase(join(dir, "data.db")).hasIndex("mm_series_nav_comics")).toBe(
			true,
		);
		expect(site.lastHeaders?.get("Origin")).toBe("http://localhost:4321");

		const second = await run(["migrate", "--yes"], site);
		expect(second.code).toBe(0);
		expect(second.stdout).toContain("Nothing to change.");

		// The index blocks deleting the fields it covers (docs/emdash-upgrades.md §2).
		const checked = await run(["doctor", "--json"], site);
		const { checks } = JSON.parse(checked.stdout) as {
			checks: Array<{ id: string; status: string; details: string[] }>;
		};
		const index = checks.find((check) => check.id === "navigation-index");
		expect(index?.status).toBe("ok");
		expect(index?.details[1]).toContain("DROP INDEX mm_series_nav_comics;");
	});

	it("stops at the first failure and says how far it got", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series"] });
		breakSite(site);
		const settings = site.settings.get("mm-series");
		if (settings) settings.schema = { ...settings.schema, gone: { type: "string" } };
		const original = site.fetch;
		site.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			if (String(input).endsWith("/taxonomies") && init?.method === "POST") {
				return new Response(JSON.stringify({ error: { code: "BOOM", message: "Disk full" } }), {
					status: 500,
				});
			}
			return original(input, init);
		}) as typeof fetch;
		const { code, stdout } = await run(["migrate", "--yes"], site);
		expect(code).toBe(1);
		expect(stdout).toContain("✗ Create the locations taxonomy for comics\n    Disk full");
		expect(stdout).toContain("1 of 5 changes made. Fix the problem and run migrate again");
	});

	it("refuses to plan for someone who isn't an administrator", async () => {
		const site = createFakeSite({ role: 40 });
		const { code, stderr } = await run(["migrate", "--dry-run"], site);
		expect(code).toBe(1);
		expect(stderr).toContain("isn't an administrator");
	});

	it("leaves fields of the wrong type alone and says so", async () => {
		const site = createFakeSite();
		const thumbnail = site.collections.get("comics")?.fields.find((f) => f.slug === "thumbnail");
		if (thumbnail) thumbnail.type = "string";
		const { code, stdout } = await run(["migrate", "--dry-run"], site);
		expect(code).toBe(1);
		expect(stdout).toContain("comics.thumbnail is string on the site but image is required");
	});
});

describe("with emdash-releases installed", () => {
	function dropReleaseFields(site: ReturnType<typeof createFakeSite>) {
		const comics = site.collections.get("comics");
		const series = site.collections.get("series");
		if (!comics || !series) throw new Error("no comics or series");
		comics.fields = comics.fields.filter((field) => field.slug !== "early_access_at");
		series.fields = series.fields.filter(
			(field) => !["release_schedule", "hiatus_until"].includes(field.slug),
		);
	}

	it("doctor lists the release fields, and passes a freshly seeded site", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series", "mm-releases"] });
		const { stdout } = await run(["doctor", "--json"], site);
		const { checks } = JSON.parse(stdout) as {
			checks: Array<{ id: string; status: string; details: string[] }>;
		};
		const release = checks.find((check) => check.id === "release-fields");
		expect(release).toMatchObject({ status: "ok" });
		expect(release?.details).toEqual([
			"comics: early_access_at, access_tier, members_only",
			"series: early_access_days, early_access_tier, release_schedule, on_hiatus, hiatus_until, hiatus_note",
		]);
		expect(checks.find((check) => check.id === "plugins")?.details).toContain(
			"mm-releases: active",
		);
	});

	it("doctor reports missing release fields apart from the rest of the content model", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series", "mm-releases"] });
		dropReleaseFields(site);
		const { stdout } = await run(["doctor", "--json"], site);
		const { checks } = JSON.parse(stdout) as {
			checks: Array<{ id: string; status: string; details: string[]; fix?: string }>;
		};
		expect(checks.find((check) => check.id === "schema")?.status).toBe("ok");
		expect(checks.find((check) => check.id === "release-fields")).toEqual({
			id: "release-fields",
			title: "Release fields",
			status: "warn",
			details: [
				"Add comics.early_access_at (datetime, indexed)",
				"Add series.release_schedule (string)",
				"Add series.hiatus_until (datetime)",
			],
			fix: "Run `emdash-webcomic migrate`.",
		});
	});

	it("doctor leaves the release fields out when emdash-releases isn't installed", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series"] });
		dropReleaseFields(site);
		const { stdout } = await run(["doctor", "--json"], site);
		const { checks } = JSON.parse(stdout) as { checks: Array<{ id: string; status: string }> };
		expect(checks.map((check) => check.id)).not.toContain("release-fields");
		expect(checks.find((check) => check.id === "schema")?.status).toBe("ok");
	});

	it("migrate adds the release fields, after a dry run that changes nothing", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series", "mm-releases"] });
		dropReleaseFields(site);
		const dry = await run(["migrate", "--dry-run"], site);
		expect(dry.code).toBe(0);
		expect(dry.stdout).toContain("1. Add comics.early_access_at (datetime, indexed)");
		expect(dry.stdout).toContain("2. Add series.release_schedule (string)");
		expect(dry.stdout).toContain("3. Add series.hiatus_until (datetime)");
		expect(site.log.every((entry) => entry.startsWith("GET "))).toBe(true);

		const applied = await run(["migrate", "--yes"], site);
		expect(applied.code).toBe(0);
		expect(site.collections.get("comics")?.fields.at(-1)).toMatchObject({
			slug: "early_access_at",
			type: "datetime",
			indexed: true,
		});
		expect(site.collections.get("series")?.fields.map((field) => field.slug)).toEqual(
			expect.arrayContaining(["release_schedule", "hiatus_until"]),
		);
		const again = await run(["doctor", "--json"], site);
		const { checks } = JSON.parse(again.stdout) as {
			checks: Array<{ id: string; status: string }>;
		};
		expect(checks.find((check) => check.id === "release-fields")?.status).toBe("ok");
	});
});

describe("with reader accounts and early access", () => {
	const PHASE2 = [
		"mm-comics",
		"mm-series",
		"mm-releases",
		"mm-payments",
		"mm-readers",
		"mm-bookmarks",
	];
	type Checks = Array<{ id: string; status: string; details: string[]; fix?: string }>;

	function withReaders(middleware?: string) {
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({ dependencies: { "@matterandmotion/emdash-readers": "file:x.tgz" } }),
		);
		if (middleware !== undefined) writeFileSync(join(dir, "src/middleware.ts"), middleware);
	}

	function earlySite() {
		const site = createFakeSite({ plugins: PHASE2 });
		site.content.set("series", [
			{
				id: "s1",
				slug: "lighthouse",
				status: "published",
				data: { early_access_days: 7, early_access_tier: "supporter" },
			},
			{ id: "s2", slug: "side", status: "published", data: { early_access_days: 0 } },
		]);
		return site;
	}

	async function doctor(site: ReturnType<typeof createFakeSite>) {
		const { code, stdout } = await run(["doctor", "--json"], site);
		const { checks } = JSON.parse(stdout) as { checks: Checks };
		return { code, checks, byId: (id: string) => checks.find((check) => check.id === id) };
	}

	it("fails when emdash-readers is installed and the middleware doesn't call readerGuard()", async () => {
		withReaders(
			'import { defineMiddleware } from "astro:middleware";\n// readerGuard() comes later\nexport const onRequest = defineMiddleware((_, next) => next());\n',
		);
		const { code, byId } = await doctor(earlySite());
		expect(code).toBe(1);
		expect(byId("reader-guard")).toMatchObject({ status: "fail" });
		expect(byId("reader-guard")?.details[0]).toContain("doesn't call readerGuard()");
	});

	it("fails when emdash-readers is installed and there's no middleware at all", async () => {
		withReaders();
		const { byId } = await doctor(earlySite());
		expect(byId("reader-guard")?.status).toBe("fail");
		expect(byId("reader-guard")?.details[0]).toContain("has no src/middleware.ts");
	});

	it("passes the template's own middleware", async () => {
		withReaders(
			readFileSync(
				new URL("../../../templates/webcomic/src/middleware.ts", import.meta.url),
				"utf8",
			),
		);
		const { byId } = await doctor(earlySite());
		expect(byId("reader-guard")?.status).toBe("ok");
	});

	it("has no reader-guard check without emdash-readers in the project", async () => {
		const { byId } = await doctor(earlySite());
		expect(byId("reader-guard")).toBeUndefined();
	});

	it("checks reader sign-in, and early access's plugins and tiers", async () => {
		const site = earlySite();
		site.emailAvailable = false;
		site.paymentProblems = ["Add a Stripe API key to take payments."];
		const { byId } = await doctor(site);
		expect(byId("plugins")?.details).toEqual(
			expect.arrayContaining(["mm-payments: active", "mm-readers: active", "mm-bookmarks: active"]),
		);
		expect(byId("reader-sign-in")).toMatchObject({ status: "warn" });
		expect(byId("reader-sign-in")?.details.join(" ")).toContain("can't send email yet");
		const early = byId("early-access");
		expect(early).toMatchObject({ status: "warn", fix: "Run `emdash-webcomic migrate`." });
		expect(early?.details).toEqual([
			'series "lighthouse" asks for the tier "supporter", which emdash-payments doesn\'t have, so nobody can read those comics early.',
			"emdash-payments: Add a Stripe API key to take payments.",
		]);
		// Reads only: GETs, and payments' read-only admin routes.
		expect(
			site.log.every(
				(entry) =>
					entry.startsWith("GET ") ||
					["POST plugins/mm-payments/tiers/list", "POST plugins/mm-payments/overview"].includes(
						entry,
					),
			),
		).toBe(true);
	});

	it("fails reader sign-in when the provider isn't registered", async () => {
		const site = earlySite();
		site.authProviders = [];
		const { byId } = await doctor(site);
		expect(byId("reader-sign-in")).toMatchObject({ status: "fail" });
	});

	it("warns when early access lacks payments or readers", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-series", "mm-releases"] });
		const { byId } = await doctor(site);
		const early = byId("early-access");
		expect(early?.status).toBe("warn");
		expect(early?.details.join(" ")).toContain("without emdash-payments");
		expect(early?.details.join(" ")).toContain("without emdash-readers");
		expect(byId("reader-sign-in")).toBeUndefined();
	});

	it("warns when supporter emails are on and the site has no address", async () => {
		const site = createFakeSite({ plugins: [...PHASE2, "mm-notify", "mm-supporter-emails"] });
		site.siteOrigin = null;
		const { byId } = await doctor(site);
		expect(byId("plugins")?.details).toContain("mm-supporter-emails: active");
		const emails = byId("supporter-emails");
		expect(emails).toMatchObject({ status: "warn" });
		expect(emails?.details.join(" ")).toContain("No site address is set");
		expect(emails?.fix).toContain("EMDASH_SITE_URL");
		expect(site.log).toContain("GET settings/domain");

		site.siteOrigin = "https://comic.example";
		const again = await doctor(site);
		expect(again.byId("supporter-emails")).toMatchObject({
			status: "ok",
			details: ["Links in supporter emails go to https://comic.example."],
		});
	});

	it("warns when supporter emails lack a plugin they join, and skips the check without them", async () => {
		const site = createFakeSite({ plugins: ["mm-comics", "mm-releases", "mm-supporter-emails"] });
		const { byId } = await doctor(site);
		expect(byId("supporter-emails")?.status).toBe("warn");
		expect(byId("supporter-emails")?.details[0]).toContain(
			"without emdash-payments, emdash-notify",
		);

		const without = createFakeSite({ plugins: [...PHASE2, "mm-notify"] });
		without.siteOrigin = null;
		const result = await doctor(without);
		expect(result.byId("supporter-emails")).toBeUndefined();
		expect(without.log).not.toContain("GET settings/domain");
	});

	it("migrate reserves the plugins' pages and creates the missing tier, after a dry run", async () => {
		const site = earlySite();
		const dry = await run(["migrate", "--dry-run"], site);
		expect(dry.code).toBe(0);
		expect(dry.stdout).toContain(
			'Set mm-series reservedSlugs from (empty) to "_emdash, account, archive, early, search, sign-in, sign-out"',
		);
		expect(dry.stdout).toContain(
			'Create the supporter tier "supporter" in emdash-payments at rank 1 (named by series "lighthouse")',
		);
		expect(site.tiers).toEqual([]);

		const applied = await run(["migrate", "--yes"], site);
		expect(applied.code).toBe(0);
		expect(site.tiers).toEqual([{ slug: "supporter", name: "Supporter", rank: 1 }]);
		const { byId } = await doctor(site);
		expect(byId("early-access")).toMatchObject({
			status: "ok",
			details: ["Tiers: supporter", 'Early access asks for: supporter (series "lighthouse")'],
		});
		const again = await run(["migrate", "--yes"], site);
		expect(again.stdout).toContain("Nothing to change.");
	});

	it("ranks the tiers it creates on a site without any in a stable order", async () => {
		const site = earlySite();
		const releases = site.settings.get("mm-releases");
		if (releases) releases.values.defaultTier = "gold-tier";
		const applied = await run(["migrate", "--yes"], site);
		expect(applied.code).toBe(0);
		expect(site.tiers).toEqual([
			{ slug: "gold-tier", name: "Gold tier", rank: 1 },
			{ slug: "supporter", name: "Supporter", rank: 2 },
		]);
	});

	// Review finding S-1: a tier created at rank 1 next to an existing rank-1
	// tier opened its comics to every reader who paid for the old one.
	it("leaves a missing tier to the creator once payments has tiers, and doctor keeps warning", async () => {
		const site = earlySite();
		site.tiers = [{ slug: "supporter", name: "Supporter", rank: 1 }];
		site.content.set("series", [
			{
				id: "s1",
				slug: "lighthouse",
				status: "published",
				data: { early_access_days: 7, early_access_tier: "gold" },
			},
		]);
		const releases = site.settings.get("mm-releases");
		if (releases) releases.values.defaultTier = "supporter";
		const dry = await run(["migrate", "--dry-run"], site);
		expect(dry.stdout).not.toContain("Create the supporter tier");
		expect(dry.stdout).toContain("To do by hand:");
		expect(dry.stdout).toContain(
			'Add the supporter tier "gold" in the admin (Payments → Tiers), named by series "lighthouse", and rank it against your other tiers (supporter)',
		);

		const applied = await run(["migrate", "--yes"], site);
		expect(applied.code).toBe(0);
		expect(site.tiers).toEqual([{ slug: "supporter", name: "Supporter", rank: 1 }]);
		expect(site.log).not.toContain("POST plugins/mm-payments/tiers/save");

		const { byId } = await doctor(site);
		const early = byId("early-access");
		expect(early?.status).toBe("warn");
		expect(early?.details).toContain(
			'series "lighthouse" asks for the tier "gold", which emdash-payments doesn\'t have, so nobody can read those comics early.',
		);
		expect(early?.fix).toContain("Payments → Tiers");
		expect(early?.fix).not.toContain("migrate`.");
	});

	it("checks that mm-payments is the last purge target", async () => {
		withReaders(
			readFileSync(
				new URL("../../../templates/webcomic/src/middleware.ts", import.meta.url),
				"utf8",
			),
		);
		writeFileSync(
			join(dir, "astro.config.mjs"),
			readFileSync(
				new URL("../../../templates/webcomic/astro.config.mjs", import.meta.url),
				"utf8",
			),
		);
		const template = await doctor(earlySite());
		expect(template.byId("purge-order")).toMatchObject({
			status: "ok",
			details: ["purgeTargets: mm-bookmarks, mm-notify, mm-payments (mm-payments last)"],
		});

		writeFileSync(
			join(dir, "astro.config.mjs"),
			'// purgeTargets: ["mm-notify"]\nreaders({ purgeTargets: ["mm-bookmarks", "mm-payments", "mm-notify"] });\n',
		);
		const early = await doctor(earlySite());
		expect(early.byId("purge-order")).toMatchObject({
			status: "warn",
			fix: "List mm-payments last in purgeTargets.",
		});
		expect(early.byId("purge-order")?.details[0]).toContain("before mm-notify");
	});

	describe("on a site that isn't local", () => {
		const URL_REMOTE = "https://comic.example";

		async function remoteDoctor(
			site: ReturnType<typeof createFakeSite>,
			env: Record<string, string> = {},
		) {
			let stdout = "";
			const code = await main(["doctor", "--json", "--url", URL_REMOTE], {
				stdout: (text) => {
					stdout += text;
				},
				stderr: () => {},
				interactive: false,
				prompt: async () => "",
				cwd: dir,
				env: { EMDASH_TOKEN: site.token, XDG_CONFIG_HOME: join(dir, "config"), ...env },
				fetch: site.fetch,
			});
			const { checks } = JSON.parse(stdout) as { checks: Checks };
			return { code, byId: (id: string) => checks.find((check) => check.id === id) };
		}

		it("warns when a Node site's sign-in limits can't see client addresses (review S-8)", async () => {
			withReaders("");
			const site = earlySite();
			const node = await remoteDoctor(site);
			expect(node.byId("client-addresses")).toMatchObject({ status: "warn" });
			expect(node.byId("client-addresses")?.fix).toContain("EMDASH_TRUSTED_PROXY_HEADERS");

			site.cloudflare = true;
			const cloudflare = await remoteDoctor(site);
			expect(cloudflare.byId("client-addresses")?.status).toBe("ok");

			site.cloudflare = false;
			const set = await remoteDoctor(site, { EMDASH_TRUSTED_PROXY_HEADERS: "x-forwarded-for" });
			expect(set.byId("client-addresses")).toMatchObject({
				status: "ok",
				details: [
					"EMDASH_TRUSTED_PROXY_HEADERS is x-forwarded-for here; the server needs the same.",
				],
			});

			writeFileSync(
				join(dir, "astro.config.mjs"),
				'export default { trustedProxyHeaders: ["x-real-ip"] };\n',
			);
			const config = await remoteDoctor(site);
			expect(config.byId("client-addresses")?.status).toBe("ok");
		});

		it("has no sign-in limits check without emdash-readers, or on a local site", async () => {
			const site = earlySite();
			expect((await remoteDoctor(site)).byId("client-addresses")).toBeUndefined();
			withReaders("");
			expect((await doctor(site)).byId("client-addresses")).toBeUndefined();
		});
	});
});

describe("the API client", () => {
	it("signs in through the dev bypass and sends the session cookie", async () => {
		const requests: Array<{ url: string; cookie: string | null }> = [];
		const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			requests.push({ url, cookie: new Headers(init?.headers).get("Cookie") });
			if (url.endsWith("/auth/dev-bypass")) {
				const headers = new Headers();
				headers.append("Set-Cookie", "astro-session=abc; Path=/; HttpOnly");
				return new Response(null, { status: 200, headers });
			}
			return new Response(JSON.stringify({ success: true, data: { id: "u", role: 50 } }));
		}) as typeof fetch;
		const site = new Site({ url: "http://localhost:4321/", devBypass: true, fetch: fakeFetch });
		await site.me();
		await site.me();
		expect(requests.map((r) => [r.url, r.cookie])).toEqual([
			["http://localhost:4321/_emdash/api/auth/dev-bypass", null],
			["http://localhost:4321/_emdash/api/auth/me", "astro-session=abc"],
			["http://localhost:4321/_emdash/api/auth/me", "astro-session=abc"],
		]);
	});

	it("says when the site still needs setting up, or isn't EmDash", async () => {
		const setup = new Site({
			url: "http://localhost:4321",
			devBypass: true,
			fetch: (async () => new Response(null, { status: 409 })) as typeof fetch,
		});
		await expect(setup.me()).rejects.toThrow(/isn't set up yet/);
		const notEmDash = new Site({
			url: "http://localhost:4321",
			token: "t",
			fetch: (async () => new Response("<html></html>")) as typeof fetch,
		});
		await expect(notEmDash.me()).rejects.toThrow(/Is http:\/\/localhost:4321 an EmDash site/);
		const missing = new Site({
			url: "http://localhost:4321",
			token: "t",
			fetch: (async () =>
				new Response(
					JSON.stringify({ error: { code: "NOT_FOUND", message: "No such collection" } }),
					{
						status: 404,
					},
				)) as typeof fetch,
		});
		expect(await missing.collection("comics")).toBeNull();
		await expect(missing.me()).rejects.toEqual(
			new SiteError("No such collection", 404, "NOT_FOUND"),
		);
	});
});
