/**
 * Route caching for public pages.
 *
 * astro.config.mjs turns on Astro's route cache (in memory on Node, the
 * Worker cache on Cloudflare) but has no `routeRules`: a pattern such as
 * `/[series]` would also match `/account` and `/early`. Instead, each public
 * page says how long it may be cached by calling `cachePublic()`, next to the
 * cache hints of the queries it ran (`Astro.cache.set(cacheHint)`), whose tags
 * let EmDash clear it as soon as the content changes.
 *
 * The cache ignores cookies: everyone gets the copy that was stored, and only
 * anonymous renders are stored (EmDash keeps a render with `locals.user`, or
 * one that says `private`/`no-store`, out of it). So a page that shows
 * anything personal never calls `cachePublic()` and sends
 * `Cache-Control: private, no-store` (`noStore()`): early access, the reader
 * pages, the email-update forms, and anything else that reads
 * `Astro.locals.user` for more than a cosmetic touch.
 */

interface CacheTarget {
	cache?: { enabled: boolean; set(options: { maxAge?: number; swr?: number }): void };
	response?: { headers: Headers };
}

/** Seconds a cached copy is fresh (`maxAge`), then served while it refreshes (`swr`). */
export const CACHE_TIMES = {
	/** One comic, news post or page: cleared by tag when it changes. */
	entry: { maxAge: 300, swr: 3600 },
	/** Home, archive, series pages and other listings: they change with every new comic. */
	listing: { maxAge: 60, swr: 600 },
	/** Feeds and the sitemap. */
	feed: { maxAge: 300, swr: 3600 },
} as const;

export type CacheKind = keyof typeof CACHE_TIMES;

/** Lets a public page be cached for `kind`'s times. */
export function cachePublic(target: CacheTarget, kind: CacheKind): void {
	if (target.cache?.enabled) target.cache.set(CACHE_TIMES[kind]);
}

/** Marks a personal response: never stored by any cache. */
export function noStore(target: CacheTarget): void {
	target.response?.headers.set("Cache-Control", "private, no-store");
}
