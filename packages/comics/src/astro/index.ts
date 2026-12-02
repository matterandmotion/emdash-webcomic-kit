/**
 * Site-side helpers. Import components by path, for example
 * `@matterandmotion/emdash-comics/astro/ComicReader.astro`.
 */
export { legacyRedirects } from "../legacy-redirects.js";
export { asMedia, isAnimatedImage, type MediaLike, originalMediaUrl } from "../media.js";
export { transcriptText } from "../transcripts.js";

/** A comic as the template reads it from the `comics` collection. */
export interface ComicPage {
	image?: unknown;
	alt?: string;
	transcript?: string;
	hovertext?: string;
}

/** The canonical comic URL in the webcomic kit: /<series>/<slug>. */
export function comicHref(comic: { series: string; slug: string }): string {
	return `/${encodeURIComponent(comic.series)}/${encodeURIComponent(comic.slug)}`;
}
