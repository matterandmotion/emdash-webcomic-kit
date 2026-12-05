// Webcomic starter template.
//
// One codebase builds for both targets. Set EMDASH_TARGET=cloudflare to build for
// Cloudflare Workers (D1, R2, Worker Loader); anything else builds for Node with
// SQLite and local media.

import { fileURLToPath } from "node:url";
import react from "@astrojs/react";
import bookmarks from "@matterandmotion/emdash-bookmarks";
import comics from "@matterandmotion/emdash-comics";
import engagement from "@matterandmotion/emdash-engagement";
import notify from "@matterandmotion/emdash-notify";
import { supporterEmails } from "@matterandmotion/emdash-notify/supporters";
import payments from "@matterandmotion/emdash-payments";
import readers from "@matterandmotion/emdash-readers";
import releases from "@matterandmotion/emdash-releases";
import series from "@matterandmotion/emdash-series";
import { defineConfig, memoryCache } from "astro/config";
import emdash, { local } from "emdash/astro";
import { Features } from "lightningcss";

const target = process.env.EMDASH_TARGET === "cloudflare" ? "cloudflare" : "node";
// Node only: where the SQLite database and uploads live. Read when the site is
// built (the path is baked into the server), so the smoke test builds with
// EMDASH_DATA_DIR=.smoke to keep its data apart from your dev database.
const dataDir = process.env.EMDASH_DATA_DIR ?? ".";

/**
 * A string from the wrangler config's `vars`. EmDash only resizes images when
 * it knows the site's address while building (V3), and the Cloudflare adapter
 * loads `vars` too late for that, so the address is read here.
 */
async function wranglerVar(configPath, name) {
	const { unstable_readConfig } = await import("wrangler");
	const path = fileURLToPath(new URL(configPath ?? "./wrangler.jsonc", import.meta.url));
	const config = unstable_readConfig(
		{ config: path, env: process.env.CLOUDFLARE_ENV },
		{ hideWarnings: true },
	);
	const value = config.vars?.[name];
	return typeof value === "string" && value ? value : undefined;
}

async function platform() {
	if (target === "cloudflare") {
		const { default: cloudflare } = await import("@astrojs/cloudflare");
		const { d1, r2 } = await import("@emdash-cms/cloudflare");
		// WRANGLER_CONFIG builds against another wrangler config than
		// ./wrangler.jsonc, for example one per deployment.
		const configPath = process.env.WRANGLER_CONFIG;
		const { cacheCloudflare } = await import("@astrojs/cloudflare/cache");
		return {
			adapter: cloudflare(configPath ? { configPath } : {}),
			// Route caching in Cloudflare's Worker cache (see "Caching" below).
			cache: cacheCloudflare(),
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			siteUrl: process.env.EMDASH_SITE_URL ?? (await wranglerVar(configPath, "EMDASH_SITE_URL")),
		};
	}
	// No `siteUrl` here: on Node, EmDash reads EMDASH_SITE_URL from the
	// server's environment when it runs, so one build works at any address.
	const { default: node } = await import("@astrojs/node");
	const { sqlite } = await import("emdash/db");
	return {
		adapter: node({ mode: "standalone" }),
		// Route caching in the server's memory (see "Caching" below).
		cache: memoryCache(),
		database: sqlite({ url: `file:${dataDir}/data.db` }),
		storage: local({ directory: `${dataDir}/uploads`, baseUrl: "/_emdash/api/media/file" }),
	};
}

const { adapter, cache, database, storage, siteUrl } = await platform();

// Reader accounts (emdash-readers): readers sign in with an emailed link,
// which creates an EmDash Subscriber account. The integration adds /sign-in,
// /sign-in/check-email, /account and /sign-out, rendered in the site's
// layout; src/middleware.ts adds the reader guard. `purgeTargets` are the
// plugins that keep data per reader, for account export and deletion. They
// run in order and deletion stops at the first that fails, so emdash-payments
// goes last: it cancels the reader's Stripe subscriptions, which can't be
// undone if a later target failed and the account stayed.
const reader = readers({
	layout: "./src/layouts/Reader.astro",
	purgeTargets: ["mm-bookmarks", "mm-notify", "mm-payments"],
});

// Supporter early-access emails (emdash-notify): when a comic opens to
// supporters early (emdash-releases), email the readers who hold its tier
// (emdash-payments), once each, with a link to its early-access page. The
// `mm-supporter-emails` plugin runs the task on EmDash's own cron every five
// minutes: one code path on Node and on Cloudflare, where EmDash's cron runs
// from the every-minute trigger in wrangler.jsonc. notify's README also shows
// running it from a Worker Cron Trigger of its own instead (src/worker.ts);
// the template doesn't, because a site should use one or the other, and the
// plugin also works on Node. The links must be absolute, so the site needs its
// address: EMDASH_SITE_URL (see "Your site's address" in the README);
// `emdash-webcomic doctor` warns without one.
const earlyAccessEmails = supporterEmails({ earlyPath: "/early/{series}/{slug}" });

export default defineConfig({
	output: "server",
	adapter,
	// Caching: public pages say how long they may be cached (src/lib/cache.ts),
	// and EmDash clears them by tag when content changes. Personal pages (early
	// access, the reader pages, email-update forms) send `private, no-store`
	// and never set a cache time. There are no `routeRules`: a pattern such as
	// /[series] would also match /account and /early.
	cache: { provider: cache },
	image: {
		layout: "constrained",
		responsiveStyles: true,
	},
	vite: {
		css: {
			// Keep light-dark() native so the theme switcher works in production.
			lightningcss: { exclude: Features.LightDark },
		},
	},
	// Plugins run in-process (D6).
	// - emdash-comics (native): the comic page editor, bulk upload, comic blocks
	//   and searchable transcripts. Its reader components are imported by the pages.
	// - emdash-series: numbering, first/previous/next/latest and structured data.
	// - emdash-notify: email updates for new comics (Resend or the site's own
	//   email; see the README), and supporter emails (above).
	// - emdash-engagement: likes, views and popular comics.
	// - emdash-releases: release schedules, hiatus, early-access windows, and the
	//   release slots the bulk uploader schedules into.
	// - emdash-payments: supporter tiers and the access check behind early
	//   access (Stripe and Patreon; no keys until you add them).
	// - emdash-bookmarks: readers' bookmarks, reading progress and follows.
	// - emdash-readers (native): the reader-sign-in settings, with its sign-in
	//   provider below.
	// releases, payments, readers and bookmarks aren't on npm yet, and notify's
	// supporter emails aren't released: the template installs them from vendor/
	// (see docs/architecture.md §7).
	// `emdash-webcomic migrate` fills in the settings these plugins need.
	integrations: [
		react(),
		emdash({
			database,
			storage,
			...(siteUrl ? { siteUrl } : {}),
			plugins: [
				comics(),
				series,
				notify,
				engagement,
				releases,
				payments,
				bookmarks,
				reader.plugin,
				earlyAccessEmails,
			],
			authProviders: [reader.authProvider],
		}),
		reader.integration,
	],
	devToolbar: { enabled: false },
});
