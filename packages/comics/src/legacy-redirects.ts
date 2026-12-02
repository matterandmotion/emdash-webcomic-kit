/**
 * Old query-string addresses, such as WordPress's `/?p=123` and
 * `/?comic=the-slug`. EmDash's redirects match paths only, so
 * `emdash-webcomic import` writes these into a map (`{ "?p=123": "/series/slug" }`)
 * and the site's middleware looks requests up with `legacyRedirects()`.
 */

/** WordPress serves query-string permalinks from its front page. */
const LEGACY_PATHS = new Set(["/", "/index.php"]);

/** `key=value` with both halves decoded, or null. `+` is a space, as in forms. */
function normalizePair(pair: string): string | null {
	const equals = pair.indexOf("=");
	if (equals <= 0) return null;
	try {
		const decode = (text: string) => decodeURIComponent(text.replaceAll("+", " "));
		return `${decode(pair.slice(0, equals))}=${decode(pair.slice(equals + 1))}`;
	} catch {
		return null;
	}
}

/** A path on this site: no scheme, no host. */
function isSitePath(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.startsWith("/") &&
		!value.startsWith("//") &&
		!value.startsWith("/\\")
	);
}

/**
 * Builds a lookup from an address map. The lookup returns the new path for a
 * request to an old address, or null. Each `key=value` pair in the query is
 * tried on its own, so extra parameters (`&utm_source=…`) don't stop a match,
 * and percent-encoding differences don't either. Entries that don't point at
 * a path on this site are ignored.
 */
export function legacyRedirects(
	map: Readonly<Record<string, unknown>>,
): (url: URL) => string | null {
	const lookup = new Map<string, string>();
	for (const [address, destination] of Object.entries(map)) {
		if (!address.startsWith("?") || !isSitePath(destination)) continue;
		const key = normalizePair(address.slice(1));
		// Percent-encode the path the way a browser would, for the Location header.
		if (key) lookup.set(key, new URL(destination, "https://site.invalid").pathname);
	}
	return (url) => {
		if (lookup.size === 0 || !url.search || !LEGACY_PATHS.has(url.pathname)) return null;
		for (const pair of url.search.slice(1).split("&")) {
			const key = normalizePair(pair);
			const destination = key === null ? undefined : lookup.get(key);
			if (destination) return destination;
		}
		return null;
	};
}
