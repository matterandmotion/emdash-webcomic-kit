import { describe, expect, it } from "vitest";
import { findComicCollections, type ManifestLike } from "../src/admin/bulk/config.js";
import { type Batch, batchStatus, parseBatches } from "../src/admin/bulk/history.js";
import {
	type ExistingEntry,
	formatLocalDateTime,
	groupFiles,
	isDue,
	nextNumber,
	type PlanOptions,
	parseLocalDateTime,
	planRows,
	releaseTimes,
	slugify,
	titleFromKey,
	utcToZonedTime,
	zonedTimeToUtc,
} from "../src/admin/bulk/plan.js";

const file = (name: string, path?: string) => ({ name, path });
const keys = (groups: Array<{ key: string; files: Array<{ name: string }> }>) =>
	groups.map((group) => [group.key, group.files.map((f) => f.name)]);

describe("grouping files into comics", () => {
	it("makes one comic per image, in natural order", () => {
		const groups = groupFiles([file("ep10.png"), file("ep2.png"), file("ep1.png")], "each");
		expect(keys(groups)).toEqual([
			["ep1", ["ep1.png"]],
			["ep2", ["ep2.png"]],
			["ep10", ["ep10.png"]],
		]);
	});

	it("groups pages that differ only by a trailing page number", () => {
		const groups = groupFiles(
			[file("ep02-1.png"), file("ep01-10.png"), file("ep01-2.png"), file("ep01_p1.jpg")],
			"name",
		);
		expect(keys(groups)).toEqual([
			["ep01", ["ep01_p1.jpg", "ep01-2.png", "ep01-10.png"]],
			["ep02", ["ep02-1.png"]],
		]);
	});

	it("makes one comic per folder", () => {
		const groups = groupFiles(
			[
				file("2.png", "batch/ep1/2.png"),
				file("1.png", "batch/ep1/1.png"),
				file("1.png", "batch/ep2/1.png"),
				file("cover.png", "batch/cover.png"),
			],
			"folder",
		);
		expect(keys(groups)).toEqual([
			["batch", ["cover.png"]],
			["batch/ep1", ["1.png", "2.png"]],
			["batch/ep2", ["1.png"]],
		]);
	});
});

describe("titles, slugs and numbers", () => {
	it("makes readable titles from names", () => {
		expect(titleFromKey("012-the-keeper")).toBe("The keeper");
		expect(titleFromKey("batch/episode 12 the end")).toBe("The end");
		expect(titleFromKey("night_shift")).toBe("Night shift");
		expect(titleFromKey("ep01")).toBe("Ep01");
		expect(titleFromKey("001")).toBe("");
	});

	it("makes URL slugs", () => {
		expect(slugify("Café au lait!")).toBe("cafe-au-lait");
		expect(slugify("  --The   Keeper--  ")).toBe("the-keeper");
		expect(slugify("!!!")).toBe("");
		expect(slugify("a".repeat(100))).toHaveLength(80);
	});

	it("continues after the highest number", () => {
		expect(nextNumber([])).toBe(1);
		expect(nextNumber([3, 7, 2])).toBe(8);
	});
});

describe("dates", () => {
	it("reads and writes datetime-local values", () => {
		const value = parseLocalDateTime("2026-12-24T09:30");
		expect(value).toEqual({ year: 2026, month: 12, day: 24, hour: 9, minute: 30 });
		expect(value && formatLocalDateTime(value)).toBe("2026-12-24T09:30");
		expect(parseLocalDateTime("2026-13-01T09:00")).toBeNull();
		expect(parseLocalDateTime("tomorrow")).toBeNull();
	});

	it("converts a wall-clock time in the site's timezone to UTC", () => {
		const at = (iso: string, zone: string) =>
			zonedTimeToUtc(
				parseLocalDateTime(iso) ?? { year: 0, month: 0, day: 0, hour: 0, minute: 0 },
				zone,
			).toISOString();
		expect(at("2026-12-24T09:00", "Asia/Dhaka")).toBe("2026-12-24T03:00:00.000Z");
		expect(at("2026-01-15T09:00", "America/New_York")).toBe("2026-01-15T14:00:00.000Z");
		expect(at("2026-07-01T09:00", "America/New_York")).toBe("2026-07-01T13:00:00.000Z");
		expect(at("2026-07-01T09:00", "UTC")).toBe("2026-07-01T09:00:00.000Z");
	});

	it("falls back to the browser's timezone for an unknown one", () => {
		const local = { year: 2026, month: 5, day: 4, hour: 8, minute: 0 };
		expect(zonedTimeToUtc(local, "Not/AZone").getTime()).toBe(new Date(2026, 4, 4, 8, 0).getTime());
	});

	it("reads an instant as wall-clock time in a timezone", () => {
		expect(utcToZonedTime(new Date("2026-12-24T03:00:00Z"), "Asia/Dhaka")).toEqual({
			year: 2026,
			month: 12,
			day: 24,
			hour: 9,
			minute: 0,
		});
	});

	it("releases every few days, across month ends", () => {
		const start = { year: 2026, month: 1, day: 30, hour: 9, minute: 0 };
		const times = releaseTimes(start, { kind: "days", every: 2 }, 3).map(formatLocalDateTime);
		expect(times).toEqual(["2026-01-30T09:00", "2026-02-01T09:00", "2026-02-03T09:00"]);
	});

	it("releases on set weekdays", () => {
		// 2026-12-06 is a Sunday.
		const start = { year: 2026, month: 12, day: 6, hour: 18, minute: 30 };
		const times = releaseTimes(start, { kind: "weekdays", days: [1, 3, 5] }, 4).map(
			formatLocalDateTime,
		);
		expect(times).toEqual([
			"2026-12-07T18:30",
			"2026-12-09T18:30",
			"2026-12-11T18:30",
			"2026-12-14T18:30",
		]);
		expect(releaseTimes(start, { kind: "weekdays", days: [] }, 3)).toEqual([]);
	});

	it("treats past release times as due (backdated)", () => {
		const now = new Date("2026-12-02T10:00:00Z");
		expect(isDue(new Date("2026-11-01T00:00:00Z"), now)).toBe(true);
		expect(isDue(new Date("2026-12-03T00:00:00Z"), now)).toBe(false);
	});
});

describe("the plan", () => {
	const existing = new Map<string, ExistingEntry>([
		["the-keeper", { id: "A", title: "The Keeper", series: "lighthouse", number: 1 }],
		["fog", { id: "B", title: "Fog", series: "lighthouse", number: 2 }],
		["blink", { id: "C", title: "Blink", series: "night-shift", number: 3 }],
	]);
	const base: PlanOptions = {
		series: "lighthouse",
		seriesTitle: "The Lighthouse",
		titleMode: "filename",
		startNumber: 3,
		existing,
		publishing: { mode: "draft" },
	};
	const groups = (...names: string[]) =>
		groupFiles(
			names.map((name) => file(name)),
			"each",
		);

	it("numbers new comics and skips ones that exist, so a re-run is safe", () => {
		const rows = planRows(
			groups("01-the-keeper.png", "02-fog.png", "03-storm.png", "04-dawn.png"),
			base,
		);
		expect(rows.map((row) => [row.slug, row.state, row.number])).toEqual([
			["the-keeper", "exists", 1],
			["fog", "exists", 2],
			["storm", "new", 3],
			["dawn", "new", 4],
		]);
		expect(rows[0]?.existingId).toBe("A");
		expect(rows[0]?.title).toBe("The Keeper");
	});

	it("flags slugs held by comics in the trash, whose numbers are free again", () => {
		const withTrash = new Map(existing).set("storm", {
			id: "T",
			series: "lighthouse",
			number: 3,
			trashed: true,
		});
		const rows = planRows(groups("storm.png", "dawn.png"), { ...base, existing: withTrash });
		expect(rows.map((row) => [row.slug, row.state, row.number])).toEqual([
			["dawn", "new", 3],
			["storm", "conflict", null],
		]);
		expect(rows[0]?.note).toBeUndefined();
		expect(rows[1]?.note).toMatch(/in the trash/);
	});

	it("flags slugs used twice in one batch and empty slugs", () => {
		const rows = planRows(
			groupFiles([file("1.png", "a/storm/1.png"), file("1.png", "b/storm/1.png")], "folder"),
			base,
		);
		expect(rows.map((row) => [row.slug, row.state])).toEqual([
			["storm", "new"],
			["storm", "conflict"],
		]);
		expect(rows[1]?.note).toBe("Same slug as row 1");

		const empty = planRows(groups("storm.png"), base, new Map([["storm", { slug: "!!!" }]]));
		expect(empty[0]?.state).toBe("conflict");
		expect(empty[0]?.note).toBe("Needs a slug");
	});

	it("applies edits and unticked rows, which take no number", () => {
		const rows = planRows(
			groups("storm.png", "dawn.png", "dusk.png"),
			base,
			new Map([
				["storm", { skip: true }],
				["dawn", { title: "Dawn Patrol" }],
				["dusk", { slug: "Dusk Special" }],
			]),
		);
		expect(rows.map((row) => [row.title, row.slug, row.state, row.number])).toEqual([
			["Dawn Patrol", "dawn-patrol", "new", 3],
			["Dusk", "dusk-special", "new", 4],
			["Storm", "storm", "skipped", null],
		]);
		expect(rows[1]?.slugEdited).toBe(true);
	});

	it("warns when a chosen number is already used in the series", () => {
		const rows = planRows(groups("storm.png"), { ...base, startNumber: 2 });
		expect(rows[0]?.number).toBe(2);
		expect(rows[0]?.note).toBe("Number 2 is already used");
		// Number 3 belongs to another series, so it's free here.
		expect(planRows(groups("storm.png"), base)[0]?.note).toBeUndefined();
	});

	it("titles comics with the series and number", () => {
		const rows = planRows(groups("001.png", "002.png"), { ...base, titleMode: "series-number" });
		expect(rows.map((row) => [row.title, row.slug])).toEqual([
			["The Lighthouse #3", "the-lighthouse-3"],
			["The Lighthouse #4", "the-lighthouse-4"],
		]);
		// File names with only numbers fall back to the same.
		expect(planRows(groups("007.png"), base)[0]?.title).toBe("The Lighthouse #3");
	});

	it("works without a number field", () => {
		const rows = planRows(groups("storm.png"), { ...base, startNumber: null });
		expect(rows[0]?.number).toBeNull();
	});

	it("gives scheduled release times to new comics only, in order", () => {
		const rows = planRows(groups("01-the-keeper.png", "03-storm.png", "04-dawn.png"), {
			...base,
			publishing: {
				mode: "schedule",
				start: { year: 2026, month: 12, day: 24, hour: 9, minute: 0 },
				cadence: { kind: "days", every: 7 },
				timeZone: "UTC",
			},
		});
		expect(rows.map((row) => row.releaseAt?.toISOString() ?? null)).toEqual([
			null,
			"2026-12-24T09:00:00.000Z",
			"2026-12-31T09:00:00.000Z",
		]);
	});
});

describe("spotting images already in a comic", () => {
	const existing = new Map<string, ExistingEntry>([
		["fog", { id: "B", title: "Fog", series: "lighthouse", number: 2 }],
		["old", { id: "T", title: "Old", series: "lighthouse", number: 4, trashed: true }],
	]);
	const fingerprints = new Map([
		["sha1:fog-1", ["fog"]],
		["sha1:fog-2", ["fog"]],
		["sha1:old", ["old"]],
	]);
	const base: PlanOptions = {
		series: "lighthouse",
		seriesTitle: "The Lighthouse",
		titleMode: "series-number",
		startNumber: 3,
		existing,
		fingerprints,
		publishing: { mode: "draft" },
	};
	const hashed = (path: string, hash: string) => ({
		name: path.split("/").pop() ?? path,
		path,
		hash,
	});

	it("skips a comic whose images were all uploaded before, whatever its title", () => {
		const groups = groupFiles(
			[hashed("ep2/1.png", "sha1:fog-1"), hashed("ep2/2.png", "sha1:fog-2")],
			"folder",
		);
		const [row] = planRows(groups, base);
		expect(row).toMatchObject({
			slug: "fog",
			title: "Fog",
			state: "exists",
			number: 2,
			existingId: "B",
			note: "Already uploaded (same images)",
		});
	});

	it("warns about some images already in a comic, and still creates it", () => {
		const groups = groupFiles(
			[hashed("ep3/1.png", "sha1:fog-1"), hashed("ep3/2.png", "sha1:new")],
			"folder",
		);
		const [row] = planRows(groups, { ...base, startNumber: 2 });
		expect(row).toMatchObject({ slug: "the-lighthouse-2", state: "new", number: 2 });
		expect(row?.note).toBe("1 of 2 images are already in “Fog”. Number 2 is already used");
	});

	it("creates a comic with the same images when its slug is typed", () => {
		const groups = groupFiles([hashed("fog.png", "sha1:fog-1")], "each");
		const overrides = new Map([["fog", { slug: "fog-again" }]]);
		const [row] = planRows(groups, base, overrides);
		expect(row).toMatchObject({ slug: "fog-again", state: "new", note: "Same images as “Fog”" });
	});

	it("ignores comics in the trash and files it couldn't read", () => {
		const groups = groupFiles([hashed("old.png", "sha1:old"), file("unread.png")], "each");
		const rows = planRows(groups, base);
		expect(rows.map((row) => [row.slug, row.state, row.note])).toEqual([
			["the-lighthouse-3", "new", undefined],
			["the-lighthouse-4", "new", undefined],
		]);
	});
});

describe("finding comic collections", () => {
	const manifest: ManifestLike = {
		timezone: "Asia/Dhaka",
		collections: {
			comics: {
				label: "Comics",
				titleField: "title",
				fields: {
					title: { kind: "string" },
					series: { kind: "string", widget: "mm-comics:series" },
					chapter: {
						kind: "string",
						widget: "mm-comics:chapter",
						options: { collection: "parts" },
					},
					number: { kind: "number" },
					pages: { kind: "repeater", widget: "mm-comics:comic-pages" },
				},
			},
			strips: {
				label: "Strips",
				fields: {
					name: { kind: "string" },
					pages: { kind: "repeater", widget: "mm-comics:comic-pages" },
				},
			},
			posts: { label: "Posts", fields: { title: { kind: "string" } } },
			series: { label: "Series", fields: { title: { kind: "string" } } },
			parts: { label: "Parts", fields: { title: { kind: "string" } } },
		},
	};

	it("finds collections by the pages widget and their fields by the pickers", () => {
		expect(findComicCollections(manifest)).toEqual([
			{
				collection: "comics",
				label: "Comics",
				titleField: "title",
				pagesField: "pages",
				seriesField: "series",
				seriesCollection: "series",
				chapterField: "chapter",
				chaptersCollection: "parts",
				numberField: "number",
			},
			{
				collection: "strips",
				label: "Strips",
				titleField: "title",
				pagesField: "pages",
				seriesField: undefined,
				seriesCollection: undefined,
				chapterField: undefined,
				chaptersCollection: undefined,
				numberField: undefined,
			},
		]);
	});
});

describe("recent uploads", () => {
	const batch = (id: string): Batch => ({
		id,
		collection: "comics",
		createdAt: "2026-12-02T10:00:00.000Z",
		by: { id: "u1", name: "Ana" },
		entries: [
			{ id: `${id}-1`, title: "Storm" },
			{ id: `${id}-2`, title: "Dawn" },
			{ id: `${id}-3`, title: "Dusk" },
		],
	});

	it("reads the route's batches, dropping anything malformed", () => {
		expect(parseBatches(undefined)).toEqual([]);
		expect(parseBatches({ id: "x" })).toEqual([]);
		const { by: _, ...anonymous } = batch("b");
		expect(parseBatches([batch("a"), anonymous, { ...batch("c"), entries: [{}] }, null])).toEqual([
			batch("a"),
		]);
	});

	it("reads what became of a batch's comics from the content", () => {
		const states = new Map([
			["a-1", "live"],
			["a-2", "trashed"],
		] as const);
		const status = batchStatus(batch("a"), states);
		expect(status.live.map((entry) => entry.title)).toEqual(["Storm"]);
		expect(status.trashed.map((entry) => entry.title)).toEqual(["Dawn"]);
	});
});
