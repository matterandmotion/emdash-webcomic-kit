/**
 * Queries and URLs for comics, series and chapters.
 *
 * Comics live at /<series>/<slug>. EmDash URL patterns can't contain custom
 * fields, so the collection's own pattern is /comic/{slug}, which redirects to
 * the canonical URL (see src/pages/comic/[slug].astro).
 *
 * Navigation uses the indexed `series` and `number` fields, the same queries
 * the emdash-series helpers will provide in phase 1.
 */
import { getEmDashCollection, getEmDashEntry } from "emdash";

/** Top-level paths a series slug may not use, because the template owns them. */
export const RESERVED_SERIES_SLUGS = new Set([
	"_astro",
	"_emdash",
	"account",
	"archive",
	"cast",
	"category",
	"comic",
	"early",
	"feed.xml",
	"pages",
	"posts",
	"robots.txt",
	"rss.xml",
	"search",
	"sign-in",
	"sign-out",
	"sitemap.xml",
	"support",
	"tag",
]);

export interface ComicPage {
	image?: unknown;
	alt?: string;
	transcript?: string;
	hovertext?: string;
}

export interface ComicData {
	id: string;
	slug: string;
	title: string;
	series: string;
	chapter?: string;
	number: number;
	pages?: ComicPage[];
	notes?: unknown;
	buy_print_url?: string;
	buy_original_url?: string;
	publishedAt?: string | Date | null;
}

export interface SeriesData {
	id: string;
	slug: string;
	title: string;
	synopsis?: unknown;
	series_status?: string;
	cover?: unknown;
	reading_direction?: "ltr" | "rtl" | "vertical";
}

export interface ChapterData {
	slug: string;
	title: string;
	series: string;
	number?: number;
	summary?: string;
}

export function comicPath(comic: Pick<ComicData, "series" | "slug">): string {
	return `/${comic.series}/${comic.slug}`;
}

export function seriesPath(series: string): string {
	return `/${series}`;
}

async function firstComic(where: Record<string, unknown>, direction: "asc" | "desc") {
	const { entries } = await getEmDashCollection("comics", {
		where: where as never,
		orderBy: { number: direction },
		limit: 1,
	});
	return entries[0]?.data as ComicData | undefined;
}

/** First, previous, next and latest comics in the same series. */
export async function getComicNav(comic: ComicData) {
	const [first, previous, next, latest] = await Promise.all([
		firstComic({ series: comic.series }, "asc"),
		firstComic({ series: comic.series, number: { lt: comic.number } }, "desc"),
		firstComic({ series: comic.series, number: { gt: comic.number } }, "asc"),
		firstComic({ series: comic.series }, "desc"),
	]);
	return {
		first: first && first.slug !== comic.slug ? first : undefined,
		previous,
		next,
		latest: latest && latest.slug !== comic.slug ? latest : undefined,
	};
}

/** The most recently published comic across all series. */
export async function getLatestComic() {
	const { entries, cacheHint } = await getEmDashCollection("comics", {
		orderBy: { published_at: "desc" },
		limit: 1,
	});
	return { comic: entries[0]?.data as ComicData | undefined, cacheHint };
}

export async function getComicBySlug(slug: string) {
	const { entry, cacheHint } = await getEmDashEntry("comics", slug);
	return { comic: entry?.data as ComicData | undefined, cacheHint };
}

/** All series, in their configured order. */
export async function getSeriesList() {
	const { entries } = await getEmDashCollection("series", {
		orderBy: { sort_order: "asc" },
		limit: 100,
	});
	return entries.map((entry) => entry.data as SeriesData);
}

export async function getSeries(slug: string) {
	const { entry, cacheHint } = await getEmDashEntry("series", slug);
	return { series: entry?.data as SeriesData | undefined, cacheHint };
}

/** Every comic in a series, in order (up to `limit`). */
export async function getSeriesComics(series: string, limit = 100) {
	const { entries } = await getEmDashCollection("comics", {
		where: { series } as never,
		orderBy: { number: "asc" },
		limit,
	});
	return entries.map((entry) => entry.data as ComicData);
}

export async function getChapters(series: string) {
	const { entries } = await getEmDashCollection("chapters", {
		where: { series } as never,
		orderBy: { number: "asc" },
		limit: 100,
	});
	return entries.map((entry) => entry.data as ChapterData);
}
