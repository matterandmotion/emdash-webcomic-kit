// The template serves its own sitemap so comic URLs are the canonical
// /<series>/<slug> rather than EmDash's /comic/{slug} permalinks. Defining this
// route stops EmDash injecting its default sitemap.
import type { APIRoute } from "astro";
import { type CacheHint, getEmDashCollection } from "emdash";
import { cachePublic } from "../lib/cache";
import { comicPath, seriesPath } from "../lib/comics";

async function all(collection: string, hints: CacheHint[]) {
	const items: Array<{ data: Record<string, unknown> }> = [];
	let cursor: string | undefined;
	do {
		const page = await getEmDashCollection(
			collection as never,
			{
				limit: 100,
				...(cursor ? { cursor } : {}),
			} as never,
		);
		items.push(...(page.entries as never[]));
		hints.push(page.cacheHint);
		cursor = page.nextCursor ?? undefined;
	} while (cursor);
	return items.map((item) => item.data);
}

function escapeXml(text: string) {
	return text.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

export const GET: APIRoute = async (context) => {
	const origin = context.url.origin;
	const hints: CacheHint[] = [];
	const [comics, series, posts, pages] = await Promise.all([
		all("comics", hints),
		all("series", hints),
		all("posts", hints),
		all("pages", hints),
	]);
	if (context.cache?.enabled) for (const hint of hints) context.cache.set(hint);
	cachePublic(context, "feed");
	const paths = [
		"/",
		"/archive",
		...series.map((s) => seriesPath(String(s.slug))),
		...comics.map((c) => comicPath({ series: String(c.series), slug: String(c.slug) })),
		...posts.map((p) => `/posts/${p.slug}`),
		...pages.map((p) => `/pages/${p.slug}`),
	];
	const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `  <url><loc>${escapeXml(origin + path)}</loc></url>`).join("\n")}
</urlset>
`;
	return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
