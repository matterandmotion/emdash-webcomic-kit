/**
 * Recent bulk uploads, as the plugin's `batches` route returns them (see
 * ../../batches.ts), and what has become of their comics since.
 */
import type { Batch, BatchEntry } from "../../batches.js";

export type { Batch, BatchEntry };

function isEntry(value: unknown): value is BatchEntry {
	if (!value || typeof value !== "object") return false;
	const entry = value as Partial<BatchEntry>;
	return typeof entry.id === "string" && typeof entry.title === "string";
}

function isBatch(value: unknown): value is Batch {
	if (!value || typeof value !== "object") return false;
	const batch = value as Partial<Batch>;
	return (
		typeof batch.id === "string" &&
		typeof batch.collection === "string" &&
		typeof batch.createdAt === "string" &&
		typeof batch.by?.id === "string" &&
		Array.isArray(batch.entries) &&
		batch.entries.every(isEntry)
	);
}

/** Reads the route's `batches`, dropping anything malformed. */
export function parseBatches(value: unknown): Batch[] {
	return Array.isArray(value) ? value.filter(isBatch) : [];
}

/** Where an entry is now. Entries deleted for good are in neither state. */
export type EntryState = "live" | "trashed";

/** A batch's comics that are still live, and those in the trash. */
export function batchStatus(
	batch: Batch,
	states: ReadonlyMap<string, EntryState>,
): { live: BatchEntry[]; trashed: BatchEntry[] } {
	return {
		live: batch.entries.filter((entry) => states.get(entry.id) === "live"),
		trashed: batch.entries.filter((entry) => states.get(entry.id) === "trashed"),
	};
}
