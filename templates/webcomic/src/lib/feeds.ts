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
import { getEmDashCollection, getSiteSettings } from "emdash";
import { getSiteLocale } from "../utils/locale";
import { resolveBlogSiteIdentity } from "../utils/site-identity";
import { type ComicData, comicPath, getSeries, getSeriesList, seriesPath } from "./comics";

const ITEMS = 20;

type ResolveMediaUrl = ((storageKey: string) => string) | undefined;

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
	const series = seriesSlug === undefined ? undefined : (await getSeries(seriesSlug)).series;
	if (seriesSlug !== undefined && !series) return new Response("Not found", { status: 404 });

	const [settings, { series: allSeries }, { entries }] = await Promise.all([
		getSiteSettings(),
		getSeriesList(),
		getEmDashCollection("comics", {
			...(series ? { where: { series: series.slug } as never } : {}),
			orderBy: { published_at: "desc" },
			limit: ITEMS,
		}),
	]);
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
	const [settings, { entries }] = await Promise.all([
		getSiteSettings(),
		getEmDashCollection("posts", { orderBy: { published_at: "desc" }, limit: ITEMS }),
	]);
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
