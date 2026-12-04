// Webcomic starter template.
//
// One codebase builds for both targets. Set EMDASH_TARGET=cloudflare to build for
// Cloudflare Workers (D1, R2, Worker Loader); anything else builds for Node with
// SQLite and local media.

import { fileURLToPath } from "node:url";
import react from "@astrojs/react";
import comics from "@matterandmotion/emdash-comics";
import engagement from "@matterandmotion/emdash-engagement";
import notify from "@matterandmotion/emdash-notify";
import releases from "@matterandmotion/emdash-releases";
import series from "@matterandmotion/emdash-series";
import { defineConfig } from "astro/config";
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
		return {
			adapter: cloudflare(configPath ? { configPath } : {}),
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			siteUrl: process.env.EMDASH_SITE_URL ?? (await wranglerVar(configPath, "EMDASH_SITE_URL")),
		};
	}
	const { default: node } = await import("@astrojs/node");
	const { sqlite } = await import("emdash/db");
	return {
		adapter: node({ mode: "standalone" }),
		database: sqlite({ url: `file:${dataDir}/data.db` }),
		storage: local({ directory: `${dataDir}/uploads`, baseUrl: "/_emdash/api/media/file" }),
	};
}

const { adapter, database, storage, siteUrl } = await platform();

export default defineConfig({
	output: "server",
	adapter,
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
	// - emdash-notify: email updates for new comics (needs Resend; see the README).
	// - emdash-engagement: likes, views and popular comics.
	// - emdash-releases: release schedules, hiatus, early-access windows, and the
	//   release slots the bulk uploader schedules into. Not on npm yet: the
	//   template installs it from vendor/ (see docs/architecture.md §7).
	// `emdash-webcomic migrate` fills in the settings these plugins need.
	integrations: [
		react(),
		emdash({
			database,
			storage,
			...(siteUrl ? { siteUrl } : {}),
			plugins: [comics(), series, notify, engagement, releases],
		}),
	],
	devToolbar: { enabled: false },
});
