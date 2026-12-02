/**
 * Recent bulk uploads, kept in the browser so a whole batch can be moved to
 * the trash afterwards. Each entry is recorded as soon as it's created, so a
 * batch that stopped halfway can still be undone.
 */

export interface BatchEntry {
	id: string;
	title: string;
}

export interface Batch {
	id: string;
	collection: string;
	/** Series slug, when there is one. */
	series?: string | undefined;
	createdAt: string;
	entries: BatchEntry[];
	/** Set once the batch was moved to the trash. */
	undoneAt?: string | undefined;
	/** Set once the trashed batch was deleted for good. */
	deletedAt?: string | undefined;
}

export const HISTORY_KEY = "mm-comics:bulk-uploads";
export const HISTORY_LIMIT = 10;

function isBatch(value: unknown): value is Batch {
	if (!value || typeof value !== "object") return false;
	const batch = value as Record<string, unknown>;
	return (
		typeof batch.id === "string" &&
		typeof batch.collection === "string" &&
		typeof batch.createdAt === "string" &&
		Array.isArray(batch.entries) &&
		batch.entries.every(
			(entry) =>
				!!entry &&
				typeof entry === "object" &&
				typeof (entry as BatchEntry).id === "string" &&
				typeof (entry as BatchEntry).title === "string",
		)
	);
}

/** Reads stored history, dropping anything malformed. */
export function parseHistory(raw: string | null): Batch[] {
	if (!raw) return [];
	try {
		const value: unknown = JSON.parse(raw);
		return Array.isArray(value) ? value.filter(isBatch) : [];
	} catch {
		return [];
	}
}

/** Puts a batch first (replacing an older copy) and keeps the newest few. */
export function upsertBatch(history: Batch[], batch: Batch, limit = HISTORY_LIMIT): Batch[] {
	return [batch, ...history.filter((item) => item.id !== batch.id)].slice(0, limit);
}

/** Browser storage access that never throws (private windows, blocked storage). */
export const historyStore = {
	read(): Batch[] {
		try {
			return parseHistory(globalThis.localStorage?.getItem(HISTORY_KEY) ?? null);
		} catch {
			return [];
		}
	},
	write(history: Batch[]): void {
		try {
			globalThis.localStorage?.setItem(HISTORY_KEY, JSON.stringify(history));
		} catch {
			// Storage is full or blocked; the batch just can't be undone from here later.
		}
	},
};
