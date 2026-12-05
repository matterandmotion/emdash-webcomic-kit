// Smoke checks for the account page and the reading features (bookmarks,
// follows, "continue reading" from emdash-bookmarks) on the built site
// (smoke.mjs runs them).
//
// A built site sends no email, so readers sign in as the leak suite does: a
// sign-in token is written into emdash-readers' storage, as the plugin would
// after emailing the link, and redeemed at its verify route, which creates
// the Subscriber and starts the session. Account deletion is confirmed the
// same way, with a deletion token. Everything else goes through the site's
// pages and the plugins' own routes.
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const SERIES = "the-lighthouse";

const noStore = (response) => {
	const value = response.headers.get("cache-control") ?? "";
	return /private/.test(value) && /no-store/.test(value);
};

/** Stores an emdash-readers email-link token (hash only) for `email`. */
export function storeToken(databasePath, { email, userId = null, purpose }) {
	const token = randomBytes(32).toString("base64url");
	const hash = createHash("sha256").update(token).digest("hex");
	const now = Date.now();
	const db = new DatabaseSync(databasePath);
	db.exec("PRAGMA busy_timeout = 5000");
	db.prepare(
		"INSERT INTO _plugin_storage (plugin_id, collection, id, data) VALUES ('auth:readers', 'tokens', ?, ?)",
	).run(
		purpose ? `${purpose}:${hash}` : hash,
		JSON.stringify({
			email,
			userId,
			next: null,
			createdAt: now,
			expiresAt: now + 600_000,
			...(purpose ? { purpose } : {}),
		}),
	);
	db.close();
	return token;
}

function rows(databasePath, sql, ...params) {
	const db = new DatabaseSync(databasePath);
	try {
		return db.prepare(sql).all(...params);
	} finally {
		db.close();
	}
}

/** Signs a new reader in; returns their session cookie and user. */
export async function signIn(base, databasePath, email) {
	const token = storeToken(databasePath, { email });
	const response = await fetch(`${base}/_emdash/api/auth/readers/verify`, {
		method: "POST",
		headers: { "content-type": "application/json", "x-emdash-request": "1", origin: base },
		body: JSON.stringify({ token }),
	});
	const json = await response.json().catch(() => null);
	const cookie = response.headers
		.getSetCookie()
		.map((line) => line.split(";")[0])
		.join("; ");
	if (!json?.data?.user || !cookie) throw new Error(`readers/verify failed (${response.status})`);
	return { cookie, user: json.data.user };
}

/** Runs the checks; `report(ok, label)` prints and counts each one. */
export async function accountChecks(base, databasePath, report) {
	const get = (url, headers = {}) => fetch(`${base}${url}`, { headers, redirect: "manual" });
	const ids = new Map(
		rows(
			databasePath,
			"SELECT slug, id FROM ec_comics WHERE slug IN ('fog', 'the-keeper') AND deleted_at IS NULL",
		).map((row) => [row.slug, String(row.id)]),
	);
	const keeper = ids.get("the-keeper");
	const fog = ids.get("fog");

	// Buttons on cached pages: the same unpressed markup for everyone, filled
	// in by the browser.
	{
		const page = await (await get(`/${SERIES}/the-keeper`)).text();
		report(
			page.includes("data-reader-tools") &&
				new RegExp(`data-mm-bookmark[^>]*data-collection="comics"[^>]*data-id="${keeper}"`).test(
					page,
				) &&
				new RegExp(`data-mm-follow[^>]*data-series="${SERIES}"`).test(page) &&
				new RegExp(`data-mm-progress[^>]*data-id="${keeper}"[^>]*data-track="scroll"`).test(page) &&
				!page.includes('aria-pressed="true"'),
			`GET /${SERIES}/the-keeper has the bookmark and follow buttons (unpressed) and records progress`,
		);
		const series = await (await get(`/${SERIES}`)).text();
		report(
			new RegExp(`data-mm-follow[^>]*data-series="${SERIES}"`).test(series) &&
				new RegExp(`data-continue[^>]*data-series="${SERIES}"`).test(series) &&
				series.includes(`data-comic-id="${fog}"`) &&
				!series.includes("data-mm-progress") &&
				!series.includes('aria-pressed="true"'),
			`GET /${SERIES} has the follow button and the "continue reading" line, and records no progress`,
		);
		const home = await (await get("/")).text();
		report(
			/data-mm-bookmark[^>]*data-collection="comics"/.test(home) &&
				home.includes("data-continue-list") &&
				!home.includes("data-mm-progress") &&
				!home.includes('aria-pressed="true"'),
			`GET / has the latest comic's buttons and the "continue reading" list, and records no progress`,
		);
		const byId = await get(`/comic/${fog}`);
		report(
			byId.status === 302 && byId.headers.get("location") === `/${SERIES}/fog`,
			`${byId.status} GET /comic/<id> redirects to the comic (where "continue reading" links)`,
		);
	}

	// The account page, signed in.
	const { cookie, user } = await signIn(
		base,
		databasePath,
		`smoke-reader-${Date.now()}@example.test`,
	);
	const signedIn = { cookie };
	{
		const response = await get("/account", signedIn);
		const page = await response.text();
		report(
			response.status === 200 &&
				noStore(response) &&
				!response.headers.has("x-astro-cache") &&
				page.includes('class="site-header"') &&
				/<meta name="robots" content="noindex/.test(page) &&
				page.includes('data-readers="account"') &&
				page.includes(user.email) &&
				['account-continue"', 'account-bookmarks"', 'account-follows"'].every((id) =>
					page.includes(`data-testid="${id}`),
				) &&
				page.includes('data-readers="account-data"') &&
				page.includes('data-readers="export"') &&
				page.includes('data-readers="delete-request"') &&
				page.includes('data-readers="sign-out"'),
			`${response.status} GET /account signed in: the site's layout, continue reading, bookmarks, following, your data and sign-out; private, no-store`,
		);
	}

	// Bookmarks, progress and a follow through the plugin's routes, as the
	// browser script sends them.
	const call = async (route, body) => {
		const response = await fetch(`${base}/_emdash/api/plugins/mm-bookmarks/${route}`, {
			method: "POST",
			headers: { ...signedIn, "content-type": "application/json", "x-emdash-request": "1" },
			body: JSON.stringify(body),
		});
		return (await response.json().catch(() => null))?.data;
	};
	const saved = [
		await call("bookmarks/add", { collection: "comics", id: keeper }),
		await call("progress/set", { collection: "comics", id: fog, position: 0.5 }),
		await call("follows/add", { collection: "comics", series: SERIES }),
	];
	report(
		saved.every((answer) => answer?.ok === true),
		"a reader bookmarks a comic, records progress and follows a series",
	);
	{
		const page = await (await get("/account", signedIn)).text();
		const section = (id) =>
			page.slice(
				page.indexOf(`data-testid="${id}"`),
				page.indexOf("</section>", page.indexOf(`data-testid="${id}"`)),
			);
		report(
			section("account-continue").includes(`href="/${SERIES}/fog"`) &&
				section("account-bookmarks").includes(`href="/${SERIES}/the-keeper"`) &&
				new RegExp(`data-mm-bookmark[^>]*data-id="${keeper}"[^>]*aria-pressed="true"`).test(
					section("account-bookmarks"),
				) &&
				section("account-follows").includes(`href="/${SERIES}"`) &&
				section("account-follows").includes("The Lighthouse"),
			"GET /account lists where the reader left off, their bookmark and the series they follow",
		);
		// The buttons are the same in a signed-in render of a cached page (a
		// fresh address, so the server renders it for this reader; EmDash keeps
		// renders for a signed-in user out of the route cache, and its comment
		// form there shows the reader's name and email).
		const tools = (html) => html.match(/<div class="reader-tools"[\s\S]*?<\/div>/)?.[0] ?? "";
		const anonymous = tools(await (await get(`/${SERIES}/the-keeper?smoke=anonymous`)).text());
		const reader = tools(await (await get(`/${SERIES}/the-keeper?smoke=reader`, signedIn)).text());
		report(
			anonymous.includes("data-mm-bookmark") &&
				reader === anonymous.replaceAll("anonymous", "reader") &&
				!reader.includes('aria-pressed="true"') &&
				!reader.includes(user.email),
			`GET /${SERIES}/the-keeper signed in has the same unpressed buttons as for anonymous visitors`,
		);
	}

	// Export, from the account page's form.
	{
		const response = await fetch(`${base}/account/export`, {
			method: "POST",
			headers: { ...signedIn, origin: base },
			redirect: "manual",
		});
		const data = await response.json().catch(() => null);
		const bookmarks = data?.plugins?.["mm-bookmarks"];
		report(
			response.status === 200 &&
				noStore(response) &&
				/attachment/.test(response.headers.get("content-disposition") ?? "") &&
				data?.account?.id === user.id &&
				bookmarks?.status === "ok" &&
				bookmarks.data?.bookmarks?.length === 1 &&
				["mm-payments", "mm-notify"].every((id) => data.plugins?.[id]?.status === "ok"),
			`${response.status} POST /account/export downloads the account, with bookmarks, payments and notify (${["mm-bookmarks", "mm-payments", "mm-notify"].map((id) => `${id}: ${data?.plugins?.[id]?.status ?? "-"}`).join(", ")})`,
		);
	}

	// Deletion: the request needs the site's email (none here); the emailed
	// link's step is confirmed with a stored deletion token.
	{
		const form = new URLSearchParams({ intent: "request" });
		const request = await fetch(`${base}/account/delete`, {
			method: "POST",
			headers: { ...signedIn, origin: base, "content-type": "application/x-www-form-urlencoded" },
			body: form,
			redirect: "manual",
		});
		const requestPage = await request.text();
		report(
			request.status >= 400 && /email/i.test(requestPage) && noStore(request),
			`${request.status} POST /account/delete (request) says the site can't send the confirmation email yet`,
		);
		const token = storeToken(databasePath, {
			email: user.email.toLowerCase(),
			userId: user.id,
			purpose: "delete",
		});
		const confirm = await fetch(`${base}/account/delete`, {
			method: "POST",
			headers: { ...signedIn, origin: base, "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ intent: "confirm", token }),
			redirect: "manual",
		});
		const left = rows(
			databasePath,
			"SELECT count(*) AS n FROM _plugin_storage WHERE plugin_id = 'mm-bookmarks' AND json_extract(data, '$.userId') = ?",
			user.id,
		)[0]?.n;
		const users = rows(databasePath, "SELECT count(*) AS n FROM users WHERE id = ?", user.id)[0]?.n;
		const after = await get("/account", signedIn);
		report(
			confirm.status === 303 &&
				confirm.headers.get("location") === "/account/deleted" &&
				left === 0 &&
				users === 0 &&
				after.status === 303,
			`${confirm.status} POST /account/delete (confirm) purges the bookmarks (${left} left), deletes the reader (${users} left) and signs them out`,
		);
	}

	// Sign-out, from the account page's form.
	{
		const other = await signIn(base, databasePath, `smoke-reader-out-${Date.now()}@example.test`);
		const response = await fetch(`${base}/sign-out`, {
			method: "POST",
			headers: { cookie: other.cookie, origin: base },
			redirect: "manual",
		});
		const after = await get("/account", { cookie: other.cookie });
		report(
			response.status === 303 &&
				after.status === 303 &&
				after.headers.get("location") === "/sign-in?next=%2Faccount",
			`${response.status} POST /sign-out ends the session: /account sends the reader to /sign-in again`,
		);
	}
}
