#!/usr/bin/env node
// End to end: reader accounts and early access on the webcomic template's dev
// server.
//
//   node e2e/early-access.mjs --start          # starts `astro dev` on port 5091, fresh database
//   node e2e/early-access.mjs --start --port 5262   # on another port
//   node e2e/early-access.mjs --base http://127.0.0.1:5091   # a dev server you started
//
// It signs a reader up through emdash-readers, reading the link from EmDash's
// console email (which only exists under `astro dev` since EmDash 1.7.0), and
// checks that:
// - the reader guard keeps the reader out of the media API and the admin;
// - a scheduled comic in early access is refused to anonymous visitors and to
//   the reader, without showing its title, pages or transcript;
// - with a supporter membership the reader can read it, and once it's
//   published the early link redirects to the public page, under the comic's
//   own series whatever the address says (`/early/%2Fevil.example/<slug>`
//   included);
// - everything a reader can't open (not open yet, no tier, another series,
//   no such comic) is the same locked page, with nothing about the comic.
//
// emdash-payments has no route that grants a membership by hand, so the
// fixture saves the tier through the plugin's own `tiers/save` route and
// writes the reader's Patreon-style customer and membership straight into the
// dev database's plugin storage (`_plugin_storage`), shaped as the plugin
// stores them. A started server's database is .e2e/early-access/data.db in the
// template; with --base, set E2E_DATABASE to the server's data.db.
//
// Exit code: 0 when every check passes, 1 otherwise.
import { DatabaseSync } from "node:sqlite";
import {
	checker,
	clearDevEmails,
	devAdminToken,
	devEmails,
	isNoStore,
	Jar,
	parseCli,
	pngBytes,
	request,
	sleep,
	startDevServer,
} from "./lib.mjs";

const cli = parseCli();
const server = cli.start
	? await startDevServer({ port: cli.port, dataDir: ".e2e/early-access" })
	: null;
const base = server?.base ?? cli.base;
const databasePath = server ? `${server.dataDir}data.db` : process.env.E2E_DATABASE;
const { check, summary } = checker();
const stamp = Date.now().toString(36);
const DAY = 86_400_000;
const SERIES = "the-lighthouse"; // seed: 7 days of early access, tier "supporter"
const TIER = "supporter";
const PATREON_TIER = "900001";

/** Strings that must never reach anyone without access. */
const canary = {
	title: `Canary title ${stamp}`,
	transcript: `Canary transcript ${stamp}`,
	alt: `Canary alt ${stamp}`,
	file: `canary-${stamp}.png`,
};

let admin;

async function upload(name) {
	const form = new FormData();
	form.append("file", new Blob([pngBytes(`${name}-${stamp}`)], { type: "image/png" }), name);
	form.append("alt", canary.alt);
	const response = await fetch(`${base}/_emdash/api/media`, {
		method: "POST",
		headers: { authorization: `Bearer ${admin}`, "x-emdash-request": "1" },
		body: form,
	});
	const json = await response.json();
	const item = json?.data?.item;
	if (!item) throw new Error(`upload ${name}: ${response.status} ${JSON.stringify(json)}`);
	return item;
}

/** A comic page's image field value, as the comic pages widget saves it. */
function imageValue(item, alt) {
	return {
		id: item.id,
		provider: "local",
		alt,
		filename: item.filename,
		mimeType: item.mimeType,
		meta: { ...(item.meta ?? {}), storageKey: item.storageKey },
		...(typeof item.width === "number" ? { width: item.width } : {}),
		...(typeof item.height === "number" ? { height: item.height } : {}),
	};
}

async function api(method, path, json) {
	const r = await request(base, method, `/_emdash/api/${path}`, {
		bearer: admin,
		csrf: true,
		json,
	});
	if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${r.text.slice(0, 300)}`);
	return r.json?.data;
}

/** Creates a comic in the series and schedules it at `releaseAt`. */
async function scheduledComic(slug, releaseAt, page) {
	const created = await api("POST", "content/comics", {
		slug,
		data: {
			title: canary.title,
			series: SERIES,
			pages: [
				{ image: imageValue(page, canary.alt), alt: canary.alt, transcript: canary.transcript },
			],
		},
	});
	const id = created?.item?.id;
	if (!id) throw new Error(`create ${slug}: ${JSON.stringify(created)}`);
	await api("POST", `content/comics/${id}/schedule`, { scheduledAt: releaseAt.toISOString() });
	return id;
}

/**
 * Waits until emdash-releases' hub route (administrators only) answers
 * `state` for the comic: hooks run after the response, and every reader
 * without access sees the same locked page whatever the state.
 */
async function windowState(slug, state) {
	let last;
	for (let i = 0; i < 40; i++) {
		last = (await api("POST", "plugins/mm-releases/gated/entry", { collection: "comics", slug }))
			?.state;
		if (last === state) return last;
		await sleep(250);
	}
	return last;
}

/** The locked page's own part, without the sign-in link's `next` and the panel's random ID. */
function lockedPart(text, path) {
	return text
		.slice(text.indexOf('data-testid="early"'), text.indexOf("</main>"))
		.replace(/mm-payments-locked-[a-z0-9]{6}/g, "")
		.replaceAll(encodeURIComponent(path), "");
}

/** Waits for a page until `test(response)` holds (hooks run after the response). */
async function eventually(path, test, opts = {}) {
	let last;
	for (let i = 0; i < 40; i++) {
		last = await request(base, "GET", path, opts);
		if (test(last)) return last;
		await sleep(250);
	}
	return last;
}

/** The canary strings, and the image's storage key, that `text` contains. */
const leaks = (text) =>
	[canary.title, canary.transcript, canary.alt, canary.file, canary.storageKey].filter(
		(value) => value && text.includes(value),
	);

/** The newest sign-in email for `email`. */
async function signInToken(email) {
	for (let i = 0; i < 40; i++) {
		const mails = (await devEmails(base, admin)).filter((m) => m.message.to === email);
		const text = mails.at(-1)?.message.text ?? "";
		const token = text.match(/\/sign-in\?token=([A-Za-z0-9_-]+)/)?.[1];
		if (token) return token;
		await sleep(150);
	}
	return null;
}

/** Writes a document into a plugin's storage, as the plugin itself would. */
function writePluginDocument(db, pluginId, collection, id, data) {
	db.prepare(
		"INSERT OR REPLACE INTO _plugin_storage (plugin_id, collection, id, data) VALUES (?, ?, ?, ?)",
	).run(pluginId, collection, id, JSON.stringify(data));
}

let exitCode = 0;
try {
	if (!databasePath) throw new Error("Pass --start, or set E2E_DATABASE with --base.");
	admin = await devAdminToken(base);

	console.log("\n# Fixture: two scheduled comics in The Lighthouse");
	const page = await upload(canary.file);
	canary.storageKey = page.storageKey;
	const now = Date.now();
	const openSlug = `early-open-${stamp}`;
	const laterSlug = `early-later-${stamp}`;
	// Released in 3 days with 7 days of early access: open now.
	const openId = await scheduledComic(openSlug, new Date(now + 3 * DAY), page);
	// Released in 10 days: early access opens in 3 days.
	await scheduledComic(laterSlug, new Date(now + 10 * DAY), page);
	const openPath = `/early/${SERIES}/${openSlug}`;
	const laterPath = `/early/${SERIES}/${laterSlug}`;
	const opened = await windowState(openSlug, "open");
	const waiting = await windowState(laterSlug, "not-yet");
	check(
		"emdash-releases opened one early-access window and holds the other",
		opened === "open" && waiting === "not-yet",
		{ opened, waiting },
	);
	const anonOpen = await request(base, "GET", openPath);

	console.log("\n# Anonymous visitors");
	{
		check(
			`${openPath}: the sign-in state, no-store`,
			anonOpen.text.includes('data-testid="early-locked"') &&
				anonOpen.text.includes('data-signed-in="false"') &&
				anonOpen.text.includes(`/sign-in?next=${encodeURIComponent(openPath)}`) &&
				isNoStore(anonOpen),
		);
		check(
			`${openPath}: no title, transcript or image`,
			leaks(anonOpen.text).length === 0,
			leaks(anonOpen.text),
		);
		check(`${openPath}: no comic pages at all`, !/class="mm-comic__page/.test(anonOpen.text));
		// Not open yet, another series and no such comic: the same locked page.
		const same = lockedPart(anonOpen.text, openPath);
		for (const path of [
			laterPath,
			`/early/night-shift/${openSlug}`,
			`/early/${SERIES}/no-such-comic-${stamp}`,
		]) {
			const r = await request(base, "GET", path);
			check(
				`${path}: the same locked page, 200, no-store, nothing leaks`,
				r.status === 200 &&
					r.text.includes('data-testid="early-locked"') &&
					lockedPart(r.text, path) === same &&
					isNoStore(r) &&
					leaks(r.text).length === 0,
				r.status,
			);
		}
		const index = await request(base, "GET", "/early");
		check(
			"/early: sign-in prompt, no list, no-store",
			index.text.includes('data-testid="early-index-sign-in"') &&
				!index.text.includes('data-testid="early-index-list"') &&
				!index.text.includes('data-testid="early-index-locked"') &&
				isNoStore(index) &&
				leaks(index.text).length === 0,
		);
		const publicPage = await request(base, "GET", `/${SERIES}/${openSlug}`);
		check("the public comic page is a 404 before release", publicPage.status === 404);
		for (const path of ["/", "/archive", `/${SERIES}`, "/feed.xml", "/sitemap.xml"]) {
			const r = await request(base, "GET", path);
			check(
				`${path}: nothing about the scheduled comics`,
				leaks(r.text).length === 0 && !r.text.includes(openSlug),
				leaks(r.text),
			);
		}
		const series = await request(base, "GET", `/${SERIES}`);
		check(
			`/${SERIES}: schedule and next-release countdown`,
			series.text.includes('data-testid="release-schedule"') &&
				series.text.includes('data-testid="next-release"'),
		);
	}

	console.log("\n# A reader signs up");
	const email = `reader-${stamp}@example.test`;
	const jar = new Jar();
	{
		await clearDevEmails(base, admin);
		const sent = await request(base, "POST", "/_emdash/api/auth/readers/send", {
			form: { email, next: openPath },
		});
		check("the sign-in form posts to check-email", sent.status === 303, sent.status);
		const token = await signInToken(email);
		check("a sign-in link arrives in the console email", Boolean(token));
		const confirm = await request(base, "GET", `/sign-in?token=${token}`);
		check(
			"the link opens a confirm button in the site's layout, no-store",
			confirm.text.includes('data-readers="confirm"') &&
				confirm.text.includes('data-testid="reader-page"') &&
				confirm.text.includes('class="site-header"') &&
				isNoStore(confirm),
		);
		const verify = await request(base, "POST", "/_emdash/api/auth/readers/verify", {
			form: { token: token ?? "" },
			jar,
		});
		check(
			"confirming signs in and goes back to the early-access page",
			verify.status === 303 && verify.location === openPath && Boolean(jar.get("astro-session")),
			{ status: verify.status, location: verify.location },
		);
		const account = await request(base, "GET", "/account", { jar });
		check(
			"/account shows the reader in the site's layout, no-store",
			account.status === 200 &&
				account.text.includes(`data-reader-email="${email}"`) &&
				account.text.includes('data-testid="reader-page"') &&
				isNoStore(account),
		);
	}

	console.log("\n# The reader guard");
	{
		const media = await request(base, "GET", "/_emdash/api/media", { jar });
		check(
			"/_emdash/api/media: 403 for the reader",
			media.status === 403 && media.headers.get("x-reader-guard") === "blocked",
			media.status,
		);
		const item = await request(base, "GET", `/_emdash/api/media/${page.id}`, { jar });
		check("/_emdash/api/media/<id>: 403 for the reader", item.status === 403, item.status);
		const adminPage = await request(base, "GET", "/_emdash/admin", { jar });
		check("/_emdash/admin: 403 for the reader", adminPage.status === 403, adminPage.status);
		// EmDash answers MCP over a session with 401 before the guard runs; the
		// guard's 403 matters for a reader's bearer token (the leak suite's job).
		const mcp = await request(base, "POST", "/_emdash/api/mcp", { jar, json: {} });
		check("/_emdash/api/mcp: refused for the reader", [401, 403].includes(mcp.status), mcp.status);
		const adminMedia = await request(base, "GET", "/_emdash/api/media", { bearer: admin });
		check("the admin still lists media", adminMedia.status === 200, adminMedia.status);
		const home = await request(base, "GET", "/", { jar });
		check(
			"the header has the account link and no admin link for the reader",
			home.text.includes('data-testid="account-link"') && !home.text.includes("nav-admin"),
		);
	}

	console.log("\n# Signed in, not a supporter");
	{
		const locked = await request(base, "GET", openPath, { jar });
		check(
			`${openPath}: the support prompt, no-store`,
			locked.text.includes('data-testid="early-locked"') &&
				locked.text.includes('data-signed-in="true"') &&
				locked.text.includes('data-mm-payments="locked-support"') &&
				locked.text.includes('href="/support"') &&
				isNoStore(locked),
		);
		check(
			`${openPath}: nothing leaks to the reader`,
			leaks(locked.text).length === 0,
			leaks(locked.text),
		);
		const index = await request(base, "GET", "/early", { jar });
		check(
			"/early: one comic for supporters, without its title",
			index.text.includes('data-testid="early-index-locked"') &&
				/One comic is in early access/.test(index.text) &&
				leaks(index.text).length === 0 &&
				isNoStore(index),
		);
	}

	console.log("\n# A supporter");
	{
		const saved = await api("POST", "plugins/mm-payments/tiers/save", {
			slug: TIER,
			name: "Supporter",
			rank: 1,
			patreonTiers: [PATREON_TIER],
		});
		check("tiers/save stores the supporter tier", saved?.ok === true, saved);
		const users = await api("GET", `admin/users?search=${encodeURIComponent(email)}`);
		const user = users?.items?.find((u) => u.email === email);
		check(
			"the reader is a Subscriber with a verified email",
			user?.role === 10 && user?.emailVerified === true,
			user,
		);
		const db = new DatabaseSync(databasePath);
		db.exec("PRAGMA busy_timeout = 5000");
		const at = new Date().toISOString();
		const customer = `patreon:e2e-${stamp}`;
		writePluginDocument(db, "mm-payments", "customers", customer, {
			provider: "patreon",
			providerId: `e2e-${stamp}`,
			email,
			userId: user?.id ?? null,
			createdAt: at,
			updatedAt: at,
		});
		writePluginDocument(db, "mm-payments", "grants", `patreon:member-${stamp}`, {
			provider: "patreon",
			kind: "membership",
			sourceId: `member-${stamp}`,
			customer,
			refs: [`patreon:${PATREON_TIER}`],
			status: "active",
			providerStatus: "active_patron",
			validUntil: new Date(Date.now() + 30 * DAY).toISOString(),
			periodEnd: new Date(Date.now() + 30 * DAY).toISOString(),
			cancelAtPeriodEnd: false,
			sourceUpdatedAt: Date.now(),
			createdAt: at,
			updatedAt: at,
		});
		db.close();

		const open = await request(base, "GET", openPath, { jar });
		check(
			`${openPath}: the comic, for the supporter, no-store`,
			open.status === 200 &&
				open.text.includes('data-testid="early-comic"') &&
				open.text.includes(canary.title) &&
				open.text.includes(canary.transcript) &&
				/class="mm-comic__page"[\s\S]*<img/.test(open.text) &&
				isNoStore(open),
			open.status,
		);
		check(
			`${openPath}: the early-access banner with the public date`,
			open.text.includes('data-testid="early-banner"') && /public on/.test(open.text),
		);
		const index = await request(base, "GET", "/early", { jar });
		check(
			"/early lists the comic for the supporter",
			index.text.includes('data-testid="early-index-list"') &&
				index.text.includes(`href="${openPath}"`) &&
				!index.text.includes(laterSlug) &&
				isNoStore(index),
		);
		const later = await request(base, "GET", laterPath, { jar });
		check(
			`${laterPath}: locked for the supporter until early access starts, nothing leaks`,
			later.status === 200 &&
				later.text.includes('data-testid="early-locked"') &&
				!later.text.includes('data-testid="early-comic"') &&
				leaks(later.text).length === 0,
		);
		const elsewhere = await request(base, "GET", `/early/night-shift/${openSlug}`, { jar });
		check(
			"the comic under another series: locked for the supporter too",
			elsewhere.status === 200 &&
				elsewhere.text.includes('data-testid="early-locked"') &&
				leaks(elsewhere.text).length === 0,
		);
		const anon = await request(base, "GET", openPath);
		check(
			`${openPath}: still locked for anonymous visitors`,
			anon.text.includes('data-state="locked"') && leaks(anon.text).length === 0,
		);
	}

	console.log("\n# Release");
	{
		await api("POST", `content/comics/${openId}/publish`, {});
		const early = await eventually(openPath, (r) => r.status === 302, { jar });
		check(
			"after release the early link redirects to the public page, no-store",
			early.status === 302 && early.location === `/${SERIES}/${openSlug}` && isNoStore(early),
			{ status: early.status, location: early.location },
		);
		const publicPage = await request(base, "GET", `/${SERIES}/${openSlug}`);
		check(
			"the public page shows the comic",
			publicPage.status === 200 && publicPage.text.includes(canary.title),
		);
		// Review finding S-3: the redirect used the address's series segment, so
		// these sent readers to another site (//evil.example/<slug>).
		for (const segment of [
			"night-shift",
			"%2Fevil.example",
			"%5Cevil.example",
			"%09%2Fevil.example",
			"%2F%2Fevil.example",
		]) {
			const r = await request(base, "GET", `/early/${segment}/${openSlug}`);
			check(
				`/early/${segment}/<released>: redirects to /${SERIES}/<slug>, no-store`,
				r.status === 302 && r.location === `/${SERIES}/${openSlug}` && isNoStore(r),
				{ status: r.status, location: r.location },
			);
		}
	}

	console.log("\n# Signing out");
	{
		const out = await request(base, "POST", "/sign-out", { jar, form: {} });
		check("POST /sign-out signs out", out.status === 303, out.status);
		const after = await request(base, "GET", laterPath, { jar });
		check(
			"signed out, the reader sees the anonymous state again",
			after.text.includes('data-testid="early-locked"') &&
				after.text.includes('data-signed-in="false"'),
		);
	}
} catch (error) {
	console.error(error);
	exitCode = 1;
} finally {
	const { passed, failed } = summary();
	console.log(`\n${passed} passed, ${failed} failed`);
	if (failed > 0) exitCode = 1;
	if (exitCode !== 0 && server)
		console.error(`\nServer output (tail):\n${server.output().slice(-4000)}`);
	if (server && !cli.keep) server.stop();
}
process.exit(exitCode);
