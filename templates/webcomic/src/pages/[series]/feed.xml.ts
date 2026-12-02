// New comics in one series (RSS). See src/lib/feeds.ts.
import type { APIRoute } from "astro";
import { decodeSlug } from "emdash";
import { comicFeedResponse } from "../../lib/feeds";

export const GET: APIRoute = (context) => {
	const series = decodeSlug(context.params.series);
	if (!series) return new Response("Not found", { status: 404 });
	return comicFeedResponse(context, series);
};
