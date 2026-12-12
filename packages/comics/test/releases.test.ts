import { describe, expect, it } from "vitest";
import {
	findComicCollections,
	type ManifestLike,
	releasesEnabled,
} from "../src/admin/bulk/config.js";
import {
	type ExistingEntry,
	earlyAccessFrom,
	groupFiles,
	type PlanOptions,
	planRows,
	readEarlyAccessDays,
} from "../src/admin/bulk/plan.js";
import {
	holdExpired,
	type ReserveRequest,
	type ReserveResponse,
	reserveSlots,
	SLOTS_PER_CALL,
	type SlotHold,
	slotErrorMessage,
} from "../src/admin/bulk/slots.js";

const file = (name: string) => ({ name });
const groups = (...names: string[]) =>
	groupFiles(
		names.map((name) => file(name)),
		"each",
	);
const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;

describe("planning with emdash-releases", () => {
	const existing = new Map<string, ExistingEntry>([
		["the-keeper", { id: "A", title: "The Keeper", series: "lighthouse", number: 1 }],
	]);
	const now = new Date("2026-12-04T12:00:00.000Z");
	const base: PlanOptions = {
		series: "lighthouse",
		seriesTitle: "The Lighthouse",
		titleMode: "filename",
		startNumber: 2,
		existing,
		publishing: { mode: "draft" },
		now,
	};
	const slots = [
		new Date("2026-12-07T09:00:00.000Z"),
		new Date("2026-12-10T09:00:00.000Z"),
		new Date("2026-12-14T09:00:00.000Z"),
	];

	it("gives reserved slots to the comics to create, in order", () => {
		const rows = planRows(groups("01-the-keeper.png", "02-fog.png", "03-storm.png"), {
			...base,
			publishing: { mode: "slots", slots },
		});
		expect(rows.map((row) => [row.slug, row.state, iso(row.releaseAt)])).toEqual([
			["the-keeper", "exists", null],
			["fog", "new", "2026-12-07T09:00:00.000Z"],
			["storm", "new", "2026-12-10T09:00:00.000Z"],
		]);
		// Without early-access days, there's no early access to show.
		expect(rows.map((row) => row.earlyAccessAt)).toEqual([null, null, null]);
	});

	it("says which comics still need a slot", () => {
		const rows = planRows(groups("fog.png", "storm.png", "dawn.png", "dusk.png"), {
			...base,
			publishing: { mode: "slots", slots },
		});
		expect(rows.map((row) => [row.slug, iso(row.releaseAt), row.note ?? null])).toEqual([
			["dawn", "2026-12-07T09:00:00.000Z", null],
			["dusk", "2026-12-10T09:00:00.000Z", null],
			["fog", "2026-12-14T09:00:00.000Z", null],
			["storm", null, "Needs a release slot"],
		]);
		expect(
			planRows(groups("fog.png"), { ...base, publishing: { mode: "slots", slots: [] } })[0],
		).toMatchObject({ releaseAt: null, note: "Needs a release slot" });
	});

	it("shows early access the series' days before each release, as emdash-releases sets it", () => {
		const rows = planRows(groups("fog.png", "storm.png"), {
			...base,
			publishing: { mode: "slots", slots },
			earlyAccessDays: 7,
		});
		expect(rows.map((row) => [iso(row.releaseAt), iso(row.earlyAccessAt)])).toEqual([
			["2026-12-07T09:00:00.000Z", "2026-11-30T09:00:00.000Z"],
			["2026-12-10T09:00:00.000Z", "2026-12-03T09:00:00.000Z"],
		]);
	});

	it("shows early access on a schedule of the editor's own, except for backdated comics", () => {
		const rows = planRows(groups("fog.png", "storm.png"), {
			...base,
			publishing: {
				mode: "schedule",
				start: { year: 2026, month: 12, day: 1, hour: 9, minute: 0 },
				cadence: { kind: "days", every: 7 },
				timeZone: "UTC",
			},
			earlyAccessDays: 3,
		});
		expect(rows.map((row) => [iso(row.releaseAt), iso(row.earlyAccessAt)])).toEqual([
			// Published straight away (backdated), so never in early access.
			["2026-12-01T09:00:00.000Z", null],
			["2026-12-08T09:00:00.000Z", "2026-12-05T09:00:00.000Z"],
		]);
	});

	it("reads early-access days the way emdash-releases does", () => {
		expect(readEarlyAccessDays(7)).toBe(7);
		expect(readEarlyAccessDays("3")).toBe(3);
		expect(readEarlyAccessDays(2.9)).toBe(2);
		expect(readEarlyAccessDays(1000)).toBe(366);
		for (const none of [0, -2, null, undefined, "", "soon", Number.NaN]) {
			expect(readEarlyAccessDays(none)).toBe(0);
		}
		const release = new Date("2026-12-24T09:00:00.000Z");
		expect(iso(earlyAccessFrom(release, 7, now))).toBe("2026-12-17T09:00:00.000Z");
		expect(earlyAccessFrom(release, 0, now)).toBeNull();
		expect(earlyAccessFrom(new Date("2026-12-04T11:00:00.000Z"), 7, now)).toBeNull();
	});
});

describe("reserving release slots", () => {
	const target = { collection: "comics", series: "lighthouse" };
	const week = (day: number) => new Date(Date.UTC(2026, 11, 7 + day, 9)).toISOString();

	/** A stand-in for the route: hands out daily times after `after`, up to `free` of them. */
	function fakeRoute(free = 100, fail?: { call: number; error: string }) {
		const calls: ReserveRequest[] = [];
		let given = 0;
		const reserve = async (request: ReserveRequest): Promise<ReserveResponse> => {
			calls.push(request);
			if (fail && calls.length === fail.call) return { ok: false, error: fail.error };
			const count = Math.min(request.count, free - given);
			const slots = Array.from({ length: count }, (_, i) => week(given + i));
			given += count;
			return {
				ok: true,
				token: `t${calls.length}`,
				expiresAt: `2026-12-04T13:0${calls.length}:00.000Z`,
				slots,
				schedule: "Mon, Thu 09:00 UTC",
			};
		};
		return { calls, reserve };
	}

	it("reserves a big batch in calls of 12, each after the last slot", async () => {
		const route = fakeRoute();
		const outcome = await reserveSlots(route.reserve, target, 20);
		expect(route.calls).toEqual([{ count: SLOTS_PER_CALL }, { count: 8, after: week(11) }]);
		expect(outcome).toEqual({
			ok: true,
			hold: {
				...target,
				tokens: ["t1", "t2"],
				slots: Array.from({ length: 20 }, (_, i) => week(i)),
				// The first hold runs out first.
				expiresAt: "2026-12-04T13:01:00.000Z",
				schedule: "Mon, Thu 09:00 UTC",
			},
		});
	});

	it("adds slots to a hold that's too short", async () => {
		const route = fakeRoute();
		const first = await reserveSlots(route.reserve, target, 2);
		if (!first.ok) throw new Error("expected a hold");
		const more = await reserveSlots(route.reserve, target, 1, first.hold);
		expect(route.calls.at(-1)).toEqual({ count: 1, after: week(1) });
		expect(more.ok && more.hold.tokens).toEqual(["t1", "t2"]);
		expect(more.ok && more.hold.slots).toEqual([week(0), week(1), week(2)]);
	});

	it("hands back what it reserved before a refusal, to let go of", async () => {
		const refused = await reserveSlots(
			fakeRoute(100, { call: 2, error: "hiatus" }).reserve,
			target,
			15,
		);
		expect(refused).toMatchObject({ ok: false, error: "hiatus", hold: { tokens: ["t1"] } });
		expect(refused.hold?.slots).toHaveLength(12);

		const none = await reserveSlots(
			fakeRoute(100, { call: 1, error: "no-schedule" }).reserve,
			target,
			3,
		);
		expect(none).toEqual({ ok: false, error: "no-schedule", hold: null });
	});

	it("stops when the series has no more free times", async () => {
		const route = fakeRoute(14);
		const outcome = await reserveSlots(route.reserve, target, 20);
		expect(outcome).toMatchObject({ ok: false, error: "no-free-slots" });
		expect(outcome.hold?.slots).toHaveLength(14);
		expect(outcome.hold?.tokens).toEqual(["t1", "t2", "t3"]);
	});

	it("knows when a hold has run out, a minute early", () => {
		const hold: SlotHold = {
			...target,
			tokens: ["t"],
			slots: [],
			expiresAt: "2026-12-04T13:00:00.000Z",
		};
		expect(holdExpired(hold, new Date("2026-12-04T12:58:00.000Z"))).toBe(false);
		expect(holdExpired(hold, new Date("2026-12-04T12:59:30.000Z"))).toBe(true);
	});

	it("explains each refusal", () => {
		expect(slotErrorMessage("no-schedule", "The Lighthouse")).toMatch(
			/^The Lighthouse has no release schedule/,
		);
		expect(slotErrorMessage("hiatus", "The Lighthouse")).toMatch(/on hiatus with no end date/);
		expect(slotErrorMessage("not-managed", "The Lighthouse")).toMatch(/emdash-webcomic migrate/);
		expect(slotErrorMessage("forbidden", "The Lighthouse")).toMatch(/Only administrators/);
		expect(slotErrorMessage("invalid-schedule", "The Lighthouse")).toMatch(/can't read/);
		expect(slotErrorMessage("no-free-slots", "The Lighthouse")).toMatch(/no more free/);
		expect(slotErrorMessage("boom", "The Lighthouse")).toBe(
			"Couldn't reserve release slots (boom).",
		);
	});
});

describe("finding emdash-releases", () => {
	const manifest: ManifestLike = {
		collections: {
			comics: {
				label: "Comics",
				fields: {
					title: { kind: "string" },
					series: { kind: "string", widget: "mm-comics:series" },
					pages: { kind: "repeater", widget: "mm-comics:comic-pages" },
					early_access_at: { kind: "datetime" },
				},
			},
			strips: {
				label: "Strips",
				fields: {
					pages: { kind: "repeater", widget: "mm-comics:comic-pages" },
					early_access_at: { kind: "string" },
				},
			},
		},
	};

	it("is on when the plugin is installed and enabled", () => {
		expect(releasesEnabled(manifest)).toBe(false);
		expect(releasesEnabled({ ...manifest, plugins: { "mm-releases": {} } })).toBe(true);
		expect(releasesEnabled({ ...manifest, plugins: { "mm-releases": { enabled: true } } })).toBe(
			true,
		);
		expect(releasesEnabled({ ...manifest, plugins: { "mm-releases": { enabled: false } } })).toBe(
			false,
		);
	});

	it("finds the early-access date field on comic collections", () => {
		const found = findComicCollections(manifest);
		expect(found.map((config) => [config.collection, config.earlyAccessField])).toEqual([
			["comics", "early_access_at"],
			["strips", undefined],
		]);
	});
});
