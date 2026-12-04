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
