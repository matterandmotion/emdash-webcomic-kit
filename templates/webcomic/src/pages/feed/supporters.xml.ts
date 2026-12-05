// A supporter's private feed: the comics they can read in early access now
// (emdash-releases), for feed readers, which can't sign in. The address
// carries the reader's token from emdash-payments (`?token=…`, shown on
// /account); the plugin checks it, and that the reader still holds a tier,
// on every request. A missing, unknown, rotated or revoked token, or a lapsed
// membership, gets the same 404. Never cached: `private, no-store` on every
// answer, and no cachePublic() (src/lib/cache.ts).
import { feedResponse } from "@matterandmotion/emdash-feeds";
import {
	feedTokenFrom,
	privateFeedHeaders,
	verifyFeedToken,
} from "@matterandmotion/emdash-payments/astro";
import { listEarlyAccess } from "@matterandmotion/emdash-releases/astro";
import type { APIRoute } from "astro";
import { getSiteSettings } from "emdash";
import { getSeriesList } from "../../lib/comics";
import { earlyPath } from "../../lib/early";
import { PAYMENTS_PLUGIN_ID, SUPPORTER_FEED_PATH } from "../../lib/support";
import { getSiteLocale } from "../../utils/locale";
import { resolveBlogSiteIdentity } from "../../utils/site-identity";

export const prerender = false;

export const GET: APIRoute = async (context) => {
	const headers = privateFeedHeaders();
	const token = feedTokenFrom(context.url);
	const access = await verifyFeedToken(context, token, {}, { pluginId: PAYMENTS_PLUGIN_ID });
	if (!access || !token) {
		return new Response("Not found", {
			status: 404,
			headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
		});
	}
	// listEarlyAccess() gives titles and slugs only for comics canRead allows.
	const [entries, settings, { series }] = await Promise.all([
		listEarlyAccess(context, { collection: "comics", limit: 50, canRead: access.canRead }),
		getSiteSettings(),
		getSeriesList(),
	]);
	const seriesTitles = new Map(series.map((item) => [item.slug, item.title]));
	const { siteTitle } = resolveBlogSiteIdentity(settings);
	const now = new Date().toISOString();
	const items = entries.flatMap((entry) => {
		if (entry.state !== "open" || !entry.slug || !entry.series) return [];
		const seriesTitle = seriesTitles.get(entry.series) ?? entry.series;
		return [
			{
				url: earlyPath(entry.series, entry.slug),
				title: entry.title ?? entry.slug,
				// When supporters could first open it (early access started, or the
				// comic was scheduled if later; a supporter-only comic: when it was marked).
				published: entry.openAt ?? entry.earlyAccessAt ?? now,
				summary:
					entry.kind === "members"
						? `${seriesTitle}: for supporters only.`
						: `${seriesTitle}: early access. Public on ${entry.releaseAt?.slice(0, 10) ?? "a later date"}.`,
				categories: [seriesTitle],
			},
		];
	});
	return feedResponse(
		{
			title: `${siteTitle}: early access`,
			siteUrl: (context.site ?? new URL(context.url.origin)).href,
			feedUrl: `${SUPPORTER_FEED_PATH}?token=${encodeURIComponent(token)}`,
			description: "Comics supporters can read before everyone else.",
			language: getSiteLocale() ?? "en",
			items,
		},
		"rss",
		{ cacheControl: headers["Cache-Control"], headers },
	);
};
