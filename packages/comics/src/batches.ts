/**
 * Bulk upload history, kept in the plugin's storage so a recent batch can be
 * undone from any browser, by anyone who can create comics. A batch records
 * which comics an upload created and who ran it. Whether those comics are
 * still there or in the trash is read from the content itself, so the history
 * can't go out of date when someone restores or deletes one by hand.
 */

/** How long a batch can be undone from the bulk upload page. */
export const BATCH_RETENTION_DAYS = 30;
/** How many recent batches the page lists. */
export const BATCH_LIST_LIMIT = 20;
/** More comics than any one upload should create. */
export const MAX_BATCH_ENTRIES = 2000;

export interface BatchEntry {
	id: string;
	title: string;
}

/** A stored batch. The storage ID is the batch ID, which the browser picks. */
export interface BatchRecord {
	collection: string;
	/** Series slug, when there is one. */
	series?: string;
	createdAt: string;
	/** Who ran the upload: their user ID, and their name when they have one. */
	by: { id: string; name?: string };
	entries: BatchEntry[];
}

export interface Batch extends BatchRecord {
	id: string;
}

export interface BatchInput {
	id: string;
	collection: string;
	series?: string;
	entries: BatchEntry[];
}

/** The storage calls this module makes (EmDash's `StorageCollection`). */
export interface BatchStore {
	get(id: string): Promise<unknown>;
	put(id: string, data: BatchRecord): Promise<void>;
	query(options: {
		where?: Record<string, string | { gte?: string; lt?: string }>;
		orderBy?: Record<string, "asc" | "desc">;
		limit?: number;
	}): Promise<{ items: Array<{ id: string; data: unknown }> }>;
	deleteMany(ids: string[]): Promise<number>;
}

/** Storage indexes the queries below need. */
export const BATCH_INDEXES = ["createdAt", ["collection", "createdAt"]];

const BATCH_ID = /^[A-Za-z0-9-]{8,64}$/;
const SLUG = /^[A-Za-z0-9_-]{1,100}$/;

function text(value: unknown, max: number): string | undefined {
	return typeof value === "string" ? value.slice(0, max) : undefined;
}

/** Checks a save request's body. Returns the batch, or why it's not acceptable. */
export function parseBatchInput(input: unknown): BatchInput | { error: string } {
	if (!input || typeof input !== "object") return { error: "Expected a JSON object" };
	const body = input as Record<string, unknown>;
	if (typeof body.id !== "string" || !BATCH_ID.test(body.id)) return { error: "Invalid batch id" };
	if (typeof body.collection !== "string" || !SLUG.test(body.collection)) {
		return { error: "Invalid collection" };
	}
	if (body.series !== undefined && (typeof body.series !== "string" || !SLUG.test(body.series))) {
		return { error: "Invalid series" };
	}
	if (!Array.isArray(body.entries) || body.entries.length > MAX_BATCH_ENTRIES) {
		return { error: `Expected up to ${MAX_BATCH_ENTRIES} entries` };
	}
	const entries: BatchEntry[] = [];
	for (const item of body.entries) {
		const entry = item as Record<string, unknown> | null;
		const id = text(entry?.id, 100);
		if (!id) return { error: "Each entry needs an id" };
		entries.push({ id, title: text(entry?.title, 300) ?? "" });
	}
	return {
		id: body.id,
		collection: body.collection,
		...(typeof body.series === "string" ? { series: body.series } : {}),
		entries,
	};
}

function isRecord(value: unknown): value is BatchRecord {
	if (!value || typeof value !== "object") return false;
	const record = value as Partial<BatchRecord>;
	return (
		typeof record.collection === "string" &&
		typeof record.createdAt === "string" &&
		typeof record.by?.id === "string" &&
		Array.isArray(record.entries)
	);
}

function cutoff(now: Date): string {
	return new Date(now.getTime() - BATCH_RETENTION_DAYS * 86_400_000).toISOString();
}

/**
 * Records a batch, or updates it as more comics are created. Only the person
 * who started a batch can change it. Batches past the retention period are
 * removed on the way.
 */
export async function saveBatch(
	store: BatchStore,
	input: BatchInput,
	user: { id: string; name?: string | null },
	now = new Date(),
): Promise<{ ok: true; batch: Batch } | { ok: false; forbidden: true }> {
	const stored = await store.get(input.id);
	const previous = isRecord(stored) ? stored : null;
	if (previous && previous.by.id !== user.id) return { ok: false, forbidden: true };
	const record: BatchRecord = {
		collection: input.collection,
		...(input.series ? { series: input.series } : {}),
		createdAt: previous?.createdAt ?? now.toISOString(),
		by: previous?.by ?? { id: user.id, ...(user.name ? { name: user.name } : {}) },
		entries: input.entries,
	};
	await store.put(input.id, record);
	await pruneBatches(store, now);
	return { ok: true, batch: { id: input.id, ...record } };
}

/** A collection's recent batches, newest first. */
export async function listBatches(
	store: BatchStore,
	collection: string,
	now = new Date(),
): Promise<Batch[]> {
	const result = await store.query({
		where: { collection, createdAt: { gte: cutoff(now) } },
		orderBy: { createdAt: "desc" },
		limit: BATCH_LIST_LIMIT,
	});
	return result.items.flatMap(({ id, data }) => (isRecord(data) ? [{ id, ...data }] : []));
}

/** Deletes batches past the retention period, a hundred at a time. */
export async function pruneBatches(store: BatchStore, now = new Date()): Promise<number> {
	const old = await store.query({ where: { createdAt: { lt: cutoff(now) } }, limit: 100 });
	if (old.items.length === 0) return 0;
	return store.deleteMany(old.items.map((item) => item.id));
}
