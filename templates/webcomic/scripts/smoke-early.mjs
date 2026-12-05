// Smoke checks for reader accounts, early access and route caching on the
// built site (smoke.mjs runs them).
//
// A built site has no dev bypass and no email, so no admin or reader can sign
// in. `createFixture()` writes an administrator and a Subscriber, each with an
// API token, straight into the database (as the comment check in smoke.mjs
// does for comments), then makes the content through the REST API, so
// EmDash's and the plugins' own code paths run: a comic with its own image is
// scheduled three days out, and emdash-releases opens its early-access window
// (The Lighthouse has seven days of early access in the seed). A second comic
// goes through early access and is published, so its early link redirects.
//
// The end-to-end script (e2e/early-access.mjs) covers what needs a session and
// a supporter: sign-up by email, the support prompt, and reading the comic.
import { DatabaseSync } from "node:sqlite";
import { generatePrefixedToken } from "@emdash-cms/auth";

const DAY = 86_400_000;
const SERIES = "the-lighthouse";

/** A 1×1 PNG with a unique text chunk, so the upload has its own bytes. */
function pngBytes(tag) {
	const png = Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
		"base64",
	);
	const text = Buffer.from(`Comment\0${tag}`, "latin1");
	const length = Buffer.alloc(4);
	length.writeUInt32BE(text.length);
	const type = Buffer.from("tEXt");
	let crc = 0xffffffff;
	for (const byte of Buffer.concat([type, text])) {
		let c = (crc ^ byte) & 0xff;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		crc = (crc >>> 8) ^ c;
	}
	const checksum = Buffer.alloc(4);
	checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
	const iend = png.length - 12;
	return Buffer.concat([png.subarray(0, iend), length, type, text, checksum, png.subarray(iend)]);
}

/** An EmDash user with an API token, written into the database. */
function userWithToken(db, { name, role, scopes }) {
	const id = `smoke-${name}-${Date.now().toString(36)}`;
	db.prepare(
		"INSERT INTO users (id, email, name, role, email_verified) VALUES (?, ?, ?, ?, 1)",
	).run(id, `${id}@example.test`, name, role);
	const { raw, hash, prefix } = generatePrefixedToken("ec_pat_");
	db.prepare(
		"INSERT INTO _emdash_api_tokens (id, name, token_hash, prefix, user_id, scopes) VALUES (?, ?, ?, ?, ?, ?)",
	).run(`${id}-token`, `smoke ${name}`, hash, prefix, id, JSON.stringify(scopes));
	return raw;
}

/**
 * Makes the early-access fixture: tokens for an administrator and a reader,
 * and a scheduled comic whose title, transcript and image must not leak.
 */
export async function createFixture(base, databasePath) {
	const stamp = Date.now().toString(36);
	const db = new DatabaseSync(databasePath);
	db.exec("PRAGMA busy_timeout = 5000");
	const admin = userWithToken(db, {
		name: "admin",
		role: 50,
		scopes: ["admin", "content:read", "content:write", "media:read", "media:write"],
	});
	// What a reader's own token gets from the OAuth device flow (P37).
	const reader = userWithToken(db, {
		name: "reader",
		role: 10,
		scopes: ["content:read", "media:read"],
	});
	db.close();
	const call = async (method, path, body) => {
		const isForm = body instanceof FormData;
		const response = await fetch(`${base}/_emdash/api/${path}`, {
			method,
			headers: {
				authorization: `Bearer ${admin}`,
				"x-emdash-request": "1",
				...(body && !isForm ? { "content-type": "application/json" } : {}),
			},
			body: isForm ? body : body ? JSON.stringify(body) : undefined,
		});
		const json = await response.json().catch(() => null);
		if (!response.ok)
			throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(json)}`);
		return json?.data;
	};

	const canary = {
		title: `Smoke canary ${stamp}`,
		transcript: `Smoke transcript ${stamp}`,
		file: `smoke-canary-${stamp}.png`,
	};
	const form = new FormData();
	form.append("file", new Blob([pngBytes(stamp)], { type: "image/png" }), canary.file);
	const { item: media } = await call("POST", "media", form);
	canary.storageKey = media.storageKey;
	const slug = `smoke-early-${stamp}`;
	const { item } = await call("POST", "content/comics", {
		slug,
		data: {
			title: canary.title,
			series: SERIES,
			pages: [
				{
					image: {
						id: media.id,
						provider: "local",
						filename: media.filename,
						mimeType: media.mimeType,
						meta: { ...(media.meta ?? {}), storageKey: media.storageKey },
					},
					alt: "",
					transcript: canary.transcript,
				},
			],
		},
	});
	await call("POST", `content/comics/${item.id}/schedule`, {
		scheduledAt: new Date(Date.now() + 3 * DAY).toISOString(),
	});
	// The window opens in a hook that may finish after the response. Every
	// reader without access sees the same locked page whether it's open or
	// not, so ask emdash-releases' hub route (administrators only).
	const windowState = async (entrySlug, until) => {
		let state;
		for (let i = 0; i < 40; i++) {
			state = (
				await call("POST", "plugins/mm-releases/gated/entry", {
					collection: "comics",
					slug: entrySlug,
				})
			)?.state;
			if (until(state)) break;
			await new Promise((resolve) => setTimeout(resolve, 250));
		}
		return state;
	};
	const path = `/early/${SERIES}/${slug}`;
	const opened = await windowState(slug, (state) => state === "open");
	if (opened !== "open") throw new Error(`the early-access window didn't open: ${opened}`);

	// Out of early access: scheduled (its window opens), then published.
	const releasedSlug = `smoke-released-${stamp}`;
	const { item: released } = await call("POST", "content/comics", {
		slug: releasedSlug,
		data: { title: `Smoke released ${stamp}`, series: SERIES },
	});
	await call("POST", `content/comics/${released.id}/schedule`, {
		scheduledAt: new Date(Date.now() + 3 * DAY).toISOString(),
	});
	await windowState(releasedSlug, (state) => state === "open");
	await call("POST", `content/comics/${released.id}/publish`, {});
	const out = await windowState(releasedSlug, (state) => state === "released");
	if (out !== "released") throw new Error(`the released comic isn't released: ${out}`);
	return { admin, reader, slug, path, releasedSlug, mediaId: media.id, canary };
}

const noStore = (response) => {
	const value = response.headers.get("cache-control") ?? "";
	return /private/.test(value) && /no-store/.test(value);
};

/** Runs the checks; `report(ok, label)` prints and counts each one. */
export async function earlyAccessChecks(base, fixture, report) {
	const { canary, path, slug } = fixture;
	const leaks = (text) =>
		[canary.title, canary.transcript, canary.file, canary.storageKey].filter((value) =>
			text.includes(value),
		);
	const get = (url, headers = {}) => fetch(`${base}${url}`, { headers, redirect: "manual" });

	// Early access for anonymous visitors: the sign-in state, nothing of the comic.
	{
		const response = await get(path);
		const page = await response.text();
		report(
			response.status === 200 &&
				page.includes('data-testid="early-locked"') &&
				page.includes('data-signed-in="false"') &&
				page.includes('data-mm-payments="locked"') &&
				/href="\/support"[^>]*data-mm-payments="locked-support"/.test(page) &&
				page.includes(`/sign-in?next=${encodeURIComponent(path)}`),
			`${response.status} GET ${path} shows the locked panel: become a supporter, or sign in`,
		);
		report(noStore(response), `${response.status} GET ${path} is private, no-store`);
		report(
			leaks(page).length === 0 && !/class="mm-comic__page/.test(page),
			`GET ${path} shows no title, transcript or image${leaks(page).length ? `: ${leaks(page)}` : ""}`,
		);
		const index = await get("/early");
		const indexPage = await index.text();
		report(
			index.status === 200 &&
				indexPage.includes('data-testid="early-index-sign-in"') &&
				leaks(indexPage).length === 0 &&
				noStore(index),
			`${index.status} GET /early: sign-in prompt, nothing listed, no-store`,
		);
		// One locked page for everything a reader can't open (emdash-releases'
		// single `locked` answer), so a guessed slug confirms nothing.
		// The page's own part (not the layout, which names the address), with
		// the sign-in link's `next` and the panel's random ID taken out.
		const lockedPage = (text, url) =>
			text
				.slice(text.indexOf('data-testid="early"'), text.indexOf("</main>"))
				.replace(/mm-payments-locked-[a-z0-9]{6}/g, "")
				.replaceAll(encodeURIComponent(url), "");
		const same = lockedPage(page, path);
		for (const url of [
			`/early/${SERIES}/no-such-comic`,
			`/early/${SERIES}/fog`,
			`/early/night-shift/${slug}`,
		]) {
			const response = await get(url);
			const text = await response.text();
			report(
				response.status === 200 &&
					text.includes('data-testid="early-locked"') &&
					noStore(response) &&
					lockedPage(text, url) === same,
				`${response.status} GET ${url} is the same locked page, no-store`,
			);
		}
	}

	// Released: the early link redirects to the comic's public page, under its
	// own series, whatever the address says (review finding S-3: the series
	// segment used to go into the redirect, so `/early/%2Fevil.example/<slug>`
	// sent readers to //evil.example/<slug>).
	{
		const { releasedSlug } = fixture;
		const target = `/${SERIES}/${releasedSlug}`;
		for (const segment of [
			SERIES,
			"night-shift",
			"%2Fevil.example",
			"%5Cevil.example",
			"%09%2Fevil.example",
			"%2F%2Fevil.example",
		]) {
			const url = `/early/${segment}/${releasedSlug}`;
			const response = await get(url);
			const location = response.headers.get("location");
			report(
				response.status === 302 && location === target && noStore(response),
				`${response.status} GET ${url} redirects to ${target} (${location ?? "no location"}), no-store`,
			);
		}
	}

	// Nothing public shows the scheduled comic (a few targeted probes; the leak
	// suite covers the rest).
	for (const url of [
		`/${SERIES}/${slug}`,
		"/",
		"/archive",
		`/${SERIES}`,
		"/feed.xml",
		`/${SERIES}/feed.xml`,
		"/sitemap.xml",
		`/search?q=${encodeURIComponent(canary.title)}`,
		`/_emdash/api/search?q=${encodeURIComponent(canary.title)}`,
	]) {
		const response = await get(url);
		// Search pages repeat the query (the title), so only the rest counts there.
		const text = (await response.text()).replaceAll(
			canary.title,
			url.includes("q=") ? "" : canary.title,
		);
		const found = [...leaks(text), ...(text.includes(slug) && !url.includes(slug) ? [slug] : [])];
		const expected = url === `/${SERIES}/${slug}` ? response.status === 404 : true;
		report(
			expected && found.length === 0,
			`${response.status} GET ${url} shows nothing of the scheduled comic${found.length ? `: ${found}` : ""}`,
		);
	}
	{
		const series = await (await get(`/${SERIES}`)).text();
		report(
			series.includes('data-testid="release-schedule"') &&
				series.includes('data-testid="next-release"'),
			`GET /${SERIES} shows the posting schedule and the next-release countdown`,
		);
	}

	// Reader pages (emdash-readers), in the site's layout, never cached. A built
	// site has no email provider here, so sign-in says so.
	for (const url of ["/sign-in", "/sign-in/check-email", "/account", "/sign-out"]) {
		const response = await get(url);
		report(noStore(response), `${response.status} GET ${url} is private, no-store`);
	}
	{
		const page = await (await get("/sign-in")).text();
		report(
			page.includes('data-testid="reader-page"') &&
				page.includes('class="site-header"') &&
				page.includes('data-readers="email-not-configured"') &&
				/<meta name="robots" content="noindex/.test(page),
			"GET /sign-in renders in the site's layout, noindex, and says email isn't set up",
		);
		const account = await get("/account");
		report(
			account.status === 303 && account.headers.get("location") === "/sign-in?next=%2Faccount",
			`${account.status} GET /account sends anonymous visitors to /sign-in`,
		);
		const home = await (await get("/")).text();
		report(
			home.includes('data-testid="account-link"') && !home.includes("nav-admin"),
			"the header has the account link, and no admin link for anonymous visitors",
		);
	}

	// The reader guard, with a reader's bearer token (EmDash sets locals.user
	// for tokens too). Without the guard, Subscribers can list the whole media
	// library, images of unpublished comics included.
	{
		const reader = { authorization: `Bearer ${fixture.reader}` };
		const media = await get("/_emdash/api/media", reader);
		report(
			media.status === 403 && media.headers.get("x-reader-guard") === "blocked",
			`${media.status} GET /_emdash/api/media is refused to a reader's token (reader guard)`,
		);
		const item = await get(`/_emdash/api/media/${fixture.mediaId}`, reader);
		report(
			item.status === 403,
			`${item.status} GET /_emdash/api/media/<id> is refused to a reader`,
		);
		const mcp = await fetch(`${base}/_emdash/api/mcp`, {
			method: "POST",
			headers: { ...reader, "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
		report(
			mcp.status === 403,
			`${mcp.status} POST /_emdash/api/mcp is refused to a reader's token`,
		);
		const content = await get("/_emdash/api/content/comics?limit=100", reader);
		const contentText = await content.text();
		report(
			content.status === 200 && leaks(contentText).length === 0 && !contentText.includes(slug),
			`${content.status} GET /_emdash/api/content/comics lists published comics only for a reader`,
		);
		const admin = await get("/_emdash/api/media", { authorization: `Bearer ${fixture.admin}` });
		report(
			admin.status === 200,
			`${admin.status} GET /_emdash/api/media still works for the admin`,
		);
	}

	// Route caching: public pages are served from the cache the second time;
	// personal pages never are.
	for (const url of [
		"/",
		"/archive",
		`/${SERIES}`,
		`/${SERIES}/fog`,
		"/posts",
		"/feed.xml",
		"/sitemap.xml",
	]) {
		await get(url);
		const again = await get(url);
		report(
			again.headers.get("x-astro-cache") === "HIT",
			`GET ${url} twice: the second comes from the route cache (${again.headers.get("x-astro-cache") ?? "no x-astro-cache"})`,
		);
	}
	for (const url of [path, "/early", "/sign-in", "/account", "/subscribe"]) {
		await get(url);
		const again = await get(url);
		report(
			!again.headers.has("x-astro-cache") && noStore(again),
			`GET ${url} twice: never cached (${again.headers.get("x-astro-cache") ?? "not cached"})`,
		);
	}
}
