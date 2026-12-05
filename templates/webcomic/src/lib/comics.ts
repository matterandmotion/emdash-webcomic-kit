/**
 * Queries and URLs for comics, series and chapters.
 *
 * Comics live at /<series>/<slug>. EmDash URL patterns can't contain custom
 * fields, so the collection's own pattern is /comic/{slug}, which redirects to
 * the canonical URL (see src/pages/comic/[slug].astro).
 *
 * Order and navigation come from the emdash-series helpers, which read the
 * indexed `series` and `number` fields. Every query returns published entries
 * only, with a cache hint to pass to `Astro.cache.set()`.
 *
 * Series live at /<series>, so a series can't take the name of one of the
 * site's own top-level pages. `emdash-webcomic migrate` lists those pages in
 * the series plugin's reserved slugs, and the plugin refuses to publish a
 * series that uses one.
 */
import {
	getLatestEntry,
	getSeriesEntries,
	getSeriesNav,
} from "@matterandmotion/emdash-series/astro";
import { type CacheHint, getEmDashCollection, getEmDashEntry } from "emdash";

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
	thumbnail?: unknown;
	buy_print_url?: string;
	buy_original_url?: string;
	/** Release profile (emdash-releases). */
	early_access_at?: string | null;
	access_tier?: string | null;
	members_only?: boolean | null;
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
	/** Release profile (emdash-releases). */
	early_access_days?: number | null;
	early_access_tier?: string | null;
	release_schedule?: string | null;
	on_hiatus?: boolean | null;
}

export interface ChapterData {
	slug: string;
	title: string;
	series: string;
	number?: number;
	summary?: string;
}

/**
 * A comic's address. Both parts are encoded, so a slug or series that holds a
 * `/`, `\` or control character can never turn the path into another site's
 * address (`//evil.example/…`).
 */
export function comicPath(comic: Pick<ComicData, "series" | "slug">): string {
	return `/${encodeURIComponent(comic.series)}/${encodeURIComponent(comic.slug)}`;
}

export function seriesPath(series: string): string {
	return `/${encodeURIComponent(series)}`;
}

/** First, previous, next and latest comics in the same series. */
export async function getComicNav(comic: ComicData): Promise<ComicNavigation> {
	const nav = await getSeriesNav<ComicData>({
		collection: "comics",
		series: comic.series,
		number: comic.number,
	});
	const other = (entry: typeof nav.first) =>
		entry && entry.data.slug !== comic.slug ? entry.data : undefined;
	return {
		first: other(nav.first),
		previous: nav.previous?.data,
		next: nav.next?.data,
		latest: other(nav.latest),
		cacheHint: nav.cacheHint,
	};
}

export interface ComicNavigation {
	first?: ComicData | undefined;
	previous?: ComicData | undefined;
	next?: ComicData | undefined;
	latest?: ComicData | undefined;
	cacheHint: CacheHint;
}

/** The most recently published comic across all series. */
export async function getLatestComic() {
	const { entry, cacheHint } = await getLatestEntry<ComicData>({ collection: "comics" });
	return { comic: entry?.data, cacheHint };
}

export async function getComicBySlug(slug: string) {
	const { entry, cacheHint } = await getEmDashEntry("comics", slug);
	return { comic: entry?.data as ComicData | undefined, cacheHint };
}

/** All series, in their configured order. */
export async function getSeriesList() {
	const { entries, cacheHint } = await getEmDashCollection("series", {
		orderBy: { sort_order: "asc" },
		limit: 100,
	});
	return { series: entries.map((entry) => entry.data as SeriesData), cacheHint };
}

export async function getSeries(slug: string) {
	const { entry, cacheHint } = await getEmDashEntry("series", slug);
	return { series: entry?.data as SeriesData | undefined, cacheHint };
}

/** Comics in a series, in order (the first `limit`). */
export async function getSeriesComics(series: string, limit = 100) {
	const { entries, cacheHint } = await getSeriesEntries<ComicData>({
		collection: "comics",
		series,
		limit,
	});
	return { comics: entries.map((entry) => entry.data), cacheHint };
}

export async function getChapters(series: string) {
	const { entries, cacheHint } = await getSeriesEntries<ChapterData>({
		collection: "chapters",
		series,
	});
	return { chapters: entries.map((entry) => entry.data), cacheHint };
}
