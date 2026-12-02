import { FINGERPRINT } from "./fingerprint.js";
import type { ImageValue, PageItem } from "./types.js";

/** The fields of an uploaded media item that an image value keeps. */
export interface UploadedMedia {
	id: string;
	filename: string;
	mimeType: string;
	url: string;
	storageKey?: string | undefined;
	width?: number | undefined;
	height?: number | undefined;
	alt?: string | undefined;
	blurhash?: string | undefined;
	dominantColor?: string | undefined;
	provider?: string | undefined;
	meta?: Record<string, unknown> | null | undefined;
}

/**
 * Builds an image field value from an uploaded media item, the same way
 * EmDash's own image field does, so templates render it with `<Image>`.
 */
export function toImageValue(item: UploadedMedia): ImageValue {
	const provider = !item.provider || item.provider === "local" ? "local" : item.provider;
	const local = provider === "local";
	const external = provider === "external";
	const value: ImageValue = {
		id: item.id,
		provider,
		alt: item.alt ?? "",
		filename: item.filename,
		mimeType: item.mimeType,
		meta: local ? { ...item.meta, storageKey: item.storageKey } : (item.meta ?? {}),
	};
	if (external) value.src = item.url;
	if (!local && !external) value.previewUrl = item.url;
	if (item.width !== undefined) value.width = item.width;
	if (item.height !== undefined) value.height = item.height;
	if (item.blurhash) value.blurhash = item.blurhash;
	if (item.dominantColor) value.dominantColor = item.dominantColor;
	return value;
}

/** A URL the admin can show as a thumbnail. */
export function previewUrl(value: ImageValue | null | undefined): string | undefined {
	if (!value) return undefined;
	const storageKey = value.meta?.storageKey;
	if (typeof storageKey === "string" && storageKey) {
		return `/_emdash/api/media/file/${encodeURIComponent(storageKey)}`;
	}
	return (
		value.previewUrl ?? value.src ?? (value.id ? `/_emdash/api/media/file/${value.id}` : undefined)
	);
}

/** Normalizes a stored `pages` value into page items, dropping anything malformed. */
export function readPages(value: unknown): PageItem[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
		.map((item) => {
			const page: PageItem = {
				image:
					typeof item.image === "object" && item.image !== null ? (item.image as ImageValue) : null,
				alt: typeof item.alt === "string" ? item.alt : "",
				transcript: typeof item.transcript === "string" ? item.transcript : "",
				hovertext: typeof item.hovertext === "string" ? item.hovertext : "",
			};
			if (typeof item.sourceHash === "string" && FINGERPRINT.test(item.sourceHash)) {
				page.sourceHash = item.sourceHash;
			}
			return page;
		});
}
