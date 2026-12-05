import { comicProfile, comicTaxonomies } from "@matterandmotion/emdash-comics/profile";
import {
	type CollectionDefinition,
	mergeDefinitions,
} from "@matterandmotion/emdash-plugin-toolkit";
import { navigationIndexSql, serialProfile } from "@matterandmotion/emdash-series/profile";
import { RELEASES_PLUGIN_ID, releaseDefinitions } from "./releases.js";

export const PAYMENTS_PLUGIN_ID = "mm-payments";
export const READERS_PLUGIN_ID = "mm-readers";
export const BOOKMARKS_PLUGIN_ID = "mm-bookmarks";
export const NOTIFY_PLUGIN_ID = "mm-notify";
/** The supporter early-access email task, `supporterEmails()` from `@matterandmotion/emdash-notify/supporters`. */
export const SUPPORTER_EMAILS_PLUGIN_ID = "mm-supporter-emails";
/** The package whose middleware `doctor` looks for. */
export const READERS_PACKAGE = "@matterandmotion/emdash-readers";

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
		id: NOTIFY_PLUGIN_ID,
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
	{
		id: PAYMENTS_PLUGIN_ID,
		package: "@matterandmotion/emdash-payments",
		need: "optional",
		purpose: "supporter tiers, and the membership check behind early access",
	},
	{
		id: READERS_PLUGIN_ID,
		package: "@matterandmotion/emdash-readers",
		need: "optional",
		purpose: "reader accounts: email sign-in, the account page and the reader guard",
	},
	{
		id: BOOKMARKS_PLUGIN_ID,
		package: "@matterandmotion/emdash-bookmarks",
		need: "optional",
		purpose: "readers' bookmarks, reading progress and follows",
	},
	{
		id: SUPPORTER_EMAILS_PLUGIN_ID,
		package: "@matterandmotion/emdash-notify/supporters",
		need: "optional",
		purpose: "emails supporters when a comic opens to them early",
	},
];

/**
 * Top-level paths that plugins add to the site, beyond its own `src/pages`:
 * emdash-readers injects its pages, and the template's early-access pages live
 * under /early. No series may take them.
 */
export const PLUGIN_ROUTES: Readonly<Record<string, readonly string[]>> = Object.freeze({
	[READERS_PLUGIN_ID]: ["account", "sign-in", "sign-out"],
	[RELEASES_PLUGIN_ID]: ["early"],
});

/** The site's own top-level paths plus those of the installed plugins, sorted. */
export function reservedRoutes(routes: readonly string[], plugins: Iterable<string>): string[] {
	const reserved = new Set(routes);
	for (const plugin of plugins) {
		for (const route of PLUGIN_ROUTES[plugin] ?? []) reserved.add(route);
	}
	return [...reserved].sort();
}

/**
 * A plugin setting the kit relies on.
 * - `fill`: set it when the site owner hasn't changed it from its default.
 * - `include`: a comma-separated list that must contain these items.
 */
export type SettingRule =
	| { plugin: string; key: string; kind: "fill"; value: string; why: string }
	| { plugin: string; key: string; kind: "include"; items: string[]; why: string };

/**
 * The settings rules. `routes` are the top-level paths no series may take: the
 * site's own and its plugins' (`reservedRoutes()`).
 */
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
		{
			plugin: RELEASES_PLUGIN_ID,
			key: "seriesCollection",
			kind: "fill",
			value: options.seriesCollection,
			why: "the collection whose entries hold each series' early-access days and schedule",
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
