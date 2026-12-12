/**
 * Planning a bulk upload: grouping image files into comics, titles and slugs,
 * numbering, publishing dates, and spotting duplicates. Everything here is
 * pure, so the page recomputes the plan on every change and the tests cover it
 * without a browser.
 */

/** How files become comics. */
export type GroupMode = "each" | "name" | "folder";

/** The parts of a `File` the planner reads. `path` is `webkitRelativePath`. */
export interface SourceFile {
	name: string;
	path?: string | undefined;
	/** The file's fingerprint (see ../fingerprint.ts), once it's been read. */
	hash?: string | undefined;
}

export interface FileGroup<F> {
	/** Identifies the group; also the source of the default title. */
	key: string;
	files: F[];
}

const naturalOrder = (a: string, b: string) =>
	a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export function stripExtension(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(0, dot) : name;
}

/** A trailing page number: `-2`, `_02`, ` p2`, `.page-3`. */
const PAGE_SUFFIX = /[-_. ]+(?:p|pg|page)?[-_ ]?\d{1,4}$/i;

function fullPath(file: SourceFile): string {
	return file.path || file.name;
}

/** The comic a file belongs to, for the given mode. */
export function groupKey(file: SourceFile, mode: GroupMode): string {
	const base = stripExtension(file.name);
	if (mode === "name") return base.replace(PAGE_SUFFIX, "") || base;
	if (mode === "folder") {
		const parts = fullPath(file).split("/");
		return parts.length > 1 ? parts.slice(0, -1).join("/") : base;
	}
	const path = fullPath(file);
	return stripExtension(path);
}

/** Groups files into comics, in natural name order (2 before 10). */
export function groupFiles<F extends SourceFile>(files: F[], mode: GroupMode): FileGroup<F>[] {
	const groups = new Map<string, F[]>();
	const sorted = [...files].sort((a, b) => naturalOrder(fullPath(a), fullPath(b)));
	for (const file of sorted) {
		const key = groupKey(file, mode);
		const list = groups.get(key);
		if (list) list.push(file);
		else groups.set(key, [file]);
	}
	return [...groups.entries()]
		.sort(([a], [b]) => naturalOrder(a, b))
		.map(([key, list]) => ({ key, files: list }));
}

/**
 * A readable title from a file or folder name: `012-the-keeper` becomes
 * "The keeper". Returns "" when nothing but numbers is left, so the caller can
 * fall back to the series title and number.
 */
export function titleFromKey(key: string): string {
	const last = key.split("/").pop() ?? key;
	let words = last.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
	const withoutNumber = words.replace(/^(?:#|no\.?\s*|ep\.?\s*|episode\s+)?\d+[.:)]?\s+/i, "");
	if (withoutNumber) words = withoutNumber;
	if (/^[\d\s.#]*$/.test(words)) return "";
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** URL slug: lower case, ASCII letters and digits, single dashes. */
export function slugify(text: string): string {
	return text
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 80)
		.replace(/-+$/g, "");
}

/** The next free number: one more than the highest used, or 1. */
export function nextNumber(used: Iterable<number>): number {
	let max = 0;
	for (const value of used) if (Number.isFinite(value) && value > max) max = value;
	return Math.floor(max) + 1;
}

// ── Dates ────────────────────────────────────────────────────────────────

/** A wall-clock date and time, read in the site's timezone. */
export interface LocalDateTime {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
}

/** Parses a `datetime-local` input value (`2026-12-24T09:30`). */
export function parseLocalDateTime(value: string): LocalDateTime | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
	if (!match) return null;
	const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
		number,
		number,
		number,
		number,
		number,
	];
	if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
	return { year, month, day, hour, minute };
}

/** Formats a wall-clock time for a `datetime-local` input. */
export function formatLocalDateTime(value: LocalDateTime): string {
	const pad = (n: number, width = 2) => String(n).padStart(width, "0");
	return `${pad(value.year, 4)}-${pad(value.month)}-${pad(value.day)}T${pad(value.hour)}:${pad(value.minute)}`;
}

/** How far a timezone is ahead of UTC at an instant, in minutes. */
function offsetMinutes(instant: number, timeZone: string): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	}).formatToParts(new Date(instant));
	const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
	const wall = Date.UTC(
		get("year"),
		get("month") - 1,
		get("day"),
		get("hour"),
		get("minute"),
		get("second"),
	);
	return Math.round((wall - Math.floor(instant / 1000) * 1000) / 60_000);
}

/**
 * The instant a wall-clock time happens in a timezone (an IANA name such as
 * "Asia/Dhaka"). Without a timezone, or with one the browser doesn't know, the
 * browser's own timezone is used.
 */
export function zonedTimeToUtc(local: LocalDateTime, timeZone?: string): Date {
	const { year, month, day, hour, minute } = local;
	if (timeZone) {
		try {
			const guess = Date.UTC(year, month - 1, day, hour, minute);
			const first = offsetMinutes(guess, timeZone);
			let result = guess - first * 60_000;
			const second = offsetMinutes(result, timeZone);
			// Across a daylight-saving change the first guess used the wrong offset.
			if (second !== first) result = guess - second * 60_000;
			return new Date(result);
		} catch {
			// Unknown timezone: fall through to the browser's.
		}
	}
	return new Date(year, month - 1, day, hour, minute);
}

/** The wall-clock time of an instant in a timezone. */
export function utcToZonedTime(instant: Date, timeZone?: string): LocalDateTime {
	if (timeZone) {
		try {
			const shifted = new Date(
				instant.getTime() + offsetMinutes(instant.getTime(), timeZone) * 60_000,
			);
			return {
				year: shifted.getUTCFullYear(),
				month: shifted.getUTCMonth() + 1,
				day: shifted.getUTCDate(),
				hour: shifted.getUTCHours(),
				minute: shifted.getUTCMinutes(),
			};
		} catch {
			// Unknown timezone: fall through to the browser's.
		}
	}
	return {
		year: instant.getFullYear(),
		month: instant.getMonth() + 1,
		day: instant.getDate(),
		hour: instant.getHours(),
		minute: instant.getMinutes(),
	};
}

/** How often scheduled comics come out. Weekdays: 0 is Sunday … 6 is Saturday. */
export type Cadence = { kind: "days"; every: number } | { kind: "weekdays"; days: number[] };

/**
 * The wall-clock release times for `count` comics, starting at `start` (which
 * counts as the first release on a weekday schedule only if its day is picked).
 */
export function releaseTimes(
	start: LocalDateTime,
	cadence: Cadence,
	count: number,
): LocalDateTime[] {
	const times: LocalDateTime[] = [];
	if (count <= 0) return times;
	// Calendar arithmetic on a UTC date, so daylight saving can't shift days.
	const day = new Date(Date.UTC(start.year, start.month - 1, start.day));
	const at = (date: Date): LocalDateTime => ({
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
		hour: start.hour,
		minute: start.minute,
	});
	if (cadence.kind === "days") {
		const every = Math.max(1, Math.floor(cadence.every) || 1);
		for (let i = 0; i < count; i++) {
			times.push(at(day));
			day.setUTCDate(day.getUTCDate() + every);
		}
		return times;
	}
	const days = new Set(cadence.days.filter((d) => d >= 0 && d <= 6));
	if (days.size === 0) return times;
	while (times.length < count) {
		if (days.has(day.getUTCDay())) times.push(at(day));
		day.setUTCDate(day.getUTCDate() + 1);
	}
	return times;
}

// ── The plan ─────────────────────────────────────────────────────────────

/** An entry already in the collection, by slug. */
export interface ExistingEntry {
	id: string;
	title?: string | undefined;
	/** In the trash, where it still holds its slug. */
	trashed?: boolean | undefined;
	series?: string | undefined;
	number?: number | undefined;
}

export type Publishing =
	| { mode: "draft" }
	| { mode: "publish" }
	| { mode: "schedule"; start: LocalDateTime; cadence: Cadence; timeZone?: string | undefined }
	/** Release times reserved in `emdash-releases` (its `slots/reserve` route), in order. */
	| { mode: "slots"; slots: readonly Date[] };

export interface PlanOptions {
	/** The series slug, when the collection has a series field. */
	series?: string | undefined;
	seriesTitle?: string | undefined;
	titleMode: "filename" | "series-number";
	/** The first new comic's number, or null when the collection has no number field. */
	startNumber: number | null;
	/** Every entry in the collection, by slug (drafts and scheduled ones too). */
	existing: ReadonlyMap<string, ExistingEntry>;
	/** The slugs of the entries (not trashed) whose pages came from each fingerprint. */
	fingerprints?: ReadonlyMap<string, readonly string[]> | undefined;
	publishing: Publishing;
	/**
	 * The series' early-access days, when `emdash-releases` is installed: it
	 * sets each scheduled comic's `early_access_at` that long before release.
	 */
	earlyAccessDays?: number | undefined;
	/** The current time, for telling backdated releases from scheduled ones. */
	now?: Date | undefined;
}

/** Changes the editor made to a row in the preview. */
export interface RowOverride {
	title?: string;
	slug?: string;
	skip?: boolean;
}

export type RowState =
	/** Will be created. */
	| "new"
	/** An entry with these images or this slug exists already; skipped, so re-running a batch is safe. */
	| "exists"
	/** Can't be created as it stands (no slug, or the same slug as an earlier row). */
	| "conflict"
	/** Unticked by the editor. */
	| "skipped";

export interface PlannedRow<F> {
	key: string;
	files: F[];
	title: string;
	slug: string;
	/** True when the slug was typed rather than derived from the title. */
	slugEdited: boolean;
	number: number | null;
	/** When it's published (past: backdated) or scheduled (future). Null for drafts and "publish now". */
	releaseAt: Date | null;
	/**
	 * When supporters can read it, as `emdash-releases` will set it once the
	 * comic is scheduled. Null without early access, or when it's published at once.
	 */
	earlyAccessAt: Date | null;
	state: RowState;
	/** Why the row is skipped or in conflict, or a warning for a new row. */
	note?: string;
	existingId?: string;
}

function defaultTitle(key: string, options: PlanOptions, number: number | null): string {
	const byNumber = () => {
		const name = options.seriesTitle?.trim() || "Comic";
		return number === null ? name : `${name} #${number}`;
	};
	if (options.titleMode === "series-number") return byNumber();
	return titleFromKey(key) || byNumber();
}

/**
 * The entry holding the most of these files' images, by fingerprint, and how
 * many of the files it holds. Null when none of them is in an entry.
 */
export function imageMatch(
	files: readonly SourceFile[],
	fingerprints: ReadonlyMap<string, readonly string[]>,
): { slug: string; count: number } | null {
	const counts = new Map<string, number>();
	for (const file of files) {
		if (!file.hash) continue;
		for (const slug of new Set(fingerprints.get(file.hash))) {
			counts.set(slug, (counts.get(slug) ?? 0) + 1);
		}
	}
	let best: { slug: string; count: number } | null = null;
	for (const [slug, count] of counts) if (!best || count > best.count) best = { slug, count };
	return best;
}

/**
 * Turns file groups into the rows the page previews and then creates. Numbers
 * and release dates go to new rows only, in order, so re-running a batch after
 * a failure fills in what's missing without renumbering what's there.
 *
 * Duplicates are found by their images first: a group whose images are all in
 * one entry already is that entry, whatever its title or slug. Typing a slug
 * for the row creates it anyway (with a warning). Then by slug, which also
 * catches entries made before pages kept fingerprints.
 */
export function planRows<F extends SourceFile>(
	groups: FileGroup<F>[],
	options: PlanOptions,
	overrides: ReadonlyMap<string, RowOverride> = new Map(),
): PlannedRow<F>[] {
	const usedNumbers = new Set<number>();
	for (const entry of options.existing.values()) {
		const sameSeries = options.series === undefined || entry.series === options.series;
		if (entry.number !== undefined && sameSeries && !entry.trashed) usedNumbers.add(entry.number);
	}

	let next = options.startNumber;
	const seen = new Map<string, number>();
	const rows = groups.map((group, index): PlannedRow<F> => {
		const override = overrides.get(group.key) ?? {};
		const match = options.fingerprints ? imageMatch(group.files, options.fingerprints) : null;
		const matched = match ? options.existing.get(match.slug) : undefined;
		const sameImages =
			match !== null &&
			matched !== undefined &&
			!matched.trashed &&
			match.count === group.files.length &&
			override.slug === undefined;
		// Title and slug as if the row takes the next number.
		const title = override.title ?? defaultTitle(group.key, options, next);
		const row: PlannedRow<F> = {
			key: group.key,
			files: group.files,
			title,
			slug: sameImages ? match.slug : slugify(override.slug ?? title),
			slugEdited: override.slug !== undefined,
			number: null,
			releaseAt: null,
			earlyAccessAt: null,
			state: "new",
		};
		const existing = row.slug ? options.existing.get(row.slug) : undefined;
		if (override.skip) {
			row.state = "skipped";
			row.note = "Unticked";
		} else if (existing?.trashed) {
			row.state = "conflict";
			row.existingId = existing.id;
			row.note = "A comic in the trash has this slug: delete it for good, or change the slug";
		} else if (existing) {
			row.state = "exists";
			row.existingId = existing.id;
			row.number = existing.number ?? null;
			row.note = sameImages ? "Already uploaded (same images)" : "Already exists";
		} else if (!row.slug) {
			row.state = "conflict";
			row.note = "Needs a slug";
		} else if (seen.has(row.slug)) {
			row.state = "conflict";
			row.note = `Same slug as row ${(seen.get(row.slug) ?? 0) + 1}`;
		}
		if (row.slug && !seen.has(row.slug)) seen.set(row.slug, index);

		if (row.state === "new") {
			const warnings: string[] = [];
			if (match && matched && !matched.trashed) {
				const name = `“${matched.title || match.slug}”`;
				const total = group.files.length;
				warnings.push(
					match.count === total
						? `Same images as ${name}`
						: `${match.count} of ${total} images are already in ${name}`,
				);
			}
			if (next !== null) {
				row.number = next;
				if (usedNumbers.has(next)) warnings.push(`Number ${next} is already used`);
				next++;
			}
			if (warnings.length > 0) row.note = warnings.join(". ");
		} else if (override.title === undefined) {
			// Rows that won't be created don't take a number, so don't show one.
			row.title = existing?.title || defaultTitle(group.key, options, row.number);
		}
		return row;
	});

	// Release times for rows that will be created.
	const creating = rows.filter((row) => row.state === "new");
	const { publishing } = options;
	if (publishing.mode === "schedule") {
		const times = releaseTimes(publishing.start, publishing.cadence, creating.length);
		creating.forEach((row, i) => {
			const time = times[i];
			row.releaseAt = time ? zonedTimeToUtc(time, publishing.timeZone) : null;
		});
	} else if (publishing.mode === "slots") {
		creating.forEach((row, i) => {
			row.releaseAt = publishing.slots[i] ?? null;
			if (!row.releaseAt) row.note = [row.note, "Needs a release slot"].filter(Boolean).join(". ");
		});
	}
	const now = options.now ?? new Date();
	for (const row of creating) {
		if (row.releaseAt)
			row.earlyAccessAt = earlyAccessFrom(row.releaseAt, options.earlyAccessDays, now);
	}
	return rows;
}

/** Whether a release time is due now (published, backdated) rather than scheduled. */
export function isDue(releaseAt: Date, now: Date = new Date()): boolean {
	return releaseAt.getTime() <= now.getTime() + 60_000;
}

const DAY_MS = 86_400_000;

/** The longest early access `emdash-releases` gives: a year. */
export const MAX_EARLY_ACCESS_DAYS = 366;

/**
 * A series' `early_access_days` as `emdash-releases` reads it: whole days,
 * 0 for none, at most a year.
 */
export function readEarlyAccessDays(value: unknown): number {
	const days = typeof value === "string" ? Number(value) : value;
	if (typeof days !== "number" || !Number.isFinite(days) || days <= 0) return 0;
	return Math.min(Math.floor(days), MAX_EARLY_ACCESS_DAYS);
}

/**
 * When supporters can read a comic scheduled for `releaseAt`: what
 * `emdash-releases` writes to `early_access_at` when the comic is scheduled
 * (the release time minus the series' early-access days). Null when the series
 * has no early access, or when the comic is published straight away.
 */
export function earlyAccessFrom(
	releaseAt: Date,
	days: number | undefined,
	now: Date = new Date(),
): Date | null {
	const whole = readEarlyAccessDays(days);
	if (whole === 0 || isDue(releaseAt, now)) return null;
	return new Date(releaseAt.getTime() - whole * DAY_MS);
}
