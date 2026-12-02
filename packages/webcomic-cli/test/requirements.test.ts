import { existsSync, readFileSync } from "node:fs";
import { comicProfile, comicTaxonomies } from "@matterandmotion/emdash-comics/profile";
import { describe, expect, it } from "vitest";
import { describeChange, planSchema, planSettings, planTaxonomies } from "../src/plan.js";
import {
	desiredSchema,
	desiredTaxonomies,
	navigationIndex,
	settingRules,
} from "../src/requirements.js";
import type { PluginSettings } from "../src/site.js";
import { readSeed, SEED_PATH, SERIES_SETTINGS_SCHEMA } from "./fake-site.js";

describe("the kit's requirements", () => {
	it("merge the comic and serial profiles, keeping the comic editor widgets", () => {
		const schema = desiredSchema();
		const comics = schema.find((collection) => collection.slug === "comics");
		const series = comics?.fields.find((field) => field.slug === "series");
		expect(series).toMatchObject({
			type: "string",
			required: true,
			indexed: true,
			widget: "mm-comics:series",
		});
		expect(comics?.fields.find((field) => field.slug === "number")).toMatchObject({
			type: "integer",
			indexed: true,
		});
		expect(comics?.fields.find((field) => field.slug === "pages")?.widget).toBe(
			"mm-comics:comic-pages",
		);
		expect(schema.map((collection) => collection.slug).sort()).toEqual([
			"cast",
			"chapters",
			"comics",
			"series",
		]);
	});

	it("are all in the template's seed, so a fresh site needs no migration", () => {
		const seed = readSeed();
		const { changes, conflicts } = planSchema(desiredSchema(), seed.collections);
		expect(conflicts).toEqual([]);
		expect(changes.map(describeChange)).toEqual([]);
		expect(planTaxonomies(desiredTaxonomies(), seed.taxonomies)).toEqual([]);
	});

	it("serve the seed's images from this repository, so the demo loads on Cloudflare too", () => {
		// Workers can't read files from disk, so the seed downloads its images.
		// They're pinned to the commit that last changed seed/media; after
		// regenerating the demo comic, commit the images and update the commit.
		const media: Array<{ url?: string; file?: string }> = [];
		const walk = (value: unknown): void => {
			if (Array.isArray(value)) value.forEach(walk);
			else if (typeof value === "object" && value !== null) {
				const record = value as Record<string, unknown>;
				if (record.$media) media.push(record.$media as { url?: string });
				else Object.values(record).forEach(walk);
			}
		};
		walk(JSON.parse(readFileSync(SEED_PATH, "utf8")));
		expect(media).toHaveLength(12);
		expect(media.filter((item) => item.file !== undefined)).toEqual([]);
		const urls = media.map((item) => item.url ?? "");
		const prefix =
			/^https:\/\/raw\.githubusercontent\.com\/matterandmotion\/emdash-webcomic-kit\/[0-9a-f]{40}\/templates\/webcomic\/seed\/media\/([A-Za-z0-9._-]+)$/;
		for (const url of urls) {
			const file = prefix.exec(url)?.[1];
			expect(file, url).toBeDefined();
			expect(existsSync(new URL(`media/${file}`, SEED_PATH)), url).toBe(true);
		}
		expect(new Set(urls.map((url) => url.split("/")[6])).size).toBe(1);
	});

	it("name the navigation index the way the series package does", () => {
		expect(navigationIndex()).toEqual({
			name: "mm_series_nav_comics",
			sql: "CREATE INDEX IF NOT EXISTS mm_series_nav_comics ON ec_comics (series, number, id) WHERE deleted_at IS NULL",
		});
	});

	it("let the comic profile skip chapters and the cast", () => {
		const slugs = comicProfile({ chaptersCollection: false, castCollection: false }).map(
			(collection) => collection.slug,
		);
		expect(slugs).toEqual(["comics", "series"]);
		expect(() => comicProfile({ collection: "Comics!" })).toThrow(/lowercase slug/);
		expect(comicTaxonomies({ collection: "strips" })[0]?.collections).toEqual(["strips"]);
	});
});

describe("planning", () => {
	it("adds missing fields, indexes and search, and reports type conflicts", () => {
		const seed = readSeed();
		const comics = structuredClone(seed.collections.find((c) => c.slug === "comics"));
		if (!comics) throw new Error("no comics in the seed");
		comics.fields = comics.fields
			.filter((field) => field.slug !== "notes")
			.map((field) => {
				if (field.slug === "number") return { ...field, indexed: false };
				if (field.slug === "thumbnail") return { ...field, type: "string" };
				return field;
			});
		const live = seed.collections.map((c) => (c.slug === "comics" ? comics : c));
		const { changes, conflicts } = planSchema(desiredSchema(), [
			...live.filter((c) => c.slug !== "cast"),
			null,
		]);
		expect(changes.map(describeChange)).toEqual([
			"Add comics.notes (portableText)",
			"Make comics.number indexed",
			expect.stringMatching(/^Create the cast collection with 5 fields \(title, portrait/),
		]);
		expect(conflicts).toEqual([
			{
				collection: "comics",
				field: "thumbnail",
				reason: "is string on the site but image is required",
			},
		]);
	});

	it("creates missing taxonomies and links existing ones", () => {
		const changes = planTaxonomies(desiredTaxonomies(), [
			{ name: "characters", label: "Characters", hierarchical: false, collections: ["posts"] },
		]);
		expect(changes.map(describeChange)).toEqual([
			"Use the characters taxonomy on comics",
			"Create the locations taxonomy for comics",
			"Create the comic_tags taxonomy for comics",
			"Create the content_warnings taxonomy for comics",
		]);
		expect(changes[0]).toMatchObject({ collections: ["posts", "comics"] });
	});

	function seriesSettings(values: Record<string, unknown> = {}): PluginSettings {
		const defaults = Object.fromEntries(
			Object.entries(SERIES_SETTINGS_SCHEMA).map(([key, field]) => [key, field.default]),
		);
		return { schema: SERIES_SETTINGS_SCHEMA, values: { ...defaults, ...values } };
	}

	it("fills settings left at their defaults and adds missing reserved slugs", () => {
		const rules = settingRules(["archive", "early"]);
		const changes = planSettings(rules, "mm-series", seriesSettings());
		expect(changes).toEqual([
			expect.objectContaining({
				key: "schemaProfile",
				from: "creative-work",
				to: "periodical-art",
			}),
			expect.objectContaining({ key: "reservedSlugs", from: "", to: "archive, early" }),
		]);
	});

	it("never overrides a setting the site owner changed, and only adds to lists", () => {
		const rules = settingRules(["archive", "early"]);
		const changes = planSettings(
			rules,
			"mm-series",
			seriesSettings({ schemaProfile: "book", reservedSlugs: "Archive, shop" }),
		);
		expect(changes).toEqual([
			expect.objectContaining({ key: "reservedSlugs", to: "Archive, shop, early" }),
		]);
		expect(
			planSettings(rules, "mm-series", seriesSettings({ reservedSlugs: "early,archive" })),
		).toEqual([expect.objectContaining({ key: "schemaProfile" })]);
	});

	it("skips settings an older plugin version doesn't have", () => {
		const rules = settingRules(["archive"]);
		const settings: PluginSettings = { schema: {}, values: {} };
		expect(planSettings(rules, "mm-series", settings)).toEqual([]);
	});
});
