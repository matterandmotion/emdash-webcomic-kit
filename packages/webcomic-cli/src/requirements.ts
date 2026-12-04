import { comicProfile, comicTaxonomies } from "@matterandmotion/emdash-comics/profile";
import {
	type CollectionDefinition,
	mergeDefinitions,
} from "@matterandmotion/emdash-plugin-toolkit";
import { navigationIndexSql, serialProfile } from "@matterandmotion/emdash-series/profile";
import { RELEASES_PLUGIN_ID, releaseDefinitions } from "./releases.js";

/**
 * What a webcomic site built on the kit needs: the content model the
 * installed packages declare (their profiles), the plugins, and the plugin
 * settings that make them work together.
 */

export interface KitOptions {
	/** The comic collection. */
	collection: string;
	seriesCollection: string;
	chaptersCollection: string;
	castCollection: string;
}

export const DEFAULT_KIT: Readonly<KitOptions> = Object.freeze({
	collection: "comics",
	seriesCollection: "series",
	chaptersCollection: "chapters",
	castCollection: "cast",
});

/** Optional packages whose profiles apply only when the site installs them. */
export interface KitFeatures {
	/** `emdash-releases` is installed: add the release profile. */
	releases?: boolean;
}

/** The collections and fields the kit's packages need, merged. */
export function desiredSchema(
	options: KitOptions = DEFAULT_KIT,
	features: KitFeatures = {},
): CollectionDefinition[] {
	// The comic profile goes first so its editor widgets win the merge. Both
	// profiles only use EmDash field types, which the toolkit's type spells out.
	const comic = comicProfile(options) as unknown as CollectionDefinition[];
	const serial = serialProfile({
		installmentCollections: [options.collection],
		seriesCollection: options.seriesCollection,
		chaptersCollection: options.chaptersCollection,
	}) as unknown as CollectionDefinition[];
	const release = features.releases ? releaseDefinitions(options) : [];
	return mergeDefinitions([...comic, ...serial, ...release]);
}

export function desiredTaxonomies(options: KitOptions = DEFAULT_KIT) {
	return comicTaxonomies({ collection: options.collection });
}

/** The composite `(series, number, id)` index that keeps comic navigation fast. */
export function navigationIndex(options: KitOptions = DEFAULT_KIT): { name: string; sql: string } {
	const sql = navigationIndexSql(options.collection);
	const name = /CREATE INDEX IF NOT EXISTS (\w+)/.exec(sql)?.[1];
	if (!name) throw new Error(`Unexpected index SQL: ${sql}`);
	return { name, sql };
}

export interface KitPlugin {
	id: string;
	package: string;
	/** "required": the site doesn't work without it; "recommended": features are missing. */
	need: "required" | "recommended" | "optional";
	purpose: string;
}

export const KIT_PLUGINS: readonly KitPlugin[] = [
	{
		id: "mm-comics",
		package: "@matterandmotion/emdash-comics",
		need: "required",
		purpose: "comic page editor, bulk upload, comic blocks and searchable transcripts",
	},
	{
		id: "mm-series",
		package: "@matterandmotion/emdash-series",
		need: "recommended",
		purpose: "numbering, first/previous/next/latest navigation and structured data",
	},
	{
		id: "mm-notify",
		package: "@matterandmotion/emdash-notify",
		need: "optional",
		purpose: "email updates for new comics",
	},
	{
		id: "mm-engagement",
		package: "@matterandmotion/emdash-engagement",
		need: "optional",
		purpose: "likes, views and popular comics",
	},
	{
		id: RELEASES_PLUGIN_ID,
		package: "@matterandmotion/emdash-releases",
		need: "optional",
		purpose: "release schedules, early access, and release slots for bulk uploads",
	},
];

/**
 * A plugin setting the kit relies on.
 * - `fill`: set it when the site owner hasn't changed it from its default.
 * - `include`: a comma-separated list that must contain these items.
 */
export type SettingRule =
	| { plugin: string; key: string; kind: "fill"; value: string; why: string }
	| { plugin: string; key: string; kind: "include"; items: string[]; why: string };

export function settingRules(routes: readonly string[], options: KitOptions = DEFAULT_KIT) {
	const rules: SettingRule[] = [
		{
			plugin: "mm-series",
			key: "schemaProfile",
			kind: "fill",
			value: "periodical-art",
			why: "describes comics to search engines as ComicSeries and ComicIssue",
		},
		{
			plugin: "mm-series",
			key: "seriesCollection",
			kind: "fill",
			value: options.seriesCollection,
			why: "the collection with one entry per series",
		},
		{
			plugin: "mm-notify",
			key: "collections",
			kind: "fill",
			value: options.collection,
			why: "emails readers when a comic is published",
		},
	];
	if (routes.length > 0) {
		rules.push({
			plugin: "mm-series",
			key: "reservedSlugs",
			kind: "include",
			items: [...routes],
			why: "series live at /<series>, so a series can't take the name of one of the site's own pages",
		});
	}
	return rules;
}
