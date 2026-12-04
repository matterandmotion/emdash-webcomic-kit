// The CLI keeps its own copy of the release profile, because emdash-releases
// isn't on npm yet. These tests compare the copy with `releaseProfile()` from
// the package itself, installed from the template's vendored tarball (a dev
// dependency), so a change to the profile fails here until the copy follows.
import {
	INSTALLMENT_FIELDS,
	releaseProfile,
	SERIES_FIELDS,
} from "@matterandmotion/emdash-releases/profile";
import { describe, expect, it } from "vitest";
import { describeChange, planSchema } from "../src/plan.js";
import {
	isReleaseField,
	RELEASE_INSTALLMENT_FIELDS,
	RELEASE_SERIES_FIELDS,
	releaseDefinitions,
} from "../src/releases.js";
import { DEFAULT_KIT, desiredSchema } from "../src/requirements.js";
import { readSeed } from "./fake-site.js";

describe("the release profile", () => {
	it("matches releaseProfile() from emdash-releases", () => {
		expect(RELEASE_INSTALLMENT_FIELDS).toEqual(INSTALLMENT_FIELDS);
		expect(RELEASE_SERIES_FIELDS).toEqual(SERIES_FIELDS);
		expect(releaseDefinitions(DEFAULT_KIT)).toEqual(
			releaseProfile({ installmentCollections: ["comics"], seriesCollection: "series" }),
		);
		expect(releaseDefinitions({ collection: "strips", seriesCollection: "stories" })).toEqual(
			releaseProfile({ installmentCollections: ["strips"], seriesCollection: "stories" }),
		);
	});

	it("is in the template's seed, so a fresh site with emdash-releases needs no migration", () => {
		const seed = readSeed();
		const { changes, conflicts } = planSchema(
			desiredSchema(DEFAULT_KIT, { releases: true }),
			seed.collections,
		);
		expect(conflicts).toEqual([]);
		expect(changes.map(describeChange)).toEqual([]);
	});

	it("only applies when emdash-releases is installed", () => {
		const seed = readSeed();
		const series = seed.collections.find((collection) => collection.slug === "series");
		if (!series) throw new Error("no series in the seed");
		series.fields = series.fields.filter((field) => field.slug !== "release_schedule");
		expect(planSchema(desiredSchema(DEFAULT_KIT), seed.collections).changes).toEqual([]);
		expect(
			planSchema(desiredSchema(DEFAULT_KIT, { releases: true }), seed.collections).changes.map(
				describeChange,
			),
		).toEqual(["Add series.release_schedule (string)"]);
	});

	it("tells release fields from the kit's own", () => {
		expect(isReleaseField(DEFAULT_KIT, "comics", "early_access_at")).toBe(true);
		expect(isReleaseField(DEFAULT_KIT, "series", "on_hiatus")).toBe(true);
		expect(isReleaseField(DEFAULT_KIT, "comics", "on_hiatus")).toBe(false);
		expect(isReleaseField(DEFAULT_KIT, "chapters", "early_access_at")).toBe(false);
		expect(isReleaseField(DEFAULT_KIT, "comics", "pages")).toBe(false);
	});
});
