import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ImageValue } from "./media.js";

/**
 * What an import has done so far, saved after every step so an interrupted
 * import picks up where it stopped. One file per source and site, in
 * `.emdash-webcomic/imports/` in the site's folder.
 */

export interface UploadedSegment {
	value: ImageValue;
	/** Fingerprint of the original file (shared by all its segments). */
	hash: string;
}

export interface ComicProgress {
	id: string;
	slug: string;
	done: boolean;
}

export interface ImportState {
	version: 1;
	site: string;
	startedAt: string;
	/** Series slug → entry ID. */
	series: Record<string, string>;
	/** Planned chapter slug → the slug it was created (or found) under. */
	chapters: Record<string, string>;
	/** Each series' highest comic and chapter numbers before the import. */
	offsets: Record<string, { comics: number; chapters: number }>;
	/** "taxonomy/slug" → term ID. */
	terms: Record<string, string>;
	/** Image address → its uploaded segments. */
	media: Record<string, UploadedSegment[]>;
	/** Source ID → the comic created for it. */
	comics: Record<string, ComicProgress>;
	/** Source IDs whose comments are in. */
	comments: Record<string, true>;
	/** Old paths that now redirect. */
	redirects: Record<string, true>;
}

export function emptyState(site: string, now = new Date()): ImportState {
	return {
		version: 1,
		site,
		startedAt: now.toISOString(),
		series: {},
		chapters: {},
		offsets: {},
		terms: {},
		media: {},
		comics: {},
		comments: {},
		redirects: {},
	};
}

export class StateFile {
	constructor(
		readonly path: string,
		public state: ImportState,
	) {}

	/** Opens the saved state, or starts a new one. */
	static open(path: string, site: string): { file: StateFile; resumed: boolean } {
		try {
			const saved = JSON.parse(readFileSync(path, "utf8")) as ImportState;
			if (saved.version === 1 && saved.site === site) {
				return { file: new StateFile(path, saved), resumed: true };
			}
		} catch {
			// Nothing saved yet, or unreadable: start over.
		}
		return { file: new StateFile(path, emptyState(site)), resumed: false };
	}

	save(): void {
		mkdirSync(dirname(this.path), { recursive: true });
		const temporary = `${this.path}.tmp`;
		writeFileSync(temporary, `${JSON.stringify(this.state, null, "\t")}\n`);
		renameSync(temporary, this.path);
	}
}
