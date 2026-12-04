/**
 * The site's RSS feeds, built with emdash-feeds:
 * - /feed.xml: new comics from every series;
 * - /<series>/feed.xml: new comics in one series;
 * - /rss.xml: news posts.
 *
 * Each comic carries its thumbnail (or its first page) as the item's image, so
 * feed readers show it. Feeds list published entries only, newest first.
 */
import { asMedia, originalMediaUrl } from "@matterandmotion/emdash-comics/astro";
import { type Feed, type FeedImage, feedResponse } from "@matterandmotion/emdash-feeds";
import type { APIContext } from "astro";
import { type CacheHint, getEmDashCollection, getSiteSettings } from "emdash";
import { getSiteLocale } from "../utils/locale";
import { resolveBlogSiteIdentity } from "../utils/site-identity";
import { cachePublic } from "./cache";
import { type ComicData, comicPath, getSeries, getSeriesList, seriesPath } from "./comics";

const ITEMS = 20;

type ResolveMediaUrl = ((storageKey: string) => string) | undefined;

/** Feeds are public: cached, and cleared by tag when the content they list changes. */
function cacheFeed(context: APIContext, hints: CacheHint[]): void {
	if (!context.cache?.enabled) return;
	for (const hint of hints) context.cache.set(hint);
	cachePublic(context, "feed");
}

function siteUrl(context: APIContext): URL {
	return context.site ?? new URL(context.url.origin);
}

function mediaResolver(context: APIContext): ResolveMediaUrl {
	return (context.locals as { emdash?: { getPublicMediaUrl?: (key: string) => string } }).emdash
		?.getPublicMediaUrl;
}

/** A media field value as a feed image, using the original file's URL. */
function feedImage(value: unknown, resolve: ResolveMediaUrl, alt?: string): FeedImage | undefined {
	const media = asMedia(value);
	const url = originalMediaUrl(value, resolve);
	if (!media || !url) return undefined;
	return {
		url,
		type: media.mimeType,
		width: media.width,
		height: media.height,
		alt: alt || media.alt || undefined,
	};
}

/** `/feed.xml` (every series) or `/<series>/feed.xml` (one). 404 for a series that doesn't exist. */
export async function comicFeedResponse(
	context: APIContext,
	seriesSlug?: string,
): Promise<Response> {
	const found = seriesSlug === undefined ? undefined : await getSeries(seriesSlug);
	const series = found?.series;
	if (seriesSlug !== undefined && !series) return new Response("Not found", { status: 404 });

	const [settings, { series: allSeries, cacheHint: seriesHint }, { entries, cacheHint }] =
		await Promise.all([
			getSiteSettings(),
			getSeriesList(),
			getEmDashCollection("comics", {
				...(series ? { where: { series: series.slug } as never } : {}),
				orderBy: { published_at: "desc" },
				limit: ITEMS,
			}),
		]);
	cacheFeed(context, [seriesHint, cacheHint, ...(found ? [found.cacheHint] : [])]);
	const { siteTitle, siteTagline } = resolveBlogSiteIdentity(settings);
	const seriesTitles = new Map(allSeries.map((item) => [item.slug, item.title]));
	const resolve = mediaResolver(context);
	const home = siteUrl(context);

	const feed: Feed = {
		title: series ? `${series.title} — ${siteTitle}` : siteTitle,
		siteUrl: (series ? new URL(seriesPath(series.slug), home) : home).href,
		feedUrl: series ? `${seriesPath(series.slug)}/feed.xml` : "/feed.xml",
		description: series
			? `New comics in ${series.title}.`
			: siteTagline || `New comics from ${siteTitle}.`,
		language: getSiteLocale() ?? "en",
		items: entries.flatMap(({ data }) => {
			const comic = data as ComicData;
			if (!comic.publishedAt) return [];
			const seriesTitle = seriesTitles.get(comic.series) ?? series?.title ?? comic.series;
			const firstPage = comic.pages?.[0];
			return [
				{
					url: comicPath(comic),
					title: comic.title,
					published: comic.publishedAt,
					summary: `${seriesTitle} #${comic.number}`,
					categories: [seriesTitle],
					image: comic.thumbnail
						? feedImage(comic.thumbnail, resolve, comic.title)
						: feedImage(firstPage?.image, resolve, firstPage?.alt),
				},
			];
		}),
	};
	return feedResponse(feed, "rss");
}

interface PostData {
	slug: string;
	title?: string;
	excerpt?: string;
	featured_image?: unknown;
	publishedAt?: Date | string | null;
}

/** `/rss.xml`: news posts. */
export async function newsFeedResponse(context: APIContext): Promise<Response> {
	const [settings, { entries, cacheHint }] = await Promise.all([
		getSiteSettings(),
		getEmDashCollection("posts", { orderBy: { published_at: "desc" }, limit: ITEMS }),
	]);
	cacheFeed(context, [cacheHint]);
	const { siteTitle } = resolveBlogSiteIdentity(settings);
	const resolve = mediaResolver(context);
	const feed: Feed = {
		title: `${siteTitle}: news`,
		siteUrl: siteUrl(context).href,
		feedUrl: "/rss.xml",
		description: `News from ${siteTitle}.`,
		language: getSiteLocale() ?? "en",
		items: entries.flatMap(({ data }) => {
			const post = data as PostData;
			if (!post.publishedAt) return [];
			return [
				{
					url: `/posts/${post.slug}`,
					title: post.title || "Untitled",
					published: post.publishedAt,
					summary: post.excerpt || undefined,
					image: feedImage(post.featured_image, resolve),
				},
			];
		}),
	};
	return feedResponse(feed, "rss");
}
