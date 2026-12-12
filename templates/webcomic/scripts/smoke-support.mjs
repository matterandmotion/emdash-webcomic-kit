// Smoke checks for supporting the comic (emdash-payments) on the built site
// (smoke.mjs runs them): the support page, the account page's membership
// sections, the linked-email confirmation page, the private supporter feed
// and supporter-only comments.
//
// The site has no Stripe key, so nobody pays: the tier is saved through
// payments' own `tiers/save` route and given to a reader with `grants/manual`
// (access granted by hand), both as the administrator. Readers sign in as in
// smoke-account.mjs.
import { DatabaseSync } from "node:sqlite";
import { signIn } from "./smoke-account.mjs";

const SERIES = "the-lighthouse";
const TIER = "supporter"; // the seed's early-access tier
const PAYMENTS = "/_emdash/api/plugins/mm-payments";

const noStore = (response) => {
	const value = response.headers.get("cache-control") ?? "";
	return /private/.test(value) && /no-store/.test(value);
};

/** Runs the checks; `report(ok, label)` prints and counts each one. */
export async function supportChecks(base, databasePath, fixture, report) {
	const get = (url, headers = {}) => fetch(`${base}${url}`, { headers, redirect: "manual" });
	const send = async (method, url, { headers = {}, json } = {}) => {
		const response = await fetch(`${base}${url}`, {
			method,
			headers: {
				...headers,
				"x-emdash-request": "1",
				origin: base,
				...(json === undefined ? {} : { "content-type": "application/json" }),
			},
			body: json === undefined ? undefined : JSON.stringify(json),
			redirect: "manual",
		});
		const body = await response.json().catch(() => null);
		return { status: response.status, body, data: body?.data };
	};
	const admin = { authorization: `Bearer ${fixture.admin}` };

	// The support page with no tiers yet: personal (it shows the reader's
	// tiers), so never cached; no tip jar without a Stripe key.
	{
		await get("/support");
		const response = await get("/support");
		const page = await response.text();
		report(
			response.status === 200 &&
				noStore(response) &&
				!response.headers.has("x-astro-cache") &&
				page.includes('data-testid="support-no-tiers"') &&
				page.includes('data-testid="support-sign-in"') &&
				!page.includes('data-testid="support-tips"'),
			`${response.status} GET /support (twice): no tiers yet, a sign-in link, no tip jar without Stripe; private, no-store, never cached`,
		);
		const home = await (await get("/")).text();
		report(
			/<a href="\/support" data-testid="footer-support"/.test(home),
			"the footer links to /support",
		);
	}

	// A tier, then a reader who holds it (granted by hand) and one who doesn't.
	const saved = await send("POST", `${PAYMENTS}/tiers/save`, {
		headers: admin,
		json: { slug: TIER, name: "Supporter", rank: 1, description: "Read new comics early." },
	});
	const supporter = await signIn(base, databasePath, `smoke-supporter-${Date.now()}@example.test`);
	const reader = await signIn(base, databasePath, `smoke-plain-${Date.now()}@example.test`);
	const granted = await send("POST", `${PAYMENTS}/grants/manual`, {
		headers: admin,
		json: { userId: supporter.user.id, tier: TIER, note: "smoke test" },
	});
	report(
		saved.data?.ok === true && granted.data?.ok === true,
		`tiers/save and grants/manual give a reader the ${TIER} tier (${saved.status}, ${granted.status})`,
	);
	const asSupporter = { cookie: supporter.cookie };
	const asReader = { cookie: reader.cookie };
	{
		const page = await (await get("/support")).text();
		report(
			new RegExp(
				`data-mm-payments="support-button"[^>]*data-tier="${TIER}"[^>]*data-signed-in="0"`,
			).test(page) && page.includes("Support as Supporter"),
			"GET /support lists the tier with its support button (signed out)",
		);
		const mine = await (await get("/support", asSupporter)).text();
		const theirs = await (await get("/support", asReader)).text();
		report(
			mine.includes('data-testid="support-yours"') &&
				mine.includes('data-testid="support-held"') &&
				!mine.includes('data-mm-payments="support-button"') &&
				!mine.includes('data-testid="support-sign-in"') &&
				/data-mm-payments="support-button"[^>]*data-signed-in="1"/.test(theirs) &&
				!theirs.includes('data-testid="support-yours"'),
			"GET /support signed in: the supporter's tier marked as theirs (held by hand: no button), a reader without it gets the button",
		);
	}

	// The account page's membership sections.
	{
		const response = await get("/account?support=thanks", asSupporter);
		const page = await response.text();
		const section = (id) =>
			page.slice(
				page.indexOf(`data-testid="${id}"`),
				page.indexOf("</section>", page.indexOf(`data-testid="${id}"`)),
			);
		report(
			response.status === 200 &&
				noStore(response) &&
				page.includes('data-testid="account-thanks"') &&
				page.includes('data-readers="display-name-form"') &&
				section("account-membership").includes('data-mm-payments="memberships"') &&
				section("account-membership").includes("Supporter") &&
				section("account-emails").includes('data-mm-payments="linked-emails"') &&
				section("account-feed").includes('data-mm-payments="private-feed"') &&
				section("account-feed").includes('data-feed-path="/feed/supporters.xml"'),
			`${response.status} GET /account as the supporter: thanks, display name, membership (Supporter), email addresses and the private feed button`,
		);
		const plain = await (await get("/account", asReader)).text();
		report(
			plain.includes('data-testid="account-membership"') &&
				plain.includes('data-mm-payments="memberships-empty"') &&
				plain.includes('data-testid="account-feed-supporters"') &&
				!plain.includes('data-mm-payments="private-feed"') &&
				!plain.includes('data-testid="account-thanks"'),
			"GET /account as a reader without a tier: no membership yet, the feed offered to supporters",
		);
	}

	// The linked-email confirmation page: a button, never confirming on load.
	{
		const token = "smoke-not-a-real-token";
		const anonymous = await get(`/account/emails/confirm?token=${token}`);
		const anonymousPage = await anonymous.text();
		const missing = await (await get("/account/emails/confirm", asSupporter)).text();
		const signedIn = await get(`/account/emails/confirm?token=${token}`, asSupporter);
		const signedInPage = await signedIn.text();
		report(
			anonymous.status === 200 &&
				noStore(anonymous) &&
				noStore(signedIn) &&
				anonymousPage.includes('data-mm-payments="email-confirm-signed-out"') &&
				anonymousPage.includes(
					`/sign-in?next=${encodeURIComponent(`/account/emails/confirm?token=${token}`)}`,
				) &&
				/<meta name="robots" content="noindex/.test(anonymousPage) &&
				missing.includes('data-mm-payments="email-confirm-missing"') &&
				signedInPage.includes('data-mm-payments-action="confirm"') &&
				!signedInPage.includes(token),
			`${signedIn.status} GET /account/emails/confirm: sign-in link (with the token) signed out, a confirm button signed in (no token in the page), "incomplete link" without one; no-store`,
		);
	}

	// The private feed: 404 without a valid token, the supporter's early
	// access with theirs, never cached.
	{
		const feed = "/feed/supporters.xml";
		const madeUp = `${feed}?token=${"a".repeat(52)}`;
		const none = await get(feed);
		const fake = await get(madeUp);
		report(
			none.status === 404 &&
				fake.status === 404 &&
				noStore(none) &&
				noStore(fake) &&
				/noindex/.test(none.headers.get("x-robots-tag") ?? "") &&
				none.headers.get("referrer-policy") === "no-referrer",
			`GET ${feed} without a token and with a made-up one: 404 (${none.status}, ${fake.status}), private, no-store, noindex`,
		);
		const own = await send("POST", `${PAYMENTS}/feeds/token`, { headers: asSupporter, json: {} });
		const token = own.data?.token;
		const first = await get(`${feed}?token=${token}`);
		const again = await get(`${feed}?token=${token}`);
		const xml = await again.text();
		report(
			typeof token === "string" &&
				first.status === 200 &&
				again.status === 200 &&
				/rss\+xml/.test(again.headers.get("content-type") ?? "") &&
				noStore(again) &&
				!again.headers.has("x-astro-cache") &&
				xml.includes(`/early/${SERIES}/${fixture.slug}`) &&
				xml.includes(fixture.canary.title),
			`GET ${feed}?token=<the supporter's> (twice): ${again.status} RSS with the comic in early access, linking to /early/${SERIES}/<slug>; no-store, never cached`,
		);
		const other = await send("POST", `${PAYMENTS}/feeds/token`, { headers: asReader, json: {} });
		const readerFeed = await get(`${feed}?token=${other.data?.token}`);
		report(
			typeof other.data?.token === "string" && readerFeed.status === 404,
			`GET ${feed} with the token of a reader without a tier: ${readerFeed.status}`,
		);
		const rotated = await send("POST", `${PAYMENTS}/feeds/token`, {
			headers: asSupporter,
			json: { rotate: true },
		});
		const oldUrl = await get(`${feed}?token=${token}`);
		const newUrl = await get(`${feed}?token=${rotated.data?.token}`);
		const revoked = await send("POST", `${PAYMENTS}/feeds/revoke`, {
			headers: asSupporter,
			json: {},
		});
		const afterRevoke = await get(`${feed}?token=${rotated.data?.token}`);
		report(
			oldUrl.status === 404 &&
				newUrl.status === 200 &&
				revoked.data?.ok === true &&
				afterRevoke.status === 404,
			`rotating the feed's address stops the old one (${oldUrl.status}, new ${newUrl.status}); turning it off stops it (${afterRevoke.status})`,
		);
	}

	// Supporter-only comments: off by default; on when payments lists comics.
	{
		const db = new DatabaseSync(databasePath);
		const comicId = String(
			db.prepare("SELECT id FROM ec_comics WHERE slug = 'fog' AND deleted_at IS NULL").get()?.id ??
				"",
		);
		db.close();
		const ruleOn = async (value) => {
			const saved = await send("PUT", "/_emdash/api/admin/plugins/mm-payments/settings", {
				headers: admin,
				json: { values: { supporterCommentCollections: value } },
			});
			// Payments keeps the rule for 30 seconds; its routes that read the
			// settings (the support page's checkout options) refresh it.
			await get("/support");
			return saved.status;
		};
		const before = await (await get(`/${SERIES}/fog?smoke=rule-off`)).text();
		const savedOn = await ruleOn("comics");
		const after = await (await get(`/${SERIES}/fog?smoke=rule-on`)).text();
		report(
			!before.includes("data-supporters-only") &&
				before.includes("ec-comment-form") &&
				savedOn === 200 &&
				after.includes('data-supporters-only="true"') &&
				/data-discussion-form[^>]*hidden/.test(after) &&
				/href="\/support"[^>]*data-discussion-support/.test(after),
			`a comic page's comments: the plain form by default; with payments' supporter-only comments on for comics (${savedOn}), the form hidden until the browser checks, and a "become a supporter" link`,
		);
		const post = (headers) =>
			send("POST", `/_emdash/api/comments/comics/${comicId}`, {
				headers,
				json: {
					authorName: "Smoke Test",
					authorEmail: "smoke@example.test",
					body: "Smoke comment",
				},
			});
		const anonymous = await post({});
		const plain = await post(asReader);
		const supported = await post(asSupporter);
		report(
			anonymous.status === 403 &&
				anonymous.body?.error?.code === "COMMENT_REJECTED" &&
				plain.status === 403 &&
				supported.status === 201,
			`comments on comics with the rule on: anonymous ${anonymous.status} ${anonymous.body?.error?.code ?? ""}, reader without a tier ${plain.status}, supporter ${supported.status}`,
		);
		// A page rendered for a signed-in reader without a display name (a fresh
		// address, so not from the cache): emdash-readers' prompt instead of the
		// form, which EmDash would refuse without a name.
		const nameless = await (await get(`/${SERIES}/fog?smoke=nameless`, asReader)).text();
		const discussion = nameless.slice(nameless.indexOf("data-discussion"));
		report(
			discussion.includes('data-readers="display-name-prompt"') &&
				discussion.includes(
					`href="/account?next=${encodeURIComponent(`/${SERIES}/fog#comments`)}#display-name"`,
				) &&
				!/<form[^>]*data-ec-comment-form/.test(discussion),
			"a comic page rendered for a reader without a display name asks for one instead of showing the form",
		);
		const savedOff = await ruleOn(null);
		const off = await (await get(`/${SERIES}/fog?smoke=rule-off-again`)).text();
		report(
			savedOff === 200 && !off.includes("data-supporters-only"),
			`turning the rule off (${savedOff}) brings the plain form back`,
		);
	}

	// A product, the creator's Patreon and Ko-fi pages, and guest checkout
	// with Turnstile. Written into the database as payments stores them (a
	// made-up Stripe key, so `stripe` is on; nothing calls Stripe), then put
	// back. With a Turnstile secret in payments and no site key in
	// src/lib/support.ts (the template's default), payments' BuyButton sends
	// visitors to sign in instead of starting a guest checkout that can't pass
	// (review finding S-4: the template's own button posted without a token).
	{
		const settings = {
			stripeSecretKey: "rk_test_smokeNotARealKey",
			patreonPageUrl: "https://www.patreon.com/smoke-comic",
			kofiPageUrl: "https://ko-fi.com/smokecomic",
		};
		const db = new DatabaseSync(databasePath);
		db.exec("PRAGMA busy_timeout = 5000");
		const setting = (key, value) => {
			const name = `plugin:mm-payments:settings:${key}`;
			if (value === null) db.prepare("DELETE FROM options WHERE name = ?").run(name);
			else
				db.prepare("INSERT OR REPLACE INTO options (name, value) VALUES (?, ?)").run(
					name,
					JSON.stringify(value),
				);
			// As EmDash's settings route does: drop the plugin's cached copy.
			db.prepare(
				"DELETE FROM _plugin_storage WHERE plugin_id = 'mm-payments' AND collection = '__kv' AND id = ?",
			).run(`settings:${key}`);
		};
		for (const [key, value] of Object.entries(settings)) setting(key, value);
		setting("turnstileSecretKey", "smoke-turnstile-secret-not-real");
		db.prepare(
			"INSERT OR REPLACE INTO _plugin_storage (plugin_id, collection, id, data) VALUES ('mm-payments', 'products', 'artbook', ?)",
		).run(
			JSON.stringify({
				slug: "artbook",
				name: "Artbook",
				description: "Every page so far, in print.",
				refs: ["stripe:price_smokeArtbook"],
				updatedAt: new Date().toISOString(),
			}),
		);
		const buy = (page) =>
			/data-mm-payments="buy-button"[^>]*data-product="artbook"[^>]*data-guest="([01])"/.exec(
				page,
			)?.[1] ?? null;
		const turnstileOn = await (await get("/support")).text();
		setting("turnstileSecretKey", null);
		const turnstileOff = await (await get("/support")).text();
		const signedIn = await (await get("/support", asReader)).text();
		report(
			buy(turnstileOn) === "0" &&
				!turnstileOn.includes("cf-turnstile") &&
				turnstileOn.includes('data-testid="support-products"') &&
				buy(turnstileOff) === "1" &&
				/data-mm-payments="buy-button"[^>]*data-signed-in="1"/.test(signedIn),
			"GET /support: a product's BuyButton sends visitors to sign in while payments needs Turnstile and the template has no site key, offers guest checkout without Turnstile, and buys as the signed-in reader",
		);
		const links = (page) => {
			const start = page.indexOf('data-testid="support-elsewhere"');
			return start < 0 ? "" : page.slice(start, page.indexOf("</section>", start));
		};
		report(
			/href="https:\/\/www\.patreon\.com\/smoke-comic"[^>]*data-mm-payments-link="patreon"/.test(
				links(turnstileOff),
			) &&
				/href="https:\/\/ko-fi\.com\/smokecomic"[^>]*data-mm-payments-link="kofi"/.test(
					links(turnstileOff),
				),
			"GET /support links to the Patreon and Ko-fi pages from payments' settings",
		);
		for (const key of Object.keys(settings)) setting(key, null);
		db.prepare(
			"DELETE FROM _plugin_storage WHERE plugin_id = 'mm-payments' AND collection = 'products'",
		).run();
		db.close();
		const plain = await (await get("/support")).text();
		report(
			!plain.includes('data-testid="support-elsewhere"') &&
				!plain.includes("data-mm-payments-link") &&
				!plain.includes('data-testid="support-products"'),
			"GET /support without page addresses or Stripe: no links elsewhere and no products",
		);
	}
}
