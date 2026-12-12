/**
 * Addresses for early access (emdash-releases with emdash-payments).
 *
 * A comic in early access is read at /early/<series>/<slug> until its public
 * release, then that address redirects to /<series>/<slug>. The `early`,
 * `sign-in`, `account` and `support` paths are the site's own, so no series
 * may take them: `emdash-webcomic migrate` adds them to emdash-series'
 * reserved slugs.
 */

/** The support page (tiers and checkout). */
export const SUPPORT_PATH = "/support";

/** The reader sign-in page (emdash-readers). */
export const SIGN_IN_PATH = "/sign-in";

export function earlyPath(series: string, slug: string): string {
	return `/early/${encodeURIComponent(series)}/${encodeURIComponent(slug)}`;
}

/** The sign-in page, coming back to `next` (a path on this site) afterwards. */
export function signInPath(next: string): string {
	return `${SIGN_IN_PATH}?next=${encodeURIComponent(next)}`;
}

/**
 * `value` as a path on this site (with its query), or null: a path, or an
 * absolute address on `origin`. Anything that a browser could read as
 * another site's address (`//…`, `/\…`, a tab or newline in it, `/.//…`) is
 * null, so a redirect built from it can't leave the site.
 */
export function localPath(value: unknown, origin: string): string | null {
	if (typeof value !== "string" || value === "") return null;
	// Browsers drop tabs and newlines from addresses, and read `\` as `/`.
	if (/[\p{Cc}\\]/u.test(value)) return null;
	let url: URL;
	try {
		url = new URL(value, origin);
	} catch {
		return null;
	}
	if (url.origin !== new URL(origin).origin) return null;
	const path = `${url.pathname}${url.search}`;
	return /^\/(?![/\\])/.test(path) ? path : null;
}
