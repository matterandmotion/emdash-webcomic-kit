/**
 * Media helpers for comic pages. Cloudflare's image transforms flatten animated
 * GIFs to a single frame (V3), so the reader serves GIF pages untouched, using
 * the same original URL EmDash's own image component would build.
 */

export interface MediaLike {
	id?: string;
	provider?: string;
	src?: string;
	filename?: string;
	mimeType?: string;
	width?: number;
	height?: number;
	alt?: string;
	meta?: Record<string, unknown>;
}

const INTERNAL_MEDIA_PREFIX = "/_emdash/api/media/file/";
const SAFE_STORAGE_KEY = /^[A-Za-z0-9._-]+$/;

export function asMedia(value: unknown): MediaLike | null {
	if (typeof value === "string") return value ? { src: value } : null;
	if (typeof value !== "object" || value === null) return null;
	return value as MediaLike;
}

/** True for GIF images, judged by MIME type, then filename or URL. */
export function isAnimatedImage(value: unknown): boolean {
	const media = asMedia(value);
	if (!media) return false;
	if (media.mimeType) return media.mimeType.toLowerCase() === "image/gif";
	const name = media.filename ?? media.src ?? "";
	return /\.gif(?:$|[?#])/i.test(name);
}

/**
 * The original (untransformed) URL of a local media item. `resolve` is
 * `Astro.locals.emdash?.getPublicMediaUrl`, which maps a storage key to its
 * public URL (an R2 custom domain, for example).
 */
export function originalMediaUrl(
	value: unknown,
	resolve?: ((storageKey: string) => string) | undefined,
): string | null {
	const media = asMedia(value);
	if (!media) return null;
	const storageKey = media.meta?.storageKey;
	if (typeof storageKey === "string" && SAFE_STORAGE_KEY.test(storageKey)) {
		return resolve ? resolve(storageKey) : `${INTERNAL_MEDIA_PREFIX}${storageKey}`;
	}
	if (media.src) {
		if (resolve && media.src.startsWith(INTERNAL_MEDIA_PREFIX)) {
			const key = media.src.slice(INTERNAL_MEDIA_PREFIX.length);
			if (SAFE_STORAGE_KEY.test(key)) return resolve(key);
		}
		return media.src;
	}
	return media.id ? `${INTERNAL_MEDIA_PREFIX}${media.id}` : null;
}
