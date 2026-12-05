#!/usr/bin/env node
// Starts the built Node server on a fresh database and checks the public pages.
// Run `pnpm build` first. Exits non-zero on the first failure.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { accountChecks } from "./smoke-account.mjs";
import { createFixture, earlyAccessChecks } from "./smoke-early.mjs";
import { supportChecks } from "./smoke-support.mjs";

const port = process.env.PORT ?? "4931";
const base = `http://127.0.0.1:${port}`;
// The site must be built with EMDASH_DATA_DIR=.smoke (the root `smoke` script
// does that). Start from an empty database and uploads folder every run.
const dataDir = ".smoke";
rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true });

const server = spawn(process.execPath, ["./dist/server/entry.mjs"], {
	env: {
		...process.env,
		HOST: "127.0.0.1",
		PORT: port,
		EMDASH_SITE_URL: base,
	},
	stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
server.stdout.on("data", (chunk) => (output += chunk));
server.stderr.on("data", (chunk) => (output += chunk));

const checks = [
	["/", 200, /data-testid="comic"/],
	["/the-lighthouse", 200, /Arrival[\s\S]*The Storm/],
	["/the-lighthouse/the-keeper", 200, /rel="prev"[\s\S]*rel="next"[\s\S]*Transcript/],
	["/the-lighthouse/fog", 200, /<img/],
	["/night-shift/the-keeper", 301, null, "/the-lighthouse/the-keeper"],
	["/comic/fog", 301, null, "/the-lighthouse/fog"],
	// Reader components (emdash-comics): GIF pages stay untransformed, the last
	// page links to the next comic, which is prefetched.
	[
		"/night-shift/blink",
		200,
		/class="mm-comic__page"[^>]*><img src="\/_emdash\/api\/media\/file\/[^"]+\.gif"(?![^>]*srcset)/,
	],
	[
		"/the-lighthouse/fog",
		200,
		/rel="next"[^>]*><img[\s\S]*<link rel="prefetch" href="\/the-lighthouse\/first-wave"/,
	],
	["/archive", 200, /class="mm-archive[\s\S]*Coffee/],
	// Portable Text blocks (emdash-comics componentsEntry) in a news post.
	[
		"/posts/night-shift-starts",
		200,
		/mm-comic-embed[\s\S]*href="\/night-shift\/blink"[\s\S]*mm-character-card/,
	],
	["/sitemap.xml", 200, /\/the-lighthouse\/fog</],
	// Comic pages (emdash-series, emdash-engagement, EmDash comments): structured
	// data from the series plugin, the like button and the comment form.
	[
		"/the-lighthouse/the-keeper",
		200,
		/<script type="application\/ld\+json"[^>]*>[^<]*CreativeWork[\s\S]*class="mm-engagement"[\s\S]*id="comments"[\s\S]*ec-comment-form/,
	],
	["/", 200, /<link[^>]*rel="alternate"[^>]*href="\/feed\.xml"/],
	// Feeds (emdash-feeds): every series, one series, news.
	[
		"/feed.xml",
		200,
		/^(?=[\s\S]*<rss)(?=[\s\S]*\/night-shift\/blink<)(?=[\s\S]*\/the-lighthouse\/fog<)(?=[\s\S]*<enclosure )/,
	],
	["/the-lighthouse/feed.xml", 200, /^(?![\s\S]*night-shift)[\s\S]*\/the-lighthouse\/fog/],
	["/no-such-series/feed.xml", 404, null],
	["/rss.xml", 200, /<rss[\s\S]*\/posts\/night-shift-starts/],
	// Email updates (emdash-notify): a choice of every comic or one series.
	["/subscribe", 200, /data-testid="subscribe-form"[\s\S]*value="series:comics:night-shift"/],
	["/subscribe/manage?token=nope", 200, /data-testid="manage-result"/],
	// The middleware only redirects addresses listed in src/legacy-redirects.json.
	["/?p=999999", 200, /data-testid="comic"/],
	// Plugin routes.
	[
		"/_emdash/api/plugins/mm-series/nav?collection=comics&series=the-lighthouse&number=2",
		200,
		/"previous":\{[^}]*"number":1/,
	],
	["/_emdash/api/plugins/mm-engagement/counts?collection=comics&ids=none", 200, /"counts"/],
	// emdash-releases (vendored): the seed gives The Lighthouse a release schedule.
	[
		"/_emdash/api/plugins/mm-releases/status?series=the-lighthouse",
		200,
		/"found":true[\s\S]*"schedule":"Mon, Thu 09:00/,
	],
	["/no-such-series", 404, null],
	["/_emdash/api/content/comics", 401, null],
	// emdash-releases + emdash-payments + emdash-readers (vendored): early
	// access, the reader pages and the reader guard; see smoke-early.mjs.
	["/early", 200, /data-testid="early-index-sign-in"/],
	["/sign-in", 200, /data-readers="email-not-configured"/],
	// emdash-payments' pages (see smoke-support.mjs).
	["/support", 200, /data-testid="support"/],
	["/account/emails/confirm", 200, /data-mm-payments="email-confirm-missing"/],
	["/feed/supporters.xml", 404, null],
	// emdash-payments and emdash-bookmarks: installed, no keys, nothing public.
	["/_emdash/api/plugins/mm-payments/access/me", 401, null, null, "POST"],
	["/_emdash/api/plugins/mm-bookmarks/state", 401, null, null, "POST"],
	// Supporter emails (emdash-notify): the task's run route is for administrators.
	["/_emdash/api/plugins/mm-supporter-emails/run", 401, null, null, "POST"],
	["/_emdash/api/plugins/mm-no-such-plugin/run", 404, null, null, "POST"],
];

async function waitForServer() {
	for (let i = 0; i < 120; i++) {
		try {
			await fetch(`${base}/`);
			return;
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
	}
	throw new Error(`server did not start:\n${output}`);
}

async function runSetupSeed() {
	for (let i = 0; i < 10; i++) {
		const response = await fetch(`${base}/_emdash/api/setup`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-EmDash-Request": "1", Origin: base },
			body: JSON.stringify({
				title: "The Lighthouse",
				tagline: "Demo webcomic",
				includeContent: true,
			}),
		});
		const body = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(`setup failed (${response.status}): ${JSON.stringify(body)}`);
		if (body?.data?.seedComplete !== false) return;
	}
	throw new Error("setup seed did not complete in 10 requests");
}

let failed = false;
try {
	await waitForServer();
	// The first request runs migrations and applies the schema. Sample content comes
	// from the setup wizard's seed step, which may take several requests.
	await fetch(`${base}/`);
	await runSetupSeed();
	// Before the page checks, so cached pages are rendered with it in place.
	const fixture = await createFixture(base, `${dataDir}/data.db`);
	for (const [path, status, pattern, location, method = "GET"] of checks) {
		const response = await fetch(`${base}${path}`, { method, redirect: "manual" });
		const body = await response.text();
		const ok =
			response.status === status &&
			(!pattern || pattern.test(body)) &&
			(!location || new URL(response.headers.get("location") ?? "", base).pathname === location);
		console.log(`${ok ? "ok  " : "FAIL"} ${response.status} ${path}`);
		if (!ok) failed = true;
	}
	// A seeded comic page image must actually be served.
	const page = await (await fetch(`${base}/the-lighthouse/fog`)).text();
	const src = page.match(/<img[^>]+src="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&");
	const image = src ? await fetch(new URL(src, base)) : undefined;
	const imageOk = image?.ok && image.headers.get("content-type")?.startsWith("image/");
	console.log(
		`${imageOk ? "ok  " : "FAIL"} ${image?.status ?? "-"} comic page image ${src ?? "(none)"}`,
	);
	if (!imageOk) failed = true;

	// The webcomic CLI imports comments by writing rows into EmDash's comments
	// table, as EmDash's own WordPress import does. Write one the same way and
	// read it back through EmDash's comment API, so an EmDash update that
	// changes the table fails here.
	const { SqliteDatabase, checkCommentsTable, commentRows, insertStatements } = await import(
		"@matterandmotion/emdash-webcomic-cli"
	);
	const db = new SqliteDatabase(`${dataDir}/data.db`);
	const problem = await checkCommentsTable(db);
	const [comic] = await db.query("SELECT id FROM ec_comics WHERE slug = 'fog'");
	let commentOk = false;
	if (!problem && comic) {
		const rows = commentRows("smoke", "comics", String(comic.id), [
			{
				id: "1",
				author: "Smoke Test",
				email: "smoke@example.test",
				body: "Imported comment",
				date: "2020-01-01T00:00:00.000Z",
				status: "approved",
			},
		]);
		await db.executeBatch(insertStatements(rows));
		const listed = await (await fetch(`${base}/_emdash/api/comments/comics/${comic.id}`)).json();
		// A fresh address: the page itself is in the route cache from the checks above.
		const page = await (await fetch(`${base}/the-lighthouse/fog?after=comment`)).text();
		commentOk =
			listed?.data?.items?.some((item) => item.body === "Imported comment") === true &&
			page.includes("Imported comment");
	}
	console.log(
		`${commentOk ? "ok  " : "FAIL"} imported comment shows through the comment API and on the comic page${problem ? `: ${problem}` : ""}`,
	);
	if (!commentOk) failed = true;

	await earlyAccessChecks(base, fixture, (ok, label) => {
		console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
		if (!ok) failed = true;
	});

	await accountChecks(base, `${dataDir}/data.db`, (ok, label) => {
		console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
		if (!ok) failed = true;
	});

	await supportChecks(base, `${dataDir}/data.db`, fixture, (ok, label) => {
		console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
		if (!ok) failed = true;
	});
} catch (error) {
	console.error(error);
	failed = true;
} finally {
	server.kill();
}
if (failed) {
	console.error(`\nServer output:\n${output.slice(-4000)}`);
	process.exit(1);
}
