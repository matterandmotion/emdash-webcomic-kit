import type { TaxonomyDefinition } from "@matterandmotion/emdash-comics/profile";
import {
	type CollectionDefinition,
	type CollectionInfo,
	type FieldDefinition,
	planMigration,
} from "@matterandmotion/emdash-plugin-toolkit";
import type { SettingRule } from "./requirements.js";
import type { PluginSettings, SiteCollectionWithFields, SiteTaxonomy } from "./site.js";

/**
 * Turns the kit's requirements and a site's current state into a list of
 * changes. Nothing here talks to the site; `migrate` applies the changes and
 * `doctor` reports them. Changes only ever add: nothing is deleted, renamed or
 * retyped, and a field of the wrong type is reported for a person to resolve.
 */

export type Change =
	| { kind: "create-collection"; collection: CollectionDefinition }
	| { kind: "add-field"; collection: string; field: FieldDefinition }
	| {
			kind: "update-field";
			collection: string;
			field: string;
			changes: { indexed?: true; searchable?: true };
	  }
	| { kind: "create-taxonomy"; taxonomy: TaxonomyDefinition }
	| { kind: "link-taxonomy"; taxonomy: string; collection: string; collections: string[] }
	| {
			kind: "setting";
			plugin: string;
			key: string;
			from: unknown;
			to: string;
			why: string;
	  }
	| { kind: "create-index"; name: string; sql: string; database: string }
	| {
			kind: "create-tier";
			slug: string;
			name: string;
			rank: number;
			/** Who names the tier: series, or emdash-releases' default tier. */
			wantedBy: string[];
	  };

export interface Conflict {
	collection: string;
	field: string;
	reason: string;
}

export function planSchema(
	desired: readonly CollectionDefinition[],
	live: ReadonlyArray<SiteCollectionWithFields | null>,
): { changes: Change[]; conflicts: Conflict[] } {
	const existing: CollectionInfo[] = live.filter(
		(collection): collection is SiteCollectionWithFields => collection !== null,
	);
	const changes: Change[] = [];
	const conflicts: Conflict[] = [];
	for (const step of planMigration(desired, existing)) {
		if (step.kind === "conflict") {
			conflicts.push({ collection: step.collection, field: step.field, reason: step.reason });
		} else {
			changes.push(step);
		}
	}
	return { changes, conflicts };
}

export function planTaxonomies(
	desired: readonly TaxonomyDefinition[],
	live: readonly SiteTaxonomy[],
): Change[] {
	const byName = new Map(live.map((taxonomy) => [taxonomy.name, taxonomy]));
	const changes: Change[] = [];
	for (const taxonomy of desired) {
		const current = byName.get(taxonomy.name);
		if (!current) {
			changes.push({ kind: "create-taxonomy", taxonomy });
			continue;
		}
		for (const collection of taxonomy.collections) {
			if (!current.collections.includes(collection)) {
				changes.push({
					kind: "link-taxonomy",
					taxonomy: taxonomy.name,
					collection,
					collections: [...current.collections, collection],
				});
			}
		}
	}
	return changes;
}

/** Splits a comma- or newline-separated setting into trimmed, non-empty items. */
export function splitList(value: unknown): string[] {
	if (typeof value !== "string") return [];
	return value
		.split(/[,\n]/)
		.map((item) => item.trim())
		.filter(Boolean);
}

function isUnchanged(value: unknown, defaultValue: unknown): boolean {
	return value === undefined || value === null || value === "" || value === defaultValue;
}

/**
 * Settings changes for one plugin. A `fill` rule never overrides a value the
 * site owner chose; an `include` rule only adds the missing items.
 */
export function planSettings(
	rules: readonly SettingRule[],
	plugin: string,
	current: PluginSettings,
): Change[] {
	const changes: Change[] = [];
	for (const rule of rules) {
		if (rule.plugin !== plugin) continue;
		const field = current.schema[rule.key];
		if (!field) continue;
		const value = current.values[rule.key];
		if (rule.kind === "fill") {
			if (value === rule.value || !isUnchanged(value, field.default)) continue;
			changes.push({
				kind: "setting",
				plugin,
				key: rule.key,
				from: value,
				to: rule.value,
				why: rule.why,
			});
			continue;
		}
		const items = splitList(value);
		const present = new Set(items.map((item) => item.toLowerCase()));
		const missing = rule.items.filter((item) => !present.has(item.toLowerCase()));
		if (missing.length === 0) continue;
		changes.push({
			kind: "setting",
			plugin,
			key: rule.key,
			from: value,
			to: [...items, ...missing].join(", "),
			why: rule.why,
		});
	}
	return changes;
}

function formatValue(value: unknown): string {
	if (value === undefined || value === null || value === "") return "(empty)";
	return JSON.stringify(value);
}

/** One line describing a change, for plans and logs. */
export function describeChange(change: Change): string {
	switch (change.kind) {
		case "create-collection":
			return `Create the ${change.collection.slug} collection with ${change.collection.fields.length} fields (${change.collection.fields.map((field) => field.slug).join(", ")})`;
		case "add-field":
			return `Add ${change.collection}.${change.field.slug} (${change.field.type}${change.field.indexed ? ", indexed" : ""}${change.field.searchable ? ", searchable" : ""})`;
		case "update-field":
			return `Make ${change.collection}.${change.field} ${Object.keys(change.changes).join(" and ")}`;
		case "create-taxonomy":
			return `Create the ${change.taxonomy.name} taxonomy for ${change.taxonomy.collections.join(", ")}`;
		case "link-taxonomy":
			return `Use the ${change.taxonomy} taxonomy on ${change.collection}`;
		case "setting":
			return `Set ${change.plugin} ${change.key} from ${formatValue(change.from)} to ${formatValue(change.to)}: ${change.why}`;
		case "create-index":
			return `Create the navigation index ${change.name} in the ${change.database}`;
		case "create-tier":
			return `Create the supporter tier "${change.slug}" in emdash-payments at rank ${change.rank} (named by ${change.wantedBy.join(", ")}); add its Stripe price or Patreon tier afterwards`;
	}
}
