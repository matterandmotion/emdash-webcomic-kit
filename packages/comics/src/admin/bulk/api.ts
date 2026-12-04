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
	fetchContentList,
	fetchTrashedContent,
	parseApiResponse,
	permanentDeleteContent,
	publishContent,
	scheduleContent,
	uploadMedia,
} from "@emdash-cms/admin";
import type { BatchInput } from "../../batches.js";
import { PLUGIN_ID } from "../../id.js";
import { readPages, toImageValue, type UploadedMedia } from "../media.js";
import { splitTallImage } from "../slice.js";
import type { PageItem } from "../types.js";
import type { ComicCollection } from "./config.js";
import { RELEASES_PLUGIN } from "./config.js";
import { type Batch, type EntryState, parseBatches } from "./history.js";
import type { ExistingEntry } from "./plan.js";
import { HOLD_MINUTES, type ReserveRequest, type ReserveResponse } from "./slots.js";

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

/** What's in the comic collection already. */
export interface ExistingIndex {
	/** Every entry by slug, with its series and number. Trashed ones keep their slugs, so they're here too. */
	entries: Map<string, ExistingEntry>;
	/** For each image fingerprint, the slugs of the live entries whose pages came from it. */
	fingerprints: Map<string, string[]>;
	/** Each entry's ID, live or in the trash. */
	states: Map<string, EntryState>;
}

export async function loadExisting(config: ComicCollection): Promise<ExistingIndex> {
	const index: ExistingIndex = { entries: new Map(), fingerprints: new Map(), states: new Map() };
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
		index.entries.set(entry.slug, {
			id: entry.id,
			title: typeof title === "string" ? title : undefined,
			series: typeof series === "string" ? series : undefined,
			number: typeof number === "number" ? number : undefined,
			trashed: inTrash,
		});
		index.states.set(entry.id, inTrash ? "trashed" : "live");
		if (inTrash) continue;
		for (const page of readPages(entry.data[config.pagesField])) {
			if (!page.sourceHash) continue;
			const slugs = index.fingerprints.get(page.sourceHash) ?? [];
			if (!slugs.includes(entry.slug)) slugs.push(entry.slug);
			index.fingerprints.set(page.sourceHash, slugs);
		}
	}
	return index;
}

/**
 * Uploads a comic's images in order, splitting tall strips, as `pages` items
 * that keep each file's fingerprint.
 *
 * If one fails, the ones already uploaded stay in the media library. They
 * can't safely be deleted: EmDash hands back the existing media item when the
 * same file is uploaded again, so an image may belong to another comic too.
 * A retry reuses them for the same reason.
 */
export async function uploadPages(
	files: Array<{ file: File; hash?: string | undefined }>,
	onProgress: (message: string) => void,
): Promise<PageItem[]> {
	const pages: PageItem[] = [];
	for (const { file, hash } of files) {
		onProgress(`Preparing ${file.name}`);
		for (const part of await splitTallImage(file)) {
			onProgress(`Uploading ${part.name}`);
			const item: UploadedMedia = await uploadMedia(part);
			const page: PageItem = { image: toImageValue(item), alt: "", transcript: "", hovertext: "" };
			if (hash) page.sourceHash = hash;
			pages.push(page);
		}
	}
	return pages;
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

const ROUTES = `${API_BASE}/plugins/${PLUGIN_ID}`;

/** The collection's recent bulk uploads, newest first. */
export async function fetchBatches(collection: string): Promise<Batch[]> {
	const response = await apiFetch(`${ROUTES}/batches?${new URLSearchParams({ collection })}`);
	const data = (await parseApiResponse(response, "Couldn't load recent uploads")) as {
		batches?: unknown;
	} | null;
	return parseBatches(data?.batches);
}

/** Records a bulk upload with the comics it has created so far. */
export async function recordBatch(batch: BatchInput): Promise<void> {
	const response = await apiFetch(`${ROUTES}/save-batch`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(batch),
	});
	await parseApiResponse(response, "Couldn't record the upload");
}

const RELEASES = `${API_BASE}/plugins/${RELEASES_PLUGIN}`;

/**
 * Asks `emdash-releases` to hold the series' next free release times
 * (`slots/reserve`, administrators only). A refusal comes back as
 * `{ ok: false, error }`; other failures throw.
 */
export async function reserveReleaseSlots(
	collection: string,
	series: string,
	request: ReserveRequest,
): Promise<ReserveResponse> {
	const response = await apiFetch(`${RELEASES}/slots/reserve`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ collection, series, minutes: HOLD_MINUTES, ...request }),
	});
	if (response.status === 403) return { ok: false, error: "forbidden" };
	const data = (await parseApiResponse(response, "Couldn't reserve release slots")) as unknown;
	if (!data || typeof data !== "object" || typeof (data as { ok?: unknown }).ok !== "boolean") {
		throw new Error("emdash-releases sent an answer this page doesn't understand");
	}
	return data as ReserveResponse;
}

/**
 * Lets go of the slots a `slots/reserve` call still holds (`slots/release`).
 * `keepalive` lets the request finish while the page is closing.
 */
export async function releaseReleaseSlots(
	tokens: readonly string[],
	keepalive = false,
): Promise<void> {
	await Promise.all(
		tokens.map(async (token) => {
			const response = await apiFetch(`${RELEASES}/slots/release`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ token }),
				keepalive,
			});
			await parseApiResponse(response, "Couldn't let the release slots go");
		}),
	);
}
