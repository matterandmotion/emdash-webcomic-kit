import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { MediaItem } from "../site.js";

/**
 * Getting a comic's images: from a local copy of the old site's uploads when
 * there is one, else over HTTP; then fingerprinted, sliced if taller than
 * 4000 px, and turned into image field values the way `emdash-comics` does.
 */

export interface SourceFile {
	bytes: Uint8Array;
	filename: string;
	mimeType: string;
}

const MIME_TYPES: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".svg": "image/svg+xml",
	".bmp": "image/bmp",
};

export function mimeTypeFor(filename: string): string {
	return MIME_TYPES[extname(filename).toLowerCase()] ?? "application/octet-stream";
}

function filenameFrom(url: URL): string {
	const last = url.pathname.split("/").filter(Boolean).at(-1) ?? "image";
	try {
		return decodeURIComponent(last);
	} catch {
		return last;
	}
}

/** The fingerprint `emdash-comics` keeps on each page: the file's SHA-1, as `sha1:<hex>`. */
export function fingerprint(bytes: Uint8Array): string {
	return `sha1:${createHash("sha1").update(bytes).digest("hex")}`;
}

export interface MediaFetcherOptions {
	/** A local copy of the old site's `wp-content/uploads`. */
	uploadsDir?: string | undefined;
	/** For relative image addresses. */
	baseUrl?: string | undefined;
	fetch?: typeof fetch;
	/** Waits between retries, in ms. */
	retryDelays?: readonly number[];
}

const USER_AGENT = "emdash-webcomic-cli (site import)";

export class MediaFetcher {
	readonly #options: MediaFetcherOptions;
	readonly #fetch: typeof fetch;

	constructor(options: MediaFetcherOptions = {}) {
		this.#options = options;
		this.#fetch = options.fetch ?? globalThis.fetch;
	}

	resolve(address: string): URL {
		try {
			return new URL(address, this.#options.baseUrl);
		} catch {
			throw new Error(`Not an image address: ${address}`);
		}
	}

	/** The local file for an uploads address, if a copy of the uploads folder was given. */
	localPath(url: URL): string | null {
		const dir = this.#options.uploadsDir;
		if (!dir) return null;
		const match = /\/wp-content\/uploads\/(.+)$/.exec(url.pathname);
		if (!match?.[1]) return null;
		let relative: string;
		try {
			relative = decodeURIComponent(match[1]);
		} catch {
			relative = match[1];
		}
		const path = normalize(join(dir, relative));
		// Never read outside the uploads folder.
		if (!path.startsWith(normalize(dir) + sep)) return null;
		return existsSync(path) ? path : null;
	}

	async get(address: string): Promise<SourceFile> {
		const url = this.resolve(address);
		const filename = filenameFrom(url);
		if (url.protocol === "file:") {
			// Images an importer has already downloaded, such as a Tapas series.
			const path = fileURLToPath(url);
			const name = basename(path);
			return {
				bytes: new Uint8Array(await readFile(path)),
				filename: name,
				mimeType: mimeTypeFor(name),
			};
		}
		const local = this.localPath(url);
		if (local) {
			return {
				bytes: new Uint8Array(await readFile(local)),
				filename,
				mimeType: mimeTypeFor(filename),
			};
		}
		if (url.protocol !== "http:" && url.protocol !== "https:") {
			throw new Error(`Can't download ${url.href}`);
		}
		const delays = this.#options.retryDelays ?? [1000, 4000];
		let lastError: unknown;
		for (let attempt = 0; attempt <= delays.length; attempt++) {
			if (attempt > 0) await new Promise((r) => setTimeout(r, delays[attempt - 1]));
			try {
				const response = await this.#fetch(url, {
					headers: { "User-Agent": USER_AGENT },
					signal: AbortSignal.timeout(60_000),
				});
				if (response.status === 404 || response.status === 410) {
					throw Object.assign(new Error(`${url.href} is gone (${response.status})`), {
						permanent: true,
					});
				}
				if (!response.ok) throw new Error(`${url.href} returned ${response.status}`);
				const type = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
				const mimeType = type.startsWith("image/") ? type : mimeTypeFor(filename);
				if (!mimeType.startsWith("image/")) {
					throw Object.assign(new Error(`${url.href} isn't an image (${type || "unknown type"})`), {
						permanent: true,
					});
				}
				return { bytes: new Uint8Array(await response.arrayBuffer()), filename, mimeType };
			} catch (error) {
				// fetch reports network failures as a bare "fetch failed" TypeError.
				const cause = (error as { cause?: { code?: string; message?: string } }).cause;
				lastError =
					error instanceof TypeError
						? new Error(
								`Couldn't download ${url.href}: ${cause?.code ?? cause?.message ?? error.message}`,
							)
						: error;
				if ((error as { permanent?: boolean }).permanent) break;
			}
		}
		throw lastError instanceof Error ? lastError : new Error(String(lastError));
	}
}

/** Segments of at most 4000 px, the same split as `emdash-comics`' `planSegments`. */
export const MAX_SEGMENT_HEIGHT = 4000;

export function planSegments(
	height: number,
	max = MAX_SEGMENT_HEIGHT,
): Array<{ y: number; height: number }> {
	if (!Number.isFinite(height) || height <= 0) return [];
	if (height <= max) return [{ y: 0, height }];
	const count = Math.ceil(height / max);
	const base = Math.floor(height / count);
	const segments: Array<{ y: number; height: number }> = [];
	let y = 0;
	for (let index = 0; index < count; index++) {
		const segmentHeight = index === count - 1 ? height - y : base;
		segments.push({ y, height: segmentHeight });
		y += segmentHeight;
	}
	return segments;
}

/** "strip.png", 2, 3 → "strip-2-of-3.png", as `emdash-comics` names segments. */
export function segmentFilename(filename: string, index: number, total: number): string {
	const dot = filename.lastIndexOf(".");
	const base = dot > 0 ? filename.slice(0, dot) : filename;
	const extension = dot > 0 ? filename.slice(dot) : "";
	return `${base}-${index + 1}-of-${total}${extension}`;
}

type Sharp = typeof import("sharp").default;
let sharpModule: Promise<Sharp | null> | undefined;

/** sharp is optional: without it, tall images are uploaded whole. */
function loadSharp(): Promise<Sharp | null> {
	sharpModule ??= import("sharp").then(
		(module) => module.default,
		() => null,
	);
	return sharpModule;
}

export interface SliceResult {
	files: SourceFile[];
	/** Set when the image was too tall but couldn't be sliced. */
	warning?: string;
}

/**
 * Splits an image taller than 4000 px into equal segments. GIFs (which may be
 * animated) and SVGs are left whole, as in the comic pages widget.
 */
export async function sliceTall(file: SourceFile, max = MAX_SEGMENT_HEIGHT): Promise<SliceResult> {
	if (
		!file.mimeType.startsWith("image/") ||
		file.mimeType === "image/gif" ||
		file.mimeType === "image/svg+xml"
	) {
		return { files: [file] };
	}
	const sharp = await loadSharp();
	if (!sharp) {
		return {
			files: [file],
			warning: "sharp isn't installed, so images taller than 4000 px weren't split",
		};
	}
	const { width, height } = await sharp(file.bytes).metadata();
	if (!width || !height) return { files: [file] };
	const segments = planSegments(height, max);
	if (segments.length <= 1) return { files: [file] };
	const format =
		file.mimeType === "image/jpeg" ? "jpeg" : file.mimeType === "image/webp" ? "webp" : "png";
	const mimeType = `image/${format}`;
	const files: SourceFile[] = [];
	for (const [index, segment] of segments.entries()) {
		const image = sharp(file.bytes).extract({
			left: 0,
			top: segment.y,
			width,
			height: segment.height,
		});
		const output =
			format === "jpeg"
				? image.jpeg({ quality: 92 })
				: format === "webp"
					? image.webp({ quality: 92 })
					: image.png();
		files.push({
			bytes: new Uint8Array(await output.toBuffer()),
			filename: segmentFilename(file.filename, index, segments.length),
			mimeType,
		});
	}
	return { files };
}

/** An image field value, built the way EmDash's image field and `emdash-comics` build it. */
export interface ImageValue {
	id: string;
	provider: string;
	alt: string;
	filename: string;
	mimeType: string;
	meta: Record<string, unknown>;
	src?: string;
	previewUrl?: string;
	width?: number;
	height?: number;
	blurhash?: string;
	dominantColor?: string;
}

export function toImageValue(item: MediaItem, alt = ""): ImageValue {
	const provider = !item.provider || item.provider === "local" ? "local" : item.provider;
	const local = provider === "local";
	const external = provider === "external";
	const value: ImageValue = {
		id: item.id,
		provider,
		alt,
		filename: item.filename,
		mimeType: item.mimeType,
		meta: local ? { ...item.meta, storageKey: item.storageKey } : (item.meta ?? {}),
	};
	if (external && item.url) value.src = item.url;
	if (!local && !external && item.url) value.previewUrl = item.url;
	if (typeof item.width === "number") value.width = item.width;
	if (typeof item.height === "number") value.height = item.height;
	if (item.blurhash) value.blurhash = item.blurhash;
	if (item.dominantColor) value.dominantColor = item.dominantColor;
	return value;
}
