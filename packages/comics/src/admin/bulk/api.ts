/**
 * Server calls for the bulk uploader, through the admin's own API helpers, so
 * they carry the editor's session and EmDash's request headers.
 */
import {
	API_BASE,
	ApiResponseError,
	apiFetch,
	createContent,
	deleteContent,
	deleteMedia,
	fetchContentList,
	fetchTrashedContent,
	parseApiResponse,
	permanentDeleteContent,
	publishContent,
	scheduleContent,
	uploadMedia,
} from "@emdash-cms/admin";
import { toImageValue, type UploadedMedia } from "../media.js";
import { splitTallImage } from "../slice.js";
import type { PageItem } from "../types.js";
import type { ComicCollection } from "./config.js";
import type { ExistingEntry } from "./plan.js";

/** Stops runaway paging on a very large collection. */
const MAX_ENTRIES = 20_000;

export interface ListedEntry {
	id: string;
	slug: string;
	data: Record<string, unknown>;
}

/** Every entry in a collection (all statuses), or in its trash, 100 at a time. */
export async function listAll(collection: string, trash = false): Promise<ListedEntry[]> {
	const entries: ListedEntry[] = [];
	let cursor: string | undefined;
	do {
		const options = { limit: 100, ...(cursor ? { cursor } : {}) };
		const page = trash
			? await fetchTrashedContent(collection, options)
			: await fetchContentList(collection, options);
		for (const item of page.items) {
			if (item.slug) entries.push({ id: item.id, slug: item.slug, data: item.data });
		}
		cursor = page.nextCursor;
	} while (cursor && entries.length < MAX_ENTRIES);
	return entries;
}

/**
 * The comic collection's entries by slug, with their series and number.
 * Trashed entries are included because they keep their slugs.
 */
export async function loadExisting(config: ComicCollection): Promise<Map<string, ExistingEntry>> {
	const existing = new Map<string, ExistingEntry>();
	const [live, trashed] = await Promise.all([
		listAll(config.collection),
		listAll(config.collection, true),
	]);
	const tagged = [
		...trashed.map((entry) => ({ entry, trashed: true })),
		// Live entries win if a slug is somehow in both.
		...live.map((entry) => ({ entry, trashed: false })),
	];
	for (const { entry, trashed: inTrash } of tagged) {
		const title = entry.data[config.titleField];
		const series = config.seriesField ? entry.data[config.seriesField] : undefined;
		const number = config.numberField ? entry.data[config.numberField] : undefined;
		existing.set(entry.slug, {
			id: entry.id,
			title: typeof title === "string" ? title : undefined,
			series: typeof series === "string" ? series : undefined,
			number: typeof number === "number" ? number : undefined,
			trashed: inTrash,
		});
	}
	return existing;
}

/**
 * Uploads a comic's images in order, splitting tall strips, as `pages` items.
 * If one fails, the ones already uploaded are deleted again.
 */
export async function uploadPages(
	files: File[],
	onProgress: (message: string) => void,
): Promise<PageItem[]> {
	const pages: PageItem[] = [];
	try {
		for (const file of files) {
			onProgress(`Preparing ${file.name}`);
			for (const part of await splitTallImage(file)) {
				onProgress(`Uploading ${part.name}`);
				const item: UploadedMedia = await uploadMedia(part);
				pages.push({ image: toImageValue(item), alt: "", transcript: "", hovertext: "" });
			}
		}
	} catch (cause) {
		await discardPages(pages);
		throw cause;
	}
	return pages;
}

/** Deletes uploaded page images that no entry uses (best effort). */
export async function discardPages(pages: PageItem[]): Promise<void> {
	for (const page of pages) {
		if (!page.image?.id) continue;
		try {
			await deleteMedia(page.image.id);
		} catch {
			// Left in the media library; harmless.
		}
	}
}

export interface NewComic {
	slug: string;
	title: string;
	series?: string | undefined;
	chapter?: string | undefined;
	number: number | null;
	pages: PageItem[];
}

/** Creates a comic as a draft and returns its ID. */
export async function createComic(config: ComicCollection, comic: NewComic): Promise<string> {
	const data: Record<string, unknown> = {
		[config.titleField]: comic.title,
		[config.pagesField]: comic.pages,
	};
	if (config.seriesField && comic.series) data[config.seriesField] = comic.series;
	if (config.chapterField && comic.chapter) data[config.chapterField] = comic.chapter;
	if (config.numberField && comic.number !== null) data[config.numberField] = comic.number;
	const item = await createContent(config.collection, { slug: comic.slug, data });
	return item.id;
}

/**
 * Publishes now, or with a past date (backdating, which needs the
 * `content:publish_any` permission). The admin's `publishContent` helper
 * can't send a date, so this calls the same endpoint directly.
 */
export async function publishComic(
	collection: string,
	id: string,
	publishedAt?: Date,
): Promise<void> {
	if (!publishedAt) {
		await publishContent(collection, id);
		return;
	}
	const response = await apiFetch(
		`${API_BASE}/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/publish`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ publishedAt: publishedAt.toISOString() }),
		},
	);
	await parseApiResponse(response, "Couldn't publish");
}

export async function scheduleComic(collection: string, id: string, at: Date): Promise<void> {
	await scheduleContent(collection, id, at.toISOString());
}

/** Deletes a trashed entry for good; one that's already gone counts as done. */
export async function deleteComicForGood(collection: string, id: string): Promise<void> {
	try {
		await permanentDeleteContent(collection, id);
	} catch (cause) {
		if (cause instanceof ApiResponseError && cause.status === 404) return;
		throw cause;
	}
}

/** Moves an entry to the trash; one that's already gone counts as done. */
export async function trashComic(collection: string, id: string): Promise<void> {
	try {
		await deleteContent(collection, id);
	} catch (cause) {
		if (cause instanceof ApiResponseError && cause.status === 404) return;
		throw cause;
	}
}
